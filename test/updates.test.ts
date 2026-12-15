import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { setup, staff } from './fixture.ts'

const building = 'harbor-lofts', base = '/api/buildings/' + building
const original = readFileSync('house-rules/house-rules-harbor-lofts.md', 'utf8')
const higher = original.replace('$18', '$22')
const reworded = original.replace('Lost key cards cost', 'The fee for a lost key card is')
const same = { index: 0, difference: 'none', same: true }
const dates = { arrival: '2026-12-16', departure: '2026-12-20' }
const skip = (reservation: string, reason: string) => ({ reservation, reason })

async function desk(t: TestContext, model = false) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-15T12:00Z') })
  const fixture = await setup(t, model)
  fixture.config.LLM_CHECK_MODEL = 'checker'
  async function request(method: 'POST' | 'GET' | 'PUT', url: string, payload?: object, status = 200) {
    const response = await fixture.app.inject({ method, url, headers: staff, payload })
    assert.equal(response.statusCode, status, response.body.slice(0, 100))
    return response.json()
  }
  const link = (reservation: string) => request('POST', '/api/attempts', { building, reservation }, 201)
  const stay = (reservation: string, details = {}, status = 200) =>
    request('PUT', base + '/stays/' + reservation, { ...dates, ...details }, status)
  async function book(reservation: string, details = {}) {
    await link(reservation)
    await stay(reservation, details)
  }
  const publish = (status = 201) => request('POST', base + '/quizzes', undefined, status)
  function run(markdown?: string, status = 200) {
    if (markdown) fixture.state.pages.set(building, markdown)
    return request('POST', base + '/updates', undefined, status)
  }
  const list = () => request('GET', base + '/updates')
  const sent = (id: string, status = 200) => request('POST', '/api/updates/' + id + '/sent', undefined, status)
  return { fixture, state: fixture.state, link, stay, book, publish, run, list, sent }
}

test('parking goes to drivers and unknowns, with reasons for everyone skipped', async t => {
  const { book, link, run, stay } = await desk(t)
  await book('A', { car: true })
  await book('B', { car: false })
  await book('C')
  await book('D', { arrival: '2026-12-10', departure: '2026-12-14' })
  await link('E')
  await stay('no-link')
  const { toSend, skipped } = await run(higher)
  assert.deepEqual(toSend.map((u: { reservation: string }) => u.reservation).sort(), ['A', 'C'])
  assert.equal(toSend[0].message, `Harbor Lofts: a house rule changed since our last message.

Parking
Now: The building has 8 parking spots in the garage on level B1. A spot must be booked in advance and costs $22 per night; it is not included in the reservation.
Before: A spot must be booked in advance and costs $18 per night; it is not included in the reservation.`)
  assert.deepEqual(skipped, [skip('B', 'No change affects this stay'), skip('D', 'The stay is over'), skip('E', 'No stay dates')])
  await stay('B')
  assert.ok((await run()).toSend.some((u: { reservation: string }) => u.reservation === 'B'))
})

test('one waiting id survives a repeat, marking it twice is safe and sent rows are frozen', async t => {
  const { fixture, book, run, list, sent } = await desk(t)
  await book('A')
  const first = await run(higher)
  const [update] = first.toSend
  assert.ok(update.id)
  assert.deepEqual(await run(), first)
  assert.deepEqual(await list(), { toSend: [update], sent: [] })
  const row = await sent(update.id)
  assert.ok(row.sentAt)
  assert.deepEqual(await sent(update.id), row)
  assert.deepEqual(await run(), { toSend: [], skipped: [skip('A', 'Nothing changed')] })
  assert.deepEqual(await list(), { toSend: [], sent: [row] })
  await sent('unknown', 404)
  for (const sql of ['UPDATE updates SET sent_at=NULL', 'DELETE FROM updates',
    'INSERT OR REPLACE INTO updates SELECT * FROM updates'])
    assert.throws(() => fixture.db.exec(sql), /immutable record/)
})

test('a reversal cancels a waiting change but corrects a sent change', async t => {
  const { book, run, list, sent } = await desk(t)
  await book('A')
  const first = (await run(higher)).toSend[0]
  assert.deepEqual((await run(original)).toSend, [])
  assert.deepEqual(await list(), { toSend: [], sent: [] })
  await sent(first.id, 404)
  const raised = (await run(higher)).toSend[0]
  await sent(raised.id)
  const lowered = (await run(original)).toSend[0]
  assert.notEqual(lowered.id, raised.id)
  assert.match(lowered.message, /Now: .*\$18 .*\nBefore: .*\$22 /)
  await sent(lowered.id)
  assert.deepEqual((await run()).toSend, [])
})

test('two weeks of changes replace the waiting message and each guest starts at their own quiz', async t => {
  const { book, run, publish, list, sent } = await desk(t)
  await book('A')
  const first = (await run(higher)).toSend[0]
  await publish()
  await book('B')
  const { toSend } = await run(higher.replace('$25** each', '$30** each'))
  assert.equal(toSend.length, 2)
  const a = toSend.find((u: { reservation: string }) => u.reservation === 'A')
  const b = toSend.find((u: { reservation: string }) => u.reservation === 'B')
  assert.notEqual(a.id, first.id)
  assert.match(a.message, /some house rules changed.*\n\nParking\nNow: .*\$22 .*\nBefore: .*\$18 .*\n\nDeposits and damages\nNow: .*\$30 .*\nBefore: .*\$25 /)
  assert.match(b.message, /Now: .*\$30 .*\nBefore: .*\$25 /)
  assert.doesNotMatch(b.message, /Parking/)
  assert.deepEqual((await list()).toSend, toSend)
  await sent(first.id, 404)
})

test('check-in matters through arrival day, even if the stay has already started that day', async t => {
  const { book, run } = await desk(t)
  await book('A', { arrival: '2026-12-14' })
  await book('B', { arrival: '2026-12-15' })
  await book('C')
  const { toSend, skipped } = await run(original.replace('4:00 PM', '5:00 PM'))
  assert.deepEqual(skipped, [skip('A', 'No change affects this stay')])
  assert.deepEqual(toSend.map((u: { reservation: string }) => u.reservation).sort(), ['B', 'C'])
  assert.match(toSend[0].message, /Check-in opens at 5:00 PM/)
})

test('a link made between the update and the rebuild gets the change on the next run', async t => {
  const { book, run, publish } = await desk(t)
  await publish()
  await run(higher)
  await book('A')
  await publish()
  await book('B')
  const { toSend, skipped } = await run()
  assert.equal(toSend.length, 1)
  assert.equal(toSend[0].reservation, 'A')
  assert.match(toSend[0].message, /\$22/)
  assert.deepEqual(skipped, [skip('B', 'Nothing changed')])
})

test('a page that cannot supply five questions still tells guests what changed', async t => {
  const { book, state, run, publish } = await desk(t)
  await book('A')
  state.rules = 'few'
  assert.equal((await publish(422)).error.code, 'too_few')
  const { toSend } = await run()
  assert.equal(toSend.length, 1)
  assert.match(toSend[0].message, /New: No smoking\./)
})

for (const [mode, message] of [
  ['offline', 'House rules returned HTTP 503'],
  ['html', 'The house rules look like HTML. Use the raw URL.'],
  ['live', 'House rules need a title and at least five rules under headings.']
] as const) test('an unreadable page leaves waiting messages alone: ' + message, async t => {
  const { fixture, book, state, run, list } = await desk(t)
  await book('A')
  const { toSend } = await run(higher)
  assert.ok(toSend[0].id)
  const versions = fixture.db.prepare('SELECT id FROM rules_versions')
  const before = versions.all()
  state.rules = mode
  const { error } = await run('# Test\n## Here\n' + '- No smoking.\n'.repeat(4), 502)
  assert.deepEqual(error, { code: 'rules_unavailable', message })
  assert.deepEqual(versions.all(), before)
  assert.deepEqual(await list(), { toSend, sent: [] })
})

test('a failed update lets the next run fetch the page again', async t => {
  const { book, state, run } = await desk(t)
  await book('A')
  state.rules = 'fail once'
  const [failed, next] = await Promise.all([run(higher, 502), run()])
  assert.equal(failed.error.code, 'rules_unavailable')
  assert.match(next.toSend[0].message, /\$22/)
})

test('existing links work when an old database gains the three tables and staff add dates later', async t => {
  const { fixture, link, stay, run } = await desk(t)
  await link('A')
  fixture.db.exec('DROP TABLE stays; DROP TABLE updates; DROP TABLE wording_checks')
  await fixture.reopen()
  assert.deepEqual((await run(higher)).skipped, [skip('A', 'No stay dates')])
  await stay('A')
  assert.match((await run()).toSend[0].message, /\$22/)
})

test('all four routes require staff and stays accept only real dates in order and optional booleans', async t => {
  const { fixture, stay } = await desk(t)
  for (const [method, url] of [['PUT', base + '/stays/A'], ['GET', base + '/updates'],
    ['POST', base + '/updates'], ['POST', '/api/updates/abc/sent']] as const) {
    assert.equal((await fixture.app.inject({ method, url })).statusCode, 401)
  }
  for (const bad of [{ arrival: '2026-02-29' }, { departure: '2026-12-32' }, { arrival: '2026-12-21' },
    { car: 1 }, { pet: null }, { children: 'yes' }, { phone: 'no' }]) await stay('A', bad, 422)
  await stay('A', { arrival: '2028-02-29', departure: '2028-02-29', pet: true, children: false })
  assert.deepEqual(fixture.db.prepare('SELECT pet,children,car FROM stays').get(), { pet: 1, children: 0, car: null })
})

test('updates only call the wording model, once for two guests and later runs', async t => {
  const { fixture, state, book, run } = await desk(t, true)
  await book('A')
  await book('B')
  state.calls.length = 0
  state.wording = async () => [same]
  const [result, simultaneous] = await Promise.all([run(reworded), run(reworded)])
  assert.deepEqual(simultaneous, result)
  assert.deepEqual(result, { toSend: [], skipped: ['A', 'B'].map(r => skip(r, 'Only the wording changed')) })
  await fixture.reopen()
  assert.deepEqual(await run(), result)
  assert.equal(state.calls.length, 1)
  assert.deepEqual(state.wordingCalls, [{ model: 'checker', pairs: [{ index: 0,
    before: 'Lost key cards cost $25 each.', after: 'The fee for a lost key card is $25 each.' }] }])
  for (const sql of ['UPDATE wording_checks SET same=0', 'DELETE FROM wording_checks',
    'INSERT OR REPLACE INTO wording_checks SELECT * FROM wording_checks'])
    assert.throws(() => fixture.db.exec(sql), /immutable record/)
})

test('a batch across quiz versions keeps each valid verdict and retries only the malformed one', async t => {
  const { book, state, run, publish } = await desk(t, true)
  await book('A')
  const changed = original.replace('Parties and events are not allowed', 'Parties and events are allowed')
  state.pages.set(building, changed)
  await publish()
  await book('B')
  state.wording = async () => [{ ...same, same: false, difference: 'Parties allowed' }, { index: 1, same: true }]
  const { toSend } = await run(changed.replace('Lost key cards cost', 'The fee for a lost key card is'))
  assert.equal(state.wordingCalls.length, 1)
  assert.equal(state.wordingCalls[0]!.pairs.length, 2)
  assert.equal(toSend.length, 2)
  assert.match(toSend.find((u: { reservation: string }) => u.reservation === 'A').message, /Parties.*\$25/s)
  state.wording = async () => [same]
  const second = await run()
  assert.equal(state.wordingCalls[1]!.pairs.length, 1)
  assert.equal(second.toSend.length, 1)
  assert.equal(second.toSend[0].reservation, 'A')
  assert.match(second.toSend[0].message, /Parties and events are allowed/)
  assert.doesNotMatch(second.toSend[0].message, /\$25/)
  assert.deepEqual(second.skipped, [skip('B', 'Only the wording changed')])
})

for (const mode of ['down', 'hang', 'missing', 'malformed', 'duplicate', 'no key']) {
  test('an uncertain wording check sends the change and stores no verdict: ' + mode, async t => {
    const { fixture, state, book, run } = await desk(t, mode !== 'no key')
    await book('A')
    state.wording = async () => mode === 'down' || mode === 'hang' ? mode
      : mode === 'missing' ? [] : mode === 'duplicate' ? [same, same] : [{ ...same, same: 'true' }]
    const result = await run(reworded)
    assert.match(result.toSend[0].message, /Now: The fee for a lost key card/)
    assert.equal(state.wordingCalls.length > 0, mode !== 'no key')
    assert.deepEqual(fixture.db.prepare('SELECT * FROM wording_checks').all(), [])
  })
}

test('prices, weekdays, added rules and removed rules bypass the wording model', async t => {
  const { book, state, run } = await desk(t, true)
  await book('A')
  state.wording = async () => [same]
  for (const [markdown, expected] of [
    [higher, /\$22/], [original.replace('Monday to Saturday', 'Tuesday to Saturday'), /Tuesday to Saturday/],
    [original.replace('## Noise', '## Noise\n- No loud calls.'), /New: No loud calls/],
    [original.replace('- Lost key cards cost **$25** each.', ''), /No longer a rule: Lost key cards/]
  ] as const) assert.match((await run(markdown)).toSend[0].message, expected)
  assert.deepEqual(state.wordingCalls, [])
})

test('an update marked sent during a wording check changes the baseline for the next run', async t => {
  const { book, state, run, sent } = await desk(t, true)
  await book('A')
  const first = (await run(higher)).toSend[0]
  state.wording = async () => {
    await sent(first.id)
    return [{ ...same, same: false, difference: 'Parties allowed' }]
  }
  const latest = higher.replace('Parties and events are not allowed', 'Parties and events are allowed')
  assert.deepEqual(await run(latest), { toSend: [], skipped: [] })
  const next = (await run()).toSend[0]
  assert.match(next.message, /Parties and events are allowed/)
  assert.doesNotMatch(next.message, /Parking/)
})

test('overlapping runs fetch in order and leave one message per guest from the newest page', async t => {
  const { state, book, run, list } = await desk(t, true)
  await book('A')
  await book('B')
  const checking = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>()
  state.wording = async () => {
    checking.resolve()
    await finish.promise
    return [{ ...same, same: false, difference: 'Parties allowed' }]
  }
  const slow = run(original.replace('Parties and events are not allowed', 'Parties and events are allowed'))
  await Promise.race([checking.promise, slow])
  const fetch = t.mock.method(globalThis, 'fetch')
  const next = run(higher)
  await setImmediate()
  const during = fetch.mock.callCount()
  finish.resolve()
  const [first, latest] = await Promise.all([slow, next])
  assert.equal(during, 0)
  assert.match(first.toSend[0].message, /Parties and events are allowed/)
  const { toSend } = await list()
  assert.deepEqual(toSend, latest.toSend)
  assert.deepEqual(toSend.map((u: { reservation: string }) => u.reservation).sort(), ['A', 'B'])
  for (const update of toSend) {
    assert.match(update.message, /\$22/)
    assert.doesNotMatch(update.message, /Parties/)
  }
})
