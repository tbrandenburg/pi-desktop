# Native app library comparison (disposable research)

Stacked on #360 at `fcbcad3ab880cf5a2c13d82e0784a0325602b099`. Do not merge this evaluation branch as-is.

## Question

Can a maintained library replace the frame/rendering and MCP Apps view-to-host code without relaxing the packaged Electron renderer's CSP, changing its origin, enabling network/shim dependencies or expanding guest permissions?

Two exact direct dependency candidates (resolved transitive lock and audit recorded in CI, not shipped):

- [generative-frame 0.0.13](https://github.com/assistant-ui/assistant-ui/tree/generative-frame%400.0.13/packages/generative-frame): `createWidget`, `opaqueOrigin: true`, explicit strict CSP, external links refused, no additional app callbacks. Source uses an inline bootstrap in a sandboxed srcdoc; existing renderer `script-src 'self'` may block it because srcdoc inherits parent CSP. No relaxation to get it working.
- [@modelcontextprotocol/ext-apps 2.1.0 AppBridge](https://github.com/modelcontextprotocol/ext-apps/tree/v2.1.0): official host protocol with null MCP client and manual authorized callback. Uses the existing custom-scheme document, so not a replacement for frame serving. PostMessageTransport validates source; exact origin/navigation checks, error logging, cancellation and authorization would need separate review before adoption.

## Method

The comparison-only workflow packs the unchanged #360 application, resolves dependencies in a temporary directory, runs npm ci against that generated test lock, audits the separate candidate graph and bundles candidates for Playwright. Production npm ci, audit and all normal CI remain unchanged. No candidate code, fixture, extra preload method or runtime dependency is shipped.

The normal native app acceptance script runs its existing checks. Only in the isolated comparison job, after removal/restoration and a subsequent conversation turn, the trusted test harness mounts each candidate in the same actual packaged renderer next to the original (temporarily visually hidden) app. The original HTML and real session-scoped native handler lease are reused; the candidate does not invoke Pi tools directly. Playwright injects the trusted library bundle into the parent for evaluation, **not** guest code or CSP bypass. The guest still has the actual packaged parent CSP and iframe restrictions.

For each candidate, record initialization, original fixture handshake, opaque-origin/parent/Node isolation, real handler delta, unauthorized handler denial, explicit connect-src violation, disposal, screenshot and diagnostics. The existing native app E2E then verifies lease deletion. This is a compatibility gate, not evidence that an integrated replacement has passed its full lifecycle/security suite. A failing candidate is recorded as NOT_COMPATIBLE; neither passing fails the comparison job. Both candidate outcomes are independent of normal production CI.

Artifacts: `library-comparison/results.json`, candidate screenshots, separate generated lock, dependency count, audit and minified browser bundle sizes. Full baseline screenshots remain available. No claimed LOC savings until a candidate passes and an actual replacement diff can be measured. No official SDK guest interoperability claim from the existing raw-wire fixture; verify an SDK-built View in the integration follow-up if warranted.

## First CI evidence (48985286904)

Baseline CI and Live Kilo E2E passed. The separate comparison failed: generative-frame (44,055 browser bundle bytes) was blocked by inherited `script-src 'self'`; AppBridge (208,203 bytes) rendered the HTML but initialization stalled with an unsafe-eval renderer error. The isolated candidate graph contained 18 packages and npm audit reported zero vulnerabilities. The next comparison disables Zod 4.6.7 JIT via its public `config({ jitless: true })` before SDK schema construction; this is a compatibility hypothesis, not a confirmed fix. It preserves CSP and all existing assertions. Capture bridge and page-error diagnostics to distinguish any remaining SDK issue.

## Decision criteria

1. Preserve all existing security boundaries (especially parent script-src, no network/links, exact session/lease ownership), native trust and package allowlist.
2. Prefer actual library reuse that deletes handwritten production code without adding a parallel renderer/runtime. If generative-frame fails due to inherited CSP, do not add a wrapper or loosen CSP just to adopt it.
3. If only AppBridge works, consider retaining the small Electron frame server and replacing custom JSON-RPC code after evaluating the SDK dependency and logging/permissions footprint.
4. Only then change #360's implementation, rerun full packaged acceptance (including SDK-built guest), inspect screenshots and compare production LOC and audited dependency graph.
5. Keep #358's transport/authorization upstream blockers separate. A view library cannot resolve Pi tool authorization or exact MCP result correlation.

The comparison branch is not production-ready and must be discarded or replaced by a reviewed, focused refactor. Local dependency resolution is unavailable in the connector/container environment (registry DNS); actual verification is via GitHub CI.
