const assert = require("node:assert/strict");
const mysql = require("mysql2/promise");
(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });
  try {
    const [tables] = await db.query("SHOW TABLES");
    assert.deepEqual(tables.map((r) => Object.values(r)[0]).sort(), [
      "participants",
      "responses",
      "sessions",
      "topics",
    ]);
    const [sessions] = await db.query(
      "SELECT * FROM sessions WHERE title IN ('__P14_TEST__ HTTP', '__P14_TEST__ Other') ORDER BY id DESC LIMIT 2",
    );
    assert.equal(sessions.length, 2);
    sessions.reverse();
    assert.match(sessions[0].manager_token_hash, /^[a-f0-9]{64}$/);
    const [participants] = await db.query(
      "SELECT * FROM participants WHERE session_id = ? ORDER BY id",
      [sessions[0].id],
    );
    const [topics] = await db.query(
      "SELECT * FROM topics WHERE session_id = ? ORDER BY id",
      [sessions[0].id],
    );
    assert.equal(participants.length, 2);
    assert.equal(topics.length, 2);
    const readVotes = async () => {
      const [rows] = await db.query(
        "SELECT participant_id, topic_id, kind FROM responses WHERE session_id = ? ORDER BY topic_id",
        [sessions[0].id],
      );
      return rows;
    };
    const savedVotes = await readVotes();
    assert.deepEqual(savedVotes, [
      { participant_id: participants[0].id, topic_id: topics[0].id, kind: "paham" },
      { participant_id: participants[1].id, topic_id: topics[1].id, kind: "ingin_dibahas" },
    ]);
    await db.beginTransaction();
    await db.query(
      "INSERT INTO responses (session_id, participant_id, topic_id, kind) VALUES (?, ?, ?, ?)",
      [sessions[0].id, participants[1].id, topics[0].id, "bingung"],
    );
    await assert.rejects(
      db.query(
        "INSERT INTO responses (session_id, participant_id, topic_id, kind) VALUES (?, ?, ?, ?)",
        [sessions[0].id, participants[0].id, topics[0].id, "paham"],
      ),
      { code: "ER_DUP_ENTRY" },
    );
    await assert.rejects(
      db.query(
        "INSERT INTO responses (session_id, participant_id, topic_id, kind) VALUES (?, ?, ?, ?)",
        [sessions[1].id, participants[0].id, topics[1].id, "paham"],
      ),
      { code: "ER_NO_REFERENCED_ROW_2" },
    );
    await assert.rejects(
      db.query(
        "INSERT INTO topics (session_id, author_role, content) VALUES (?, 'mahasiswa', 'invalid')",
        [sessions[0].id],
      ),
      { code: "ER_CHECK_CONSTRAINT_VIOLATED" },
    );
    await db.rollback();
    assert.deepEqual(await readVotes(), savedVotes);
    console.log(
      "Database passed: four tables, hashed tokens, saved topics, unique response, cross-session FK, author constraint. Response fixtures rolled back.",
    );
  } finally {
    await db.end();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
