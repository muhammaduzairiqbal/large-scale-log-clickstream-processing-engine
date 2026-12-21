import { useCallback, useEffect, useRef, useState } from "react";
import { api, post, fmtNum, fmtRs, fmtBytes, fileToBase64 } from "./api";
import Assistant, { type AssistantActions } from "./Assistant";
import type { Screen } from "../shared/assistant";

const NAV:{id:Screen;label:string;icon:string}[]=[
  {id:"dashboard",label:"Dashboard",icon:"▦"},{id:"live",label:"Live Stream",icon:"●"},
  {id:"ingestion",label:"Ingestion / Sources",icon:"⇥"},{id:"sessions",label:"Sessions & Funnels",icon:"⧉"},
  {id:"query",label:"Query Explorer",icon:"⌕"},{id:"performance",label:"Performance",icon:"⚡"},
  {id:"alerts",label:"Alerts",icon:"⚠"},{id:"history",label:"History / Logs",icon:"☰"}];
const TITLES:Record<Screen,[string,string]>={
  dashboard:["Dashboard","Real-time counters, funnel health, top pages and open alerts — measured on the running engine."],
  live:["Live Stream","Simulated live clickstream with start / stop / rate control. Counters are measured, not animated."],
  ingestion:["Ingestion / Sources","Every way events enter: live simulator, file upload, API batches and bursts — with partitions."],
  sessions:["Sessions & Funnels","30-minute-gap sessionization and the ordered view → cart → checkout → purchase funnel."],
  query:["Query Explorer","Filter and aggregate stored events. Every query shows its measured milliseconds."],
  performance:["Performance","Measured throughput, latency percentiles, storage tiers and the retention policy."],
  alerts:["Alerts","Error-spike alerting with editable thresholds — inject a spike to see it fire."],
  history:["History / Logs","Searchable event log, ingestion batches, dead letters, audit trail and replay."]};
const COLORS=["#2563eb","#059669","#d97706","#7c3aed","#dc2626","#0891b2","#db2777","#65a30d"];
const time=(ts:number)=>new Date(ts).toLocaleString("en-GB",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",second:"2-digit"});

function Bars({rows,label,value,suffix=""}:{rows:any[];label:string;value:string;suffix?:string}){
  const max=Math.max(1,...rows.map(r=>Number(r[value])||0));
  return <div className="bars">{rows.map((r,i)=><div className="bar-row" key={i}>
    <span className="bar-label" title={String(r[label])}>{String(r[label])}</span>
    <div className="bar-track"><div className="bar-fill" style={{width:`${(Number(r[value])/max)*100}%`,background:COLORS[i%COLORS.length]}}/></div>
    <span className="bar-val">{fmtNum(Number(r[value]))}{suffix}</span></div>)}</div>;
}
function Kpi({label,value,sub}:{label:string;value:string;sub?:string}){
  return <div className="card kpi"><small>{label}</small><strong>{value}</strong>{sub&&<small>{sub}</small>}</div>;
}
function Tag({type}:{type:string}){
  const cls=type==="error"?"tag err":type==="purchase"?"tag buy":type==="api_log"?"tag log":"tag";
  return <span className={cls}>{type}</span>;
}

export default function App(){
  const[screen,setScreen]=useState<Screen>("dashboard");
  const[error,setError]=useState("");const[notice,setNotice]=useState("");
  const[ov,setOv]=useState<any>(null);const[meta,setMeta]=useState<any>(null);
  const[stream,setStream]=useState<any>(null);const[rate,setRateState]=useState(40);
  const[epsHistory,setEpsHistory]=useState<number[]>([]);
  const[sf,setSf]=useState<any>(null);const[perf,setPerf]=useState<any>(null);
  const[alerts,setAlerts]=useState<any>(null);const[hist,setHist]=useState<any>(null);
  const[search,setSearch]=useState("");
  const[qSpec,setQSpec]=useState({groupBy:"type",type:"",topic:"",page:"",device:"",status:"",days:7});
  const[qResult,setQResult]=useState<any>(null);
  const[uploadResult,setUploadResult]=useState<any>(null);
  const[retentionDays,setRetentionDays]=useState(30);
  const[replayHours,setReplayHours]=useState(24);
  const fileRef=useRef<HTMLInputElement>(null);

  const flash=(m:string)=>{setNotice(m);setError("");};
  const fail=(e:any)=>setError(e instanceof Error?e.message:String(e));
  const loadOverview=useCallback(async()=>{try{setOv(await api("/api/overview"));}catch(e){fail(e);}},[]);
  const loadStream=useCallback(async()=>{try{const s:any=await api("/api/stream");setStream(s);
    setEpsHistory(h=>[...h.slice(-29),Math.round(s.measuredEpsLast10s)]);}catch{}},[]);
  const loadScreen=useCallback(async(s:Screen)=>{
    try{
      if(s==="dashboard")await loadOverview();
      if(s==="live"||s==="ingestion")await loadStream();
      if(s==="sessions")setSf(await api("/api/sessions?days=7"));
      if(s==="performance"){const p:any=await api("/api/performance");setPerf(p);setRetentionDays(p.storage.retentionDays);}
      if(s==="alerts")setAlerts(await api("/api/alerts"));
      if(s==="history")setHist(await api(`/api/history?search=${encodeURIComponent(search)}`));
      if(s==="query"&&!qResult)await runQuery(qSpec);
    }catch(e){fail(e);}
  },[loadOverview,loadStream,search,qResult,qSpec]);
  useEffect(()=>{api("/api/meta").then(setMeta).catch(fail);loadOverview();loadStream();},[loadOverview,loadStream]);
  useEffect(()=>{loadScreen(screen);},[screen]); // eslint-disable-line
  useEffect(()=>{ // live polling while stream runs or on live/dashboard screens
    const id=setInterval(()=>{if(screen==="live"||screen==="dashboard"){loadStream();if(screen==="dashboard")loadOverview();}},2000);
    return ()=>clearInterval(id);
  },[screen,loadStream,loadOverview]);

  async function runQuery(spec:any){
    const qs=new URLSearchParams(Object.entries(spec).filter(([,v])=>v!==""&&v!=null).map(([k,v])=>[k,String(v)]));
    setQResult(await api(`/api/query?${qs}`));
  }
  const startStream=async()=>{const s:any=await post("/api/stream/start",{rate});setStream(s);
    return `Live stream started at ${rate} events per second. Watch the counters move on the Live Stream screen.`;};
  const stopStream=async()=>{const s:any=await post("/api/stream/stop");setStream(s);
    return `Live stream stopped. ${fmtNum(s.totalLive)} live events were ingested this run.`;};
  const actions:AssistantActions={
    navigate:setScreen,startStream,stopStream,
    setRate:async n=>{setRateState(n);const s:any=await post("/api/stream/rate",{rate:n});setStream(s);
      return `Live rate set to ${n} events per second${s.running?"":" (stream is stopped — say start the stream)"}.`;},
    funnel:async()=>{const d:any=await api("/api/sessions?days=7");setSf(d);
      const f=d.funnel;return `Funnel (7 days, ${fmtNum(d.totalSessions)} sessions): page view ${fmtNum(f[0].sessions)} → product view ${fmtNum(f[1].sessions)} → add to cart ${fmtNum(f[2].sessions)} → checkout ${fmtNum(f[3].sessions)} → purchase ${fmtNum(f[4].sessions)}. Overall conversion ${d.conversionPct}% of sessions, revenue ${fmtRs(d.revenue)}.`;},
    topPages:async()=>{const d:any=await api("/api/overview");setOv(d);
      return `Top pages: ${d.topPages.slice(0,5).map((p:any)=>`${p.page} (${fmtNum(p.c)} views)`).join(", ")}.`;},
    errorRate:async()=>{const d:any=await api("/api/alerts");setAlerts(d);
      return `Error rate in the last hour is ${d.current.errorRatePct}% (${d.current.windowErrors} errors / ${fmtNum(d.current.windowEvents)} events). Alert threshold is ${d.rules.errorRatePct}%.`;},
    slowestQuery:async()=>{const p:any=await api("/api/performance");setPerf(p);
      const s=p.queries.slowest[0];return s?`Slowest recorded query: "${s.label}" took ${s.ms.toFixed(1)} ms and returned ${s.rows} rows.`:"No queries recorded yet — run one in Query Explorer first.";},
    replay:async h=>{const r:any=await post("/api/replay",{hours:h});loadOverview();
      return `Replay done: ${fmtNum(r.accepted)} stored events from the last ${h} hours re-ingested at ${fmtNum(r.eps)} events/sec (${r.duplicates} duplicates skipped).`;},
    alerts:async()=>{const d:any=await api("/api/alerts");setAlerts(d);
      const open=d.alerts.filter((a:any)=>!a.acked);
      return open.length?`${open.length} open alert(s). Latest: ${open[0].message}`:"No open alerts. Error rate is within threshold.";},
    throughput:async()=>{const p:any=await api("/api/performance");setPerf(p);
      return `Measured throughput: best batch ${fmtNum(p.bestBatchEps)} events/sec, average batch ${fmtNum(p.avgBatchEps)} events/sec. Live stream is ${p.stream.running?`running at ${p.stream.rate}/sec target, ${p.stream.measuredEpsLast10s.toFixed(1)}/sec measured over the last 10 seconds`:"stopped"}.`;},
    sessions:async()=>{const d:any=await api("/api/sessions?days=7");setSf(d);
      return `${fmtNum(d.totalSessions)} sessions from ${fmtNum(d.uniqueUsers)} users in 7 days (30-minute gap). Average ${d.avgEventsPerSession} events and ${d.avgDurationSec} seconds per session. Sessionization scanned ${fmtNum(d.eventsScanned)} events in ${d.queryMs} ms.`;},
    storage:async()=>{const p:any=await api("/api/performance");setPerf(p);const s=p.storage;
      return `Storage: ${fmtBytes(s.dbBytes)} for ${fmtNum(s.totalEvents)} events — ${s.bytesPerEvent} bytes per event. Tiers: hot ${fmtNum(s.tiers.hot)}, warm ${fmtNum(s.tiers.warm)}, cold ${fmtNum(s.tiers.cold)}. Retention policy ${s.retentionDays} days.`;},
    burst:async n=>{const r:any=await post("/api/burst",{count:n});loadOverview();
      return `Burst done: ${fmtNum(r.accepted)} events accepted in ${r.durationMs.toFixed(0)} ms — measured ${fmtNum(r.eps)} events/sec.`;},
    injectSpike:async()=>{const r:any=await post("/api/alerts/inject-spike",{count:300});
      const d:any=await api("/api/alerts");setAlerts(d);setScreen("alerts");
      return `Injected ${r.ingest.accepted} error events. Error rate now ${r.evaluation.errorRatePct}% — ${r.evaluation.created.length?"a new alert fired. See the Alerts screen.":"no new alert (one already exists for this hour)."}`;},
    resetSeed:async()=>{const r:any=await post("/api/seed/reset");loadOverview();
      return `Data reset. ${fmtNum(r.events)} seed events loaded (10 days).`;},
  };

  async function onUpload(file:File){
    try{const contentBase64=await fileToBase64(file);
      const r:any=await post("/api/upload",{filename:file.name,contentBase64});
      setUploadResult(r);flash(`Upload ${file.name}: ${fmtNum(r.accepted)} accepted, ${r.duplicates} duplicates skipped, ${r.rejected} rejected (dead-letter), ${r.late} late — ${fmtNum(r.eps)} events/sec.`);
      loadOverview();
    }catch(e){fail(e);}
  }

  const streamControls=(<div className="card">
    <h2><span className={`live-dot ${stream?.running?"on":""}`}/>Live stream {stream?.running?"RUNNING":"STOPPED"}</h2>
    <div className="row">
      <label>Rate: {rate} events/sec
        <input type="range" min={1} max={500} value={rate} onChange={e=>setRateState(Number(e.target.value))}/></label>
      <button className="btn" onClick={async()=>{try{flash(await actions.setRate(rate));}catch(e){fail(e);}}}>Apply rate</button>
      {!stream?.running
        ?<button className="btn primary" onClick={async()=>{try{flash(await startStream());loadStream();}catch(e){fail(e);}}}>▶ Start stream</button>
        :<button className="btn danger" onClick={async()=>{try{flash(await stopStream());}catch(e){fail(e);}}}>■ Stop stream</button>}
    </div>
    <div className="kpis">
      <Kpi label="Measured eps (last 10s)" value={stream?stream.measuredEpsLast10s.toFixed(1):"—"} sub={`target ${stream?.rate??rate}/sec`}/>
      <Kpi label="Events last minute" value={stream?fmtNum(stream.eventsLastMinute):"—"}/>
      <Kpi label="Live events this run" value={stream?fmtNum(stream.totalLive):"—"}/>
      <Kpi label="Last batch throughput" value={stream?fmtNum(stream.lastEps)+" eps":"—"} sub="measured insert rate"/>
    </div>
    {epsHistory.length>2&&<><h3>Measured events/sec (polling history)</h3>
      <Bars rows={epsHistory.map((v,i)=>({t:`-${(epsHistory.length-i)*2}s`,v}))} label="t" value="v"/></>}
  </div>);

  return <div className="layout">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">≋</div>
        <div><strong>StreamLens</strong><small>Log &amp; Clickstream Engine</small></div></div>
      <nav>{NAV.map(n=><button key={n.id} className={`nav ${screen===n.id?"active":""}`}
        onClick={()=>setScreen(n.id)}><span>{n.icon}</span>{n.label}</button>)}</nav>
      <p className="side-note"><span className={`live-dot ${stream?.running?"on":""}`}/>
        {stream?.running?`Live at ${stream.rate} events/sec`:"Stream stopped"}<br/>
        Single-node engine: topics, partitions, batching, sessionization, funnels, replay.
        Manual controls or the assistant — your choice.</p>
    </aside>
    <main className="main">
      <div className="topbar"><h1>{TITLES[screen][0]}</h1><p className="muted">{TITLES[screen][1]}</p></div>
      {error&&<div className="alert error">{error}</div>}
      {notice&&<div className="alert ok">{notice}</div>}

      {screen==="dashboard"&&ov&&<>
        <div className="kpis">
          <Kpi label="Total events stored" value={fmtNum(ov.totalEvents)} sub={`${ov.storage.bytesPerEvent} bytes/event · ${fmtBytes(ov.storage.dbBytes)}`}/>
          <Kpi label="Events last 24h" value={fmtNum(ov.eventsLast24h)} sub={`${fmtNum(ov.eventsLastHour)} in the last hour`}/>
          <Kpi label="Error rate (24h)" value={ov.errorRate24h+"%"} sub={`${fmtNum(ov.errorsLastHour)} errors last hour`}/>
          <Kpi label="Sessions (7 days)" value={fmtNum(ov.sessions)} sub={`${ov.conversionPct}% converted to purchase`}/>
          <Kpi label="Active users (24h)" value={fmtNum(ov.activeUsers24h)} sub={`revenue ${fmtRs(ov.revenue24h)}`}/>
          <Kpi label="Live stream" value={ov.stream.running?ov.stream.measuredEpsLast10s.toFixed(0)+" eps":"stopped"}
            sub={ov.stream.running?`target ${ov.stream.rate}/sec`:"start it on Live Stream"}/>
        </div>
        {ov.openAlerts.length>0&&<div className="card"><h2>⚠ Open alerts</h2>
          <ul className="alerts">{ov.openAlerts.map((a:any)=><li key={a.id}><strong>{a.severity}:</strong> {a.message} <small>({time(a.created_at)})</small></li>)}</ul>
          <button className="btn small" onClick={()=>setScreen("alerts")}>Open Alerts</button></div>}
        <div className="grid2">
          <div className="card"><h2>Events by hour (last 24h)</h2>
            <Bars rows={ov.hourly.map((h:any)=>({h:h.h,c:h.c}))} label="h" value="c"/></div>
          <div className="card"><h2>Events by type</h2><Bars rows={ov.byType} label="type" value="c"/>
            <h3>By topic</h3><Bars rows={ov.byTopic} label="topic" value="c"/></div>
        </div>
        <div className="grid2">
          <div className="card"><h2>Top pages</h2><Bars rows={ov.topPages} label="page" value="c"/></div>
          <div className="card"><h2>Funnel (7 days)</h2>
            {ov.funnel.map((f:any,i:number)=><div className="funnel-row" key={f.step}>
              <span>{f.step.replace(/_/g," ")}</span>
              <div className="funnel-bar" style={{width:`${Math.max(2,f.pctOfStart)}%`,opacity:1-i*0.13}}/>
              <span>{fmtNum(f.sessions)} sessions · {f.pctOfStart}%</span></div>)}
            <small>Dashboard query measured {ov.queryMs} ms. <button className="btn small" onClick={()=>setScreen("sessions")}>Sessions &amp; Funnels</button></small></div>
        </div>
      </>}

      {screen==="live"&&<>
        {streamControls}
        <div className="card"><h2>Live event feed (latest 25)</h2>
          <div className="feed">{(stream?.recent||[]).map((e:any)=><div key={e.event_id}>
            {time(e.ts)} <Tag type={e.type}/> {e.page||"—"} · {e.user_id} · {e.device} · {e.city} · {e.status} · {Math.round(e.latency_ms)}ms{e.value?` · ${fmtRs(e.value)}`:""} · <em>{e.source}</em>
          </div>)}</div>
          <small>Feed refreshes every 2 seconds. Start the stream and watch new events arrive with counters moving.</small></div>
      </>}

      {screen==="ingestion"&&<>
        {streamControls}
        <div className="grid2">
          <div className="card"><h2>Upload events file</h2>
            <p className="muted">JSON array, NDJSON, CSV (event_id, ts/timestamp, user_id, type, page, device, status, latency_ms, value)
              or plain log lines. Malformed rows go to the dead-letter count; duplicates are skipped by event_id; late events are flagged.</p>
            <input ref={fileRef} type="file" accept=".json,.ndjson,.csv,.log,.txt" style={{display:"none"}}
              onChange={e=>{const f=e.target.files?.[0];if(f)onUpload(f);e.target.value="";}}/>
            <button className="btn primary" onClick={()=>fileRef.current?.click()}>Choose file to upload</button>
            {uploadResult&&<><h3>Last upload: {uploadResult.filename}</h3>
              <p>{fmtNum(uploadResult.accepted)} accepted · {uploadResult.duplicates} duplicates · {uploadResult.rejected} rejected · {uploadResult.late} late · measured {fmtNum(uploadResult.eps)} eps</p>
              {uploadResult.rejects?.length>0&&<ul className="alerts">{uploadResult.rejects.map((r:any,i:number)=><li key={i}><small>{r.reason} — {r.sample}</small></li>)}</ul>}</>}
          </div>
          <div className="card"><h2>Burst / load test</h2>
            <p className="muted">Generate and ingest a large batch at once to measure real insert throughput on this machine.</p>
            <div className="row">{[1000,5000,20000].map(n=><button key={n} className="btn" onClick={async()=>{
              try{const r:any=await post("/api/burst",{count:n});
                flash(`Burst: ${fmtNum(r.accepted)} events in ${r.durationMs.toFixed(0)} ms = measured ${fmtNum(r.eps)} events/sec.`);loadOverview();}
              catch(e){fail(e);}}}>Burst {fmtNum(n)}</button>)}</div>
            <h3>API ingestion</h3>
            <p className="muted"><code>POST /api/ingest</code> with <code>{`{"events":[{event_id, ts, user_id, type, page, ...}]}`}</code> — validated with Zod, deduped, batched.</p>
            <button className="btn" onClick={async()=>{try{
              const now=Date.now();const events=Array.from({length:5},(_,i)=>({event_id:`manual-${now}-${i}`,ts:now,user_id:"manual-user",type:"page_view",page:"/home",device:"desktop",city:"Lahore",status:200,latency_ms:42,value:0}));
              const r:any=await post("/api/ingest",{events});flash(`API batch: ${r.accepted} accepted, ${r.duplicates} duplicates, ${fmtNum(r.eps)} eps.`);loadStream();}
              catch(e){fail(e);}}}>Send 5 test events via API</button>
          </div>
        </div>
        <div className="card"><h2>Topics &amp; partitions (topic / hour)</h2>
          <div className="table-wrap"><table><thead><tr><th>Topic</th><th>Partitions</th><th>Events</th></tr></thead>
          <tbody>{(ov?.storage.partitions||[]).map((p:any)=><tr key={p.topic}><td>{p.topic}</td><td>{p.partitions}</td><td>{fmtNum(p.events)}</td></tr>)}</tbody></table></div>
          <small>Like Kafka topics partitioned by time: each topic/hour is one partition, so queries and replay can target a slice.</small></div>
      </>}

      {screen==="sessions"&&sf&&<>
        <div className="kpis">
          <Kpi label="Sessions (7 days)" value={fmtNum(sf.totalSessions)} sub={`${fmtNum(sf.uniqueUsers)} unique users`}/>
          <Kpi label="Avg events / session" value={String(sf.avgEventsPerSession)} sub={`avg duration ${sf.avgDurationSec}s`}/>
          <Kpi label="Converted sessions" value={fmtNum(sf.convertedSessions)} sub={`${sf.conversionPct}% conversion`}/>
          <Kpi label="Session revenue" value={fmtRs(sf.revenue)}/>
          <Kpi label="Sessionization scan" value={fmtNum(sf.eventsScanned)+" events"} sub={`measured ${sf.queryMs} ms`}/>
        </div>
        <div className="card"><h2>Ordered funnel: view → cart → checkout → purchase</h2>
          {sf.funnel.map((f:any,i:number)=><div className="funnel-row" key={f.step}>
            <span><strong>{i+1}. {f.step.replace(/_/g," ")}</strong></span>
            <div className="funnel-bar" style={{width:`${Math.max(2,f.pctOfStart)}%`,opacity:1-i*0.13}}/>
            <span>{fmtNum(f.sessions)} · {f.pctOfStart}% of start{i>0?` · ${f.pctOfPrev}% of prev`:""}</span></div>)}
          <small>A session counts at a step only if the steps happen in order inside that session (30-minute inactivity gap).</small></div>
        <div className="card"><h2>Recent sessions</h2>
          <div className="table-wrap"><table><thead><tr><th>User</th><th>Started</th><th>Duration</th><th>Events</th><th>Pages</th><th>Converted</th><th>Revenue</th></tr></thead>
          <tbody>{sf.recent.map((s:any,i:number)=><tr key={i}><td>{s.user_id}</td><td>{time(s.start)}</td><td>{s.durationSec}s</td>
            <td>{s.events}</td><td>{s.pages}</td><td>{s.converted?<span className="pill good">purchase</span>:<span className="pill warn">no</span>}</td>
            <td>{s.revenue?fmtRs(s.revenue):"—"}</td></tr>)}</tbody></table></div></div>
      </>}

      {screen==="query"&&<>
        <div className="card"><h2>Build a query</h2>
          <div className="row">
            <label>Group by<select value={qSpec.groupBy} onChange={e=>setQSpec({...qSpec,groupBy:e.target.value})}>
              {["type","topic","page","device","city","status","source","hour","day"].map(g=><option key={g}>{g}</option>)}</select></label>
            <label>Event type<select value={qSpec.type} onChange={e=>setQSpec({...qSpec,type:e.target.value})}>
              <option value="">all</option>{(meta?.types||[]).map((t:string)=><option key={t}>{t}</option>)}</select></label>
            <label>Topic<select value={qSpec.topic} onChange={e=>setQSpec({...qSpec,topic:e.target.value})}>
              <option value="">all</option>{(meta?.topics||[]).map((t:string)=><option key={t}>{t}</option>)}</select></label>
            <label>Page<select value={qSpec.page} onChange={e=>setQSpec({...qSpec,page:e.target.value})}>
              <option value="">all</option>{(meta?.pages||[]).map((t:string)=><option key={t}>{t}</option>)}</select></label>
            <label>Device<select value={qSpec.device} onChange={e=>setQSpec({...qSpec,device:e.target.value})}>
              <option value="">all</option>{(meta?.devices||[]).map((t:string)=><option key={t}>{t}</option>)}</select></label>
            <label>Last days<input type="number" min={1} max={90} value={qSpec.days} style={{width:80}}
              onChange={e=>setQSpec({...qSpec,days:Number(e.target.value)})}/></label>
            <button className="btn primary" onClick={async()=>{try{await runQuery(qSpec);}catch(e){fail(e);}}}>Run query</button>
          </div>
          {qResult&&<><p><strong>{qResult.label}</strong> — measured <strong>{qResult.queryMs} ms</strong>, {qResult.rows.length} groups.</p>
          <Bars rows={qResult.rows.slice(0,12).map((r:any)=>({g:String(r.grp),events:r.events}))} label="g" value="events"/>
          <div className="table-wrap"><table><thead><tr><th>{qSpec.groupBy}</th><th>Events</th><th>Users</th><th>Errors</th><th>Avg latency</th><th>Revenue</th></tr></thead>
          <tbody>{qResult.rows.map((r:any,i:number)=><tr key={i}><td>{String(r.grp)}</td><td>{fmtNum(r.events)}</td><td>{fmtNum(r.users)}</td>
            <td>{fmtNum(r.errors||0)}</td><td>{r.avgLatencyMs} ms</td><td>{r.revenue?fmtRs(r.revenue):"—"}</td></tr>)}</tbody></table></div></>}
        </div>
      </>}

      {screen==="performance"&&perf&&<>
        <div className="kpis">
          <Kpi label="Best batch throughput" value={fmtNum(perf.bestBatchEps)+" eps"} sub="measured, batches ≥100 events"/>
          <Kpi label="Average batch throughput" value={fmtNum(perf.avgBatchEps)+" eps"}/>
          <Kpi label="Event latency p50 / p95 / p99" value={`${perf.latency.p50} / ${perf.latency.p95} / ${perf.latency.p99} ms`}/>
          <Kpi label="Storage" value={fmtBytes(perf.storage.dbBytes)} sub={`${fmtNum(perf.storage.totalEvents)} events · ${perf.storage.bytesPerEvent} B/event`}/>
          <Kpi label="Duplicates skipped" value={fmtNum(perf.duplicatesSkipped)} sub={`${fmtNum(perf.rejectedTotal)} rejected · ${fmtNum(perf.lateTotal)} late`}/>
          <Kpi label="Dead-letter samples" value={fmtNum(perf.deadLetter)} sub="malformed events kept for inspection"/>
        </div>
        <div className="grid2">
          <div className="card"><h2>Storage tiers</h2>
            <Bars rows={[{t:"hot (last 24h)",v:perf.storage.tiers.hot},{t:"warm (1–7 days)",v:perf.storage.tiers.warm},
              {t:"cold (older)",v:perf.storage.tiers.cold}]} label="t" value="v"/>
            <p className="muted">Hourly rollups stored: {perf.storage.rollups}. Compaction rolls cold hours into aggregates so raw rows can expire under retention.</p>
            <div className="row"><label>Retention (days)<input type="number" min={1} max={3650} value={retentionDays}
              style={{width:90}} onChange={e=>setRetentionDays(Number(e.target.value))}/></label>
              <button className="btn" onClick={async()=>{try{const r:any=await post("/api/compact");
                flash(`Cold tier compacted into ${r.rolledUpHours} hourly rollups.`);loadScreen("performance");}catch(e){fail(e);}}}>Compact cold tier</button>
              <button className="btn danger" onClick={async()=>{if(!confirm(`Apply retention: delete raw events older than ${retentionDays} days (after rollup)?`))return;
                try{const r:any=await post("/api/retention",{days:retentionDays});
                flash(`Retention applied: ${r.deletedEvents} raw events deleted, ${r.rolledUpHours} hours rolled up.`);loadScreen("performance");loadOverview();}catch(e){fail(e);}}}>Apply retention</button></div>
          </div>
          <div className="card"><h2>Slowest queries (measured)</h2>
            {perf.queries.slowest.length===0?<p className="muted">No queries yet — run one in Query Explorer.</p>:
            <div className="table-wrap"><table><thead><tr><th>Query</th><th>ms</th><th>Rows</th></tr></thead>
            <tbody>{perf.queries.slowest.map((q:any)=><tr key={q.id}><td>{q.label}</td><td>{q.ms.toFixed(1)}</td><td>{q.rows}</td></tr>)}</tbody></table></div>}
            <h3>Recent queries</h3>
            <div className="table-wrap"><table><thead><tr><th>Query</th><th>ms</th><th>When</th></tr></thead>
            <tbody>{perf.queries.recent.slice(0,6).map((q:any)=><tr key={q.id}><td>{q.label}</td><td>{q.ms.toFixed(1)}</td><td>{time(q.created_at)}</td></tr>)}</tbody></table></div>
          </div>
        </div>
        <div className="card"><h2>Ingestion batches (throughput history)</h2>
          <Bars rows={[...perf.batches].reverse().slice(-15).map((b:any)=>({t:`${b.source} ${fmtNum(b.received)}`,eps:Math.round(b.eps)}))} label="t" value="eps" suffix=" eps"/>
          <div className="table-wrap"><table><thead><tr><th>When</th><th>Source</th><th>Received</th><th>Accepted</th><th>Dup</th><th>Rejected</th><th>Late</th><th>Duration</th><th>eps</th></tr></thead>
          <tbody>{perf.batches.slice(0,12).map((b:any)=><tr key={b.id}><td>{time(b.created_at)}</td><td>{b.source}</td><td>{fmtNum(b.received)}</td>
            <td>{fmtNum(b.accepted)}</td><td>{b.duplicates}</td><td>{b.rejected}</td><td>{b.late}</td>
            <td>{b.duration_ms.toFixed(1)} ms</td><td><strong>{fmtNum(b.eps)}</strong></td></tr>)}</tbody></table></div></div>
      </>}

      {screen==="alerts"&&alerts&&<>
        <div className="kpis">
          <Kpi label="Error rate (last hour)" value={alerts.current.errorRatePct+"%"}
            sub={`${alerts.current.windowErrors} errors / ${fmtNum(alerts.current.windowEvents)} events`}/>
          <Kpi label="Threshold" value={alerts.rules.errorRatePct+"%"} sub={`min ${alerts.rules.minEvents} events/hour`}/>
          <Kpi label="Open alerts" value={String(alerts.alerts.filter((a:any)=>!a.acked).length)}/>
        </div>
        <div className="card"><h2>Alert rule &amp; test</h2>
          <div className="row">
            <label>Error-rate threshold %<input type="number" step="0.5" min={0.1} max={100} style={{width:90}}
              defaultValue={alerts.rules.errorRatePct} id="rule-rate"/></label>
            <label>Min events / hour<input type="number" min={1} style={{width:110}}
              defaultValue={alerts.rules.minEvents} id="rule-min"/></label>
            <button className="btn" onClick={async()=>{try{
              const errorRatePct=Number((document.getElementById("rule-rate") as HTMLInputElement).value);
              const minEvents=Number((document.getElementById("rule-min") as HTMLInputElement).value);
              setAlerts(await post("/api/alerts/rules",{errorRatePct,minEvents}));
              flash(`Alert rule saved: fire above ${errorRatePct}% errors (min ${minEvents} events/hour).`);}catch(e){fail(e);}}}>Save rule</button>
            <button className="btn primary" onClick={async()=>{try{flash(await actions.injectSpike());}catch(e){fail(e);}}}>Inject error spike (test)</button>
          </div>
          <small>Alerts are evaluated on ingestion and when this screen loads; one alert per hour per rule (no spam).</small></div>
        <div className="card"><h2>Alert history</h2>
          {alerts.alerts.length===0?<p className="muted">No alerts yet.</p>:
          <div className="table-wrap"><table><thead><tr><th>When</th><th>Severity</th><th>Message</th><th>Status</th><th></th></tr></thead>
          <tbody>{alerts.alerts.map((a:any)=><tr key={a.id}><td>{time(a.created_at)}</td>
            <td><span className={`pill ${a.severity==="critical"?"bad":"warn"}`}>{a.severity}</span></td>
            <td style={{whiteSpace:"normal",minWidth:320}}>{a.message}</td>
            <td>{a.acked?<span className="pill good">acknowledged</span>:<span className="pill bad">open</span>}</td>
            <td>{!a.acked&&<button className="btn small" onClick={async()=>{await post(`/api/alerts/${a.id}/ack`);
              setAlerts(await api("/api/alerts"));flash(`Alert ${a.id} acknowledged.`);}}>Acknowledge</button>}</td></tr>)}</tbody></table></div>}
        </div>
      </>}

      {screen==="history"&&hist&&<>
        <div className="card"><h2>Replay from stored events</h2>
          <p className="muted">Re-ingest stored events through the engine (cloned with new ids, marked source=replay) — the Kafka-style
            “reprocess history” move, with measured throughput.</p>
          <div className="row"><label>Last hours<input type="number" min={1} max={720} value={replayHours} style={{width:90}}
            onChange={e=>setReplayHours(Number(e.target.value))}/></label>
            <button className="btn primary" onClick={async()=>{if(!confirm(`Replay stored events from the last ${replayHours} hours?`))return;
              try{flash(await actions.replay(replayHours));loadScreen("history");}catch(e){fail(e);}}}>Replay events</button>
            <button className="btn danger" onClick={async()=>{if(!confirm("Delete all events and reload the 10-day seed?"))return;
              try{flash(await actions.resetSeed());loadScreen("history");}catch(e){fail(e);}}}>Reset to seed data</button></div>
          <h3>Events by source</h3><Bars rows={hist.sources} label="source" value="events"/></div>
        <div className="card"><h2>Event log</h2>
          <div className="row"><input placeholder="Search type, page, user or event id…" value={search}
            onChange={e=>setSearch(e.target.value)} style={{minWidth:300}}/>
            <button className="btn" onClick={()=>loadScreen("history")}>Search</button></div>
          <div className="table-wrap"><table><thead><tr><th>Event time</th><th>Type</th><th>Topic / partition</th><th>Page</th><th>User</th><th>Device</th><th>Status</th><th>Latency</th><th>Source</th><th>Late</th></tr></thead>
          <tbody>{hist.events.slice(0,30).map((e:any)=><tr key={e.event_id}><td>{time(e.ts)}</td><td><Tag type={e.type}/></td>
            <td>{e.partition}</td><td>{e.page||"—"}</td><td>{e.user_id}</td><td>{e.device}</td><td>{e.status}</td>
            <td>{Math.round(e.latency_ms)} ms</td><td>{e.source}</td><td>{e.late?<span className="pill warn">late</span>:""}</td></tr>)}</tbody></table></div></div>
        <div className="grid2">
          <div className="card"><h2>Dead letter (rejected samples)</h2>
            {hist.deadLetter.length===0?<p className="muted">No malformed events rejected yet. Upload a broken file to see this fill.</p>:
            <ul className="alerts">{hist.deadLetter.map((d:any)=><li key={d.id}><small><strong>{d.reason}</strong><br/>{d.sample}</small></li>)}</ul>}</div>
          <div className="card"><h2>Audit trail</h2>
            <ul className="alerts">{hist.audit.slice(0,12).map((a:any)=><li key={a.id}><small>{time(a.created_at)} — <strong>{a.action}</strong>: {a.detail}</small></li>)}</ul></div>
        </div>
      </>}
      {((screen==="dashboard"&&!ov)||(screen==="sessions"&&!sf)||(screen==="performance"&&!perf)||
        (screen==="alerts"&&!alerts)||(screen==="history"&&!hist))&&<div className="card">Loading…</div>}
    </main>
    <Assistant actions={actions}/>
  </div>;
}
