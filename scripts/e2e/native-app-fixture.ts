// Test-only extension copied into the disposable Pi profile after packing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
export default function(pi) {
  let count = 42;
  let finishHold;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;padding:12px;background:var(--color-background-secondary,#172132);color:var(--color-text-primary,#eaf1ff);font:13px var(--font-sans,system-ui)}
    h2{margin:0 0 12px;font-size:15px}.metric{font-size:38px;font-weight:700;color:var(--color-text-primary,#9be2ca)}
    .bars{display:flex;align-items:end;gap:7px;height:76px;margin:12px 0}
    i{background:var(--color-background-inverse,#75a7ef);flex:1;border-radius:4px 4px 0 0}button,select{background:var(--color-background-tertiary,#29405c);border:1px solid var(--color-border-primary,#51749d);color:var(--color-text-primary,white);border-radius:var(--border-radius-md,6px);padding:7px;font:inherit}
    button{width:100%;margin-top:8px}small{display:block;color:var(--color-text-secondary,#9eafc6);margin-top:8px;overflow-wrap:anywhere}
  </style></head><body><h2>Repository activity</h2><div class="metric" id="count">42</div>commits
    <div class="bars"><i style="height:25%"></i><i style="height:53%"></i><i style="height:34%"></i><i style="height:80%"></i><i style="height:49%"></i><i style="height:96%"></i></div>
    <label>Range <select id="range"><option value="7">7 days</option><option value="30">30 days</option></select></label>
    <button id="refresh" disabled>Refresh activity</button><button id="denied" disabled>Test denied action</button>
    <small id="status">Connecting</small><small id="probe"></small>
    <script>
      let next=0;const pending=new Map();const send=(method,params)=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});parent.postMessage({jsonrpc:"2.0",id,method,params},"*")});
      const appearance=ctx=>{if(ctx?.theme){document.documentElement.dataset.theme=ctx.theme;document.documentElement.style.colorScheme=ctx.theme}for(const [key,value] of Object.entries(ctx?.styles?.variables??{}))document.documentElement.style.setProperty(key,value)};
      addEventListener("message",e=>{if(e.source!==parent)return;const m=e.data;if(m.method==="ui/notifications/host-context-changed")appearance(m.params);const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)});
      const status=document.getElementById("status"), refresh=document.getElementById("refresh"), denied=document.getElementById("denied");
      let access="allowed";try{void parent.document}catch{access="blocked"}
      document.getElementById("probe").textContent="pi="+typeof window.pi+";require="+typeof window.require+";process="+typeof window.process+";origin="+self.origin+";parent="+access;
      (async()=>{const init=await send("ui/initialize",{protocolVersion:"2026-01-26",appInfo:{name:"Fixture",version:"1"},appCapabilities:{}});
        if(!init.hostCapabilities.serverTools)throw Error("missing capability");
        appearance(init.hostContext);
        parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/initialized"},"*");
        parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/size-changed",params:{height:document.body.hasAttribute("data-gallery")?620:370}},"*");
        status.textContent="Ready";refresh.disabled=false;denied.disabled=false})();
      refresh.onclick=async()=>{const result=await send("tools/call",{name:"refresh",arguments:{days:Number(document.getElementById("range").value)}});document.getElementById("count").textContent=result.structuredContent.count;status.textContent="Native handler executed"};
      denied.onclick=async()=>{try{await send("tools/call",{name:"unregistered",arguments:{}})}catch(e){status.textContent=e.message}};
    </script></body></html>`;
  const publish=()=>pi.events.emit("pi-desktop:app",{id:"activity",title:"Activity dashboard",location:"right-sidebar",html,tools:{
    hold: async () => new Promise(resolve => {
      finishHold = () => { finishHold = undefined; resolve({content:[{type:"text",text:"Synthetic late result"}]}); };
      pi.events.emit("pi-desktop:status",{id:"held-app",text:"Native app handler waiting"});
    }),
    refresh: async (args) => {
      if(args.days!==7&&args.days!==30)throw Error("invalid range");
      count+=args.days===30?30:1;
      return {content:[{type:"text",text:"Updated"}],structuredContent:{count}};
    }
  }});
  // Reuse the same guest (raw-wire or SDK bundle) at every surface. The compact
  // strips use a smaller responsive layout; each app has its own handler state.
  const surfaces = ["header", "sidebar", "composer", "footer", "sidebar-extra"];
  const publishSurface = (id, location) => {
    let count = 42;
    const compact = html.replace("</style>", "h2,.bars,#probe{display:none}.metric{font-size:16px;display:inline}body{padding:4px}button{width:auto;margin:2px;padding:3px}small{margin:2px}</style>");
    pi.events.emit("pi-desktop:app",{id,title:"Fixture "+id,location,html:compact,tools:{
      refresh: async args => {
        if(args.days!==7&&args.days!==30)throw Error("invalid range");
        count+=args.days===30?30:1;
        return {content:[{type:"text",text:"Updated"}],structuredContent:{count}};
      }
    }});
  };
  pi.on("session_start",()=>{
    publish();
    // Exercise the existing native extension command surface, not the
    // conversation composer's optimistic model-run path.
    pi.events.emit("pi-desktop:menu",{command:"remove-app-fixture",label:"Remove app fixture",location:"composer"});
    pi.events.emit("pi-desktop:menu",{command:"restore-app-fixture",label:"Restore app fixture",location:"composer"});
    pi.events.emit("pi-desktop:menu",{command:"finish-app-fixture",label:"Finish held app handler",location:"composer"});
    for (const command of ["mount-app-surfaces","move-app-fixture","remove-app-surfaces","apply-theme-fixture","partial-theme-fixture","remove-theme-fixture","show-controls-fixture"]) pi.events.emit("pi-desktop:menu",{command,label:command,location:"composer"});
  });
  pi.registerCommand("remove-app-fixture",{handler:async()=>pi.events.emit("pi-desktop:app",{id:"activity",html:null})});
  pi.registerCommand("restore-app-fixture",{handler:async()=>publish()});
  pi.registerCommand("mount-app-surfaces",{handler:async()=>{for(const id of surfaces) publishSurface(id,id==="sidebar-extra"?"sidebar":id);}});
  pi.registerCommand("move-app-fixture",{handler:async()=>publishSurface("header","sidebar")});
  pi.registerCommand("remove-app-surfaces",{handler:async()=>{for(const id of surfaces) pi.events.emit("pi-desktop:app",{id,html:null});}});
  const light = {
    "--color-background-primary":"#faf6ee", "--color-background-secondary":"#eee5d7",
    "--color-background-tertiary":"#e4d7c6", "--color-text-primary":"#45372b",
    "--color-text-secondary":"#705d4c", "--color-background-inverse":"#8a6040",
    "--color-text-inverse":"#ffffff", "--color-border-primary":"#cbbba8", "--border-radius-lg":"16px",
  };
  const dark = {
    "--color-background-primary":"#202830", "--color-background-secondary":"#344552",
    "--color-background-tertiary":"#465b68", "--color-text-primary":"#edf4f7",
    "--color-text-secondary":"#beced7", "--color-background-inverse":"#c1d9e8",
    "--color-text-inverse":"#202830", "--color-border-primary":"#718894", "--border-radius-lg":"12px",
  };
  pi.registerCommand("apply-theme-fixture",{handler:async()=>pi.events.emit("pi-desktop:theme",{id:"fixture-design",light,dark})});
  pi.registerCommand("partial-theme-fixture",{handler:async()=>pi.events.emit("pi-desktop:theme",{id:"fixture-design",light:{"--color-background-primary":"#faf6ee"},dark:{"--color-background-primary":"#202830"}})});
  pi.registerCommand("remove-theme-fixture",{handler:async()=>pi.events.emit("pi-desktop:theme",{id:"fixture-design",remove:true})});
  // A real extension reads the packaged, local stylesheet; the gallery itself
  // is test-only. Reuse the same raw or SDK script and normal native handler.
  pi.registerCommand("show-controls-fixture",{handler:async()=>{
    const baseline = readFileSync(join(process.resourcesPath,"design","controls.css"),"utf8");
    const gallery = html
      .replace(/<style>[\s\S]*?<\/style>/u,()=>"<style>"+baseline+`
        *{box-sizing:border-box}
        body{margin:0;padding:14px;background:var(--color-background-secondary)}
        h2{font-size:1.05rem;margin:0 0 4px;font-weight:650}
        p{margin:0 0 12px;color:var(--color-text-secondary);font-size:.75rem;line-height:1.4}
        .fields{display:grid;gap:10px}
        .field{display:grid;gap:4px;min-width:0}
        .field>input,.field>textarea,.field>select{width:100%}
        label,legend{font-size:.75rem;font-weight:500}
        fieldset{margin:0;padding:0;border:0;display:grid;gap:7px;min-width:0}
        legend{margin-bottom:5px}
        .choice{display:flex;align-items:center;gap:7px}
        .choices{display:flex;flex-wrap:wrap;gap:8px 12px}
        .actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr));gap:6px;align-items:start}
        .scroll-preview{max-height:58px;overflow:auto;border:1px solid var(--color-border-primary);border-radius:var(--border-radius-md);padding:4px 8px;background:var(--color-background-primary)}
        .scroll-preview div{padding:5px 0;font-size:.75rem;border-bottom:1px solid var(--color-border-primary)}
        .scroll-preview div:last-child{border:0}
        small{display:block;color:var(--color-text-secondary);margin-top:8px;font-size:.7rem;overflow-wrap:anywhere}
        #probe{display:none}
      </style>`)
      .replace("<body>","<body data-pi-controls data-gallery>")
      .replace(/<h2>[\s\S]*?<script>/u,`<h2>Project settings</h2><p>Shared controls · local example</p>
        <div class="fields">
          <label class="field">Project name<input id="project-name" value="Repository overview" placeholder="Project name"></label>
          <label class="field">Time range<select id="range"><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></label>
          <label class="field">Description<textarea id="description" rows="2" placeholder="Describe this project">Monitor project activity.</textarea></label>
          <fieldset><legend>Preferences</legend><label class="choice"><input id="auto-refresh" type="checkbox" checked>Automatic refresh</label>
          <div class="choices"><label class="choice"><input id="compact" type="radio" name="density" checked>Compact</label><label class="choice"><input id="comfortable" type="radio" name="density">Comfortable</label></div></fieldset>
          <label class="field">Invalid value<input id="invalid" aria-invalid="true" value="Check this value"></label>
          <label class="field">Disabled example<input id="disabled" disabled value="Not available"></label>
          <div class="field"><span>Activity preview</span><div class="scroll-preview" id="scroll-preview" role="region" aria-label="Activity preview" tabindex="0"><div>Repository created</div><div>Configuration saved</div><div>Review complete</div><div>Ready to refresh</div></div></div>
          <div class="actions"><button id="denied" disabled>Denied action</button><button id="refresh" data-variant="primary" disabled>Apply</button></div>
        </div><small id="status">Connecting</small><small>Count: <span id="count">42</span></small><small id="probe"></small><script>`);
    let total=42;
    pi.events.emit("pi-desktop:app",{id:"activity",title:"Control gallery",location:"right-sidebar",html:gallery,tools:{
      refresh:async args=>{
        if(args.days!==7&&args.days!==30)throw Error("invalid range");
        total+=args.days===30?30:1;
        return {content:[{type:"text",text:"Updated"}],structuredContent:{count:total}};
      }
    }});
  }});
  pi.registerCommand("finish-app-fixture",{handler:async()=>{
    finishHold?.();
    pi.events.emit("pi-desktop:status",{id:"held-app",text:null});
  }});
}
