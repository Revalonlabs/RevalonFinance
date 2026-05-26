# Linux Quickstart — Revalon Finance

Tested on **Ubuntu 24.04 LTS** running on an ASUS Zenbook (32 GB RAM). Should
work unchanged on any modern Debian/Ubuntu/Arch with Docker Engine 24+.

Linux is the **recommended dev environment** for this project. You skip the
~1.5 GB Docker Desktop VM tax that macOS hosts pay, your bind mounts use
native overlayfs (no VirtioFS slowdowns), and `inotify` lets the web
container do real HMR without the polling fallback macOS needs.

---

## 1. Install the toolchain

```bash
# Docker Engine (the daemon, not Docker Desktop)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker                       # apply group without re-login
docker run --rm hello-world         # sanity check

# Node 22 + pnpm 10 (via corepack)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git build-essential
sudo corepack enable
corepack prepare pnpm@10 --activate

# Foundry (for the smart-contract workspace)
curl -L https://foundry.paradigm.xyz | bash
~/.foundry/bin/foundryup
```

If you also want to run Go natively (skips Docker entirely, fastest hot
reload):

```bash
sudo apt-get install -y golang-1.25-go
go install github.com/air-verse/air@latest
sudo apt-get install -y redis-server
sudo systemctl enable --now redis-server
```

---

## 2. Clone + configure

```bash
git clone https://github.com/<your-org>/RevalonFinance.git
cd RevalonFinance
cp .env.example .env                # fill in Alchemy / Privy / KMS values
pnpm install                        # installs every workspace
```

If you do not yet have RPC / Privy credentials, the seeded `.env.example`
values are enough for the Hardhat-only local flow (`pnpm dev:contracts`),
just not for talking to Amoy.

---

## 3. Boot the full stack

The recommended one-shot path on Linux runs **everything** in Docker —
api, redis, **and** web. On 32 GB you have plenty of headroom and the
container's overlayfs + inotify combo is faster than the host-bind
fallback macOS users rely on.

```bash
pnpm dev:full
# → tears down stale containers
# → starts redis (port 6379) + api (port 8080) + web (port 3000) in background
# → waits for /healthz before tailing the web container's logs
# → sets REVALON_USE_POLLING=false so HMR is event-driven (no CPU tax)
```

Open <http://localhost:3000>. HMR works against host file edits because the
project root is bind-mounted into the web container and Linux propagates
inotify events through bind mounts natively.

Other useful entry points:

| Command                                 | What it does                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                              | Same split as macOS — api + redis in Docker, web on host. Use if you prefer Next dev attached to your terminal. |
| `pnpm dev:api`                          | Just the backend (api + redis) — useful when you only need to hit the Go API from `curl` / Postman.             |
| `pnpm dev:logs`                         | Tail combined logs for api + redis.                                                                             |
| `pnpm dev:stop`                         | Tear down the entire stack (any profile).                                                                       |
| `pnpm --filter @revalon/contracts node` | Local Hardhat node on `:8545`.                                                                                  |

---

## 4. Verify everything is wired

```bash
curl -s http://localhost:8080/healthz | jq      # expect: {"status":"ok"}
curl -s http://localhost:3000           | head  # next.js SSR shell
docker compose ps                                # 3 containers, all "healthy"
docker stats --no-stream                         # api ~80 MB, redis ~5 MB, web ~1.5-2 GB
```

If `web` is missing, you forgot the `--profile web` opt-in (or `pnpm dev:full`
isn't what you ran). Run `pnpm dev:full` instead of `pnpm dev`.

---

## 5. Run the test suites

```bash
pnpm --filter @revalon/web test              # vitest, 37 tests, ~3s
pnpm --filter @revalon/contracts test        # Hardhat + Foundry
cd services/api && go test ./...             # Go unit + integration (~60s cold)
```

The Go suite uses `embedded-postgres`, which downloads a tiny Postgres
binary on first run (`~/.embedded-postgres-go/`). On Linux this Just Works
— no Docker needed for tests.

---

## 6. macOS parity sanity

The exact same `pnpm dev` flow works on macOS — the only difference is
that macOS users run web on host (via the default `pnpm dev` script) to
avoid the Docker Desktop memory tax. On Linux that workaround is
unnecessary, so `pnpm dev:full` is the canonical path.

If you're switching back and forth between machines:

- Don't commit `node_modules` (it's symlinked differently per platform).
- Don't commit `services/api/tmp/` (air's build cache; gitignored already).
- Postgres state lives in Neon, so both machines share schema + data.
