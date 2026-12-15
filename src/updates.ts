import { affects, changes, messageFor, type Change, type Stay } from './changes.ts'
import type { Config } from './config.ts'
import { AppError, type Db } from './db.ts'
import { parseRules } from './rules.ts'
import { settleWording } from './wording.ts'

type Guest = Stay & { reservation: string, told: number, waiting: string | null }
type Update = { id: string, reservation: string, message: string }

export function updates(config: Config, db: Db) {
  const guests = db.prepare<[string], Guest>(`SELECT a.reservation,s.arrival,s.departure,s.car,s.pet,s.children,
    u.message AS waiting, coalesce((SELECT rules_version_id FROM updates WHERE building=a.building
      AND reservation=a.reservation AND sent_at IS NOT NULL ORDER BY rowid DESC LIMIT 1), q.rules_version_id) AS told
    FROM attempts a JOIN quizzes q ON q.id=a.quiz_id
    LEFT JOIN stays s ON s.building=a.building AND s.reservation=a.reservation
    LEFT JOIN updates u ON u.building=a.building AND u.reservation=a.reservation AND u.sent_at IS NULL
    WHERE a.building=? AND a.number=1`)
  const version = db.prepare<[string], { id: number }>('SELECT rules_version_id AS id FROM quizzes WHERE building=? ORDER BY rowid DESC LIMIT 1')
  const page = db.prepare<[number], { markdown: string }>('SELECT markdown FROM rules_versions WHERE id=?')
  const waiting = db.prepare<[string], Update>('SELECT id,reservation,message FROM updates WHERE building=? AND sent_at IS NULL')
  const remove = db.prepare('DELETE FROM updates WHERE building=? AND reservation=? AND sent_at IS NULL')
  const add = db.prepare('INSERT INTO updates(id,building,reservation,rules_version_id,message) VALUES(?,?,?,?,?)')

  const pending = new Map<number, ReturnType<typeof run>>()
  function prepare(building: string) {
    const id = version.get(building)!.id
    if (!pending.has(id)) pending.set(id, run(building, id).finally(() => pending.delete(id)))
    return pending.get(id)!
  }

  async function run(building: string, latest: number) {
    const now = parseRules(page.get(latest)!.markdown)
    const told = new Map(guests.all(building).map(g => [g.reservation, g.told]))
    const byVersion = new Map<number, Change[]>([[latest, []]])
    for (const id of new Set(told.values())) {
      if (id !== latest) byVersion.set(id, changes(parseRules(page.get(id)!.markdown), now))
    }
    const same = await settleWording(config, db, [...byVersion.values()].flat())
    // UTC is ahead in the Americas, so guests count as gone in the evening of departure day, after check-out.
    const today = new Date().toISOString().slice(0, 10)
    return db.transaction(() => {
      const skipped = []
      if (version.get(building)!.id !== latest) return { toSend: [], skipped: [] }
      for (const guest of guests.all(building)) {
        const { reservation, departure } = guest
        if (guest.told !== told.get(reservation)) continue
        const diff = byVersion.get(guest.told)!
        const changed = diff.filter(c => !same.has(c))
        const relevant = changed.filter(c => affects(c, guest, today))
        const reason = !departure ? 'No stay dates' : departure < today ? 'The stay is over'
          : !diff.length ? 'Nothing changed' : !changed.length ? 'Only the wording changed'
          : !relevant.length ? 'No change affects this stay' : null
        const message = reason ? null : messageFor(now.title, relevant)
        if (reason) skipped.push({ reservation, reason })
        if (message === guest.waiting) continue
        if (guest.waiting) remove.run(building, reservation)
        if (message) add.run(crypto.randomUUID(), building, reservation, latest, message)
      }
      return { toSend: waiting.all(building), skipped }
    })()
  }

  function list(building: string) {
    const sent = db.prepare('SELECT id,reservation,message,sent_at AS sentAt FROM updates WHERE building=? AND sent_at IS NOT NULL')
    return { toSend: waiting.all(building), sent: sent.all(building) }
  }

  function markSent(id: string) {
    db.prepare('UPDATE updates SET sent_at=CURRENT_TIMESTAMP WHERE id=? AND sent_at IS NULL').run(id)
    const row = db.prepare('SELECT id,reservation,message,sent_at AS sentAt FROM updates WHERE id=?').get(id)
    if (!row) throw new AppError(404, 'unknown_update', 'Update not found.')
    return row
  }
  return { prepare, list, markSent }
}
