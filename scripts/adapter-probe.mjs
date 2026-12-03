// Real Pi SDK + published node adapter; only the model's network boundary is a fixture.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const seed = process.argv[2] === "--seed";
const root = seed ? process.env.PI_CODING_AGENT_DIR : await mkdtemp(join(tmpdir(), "pi-adapter-proof-"));
assert(root);
const agentDir = seed ? root : join(root, "agent");
const a = seed ? process.env.PI_POC_WORKSPACE : join(root, "workspace-a");
const b = seed ? join(root, "other-workspace") : join(root, "workspace-b");
assert(a);
await Promise.all([agentDir, a, b].map((path) => mkdir(path, { recursive: true })));
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = "1";
if (!seed) {
  process.env.HOME = root;
  process.env.XDG_CONFIG_HOME = join(root, "config");
  process.env.XDG_CACHE_HOME = join(root, "cache");
  process.env.XDG_DATA_HOME = join(root, "data");
}
const { SessionManager, ModelRuntime, DefaultResourceLoader, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
const { createPiNodeClient, getPiThreadSupervisor } = await import("@assistant-ui/react-pi/node");
const { createWorkspaceHandlers } = await import("../src/main/workspace-client.mts");

function seedSession(cwd, title) {
  const session = SessionManager.create(cwd);
  session.appendMessage({ role: "user", content: title, timestamp: Date.now() });
  session.appendSessionInfo(title);
  return session.getSessionId();
}

if (seed) {
  const localId = seedSession(a, "Persisted workspace proof");
  const foreignId = seedSession(b, "Other workspace must not appear");
  await writeFile(join(agentDir, "proof-ids.json"), JSON.stringify({ localId, foreignId }));
} else {
  let supervisor;
  try {
    const foreignId = seedSession(b, "Other workspace");
    const runtime = await ModelRuntime.create({
      authPath: join(agentDir, "auth.json"), modelsPath: null, allowModelNetwork: false,
    });
    let mode = "text";
    const base = () => ({
      role: "assistant", content: [], api: "openai-completions",
      provider: "proof", model: "proof-model",
      usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: "stop", timestamp: Date.now(),
    });
    let aborted = false;
    function fixtureStream(_model, _context, options) {
      const stream = createAssistantMessageEventStream();
      const tool = mode === "tool";
      const cancel = mode === "cancel";
      mode = "text";
      if (cancel) {
        const message = { ...base(), content: [{ type: "text", text: "partial" }] };
        queueMicrotask(() => {
          stream.push({ type: "start", partial: base() });
          stream.push({ type: "text_start", contentIndex: 0, partial: base() });
          stream.push({ type: "text_delta", contentIndex: 0, delta: "partial", partial: message });
        });
        const finish = () => {
          aborted = true;
          const final = { ...message, stopReason: "aborted", errorMessage: "Cancelled by host" };
          stream.push({ type: "error", reason: "aborted", error: final });
          stream.end(final);
        };
        assert(options?.signal, "Pi must forward the abort signal");
        if (options.signal.aborted) finish(); else options.signal.addEventListener("abort", finish, { once: true });
        return stream;
      }
      queueMicrotask(() => {
        const message = base();
        stream.push({ type: "start", partial: message });
        if (tool) {
          const toolCall = { type: "toolCall", id: "proof-call", name: "proof_confirm", arguments: {} };
          const final = { ...message, content: [toolCall], stopReason: "toolUse" };
          stream.push({ type: "toolcall_start", contentIndex: 0, partial: final });
          stream.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial: final });
          stream.push({ type: "done", reason: "toolUse", message: final });
          stream.end(final);
        } else {
          const partial = (text) => ({ ...message, content: [{ type: "text", text }] });
          stream.push({ type: "text_start", contentIndex: 0, partial: partial("") });
          stream.push({ type: "text_delta", contentIndex: 0, delta: "Proof ", partial: partial("Proof ") });
          stream.push({ type: "text_delta", contentIndex: 0, delta: "reply", partial: partial("Proof reply") });
          const final = partial("Proof reply");
          stream.push({ type: "text_end", contentIndex: 0, content: "Proof reply", partial: final });
          stream.push({ type: "done", reason: "stop", message: final });
          stream.end(final);
        }
      });
      return stream;
    }
    runtime.registerProvider("proof", {
      baseUrl: "https://proof.invalid", api: "openai-completions", apiKey: "fixture-not-a-secret",
      streamSimple: fixtureStream,
      models: [{ id: "proof-model", name: "Proof model", reasoning: false, input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }],
    });
    const model = runtime.getModel("proof", "proof-model");
    assert(model);
    const opens = [];
    const approvals = [];
    const client = createPiNodeClient({
      workspacePath: a, agentDir, modelRuntime: runtime, model,
      configureSession: async ({ cwd }) => {
        opens.push(cwd);
        const settingsManager = SettingsManager.inMemory();
        const resourceLoader = new DefaultResourceLoader({
          cwd, agentDir, settingsManager, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
          extensionFactories: [(pi) => pi.registerTool({
            name: "proof_confirm", label: "Proof confirmation", description: "Ask before returning a value",
            parameters: { type: "object", properties: {} },
            execute: async (_callId, _params, _signal, _update, ctx) => {
              const allowed = await ctx.ui.confirm("Proof approval", "Allow fixture tool?");
              approvals.push(allowed);
              return { content: [{ type: "text", text: allowed ? "allowed" : "denied" }], details: {} };
            },
          })],
        });
        await resourceLoader.reload();
        return { settingsManager, resourceLoader };
      },
    });
    supervisor = getPiThreadSupervisor();
    const another = createPiNodeClient({ workspacePath: b });
    const { handlers: scoped } = createWorkspaceHandlers(client, a);
    assert.equal(getPiThreadSupervisor(), supervisor, "process singleton");
    assert.deepEqual((await client.listThreads()).map((t) => t.id), []);
    assert.deepEqual((await another.listThreads()).map((t) => t.id), [foreignId]);
    // Deliberate upstream behavior: the host must authorize IDs separately.
    assert.equal((await client.getThread(foreignId)).metadata.workspacePath, b);
    await assert.rejects(scoped.getThread(foreignId), /Thread not in selected workspace/);
    await assert.rejects(scoped.renameThread(foreignId, "wrong"), /Thread not in selected workspace/);
    await assert.rejects(scoped.listThreads({ workspacePath: b }), /Workspace not selected/);

    const snapshot = await scoped.createThread();
    const threadId = snapshot.metadata.id;
    assert.equal(snapshot.metadata.workspacePath, a);
    assert.deepEqual(opens, [a]);
    assert((await client.getAvailableModels({ threadId })).some((m) => m.provider === "proof" && m.modelId === "proof-model"));
    const events = [];
    const until = async (predicate, label) => {
      const deadline = Date.now() + 15000;
      while (!predicate()) {
        if (Date.now() >= deadline) throw new Error("Timed out: " + label + "; events: " + events.map((e) => e.type).join(", "));
        await delay(25);
      }
    };
    const stop = client.subscribe(threadId, (event) => events.push(event));
    try {
      await until(() => events.some((e) => e.type === "snapshot"), "initial snapshot");
      await client.sendMessage(threadId, { content: "Say hello" });
      await until(() => events.some((e) => e.type === "agent_end"), "first turn");
      const reply = await client.getThread(threadId);
      assert(reply.messages.some((m) => m.role === "assistant" && JSON.stringify(m.content).includes("Proof reply")));
      assert(events.some((e) => e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta"));
      events.length = 0;
      mode = "tool";
      await client.sendMessage(threadId, { content: "Use the confirmation tool" });
      await until(() => events.some((e) => e.type === "extension_ui_request"), "tool approval");
      const request = events.find((e) => e.type === "extension_ui_request").request;
      assert.equal(request.kind, "confirm");
      assert.deepEqual(approvals, [], "tool must wait for host response");
      await client.respondToHostUiRequest(threadId, { requestId: request.id, confirmed: false });
      await until(() => events.some((e) => e.type === "agent_end"), "denied tool turn");
      assert.deepEqual(approvals, [false]);
      assert(events.some((e) => e.type === "tool_execution_end"));
      assert((await client.getThread(threadId)).messages.some((m) => m.role === "toolResult" && JSON.stringify(m.content).includes("denied")));
      assert.deepEqual((await another.listThreads()).map((t) => t.id), [foreignId]);
      events.length = 0;
      mode = "cancel";
      await scoped.sendMessage(threadId, { content: "Cancel this stream" });
      await until(() => events.some(e => e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta"), "partial stream");
      await scoped.cancelRun(threadId);
      await until(() => events.some(e => e.type === "agent_end"), "cancelled stream");
      assert(aborted, "cancelRun must abort the provider stream");
    } finally { stop(); await client.cancelRun(threadId); }

    await supervisor.dispose();
    const cold = await client.getThread(threadId);
    assert.equal(cold.metadata.workspacePath, a);
    assert(cold.messages.some((m) => m.role === "assistant" && JSON.stringify(m.content).includes("Proof reply")));
    console.log("Node adapter proof passed: real SDK, fixture streaming, tool confirmation/denial, workspace listing and cold recovery.");
  } finally {
    await supervisor?.dispose();
    await rm(root, { recursive: true, force: true });
  }
}
