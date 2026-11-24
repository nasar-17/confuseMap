const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const base = process.env.TEST_BASE_URL || "http://localhost:8080";
async function api(path, token, body) {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.ok(res.ok, `HTTP ${res.status}`);
  return res.json();
}
function compose(args) {
  const result = spawnSync(
    process.env.TEST_COMPOSE_BIN || "docker",
    [...(process.env.TEST_COMPOSE_BIN ? [] : ["compose"]), ...args],
    {
      stdio: "inherit",
    },
  );
  assert.equal(result.status, 0, "Docker Compose gagal");
}
(async () => {
  const session = await api("/api/sessions", null, {
    title: "__P14_TEST__ Persistence",
  });
  const path = `/api/sessions/${session.code}`;
  const participant = await api(path + "/join", null, {});
  const topic = await api(path + "/topics", participant.participantToken, {
    content: "Tetap ada setelah down dan up tanpa -v",
  });
  compose(["down"]);
  compose(["up", "-d"]);
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(base + "/health")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.ok(ready, "Aplikasi belum siap setelah restart");
  assert.equal((await api(path, session.managerToken)).role, "dosen");
  assert.equal(
    (await api(path, participant.participantToken)).role,
    "mahasiswa",
  );
  const result = await api(path + "/topics", session.managerToken);
  assert.equal(result.topics[0].id, topic.id);
  assert.equal(result.topics[0].content, topic.content);
  console.log(
    "Persistensi lulus: sesi, kedua token, peserta, dan topik bertahan setelah compose down/up tanpa -v.",
  );
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
