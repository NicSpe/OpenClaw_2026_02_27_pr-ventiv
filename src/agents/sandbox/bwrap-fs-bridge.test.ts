import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./bwrap.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./bwrap.js")>();
  return {
    ...actual,
    execBwrapRaw: vi.fn(),
    buildBwrapFsBridgeArgs: actual.buildBwrapFsBridgeArgs,
  };
});

import { createBwrapFsBridge } from "./bwrap-fs-bridge.js";
import { execBwrapRaw } from "./bwrap.js";
import { createSandboxTestContext } from "./test-fixtures.js";
import type { SandboxBwrapConfig } from "./types.bwrap.js";
import type { SandboxContext } from "./types.js";

const mockedExecBwrapRaw = vi.mocked(execBwrapRaw);

const DEFAULT_BWRAP_CFG: SandboxBwrapConfig = {
  workdir: "/workspace",
  readOnlyRoot: true,
  tmpfs: ["/tmp"],
  unshareNet: true,
  unsharePid: true,
  unshareIpc: true,
  unshareCgroup: false,
  newSession: true,
  dieWithParent: true,
  mountProc: true,
};

function createBwrapSandbox(overrides?: Partial<SandboxContext>): SandboxContext {
  return createSandboxTestContext({
    overrides: {
      backend: "bwrap",
      containerName: "",
      bwrap: DEFAULT_BWRAP_CFG,
      ...overrides,
    },
  });
}

describe("bwrap fs-bridge", () => {
  beforeEach(() => {
    mockedExecBwrapRaw.mockReset();
  });

  describe("readFile", () => {
    it("reads a file via bwrap cat", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.from("file contents"),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox();
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      const result = await bridge.readFile({ filePath: "/workspace/test.txt" });

      expect(result.toString("utf8")).toBe("file contents");
      expect(mockedExecBwrapRaw).toHaveBeenCalledOnce();

      // The args passed to execBwrapRaw should contain the cat script
      const args = mockedExecBwrapRaw.mock.calls[0][0];
      const joined = args.join(" ");
      expect(joined).toContain('cat -- "$1"');
    });
  });

  describe("writeFile", () => {
    it("writes a file via bwrap stdin pipe", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox({ workspaceAccess: "rw" });
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      await bridge.writeFile({
        filePath: "/workspace/output.txt",
        data: "hello world",
      });

      expect(mockedExecBwrapRaw).toHaveBeenCalledOnce();
      const callOpts = mockedExecBwrapRaw.mock.calls[0][1]!;
      // Data is piped via stdin
      expect(Buffer.isBuffer(callOpts.input)).toBe(true);
      expect(callOpts.input!.toString("utf8")).toBe("hello world");
    });

    it("rejects writes when workspaceAccess is ro", async () => {
      const sandbox = createBwrapSandbox({ workspaceAccess: "ro" });
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });

      await expect(
        bridge.writeFile({ filePath: "/workspace/test.txt", data: "x" }),
      ).rejects.toThrow(/read-only/);
    });
  });

  describe("stat", () => {
    it("parses stat output for a regular file", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.from("regular file|1234|1700000000"),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox();
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      const result = await bridge.stat({ filePath: "/workspace/file.ts" });

      expect(result).toEqual({
        type: "file",
        size: 1234,
        mtimeMs: 1700000000000,
      });
    });

    it("returns null for non-existent file", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.alloc(0),
        stderr: Buffer.from("stat: cannot stat '/workspace/nope': No such file or directory"),
        code: 1,
      });

      const sandbox = createBwrapSandbox();
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      const result = await bridge.stat({ filePath: "/workspace/nope" });

      expect(result).toBeNull();
    });

    it("parses directory stat output", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.from("directory|4096|1700000000"),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox();
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      const result = await bridge.stat({ filePath: "/workspace/src" });

      expect(result).toEqual({
        type: "directory",
        size: 4096,
        mtimeMs: 1700000000000,
      });
    });
  });

  describe("mkdirp", () => {
    it("creates directories via bwrap mkdir", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox({ workspaceAccess: "rw" });
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      await bridge.mkdirp({ filePath: "/workspace/a/b/c" });

      expect(mockedExecBwrapRaw).toHaveBeenCalledOnce();
      const args = mockedExecBwrapRaw.mock.calls[0][0];
      const joined = args.join(" ");
      expect(joined).toContain('mkdir -p -- "$1"');
    });
  });

  describe("remove", () => {
    it("removes files via bwrap rm", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox({ workspaceAccess: "rw" });
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      await bridge.remove({ filePath: "/workspace/old.txt" });

      expect(mockedExecBwrapRaw).toHaveBeenCalledOnce();
      const args = mockedExecBwrapRaw.mock.calls[0][0];
      const joined = args.join(" ");
      expect(joined).toContain("rm");
    });

    it("uses recursive flag when specified", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox({ workspaceAccess: "rw" });
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      await bridge.remove({ filePath: "/workspace/dir", recursive: true });

      const args = mockedExecBwrapRaw.mock.calls[0][0];
      const joined = args.join(" ");
      expect(joined).toContain("rm -f -r");
    });
  });

  describe("rename", () => {
    it("moves files via bwrap mv", async () => {
      mockedExecBwrapRaw.mockResolvedValue({
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        code: 0,
      });

      const sandbox = createBwrapSandbox({ workspaceAccess: "rw" });
      const bridge = createBwrapFsBridge({ sandbox, bwrapCfg: DEFAULT_BWRAP_CFG });
      await bridge.rename({ from: "/workspace/a.txt", to: "/workspace/b.txt" });

      expect(mockedExecBwrapRaw).toHaveBeenCalledOnce();
      const args = mockedExecBwrapRaw.mock.calls[0][0];
      const joined = args.join(" ");
      expect(joined).toContain('mv -- "$1" "$2"');
    });
  });
});
