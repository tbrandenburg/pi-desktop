// Real packaged Electron, real native Pi extension, deterministic provider only at the network boundary.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile, copyFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright";
import { startFixture } from "./provider-fixture.mjs";
import { verifyGuestNetwork } from "./native-app-network.mjs";
const { listPackage } = createRequire(import.meta.url)("@electron/asar");
const root = await mkdtemp(join(tmpdir(), "pi-desktop-native-app-"));
const sdk = process.argv.includes("--sdk");
const branding = process.argv.includes("--branding");
const packaged = branding ? "release-branding/linux-unpacked" : "release/linux-unpacked";
const out = resolve(process.env.E2E_OUTPUT_DIR ?? "e2e-artifacts", branding ? "native-app-branding" : sdk ? "native-app-sdk" : "native-app");
const dirs = Object.fromEntries(["home","config","cache","data","agent","workspace","user-data"].map(n => [n,join(root,n)]));
const env = Object.fromEntries(["PATH","DISPLAY","XAUTHORITY","LANG","LC_ALL","LD_LIBRARY_PATH"].filter(k => process.env[k]).map(k => [k,process.env[k]]));
Object.assign(env,{ HOME:dirs.home, USERPROFILE:dirs.home, XDG_CONFIG_HOME:dirs.config, XDG_CACHE_HOME:dirs.cache, XDG_DATA_HOME:dirs.data, PI_CODING_AGENT_DIR:dirs.agent, PI_OFFLINE:"1", PI_E2E_GATEWAY_KEY:"fixture-key" });
let fixture, app, page;
const errors = [];
const appChunkRequests = [];
const isAppChunk = url => /(?:^|[\\/])native-app-[^/]+\.js(?:$|\?)/.test(url);
const appChunkLoaded = async () => appChunkRequests.length > 0 || await page.evaluate(() => performance.getEntriesByType("resource").some(entry => /\/native-app-[^/]+\.js(?:$|\?)/.test(entry.name)));
const timeout = 30000;
const shot = name => page.screenshot({path:join(out,name+".png"),animations:"disabled"});
const iframe = () => page.locator('[data-slot="native-app-frame"]');
const guest = () => page.frameLocator('[data-slot="native-app-frame"]');
const fetchDocument = url => app.evaluate(async ({net},url)=>{
  const response=await net.fetch(url);
  return {status:response.status,csp:response.headers.get("content-security-policy"),allowlist:response.headers.get("connection-allowlist")};
},url);
const released = async url => {
  const deadline=Date.now()+10000;
  while(Date.now()<deadline){
    if((await fetchDocument(url)).status===404)return;
    await delay(50);
  }
  assert.fail("Frame lease not released");
};
const ready = async () => { await iframe().waitFor({timeout}); await guest().locator("#status").filter({hasText:/^Ready$/}).waitFor({timeout}); };
const prompt = async (text, answer) => {
  await page.getByRole("textbox",{name:"Message input"}).fill(text);
  await page.getByRole("button",{name:"Send message",exact:true}).click();
  if (answer) await page.locator('[data-slot="aui_assistant-message-root"]').filter({hasText:answer}).last().waitFor({timeout});
  await page.locator(".aui-composer-cancel").waitFor({state:"hidden",timeout});
};
const reopen = async () => {
  // Match the original turn, not the later "after restore" turn.
  // Match message content, not the action bar whose hidden Edit text remains mounted.
  const user=page.locator('[data-slot="aui_user-message-root"] .aui-user-message-content').filter({hasText:/^E2E_NATIVE_APP$/});
  if(await user.isVisible())return;
  const triggers=page.locator('[data-slot="aui_thread-list-item-trigger"]');
  for(let i=0;i<await triggers.count();i++){
    await triggers.nth(i).click();
    if(await user.waitFor({timeout:5000}).then(()=>true,()=>false))return;
  }
  await user.waitFor({timeout});
};
try {
  await Promise.all([out,...Object.values(dirs)].map(p=>mkdir(p,{recursive:true})));
  // Prove the fixture isn't shipped, before installing it into the disposable profile.
  const shipped=listPackage(resolve(packaged,"resources/app.asar"));
  assert(!shipped.some(path=>/native-app-fixture|scripts[\\/]e2e/.test(path)), "Test apps must not be bundled");
  assert(shipped.some(isAppChunk), "Native app renderer must be a separate lazy chunk");
  assert.equal(await readFile(resolve(packaged,"resources/design/controls.css"),"utf8"),await readFile(resolve("src/shared/control-baseline.css"),"utf8"),"Packaged reusable control baseline must match source");
  await writeFile(join(dirs["user-data"],"preferences.json"),JSON.stringify({dismissSecurityNotice:true,theme:"dark"}));
  await mkdir(join(dirs.agent,"extensions"));
  const source = fileURLToPath(new URL("./native-app-fixture.ts",import.meta.url));
  const destination = join(dirs.agent,"extensions","native-app-fixture.ts");
  if (sdk) {
    // Bundle only after packaging; production archive remains unchanged.
    const { build } = await import("vite");
    const result = await build({ configFile: false, publicDir: false, build: {
      write: false, minify: true,
      lib: { entry: fileURLToPath(new URL("./native-app-sdk-guest.mjs",import.meta.url)), name: "NativeAppSdkFixture", formats: ["iife"] },
    } });
    const output = (Array.isArray(result) ? result[0] : result).output;
    const chunk = output.find(item => item.type === "chunk");
    assert(chunk?.code);
    const original = await readFile(source,"utf8");
    const match = /const html = `([\s\S]*?)`;/u.exec(original);
    assert(match && match[1].includes("<script>"));
    const html = match[1].replace(/<script>[\s\S]*?<\/script>/u, () => "<script>" + chunk.code.replace(/<\/script/giu, "<\\/script") + "</script>");
    assert(html.length <= 256 * 1024, "SDK fixture must fit the normal app limit");
    await writeFile(destination, original.replace(match[0], () => "const html = " + JSON.stringify(html) + ";"));
  } else await copyFile(source,destination);
  fixture=await startFixture();
  await writeFile(join(dirs.agent,"models.json"),JSON.stringify({providers:{fixture:{
    baseUrl:fixture.url,api:"openai-completions",apiKey:"$PI_E2E_GATEWAY_KEY",headers:{"x-fixture-key":"$PI_E2E_GATEWAY_KEY"},
    models:[{id:"fixture-model",name:"Fixture E2E",reasoning:false,input:["text"],contextWindow:32768,maxTokens:1024,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}]
  }}}));
  await writeFile(join(dirs.agent,"settings.json"),JSON.stringify({defaultProvider:"fixture",defaultModel:"fixture-model",defaultThinkingLevel:"off",retry:{enabled:false}}));
  app=await electron.launch({executablePath:resolve(packaged,"pi-desktop"),args:[dirs.workspace,"--user-data-dir="+dirs["user-data"],"--disable-gpu"],colorScheme:null,chromiumSandbox:false,env,timeout:45000});
  page=await app.firstWindow({timeout:45000});
  page.on("pageerror",error=>errors.push(error.message));
  page.on("request",request=>{if(isAppChunk(request.url())) appChunkRequests.push(request.url());});
  await page.getByRole("textbox",{name:"Message input"}).waitFor({timeout});
  assert.equal(await iframe().count(),0);
  assert.equal(await appChunkLoaded(),false,"No native app module should load on the clean desktop");
  const desktopValue = name => page.evaluate(name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim(),name);
  const darkDefaults = { bg: await desktopValue("--background"), card: await desktopValue("--card"), radius: await desktopValue("--radius"), inverse: await desktopValue("--primary") };
  if(branding) assert.equal(darkDefaults.inverse,"#56b5eb");
  await shot("01-before");
  await prompt("E2E_NATIVE_APP","Native app verified.");
  await ready();
  assert.equal(await appChunkLoaded(),true,"Native app module should load on demand");
  const initialUrl=await iframe().getAttribute("src");
  assert.equal(await iframe().getAttribute("sandbox"),"allow-scripts");
  assert.equal(await guest().locator("#probe").innerText(),"pi=undefined;require=undefined;process=undefined;origin=null;parent=blocked");
  const document=await fetchDocument(initialUrl);
  assert.equal(document.status,200);
  assert.match(document.csp,/sandbox allow-scripts/);
  assert.match(document.csp,/connect-src 'none'/);
  if (sdk) {
    const guestFrame = page.frames().find(frame => frame.url() === initialUrl);
    assert(guestFrame, "SDK guest must be loaded for the network regression");
    await verifyGuestNetwork(app, guestFrame, document, out);
  } else assert.equal(document.allowlist,"()");
  await shot("02-sidebar");
  await guest().locator("#range").selectOption("30");
  await guest().locator("#refresh").click();
  await guest().locator("#count").filter({hasText:/^72$/}).waitFor({timeout});
  await shot("03-interaction");
  await guest().locator("#denied").click();
  await guest().locator("#status").filter({hasText:/^Tool not available$/}).waitFor({timeout});
  const [thread]=await page.evaluate(()=>window.pi.client.listThreads());
  const other=await page.evaluate(()=>window.pi.client.createThread());
  await assert.rejects(page.evaluate(([id,url])=>window.pi.callNativeAppTool(id,url,"refresh",'{"days":7}'),[other.metadata.id,initialUrl]));
  // The host rejects foreign IDs and cannot load a file URL as a guest lease.
  await assert.rejects(page.evaluate(()=>window.pi.openNativeApp("not-a-thread",1)),/Thread not in selected workspace/);
  await assert.rejects(page.evaluate(id=>window.pi.callNativeAppTool(id,"file:///etc/passwd","refresh",'{"days":7}'),thread.id));
  // Independently verify the parent frame-src boundary, even when Electron
  // denies guest navigation before Chromium needs to report a CSP violation.
  await page.evaluate(()=>{
    window.__nativeViolations=[];
    document.addEventListener("securitypolicyviolation",e=>window.__nativeViolations.push(e.violatedDirective));
    const probe=document.createElement("iframe");probe.hidden=true;probe.id="native-csp-probe";
    probe.src="https://example.invalid/";document.body.append(probe);
  });
  await page.waitForFunction(()=>window.__nativeViolations.includes("frame-src"),undefined,{timeout});
  await page.locator("#native-csp-probe").evaluate(el=>el.remove());
  await page.evaluate(()=>{window.__nativeViolations=[]});
  await guest().locator("body").evaluate(()=>{location.href="https://example.invalid/"});
  await Promise.race([page.waitForFunction(()=>window.__nativeViolations.includes("frame-src"),undefined,{timeout}),released(initialUrl)]);
  assert(page.frames().every(frame=>!frame.url().includes("example.invalid")));
  await page.getByRole("button",{name:"Hide right sidebar"}).click();
  await iframe().waitFor({state:"detached",timeout});
  await released(initialUrl);
  await assert.rejects(page.evaluate(([id,url])=>window.pi.callNativeAppTool(id,url,"refresh",'{"days":7}'),[thread.id,initialUrl]),/Tool not available/);
  await page.getByRole("button",{name:"Show right sidebar"}).click();
  await ready();
  const reopened=await iframe().getAttribute("src");
  assert.notEqual(reopened,initialUrl);
  // Hold a real local handler open, then navigate the actual sandboxed guest.
  // The promise is observed at the trusted IPC boundary, before any SDK response.
  await page.evaluate(([id,url])=>{
    window.__heldResult=window.pi.callNativeAppTool(id,url,"hold","{}").then(result=>({result}),error=>({error:String(error)}));
  },[thread.id,reopened]);
  await page.getByText("Native app handler waiting",{exact:true}).waitFor({timeout});
  await guest().locator("body").evaluate(()=>{location.reload()}).catch(error=>{
    if(!/Execution context was destroyed|Target page, context or browser has been closed/.test(String(error))) throw error;
  });
  await released(reopened);
  await page.getByLabel("Extension actions",{exact:true}).selectOption("finish-app-fixture",{timeout});
  const late=await page.evaluate(()=>window.__heldResult);
  assert.match(late.error,/Request failed/);
  assert(!("result" in late),"A revoked document must not receive the held result");
  await page.getByRole("button",{name:"Hide right sidebar"}).click();
  await iframe().waitFor({state:"detached",timeout});
  await page.getByRole("button",{name:"Show right sidebar"}).click();
  await ready();
  const afterGuestReload=await iframe().getAttribute("src");
  assert.notEqual(afterGuestReload,reopened);
  await shot("06-guest-navigation-recovered");
  await page.getByRole("button",{name:"New Thread"}).click();
  await iframe().waitFor({state:"detached",timeout});
  await released(afterGuestReload);
  await reopen();
  await ready();
  const beforeReload=await iframe().getAttribute("src");
  await page.reload();
  await page.getByRole("textbox",{name:"Message input"}).waitFor({timeout});
  await released(beforeReload);
  await reopen();
  await ready();
  const afterReload=await iframe().getAttribute("src");
  assert.notEqual(afterReload,beforeReload);
  await shot("04-reloaded");
  const beforeCommands=fixture.requests.length;
  const actions=page.getByLabel("Extension actions",{exact:true});
  await actions.selectOption("remove-app-fixture",{timeout});
  await iframe().waitFor({state:"detached",timeout});
  await released(afterReload);
  await shot("05-removed");
  await actions.selectOption("restore-app-fixture",{timeout});
  await ready();
  assert.equal(fixture.requests.length,beforeCommands,"Native app lifecycle commands must not call the model");
  await page.locator(".aui-composer-cancel").waitFor({state:"hidden",timeout});
  // A real subsequent model turn proves that the conversation is still usable.
  await prompt("E2E_NATIVE_APP after restore","Native app verified.");
  assert.equal(fixture.requests.length,beforeCommands+1);
  // Exercise every existing surface in the same live session, with two apps
  // sharing the left sidebar. This runs for raw and official SDK guests.
  const ids = ["activity","header","sidebar","composer","footer","sidebar-extra"];
  const locations = ["right-sidebar","header","sidebar","composer","footer","sidebar"];
  const panel = id => page.locator('[data-native-app-id="'+id+'"]');
  const appFrame = id => panel(id).locator('[data-slot="native-app-frame"]');
  const view = id => panel(id).frameLocator('[data-slot="native-app-frame"]');
  const readyApp = async id => {await view(id).locator("#status").filter({hasText:/^Ready$/}).waitFor({timeout});};
  const allReady = async () => {await Promise.all(ids.map(readyApp));};
  const leases = async () => Object.fromEntries(await Promise.all(ids.map(async id=>[id,await appFrame(id).getAttribute("src")])));
  const verifyPlacement = async (id,location) => {
    assert.equal(await page.locator('[data-app-location="'+location+'"] [data-native-app-id="'+id+'"]').count(),1);
    assert.equal(await appFrame(id).getAttribute("sandbox"),"allow-scripts");
  };
  await actions.selectOption("mount-app-surfaces",{timeout});
  await Promise.all(ids.slice(1).map(readyApp));
  for (let i=0;i<ids.length;i++) await verifyPlacement(ids[i],locations[i]);
  const all = await leases();
  assert.equal(new Set(Object.values(all)).size,ids.length);
  assert.equal(fixture.requests.length,beforeCommands+1);
  // All apps are mounted concurrently; each is independently interactive.
  for (const id of ids.slice(1)) {
    // The guest handler is stateful (+1 per call); retry only the click when no
    // handler result arrived, so a click lost during sidebar reflow cannot flake.
    const done = view(id).locator("#status").filter({hasText:/^Native handler executed$/});
    for (let attempt=0;attempt<3;attempt++) {
      await view(id).locator("#refresh").click();
      if (await done.waitFor({timeout:5000}).then(()=>true,()=>false)) break;
    }
    await view(id).locator("#count").filter({hasText:/^43$/}).waitFor({timeout});
  }
  await shot("07-all-surfaces");
  // Standard host context must carry effective branding and change in every
  // mounted view without navigation or replacement of its lease.
  const guestValue = (id,name) => view(id).locator("html").evaluate((el,name)=>getComputedStyle(el).getPropertyValue(name).trim(),name);
  const expectTheme = async (mode,bg,card,radius,inverse) => {
    await page.waitForFunction(([mode,bg,card,radius,inverse])=>{
      const el=document.documentElement, css=getComputedStyle(el);
      return el.classList.contains("dark")===(mode==="dark") && [bg,card,radius,inverse].every((v,i)=>css.getPropertyValue(["--background","--card","--radius","--primary"][i]).trim()===v);
    },[mode,bg,card,radius,inverse],{timeout});
    const expected = {"--color-background-primary":bg,"--color-background-secondary":card,"--border-radius-lg":radius,"--color-background-inverse":inverse};
    for (const id of ids) {
      await view(id).locator("html[data-theme="+mode+"]").waitFor({state:"attached",timeout});
      // A context notification can update variables after the theme itself;
      // check actual computed values in the guest, not just receipt of a message.
      await view(id).locator("html").evaluate((el,expected)=>new Promise((resolve,reject)=>{
        const check=()=>Object.entries(expected).every(([key,value])=>getComputedStyle(el).getPropertyValue(key).trim()===value);
        if(check())return resolve();
        const observer=new MutationObserver(()=>{if(check()){clearTimeout(timer);observer.disconnect();resolve();}});
        const timer=setTimeout(()=>{observer.disconnect();reject(Error("Guest theme did not update"));},10000);
        observer.observe(el,{attributes:true});
      }),expected);
      for (const [key,value] of Object.entries(expected)) assert.equal(await guestValue(id,key),value);
    }
  };
  await expectTheme("dark",darkDefaults.bg,darkDefaults.card,darkDefaults.radius,darkDefaults.inverse);
  await actions.selectOption("apply-theme-fixture",{timeout});
  await expectTheme("dark","#202830","#344552","12px","#c1d9e8");
  assert.deepEqual(await leases(),all);
  await shot("10-theme-dark");
  await app.evaluate(({nativeTheme})=>{nativeTheme.themeSource="light"});
  await expectTheme("light","#faf6ee","#eee5d7","16px","#8a6040");
  assert.deepEqual(await leases(),all);
  await shot("11-theme-warm-light");
  // The actual guest controls and native document use the contributed palette.
  assert.equal(await page.locator("body").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(250, 246, 238)");
  assert.equal(await view("activity").locator("body").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(238, 229, 215)");
  await app.evaluate(({nativeTheme})=>{nativeTheme.themeSource="dark"});
  await expectTheme("dark","#202830","#344552","12px","#c1d9e8");
  await actions.selectOption("partial-theme-fixture",{timeout});
  await expectTheme("dark","#202830",darkDefaults.card,darkDefaults.radius,darkDefaults.inverse);
  await actions.selectOption("apply-theme-fixture",{timeout});
  await expectTheme("dark","#202830","#344552","12px","#c1d9e8");
  assert.deepEqual(await leases(),all);
  for(const id of ids.slice(1)) assert.equal(await view(id).locator("#count").innerText(),"43");
  // Move one ID without invalidating any other app, including its new siblings.
  await actions.selectOption("move-app-fixture",{timeout});
  await readyApp("header");
  await verifyPlacement("header","sidebar");
  await released(all.header);
  const moved = await leases();
  assert.notEqual(moved.header,all.header);
  for (const id of ids.filter(id=>id!=="header")) assert.equal(moved[id],all[id]);
  await assert.rejects(page.evaluate(([id,url])=>window.pi.callNativeAppTool(id,url,"refresh",'{"days":7}'),[thread.id,all.header]),/Tool not available/);
  await page.getByRole("button",{name:"Hide right sidebar"}).click();
  await appFrame("activity").waitFor({state:"detached",timeout});
  await released(moved.activity);
  for (const id of ids.slice(1)) assert.equal(await appFrame(id).getAttribute("src"),moved[id]);
  await page.getByRole("button",{name:"Show right sidebar"}).click();
  await readyApp("activity");
  const beforeSwitch = await leases();
  await page.getByRole("button",{name:"New Thread"}).click();
  await page.locator("[data-native-app-id]").first().waitFor({state:"detached",timeout});
  await Promise.all(Object.values(beforeSwitch).map(released));
  await page.waitForFunction(expected=>getComputedStyle(document.documentElement).getPropertyValue("--background").trim()===expected,darkDefaults.bg,{timeout});
  await reopen();
  await allReady();
  await expectTheme("dark","#202830","#344552","12px","#c1d9e8");
  const beforeMultiReload = await leases();
  await page.reload();
  await page.getByRole("textbox",{name:"Message input"}).waitFor({timeout});
  await Promise.all(Object.values(beforeMultiReload).map(released));
  await reopen();
  await allReady();
  const recovered = await leases();
  for (const id of ids) assert.notEqual(recovered[id],beforeMultiReload[id]);
  await shot("08-surfaces-reloaded");
  await expectTheme("dark","#202830","#344552","12px","#c1d9e8");
  await actions.selectOption("remove-theme-fixture",{timeout});
  await expectTheme("dark",darkDefaults.bg,darkDefaults.card,darkDefaults.radius,darkDefaults.inverse);
  assert.deepEqual(await leases(),recovered);
  await shot("12-theme-reset");
  await actions.selectOption("remove-app-surfaces",{timeout});
  for (const id of ids.slice(1)) {
    await panel(id).waitFor({state:"detached",timeout});
    await released(recovered[id]);
  }
  assert.equal(await appFrame("activity").getAttribute("src"),recovered.activity);
  assert.equal(await page.locator('[data-app-location="header"],[data-app-location="footer"],[data-app-location="composer"],[data-app-location="sidebar"]').count(),0);
  // Removing five siblings reflows both the host and the iframe. Exercise
  // keyboard activation on the surviving control rather than a pointer hit
  // at a moving coordinate (mouse interaction is covered earlier).
  const surviving = view("activity");
  // The native handler retains 72 from the first successful refresh. The
  // remounted guest starts with a placeholder (42), not the backend count.
  await surviving.locator("#range").selectOption("7");
  await surviving.locator("#refresh").press("Enter");
  await surviving.locator("#status").filter({hasText:/^Native handler executed$/}).waitFor({timeout});
  assert.equal(Number(await surviving.locator("#count").innerText()),73,"Surviving handler must retain state and increment exactly once");
  await shot("09-surfaces-removed");
  // The host and the opt-in guest share the same baseline. An existing app
  // that has not opted in keeps its own styling and browser scrollbars.
  const controlStyle = locator => locator.evaluate(el=>{
    const css=getComputedStyle(el);
    return {height:el.getBoundingClientRect().height,radius:css.borderTopLeftRadius,border:css.borderTopColor,outline:css.outlineStyle,outlineWidth:css.outlineWidth,opacity:css.opacity,scrollbarWidth:css.scrollbarWidth,scrollbarColor:css.scrollbarColor,accent:css.accentColor};
  });
  assert.equal((await controlStyle(page.locator("html"))).scrollbarWidth,"thin");
  assert.equal((await controlStyle(view("activity").locator("html"))).scrollbarWidth,"auto","Existing guest CSS must remain untouched");
  await actions.selectOption("show-controls-fixture",{timeout});
  await view("activity").locator("body[data-gallery]").waitFor({state:"attached",timeout});
  await readyApp("activity");
  await released(recovered.activity);
  const galleryLease=await appFrame("activity").getAttribute("src");
  assert.notEqual(galleryLease,recovered.activity);
  const gallery=view("activity");
  const frame=page.frames().find(item=>item.url()===galleryLease);
  assert(frame);
  const galleryTheme = async (mode,bg) => {
    await frame.waitForFunction(([mode,bg])=>document.documentElement.dataset.theme===mode&&getComputedStyle(document.documentElement).getPropertyValue("--color-background-primary").trim()===bg,[mode,bg],{timeout});
    const nativeScroll=await controlStyle(page.locator("html"));
    const guestScroll=await controlStyle(gallery.locator("html"));
    assert.equal(nativeScroll.scrollbarWidth,"thin");
    assert.equal(guestScroll.scrollbarWidth,"thin");
    assert.equal(guestScroll.scrollbarColor,nativeScroll.scrollbarColor);
    assert.equal((await controlStyle(gallery.locator("#scroll-preview"))).scrollbarWidth,"thin");
    const nativeSelect=await controlStyle(actions);
    const guestSelect=await controlStyle(gallery.locator("#range"));
    const guestInput=await controlStyle(gallery.locator("#project-name"));
    const guestButton=await controlStyle(gallery.locator("#refresh"));
    assert.equal(guestSelect.radius,nativeSelect.radius);
    assert.equal(guestInput.radius,guestSelect.radius);
    assert.equal(guestButton.radius,guestSelect.radius);
    for (const [name,style] of Object.entries({nativeSelect,guestInput,guestButton})) assert(Math.abs(style.height-guestSelect.height)<=1, `${name} height ${style.height}px should align with guest select ${guestSelect.height}px`);
    assert.notEqual((await controlStyle(gallery.locator("#invalid"))).border,guestInput.border);
    assert.equal((await controlStyle(gallery.locator("#disabled"))).opacity,"0.55");
    assert(await gallery.locator("#disabled").isDisabled());
  };
  await actions.selectOption("apply-theme-fixture",{timeout});
  await galleryTheme("dark","#202830");
  await shot("13-controls-dark");
  await gallery.locator("#project-name").fill("Release planning");
  await gallery.locator("#description").fill("Review the upcoming release.");
  await gallery.locator("#range").selectOption("30");
  await gallery.locator("#auto-refresh").uncheck();
  await gallery.locator("#comfortable").check();
  await gallery.locator("#scroll-preview").evaluate(el=>el.scrollTop=el.scrollHeight);
  assert(await gallery.locator("#scroll-preview").evaluate(el=>el.scrollTop>0),"Gallery overflow must be scrollable");
  await gallery.locator("#project-name").press("Tab");
  assert(await gallery.locator("#range").evaluate(el=>el.matches(":focus-visible")),"Keyboard focus must remain visible");
  const focused=await controlStyle(gallery.locator("#range"));
  assert.equal(focused.outline,"solid");
  assert.equal(focused.outlineWidth,"2px");
  await gallery.locator("#refresh").click();
  await gallery.locator("#count").filter({hasText:/^72$/}).waitFor({timeout});
  await app.evaluate(({nativeTheme})=>{nativeTheme.themeSource="light"});
  await galleryTheme("light","#faf6ee");
  assert.equal(await appFrame("activity").getAttribute("src"),galleryLease);
  assert.equal(await gallery.locator("#project-name").inputValue(),"Release planning");
  assert.equal(await gallery.locator("#description").inputValue(),"Review the upcoming release.");
  assert.equal(await gallery.locator("#range").inputValue(),"30");
  assert.equal(await gallery.locator("#auto-refresh").isChecked(),false);
  assert.equal(await gallery.locator("#comfortable").isChecked(),true);
  assert.equal(await gallery.locator("#count").innerText(),"72");
  await gallery.locator("#project-name").press("Tab");
  await shot("14-controls-light");
  await app.evaluate(({nativeTheme})=>{nativeTheme.themeSource="dark"});
  await actions.selectOption("remove-theme-fixture",{timeout});
  await galleryTheme("dark",darkDefaults.bg);
  assert.equal(await appFrame("activity").getAttribute("src"),galleryLease);
  assert.equal(fixture.requests.length,beforeCommands+1,"Gallery and styling must not invoke the model");
  const beforeDelete=await iframe().getAttribute("src");
  await page.evaluate(id=>window.pi.client.deleteThread(id),thread.id);
  await released(beforeDelete);
  assert.deepEqual(errors,[]);
  assert.deepEqual(fixture.failures,[]);
  console.log(sdk ? "NATIVE_APPS_SDK_E2E_OK" : "NATIVE_APPS_E2E_OK");
} catch(error) {
  if(page) await shot("failure").catch(()=>{});
  console.error(error);
  console.error("Provider request count:", fixture?.requests.length ?? 0, "Fixture failures:", fixture?.failures ?? []);
  console.error("Renderer errors:", errors);
  if (page) {
    console.error("Disposable UI state:", await page.locator("body").innerText().catch(() => "unavailable"));
    for (const frame of page.frames().filter(frame=>frame.url().startsWith("pi-desktop-app:"))) {
      console.error("Guest UI state:", await frame.locator("body").innerText({timeout:2000}).catch(()=>"unavailable"));
    }
  }
  process.exitCode=1;
} finally {
  try { await app?.close(); } finally { await fixture?.close(); await rm(root,{recursive:true,force:true}); }
}
