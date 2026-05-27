#!/usr/bin/env node
/**
 * Fails CI if NEXT_PUBLIC_* env names look like secrets (RPC keys, private keys, etc.).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../', import.meta.url).pathname;
const forbidden = /(SECRET|PRIVATE|KEY|PASSWORD|TOKEN|RPC_URL|ALCHEMY|INFURA|MNEMONIC)/i;
const allowlist = new Set([
  'NEXT_PUBLIC_PRIVY_APP_ID',
  'NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID',
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_CHAIN_ID',
  'NEXT_PUBLIC_CTF_CONTRACT_ADDRESS',
  'NEXT_PUBLIC_MOCK_USDC_ADDRESS',
  'NEXT_PUBLIC_SETTLEMENT_ASSET_ADDRESS',
  'NEXT_PUBLIC_LENDING_POOL_ADDRESS',
  'NEXT_PUBLIC_LOAN_MANAGER_ADDRESS',
  'NEXT_PUBLIC_VAULT_ADDRESS',
  'NEXT_PUBLIC_GA_MEASUREMENT_ID',
  'NEXT_PUBLIC_GTM_ID',
  'NEXT_PUBLIC_HOTJAR_ID',
  'NEXT_PUBLIC_CONTENTSQUARE_UXA_URL',
  'NEXT_PUBLIC_SITE_URL',
  'NEXT_PUBLIC_SENTRY_DSN',
  'NEXT_PUBLIC_SENTRY_ENVIRONMENT',
  'NEXT_PUBLIC_SENTRY_RELEASE',
  'NEXT_PUBLIC_SENTRY_TRACES',
  'NEXT_PUBLIC_SENTRY_REPLAYS',
  'NEXT_PUBLIC_SENTRY_REPLAYS_ON_ERROR',
  'NEXT_PUBLIC_REALTIME_DISABLED',
  'NEXT_PUBLIC_BETA_GATE_DISABLED',
]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js|env\.example)$/.test(name)) out.push(p);
  }
  return out;
}

const hits = [];
const re = /NEXT_PUBLIC_[A-Z0-9_]+/g;
for (const file of walk(root)) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(re)) {
    const name = m[0];
    if (forbidden.test(name) && !allowlist.has(name)) {
      hits.push({ file, name });
    }
  }
}

if (hits.length) {
  console.error('Forbidden NEXT_PUBLIC_ names (may leak secrets to the browser):');
  for (const h of hits) {
    console.error(`  ${h.name} in ${h.file}`);
  }
  process.exit(1);
}
console.log('NEXT_PUBLIC_ audit passed');
