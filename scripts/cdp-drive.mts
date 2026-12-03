// Shared CDP driver for independent packaged smoke and explicit local diagnostics.
// Node 24 provides WebSocket; no additional client library is necessary.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

type Action = "ready" | "text" | "send" | "wait-idle" | "screenshot" | "chat" | "smoke";

interface JsonRpcResponse {
  id?: number;
  result?: {
    result?: { value?: unknown };
    data?: string;
    exceptionDetails?: unknown;
  };
  error?: unknown;
}

function createRpcClient(ws: WebSocket) {
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: JsonRpcResponse["result"]) => void; reject: (e: Error) => void }>();

  ws.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(String(data)) as JsonRpcResponse;
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  const disconnected = () => {
    for (const { reject } of pending.values()) reject(new Error("CDP connection closed"));
    pending.clear();
  };
  ws.addEventListener("close", disconnected);
  ws.addEventListener("error", disconnected);

  function send(method: string, params: Record<string, unknown> = {}): Promise<JsonRpcResponse["result"]> {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression: string): Promise<unknown> {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result?.exceptionDetails) {
      throw new Error(JSON.stringify(result.exceptionDetails));
    }
    return result?.result?.value;
  }

  return { send, evaluate };
}

async function resolveWebSocketUrl(port: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "CDP endpoint is not ready";
  while (Date.now() < deadline) {
    try {
      return await resolveWebSocketUrlOnce(port);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`${lastError} (after ${timeoutMs}ms)`);
}

async function resolveWebSocketUrlOnce(port: number): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1000) });
  if (!res.ok) throw new Error(`CDP returned HTTP ${res.status}`);
  const targets = (await res.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
  const page = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
  if (!page?.webSocketDebuggerUrl) throw new Error(`No page target found on CDP port ${port}`);
  return page.webSocketDebuggerUrl;
}

export async function connect(port: number, timeoutMs: number) {
  const ws = new WebSocket(await resolveWebSocketUrl(port, timeoutMs));
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP connection failed")), { once: true });
  });
  const client = createRpcClient(ws);
  await client.send("Runtime.enable");
  return { ws, client };
}

// Use the real composer input and allow React to commit before Enter.
async function submit(client: ReturnType<typeof createRpcClient>, message: string) {
  return client.evaluate(`
         (async function() {
           const textarea = document.querySelector('textarea[aria-label="Message input"]');
           if (!textarea) return "NO_TEXTAREA";
           const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
           if (!setter) return "NO_NATIVE_SETTER";
           setter.call(textarea, ${JSON.stringify(message)});
           textarea.dispatchEvent(new Event("input", { bubbles: true }));
           await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
           if (textarea.value !== ${JSON.stringify(message)}) return "VALUE_NOT_COMMITTED";
           textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
           return "SENT";
         })()
      `);
}

async function main() {
  const [portArg, action, arg] = process.argv.slice(2) as [string, Action, string | undefined];
  const port = Number(portArg);
  if (!port || !action) {
    console.error(
      "Usage: tsx scripts/cdp-drive.mts <port> <ready|text|send|wait-idle|screenshot|chat|smoke> [arg] [output.png/version] [workspace]",
    );
    process.exit(1);
  }

  const readyTimeoutMs = action === "ready" ? (arg ? Number(arg) : 30000) : 30000;
  const { ws, client } = await connect(port, readyTimeoutMs);

  try {
    if (action === "ready") {
      console.log("READY");
    } else if (action === "text") {
      console.log(await client.evaluate("document.body.innerText"));
    } else if (action === "send") {
      if (!arg) throw new Error('"send" requires a message argument');
      const result = await submit(client, arg);
      console.log(result);
    } else if (action === "wait-idle") {
      const timeoutMs = arg ? Number(arg) : 60000;
      const start = Date.now();
      let idle = false;
      while (Date.now() - start < timeoutMs) {
        const state = await client.evaluate(`
          (function() {
            return document.querySelector('.aui-composer-cancel') ? "streaming" : "idle";
          })()
        `);
        if (state === "idle") {
          idle = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (!idle) throw new Error(`Generation did not become idle within ${timeoutMs}ms`);
      console.log("IDLE");
    } else if (action === "smoke") {
      const expectedVersion = process.argv[5];
      const expectedWorkspace = process.argv[6];
      if (!arg || !expectedVersion || !expectedWorkspace) {
        throw new Error('"smoke" requires screenshot path, expected version, and workspace');
      }

      // CDP readiness alone can be a blank or half-loaded renderer. Wait for
      // visible UI, then make real, read-only IPC calls. A fake browser bridge
      // returns a different version/workspace and must not pass this test.
      try {
        const state = await client.evaluate(`
          (async () => {
            const deadline = Date.now() + 30000;
            const visible = (el) => !!el && el.getBoundingClientRect().width > 0 &&
              el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== "hidden";
            while (Date.now() < deadline) {
              if (document.readyState === "complete" &&
                  visible(document.querySelector('textarea[aria-label="Message input"]')) &&
                  visible(document.querySelector('[data-slot="aui_thread-list-new"]')) &&
                  window.pi) {
                const [version, workspace, sessions] = await Promise.all([
                  window.pi.version(),
                  window.pi.workspace(),
                  window.pi.client.listThreads(),
                ]);
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                return {
                  version, workspace,
                  sessionCount: Array.isArray(sessions) ? sessions.length : -1,
                  nodeExposed: typeof window.require !== "undefined" || typeof window.process !== "undefined",
                  errorBanner: Boolean(document.querySelector('[role="alert"], .aui-message-error-root')),
                };
              }
              await new Promise(resolve => setTimeout(resolve, 100));
            }
            throw new Error("Visible composer, new-chat control, or preload API did not appear");
          })()
        `) as { version: string; workspace: string; sessionCount: number; nodeExposed: boolean; errorBanner: boolean };
        console.log("SMOKE_STATE", JSON.stringify(state));
        if (state.version !== expectedVersion) throw new Error("Packaged app version/real IPC mismatch");
        if (state.workspace !== expectedWorkspace) throw new Error("Workspace IPC did not resolve the isolated directory");
        if (state.sessionCount !== 0) throw new Error("Smoke profile is not clean");
        if (state.nodeExposed || state.errorBanner) throw new Error("Renderer security or startup error");
        console.log("SMOKE_OK");
      } finally {
        // Preserve the actual rendered page even if a behavioral check fails.
        const res = (await client.send("Page.captureScreenshot", { format: "png" })) as { data?: string };
        if (!res.data) throw new Error("CDP did not return screenshot data");
        const { writeFileSync } = await import("node:fs");
        writeFileSync(arg, Buffer.from(res.data, "base64"));
        console.log(`SCREENSHOT ${arg}`);
      }
    } else if (action === "screenshot") {
      await client.evaluate(`
        (function() {
          window.scrollTo(0, document.body.scrollHeight);
          for (const el of document.querySelectorAll('*')) {
            if (el.scrollHeight > el.clientHeight + 50) el.scrollTop = el.scrollHeight;
          }
          return "scrolled";
        })()
      `);
      const res = (await client.send("Page.captureScreenshot", { format: "png" })) as { data?: string };
      if (!arg) throw new Error('"screenshot" requires an output path');
      if (!res.data) throw new Error("CDP did not return screenshot data");
      const { writeFileSync } = await import("node:fs");
      writeFileSync(arg, Buffer.from(res.data, "base64"));
      console.log(`SCREENSHOT ${arg}`);
    } else if (action === "chat") {
      if (!arg) throw new Error('"chat" requires a message argument');
      const outputPath = process.argv[5];
      if (!outputPath) throw new Error('"chat" requires an output screenshot path');
      const before = String(await client.evaluate("document.body.innerText"));
      const beforeAssistantCount = Number(
        await client.evaluate(`document.querySelectorAll('[data-slot="aui_assistant-message-root"]').length`),
      );
      const sent = await submit(client, arg);
      if (sent !== "SENT") throw new Error(`Message submission failed: ${String(sent)}`);
      const submitted = await client.evaluate(`
         (async function() {
           const deadline = Date.now() + 5000;
           while (Date.now() < deadline) {
             const textarea = document.querySelector('textarea[aria-label="Message input"]');
             if (textarea && textarea.value === "") return true;
             await new Promise((resolve) => setTimeout(resolve, 100));
           }
           return false;
         })()
      `);
      if (submitted !== true) throw new Error("Composer did not clear after submission");
      const deadline = Date.now() + 60000;
      let observedStreaming = false;
      let verifiedReply = false;
      while (Date.now() < deadline) {
        const state = await client.evaluate(`
           (() => ({
             streaming: Boolean(document.querySelector('.aui-composer-cancel')),
             body: document.body.innerText,
             errors: document.querySelectorAll('[role="alert"], .aui-message-error-root').length,
            assistantCount: document.querySelectorAll('[data-slot="aui_assistant-message-root"]').length,
           }))()
        `) as { streaming: boolean; body: string; errors: number; assistantCount: number };
        observedStreaming ||= state.streaming;
        if (!state.streaming && observedStreaming) {
          if (state.errors > 0) throw new Error("Packaged chat rendered an error");
          if (state.body === before || !state.body.includes(arg) || state.assistantCount <= beforeAssistantCount) {
            throw new Error("Packaged chat produced no visible assistant reply");
          }
          verifiedReply = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!verifiedReply) throw new Error("Packaged chat did not become idle with a reply within 60000ms");
      const screenshot = (await client.send("Page.captureScreenshot", { format: "png" })) as { data?: string };
      if (!screenshot.data) throw new Error("CDP did not return screenshot data");
      const { writeFileSync } = await import("node:fs");
      writeFileSync(outputPath, Buffer.from(screenshot.data, "base64"));
      console.log(`CHAT_OK SCREENSHOT ${outputPath}`);
    }
  } finally {
    ws.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((err) => {
  console.error("ERROR", err.message);
  process.exit(1);
});
