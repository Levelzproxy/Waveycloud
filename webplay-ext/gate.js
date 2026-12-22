(() => {
  const orig = window.fetch;
  window.fetch = async (...args) => {
    const url = args[0] instanceof Request ? args[0].url : String(args[0]);
    if (url.includes("apis.roblox.com/guac-v2") && url.includes("playtest-access")) {
      return new Response(JSON.stringify({ hasAccess: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return orig.apply(window, args);
  };
})();
