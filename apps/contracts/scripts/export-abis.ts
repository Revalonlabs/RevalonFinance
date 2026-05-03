import * as fs from 'fs';
import * as path from 'path';

/**
 * Reads Hardhat artifacts and emits a single `abis/index.json` containing the
 * ABI for every contract the Go backend & frontend need to consume.
 */
const TARGETS = [
  'RelayPolicyRegistry',
  'RelayVault',
  'RelayLendingPool',
  'RelayLoanManager',
  'RelayLiquidationExecutor',
  'MockCTF',
  'MockPUSD',
];

async function main() {
  const root = path.resolve(__dirname, '..');
  const out: Record<string, unknown> = {};
  for (const name of TARGETS) {
    const candidates = [
      path.join(root, 'artifacts/contracts', `${name}.sol`, `${name}.json`),
      path.join(root, 'artifacts/contracts/mocks', `${name}.sol`, `${name}.json`),
    ];
    const file = candidates.find((p) => fs.existsSync(p));
    if (!file) {
      console.warn(`No artifact for ${name}, skipping`);
      continue;
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    out[name] = { abi: raw.abi, bytecode: raw.bytecode };
  }
  const dir = path.join(root, 'abis');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(out, null, 2));
  console.log(`Wrote ${dir}/index.json (${Object.keys(out).length} contracts)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
