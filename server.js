const express = require("express");
const mysql = require("mysql2/promise");
const QRCode = require("qrcode");
const { Server } = require("socket.io");
const {
  randomBytes,
  randomInt,
  createHash,
  createHmac,
  timingSafeEqual,
} = require("node:crypto");
const { readFile, writeFile, unlink, mkdir } = require("node:fs/promises");
const { createServer } = require("node:http");
const path = require("node:path");
const multer = require("multer");
const { imageSize } = require("image-size");
const {
  apiLogger,
  getRequestClient,
  getSessionLogs,
  getSocketClient,
  logEvent,
  onLogEvent,
} = require("./logger");
const app = express();
const server = createServer(app);
const io = new Server(server, { transports: ["websocket"], maxHttpBufferSize: 8192 });
const pollChoices = ["bingung", "paham"];
const sessionRoom = (id) => `session:${id}`;
const sessionLogsRoom = (code) => `session-logs:${code}`;
onLogEvent((entry) => {
  if (entry.sessionCode)
    io.to(sessionLogsRoom(entry.sessionCode)).emit(
      "logs:entry",
      presentLogEntry(entry, entry.sessionCode),
    );
});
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
const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");
const maxImageBytes = 5 * 1024 * 1024;
const imageUrlTtl = 12 * 60 * 60 * 1000;
const imageUrlBucket = 60 * 60 * 1000;
const imageKey = randomBytes(32);
const imageTypes = [
  {
    mime: "image/jpeg",
    ext: "jpg",
    valid: (buffer) =>
      buffer.length > 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff,
  },
  {
    mime: "image/png",
    ext: "png",
    valid: (buffer) =>
      buffer.length > 33 &&
      buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
      buffer.toString("ascii", 12, 16) === "IHDR",
  },
  {
    mime: "image/webp",
    ext: "webp",
    valid: (buffer) =>
      buffer.length > 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP",
  },
];
function detectImage(buffer) {
  const type = imageTypes.find((candidate) => candidate.valid(buffer));
  if (!type) throw fail(400, "Format gambar harus JPG, PNG, atau WebP.");
  let dimensions;
  try {
    dimensions = imageSize(buffer);
  } catch {
    throw fail(400, "Isi gambar tidak valid.");
  }
  if (dimensions.type !== type.ext)
    throw fail(400, "Format gambar harus JPG, PNG, atau WebP.");
  if (
    !dimensions.width ||
    !dimensions.height ||
    dimensions.width > 10000 ||
    dimensions.height > 10000
  )
    throw fail(400, "Dimensi gambar maksimal 10000 × 10000 piksel.");
  return type;
}
const imageSign = (sessionCode, imageId, expires) =>
  createHmac("sha256", imageKey)
    .update(`${sessionCode}:${imageId}:${expires}`)
    .digest("hex");
function imageUrl(sessionCode, imageId) {
  const expires =
    Math.ceil((Date.now() + imageUrlTtl) / imageUrlBucket) * imageUrlBucket;
  const signature = imageSign(sessionCode, imageId, expires);
  return `/api/sessions/${sessionCode}/attachments/${imageId}?exp=${expires}&sig=${signature}`;
}
function presentLogEntry(entry, sessionCode) {
  if (!entry.attachment) return entry;
  return {
    ...entry,
    attachment: {
      ...entry.attachment,
      url: imageUrl(sessionCode, entry.attachment.id),
    },
  };
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxImageBytes, files: 1, fields: 10, fieldSize: 8192 },
}).single("image");
function parseTopicBody(req, res, next) {
  if ((req.get("content-type") || "").startsWith("multipart/form-data"))
    return upload(req, res, next);
  next();
}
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
app.use("/api", apiLogger);
app.use(express.json({ limit: "8kb" }));
// shortcut: limiter satu proses; gunakan penyimpanan bersama jika web direplikasi.
const attempts = new Map();
const cleanup = setInterval(() => {
  for (const [key, entry] of attempts)
    if (entry.until < Date.now()) attempts.delete(key);
}, 60000);
cleanup.unref();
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
  if (socket.data.role === "dosen")
    socket.join(sessionLogsRoom(socket.data.sessionCode));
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
app.get("/api/sessions/:code/logs", authorize, (req, res) => {
  if (req.actor.role !== "dosen")
    throw fail(403, "Hanya dosen yang dapat melihat log sesi.");
  res.json({
    logs: getSessionLogs(req.session.code).map((entry) =>
      presentLogEntry(entry, req.session.code),
    ),
  });
});
app.get("/api/sessions/:code/topics", authorize, async (req, res) => {
  const participantId = req.actor.participantId;
  const [rows] = await pool.execute(
    `SELECT t.id, t.content, t.author_role AS authorRole, t.created_at AS createdAt,
       COUNT(CASE WHEN r.kind = 'bingung' THEN 1 END) AS bingung,
       COUNT(CASE WHEN r.kind = 'paham' THEN 1 END) AS paham,
       MAX(CASE WHEN r.participant_id = CAST(? AS UNSIGNED) AND r.kind IN ('bingung', 'paham') THEN r.kind END) AS choice,
       a.id AS imageId, a.mime_type AS imageMime, a.size AS imageSize,
       a.original_name AS imageName
     FROM topics t
     LEFT JOIN responses r ON r.topic_id = t.id AND r.session_id = t.session_id
     LEFT JOIN attachments a ON a.topic_id = t.id AND a.session_id = t.session_id
     WHERE t.session_id = ?
     GROUP BY t.id, a.id
     ORDER BY t.created_at, t.id`,
    [participantId, req.session.id],
  );
  const topics = rows.map(
    ({ bingung, paham, choice, imageId, imageMime, imageSize, imageName, ...topic }) => ({
      ...topic,
      image: imageId
        ? {
            id: String(imageId),
            url: imageUrl(req.session.code, String(imageId)),
            mime: imageMime,
            size: Number(imageSize),
            name: imageName,
          }
        : null,
      poll: {
        counts: { bingung: Number(bingung), paham: Number(paham) },
        choice,
        canVote: participantId !== null,
      },
    }),
  );
  res.json({ topics });
});
app.get("/api/sessions/:code/attachments/:imageId", async (req, res) => {
  const sessionCode = code(req.params.code);
  const { imageId } = req.params;
  if (!/^[1-9]\d{0,19}$/.test(imageId))
    throw fail(404, "Gambar tidak ditemukan.");
  const expires = Number(req.query.exp);
  const signature = String(req.query.sig || "");
  if (
    !Number.isSafeInteger(expires) ||
    expires < Date.now() ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    throw fail(403, "Tautan gambar tidak valid atau sudah kedaluwarsa.");
  const expected = imageSign(sessionCode, imageId, expires);
  if (
    !timingSafeEqual(
      Buffer.from(signature, "hex"),
      Buffer.from(expected, "hex"),
    )
  )
    throw fail(403, "Tautan gambar tidak valid atau sudah kedaluwarsa.");
  const [rows] = await pool.execute(
    `SELECT a.stored_name, a.mime_type FROM attachments a
     JOIN sessions s ON s.id = a.session_id
     WHERE a.id = CAST(? AS UNSIGNED) AND s.code = ?`,
    [imageId, sessionCode],
  );
  if (!rows.length) throw fail(404, "Gambar tidak ditemukan.");
  const { stored_name: storedName, mime_type: mimeType } = rows[0];
  if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(storedName))
    throw fail(404, "Gambar tidak ditemukan.");
  res.set({
    "Cache-Control": "private, max-age=3600",
    "Content-Disposition": `inline; filename="${storedName}"`,
  });
  res.type(mimeType);
  res.sendFile(path.join(uploadDir, storedName), (error) => {
    if (error && !res.headersSent)
      res.status(404).json({ error: "Gambar tidak ditemukan." });
  });
});
app.post("/api/sessions/:code/topics", authorize, parseTopicBody, async (req, res) => {
  const content = text(req.body?.content, 1000, "Topik");
  let image = null;
  let storedPath = null;
  if (req.file) {
    const type = detectImage(req.file.buffer);
    const storedName = `${randomBytes(16).toString("hex")}.${type.ext}`;
    const originalName =
      path
        .basename(req.file.originalname || "")
        .replace(/[^\w.\- ]+/g, "_")
        .slice(0, 120) || `gambar.${type.ext}`;
    storedPath = path.join(uploadDir, storedName);
    await writeFile(storedPath, req.file.buffer, { flag: "wx" });
    image = {
      storedName,
      originalName,
      mime: type.mime,
      size: req.file.size,
    };
  }
  let committed = false;
  let topicId;
  let savedImage = null;
  try {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(
        "INSERT INTO topics (session_id, participant_id, author_role, content) VALUES (?, ?, ?, ?)",
        [req.session.id, req.actor.participantId, req.actor.role, content],
      );
      topicId = result.insertId;
      if (image) {
        const [saved] = await connection.execute(
          `INSERT INTO attachments
             (session_id, topic_id, original_name, stored_name, mime_type, size)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            req.session.id,
            topicId,
            image.originalName,
            image.storedName,
            image.mime,
            image.size,
          ],
        );
        savedImage = {
          id: String(saved.insertId),
          url: imageUrl(req.session.code, String(saved.insertId)),
          mime: image.mime,
          size: image.size,
          name: image.originalName,
        };
      }
      await connection.commit();
      committed = true;
    } catch (error) {
      if (!committed) await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
    logEvent("info", "audit.topic_create", {
      sessionCode: req.session.code,
      topicId: String(topicId),
      role: req.actor.role,
      participantId: req.actor.participantId === null
        ? null
        : String(req.actor.participantId),
      content,
      contentLength: content.length,
      ...(savedImage
        ? {
            attachment: {
              id: savedImage.id,
              name: savedImage.name,
              mime: savedImage.mime,
              size: savedImage.size,
            },
          }
        : {}),
      ...getRequestClient(req),
    });
    io.to(sessionRoom(req.session.id)).emit("session:changed");
    res.status(201).json({
      id: String(topicId),
      content,
      authorRole: req.actor.role,
      image: savedImage,
    });
  } catch (error) {
    if (storedPath && !committed) await unlink(storedPath).catch(() => {});
    throw error;
  }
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
    "SELECT id FROM topics WHERE id = CAST(? AS UNSIGNED) AND session_id = ?",
    [topicId, req.session.id],
  );
  if (!topics.length) throw fail(404, "Topik tidak ditemukan pada sesi ini.");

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
  let status = error.type === "entity.parse.failed" ? 400 : error.status || 500;
  let message;
  if (error instanceof multer.MulterError) {
    status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    message =
      error.code === "LIMIT_FILE_SIZE"
        ? "Ukuran gambar maksimal 5 MB."
        : error.code === "LIMIT_UNEXPECTED_FILE"
          ? "Hanya satu gambar per topik."
          : "Unggahan gambar tidak valid.";
  } else if (status >= 500) {
    logEvent("error", "http.error", {
      method: req.method,
      path: req.originalUrl.split("?")[0],
      code: error.code || error.name,
      ...getRequestClient(req),
    });
    message = "Layanan belum tersedia. Silakan coba kembali.";
  } else if (status === 400 && error.type === "entity.parse.failed") {
    message = "JSON tidak valid.";
  } else {
    message = error.message;
  }
  res.status(status).json({ error: message });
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
    // Migrasi sempit -> lebar untuk volume yang dibuat sebelum WebP didukung.
    const [[storedColumn]] = await connection.query(
      `SELECT CHARACTER_MAXIMUM_LENGTH AS length FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attachments'
         AND COLUMN_NAME = 'stored_name'`,
    );
    if (storedColumn && Number(storedColumn.length) < 64)
      await connection.query(
        "ALTER TABLE attachments MODIFY stored_name CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL",
      );
  } finally {
    connection.release();
  }
  await mkdir(uploadDir, { recursive: true });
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
