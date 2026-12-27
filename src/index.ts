import { config } from "dotenv";
import { wrapFetchWithPayment, x402Client, x402HTTPClient } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import { createSpec72PreFlightHook } from "./spec72-preflight";

config();

const evmPrivateKey = process.env.EVM_PRIVATE_KEY as `0x${string}` | undefined;
const baseURL = process.env.RESOURCE_SERVER_URL || "http://localhost:4021";
const endpointPath = process.env.ENDPOINT_PATH || "/weather";
const url = `${baseURL}${endpointPath}`;

/**
 * Pays for an x402 resource only after Spec72 Pay Guard allows the selected payment.
 *
 * Required environment variables:
 * - EVM_PRIVATE_KEY: The private key of the EVM signer
 * - SPEC72_API_KEY: Spec72 prepaid-credit key, sent as X-Spec72-Key
 */
async function main(): Promise<void> {
  if (!evmPrivateKey) {
    console.error("Missing required EVM_PRIVATE_KEY environment variable");
    process.exit(1);
  }
  if (!process.env.SPEC72_API_KEY) {
    console.error("Missing required SPEC72_API_KEY environment variable");
    process.exit(1);
  }

  const client = new x402Client()
    .register("eip155:*", new ExactEvmScheme(privateKeyToAccount(evmPrivateKey)))
    .onBeforePaymentCreation(createSpec72PreFlightHook());

  const fetchWithPayment = wrapFetchWithPayment(fetch, client);
  const httpClient = new x402HTTPClient(client);

  console.log(`Making request to: ${url}\n`);
  try {
    const response = await fetchWithPayment(url, { method: "GET" });
    const result = await httpClient.processResponse(response);
    console.log("Response:", result);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

main();
