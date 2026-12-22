const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);
const send = (type, extra) => api.runtime.sendMessage({ type, ...extra });
const status = (text) => { $("status").textContent = text; };

const REASONS = {
  pinned: "pinned", audio: "playing media", protected: "on your never-sleep list",
  unsaved: "with unsaved text", noAccess: "not loaded yet or without site access", loading: "still loading",
  private: "private", active: "in use", failed: "failed"
};

async function render() {
  const { settings, recent } = await send("getState");
  $("enabled").checked = settings.enabled;
  $("minutes").value = settings.idleMinutes;
  $("never").value = settings.neverSleep.join("\n");
  $("recent").replaceChildren(...recent.map((r) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = r.url;
    a.textContent = r.title;
    a.title = r.url;
    a.onclick = (e) => { e.preventDefault(); api.tabs.create({ url: r.url }); };
    li.append(a);
    return li;
  }));
}

const save = (settings) => send("saveSettings", { settings });

$("enabled").onchange = () => save({ enabled: $("enabled").checked });
$("minutes").onchange = () => {
  const n = Math.min(1440, Math.max(1, Math.round(Number($("minutes").value)) || 30));
  $("minutes").value = n;
  save({ idleMinutes: n });
};
$("never").onchange = () => {
  // Accept pasted addresses as well as plain site names.
  const sites = $("never").value.split(/\s+/)
    .map((s) => s.toLowerCase().replace(/^https?:\/\//, "").replace(/[/:?#].*$/, "").replace(/^www\./, ""))
    .filter(Boolean);
  save({ neverSleep: [...new Set(sites)] });
};

$("sleepAll").onclick = async () => {
  status("Working…");
  const counts = await send("sleepAll");
  if (counts.error) return status(counts.error);
  const { slept = 0, ...skipped } = counts;
  const why = Object.entries(skipped).map(([k, n]) => `${n} ${REASONS[k] ?? k}`).join(", ");
  status(`${slept} put to sleep.` + (why ? ` Skipped: ${why}.` : ""));
  render();
};

$("protect").onclick = async () => {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (!/^https?:/.test(tab?.url ?? "")) return status("Open a website first.");
  const host = new URL(tab.url).hostname.replace(/^www\./, "");
  const { settings } = await send("getState");
  await save({ neverSleep: [...new Set([...settings.neverSleep, host])] });
  status(`${host} will stay awake.`);
  render();
};

render();
