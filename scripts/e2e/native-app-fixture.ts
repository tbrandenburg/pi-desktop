// Test-only extension copied into the disposable Pi profile after packing.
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
        parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/size-changed",params:{height:370}},"*");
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
    for (const command of ["mount-app-surfaces","move-app-fixture","remove-app-surfaces","apply-theme-fixture","partial-theme-fixture","remove-theme-fixture"]) pi.events.emit("pi-desktop:menu",{command,label:command,location:"composer"});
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
  pi.registerCommand("finish-app-fixture",{handler:async()=>{
    finishHold?.();
    pi.events.emit("pi-desktop:status",{id:"held-app",text:null});
  }});
}
