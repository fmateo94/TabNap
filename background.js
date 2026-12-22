const api = globalThis.browser ?? globalThis.chrome;
const SLEEP_PAGE = api.runtime.getURL("sleep.html");
const MAX_RECENT = 200;

const DEFAULTS = {
  enabled: true,
  idleMinutes: 30,
  neverSleep: [
    "mail.google.com", "docs.google.com", "meet.google.com", "teams.microsoft.com",
    "zoom.us", "claude.ai", "chatgpt.com", "figma.com", "web.whatsapp.com"
  ]
};

// Safari can stop this script at any moment, so all state lives in storage.
// Every read-change-write goes through this queue so two events can't overwrite each other.
let queue = Promise.resolve();
function locked(fn) {
  const run = queue.then(fn);
  queue = run.catch((e) => console.error("TabNap:", e));
  return run;
}

async function load() {
  const s = await api.storage.local.get(["settings", "lastUsed", "activeIn", "naps", "recent"]);
  return {
    settings: { ...DEFAULTS, ...s.settings },
    lastUsed: s.lastUsed ?? {},  // tabId -> time last looked at
    activeIn: s.activeIn ?? {},  // windowId -> current tabId
    naps: s.naps ?? {},          // napId -> sleeping tab
    recent: s.recent ?? []       // backup list of everything put to sleep
  };
}

const isWeb = (url) => /^https?:\/\//.test(url ?? "");
const isSleepPage = (url) => /\/sleep\.html#/.test(url ?? "") && !isWeb(url);

function isProtected(url, list) {
  const host = new URL(url).hostname;
  return list.some((site) => host === site || host.endsWith("." + site));
}

// Runs inside the page, in every frame, just before sleeping.
function inspectPage() {
  const playing = [...document.querySelectorAll("video,audio")].some((m) => !m.paused && !m.ended);
  const unsaved = globalThis.__tabNapHasUnsaved ? globalThis.__tabNapHasUnsaved() : false;
  return { top: window === window.top, x: scrollX, y: scrollY, playing, unsaved };
}

async function trySleep(tab, state, position) {
  if (tab.active) return "active";
  if (tab.incognito) return "private";
  if (!isWeb(tab.url)) return "notWeb";
  if (tab.pinned) return "pinned";
  if (tab.audible) return "audio";
  if (tab.status === "loading") return "loading";
  if (isProtected(tab.url, state.settings.neverSleep)) return "protected";

  let frames;
  try {
    const results = await api.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true }, func: inspectPage
    });
    frames = results.map((r) => r.result).filter(Boolean);
  } catch {
    return "noAccess";
  }
  const top = frames.find((f) => f.top);
  if (!top) return "noAccess"; // can't check it, so leave it alone
  if (frames.some((f) => f.playing)) return "audio";
  if (frames.some((f) => f.unsaved)) return "unsaved";

  // The tab may have been opened or navigated while we were checking.
  const now = await api.tabs.get(tab.id).catch(() => null);
  if (!now || now.active || now.url !== tab.url) return "active";
  if (now.audible) return "audio";

  const id = crypto.randomUUID();
  const nap = { url: tab.url, title: tab.title || tab.url, x: top.x, y: top.y, at: Date.now(), tabId: tab.id,
    index: tab.index, order: position, base: SLEEP_PAGE };
  state.naps[id] = nap;
  state.recent = [{ url: nap.url, title: nap.title, at: nap.at },
    ...state.recent.filter((r) => r.url !== nap.url)].slice(0, MAX_RECENT);
  // Save before leaving the page, so the address can't be lost.
  await api.storage.local.set({ naps: state.naps, recent: state.recent });

  const hash = new URLSearchParams({ id, u: nap.url, t: nap.title });
  try {
    await api.tabs.update(tab.id, { url: `${SLEEP_PAGE}#${hash}` });
  } catch {
    delete state.naps[id];
    await api.storage.local.set({ naps: state.naps });
    return "failed";
  }
  return "slept";
}

function sweep(force = false) {
  return locked(async () => {
    const state = await load();
    if (!force && !state.settings.enabled) return {};
    const tabs = await api.tabs.query({});
    const now = Date.now();
    const lastUsed = {};
    // Playing audio counts as use, so a tab isn't put to sleep the moment its audio pauses.
    for (const t of tabs) lastUsed[t.id] = t.active || t.audible ? now : state.lastUsed[t.id] ?? now;
    await api.storage.local.set({ lastUsed });

    const counts = {};
    for (const t of tabs) {
      if (t.active || !isWeb(t.url)) continue;
      if (!force && now - lastUsed[t.id] < state.settings.idleMinutes * 60000) continue;
      const result = await trySleep(t, state, tabs.indexOf(t));
      counts[result] = (counts[result] ?? 0) + 1;
      if (result === "audio") lastUsed[t.id] = now;
    }
    await api.storage.local.set({ lastUsed });

    // Forget records for tabs closed or woken long ago. The recent list still has them.
    for (const [id, nap] of Object.entries(state.naps)) {
      if (nap.waking && now - nap.waking > 120000) delete state.naps[id];
      else if (now - nap.at > 30 * 86400000) delete state.naps[id];
    }
    await trackSleeping(state.naps);
    await api.storage.local.set({ naps: state.naps });
    return counts;
  });
}

// Safari gives an extension a new internal address each launch, which breaks sleeping
// tabs left over from last time. Safari usually shows them as completely blank tabs, with
// no address, title or history, so refill those from the saved records. They stay asleep
// until opened.
const isBlank = (t) => !t.url && !t.title;

function recoverTabs() {
  return locked(async () => {
    const { naps } = await load();
    const lost = Object.entries(naps).filter(([, n]) => n.base && n.base !== SLEEP_PAGE && !n.waking)
      .sort(([, a], [, b]) => (a.order ?? a.at) - (b.order ?? b.at));
    const tabs = await api.tabs.query({});
    const pairs = [];

    // Best case: Safari kept the old address, which says exactly which page it was.
    for (const t of tabs) {
      if (!isSleepPage(t.url) || t.url.startsWith(SLEEP_PAGE)) continue;
      const params = new URLSearchParams(t.url.split("#")[1]);
      if (!isWeb(params.get("u"))) continue;
      const at = lost.findIndex(([id]) => id === params.get("id"));
      if (at >= 0) lost.splice(at, 1);
      pairs.push([t, params.get("id"), { url: params.get("u"), title: params.get("t") }]);
    }

    // Just after launch Safari shows one empty tab before restoring the rest. Wait for those.
    const restored = lost.every(([, n]) => tabs.length > (n.order ?? 0)) && tabs.length > 1;
    const blanks = restored ? tabs.filter(isBlank) : [];
    if (blanks.length === lost.length) {
      // One blank tab per saved page: fill them in tab order.
      blanks.forEach((t, i) => pairs.push([t, ...lost[i]]));
    } else {
      // Some blanks may be ordinary new tabs, so only fill those in a known position.
      for (const [id, nap] of lost) {
        const same = blanks.filter((t) => t.index === nap.index);
        const rivals = lost.filter(([, n]) => n.index === nap.index);
        if (nap.index !== undefined && same.length === 1 && rivals.length === 1) pairs.push([same[0], id, nap]);
      }
    }

    for (const [tab, id, nap] of pairs) {
      const hash = new URLSearchParams({ id, u: nap.url, t: nap.title || nap.url, direct: "1" });
      const ok = await api.tabs.update(tab.id, { url: `${SLEEP_PAGE}#${hash}` }).then(() => true, () => false);
      if (ok && naps[id]) Object.assign(naps[id], { base: SLEEP_PAGE, tabId: tab.id });
    }
    if (pairs.length) await api.storage.local.set({ naps });
    return pairs.length;
  });
}

// Keep each sleeping tab's position current, and forget tabs that were closed while asleep,
// so a restart doesn't bring them back.
async function trackSleeping(naps) {
  const seen = new Set();
  (await api.tabs.query({})).forEach((t, order) => {
    if (!t.url?.startsWith(SLEEP_PAGE)) return;
    const id = new URLSearchParams(t.url.split("#")[1]).get("id");
    if (!naps[id]) return;
    seen.add(id);
    Object.assign(naps[id], { index: t.index, order, tabId: t.id, seen: true });
    delete naps[id].missing;
  });
  for (const [id, nap] of Object.entries(naps)) {
    if (!nap.base) { delete naps[id]; continue; } // from an early version, with no position saved
    if (nap.base !== SLEEP_PAGE || !nap.seen || seen.has(id)) continue;
    nap.missing ??= Date.now();
    if (Date.now() - nap.missing > 120000) delete naps[id];
  }
}

async function ensureAlarm() {
  if (!(await api.alarms.get("sweep"))) await api.alarms.create("sweep", { periodInMinutes: 1 });
}

api.alarms.onAlarm.addListener((a) => { if (a.name === "sweep") recoverTabs().catch(() => {}).then(() => sweep()); });

api.runtime.onStartup.addListener(async () => {
  // Tab ids change between launches, so idle times start again.
  await locked(() => api.storage.local.set({ lastUsed: {}, activeIn: {} }));
  setTimeout(recoverTabs, 5000); // the one-minute check covers this if Safari stops us first
});
api.runtime.onInstalled.addListener(() => { recoverTabs(); });

// Safari can restore tabs well after launch, so also check when a blank tab is opened.
api.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (tab && isBlank(tab)) recoverTabs();
});

api.tabs.onActivated.addListener(({ tabId, windowId }) => locked(async () => {
  const { lastUsed, activeIn } = await load();
  const now = Date.now();
  const previous = activeIn[windowId];
  if (previous !== undefined) lastUsed[previous] = now; // idle time counts from leaving a tab
  lastUsed[tabId] = now;
  activeIn[windowId] = tabId;
  await api.storage.local.set({ lastUsed, activeIn });
}));

const handlers = {
  // The sleeping page is about to go back to the original.
  waking: (msg, sender) => locked(async () => {
    const { naps } = await load();
    const nap = naps[msg.id];
    if (!nap) return {};
    nap.waking = Date.now();
    nap.tabId = sender.tab?.id ?? nap.tabId;
    await api.storage.local.set({ naps });
    return {};
  }),

  // A page has loaded. If it's one we just woke, tell it where to scroll.
  // Matches on address too, because Safari can change a tab's id along the way.
  arrived: (msg, sender) => locked(async () => {
    const { naps } = await load();
    const waking = Object.entries(naps).filter(([, n]) => n.waking && Date.now() - n.waking < 60000);
    const hit = waking.find(([, n]) => n.url === msg.url) ??
      waking.find(([, n]) => n.tabId === sender.tab?.id);
    if (!hit) return {};
    const [id, nap] = hit;
    delete naps[id];
    await api.storage.local.set({ naps });
    // Going back landed on a different site: load the right page instead.
    if (new URL(nap.url).origin !== new URL(msg.url).origin) return { goto: nap.url };
    return { x: nap.x, y: nap.y };
  }),

  sleepAll: () => sweep(true),

  getState: async () => {
    const { settings, recent } = await load();
    return { settings, recent };
  },

  saveSettings: (msg) => locked(async () => {
    const { settings } = await load();
    await api.storage.local.set({ settings: { ...settings, ...msg.settings } });
    return {};
  })
};

api.runtime.onMessage.addListener((msg, sender, reply) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler(msg, sender).then(reply, (e) => reply({ error: String(e) }));
  return true;
});

ensureAlarm();
