import sharp from 'sharp'
import { z } from 'zod'
import type { ObjectStore } from './objects.js'

const edge = z.number().int().min(1).max(4096)
export const imageInput = z.strictObject({
  key: z.string().regex(/^incoming\/[a-zA-Z0-9_-]{1,128}(?:\.(?:png|webp|jpg|jpeg))?$/),
  width: edge.default(1800),
  height: edge.default(1800),
  fit: z.enum(['cover', 'inside']).default('inside'),
  quality: z.number().int().min(20).max(95).default(85),
})
export class InvalidMedia extends Error {}
export class NotFound extends Error {}
export async function readImage(objects: ObjectStore, key: string) {
  const source = await objects.get(key, 8 * 1024 * 1024)
  if (!source) throw new NotFound()
  const b = Buffer.from(source)
  if (!(
    (b.readUInt8(0) === 255 && b[1] === 216 && b[2] === 255) ||
    b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ||
    (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP')
  ))
    throw new InvalidMedia()
  const input = sharp(b, { limitInputPixels: 16_000_000, failOn: 'error' })
  const info = await input.metadata().catch(() => {
    throw new InvalidMedia()
  })
  if (!['jpeg', 'webp', 'png'].includes(info.format) || (info.pages ?? 1) > 1) throw new InvalidMedia()
  return input.autoOrient().flatten({ background: 'white' }).toColourspace('srgb')
}

async function palette(jpeg: Buffer) {
  const pixels = await sharp(jpeg).resize(48, 48, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const counts = new Map<number, number>()
  for (let i = 0; i < pixels.length; i += 3) {
    const color = (pixels.readUIntBE(i, 3) & 0xf0f0f0) | 0x080808
    counts.set(color, (counts.get(color) ?? 0) + 1)
  }
  const picked: number[] = []
  for (const [color] of [...counts].sort((a, b) => b[1] - a[1])) {
    if (
      picked.every(
        (c) => [0, 8, 16].reduce((d, shift) => d + (((c >> shift) & 255) - ((color >> shift) & 255)) ** 2, 0) > 38 ** 2,
      )
    )
      picked.push(color)
    if (picked.length === 5) break
  }
  return picked.map((color) => '#' + color.toString(16).padStart(6, '0'))
}

export async function image(objects: ObjectStore, input: z.output<typeof imageInput>) {
  const source = await readImage(objects, input.key)
  const data = await source
    .resize({ width: input.width, height: input.height, fit: input.fit, withoutEnlargement: true })
    .jpeg({ quality: input.quality, mozjpeg: true })
    .toBuffer()
    .catch(() => {
      throw new InvalidMedia()
    })
  return { data, palette: await palette(data) }
}
