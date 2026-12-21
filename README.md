# StreamLens — Large-Scale Log / Clickstream Processing Engine

A single-node log/clickstream processing engine with the industry semantics —
topics and partitions, batching, schema validation with a dead-letter queue,
deduplication, late-event handling, 30-minute sessionization, ordered funnels,
a query explorer, measured throughput/latency, storage tiers with retention,
error-spike alerts and replay — plus a live simulated stream and a floating
voice/chat assistant. Built for Week 7 of the internship report (large
log/clickstream processing pipeline/storage, volume efficiency).

**Honest scope:** this is *not* distributed Kafka/Flink. There is one Node
process and SQLite storage, no replication and no exactly-once guarantee
across machines. What it does prove, with measured numbers, is the pipeline
logic and volume efficiency at single-node scale.

## Market research summary

Full research in [MARKET-RESEARCH.md](MARKET-RESEARCH.md) (Kafka, Kinesis,
Flink/Spark Structured Streaming, ClickHouse, Elasticsearch; sources listed
there). The short version:

- **Kafka** is the replayable, partitioned event backbone, but alone it is
  not an analytics engine and self-managed Kafka+Flink only beats managed
  pricing above ~100k events/sec — below that, ops cost dominates.
- **Kinesis** is zero-ops but metered per stream-hour/GB with a 1 MB/s
  per-shard ceiling and at-least-once delivery (dedup is your problem).
- **Flink/Spark** define the semantics that matter — session windows
  (30-minute gap), allowed lateness, dedup on event id — at JVM-cluster
  operational cost.
- **ClickHouse** wins log analytics on aggregation speed and compression;
  **Elasticsearch** wins full-text search but stores each document several
  ways and can explode fields from leaky payloads.

So StreamLens keeps those semantics in one runnable process: validated
ingestion + dead letters, dedup by `event_id`, topic/hour partitions,
sessionization + ordered funnel, aggregation-first queries with measured ms,
bytes/event + hot/warm/cold tiers + retention, error-spike alerts, replay,
and no per-GB meter.

## Screens (8, left sidebar)

1. **Dashboard** — total/last-24h/last-hour counters, error rate, sessions &
   conversion, active users, live eps, open alerts, events by hour/type/topic,
   top pages, funnel.
2. **Live Stream** — start/stop, rate slider (1–500/sec in UI, API to
   1,000/sec), measured eps (last 10s), events last minute, live event feed.
3. **Ingestion / Sources** — upload JSON/NDJSON/CSV/log files, burst load
   test (1k/5k/20k), API batch tester, topics & partitions table.
4. **Sessions & Funnels** — 30-minute-gap sessionization stats, ordered
   funnel page_view → product_view → add_to_cart → checkout_start → purchase
   with step conversion, recent sessions.
5. **Query Explorer** — filter by type/topic/page/device, group by
   type/topic/page/device/city/status/source/hour/day; every query shows its
   measured milliseconds and is logged.
6. **Performance** — best/average batch throughput, latency p50/p95/p99,
   storage size & bytes/event, hot/warm/cold tiers, cold compaction to hourly
   rollups, retention policy, slowest/recent queries, batch history.
7. **Alerts** — error-rate rule (threshold + minimum events/hour, editable),
   inject-an-error-spike test button, alert history with acknowledge.
8. **History / Logs** — searchable event log (with partition + late flag),
   replay from stored events, events by source, dead-letter samples, audit
   trail, reset to seed.

A floating **voice/chat assistant** is on every screen (manual controls always
work too). It can start/stop the stream, set the rate, answer funnel
conversion, top pages, error rate, slowest query, throughput, sessions,
storage and alerts, and — after asking confirmation — replay, burst, inject
an error spike or reset data. Off-topic questions are refused. Typed chat
always works; voice uses the browser's speech recognition (best in Chrome).

## Architecture / methodology

```
sources ──► validate (Zod) ──► dedup (event_id UNIQUE) ──► batch insert (SQLite txn)
live simulator ─┐   │ malformed ─► dead_letter                │ partition = topic/hour
file upload ────┤   │ duplicates counted & skipped            │ late flag if >5 min old
API batches ────┘                                             ▼
                              events table (indexed ts/type/user/topic/page)
                                ├─ sessionize (30-min gap) ─► ordered funnel
                                ├─ query explorer (aggregate, measured ms, logged)
                                ├─ alerts (hourly error-rate rule, 1/hour dedup)
                                ├─ tiers hot/warm/cold ─► hourly rollups ─► retention
                                └─ replay (clone stored events, source=replay)
```

- **Seed data:** ~36,000 deterministic generated events over 10 days
  (900 users, Pakistani cities, mobile-heavy, evening-weighted), including a
  real error-spike hour yesterday 20:00 so Alerts has an incident on first
  load. Screens are rich immediately; the live simulator adds more.
- **Measured, not claimed:** every ingestion batch records duration and
  events/sec; queries record ms; storage is `page_count × page_size`;
  live eps is counted from `received_at` over the last 10 seconds.
- **Hostile-input handling:** malformed events → dead letter with reason;
  duplicates → skipped and counted; late/out-of-order → stored, flagged,
  sessionized by event time; oversized/wrong-type uploads → clear errors;
  group-by is allow-listed (no SQL injection); burst/rate/replay bounds
  validated.

## Measured numbers (this machine, 22 Dec 2026 — rerun to verify)

| Measurement | Result |
|---|---|
| Seed load | 35,985 events (10 days) |
| Burst ingest 20,000 events | 384 ms → **≈52,000 events/sec** |
| Best recorded batch | ≈70,600 events/sec |
| Sessionization + funnel | 46,810 clickstream events scanned in **79 ms** (5,070 sessions) |
| Query explorer (group by page, 10 days) | **75 ms** |
| Storage | 10.6 MB for 35,985 events = **294 bytes/event** |
| Event latency (generated) | p50 213 ms · p95 385 ms · p99 527 ms |
| Funnel (seed, 7 days) | 4,265 sessions → 22.3% reach purchase in order; 25.3% of sessions convert |

Numbers vary by machine; the Performance screen always shows the live
measured values for your run.

## Tech stack

React 18 + TypeScript + Vite · Express + TypeScript + Zod ·
SQLite (better-sqlite3, WAL) · Vitest + Supertest · GitHub Actions CI ·
Dockerfile + docker-compose. No external AI service (rule-based assistant),
no chart library (CSS bars).

## Run it

```bash
npm ci
npm run build
npm start            # http://localhost:4000 (seeds automatically)
# or development:
npm run dev          # API :4000 + Vite :5173
npm test             # 25 tests
npm run typecheck
docker compose up --build
```

Environment (`.env.example`): `PORT`, `DATABASE_PATH`, `MAX_UPLOAD_MB`,
`RETENTION_DAYS`.

## Assistant examples

"Start the stream" · "Set rate to 200" · "Stop the stream" ·
"What is the funnel conversion?" · "Top pages" · "What is the error rate?" ·
"Slowest query" · "Throughput" · "How many sessions?" · "Storage size" ·
"Show alerts" · "Send a burst of 5000" (confirms first) ·
"Replay last 24 hours" (confirms first) · "Open performance" · "Help"

## Honest limits

- Single node, single process: no replication, partitioning is logical
  (topic/hour), throughput ceiling is one SQLite writer (~tens of thousands
  of events/sec measured here, not Kafka's hundreds of thousands per node).
- The live stream is a *simulation* of clickstream/log traffic, and seed
  history is generated — upload your own JSON/CSV/log files for real data.
- Sessionization/funnel are computed on read over the last 7 days (fast at
  this scale, measured above); a production system would materialize them
  in the stream processor (Flink-style) as events arrive.
- Alerts evaluate on ingestion/screen load with an hourly window, not a
  separate always-on monitoring service.
- Retention deletes raw rows after hourly rollup; rollups keep counts,
  errors, users and revenue per hour, not per-event detail.
