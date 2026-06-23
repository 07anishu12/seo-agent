# Worker - Asynchronous Job Processor

This application consumes background events and performs processor-heavy tasks.

## Structure
*   `src/handlers/`: Listens to incoming Pub/Sub topics.
*   `src/processors/`: Integrates Sharp/PDF libraries.
