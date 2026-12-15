import { buildApp } from './app.ts'
import { readConfig } from './config.ts'
import { openDb } from './db.ts'

try {
  const config = readConfig(process.env)
  const db = openDb(config.DATABASE_PATH)
  const app = buildApp({ config, db })
  app.addHook('onClose', async () => db.close())
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => app.close())
  const address = await app.listen({ host: '0.0.0.0', port: config.PORT })
  console.log('Listening on', address)
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Could not start the server.')
  process.exitCode = 1
}
