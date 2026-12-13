import { createHash, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ObjectStore } from './objects.js'
import { image, imageInput, InvalidMedia, NotFound } from './images.js'
import { document, documentInput } from './documents.js'

export function application({
  objects,
  token,
  concurrency = 2,
}: {
  objects: ObjectStore
  token: string
  concurrency?: number
}) {
  if (!/^[!-~]{32,512}$/.test(token) || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8)
    throw new Error('Invalid FORGERY_TOKEN or concurrency')
  const app = new Hono()
  let active = 0
  const expected = Buffer.from('Bearer ' + token)
  app.get('/api/health', (c) => c.json({ ok: true, service: 'forgery', api: 1 }))
  app.use('/v1/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    const actual = Buffer.from(c.req.header('authorization') ?? '')
    if (actual.length !== expected.length || !timingSafeEqual(expected, actual))
      return c.json({ error: 'unauthorized' }, 401)
    if (c.req.header('content-type')?.split(';')[0] !== 'application/json')
      return c.json({ error: 'expected_json' }, 415)
    if (active >= concurrency) {
      c.header('Retry-After', '5')
      return c.json({ error: 'busy' }, 429)
    }
    active++
    try {
      await next()
    } finally {
      active--
    }
  })
  app.use('/v1/*', bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ error: 'too_large' }, 413) }))
  async function save(data: Uint8Array, ext: 'jpg' | 'pdf') {
    const sha256 = createHash('sha256').update(data).digest('hex')
    const key = 'processed/' + sha256 + '.' + ext
    await objects.put(key, data, ext === 'jpg' ? 'image/jpeg' : 'application/pdf')
    return { key, sha256, bytes: data.byteLength }
  }
  app.post('/v1/images', async (c) => {
    const input = imageInput.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ error: 'invalid_image_request' }, 400)
    const { data, palette } = await image(objects, input.data)
    return c.json({ ...(await save(data, 'jpg')), palette })
  })
  app.post('/v1/documents', async (c) => {
    const input = documentInput.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ error: 'invalid_document_request' }, 400)
    return c.json(await save(await document(objects, input.data), 'pdf'))
  })
  app.onError((error, c) => {
    if (error instanceof NotFound) return c.json({ error: 'missing_object' }, 404)
    if (error instanceof InvalidMedia) return c.json({ error: 'invalid_media' }, 422)
    if (error instanceof RangeError) return c.json({ error: 'too_large' }, 413)
    return c.json({ error: 'processing_failed' }, 502)
  })
  return app
}
