# Section 4: Backend Architecture & Section 5: Database Design

> **Document**: `03-backend-and-database.md`
> **Project**: Aniket.dev — SEO & Document Processing SaaS
> **Stack**: TypeScript · Node.js · Fastify · PostgreSQL · Redis · GCP
> **Author**: Principal Staff Software Architect
> **Last Updated**: 2026-06-23
> **Status**: Living Document — Approved for Implementation

---

## Table of Contents

- [Section 4: Backend Architecture](#section-4-backend-architecture)
  - [4.1 API Layer](#41-api-layer)
  - [4.2 Application Layer](#42-application-layer)
  - [4.3 Domain Layer](#43-domain-layer)
  - [4.4 Infrastructure Layer](#44-infrastructure-layer)
  - [4.5 Persistence Layer](#45-persistence-layer)
  - [4.6 Messaging Layer](#46-messaging-layer)
  - [4.7 AI Layer](#47-ai-layer)
  - [4.8 Worker Layer](#48-worker-layer)
  - [4.9 Scheduler Layer](#49-scheduler-layer)
  - [4.10 Notification Layer](#410-notification-layer)
  - [Layer Interaction Diagram](#layer-interaction-diagram)
- [Section 5: Database Design](#section-5-database-design)
  - [5.1 Design Principles](#51-design-principles)
  - [5.2 User & Auth Tables](#52-user--auth-tables)
  - [5.3 Document Processing Tables](#53-document-processing-tables)
  - [5.4 Tool Tables](#54-tool-tables)
  - [5.5 SEO Tables](#55-seo-tables)
  - [5.6 AI Tables](#56-ai-tables)
  - [5.7 CMS Tables](#57-cms-tables)
  - [5.8 Notification Tables](#58-notification-tables)
  - [5.9 Scheduling Tables](#59-scheduling-tables)
  - [5.10 Billing Tables](#510-billing-tables)
  - [5.11 System Tables](#511-system-tables)
  - [5.12 Entity Relationship Diagram](#512-entity-relationship-diagram)
  - [5.13 Migration Strategy](#513-migration-strategy)

---

# Section 4: Backend Architecture

The backend is designed as a **Modular Monolith** with 10 distinct layers. Each layer has a single responsibility, communicates only with adjacent layers via well-defined interfaces, and can be independently tested. This architecture enables future extraction into microservices without refactoring the core domain logic.

> [!IMPORTANT]
> **Dependency Rule**: Dependencies flow strictly **inward**. The Domain Layer has ZERO external dependencies. Infrastructure adapts to the domain — never the other way around.

```
Outer → Inner:
  API → Application → Domain ← Infrastructure
  Workers → Application → Domain ← Infrastructure
  Schedulers → Application → Domain ← Infrastructure
```

---

## 4.1 API Layer

The API Layer is the outermost boundary of the system, responsible for HTTP protocol handling, request validation, authentication, and routing. It is deliberately kept **thin** — no business logic resides here.

### Framework: Fastify

Fastify was selected over Express for the following reasons:

| Criteria          | Fastify                        | Express                     |
|-------------------|--------------------------------|-----------------------------|
| Throughput        | ~78,000 req/s (hello world)    | ~15,000 req/s               |
| Schema validation | Built-in (JSON Schema / Ajv)   | Requires middleware          |
| Serialization     | Fast JSON serialization        | Manual                      |
| Plugin system     | Encapsulated, scoped           | Global middleware chain      |
| TypeScript        | First-class support            | Community typings            |
| Logging           | Built-in pino (structured)     | Requires morgan/winston      |

### Middleware Pipeline

Every inbound request passes through a deterministic middleware pipeline. Order matters — each stage can short-circuit the request:

```
┌─────────────────────────────────────────────────────────────────┐
│  INBOUND REQUEST                                                │
├─────────────────────────────────────────────────────────────────┤
│  1. CORS Filter         → Validate origin, set headers          │
│  2. Request ID          → Generate X-Request-Id (UUIDv7)        │
│  3. Logger              → Structured log with requestId, method  │
│  4. Auth Guard          → Verify JWT / API key, attach user ctx  │
│  5. Rate Limiter        → Token bucket per user + IP (Redis)     │
│  6. Schema Validator    → Validate body/params/query (Ajv/Zod)   │
│  7. Controller          → Invoke use case, return result         │
│  8. Serializer          → Transform response via class-transform │
│  9. Error Handler       → Catch, normalize errors to RFC 7807    │
└─────────────────────────────────────────────────────────────────┘
```

### Route Structure

All routes follow a consistent, versioned URL pattern:

```
/api/v1/{domain}/{resource}
/api/v1/{domain}/{resource}/{id}
/api/v1/{domain}/{resource}/{id}/{sub-resource}
```

**Examples:**

| Method | Path                                      | Description                   |
|--------|-------------------------------------------|-------------------------------|
| POST   | `/api/v1/documents/upload`                | Upload a document             |
| GET    | `/api/v1/documents/:id`                   | Get document by ID            |
| GET    | `/api/v1/documents/:id/results`           | Get processing results        |
| POST   | `/api/v1/seo/audits`                      | Trigger SEO audit             |
| GET    | `/api/v1/seo/keywords?url=...`            | Get keyword rankings          |
| POST   | `/api/v1/ai/generate`                     | Generate AI content           |
| GET    | `/api/v1/billing/usage`                   | Get usage quotas              |
| POST   | `/api/v1/auth/login`                      | Authenticate user             |
| POST   | `/api/v1/auth/refresh`                    | Refresh access token          |
| DELETE | `/api/v1/auth/sessions/:id`               | Revoke session                |

### Content Negotiation

- **Primary**: `application/json` — all standard API requests and responses
- **Uploads**: `multipart/form-data` — document and image uploads (max 50MB)
- **Streaming**: `text/event-stream` — SSE for real-time job progress
- **Downloads**: `application/octet-stream` — signed URL redirect for file downloads

### API Versioning Strategy

| Strategy   | Implementation                                                  |
|------------|-----------------------------------------------------------------|
| URL-based  | `/api/v1/...`, `/api/v2/...` — primary strategy                |
| Header     | `X-API-Version: 2` — optional override for testing             |
| Sunset     | `Sunset: Sat, 01 Jan 2028 00:00:00 GMT` header on deprecated   |
| Migration  | v1 → v2 adapter layer translates old request shapes             |

### OpenAPI / Swagger Auto-Generation

- Fastify's `@fastify/swagger` plugin generates OpenAPI 3.1 spec from route schemas
- Served at `/api/docs` (Swagger UI) and `/api/docs/json` (raw spec)
- CI validates that spec matches implementation (contract testing)
- SDK generation: `openapi-typescript-codegen` produces typed client for frontend

### Request/Response Serialization

```typescript
// class-transformer + class-validator pattern
class CreateDocumentRequest {
  @IsString() @MaxLength(255)
  filename: string;

  @IsEnum(MimeType)
  mimeType: MimeType;

  @IsOptional() @IsObject()
  metadata?: Record<string, unknown>;
}

class DocumentResponse {
  @Expose() id: string;
  @Expose() filename: string;
  @Expose() status: DocumentStatus;
  @Expose() @Transform(({ value }) => value?.toISOString())
  createdAt: Date;
  @Exclude() internalField: string; // never serialized
}
```

### Error Response Format (RFC 7807)

All errors conform to [RFC 7807 Problem Details](https://www.rfc-editor.org/rfc/rfc7807):

```json
{
  "type": "https://aniket.dev/errors/rate-limit-exceeded",
  "title": "Rate Limit Exceeded",
  "status": 429,
  "detail": "You have exceeded the 100 requests/min limit for your plan.",
  "instance": "/api/v1/documents/upload",
  "requestId": "01912345-6789-7abc-def0-123456789abc",
  "retryAfter": 30
}
```

---

## 4.2 Application Layer

The Application Layer orchestrates domain logic. It knows **what** to do (use cases) but delegates **how** to the Domain and Infrastructure layers. This layer enforces the CQRS-lite pattern, transaction boundaries, and cross-cutting concerns.

### CQRS-Lite Pattern

Commands (writes) and queries (reads) are separated into distinct handler classes, but both operate against the **same PostgreSQL database**. This gives us organizational clarity without the operational complexity of full CQRS with event sourcing.

```
┌─────────────────────────────────────────────────┐
│              Application Layer                   │
├────────────────────┬────────────────────────────┤
│   Command Side     │      Query Side             │
├────────────────────┼────────────────────────────┤
│ CreateDocumentCmd  │  GetDocumentQuery           │
│ RunSeoAuditCmd     │  ListDocumentsQuery         │
│ GenerateContentCmd │  GetKeywordRankingsQuery    │
│ UpdateProfileCmd   │  GetUsageStatsQuery         │
│ CancelJobCmd       │  SearchDocumentsQuery       │
├────────────────────┼────────────────────────────┤
│  Writes to PRIMARY │  Reads from READ REPLICA    │
│  Raises domain     │  Returns DTOs directly      │
│  events            │  No domain events            │
│  Validates via     │  Optimized projections       │
│  aggregates        │                              │
└────────────────────┴────────────────────────────┘
```

### Use Case Pattern

Each use case is a single class with a single `execute()` method. This enforces the Single Responsibility Principle and makes the system trivially navigable.

```typescript
// One class per use case, one public method
@Injectable()
export class CreateDocumentUseCase {
  constructor(
    private readonly documentRepo: IDocumentRepository,
    private readonly storageService: IStorageService,
    private readonly eventBus: IEventBus,
    private readonly unitOfWork: IUnitOfWork,
  ) {}

  @Logged()
  @Authorized('documents:create')
  @Validated()
  @Timed()
  async execute(command: CreateDocumentCommand): Promise<DocumentResult> {
    return this.unitOfWork.execute(async (tx) => {
      // 1. Domain logic
      const document = Document.create({
        userId: command.userId,
        filename: command.filename,
        mimeType: command.mimeType,
      });

      // 2. Persist via repository
      await this.documentRepo.save(document, tx);

      // 3. Upload file to storage
      const uploadUrl = await this.storageService.generateUploadUrl(
        document.id,
        command.mimeType,
      );

      // 4. Dispatch domain events
      await this.eventBus.publishAll(document.domainEvents);

      return DocumentResult.from(document, uploadUrl);
    });
  }
}
```

### Transaction Management via Unit of Work

The Unit of Work pattern wraps multiple repository operations in a single database transaction, ensuring atomicity:

```typescript
interface IUnitOfWork {
  execute<T>(work: (tx: Transaction) => Promise<T>): Promise<T>;
}

// Implementation wraps Knex transaction
class KnexUnitOfWork implements IUnitOfWork {
  constructor(private readonly knex: Knex) {}

  async execute<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.knex.transaction(async (trx) => {
      try {
        const result = await work(trx);
        // Commit happens automatically on success
        return result;
      } catch (error) {
        // Rollback happens automatically on error
        throw error;
      }
    });
  }
}
```

### Cross-Cutting Decorators

Decorators provide clean, composable cross-cutting concerns without polluting business logic:

| Decorator      | Responsibility                                                          |
|----------------|-------------------------------------------------------------------------|
| `@Logged`      | Structured log entry/exit with timing, errors, and correlation ID       |
| `@Cached`      | Check Redis before execution; cache result with configurable TTL        |
| `@Authorized`  | Verify user has required permission(s) before execution                 |
| `@Validated`   | Run Zod/class-validator on input command/query DTO                      |
| `@Timed`       | Record execution duration as histogram metric (Prometheus)              |
| `@Retryable`   | Retry on transient failures with configurable backoff                   |
| `@RateLimit`   | Per-user rate limiting for expensive operations                         |

### Dependency Injection

We use **tsyringe** for its simplicity and decorator-based registration:

```typescript
// Registration (composition root)
container.register<IDocumentRepository>(TOKENS.DocumentRepo, {
  useClass: PostgresDocumentRepository,
});
container.register<IStorageService>(TOKENS.Storage, {
  useClass: GcsStorageService,
});
container.register<IEventBus>(TOKENS.EventBus, {
  useClass: isProduction ? PubSubEventBus : InMemoryEventBus,
});
```

---

## 4.3 Domain Layer

The Domain Layer is the **heart** of the system. It contains all business rules, entity behaviors, value objects, and domain events. It has **ZERO dependencies** on any framework, database, or infrastructure library.

> [!CAUTION]
> **Absolute Rule**: No imports from `fastify`, `knex`, `ioredis`, `@google-cloud/*`, or any infrastructure package are permitted in this layer. Violations are caught by ESLint's `import/no-restricted-paths` rule and CI will fail.

### Rich Entity Models

Entities encapsulate both data and behavior. They are never anemic data bags:

```typescript
export class Document extends AggregateRoot {
  private constructor(
    public readonly id: DocumentId,
    public readonly userId: UserId,
    private _filename: Filename,
    private _mimeType: MimeType,
    private _status: DocumentStatus,
    private _metadata: DocumentMetadata,
    private _version: number,
    private _deletedAt: Date | null,
    public readonly createdAt: Date,
    private _updatedAt: Date,
  ) {
    super();
  }

  static create(props: CreateDocumentProps): Document {
    const doc = new Document(
      DocumentId.generate(),
      props.userId,
      Filename.create(props.filename),
      MimeType.create(props.mimeType),
      DocumentStatus.PENDING,
      DocumentMetadata.empty(),
      1,
      null,
      new Date(),
      new Date(),
    );
    doc.addDomainEvent(new DocumentCreatedEvent(doc.id, doc.userId));
    return doc;
  }

  startProcessing(): void {
    this.guardNotDeleted();
    if (!this._status.canTransitionTo(DocumentStatus.PROCESSING)) {
      throw new InvalidStatusTransitionError(this._status, DocumentStatus.PROCESSING);
    }
    this._status = DocumentStatus.PROCESSING;
    this._updatedAt = new Date();
    this.addDomainEvent(new DocumentProcessingStartedEvent(this.id));
  }

  completeProcessing(resultUrl: string): void {
    this.guardNotDeleted();
    this._status = DocumentStatus.COMPLETED;
    this._metadata = this._metadata.withResult(resultUrl);
    this._updatedAt = new Date();
    this.addDomainEvent(new DocumentProcessingCompletedEvent(this.id, resultUrl));
  }

  softDelete(): void {
    if (this._deletedAt) throw new AlreadyDeletedError(this.id);
    this._deletedAt = new Date();
    this._updatedAt = new Date();
    this.addDomainEvent(new DocumentDeletedEvent(this.id));
  }

  private guardNotDeleted(): void {
    if (this._deletedAt) throw new EntityDeletedException('Document', this.id.value);
  }

  get version(): number { return this._version; }
  incrementVersion(): void { this._version += 1; }
}
```

### Value Objects

Value objects are immutable, compared by value, and validate their invariants in the constructor:

```typescript
export class Filename {
  private static readonly MAX_LENGTH = 255;
  private static readonly FORBIDDEN_CHARS = /[<>:"/\\|?*\x00-\x1f]/;

  private constructor(public readonly value: string) {}

  static create(value: string): Filename {
    if (!value || value.trim().length === 0) {
      throw new InvalidFilenameError('Filename cannot be empty');
    }
    if (value.length > Filename.MAX_LENGTH) {
      throw new InvalidFilenameError(`Filename exceeds ${Filename.MAX_LENGTH} characters`);
    }
    if (Filename.FORBIDDEN_CHARS.test(value)) {
      throw new InvalidFilenameError('Filename contains forbidden characters');
    }
    return new Filename(value.trim());
  }

  equals(other: Filename): boolean {
    return this.value === other.value;
  }

  get extension(): string {
    const parts = this.value.split('.');
    return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
  }
}

export class Email {
  private static readonly PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  private constructor(public readonly value: string) {}

  static create(value: string): Email {
    const normalized = value.toLowerCase().trim();
    if (!Email.PATTERN.test(normalized)) {
      throw new InvalidEmailError(value);
    }
    return new Email(normalized);
  }

  equals(other: Email): boolean {
    return this.value === other.value;
  }
}
```

### Domain Events

Domain events are raised within aggregates and dispatched **after** successful persistence, ensuring consistency:

```typescript
// Event definition
export class DocumentCreatedEvent extends DomainEvent {
  readonly type = 'document.created';
  constructor(
    public readonly documentId: DocumentId,
    public readonly userId: UserId,
  ) {
    super();
  }
}

// Aggregate base class
export abstract class AggregateRoot {
  private _domainEvents: DomainEvent[] = [];

  protected addDomainEvent(event: DomainEvent): void {
    this._domainEvents.push(event);
  }

  get domainEvents(): ReadonlyArray<DomainEvent> {
    return [...this._domainEvents];
  }

  clearDomainEvents(): void {
    this._domainEvents = [];
  }
}
```

### Domain Services

For logic that spans multiple aggregates but doesn't naturally belong to any single entity:

```typescript
export class DocumentProcessingDomainService {
  canUserProcessDocument(user: User, document: Document, tool: Tool): boolean {
    if (!user.hasPermission(`tools:${tool.slug}:execute`)) return false;
    if (!user.quota.hasRemainingCapacity(tool.resourceType)) return false;
    if (!tool.supportsType(document.mimeType)) return false;
    return true;
  }

  calculateProcessingPriority(user: User, document: Document): Priority {
    if (user.plan === Plan.ENTERPRISE) return Priority.HIGH;
    if (document.sizeBytes < 1_000_000) return Priority.NORMAL;
    return Priority.LOW;
  }
}
```

---

## 4.4 Infrastructure Layer

The Infrastructure Layer contains concrete implementations of all interfaces defined in the Domain and Application layers. It adapts external systems (databases, caches, cloud services, APIs) to the internal port definitions.

### PostgreSQL Adapter

```typescript
// Knex.js query builder + raw SQL for complex queries
export class PostgresDocumentRepository implements IDocumentRepository {
  constructor(private readonly knex: Knex) {}

  async findById(id: DocumentId, tx?: Transaction): Promise<Document | null> {
    const row = await (tx || this.knex)('documents')
      .where({ id: id.value, deleted_at: null })
      .first();
    return row ? DocumentMapper.toDomain(row) : null;
  }

  async save(document: Document, tx: Transaction): Promise<void> {
    const data = DocumentMapper.toPersistence(document);
    await tx('documents')
      .insert(data)
      .onConflict('id')
      .merge({
        ...data,
        version: this.knex.raw('documents.version + 1'),
      })
      .where('documents.version', document.version); // Optimistic lock

    document.incrementVersion();
  }

  async findByUserId(
    userId: UserId,
    opts: PaginationOptions,
  ): Promise<PaginatedResult<Document>> {
    const query = this.knex('documents')
      .where({ user_id: userId.value, deleted_at: null })
      .orderBy('created_at', 'desc');

    return paginate(query, opts, DocumentMapper.toDomain);
  }
}
```

### Redis Adapter

```typescript
// ioredis for cache + rate limiting + distributed locking
export class RedisAdapter {
  constructor(private readonly redis: Redis) {}

  // Cache
  async get<T>(key: string): Promise<T | null> {
    const data = await this.redis.get(key);
    return data ? JSON.parse(data) : null;
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.redis.setex(key, ttlSeconds, JSON.stringify(value));
  }

  async invalidatePattern(pattern: string): Promise<void> {
    const keys = await this.redis.keys(pattern);
    if (keys.length > 0) await this.redis.del(...keys);
  }

  // Rate limiting (sliding window)
  async checkRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const windowStart = now - windowMs;
    const pipeline = this.redis.pipeline();
    pipeline.zremrangebyscore(key, 0, windowStart);
    pipeline.zadd(key, now.toString(), `${now}-${Math.random()}`);
    pipeline.zcard(key);
    pipeline.pexpire(key, windowMs);
    const results = await pipeline.exec();
    const count = results![2][1] as number;
    return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetMs: windowMs };
  }

  // Distributed lock (Redlock pattern)
  async acquireLock(resource: string, ttlMs: number): Promise<Lock | null> {
    const token = crypto.randomUUID();
    const acquired = await this.redis.set(
      `lock:${resource}`, token, 'PX', ttlMs, 'NX',
    );
    return acquired ? { resource, token, expiresAt: Date.now() + ttlMs } : null;
  }

  async releaseLock(lock: Lock): Promise<void> {
    const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else return 0 end
    `;
    await this.redis.eval(script, 1, `lock:${lock.resource}`, lock.token);
  }
}
```

### Cloud Storage Adapter

```typescript
export class GcsStorageAdapter implements IStorageService {
  private readonly bucket: Bucket;

  constructor(private readonly storage: Storage, bucketName: string) {
    this.bucket = storage.bucket(bucketName);
  }

  async generateUploadUrl(key: string, contentType: string): Promise<string> {
    const [url] = await this.bucket.file(key).getSignedUrl({
      version: 'v4',
      action: 'write',
      expires: Date.now() + 15 * 60 * 1000, // 15 minutes
      contentType,
    });
    return url;
  }

  async generateDownloadUrl(key: string, expiresInMs: number): Promise<string> {
    const [url] = await this.bucket.file(key).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInMs,
    });
    return url;
  }

  async deleteFile(key: string): Promise<void> {
    await this.bucket.file(key).delete({ ignoreNotFound: true });
  }
}
```

### External API Clients

| Client                | Purpose                          | Auth                | Rate Limit      |
|-----------------------|----------------------------------|---------------------|-----------------|
| Google Search Console | Keyword rankings, crawl data     | OAuth 2.0 (service) | 200 req/min     |
| OpenAI                | GPT-4o content generation        | API key (Bearer)    | Tier-based TPM  |
| Google Gemini         | Gemini Pro analysis              | API key             | 60 req/min      |
| Anthropic Claude      | Claude 3.5 content generation    | API key (x-api-key) | 1000 req/min    |
| SendGrid              | Transactional email              | API key (Bearer)    | 600 req/min     |

---

## 4.5 Persistence Layer

The Persistence Layer defines how data is stored, retrieved, and kept consistent across the system.

### Repository Pattern

```
┌───────────────────────────┐     ┌────────────────────────────────┐
│   Domain Layer            │     │   Infrastructure Layer          │
│                           │     │                                 │
│  IDocumentRepository      │◄────│  PostgresDocumentRepository    │
│  IUserRepository          │◄────│  PostgresUserRepository        │
│  ISeoAuditRepository      │◄────│  PostgresSeoAuditRepository    │
│  IKeywordRankingRepository│◄────│  PostgresKeywordRankingRepo    │
│  IAiPromptRepository      │◄────│  PostgresAiPromptRepository    │
│                           │     │                                 │
│  (interfaces only)        │     │  (concrete implementations)     │
└───────────────────────────┘     └────────────────────────────────┘
```

### Read Replicas

Heavy read workloads are directed to PostgreSQL read replicas:

```typescript
class DatabaseConnectionManager {
  private readonly primary: Knex;   // Cloud SQL Primary
  private readonly replica: Knex;   // Cloud SQL Read Replica

  forWrite(): Knex { return this.primary; }
  forRead(): Knex { return this.replica; }
}
```

- **Writes**: Always go to the primary instance
- **Reads**: Directed to read replica(s) for queries, dashboards, reports
- **Replication lag**: Monitored; queries requiring strong consistency use primary

### Migration Strategy

- **Forward-only**: Migrations are never modified after deployment
- **Rollback scripts**: Each migration has a companion `down` script
- **CI validation**: Migrations are tested against a clean database in CI
- **Zero-downtime**: Additive changes first, then backfill, then drop old columns
- **Tool**: Knex.js built-in migration runner (`knex migrate:latest`)

---

## 4.6 Messaging Layer

The Messaging Layer provides reliable, asynchronous event-driven communication between bounded contexts.

### Event Bus Abstraction

```typescript
interface IEventBus {
  publish(event: DomainEvent): Promise<void>;
  publishAll(events: ReadonlyArray<DomainEvent>): Promise<void>;
  subscribe(eventType: string, handler: IEventHandler): void;
}

// Dev: synchronous, in-process
class InMemoryEventBus implements IEventBus { /* ... */ }

// Prod: Google Cloud Pub/Sub
class PubSubEventBus implements IEventBus { /* ... */ }
```

### Outbox Pattern

To guarantee **exactly-once** event delivery even if the application crashes between persisting data and publishing an event:

```
┌──────────────────────────────────────────────────────────────┐
│  Transaction Boundary                                         │
│  ┌────────────────────┐  ┌────────────────────────────────┐  │
│  │  1. Save Entity     │  │  2. Insert into outbox table   │  │
│  │     (documents)     │  │     (status = 'PENDING')       │  │
│  └────────────────────┘  └────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
                            │
                  ┌─────────▼─────────┐
                  │  Outbox Poller     │ (runs every 5 seconds)
                  │  SELECT * FROM     │
                  │  outbox WHERE      │
                  │  status='PENDING'  │
                  └─────────┬─────────┘
                            │
                  ┌─────────▼─────────┐
                  │  Publish to        │
                  │  Pub/Sub Topic     │
                  └─────────┬─────────┘
                            │
                  ┌─────────▼─────────┐
                  │  UPDATE outbox     │
                  │  SET status =      │
                  │  'PUBLISHED'       │
                  └───────────────────┘
```

### Message Envelope

Every event published through the system conforms to a standard envelope:

```typescript
interface MessageEnvelope<T = unknown> {
  id: string;                // UUIDv7 — globally unique event ID
  type: string;              // e.g., 'document.created'
  version: number;           // Schema version for evolution
  timestamp: string;         // ISO 8601
  correlationId: string;     // Traces related operations
  causationId: string;       // The event that caused this event
  source: string;            // Originating service/module
  data: T;                   // Event-specific payload
}
```

### Idempotency

Consumers track processed events to prevent duplicate handling:

```sql
-- Before processing, check:
INSERT INTO processed_events (event_id, consumer_id, processed_at)
VALUES ($1, $2, NOW())
ON CONFLICT (event_id, consumer_id) DO NOTHING
RETURNING event_id;

-- If no row returned, event was already processed — skip
```

### Dead Letter Handling

```
Failed Message (after max retries)
  → DLQ Topic (dead-letter-{original-topic})
    → DLQ Consumer writes to dead_letter_jobs table
      → Cloud Monitoring alert fires
        → On-call engineer investigates
          → Manual replay via admin API
```

---

## 4.7 AI Layer

The AI Layer abstracts all LLM interactions behind a provider-agnostic interface, enabling model switching, cost optimization, and quality monitoring.

### Provider Abstraction

```typescript
interface ILLMProvider {
  readonly name: string;
  readonly models: string[];

  generate(request: LLMRequest): Promise<LLMResponse>;
  generateStream(request: LLMRequest): AsyncIterable<LLMChunk>;
  estimateCost(model: string, inputTokens: number, outputTokens: number): number;
}

// Implementations
class OpenAIProvider implements ILLMProvider { /* GPT-4o, GPT-4o-mini */ }
class GeminiProvider implements ILLMProvider { /* Gemini 1.5 Pro, Flash */ }
class ClaudeProvider implements ILLMProvider { /* Claude 3.5 Sonnet, Haiku */ }
```

### Prompt Template Engine

Prompts are versioned and stored in the database, allowing runtime updates without deployments:

```typescript
class PromptTemplateEngine {
  async render(promptName: string, variables: Record<string, unknown>): Promise<string> {
    const template = await this.promptRepo.findActiveByName(promptName);
    if (!template) throw new PromptNotFoundError(promptName);

    // Handlebars-style interpolation
    return Handlebars.compile(template.template)(variables);
  }
}

// Example template in DB:
// name: 'seo-meta-description'
// template: 'Write an SEO-optimized meta description for: {{pageTitle}}. 
//            Target keyword: {{keyword}}. Max 155 characters.'
// model: 'gpt-4o-mini'
// version: 3
```

### Response Parser

LLM outputs are validated against Zod schemas to ensure structured, reliable data:

```typescript
const SeoAnalysisSchema = z.object({
  score: z.number().min(0).max(100),
  issues: z.array(z.object({
    type: z.enum(['critical', 'warning', 'info']),
    message: z.string(),
    recommendation: z.string(),
  })),
  keywords: z.array(z.string()),
});

class LLMResponseParser {
  parse<T>(response: string, schema: z.ZodSchema<T>): T {
    const json = this.extractJSON(response);
    return schema.parse(json); // Throws ZodError if invalid
  }
}
```

### Cost Tracker

```typescript
class AICostTracker {
  async trackUsage(params: {
    userId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  }): Promise<void> {
    // 1. Insert into ai_responses for per-request tracking
    await this.aiResponseRepo.save(params);

    // 2. Upsert into ai_cost_tracking for daily aggregation
    await this.costTrackingRepo.incrementDailyUsage(
      params.userId, params.model, 
      params.inputTokens + params.outputTokens,
      params.costUsd,
    );

    // 3. Check budget threshold
    const monthlySpend = await this.costTrackingRepo.getMonthlySpend(params.userId);
    if (monthlySpend > params.budgetLimit * 0.8) {
      await this.eventBus.publish(new BudgetThresholdReachedEvent(params.userId, monthlySpend));
    }
  }
}
```

### Model Router

The model router selects the most cost-effective model that meets quality requirements:

```typescript
class ModelRouter {
  private readonly routingRules: Map<TaskType, ModelPreference[]> = new Map([
    [TaskType.META_DESCRIPTION, [
      { model: 'gpt-4o-mini', maxTokens: 200, costPer1k: 0.00015 },
      { model: 'gemini-1.5-flash', maxTokens: 200, costPer1k: 0.00010 },
    ]],
    [TaskType.FULL_ARTICLE, [
      { model: 'gpt-4o', maxTokens: 4096, costPer1k: 0.005 },
      { model: 'claude-3.5-sonnet', maxTokens: 4096, costPer1k: 0.003 },
    ]],
    [TaskType.IMAGE_ALT_TEXT, [
      { model: 'gemini-1.5-flash', maxTokens: 100, costPer1k: 0.00010 },
    ]],
  ]);

  selectModel(taskType: TaskType): ModelPreference {
    const preferences = this.routingRules.get(taskType);
    if (!preferences?.length) throw new NoModelAvailableError(taskType);
    // Select cheapest available model
    return preferences.sort((a, b) => a.costPer1k - b.costPer1k)[0];
  }
}
```

---

## 4.8 Worker Layer

The Worker Layer handles all background processing via BullMQ job queues backed by Redis.

### Worker Architecture

```typescript
// Each worker type has its own queue and concurrency settings
const workerConfig: WorkerConfig[] = [
  { name: 'image-processing',    concurrency: 5,  queue: 'image-jobs' },
  { name: 'pdf-processing',      concurrency: 3,  queue: 'pdf-jobs' },
  { name: 'ocr-processing',      concurrency: 2,  queue: 'ocr-jobs' },
  { name: 'ai-generation',       concurrency: 10, queue: 'ai-jobs' },
  { name: 'notification-sender', concurrency: 5,  queue: 'notification-jobs' },
  { name: 'seo-crawler',         concurrency: 3,  queue: 'seo-jobs' },
];
```

### Retry Strategy

All workers use exponential backoff with jitter:

```typescript
const defaultJobOptions: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 1000, // 1s → 2s → 4s → 8s → 16s
  },
  removeOnComplete: { age: 86400, count: 1000 }, // Keep 24h or 1000 jobs
  removeOnFail: false, // Keep failed jobs for inspection
};
```

### Dead Letter Queue

```typescript
// After max retries, move to DLQ
worker.on('failed', async (job, err) => {
  if (job && job.attemptsMade >= job.opts.attempts!) {
    await this.knex('dead_letter_jobs').insert({
      id: crypto.randomUUID(),
      original_job_id: job.id,
      queue: job.queueName,
      data: JSON.stringify(job.data),
      error: err.message,
      stack_trace: err.stack,
      failed_at: new Date(),
    });
    await this.alertService.sendAlert({
      severity: 'high',
      title: `Job permanently failed: ${job.name}`,
      details: { jobId: job.id, queue: job.queueName, error: err.message },
    });
  }
});
```

---

## 4.9 Scheduler Layer

The Scheduler Layer manages recurring and time-based jobs using **Cloud Scheduler → Cloud Run** triggers with distributed locking to prevent duplicate execution.

### Scheduled Jobs

| Job Name           | Schedule   | Endpoint                          | Description                       |
|--------------------|------------|-----------------------------------|-----------------------------------|
| SEO Audit          | Daily 2am  | `POST /api/internal/jobs/seo`     | Run scheduled SEO audits          |
| Keyword Sync       | Every 6h   | `POST /api/internal/jobs/keywords`| Sync Google Search Console data   |
| Analytics Ingest   | Every 1h   | `POST /api/internal/jobs/analytics`| Pull analytics data              |
| Cleanup            | Daily 3am  | `POST /api/internal/jobs/cleanup` | Purge expired data, temp files    |
| Report Generation  | Weekly Mon | `POST /api/internal/jobs/reports` | Generate weekly summary reports   |
| Outbox Poller      | Every 5s   | Internal (in-process)             | Publish pending outbox events     |
| Quota Reset        | Monthly 1st| `POST /api/internal/jobs/quotas`  | Reset monthly usage quotas        |

### Distributed Locking

```typescript
class ScheduledJobRunner {
  async runWithLock(jobName: string, handler: () => Promise<void>): Promise<void> {
    const lock = await this.redis.acquireLock(`scheduler:${jobName}`, 30 * 60 * 1000);
    if (!lock) {
      this.logger.info(`Job ${jobName} already running on another instance, skipping`);
      return;
    }

    try {
      await this.updateJobStatus(jobName, 'RUNNING');
      await handler();
      await this.updateJobStatus(jobName, 'COMPLETED');
    } catch (error) {
      await this.updateJobStatus(jobName, 'FAILED', error);
      throw error;
    } finally {
      await this.redis.releaseLock(lock);
    }
  }
}
```

### Job State Machine

```
  SCHEDULED ──────► RUNNING ──────► COMPLETED
                       │
                       └──────────► FAILED
                                       │
                                       └──► SCHEDULED (next occurrence)
```

---

## 4.10 Notification Layer

The Notification Layer manages multi-channel delivery of notifications with user preferences, templating, and delivery tracking.

### Channels

| Channel   | Implementation       | Use Cases                              |
|-----------|----------------------|----------------------------------------|
| Email     | SendGrid API         | Welcome, reports, alerts, invoices     |
| Push      | Firebase Cloud Msg   | Job completion, new rankings           |
| Webhook   | HTTP POST + HMAC     | API integrations, automation triggers  |
| In-App    | WebSocket/SSE        | Real-time job progress, alerts         |

### Notification Flow

```
┌──────────────┐     ┌──────────────┐     ┌────────────────────┐
│ Domain Event │────►│ Notification │────►│ Check User Prefs   │
│ (published)  │     │ Handler      │     │ (per type/channel) │
└──────────────┘     └──────────────┘     └─────────┬──────────┘
                                                     │
                                          ┌──────────▼──────────┐
                                          │  For each enabled   │
                                          │  channel:           │
                                          ├─────────────────────┤
                                          │  1. Render template │
                                          │  2. Enqueue job     │
                                          │  3. Track delivery  │
                                          └─────────────────────┘
```

### Template Engine

```typescript
class NotificationTemplateEngine {
  async render(type: NotificationType, channel: Channel, data: Record<string, unknown>): Promise<RenderedNotification> {
    const template = await this.templateRepo.findByTypeAndChannel(type, channel);
    return {
      title: Handlebars.compile(template.titleTemplate)(data),
      body: Handlebars.compile(template.bodyTemplate)(data),
      data: template.includeData ? data : undefined,
    };
  }
}
```

### Webhook Security

Outbound webhooks are secured with HMAC-SHA256 signatures:

```typescript
class WebhookSender {
  async send(url: string, payload: unknown, secret: string): Promise<void> {
    const body = JSON.stringify(payload);
    const signature = crypto
      .createHmac('sha256', secret)
      .update(body)
      .digest('hex');

    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Signature': `sha256=${signature}`,
        'X-Webhook-Timestamp': Date.now().toString(),
      },
      body,
    });
  }
}
```

---

## Layer Interaction Diagram

```mermaid
graph TB
    subgraph External["External Clients"]
        Browser["Browser / SPA"]
        Mobile["Mobile App"]
        ExtAPI["External APIs"]
    end

    subgraph API["4.1 API Layer"]
        Fastify["Fastify Server"]
        MW["Middleware Pipeline"]
        Routes["Route Controllers"]
    end

    subgraph App["4.2 Application Layer"]
        Commands["Command Handlers"]
        Queries["Query Handlers"]
        UseCases["Use Cases"]
        UoW["Unit of Work"]
    end

    subgraph Domain["4.3 Domain Layer"]
        Entities["Entities & Aggregates"]
        VOs["Value Objects"]
        DomEvents["Domain Events"]
        DomServices["Domain Services"]
        RepoInterfaces["Repository Interfaces"]
    end

    subgraph Infra["4.4 Infrastructure Layer"]
        PgAdapter["PostgreSQL Adapter"]
        RedisAdapter["Redis Adapter"]
        GcsAdapter["GCS Adapter"]
        PubSubAdapter["Pub/Sub Adapter"]
        ExtClients["External API Clients"]
    end

    subgraph Persist["4.5 Persistence Layer"]
        Repos["Repository Implementations"]
        Migrations["Migrations"]
        ReadReplica["Read Replicas"]
    end

    subgraph Msg["4.6 Messaging Layer"]
        EventBus["Event Bus"]
        Outbox["Outbox Pattern"]
        DLQ["Dead Letter Queue"]
    end

    subgraph AI["4.7 AI Layer"]
        LLMRouter["Model Router"]
        Providers["LLM Providers"]
        PromptEngine["Prompt Engine"]
        CostTracker["Cost Tracker"]
    end

    subgraph Workers["4.8 Worker Layer"]
        BullMQ["BullMQ Queues"]
        ImgWorker["Image Worker"]
        PdfWorker["PDF Worker"]
        AiWorker["AI Worker"]
    end

    subgraph Sched["4.9 Scheduler Layer"]
        CloudSched["Cloud Scheduler"]
        JobRunner["Job Runner"]
        DistLock["Distributed Lock"]
    end

    subgraph Notif["4.10 Notification Layer"]
        NotifHandler["Notification Handler"]
        EmailCh["Email (SendGrid)"]
        PushCh["Push (FCM)"]
        WebhookCh["Webhook"]
        InAppCh["In-App (SSE)"]
    end

    Browser --> Fastify
    Mobile --> Fastify
    ExtAPI --> Fastify

    Fastify --> MW --> Routes
    Routes --> Commands & Queries
    Commands --> UseCases --> Entities
    Queries --> ReadReplica
    UseCases --> UoW --> Repos
    Repos --> PgAdapter
    UseCases --> GcsAdapter
    UseCases --> EventBus
    EventBus --> Outbox --> PubSubAdapter
    PubSubAdapter --> Workers
    PubSubAdapter --> NotifHandler
    BullMQ --> ImgWorker & PdfWorker & AiWorker
    AiWorker --> LLMRouter --> Providers
    Providers --> ExtClients
    PromptEngine --> Providers
    CostTracker --> PgAdapter
    CloudSched --> JobRunner --> DistLock --> RedisAdapter
    NotifHandler --> EmailCh & PushCh & WebhookCh & InAppCh
    DLQ --> PubSubAdapter

    RepoInterfaces -.->|implemented by| Repos

    style Domain fill:#1a1a2e,stroke:#e94560,stroke-width:3px,color:#fff
    style API fill:#16213e,stroke:#0f3460,stroke-width:2px,color:#fff
    style App fill:#16213e,stroke:#0f3460,stroke-width:2px,color:#fff
    style Infra fill:#0f3460,stroke:#533483,stroke-width:2px,color:#fff
    style Workers fill:#0f3460,stroke:#533483,stroke-width:2px,color:#fff
    style AI fill:#533483,stroke:#e94560,stroke-width:2px,color:#fff
```

---

# Section 5: Database Design

## 5.1 Design Principles

Every table in the Aniket.dev database adheres to these conventions:

| Convention              | Implementation                                                           |
|-------------------------|--------------------------------------------------------------------------|
| **Primary Keys**        | `UUID v7` (time-sortable) for all tables                                 |
| **Timestamps**          | `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` on every table           |
| **Soft Delete**         | `deleted_at TIMESTAMPTZ` on user-facing entities, filtered in queries    |
| **Optimistic Locking**  | `version INT NOT NULL DEFAULT 1` on mutable entities                     |
| **Audit Trail**         | All mutations logged to `audit_logs` via trigger or application code     |
| **Naming**              | `snake_case` for tables and columns                                      |
| **Foreign Keys**        | All relationships enforced with FK constraints + `ON DELETE` policies    |
| **Indexing**            | Indexes on all FK columns, query-driven composite indexes                |
| **Partitioning**        | Time-series tables partitioned by `RANGE(created_at)` monthly            |
| **Retention**           | `audit_logs` 90 days, `system_events` 30 days, `processing_jobs` 1 year |
| **Caching**             | Hot entities cached in Redis with TTL; invalidation on write             |

---

## 5.2 User & Auth Tables

### `users`

The core identity table for all platform users.

```sql
CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           VARCHAR(255) NOT NULL,
  password_hash   VARCHAR(255) NOT NULL,
  display_name    VARCHAR(100),
  avatar_url      VARCHAR(500),
  role            VARCHAR(20) NOT NULL DEFAULT 'user',
  email_verified_at TIMESTAMPTZ,
  last_login_at   TIMESTAMPTZ,
  version         INT NOT NULL DEFAULT 1,
  deleted_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT users_email_unique UNIQUE (email)
);

CREATE INDEX idx_users_email ON users (email) WHERE deleted_at IS NULL;
CREATE INDEX idx_users_role ON users (role) WHERE deleted_at IS NULL;
CREATE INDEX idx_users_created_at ON users (created_at DESC);
```

| Column            | Type           | Notes                                    |
|-------------------|----------------|------------------------------------------|
| `id`              | UUID PK        | UUIDv7, time-sortable                    |
| `email`           | VARCHAR(255)   | Unique, lowercase-normalized             |
| `password_hash`   | VARCHAR(255)   | bcrypt/argon2id hash                     |
| `display_name`    | VARCHAR(100)   | User-facing name                         |
| `avatar_url`      | VARCHAR(500)   | GCS signed URL or Gravatar               |
| `role`            | VARCHAR(20)    | Enum: `user`, `admin`, `super_admin`     |
| `email_verified_at`| TIMESTAMPTZ   | NULL = unverified                        |
| `last_login_at`   | TIMESTAMPTZ    | Updated on each successful login         |
| `version`         | INT            | Optimistic lock counter                  |
| `deleted_at`      | TIMESTAMPTZ    | Soft delete marker                       |

**Read pattern**: By email (login), by ID (profile). Cached in Redis with 5min TTL.
**Write pattern**: Low frequency — registration, profile updates.

---

### `api_keys`

API keys for programmatic access to the platform.

```sql
CREATE TABLE api_keys (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash        VARCHAR(255) NOT NULL,
  name            VARCHAR(100) NOT NULL,
  permissions     JSONB NOT NULL DEFAULT '[]',
  last_used_at    TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT api_keys_key_hash_unique UNIQUE (key_hash)
);

CREATE INDEX idx_api_keys_user_id ON api_keys (user_id);
CREATE INDEX idx_api_keys_key_hash ON api_keys (key_hash) WHERE revoked_at IS NULL;
```

| Column        | Type          | Notes                                         |
|---------------|---------------|-----------------------------------------------|
| `key_hash`    | VARCHAR(255)  | SHA-256 of the raw API key (never store raw)  |
| `permissions` | JSONB         | `["documents:read", "seo:write"]`             |
| `revoked_at`  | TIMESTAMPTZ   | Non-null = revoked                            |

**Read pattern**: By key_hash (every API request). Cached in Redis with 1min TTL.
**Write pattern**: Rare — create/revoke operations only.

---

### `sessions`

Active user sessions for JWT refresh token management.

```sql
CREATE TABLE sessions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash  VARCHAR(255) NOT NULL,
  ip_address          INET,
  user_agent          VARCHAR(500),
  expires_at          TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT sessions_refresh_token_unique UNIQUE (refresh_token_hash)
);

CREATE INDEX idx_sessions_user_id ON sessions (user_id);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);
```

**Retention**: Expired sessions cleaned up daily by the cleanup scheduler job.

---

### `roles`

Defines system roles and their permissions.

```sql
CREATE TABLE roles (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          VARCHAR(50) NOT NULL,
  description   VARCHAR(255),
  permissions   JSONB NOT NULL DEFAULT '[]',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT roles_name_unique UNIQUE (name)
);
```

| Default Roles | Permissions                                              |
|---------------|----------------------------------------------------------|
| `viewer`      | `["documents:read", "seo:read"]`                        |
| `user`        | `["documents:*", "seo:read", "ai:generate"]`            |
| `admin`       | `["*"]`                                                  |
| `super_admin` | `["*", "system:manage"]`                                 |

---

### `user_roles`

Many-to-many join table for users and roles.

```sql
CREATE TABLE user_roles (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id     UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  granted_by  UUID REFERENCES users(id) ON DELETE SET NULL,

  PRIMARY KEY (user_id, role_id)
);

CREATE INDEX idx_user_roles_role_id ON user_roles (role_id);
```

---

## 5.3 Document Processing Tables

### `documents`

Core table for all uploaded/processed documents.

```sql
CREATE TABLE documents (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename      VARCHAR(255) NOT NULL,
  original_url  VARCHAR(2048),
  mime_type     VARCHAR(100) NOT NULL,
  size_bytes    BIGINT NOT NULL DEFAULT 0,
  status        VARCHAR(20) NOT NULL DEFAULT 'pending',
  tool_id       UUID REFERENCES tools(id) ON DELETE SET NULL,
  metadata      JSONB NOT NULL DEFAULT '{}',
  version       INT NOT NULL DEFAULT 1,
  deleted_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_documents_user_created ON documents (user_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_documents_status ON documents (status) WHERE deleted_at IS NULL;
CREATE INDEX idx_documents_tool_id ON documents (tool_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_documents_mime_type ON documents (mime_type);
```

| Column        | Type          | Notes                                              |
|---------------|---------------|----------------------------------------------------|
| `status`      | VARCHAR(20)   | `pending`, `uploading`, `processing`, `completed`, `failed` |
| `tool_id`     | UUID FK       | Which tool processed this document                 |
| `metadata`    | JSONB         | `{ pages: 12, language: "en", ocrConfidence: 0.95 }` |
| `size_bytes`  | BIGINT        | Original file size — used for quota enforcement    |

**Read pattern**: By user_id + created_at (dashboard list), by ID (detail view). Cached 2min TTL.
**Write pattern**: Moderate — upload, status transitions, metadata updates.

---

### `processing_jobs`

Tracks individual processing operations on documents. **Partitioned monthly** for performance.

```sql
CREATE TABLE processing_jobs (
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  tool_id         UUID NOT NULL REFERENCES tools(id) ON DELETE RESTRICT,
  params          JSONB NOT NULL DEFAULT '{}',
  status          VARCHAR(20) NOT NULL DEFAULT 'queued',
  progress        INT NOT NULL DEFAULT 0,
  worker_id       VARCHAR(100),
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  error_message   TEXT,
  retry_count     INT NOT NULL DEFAULT 0,
  version         INT NOT NULL DEFAULT 1,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

-- Monthly partitions (auto-created by pg_partman or cron)
CREATE TABLE processing_jobs_2026_01 PARTITION OF processing_jobs
  FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');
CREATE TABLE processing_jobs_2026_02 PARTITION OF processing_jobs
  FOR VALUES FROM ('2026-02-01') TO ('2026-03-01');
-- ... additional monthly partitions created by maintenance job

CREATE INDEX idx_pjobs_document_id ON processing_jobs (document_id);
CREATE INDEX idx_pjobs_status_created ON processing_jobs (status, created_at);
CREATE INDEX idx_pjobs_worker_id ON processing_jobs (worker_id) WHERE worker_id IS NOT NULL;
```

| Column         | Type         | Notes                                           |
|----------------|--------------|-------------------------------------------------|
| `status`       | VARCHAR(20)  | `queued`, `running`, `completed`, `failed`, `cancelled` |
| `progress`     | INT          | 0-100 percentage for UI progress bars           |
| `worker_id`    | VARCHAR(100) | Identifies which worker instance is processing  |
| `retry_count`  | INT          | Tracks retries for exponential backoff          |

**Partitioning**: By `RANGE(created_at)` monthly. Old partitions archived to cold storage after 1 year.
**Read pattern**: By document_id (job history), by status+created_at (worker polling).
**Write pattern**: High — status updates, progress increments.

---

### `processing_results`

Stores the output of completed processing jobs.

```sql
CREATE TABLE processing_results (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id          UUID NOT NULL,
  output_url      VARCHAR(2048) NOT NULL,
  output_size     BIGINT NOT NULL DEFAULT 0,
  output_mime_type VARCHAR(100) NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}',
  expires_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_presults_job_id ON processing_results (job_id);
CREATE INDEX idx_presults_expires_at ON processing_results (expires_at) WHERE expires_at IS NOT NULL;
```

| Column           | Type           | Notes                                       |
|------------------|----------------|---------------------------------------------|
| `output_url`     | VARCHAR(2048)  | GCS path — signed URL generated on access   |
| `expires_at`     | TIMESTAMPTZ    | Auto-cleanup date for free-tier results     |

**Retention**: Free tier results expire after 7 days; paid tier after 90 days.

---

## 5.4 Tool Tables

### `tools`

Registry of all available document processing and SEO tools.

```sql
CREATE TABLE tools (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        VARCHAR(50) NOT NULL,
  name        VARCHAR(100) NOT NULL,
  description TEXT,
  category    VARCHAR(50) NOT NULL,
  icon        VARCHAR(100),
  status      VARCHAR(20) NOT NULL DEFAULT 'active',
  config      JSONB NOT NULL DEFAULT '{}',
  version     INT NOT NULL DEFAULT 1,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT tools_slug_unique UNIQUE (slug)
);

CREATE INDEX idx_tools_category ON tools (category);
CREATE INDEX idx_tools_status ON tools (status);
```

| Column    | Type        | Notes                                               |
|-----------|-------------|-----------------------------------------------------|
| `slug`    | VARCHAR(50) | URL-friendly: `image-compressor`, `pdf-merger`      |
| `category`| VARCHAR(50)| `image`, `pdf`, `seo`, `ai`, `ocr`                 |
| `config`  | JSONB       | `{ maxFileSize: 52428800, supportedTypes: [...] }`  |
| `status`  | VARCHAR(20) | `active`, `beta`, `deprecated`, `disabled`          |

**Caching**: Full tool list cached in Redis with 1 hour TTL (rarely changes).

---

### `tool_usage`

Analytics table for tool usage tracking. **Partitioned monthly**.

```sql
CREATE TABLE tool_usage (
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  tool_id           UUID NOT NULL REFERENCES tools(id) ON DELETE RESTRICT,
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id            UUID,
  input_size        BIGINT NOT NULL DEFAULT 0,
  output_size       BIGINT NOT NULL DEFAULT 0,
  processing_time_ms INT NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX idx_tool_usage_tool_id ON tool_usage (tool_id);
CREATE INDEX idx_tool_usage_user_id ON tool_usage (user_id);
CREATE INDEX idx_tool_usage_created ON tool_usage (created_at DESC);
```

**Read pattern**: Aggregation queries for analytics dashboards — always uses read replica.
**Write pattern**: One row per job completion — append-only.

---

## 5.5 SEO Tables

### `seo_audits`

Stores SEO audit results for user-submitted URLs.

```sql
CREATE TABLE seo_audits (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url             VARCHAR(2048) NOT NULL,
  score           INT NOT NULL CHECK (score >= 0 AND score <= 100),
  issues          JSONB NOT NULL DEFAULT '[]',
  recommendations JSONB NOT NULL DEFAULT '[]',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_seo_audits_user_id ON seo_audits (user_id);
CREATE INDEX idx_seo_audits_url ON seo_audits (url);
CREATE INDEX idx_seo_audits_created ON seo_audits (created_at DESC);
CREATE INDEX idx_seo_audits_score ON seo_audits (score);
```

| Column            | Type    | Notes                                                    |
|-------------------|---------|----------------------------------------------------------|
| `score`           | INT     | 0–100 overall SEO health score                           |
| `issues`          | JSONB   | `[{ type: "missing-alt", severity: "warning", count: 5 }]` |
| `recommendations` | JSONB  | `[{ action: "Add meta description", priority: "high" }]` |

---

### `keyword_rankings`

Tracks keyword position changes over time. Indexed for time-series queries.

```sql
CREATE TABLE keyword_rankings (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  keyword           VARCHAR(500) NOT NULL,
  url               VARCHAR(2048) NOT NULL,
  position          INT NOT NULL,
  previous_position INT,
  search_volume     INT,
  cpc               DECIMAL(10, 2),
  source            VARCHAR(50) NOT NULL DEFAULT 'google_search_console',
  captured_at       TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_keyword_rankings_keyword_captured ON keyword_rankings (keyword, captured_at DESC);
CREATE INDEX idx_keyword_rankings_url ON keyword_rankings (url);
CREATE INDEX idx_keyword_rankings_position ON keyword_rankings (position);
CREATE INDEX idx_keyword_rankings_captured ON keyword_rankings (captured_at DESC);
```

| Column             | Type          | Notes                                     |
|--------------------|---------------|-------------------------------------------|
| `position`         | INT           | Current SERP position (1-based)           |
| `previous_position`| INT          | Position at last capture — for deltas     |
| `source`           | VARCHAR(50)   | `google_search_console`, `semrush`, etc.  |
| `captured_at`      | TIMESTAMPTZ   | When this ranking was recorded            |

**Read pattern**: By keyword + captured_at (trend charts), by url (page performance).
**Write pattern**: Bulk inserts during keyword sync job (every 6h).

---

### `page_analytics`

Aggregated page-level analytics data. **Partitioned by period_start**.

```sql
CREATE TABLE page_analytics (
  id                UUID NOT NULL DEFAULT gen_random_uuid(),
  url               VARCHAR(2048) NOT NULL,
  page_views        INT NOT NULL DEFAULT 0,
  unique_visitors   INT NOT NULL DEFAULT 0,
  avg_time_on_page  DECIMAL(10, 2),
  bounce_rate       DECIMAL(5, 4),
  source            VARCHAR(50) NOT NULL DEFAULT 'google_analytics',
  period_start      DATE NOT NULL,
  period_end        DATE NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (id, period_start)
) PARTITION BY RANGE (period_start);

CREATE INDEX idx_page_analytics_url ON page_analytics (url);
CREATE INDEX idx_page_analytics_period ON page_analytics (period_start DESC, period_end);
CREATE INDEX idx_page_analytics_views ON page_analytics (page_views DESC);
```

**Partitioning**: Monthly by `period_start`. Old partitions detached and archived after 2 years.
**Caching**: Dashboard aggregates cached in Redis with 15min TTL.

---

## 5.6 AI Tables

### `ai_prompts`

Versioned prompt templates for all AI operations.

```sql
CREATE TABLE ai_prompts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL,
  template    TEXT NOT NULL,
  variables   JSONB NOT NULL DEFAULT '[]',
  model       VARCHAR(50) NOT NULL,
  version     INT NOT NULL DEFAULT 1,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT ai_prompts_name_unique UNIQUE (name)
);

CREATE INDEX idx_ai_prompts_name_active ON ai_prompts (name) WHERE is_active = true;
CREATE INDEX idx_ai_prompts_model ON ai_prompts (model);
```

| Column      | Type         | Notes                                                |
|-------------|--------------|------------------------------------------------------|
| `name`      | VARCHAR(100) | `seo-meta-description`, `blog-outline`, `alt-text`   |
| `template`  | TEXT         | Handlebars template with `{{variable}}` placeholders |
| `variables` | JSONB        | `["pageTitle", "keyword", "maxLength"]`              |
| `model`     | VARCHAR(50)  | Default model for this prompt                        |
| `is_active` | BOOLEAN      | Only one version active per name                     |

**Caching**: Active prompts cached in Redis with 10min TTL (updated infrequently).

---

### `ai_responses`

Per-request AI usage log. **Partitioned monthly** for cost analysis.

```sql
CREATE TABLE ai_responses (
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  prompt_id       UUID NOT NULL REFERENCES ai_prompts(id) ON DELETE RESTRICT,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  input           JSONB NOT NULL DEFAULT '{}',
  output          JSONB NOT NULL DEFAULT '{}',
  model           VARCHAR(50) NOT NULL,
  tokens_input    INT NOT NULL DEFAULT 0,
  tokens_output   INT NOT NULL DEFAULT 0,
  cost_usd        DECIMAL(10, 6) NOT NULL DEFAULT 0,
  latency_ms      INT NOT NULL DEFAULT 0,
  quality_score   DECIMAL(3, 2),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX idx_ai_responses_user_id ON ai_responses (user_id);
CREATE INDEX idx_ai_responses_prompt_id ON ai_responses (prompt_id);
CREATE INDEX idx_ai_responses_model ON ai_responses (model);
CREATE INDEX idx_ai_responses_created ON ai_responses (created_at DESC);
```

| Column          | Type          | Notes                                        |
|-----------------|---------------|----------------------------------------------|
| `tokens_input`  | INT           | Input token count from provider               |
| `tokens_output` | INT           | Output token count from provider              |
| `cost_usd`      | DECIMAL(10,6) | Calculated cost: tokens × rate                |
| `quality_score`  | DECIMAL(3,2) | 0.00–1.00, set by user feedback or auto-eval  |

---

### `ai_cost_tracking`

Daily aggregated AI cost data per user per model.

```sql
CREATE TABLE ai_cost_tracking (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model       VARCHAR(50) NOT NULL,
  tokens_used INT NOT NULL DEFAULT 0,
  cost_usd    DECIMAL(10, 6) NOT NULL DEFAULT 0,
  period      DATE NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT ai_cost_tracking_user_model_period UNIQUE (user_id, model, period)
);

CREATE INDEX idx_ai_cost_user_period ON ai_cost_tracking (user_id, period);
CREATE INDEX idx_ai_cost_model ON ai_cost_tracking (model);
```

**Write pattern**: UPSERT on each AI request — `ON CONFLICT (user_id, model, period) DO UPDATE SET tokens_used = tokens_used + $1, cost_usd = cost_usd + $2`.

---

## 5.7 CMS Tables

### `blog_posts`

Blog/content management for SEO-driven content.

```sql
CREATE TABLE blog_posts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                VARCHAR(255) NOT NULL,
  title               VARCHAR(500) NOT NULL,
  content             TEXT NOT NULL,
  excerpt             VARCHAR(500),
  author_id           UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  category_id         UUID REFERENCES categories(id) ON DELETE SET NULL,
  status              VARCHAR(20) NOT NULL DEFAULT 'draft',
  published_at        TIMESTAMPTZ,
  seo_title           VARCHAR(70),
  seo_description     VARCHAR(160),
  featured_image_url  VARCHAR(2048),
  reading_time        INT,
  version             INT NOT NULL DEFAULT 1,
  deleted_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT blog_posts_slug_unique UNIQUE (slug)
);

CREATE INDEX idx_blog_posts_slug ON blog_posts (slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_blog_posts_status ON blog_posts (status, published_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_blog_posts_author ON blog_posts (author_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_blog_posts_category ON blog_posts (category_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_blog_posts_published ON blog_posts (published_at DESC) WHERE status = 'published' AND deleted_at IS NULL;
```

| Column           | Type          | Notes                                       |
|------------------|---------------|---------------------------------------------|
| `status`         | VARCHAR(20)   | `draft`, `review`, `published`, `archived`  |
| `seo_title`      | VARCHAR(70)   | Max 70 chars for Google SERP                |
| `seo_description`| VARCHAR(160)  | Max 160 chars for Google SERP               |
| `reading_time`   | INT           | Minutes — calculated from word count        |

**Caching**: Published posts cached in Redis with 5min TTL. Invalidated on publish/update.

---

### `categories`

Hierarchical content categories with self-referencing parent.

```sql
CREATE TABLE categories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        VARCHAR(100) NOT NULL,
  name        VARCHAR(100) NOT NULL,
  description VARCHAR(500),
  parent_id   UUID REFERENCES categories(id) ON DELETE SET NULL,
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT categories_slug_unique UNIQUE (slug)
);

CREATE INDEX idx_categories_parent ON categories (parent_id);
CREATE INDEX idx_categories_sort ON categories (sort_order);
```

---

### `tags`

Flat tag taxonomy for content labeling.

```sql
CREATE TABLE tags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        VARCHAR(100) NOT NULL,
  name        VARCHAR(100) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT tags_slug_unique UNIQUE (slug)
);
```

---

### `blog_post_tags`

Many-to-many join between posts and tags.

```sql
CREATE TABLE blog_post_tags (
  post_id     UUID NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
  tag_id      UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,

  PRIMARY KEY (post_id, tag_id)
);

CREATE INDEX idx_blog_post_tags_tag ON blog_post_tags (tag_id);
```

---

## 5.8 Notification Tables

### `notifications`

All notifications sent to users across all channels.

```sql
CREATE TABLE notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        VARCHAR(50) NOT NULL,
  title       VARCHAR(255) NOT NULL,
  body        TEXT,
  data        JSONB NOT NULL DEFAULT '{}',
  channel     VARCHAR(20) NOT NULL,
  status      VARCHAR(20) NOT NULL DEFAULT 'pending',
  sent_at     TIMESTAMPTZ,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user_read ON notifications (user_id, read_at, created_at DESC);
CREATE INDEX idx_notifications_user_unread ON notifications (user_id, created_at DESC) WHERE read_at IS NULL;
CREATE INDEX idx_notifications_status ON notifications (status);
CREATE INDEX idx_notifications_type ON notifications (type);
```

| Column    | Type         | Notes                                              |
|-----------|--------------|----------------------------------------------------|
| `type`    | VARCHAR(50)  | `job.completed`, `seo.alert`, `billing.warning`    |
| `channel` | VARCHAR(20)  | `email`, `push`, `webhook`, `in_app`               |
| `status`  | VARCHAR(20)  | `pending`, `sent`, `delivered`, `failed`, `bounced` |
| `data`    | JSONB        | Channel-specific payload                           |

---

### `notification_preferences`

User opt-in/opt-out settings per notification type and channel.

```sql
CREATE TABLE notification_preferences (
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_type   VARCHAR(50) NOT NULL,
  channel             VARCHAR(20) NOT NULL,
  enabled             BOOLEAN NOT NULL DEFAULT true,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (user_id, notification_type, channel)
);
```

**Caching**: Preferences cached in Redis per user with 10min TTL.

---

## 5.9 Scheduling Tables

### `scheduled_jobs`

Registry of all recurring/scheduled jobs with distributed locking.

```sql
CREATE TABLE scheduled_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            VARCHAR(100) NOT NULL,
  cron_expression VARCHAR(50) NOT NULL,
  handler         VARCHAR(200) NOT NULL,
  params          JSONB NOT NULL DEFAULT '{}',
  status          VARCHAR(20) NOT NULL DEFAULT 'active',
  last_run_at     TIMESTAMPTZ,
  next_run_at     TIMESTAMPTZ,
  lock_until      TIMESTAMPTZ,
  locked_by       VARCHAR(100),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT scheduled_jobs_name_unique UNIQUE (name)
);

CREATE INDEX idx_scheduled_jobs_next_run ON scheduled_jobs (next_run_at) WHERE status = 'active';
CREATE INDEX idx_scheduled_jobs_status ON scheduled_jobs (status);
```

| Column           | Type          | Notes                                    |
|------------------|---------------|------------------------------------------|
| `cron_expression`| VARCHAR(50)   | Standard 5-field cron: `0 2 * * *`       |
| `handler`        | VARCHAR(200)  | Class name: `SeoAuditScheduledHandler`   |
| `lock_until`     | TIMESTAMPTZ   | Distributed lock expiry                  |
| `locked_by`      | VARCHAR(100)  | Instance ID holding the lock             |

---

### `pipeline_runs`

Tracks execution of multi-step processing pipelines.

```sql
CREATE TABLE pipeline_runs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_name   VARCHAR(100) NOT NULL,
  trigger         VARCHAR(50) NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'running',
  started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at    TIMESTAMPTZ,
  error           TEXT,
  metadata        JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_pipeline_runs_name ON pipeline_runs (pipeline_name);
CREATE INDEX idx_pipeline_runs_status ON pipeline_runs (status);
CREATE INDEX idx_pipeline_runs_started ON pipeline_runs (started_at DESC);
```

---

### `pipeline_steps`

Individual steps within a pipeline run.

```sql
CREATE TABLE pipeline_steps (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id          UUID NOT NULL REFERENCES pipeline_runs(id) ON DELETE CASCADE,
  step_name       VARCHAR(100) NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending',
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  input           JSONB NOT NULL DEFAULT '{}',
  output          JSONB NOT NULL DEFAULT '{}',
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_pipeline_steps_run_id ON pipeline_steps (run_id);
CREATE INDEX idx_pipeline_steps_status ON pipeline_steps (status);
```

---

## 5.10 Billing Tables

### `usage_quotas`

Tracks resource usage against plan limits per user.

```sql
CREATE TABLE usage_quotas (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_type   VARCHAR(50) NOT NULL,
  limit_value     INT NOT NULL,
  used_value      INT NOT NULL DEFAULT 0,
  period_start    DATE NOT NULL,
  period_end      DATE NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT usage_quotas_user_resource_period UNIQUE (user_id, resource_type, period_start)
);

CREATE INDEX idx_usage_quotas_user ON usage_quotas (user_id);
CREATE INDEX idx_usage_quotas_period ON usage_quotas (period_start, period_end);
```

| Resource Types     | Description                    | Free Limit | Pro Limit  |
|--------------------|--------------------------------|------------|------------|
| `documents`        | Document uploads per month     | 10         | 500        |
| `ai_generations`   | AI content generations/month   | 5          | 200        |
| `seo_audits`       | SEO audit runs per month       | 3          | 100        |
| `storage_bytes`    | Total storage in bytes         | 100MB      | 10GB       |
| `api_requests`     | API calls per month            | 1000       | 50000      |

**Caching**: Current quota cached in Redis; decremented atomically with `HINCRBY`.

---

### `billing_events`

Immutable log of all billable events. **Partitioned monthly**.

```sql
CREATE TABLE billing_events (
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type      VARCHAR(50) NOT NULL,
  resource_type   VARCHAR(50) NOT NULL,
  quantity        INT NOT NULL DEFAULT 1,
  metadata        JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX idx_billing_events_user ON billing_events (user_id);
CREATE INDEX idx_billing_events_type ON billing_events (event_type);
CREATE INDEX idx_billing_events_created ON billing_events (created_at DESC);
```

| Column        | Type         | Notes                                         |
|---------------|--------------|-----------------------------------------------|
| `event_type`  | VARCHAR(50)  | `usage`, `overage`, `refund`, `adjustment`    |
| `metadata`    | JSONB        | `{ planId: "pro", stripeEventId: "..." }`     |

---

### `subscriptions`

Tracks user subscription state (synced with Stripe).

```sql
CREATE TABLE subscriptions (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id                 VARCHAR(50) NOT NULL,
  status                  VARCHAR(20) NOT NULL DEFAULT 'active',
  current_period_start    TIMESTAMPTZ NOT NULL,
  current_period_end      TIMESTAMPTZ NOT NULL,
  cancel_at               TIMESTAMPTZ,
  cancelled_at            TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT subscriptions_user_unique UNIQUE (user_id)
);

CREATE INDEX idx_subscriptions_status ON subscriptions (status);
CREATE INDEX idx_subscriptions_period_end ON subscriptions (current_period_end);
```

| Column               | Type         | Notes                                     |
|----------------------|--------------|-------------------------------------------|
| `plan_id`            | VARCHAR(50)  | `free`, `pro_monthly`, `pro_yearly`, `enterprise` |
| `status`             | VARCHAR(20)  | `active`, `past_due`, `cancelled`, `trialing` |
| `cancel_at`          | TIMESTAMPTZ  | Scheduled cancellation (end of period)    |

---

## 5.11 System Tables

### `audit_logs`

Immutable audit trail for all system mutations. **Partitioned monthly, 90-day retention**.

```sql
CREATE TABLE audit_logs (
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  action          VARCHAR(50) NOT NULL,
  resource_type   VARCHAR(50) NOT NULL,
  resource_id     UUID,
  old_value       JSONB,
  new_value       JSONB,
  ip_address      INET,
  user_agent      VARCHAR(500),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX idx_audit_logs_user ON audit_logs (user_id);
CREATE INDEX idx_audit_logs_resource ON audit_logs (resource_type, resource_id);
CREATE INDEX idx_audit_logs_action ON audit_logs (action);
CREATE INDEX idx_audit_logs_created ON audit_logs (created_at DESC);
```

**Retention**: Partitions older than 90 days are detached and dropped by the daily cleanup job.
**Write pattern**: Append-only, triggered by application-level middleware.
**Read pattern**: Rare — admin investigation, compliance queries.

---

### `system_events`

System-level events for operational monitoring. **Partitioned monthly, 30-day retention**.

```sql
CREATE TABLE system_events (
  id          UUID NOT NULL DEFAULT gen_random_uuid(),
  event_type  VARCHAR(50) NOT NULL,
  source      VARCHAR(100) NOT NULL,
  severity    VARCHAR(10) NOT NULL DEFAULT 'info',
  message     TEXT NOT NULL,
  data        JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX idx_system_events_type ON system_events (event_type);
CREATE INDEX idx_system_events_severity ON system_events (severity);
CREATE INDEX idx_system_events_source ON system_events (source);
CREATE INDEX idx_system_events_created ON system_events (created_at DESC);
```

| Column      | Type         | Notes                                          |
|-------------|--------------|-------------------------------------------------|
| `severity`  | VARCHAR(10)  | `debug`, `info`, `warning`, `error`, `critical` |
| `source`    | VARCHAR(100) | `api-server`, `worker-image`, `scheduler`       |

---

### `outbox`

Transactional outbox for reliable event publishing.

```sql
CREATE TABLE outbox (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type  VARCHAR(100) NOT NULL,
  payload     JSONB NOT NULL,
  status      VARCHAR(20) NOT NULL DEFAULT 'pending',
  published_at TIMESTAMPTZ,
  retry_count INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_outbox_status_created ON outbox (status, created_at) WHERE status = 'pending';
CREATE INDEX idx_outbox_published ON outbox (published_at) WHERE status = 'published';
```

**Polling**: Outbox poller runs every 5 seconds, selects `pending` rows, publishes to Pub/Sub, and marks as `published`.
**Cleanup**: Published events older than 7 days are deleted by the cleanup job.

---

### `processed_events`

Idempotency table for event consumers — prevents duplicate processing.

```sql
CREATE TABLE processed_events (
  event_id      UUID NOT NULL,
  consumer_id   VARCHAR(100) NOT NULL,
  processed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (event_id, consumer_id)
);

CREATE INDEX idx_processed_events_processed ON processed_events (processed_at);
```

**Cleanup**: Events older than 30 days are purged (matching the system_events retention).

---

## 5.12 Entity Relationship Diagram

```mermaid
erDiagram
    users {
        uuid id PK
        varchar email UK
        varchar password_hash
        varchar display_name
        varchar avatar_url
        varchar role
        timestamptz email_verified_at
        timestamptz last_login_at
        int version
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    api_keys {
        uuid id PK
        uuid user_id FK
        varchar key_hash UK
        varchar name
        jsonb permissions
        timestamptz last_used_at
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
    }

    sessions {
        uuid id PK
        uuid user_id FK
        varchar refresh_token_hash UK
        inet ip_address
        varchar user_agent
        timestamptz expires_at
        timestamptz created_at
    }

    roles {
        uuid id PK
        varchar name UK
        varchar description
        jsonb permissions
        timestamptz created_at
        timestamptz updated_at
    }

    user_roles {
        uuid user_id FK
        uuid role_id FK
        timestamptz granted_at
        uuid granted_by FK
    }

    documents {
        uuid id PK
        uuid user_id FK
        varchar filename
        varchar original_url
        varchar mime_type
        bigint size_bytes
        varchar status
        uuid tool_id FK
        jsonb metadata
        int version
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    processing_jobs {
        uuid id PK
        uuid document_id FK
        uuid tool_id FK
        jsonb params
        varchar status
        int progress
        varchar worker_id
        timestamptz started_at
        timestamptz completed_at
        text error_message
        int retry_count
        int version
        timestamptz created_at
    }

    processing_results {
        uuid id PK
        uuid job_id FK
        varchar output_url
        bigint output_size
        varchar output_mime_type
        jsonb metadata
        timestamptz expires_at
        timestamptz created_at
    }

    tools {
        uuid id PK
        varchar slug UK
        varchar name
        text description
        varchar category
        varchar icon
        varchar status
        jsonb config
        int version
        timestamptz created_at
        timestamptz updated_at
    }

    tool_usage {
        uuid id PK
        uuid tool_id FK
        uuid user_id FK
        uuid job_id
        bigint input_size
        bigint output_size
        int processing_time_ms
        timestamptz created_at
    }

    seo_audits {
        uuid id PK
        uuid user_id FK
        varchar url
        int score
        jsonb issues
        jsonb recommendations
        timestamptz created_at
    }

    keyword_rankings {
        uuid id PK
        varchar keyword
        varchar url
        int position
        int previous_position
        int search_volume
        decimal cpc
        varchar source
        timestamptz captured_at
        timestamptz created_at
    }

    page_analytics {
        uuid id PK
        varchar url
        int page_views
        int unique_visitors
        decimal avg_time_on_page
        decimal bounce_rate
        varchar source
        date period_start
        date period_end
        timestamptz created_at
    }

    ai_prompts {
        uuid id PK
        varchar name UK
        text template
        jsonb variables
        varchar model
        int version
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    ai_responses {
        uuid id PK
        uuid prompt_id FK
        uuid user_id FK
        jsonb input
        jsonb output
        varchar model
        int tokens_input
        int tokens_output
        decimal cost_usd
        int latency_ms
        decimal quality_score
        timestamptz created_at
    }

    ai_cost_tracking {
        uuid id PK
        uuid user_id FK
        varchar model
        int tokens_used
        decimal cost_usd
        date period
        timestamptz created_at
    }

    blog_posts {
        uuid id PK
        varchar slug UK
        varchar title
        text content
        varchar excerpt
        uuid author_id FK
        uuid category_id FK
        varchar status
        timestamptz published_at
        varchar seo_title
        varchar seo_description
        varchar featured_image_url
        int reading_time
        int version
        timestamptz deleted_at
        timestamptz created_at
        timestamptz updated_at
    }

    categories {
        uuid id PK
        varchar slug UK
        varchar name
        varchar description
        uuid parent_id FK
        int sort_order
        timestamptz created_at
        timestamptz updated_at
    }

    tags {
        uuid id PK
        varchar slug UK
        varchar name
        timestamptz created_at
    }

    blog_post_tags {
        uuid post_id FK
        uuid tag_id FK
    }

    notifications {
        uuid id PK
        uuid user_id FK
        varchar type
        varchar title
        text body
        jsonb data
        varchar channel
        varchar status
        timestamptz sent_at
        timestamptz read_at
        timestamptz created_at
    }

    notification_preferences {
        uuid user_id FK
        varchar notification_type
        varchar channel
        boolean enabled
        timestamptz updated_at
    }

    scheduled_jobs {
        uuid id PK
        varchar name UK
        varchar cron_expression
        varchar handler
        jsonb params
        varchar status
        timestamptz last_run_at
        timestamptz next_run_at
        timestamptz lock_until
        varchar locked_by
        timestamptz created_at
        timestamptz updated_at
    }

    pipeline_runs {
        uuid id PK
        varchar pipeline_name
        varchar trigger
        varchar status
        timestamptz started_at
        timestamptz completed_at
        text error
        jsonb metadata
        timestamptz created_at
    }

    pipeline_steps {
        uuid id PK
        uuid run_id FK
        varchar step_name
        varchar status
        timestamptz started_at
        timestamptz completed_at
        jsonb input
        jsonb output
        text error
        timestamptz created_at
    }

    usage_quotas {
        uuid id PK
        uuid user_id FK
        varchar resource_type
        int limit_value
        int used_value
        date period_start
        date period_end
        timestamptz created_at
        timestamptz updated_at
    }

    billing_events {
        uuid id PK
        uuid user_id FK
        varchar event_type
        varchar resource_type
        int quantity
        jsonb metadata
        timestamptz created_at
    }

    subscriptions {
        uuid id PK
        uuid user_id FK
        varchar plan_id
        varchar status
        timestamptz current_period_start
        timestamptz current_period_end
        timestamptz cancel_at
        timestamptz cancelled_at
        timestamptz created_at
        timestamptz updated_at
    }

    audit_logs {
        uuid id PK
        uuid user_id FK
        varchar action
        varchar resource_type
        uuid resource_id
        jsonb old_value
        jsonb new_value
        inet ip_address
        varchar user_agent
        timestamptz created_at
    }

    system_events {
        uuid id PK
        varchar event_type
        varchar source
        varchar severity
        text message
        jsonb data
        timestamptz created_at
    }

    outbox {
        uuid id PK
        varchar event_type
        jsonb payload
        varchar status
        timestamptz published_at
        int retry_count
        timestamptz created_at
    }

    processed_events {
        uuid event_id PK
        varchar consumer_id PK
        timestamptz processed_at
    }

    %% ── Relationships ──

    users ||--o{ api_keys : "has"
    users ||--o{ sessions : "has"
    users ||--o{ user_roles : "assigned"
    roles ||--o{ user_roles : "grants"
    users ||--o{ documents : "uploads"
    users ||--o{ seo_audits : "requests"
    users ||--o{ ai_responses : "generates"
    users ||--o{ ai_cost_tracking : "tracked"
    users ||--o{ notifications : "receives"
    users ||--o{ notification_preferences : "configures"
    users ||--o{ usage_quotas : "limited by"
    users ||--o{ billing_events : "incurs"
    users ||--o{ subscriptions : "subscribes"
    users ||--o{ audit_logs : "triggers"
    users ||--o{ tool_usage : "uses"
    users ||--o{ blog_posts : "authors"

    documents ||--o{ processing_jobs : "processed by"
    processing_jobs ||--o{ processing_results : "produces"
    tools ||--o{ documents : "processes"
    tools ||--o{ processing_jobs : "executes"
    tools ||--o{ tool_usage : "tracked in"

    ai_prompts ||--o{ ai_responses : "generates"

    blog_posts }o--|| categories : "belongs to"
    blog_posts ||--o{ blog_post_tags : "tagged with"
    tags ||--o{ blog_post_tags : "applied to"
    categories ||--o{ categories : "parent of"

    pipeline_runs ||--o{ pipeline_steps : "contains"
```

---

## 5.13 Migration Strategy

### Principles

1. **Forward-only migrations**: Once deployed, a migration is never modified
2. **Backwards-compatible**: Every migration must be deployable without downtime
3. **Companion rollback**: Each `up` migration has a `down` counterpart
4. **CI-validated**: Migrations run against a fresh database in CI before merge
5. **Sequentially numbered**: `YYYYMMDDHHMMSS_description.ts` format

### Migration Workflow

```
Developer writes migration
  → Local test (knex migrate:latest against Docker Postgres)
    → PR review (migration reviewed by DBA/architect)
      → CI runs migration on fresh + existing test DB
        → Staging deployment (Cloud SQL staging instance)
          → Production deployment (Cloud SQL primary)
```

### Zero-Downtime Migration Pattern

For schema changes that could lock tables or break existing queries:

```
Phase 1: ADD (backwards-compatible)
  ├─ Add new column with DEFAULT (no lock on PG 11+)
  ├─ Add new table
  └─ Add new index CONCURRENTLY

Phase 2: BACKFILL (data migration)
  ├─ Batch update old rows to populate new column
  └─ Dual-write in application (old + new)

Phase 3: CUTOVER (application change)
  ├─ Deploy new code that reads from new column/table
  └─ Stop writing to old column/table

Phase 4: CLEANUP (remove old)
  ├─ Drop old column (separate migration, separate deploy)
  └─ Drop old index
```

### Example Migration

```typescript
// 20260623080000_create_documents_table.ts
import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('documents', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    table.string('filename', 255).notNullable();
    table.string('original_url', 2048);
    table.string('mime_type', 100).notNullable();
    table.bigint('size_bytes').notNullable().defaultTo(0);
    table.string('status', 20).notNullable().defaultTo('pending');
    table.uuid('tool_id').references('id').inTable('tools').onDelete('SET NULL');
    table.jsonb('metadata').notNullable().defaultTo('{}');
    table.integer('version').notNullable().defaultTo(1);
    table.timestamp('deleted_at', { useTz: true });
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // Partial indexes for active (non-deleted) rows
  await knex.raw(`
    CREATE INDEX idx_documents_user_created 
    ON documents (user_id, created_at DESC) 
    WHERE deleted_at IS NULL
  `);
  await knex.raw(`
    CREATE INDEX idx_documents_status 
    ON documents (status) 
    WHERE deleted_at IS NULL
  `);
  await knex.raw(`
    CREATE INDEX idx_documents_tool_id 
    ON documents (tool_id) 
    WHERE deleted_at IS NULL
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('documents');
}
```

### Partition Management

Partitioned tables require ongoing partition creation and archival:

```typescript
// Automated partition management (run monthly by scheduler)
class PartitionManager {
  async createNextMonthPartitions(): Promise<void> {
    const tables = ['processing_jobs', 'tool_usage', 'ai_responses', 
                     'page_analytics', 'billing_events', 'audit_logs', 
                     'system_events'];
    
    const nextMonth = this.getNextMonth();
    const monthAfter = this.getMonthAfter(nextMonth);
    
    for (const table of tables) {
      await this.knex.raw(`
        CREATE TABLE IF NOT EXISTS ${table}_${this.formatPartitionName(nextMonth)}
        PARTITION OF ${table}
        FOR VALUES FROM ('${nextMonth.toISOString()}') TO ('${monthAfter.toISOString()}')
      `);
    }
  }

  async archiveExpiredPartitions(): Promise<void> {
    const retentionPolicies: Record<string, number> = {
      audit_logs: 90,      // 90 days
      system_events: 30,   // 30 days
      processing_jobs: 365, // 1 year
      ai_responses: 365,   // 1 year
      billing_events: 730, // 2 years (regulatory)
      tool_usage: 365,     // 1 year
      page_analytics: 730, // 2 years
    };

    for (const [table, retentionDays] of Object.entries(retentionPolicies)) {
      const cutoff = new Date(Date.now() - retentionDays * 86400000);
      // Detach partitions older than retention period
      // Optionally export to Cloud Storage (Parquet) before dropping
    }
  }
}
```

---

> [!TIP]
> **Performance Checklist Before Production:**
> - [ ] Run `EXPLAIN ANALYZE` on all query patterns listed above
> - [ ] Verify partial indexes are being used (check `WHERE` clauses match)
> - [ ] Load test with realistic partition counts (12+ months of data)
> - [ ] Confirm read replica lag is < 100ms under load
> - [ ] Validate that Redis cache hit ratios exceed 90% for hot paths
> - [ ] Test optimistic locking under concurrent writes
> - [ ] Verify partition auto-creation runs before month boundaries
