import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Fastify from 'fastify'
import { z } from 'zod'
import { attempts } from './attempts.ts'
import type { Config } from './config.ts'
import { AppError, type Db } from './db.ts'
import { current, publisher, quizView } from './quizzes.ts'
import { guestResults, missedQuestions } from './reports.ts'
import { updates } from './updates.ts'

const id = z.object({ id: z.string() })
const building = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const location = z.strictObject({ building })
const reservation = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/)
const flag = z.boolean().optional().transform(value => value === undefined ? null : Number(value))
const stay = z.strictObject({ arrival: z.iso.date(), departure: z.iso.date(), car: flag, pet: flag, children: flag })
  .refine(s => s.arrival <= s.departure)
const digest = (text: string) => createHash('sha256').update(text).digest()

export function buildApp({ config, db }: { config: Config, db: Db }) {
  const headers = { 'Content-Security-Policy': "default-src 'self'", 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' }
  const app = Fastify({
    logger: false, bodyLimit: 8192,
    frameworkErrors(error, _, reply) {
      reply.raw.writeHead(error.statusCode ?? 400, { ...headers, 'Content-Type': 'application/json' })
      reply.raw.end(JSON.stringify({ error: { code: 'bad_request', message: 'Invalid request.' } }))
    }
  })
  const publishQuiz = publisher(config, db)
  const { startAttempt, getAttempt, answer, retake } = attempts(config, db)
  const messages = updates(config, db)
  const buildings = [...config.HOUSE_RULES_URLS.keys()]
  function known(params: unknown) {
    const name = location.parse(params).building
    if (!config.HOUSE_RULES_URLS.has(name)) throw new AppError(404, 'unknown_building', 'Building not found.')
    return name
  }

  app.addHook('onRequest', async (_, reply) => {
    reply.headers(headers)
  })
  app.setNotFoundHandler(() => { throw new AppError(404, 'not_found', 'Page not found.') })
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof AppError)
      return reply.code(error.status).send({ error: { code: error.code, message: error.message } })
    if (error instanceof z.ZodError)
      return reply.code(422).send({ error: { code: 'invalid_input', message: 'Check the information you entered.' } })
    if (error instanceof Error && 'statusCode' in error && Number(error.statusCode) < 500)
      return reply.code(Number(error.statusCode)).send({ error: { code: 'bad_request', message: 'Invalid request.' } })
    // The route pattern, not the URL: attempt links are private.
    console.error(JSON.stringify({ route: req.routeOptions.url, error: error instanceof Error ? error.stack : String(error) }))
    return reply.code(500).send({ error: { code: 'internal', message: 'We could not process your request.' } })
  })

  app.get('/healthz', () => ({ ok: true }))
  app.get('/api/attempts/:id', req => getAttempt(id.parse(req.params).id))
  app.put('/api/attempts/:id/answers/:questionId', req => {
    const params = id.extend({ questionId: z.string() }).parse(req.params)
    const body = z.strictObject({ selected: z.array(z.string()) }).parse(req.body)
    return answer(params.id, params.questionId, body.selected)
  })
  app.post('/api/attempts/:id/retake', req => {
    z.strictObject({}).optional().parse(req.body)
    return retake(id.parse(req.params).id)
  })

  app.register(async staff => {
    const expected = digest('Bearer ' + config.STAFF_TOKEN)
    staff.addHook('onRequest', async req => {
      if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected))
        throw new AppError(401, 'unauthorized', 'Enter a valid staff token.')
    })
    staff.get('/api/buildings', () => buildings.map(slug => ({ slug, title: current(db, slug)?.title ?? slug })))
    staff.post('/api/buildings/:building/quizzes', async (req, reply) => {
      const body = z.strictObject({ force: z.boolean().optional() }).optional().parse(req.body)
      const result = await publishQuiz(known(req.params), body)
      return reply.code(result.created ? 201 : 200).send(result.quiz)
    })
    staff.get('/api/buildings/:building/quiz', req => quizView(db, known(req.params)))
    staff.get('/api/buildings/:building/results', req => guestResults(db, known(req.params)))
    staff.get('/api/buildings/:building/missed-questions', req => missedQuestions(db, known(req.params)))
    staff.put('/api/buildings/:building/stays/:reservation', req => {
      const params = location.extend({ reservation }).parse(req.params)
      const name = known({ building: params.building })
      const { arrival, departure, car, pet, children } = stay.parse(req.body)
      db.prepare('INSERT OR REPLACE INTO stays VALUES(?,?,?,?,?,?,?)')
        .run(name, params.reservation, arrival, departure, car, pet, children)
      return { reservation: params.reservation, arrival, departure }
    })
    staff.post('/api/buildings/:building/updates', async req => {
      const name = known(req.params)
      await publishQuiz(name)
      return messages.prepare(name)
    })
    staff.get('/api/buildings/:building/updates', req => messages.list(known(req.params)))
    staff.post('/api/updates/:id/sent', req => messages.markSent(id.parse(req.params).id))
    staff.post('/api/attempts', async (req, reply) => {
      const body = location.extend({ reservation }).parse(req.body)
      const name = known({ building: body.building })
      if (!current(db, name)) await publishQuiz(name)
      const attempt = startAttempt(name, body.reservation)
      return reply.code(attempt.created ? 201 : 200).send({
        attemptId: attempt.id, url: config.PUBLIC_URL + '/q/' + attempt.id
      })
    })
  })

  const file = (name: string) => readFileSync(new URL('../public/' + name, import.meta.url))
  app.get('/q/:attemptId', (_, reply) => reply.type('text/html').send(file('guest.html')))
  app.get('/favicon.ico', (_, reply) => reply.type('image/x-icon').send(file('favicon.ico')))
  app.get('/desk', (_, reply) => reply.type('text/html').send(file('desk.html')))
  for (const name of ['guest.js', 'desk.js', 'shared.js', 'symbols.js', 'style.css'])
    app.get('/' + name, (_, reply) => reply.type(name.endsWith('css') ? 'text/css' : 'text/javascript').send(file(name)))
  for (const [name, type] of Object.entries({
    'fonts/jost.woff2': 'font/woff2', 'fonts/hanken-grotesk.woff2': 'font/woff2',
    'plaster.webp': 'image/webp', 'brush.webp': 'image/webp', 'light.svg': 'image/svg+xml'
  })) {
    app.get('/' + name, (_, reply) => reply.header('Cache-Control', 'public, max-age=86400').type(type).send(file(name)))
  }
  return app
}
