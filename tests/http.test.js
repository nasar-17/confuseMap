const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const nodePath = require("node:path");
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
async function upload(path, token, { content, image, filename, type, extra } = {}) {
  const form = new FormData();
  form.append("content", content);
  if (image)
    form.append("image", new Blob([image], { type: type || "image/png" }), filename || "gambar.png");
  for (const item of extra || [])
    form.append("image", new Blob([item.image], { type: item.type }), item.filename);
  const response = await fetch(base + path, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  return {
    status: response.status,
    data: await response.json(),
    headers: response.headers,
  };
}
const pngPixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
  "base64",
);
test("HTTP: sesi, anonim, topik, polling, isolasi token, dan QR", async () => {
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
  const secondJoin = await request(path + "/join", { method: "POST", body: {} });
  assert.equal(secondJoin.status, 201);
  const secondParticipant = secondJoin.data.participantToken;
  const vote = (topicId, token, kind, sessionPath = path) =>
    request(`${sessionPath}/topics/${topicId}/vote`, {
      method: "POST",
      token,
      body: { kind },
    });
  const managerTopicId = managerTopic.data.id;
  const studentTopicId = studentTopic.data.id;
  assert.equal((await vote(managerTopicId, undefined, "paham")).status, 401);
  assert.equal((await vote(managerTopicId, session.managerToken, "paham")).status, 403);
  assert.equal((await vote(studentTopicId, participant, "bingung")).status, 200);
  assert.equal((await vote(managerTopicId, participant, "lainnya")).status, 400);
  assert.equal((await vote("18446744073709551616", participant, "paham")).status, 400);
  assert.equal((await vote(managerTopicId, other.managerToken, "paham")).status, 403);
  const otherJoin = await request(`/api/sessions/${other.code}/join`, { method: "POST", body: {} });
  assert.equal((await vote(managerTopicId, otherJoin.data.participantToken, "paham", `/api/sessions/${other.code}`)).status, 404);
  for (const kind of ["bingung", "paham", "paham"]) {
    const response = await vote(managerTopicId, participant, kind);
    assert.equal(response.status, 200);
    assert.equal(response.data.choice, kind);
  }
  assert.equal((await vote(studentTopicId, secondParticipant, "paham")).status, 200);
  assert.equal((await vote(studentTopicId, secondParticipant, "ingin_dibahas")).status, 400);
  const readPolls = async (token) =>
    (await request(path + "/topics", { token })).data.topics.map((topic) => {
      assert.equal(Object.hasOwn(topic, "authorId"), false);
      return topic.poll;
    });
  const [managerPoll, studentPoll] = await readPolls(participant);
  assert.deepEqual(managerPoll, {
    counts: { bingung: 0, paham: 1 },
    choice: "paham",
    canVote: true,
  });
  assert.deepEqual(studentPoll, {
    counts: { bingung: 1, paham: 1 },
    choice: "bingung",
    canVote: true,
  });
  for (const poll of await readPolls(session.managerToken)) {
    assert.equal(poll.choice, null);
    assert.equal(poll.canVote, false);
  }
  const [otherManagerPoll, otherStudentPoll] = await readPolls(secondParticipant);
  assert.equal(otherManagerPoll.choice, null);
  assert.equal(otherStudentPoll.choice, "paham");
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

  const uploadSession = (
    await request("/api/sessions", {
      method: "POST",
      body: { title: "__P14_TEST__ Upload" },
    })
  ).data;
  const uploadPath = `/api/sessions/${uploadSession.code}`;
  const uploadJoin = (
    await request(uploadPath + "/join", { method: "POST", body: {} })
  ).data;
  const uploaded = await upload(uploadPath + "/topics", uploadJoin.participantToken, {
    content: "Topik dengan gambar",
    image: pngPixel,
  });
  assert.equal(uploaded.status, 201);
  assert.ok(uploaded.data.image);
  assert.match(
    uploaded.data.image.url,
    new RegExp(`^/api/sessions/${uploadSession.code}/attachments/\\d+\\?exp=\\d+&sig=[a-f0-9]{64}$`),
  );
  const imageResponse = await fetch(base + uploaded.data.image.url);
  assert.equal(imageResponse.status, 200);
  assert.match(imageResponse.headers.get("content-type"), /image\/png/);
  assert.equal(Buffer.from(await imageResponse.arrayBuffer()).length, pngPixel.length);
  assert.equal(
    (
      await fetch(
        base +
          uploaded.data.image.url.replace(/sig=[a-f0-9]{64}/, `sig=${"0".repeat(64)}`),
      )
    ).status,
    403,
  );
  const withoutSignature = await fetch(
    base + uploadPath + "/attachments/" + uploaded.data.image.id,
  );
  assert.equal(withoutSignature.status, 403);
  const otherSessionImage = await fetch(
    base +
      uploaded.data.image.url.replace(uploadSession.code, session.code),
  );
  assert.equal(otherSessionImage.status, 403);
  const listedImages = await request(uploadPath + "/topics", {
    token: uploadJoin.participantToken,
  });
  const savedImage = listedImages.data.topics.find(
    (topic) => topic.id === uploaded.data.id,
  );
  assert.ok(savedImage.image.url);
  assert.equal(savedImage.image.mime, "image/png");
  assert.equal(savedImage.image.size, pngPixel.length);
  assert.equal(
    (
      await upload(uploadPath + "/topics", uploadJoin.participantToken, {
        content: "Topik tanpa gambar",
      })
    ).data.image,
    null,
  );
  const managerUpload = await upload(
    uploadPath + "/topics",
    uploadSession.managerToken,
    { content: "Topik dosen bergambar", image: pngPixel },
  );
  assert.equal(managerUpload.status, 201);
  assert.ok(managerUpload.data.image.url);
  const webpUpload = await upload(
    uploadPath + "/topics",
    uploadJoin.participantToken,
    {
      content: "Topik WebP",
      image: await readFile(
        nodePath.join(__dirname, "..", "public", "mahasiswa-belajar.webp"),
      ),
      filename: "mahasiswa.webp",
      type: "image/webp",
    },
  );
  assert.equal(webpUpload.status, 201);
  assert.equal(webpUpload.data.image.mime, "image/webp");
  const webpResponse = await fetch(base + webpUpload.data.image.url);
  assert.equal(webpResponse.status, 200);
  assert.match(webpResponse.headers.get("content-type"), /image\/webp/);
  const fakeImage = await upload(uploadPath + "/topics", uploadJoin.participantToken, {
    content: "Bukan gambar",
    image: Buffer.from("GIF89a bukan png"),
  });
  assert.equal(fakeImage.status, 400);
  const oversized = await upload(uploadPath + "/topics", uploadJoin.participantToken, {
    content: "Terlalu besar",
    image: Buffer.alloc(5 * 1024 * 1024 + 1),
  });
  assert.equal(oversized.status, 413);
  const twoImages = await upload(uploadPath + "/topics", uploadJoin.participantToken, {
    content: "Dua gambar",
    image: pngPixel,
    extra: [{ image: pngPixel, type: "image/png", filename: "kedua.png" }],
  });
  assert.equal(twoImages.status, 400);
  const emptyImage = await upload(uploadPath + "/topics", uploadJoin.participantToken, {
    content: "Gambar kosong",
    image: Buffer.alloc(0),
  });
  assert.equal(emptyImage.status, 400);
  const socket = await fetch(base + "/socket.io/?EIO=4&transport=polling");
  assert.equal(socket.status, 400);
  assert.equal((await socket.json()).message, "Transport unknown");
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
    "/socket.io/socket.io.min.js",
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
