# Market Research — Large-Scale Log / Clickstream Processing Engine

Research date: 22 December 2026. Sources are listed at the end; every claim
below comes from those pages, checked on the research date. Prices change —
treat them as the prices those sources reported, not a quote.

## Who this is for

A small product/engineering team (the internship scenario) whose website or
app produces clickstream and log events faster than spreadsheets or manual
log-grepping can handle. They ask: "how many events per second are we
processing right now?", "where do users drop out of the funnel?", "did errors
just spike?", "what are the top pages?", "can we replay yesterday's events?"
— without staffing a distributed-systems team or paying per-GB cloud bills
before they know the questions are worth it.

## Competitors studied

### 1. Apache Kafka (+ Kafka Streams)
- **Has:** the durable, replayable event backbone — producers append records
  to partitioned topics, consumers replay from offsets; Kafka Streams adds
  embedded processing with state stores and exactly-once transactions inside
  Kafka. Free/open-source self-hosted; managed Confluent Cloud Basic starts
  at $0 with the first eCKU free, Standard about **$385/month** (reported
  December 2026). Partitioning by user keeps one user's events in order,
  which session stitching needs.
- **Lacks / friction:** Kafka alone is not an analytics engine — complex
  joins, long windows and SQL reporting usually pair it with Flink,
  Materialize or a warehouse, so a small team operates several systems.
  Self-managed Kafka+Flink was estimated at high operational complexity
  (5–7 ops FTE points in one production comparison) and only wins on cost
  above roughly 100k events/sec sustained; below that, operational cost
  outweighs the savings.
- **Lesson for us:** keep Kafka's good ideas — topics, partitions, replay
  from stored events, dedup by event id — in one process a student/small
  team can actually run, and be honest that it is single-node.

### 2. Amazon Kinesis
- **Has:** fully managed, serverless AWS ingestion — on-demand Standard
  reported at **$0.04 per stream-hour + $0.08 per GB written**, provisioned
  $0.015/shard-hour; near-zero operations, auto-scaling, Firehose delivery
  to S3/warehouses.
- **Lacks / friction:** AWS lock-in; the 1 MB/s per-shard throughput ceiling
  means bursty traffic forces buying more shards than expected; at-least-once
  delivery pushes idempotency/dedup into consumers; one comparison put
  Kinesis+Lambda at the worst cost per TB processed ($115/TB vs $42/TB
  self-managed Kafka+Flink) because per-invocation pricing adds up; short
  default retention (7-day cap noted) limits replay.
- **Lesson for us:** zero-ops is the bar for small teams, but per-GB/per-shard
  meters punish exactly the bursty clickstream shape; dedup and replay must
  be built in, not left as homework.

### 3. Apache Flink / Spark Structured Streaming
- **Has:** Flink is the reference stateful stream processor — event-time
  windows, session windows with a 30-minute inactivity gap, allowed lateness
  for out-of-order events, exactly-once state; free under Apache 2.0,
  managed Flink on Confluent Cloud reported at **$0.21 per CFU-hour**.
  Spark Structured Streaming does micro-batch processing (e.g. 1-minute
  triggers) with dedup on (event_id, source) and Parquet partitioned by
  date/hour — a common canonical clickstream pipeline.
- **Lacks / friction:** both are distributed JVM systems: checkpoint storage,
  backpressure debugging, upgrades and on-call cover; steep learning curve
  for state/time semantics. "Skip it if your team cannot operate a
  distributed system" is the blunt summary in one comparison.
- **Lesson for us:** implement the same *semantics* visibly — 30-minute
  sessionization, ordered funnels, late-event handling, dedup — at a scale
  one node can prove with measured numbers.

### 4. ClickHouse
- **Has:** columnar OLAP built for event analytics: compressed columns
  (3–30× typical), aggregations as the core strength, hundreds of MB/s/node
  write throughput reported, long-retention log storage at a fraction of
  Elasticsearch disk (migrations report ~5× smaller storage, 5–20× cost
  reduction for log workloads). Data visible immediately after insert.
- **Lacks / friction:** strict schemas (ALTER is expensive), full-text search
  is substring/token based with no relevance ranking, and it is a database —
  ingestion, sessionization logic, alerting and a UI still have to be built
  or bought around it; running it well (MergeTree parts, Keeper replication)
  is its own specialism.
- **Lesson for us:** aggregation-first queries (count/group by
  type/page/device/hour) and storage efficiency (bytes/event, tiers,
  retention) are the questions users actually ask of logs.

### 5. Elasticsearch (+ Kibana)
- **Has:** native full-text search with ranking/fuzzy matching/highlighting,
  dynamic mapping (send JSON, it infers types), aggregations, mature
  dashboards; the default for text-heavy log exploration.
- **Lacks / friction:** stores each document multiple ways (inverted index,
  stored fields, doc values) so log storage is several times ClickHouse's;
  high RAM (JVM heap + filesystem cache), shard/merge management, and
  dynamic mapping can explode fields from a leaky log payload. Most log
  queries turn out to be aggregations (error counts, latency percentiles),
  i.e. paying full price for search that is barely used.
- **Lesson for us:** validate events against a schema at ingestion and send
  malformed ones to a visible dead-letter count instead of indexing
  everything; keep a searchable event log, but optimise for aggregation.

## User / market needs that fall out of this

1. **Live counters without a cluster** — events/sec, error rate and top
   pages updating in seconds, with start/stop/rate control to see the
   pipeline react.
2. **Sessionization + ordered funnel** (view → cart → checkout → purchase)
   with the standard 30-minute gap — the two questions every clickstream
   design centres on.
3. **Correctness under mess**: duplicate deliveries, late/out-of-order
   events (offline phones), malformed payloads — dedup by event id, sort by
   event time, dead-letter rejects visibly.
4. **Measured, honest performance** — throughput and query latency actually
   measured on the running system, not vendor benchmarks; storage
   bytes/event and retention tiers so volume cost is visible.
5. **Replay** from stored events (Kafka's killer feature) to reprocess a
   time range safely.
6. **Alerts on error spikes** without bolting on a separate monitoring stack.
7. **No per-GB meter, no JVM cluster** for a team still learning: one
   command to run, file upload (JSON/CSV/logs) to try real data.

## What we built because of this

StreamLens: a single-node engine that keeps the industry semantics —
topics/partitions (by topic + hour), batching with measured events/sec,
schema validation + dead-letter counts, dedup by `event_id`, late-event
flagging, 30-minute sessionization, ordered funnel, query explorer with
measured query ms, storage tiers (hot/warm/cold) + retention policy,
error-spike alerts, and replay — plus a live simulated stream with
start/stop/rate and a voice/chat assistant. It deliberately does **not**
claim to be distributed Kafka/Flink: no replication, no exactly-once across
machines, SQLite storage. The README states measured numbers and limits.

## Sources

- Real-Time Data Pipelines 2026: Kafka vs Flink vs Spark — https://abemon.es/en/insights/real-time-data-pipelines-practical-guide/
- 8 Best Event Stream Processing Software Tools in 2026 — https://goodlisticle.com/blog/event-stream-processing-software
- Best Event Stream Processing Software: 8 Tools Compared — https://www.serplark.com/blog/best-event-stream-processing-software/
- Streaming Ingestion Patterns (Flink, Kafka Streams, Kinesis, Pulsar) — https://docs.boxbilling.com/research/streaming-ingestion/
- ClickHouse vs Elasticsearch: Logs, Search, and Analytics Compared — https://www.dbpro.app/blog/clickhouse-vs-elasticsearch
- ClickHouse vs Elasticsearch — Aggregation vs Full-Text — https://systeminternals.dev/clickhouse/vs-elasticsearch/
- Replacing Elasticsearch with ClickHouse: A 90% Cost-Reduction Migration — https://dev.to/rakeshtherani/replacing-elasticsearch-with-clickhouse-for-otel-logs-traces-metrics-a-90-cost-reduction-28c
- ClickHouse vs Elasticsearch: Choosing the Right Engine — https://bigdataboutique.com/blog/clickhouse-vs-elasticsearch
- Clickstream Pipeline Interview Questions (canonical architecture, 30-min sessionization, watermarks) — https://datadriven.io/clickstream-pipeline-interview-questions
- Clickstream Analytics Pipeline design (session stitching, funnels, dedup) — https://www.techinterview.org/post/3233469502/lld-clickstream/
- Design a Clickstream Analytics Pipeline — https://datadank.com/data-engineering/system-design/clickstream-data-platform/
- Design a Real-Time Clickstream Analytics Platform — https://kien-ly.github.io/interview-prep/practice/system-design/clickstream-analytics/
