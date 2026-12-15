// Sends planted questions through the real gates and the real checker model.
// Needs LLM_API_KEY. Usage: npm run eval -- 3   (runs per question, default 1)
import { readFileSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { check } from '../src/check.ts'
import { readConfig } from '../src/config.ts'
import { checkCandidate, type Rejection } from '../src/gates.ts'
import type { Question } from '../src/questions.ts'
import { parseRules } from '../src/rules.ts'

type Planted = { expect: 'keep' | 'reject', why?: string, prompt: string }
const planted: Record<string, Planted[]> = JSON.parse(readFileSync('eval/planted.json', 'utf8'))
const config = readConfig(process.env)
if (!config.LLM_API_KEY) throw new Error('Set LLM_API_KEY to run the eval.')

let wrong = 0, total = 0
for (let run = 1; run <= Number(process.argv[2] ?? 1); run++) {
  for (const [building, cases] of Object.entries(planted)) {
    // The free tier allows 8,000 tokens a minute per model.
    if (total) await pause(35_000)
    const { rules } = parseRules(readFileSync(`house-rules/house-rules-${building}.md`, 'utf8'))
    const rejected: Rejection[] = [], survivors: Question[] = []
    for (const { expect, why, ...candidate } of cases) {
      const result = checkCandidate(candidate, rules)
      if (result.ok) survivors.push(result.question)
      else rejected.push({ ...result, reason: 'gate: ' + result.reason })
    }
    const { accepted } = await check(config, rules, survivors, rejected)
    for (const { expect, prompt } of cases) {
      const kept = accepted.some(q => q.prompt === prompt)
      const ok = kept === (expect === 'keep')
      total++
      if (!ok) wrong++
      console.log(ok ? 'ok   ' : 'WRONG', building, '|', prompt, '|', kept ? 'kept' : rejected.find(r => r.prompt === prompt)?.reason)
    }
  }
}
console.log(`${total - wrong} of ${total} planted questions handled correctly by ${config.LLM_CHECK_MODEL}`)
process.exitCode = wrong ? 1 : 0
