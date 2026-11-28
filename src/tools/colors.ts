/**
 * tools/colors.ts
 *
 * See which colours a page (or part of it) uses, and swap them in bulk — e.g. turning a copy of
 * a light screen dark. Reading a whole screen back and patching it shape by shape is far too much
 * for tool calls: a real screen is around a thousand shapes.
 */

import { z } from 'zod'
import type { ToolDefinition } from './project-files.js'
import {
  ROOT_FRAME_ID,
  mapTextNodes,
  restoreShapeAsAddObj,
  unapplyTokens,
  type ShapeNode,
  type TextContentNode,
} from '../shape-builders.js'
import { colorValueSchema, loadTokenFile, makeTokenLinker, resolveColor } from './tokens.js'

/** Where on a shape a colour sits. A text shape's own fills count as `text`, like its runs'. */
type ColorUse = 'fill' | 'stroke' | 'shadow' | 'text'

/** Offered each solid colour in turn; returns its replacement, or undefined to leave it. */
type Swap = (hex: string, use: ColorUse) => string | undefined

type RawFill = {
  fillColor?: string
  fillColorRefId?: string
  fillColorRefFile?: string
  fillColorGradient?: { stops?: Array<{ color: string }> } & Record<string, unknown>
} & Record<string, unknown>
type RawStroke = { strokeColor?: string; strokeColorRefId?: string; strokeColorRefFile?: string } & Record<string, unknown>
type RawShadow = { color?: { color?: string } & Record<string, unknown> } & Record<string, unknown>

/** `list` with each item `fn` changed replaced; the same array back if it changed none. */
function mapChanged<T>(list: T[] | undefined, fn: (item: T) => T | undefined): T[] | undefined {
  if (!Array.isArray(list)) return undefined
  let changed = false
  const next = list.map((item) => {
    const mapped = fn(item)
    if (mapped === undefined) return item
    changed = true
    return mapped
  })
  return changed ? next : undefined
}

function swapFills(fills: RawFill[] | undefined, use: ColorUse, swap: Swap): RawFill[] | undefined {
  return mapChanged(fills, (fill) => {
    if (typeof fill.fillColor === 'string') {
      const color = swap(fill.fillColor, use)
      if (color === undefined) return undefined
      // The fill no longer shows its library colour, so it no longer links to it.
      const { fillColorRefId: _id, fillColorRefFile: _file, ...rest } = fill
      return { ...rest, fillColor: color }
    }
    const stops = mapChanged(fill.fillColorGradient?.stops, (stop) => {
      const color = swap(stop.color, use)
      return color === undefined ? undefined : { ...stop, color }
    })
    return stops && { ...fill, fillColorGradient: { ...fill.fillColorGradient, stops } }
  })
}

/**
 * Offers `swap` every solid colour a shape carries — fills (gradient stops included), strokes,
 * shadows, and the fills of a text's paragraphs and runs. Returns the shape with the changed
 * colours, as `get-file` returned it otherwise, or undefined if `swap` changed nothing.
 */
function mapColors(shape: ShapeNode, swap: Swap, tokenOf?: (newColor: string) => string | undefined): ShapeNode | undefined {
  const isText = shape.type === 'text'
  const next: Record<string, unknown> = {}
  const freed: string[] = []
  // Token links for what changed: a fill or stroke token names the first item of its list.
  const linked: Record<string, string> = {}
  const link = (key: string, was: unknown, now: unknown) => {
    const token = typeof now === 'string' && now !== was ? tokenOf?.(now) : undefined
    if (token) linked[key] = token
  }

  const fills = swapFills(shape.fills as RawFill[] | undefined, isText ? 'text' : 'fill', swap)
  if (fills) {
    next.fills = fills
    freed.push('fill')
    link('fill', (shape.fills as RawFill[])[0]?.fillColor, fills[0]?.fillColor)
  }

  const strokes = mapChanged(shape.strokes as RawStroke[] | undefined, (stroke) => {
    const color = typeof stroke.strokeColor === 'string' ? swap(stroke.strokeColor, 'stroke') : undefined
    if (color === undefined) return undefined
    const { strokeColorRefId: _id, strokeColorRefFile: _file, ...rest } = stroke
    return { ...rest, strokeColor: color }
  })
  if (strokes) {
    next.strokes = strokes
    freed.push('strokeColor')
    link('strokeColor', (shape.strokes as RawStroke[])[0]?.strokeColor, strokes[0]?.strokeColor)
  }

  const shadows = mapChanged(shape.shadows as RawShadow[] | undefined, (shadow) => {
    const color = typeof shadow.color?.color === 'string' ? swap(shadow.color.color, 'shadow') : undefined
    return color === undefined ? undefined : { ...shadow, color: { ...shadow.color, color } }
  })
  if (shadows) {
    next.shadows = shadows
    freed.push('shadow')
  }

  if (isText && shape.content) {
    // What the text's own colours became, to give its cached glyph layout the same ones.
    const swapped = new Map<string, string>()
    const content = mapTextNodes(shape.content as TextContentNode, (node) => {
      const nodeFills = swapFills(node.fills as RawFill[] | undefined, 'text', (hex, use) => {
        const color = swap(hex, use)
        if (color !== undefined) swapped.set(hex, color)
        return color
      })
      return nodeFills ? { ...node, fills: nodeFills } : node
    })
    if (swapped.size > 0) {
      next.content = content
      freed.push('fill')
      // Each laid-out run of glyphs carries its own copy of the fills (see `shiftPositionData`).
      const runs = mapChanged(shape.positionData as Array<{ fills?: RawFill[] }> | undefined, (run) => {
        const runFills = swapFills(run.fills, 'text', (hex) => swapped.get(hex))
        return runFills && { ...run, fills: runFills }
      })
      if (runs) next.positionData = runs
    }
  }

  if (Object.keys(next).length === 0) return undefined
  const changed = { ...shape, ...next }
  // A colour set by hand is no longer the token's (see TOKENS_OVERRIDDEN_BY in shape-builders.ts);
  // one swapped for a token Penpot has with that colour is linked to that token instead.
  unapplyTokens(changed, freed)
  if (Object.keys(linked).length > 0) changed.appliedTokens = { ...(changed.appliedTokens as object | undefined), ...linked }
  return changed
}

/** The shapes named by `rootIds` and everything under them; every shape on the page when none are named. */
function shapesInScope(objects: Record<string, ShapeNode>, rootIds: string[] | undefined, toolName: string): ShapeNode[] {
  if (!rootIds) return Object.values(objects)
  const seen = new Map<string, ShapeNode>()
  const visit = (id: string) => {
    const shape = objects[id]
    if (!shape) throw new Error(`${toolName}: shape ${id} not found on the page`)
    if (seen.has(id)) return
    seen.set(id, shape)
    for (const childId of shape.shapes ?? []) visit(childId)
  }
  rootIds.forEach(visit)
  return [...seen.values()]
}

const scopeFields = {
  fileId: z.string().min(1),
  pageId: z.string().min(1),
  /** Limit the work to these shapes and everything inside them (e.g. one screen's board). Omit for the whole page. */
  shapeIds: z.array(z.string().min(1)).min(1).optional(),
}

const listColorsInput = z.object(scopeFields)

const listColors: ToolDefinition<z.infer<typeof listColorsInput>> = {
  name: 'penpot_list_colors',
  description:
    'List the distinct solid colours used on a page, or under the given shapes (e.g. one screen\'s board and ' +
    'everything in it), with how often each is used as a fill, stroke, shadow or text colour — most used first. ' +
    'A small answer for a large screen: use it to see a screen\'s palette before recolouring it with ' +
    'penpot_replace_colors, instead of reading every shape back.',
  inputSchema: listColorsInput,
  handler: async (client, { fileId, pageId, shapeIds }) => {
    const file = await client.getFile(fileId)
    const page = file.data.pagesIndex[pageId]
    if (!page) throw new Error(`penpot_list_colors: page ${pageId} not found in file ${fileId}`)

    const shapes = shapesInScope(page.objects as Record<string, ShapeNode>, shapeIds, 'penpot_list_colors')
    const counts = new Map<string, Record<ColorUse, number>>()
    for (const shape of shapes) {
      mapColors(shape, (hex, use) => {
        const key = hex.toLowerCase()
        const entry = counts.get(key) ?? { fill: 0, stroke: 0, shadow: 0, text: 0 }
        entry[use]++
        counts.set(key, entry)
        return undefined
      })
    }
    const colors = [...counts]
      .map(([color, uses]) => ({ color, total: uses.fill + uses.stroke + uses.shadow + uses.text, ...uses }))
      .sort((a, b) => b.total - a.total)
    return { colors, shapesScanned: shapes.length }
  },
}

function makeReplaceColorsInput(tokensPath: string) {
  return z.object({
    ...scopeFields,
    /** Each `from` is a hex colour as it appears in the file (matched ignoring case); `to` is a hex colour or a `{ token: "name" }` reference. */
    replacements: z.array(z.object({ from: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected a #rrggbb colour'), to: colorValueSchema })).min(1),
    tokensPath: z.string().default(tokensPath),
  })
}

function makeReplaceColors(defaultTokensPath: string): ToolDefinition<z.infer<ReturnType<typeof makeReplaceColorsInput>>> {
  return {
    name: 'penpot_replace_colors',
    description:
      'Swap colours in bulk across a page, or under the given shapes (e.g. a copied screen\'s board and everything ' +
      'in it), in a single update-file call — for instance to turn a copy of a light screen dark. Every fill ' +
      '(gradient stops included), stroke, shadow and text colour equal to a "from" colour becomes its "to" colour; ' +
      '"to" is a hex value or a { token: "name" } reference resolved against the project token file. Everything ' +
      'else about each shape is left as it is, text styles included. A changed colour is written as a plain value: ' +
      'its link to a library colour and any Penpot token applied to it are removed, as when you change it by hand ' +
      'in Penpot. Use penpot_list_colors first to see which colours are there. Returns how many shapes changed ' +
      'and how many times each colour was replaced.',
    inputSchema: makeReplaceColorsInput(defaultTokensPath),
    handler: async (client, { fileId, pageId, shapeIds, replacements, tokensPath }) => {
      const tokens = await loadTokenFile(tokensPath)
      const file = await client.getFile(fileId)
      const page = file.data.pagesIndex[pageId]
      if (!page) throw new Error(`penpot_replace_colors: page ${pageId} not found in file ${fileId}`)

      const link = makeTokenLinker(file.data, tokens)
      const targets = new Map(
        replacements.map(({ from, to }) => [from.toLowerCase(), { to: resolveColor(to, tokens), token: link(to), count: 0 }]),
      )
      const tokenByColor = new Map([...targets.values()].flatMap(({ to, token }) => (token ? [[to, token] as const] : [])))
      const changes = shapesInScope(page.objects as Record<string, ShapeNode>, shapeIds, 'penpot_replace_colors').flatMap(
        (shape) => {
          // The root frame is never re-added (it would end up listing itself as a child), and has no colours to change.
          if (shape.id === ROOT_FRAME_ID) return []
          const changed = mapColors(
            shape,
            (hex) => {
              const target = targets.get(hex.toLowerCase())
              if (!target) return undefined
              target.count++
              return target.to
            },
            (color) => tokenByColor.get(color),
          )
          return changed ? [restoreShapeAsAddObj(pageId, changed)] : []
        },
      )

      const summary = [...targets].map(([from, { to, token, count }]) => ({ from, to, count, ...(token && { linkedToken: token }) }))
      if (changes.length === 0) return { changedShapeCount: 0, replacements: summary }
      const result = await client.updateFile(fileId, file.revn, file.vern, changes)
      return { changedShapeCount: changes.length, replacements: summary, revn: result.revn }
    },
  }
}

export function colorTools(defaultTokensPath: string) {
  return [listColors, makeReplaceColors(defaultTokensPath)]
}
