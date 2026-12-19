// Test-only View using the published MCP Apps SDK, not a handwritten protocol.
import { App, applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
const status = document.getElementById("status");
const refresh = document.getElementById("refresh"), denied = document.getElementById("denied");
let access = "allowed";
try { void parent.document; } catch { access = "blocked"; }
document.getElementById("probe").textContent = "pi=" + typeof window.pi + ";require=" + typeof window.require +
  ";process=" + typeof window.process + ";origin=" + self.origin + ";parent=" + access;
const app = new App({ name: "Official SDK fixture", version: "1" }, {}, { autoResize: false, webMcpBridge: false });
const appearance = ctx => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};
app.addEventListener("hostcontextchanged", appearance);
(async () => {
  await app.connect();
  appearance(app.getHostContext());
  if (!app.getHostCapabilities()?.serverTools) throw Error("missing capability");
  app.sendSizeChanged({ width: document.body.scrollWidth, height: document.body.hasAttribute("data-gallery") ? 620 : 370 });
  status.textContent = "Ready";
  refresh.disabled = false;
  denied.disabled = false;
})().catch(error => { status.textContent = String(error); });
refresh.onclick = async () => {
  const result = await app.callServerTool({ name: "refresh", arguments: { days: Number(document.getElementById("range").value) } });
  document.getElementById("count").textContent = String(result.structuredContent.count);
  status.textContent = "Native handler executed";
};
denied.onclick = async () => {
  try { await app.callServerTool({ name: "unregistered", arguments: {} }); }
  catch (error) { status.textContent = String(error).includes("Tool not available") ? "Tool not available" : String(error); }
};
