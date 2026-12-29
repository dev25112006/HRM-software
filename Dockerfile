FROM node:24.22.3-bookworm-slim AS base

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl tini \
  && rm -rf /var/lib/apt/lists/*

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.5.2 --activate
WORKDIR /app

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/shared/package.json ./packages/shared/package.json
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY . .
ARG NEXT_PUBLIC_URL
ARG RENDER_EXTERNAL_URL
ARG API_INTERNAL_HOSTPORT
ARG API_INTERNAL_URL=http://127.0.0.1:4000
ENV NEXT_PUBLIC_URL=$NEXT_PUBLIC_URL
ENV RENDER_EXTERNAL_URL=$RENDER_EXTERNAL_URL
ENV API_INTERNAL_HOSTPORT=$API_INTERNAL_HOSTPORT
ENV API_INTERNAL_URL=$API_INTERNAL_URL
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build pnpm --filter @hrm/shared build \
  && DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build pnpm --filter @hrm/api build \
  && DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build pnpm --filter @hrm/web build

FROM base AS runtime
ENV NODE_ENV=production
ENV API_HOST=127.0.0.1
ENV API_PORT=4000
ENV API_INTERNAL_URL=http://127.0.0.1:4000
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/prisma ./apps/api/prisma
COPY --from=build /app/apps/api/scripts ./apps/api/scripts
COPY --from=build /app/apps/web/package.json ./apps/web/package.json
COPY --from=build /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=build /app/apps/web/.next-production ./apps/web/.next-production
COPY --from=build /app/apps/web/public ./apps/web/public
COPY --from=build /app/apps/web/next.config.ts ./apps/web/next.config.ts
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/deployment ./apps/deployment

EXPOSE 10000
ENTRYPOINT ["tini", "--"]
CMD ["node", "apps/deployment/start.cjs"]
