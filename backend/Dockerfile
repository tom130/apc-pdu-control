# Backend Dockerfile
FROM oven/bun:1-alpine AS builder

WORKDIR /app

# Copy package files
COPY package.json bun.lock* ./

# Install dependencies
RUN bun install --frozen-lockfile

# Copy source code
COPY . .

# Build the application
RUN bun build ./src/index.ts --outdir=./dist --target=bun

# Production stage
FROM oven/bun:1-alpine

# Install SNMP tools
RUN apk add --no-cache net-snmp-tools tzdata

WORKDIR /app

# Copy built application
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

USER nodejs

# Release tag for GlitchTip error reports (read by @sentry/bun); CI passes the commit.
ARG SENTRY_RELEASE
ENV SENTRY_RELEASE=$SENTRY_RELEASE

EXPOSE 3001

CMD ["bun", "run", "dist/index.js"]