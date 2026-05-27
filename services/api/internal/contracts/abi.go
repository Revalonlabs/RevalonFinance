// Package contracts holds the minimal hand-written ABI definitions the Go
// backend needs to read on-chain state and decode events.
//
// We intentionally avoid abigen for this MVP — the surface area is small (5
// contracts, ~15 events) and hand-written ABIs keep the dependency graph
// minimal. When the surface grows, switch to `abigen --abi` against the
// artifacts in apps/contracts/abis.
package contracts

import (
	"strings"

	"github.com/ethereum/go-ethereum/accounts/abi"
)

// ABIs grouped by contract.
var (
	ConditionalTokensABI   abi.ABI
	LoanManagerABI         abi.ABI
	LendingPoolABI         abi.ABI
	VaultABI               abi.ABI
	PolicyRegistryABI      abi.ABI
	LiquidationExecutorABI abi.ABI
	ERC20ABI               abi.ABI

	// MintableERC20ABI exposes the owner-only `mint(address,uint256)` used by
	// the in-house faucet for MockPUSD and MockUSDC.
	MintableERC20ABI abi.ABI

	// MintableCTFABI exposes `mintTestPositions(bytes32,uint256,uint256)` from
	// MockCTF — only callable on the testnet faucet path.
	MintableCTFABI abi.ABI
)

func mustABI(s string) abi.ABI {
	a, err := abi.JSON(strings.NewReader(s))
	if err != nil {
		panic(err)
	}
	return a
}

func init() {
	ConditionalTokensABI = mustABI(conditionalTokensABIJSON)
	LoanManagerABI = mustABI(loanManagerABIJSON)
	LendingPoolABI = mustABI(lendingPoolABIJSON)
	VaultABI = mustABI(vaultABIJSON)
	PolicyRegistryABI = mustABI(policyRegistryABIJSON)
	LiquidationExecutorABI = mustABI(liquidationExecutorABIJSON)
	ERC20ABI = mustABI(erc20ABIJSON)
	MintableERC20ABI = mustABI(mintableERC20ABIJSON)
	MintableCTFABI = mustABI(mintableCTFABIJSON)
}

// Faucet ABIs — testnet-only owner-mint primitives for MockPUSD / MockUSDC / MockCTF.
const mintableERC20ABIJSON = `[
  {"type":"function","name":"mint","stateMutability":"nonpayable",
    "inputs":[{"name":"to","type":"address"},{"name":"amount","type":"uint256"}],
    "outputs":[]},
  {"type":"function","name":"balanceOf","stateMutability":"view",
    "inputs":[{"name":"a","type":"address"}],
    "outputs":[{"type":"uint256"}]}
]`

const mintableCTFABIJSON = `[
  {"type":"function","name":"mintTestPositions","stateMutability":"nonpayable",
    "inputs":[
      {"name":"conditionId","type":"bytes32"},
      {"name":"yesQty","type":"uint256"},
      {"name":"noQty","type":"uint256"}
    ],"outputs":[]}
]`

const erc20ABIJSON = `[
  {"type":"function","name":"balanceOf","stateMutability":"view","inputs":[{"name":"a","type":"address"}],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"decimals","stateMutability":"view","inputs":[],"outputs":[{"type":"uint8"}]},
  {"type":"function","name":"symbol","stateMutability":"view","inputs":[],"outputs":[{"type":"string"}]},
  {"type":"function","name":"allowance","stateMutability":"view","inputs":[{"name":"o","type":"address"},{"name":"s","type":"address"}],"outputs":[{"type":"uint256"}]}
]`

const conditionalTokensABIJSON = `[
  {"type":"function","name":"balanceOf","stateMutability":"view",
    "inputs":[{"name":"owner","type":"address"},{"name":"id","type":"uint256"}],
    "outputs":[{"type":"uint256"}]},
  {"type":"function","name":"balanceOfBatch","stateMutability":"view",
    "inputs":[{"name":"owners","type":"address[]"},{"name":"ids","type":"uint256[]"}],
    "outputs":[{"type":"uint256[]"}]},
  {"type":"function","name":"conditionResolved","stateMutability":"view",
    "inputs":[{"name":"conditionId","type":"bytes32"}],
    "outputs":[{"type":"bool"}]},
  {"type":"function","name":"payoutDenominator","stateMutability":"view",
    "inputs":[{"name":"conditionId","type":"bytes32"}],
    "outputs":[{"type":"uint256"}]},
  {"type":"function","name":"payoutNumerators","stateMutability":"view",
    "inputs":[{"name":"conditionId","type":"bytes32"},{"name":"index","type":"uint256"}],
    "outputs":[{"type":"uint256"}]},
  {"type":"function","name":"tid","stateMutability":"pure",
    "inputs":[{"name":"conditionId","type":"bytes32"},{"name":"index","type":"uint256"}],
    "outputs":[{"type":"uint256"}]},
  {"type":"event","name":"PayoutsReported","anonymous":false,
    "inputs":[{"name":"conditionId","type":"bytes32","indexed":true},
              {"name":"noPayout","type":"uint256","indexed":false},
              {"name":"yesPayout","type":"uint256","indexed":false}]}
]`

const loanManagerABIJSON = `[
  {"type":"function","name":"getLoan","stateMutability":"view",
    "inputs":[{"name":"loanId","type":"bytes32"}],
    "outputs":[{"components":[
        {"name":"borrower","type":"address"},
        {"name":"principal","type":"uint128"},
        {"name":"fee","type":"uint128"},
        {"name":"debtAtMaturity","type":"uint128"},
        {"name":"outstandingDebt","type":"uint128"},
        {"name":"openedAt","type":"uint64"},
        {"name":"maturityTs","type":"uint64"},
        {"name":"state","type":"uint8"},
        {"name":"collateralHash","type":"bytes32"},
        {"name":"policyVersion","type":"uint64"},
        {"name":"settlementAsset","type":"address"},
        {"name":"gracePeriodEndsAt","type":"uint48"},
        {"name":"badDebt","type":"bool"}
      ],"type":"tuple"}]},
  {"type":"function","name":"outstandingByBorrower","stateMutability":"view",
    "inputs":[{"name":"a","type":"address"}],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"globalOutstanding","stateMutability":"view",
    "inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"gracePeriod","stateMutability":"view",
    "inputs":[],"outputs":[{"type":"uint48"}]},
  {"type":"function","name":"treasury","stateMutability":"view",
    "inputs":[],"outputs":[{"type":"address"}]},
  {"type":"function","name":"markOverdue","stateMutability":"nonpayable",
    "inputs":[{"name":"loanId","type":"bytes32"}],"outputs":[]},
  {"type":"function","name":"triggerLiquidation","stateMutability":"nonpayable",
    "inputs":[{"name":"loanId","type":"bytes32"}],"outputs":[]},
  {"type":"function","name":"repayFullAndClose","stateMutability":"nonpayable",
    "inputs":[{"name":"loanId","type":"bytes32"}],"outputs":[]},
  {"type":"function","name":"closeLiquidated","stateMutability":"nonpayable",
    "inputs":[
      {"name":"loanId","type":"bytes32"},
      {"name":"recoveredUsdc","type":"uint256"},
      {"name":"opsFeeAtomic","type":"uint256"}
    ],
    "outputs":[
      {"name":"surplusToBorrower","type":"uint256"},
      {"name":"lenderHaircut","type":"uint256"},
      {"name":"isBadDebt","type":"bool"}
    ]},
  {"type":"function","name":"setGracePeriod","stateMutability":"nonpayable",
    "inputs":[{"name":"newValue","type":"uint48"}],"outputs":[]},
  {"type":"event","name":"LoanOpened","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"borrower","type":"address","indexed":true},
      {"name":"quoteHash","type":"bytes32","indexed":true},
      {"name":"principal","type":"uint256","indexed":false},
      {"name":"fee","type":"uint256","indexed":false},
      {"name":"debtAtMaturity","type":"uint256","indexed":false},
      {"name":"maturityTs","type":"uint64","indexed":false},
      {"name":"policyVersion","type":"uint64","indexed":false}
    ]},
  {"type":"event","name":"LoanRepaid","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"borrower","type":"address","indexed":true},
      {"name":"totalRepaid","type":"uint256","indexed":false},
      {"name":"fee","type":"uint256","indexed":false}
    ]},
  {"type":"event","name":"LoanOverdue","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"maturedAt","type":"uint64","indexed":false},
      {"name":"gracePeriodEndsAt","type":"uint48","indexed":false}
    ]},
  {"type":"event","name":"LiquidationTriggered","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"triggeredAt","type":"uint256","indexed":false}
    ]},
  {"type":"event","name":"LoanClosedByLiquidation","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"recoveredUsdc","type":"uint256","indexed":false},
      {"name":"opsFeeAtomic","type":"uint256","indexed":false},
      {"name":"surplusToBorrower","type":"uint256","indexed":false},
      {"name":"lenderHaircut","type":"uint256","indexed":false},
      {"name":"badDebt","type":"bool","indexed":false}
    ]},
  {"type":"event","name":"GracePeriodUpdated","anonymous":false,
    "inputs":[
      {"name":"oldValue","type":"uint48","indexed":false},
      {"name":"newValue","type":"uint48","indexed":false}
    ]},
  {"type":"event","name":"TreasuryUpdated","anonymous":false,
    "inputs":[
      {"name":"previousTreasury","type":"address","indexed":true},
      {"name":"newTreasury","type":"address","indexed":true}
    ]}
]`

const lendingPoolABIJSON = `[
  {"type":"function","name":"totalLenderAssets","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"deployedCapital","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"reserveFundBalance","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"totalSupply","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"balanceOf","stateMutability":"view","inputs":[{"name":"a","type":"address"}],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"exchangeRate","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"utilisationBps","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"totalDepositsCumulative","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"event","name":"Deposited","anonymous":false,"inputs":[
    {"name":"lender","type":"address","indexed":true},
    {"name":"usdcIn","type":"uint256","indexed":false},
    {"name":"rlUsdcOut","type":"uint256","indexed":false},
    {"name":"exchangeRate","type":"uint256","indexed":false}
  ]},
  {"type":"event","name":"Withdrawn","anonymous":false,"inputs":[
    {"name":"lender","type":"address","indexed":true},
    {"name":"rlUsdcIn","type":"uint256","indexed":false},
    {"name":"usdcOut","type":"uint256","indexed":false},
    {"name":"exchangeRate","type":"uint256","indexed":false}
  ]},
  {"type":"event","name":"YieldAccrued","anonymous":false,"inputs":[
    {"name":"feeIn","type":"uint256","indexed":false},
    {"name":"toLenders","type":"uint256","indexed":false},
    {"name":"toTreasury","type":"uint256","indexed":false},
    {"name":"toReserve","type":"uint256","indexed":false}
  ]},
  {"type":"event","name":"BadDebtAbsorbed","anonymous":false,"inputs":[
    {"name":"shortfall","type":"uint256","indexed":false},
    {"name":"fromReserveFund","type":"uint256","indexed":false},
    {"name":"lenderHaircut","type":"uint256","indexed":false}
  ]}
]`

const vaultABIJSON = `[
  {"type":"function","name":"liquidityReserve","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"vaultUsdcBalance","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"event","name":"MergeExecuted","anonymous":false,"inputs":[
    {"name":"loanId","type":"bytes32","indexed":true},
    {"name":"conditionId","type":"bytes32","indexed":true},
    {"name":"amount","type":"uint256","indexed":false},
    {"name":"recoveredUsdc","type":"uint256","indexed":false}
  ]},
  {"type":"event","name":"RedeemExecuted","anonymous":false,"inputs":[
    {"name":"loanId","type":"bytes32","indexed":true},
    {"name":"conditionId","type":"bytes32","indexed":true},
    {"name":"winningTokenId","type":"uint256","indexed":false},
    {"name":"indexSet","type":"uint256","indexed":false},
    {"name":"amount","type":"uint256","indexed":false},
    {"name":"recoveredUsdc","type":"uint256","indexed":false}
  ]}
]`

const policyRegistryABIJSON = `[
  {"type":"function","name":"systemMode","stateMutability":"view","inputs":[],"outputs":[{"type":"uint8"}]},
  {"type":"function","name":"policySigner","stateMutability":"view","inputs":[],"outputs":[{"type":"address"}]},
  {"type":"function","name":"policyVersion","stateMutability":"view","inputs":[],"outputs":[{"type":"uint64"}]},
  {"type":"function","name":"ltvFloorBps","stateMutability":"view","inputs":[],"outputs":[{"type":"uint16"}]},
  {"type":"function","name":"ltvRiskBps","stateMutability":"view","inputs":[],"outputs":[{"type":"uint16"}]},
  {"type":"function","name":"ltvKalshiFloorBps","stateMutability":"view","inputs":[],"outputs":[{"type":"uint16"}]},
  {"type":"function","name":"ltvKalshiRiskBps","stateMutability":"view","inputs":[],"outputs":[{"type":"uint16"}]},
  {"type":"function","name":"perBorrowerCap","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"globalCap","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"minLoanPrincipal","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"quoteValiditySeconds","stateMutability":"view","inputs":[],"outputs":[{"type":"uint64"}]},
  {"type":"function","name":"minLoanTermSeconds","stateMutability":"view","inputs":[],"outputs":[{"type":"uint64"}]},
  {"type":"function","name":"maxLoanTermSeconds","stateMutability":"view","inputs":[],"outputs":[{"type":"uint64"}]},
  {"type":"function","name":"kalshiSecurityDepositBps","stateMutability":"view","inputs":[],"outputs":[{"type":"uint256"}]},
  {"type":"function","name":"kalshiFeePremiumBps","stateMutability":"view","inputs":[],"outputs":[{"type":"uint16"}]},
  {"type":"function","name":"allowlistRequired","stateMutability":"view","inputs":[],"outputs":[{"type":"bool"}]},
  {"type":"function","name":"betaAllowlist","stateMutability":"view","inputs":[{"name":"borrower","type":"address"}],"outputs":[{"type":"bool"}]},
  {"type":"function","name":"isBorrowerAllowlisted","stateMutability":"view","inputs":[{"name":"borrower","type":"address"}],"outputs":[{"type":"bool"}]},
  {"type":"function","name":"addToAllowlist","stateMutability":"nonpayable","inputs":[{"name":"borrower","type":"address"}],"outputs":[]},
  {"type":"function","name":"removeFromAllowlist","stateMutability":"nonpayable","inputs":[{"name":"borrower","type":"address"}],"outputs":[]}
]`

const liquidationExecutorABIJSON = `[
  {"type":"function","name":"openPlan","stateMutability":"nonpayable",
    "inputs":[
      {"name":"loanId","type":"bytes32"},
      {"name":"borrower","type":"address"},
      {"name":"outstandingDebt","type":"uint256"},
      {"name":"opsFlatFeeAtomic","type":"uint256"},
      {"name":"opsResidualPctBps","type":"uint256"}
    ],
    "outputs":[]},
  {"type":"function","name":"executeMerge","stateMutability":"nonpayable",
    "inputs":[
      {"name":"loanId","type":"bytes32"},
      {"name":"conditionId","type":"bytes32"},
      {"name":"yesTokenId","type":"uint256"},
      {"name":"noTokenId","type":"uint256"},
      {"name":"amount","type":"uint256"}
    ],
    "outputs":[]},
  {"type":"function","name":"executeRedeem","stateMutability":"nonpayable",
    "inputs":[
      {"name":"loanId","type":"bytes32"},
      {"name":"conditionId","type":"bytes32"},
      {"name":"winningTokenId","type":"uint256"},
      {"name":"indexSet","type":"uint256"},
      {"name":"amount","type":"uint256"}
    ],
    "outputs":[]},
  {"type":"function","name":"recordResidualSale","stateMutability":"nonpayable",
    "inputs":[
      {"name":"loanId","type":"bytes32"},
      {"name":"conditionId","type":"bytes32"},
      {"name":"tokenId","type":"uint256"},
      {"name":"amount","type":"uint256"},
      {"name":"usdcReceived","type":"uint256"}
    ],
    "outputs":[]},
  {"type":"function","name":"finalize","stateMutability":"nonpayable",
    "inputs":[{"name":"loanId","type":"bytes32"}],
    "outputs":[
      {"name":"surplus","type":"uint256"},
      {"name":"haircut","type":"uint256"},
      {"name":"badDebt","type":"bool"}
    ]},
  {"type":"function","name":"isMarketResolved","stateMutability":"view",
    "inputs":[{"name":"conditionId","type":"bytes32"}],
    "outputs":[{"type":"bool"}]},
  {"type":"function","name":"getPlan","stateMutability":"view",
    "inputs":[{"name":"loanId","type":"bytes32"}],
    "outputs":[{"components":[
      {"name":"borrower","type":"address"},
      {"name":"outstandingDebt","type":"uint256"},
      {"name":"opsFlatFeeAtomic","type":"uint256"},
      {"name":"opsResidualPctBps","type":"uint256"},
      {"name":"recoveredFloor","type":"uint256"},
      {"name":"residualUsdc","type":"uint256"},
      {"name":"opsFeeCharged","type":"uint256"},
      {"name":"state","type":"uint8"},
      {"name":"createdAt","type":"uint64"},
      {"name":"finalisedAt","type":"uint64"}
    ],"type":"tuple"}]},
  {"type":"event","name":"PlanOpened","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"borrower","type":"address","indexed":true},
      {"name":"outstandingDebt","type":"uint256","indexed":false},
      {"name":"opsFlatFeeAtomic","type":"uint256","indexed":false},
      {"name":"opsResidualPctBps","type":"uint256","indexed":false},
      {"name":"createdAt","type":"uint256","indexed":false}
    ]},
  {"type":"event","name":"StepExecuted","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"stepIdx","type":"uint256","indexed":true},
      {"name":"stepType","type":"uint8","indexed":false},
      {"name":"conditionId","type":"bytes32","indexed":false},
      {"name":"amount","type":"uint256","indexed":false},
      {"name":"actualRecovery","type":"uint256","indexed":false},
      {"name":"state","type":"uint8","indexed":false}
    ]},
  {"type":"event","name":"PlanFinalized","anonymous":false,
    "inputs":[
      {"name":"loanId","type":"bytes32","indexed":true},
      {"name":"totalRecovered","type":"uint256","indexed":false},
      {"name":"opsFeeCharged","type":"uint256","indexed":false},
      {"name":"surplusToBorrower","type":"uint256","indexed":false},
      {"name":"lenderHaircut","type":"uint256","indexed":false},
      {"name":"badDebt","type":"bool","indexed":false}
    ]}
]`
