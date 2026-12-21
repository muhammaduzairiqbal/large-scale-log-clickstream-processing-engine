import express from "express";import path from "node:path";import fs from "node:fs";
import { z } from "zod";import type { DB } from "./db.js";import * as S from "./service.js";
const wrap=(fn:(req:any,res:any)=>any)=>(req:any,res:any)=>{try{const r=fn(req,res);
  if(r?.catch)r.catch((e:any)=>res.status(400).json({error:e.message}));}
  catch(e:any){res.status(400).json({error:e.message||"Something went wrong"});}};
export function createApp(db:DB){
  const app=express();app.use(express.json({limit:"15mb"}));
  app.get("/api/health",(_req,res)=>res.json({ok:true,app:"streamlens"}));
  app.get("/api/meta",wrap((_req,res)=>res.json(S.meta(db))));
  app.get("/api/overview",wrap((_req,res)=>res.json(S.overview(db))));
  app.get("/api/stream",wrap((_req,res)=>res.json(S.streamStatus(db))));
  app.post("/api/stream/start",wrap((req,res)=>{
    const {rate}=z.object({rate:z.number().min(1).max(1000).default(40)}).parse(req.body||{});
    res.json(S.startStream(db,rate));}));
  app.post("/api/stream/stop",wrap((_req,res)=>res.json(S.stopStream(db))));
  app.post("/api/stream/rate",wrap((req,res)=>{
    const {rate}=z.object({rate:z.number().min(1).max(1000)}).parse(req.body);
    res.json(S.setRate(db,rate));}));
  app.post("/api/ingest",wrap((req,res)=>{
    const {events}=z.object({events:z.array(z.unknown()).min(1).max(50000)}).parse(req.body);
    res.json(S.ingest(db,events,"api"));S.evaluateAlerts(db);}));
  app.post("/api/burst",wrap((req,res)=>{
    const {count}=z.object({count:z.number().int().min(100).max(50000)}).parse(req.body);
    res.json(S.burst(db,count));}));
  app.post("/api/upload",wrap((req,res)=>{
    const {filename,contentBase64}=z.object({filename:z.string().min(1).max(160),
      contentBase64:z.string().min(1)}).parse(req.body);
    res.json(S.uploadEvents(db,filename,contentBase64));}));
  app.get("/api/sessions",wrap((req,res)=>res.json(S.sessionsAndFunnel(db,
    Math.min(30,Math.max(1,Number(req.query.days)||7))))));
  app.get("/api/query",wrap((req,res)=>res.json(S.runQuery(db,{
    groupBy:String(req.query.groupBy||"type"),type:req.query.type?String(req.query.type):undefined,
    topic:req.query.topic?String(req.query.topic):undefined,page:req.query.page?String(req.query.page):undefined,
    device:req.query.device?String(req.query.device):undefined,status:req.query.status?String(req.query.status):undefined,
    days:Math.min(90,Math.max(1,Number(req.query.days)||7))}))));
  app.get("/api/performance",wrap((_req,res)=>res.json(S.performanceInfo(db))));
  app.post("/api/retention",wrap((req,res)=>{
    const {days}=z.object({days:z.number().int().min(1).max(3650)}).parse(req.body);
    res.json(S.applyRetention(db,days));}));
  app.post("/api/compact",wrap((_req,res)=>res.json(S.compactCold(db))));
  app.get("/api/alerts",wrap((_req,res)=>res.json(S.listAlerts(db))));
  app.post("/api/alerts/rules",wrap((req,res)=>{
    const v=z.object({errorRatePct:z.number().min(0.1).max(100),minEvents:z.number().int().min(1).max(100000)}).parse(req.body);
    S.setSetting(db,"alert_error_rate",String(v.errorRatePct));
    S.setSetting(db,"alert_min_events",String(v.minEvents));
    S.audit(db,"alert-rules",`Error-rate threshold ${v.errorRatePct}% (min ${v.minEvents} events/hour)`);
    res.json(S.listAlerts(db));}));
  app.post("/api/alerts/:id/ack",wrap((req,res)=>res.json(S.ackAlert(db,Number(req.params.id)))));
  app.post("/api/alerts/inject-spike",wrap((req,res)=>{
    const {count}=z.object({count:z.number().int().min(10).max(5000).default(300)}).parse(req.body||{});
    res.json(S.injectErrorSpike(db,count));}));
  app.post("/api/replay",wrap((req,res)=>{
    const {hours}=z.object({hours:z.number().min(1).max(720)}).parse(req.body);
    res.json(S.replay(db,hours));}));
  app.get("/api/history",wrap((req,res)=>res.json(S.history(db,String(req.query.search||"")))));
  app.post("/api/seed/reset",wrap((_req,res)=>{
    S.stopStream(db);
    db.exec("DELETE FROM events;DELETE FROM batches;DELETE FROM alerts;DELETE FROM query_log;DELETE FROM dead_letter;DELETE FROM rollups;");
    const r=S.seedIfEmpty(db);S.audit(db,"seed-reset","Data reset to built-in 10-day seed");
    res.json(r);}));
  const dist=path.resolve("dist");
  if(fs.existsSync(dist)){app.use(express.static(dist));
    app.get("*",(req,res)=>{if(req.path.startsWith("/api/"))return res.status(404).json({error:"Not found"});
      res.sendFile(path.join(dist,"index.html"));});}
  return app;
}
