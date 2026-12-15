import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'
import type { Config } from './config.ts'

export class LlmError extends Error {}
export type Stats = { model: string, ms: number, promptTokens: number, completionTokens: number, tries: number }
const envelope = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).partial().optional()
})

export async function askForJson(config: Config, request: {
  model: string, schemaName: string, list?: string, schema: z.ZodType, system: string, user: string, maxTokens: number
}) {
  const { model, schemaName, list = 'questions', schema, system, user, maxTokens } = request
  const started = Date.now()
  const stats: Stats = { model, ms: 0, promptTokens: 0, completionTokens: 0, tries: 0 }
  const body = JSON.stringify({
    model, temperature: 0.2, max_completion_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema: z.toJSONSchema(schema) } }
  })
  let outcome = 'ok'
  try {
    for (let tries = 1; ; tries++) {
      stats.tries = tries
      const signal = AbortSignal.timeout(config.LLM_TIMEOUT_MS)
      let delay = 200
      try {
        const res = await fetch(config.LLM_BASE_URL.replace(/\/$/, '') + '/chat/completions', {
          method: 'POST', signal, body,
          headers: { Authorization: 'Bearer ' + config.LLM_API_KEY, 'Content-Type': 'application/json' }
        })
        if (!res.ok) {
          await res.body?.cancel()
          outcome = 'HTTP ' + res.status
          // Groq answers 400 when the model's output breaks the schema, so 400 is worth one retry.
          if (![400, 429].includes(res.status) && res.status < 500) throw new LlmError(outcome)
          const retry = res.headers.get('Retry-After')
          if (retry) {
            const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
            if (Number.isFinite(ms)) delay = Math.min(30_000, ms)
          }
          // Free tiers refill over a minute and Retry-After is often too short. Only staff wait here, never a guest.
          if (res.status === 429) delay = Math.max(delay, config.LLM_TIMEOUT_MS / 2)
        } else {
          const data = envelope.parse(await res.json())
          stats.promptTokens += data.usage?.prompt_tokens ?? 0
          stats.completionTokens += data.usage?.completion_tokens ?? 0
          const content = JSON.parse(data.choices[0]!.message.content)
          // Keep good items even if the provider violates its strict schema on one item.
          const items = z.object({ [list]: z.array(z.unknown()) }).parse(content)[list]!
          outcome = 'ok'
          return { items, stats }
        }
      } catch (error) {
        if (error instanceof LlmError) throw error
        outcome = signal.aborted ? 'timeout' : error instanceof TypeError ? 'network error' : 'invalid JSON response'
      }
      // A rate limit says when to come back, so it gets more tries than a failure does.
      if (tries >= (outcome === 'HTTP 429' ? 5 : 2)) throw new LlmError(outcome)
      await pause(Math.max(0, delay))
    }
  } finally {
    stats.ms = Date.now() - started
    console.log(JSON.stringify({ ...stats, outcome }))
  }
}
