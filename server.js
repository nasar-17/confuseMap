const express = require("express");
const mysql = require("mysql2/promise");
const QRCode = require("qrcode");
const { Server } = require("socket.io");
const { randomBytes, randomInt, createHash } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const path = require("node:path");
const {
  apiLogger,
  getRequestClient,
  getSocketClient,
  logEvent,
} = require("./logger");
const app = express();
const server = createServer(app);
const io = new Server(server, { transports: ["websocket"], maxHttpBufferSize: 8192 });
const pollChoices = ["bingung", "ingin_dibahas", "paham"];
const sessionRoom = (id) => `session:${id}`;
app.disable("x-powered-by");
const pool = mysql.createPool({
  host: process.env.DB_HOST || "db",
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || "confusemap",
  user: process.env.DB_USER || "confusemap",
  password: process.env.DB_PASSWORD,
  connectionLimit: 10,
  supportBigNumbers: true,
  bigNumberStrings: true,
  charset: "utf8mb4",
});
const base = new URL(process.env.PUBLIC_BASE_URL || "http://localhost:8080");
if (
  !["http:", "https:"].includes(base.protocol) ||
  base.username ||
  base.password ||
  base.pathname !== "/" ||
  base.search ||
  base.hash
)
  throw new Error("PUBLIC_BASE_URL harus berupa origin HTTP/HTTPS");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("hex");
const fail = (status, message) => Object.assign(new Error(message), { status });
function text(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    throw fail(400, `${label} wajib diisi, maksimal ${max} karakter.`);
  return value.trim();
}
function code(value) {
  if (typeof value !== "string" || !/^[A-Z2-9]{6}$/.test(value))
    throw fail(400, "Kode sesi harus berisi 6 huruf/angka.");
  return value;
}
app.use((req, res, next) => {
  const host = req.get("host") || "";
  const socketOrigins = /^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d+)?$/i.test(host)
    ? ` ws://${host} wss://${host}`
    : "";
  res.set({
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      `default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'${socketOrigins}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  });
  if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "8kb" }));
// shortcut: limiter satu proses; gunakan penyimpanan bersama jika web direplikasi.
const attempts = new Map();
const cleanup = setInterval(() => {
  for (const [key, entry] of attempts)
    if (entry.until < Date.now()) attempts.delete(key);
}, 60000);
cleanup.unref();
app.use("/api", apiLogger);
app.use("/api", (req, res, next) => {
  if (req.method !== "POST") return next();
  const key = req.ip;
  const now = Date.now();
  let entry = attempts.get(key);
  if (!entry || entry.until <= now) {
    entry = { count: 0, until: now + 60000 };
    attempts.set(key, entry);
  }
  if (++entry.count > 120) {
    res.set("Retry-After", String(Math.ceil((entry.until - now) / 1000)));
    return next(fail(429, "Terlalu banyak permintaan. Tunggu satu menit."));
  }
  next();
});
app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});
app.post("/api/sessions", async (req, res) => {
  const title = text(req.body?.title, 120, "Nama sesi");
  const managerToken = secret();
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 5; attempt++) {
    const sessionCode = Array.from(
      { length: 6 },
      () => alphabet[randomInt(alphabet.length)],
    ).join("");
    try {
      await pool.execute(
        "INSERT INTO sessions (code, title, manager_token_hash) VALUES (?, ?, ?)",
        [sessionCode, title, hash(managerToken)],
      );
      req.session = { code: sessionCode };
      req.actor = { role: "dosen", participantId: null };
      logEvent("info", "audit.session_create", {
        sessionCode,
        role: "dosen",
        ...getRequestClient(req),
      });
      return res.status(201).json({
        code: sessionCode,
        title,
        managerToken,
        managerUrl: `${base.origin}/session/${sessionCode}#manager=${managerToken}`,
        joinUrl: `${base.origin}/join/${sessionCode}`,
      });
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error;
    }
  }
  throw fail(503, "Belum dapat membuat kode sesi. Silakan coba lagi.");
});
async function getSession(value) {
  const sessionCode = code(value);
  const [rows] = await pool.execute(
    "SELECT id, code, title, manager_token_hash, created_at FROM sessions WHERE code = ?",
    [sessionCode],
  );
  if (!rows.length)
    throw fail(404, "Sesi tidak ditemukan. Periksa kembali kodenya.");
  return rows[0];
}
app.post("/api/sessions/:code/join", async (req, res) => {
  const session = await getSession(req.params.code);
  const participantToken = secret();
  const [result] = await pool.execute(
    "INSERT INTO participants (session_id, token_hash) VALUES (?, ?)",
    [session.id, hash(participantToken)],
  );
  req.session = session;
  req.actor = { role: "mahasiswa", participantId: result.insertId };
  logEvent("info", "audit.session_join", {
    sessionCode: session.code,
    role: "mahasiswa",
    participantId: String(result.insertId),
    ...getRequestClient(req),
  });
  io.to(sessionRoom(session.id)).emit("session:changed");
  res
    .status(201)
    .json({ code: session.code, title: session.title, participantToken });
});
async function authenticate(sessionCode, token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    throw fail(
      401,
      "Token akses diperlukan. Bergabung kembali atau buka tautan pengelola.",
    );
  const session = await getSession(sessionCode);
  const tokenHash = hash(token);
  if (tokenHash === session.manager_token_hash)
    return { session, actor: { role: "dosen", participantId: null } };
  const [rows] = await pool.execute(
    "SELECT id FROM participants WHERE session_id = ? AND token_hash = ?",
    [session.id, tokenHash],
  );
  if (!rows.length) throw fail(403, "Token tidak memiliki akses ke sesi ini.");
  return { session, actor: { role: "mahasiswa", participantId: rows[0].id } };
}
async function authorize(req, res, next) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1];
  const { session, actor } = await authenticate(req.params.code, token);
  req.session = session;
  req.actor = actor;
  next();
}
io.use(async (socket, next) => {
  const client = getSocketClient(socket);
  try {
    const { code: sessionCode, token } = socket.handshake.auth || {};
    const { session, actor } = await authenticate(sessionCode, token);
    socket.data.sessionId = session.id;
    socket.data.sessionCode = session.code;
    socket.data.role = actor.role;
    socket.data.participantId = actor.participantId
      ? String(actor.participantId)
      : null;
    socket.data.client = client;
    next();
  } catch (error) {
    logEvent("warn", "ws.auth_failed", {
      ...client,
      reason: error.code || error.message,
    });
    next(new Error(error.status < 500 ? error.message : "Koneksi realtime belum tersedia."));
  }
});
io.on("connection", (socket) => {
  socket.join(sessionRoom(socket.data.sessionId));
  logEvent("info", "ws.connect", {
    sessionCode: socket.data.sessionCode,
    role: socket.data.role,
    participantId: socket.data.participantId,
    ...socket.data.client,
  });
  socket.on("disconnect", (reason) => {
    logEvent("info", "ws.disconnect", {
      sessionCode: socket.data.sessionCode,
      role: socket.data.role,
      participantId: socket.data.participantId,
      ip: socket.data.client.ip,
      reason,
    });
  });
});
app.get("/api/sessions/:code", authorize, async (req, res) => {
  const [counts] = await pool.execute(
    "SELECT COUNT(*) AS total FROM participants WHERE session_id = ?",
    [req.session.id],
  );
  res.json({
    code: req.session.code,
    title: req.session.title,
    createdAt: req.session.created_at,
    role: req.actor.role,
    participantCount: Number(counts[0].total),
    joinUrl: `${base.origin}/join/${req.session.code}`,
  });
});
app.get("/api/sessions/:code/qr", authorize, async (req, res) => {
  if (req.actor.role !== "dosen")
    throw fail(403, "Hanya pengelola yang dapat mengakses QR.");
  const png = await QRCode.toBuffer(
    `${base.origin}/join/${req.session.code}?via=qr`,
    { width: 360, margin: 2, errorCorrectionLevel: "M" },
  );
  res.type("png").send(png);
});
app.get("/api/sessions/:code/topics", authorize, async (req, res) => {
  const participantId = req.actor.participantId;
  const [rows] = await pool.execute(
    `SELECT t.id, t.content, t.author_role AS authorRole, t.created_at AS createdAt,
       t.participant_id AS authorId,
       COUNT(CASE WHEN r.kind = 'bingung' THEN 1 END) AS bingung,
       COUNT(CASE WHEN r.kind = 'ingin_dibahas' THEN 1 END) AS ingin_dibahas,
       COUNT(CASE WHEN r.kind = 'paham' THEN 1 END) AS paham,
       MAX(CASE WHEN r.participant_id = CAST(? AS UNSIGNED) THEN r.kind END) AS choice
     FROM topics t
     LEFT JOIN responses r ON r.topic_id = t.id AND r.session_id = t.session_id
     WHERE t.session_id = ?
     GROUP BY t.id
     ORDER BY t.created_at, t.id`,
    [participantId, req.session.id],
  );
  const topics = rows.map(({ authorId, bingung, ingin_dibahas, paham, choice, ...topic }) => ({
    ...topic,
    poll: {
      counts: { bingung: Number(bingung), ingin_dibahas: Number(ingin_dibahas), paham: Number(paham) },
      choice,
      canVote: participantId !== null && authorId !== participantId,
    },
  }));
  res.json({ topics });
});
app.post("/api/sessions/:code/topics", authorize, async (req, res) => {
  const content = text(req.body?.content, 1000, "Topik");
  const [result] = await pool.execute(
    "INSERT INTO topics (session_id, participant_id, author_role, content) VALUES (?, ?, ?, ?)",
    [req.session.id, req.actor.participantId, req.actor.role, content],
  );
  logEvent("info", "audit.topic_create", {
    sessionCode: req.session.code,
    topicId: String(result.insertId),
    role: req.actor.role,
    participantId: req.actor.participantId
      ? String(req.actor.participantId)
      : null,
    contentLength: content.length,
    ...getRequestClient(req),
  });
  io.to(sessionRoom(req.session.id)).emit("session:changed");
  res
    .status(201)
    .json({ id: String(result.insertId), content, authorRole: req.actor.role });
});
app.post("/api/sessions/:code/topics/:topicId/vote", authorize, async (req, res) => {
  const participantId = req.actor.participantId;
  if (participantId === null) throw fail(403, "Hanya peserta anonim yang dapat memilih.");
  const { topicId } = req.params;
  const kind = req.body?.kind;
  if (!/^[1-9]\d{0,19}$/.test(topicId) || BigInt(topicId) > 18446744073709551615n)
    throw fail(400, "ID topik tidak valid.");
  if (!pollChoices.includes(kind)) throw fail(400, "Pilihan polling tidak valid.");

  const [topics] = await pool.execute(
    "SELECT participant_id FROM topics WHERE id = CAST(? AS UNSIGNED) AND session_id = ?",
    [topicId, req.session.id],
  );
  if (!topics.length) throw fail(404, "Topik tidak ditemukan pada sesi ini.");
  if (topics[0].participant_id === participantId)
    throw fail(403, "Anda tidak dapat memilih pada topik Anda sendiri.");

  await pool.execute(
    `INSERT INTO responses (session_id, participant_id, topic_id, kind)
     VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE kind = ?`,
    [req.session.id, participantId, topicId, kind, kind],
  );
  logEvent("info", "audit.vote_cast", {
    sessionCode: req.session.code,
    topicId: String(topicId),
    role: "mahasiswa",
    participantId: String(participantId),
    kind,
    ...getRequestClient(req),
  });
  io.to(sessionRoom(req.session.id)).emit("session:changed");
  res.json({ choice: kind });
});
app.use("/api", (req, res) =>
  res.status(404).json({ error: "Endpoint tidak ditemukan." }),
);
app.use(express.static(path.join(__dirname, "public"), { index: false }));
app.get(["/", "/join/:code", "/session/:code"], (req, res) =>
  res.sendFile(path.join(__dirname, "public/index.html")),
);
app.use((req, res) => res.status(404).send("Halaman tidak ditemukan."));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status =
    error.type === "entity.parse.failed" ? 400 : error.status || 500;
  if (status >= 500) {
    logEvent("error", "http.error", {
      method: req.method,
      path: req.originalUrl.split("?")[0],
      code: error.code || error.name,
      ...getRequestClient(req),
    });
  }
  res.status(status).json({
    error:
      status >= 500
        ? "Layanan belum tersedia. Silakan coba kembali."
        : status === 400 && error.type === "entity.parse.failed"
          ? "JSON tidak valid."
          : error.message,
  });
});
async function start() {
  // Idempoten: volume fondasi telah ada sebelum schema P14 ditambahkan.
  const schema = await readFile(
    path.join(__dirname, "database/schema.sql"),
    "utf8",
  );
  const connection = await pool.getConnection();
  try {
    for (const statement of schema
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean))
      await connection.query(statement);
  } finally {
    connection.release();
  }
  server.listen(Number(process.env.PORT || 3000), "0.0.0.0", () =>
    logEvent("info", "server.listening", {
      host: "0.0.0.0",
      port: Number(process.env.PORT || 3000),
    }),
  );
  for (const signal of ["SIGTERM", "SIGINT"])
    process.on(signal, () => {
      logEvent("info", "server.shutdown", { signal });
      io.close(async () => {
        await pool.end();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 10000).unref();
    });
}
start().catch((error) => {
  logEvent("error", "server.startup_failed", {
    code: error.code || error.name,
  });
  process.exit(1);
});
