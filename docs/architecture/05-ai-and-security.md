# Section 8: AI Architecture & Section 9: Security Architecture

This document defines the complete AI Subsystem and Security Architecture for the Aniket.dev SEO and Document Processing SaaS platform.

---

# Section 8: AI Architecture

The AI Subsystem coordinates prompt execution, model selection, token budget control, cost control, caching, response validation, fallback execution, and observability metrics. It provides a highly unified API to the rest of the application layers, hiding details of LLM providers (Google Gemini, OpenAI, Anthropic Claude).

```
+-------------------------------------------------------------------------------+
|                               Use Case Layer                                  |
+-------------------------------------------------------------------------------+
                                        | (Request)
                                        v
+-------------------------------------------------------------------------------+
|                             AI Orchestration Service                          |
|  - Caching Check (L1/L2)     - Prompt Hydration      - Cost/Quota Check      |
+-------------------------------------------------------------------------------+
                                        | (Route Task)
                                        v
+-------------------------------------------------------------------------------+
|                               Model Router                                    |
|   - Task mapping             - Health checking       - Tier selector          |
+-------------------------------------------------------------------------------+
                                        | (Invoke Adapter)
                                        v
+-------------------------------------------------------------------------------+
|                         LLM Abstraction Layer (Adapters)                      |
|    [Gemini Adapter]         [OpenAI Adapter]         [Claude Adapter]         |
+-------------------------------------------------------------------------------+
                                        | (API Calls)
                                        v
+-------------------------------------------------------------------------------+
|                              External LLM APIs                                |
+-------------------------------------------------------------------------------+
```

## 8.1 Prompt Management

Prompts are treated as versioned configuration assets rather than hardcoded string templates. They are stored in the `ai_prompts` table in PostgreSQL and cached in Redis.

### 8.1.1 Database Schema Representation
Each prompt template is stored in the database with the following fields:
*   `id`: UUID v4 Primary Key
*   `name`: Unique string identifier (e.g., `seo.content_analysis`, `document.ocr_extraction`)
*   `version`: Semantic Versioning string (e.g., `1.2.0`)
*   `template`: The raw prompt string using Handlebars formatting (e.g., `Analyze this text: {{text}}`)
*   `variables`: JSON array containing metadata of expected variables (e.g., `["text", "targetKeywords"]`)
*   `model_settings`: JSON object defining defaults (e.g., `{ "temperature": 0.2, "max_tokens": 1500 }`)
*   `is_active`: Boolean indicating if this version is the production default
*   `created_at` / `updated_at`: Timestamp columns

### 8.1.2 Folder-based Prompt Organization
Prompts are structured logically using namespace prefixes matching bounded contexts:
1.  `seo/`: Prompts for content auditing, site structure, keyword recommendations.
2.  `content/`: Prompts for blog post drafts, meta tags generation, outline expansion.
3.  `ocr/`: Prompts for parsing extracted OCR text blocks into structured entity JSON.
4.  `analysis/`: Prompts for grading document quality or identifying validation issues.

### 8.1.3 Hydration and Template Compilation
The application uses **Handlebars.js** to compile and execute prompt templates. The Prompt Repository fetches templates using `name` and compiles them dynamically with incoming variables.

```typescript
interface PromptVariables {
  [key: string]: string | number | boolean | string[];
}

class PromptService {
  public compile(templateText: string, variables: PromptVariables): string {
    const template = Handlebars.compile(templateText);
    return template(variables);
  }
}
```

### 8.1.4 A/B Testing Prompts
The `is_active` flag is supplemented by a routing layer mapping specific user cohorts to active experiments:
*   Users are assigned an experiment bucket: `cohort_a` or `cohort_b`.
*   A configuration lookup determines which prompt version maps to which cohort:
    *   `seo.content_analysis:v1.1.0` -> `cohort_a`
    *   `seo.content_analysis:v1.2.0-beta` -> `cohort_b` (10% traffic)
*   Metrics (acceptance rate, latency, token count) are tagged with the prompt version to calculate performance differentials.

---

## 8.2 LLM Abstraction Layer

The system decouples code from vendor-specific libraries through a standard provider adapter pattern.

```typescript
export interface ModelInfo {
  provider: 'google' | 'openai' | 'anthropic' | 'local';
  modelId: string;
  maxContextTokens: number;
  inputTokenCostPerMillion: number;
  outputTokenCostPerMillion: number;
}

export interface LLMOptions {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  responseSchema?: any; // JSON Schema for structured output
  userId?: string;
  correlationId?: string;
  timeoutMs?: number;
}

export interface LLMResponse {
  content: string;
  parsedOutput?: Record<string, any>;
  tokensUsed: {
    input: number;
    output: number;
    total: number;
  };
  latencyMs: number;
  modelInfo: ModelInfo;
}

export interface LLMChunk {
  text: string;
  isFinished: boolean;
}

export interface LLMProvider {
  generateCompletion(prompt: string, options?: LLMOptions): Promise<LLMResponse>;
  generateStream(prompt: string, options?: LLMOptions): AsyncIterable<LLMChunk>;
  countTokens(text: string): Promise<number>;
  getModelInfo(): ModelInfo;
}
```

### 8.2.1 Adapters Implementation Outline
*   **GeminiProvider**: Calls `@google/genai` (SDK) wrapping Google AI models (e.g., `gemini-1.5-flash`, `gemini-2.0-pro`). Uses structured JSON fields when `responseSchema` is passed.
*   **OpenAIProvider**: Calls `openai` Node SDK using chat completions API. Employs `response_format: { type: "json_object" }` or structured tool schemas.
*   **ClaudeProvider**: Calls `@anthropic-ai/sdk` using messages API. Invokes XML tags parsing or JSON schemas.

---

## 8.3 Token Optimization

To prevent bloated context windows and high billing cost, the system utilizes active context sizing and client-side preprocessing.

```
       +-------------------------------------------------------+
       |                  Raw Prompt Ingest                    |
       +-------------------------------------------------------+
                                   |
                                   v
       +-------------------------------------------------------+
       |              Token Count Validation                   |
       |     Does it fit in the configured Model Limit?        |
       +-------------------------------------------------------+
              |                                 |
         (Yes)|                            (No) |
              v                                 v
       +---------------+              +-------------------------+
       | Forward to    |              | Apply Context Truncation|
       | Provider      |              | - Remove oldest items   |
       +---------------+              | - Compress body text    |
                                      +-------------------------+
                                                |
                                                v
                                      +-------------------------+
                                      | Re-count & Validate     |
                                      +-------------------------+
```

### 8.3.1 Client-side Token Validation
Before dispatching a call to external networks, the adapter uses client-side estimation routines (`tiktoken` for OpenAI/Claude, or lightweight statistical counts for Gemini) to verify:
1.  **Hard limit checks**: Prevents API calls that will fail with a HTTP 400 due to context constraints.
2.  **Budget checks**: Blocks users whose account limits or monthly limits are exceeded.

### 8.3.2 Sliding Window Context Truncation
When generating text based on long conversations or web logs, the system runs a sliding window algorithm:
*   System instructions are protected at index `0` and never truncated.
*   The system iteratively drops middle-tier logs or older user history steps until the token calculation sits below `80%` of target maximum context bounds.

### 8.3.3 Semantic Compression
When input payloads (like scraped websites) are oversized, the system runs a pre-compression step:
*   Splits document into semantic chunks.
*   Utilizes a fast model (`gemini-1.5-flash`) to generate summary bullet points for each chunk.
*   Assembles bullet points back into the final prompt context, reducing prompt sizing by up to `80%`.

---

## 8.4 Response Validation

We guarantee strict schema matching on model outputs using a parsing wrapper powered by **Zod**.

```typescript
import { z } from 'zod';

export class AiResponseParser {
  public static async parseAndValidate<T>(
    rawContent: string,
    schema: z.ZodSchema<T>
  ): Promise<T> {
    try {
      // Strip markdown code blocks (e.g. ```json ... ```) if present
      const cleaned = rawContent
        .replace(/^```json\s*/i, '')
        .replace(/```$/, '')
        .trim();
      
      const parsedJson = JSON.parse(cleaned);
      return schema.parse(parsedJson);
    } catch (error) {
      throw new Error(`AI response failed schema validation: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}
```

### 8.4.1 Feedback-Loop Auto-Retry
If parsing fails:
1.  The system increments a retry counter (max 2 attempts).
2.  It sends a correction request back to the provider, appending the original output, the error message, and a message: *"Your response failed JSON validation. Please return only the corrected JSON format matching the schema."*
3.  On repeated failure, it falls back to a backup model or throws an `AppError`.

### 8.4.2 Hallucination Verification Policy
1.  **Entity matching**: AI recommendations involving URLs, keywords, or filenames are cross-referenced with DB logs. Any entity missing from the database is stripped out.
2.  **Self-Correction queries**: Models are configured to output a `confidence` rating (0.0 to 1.0) and a `reasoning` trace. Outputs with confidence scores lower than `0.6` are logged for review and discarded or marked as draft.

---

## 8.5 Caching Strategy

AI API latency is high and costs accumulate. A two-layered caching subsystem is built into the Orchestrator service.

### 8.5.1 L1: In-Memory Cache
*   **Implementation**: `LRUCache` within the API instance process.
*   **Key**: `SHA-256` hash of `(modelName + compiledPromptText + optionsSerialized)`.
*   **TTL**: 1 minute. Prevents billing duplicate clicks or parallel UI requests.

### 8.5.2 L2: Redis Cache
*   **Implementation**: Redis key-value store.
*   **Key**: `ai:cache:${hash}`.
*   **Value**: Compressed JSON representation of the `LLMResponse`.
*   **TTL**: 24 hours.

### 8.5.3 Cache Invalidation
When an administrator updates a prompt template in the `ai_prompts` table, an event `prompt.template.updated` is published via the Event Bus.
*   All caching layers consume this event.
*   A wildcard or version-based purge operation removes corresponding keys from Redis.

---

## 8.6 Cost Optimization

Our tiered model routing logic selects the cheapest provider model that fulfills the required task parameters.

| Complexity | Task Example | Primary Model | Backup Model |
|---|---|---|---|
| **Low** | Image metadata classification, simple OCR cleanups, format mappings | `gemini-1.5-flash` | `gpt-4o-mini` |
| **Medium** | SEO technical audits, keyword gap analysis, structured metadata suggestions | `gemini-2.0-flash` | `gpt-4o-mini` |
| **High** | Blog post draft expansion, long content generation, expert recommendations | `claude-3.5-sonnet` | `gemini-2.0-pro` |

### 8.6.1 Batch Processing
Non-urgent tasks (e.g., daily SEO keyword audits) are sent to a BullMQ batch queue:
*   Jobs run during low-traffic windows (02:00 to 05:00 IST).
*   API calls utilize batch processing endpoints (like OpenAI Batch API or GCP offline inference if available) to save up to `50%` of standard runtime cost.

### 8.6.2 Token Quota Enforcement
*   The billing service tracks cumulative user cost in `ai_cost_tracking`.
*   If a user reaches `80%` of their monthly token cost limit based on their subscription tier, an email alert is sent.
*   At `100%`, standard AI features are locked, returning a `402 Payment Required` API code.

---

## 8.7 Fallback & Retry

Provider failures are anticipated. The system manages provider-level circuit breakers.

```
       [Request AI Inference]
                 |
                 v
     +-----------------------+           Yes
     | Circuit Breaker Open? |------------------------+
     +-----------------------+                        |
                 | No                                 v
                 v                         +---------------------+
      [Invoke Primary Provider]            | Invoke Backup Route |
                 |                         +---------------------+
                 | (Success)                          |
                 +-------------------+                | (Success)
                 |                   |                +---------+
                 v (Failure)         v                          v
     +-----------------------+   [Return Response]       [Return Response]
     | Log Error & Increment |                                  |
     |    Failure Count      |                                  v
     +-----------------------+                             [Complete]
                 |
                 v
     +-----------------------+
     | Failure Threshold Met?|
     +-----------------------+
                 | Yes
                 v
       [Trip Circuit Breaker]
     (Route to Backup Provider)
```

### 8.7.1 Retry Configuration
For standard calls:
*   **Max retries**: 3 attempts.
*   **Backoff**: Exponential backoff with random jitter: `delay = initialDelay * 2^attempt + jitter`.
*   **Non-retryable errors**: HTTP 400 (Client validation), HTTP 401 (Auth error), HTTP 403 (Model permissions).

### 8.7.2 Circuit Breaker Implementation
*   **Threshold**: 5 consecutive network errors in a 60-second window.
*   **Action**: Opens the breaker for that specific model/provider (e.g., `Anthropic`).
*   **Fallback route**: Diverts request to `Gemini` or `OpenAI` as defined by the fallback array.
*   **Recovery**: After 30 seconds, breaker shifts to `HALF_OPEN`. A single request is sent. If successful, the breaker resets to `CLOSED`. If it fails, it returns to `OPEN` for another 60 seconds.

---

## 8.8 AI Observability

All AI actions are logged for analytics, system billing, and fine-tuning verification.

### 8.8.1 Execution Metrics Schema
Each call writes a JSON log entry:
```json
{
  "timestamp": "2026-06-23T02:50:00Z",
  "requestId": "req-uuid",
  "userId": "user-uuid",
  "correlationId": "corr-uuid",
  "promptName": "seo.content_generator",
  "promptVersion": "2.1.0",
  "model": "gemini-2.0-pro",
  "provider": "google",
  "latencyMs": 1420,
  "tokens": {
    "input": 1200,
    "output": 450,
    "total": 1650
  },
  "costUsd": 0.0035,
  "cacheHit": false,
  "validationPassed": true,
  "statusCode": 200
}
```

### 8.8.2 SLO and Performance Alerts
Cloud Monitoring tracks these metrics:
*   **Alert**: AI error rate > 5% for 5 minutes (trips Slack alert).
*   **Alert**: Average API latency > 5 seconds for 10 minutes (trips Slack alert).
*   **Dashboard**: Displays real-time costs, model distribution, token usage per user tier, and cache savings.

---

## 8.9 Mermaid Diagrams

### 8.9.1 AI Request Flow
```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as API Service
    participant Cache as Redis Cache
    participant Router as Model Router
    participant Primary as Primary LLM Provider
    participant Backup as Backup LLM Provider
    participant DB as PostgreSQL DB

    Client->>API: POST /api/v1/ai/content/generate
    API->>DB: Fetch active prompt template
    DB-->>API: Return template details
    API->>API: Compile template (Handlebars)
    API->>Cache: Check for cached response (SHA256)
    alt Cache Hit
        Cache-->>API: Return cached response JSON
        API-->>Client: Return generation results
    else Cache Miss
        API->>Router: Query active model route for task
        Router-->>API: Active: Primary Provider (Fallback: Backup)
        API->>API: Validate context limit
        API->>Primary: Execute inference request
        alt Primary Provider Success
            Primary-->>API: Return response (JSON format)
        else Primary Provider Error / Timeout
            API->>API: Log error, check circuit breaker
            API->>Backup: Call backup provider model
            Backup-->>API: Return response (JSON format)
        end
        API->>API: Run response validation (Zod schema)
        API->>DB: Log transaction to ai_responses / ai_cost_tracking
        API->>Cache: Save serialized output to Redis (TTL 24h)
        API-->>Client: Return validated generation results
    end
```

### 8.9.2 Provider Routing Decision Tree
```mermaid
graph TD
    A[Inbound AI Task] --> B{Task Type?}
    
    B -->|Metadata / Simple OCR| C[Route to gemini-1.5-flash]
    B -->|SEO Auditing / Structure| D[Route to gemini-2.0-flash]
    B -->|Complex Text Generation| E[Route to claude-3.5-sonnet]
    
    C --> F{Service Healthy?}
    D --> G{Service Healthy?}
    E --> H{Service Healthy?}
    
    F -->|Yes| I[Execute Google API]
    F -->|No / Breaker Open| J[Fallback: Route to gpt-4o-mini]
    
    G -->|Yes| K[Execute Google API]
    G -->|No / Breaker Open| L[Fallback: Route to gpt-4o-mini]
    
    H -->|Yes| M[Execute Anthropic API]
    H -->|No / Breaker Open| N[Fallback: Route to gemini-2.0-pro]
    
    J --> O[Execute OpenAI API]
    L --> O
    N --> K
```

---
---

# Section 9: Security Architecture

This section details authentication, authorization, secrets management, data protection, network security, and secure storage implementation.

```
                  +-----------------------------------+
                  |        Cloud Load Balancer        |
                  |     (TLS 1.3 Termination, CDN)    |
                  +-----------------------------------+
                                    |
                                    v
                  +-----------------------------------+
                  |           Cloud Armor             |
                  |     (WAF, DDoS Protection)        |
                  +-----------------------------------+
                                    |
                                    v
                  +-----------------------------------+
                  |            API Gateway            |
                  |  - Rate Limiting   - JWT/Key Auth |
                  +-----------------------------------+
                                    |
                                    v (Internal VPC)
                  +-----------------------------------+
                  |       Cloud Run (Services)        |
                  |   - IAM Scoped Service Accounts   |
                  +-----------------------------------+
                                    |
                        +-----------+-----------+
                        |                       |
                        v                       v
               +-----------------+     +-----------------+
               |    Cloud SQL    |     |   Memorystore   |
               | (Private Subnet)|     | (Redis Cluster) |
               +-----------------+     +-----------------+
```

## 9.1 Authentication

The platform provides dual authentication paths: session-based JWT access for web app clients, and HMAC-backed API Keys for developers.

### 9.1.1 JSON Web Tokens (JWT)
*   **Signing Algorithm**: `RS256` (Asymmetric Private/Public key pair).
*   **Issuer (iss)**: `auth.aniket.dev`.
*   **Access Token Lifetime**: 15 minutes.
*   **Claims Envelope**:
    ```json
    {
      "sub": "user-uuid",
      "email": "candidate@example.com",
      "role": "pro",
      "permissions": ["documents.create", "seo.audit"],
      "jti": "token-unique-uuid",
      "exp": 1782200000,
      "iat": 1782199100
    }
    ```

### 9.1.2 Refresh Tokens and Rotation
Refresh tokens are stored in the database hashed (`bcrypt`), with a 7-day expiration.
*   When a client requests a new access token via `/api/v1/auth/refresh`, the refresh token must be presented.
*   The authentication system implements **Refresh Token Rotation (RTR)**:
    *   On every refresh request, the old refresh token is invalidated, and a new refresh token + access token pair is issued.
    *   If a used refresh token is presented again (suggesting replay attack), the entire session chain is instantly revoked, forcing re-authentication.

### 9.1.3 Social Identity Integration
We support Google and GitHub login via OIDC/OAuth 2.0. The API hosts authorization callbacks, retrieves identity payloads, signs a platform JWT, and redirects to the web portal.

### 9.1.4 API Key Authentication
Developers programmatic access is authorized via a customized header: `X-API-Key`.
*   **Key Format**: `api_live_[a-zA-Z0-9]{32}`.
*   **Security Protocol**:
    *   The API key is shown to the user only once at generation time.
    *   The server stores only a SHA-256 hash of the key: `SHA-256(apiKey)`.
    *   When checking requests, the system hashes the header content and queries the `api_keys` table.

---

## 9.2 Authorization (RBAC)

Granular permissions prevent unauthorized endpoint access. The table below outlines roles and scopes.

| Role | Description | Core Perms |
|---|---|---|
| `super_admin` | Global administrative control | All permissions, billing, roles assignment |
| `admin` | Operations administration | System monitoring, blog publishing, support tools |
| `editor` | Content operator | Blog CRUD, prompt management |
| `viewer` | Read-only workspace client | Read self documents, read self audits |
| `api_user` | Programmatic profile | Create documents, query APIs via API key |

### 9.2.1 Permissions Matrix
```
Permission                     | super_admin | admin | editor | viewer | api_user
-------------------------------+-------------+-------+--------+--------+----------
users.manage                   |      ✓      |   ✗   |   ✗    |   ✗    |    ✗
billing.manage                 |      ✓      |   ✗   |   ✗    |   ✗    |    ✗
blog.publish                   |      ✓      |   ✓   |   ✗    |   ✗    |    ✗
blog.create                    |      ✓      |   ✓   |   ✓    |   ✗    |    ✗
ai.prompts.manage              |      ✓      |   ✓   |   ✓    |   ✗    |    ✗
documents.read.all             |      ✓      |   ✓   |   ✗    |   ✗    |    ✗
documents.read.own             |      ✓      |   ✓   |   ✓    |   ✓    |    ✓
documents.create               |      ✓      |   ✓   |   ✓    |   ✗    |    ✓
documents.delete.own           |      ✓      |   ✓   |   ✓    |   ✗    |    ✓
seo.audit                      |      ✓      |   ✓   |   ✓    |   ✓    |    ✓
```

### 9.2.2 Enforcement Middleware
Controllers define the required permissions using a decorator or explicit route middleware configurations:

```typescript
export function requirePermission(permission: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const userPermissions: string[] = req.user.permissions;
    if (!userPermissions.includes(permission)) {
      reply.status(403).send({
        error: 'Forbidden',
        message: `Missing required permission: ${permission}`
      });
    }
  };
}
```

---

## 9.3 Secrets Management

No credentials, API keys, or connection parameters reside in source control.

### 9.3.1 Google Cloud Secret Manager
*   Production containers fetch secrets at startup or dynamically via Google Secret Manager Client.
*   Secrets are referenced by name (e.g., `DATABASE_URL`, `STRIPE_SECRET_KEY`).
*   **IAM Access Rules**: Only the Cloud Run Service Account (`api-service-sa` / `worker-service-sa`) has permission to read secrets.

### 9.3.2 Rotation Policies
*   **Database Passwords**: Rotated quarterly automatically via Cloud SQL integration.
*   **External Provider Keys (Stripe, SendGrid, OpenAI)**: Rotated annually or immediately on compromise.
*   **JWT Certificates**: Keys are rotated every 180 days using an active-key and next-key lookup array to ensure seamless token transition.

### 9.3.3 Local Development
Local setups use a gitignored `.env` file containing local credentials. A CLI check script validates that no developer commits `.env` files to git.

---

## 9.4 Data Protection

We encrypt data at rest, during transit, and execute selective PII masking.

### 9.4.1 Encryption Standards
*   **Data at Rest**:
    *   **PostgreSQL**: Handled by Cloud SQL using Google-managed encryption keys (AES-256).
    *   **Cloud Storage**: Buckets are configured with Default KMS keys.
*   **Data in Transit**: TLS 1.3 is enforced globally. Unencrypted HTTP requests are rejected at the Cloud Load Balancer.

### 9.4.2 PII Handling and Anonymization
*   Candidate documents containing names, PAN details, Aadhaar cards, and application numbers are categorized as PII.
*   Log filters parse outgoing logs through a regex mask, replacing fields like `password`, `pan`, `aadhaar`, `email`, and `token` with `[REDACTED]`.
*   Data exports for GDPR/Data Subject access requests extract entries using queries bounded by the requesting `userId`.

### 9.4.3 Data Retention Policies
*   **Document results**: Automatically deleted from Cloud Storage 30 days after creation using bucket lifecycle rules.
*   **Audit logs**: Transferred to cold storage after 90 days and deleted after 365 days.
*   **Analytics logs**: Partitioned monthly, aggregated annually, and deleted after 2 years.

---

## 9.5 API Security

The API layer is hardened against common exploit models.

### 9.5.1 Webhook Verification (HMAC)
Webhooks from Stripe and SendGrid are verified using SHA-256 HMAC headers.

```typescript
import crypto from 'crypto';

export function verifyWebhookSignature(
  rawBody: string,
  signature: string,
  secret: string
): boolean {
  const computedSignature = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  
  // Use constant-time comparison to prevent timing attacks
  return crypto.timingSafeEqual(
    Buffer.from(computedSignature, 'utf-8'),
    Buffer.from(signature, 'utf-8')
  );
}
```

### 9.5.2 Exploits Hardening
1.  **Rate Limiting**: Integrated via Redis using sliding window token bucket strategy. Free tier: 30 req/min. Pro tier: 120 req/min. Enterprise: 600 req/min.
2.  **SQL Injection**: Parameterized SQL queries only (enforced by Knex query building). Raw SQL is blocked in pull request linter checks.
3.  **Cross-Site Scripting (XSS)**: Helmet.js sets headers (Content-Security-Policy, X-Content-Type-Options, X-Frame-Options). All input data is parsed as structured JSON, escaping script characters on output formatting.
4.  **CORS**: Configured with strict origin whitelisting:
    ```json
    {
      "origin": ["https://aniket.dev", "https://app.aniket.dev"],
      "methods": ["GET", "POST", "PUT", "PATCH", "DELETE"],
      "allowedHeaders": ["Content-Type", "Authorization", "X-API-Key"]
    }
    ```

---

## 9.6 AI Security

Artificial intelligence introduces additional risk matrices like prompt injection and model data leaks.

```
       +---------------------------------------------+
       |             Incoming User Prompt            |
       +---------------------------------------------+
                              |
                              v
       +---------------------------------------------+
       |             Safety Classifier               |
       |  - Pattern Matching    - Semantic Vector    |
       |  - Regex Check (e.g. system instructions)   |
       +---------------------------------------------+
             |                                 |
     (Safe)  |                   (Injection)   |
             v                                 v
       +--------------------+        +---------------------+
       | Inject into Prompt |        | Throw Security      |
       | Template           |        | Exception (400)     |
       +--------------------+        +---------------------+
```

### 9.6.1 Prompt Injection Countermeasures
*   **System prompt priority**: Core instructions define that user inputs are treated exclusively as raw strings.
*   **Classifier filters**: High-risk calls run against an input checker detecting patterns like *"ignore previous instructions"*, *"system override"*, or similar keywords.
*   **Output sanitization**: AI responses containing `<script>` blocks, custom HTML tags, or invalid markdown formatting are cleaned before saving or serving.

---

## 9.7 Infrastructure Security

Network policies enforce tight isolation.

### 9.7.1 VPC Network Topology
*   **Private subnets**: Databases (Cloud SQL) and caching systems (Memorystore Redis) reside in private subnets without public IP exposure.
*   **Compute Gateway Access**: Access is routed through Serverless VPC Access connectors.
*   **Public Access**: Restricted to Load Balancer IP and CDN nodes.

### 9.7.2 IAM Least Privilege Service Accounts
Each service is assigned a dedicated Identity service account:
*   `api-service-sa`: Read permissions on Cloud SQL, read secrets, publish Pub/Sub topics.
*   `worker-service-sa`: Read/Write Cloud Storage, consume Pub/Sub subscriptions.
*   `scheduler-service-sa`: Invoke API Cloud Run functions only.

---

## 9.8 Signed URLs

User uploads and downloads bypass API CPU bottlenecks using direct Cloud Storage Pre-Signed URLs.

```mermaid
sequenceDiagram
    autonumber
    actor Client
    participant API as API Service
    participant Storage as Google Cloud Storage

    Client->>API: POST /api/v1/documents/upload { filename, mimeType }
    API->>API: Check upload policy (size, file type)
    API->>Storage: Request pre-signed PUT URL (15 min TTL, max 50MB)
    Storage-->>API: Return pre-signed PUT URL
    API-->>Client: Return pre-signed URL + target GCS Path
    Client->>Storage: PUT binary file to pre-signed URL
    Storage-->>Client: 200 OK (Upload confirmed)
    Client->>API: POST /api/v1/documents/upload/confirm { gcsPath }
    API->>API: Register document metadata in database
    API-->>Client: 201 Created (Document record ready)
```

### 9.8.1 Key Implementation Parameters
*   **Upload signed URL**: Method: `PUT`, TTL: 15 minutes, maximum upload limit header matching user tier policy (e.g., 50MB for Pro, 10MB for Free).
*   **Download signed URL**: Method: `GET`, TTL: 60 minutes.
*   **Metadata binding**: Files are stored with key prefixes matching `userId` and `documentId`. The storage adapter verifies the logged-in `userId` matches the bucket path during signature generation.

---

## 9.9 Security Architecture Diagram

```mermaid
graph TD
    subgraph Public Internet
        Client[User Client / Browser]
        Dev[Third-Party Developer]
        Webhook[Webhook Provider (Stripe)]
    end

    subgraph GCP Edge Layer
        CLB[Cloud Load Balancer]
        CDN[Cloud CDN]
        Armor[Cloud Armor WAF / DDoS]
    end

    subgraph VPC Private Network
        subgraph Compute Layer
            GW[API Gateway / Cloud Run API]
            Worker[Cloud Run Worker]
            Scheduler[Cloud Run Scheduler]
        end

        subgraph Data Storage Layer
            DB[(Cloud SQL PostgreSQL)]
            Cache[(Memorystore Redis)]
            GCS[(Cloud Storage Buckets)]
        end

        subgraph Key Management Layer
            Secret[GCP Secret Manager]
            IAM[Identity & Access Management]
        end
    end

    Client -->|HTTPS TLS 1.3| CLB
    Dev -->|API Request with X-API-Key| CLB
    Webhook -->|Signed POST Request| CLB

    CLB --> Armor
    Armor --> GW
    CLB -.-> CDN

    GW -->|mTLS / Serverless VPC Connector| DB
    GW -->|mTLS| Cache
    GW -->|signed url request| GCS
    Worker -->|process jobs| GCS
    Worker -->|consume events| Cache
    Worker -->|update rows| DB
    Scheduler -->|trigger cron jobs| GW

    GW -->|Fetch Secrets| Secret
    Worker -->|Fetch Secrets| Secret
    IAM -->|Enforce SA Roles| Compute Layer
```

---
