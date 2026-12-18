ARG BUN_VERSION=1.4.5

FROM oven/bun:${BUN_VERSION}-alpine AS builder
WORKDIR /usr/src

COPY package.json bun.lock bunfig.toml tsconfig.json site.config.ts ./
COPY storage/framework/package.json ./storage/framework/package.json
RUN bun install --frozen-lockfile

COPY app ./app
COPY config ./config
COPY routes ./routes
COPY resources ./resources
COPY public ./public
COPY database ./database
COPY storage/framework ./storage/framework

RUN mkdir -p storage/framework/runtime/production && \
    bun build --production --target=bun --packages=external app/ProductionServer.ts \
      --outdir storage/framework/runtime/production --entry-naming serve.js

FROM oven/bun:${BUN_VERSION}-alpine AS prod-deps
WORKDIR /usr/src

COPY package.json bun.lock bunfig.toml ./
COPY storage/framework/package.json ./storage/framework/package.json
RUN bun install --frozen-lockfile --production

FROM oven/bun:${BUN_VERSION}-alpine AS release
WORKDIR /usr/src

ENV APP_ENV=production
ENV NODE_ENV=production

COPY --chown=bun:bun --from=builder /usr/src/package.json ./package.json
COPY --chown=bun:bun --from=builder /usr/src/bunfig.toml ./bunfig.toml
COPY --chown=bun:bun --from=prod-deps /usr/src/node_modules ./node_modules
COPY --chown=bun:bun --from=builder /usr/src/app ./app
COPY --chown=bun:bun --from=builder /usr/src/config ./config
COPY --chown=bun:bun --from=builder /usr/src/routes ./routes
COPY --chown=bun:bun --from=builder /usr/src/resources ./resources
COPY --chown=bun:bun --from=builder /usr/src/public ./public
COPY --chown=bun:bun --from=builder /usr/src/database ./database
COPY --chown=bun:bun --from=builder /usr/src/site.config.ts ./site.config.ts
COPY --chown=bun:bun --from=builder /usr/src/storage/framework ./storage/framework

RUN mkdir -p storage/app storage/logs && chown -R bun:bun storage

VOLUME ["/usr/src/storage/app", "/usr/src/storage/logs"]

USER bun

EXPOSE 3060/tcp
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.PORT || 3060) + '/api/health/live'); if (!r.ok) process.exit(1)"

ENTRYPOINT ["bun", "run", "storage/framework/runtime/production/serve.js"]
