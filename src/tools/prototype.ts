/**
 * tools/prototype.ts
 *
 * Penpot prototypes: the interactions a shape carries ("on click, go to that board"; "on hover,
 * open that overlay") and a page's flows (named starting boards). Interactions are a shape
 * attribute, written by penpot_add_shapes / penpot_update_shapes / penpot_batch through the
 * helpers here; flows are page data with a change of their own, `set-flow`.
 *
 * Wire names are from Penpot's `common/types/shape/interactions.cljc` and `types/page.cljc`,
 * and were checked against a live server.
 */

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Change, FileFlow } from '../rpc-client.js'
import type { ToolDefinition } from './project-files.js'
import { ROOT_FRAME_ID, restoreShapeAsAddObj, type ShapeNode } from '../shape-builders.js'

const animationSchema = z.object({
  animationType: z.enum(['dissolve', 'slide', 'push']),
  /** Milliseconds. */
  duration: z.number().int().min(0).default(300),
  easing: z.enum(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']).default('linear'),
  /** "slide" and "push" only. Defaults to "right". */
  direction: z.enum(['right', 'left', 'up', 'down']).optional(),
  /** "slide" only: the new board slides "in", or the old one slides "out". Defaults to "in". */
  way: z.enum(['in', 'out']).optional(),
  /** "slide" only: the other board moves a little too. Defaults to false. */
  offsetEffect: z.boolean().optional(),
})

/**
 * One interaction, under Penpot's own names. A field that does not apply to the `actionType` is
 * ignored rather than refused: Penpot's editor leaves such fields behind itself when an action is
 * changed, so a list read back from a shape must be writable again as it is.
 */
export const interactionSchema = z.object({
  /** What the viewer does to the shape. "after-delay" only works on a board. */
  eventType: z.enum(['click', 'mouse-press', 'mouse-over', 'mouse-enter', 'mouse-leave', 'after-delay']).default('click'),
  actionType: z.enum(['navigate', 'open-overlay', 'toggle-overlay', 'close-overlay', 'prev-screen', 'open-url']).default('navigate'),
  /** The board to go to, or to open/toggle/close as an overlay: a board at the top level of the same page.
   * Required for "navigate", "open-overlay" and "toggle-overlay"; "close-overlay" without it closes the overlay the shape is on. */
  destinationId: z.string().min(1).optional(),
  /** "after-delay" only: milliseconds to wait. Defaults to 600. */
  delay: z.number().int().min(0).optional(),
  /** "navigate" only: keep the scroll position on the new board. */
  preserveScroll: z.boolean().optional(),
  /** Overlays only: where the overlay goes. Defaults to "center", or to "manual" when `overlayPosition` is given. */
  overlayPosType: z
    .enum(['manual', 'center', 'top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'])
    .optional(),
  /** Overlays with "manual" placing: the overlay's top-left corner, measured from the top-left of the board the shape is on. */
  overlayPosition: z.object({ x: z.number(), y: z.number() }).optional(),
  /** Overlays only: the shape the placing is measured against, instead of the board the shape is on. */
  positionRelativeTo: z.string().min(1).optional(),
  /** Overlays only: a click outside the overlay closes it. */
  closeClickOutside: z.boolean().optional(),
  /** Overlays only: dim the board behind the overlay. */
  backgroundOverlay: z.boolean().optional(),
  /** "open-url" only: an http(s) address. */
  url: z.string().optional(),
  /** Not for "prev-screen" or "open-url". "push" only works with "navigate". */
  animation: animationSchema.optional(),
})
export type InteractionSpec = z.infer<typeof interactionSchema>

/** A page's shapes by id, as `get-file` returns them (camelCase) or as this package builds them (kebab-case). */
type PageObjects = Record<string, Record<string, unknown> | undefined>

/**
 * A board at the top level of the page. Only these are destinations here: the viewer goes to a
 * board by looking it up among its screens, and shows its first screen when it is not one of them.
 */
function isRootBoard(shape: Record<string, unknown> | undefined): boolean {
  return shape?.type === 'frame' && shape.id !== ROOT_FRAME_ID && (shape.parentId ?? shape['parent-id']) === ROOT_FRAME_ID
}

/**
 * `specs` as Penpot stores them on a shape, each with Penpot's own defaults for what it leaves out.
 * Refuses what the viewer could not play: a destination that is not a top-level board of this page
 * (found in `objects`), a link from a shape to itself or to its own board, "after-delay" on
 * anything but a board, a "push" animation on an overlay, an "open-url" without an http(s) address.
 */
export function buildInteractions(
  specs: InteractionSpec[],
  shape: { id: string; type: string; frameId?: string },
  objects: PageObjects,
  toolName: string,
): Array<Record<string, unknown>> {
  return specs.map((spec, index) => {
    const fail = (why: string): never => {
      throw new Error(`${toolName}: interaction ${index} of shape ${shape.id}: ${why}`)
    }
    const { eventType, actionType, animation } = spec
    const overlay = actionType === 'open-overlay' || actionType === 'toggle-overlay'
    const destination = overlay || actionType === 'navigate' || actionType === 'close-overlay' ? spec.destinationId : undefined

    if (eventType === 'after-delay' && shape.type !== 'frame') fail('eventType "after-delay" only works on a board (frame)')
    if (destination === undefined) {
      if (overlay || actionType === 'navigate') fail(`actionType "${actionType}" needs a destinationId`)
    } else {
      if (!isRootBoard(objects[destination])) fail(`destination ${destination} is not a board at the top level of this page`)
      if (destination === shape.id || destination === shape.frameId) fail('a shape cannot link to itself or to the board it is on')
    }
    if (actionType === 'open-url' && !/^https?:\/\/\S+$/.test(spec.url ?? '')) fail('actionType "open-url" needs an http(s) "url"')
    if (overlay && spec.positionRelativeTo !== undefined && spec.positionRelativeTo !== shape.id && !objects[spec.positionRelativeTo]) {
      fail(`positionRelativeTo ${spec.positionRelativeTo} is not a shape on this page`)
    }
    const animated = animation !== undefined && actionType !== 'prev-screen' && actionType !== 'open-url'
    if (animated && animation.animationType === 'push' && actionType !== 'navigate') fail('a "push" animation only works with actionType "navigate"')

    return {
      'event-type': eventType,
      'action-type': actionType,
      ...(destination !== undefined && { destination }),
      ...(eventType === 'after-delay' && { delay: spec.delay ?? 600 }),
      ...(actionType === 'navigate' && { 'preserve-scroll': spec.preserveScroll ?? false }),
      ...(overlay && {
        'overlay-pos-type': spec.overlayPosType ?? (spec.overlayPosition ? 'manual' : 'center'),
        'overlay-position': spec.overlayPosition ?? { x: 0, y: 0 },
        ...(spec.closeClickOutside !== undefined && { 'close-click-outside': spec.closeClickOutside }),
        ...(spec.backgroundOverlay !== undefined && { 'background-overlay': spec.backgroundOverlay }),
        ...(spec.positionRelativeTo !== undefined && { 'position-relative-to': spec.positionRelativeTo }),
      }),
      ...(actionType === 'open-url' && { url: spec.url }),
      ...(animated && {
        animation: {
          'animation-type': animation.animationType,
          duration: animation.duration,
          easing: animation.easing,
          // Penpot's schema wants these on the animations that use them, not merely allows them.
          ...(animation.animationType !== 'dissolve' && { direction: animation.direction ?? 'right' }),
          ...(animation.animationType === 'slide' && { way: animation.way ?? 'in', 'offset-effect': animation.offsetEffect ?? false }),
        },
      }),
    }
  })
}

type StoredInteraction = { destination?: string | null } & Record<string, unknown>

/**
 * A shape's interactions as the tools take them back: Penpot's names, the destination as
 * `destinationId`, plus that board's name. Undefined for a shape without any.
 */
export function readInteractions(shape: Record<string, unknown>, objects: PageObjects): Array<Record<string, unknown>> | undefined {
  const stored = shape.interactions as StoredInteraction[] | undefined
  if (!Array.isArray(stored) || stored.length === 0) return undefined
  return stored.map(({ destination, ...rest }) => ({
    ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value != null)),
    ...(destination != null && { destinationId: destination, destinationName: objects[destination]?.name }),
  }))
}

/**
 * Points copied interactions at the copies. `changes` are the `add-obj` changes of a clone and
 * `ids` maps each source shape to its copy: a destination (or `positionRelativeTo`) that was
 * copied too becomes the copy. Returns the links that lead outside the copied shapes. On the
 * same page those are kept, which is right for a board that was not copied and wrong for one
 * copied in an earlier call. With `dropOutside` — a copy onto another page, where the boards left
 * behind do not exist — they are taken off the copies, as Penpot's editor does when it pastes.
 */
export function remapClonedInteractions(
  changes: Array<{ id: string; obj: Record<string, unknown> }>,
  ids: Map<string, string>,
  dropOutside = false,
): Array<{ shapeId: string; destinationId: string }> {
  const outside: Array<{ shapeId: string; destinationId: string }> = []
  for (const { id, obj } of changes) {
    const stored = obj.interactions as StoredInteraction[] | undefined
    if (!Array.isArray(stored)) continue
    const kept = stored.flatMap((interaction) => {
      const next = { ...interaction }
      for (const key of ['destination', 'positionRelativeTo']) {
        const target = next[key]
        if (typeof target !== 'string') continue
        if (ids.has(target)) next[key] = ids.get(target)
        else if (key === 'destination') {
          outside.push({ shapeId: id, destinationId: target })
          if (dropOutside) return []
        } else if (dropOutside) delete next[key]
      }
      return [next]
    })
    if (kept.length > 0) obj.interactions = kept
    else delete obj.interactions
  }
  return outside
}

type PrototypePage = { objects: Record<string, unknown>; flows?: Record<string, FileFlow> }

/** `ids` and every shape under them. */
export function withDescendants(objects: PageObjects, ids: string[]): Set<string> {
  const all = new Set<string>()
  const visit = (id: string) => {
    if (all.has(id)) return
    all.add(id)
    for (const childId of (objects[id]?.shapes as string[] | undefined) ?? []) visit(childId)
  }
  ids.forEach(visit)
  return all
}

/**
 * What Penpot's editor also does when shapes are deleted: removes the flows that started on a
 * deleted board, and the interactions of the remaining shapes that led to one. `objects` is the
 * page as it will be, without the `deleted` shapes.
 */
export function prototypeCleanupChanges(pageId: string, page: PrototypePage, objects: PageObjects, deleted: Set<string>): Change[] {
  const flows = Object.values(page.flows ?? {})
    .filter((flow) => deleted.has(flow.startingFrame))
    .map((flow) => setFlow(pageId, flow.id, null))
  const shapes = Object.values(objects).flatMap((shape) => {
    const stored = shape?.interactions as StoredInteraction[] | undefined
    if (!shape || !Array.isArray(stored) || deleted.has(shape.id as string)) return []
    // A shape built earlier in a batch carries its destination under the same key.
    const kept = stored.filter((interaction) => !deleted.has(interaction.destination as string))
    if (kept.length === stored.length) return []
    const next = { ...shape, interactions: kept } as Record<string, unknown>
    if (kept.length === 0) delete next.interactions
    return [restoreShapeAsAddObj(pageId, next as ShapeNode)]
  })
  return [...flows, ...shapes]
}

/** Penpot's `set-flow`: writes the flow with that id, or removes it when `flow` is null. */
function setFlow(pageId: string, id: string, flow: { name: string; startingFrame: string } | null): Change {
  return {
    type: 'set-flow',
    'page-id': pageId,
    id,
    params: flow && { id, name: flow.name, 'starting-frame': flow.startingFrame },
  }
}

const pageFields = { fileId: z.string().min(1), pageId: z.string().min(1) }
const pageInput = z.object(pageFields)

const setFlowInput = z.object({
  ...pageFields,
  name: z.string().min(1),
  /** The board the flow starts on: a board at the top level of the page. */
  startingFrameId: z.string().min(1),
  /** The flow to change, or the id to give a new one. Omit it to rename the flow that already
   * starts on that board, or to make a new flow there. */
  id: z.string().uuid().optional(),
})

const deleteFlowInput = z.object({ ...pageFields, flowId: z.string().min(1) })

export function prototypeTools(baseUrl: string) {
  /** Where the Penpot viewer plays the prototype from that board (needs a Penpot login). */
  const viewUrl = (fileId: string, pageId: string, frameId?: string) =>
    `${baseUrl.replace(/\/$/, '')}/#/view?file-id=${fileId}&page-id=${pageId}&section=interactions` + (frameId ? `&frame-id=${frameId}` : '')

  const listFlows: ToolDefinition<z.infer<typeof pageInput>> = {
    name: 'penpot_list_flows',
    description:
      'List a page\'s prototype flows: each flow\'s id, name, the board it starts on, and the address at which ' +
      'the Penpot viewer plays it. Also returns "linkedShapeCount" (how many shapes carry interactions — list ' +
      'them with penpot_find_shapes { hasInteractions: true }) and, if there are any, ' +
      '"nestedBoardsShownAsScreens": boards inside other boards that the viewer lists as screens of their own ' +
      'because they are not hidden from it — hide them with penpot_update_shapes { hideInViewer: true }.',
    inputSchema: pageInput,
    handler: async (client, { fileId, pageId }) => {
      const file = await client.getFile(fileId)
      const page = file.data.pagesIndex[pageId]
      if (!page) throw new Error(`penpot_list_flows: page ${pageId} not found in file ${fileId}`)
      const objects = page.objects as PageObjects
      const shapes = Object.values(objects) as Array<Record<string, unknown>>
      const nested = shapes.filter((shape) => shape.type === 'frame' && shape.id !== ROOT_FRAME_ID && !isRootBoard(shape) && !shape.hideInViewer)
      return {
        flows: Object.values(page.flows ?? {}).map((flow) => ({
          flowId: flow.id,
          name: flow.name,
          startingFrameId: flow.startingFrame,
          startingFrameName: objects[flow.startingFrame]?.name,
          viewUrl: viewUrl(fileId, pageId, flow.startingFrame),
        })),
        viewUrl: viewUrl(fileId, pageId),
        linkedShapeCount: shapes.filter((shape) => Array.isArray(shape.interactions) && shape.interactions.length > 0).length,
        ...(nested.length > 0 && { nestedBoardsShownAsScreens: nested.map((shape) => ({ id: shape.id, name: shape.name })) }),
      }
    },
  }

  const setFlowTool: ToolDefinition<z.infer<typeof setFlowInput>> = {
    name: 'penpot_set_flow',
    description:
      'Create or change a prototype flow: a named starting board the Penpot viewer can play the prototype ' +
      'from. Without "id", renames the flow that already starts on "startingFrameId", or makes a new one ' +
      'there; with "id", changes that flow\'s name and starting board (or makes a flow with that id). The ' +
      'starting board must be a board at the top level of the page, and a board starts one flow at most. ' +
      'Links between boards are interactions on shapes: set them with "interactions" on penpot_add_shapes / ' +
      'penpot_update_shapes. Returns the flow and the address at which the viewer plays it.',
    inputSchema: setFlowInput,
    handler: async (client, { fileId, pageId, name, startingFrameId, id }) => {
      const file = await client.getFile(fileId)
      const page = file.data.pagesIndex[pageId]
      if (!page) throw new Error(`penpot_set_flow: page ${pageId} not found in file ${fileId}`)
      if (!isRootBoard((page.objects as PageObjects)[startingFrameId])) {
        throw new Error(`penpot_set_flow: ${startingFrameId} is not a board at the top level of page ${pageId}`)
      }
      const flows = page.flows ?? {}
      const onBoard = Object.values(flows).find((flow) => flow.startingFrame === startingFrameId)
      if (id && onBoard && onBoard.id !== id) {
        throw new Error(`penpot_set_flow: flow "${onBoard.name}" (${onBoard.id}) already starts on board ${startingFrameId}`)
      }
      const flowId = id ?? onBoard?.id ?? randomUUID()
      const result = await client.updateFile(fileId, file.revn, file.vern, [setFlow(pageId, flowId, { name, startingFrame: startingFrameId })])
      return { flowId, name, startingFrameId, created: !flows[flowId], viewUrl: viewUrl(fileId, pageId, startingFrameId), revn: result.revn }
    },
  }

  const deleteFlowTool: ToolDefinition<z.infer<typeof deleteFlowInput>> = {
    name: 'penpot_delete_flow',
    description:
      'Delete a prototype flow from a page, by id (see penpot_list_flows). Only the named starting point goes: ' +
      'the boards and the interactions between them stay as they are.',
    inputSchema: deleteFlowInput,
    handler: async (client, { fileId, pageId, flowId }) => {
      const file = await client.getFile(fileId)
      const page = file.data.pagesIndex[pageId]
      if (!page) throw new Error(`penpot_delete_flow: page ${pageId} not found in file ${fileId}`)
      if (!page.flows?.[flowId]) throw new Error(`penpot_delete_flow: flow ${flowId} not found on page ${pageId}`)
      const result = await client.updateFile(fileId, file.revn, file.vern, [setFlow(pageId, flowId, null)])
      return { deletedFlowId: flowId, revn: result.revn }
    },
  }

  return [listFlows, setFlowTool, deleteFlowTool]
}
