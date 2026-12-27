import type { BeforePaymentCreationHook } from "@x402/core/client";
import type { PaymentRequirements } from "@x402/core/types";
import { findDefaultAsset as findEvmDefaultAsset } from "@x402/evm";
import { findDefaultAsset as findSvmDefaultAsset } from "@x402/svm";

type AbortResult = { abort: true; reason: string };

/** Settings for {@link createSpec72PreFlightHook}. Unset fields fall back to environment variables. */
export interface Spec72PreFlightOptions {
  /** Spec72 API origin. Default: `SPEC72_BASE_URL` or `https://spec72.dev`. */
  baseUrl?: string;
  /** Prepaid-credit key sent as `X-Spec72-Key`. Default: `SPEC72_API_KEY`. Without a key every check gets HTTP 402. */
  apiKey?: string;
  /** Allow the payment when a check cannot be completed. Default: `SPEC72_FAIL_OPEN === "true"`, otherwise false. */
  failOpen?: boolean;
  /** Also run Address Risk on EVM `payTo`. Default: `SPEC72_ADDRESS_RISK === "true"`. */
  addressRisk?: boolean;
  /** Also run Pay Guard endpoint mode on the resource URL (public https URLs only). Default: `SPEC72_CHECK_ENDPOINT === "true"`. */
  checkEndpoint?: boolean;
  /** Per-request timeout in milliseconds. Default: `SPEC72_TIMEOUT_MS` or 5000. */
  timeoutMs?: number;
  /** `agent_id` sent to Pay Guard. Default: `SPEC72_AGENT_ID` or `x402-client`. */
  agentId?: string;
  /** fetch implementation used for Spec72 calls. Must not be wrapped with payment handling. */
  fetch?: typeof fetch;
}

/** Pay Guard network names keyed by CAIP-2 id. */
const PAY_GUARD_NETWORKS: Record<string, string> = {
  "eip155:8453": "base",
  "eip155:84532": "base-sepolia",
  "eip155:137": "polygon",
  "eip155:42161": "arbitrum",
  "eip155:10": "optimism",
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "solana",
  "xrpl:0": "xrpl",
};

/** Chains supported by Address Risk. */
const ADDRESS_RISK_CHAINS = new Set([8453, 56, 137, 4663]);

const PAY_GUARD_DECISIONS = new Set(["allow", "block", "needs-confirmation"]);
const RECOMMENDED_ACTIONS = new Set(["allow", "warn", "block"]);

type CheckOutcome = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

/**
 * Converts an atomic token amount to a decimal string.
 *
 * @param atomic - Amount in atomic units
 * @param decimals - Token decimals
 * @returns Decimal amount, e.g. "0.01"
 */
function atomicToDecimal(atomic: string, decimals: number): string {
  const digits = atomic.padStart(decimals + 1, "0");
  if (decimals === 0) return digits;
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  const whole = digits.slice(0, -decimals);
  return fraction ? `${whole}.${fraction}` : whole;
}

/**
 * Looks up decimals and symbol of a known default asset.
 *
 * @param requirements - Selected payment requirements
 * @returns Asset decimals and symbol, or undefined when the asset is unknown
 */
function lookupAsset(
  requirements: PaymentRequirements,
): { decimals: number; symbol: string } | undefined {
  const { asset, network } = requirements;
  return network.startsWith("eip155:")
    ? findEvmDefaultAsset(asset, network)
    : findSvmDefaultAsset(asset, network);
}

/**
 * Returns true for public https URLs that Pay Guard endpoint mode accepts (domain names, port 443).
 *
 * @param url - Resource URL from the PaymentRequired response
 * @returns Whether endpoint mode can probe the URL
 */
function isPublicHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      (parsed.port === "" || parsed.port === "443") &&
      parsed.hostname.includes(".") &&
      !/^[\d.]+$/.test(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Builds an `onBeforePaymentCreation` hook that asks Spec72 Pay Guard (and optionally Address Risk)
 * about the selected payment before the client signs it.
 *
 * The payment proceeds only when Pay Guard returns `decision: "allow"` and, when enabled,
 * Address Risk returns `recommended_action: "allow"`. `block`, `needs-confirmation`, `warn`
 * and malformed responses abort. Transport errors, timeouts, HTTP 402 (no valid key) and other
 * non-200 responses abort unless fail-open is enabled.
 *
 * Spec72 calls use plain `fetch`, never a payment-wrapped client, so a check never triggers a
 * payment. Payments whose resource is on the Spec72 origin are not checked, which avoids paying
 * for a check in order to pay for a check.
 *
 * @param options - Hook settings; unset fields are read from environment variables
 * @returns Hook for `x402Client.onBeforePaymentCreation`
 */
export function createSpec72PreFlightHook(
  options: Spec72PreFlightOptions = {},
): BeforePaymentCreationHook {
  const baseUrl = (options.baseUrl ?? process.env.SPEC72_BASE_URL ?? "https://spec72.dev").replace(
    /\/+$/,
    "",
  );
  const apiKey = options.apiKey ?? process.env.SPEC72_API_KEY;
  const failOpen = options.failOpen ?? process.env.SPEC72_FAIL_OPEN === "true";
  const addressRisk = options.addressRisk ?? process.env.SPEC72_ADDRESS_RISK === "true";
  const checkEndpoint = options.checkEndpoint ?? process.env.SPEC72_CHECK_ENDPOINT === "true";
  const timeoutMs = options.timeoutMs ?? Number(process.env.SPEC72_TIMEOUT_MS ?? 5000);
  const agentId = options.agentId ?? process.env.SPEC72_AGENT_ID ?? "x402-client";
  const fetchImpl = options.fetch ?? fetch;
  const spec72Origin = new URL(baseUrl).origin;

  const post = async (path: string, body: Record<string, unknown>): Promise<CheckOutcome> => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (apiKey) headers["X-Spec72-Key"] = apiKey;
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      return { ok: false, error: `${path} request failed (${name})` };
    }
    if (response.status === 402) {
      return { ok: false, error: `${path} returned HTTP 402 (a valid SPEC72_API_KEY is required)` };
    }
    if (response.status !== 200) {
      return { ok: false, error: `${path} returned HTTP ${response.status}` };
    }
    try {
      const json: unknown = await response.json();
      if (typeof json !== "object" || json === null || Array.isArray(json)) {
        return { ok: false, error: `${path} returned a non-object body` };
      }
      return { ok: true, body: json as Record<string, unknown> };
    } catch {
      return { ok: false, error: `${path} returned invalid JSON` };
    }
  };

  const onCheckError = (error: string): AbortResult | undefined =>
    failOpen ? undefined : { abort: true, reason: `Spec72 check unavailable: ${error}` };

  return async ({ paymentRequired, selectedRequirements }) => {
    const resourceUrl = paymentRequired.resource?.url;
    if (resourceUrl) {
      try {
        if (new URL(resourceUrl).origin === spec72Origin) return;
      } catch {
        // Non-URL resource identifiers are checked normally.
      }
    }

    const { network, asset, amount, payTo } = selectedRequirements;
    const payGuardNetwork = PAY_GUARD_NETWORKS[network];
    if (!payGuardNetwork) {
      return onCheckError(`network ${network} is not supported by Pay Guard`);
    }
    const assetInfo = lookupAsset(selectedRequirements);
    if (!assetInfo || !/^\d+$/.test(amount)) {
      return onCheckError(`cannot express amount ${amount} of asset ${asset} as a decimal`);
    }

    const guard = await post("/api/a2a/pay-guard", {
      agent_id: agentId,
      network: payGuardNetwork,
      payee: payTo,
      amount: atomicToDecimal(amount, assetInfo.decimals),
      currency: assetInfo.symbol,
      token: asset,
      policy: {},
    });
    if (!guard.ok) return onCheckError(guard.error);
    const decision = guard.body.decision;
    if (typeof decision !== "string" || !PAY_GUARD_DECISIONS.has(decision)) {
      return onCheckError("Pay Guard response has no recognized decision");
    }
    if (decision !== "allow") {
      return {
        abort: true,
        reason: `Spec72 Pay Guard decision: ${decision}${reasons(guard.body)}`,
      };
    }

    if (checkEndpoint && resourceUrl && isPublicHttpsUrl(resourceUrl)) {
      const endpoint = await post("/api/a2a/pay-guard", {
        endpoint_url: resourceUrl,
        expected_pay_to: payTo,
        expected_network: network,
      });
      if (!endpoint.ok) return onCheckError(endpoint.error);
      const endpointDecision = endpoint.body.decision;
      if (typeof endpointDecision !== "string" || !PAY_GUARD_DECISIONS.has(endpointDecision)) {
        return onCheckError("Pay Guard endpoint mode response has no recognized decision");
      }
      if (endpointDecision !== "allow") {
        return {
          abort: true,
          reason: `Spec72 Pay Guard endpoint decision: ${endpointDecision}${reasons(endpoint.body)}`,
        };
      }
    }

    const chainId = network.startsWith("eip155:") ? Number(network.slice("eip155:".length)) : NaN;
    if (addressRisk && ADDRESS_RISK_CHAINS.has(chainId) && /^0x[0-9a-fA-F]{40}$/.test(payTo)) {
      const risk = await post("/api/a2a/address-risk", { address: payTo, chain_id: chainId });
      if (!risk.ok) return onCheckError(risk.error);
      const action = risk.body.recommended_action;
      if (typeof action !== "string" || !RECOMMENDED_ACTIONS.has(action)) {
        return onCheckError("Address Risk response has no recognized recommended_action");
      }
      if (action !== "allow") {
        return { abort: true, reason: `Spec72 Address Risk recommended_action: ${action}` };
      }
    }
    return;
  };
}

/**
 * Formats Pay Guard reason codes for the abort message.
 *
 * @param body - Pay Guard response body
 * @returns Reason codes in parentheses, or an empty string
 */
function reasons(body: Record<string, unknown>): string {
  if (!Array.isArray(body.reasons)) return "";
  const codes = body.reasons
    .map(reason =>
      typeof reason === "object" && reason !== null && "code" in reason ? String(reason.code) : "",
    )
    .filter(Boolean);
  return codes.length ? ` (${codes.join(", ")})` : "";
}
