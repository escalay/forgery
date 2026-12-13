import { serve } from '@hono/node-server'
import sharp from 'sharp'
import { application } from './app.js'
import { s3Store } from './objects.js'

const settings = process.env
function required(key: string) {
  const value = settings[key]
  if (!value) throw new Error('Missing ' + key)
  return value
}
sharp.cache(false)
sharp.concurrency(1)
const objects = s3Store({
  endpoint: required('S3_ENDPOINT'),
  bucket: required('S3_BUCKET'),
  region: settings.S3_REGION,
  prefix: settings.OBJECT_PREFIX,
  accessKeyId: required('S3_ACCESS_KEY_ID'),
  secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
  sessionToken: settings.S3_SESSION_TOKEN,
})
const app = application({ objects, token: required('FORGERY_TOKEN'), concurrency: Number(settings.CONCURRENCY ?? 2) })
const server = serve({ fetch: app.fetch, port: Number(settings.PORT ?? 8080) })
if ('requestTimeout' in server) server.requestTimeout = 30000
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
