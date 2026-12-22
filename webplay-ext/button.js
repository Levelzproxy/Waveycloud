(() => {
  const ID = "webplay-unlock-btn";

  async function sha256hex(s) {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");
  }

  async function userId() {
    const m = document.querySelector('meta[name="user-data"]');
    if (m && m.dataset.userid) return m.dataset.userid;
    try {
      const r = await fetch("https://users.roblox.com/v1/users/authenticated", { credentials: "include" });
      if (r.ok) return String((await r.json()).id);
    } catch (e) {}
    return null;
  }

  function placeId() {
    const m = document.getElementById("game-detail-meta-data");
    return (m && m.dataset.placeId) || (location.pathname.match(/\/games\/(\d+)/) || [])[1];
  }

  async function launch() {
    const pid = placeId();
    const uid = await userId();
    if (!pid) return alert("No place id on this page.");
    if (!uid) return alert("Sign in to Roblox first.");
    const hash = "3f" + (await sha256hex("wasm-hash-v1:" + uid)).slice(0, 16);
    const u = new URL("https://play.roblox.com/games/start");
    u.searchParams.set("placeId", pid);
    u.searchParams.set("joinAttemptId", crypto.randomUUID());
    u.searchParams.set("wasmJoinId", hash);
    u.searchParams.set("renderer", "webgl");
    window.open(u.toString(), "_blank");
  }

  function sync() {
    if (!/^\/games\/\d+/.test(location.pathname)) return;
    const anchor = document.getElementById("game-details-play-button-container");
    if (!anchor) return;
    if (anchor.querySelector('[data-testid="play-on-web-button"]')) return;
    if (document.getElementById(ID)) return;
    const btn = document.createElement("button");
    btn.id = ID;
    btn.type = "button";
    btn.textContent = "Play in browser (unlocked)";
    btn.style.cssText = "display:block;width:100%;margin-top:8px;padding:12px;border:0;border-radius:8px;background:#335fff;color:#fff;font-size:16px;font-weight:600;cursor:pointer;";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      launch().catch(err => alert("Play failed: " + err));
    });
    anchor.insertAdjacentElement("afterend", btn);
  }

  const start = () => {
    sync();
    new MutationObserver(sync).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
