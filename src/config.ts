import { z } from 'zod'

const http = z.url({ protocol: /^https?$/ }).refine(url => /^https?:\/\/[^/\s]+/i.test(url))
const sources = z.string().transform((list, ctx) => {
  const urls = new Map<string, string>()
  for (const entry of list.split(',')) {
    const [, slug, url] = /^([a-z0-9]+(?:-[a-z0-9]+)*)=(.+)$/.exec(entry.trim()) ?? []
    if (!slug || !url || !http.safeParse(url).success || urls.has(slug)) {
      ctx.addIssue({ code: 'custom', message: 'Expected unique slug=http(s)://url entries separated by commas' })
      return z.NEVER
    }
    urls.set(slug, url)
  }
  return urls
})
const schema = z.object({
  HOUSE_RULES_URLS: sources,
  LLM_BASE_URL: http.default('https://api.groq.com/openai/v1'),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().default('openai/gpt-oss-120b'),
  LLM_CHECK_MODEL: z.string().default('openai/gpt-oss-120b'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().max(2147483647).default(20000),
  STAFF_TOKEN: z.string().optional(),
  NODE_ENV: z.string().optional(),
  QUIZ_LENGTH: z.coerce.number().int().min(5).max(8).default(6),
  PASS_MARK: z.coerce.number().min(0).max(4).default(3),
  DATABASE_PATH: z.string().default('./data/quiz.db'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_URL: http.optional()
})

export function readConfig(env: NodeJS.ProcessEnv) {
  const values = Object.fromEntries(Object.keys(schema.shape).map(k => [k, env[k]?.trim() || undefined]))
  const result = schema.safeParse(values)
  if (!result.success) throw new Error(z.prettifyError(result.error))
  const c = result.data
  if (!c.STAFF_TOKEN && c.NODE_ENV === 'production') throw new Error('STAFF_TOKEN is required in production')
  const STAFF_TOKEN = c.STAFF_TOKEN ?? crypto.randomUUID()
  if (!c.STAFF_TOKEN) console.log('Temporary staff token:', STAFF_TOKEN)
  return { ...c, STAFF_TOKEN, PUBLIC_URL: c.PUBLIC_URL?.replace(/\/$/, '') ?? `http://localhost:${c.PORT}` }
}
export type Config = ReturnType<typeof readConfig>
