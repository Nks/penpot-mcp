/**
 * Unit tests for text shapes keeping what they already carry — text-style (typography) links,
 * Penpot font ids, line height — when a tool edits them, and for recolouring text.
 *
 * Regression cover for a field report: recolouring a text shape via penpot_update_shapes left it
 * in its old colour and stripped typographyRefId/fontId/fontVariantId from the content tree,
 * because the tool rebuilt the content from a fixed list of known attributes.
 * PenpotRpcClient is fully mocked.
 */
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { contentTools } from '../../src/tools/content.js'
import { ROOT_FRAME_ID } from '../../src/shape-builders.js'
import type { PenpotRpcClient } from '../../src/rpc-client.js'
import type { ZodType } from 'zod'

type AnyTool = {
  name: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  inputSchema: ZodType<any>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (client: PenpotRpcClient, input: any) => Promise<unknown>
}

// A local fixture file, not a Penpot call — the handlers read a token file before doing anything.
const TOOLS = contentTools(resolve(import.meta.dirname, '../integration/fixtures/tokens.json')) as unknown as AnyTool[]
const tool = (name: string) => TOOLS.find((t) => t.name === name)!

const TYPO_ID = '11111111-1111-4111-8111-111111111111'
const LIB_ID = '22222222-2222-4222-8222-222222222222'
const LIGHT = [{ fillColor: '#101828', fillOpacity: 1 }]

/** Style attributes exactly as get-file returns them (camelCase) for a text linked to a text style. */
const STYLE = {
  typographyRefId: TYPO_ID,
  typographyRefFile: LIB_ID,
  fontId: 'gfont-inter',
  fontVariantId: '600',
  fontFamily: 'Inter',
  fontSize: '24',
  fontWeight: '600',
  lineHeight: '1.3',
  fills: LIGHT,
}

/** A styled two-paragraph text shape as get-file returns it. */
function styledText(): Record<string, unknown> {
  return {
    id: 't1',
    type: 'text',
    name: 'Title',
    x: 10,
    y: 20,
    width: 200,
    height: 40,
    rotation: 0,
    parentId: ROOT_FRAME_ID,
    frameId: ROOT_FRAME_ID,
    transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    transformInverse: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    selrect: { x: 10, y: 20, width: 200, height: 40, x1: 10, y1: 20, x2: 210, y2: 60 },
    fills: LIGHT,
    strokes: [],
    shadows: [],
    growType: 'auto-height',
    content: {
      type: 'root',
      verticalAlign: 'center',
      children: [
        {
          type: 'paragraph-set',
          children: [
            { type: 'paragraph', textAlign: 'left', ...STYLE, children: [{ text: 'Strip Bay', ...STYLE }] },
            { type: 'paragraph', textAlign: 'left', ...STYLE, children: [{ text: 'Second line', ...STYLE }] },
          ],
        },
      ],
    },
  }
}

function makeClient(shape: Record<string, unknown>): PenpotRpcClient {
  return {
    getFile: vi.fn().mockResolvedValue({
      id: 'file-1',
      revn: 0,
      vern: 0,
      data: {
        pages: ['page-1'],
        pagesIndex: { 'page-1': { name: 'Page 1', objects: { t1: shape } } },
        // The style the tests link new text to; its values are filled in on the text that names it.
        typographies: {
          [TYPO_ID]: {
            id: TYPO_ID, name: 'Title', fontId: 'gfont-inter', fontFamily: 'Inter', fontVariantId: '600', fontSize: '24',
            fontWeight: '600', fontStyle: 'normal', lineHeight: '1.3', letterSpacing: '0', textTransform: 'none',
          },
        },
      },
    }),
    updateFile: vi.fn().mockResolvedValue({ revn: 1 }),
  } as unknown as PenpotRpcClient
}

type Node = Record<string, unknown> & { children?: Node[] }

/** Runs a tool and returns the `obj` of the first change it sent to update-file. */
async function sentObj(name: string, shape: Record<string, unknown>, input: Record<string, unknown>) {
  const client = makeClient(shape)
  const t = tool(name)
  await t.handler(client, t.inputSchema.parse({ fileId: 'file-1', pageId: 'page-1', ...input }))
  const changes = (client.updateFile as ReturnType<typeof vi.fn>).mock.calls[0]![3] as Array<{ obj: Node }>
  return changes[0]!.obj
}

const paragraphsOf = (obj: Node) => (obj.content as Node).children![0]!.children!
/** Every paragraph and text-run node of the sent content tree. */
const styleNodes = (obj: Node) => paragraphsOf(obj).flatMap((p) => [p, ...p.children!])

describe('penpot_update_shapes on text', () => {
  it('recolours the shape fills and every paragraph/run', async () => {
    const obj = await sentObj('penpot_update_shapes', styledText(), { patches: [{ shapeId: 't1', fillColor: '#F9FAFB' }] })
    const dark = [{ 'fill-color': '#F9FAFB', 'fill-opacity': 1 }]
    expect(obj.fills).toEqual(dark)
    expect(styleNodes(obj)).toHaveLength(4)
    for (const node of styleNodes(obj)) expect(node.fills).toEqual(dark)
  })

  it('keeps the text-style link, font ids and line height when recolouring', async () => {
    const obj = await sentObj('penpot_update_shapes', styledText(), { patches: [{ shapeId: 't1', fillColor: '#F9FAFB' }] })
    for (const node of styleNodes(obj)) {
      expect(node).toMatchObject({
        typographyRefId: TYPO_ID,
        typographyRefFile: LIB_ID,
        fontId: 'gfont-inter',
        fontVariantId: '600',
        lineHeight: '1.3',
      })
    }
  })

  it('leaves the content tree and shape fills untouched on a geometry-only patch', async () => {
    const shape = styledText()
    const obj = await sentObj('penpot_update_shapes', shape, { patches: [{ shapeId: 't1', x: 100 }] })
    expect(obj.x).toBe(100)
    expect(obj.content).toEqual(shape.content)
    expect(obj.fills).toEqual(LIGHT)
    expect(obj['grow-type']).toBe('auto-height')
    expect(obj).not.toHaveProperty('growType')
  })

  it('replaces the characters but keeps the first run\'s style', async () => {
    const obj = await sentObj('penpot_update_shapes', styledText(), { patches: [{ shapeId: 't1', characters: 'Dark mode' }] })
    const paragraphs = paragraphsOf(obj)
    expect(paragraphs).toHaveLength(1)
    expect(paragraphs[0]!.children).toHaveLength(1)
    expect(paragraphs[0]!.children![0]).toMatchObject({ text: 'Dark mode', typographyRefId: TYPO_ID, fontId: 'gfont-inter', fills: LIGHT })
  })

  it('detaches the text style when a font field is patched, as editing the font in Penpot does', async () => {
    const obj = await sentObj('penpot_update_shapes', styledText(), { patches: [{ shapeId: 't1', fontSize: '32' }] })
    for (const node of styleNodes(obj)) {
      expect(node.fontSize).toBe('32')
      expect(node).not.toHaveProperty('typographyRefId')
      expect(node).not.toHaveProperty('typographyRefFile')
      // Size alone doesn't change which font file is used.
      expect(node.fontId).toBe('gfont-inter')
    }
  })

  it('drops the stale font ids when the family changes', async () => {
    const obj = await sentObj('penpot_update_shapes', styledText(), { patches: [{ shapeId: 't1', fontFamily: 'Roboto' }] })
    for (const node of styleNodes(obj)) {
      expect(node.fontFamily).toBe('Roboto')
      expect(node).not.toHaveProperty('fontId')
      expect(node).not.toHaveProperty('fontVariantId')
    }
  })

  it('sets vertical alignment on the existing content root', async () => {
    const obj = await sentObj('penpot_update_shapes', styledText(), { patches: [{ shapeId: 't1', verticalAlign: 'bottom' }] })
    expect((obj.content as Node).verticalAlign).toBe('bottom')
    expect(obj.content).not.toHaveProperty('vertical-align')
  })
})

describe('penpot_replace_text', () => {
  it('keeps the text-style link and font ids of the runs it rewrites', async () => {
    const obj = await sentObj('penpot_replace_text', styledText(), { search: 'Bay', replacement: 'Yard' })
    const [first, second] = paragraphsOf(obj)
    expect(first!.children![0]).toMatchObject({ text: 'Strip Yard', typographyRefId: TYPO_ID, fontId: 'gfont-inter', lineHeight: '1.3' })
    expect(second!.children![0]!.text).toBe('Second line')
    expect(obj.growType ?? obj['grow-type']).toBe('auto-height')
  })
})

describe('penpot_clone_shapes', () => {
  it('copies a text\'s content tree untouched, style link and font ids included', async () => {
    const shape = styledText()
    const obj = await sentObj('penpot_clone_shapes', shape, { shapeIds: ['t1'], dx: 300 })
    expect(obj.id).not.toBe('t1')
    expect(obj.x).toBe(310)
    expect(obj.content).toEqual(shape.content)
  })
})

describe('penpot_add_shapes text-style link', () => {
  const link = { typographyRefId: TYPO_ID, typographyRefFile: LIB_ID, fontId: 'gfont-inter', fontVariantId: '600' }
  const wire = { 'typography-ref-id': TYPO_ID, 'typography-ref-file': LIB_ID, 'font-id': 'gfont-inter', 'font-variant-id': '600' }
  const base = { type: 'text', name: 'T', x: 0, y: 0, width: 100, height: 20 }

  it('writes the link on the paragraph and run of a simple text', async () => {
    const obj = await sentObj('penpot_add_shapes', styledText(), { shapes: [{ ...base, characters: 'Hi', ...link }] })
    for (const node of styleNodes(obj)) expect(node).toMatchObject(wire)
  })

  it('writes per-paragraph and per-range links in rich text', async () => {
    const obj = await sentObj('penpot_add_shapes', styledText(), {
      shapes: [{ ...base, paragraphs: [{ ...link, ranges: [{ text: 'a' }, { text: 'b', fontId: 'gfont-roboto' }] }] }],
    })
    const para = paragraphsOf(obj)[0]!
    expect(para).toMatchObject(wire)
    // A run is drawn from its own attributes, so it carries the paragraph's unless it has its own.
    expect(para.children![0]).toMatchObject(wire)
    expect(para.children![1]).toMatchObject({ ...wire, 'font-id': 'gfont-roboto' })
  })
})
