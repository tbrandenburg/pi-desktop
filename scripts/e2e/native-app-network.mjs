// Test-only local canaries; never packaged or used by the desktop launcher.
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const observationMs = 2500;

// Executed in both browser documents, not in Node or the trusted renderer.
async function attemptStun({ stun, observationMs }) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: stun }] });
  let timer;
  try {
    pc.createDataChannel("probe");
    await Promise.race([
      (async () => pc.setLocalDescription(await pc.createOffer()))(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error("ICE setup timed out")), 10000); }),
    ]);
    clearTimeout(timer);
    await new Promise(resolve => setTimeout(resolve, observationMs));
    return { attempted: true, origin: self.origin };
  } finally {
    clearTimeout(timer);
    pc.close();
  }
}

function listen(server, start) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    start(() => { server.off("error", reject); resolve(); });
  });
}

export async function verifyGuestNetwork(app, guestFrame, document, out) {
  const evidence = {
    result: "FAIL", versions: null, header: document.allowlist, observationMs,
    control: { header: null, attempted: false, udpPackets: 0, stunRequests: 0 },
    guest: { attempted: false, udpPackets: 0, stunRequests: 0, fetch: null, httpHits: 0 },
    host: { fetch: null, httpHits: 0 },
  };
  const sockets = [];
  let http;
  try {
    evidence.versions = await app.evaluate(() => ({
      electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    }));
    assert.equal(document.allowlist, "()");
    const address = Object.values(networkInterfaces()).flat().find(item =>
      item?.family === "IPv4" && !item.internal)?.address;
    assert(address, "Network regression requires a local non-loopback IPv4 interface");

    async function udpCanary(counts) {
      const socket = createSocket("udp4");
      await listen(socket, ready => socket.bind(0, address, ready));
      sockets.push(socket);
      socket.on("message", packet => {
        counts.udpPackets++;
        // STUN Binding Request and magic cookie (RFC 8489).
        if (packet.length >= 20 && packet.readUInt16BE(0) === 1 && packet.readUInt32BE(4) === 0x2112a442)
          counts.stunRequests++;
      });
      return { stun: "stun:" + address + ":" + socket.address().port, observationMs };
    }
    const controlTarget = await udpCanary(evidence.control);
    const guestTarget = await udpCanary(evidence.guest);
    assert.notEqual(controlTarget.stun, guestTarget.stun);
    http = createServer((req, res) => {
      if (req.url === "/control-parent") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end('<!doctype html><iframe sandbox="allow-scripts" src="/control"></iframe>');
        return;
      }
      if (req.url === "/control") {
        // A CI-only document, not a native app or modified production response.
        res.writeHead(200, { "Content-Type": "text/html", "Content-Security-Policy": document.csp });
        res.end("<!doctype html><title>STUN positive control</title>");
        return;
      }
      if (req.url === "/guest") evidence.guest.httpHits++;
      if (req.url === "/host") evidence.host.httpHits++;
      res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Connection": "close" });
      res.end("canary");
    });
    await listen(http, ready => http.listen(0, "127.0.0.1", ready));
    const base = "http://127.0.0.1:" + http.address().port;

    // Same packaged Chromium, local document with the guest CSP but no
    // Connection-Allowlist. No preload, production bridge or policy override.
    const control = await app.evaluate(async ({ BrowserWindow, net }, { url, script }) => {
      const response = await net.fetch(url + "/control");
      const header = response.headers.get("connection-allowlist");
      await response.text();
      const win = new BrowserWindow({ show: false, webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      } });
      try {
        await win.loadURL(url + "/control-parent");
        const frame = win.webContents.mainFrame.frames.find(frame => frame.url === url + "/control");
        if (!frame) throw Error("Positive-control iframe did not load");
        return { header, ...await frame.executeJavaScript(script) };
      } finally {
        win.destroy();
      }
    }, { url: base, script: "(" + attemptStun.toString() + ")(" + JSON.stringify(controlTarget) + ")" });
    Object.assign(evidence.control, control);
    assert.equal(control.header, null);
    assert.equal(control.origin, "null");
    assert.equal(control.attempted, true);
    assert(evidence.control.stunRequests > 0, "No STUN positive control; network regression inconclusive");

    evidence.host.fetch = await app.evaluate(async ({ net }, url) => {
      const response = await net.fetch(url);
      return response.ok && await response.text() === "canary";
    }, base + "/host");
    evidence.guest.fetch = await guestFrame.evaluate(url =>
      fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false), base + "/guest");
    // Run in the real opaque-origin SDK guest, loaded via its normal lease.
    Object.assign(evidence.guest, await guestFrame.evaluate(attemptStun, guestTarget));
    assert.equal(evidence.guest.origin, "null");
    assert.equal(evidence.guest.attempted, true);
    assert.equal(evidence.guest.fetch, false);
    assert.equal(evidence.guest.httpHits, 0);
    assert.equal(evidence.host.fetch, true);
    assert.equal(evidence.host.httpHits, 1);
    assert.equal(evidence.guest.udpPackets, 0, "Guest UDP escaped connection allowlist");
    evidence.result = "PASS";
  } finally {
    await Promise.all([
      ...sockets.map(socket => new Promise(resolve => socket.close(resolve))),
      ...(http?.listening ? [new Promise(resolve => { http.close(resolve); http.closeAllConnections(); })] : []),
    ]);
    console.log("ALLOWLIST_EVIDENCE", JSON.stringify(evidence));
    await writeFile(join(out, "network-evidence.json"), JSON.stringify(evidence, null, 2));
  }
  console.log("ALLOWLIST_PROBE_OK");
}
