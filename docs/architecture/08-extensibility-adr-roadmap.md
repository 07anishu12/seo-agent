# Section 16: Future Extensibility, Section 17: Engineering Decision Records (ADR), & Section 18: Final Deliverables

This document details extensibility interfaces, lists the 14 fundamental Architectural Decision Records, and outlines the 15-week engineering roadmap for the Aniket.dev platform.

---

# Section 16: Future Extensibility

The system is designed as an extensible platform to support future business features, new integration providers, and multi-tenant scaling without core architecture rewrites.

```
                  +--------------------------------+
                  |    Unified Abstraction API     |
                  +--------------------------------+
                                  |
         +------------------------+------------------------+
         |                        |                        |
         v                        v                        v
+------------------+     +------------------+     +------------------+
|   AI Adapter     |     |   CMS Adapter    |     |   SEO Adapter    |
| (Gemini, Claude) |     | (WordPress, etc) |     | (Ahrefs, Semrush)|
+------------------+     +------------------+     +------------------+
```

## 16.1 Additional AI Providers

A dedicated adapter interface allows the system to register and route to new AI model endpoints.

```typescript
export interface AiAdapter {
  id: string;
  generateText(prompt: string): Promise<string>;
  extractEntities(text: string, schema: any): Promise<any>;
}

export class AiProviderRegistry {
  private static providers = new Map<string, AiAdapter>();

  public static register(providerName: string, adapter: AiAdapter) {
    this.providers.set(providerName, adapter);
  }

  public static get(providerName: string): AiAdapter {
    const adapter = this.providers.get(providerName);
    if (!adapter) throw new Error(`AI Provider ${providerName} not registered`);
    return adapter;
  }
}
```

*   **Hot-Swapping**: An admin configuration panel allows operators to update the routing weights in Redis dynamically. The application immediately reads the updated routing map without requiring a server reboot.

---

## 16.2 Additional CMS Providers

The blogging engine integrates with multiple CMS platforms (WordPress, Contentful, Sanity) using a standard publication sync interface:
*   **Adapter Interface**: Exposes standard methods (`createPost`, `updatePost`, `deletePost`, `syncCategories`).
*   **Content Sync Protocol**: The platform triggers a webhook when content is generated. The CMS adapter formats the markdown payload into target API formats and updates the external database.

---

## 16.3 Additional Analytics Providers

The reporting service normalizes event models (Google Analytics 4, Plausible, PostHog):
*   **Unified Schema**: Web analytics data is mapped into a standard format (`PageViews`, `UniqueVisitors`, `BounceRate`, `AvgDuration`) inside PostgreSQL.
*   **Reporting Layer**: Use cases run computations on the database tables rather than executing vendor-specific APIs, making the analytics engine fully vendor-agnostic.

---

## 16.4 Additional SEO Providers

SEO auditing supports integrations with third-party tools (Ahrefs, SEMrush, Moz):
*   **API Wrapper**: Provides standard interfaces for gathering metrics (domain authority, keyword volume, competitor backlinks).
*   **Rate Limits**: Adapters implement token-bucket algorithms to respect external service limits, queuing requests to prevent IP blocks.

---

## 16.5 Multi-Tenant Architecture

To support white-label partners and enterprise clients, we support three level-isolation strategies.

```
                              [ Multi-Tenancy ]
                                      |
         +----------------------------+----------------------------+
         |                            |                            |
         v                            v                            v
+------------------+         +------------------+         +------------------+
|    Shared DB     |         | Separate Schema  |         |   Separate DB    |
| (tenant_id row)  |         | (Postgres Schema)|         | (Isolated DB)    |
|  - Small clients |         |  - Pro clients   |         |  - Enterprise    |
+------------------+         +------------------+         +------------------+
```

1.  **Shared Database (Row-Level Isolation)**:
    *   **Implementation**: Every table includes a `tenant_id` column. Queries filter rows using the tenant identifier.
    *   **Use Case**: Free and Pro candidate portals.
2.  **Separate Schema (Logical Isolation)**:
    *   **Implementation**: A dedicated PostgreSQL schema is dynamically created per tenant (e.g. `tenant_a.documents`, `tenant_b.documents`).
    *   **Use Case**: Large educational institutes or coaching academies.
3.  **Separate Database (Physical Isolation)**:
    *   **Implementation**: Dedicated database instances are provisioned on Cloud SQL. The API gateway routes connections dynamically based on host headers.
    *   **Use Case**: High-security government exam portals.

---

## 16.6 Plugin System

A modular plugin system allows developers to build custom document processing tools (e.g., specific regional certificate cropping tools) without editing the core repository:
*   **Lifecycle hooks**: `onInstall`, `beforeProcess`, `afterProcess`, `onUninstall`.
*   **Sandboxing**: Plugins run in restricted V8 virtual environments (`vm2` or lightweight serverless functions) to prevent access to server file systems and private database connection configs.

---

## 16.7 Internationalization (i18n)

*   **Translations**: UI strings are stored as JSON files in the Next.js portal, managed via specialized translation platforms.
*   **Locale Delivery**: The backend reads language headers (`Accept-Language`) and returns localized validation errors.
*   **Formatting**: The `shared` utilities package formats dates, numbers, and currencies dynamically based on locale rules (e.g., Indian numbering system formats `1,00,000` instead of `100,000`).

---

## 16.8 White-Label Deployment

Enterprise clients can customize brand colors, logos, and layouts:
*   **Configuration**: Stored in the `tenant_settings` table.
*   **Custom Domains**: The Cloud Load Balancer binds SSL certificates dynamically using SNI routing, pointing client domains to the web container instance.
*   **Feature Toggles**: Multi-tenant feature configurations restrict feature access based on contractual licenses.

---
---

# Section 17: Engineering Decision Records (ADR)

This section compiles the 14 core Architectural Decision Records that guide platform development.

### ADR-001: TypeScript as Primary Language
*   **Status**: Accepted
*   **Context**: The team requires type safety and fast development cycles across the frontend and backend.
*   **Decision**: Standardize on TypeScript for all apps and packages in the monorepo.
*   **Options Considered**: TypeScript (Selected), Python (high data support but lacks native frontend cohesion), Go (excellent execution speed but lacks ecosystem parity for fast frontend iterations).
*   **Consequences**: Eliminates context-switching overhead, enables code sharing via shared packages, and provides static safety guarantees.
*   **Future Impact**: Facilitates developer onboarding and speeds up code refactoring.

---

### ADR-002: Modular Monolith over Microservices
*   **Status**: Accepted
*   **Context**: The initial team size is small, and premature microservice isolation increases operational complexity.
*   **Decision**: Adopt a modular monolith architecture with strict domain boundaries.
*   **Options Considered**: Modular Monolith (Selected), Microservices (rejected due to high setup and debugging complexity).
*   **Consequences**: Enables simple deployments and fast local execution, while clear DDD boundaries allow sections to be split into separate services later.
*   **Future Impact**: Minimizes operational overhead during early stages.

---

### ADR-003: Clean Architecture + DDD
*   **Status**: Accepted
*   **Context**: Business logic must remain independent of framework updates and third-party API changes.
*   **Decision**: Standardize on Clean Architecture principles with Domain-Driven Design constructs.
*   **Options Considered**: DDD/Clean (Selected), Active Record (faster initial coding but prone to spaghetti code at scale).
*   **Consequences**: Strict code isolation (infrastructure depends on domain, never vice versa). Requires boilerplate code (mappers, interfaces).
*   **Future Impact**: Promotes testability, maintainability, and code clarity.

---

### ADR-004: PostgreSQL as Primary Database
*   **Status**: Accepted
*   **Context**: The application handles critical user details, transactions, and structured configurations requiring ACID compliance.
*   **Decision**: Adopt PostgreSQL 15 as our primary relational database.
*   **Options Considered**: PostgreSQL (Selected), MongoDB (easy scaling but lacks native transactional stability), MySQL (solid but PostgreSQL has better JSON support).
*   **Consequences**: Enables JSONB indexing, structured relationship definitions, and transaction safety.
*   **Future Impact**: Easily manages transactional scale while providing query flexibility.

---

### ADR-005: Redis for Caching and Rate Limiting
*   **Status**: Accepted
*   **Context**: Low-latency session management, rate-limiting counters, and task scheduling queues are required.
*   **Decision**: Deploy Redis as our primary cache, rate-limiting engine, and queue manager.
*   **Options Considered**: Redis (Selected), Memcached (lacks pub/sub and queue support).
*   **Consequences**: Provides sub-millisecond lookups, cluster support, and reliable task scheduling.
*   **Future Impact**: Supports horizontal scaling of API instances by sharing session state.

---

### ADR-006: GCP Pub/Sub for Event Messaging
*   **Status**: Accepted
*   **Context**: Services must communicate asynchronously using reliable message queues.
*   **Decision**: Use Google Cloud Pub/Sub for event-driven integration between bounded contexts.
*   **Options Considered**: Cloud Pub/Sub (Selected), Apache Kafka (over-engineered), RabbitMQ (requires manual VM hosting).
*   **Consequences**: Serverless operations, automatic scaling, and native GCP integration.
*   **Future Impact**: Supports event ingestion at scale with minimal operational maintenance.

---

### ADR-007: Cloud Run over GKE for Compute
*   **Status**: Accepted
*   **Context**: Computing workloads require rapid scaling and low operational overhead.
*   **Decision**: Deploy all containers to Google Cloud Run instead of Google Kubernetes Engine (GKE).
*   **Options Considered**: Cloud Run (Selected), GKE (rejected due to cluster maintenance overhead), Compute Engine (rejected due to scaling latency).
*   **Consequences**: Enables scaling to zero (saving costs), simplifies container deployment, and reduces operations overhead.
*   **Future Impact**: Compute can be migrated to GKE in the future if custom networking requirements exceed Cloud Run limits.

---

### ADR-008: Outbox Pattern for Event Reliability
*   **Status**: Accepted
*   **Context**: Relational updates and event publications must happen atomically to prevent data inconsistency.
*   **Decision**: Implement the transactional Outbox Pattern using an `outbox` table and a background poll publisher.
*   **Options Considered**: Outbox (Selected), Direct API calls (leads to data loss if network fails during SQL write).
*   **Consequences**: Guarantees at-least-once delivery of domain events. Introduces slight delivery latency (50-100ms).
*   **Future Impact**: Guarantees system state consistency.

---

### ADR-009: JWT + API Key Dual Authentication
*   **Status**: Accepted
*   **Context**: The platform must serve both web UI clients and third-party developer integrations.
*   **Decision**: Implement RS256 JWT access tokens for browser clients, and hashed API keys for programmatic access.
*   **Options Considered**: Dual JWT/API (Selected), JWT-only (unfriendly for developers), Basic Auth (insecure).
*   **Consequences**: Secure, stateless user sessions and developer-friendly access patterns.
*   **Future Impact**: Simplifies programmatic integrations.

---

### ADR-010: CQRS Lite
*   **Status**: Accepted
*   **Context**: The application requires logical separation of read/write flows, but running separate read databases adds unnecessary synchronization overhead.
*   **Decision**: Adopt a "CQRS Lite" model using distinct read and write use cases on the same database.
*   **Options Considered**: CQRS Lite (Selected), Full CQRS (separate read DB with event syncing - rejected as premature).
*   **Consequences**: Keeps queries simple, leverages database indexes, and simplifies state tracking.
*   **Future Impact**: Easy migration to a dedicated read-replica or Elasticsearch cluster if query performance degrades.

---

### ADR-011: AI Provider Abstraction Layer
*   **Status**: Accepted
*   **Context**: Relying on a single AI model provider introduces single point of failure and vendor lock-in risks.
*   **Decision**: Abstract LLM providers behind a custom `LLMProvider` interface to support dynamic model routing and fallbacks.
*   **Options Considered**: Abstraction (Selected), Native SDK implementation (locked-in).
*   **Consequences**: Code remains provider-agnostic, and new models can be added with minimal changes.
*   **Future Impact**: Minimizes risks related to API model deprecations or pricing changes.

---

### ADR-012: Trunk-Based Development with Feature Flags
*   **Status**: Accepted
*   **Context**: Merging long-lived git branches leads to integration conflicts and slows down deployment cycles.
*   **Decision**: Standardize on Trunk-Based Development, using feature flags to merge half-finished features safely.
*   **Options Considered**: GitFlow (rejected due to merge bottlenecking), Trunk-Based (Selected).
*   **Consequences**: Enables frequent merges to `main`, simplifies testing, and decouples code deployment from feature release.
*   **Future Impact**: Accelerates deployment frequency.

---

### ADR-013: Vitest over Jest for Testing
*   **Status**: Accepted
*   **Context**: Tests must execute quickly, and Jest configuration with ESM and TypeScript is historically complex.
*   **Decision**: Adopt Vitest as the primary test runner.
*   **Options Considered**: Vitest (Selected), Jest (slower, complex ESM setup), Mocha (lacks modern features out-of-the-box).
*   **Consequences**: Fast, parallel execution, out-of-the-box TypeScript support, and Jest-compatible assertion syntax.
*   **Future Impact**: Improves developer productivity.

---

### ADR-014: Terraform for Infrastructure as Code
*   **Status**: Accepted
*   **Context**: Infrastructure must be reproducible, versioned, and documented.
*   **Decision**: Manage all GCP and cloud resources using Terraform.
*   **Options Considered**: Terraform (Selected), Manual GCP console configurations (leads to undocumented state changes), Pulumi (solid but Terraform has a larger ecosystem).
*   **Consequences**: Reproducible deployments across environments and clear tracking of changes.
*   **Future Impact**: Simplifies cluster upgrades and backup configurations.

---
---

# Section 18: Final Deliverables — Implementation Roadmap

This 15-week timeline details the roadmap to launch the backend architecture.

```mermaid
gantt
    title Aniket.dev Implementation Roadmap
    dateFormat  YYYY-MM-DD
    section Foundation
    Phase 0 - Set Setup & Tools      :a1, 2026-07-01, 14d
    section Core Features
    Phase 1 - Bounded Context Models  :a2, after a1, 14d
    Phase 2 - API & Integrations     :a3, after a2, 14d
    section Processing Pipeline
    Phase 3 - BullMQ Workers & GCS   :a4, after a3, 14d
    section AI Integration
    Phase 4 - LLM Routing & Validation:a5, after a4, 14d
    section Analytics & SEO
    Phase 5 - Search Console Sync    :a6, after a5, 14d
    section Production Prep
    Phase 6 - Audit & Optimization   :a7, after a6, 14d
```

## 18.1 Roadmap Phases Detailed

### Phase 0: Foundation (Weeks 1-2)
*   **Deliverables**: Monorepo structure setup, GitHub Actions pipelines, Docker base configurations, Terraform setup, and core packages (`packages/core` containing standard `Result` and `AppError` types).
*   **Dependencies**: GCP project setup and root access tokens.
*   **Risks**: Config errors in monorepo dependencies.
*   **Success Criteria**: Running a simple ping endpoint on Cloud Run.
*   **Estimated Effort**: 80 engineering hours.

### Phase 1: Core Domain (Weeks 3-4)
*   **Deliverables**: Domain entity types, aggregates, repository interfaces, and migration files for User and Document tables.
*   **Dependencies**: Phase 0.
*   **Risks**: Changes to the domain model during implementation.
*   **Success Criteria**: 100% test coverage on core entity models.
*   **Estimated Effort**: 100 engineering hours.

### Phase 2: API & Infrastructure (Weeks 5-6)
*   **Deliverables**: Fastify API application setup, route controllers, validation middleware, and connection setups for PostgreSQL, Redis, and GCP Secret Manager.
*   **Dependencies**: Phase 1.
*   **Risks**: Integration issues with database drivers.
*   **Success Criteria**: Successfully querying mock users through REST routes.
*   **Estimated Effort**: 120 engineering hours.

### Phase 3: Processing Pipeline (Weeks 7-8)
*   **Deliverables**: Cloud Pub/Sub worker container setup, image processing pipeline (Sharp), and PDF processing logic.
*   **Dependencies**: Phase 2.
*   **Risks**: GCS timeout and file upload bottlenecks.
*   **Success Criteria**: End-to-end processing of a sample document via queue under 3 seconds.
*   **Estimated Effort**: 140 engineering hours.

### Phase 4: AI Integration (Weeks 9-10)
*   **Deliverables**: `LLMProvider` adapters (Gemini, Claude), prompt management schema, validation wrappers, and fallback logic.
*   **Dependencies**: Phase 3.
*   **Risks**: LLM timeout errors, high tokens cost.
*   **Success Criteria**: Running structured SEO recommendation tasks with fallback routing on simulated API errors.
*   **Estimated Effort**: 110 engineering hours.

### Phase 5: Analytics & SEO (Weeks 11-12)
*   **Deliverables**: Google Search Console OAuth integration, keyword tracking database tables, analytics APIs, and PDF reporting engine.
*   **Dependencies**: Phase 4.
*   **Risks**: Google OAuth verification delays.
*   **Success Criteria**: Weekly analytics report runs automatically and outputs report PDF to GCS.
*   **Estimated Effort**: 110 engineering hours.

### Phase 6: Production Hardening (Weeks 13-14)
*   **Deliverables**: Load testing metrics setup (k6), security audits (Trivy scans, OWASP scans), and monitoring alerts (uptime checks, CPU alerts).
*   **Dependencies**: Phase 5.
*   **Risks**: High latency under load.
*   **Success Criteria**: Load test completes with p95 response time under `350ms` at target scale.
*   **Estimated Effort**: 90 engineering hours.

---
