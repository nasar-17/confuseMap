const $ = (id) => document.getElementById(id);
let activeCode, token, managerToken, sessionInfo, qrObjectUrl, noticeTimer;
let previewUrl;
let sessionLogs = [];
const maxImageBytes = 5 * 1024 * 1024;
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const voteLabels = {
  bingung: "Bingung",
  paham: "Paham",
};
const pendingVotes = new Set();
let refreshPromise, refreshPending;
function notify(message, error = false) {
  clearTimeout(noticeTimer);
  $("feedback").textContent = message;
  $("feedback").classList.toggle("error", error);
  $("feedback").hidden = false;
  noticeTimer = setTimeout(
    () => {
      $("feedback").hidden = true;
    },
    error ? 12000 : 5000,
  );
}
function storage(type, action, key, value) {
  try {
    return window[type][action](key, value);
  } catch {
    if (action === "setItem")
      notify(
        "Penyimpanan browser tidak tersedia. Simpan tautan akses sebelum menutup halaman.",
        true,
      );
    return null;
  }
}
async function api(url, options = {}) {
  const isForm = options.body instanceof FormData;
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(isForm ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(body.error || "Permintaan gagal."), {
      status: response.status,
    });
  return body;
}
async function submit(form, work) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
}
$("create-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit(event.currentTarget, async () => {
    const data = await api("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ title: $("title").value }),
    });
    location.assign(`/session/${data.code}#manager=${data.managerToken}`);
  });
});
$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit(event.currentTarget, async () => {
    const sessionCode = $("code").value.trim().toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(sessionCode))
      throw new Error("Masukkan kode sesi enam karakter.");
    const saved = storage(
      "localStorage",
      "getItem",
      `confusemap:participant:${sessionCode}`,
    );
    if (saved) {
      try {
        await api(`/api/sessions/${sessionCode}`, {
          headers: { Authorization: `Bearer ${saved}` },
        });
        location.assign(`/session/${sessionCode}`);
        return;
      } catch (error) {
        if (![401, 403].includes(error.status)) throw error;
      }
    }
    const data = await api(`/api/sessions/${sessionCode}/join`, {
      method: "POST",
      body: "{}",
    });
    storage(
      "localStorage",
      "setItem",
      `confusemap:participant:${sessionCode}`,
      data.participantToken,
    );
    location.assign(
      `/session/${sessionCode}#participant=${data.participantToken}`,
    );
  });
});
$("code").addEventListener("input", () => {
  $("code").value = $("code").value.toUpperCase();
});
$("topic").addEventListener("input", () => {
  $("char-count").textContent = `${$("topic").value.length} / 1000`;
});
function clearPreview(keepInput = false) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  if (!keepInput) $("topic-image").value = "";
  $("image-preview").hidden = true;
  $("image-preview-img").removeAttribute("src");
  $("image-name").textContent = "";
  $("remove-image").hidden = true;
}
$("topic-image").addEventListener("change", () => {
  const file = $("topic-image").files[0];
  if (!file) return clearPreview();
  if (!imageTypes.has(file.type)) {
    clearPreview();
    notify("Format gambar harus JPG, PNG, atau WebP.", true);
    return;
  }
  if (!file.size) {
    clearPreview();
    notify("Gambar kosong. Pilih berkas lain.", true);
    return;
  }
  if (file.size > maxImageBytes) {
    clearPreview();
    notify("Ukuran gambar maksimal 5 MB.", true);
    return;
  }
  clearPreview(true);
  previewUrl = URL.createObjectURL(file);
  $("image-preview-img").src = previewUrl;
  $("image-preview").hidden = false;
  $("image-name").textContent =
    `${file.name} · ${(file.size / 1024 / 1024).toFixed(2)} MB`;
  $("remove-image").hidden = false;
});
$("remove-image").addEventListener("click", clearPreview);
function openImage(url, alt) {
  const dialog = $("image-viewer");
  if (typeof dialog.showModal !== "function") {
    window.open(url, "_blank", "noopener");
    return;
  }
  $("image-viewer-img").src = url;
  $("image-viewer-img").alt = alt;
  dialog.showModal();
}
$("image-viewer-close").addEventListener("click", () =>
  $("image-viewer").close(),
);
$("image-viewer").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
$("image-viewer").addEventListener("close", () =>
  $("image-viewer-img").removeAttribute("src"),
);
function renderTopics(topics) {
  const list = $("topic-list");
  const focus = document.activeElement?.dataset;
  const cards = document.createDocumentFragment();
  let nextFocus;
  $("empty").hidden = topics.length > 0;
  topics.forEach((topic, index) => {
    const card = document.createElement("article");
    card.className = "topic-card";
    const body = document.createElement("p");
    body.className = "topic-content";
    body.textContent = topic.content;
    const meta = document.createElement("p");
    meta.className = "topic-meta";
    const role = document.createElement("strong");
    role.textContent =
      topic.authorRole === "dosen" ? "DOSEN" : "MAHASISWA · ANONIM";
    const date = new Date(topic.createdAt);
    meta.append(
      role,
      document.createTextNode(
        date.toLocaleString("id-ID", {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }),
      ),
    );
    card.append(body, meta);
    if (topic.image) {
      const figure = document.createElement("figure");
      figure.className = "topic-image";
      const zoom = document.createElement("button");
      zoom.type = "button";
      zoom.className = "topic-image-button";
      zoom.setAttribute("aria-label", "Perbesar gambar");
      const image = document.createElement("img");
      image.src = topic.image.url;
      image.alt = topic.image.name
        ? `Gambar: ${topic.image.name}`
        : "Gambar topik";
      image.loading = "lazy";
      image.decoding = "async";
      zoom.append(image);
      zoom.addEventListener("click", () =>
        openImage(topic.image.url, image.alt),
      );
      figure.append(zoom);
      card.append(figure);
    }
    if (topic.poll) {
      const poll = document.createElement("div");
      poll.className = "topic-poll";
      poll.setAttribute("role", "group");
      poll.setAttribute("aria-label", `Polling topik ${index + 1}`);
      for (const [kind, label] of Object.entries(voteLabels)) {
        const option = document.createElement(topic.poll.canVote ? "button" : "span");
        option.className = "poll-option";
        option.textContent = `${label} · ${topic.poll.counts[kind]}`;
        if (topic.poll.canVote) {
          option.type = "button";
          option.dataset.voteTopic = topic.id;
          option.dataset.voteKind = kind;
          option.setAttribute("aria-pressed", String(topic.poll.choice === kind));
          option.addEventListener("click", () => vote(topic.id, kind));
          if (focus?.voteTopic === topic.id && focus.voteKind === kind)
            nextFocus = option;
        }
        poll.append(option);
      }
      card.append(poll);
    }
    cards.append(card);
  });
  list.replaceChildren(cards);
  nextFocus?.focus({ preventScroll: true });
}
async function vote(topicId, kind) {
  if (pendingVotes.has(topicId)) return;
  pendingVotes.add(topicId);
  try {
    await api(`/api/sessions/${activeCode}/topics/${topicId}/vote`, {
      method: "POST",
      body: JSON.stringify({ kind }),
    });
    await refresh();
  } catch (error) {
    notify(error.message, true);
  } finally {
    pendingVotes.delete(topicId);
  }
}
async function loadSession() {
  const [info, data] = await Promise.all([
    api(`/api/sessions/${activeCode}`),
    api(`/api/sessions/${activeCode}/topics`),
  ]);
  sessionInfo = info;
  $("participant-count").textContent =
    `${info.participantCount} peserta anonim bergabung`;
  renderTopics(data.topics);
}
function refresh() {
  refreshPending = true;
  refreshPromise ??= (async () => {
    try {
      while (refreshPending) {
        refreshPending = false;
        await loadSession();
      }
    } finally {
      refreshPromise = undefined;
    }
  })();
  return refreshPromise;
}
function connectRealtime() {
  const status = $("realtime-status");
  if (!window.io) {
    status.textContent = "Pembaruan langsung tidak tersedia.";
    return;
  }
  const socket = window.io({
    auth: { code: activeCode, token },
    transports: ["websocket"],
  });
  const sync = async () => {
    try {
      await refresh();
      if (sessionInfo?.role === "dosen") await loadLogs();
      if (socket.connected && status.textContent) status.textContent = "";
    } catch {
      status.textContent = "Sinkronisasi tertunda.";
    }
  };
  socket.on("connect", sync);
  socket.on("session:changed", sync);
  socket.on("logs:entry", receiveLog);
  socket.on("disconnect", () => {
    status.textContent = socket.active
      ? "Menghubungkan kembali…"
      : "Pembaruan langsung terputus.";
  });
  socket.on("connect_error", () => {
    status.textContent = socket.active
      ? "Belum terhubung. Mencoba kembali…"
      : "Pembaruan langsung tidak tersedia.";
  });
}
function renderLogs(logs) {
  const list = $("log-list");
  const fragment = document.createDocumentFragment();
  for (const log of logs) {
    const item = document.createElement("li");
    item.className = `log-entry log-${log.level}`;
    const header = document.createElement("div");
    header.className = "log-entry-heading";
    const event = document.createElement("strong");
    event.textContent = log.event;
    const level = document.createElement("span");
    level.className = "log-level";
    level.textContent = log.level.toUpperCase();
    const time = document.createElement("time");
    time.dateTime = log.ts;
    time.textContent = new Date(log.ts).toLocaleString("id-ID");
    header.append(event, level);
    const content = log.content ? document.createElement("p") : null;
    if (content) {
      content.className = "log-content";
      content.textContent = log.content;
    }
    const details = document.createElement("pre");
    const fields = { ...log };
    delete fields.ts;
    delete fields.level;
    delete fields.event;
    delete fields.content;
    delete fields.attachment;
    details.textContent = JSON.stringify(fields, null, 2);
    item.append(header, time);
    if (content) item.append(content);
    if (log.attachment) {
      const attachment = document.createElement("div");
      attachment.className = "log-attachment";
      const file = document.createElement("p");
      file.textContent = `${log.attachment.name} · ${log.attachment.mime} · ${(log.attachment.size / 1024).toFixed(1)} KB`;
      attachment.append(file);
      if (log.attachment.url) {
        const image = document.createElement("img");
        image.src = log.attachment.url;
        image.alt = `Lampiran ${log.attachment.name}`;
        image.loading = "lazy";
        image.decoding = "async";
        attachment.append(image);
      }
      item.append(attachment);
    }
    item.append(details);
    fragment.append(item);
  }
  list.replaceChildren(fragment);
  updateLogsStatus();
}
function updateLogsStatus() {
  $("logs-status").textContent = sessionLogs.length
    ? `${sessionLogs.length} entri terbaru untuk sesi ini.`
    : "Belum ada log untuk sesi ini.";
}
async function loadLogs() {
  try {
    const data = await api(`/api/sessions/${activeCode}/logs`);
    const uniqueLogs = new Map(
      [...sessionLogs, ...data.logs].map((entry) => [logKey(entry), entry]),
    );
    sessionLogs = [...uniqueLogs.values()]
      .sort((a, b) => b.ts.localeCompare(a.ts))
      .slice(0, 100);
    renderLogs(sessionLogs);
  } catch (error) {
    $("logs-status").textContent = error.message;
  }
}
function logKey(entry) {
  if (!entry.attachment) return JSON.stringify(entry);
  const { url, ...attachment } = entry.attachment;
  return JSON.stringify({ ...entry, attachment });
}
function receiveLog(entry) {
  if (entry.sessionCode !== activeCode) return;
  sessionLogs = [entry, ...sessionLogs].slice(0, 100);
  if ($("session-logs-modal").open) renderLogs(sessionLogs);
}
$("topic-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit(event.currentTarget, async () => {
    const data = new FormData();
    data.append("content", $("topic").value);
    const image = $("topic-image").files[0];
    if (image) data.append("image", image);
    await api(`/api/sessions/${activeCode}/topics`, {
      method: "POST",
      body: data,
    });
    $("topic").value = "";
    $("char-count").textContent = "0 / 1000";
    clearPreview();
    notify("Topik tersimpan.");
    await refresh();
  });
});
async function copy(value, success) {
  try {
    await navigator.clipboard.writeText(value);
    notify(success);
  } catch {
    window.prompt("Salin tautan berikut:", value);
  }
}
$("copy-join").addEventListener("click", () =>
  copy(sessionInfo.joinUrl, "Tautan peserta disalin."),
);
$("copy-manager").addEventListener("click", () =>
  copy(
    `${location.origin}/session/${activeCode}#manager=${managerToken}`,
    "Tautan rahasia disalin. Simpan untuk Anda sendiri.",
  ),
);
$("open-session-logs").addEventListener("click", () => {
  $("session-logs-modal").showModal();
  loadLogs();
});
$("close-session-logs").addEventListener("click", () =>
  $("session-logs-modal").close(),
);
$("session-logs-modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
function initHomePhotos() {
  const home = $("home");
  const slides = document.querySelectorAll(".home-photo-slide");
  let activeSlide = 0;

  setInterval(() => {
    if (document.hidden || home.hidden) return;
    slides[activeSlide].setAttribute("aria-hidden", "true");
    activeSlide = (activeSlide + 1) % slides.length;
    slides[activeSlide].removeAttribute("aria-hidden");
  }, 5000);
}

async function init() {
  const route = /^\/(join|session)\/([A-Za-z2-9]{6})$/.exec(location.pathname);
  if (!route) return;
  activeCode = route[2].toUpperCase();
  if (route[1] === "join") {
    const form = $("join-form");
    $("code").value = activeCode;
    form.scrollIntoView({ block: "center" });
    $("code").focus({ preventScroll: true });
    if (new URLSearchParams(location.search).get("via") === "qr") {
      history.replaceState(null, "", location.pathname);
      form.requestSubmit();
    }
    return;
  }
  const fragment = new URLSearchParams(location.hash.slice(1));
  const incomingManager = fragment.get("manager");
  const incomingParticipant = fragment.get("participant");
  if (incomingManager && /^[a-f0-9]{64}$/.test(incomingManager))
    storage(
      "sessionStorage",
      "setItem",
      `confusemap:manager:${activeCode}`,
      incomingManager,
    );
  if (incomingParticipant && /^[a-f0-9]{64}$/.test(incomingParticipant))
    storage(
      "localStorage",
      "setItem",
      `confusemap:participant:${activeCode}`,
      incomingParticipant,
    );
  // Fragment tidak dikirim ke server dan segera dihapus dari address bar.
  history.replaceState(null, "", location.pathname);
  managerToken =
    incomingManager ||
    storage("sessionStorage", "getItem", `confusemap:manager:${activeCode}`);
  token =
    managerToken ||
    incomingParticipant ||
    storage("localStorage", "getItem", `confusemap:participant:${activeCode}`);
  if (!token) {
    location.replace(`/join/${activeCode}`);
    return;
  }
  try {
    await refresh();
    $("home").hidden = true;
    $("room").hidden = false;
    $("session-title").textContent = sessionInfo.title;
    document.title = `${sessionInfo.title} — TanyaJawab`;
    const isManager = sessionInfo.role === "dosen";
    $("role-label").textContent = isManager
      ? "RUANG DOSEN / PENGELOLA SESI"
      : "RUANG MAHASISWA / ANONIM";
    $("manager-tools").hidden = !isManager;
    $("session-code-panel").hidden = !isManager;
    connectRealtime();
    if (isManager) {
      $("session-code").textContent = activeCode;
      const response = await fetch(`/api/sessions/${activeCode}/qr`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok)
        throw new Error("QR belum dapat dimuat. Silakan muat ulang halaman.");
      if (qrObjectUrl) URL.revokeObjectURL(qrObjectUrl);
      qrObjectUrl = URL.createObjectURL(await response.blob());
      $("qr").src = qrObjectUrl;
    }
  } catch (error) {
    if ([401, 403].includes(error.status) && managerToken) {
      storage(
        "sessionStorage",
        "removeItem",
        `confusemap:manager:${activeCode}`,
      );
      managerToken = null;
      token = null;
    }
    $("code").value = activeCode;
    notify(error.message, true);
  }
}
initHomePhotos();
init();
