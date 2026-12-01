function normalizeIp(raw) {
  if (!raw || typeof raw !== "string") return "unknown";
  return raw.replace(/^::ffff:/i, "").trim().slice(0, 45) || "unknown";
}

function cleanUserAgent(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim().slice(0, 255);
}

function cleanForwardedFor(raw) {
  if (!raw || typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/\s+/g, "").slice(0, 120);
  return cleaned || undefined;
}

function getRequestClient(req) {
  const forwardedFor = cleanForwardedFor(req.get("x-forwarded-for"));
  return {
    ip: normalizeIp(req.ip || req.socket?.remoteAddress),
    ...(forwardedFor ? { forwardedFor } : {}),
    userAgent: cleanUserAgent(req.get("user-agent")),
  };
}

function getSocketClient(socket) {
  const forwardedFor = cleanForwardedFor(
    socket.handshake.headers["x-forwarded-for"],
  );
  return {
    ip: normalizeIp(socket.handshake.address),
    ...(forwardedFor ? { forwardedFor } : {}),
    userAgent: cleanUserAgent(socket.handshake.headers["user-agent"]),
  };
}

function logEvent(level, event, fields = {}) {
  const entry = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  });
  if (level === "error") console.error(entry);
  else console.log(entry);
}

function apiLogger(req, res, next) {
  const startNs = process.hrtime.bigint();
  const client = getRequestClient(req);
  res.on("finish", () => {
    const durationMs =
      Math.round((Number(process.hrtime.bigint() - startNs) / 1e6) * 100) / 100;
    const status = res.statusCode;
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
  getSocketClient,
  logEvent,
};
