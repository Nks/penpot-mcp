/**
 * Unit tests for links to Penpot's own design tokens, for regrowing a text that grows with its
 * content after its words change, for text alignment on update, and for the per-file write queue.
 * PenpotRpcClient is fully mocked; the font used to measure text is a fake with fixed-width glyphs.
 */
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import type { ZodType } from 'zod'
import type { PenpotRpcClient } from '../../src/rpc-client.js'

// Every glyph is half the font size wide, so a text's width is easy to state.
const FAKE_FONT = { unitsPerEm: 1000, ascender: 800, descender: -200, charToGlyph: () => ({ advanceWidth: 500 }), getKerningValue: () => 0 }
const loadFont = vi.fn(async () => FAKE_FONT)
vi.mock('../../src/font-metrics.js', async (original) => ({ ...(await original<typeof import('../../src/font-metrics.js')>()), loadFont }))

const { contentTools } = await import('../../src/tools/content.js')
const { colorTools } = await import('../../src/tools/colors.js')
const { activePenpotColors, makeTokenLinker } = await import('../../src/tools/tokens.js')
const { withFileLock } = await import('../../src/file-lock.js')
const { ROOT_FRAME_ID } = await import('../../src/shape-builders.js')

type Obj = Record<string, any>
type AnyTool = { name: string; inputSchema: ZodType<any>; handler: (client: PenpotRpcClient, input: any) => Promise<any> }
const TOKENS_PATH = resolve(import.meta.dirname, '../integration/fixtures/tokens.json') // accent: #7AA2FF, bg-surface: #111726
const TOOLS = [...contentTools(TOKENS_PATH), ...colorTools(TOKENS_PATH)] as unknown as AnyTool[]
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

/** A token library as get-file returns it: light and dark sets with the same names, Light active. */
const TOKEN_DATA = {
  tokensLib: {
    'App/Light': { accent: { $value: '#7aa2ff', $type: 'color' }, 'bg-surface': { $value: '#FFFFFF', $type: 'color' }, alias: { deep: { $value: '{accent}', $type: 'color' } }, gap: { $value: '8', $type: 'spacing' } },
    'App/Dark': { accent: { $value: '#000000', $type: 'color' }, 'bg-surface': { $value: '#111726', $type: 'color' } },
    $themes: [
      { id: 'light', name: 'Light', selectedTokenSets: { 'App/Light': 'enabled' } },
      { id: 'dark', name: 'Dark', selectedTokenSets: { 'App/Dark': 'enabled' } },
    ],
    $metadata: { tokenSetOrder: ['App/Light', 'App/Dark'] },
  },
  tokensStatus: { activeThemeIds: ['light'] },
}

function shape(id: string, type: string, extra: Obj = {}): Obj {
  return {
    id, type, name: id, x: 0, y: 0, width: 100, height: 20, rotation: 0, parentId: ROOT_FRAME_ID, frameId: ROOT_FRAME_ID,
    transform: IDENTITY, transformInverse: IDENTITY, selrect: { x: 0, y: 0, width: 100, height: 20, x1: 0, y1: 0, x2: 100, y2: 20 },
    points: [], fills: [], strokes: [], shadows: [], ...extra,
  }
}
const run = { text: 'aaaa', fontFamily: 'Inter', fontSize: '20', fontWeight: '400', lineHeight: '1.5', fills: [{ fillColor: '#101828', fillOpacity: 1 }] }
function objects(): Record<string, Obj> {
  return {
    [ROOT_FRAME_ID]: shape(ROOT_FRAME_ID, 'frame', { shapes: ['card', 'label'] }),
    card: shape('card', 'rect', { fills: [{ fillColor: '#FFFFFF', fillOpacity: 1 }], appliedTokens: { fill: 'bg-surface', r1: 'radius.md' } }),
    label: shape('label', 'text', {
      growType: 'auto-height',
      content: { type: 'root', children: [{ type: 'paragraph-set', children: [{ type: 'paragraph', textAlign: 'left', ...run, text: undefined, children: [run] }] }] },
    }),
  }
}
async function call(name: string, input: Obj, objs = objects()): Promise<{ result: Obj; sent: Record<string, Obj> }> {
  const client = {
    getFile: vi.fn().mockResolvedValue({ id: 'file-1', revn: 0, vern: 0, data: { pages: ['page-1'], pagesIndex: { 'page-1': { name: 'P', objects: objs } }, ...TOKEN_DATA } }),
    updateFile: vi.fn().mockResolvedValue({ revn: 1 }),
  } as unknown as PenpotRpcClient
  const tool = TOOLS.find((t) => t.name === name)!
  const result = await tool.handler(client, tool.inputSchema.parse({ fileId: 'file-1', pageId: 'page-1', ...input }))
  const changes = ((client.updateFile as ReturnType<typeof vi.fn>).mock.calls[0]?.[3] ?? []) as Array<{ obj: Obj }>
  return { result, sent: Object.fromEntries(changes.map((c) => [c.obj.name, c.obj])) }
}

describe('Penpot colour tokens', () => {
  it('resolves each token in the sets of the active theme, following aliases', () => {
    const colors = activePenpotColors(TOKEN_DATA)
    expect(Object.fromEntries(colors)).toEqual({ accent: '#7aa2ff', 'bg-surface': '#ffffff', 'alias.deep': '#7aa2ff' })
    // Under the other theme the same names have the other set's colours.
    expect(activePenpotColors({ ...TOKEN_DATA, tokensStatus: { activeThemeIds: ['dark'] } }).get('accent')).toBe('#000000')
    expect(activePenpotColors({}).size).toBe(0)
  })

  it('links a token only when Penpot has it with the colour the local token file gives', () => {
    const link = makeTokenLinker(TOKEN_DATA, { colors: { accent: '#7AA2FF', 'bg-surface': '#111726', local: '#123456' } })
    expect(link({ token: 'accent' })).toBe('accent')
    // Penpot's bg-surface is white under the active theme; the local file says dark. No link.
    expect(link({ token: 'bg-surface' })).toBeUndefined()
    expect(link({ token: 'local' })).toBeUndefined()
    expect(link('#7AA2FF')).toBeUndefined()
    expect(link(undefined)).toBeUndefined()
  })
})

describe('token links written by the tools', () => {
  it('links the fill and stroke of a new shape to the tokens they were given as', async () => {
    const { sent } = await call('penpot_add_shapes', {
      shapes: [
        { type: 'rect', name: 'linked', x: 0, y: 0, width: 10, height: 10, fillColor: { token: 'accent' }, stroke: { color: { token: 'accent' } } },
        { type: 'rect', name: 'plain', x: 0, y: 0, width: 10, height: 10, fillColor: '#7AA2FF' },
        { type: 'rect', name: 'mismatch', x: 0, y: 0, width: 10, height: 10, fillColor: { token: 'bg-surface' } },
        { type: 'text', name: 'text', x: 0, y: 0, width: 10, height: 10, characters: 'x', fillColor: { token: 'accent' } },
      ],
    })
    expect(sent.linked!['applied-tokens']).toEqual({ fill: 'accent', 'stroke-color': 'accent' })
    expect(sent.linked!.fills).toEqual([{ 'fill-color': '#7AA2FF', 'fill-opacity': 1 }])
    expect(sent.plain).not.toHaveProperty('applied-tokens')
    expect(sent.mismatch).not.toHaveProperty('applied-tokens')
    expect(sent.mismatch!.fills[0]['fill-color']).toBe('#111726')
    expect(sent.text!['applied-tokens']).toEqual({ fill: 'accent' })
  })

  it('swaps a shape\'s token link when its colour is updated to another token, and drops it for a plain colour', async () => {
    const linked = await call('penpot_update_shapes', { patches: [{ shapeId: 'card', fillColor: { token: 'accent' } }] })
    expect(linked.sent.card!.appliedTokens).toEqual({ r1: 'radius.md', fill: 'accent' })
    const plain = await call('penpot_update_shapes', { patches: [{ shapeId: 'card', fillColor: '#000000' }] })
    expect(plain.sent.card!.appliedTokens).toEqual({ r1: 'radius.md' })
  })

  it('links what penpot_replace_colors swaps to a token, and reports it', async () => {
    const { result, sent } = await call('penpot_replace_colors', {
      replacements: [{ from: '#ffffff', to: { token: 'accent' } }, { from: '#101828', to: '#F9FAFB' }],
    })
    expect(sent.card).toMatchObject({ fills: [{ fillColor: '#7AA2FF', fillOpacity: 1 }], appliedTokens: { r1: 'radius.md', fill: 'accent' } })
    expect(result.replacements).toEqual([
      { from: '#ffffff', to: '#7AA2FF', count: 1, linkedToken: 'accent' },
      { from: '#101828', to: '#F9FAFB', count: 2 },
    ])
  })
})

describe('a text that grows with its content', () => {
  const size = (obj: Obj) => ({ width: obj.width, height: obj.height, selrect: [obj.selrect.x2, obj.selrect.y2] })

  it('gets the height its new words need at its own width ("auto-height")', async () => {
    // 20px font: 10px a glyph. 19 glyphs wrap at 100px into two lines of 20px × 1.5.
    const { result, sent } = await call('penpot_update_shapes', { patches: [{ shapeId: 'label', characters: 'aaaa bbbb cccc dddd' }] })
    expect(size(sent.label!)).toEqual({ width: 100, height: 60, selrect: [100, 60] })
    expect(result).not.toHaveProperty('notResized')
  })

  it('gets the width and height of its line ("auto-width")', async () => {
    const objs = objects()
    objs.label!.growType = 'auto-width'
    const { sent } = await call('penpot_update_shapes', { patches: [{ shapeId: 'label', characters: 'aaaa bbbb cccc dddd' }] }, objs)
    expect(size(sent.label!)).toEqual({ width: 190, height: 30, selrect: [190, 30] })
  })

  it('is resized by penpot_replace_text too', async () => {
    const { sent } = await call('penpot_replace_text', { search: 'aaaa', replacement: 'aaaa bbbb cccc dddd' })
    expect(size(sent.label!)).toEqual({ width: 100, height: 60, selrect: [100, 60] })
  })

  it('keeps a height the caller gives, and the size of a text whose words did not change', async () => {
    const given = await call('penpot_update_shapes', { patches: [{ shapeId: 'label', characters: 'aaaa bbbb cccc dddd', height: 200 }] })
    expect(given.sent.label!.height).toBe(200)
    const recoloured = await call('penpot_update_shapes', { patches: [{ shapeId: 'label', fillColor: '#FFFFFF' }] })
    expect(recoloured.sent.label!.height).toBe(20)
  })

  it('says so, and still writes the change, when the font cannot be had', async () => {
    loadFont.mockRejectedValueOnce(new Error('Could not load font "Inter" (weight 400)'))
    const { result, sent } = await call('penpot_update_shapes', { patches: [{ shapeId: 'label', characters: 'new words' }] })
    expect(sent.label!.content.children[0].children[0].children[0].text).toBe('new words')
    expect(sent.label!.height).toBe(20)
    expect(result.notResized).toEqual([{ shapeId: 'label', reason: 'Could not load font "Inter" (weight 400)' }])
  })
})

describe('penpot_update_shapes textAlign', () => {
  it('sets the alignment on every paragraph and gives an auto-width text a width to align in', async () => {
    const objs = objects()
    objs.label!.growType = 'auto-width'
    const { sent } = await call('penpot_update_shapes', { patches: [{ shapeId: 'label', textAlign: 'center' }] }, objs)
    expect(sent.label!.content.children[0].children[0]).toMatchObject({ type: 'paragraph', textAlign: 'center', fontSize: '20' })
    expect(sent.label!['grow-type']).toBe('auto-height')
    expect(sent.label).not.toHaveProperty('growType')
  })
})

describe('withFileLock', () => {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

  it('runs calls for the same file one after another, in the order they came', async () => {
    const log: string[] = []
    const job = (name: string, ms: number) => () => (log.push(`${name} start`), wait(ms).then(() => (log.push(`${name} end`), name)))
    const results = await Promise.all([withFileLock('f', job('a', 20)), withFileLock('f', job('b', 1)), withFileLock('f', job('c', 1))])
    expect(results).toEqual(['a', 'b', 'c'])
    expect(log).toEqual(['a start', 'a end', 'b start', 'b end', 'c start', 'c end'])
  })

  it('does not hold up another file, and carries on after a call that fails', async () => {
    const log: string[] = []
    const slow = withFileLock('f1', () => wait(20).then(() => log.push('f1')))
    await withFileLock('f2', async () => log.push('f2'))
    expect(log).toEqual(['f2'])
    await slow

    const failed = withFileLock('f1', async () => { throw new Error('boom') })
    const after = withFileLock('f1', async () => 'still runs')
    await expect(failed).rejects.toThrow('boom')
    await expect(after).resolves.toBe('still runs')
  })
})
