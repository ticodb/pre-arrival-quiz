import assert from 'node:assert/strict'
import test from 'node:test'
import { buildings, setup, staff } from './fixture.ts'
import type { Stored } from '../src/quizzes.ts'

test('staff endpoints require the token and pages set privacy headers', async t => {
  const { app } = await setup(t)
  for (const [method, path] of [
    ['GET', 'buildings'], ['POST', 'attempts'], ['POST', 'buildings/pine-court/quizzes'],
    ...['quiz', 'results', 'missed-questions'].map(p => ['GET', 'buildings/pine-court/' + p] as const)
  ] as const) {
    const result = await app.inject({ method, url: '/api/' + path })
    assert.equal(result.statusCode, 401)
    assert.equal(result.json().error.code, 'unauthorized')
  }
  for (const url of ['/desk', '/q/' + crypto.randomUUID(), '/healthz', '/favicon.ico', '/api/buildings']) {
    const result = await app.inject({ url, headers: staff })
    assert.equal(result.statusCode, 200)
    assert.equal(result.headers['cache-control'], 'no-store')
    assert.equal(result.headers['content-security-policy'], "default-src 'self'")
    assert.equal(result.headers['referrer-policy'], 'no-referrer')
    assert.equal(result.headers['x-content-type-options'], 'nosniff')
  }
  const malformed = await app.inject({ url: '/q/private-link%' })
  assert.equal(malformed.json().error.code, 'bad_request')
  assert.ok(!malformed.body.includes('private-link'))
  const tracked = await app.inject({ url: '/q/' + crypto.randomUUID() + '?utm_source=sms' })
  assert.equal(tracked.statusCode, 200)
  assert.equal((await app.inject({ url: '/api/attempts/not-a-real-link' })).statusCode, 404)
  const result = await app.inject({ method: 'POST', url: '/api/attempts', headers: staff,
    payload: { building: 'pine-court', reservation: 'invalid code' } })
  assert.equal(result.statusCode, 422)
})

test('pages can load their local assets under the desk content policy', async t => {
  const { app } = await setup(t)
  assert.equal((await app.inject('/desk')).headers['content-security-policy'], "default-src 'self'")
  for (const [type, files] of Object.entries({
    'text/javascript': ['guest.js', 'desk.js', 'shared.js', 'symbols.js'],
    'text/css': ['style.css'], 'font/woff2': ['fonts/jost.woff2', 'fonts/hanken-grotesk.woff2'],
    'image/webp': ['brush.webp', 'plaster.webp'], 'image/svg+xml': ['light.svg']
  })) {
    for (const file of files) {
      const response = await app.inject('/' + file)
      assert.equal(response.statusCode, 200, file)
      assert.equal(response.headers['content-type']?.split(';')[0], type, file)
    }
  }
})

const right = (q: Stored) => q.correct.map(i => 'abcd'[i]!)
const wrong = (q: Stored) => ['abcd'.split('').find(letter => !right(q).includes(letter))!]

for (const building of buildings) test('guest journey, retake and analytics: ' + building, async t => {
  const fixture = await setup(t)
  const base = '/api/buildings/' + building
  const start = (reservation: string) => fixture.app.inject({ url: '/api/attempts', method: 'POST',
    headers: staff, payload: { building, reservation } })
  const get = async (url: string) => (await fixture.app.inject({ url, headers: staff })).json()
  const save = (url: string, q: Stored, selected: string[]) => fixture.app.inject({
    method: 'PUT', url: url + '/answers/' + q.id, payload: { selected }
  })
  const retake = (url: string) => fixture.app.inject({ method: 'POST', url: url + '/retake' })
  const first = await start('A')
  assert.equal(first.statusCode, 201)
  assert.equal((await start('A')).statusCode, 200)
  assert.deepEqual((await start('A')).json(), first.json())
  const id = first.json().attemptId
  const url = '/api/attempts/' + id
  const initial = await get(url)
  const quiz = await get(base + '/quiz')
  const core: Stored[] = quiz.questions.filter((q: Stored) => q.corePosition)
  assert.equal(initial.questions.length, 6)
  fixture.config.PASS_MARK = 3.5
  assert.equal((await get(url)).passMark, 3)
  assert.equal((await get(base + '/results'))[0].status, 'not started')
  assert.equal((await retake(url)).statusCode, 409)
  for (const q of initial.questions) {
    assert.equal(q.answer, null)
    for (const field of ['correct', 'points', 'rules']) assert.ok(!(field in q))
  }
  const single = core.find(q => q.type === 'single')!
  for (const invalid of [[], ['a', 'a'], ['z'], ['a', 'b']]) {
    const result = await save(url, single, invalid)
    assert.equal(result.statusCode, 422)
    assert.equal(result.json().error.message, 'Choose one option.')
  }
  const saved = await save(url, single, right(single))
  assert.equal(saved.statusCode, 200)
  assert.deepEqual((await save(url, single, right(single))).json(), saved.json())
  assert.equal((await save(url, single, wrong(single))).statusCode, 409)
  assert.equal((await get(base + '/results'))[0].status, 'in progress')
  await fixture.reopen()
  assert.deepEqual(await get(url), saved.json())

  const missed = core.find(q => q.type === 'multiple')!
  for (const invalid of [[], ['a'], ['a', 'a'], ['a', 'z'], ['a', 'b', 'c']]) {
    const result = await save(url, missed, invalid)
    assert.equal(result.statusCode, 422)
    assert.equal(result.json().error.message, 'Choose 2 different options.')
  }
  const partial = [right(missed)[0]!, ...wrong(missed)]
  const guestB = '/api/attempts/' + (await start('B')).json().attemptId
  const guestC = '/api/attempts/' + (await start('C')).json().attemptId
  await save(guestB, missed, partial)
  await save(guestC, missed, right(missed))
  assert.equal((await get(base + '/missed-questions')).questions[0].asked, 2)
  const rebuilt = await fixture.app.inject({ method: 'POST', url: base + '/quizzes', headers: staff, payload: { force: true } })
  assert.equal(rebuilt.statusCode, 201)
  assert.deepEqual(await get(url), saved.json())
  for (const q of core.filter(q => q !== single)) {
    assert.equal((await get(url)).score, null)
    const result = await save(url, q, q === missed ? partial : wrong(q))
    assert.equal(result.statusCode, 200)
  }
  const failed = await get(url)
  assert.equal(failed.passed, false)
  assert.equal(failed.retakeId, null)
  assert.ok(failed.score > 0 && failed.score < 3)
  assert.ok(failed.canRetake)
  const { db } = fixture
  const row = db.prepare('SELECT * FROM attempts WHERE id=?')
  const original = row.get(id)
  assert.ok(db.prepare('SELECT id FROM attempts WHERE id=? AND score=? AND completed_at IS NOT NULL').get(id, failed.score))

  for (const table of ['rules_versions', 'quizzes', 'questions', 'attempt_questions', 'answers', 'attempts']) {
    const where = table === 'attempts' ? ' WHERE number=1 AND reservation=\'A\'' : ''
    for (const sql of [`DELETE FROM ${table}`, `UPDATE ${table} SET rowid=rowid`])
      assert.throws(() => db.exec(sql + where), /immutable record/)
  }

  const retry = (await retake(url)).json()
  assert.equal(retry.number, 2)
  assert.equal(retry.passMark, 3.5)
  assert.equal(retry.retakeId, null)
  assert.deepEqual(await get(url), { ...failed, canRetake: false, retakeId: retry.id })
  assert.equal((await retake(url)).json().id, retry.id)
  assert.equal((await start('A')).json().attemptId, retry.id)
  const abandoned = (await get(base + '/results')).find((r: { reservation: string }) => r.reservation === 'A')
  assert.equal(abandoned.status, 'review at check-in')
  assert.equal(abandoned.attempts, 2)
  assert.equal(abandoned.score, failed.score)
  assert.ok(abandoned.toReview.length)
  const second = '/api/attempts/' + retry.id
  const reviewed = new Set<string>()
  for (const item of retry.questions) {
    const q = rebuilt.json().questions.find((q: Stored) => q.id === item.id)
    for (const rule of q.rules) {
      assert.ok(!single.rules.includes(rule))
      assert.ok(!reviewed.has(rule))
      reviewed.add(rule)
    }
    assert.equal((await save(second, q, right(q))).statusCode, 200)
  }
  assert.equal((await get(second)).score, 4)
  assert.equal((await retake(second)).statusCode, 409)
  assert.deepEqual(row.get(id), original)
  const results = await get(base + '/results')
  assert.equal(results.length, 3)
  assert.deepEqual(results[0], { reservation: 'A', attempts: 2, score: 4, status: 'passed', toReview: [] })
  const report = await get(base + '/missed-questions')
  const top = report.questions[0]
  assert.equal(top.id, missed.id)
  assert.equal(top.inCurrentQuiz, false)
  assert.equal(top.asked, 3)
  assert.equal(top.missed, 2)
  assert.equal(top.missRate, 2 / 3)
  assert.deepEqual(top.mostChosenWrongOption, { text: missed.options['abcd'.indexOf(partial[1]!)], count: 2 })
  assert.equal(report.sections.reduce((sum: number, s: { asked: number }) => sum + s.asked, 0), 8)
})

test('retakes use unseen questions first and repeat only enough to reach five', async t => {
  const { app } = await setup(t)
  const building = 'pine-court'
  const quiz = await app.inject({ method: 'POST', url: '/api/buildings/pine-court/quizzes', headers: staff })
  const bank: Stored[] = quiz.json().questions
  const core = bank.filter(q => q.corePosition)
  const multiple = core.find(q => q.type === 'multiple')!
  // Getting the multiple right rules out four sources, leaving just four unseen questions.
  for (const correct of [false, true]) {
    const start = await app.inject({ method: 'POST', url: '/api/attempts', headers: staff,
      payload: { building, reservation: String(correct) } })
    const url = '/api/attempts/' + start.json().attemptId
    for (const q of core) {
      const selected = correct && q === multiple ? right(q)
        : [...'abcd'].filter(letter => !right(q).includes(letter)).slice(0, q.correct.length)
      await app.inject({ method: 'PUT', url: url + '/answers/' + q.id, payload: { selected } })
    }
    const retry = await app.inject({ method: 'POST', url: url + '/retake' })
    const questions: Stored[] = retry.json().questions.map(({ id }: Stored) => bank.find(q => q.id === id))
    assert.equal(questions.length, correct ? 5 : 6)
    assert.equal(questions.filter(q => core.includes(q)).length, correct ? 1 : 0)
    if (correct) assert.ok(questions.every(q => !q.rules.some(rule => multiple.rules.includes(rule))))
    assert.deepEqual(questions.map(q => q.risk), questions.map(q => q.risk).sort())
  }
})
