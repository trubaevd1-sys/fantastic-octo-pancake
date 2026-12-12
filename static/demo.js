// Static online demo: answers the dashboard's API calls from a pre-computed snapshot (snap/*.json)
// produced by scripts/build_static_demo.py. Nothing is computed in the browser; actions that need the
// Python server (daily run, report generation, analysing your own CSV) explain how to run it locally.
(() => {
  const realFetch = window.fetch.bind(window);
  const key = (p) => p.replace(/^\//, "").replace(/[^A-Za-z0-9]+/g, "_");
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const LOCAL = "Онлайн-демо — це знімок даних без Python-сервера. Ця дія працює в повній версії: " +
    "запустіть сервіс локально (README → «Швидкий старт»).";

  window.fetch = async (input, opts = {}) => {
    const path = typeof input === "string" ? input : input.url;
    if (!path.startsWith("/")) return realFetch(input, opts);
    const method = (opts.method || "GET").toUpperCase();
    if (method === "POST" && path.startsWith("/upload")) {
      const f = opts.body && opts.body.get && opts.body.get("file");
      const name = f && f.name ? f.name : "";
      const r = await realFetch(`snap/upload_${key(name)}.json`);
      if (r.ok) return r;
      return json({ error: "static_demo", message: "У онлайн-демо можна проаналізувати лише 3 приклади праворуч. " + LOCAL }, 400);
    }
    if (method !== "GET") return json({ error: "static_demo", message: LOCAL }, 400);
    const r = await realFetch(`snap/${key(path)}.json`);
    if (r.ok) return r;
    return json({ error: "not_in_snapshot", message: "Цих даних немає у знімку онлайн-демо" }, 404);
  };

  // sample links: "analyse this example" instead of a download (downloads are blocked in the viewer)
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-sample]");
    if (!a) return;
    e.preventDefault();
    const input = document.getElementById("file");
    const dt = new DataTransfer();
    dt.items.add(new File(["demo"], a.dataset.sample, { type: "text/csv" }));
    input.files = dt.files;
    input.dispatchEvent(new Event("change"));
  });
})();
