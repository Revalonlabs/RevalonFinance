# App Platform web build shim.
# Use source directory "." so this Dockerfile can access monorepo workspaces.

FROM node:22-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml turbo.json ./
COPY packages/types/package.json ./packages/types/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/ui/package.json ./packages/ui/
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile

FROM base AS builder
# next.config.mjs rewrites are resolved at `next build` — runtime API_INTERNAL_URL alone is not enough.
ARG API_INTERNAL_URL=http://revalonfinance-services-api:8080
ENV API_INTERNAL_URL=${API_INTERNAL_URL}
COPY . .
RUN pnpm --filter @revalon/types build
RUN pnpm --filter @revalon/sdk build
RUN pnpm --filter @revalon/ui build
RUN pnpm --filter @revalon/web build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public

EXPOSE 3000
CMD ["node", "apps/web/server.js"]
