# Aniket.dev - Backend Platform

This repository contains the backend platform for **Aniket.dev** — an SEO and Document Processing SaaS platform.

## 🚀 Technology Stack
*   **Monorepo Tools**: pnpm Workspaces, Turborepo
*   **Core Language**: TypeScript
*   **Quality Rules**: ESLint, Prettier, EditorConfig, Husky, lint-staged, Commitlint
*   **Container Infrastructure**: Docker & Docker Compose

## 📁 Repository Structure
*   `apps/` — Deployable services (API Gateway, Job Workers, Cron Scheduler)
*   `packages/` — Modular shared library packages (`core`, `domain`, `application`, `infrastructure`, `events`, `shared`, `config`)

## 🛠️ Getting Started

### 1. Prerequisites
Ensure you have the following installed:
*   Node.js (>= 20.0.0)
*   pnpm (>= 9.0.0)
*   Docker & Docker Compose

### 2. Installation
Install all dependencies across the monorepo workspaces:
```bash
pnpm install
```

### 3. Startup Database Dependencies
Spin up PostgreSQL and Redis instances for local dev:
```bash
docker compose up -d
```
