import { sceneLowering, type DrawingFactory, type DrawingDocument } from '../scene/drawing.ts'
import { generatedIds } from '../shared/generated-identity.ts'
import { createFillInkResolver } from '../color-resolver.ts'
import { escapeAttr } from '../multiline-utils.ts'
import type { SceneNode } from '../scene/ir.ts'
import { resolveRoleStyle, sceneRoleTraits } from '../scene/roles.ts'
import { categoricalPalette, CategoricalPaletteConstraintError } from '../shared/categorical-palette.ts'
import { contrastRatio, isSixDigitHex, mixHex, toHex, tryParseCssColor, WCAG_AA_TEXT_CONTRAST } from '../shared/color-math.ts'
import { apcaContrast, deltaEOK } from '../shared/perceptual-color.ts'
import { hierarchyChildren } from '../shared/hierarchy-model.ts'
import { drawingDocument, drawingDocumentOpen } from '../shared/scene-document.ts'
import { diagramTitleFields, FLOWCHART_STYLE_DEFAULTS, resolveRenderStyle } from '../styles.ts'
import type { RenderContext } from '../types.ts'
import { resolvedColorValue } from '../theme.ts'
import type { PositionedTreemap } from './types.ts'

/** Shading below a branch: percentage points of branch colour given up per
 * level, the deepest level that still steps, and the retry increment. */
const SHADE_STEP = 22, SHADE_LEVELS = 3, SHADE_RETRY = 6
/** The categorical palette's page-visibility floors (WCAG ratio and APCA
 * |Lc|, src/shared/categorical-palette.ts) and its peer separation (ΔE_OK). */
const PAGE_CONTRAST_FLOOR = 1.25, PAGE_APCA_FLOOR = 15, BRANCH_SEPARATION = 0.1
/** Percentage points of theme ink per step while a wrapper's neutral panel
 * searches for page visibility. */
const NEUTRAL_STEP = 4

export function lowerTreemapDrawing<T>(marks: DrawingFactory<T>, { positioned: chart, colors, resolved }: RenderContext<PositionedTreemap>): DrawingDocument<T> {
  const style = resolveRenderStyle(resolved.renderOptions, { ...FLOWCHART_STYLE_DEFAULTS, nodeLabelFontSize: chart.config.labelFontSize }, resolved.styleFace)
  const categoryCount = Math.max(0, ...chart.cells.map(cell => cell.category)) + 1,
    paletteInputs = { accent: colors.accent, bg: colors.bg },
    palette = categoricalPalette(categoryCount, paletteInputs)
  const parts: T[] = [drawingDocumentOpen(marks, chart, colors, resolved.renderOptions.transparent ?? false)]
  const contents = new Map<string, T[]>()
  const inkForFill = createFillInkResolver(colors)
  // At most the two Style role inks add a palette. Source-class inks never
  // multiply palette work and retain their authored-paint limitations.
  const inkPalettes = new Map<string, string[]>(), inkHalos = new Map<string, string>(),
    pageHalo = (resolved.paintBackendId === 'backend:rough' || resolved.paintBackendId === 'backend:hybrid') && sceneRoleTraits('label').textHalo,
    page = pageHalo ? tryParseCssColor(resolvedColorValue('var(--bg)', colors) ?? colors.bg) : undefined
  const paletteForInk = (ink: string | undefined): string[] => {
    if (ink === undefined) return palette
    const retained = inkPalettes.get(ink)
    if (retained) return retained
    const parsed = tryParseCssColor(resolvedColorValue(ink, colors) ?? ink)
    // The selected sketch backend puts label glyphs on its page-colored halo.
    // A page-readable ink therefore does not constrain the rectangle beneath.
    const concreteInk = parsed?.[3] === 1 ? toHex(parsed[0], parsed[1], parsed[2]) : undefined,
      readsOnHalo = concreteInk !== undefined && page?.[3] === 1 && contrastRatio(concreteInk, toHex(page[0], page[1], page[2]))! >= WCAG_AA_TEXT_CONTRAST
    let derived = palette
    if (concreteInk !== undefined && !readsOnHalo) {
      try { derived = categoricalPalette(categoryCount, { ...paletteInputs, labelInk: concreteInk }) }
      catch (error) {
        if (!(error instanceof CategoricalPaletteConstraintError)) throw error
        // A fixed ink and page can leave no jointly visible, distinct palette.
        // Keep the quantitative fills and authored ink; give glyphs a separate
        // opaque surface rather than weakening either contrast requirement.
        inkHalos.set(ink, contrastRatio(concreteInk, '#000000')! >= contrastRatio(concreteInk, '#ffffff')! ? '#000000' : '#ffffff')
      }
    }
    inkPalettes.set(ink, derived)
    return derived
  }
  // A cell below its branch takes a step of the branch colour toward the page
  // per level, so nesting reads as one branch. A step is kept only while the
  // fill stays visible on the page, readable under a fixed ink and distinct
  // from every other branch colour; otherwise a smaller step is used.
  const bgParsed = tryParseCssColor(resolvedColorValue(colors.bg, colors) ?? colors.bg),
    bgHex = bgParsed?.[3] === 1 ? toHex(bgParsed[0], bgParsed[1], bgParsed[2]) : undefined
  const shadedFill = (colours: readonly string[], category: number, shade: number, ink: string | undefined): string | undefined => {
    const base = colours[category]
    if (base === undefined || shade <= 0 || bgHex === undefined || !isSixDigitHex(base)) return base
    const inkParsed = ink === undefined ? undefined : tryParseCssColor(resolvedColorValue(ink, colors) ?? ink),
      inkHex = inkParsed?.[3] === 1 ? toHex(inkParsed[0], inkParsed[1], inkParsed[2]) : undefined
    for (let pct = 100 - SHADE_STEP * Math.min(shade, SHADE_LEVELS); pct < 100; pct += SHADE_RETRY) {
      const candidate = mixHex(base, bgHex, pct)
      if (contrastRatio(candidate, bgHex)! < PAGE_CONTRAST_FLOOR || Math.abs(apcaContrast(candidate, bgHex) ?? 0) < PAGE_APCA_FLOOR) continue
      if (inkHex !== undefined && contrastRatio(inkHex, candidate)! < WCAG_AA_TEXT_CONTRAST) continue
      const own = deltaEOK(candidate, base) ?? 0
      if (colours.some((other, index) => index !== category && isSixDigitHex(other) && ((deltaEOK(candidate, other) ?? 1) < Math.max(BRANCH_SEPARATION, own)))) continue
      return candidate
    }
    return base
  }
  // A wrapping section is not a category: it sits on a neutral panel, the
  // node surface or else the first step of the theme's ink toward the page,
  // that keeps the page floors and stays apart from every fill drawn inside
  // it. The panel shows without a frame, as Treemap separators are page
  // coloured; the palette search did not choose it for a fixed ink, so an
  // ink unreadable there gets a halo.
  const concreteHex = (paint: string): string | undefined => {
    const parsed = tryParseCssColor(resolvedColorValue(paint, colors) ?? paint)
    return parsed?.[3] === 1 ? toHex(parsed[0], parsed[1], parsed[2]) : undefined
  }
  const neutralFill = (drawn: ReadonlySet<string>): string => {
    const surface = concreteHex('var(--_node-fill)'), ink = concreteHex('var(--_text)')
    if (bgHex === undefined) return surface ?? 'var(--_node-fill)'
    const candidates = [...(surface ? [surface] : []), ...(ink ? Array.from({ length: Math.floor(100 / NEUTRAL_STEP) }, (_, index) => mixHex(ink, bgHex, NEUTRAL_STEP * (index + 1))) : [])]
    return candidates.find(candidate =>
      contrastRatio(candidate, bgHex)! >= PAGE_CONTRAST_FLOOR && Math.abs(apcaContrast(candidate, bgHex) ?? 0) >= PAGE_APCA_FLOOR
      && [...drawn].every(other => (deltaEOK(candidate, other) ?? 1) >= BRANCH_SEPARATION)) ?? surface ?? 'var(--_node-fill)'
  }
  const wrapperHalo = (ink: string, surface: string): string | undefined => {
    const inkHex = concreteHex(ink), surfaceHex = concreteHex(surface)
    if (inkHex === undefined || surfaceHex === undefined || contrastRatio(inkHex, surfaceHex)! >= WCAG_AA_TEXT_CONTRAST) return undefined
    return contrastRatio(inkHex, '#000000')! >= contrastRatio(inkHex, '#ffffff')! ? '#000000' : '#ffffff'
  }
  const childrenByParent = hierarchyChildren(chart.body.nodes)
  const total = chart.cells.filter(cell => !cell.node.parentId).reduce((sum, cell) => sum + cell.total, 0)
  if (chart.title) parts.push(marks.text(diagramTitleFields(chart.title, style, generatedIds(chart.cells.map(cell => cell.node.id)))))
  // Wrappers on the neutral panel draw last, so the panel can keep apart from
  // the fills drawn inside it.
  const drawnFills = new Set<string>(), deferred: typeof chart.cells = []
  const drawCell = (cell: (typeof chart.cells)[number], neutral: string | undefined): void => {
    if (cell.width <= 0 || cell.height <= 0) {
      contents.set(cell.node.id, [])
      return
    }
    const section = cell.node.value === undefined,
      channels = { value: total > 0 ? cell.total / total : 0, category: String(cell.category) },
      roleStyle = resolveRoleStyle(resolved.styleFace, 'bar', channels, { includeFallback: false })
    const authored = cell.node.className ? chart.body.classDefs[cell.node.className] : undefined
    const roleFill = section ? style.groupFillColor : style.nodeFillColor,
      roleInk = section ? style.groupTextColor : style.nodeTextColor,
      explicitInk = authored?.color ?? roleInk,
      headerFill = section && cell.headerHeight ? (authored?.fill ?? style.groupHeaderFillColor) : undefined,
      declaredFill = authored?.fill ?? roleStyle?.fillColor ?? roleFill,
      derivedPalette = declaredFill === undefined && headerFill === undefined && authored?.color === undefined ? paletteForInk(roleInk) : palette,
      onPanel = declaredFill === undefined && cell.category < 0
    if (onPanel && neutral === undefined) {
      deferred.push(cell)
      return
    }
    const fill = declaredFill ?? (onPanel ? neutral : shadedFill(derivedPalette, cell.category, cell.shade, derivedPalette === palette ? undefined : roleInk)) ?? 'var(--_node-fill)',
      stroke = authored?.stroke ?? roleStyle?.strokeColor ?? roleStyle?.borderColor ?? (section ? style.groupBorderColor : style.nodeBorderColor) ?? 'var(--bg)',
      strokeWidth = authored?.['stroke-width'] ?? String(roleStyle?.lineWidth ?? (section ? resolved.styleFace?.group?.lineWidth : resolved.styleFace?.node?.lineWidth) ?? chart.config.borderWidth),
      radius = Math.min((section ? style.groupCornerRadius : style.cornerRadius) ?? 0, cell.width / 2, cell.height / 2, headerFill ? cell.headerHeight! / 2 : Infinity)
    // Authored class and Style ink are authoritative on categorical surfaces
    // too. Only the family's derived text tone is contrast-adapted.
    const textFill = headerFill ?? fill
    const ink = explicitInk ?? inkForFill('var(--_text)', textFill, Boolean(authored?.fill || roleStyle?.fillColor || headerFill || !roleFill))
    const halo = explicitInk === roleInk && roleInk !== undefined ? (inkHalos.get(roleInk) ?? (onPanel && !headerFill ? wrapperHalo(roleInk, textFill) : undefined)) : undefined
    const labelPaint = { fill: ink, ...(halo ? { stroke: halo, strokeWidth: '3', strokeLinejoin: 'round' as const, paintOrder: 'stroke' } : {}) }
    const owner = { id: cell.node.id, role: section ? ('group' as const) : ('node' as const) }
    const children: T[] = []
    if (cell.width > 0 && cell.height > 0)
      children.push(
        marks.shape({
          id: `cell:${cell.node.id}`,
          role: 'bar',
          owner,
          geometry: { kind: 'rect', x: cell.x, y: cell.y, width: cell.width, height: cell.height, ...(radius > 0 ? { rx: radius, ry: radius } : {}) },
          paint: { fill, stroke, strokeWidth },
          channels,
        }),
      )
    if (headerFill && cell.width > 0 && cell.height > 0) {
      // Keep the header surface inside the border; its paint never changes the
      // quantitative rectangle or the partition allocated to its descendants.
      const inset = Math.min((Number.parseFloat(strokeWidth) || 0) / 2, cell.width / 2, cell.headerHeight! / 2),
        x = cell.x + inset,
        y = cell.y + inset,
        width = cell.width - inset * 2,
        height = cell.headerHeight! - inset,
        r = Math.max(0, radius - inset)
      if (width > 0 && height > 0)
        children.push(
          marks.shape({
            id: `header:${cell.node.id}`,
            role: 'chrome',
            owner,
            geometry: r > 0 ? { kind: 'path', d: `M${x + r} ${y}H${x + width - r}Q${x + width} ${y} ${x + width} ${y + r}V${y + height}H${x}V${y + r}Q${x} ${y} ${x + r} ${y}Z` } : { kind: 'rect', x, y, width, height },
            paint: { fill: headerFill, stroke: 'none' },
          }),
        )
    }
    if (cell.label) children.push(marks.text({ id: `label:${cell.node.id}`, role: 'label', owner, text: cell.label.text, block: cell.label, x: cell.x + cell.width / 2, y: cell.labelY!, fontSize: cell.label.fontSize, fontWeight: cell.label.fontWeight, anchor: 'middle', paint: labelPaint }))
    if (cell.valueLabel) children.push(marks.text({ id: `value:${cell.node.id}`, role: 'label', owner, text: cell.valueLabel.text, block: cell.valueLabel, x: cell.x + cell.width / 2, y: cell.valueY!, fontSize: cell.valueLabel.fontSize, fontWeight: cell.valueLabel.fontWeight, anchor: 'middle', paint: labelPaint }))
    contents.set(cell.node.id, children)
    const drawn = concreteHex(fill)
    if (drawn !== undefined) drawnFills.add(drawn)
  }
  for (const cell of chart.cells) drawCell(cell, undefined)
  if (deferred.length) {
    const neutral = neutralFill(drawnFills)
    for (const cell of deferred) drawCell(cell, neutral)
  }
  // Actual Scene containment follows the authored hierarchy. Quantitative
  // rectangles and their measured text remain owned by that section or leaf.
  const groups = new Map<string, T>()
  for (const cell of [...chart.cells].reverse()) {
    const children = contents.get(cell.node.id)!
    for (const child of childrenByParent.get(cell.node.id) ?? []) {
      const group = groups.get(child.id)
      if (group != null) children.push(group)
    }
    // A label too small to paint still names its quantitative cell. Keep the
    // exact value independent of the author's cosmetic number formatting.
    // The SVG title element supplies both the accessible name and tooltip.
    const section = cell.node.value === undefined,
      accessible = !cell.label ? escapeAttr(`${cell.node.label}: ${cell.total}`) : undefined
    groups.set(
      cell.node.id,
      marks.group({
        id: cell.node.id,
        role: section ? 'group' : 'node',
        open: `<g${cell.node.parentId ? ` data-parent="${escapeAttr(cell.node.parentId)}"` : ''}${accessible === undefined ? '' : ` role="${section ? 'group' : 'graphics-symbol'}" aria-roledescription="treemap ${section ? 'section' : 'cell'}"`}>${accessible === undefined ? '' : `<title>${accessible}</title>`}`,
        close: '</g>',
        children: children.map(node => ({ node, indent: 2 })),
      }),
    )
  }
  for (const cell of chart.cells) if (!cell.node.parentId) parts.push(groups.get(cell.node.id)!)
  return drawingDocument(marks, 'treemap', chart, colors, resolved.renderOptions.transparent ?? false, parts)
}

export const lowerTreemapScene = sceneLowering<PositionedTreemap>(lowerTreemapDrawing)
