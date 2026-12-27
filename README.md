# x402 Spec72 Guard

[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18898/badge)](https://www.bestpractices.dev/projects/18898)

**Spec72 — Pay-per-call Security-as-a-Service for AI Agents.**

A standalone TypeScript example that screens the payment an [x402](https://github.com/x402-foundation/x402) client is about to sign, using the client hook `onBeforePaymentCreation` and [Spec72 Pay Guard](https://spec72.dev/pay-guard/). If the check does not allow the payment, the hook returns `{ abort: true, reason }` and no payment payload is created.

Spec72 checks every call, transaction and prompt an agent makes, priced per call (x402) or with prepaid credit. Product overview: [spec72.dev/security](https://spec72.dev/security/).

## How It Works

1. The server responds with `402 Payment Required`.
2. `x402Client` selects one entry from `accepts` and runs `onBeforePaymentCreation` with `{ paymentRequired, selectedRequirements }`.
3. The hook sends the selected `payTo`, network, asset and amount to `POST /api/a2a/pay-guard` (payment mode).
4. The payment is signed only when the response is `decision: "allow"`. `block` and `needs-confirmation` abort with `Payment creation aborted: <reason>`.
5. Optionally, Address Risk checks an EVM `payTo` (`recommended_action` must be `allow`), and Pay Guard endpoint mode checks a public `https` resource URL.

```typescript
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import { createSpec72PreFlightHook } from "./src/spec72-preflight";

const client = new x402Client()
  .register("eip155:*", new ExactEvmScheme(privateKeyToAccount(process.env.EVM_PRIVATE_KEY as `0x${string}`)))
  .onBeforePaymentCreation(createSpec72PreFlightHook());

const fetchWithPayment = wrapFetchWithPayment(fetch, client);
```

## Paying for the Checks

Each check is a paid call. Use one of:

- **Prepaid credit**: set `SPEC72_API_KEY`. The hook sends it as the `X-Spec72-Key` header. `X-API-Key` is not recognized by the service.
- **x402 pay-per-call**: Pay Guard and Address Risk answer unpaid requests with an HTTP 402 challenge (x402 v2) and are paid per call in USDC on Base and the other networks listed in that challenge.

This example uses prepaid credit. The hook calls Spec72 with plain `fetch`, not a payment-wrapped client, so a check never creates a payment and cannot recurse. Without a valid key the check returns HTTP 402, which counts as a failed check. Payments whose resource URL is on the Spec72 origin are not checked, so paying Spec72 does not require another paid check.

## Failure Behavior

By default the hook is fail-closed: network errors, timeouts, HTTP 402, other non-200 responses, and unrecognized response bodies abort the payment. Set `SPEC72_FAIL_OPEN=true` to continue when a check cannot be completed. An explicit `block`, `needs-confirmation` or Address Risk `warn`/`block` always aborts.

Unsupported networks, and assets that are not default assets of `@x402/evm` or `@x402/svm`, are treated as failed checks because the amount cannot be expressed for Pay Guard.

Results are advisory.

## Prerequisites

- Node.js v20+
- npm
- A running x402 resource server
- An EVM private key for making payments (keep it in `.env`, never commit it)
- A Spec72 prepaid-credit API key

## Setup

```bash
npm install
cp .env.example .env
```

Required environment variables:

- `EVM_PRIVATE_KEY` - Ethereum private key for EVM payments
- `SPEC72_API_KEY` - Spec72 prepaid-credit key, sent as `X-Spec72-Key`

Optional environment variables:

- `RESOURCE_SERVER_URL` - x402 resource server origin (default `http://localhost:4021`)
- `ENDPOINT_PATH` - Resource path (default `/weather`)
- `SPEC72_BASE_URL` - Spec72 API origin (default `https://spec72.dev`)
- `SPEC72_FAIL_OPEN` - `true` allows payment when a check cannot be completed (default `false`)
- `SPEC72_ADDRESS_RISK` - `true` also runs Address Risk on EVM `payTo` (default `false`)
- `SPEC72_CHECK_ENDPOINT` - `true` also runs Pay Guard endpoint mode on public https resource URLs (default `false`)
- `SPEC72_TIMEOUT_MS` - Per-request timeout (default `5000`)
- `SPEC72_AGENT_ID` - `agent_id` sent to Pay Guard (default `x402-client`)

Run the client:

```bash
npm start
```

## Tests

```bash
npm run typecheck
npm test
```

Tests use the real `x402Client` with a scheme stub that counts payload creation, plus a local mock of the Spec72 endpoints. They cover an allowed payment, a blocked payee, `needs-confirmation`, Address Risk and endpoint-mode rejections, HTTP 402, timeout, network error, fail-open, and the skip for resources on the Spec72 origin. One read-only test sends an unpaid `POST` to `https://spec72.dev/api/a2a/pay-guard` and checks the HTTP 402 challenge; it does not pay.

## MCP

The same Spec72 checks are available to MCP clients through [`@spec72/mcp`](https://www.npmjs.com/package/@spec72/mcp):

```bash
npx -y @spec72/mcp
```

## Links

- Pay Guard: https://spec72.dev/pay-guard/
- Security: https://spec72.dev/security/
- Spec72: https://spec72.dev/

## License

[MIT](./LICENSE) © 2026 Spec72
