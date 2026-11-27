import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "screens");
mkdirSync(outDir, { recursive: true });
const BASE = process.env.BASE ?? "http://localhost:3100";
const W = 390, H = 844;

const port = 9800 + Math.floor(Math.random() * 100);
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=/tmp/allship-cap-${port}`, `--window-size=${W},${H}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50 && !targets; i++) {
  await sleep(200);
  targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => null);
}
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;

await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 3, mobile: true });
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
await send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
await send("Page.enable");
await send("Runtime.enable");

const shot = async (name) => {
  await sleep(500);
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(r.result.data, "base64"));
  console.log("shot", name);
};
const go = async (url) => { await send("Page.navigate", { url }); await sleep(3500); };
const waitFor = async (expr, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(expr)) return true; await sleep(250); } throw new Error(`timeout: ${expr}`); };
const click = async (text, sel = "button,[role=radio],a") => {
  const ok = await js(`(() => { const t = ${JSON.stringify(text)}; const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.offsetParent && ((e.getAttribute("aria-label") ?? "").startsWith(t) || e.textContent.trim() === t || e.textContent.trim().startsWith(t))); if (!el) return false; el.scrollIntoView({ block: "center" }); el.click(); return true; })()`);
  if (!ok) throw new Error(`no button ${text}`);
  await sleep(400);
};
const typeKeys = async (text) => { for (const ch of text) { await send("Input.insertText", { text: ch }); await sleep(90); } };
const key = (k, code, kc) => send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: kc }).then(() => send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: kc }));
const focusNth = (sel, i) => js(`(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${i}]; el.scrollIntoView({ block: "center" }); el.focus(); return true; })()`);
const setInput = (sel, value) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
const cardTop = () => js(`(() => { const s = [...document.querySelectorAll("p")].find((p) => /^Step \\d of 4/.test(p.textContent.trim())); if (!s) return false; const card = s.closest("[id]"); window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 64); return true; })()`);
const hideCookies = () => js(`(() => { const b = [...document.querySelectorAll("button")].find((e) => /Reject non-essential/.test(e.textContent)); b?.click(); return true; })()`);

await go(`${BASE}/moving`);
await hideCookies();
await shot("00-landing");

await focusNth('input[role="combobox"]', 0);
await typeKeys("10001");
await sleep(900);
await key("Enter", "Enter", 13);
await focusNth('input[role="combobox"]', 1);
await typeKeys("331");
await sleep(900);
await cardTop();
await shot("01-typing-dropdown");
await typeKeys("01");
await sleep(700);
await key("Enter", "Enter", 13);
await js("document.activeElement.blur(), true");
await cardTop();
await shot("02-route-filled");

await click("Continue");
await sleep(500);
await click("2 bedrooms");
await setInput('input[type="date"]', "2026-12-12");
await cardTop();
await shot("03-home");

await click("See prices");
await waitFor(`document.body.innerText.includes("Unlock my prices") || document.body.innerText.includes("movers can take")`);
await sleep(800);
await cardTop();
await shot("04-results-locked");
await js(`window.scrollBy(0, 560), true`);
await shot("04b-results-blurred");

const stamp = Date.now();
await setInput('input[autocomplete="name"], input[name="name"]', "Emma Carter");
await setInput('input[type="email"]', `emma.${stamp}@allship.test`);
await setInput('input[type="tel"]', "(305) 555-0142");
await click("Unlock my prices");
await waitFor(`document.body.innerText.includes("Reserve any mover")`);
await sleep(800);
await cardTop();
await shot("05-results-prices");
await js(`window.scrollBy(0, 260), true`);
await shot("05b-results-scrolled");

await click("Choose AppleUSA", "button");
await sleep(800);
await cardTop();
await shot("06-contact");

await click("Reserve for", "button");
await waitFor(`location.pathname.startsWith("/app/loads/")`, 20000);
await sleep(2500);
await hideCookies();
await shot("07-load");
await click("Accept and pay", "button");
await waitFor(`document.body.innerText.includes("Continue to payment")`);
await shot("08-accept");
await click("Continue to payment", "button");
await waitFor(`document.body.innerText.includes("Confirm test payment")`);
await shot("09-payment");
await click("Confirm test payment", "button");
await sleep(3500);
await js(`window.scrollTo(0, 0), true`);
await shot("10-booked");

ws.close();
chrome.kill();
