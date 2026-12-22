(() => {
  const api = globalThis.browser ?? globalThis.chrome;

  // Remember which fields you've typed in, so tabs with unfinished text are never put to sleep.
  const edited = new Set();
  addEventListener("input", (e) => {
    const el = e.composedPath()[0];
    if (e.isTrusted && el instanceof Element && el.type !== "search") edited.add(el);
  }, true);

  globalThis.__tabNapHasUnsaved = () => [...edited].some((el) => {
    if (!el.isConnected) return false;
    const text = "value" in el ? el.value : el.textContent;
    return Boolean(text && text.trim());
  });

  if (window !== window.top) return;

  function restoreScroll(x, y) {
    if (!y && !x) return;
    let stop = false;
    const cancel = () => { stop = true; };
    for (const type of ["wheel", "touchstart", "keydown", "mousedown"]) {
      addEventListener(type, cancel, { once: true, passive: true });
    }
    const started = Date.now();
    // Pages often grow as they load, so keep trying briefly unless you take over.
    (function attempt() {
      if (stop || Date.now() - started > 6000) return;
      if (Math.abs(scrollY - y) > 4 || Math.abs(scrollX - x) > 4) {
        scrollTo({ left: x, top: y, behavior: "instant" });
      }
      setTimeout(attempt, 200);
    })();
  }

  async function arrived(fromMemory) {
    const r = await api.runtime.sendMessage({ type: "arrived", url: location.href }).catch(() => null);
    if (!r) return;
    if (r.goto) return location.replace(r.goto);
    if (fromMemory || r.y === undefined) return; // restored from memory: already in place
    if (document.readyState === "loading") {
      addEventListener("DOMContentLoaded", () => restoreScroll(r.x, r.y), { once: true });
    } else {
      restoreScroll(r.x, r.y);
    }
  }

  addEventListener("pageshow", (e) => { if (e.persisted) arrived(true); });
  arrived(false);
})();
