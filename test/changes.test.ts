import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { affects, changes, messageFor } from '../src/changes.ts'
import { parseRules } from '../src/rules.ts'

const pine = readFileSync('house-rules/house-rules-pine-court.md', 'utf8')
const page = parseRules(pine)
const empty = { title: page.title, rules: [] }
const rule = (text: string, section = 'General') => ({ id: 'R1', section, text })

test('inserting at the top shifts every rule id and reports only the new rule', () => {
  const added = parseRules(pine.replace('## Arrival', '## Arrival\n\nLeave bags here.'))
  assert.deepEqual(changes(page, added), [{ section: 'Arrival', who: 'everyone', before: [],
    after: ['Leave bags here.'], now: ['Leave bags here.'] }])
  assert.match(messageFor(page.title, changes(page, added)), /Arrival\nNew: Leave bags here\.$/)
  assert.match(messageFor(page.title, changes(added, page)), /Arrival\nNo longer a rule: Leave bags here\.$/)
})

test('moving sentences, changing case, spaces, quotes, dashes or final punctuation changes nothing', () => {
  const before = [rule('Use “guest” code — don’t share it. Stay here!')]
  const after = [rule('STAY   HERE', 'Lobby'), rule('Use "guest" code - don\'t share it!')]
  assert.deepEqual(changes({ ...empty, rules: before }, { ...empty, rules: after }), [])
})

test('two edits in one paragraph include the whole current rule once and only the old changed sentences', () => {
  const edited = pine.replace('8:00 PM**. Children', '7:00 PM**. Children').replace('No glass near', 'No glass at')
  const result = changes(page, parseRules(edited))
  assert.deepEqual(result, [{ section: 'Pool', who: 'everyone',
    before: ['The pool is open 8:00 AM to 8:00 PM.', 'No glass near the pool.'],
    after: ['The pool is open 8:00 AM to 7:00 PM.', 'No glass at the pool.'],
    now: [parseRules(edited).rules.find(r => r.section === 'Pool')!.text] }])
  const late = changes(page, parseRules(pine.replace('$50', '$55')))
  assert.match(messageFor(page.title, late), /Now: Late check-out is not available .* On Friday and Saturday .*\$55/)
})

test('only a clear subject or a whole section narrows the audience', () => {
  const all = changes(empty, page)
  for (const [start, who] of [
    ['Smoking is allowed only in the marked area behind the parking lot', 'everyone'],
    ['Bags go to the shed by the parking lot', 'everyone'], ['Guests under 18', 'children'],
    ['Children under 12', 'children'], ['Check-in is from', 'arriving'], ['Each unit includes', 'car'],
    ['Do not park', 'car'], ['Cats and other animals', 'pet'], ['Dogs up to', 'pet']
  ] as const) assert.equal(all.find(c => c.after.some(s => s.startsWith(start)))?.who, who, start)
  for (const [text, section, who] of [
    ['Keep the gate closed.', 'Pets', 'pet'], ['Get a permit.', 'Garage', 'car'],
    ['Pets are welcome.', 'Smoking and pets', 'pet'], ['No smoking.', 'Smoking and pets', 'everyone'],
    ['Vehicles taller than 2 m cannot enter.', 'Access', 'car'], ['A car parked here is towed.', 'Access', 'car'],
    ['Car park gates double as fire exits.', 'Access', 'everyone'],
    ['Check-in opens at noon.', 'Arrival', 'arriving'], ['Check-out is at noon.', 'Arrival', 'everyone']
  ] as const) assert.equal(changes(empty, { ...empty, rules: [rule(text, section)] })[0]!.who, who, text)
})

test('arrival and departure are inclusive and only a known no rules out a car, pet or children', () => {
  const stay = { arrival: '2026-12-15', departure: '2026-12-17', car: 0, pet: 0, children: 0 }
  for (const change of changes(empty, page)) {
    const { who } = change
    assert.equal(affects(change, stay, '2026-12-18'), false)
    assert.equal(affects(change, stay, stay.departure), who === 'everyone')
    assert.equal(affects(change, stay, stay.arrival), who === 'everyone' || who === 'arriving')
    for (const value of [null, 1]) assert.ok(affects(change, { ...stay, [who]: value }, stay.arrival))
  }
})
