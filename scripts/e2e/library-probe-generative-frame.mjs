import { createWidget } from "generative-frame";

// A candidate renderer only. All tool execution remains with the real #360 host.
export function mount(container, options) {
  const widget = createWidget({
    container, opaqueOrigin: true, animate: false, maxHeight: 800, readyTimeoutMs: 6000,
    context: { platform: "desktop", displayMode: "inline", theme: "dark" },
    csp: "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; worker-src 'none'",
    onCallTool: ({ name, arguments: args }) => options.callTool(name, args ?? {}),
    onOpenLink: () => { throw Error("Tool not available"); },
    onError: error => options.report(String(error.message ?? error.code ?? "Widget failed")),
  });
  widget.write(options.html);
  const completion = widget.end();
  return { ready: Promise.all([widget.ready, completion]), dispose: () => widget.dispose() };
}
