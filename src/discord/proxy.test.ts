import { describe, expect, it, vi } from "vitest";
import { makeDiscordProxyFetch } from "./proxy.js";

const { undiciFetchMock, proxyAgentSpy } = vi.hoisted(() => ({
  undiciFetchMock: vi.fn(),
  proxyAgentSpy: vi.fn(),
}));

vi.mock("undici", () => {
  class ProxyAgent {
    proxyUrl: string;
    constructor(proxyUrl: string) {
      if (proxyUrl === "invalid-proxy") {
        throw new Error("Invalid proxy URL");
      }
      this.proxyUrl = proxyUrl;
      proxyAgentSpy(proxyUrl);
    }
  }
  return {
    ProxyAgent,
    fetch: undiciFetchMock,
  };
});

vi.mock("../infra/fetch.js", () => ({
  wrapFetchWithAbortSignal: vi.fn((fn) => fn),
}));

describe("makeDiscordProxyFetch", () => {
  it("creates a fetch function that uses the proxy agent", async () => {
    undiciFetchMock.mockClear();
    proxyAgentSpy.mockClear();
    undiciFetchMock.mockResolvedValue(new Response("ok", { status: 200 }));

    const proxyFetch = makeDiscordProxyFetch("http://proxy.example.com:8080");

    expect(proxyAgentSpy).toHaveBeenCalledWith("http://proxy.example.com:8080");

    const response = await proxyFetch("https://discord.com/api/v10/users/@me");

    expect(undiciFetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/v10/users/@me",
      expect.objectContaining({
        dispatcher: expect.objectContaining({ proxyUrl: "http://proxy.example.com:8080" }),
      }),
    );
    expect(response.status).toBe(200);
  });

  it("supports HTTPS proxy URLs", async () => {
    undiciFetchMock.mockClear();
    proxyAgentSpy.mockClear();
    undiciFetchMock.mockResolvedValue(new Response("ok", { status: 200 }));

    const proxyFetch = makeDiscordProxyFetch("https://secure-proxy.example.com:443");

    expect(proxyAgentSpy).toHaveBeenCalledWith("https://secure-proxy.example.com:443");

    await proxyFetch("https://discord.com/api/v10/users/@me");

    expect(undiciFetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/v10/users/@me",
      expect.objectContaining({
        dispatcher: expect.objectContaining({ proxyUrl: "https://secure-proxy.example.com:443" }),
      }),
    );
  });

  it("supports SOCKS5 proxy URLs", async () => {
    undiciFetchMock.mockClear();
    proxyAgentSpy.mockClear();
    undiciFetchMock.mockResolvedValue(new Response("ok", { status: 200 }));

    const proxyFetch = makeDiscordProxyFetch("socks5://proxy.example.com:1080");

    expect(proxyAgentSpy).toHaveBeenCalledWith("socks5://proxy.example.com:1080");

    await proxyFetch("https://discord.com/api/v10/users/@me");

    expect(undiciFetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/v10/users/@me",
      expect.objectContaining({
        dispatcher: expect.objectContaining({ proxyUrl: "socks5://proxy.example.com:1080" }),
      }),
    );
  });

  it("throws when given an invalid proxy URL", () => {
    expect(() => makeDiscordProxyFetch("invalid-proxy")).toThrow("Invalid proxy URL");
  });

  it("passes through request init options", async () => {
    undiciFetchMock.mockClear();
    undiciFetchMock.mockResolvedValue(new Response("ok", { status: 200 }));

    const proxyFetch = makeDiscordProxyFetch("http://proxy.example.com:8080");

    const headers = new Headers({ Authorization: "Bot test-token" });
    await proxyFetch("https://discord.com/api/v10/users/@me", {
      method: "GET",
      headers,
    });

    expect(undiciFetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/v10/users/@me",
      expect.objectContaining({
        method: "GET",
        headers,
        dispatcher: expect.any(Object),
      }),
    );
  });

  it("passes through POST request with body", async () => {
    undiciFetchMock.mockClear();
    undiciFetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "123" }), { status: 200 }));

    const proxyFetch = makeDiscordProxyFetch("http://proxy.example.com:8080");

    await proxyFetch("https://discord.com/api/v10/channels/123/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Hello" }),
    });

    expect(undiciFetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/v10/channels/123/messages",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ content: "Hello" }),
        dispatcher: expect.any(Object),
      }),
    );
  });

  it("handles non-OK responses", async () => {
    undiciFetchMock.mockClear();
    undiciFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }),
    );

    const proxyFetch = makeDiscordProxyFetch("http://proxy.example.com:8080");

    const response = await proxyFetch("https://discord.com/api/v10/users/@me");

    expect(response.status).toBe(401);
    expect(response.ok).toBe(false);
  });

  it("handles network errors", async () => {
    undiciFetchMock.mockClear();
    undiciFetchMock.mockRejectedValue(new Error("Network error"));

    const proxyFetch = makeDiscordProxyFetch("http://proxy.example.com:8080");

    await expect(proxyFetch("https://discord.com/api/v10/users/@me")).rejects.toThrow(
      "Network error",
    );
  });

  it("creates a new ProxyAgent for each call to makeDiscordProxyFetch", () => {
    proxyAgentSpy.mockClear();

    makeDiscordProxyFetch("http://proxy1.example.com:8080");
    makeDiscordProxyFetch("http://proxy2.example.com:8080");

    expect(proxyAgentSpy).toHaveBeenCalledTimes(2);
    expect(proxyAgentSpy).toHaveBeenNthCalledWith(1, "http://proxy1.example.com:8080");
    expect(proxyAgentSpy).toHaveBeenNthCalledWith(2, "http://proxy2.example.com:8080");
  });

  it("returns a function that can be called multiple times", async () => {
    undiciFetchMock.mockClear();
    undiciFetchMock.mockResolvedValue(new Response("ok", { status: 200 }));

    const proxyFetch = makeDiscordProxyFetch("http://proxy.example.com:8080");

    await proxyFetch("https://discord.com/api/v10/users/@me");
    await proxyFetch("https://discord.com/api/v10/guilds");
    await proxyFetch("https://discord.com/api/v10/channels");

    expect(undiciFetchMock).toHaveBeenCalledTimes(3);
  });

  it("supports AbortSignal in request init", async () => {
    undiciFetchMock.mockClear();
    undiciFetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      // Simulate abort handling
      if (init?.signal?.aborted) {
        throw new DOMException("The operation was aborted", "AbortError");
      }
      return new Response("ok", { status: 200 });
    });

    const proxyFetch = makeDiscordProxyFetch("http://proxy.example.com:8080");
    const controller = new AbortController();

    // Abort immediately
    controller.abort();

    await expect(
      proxyFetch("https://discord.com/api/v10/users/@me", { signal: controller.signal }),
    ).rejects.toThrow();
  });
});
