PRAGMA foreign_keys = ON;

-- 通用键值配置；台账表头模板由管理员在界面维护，避免真实姓名进入仓库。
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 台账日期块：一个布置日期对应一块，任务过期后物化。
CREATE TABLE completion_ledger_blocks (
  id TEXT PRIMARY KEY,
  ledger_on TEXT NOT NULL UNIQUE CHECK (ledger_on = date(ledger_on)),
  source TEXT NOT NULL CHECK (source IN ('auto', 'import')),
  materialized_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 块内每生每类型的标记；没有行表示空白格。
CREATE TABLE completion_ledger_marks (
  block_id TEXT NOT NULL REFERENCES completion_ledger_blocks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('练习', '作业')),
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  mark TEXT NOT NULL CHECK (mark IN ('submitted', 'null')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (block_id, kind, student_id)
);

CREATE INDEX idx_completion_ledger_marks_student
  ON completion_ledger_marks(student_id, kind);

-- 是否进入完成率台账固定名单；列顺序沿用 attendance_order。
ALTER TABLE students ADD COLUMN in_completion_ledger INTEGER NOT NULL DEFAULT 0
  CHECK (in_completion_ledger IN (0, 1));
-- 该日期及之后在台账中记为空值（例如中途转入考公考研）；为 NULL 表示不适用。
ALTER TABLE students ADD COLUMN ledger_blank_from TEXT;
