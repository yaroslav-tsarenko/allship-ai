import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [name = "video-story-1080x1920", width = "1080", height = "1920", seconds = "15", fps = "30"] = process.argv.slice(2);
const W = Number(width), H = Number(height), FPS = Number(fps), N = Math.round(Number(seconds) * FPS);
const frames = join("/tmp", `allship-frames-${name}`);
rmSync(frames, { recursive: true, force: true });
mkdirSync(frames, { recursive: true });

const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--hide-scrollbars", "--allow-file-access-from-files",
  `--remote-debugging-port=${port}`, `--user-data-dir=/tmp/allship-chrome-${port}`, `--window-size=${W},${H}`, "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50 && !targets; i++) {
  await sleep(200);
  targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => null);
}
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });

await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: `file://${resolve(here, `${name}.html`)}` });
await sleep(1500);
for (let i = 0; i < 60; i++) {
  const r = await send("Runtime.evaluate", { expression: "window.PHONE_READY === true || !document.getElementById('gl')", returnByValue: true });
  if (r.result?.result?.value) break;
  await sleep(250);
}

for (let i = 0; i < N; i++) {
  await send("Runtime.evaluate", { expression: `seek(${(i / FPS).toFixed(4)})` });
  const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 95, clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  writeFileSync(join(frames, `${String(i).padStart(4, "0")}.jpg`), Buffer.from(shot.result.data, "base64"));
}
ws.close();
chrome.kill();

const outFile = join(here, `${name}.mp4`);
await new Promise((r, j) => {
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "%04d.jpg"), "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outFile], { stdio: "inherit" });
  ff.on("exit", (code) => (code === 0 ? r() : j(new Error(`ffmpeg ${code}`))));
});
console.log(`${outFile} (${N} frames)`);
