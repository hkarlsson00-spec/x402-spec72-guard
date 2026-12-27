# Security Policy

`x402-spec72-guard` is a standalone TypeScript example that screens the payment an
[x402](https://github.com/x402-foundation/x402) client is about to sign, using the client hook
`onBeforePaymentCreation` and [Spec72 Pay Guard](https://spec72.dev/pay-guard/).
Screening results are automated and advisory.

The full Spec72 policy is the Spec72 Vulnerability Disclosure Policy:
https://spec72.dev/security/vdp/

Security overview: https://spec72.dev/security/

## Supported versions

| Version | Supported |
|---|---|
| `main` (latest commit) | yes |
| older commits | no; please reproduce on `main` first |

## How to report a vulnerability

Please do **not** open a public issue, pull request or discussion for a suspected vulnerability.

Report privately by **email to contact@spec72.dev**.

Please include the affected file or commit, steps to reproduce, the impact, and a proof of concept
if you have one. Do not include real private keys, API keys or third-party personal data.
Reports in English or Spanish are welcome.

We handle reports asynchronously by email. We do not require live calls or meetings.

## What to expect (realistic targets for a small team)

| Step | Target |
|---|---|
| Acknowledge receipt | within 3 business days |
| Initial triage and severity | within 10 business days |
| Fix or mitigation, Critical | target 30 days |
| Fix or mitigation, High | target 60 days |
| Medium / Low | best effort, next change to `main` |
| Status updates | at least every 14 days until resolved |

We will tell you when the issue is fixed and, with your consent, credit you in the fix notes.

## Scope

In scope:

- The hook implementation in `src/spec72-preflight.ts` and the example client in `src/index.ts`.
- Handling of `SPEC72_API_KEY` (sent as `X-Spec72-Key`) and of `EVM_PRIVATE_KEY` by this example.
- Fail-closed behavior: a failed, timed-out or unrecognized check must abort payment creation
  unless `SPEC72_FAIL_OPEN=true` is set explicitly.
- Workflow files under `.github/workflows/`.

Out of scope: the x402 libraries themselves (report those to the x402 project), third-party
services (GitHub, npm, Cloudflare and others), denial of service or volumetric testing, social
engineering, disagreements with an advisory verdict without a demonstrable logic flaw, and findings
from automated scanners without a working proof of impact.

## Rules of engagement

- Only test against accounts, wallets or keys you own. Never use real funds for a proof of concept.
- Stop and report as soon as you can demonstrate impact; do not pivot, persist or exfiltrate data.
- Do not publicly disclose before we have fixed the issue or 90 days have passed since
  acknowledgment, whichever comes first (we may agree on an extension together).

## Safe Harbor

If you make a good-faith effort to follow this policy, we consider your research authorized; we
will not pursue or support legal action against you, and if a third party brings action against
you for activities that complied with this policy, we will make it known that you acted within
this policy. This is not authorization to test third-party systems. If in doubt, ask us first at
contact@spec72.dev.

## Rewards

This is a vulnerability disclosure policy; we do not currently offer guaranteed monetary rewards.
We may, at our discretion, offer public credit for valid reports.
