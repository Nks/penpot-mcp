/**
 * Unit tests for the colour tools (penpot_list_colors, penpot_replace_colors), text-style lookup
 * (penpot_list_text_styles and the fill-in on penpot_add_shapes), penpot_move_shapes, and the two
 * things every edit of an existing shape must keep honest: Penpot token bindings and a text's
 * cached glyph layout. PenpotRpcClient is fully mocked.
 */
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { contentTools } from '../../src/tools/content.js'
import { colorTools } from '../../src/tools/colors.js'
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
const TOKENS = resolve(import.meta.dirname, '../integration/fixtures/tokens.json')
const TOOLS = [...contentTools(TOKENS), ...colorTools(TOKENS)] as unknown as AnyTool[]

type Obj = Record<string, any>
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
const STYLE_ID = '11111111-1111-4111-8111-111111111111'
const LIB_ID = '22222222-2222-4222-8222-222222222222'
const LIB_STYLE_ID = '33333333-3333-4333-8333-333333333333'

function shape(id: string, type: string, x: number, y: number, extra: Obj = {}): Obj {
  return {
    id, type, name: id, x, y, width: 100, height: 40, rotation: 0,
    parentId: ROOT_FRAME_ID, frameId: ROOT_FRAME_ID,
    transform: IDENTITY, transformInverse: IDENTITY,
    selrect: { x, y, width: 100, height: 40, x1: x, y1: y, x2: x + 100, y2: y + 40 },
    points: [],
    fills: [], strokes: [], shadows: [],
    ...extra,
  }
}

const INK = '#101828'
const textFills = [{ fillColor: INK, fillOpacity: 1 }]
/** A page with a board holding a card and a title, plus a rect outside the board. */
function page(): Record<string, Obj> {
  return {
    [ROOT_FRAME_ID]: shape(ROOT_FRAME_ID, 'frame', 0, 0, { shapes: ['board', 'outside'] }),
    board: shape('board', 'frame', 0, 0, { shapes: ['card', 'title'], fills: [{ fillColor: '#FFFFFF', fillOpacity: 1 }] }),
    card: shape('card', 'rect', 10, 10, {
      parentId: 'board', frameId: 'board',
      fills: [{ fillColor: '#FFFFFF', fillOpacity: 1, fillColorRefId: 'lib-white', fillColorRefFile: LIB_ID }],
      strokes: [{ strokeColor: '#101828', strokeOpacity: 1, strokeWidth: 1 }],
      shadows: [{ style: 'drop-shadow', color: { color: '#101828', opacity: 0.2 }, offsetX: 0, offsetY: 1, blur: 2, spread: 0, hidden: false }],
      appliedTokens: { fill: 'sb.surface', strokeColor: 'sb.ink', r1: 'sb.radius.md' },
      r1: 8,
    }),
    title: shape('title', 'text', 10, 60, {
      parentId: 'board', frameId: 'board',
      fills: textFills,
      appliedTokens: { fill: 'sb.ink', fontSize: 'sb.size.lg' },
      positionData: [{ x: 10, y: 80, width: 60, height: 20, text: 'Title', fills: textFills }],
      content: {
        type: 'root',
        children: [{ type: 'paragraph-set', children: [{
          type: 'paragraph', typographyRefId: STYLE_ID, fills: textFills,
          children: [{ text: 'Title', typographyRefId: STYLE_ID, fontId: 'gfont-inter', fills: textFills }],
        }] }],
      },
    }),
    outside: shape('outside', 'rect', 500, 0, { fills: [{ fillColor: '#101828', fillOpacity: 1 }] }),
  }
}

const TYPOGRAPHY = {
  id: STYLE_ID, name: 'Heading', path: 'SB',
  fontId: 'gfont-inter', fontFamily: 'Inter', fontVariantId: '600', fontSize: '24', fontWeight: '600',
  fontStyle: 'normal', lineHeight: '1.3', letterSpacing: '0', textTransform: 'none',
}
const LIB_TYPOGRAPHY = { ...TYPOGRAPHY, id: LIB_STYLE_ID, name: 'Body', fontSize: '14', fontWeight: '400', fontVariantId: 'regular' }

function makeClient(objects: Record<string, Obj> = page()) {
  const files: Record<string, Obj> = {
    'file-1': { id: 'file-1', revn: 0, vern: 0, data: { pages: ['page-1'], pagesIndex: { 'page-1': { name: 'P', objects } }, typographies: { [STYLE_ID]: TYPOGRAPHY } } },
    [LIB_ID]: { id: LIB_ID, revn: 0, vern: 0, data: { pages: [], pagesIndex: {}, typographies: { [LIB_STYLE_ID]: LIB_TYPOGRAPHY } } },
  }
  return {
    getFile: vi.fn(async (id: string) => files[id]),
    getFileLibraries: vi.fn().mockResolvedValue([{ id: LIB_ID, name: 'SB Library' }]),
    updateFile: vi.fn().mockResolvedValue({ revn: 1 }),
  } as unknown as PenpotRpcClient
}

async function run(name: string, client: PenpotRpcClient, input: Obj): Promise<any> {
  const t = TOOLS.find((x) => x.name === name)!
  return t.handler(client, t.inputSchema.parse({ fileId: 'file-1', pageId: 'page-1', ...input }))
}
/** The shapes a tool sent to update-file, by id. */
function sent(client: PenpotRpcClient): Record<string, Obj> {
  const calls = (client.updateFile as ReturnType<typeof vi.fn>).mock.calls
  expect(calls).toHaveLength(1)
  return Object.fromEntries((calls[0]![3] as Array<{ id: string; obj: Obj }>).map((c) => [c.id, c.obj]))
}

describe('penpot_list_colors', () => {
  it('counts each colour by how it is used, most used first', async () => {
    const result = await run('penpot_list_colors', makeClient(), {})
    expect(result.shapesScanned).toBe(5)
    expect(result.colors).toEqual([
      // title: its own fills + paragraph + run = 3 text uses; card stroke and shadow; the outside rect's fill
      { color: '#101828', total: 6, fill: 1, stroke: 1, shadow: 1, text: 3 },
      { color: '#ffffff', total: 2, fill: 2, stroke: 0, shadow: 0, text: 0 },
    ])
  })

  it('looks only under the given shapes', async () => {
    const result = await run('penpot_list_colors', makeClient(), { shapeIds: ['board'] })
    expect(result.shapesScanned).toBe(3)
    expect(result.colors.find((c: Obj) => c.color === '#101828')).toMatchObject({ total: 5, fill: 0 })
  })
})

describe('penpot_replace_colors', () => {
  const dark = { shapeIds: ['board'], replacements: [{ from: '#ffffff', to: '#0C111D' }, { from: '#101828', to: { token: 'accent' } }] }

  it('swaps fills, strokes, shadows and text colours under the given shapes in one call', async () => {
    const client = makeClient()
    const result = await run('penpot_replace_colors', client, dark)
    expect(result).toMatchObject({
      changedShapeCount: 3,
      replacements: [{ from: '#ffffff', to: '#0C111D', count: 2 }, { from: '#101828', to: '#7AA2FF', count: 5 }],
    })
    const objs = sent(client)
    expect(Object.keys(objs).sort()).toEqual(['board', 'card', 'title'])
    expect(objs.board!.fills[0].fillColor).toBe('#0C111D')
    expect(objs.card!.strokes[0]).toMatchObject({ strokeColor: '#7AA2FF', strokeWidth: 1 })
    expect(objs.card!.shadows[0].color).toEqual({ color: '#7AA2FF', opacity: 0.2 })
    const para = objs.title!.content.children[0].children[0]
    expect(objs.title!.fills[0].fillColor).toBe('#7AA2FF')
    expect(para.fills[0].fillColor).toBe('#7AA2FF')
    expect(para.children[0]).toMatchObject({ text: 'Title', typographyRefId: STYLE_ID, fontId: 'gfont-inter', fills: [{ fillColor: '#7AA2FF', fillOpacity: 1 }] })
  })

  it('leaves a changed colour as a plain value — no library link, no token — and recolours the glyph cache', async () => {
    const client = makeClient()
    await run('penpot_replace_colors', client, dark)
    const { card, title } = sent(client)
    expect(card!.fills[0]).toEqual({ fillColor: '#0C111D', fillOpacity: 1 })
    // Only the bindings for what changed go; the corner-radius and font-size tokens stay.
    expect(card!.appliedTokens).toEqual({ r1: 'sb.radius.md' })
    expect(title!.appliedTokens).toEqual({ fontSize: 'sb.size.lg' })
    // Same layout, new colour: the text keeps a glyph cache, which Penpot's SVG export needs.
    expect(title!.positionData).toEqual([{ x: 10, y: 80, width: 60, height: 20, text: 'Title', fills: [{ fillColor: '#7AA2FF', fillOpacity: 1 }] }])
  })

  it('keeps the shape tree as it was and never re-adds the root frame', async () => {
    const client = makeClient()
    await run('penpot_replace_colors', client, { replacements: [{ from: '#FFFFFF', to: '#000000' }] })
    const objs = sent(client)
    expect(objs[ROOT_FRAME_ID]).toBeUndefined()
    expect(objs.board).toMatchObject({ shapes: ['card', 'title'], 'parent-id': ROOT_FRAME_ID })
  })

  it('sends nothing when no colour matches', async () => {
    const client = makeClient()
    const result = await run('penpot_replace_colors', client, { replacements: [{ from: '#ABCDEF', to: '#000000' }] })
    expect(result).toEqual({ changedShapeCount: 0, replacements: [{ from: '#abcdef', to: '#000000', count: 0 }] })
    expect(client.updateFile).not.toHaveBeenCalled()
  })
})

describe('editing an existing shape', () => {
  it('unapplies the Penpot tokens of the attributes set by hand, and only those', async () => {
    const client = makeClient()
    await run('penpot_update_shapes', client, { patches: [{ shapeId: 'card', fillColor: '#FF0000' }] })
    expect(sent(client).card!.appliedTokens).toEqual({ strokeColor: 'sb.ink', r1: 'sb.radius.md' })
  })

  it('moves a text\'s cached glyph layout along with it', async () => {
    const client = makeClient()
    await run('penpot_update_shapes', client, { patches: [{ shapeId: 'title', x: 110, y: 65 }] })
    expect(sent(client).title!.positionData).toEqual([{ x: 110, y: 85, width: 60, height: 20, text: 'Title', fills: textFills }])
  })

  it('recolours a text\'s cached glyph layout with it', async () => {
    const client = makeClient()
    await run('penpot_update_shapes', client, { patches: [{ shapeId: 'title', fillColor: '#FFFFFF' }] })
    const title = sent(client).title!
    expect(title.positionData).toEqual([{ x: 10, y: 80, width: 60, height: 20, text: 'Title', fills: [{ 'fill-color': '#FFFFFF', 'fill-opacity': 1 }] }])
    expect(title.appliedTokens).toEqual({ fontSize: 'sb.size.lg' })
  })

  it('drops the cached glyph layout when the characters change, since it holds the old ones', async () => {
    const client = makeClient()
    await run('penpot_update_shapes', client, { patches: [{ shapeId: 'title', characters: 'New title' }] })
    expect(sent(client).title).not.toHaveProperty('positionData')
  })

  it('shifts the cached glyph layout of a cloned text by the clone offset', async () => {
    const client = makeClient()
    await run('penpot_clone_shapes', client, { shapeIds: ['title'], dx: 300, dy: 0 })
    const clone = Object.values(sent(client))[0]!
    expect(clone.positionData[0]).toMatchObject({ x: 310, y: 80 })
  })
})

describe('penpot_move_shapes', () => {
  it('moves a board together with everything in it, once', async () => {
    const client = makeClient()
    // `card` is inside `board`: named too, it must not move twice.
    const result = await run('penpot_move_shapes', client, { shapeIds: ['board', 'card'], dx: 50, dy: -10 })
    expect(result.movedShapeIds.sort()).toEqual(['board', 'card', 'title'])
    const objs = sent(client)
    expect(objs.board).toMatchObject({ x: 50, y: -10, shapes: ['card', 'title'] })
    expect(objs.card).toMatchObject({ x: 60, y: 0 })
    expect(objs.title).toMatchObject({ x: 60, y: 50 })
    expect(objs.title!.positionData[0]).toMatchObject({ x: 60, y: 70 })
  })
})

describe('text styles', () => {
  it('lists the file\'s styles and its libraries\' with the pair that links a text to each', async () => {
    const result = await run('penpot_list_text_styles', makeClient(), {})
    expect(result.textStyles).toEqual([
      { typographyRefId: STYLE_ID, typographyRefFile: 'file-1', name: 'Heading', path: 'SB', fontId: 'gfont-inter', fontFamily: 'Inter', fontVariantId: '600', fontSize: '24', fontWeight: '600', fontStyle: 'normal', lineHeight: '1.3', letterSpacing: '0', textTransform: 'none', libraryFileName: undefined },
      expect.objectContaining({ typographyRefId: LIB_STYLE_ID, typographyRefFile: LIB_ID, name: 'Body', libraryFileName: 'SB Library' }),
    ])
  })

  const base = { type: 'text', name: 'T', x: 0, y: 0, width: 100, height: 20 }
  const nodesOf = (obj: Obj) => {
    const para = obj.content.children[0].children[0]
    return [para, ...para.children]
  }

  it('fills a simple text in from the style named by typographyRefId alone', async () => {
    const client = makeClient()
    await run('penpot_add_shapes', client, { shapes: [{ ...base, id: '44444444-4444-4444-8444-444444444444', characters: 'Hello', typographyRefId: STYLE_ID, fillColor: '#101828' }] })
    const obj = Object.values(sent(client))[0]!
    for (const node of nodesOf(obj)) {
      expect(node).toMatchObject({
        'typography-ref-id': STYLE_ID, 'typography-ref-file': 'file-1',
        'font-id': 'gfont-inter', 'font-family': 'Inter', 'font-variant-id': '600', 'font-size': '24', 'font-weight': '600',
        'font-style': 'normal', 'line-height': '1.3', 'letter-spacing': '0', 'text-transform': 'none',
        fills: [{ 'fill-color': '#101828', 'fill-opacity': 1 }],
      })
    }
    expect(nodesOf(obj)[1].text).toBe('Hello')
  })

  it('reads a library style from its own file, and lets a value the caller gave win', async () => {
    const client = makeClient()
    await run('penpot_add_shapes', client, {
      shapes: [{ ...base, paragraphs: [{ typographyRefId: LIB_STYLE_ID, typographyRefFile: LIB_ID, fontSize: '16', ranges: [{ text: 'Body' }] }] }],
    })
    expect(client.getFile).toHaveBeenCalledWith(LIB_ID)
    expect(nodesOf(Object.values(sent(client))[0]!)[0]).toMatchObject({ 'typography-ref-file': LIB_ID, 'font-size': '16', 'font-weight': '400', 'font-variant-id': 'regular' })
  })

  it('says so when the style does not exist', async () => {
    await expect(
      run('penpot_add_shapes', makeClient(), { shapes: [{ ...base, characters: 'x', typographyRefId: LIB_STYLE_ID }] }),
    ).rejects.toThrow(/Text style .* not found in file file-1.*penpot_list_text_styles/)
  })
})
