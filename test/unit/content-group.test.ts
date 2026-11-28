/**
 * Unit tests for penpot_group_shapes and penpot_ungroup_shapes.
 *
 * These tests exercise the pure logic of grouping/ungrouping: bounding-box
 * computation, z-order insertion/replacement, reparenting, and error paths.
 * No network calls are made — the PenpotRpcClient is fully mocked.
 */

import { describe, it, expect, vi } from 'vitest'
import { contentTools } from '../../src/tools/content.js'
import { ROOT_FRAME_ID } from '../../src/shape-builders.js'
import type { PenpotRpcClient } from '../../src/rpc-client.js'
import { TransitKeyword, TransitUuid } from '../../src/transit.js'
import type { ZodType } from 'zod'

// ── helpers ─────────────────────────────────────────────────────────────────

type AnyTool = {
  name: string
  description: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  inputSchema: ZodType<any>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (client: PenpotRpcClient, input: any) => Promise<unknown>
}

const TOOLS = contentTools('/dev/null') as unknown as AnyTool[]

function getTool(name: string): AnyTool {
  const t = TOOLS.find((t) => t.name === name)
  if (!t) throw new Error(`Tool not found: ${name}`)
  return t
}

/** Minimal shape node as returned by get-file (camelCase). */
function makeShape(
  id: string,
  type: string,
  x: number,
  y: number,
  w: number,
  h: number,
  parentId: string,
  frameId: string,
  shapes: string[] = [],
): Record<string, unknown> {
  return {
    id,
    type,
    x,
    y,
    width: w,
    height: h,
    rotation: 0,
    parentId,
    frameId,
    'parent-id': parentId,
    'frame-id': frameId,
    transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    transformInverse: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    'transform-inverse': { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    hideFillOnExport: false,
    'hide-fill-on-export': false,
    selrect: { x, y, width: w, height: h, x1: x, y1: y, x2: x + w, y2: y + h },
    shapes,
    fills: [],
    strokes: [],
    shadows: [],
  }
}

/** Build a mock root frame with the given child ids in its shapes array. */
function makeRootFrame(childIds: string[]): Record<string, unknown> {
  return makeShape(ROOT_FRAME_ID, 'frame', 0, 0, 1920, 1080, ROOT_FRAME_ID, ROOT_FRAME_ID, childIds)
}

/**
 * Build a minimal mock PenpotRpcClient whose getFile returns a page
 * containing `objects`, and whose updateFile resolves to `{ revn: 1 }`.
 * Both methods are vi.fn() spies so tests can assert the calls.
 */
function makeClient(pageId: string, objects: Record<string, Record<string, unknown>>): PenpotRpcClient {
  return {
    getFile: vi.fn().mockResolvedValue({
      id: 'file1',
      revn: 0,
      vern: 0,
      data: {
        pages: [pageId],
        pagesIndex: {
          [pageId]: { name: 'Page 1', objects },
        },
      },
    }),
    updateFile: vi.fn().mockResolvedValue({ revn: 1 }),
    updateFileTransit: vi.fn().mockResolvedValue({ revn: 1 }),
  } as unknown as PenpotRpcClient
}

// ── penpot_group_shapes ──────────────────────────────────────────────────────

/**
 * The changes a tool sent through `updateFileTransit`, with transit keywords and UUIDs unwrapped
 * to their plain names/values so they can be compared as ordinary objects.
 */
function sentTransitChanges(client: PenpotRpcClient): Array<Record<string, any>> {
  const unwrap = (value: unknown): unknown => {
    if (value instanceof TransitKeyword) return value.name
    if (value instanceof TransitUuid) return value.value
    if (Array.isArray(value)) return value.map(unwrap)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unwrap(v)]))
    return value
  }
  const calls = (client.updateFileTransit as ReturnType<typeof vi.fn>).mock.calls
  expect(calls).toHaveLength(1)
  // Group and ungroup are Penpot's own structural changes; none of it goes out as JSON.
  expect(client.updateFile).not.toHaveBeenCalled()
  return unwrap(calls[0]![3]) as Array<Record<string, any>>
}

describe('penpot_group_shapes', () => {
  const tool = getTool('penpot_group_shapes')

  it('adds an empty group where the lowest selected shape sits, then moves the shapes into it', async () => {
    // shape-b: (20,20) 80×40 and shape-c: (200,200) 50×50 → union (20,20)–(250,250)
    const objects = {
      [ROOT_FRAME_ID]: makeRootFrame(['shape-a', 'shape-b', 'shape-c']),
      'shape-a': makeShape('shape-a', 'rect', 10, 10, 100, 50, ROOT_FRAME_ID, ROOT_FRAME_ID),
      'shape-b': makeShape('shape-b', 'rect', 20, 20, 80, 40, ROOT_FRAME_ID, ROOT_FRAME_ID),
      'shape-c': makeShape('shape-c', 'rect', 200, 200, 50, 50, ROOT_FRAME_ID, ROOT_FRAME_ID),
    }
    const client = makeClient(PAGE, objects)
    // Selected top-first: the children must still go in bottom-to-top, as the parent has them.
    const result = await tool.handler(client, {
      fileId: 'file1',
      pageId: PAGE,
      shapeIds: ['shape-c', 'shape-b'],
      name: 'MyGroup',
      groupId: 'group-1',
    })

    expect(result).toMatchObject({ groupId: 'group-1', parentId: ROOT_FRAME_ID, childIds: ['shape-b', 'shape-c'], revn: 1 })
    const [addGroup, move] = sentTransitChanges(client)
    expect(addGroup).toMatchObject({ type: 'add-obj', id: 'group-1', 'parent-id': ROOT_FRAME_ID, index: 1 })
    expect(addGroup!.obj).toMatchObject({ type: 'group', name: 'MyGroup', x: 20, y: 20, width: 230, height: 230, shapes: [] })
    expect(move).toEqual({ type: 'mov-objects', 'page-id': PAGE, 'parent-id': 'group-1', shapes: ['shape-b', 'shape-c'], index: 0 })
  })

  it('generates a random UUID for groupId when not supplied', async () => {
    const objects = {
      [ROOT_FRAME_ID]: makeRootFrame(['shape-a']),
      'shape-a': makeShape('shape-a', 'rect', 0, 0, 10, 10, ROOT_FRAME_ID, ROOT_FRAME_ID),
    }
    const client = makeClient(PAGE, objects)
    const result = (await tool.handler(client, { fileId: 'file1', pageId: PAGE, shapeIds: ['shape-a'], name: 'G' })) as { groupId: string }
    expect(result.groupId).toMatch(/^[0-9a-f-]{36}$/)
    expect(sentTransitChanges(client)[1]!['parent-id']).toBe(result.groupId)
  })
  const PAGE = 'page1'

  it('throws if a shape is not found on the page', async () => {
    const shapeA = makeShape('shape-a', 'rect', 0, 0, 10, 10, ROOT_FRAME_ID, ROOT_FRAME_ID)
    const root = makeRootFrame(['shape-a'])
    const client = makeClient(PAGE, { [ROOT_FRAME_ID]: root, 'shape-a': shapeA })

    await expect(
      tool.handler(client, { fileId: 'file1', pageId: PAGE, shapeIds: ['shape-a', 'missing'], name: 'G' }),
    ).rejects.toThrow('missing')
  })

  it('throws if shapes have different parents', async () => {
    // shape-b lives inside a sub-frame, not in the root
    const shapeA = makeShape('shape-a', 'rect', 0, 0, 10, 10, ROOT_FRAME_ID, ROOT_FRAME_ID)
    const subFrame = makeShape('sub-frame', 'frame', 100, 100, 200, 200, ROOT_FRAME_ID, ROOT_FRAME_ID, ['shape-b'])
    const shapeB = makeShape('shape-b', 'rect', 110, 110, 50, 50, 'sub-frame', 'sub-frame')
    const root = makeRootFrame(['shape-a', 'sub-frame'])
    const objects = { [ROOT_FRAME_ID]: root, 'shape-a': shapeA, 'sub-frame': subFrame, 'shape-b': shapeB }

    const client = makeClient(PAGE, objects)
    await expect(
      tool.handler(client, { fileId: 'file1', pageId: PAGE, shapeIds: ['shape-a', 'shape-b'], name: 'G' }),
    ).rejects.toThrow(/same parent/)
  })

  it('throws if the page is not found', async () => {
    const client = makeClient(PAGE, {})
    await expect(
      tool.handler(client, { fileId: 'file1', pageId: 'nonexistent', shapeIds: ['x'], name: 'G' }),
    ).rejects.toThrow('nonexistent')
  })
})

// ── penpot_ungroup_shapes ────────────────────────────────────────────────────

describe('penpot_ungroup_shapes', () => {
  const tool = getTool('penpot_ungroup_shapes')

  it('moves the children out to where the group sits, then deletes the group', async () => {
    const objects = {
      [ROOT_FRAME_ID]: makeRootFrame(['shape-x', 'group-1', 'shape-y']),
      'shape-x': makeShape('shape-x', 'rect', 0, 0, 10, 10, ROOT_FRAME_ID, ROOT_FRAME_ID),
      'shape-y': makeShape('shape-y', 'rect', 0, 0, 10, 10, ROOT_FRAME_ID, ROOT_FRAME_ID),
      'group-1': { ...makeShape('group-1', 'group', 0, 0, 100, 100, ROOT_FRAME_ID, ROOT_FRAME_ID), shapes: ['child-a', 'child-b'] },
      'child-a': makeShape('child-a', 'rect', 0, 0, 10, 10, 'group-1', ROOT_FRAME_ID),
      'child-b': makeShape('child-b', 'rect', 0, 0, 10, 10, 'group-1', ROOT_FRAME_ID),
    }
    const client = makeClient(PAGE, objects)
    const result = await tool.handler(client, { fileId: 'file1', pageId: PAGE, groupId: 'group-1' })

    expect(result).toMatchObject({ ungroupedShapeIds: ['child-a', 'child-b'], parentId: ROOT_FRAME_ID, revn: 1 })
    // The move must come first: deleting a group takes whatever children it still has with it.
    expect(sentTransitChanges(client)).toEqual([
      { type: 'mov-objects', 'page-id': PAGE, 'parent-id': ROOT_FRAME_ID, shapes: ['child-a', 'child-b'], index: 1 },
      { type: 'del-obj', 'page-id': PAGE, id: 'group-1' },
    ])
  })
  const PAGE = 'page1'

  it('throws if the shape is not a group', async () => {
    const shapeA = makeShape('shape-a', 'rect', 0, 0, 10, 10, ROOT_FRAME_ID, ROOT_FRAME_ID)
    const root = makeRootFrame(['shape-a'])
    const client = makeClient(PAGE, { [ROOT_FRAME_ID]: root, 'shape-a': shapeA })

    await expect(
      tool.handler(client, { fileId: 'file1', pageId: PAGE, groupId: 'shape-a' }),
    ).rejects.toThrow(/not a group/)
  })

  it('throws if the group is not found on the page', async () => {
    const root = makeRootFrame([])
    const client = makeClient(PAGE, { [ROOT_FRAME_ID]: root })

    await expect(
      tool.handler(client, { fileId: 'file1', pageId: PAGE, groupId: 'missing-grp' }),
    ).rejects.toThrow('missing-grp')
  })

  it('throws if the page is not found', async () => {
    const client = makeClient(PAGE, {})
    await expect(
      tool.handler(client, { fileId: 'file1', pageId: 'bad-page', groupId: 'grp' }),
    ).rejects.toThrow('bad-page')
  })

})

// ── tool registration ────────────────────────────────────────────────────────

describe('group/ungroup tool registration', () => {
  it('both tools are registered in contentTools', () => {
    const names = TOOLS.map((t) => t.name)
    expect(names).toContain('penpot_group_shapes')
    expect(names).toContain('penpot_ungroup_shapes')
  })

  it('penpot_group_shapes has a non-empty description', () => {
    expect(getTool('penpot_group_shapes').description.trim().length).toBeGreaterThan(0)
  })

  it('penpot_ungroup_shapes has a non-empty description', () => {
    expect(getTool('penpot_ungroup_shapes').description.trim().length).toBeGreaterThan(0)
  })

  it('penpot_group_shapes schema validates minimal valid input', () => {
    const schema = getTool('penpot_group_shapes').inputSchema
    expect(() =>
      schema.parse({ fileId: 'f', pageId: 'p', shapeIds: ['shape-a'] }),
    ).not.toThrow()
  })

  it('penpot_group_shapes schema rejects empty shapeIds', () => {
    const schema = getTool('penpot_group_shapes').inputSchema
    expect(() =>
      schema.parse({ fileId: 'f', pageId: 'p', shapeIds: [] }),
    ).toThrow()
  })

  it('penpot_ungroup_shapes schema validates minimal valid input', () => {
    const schema = getTool('penpot_ungroup_shapes').inputSchema
    expect(() =>
      schema.parse({ fileId: 'f', pageId: 'p', groupId: 'grp-id' }),
    ).not.toThrow()
  })
})
