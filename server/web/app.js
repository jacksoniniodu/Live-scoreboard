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
  const lead = g.homeScore - g.awayScore;
  const winner = lead > 0 ? g.home : g.away;
  const result = lead === 0 ? "Tied" : winner + (g.final ? " won by " : " ahead by ") + Math.abs(lead);
  el("summary").textContent = g.final ? "Final · " + result : g.revision === 0 ? "Ready for tipoff" : result;
  el("hs").classList.toggle("long", g.homeScore > 999);
  el("as").classList.toggle("long", g.awayScore > 999);
  if (g.final && token) {
    pendingEvents()
      .then((events) => {
        if (events.length && snapshot.final) {
          announce("error", "Reopen the game to sync baskets saved on this device.");
        }
      })
      .catch((err) => errorMessage(err.message));
  }
  el("controls").hidden = !token || g.final;
  el("finish").hidden = !token;
  el("finish").textContent = g.final ? "Reopen game" : "End game";
  el("viewLabel").textContent = g.final ? "Final score" : token ? "Scorekeeper" : "Spectator";
  document.title =
    g.home +
    " " +
    g.homeScore +
    " – " +
    g.awayScore +
    " " +
    g.away +
    " · " +
    (g.final ? "Final · " : "") +
    "Courtside";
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
  if (busy || !token || snapshot?.final) return;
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
    el("status").classList.toggle("live", !snapshot.final);
    announce("status", snapshot.final ? "Game over" : "Live");
  };
  socket.onopen = () => {
    if (token) flush();
  };
  socket.onclose = () => {
    el("status").classList.remove("live");
    announce("status", "Reconnecting…");
    setTimeout(connect, 2500);
  };
}
async function openGame() {
  if (!["watch", "score"].includes(mode) || !/^[a-f0-9]{16}$/.test(id)) return;
  el("homeLink").hidden = false;
  document.querySelector(".sport").hidden = true;
  el("code").textContent = id;
  el("setup").hidden = true;
  el("loading").hidden = false;
  token = mode === "score" ? localStorage.getItem("scorer." + id) : null;
  el("controls").hidden = el("pair").hidden = !token;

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
  rememberGame();
  connect();
}
function rememberGame() {
  const recent = JSON.parse(localStorage.getItem("courtside.recent") || "[]");
  localStorage.setItem(
    "courtside.recent",
    JSON.stringify([id, ...recent.filter((key) => key !== id)].slice(0, 6)),
  );
}
function showRecent() {
  const saved = JSON.parse(localStorage.getItem("courtside.recent") || "[]");
  for (const key of saved) {
    if (!/^[a-f0-9]{16}$/.test(key)) continue;
    const game = JSON.parse(localStorage.getItem("last." + key) || "null");
    if (!game) continue;
    const link = document.createElement("a"),
      title = document.createElement("span"),
      points = document.createElement("strong");
    const canScore = Boolean(localStorage.getItem("scorer." + key));
    link.href = (canScore ? "#score/" : "#watch/") + key;
    title.textContent =
      (game.final ? "Final" : canScore ? "Resume" : "Watch") + " · " + game.home + " vs " + game.away;
    points.textContent = game.homeScore + " – " + game.awayScore;
    link.append(title, points);
    el("games").append(link);
    el("recent").hidden = false;
  }
}
el("reveal").onclick = () => {
  const hidden = el("scorerToken").type === "password";
  el("scorerToken").type = hidden ? "text" : "password";
  el("reveal").textContent = hidden ? "Hide token" : "Show token";
};
const dialog = el("confirmation");
let transition;
el("finish").onclick = async () => {
  try {
    if (!snapshot.final && (busy || (await pendingEvents()).length)) {
      errorMessage("Wait for all baskets to sync before ending the game.");
      return;
    }
    transition = { revision: snapshot.revision, final: !snapshot.final };
    const label = transition.final ? "End game" : "Reopen game";
    el("prompt").textContent = label + "?";
    el("confirm").textContent = label;
    el("explain").textContent = transition.final
      ? snapshot.home +
        " " +
        snapshot.homeScore +
        " – " +
        snapshot.awayScore +
        " " +
        snapshot.away +
        ". Check that all scorers are synced. Spectators will see this as the final score."
      : "Scoring will resume for everyone with a scorer key. Spectators will see live updates again.";
    dialog.returnValue = "";
    dialog.showModal();
  } catch (e) {
    errorMessage(e.message);
  }
};
dialog.onclose = async () => {
  if (dialog.returnValue !== "confirm") return;
  el("finish").disabled = true;
  el("scoreButtons").inert = true;
  try {
    if (transition.final && (busy || (await pendingEvents()).length))
      throw Error("Sync all baskets before ending the game.");
    const game = await api("/api/games/" + id + "/phase", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: JSON.stringify(transition),
    });
    show(game);
    errorMessage("");
    if (!game.final) await flush();
  } catch (e) {
    errorMessage(navigator.onLine ? e.message : "Reconnect before changing game status.");
    try {
      show(await api("/api/games/" + id));
    } catch {}
  } finally {
    el("finish").disabled = false;
    el("scoreButtons").inert = false;
  }
};
attachCommands(document.querySelector(".command-trigger"), () => {
  if (!el("setup").hidden) {
    const games = Array.from(el("games").children, (link) => ({
      label: link.firstChild.textContent,
      hint: "On this device · " + link.lastChild.textContent,
      run: () => link.click(),
    }));
    return [
      {
        label: "Start a game",
        hint: "Enter the home and away teams",
        run: () => el("newGame").elements.home.focus(),
      },
      { label: "Watch a game", hint: "Enter a spectator code", run: () => el("join").elements.code.focus() },
      ...games,
    ];
  }
  const actions = [
    { label: "Game desk", hint: "Start a game or find recent scores", run: () => el("homeLink").click() },
  ];
  if (snapshot) {
    actions.unshift(
      { label: "Copy spectator link", hint: "Share the read-only score", run: () => el("copyLink").click() },
      {
        label: "Open spectator view",
        hint: "See the scoreboard in another tab",
        run: () => el("openSpectator").click(),
      },
    );
    if (token && !el("finish").disabled) {
      actions.push({
        label: el("finish").textContent,
        hint: snapshot.final
          ? "Confirm before resuming live scoring"
          : "Review the score before making it final",
        run: () => el("finish").click(),
      });
    }
  }
  return actions;
});

showRecent();
openGame().catch((e) => errorMessage(e.message));
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
