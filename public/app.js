const $ = (id) => document.getElementById(id);
let activeCode, token, managerToken, sessionInfo, qrObjectUrl, noticeTimer;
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
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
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
function renderTopics(topics) {
  $("topic-list").replaceChildren();
  $("topic-count").textContent = String(topics.length).padStart(2, "0");
  $("empty").hidden = topics.length > 0;
  topics.forEach((topic, index) => {
    const card = document.createElement("article");
    card.className = "topic-card";
    const number = document.createElement("span");
    number.className = "topic-number";
    number.textContent = String(index + 1).padStart(2, "0");
    const content = document.createElement("div");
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
    content.append(body, meta);
    card.append(number, content);
    $("topic-list").append(card);
  });
}
async function refresh() {
  const [info, data] = await Promise.all([
    api(`/api/sessions/${activeCode}`),
    api(`/api/sessions/${activeCode}/topics`),
  ]);
  sessionInfo = info;
  $("participant-count").textContent =
    `${info.participantCount} peserta anonim bergabung`;
  renderTopics(data.topics);
}
$("topic-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit(event.currentTarget, async () => {
    await api(`/api/sessions/${activeCode}/topics`, {
      method: "POST",
      body: JSON.stringify({ content: $("topic").value }),
    });
    $("topic").value = "";
    $("char-count").textContent = "0 / 1000";
    notify("Topik tersimpan.");
    await refresh();
  });
});
$("refresh").addEventListener("click", async () => {
  $("refresh").disabled = true;
  try {
    await refresh();
    notify("Catatan kelas sudah diperbarui.");
  } catch (error) {
    notify(error.message, true);
  } finally {
    $("refresh").disabled = false;
  }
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
async function init() {
  const route = /^\/(join|session)\/([A-Za-z2-9]{6})$/.exec(location.pathname);
  if (!route) return;
  activeCode = route[2].toUpperCase();
  if (route[1] === "join") {
    $("code").value = activeCode;
    $("join-form").scrollIntoView({ block: "center" });
    $("code").focus({ preventScroll: true });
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
    $("session-code").textContent = activeCode;
    document.title = `${sessionInfo.title} — ConfuseMap`;
    const isManager = sessionInfo.role === "dosen";
    $("role-label").textContent = isManager
      ? "RUANG DOSEN / PENGELOLA SESI"
      : "RUANG MAHASISWA / ANONIM";
    $("manager-tools").hidden = !isManager;
    $("anonymous-note").hidden = isManager;
    if (isManager) {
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
init();
