import { readFile } from 'node:fs/promises'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib'
import { z } from 'zod'
import { readImage, InvalidMedia } from './images.js'
import type { ObjectStore } from './objects.js'

const size = z.number().positive().max(2400)
const coordinate = z.number().min(0).max(2400)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const point = { x: coordinate, y: coordinate }
const area = { ...point, width: size, height: size }
const element = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('box'), ...area, color }),
  z.strictObject({
    kind: z.literal('text'),
    ...point,
    value: z.string().max(3000),
    size: z.number().min(4).max(200),
    color,
    bold: z.boolean().optional(),
    width: size.optional(),
    lines: z.number().int().min(1).max(50).optional(),
  }),
  z.strictObject({
    kind: z.literal('image'),
    ...area,
    key: z.string().regex(/^processed\/[a-f0-9]{64}\.jpg$/),
    fit: z.enum(['cover', 'contain']).default('contain'),
  }),
])
export const documentInput = z
  .strictObject({
    title: z.string().max(256),
    author: z.string().max(200).optional(),
    pages: z
      .array(z.strictObject({ width: size, height: size, elements: z.array(element).max(128) }))
      .min(1)
      .max(64),
  })
  .refine((value) => {
    const items = value.pages.flatMap((p) => p.elements)
    return (
      items.length <= 1400 &&
      items.filter((i) => i.kind === 'image').length <= 64 &&
      items.reduce((n, i) => n + (i.kind === 'text' ? i.value.length : 0), 0) <= 60_000
    )
  })

function ink(hex: string) {
  const b = Buffer.from(hex.slice(1), 'hex')
  return rgb(b[0]! / 255, b[1]! / 255, b[2]! / 255)
}

async function embed(doc: PDFDocument, weight: number) {
  const file = import.meta.resolve('@fontsource/noto-sans/files/noto-sans-latin-' + weight + '-normal.woff')
  return doc.embedFont(await readFile(new URL(file)), { subset: true })
}

function wrapped(value: string, font: PDFFont, size: number, width: number, limit: number) {
  const result: string[] = []
  let line = ''
  for (const word of value.replace(/\p{Cc}/gu, ' ').split(/\s+/)) {
    const candidate = line ? line + ' ' + word : word
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate
      continue
    }
    if (line) result.push(line)
    line = ''
    if (result.length >= limit) break
    for (const letter of word) {
      if (font.widthOfTextAtSize(line + letter, size) > width) {
        if (!line) break
        result.push(line)
        line = ''
        if (result.length >= limit) break
      }
      line += letter
    }
    if (result.length >= limit) break
  }
  if (line && result.length < limit) result.push(line)
  return result
}
export async function document(objects: ObjectStore, input: z.output<typeof documentInput>) {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle(input.title)
  doc.setAuthor(input.author ?? '')
  doc.setCreationDate(new Date(0))
  doc.setModificationDate(new Date(0))
  // Registration order determines the PDF object IDs.
  const regular = await embed(doc, 400)
  const strong = await embed(doc, 700)
  let used = 0
  for (const sheet of input.pages) {
    const page = doc.addPage([sheet.width, sheet.height])
    for (const item of sheet.elements) {
      const x = item.x
      const top = sheet.height - item.y
      if (item.kind === 'text') {
        const font = item.bold ? strong : regular
        const lines = wrapped(item.value, font, item.size, item.width ?? sheet.width - x, item.lines ?? 1)
        lines.forEach((value, i) =>
          page.drawText(value, {
            font,
            size: item.size,
            x,
            y: top - item.size * (1 + 1.25 * i),
            color: ink(item.color),
          }),
        )
        continue
      }
      const frame = { x, y: top - item.height, width: item.width, height: item.height }
      if (item.kind === 'box') {
        page.drawRectangle({ ...frame, color: ink(item.color) })
        continue
      }
      const photo = await readImage(objects, item.key)
      const scale = Math.min(2, 1800 / Math.max(item.width, item.height))
      const data = await photo
        .resize(Math.max(1, Math.round(item.width * scale)), Math.max(1, Math.round(item.height * scale)), {
          fit: item.fit,
          background: '#ffffff',
        })
        .jpeg({ quality: 84 })
        .toBuffer()
        .catch(() => {
          throw new InvalidMedia()
        })
      used += data.length
      if (used > 24 * 1024 * 1024) throw new RangeError()
      page.drawImage(await doc.embedJpg(data), frame)
    }
  }
  const data = await doc.save()
  if (data.length > 32 * 1024 * 1024) throw new RangeError()
  return data
}
