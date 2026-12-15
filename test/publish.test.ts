import assert from 'node:assert/strict'
import test from 'node:test'
import { buildings, setup, staff } from './fixture.ts'
import { publisher, type Stored } from '../src/quizzes.ts'

for (const mode of ['good', 'mixed', 'malformed', '400', '401', '429', '500', 'hang', 'disagree', 'unsupported', 'missing', 'down', 'no key']) {
  test('publish at both buildings: ' + mode, async t => {
    const { app, state } = await setup(t, mode !== 'no key')
    state.mode = mode
    for (const building of buildings) {
      state.calls.length = 0
      const res = await app.inject({ method: 'POST', url: '/api/buildings/' + building + '/quizzes', headers: staff })
      assert.equal(res.statusCode, 201, res.body.slice(0, 100))
      const { report, questions } = res.json()
      const core = questions.filter((q: Stored) => q.corePosition)
      assert.ok(core.length >= 5 && core.length <= 8)
      assert.ok(core.every((q: Stored) => q.options.length === 4))
      assert.equal(report.accepted, mode === 'good' || mode === 'mixed' ? 1 : 0)
      assert.equal(report.core.llm, report.accepted)
      assert.equal(state.calls.length, mode === 'no key' ? 0 : mode === 'down' ? 3 : mode === '401' ? 1 : mode === '429' ? 5 : 2)
      assert.ok(!JSON.stringify(report).includes('private response'))
      if (mode === 'mixed') assert.equal(report.rejected.length, 1)
      if (mode === 'down') assert.equal(report.rejected[0].reason, 'not checked: HTTP 500')
      if (mode === 'hang') assert.equal(report.writer, 'timeout')
      if (mode === 'good') {
        assert.equal(report.writer.promptTokens, 30)
        assert.equal(state.calls[0]!.response_format.json_schema.strict, true)
        assert.equal(state.calls[0]!.response_format.json_schema.schema.additionalProperties, false)
        const blind = state.calls[1]!.messages[1]!.content
        assert.match(blind, /When does check-in start/)
        assert.doesNotMatch(blind, /"correct"|"ruleIds"/)
      }
    }
  })
}

test('rules fetch limits, stale copy, shared publish, unchanged and forced revisions', async t => {
  const { app, state, db } = await setup(t, true)
  const empty = await app.inject({ url: '/api/buildings/pine-court/quiz', headers: staff })
  assert.equal(empty.statusCode, 200)
  assert.equal(empty.json(), null)
  const publish = (force = false) => app.inject({ method: 'POST', url: '/api/buildings/pine-court/quizzes',
    headers: staff, payload: { force } })
  for (const mode of ['large', 'html', 'offline', 'few']) {
    state.rules = mode
    const result = await publish()
    assert.equal(result.statusCode, mode === 'few' ? 422 : 502)
    if (mode === 'html') assert.match(result.json().error.message, /raw URL/)
    if (mode === 'large') assert.match(result.json().error.message, /200 KB/)
  }
  assert.equal(db.prepare('SELECT * FROM rules_versions').all().length, 0)
  state.rules = 'live'
  state.calls.length = 0
  const [first, simultaneous] = await Promise.all([publish(), publish()])
  assert.equal(first.json().id, simultaneous.json().id)
  assert.equal((await publish()).statusCode, 200)
  assert.equal(state.calls.length, 2)
  state.rules = 'offline'
  assert.match((await publish()).json().report.source, /last good copy/)
  const forced = await publish(true)
  assert.notEqual(forced.json().id, first.json().id)
  assert.match(forced.json().report.source, /last good copy/)
  assert.equal(db.prepare('SELECT * FROM rules_versions').all().length, 1)
})

for (const rules of ['live', 'fail once']) test('one forced rebuild waits for a running build: ' + rules, async t => {
  const { config, db, state } = await setup(t)
  const publish = publisher(config, db)
  state.rules = rules
  const first = publish('pine-court')
  const forced = publish('pine-court', { force: true })
  assert.equal(publish('pine-court', { force: true }), forced)
  assert.equal(publish('pine-court'), first)
  if (rules === 'fail once') await assert.rejects(first, /HTTP 503/)
  else assert.notEqual((await first).quiz.id, (await forced).quiz.id)
  const rebuilt = await forced
  assert.ok(rebuilt.created)
  assert.equal((await publish('pine-court')).quiz.id, rebuilt.quiz.id)
  assert.equal(db.prepare('SELECT id FROM quizzes').all().length, rules === 'live' ? 2 : 1)
})
