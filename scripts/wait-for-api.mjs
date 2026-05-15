#!/usr/bin/env node
/**
 * Poll the Go API until /healthz responds (dev: avoid Next proxy ECONNRESET while air compiles).
 *
 * Skip: REVALON_SKIP_API_WAIT=1
 * Env overrides: REVALON_API_WAIT_HOST, REVALON_API_WAIT_PORT, REVALON_API_WAIT_PATH, REVALON_API_WAIT_MAX_MS
 */
import http from 'node:http';

if (process.env.REVALON_SKIP_API_WAIT === '1') {
  process.stdout.write('[wait-for-api] skipped (REVALON_SKIP_API_WAIT=1)\n');
  process.exit(0);
}

const host = process.env.REVALON_API_WAIT_HOST ?? '127.0.0.1';
const port = Number(process.env.REVALON_API_WAIT_PORT ?? '8080');
const path = process.env.REVALON_API_WAIT_PATH ?? '/healthz';
const maxMs = Number(process.env.REVALON_API_WAIT_MAX_MS ?? '180000');
const intervalMs = 400;

const started = Date.now();

function probe() {
  return new Promise((resolve) => {
    const req = http.request(
      { host, port, path, method: 'GET', timeout: 2500 },
      (res) => {
        res.resume();
        resolve(res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 500);
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

let ready = false;
let lastLog = started;
const logEveryMs = 10_000;
while (Date.now() - started <= maxMs) {
  if (await probe()) {
    ready = true;
    break;
  }
  const now = Date.now();
  if (now - lastLog >= logEveryMs) {
    process.stdout.write(
      `[wait-for-api] still waiting for ${host}:${port}${path} (${Math.round((now - started) / 1000)}s) — check: docker compose logs api\n`,
    );
    lastLog = now;
  }
  await new Promise((r) => setTimeout(r, intervalMs));
}

if (ready) {
  process.stdout.write(`[wait-for-api] ${host}:${port}${path} ready (${Date.now() - started}ms)\n`);
  process.exit(0);
}

process.stderr.write(
  `[wait-for-api] Timed out after ${maxMs}ms — is Docker api up? (${host}:${port}${path})\n`,
);
process.exit(1);
