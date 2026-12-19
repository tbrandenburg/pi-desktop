import { expect, it, vi } from "vitest";
import type { PiClient, PiClientEvent } from "@assistant-ui/react-pi";
import { createThreadSubscriptions } from "./thread-subscriptions.mjs";

function harness() {
  const calls: { threadId: string; listener: (event: PiClientEvent) => void; stop: ReturnType<typeof vi.fn>; options: Parameters<PiClient["subscribe"]>[2] }[] = [];
  const subscribe: PiClient["subscribe"] = (threadId, listener, options) => {
    const stop = vi.fn();
    calls.push({ threadId, listener, stop, options });
    return stop;
  };
  const deliver = vi.fn();
  const subscriptions = createThreadSubscriptions({ subscribe }, deliver);
  const connect = (key: string, threadId: string) => subscriptions.subscribe(key, threadId, { includeSnapshot: false }, async attach => attach());
  return { calls, deliver, subscriptions, connect };
}
const snapshot = (threadId: string, seq: number): PiClientEvent => ({
  type: "snapshot", threadId, seq, snapshot: { metadata: { id: threadId, status: "idle" }, messages: [], seq },
});

it("refreshes only the selected thread, ignores detached events and resumes with a new snapshot", async () => {
  const { calls, deliver, subscriptions, connect } = harness();
  await connect("one", "a");
  await connect("two", "b");
  const evict = vi.fn(async () => {
    expect(calls[0]!.stop).toHaveBeenCalledOnce();
    expect(calls[1]!.stop).not.toHaveBeenCalled();
  });
  const evicted = vi.fn();
  const reload = subscriptions.reload("a", evict, evicted);
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(evicted).toHaveBeenCalledOnce();
  calls[0]!.listener(snapshot("a", 900));
  calls[1]!.listener(snapshot("b", 20));
  expect(deliver.mock.calls).toEqual([["two", snapshot("b", 20)]]);
  calls[2]!.listener(snapshot("a", 0));
  await reload;
  expect(calls[2]!.stop).toHaveBeenCalledOnce();
  expect(calls.map(c => c.threadId)).toEqual(["a", "b", "a", "a"]);
  expect(calls[3]!.options).toEqual({ includeSnapshot: true });
  calls[3]!.listener(snapshot("a", 0));
  expect(deliver.mock.calls).toEqual([["two", snapshot("b", 20)], ["one", snapshot("a", 0)]]);
  subscriptions.clear();
  expect(calls[3]!.stop).toHaveBeenCalledOnce();
  expect(calls[1]!.stop).toHaveBeenCalledOnce();
});

it("restores the original subscription when the supervisor refuses eviction", async () => {
  const { calls, deliver, subscriptions, connect } = harness();
  await connect("one", "a");
  const evicted = vi.fn();
  await expect(subscriptions.reload("a", async () => { throw new Error("session is in use"); }, evicted)).rejects.toThrow("session is in use");
  expect(evicted).not.toHaveBeenCalled();
  expect(calls[0]!.stop).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(2);
  calls[1]!.listener(snapshot("a", 9));
  expect(deliver).toHaveBeenCalledWith("one", snapshot("a", 9));
  subscriptions.clear();
});

it("reports a failed cold open as terminal without silently retrying", async () => {
  const { calls, deliver, subscriptions, connect } = harness();
  await connect("one", "a");
  const reload = subscriptions.reload("a", async () => {}, () => {});
  const failed = expect(reload).rejects.toThrow("Could not reopen Pi thread");
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  calls[1]!.listener({ type: "error", threadId: "a", seq: 0, error: "fixture failure" });
  await failed;
  expect(calls).toHaveLength(2);
  expect(calls[1]!.stop).toHaveBeenCalledOnce();
  expect(deliver).toHaveBeenCalledExactlyOnceWith("one", {
    type: "error", threadId: "a", seq: 0, terminal: true, error: "Could not reload thread resources",
  });
  subscriptions.clear();
});

it("does not restore disconnected renderer keys or reopen after an interrupted eviction", async () => {
  const { calls, deliver, subscriptions, connect } = harness();
  await connect("one", "a");
  let finish!: () => void;
  const eviction = new Promise<void>(resolve => { finish = resolve; });
  const reload = subscriptions.reload("a", () => eviction, () => {});
  const failed = expect(reload).rejects.toThrow("Renderer disconnected");
  subscriptions.clear();
  finish();
  await failed;
  expect(calls).toHaveLength(1);
  expect(deliver).not.toHaveBeenCalled();
});

it("cancels the temporary open and does not restore keys after renderer loss", async () => {
  const { calls, deliver, subscriptions, connect } = harness();
  await connect("one", "a");
  const reload = subscriptions.reload("a", async () => {}, () => {});
  const failed = expect(reload).rejects.toThrow("Renderer disconnected");
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  subscriptions.clear();
  await failed;
  expect(calls[1]!.stop).toHaveBeenCalledOnce();
  calls[1]!.listener(snapshot("a", 1));
  expect(calls).toHaveLength(2);
  expect(deliver).not.toHaveBeenCalled();
});
