# syntax=docker/dockerfile:1

# Riven builds a repo Dockerfile as-is (it takes precedence over the generated
# Dockerfile.riven).

ARG NODE_VERSION=22-bookworm-slim

# ----------------------------------------------------------------- base ------
# pnpm lives here so both build stages can run the package.json scripts.
# Version is pinned to match CI and the `packageManager` field.
FROM node:${NODE_VERSION} AS base
RUN npm install -g pnpm@11.24.0

# ----------------------------------------------------------------- deps ------
FROM base AS deps
WORKDIR /app

# pnpm-workspace.yaml must be copied here too: it carries the workspace
# settings pnpm reads during install.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# -------------------------------------------------------------- builder ------
FROM base AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Typecheck gate for the Hono server.
RUN npx tsc --noEmit

# --------------------------------------------------------------- runner ------
FROM node:${NODE_VERSION} AS runner
WORKDIR /app

ENV NODE_ENV=production

# No package manager in the runtime image, deliberately. pnpm verifies
# node_modules against the storeDir recorded at install time before every
# `pnpm run`; that install ran as root (/root/.local/share/pnpm) while this
# stage runs as `node` (/home/node/...), so the check fails and pnpm tries to
# purge node_modules -- which aborts on a container with no TTY. Invoking
# node/tsx directly sidesteps that entirely.

# --chown on COPY instead of a recursive `chown -R /app`, which took 151s over
# the pnpm store.
COPY --chown=node:node --from=deps    /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/package.json ./package.json
# tsx reads the `@/*` path alias from tsconfig at runtime.
COPY --chown=node:node --from=builder /app/tsconfig.json ./tsconfig.json

# GET /api/docs builds the OpenAPI document on the fly: swagger-jsdoc globs
# ./src/app/api/**\/*.ts relative to the working directory and parses the JSDoc
# blocks it finds. Without src/ present that glob matches nothing and the docs
# page renders with zero endpoints, so the source has to ship in the image.
COPY --chown=node:node --from=builder /app/src ./src
# Slot vocabulary read at startup by src/lib/socialVocabulary.ts.
COPY --chown=node:node --from=builder /app/config.json ./config.json

# The platform injects the port via the PORT environment variable. The default
# below only applies to a local `docker run` without `-e PORT`.
ENV PORT=3000

# Puts `tsx` (and any other local binary) on PATH.
ENV PATH="/app/node_modules/.bin:${PATH}"

USER node

EXPOSE 3000

# Hono server, started through tsx so TypeScript and the `@/*` path alias work
# without a separate build artifact.
CMD ["node", "--import", "tsx", "src/server.ts"]