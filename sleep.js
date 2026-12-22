const api = globalThis.browser ?? globalThis.chrome;
const params = new URLSearchParams(location.hash.slice(1));
const url = params.get("u") ?? "";
const valid = /^https?:\/\//.test(url);

document.title = "💤 " + (params.get("t") || url);
const link = document.getElementById("link");
if (valid) {
  link.href = url;
  link.textContent = params.get("t") || url;
}

let waking = false;
async function wake() {
  if (waking || !valid || document.visibilityState !== "visible") return;
  waking = true;
  // Tell the background script first, but never let it hold up waking.
  await Promise.race([
    api.runtime.sendMessage({ type: "waking", id: params.get("id") }).catch(() => {}),
    new Promise((r) => setTimeout(r, 500))
  ]);
  if (params.get("direct") || history.length < 2) return location.replace(url);
  history.back(); // no reload banner, and Safari returns you to your place
  setTimeout(() => location.replace(url), 2000); // only reached if going back did nothing
}

document.addEventListener("visibilitychange", wake);
// Pressing Forward can bring this page back from memory; let it wake again.
addEventListener("pageshow", (e) => { if (e.persisted) waking = false; wake(); });
