# Contributing to x402-spec72-guard

Thanks for your interest. This repository is maintained by Spec72.

## How to propose a change

1. Open an issue first for anything larger than a small fix, so the change can be discussed.
2. Fork the repository (or create a branch if you have write access) and make your change.
3. Open a pull request against `main`. Pull requests are the only way changes are merged.
4. A maintainer reviews the pull request. Changes are merged only after review and after the
   CI checks pass.

## Requirements for acceptable contributions

- Node.js 20 or newer and npm.
- Install with `npm ci`.
- Before opening a pull request, run and make sure all of these pass:

  ```bash
  npm run typecheck
  npm run lint:check
  npm run format:check
  npm test
  ```

- Keep the code formatted with the repository Prettier config and passing the ESLint config.
- Add or update automated tests for any new or changed behavior. Bug fixes should include a test
  that fails before the fix.
- Never commit private keys, API keys, `.env` files or real wallet material. Use `.env.example`.
- Keep documentation honest: screening results are advisory.

## Reporting bugs

Open a GitHub issue with the steps to reproduce, expected and actual behavior, Node.js version
and operating system. For security issues, do **not** open a public issue; follow
[SECURITY.md](./SECURITY.md) and email contact@spec72.dev.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](./LICENSE).
