# Configuration Lifecycle Documentation

This document explains the runtime lifecycle, parsing sequences, namespaces additions, and provider stubs of the configuration package `@aniket/config`.

## 🔄 Configuration Loading Lifecycle
1.  **Boot Phase**: The application entry point (e.g. `apps/api/src/server.ts`) invokes `ConfigFactory.create()`.
2.  **Environment Loading**: The factory reads the local `.env` sequence depending on the active environment (`NODE_ENV` value):
    *   `.env.local` -> loaded first (highest priority local changes)
    *   `.env.{development | test | production}` -> loaded second
    *   `.env` -> loaded third (fallback configurations)
3.  **Validation Check**: The factory invokes a Zod check comparing active properties against structural criteria (valid URLs, minimum character limits, numbers parsing). If variables are invalid, the bootstrap sequence throws a `SYSTEM_BOOTSTRAP_FAILURE` error and halts immediately.
4.  **Namespace Mapping**: Variables are mapped into segregated, structured namespaces (`app`, `database`, `cache`, `auth`, `storage`, `logging`, `email`, `ai`, `cms`, `monitoring`, `features`).
5.  **Secure Lock (Immutability)**: The mapped configuration tree is deep-frozen. Any runtime attempts to write values return runtime TypeScript errors and fail in JS strict mode.
6.  **Provider Binding**: The config service binds the required secret resolver (`ISecretProvider`) and flag evaluator (`IFeatureFlagProvider`).
7.  **Diagnostics Log**: A summary is logged mapping runtime details, warning if optional keys (like AI tokens) use default settings.

---

## 🛠️ Operational Guides

### How to Add a Namespace
1.  Open [schema.ts](file:///Users/anny/seo/packages/config/src/schema.ts).
2.  Add properties to `envSchema` using Zod parsing checks.
3.  Define the typed interface (e.g., `export interface MyNewConfig`) and add it to `SystemConfig`.
4.  Bind variables inside the `mapRawEnvToConfig` mapping loop.

### How to Add a Secret Provider
1.  Define the class implementing `ISecretProvider` in [secret-provider.interface.ts](file:///Users/anny/seo/packages/config/src/providers/secret-provider.interface.ts).
2.  Bind your class (e.g. `GoogleSecretManagerProvider`) at startup in the factory wrapper.

### How Feature Flags Work
Feature Flags are evaluated using `configService.isFeatureEnabled(flagName, context)`.
The `InMemoryFeatureFlagProvider` resolves conditions using context keys:
*   **Boolean**: Matches direct status boolean toggle.
*   **Environment**: Matches allowed env arrays.
*   **Time**: Activates if context time is after the flag's start date.
*   **User ID**: Restricts to whitelist ID lists.
*   **Percentage Rollout**: Computes Murmur-like modulo bucket hashes based on the user's UUID.
