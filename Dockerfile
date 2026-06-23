# Stage 1: Build environment
FROM node:20.14.0-alpine AS builder

RUN apk add --no-cache libc6-compat

WORKDIR /usr/src/app

RUN npm install -g pnpm@11.8.0

# Copy root workspace configs
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json turbo.json ./

# Copy all package.json files for layer caching
COPY apps/api/package.json ./apps/api/
COPY apps/worker/package.json ./apps/worker/
COPY apps/scheduler/package.json ./apps/scheduler/
COPY packages/core/package.json ./packages/core/
COPY packages/domain/package.json ./packages/domain/
COPY packages/application/package.json ./packages/application/
COPY packages/infrastructure/package.json ./packages/infrastructure/
COPY packages/events/package.json ./packages/events/
COPY packages/shared/package.json ./packages/shared/
COPY packages/config/package.json ./packages/config/

# Install workspace dependencies
RUN pnpm install --frozen-lockfile

# Copy source code files
COPY . .

# Build all monorepo projects
RUN pnpm run build

# Prune non-production dependencies to optimize image size
RUN pnpm prune --prod

# Stage 2: Runtime Environment using Distroless Node.js
FROM gcr.io/distroless/nodejs20-debian12 AS runner

WORKDIR /usr/src/app

# Copy runtime node_modules, compiled apps, and static configs
COPY --from=builder /usr/src/app/node_modules ./node_modules
COPY --from=builder /usr/src/app/apps/api/dist ./apps/api/dist
COPY --from=builder /usr/src/app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /usr/src/app/packages/core/dist ./packages/core/dist
COPY --from=builder /usr/src/app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /usr/src/app/packages/config/dist ./packages/config/dist
COPY --from=builder /usr/src/app/packages/domain/dist ./packages/domain/dist
COPY --from=builder /usr/src/app/packages/application/dist ./packages/application/dist
COPY --from=builder /usr/src/app/packages/infrastructure/dist ./packages/infrastructure/dist

EXPOSE 8080

# Run container with non-root user (distroless provides nonroot:nonroot with uid 65532)
USER 65532:65532

ENV NODE_ENV=production

# Health check setup. In distroless we don't have curl/wget/sh, so we invoke a lightweight Node script.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "-e", "const http = require('http'); http.get('http://localhost:8080/health/live', (res) => { if (res.statusCode === 200) process.exit(0); else process.exit(1); }).on('error', () => process.exit(1));"]

CMD ["apps/api/dist/index.js"]
