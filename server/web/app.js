"use strict";
const el = (id) => document.getElementById(id);
// Avoid repeating screen-reader announcements on reconnects and background sync retries.
function announce(field, message) {
  const target = el(field);
  if (target.textContent !== message) target.textContent = message;
}
const errorMessage = (message) => announce("error", message);
const [mode, id] = location.hash.slice(1).split("/");
let snapshot,
  token,
  db,
  socket,
  busy = false;
const dbReady = new Promise((resolve, reject) => {
  const request = indexedDB.open("courtside-v1", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("events", { keyPath: "id" });
  request.onsuccess = () => {
    db = request.result;
    resolve();
  };
  request.onerror = () => reject(request.error);
});
async function queue(method, value) {
  await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("events", method === "getAll" ? "readonly" : "readwrite");
    const store = tx.objectStore("events");
    const req = value === undefined ? store[method]() : store[method](value);
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
async function api(path, options = {}) {
  const res = await fetch(path, {
    cache: "no-store",
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}
el("newGame").onsubmit = async (event) => {
  event.preventDefault();
  const form = event.currentTarget,
    button = form.querySelector("button");
  button.disabled = true;
  try {
    const g = await api("/api/games", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    localStorage.setItem("scorer." + g.id, g.token);
    delete g.token;
    localStorage.setItem("last." + g.id, JSON.stringify(g));
    location.hash = "score/" + g.id;
  } catch (e) {
    errorMessage(e.message);
    button.disabled = false;
  }
};
el("join").onsubmit = (event) => {
  event.preventDefault();
  const next = "#watch/" + event.currentTarget.code.value.trim().toLowerCase();
  if (location.hash === next) location.reload();
  else location.hash = next;
};
window.addEventListener("hashchange", () => location.reload());
el("copyLink").onclick = async () => {
  const link = el("spectator");
  try {
    await navigator.clipboard.writeText(link.value);
    el("copyStatus").textContent = "Spectator link copied.";
  } catch {
    link.select();
    el("copyStatus").textContent = "Copy the selected spectator link.";
  }
};
function show(g) {
  if (snapshot && g.revision < snapshot.revision) return;
  el("loading").hidden = true;
  el("game").hidden = false;
  snapshot = g;
  localStorage.setItem("last." + id, JSON.stringify(g));
  el("hn").textContent = g.home;
  el("an").textContent = g.away;
  for (const [field, points] of [
    ["hs", g.homeScore],
    ["as", g.awayScore],
  ]) {
    announce(field, String(points));
  }
  if (token && !el("scoreButtons").children.length) {
    for (const team of ["home", "away"]) {
      const group = document.createElement("section"),
        name = document.createElement("strong");
      name.textContent = g[team];
      group.append(name);
      for (const points of [1, 2, 3]) {
        const b = document.createElement("button");
        b.textContent = "+" + points;
        b.setAttribute("aria-label", g[team] + " plus " + points);
        b.onclick = async () => {
          try {
            const bytes = crypto.getRandomValues(new Uint8Array(16));
            const eventId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
            await queue("add", { id: eventId, game: id, team, points });
            await flush();
          } catch (e) {
            errorMessage(e.message);
          }
        };
        group.append(b);
      }
      el("scoreButtons").append(group);
    }
  }
}
async function pendingEvents() {
  return (await queue("getAll")).filter((e) => e.game === id);
}
async function flush() {
  if (busy || !token) return;
  busy = true;
  try {
    for (;;) {
      const events = await pendingEvents();
      if (!events.length) break;
      for (const e of events) {
        const result = await api("/api/games/" + id + "/events", {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: JSON.stringify({ id: e.id, team: e.team, points: e.points }),
        });
        show(result);
        await queue("delete", e.id);
      }
    }
    errorMessage("");
  } catch (e) {
    errorMessage(
      navigator.onLine
        ? "Could not sync. " + e.message
        : "Offline. Scoring will resume syncing when you reconnect.",
    );
  } finally {
    busy = false;
    const n = (await pendingEvents()).length;
    announce(
      "pending",
      n
        ? n +
            (n === 1 ? " basket" : " baskets") +
            " saved on this device. The board shows the last confirmed score."
        : "",
    );
  }
}
function connect() {
  socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/games/" + id + "/live",
  );
  socket.onmessage = (event) => {
    show(JSON.parse(event.data));
    announce("status", "Live · Game code " + id);
  };
  socket.onopen = () => {
    if (token) flush();
  };
  socket.onclose = () => {
    announce("status", "Disconnected · Reconnecting");
    setTimeout(connect, 2500);
  };
}
async function openGame() {
  if (!["watch", "score"].includes(mode) || !/^[a-f0-9]{16}$/.test(id)) return;
  el("setup").hidden = true;
  el("loading").hidden = false;
  token = mode === "score" ? localStorage.getItem("scorer." + id) : null;
  el("controls").hidden = el("pair").hidden = !token;
  el("viewLabel").textContent = token ? "SCOREKEEPER" : "SPECTATOR";
  const link = location.origin + "/#watch/" + id;
  el("spectator").value = el("openSpectator").href = link;
  if (token) {
    window.addEventListener("online", flush);
    el("server").value = location.origin;
    el("gameCode").value = id;
    el("scorerToken").value = token;
    setInterval(flush, 6000);
  }
  const cached = localStorage.getItem("last." + id);
  if (cached) show(JSON.parse(cached));
  try {
    show(await api("/api/games/" + id));
  } catch (e) {
    if (!cached) {
      el("loading").hidden = true;
      el("setup").hidden = false;
      errorMessage(e.message + " Check the game code or your connection.");
      el("join").elements.code.value = id;
      el("join").elements.code.focus();
      return;
    }
    announce("status", "Showing the last saved score. Reconnecting…");
  }
  connect();
}
openGame().catch((e) => errorMessage(e.message));
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
