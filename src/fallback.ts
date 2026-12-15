import { factsIn, minutes, money, number, time, words } from './facts.ts'
import { riskOf, shuffleOptions, type Options, type Question } from './questions.ts'
import type { Page } from './rules.ts'

const range = time + String.raw`\s*(?:to|and|[-–])\s*` + time
const quantity = number + String.raw`\s+(?:[a-z]+\s+){0,2}(?:hours?|days?|minutes?|weeks?|nights?|months?|years?|spots?|spaces?|complaints?|keys?|bins?|guests?|people|cars?|pets?|kg|m|ft)\b`

function shift(clock: string, hours: number) {
  const total = (minutes(clock) + hours * 60) % 1440
  const hour = Math.floor(total / 60)
  const suffix = clock.includes(':') ? ':' + String(total % 60).padStart(2, '0') : ''
  if (/[ap]m/i.test(clock)) return (hour % 12 || 12) + suffix + (hour < 12 ? ' AM' : ' PM')
  return String(hour).padStart(2, '0') + suffix
}

// Wrong values must really be wrong. "Taller than 2.1 m does not fit" is also true when the limit is 2.0 m,
// so limits that work in one direction only move the other way.
function alternatives(value: string, prefix: string) {
  const offsets = [1, 2, 3, 4, 5, 6, 7, 8]
  if (/:|[ap]m\b/i.test(value)) {
    const deltas = /(?:after|past) $/i.test(prefix) ? [-1, -2, -3, -4] : [1, -1, 2, -2, 3, -3, 4]
    return deltas.map(n => value.replace(new RegExp(time, 'gi'), clock => shift(clock, n)))
  }
  if (/^[$€£]/.test(value)) {
    const amount = Number(value.slice(1).replace(/,/g, ''))
    return [0.5, 1.5, 2, 3, 4].map(scale => value[0] + (amount * scale).toFixed(Number.isInteger(amount * scale) ? 0 : 2))
  }
  const token = value.split(' ')[0]!
  const count = words.includes(token.toLowerCase()) ? words.indexOf(token.toLowerCase()) : Number(token)
  const unit = value.slice(token.length)
  return offsets.map(i => {
    const changed = /taller than $/i.test(prefix) ? count - i / 10 : count + i
    let label = words.includes(token.toLowerCase()) ? words[changed] ?? String(changed)
      : changed.toFixed(token.split('.')[1]?.length ?? 0)
    if (/^[A-Z]/.test(token!)) label = label[0]!.toUpperCase() + label.slice(1)
    return label + (count === 1 && !/ (kg|m|ft|people)$/i.test(unit) ? unit + 's' : unit)
  })
}

export function fallback({ title, rules }: Page, accepted: Question[] = []) {
  const bank: Question[] = []
  const statements = []
  for (const rule of rules) {
    const facts = factsIn(rule.text)
    for (const sentence of rule.text.split(/(?<=[.!?])\s+/)) {
      // Skip sentences that only make sense after the one before them.
      if (sentence.length > 220 || sentence.split(/\s+/).length < 5 ||
        /^(it|this|that|they|the second)\b|before that|it can be|24 hours a day|^Instead,|^After [0-9]/i.test(sentence)) continue
      const value = [money, range, time, quantity].map(pattern => new RegExp(pattern, 'i').exec(sentence)?.[0]).find(Boolean)
      if (!value) continue
      const wrong = alternatives(value, sentence.slice(0, sentence.indexOf(value))).filter(v => ![...factsIn(v)].some(f => facts.has(f))).slice(0, 3)
      if (new Set(wrong).size !== 3) continue
      const section = rule.section
      bank.push(shuffleOptions({
        type: 'single', section, origin: 'rules', risk: riskOf(section, [rule.text]), rules: [rule.text],
        prompt: `Complete the rule: "${sentence.replace(value, '____')}"`,
        options: [value, ...wrong] as Options, correct: [0]
      }))
      statements.push({ sentence, changed: sentence.replace(value, wrong[0]!), rule })
    }
  }

  // Use short, independent statements so the four choices fit on a phone.
  const short = statements.sort((a, b) => a.sentence.length - b.sentence.length)
    .filter((s, i, all) => all.findIndex(t => t.rule === s.rule) === i)
  // Four distinct sources for a multiple must still leave room for four singles.
  if (short.length >= 8) {
    // The multiple is picked first. Avoid crowding out a checked question on the same rule.
    const covered = new Set(accepted.flatMap(q => q.rules))
    const unused = short.filter(s => !covered.has(s.rule.text))
    const group = (unused.length >= 4 ? unused : short).slice(0, 4)
    const texts = group.map(s => s.rule.text)
    bank.push(shuffleOptions({
      type: 'multiple', origin: 'rules', section: 'House rules', risk: riskOf('House rules', texts), rules: texts,
      prompt: `Which of these match the house rules at ${title}?`,
      options: group.map((s, i) => i < 2 ? s.sentence : s.changed) as Options, correct: [0, 1]
    }))
  }
  return bank
}
