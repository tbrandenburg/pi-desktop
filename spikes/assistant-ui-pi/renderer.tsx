import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AssistantRuntimeProvider, AuiIf, ComposerPrimitive, MessagePrimitive,
  ThreadListItemPrimitive, ThreadListPrimitive, ThreadPrimitive,
  useAuiState, type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { MarkdownTextPrimitive } from "@assistant-ui/react-markdown";
import {
  responseForRequest, usePiRuntime, usePiRuntimeExtras, usePiSession,
  type PiClient, type PiHostUiRequest, type PiHostUiResponse, type PiModelInfo,
} from "@assistant-ui/react-pi";
import "./style.css";

declare global {
  interface Window { pi: { client: PiClient; workspace(): Promise<string> } }
}
const client = window.pi.client;

function App() {
  const [workspace, setWorkspace] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { void window.pi.workspace().then(setWorkspace).catch((e) => setError(String(e))); }, []);
  const runtime = usePiRuntime({ client, onError: (e) => setError(String(e)) });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <header><strong>Pi Desktop</strong><span>{workspace || "Loading workspace…"}</span></header>
      {error && <p role="alert">{error}</p>}
      <div className="layout">
        <aside>
          <ThreadListPrimitive.Root>
            <ThreadListPrimitive.New>New chat</ThreadListPrimitive.New>
            <ThreadListPrimitive.Items components={{ ThreadListItem: ThreadItem }} />
          </ThreadListPrimitive.Root>
        </aside>
        <ThreadPrimitive.Root className="thread">
          <ThreadPrimitive.Viewport className="viewport">
            <AuiIf condition={(s) => s.thread.isEmpty}><h2>How can I help?</h2></AuiIf>
            <ThreadPrimitive.Messages>{() => <Message />}</ThreadPrimitive.Messages>
          </ThreadPrimitive.Viewport>
          <HostUi />
          <ComposerPrimitive.Root className="composer">
            <ComposerPrimitive.Input placeholder="Send a message…" aria-label="Message" />
            <div className="actions">
              <ModelPicker reportError={setError} />
              <ComposerPrimitive.Send>Send</ComposerPrimitive.Send>
              <AuiIf condition={(s) => s.thread.isRunning}>
                <ComposerPrimitive.Cancel>Stop</ComposerPrimitive.Cancel>
              </AuiIf>
            </div>
          </ComposerPrimitive.Root>
        </ThreadPrimitive.Root>
      </div>
    </AssistantRuntimeProvider>
  );
}

function ThreadItem() {
  return <ThreadListItemPrimitive.Root>
    <ThreadListItemPrimitive.Trigger><ThreadListItemPrimitive.Title fallback="New chat" /></ThreadListItemPrimitive.Trigger>
  </ThreadListItemPrimitive.Root>;
}
function Markdown() { return <MarkdownTextPrimitive />; }
function Tool({ toolName, argsText, result, status }: ToolCallMessagePartProps) {
  return <details><summary>{toolName} — {status.type}</summary><pre>{argsText}</pre>
    {result !== undefined && <pre>{JSON.stringify(result, null, 2)}</pre>}
  </details>;
}
function Message() {
  const role = useAuiState((s) => s.message.role);
  return <MessagePrimitive.Root className={"message " + role}>
    <strong>{role === "user" ? "You" : "Pi"}</strong>
    <MessagePrimitive.Parts components={{ Text: Markdown, tools: { Fallback: Tool } }} />
  </MessagePrimitive.Root>;
}
function ModelPicker({ reportError }: { reportError: (error: string) => void }) {
  const session = usePiSession();
  // The draft has synthetic metadata, not a persisted Pi thread ID.
  // Use the same external/remote ID selection as the upstream Pi runtime.
  const threadId = useAuiState((s) => s.threadListItem.externalId ?? s.threadListItem.remoteId);
  const { setModel, status } = usePiRuntimeExtras();
  const [models, setModels] = useState<PiModelInfo[]>([]);
  useEffect(() => {
    let active = true;
    void client.getAvailableModels(threadId ? { threadId } : undefined)
      .then((items) => { if (active) setModels(items); })
      .catch((e) => { if (active) reportError(String(e)); });
    return () => { active = false; };
  }, [threadId, reportError]);
  const selected = session?.config?.provider && session.config.modelId
    ? JSON.stringify([session.config.provider, session.config.modelId]) : "";
  return <select aria-label="Model" value={selected} disabled={status === "running"}
    onChange={(event) => {
      const model = models.find((m) => JSON.stringify([m.provider, m.modelId]) === event.target.value);
      if (model) void setModel({ provider: model.provider, modelId: model.modelId }).catch((e) => reportError(String(e)));
    }}>
    <option value="">Pi default</option>
    {models.map((m) => <option key={JSON.stringify([m.provider, m.modelId])} value={JSON.stringify([m.provider, m.modelId])}>{m.provider}/{m.modelId}</option>)}
  </select>;
}
function HostUi() {
  const { allHostUiRequests, respondToHostUiRequest } = usePiRuntimeExtras();
  const request = allHostUiRequests[0];
  return request ? <Request key={request.id} request={request} respond={respondToHostUiRequest} /> : null;
}
function Request({ request, respond }: { request: PiHostUiRequest; respond: (response: PiHostUiResponse) => Promise<void> }) {
  const [value, setValue] = useState(request.kind === "editor" ? request.prefill ?? "" : "");
  const [error, setError] = useState("");
  const answer = (response: PiHostUiResponse) => { void respond(response).catch((e) => setError(String(e))); };
  return <section className="confirmation" role="dialog" aria-label={request.title}>
    <strong>{request.title}</strong>
    {request.kind === "confirm" ? <>
      <p>{request.message}</p>
      <button onClick={() => answer(responseForRequest(request, false))}>Deny</button>
      <button onClick={() => answer(responseForRequest(request, true))}>Approve</button>
    </> : <>
      {request.kind === "select" ? request.options.map((option, i) =>
        <button key={i} onClick={() => answer(responseForRequest(request, option))}>{option}</button>)
        : <><textarea aria-label="Answer" value={value} onChange={(e) => setValue(e.target.value)} />
          <button onClick={() => answer(responseForRequest(request, value))}>Submit</button></>}
      <button onClick={() => answer({ requestId: request.id, dismissed: true })}>Dismiss</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
createRoot(document.getElementById("root")!).render(<App />);
