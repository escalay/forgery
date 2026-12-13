import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import sharp from 'sharp'
import { application } from '../src/app.js'
import { memoryObjects } from '../src/objects.js'
const token = 'test'.repeat(10)
function fixture() {
  const objects = memoryObjects()
  const app = application({ objects, token, concurrency: 1 })
  const post = (path: string, data: unknown, credential = token) =>
    app.request('/v1/' + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
  return { post, objects, app }
}
describe('private rendering', () => {
  it('decodes an upload, strips metadata and embeds the resulting object in a PDF', async () => {
    const { post, objects } = fixture()
    const key = 'incoming/test'
    await objects.put(
      key,
      await sharp({ create: { width: 80, height: 40, channels: 3, background: '#124ac3' } })
        .withMetadata()
        .png()
        .toBuffer(),
      'image/png',
    )
    const response = await post('images', { key, width: 40 })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.palette).toHaveLength(1)
    const image = (await objects.get(result.key, 100000))!
    expect(await sharp(image).metadata()).toMatchObject({ width: 40, height: 20, format: 'jpeg' })
    expect((await sharp(image).metadata()).exif).toBeUndefined()
    const layout = {
      title: 'Review',
      pages: [
        {
          width: 640,
          height: 380,
          elements: [
            { kind: 'box', x: 10, y: 15, width: 620, height: 100, color: '#000000' },
            { kind: 'text', x: 15, y: 25, value: 'Café review', size: 21, color: '#ffffff', bold: true },
            { kind: 'image', x: 40, y: 140, width: 300, height: 180, key: result.key },
          ],
        },
      ],
    }
    const pdf = await post('documents', layout)
    expect(pdf.status).toBe(200)
    const file = await pdf.json()
    const doc = await PDFDocument.load((await objects.get(file.key, 100000))!)
    expect(doc.getPage(0).getSize()).toEqual({ width: 640, height: 380 })
    expect(doc.getTitle()).toBe('Review')
    expect(await (await post('documents', layout)).json()).toEqual(file)
  })
  it('rejects invalid credentials, links, traversal, extra fields, oversized bodies and malformed images', async () => {
    const { post, objects, app } = fixture()
    expect((await app.request('/api/health')).status).toBe(200)
    expect((await post('images', {}, 'x'.repeat(token.length))).status).toBe(401)
    for (const body of [
      { key: 'https://example.com' },
      { key: 'incoming/..' },
      { key: 'incoming/a', other: 1 },
      { key: 'incoming/a', width: 4097 },
    ])
      expect((await post('images', body)).status).toBe(400)
    expect((await post('images', { key: 'a'.repeat(1024 * 1024) })).status).toBe(413)
    const key = 'incoming/a'
    expect((await post('images', { key })).status).toBe(404)
    await objects.put(key, new TextEncoder().encode('<svg/>'), 'image/svg+xml')
    expect((await post('images', { key })).status).toBe(422)
    await objects.put(key, new Uint8Array(8 * 1024 * 1024 + 1), 'image/png')
    expect((await post('images', { key })).status).toBe(413)
  })
  it('bounds concurrent work and does not leak storage errors', async () => {
    const { post, objects } = fixture()
    const { promise, resolve } = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    objects.get = async () => {
      started.resolve()
      await promise
      throw new Error('sensitive')
    }
    const first = post('images', { key: 'incoming/a' })
    await started.promise
    const other = await post('images', { key: 'incoming/b' })
    expect(other.status).toBe(429)
    resolve()
    const failed = await first
    expect(failed.status).toBe(502)
    expect(await failed.text()).not.toContain('sensitive')
  })
})
