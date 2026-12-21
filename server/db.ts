import Database from "better-sqlite3";import fs from "node:fs";import path from "node:path";
export type DB=InstanceType<typeof Database>;
export function openDb(file=process.env.DATABASE_PATH||"./data/streamlens.db"):DB{
  if(file!==":memory:")fs.mkdirSync(path.dirname(path.resolve(file)),{recursive:true});
  const db=new Database(file);db.pragma("journal_mode=WAL");db.pragma("synchronous=NORMAL");
  db.exec(`CREATE TABLE IF NOT EXISTS events(
    id INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, ts INTEGER NOT NULL, received_at INTEGER NOT NULL,
    user_id TEXT NOT NULL, type TEXT NOT NULL, topic TEXT NOT NULL, partition TEXT NOT NULL,
    page TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT 'desktop', city TEXT NOT NULL DEFAULT '',
    status INTEGER NOT NULL DEFAULT 200, latency_ms REAL NOT NULL DEFAULT 0, value REAL NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'seed', late INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL DEFAULT '{}');
    CREATE INDEX IF NOT EXISTS idx_ev_ts ON events(ts);
    CREATE INDEX IF NOT EXISTS idx_ev_type ON events(type);
    CREATE INDEX IF NOT EXISTS idx_ev_user_ts ON events(user_id,ts);
    CREATE INDEX IF NOT EXISTS idx_ev_topic ON events(topic);
    CREATE INDEX IF NOT EXISTS idx_ev_page ON events(page);
    CREATE TABLE IF NOT EXISTS batches(id INTEGER PRIMARY KEY, source TEXT NOT NULL, received INTEGER NOT NULL,
      accepted INTEGER NOT NULL, duplicates INTEGER NOT NULL, rejected INTEGER NOT NULL, late INTEGER NOT NULL,
      duration_ms REAL NOT NULL, eps REAL NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dead_letter(id INTEGER PRIMARY KEY, reason TEXT NOT NULL, sample TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS alerts(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning', created_at INTEGER NOT NULL, acked INTEGER NOT NULL DEFAULT 0,
      dedup_key TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS query_log(id INTEGER PRIMARY KEY, label TEXT NOT NULL, ms REAL NOT NULL,
      rows INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, action TEXT NOT NULL, detail TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rollups(hour TEXT PRIMARY KEY, events INTEGER NOT NULL, errors INTEGER NOT NULL,
      users INTEGER NOT NULL, revenue REAL NOT NULL);`);
  return db;
}
