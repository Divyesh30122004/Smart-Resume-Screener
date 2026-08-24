const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const DATA_DIR = path.join(__dirname, "..", "..", "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, "screener.db");
const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------
db.exec(`
CREATE TABLE IF NOT EXISTS resumes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_name TEXT,
  file_name     TEXT NOT NULL,
  raw_text      TEXT NOT NULL,
  skills        TEXT,      -- JSON array
  experience    TEXT,      -- JSON array of {title, company, duration}
  education     TEXT,      -- JSON array of {degree, institution, year}
  total_experience_years REAL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jobs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  description   TEXT NOT NULL,
  required_skills TEXT, -- JSON array, optional manual override
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS matches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  resume_id     INTEGER NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
  job_id        INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  score         REAL NOT NULL,        -- 1-10
  justification TEXT NOT NULL,
  matched_skills TEXT,                -- JSON array
  missing_skills TEXT,                -- JSON array
  shortlisted   INTEGER NOT NULL DEFAULT 0,
  raw_llm_response TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(resume_id, job_id)
);

CREATE INDEX IF NOT EXISTS idx_matches_job ON matches(job_id);
CREATE INDEX IF NOT EXISTS idx_matches_resume ON matches(resume_id);
`);

module.exports = db;
