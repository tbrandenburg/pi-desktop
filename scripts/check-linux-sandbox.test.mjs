import { describe, expect, it, vi } from "vitest";
import { checkSandbox } from "./check-linux-sandbox.mjs";

describe("Linux sandbox preflight", () => {
  const helper = () => "/electron/chrome-sandbox";
  const file = (uid, mode, isFile = true) => () => ({
    uid, mode, isFile: () => isFile,
  });

  it("skips non-Linux platforms without resolving Electron", () => {
    const resolve = vi.fn();
    expect(checkSandbox("darwin", resolve)).toBe(0);
    expect(checkSandbox("win32", resolve)).toBe(0);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("accepts a correctly configured helper without warning", () => {
    const warn = vi.fn();
    expect(checkSandbox("linux", helper, file(0, 0o104755), warn)).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([[1000, 0o104755], [0, 0o100755]])(
    "stops before build when helper ownership or mode is invalid (uid %i, mode %i)",
    (uid, mode) => {
      const error = vi.fn();
      expect(checkSandbox("linux", helper, file(uid, mode), error)).toBe(1);
      expect(error).toHaveBeenCalledOnce();
      expect(error.mock.calls[0][0]).toContain("stopped before the build");
    },
  );

  it("stops before build when the helper is missing", () => {
    const error = vi.fn();
    const missing = () => { throw Object.assign(new Error(), { code: "ENOENT" }); };
    expect(checkSandbox("linux", helper, missing, error)).toBe(1);
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0][0]).toContain("npm ci");
  });

  it("rejects symlinks and other non-regular files", () => {
    const error = vi.fn();
    expect(checkSandbox("linux", helper, file(0, 0o104755, false), error)).toBe(1);
    expect(error).toHaveBeenCalledOnce();
  });

  it("propagates unexpected filesystem errors", () => {
    const error = Object.assign(new Error("denied"), { code: "EACCES" });
    expect(() => checkSandbox("linux", helper, () => { throw error; })).toThrow(error);
  });
});
