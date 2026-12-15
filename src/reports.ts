import type { Db } from './db.ts'
import { current } from './quizzes.ts'

type Answer = {
  id: string, quiz_id: string, prompt: string, section: string, rules_json: string, points: number,
  options_json: string, correct_json: string, selected_json: string
}

export function guestResults(db: Db, building: string) {
  // A retake replaces the first result only once it is finished, so an abandoned one never hides missed rules.
  const latest = db.prepare<[string], { id: string, reservation: string, attempts: number, score: number | null,
    passed: number | null }>(`SELECT a.*, (SELECT count(*) FROM attempts b WHERE b.building=a.building
    AND b.reservation=a.reservation) AS attempts FROM attempts a WHERE building=? AND NOT EXISTS
    (SELECT 1 FROM attempts b WHERE b.building=a.building AND b.reservation=a.reservation
      AND b.number>a.number AND b.completed_at IS NOT NULL) AND (a.number=1 OR a.completed_at IS NOT NULL)
    ORDER BY rowid DESC`).all(building)
  const answers = db.prepare<[string], Answer>(`SELECT q.*,points FROM answers
    JOIN questions q ON q.id=question_id WHERE attempt_id=?`)
  return latest.map(row => {
    const saved = answers.all(row.id)
    const status = row.passed === null ? (saved.length ? 'in progress' : 'not started')
      : row.passed ? 'passed' : 'review at check-in'
    const toReview = saved.filter(q => q.points < 4)
      .map(q => ({ section: q.section, prompt: q.prompt, rules: JSON.parse(q.rules_json) }))
    return { reservation: row.reservation, attempts: row.attempts, status, score: row.score, toReview }
  })
}

export function missedQuestions(db: Db, building: string) {
  const rows = db.prepare<[string], Answer>(`SELECT q.*,a.points,a.selected_json FROM attempts t
    JOIN answers a ON a.attempt_id=t.id JOIN questions q ON q.id=a.question_id
    WHERE t.building=? AND t.number=1`).all(building)
  const quiz = current(db, building)
  const sections = Object.entries(Object.groupBy(rows, r => r.section)).map(([section, group]) => ({
    section, asked: group!.length, missed: group!.filter(r => r.points < 4).length
  }))
  const questions = Object.values(Object.groupBy(rows, r => r.id)).map(group => {
    const q = group![0]!
    const asked = group!.length, missed = group!.filter(r => r.points < 4).length
    const options: string[] = JSON.parse(q.options_json), correct: number[] = JSON.parse(q.correct_json)
    const counts = options.map((text, i) => ({ text, count: correct.includes(i) ? 0 :
      group!.filter(a => JSON.parse(a.selected_json).includes('abcd'[i])).length }))
    const top = counts.sort((a, b) => b.count - a.count)[0]!
    return { id: q.id, prompt: q.prompt, section: q.section, rules: JSON.parse(q.rules_json), asked, missed,
      missRate: missed / asked, mostChosenWrongOption: top.count ? top : null, inCurrentQuiz: quiz?.id === q.quiz_id }
  }).filter(q => q.missed).sort((a, b) => b.missed - a.missed || b.missRate - a.missRate)
  return { questions, sections }
}
