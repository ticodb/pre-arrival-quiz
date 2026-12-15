import { createHash } from 'node:crypto'

export type Options = [string, string, string, string]
export type Question = {
  type: 'single' | 'multiple'
  prompt: string
  options: Options
  correct: number[]
  section: string
  rules: string[]
  risk: number
  origin: 'llm' | 'rules'
}

export function riskOf(section: string, rules: string[]) {
  const text = rules.join(' ')
  const risk = /ends? the stay|refund|towed|ticketed|\bfire\b|emergency/i.test(text) ? 3
    : /[$€£]|charged|\bfees?\b/i.test(text) ? 2 : 1
  return risk + Number(/parking|\bcars?\b|noise|quiet|check[ -]?in|arrival|deposit|money/i.test(section))
}

export function shuffleOptions(q: Question): Question {
  const entries = q.options.map((text, i) => ({
    text, correct: q.correct.includes(i), hash: createHash('sha256').update(q.prompt + text).digest('hex')
  })).sort((a, b) => a.hash.localeCompare(b.hash))
  return { ...q, options: entries.map(e => e.text) as Options, correct: entries.flatMap((e, i) => e.correct ? [i] : []) }
}

export function pickQuestions(bank: Question[], length: number) {
  const ranked = bank.slice().sort((a, b) => a.origin === b.origin ? b.risk - a.risk : a.origin === 'llm' ? -1 : 1)
  const chosen: Question[] = []
  const used = new Set<string>()
  const multiple = ranked.find(q => q.type === 'multiple')
  for (const uniqueSections of [true, false]) {
    for (const q of multiple ? [multiple, ...ranked] : ranked) {
      if (chosen.length === length) break
      if (uniqueSections && chosen.some(other => other.section === q.section)) continue
      if (q.rules.some(r => used.has(r))) continue
      chosen.push(q)
      q.rules.forEach(r => used.add(r))
    }
  }
  // Later questions weigh more, so the rules that cost a guest most go last.
  return chosen.sort((a, b) => a.risk - b.risk)
}
