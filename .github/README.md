# GitHub Automation

This folder contains CI/CD workflows:

- `workflows/ci.yml` — lint, typecheck, tests, and Docker build smoke.
- `workflows/cd.yml` — image publish to GHCR and optional DigitalOcean deploy.

Configure deployment secrets before using CD:

- `DO_SSH_HOST`
- `DO_SSH_USER`
- `DO_SSH_PRIVATE_KEY`
