// Test-only OpenAI-compatible provider. The application still uses real Pi HTTP,
// auth, SSE parsing, tool dispatch, persistence, preload and assistant-ui.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export async function startFixture() {
  const requests = [];
  const failures = [];
  let release;
  let releaseLiveUi;
  const liveUiGate = new Promise(resolve => { releaseLiveUi = resolve; });
  let cancelled = false;
  const gate = new Promise(resolve => { release = resolve; });
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/v1/chat/completions");
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const extension = body.model === "extension-only-model";
      assert.equal(body.model, extension ? "extension-only-model" : "fixture-model");
      assert.equal(req.headers.authorization, extension ? "Bearer fixture-extension-key" : "Bearer fixture-key", "Pi must resolve the selected provider credential");
      if (!extension) assert.equal(req.headers["x-fixture-key"], "fixture-key", "Pi must resolve the provider-local custom header");
      assert.equal(body.stream, true);
      requests.push(body);
      const last = body.messages.at(-1);
      const content = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
      const demo = content.includes("Show me a small Python example for reading a JSON file.");
      assert.equal(extension, demo || content.includes("E2E_EXTENSION_PROVIDER"), "Only the explicit extension-model turn may use the extension provider");
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.flushHeaders();
      const chunk = (delta, finish_reason = null) => {
        if (!res.destroyed) res.write("data: " + JSON.stringify({
          id: "fixture-" + requests.length, object: "chat.completion.chunk", created: 1,
          model: body.model, choices: [{ index: 0, delta, finish_reason }],
        }) + "\n\n");
      };
      const finish = (reason = "stop") => {
        chunk({}, reason);
        if (!res.destroyed) res.end("data: [DONE]\n\n");
      };
      chunk({ role: "assistant", content: "" });
      if (content.includes("E2E_NATIVE_APP")) {
        chunk({ content: "Native app verified." });
        finish();
      } else if (demo) {
        chunk({ content: "Here's a simple example using Python's built-in `json` module:\n\n```python\nimport json\n\nwith open(\"config.json\", encoding=\"utf-8\") as file:\n    config = json.load(file)\n\nprint(config)\n```\n\n**How it works**\n\n- `open()` reads the file using UTF-8 encoding.\n- `json.load()` converts JSON into Python objects.\n- The `with` block closes the file automatically.\n\nNo third-party packages are needed." });
        finish();
      } else if (content.includes("E2E_EXTENSION_PROVIDER")) {
        assert(extension, "Extension-only prompt must use the extension model");
        chunk({ content: content.includes("E2E_EXTENSION_PROVIDER_FIRST") ? "Extension-only first reply verified." : "Extension-only model switch verified." });
        finish();
      } else if (last.role === "tool" && last.tool_call_id?.startsWith("live-ui-")) {
        assert.match(content, /Live UI (contribution updated|reset)/);
        if (last.tool_call_id.startsWith("live-ui-create-")) await liveUiGate;
        chunk({ content: "Live UI " + last.tool_call_id.split("-")[2] + " verified." });
        finish();
      } else if (content.includes("E2E_LIVE_UI_")) {
        assert(body.tools.some(t => t.function?.name === "live_ui"), "Live UI must be declared by the real Pi session");
        const match = content.match(/E2E_LIVE_UI_(CREATE|MOVE|STATUS|PROMPT|RESET)/);
        assert(match);
        const operation = match[1].toLowerCase();
        const args = {
          create: { operation: "widget", id: "project", title: "Agent dashboard", location: "right-sidebar", lines: ["Live build result"] },
          move: { operation: "widget", id: "project", title: "Agent dashboard", location: "header", lines: ["Moved live result"] },
          status: { operation: "status", id: "git", text: "Agent status ready" },
          prompt: { operation: "prompt", id: "review", label: "Agent review", text: "Review this project." },
          reset: { operation: "reset" },
        }[operation];
        chunk({ tool_calls: [{ index: 0, id: "live-ui-" + operation + "-" + requests.length, type: "function",
          function: { name: "live_ui", arguments: JSON.stringify(args) } }] });
        finish("tool_calls");
      } else if (last.role === "tool" && content.includes("mcp-fixture-")) {
        const match = content.match(/mcp-fixture-(echo|direct|deferred)-ok/);
        assert(match, "MCP server must return its actual fixture result");
        chunk({ content: "MCP " + match[1] + " verified." });
        finish();
      } else if (last.role === "tool" && content.includes("only available to its app")) {
        assert(!content.includes("mcp-app-bump-"), "An app-only tool must not run for the model");
        chunk({ content: "Hidden tool blocked." });
        finish();
      } else if (last.role === "tool" && content.includes("mcp-app-show-ok")) {
        // Tool declarations legitimately mention the schema key; check data everywhere and field names in conversation turns.
        const wire = JSON.stringify(body), turns = JSON.stringify(body.messages);
        for (const sentinel of ["APP_ONLY_SECRET_7f3a", "PRIVATE_META_SENTINEL_91c2", "ui://", "resourceUri"]) {
          assert(!wire.includes(sentinel), "Private MCP App data reached the model: " + sentinel);
        }
        for (const field of ["_meta", "structuredContent"]) assert(!turns.includes(field), "Private MCP App field reached the model: " + field);
        chunk({ content: "MCP app " + content.match(/ui-(yes|no)(:broken)?/).slice(1).filter(Boolean).join("") + " verified." });
        finish();
      } else if (last.role === "tool" && body.messages.at(-2)?.tool_calls?.some(t => t.function?.name === "tool_search")) {
        assert.match(content, /mcp__proof__deferred/, "Native tool_search must discover the deferred MCP tool");
        assert(body.tools.some(t => t.function?.name === "mcp__proof__deferred"), "Deferred MCP tool must now be declared");
        chunk({ tool_calls: [{ index: 0, id: "mcp-" + requests.length, type: "function",
          function: { name: "mcp__proof__deferred", arguments: "{}" } }] });
        finish("tool_calls");
      } else if (last.role === "tool") {
        assert.match(content, /fixture-(allowed|denied)/);
        chunk({ content: content.includes("fixture-denied") ? "Denial recorded." : "Approval recorded." });
        finish();
      } else if (content.includes("E2E_STREAM")) {
        chunk({ content: "Streaming fixture" });
        await gate;
        chunk({ content: " complete.\n\n**Verified markdown**" });
        finish();
      } else if (content.includes("E2E_APPROVE") || content.includes("E2E_DENY")) {
        assert(body.tools.some(t => t.function?.name === "proof_confirm"), "Fixture extension must be loaded by Pi");
        chunk({ tool_calls: [{ index: 0, id: "proof-" + requests.length, type: "function",
          function: { name: "proof_confirm", arguments: "{}" } }] });
        finish("tool_calls");
      } else if (content.includes("E2E_MCP_APP_HIDDEN")) {
        assert(body.tools.some(t => t.function?.name === "codemode"), "Codemode must be declared for the app-only tool probe");
        chunk({ tool_calls: [{ index: 0, id: "mcp-hidden-" + requests.length, type: "function",
          function: { name: "codemode", arguments: JSON.stringify({ code: "console.log(JSON.stringify(await tools.mcp__appdemo__bump({})))" }) } }] });
        finish("tool_calls");
      } else if (content.includes("E2E_MCP_APP")) {
        const names = body.tools.map(t => t.function?.name);
        const tool = content.includes("E2E_MCP_APP_BROKEN") ? "broken" : "show";
        assert(names.includes("mcp__appdemo__" + tool), "The app's model-visible tool must be declared");
        assert(!names.some(name => /__(bump|model_only)$/.test(name)), "Only the explicitly exposed tool may be declared");
        chunk({ tool_calls: [{ index: 0, id: "mcp-app-" + requests.length, type: "function",
          function: { name: "mcp__appdemo__" + tool, arguments: "{}" } }] });
        finish("tool_calls");
      } else if (content.includes("E2E_MCP_")) {
        const names = body.tools.map(t => t.function?.name);
        const codemode = content.includes("E2E_MCP_CODEMODE");
        const deferred = content.includes("E2E_MCP_DEFERRED");
        const name = codemode ? "codemode" : deferred ? "tool_search" : "mcp__proof__direct";
        assert(names.includes(name), "Native MCP entry point must be declared: " + name);
        assert(!names.includes("mcp__proof__echo"), "Default codemode exposure must not declare the raw tool");
        const args = codemode ? {
          code: 'const matches = await searchTools("echo fixture", {namespace: "mcp__proof"}); if (!matches.some(t => t.name === "mcp__proof__echo")) throw Error("Missing MCP tool"); console.log(JSON.stringify(await tools.mcp__proof__echo({})));',
        } : deferred ? { query: "deferred fixture", limit: 1 } : {};
        chunk({ tool_calls: [{ index: 0, id: "mcp-" + requests.length, type: "function",
          function: { name, arguments: JSON.stringify(args) } }] });
        finish("tool_calls");
      } else if (content.includes("E2E_CANCEL")) {
        chunk({ content: "Cancellation fixture partial" });
        // Do not complete naturally: a real cancellation must close the stream.
        res.once("close", () => { cancelled = true; });
      } else if (content.includes("E2E_RESUME")) {
        assert(body.messages.some(m => m.role === "assistant" && JSON.stringify(m.content).includes("Verified markdown")),
          "The reopened conversation must be sent to the provider");
        chunk({ content: "Resumed fixture verified." });
        finish();
      } else if (content.includes("E2E_COMMAND_")) {
        const match = content.match(/E2E_COMMAND_(TEMPLATE|SKILL|PATH|TEXT)/);
        assert(match, "Expected native command expansion or ordinary slash-prefixed input");
        if (match[1] === "TEMPLATE" || match[1] === "SKILL") {
          assert.match(content, /command-argument/, "Native expansion must preserve arguments");
        }
        const actual = typeof last.content === "string" ? last.content : last.content.map(part => part.text).join("");
        if (match[1] === "PATH") assert.equal(actual, "/new/file E2E_COMMAND_PATH");
        if (match[1] === "TEXT") assert.equal(actual, "/reload\nE2E_COMMAND_TEXT");
        chunk({ content: "Command " + match[1] + " verified." });
        finish();
      } else if (content.includes("E2E_FOLLOWUP")) {
        assert(body.messages.some(m => m.role === "assistant" && JSON.stringify(m.content).includes("Verified markdown")));
        chunk({ content: "Follow-up fixture verified." });
        finish();
      } else {
        throw Error("Unexpected synthetic request");
      }
    } catch (error) {
      failures.push(String(error));
      if (!res.headersSent) res.writeHead(400, { "content-type": "application/json" });
      if (!res.destroyed) res.end(JSON.stringify({ error: { message: "Invalid test request" } }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + server.address().port + "/v1",
    requests, failures,
    release, releaseLiveUi,
    async expectCancelled() {
      const deadline = Date.now() + 10000;
      while (!cancelled && Date.now() < deadline) await delay(50);
      assert(cancelled, "Provider socket did not close after cancellation");
    },
    async close() {
      release();
      releaseLiveUi();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
