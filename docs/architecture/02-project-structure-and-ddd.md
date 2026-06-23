# Aniket.dev — Architecture Document
## Section 2: Project Folder Structure & Section 3: Domain-Driven Design

> **Author:** Principal Staff Architect  
> **Platform:** Aniket.dev — SEO & Document Processing SaaS  
> **Stack:** TypeScript · Node.js · GCP · Modular Monorepo  
> **Last Updated:** 2026-06-23  
> **Status:** Living Document — v1.0

---

## Table of Contents

1. [Section 2: Project Folder Structure](#section-2-project-folder-structure)
   - [2.1 Root-Level Layout](#21-root-level-layout)
   - [2.2 `apps/` — Deployable Units](#22-apps--deployable-units)
   - [2.3 `packages/` — Shared Libraries](#23-packages--shared-libraries)
   - [2.4 `database/` — Schema & Migrations](#24-database--schema--migrations)
   - [2.5 `tests/` — Quality Assurance](#25-tests--quality-assurance)
   - [2.6 `infra/` — Infrastructure as Code](#26-infra--infrastructure-as-code)
   - [2.7 `scripts/` & `docs/` & `.github/`](#27-scripts--docs--github)
2. [Section 3: Domain-Driven Design](#section-3-domain-driven-design)
   - [3.1 Document Processing](#31-document-processing)
   - [3.2 SEO & Analytics](#32-seo--analytics)
   - [3.3 AI & Recommendations](#33-ai--recommendations)
   - [3.4 User & Authentication](#34-user--authentication)
   - [3.5 CMS & Content](#35-cms--content)
   - [3.6 Notifications](#36-notifications)
   - [3.7 Scheduling & Pipeline](#37-scheduling--pipeline)
   - [3.8 Billing & Usage](#38-billing--usage)
   - [3.9 Monitoring & Observability](#39-monitoring--observability)

---

# Section 2: Project Folder Structure

## 2.1 Root-Level Layout

```
aniket-platform/
├── apps/                # Deployable application services
├── packages/            # Shared internal libraries (domain, infra, core)
├── database/            # Migration files, seeds, and schema config
├── tests/               # Cross-cutting test suites
├── infra/               # IaC (Terraform, Docker, Kubernetes)
├── scripts/             # Developer tooling and automation
├── docs/                # Architecture docs, ADRs, runbooks
├── .github/workflows/   # CI/CD pipeline definitions
├── turbo.json           # Turborepo pipeline configuration
├── tsconfig.base.json   # Shared TypeScript compiler options
├── package.json         # Workspace root (pnpm workspaces)
└── pnpm-workspace.yaml  # Workspace definition
```

The monorepo is structured around a strict **layered architecture** that maps directly to DDD's strategic patterns. Every folder enforces a single responsibility: `apps/` contains things that run and listen on ports; `packages/` contains things that are imported; `database/` contains schema evolution artifacts; `tests/` contains quality gates; `infra/` contains deployment topology; and the remaining root-level folders handle developer experience.

The dependency rule is inward and unidirectional: `apps/ → packages/application → packages/domain → packages/core`. Infrastructure adapters are injected at the composition root within each app. **No package may import from `apps/`**, and **no domain package may import from infrastructure**.

---

## 2.2 `apps/` — Deployable Units

Each subdirectory under `apps/` represents a separately deployable process. In the modular-monolith phase, they share a single Turborepo build. When we extract to microservices, each becomes its own Cloud Run service or GKE deployment with zero refactoring of business logic.

### 2.2.1 `apps/api/` — REST API Gateway

```
apps/api/
├── src/
│   ├── controllers/      # Route handlers, one file per domain aggregate
│   ├── middleware/        # Cross-cutting HTTP concerns
│   ├── routes/            # Versioned route registrations
│   ├── server.ts          # HTTP server bootstrap (Express/Fastify)
│   └── container.ts       # Dependency injection composition root
├── Dockerfile
└── package.json
```

**Why it exists.** The API app is the single HTTP entry-point for all client interactions — the Next.js frontend, mobile apps, third-party webhooks, and partner integrations. It is a thin orchestration layer; it does not contain business logic. Its sole job is to accept HTTP requests, validate input shape, delegate to the appropriate use case in `packages/application`, and serialize the response.

**What goes in it.** Controllers that map HTTP verbs to use-case invocations. Middleware for authentication (JWT verification via Firebase/Auth0), rate limiting (token-bucket backed by Redis), request validation (Zod schemas), CORS policy, structured logging (correlation IDs), and global error handling (mapping domain errors to HTTP status codes). Route files that register versioned endpoints (`/v1/documents`, `/v2/seo/audit`). The `container.ts` file wires up all dependency injection bindings using `tsyringe` or `awilix`, connecting use-case interfaces to their concrete infrastructure implementations.

**What does NOT belong.** Raw SQL queries, ORM model definitions, direct calls to GCS or Pub/Sub, business validation rules, domain event emission, or anything that would need to change if we swapped Express for Fastify. Domain logic must live in `packages/domain`; persistence logic in `packages/infrastructure`.

**What it may import.** `@aniket/core`, `@aniket/application`, `@aniket/shared`, `@aniket/config`, `@aniket/infrastructure` (only in `container.ts` for DI wiring). It must **never** import `@aniket/domain` directly — all domain interactions go through application-layer use cases.

---

### 2.2.2 `apps/worker/` — Background Job Processor

```
apps/worker/
├── src/
│   ├── handlers/          # Job handlers mapped to queue message types
│   ├── processors/        # Heavy-compute processors (image, PDF, OCR)
│   └── bootstrap.ts       # Worker startup, queue subscriptions
├── Dockerfile
└── package.json
```

**Why it exists.** Document processing (image resizing, PDF manipulation, OCR extraction), SEO crawling, AI inference calls, and report generation are all CPU/IO-intensive operations that must not block the API's request-response cycle. The worker subscribes to Cloud Pub/Sub topics (or BullMQ queues backed by Redis) and processes jobs asynchronously with configurable concurrency, retries, and dead-letter handling.

**What goes in it.** Handler functions that deserialize queue messages and invoke the corresponding use case from `packages/application`. Processor modules that wrap third-party libraries (Sharp for images, pdf-lib for PDFs, Tesseract.js or Google Vision API for OCR). The `bootstrap.ts` file initializes the DI container, subscribes to the appropriate queues/topics, and registers graceful shutdown hooks (SIGTERM handling for K8s pod eviction).

**What does NOT belong.** HTTP route handling, authentication middleware, direct database writes (workers should call use cases that encapsulate persistence), or UI rendering logic. The processors themselves should be stateless — all state lives in the database, and the queue message carries only the job ID, not the full payload.

**What it may import.** `@aniket/core`, `@aniket/application`, `@aniket/infrastructure`, `@aniket/events`, `@aniket/config`, `@aniket/shared`. Like the API, infrastructure bindings are wired in `bootstrap.ts`.

---

### 2.2.3 `apps/scheduler/` — Cron Job Scheduler

```
apps/scheduler/
├── src/
│   ├── jobs/              # Scheduled job definitions with cron expressions
│   └── bootstrap.ts       # Scheduler startup, job registration
├── Dockerfile
└── package.json
```

**Why it exists.** Recurring tasks — daily SEO re-crawls, weekly analytics roll-ups, monthly usage billing, stale-session cleanup, sitemap regeneration — require a reliable scheduler. This app uses `node-cron` or Cloud Scheduler (via Pub/Sub triggers) to fire jobs at defined intervals. It runs as a singleton replica to avoid duplicate execution (backed by distributed locks in Redis).

**What goes in it.** Job definition files that declare the cron expression, the target use case or queue message to emit, and any job-specific configuration (e.g., batch size, timeout). The `bootstrap.ts` registers all jobs, acquires leader-election locks, and starts the scheduler loop.

**What does NOT belong.** The actual job execution logic. The scheduler's only responsibility is to trigger — it publishes a message to the worker queue or directly invokes a lightweight use case. Heavy processing must be delegated to the worker. Database queries, API calls, and file I/O do not belong here.

**What it may import.** `@aniket/events` (to publish trigger messages), `@aniket/config`, `@aniket/shared`, `@aniket/infrastructure` (only Redis for distributed locks). It should **not** import `@aniket/application` use cases for heavy operations — those go through the queue.

---

### 2.2.4 `apps/web/` — Next.js 15 Frontend

```
apps/web/
├── app/                   # Next.js App Router (pages, layouts, route groups)
├── components/            # React components (UI primitives, domain widgets)
├── lib/                   # Client-side utilities, API client, hooks
├── public/                # Static assets
├── styles/                # Global CSS, design tokens
├── next.config.ts
└── package.json
```

**Why it exists.** The user-facing dashboard where customers upload documents, view SEO audit results, manage their content, configure AI recommendations, and monitor billing. It is a standalone Next.js 15 application using the App Router with server components, server actions, and streaming.

**What goes in it.** React components, page layouts, client-side state management (Zustand/Jotai), API client wrappers (typed with the shared DTOs from `@aniket/shared`), authentication flows (NextAuth.js or Auth.js), and all visual/UX concerns.

**What does NOT belong.** Server-side business logic, direct database access (even through server actions — those should call the API), or domain model definitions. The frontend is a pure presentation layer.

**What it may import.** `@aniket/shared` (types, DTOs, constants, validators for client-side validation). It must **not** import `@aniket/domain`, `@aniket/application`, or `@aniket/infrastructure`.

---

## 2.3 `packages/` — Shared Libraries

### 2.3.1 `packages/core/` — Shared Kernel (DDD Building Blocks)

```
packages/core/
├── src/
│   ├── result.ts           # Result<T, E> monad for railway-oriented programming
│   ├── errors.ts           # Base error hierarchy (DomainError, ApplicationError, InfraError)
│   ├── entity.ts           # Abstract Entity<T> base class with identity equality
│   ├── value-object.ts     # Abstract ValueObject<T> base with structural equality
│   ├── aggregate-root.ts   # AggregateRoot extends Entity, manages domain events
│   ├── repository.ts       # IRepository<T> interface (save, findById, delete)
│   ├── use-case.ts         # IUseCase<TRequest, TResponse> interface
│   ├── domain-event.ts     # IDomainEvent interface with timestamp, aggregateId
│   ├── guard.ts            # Guard class for precondition checks (againstNullOrUndefined, inRange)
│   ├── identifier.ts       # UniqueEntityID, typed ID value objects
│   └── index.ts            # Barrel export
└── package.json
```

**Why it exists.** Every bounded context needs the same foundational abstractions — entities that compare by identity, value objects that compare by structure, aggregate roots that collect domain events, and a consistent error-handling pattern. Without a shared kernel, each context would re-invent these, leading to subtle incompatibilities and code duplication. This package is the "standard library" of DDD.

**What goes in it.** Abstract base classes and interfaces only. The `Result<T, E>` monad eliminates thrown exceptions in domain logic, forcing explicit error handling. The `Guard` utility provides reusable precondition assertions. The `Identifier` module provides strongly-typed IDs (e.g., `DocumentId`, `UserId`) backed by UUIDs or nanoids.

**What does NOT belong.** Concrete implementations, business rules, infrastructure concerns, or anything context-specific. If it's only relevant to one bounded context, it goes in `packages/domain/<context>/`. This package should change very rarely — it's the most stable dependency in the graph.

**What it may import.** Nothing from the monorepo. Only external utility libraries (`uuid`, `nanoid`). This is the innermost ring.

---

### 2.3.2 `packages/domain/` — Domain Models (Per Bounded Context)

```
packages/domain/
├── document-processing/
│   ├── entities/
│   ├── value-objects/
│   ├── aggregates/
│   ├── events/
│   ├── services/
│   ├── factories/
│   ├── policies/
│   └── index.ts
├── seo-analytics/
│   └── ...  (same structure)
├── ai-recommendations/
├── user-auth/
├── cms-content/
├── notifications/
├── scheduling/
├── billing/
└── package.json
```

**Why it exists.** This is the heart of the system — the domain layer where all business rules, invariants, and domain logic live. Each subdirectory is a **bounded context**, fully isolated from the others. A bounded context owns its own ubiquitous language: "Document" in the document-processing context means something different from "Document" in CMS content.

**What goes in it.** Entities (objects with identity and lifecycle), value objects (immutable, identity-less data holders), aggregate roots (consistency boundaries), domain events (facts about what happened), domain services (stateless operations that don't belong to a single entity), factories (complex object creation), and policies (business rules that can be composed and evaluated).

**What does NOT belong.** Persistence logic (no SQL, no ORM decorators, no `@Column`), HTTP concepts (no request/response), external API calls, or any framework-specific code. The domain layer must be testable with zero infrastructure — pure TypeScript, zero side effects. If you need to call an external service, define an interface here and implement it in `packages/infrastructure/`.

**What it may import.** Only `@aniket/core`. No other package. This is a strict rule enforced by ESLint's `import/no-restricted-paths` and Turborepo's dependency graph.

---

### 2.3.3 `packages/application/` — Use Cases (Per Bounded Context)

```
packages/application/
├── document-processing/
│   ├── commands/
│   │   ├── upload-document/
│   │   │   ├── upload-document.command.ts
│   │   │   ├── upload-document.handler.ts
│   │   │   └── upload-document.dto.ts
│   │   └── ...
│   ├── queries/
│   │   ├── get-document/
│   │   │   ├── get-document.query.ts
│   │   │   ├── get-document.handler.ts
│   │   │   └── get-document.dto.ts
│   │   └── ...
│   └── index.ts
├── seo-analytics/
│   └── ...
├── ai-recommendations/
├── user-auth/
├── cms-content/
├── notifications/
├── scheduling/
├── billing/
└── package.json
```

**Why it exists.** The application layer orchestrates domain objects to fulfill user intentions (use cases). It follows the CQRS pattern: commands mutate state, queries read state. Each use case is a single-responsibility class with one `execute()` method. This layer coordinates transactions, emits integration events, and maps between DTOs and domain objects.

**What goes in it.** Command handlers (e.g., `UploadDocumentHandler` calls `DocumentFactory.create()`, then `IDocumentRepository.save()`), query handlers (e.g., `GetDocumentHandler` calls a read-optimized repository), DTOs (plain data structures for input/output serialization), and application-level services (e.g., an orchestrator that coordinates multiple aggregates within a transaction boundary). Each use case defines its input DTO, output DTO, and error cases.

**What does NOT belong.** Domain rules (those belong in domain entities/services), infrastructure details (database connections, HTTP clients), or presentation concerns (HTTP status codes, response formatting). The application layer should be testable by mocking repository and service interfaces.

**What it may import.** `@aniket/core`, `@aniket/domain`, `@aniket/events` (for publishing integration events). It must **not** import `@aniket/infrastructure`.

---

### 2.3.4 `packages/infrastructure/` — External Adapters

```
packages/infrastructure/
├── database/
│   ├── repositories/       # Concrete repository implementations (Knex/Drizzle)
│   ├── mappers/             # Domain ↔ persistence model mappers
│   ├── models/              # Database row types / ORM models
│   └── connection.ts        # Connection pool management
├── cache/
│   ├── redis-client.ts      # Redis connection wrapper
│   └── cache-repository.ts  # Cache-aside pattern implementation
├── messaging/
│   ├── pubsub-publisher.ts  # GCP Pub/Sub publisher
│   ├── pubsub-subscriber.ts # GCP Pub/Sub subscriber
│   └── event-bus.ts         # Domain event → integration event bridge
├── storage/
│   ├── gcs-adapter.ts       # Google Cloud Storage adapter
│   └── local-adapter.ts     # Local filesystem (dev environment)
├── ai-providers/
│   ├── openai-adapter.ts    # OpenAI API client
│   ├── gemini-adapter.ts    # Google Gemini API client
│   └── ai-service.ts        # Provider-agnostic abstraction
├── email/
│   ├── sendgrid-adapter.ts  # SendGrid email sender
│   └── email-service.ts     # IEmailService implementation
├── external-apis/
│   ├── google-search-console.ts
│   ├── google-analytics.ts
│   └── pagespeed-insights.ts
└── package.json
```

**Why it exists.** The infrastructure layer implements the interfaces defined in the domain and application layers. It is the only layer that knows about specific technologies — Postgres via Knex, Redis via ioredis, GCS via `@google-cloud/storage`, Pub/Sub via `@google-cloud/pubsub`. By isolating all technology-specific code here, we can swap databases, message brokers, or AI providers without touching a single line of business logic.

**What goes in it.** Concrete repository classes that implement `IDocumentRepository` using SQL queries. Data mappers that convert between domain entities and database rows (the domain model and persistence model are **never** the same class). Cache wrappers, message publishers/subscribers, file storage adapters, email senders, and API clients for third-party services. Each adapter has its own unit tests using testcontainers or API mocks.

**What does NOT belong.** Business rules, domain validation, use-case orchestration, or HTTP routing. If you find yourself writing an `if` statement that encodes a business decision (e.g., "if file size > 10MB, reject"), that logic belongs in a domain policy, not in an infrastructure adapter. The infrastructure layer is purely mechanical — it translates between the domain's language and the external world's protocols.

**What it may import.** `@aniket/core`, `@aniket/domain` (for entity types and repository interfaces), `@aniket/config`, `@aniket/shared`. It must **not** import `@aniket/application`.

---

### 2.3.5 `packages/events/` — Event Definitions & Bus

```
packages/events/
├── src/
│   ├── definitions/
│   │   ├── document-processing.events.ts
│   │   ├── seo-analytics.events.ts
│   │   ├── ai-recommendations.events.ts
│   │   ├── user-auth.events.ts
│   │   ├── cms-content.events.ts
│   │   ├── notifications.events.ts
│   │   ├── scheduling.events.ts
│   │   ├── billing.events.ts
│   │   └── index.ts
│   ├── bus/
│   │   ├── event-bus.interface.ts    # IEventBus abstraction
│   │   ├── in-memory-event-bus.ts    # Dev/test implementation
│   │   └── pubsub-event-bus.ts       # Production (GCP Pub/Sub)
│   └── handlers/
│       ├── handler-registry.ts       # Maps event types → handler functions
│       └── handler.interface.ts      # IEventHandler<TEvent>
└── package.json
```

**Why it exists.** Bounded contexts must communicate without creating direct coupling. Events are the primary integration mechanism. When a document is uploaded in the document-processing context, a `DocumentUploaded` event is published. The billing context listens to track usage, the notifications context listens to send a confirmation email, and the SEO context listens to trigger an audit. This package owns the event contracts (interfaces) and the bus abstraction.

**What goes in it.** TypeScript interfaces for every integration event (strongly typed with `aggregateId`, `timestamp`, `payload`). The event bus abstraction (`IEventBus` with `publish()` and `subscribe()`). In-memory and Pub/Sub implementations of the bus. A handler registry that maps event types to handler functions for the subscriber side.

**What does NOT belong.** Domain events internal to a single aggregate (those are managed by `AggregateRoot` in `packages/core`). Business logic triggered by events (that belongs in `packages/application` as event-driven use cases). Infrastructure-specific Pub/Sub configuration (that goes in `packages/infrastructure/messaging`).

**What it may import.** `@aniket/core` (for base event interfaces), `@aniket/shared` (for shared types). It must **not** import domain or application packages — events are the **contract** between contexts, not the implementation.

---

### 2.3.6 `packages/shared/` — Shared Utilities

```
packages/shared/
├── src/
│   ├── types/
│   │   ├── pagination.ts         # PaginatedResult<T>, PaginationParams
│   │   ├── sort.ts               # SortDirection, SortField
│   │   ├── api-response.ts       # ApiResponse<T>, ApiError
│   │   └── common.ts             # Nullable<T>, Optional<T>, DeepPartial<T>
│   ├── utils/
│   │   ├── date.ts               # Date formatting, timezone helpers
│   │   ├── string.ts             # Slug generation, sanitization
│   │   ├── crypto.ts             # Hashing, token generation
│   │   └── retry.ts              # Exponential backoff utility
│   ├── constants/
│   │   ├── mime-types.ts         # Allowed MIME type whitelist
│   │   ├── http-status.ts        # HTTP status code enum
│   │   └── limits.ts             # System-wide limits (max file size, rate limits)
│   └── validators/
│       ├── email.ts              # Email format validation
│       ├── url.ts                # URL format validation
│       └── file.ts               # File extension/size validation
└── package.json
```

**Why it exists.** Cross-cutting utilities that are genuinely shared across multiple contexts and layers. This is the "toolbox" package — pure functions and type definitions with zero business semantics.

**What goes in it.** Generic TypeScript types (pagination, API response wrappers), utility functions (string manipulation, date formatting, retry logic), system-wide constants (MIME type lists, rate limits), and format validators (email, URL). Everything here is stateless, side-effect-free, and context-agnostic.

**What does NOT belong.** Anything domain-specific. If a utility is only used by one bounded context, it belongs in that context's directory. This package should not become a dumping ground for miscellaneous code — every addition must be justified by usage in 2+ contexts.

**What it may import.** External utility libraries only (e.g., `date-fns`, `validator`). No internal monorepo packages.

---

### 2.3.7 `packages/config/` — Configuration Management

```
packages/config/
├── src/
│   ├── database.config.ts     # DB host, port, pool size, SSL
│   ├── redis.config.ts        # Redis connection, sentinel config
│   ├── auth.config.ts         # JWT secrets, OAuth client IDs
│   ├── ai.config.ts           # API keys, model selection, rate limits
│   ├── storage.config.ts      # GCS bucket names, signed URL expiry
│   ├── app.config.ts          # App name, environment, log level
│   └── index.ts               # Unified config loader with validation
└── package.json
```

**Why it exists.** Configuration is loaded once at startup and injected into infrastructure adapters. Centralizing it in a single package ensures consistent validation (using Zod schemas) and prevents scattered `process.env` access throughout the codebase. Every config value is typed, validated, and fails fast at startup if missing.

**What goes in it.** One config file per infrastructure concern. Each exports a validated configuration object. The `index.ts` barrel aggregates all configs and provides a single `loadConfig()` function. Secrets are loaded from environment variables (via `.env` in development, GCP Secret Manager in production).

**What does NOT belong.** Business configuration (e.g., "maximum allowed file size" is a domain policy in `packages/domain`, not a config value). Feature flags (use a dedicated feature-flag service like LaunchDarkly or Unleash). Runtime-mutable settings that need a database.

**What it may import.** `@aniket/shared` (for shared types). External: `zod` for schema validation, `dotenv` for local development.

---

## 2.4 `database/` — Schema & Migrations

```
database/
├── migrations/
│   ├── 20260101000000_create_users.ts
│   ├── 20260101000001_create_documents.ts
│   ├── 20260101000002_create_processing_jobs.ts
│   └── ...
├── seeds/
│   ├── development/
│   │   ├── 01_users.ts
│   │   ├── 02_documents.ts
│   │   └── ...
│   └── test/
│       └── ...
└── knexfile.ts
```

**Why it exists.** Database schema evolution must be version-controlled, reviewable, and reproducible. Migrations are the single source of truth for the database schema. They run in CI/CD pipelines and are applied idempotently before deployment. This is deliberately **outside** `packages/infrastructure` because schema changes are a cross-cutting concern owned by the platform team, not individual bounded contexts.

**What goes in it.** Forward-only migration files (we use timestamps, not sequence numbers, to avoid merge conflicts). Seed files organized by environment. The Knex configuration file with per-environment connection settings.

**What does NOT belong.** Application code, query builders, or ORM model definitions. Migrations should contain raw SQL or Knex schema builder calls only. No business logic.

**What it may import.** `@aniket/config` (for database connection details). Knex as a direct dependency.

---

## 2.5 `tests/` — Quality Assurance

```
tests/
├── unit/                  # Fast, isolated tests (mocked dependencies)
├── integration/           # Tests with real DB/Redis (testcontainers)
├── e2e/                   # Full API endpoint tests (supertest)
├── load/                  # Performance tests (k6/artillery)
└── fixtures/              # Shared test data factories
```

**Why it exists.** While each package has co-located unit tests (`.spec.ts` files next to source), cross-cutting tests that span multiple packages or require infrastructure live here. The test pyramid is enforced: unit tests are fast and numerous (< 5ms each), integration tests use Testcontainers for real Postgres/Redis, e2e tests boot the full API, and load tests validate performance under stress.

**What goes in it.** `unit/` — tests for complex domain logic that benefits from shared fixtures. `integration/` — repository tests against a real database, cache tests against real Redis, messaging tests against a real Pub/Sub emulator. `e2e/` — full HTTP request/response tests using `supertest` against a running API instance. `load/` — k6 or Artillery scripts for stress testing critical paths. `fixtures/` — factory functions (`createTestUser()`, `createTestDocument()`) shared across test types.

**What does NOT belong.** Frontend component tests (those live in `apps/web/`). Linting or type-checking (those are CI pipeline steps, not test files). Manual test scripts or Postman collections (those go in `docs/`).

**What it may import.** All `@aniket/*` packages as needed for test setup. Test utilities: `vitest`, `supertest`, `testcontainers`, `@faker-js/faker`.

---

## 2.6 `infra/` — Infrastructure as Code

```
infra/
├── terraform/
│   ├── environments/
│   │   ├── dev/
│   │   ├── staging/
│   │   └── prod/
│   ├── modules/
│   │   ├── cloud-run/
│   │   ├── cloud-sql/
│   │   ├── redis/
│   │   ├── pubsub/
│   │   ├── gcs/
│   │   └── vpc/
│   └── main.tf
├── docker/
│   ├── docker-compose.yml       # Local development environment
│   ├── docker-compose.test.yml  # Integration test environment
│   └── Dockerfile.base          # Shared base image
└── k8s/
    ├── base/                     # Kustomize base manifests
    ├── overlays/
    │   ├── dev/
    │   ├── staging/
    │   └── prod/
    └── kustomization.yaml
```

**Why it exists.** All cloud infrastructure is defined as code, version-controlled, and applied through CI/CD. Terraform modules define GCP resources (Cloud Run, Cloud SQL, Memorystore Redis, Pub/Sub topics, GCS buckets, VPC networks). Docker configurations provide parity between local development and production. Kubernetes manifests (if migrating from Cloud Run to GKE) use Kustomize for environment-specific overrides.

**What goes in it.** Terraform modules (one per GCP service), environment-specific tfvars, Docker Compose files for local and CI environments, Kubernetes manifests with Kustomize overlays, and Helm charts if needed.

**What does NOT belong.** Application code, secrets in plaintext (use Terraform's GCP Secret Manager integration or sealed secrets for K8s), or one-off scripts (those go in `scripts/`).

**What it may import.** N/A — infrastructure code does not import TypeScript packages. It references Docker images built from `apps/`.

---

## 2.7 `scripts/`, `docs/`, `.github/`

### `scripts/`
Developer automation: `setup.sh` (first-time setup), `migrate.sh` (run migrations), `seed.sh` (seed dev data), `generate-types.sh` (generate API client types), `check-deps.sh` (circular dependency detection). These are shell scripts or ts-node scripts that automate repetitive tasks.

### `docs/`
Architecture Decision Records (ADRs), system diagrams (Mermaid/Excalidraw), API documentation (OpenAPI specs), runbooks (incident response procedures), and onboarding guides. This document lives here.

### `.github/workflows/`
CI/CD pipeline definitions: `ci.yml` (lint → type-check → test → build on every PR), `deploy-staging.yml` (auto-deploy on merge to `develop`), `deploy-prod.yml` (manual approval + deploy on merge to `main`), `migration.yml` (run database migrations), `security.yml` (dependency vulnerability scanning).

---

# Section 3: Domain-Driven Design

Each bounded context below defines the complete set of DDD tactical artifacts. The contexts communicate exclusively through integration events defined in `packages/events/`.

---

## 3.1 Document Processing

> **Bounded Context:** The core revenue-generating context. Handles file uploads, image resizing, PDF manipulation, OCR text extraction, and format conversion.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **Document** | `id: DocumentId`, `userId: UserId`, `filename: string`, `mimeType: MimeType`, `sizeBytes: FileSize`, `status: DocumentStatus`, `toolId: ToolId`, `storageUrl: string`, `createdAt: Date`, `updatedAt: Date` | The primary entity representing an uploaded file. Tracks lifecycle from upload through processing to completion. |
| **ProcessingJob** | `id: JobId`, `documentId: DocumentId`, `toolId: ToolId`, `params: ProcessingParams`, `status: JobStatus`, `progress: number`, `startedAt: Date`, `completedAt: Date`, `error: string \| null`, `retryCount: number` | Represents a single processing operation on a document. Tracks execution status, progress percentage, and failure details. |
| **ProcessingResult** | `id: ResultId`, `jobId: JobId`, `outputUrl: string`, `outputSize: FileSize`, `format: OutputFormat`, `metadata: ResultMetadata`, `createdAt: Date` | The output artifact of a completed processing job. Stores the URL to the processed file and relevant metadata. |

### Value Objects

- **FileSize** — Wraps a numeric `bytes` value with validation (min: 1 byte, max: 100MB for free tier, 500MB for paid). Provides helper methods: `toKB()`, `toMB()`, `isWithinLimit(tier: PricingTier)`.
- **MimeType** — Enum-backed value object. Allowed types: `image/jpeg`, `image/png`, `image/webp`, `image/svg+xml`, `application/pdf`, `image/tiff`. Provides `isImage()`, `isPdf()`, `isSupported()` predicates.
- **ProcessingParams** — Immutable parameter set for a processing operation: `width?: number`, `height?: number`, `quality?: number` (1-100), `targetSizeKB?: number`, `outputFormat?: OutputFormat`, `dpi?: number`, `ocrLanguage?: string`.
- **DocumentStatus** — Enum: `UPLOADED`, `QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`, `CANCELLED`. Enforces valid state transitions (e.g., cannot go from `COMPLETED` back to `UPLOADED`).
- **JobStatus** — Enum: `PENDING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `CANCELLED`, `RETRYING`. Separate from `DocumentStatus` because a document can have multiple jobs.
- **OutputFormat** — Enum: `JPEG`, `PNG`, `WEBP`, `PDF`, `SVG`, `TIFF`. Validates conversion compatibility.
- **ToolId** — Typed identifier wrapping a string. Represents which tool the user selected (e.g., `image-resize`, `pdf-compress`, `ocr-extract`).

### Aggregates

**Document** is the aggregate root. It owns `ProcessingJob[]` and transitively `ProcessingResult[]`. All mutations to jobs and results go through the `Document` aggregate to maintain invariants:
- A document can have at most 5 concurrent processing jobs.
- A document in `CANCELLED` status cannot spawn new jobs.
- The document's status is derived from its jobs' statuses.

### Repositories

- **IDocumentRepository** — `save(doc: Document): Promise<Result<void, PersistenceError>>`, `findById(id: DocumentId): Promise<Result<Document, NotFoundError>>`, `findByUserId(userId: UserId, pagination: PaginationParams): Promise<PaginatedResult<Document>>`, `findByStatus(status: DocumentStatus): Promise<Document[]>`, `delete(id: DocumentId): Promise<Result<void, PersistenceError>>`.
- **IProcessingJobRepository** — `save(job: ProcessingJob): Promise<Result<void, PersistenceError>>`, `findById(id: JobId): Promise<Result<ProcessingJob, NotFoundError>>`, `findByDocumentId(docId: DocumentId): Promise<ProcessingJob[]>`, `findPending(limit: number): Promise<ProcessingJob[]>`, `countActiveByUser(userId: UserId): Promise<number>`.

### Domain Services

- **ImageResizeService** — Orchestrates image dimension/quality manipulation. Validates that requested dimensions don't exceed source dimensions by more than 4x (upscaling limit). Calls the `IImageProcessor` interface (implemented in infrastructure by Sharp).
- **PdfProcessorService** — Handles PDF compression, page extraction, merge, and split operations. Validates page ranges and enforces maximum page count limits.
- **OcrExtractionService** — Manages OCR text extraction with language detection. Validates that the input is a supported image format for OCR. Coordinates multi-page PDF OCR by splitting into images first.
- **FormatConversionService** — Validates conversion compatibility (e.g., SVG → PNG is allowed, PDF → JPEG requires rasterization). Maintains a conversion matrix of supported source → target format pairs.

### Factories

- **DocumentFactory.create(userId, file, toolId)** — Validates file size, MIME type, and user quotas. Returns `Result<Document, ValidationError>`. Sets initial status to `UPLOADED`. Generates a unique `DocumentId`.
- **ProcessingJobFactory.create(document, toolId, params)** — Validates that the document is in a processable state and that params are valid for the selected tool. Returns `Result<ProcessingJob, ValidationError>`.

### Policies

- **MaxFileSizePolicy** — Evaluates `document.sizeBytes` against the user's tier limit. Free: 10MB, Pro: 100MB, Enterprise: 500MB.
- **AllowedMimeTypePolicy** — Checks that `document.mimeType` is in the allowed set for the selected tool.
- **DailyQuotaPolicy** — Checks that the user has not exceeded their daily processing quota (Free: 10/day, Pro: 500/day, Enterprise: unlimited).
- **ConcurrentJobLimitPolicy** — Ensures no more than N jobs are running simultaneously per user (Free: 2, Pro: 10, Enterprise: 50).

### DTOs

- **CreateDocumentDTO** — `{ userId: string, filename: string, mimeType: string, sizeBytes: number, toolId: string }`
- **ProcessingJobDTO** — `{ documentId: string, toolId: string, params: { width?: number, height?: number, quality?: number, format?: string } }`
- **ProcessingResultDTO** — `{ jobId: string, outputUrl: string, outputSize: number, format: string, metadata: Record<string, unknown> }`
- **DocumentResponseDTO** — `{ id: string, filename: string, status: string, toolId: string, jobs: ProcessingJobDTO[], createdAt: string }`

### Domain Events

- **DocumentUploaded** — `{ documentId, userId, filename, mimeType, sizeBytes, toolId, timestamp }`. Triggers storage confirmation, billing usage tracking, and audit logging.
- **ProcessingStarted** — `{ jobId, documentId, toolId, params, timestamp }`. Triggers progress tracking and real-time UI updates via WebSocket.
- **ProcessingCompleted** — `{ jobId, documentId, outputUrl, outputSize, duration, timestamp }`. Triggers notification, billing metering, and analytics recording.
- **ProcessingFailed** — `{ jobId, documentId, error, retryCount, timestamp }`. Triggers error notification, retry scheduling (if under max retries), and incident alerting.

### Commands & Queries

**Commands:**
- `UploadDocument { userId, file, toolId }` → Validates, stores, creates Document entity.
- `StartProcessing { documentId, params }` → Creates ProcessingJob, publishes to worker queue.
- `CancelProcessing { jobId }` → Transitions job to CANCELLED, kills running worker.
- `RetryProcessing { jobId }` → Resets job status to PENDING, increments retry count.

**Queries:**
- `GetDocument { documentId }` → Returns full Document with jobs and results.
- `GetDocumentsByUser { userId, pagination, filters }` → Paginated document list with status filtering.
- `GetProcessingStatus { jobId }` → Real-time job status with progress percentage.
- `GetProcessingHistory { userId, dateRange }` → Historical processing data for analytics.

### Use Cases

- **UploadDocumentUseCase** — Validates file via policies (size, MIME, quota), uploads to GCS via `IStorageService`, creates Document via factory, persists via repository, publishes `DocumentUploaded` event.
- **ProcessImageUseCase** — Creates ProcessingJob, delegates to `ImageResizeService`, stores result in GCS, updates job status, publishes `ProcessingCompleted` or `ProcessingFailed`.
- **ProcessPdfUseCase** — Similar flow for PDF operations (compress, split, merge, extract pages).
- **ExtractOcrUseCase** — Sends image to OCR service, stores extracted text, handles multi-page PDFs by splitting.
- **GetProcessingStatusUseCase** — Fetches job from repository, maps to DTO, optionally checks worker queue position.

---

## 3.2 SEO & Analytics

> **Bounded Context:** Manages website SEO auditing, keyword tracking, SERP analysis, page speed monitoring, and analytics aggregation.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **SeoAudit** | `id: AuditId`, `siteId: SiteId`, `userId: UserId`, `url: URL`, `score: SeoScore`, `issues: AuditIssue[]`, `status: AuditStatus`, `crawlDepth: number`, `pagesAnalyzed: number`, `startedAt: Date`, `completedAt: Date` | A comprehensive SEO audit of a website or specific URL. Contains aggregated scores and a list of detected issues. |
| **KeywordRanking** | `id: RankingId`, `siteId: SiteId`, `keyword: Keyword`, `position: number`, `previousPosition: number`, `searchEngine: SearchEngine`, `url: URL`, `trackedAt: Date` | Tracks a keyword's SERP position over time for a specific site. |
| **PageAnalysis** | `id: AnalysisId`, `auditId: AuditId`, `url: URL`, `title: string`, `metaDescription: string`, `headings: HeadingStructure`, `images: ImageAnalysis[]`, `links: LinkAnalysis`, `performance: PerformanceMetrics`, `accessibility: AccessibilityScore` | Detailed per-page analysis within an audit, covering on-page SEO factors. |
| **Site** | `id: SiteId`, `userId: UserId`, `domain: Domain`, `verificationStatus: VerificationStatus`, `gscConnected: boolean`, `gaConnected: boolean`, `createdAt: Date` | Represents a registered website that the user monitors for SEO. |

### Value Objects

- **SeoScore** — Numeric score 0-100 with category classification: `EXCELLENT` (90-100), `GOOD` (70-89), `NEEDS_IMPROVEMENT` (50-69), `POOR` (0-49). Immutable with comparison methods.
- **Keyword** — Wraps a search query string with normalization (lowercase, trim, max 200 chars). Includes `searchVolume?: number`, `difficulty?: number`, `cpc?: number`.
- **AuditIssue** — `{ type: IssueType, severity: IssueSeverity, element: string, description: string, recommendation: string, affectedUrl: string }`. Severity: `CRITICAL`, `WARNING`, `INFO`.
- **HeadingStructure** — `{ h1Count: number, h2Count: number, ..., hierarchy: string[], isValid: boolean }`. Validates proper heading nesting.
- **PerformanceMetrics** — `{ ttfb: number, fcp: number, lcp: number, cls: number, fid: number, speedIndex: number }`. Core Web Vitals with threshold evaluation.
- **Domain** — Validated domain string (no protocol, no path). Provides `toUrl()`, `isSubdomain()`.
- **SearchEngine** — Enum: `GOOGLE`, `BING`, `YAHOO`. Determines SERP API to use.

### Aggregates

**SeoAudit** is the aggregate root, owning `PageAnalysis[]`. An audit enforces the invariant that all page analyses belong to the same domain and that the audit score is recomputed whenever a page analysis is added or updated.

**Site** is a separate aggregate root, owning `KeywordRanking[]`. Site enforces that keyword tracking limits align with the user's pricing tier.

### Repositories

- **ISeoAuditRepository** — `save`, `findById`, `findBySiteId`, `findByUserId`, `findLatestBySiteId`, `deleteOlderThan(date)`.
- **IKeywordRankingRepository** — `save`, `findBySiteId`, `findByKeyword`, `findHistorical(siteId, keyword, dateRange)`, `bulkSave(rankings[])`.
- **ISiteRepository** — `save`, `findById`, `findByUserId`, `findByDomain`, `delete`.
- **IPageAnalysisRepository** — `save`, `findByAuditId`, `findByUrl`.

### Domain Services

- **SeoScoringService** — Calculates composite SEO score from individual page analyses. Weights: content (30%), technical (25%), performance (25%), accessibility (20%).
- **KeywordTrackingService** — Orchestrates keyword position checks across search engines. Compares with previous position to determine movement (up/down/stable).
- **LinkAnalysisService** — Evaluates internal/external link structure, detects broken links, analyzes anchor text diversity.
- **CompetitorAnalysisService** — Compares site's SEO metrics against competitor domains for the same keywords.

### Factories

- **SeoAuditFactory.create(siteId, userId, url, crawlDepth)** — Validates URL accessibility, initializes audit with `IN_PROGRESS` status.
- **SiteFactory.create(userId, domain)** — Validates domain format, checks for duplicates, initializes with `PENDING_VERIFICATION` status.

### Policies

- **MaxKeywordsPerSitePolicy** — Free: 10 keywords, Pro: 500, Enterprise: 5000.
- **AuditCooldownPolicy** — Minimum 24 hours between full audits for free tier, 1 hour for Pro.
- **CrawlDepthPolicy** — Free: 10 pages, Pro: 500, Enterprise: 10000.
- **SiteVerificationPolicy** — Domain must be verified (DNS TXT or HTML file) before full audits.

### DTOs

- **CreateSeoAuditDTO** — `{ siteId: string, url: string, crawlDepth: number }`
- **SeoAuditResultDTO** — `{ id, url, score, issueCount, issuesBySeverity, pagesAnalyzed, completedAt }`
- **KeywordRankingDTO** — `{ keyword, position, previousPosition, change, searchEngine, url, trackedAt }`
- **SiteDTO** — `{ id, domain, verificationStatus, connectedIntegrations, keywordCount, lastAuditScore }`

### Domain Events

- **AuditStarted** — `{ auditId, siteId, userId, url, crawlDepth, timestamp }`
- **AuditCompleted** — `{ auditId, siteId, score, issueCount, pagesAnalyzed, duration, timestamp }`
- **KeywordPositionChanged** — `{ siteId, keyword, oldPosition, newPosition, searchEngine, timestamp }`
- **SiteVerified** — `{ siteId, userId, domain, verificationMethod, timestamp }`
- **CriticalIssueDetected** — `{ auditId, siteId, issueType, description, affectedUrl, timestamp }`

### Commands & Queries

**Commands:** `RunSeoAudit`, `AddKeywordTracking`, `RemoveKeywordTracking`, `VerifySite`, `ConnectGSC`, `ConnectGA`.
**Queries:** `GetAuditResults`, `GetKeywordRankings`, `GetKeywordHistory`, `GetSiteOverview`, `GetCompetitorComparison`, `GetCoreWebVitals`.

### Use Cases

- **RunSeoAuditUseCase** — Validates cooldown policy, initiates crawl, dispatches to worker, aggregates page analyses, computes score.
- **TrackKeywordUseCase** — Validates keyword quota, checks SERP API, stores ranking, publishes position-change events.
- **GetSeoReportUseCase** — Aggregates audit results, keyword trends, and competitor data into a comprehensive report DTO.
- **VerifySiteUseCase** — Checks DNS TXT record or HTML meta tag, updates site verification status.

---

## 3.3 AI & Recommendations

> **Bounded Context:** Manages AI-powered content analysis, SEO recommendations, content generation assistance, and intelligent insights.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **AiAnalysis** | `id: AnalysisId`, `userId: UserId`, `sourceType: SourceType`, `sourceId: string`, `provider: AiProvider`, `model: AiModel`, `prompt: string`, `response: string`, `tokenUsage: TokenUsage`, `latency: number`, `status: AnalysisStatus`, `createdAt: Date` | A single AI inference request and its response. Tracks provider, model, token usage, and latency for cost optimization. |
| **Recommendation** | `id: RecommendationId`, `analysisId: AnalysisId`, `userId: UserId`, `type: RecommendationType`, `title: string`, `description: string`, `priority: Priority`, `impact: ImpactScore`, `effort: EffortScore`, `status: RecommendationStatus`, `appliedAt: Date \| null` | An actionable recommendation generated by AI analysis. Ranked by impact/effort ratio. |
| **ContentSuggestion** | `id: SuggestionId`, `analysisId: AnalysisId`, `originalContent: string`, `suggestedContent: string`, `rationale: string`, `category: SuggestionCategory`, `confidence: number` | A specific content change suggestion (title rewrite, meta description improvement, heading restructure). |
| **AiConversation** | `id: ConversationId`, `userId: UserId`, `context: ConversationContext`, `messages: ConversationMessage[]`, `tokenBudget: number`, `tokensUsed: number`, `createdAt: Date` | A multi-turn AI conversation for interactive content assistance. |

### Value Objects

- **TokenUsage** — `{ promptTokens: number, completionTokens: number, totalTokens: number, estimatedCost: number }`. Immutable, calculated per-request.
- **AiProvider** — Enum: `OPENAI`, `GEMINI`, `ANTHROPIC`, `LOCAL`. Provider abstraction for multi-model support.
- **AiModel** — `{ provider: AiProvider, name: string, version: string, contextWindow: number, costPer1kTokens: number }`.
- **ImpactScore** — Numeric 1-10 representing estimated SEO impact. Includes `category: 'traffic' | 'ranking' | 'engagement' | 'technical'`.
- **EffortScore** — Numeric 1-10 representing implementation effort. `LOW` (1-3), `MEDIUM` (4-6), `HIGH` (7-10).
- **Priority** — Calculated from `impact / effort` ratio. Enum: `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`.
- **SourceType** — Enum: `PAGE`, `DOCUMENT`, `KEYWORD`, `SITE`, `CONTENT`. What the AI is analyzing.
- **ConversationContext** — `{ siteId?: string, pageUrl?: string, topic?: string, instructions: string }`.

### Aggregates

**AiAnalysis** is the aggregate root owning `Recommendation[]` and `ContentSuggestion[]`. Invariant: recommendations can only be generated from a completed analysis. The total token usage is tracked at the analysis level.

**AiConversation** is a separate aggregate, owning `ConversationMessage[]`. Invariant: total tokens used must not exceed `tokenBudget`.

### Repositories

- **IAiAnalysisRepository** — `save`, `findById`, `findByUserId`, `findBySourceId`, `countTokensByUser(userId, dateRange)`.
- **IRecommendationRepository** — `save`, `findById`, `findByUserId`, `findByStatus`, `findByPriority`, `markAsApplied(id)`.
- **IAiConversationRepository** — `save`, `findById`, `findByUserId`, `delete`.

### Domain Services

- **AiOrchestrationService** — Selects the optimal provider/model based on task type, cost, and latency requirements. Implements fallback logic (if OpenAI is down, fall back to Gemini).
- **RecommendationScoringService** — Computes `Priority` from `ImpactScore` and `EffortScore`. Applies user context (industry, site size) as weight modifiers.
- **ContentAnalysisService** — Analyzes content for SEO best practices: keyword density, readability (Flesch-Kincaid), sentiment, and topical relevance.
- **PromptTemplateService** — Manages and renders prompt templates for different analysis types. Ensures consistent prompt engineering across the platform.

### Factories

- **AiAnalysisFactory.create(userId, sourceType, sourceId, provider, model)** — Validates source exists and user has AI quota remaining.
- **RecommendationFactory.fromAnalysis(analysis, rawSuggestions)** — Parses AI response into structured recommendations with scoring.

### Policies

- **DailyTokenBudgetPolicy** — Free: 10k tokens/day, Pro: 500k, Enterprise: 5M.
- **ModelAccessPolicy** — Free tier limited to GPT-3.5/Gemini Flash. Pro/Enterprise get GPT-4/Gemini Pro.
- **ConversationLengthPolicy** — Max 50 messages per conversation. Max 10 active conversations per user.
- **RateLimitPolicy** — Max 10 AI requests/minute for free, 60 for Pro, 300 for Enterprise.

### DTOs

- **CreateAiAnalysisDTO** — `{ sourceType, sourceId, analysisType, preferredProvider? }`
- **RecommendationDTO** — `{ id, title, description, priority, impact, effort, status, category }`
- **ContentSuggestionDTO** — `{ original, suggested, rationale, category, confidence }`
- **AiConversationDTO** — `{ id, context, messages[], tokensUsed, tokenBudget }`

### Domain Events

- **AnalysisCompleted** — `{ analysisId, userId, sourceType, sourceId, recommendationCount, tokenUsage, timestamp }`
- **RecommendationApplied** — `{ recommendationId, userId, type, timestamp }`
- **TokenBudgetExceeded** — `{ userId, currentUsage, limit, tier, timestamp }`
- **ProviderFallbackTriggered** — `{ originalProvider, fallbackProvider, reason, timestamp }`

### Commands & Queries

**Commands:** `RequestAnalysis`, `ApplyRecommendation`, `DismissRecommendation`, `StartConversation`, `SendMessage`, `SetPreferredProvider`.
**Queries:** `GetAnalysisResults`, `GetRecommendations`, `GetRecommendationsByPriority`, `GetTokenUsage`, `GetConversationHistory`.

### Use Cases

- **AnalyzeContentUseCase** — Validates token budget, selects provider, constructs prompt, calls AI, parses response into recommendations/suggestions, persists, publishes event.
- **ApplyRecommendationUseCase** — Marks recommendation as applied, triggers content update (if auto-apply is enabled), logs for analytics.
- **GetAiInsightsUseCase** — Aggregates recommendations across sources, ranks by priority, returns dashboard-ready insights.
- **ChatWithAiUseCase** — Manages multi-turn conversation, enforces token budget, maintains context window.

---

## 3.4 User & Authentication

> **Bounded Context:** Manages user identity, authentication, authorization, team management, and account lifecycle.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **User** | `id: UserId`, `email: Email`, `name: string`, `avatarUrl: string`, `role: UserRole`, `status: AccountStatus`, `preferences: UserPreferences`, `lastLoginAt: Date`, `createdAt: Date`, `updatedAt: Date` | The core user identity. Linked to an auth provider (Google, GitHub, email/password). |
| **Team** | `id: TeamId`, `name: string`, `ownerId: UserId`, `plan: PricingPlan`, `memberCount: number`, `maxMembers: number`, `createdAt: Date` | A team/organization that owns shared resources (sites, documents, audits). |
| **TeamMember** | `id: MemberId`, `teamId: TeamId`, `userId: UserId`, `role: TeamRole`, `invitedBy: UserId`, `joinedAt: Date` | Associates a user with a team and defines their permissions within that team. |
| **Session** | `id: SessionId`, `userId: UserId`, `token: HashedToken`, `deviceInfo: DeviceInfo`, `ipAddress: string`, `expiresAt: Date`, `createdAt: Date` | An active authentication session for session-based flows. |
| **ApiKey** | `id: ApiKeyId`, `userId: UserId`, `name: string`, `keyHash: HashedToken`, `permissions: Permission[]`, `lastUsedAt: Date`, `expiresAt: Date`, `createdAt: Date` | API key for programmatic access with scoped permissions. |

### Value Objects

- **Email** — Validated email string. Normalized to lowercase. Provides `domain()`, `isDisposable()`.
- **UserRole** — Enum: `SUPER_ADMIN`, `ADMIN`, `USER`. System-level role.
- **TeamRole** — Enum: `OWNER`, `ADMIN`, `EDITOR`, `VIEWER`. Team-scoped role.
- **AccountStatus** — Enum: `ACTIVE`, `SUSPENDED`, `DEACTIVATED`, `PENDING_VERIFICATION`.
- **PricingPlan** — Enum: `FREE`, `PRO`, `ENTERPRISE`. Determines quotas across all contexts.
- **Permission** — Enum set: `READ_DOCUMENTS`, `WRITE_DOCUMENTS`, `RUN_AUDITS`, `MANAGE_TEAM`, `MANAGE_BILLING`, `API_ACCESS`.
- **UserPreferences** — `{ theme: 'light' | 'dark', language: string, timezone: string, emailNotifications: boolean, weeklyReport: boolean }`.
- **DeviceInfo** — `{ userAgent: string, platform: string, browser: string }`.

### Aggregates

**User** is the aggregate root. It owns `Session[]` and `ApiKey[]`. Invariants: a user can have at most 10 active sessions. API keys must have unique names per user. Email changes require re-verification.

**Team** is a separate aggregate root, owning `TeamMember[]`. Invariants: owner cannot be removed. Team size cannot exceed plan limit. At least one OWNER must exist.

### Repositories

- **IUserRepository** — `save`, `findById`, `findByEmail`, `findByIds(ids[])`, `updatePreferences`, `deactivate`.
- **ITeamRepository** — `save`, `findById`, `findByUserId`, `findByOwnerId`, `addMember`, `removeMember`.
- **ISessionRepository** — `save`, `findByToken`, `findByUserId`, `deleteExpired`, `deleteByUserId`.
- **IApiKeyRepository** — `save`, `findByKeyHash`, `findByUserId`, `revoke`.

### Domain Services

- **AuthenticationService** — Validates credentials (password hash comparison or OAuth token verification). Creates sessions. Implements refresh-token rotation.
- **AuthorizationService** — Evaluates whether a user has permission to perform an action on a resource. Combines system role, team role, and resource ownership checks.
- **TeamManagementService** — Handles invite workflows, role changes, and ownership transfer. Validates team size limits against pricing plan.
- **PasswordPolicyService** — Enforces password complexity requirements: min 8 chars, uppercase, lowercase, number, special char. Checks against known breach databases (HaveIBeenPwned API).

### Factories

- **UserFactory.create(email, name, authProvider)** — Validates email uniqueness, sets default preferences, generates `UserId`.
- **TeamFactory.create(owner, name, plan)** — Creates team with owner as first member with `OWNER` role.
- **ApiKeyFactory.create(userId, name, permissions, expiresIn)** — Generates cryptographically secure key, stores hash only.

### Policies

- **MaxSessionsPolicy** — Evicts oldest session when limit (10) is exceeded.
- **PasswordRotationPolicy** — Enterprise accounts require password change every 90 days.
- **InactiveAccountPolicy** — Accounts inactive for 365 days are flagged for deactivation.
- **TeamSizePolicy** — Free: 1 (solo), Pro: 10, Enterprise: unlimited.

### DTOs

- **RegisterUserDTO** — `{ email, name, password?, authProvider?, authProviderId? }`
- **LoginDTO** — `{ email, password }` or `{ provider, token }`
- **UserProfileDTO** — `{ id, email, name, avatarUrl, role, teams[], plan, createdAt }`
- **TeamDTO** — `{ id, name, owner, members[], plan, memberCount, maxMembers }`
- **CreateApiKeyDTO** — `{ name, permissions[], expiresInDays }`

### Domain Events

- **UserRegistered** — `{ userId, email, authProvider, timestamp }`
- **UserLoggedIn** — `{ userId, sessionId, ipAddress, deviceInfo, timestamp }`
- **UserDeactivated** — `{ userId, reason, deactivatedBy, timestamp }`
- **TeamCreated** — `{ teamId, ownerId, name, plan, timestamp }`
- **TeamMemberInvited** — `{ teamId, userId, invitedBy, role, timestamp }`
- **TeamMemberRemoved** — `{ teamId, userId, removedBy, timestamp }`
- **ApiKeyCreated** — `{ apiKeyId, userId, name, permissions, expiresAt, timestamp }`
- **PlanChanged** — `{ userId, teamId, oldPlan, newPlan, timestamp }`

### Commands & Queries

**Commands:** `RegisterUser`, `LoginUser`, `LogoutUser`, `UpdateProfile`, `ChangePassword`, `CreateTeam`, `InviteTeamMember`, `RemoveTeamMember`, `ChangeTeamRole`, `CreateApiKey`, `RevokeApiKey`, `DeactivateAccount`.
**Queries:** `GetUserProfile`, `GetUserSessions`, `GetTeamMembers`, `GetTeamsByUser`, `GetApiKeys`, `VerifyPermission`.

### Use Cases

- **RegisterUserUseCase** — Validates email uniqueness, creates user via factory, sends verification email, publishes `UserRegistered`.
- **AuthenticateUserUseCase** — Validates credentials, creates session, returns JWT with claims.
- **ManageTeamUseCase** — Handles invite/remove/role-change with authorization checks and event emission.
- **CreateApiKeyUseCase** — Generates key, validates permission scope, persists hash, returns plaintext key once.

---

## 3.5 CMS & Content

> **Bounded Context:** Manages content pages, blog posts, templates, media assets, and editorial workflows for the platform's content needs.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **ContentPage** | `id: PageId`, `siteId: SiteId`, `userId: UserId`, `title: string`, `slug: Slug`, `body: RichContent`, `status: ContentStatus`, `seoMeta: SeoMetadata`, `version: number`, `publishedAt: Date`, `createdAt: Date`, `updatedAt: Date` | A managed content page with SEO metadata and versioning. |
| **BlogPost** | `id: PostId`, `authorId: UserId`, `title: string`, `slug: Slug`, `excerpt: string`, `body: RichContent`, `categories: Category[]`, `tags: Tag[]`, `status: ContentStatus`, `featuredImage: MediaAsset`, `readTime: number`, `publishedAt: Date` | A blog post with categorization, tagging, and editorial metadata. |
| **MediaAsset** | `id: AssetId`, `userId: UserId`, `filename: string`, `url: string`, `mimeType: MimeType`, `sizeBytes: number`, `altText: string`, `dimensions: ImageDimensions`, `createdAt: Date` | An uploaded media file (image, video) used within content. |
| **ContentTemplate** | `id: TemplateId`, `name: string`, `description: string`, `structure: TemplateStructure`, `variables: TemplateVariable[]`, `createdBy: UserId`, `isPublic: boolean` | A reusable content template with variable slots for dynamic content generation. |

### Value Objects

- **Slug** — URL-safe string derived from title. Validates uniqueness within a site. Max 200 chars, only `[a-z0-9-]`.
- **RichContent** — Structured content (Markdown or ProseMirror JSON). Provides `toHtml()`, `toPlainText()`, `wordCount()`.
- **SeoMetadata** — `{ metaTitle: string, metaDescription: string, canonicalUrl?: string, ogImage?: string, noIndex: boolean, structuredData?: object }`.
- **ContentStatus** — Enum: `DRAFT`, `IN_REVIEW`, `PUBLISHED`, `ARCHIVED`, `SCHEDULED`.
- **Category** — `{ id, name, slug, parentId? }`. Supports hierarchical categorization.
- **Tag** — `{ id, name, slug }`. Flat taxonomy for cross-cutting labels.
- **ImageDimensions** — `{ width: number, height: number, aspectRatio: string }`.
- **TemplateVariable** — `{ name: string, type: 'text' | 'number' | 'date' | 'image' | 'richtext', required: boolean, defaultValue? }`.

### Aggregates

**ContentPage** is an aggregate root. Invariants: slug must be unique within the site. Only `DRAFT` or `ARCHIVED` pages can be edited. Publishing requires `seoMeta` to be complete.

**BlogPost** is a separate aggregate root. Invariants: must have at least one category. Slug is globally unique. `PUBLISHED` posts require a featured image.

### Repositories

- **IContentPageRepository** — `save`, `findById`, `findBySiteId`, `findBySlug(siteId, slug)`, `findByStatus`, `getVersionHistory(pageId)`.
- **IBlogPostRepository** — `save`, `findById`, `findByAuthor`, `findByCategory`, `findByTag`, `findPublished(pagination)`, `findBySlug(slug)`.
- **IMediaAssetRepository** — `save`, `findById`, `findByUserId`, `findByMimeType`, `delete`.
- **IContentTemplateRepository** — `save`, `findById`, `findPublic`, `findByUser`.

### Domain Services

- **ContentVersioningService** — Manages content revision history. Creates snapshots before edits. Supports rollback to any previous version.
- **SlugGenerationService** — Generates URL-safe slugs from titles. Handles collision by appending numeric suffixes (`my-post`, `my-post-2`).
- **SeoMetadataValidationService** — Validates meta title length (50-60 chars), meta description (150-160 chars), and structured data schema.
- **ContentSchedulingService** — Manages scheduled publish/unpublish. Coordinates with the scheduler app.

### Factories

- **ContentPageFactory.create(siteId, userId, title, body)** — Generates slug, initializes as `DRAFT`, validates site ownership.
- **BlogPostFactory.create(authorId, title, body, categories)** — Generates slug, calculates read time, initializes as `DRAFT`.

### Policies

- **ContentLengthPolicy** — Minimum body length for publishing: 300 words for pages, 500 words for blog posts.
- **MediaStorageQuotaPolicy** — Free: 100MB total, Pro: 10GB, Enterprise: 100GB.
- **PublishRequirementsPolicy** — Requires complete SEO metadata, non-empty body, and valid slug.
- **MaxPagesPerSitePolicy** — Free: 10, Pro: 500, Enterprise: unlimited.

### DTOs

- **CreateContentPageDTO** — `{ siteId, title, body, seoMeta?, status? }`
- **ContentPageDTO** — `{ id, title, slug, status, seoMeta, wordCount, version, publishedAt, updatedAt }`
- **BlogPostDTO** — `{ id, title, slug, excerpt, categories, tags, status, featuredImage, readTime, publishedAt }`
- **MediaAssetDTO** — `{ id, filename, url, mimeType, sizeBytes, altText, dimensions }`

### Domain Events

- **ContentPublished** — `{ pageId, siteId, title, slug, timestamp }`
- **ContentUpdated** — `{ pageId, version, changedFields, timestamp }`
- **ContentArchived** — `{ pageId, siteId, reason, timestamp }`
- **MediaUploaded** — `{ assetId, userId, filename, mimeType, sizeBytes, timestamp }`
- **BlogPostPublished** — `{ postId, authorId, title, slug, categories, timestamp }`

### Commands & Queries

**Commands:** `CreateContentPage`, `UpdateContentPage`, `PublishContentPage`, `ArchiveContentPage`, `SchedulePublication`, `CreateBlogPost`, `UpdateBlogPost`, `PublishBlogPost`, `UploadMediaAsset`, `DeleteMediaAsset`, `CreateTemplate`.
**Queries:** `GetContentPage`, `GetPagesBySite`, `GetBlogPost`, `GetBlogPostsByCategory`, `GetMediaAssets`, `GetTemplates`, `GetContentVersionHistory`.

### Use Cases

- **CreateContentPageUseCase** — Validates site ownership, generates slug, creates page, persists.
- **PublishContentUseCase** — Validates publish requirements (SEO meta, content length), transitions status, publishes event.
- **ManageBlogPostUseCase** — Full CRUD with editorial workflow (draft → review → published).
- **UploadMediaAssetUseCase** — Validates storage quota, uploads to GCS, creates asset record.
- **GenerateFromTemplateUseCase** — Fills template variables, creates content page from template.

---

## 3.6 Notifications

> **Bounded Context:** Manages all user-facing notifications — email, in-app, push, and webhook — with preference-aware delivery and batching.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **Notification** | `id: NotificationId`, `userId: UserId`, `type: NotificationType`, `channel: NotificationChannel`, `title: string`, `body: string`, `data: Record<string, unknown>`, `status: DeliveryStatus`, `readAt: Date \| null`, `sentAt: Date`, `createdAt: Date` | A single notification instance targeted at a specific user through a specific channel. |
| **NotificationPreference** | `id: PreferenceId`, `userId: UserId`, `channel: NotificationChannel`, `category: NotificationCategory`, `enabled: boolean`, `frequency: NotificationFrequency`, `quietHoursStart: string`, `quietHoursEnd: string` | User-configurable notification preferences per channel and category. |
| **NotificationTemplate** | `id: TemplateId`, `name: string`, `channel: NotificationChannel`, `subject: string`, `bodyTemplate: string`, `variables: string[]`, `locale: string` | A notification template with variable interpolation for consistent messaging. |
| **WebhookEndpoint** | `id: EndpointId`, `userId: UserId`, `url: string`, `secret: string`, `events: string[]`, `status: EndpointStatus`, `failureCount: number`, `lastTriggeredAt: Date` | A registered webhook endpoint for event-driven integrations. |

### Value Objects

- **NotificationType** — Enum: `PROCESSING_COMPLETE`, `PROCESSING_FAILED`, `AUDIT_COMPLETE`, `KEYWORD_ALERT`, `BILLING_REMINDER`, `TEAM_INVITE`, `SYSTEM_ANNOUNCEMENT`, `WEEKLY_REPORT`.
- **NotificationChannel** — Enum: `EMAIL`, `IN_APP`, `PUSH`, `WEBHOOK`, `SLACK`.
- **DeliveryStatus** — Enum: `PENDING`, `SENT`, `DELIVERED`, `FAILED`, `BOUNCED`.
- **NotificationCategory** — Enum: `PROCESSING`, `SEO`, `BILLING`, `TEAM`, `SYSTEM`, `MARKETING`.
- **NotificationFrequency** — Enum: `INSTANT`, `HOURLY_DIGEST`, `DAILY_DIGEST`, `WEEKLY_DIGEST`.

### Aggregates

**Notification** is standalone (no child entities). Each notification is independently deliverable.

**NotificationPreference** is per-user, per-channel, per-category. The aggregate is the user's full preference set, but since preferences are independently queryable, each is its own lightweight entity.

**WebhookEndpoint** is an aggregate root. Invariants: consecutive failure count > 5 triggers automatic disabling. URL must be HTTPS.

### Repositories

- **INotificationRepository** — `save`, `findById`, `findByUserId(pagination)`, `findUnread(userId)`, `markAsRead(id)`, `markAllAsRead(userId)`, `deleteOlderThan(date)`.
- **INotificationPreferenceRepository** — `save`, `findByUserId`, `findByUserAndChannel(userId, channel)`, `upsert`.
- **INotificationTemplateRepository** — `findByName`, `findByChannelAndLocale`.
- **IWebhookEndpointRepository** — `save`, `findById`, `findByUserId`, `findByEvent(eventType)`, `incrementFailureCount`, `disable`.

### Domain Services

- **NotificationDispatchService** — Routes notifications to the correct channel adapter (email, push, in-app). Respects user preferences and quiet hours.
- **NotificationBatchingService** — Aggregates `HOURLY_DIGEST` and `DAILY_DIGEST` notifications into batch emails. Runs on a schedule.
- **TemplateRenderingService** — Interpolates template variables, handles locale-specific formatting.
- **WebhookDeliveryService** — Sends HTTP POST to registered endpoints with HMAC signature. Implements retry with exponential backoff.

### Factories

- **NotificationFactory.create(userId, type, channel, title, body, data)** — Validates that the user hasn't disabled this notification type on this channel.
- **WebhookEndpointFactory.create(userId, url, events, secret)** — Validates URL format (HTTPS only), generates HMAC secret if not provided.

### Policies

- **QuietHoursPolicy** — Defers non-critical notifications during user's quiet hours (stored in preferences).
- **UnsubscribePolicy** — `SYSTEM` category notifications cannot be disabled. All others are user-controllable.
- **WebhookRetryPolicy** — Max 5 retries with exponential backoff (1s, 5s, 30s, 5m, 30m). Auto-disable after 5 consecutive failures.
- **NotificationRatePolicy** — Max 100 notifications/hour per user to prevent notification fatigue.

### DTOs

- **NotificationDTO** — `{ id, type, channel, title, body, data, status, readAt, sentAt }`
- **NotificationPreferenceDTO** — `{ channel, category, enabled, frequency, quietHours }`
- **WebhookEndpointDTO** — `{ id, url, events, status, failureCount, lastTriggeredAt }`

### Domain Events

- **NotificationSent** — `{ notificationId, userId, channel, type, timestamp }`
- **NotificationFailed** — `{ notificationId, userId, channel, error, timestamp }`
- **WebhookDelivered** — `{ endpointId, event, responseStatus, timestamp }`
- **WebhookFailed** — `{ endpointId, event, error, failureCount, timestamp }`
- **WebhookEndpointDisabled** — `{ endpointId, userId, reason, timestamp }`

### Commands & Queries

**Commands:** `SendNotification`, `MarkAsRead`, `MarkAllAsRead`, `UpdatePreferences`, `RegisterWebhook`, `DeleteWebhook`, `TestWebhook`.
**Queries:** `GetNotifications`, `GetUnreadCount`, `GetPreferences`, `GetWebhookEndpoints`, `GetWebhookDeliveryLog`.

### Use Cases

- **SendNotificationUseCase** — Checks preferences, applies quiet hours policy, renders template, dispatches to channel adapter, persists.
- **ProcessNotificationBatchUseCase** — Aggregates pending digest notifications, renders batch template, sends as single email.
- **ManageWebhookUseCase** — CRUD for webhook endpoints with validation and test delivery.
- **UpdatePreferencesUseCase** — Validates preference combinations, persists, applies retroactively to pending notifications.

---

## 3.7 Scheduling & Pipeline

> **Bounded Context:** Manages job scheduling, pipeline orchestration, workflow definitions, and execution tracking for multi-step automated processes.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **Pipeline** | `id: PipelineId`, `userId: UserId`, `name: string`, `description: string`, `steps: PipelineStep[]`, `trigger: PipelineTrigger`, `status: PipelineStatus`, `lastRunAt: Date`, `nextRunAt: Date`, `createdAt: Date` | A multi-step automated workflow (e.g., "Daily SEO Audit → AI Analysis → Email Report"). |
| **PipelineStep** | `id: StepId`, `pipelineId: PipelineId`, `name: string`, `type: StepType`, `config: StepConfig`, `order: number`, `dependsOn: StepId[]`, `timeout: number`, `retryConfig: RetryConfig` | A single step in a pipeline with dependency management and retry configuration. |
| **PipelineRun** | `id: RunId`, `pipelineId: PipelineId`, `triggeredBy: TriggerSource`, `status: RunStatus`, `stepResults: StepResult[]`, `startedAt: Date`, `completedAt: Date`, `duration: number` | A single execution instance of a pipeline, tracking all step results. |
| **ScheduledJob** | `id: JobId`, `userId: UserId`, `name: string`, `cronExpression: CronExpression`, `targetAction: string`, `payload: Record<string, unknown>`, `enabled: boolean`, `lastRunAt: Date`, `nextRunAt: Date`, `consecutiveFailures: number` | A standalone cron-scheduled job without pipeline semantics. |

### Value Objects

- **CronExpression** — Validated 5-field cron string. Provides `nextOccurrence()`, `isValid()`, `toHumanReadable()`.
- **PipelineTrigger** — `{ type: 'cron' | 'event' | 'manual' | 'webhook', config: CronExpression | EventFilter | null }`.
- **StepType** — Enum: `SEO_AUDIT`, `AI_ANALYSIS`, `DOCUMENT_PROCESS`, `NOTIFICATION`, `HTTP_REQUEST`, `DATA_EXPORT`, `CONDITIONAL`, `WAIT`.
- **StepConfig** — Polymorphic configuration per step type. Each `StepType` has its own config schema.
- **RetryConfig** — `{ maxRetries: number, backoffType: 'fixed' | 'exponential', initialDelay: number }`.
- **RunStatus** — Enum: `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`, `PARTIALLY_COMPLETED`.
- **StepResult** — `{ stepId, status, output, error, startedAt, completedAt, duration }`.
- **TriggerSource** — Enum: `CRON`, `EVENT`, `MANUAL`, `WEBHOOK`, `API`.

### Aggregates

**Pipeline** is the aggregate root, owning `PipelineStep[]`. Invariants: steps must form a valid DAG (no circular dependencies). At least one step is required. Steps are executed in dependency order.

**PipelineRun** is a separate aggregate, owning `StepResult[]`. Invariant: step results are added sequentially as steps complete. Run status is derived from step results.

### Repositories

- **IPipelineRepository** — `save`, `findById`, `findByUserId`, `findByTriggerType`, `findDueForExecution(now)`.
- **IPipelineRunRepository** — `save`, `findById`, `findByPipelineId(pagination)`, `findRunning`, `getStatistics(pipelineId, dateRange)`.
- **IScheduledJobRepository** — `save`, `findById`, `findByUserId`, `findDue(now)`, `findEnabled`, `incrementFailureCount`.

### Domain Services

- **PipelineExecutionService** — Orchestrates pipeline execution. Resolves step dependencies (topological sort), executes steps in order, handles failures (stop-on-error vs. continue), and aggregates results.
- **StepExecutorService** — Dispatches step execution to the appropriate handler based on `StepType`. Each step type has a registered executor.
- **CronSchedulerService** — Calculates next execution times, checks for overlapping runs, manages distributed locks.
- **PipelineValidationService** — Validates DAG structure (no cycles), step configuration schemas, and timeout reasonableness.

### Factories

- **PipelineFactory.create(userId, name, steps, trigger)** — Validates DAG, checks step limit per plan, initializes status to `ACTIVE`.
- **ScheduledJobFactory.create(userId, name, cronExpression, targetAction, payload)** — Validates cron expression, calculates first `nextRunAt`.

### Policies

- **MaxPipelinesPolicy** — Free: 3, Pro: 50, Enterprise: unlimited.
- **MaxStepsPerPipelinePolicy** — Free: 5 steps, Pro: 20, Enterprise: 100.
- **MinScheduleIntervalPolicy** — Minimum interval: Free 1 hour, Pro 5 minutes, Enterprise 1 minute.
- **ConcurrentRunPolicy** — Free: 1 concurrent pipeline run, Pro: 5, Enterprise: 20.

### DTOs

- **CreatePipelineDTO** — `{ name, description, steps[], trigger }`
- **PipelineDTO** — `{ id, name, status, stepCount, trigger, lastRunAt, nextRunAt }`
- **PipelineRunDTO** — `{ id, pipelineId, status, stepResults[], startedAt, completedAt, duration }`
- **ScheduledJobDTO** — `{ id, name, cronExpression, cronHumanReadable, enabled, lastRunAt, nextRunAt, consecutiveFailures }`

### Domain Events

- **PipelineCreated** — `{ pipelineId, userId, name, stepCount, trigger, timestamp }`
- **PipelineRunStarted** — `{ runId, pipelineId, triggeredBy, timestamp }`
- **PipelineRunCompleted** — `{ runId, pipelineId, status, duration, stepResults, timestamp }`
- **PipelineStepCompleted** — `{ runId, stepId, status, duration, timestamp }`
- **PipelineStepFailed** — `{ runId, stepId, error, retryCount, timestamp }`
- **ScheduledJobFired** — `{ jobId, userId, targetAction, timestamp }`
- **ScheduledJobFailed** — `{ jobId, error, consecutiveFailures, timestamp }`

### Commands & Queries

**Commands:** `CreatePipeline`, `UpdatePipeline`, `DeletePipeline`, `TriggerPipeline`, `CancelPipelineRun`, `CreateScheduledJob`, `EnableScheduledJob`, `DisableScheduledJob`, `DeleteScheduledJob`.
**Queries:** `GetPipeline`, `GetPipelinesByUser`, `GetPipelineRuns`, `GetPipelineRunDetails`, `GetScheduledJobs`, `GetPipelineStatistics`.

### Use Cases

- **CreatePipelineUseCase** — Validates DAG, checks plan limits, persists pipeline, calculates next run time.
- **ExecutePipelineUseCase** — Creates run, resolves dependencies, executes steps in order, handles failures, publishes events.
- **MonitorPipelineUseCase** — Returns real-time status of running pipelines with per-step progress.
- **ManageScheduledJobUseCase** — CRUD with cron validation, enable/disable, and failure tracking.

---

## 3.8 Billing & Usage

> **Bounded Context:** Manages pricing plans, subscription lifecycle, usage metering, invoicing, and payment processing.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **Subscription** | `id: SubscriptionId`, `userId: UserId`, `teamId: TeamId`, `plan: PricingPlan`, `status: SubscriptionStatus`, `billingCycle: BillingCycle`, `currentPeriodStart: Date`, `currentPeriodEnd: Date`, `cancelAtPeriodEnd: boolean`, `stripeSubscriptionId: string`, `createdAt: Date` | The user's active subscription, linked to Stripe for payment processing. |
| **UsageRecord** | `id: RecordId`, `userId: UserId`, `subscriptionId: SubscriptionId`, `metric: UsageMetric`, `quantity: number`, `unit: UsageUnit`, `recordedAt: Date` | A single usage data point (e.g., "5 documents processed" or "10k AI tokens consumed"). Aggregated for billing. |
| **Invoice** | `id: InvoiceId`, `userId: UserId`, `subscriptionId: SubscriptionId`, `amount: Money`, `currency: Currency`, `lineItems: InvoiceLineItem[]`, `status: InvoiceStatus`, `dueDate: Date`, `paidAt: Date`, `stripeInvoiceId: string` | A billing invoice with itemized charges. Synced with Stripe. |
| **PaymentMethod** | `id: PaymentMethodId`, `userId: UserId`, `type: PaymentType`, `last4: string`, `brand: CardBrand`, `expiryMonth: number`, `expiryYear: number`, `isDefault: boolean`, `stripePaymentMethodId: string` | A stored payment method (credit card, debit card). Tokenized via Stripe. |

### Value Objects

- **Money** — `{ amount: number, currency: Currency }`. Immutable. Amount stored as cents (integer) to avoid floating-point issues. Provides `add()`, `subtract()`, `multiply()`, `toDisplay()`.
- **PricingPlan** — (shared with User context) Enum: `FREE`, `PRO`, `ENTERPRISE`. Each plan defines quotas, features, and pricing.
- **BillingCycle** — Enum: `MONTHLY`, `ANNUAL`. Annual gets 20% discount.
- **SubscriptionStatus** — Enum: `ACTIVE`, `PAST_DUE`, `CANCELLED`, `TRIALING`, `PAUSED`.
- **UsageMetric** — Enum: `DOCUMENTS_PROCESSED`, `AI_TOKENS_USED`, `SEO_AUDITS_RUN`, `STORAGE_BYTES`, `API_CALLS`, `KEYWORDS_TRACKED`, `PIPELINE_RUNS`.
- **UsageUnit** — Enum: `COUNT`, `BYTES`, `TOKENS`.
- **InvoiceStatus** — Enum: `DRAFT`, `OPEN`, `PAID`, `VOID`, `UNCOLLECTIBLE`.
- **InvoiceLineItem** — `{ description: string, metric: UsageMetric, quantity: number, unitPrice: Money, total: Money }`.
- **Currency** — Enum: `USD`, `EUR`, `GBP`, `INR`. Default: `USD`.
- **CardBrand** — Enum: `VISA`, `MASTERCARD`, `AMEX`, `DISCOVER`.

### Aggregates

**Subscription** is the aggregate root. Invariants: only one active subscription per user/team. Plan changes take effect at period end (prorated for upgrades). Cancellation is deferred to period end unless immediate.

**Invoice** is a separate aggregate, owning `InvoiceLineItem[]`. Invariant: total amount must equal sum of line items. Once `PAID`, an invoice is immutable.

### Repositories

- **ISubscriptionRepository** — `save`, `findById`, `findByUserId`, `findByTeamId`, `findByStatus`, `findExpiringSoon(days)`.
- **IUsageRecordRepository** — `save`, `findByUserId(metric, dateRange)`, `aggregate(userId, metric, dateRange)`, `bulkSave`.
- **IInvoiceRepository** — `save`, `findById`, `findByUserId(pagination)`, `findByStatus`, `findOverdue`.
- **IPaymentMethodRepository** — `save`, `findById`, `findByUserId`, `setDefault`, `delete`.

### Domain Services

- **SubscriptionManagementService** — Handles plan upgrades/downgrades with proration logic. Calculates credits for mid-cycle changes. Coordinates with Stripe API.
- **UsageMeteringService** — Receives usage events from other contexts, deduplicates, and persists usage records. Calculates current-period totals.
- **InvoiceGenerationService** — Aggregates usage records for a billing period, applies plan pricing, generates invoice with line items. Handles overages.
- **QuotaEnforcementService** — Checks current usage against plan limits. Returns remaining quota or blocks the action if exhausted.
- **PaymentProcessingService** — Coordinates with Stripe for payment method management, charge authorization, and refunds.

### Factories

- **SubscriptionFactory.create(userId, teamId, plan, billingCycle)** — Initializes with `TRIALING` (if trial available) or `ACTIVE` status. Sets period dates.
- **InvoiceFactory.generate(subscription, usageRecords, period)** — Computes line items from usage data and plan pricing.

### Policies

- **TrialDurationPolicy** — 14-day free trial for Pro plan. No trial for Enterprise (custom onboarding).
- **GracePeriodPolicy** — 7-day grace period for failed payments before suspension.
- **OveragePricingPolicy** — Usage beyond plan limits is charged per-unit (e.g., $0.01/document, $0.001/1k tokens).
- **RefundPolicy** — Pro-rated refunds for annual plans within first 30 days. No refunds after 30 days.
- **DowngradePolicy** — Downgrade takes effect at period end. Current features remain until then.

### DTOs

- **SubscriptionDTO** — `{ id, plan, status, billingCycle, currentPeriodEnd, cancelAtPeriodEnd }`
- **UsageSummaryDTO** — `{ metric, used, limit, percentage, overage }`
- **InvoiceDTO** — `{ id, amount, currency, status, lineItems[], dueDate, paidAt }`
- **PricingPlanDTO** — `{ name, monthlyPrice, annualPrice, features, quotas }`
- **PaymentMethodDTO** — `{ id, type, last4, brand, expiry, isDefault }`

### Domain Events

- **SubscriptionCreated** — `{ subscriptionId, userId, plan, billingCycle, trialEnd, timestamp }`
- **SubscriptionUpgraded** — `{ subscriptionId, userId, oldPlan, newPlan, effectiveDate, timestamp }`
- **SubscriptionCancelled** — `{ subscriptionId, userId, plan, cancelsAt, timestamp }`
- **PaymentSucceeded** — `{ invoiceId, userId, amount, currency, timestamp }`
- **PaymentFailed** — `{ invoiceId, userId, amount, error, retryDate, timestamp }`
- **UsageQuotaWarning** — `{ userId, metric, currentUsage, limit, percentage, timestamp }` (at 80% and 95%)
- **UsageQuotaExceeded** — `{ userId, metric, currentUsage, limit, timestamp }`
- **TrialExpiring** — `{ subscriptionId, userId, expiresAt, timestamp }` (3 days before)

### Commands & Queries

**Commands:** `CreateSubscription`, `UpgradePlan`, `DowngradePlan`, `CancelSubscription`, `ReactivateSubscription`, `AddPaymentMethod`, `RemovePaymentMethod`, `SetDefaultPaymentMethod`, `RecordUsage`, `ProcessPayment`, `IssueRefund`.
**Queries:** `GetSubscription`, `GetUsageSummary`, `GetInvoices`, `GetInvoiceDetails`, `GetPaymentMethods`, `GetPricingPlans`, `GetBillingHistory`, `CheckQuota`.

### Use Cases

- **CreateSubscriptionUseCase** — Creates Stripe subscription, initializes local subscription, applies trial if eligible, publishes event.
- **ChangePlanUseCase** — Validates upgrade/downgrade rules, calculates proration, updates Stripe, publishes event.
- **RecordUsageUseCase** — Receives usage event, deduplicates, persists, checks quota thresholds, emits warnings.
- **GenerateInvoiceUseCase** — Aggregates monthly usage, calculates overages, generates invoice, triggers payment.
- **CheckQuotaUseCase** — Returns current usage vs. plan limit for a specific metric. Used by all other contexts before performing metered actions.

---

## 3.9 Monitoring & Observability

> **Bounded Context:** Manages system health monitoring, application metrics, distributed tracing, alerting, audit logging, and operational dashboards.

### Entities

| Entity | Fields | Description |
|--------|--------|-------------|
| **HealthCheck** | `id: CheckId`, `serviceName: ServiceName`, `status: HealthStatus`, `latency: number`, `details: Record<string, unknown>`, `checkedAt: Date` | A point-in-time health check result for a system component (API, database, Redis, Pub/Sub, GCS). |
| **Alert** | `id: AlertId`, `ruleId: AlertRuleId`, `severity: AlertSeverity`, `title: string`, `description: string`, `metric: MetricName`, `currentValue: number`, `threshold: number`, `status: AlertStatus`, `acknowledgedBy: UserId \| null`, `triggeredAt: Date`, `resolvedAt: Date \| null` | An active or resolved operational alert triggered by a monitoring rule. |
| **AlertRule** | `id: AlertRuleId`, `name: string`, `metric: MetricName`, `condition: AlertCondition`, `threshold: number`, `window: number`, `severity: AlertSeverity`, `channels: NotificationChannel[]`, `enabled: boolean`, `createdBy: UserId` | A rule that defines when an alert should fire based on metric thresholds. |
| **AuditLogEntry** | `id: EntryId`, `userId: UserId`, `action: AuditAction`, `resourceType: string`, `resourceId: string`, `previousState: Record<string, unknown> \| null`, `newState: Record<string, unknown> \| null`, `ipAddress: string`, `userAgent: string`, `timestamp: Date` | An immutable audit log entry recording who did what, when, and from where. Critical for compliance (SOC2, GDPR). |
| **MetricSnapshot** | `id: SnapshotId`, `metric: MetricName`, `value: number`, `tags: Record<string, string>`, `timestamp: Date` | A point-in-time metric value with dimensional tags for aggregation and querying. |

### Value Objects

- **HealthStatus** — Enum: `HEALTHY`, `DEGRADED`, `UNHEALTHY`, `UNKNOWN`. Provides `isOperational()` (true for `HEALTHY` and `DEGRADED`).
- **AlertSeverity** — Enum: `CRITICAL`, `WARNING`, `INFO`. Maps to escalation policies and notification channels.
- **AlertStatus** — Enum: `FIRING`, `ACKNOWLEDGED`, `RESOLVED`. Tracks alert lifecycle.
- **AlertCondition** — Enum: `ABOVE`, `BELOW`, `EQUALS`, `CHANGE_PERCENT`. Defines how metric value is compared to threshold.
- **MetricName** — Enum: `API_LATENCY_P99`, `API_ERROR_RATE`, `QUEUE_DEPTH`, `WORKER_UTILIZATION`, `DB_CONNECTION_POOL`, `CACHE_HIT_RATE`, `STORAGE_USAGE`, `ACTIVE_USERS`, `PROCESSING_THROUGHPUT`, `AI_TOKEN_COST`.
- **ServiceName** — Enum: `API`, `WORKER`, `SCHEDULER`, `DATABASE`, `REDIS`, `PUBSUB`, `GCS`, `AI_PROVIDER`.
- **AuditAction** — Enum: `CREATE`, `UPDATE`, `DELETE`, `LOGIN`, `LOGOUT`, `EXPORT`, `PERMISSION_CHANGE`, `PLAN_CHANGE`, `API_KEY_CREATE`, `API_KEY_REVOKE`.
- **TimeWindow** — `{ duration: number, unit: 'seconds' | 'minutes' | 'hours' }`. For alert rule evaluation.

### Aggregates

**Alert** is standalone — each alert is independently managed.

**AlertRule** is an aggregate root that produces `Alert` entities when its conditions are met. Invariant: a rule can only produce one `FIRING` alert at a time per unique dimension. Rules must have at least one notification channel.

**AuditLogEntry** is immutable and append-only. It is never updated or deleted. This is not a traditional aggregate — it's an event-sourced log.

### Repositories

- **IHealthCheckRepository** — `save`, `findLatest(serviceName)`, `findHistory(serviceName, dateRange)`, `findAllLatest`.
- **IAlertRepository** — `save`, `findById`, `findFiring`, `findByRuleId`, `findByStatus`, `acknowledge(id, userId)`, `resolve(id)`.
- **IAlertRuleRepository** — `save`, `findById`, `findEnabled`, `findByMetric`, `findByCreator`, `disable`.
- **IAuditLogRepository** — `append(entry)`, `findByUserId(pagination)`, `findByResourceId`, `findByAction`, `findByDateRange`, `exportToCsv(filters)`.
- **IMetricSnapshotRepository** — `save`, `findByMetric(dateRange, aggregation)`, `findByTags`, `bulkSave`, `deleteOlderThan(days)`.

### Domain Services

- **HealthMonitorService** — Executes health checks against all system components. Aggregates component statuses into an overall system status. Detects transitions (HEALTHY → DEGRADED) and triggers alerts.
- **AlertEvaluationService** — Periodically evaluates all enabled alert rules against recent metric snapshots. Creates or resolves alerts based on threshold comparison within the configured time window.
- **AuditLoggingService** — Provides a facade for creating audit log entries. Automatically captures context (user, IP, user agent). Ensures log integrity (append-only, no modification).
- **MetricAggregationService** — Aggregates raw metric snapshots into rollups (1m → 5m → 1h → 1d) for efficient dashboard queries. Computes percentiles (p50, p95, p99).
- **IncidentCorrelationService** — When multiple alerts fire simultaneously, correlates them to identify root cause. Groups related alerts into an incident timeline.

### Factories

- **AlertRuleFactory.create(name, metric, condition, threshold, window, severity, channels)** — Validates metric exists, threshold is reasonable, window is within bounds.
- **AuditLogEntryFactory.create(userId, action, resourceType, resourceId, prevState, newState, context)** — Captures timestamp, IP, user agent automatically. Immutable after creation.

### Policies

- **MetricRetentionPolicy** — Raw metrics: 7 days. 5-minute rollups: 30 days. Hourly rollups: 1 year. Daily rollups: indefinite.
- **AuditLogRetentionPolicy** — Audit logs retained for 7 years (SOC2 compliance). No deletion permitted.
- **AlertEscalationPolicy** — `INFO`: in-app only. `WARNING`: in-app + email. `CRITICAL`: in-app + email + Slack + PagerDuty.
- **HealthCheckIntervalPolicy** — Production: every 30 seconds. Staging: every 5 minutes.
- **MaxAlertRulesPolicy** — Free: 5, Pro: 50, Enterprise: unlimited custom alert rules.

### DTOs

- **HealthStatusDTO** — `{ serviceName, status, latency, lastCheckedAt, uptime }`
- **SystemHealthDTO** — `{ overallStatus, services: HealthStatusDTO[], timestamp }`
- **AlertDTO** — `{ id, title, severity, status, metric, currentValue, threshold, triggeredAt, acknowledgedBy }`
- **AlertRuleDTO** — `{ id, name, metric, condition, threshold, window, severity, enabled }`
- **AuditLogDTO** — `{ id, userId, userName, action, resourceType, resourceId, timestamp, ipAddress }`
- **MetricDashboardDTO** — `{ metric, current, min, max, avg, p95, p99, sparkline: number[], timeRange }`

### Domain Events

- **AlertTriggered** — `{ alertId, ruleId, severity, metric, currentValue, threshold, timestamp }`
- **AlertResolved** — `{ alertId, ruleId, duration, timestamp }`
- **AlertAcknowledged** — `{ alertId, acknowledgedBy, timestamp }`
- **ServiceHealthChanged** — `{ serviceName, oldStatus, newStatus, timestamp }`
- **SystemDegraded** — `{ affectedServices, overallStatus, timestamp }`
- **AuditLogExported** — `{ userId, filters, recordCount, exportUrl, timestamp }`

### Commands & Queries

**Commands:** `RunHealthCheck`, `CreateAlertRule`, `UpdateAlertRule`, `DeleteAlertRule`, `AcknowledgeAlert`, `ResolveAlert`, `RecordMetric`, `ExportAuditLog`, `PurgeOldMetrics`.
**Queries:** `GetSystemHealth`, `GetServiceHealth`, `GetActiveAlerts`, `GetAlertHistory`, `GetAlertRules`, `GetAuditLog`, `GetMetricDashboard`, `GetMetricTimeSeries`, `GetUptimeReport`.

### Use Cases

- **CheckSystemHealthUseCase** — Executes all health checks in parallel, aggregates results, detects status transitions, triggers alerts for degraded/unhealthy services.
- **EvaluateAlertRulesUseCase** — Runs periodically (every 30s). Fetches metric snapshots within each rule's window, evaluates conditions, creates/resolves alerts, dispatches notifications.
- **RecordAuditLogUseCase** — Creates an immutable audit log entry. Called by all other contexts when significant actions occur. Enriches with request context.
- **GetOperationalDashboardUseCase** — Aggregates system health, active alerts, key metrics (p99 latency, error rate, queue depth), and recent audit entries into a unified dashboard DTO.
- **ExportAuditLogUseCase** — Filters and exports audit logs to CSV/JSON for compliance reporting. Enforces authorization (admin-only).
- **ManageAlertRulesUseCase** — CRUD for alert rules with validation. Tests rule against historical data to preview behavior before activation.

---

## Cross-Context Integration Map

The following table shows how bounded contexts communicate through domain events:

| Producing Context | Event | Consuming Context(s) |
|---|---|---|
| Document Processing | `DocumentUploaded` | Billing (usage), Monitoring (audit) |
| Document Processing | `ProcessingCompleted` | Notifications (user alert), Billing (metering), SEO (auto-audit trigger) |
| Document Processing | `ProcessingFailed` | Notifications (error alert), Monitoring (incident) |
| SEO & Analytics | `AuditCompleted` | AI & Recommendations (analysis trigger), Notifications (report), Billing (metering) |
| SEO & Analytics | `CriticalIssueDetected` | Notifications (urgent alert), AI (recommendation trigger) |
| SEO & Analytics | `KeywordPositionChanged` | Notifications (keyword alert), AI (trend analysis) |
| AI & Recommendations | `AnalysisCompleted` | Notifications (insights ready), Billing (token metering) |
| AI & Recommendations | `TokenBudgetExceeded` | Notifications (upgrade prompt), Billing (overage) |
| User & Auth | `UserRegistered` | Notifications (welcome), Billing (trial creation), CMS (default content) |
| User & Auth | `PlanChanged` | All contexts (quota recalculation) |
| CMS & Content | `ContentPublished` | SEO (re-audit trigger), Notifications (publish confirmation) |
| Scheduling | `PipelineRunCompleted` | Notifications (pipeline report), Monitoring (metrics) |
| Billing | `PaymentFailed` | Notifications (payment alert), User (account status) |
| Billing | `UsageQuotaExceeded` | All metered contexts (enforcement), Notifications (quota alert) |
| Monitoring | `AlertTriggered` | Notifications (ops alert), Scheduling (auto-remediation) |

---

## Dependency Rule Summary

```
┌─────────────────────────────────────────────────────┐
│                    apps/ (API, Worker, Scheduler)    │  ← Composition Root
├─────────────────────────────────────────────────────┤
│                  packages/application/              │  ← Use Cases, Commands, Queries
├─────────────────────────────────────────────────────┤
│                  packages/domain/                   │  ← Entities, Value Objects, Policies
├─────────────────────────────────────────────────────┤
│                  packages/core/                     │  ← Base Classes, Result, Guard
└─────────────────────────────────────────────────────┘

   packages/infrastructure/  ← Implements interfaces defined in domain
   packages/events/          ← Contracts between bounded contexts
   packages/shared/          ← Utilities (no business logic)
   packages/config/          ← Env-validated configuration
```

**Arrows point inward.** Outer layers depend on inner layers. Inner layers never depend on outer layers. Infrastructure is injected at the composition root via dependency inversion.

---

> **Next Section:** [03 — API Design & Contract Specifications](./03-api-design.md)
