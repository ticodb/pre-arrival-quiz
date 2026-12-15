import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readConfig } from '../src/config.ts'
import { factsIn } from '../src/facts.ts'
import { fallback } from '../src/fallback.ts'
import { checkCandidate } from '../src/gates.ts'
import { pickQuestions, riskOf } from '../src/questions.ts'
import { parseRules } from '../src/rules.ts'
import { finalScore, pointsFor, weightAt } from '../src/scoring.ts'

const [harbor, pine] = ['harbor-lofts', 'pine-court'].map(name =>
  parseRules(readFileSync(`house-rules/house-rules-${name}.md`, 'utf8'))) as [ReturnType<typeof parseRules>, ReturnType<typeof parseRules>]

test('configuration validates URLs, limits and production token', () => {
  assert.throws(() => readConfig({}), /HOUSE_RULES_URLS/)
  for (const value of ['not-a-url', 'x=ftp://example.org', 'x=http://', 'a=http://a,a=http://b'])
    assert.throws(() => readConfig({ HOUSE_RULES_URLS: value }), /HOUSE_RULES_URLS/)
  const env = { HOUSE_RULES_URLS: 'example=https://example.com/?q=one', NODE_ENV: 'production' }
  assert.throws(() => readConfig(env), /STAFF_TOKEN/)
  const config = readConfig({ ...env, STAFF_TOKEN: 'stub', PORT: '4000', QUIZ_LENGTH: ' ' })
  assert.equal(config.PUBLIC_URL, 'http://localhost:4000')
  assert.equal(config.QUIZ_LENGTH, 6)
  assert.throws(() => readConfig({ ...env, PASS_MARK: '5' }), /PASS_MARK/)
})

test('scoring gives proportional credit and increasing weights', () => {
  assert.equal(pointsFor([1], [1]), 4)
  assert.equal(pointsFor([1], [2]), 0)
  assert.equal(pointsFor([0, 2], [2, 3]), 2)
  assert.equal(pointsFor([0, 2, 3], [2]), 4 / 3)
  assert.equal(pointsFor([0, 2, 3], [2, 3]), 8 / 3)
  const weights = [0, 1, 2].map(weightAt)
  assert.deepEqual(weights.map(n => Number(n.toFixed(2))), [1, 1.1, 1.21])
  assert.equal(finalScore([4, 0, 2], weights), 1.9396)
  for (const bound of [0, 4]) assert.equal(finalScore([bound, bound, bound], weights), bound)
})

test('wrapped bullets and paragraphs retain context, headings and no intro', () => {
  assert.equal(harbor.title, 'Harbor Lofts')
  assert.equal(harbor.rules.length, 26)
  assert.equal(pine.title, 'Pine Court Residences')
  assert.equal(pine.rules.length, 13)
  assert.match(harbor.rules[0]!.text, /at 4:00 PM.*same day/)
  assert.equal(pine.rules[0]!.section, 'Arrival')
  assert.match(pine.rules[0]!.text, /^Check-in.*no self check-in.*physical keys\.$/)
  assert.throws(() => parseRules('# Site\n## Notes\nOne paragraph.'))
})

test('facts include time only once and keep money distinct', () => {
  assert.deepEqual(factsIn('10 PM; 10:00 PM; 22:00'), new Set(['time:1320']))
  assert.deepEqual(factsIn('12 AM 12 PM'), factsIn('00:00 12:00'))
  assert.deepEqual(factsIn('two 2.0 $1,250.00'), new Set(['2', '$1250']))
  assert.deepEqual(factsIn('One twelve 2'), factsIn('1 12 two'))
})

test('individual gates reject unsupported values and invalid choices', () => {
  const rule = pine.rules.find(r => r.text.includes('not hold a deposit'))!
  const candidate = { ruleIds: [rule.id], prompt: 'What deposit is held?', options: ['No deposit', '$5', '$8', '$9'], correct: [0] }
  assert.ok(checkCandidate(candidate, pine.rules).ok)
  for (const bad of [
    { options: ['$250', '$5', '$8', '$9'] }, { options: ['47 hours', 'A', 'B', 'C'] },
    { ruleIds: ['R999'] }, { options: ['No deposit', 'NO   DEPOSIT.', 'B', 'C'] },
    { options: ['No deposit', 'All of the above', 'B', 'C'] }, { correct: [4] }, { correct: [0, 0] }, { correct: [0, 1, 2] },
    { correct: [] }, { prompt: 'a'.repeat(200) }, { options: ['A', 'B', 'C'] }
  ]) assert.equal(checkCandidate({ ...candidate, ...bad }, pine.rules).ok, false)
  assert.equal(checkCandidate(null, pine.rules).ok, false)
})

test('the rules alone give guests the check-in time at both buildings', () => {
  for (const [page, time] of [[harbor, '4:00 PM'], [pine, '3:00 PM']] as const) {
    const bank = fallback(page)
    const checkIn = bank.find(q => q.prompt.includes('Check-in'))!
    assert.equal(checkIn.options[checkIn.correct[0]!], time)
    const core = pickQuestions(bank, 6)
    assert.ok(core.some(q => q === checkIn || q.correct.some(i => q.options[i]!.startsWith('Check-in'))))
  }
})

const third = parseRules('# Lodge | Policies\n### Access\n' +
  Array.from({ length: 8 }, (_, i) => `- The room on floor ${i} closes at ${i + 1} PM.`).join('\n'))

for (const page of [harbor, pine, third]) test('deterministic options and distinct core: ' + page.title, () => {
  const bank = fallback(page)
  assert.deepEqual(bank, fallback(page))
  assert.ok(bank.length >= (page === third ? 8 : 12))
  for (const q of bank) {
    assert.equal(new Set(q.options).size, 4)
    for (const [i, value] of q.options.entries()) {
      const sentence = q.type === 'single' ? q.prompt.split('"')[1]!.replace('____', value) : value
      assert.equal(q.rules.some(r => r.includes(sentence)), q.correct.includes(i), sentence)
    }
  }
  const core = pickQuestions(bank, 6)
  assert.ok(core.length >= 5)
  assert.ok(core.some(q => q.type === 'multiple'))
  const texts = core.flatMap(q => q.rules)
  assert.equal(new Set(texts).size, texts.length)
  assert.deepEqual(core.map(q => q.risk), core.map(q => q.risk).sort())
  assert.equal(riskOf('Cars', ['You may be towed.']), 4)
})

test('a five-rule page can still publish five independent questions', () => {
  const bank = fallback({ ...third, rules: third.rules.slice(0, 5) })
  assert.equal(pickQuestions(bank, 6).length, 5)
})
