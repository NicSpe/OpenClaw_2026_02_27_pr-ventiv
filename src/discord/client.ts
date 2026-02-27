import { RequestClient } from "@buape/carbon";
import { loadConfig } from "../config/config.js";
import { createDiscordRetryRunner, type RetryRunner } from "../infra/retry-policy.js";
import type { RetryConfig } from "../infra/retry.js";
import { resolveDiscordAccount } from "./accounts.js";
import { makeDiscordProxyFetch } from "./proxy.js";
import { normalizeDiscordToken } from "./token.js";

export type DiscordClientOpts = {
  token?: string;
  accountId?: string;
  rest?: RequestClient;
  retry?: RetryConfig;
  verbose?: boolean;
};

function resolveToken(params: { explicit?: string; accountId: string; fallbackToken?: string }) {
  const explicit = normalizeDiscordToken(params.explicit);
  if (explicit) {
    return explicit;
  }
  const fallback = normalizeDiscordToken(params.fallbackToken);
  if (!fallback) {
    throw new Error(
      `Discord bot token missing for account "${params.accountId}" (set discord.accounts.${params.accountId}.token or DISCORD_BOT_TOKEN for default).`,
    );
  }
  return fallback;
}

/**
 * Creates a RequestClient that routes all Discord API requests through the specified proxy.
 * Carbon's RequestClient doesn't support custom fetch, so we create a subclass that
 * overrides the internal request execution to use our proxied fetch.
 */
export class ProxiedRequestClient extends RequestClient {
  private readonly proxyFetch: typeof fetch;
  private readonly discordToken: string;

  constructor(token: string, proxyUrl: string) {
    super(token);
    this.discordToken = token;
    this.proxyFetch = makeDiscordProxyFetch(proxyUrl);
  }

  // Carbon's RequestClient uses fetch internally in executeRequest, which is private.
  // We override the public methods to use our proxied fetch instead.
  // This is a workaround until Carbon supports custom fetch natively.
  override async get(path: string, query?: Record<string, string | number | boolean>) {
    return this.proxiedRequest("GET", path, undefined, query);
  }

  override async post(
    path: string,
    data?: { body?: unknown; rawBody?: boolean; headers?: Record<string, string> },
    query?: Record<string, string | number | boolean>,
  ) {
    return this.proxiedRequest("POST", path, data, query);
  }

  override async patch(
    path: string,
    data?: { body?: unknown; rawBody?: boolean; headers?: Record<string, string> },
    query?: Record<string, string | number | boolean>,
  ) {
    return this.proxiedRequest("PATCH", path, data, query);
  }

  override async put(
    path: string,
    data?: { body?: unknown; rawBody?: boolean; headers?: Record<string, string> },
    query?: Record<string, string | number | boolean>,
  ) {
    return this.proxiedRequest("PUT", path, data, query);
  }

  override async delete(
    path: string,
    data?: { body?: unknown; rawBody?: boolean; headers?: Record<string, string> },
    query?: Record<string, string | number | boolean>,
  ) {
    return this.proxiedRequest("DELETE", path, data, query);
  }

  private async proxiedRequest(
    method: string,
    path: string,
    data?: { body?: unknown; rawBody?: boolean; headers?: Record<string, string> },
    query?: Record<string, string | number | boolean>,
  ): Promise<unknown> {
    const queryString = query
      ? `?${Object.entries(query)
          .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
          .join("&")}`
      : "";
    const url = `${this.options.baseUrl}/v${this.options.apiVersion}${path}${queryString}`;

    const headers = new Headers({
      Authorization: `${this.options.tokenHeader} ${this.discordToken}`,
      "User-Agent": this.options.userAgent ?? "DiscordBot",
    });

    if (data?.headers) {
      for (const [key, value] of Object.entries(data.headers)) {
        headers.set(key, value);
      }
    }

    let body: BodyInit | undefined;
    if (data?.body != null) {
      if (data.rawBody) {
        body = data.body as BodyInit;
      } else {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify(data.body);
      }
    }

    const timeoutMs =
      typeof this.options.timeout === "number" && this.options.timeout > 0
        ? this.options.timeout
        : 15000;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.proxyFetch(url, {
        method,
        headers,
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        const error = new Error(`Discord API error (${response.status}): ${text.slice(0, 500)}`);
        (error as unknown as Record<string, unknown>).status = response.status;
        throw error;
      }

      // Handle 204 No Content
      if (response.status === 204) {
        return undefined;
      }

      return response.json();
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

function resolveRest(token: string, proxyUrl?: string, rest?: RequestClient): RequestClient {
  if (rest) {
    return rest;
  }
  const proxy = proxyUrl?.trim();
  if (proxy) {
    return new ProxiedRequestClient(token, proxy);
  }
  return new RequestClient(token);
}

export function createDiscordRestClient(opts: DiscordClientOpts, cfg = loadConfig()) {
  const account = resolveDiscordAccount({ cfg, accountId: opts.accountId });
  const token = resolveToken({
    explicit: opts.token,
    accountId: account.accountId,
    fallbackToken: account.token,
  });
  const proxyUrl = account.config.proxy;
  const rest = resolveRest(token, proxyUrl, opts.rest);
  return { token, rest, account };
}

export function createDiscordClient(
  opts: DiscordClientOpts,
  cfg = loadConfig(),
): { token: string; rest: RequestClient; request: RetryRunner } {
  const { token, rest, account } = createDiscordRestClient(opts, cfg);
  const request = createDiscordRetryRunner({
    retry: opts.retry,
    configRetry: account.config.retry,
    verbose: opts.verbose,
  });
  return { token, rest, request };
}

export function resolveDiscordRest(opts: DiscordClientOpts) {
  return createDiscordRestClient(opts).rest;
}
