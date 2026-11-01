# syntax=docker/dockerfile:1.7
# Financiere: one multi-stage build producing two small images (api, web).
#   docker build -f deploy/Dockerfile --target api -t financer-api .
#   docker build -f deploy/Dockerfile --target web -t financer-web .

############################ build stage: install + compile everything once
FROM node:24-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@10.33.2 --activate
WORKDIR /repo
# dependency layer: only manifests, so source edits don't re-download packages
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json biome.json ./
COPY packages/core/package.json packages/core/
# the empty stand-in for the image library sharp (its LGPL library is never installed): the speech runtime imports it by name
COPY packages/sharp-stub packages/sharp-stub/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY packages packages
COPY apps apps
RUN pnpm --filter @financer/core typecheck \
 && pnpm --filter @financer/api typecheck && pnpm --filter @financer/api build \
 && pnpm --filter @financer/web build

############################ api runtime: node + bundled server + migrations + production deps
FROM node:24-bookworm-slim AS api-deps
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@10.33.2 --activate
WORKDIR /repo
COPY --from=build /repo/package.json /repo/pnpm-workspace.yaml /repo/pnpm-lock.yaml ./
COPY --from=build /repo/packages/core/package.json packages/core/
COPY --from=build /repo/packages/sharp-stub packages/sharp-stub/
COPY --from=build /repo/apps/api/package.json apps/api/
COPY --from=build /repo/apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod --filter @financer/api...

FROM node:24-bookworm-slim AS api
ENV NODE_ENV=production PORT=3201 HOST=0.0.0.0
RUN groupadd -r app && useradd -r -g app -d /app app && mkdir -p /app/apps/api /data && chown -R app:app /app /data
# keep the workspace layout so Node resolves packages through apps/api/node_modules -> /app/node_modules/.pnpm
WORKDIR /app/apps/api
COPY --from=api-deps --chown=app:app /repo/node_modules /app/node_modules
# the package links to the empty sharp stand-in by a relative path, so it must sit where the link points
COPY --from=build --chown=app:app /repo/packages/sharp-stub /app/packages/sharp-stub
COPY --from=api-deps --chown=app:app /repo/apps/api/node_modules ./node_modules
COPY --from=build --chown=app:app /repo/apps/api/dist ./dist
COPY --from=build --chown=app:app /repo/apps/api/migrations ./migrations
USER app
EXPOSE 3201
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5   CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3201)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/server.js"]

############################ web runtime: static files behind nginx, which also proxies /api
FROM nginx:1.27-alpine AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
