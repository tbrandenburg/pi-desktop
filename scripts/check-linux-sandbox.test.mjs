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
    "warns without blocking namespace sandbox use (uid %i, mode %i)",
    (uid, mode) => {
      const warn = vi.fn();
      expect(checkSandbox("linux", helper, file(uid, mode), warn)).toBe(0);
      expect(warn).toHaveBeenCalledOnce();
    },
  );

  it("warns when the helper is missing", () => {
    const warn = vi.fn();
    const missing = () => { throw Object.assign(new Error(), { code: "ENOENT" }); };
    expect(checkSandbox("linux", helper, missing, warn)).toBe(0);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("rejects symlinks and other non-regular files", () => {
    const warn = vi.fn();
    expect(checkSandbox("linux", helper, file(0, 0o104755, false), warn)).toBe(1);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("propagates unexpected filesystem errors", () => {
    const error = Object.assign(new Error("denied"), { code: "EACCES" });
    expect(() => checkSandbox("linux", helper, () => { throw error; })).toThrow(error);
  });
});
