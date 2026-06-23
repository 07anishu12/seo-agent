# Aniket.dev - Backend Software Architecture Blueprint

Welcome to the backend software architecture specification for **Aniket.dev** — an SEO and Document Processing SaaS platform optimized for Indian government exam candidates (SSC, UPSC, Railways, Banking, College admissions).

This architecture is designed for high modularity, scalability, and testability, adhering to **Domain-Driven Design (DDD)**, **Clean Architecture**, **Event-Driven micro-patterns**, and **SOLID principles**. It is designed to be **AI-agent friendly** so that subsequent coding agents can implement the codebase directly from these blueprints.

---

## 🗺️ Master Index (Table of Contents)

The architecture is divided into 18 logical sections across 8 modular documents:

### 📄 [01. High-Level System Architecture](file:///Users/anny/seo/docs/architecture/01-system-architecture.md)
*   **Section 1: High-Level System Architecture**
    *   Overall system architecture topological map (Mermaid).
    *   Layered Request Flow (Client to Database).
    *   Pub/Sub bounded context Event Flow logic.
    *   API-Worker-Scheduler interaction paths.
    *   Four detailed sequence diagrams: Image resizing, PDF pipeline, AI recommendations, and Auth refresh.
    *   Deployment architecture on Google Cloud Platform.

### 📄 [02. Project Structure & DDD](file:///Users/anny/seo/docs/architecture/02-project-structure-and-ddd.md)
*   **Section 2: Monorepo Folder Structure**
    *   Description of apps (`api/`, `worker/`, `scheduler/`, `web/`).
    *   Description of core shared packages (`core/`, `domain/`, `application/`, `infrastructure/`, `events/`, `shared/`, `config/`).
    *   Import and isolation boundaries (Clean Architecture enforcement).
*   **Section 3: Domain Driven Design (DDD) Blueprint**
    *   Complete DDD modeling of the 9 Bounded Contexts:
        1.  *Document Processing*
        2.  *SEO & Analytics*
        3.  *AI & Recommendations*
        4.  *User & Authentication*
        5.  *CMS & Content*
        6.  *Notifications*
        7.  *Scheduling & Pipeline*
        8.  *Billing & Usage*
        9.  *Monitoring & Observability*
    *   Specifications of Entities, Value Objects, Aggregates, Repository Interfaces, Factories, Policies, DTOs, Domain Events, Commands, Queries, and Use Cases for all contexts.

### 📄 [03. Backend Layers & Database Design](file:///Users/anny/seo/docs/architecture/03-backend-and-database.md)
*   **Section 4: Backend Architecture (10 Layers)**
    *   Detailed specifications for API (Fastify), Application, Domain, Infrastructure, Persistence, Messaging, AI, Worker (BullMQ), Scheduler, and Notification layers.
*   **Section 5: Relational Database Schema Design**
    *   SQL definitions, indexes, partitioning tables, soft-deletes, audits, cache behavior, and data retention metrics for 30+ tables.
    *   Complete Entity-Relationship Diagram (ERD) in Mermaid.
    *   Forward migration and schema update strategies.

### 📄 [04. Events Specifications & API Catalog](file:///Users/anny/seo/docs/architecture/04-events-and-api.md)
*   **Section 6: Event-Driven Architecture Specification**
    *   Full schema interfaces for 50 distinct Pub/Sub events grouped by bounded context.
    *   Event envelope parameters, retry policies, and Dead Letter Queue (DLQ) topic mappings.
*   **Section 7: REST API Catalog**
    *   63 complete API endpoint definitions including Methods, Routes, Auth scope, Roles, Rate Limits, and TypeScript Request/Response interfaces.

### 📄 [05. AI Engine & Security Architecture](file:///Users/anny/seo/docs/architecture/05-ai-and-security.md)
*   **Section 8: AI Subsystem Architecture**
    *   Prompt Management versioning, compilation (Handlebars), and A/B cohort routing.
    *   LLM Abstraction layer interface (`LLMProvider`) and multi-provider adapters (Gemini, Claude, OpenAI).
    *   Zod-based response validation and self-correction retry feedback loops.
    *   Context truncation, token optimization, semantic cache (Redis L2), and cost quotas.
    *   Provider circuit breaker state machine and fallback routes.
*   **Section 9: Security Architecture**
    *   Asymmetric token validation (RS256 JWT) with refresh token rotation.
    *   Hashed developer API key verification.
    *   5-role RBAC authorization matrix.
    *   PII encryption, masking, and GDPR compliance workflows.
    *   API defenses (Rate limits, HMAC webhook signatures, CORS, SQL/XSS injections).
    *   Signed URL upload/download pipelines bypassing API CPU constraints.

### 📄 [06. Scalability, Reliability, & Cloud Infra](file:///Users/anny/seo/docs/architecture/06-scalability-reliability-infra.md)
*   **Section 10: Scalability Strategy**
    *   Stateless compute scaling policies on Cloud Run (min/max instances, concurrency).
    *   Tarn.js/Knex database connection pooling parameters.
    *   Three-tier caching structure (L1 Memory → L2 Redis → L3 CDN).
    *   Resilience patterns (Circuit breakers, Bulkheads, Backpressure, Timeouts, SIGTERM graceful drains).
*   **Section 11: Reliability Design**
    *   Retry backoffs, DLQ reprocessing logic.
    *   Startup, Liveness, and Readiness health probes.
    *   Observability metrics (RED method), distributed tracing (OpenTelemetry), and structured logs.
    *   Disaster Recovery plans (RPO/RTO metrics, PITR, cross-region replication).
*   **Section 12: Cloud Infrastructure Specification**
    *   Complete GCP-native infrastructure selection table with architectural justifications.
    *   Visual network topology map (VPC, private subnets, edge load balancers, and external API gateways).

### 📄 [07. DevOps, Testing Strategy, & Coding Standards](file:///Users/anny/seo/docs/architecture/07-devops-testing-standards.md)
*   **Section 13: DevOps Operations**
    *   GitHub Actions CI/CD pipeline triggers and parallel run stages.
    *   Multi-stage distroless Docker image optimization.
    *   Terraform IAC workspace structure and nightly drift detection triggers.
*   **Section 14: Testing Strategy**
    *   Testing pyramid parameters (Unit, Integration, Contract, API, Load, and Chaos).
    *   Vitest runner configuration, Testcontainers integration examples, Pact API contracts, and k6 load script shapes.
*   **Section 15: Coding Standards**
    *   Naming standards (files, classes, variables, events).
    *   Barrel `index.ts` file structures.
    *   Clean Architecture import guidelines and constructor Dependency Injection.
    *   Result monadic error handling (`Result<T, E>`) and type-safe config verification (Zod).

### 📄 [08. Extensibility, ADRs, & Execution Roadmap](file:///Users/anny/seo/docs/architecture/08-extensibility-adr-roadmap.md)
*   **Section 16: Platform Extensibility**
    *   Dynamic adapters for new AI, CMS, Analytics, and SEO provider extensions.
    *   Multi-tenancy models (Shared DB vs Separate Schema vs Dedicated DB instances).
    *   Dynamic plugins and locales (i18n).
*   **Section 17: Architectural Decision Records (ADRs)**
    *   14 complete records (ADR-001 through ADR-014) explaining Status, Context, Decision, Alternatives Considered, and Consequences.
*   **Section 18: Implementation Roadmap**
    *   A structured 15-week timeline (Phases 0 through 7) detailing milestones, deliverables, dependencies, risks, and success criteria with a Gantt diagram.

---

## 🛠️ Instructions for Implementation Agents

If you are a coding agent instructed to build this codebase:
1.  **Monorepo Setup**: Begin by implementing **Phase 0** outlined in [08-extensibility-adr-roadmap.md](file:///Users/anny/seo/docs/architecture/08-extensibility-adr-roadmap.md). Initialize a `npm workspaces` monorepo with the folders outlined in [02-project-structure-and-ddd.md](file:///Users/anny/seo/docs/architecture/02-project-structure-and-ddd.md).
2.  **Core Libraries**: Write the type-safe result wrappers and validation classes inside `packages/core` matching the interfaces in [07-devops-testing-standards.md](file:///Users/anny/seo/docs/architecture/07-devops-testing-standards.md).
3.  **Database Schemas**: Write PostgreSQL migration scripts using the tables, indexes, and partitions detailed in [03-backend-and-database.md](file:///Users/anny/seo/docs/architecture/03-backend-and-database.md).
4.  **Domain Entities**: Create pure TypeScript domain entity models inside `packages/domain` enforcing the invariants and factory patterns detailed in the DDD blueprint of [02-project-structure-and-ddd.md](file:///Users/anny/seo/docs/architecture/02-project-structure-and-ddd.md).
5.  **Use Cases**: Implement Command/Query execution flows inside `packages/application` following the clean boundaries (no infrastructure imports).
6.  **Adapters**: Write the Fastify REST endpoints in `apps/api` matching the HTTP verbs, paths, inputs, and outputs declared in [04-events-and-api.md](file:///Users/anny/seo/docs/architecture/04-events-and-api.md). Write background consumer routines in `apps/worker` responding to the Pub/Sub events listed in [04-events-and-api.md](file:///Users/anny/seo/docs/architecture/04-events-and-api.md).
7.  **AI & Security**: Implement the Zod-verified prompt routing engine and JWT/API key validation handlers matching the designs in [05-ai-and-security.md](file:///Users/anny/seo/docs/architecture/05-ai-and-security.md).
