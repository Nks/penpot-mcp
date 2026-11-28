/**
 * shape-builders.ts
 *
 * Constructs Penpot shape objects and `add-obj` changes by hand, matching
 * the internal schema Penpot's own frontend produces (verified by reading
 * penpot/penpot's common/src/app/common/types/shape.cljc and
 * common/src/app/common/files/changes.cljc, and confirmed empirically
 * against a live instance).
 *
 * Supports rotated shapes: `points` are the shape's corners rotated about
 * its center, `selrect` is the axis-aligned bounding box of those rotated
 * points, and `transform`/`transform-inverse` are the rotation matrix (and
 * its inverse) about the center — see `setup-rect` in shape.cljc.
 *
 * Also supports flex/grid auto-layout (`layoutAttrs`/`layoutItemAttrs`) and
 * components (`componentRootAttrs`/`addComponent`/`cloneComponentInstance`),
 * whose exact wire attribute names were verified empirically against a live
 * instance rather than assumed from the Clojure source.
 *
 * This does NOT talk to the network and carries no project-specific colors
 * or fonts — every fill/stroke/font value is a caller-supplied parameter.
 * See `rpc-client.ts` for the client that sends these changes via
 * `update-file`, and `tools/content.ts` for the MCP tool that resolves
 * design-token references before calling these builders.
 */

import { randomUUID } from 'node:crypto'
import { kw, uuid, type TransitValue } from './transit.js'

/** Solid color fill — a hex color plus overall opacity. */
export type SolidFill = { 'fill-color': string; 'fill-opacity': number }

/** A single stop in a gradient fill. `offset` is 0–1 (position along the gradient). */
export type GradientStop = { color: string; opacity: number; offset: number }

/**
 * Linear or radial gradient descriptor, used in `GradientFill['fill-color-gradient']`.
 * All coordinates (`start-x`/`start-y`/`end-x`/`end-y`) are relative to the shape's
 * bounding box (0 = left/top edge, 1 = right/bottom edge). `width` controls the spread
 * perpendicular to the gradient axis (1 = full shape width — the common default).
 */
export type Gradient = {
  type: 'linear' | 'radial'
  'start-x': number
  'start-y': number
  'end-x': number
  'end-y': number
  width: number
  stops: GradientStop[]
}

/** Gradient fill (linear or radial). `fill-opacity` is the overall layer opacity (1 = fully opaque). */
export type GradientFill = {
  'fill-color-gradient': Gradient
  'fill-opacity'?: number
}

/**
 * Image fill metadata referencing an already-uploaded Penpot media object by UUID.
 * The caller is responsible for uploading the image to Penpot first (via the Penpot UI
 * or a separate upload step) and supplying its media-object `id` here.
 */
export type ImageFillMetadata = {
  id: string
  width: number
  height: number
  mtype: string
  name?: string
  'keep-aspect-ratio'?: boolean
}

/** Image fill — references a Penpot media object. `fill-opacity` is the overall layer opacity. */
export type ImageFill = {
  'fill-image': ImageFillMetadata
  'fill-opacity'?: number
}

/** Any valid Penpot fill: solid color, linear/radial gradient, or image. */
export type Fill = SolidFill | GradientFill | ImageFill

export type Stroke = {
  'stroke-color': string
  'stroke-opacity': number
  'stroke-width': number
  'stroke-style': 'solid' | 'dotted' | 'dashed' | 'mixed'
  'stroke-alignment': 'inner' | 'outer' | 'center'
}

/**
 * Drop/inner shadow, verified live against a real instance's `add-obj`/`get-file`: the wire
 * field is `shadows` (an array, applied back-to-front like `fills`/`strokes`), `style` is
 * `"drop-shadow"` | `"inner-shadow"` (not `shadowType` as the plugin API's `Shadow` type
 * suggests), offsets are kebab-case `offset-x`/`offset-y`, and `color` is a nested
 * `{ color, opacity }` object rather than flattened `shadow-color`/`shadow-opacity` keys.
 */
export type Shadow = {
  style: 'drop-shadow' | 'inner-shadow'
  'offset-x': number
  'offset-y': number
  blur: number
  spread: number
  color: { color: string; opacity: number }
  hidden: boolean
}

/**
 * A single text run within a paragraph. The `text` field carries the raw characters;
 * all other fields are per-run style overrides that take precedence over the parent
 * paragraph's defaults. Only set a field if it differs from the paragraph default —
 * unset fields inherit from the paragraph. Verified field names against Penpot's
 * `types/text.cljc` `text-node-attrs` and `text-span-attrs`.
 */
export type TextRange = {
  text: string
  fontFamily?: string
  fontSize?: string
  fontWeight?: string
  fontStyle?: string
  lineHeight?: string
  letterSpacing?: string
  textDecoration?: string
  textTransform?: string
  fills?: Fill[]
} & TextStyleLink

/**
 * Link from a paragraph or text run to a text style (typography asset) and to a Penpot font.
 * `typographyRefId`/`typographyRefFile` are the style's id and the id of the file (library) that
 * owns it; `fontId`/`fontVariantId` are Penpot's own font ids (e.g. `gfont-inter` / `600`).
 * Penpot does not fill a node in from its style: a linked node still needs the style's own
 * `fontFamily`/`fontSize`/etc. Key names from Penpot's `types/text.cljc` `text-typography-attrs`
 * and `text-font-attrs`.
 */
export type TextStyleLink = {
  typographyRefId?: string
  typographyRefFile?: string
  fontId?: string
  fontVariantId?: string
}

/**
 * A paragraph within a text shape's content tree. `textAlign` and `textDirection` are
 * paragraph-level only (they affect the whole paragraph, not individual runs). All other
 * style fields are inherited defaults for the paragraph's `ranges`; individual `TextRange`
 * entries may override any of them. Verified against Penpot's `types/text.cljc`
 * `paragraph-attrs` (text-align, text-direction) and `text-node-attrs` (everything else).
 */
export type TextParagraph = {
  textAlign?: 'left' | 'right' | 'center' | 'justify'
  fontFamily?: string
  fontSize?: string
  fontWeight?: string
  fontStyle?: string
  lineHeight?: string
  letterSpacing?: string
  textDecoration?: string
  textTransform?: string
  fills?: Fill[]
  ranges: TextRange[]
} & TextStyleLink

/**
 * A single segment of a `path` shape's geometry, in Penpot's wire format.
 * Commands are kebab-case (`move-to`, `line-to`, `curve-to`, `close-path`);
 * params carry the relevant coordinates. The full path is an ordered array of
 * these segments — the same structure Penpot's own editor writes when you draw a
 * custom path or extract one from a boolean-operation result.
 */
export type PathCommand =
  | { command: 'move-to'; params: { x: number; y: number } }
  | { command: 'line-to'; params: { x: number; y: number } }
  | { command: 'curve-to'; params: { x: number; y: number; c1x: number; c1y: number; c2x: number; c2y: number } }
  | { command: 'close-path'; params?: Record<string, never> }

const IDENTITY_MATRIX = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

export const ROOT_FRAME_ID = '00000000-0000-0000-0000-000000000000'

type Rect = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }
type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number }

/** Rotates `point` by `degrees` around `center` (clockwise, matching Penpot's screen-space convention). */
function rotatePoint(point: Point, center: Point, degrees: number): Point {
  const rad = (degrees * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const dx = point.x - center.x
  const dy = point.y - center.y
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  }
}

/**
 * A shape's `transform`: its rotation alone, with no translation part. Penpot applies it about
 * the shape's centre itself, so a matrix that also carries the pivot's offset — or a clone's
 * (dx, dy) — draws the shape that much away from where its selrect says it is (seen in exports:
 * a rotated rect displaced by exactly its matrix's e/f, an offset clone rendered off its board).
 */
function rotationMatrix(degrees: number): Matrix {
  const rad = (degrees * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 }
}

/**
 * A shape's `selrect` and `points`. The selrect is the shape's own box before rotation — the same
 * x/y/width/height the shape carries — and only `points`, its corners, are rotated. Penpot
 * re-derives a shape's x/y/width/height from its selrect whenever it transforms the shape (its
 * exporter does, to bring the exported object to the origin), so a selrect holding the rotated
 * bounding box instead makes a rotated shape change size the first time that happens: seen in
 * exports as a 120×60 rect drawn 134×112.
 */
function selrectAndPoints(rect: Rect, rotation: number) {
  const { x, y, width, height } = rect
  const corners: Point[] = [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ]
  const center = { x: x + width / 2, y: y + height / 2 }
  return {
    selrect: { x, y, width, height, x1: x, y1: y, x2: x + width, y2: y + height },
    points: rotation === 0 ? corners : corners.map((p) => rotatePoint(p, center, rotation)),
  }
}

function transforms(_rect: Rect, rotation: number) {
  if (rotation === 0) {
    return { transform: IDENTITY_MATRIX, 'transform-inverse': IDENTITY_MATRIX }
  }
  return { transform: rotationMatrix(rotation), 'transform-inverse': rotationMatrix(-rotation) }
}

type BaseParams = {
  id?: string
  name: string
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  parentId: string
  frameId: string
  /** Placement within the parent's auto-layout, if the parent has one. */
  layoutItem?: LayoutItem
  /** Overall layer opacity (0-1). Defaults to 1 (fully opaque). */
  opacity?: number
  /** Whether the shape is hidden (eye icon in Penpot UI). */
  hidden?: boolean
  /** Whether the shape is locked (lock icon in Penpot UI). */
  blocked?: boolean
  /** Blend mode (e.g. 'normal', 'multiply', 'screen', 'overlay'). Defaults to 'normal'. */
  blendMode?: string
  /**
   * Horizontal resize constraint — how the shape behaves when its parent frame resizes.
   * `left`/`right`: fix distance to the left/right edge. `leftright`: fix both edges (stretch).
   * `center`: stay centered. `scale`: scale proportionally (default).
   */
  constraintsH?: 'left' | 'right' | 'leftright' | 'center' | 'scale'
  /**
   * Vertical resize constraint — how the shape behaves when its parent frame resizes.
   * `top`/`bottom`: fix distance to the top/bottom edge. `topbottom`: fix both edges (stretch).
   * `center`: stay centered. `scale`: scale proportionally (default).
   */
  constraintsV?: 'top' | 'bottom' | 'topbottom' | 'center' | 'scale'
}

type CornerRadii = { r1?: number; r2?: number; r3?: number; r4?: number }

type GridTrack = { type: 'fixed' | 'percent' | 'flex' | 'auto'; value?: number }

/** Auto-layout config for a `frame`, verified against a live Penpot instance's `add-obj` schema. */
export type FlexLayout = {
  type: 'flex'
  dir?: 'row' | 'row-reverse' | 'column' | 'column-reverse'
  rowGap?: number
  columnGap?: number
  wrapType?: 'wrap' | 'nowrap'
  paddingType?: 'simple' | 'multiple'
  /** Applies to all four sides when `paddingType` is 'simple'; only p1 is read in that case. */
  padding?: { p1?: number; p2?: number; p3?: number; p4?: number }
  alignItems?: 'start' | 'center' | 'end' | 'stretch'
  alignContent?: 'start' | 'center' | 'end' | 'stretch' | 'space-between' | 'space-around' | 'space-evenly'
  justifyItems?: 'start' | 'center' | 'end' | 'stretch'
  justifyContent?: 'start' | 'center' | 'end' | 'stretch' | 'space-between' | 'space-around' | 'space-evenly'
}

export type GridLayout = {
  type: 'grid'
  dir?: 'row' | 'column'
  rowGap?: number
  columnGap?: number
  paddingType?: 'simple' | 'multiple'
  /** Applies to all four sides when `paddingType` is 'simple'; only p1 is read in that case. */
  padding?: { p1?: number; p2?: number; p3?: number; p4?: number }
  alignItems?: 'start' | 'center' | 'end' | 'stretch'
  alignContent?: 'start' | 'center' | 'end' | 'stretch' | 'space-between' | 'space-around' | 'space-evenly'
  justifyItems?: 'start' | 'center' | 'end' | 'stretch'
  justifyContent?: 'start' | 'center' | 'end' | 'stretch' | 'space-between' | 'space-around' | 'space-evenly'
  rows?: GridTrack[]
  columns?: GridTrack[]
}

export type Layout = FlexLayout | GridLayout

function layoutAttrs(layout: Layout | undefined): Record<string, unknown> {
  if (!layout) return {}
  const padding = layout.padding
  const attrs: Record<string, unknown> = {
    layout: layout.type,
    'layout-gap': { 'row-gap': layout.rowGap ?? 0, 'column-gap': layout.columnGap ?? 0 },
    'layout-padding-type': layout.paddingType ?? 'simple',
    'layout-padding': { p1: padding?.p1 ?? 0, p2: padding?.p2 ?? 0, p3: padding?.p3 ?? 0, p4: padding?.p4 ?? 0 },
    'layout-align-items': layout.alignItems ?? 'start',
    'layout-justify-content': layout.justifyContent ?? 'start',
  }
  if (layout.alignContent) attrs['layout-align-content'] = layout.alignContent
  if (layout.justifyItems) attrs['layout-justify-items'] = layout.justifyItems
  if (layout.type === 'flex') {
    attrs['layout-flex-dir'] = layout.dir ?? 'row'
    attrs['layout-wrap-type'] = layout.wrapType ?? 'nowrap'
  } else {
    attrs['layout-grid-dir'] = layout.dir ?? 'row'
    attrs['layout-grid-rows'] = layout.rows ?? [{ type: 'flex', value: 1 }]
    attrs['layout-grid-columns'] = layout.columns ?? [{ type: 'flex', value: 1 }]
  }
  return attrs
}

/** Placement of a shape within an ancestor's auto-layout (flex or grid). */
export type LayoutItem = {
  absolute?: boolean
  zIndex?: number
  horizontalSizing?: 'fill' | 'auto' | 'fix'
  verticalSizing?: 'fill' | 'auto' | 'fix'
  alignSelf?: 'start' | 'center' | 'end' | 'auto' | 'stretch'
  margin?: { m1?: number; m2?: number; m3?: number; m4?: number }
  maxWidth?: number
  maxHeight?: number
  minWidth?: number
  minHeight?: number
  /** Only meaningful when the parent has a grid layout. 1-based. */
  row?: number
  column?: number
  rowSpan?: number
  columnSpan?: number
}

export function layoutItemAttrs(item: LayoutItem | undefined): Record<string, unknown> {
  if (!item) return {}
  const attrs: Record<string, unknown> = {}
  if (item.absolute !== undefined) attrs['layout-item-absolute'] = item.absolute
  if (item.zIndex !== undefined) attrs['layout-item-z-index'] = item.zIndex
  if (item.horizontalSizing) attrs['layout-item-h-sizing'] = item.horizontalSizing
  if (item.verticalSizing) attrs['layout-item-v-sizing'] = item.verticalSizing
  if (item.alignSelf) attrs['layout-item-align-self'] = item.alignSelf
  if (item.margin) {
    const m = item.margin
    attrs['layout-item-margin'] = { m1: m.m1 ?? 0, m2: m.m2 ?? 0, m3: m.m3 ?? 0, m4: m.m4 ?? 0 }
  }
  if (item.maxWidth !== undefined) attrs['layout-item-max-w'] = item.maxWidth
  if (item.maxHeight !== undefined) attrs['layout-item-max-h'] = item.maxHeight
  if (item.minWidth !== undefined) attrs['layout-item-min-w'] = item.minWidth
  if (item.minHeight !== undefined) attrs['layout-item-min-h'] = item.minHeight
  if (item.row !== undefined) attrs['layout-item-row'] = item.row
  if (item.column !== undefined) attrs['layout-item-column'] = item.column
  if (item.rowSpan !== undefined) attrs['layout-item-row-span'] = item.rowSpan
  if (item.columnSpan !== undefined) attrs['layout-item-column-span'] = item.columnSpan
  return attrs
}

export function rect(
  params: BaseParams & {
    fills?: Fill[]
    strokes?: Stroke[]
    shadows?: Shadow[]
  } & CornerRadii,
): Record<string, unknown> {
  const {
    id = randomUUID(),
    name,
    x,
    y,
    width,
    height,
    rotation = 0,
    parentId,
    frameId,
    layoutItem,
    opacity,
    hidden,
    blocked,
    blendMode,
    fills,
    strokes,
    shadows,
    r1,
    r2,
    r3,
    r4,
    constraintsH,
    constraintsV,
  } = params
  return {
    id,
    type: 'rect',
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    fills: fills ?? [],
    strokes: strokes ?? [],
    shadows: shadows ?? [],
    r1: r1 ?? 0,
    r2: r2 ?? 0,
    r3: r3 ?? 0,
    r4: r4 ?? 0,
    ...layoutItemAttrs(layoutItem),
  }
}

export function frame(
  params: BaseParams & {
    fills?: Fill[]
    strokes?: Stroke[]
    shadows?: Shadow[]
    /** Adds flex or grid auto-layout to this frame, controlling how its children are positioned. */
    layout?: Layout
  } & CornerRadii,
): Record<string, unknown> {
  const {
    id = randomUUID(),
    name,
    x,
    y,
    width,
    height,
    rotation = 0,
    parentId,
    frameId,
    layoutItem,
    opacity,
    hidden,
    blocked,
    blendMode,
    layout,
    fills,
    strokes,
    shadows,
    r1,
    r2,
    r3,
    r4,
    constraintsH,
    constraintsV,
  } = params
  return {
    id,
    type: 'frame',
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    fills: fills ?? [{ 'fill-color': '#FFFFFF', 'fill-opacity': 1 }],
    strokes: strokes ?? [],
    shadows: shadows ?? [],
    r1: r1 ?? 0,
    r2: r2 ?? 0,
    r3: r3 ?? 0,
    r4: r4 ?? 0,
    shapes: [],
    'hide-fill-on-export': false,
    ...layoutAttrs(layout),
    ...layoutItemAttrs(layoutItem),
  }
}

/** The kebab-case wire attributes shared by paragraph and text-run nodes; unset fields are omitted. */
function textStyleAttrs(style: Omit<TextRange, 'text'>): Record<string, unknown> {
  return {
    ...(style.typographyRefId !== undefined && { 'typography-ref-id': style.typographyRefId }),
    ...(style.typographyRefFile !== undefined && { 'typography-ref-file': style.typographyRefFile }),
    ...(style.fontId !== undefined && { 'font-id': style.fontId }),
    ...(style.fontVariantId !== undefined && { 'font-variant-id': style.fontVariantId }),
    ...(style.fontFamily !== undefined && { 'font-family': style.fontFamily }),
    ...(style.fontSize !== undefined && { 'font-size': style.fontSize }),
    ...(style.fontWeight !== undefined && { 'font-weight': style.fontWeight }),
    ...(style.fontStyle !== undefined && { 'font-style': style.fontStyle }),
    ...(style.lineHeight !== undefined && { 'line-height': style.lineHeight }),
    ...(style.letterSpacing !== undefined && { 'letter-spacing': style.letterSpacing }),
    ...(style.textDecoration !== undefined && { 'text-decoration': style.textDecoration }),
    ...(style.textTransform !== undefined && { 'text-transform': style.textTransform }),
    ...(style.fills !== undefined && { fills: style.fills }),
  }
}

const BLACK: Fill[] = [{ 'fill-color': '#000000', 'fill-opacity': 1 }]

/**
 * Builds a single paragraph node (for the content tree) from a `TextParagraph` descriptor. Each
 * run is written with the paragraph's style under its own, and a font and fill are always there
 * (Inter 14 regular, black, unless given): Penpot draws a run from the run's own attributes, and
 * a run without a font is not drawn at all (seen in exports as text that simply was not there).
 */
function buildTextParagraphNode(para: TextParagraph): Record<string, unknown> {
  const { textAlign, ranges, ...given } = para
  const style: Omit<TextRange, 'text'> = { fontFamily: 'Inter', fontSize: '14', fontWeight: '400', fills: BLACK }
  for (const [key, value] of Object.entries(given)) if (value !== undefined) Object.assign(style, { [key]: value })
  return {
    type: 'paragraph',
    ...(textAlign !== undefined && { 'text-align': textAlign }),
    ...textStyleAttrs(style),
    children: ranges.map(({ text, ...own }) => ({
      text,
      ...textStyleAttrs({ ...style, ...Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined)) }),
    })),
  }
}

/** A node of a text shape's content tree: root → paragraph-set → paragraph → text run. */
export type TextContentNode = Record<string, unknown> & { children?: TextContentNode[] }

/**
 * Rewrites the paragraph and text-run nodes of a text content tree as `get-file` returned it,
 * leaving every attribute `fn` doesn't touch as it was. Editing a text shape this way, rather
 * than rebuilding its content through `text()`, keeps what the builders don't model: text-style
 * links, font ids, library colour refs, text direction. The camelCase keys go back as they came —
 * Penpot kebab-cases every key of a JSON request body.
 */
export function mapTextNodes(
  node: TextContentNode,
  fn: (node: TextContentNode) => TextContentNode,
): TextContentNode {
  const mapped = node.type === 'paragraph' || typeof node.text === 'string' ? fn(node) : node
  return mapped.children ? { ...mapped, children: mapped.children.map((child) => mapTextNodes(child, fn)) } : mapped
}

export function text(
  params: BaseParams & {
    /**
     * Rich text mode: supply an array of paragraphs (each with its own style and text
     * ranges). When present, `characters`/`fontFamily`/`fontSize`/`fontWeight`/`fillColor`
     * are ignored. Paragraph-level style fields are inherited defaults for all ranges within
     * that paragraph; individual ranges may override any of them.
     */
    paragraphs?: TextParagraph[]
    /** Legacy mode: a single string of text across one paragraph. Used when `paragraphs` is absent. */
    characters?: string
    fontFamily?: string
    fontSize?: string
    fontWeight?: string
    fillColor?: string
    /** Legacy mode: horizontal alignment of the single paragraph. */
    textAlign?: TextParagraph['textAlign']
    /** Legacy mode: text-style link and font ids for the single paragraph and run. */
    typographyRefId?: string
    typographyRefFile?: string
    fontId?: string
    fontVariantId?: string
    /**
     * How the text box grows to fit its content. `"auto-width"` (default): box width expands
     * as text grows. `"auto-height"`: width is fixed, height expands. `"fixed"`: both dimensions
     * are fixed. Matches Penpot's `grow-type` wire field.
     */
    growType?: 'auto-width' | 'auto-height' | 'fixed'
    /**
     * Vertical alignment of the text block within its bounding box. Stored on the content's
     * root node as `vertical-align`. Default: `"top"`.
     */
    verticalAlign?: 'top' | 'center' | 'bottom'
    shadows?: Shadow[]
  },
): Record<string, unknown> {
  const {
    id = randomUUID(),
    name,
    x,
    y,
    width,
    height,
    rotation = 0,
    parentId,
    frameId,
    layoutItem,
    opacity,
    hidden,
    blocked,
    blendMode,
    paragraphs,
    characters = '',
    fontFamily = 'Inter',
    fontSize = '14',
    fontWeight = '400',
    fillColor = '#000000',
    textAlign,
    typographyRefId,
    typographyRefFile,
    fontId,
    fontVariantId,
    growType = 'auto-width',
    verticalAlign = 'top',
    shadows,
    constraintsH,
    constraintsV,
  } = params

  let fills: Fill[]
  let content: Record<string, unknown>

  if (paragraphs) {
    // Rich text mode: build content from the paragraphs array.
    // Shape-level fills default to the first range's fills, or the first paragraph's fills,
    // or solid black — kept in sync with content so Penpot has a consistent fallback.
    const firstParaFills = paragraphs[0]?.fills
    const firstRangeFills = paragraphs[0]?.ranges[0]?.fills
    fills = firstRangeFills ?? firstParaFills ?? [{ 'fill-color': '#000000', 'fill-opacity': 1 }]
    content = {
      type: 'root',
      ...(verticalAlign !== 'top' && { 'vertical-align': verticalAlign }),
      children: [
        {
          type: 'paragraph-set',
          children: paragraphs.map(buildTextParagraphNode),
        },
      ],
    }
  } else {
    // Legacy single-paragraph mode: same structure as before, fully backward-compatible.
    fills = [{ 'fill-color': fillColor, 'fill-opacity': 1 }]
    const style = textStyleAttrs({ typographyRefId, typographyRefFile, fontId, fontVariantId, fontFamily, fontSize, fontWeight, fills })
    content = {
      type: 'root',
      ...(verticalAlign !== 'top' && { 'vertical-align': verticalAlign }),
      children: [
        {
          type: 'paragraph-set',
          children: [
            { type: 'paragraph', ...(textAlign !== undefined && { 'text-align': textAlign }), ...style, children: [{ text: characters, ...style }] },
          ],
        },
      ],
    }
  }

  return {
    id,
    type: 'text',
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    fills,
    shadows: shadows ?? [],
    'grow-type': growType,
    ...layoutItemAttrs(layoutItem),
    content,
  }
}

/**
 * Returns [min, max] values along a single axis for a cubic Bézier from p0 through
 * control points p1/p2 to p3, by finding derivative roots (where dB/dt = 0) and
 * evaluating the curve at t=0, t=1, and any roots in (0,1). Used by `pathBoundingBox`.
 */
function bezierBounds(p0: number, p1: number, p2: number, p3: number): [number, number] {
  // dB/dt = 3[at² + bt + c], coefficients:
  const a = -p0 + 3 * p1 - 3 * p2 + p3
  const b = 2 * (p0 - 2 * p1 + p2)
  const c = p1 - p0

  const ts: number[] = [0, 1]
  if (Math.abs(a) > 1e-12) {
    const disc = b * b - 4 * a * c
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc)
      ts.push((-b + sqrtDisc) / (2 * a), (-b - sqrtDisc) / (2 * a))
    }
  } else if (Math.abs(b) > 1e-12) {
    ts.push(-c / b)
  }

  const at = (t: number) =>
    (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3
  const vals = ts.filter((t) => t >= 0 && t <= 1).map(at)
  return [Math.min(...vals), Math.max(...vals)]
}

/**
 * Computes the tight axis-aligned bounding box of a sequence of path commands.
 * Line-to/move-to extrema are exact; curve-to extrema use `bezierBounds` (real
 * cubic roots, not just control-point envelopes). Returns a 1×1 box at the origin
 * for an empty/degenerate path rather than throwing.
 */
function pathBoundingBox(content: PathCommand[]): { x: number; y: number; width: number; height: number } {
  const xs: number[] = []
  const ys: number[] = []
  let curX = 0
  let curY = 0

  for (const cmd of content) {
    if (cmd.command === 'move-to' || cmd.command === 'line-to') {
      xs.push(cmd.params.x)
      ys.push(cmd.params.y)
      curX = cmd.params.x
      curY = cmd.params.y
    } else if (cmd.command === 'curve-to') {
      const { x, y, c1x, c1y, c2x, c2y } = cmd.params
      const [minX, maxX] = bezierBounds(curX, c1x, c2x, x)
      const [minY, maxY] = bezierBounds(curY, c1y, c2y, y)
      xs.push(minX, maxX)
      ys.push(minY, maxY)
      curX = x
      curY = y
    }
    // close-path: no new extrema
  }

  if (xs.length === 0) return { x: 0, y: 0, width: 1, height: 1 }
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(Math.max(...xs) - x, 1), height: Math.max(Math.max(...ys) - y, 1) }
}

/** Ellipse/circle shape. Penpot uses type `circle` internally; the bounding rect (x, y, width, height)
 * defines the ellipse, so width === height gives a true circle. Same fill/stroke/shadow support as
 * `rect`; no corner radii (they don't apply to ellipses). */
export function circle(
  params: BaseParams & {
    fills?: Fill[]
    strokes?: Stroke[]
    shadows?: Shadow[]
  },
): Record<string, unknown> {
  const { id = randomUUID(), name, x, y, width, height, rotation = 0, parentId, frameId, layoutItem, opacity, hidden, blocked, blendMode, constraintsH, constraintsV, fills, strokes, shadows } = params
  return {
    id,
    type: 'circle',
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    fills: fills ?? [],
    strokes: strokes ?? [],
    shadows: shadows ?? [],
    ...layoutItemAttrs(layoutItem),
  }
}

/**
 * Free-form path shape. The caller supplies `content` (an array of `PathCommand`s);
 * `x`/`y`/`width`/`height` and all geometry fields are derived automatically from the
 * path's bounding box via `pathBoundingBox` (tight bounds, not just control-point
 * envelopes for curves). Supports fills, strokes, and shadows like `rect`/`circle`.
 *
 * To build an ellipse as a path (e.g. as a boolean operand), approximate it with four
 * cubic Bézier curves using the standard k≈0.5523 constant.
 */
export function path(
  params: Omit<BaseParams, 'x' | 'y' | 'width' | 'height'> & {
    content: PathCommand[]
    fills?: Fill[]
    strokes?: Stroke[]
    shadows?: Shadow[]
  },
): Record<string, unknown> {
  const { id = randomUUID(), name, rotation = 0, parentId, frameId, layoutItem, opacity, hidden, blocked, blendMode, constraintsH, constraintsV, content, fills, strokes, shadows } = params
  const bbox = pathBoundingBox(content)
  const { x, y, width, height } = bbox
  return {
    id,
    type: 'path',
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    fills: fills ?? [],
    strokes: strokes ?? [],
    shadows: shadows ?? [],
    content,
    ...layoutItemAttrs(layoutItem),
  }
}

export type BoolType = 'union' | 'difference' | 'intersection' | 'exclusion'

/**
 * Boolean-operation shape. Penpot uses type `bool` with a `bool-type` field for the
 * operation. Children (added via separate `add-obj` changes with `parent-id` pointing at
 * this shape) are the operands; Penpot's editor computes the visual result path from them
 * when the file is opened. The `content` field (the cached result path) is intentionally
 * left empty here — the same way a newly drawn bool in the UI starts before Penpot's
 * browser-side WASM geometry engine has run. Setting `shapes: []` is also correct: Penpot's
 * server-side `add-obj` handler appends each child's id to the parent's `shapes` array
 * when the child's `parent-id` points here (exactly as it does for `frame`).
 *
 * Caller must supply `x`/`y`/`width`/`height` (typically the bounding box of the children).
 */
export function bool(
  params: BaseParams & {
    boolType: BoolType
    fills?: Fill[]
    strokes?: Stroke[]
    shadows?: Shadow[]
  },
): Record<string, unknown> {
  const { id = randomUUID(), name, x, y, width, height, rotation = 0, parentId, frameId, layoutItem, opacity, hidden, blocked, blendMode, constraintsH, constraintsV, boolType, fills, strokes, shadows } = params
  return {
    id,
    type: 'bool',
    'bool-type': boolType,
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    fills: fills ?? [],
    strokes: strokes ?? [],
    shadows: shadows ?? [],
    shapes: [],
    content: [],
    ...layoutItemAttrs(layoutItem),
  }
}

/**
 * Group shape. Groups are transparent containers — no fills, strokes, or corner radii of
 * their own. `shapes` carries the ordered child ids. Geometry (x/y/width/height) is normally
 * derived from the children's visible bounding box by Penpot's editor; updating a group's
 * own geometry via `add-obj` only changes the group's stored bounding-box representation —
 * it does NOT move the children (for that, translate each child separately or use
 * `penpot_align_shapes`/`penpot_distribute_shapes`).
 */
export function group(
  params: BaseParams & { shapes?: string[] },
): Record<string, unknown> {
  const { id = randomUUID(), name, x, y, width, height, rotation = 0, parentId, frameId, layoutItem, opacity, hidden, blocked, blendMode, constraintsH, constraintsV, shapes } = params
  return {
    id,
    type: 'group',
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    shapes: shapes ?? [],
    ...layoutItemAttrs(layoutItem),
  }
}

/** Metadata for an `image` shape — identifies the Penpot media object being displayed. */
export type ImageMetadata = {
  /** UUID of the Penpot media object (returned by `upload-file-media-object`). */
  id: string
  /** Pixel width of the source image (used for aspect-ratio calculations). */
  width: number
  /** Pixel height of the source image. */
  height: number
  /** MIME type, e.g. `"image/png"` or `"image/jpeg"`. */
  mtype?: string
}

/**
 * Image shape. Penpot uses `type: "image"` with a `metadata` field that identifies the
 * uploaded media object. The shape's `x`/`y`/`width`/`height` control the placement and
 * display size on the canvas; the media object's own dimensions (in `metadata`) are used
 * for aspect-ratio preservation when the user holds Shift while resizing in the UI.
 *
 * The media object must already exist in Penpot (created via `upload-file-media-object`
 * or `create-file-media-object-from-url`). Use `penpot_upload_media` to get the `id`
 * and then pass it here as `metadata.id`.
 */
export function image(
  params: BaseParams & { metadata: ImageMetadata },
): Record<string, unknown> {
  const { id = randomUUID(), name, x, y, width, height, rotation = 0, parentId, frameId, layoutItem, opacity, hidden, blocked, blendMode, constraintsH, constraintsV, metadata } = params
  return {
    id,
    type: 'image',
    name,
    x,
    y,
    width,
    height,
    rotation,
    'parent-id': parentId,
    'frame-id': frameId,
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
    ...(opacity !== undefined && { opacity }),
    ...(hidden !== undefined && { hidden }),
    ...(blocked !== undefined && { blocked }),
    ...(blendMode !== undefined && { 'blend-mode': blendMode }),
    ...(constraintsH !== undefined && { 'constraints-h': constraintsH }),
    ...(constraintsV !== undefined && { 'constraints-v': constraintsV }),
    fills: [],
    strokes: [],
    shadows: [],
    r1: 0,
    r2: 0,
    r3: 0,
    r4: 0,
    metadata,
    ...layoutItemAttrs(layoutItem),
  }
}

/**
 * Computes the geometry fields (`selrect`, `points`, `transform`, `transform-inverse`) for a
 * shape with the given bounding rectangle and rotation — the same side-effects applied by all
 * shape builders internally. Used by `buildUpdateChange` in `content.ts` to correctly
 * reconstruct geometry for shape types that have no dedicated builder (svg-raw, etc.)
 * when their position or size is patched.
 */
export function computeShapeGeometry(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
): Record<string, unknown> {
  return {
    ...selrectAndPoints({ x, y, width, height }, rotation),
    ...transforms({ x, y, width, height }, rotation),
  }
}

/**
 * The subset of a shape's own fields (geometry, name, fills, strokes, corner radii,
 * text content/font) that `updateShapeFields` round-trips through the `rect`/
 * `frame`/`text` builders. Deliberately narrower than every attribute a shape can
 * carry (e.g. layout/layoutItem/component/variant tags are left untouched, not
 * read back and reapplied) — those are set once at creation and rarely need
 * hand-editing after the fact, and extracting them correctly would mean hand-
 * mapping camelCase field names Penpot has never been confirmed to return in a
 * form matching the builders' inputs.
 */
export type EditableShapeFields = {
  name: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  opacity?: number
  hidden?: boolean
  blocked?: boolean
  blendMode?: string
  fills?: Fill[]
  strokes?: Stroke[]
  shadows?: Shadow[]
  r1?: number
  r2?: number
  r3?: number
  r4?: number
  /** Legacy single-paragraph text fields (from the first paragraph's first leaf). */
  characters?: string
  fontFamily?: string
  fontSize?: string
  fontWeight?: string
  /**
   * All paragraphs extracted from the text shape's content tree, in the same format
   * `text()` accepts for its `paragraphs` parameter. Populated for text shapes;
   * undefined for all other types. Used by `buildUpdateChange` to preserve existing
   * rich text when a geometry-only patch is applied.
   */
  paragraphs?: TextParagraph[]
  /**
   * Text shape grow mode (`"auto-width"` | `"auto-height"` | `"fixed"`).
   * Populated for text shapes, undefined for others.
   */
  growType?: string
  /**
   * Vertical alignment of the text block within its box (`"top"` | `"center"` | `"bottom"`).
   * Stored on the content root node; populated for text shapes, undefined for others.
   */
  verticalAlign?: string
  /**
   * Horizontal resize constraint (`constraints-h`): how the shape behaves when its parent
   * frame resizes. `left`/`right`: fix distance to that edge. `leftright`: fix both.
   * `center`: stay centered. `scale`: scale proportionally.
   */
  constraintsH?: string
  /**
   * Vertical resize constraint (`constraints-v`): how the shape behaves when its parent
   * frame resizes. `top`/`bottom`: fix distance to that edge. `topbottom`: fix both.
   * `center`: stay centered. `scale`: scale proportionally.
   */
  constraintsV?: string
}

/**
 * Converts fills from the camelCase format returned by `get-file` into the kebab-case
 * `Fill[]` format the shape builders expect. Shared by `extractEditableFields`
 * (for shape-level fills) and `extractParagraphsFromContent` (for per-paragraph/range fills).
 */
function convertRawFills(
  fillsRaw: Array<{
    fillColor?: string
    fillOpacity?: number
    fillColorGradient?: {
      type: 'linear' | 'radial'
      startX: number
      startY: number
      endX: number
      endY: number
      width: number
      stops: Array<{ color: string; opacity: number; offset: number }>
    }
    fillImage?: {
      id: string
      width: number
      height: number
      mtype: string
      name?: string
      keepAspectRatio?: boolean
    }
  }>,
): Fill[] {
  return fillsRaw.map((f): Fill => {
    if (f.fillColorGradient) {
      const g = f.fillColorGradient
      return {
        'fill-color-gradient': {
          type: g.type,
          'start-x': g.startX,
          'start-y': g.startY,
          'end-x': g.endX,
          'end-y': g.endY,
          width: g.width,
          stops: g.stops,
        },
        ...(f.fillOpacity !== undefined ? { 'fill-opacity': f.fillOpacity } : {}),
      }
    }
    if (f.fillImage) {
      const img = f.fillImage
      return {
        'fill-image': {
          id: img.id,
          width: img.width,
          height: img.height,
          mtype: img.mtype,
          ...(img.name !== undefined ? { name: img.name } : {}),
          ...(img.keepAspectRatio !== undefined ? { 'keep-aspect-ratio': img.keepAspectRatio } : {}),
        },
        ...(f.fillOpacity !== undefined ? { 'fill-opacity': f.fillOpacity } : {}),
      }
    }
    // Default: solid fill
    return { 'fill-color': f.fillColor ?? '#000000', 'fill-opacity': f.fillOpacity ?? 1 }
  })
}

/**
 * Converts a text content tree as returned by `get-file` (camelCase keys) into our
 * `TextParagraph[]` builder format (camelCase TypeScript fields, resolved `Fill[]`).
 * Used by `extractEditableFields` so `buildUpdateChange` can preserve existing rich
 * text when a geometry-only patch is applied.
 */
function extractParagraphsFromContent(content: unknown): TextParagraph[] {
  type RawFillRef = Parameters<typeof convertRawFills>[0][number]
  type RawLeaf = {
    text?: string
    fontFamily?: string
    fontSize?: string
    fontWeight?: string
    fontStyle?: string
    lineHeight?: string
    letterSpacing?: string
    textDecoration?: string
    textTransform?: string
    fills?: RawFillRef[]
  }
  type RawParagraph = RawLeaf & {
    type?: string
    textAlign?: string
    children?: RawLeaf[]
  }
  type RawRoot = { children?: Array<{ children?: RawParagraph[] }> }

  const c = content as RawRoot | undefined
  const paragraphNodes = c?.children?.[0]?.children ?? []

  return paragraphNodes
    .filter((p) => p.type === 'paragraph' || p.type === undefined)
    .map((para): TextParagraph => {
      const paraFillsRaw = (para.fills ?? []) as RawFillRef[]
      return {
        ...(para.textAlign !== undefined && { textAlign: para.textAlign as TextParagraph['textAlign'] }),
        ...(para.fontFamily !== undefined && { fontFamily: para.fontFamily }),
        ...(para.fontSize !== undefined && { fontSize: para.fontSize }),
        ...(para.fontWeight !== undefined && { fontWeight: para.fontWeight }),
        ...(para.fontStyle !== undefined && { fontStyle: para.fontStyle }),
        ...(para.lineHeight !== undefined && { lineHeight: para.lineHeight }),
        ...(para.letterSpacing !== undefined && { letterSpacing: para.letterSpacing }),
        ...(para.textDecoration !== undefined && { textDecoration: para.textDecoration }),
        ...(para.textTransform !== undefined && { textTransform: para.textTransform }),
        ...(paraFillsRaw.length > 0 && { fills: convertRawFills(paraFillsRaw) }),
        ranges: (para.children ?? []).map((leaf): TextRange => {
          const leafFillsRaw = (leaf.fills ?? []) as RawFillRef[]
          return {
            text: leaf.text ?? '',
            ...(leaf.fontFamily !== undefined && { fontFamily: leaf.fontFamily }),
            ...(leaf.fontSize !== undefined && { fontSize: leaf.fontSize }),
            ...(leaf.fontWeight !== undefined && { fontWeight: leaf.fontWeight }),
            ...(leaf.fontStyle !== undefined && { fontStyle: leaf.fontStyle }),
            ...(leaf.lineHeight !== undefined && { lineHeight: leaf.lineHeight }),
            ...(leaf.letterSpacing !== undefined && { letterSpacing: leaf.letterSpacing }),
            ...(leaf.textDecoration !== undefined && { textDecoration: leaf.textDecoration }),
            ...(leaf.textTransform !== undefined && { textTransform: leaf.textTransform }),
            ...(leafFillsRaw.length > 0 && { fills: convertRawFills(leafFillsRaw) }),
          }
        }),
      }
    })
}

/**
 * Reads a shape object back from `get-file` (camelCase) into the field shape the
 * `rect`/`frame`/`text` builders expect (kebab-case keys), for the editable-field
 * subset above. `fills`/`strokes` are read from their camelCase inner keys
 * (`fillColor`/`fillOpacity`, `strokeColor`/etc.) — verified live against a real
 * instance's `get-file` response during the components/variants investigation.
 * For text shapes, all paragraphs and ranges are extracted into `paragraphs` (full
 * fidelity round-trip); the legacy `characters`/`fontFamily`/`fontSize`/`fontWeight`
 * fields are populated from the first paragraph's first leaf for backward compat.
 */
export function extractEditableFields(shape: ShapeNode): EditableShapeFields {
  type RawFill = Parameters<typeof convertRawFills>[0][number]
  const fillsRaw = (shape.fills as RawFill[] | undefined) ?? []
  const fills: Fill[] | undefined = fillsRaw.length > 0 ? convertRawFills(fillsRaw) : undefined

  const strokesRaw =
    (shape.strokes as
      | Array<{
          strokeColor: string
          strokeOpacity: number
          strokeWidth: number
          strokeStyle: Stroke['stroke-style']
          strokeAlignment: Stroke['stroke-alignment']
        }>
      | undefined) ?? []
  const strokes: Stroke[] | undefined =
    strokesRaw.length > 0
      ? strokesRaw.map((s) => ({
          'stroke-color': s.strokeColor,
          'stroke-opacity': s.strokeOpacity,
          'stroke-width': s.strokeWidth,
          'stroke-style': s.strokeStyle,
          'stroke-alignment': s.strokeAlignment,
        }))
      : undefined

  const shadowsRaw =
    (shape.shadows as
      | Array<{
          style: Shadow['style']
          offsetX: number
          offsetY: number
          blur: number
          spread: number
          color: { color: string; opacity: number }
          hidden: boolean
        }>
      | undefined) ?? []
  const shadows: Shadow[] | undefined =
    shadowsRaw.length > 0
      ? shadowsRaw.map((s) => ({
          style: s.style,
          'offset-x': s.offsetX,
          'offset-y': s.offsetY,
          blur: s.blur,
          spread: s.spread,
          color: s.color,
          hidden: s.hidden,
        }))
      : undefined

  const content = shape.content as
    | { verticalAlign?: string; children?: Array<{ children?: Array<{ children?: Array<{ text?: string }>; fontFamily?: string; fontSize?: string; fontWeight?: string }> }> }
    | undefined
  const paragraph = content?.children?.[0]?.children?.[0]
  const leaf = paragraph?.children?.[0]

  // Extract all paragraphs for rich text round-trip fidelity.
  const paragraphs =
    shape.type === 'text' && content !== undefined ? extractParagraphsFromContent(content) : undefined

  return {
    name: shape.name as string,
    x: shape.x as number,
    y: shape.y as number,
    width: shape.width as number,
    height: shape.height as number,
    rotation: (shape.rotation as number) ?? 0,
    opacity: shape.opacity as number | undefined,
    hidden: shape.hidden as boolean | undefined,
    blocked: shape.blocked as boolean | undefined,
    blendMode: (shape as Record<string, unknown>)['blend-mode'] as string | undefined,
    fills,
    strokes,
    shadows,
    r1: shape.r1 as number | undefined,
    r2: shape.r2 as number | undefined,
    r3: shape.r3 as number | undefined,
    r4: shape.r4 as number | undefined,
    // Legacy text fields from first paragraph/leaf:
    characters: leaf?.text,
    fontFamily: paragraph?.fontFamily,
    fontSize: paragraph?.fontSize,
    fontWeight: paragraph?.fontWeight,
    // Rich text round-trip:
    paragraphs,
    growType: ((shape as Record<string, unknown>)['grow-type'] ?? (shape as Record<string, unknown>).growType) as string | undefined,
    verticalAlign: content?.verticalAlign,
    constraintsH: (shape as Record<string, unknown>)['constraints-h'] as string | undefined,
    constraintsV: (shape as Record<string, unknown>)['constraints-v'] as string | undefined,
  }
}

// ── Keeping a re-sent shape honest ────────────────────────────────────────────

const STROKE_TOKENS = ['strokeColor', 'strokeWidthTop', 'strokeWidthRight', 'strokeWidthBottom', 'strokeWidthLeft']
const TYPOGRAPHY_TOKENS = ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight', 'textCase', 'textDecoration', 'typography']

/**
 * For each field a patch can set directly: the applied-token keys (as `get-file` returns them)
 * that stop holding once it has. Penpot's editor unapplies a token the moment its attribute is
 * edited by hand (`generate-unapply-tokens` in logic/shapes.cljc; the key sets are
 * `shape-attr->token-attrs` in types/token.cljc). A shape sent back still bound would name a token
 * whose value it no longer has, for Penpot to re-apply over the edit.
 */
export const TOKENS_OVERRIDDEN_BY: Record<string, string[]> = {
  fillColor: ['fill'],
  fillOpacity: ['fill'],
  fills: ['fill'],
  stroke: STROKE_TOKENS,
  clearStroke: STROKE_TOKENS,
  shadows: ['shadow'],
  clearShadows: ['shadow'],
  r1: ['r1'],
  r2: ['r2'],
  r3: ['r3'],
  r4: ['r4'],
  opacity: ['opacity'],
  rotation: ['rotation'],
  width: ['width'],
  height: ['height'],
  x: ['x'],
  y: ['y'],
  fontFamily: ['fontFamily', 'fontWeight', 'typography'],
  fontSize: ['fontSize', 'typography'],
  fontWeight: ['fontWeight', 'typography'],
  paragraphs: [...TYPOGRAPHY_TOKENS, 'fill'],
  layout: ['rowGap', 'columnGap', 'p1', 'p2', 'p3', 'p4'],
  layoutItem: ['m1', 'm2', 'm3', 'm4', 'layoutItemMinW', 'layoutItemMaxW', 'layoutItemMinH', 'layoutItemMaxH'],
}

/** Removes the bindings to `tokenKeys` from a shape's `appliedTokens` (camelCase, as `get-file` returned it). */
export function unapplyTokens(shape: Record<string, unknown>, tokenKeys: Iterable<string>): void {
  const applied = shape.appliedTokens as Record<string, unknown> | undefined
  if (!applied) return
  const dropped = new Set(tokenKeys)
  shape.appliedTokens = Object.fromEntries(Object.entries(applied).filter(([key]) => !dropped.has(key)))
}

/**
 * Moves a text shape's `positionData` by (dx, dy), as Penpot's own `move` does. It is Penpot's
 * cache of where each run of glyphs was laid out, in page coordinates, with the run's text and
 * fills; a moved or copied text that keeps the old entries is drawn where its source was. When the
 * text, its colour or its box changes instead, the cache is simply wrong — drop it (`delete
 * shape.positionData`) and Penpot lays the text out again, as it does for text made here, which
 * never has one.
 */
export function shiftPositionData(shape: Record<string, unknown>, dx: number, dy: number): void {
  const data = shape.positionData as Array<{ x: number; y: number }> | undefined
  if (Array.isArray(data)) shape.positionData = data.map((run) => ({ ...run, x: run.x + dx, y: run.y + dy }))
}

/**
 * The box a shape visibly occupies on the page: around its corner `points`, which carry its
 * rotation. Its `selrect` does not (see `selrectAndPoints`), so it is only the fallback.
 */
export function shapeBounds(shape: Record<string, unknown>): { x1: number; y1: number; x2: number; y2: number } {
  const points = shape.points as Point[] | undefined
  if (Array.isArray(points) && points.length > 0) {
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) }
  }
  const selrect = shape.selrect as { x1?: number; y1?: number; x2?: number; y2?: number } | undefined
  if (selrect?.x1 !== undefined && selrect.y1 !== undefined && selrect.x2 !== undefined && selrect.y2 !== undefined) {
    return { x1: selrect.x1, y1: selrect.y1, x2: selrect.x2, y2: selrect.y2 }
  }
  const x = shape.x as number
  const y = shape.y as number
  return { x1: x, y1: y, x2: x + (shape.width as number), y2: y + (shape.height as number) }
}

/** Which coordinate each number of an SVG path command is: x, y, or neither (an arc's radii and flags). */
const PATH_AXES: Record<string, (index: number) => 'x' | 'y' | undefined> = {
  M: (i) => (i % 2 === 0 ? 'x' : 'y'),
  L: (i) => (i % 2 === 0 ? 'x' : 'y'),
  C: (i) => (i % 2 === 0 ? 'x' : 'y'),
  S: (i) => (i % 2 === 0 ? 'x' : 'y'),
  Q: (i) => (i % 2 === 0 ? 'x' : 'y'),
  T: (i) => (i % 2 === 0 ? 'x' : 'y'),
  H: () => 'x',
  V: () => 'y',
  A: (i) => (i % 7 === 5 ? 'x' : i % 7 === 6 ? 'y' : undefined),
}

/**
 * Moves a path's geometry by (dx, dy). A path's (and a bool's) `content` is in page coordinates,
 * not relative to the shape, so it has to move with it. `get-file` returns it as an SVG path
 * string (`"M40.0,120.0L80.0,40.0Z"`); the array of `{ command, params }` this module builds is
 * handled too. Relative (lowercase) commands are left alone.
 */
export function translatePathContent(content: unknown, dx: number, dy: number): unknown {
  if (typeof content === 'string') {
    // Split at the path command letters only: an `e` inside the numbers is an exponent.
    return content.replace(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi, (whole, command: string, args: string) => {
      const axis = PATH_AXES[command]
      if (!axis) return whole
      let index = 0
      return command + args.replace(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g, (number) => {
        const which = axis(index++)
        return which ? String(Number(number) + (which === 'x' ? dx : dy)) : number
      })
    })
  }
  if (Array.isArray(content)) {
    return content.map((segment: { params?: Record<string, unknown> }) => {
      if (!segment.params) return segment
      const params = Object.fromEntries(
        Object.entries(segment.params).map(([key, value]) =>
          typeof value !== 'number' ? [key, value] : [key, value + (key.endsWith('x') ? dx : key.endsWith('y') ? dy : 0)],
        ),
      )
      return { ...segment, params }
    })
  }
  return content
}

/**
 * A copy of a shape as `get-file` returned it, moved by (dx, dy) — everything Penpot's own `move`
 * moves: x/y, selrect, points, a text's cached glyph layout, and a path's or bool's geometry. Its
 * `transform` is not moved: that is the shape's rotation only (see `rotationMatrix`), and any
 * translation an earlier version of this server left in one is cleared here.
 */
export function translateShape(shape: Record<string, unknown>, dx: number, dy: number): Record<string, unknown> {
  const moved: Record<string, unknown> = { ...shape }
  if (typeof shape.x === 'number') moved.x = shape.x + dx
  if (typeof shape.y === 'number') moved.y = shape.y + dy
  const selrect = shape.selrect as { x1: number; y1: number; x2: number; y2: number } | undefined
  if (selrect) {
    moved.selrect = {
      ...selrect,
      x: selrect.x1 + dx,
      y: selrect.y1 + dy,
      x1: selrect.x1 + dx,
      y1: selrect.y1 + dy,
      x2: selrect.x2 + dx,
      y2: selrect.y2 + dy,
    }
  }
  if (Array.isArray(shape.points)) moved.points = (shape.points as Point[]).map((p) => ({ x: p.x + dx, y: p.y + dy }))
  for (const key of ['transform', 'transformInverse', 'transform-inverse']) {
    if (moved[key]) moved[key] = { ...(moved[key] as Matrix), e: 0, f: 0 }
  }
  shiftPositionData(moved, dx, dy)
  if (shape.type === 'path' || shape.type === 'bool') moved.content = translatePathContent(shape.content, dx, dy)
  return moved
}

export type AddObjChange = {
  type: 'add-obj'
  id: string
  'page-id': string
  'frame-id': string
  'parent-id': string
  obj: Record<string, unknown>
}

/** Wraps a shape object (from `rect`/`frame`/`text`) as an `add-obj` change. */
export function addObj(pageId: string, obj: Record<string, unknown>): AddObjChange {
  return {
    type: 'add-obj',
    id: obj.id as string,
    'page-id': pageId,
    'frame-id': obj['frame-id'] as string,
    'parent-id': obj['parent-id'] as string,
    obj,
  }
}

export type DelObjChange = { type: 'del-obj'; id: string; 'page-id': string }

/** Wraps a shape id as a `del-obj` change, removing it (and, per Penpot's own semantics, its descendants). */
export function delObj(pageId: string, shapeId: string): DelObjChange {
  return { type: 'del-obj', id: shapeId, 'page-id': pageId }
}

// ── Penpot's own structural changes ───────────────────────────────────────────
// These go through `PenpotRpcClient.updateFileTransit`, not `updateFile`: Penpot types their
// shape-id lists as `any`, so over JSON the ids stay plain strings, match no shape, and the
// change is accepted and does nothing. They replace re-adding a parent with a rewritten `shapes`
// array via `add-obj`, which cannot be done to the root frame: `add-obj` appends the shape to its
// parent's children, and the root frame is its own parent, so it ends up listing itself.

/** `mov-objects`: moves `shapeIds`, in that order, under `parentId` at `index` — out of wherever
 * they were, with their descendants' frame ids kept right. */
export function movObjects(pageId: string, parentId: string, shapeIds: string[], index: number): TransitValue {
  return { type: kw('mov-objects'), 'page-id': uuid(pageId), 'parent-id': uuid(parentId), shapes: shapeIds.map(uuid), index }
}

/** `reorder-children`: sorts `parentId`'s existing children into `order` (bottom to top). */
export function reorderChildrenChange(pageId: string, parentId: string, order: string[]): TransitValue {
  return { type: kw('reorder-children'), 'page-id': uuid(pageId), 'parent-id': uuid(parentId), shapes: order.map(uuid) }
}

/** `del-obj`, for a change-set that is sent as transit. */
export function delObjTransit(pageId: string, shapeId: string): TransitValue {
  return { type: kw('del-obj'), 'page-id': uuid(pageId), id: uuid(shapeId) }
}

/** `add-obj` of a shape built by this module (kebab-case keys, no nested ids), for a change-set
 * that is sent as transit. `index` is the position among the parent's children. */
export function addObjTransit(pageId: string, obj: Record<string, unknown>, index?: number): TransitValue {
  const ids = { id: uuid(obj.id as string), 'parent-id': uuid(obj['parent-id'] as string), 'frame-id': uuid(obj['frame-id'] as string) }
  return {
    type: kw('add-obj'),
    'page-id': uuid(pageId),
    ...ids,
    ...(index !== undefined && { index }),
    obj: { ...(obj as Record<string, TransitValue>), ...ids, type: kw(obj.type as string) },
  }
}

/**
 * Wraps a shape object exactly as `get-file` returned it (camelCase) back into an
 * `add-obj` change, for restoring a shape verbatim to prior state — e.g. recreating a
 * shape deleted after a checkpoint, or overwriting a shape's current fields back to a
 * snapshotted version. Unlike `buildUpdateChange`/`buildReorderChange` in tools/content.ts
 * (which rebuild an object from scratch via `rect`/`frame`/`text` and only need to strip
 * stale camelCase duplicates), this doesn't reconstruct anything — it round-trips the
 * whole object as-is, so `transform-inverse`/`hide-fill-on-export` must be explicitly
 * renamed from their camelCase form (not just dropped), matching the same fields
 * `penpot_reorder_shapes` was found to require live (see the note there): dropping
 * `transform-inverse` entirely is rejected by Penpot's malli schema (`nil` where a
 * matrix is required).
 */
export function restoreShapeAsAddObj(pageId: string, shape: ShapeNode): AddObjChange {
  const merged: Record<string, unknown> = {
    ...shape,
    'parent-id': (shape.parentId as string | undefined) ?? (shape['parent-id'] as string),
    'frame-id': (shape.frameId as string | undefined) ?? (shape['frame-id'] as string),
    'transform-inverse': shape.transformInverse ?? shape['transform-inverse'],
    'hide-fill-on-export': shape.hideFillOnExport ?? shape['hide-fill-on-export'] ?? false,
  }
  delete merged.parentId
  delete merged.frameId
  delete merged.transformInverse
  delete merged.hideFillOnExport
  return addObj(pageId, merged)
}

/** Where a shape moves to within its parent's `shapes` (z-order) array — see `reorderChildren`. */
export type ReorderAction =
  | { type: 'front' }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'backward' }
  | { type: 'before'; targetId: string }
  | { type: 'after'; targetId: string }

/**
 * Computes a parent's new child-order array after moving `shapeId` per `action`,
 * matching Penpot's own z-order semantics: later entries in `shapes` render on top
 * (`front` moves an id to the end of the array, `back` to the start). `forward`/
 * `backward` swap with the next/previous sibling; a shape already at that end is
 * left untouched (no-op) rather than throwing, matching Penpot's own UI behavior
 * when "Bring to front" etc. is pressed on a shape already at the front/back.
 * `before`/`after` place `shapeId` immediately before/after `targetId`.
 *
 * This only computes the new array — the caller persists it with `reorderChildrenChange`
 * (Penpot's own `reorder-children`, sent as transit; see the note there).
 */
export function reorderChildren(currentOrder: string[], shapeId: string, action: ReorderAction): string[] {
  const index = currentOrder.indexOf(shapeId)
  if (index === -1) throw new Error(`reorderChildren: shape ${shapeId} is not a child of this parent`)

  const withoutShape = currentOrder.filter((id) => id !== shapeId)

  switch (action.type) {
    case 'front':
      return [...withoutShape, shapeId]
    case 'back':
      return [shapeId, ...withoutShape]
    case 'forward': {
      if (index === currentOrder.length - 1) return currentOrder
      const next = index + 1
      const result = [...currentOrder]
      ;[result[index], result[next]] = [result[next]!, result[index]!]
      return result
    }
    case 'backward': {
      if (index === 0) return currentOrder
      const prev = index - 1
      const result = [...currentOrder]
      ;[result[index], result[prev]] = [result[prev]!, result[index]!]
      return result
    }
    case 'before': {
      if (action.targetId === shapeId) {
        throw new Error('reorderChildren: targetId must not be the same as shapeId')
      }
      const targetIndex = withoutShape.indexOf(action.targetId)
      if (targetIndex === -1) {
        throw new Error(`reorderChildren: target shape ${action.targetId} is not a child of this parent`)
      }
      return [...withoutShape.slice(0, targetIndex), shapeId, ...withoutShape.slice(targetIndex)]
    }
    case 'after': {
      if (action.targetId === shapeId) {
        throw new Error('reorderChildren: targetId must not be the same as shapeId')
      }
      const targetIndex = withoutShape.indexOf(action.targetId)
      if (targetIndex === -1) {
        throw new Error(`reorderChildren: target shape ${action.targetId} is not a child of this parent`)
      }
      return [...withoutShape.slice(0, targetIndex + 1), shapeId, ...withoutShape.slice(targetIndex + 1)]
    }
  }
}

/** The axis-aligned bounding box of one shape, keyed by id — the unit align/distribute operate on. */
export type ShapeBox = { id: string; x1: number; y1: number; x2: number; y2: number }

/** A translation to apply to one shape, keyed by id. Zero-delta entries are omitted by the callers below. */
export type ShapeDelta = { id: string; dx: number; dy: number }

export type AlignEdge = 'left' | 'right' | 'top' | 'bottom' | 'center-h' | 'center-v'

/**
 * Computes the per-shape translation that aligns every box in `boxes` to a common edge/center,
 * matching Penpot's own align actions. Horizontal edges (`left`/`right`/`center-h`) move shapes
 * along x only; vertical edges (`top`/`bottom`/`center-v`) move along y only. The reference line
 * is taken from the group's own bounding box (the min/max/mid across all boxes), so aligning e.g.
 * `left` snaps every shape's left edge to the leftmost shape's left edge — never moving the group
 * as a whole. Returns one `ShapeDelta` per box whose position actually changes (zero-delta boxes,
 * i.e. shapes already on the reference line, are omitted).
 */
export function computeAlignment(boxes: ShapeBox[], edge: AlignEdge): ShapeDelta[] {
  if (boxes.length < 2) throw new Error('computeAlignment: need at least 2 shapes to align')

  const minX = Math.min(...boxes.map((b) => b.x1))
  const maxX = Math.max(...boxes.map((b) => b.x2))
  const minY = Math.min(...boxes.map((b) => b.y1))
  const maxY = Math.max(...boxes.map((b) => b.y2))
  const midX = (minX + maxX) / 2
  const midY = (minY + maxY) / 2

  const deltas: ShapeDelta[] = []
  for (const box of boxes) {
    let dx = 0
    let dy = 0
    switch (edge) {
      case 'left':
        dx = minX - box.x1
        break
      case 'right':
        dx = maxX - box.x2
        break
      case 'center-h':
        dx = midX - (box.x1 + box.x2) / 2
        break
      case 'top':
        dy = minY - box.y1
        break
      case 'bottom':
        dy = maxY - box.y2
        break
      case 'center-v':
        dy = midY - (box.y1 + box.y2) / 2
        break
    }
    if (dx !== 0 || dy !== 0) deltas.push({ id: box.id, dx, dy })
  }
  return deltas
}

export type DistributeAxis = 'horizontal' | 'vertical'

/**
 * Computes the per-shape translation that distributes every box in `boxes` so the gaps BETWEEN
 * adjacent shapes are equal along `axis`, matching Penpot's own "distribute horizontal spacing" /
 * "distribute vertical spacing" actions. The two outermost shapes (by leading edge, then trailing
 * edge) stay put; the shapes in between slide so every gap equals the total free space divided by
 * the number of gaps. Free space can be negative (overlapping shapes), in which case they're spread
 * to an even negative overlap rather than throwing. Needs at least 3 shapes (fewer has nothing to
 * distribute). Returns one `ShapeDelta` per box that actually moves (the two ends, and any interior
 * shape already evenly spaced, are omitted).
 */
export function computeDistribution(boxes: ShapeBox[], axis: DistributeAxis): ShapeDelta[] {
  if (boxes.length < 3) throw new Error('computeDistribution: need at least 3 shapes to distribute')

  const horizontal = axis === 'horizontal'
  const lead = (b: ShapeBox) => (horizontal ? b.x1 : b.y1)
  const trail = (b: ShapeBox) => (horizontal ? b.x2 : b.y2)
  const size = (b: ShapeBox) => trail(b) - lead(b)

  // Sort by leading edge (tie-break on trailing edge) so the outermost shapes are the endpoints.
  const sorted = [...boxes].sort((a, b) => lead(a) - lead(b) || trail(a) - trail(b))
  const first = sorted[0]!
  const last = sorted[sorted.length - 1]!

  const span = trail(last) - lead(first)
  const totalSize = sorted.reduce((sum, b) => sum + size(b), 0)
  const gap = (span - totalSize) / (sorted.length - 1)

  const deltas: ShapeDelta[] = []
  let cursor = lead(first)
  for (const box of sorted) {
    const targetLead = cursor
    const delta = targetLead - lead(box)
    if (delta !== 0) {
      deltas.push({ id: box.id, dx: horizontal ? delta : 0, dy: horizontal ? 0 : delta })
    }
    cursor = targetLead + size(box) + gap
  }
  return deltas
}

export type AddPageChange = { type: 'add-page'; id: string; name: string }

export function addPage(name: string, id: string = randomUUID()): AddPageChange {
  return { type: 'add-page', id, name }
}

/** Penpot renames a page with `mod-page`; it has no `rename-page` change (HTTP 400, verified live). */
export type RenamePageChange = { type: 'mod-page'; id: string; name: string }

export function renamePage(id: string, name: string): RenamePageChange {
  return { type: 'mod-page', id, name }
}

export type DelPageChange = { type: 'del-page'; id: string }

export function delPage(id: string): DelPageChange {
  return { type: 'del-page', id }
}

/**
 * Attributes that mark a shape object as the main instance (root) of a component,
 * verified against a live instance: only the root shape of the main-instance tree
 * carries `component-id`/`component-file`/`component-root`/`main-instance` — its
 * descendants (if any) are plain shapes, no different from a non-component tree.
 *
 * When `variant` is given, also tags the shape as belonging to a variant group:
 * `variant-id` (the group's id — see the important note on `variantContainerAttrs`
 * about what this id must be) and `variant-name` (this variant's display label,
 * e.g. "Primary" — the shape-level field is just a label; the structured
 * property/value pairs live on the component's `add-component` entry instead, see
 * `addComponent`). Verified end-to-end against a live instance: after building a
 * group this way, `container.variants.properties`/`variantComponents()` and
 * `instance.switchVariant(pos, value)` all behave exactly as they do for a group
 * built through Penpot's own plugin API (`createVariantFromComponents`).
 */
export function componentRootAttrs(
  componentId: string,
  fileId: string,
  variant?: { variantId: string; name: string },
): Record<string, unknown> {
  return {
    'component-id': componentId,
    'component-file': fileId,
    'component-root': true,
    'main-instance': true,
    ...(variant ? { 'variant-id': variant.variantId, 'variant-name': variant.name } : {}),
  }
}

export type VariantProperty = { name: string; value: string }

export type AddComponentChange = {
  type: 'add-component'
  id: string
  name: string
  path: string
  'main-instance-id': string
  'main-instance-page': string
  'variant-id'?: string
  'variant-properties'?: VariantProperty[]
}

/**
 * Registers a shape tree (already added via `add-obj`) as a component in the file's
 * components map. When `variant` is given, also records this component's
 * `variant-id` (shared across the group) and `variant-properties` (this component's
 * own name/value pairs, e.g. `[{ name: "Type", value: "Primary" }]`) — verified live:
 * these are accepted and persisted on the components-map entry, independently of the
 * shape-level `variant-name` set via `componentRootAttrs`.
 */
export function addComponent(
  componentId: string,
  name: string,
  mainInstanceId: string,
  mainInstancePage: string,
  path: string = '',
  variant?: { variantId: string; properties: VariantProperty[] },
): AddComponentChange {
  return {
    type: 'add-component',
    id: componentId,
    name,
    path,
    'main-instance-id': mainInstanceId,
    'main-instance-page': mainInstancePage,
    ...(variant ? { 'variant-id': variant.variantId, 'variant-properties': variant.properties } : {}),
  }
}

/**
 * Attributes for the `frame` that physically groups a variant group's main
 * instances (Penpot's `VariantContainer`, verified live: `is-variant-container`
 * and `variant-id` on a `frame` shape). Its `shapes` array must list every main
 * instance's id, and each of those main instances' `parent-id`/`frame-id` must
 * point at this container — set both at `add-obj` time, since reparenting an
 * already-created shape via `mov-objects` was tested and found not to work
 * through this RPC surface (the change is accepted but silently has no effect).
 *
 * IMPORTANT, found only by diffing against a group built through Penpot's own
 * plugin API: `variantId` must be the container shape's OWN id, not an
 * independently generated id. A group built with a separate variant-id round-trips
 * through the RPC schema without error, but the editor then can't resolve the
 * group — `Variants.properties` and `variantComponents()` silently come back
 * empty, so the swap UI has nothing to show. Always call this as
 * `variantContainerAttrs(containerId)`.
 */
export function variantContainerAttrs(variantId: string): Record<string, unknown> {
  return {
    'is-variant-container': true,
    'variant-id': variantId,
  }
}

/**
 * A plain shape tree node, as read back from `get-file` (camelCase) — the minimum
 * shape needed to clone a main-instance tree into a new component instance/copy.
 */
export type ShapeNode = {
  id: string
  type: string
  shapes?: string[]
} & Record<string, unknown>

/** What marks a shape as a variant of a component, or as the board that holds a component's variants. */
const VARIANT_KEYS = ['variantId', 'variant-id', 'variantName', 'variant-name', 'isVariantContainer', 'is-variant-container']

/**
 * Makes `obj` — the clone of a node of a component's main — the matching node of a copy of that
 * component, as Penpot's own `make-component-instance` does: linked through `shape-ref` to the
 * node it was cloned from, and without what only a main carries. A component nested in the main
 * keeps its own `component-id`/`component-file`: in the copy it is a nested copy still.
 */
function toCopyNode(obj: Record<string, unknown>, mainNodeId: string): void {
  for (const key of ['shapeRef', 'mainInstance', 'main-instance', 'componentRoot', 'component-root', 'touched', ...VARIANT_KEYS]) {
    delete obj[key]
  }
  obj['shape-ref'] = mainNodeId
}

/**
 * Points a cloned grid board's cells at the clones of the shapes they hold, as Penpot's
 * `remap-grid-cells` does. `ids` maps each source shape to its clone.
 */
function remapGridCells(changes: AddObjChange[], ids: Map<string, string>): void {
  for (const { obj } of changes) {
    const key = obj.layoutGridCells ? 'layoutGridCells' : 'layout-grid-cells'
    const cells = obj[key] as Record<string, { shapes?: string[] }> | undefined
    if (!cells) continue
    obj[key] = Object.fromEntries(
      Object.entries(cells).map(([cellId, cell]) => [cellId, { ...cell, shapes: (cell.shapes ?? []).map((id) => ids.get(id) ?? id) }]),
    )
  }
}

/** What a shape's new parent is to a component, by the tests Penpot's duplicate makes on it. */
export type PlaceInComponent = {
  /** The parent is part of a copy of a component. */
  inCopy: boolean
  /** The parent is, or is inside, a component's main. */
  inMain: boolean
  /** Either of those, or the parent is itself a copy's or a main's root: Penpot's `in-any-component?`. */
  inComponent: boolean
}

/** Where a shape placed under `parentId` stands: see `PlaceInComponent`. `objects` is the page as `get-file` returns it. */
export function placeInComponent(objects: Record<string, Record<string, unknown> | undefined>, parentId: string): PlaceInComponent {
  const parent = parentId === ROOT_FRAME_ID ? undefined : objects[parentId]
  if (!parent) return { inCopy: false, inMain: false, inComponent: false }
  const inCopy = parent.shapeRef !== undefined
  // Up to the nearest component root: inside a main only if that root is one.
  let inMain = false
  const seen = new Set<string>()
  for (let shape: Record<string, unknown> | undefined = parent; shape && shape.id !== ROOT_FRAME_ID && !seen.has(shape.id as string); shape = objects[shape.parentId as string]) {
    if (shape.mainInstance) inMain = true
    if (shape.componentId !== undefined) break
    seen.add(shape.id as string)
  }
  return { inCopy, inMain, inComponent: inCopy || inMain || parent.componentId !== undefined }
}

/**
 * Deep-clones a main-instance shape tree (root + descendants, looked up by id in
 * `objects`) into a fresh copy with new ids, offset by `(dx, dy)`, parented under
 * `parentId`/`frameId`. Every cloned node gets `shape-ref` pointing at its main-tree
 * counterpart (see `toCopyNode`); the root of the copy additionally gets
 * `component-id`/`component-file` and, unless the copy is `nested`, `component-root`,
 * which is what tells Penpot a copy standing on its own from one inside another
 * component. Returns one `add-obj` change per cloned node, in parent-before-child order.
 */
export function cloneComponentInstance(params: {
  pageId: string
  objects: Record<string, ShapeNode>
  mainRootId: string
  componentId: string
  componentFileId: string
  parentId: string
  frameId: string
  dx: number
  dy: number
  /** The copy is placed inside another component (its main or a copy of it). */
  nested?: boolean
}): AddObjChange[] {
  const { pageId, objects, mainRootId, componentId, componentFileId, parentId, frameId, dx, dy } = params
  const changes: AddObjChange[] = []
  const ids = new Map<string, string>()

  function cloneNode(
    mainId: string,
    newParentId: string,
    newFrameId: string,
    isRoot: boolean,
    newId: string = randomUUID(),
  ): string {
    const main = objects[mainId]
    if (!main) throw new Error(`Main instance shape ${mainId} not found in file`)
    ids.set(mainId, newId)

    const obj: Record<string, unknown> = {
      ...translateShape(main, dx, dy),
      id: newId,
      'parent-id': newParentId,
      'frame-id': newFrameId,
    }
    toCopyNode(obj, mainId)
    // Drop camelCase duplicates from the source (get-file returns camelCase; add-obj needs kebab-case).
    obj.transform ??= IDENTITY_MATRIX
    obj['transform-inverse'] = obj.transformInverse ?? obj['transform-inverse'] ?? IDENTITY_MATRIX
    delete obj.parentId
    delete obj.frameId
    delete obj.transformInverse

    if (isRoot) {
      delete obj.componentId
      delete obj.componentFile
      obj['component-id'] = componentId
      obj['component-file'] = componentFileId
      if (!params.nested) obj['component-root'] = true
    }

    const childIds = main.shapes ?? []
    const isFrame = main.type === 'frame'
    // Pre-compute the children's new ids so `obj.shapes` is correct, but don't recurse into
    // them (i.e. don't push their add-obj changes) until after this node's own change is
    // pushed, so `changes` comes out parent-before-child.
    const childNewIds = childIds.map(() => randomUUID())
    obj.shapes = childNewIds

    changes.push({
      type: 'add-obj',
      id: newId,
      'page-id': pageId,
      'frame-id': newFrameId,
      'parent-id': newParentId,
      obj,
    })

    childIds.forEach((childId, i) => {
      cloneNode(childId, newId, isFrame ? newId : newFrameId, false, childNewIds[i]!)
    })
    return newId
  }

  cloneNode(mainRootId, parentId, frameId, true)
  remapGridCells(changes, ids)
  return changes
}

/**
 * Deep-clones a plain shape tree (root + descendants, looked up by id in `objects`)
 * into a fresh copy with new ids, offset by `(dx, dy)`, optionally reparented under
 * `parentId`/`frameId` (defaults to the original root's own parent/frame, i.e. a
 * duplicate placed alongside the source). This is plain shape duplication (e.g.
 * Penpot's own Ctrl+D): a plain shape gets no component tags. What a component
 * needs is kept right, by the rules of Penpot's own duplicate:
 * - the clone of a copy of a component is another copy of it, tags carried over;
 * - the clone of a part of a copy that is not itself a component — a shape picked
 *   out of one — is a plain shape, its link to the main and its override marks
 *   gone; a component nested further down in it stays a copy of its component;
 * - the clone of a component's main — on its own or inside a cloned board — is a
 *   copy of that component (see `toCopyNode`), never a second main: a component
 *   has one, and deleting a shape tagged as a main in Penpot's editor deletes the
 *   component;
 * - a component placed on its own is a component root (`component-root`), one
 *   placed inside another component (see `into`) is not;
 * - a nested copy that leaves the copy it was swapped into loses its swap slot;
 * - nothing cloned is a variant or a board of variants, since those hold mains;
 * - a grid board's cells hold the clones of the shapes they held.
 * A nested copy that leaves its outer copy also has to be linked to its own
 * component's main; that takes other pages and files, so the caller does it.
 * Returns one `add-obj` change per cloned node, in parent-before-child order.
 */
export function cloneShapes(params: {
  pageId: string
  objects: Record<string, ShapeNode>
  rootId: string
  parentId?: string
  frameId?: string
  dx: number
  dy: number
  /** Filled in with each source shape's id → its copy's id, for callers that clone several roots. */
  ids?: Map<string, string>
  /** What the clone's new parent is to a component; leave out for a parent that is part of none. */
  into?: PlaceInComponent
}): AddObjChange[] {
  const { pageId, objects, rootId, dx, dy } = params
  const changes: AddObjChange[] = []
  const ids = params.ids ?? new Map<string, string>()
  const into = params.into ?? { inCopy: false, inMain: false, inComponent: false }

  const sourceRoot = objects[rootId]
  if (!sourceRoot) throw new Error(`Shape ${rootId} not found in file`)
  const parentId = params.parentId ?? (sourceRoot['parent-id'] as string | undefined) ?? (sourceRoot.parentId as string)
  const frameId = params.frameId ?? (sourceRoot['frame-id'] as string | undefined) ?? (sourceRoot.frameId as string)

  /**
   * What a node needs to know of the nodes above it, cloned and not:
   * - `ofMain`: it is part of a main that is being cloned as a copy;
   * - `ofCopy`: it is part of a component copy that is being cloned as one;
   * - `parent`: what its new parent is to a component;
   * - `slotOpen`: no component root or nested copy has been met on the way down from the cloned root.
   */
  type Above = { ofMain: boolean; ofCopy: boolean; parent: PlaceInComponent; slotOpen: boolean }

  function cloneNode(sourceId: string, newParentId: string, newFrameId: string, newId: string, above: Above): string {
    const source = objects[sourceId]
    if (!source) throw new Error(`Shape ${sourceId} not found in file`)
    ids.set(sourceId, newId)

    const obj: Record<string, unknown> = {
      ...translateShape(source, dx, dy),
      id: newId,
      'parent-id': newParentId,
      'frame-id': newFrameId,
    }
    const has = (key: string, kebab: string) => (source[key] ?? source[kebab]) !== undefined
    const isMain = Boolean(source.mainInstance ?? source['main-instance'])
    const isHead = has('componentId', 'component-id')
    const ofMain = isMain || above.ofMain
    const ofCopy = !ofMain && (above.ofCopy || isHead)
    for (const key of VARIANT_KEYS) delete obj[key]
    if (ofMain) {
      toCopyNode(obj, sourceId)
    } else if (!ofCopy) {
      // Penpot's `detach-shape`.
      for (const key of [
        'componentId', 'component-id', 'componentFile', 'component-file', 'componentRoot', 'component-root',
        'mainInstance', 'main-instance', 'remoteSynced', 'remote-synced', 'shapeRef', 'shape-ref', 'touched',
      ]) {
        delete obj[key]
      }
    } else if (above.slotOpen && isHead && !has('componentRoot', 'component-root') && !above.parent.inCopy && Array.isArray(obj.touched)) {
      obj.touched = obj.touched.filter((group) => !String(group).startsWith('swap-slot-'))
    }
    if (isHead) {
      delete obj.componentRoot
      delete obj['component-root']
      if (!above.parent.inComponent) obj['component-root'] = true
    }
    // What this node, cloned, is to a component, for its children.
    const linked = ofMain || ofCopy
    const inMain = above.parent.inMain && !isHead
    const below: Above = {
      ofMain,
      ofCopy,
      parent: { inCopy: linked, inMain, inComponent: linked || inMain },
      slotOpen: above.slotOpen && !isHead,
    }
    // Drop camelCase duplicates from the source (get-file returns camelCase; add-obj needs kebab-case).
    obj.transform ??= IDENTITY_MATRIX
    obj['transform-inverse'] = obj.transformInverse ?? obj['transform-inverse'] ?? IDENTITY_MATRIX
    delete obj.parentId
    delete obj.frameId
    delete obj.transformInverse

    const childIds = source.shapes ?? []
    const isFrame = source.type === 'frame'
    // Pre-compute the children's new ids so `obj.shapes` is correct, but don't recurse into
    // them (i.e. don't push their add-obj changes) until after this node's own change is
    // pushed, so `changes` comes out parent-before-child.
    const childNewIds = childIds.map(() => randomUUID())
    obj.shapes = childNewIds

    changes.push({
      type: 'add-obj',
      id: newId,
      'page-id': pageId,
      'frame-id': newFrameId,
      'parent-id': newParentId,
      obj,
    })

    childIds.forEach((childId, i) => {
      cloneNode(childId, newId, isFrame ? newId : newFrameId, childNewIds[i]!, below)
    })
    return newId
  }

  cloneNode(rootId, parentId, frameId, randomUUID(), { ofMain: false, ofCopy: false, parent: into, slotOpen: true })
  remapGridCells(changes, ids)
  return changes
}
