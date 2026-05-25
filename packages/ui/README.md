# `@revalon/ui`

Shared React UI building blocks for the Revalon frontend. Tailwind-styled,
type-only deps on `@revalon/types`.

Use this package for stable, reusable presentation components instead of
duplicating UI logic inside pages. Keep visual style aligned with Revalon's
lavender dark theme.

## Components

| Component               | Purpose                                                                       |
| ----------------------- | ----------------------------------------------------------------------------- |
| `Button`                | Primary / secondary / ghost / destructive variants, loading state, icon slots |
| `Card`                  | Surface container with the standard `revalon-card` background + border        |
| `Badge` (`StatusBadge`) | Color-coded badge for loan state and pool zone                                |
| `MoneyDisplay`          | Renders an `AtomicAmount` with the right precision; never accepts JS `number` |
| `AmountInput`           | Numeric input that emits `AtomicAmount` strings (handles 6-decimal pUSD/USDC) |
| `AddressDisplay`        | Truncates + copies wallet addresses, supports ENS-style names                 |
| `HealthBar`             | Loan health-factor bar with green / amber / red bands                         |

## Conventions

- All money props are `AtomicAmount` (string), formatted via
  `formatUSDC()` from `@revalon/types`.
- No fetching — these components stay presentational. Hooks live in
  `apps/web/src/hooks/*`.
- No raw `<button>` — always extend the `Button` component for new CTAs.
