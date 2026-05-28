import { ethers, network, run } from 'hardhat';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Deploys the entire Revalon contract suite to the configured network.
 *
 * Idempotent: reads `deployments/<network>.json` and skips contracts that are already deployed
 * and have non-zero on-chain code. Permits resumption after funding the deployer wallet.
 */

interface Deployment {
  chainId: number;
  network: string;
  deployedAt: string;
  deployer: string;
  policySigner: string;
  treasury: string;
  contracts: Record<string, string | null>;
  policyVersion?: number;
  rolesWired?: boolean;
  seeded?: boolean;
}

async function loadDeployment(file: string): Promise<Deployment | null> {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function saveDeployment(file: string, d: Deployment) {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
}

async function isDeployed(addr: string | null | undefined): Promise<boolean> {
  if (!addr) return false;
  const code = await ethers.provider.getCode(addr);
  return code !== '0x';
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const isTestnet = chainId !== 137;

  const file = path.join(__dirname, '..', 'deployments', `${network.name}.json`);
  let d: Deployment = (await loadDeployment(file)) ?? {
    chainId,
    network: network.name,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    policySigner: '',
    treasury: '',
    contracts: {},
  };
  d.deployer = deployer.address;
  d.chainId = chainId;
  d.network = network.name;

  console.log('────────────────────────────────────────');
  console.log(`Network:   ${network.name} (chainId=${chainId})`);
  console.log(`Deployer:  ${deployer.address}`);
  console.log(
    `Balance:   ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} POL`,
  );
  console.log(`Resuming:  ${file}`);
  console.log('────────────────────────────────────────');

  // ── 1. MockPUSD (testnet) / external USDC (mainnet) ─────────────────
  let settlementAddress: string;
  if (isTestnet) {
    if (await isDeployed(d.contracts.MockPUSD)) {
      settlementAddress = d.contracts.MockPUSD!;
      console.log(`MockPUSD (cached):       ${settlementAddress}`);
    } else {
      const PUSD = await ethers.getContractFactory('MockPUSD');
      const pusd = await PUSD.deploy(deployer.address);
      await pusd.waitForDeployment();
      settlementAddress = await pusd.getAddress();
      d.contracts.MockPUSD = settlementAddress;
      console.log(`MockPUSD:                ${settlementAddress}`);
      saveDeployment(file, d);
    }
  } else {
    settlementAddress = process.env.SETTLEMENT_ASSET_ADDRESS!;
    if (!settlementAddress) throw new Error('SETTLEMENT_ASSET_ADDRESS required on mainnet');
    console.log(`Settlement (mainnet):    ${settlementAddress}`);
  }
  d.contracts.SettlementAsset = settlementAddress;

  // ── 1b. MockUSDC (testnet only) — Kalshi security deposit token + faucet drip ─
  // Deployed in addition to MockPUSD so the two stablecoins have distinct
  // addresses/symbols on Polygonscan. The lending pool / loan settlement still
  // uses MockPUSD; MockUSDC is purely the Kalshi security-deposit asset and
  // the secondary token the faucet hands out.
  let usdcAddress: string | null = null;
  if (isTestnet) {
    if (await isDeployed(d.contracts.MockUSDC)) {
      usdcAddress = d.contracts.MockUSDC!;
      console.log(`MockUSDC (cached):       ${usdcAddress}`);
    } else {
      const USDC = await ethers.getContractFactory('MockUSDC');
      const usdc = await USDC.deploy(deployer.address);
      await usdc.waitForDeployment();
      usdcAddress = await usdc.getAddress();
      d.contracts.MockUSDC = usdcAddress;
      console.log(`MockUSDC:                ${usdcAddress}`);
      saveDeployment(file, d);
    }
  }

  // ── 2. MockCTF (testnet) / external CTF (mainnet) ───────────────────
  let ctfAddress: string;
  if (isTestnet) {
    if (await isDeployed(d.contracts.MockCTF)) {
      ctfAddress = d.contracts.MockCTF!;
      console.log(`MockCTF (cached):        ${ctfAddress}`);
    } else {
      const CTF = await ethers.getContractFactory('MockCTF');
      const ctf = await CTF.deploy(settlementAddress, deployer.address);
      await ctf.waitForDeployment();
      ctfAddress = await ctf.getAddress();
      d.contracts.MockCTF = ctfAddress;
      console.log(`MockCTF:                 ${ctfAddress}`);
      saveDeployment(file, d);
    }
    // Wire MockCTF as a permitted collateral minter so faucet positions land
    // with matching backing — required for merge / redeem to return funds.
    try {
      const pusdContract = await ethers.getContractAt('MockPUSD', settlementAddress);
      const isMinter = await pusdContract.minters(ctfAddress);
      if (!isMinter) {
        await (await pusdContract.setMinter(ctfAddress, true)).wait();
        console.log(' • MockPUSD.setMinter(MockCTF)=true');
      }
    } catch (e) {
      console.warn(' • MockPUSD.setMinter wiring failed:', (e as Error).message.split('\n')[0]);
    }
  } else {
    ctfAddress = process.env.CTF_CONTRACT_ADDRESS!;
    if (!ctfAddress) throw new Error('CTF_CONTRACT_ADDRESS required on mainnet');
    console.log(`CTF (mainnet):           ${ctfAddress}`);
  }
  d.contracts.ConditionalTokens = ctfAddress;

  // ── 3. RelayPolicyRegistry ─────────────────────────────────────────
  let registryAddress: string;
  if (await isDeployed(d.contracts.RelayPolicyRegistry)) {
    registryAddress = d.contracts.RelayPolicyRegistry!;
    console.log(`RelayPolicyRegistry (cached): ${registryAddress}`);
  } else {
    const Registry = await ethers.getContractFactory('RelayPolicyRegistry');
    const registry = await Registry.deploy(
      deployer.address,
      deployer.address,
      deployer.address,
      deployer.address,
    );
    await registry.waitForDeployment();
    registryAddress = await registry.getAddress();
    d.contracts.RelayPolicyRegistry = registryAddress;
    console.log(`RelayPolicyRegistry:     ${registryAddress}`);
    saveDeployment(file, d);
  }

  // ── 4. RelayVault ──────────────────────────────────────────────────
  let vaultAddress: string;
  if (await isDeployed(d.contracts.RelayVault)) {
    vaultAddress = d.contracts.RelayVault!;
    console.log(`RelayVault (cached):     ${vaultAddress}`);
  } else {
    const Vault = await ethers.getContractFactory('RelayVault');
    const vault = await Vault.deploy(
      deployer.address,
      deployer.address,
      settlementAddress,
      ctfAddress,
    );
    await vault.waitForDeployment();
    vaultAddress = await vault.getAddress();
    d.contracts.RelayVault = vaultAddress;
    console.log(`RelayVault:              ${vaultAddress}`);
    saveDeployment(file, d);
  }

  // ── 5. RelayLendingPool ────────────────────────────────────────────
  let poolAddress: string;
  const treasury = process.env.PROTOCOL_TREASURY_ADDRESS || deployer.address;
  const reserveAddr = deployer.address;
  d.treasury = treasury;
  if (await isDeployed(d.contracts.RelayLendingPool)) {
    poolAddress = d.contracts.RelayLendingPool!;
    console.log(`RelayLendingPool (cached): ${poolAddress}`);
  } else {
    const LendingPool = await ethers.getContractFactory('RelayLendingPool');
    const pool = await LendingPool.deploy(
      vaultAddress,
      settlementAddress,
      deployer.address,
      treasury,
      reserveAddr,
    );
    await pool.waitForDeployment();
    poolAddress = await pool.getAddress();
    d.contracts.RelayLendingPool = poolAddress;
    console.log(`RelayLendingPool:        ${poolAddress}`);
    saveDeployment(file, d);
  }

  // ── 6. RelayLoanManager ────────────────────────────────────────────
  // Grace period:
  //   - Mainnet: 48 hours (system design §2.1)
  //   - Amoy testnet: defaults to GRACE_PERIOD_SECONDS env var (10 min for fast
  //     liquidation demos), falls back to 48h if unset.
  const graceSeconds = (() => {
    const raw = process.env.GRACE_PERIOD_SECONDS;
    if (raw && /^\d+$/.test(raw)) return Number(raw);
    return isTestnet ? 10 * 60 : 48 * 60 * 60;
  })();
  let loanManagerAddress: string;
  if (await isDeployed(d.contracts.RelayLoanManager)) {
    loanManagerAddress = d.contracts.RelayLoanManager!;
    console.log(`RelayLoanManager (cached): ${loanManagerAddress}`);
  } else {
    const LoanManager = await ethers.getContractFactory('RelayLoanManager');
    const lmTreasury = process.env.PROTOCOL_TREASURY_ADDRESS || deployer.address;
    const loanManager = await LoanManager.deploy(
      deployer.address,
      vaultAddress,
      registryAddress,
      poolAddress,
      ctfAddress,
      lmTreasury,
      graceSeconds,
    );
    await loanManager.waitForDeployment();
    loanManagerAddress = await loanManager.getAddress();
    d.contracts.RelayLoanManager = loanManagerAddress;
    console.log(
      `RelayLoanManager:        ${loanManagerAddress}  (grace=${graceSeconds}s, treasury=${lmTreasury})`,
    );
    saveDeployment(file, d);
  }

  // ── 7. RelayLiquidationExecutor ────────────────────────────────────
  // Keeper address — the OZ Defender Relayer in production, the deployer for
  // testnet (so the local keeper signer can drive markOverdue / triggerLiq).
  const keeperAddress = (process.env.KEEPER_RELAYER_ADDRESS || deployer.address).toLowerCase();
  let executorAddress: string;
  if (await isDeployed(d.contracts.RelayLiquidationExecutor)) {
    executorAddress = d.contracts.RelayLiquidationExecutor!;
    console.log(`RelayLiquidationExecutor (cached): ${executorAddress}`);
  } else {
    const Executor = await ethers.getContractFactory('RelayLiquidationExecutor');
    const executor = await Executor.deploy(
      deployer.address, // admin
      deployer.address, // operator (governance / manual recovery)
      keeperAddress, // keeper (OZ Defender Relayer)
      vaultAddress,
      loanManagerAddress,
      ctfAddress,
      settlementAddress,
    );
    await executor.waitForDeployment();
    executorAddress = await executor.getAddress();
    d.contracts.RelayLiquidationExecutor = executorAddress;
    console.log(`RelayLiquidationExecutor: ${executorAddress}  (keeper=${keeperAddress})`);
    saveDeployment(file, d);
  }

  // ── Wire roles & permissions (idempotent) ──────────────────────────
  if (!d.rolesWired) {
    console.log('\nWiring roles…');
    const vault = await ethers.getContractAt('RelayVault', vaultAddress);
    const pool = await ethers.getContractAt('RelayLendingPool', poolAddress);
    const loanManager = await ethers.getContractAt('RelayLoanManager', loanManagerAddress);
    const registry = await ethers.getContractAt('RelayPolicyRegistry', registryAddress);

    const LOAN_MANAGER_ROLE = await vault.LOAN_MANAGER_ROLE();
    const EXECUTOR_ROLE = await vault.EXECUTOR_ROLE();
    const LIQUIDITY_ROLE = await vault.LIQUIDITY_ROLE();
    const POOL_LOAN_MANAGER_ROLE = await pool.LOAN_MANAGER_ROLE();
    const LM_EXECUTOR_ROLE = await loanManager.EXECUTOR_ROLE();
    const LM_KEEPER_ROLE = await loanManager.KEEPER_ROLE();

    if (!(await vault.hasRole(LOAN_MANAGER_ROLE, loanManagerAddress))) {
      await (await vault.grantRole(LOAN_MANAGER_ROLE, loanManagerAddress)).wait();
      console.log(' • vault.LOAN_MANAGER_ROLE → LoanManager');
    }
    if (!(await vault.hasRole(EXECUTOR_ROLE, executorAddress))) {
      await (await vault.grantRole(EXECUTOR_ROLE, executorAddress)).wait();
      console.log(' • vault.EXECUTOR_ROLE → LiquidationExecutor');
    }
    if (!(await vault.hasRole(LIQUIDITY_ROLE, poolAddress))) {
      await (await vault.grantRole(LIQUIDITY_ROLE, poolAddress)).wait();
      console.log(' • vault.LIQUIDITY_ROLE → LendingPool');
    }
    if (!(await pool.hasRole(POOL_LOAN_MANAGER_ROLE, loanManagerAddress))) {
      await (await pool.grantRole(POOL_LOAN_MANAGER_ROLE, loanManagerAddress)).wait();
      console.log(' • pool.LOAN_MANAGER_ROLE → LoanManager');
    }
    if (!(await loanManager.hasRole(LM_EXECUTOR_ROLE, executorAddress))) {
      await (await loanManager.grantRole(LM_EXECUTOR_ROLE, executorAddress)).wait();
      console.log(' • loanManager.EXECUTOR_ROLE → LiquidationExecutor');
    }
    if (!(await loanManager.hasRole(LM_KEEPER_ROLE, keeperAddress))) {
      await (await loanManager.grantRole(LM_KEEPER_ROLE, keeperAddress)).wait();
      console.log(' • loanManager.KEEPER_ROLE → keeper relayer');
    }

    const policySigner = process.env.POLICY_SIGNER_ADDRESS || deployer.address;
    if ((await registry.policySigner()) !== policySigner) {
      await (await registry.setPolicySigner(policySigner)).wait();
      console.log(` • policySigner = ${policySigner}`);
    }
    d.policySigner = policySigner;
    d.rolesWired = true;
    saveDeployment(file, d);
  } else {
    console.log('\nRoles already wired — skipping.');
  }

  // ── Seed pool with treasury deposit (testnet only, once) ───────────
  if (isTestnet && !d.seeded) {
    try {
      const seed = 5_000n * 1_000_000n;
      const pusd = await ethers.getContractAt('MockPUSD', settlementAddress);
      const pool = await ethers.getContractAt('RelayLendingPool', poolAddress);
      const bal = await pusd.balanceOf(deployer.address);
      if (bal < seed) {
        await (await pusd.mint(deployer.address, seed - bal)).wait();
      }
      await (await pusd.approve(poolAddress, seed)).wait();
      await (await pool.deposit(seed)).wait();
      console.log(`Pool seeded with ${seed / 1_000_000n} tpUSD by deployer.`);
      d.seeded = true;
      saveDeployment(file, d);
    } catch (e) {
      console.warn(
        'Seed step skipped (likely insufficient gas):',
        (e as Error).message.split('\n')[0],
      );
    }
  }

  d.policyVersion = Number(
    await (await ethers.getContractAt('RelayPolicyRegistry', registryAddress)).policyVersion(),
  );
  d.deployedAt = new Date().toISOString();
  saveDeployment(file, d);
  console.log(`\nDeployment artifact: ${file}`);

  // Update root .env (best-effort) so the Go backend & frontend pick up addresses.
  try {
    const envPath = path.resolve(__dirname, '../../../.env');
    if (fs.existsSync(envPath)) {
      let env = fs.readFileSync(envPath, 'utf8');
      const replacements: Record<string, string> = {
        CTF_CONTRACT_ADDRESS: ctfAddress,
        SETTLEMENT_ASSET_ADDRESS: settlementAddress,
        VAULT_CONTRACT_ADDRESS: vaultAddress,
        POLICY_REGISTRY_ADDRESS: registryAddress,
        LOAN_MANAGER_ADDRESS: loanManagerAddress,
        LIQUIDATION_EXECUTOR_ADDRESS: executorAddress,
        LENDING_POOL_ADDRESS: poolAddress,
      };
      if (usdcAddress) {
        // Used by the backend faucet + Kalshi security-deposit flow on testnet.
        replacements.KALSHI_DEPOSIT_TOKEN_ADDRESS = usdcAddress;
        replacements.MOCK_USDC_ADDRESS = usdcAddress;
      }
      for (const [k, v] of Object.entries(replacements)) {
        const re = new RegExp(`^${k}=.*$`, 'm');
        env = re.test(env) ? env.replace(re, `${k}=${v}`) : env + `\n${k}=${v}`;
      }
      const ctfPublic = `NEXT_PUBLIC_CTF_CONTRACT_ADDRESS=${ctfAddress}`;
      env = /^NEXT_PUBLIC_CTF_CONTRACT_ADDRESS=/m.test(env)
        ? env.replace(/^NEXT_PUBLIC_CTF_CONTRACT_ADDRESS=.*$/m, ctfPublic)
        : env + `\n${ctfPublic}`;
      fs.writeFileSync(envPath, env);
      console.log('Patched root .env with deployed addresses.');
    }
  } catch (e) {
    console.warn('Could not patch .env:', (e as Error).message);
  }

  console.log('\n✓ Deployment complete.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
