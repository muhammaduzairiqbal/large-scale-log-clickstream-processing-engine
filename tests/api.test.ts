import { describe,it,expect,beforeAll } from "vitest";
import request from "supertest";
import { openDb } from "../server/db";
import { createApp } from "../server/app";
import { seedIfEmpty, stopStream } from "../server/service";
const db=openDb(":memory:");seedIfEmpty(db);const app=createApp(db);
describe("api",()=>{
  it("health + overview + meta",async()=>{
    expect((await request(app).get("/api/health")).body.ok).toBe(true);
    const ov=(await request(app).get("/api/overview")).body;
    expect(ov.totalEvents).toBeGreaterThan(10000);expect(ov.funnel).toHaveLength(5);
    expect(ov.topPages.length).toBeGreaterThan(0);
    expect((await request(app).get("/api/meta")).body.types).toContain("purchase");
  });
  it("stream start/stop/rate with validation",async()=>{
    const bad=await request(app).post("/api/stream/start").send({rate:99999});
    expect(bad.status).toBe(400);
    const started=(await request(app).post("/api/stream/start").send({rate:120})).body;
    expect(started.running).toBe(true);expect(started.rate).toBe(120);
    await new Promise(r=>setTimeout(r,700));
    const status=(await request(app).get("/api/stream")).body;
    expect(status.totalLive).toBeGreaterThan(0);expect(status.recent.length).toBeGreaterThan(0);
    const stopped=(await request(app).post("/api/stream/stop").send({})).body;
    expect(stopped.running).toBe(false);stopStream(db);
  });
  it("ingest endpoint validates, dedups and rejects malformed",async()=>{
    const now=Date.now();const e={event_id:"api-1",ts:now,user_id:"u",type:"page_view",page:"/home"};
    const r=(await request(app).post("/api/ingest").send({events:[e,e,{bad:true}]})).body;
    expect(r.accepted).toBe(1);expect(r.duplicates).toBe(1);expect(r.rejected).toBe(1);
    expect((await request(app).post("/api/ingest").send({events:[]})).status).toBe(400);
  });
  it("sessions, query, performance, alerts, history",async()=>{
    const sf=(await request(app).get("/api/sessions?days=7")).body;
    expect(sf.totalSessions).toBeGreaterThan(1000);
    const q=(await request(app).get("/api/query?groupBy=type&days=7")).body;
    expect(q.rows.length).toBeGreaterThan(3);expect(q.queryMs).toBeGreaterThanOrEqual(0);
    const p=(await request(app).get("/api/performance")).body;
    expect(p.storage.bytesPerEvent).toBeGreaterThan(0);expect(p.latency.p95).toBeGreaterThan(0);
    const a=(await request(app).get("/api/alerts")).body;
    expect(a.rules.errorRatePct).toBeGreaterThan(0);
    const h=(await request(app).get("/api/history?search=purchase")).body;
    expect(h.events.length).toBeGreaterThan(0);expect(h.audit.length).toBeGreaterThan(0);
  });
  it("upload, burst, replay, retention endpoints",async()=>{
    const payload=Buffer.from(JSON.stringify([{event_id:"up-1",ts:Date.now(),user_id:"u",type:"search",page:"/search"}])).toString("base64");
    const up=(await request(app).post("/api/upload").send({filename:"e.json",contentBase64:payload})).body;
    expect(up.accepted).toBe(1);
    const burst=(await request(app).post("/api/burst").send({count:1000})).body;
    expect(burst.accepted).toBe(1000);expect(burst.eps).toBeGreaterThan(0);
    const replay=(await request(app).post("/api/replay").send({hours:1})).body;
    expect(replay.accepted).toBeGreaterThan(0);
    const ret=(await request(app).post("/api/retention").send({days:3650})).body;
    expect(ret.deletedEvents).toBe(0);
  });
});
