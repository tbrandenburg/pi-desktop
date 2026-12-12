import { expect, it } from "vitest";
import { createFrames, FRAME_CSP } from "./frames.mjs";

it("given a stored document when served then it carries a locked-down CSP and is scoped to its thread", async () => {
  const frames = createFrames();
  const url = frames.add("thread-1", "<p>hi</p>");
  expect(url).toMatch(/^pi-mcp-app:\/\/[0-9a-f-]{36}\/$/);
  const response = frames.serve(url);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("<p>hi</p>");
  expect(response.headers.get("content-security-policy")).toBe(FRAME_CSP);
  expect(FRAME_CSP).toContain("sandbox allow-scripts");
  expect(FRAME_CSP).toContain("connect-src 'none'");
  expect(response.headers.get("cache-control")).toBe("no-store");
});

it("given unknown, malformed or foreign urls when served or released then nothing is exposed or removed", () => {
  const frames = createFrames();
  const url = frames.add("thread-1", "x");
  expect(frames.serve("pi-mcp-app://missing/").status).toBe(404);
  expect(frames.serve("https://example.com/").status).toBe(404);
  expect(frames.serve("not a url").status).toBe(404);
  expect(frames.serve(url + "extra").status).toBe(404);
  frames.release("thread-2", url);
  expect(frames.size()).toBe(1);
  frames.release("thread-1", url);
  expect(frames.size()).toBe(0);
});

it("given several threads when one is dropped or all cleared then only the right frames go", () => {
  const frames = createFrames();
  const keep = frames.add("a", "1");
  frames.add("b", "2");
  frames.add("b", "3");
  frames.dropThread("b");
  expect(frames.size()).toBe(1);
  expect(frames.serve(keep).status).toBe(200);
  frames.clear();
  expect(frames.serve(keep).status).toBe(404);
});
