import type { Config } from './config.ts'
import { AppError, type Db } from './db.ts'
import { bankFor, current, type Stored } from './quizzes.ts'
import { finalScore, pointsFor, weightAt } from './scoring.ts'

type Attempt = {
  id: string, building: string, reservation: string, number: number, pass_mark: number,
  score: number | null, passed: number | null, title: string, completed_at: string | null
}
type Item = Stored & { position: number, weight: number, points: number | null, selected: string[] }
const letters = ['a', 'b', 'c', 'd']
const conflict = (message: string) => new AppError(409, 'conflict', message)

export function attempts(config: Config, db: Db) {
  const latest = db.prepare<[string, string], Pick<Attempt, 'id' | 'number'>>(`SELECT id, number FROM attempts WHERE building=? AND reservation=?
    ORDER BY number DESC LIMIT 1`)
  function load(id: string) {
    const row = db.prepare<[string], Attempt & { quiz_id: string }>(`SELECT a.*,v.title FROM attempts a
      JOIN quizzes q ON q.id=a.quiz_id JOIN rules_versions v ON v.id=q.rules_version_id WHERE a.id=?`).get(id)
    if (!row) throw new AppError(404, 'unknown_attempt', 'We could not find this quiz. Check the link you were sent, or ask the front desk for a new one.')
    const bank = bankFor(db, row.quiz_id)
    const items = db.prepare<[string], { question_id: string, position: number, weight: number,
      points: number | null, selected_json: string }>(`SELECT * FROM attempt_questions
      LEFT JOIN answers USING(attempt_id,question_id) WHERE attempt_id=? ORDER BY position`).all(id)
      .map(a => ({ ...bank.find(q => q.id === a.question_id)!, position: a.position, weight: a.weight,
        points: a.points, selected: JSON.parse(a.selected_json) as string[] }))
    return { row, items }
  }

  function create(building: string, reservation: string, number: number, questions: Stored[]) {
    const id = crypto.randomUUID()
    db.prepare(`INSERT INTO attempts(id,quiz_id,building,reservation,number,pass_mark) VALUES(?,?,?,?,?,?)`)
      .run(id, current(db, building)!.id, building, reservation, number, config.PASS_MARK)
    const insert = db.prepare('INSERT INTO attempt_questions VALUES(?,?,?,?)')
    questions.forEach((q, i) => insert.run(id, i + 1, q.id, weightAt(i)))
    return id
  }

  const startAttempt = db.transaction((building: string, reservation: string) => {
    const old = latest.get(building, reservation)
    if (old) return { id: old.id, created: false }
    const core = bankFor(db, current(db, building)!.id).filter(q => q.corePosition)
    return { id: create(building, reservation, 1, core), created: true }
  })

  function nextBank(row: Attempt, items: Item[]) {
    const right = new Set(items.filter(q => q.points === 4).flatMap(q => q.rules))
    const missed = new Set(items.flatMap(q => q.rules).filter(r => !right.has(r)))
    const bank = bankFor(db, current(db, row.building)!.id)
    const eligible = bank.filter(q => !q.rules.some(r => right.has(r)) &&
      (q.rules.every(r => missed.has(r)) || q.rules.every(r => !missed.has(r))))
    const seen = new Set(items.map(q => q.prompt))
    eligible.sort((a, b) => Number(missed.has(b.rules[0]!)) - Number(missed.has(a.rules[0]!)) ||
      Number(seen.has(a.prompt)) - Number(seen.has(b.prompt)) || b.risk - a.risk)
    const used = new Set<string>()
    const distinct: Stored[] = [], repeats: Stored[] = []
    for (const q of eligible) {
      if (q.rules.some(r => used.has(r))) repeats.push(q)
      else {
        distinct.push(q)
        q.rules.forEach(r => used.add(r))
      }
    }
    const ranked = [...distinct, ...repeats]
    const next = ranked.filter(q => !seen.has(q.prompt)).slice(0, config.QUIZ_LENGTH)
    if (next.length < 5) next.push(...ranked.filter(q => seen.has(q.prompt)).slice(0, 5 - next.length))
    return next.sort((a, b) => a.risk - b.risk)
  }

  function getAttempt(id: string) {
    const { row, items } = load(id)
    const last = latest.get(row.building, row.reservation)!
    const retakeId = row.number === 1 && last.number === 2 ? last.id : null
    return {
      id, retakeId, building: row.title, number: row.number, passMark: row.pass_mark,
      score: row.score, passed: row.passed === null ? null : !!row.passed,
      canRetake: row.passed === 0 && row.number === 1 && !retakeId && nextBank(row, items).length >= 5,
      questions: items.map(q => ({
        id: q.id, position: q.position, type: q.type, choose: q.correct.length, prompt: q.prompt, section: q.section,
        options: q.options.map((text, i) => ({ id: letters[i], text })),
        answer: q.points === null ? null : {
          selected: q.selected, correct: q.correct.map(i => letters[i]), points: q.points, rules: q.rules
        }
      }))
    }
  }

  const answer = db.transaction((id: string, questionId: string, selected: string[]) => {
    const { row, items } = load(id)
    const q = items.find(item => item.id === questionId)
    if (!q) throw new AppError(404, 'unknown_question', 'This question is not in your quiz.')
    const count = q.correct.length
    if (selected.length !== count || new Set(selected).size !== count || selected.some(s => !letters.includes(s)))
      throw new AppError(422, 'invalid_selection', count === 1 ? 'Choose one option.' : `Choose ${count} different options.`)
    const saved = JSON.stringify(selected.slice().sort())
    if (q.points !== null) {
      if (JSON.stringify(q.selected) !== saved) throw conflict('You already answered this question.')
      return getAttempt(id)
    }
    q.points = pointsFor(q.correct, selected.map(s => letters.indexOf(s)))
    db.prepare('INSERT INTO answers(attempt_id,question_id,selected_json,points) VALUES(?,?,?,?)')
      .run(id, questionId, saved, q.points)
    if (items.every(item => item.points !== null)) {
      const score = finalScore(items.map(item => item.points!), items.map(item => item.weight))
      db.prepare('UPDATE attempts SET completed_at=CURRENT_TIMESTAMP,score=?,passed=? WHERE id=?')
        .run(score, Number(score >= row.pass_mark), id)
    }
    return getAttempt(id)
  })

  const retake = db.transaction((id: string) => {
    const { row, items } = load(id)
    if (row.number === 2) throw conflict('You can only take the quiz twice.')
    if (!row.completed_at) throw conflict('Finish the quiz first.')
    if (row.passed) throw conflict('You already passed the quiz.')
    const last = latest.get(row.building, row.reservation)!
    if (last.number === 2) return getAttempt(last.id)
    const questions = nextBank(row, items)
    if (questions.length < 5) throw conflict('There are too few questions left. The front desk will go over the rules with you.')
    return getAttempt(create(row.building, row.reservation, 2, questions))
  })
  return { startAttempt, getAttempt, answer, retake }
}
