#!/usr/bin/env node
/**
 * Poll the Go API until /healthz responds (dev: avoid Next proxy ECONNRESET while air compiles).
 *
 * On macOS Docker Desktop a cold `docker compose up -d api` typically becomes
 * healthy in 8-15s once the image is warm. We bias the poll cadence accordingly:
 *
 *   1. Probe every 200ms for the first 30s (the common case).
 *   2. Slow to 800ms after that to avoid pegging a CPU.
 *   3. Every 5s, ask Docker for the container's *actual* status. If air is
 *      crash-looping or the container has exited, surface the tail of
 *      `docker compose logs api` immediately rather than waiting for the
 *      full REVALON_API_WAIT_MAX_MS timeout. The #1 cause of cold-start
 *      hangs has been a Go-version mismatch between go.mod and the
 *      Dockerfile — air silently fails its first build, the HTTP server
 *      never binds, and devs see indistinguishable "still waiting" lines.
 *
 * Skip: REVALON_SKIP_API_WAIT=1
 * Env overrides: REVALON_API_WAIT_HOST, REVALON_API_WAIT_PORT, REVALON_API_WAIT_PATH,
 *                REVALON_API_WAIT_MAX_MS, REVALON_API_WAIT_CONTAINER
 */
import http from 'node:http';
import { spawnSync } from 'node:child_process';

if (process.env.REVALON_SKIP_API_WAIT === '1') {
  process.stdout.write('[wait-for-api] skipped (REVALON_SKIP_API_WAIT=1)\n');
  process.exit(0);
}

const host = process.env.REVALON_API_WAIT_HOST ?? '127.0.0.1';
const port = Number(process.env.REVALON_API_WAIT_PORT ?? '8080');
const path = process.env.REVALON_API_WAIT_PATH ?? '/healthz';
const maxMs = Number(process.env.REVALON_API_WAIT_MAX_MS ?? '180000');
const containerHint = process.env.REVALON_API_WAIT_CONTAINER ?? 'api';

const started = Date.now();

function probe() {
  return new Promise((resolve) => {
    const req = http.request({ host, port, path, method: 'GET', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

function dockerComposePs() {
  // Best-effort: fail silently if `docker` isn't installed / on PATH.
  try {
    const r = spawnSync('docker', ['compose', 'ps', '--format', 'json', containerHint], {
      encoding: 'utf8',
      timeout: 3000,
    });
    if (r.status !== 0 || !r.stdout) return null;
    // Newer docker emits NDJSON lines per service; old versions emit a single
    // JSON array. Handle both.
    const raw = r.stdout.trim();
    if (!raw) return null;
    if (raw.startsWith('[')) {
      return JSON.parse(raw)[0] ?? null;
    }
    return JSON.parse(raw.split('\n')[0]);
  } catch {
    return null;
  }
}

function tailApiLogs(lines = 25) {
  try {
    const r = spawnSync('docker', ['compose', 'logs', '--tail', String(lines), containerHint], {
      encoding: 'utf8',
      timeout: 4000,
    });
    return r.stdout?.trim() ?? '';
  } catch {
    return '';
  }
}

function diagnoseAndExit(reason) {
  process.stderr.write(`[wait-for-api] ${reason}\n`);
  const tail = tailApiLogs();
  if (tail) {
    process.stderr.write('\n──── last 25 lines of `docker compose logs api` ────\n');
    process.stderr.write(tail + '\n');
    process.stderr.write('────────────────────────────────────────────────────\n');
  } else {
    process.stderr.write(
      `[wait-for-api] (no api logs available — try \`docker compose logs ${containerHint}\`)\n`,
    );
  }
  process.exit(1);
}

let ready = false;
let lastLog = started;
const logEveryMs = 10_000;
let lastContainerCheck = 0;
const containerCheckEveryMs = 5_000;

while (Date.now() - started <= maxMs) {
  if (await probe()) {
    ready = true;
    break;
  }

  const now = Date.now();

  // Periodically ask Docker whether the container is actually running.
  // If it's `exited` / `restarting` we know air crashed — fail fast with
  // the actual log tail so devs don't sit through the timeout window.
  if (now - lastContainerCheck >= containerCheckEveryMs) {
    lastContainerCheck = now;
    const status = dockerComposePs();
    if (status) {
      const state = String(status.State ?? status.state ?? '').toLowerCase();
      if (state === 'exited' || state === 'dead') {
        diagnoseAndExit(
          `api container is "${state}" — it never started serving. ` +
            'Most common cause: Go version in services/api/Dockerfile.dev is older than go.mod.',
        );
      }
      if (state === 'restarting') {
        diagnoseAndExit(
          'api container is restart-looping — air is failing its build. ' +
            'Check the log tail below for the actual compiler error.',
        );
      }
    }
  }

  if (now - lastLog >= logEveryMs) {
    process.stdout.write(
      `[wait-for-api] still waiting for ${host}:${port}${path} (${Math.round((now - started) / 1000)}s) — check: docker compose logs api\n`,
    );
    lastLog = now;
  }

  // 200ms in the first 30s (common case), then 800ms.
  const interval = Date.now() - started < 30_000 ? 200 : 800;
  await new Promise((r) => setTimeout(r, interval));
}

if (ready) {
  process.stdout.write(`[wait-for-api] ${host}:${port}${path} ready (${Date.now() - started}ms)\n`);
  process.exit(0);
}

diagnoseAndExit(`Timed out after ${maxMs}ms — ${host}:${port}${path} never came up.`);
