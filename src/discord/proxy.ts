import { ProxyAgent, fetch as undiciFetch } from "undici";
import { wrapFetchWithAbortSignal } from "../infra/fetch.js";

/**
 * Creates a fetch function that routes requests through the specified proxy.
 * Uses undici's ProxyAgent for HTTP/HTTPS proxy support.
 *
 * @param proxyUrl - The proxy URL (e.g., "http://proxy.local:7890" or "socks5://proxy.local:1080")
 * @returns A fetch function that uses the proxy for all requests
 */
export function makeDiscordProxyFetch(proxyUrl: string): typeof fetch {
  const agent = new ProxyAgent(proxyUrl);
  const fetcher = ((input: RequestInfo | URL, init?: RequestInit) =>
    undiciFetch(input as string | URL, {
      ...(init as Record<string, unknown>),
      dispatcher: agent,
    }) as unknown as Promise<Response>) as typeof fetch;
  // Wrap with AbortSignal normalization for cross-runtime compatibility
  return wrapFetchWithAbortSignal(fetcher);
}
