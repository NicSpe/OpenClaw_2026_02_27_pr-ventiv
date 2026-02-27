import { describe, expect, it, vi, beforeEach } from "vitest";
import type { OpenClawConfig } from "../config/config.js";
import { ProxiedRequestClient, createDiscordRestClient, createDiscordClient } from "./client.js";

const { proxyFetchMock, loadConfigMock, resolveDiscordAccountMock, createDiscordRetryRunnerMock } =
  vi.hoisted(() => ({
    proxyFetchMock: vi.fn(),
    loadConfigMock: vi.fn(),
    resolveDiscordAccountMock: vi.fn(),
    createDiscordRetryRunnerMock: vi.fn(() => vi.fn()),
  }));

vi.mock("./proxy.js", () => ({
  makeDiscordProxyFetch: vi.fn(() => proxyFetchMock),
}));

vi.mock("../config/config.js", () => ({
  loadConfig: loadConfigMock,
}));

vi.mock("./accounts.js", () => ({
  resolveDiscordAccount: resolveDiscordAccountMock,
}));

vi.mock("../infra/retry-policy.js", () => ({
  createDiscordRetryRunner: createDiscordRetryRunnerMock,
}));

describe("ProxiedRequestClient", () => {
  const testToken = "test-token-12345";
  const testProxyUrl = "http://proxy.example.com:8080";
  let client: ProxiedRequestClient;

  beforeEach(() => {
    proxyFetchMock.mockClear();
    proxyFetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "123" }), { status: 200 }));
    client = new ProxiedRequestClient(testToken, testProxyUrl);
  });

  describe("constructor", () => {
    it("creates a client with the provided token and proxy URL", () => {
      expect(client).toBeInstanceOf(ProxiedRequestClient);
    });
  });

  describe("get", () => {
    it("makes a GET request with correct headers", async () => {
      await client.get("/users/@me");

      expect(proxyFetchMock).toHaveBeenCalledWith(
        "https://discord.com/api/v10/users/@me",
        expect.objectContaining({
          method: "GET",
          headers: expect.any(Headers),
        }),
      );

      const call = proxyFetchMock.mock.calls[0];
      const headers = call[1]?.headers as Headers;
      expect(headers.get("Authorization")).toBe("Bot test-token-12345");
      // User-Agent is set by Carbon's RequestClient and includes version info
      expect(headers.get("User-Agent")).toContain("DiscordBot");
    });

    it("makes a GET request with query parameters", async () => {
      await client.get("/guilds/123/messages", { limit: 50, after: "456" });

      expect(proxyFetchMock).toHaveBeenCalledWith(
        "https://discord.com/api/v10/guilds/123/messages?limit=50&after=456",
        expect.any(Object),
      );
    });

    it("encodes query parameters correctly", async () => {
      await client.get("/search", { q: "hello world", filter: "a&b=1" });

      const url = proxyFetchMock.mock.calls[0][0] as string;
      expect(url).toContain("q=hello%20world");
      expect(url).toContain("filter=a%26b%3D1");
    });

    it("returns parsed JSON response", async () => {
      proxyFetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "123", username: "testuser" }), { status: 200 }),
      );

      const result = (await client.get("/users/@me")) as { id: string; username: string };

      expect(result).toEqual({ id: "123", username: "testuser" });
    });
  });

  describe("post", () => {
    it("makes a POST request with JSON body", async () => {
      proxyFetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "msg123" }), { status: 200 }),
      );

      await client.post("/channels/123/messages", {
        body: { content: "Hello, World!" },
      });

      expect(proxyFetchMock).toHaveBeenCalledWith(
        "https://discord.com/api/v10/channels/123/messages",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ content: "Hello, World!" }),
        }),
      );

      const call = proxyFetchMock.mock.calls[0];
      const headers = call[1]?.headers as Headers;
      expect(headers.get("Content-Type")).toBe("application/json");
    });

    it("makes a POST request with query parameters", async () => {
      await client.post("/channels/123/messages", { body: { content: "Test" } }, { tts: false });

      expect(proxyFetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/channels/123/messages?tts=false"),
        expect.any(Object),
      );
    });

    it("supports rawBody option", async () => {
      const rawBody = new TextEncoder().encode("raw data");

      await client.post("/upload", { body: rawBody, rawBody: true });

      const call = proxyFetchMock.mock.calls[0];
      const headers = call[1]?.headers as Headers;
      expect(headers.get("Content-Type")).toBeNull();
    });

    it("supports custom headers", async () => {
      await client.post("/channels/123/messages", {
        body: { content: "Test" },
        headers: { "X-Custom-Header": "custom-value" },
      });

      const call = proxyFetchMock.mock.calls[0];
      const headers = call[1]?.headers as Headers;
      expect(headers.get("X-Custom-Header")).toBe("custom-value");
    });
  });

  describe("patch", () => {
    it("makes a PATCH request with JSON body", async () => {
      proxyFetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ content: "Edited" }), { status: 200 }),
      );

      await client.patch("/channels/123/messages/456", {
        body: { content: "Edited message" },
      });

      expect(proxyFetchMock).toHaveBeenCalledWith(
        "https://discord.com/api/v10/channels/123/messages/456",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ content: "Edited message" }),
        }),
      );
    });
  });

  describe("put", () => {
    it("makes a PUT request with JSON body", async () => {
      proxyFetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await client.put("/channels/123/permissions/456", {
        body: { allow: "1", deny: "0" },
      });

      expect(proxyFetchMock).toHaveBeenCalledWith(
        "https://discord.com/api/v10/channels/123/permissions/456",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ allow: "1", deny: "0" }),
        }),
      );
    });

    it("returns undefined for 204 No Content response", async () => {
      proxyFetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

      const result = await client.put("/channels/123/permissions/456", { body: { test: 1 } });

      expect(result).toBeUndefined();
    });
  });

  describe("delete", () => {
    it("makes a DELETE request", async () => {
      proxyFetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await client.delete("/channels/123/messages/456");

      expect(proxyFetchMock).toHaveBeenCalledWith(
        "https://discord.com/api/v10/channels/123/messages/456",
        expect.objectContaining({
          method: "DELETE",
        }),
      );
    });

    it("makes a DELETE request with body", async () => {
      proxyFetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await client.delete("/channels/123/messages/bulk-delete", {
        body: { messages: ["1", "2", "3"] },
      });

      expect(proxyFetchMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          method: "DELETE",
          body: JSON.stringify({ messages: ["1", "2", "3"] }),
        }),
      );
    });
  });

  describe("error handling", () => {
    it("throws an error with status code on non-OK response", async () => {
      proxyFetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }),
      );

      await expect(client.get("/users/@me")).rejects.toThrow("Discord API error (401)");
    });

    it("throws an error with response text on 500 error", async () => {
      proxyFetchMock.mockResolvedValueOnce(new Response("Internal Server Error", { status: 500 }));

      try {
        await client.get("/users/@me");
        expect.fail("Expected error to be thrown");
      } catch (err) {
        expect((err as Error).message).toContain("Discord API error (500)");
        expect((err as Error).message).toContain("Internal Server Error");
      }
    });

    it("truncates long error messages", async () => {
      const longMessage = "x".repeat(1000);
      proxyFetchMock.mockResolvedValueOnce(new Response(longMessage, { status: 500 }));

      try {
        await client.get("/users/@me");
        expect.fail("Expected error to be thrown");
      } catch (err) {
        const message = (err as Error).message;
        expect(message.length).toBeLessThan(600); // Should be truncated to ~500 chars + prefix
      }
    });

    it("handles network errors", async () => {
      proxyFetchMock.mockRejectedValueOnce(new Error("Network error"));

      await expect(client.get("/users/@me")).rejects.toThrow("Network error");
    });
  });

  describe("authorization header", () => {
    it("adds Bot prefix to tokens without prefix", async () => {
      const plainClient = new ProxiedRequestClient("plain-token", testProxyUrl);

      await plainClient.get("/users/@me");

      const call = proxyFetchMock.mock.calls[0];
      const headers = call[1]?.headers as Headers;
      // The client always adds "Bot" prefix via this.options.tokenHeader
      expect(headers.get("Authorization")).toBe("Bot plain-token");
    });

    it("adds Bot prefix even if token already has Bot prefix", async () => {
      const botClient = new ProxiedRequestClient("Bot my-bot-token", testProxyUrl);

      await botClient.get("/users/@me");

      const call = proxyFetchMock.mock.calls[0];
      const headers = call[1]?.headers as Headers;
      // Note: The client doesn't strip existing Bot prefix, so it doubles
      expect(headers.get("Authorization")).toBe("Bot Bot my-bot-token");
    });
  });
});

describe("createDiscordRestClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a ProxiedRequestClient when proxy is configured", () => {
    loadConfigMock.mockReturnValue({} as OpenClawConfig);
    resolveDiscordAccountMock.mockReturnValue({
      accountId: "default",
      token: "test-token",
      config: { proxy: "http://proxy.example.com:8080" },
    });

    const { rest } = createDiscordRestClient({});

    expect(rest).toBeInstanceOf(ProxiedRequestClient);
  });

  it("uses the provided rest client when given", () => {
    loadConfigMock.mockReturnValue({} as OpenClawConfig);
    resolveDiscordAccountMock.mockReturnValue({
      accountId: "default",
      token: "test-token",
      config: { proxy: "http://proxy.example.com:8080" },
    });

    const customRest = {} as ProxiedRequestClient;
    const { rest } = createDiscordRestClient({ rest: customRest });

    expect(rest).toBe(customRest);
  });

  it("creates a standard RequestClient when no proxy is configured", () => {
    loadConfigMock.mockReturnValue({} as OpenClawConfig);
    resolveDiscordAccountMock.mockReturnValue({
      accountId: "default",
      token: "test-token",
      config: {},
    });

    const { rest, token } = createDiscordRestClient({});

    expect(token).toBe("test-token");
    // When no proxy is configured, it returns a standard RequestClient
    expect(rest.constructor.name).toBe("RequestClient");
  });
});

describe("createDiscordClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns token, rest client, and retry runner", () => {
    loadConfigMock.mockReturnValue({} as OpenClawConfig);
    resolveDiscordAccountMock.mockReturnValue({
      accountId: "default",
      token: "test-token",
      config: {},
    });

    const { token, rest, request } = createDiscordClient({});

    expect(token).toBe("test-token");
    expect(rest).toBeDefined();
    expect(request).toBeDefined();
    expect(typeof request).toBe("function");
  });
});
