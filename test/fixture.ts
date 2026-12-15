import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { buildApp } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { openDb } from '../src/db.ts'

export const staff = { authorization: 'Bearer test-staff' }
export const buildings = ['harbor-lofts', 'pine-court']
export async function setup(t: TestContext, useModel = false) {
  const state = { mode: 'good', rules: 'live', calls: [] as { messages: { content: string }[],
    response_format: { json_schema: { strict: boolean, schema: { additionalProperties: boolean } } } }[] }
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      if (state.rules === 'fail once') {
        state.rules = 'live'
        return res.writeHead(503).end()
      }
      if (state.rules === 'offline') return res.writeHead(503).end()
      if (state.rules === 'large') return res.end('ü'.repeat(110000))
      if (state.rules === 'html') return res.end('   <!DOCTYPE html>')
      if (state.rules === 'few') return res.end('# Test\n## Here\n' + '- No smoking.\n'.repeat(5))
      return res.end(readFileSync('house-rules/house-rules-' + req.url!.slice(1) + '.md'))
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    state.calls.push(body)
    const check = body.response_format.json_schema.name === 'check'
    const mode = state.mode
    if (mode === 'hang') { res.write('{"choices":'); return }
    if (mode === '429') return res.writeHead(429, { 'Retry-After': '0' }).end()
    if (mode === '400' || mode === '401') return res.writeHead(Number(mode)).end('private response')
    if (mode === '500' || (check && mode === 'down')) return res.writeHead(500).end()
    const time = body.messages[1].content.includes('opens at 4:00 PM') ? '4 PM' : '3 PM'
    const good = { ruleIds: ['R1'], prompt: 'When does check-in start?', options: [time, '5 PM', '6 PM', '7 PM'], correct: [0] }
    const verdict = { question: 0, assumes: 'Check-in has a start time', supported: mode !== 'unsupported', correct: [mode === 'disagree' ? 1 : 0] }
    const questions = check ? (mode === 'missing' ? [] : [verdict]) : mode === 'mixed' ? [null, good] : [good]
    const content = mode === 'malformed' ? '{]' : JSON.stringify({ questions })
    res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 30, completion_tokens: 14 } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const url = 'http://127.0.0.1:' + address.port
  const dir = mkdtempSync(join(tmpdir(), 'quiz-'))
  const config = readConfig({
    HOUSE_RULES_URLS: buildings.map(b => b + '=' + url + '/' + b).join(','),
    LLM_BASE_URL: url, LLM_TIMEOUT_MS: '200', STAFF_TOKEN: 'test-staff',
    LLM_API_KEY: useModel ? 'stub' : '', DATABASE_PATH: join(dir, 'test.db')
  })
  function open() {
    const db = openDb(config.DATABASE_PATH)
    const app = buildApp({ config, db })
    app.addHook('onClose', async () => db.close())
    return { app, db }
  }
  const fixture = { ...open(), state, config, async reopen() {
    await fixture.app.close()
    Object.assign(fixture, open())
  } }
  t.after(async () => {
    await fixture.app.close()
    server.close()
    server.closeAllConnections()
    rmSync(dir, { recursive: true })
  })
  return fixture
}
