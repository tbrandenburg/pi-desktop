// Test-only MCP stdio server. No network or credentials.
import { createInterface } from "node:readline";

const tools = ["echo", "direct", "deferred"].map(name => ({
  name,
  description: "Return the synthetic " + name + " fixture result",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
}));

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  if (!Object.hasOwn(request, "id")) continue; // Notifications have no reply.
  const reply = { jsonrpc: "2.0", id: request.id };
  if (request.method === "initialize") {
    reply.result = {
      protocolVersion: request.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "desktop-mcp-proof", version: "1.0.0" },
    };
  } else if (request.method === "tools/list") {
    reply.result = { tools };
  } else if (request.method === "tools/call" && tools.some(tool => tool.name === request.params.name)) {
    reply.result = { content: [{ type: "text", text: "mcp-fixture-" + request.params.name + "-ok" }] };
  } else if (request.method === "ping") {
    reply.result = {};
  } else {
    reply.error = { code: -32601, message: "Method not found" };
  }
  process.stdout.write(JSON.stringify(reply) + "\n");
}
