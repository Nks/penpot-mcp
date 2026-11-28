/**
 * Unit tests for where a shape's geometry lives and what has to move with it.
 *
 * Regression cover for faults that only showed in rendered exports: a clone or move left a path's
 * content at the source's coordinates (icons vanished), an update turned empty fills white, a
 * clone baked its offset into the shape's rotation matrix (the clone rendered off its board), and
 * a rotated shape carried its rotated bounding box as selrect (it changed size once exported).
 * PenpotRpcClient is fully mocked.
 */
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { contentTools } from '../../src/tools/content.js'
import { rect, shapeBounds, translatePathContent, translateShape, ROOT_FRAME_ID } from '../../src/shape-builders.js'
import type { PenpotRpcClient } from '../../src/rpc-client.js'
import type { ZodType } from 'zod'

type Obj = Record<string, any>
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

describe('a rotated shape as the builders write it', () => {
  const tilted = rect({ name: 'T', x: 200, y: 60, width: 120, height: 60, rotation: 30, parentId: ROOT_FRAME_ID, frameId: ROOT_FRAME_ID }) as Obj

  it('keeps its selrect unrotated: the same box as its x/y/width/height', () => {
    expect(tilted.selrect).toEqual({ x: 200, y: 60, width: 120, height: 60, x1: 200, y1: 60, x2: 320, y2: 120 })
  })

  it('carries the rotation in its corner points', () => {
    expect(tilted.points[0].x).toBeCloseTo(223.04, 1)
    expect(tilted.points[0].y).toBeCloseTo(34.02, 1)
    // The visible box comes from the points, not the selrect.
    const bounds = shapeBounds(tilted)
    expect(bounds.x2 - bounds.x1).toBeCloseTo(133.92, 1)
    expect(bounds.y2 - bounds.y1).toBeCloseTo(111.96, 1)
  })

  it('has a transform that is the rotation alone, with no translation', () => {
    expect(tilted.transform).toMatchObject({ e: 0, f: 0 })
    expect(tilted['transform-inverse']).toMatchObject({ e: 0, f: 0 })
    expect(tilted.transform.a).toBeCloseTo(Math.cos(Math.PI / 6))
    expect(tilted.transform.b).toBeCloseTo(Math.sin(Math.PI / 6))
    expect(tilted['transform-inverse'].b).toBeCloseTo(-Math.sin(Math.PI / 6))
  })
})

describe('translatePathContent', () => {
  it('moves every point of a path string as get-file returns it', () => {
    expect(translatePathContent('M40.0,120.0L80.0,40.0L120.0,120.0Z', 500, 300)).toBe('M540,420L580,340L620,420Z')
    expect(translatePathContent('M30.0,200.0C120.0,150.0,280.0,250.0,370.0,200.0', 10, -100)).toBe('M40,100C130,50,290,150,380,100')
  })

  it('moves only the coordinates of other commands, and leaves relative ones alone', () => {
    // H is all x, V all y; of an arc's seven numbers only the end point moves.
    expect(translatePathContent('M0 0H10V20A5 5 0 0 1 30 40l5 5z', 100, 1000)).toBe('M100 1000H110V1020A5 5 0 0 1 130 1040l5 5z')
    expect(translatePathContent('M-1.5-2.5L.5,1e1', 1, 1)).toBe('M-0.5-1.5L1.5,11')
  })

  it('moves the array form the builders send', () => {
    expect(
      translatePathContent(
        [
          { command: 'move-to', params: { x: 1, y: 2 } },
          { command: 'curve-to', params: { x: 3, y: 4, c1x: 5, c1y: 6, c2x: 7, c2y: 8 } },
          { command: 'close-path' },
        ],
        10,
        100,
      ),
    ).toEqual([
      { command: 'move-to', params: { x: 11, y: 102 } },
      { command: 'curve-to', params: { x: 13, y: 104, c1x: 15, c1y: 106, c2x: 17, c2y: 108 } },
      { command: 'close-path' },
    ])
  })
})

describe('translateShape', () => {
  it('moves a path\'s content with it and clears translation left in its transform', () => {
    const moved = translateShape(
      {
        type: 'path', x: 40, y: 40, content: 'M40.0,120.0L80.0,40.0Z',
        selrect: { x: 40, y: 40, width: 40, height: 80, x1: 40, y1: 40, x2: 80, y2: 120 },
        points: [{ x: 40, y: 40 }],
        // As versions up to 0.3.0 left it after a clone with dx 500.
        transform: { ...IDENTITY, e: 500 }, transformInverse: { ...IDENTITY, e: -500 },
      },
      10, 20,
    ) as Obj
    expect(moved).toMatchObject({ x: 50, y: 60, content: 'M50,140L90,60Z', points: [{ x: 50, y: 60 }], transform: IDENTITY, transformInverse: IDENTITY })
    expect(moved.selrect).toEqual({ x: 50, y: 60, width: 40, height: 80, x1: 50, y1: 60, x2: 90, y2: 140 })
  })

  it('leaves a text\'s content tree alone (only path and bool content is geometry)', () => {
    const content = { type: 'root', children: [] }
    expect((translateShape({ type: 'text', x: 0, y: 0, content }, 5, 5) as Obj).content).toBe(content)
  })
})

// ── Through the tools ────────────────────────────────────────────────────────

type AnyTool = { name: string; inputSchema: ZodType<any>; handler: (client: PenpotRpcClient, input: any) => Promise<unknown> }
const TOOLS = contentTools(resolve(import.meta.dirname, '../integration/fixtures/tokens.json')) as unknown as AnyTool[]

function shape(id: string, type: string, x: number, y: number, extra: Obj = {}): Obj {
  return {
    id, type, name: id, x, y, width: 100, height: 40, rotation: 0,
    parentId: 'board', frameId: 'board',
    transform: IDENTITY, transformInverse: IDENTITY,
    selrect: { x, y, width: 100, height: 40, x1: x, y1: y, x2: x + 100, y2: y + 40 },
    points: [{ x, y }, { x: x + 100, y }, { x: x + 100, y: y + 40 }, { x, y: y + 40 }],
    fills: [], strokes: [], shadows: [],
    ...extra,
  }
}
const STROKE = [{ strokeColor: '#101828', strokeOpacity: 1, strokeWidth: 2, strokeColorRefId: 'lib-ink', strokeCapStart: 'round' }]
/** A board holding a transparent wrapper frame with an icon path in it, as get-file returns them. */
function page(): Record<string, Obj> {
  return {
    [ROOT_FRAME_ID]: shape(ROOT_FRAME_ID, 'frame', 0, 0, { parentId: ROOT_FRAME_ID, frameId: ROOT_FRAME_ID, shapes: ['board'] }),
    board: shape('board', 'frame', 0, 0, { parentId: ROOT_FRAME_ID, frameId: ROOT_FRAME_ID, shapes: ['wrap'], fills: [{ fillColor: '#0C111D', fillOpacity: 1 }] }),
    wrap: shape('wrap', 'frame', 20, 20, { shapes: ['icon'], hideFillOnExport: true }),
    icon: shape('icon', 'path', 40, 40, { parentId: 'wrap', frameId: 'wrap', content: 'M40.0,120.0L80.0,40.0L120.0,120.0Z', strokes: STROKE }),
  }
}
async function sent(name: string, input: Obj): Promise<Record<string, Obj>> {
  const client = {
    getFile: vi.fn().mockResolvedValue({ id: 'file-1', revn: 0, vern: 0, data: { pages: ['page-1'], pagesIndex: { 'page-1': { name: 'P', objects: page() } } } }),
    updateFile: vi.fn().mockResolvedValue({ revn: 1 }),
  } as unknown as PenpotRpcClient
  const tool = TOOLS.find((t) => t.name === name)!
  await tool.handler(client, tool.inputSchema.parse({ fileId: 'file-1', pageId: 'page-1', ...input }))
  const changes = (client.updateFile as ReturnType<typeof vi.fn>).mock.calls[0]![3] as Array<{ obj: Obj }>
  return Object.fromEntries(changes.map((c) => [c.obj.name, c.obj]))
}

describe('penpot_clone_shapes', () => {
  it('moves path content with the clone, keeps empty fills empty, and leaves the offset out of the transform', async () => {
    const clone = await sent('penpot_clone_shapes', { shapeIds: ['board'], dx: 500, dy: 2200 })
    expect(clone.icon).toMatchObject({ x: 540, y: 2240, content: 'M540,2320L580,2240L620,2320Z', strokes: STROKE })
    expect(clone.wrap!.fills).toEqual([])
    for (const obj of Object.values(clone)) {
      expect(obj.transform).toEqual(IDENTITY)
      expect(obj['transform-inverse']).toEqual(IDENTITY)
    }
  })
})

describe('penpot_move_shapes', () => {
  it('sends each shape back as it was, moved: path content follows, nothing is rebuilt', async () => {
    const moved = await sent('penpot_move_shapes', { shapeIds: ['board'], dx: -1540, dy: 0 })
    expect(moved.icon).toMatchObject({ x: -1500, y: 40, content: 'M-1500,120L-1460,40L-1420,120Z', strokes: STROKE })
    expect(moved.icon!.selrect).toMatchObject({ x1: -1500, x2: -1400, y1: 40 })
    // A frame builder's default fill is white; a transparent frame must not get it.
    expect(moved.wrap).toMatchObject({ fills: [], 'hide-fill-on-export': true, shapes: ['icon'] })
    expect(moved.board!.fills).toEqual([{ fillColor: '#0C111D', fillOpacity: 1 }])
  })
})

describe('penpot_update_shapes', () => {
  it('leaves fills, strokes and shadows it was not asked to change exactly as they were', async () => {
    const { Renamed } = await sent('penpot_update_shapes', { patches: [{ shapeId: 'wrap', name: 'Renamed' }] })
    expect(Renamed).toMatchObject({ fills: [], strokes: [], 'hide-fill-on-export': true })
    const { icon } = await sent('penpot_update_shapes', { patches: [{ shapeId: 'icon', opacity: 0.5 }] })
    expect(icon).toMatchObject({ opacity: 0.5, strokes: STROKE, fills: [], content: 'M40.0,120.0L80.0,40.0L120.0,120.0Z', x: 40, y: 40 })
    expect(icon!.selrect).toMatchObject({ x1: 40, y1: 40, x2: 140, y2: 80 })
  })

  it('moves a path by moving its content when x/y are patched', async () => {
    const { icon } = await sent('penpot_update_shapes', { patches: [{ shapeId: 'icon', x: 140, y: 50 }] })
    expect(icon).toMatchObject({ x: 140, y: 50, content: 'M140,130L180,50L220,130Z' })
    expect(icon!.selrect).toMatchObject({ x1: 140, y1: 50 })
    expect(icon!['transform-inverse']).toEqual(IDENTITY)
  })

  it('recolours a path without touching its geometry', async () => {
    const { icon } = await sent('penpot_update_shapes', { patches: [{ shapeId: 'icon', fillColor: '#7AA2FF' }] })
    expect(icon).toMatchObject({ fills: [{ 'fill-color': '#7AA2FF', 'fill-opacity': 1 }], content: 'M40.0,120.0L80.0,40.0L120.0,120.0Z', width: 100, height: 40 })
  })
})

describe('where a new shape belongs', () => {
  it('takes its board from its parent when frameId is not given', async () => {
    const added = await sent('penpot_add_shapes', {
      shapes: [
        // In a board: the board. In a group inside a board: the group's board. At the top: the page root.
        { type: 'rect', name: 'in-board', x: 0, y: 0, width: 10, height: 10, parentId: 'board' },
        { type: 'rect', name: 'in-icon-parent', x: 0, y: 0, width: 10, height: 10, parentId: 'icon' },
        { type: 'frame', id: '55555555-5555-4555-8555-555555555555', name: 'new-board', x: 0, y: 0, width: 50, height: 50 },
        // A parent created earlier in the same call counts too.
        { type: 'rect', name: 'in-new-board', x: 0, y: 0, width: 10, height: 10, parentId: '55555555-5555-4555-8555-555555555555' },
        { type: 'rect', name: 'explicit', x: 0, y: 0, width: 10, height: 10, parentId: 'board', frameId: 'wrap' },
      ],
    })
    expect(added['in-board']!['frame-id']).toBe('board')
    expect(added['in-icon-parent']!['frame-id']).toBe('wrap')
    expect(added['new-board']!['frame-id']).toBe(ROOT_FRAME_ID)
    expect(added['in-new-board']!['frame-id']).toBe('55555555-5555-4555-8555-555555555555')
    expect(added.explicit!['frame-id']).toBe('wrap')
  })
})

describe('text alignment', () => {
  const base = { type: 'text', name: 'T', x: 0, y: 0, width: 300, height: 24, parentId: 'board' }
  const paragraph = (obj: Obj) => obj.content.children[0].children[0]

  it('is written for a simple text, which then keeps its width so the alignment can show', async () => {
    const { T } = await sent('penpot_add_shapes', { shapes: [{ ...base, characters: 'Centred', textAlign: 'center' }] })
    expect(paragraph(T!)['text-align']).toBe('center')
    // "auto-width" would hug the text, leaving nothing to centre in.
    expect(T!['grow-type']).toBe('auto-height')
  })

  it('leaves the grow mode alone when it is given, or when the text is left-aligned', async () => {
    const added = await sent('penpot_add_shapes', {
      shapes: [
        { ...base, name: 'fixed', characters: 'x', textAlign: 'right', growType: 'fixed' },
        { ...base, name: 'left', paragraphs: [{ textAlign: 'left', ranges: [{ text: 'x' }] }] },
        { ...base, name: 'rich', paragraphs: [{ textAlign: 'center', ranges: [{ text: 'x' }] }] },
      ],
    })
    expect(added.fixed!['grow-type']).toBe('fixed')
    expect(added.left!['grow-type']).toBe('auto-width')
    expect(added.rich!['grow-type']).toBe('auto-height')
  })
})
