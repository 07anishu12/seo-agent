# Section 1: High-Level System Architecture

> **Document**: `01-system-architecture.md`
> **Author**: Principal Staff Software Architect
> **Project**: Aniket.dev — SEO-Focused Document & Image Processing SaaS
> **Version**: 1.0.0
> **Last Updated**: 2026-06-23
> **Status**: Living Document

---

## Table of Contents

1. [Overall Architecture Diagram](#1-overall-architecture-diagram)
2. [Request Flow](#2-request-flow)
3. [Event Flow — Bounded Context Communication](#3-event-flow--bounded-context-communication)
4. [Service Interaction Diagram](#4-service-interaction-diagram)
5. [Data Flow](#5-data-flow)
6. [Module Dependency Graph](#6-module-dependency-graph)
7. [Sequence Diagrams](#7-sequence-diagrams)
   - 7a. [Image Resize Flow](#7a-image-resize-to-kb-target)
   - 7b. [PDF Pipeline Flow](#7b-pdf-processing-pipeline)
   - 7c. [AI Recommendation Flow](#7c-ai-recommendation-engine)
   - 7d. [Auth Flow](#7d-authentication--authorization-flow)
8. [Deployment Architecture](#8-deployment-architecture)

---

## Executive Summary

Aniket.dev is a SaaS platform targeting **Indian government exam candidates** (SSC, UPSC, Railway, Banking) who require document and image processing tools for application submissions. The platform provides **40+ tools** including image resize to KB targets, PDF compress/merge/split, OCR for Aadhaar/PAN cards, format converters (JPEG↔PNG↔WebP↔AVIF), and government form-specific utilities.

### Architecture Principles

| Principle | Description |
|---|---|
| **Modular Monolith** | Strict DDD bounded contexts within a single deployable unit, with clear seams for future extraction |
| **Event-Driven** | Pub/Sub for async inter-context communication; no direct cross-context method calls |
| **Clean Architecture** | Domain → Application → Infrastructure layering; dependencies always point inward |
| **Cloud-Native** | GCP-first design; Cloud Run for compute, Cloud SQL for persistence, Pub/Sub for messaging |
| **SEO-First** | Every architectural decision considers SEO impact — SSR, Core Web Vitals, structured data |
| **Cost-Optimized** | Pay-per-use compute (Cloud Run), tiered storage, aggressive caching at CDN and Redis layers |

### Bounded Contexts Overview

| # | Context | Responsibility | Key Aggregates |
|---|---|---|---|
| 1 | **Document Processing** | Image resize, PDF ops, OCR, format conversion | Job, Document, ProcessingPipeline |
| 2 | **SEO & Analytics** | Site audits, keyword tracking, page analytics | Audit, PageMetrics, KeywordRank |
| 3 | **AI & Recommendations** | LLM-powered SEO suggestions, content optimization | Recommendation, AIPrompt, AuditResult |
| 4 | **User & Auth** | Registration, login, JWT, RBAC, profile mgmt | User, Session, Role, Permission |
| 5 | **CMS & Content** | Blog posts, tool pages, landing pages, structured data | Article, Page, Template, SEOMetadata |
| 6 | **Notifications** | Email, push, in-app alerts, webhook delivery | Notification, Channel, Template |
| 7 | **Scheduling & Pipeline** | Cron jobs, deferred tasks, pipeline orchestration | Schedule, Pipeline, PipelineStep |
| 8 | **Billing & Usage** | Free tier tracking, usage quotas, Stripe integration | Subscription, UsageRecord, Invoice |
| 9 | **Monitoring** | Health checks, error tracking, performance metrics | HealthCheck, Alert, MetricSample |

---

## 1. Overall Architecture Diagram

The following diagram shows the complete system topology — from client-facing layers through compute, data stores, messaging, and external integrations.

```mermaid
graph TD
    subgraph ClientLayer["Client Layer"]
        NextJS["Next.js SSR/SSG<br/>(Vercel / Cloud Run)"]
        MobileWeb["Mobile PWA"]
        AdminPanel["Admin Dashboard<br/>(Next.js)"]
    end

    subgraph EdgeLayer["Edge & CDN Layer"]
        CDN["Cloud CDN<br/>(Static Assets, Images, PDFs)"]
        CLB["Cloud Load Balancer<br/>(HTTPS Termination, SSL)"]
    end

    subgraph ComputeLayer["Compute Layer (Cloud Run)"]
        APIService["API Service<br/>(Cloud Run)<br/>── REST + GraphQL ──<br/>Port 8080"]
        WorkerService["Worker Service<br/>(Cloud Run)<br/>── Pub/Sub Push ──<br/>Port 8081"]
        SchedulerService["Scheduler Service<br/>(Cloud Run)<br/>── Cloud Scheduler ──<br/>Port 8082"]
    end

    subgraph DataLayer["Data Persistence Layer"]
        PostgreSQL["Cloud SQL<br/>(PostgreSQL 15)<br/>── Primary Store ──"]
        Redis["Memorystore<br/>(Redis 7.x)<br/>── Cache + Sessions ──"]
        CloudStorage["Cloud Storage<br/>(Multi-Regional)<br/>── uploads / results / assets ──"]
        BigQuery["BigQuery<br/>── Analytics Warehouse ──"]
    end

    subgraph MessagingLayer["Messaging & Event Bus"]
        PubSub["Cloud Pub/Sub<br/>── Event Bus ──"]
        CloudScheduler["Cloud Scheduler<br/>── Cron Triggers ──"]
    end

    subgraph ExternalAPIs["External APIs & Providers"]
        GoogleAPIs["Google APIs<br/>(Vision, NLP, Translate)"]
        AIProviders["AI Providers<br/>(OpenAI, Gemini, Anthropic)"]
        CMSAPIs["CMS APIs<br/>(Contentful, Strapi)"]
        SEOAPIs["SEO APIs<br/>(Search Console,<br/>Ahrefs, Semrush)"]
        StripeAPI["Stripe API<br/>(Billing & Payments)"]
        EmailProvider["Email Provider<br/>(SendGrid / Resend)"]
    end

    subgraph ObservabilityLayer["Observability"]
        CloudMonitoring["Cloud Monitoring<br/>(Metrics & Alerts)"]
        CloudLogging["Cloud Logging<br/>(Structured Logs)"]
        CloudTrace["Cloud Trace<br/>(Distributed Tracing)"]
        ErrorReporting["Error Reporting<br/>(Sentry / GCP)"]
    end

    %% Client → Edge
    NextJS -->|"HTTPS"| CDN
    MobileWeb -->|"HTTPS"| CDN
    AdminPanel -->|"HTTPS"| CDN
    CDN -->|"Cache Miss"| CLB

    %% Edge → Compute
    CLB -->|"Route /api/*"| APIService
    CLB -->|"Route /*"| NextJS

    %% API ↔ Data
    APIService -->|"SQL Queries"| PostgreSQL
    APIService -->|"Cache R/W"| Redis
    APIService -->|"Signed URL Gen"| CloudStorage
    APIService -->|"Analytics Write"| BigQuery

    %% API ↔ Messaging
    APIService -->|"Publish Jobs"| PubSub
    PubSub -->|"Push Subscription"| WorkerService

    %% Scheduler
    CloudScheduler -->|"HTTP Trigger"| SchedulerService
    SchedulerService -->|"Publish Tasks"| PubSub
    SchedulerService -->|"Read Config"| PostgreSQL

    %% Worker ↔ Data
    WorkerService -->|"Read/Write Files"| CloudStorage
    WorkerService -->|"Update Job Status"| PostgreSQL
    WorkerService -->|"Cache Results"| Redis
    WorkerService -->|"Publish Events"| PubSub

    %% Worker ↔ External
    WorkerService -->|"Vision OCR"| GoogleAPIs
    WorkerService -->|"LLM Inference"| AIProviders
    WorkerService -->|"Fetch Content"| CMSAPIs
    WorkerService -->|"SEO Data"| SEOAPIs

    %% API ↔ External
    APIService -->|"Billing"| StripeAPI
    APIService -->|"Transactional Email"| EmailProvider

    %% Observability
    APIService -.->|"Metrics"| CloudMonitoring
    WorkerService -.->|"Metrics"| CloudMonitoring
    SchedulerService -.->|"Metrics"| CloudMonitoring
    APIService -.->|"Logs"| CloudLogging
    WorkerService -.->|"Logs"| CloudLogging
    APIService -.->|"Traces"| CloudTrace
    WorkerService -.->|"Traces"| CloudTrace
    APIService -.->|"Errors"| ErrorReporting
    WorkerService -.->|"Errors"| ErrorReporting
```

### Key Architectural Decisions

| Decision | Rationale |
|---|---|
| **Cloud Run over GKE** | Cost efficiency for bursty workloads; zero-to-N scaling; no cluster management overhead |
| **Pub/Sub over direct HTTP** | Decouples API from Worker; enables retry/DLQ; supports fan-out to multiple consumers |
| **PostgreSQL over Firestore** | Complex relational queries for SEO analytics; ACID transactions for billing; mature ORM support |
| **Redis for sessions** | Sub-ms latency for JWT validation cache; rate limiter state; job status polling |
| **Cloud Storage + Signed URLs** | Direct client uploads bypass API bottleneck; time-limited download URLs for security |
| **BigQuery for analytics** | Columnar storage for high-cardinality SEO metrics; cost-effective long-term storage |

---

## 2. Request Flow

Every inbound HTTP request traverses a well-defined pipeline of middleware layers. This ensures consistent authentication, authorization, validation, rate limiting, and error handling across all 40+ tool endpoints.

```mermaid
graph TD
    subgraph ClientBrowser["Client (Browser / Mobile)"]
        UserRequest["HTTP Request<br/>POST /api/v1/tools/image-resize"]
    end

    subgraph EdgeInfra["Edge Infrastructure"]
        CDN2["Cloud CDN<br/>(Static cache check)"]
        LB["Cloud Load Balancer<br/>(SSL termination, health check)"]
    end

    subgraph APIGateway["API Gateway Middleware Stack"]
        CORS["CORS Middleware<br/>(Origin validation)"]
        ReqID["Request ID Middleware<br/>(X-Request-ID generation)"]
        Logger["Request Logger<br/>(Structured logging)"]
        AuthMW["Auth Middleware<br/>(JWT verification, user hydration)"]
        RateLimiter["Rate Limiter<br/>(Token bucket per user tier)"]
        UsageCheck["Usage Quota Check<br/>(Free tier: 10/day, Pro: unlimited)"]
        Validator["Request Validator<br/>(Zod schema validation)"]
    end

    subgraph ApplicationCore["Application Core (Clean Architecture)"]
        Controller["Controller<br/>(HTTP adapter, request mapping)"]
        UseCase["Use Case / Command Handler<br/>(Business orchestration)"]
        DomainService["Domain Service<br/>(Business rules, invariants)"]
        DomainEvents["Domain Event Emitter<br/>(Publish side effects)"]
    end

    subgraph InfraLayer["Infrastructure Layer"]
        Repository["Repository<br/>(PostgreSQL via Drizzle ORM)"]
        CacheRepo["Cache Repository<br/>(Redis read-through)"]
        EventBus["Event Bus Adapter<br/>(Pub/Sub publish)"]
        StorageAdapter["Storage Adapter<br/>(Cloud Storage signed URL)"]
    end

    subgraph DataStores["Data Stores"]
        DB["PostgreSQL"]
        Cache["Redis"]
        Storage["Cloud Storage"]
        MQ["Pub/Sub"]
    end

    subgraph ErrorHandling["Error Handling (Wraps All Layers)"]
        GlobalErrorHandler["Global Error Handler<br/>(Catches unhandled errors)"]
        DomainErrorMapper["Domain Error Mapper<br/>(Maps domain errors → HTTP status)"]
        ValidationErrorMapper["Validation Error Mapper<br/>(Maps Zod errors → 422)"]
        ErrorLogger["Error Logger + Alerter<br/>(Sentry / Cloud Error Reporting)"]
    end

    %% Happy Path Flow
    UserRequest --> CDN2
    CDN2 -->|"Cache MISS"| LB
    LB --> CORS
    CORS --> ReqID
    ReqID --> Logger
    Logger --> AuthMW
    AuthMW -->|"Valid JWT"| RateLimiter
    RateLimiter -->|"Under limit"| UsageCheck
    UsageCheck -->|"Quota OK"| Validator
    Validator -->|"Schema valid"| Controller

    Controller --> UseCase
    UseCase --> DomainService
    DomainService --> DomainEvents
    UseCase --> Repository
    UseCase --> CacheRepo
    UseCase --> EventBus
    UseCase --> StorageAdapter

    Repository --> DB
    CacheRepo --> Cache
    EventBus --> MQ
    StorageAdapter --> Storage

    %% Error Paths
    AuthMW -->|"Invalid JWT"| GlobalErrorHandler
    RateLimiter -->|"Rate exceeded"| GlobalErrorHandler
    UsageCheck -->|"Quota exceeded"| GlobalErrorHandler
    Validator -->|"Invalid input"| GlobalErrorHandler
    DomainService -->|"Domain error"| GlobalErrorHandler

    GlobalErrorHandler --> DomainErrorMapper
    GlobalErrorHandler --> ValidationErrorMapper
    GlobalErrorHandler --> ErrorLogger
```

### Middleware Pipeline Detail

| Layer | Responsibility | Failure Response |
|---|---|---|
| **CORS** | Validates `Origin` header against allowlist | `403 Forbidden` |
| **Request ID** | Generates `X-Request-ID` (UUIDv7) for tracing | Never fails |
| **Logger** | Logs method, path, user agent, IP | Never fails |
| **Auth** | Verifies JWT signature + expiry; hydrates `req.user` | `401 Unauthorized` |
| **Rate Limiter** | Token bucket algorithm; limits by user tier | `429 Too Many Requests` + `Retry-After` header |
| **Usage Check** | Checks daily/monthly quota against `billing.usage_records` | `402 Payment Required` + upgrade link |
| **Validator** | Validates body/query/params against Zod schemas | `422 Unprocessable Entity` + field-level errors |
| **Controller** | Maps HTTP request to use case command DTO | Delegates errors to handler |
| **Use Case** | Orchestrates domain logic + infrastructure calls | Domain-specific errors |
| **Domain Service** | Enforces invariants (e.g., max file size 10MB) | `DomainError` subclasses |
| **Repository** | Executes SQL via Drizzle ORM | `InfrastructureError` |

### Rate Limiting Tiers

| Tier | Requests/Min | Daily Quota | Burst Allowance |
|---|---|---|---|
| **Anonymous** | 10 | 5 operations | None |
| **Free** | 30 | 10 operations | 5 extra |
| **Pro** | 120 | Unlimited | 30 extra |
| **Enterprise** | 600 | Unlimited | 100 extra |

---

## 3. Event Flow — Bounded Context Communication

All inter-context communication happens through **domain events** published to Cloud Pub/Sub. No bounded context directly calls another context's internal methods. This ensures loose coupling and allows future service extraction.

```mermaid
graph LR
    subgraph DocProcessing["BC1: Document Processing"]
        DP_Pub["Publishes"]
        DP_Sub["Subscribes"]
    end

    subgraph SEOAnalytics["BC2: SEO & Analytics"]
        SEO_Pub["Publishes"]
        SEO_Sub["Subscribes"]
    end

    subgraph AIRecommendations["BC3: AI & Recommendations"]
        AI_Pub["Publishes"]
        AI_Sub["Subscribes"]
    end

    subgraph UserAuth["BC4: User & Auth"]
        UA_Pub["Publishes"]
        UA_Sub["Subscribes"]
    end

    subgraph CMSContent["BC5: CMS & Content"]
        CMS_Pub["Publishes"]
        CMS_Sub["Subscribes"]
    end

    subgraph Notifications["BC6: Notifications"]
        NOT_Sub["Subscribes"]
    end

    subgraph Scheduling["BC7: Scheduling & Pipeline"]
        SCH_Pub["Publishes"]
        SCH_Sub["Subscribes"]
    end

    subgraph Billing["BC8: Billing & Usage"]
        BIL_Pub["Publishes"]
        BIL_Sub["Subscribes"]
    end

    subgraph Monitoring["BC9: Monitoring"]
        MON_Sub["Subscribes"]
    end

    %% Event Flows
    DP_Pub -->|"ImageResizeCompleted"| NOT_Sub
    DP_Pub -->|"ImageResizeCompleted"| BIL_Sub
    DP_Pub -->|"DocumentProcessed"| SEO_Sub
    DP_Pub -->|"OCRCompleted"| AI_Sub

    SEO_Pub -->|"AuditCompleted"| AI_Sub
    SEO_Pub -->|"AuditCompleted"| NOT_Sub
    SEO_Pub -->|"PageMetricsUpdated"| MON_Sub

    AI_Pub -->|"RecommendationsGenerated"| NOT_Sub
    AI_Pub -->|"RecommendationsGenerated"| CMS_Sub
    AI_Pub -->|"ContentOptimized"| SEO_Sub

    UA_Pub -->|"UserRegistered"| NOT_Sub
    UA_Pub -->|"UserRegistered"| BIL_Sub
    UA_Pub -->|"UserUpgraded"| BIL_Sub
    UA_Pub -->|"UserVerified"| NOT_Sub

    CMS_Pub -->|"ArticlePublished"| SEO_Sub
    CMS_Pub -->|"PageUpdated"| SEO_Sub

    SCH_Pub -->|"ScheduledAuditTriggered"| SEO_Sub
    SCH_Pub -->|"PipelineStepCompleted"| DP_Sub
    SCH_Pub -->|"ScheduledReportTriggered"| AI_Sub

    BIL_Pub -->|"QuotaExhausted"| NOT_Sub
    BIL_Pub -->|"SubscriptionExpired"| UA_Sub
    BIL_Pub -->|"PaymentFailed"| NOT_Sub
```

### Event Catalog

Below are the **core domain events** that flow through the system, organized by publishing context.

#### Flow 1: Image Resize → Notification + Billing

| Step | Event | Publisher | Consumer(s) | Payload |
|---|---|---|---|---|
| 1 | `ImageResizeRequested` | Document Processing | Scheduling | `{ jobId, userId, sourceUrl, targetKB, format }` |
| 2 | `ImageResizeCompleted` | Document Processing | Notifications, Billing | `{ jobId, userId, resultUrl, originalSize, resultSize, durationMs }` |
| 3 | `NotificationSent` | Notifications | Monitoring | `{ notificationId, channel, userId, templateId }` |
| 4 | `UsageRecorded` | Billing | Monitoring | `{ userId, toolId, creditsUsed, remainingQuota }` |

#### Flow 2: PDF Pipeline → Multi-Step Processing

| Step | Event | Publisher | Consumer(s) | Payload |
|---|---|---|---|---|
| 1 | `PDFPipelineInitiated` | Document Processing | Scheduling | `{ pipelineId, userId, steps: ['extract','transform','compress'] }` |
| 2 | `PipelineStepCompleted` | Scheduling | Document Processing | `{ pipelineId, stepName, stepIndex, intermediateUrl }` |
| 3 | `PDFPipelineCompleted` | Document Processing | Notifications, Billing | `{ pipelineId, userId, resultUrl, totalDurationMs }` |

#### Flow 3: SEO Audit → AI Recommendations → Notification

| Step | Event | Publisher | Consumer(s) | Payload |
|---|---|---|---|---|
| 1 | `ScheduledAuditTriggered` | Scheduling | SEO & Analytics | `{ scheduleId, userId, targetUrl, auditType }` |
| 2 | `AuditCompleted` | SEO & Analytics | AI & Recommendations, Notifications | `{ auditId, userId, score, issues[], pageUrl }` |
| 3 | `RecommendationsGenerated` | AI & Recommendations | Notifications, CMS | `{ auditId, userId, recommendations[], priority }` |
| 4 | `NotificationSent` | Notifications | Monitoring | `{ notificationId, channel: 'email', userId }` |

#### Flow 4: User Registration → Welcome Flow

| Step | Event | Publisher | Consumer(s) | Payload |
|---|---|---|---|---|
| 1 | `UserRegistered` | User & Auth | Notifications, Billing | `{ userId, email, name, registrationSource }` |
| 2 | `WelcomeEmailQueued` | Notifications | — | `{ userId, email, templateId: 'welcome' }` |
| 3 | `FreeTierActivated` | Billing | Monitoring | `{ userId, plan: 'free', quotas: { daily: 10 } }` |

#### Flow 5: Content Published → SEO Re-Index

| Step | Event | Publisher | Consumer(s) | Payload |
|---|---|---|---|---|
| 1 | `ArticlePublished` | CMS & Content | SEO & Analytics | `{ articleId, slug, url, title, metaDescription }` |
| 2 | `IndexingRequested` | SEO & Analytics | Scheduling | `{ url, priority: 'high', source: 'cms' }` |
| 3 | `PageIndexed` | SEO & Analytics | Monitoring | `{ url, indexedAt, searchEngine: 'google' }` |

#### Flow 6: Billing Quota → Usage Warning → Notification

| Step | Event | Publisher | Consumer(s) | Payload |
|---|---|---|---|---|
| 1 | `QuotaThresholdReached` | Billing | Notifications | `{ userId, usedPercent: 80, plan: 'free' }` |
| 2 | `QuotaExhausted` | Billing | Notifications, User & Auth | `{ userId, toolId, plan: 'free' }` |
| 3 | `UpgradePromptSent` | Notifications | Monitoring | `{ userId, channel: 'in-app', templateId: 'upgrade-cta' }` |

### Pub/Sub Topic Design

| Topic Name | Message Schema | Retention | Dead Letter |
|---|---|---|---|
| `doc-processing.commands` | `{ type, jobId, userId, payload }` | 7 days | `doc-processing.dlq` |
| `doc-processing.events` | `{ type, jobId, result, metadata }` | 7 days | `doc-processing.events.dlq` |
| `seo.events` | `{ type, auditId, metrics, url }` | 14 days | `seo.events.dlq` |
| `ai.events` | `{ type, auditId, recommendations[] }` | 7 days | `ai.events.dlq` |
| `user.events` | `{ type, userId, action, metadata }` | 30 days | `user.events.dlq` |
| `billing.events` | `{ type, userId, plan, usage }` | 30 days | `billing.events.dlq` |
| `notifications.commands` | `{ type, userId, channel, template, data }` | 3 days | `notifications.dlq` |
| `scheduling.events` | `{ type, scheduleId, triggeredAt }` | 7 days | `scheduling.events.dlq` |

---

## 4. Service Interaction Diagram

This diagram focuses on the runtime interactions between the three Cloud Run services and all backing infrastructure.

```mermaid
graph TD
    subgraph CloudRun["Cloud Run Services"]
        API["API Service<br/>(Handles HTTP requests)<br/>Min: 1, Max: 100 instances"]
        Worker["Worker Service<br/>(Processes async jobs)<br/>Min: 0, Max: 50 instances"]
        Scheduler["Scheduler Service<br/>(Cron + pipeline orchestration)<br/>Min: 0, Max: 5 instances"]
    end

    subgraph DataStores2["Persistent Data Stores"]
        PG["Cloud SQL PostgreSQL<br/>── db-main (primary) ──<br/>── db-read (replica) ──<br/>vCPU: 4, RAM: 16GB"]
        RD["Memorystore Redis<br/>── 6GB, HA ──<br/>── Cluster Mode ──"]
        GCS["Cloud Storage<br/>── aniketdev-uploads ──<br/>── aniketdev-results ──<br/>── aniketdev-assets ──"]
        BQ["BigQuery<br/>── analytics dataset ──<br/>── seo_metrics table ──<br/>── usage_events table ──"]
    end

    subgraph Messaging2["Messaging"]
        PS["Cloud Pub/Sub<br/>── 8 topics ──<br/>── 15 subscriptions ──"]
        CS["Cloud Scheduler<br/>── 12 cron jobs ──"]
    end

    subgraph External2["External Services"]
        GVision["Google Cloud Vision<br/>(OCR for Aadhaar/PAN)"]
        OpenAI["OpenAI GPT-4o<br/>(SEO recommendations)"]
        Gemini["Google Gemini<br/>(Content optimization)"]
        SendGrid["SendGrid<br/>(Transactional email)"]
        Stripe["Stripe<br/>(Payments + webhooks)"]
        SearchConsole["Google Search Console<br/>(Indexing API)"]
    end

    %% API Service Connections
    API -->|"Read/Write<br/>(Connection Pool: 20)"| PG
    API -->|"Cache/Session<br/>(Pipeline commands)"| RD
    API -->|"Generate Signed URLs"| GCS
    API -->|"Publish job commands"| PS
    API -->|"Write analytics"| BQ
    API -->|"Stripe checkout/webhook"| Stripe
    API -->|"Send transactional email"| SendGrid

    %% Worker Service Connections
    PS -->|"Push subscription<br/>(ack deadline: 600s)"| Worker
    Worker -->|"Read source files"| GCS
    Worker -->|"Write result files"| GCS
    Worker -->|"Update job status"| PG
    Worker -->|"Cache processed results"| RD
    Worker -->|"Publish completion events"| PS
    Worker -->|"OCR requests"| GVision
    Worker -->|"LLM inference"| OpenAI
    Worker -->|"Content analysis"| Gemini

    %% Scheduler Service Connections
    CS -->|"HTTP POST trigger"| Scheduler
    Scheduler -->|"Read schedule configs"| PG
    Scheduler -->|"Publish scheduled tasks"| PS
    Scheduler -->|"Request indexing"| SearchConsole
    Scheduler -->|"Cache schedule state"| RD
```

### Connection Pool Configuration

| Service → Store | Pool Size | Idle Timeout | Max Lifetime | Retry Policy |
|---|---|---|---|---|
| API → PostgreSQL (primary) | 20 | 30s | 300s | 3 retries, exponential backoff |
| API → PostgreSQL (replica) | 10 | 30s | 300s | 3 retries, exponential backoff |
| Worker → PostgreSQL | 10 | 60s | 300s | 5 retries, exponential backoff |
| Scheduler → PostgreSQL | 5 | 30s | 300s | 3 retries, exponential backoff |
| API → Redis | 50 | 60s | — | Reconnect on failure |
| Worker → Redis | 20 | 60s | — | Reconnect on failure |

### Cloud Run Service Configuration

| Service | CPU | Memory | Concurrency | Min Instances | Max Instances | Timeout |
|---|---|---|---|---|---|---|
| **API** | 2 vCPU | 1 GiB | 80 | 1 | 100 | 60s |
| **Worker** | 4 vCPU | 4 GiB | 1 | 0 | 50 | 900s (15 min) |
| **Scheduler** | 1 vCPU | 512 MiB | 10 | 0 | 5 | 300s (5 min) |

> [!IMPORTANT]
> Worker concurrency is set to **1** because image/PDF processing is CPU-intensive. Each instance processes one job at a time to avoid memory contention. Cloud Run auto-scales horizontally instead.

---

## 5. Data Flow

This section describes the end-to-end data lifecycle for document processing — from user upload through processing, storage, indexing, and presentation.

```mermaid
graph LR
    subgraph Ingestion["1. Ingestion"]
        Upload["Client Upload<br/>(Signed URL / Multipart)"]
        Validate["Server-side Validation<br/>(MIME type, size, dimensions)"]
    end

    subgraph Queuing["2. Queuing"]
        CreateJob["Create Job Record<br/>(PostgreSQL: status=pending)"]
        PublishCmd["Publish Command<br/>(Pub/Sub: doc-processing.commands)"]
    end

    subgraph Processing["3. Processing"]
        Dequeue["Worker Dequeues<br/>(Pub/Sub push subscription)"]
        LoadSource["Load Source File<br/>(Cloud Storage download)"]
        Process["Execute Processing<br/>(Sharp / pdf-lib / Tesseract)"]
        QualityCheck["Quality Check<br/>(Size target met? Dimensions OK?)"]
    end

    subgraph Storage["4. Storage"]
        StoreResult["Store Result<br/>(Cloud Storage: results/ bucket)"]
        UpdateJob["Update Job Record<br/>(PostgreSQL: status=completed)"]
        CacheResult["Cache Metadata<br/>(Redis: TTL 1 hour)"]
    end

    subgraph Indexing["5. Indexing"]
        PublishEvent["Publish Event<br/>(doc-processing.events)"]
        RecordUsage["Record Usage<br/>(Billing context)"]
        UpdateAnalytics["Update Analytics<br/>(BigQuery streaming insert)"]
    end

    subgraph Presentation["6. Presentation"]
        GenerateURL["Generate Signed URL<br/>(Cloud Storage: 1h expiry)"]
        NotifyUser["Notify User<br/>(Email / In-app / WebSocket)"]
        ServeResult["Serve via CDN<br/>(If public asset)"]
    end

    Upload --> Validate
    Validate --> CreateJob
    CreateJob --> PublishCmd
    PublishCmd --> Dequeue
    Dequeue --> LoadSource
    LoadSource --> Process
    Process --> QualityCheck
    QualityCheck -->|"Pass"| StoreResult
    QualityCheck -->|"Fail: Retry"| Process
    StoreResult --> UpdateJob
    UpdateJob --> CacheResult
    CacheResult --> PublishEvent
    PublishEvent --> RecordUsage
    PublishEvent --> UpdateAnalytics
    RecordUsage --> GenerateURL
    UpdateAnalytics --> GenerateURL
    GenerateURL --> NotifyUser
    NotifyUser --> ServeResult
```

### Data Flow Detail by Stage

#### Stage 1: Ingestion

```
Client                          API Service                     Cloud Storage
  │                                │                                │
  │── GET /api/v1/upload-url ─────>│                                │
  │                                │── generateSignedUrl() ────────>│
  │                                │<── signedUrl (PUT, 15min) ─────│
  │<── { uploadUrl, fileId } ──────│                                │
  │                                │                                │
  │── PUT {signedUrl} + file ──────────────────────────────────────>│
  │<── 200 OK ─────────────────────────────────────────────────────│
  │                                │                                │
  │── POST /api/v1/jobs ──────────>│                                │
  │    { fileId, tool, options }   │                                │
  │                                │── validate(file exists, MIME) ─>│
  │                                │── createJob(db) ───────────────│
  │                                │── publish(Pub/Sub) ────────────│
  │<── { jobId, status: pending } ─│                                │
```

#### Stage 2-4: Processing & Storage

```
Pub/Sub                      Worker Service                  Cloud Storage
  │                              │                               │
  │── push(jobCommand) ─────────>│                               │
  │                              │── downloadFile(sourceUrl) ───>│
  │                              │<── fileBuffer ────────────────│
  │                              │                               │
  │                              │── processImage(buffer, opts)  │
  │                              │   ├── resize(targetKB)        │
  │                              │   ├── convertFormat(webp)     │
  │                              │   └── optimizeQuality(80)     │
  │                              │                               │
  │                              │── uploadResult(resultBuffer)->│
  │                              │<── resultUrl ─────────────────│
  │                              │                               │
  │<── publish(ImageResized) ────│                               │
  │                              │── updateJob(db, completed) ───│
```

### File Storage Layout

```
gs://aniketdev-uploads/
├── {userId}/
│   ├── {jobId}/
│   │   ├── source.{ext}           # Original uploaded file
│   │   └── metadata.json          # Upload metadata (MIME, size, dimensions)
│   └── ...

gs://aniketdev-results/
├── {userId}/
│   ├── {jobId}/
│   │   ├── result.{ext}           # Processed output file
│   │   ├── thumbnail.webp         # Preview thumbnail (if image)
│   │   └── report.json            # Processing report (timings, sizes)
│   └── ...

gs://aniketdev-assets/
├── templates/                     # Government form templates
├── fonts/                         # Fonts for PDF generation
├── watermarks/                    # Branding watermarks
└── static/                        # Static site assets (images, icons)
```

---

## 6. Module Dependency Graph

The codebase follows **Clean Architecture** (Hexagonal Architecture). Dependencies always point **inward** — outer layers depend on inner layers, never the reverse. The Domain layer has **zero external dependencies**.

```mermaid
graph BT
    subgraph DomainLayer["Domain Layer (Core)"]
        direction TB
        Entities["Entities<br/>(Job, User, Document,<br/>Subscription, Audit)"]
        ValueObjects["Value Objects<br/>(Email, FileSize, ImageDimensions,<br/>Money, Slug, URL)"]
        DomainEvents2["Domain Events<br/>(ImageResizeCompleted,<br/>UserRegistered, AuditCompleted)"]
        DomainServices["Domain Services<br/>(ImageResizePolicy,<br/>UsageQuotaPolicy,<br/>PasswordPolicy)"]
        Repositories["Repository Interfaces<br/>(IJobRepository,<br/>IUserRepository,<br/>IDocumentRepository)"]
        DomainErrors["Domain Errors<br/>(FileTooLargeError,<br/>QuotaExceededError,<br/>InvalidFormatError)"]
    end

    subgraph ApplicationLayer["Application Layer"]
        direction TB
        UseCases["Use Cases / Commands<br/>(ResizeImageUseCase,<br/>CreateAuditUseCase,<br/>RegisterUserUseCase)"]
        Queries["Queries<br/>(GetJobStatusQuery,<br/>ListUserJobsQuery,<br/>GetAuditResultQuery)"]
        DTOs["DTOs<br/>(ResizeImageCommand,<br/>JobStatusResponse,<br/>AuditResultDTO)"]
        Ports["Port Interfaces<br/>(IStoragePort,<br/>IEmailPort,<br/>IAIPort,<br/>IPaymentPort)"]
        EventHandlers["Event Handlers<br/>(OnImageResized,<br/>OnUserRegistered,<br/>OnAuditCompleted)"]
    end

    subgraph InfrastructureLayer["Infrastructure Layer"]
        direction TB
        RepoImpl["Repository Implementations<br/>(DrizzleJobRepository,<br/>DrizzleUserRepository)"]
        PortImpl["Port Implementations<br/>(GCSStorageAdapter,<br/>SendGridEmailAdapter,<br/>OpenAIAdapter,<br/>StripePaymentAdapter)"]
        PubSubAdapter["Pub/Sub Adapter<br/>(GCPEventBusAdapter)"]
        CacheImpl["Cache Implementation<br/>(RedisCacheAdapter)"]
        DBConfig["Database Configuration<br/>(Drizzle config, migrations)"]
        ExternalClients["External API Clients<br/>(Vision, Stripe, SendGrid)"]
    end

    subgraph EntryPoints["Entry Points (Outermost Layer)"]
        direction TB
        APIEntry["API Service<br/>(Express routes,<br/>controllers,<br/>middleware)"]
        WorkerEntry["Worker Service<br/>(Pub/Sub handlers,<br/>job processors)"]
        SchedulerEntry["Scheduler Service<br/>(Cron handlers,<br/>pipeline orchestrator)"]
        CLIEntry["CLI Tools<br/>(Migrations, seeds,<br/>admin scripts)"]
    end

    %% Dependency Arrows (point inward)
    ApplicationLayer -->|"depends on"| DomainLayer
    InfrastructureLayer -->|"depends on"| ApplicationLayer
    InfrastructureLayer -->|"implements"| DomainLayer
    EntryPoints -->|"depends on"| InfrastructureLayer
    EntryPoints -->|"depends on"| ApplicationLayer
    EntryPoints -->|"depends on"| DomainLayer
```

### Dependency Rules (Enforced by ESLint + TSConfig)

| Layer | May Import From | Must NOT Import From |
|---|---|---|
| **Domain** | Nothing (self-contained) | Application, Infrastructure, Entry Points |
| **Application** | Domain | Infrastructure, Entry Points |
| **Infrastructure** | Domain, Application | Entry Points |
| **Entry Points** | Domain, Application, Infrastructure | — |

### Package Structure (Monorepo)

```
packages/
├── domain/                          # Zero dependencies
│   ├── entities/
│   │   ├── Job.ts                   # Job aggregate root
│   │   ├── User.ts                  # User aggregate root
│   │   ├── Document.ts              # Document entity
│   │   ├── Audit.ts                 # SEO Audit aggregate
│   │   └── Subscription.ts          # Billing aggregate
│   ├── value-objects/
│   │   ├── Email.ts                 # Validated email VO
│   │   ├── FileSize.ts              # Size with unit conversion
│   │   ├── ImageDimensions.ts       # Width × Height with aspect ratio
│   │   ├── Money.ts                 # Currency-safe arithmetic
│   │   └── Slug.ts                  # URL-safe slug generation
│   ├── events/
│   │   ├── DomainEvent.ts           # Base event class
│   │   ├── ImageResizeCompleted.ts
│   │   ├── UserRegistered.ts
│   │   └── AuditCompleted.ts
│   ├── services/
│   │   ├── ImageResizePolicy.ts     # Business rules for resize
│   │   ├── UsageQuotaPolicy.ts      # Quota enforcement logic
│   │   └── PasswordPolicy.ts        # Password strength rules
│   ├── repositories/                # Interfaces only
│   │   ├── IJobRepository.ts
│   │   ├── IUserRepository.ts
│   │   └── IDocumentRepository.ts
│   └── errors/
│       ├── DomainError.ts           # Base error class
│       ├── FileTooLargeError.ts
│       └── QuotaExceededError.ts
│
├── application/                     # Depends on: domain
│   ├── use-cases/
│   │   ├── ResizeImageUseCase.ts
│   │   ├── CompressPDFUseCase.ts
│   │   ├── CreateAuditUseCase.ts
│   │   └── RegisterUserUseCase.ts
│   ├── queries/
│   │   ├── GetJobStatusQuery.ts
│   │   └── ListUserJobsQuery.ts
│   ├── ports/
│   │   ├── IStoragePort.ts
│   │   ├── IEmailPort.ts
│   │   ├── IAIPort.ts
│   │   └── IPaymentPort.ts
│   ├── dtos/
│   │   ├── ResizeImageCommand.ts
│   │   └── JobStatusResponse.ts
│   └── event-handlers/
│       ├── OnImageResizeCompleted.ts
│       └── OnUserRegistered.ts
│
├── infrastructure/                  # Depends on: domain, application
│   ├── persistence/
│   │   ├── drizzle/
│   │   │   ├── schema.ts
│   │   │   ├── migrations/
│   │   │   └── DrizzleJobRepository.ts
│   │   └── redis/
│   │       └── RedisCacheAdapter.ts
│   ├── storage/
│   │   └── GCSStorageAdapter.ts
│   ├── messaging/
│   │   └── PubSubEventBusAdapter.ts
│   ├── external/
│   │   ├── OpenAIAdapter.ts
│   │   ├── StripePaymentAdapter.ts
│   │   ├── SendGridEmailAdapter.ts
│   │   └── GoogleVisionAdapter.ts
│   └── config/
│       ├── database.ts
│       ├── redis.ts
│       └── env.ts
│
├── api/                             # Entry point: depends on all
│   ├── routes/
│   ├── controllers/
│   ├── middleware/
│   └── server.ts
│
├── worker/                          # Entry point: depends on all
│   ├── handlers/
│   ├── processors/
│   └── server.ts
│
└── scheduler/                       # Entry point: depends on all
    ├── cron-handlers/
    ├── pipeline/
    └── server.ts
```

---

## 7. Sequence Diagrams

### 7a. Image Resize to KB Target

This is the **most critical user journey** — an exam candidate needs to resize their photo to exactly 20KB (JPEG, 3.5cm × 4.5cm) for an SSC application form.

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Browser)
    participant CDN as Cloud CDN
    participant API as API Service
    participant Auth as Auth Middleware
    participant Validator as Request Validator
    participant PG as PostgreSQL
    participant Redis as Redis Cache
    participant PS as Cloud Pub/Sub
    participant GCS as Cloud Storage
    participant Worker as Worker Service
    participant Sharp as Sharp (Image Lib)
    participant Notif as Notification Context

    Note over User, Notif: Phase 1 — Upload & Job Creation

    User->>API: GET /api/v1/upload-url?type=image/jpeg&size=2048000
    API->>Auth: Validate JWT
    Auth-->>API: User authenticated (userId: u_abc123)
    API->>Redis: Check rate limit (user:u_abc123:ratelimit)
    Redis-->>API: OK (15/30 used this minute)
    API->>GCS: generateSignedUrl(PUT, uploads/u_abc123/{uuid}, 15min)
    GCS-->>API: signedUploadUrl
    API-->>User: { uploadUrl, fileId: "f_xyz789" }

    User->>GCS: PUT signedUploadUrl + image binary (2MB JPEG)
    GCS-->>User: 200 OK

    User->>API: POST /api/v1/jobs
    Note right of User: { fileId: "f_xyz789",<br/>tool: "image-resize",<br/>options: {<br/>  targetSizeKB: 20,<br/>  format: "jpeg",<br/>  width: 132,<br/>  height: 170,<br/>  quality: "auto"<br/>} }

    API->>Auth: Validate JWT
    Auth-->>API: Authenticated
    API->>Validator: Validate request body (Zod: ResizeImageSchema)
    Validator-->>API: Valid
    API->>Redis: Check usage quota (user:u_abc123:usage:daily)
    Redis-->>API: 3/10 used today (Free tier)
    API->>PG: INSERT INTO jobs (id, userId, tool, status, options, createdAt)
    PG-->>API: Job created (jobId: j_001)
    API->>PS: Publish to doc-processing.commands
    Note right of PS: { type: "RESIZE_IMAGE",<br/>jobId: "j_001",<br/>userId: "u_abc123",<br/>fileId: "f_xyz789",<br/>options: { targetSizeKB: 20, ... } }
    PS-->>API: Message published (msgId: m_555)
    API-->>User: { jobId: "j_001", status: "queued", estimatedTime: "5s" }

    Note over User, Notif: Phase 2 — Worker Processing

    PS->>Worker: Push message (RESIZE_IMAGE)
    Worker->>PG: UPDATE jobs SET status='processing' WHERE id='j_001'
    Worker->>GCS: Download source file (uploads/u_abc123/f_xyz789)
    GCS-->>Worker: Image buffer (2MB)

    Worker->>Sharp: Analyze image (metadata extraction)
    Sharp-->>Worker: { width: 4000, height: 3000, format: jpeg, size: 2048000 }

    loop Binary Search for Target KB
        Worker->>Sharp: resize(132, 170) + jpeg({ quality: Q })
        Sharp-->>Worker: Resized buffer (size: N bytes)
        Note right of Worker: If N > 20480: decrease Q<br/>If N < 18432: increase Q<br/>If 18432 <= N <= 20480: DONE
    end

    Worker->>Sharp: Final resize with optimal quality Q=47
    Sharp-->>Worker: Final buffer (19.8KB, 132×170, JPEG)

    Worker->>GCS: Upload result (results/u_abc123/j_001/result.jpeg)
    GCS-->>Worker: Result stored (resultUrl)
    Worker->>GCS: Generate thumbnail (results/u_abc123/j_001/thumb.webp)

    Worker->>PG: UPDATE jobs SET status='completed', resultUrl, resultSize, processingTimeMs
    Worker->>Redis: SET job:j_001:status 'completed' EX 3600
    Worker->>Redis: INCR user:u_abc123:usage:daily
    Worker->>PS: Publish to doc-processing.events
    Note right of PS: { type: "IMAGE_RESIZE_COMPLETED",<br/>jobId: "j_001", userId: "u_abc123",<br/>resultSize: 19800, originalSize: 2048000 }

    Note over User, Notif: Phase 3 — Result Delivery

    PS->>Notif: IMAGE_RESIZE_COMPLETED event
    Notif->>Notif: Render notification (in-app + email)

    User->>API: GET /api/v1/jobs/j_001
    API->>Redis: GET job:j_001:status
    Redis-->>API: "completed"
    API->>PG: SELECT * FROM jobs WHERE id='j_001'
    PG-->>API: Job record with resultUrl
    API->>GCS: generateSignedUrl(GET, resultUrl, 1h)
    GCS-->>API: signedDownloadUrl
    API-->>User: { status: "completed", downloadUrl, originalSize: "2MB", resultSize: "19.8KB", dimensions: "132×170" }

    User->>CDN: GET signedDownloadUrl
    CDN->>GCS: Fetch result (cache miss)
    GCS-->>CDN: Image binary
    CDN-->>User: Image binary (19.8KB JPEG, 132×170)
```

### 7b. PDF Processing Pipeline

Multi-step pipeline: Extract pages → Transform (rotate/reorder) → Compress → Output.

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant API as API Service
    participant PG as PostgreSQL
    participant PS as Cloud Pub/Sub
    participant GCS as Cloud Storage
    participant Worker as Worker Service
    participant PDFLib as pdf-lib
    participant GS as Ghostscript

    Note over User, GS: Phase 1 — Pipeline Initialization

    User->>API: POST /api/v1/pipelines
    Note right of User: { fileId: "f_pdf001",<br/>tool: "pdf-pipeline",<br/>steps: [<br/>  { action: "extract", pages: [1,3,5] },<br/>  { action: "rotate", angle: 90 },<br/>  { action: "compress", level: "medium" }<br/>] }
    API->>PG: INSERT INTO pipelines (id, userId, steps, status)
    API->>PG: INSERT INTO pipeline_steps (pipelineId, stepIndex, action, status)
    API->>PS: Publish PIPELINE_INITIATED to doc-processing.commands
    API-->>User: { pipelineId: "pl_001", status: "queued", steps: 3 }

    Note over User, GS: Phase 2 — Step 1: Extract Pages

    PS->>Worker: Push PIPELINE_STEP (step 0: extract)
    Worker->>GCS: Download source PDF
    GCS-->>Worker: PDF buffer (5MB, 20 pages)
    Worker->>PDFLib: extractPages([1, 3, 5])
    PDFLib-->>Worker: Extracted PDF (3 pages, 800KB)
    Worker->>GCS: Store intermediate (intermediates/pl_001/step_0.pdf)
    Worker->>PG: UPDATE pipeline_steps SET status='completed' WHERE stepIndex=0
    Worker->>PS: Publish PIPELINE_STEP_COMPLETED

    Note over User, GS: Phase 3 — Step 2: Rotate Pages

    PS->>Worker: Push PIPELINE_STEP (step 1: rotate)
    Worker->>GCS: Download intermediate step_0.pdf
    GCS-->>Worker: PDF buffer (3 pages)
    Worker->>PDFLib: rotatePages(90)
    PDFLib-->>Worker: Rotated PDF (3 pages)
    Worker->>GCS: Store intermediate (intermediates/pl_001/step_1.pdf)
    Worker->>PG: UPDATE pipeline_steps SET status='completed' WHERE stepIndex=1
    Worker->>PS: Publish PIPELINE_STEP_COMPLETED

    Note over User, GS: Phase 4 — Step 3: Compress

    PS->>Worker: Push PIPELINE_STEP (step 2: compress)
    Worker->>GCS: Download intermediate step_1.pdf
    GCS-->>Worker: PDF buffer
    Worker->>GS: compress(level: medium, dpi: 150)
    GS-->>Worker: Compressed PDF (200KB)
    Worker->>GCS: Store final result (results/u_abc123/pl_001/result.pdf)
    Worker->>PG: UPDATE pipeline_steps SET status='completed' WHERE stepIndex=2
    Worker->>PG: UPDATE pipelines SET status='completed', resultUrl

    Note over User, GS: Phase 5 — Delivery

    Worker->>PS: Publish PDF_PIPELINE_COMPLETED
    Worker->>PS: Publish USAGE_RECORDED (3 credits used)

    User->>API: GET /api/v1/pipelines/pl_001
    API->>PG: SELECT pipeline + steps
    PG-->>API: Pipeline completed, all steps done
    API->>GCS: generateSignedUrl(GET, result.pdf, 1h)
    API-->>User: { status: "completed", downloadUrl, steps: [{...}], originalSize: "5MB", resultSize: "200KB" }

    User->>GCS: Download result.pdf via signed URL
    GCS-->>User: Compressed PDF (200KB, 3 pages, rotated 90°)
```

### 7c. AI Recommendation Engine

Scheduled SEO audit triggers AI-powered recommendations via LLM.

```mermaid
sequenceDiagram
    autonumber
    actor Cron as Cloud Scheduler
    participant Sched as Scheduler Service
    participant PS as Cloud Pub/Sub
    participant API as API Service
    participant PG as PostgreSQL
    participant Worker as Worker Service
    participant SEOApi as SEO APIs (Search Console)
    participant AI as AI Provider (GPT-4o)
    participant Redis as Redis
    participant Notif as Notification Context
    participant Email as SendGrid

    Note over Cron, Email: Phase 1 — Scheduled Trigger

    Cron->>Sched: HTTP POST /cron/weekly-audit (every Monday 6 AM IST)
    Sched->>PG: SELECT * FROM schedules WHERE type='weekly-audit' AND active=true
    PG-->>Sched: 150 active scheduled audits
    loop For each scheduled audit
        Sched->>PS: Publish SCHEDULED_AUDIT_TRIGGERED
        Note right of PS: { scheduleId, userId, targetUrl,<br/>auditType: "full-seo" }
    end
    Sched-->>Cron: 200 OK (150 audits queued)

    Note over Cron, Email: Phase 2 — SEO Data Gathering

    PS->>Worker: Push SCHEDULED_AUDIT_TRIGGERED
    Worker->>PG: INSERT INTO audits (id, userId, targetUrl, status: 'gathering')
    Worker->>SEOApi: GET search analytics (clicks, impressions, CTR, position)
    SEOApi-->>Worker: Search performance data (last 28 days)
    Worker->>SEOApi: GET index status (indexed pages, errors)
    SEOApi-->>Worker: Indexing report
    Worker->>Worker: Crawl target URL (fetch HTML, measure Core Web Vitals)
    Worker->>Worker: Analyze: meta tags, headings, images, links, structured data
    Worker->>PG: UPDATE audits SET rawData, technicalScore, contentScore, status='analyzed'

    Note over Cron, Email: Phase 3 — AI Recommendation Generation

    Worker->>AI: POST /v1/chat/completions
    Note right of AI: System: "You are an SEO expert..."<br/>User: "Analyze this data and<br/>provide 5-10 prioritized<br/>recommendations with<br/>expected impact scores..."<br/><br/>Attached: auditData JSON

    AI-->>Worker: Structured JSON response
    Note left of AI: { recommendations: [<br/>  { title, description,<br/>    priority: "high",<br/>    impact: 8.5,<br/>    category: "technical",<br/>    effort: "low" },<br/>  ... (7 more)<br/>] }

    Worker->>Worker: Validate AI response against Zod schema
    Worker->>Worker: Filter & deduplicate recommendations
    Worker->>PG: INSERT INTO recommendations (auditId, title, priority, impact, ...)
    Worker->>PG: UPDATE audits SET status='completed', overallScore=72, recommendationCount=8
    Worker->>Redis: SET audit:{auditId}:result (TTL 24h)

    Note over Cron, Email: Phase 4 — Notification

    Worker->>PS: Publish RECOMMENDATIONS_GENERATED
    Note right of PS: { auditId, userId,<br/>recommendationCount: 8,<br/>overallScore: 72 }

    PS->>Notif: RECOMMENDATIONS_GENERATED event
    Notif->>PG: SELECT user.email, user.notificationPrefs WHERE userId
    PG-->>Notif: { email: "aniket@example.com", prefs: { email: true, push: true } }
    Notif->>Notif: Render email template (weekly-audit-report)
    Notif->>Email: Send transactional email
    Note right of Email: To: aniket@example.com<br/>Subject: "Your Weekly SEO Report<br/>— Score: 72/100"<br/>Body: Summary + top 3 recs + CTA
    Email-->>Notif: 202 Accepted (messageId)
    Notif->>PG: INSERT INTO notifications (userId, channel, status, sentAt)
```

### 7d. Authentication & Authorization Flow

Complete auth lifecycle: registration → email verification → login → JWT usage → token refresh.

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Browser)
    participant API as API Service
    participant Auth as Auth Module
    participant PG as PostgreSQL
    participant Redis as Redis
    participant PS as Cloud Pub/Sub
    participant Email as SendGrid
    participant Notif as Notification Context

    Note over User, Notif: Phase 1 — Registration

    User->>API: POST /api/v1/auth/register
    Note right of User: { name: "Aniket Kumar",<br/>email: "aniket@example.com",<br/>password: "S3cur3P@ss!",<br/>source: "google-organic" }

    API->>Auth: Validate registration data
    Auth->>Auth: Check password policy (min 8 chars, 1 upper, 1 number, 1 special)
    Auth->>PG: SELECT * FROM users WHERE email='aniket@example.com'
    PG-->>Auth: No existing user found
    Auth->>Auth: Hash password (bcrypt, cost=12)
    Auth->>Auth: Generate email verification token (crypto.randomUUID)
    Auth->>PG: INSERT INTO users (id, name, email, passwordHash, verified: false, verifyToken)
    PG-->>Auth: User created (userId: u_abc123)
    Auth->>PS: Publish USER_REGISTERED event
    Note right of PS: { userId: "u_abc123",<br/>email: "aniket@example.com",<br/>name: "Aniket Kumar" }
    API-->>User: 201 Created { message: "Verification email sent" }

    PS->>Notif: USER_REGISTERED event
    Notif->>Email: Send verification email
    Note right of Email: To: aniket@example.com<br/>Subject: "Verify your Aniket.dev account"<br/>Body: Link with token<br/>https://aniket.dev/verify?token=xxx
    Email-->>Notif: 202 Accepted

    Note over User, Notif: Phase 2 — Email Verification

    User->>API: GET /api/v1/auth/verify?token=xxx
    API->>Auth: Validate verification token
    Auth->>PG: SELECT * FROM users WHERE verifyToken='xxx' AND verifyTokenExpiry > NOW()
    PG-->>Auth: User found (userId: u_abc123)
    Auth->>PG: UPDATE users SET verified=true, verifyToken=NULL, verifiedAt=NOW()
    Auth->>PS: Publish USER_VERIFIED event
    API-->>User: 200 OK { message: "Email verified. You can now log in." }

    PS->>Notif: USER_VERIFIED event
    Notif->>Email: Send welcome email (onboarding guide)

    Note over User, Notif: Phase 3 — Login

    User->>API: POST /api/v1/auth/login
    Note right of User: { email: "aniket@example.com",<br/>password: "S3cur3P@ss!" }

    API->>Auth: Validate login credentials
    Auth->>PG: SELECT id, email, passwordHash, verified FROM users WHERE email='aniket@example.com'
    PG-->>Auth: User record found
    Auth->>Auth: Verify password (bcrypt.compare)
    Auth->>Auth: Check user.verified === true

    Auth->>Auth: Generate JWT access token (15min expiry)
    Note right of Auth: Payload: { sub: "u_abc123",<br/>email, role: "user",<br/>plan: "free" }<br/>Signed with RS256

    Auth->>Auth: Generate refresh token (crypto.randomUUID, 30 day expiry)
    Auth->>PG: INSERT INTO refresh_tokens (token, userId, expiresAt, userAgent, ip)
    Auth->>Redis: SET session:u_abc123 { lastLogin, ip, userAgent } EX 86400

    API-->>User: 200 OK
    Note left of API: { accessToken: "eyJhbG...",<br/>refreshToken: "rt_abc...",<br/>expiresIn: 900,<br/>user: { id, name, email, plan } }

    Note over User, Notif: Phase 4 — Authenticated Request

    User->>API: GET /api/v1/jobs (Authorization: Bearer eyJhbG...)
    API->>Auth: Extract JWT from Authorization header
    Auth->>Redis: GET jwt:blacklist:{jti} (check if revoked)
    Redis-->>Auth: null (not blacklisted)
    Auth->>Auth: Verify JWT signature (RS256 public key)
    Auth->>Auth: Check JWT expiry (exp > Date.now())
    Auth->>Auth: Hydrate req.user from JWT payload
    Auth-->>API: Authenticated (userId: u_abc123, role: user)
    API->>PG: SELECT * FROM jobs WHERE userId='u_abc123' ORDER BY createdAt DESC
    PG-->>API: Job list
    API-->>User: 200 OK { jobs: [...] }

    Note over User, Notif: Phase 5 — Token Refresh

    Note over User: JWT expired after 15 minutes
    User->>API: POST /api/v1/auth/refresh
    Note right of User: { refreshToken: "rt_abc..." }

    API->>Auth: Validate refresh token
    Auth->>PG: SELECT * FROM refresh_tokens WHERE token='rt_abc...' AND expiresAt > NOW()
    PG-->>Auth: Valid refresh token (userId: u_abc123)
    Auth->>Auth: Generate new JWT access token (15min)
    Auth->>Auth: Generate new refresh token (rotation)
    Auth->>PG: DELETE FROM refresh_tokens WHERE token='rt_abc...'
    Auth->>PG: INSERT INTO refresh_tokens (newToken, userId, expiresAt)

    API-->>User: 200 OK
    Note left of API: { accessToken: "eyJhbG...(new)",<br/>refreshToken: "rt_def...(new)",<br/>expiresIn: 900 }

    Note over User, Notif: Phase 6 — Logout

    User->>API: POST /api/v1/auth/logout
    Note right of User: { refreshToken: "rt_def..." }

    API->>Auth: Revoke tokens
    Auth->>PG: DELETE FROM refresh_tokens WHERE token='rt_def...'
    Auth->>Redis: SET jwt:blacklist:{jti} EX 900 (blacklist current JWT until expiry)
    Auth->>Redis: DEL session:u_abc123
    API-->>User: 200 OK { message: "Logged out successfully" }
```

---

## 8. Deployment Architecture

The full GCP deployment topology, showing all managed services, networking, and security boundaries.

```mermaid
graph TD
    subgraph Internet["Internet"]
        Users["Users<br/>(India-focused: 70% mobile)"]
        Bots["Search Engine Bots<br/>(Googlebot, Bingbot)"]
    end

    subgraph GCPProject["GCP Project: aniketdev-prod"]

        subgraph EdgeServices["Edge Services"]
            GCLB["Cloud Load Balancer<br/>(Global HTTPS LB)<br/>── SSL: managed cert ──<br/>── IP: 34.xxx.xxx.xxx ──"]
            GCDN["Cloud CDN<br/>── Cache Mode: CACHE_ALL_STATIC ──<br/>── TTL: 1h (default) ──<br/>── Edge Locations: Mumbai, Singapore ──"]
            CloudArmor["Cloud Armor<br/>── WAF Rules ──<br/>── DDoS Protection ──<br/>── Rate Limiting ──<br/>── Geo Blocking ──"]
        end

        subgraph ComputeServices["Cloud Run (asia-south1)"]
            CRApi["cloud-run/api-service<br/>── Image: gcr.io/aniketdev/api:v1.2.3 ──<br/>── CPU: 2, Mem: 1Gi ──<br/>── Min: 1, Max: 100 ──<br/>── Concurrency: 80 ──<br/>── VPC Connector: attached ──"]
            CRWorker["cloud-run/worker-service<br/>── Image: gcr.io/aniketdev/worker:v1.2.3 ──<br/>── CPU: 4, Mem: 4Gi ──<br/>── Min: 0, Max: 50 ──<br/>── Concurrency: 1 ──<br/>── VPC Connector: attached ──"]
            CRScheduler["cloud-run/scheduler-service<br/>── Image: gcr.io/aniketdev/scheduler:v1.2.3 ──<br/>── CPU: 1, Mem: 512Mi ──<br/>── Min: 0, Max: 5 ──<br/>── Concurrency: 10 ──<br/>── VPC Connector: attached ──"]
        end

        subgraph DataServices["Managed Data Services (asia-south1)"]
            CloudSQL["Cloud SQL (PostgreSQL 15)<br/>── Instance: db-aniketdev-prod ──<br/>── vCPUs: 4, RAM: 16GB ──<br/>── SSD: 100GB (auto-grow) ──<br/>── HA: Regional (auto-failover) ──<br/>── Backups: Daily + PITR (7 days) ──<br/>── Read Replica: 1 ──<br/>── Private IP only ──"]
            Memorystore["Memorystore (Redis 7.x)<br/>── Instance: redis-aniketdev-prod ──<br/>── Memory: 6GB ──<br/>── HA: Standard Tier ──<br/>── Private IP only ──<br/>── Auth: IAM ──"]
            GCSBuckets["Cloud Storage<br/>── aniketdev-uploads (regional, standard) ──<br/>── aniketdev-results (regional, standard) ──<br/>── aniketdev-assets (multi-regional, standard) ──<br/>── Lifecycle: delete uploads after 24h ──<br/>── Lifecycle: delete results after 7d ──<br/>── CORS: aniket.dev only ──"]
            BigQueryDS["BigQuery<br/>── Dataset: analytics ──<br/>── Tables: seo_metrics, usage_events,<br/>   page_views, tool_usage ──<br/>── Partition: by date ──<br/>── Clustering: by userId, toolId ──"]
        end

        subgraph MessagingServices["Messaging Services"]
            PubSubTopics["Cloud Pub/Sub<br/>── Topics: 8 ──<br/>── Subscriptions: 15 ──<br/>── DLQ Topics: 8 ──<br/>── Message Retention: 7-30 days ──<br/>── Ack Deadline: 600s (workers) ──"]
            CloudSched["Cloud Scheduler<br/>── Jobs: 12 ──<br/>── Timezone: Asia/Kolkata ──<br/>── Retry: 3 attempts ──"]
        end

        subgraph SecurityServices["Security & Secrets"]
            SecretMgr["Secret Manager<br/>── DB_PASSWORD ──<br/>── REDIS_AUTH ──<br/>── JWT_PRIVATE_KEY ──<br/>── JWT_PUBLIC_KEY ──<br/>── STRIPE_SECRET_KEY ──<br/>── SENDGRID_API_KEY ──<br/>── OPENAI_API_KEY ──<br/>── GOOGLE_VISION_KEY ──"]
            IAM["IAM & Service Accounts<br/>── sa-api@... (Cloud SQL, Redis, Storage, Pub/Sub) ──<br/>── sa-worker@... (Storage, Pub/Sub, Vision, AI) ──<br/>── sa-scheduler@... (Cloud SQL, Pub/Sub, Scheduler) ──"]
            VPCConnector["VPC Serverless Connector<br/>── Subnet: 10.8.0.0/28 ──<br/>── Throughput: 300 Mbps ──"]
        end

        subgraph ObservabilityServices["Observability"]
            CloudMon["Cloud Monitoring<br/>── Custom Dashboards ──<br/>── Uptime Checks (5 endpoints) ──<br/>── Alert Policies (15 rules) ──<br/>── Notification Channels (Slack, Email, PagerDuty) ──"]
            CloudLog["Cloud Logging<br/>── Structured JSON logs ──<br/>── Log Router → BigQuery ──<br/>── Retention: 30 days ──<br/>── Log-based Metrics ──"]
            CloudTrc["Cloud Trace<br/>── Distributed Tracing ──<br/>── Sampling: 10% ──<br/>── Latency Analysis ──"]
            ErrRep["Error Reporting<br/>── Auto-grouping ──<br/>── Slack Alerts ──"]
        end
    end

    %% Connections
    Users -->|"HTTPS"| GCLB
    Bots -->|"HTTPS"| GCLB
    GCLB --> CloudArmor
    CloudArmor --> GCDN
    GCDN -->|"Dynamic"| CRApi
    GCDN -->|"Static Assets"| GCSBuckets

    CRApi -->|"Private IP"| CloudSQL
    CRApi -->|"Private IP"| Memorystore
    CRApi -->|"HTTPS"| GCSBuckets
    CRApi -->|"gRPC"| PubSubTopics
    CRApi -->|"Streaming"| BigQueryDS

    PubSubTopics -->|"Push"| CRWorker
    CRWorker -->|"Private IP"| CloudSQL
    CRWorker -->|"Private IP"| Memorystore
    CRWorker -->|"HTTPS"| GCSBuckets
    CRWorker -->|"gRPC"| PubSubTopics

    CloudSched -->|"HTTP"| CRScheduler
    CRScheduler -->|"Private IP"| CloudSQL
    CRScheduler -->|"gRPC"| PubSubTopics

    CRApi -->|"Secrets"| SecretMgr
    CRWorker -->|"Secrets"| SecretMgr
    CRScheduler -->|"Secrets"| SecretMgr

    CRApi --> VPCConnector
    CRWorker --> VPCConnector
    CRScheduler --> VPCConnector

    CRApi -.->|"Metrics/Logs"| CloudMon
    CRWorker -.->|"Metrics/Logs"| CloudMon
    CRApi -.->|"Logs"| CloudLog
    CRWorker -.->|"Logs"| CloudLog
    CRApi -.->|"Traces"| CloudTrc
    CRWorker -.->|"Traces"| CloudTrc
    CRApi -.->|"Errors"| ErrRep
    CRWorker -.->|"Errors"| ErrRep
```

### Deployment Pipeline (CI/CD)

```
GitHub (main branch)
  │
  ├── Push / PR Merge
  │     │
  │     ▼
  │   GitHub Actions
  │     ├── Lint (ESLint + Prettier)
  │     ├── Type Check (tsc --noEmit)
  │     ├── Unit Tests (Vitest)
  │     ├── Integration Tests (Testcontainers)
  │     ├── Build Docker Images (3 services)
  │     ├── Push to Artifact Registry (gcr.io/aniketdev/*)
  │     ├── Deploy to Staging (Cloud Run: aniketdev-staging)
  │     ├── Run E2E Tests (Playwright against staging)
  │     └── Deploy to Production (Cloud Run: aniketdev-prod)
  │           ├── Canary: 10% traffic → new revision
  │           ├── Monitor error rate for 10 min
  │           ├── If OK: 100% traffic → new revision
  │           └── If FAIL: rollback to previous revision
  │
  └── Database Migrations
        ├── Drizzle Kit generate
        ├── Review migration SQL
        └── Apply via Cloud SQL Proxy
```

### Cost Estimation (Monthly — Indian Market)

| Service | Configuration | Estimated Cost (USD) |
|---|---|---|
| Cloud Run (API) | 1-100 instances, 2 vCPU | $80–$400 |
| Cloud Run (Worker) | 0-50 instances, 4 vCPU | $50–$600 |
| Cloud Run (Scheduler) | 0-5 instances, 1 vCPU | $5–$20 |
| Cloud SQL (PostgreSQL) | 4 vCPU, 16GB RAM, 100GB SSD, HA | $250 |
| Memorystore (Redis) | 6GB, Standard Tier | $180 |
| Cloud Storage | ~500GB (uploads + results) | $10–$25 |
| Cloud Pub/Sub | ~10M messages/month | $5–$15 |
| BigQuery | ~100GB storage, ~1TB queries | $10–$30 |
| Cloud CDN | ~2TB egress (India) | $20–$50 |
| Cloud Load Balancer | Global HTTPS LB | $20 |
| Secret Manager | 10 secrets, 100K accesses | $1 |
| Cloud Monitoring | Custom metrics + uptime checks | $10–$30 |
| **Total** | | **$641–$1,621** |

> [!TIP]
> **Cost Optimization Strategies:**
> - Use **committed use discounts** for Cloud SQL (3-year: 52% savings)
> - Set aggressive **Cloud Storage lifecycle rules** (delete uploads after 24h, results after 7 days)
> - Worker min instances = 0 (scale to zero during low traffic: 1 AM – 6 AM IST)
> - Use **Cloud CDN** to reduce compute load (cache tool landing pages, static assets)
> - BigQuery **partitioning + clustering** to minimize query costs

---

## Appendix A: Technology Stack Summary

| Layer | Technology | Version | Purpose |
|---|---|---|---|
| **Runtime** | Node.js | 20 LTS | Server-side JavaScript runtime |
| **Language** | TypeScript | 5.x | Type safety, developer experience |
| **API Framework** | Express.js | 4.x | HTTP server, middleware pipeline |
| **ORM** | Drizzle ORM | 0.30+ | Type-safe SQL, migrations |
| **Validation** | Zod | 3.x | Runtime schema validation |
| **Image Processing** | Sharp | 0.33+ | High-perf image resize/convert |
| **PDF Processing** | pdf-lib | 1.x | PDF manipulation (pure JS) |
| **PDF Compression** | Ghostscript | 10.x | PDF compression (CLI) |
| **OCR** | Tesseract.js / Google Vision | — | Text extraction from images |
| **Auth** | jsonwebtoken + bcrypt | — | JWT generation, password hashing |
| **Cache** | ioredis | 5.x | Redis client |
| **Messaging** | @google-cloud/pubsub | — | Pub/Sub client |
| **Storage** | @google-cloud/storage | — | GCS client |
| **AI** | OpenAI SDK / Gemini SDK | — | LLM inference |
| **Frontend** | Next.js | 14+ | SSR/SSG, React framework |
| **Testing** | Vitest + Playwright | — | Unit/Integration/E2E tests |
| **CI/CD** | GitHub Actions | — | Build, test, deploy pipeline |

---

## Appendix B: Non-Functional Requirements

| Requirement | Target | Measurement |
|---|---|---|
| **API Latency (p95)** | < 200ms | Cloud Monitoring custom metric |
| **Image Resize Time (p95)** | < 5s for images up to 10MB | Job duration metric |
| **PDF Pipeline Time (p95)** | < 30s for PDFs up to 50MB | Pipeline duration metric |
| **Availability** | 99.9% (8.7h downtime/year) | Uptime checks |
| **Error Rate** | < 0.1% of requests | Error Reporting |
| **Throughput** | 1,000 concurrent users | Load testing (k6) |
| **Cold Start (API)** | < 2s | Cloud Run startup latency |
| **Cold Start (Worker)** | < 5s | Cloud Run startup latency |
| **Data Durability** | 99.999999999% (11 nines) | Cloud Storage SLA |
| **RPO** | < 1 hour | Cloud SQL PITR |
| **RTO** | < 15 minutes | Cloud SQL HA failover |

---

> **Next Document**: [02-domain-modeling.md](./02-domain-modeling.md) — Detailed domain model with aggregates, entities, value objects, and domain events for each bounded context.
