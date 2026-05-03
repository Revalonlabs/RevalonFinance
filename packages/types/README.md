# `@revalon/types`

Canonical shared types for frontend and SDK.

## Rules

- Money values are atomic strings (`AtomicAmount`), never JS `number`.
- Loan/Quote interfaces should mirror backend JSON.
- Keep this package dependency-light and purely type-focused.
