import { readFileSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { readConfig } from '../src/config.ts'
import { checkWording } from '../src/wording.ts'

const pairs: { before: string, after: string, same: boolean }[] = JSON.parse(readFileSync('eval/wording.json', 'utf8'))
const config = readConfig({ HOUSE_RULES_URLS: 'eval=http://localhost', ...process.env, STAFF_TOKEN: 'unused' })
if (!config.LLM_API_KEY) throw new Error('Set LLM_API_KEY to run the eval.')

let wrong = 0, total = 0
for (let run = 1; run <= Number(process.argv[2] ?? 1); run++) {
  if (total) await pause(35_000)
  const answers = await checkWording(config, pairs)
  pairs.forEach(({ before, after, same }, i) => {
    const ok = answers[i] === same
    total++
    if (!ok) wrong++
    console.log(ok ? 'ok   ' : 'WRONG', before, '|', after, '| same:', answers[i] ?? 'missing')
  })
}
console.log(`${total - wrong} of ${total} planted pairs handled correctly by ${config.LLM_CHECK_MODEL}`)
process.exitCode = wrong ? 1 : 0
