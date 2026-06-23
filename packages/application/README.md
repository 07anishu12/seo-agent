# Application - Use Case Orchestrator

This package maps client triggers into actions inside the domain model.

## Responsibilities
*   **CQRS Lite**: Segregates mutations (Commands) from read tasks (Queries).
*   **Orchestration**: Manages transactions, queries repositories, and emits integrations events.
