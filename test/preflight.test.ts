import { findDefaultAsset as findEvmDefaultAsset } from "@x402/evm";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { x402Client } from "@x402/core/client";
import type { PaymentRequired, SchemeNetworkClient } from "@x402/core/types";
import { createSpec72PreFlightHook, type Spec72PreFlightOptions } from "../src/spec72-preflight";

const PAY_TO = "0x000000000000000000000000000000000000dEaD";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

interface RecordedRequest {
  path: string;
  apiKey: string | undefined;
  body: Record<string, unknown>;
}

type Handler = (req: RecordedRequest, res: ServerResponse) => void;

let handler: Handler = (_req, res) => res.writeHead(500).end();
const requests: RecordedRequest[] = [];
let mockUrl = "";

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const chunks: Buffer[] = [];
  req.on("data", chunk => chunks.push(chunk));
  req.on("end", () => {
    const recorded: RecordedRequest = {
      path: req.url ?? "",
      apiKey: req.headers["x-spec72-key"] as string | undefined,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"),
    };
    requests.push(recorded);
    handler(recorded, res);
  });
});

/**
 * Writes a JSON response.
 *
 * @param res - Server response
 * @param status - HTTP status
 * @param body - JSON body
 */
function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

/**
 * Builds a v2 PaymentRequired response for a Base USDC payment.
 *
 * @param resourceUrl - Resource URL
 * @param payTo - Payment recipient
 * @returns PaymentRequired object
 */
function paymentRequired(
  resourceUrl = "https://api.example.com/weather",
  payTo = PAY_TO,
): PaymentRequired {
  return {
    x402Version: 2,
    resource: { url: resourceUrl },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: BASE_USDC,
        amount: "10000",
        payTo,
        maxTimeoutSeconds: 60,
        extra: { name: "USD Coin", version: "2" },
      },
    ],
  };
}

/**
 * Creates an x402Client with a scheme stub that counts payload creations (the signing step).
 *
 * @param options - Pre-flight hook options
 * @returns Client and a getter for the number of signing calls
 */
function clientWithHook(options: Spec72PreFlightOptions): {
  client: x402Client;
  signCalls: () => number;
} {
  let calls = 0;
  const scheme: SchemeNetworkClient = {
    scheme: "exact",
    findDefaultAsset: findEvmDefaultAsset,
    async createPaymentPayload(x402Version) {
      calls++;
      return { x402Version, payload: { stub: true } };
    },
  };
  const client = new x402Client()
    .register("eip155:*", scheme)
    .onBeforePaymentCreation(
      createSpec72PreFlightHook({ baseUrl: mockUrl, apiKey: "test-key", ...options }),
    );
  return { client, signCalls: () => calls };
}

before(async () => {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  mockUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
});

describe("Spec72 pre-flight hook", () => {
  it("allows payment creation when Pay Guard and Address Risk allow", async () => {
    requests.length = 0;
    handler = (req, res) =>
      req.path === "/api/a2a/pay-guard"
        ? json(res, 200, { decision: "allow", reasons: [{ code: "allowed", message: "ok" }] })
        : json(res, 200, { recommended_action: "allow", verdict: "pass", score: 100 });
    const { client, signCalls } = clientWithHook({ addressRisk: true });

    const payload = await client.createPaymentPayload(paymentRequired());

    assert.equal(payload.x402Version, 2);
    assert.equal(signCalls(), 1);
    assert.deepEqual(
      requests.map(r => r.path),
      ["/api/a2a/pay-guard", "/api/a2a/address-risk"],
    );
    assert.equal(requests[0].apiKey, "test-key");
    assert.deepEqual(requests[0].body, {
      agent_id: "x402-client",
      network: "base",
      payee: PAY_TO,
      amount: "0.01",
      currency: "USDC",
      token: BASE_USDC,
      policy: {},
    });
    assert.deepEqual(requests[1].body, { address: PAY_TO, chain_id: 8453 });
  });

  it("aborts before signing when Pay Guard blocks the payee", async () => {
    handler = (_req, res) =>
      json(res, 200, { decision: "block", reasons: [{ code: "ofac_match", message: "listed" }] });
    const { client, signCalls } = clientWithHook({});

    await assert.rejects(
      client.createPaymentPayload(paymentRequired()),
      /Payment creation aborted: Spec72 Pay Guard decision: block \(ofac_match\)/,
    );
    assert.equal(signCalls(), 0);
  });

  it("aborts before signing when Pay Guard asks for confirmation", async () => {
    handler = (_req, res) => json(res, 200, { decision: "needs-confirmation", reasons: [] });
    const { client, signCalls } = clientWithHook({});

    await assert.rejects(client.createPaymentPayload(paymentRequired()), /needs-confirmation/);
    assert.equal(signCalls(), 0);
  });

  it("aborts before signing when Address Risk does not allow the payee", async () => {
    handler = (req, res) =>
      req.path === "/api/a2a/pay-guard"
        ? json(res, 200, { decision: "allow", reasons: [] })
        : json(res, 200, { recommended_action: "block", verdict: "fail" });
    const { client, signCalls } = clientWithHook({ addressRisk: true });

    await assert.rejects(
      client.createPaymentPayload(paymentRequired()),
      /Spec72 Address Risk recommended_action: block/,
    );
    assert.equal(signCalls(), 0);
  });

  it("aborts before signing when endpoint mode flags the resource", async () => {
    requests.length = 0;
    handler = (req, res) =>
      "endpoint_url" in req.body
        ? json(res, 200, { decision: "block", reasons: [{ code: "payto_mismatch", message: "" }] })
        : json(res, 200, { decision: "allow", reasons: [] });
    const { client, signCalls } = clientWithHook({ checkEndpoint: true });

    await assert.rejects(
      client.createPaymentPayload(paymentRequired()),
      /endpoint decision: block \(payto_mismatch\)/,
    );
    assert.equal(signCalls(), 0);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].body.endpoint_url, "https://api.example.com/weather");
  });

  it("aborts on HTTP 402 from the check when fail-closed (default)", async () => {
    handler = (_req, res) =>
      json(res, 402, { x402Version: 2, error: "PAYMENT-SIGNATURE header is required" });
    const { client, signCalls } = clientWithHook({});

    await assert.rejects(client.createPaymentPayload(paymentRequired()), /HTTP 402/);
    assert.equal(signCalls(), 0);
  });

  it("aborts on timeout when fail-closed (default)", async () => {
    handler = (_req, res) => setTimeout(() => json(res, 200, { decision: "allow" }), 500);
    const { client, signCalls } = clientWithHook({ timeoutMs: 50 });

    await assert.rejects(
      client.createPaymentPayload(paymentRequired()),
      /request failed \(TimeoutError\)/,
    );
    assert.equal(signCalls(), 0);
  });

  it("aborts on network error when fail-closed (default)", async () => {
    const { client, signCalls } = clientWithHook({ baseUrl: "http://127.0.0.1:9" });

    await assert.rejects(
      client.createPaymentPayload(paymentRequired()),
      /Spec72 check unavailable/,
    );
    assert.equal(signCalls(), 0);
  });

  it("aborts on an unrecognized decision when fail-closed", async () => {
    handler = (_req, res) => json(res, 200, { verdict: "pass" });
    const { client, signCalls } = clientWithHook({});

    await assert.rejects(client.createPaymentPayload(paymentRequired()), /no recognized decision/);
    assert.equal(signCalls(), 0);
  });

  it("continues on check errors only when fail-open is enabled", async () => {
    handler = (_req, res) => json(res, 503, { error: "unavailable" });
    const { client, signCalls } = clientWithHook({ failOpen: true });

    await client.createPaymentPayload(paymentRequired());
    assert.equal(signCalls(), 1);
  });

  it("still aborts on an explicit block when fail-open is enabled", async () => {
    handler = (_req, res) => json(res, 200, { decision: "block", reasons: [] });
    const { client, signCalls } = clientWithHook({ failOpen: true });

    await assert.rejects(client.createPaymentPayload(paymentRequired()), /decision: block/);
    assert.equal(signCalls(), 0);
  });

  it("does not check payments whose resource is on the Spec72 origin", async () => {
    requests.length = 0;
    handler = (_req, res) => json(res, 500, {});
    const { client, signCalls } = clientWithHook({});

    await client.createPaymentPayload(paymentRequired(`${mockUrl}/api/a2a/address-risk`));
    assert.equal(signCalls(), 1);
    assert.equal(requests.length, 0);
  });
});

describe("live Spec72 challenge (read-only, unpaid)", () => {
  it("returns HTTP 402 with the x402 v2 challenge and input schema", async () => {
    const response = await fetch("https://spec72.dev/api/a2a/pay-guard", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(20000),
    });
    assert.equal(response.status, 402);
    assert.ok(response.headers.get("payment-required"));
    const body = (await response.json()) as {
      x402Version: number;
      accepts: { scheme: string; network: string; amount: string; payTo: string }[];
      extensions?: {
        bazaar?: { schema?: { properties?: { input?: { properties?: { body?: unknown } } } } };
      };
    };
    assert.equal(body.x402Version, 2);
    assert.ok(body.accepts.length > 0);
    for (const accept of body.accepts) {
      assert.equal(typeof accept.payTo, "string");
      assert.equal(typeof accept.amount, "string");
    }
    assert.ok(body.accepts.some(a => a.network === "eip155:8453" && a.amount === "5000"));
    const inputSchema = body.extensions?.bazaar?.schema?.properties?.input?.properties?.body as
      | { properties?: Record<string, unknown> }
      | undefined;
    assert.ok(inputSchema?.properties?.payee);
    assert.ok(inputSchema?.properties?.endpoint_url);
  });
});
