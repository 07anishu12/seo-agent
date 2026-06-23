# Section 13: DevOps, Section 14: Testing Strategy, & Section 15: Coding Standards

This document establishes the DevOps patterns, Test execution frameworks, and TypeScript coding standards for developers on the Aniket.dev platform.

---

# Section 13: DevOps

We implement Trunk-Based Development with continuous integration pipelines running containerized tests prior to automated deployments on GCP.

```
[ Developer Commit ]
        |
        v
+-------------------------------------------------------+
|                 Lint & Format Check                   |
+-------------------------------------------------------+
        |
        v
+-------------------------------------------------------+
|             Type Check (tsc --noEmit)                 |
+-------------------------------------------------------+
        |
        v
+-------------------------------------------------------+
|                Unit Tests (Vitest)                    |
+-------------------------------------------------------+
        |
        v
+-------------------------------------------------------+
|          Docker Multi-Stage Build & Scan              |
+-------------------------------------------------------+
        |
        v
+-------------------------------------------------------+
|          GCP Artifact Registry (Push Image)           |
+-------------------------------------------------------+
        |
        v
+-------------------------------------------------------+
|          Staging Deploy / Canary Prod Deploy          |
+-------------------------------------------------------+
```

## 13.1 CI/CD Pipeline

The build, test, and release workflow runs inside **GitHub Actions**.

### 13.1.1 Pipeline Trigger Strategy
*   **Pull Requests to `main`**: Runs syntax check, TypeScript validation, unit tests, Docker builds, and Trivy scans.
*   **Merges to `main`**: Executes staging deployment.
*   **Version Tags (`v*.*.*`)**: Builds production container release, publishes artifacts, and executes canary deployment to production.

### 13.1.2 Build Action Stages & Parallelization
To optimize cycle time, stages are run in parallel where possible.

```
       +------------------+
       |   dependencies   |
       +------------------+
                 |
      +----------+----------+
      |          |          |
      v          v          v
  +-------+  +-------+  +-------+
  | lint  |  | tsc   |  | unit  |
  +-------+  +-------+  +-------+
      |          |          |
      +----------+----------+
                 |
                 v
       +------------------+
       |   integration    |
       +------------------+
                 |
                 v
       +------------------+
       |   docker-build   |
       +------------------+
```

*   **Caching Strategy**: Node modules (`node_modules`) are cached using GitHub's cache action based on the hash of `package-lock.json`. Docker layers are cached using GitHub Actions Cache backend (`type=gha`).

---

## 13.2 Branch Strategy

The codebase utilizes a strictly governed **Trunk-Based Development** model:
*   Developers branch from `main` to create short-lived feature branches (`feature/user-auth-fix` or `fix/api-key-leak`).
*   Feature branches must not live longer than 48 hours before merging back to `main`.
*   **Branch Protection Rules on `main`**:
    *   Requires a minimum of 1 approved senior developer code review.
    *   Requires all status checks (CI pipeline lint, test, build) to pass.
    *   Blocks force-pushes and deletions.

---

## 13.3 Release Strategy

Releases follow strict Semantic Versioning (`MAJOR.MINOR.PATCH`).
*   **Changelog**: Auto-generated via `standard-version` parsing Conventional Commit headers (e.g., `feat(auth): add api keys`, `fix(worker): handle pdf timeout`).
*   **Canary Deployments**:
    1.  New revision is deployed to Cloud Run with `10%` traffic.
    2.  System monitors error metrics (HTTP 5xx rate, log warning frequency) for 15 minutes.
    3.  If metrics remain clean, traffic is promoted to `100%`.
    4.  If error rate increases above `1%`, Cloud Run executes an instant automatic rollback to the previous container version.

---

## 13.4 Environment Separation

We separate three environments to isolate candidate and development data:

| Environment | GCP Project | Database Host | Domain | Config Source |
|---|---|---|---|---|
| **Development** | Local Docker | `localhost:5432` | `dev.aniket.local` | `.env.local` file |
| **Staging** | `aniket-staging` | Cloud SQL (Private IP) | `staging.aniket.dev` | Secret Manager (`staging` tag) |
| **Production** | `aniket-production` | Cloud SQL (Private IP) | `aniket.dev` | Secret Manager (`prod` tag) |

*   **Promotion**: Image builds are promoted by tagging the same immutable registry digest from `staging` to `production` without rebuilding.

---

## 13.5 Containerization

Services utilize highly optimized multi-stage Docker builds to reduce size and minimize potential security exploit vectors.

```dockerfile
# Stage 1: Build Layer
FROM node:20-alpine AS builder
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --production

# Stage 2: Runtime Minimal Distroless
FROM gcr.io/distroless/nodejs20-debian12
WORKDIR /usr/src/app
COPY --from=builder /usr/src/app/node_modules ./node_modules
COPY --from=builder /usr/src/app/dist ./dist
COPY --from=builder /usr/src/app/package.json ./package.json

EXPOSE 8080
USER 1000:1000
CMD ["dist/apps/api/server.js"]
```

*   **Trivy Vulnerability Scan**: Embedded directly in the build pipeline. Builds fail if any `CRITICAL` or `HIGH` severity vulnerabilities are detected in the container environment.

---

## 13.6 Infrastructure as Code (Terraform)

All GCP resources are declared declaratively inside the `/infra/terraform/` directory.

### 13.6.1 Terraform Directory Hierarchy
```
/infra/terraform/
├── backend.tf                  # Defines GCS bucket for State files
├── variables.tf                # Shared variables definitions
├── main.tf                     # Primary orchestration
├── modules/
│   ├── compute/                # Cloud Run service declarations
│   ├── database/               # Cloud SQL PostgreSQL database
│   ├── cache/                  # Memorystore Redis instance
│   ├── security/               # IAM bindings, Service Accounts
│   └── network/                # VPC subnet, Serverless Connector
└── env/
    ├── staging.tfvars          # Staging parameters
    └── prod.tfvars             # Production parameters
```

*   **State Locking**: State files are saved in a versioned GCS bucket with state locking managed by GCP to prevent write conflicts during concurrent deployments.
*   **Drift Detection**: A scheduled nightly GitHub Action runs `terraform plan` to detect discrepancies between running infrastructure and configuration records.

---
---

# Section 14: Testing Strategy

Our testing hierarchy guarantees functionality, performance, and API stability under load conditions.

```
       +---------------------------------------------+
       |                  Chaos / DR                 |
       +---------------------------------------------+
                              |
                              v
       +---------------------------------------------+
       |                k6 Load Tests                |
       +---------------------------------------------+
                              |
                              v
       +---------------------------------------------+
       |             API E2E (Supertest)             |
       +---------------------------------------------+
                              |
                              v
       +---------------------------------------------+
       |           Testcontainers Integrations       |
       +---------------------------------------------+
                              |
                              v
       +---------------------------------------------+
       |               Vitest Unit Tests             |
       +---------------------------------------------+
```

## 14.1 Unit Testing

*   **Framework**: `Vitest` for speed and modern ESM compatibility.
*   **Targets**:
    *   **Domain Entities / Value Objects**: `100%` coverage target.
    *   **Application Use Cases**: `>85%` coverage target.
*   **Mocking Policy**: Only mock external adapters (databases, third-party APIs, GCS). Never mock core business domain rules or utilities.

```typescript
import { describe, it, expect, vi } from 'vitest';
import { ResizeImageUseCase } from './resize-image.usecase';

describe('ResizeImageUseCase Unit Test', () => {
  it('should successfully trigger crop pipeline', async () => {
    const mockStorage = { save: vi.fn().mockResolvedValue('http://gcs/path') };
    const useCase = new ResizeImageUseCase(mockStorage as any);
    
    const result = await useCase.execute({ imageBuffer: Buffer.from([]), targetWidth: 200 });
    expect(result.isSuccess()).toBe(true);
    expect(mockStorage.save).toHaveBeenCalledOnce();
  });
});
```

---

## 14.2 Integration Testing

We run database-dependent tests against real container instances using **Testcontainers**.

```typescript
import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { Client } from 'pg';

describe('Database Integration Test', () => {
  let container: StartedTestContainer;
  let client: Client;

  beforeAll(async () => {
    container = await new GenericContainer('postgres:15-alpine')
      .withExposedPorts(5432)
      .withEnvironment({ POSTGRES_PASSWORD: 'test' })
      .start();

    client = new Client({
      host: container.getHost(),
      port: container.getMappedPort(5432),
      user: 'postgres',
      password: 'test'
    });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await container.stop();
  });

  it('should read from postgres instance', async () => {
    const res = await client.query('SELECT 1 + 1 AS result');
    expect(res.rows[0].result).toBe(2);
  });
});
```

---

## 14.3 Contract Testing

API consumer contract agreements are validated using **Pact**.
*   **API consumer tests**: Save contracts during client-side Next.js tests.
*   **Provider tests**: Execute contract validation during CI runs to verify that the backend API continues to serve matching formats, ensuring changes do not break the client application.

---

## 14.4 API Testing

End-to-end API request verification runs inside **Supertest** against boot-up instances:
*   Tests access checks (invalid permissions return 403).
*   Validates rate limit headers (triggering 429 status code on excessive calls).
*   Enforces correct error formats (JSON format containing `errorId`, `code`, and `message`).

---

## 14.5 Load Testing

We execute load and stress testing using **k6**.

*   **SLA Thresholds**:
    *   API response time (95th percentile): `< 350ms`.
    *   Error rate: `< 0.05%` under maximum target concurrent users.
*   **Execution Scenario**:

```javascript
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '2m', target: 100 }, // ramp-up
    { duration: '5m', target: 100 }, // steady load
    { duration: '1m', target: 0 }    // ramp-down
  ]
};

export default function () {
  const res = http.get('https://staging.aniket.dev/health/ready');
  check(res, { 'status is 200': (r) => r.status === 200 });
  sleep(1);
}
```

---

## 14.6 Chaos Testing

*   **Failure Injections**: Automated test runs simulate database node failover or packet drop in API-to-worker connections.
*   **Criteria**: The system must recover automatically without manual intervention. Circuit breakers must open within 5 seconds of failure injection, and fallbacks must activate gracefully.

---

## 14.7 Test Data Management

*   **Factories**: Using `@faker-js/faker` to create randomized, PII-free entities (names, emails) for testing.
*   **Database Seeding**: Clean schema setups are initialized before integration tests, running standard migrations first, then seeding static tool configurations.

---
---

# Section 15: Coding Standards

Coding standards enforce code quality and maintain Clean Architecture boundaries.

## 15.1 Folder Conventions

We enforce feature-based categorization under bounded context boundaries:
```
packages/domain/src/document-processing/
├── entities/                   # Core business data models
├── value-objects/              # Immutable properties
├── events/                     # Schema specifications
├── exceptions/                 # Business domain exceptions
└── index.ts                    # Barrel file exports
```
*   **Barrel Exports**: Every directory requires an `index.ts` file to expose exports, hiding internal files.

---

## 15.2 Naming Conventions

*   **Files**: kebab-case (`image-resize.usecase.ts`, `result.ts`).
*   **Classes**: PascalCase (`ResizeImageUseCase`, `UserRepository`).
*   **Functions & Variables**: camelCase (`execute`, `documentId`).
*   **Constants**: SCREAMING_SNAKE_CASE (`MAX_FILE_SIZE_BYTES`).
*   **Interfaces**: PascalCase, omitting prefix characters: `UserRepository` instead of `IUserRepository`.
*   **Events**: PastTense (`DocumentUploaded`, `SeoAuditCompleted`).
*   **Commands**: Imperative (`UploadDocument`, `GenerateSeoReport`).
*   **Queries**: Descriptive prefixed with Get/Find (`GetUserById`, `FindPendingJobs`).

---

## 15.3 Dependency Rules

The domain layer is pure TypeScript and remains isolated from infrastructure details.

```
+-------------------------------------------------------+
|                 Infrastructure Layer                  |
|     (Postgres, Redis, GCP Secret Manager, GCS)        |
+-------------------------------------------------------+
                           | (Depends on)
                           v
+-------------------------------------------------------+
|                  Application Layer                    |
|           (Use Cases, DTOs, Command Handlers)         |
+-------------------------------------------------------+
                           | (Depends on)
                           v
+-------------------------------------------------------+
|                    Domain Layer                       |
|           (Entities, Value Objects, Domain Events)    |
+-------------------------------------------------------+
```

*   **Dependency Injection (DI)**: Classes utilize Constructor Injection via **tsyringe**.

```typescript
import { injectable, inject } from 'tsyringe';

@injectable()
export class CreateDocumentUseCase {
  constructor(
    @inject('DocumentRepository') private docRepo: DocumentRepository
  ) {}
}
```

---

## 15.4 Error Handling

The codebase prohibits raw exceptions in standard use cases. We use a monadic `Result` type to return errors explicitly.

```typescript
export class Result<T, E> {
  private constructor(
    private readonly value: T | null,
    private readonly error: E | null,
    public readonly isSuccess: boolean
  ) {}

  public static ok<T, E>(value: T): Result<T, E> {
    return new Result<T, E>(value, null, true);
  }

  public static fail<T, E>(error: E): Result<T, E> {
    return new Result<T, E>(null, error, false);
  }

  public getValueOrThrow(): T {
    if (!this.isSuccess) throw new Error('Cannot get value from failed result');
    return this.value!;
  }

  public getError(): E {
    if (this.isSuccess) throw new Error('Cannot get error from successful result');
    return this.error!;
  }
}
```

### 15.4.1 Application Error Classes
Standard application errors extend `AppError`:
*   `NotFoundError` (HTTP 404)
*   `ValidationError` (HTTP 400)
*   `UnauthorizedError` (HTTP 401)
*   `ForbiddenError` (HTTP 403)
*   `ConcurrencyError` (HTTP 409)

---

## 15.5 Configuration Management

Configurations are loaded and validated at startup using **Zod** to prevent startup with missing keys.

```typescript
import { z } from 'zod';

const configSchema = z.object({
  PORT: z.coerce.number().default(8080),
  NODE_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_SECRET: z.string().min(32)
});

export const systemConfig = configSchema.parse(process.env);
export type SystemConfig = z.infer<typeof configSchema>;
```

---

## 15.6 Documentation Standards

*   **JSDoc**: Required on all public methods and modules.
*   **ADR**: Decisive design changes must be documented as Architectural Decision Records.
*   **Swagger**: Enforced automatically by using `fastify-swagger` parsing Zod schemas into OpenAPI docs.

---
