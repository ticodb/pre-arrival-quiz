import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export type Db = Database.Database
const schema = `
CREATE TABLE IF NOT EXISTS rules_versions (
  id INTEGER PRIMARY KEY, building TEXT NOT NULL, source_url TEXT NOT NULL, sha256 TEXT NOT NULL,
  title TEXT NOT NULL, markdown TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(building, sha256)
) STRICT;
CREATE TABLE IF NOT EXISTS quizzes (
  id TEXT PRIMARY KEY, building TEXT NOT NULL, rules_version_id INTEGER NOT NULL REFERENCES rules_versions,
  length INTEGER NOT NULL CHECK(length BETWEEN 5 AND 8), report_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS quizzes_building ON quizzes(building);
CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY, quiz_id TEXT NOT NULL REFERENCES quizzes, core_position INTEGER CHECK(core_position BETWEEN 1 AND 8),
  type TEXT NOT NULL CHECK(type IN ('single','multiple')), prompt TEXT NOT NULL,
  options_json TEXT NOT NULL CHECK(json_array_length(options_json)=4), correct_json TEXT NOT NULL,
  section TEXT NOT NULL, rules_json TEXT NOT NULL, risk INTEGER NOT NULL CHECK(risk BETWEEN 1 AND 4),
  origin TEXT NOT NULL CHECK(origin IN ('llm','rules')), UNIQUE(quiz_id, core_position)
) STRICT;
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY, quiz_id TEXT NOT NULL REFERENCES quizzes, building TEXT NOT NULL,
  reservation TEXT NOT NULL, number INTEGER NOT NULL CHECK(number IN (1,2)),
  pass_mark REAL NOT NULL CHECK(pass_mark BETWEEN 0 AND 4), started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT, score REAL CHECK(score BETWEEN 0 AND 4), passed INTEGER CHECK(passed IN (0,1)),
  UNIQUE(building, reservation, number),
  CHECK((completed_at IS NULL) = (score IS NULL) AND (score IS NULL) = (passed IS NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS attempt_questions (
  attempt_id TEXT NOT NULL REFERENCES attempts, position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 8),
  question_id TEXT NOT NULL REFERENCES questions, weight REAL NOT NULL CHECK(weight > 0),
  PRIMARY KEY(attempt_id, position), UNIQUE(attempt_id, question_id)
) STRICT;
CREATE TABLE IF NOT EXISTS answers (
  attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, selected_json TEXT NOT NULL,
  points REAL NOT NULL CHECK(points BETWEEN 0 AND 4), answered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(attempt_id, question_id),
  FOREIGN KEY(attempt_id, question_id) REFERENCES attempt_questions(attempt_id, question_id)
) STRICT;
CREATE TABLE IF NOT EXISTS stays (
  building TEXT NOT NULL, reservation TEXT NOT NULL, arrival TEXT NOT NULL, departure TEXT NOT NULL,
  car INTEGER CHECK(car IN (0,1)), pet INTEGER CHECK(pet IN (0,1)), children INTEGER CHECK(children IN (0,1)),
  PRIMARY KEY(building,reservation), CHECK(arrival <= departure)
) STRICT;
CREATE TABLE IF NOT EXISTS updates (
  id TEXT PRIMARY KEY, building TEXT NOT NULL, reservation TEXT NOT NULL,
  rules_version_id INTEGER NOT NULL REFERENCES rules_versions, message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, sent_at TEXT
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS waiting ON updates(building,reservation) WHERE sent_at IS NULL;
CREATE INDEX IF NOT EXISTS sent ON updates(building,reservation) WHERE sent_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS wording_checks (
  before TEXT NOT NULL, after TEXT NOT NULL, same INTEGER NOT NULL CHECK(same IN (0,1)),
  model TEXT NOT NULL, PRIMARY KEY(before,after)
) STRICT;`

export function openDb(path: string) {
  mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('recursive_triggers = ON') // REPLACE must also fire the delete guards.
  db.exec(schema)
  for (const table of ['rules_versions', 'quizzes', 'questions', 'attempts', 'attempt_questions', 'answers', 'updates', 'wording_checks']) {
    for (const action of ['DELETE', 'UPDATE']) {
      const guard = table === 'updates' ? 'WHEN OLD.sent_at IS NOT NULL'
        : table === 'attempts' && action === 'UPDATE' ? 'WHEN OLD.completed_at IS NOT NULL' : ''
      db.exec(`CREATE TRIGGER IF NOT EXISTS prevent_${action}_${table}
        BEFORE ${action} ON ${table} ${guard} BEGIN SELECT RAISE(ABORT, 'immutable record'); END`)
    }
  }
  return db
}

export class AppError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}
