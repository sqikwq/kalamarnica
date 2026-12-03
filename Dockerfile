# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Build stage: install all dependencies (incl. dev) and compile TypeScript.
# ---------------------------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app

ENV NODE_ENV=development

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

# ---------------------------------------------------------------------------
# Runtime stage: production dependencies only, non-root user.
# ---------------------------------------------------------------------------
FROM node:22-alpine AS runtime

WORKDIR /app

# tzdata makes TZ=Europe/Warsaw work inside the container.
RUN apk add --no-cache tzdata

ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${HEALTH_PORT:-8080}/healthz" > /dev/null 2>&1 || exit 1

CMD ["node", "dist/index.js"]
