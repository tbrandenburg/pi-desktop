import { expect, it } from "vitest";
import { createFrames } from "./app-frames.mjs";
it("serves only opaque document leases, and drops only owned frames", async () => {
  const frames = createFrames();
  const first = frames.add("first", "<p>first</p>");
  const other = frames.add("other", "<p>other</p>");
  expect(frames.size()).toBe(2);
  expect(await frames.serve(first).text()).toBe("<p>first</p>");
  expect(frames.serve(first).headers.get("cache-control")).toBe("no-store");
  for (const url of ["not a url", "file:///etc/passwd", first + "extra"]) expect(frames.serve(url).status).toBe(404);
  frames.release("other", first);
  expect(frames.serve(first).status).toBe(200);
  frames.release("first", first);
  expect(frames.serve(first).status).toBe(404);
  const next = frames.add("first", "<p>new</p>");
  const generation = frames.generation();
  frames.dropThread("first");
  expect(frames.generation()).toBeGreaterThan(generation);
  expect(frames.serve(next).status).toBe(404);
  expect(frames.serve(other).status).toBe(200);
  frames.clear();
  expect(frames.size()).toBe(0);
  expect(frames.serve(other).status).toBe(404);
});

it("revokes a navigated document by URL regardless of thread and invalidates in-flight loads", () => {
  const frames = createFrames();
  const url = frames.add("first", "<p>first</p>");
  const keep = frames.add("first", "<p>keep</p>");
  const generation = frames.generation();
  frames.revoke(url + "#fragment");
  expect(frames.serve(url).status).toBe(404);
  expect(frames.serve(keep).status).toBe(200);
  expect(frames.generation()).toBeGreaterThan(generation);
  const unchanged = frames.generation();
  frames.revoke("file:///etc/passwd");
  frames.revoke(url);
  expect(frames.generation()).toBe(unchanged);
});
