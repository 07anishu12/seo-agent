# API - REST Service Entrypoint

This application acts as the gateway listening for incoming user actions.

## Structure
*   `src/controllers/`: Translates requests to application use cases.
*   `src/middleware/`: Handles security rules, logs, rate limiting.
*   `src/routes/`: Registers system endpoints.
