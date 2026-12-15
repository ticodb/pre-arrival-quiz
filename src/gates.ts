import { z } from 'zod'
import { factsIn } from './facts.ts'
import { riskOf, type Options, type Question } from './questions.ts'
import type { Rule } from './rules.ts'

export const indexes = z.array(z.int().min(0).max(3))
export const candidate = z.strictObject({
  ruleIds: z.array(z.string()).min(1).max(3),
  prompt: z.string().trim().min(1).max(199),
  options: z.array(z.string().trim().min(1).max(119)).length(4),
  // At most two: with three right out of four, even the worst guess would score 2.67 of 4.
  correct: indexes.min(1).max(2)
})
export type Rejection = { prompt?: string, reason: string }

export function checkCandidate(raw: unknown, rules: Rule[]):
  { ok: true, question: Question } | ({ ok: false } & Rejection) {
  const reject = (reason: string) => ({
    ok: false as const, reason, prompt: z.object({ prompt: z.string() }).safeParse(raw).data?.prompt.slice(0, 200)
  })
  const parsed = candidate.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    return reject(`${issue.path.join('.') || 'question'}: ${issue.message}`)
  }
  const { prompt, ruleIds, options, correct } = parsed.data
  const cited: Rule[] = []
  for (const id of ruleIds) {
    const rule = rules.find(r => r.id === id)
    if (!rule) return reject('Unknown rule: ' + id.slice(0, 40))
    cited.push(rule)
  }
  const normalized = options.map(s => s.toLowerCase().replace(/[\s\p{P}]/gu, ''))
  if (new Set(normalized).size !== 4) return reject('Options must be distinct')
  if (new Set(correct).size !== correct.length) return reject('Repeated answer index')
  if ([prompt, ...options].some(s => /\b(all|none)\s+of\s+the\s+above\b/i.test(s))) return reject('All or none of the above')
  const texts = cited.map(r => r.text)
  const facts = factsIn(texts.join('\n'))
  for (const i of correct) for (const fact of factsIn(options[i]!)) {
    if (!facts.has(fact)) return reject(`Option ${i + 1} has a value missing from the cited rules: ${fact}`)
  }
  const section = cited[0]!.section
  return { ok: true, question: {
    type: correct.length === 1 ? 'single' : 'multiple', prompt, options: options as Options, correct,
    section, rules: texts, risk: riskOf(section, texts), origin: 'llm'
  } }
}
