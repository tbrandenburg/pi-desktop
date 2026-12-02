// Real packaged renderer + preload + main IPC; no model network or credentials.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const port = Number(process.argv[2]);
assert(port);
const ids = JSON.parse(await readFile(join(process.env.PI_CODING_AGENT_DIR, "proof-ids.json"), "utf8"));
const targets = await (await fetch("http://127.0.0.1:" + port + "/json")).json();
const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
assert(page);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
let nextId = 0;
const pending = new Map();
ws.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  const resolve = pending.get(message.id);
  if (resolve) {
    pending.delete(message.id);
    resolve(message);
  }
});
async function evaluate(expression) {
  const id = ++nextId;
  const response = await new Promise((resolve) => {
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: {
      expression, awaitPromise: true, returnByValue: true,
    } }));
  });
  assert(!response.error && !response.result.exceptionDetails, JSON.stringify(response));
  return response.result.result.value;
}
try {
  const startupDeadline = Date.now() + 15000;
  while (Date.now() < startupDeadline) {
    if (await evaluate(`Boolean(window.pi && document.querySelector('[data-slot="aui_thread-list-item-trigger"]'))`)) break;
    await delay(100);
  }
  const state = await evaluate(`(async () => {
    const { localId, foreignId } = ${JSON.stringify(ids)};
    const { client } = window.pi;
    const threads = await client.listThreads();
    const local = await client.getThread(localId);
    const denied = {};
    for (const [name, call] of Object.entries({
      getThread: () => client.getThread(foreignId),
      listThreads: () => client.listThreads({ workspacePath: "/not-selected" }),
      renameThread: () => client.renameThread(foreignId, "must not change"),
      getAvailableModels: () => client.getAvailableModels({ threadId: foreignId }),
    })) {
      try { await call(); denied[name] = false; }
      catch (error) { denied[name] = /Thread not in selected workspace|Workspace not selected by the host/.test(String(error)); }
    }
    const button = [...document.querySelectorAll('[data-slot="aui_thread-list-item-trigger"]')].find((el) => el.innerText.replace(/\\s+/g, " ").trim() === "Persisted workspace proof");
    if (!button) throw new Error("Persisted thread button missing");
    button.click();
    return {
      workspace: await window.pi.workspace(),
      nodeExposed: typeof window.require !== "undefined" || typeof window.process !== "undefined",
      ids: threads.map(t => t.id),
      metadata: local.metadata,
      denied,
    };
  })()`);
  assert.equal(state.workspace, process.env.PI_POC_WORKSPACE);
  assert.equal(state.nodeExposed, false);
  assert.deepEqual(state.ids, [ids.localId]);
  assert.equal(state.metadata.id, ids.localId);
  assert.equal(state.metadata.workspacePath, state.workspace);
  assert.deepEqual(state.denied, { getThread: true, listThreads: true, renameThread: true, getAvailableModels: true });
  const deadline = Date.now() + 15000;
  let visible = false;
  while (Date.now() < deadline) {
    const view = await evaluate(`({
      text: document.querySelector('[data-slot="aui_user-message-root"]')?.innerText ?? "",
      error: document.querySelector('[role="alert"]')?.innerText ?? "",
    })`);
    assert.equal(view.error, "");
    if (view.text.includes("Persisted workspace proof")) { visible = true; break; }
    await delay(100);
  }
  assert(visible, "Persisted user message did not render after selecting thread");
  console.log("PACKAGED_PROBE_OK: real IPC, saved message rendered, no Node globals, foreign thread and workspace requests rejected.");
} finally {
  ws.close();
}
