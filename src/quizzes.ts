import type { Config } from './config.ts'
import { AppError, type Db } from './db.ts'
import { fallback } from './fallback.ts'
import { generate } from './generate.ts'
import { pickQuestions, type Question } from './questions.ts'
import { loadRules, saveVersion, version } from './rules.ts'

export type Stored = Question & { id: string, corePosition: number | null }
type Row = Omit<Stored, 'options' | 'correct' | 'rules'> & { options_json: string, correct_json: string, rules_json: string }
export function bankFor(db: Db, quizId: string): Stored[] {
  return db.prepare<[string], Row>(`SELECT id, core_position AS corePosition, type, prompt, options_json,
    correct_json, section, rules_json, risk, origin FROM questions WHERE quiz_id=?
    ORDER BY core_position IS NULL, core_position, rowid`).all(quizId)
    .map(({ options_json, correct_json, rules_json, ...row }) => ({
      ...row, options: JSON.parse(options_json), correct: JSON.parse(correct_json), rules: JSON.parse(rules_json)
    }))
}

type Quiz = { id: string, building: string, title: string, length: number, createdAt: string, sha256: string, report_json: string }
export function current(db: Db, building: string) {
  return db.prepare<[string], Quiz>(`SELECT q.id,q.building,q.length,q.created_at AS createdAt,q.report_json,v.title,v.sha256
    FROM quizzes q JOIN rules_versions v ON v.id=q.rules_version_id
    WHERE q.building=? ORDER BY q.rowid DESC LIMIT 1`).get(building)
}

export function quizView(db: Db, building: string) {
  const row = current(db, building)
  if (!row) return null
  const { report_json, ...quiz } = row
  return { ...quiz, report: JSON.parse(report_json), questions: bankFor(db, quiz.id) }
}

export function publisher(config: Config, db: Db) {
  async function run(building: string, force: boolean) {
    const url = config.HOUSE_RULES_URLS.get(building)!
    let source = 'live', page
    try {
      page = await loadRules(url)
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      const stored = db.prepare<[string], { markdown: string }>(`SELECT v.markdown FROM quizzes q
        JOIN rules_versions v ON v.id=q.rules_version_id WHERE q.building=? ORDER BY q.rowid DESC LIMIT 1`).get(building)
      if (!stored) throw error
      source = 'last good copy: ' + error.message
      page = version(url, stored.markdown)
    }
    if (!force && current(db, building)?.sha256 === page.hash) {
      const quiz = quizView(db, building)!
      return { created: false, quiz: { ...quiz, report: { ...quiz.report, source } } }
    }
    const { accepted, ...calls } = await generate(config, page.rules)
    const bank = [...accepted, ...fallback(page, accepted)]
    const core = pickQuestions(bank, config.QUIZ_LENGTH)
    if (core.length < 5) throw new AppError(422, 'too_few', 'The rules do not support five distinct questions.')
    const llm = core.filter(q => q.origin === 'llm').length
    const report = { source, ...calls, accepted: accepted.length, core: { llm, rules: core.length - llm } }
    db.transaction(() => {
      const rulesId = saveVersion(db, building, page)
      const id = crypto.randomUUID()
      db.prepare('INSERT INTO quizzes(id,building,rules_version_id,length,report_json) VALUES(?,?,?,?,?)')
        .run(id, building, rulesId, core.length, JSON.stringify(report))
      const insert = db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      for (const q of bank) insert.run(crypto.randomUUID(), id, core.indexOf(q) + 1 || null, q.type,
        q.prompt, JSON.stringify(q.options), JSON.stringify(q.correct), q.section, JSON.stringify(q.rules), q.risk, q.origin)
    })()
    return { created: true, quiz: quizView(db, building)! }
  }
  type Build = ReturnType<typeof run>
  const pending = new Map<string, { running: Build, waiting?: Build }>()
  function start(building: string, force: boolean) {
    const running = run(building, force).finally(() => {
      if (!pending.get(building)?.waiting) pending.delete(building)
    })
    pending.set(building, { running })
    return running
  }

  return function publishQuiz(building: string, { force = false } = {}) {
    const active = pending.get(building)
    if (!active) return start(building, force)
    if (!force) return active.running
    const rebuild = () => start(building, true)
    active.waiting ??= active.running.then(rebuild, rebuild)
    return active.waiting
  }
}
