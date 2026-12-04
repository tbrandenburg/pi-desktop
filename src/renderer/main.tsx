import { createContext, useContext, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AssistantRuntimeProvider, useAui, useAuiState } from "@assistant-ui/react";
import {
  responseForRequest, usePiRuntime, usePiRuntimeExtras, usePiSession,
  type PiClient, type PiHostUiRequest, type PiHostUiResponse, type PiModelInfo,
} from "@assistant-ui/react-pi";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { ThreadList } from "@/components/assistant-ui/elements/thread-list.aui";
import {
  ModelSelectorRoot, ModelSelectorTrigger, ModelSelectorValue, ModelSelectorContent,
} from "@/components/assistant-ui/elements/model-selector";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ApiKeyDialog } from "./api-key-dialog";
import type { ApiKeyMenuBridge } from "../shared/api-keys.js";
import "./styles.css";

declare global {
  interface Window { pi: ApiKeyMenuBridge & { client: PiClient; workspace(): Promise<string>; version(): Promise<string> } }
}
const client = window.pi.client;
const threadComponents = { ComposerExtra: ModelPicker };
const AuthRevision = createContext(0);

function App() {
  const [authRevision, setAuthRevision] = useState(0);
  const [workspace, setWorkspace] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { void window.pi.workspace().then(setWorkspace).catch(e => setError(String(e))); }, []);
  const runtime = usePiRuntime({ client, onError: e => setError(String(e)) });
  return (
    <AuthRevision.Provider value={authRevision}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TooltipProvider>
          <div className="flex h-dvh flex-col">
            <header className="flex items-center gap-3 border-b px-4 py-2 text-sm">
              <strong>pi-desktop</strong>
              <span className="min-w-0 truncate text-muted-foreground" title={workspace}>{workspace || "Loading workspace…"}</span>
            </header>
            {error && <div role="alert" className="flex items-center justify-between gap-2 border-b p-2 text-destructive">
              <span>{error}</span><Button variant="ghost" size="sm" onClick={() => setError("")}>Dismiss</Button>
            </div>}
            <div className="flex min-h-0 flex-1">
              <aside className="w-64 shrink-0 overflow-auto border-r p-2"><ThreadList /></aside>
              <main className="flex min-w-0 flex-1 flex-col">
                <div className="min-h-0 flex-1"><Thread components={threadComponents} /></div>
                <HostUi />
              </main>
            </div>
          </div>
          <ApiKeyDialog onChanged={() => setAuthRevision(value => value + 1)} />
        </TooltipProvider>
      </AssistantRuntimeProvider>
    </AuthRevision.Provider>
  );
}

function ModelPicker() {
  const aui = useAui();
  const session = usePiSession();
  const threadId = useAuiState(s => s.threadListItem.externalId ?? s.threadListItem.remoteId);
  const { setModel, setThinkingLevel, status } = usePiRuntimeExtras();
  const [models, setModels] = useState<PiModelInfo[]>([]);
  const authRevision = useContext(AuthRevision);
  const [error, setError] = useState("");
  const key = (m: { provider: string; modelId: string }) => JSON.stringify([m.provider, m.modelId]);
  useEffect(() => {
    let active = true;
    setError("");
    setModels([]);
    if (!threadId) return;
    void client.getAvailableModels({ threadId })
      .then(items => { if (active) setModels(items); })
      .catch(e => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, [threadId, authRevision]);
  const config = session?.config;
  const selected = config?.provider && config.modelId ? key({ provider: config.provider, modelId: config.modelId }) : "";
  const options = models.map(m => ({
    id: key(m), name: m.name ?? m.modelId, description: m.provider + "/" + m.modelId,
    efforts: m.availableThinkingLevels?.map(level => ({ id: level, name: level })),
  }));
  return <div className="min-w-0">
    <ModelSelectorRoot models={options} value={selected} effort={config?.thinkingLevel}
      onOpenChange={open => {
        // Initialize through assistant-ui's own thread lifecycle so the picker
        // reads Pi's real session registry, including extension providers.
        if (open && !threadId) void aui.threadListItem.initialize().catch(e => setError(String(e)));
      }}
      onValueChange={value => {
        const model = models.find(m => key(m) === value);
        if (model) void setModel({ provider: model.provider, modelId: model.modelId }).catch(e => setError(String(e)));
      }}
      onEffortChange={value => {
        const level = models.find(m => key(m) === selected)?.availableThinkingLevels?.find(l => l === value);
        if (level) void setThinkingLevel(level).catch(e => setError(String(e)));
      }}>
      <ModelSelectorTrigger size="sm" variant="ghost" disabled={status === "running"}>
        <ModelSelectorValue placeholder="Pi default" />
      </ModelSelectorTrigger>
      <ModelSelectorContent searchable />
    </ModelSelectorRoot>
    {error && <p role="alert" className="text-destructive text-xs">{error}</p>}
  </div>;
}

// Tool-associated approvals are handled by assistant-ui's stock ToolFallback.
// Only Pi's free-standing extension questions need this small host surface.
function HostUi() {
  const { hostUiRequests, respondToHostUiRequest } = usePiRuntimeExtras();
  const request = hostUiRequests[0];
  return request ? <Request key={request.id} request={request} respond={respondToHostUiRequest} /> : null;
}
function Request({ request, respond }: { request: PiHostUiRequest; respond: (response: PiHostUiResponse) => Promise<void> }) {
  const [value, setValue] = useState(request.kind === "editor" ? request.prefill ?? "" : "");
  const [error, setError] = useState("");
  const answer = (response: PiHostUiResponse) => { void respond(response).catch((e) => setError(String(e))); };
  return <section className="border-t bg-card p-3" role="dialog" aria-label={request.title}>
    <strong>{request.title}</strong>
    {request.kind === "confirm" ? <>
      <p>{request.message}</p>
      <Button variant="outline" onClick={() => answer(responseForRequest(request, false))}>Deny</Button>
      <Button variant="outline" onClick={() => answer(responseForRequest(request, true))}>Approve</Button>
    </> : <>
      {request.kind === "select" ? request.options.map((option, i) =>
        <Button variant="outline" key={i} onClick={() => answer(responseForRequest(request, option))}>{option}</Button>)
        : <><Textarea aria-label="Answer" value={value} onChange={(e) => setValue(e.target.value)} />
          <Button variant="outline" onClick={() => answer(responseForRequest(request, value))}>Submit</Button></>}
      <Button variant="outline" onClick={() => answer({ requestId: request.id, dismissed: true })}>Dismiss</Button>
    </>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}

// Electron's nativeTheme propagates the effective appearance through Chromium.
const appearance = window.matchMedia("(prefers-color-scheme: dark)");
const applyAppearance = () => document.documentElement.classList.toggle("dark", appearance.matches);
applyAppearance();
appearance.addEventListener("change", applyAppearance);

createRoot(document.getElementById("root")!).render(<App />);
