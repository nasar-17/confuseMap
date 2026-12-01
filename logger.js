const { EventEmitter } = require("node:events");

const logEvents = new EventEmitter();

function normalizeIp(raw) {
  if (!raw || typeof raw !== "string") return "unknown";
  return raw.replace(/^::ffff:/i, "").trim().slice(0, 45) || "unknown";
}

function cleanUserAgent(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim().slice(0, 255);
}

function identifyDevice(userAgent) {
  const ua = userAgent.toLowerCase();
  const browser = ua.includes("edg/")
    ? "Edge"
    : ua.includes("opr/") || ua.includes("opera")
      ? "Opera"
      : ua.includes("firefox/")
        ? "Firefox"
        : ua.includes("chrome/")
          ? "Chrome"
          : ua.includes("safari/")
            ? "Safari"
            : "Browser tidak dikenal";
  const platform = /windows nt/i.test(ua)
    ? "Windows"
    : /android/i.test(ua)
      ? "Android"
      : /iphone|ipad|ipod/i.test(ua)
        ? "iOS"
        : /mac os|macintosh/i.test(ua)
          ? "macOS"
          : /linux/i.test(ua)
            ? "Linux"
            : "OS tidak dikenal";
  return `${browser} · ${platform}`;
}

function cleanForwardedFor(raw) {
  if (!raw || typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/\s+/g, "").slice(0, 120);
  return cleaned || undefined;
}

function getRequestClient(req) {
  const forwardedFor = cleanForwardedFor(req.get("x-forwarded-for"));
  const userAgent = cleanUserAgent(req.get("user-agent"));
  return {
    ip: normalizeIp(req.ip || req.socket?.remoteAddress),
    ...(forwardedFor ? { forwardedFor } : {}),
    device: identifyDevice(userAgent),
    userAgent,
  };
}

function getSocketClient(socket) {
  const forwardedFor = cleanForwardedFor(
    socket.handshake.headers["x-forwarded-for"],
  );
  const userAgent = cleanUserAgent(socket.handshake.headers["user-agent"]);
  return {
    ip: normalizeIp(socket.handshake.address),
    ...(forwardedFor ? { forwardedFor } : {}),
    device: identifyDevice(userAgent),
    userAgent,
  };
}

const logBuffer = [];
const maxLogEntries = 2000;

function logEvent(level, event, fields = {}) {
  const record = {
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  };
  logBuffer.push(record);
  if (logBuffer.length > maxLogEntries)
    logBuffer.splice(0, logBuffer.length - maxLogEntries);
  logEvents.emit("entry", record);
  const entry = JSON.stringify(record);
  if (level === "error") console.error(entry);
  else console.log(entry);
}

function onLogEvent(listener) {
  logEvents.on("entry", listener);
  return () => logEvents.off("entry", listener);
}

function getSessionLogs(sessionCode, limit = 100) {
  return logBuffer
    .filter((entry) => entry.sessionCode === sessionCode)
    .slice(-limit)
    .reverse();
}

function apiLogger(req, res, next) {
  if (
    req.method === "GET" &&
    /^\/sessions\/[^/]+\/logs\/?$/.test(req.path)
  )
    return next();
  const startNs = process.hrtime.bigint();
  const client = getRequestClient(req);
  res.on("finish", () => {
    const durationMs =
      Math.round((Number(process.hrtime.bigint() - startNs) / 1e6) * 100) / 100;
    const status = res.statusCode;
    if (req.method === "GET" && status < 400) return;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
    logEvent(level, "http.request", {
      method: req.method,
      path: req.originalUrl.split("?")[0],
      status,
      durationMs,
      ...client,
      ...(req.session ? { sessionCode: req.session.code } : {}),
      ...(req.actor
        ? {
            role: req.actor.role,
            participantId: req.actor.participantId
              ? String(req.actor.participantId)
              : null,
          }
        : {}),
    });
  });
  next();
}

module.exports = {
  apiLogger,
  getRequestClient,
  getSessionLogs,
  getSocketClient,
  logEvent,
  onLogEvent,
};
