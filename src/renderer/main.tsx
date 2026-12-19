import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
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
import type { NativeAppBridge } from "../shared/native-apps.js";
import { missingApiKey } from "./auth-error";
import { applyDesktopTheme } from "./desktop-theme";
import type { ActionLocation, WidgetLocation, DesktopActions, DesktopActionBridge } from "../shared/desktop-actions.js";
import type { ApiKeyMenuBridge } from "../shared/api-keys.js";
import type { McpAppsBridge } from "../shared/mcp-apps.js";
import { McpAppToolFallback, McpAppToolGroup } from "./mcp-apps";
import "./styles.css";
import "./branding/styles.css";

declare global {
  interface Window { pi: ApiKeyMenuBridge & DesktopActionBridge & NativeAppBridge & { client: PiClient; workspace(): Promise<string>; version(): Promise<string>; appName(): Promise<string>; mcpApps?: McpAppsBridge } }
}
const NativeAppView = lazy(() => import("./native-app").then(module => ({ default: module.NativeAppView })));
const client = window.pi.client;
// Optional build-time asset; absent in the official distribution.
const logo = import.meta.glob<string>("./branding/logo.png", { eager: true, query: "?url", import: "default" })["./branding/logo.png"];
// Experimental MCP Apps host glue is mounted only when the main process opted in.
const mcpAppComponents = window.pi.mcpApps ? { ToolFallback: McpAppToolFallback, ToolGroup: McpAppToolGroup } : {};
const threadComponents = { ...mcpAppComponents, ComposerExtra: () => <><ModelPicker /><ExtensionActions location="composer" /><PromptTemplates /></> };
const ActionsUi = createContext<DesktopActions | null>(null);
const AuthUi = createContext<{ revision: number; report: (error: unknown) => boolean }>({ revision: 0, report: () => false });

function App() {
  const [authRevision, setAuthRevision] = useState(0);
  // undefined = closed, null = general setup, string = specific provider.
  const [authTarget, setAuthTarget] = useState<string | null>();
  const [appName, setAppName] = useState("pi-desktop");
  const [workspace, setWorkspace] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { void window.pi.workspace().then(setWorkspace).catch(e => setError(String(e))); }, []);
  useEffect(() => { void window.pi.appName().then(name => { setAppName(name); document.title = name; }).catch(e => setError(String(e))); }, []);
  useEffect(() => window.pi.onManageApiKeys(() => setAuthTarget(null)), []);
  const reportAuthError = useCallback((error: unknown) => {
    if (!missingApiKey(String(error))) return false;
    setError(String(error));
    return true;
  }, []);
  const authError = missingApiKey(error);
  const runtime = usePiRuntime({ client, onError: e => setError(String(e)) });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <DesktopActionsProvider>
      <TooltipProvider>
        <div className="pi-desktop-root flex h-dvh flex-col">
          <header className="pi-desktop-header flex items-center gap-3 border-b px-4 py-2 text-sm">
            {logo && <img className="pi-desktop-logo h-6 w-auto shrink-0" src={logo} alt="" />}
            <strong className="pi-desktop-title">{appName}</strong>
            <span className="min-w-0 truncate text-muted-foreground" title={workspace}>{workspace || "Loading workspace…"}</span>
            <ExtensionActions location="header" />
          </header>
          <ExtensionWidgets location="header" />
          <ExtensionApps location="header" />
          {error && <div role="alert" className="flex items-center justify-between gap-2 border-b p-2 text-destructive">
            <span>{authError ? "Configure an API key to use this model." : error}</span>
            <div className="flex shrink-0 gap-1">
              {authError && <Button variant="outline" size="sm" onClick={() => setAuthTarget(authError.provider ?? null)}>Configure API key</Button>}
              <Button variant="ghost" size="sm" onClick={() => setError("")}>Dismiss</Button>
            </div>
          </div>}
          <div className="flex min-h-0 flex-1">
            <aside className="pi-desktop-sidebar shrink-0 overflow-auto border-r p-2"><ThreadList /><ExtensionActions location="sidebar" /><ExtensionWidgets location="sidebar" /><ExtensionApps location="sidebar" /></aside>
            <main className="pi-desktop-main flex min-w-0 flex-1 flex-col">
              <div className="min-h-0 flex-1"><AuthUi.Provider value={{ revision: authRevision, report: reportAuthError }}><Thread components={threadComponents} /></AuthUi.Provider></div>
              <ExtensionWidgets location="composer" />
              <ExtensionApps location="composer" />
              <HostUi />
            </main>
            <RightSidebar />
          </div>
          <ExtensionWidgets location="footer" />
          <ExtensionApps location="footer" />
          <DesktopFooter />
        </div>
        <ApiKeyDialog target={authTarget} onClose={() => setAuthTarget(undefined)} onChanged={() => {
          setAuthRevision(value => value + 1);
          setError(value => missingApiKey(value) ? "" : value);
        }} />
      </TooltipProvider>
      </DesktopActionsProvider>
    </AssistantRuntimeProvider>
  );
}

function DesktopActionsProvider({ children }: { children: ReactNode }) {
  const threadId = useAuiState(s => s.threadListItem.externalId ?? s.threadListItem.remoteId) ?? null;
  const [snapshot, setSnapshot] = useState<DesktopActions | null>(null);
  useEffect(() => {
    let active = true;
    const receive = (next: DesktopActions) => {
      if (active && next.threadId === threadId) {
        setSnapshot(previous => previous && previous.revision > next.revision ? previous : next);
      }
    };
    const stop = window.pi.onDesktopActions(receive);
    void window.pi.setMenuThread(threadId).then(receive).catch(console.error);
    return () => {
      active = false;
      stop();
      void window.pi.setMenuThread(null).catch(console.error);
    };
  }, [threadId]);
  const current = snapshot?.threadId === threadId ? snapshot : null;
  const theme = current?.theme;
  useLayoutEffect(() => {
    const appearance = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => applyDesktopTheme(theme, appearance.matches);
    apply();
    appearance.addEventListener("change", apply);
    return () => appearance.removeEventListener("change", apply);
  }, [theme]);
  return <ActionsUi.Provider value={current}>{children}</ActionsUi.Provider>;
}

function useExtensionAction(location: ActionLocation) {
  const snapshot = useContext(ActionsUi);
  const [error, setError] = useState("");
  const run = (command: string, widgetId?: string) => {
    if (!snapshot?.threadId) return;
    setError("");
    void window.pi.runExtensionAction({ threadId: snapshot.threadId, revision: snapshot.revision, command, location,
      ...(widgetId === undefined ? {} : { widgetId }) }).catch(() => setError("Could not execute extension command."));
  };
  return { snapshot, error, run };
}

const locationNames: Record<ActionLocation, string> = { sidebar: "Sidebar", composer: "Composer", header: "Header", footer: "Footer", "right-sidebar": "Right sidebar" };
const isSidebar = (location: ActionLocation) => location === "sidebar" || location === "right-sidebar";

function ExtensionActions({ location }: { location: ActionLocation }) {
  const { snapshot, error, run } = useExtensionAction(location);
  const items = snapshot?.items.filter(item => item.location === location) ?? [];
  if (!snapshot?.threadId || !items.length) return null;
  const name = locationNames[location];
  return <section aria-label={name + " extensions"}
    className={isSidebar(location) ? "mt-2 flex flex-col gap-0.5 border-t pt-2" : location === "header" ? "ml-auto shrink-0" : "min-w-0"}>
    {isSidebar(location) ? <>
      <div className="text-muted-foreground px-2.5 text-xs font-medium">Extensions</div>
      {items.map(item => <Button key={item.command} variant="ghost" size="sm" className="justify-start"
        disabled={!item.enabled} title={item.label} onClick={() => run(item.command)}>
        <span className="truncate">{item.label}</span>
      </Button>)}
    </> : <select aria-label={location === "composer" ? "Extension actions" : name + " extension actions"} className="pi-desktop-select"
      value="" disabled={items.every(item => !item.enabled)} onChange={event => run(event.target.value)}>
      <option value="" disabled>Extensions</option>
      {items.map(item => <option key={item.command} value={item.command} disabled={!item.enabled}>{item.label}</option>)}
    </select>}
    {error && <p role="alert" className="text-destructive text-xs">{error}</p>}
  </section>;
}

function PromptTemplates() {
  const snapshot = useContext(ActionsUi);
  const aui = useAui();
  const canInsert = useAuiState(s => s.composer.type === "thread" && s.composer.isEditing
    && s.composer.submission === undefined && !s.thread.isRunning);
  if (!snapshot?.prompts.length) return null;
  return <select aria-label="Prompt templates" className="pi-desktop-select"
    value="" disabled={!canInsert} onChange={event => {
      const prompt = snapshot.prompts.find(item => item.id === event.target.value);
      const composer = aui.composer.getState();
      if (!prompt || !canInsert || composer.type !== "thread" || !composer.isEditing || composer.submission !== undefined) return;
      aui.composer.setText(composer.text ? composer.text + "\n\n" + prompt.text : prompt.text);
    }}>
    <option value="" disabled>Prompts</option>
    {snapshot.prompts.map(prompt => <option key={prompt.id} value={prompt.id}>{prompt.label}</option>)}
  </select>;
}

function ExtensionWidgets({ location }: { location: WidgetLocation }) {
  const { snapshot, error, run } = useExtensionAction(location);
  const widgets = snapshot?.widgets.filter(widget => widget.location === location);
  if (!widgets?.length) return null;
  return <section aria-label={locationNames[location] + " widgets"}
    className={isSidebar(location) ? "mt-2 flex flex-col gap-2 border-t pt-2" : location === "composer" ? "max-h-32 shrink-0 overflow-auto border-t px-3 py-2 flex flex-wrap gap-2" : "max-h-[min(6rem,15vh)] shrink-0 overflow-auto border-y px-3 py-2 flex flex-wrap gap-2"}>
    {widgets.map(widget => {
      const key = snapshot?.threadId + ":" + widget.id;
      const body = <>
        {widget.lines.map((line, index) => <div key={index} className="whitespace-pre-wrap break-words text-muted-foreground">{line}</div>)}
        {!!widget.actions?.length && <div className="mt-1 flex flex-wrap gap-1">
          {widget.actions.map(action => <Button key={action.command} variant="outline" size="sm" className="h-auto min-w-0 whitespace-normal break-words px-2 py-1 text-xs"
            disabled={!action.enabled} onClick={() => run(action.command, widget.id)}>{action.label}</Button>)}
        </div>}
      </>;
      const style = "min-w-0 max-w-full rounded-md border p-2 text-xs";
      return widget.collapsible ? <details key={key} open className={style}>
        <summary className="cursor-pointer font-medium break-words">{widget.title}</summary>{body}
      </details> : <div key={key} className={style}>
        <div className="font-medium break-words">{widget.title}</div>{body}
      </div>;
    })}
    {error && <p role="alert" className="text-destructive text-xs">{error}</p>}
  </section>;
}

// Every existing widget surface mounts the same app component, with a host-owned
// height budget for horizontal strips. No container or SDK load when empty.
function ExtensionApps({ location }: { location: WidgetLocation }) {
  const snapshot = useContext(ActionsUi);
  const apps = snapshot?.apps.filter(app => app.location === location);
  if (!snapshot?.threadId || !apps?.length) return null;
  const threadId = snapshot.threadId;
  return <section aria-label={locationNames[location] + " applications"} data-app-location={location}
    className={isSidebar(location) ? "flex min-w-0 flex-col gap-2" : `flex min-w-0 shrink-0 gap-2 overflow-auto border-y px-3 py-1 ${location === "composer" ? "max-h-[20vh]" : "max-h-[15vh]"}`}>
    <Suspense fallback={<p role="status" className="text-xs">Loading application…</p>}>
      {apps.map(app => <NativeAppView key={threadId + ":" + app.version} threadId={threadId} app={app} />)}
    </Suspense>
  </section>;
}

function RightSidebar() {
  const snapshot = useContext(ActionsUi);
  const [collapsed, setCollapsed] = useState(false);
  if (!snapshot?.items.some(item => item.location === "right-sidebar")
    && !snapshot?.widgets.some(widget => widget.location === "right-sidebar")
    && !snapshot?.apps.some(app => app.location === "right-sidebar")) return null;
  return <aside aria-label="Right sidebar" className={`pi-desktop-right-sidebar min-w-0 shrink-0 overflow-auto border-l p-2 ${collapsed ? "w-auto" : "w-64 max-w-[25%]"}`}>
    <Button variant="ghost" size="sm" aria-expanded={!collapsed}
      aria-label={collapsed ? "Show right sidebar" : "Hide right sidebar"}
      onClick={() => setCollapsed(value => !value)}>{collapsed ? "‹" : "Hide panel ›"}</Button>
    {!collapsed && <><ExtensionActions location="right-sidebar" /><ExtensionWidgets location="right-sidebar" />
      <ExtensionApps location="right-sidebar" /></>}
  </aside>;
}

function DesktopFooter() {
  const snapshot = useContext(ActionsUi);
  if (!snapshot || (!snapshot.statuses.length && !snapshot.items.some(item => item.location === "footer"))) return null;
  return <footer className="pi-desktop-footer flex items-center gap-2 border-t px-3 py-1 text-xs">
    <div aria-label="Extension status" className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto">
      {snapshot.statuses.map(status => <span key={status.id} title={status.text} className="shrink-0 text-muted-foreground">{status.text}</span>)}
    </div>
    <ExtensionActions location="footer" />
  </footer>;
}

function ModelPicker() {
  const aui = useAui();
  const session = usePiSession();
  const threadId = useAuiState(s => s.threadListItem.externalId ?? s.threadListItem.remoteId);
  const { setModel, setThinkingLevel, status } = usePiRuntimeExtras();
  const [models, setModels] = useState<PiModelInfo[]>([]);
  const { revision: authRevision, report: reportAuthError } = useContext(AuthUi);
  const [error, setError] = useState("");
  const key = (m: { provider: string; modelId: string }) => JSON.stringify([m.provider, m.modelId]);
  useEffect(() => {
    let active = true;
    setError("");
    setModels([]);
    if (!threadId) return;
    void client.getAvailableModels({ threadId })
      .then(items => { if (active) setModels(items); })
      .catch(e => { if (active && !reportAuthError(e)) setError(String(e)); });
    return () => { active = false; };
  }, [threadId, authRevision, reportAuthError]);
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
        if (open && !threadId) void aui.threadListItem.initialize().catch(e => {
          if (!reportAuthError(e)) setError(String(e));
        });
      }}
      onValueChange={value => {
        const model = models.find(m => key(m) === value);
        if (model) void setModel({ provider: model.provider, modelId: model.modelId }).catch(e => {
          if (!reportAuthError(e)) setError(String(e));
        });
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
applyDesktopTheme(undefined, appearance.matches);

createRoot(document.getElementById("root")!).render(<App />);
