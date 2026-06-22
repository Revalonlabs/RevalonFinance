#!/usr/bin/env node
/**
 * Probe DATABASE_URL + DATABASE_URL_FALLBACKS (comma-separated).
 * Usage: node scripts/neon-probe.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    const k = t.slice(0, i).trim();
    if (process.env[k] === undefined) process.env[k] = t.slice(i + 1).trim();
  }
}

function urls() {
  const primary = process.env.DATABASE_URL?.trim();
  const fallbacks = (process.env.DATABASE_URL_FALLBACKS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const u of [primary, ...fallbacks].filter(Boolean)) {
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

function hostLabel(dsn) {
  try {
    const u = new URL(dsn.replace(/^postgresql:/, 'http:'));
    return u.hostname;
  } catch {
    return dsn.slice(0, 40) + '…';
  }
}

function probe(dsn) {
  const sql = `
    SELECT current_database() AS db,
           (SELECT COUNT(*)::int FROM schema_migrations) AS migrations,
           (SELECT COUNT(*)::int FROM loans) AS loans;
  `;
  const r = spawnSync('psql', [dsn, '-t', '-A', '-F', '|', '-c', sql], {
    encoding: 'utf8',
    timeout: 12000,
  });
  if (r.status !== 0) {
    const err = (r.stderr || r.stdout || 'psql failed').trim().split('\n')[0];
    return { ok: false, err };
  }
  const [db, migrations, loans] = r.stdout.trim().split('|');
  return { ok: true, db, migrations, loans };
}

const list = urls();
if (list.length === 0) {
  console.error('No DATABASE_URL configured.');
  process.exit(1);
}

console.log(`Probing ${list.length} database URL(s)…\n`);

let anyOk = false;
for (let i = 0; i < list.length; i++) {
  const dsn = list[i];
  const label = i === 0 ? 'primary' : `fallback#${i}`;
  const result = probe(dsn);
  if (result.ok) {
    anyOk = true;
    console.log(`✓ ${label} (${hostLabel(dsn)})`);
    console.log(`  db=${result.db} migrations=${result.migrations} loans=${result.loans}`);
  } else {
    console.log(`✗ ${label} (${hostLabel(dsn)})`);
    console.log(`  ${result.err}`);
  }
}

process.exit(anyOk ? 0 : 1);
