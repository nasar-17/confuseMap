const { test } = require("node:test");
const assert = require("node:assert/strict");
const base = process.env.TEST_BASE_URL || "http://localhost:8080";
async function request(path, { method = "GET", token, body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    data: await response.json(),
    headers: response.headers,
  };
}
test("P14 HTTP: sesi, anonim, topik, isolasi token, validasi, QR, dan batas P15", async () => {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      if ((await request("/health")).status === 200) break;
    } catch {}
    if (attempt === 39) throw new Error("Aplikasi belum siap dalam 10 detik");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.equal((await request("/health")).data.database, "connected");
  for (const title of ["", "   ", 7, "a".repeat(121)])
    assert.equal(
      (await request("/api/sessions", { method: "POST", body: { title } }))
        .status,
      400,
    );
  const { data: session, status } = await request("/api/sessions", {
    method: "POST",
    body: { title: "__P14_TEST__ HTTP" },
  });
  assert.equal(status, 201);
  assert.match(session.code, /^[A-Z2-9]{6}$/);
  assert.match(session.managerToken, /^[a-f0-9]{64}$/);
  assert.ok(!session.joinUrl.includes(session.managerToken));
  assert.equal(new URL(session.joinUrl).pathname, `/join/${session.code}`);
  const path = `/api/sessions/${session.code}`;
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, { token: "a".repeat(64) })).status, 403);
  assert.equal(
    (await request(path, { token: session.managerToken })).data.role,
    "dosen",
  );
  const join = await request(path + "/join", { method: "POST", body: {} });
  assert.equal(join.status, 201);
  const participant = join.data.participantToken;
  const participantInfo = await request(path, { token: participant });
  assert.equal(participantInfo.data.role, "mahasiswa");
  assert.equal(participantInfo.data.participantCount, 1);
  assert.equal(JSON.stringify(participantInfo.data).includes("token"), false);
  const managerTopic = await request(path + "/topics", {
    method: "POST",
    token: session.managerToken,
    body: { content: "  Mengapa memakai volume?  ", authorRole: "mahasiswa" },
  });
  assert.equal(managerTopic.status, 201);
  assert.equal(managerTopic.data.authorRole, "dosen");
  assert.equal(managerTopic.data.content, "Mengapa memakai volume?");
  const payload = "<img src=x onerror=alert(1)> Apa arti persistensi?";
  const studentTopic = await request(path + "/topics", {
    method: "POST",
    token: participant,
    body: { content: payload, authorRole: "dosen", participantId: 999 },
  });
  assert.equal(studentTopic.status, 201);
  assert.equal(studentTopic.data.authorRole, "mahasiswa");
  for (const content of ["", "   ", {}, "a".repeat(1001)])
    assert.equal(
      (
        await request(path + "/topics", {
          method: "POST",
          token: participant,
          body: { content },
        })
      ).status,
      400,
    );
  const topics = await request(path + "/topics", { token: participant });
  assert.equal(topics.data.topics.length, 2);
  assert.equal(topics.data.topics[1].content, payload);
  assert.deepEqual(
    topics.data.topics.map((t) => t.authorRole),
    ["dosen", "mahasiswa"],
  );
  const { data: other } = await request("/api/sessions", {
    method: "POST",
    body: { title: "__P14_TEST__ Other" },
  });
  assert.equal(
    (
      await request(`/api/sessions/${other.code}/topics`, {
        token: participant,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(`/api/sessions/${other.code}`, {
        token: session.managerToken,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(`/api/sessions/${other.code}/topics`, {
        token: other.managerToken,
      })
    ).data.topics.length,
    0,
  );
  const qr = await fetch(base + path + "/qr", {
    headers: { Authorization: `Bearer ${session.managerToken}` },
  });
  assert.equal(qr.status, 200);
  assert.match(qr.headers.get("content-type"), /image\/png/);
  assert.equal(
    Buffer.from(await qr.arrayBuffer())
      .subarray(0, 8)
      .toString("hex"),
    "89504e470d0a1a0a",
  );
  assert.equal(
    (await request(path + "/qr", { token: participant })).status,
    403,
  );
  for (const route of ["/responses", "/status", "/priority"])
    assert.equal(
      (
        await request(path + route, {
          method: "POST",
          token: session.managerToken,
          body: {},
        })
      ).status,
      404,
    );
  const socket = await fetch(base + "/socket.io/?EIO=4&transport=polling");
  assert.equal(socket.status, 404);
  const malformed = await fetch(base + "/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  const large = await fetch(base + "/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "a".repeat(9000) }),
  });
  assert.equal(large.status, 413);
  for (const route of [
    "/",
    `/join/${session.code}`,
    `/session/${session.code}`,
    "/style.css",
    "/app.js",
  ])
    assert.equal((await fetch(base + route)).status, 200);
  assert.match(
    topics.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal(topics.headers.get("cache-control"), "no-store");
  console.log(
    "HTTP P14 passed; test sessions use prefix __P14_TEST__ for cleanup.",
  );
});
