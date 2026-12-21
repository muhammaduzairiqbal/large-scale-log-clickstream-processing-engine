import { describe,it,expect,beforeEach } from "vitest";
import { openDb,type DB } from "../server/db";
import * as S from "../server/service";
let db:DB;beforeEach(()=>{db=openDb(":memory:");});
const ev=(id:string,ts:number,extra:any={})=>({event_id:id,ts,user_id:"user-1",type:"page_view",topic:"clickstream",
  page:"/home",device:"mobile",city:"Lahore",status:200,latency_ms:50,value:0,...extra});
describe("ingestion correctness",()=>{
  it("dedups by event_id",()=>{
    const now=Date.now();const r1=S.ingest(db,[ev("a",now),ev("a",now),ev("b",now)],"test",now);
    expect(r1.accepted).toBe(2);expect(r1.duplicates).toBe(1);
    const r2=S.ingest(db,[ev("a",now)],"test",now);expect(r2.accepted).toBe(0);expect(r2.duplicates).toBe(1);
  });
  it("rejects malformed events to dead letter, keeps good ones",()=>{
    const now=Date.now();
    const r=S.ingest(db,[ev("ok",now),{event_id:"bad"},null,"junk",ev("neg",now,{latency_ms:-5}),
      ev("badstatus",now,{status:999})],"test",now);
    expect(r.accepted).toBe(1);expect(r.rejected).toBe(5);
    expect((db.prepare("SELECT COUNT(*) c FROM dead_letter").get() as any).c).toBe(5);
  });
  it("flags late / out-of-order events but still stores them in event-time order",()=>{
    const now=Date.now();
    const r=S.ingest(db,[ev("new",now),ev("old",now-3*3600000),ev("mid",now-3600000)],"test",now);
    expect(r.accepted).toBe(3);expect(r.late).toBe(2);
    const rows=db.prepare("SELECT event_id FROM events ORDER BY ts").all() as any[];
    expect(rows.map(x=>x.event_id)).toEqual(["old","mid","new"]);
  });
  it("partitions by topic and hour",()=>{
    const ts=Date.parse("2026-12-22T10:15:00Z");
    S.ingest(db,[ev("p1",ts),ev("p2",ts,{type:"error",topic:"errors",status:500})],"test",ts);
    const rows=db.prepare("SELECT partition FROM events ORDER BY event_id").all() as any[];
    expect(rows[0].partition).toBe("clickstream/2026-12-22T10");
    expect(rows[1].partition).toBe("errors/2026-12-22T10");
  });
  it("huge burst ingests with measured eps",()=>{
    const r=S.burst(db,5000);expect(r.accepted).toBe(5000);expect(r.eps).toBeGreaterThan(1000);
    expect(()=>S.burst(db,999999)).toThrow();
  });
});
describe("sessionization and funnel",()=>{
  it("splits sessions on a 30-minute gap",()=>{
    const t0=Date.now()-86400000;
    const rows=[0,10,20,80,90].map((m,i)=>({user_id:"u1",ts:t0+m*60000,type:"page_view",page:"/home",value:0}));
    const sessions=S.sessionize(rows);expect(sessions.length).toBe(2);
    expect(sessions[0].events).toBe(3);expect(sessions[1].events).toBe(2);
  });
  it("funnel requires steps in order",()=>{
    const t0=Date.now()-86400000;const mk=(types:string[])=>types.map((type,i)=>
      ({user_id:"u1",ts:t0+i*60000,type,page:"/x",value:type==="purchase"?5000:0}));
    const good=S.sessionize(mk(["page_view","product_view","add_to_cart","checkout_start","purchase"]));
    const bad=S.sessionize(mk(["purchase","page_view","add_to_cart"]));
    const f=S.funnelFromSessions([...good,...bad]);
    expect(f[0].sessions).toBe(2);expect(f[4].sessions).toBe(1);expect(f[4].pctOfStart).toBe(50);
  });
  it("seed produces rich sessions, funnel and an error-spike alert",()=>{
    const r=S.seedIfEmpty(db);expect(r.events).toBeGreaterThan(10000);
    const sf=S.sessionsAndFunnel(db,7);
    expect(sf.totalSessions).toBeGreaterThan(1000);expect(sf.funnel[4].sessions).toBeGreaterThan(100);
    expect(sf.conversionPct).toBeGreaterThan(1);expect(sf.queryMs).toBeGreaterThan(0);
    const alerts=S.listAlerts(db);expect(alerts.alerts.length).toBeGreaterThan(0);
  });
});
describe("upload parsing",()=>{
  it("parses JSON, NDJSON, CSV and log lines",()=>{
    const now=Date.now();
    expect(S.parseUpload("a.json",JSON.stringify([ev("j1",now)]))).toHaveLength(1);
    expect(S.parseUpload("a.ndjson",`{"event_id":"n1","ts":${now},"user_id":"u","type":"page_view"}\n{"bad json`)).toHaveLength(2);
    const csv=`event_id,timestamp,user_id,type,page,status\nc1,${new Date(now).toISOString()},user-9,product_view,/product/shoes,200`;
    const rows=S.parseUpload("a.csv",csv) as any[];
    expect(rows[0].event_id).toBe("c1");expect(rows[0].ts).toBeGreaterThan(0);
    const logs=S.parseUpload("a.log","2026-12-22T10:15:00 ERROR /checkout 503 user-12\n2026-12-22T10:16:00 INFO /home 200 user-3") as any[];
    expect(logs[0].type).toBe("error");expect(logs[0].status).toBe(503);expect(logs[1].type).toBe("api_log");
  });
  it("upload rejects wrong type and broken JSON with clear errors",()=>{
    expect(()=>S.uploadEvents(db,"x.exe",Buffer.from("hi").toString("base64"))).toThrow(/json/i);
    expect(()=>S.uploadEvents(db,"x.json",Buffer.from("{oops").toString("base64"))).toThrow(/parse/i);
  });
  it("upload dedups and counts rejects end to end",()=>{
    const now=Date.now();const payload=JSON.stringify([ev("u1",now),ev("u1",now),{nope:true}]);
    const r=S.uploadEvents(db,"events.json",Buffer.from(payload).toString("base64"));
    expect(r.accepted).toBe(1);expect(r.duplicates).toBe(1);expect(r.rejected).toBe(1);
  });
});
describe("alerts, retention, replay, query",()=>{
  it("error spike fires one alert per hour and ack works",()=>{
    S.seedIfEmpty(db);const before=S.listAlerts(db).alerts.length;
    const r=S.injectErrorSpike(db,400);expect(r.ingest.accepted).toBe(400);
    const after=S.listAlerts(db);expect(after.current.errorRatePct).toBeGreaterThan(after.rules.errorRatePct);
    S.injectErrorSpike(db,400);
    expect(S.listAlerts(db).alerts.length).toBeLessThanOrEqual(before+1);
    const id=(after.alerts[0] as any).id;S.ackAlert(db,id);
    expect((db.prepare("SELECT acked FROM alerts WHERE id=?").get(id) as any).acked).toBe(1);
  });
  it("retention rolls up then deletes old raw events",()=>{
    const now=Date.now();
    S.ingest(db,[ev("old1",now-40*86400000),ev("new1",now)],"test",now);
    const r=S.applyRetention(db,30);
    expect(r.deletedEvents).toBe(1);expect(r.rolledUpHours).toBeGreaterThan(0);
    expect((db.prepare("SELECT COUNT(*) c FROM events").get() as any).c).toBe(1);
    expect(()=>S.applyRetention(db,0)).toThrow();
  });
  it("replay clones stored events with source=replay",()=>{
    const now=Date.now();S.ingest(db,[ev("r1",now-1000),ev("r2",now-2000)],"test",now);
    const r=S.replay(db,24);expect(r.accepted).toBe(2);
    expect((db.prepare("SELECT COUNT(*) c FROM events WHERE source='replay'").get() as any).c).toBe(2);
  });
  it("query explorer aggregates with measured ms and logs slowest",()=>{
    S.seedIfEmpty(db);
    const q=S.runQuery(db,{groupBy:"device",days:7});
    expect(q.rows.length).toBeGreaterThan(1);expect(q.queryMs).toBeGreaterThanOrEqual(0);
    expect(q.rows.reduce((a,r)=>a+r.events,0)).toBeGreaterThan(10000);
    expect(S.queryHistory(db).slowest.length).toBeGreaterThan(0);
    expect(()=>S.runQuery(db,{groupBy:"password; DROP TABLE events"})).toThrow();
  });
  it("storage tiers and bytes/event are computed from the real db",()=>{
    S.seedIfEmpty(db);const s=S.storageInfo(db);
    expect(s.dbBytes).toBeGreaterThan(0);expect(s.bytesPerEvent).toBeGreaterThan(0);
    expect(s.tiers.hot+s.tiers.warm+s.tiers.cold).toBe(s.totalEvents);
    expect(s.partitions.length).toBeGreaterThan(1);
  });
});
