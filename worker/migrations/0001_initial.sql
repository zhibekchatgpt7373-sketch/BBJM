CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  class_code TEXT NOT NULL UNIQUE,
  teacher_name TEXT NOT NULL,
  teacher_salt TEXT NOT NULL,
  teacher_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  normalized_nickname TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(class_id, normalized_nickname)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('teacher', 'student')),
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  test_id TEXT NOT NULL,
  test_title TEXT NOT NULL,
  score INTEGER NOT NULL,
  total INTEGER NOT NULL,
  percent INTEGER NOT NULL,
  answers_json TEXT NOT NULL,
  elapsed_seconds INTEGER NOT NULL,
  focus_loss_count INTEGER NOT NULL,
  focus_losses_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integrity_events (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  test_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  reason TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_students_class ON students(class_id);
CREATE INDEX IF NOT EXISTS idx_attempts_student_date ON attempts(student_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_integrity_student_session ON integrity_events(student_id, session_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
