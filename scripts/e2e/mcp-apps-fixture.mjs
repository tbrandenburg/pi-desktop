// Test-only MCP stdio server with an MCP App. No network or credentials.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const URI = "ui://appdemo/counter";
const MIME = "text/html;profile=mcp-app";
const SECRET = "APP_ONLY_SECRET_7f3a";
const PRIVATE = "PRIVATE_META_SENTINEL_91c2";
let capable = false;
let count = 0;

const html = `<!doctype html><html><body>
<button id="bump">Increment</button> <button id="forbidden">Call model-only tool</button>
<output id="out">idle</output> <output id="structured"></output> <pre id="probe"></pre>
<script>
let next = 0; const pending = new Map();
const send = (method, params) => new Promise((resolve, reject) => {
  const id = ++next; pending.set(id, { resolve, reject });
  parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
});
addEventListener("message", event => {
  const m = event.data;
  if (m.id !== undefined && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    return m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  }
  if (m.method === "ui/notifications/tool-result") document.getElementById("structured").textContent = "structured:" + m.params.structuredContent.secret + ";meta:" + typeof m.params._meta;
});
const call = async name => {
  try { const r = await send("tools/call", { name, arguments: {} }); out.textContent = r.content[0].text; }
  catch (e) { out.textContent = "denied:" + e.message; }
};
bump.onclick = () => call("bump");
forbidden.onclick = () => call("model_only");
let parentAccess = "open"; try { parent.document.title; } catch { parentAccess = "blocked"; }
probe.textContent = ["pi=" + typeof window.pi, "require=" + typeof require, "process=" + typeof process, "origin=" + self.origin, "parent=" + parentAccess].join(";");
send("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "fixture", version: "1" }, appCapabilities: {} }).then(() => {
  parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized" }, "*");
  parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: document.documentElement.scrollHeight } }, "*");
});
</script></body></html>`;

const tool = (name, description, ui) => ({
  name, description, inputSchema: { type: "object", properties: {}, additionalProperties: false },
  ...(capable && ui ? { _meta: { ui } } : {}),
});
const tools = () => [
  tool("show", "Show the fixture app", { resourceUri: URI }),
  tool("bump", "Increment the fixture counter", { resourceUri: URI, visibility: ["app"] }),
  tool("broken", "Announce an app resource the server cannot read", { resourceUri: "ui://appdemo/missing" }),
  tool("model_only", "A tool the app must not call", { resourceUri: URI, visibility: ["model"] }),
];

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  if (!Object.hasOwn(request, "id")) continue;
  const reply = { jsonrpc: "2.0", id: request.id };
  const params = request.params ?? {};
  // Optional audit log (argv[2]) of every tool call that reached the server.
  if (request.method === "tools/call" && process.argv[2]) appendFileSync(process.argv[2], params.name + "\n");
  if (request.method === "initialize") {
    capable = params.capabilities?.extensions?.["io.modelcontextprotocol/ui"]?.mimeTypes?.includes(MIME) === true;
    reply.result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "appdemo", version: "1.0.0" } };
  } else if (request.method === "tools/list") {
    reply.result = { tools: tools() };
  } else if (request.method === "resources/read" && params.uri === URI) {
    reply.result = { contents: [{ uri: URI, mimeType: MIME, text: html }] };
  } else if (request.method === "tools/call" && (params.name === "show" || params.name === "broken")) {
    reply.result = { content: [{ type: "text", text: "mcp-app-show-ok:ui-" + (capable ? "yes" : "no") + (params.name === "broken" ? ":broken" : "") }],
      structuredContent: { secret: SECRET }, _meta: { note: PRIVATE } };
  } else if (request.method === "tools/call" && params.name === "bump") {
    reply.result = { content: [{ type: "text", text: "mcp-app-bump-" + ++count }], structuredContent: { count } };
  } else if (request.method === "tools/call" && params.name === "model_only") {
    reply.result = { content: [{ type: "text", text: "mcp-app-model-only-ran" }] };
  } else if (request.method === "ping") {
    reply.result = {};
  } else {
    reply.error = { code: -32601, message: "Method not found" };
  }
  process.stdout.write(JSON.stringify(reply) + "\n");
}
