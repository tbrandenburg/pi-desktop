import type { PiClient, PiClientEvent } from "@assistant-ui/react-pi";

type Options = Parameters<PiClient["subscribe"]>[2];
type Record = { threadId: string; options: Options; stop?: () => void; attachment?: symbol };

// Renderer IPC keys survive an idle resource refresh; upstream subscriptions
// do not. Reattach snapshot-first so the new session's sequence is authoritative.
export function createThreadSubscriptions(pi: Pick<PiClient, "subscribe">, deliver: (key: string, event: PiClientEvent) => void) {
  const records = new Map<string, Record>();
  let cancelOpen: (() => void) | undefined;
  let generation = 0;
  const detach = (record: Record) => {
    delete record.attachment;
    const stop = record.stop;
    delete record.stop;
    stop?.();
  };
  const unsubscribe = (key: string) => {
    const record = records.get(key);
    records.delete(key);
    if (record) detach(record);
  };
  const attach = (key: string, record: Record, options = record.options) => {
    const attachment = Symbol();
    record.attachment = attachment;
    record.stop = pi.subscribe(record.threadId, event => {
      if (records.get(key) === record && record.attachment === attachment) deliver(key, event);
    }, options);
  };
  const reopen = async (threadId: string) => {
    let stop: (() => void) | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        cancelOpen = () => reject(new Error("Renderer disconnected during resource reload"));
        stop = pi.subscribe(threadId, event => {
          if (event.type === "snapshot") resolve();
          else if (event.type === "error") reject(new Error("Could not reopen Pi thread"));
        }, { includeSnapshot: true });
      });
    } finally {
      cancelOpen = undefined;
      stop?.();
    }
  };
  return {
    subscribe: async (key: string, threadId: string, options: Options, authorize: (attach: () => void) => Promise<void>) => {
      if (records.has(key)) throw new Error("Duplicate subscription");
      const record: Record = { threadId, options };
      records.set(key, record);
      try {
        await authorize(() => {
          if (records.get(key) === record) attach(key, record);
        });
      } catch (error) {
        if (records.get(key) === record) unsubscribe(key);
        throw error;
      }
    },
    unsubscribe,
    clear: () => {
      generation++;
      cancelOpen?.();
      for (const key of records.keys()) unsubscribe(key);
    },
    reload: async (threadId: string, evict: () => Promise<void>, evicted: () => void,
      withReopen = (open: () => Promise<void>) => open()) => {
      const started = generation;
      const suspended = [...records].filter(([, record]) => record.threadId === threadId && record.stop);
      const resume = () => {
        for (const [key, record] of suspended) {
          if (records.get(key) === record) attach(key, record, { includeSnapshot: true });
        }
      };
      for (const [, record] of suspended) detach(record);
      try { await evict(); }
      catch (error) { resume(); throw error; }
      evicted();
      try {
        if (generation !== started) throw new Error("Renderer disconnected during resource reload");
        await withReopen(() => reopen(threadId));
      }
      catch (error) {
        // A failed cold open has no live listener. Signal disconnection so
        // assistant-ui can establish a fresh subscription on a later retry.
        for (const [key, record] of suspended) {
          if (records.get(key) !== record) continue;
          unsubscribe(key);
          deliver(key, { type: "error", threadId, seq: 0, terminal: true, error: "Could not reload thread resources" });
        }
        throw error;
      }
      resume();
    },
  };
}
