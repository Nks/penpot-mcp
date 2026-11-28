/**
 * Unit tests for prototype support: interactions on shapes (penpot_add_shapes, penpot_update_shapes,
 * penpot_batch), flows (penpot_set_flow / penpot_delete_flow / penpot_list_flows), reading links back
 * (penpot_get_shape, penpot_find_shapes), and what cloning and deleting do to them. Also, on the same
 * fixture page: cloning onto another page, and what a clone or a placed copy makes of a component.
 * PenpotRpcClient is fully mocked.
 */
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { advanceShapeRef, contentTools, nestingLevelDelta } from '../../src/tools/content.js'
import { buildInteractions, interactionSchema, prototypeTools, readInteractions, remapClonedInteractions } from '../../src/tools/prototype.js'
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
const TOOLS = [...contentTools(TOKENS), ...prototypeTools('https://penpot.test/')] as unknown as AnyTool[]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
const FLOW_ID = '11111111-1111-4111-8111-111111111111'

function shape(id: string, type: string, extra: Obj = {}): Obj {
  return {
    id, type, name: id, x: 0, y: 0, width: 100, height: 40, rotation: 0,
    parentId: ROOT_FRAME_ID, frameId: ROOT_FRAME_ID,
    transform: IDENTITY, transformInverse: IDENTITY,
    selrect: { x: 0, y: 0, width: 100, height: 40, x1: 0, y1: 0, x2: 100, y2: 40 },
    points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 0, y: 40 }],
    fills: [], strokes: [], shadows: [],
    ...extra,
  }
}

/** Two screens and a menu at the top level; `home` holds a button and a card (a nested board). */
function page(): Record<string, Obj> {
  return {
    [ROOT_FRAME_ID]: shape(ROOT_FRAME_ID, 'frame', { shapes: ['home', 'detail', 'menu'] }),
    home: shape('home', 'frame', { shapes: ['button', 'card'] }),
    button: shape('button', 'rect', { parentId: 'home', frameId: 'home' }),
    card: shape('card', 'frame', { parentId: 'home', frameId: 'home', shapes: [] }),
    detail: shape('detail', 'frame', { shapes: ['back'] }),
    back: shape('back', 'rect', {
      parentId: 'detail', frameId: 'detail',
      // As Penpot's editor writes a link: with leftovers that do not apply to "navigate".
      interactions: [{ eventType: 'click', actionType: 'navigate', destination: 'home', preserveScroll: false, positionRelativeTo: 'back' }],
    }),
    menu: shape('menu', 'frame', { shapes: [] }),
  }
}

function makeClient(objects: Record<string, Obj> = page(), flows?: Obj) {
  const file = { id: 'file-1', revn: 0, vern: 0, data: { pages: ['page-1'], pagesIndex: { 'page-1': { name: 'P', objects, ...(flows && { flows }) } } } }
  return {
    getFile: vi.fn(async () => file),
    getFileLibraries: vi.fn().mockResolvedValue([]),
    updateFile: vi.fn().mockResolvedValue({ revn: 1 }),
    updateFileTransit: vi.fn().mockResolvedValue({ revn: 2 }),
  } as unknown as PenpotRpcClient
}

async function run(name: string, client: PenpotRpcClient, input: Obj): Promise<Obj> {
  const tool = TOOLS.find((t) => t.name === name)!
  return (await tool.handler(client, tool.inputSchema.parse({ fileId: 'file-1', pageId: 'page-1', ...input }))) as Obj
}
/** The changes a tool sent to update-file. */
function changes(client: PenpotRpcClient): Obj[] {
  const calls = (client.updateFile as ReturnType<typeof vi.fn>).mock.calls
  expect(calls).toHaveLength(1)
  return calls[0]![3] as Obj[]
}
const sentShapes = (client: PenpotRpcClient) => Object.fromEntries(changes(client).filter((c) => c.type === 'add-obj').map((c) => [c.id, c.obj])) as Record<string, Obj>

const build = (spec: Obj, on: Obj = { id: 'button', type: 'rect', frameId: 'home' }) =>
  buildInteractions([interactionSchema.parse(spec)], on as { id: string; type: string }, page(), 'test')[0] as Obj

describe('buildInteractions', () => {
  it('reads a bare destination as "on click, go to that board"', () => {
    expect(build({ destinationId: 'detail' })).toEqual({
      'event-type': 'click', 'action-type': 'navigate', destination: 'detail', 'preserve-scroll': false,
    })
  })

  it('gives an overlay Penpot\'s own placing: centred, or manual when a position is given', () => {
    expect(build({ eventType: 'mouse-enter', actionType: 'open-overlay', destinationId: 'menu' })).toEqual({
      'event-type': 'mouse-enter', 'action-type': 'open-overlay', destination: 'menu',
      'overlay-pos-type': 'center', 'overlay-position': { x: 0, y: 0 },
    })
    expect(build({ actionType: 'toggle-overlay', destinationId: 'menu', overlayPosition: { x: 8, y: 16 }, closeClickOutside: true, backgroundOverlay: true, positionRelativeTo: 'button' })).toMatchObject({
      'overlay-pos-type': 'manual', 'overlay-position': { x: 8, y: 16 },
      'close-click-outside': true, 'background-overlay': true, 'position-relative-to': 'button',
    })
  })

  it('closes the overlay the shape is on when "close-overlay" names no board', () => {
    expect(build({ eventType: 'mouse-leave', actionType: 'close-overlay' })).toEqual({ 'event-type': 'mouse-leave', 'action-type': 'close-overlay' })
  })

  it('fills in what Penpot\'s schema requires of each animation', () => {
    expect(build({ destinationId: 'detail', animation: { animationType: 'dissolve' } }).animation).toEqual({
      'animation-type': 'dissolve', duration: 300, easing: 'linear',
    })
    expect(build({ destinationId: 'detail', animation: { animationType: 'slide', duration: 200, easing: 'ease-out', direction: 'up' } }).animation).toEqual({
      'animation-type': 'slide', duration: 200, easing: 'ease-out', direction: 'up', way: 'in', 'offset-effect': false,
    })
    expect(build({ destinationId: 'detail', animation: { animationType: 'push' } }).animation).toEqual({
      'animation-type': 'push', duration: 300, easing: 'linear', direction: 'right',
    })
  })

  it('waits 600 ms by default on a board\'s "after-delay"', () => {
    expect(build({ eventType: 'after-delay', destinationId: 'detail' }, { id: 'home', type: 'frame', frameId: ROOT_FRAME_ID })).toMatchObject({
      'event-type': 'after-delay', delay: 600,
    })
  })

  it('leaves out fields that do not apply to the action, as a link read back from Penpot may carry them', () => {
    const wire = build({ destinationId: 'detail', url: 'https://example.com', positionRelativeTo: 'button', overlayPosType: 'center', delay: 5 })
    expect(Object.keys(wire).sort()).toEqual(['action-type', 'destination', 'event-type', 'preserve-scroll'])
    expect(build({ actionType: 'prev-screen', destinationId: 'detail', animation: { animationType: 'push' } })).toEqual({
      'event-type': 'click', 'action-type': 'prev-screen',
    })
    expect(build({ actionType: 'open-url', url: 'https://example.com/a?b=1' })).toEqual({
      'event-type': 'click', 'action-type': 'open-url', url: 'https://example.com/a?b=1',
    })
  })

  it.each([
    [{ actionType: 'navigate' }, /needs a destinationId/],
    [{ actionType: 'open-overlay' }, /needs a destinationId/],
    [{ destinationId: 'nowhere' }, /not a board at the top level/],
    [{ destinationId: 'card' }, /not a board at the top level/], // a board inside a board
    [{ destinationId: 'back' }, /not a board at the top level/], // not a board
    [{ destinationId: 'home' }, /cannot link to itself or to the board it is on/],
    [{ eventType: 'after-delay', destinationId: 'detail' }, /"after-delay" only works on a board/],
    [{ actionType: 'open-overlay', destinationId: 'menu', animation: { animationType: 'push' } }, /"push" animation only works with actionType "navigate"/],
    [{ actionType: 'open-url' }, /needs an http\(s\) "url"/],
    [{ actionType: 'open-url', url: 'javascript:alert(1)' }, /needs an http\(s\) "url"/],
    [{ actionType: 'open-overlay', destinationId: 'menu', positionRelativeTo: 'ghost' }, /positionRelativeTo ghost is not a shape/],
  ])('refuses %j', (spec, message) => {
    expect(() => build(spec)).toThrow(message)
    expect(() => build(spec)).toThrow('test: interaction 0 of shape button')
  })
})

describe('readInteractions / remapClonedInteractions', () => {
  it('returns links in the form the tools take them, with the destination named', () => {
    const objects = page()
    expect(readInteractions(objects.back!, objects)).toEqual([
      { eventType: 'click', actionType: 'navigate', preserveScroll: false, positionRelativeTo: 'back', destinationId: 'home', destinationName: 'home' },
    ])
    expect(readInteractions(objects.button!, objects)).toBeUndefined()
    expect(readInteractions({ interactions: [{ eventType: 'click', actionType: 'navigate', destination: null }] }, objects)).toEqual([
      { eventType: 'click', actionType: 'navigate' },
    ])
  })

  it('what it returns can be written back unchanged', () => {
    const objects = page()
    const specs = readInteractions(objects.back!, objects)!.map((spec) => interactionSchema.parse(spec))
    expect(buildInteractions(specs, { id: 'back', type: 'rect', frameId: 'detail' }, objects, 'test')).toEqual([
      { 'event-type': 'click', 'action-type': 'navigate', destination: 'home', 'preserve-scroll': false },
    ])
  })

  it('points a copied link at the copy of its board, and reports the ones that still lead outside', () => {
    const copies = [
      { id: 'back-2', obj: { interactions: [{ actionType: 'navigate', destination: 'home', positionRelativeTo: 'back' }, { actionType: 'open-overlay', destination: 'menu' }, { actionType: 'prev-screen' }] } as Obj },
      { id: 'plain-2', obj: {} as Obj },
    ]
    const outside = remapClonedInteractions(copies, new Map([['home', 'home-2'], ['back', 'back-2']]))
    expect(copies[0]!.obj.interactions).toEqual([
      { actionType: 'navigate', destination: 'home-2', positionRelativeTo: 'back-2' },
      { actionType: 'open-overlay', destination: 'menu' },
      { actionType: 'prev-screen' },
    ])
    expect(outside).toEqual([{ shapeId: 'back-2', destinationId: 'menu' }])
  })

  it('takes the links that lead outside the copies off them when told to, and says which', () => {
    const copies = [
      {
        id: 'back-2',
        obj: {
          interactions: [
            { actionType: 'navigate', destination: 'home', positionRelativeTo: 'card' },
            { actionType: 'open-overlay', destination: 'menu' },
            { actionType: 'prev-screen' },
          ],
        } as Obj,
      },
      { id: 'only-2', obj: { interactions: [{ actionType: 'navigate', destination: 'menu' }] } as Obj },
    ]
    const outside = remapClonedInteractions(copies, new Map([['home', 'home-2']]), true)
    // The link to the copied board stays, without its anchor on a shape that was left behind.
    expect(copies[0]!.obj.interactions).toEqual([{ actionType: 'navigate', destination: 'home-2' }, { actionType: 'prev-screen' }])
    expect(copies[1]!.obj).not.toHaveProperty('interactions')
    expect(outside).toEqual([{ shapeId: 'back-2', destinationId: 'menu' }, { shapeId: 'only-2', destinationId: 'menu' }])
  })
})

describe('interactions on penpot_add_shapes', () => {
  it('writes a hotspot with its link, to a board made later in the same call', async () => {
    const client = makeClient()
    const board = '22222222-2222-4222-8222-222222222222'
    const result = await run('penpot_add_shapes', client, {
      shapes: [
        { type: 'rect', name: 'Hotspot', x: 0, y: 0, width: 10, height: 10, parentId: 'home', interactions: [{ destinationId: board }] },
        { type: 'frame', id: board, name: 'New screen', x: 500, y: 0, width: 100, height: 100 },
      ],
    })
    const hotspot = sentShapes(client)[result.shapeIds[0]]!
    expect(hotspot['frame-id']).toBe('home')
    expect(hotspot.interactions).toEqual([{ 'event-type': 'click', 'action-type': 'navigate', destination: board, 'preserve-scroll': false }])
  })

  it('refuses the whole call when a link leads nowhere', async () => {
    const client = makeClient()
    await expect(
      run('penpot_add_shapes', client, { shapes: [{ type: 'rect', name: 'Hotspot', x: 0, y: 0, width: 10, height: 10, parentId: 'home', interactions: [{ destinationId: 'card' }] }] }),
    ).rejects.toThrow(/penpot_add_shapes: interaction 0 of shape .*: destination card is not a board at the top level/)
    expect(client.updateFile).not.toHaveBeenCalled()
  })

  it('hides a board made inside another board from the viewer, and no other', async () => {
    const client = makeClient()
    const result = await run('penpot_add_shapes', client, {
      shapes: [
        { type: 'frame', name: 'Screen', x: 0, y: 0, width: 100, height: 100 },
        { type: 'frame', name: 'Card', x: 0, y: 0, width: 50, height: 50, parentId: 'home' },
        { type: 'frame', name: 'Shown card', x: 0, y: 0, width: 50, height: 50, parentId: 'home', hideInViewer: false },
        { type: 'frame', name: 'Hidden screen', x: 0, y: 0, width: 50, height: 50, hideInViewer: true },
        { type: 'rect', name: 'Rect', x: 0, y: 0, width: 50, height: 50, parentId: 'home' },
      ],
    })
    const sent = sentShapes(client)
    expect(result.shapeIds.map((id: string) => sent[id]!['hide-in-viewer'])).toEqual([undefined, true, undefined, true, undefined])
  })
})

describe('interactions on penpot_update_shapes', () => {
  it('replaces the shape\'s links and leaves the rest of the shape alone', async () => {
    const client = makeClient()
    await run('penpot_update_shapes', client, {
      patches: [{ shapeId: 'back', interactions: [{ eventType: 'mouse-enter', actionType: 'open-overlay', destinationId: 'menu' }, { eventType: 'mouse-leave', actionType: 'close-overlay', destinationId: 'menu' }] }],
    })
    const back = sentShapes(client).back!
    expect(back.interactions).toEqual([
      { 'event-type': 'mouse-enter', 'action-type': 'open-overlay', destination: 'menu', 'overlay-pos-type': 'center', 'overlay-position': { x: 0, y: 0 } },
      { 'event-type': 'mouse-leave', 'action-type': 'close-overlay', destination: 'menu' },
    ])
    expect(back).toMatchObject({ name: 'back', 'parent-id': 'detail', 'frame-id': 'detail', x: 0, width: 100 })
  })

  it('keeps the links when the patch says nothing about them', async () => {
    const client = makeClient()
    await run('penpot_update_shapes', client, { patches: [{ shapeId: 'back', name: 'Back' }] })
    expect(sentShapes(client).back!.interactions).toEqual(page().back!.interactions)
  })

  it.each([[{ clearInteractions: true }], [{ interactions: [] }]])('removes them with %j', async (patch) => {
    const client = makeClient()
    await run('penpot_update_shapes', client, { patches: [{ shapeId: 'back', ...patch }] })
    expect(sentShapes(client).back).not.toHaveProperty('interactions')
  })

  it('validates against the shape being patched', async () => {
    await expect(run('penpot_update_shapes', makeClient(), { patches: [{ shapeId: 'back', interactions: [{ destinationId: 'detail' }] }] })).rejects.toThrow(
      /penpot_update_shapes: interaction 0 of shape back: a shape cannot link to itself or to the board it is on/,
    )
    const client = makeClient()
    await run('penpot_update_shapes', client, { patches: [{ shapeId: 'home', interactions: [{ eventType: 'after-delay', delay: 1500, destinationId: 'detail' }] }] })
    expect(sentShapes(client).home!.interactions).toEqual([
      { 'event-type': 'after-delay', 'action-type': 'navigate', destination: 'detail', delay: 1500, 'preserve-scroll': false },
    ])
  })

  it('sets and unsets a board\'s "hidden from the viewer" flag under the one name Penpot returned it by', async () => {
    const hide = makeClient()
    await run('penpot_update_shapes', hide, { patches: [{ shapeId: 'card', hideInViewer: true }] })
    expect(sentShapes(hide).card).toMatchObject({ hideInViewer: true })
    expect(sentShapes(hide).card).not.toHaveProperty('hide-in-viewer')

    const objects = page()
    objects.card!.hideInViewer = true
    const show = makeClient(objects)
    await run('penpot_update_shapes', show, { patches: [{ shapeId: 'card', hideInViewer: false }] })
    expect(sentShapes(show).card).not.toHaveProperty('hideInViewer')
  })
})

describe('interactions in penpot_batch', () => {
  it('links to a board created earlier in the same batch, and cleans up after a deleted one', async () => {
    const board = '33333333-3333-4333-8333-333333333333'
    const client = makeClient(page(), { [FLOW_ID]: { id: FLOW_ID, name: 'Main', startingFrame: 'home' } })
    const result = await run('penpot_batch', client, {
      ops: [
        { op: 'create', shape: { type: 'frame', id: board, name: 'New', x: 900, y: 0, width: 100, height: 100 } },
        { op: 'update', patch: { shapeId: 'button', interactions: [{ destinationId: board }] } },
        { op: 'delete', shapeId: 'home' },
      ],
    })
    const sent = changes(client)
    // `button` was on the deleted board, so it is not written again; `back` led to it.
    expect(sent.map((c) => `${c.type}:${c.id}`)).toEqual([`add-obj:${board}`, 'add-obj:button', 'del-obj:home', `set-flow:${FLOW_ID}`, 'add-obj:back'])
    expect(sent[1]!.obj.interactions[0]).toMatchObject({ destination: board })
    expect(sent[3]).toEqual({ type: 'set-flow', 'page-id': 'page-1', id: FLOW_ID, params: null })
    expect(sent[4]!.obj).not.toHaveProperty('interactions')
    expect(result).toMatchObject({ deletedFlowIds: [FLOW_ID], unlinkedShapeIds: ['back'] })
  })
})

describe('penpot_delete_shapes', () => {
  it('removes the flow that started on a deleted board and the links that led to it', async () => {
    const objects = page()
    objects.button!.interactions = [
      { eventType: 'click', actionType: 'navigate', destination: 'detail' },
      { eventType: 'mouse-enter', actionType: 'open-overlay', destination: 'menu' },
    ]
    const client = makeClient(objects, {
      [FLOW_ID]: { id: FLOW_ID, name: 'Detail first', startingFrame: 'detail' },
      other: { id: 'other', name: 'Main', startingFrame: 'home' },
    })
    const result = await run('penpot_delete_shapes', client, { shapeIds: ['detail'] })
    const sent = changes(client)
    expect(sent.map((c) => `${c.type}:${c.id}`)).toEqual(['del-obj:detail', `set-flow:${FLOW_ID}`, 'add-obj:button'])
    expect(sent[2]!.obj.interactions).toEqual([{ eventType: 'mouse-enter', actionType: 'open-overlay', destination: 'menu' }])
    expect(result).toEqual({ deletedShapeIds: ['detail'], revn: 1, deletedFlowIds: [FLOW_ID], unlinkedShapeIds: ['button'] })
  })

  it('sends only the deletion when nothing led to the deleted shapes', async () => {
    const client = makeClient()
    const result = await run('penpot_delete_shapes', client, { shapeIds: ['card'] })
    expect(changes(client)).toEqual([{ type: 'del-obj', id: 'card', 'page-id': 'page-1' }])
    expect(result).toEqual({ deletedShapeIds: ['card'], revn: 1 })
  })
})

describe('penpot_clone_shapes', () => {
  it('links the clones to each other when linked boards are cloned together', async () => {
    const objects = page()
    objects.button!.interactions = [{ eventType: 'click', actionType: 'navigate', destination: 'detail' }]
    const client = makeClient(objects)
    const result = await run('penpot_clone_shapes', client, { shapeIds: ['home', 'detail'], dy: 1000 })
    const [homeCopy, detailCopy] = result.clonedRootIds as [string, string]
    const sent = sentShapes(client)
    const copyOf = (name: string) => Object.values(sent).find((obj) => obj.name === name)!
    expect(copyOf('button').interactions[0].destination).toBe(detailCopy)
    expect(copyOf('back').interactions[0]).toMatchObject({ destination: homeCopy, positionRelativeTo: copyOf('back').id })
    expect(result).not.toHaveProperty('externalLinks')
  })

  it('says which copied links still lead to a board outside the call', async () => {
    const client = makeClient()
    const result = await run('penpot_clone_shapes', client, { shapeIds: ['detail'], dy: 1000 })
    const backCopy = Object.values(sentShapes(client)).find((obj) => obj.name === 'back')!
    expect(backCopy.interactions[0].destination).toBe('home')
    expect(result.externalLinks).toEqual([{ shapeId: backCopy.id, destinationId: 'home' }])
  })
})

describe('penpot_clone_shapes onto another page', () => {
  /** `makeClient` with a second page, "page-2", that holds one board: `shelf`. */
  async function twoPages(objects: Record<string, Obj> = page()) {
    const client = makeClient(objects)
    const file = (await client.getFile('file-1')) as Obj
    file.data.pagesIndex['page-2'] = {
      name: 'Q',
      objects: { [ROOT_FRAME_ID]: shape(ROOT_FRAME_ID, 'frame', { shapes: ['shelf'] }), shelf: shape('shelf', 'frame', { shapes: [] }) },
    }
    return client
  }
  const copyOf = (client: PenpotRpcClient, name: string) => Object.values(sentShapes(client)).find((obj) => obj.name === name)!

  it('puts the copies at the top level of the target page, where they were on their own', async () => {
    const objects = page()
    Object.assign(objects.button!, { x: 30, y: 50 })
    const client = await twoPages(objects)
    // A whole board, and a shape taken out of another board.
    const result = await run('penpot_clone_shapes', client, { shapeIds: ['home', 'back'], targetPageId: 'page-2' })
    const sent = changes(client)
    expect(sent.map((c) => [c.type, c['page-id']])).toEqual(Array(4).fill(['add-obj', 'page-2']))
    const [homeCopy, backCopy] = result.clonedRootIds as [string, string]
    expect(sent.find((c) => c.id === homeCopy)).toMatchObject({ 'parent-id': ROOT_FRAME_ID, 'frame-id': ROOT_FRAME_ID })
    expect(sent.find((c) => c.id === backCopy)).toMatchObject({ 'parent-id': ROOT_FRAME_ID, 'frame-id': ROOT_FRAME_ID })
    expect(copyOf(client, 'button')).toMatchObject({ 'parent-id': homeCopy, 'frame-id': homeCopy, x: 30, y: 50 })
    expect(copyOf(client, 'card')).toMatchObject({ 'parent-id': homeCopy, 'frame-id': homeCopy })
    expect(copyOf(client, 'home').shapes).toEqual([copyOf(client, 'button').id, copyOf(client, 'card').id])
  })

  it('puts them under a shape of the target page when one is named, a board there hidden from the viewer', async () => {
    const client = await twoPages()
    await run('penpot_clone_shapes', client, { shapeIds: ['home'], targetPageId: 'page-2', parentId: 'shelf', dx: 5 })
    expect(copyOf(client, 'home')).toMatchObject({ 'parent-id': 'shelf', 'frame-id': 'shelf', hideInViewer: true, x: 5 })
    expect(copyOf(client, 'button')).not.toHaveProperty('hideInViewer')
    // `detail` is a board of the page the shapes come from, not of the target page.
    await expect(run('penpot_clone_shapes', client, { shapeIds: ['home'], targetPageId: 'page-2', parentId: 'detail' })).rejects.toThrow(
      /parent detail not found on page page-2/,
    )
    await expect(run('penpot_clone_shapes', client, { shapeIds: ['home'], targetPageId: 'page-9' })).rejects.toThrow(/target page page-9 not found/)
  })

  it('keeps the links between boards copied together, and drops the ones that would lead back to the source page', async () => {
    const objects = page()
    objects.button!.interactions = [
      { eventType: 'click', actionType: 'navigate', destination: 'detail' },
      { eventType: 'mouse-enter', actionType: 'open-overlay', destination: 'menu' },
    ]
    const client = await twoPages(objects)
    const result = await run('penpot_clone_shapes', client, { shapeIds: ['home', 'detail'], targetPageId: 'page-2' })
    const [homeCopy, detailCopy] = result.clonedRootIds as [string, string]
    expect(copyOf(client, 'button').interactions).toEqual([{ eventType: 'click', actionType: 'navigate', destination: detailCopy }])
    expect(copyOf(client, 'back').interactions[0]).toMatchObject({ destination: homeCopy, positionRelativeTo: copyOf(client, 'back').id })
    expect(result.droppedLinks).toEqual([{ shapeId: copyOf(client, 'button').id, destinationId: 'menu' }])
    expect(result).not.toHaveProperty('externalLinks')
  })

  it('keeps a copy of a component linked to it, and makes a copy of the component out of its main', async () => {
    const objects = page()
    Object.assign(objects.button!, { componentId: 'comp-1', componentFile: 'file-1', componentRoot: true, shapeRef: 'main-button' })
    Object.assign(objects.card!, { componentId: 'comp-2', componentFile: 'file-1', componentRoot: true, mainInstance: true })
    const client = await twoPages(objects)
    await run('penpot_clone_shapes', client, { shapeIds: ['home'], targetPageId: 'page-2' })
    expect(copyOf(client, 'button')).toMatchObject({ componentId: 'comp-1', componentFile: 'file-1', 'component-root': true, shapeRef: 'main-button' })
    // The main stays the component's only one, on its own page.
    expect(copyOf(client, 'card')).toMatchObject({ componentId: 'comp-2', componentFile: 'file-1', 'component-root': true, 'shape-ref': 'card' })
    expect(copyOf(client, 'card')).not.toHaveProperty('mainInstance')
  })
})

describe('components through penpot_clone_shapes and penpot_add_component_instance', () => {
  /** `page()` where `card`, the board inside `home`, is the main of component "comp-1" and holds a label. */
  function withComponent(): Record<string, Obj> {
    const objects = page()
    Object.assign(objects.card!, { componentId: 'comp-1', componentFile: 'file-1', componentRoot: true, mainInstance: true, shapes: ['label'] })
    objects.label = shape('label', 'rect', { parentId: 'card', frameId: 'card' })
    return objects
  }
  async function client(objects: Record<string, Obj> = withComponent()) {
    const made = makeClient(objects)
    const file = (await made.getFile('file-1')) as Obj
    file.data.components = { 'comp-1': { id: 'comp-1', name: 'Card', mainInstanceId: 'card', mainInstancePage: 'page-1' } }
    return made
  }
  const sentNamed = (from: PenpotRpcClient, name: string) => Object.values(sentShapes(from)).find((obj) => obj.name === name)!

  it('clones a main as a copy of its component, on its own or inside its board', async () => {
    for (const shapeIds of [['card'], ['home']]) {
      const cloning = await client()
      await run('penpot_clone_shapes', cloning, { shapeIds, dy: 500 })
      expect(sentNamed(cloning, 'card')).toMatchObject({ componentId: 'comp-1', componentFile: 'file-1', 'component-root': true, 'shape-ref': 'card' })
      expect(sentNamed(cloning, 'card')).not.toHaveProperty('mainInstance')
      expect(sentNamed(cloning, 'label')['shape-ref']).toBe('label')
    }
    // The board around the main is a plain board, and so is what else it holds.
    const board = await client()
    await run('penpot_clone_shapes', board, { shapeIds: ['home'], dy: 500 })
    for (const name of ['home', 'button']) expect(sentNamed(board, name)).not.toHaveProperty('shape-ref')
  })

  it('makes the clone of a copy a nested copy inside a component, and a component root outside one', async () => {
    // `badge`: a copy of another component, nested in the main.
    const objects = withComponent()
    objects.badge = shape('badge', 'rect', { parentId: 'card', frameId: 'card', componentId: 'comp-2', componentFile: 'file-1', shapeRef: 'badge-main' })
    objects.card!.shapes = ['label', 'badge']

    const inside = await client(objects)
    await run('penpot_clone_shapes', inside, { shapeIds: ['badge'], dx: 20 })
    expect(sentNamed(inside, 'badge')).toMatchObject({ 'parent-id': 'card', componentId: 'comp-2', shapeRef: 'badge-main' })
    expect(sentNamed(inside, 'badge')).not.toHaveProperty('component-root')

    const outside = await client(objects)
    await run('penpot_clone_shapes', outside, { shapeIds: ['badge'], parentId: ROOT_FRAME_ID })
    expect(sentNamed(outside, 'badge')).toMatchObject({ 'parent-id': ROOT_FRAME_ID, componentId: 'comp-2', 'component-root': true })
  })

  it('clones nothing into a board of variants, and a variant elsewhere as a copy of its component', async () => {
    const objects = withComponent()
    Object.assign(objects.home!, { isVariantContainer: true, variantId: 'home' })
    Object.assign(objects.card!, { variantId: 'home', variantName: 'Primary' })

    const refused = await client(objects)
    // A variant cloned in place would be a copy sitting among the mains.
    await expect(run('penpot_clone_shapes', refused, { shapeIds: ['card'] })).rejects.toThrow(/takes variants only.*penpot_add_variant/)
    await expect(run('penpot_clone_shapes', refused, { shapeIds: ['menu'], parentId: 'home' })).rejects.toThrow(/takes variants only/)
    expect(refused.updateFile).not.toHaveBeenCalled()

    const elsewhere = await client(objects)
    await run('penpot_clone_shapes', elsewhere, { shapeIds: ['card'], parentId: ROOT_FRAME_ID })
    expect(sentNamed(elsewhere, 'card')).toMatchObject({ componentId: 'comp-1', 'component-root': true, 'shape-ref': 'card' })
    for (const key of ['mainInstance', 'variantId', 'variantName']) expect(sentNamed(elsewhere, 'card')).not.toHaveProperty(key)

    // The whole set: a plain board holding a copy of each variant.
    const set = await client(objects)
    await run('penpot_clone_shapes', set, { shapeIds: ['home'], dy: 500 })
    for (const key of ['isVariantContainer', 'variantId']) expect(sentNamed(set, 'home')).not.toHaveProperty(key)
    expect(sentNamed(set, 'card')).toMatchObject({ 'component-root': true, 'shape-ref': 'card' })
  })

  /**
   * `withComponent()` plus a component "comp-2" (main `badge-main`, holding `dot-main`), a copy of it nested
   * in the main `card`, and a copy of comp-1 on the page (`card-copy`), which holds its own nested copy.
   */
  function withNestedCopies(): Record<string, Obj> {
    const objects = withComponent()
    const add = (id: string, type: string, parentId: string, extra: Obj = {}) => {
      objects[id] = shape(id, type, { parentId, frameId: parentId, ...extra })
      ;((objects[parentId]!.shapes ??= []) as string[]).push(id)
    }
    add('badge-main', 'frame', ROOT_FRAME_ID, { componentId: 'comp-2', componentFile: 'file-1', componentRoot: true, mainInstance: true })
    add('dot-main', 'rect', 'badge-main')
    add('badge-in-main', 'frame', 'card', { componentId: 'comp-2', componentFile: 'file-1', shapeRef: 'badge-main' })
    add('dot-in-main', 'rect', 'badge-in-main', { shapeRef: 'dot-main' })
    add('card-copy', 'frame', ROOT_FRAME_ID, { componentId: 'comp-1', componentFile: 'file-1', componentRoot: true, shapeRef: 'card' })
    add('label-in-copy', 'rect', 'card-copy', { shapeRef: 'label', touched: ['fill-group'] })
    add('badge-in-copy', 'frame', 'card-copy', { componentId: 'comp-2', componentFile: 'file-1', shapeRef: 'badge-in-main' })
    add('dot-in-copy', 'rect', 'badge-in-copy', { shapeRef: 'dot-in-main' })
    return objects
  }
  async function nestedClient() {
    const made = await client(withNestedCopies())
    const file = (await made.getFile('file-1')) as Obj
    file.data.components['comp-2'] = { id: 'comp-2', name: 'Badge', mainInstanceId: 'badge-main', mainInstancePage: 'page-1' }
    file.data.pagesIndex['page-2'] = { name: 'Q', objects: { [ROOT_FRAME_ID]: shape(ROOT_FRAME_ID, 'frame', { shapes: [] }) } }
    return made
  }

  it('links a nested copy that is cloned out of its copy to its own component\'s main', async () => {
    // Out onto the page, and onto another page: a copy of comp-2 standing on its own.
    for (const where of [{ parentId: ROOT_FRAME_ID }, { targetPageId: 'page-2' }]) {
      const out = await nestedClient()
      await run('penpot_clone_shapes', out, { shapeIds: ['badge-in-copy'], ...where })
      expect(sentNamed(out, 'badge-in-copy')).toMatchObject({ componentId: 'comp-2', shapeRef: 'badge-main', 'component-root': true })
      expect(sentNamed(out, 'dot-in-copy').shapeRef).toBe('dot-main')
    }
    // Cloned where it is, or along with the copy it is in, it stays linked to its place in that copy's main.
    const inPlace = await nestedClient()
    await run('penpot_clone_shapes', inPlace, { shapeIds: ['badge-in-copy'], dx: 30 })
    expect(sentNamed(inPlace, 'badge-in-copy')).toMatchObject({ shapeRef: 'badge-in-main', 'parent-id': 'card-copy' })
    expect(sentNamed(inPlace, 'badge-in-copy')).not.toHaveProperty('component-root')
    const whole = await nestedClient()
    await run('penpot_clone_shapes', whole, { shapeIds: ['card-copy'], dy: 500 })
    expect(sentNamed(whole, 'card-copy')).toMatchObject({ shapeRef: 'card', 'component-root': true })
    expect(sentNamed(whole, 'badge-in-copy').shapeRef).toBe('badge-in-main')
    expect(sentNamed(whole, 'dot-in-copy').shapeRef).toBe('dot-in-main')
    expect(sentNamed(whole, 'label-in-copy')).toMatchObject({ shapeRef: 'label', touched: ['fill-group'] })
  })

  it('clones a shape picked out of a copy as a plain shape', async () => {
    const picked = await nestedClient()
    await run('penpot_clone_shapes', picked, { shapeIds: ['label-in-copy'], parentId: ROOT_FRAME_ID })
    for (const key of ['shapeRef', 'shape-ref', 'touched']) expect(sentNamed(picked, 'label-in-copy')).not.toHaveProperty(key)
  })

  it('advanceShapeRef follows the chain of mains one step per level, into a library where the component lives there', async () => {
    const objects = withNestedCopies()
    // comp-2 moved to a library: its main is on a page of that file.
    for (const id of ['badge-in-main', 'badge-in-copy']) objects[id]!.componentFile = 'lib-1'
    const library = {
      id: 'lib-1',
      data: {
        components: { 'comp-2': { id: 'comp-2', name: 'Badge', mainInstanceId: 'badge-main', mainInstancePage: 'lib-page' } },
        pagesIndex: { 'lib-page': { objects: { 'badge-main': objects['badge-main'], 'dot-main': objects['dot-main'] } } },
      },
    }
    delete objects['badge-main']
    delete objects['dot-main']
    const own = (await (await client(objects)).getFile('file-1')) as Obj
    const asked: string[] = []
    const loadFile = async (id: string) => (asked.push(id), id === 'lib-1' ? library : own) as never
    const at = { objects: objects as never, fileId: 'file-1' }
    const nested = objects['badge-in-copy'] as never
    // No level left: the link as it is. One level: on to the main the nested copy in `card` is linked to.
    expect(await advanceShapeRef(loadFile, nested, at, 0)).toBe('badge-in-main')
    expect(await advanceShapeRef(loadFile, nested, at, 1)).toBe('badge-main')
    expect(asked).toContain('lib-1')
    // A level more than there is stops at the main; a link that leads nowhere is left alone.
    expect(await advanceShapeRef(loadFile, objects['dot-in-copy'] as never, at, 5)).toBe('dot-main')
    expect(await advanceShapeRef(loadFile, { ...objects['dot-in-copy']!, shapeRef: 'gone' } as never, at, 1)).toBeUndefined()
    // How many copies each leaves, going to the top of the page or staying where it is.
    expect(nestingLevelDelta(objects as never, nested)).toBe(1)
    expect(nestingLevelDelta(objects as never, objects['dot-in-copy'] as never)).toBe(2)
    expect(nestingLevelDelta(objects as never, nested, objects['card-copy'] as never)).toBe(0)
    expect(nestingLevelDelta(objects as never, objects['badge-in-main'] as never)).toBe(0)
  })

  it('penpot_add_component_instance marks its copy a component root, except inside another component', async () => {
    const standing = await client()
    await run('penpot_add_component_instance', standing, { componentId: 'comp-1', x: 0, y: 900 })
    const [root, label] = changes(standing).map((c) => c.obj as Obj)
    expect(root).toMatchObject({ 'component-id': 'comp-1', 'component-file': 'file-1', 'component-root': true, 'shape-ref': 'card' })
    expect(root).not.toHaveProperty('mainInstance')
    expect(label).toMatchObject({ 'shape-ref': 'label' })
    expect(label).not.toHaveProperty('component-root')

    // `detail` as the main of another component: a copy placed in it is nested in that component.
    const objects = withComponent()
    Object.assign(objects.detail!, { componentId: 'comp-9', componentFile: 'file-1', componentRoot: true, mainInstance: true })
    const nested = await client(objects)
    await run('penpot_add_component_instance', nested, { componentId: 'comp-1', x: 0, y: 0, parentId: 'detail' })
    expect(changes(nested)[0]!.obj).toMatchObject({ 'component-id': 'comp-1', 'frame-id': 'detail', 'shape-ref': 'card' })
    expect(changes(nested)[0]!.obj).not.toHaveProperty('component-root')
  })
})

describe('reading links back', () => {
  it('penpot_find_shapes { hasInteractions } lists the page\'s wiring', async () => {
    const linked = await run('penpot_find_shapes', makeClient(), { hasInteractions: true })
    expect(linked.shapes).toEqual([
      expect.objectContaining({
        id: 'back', boardId: 'detail',
        interactions: [{ eventType: 'click', actionType: 'navigate', preserveScroll: false, positionRelativeTo: 'back', destinationId: 'home', destinationName: 'home' }],
      }),
    ])
    const unlinked = await run('penpot_find_shapes', makeClient(), { hasInteractions: false, type: 'rect' })
    expect(unlinked.shapes.map((s: Obj) => s.id)).toEqual(['button'])
    expect(unlinked.shapes[0]).not.toHaveProperty('interactions')
  })

  it('penpot_get_shape returns them in the same form, descendants included', async () => {
    const tree = await run('penpot_get_shape', makeClient(), { shapeId: 'detail' })
    expect(tree.shapes[0].interactions[0]).toMatchObject({ destinationId: 'home', destinationName: 'home' })
    expect(tree.shapes[0].interactions[0]).not.toHaveProperty('destination')
    const alone = await run('penpot_get_shape', makeClient(), { shapeId: 'back', includeDescendants: false })
    expect(alone.interactions[0]).toMatchObject({ destinationId: 'home' })
  })
})

describe('flows', () => {
  const flows = () => ({ [FLOW_ID]: { id: FLOW_ID, name: 'Light', startingFrame: 'home' } })

  it('penpot_set_flow makes a flow on a board that starts none', async () => {
    const client = makeClient()
    const result = await run('penpot_set_flow', client, { name: 'Light', startingFrameId: 'home' })
    expect(changes(client)).toEqual([
      { type: 'set-flow', 'page-id': 'page-1', id: result.flowId, params: { id: result.flowId, name: 'Light', 'starting-frame': 'home' } },
    ])
    expect(result).toMatchObject({
      name: 'Light', startingFrameId: 'home', created: true, revn: 1,
      viewUrl: 'https://penpot.test/#/view?file-id=file-1&page-id=page-1&section=interactions&frame-id=home',
    })
  })

  it('renames the flow that already starts on the board', async () => {
    const client = makeClient(page(), flows())
    const result = await run('penpot_set_flow', client, { name: 'Light mode', startingFrameId: 'home' })
    expect(result).toMatchObject({ flowId: FLOW_ID, created: false })
    expect(changes(client)[0]!.params).toEqual({ id: FLOW_ID, name: 'Light mode', 'starting-frame': 'home' })
  })

  it('with an id, moves that flow to another board or makes a flow with that id', async () => {
    const move = makeClient(page(), flows())
    expect(await run('penpot_set_flow', move, { id: FLOW_ID, name: 'Light', startingFrameId: 'detail' })).toMatchObject({ flowId: FLOW_ID, created: false })
    expect(changes(move)[0]!.params['starting-frame']).toBe('detail')

    const fresh = '44444444-4444-4444-8444-444444444444'
    expect(await run('penpot_set_flow', makeClient(page(), flows()), { id: fresh, name: 'Dark', startingFrameId: 'detail' })).toMatchObject({ flowId: fresh, created: true })
  })

  it.each([
    ['card', /card is not a board at the top level of page page-1/],
    ['button', /button is not a board at the top level/],
    ['ghost', /ghost is not a board at the top level/],
    [ROOT_FRAME_ID, /is not a board at the top level/],
  ])('refuses %s as a starting board', async (startingFrameId, message) => {
    const client = makeClient()
    await expect(run('penpot_set_flow', client, { name: 'X', startingFrameId })).rejects.toThrow(message)
    expect(client.updateFile).not.toHaveBeenCalled()
  })

  it('refuses a second flow on a board that already starts one', async () => {
    await expect(
      run('penpot_set_flow', makeClient(page(), flows()), { id: '44444444-4444-4444-8444-444444444444', name: 'Dark', startingFrameId: 'home' }),
    ).rejects.toThrow(`flow "Light" (${FLOW_ID}) already starts on board home`)
  })

  it('penpot_delete_flow removes a flow, and refuses one that is not there', async () => {
    const client = makeClient(page(), flows())
    expect(await run('penpot_delete_flow', client, { flowId: FLOW_ID })).toEqual({ deletedFlowId: FLOW_ID, revn: 1 })
    expect(changes(client)).toEqual([{ type: 'set-flow', 'page-id': 'page-1', id: FLOW_ID, params: null }])
    await expect(run('penpot_delete_flow', makeClient(), { flowId: FLOW_ID })).rejects.toThrow(`flow ${FLOW_ID} not found on page page-1`)
  })

  it('penpot_list_flows lists flows, counts linked shapes, and names nested boards the viewer shows as screens', async () => {
    const result = await run('penpot_list_flows', makeClient(page(), flows()), {})
    expect(result).toEqual({
      flows: [{
        flowId: FLOW_ID, name: 'Light', startingFrameId: 'home', startingFrameName: 'home',
        viewUrl: 'https://penpot.test/#/view?file-id=file-1&page-id=page-1&section=interactions&frame-id=home',
      }],
      viewUrl: 'https://penpot.test/#/view?file-id=file-1&page-id=page-1&section=interactions',
      linkedShapeCount: 1,
      nestedBoardsShownAsScreens: [{ id: 'card', name: 'card' }],
    })

    const objects = page()
    objects.card!.hideInViewer = true
    const tidy = await run('penpot_list_flows', makeClient(objects), {})
    expect(tidy).toEqual({ flows: [], viewUrl: expect.any(String), linkedShapeCount: 1 })
  })
})
