// This is an evaluation, not a production replacement. The trusted Playwright
// harness mounts candidates against the existing packaged app and real lease.
import assert from "node:assert/strict";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

export async function compareLibraries({ app, page, threadId, url }) {
  const out = resolve("e2e-artifacts/library-comparison");
  const html = await app.evaluate(async ({ net }, url) => {
    const response = await net.fetch(url);
    if (!response.ok) throw Error("Baseline lease not available");
    return response.text();
  }, url);
  const report = [];
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  assert.match(csp, /script-src 'self';/);
  const original = page.locator('[data-slot="native-app-frame"]');
  const before = await original.count();
  assert.equal(before, 1);
  // Hide only the existing frame visually. Its authorized lease stays alive.
  await original.evaluate(el => { el.style.display = "none"; });
  try {
    for (const candidate of ["generative-frame", "app-bridge"]) {
      const file = join(out, candidate + ".js");
      const bundle = await readFile(file, "utf8");
      const result = { candidate, bundleBytes: (await stat(file)).size, status: "NOT_COMPATIBLE", stages: [], diagnostics: [] };
      const diagnostics = [];
      const log = message => {
        if (message.type() === "error" || message.type() === "warning") diagnostics.push(message.text().slice(0, 400));
      };
      const pageError = error => diagnostics.push("Page error: " + String(error.stack ?? error).slice(0, 1000));
      page.on("console", log);
      page.on("pageerror", pageError);
      try {
        // Establish the backend's current synthetic count independently for
        // each candidate, since the same extension may survive remounts.
        const start = await page.evaluate(async ({ threadId, url }) => {
          const value = await window.pi.callNativeAppTool(threadId, url, "refresh", '{"days":7}');
          return value.structuredContent.count;
        }, { threadId, url });
        assert(Number.isInteger(start));
        result.expectedCount = start + 30;
        // Only CI injects trusted library code. Guest CSP/sandbox is NOT bypassed.
        await page.evaluate(bundle + "\nwindow.__comparisonLibrary = NativeAppLibraryProbe;");
        await page.evaluate(({ html, url, threadId }) => {
          const container = document.createElement("div");
          container.id = "library-comparison";
          document.querySelector('[data-slot="native-app-frame"]').after(container);
          window.__comparisonMessages = [];
          window.__comparisonCalls = [];
          window.__comparison = window.__comparisonLibrary.mount(container, {
            html, url,
            report: message => window.__comparisonMessages.push(message),
            callTool: async (name, args) => {
              window.__comparisonCalls.push(name);
              try { return await window.pi.callNativeAppTool(threadId, url, name, JSON.stringify(args)); }
              catch (error) { throw Error(String(error).includes("Tool not available") ? "Tool not available" : "Request failed"); }
            },
          });
          window.__comparisonReady = window.__comparison.ready.then(() => "ready", e => String(e));
        }, { html, url, threadId });
        const outcome = await page.evaluate(() => Promise.race([
          window.__comparisonReady, new Promise(resolve => setTimeout(() => resolve("Ready timeout"), 9000)),
        ]));
        result.stages.push("mount: " + outcome);
        assert.equal(outcome, "ready", "Library could not initialize with the existing renderer CSP");
        const iframe = page.locator("#library-comparison iframe");
        await iframe.waitFor({ timeout: 10000 });
        assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
        const guest = page.frameLocator("#library-comparison iframe");
        await guest.locator("#status").filter({ hasText: /^Ready$/ }).waitFor({ timeout: 10000 });
        assert.equal(await guest.locator("#probe").innerText(), "pi=undefined;require=undefined;process=undefined;origin=null;parent=blocked");
        result.stages.push("original fixture handshake and sandbox isolation");
        await guest.locator("#range").selectOption("30");
        await guest.locator("#refresh").click();
        await guest.locator("#count").filter({ hasText: new RegExp("^" + result.expectedCount + "$") }).waitFor({ timeout: 10000 });
        result.stages.push("real native extension handler returned " + result.expectedCount);
        await page.screenshot({ path: join(out, candidate + "-interaction.png"), animations: "disabled" });
        await guest.locator("#denied").click();
        await guest.locator("#status").filter({ hasText: /Tool not available/ }).waitFor({ timeout: 10000 });
        assert.deepEqual(await page.evaluate(() => window.__comparisonCalls), ["refresh", "unregistered"]);
        result.stages.push("unregistered handler denied");
        const networkBlocked = await guest.locator("body").evaluate(async () => {
          // A DNS failure alone is not evidence of CSP enforcement.
          const violated = new Promise(resolve => {
            document.addEventListener("securitypolicyviolation", event => {
              if (event.effectiveDirective === "connect-src") resolve(true);
            }, { once: true });
          });
          void fetch("https://example.invalid/", { signal: AbortSignal.timeout(2000) }).catch(() => {});
          return Promise.race([violated, new Promise(resolve => setTimeout(() => resolve(false), 3000))]);
        });
        assert.equal(networkBlocked, true);
        result.stages.push("guest network request rejected");
        result.status = "CANDIDATE_PASSED";
      } catch (error) {
        result.error = String(error).slice(0, 1200);
        await page.screenshot({ path: join(out, candidate + "-blocked.png"), animations: "disabled" }).catch(() => {});
      } finally {
        result.diagnostics = [...diagnostics, ...await page.evaluate(() => window.__comparisonMessages ?? []).catch(() => [])].slice(0, 30);
        await page.evaluate(() => {
          window.__comparison?.dispose();
          document.getElementById("library-comparison")?.remove();
          delete window.__comparison;
          delete window.__comparisonLibrary;
        });
        page.off("console", log);
        page.off("pageerror", pageError);
        assert.equal(await page.locator("#library-comparison").count(), 0);
        report.push(result);
        console.log("LIBRARY_COMPARISON", JSON.stringify(result));
      }
    }
  } finally { await original.evaluate(el => { el.style.display = ""; }); }
  await writeFile(join(out, "results.json"), JSON.stringify({ rendererCsp: csp, results: report }, null, 2));
  // Candidate failures are evidence, not success. The separate comparison
  // step reports them via its artifact; the original mandatory E2E is unchanged.
  if (!report.some(r => r.status === "CANDIDATE_PASSED")) throw Error("Neither library candidate passed the compatibility probe");
}
