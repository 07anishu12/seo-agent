# Config - Central Configuration Module

This package loads, validates, and serves config properties across all execution layers.

## Responsibilities
*   **Safety Checking**: Validates environment variables on start.
*   **Separation**: Separates development, test, and production configs.
*   **Abstraction**: Exposes `ISecretProvider` and `IFeatureFlagProvider` interfaces.
