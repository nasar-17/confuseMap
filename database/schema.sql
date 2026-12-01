CREATE TABLE IF NOT EXISTS sessions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  title VARCHAR(120) NOT NULL,
  manager_token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS participants (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY participant_session (id, session_id),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS topics (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT UNSIGNED NOT NULL,
  participant_id BIGINT UNSIGNED NULL,
  author_role ENUM('dosen', 'mahasiswa') NOT NULL,
  content VARCHAR(1000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY topic_session (id, session_id),
  CONSTRAINT topic_author CHECK (
    (author_role = 'dosen' AND participant_id IS NULL)
    OR (author_role = 'mahasiswa' AND participant_id IS NOT NULL)
  ),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (participant_id, session_id)
    REFERENCES participants(id, session_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Satu gambar opsional per topik. File disimpan di Samba, bukan di MySQL.
CREATE TABLE IF NOT EXISTS attachments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT UNSIGNED NOT NULL,
  topic_id BIGINT UNSIGNED NOT NULL,
  original_name VARCHAR(120) NOT NULL,
  stored_name CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  mime_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  size INT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY one_image_per_topic (topic_id),
  KEY attachment_session (session_id),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (topic_id, session_id)
    REFERENCES topics(id, session_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Satu suara per peserta dan topik.
CREATE TABLE IF NOT EXISTS responses (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id BIGINT UNSIGNED NOT NULL,
  participant_id BIGINT UNSIGNED NOT NULL,
  topic_id BIGINT UNSIGNED NOT NULL,
  kind ENUM('bingung', 'ingin_dibahas', 'paham') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY one_response (participant_id, topic_id),
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (participant_id, session_id)
    REFERENCES participants(id, session_id) ON DELETE CASCADE,
  FOREIGN KEY (topic_id, session_id)
    REFERENCES topics(id, session_id) ON DELETE CASCADE
) ENGINE=InnoDB;
