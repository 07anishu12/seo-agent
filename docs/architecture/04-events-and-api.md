# Section 6: Event-Driven Architecture

> **Platform:** Aniket.dev — SEO & Document Processing SaaS  
> **Stack:** TypeScript / Node.js on GCP · Cloud Pub/Sub  
> **Author:** Principal Staff Architect  
> **Last Updated:** 2026-06-23

---

## 6.1 Overview

Aniket.dev uses a fully event-driven backbone built on **Google Cloud Pub/Sub**. Every
state transition in the system — from a document upload to a billing cycle — emits a
structured event that downstream consumers can react to independently. This
architecture gives us:

| Benefit | How |
|---|---|
| **Loose coupling** | Producers never know about consumers; topics are the only contract. |
| **Horizontal scale** | Each subscription can scale its consumer pool independently. |
| **Auditability** | Every event is persisted and replayable from the Dead-Letter Queue (DLQ). |
| **Resilience** | Exponential-backoff retries + DLQ ensure zero data loss. |

---

## 6.2 Pub/Sub Topics

| # | Topic Name | Description | Message Retention |
|---|---|---|---|
| 1 | `document-processing-events` | All document lifecycle events (upload, processing, OCR, conversion) | 7 days |
| 2 | `seo-analytics-events` | SEO audits, keyword rankings, analytics ingestion, reports | 7 days |
| 3 | `ai-recommendation-events` | AI analysis, recommendation lifecycle, content generation | 7 days |
| 4 | `user-events` | Registration, authentication, API key management, roles | 31 days |
| 5 | `pipeline-events` | Pipeline orchestration, step completion, scheduled jobs | 7 days |
| 6 | `notification-events` | Notification queueing, delivery, and read receipts | 3 days |
| 7 | `billing-events` | Usage metering, quota enforcement, subscription lifecycle | 31 days |

Each topic has a corresponding **Dead-Letter Topic** named `{topic-name}-dlq` (e.g.,
`document-processing-events-dlq`).

---

## 6.3 Event Envelope (Canonical Schema)

Every event published to any topic MUST conform to this envelope:

```typescript
// file: packages/shared/events/envelope.ts

interface EventEnvelope<T = unknown> {
  /** Globally unique event identifier (UUID v4). */
  id: string;

  /**
   * Dot-separated event type.
   * Convention: <aggregate>.<action>.<status>
   * Example: 'document.processing.completed'
   */
  type: string;

  /** Schema version of this event type (e.g., 'v1'). */
  version: string;

  /** Originating service identifier (e.g., 'worker-service'). */
  source: string;

  /** ISO 8601 UTC timestamp of when the event was created. */
  timestamp: string;

  /**
   * UUID that traces back to the original user request.
   * All events in the same user-initiated flow share a correlationId.
   */
  correlationId: string;

  /**
   * UUID of the event that directly caused this event.
   * For root events (user-initiated), causationId === id.
   */
  causationId: string;

  /** Event-specific payload — defined per event type. */
  data: T;

  /** Cross-cutting metadata attached to every event. */
  metadata: EventMetadata;
}

interface EventMetadata {
  /** Authenticated user who initiated the flow (optional for system events). */
  userId?: string;
  /** Tenant/organization scope (multi-tenancy). */
  tenantId?: string;
  /** OpenTelemetry trace ID for distributed tracing. */
  traceId?: string;
  /** Environment tag (production, staging, development). */
  environment?: string;
}
```

### Publishing Contract

```typescript
// Publish helper — ensures envelope compliance at compile time.
async function publishEvent<T>(
  topic: string,
  type: string,
  data: T,
  opts: {
    correlationId: string;
    causationId: string;
    metadata: EventMetadata;
    orderingKey?: string;
  }
): Promise<string> {
  const envelope: EventEnvelope<T> = {
    id: uuidV4(),
    type,
    version: 'v1',
    source: process.env.SERVICE_NAME!,
    timestamp: new Date().toISOString(),
    correlationId: opts.correlationId,
    causationId: opts.causationId,
    data,
    metadata: opts.metadata,
  };
  const messageId = await pubSubClient
    .topic(topic, { enableMessageOrdering: !!opts.orderingKey })
    .publishMessage({
      json: envelope,
      orderingKey: opts.orderingKey,
    });
  return messageId;
}
```

---

## 6.4 Document Processing Events

### Event 1 — `document.upload.started` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `api-gateway` |
| **Consumer(s)** | `worker-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.documentId` + `type` within 5 min window |
| **Ordering** | Key: `data.documentId` |

```typescript
interface DocumentUploadStartedPayload {
  documentId: string;
  userId: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  uploadUrl: string;          // GCS resumable upload URI
  checksumSHA256?: string;
}
```

---

### Event 2 — `document.upload.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `api-gateway` |
| **Consumer(s)** | `worker-service`, `billing-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.documentId` + `type` within 5 min window |
| **Ordering** | Key: `data.documentId` |

```typescript
interface DocumentUploadCompletedPayload {
  documentId: string;
  userId: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  gcsPath: string;            // gs://bucket/path
  checksumSHA256: string;
  uploadDurationMs: number;
}
```

---

### Event 3 — `document.upload.failed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `api-gateway` |
| **Consumer(s)** | `notification-service`, `monitoring-service` |
| **Retry Policy** | Max 3 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.documentId` + `type` within 5 min window |
| **Ordering** | Key: `data.documentId` |

```typescript
interface DocumentUploadFailedPayload {
  documentId: string;
  userId: string;
  fileName: string;
  errorCode: 'FILE_TOO_LARGE' | 'UNSUPPORTED_FORMAT' | 'CHECKSUM_MISMATCH' | 'STORAGE_ERROR' | 'TIMEOUT';
  errorMessage: string;
  attemptNumber: number;
}
```

---

### Event 4 — `document.processing.started` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` |
| **Consumer(s)** | `api-gateway` (WebSocket push), `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.documentId` + `data.jobId` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface DocumentProcessingStartedPayload {
  documentId: string;
  jobId: string;
  userId: string;
  toolSlug: string;
  pipelineSteps: string[];     // e.g., ['validate', 'parse', 'transform', 'store']
  estimatedDurationMs: number;
  priority: 'high' | 'normal' | 'low';
}
```

---

### Event 5 — `document.processing.progress` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` |
| **Consumer(s)** | `api-gateway` (WebSocket push) |
| **Retry Policy** | Max 3 retries · 500 ms initial delay · 1.5× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `data.stepIndex` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface DocumentProcessingProgressPayload {
  documentId: string;
  jobId: string;
  userId: string;
  currentStep: string;
  stepIndex: number;
  totalSteps: number;
  percentComplete: number;       // 0–100
  message: string;               // Human-readable status
}
```

---

### Event 6 — `document.processing.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` |
| **Consumer(s)** | `api-gateway`, `billing-service`, `notification-service`, `seo-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `type` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface DocumentProcessingCompletedPayload {
  documentId: string;
  jobId: string;
  userId: string;
  toolSlug: string;
  outputGcsPath: string;
  outputFormat: string;
  outputSizeBytes: number;
  processingDurationMs: number;
  stepsCompleted: number;
  metadata: Record<string, unknown>;
}
```

---

### Event 7 — `document.processing.failed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` |
| **Consumer(s)** | `notification-service`, `monitoring-service`, `api-gateway` |
| **Retry Policy** | Max 3 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `type` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface DocumentProcessingFailedPayload {
  documentId: string;
  jobId: string;
  userId: string;
  toolSlug: string;
  failedStep: string;
  errorCode: string;
  errorMessage: string;
  stackTrace?: string;
  isRetryable: boolean;
  attemptNumber: number;
  maxAttempts: number;
}
```

---

### Event 8 — `image.resize.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` (image-pipeline) |
| **Consumer(s)** | `api-gateway`, `cdn-invalidation-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.documentId` + `data.variant` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface ImageResizeCompletedPayload {
  documentId: string;
  jobId: string;
  userId: string;
  originalGcsPath: string;
  resizedGcsPath: string;
  variant: string;              // e.g., 'thumbnail', 'medium', 'large', 'webp'
  width: number;
  height: number;
  format: 'webp' | 'avif' | 'jpeg' | 'png';
  fileSizeBytes: number;
  compressionRatio: number;
}
```

---

### Event 9 — `pdf.processing.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` (pdf-pipeline) |
| **Consumer(s)** | `api-gateway`, `seo-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `type` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface PdfProcessingCompletedPayload {
  documentId: string;
  jobId: string;
  userId: string;
  pageCount: number;
  extractedTextLength: number;
  hasImages: boolean;
  hasTables: boolean;
  outputGcsPath: string;
  thumbnailGcsPath: string;
  processingDurationMs: number;
}
```

---

### Event 10 — `ocr.extraction.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` (ocr-pipeline) |
| **Consumer(s)** | `seo-service`, `ai-service`, `api-gateway` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `type` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface OcrExtractionCompletedPayload {
  documentId: string;
  jobId: string;
  userId: string;
  language: string;              // ISO 639-1 code
  confidence: number;            // 0.0–1.0
  extractedTextGcsPath: string;
  wordCount: number;
  pageCount: number;
  ocrEngine: 'google-vision' | 'tesseract';
  processingDurationMs: number;
}
```

---

### Event 11 — `format.conversion.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` (conversion-pipeline) |
| **Consumer(s)** | `api-gateway`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `data.targetFormat` |
| **Ordering** | Key: `data.documentId` |

```typescript
interface FormatConversionCompletedPayload {
  documentId: string;
  jobId: string;
  userId: string;
  sourceFormat: string;
  targetFormat: string;
  inputGcsPath: string;
  outputGcsPath: string;
  inputSizeBytes: number;
  outputSizeBytes: number;
  processingDurationMs: number;
}
```

---

### Event 12 — `batch.processing.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `document-processing-events` |
| **Producer** | `worker-service` |
| **Consumer(s)** | `api-gateway`, `billing-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `document-processing-events-dlq` |
| **Idempotency** | Deduplicate on `data.batchId` + `type` |
| **Ordering** | Key: `data.batchId` |

```typescript
interface BatchProcessingCompletedPayload {
  batchId: string;
  userId: string;
  totalDocuments: number;
  successCount: number;
  failureCount: number;
  skippedCount: number;
  results: Array<{
    documentId: string;
    status: 'success' | 'failed' | 'skipped';
    outputGcsPath?: string;
    errorCode?: string;
  }>;
  totalProcessingDurationMs: number;
}
```

---

## 6.5 SEO & Analytics Events

### Event 13 — `seo.audit.started` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `seo-service` |
| **Consumer(s)** | `api-gateway`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.auditId` + `type` |
| **Ordering** | Key: `data.auditId` |

```typescript
interface SeoAuditStartedPayload {
  auditId: string;
  userId: string;
  targetUrl: string;
  auditType: 'full' | 'quick' | 'technical' | 'content';
  options: {
    checkMobile: boolean;
    checkPerformance: boolean;
    checkAccessibility: boolean;
    maxPages: number;
  };
}
```

---

### Event 14 — `seo.audit.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `seo-service` |
| **Consumer(s)** | `api-gateway`, `ai-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.auditId` + `type` |
| **Ordering** | Key: `data.auditId` |

```typescript
interface SeoAuditCompletedPayload {
  auditId: string;
  userId: string;
  targetUrl: string;
  overallScore: number;           // 0–100
  categoryScores: {
    technical: number;
    content: number;
    performance: number;
    accessibility: number;
    mobile: number;
  };
  issuesFound: number;
  criticalIssues: number;
  warnings: number;
  reportGcsPath: string;
  auditDurationMs: number;
}
```

---

### Event 15 — `keyword.ranking.updated` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `seo-service` |
| **Consumer(s)** | `api-gateway`, `notification-service`, `ai-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.keyword` + `data.url` + `data.checkedAt` |
| **Ordering** | Key: `data.userId` |

```typescript
interface KeywordRankingUpdatedPayload {
  userId: string;
  keyword: string;
  url: string;
  previousPosition: number | null;
  currentPosition: number;
  positionChange: number;
  searchEngine: 'google' | 'bing';
  country: string;              // ISO 3166-1 alpha-2
  device: 'desktop' | 'mobile';
  searchVolume: number;
  checkedAt: string;            // ISO 8601
}
```

---

### Event 16 — `keyword.gap.found` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `seo-service` |
| **Consumer(s)** | `ai-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.gapId` |
| **Ordering** | None |

```typescript
interface KeywordGapFoundPayload {
  gapId: string;
  userId: string;
  competitorUrl: string;
  keyword: string;
  competitorPosition: number;
  userPosition: number | null;   // null = not ranking
  searchVolume: number;
  difficulty: number;            // 0–100
  estimatedTraffic: number;
  opportunity: 'high' | 'medium' | 'low';
}
```

---

### Event 17 — `page.analytics.ingested` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `analytics-ingestion-worker` |
| **Consumer(s)** | `seo-service`, `ai-service`, `reporting-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.url` + `data.date` |
| **Ordering** | Key: `data.userId` |

```typescript
interface PageAnalyticsIngestedPayload {
  userId: string;
  url: string;
  date: string;                 // YYYY-MM-DD
  impressions: number;
  clicks: number;
  ctr: number;                  // 0.0–1.0
  avgPosition: number;
  bounceRate: number;
  avgSessionDuration: number;   // seconds
  pageViews: number;
  source: 'search-console' | 'analytics' | 'manual';
}
```

---

### Event 18 — `ctr.improved` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `seo-service` |
| **Consumer(s)** | `notification-service`, `reporting-service` |
| **Retry Policy** | Max 3 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.url` + `data.period` |
| **Ordering** | None |

```typescript
interface CtrImprovedPayload {
  userId: string;
  url: string;
  keyword: string;
  previousCtr: number;
  currentCtr: number;
  improvementPercent: number;
  period: string;               // e.g., '2026-W25'
  recommendationId?: string;    // If linked to an AI recommendation
}
```

---

### Event 19 — `search.console.synced` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `analytics-ingestion-worker` |
| **Consumer(s)** | `seo-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 5 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.syncId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface SearchConsoleSyncedPayload {
  syncId: string;
  userId: string;
  siteUrl: string;
  dateRange: { start: string; end: string };
  rowsIngested: number;
  newKeywordsFound: number;
  syncDurationMs: number;
  nextSyncScheduledAt: string;  // ISO 8601
}
```

---

### Event 20 — `seo.report.generated` (v1)

| Field | Value |
|---|---|
| **Topic** | `seo-analytics-events` |
| **Producer** | `reporting-service` |
| **Consumer(s)** | `notification-service`, `api-gateway` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `seo-analytics-events-dlq` |
| **Idempotency** | Deduplicate on `data.reportId` |
| **Ordering** | None |

```typescript
interface SeoReportGeneratedPayload {
  reportId: string;
  userId: string;
  reportType: 'weekly' | 'monthly' | 'custom' | 'audit';
  dateRange: { start: string; end: string };
  format: 'pdf' | 'html' | 'json';
  reportGcsPath: string;
  fileSizeBytes: number;
  highlights: {
    keywordsImproved: number;
    keywordsDeclined: number;
    trafficChange: number;
    topOpportunity: string;
  };
}
```

---

## 6.6 AI Recommendation Events

### Event 21 — `ai.analysis.started` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `ai-service` |
| **Consumer(s)** | `api-gateway`, `notification-service` |
| **Retry Policy** | Max 3 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.analysisId` + `type` |
| **Ordering** | Key: `data.analysisId` |

```typescript
interface AiAnalysisStartedPayload {
  analysisId: string;
  userId: string;
  analysisType: 'seo-content' | 'keyword-strategy' | 'competitor' | 'technical-seo';
  inputData: {
    urls?: string[];
    keywords?: string[];
    documentIds?: string[];
  };
  modelId: string;
  estimatedTokens: number;
}
```

---

### Event 22 — `ai.analysis.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `ai-service` |
| **Consumer(s)** | `api-gateway`, `notification-service`, `billing-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.analysisId` + `type` |
| **Ordering** | Key: `data.analysisId` |

```typescript
interface AiAnalysisCompletedPayload {
  analysisId: string;
  userId: string;
  analysisType: string;
  tokensUsed: { input: number; output: number };
  modelId: string;
  resultSummary: string;
  recommendationsCount: number;
  processingDurationMs: number;
  costEstimate: number;          // USD
}
```

---

### Event 23 — `ai.analysis.failed` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `ai-service` |
| **Consumer(s)** | `notification-service`, `monitoring-service` |
| **Retry Policy** | Max 3 retries · 5 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.analysisId` + `type` |
| **Ordering** | Key: `data.analysisId` |

```typescript
interface AiAnalysisFailedPayload {
  analysisId: string;
  userId: string;
  errorCode: 'MODEL_UNAVAILABLE' | 'TOKEN_LIMIT_EXCEEDED' | 'CONTENT_FILTERED' | 'TIMEOUT' | 'INTERNAL_ERROR';
  errorMessage: string;
  modelId: string;
  isRetryable: boolean;
  tokensConsumed: number;
}
```

---

### Event 24 — `recommendation.generated` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `ai-service` |
| **Consumer(s)** | `api-gateway`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.recommendationId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface RecommendationGeneratedPayload {
  recommendationId: string;
  analysisId: string;
  userId: string;
  category: 'title-tag' | 'meta-description' | 'heading' | 'content' | 'internal-link' | 'schema-markup' | 'image-alt';
  targetUrl: string;
  currentValue: string;
  suggestedValue: string;
  impactScore: number;           // 0–100
  confidence: number;            // 0.0–1.0
  reasoning: string;
}
```

---

### Event 25 — `recommendation.approved` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `api-gateway` |
| **Consumer(s)** | `ai-service`, `seo-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.recommendationId` + `type` |
| **Ordering** | Key: `data.recommendationId` |

```typescript
interface RecommendationApprovedPayload {
  recommendationId: string;
  userId: string;
  approvedBy: string;
  approvedAt: string;            // ISO 8601
  autoApply: boolean;            // If true, system will auto-apply the change
  modifiedValue?: string;        // If user edited the suggestion before approving
}
```

---

### Event 26 — `recommendation.rejected` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `api-gateway` |
| **Consumer(s)** | `ai-service` (feedback loop) |
| **Retry Policy** | Max 3 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.recommendationId` + `type` |
| **Ordering** | Key: `data.recommendationId` |

```typescript
interface RecommendationRejectedPayload {
  recommendationId: string;
  userId: string;
  rejectedBy: string;
  rejectedAt: string;
  reason?: 'not-relevant' | 'already-implemented' | 'disagree' | 'other';
  feedback?: string;
}
```

---

### Event 27 — `content.generated` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `ai-service` |
| **Consumer(s)** | `api-gateway`, `billing-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.contentId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface ContentGeneratedPayload {
  contentId: string;
  userId: string;
  contentType: 'blog-post' | 'meta-description' | 'title-tag' | 'product-description' | 'faq';
  targetKeyword: string;
  wordCount: number;
  tokensUsed: { input: number; output: number };
  contentGcsPath: string;
  modelId: string;
  seoScore: number;              // 0–100 (AI self-assessment)
}
```

---

### Event 28 — `content.published` (v1)

| Field | Value |
|---|---|
| **Topic** | `ai-recommendation-events` |
| **Producer** | `cms-service` |
| **Consumer(s)** | `seo-service`, `notification-service`, `cdn-invalidation-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `ai-recommendation-events-dlq` |
| **Idempotency** | Deduplicate on `data.contentId` + `data.publishedAt` |
| **Ordering** | None |

```typescript
interface ContentPublishedPayload {
  contentId: string;
  userId: string;
  publishedUrl: string;
  slug: string;
  publishedAt: string;
  contentType: string;
  wordCount: number;
}
```

---

## 6.7 User Events

### Event 29 — `user.registered` (v1)

| Field | Value |
|---|---|
| **Topic** | `user-events` |
| **Producer** | `auth-service` |
| **Consumer(s)** | `notification-service`, `billing-service`, `analytics-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `user-events-dlq` |
| **Idempotency** | Deduplicate on `data.userId` + `type` |
| **Ordering** | Key: `data.userId` |

```typescript
interface UserRegisteredPayload {
  userId: string;
  email: string;
  displayName: string;
  registrationSource: 'organic' | 'referral' | 'google-oauth' | 'github-oauth';
  referralCode?: string;
  ipAddress: string;
  userAgent: string;
}
```

---

### Event 30 — `user.verified` (v1)

| Field | Value |
|---|---|
| **Topic** | `user-events` |
| **Producer** | `auth-service` |
| **Consumer(s)** | `notification-service`, `billing-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `user-events-dlq` |
| **Idempotency** | Deduplicate on `data.userId` + `type` |
| **Ordering** | Key: `data.userId` |

```typescript
interface UserVerifiedPayload {
  userId: string;
  email: string;
  verifiedAt: string;
  verificationMethod: 'email-link' | 'otp';
}
```

---

### Event 31 — `user.logged_in` (v1)

| Field | Value |
|---|---|
| **Topic** | `user-events` |
| **Producer** | `auth-service` |
| **Consumer(s)** | `analytics-service`, `security-service` |
| **Retry Policy** | Max 3 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `user-events-dlq` |
| **Idempotency** | Deduplicate on `data.sessionId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface UserLoggedInPayload {
  userId: string;
  sessionId: string;
  loginMethod: 'password' | 'google-oauth' | 'github-oauth' | 'api-key';
  ipAddress: string;
  userAgent: string;
  mfaUsed: boolean;
}
```

---

### Event 32 — `user.logged_out` (v1)

| Field | Value |
|---|---|
| **Topic** | `user-events` |
| **Producer** | `auth-service` |
| **Consumer(s)** | `analytics-service` |
| **Retry Policy** | Max 3 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `user-events-dlq` |
| **Idempotency** | Deduplicate on `data.sessionId` + `type` |
| **Ordering** | Key: `data.userId` |

```typescript
interface UserLoggedOutPayload {
  userId: string;
  sessionId: string;
  logoutType: 'voluntary' | 'token-expired' | 'forced';
}
```

---

### Event 33 — `api_key.created` (v1)

| Field | Value |
|---|---|
| **Topic** | `user-events` |
| **Producer** | `auth-service` |
| **Consumer(s)** | `security-service`, `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `user-events-dlq` |
| **Idempotency** | Deduplicate on `data.apiKeyId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface ApiKeyCreatedPayload {
  apiKeyId: string;
  userId: string;
  keyName: string;
  permissions: string[];
  expiresAt: string | null;
  rateLimitOverride?: number;
}
```

---

### Event 34 — `api_key.revoked` (v1)

| Field | Value |
|---|---|
| **Topic** | `user-events` |
| **Producer** | `auth-service` |
| **Consumer(s)** | `security-service`, `api-gateway` (cache invalidation) |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `user-events-dlq` |
| **Idempotency** | Deduplicate on `data.apiKeyId` + `type` |
| **Ordering** | Key: `data.userId` |

```typescript
interface ApiKeyRevokedPayload {
  apiKeyId: string;
  userId: string;
  revokedBy: string;
  reason: 'user-initiated' | 'admin-initiated' | 'security-incident' | 'expired';
}
```

---

### Event 35 — `role.assigned` (v1)

| Field | Value |
|---|---|
| **Topic** | `user-events` |
| **Producer** | `auth-service` |
| **Consumer(s)** | `api-gateway` (permission cache), `notification-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `user-events-dlq` |
| **Idempotency** | Deduplicate on `data.userId` + `data.role` + `data.assignedAt` |
| **Ordering** | Key: `data.userId` |

```typescript
interface RoleAssignedPayload {
  userId: string;
  previousRole: string | null;
  role: 'free' | 'pro' | 'enterprise' | 'admin' | 'super-admin';
  assignedBy: string;
  assignedAt: string;
  reason?: string;
}
```

---

## 6.8 Pipeline Events

### Event 36 — `pipeline.started` (v1)

| Field | Value |
|---|---|
| **Topic** | `pipeline-events` |
| **Producer** | `orchestrator-service` |
| **Consumer(s)** | `monitoring-service`, `api-gateway` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `pipeline-events-dlq` |
| **Idempotency** | Deduplicate on `data.pipelineRunId` + `type` |
| **Ordering** | Key: `data.pipelineRunId` |

```typescript
interface PipelineStartedPayload {
  pipelineRunId: string;
  pipelineId: string;
  userId: string;
  pipelineName: string;
  steps: Array<{ stepId: string; name: string; order: number }>;
  triggerType: 'manual' | 'scheduled' | 'event-driven';
  inputParams: Record<string, unknown>;
}
```

---

### Event 37 — `pipeline.step_completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `pipeline-events` |
| **Producer** | `orchestrator-service` |
| **Consumer(s)** | `monitoring-service`, `api-gateway` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `pipeline-events-dlq` |
| **Idempotency** | Deduplicate on `data.pipelineRunId` + `data.stepId` |
| **Ordering** | Key: `data.pipelineRunId` |

```typescript
interface PipelineStepCompletedPayload {
  pipelineRunId: string;
  pipelineId: string;
  stepId: string;
  stepName: string;
  stepOrder: number;
  totalSteps: number;
  durationMs: number;
  output: Record<string, unknown>;
}
```

---

### Event 38 — `pipeline.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `pipeline-events` |
| **Producer** | `orchestrator-service` |
| **Consumer(s)** | `notification-service`, `billing-service`, `api-gateway` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `pipeline-events-dlq` |
| **Idempotency** | Deduplicate on `data.pipelineRunId` + `type` |
| **Ordering** | Key: `data.pipelineRunId` |

```typescript
interface PipelineCompletedPayload {
  pipelineRunId: string;
  pipelineId: string;
  userId: string;
  pipelineName: string;
  stepsCompleted: number;
  totalDurationMs: number;
  outputSummary: Record<string, unknown>;
}
```

---

### Event 39 — `pipeline.failed` (v1)

| Field | Value |
|---|---|
| **Topic** | `pipeline-events` |
| **Producer** | `orchestrator-service` |
| **Consumer(s)** | `notification-service`, `monitoring-service` |
| **Retry Policy** | Max 3 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `pipeline-events-dlq` |
| **Idempotency** | Deduplicate on `data.pipelineRunId` + `type` |
| **Ordering** | Key: `data.pipelineRunId` |

```typescript
interface PipelineFailedPayload {
  pipelineRunId: string;
  pipelineId: string;
  userId: string;
  failedStepId: string;
  failedStepName: string;
  errorCode: string;
  errorMessage: string;
  completedSteps: number;
  totalSteps: number;
  isRetryable: boolean;
}
```

---

### Event 40 — `scheduled_job.triggered` (v1)

| Field | Value |
|---|---|
| **Topic** | `pipeline-events` |
| **Producer** | `scheduler-service` (Cloud Scheduler) |
| **Consumer(s)** | `orchestrator-service`, `monitoring-service` |
| **Retry Policy** | Max 5 retries · 5 s initial delay · 2× backoff |
| **DLQ Topic** | `pipeline-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `data.scheduledAt` |
| **Ordering** | None |

```typescript
interface ScheduledJobTriggeredPayload {
  jobId: string;
  jobName: string;
  cronExpression: string;
  scheduledAt: string;
  targetPipelineId: string;
  params: Record<string, unknown>;
}
```

---

### Event 41 — `scheduled_job.completed` (v1)

| Field | Value |
|---|---|
| **Topic** | `pipeline-events` |
| **Producer** | `orchestrator-service` |
| **Consumer(s)** | `monitoring-service` |
| **Retry Policy** | Max 3 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `pipeline-events-dlq` |
| **Idempotency** | Deduplicate on `data.jobId` + `data.completedAt` |
| **Ordering** | None |

```typescript
interface ScheduledJobCompletedPayload {
  jobId: string;
  jobName: string;
  pipelineRunId: string;
  status: 'success' | 'partial' | 'failed';
  durationMs: number;
  completedAt: string;
  nextRunAt: string;
}
```

---

## 6.9 Notification Events

### Event 42 — `notification.queued` (v1)

| Field | Value |
|---|---|
| **Topic** | `notification-events` |
| **Producer** | `notification-service` |
| **Consumer(s)** | `email-worker`, `push-worker`, `in-app-worker` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `notification-events-dlq` |
| **Idempotency** | Deduplicate on `data.notificationId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface NotificationQueuedPayload {
  notificationId: string;
  userId: string;
  channel: 'email' | 'push' | 'in-app' | 'sms';
  templateId: string;
  templateVars: Record<string, string>;
  priority: 'high' | 'normal' | 'low';
  scheduledAt?: string;
}
```

---

### Event 43 — `notification.sent` (v1)

| Field | Value |
|---|---|
| **Topic** | `notification-events` |
| **Producer** | `email-worker` / `push-worker` |
| **Consumer(s)** | `analytics-service` |
| **Retry Policy** | Max 3 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `notification-events-dlq` |
| **Idempotency** | Deduplicate on `data.notificationId` + `data.channel` |
| **Ordering** | None |

```typescript
interface NotificationSentPayload {
  notificationId: string;
  userId: string;
  channel: string;
  provider: 'sendgrid' | 'firebase-fcm' | 'twilio';
  providerMessageId: string;
  sentAt: string;
}
```

---

### Event 44 — `notification.failed` (v1)

| Field | Value |
|---|---|
| **Topic** | `notification-events` |
| **Producer** | `email-worker` / `push-worker` |
| **Consumer(s)** | `monitoring-service`, `notification-service` (for retry scheduling) |
| **Retry Policy** | Max 3 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `notification-events-dlq` |
| **Idempotency** | Deduplicate on `data.notificationId` + `data.attemptNumber` |
| **Ordering** | None |

```typescript
interface NotificationFailedPayload {
  notificationId: string;
  userId: string;
  channel: string;
  errorCode: string;
  errorMessage: string;
  attemptNumber: number;
  isRetryable: boolean;
}
```

---

### Event 45 — `notification.read` (v1)

| Field | Value |
|---|---|
| **Topic** | `notification-events` |
| **Producer** | `api-gateway` |
| **Consumer(s)** | `analytics-service` |
| **Retry Policy** | Max 3 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `notification-events-dlq` |
| **Idempotency** | Deduplicate on `data.notificationId` + `type` |
| **Ordering** | None |

```typescript
interface NotificationReadPayload {
  notificationId: string;
  userId: string;
  readAt: string;
}
```

---

## 6.10 Billing Events

### Event 46 — `usage.recorded` (v1)

| Field | Value |
|---|---|
| **Topic** | `billing-events` |
| **Producer** | `billing-service` |
| **Consumer(s)** | `quota-service`, `analytics-service` |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `billing-events-dlq` |
| **Idempotency** | Deduplicate on `data.usageRecordId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface UsageRecordedPayload {
  usageRecordId: string;
  userId: string;
  subscriptionId: string;
  resource: 'document-processing' | 'ai-tokens' | 'seo-audit' | 'api-call' | 'storage-mb';
  quantity: number;
  unit: string;
  periodStart: string;
  periodEnd: string;
  currentUsage: number;
  limit: number;
}
```

---

### Event 47 — `quota.exceeded` (v1)

| Field | Value |
|---|---|
| **Topic** | `billing-events` |
| **Producer** | `quota-service` |
| **Consumer(s)** | `notification-service`, `api-gateway` (rate-limiter update) |
| **Retry Policy** | Max 5 retries · 1 s initial delay · 2× backoff |
| **DLQ Topic** | `billing-events-dlq` |
| **Idempotency** | Deduplicate on `data.userId` + `data.resource` + `data.periodEnd` |
| **Ordering** | Key: `data.userId` |

```typescript
interface QuotaExceededPayload {
  userId: string;
  subscriptionId: string;
  resource: string;
  currentUsage: number;
  limit: number;
  overage: number;
  action: 'block' | 'throttle' | 'charge-overage';
  upgradeUrl: string;
}
```

---

### Event 48 — `subscription.created` (v1)

| Field | Value |
|---|---|
| **Topic** | `billing-events` |
| **Producer** | `billing-service` |
| **Consumer(s)** | `auth-service` (role update), `notification-service`, `analytics-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `billing-events-dlq` |
| **Idempotency** | Deduplicate on `data.subscriptionId` |
| **Ordering** | Key: `data.userId` |

```typescript
interface SubscriptionCreatedPayload {
  subscriptionId: string;
  userId: string;
  plan: 'free' | 'starter' | 'pro' | 'enterprise';
  billingCycle: 'monthly' | 'annual';
  priceAmountCents: number;
  currency: string;
  stripeSubscriptionId: string;
  trialEndsAt?: string;
  startsAt: string;
}
```

---

### Event 49 — `subscription.renewed` (v1)

| Field | Value |
|---|---|
| **Topic** | `billing-events` |
| **Producer** | `billing-service` |
| **Consumer(s)** | `quota-service` (reset quotas), `notification-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `billing-events-dlq` |
| **Idempotency** | Deduplicate on `data.subscriptionId` + `data.renewedAt` |
| **Ordering** | Key: `data.userId` |

```typescript
interface SubscriptionRenewedPayload {
  subscriptionId: string;
  userId: string;
  plan: string;
  billingCycle: string;
  renewedAt: string;
  nextRenewalAt: string;
  invoiceId: string;
  amountChargedCents: number;
}
```

---

### Event 50 — `subscription.cancelled` (v1)

| Field | Value |
|---|---|
| **Topic** | `billing-events` |
| **Producer** | `billing-service` |
| **Consumer(s)** | `auth-service` (role downgrade), `notification-service`, `analytics-service` |
| **Retry Policy** | Max 5 retries · 2 s initial delay · 2× backoff |
| **DLQ Topic** | `billing-events-dlq` |
| **Idempotency** | Deduplicate on `data.subscriptionId` + `type` |
| **Ordering** | Key: `data.userId` |

```typescript
interface SubscriptionCancelledPayload {
  subscriptionId: string;
  userId: string;
  plan: string;
  cancelledAt: string;
  effectiveEndDate: string;      // Access continues until this date
  reason?: 'user-initiated' | 'payment-failed' | 'admin-initiated';
  feedback?: string;
}
```

---

## 6.11 Event Flow Diagram

```mermaid
graph TB
    subgraph Producers
        API["API Gateway"]
        WRK["Worker Service"]
        SEO["SEO Service"]
        AI["AI Service"]
        AUTH["Auth Service"]
        ORCH["Orchestrator"]
        SCHED["Scheduler"]
        BILL["Billing Service"]
        CMS["CMS Service"]
        NOTIF_SVC["Notification Service"]
    end

    subgraph "Pub/Sub Topics"
        DOC_T["document-processing-events"]
        SEO_T["seo-analytics-events"]
        AI_T["ai-recommendation-events"]
        USR_T["user-events"]
        PIPE_T["pipeline-events"]
        NOTIF_T["notification-events"]
        BILL_T["billing-events"]
    end

    subgraph Consumers
        WRK_C["Worker Service"]
        SEO_C["SEO Service"]
        AI_C["AI Service"]
        AUTH_C["Auth Service"]
        BILL_C["Billing Service"]
        NOTIF_C["Notification Service"]
        MON["Monitoring Service"]
        ANAL["Analytics Service"]
        CDN["CDN Invalidation"]
        EMAIL["Email Worker"]
        PUSH["Push Worker"]
        QUOTA["Quota Service"]
        API_C["API Gateway (WebSocket)"]
    end

    subgraph "Dead Letter Queues"
        DLQ["*-dlq topics"]
    end

    API -->|upload events| DOC_T
    API -->|approval/rejection| AI_T
    API -->|notification read| NOTIF_T
    WRK -->|processing events| DOC_T
    SEO -->|audit & keyword events| SEO_T
    AI -->|analysis & recommendations| AI_T
    AUTH -->|user lifecycle| USR_T
    ORCH -->|pipeline lifecycle| PIPE_T
    SCHED -->|scheduled triggers| PIPE_T
    BILL -->|subscription & usage| BILL_T
    CMS -->|content published| AI_T
    NOTIF_SVC -->|notification queued| NOTIF_T

    DOC_T --> WRK_C
    DOC_T --> BILL_C
    DOC_T --> NOTIF_C
    DOC_T --> SEO_C
    DOC_T --> API_C
    DOC_T --> CDN

    SEO_T --> AI_C
    SEO_T --> NOTIF_C
    SEO_T --> API_C
    SEO_T --> ANAL

    AI_T --> API_C
    AI_T --> NOTIF_C
    AI_T --> BILL_C
    AI_T --> SEO_C
    AI_T --> CDN

    USR_T --> NOTIF_C
    USR_T --> BILL_C
    USR_T --> ANAL
    USR_T --> API_C

    PIPE_T --> MON
    PIPE_T --> NOTIF_C
    PIPE_T --> BILL_C
    PIPE_T --> API_C

    NOTIF_T --> EMAIL
    NOTIF_T --> PUSH
    NOTIF_T --> ANAL

    BILL_T --> QUOTA
    BILL_T --> AUTH_C
    BILL_T --> NOTIF_C
    BILL_T --> ANAL
    BILL_T --> API_C

    DOC_T -.->|after max retries| DLQ
    SEO_T -.->|after max retries| DLQ
    AI_T -.->|after max retries| DLQ
    USR_T -.->|after max retries| DLQ
    PIPE_T -.->|after max retries| DLQ
    NOTIF_T -.->|after max retries| DLQ
    BILL_T -.->|after max retries| DLQ
```

---

## 6.12 Cross-Cutting Concerns

### Idempotency Strategy

All consumers MUST implement idempotent processing using a **processed events table**:

```typescript
// Idempotency guard — called before processing any event
async function ensureIdempotent(
  eventId: string,
  deduplicationKey: string,
  windowMs: number = 300_000 // 5 min default
): Promise<boolean> {
  const existing = await redis.get(`evt:${deduplicationKey}`);
  if (existing) return false; // Already processed
  await redis.set(`evt:${deduplicationKey}`, eventId, 'PX', windowMs);
  return true; // Safe to process
}
```

### Ordering Guarantees

Events that specify an **ordering key** are guaranteed to be delivered in order
_within that key_. This is critical for document processing events where
`started` → `progress` → `completed` order must be maintained per document.

### Dead-Letter Queue Monitoring

Every DLQ topic has a Cloud Monitoring alert that fires when message count > 0
for more than 5 minutes. An on-call engineer is paged for DLQ messages older
than 30 minutes.

---

---

# Section 7: API Design

## 7.1 API Conventions

| Convention | Value |
|---|---|
| **Base URL** | `https://api.aniket.dev` |
| **API Version** | Path-based: `/api/v1/...` |
| **Auth** | Bearer JWT (Authorization header) or `X-API-Key` header |
| **Content-Type** | `application/json` (unless file upload: `multipart/form-data`) |
| **Date Format** | ISO 8601 UTC |
| **ID Format** | UUID v4 |
| **Pagination** | Cursor-based (default) or offset-based (opt-in) |
| **Rate Limiting** | Token bucket; limits in `X-RateLimit-*` response headers |
| **Error Format** | RFC 7807 Problem Details |

### Standard Response Envelope

```typescript
// Success response
interface ApiResponse<T> {
  success: true;
  data: T;
  meta?: {
    pagination?: PaginationMeta;
    rateLimit?: RateLimitMeta;
    requestId: string;
  };
}

// Error response (RFC 7807)
interface ApiError {
  success: false;
  error: {
    type: string;           // URI reference for error type
    title: string;          // Short human-readable summary
    status: number;         // HTTP status code
    detail: string;         // Human-readable explanation
    instance: string;       // URI of the specific request
    errors?: Array<{        // Validation errors
      field: string;
      message: string;
      code: string;
    }>;
  };
}

interface PaginationMeta {
  cursor?: string;
  nextCursor?: string | null;
  hasMore: boolean;
  totalCount?: number;       // Only with offset pagination
  page?: number;
  pageSize?: number;
}

interface RateLimitMeta {
  limit: number;
  remaining: number;
  resetAt: string;           // ISO 8601
}
```

### Standard HTTP Status Codes

| Code | Usage |
|---|---|
| `200` | Successful GET, PATCH, PUT |
| `201` | Successful POST (resource created) |
| `204` | Successful DELETE |
| `400` | Validation error / Bad request |
| `401` | Missing or invalid authentication |
| `403` | Insufficient permissions |
| `404` | Resource not found |
| `409` | Conflict (duplicate resource) |
| `413` | Payload too large |
| `422` | Unprocessable entity |
| `429` | Rate limit exceeded |
| `500` | Internal server error |
| `503` | Service unavailable |

---

## 7.2 Document Processing APIs

### Endpoint 1 — Upload Document

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/documents/upload` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 30 req/min (free), 120 req/min (pro), 600 req/min (enterprise) |
| **Content-Type** | `multipart/form-data` |

**Validation Rules:**
- `file`: Required. Max 50 MB (free), 200 MB (pro), 1 GB (enterprise).
- `toolSlug`: Required. Must match an active tool.
- `options`: Optional JSON string. Tool-specific processing options.
- Allowed MIME types: `application/pdf`, `image/*`, `text/*`, `application/vnd.openxmlformats-officedocument.*`

**Request:**
```
Content-Type: multipart/form-data

file: <binary>
toolSlug: "pdf-compressor"
options: '{"quality": "medium", "removeMetadata": true}'
```

**Response (201):**
```typescript
interface DocumentUploadResponse {
  documentId: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  status: 'uploaded';
  toolSlug: string;
  createdAt: string;
  processingEstimateMs: number;
}
```

**Error Codes:** `400` (invalid file type), `413` (file too large), `429` (rate limited), `507` (storage quota exceeded)

---

### Endpoint 2 — Start Processing

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/documents/{id}/process` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 20 req/min |

**Validation Rules:**
- `id`: Required. Valid UUID. Must belong to the authenticated user.
- `priority`: Optional. `high` | `normal` | `low`. Default: `normal`. `high` requires `pro`+.
- `callbackUrl`: Optional. Valid HTTPS URL for webhook callback on completion.

**Request:**
```json
{
  "priority": "normal",
  "callbackUrl": "https://example.com/webhooks/document-done"
}
```

**Response (200):**
```typescript
interface ProcessingStartedResponse {
  documentId: string;
  jobId: string;
  status: 'processing';
  priority: string;
  estimatedCompletionAt: string;
  statusUrl: string;             // Convenience: GET this URL for status
}
```

**Error Codes:** `404` (document not found), `409` (already processing), `402` (quota exceeded)

---

### Endpoint 3 — Get Document

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/documents/{id}` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 120 req/min |

**Validation Rules:**
- `id`: Required. Valid UUID. Must belong to authenticated user (or admin).

**Response (200):**
```typescript
interface DocumentResponse {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  status: 'uploaded' | 'processing' | 'completed' | 'failed';
  toolSlug: string;
  inputGcsUrl: string;           // Signed URL (15 min TTL)
  outputGcsUrl?: string;         // Signed URL (15 min TTL), present when completed
  processingJob?: {
    jobId: string;
    startedAt: string;
    completedAt?: string;
    durationMs?: number;
  };
  createdAt: string;
  updatedAt: string;
}
```

**Error Codes:** `404` (not found), `403` (not owner)

---

### Endpoint 4 — List Documents

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/documents` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Query Parameters:**
- `cursor`: Optional. Pagination cursor.
- `limit`: Optional. 1–100, default 20.
- `status`: Optional. Filter: `uploaded`, `processing`, `completed`, `failed`.
- `toolSlug`: Optional. Filter by tool.
- `sortBy`: Optional. `createdAt` (default), `fileName`, `fileSizeBytes`.
- `sortOrder`: Optional. `asc` | `desc` (default).

**Response (200):**
```typescript
interface DocumentListResponse {
  documents: DocumentResponse[];
  pagination: PaginationMeta;
}
```

---

### Endpoint 5 — Get Processing Status

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/documents/{id}/status` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 300 req/min (for polling) |

**Response (200):**
```typescript
interface ProcessingStatusResponse {
  documentId: string;
  jobId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  currentStep: string;
  stepIndex: number;
  totalSteps: number;
  percentComplete: number;
  startedAt: string;
  estimatedCompletionAt?: string;
  completedAt?: string;
  error?: { code: string; message: string };
}
```

---

### Endpoint 6 — Get Download URL

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/documents/{id}/download` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface DownloadUrlResponse {
  documentId: string;
  downloadUrl: string;           // GCS signed URL, 15 min TTL
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  expiresAt: string;
}
```

**Error Codes:** `404`, `409` (processing not completed)

---

### Endpoint 7 — Delete Document

| Field | Value |
|---|---|
| **Method** | `DELETE` |
| **Route** | `/api/v1/documents/{id}` |
| **Auth** | JWT |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 30 req/min |

**Response:** `204 No Content`

**Error Codes:** `404`, `403`, `409` (currently processing — must cancel first)

---

### Endpoint 8 — Batch Upload

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/documents/batch` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 10 req/min |
| **Content-Type** | `multipart/form-data` |

**Validation Rules:**
- `files[]`: Required. 2–20 files. Same size limits as single upload.
- `toolSlug`: Required.
- `options`: Optional. Applied to all files.

**Response (201):**
```typescript
interface BatchUploadResponse {
  batchId: string;
  documents: Array<{
    documentId: string;
    fileName: string;
    status: 'uploaded' | 'rejected';
    rejectionReason?: string;
  }>;
  accepted: number;
  rejected: number;
}
```

---

### Endpoint 9 — Processing History

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/documents/{id}/history` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface ProcessingHistoryResponse {
  documentId: string;
  history: Array<{
    jobId: string;
    toolSlug: string;
    status: 'completed' | 'failed';
    startedAt: string;
    completedAt: string;
    durationMs: number;
    inputSizeBytes: number;
    outputSizeBytes: number;
  }>;
}
```

---

## 7.3 Tool APIs

### Endpoint 10 — List Tools

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/tools` |
| **Auth** | Public |
| **Rate Limit** | 120 req/min |

**Query Parameters:**
- `category`: Optional. Filter by category slug.
- `search`: Optional. Full-text search on name and description.

**Response (200):**
```typescript
interface ToolListResponse {
  tools: Array<{
    slug: string;
    name: string;
    description: string;
    category: { slug: string; name: string };
    icon: string;
    inputFormats: string[];
    outputFormats: string[];
    isPremium: boolean;
  }>;
}
```

---

### Endpoint 11 — Get Tool Details

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/tools/{slug}` |
| **Auth** | Public |
| **Rate Limit** | 120 req/min |

**Response (200):**
```typescript
interface ToolDetailResponse {
  slug: string;
  name: string;
  description: string;
  longDescription: string;
  category: { slug: string; name: string };
  inputFormats: string[];
  outputFormats: string[];
  maxFileSizeMb: number;
  options: Array<{
    key: string;
    type: 'string' | 'number' | 'boolean' | 'enum';
    label: string;
    description: string;
    required: boolean;
    default: unknown;
    enumValues?: string[];
    min?: number;
    max?: number;
  }>;
  isPremium: boolean;
  seoMeta: { title: string; description: string; h1: string };
}
```

---

### Endpoint 12 — Get Tool Presets

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/tools/{slug}/presets` |
| **Auth** | Public |
| **Rate Limit** | 120 req/min |

**Response (200):**
```typescript
interface ToolPresetsResponse {
  presets: Array<{
    id: string;
    name: string;
    description: string;
    options: Record<string, unknown>;
    isDefault: boolean;
  }>;
}
```

---

### Endpoint 13 — Execute Tool (Convenience)

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/tools/{slug}/execute` |
| **Auth** | JWT or API Key |
| **Required Role** | `free`, `pro`, `enterprise` |
| **Rate Limit** | 20 req/min (free), 60 req/min (pro), 300 req/min (enterprise) |
| **Content-Type** | `multipart/form-data` |

This is a convenience endpoint that combines upload + process in a single call.

**Request:**
```
file: <binary>
options: '{"quality": "high"}'
presetId: "preset-uuid" (optional — overrides options)
```

**Response (201):**
```typescript
interface ToolExecuteResponse {
  documentId: string;
  jobId: string;
  status: 'processing';
  statusUrl: string;
  estimatedCompletionAt: string;
}
```

---

## 7.4 SEO APIs

### Endpoint 14 — Run SEO Audit

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/seo/audit` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 5 req/hour (pro), 30 req/hour (enterprise) |

**Request:**
```json
{
  "url": "https://example.com",
  "type": "full",
  "options": {
    "checkMobile": true,
    "checkPerformance": true,
    "checkAccessibility": true,
    "maxPages": 50
  }
}
```

**Validation Rules:**
- `url`: Required. Valid HTTPS URL.
- `type`: Required. `full` | `quick` | `technical` | `content`.
- `options.maxPages`: 1–500. Default 50.

**Response (201):**
```typescript
interface SeoAuditStartedResponse {
  auditId: string;
  url: string;
  type: string;
  status: 'running';
  estimatedCompletionAt: string;
  statusUrl: string;
}
```

---

### Endpoint 15 — Get Audit Results

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/seo/audit/{id}` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface SeoAuditResultResponse {
  auditId: string;
  url: string;
  status: 'running' | 'completed' | 'failed';
  overallScore: number;
  categoryScores: {
    technical: number;
    content: number;
    performance: number;
    accessibility: number;
    mobile: number;
  };
  issues: Array<{
    id: string;
    severity: 'critical' | 'warning' | 'info';
    category: string;
    title: string;
    description: string;
    affectedUrl: string;
    recommendation: string;
  }>;
  completedAt: string;
  reportDownloadUrl: string;
}
```

---

### Endpoint 16 — Get Keyword Rankings

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/seo/keywords` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Query Parameters:**
- `cursor`, `limit` (1–100, default 20)
- `sortBy`: `position` | `searchVolume` | `change`. Default: `position`.
- `direction`: `asc` | `desc`.
- `country`: ISO 3166-1 alpha-2.
- `device`: `desktop` | `mobile`.

**Response (200):**
```typescript
interface KeywordRankingsResponse {
  keywords: Array<{
    keyword: string;
    url: string;
    position: number;
    previousPosition: number | null;
    change: number;
    searchVolume: number;
    country: string;
    device: string;
    lastCheckedAt: string;
  }>;
  pagination: PaginationMeta;
}
```

---

### Endpoint 17 — Keyword History

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/seo/keywords/{keyword}/history` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Query Parameters:**
- `days`: Optional. 7 | 30 | 90 | 180 | 365. Default: 30.
- `country`: Optional.
- `device`: Optional.

**Response (200):**
```typescript
interface KeywordHistoryResponse {
  keyword: string;
  dataPoints: Array<{
    date: string;
    position: number;
    impressions: number;
    clicks: number;
    ctr: number;
  }>;
}
```

---

### Endpoint 18 — Get Page Analytics

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/seo/analytics` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Query Parameters:**
- `dateFrom`, `dateTo`: Required. YYYY-MM-DD.
- `cursor`, `limit` (default 20).
- `sortBy`: `impressions` | `clicks` | `ctr` | `position`.

**Response (200):**
```typescript
interface PageAnalyticsListResponse {
  pages: Array<{
    url: string;
    impressions: number;
    clicks: number;
    ctr: number;
    avgPosition: number;
    topKeyword: string;
  }>;
  summary: {
    totalImpressions: number;
    totalClicks: number;
    avgCtr: number;
    avgPosition: number;
  };
  pagination: PaginationMeta;
}
```

---

### Endpoint 19 — Analytics for Specific URL

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/seo/analytics/{url}` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

Note: `{url}` is base64url-encoded.

**Response (200):**
```typescript
interface UrlAnalyticsResponse {
  url: string;
  dateRange: { start: string; end: string };
  metrics: {
    impressions: number;
    clicks: number;
    ctr: number;
    avgPosition: number;
    bounceRate: number;
    avgSessionDuration: number;
  };
  keywords: Array<{
    keyword: string;
    position: number;
    impressions: number;
    clicks: number;
  }>;
  trend: Array<{
    date: string;
    impressions: number;
    clicks: number;
  }>;
}
```

---

### Endpoint 20 — Trigger Search Console Sync

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/seo/search-console/sync` |
| **Auth** | JWT |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 2 req/hour |

**Request:**
```json
{
  "siteUrl": "https://example.com",
  "dateRange": {
    "start": "2026-06-01",
    "end": "2026-06-22"
  }
}
```

**Response (202):**
```typescript
interface SyncStartedResponse {
  syncId: string;
  status: 'syncing';
  estimatedDurationMs: number;
}
```

---

### Endpoint 21 — List Reports

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/seo/reports` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface ReportListResponse {
  reports: Array<{
    reportId: string;
    type: string;
    dateRange: { start: string; end: string };
    format: string;
    generatedAt: string;
    downloadUrl: string;
  }>;
  pagination: PaginationMeta;
}
```

---

### Endpoint 22 — Generate Report

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/seo/reports` |
| **Auth** | JWT |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 5 req/day |

**Request:**
```json
{
  "type": "monthly",
  "dateRange": { "start": "2026-06-01", "end": "2026-06-30" },
  "format": "pdf",
  "sections": ["keywords", "traffic", "audit", "recommendations"]
}
```

**Response (202):**
```typescript
interface ReportGenerateResponse {
  reportId: string;
  status: 'generating';
  estimatedCompletionAt: string;
}
```

---

## 7.5 AI APIs

### Endpoint 23 — Generate Recommendations

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/ai/recommendations` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 10 req/hour (pro), 60 req/hour (enterprise) |

**Request:**
```json
{
  "type": "seo-content",
  "targetUrls": ["https://example.com/blog/post-1"],
  "keywords": ["typescript tutorial", "node.js best practices"],
  "options": {
    "maxRecommendations": 10,
    "categories": ["title-tag", "meta-description", "content"]
  }
}
```

**Response (202):**
```typescript
interface RecommendationStartedResponse {
  analysisId: string;
  status: 'analyzing';
  estimatedCompletionAt: string;
}
```

---

### Endpoint 24 — List Recommendations

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/ai/recommendations` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Query Parameters:**
- `status`: `pending` | `approved` | `rejected` | `applied`.
- `category`: Filter by recommendation category.
- `cursor`, `limit`.

**Response (200):**
```typescript
interface RecommendationListResponse {
  recommendations: Array<{
    id: string;
    analysisId: string;
    category: string;
    targetUrl: string;
    currentValue: string;
    suggestedValue: string;
    impactScore: number;
    confidence: number;
    reasoning: string;
    status: 'pending' | 'approved' | 'rejected' | 'applied';
    createdAt: string;
  }>;
  pagination: PaginationMeta;
}
```

---

### Endpoint 25 — Approve Recommendation

| Field | Value |
|---|---|
| **Method** | `PATCH` |
| **Route** | `/api/v1/ai/recommendations/{id}/approve` |
| **Auth** | JWT |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Request:**
```json
{
  "autoApply": false,
  "modifiedValue": "Updated Title | My Site"
}
```

**Response (200):**
```typescript
interface RecommendationApproveResponse {
  id: string;
  status: 'approved';
  approvedAt: string;
  autoApply: boolean;
}
```

---

### Endpoint 26 — Reject Recommendation

| Field | Value |
|---|---|
| **Method** | `PATCH` |
| **Route** | `/api/v1/ai/recommendations/{id}/reject` |
| **Auth** | JWT |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Request:**
```json
{
  "reason": "not-relevant",
  "feedback": "This suggestion doesn't fit our brand tone."
}
```

**Response (200):**
```typescript
interface RecommendationRejectResponse {
  id: string;
  status: 'rejected';
  rejectedAt: string;
}
```

---

### Endpoint 27 — Generate Content

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/ai/content/generate` |
| **Auth** | JWT or API Key |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 5 req/hour (pro), 30 req/hour (enterprise) |

**Request:**
```json
{
  "contentType": "blog-post",
  "targetKeyword": "TypeScript best practices 2026",
  "tone": "professional",
  "wordCount": 1500,
  "outline": ["Introduction", "Key Practices", "Examples", "Conclusion"],
  "templateId": "template-uuid"
}
```

**Response (202):**
```typescript
interface ContentGenerateResponse {
  contentId: string;
  status: 'generating';
  estimatedCompletionAt: string;
  estimatedTokens: number;
}
```

---

### Endpoint 28 — List Prompt Templates

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/ai/prompts` |
| **Auth** | JWT |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface PromptListResponse {
  prompts: Array<{
    id: string;
    name: string;
    contentType: string;
    template: string;
    variables: string[];
    isDefault: boolean;
    createdAt: string;
  }>;
}
```

---

### Endpoint 29 — Update Prompt Template

| Field | Value |
|---|---|
| **Method** | `PUT` |
| **Route** | `/api/v1/ai/prompts/{id}` |
| **Auth** | JWT |
| **Required Role** | `enterprise` |
| **Rate Limit** | 30 req/min |

**Request:**
```json
{
  "name": "Custom Blog Generator",
  "template": "Write a {{tone}} blog post about {{keyword}}...",
  "variables": ["tone", "keyword", "wordCount"]
}
```

**Response (200):** Updated prompt object.

---

### Endpoint 30 — AI Usage Stats

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/ai/usage` |
| **Auth** | JWT |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface AiUsageResponse {
  period: { start: string; end: string };
  tokensUsed: { input: number; output: number; total: number };
  tokensLimit: number;
  recommendationsGenerated: number;
  contentPiecesGenerated: number;
  estimatedCostUsd: number;
}
```

---

## 7.6 User & Auth APIs

### Endpoint 31 — Register

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/auth/register` |
| **Auth** | Public |
| **Rate Limit** | 5 req/min per IP |

**Request:**
```json
{
  "email": "user@example.com",
  "password": "SecureP@ss123!",
  "displayName": "John Doe",
  "referralCode": "REF123"
}
```

**Validation Rules:**
- `email`: Required. Valid email. Max 255 chars. Must be unique.
- `password`: Required. Min 8 chars, must contain uppercase, lowercase, number, special char.
- `displayName`: Required. 2–100 chars.
- `referralCode`: Optional. Must exist if provided.

**Response (201):**
```typescript
interface RegisterResponse {
  userId: string;
  email: string;
  displayName: string;
  verificationEmailSent: boolean;
}
```

**Error Codes:** `400` (validation), `409` (email exists)

---

### Endpoint 32 — Login

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/auth/login` |
| **Auth** | Public |
| **Rate Limit** | 10 req/min per IP, lockout after 5 failures |

**Request:**
```json
{
  "email": "user@example.com",
  "password": "SecureP@ss123!"
}
```

**Response (200):**
```typescript
interface LoginResponse {
  accessToken: string;           // JWT, 15 min TTL
  refreshToken: string;         // Opaque token, 7 day TTL
  expiresIn: number;            // Seconds
  tokenType: 'Bearer';
  user: {
    id: string;
    email: string;
    displayName: string;
    role: string;
    plan: string;
  };
}
```

**Error Codes:** `401` (invalid credentials), `403` (account locked), `423` (email not verified)

---

### Endpoint 33 — Refresh Token

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/auth/refresh` |
| **Auth** | Public (with refresh token) |
| **Rate Limit** | 30 req/hour |

**Request:**
```json
{ "refreshToken": "opaque-refresh-token" }
```

**Response (200):** Same as login response with new tokens.

---

### Endpoint 34 — Logout

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/auth/logout` |
| **Auth** | JWT |
| **Rate Limit** | 30 req/min |

**Request:**
```json
{ "refreshToken": "opaque-refresh-token" }
```

**Response:** `204 No Content`

---

### Endpoint 35 — Verify Email

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/auth/verify-email` |
| **Auth** | Public |
| **Rate Limit** | 10 req/hour |

**Request:**
```json
{ "token": "email-verification-token" }
```

**Response (200):**
```json
{ "verified": true, "email": "user@example.com" }
```

---

### Endpoint 36 — Forgot Password

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/auth/forgot-password` |
| **Auth** | Public |
| **Rate Limit** | 3 req/hour per email |

**Request:**
```json
{ "email": "user@example.com" }
```

**Response (200):** Always returns success (prevents email enumeration).
```json
{ "message": "If the email exists, a reset link has been sent." }
```

---

### Endpoint 37 — Reset Password

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/auth/reset-password` |
| **Auth** | Public |
| **Rate Limit** | 5 req/hour |

**Request:**
```json
{
  "token": "reset-token",
  "newPassword": "NewSecureP@ss456!"
}
```

**Response (200):**
```json
{ "message": "Password has been reset successfully." }
```

---

### Endpoint 38 — Get Current User Profile

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/users/me` |
| **Auth** | JWT |
| **Rate Limit** | 120 req/min |

**Response (200):**
```typescript
interface UserProfileResponse {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: string;
  plan: string;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string;
  usage: {
    documentsProcessed: number;
    storageUsedMb: number;
    aiTokensUsed: number;
  };
}
```

---

### Endpoint 39 — Update Profile

| Field | Value |
|---|---|
| **Method** | `PATCH` |
| **Route** | `/api/v1/users/me` |
| **Auth** | JWT |
| **Rate Limit** | 30 req/min |

**Request:**
```json
{
  "displayName": "Jane Doe",
  "avatarUrl": "https://cdn.aniket.dev/avatars/user-123.webp"
}
```

**Response (200):** Updated user profile.

---

### Endpoint 40 — List API Keys

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/users/me/api-keys` |
| **Auth** | JWT |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface ApiKeyListResponse {
  apiKeys: Array<{
    id: string;
    name: string;
    prefix: string;            // First 8 chars of key (e.g., "ak_live_a1b2...")
    permissions: string[];
    lastUsedAt: string | null;
    expiresAt: string | null;
    createdAt: string;
  }>;
}
```

---

### Endpoint 41 — Create API Key

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/users/me/api-keys` |
| **Auth** | JWT |
| **Required Role** | `pro`, `enterprise` |
| **Rate Limit** | 5 req/hour |

**Request:**
```json
{
  "name": "CI/CD Pipeline Key",
  "permissions": ["documents:read", "documents:write", "tools:execute"],
  "expiresInDays": 90
}
```

**Response (201):**
```typescript
interface ApiKeyCreateResponse {
  id: string;
  name: string;
  key: string;               // ONLY returned once — user must save it
  prefix: string;
  permissions: string[];
  expiresAt: string | null;
  createdAt: string;
}
```

---

### Endpoint 42 — Revoke API Key

| Field | Value |
|---|---|
| **Method** | `DELETE` |
| **Route** | `/api/v1/users/me/api-keys/{id}` |
| **Auth** | JWT |
| **Rate Limit** | 30 req/min |

**Response:** `204 No Content`

---

## 7.7 CMS / Blog APIs

### Endpoint 43 — List Blog Posts

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/blog/posts` |
| **Auth** | Public |
| **Rate Limit** | 120 req/min |

**Query Parameters:**
- `category`: Optional slug filter.
- `tag`: Optional tag filter.
- `status`: `published` (default for public). Admin can filter `draft`, `archived`.
- `cursor`, `limit` (default 10, max 50).

**Response (200):**
```typescript
interface BlogPostListResponse {
  posts: Array<{
    id: string;
    slug: string;
    title: string;
    excerpt: string;
    coverImageUrl: string;
    author: { name: string; avatarUrl: string };
    category: { slug: string; name: string };
    tags: string[];
    publishedAt: string;
    readingTimeMinutes: number;
  }>;
  pagination: PaginationMeta;
}
```

---

### Endpoint 44 — Get Blog Post

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/blog/posts/{slug}` |
| **Auth** | Public |
| **Rate Limit** | 120 req/min |

**Response (200):**
```typescript
interface BlogPostResponse {
  id: string;
  slug: string;
  title: string;
  content: string;               // Markdown or HTML
  excerpt: string;
  coverImageUrl: string;
  author: { name: string; avatarUrl: string; bio: string };
  category: { slug: string; name: string };
  tags: string[];
  publishedAt: string;
  updatedAt: string;
  readingTimeMinutes: number;
  seo: { title: string; description: string; canonicalUrl: string };
  relatedPosts: Array<{ slug: string; title: string; coverImageUrl: string }>;
}
```

---

### Endpoint 45 — Create Blog Post (Admin)

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/blog/posts` |
| **Auth** | JWT |
| **Required Role** | `admin`, `super-admin` |
| **Rate Limit** | 30 req/min |

**Request:**
```json
{
  "title": "10 SEO Tips for 2026",
  "slug": "seo-tips-2026",
  "content": "# Introduction\n...",
  "excerpt": "Learn the top SEO strategies...",
  "categorySlug": "seo-guides",
  "tags": ["seo", "tips", "2026"],
  "status": "draft",
  "seo": {
    "title": "10 SEO Tips for 2026 | Aniket.dev",
    "description": "Discover the top 10 SEO strategies..."
  }
}
```

**Response (201):** Created blog post object.

---

### Endpoint 46 — Update Blog Post (Admin)

| Field | Value |
|---|---|
| **Method** | `PUT` |
| **Route** | `/api/v1/blog/posts/{id}` |
| **Auth** | JWT |
| **Required Role** | `admin`, `super-admin` |
| **Rate Limit** | 30 req/min |

**Response (200):** Updated blog post object.

---

### Endpoint 47 — Delete Blog Post (Admin)

| Field | Value |
|---|---|
| **Method** | `DELETE` |
| **Route** | `/api/v1/blog/posts/{id}` |
| **Auth** | JWT |
| **Required Role** | `admin`, `super-admin` |
| **Rate Limit** | 10 req/min |

**Response:** `204 No Content`

---

### Endpoint 48 — List Categories

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/blog/categories` |
| **Auth** | Public |
| **Rate Limit** | 120 req/min |

**Response (200):**
```typescript
interface CategoryListResponse {
  categories: Array<{
    slug: string;
    name: string;
    description: string;
    postCount: number;
  }>;
}
```

---

## 7.8 Notification APIs

### Endpoint 49 — List Notifications

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/notifications` |
| **Auth** | JWT |
| **Rate Limit** | 120 req/min |

**Query Parameters:**
- `read`: Optional. `true` | `false`.
- `cursor`, `limit` (default 20).

**Response (200):**
```typescript
interface NotificationListResponse {
  notifications: Array<{
    id: string;
    type: string;
    title: string;
    message: string;
    read: boolean;
    actionUrl?: string;
    createdAt: string;
  }>;
  unreadCount: number;
  pagination: PaginationMeta;
}
```

---

### Endpoint 50 — Mark Notification Read

| Field | Value |
|---|---|
| **Method** | `PATCH` |
| **Route** | `/api/v1/notifications/{id}/read` |
| **Auth** | JWT |
| **Rate Limit** | 120 req/min |

**Response (200):**
```json
{ "id": "notif-uuid", "read": true }
```

---

### Endpoint 51 — Mark All Notifications Read

| Field | Value |
|---|---|
| **Method** | `PATCH` |
| **Route** | `/api/v1/notifications/read-all` |
| **Auth** | JWT |
| **Rate Limit** | 10 req/min |

**Response (200):**
```json
{ "updatedCount": 15 }
```

---

### Endpoint 52 — Get Notification Preferences

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/notifications/preferences` |
| **Auth** | JWT |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface NotificationPreferencesResponse {
  email: {
    documentCompleted: boolean;
    weeklyReport: boolean;
    seoAlerts: boolean;
    productUpdates: boolean;
    billing: boolean;
  };
  push: {
    documentCompleted: boolean;
    seoAlerts: boolean;
  };
  inApp: {
    all: boolean;
  };
}
```

---

### Endpoint 53 — Update Notification Preferences

| Field | Value |
|---|---|
| **Method** | `PUT` |
| **Route** | `/api/v1/notifications/preferences` |
| **Auth** | JWT |
| **Rate Limit** | 10 req/min |

**Request:** Same shape as `NotificationPreferencesResponse`.

**Response (200):** Updated preferences.

---

## 7.9 Admin APIs

### Endpoint 54 — List All Users (Admin)

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/admin/users` |
| **Auth** | JWT |
| **Required Role** | `admin`, `super-admin` |
| **Rate Limit** | 60 req/min |

**Query Parameters:**
- `search`: Email or name search.
- `role`: Filter by role.
- `plan`: Filter by plan.
- `cursor`, `limit`.

**Response (200):**
```typescript
interface AdminUserListResponse {
  users: Array<{
    id: string;
    email: string;
    displayName: string;
    role: string;
    plan: string;
    emailVerified: boolean;
    lastLoginAt: string;
    documentsCount: number;
    createdAt: string;
  }>;
  pagination: PaginationMeta;
}
```

---

### Endpoint 55 — Assign User Role (Admin)

| Field | Value |
|---|---|
| **Method** | `PATCH` |
| **Route** | `/api/v1/admin/users/{id}/role` |
| **Auth** | JWT |
| **Required Role** | `super-admin` |
| **Rate Limit** | 10 req/min |

**Request:**
```json
{
  "role": "admin",
  "reason": "Promoted to team lead"
}
```

**Response (200):**
```json
{ "userId": "uuid", "previousRole": "pro", "newRole": "admin" }
```

---

### Endpoint 56 — System Health (Admin)

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/admin/system/health` |
| **Auth** | JWT |
| **Required Role** | `admin`, `super-admin` |
| **Rate Limit** | 60 req/min |

**Response (200):**
```typescript
interface SystemHealthResponse {
  status: 'healthy' | 'degraded' | 'unhealthy';
  services: Array<{
    name: string;
    status: 'up' | 'down' | 'degraded';
    latencyMs: number;
    lastCheckedAt: string;
  }>;
  database: { status: string; connectionPoolUsed: number; connectionPoolMax: number };
  redis: { status: string; memoryUsedMb: number };
  pubsub: { status: string; pendingMessages: number };
  storage: { status: string; usedGb: number };
}
```

---

### Endpoint 57 — System Metrics (Admin)

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/api/v1/admin/system/metrics` |
| **Auth** | JWT |
| **Required Role** | `admin`, `super-admin` |
| **Rate Limit** | 30 req/min |

**Response (200):**
```typescript
interface SystemMetricsResponse {
  period: { start: string; end: string };
  requests: {
    total: number;
    successful: number;
    failed: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    p99LatencyMs: number;
  };
  users: {
    totalRegistered: number;
    activeToday: number;
    activeThisWeek: number;
    activeThisMonth: number;
  };
  documents: {
    processedToday: number;
    processedThisMonth: number;
    failureRate: number;
  };
  revenue: {
    mrrCents: number;
    activeSubscriptions: number;
    churnRate: number;
  };
}
```

---

## 7.10 Health Check APIs

### Endpoint 58 — Liveness Probe

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/health/live` |
| **Auth** | Public |
| **Rate Limit** | None |

**Response (200):**
```json
{ "status": "ok", "timestamp": "2026-06-23T02:30:00Z" }
```

Returns `503` if process is deadlocked or unresponsive.

---

### Endpoint 59 — Readiness Probe

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/health/ready` |
| **Auth** | Public |
| **Rate Limit** | None |

**Response (200):**
```json
{
  "status": "ready",
  "checks": {
    "database": "ok",
    "redis": "ok",
    "pubsub": "ok",
    "storage": "ok"
  }
}
```

Returns `503` with failing check details if any dependency is down.

---

### Endpoint 60 — Startup Probe

| Field | Value |
|---|---|
| **Method** | `GET` |
| **Route** | `/health/startup` |
| **Auth** | Public |
| **Rate Limit** | None |

**Response (200):**
```json
{
  "status": "started",
  "version": "1.2.3",
  "startedAt": "2026-06-23T02:28:00Z",
  "migrations": "applied"
}
```

---

## 7.11 Webhook APIs

### Endpoint 61 — Search Console Webhook

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/webhooks/search-console` |
| **Auth** | Signature verification (Google push notification) |
| **Rate Limit** | 100 req/min |

**Validation:** Verify the `Authorization` header contains a valid Google-issued OIDC token.

**Response:** `200 OK` (empty body — acknowledgement)

---

### Endpoint 62 — Stripe Webhook

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/webhooks/stripe` |
| **Auth** | Stripe signature (`Stripe-Signature` header) |
| **Rate Limit** | 200 req/min |

**Validation:** Verify webhook signature using `stripe.webhooks.constructEvent()`.

**Handled Events:**
- `checkout.session.completed` → Create subscription
- `invoice.paid` → Renew subscription
- `invoice.payment_failed` → Notify user
- `customer.subscription.deleted` → Cancel subscription
- `customer.subscription.updated` → Update plan

**Response:** `200 OK` with `{ "received": true }`

---

### Endpoint 63 — SendGrid Webhook

| Field | Value |
|---|---|
| **Method** | `POST` |
| **Route** | `/api/v1/webhooks/sendgrid` |
| **Auth** | SendGrid signed event webhook verification |
| **Rate Limit** | 200 req/min |

**Handled Events:**
- `delivered` → Mark notification as delivered
- `bounce` → Flag email address, alert user
- `open` → Track engagement
- `click` → Track engagement
- `spam_report` → Unsubscribe user from emails

**Response:** `200 OK`

---

## 7.12 API Rate Limit Summary

| Tier | Default Limit | Burst | Document Processing | AI Tokens/mo |
|---|---|---|---|---|
| **Free** | 30 req/min | 50 | 50/day | 10,000 |
| **Pro** | 120 req/min | 200 | 500/day | 100,000 |
| **Enterprise** | 600 req/min | 1000 | Unlimited | 1,000,000 |
| **Admin** | 120 req/min | 200 | N/A | N/A |

Rate limit headers returned on every response:

```
X-RateLimit-Limit: 120
X-RateLimit-Remaining: 117
X-RateLimit-Reset: 2026-06-23T02:31:00Z
Retry-After: 45  (only on 429 responses)
```

---

## 7.13 API Versioning Strategy

| Strategy | Details |
|---|---|
| **Method** | URL path versioning (`/api/v1/`, `/api/v2/`) |
| **Deprecation** | 6-month notice via `Sunset` header and `Deprecation` header |
| **Backward Compatibility** | Additive changes (new fields) are non-breaking. Removed fields require a new version. |
| **Headers** | `API-Version: 2026-06-23` (date-based for minor revisions within v1) |

```
Deprecation: true
Sunset: Sat, 01 Jan 2027 00:00:00 GMT
Link: <https://api.aniket.dev/api/v2/documents>; rel="successor-version"
```
