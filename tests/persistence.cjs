const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const base = process.env.TEST_BASE_URL || "http://localhost:8080";
const pngPixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
  "base64",
);
async function uploadTopic(path, token, content) {
  const form = new FormData();
  form.append("content", content);
  form.append("image", new Blob([pngPixel], { type: "image/png" }), "persist.png");
  const res = await fetch(base + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  assert.ok(res.ok, `HTTP ${res.status}`);
  return res.json();
}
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
  const topic = await uploadTopic(
    path + "/topics",
    participant.participantToken,
    "Tetap ada setelah down dan up tanpa -v",
  );
  assert.ok(topic.image);
  await api(path + "/topics/" + topic.id + "/vote", participant.participantToken, {
    kind: "bingung",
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
  const saved = result.topics.find((item) => item.id === topic.id);
  assert.equal(saved.content, topic.content);
  assert.equal(saved.poll.counts.bingung, 1);
  assert.ok(saved.image && saved.image.url);
  const image = await fetch(base + saved.image.url);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), pngPixel);
  console.log(
    "Persistensi lulus: sesi, token, topik, suara, dan isi gambar bertahan setelah compose down/up tanpa -v.",
  );
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
