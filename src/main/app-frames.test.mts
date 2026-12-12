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
  expect(frames.generation()).toBe(generation);
  expect(frames.serve(next).status).toBe(404);
  expect(frames.serve(other).status).toBe(200);
  frames.clear();
  expect(frames.generation()).toBeGreaterThan(generation);
  expect(frames.size()).toBe(0);
  expect(frames.serve(other).status).toBe(404);
});

it("revokes a navigated document by URL regardless of thread and leaves unrelated state alone", () => {
  const frames = createFrames();
  const url = frames.add("first", "<p>first</p>");
  const keep = frames.add("first", "<p>keep</p>");
  const generation = frames.generation();
  frames.revoke(url + "#fragment");
  expect(frames.serve(url).status).toBe(404);
  expect(frames.serve(keep).status).toBe(200);
  expect(frames.generation()).toBe(generation);
  frames.revoke("file:///etc/passwd");
  frames.revoke(url);
  expect(frames.lookup(keep)?.threadId).toBe("first");
  expect(frames.lookup(url)).toBeUndefined();
});

it("binds an opaque owner to the exact lease and forgets it with the lease", () => {
  const frames = createFrames<{ call: string }>();
  const owner = { call: "one" };
  const url = frames.add("t", "<p>x</p>", owner);
  const record = frames.lookup(url);
  expect(record?.owner).toBe(owner);
  expect(frames.lookup(url)).toBe(record);
  expect(frames.lookup("file:///etc/passwd")).toBeUndefined();
  frames.release("t", url);
  expect(frames.lookup(url)).toBeUndefined();
});
