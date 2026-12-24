// =====================================================================
//  Le Juste Prix de Noël — serveur de jeu
//  Lancer :  node server.js      (ou double-clic sur lancer.sh)
//  Écran (animateur) : http://localhost:3000
//  Joueurs : scannent le QR code affiché à l'écran (même Wi-Fi).
// =====================================================================
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const QRCode = require("qrcode");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, "public");
const SAVE = path.join(__dirname, "partie.json");

/* ---------------- adresse à mettre dans le QR code ---------------- */
function lanIp() {
  const all = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === "IPv4" && !a.internal) all.push(a.address);
  const score = ip => ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : ip.startsWith("172.") ? 3 : 2;
  all.sort((a, b) => score(a) - score(b));
  return all[0] || "localhost";
}
// Adresse publique (tunnel Internet) : variable PUBLIC_URL ou fichier url-publique.txt
const URL_FILE = path.join(__dirname, "url-publique.txt");
function joinUrl() {
  let pub = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "";
  try { pub = fs.readFileSync(URL_FILE, "utf8").trim() || pub; } catch {}
  return pub ? pub.replace(/\/+$/, "") + "/jouer" : `http://${lanIp()}:${PORT}/jouer`;
}

/* ---------------- état de la partie ---------------- */
let state = { players: {}, answers: {}, results: {}, phase: "lobby", round: null };
try { state = { ...state, ...JSON.parse(fs.readFileSync(SAVE, "utf8")) }; } catch {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFile(SAVE, JSON.stringify(state), () => {}), 300);
}

/* ---------------- temps réel (Server-Sent Events) ---------------- */
const hosts = new Set();          // écrans animateur
const players = new Map();        // id joueur -> Set(res)

function send(res, data) { res.write(`data: ${JSON.stringify(data)}\n\n`); }
function hostView() {
  const key = state.round && state.round.key;
  const ans = key != null ? state.answers[key] || {} : {};
  return {
    type: "host",
    players: Object.entries(state.players).map(([id, p]) => ({ id, prenom: p.prenom, nom: p.nom })),
    answeredIds: Object.keys(ans).filter(id => state.players[id]),
    answered: Object.keys(ans).filter(id => state.players[id]).length,
    phase: state.phase,
  };
}
function playerView(id) {
  const p = state.players[id];
  if (!p) return { type: "unknown" };
  const r = state.round;
  const key = r && r.key;
  return {
    type: "player",
    me: { prenom: p.prenom, nom: p.nom },
    phase: state.phase,
    round: r,
    answer: key != null && state.answers[key] ? state.answers[key][id] || null : null,
    result: key != null && state.results[key] ? state.results[key][id] || { none: true } : null,
  };
}
function pushHosts() { const v = hostView(); for (const h of hosts) send(h, v); }
function pushPlayer(id) { const set = players.get(id); if (set) { const v = playerView(id); for (const r of set) send(r, v); } }
function pushAllPlayers() { for (const id of players.keys()) pushPlayer(id); }
setInterval(() => { for (const h of hosts) h.write(": ping\n\n"); for (const s of players.values()) for (const r of s) r.write(": ping\n\n"); }, 20000);

/* ---------------- utilitaires HTTP ---------------- */
// L'écran animateur n'est accessible que depuis CET ordinateur (http://localhost).
// Les requêtes qui arrivent par le tunnel Internet ont un autre nom d'hôte ou un en-tête X-Forwarded-* : refusées.
const isLocal = req => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)
  && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || "")
  && !req.headers["x-forwarded-for"] && !req.headers["x-forwarded-host"] && !req.headers["x-real-ip"];
// En ligne (Render…) : l'animateur ouvre une fois  https://…/?cle=SA_CLE  (variable ADMIN_KEY) ; un cookie le reconnaît ensuite.
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const crypto = require("crypto");
const sameKey = k => { const a = Buffer.from(String(k || "")), b = Buffer.from(ADMIN_KEY); return ADMIN_KEY.length >= 8 && a.length === b.length && crypto.timingSafeEqual(a, b); };
const cookieKey = req => { const m = /(?:^|;\s*)cle=([^;]+)/.exec(req.headers.cookie || ""); try { return m ? decodeURIComponent(m[1]) : ""; } catch { return ""; } };
const isHost = req => isLocal(req) || sameKey(cookieKey(req));
function json(res, code, data) { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); }
function body(req) {
  return new Promise(resolve => {
    let b = ""; req.on("data", c => { b += c; if (b.length > 1e5) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({}); } });
  });
}
const clean = (s, n = 40) => String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };
function serveFile(res, file) {
  const full = path.join(PUBLIC, file);
  if (!full.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Introuvable"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(full).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
}

/* ---------------- routes ---------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;

  // pages
  if (req.method === "GET" && (p === "/" || p === "/index.html")) {
    const cle = url.searchParams.get("cle");
    if (cle != null && sameKey(cle)) {   // l'animateur se connecte avec sa clé
      const secure = (req.headers["x-forwarded-proto"] || "").includes("https") ? "; Secure" : "";
      res.writeHead(302, { Location: "/", "Set-Cookie": `cle=${encodeURIComponent(cle)}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${secure}` });
      return res.end();
    }
    if (!isHost(req)) { res.writeHead(302, { Location: "/jouer" }); return res.end(); }  // les téléphones vont sur /jouer
    return serveFile(res, "index.html");
  }
  if (req.method === "GET" && (p === "/jouer" || p === "/jouer/")) return serveFile(res, "jouer.html");
  if (req.method === "GET" && p.startsWith("/images/")) return serveFile(res, decodeURIComponent(p));

  // flux temps réel
  if (p === "/api/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.write(":" + " ".repeat(4096) + "\n\nretry: 1500\n\n");  // remplissage : évite que le tunnel garde le flux en mémoire
    if (url.searchParams.get("role") === "host" && isHost(req)) {
      hosts.add(res); send(res, hostView());
      req.on("close", () => hosts.delete(res));
    } else {
      const id = url.searchParams.get("id") || "";
      if (!players.has(id)) players.set(id, new Set());
      players.get(id).add(res); send(res, playerView(id));
      req.on("close", () => { const s = players.get(id); if (s) { s.delete(res); if (!s.size) players.delete(id); } });
    }
    return;
  }

  // état du joueur (le téléphone le redemande chaque seconde)
  if (req.method === "GET" && p === "/api/state") return json(res, 200, playerView(url.searchParams.get("id") || ""));

  // joueurs
  if (req.method === "POST" && p === "/api/join") {
    const b = await body(req);
    const prenom = clean(b.prenom), nom = clean(b.nom);
    if (!prenom) return json(res, 400, { error: "Prénom manquant" });
    const id = b.id && state.players[b.id] ? b.id : newId();
    state.players[id] = { prenom, nom, joined: state.players[id]?.joined || Date.now() };
    save(); pushHosts();
    return json(res, 200, { id });
  }
  if (req.method === "POST" && p === "/api/answer") {
    const b = await body(req);
    const r = state.round;
    if (!state.players[b.id]) return json(res, 403, { error: "Joueur inconnu, reconnectez-vous." });
    if (!r || state.phase !== "question" || b.key !== r.key) return json(res, 409, { error: "Les réponses sont fermées." });
    const values = (Array.isArray(b.values) ? b.values : []).slice(0, r.fields.length).map(v => Number(v));
    if (values.length !== r.fields.length || values.some(v => !isFinite(v) || v < 0 || v > 1e7))
      return json(res, 400, { error: "Prix invalide." });
    (state.answers[r.key] ||= {})[b.id] = { values, t: Date.now() };
    save(); pushHosts(); pushPlayer(b.id);
    return json(res, 200, { ok: true });
  }

  // animateur (uniquement depuis l'ordinateur qui fait tourner le serveur)
  if (p.startsWith("/api/host/") && !isHost(req)) return json(res, 403, { error: "Réservé à l'animateur" });
  if (req.method === "GET" && p === "/api/host/info") {
    const JOIN_URL = joinUrl();
    const qr = await QRCode.toString(JOIN_URL, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#061a13", light: "#ffffff" } });
    return json(res, 200, { joinUrl: JOIN_URL, qr });
  }
  if (req.method === "POST" && p === "/api/host/phase") {
    const b = await body(req);
    state.phase = String(b.phase || "lobby");
    state.round = b.round || null;
    if (state.phase === "question" && state.round) delete state.results[state.round.key];  // on rejoue la manche
    save(); pushHosts(); pushAllPlayers();
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET" && p === "/api/host/answers") {
    const key = url.searchParams.get("key");
    const ans = state.answers[key] || {};
    const list = Object.entries(ans).filter(([id]) => state.players[id])
      .map(([id, a]) => ({ id, prenom: state.players[id].prenom, nom: state.players[id].nom, values: a.values, t: a.t }));
    return json(res, 200, { answers: list, players: Object.keys(state.players).length });
  }
  if (req.method === "POST" && p === "/api/host/results") {
    const b = await body(req);
    if (b.key != null && b.results && typeof b.results === "object") { state.results[b.key] = b.results; save(); pushAllPlayers(); }
    return json(res, 200, { ok: true });
  }
  if (req.method === "POST" && p === "/api/host/reset") {
    const b = await body(req);
    state.answers = {}; state.results = {}; state.phase = "lobby"; state.round = null;
    if (b.players) state.players = {};
    save(); pushHosts(); pushAllPlayers();
    return json(res, 200, { ok: true });
  }
  if (req.method === "POST" && p === "/api/host/kick") {
    const b = await body(req);
    delete state.players[b.id]; save(); pushHosts(); pushPlayer(b.id);
    return json(res, 200, { ok: true });
  }

  res.writeHead(404); res.end("Introuvable");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("\n  🎄  Le Juste Prix de Noël est lancé !\n");
  console.log(`  Écran de l'animateur : http://localhost:${PORT}`);
  console.log(`  Adresse des joueurs  : ${joinUrl()}\n`);
  console.log("  Ctrl+C pour arrêter.\n");
});
