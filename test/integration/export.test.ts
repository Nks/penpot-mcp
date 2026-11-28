/**
 * test/integration/export.test.ts
 *
 * Renders real shapes through Penpot's exporter. Needs the exporter login on top of the access
 * token (PENPOT_LOGIN_EMAIL / PENPOT_LOGIN_PASSWORD in `.env`); skips itself without it.
 */
import { describe, it, expect } from 'vitest'
import { contentTools } from '../../src/tools/content.js'
import { PenpotExporterClient } from '../../src/exporter-client.js'
import { hasPenpotCredentials, withScratchProject, callTool, TEST_TOKENS_PATH } from './helpers/scratch-project.js'

const { PENPOT_BASE_URL, PENPOT_LOGIN_EMAIL, PENPOT_LOGIN_PASSWORD } = process.env
const d = hasPenpotCredentials() && PENPOT_LOGIN_EMAIL && PENPOT_LOGIN_PASSWORD ? describe : describe.skip

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** Pixel size of a PNG, read from its IHDR chunk; fails the test if the bytes are not a PNG. */
function pngSize(data: Buffer): { width: number; height: number } {
  expect(data.subarray(0, 8).equals(PNG_MAGIC)).toBe(true)
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
}

d('exporting through Penpot\'s exporter', () => {
  it('renders one shape as PNG, PDF and SVG, and several shapes in one batch, each as its own image', async () => {
    const exporter = new PenpotExporterClient(PENPOT_BASE_URL!, {
      mode: 'password',
      email: PENPOT_LOGIN_EMAIL!,
      password: PENPOT_LOGIN_PASSWORD!,
    })

    await withScratchProject('export', async ({ client, fileId, pageId }) => {
      const tools = contentTools(TEST_TOKENS_PATH)
      const wide = crypto.randomUUID()
      const small = crypto.randomUUID()
      const created = (await callTool(tools.find((t) => t.name === 'penpot_add_shapes')!, client, {
        fileId,
        pageId,
        shapes: [
          { type: 'frame', id: wide, name: 'Wide', x: 0, y: 0, width: 400, height: 260, fillColor: '#FFFFFF' },
          { type: 'text', name: 'Title', x: 24, y: 24, width: 300, height: 40, parentId: wide, frameId: wide, characters: 'Strip Bay', fontSize: '32', fillColor: '#101828' },
          { type: 'frame', id: small, name: 'Small', x: 500, y: 0, width: 300, height: 100, fillColor: '#0C111D' },
          { type: 'rect', name: 'Plain', x: 900, y: 0, width: 100, height: 60, fillColor: '#7AA2FF' },
        ],
      })) as { shapeIds: string[] }
      const plain = created.shapeIds[3]!

      const png = await exporter.exportShape(fileId, pageId, wide, 'png', 1, 'wide')
      expect(png.mimeType).toBe('image/png')
      expect(pngSize(png.data)).toEqual({ width: 400, height: 260 })

      const half = await exporter.exportShape(fileId, pageId, wide, 'png', 0.5, 'wide-half')
      expect(pngSize(half.data)).toEqual({ width: 200, height: 130 })

      const pdf = await exporter.exportShape(fileId, pageId, wide, 'pdf', 1, 'wide')
      expect(pdf.data.subarray(0, 5).toString('latin1')).toBe('%PDF-')

      // A shape with no text in it. (SVG export of text made here fails inside Penpot's exporter:
      // it needs the glyph layout Penpot's editor stores on a text. See README, Known limitations.)
      const svg = await exporter.exportShape(fileId, pageId, plain, 'svg', 1, 'plain')
      expect(svg.data.toString('utf8')).toMatch(/^<svg[^>]* width="100"/)

      // Asked for several exports at once, Penpot hands back one zip; the batch must still return
      // one image per shape, in order. The two boards differ in size, so a swap would show.
      const batch = await exporter.exportShapesBatch(fileId, [
        { shapeId: small, pageId, format: 'png', scale: 0.5, name: 'export-1' },
        { shapeId: wide, pageId, format: 'png', scale: 0.5, name: 'export-2' },
      ])
      expect(batch.map((result) => pngSize(result.data))).toEqual([
        { width: 150, height: 50 },
        { width: 200, height: 130 },
      ])
    })
  }, 180_000)

  it('renders a cloned, then moved, board exactly like its source', async () => {
    const exporter = new PenpotExporterClient(PENPOT_BASE_URL!, {
      mode: 'password',
      email: PENPOT_LOGIN_EMAIL!,
      password: PENPOT_LOGIN_PASSWORD!,
    })

    await withScratchProject('clone-renders', async ({ client, fileId, pageId }) => {
      const tools = contentTools(TEST_TOKENS_PATH)
      const call = (name: string, input: Record<string, unknown>) =>
        callTool(tools.find((t) => t.name === name)!, client, { fileId, pageId, ...input })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const read = async () => (await client.getFile(fileId)).data.pagesIndex[pageId]!.objects as unknown as Record<string, any>

      // What a real screen is made of and a copy used to lose: an icon path inside a wrapper
      // frame with no fill, a stroked curve, and a rotated shape.
      const board = crypto.randomUUID()
      const wrap = crypto.randomUUID()
      await call('penpot_add_shapes', {
        shapes: [
          { type: 'frame', id: board, name: 'Board', x: 0, y: 0, width: 400, height: 240, fillColor: '#0C111D' },
          { type: 'frame', id: wrap, name: 'Wrap', x: 20, y: 20, width: 120, height: 120, parentId: board, frameId: board, fills: [] },
          {
            type: 'path', name: 'Icon', parentId: wrap, frameId: wrap, fillColor: '#7AA2FF',
            content: [
              { command: 'move-to', params: { x: 40, y: 120 } },
              { command: 'line-to', params: { x: 80, y: 40 } },
              { command: 'line-to', params: { x: 120, y: 120 } },
              { command: 'close-path' },
            ],
          },
          { type: 'rect', name: 'Tilted', x: 200, y: 60, width: 120, height: 60, rotation: 30, parentId: board, frameId: board, fillColor: '#F97066' },
          {
            type: 'path', name: 'Curve', parentId: board, frameId: board, stroke: { color: '#FEC84B', width: 4 },
            content: [
              { command: 'move-to', params: { x: 30, y: 200 } },
              { command: 'curve-to', params: { x: 370, y: 200, c1x: 120, c1y: 150, c2x: 280, c2y: 250 } },
            ],
          },
        ],
      })
      const source = await exporter.exportShape(fileId, pageId, board, 'png', 1, 'source')

      const cloned = (await call('penpot_clone_shapes', { shapeIds: [board], dx: 500, dy: 2200 })) as {
        clonedRootIds: string[]
        shapeIds: string[]
      }
      const copy = cloned.clonedRootIds[0]!
      const copied = async (name: string) => Object.values(await read()).find((s) => s.name === name && cloned.shapeIds.includes(s.id))
      const cloneRender = await exporter.exportShape(fileId, pageId, copy, 'png', 1, 'clone')

      await call('penpot_move_shapes', { shapeIds: [copy], dx: -1540, dy: 0 })
      const moved = await exporter.exportShape(fileId, pageId, copy, 'png', 1, 'moved')

      // The data: the path went with its shape, the wrapper is still unfilled, the rotation matrix
      // carries no offset. (Penpot returns a path's content as an SVG path string.)
      expect((await copied('Icon')).content).toBe('M-1000.0,2320.0L-960.0,2240.0L-920.0,2320.0Z')
      expect((await copied('Wrap')).fills).toEqual([])
      expect((await copied('Tilted')).transform).toMatchObject({ e: 0, f: 0 })
      expect((await copied('Board')).transform).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })

      // The picture: the exporter draws an object at the origin, so a faithful copy is the same
      // image as its source wherever it sits on the page.
      expect(pngSize(source.data)).toEqual({ width: 400, height: 240 })
      expect(cloneRender.data.equals(source.data)).toBe(true)
      expect(moved.data.equals(source.data)).toBe(true)

      // …and on another page of the file.
      const { pageId: otherPage } = (await call('penpot_create_page', { name: 'Copies' })) as { pageId: string }
      const elsewhere = (await call('penpot_clone_shapes', { shapeIds: [board], targetPageId: otherPage })) as { clonedRootIds: string[] }
      const otherPageRender = await exporter.exportShape(fileId, otherPage, elsewhere.clonedRootIds[0]!, 'png', 1, 'other-page')
      expect(otherPageRender.data.equals(source.data)).toBe(true)
    })
  }, 180_000)
})
