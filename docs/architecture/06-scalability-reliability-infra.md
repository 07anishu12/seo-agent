# Section 10: Scalability, Section 11: Reliability, & Section 12: Infrastructure

This document outlines the detailed strategies for Scalability, Reliability, and Infrastructure architecture of the Aniket.dev SaaS platform.

---

# Section 10: Scalability

The system scale targets Indian government exam aspirants, resulting in high burst traffic patterns around exam dates or result releases. The compute and data tiers are designed for high elasticity.

```
       [ Client Request ]
               |
               v
      +------------------+
      |  Load Balancer   |
      +------------------+
               |
      +--------+--------+ (Path Routing)
      |                 |
      v                 v
+-----------+     +-----------+
|    CDN    |     | API Cloud |
| (Static)  |     |   Run     |
+-----------+     +-----------+
                        | (Async Job)
                        v
                  +-----------+
                  |  Pub/Sub  |
                  +-----------+
                        |
                        v
                  +-----------+
                  |  Worker   |
                  | Cloud Run |
                  +-----------+
```

## 10.1 Horizontal Scaling

All services run as stateless micro-containers on Google Cloud Run, enabling rapid cold starts (<2 seconds) and linear horizontal scaling.

### 10.1.1 Compute Autoscale Group Configuration

*   **API Service**:
    *   **Min Instances**: 1 (maintains warm instances to prevent cold start latency for end-users).
    *   **Max Instances**: 80.
    *   **Concurrency**: Max 80 concurrent connections per instance.
    *   **Scale Metric**: CPU utilization target at `70%`.
    *   **Resources**: 1 vCPU, 512 MB memory.
*   **Worker Service**:
    *   **Min Instances**: 0 (scales down to zero when the task queue is empty to minimize idle costs).
    *   **Max Instances**: 50.
    *   **Concurrency**: 1 (each container handles exactly one file processing job at a time to isolate heavy CPU image/PDF workloads).
    *   **Scale Metric**: Custom metric based on the number of unacknowledged messages in the Pub/Sub subscription (`backlog_delta`).
    *   **Resources**: 2 vCPU, 2 GB memory.
*   **Scheduler Service**:
    *   **Min Instances**: 1.
    *   **Max Instances**: 1. (Force configuration as singleton to prevent duplicate cron execution triggers).
    *   **Concurrency**: 10.
    *   **Resources**: 0.5 vCPU, 256 MB memory.

---

## 10.2 Connection Pooling

We establish pool ceilings across PostgreSQL, Redis, and external APIs to avoid socket exhaustion.

### 10.2.1 PostgreSQL Pooling (Cloud SQL Proxy)
We utilize connection pool management at the application level via **Knex.js** with **Tarn.js** config parameters.

```typescript
export const pgPoolConfig = {
  client: 'pg',
  connection: process.env.DATABASE_URL,
  pool: {
    min: 2,
    max: 15,
    acquireTimeoutMillis: 30000,
    createTimeoutMillis: 30000,
    idleTimeoutMillis: 30000,
    reapIntervalMillis: 1000,
    createRetryIntervalMillis: 200,
    propagateCreateError: false
  }
};
```
*   **Database Limits**: With 80 instances of the API and 15 connections max, the theoretical max connections equal `1200`. The PostgreSQL instance (8GB Memory, 2 vCPUs) is configured to handle `1500` max connections.

### 10.2.2 Redis Connection Pools
We maintain separate pools in `ioredis` to prevent blockages:
1.  **Cache Pool**: Max 10 connections.
2.  **Rate Limiter Pool**: Max 10 connections.
3.  **BullMQ Pool**: Configured with dedicated connection instances for pub/sub polling and command execution.

---

## 10.3 Caching Strategy

The cache layer operates at three tiers to offload SQL querying.

```
       [Request] ---> Check L1 (In-Memory)  (TTL: 60s)
                           | (Miss)
                           v
                      Check L2 (Redis)       (TTL: 5m - 24h)
                           | (Miss)
                           v
                      Read PostgreSQL -> Write L2 & L1 -> Return
```

### 10.3.1 Tier 1 (L1) — Process In-Memory Cache
*   **Scope**: Config variables, active feature flags, and tool parameters.
*   **TTL**: 60 seconds.
*   **Size**: Max 1000 items (enforced by Least-Recently-Used eviction).

### 10.3.2 Tier 2 (L2) — Shared Redis Cache
*   **Scope**: User sessions, compiled AI recommendations, parsed SEO dashboard stats.
*   **TTL**: 1 hour (sessions), 24 hours (AI reports).
*   **Strategy**: Cache-Aside pattern.
    ```typescript
    async function getCachedData<T>(key: string, fetchFn: () => Promise<T>, ttl: number): Promise<T> {
      const cached = await redis.get(key);
      if (cached) return JSON.parse(cached) as T;
      const data = await fetchFn();
      await redis.set(key, JSON.stringify(data), 'EX', ttl);
      return data;
    }
    ```

### 10.3.3 Tier 3 (L3) — Edge CDN Caching
*   **Scope**: Static tool lists, blog category indexes, public SEO ranking history graphs.
*   **TTL**: 12 hours.
*   **Invalidation**: The CMS service issues API Purge calls to the CDN when blog posts are modified.

---

## 10.4 Load Balancing

All traffic flows through a Google Cloud Global HTTPS Load Balancer.

### 10.4.1 URL Path Mapping Rules
*   `/api/v1/documents/upload` -> Routed directly to GCS signed URLs (bypass API).
*   `/api/*` -> Routed to the `api-service` Cloud Run backend.
*   `/health/*` -> Bypass rate limits, routed to `api-service` health checks.
*   `/*` -> Routed to the Next.js static `web-service` frontend.

### 10.4.2 SSL Enforcement
SSL is terminated at the load balancer using Google-managed certificates. Only TLS 1.2 and TLS 1.3 protocols are allowed. HTTP traffic is redirected to HTTPS with HSTS headers.

---

## 10.5 Resilience Patterns

Resilience mechanisms ensure that secondary component failures do not cascade.

### 10.5.1 Circuit Breaker Implementation
Using `opossum` for external services (SendGrid, Search Console, AI providers):
*   **Timeout**: 10 seconds.
*   **Error Threshold**: `50%` failure rate over 10 consecutive requests.
*   **Reset Timeout**: 30 seconds (half-open state testing).

### 10.5.2 Bulkheads
Separate process pools and thread allocation ensure isolate failures:
*   Standard Web request processing runs on CPU allocation `0.5 vCPU` per container.
*   Workers run on high-performance `2 vCPU` instances, preventing document processing pipelines from crashing the main API container.

### 10.5.3 Backpressure Flow Control
*   Pub/Sub workers pull a maximum of `10` messages concurrently (configured in `flowControlSettings.maxOutstandingMessages`).
*   If worker memory exceeds `85%`, the worker rejects new tasks with `NACK` codes, forcing Pub/Sub to re-queue jobs and slow down delivery rates.

---
---

# Section 11: Reliability

Reliability engineering processes ensure the platform is highly fault-tolerant.

## 11.1 Retry & Dead Letter Queue (DLQ)

```
        [Pub/Sub Topic]
               |
               v
     [Worker Subscription] ----(Error)----> [Evaluate Retry Count]
               |                                     |
               | (Success)                           | (Attempt < 5)
               v                                     v
       [Acknowledge (ACK)]                 [NACK & Wait for Backoff]
                                                     |
                                                     | (Attempt >= 5)
                                                     v
                                            [Publish to DLQ Topic]
                                                     |
                                                     v
                                            [Alert Slack / Ops]
```

*   **Standard Job Retry Policy**: Exponential backoff with jitter. Max 5 retries. Initial delay 2s, multiplier 2.
*   **DLQ Routing**: Every topic (e.g. `document-processing-events`) has a corresponding DLQ topic (`document-processing-events-dlq`).
*   **DLQ Reprocessing Runbook**:
    1.  Alert sends notification to Slack.
    2.  Operator examines payloads in the DLQ subscription using a specialized Admin Panel UI.
    3.  Once the bug is patched, operator triggers a POST request to `/api/v1/admin/dlq/reprocess` which republishes events back to the primary topic queue with the same correlation ID.

---

## 11.2 Health Checks

Containers provide three standardized probes on ports matching system monitoring inputs.

### 11.2.1 Startup Probe (`/health/startup`)
*   **Frequency**: Every 2 seconds.
*   **Checks**: Knex.js DB connection verified, Redis instance connection verified.
*   **Success Threshold**: 1 successful check.

### 11.2.2 Liveness Probe (`/health/live`)
*   **Frequency**: Every 10 seconds.
*   **Checks**: Validates that the event loop delay is under `200ms`. Does not query databases (prevents cascading restarts during database downtime).
*   **Failure Threshold**: 3 consecutive failures trigger container termination.

### 11.2.3 Readiness Probe (`/health/ready`)
*   **Frequency**: Every 10 seconds.
*   **Checks**: Executes lightweight DB queries (`SELECT 1`) and ping operations on Redis.
*   **Failure Threshold**: If failing, the Load Balancer routes traffic away from this instance.

---

## 11.3 Observability

Instrumentation uses standard open metrics libraries to achieve full monitoring coverage.

### 11.3.1 Key Metrics (RED Method)
*   **Rate**: Number of HTTP requests per second, grouped by route, path, status, and API key.
*   **Errors**: Ratio of HTTP 5xx responses to total requests.
*   **Duration**: HTTP latency percentiles (p50, p95, p99) measured in milliseconds.

### 11.3.2 Tracing (OpenTelemetry)
*   Distributed traces capture request lifecycles starting at the API Gateway.
*   Trace contexts (W3C traceparent headers) are propagated through Pub/Sub envelopes to background workers.
*   The worker spans link back to the originating client web request.

### 11.3.3 Structured Logging Schema
Logs are printed in JSON format directly to `stdout`:
```json
{
  "timestamp": "2026-06-23T02:55:00.123Z",
  "level": "ERROR",
  "message": "Failed to generate SEO keyword rankings report",
  "service": "api-service",
  "correlationId": "c4b4d6e9-22a0-4ff6-8c43-fb94e393b4e9",
  "traceId": "trace-991823912a",
  "error": {
    "message": "Google Search Console API quota exceeded",
    "stack": "Error: GSC Quota... at /app/dist/services/seo.js:45"
  }
}
```

---

## 11.4 Disaster Recovery (DR)

Our recovery plans focus on database retention and multi-region routing.

### 11.4.1 Backup Metrics
*   **Recovery Point Objective (RPO)**: 5 minutes.
*   **Recovery Time Objective (RTO)**: 15 minutes.

### 11.4.2 Backup Details
*   **Primary DB**: Cloud SQL PostgreSQL is configured with automated daily backups (retained for 30 days) and Write-Ahead Log (WAL) archiving to support Point-In-Time Recovery (PITR) up to the minute.
*   **Replication**: A read-replica database is maintained in a secondary GCP region (`asia-south2`, Delhi) as a standby copy.
*   **Failover Protocol**: In the event of primary region (`asia-south1`, Mumbai) outage:
    1.  Ops scripts update the Load Balancer routing target to the standby region.
    2.  Promote the secondary database replica to primary status via Terraform or gcloud CLI.

---

## 11.5 Feature Flags

The system incorporates dynamic feature controls via the `feature_flags` database configuration, cached locally in memory for 30 seconds.

### 11.5.1 Rollout Logic
*   **Boolean Flag**: Simple on/off toggle.
*   **Percentage Rollout**: A hash modulo check based on the user's UUID: `MurmurHash3(user.id) % 100 < rollout_percentage`.
*   **Targeting Rules**: Matches properties (e.g. `{ role: "admin" }` or `{ region: "IN" }`).

---
---

# Section 12: Infrastructure

This section details technology justifications and system topology.

## 12.1 Technology Justification Table

| Category | Technology | GCP Service | Core Reason | Alternative | Discard Reason |
|---|---|---|---|---|---|
| **Compute** | Container Runtime | **Cloud Run** | Serverless scaling, zero idle costs, fast deploy cycles | GKE (Kubernetes) | Too complex, high base cost |
| **Worker Queue** | Distributed Queue | **Cloud Tasks & BullMQ** | BullMQ offers priority queues on Redis; Tasks handles HTTP push | Cloud Pub/Sub | Lack of delayed-job retry management |
| **Database** | Relational | **PostgreSQL 15** | ACID compliance, JSONB schema support, Knex support | MySQL | Lacks robust JSON indexing features |
| **Cache & Store** | Key-Value / Memory | **Memorystore Redis 7** | Sub-ms sessions, pub/sub, rate limiter engine | Upstash Redis | Prefers native GCP network peering |
| **Messaging** | Pub/Sub Message Bus | **Cloud Pub/Sub** | Serverless scaling, GCP native IAM integration | Apache Kafka | Heavy operational maintenance costs |
| **File Storage** | Blob Store | **Cloud Storage** | Secure Signed URLs, standard lifecycle policies | AWS S3 | Inter-cloud bandwidth egress fees |
| **Secrets** | Secure Manager | **Secret Manager** | Automatic versioning, strict IAM separation | HashiCorp Vault | High maintenance and infrastructure overhead |
| **IaC** | Infrastructure Code | **Terraform** | Multi-provider support, declarative state tracking | Pulumi | Team syntax preference; industry standard |

---

## 12.2 Infrastructure Architecture Diagram (Topology)

```mermaid
graph TD
    subgraph Internet
        User([Client Browser])
        Stripe([Stripe webhook])
    end

    subgraph GCP Edge
        CLB[Cloud Load Balancer]
        CDN[Cloud CDN]
        Armor[Cloud Armor WAF]
    end

    subgraph VPC Network
        subgraph Cloud Run Cluster
            API[API Service]
            Worker[Worker Service]
            Scheduler[Scheduler Service]
        end

        subgraph Middleware and Queue
            PubSub[Cloud Pub/Sub Topics]
            BullMQ[Memorystore Redis - Queue/Cache]
        end

        subgraph Persistent Storage
            Postgres[(Cloud SQL PostgreSQL)]
            GCS[(Cloud Storage Buckets)]
            BQ[(BigQuery Analytics)]
        end
    end

    subgraph External APIs
        Gemini[Google Gemini API]
        GSC[Google Search Console]
    end

    User -->|HTTPS| CLB
    Stripe -->|Webhook| CLB
    CLB --> Armor
    CLB -.-> CDN
    Armor --> API

    API -->|Publish Job| PubSub
    PubSub --> Worker
    API -->|Queue Jobs / Caching| BullMQ
    Worker -->|Read/Write Cache| BullMQ

    API -->|Query| Postgres
    Worker -->|Update| Postgres
    Scheduler -->|Execute Cron Route| API

    API -->|Pre-signed URL| GCS
    Worker -->|Process & Upload| GCS
    API -->|Log Analytics| BQ

    Worker -->|LLM Calls| Gemini
    API -->|Sync SEO| GSC
```

---
