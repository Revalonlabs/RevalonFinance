# Web App (`@revalon/web`)

Next.js 16 App Router frontend for Revalon.

## Responsibilities

- Wallet/auth UX via Privy + Wagmi.
- Fetching API data through `@revalon/sdk`.
- Rendering portfolio decomposition, dynamic LTV, drift monitor, earn dashboard.

## Run

```bash
pnpm --filter @revalon/web dev
pnpm --filter @revalon/web build
pnpm --filter @revalon/web start
```

## Pre-push checks

```bash
pnpm --filter @revalon/web lint
pnpm --filter @revalon/web typecheck
pnpm --filter @revalon/web build
```

## Auth and API behavior

- The SDK client is initialized in `src/app/providers.tsx`.
- Protected hooks only run when `usePrivy().authenticated` is true.
- API base URL is empty in-browser; `/api/v1/*` is rewritten in `next.config.mjs`.

## Styling guidance

- Global theme lives in `src/app/globals.css`.
- Reusable shell/navigation in `src/components/Shell.tsx`.
- Interactive controls: `@/components/ui` (shadcn-style `Button`, `Input`, `Toggle`, `Card`, `Badge`) plus `lucide-react` icons — avoid legacy `btn-primary` / raw `<button>` for new UI.
- Layout utilities: `card`, `pill-*` in `globals.css` where still used for tables and badges.
