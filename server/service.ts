import { z } from "zod";
import type { DB } from "./db.js";
import { historicalEvents, liveBatch, makeId, type RawEvent } from "./generator.js";

export const EVENT_TYPES = ["page_view","product_view","search","add_to_cart","checkout_start","purchase","error","api_log"] as const;
const eventSchema = z.object({
  event_id: z.string().min(1).max(120),
  ts: z.number().int().positive(),
  user_id: z.string().min(1).max(80),
  type: z.string().min(1).max(40),
  topic: z.string().min(1).max(40).default("clickstream"),
  page: z.string().max(200).default(""),
  device: z.string().max(30).default("desktop"),
  city: z.string().max(60).default(""),
  status: z.number().int().min(100).max(599).default(200),
  latency_ms: z.number().min(0).max(600000).default(0),
  value: z.number().min(0).max(1e9).default(0),
  source: z.string().max(30).default("api"),
});
export type ValidEvent = z.infer<typeof eventSchema>;
export interface IngestResult { received:number; accepted:number; duplicates:number; rejected:number; late:number;
  durationMs:number; eps:number; rejects:{reason:string;sample:string}[] }

const partitionOf = (e:ValidEvent) => `${e.topic}/${new Date(e.ts).toISOString().slice(0,13)}`;
export function audit(db:DB, action:string, detail:string){
  db.prepare("INSERT INTO audit(action,detail,created_at) VALUES(?,?,?)").run(action,detail,Date.now());
}
function setting(db:DB,key:string,fallback:string){
  const r=db.prepare("SELECT value FROM settings WHERE key=?").get(key) as any;
  return r?r.value:fallback;
}
export function setSetting(db:DB,key:string,value:string){
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key,value);
}

// ---- ingestion: validate -> dedup by event_id -> batch insert, all measured
export function ingest(db:DB, raw:unknown[], source:string, receivedAt=Date.now()):IngestResult{
  const t0=performance.now();
  const valid:ValidEvent[]=[];const rejects:{reason:string;sample:string}[]=[];
  for(const item of raw){
    const parsed=eventSchema.safeParse(item);
    if(parsed.success) valid.push({...parsed.data, source});
    else rejects.push({reason:parsed.error.issues.map(i=>`${i.path.join(".")}: ${i.message}`).join("; ").slice(0,200),
      sample:JSON.stringify(item)?.slice(0,300)??String(item)});
  }
  let accepted=0,late=0;
  const ins=db.prepare(`INSERT OR IGNORE INTO events(event_id,ts,received_at,user_id,type,topic,partition,page,device,city,status,latency_ms,value,source,late,payload)
    VALUES(@event_id,@ts,@received_at,@user_id,@type,@topic,@partition,@page,@device,@city,@status,@latency_ms,@value,@source,@late,'{}')`);
  const tx=db.transaction((rows:ValidEvent[])=>{
    for(const e of rows){
      const isLate = receivedAt-e.ts>5*60000?1:0;
      const info=ins.run({...e,received_at:receivedAt,partition:partitionOf(e),late:isLate});
      if(info.changes>0){accepted++;if(isLate)late++;}
    }
  });
  tx(valid);
  const duplicates=valid.length-accepted;
  const dl=db.prepare("INSERT INTO dead_letter(reason,sample,created_at) VALUES(?,?,?)");
  for(const r of rejects.slice(0,50)) dl.run(r.reason,r.sample,receivedAt);
  const durationMs=Math.max(0.01,performance.now()-t0);
  const eps=raw.length/(durationMs/1000);
  db.prepare(`INSERT INTO batches(source,received,accepted,duplicates,rejected,late,duration_ms,eps,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(source,raw.length,accepted,duplicates,rejects.length,late,durationMs,eps,receivedAt);
  return {received:raw.length,accepted,duplicates,rejected:rejects.length,late,durationMs,eps,rejects:rejects.slice(0,10)};
}

export function seedIfEmpty(db:DB){
  const n=(db.prepare("SELECT COUNT(*) c FROM events").get() as any).c;
  if(n>0) return {seeded:false,events:n};
  const evs=historicalEvents();
  // ingest in chunks with received_at shortly after event time (mostly on-time)
  let accepted=0;
  for(let i=0;i<evs.length;i+=250){
    const chunk=evs.slice(i,i+250);
    const r=ingest(db,chunk,"seed",Math.min(chunk[chunk.length-1].ts+5000,Date.now()-120000));
    accepted+=r.accepted;
  }
  const spikeEnd=new Date(Date.now()-86400000);spikeEnd.setHours(21,0,0,0);
  evaluateAlerts(db,spikeEnd.getTime()); // catch yesterday 20:00 error spike
  evaluateAlerts(db);
  audit(db,"seed",`Seeded ${accepted} historical events (10 days)`);
  return {seeded:true,events:accepted};
}

// ---- live simulator (in-memory; honest single-node simulation)
export interface StreamState{running:boolean;rate:number;startedAt:number|null;totalLive:number;lastEps:number;errorBoost:number}
export const stream:StreamState={running:false,rate:40,startedAt:null,totalLive:0,lastEps:0,errorBoost:0};
let timer:ReturnType<typeof setInterval>|null=null;
export function startStream(db:DB,rate:number){
  if(!(rate>=1&&rate<=1000)) throw new Error("Rate must be between 1 and 1000 events/sec.");
  stream.rate=rate;
  if(stream.running) return streamStatus(db);
  stream.running=true;stream.startedAt=Date.now();
  timer=setInterval(()=>{
    try{
      const batch=liveBatch(stream.rate,0.25,stream.errorBoost);
      const r=ingest(db,batch,"live");
      stream.totalLive+=r.accepted;stream.lastEps=r.eps;
      if(stream.errorBoost>0) evaluateAlerts(db);
    }catch{/* keep simulator alive */}
  },250);
  audit(db,"stream-start",`Live stream started at ${rate} events/sec`);
  return streamStatus(db);
}
export function stopStream(db:DB){
  stream.running=false;stream.errorBoost=0;
  if(timer)clearInterval(timer);timer=null;
  audit(db,"stream-stop",`Live stream stopped after ${stream.totalLive} live events this run`);
  return streamStatus(db);
}
export function setRate(db:DB,rate:number){
  if(!(rate>=1&&rate<=1000)) throw new Error("Rate must be between 1 and 1000 events/sec.");
  stream.rate=rate;audit(db,"stream-rate",`Live rate set to ${rate} events/sec`);
  return streamStatus(db);
}
export function streamStatus(db:DB){
  const now=Date.now();
  const lastMin=(db.prepare("SELECT COUNT(*) c FROM events WHERE received_at>?").get(now-60000) as any).c;
  const last10=(db.prepare("SELECT COUNT(*) c FROM events WHERE received_at>?").get(now-10000) as any).c;
  const recent=db.prepare(`SELECT event_id,ts,type,page,user_id,device,city,status,latency_ms,value,source
    FROM events ORDER BY id DESC LIMIT 25`).all();
  return {...stream,eventsLastMinute:lastMin,measuredEpsLast10s:last10/10,recent};
}

// ---- sessionization (30-min gap) + ordered funnel
export interface Session{user_id:string;start:number;end:number;events:number;pages:number;converted:boolean;revenue:number;types:string[]}
export function sessionize(rows:{user_id:string;ts:number;type:string;page:string;value:number}[],gapMin=30):Session[]{
  const gap=gapMin*60000;const sessions:Session[]=[];let cur:Session|null=null;let prevUser="";let prevTs=0;
  for(const r of rows){
    if(!cur||r.user_id!==prevUser||r.ts-prevTs>gap){
      cur={user_id:r.user_id,start:r.ts,end:r.ts,events:0,pages:0,converted:false,revenue:0,types:[]};
      sessions.push(cur);
    }
    cur.end=r.ts;cur.events++;if(r.page)cur.pages++;cur.types.push(r.type);
    if(r.type==="purchase"){cur.converted=true;cur.revenue+=r.value;}
    prevUser=r.user_id;prevTs=r.ts;
  }
  return sessions;
}
export const FUNNEL_STEPS=["page_view","product_view","add_to_cart","checkout_start","purchase"];
export function funnelFromSessions(sessions:Session[]){
  const counts=FUNNEL_STEPS.map(()=>0);
  for(const s of sessions){
    let step=0;
    for(const t of s.types){ if(t===FUNNEL_STEPS[step]){counts[step]++;step++;if(step>=FUNNEL_STEPS.length)break;} }
  }
  return FUNNEL_STEPS.map((name,i)=>({step:name,sessions:counts[i],
    pctOfStart:counts[0]?Math.round(counts[i]/counts[0]*1000)/10:0,
    pctOfPrev:i===0?100:counts[i-1]?Math.round(counts[i]/counts[i-1]*1000)/10:0}));
}
function loadSessions(db:DB,sinceMs:number){
  const t0=performance.now();
  const rows=db.prepare(`SELECT user_id,ts,type,page,value FROM events
    WHERE ts>? AND topic='clickstream' ORDER BY user_id,ts`).all(sinceMs) as any[];
  const sessions=sessionize(rows);
  return {sessions,ms:performance.now()-t0,rows:rows.length};
}
export function sessionsAndFunnel(db:DB,days=7){
  const {sessions,ms,rows}=loadSessions(db,Date.now()-days*86400000);
  const funnel=funnelFromSessions(sessions);
  const converted=sessions.filter(s=>s.converted);
  const avgDur=sessions.length?sessions.reduce((a,s)=>a+(s.end-s.start)/1000,0)/sessions.length:0;
  const recent=[...sessions].sort((a,b)=>b.start-a.start).slice(0,15)
    .map(s=>({user_id:s.user_id,start:s.start,durationSec:Math.round((s.end-s.start)/1000),
      events:s.events,pages:s.pages,converted:s.converted,revenue:s.revenue}));
  return {days,eventsScanned:rows,queryMs:Math.round(ms*10)/10,totalSessions:sessions.length,
    uniqueUsers:new Set(sessions.map(s=>s.user_id)).size,
    avgEventsPerSession:sessions.length?Math.round(sessions.reduce((a,s)=>a+s.events,0)/sessions.length*10)/10:0,
    avgDurationSec:Math.round(avgDur),convertedSessions:converted.length,
    conversionPct:sessions.length?Math.round(converted.length/sessions.length*1000)/10:0,
    revenue:converted.reduce((a,s)=>a+s.revenue,0),funnel,recent};
}

// ---- overview / dashboard
export function overview(db:DB){
  const t0=performance.now();const now=Date.now();
  const total=(db.prepare("SELECT COUNT(*) c FROM events").get() as any).c;
  const lastHour=db.prepare("SELECT COUNT(*) c,SUM(type='error') e FROM events WHERE ts>?").get(now-3600000) as any;
  const last24=db.prepare("SELECT COUNT(*) c,SUM(type='error') e,COUNT(DISTINCT user_id) u,SUM(value) rev FROM events WHERE ts>?").get(now-86400000) as any;
  const byType=db.prepare("SELECT type,COUNT(*) c FROM events GROUP BY type ORDER BY c DESC").all();
  const byTopic=db.prepare("SELECT topic,COUNT(*) c FROM events GROUP BY topic ORDER BY c DESC").all();
  const topPages=db.prepare(`SELECT page,COUNT(*) c FROM events WHERE type IN ('page_view','product_view') AND page<>''
    GROUP BY page ORDER BY c DESC LIMIT 8`).all();
  const hourly=db.prepare(`SELECT strftime('%H:00',ts/1000,'unixepoch','localtime') h,COUNT(*) c,SUM(type='error') e
    FROM events WHERE ts>? GROUP BY h ORDER BY h`).all(now-86400000);
  const errors24=last24.e||0;
  const sf=sessionsAndFunnel(db,7);
  const alerts=db.prepare("SELECT * FROM alerts WHERE acked=0 ORDER BY id DESC LIMIT 5").all();
  const storage=storageInfo(db);
  return {totalEvents:total,eventsLastHour:lastHour.c,errorsLastHour:lastHour.e||0,
    eventsLast24h:last24.c,errorRate24h:last24.c?Math.round(errors24/last24.c*10000)/100:0,
    activeUsers24h:last24.u,revenue24h:last24.rev||0,byType,byTopic,topPages,hourly,
    sessions:sf.totalSessions,conversionPct:sf.conversionPct,funnel:sf.funnel,
    openAlerts:alerts,storage,stream:streamStatus(db),queryMs:Math.round((performance.now()-t0)*10)/10};
}

// ---- query explorer
const GROUP_COLS:Record<string,string>={type:"type",topic:"topic",page:"page",device:"device",city:"city",
  status:"status",source:"source",hour:"strftime('%Y-%m-%d %H:00',ts/1000,'unixepoch','localtime')",
  day:"strftime('%Y-%m-%d',ts/1000,'unixepoch','localtime')"};
export interface QuerySpec{type?:string;topic?:string;page?:string;device?:string;status?:string;days?:number;groupBy:string}
export function runQuery(db:DB,spec:QuerySpec){
  const col=GROUP_COLS[spec.groupBy];if(!col)throw new Error(`Cannot group by ${spec.groupBy}`);
  const where=["ts>?"];const params:any[]=[Date.now()-(spec.days||7)*86400000];
  for(const k of ["type","topic","page","device","status"] as const){
    if(spec[k]){where.push(`${k}=?`);params.push(k==="status"?Number(spec[k]):spec[k]);}
  }
  const t0=performance.now();
  const rows=db.prepare(`SELECT ${col} AS grp,COUNT(*) events,COUNT(DISTINCT user_id) users,
    SUM(type='error') errors,ROUND(AVG(latency_ms),1) avgLatencyMs,ROUND(SUM(value)) revenue
    FROM events WHERE ${where.join(" AND ")} GROUP BY grp ORDER BY events DESC LIMIT 50`).all(...params) as any[];
  const ms=performance.now()-t0;
  const label=`group by ${spec.groupBy}`+(spec.type?` type=${spec.type}`:"")+(spec.device?` device=${spec.device}`:"")+
    (spec.page?` page=${spec.page}`:"")+(spec.topic?` topic=${spec.topic}`:"")+` last ${spec.days||7}d`;
  db.prepare("INSERT INTO query_log(label,ms,rows,created_at) VALUES(?,?,?,?)").run(label,ms,rows.length,Date.now());
  return {rows,queryMs:Math.round(ms*100)/100,label};
}
export function queryHistory(db:DB){
  return {recent:db.prepare("SELECT * FROM query_log ORDER BY id DESC LIMIT 15").all(),
    slowest:db.prepare("SELECT * FROM query_log ORDER BY ms DESC LIMIT 5").all()};
}

// ---- performance / storage / retention
export function storageInfo(db:DB){
  const pageCount=(db.prepare("PRAGMA page_count").get() as any).page_count;
  const pageSize=(db.prepare("PRAGMA page_size").get() as any).page_size;
  const bytes=pageCount*pageSize;
  const total=(db.prepare("SELECT COUNT(*) c FROM events").get() as any).c;
  const now=Date.now();
  const tier=(from:number,to:number)=>(db.prepare("SELECT COUNT(*) c FROM events WHERE ts>? AND ts<=?").get(from,to) as any).c;
  return {dbBytes:bytes,totalEvents:total,bytesPerEvent:total?Math.round(bytes/total):0,
    tiers:{hot:tier(now-86400000,now+86400000),warm:tier(now-7*86400000,now-86400000),cold:tier(0,now-7*86400000)},
    retentionDays:Number(setting(db,"retention_days",process.env.RETENTION_DAYS||"30")),
    partitions:db.prepare(`SELECT topic,COUNT(DISTINCT partition) partitions,COUNT(*) events
      FROM events GROUP BY topic ORDER BY events DESC`).all(),
    rollups:(db.prepare("SELECT COUNT(*) c FROM rollups").get() as any).c};
}
export function performanceInfo(db:DB){
  const batches=db.prepare("SELECT * FROM batches ORDER BY id DESC LIMIT 25").all() as any[];
  const lat=db.prepare("SELECT latency_ms FROM events ORDER BY latency_ms").all() as any[];
  const pct=(p:number)=>lat.length?Math.round(lat[Math.min(lat.length-1,Math.floor(p*lat.length))].latency_ms):0;
  const best=db.prepare("SELECT MAX(eps) m,AVG(eps) a FROM batches WHERE received>=100").get() as any;
  const dl=(db.prepare("SELECT COUNT(*) c FROM dead_letter").get() as any).c;
  const dup=(db.prepare("SELECT COALESCE(SUM(duplicates),0) s,COALESCE(SUM(rejected),0) r,COALESCE(SUM(late),0) l FROM batches").get() as any);
  return {batches,bestBatchEps:Math.round(best.m||0),avgBatchEps:Math.round(best.a||0),
    latency:{p50:pct(0.5),p95:pct(0.95),p99:pct(0.99)},
    deadLetter:dl,duplicatesSkipped:dup.s,rejectedTotal:dup.r,lateTotal:dup.l,
    storage:storageInfo(db),queries:queryHistory(db),stream:streamStatus(db)};
}
export function applyRetention(db:DB,days:number){
  if(!(days>=1&&days<=3650))throw new Error("Retention must be 1–3650 days.");
  setSetting(db,"retention_days",String(days));
  const cutoff=Date.now()-days*86400000;
  // roll up cold hours before deleting raw rows (storage tier compaction)
  const rolled=db.prepare(`INSERT INTO rollups(hour,events,errors,users,revenue)
    SELECT strftime('%Y-%m-%d %H:00',ts/1000,'unixepoch'),COUNT(*),SUM(type='error'),COUNT(DISTINCT user_id),SUM(value)
    FROM events WHERE ts<=? GROUP BY 1 ON CONFLICT(hour) DO UPDATE SET events=excluded.events,
    errors=excluded.errors,users=excluded.users,revenue=excluded.revenue`).run(cutoff);
  const del=db.prepare("DELETE FROM events WHERE ts<=?").run(cutoff);
  audit(db,"retention",`Retention ${days}d: rolled up ${rolled.changes} hour(s), deleted ${del.changes} raw event(s)`);
  return {retentionDays:days,rolledUpHours:rolled.changes,deletedEvents:del.changes,storage:storageInfo(db)};
}
export function compactCold(db:DB){
  const cutoff=Date.now()-7*86400000;
  const rolled=db.prepare(`INSERT INTO rollups(hour,events,errors,users,revenue)
    SELECT strftime('%Y-%m-%d %H:00',ts/1000,'unixepoch'),COUNT(*),SUM(type='error'),COUNT(DISTINCT user_id),SUM(value)
    FROM events WHERE ts<=? GROUP BY 1 ON CONFLICT(hour) DO UPDATE SET events=excluded.events,
    errors=excluded.errors,users=excluded.users,revenue=excluded.revenue`).run(cutoff);
  audit(db,"compact",`Compacted cold tier into ${rolled.changes} hourly rollup(s)`);
  return {rolledUpHours:rolled.changes,storage:storageInfo(db)};
}

// ---- alerts
export function alertRules(db:DB){
  return {errorRatePct:Number(setting(db,"alert_error_rate","5")),
    minEvents:Number(setting(db,"alert_min_events","100"))};
}
export function evaluateAlerts(db:DB,at=Date.now()){
  const rules=alertRules(db);const created:any[]=[];
  const win=db.prepare("SELECT COUNT(*) c,SUM(type='error') e FROM events WHERE ts>? AND ts<=?")
    .get(at-3600000,at) as any;
  const rate=win.c?((win.e||0)/win.c)*100:0;
  if(win.c>=rules.minEvents&&rate>rules.errorRatePct){
    const key=`error-rate-${new Date(at).toISOString().slice(0,13)}`;
    const exists=db.prepare("SELECT id FROM alerts WHERE dedup_key=?").get(key);
    if(!exists){
      const msg=`Error rate ${rate.toFixed(1)}% in the last hour (${win.e} errors / ${win.c} events) — above the ${rules.errorRatePct}% threshold.`;
      const id=db.prepare("INSERT INTO alerts(kind,message,severity,created_at,dedup_key) VALUES(?,?,?,?,?)")
        .run("error-rate",msg,rate>15?"critical":"warning",at,key).lastInsertRowid;
      created.push({id,message:msg});
    }
  }
  return {windowEvents:win.c,windowErrors:win.e||0,errorRatePct:Math.round(rate*100)/100,rules,created};
}
export function listAlerts(db:DB){
  return {alerts:db.prepare("SELECT * FROM alerts ORDER BY id DESC LIMIT 50").all(),rules:alertRules(db),
    current:evaluateAlerts(db)};
}
export function ackAlert(db:DB,id:number){
  db.prepare("UPDATE alerts SET acked=1 WHERE id=?").run(id);
  audit(db,"alert-ack",`Alert ${id} acknowledged`);return {ok:true};
}
export function injectErrorSpike(db:DB,count=300){
  const now=Date.now();const evs:RawEvent[]=[];
  for(let i=0;i<count;i++)evs.push({event_id:makeId("spike"),ts:now-Math.floor(Math.random()*600000),
    user_id:`user-${1+Math.floor(Math.random()*900)}`,type:"error",topic:"errors",page:"/checkout",
    device:"mobile",city:"Karachi",status:503,latency_ms:1500+Math.random()*2000,value:0,source:"spike"});
  const r=ingest(db,evs,"spike");
  const ev=evaluateAlerts(db);
  audit(db,"error-spike",`Injected ${r.accepted} error events to test alerting`);
  return {ingest:r,evaluation:ev};
}

// ---- upload parsing: JSON array / NDJSON / CSV / plain log lines
export function parseUpload(filename:string,text:string):unknown[]{
  const lower=filename.toLowerCase();
  if(lower.endsWith(".json")){
    const data=JSON.parse(text);
    if(Array.isArray(data))return data;
    if(Array.isArray(data.events))return data.events;
    throw new Error("JSON must be an array of events (or {events:[...]}).");
  }
  const lines=text.split(/\r?\n/).filter(l=>l.trim());
  if(lower.endsWith(".ndjson")||lines[0]?.trim().startsWith("{")){
    return lines.map(l=>{try{return JSON.parse(l);}catch{return {bad_line:l};}});
  }
  if(lower.endsWith(".csv")||lines[0]?.includes(",")){
    const head=splitCsv(lines[0]).map(h=>h.trim().toLowerCase());
    return lines.slice(1).map(line=>{
      const cells=splitCsv(line);const o:any={};
      head.forEach((h,i)=>{o[h]=cells[i];});
      return normalizeRow(o);
    });
  }
  // plain log lines: "2026-12-22T10:15:00Z ERROR /checkout 503 user-12" (best effort)
  return lines.map((line,i)=>{
    const tsMatch=line.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/);
    const statusMatch=line.match(/\b([1-5]\d{2})\b/);
    const pageMatch=line.match(/(\/[A-Za-z0-9_\-/]*)/);
    const isError=/error|fail|exception|5\d{2}/i.test(line);
    return {event_id:`log-${Date.now().toString(36)}-${i}`,ts:tsMatch?Date.parse(tsMatch[0]):Date.now(),
      user_id:(line.match(/user[-_ ]?(\d+)/i)?.[0]||"log-user").replace(/\s/g,"-"),
      type:isError?"error":"api_log",topic:isError?"errors":"logs",page:pageMatch?pageMatch[1]:"",
      status:statusMatch?Number(statusMatch[1]):isError?500:200,latency_ms:0,value:0};
  });
}
function splitCsv(line:string):string[]{
  const out:string[]=[];let cur="";let q=false;
  for(const ch of line){if(ch==='"')q=!q;else if(ch===","&&!q){out.push(cur);cur="";}else cur+=ch;}
  out.push(cur);return out.map(s=>s.replace(/^"|"$/g,""));
}
function normalizeRow(o:any){
  const tsRaw=o.ts??o.timestamp??o.time??o.date;
  const ts=typeof tsRaw==="number"?tsRaw:/^\d+$/.test(String(tsRaw||""))?Number(tsRaw):Date.parse(String(tsRaw||""));
  return {event_id:o.event_id||o.id||makeId("upload"),ts,user_id:o.user_id||o.user||"upload-user",
    type:o.type||o.event||"page_view",topic:o.topic||"clickstream",page:o.page||o.url||"",
    device:o.device||"desktop",city:o.city||"",status:Number(o.status||200),
    latency_ms:Number(o.latency_ms||o.latency||0),value:Number(o.value||o.amount||0)};
}
export function uploadEvents(db:DB,filename:string,contentBase64:string){
  const buf=Buffer.from(contentBase64,"base64");
  const max=(Number(process.env.MAX_UPLOAD_MB)||10)*1024*1024;
  if(buf.length>max)throw new Error(`File too large. Maximum ${max/1024/1024} MB.`);
  if(!/\.(json|ndjson|csv|log|txt)$/i.test(filename))
    throw new Error("Please upload a .json, .ndjson, .csv, .log or .txt file.");
  let rows:unknown[];
  try{rows=parseUpload(filename,buf.toString("utf8"));}
  catch(e:any){throw new Error(`Could not parse ${filename}: ${e.message}`);}
  if(rows.length>100000)throw new Error("Too many events in one upload (max 100,000). Split the file.");
  const normalized=rows.map(r=>(r&&typeof r==="object"&&!("ts" in (r as any))&&("timestamp" in (r as any)))?normalizeRow(r):r);
  const result=ingest(db,normalized,"upload");
  audit(db,"upload",`${filename}: ${result.accepted} accepted, ${result.duplicates} duplicates, ${result.rejected} rejected`);
  evaluateAlerts(db);
  return {filename,...result};
}

// ---- burst + replay + history
export function burst(db:DB,count:number){
  if(!(count>=100&&count<=50000))throw new Error("Burst must be 100–50,000 events.");
  const evs:RawEvent[]=[];
  while(evs.length<count)evs.push(...liveBatch(1000,1));
  const r=ingest(db,evs.slice(0,count).map(e=>({...e,source:"burst"})),"burst");
  audit(db,"burst",`Burst of ${count} events ingested at ${Math.round(r.eps)} events/sec`);
  return r;
}
export function replay(db:DB,hours:number){
  if(!(hours>=1&&hours<=24*30))throw new Error("Replay window must be 1 hour to 30 days.");
  const since=Date.now()-hours*3600000;
  const rows=db.prepare("SELECT * FROM events WHERE ts>? ORDER BY ts LIMIT 20000").all(since) as any[];
  const runId=makeId("run");
  const clones=rows.map(r=>({event_id:`replay-${runId}-${r.event_id}`.slice(0,120),ts:r.ts,user_id:r.user_id,
    type:r.type,topic:r.topic,page:r.page,device:r.device,city:r.city,status:r.status,
    latency_ms:r.latency_ms,value:r.value,source:"replay"}));
  const r=ingest(db,clones,"replay");
  audit(db,"replay",`Replayed ${r.accepted} stored events from last ${hours}h at ${Math.round(r.eps)} events/sec`);
  return {hours,sourceEvents:rows.length,...r};
}
export function history(db:DB,search=""){
  const like=`%${search}%`;
  return {
    events:db.prepare(`SELECT event_id,ts,received_at,user_id,type,topic,partition,page,device,city,status,latency_ms,value,source,late
      FROM events WHERE (?='' OR type LIKE ? OR page LIKE ? OR user_id LIKE ? OR event_id LIKE ?)
      ORDER BY id DESC LIMIT 60`).all(search,like,like,like,like),
    batches:db.prepare("SELECT * FROM batches ORDER BY id DESC LIMIT 15").all(),
    audit:db.prepare("SELECT * FROM audit ORDER BY id DESC LIMIT 25").all(),
    deadLetter:db.prepare("SELECT * FROM dead_letter ORDER BY id DESC LIMIT 10").all(),
    sources:db.prepare("SELECT source,COUNT(*) events FROM events GROUP BY source ORDER BY events DESC").all(),
  };
}
export function meta(db:DB){
  return {types:db.prepare("SELECT DISTINCT type FROM events ORDER BY type").all().map((r:any)=>r.type),
    topics:db.prepare("SELECT DISTINCT topic FROM events ORDER BY topic").all().map((r:any)=>r.topic),
    pages:db.prepare("SELECT DISTINCT page FROM events WHERE page<>'' ORDER BY page").all().map((r:any)=>r.page),
    devices:db.prepare("SELECT DISTINCT device FROM events ORDER BY device").all().map((r:any)=>r.device)};
}
