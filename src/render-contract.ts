import type { StagedGraphicalRenderer } from './render-options-snapshot.ts'
import {
  admitRenderOptionsCopy,
  renderOptionPath,
  capturedOptionStyle,
  installRequestFamilyReader,
  RenderConfigError,
  REQUEST_DATA_MAX_CHARS,
  throwRenderOptionsRefusal,
} from './render-options-snapshot.ts'
export { RenderConfigError } from './render-options-snapshot.ts'
import { WeightedLru } from './experimental/weighted-lru.ts'
import { DEFAULTS } from './layout/defaults.ts'
import { parserObservationActive } from './shared/parser-observation.ts'
import { isOwnedFamily, requestNormalizationReadsDiagram } from './experimental/owned-family.ts'
import { familyRoutingRevision } from './shared/family-router.ts'
// ============================================================================
// Canonical render-request waist.
//
// Public adapters may have output-specific controls, but every renderer first
// enters through this module. Source/config/style/color/font/security are
// normalized exactly once and the immutable result is what layout, Scene
// lowering, graphical backends, rasterization, and terminal projection share.
// ============================================================================

import { validateJsonSchema, type SchemaProblem, type JsonSchema } from './shared/schema-validation.ts'
import type { ConfigDiagnostic, RenderOptions, ResolvedFamilyRenderContext } from './types.ts'
import type { ArchitectureVisualConfig } from './architecture/config.ts'
import type { DiagramColors } from './theme.ts'
import type { NormalizedMermaidSource } from './mermaid-source.ts'
import { normalizeMermaidRenderSource } from './mermaid-source.ts'
import { admitParsedModelHandoff, type ParsedRenderModelHandoff } from './agent/owned-render-model.ts'
import { observeCache } from './performance-observations.ts'
import { CHANNEL_THEME_KEYS, readThemeValue, resolveDiagramColors } from './color-resolver.ts'
import { checkArchitectureRenderOptionColors, checkFamilyConfigColors, checkThemeVariableColors } from './theme-color-admission.ts'
import {
  inferBackend,
  isStyledSpec,
  resolveNamedStyleReferences,
  type ResolvedStyleReference,
  resolveStyleStack,
  resolveStyleStackWithFace,
  styleRegistryRevision,
  type InternalStyleFace,
  type StyleSpec,
} from './scene/style-registry.ts'
import { styleSpecJsonSchema } from './scene/style-spec.ts'
import { cssColorSpellings, isRecognizableCssColor, safeCssColor, safeCssPaint } from './shared/css-color.ts'
import { xmlUncarriableCodePoint } from './shared/text-controls.ts'
import { safeCssFontFamily } from './shared/css-font.ts'
import { SCENE_MAX_EXTENT } from './shared/scene-extent.ts'
import {
  admittedJsonConfigTotals,
  captureJsonConfig,
  JSON_CONFIG_ADMISSION_LIMITS,
  formatJsonConfigPath,
  JsonConfigAdmissionError,
  thrownReason,
  limitJsonConfigDiagnostics,
  type JsonConfigAdmissionOptions,
  type JsonConfigAdmitted,
} from './shared/json-config-admission.ts'
import type { MermaidRuntimeConfig } from './mermaid-source.ts'
import { negotiateRenderCapabilityTuple, type CapabilityDecision } from './capability-negotiation.ts'
import type {
  CapabilityId,
  CapabilityOffer,
  CapabilityRequirement,
  CapabilityResolution,
} from './capability-negotiation.ts'
import type {
  FamilyAppearanceNormalization,
  FamilyDescriptor,
  FamilyRequestNormalizationResult,
} from './agent/families.ts'
import type { DiagramKind, FamilyId } from './agent/types.ts'
import { classifyMermaidFamilyDescriptorFromFirstLine, familyDetectionDiagnostic, MermaidFamilyDetectionError } from './family-detection.ts'
import { getBackendDescriptor } from './scene/backend.ts'
import type { BackendDescriptor, HostBackendPolicy } from './scene/backend.ts'
import {
  ESSENTIAL_SCENE_PRIMITIVE_CAPABILITIES,
  type EssentialScenePrimitiveCapability,
} from './scene/capabilities.ts'
import { RENDER_OUTPUTS, type RenderOutput } from './render-outputs.ts'
import { explicitFamilyConfigDiagnostics } from './shared/family-config-diagnostics.ts'
import { deepFreeze, isPlainRecord } from './shared/plain-data.ts'
import { graphLayoutDecisionsOf, type GraphLayoutDecision } from './layout/backend.ts'
import { bundledInterMetrics } from './builtin-font-metrics.ts'
import { layoutOptimization, type LayoutOptimizationEvidence } from './layout/optimization-context.ts'
import { assertDiagramWorkLimit, DiagramWorkLimitError } from './shared/diagram-limits.ts'
import {
  createTextMeasurementExecution,
  type TextMeasurementExecution,
  type TextMeasurementProfile,
  type TextMeasurementProfileIdentity,
} from './text-measurement-profile.ts'
export { RENDER_OUTPUTS } from './render-outputs.ts'
export type { RenderOutput } from './render-outputs.ts'

import { RENDER_CONTRACT_VERSION } from './render-output-metadata.ts'
export * from './render-output-metadata.ts'

export const NON_SERIALIZABLE_RENDER_OPTION_FIELDS = ['onConfigDiagnostic'] as const satisfies readonly (keyof RenderOptions)[]
type NonSerializableRenderOptionField = typeof NON_SERIALIZABLE_RENDER_OPTION_FIELDS[number]
/** How a caller asks for evidence, not what is drawn: admitted and carried
 * with the request, but outside its receipts and digests (plan decision 52). */
export const RENDER_CONTROL_OPTION_FIELDS = ['certify'] as const satisfies readonly (keyof RenderOptions)[]
type SerializableRenderOptionField = Exclude<keyof RenderOptions, NonSerializableRenderOptionField | typeof RENDER_CONTROL_OPTION_FIELDS[number]>

export type TerminalFieldApplicability = 'consumed' | 'projected' | 'not-applicable'
type JsonSchemaNode = Readonly<Record<string, unknown>>

export interface SharedRenderOptionFieldDescriptor {
  readonly typeScript: string
  readonly description: string
  /** Markdown-ready effective default used by the generated API reference. */
  readonly defaultLabel: string
  /** Human-readable fallback when a value fails at the field boundary. */
  readonly validationExpectation: string
  /** Exact schema fragment consumed by both runtime validation and JSON Schema projection. */
  readonly schema: JsonSchemaNode
  /** Canonical terminal projection decision; adapters must not infer this independently. */
  readonly terminal: TerminalFieldApplicability
  readonly terminalNote?: string
  /** Built-in families whose implementations consume this field. External
   * descriptors declare adoption through `applicableRenderOptions`. */
  readonly applicableBuiltinFamilies?: readonly DiagramKind[]
}

const stringSchema = (description: string, defaultValue?: string): JsonSchemaNode => ({
  type: 'string', description, ...(defaultValue === undefined ? {} : { default: defaultValue }),
})
const numberSchema = (
  description: string,
  defaultValue?: number,
  bounds: Readonly<{ minimum?: number; exclusiveMinimum?: number; maximum?: number }> = {},
): JsonSchemaNode => ({
  type: 'number', description, ...(defaultValue === undefined ? {} : { default: defaultValue }), ...bounds,
})
const nonNegativeNumberSchema = (description: string, defaultValue?: number): JsonSchemaNode =>
  numberSchema(description, defaultValue, { minimum: 0 })
/** Padding and spacing: no larger than a Scene can hold (SCENE_MAX_EXTENT). */
const spacingSchema = (description: string, defaultValue?: number): JsonSchemaNode =>
  numberSchema(description, defaultValue, { minimum: 0, maximum: SCENE_MAX_EXTENT })
const SPACING_EXPECTATION = `be a non-negative finite number no greater than ${SCENE_MAX_EXTENT}`
const positiveNumberSchema = (description: string, defaultValue?: number): JsonSchemaNode =>
  numberSchema(description, defaultValue, { exclusiveMinimum: 0 })
const fontWeightSchema = (description: string): JsonSchemaNode =>
  numberSchema(description, undefined, { minimum: 1, maximum: 1_000 })
const booleanSchema = (description: string, defaultValue?: boolean): JsonSchemaNode => ({
  type: 'boolean', description, ...(defaultValue === undefined ? {} : { default: defaultValue }),
})
const paintSchema = (description: string, defaultValue?: string): JsonSchemaNode => ({
  ...stringSchema(description, defaultValue), 'x-agentic-mermaid-runtime-validator': 'safeCssPaint',
})
const fontFamilySchema = (description: string, defaultValue?: string): JsonSchemaNode => ({
  ...stringSchema(description, defaultValue), 'x-agentic-mermaid-runtime-validator': 'safeCssFontFamily',
})
const closedObjectSchema = (
  properties: Readonly<Record<string, JsonSchemaNode>>,
  description: string,
  required: readonly string[] = [],
): JsonSchemaNode => ({
  type: 'object',
  description,
  additionalProperties: false,
  properties,
  ...(required.length === 0 ? {} : { required }),
})

const TEXT_TRANSFORM_SCHEMA = {
  type: 'string', enum: ['uppercase', 'lowercase', 'capitalize'],
} as const satisfies JsonSchemaNode

const ARCHITECTURE_VISUAL_SCHEMA_PROPERTIES = {
  groupHeaderHeight: positiveNumberSchema('Requested minimum Architecture group-header height; expands to fit measured title text.'),
  groupFontSize: positiveNumberSchema('Architecture group-label font size.'),
  groupFontWeight: fontWeightSchema('Architecture group-label font weight.'),
  groupLetterSpacing: numberSchema('Architecture group-label letter spacing.'),
  groupFont: fontFamilySchema('Architecture group-label font family.'),
  groupTextTransform: { ...TEXT_TRANSFORM_SCHEMA, description: 'Architecture group-label text transform.' },
  groupPaddingX: nonNegativeNumberSchema('Horizontal padding inside architecture groups.'),
  groupPaddingY: nonNegativeNumberSchema('Vertical padding inside architecture groups.'),
  groupLabelPaddingX: nonNegativeNumberSchema('Horizontal padding around architecture group labels.'),
  groupCornerRadius: nonNegativeNumberSchema('Architecture group corner radius.'),
  groupLineWidth: nonNegativeNumberSchema('Architecture group border width.'),
  groupText: paintSchema('Architecture group-label color.'),
  serviceFontSize: positiveNumberSchema('Architecture service-label font size.'),
  serviceFontWeight: fontWeightSchema('Architecture service-label font weight.'),
  serviceLetterSpacing: numberSchema('Architecture service-label letter spacing.'),
  serviceTextTransform: { ...TEXT_TRANSFORM_SCHEMA, description: 'Architecture service-label text transform.' },
  servicePaddingX: nonNegativeNumberSchema('Horizontal padding inside architecture services.'),
  servicePaddingY: nonNegativeNumberSchema('Vertical padding inside architecture services.'),
  serviceCornerRadius: nonNegativeNumberSchema('Architecture service corner radius.'),
  serviceLineWidth: nonNegativeNumberSchema('Architecture service border width.'),
  serviceText: paintSchema('Architecture service-label color.'),
  edgeFontSize: positiveNumberSchema('Architecture connector-label font size.'),
  edgeFontWeight: fontWeightSchema('Architecture connector-label font weight.'),
  edgeLetterSpacing: numberSchema('Architecture connector-label letter spacing.'),
  edgeTextTransform: { ...TEXT_TRANSFORM_SCHEMA, description: 'Architecture connector-label text transform.' },
  edgeLineWidth: nonNegativeNumberSchema('Architecture connector width.'),
  edgeBendRadius: nonNegativeNumberSchema('Architecture connector bend radius.'),
  edgeStroke: paintSchema('Architecture connector color.'),
  edgeText: paintSchema('Architecture connector-label color.'),
  iconSize: positiveNumberSchema('Architecture group icon size.'),
  serviceIconSize: positiveNumberSchema('Architecture service icon size.'),
  junctionOuterRadius: positiveNumberSchema('Architecture junction outer radius.'),
  junctionInnerRadius: nonNegativeNumberSchema('Architecture junction inner radius.'),
  groupSurface: paintSchema('Architecture group surface color.'),
  groupHeaderSurface: paintSchema('Architecture group-header surface color.'),
  groupBorder: paintSchema('Architecture group border color.'),
  serviceSurface: paintSchema('Architecture service surface color.'),
  serviceBorder: paintSchema('Architecture service border color.'),
} as const satisfies Readonly<Record<keyof ArchitectureVisualConfig, JsonSchemaNode>>

const ARCHITECTURE_VISUAL_SCHEMA = {
  ...closedObjectSchema(
    ARCHITECTURE_VISUAL_SCHEMA_PROPERTIES,
    'Sparse architecture visual overrides merged over resolved defaults.',
  ),
  'x-agentic-mermaid-runtime-validator': 'architectureVisual',
} as const satisfies JsonSchemaNode

/**
 * The StyleSpec record and the role-style records it references, as local
 * definitions. A style input names the record by `$ref` instead of carrying
 * it: a name-or-record input and a stack of them would otherwise inline the
 * same ~22 KB record twice in every schema that accepts `style`. The record's
 * own `#/$defs/roleStyle-*` references keep their names, so every schema that
 * places these definitions at its root resolves them unchanged.
 */
const STYLE_SCHEMA_DEFINITIONS: Readonly<Record<string, JsonSchemaNode>> = (() => {
  const { $schema: _dialect, $id: _id, title: _title, $defs, ...record } = styleSpecJsonSchema() as Record<string, unknown>
  const definitions = { ...($defs as Record<string, JsonSchemaNode>), styleSpec: record as JsonSchemaNode }
  if (Object.hasOwn($defs as object, 'styleSpec') || Object.hasOwn($defs as object, 'jsonValue')) {
    throw new Error('StyleSpec schema definitions collide with render option definitions')
  }
  return definitions
})()

const STYLE_INPUT_SCHEMA = {
  anyOf: [
    { type: 'string', description: 'Registered Style or Palette name.' },
    { $ref: '#/$defs/styleSpec' },
  ],
  'x-agentic-mermaid-validation-expectation': 'a registered Style name or StyleSpec',
} as const satisfies JsonSchemaNode

const STYLE_OPTION_SCHEMA = {
  anyOf: [
    STYLE_INPUT_SCHEMA,
    { type: 'array', items: STYLE_INPUT_SCHEMA, description: 'Style stack merged from left to right.' },
  ],
  description: 'A registered name, inline StyleSpec, or left-to-right stack of either.',
  'x-agentic-mermaid-runtime-validator': 'styleInput',
} as const satisfies JsonSchemaNode

const JSON_VALUE_SCHEMA = {
  anyOf: [
    { type: 'null' },
    { type: 'string' },
    { type: 'number' },
    { type: 'boolean' },
    { type: 'array', items: { $ref: '#/$defs/jsonValue' } },
    { type: 'object', additionalProperties: { $ref: '#/$defs/jsonValue' } },
  ],
  description: 'A finite, acyclic JSON value without prototype keys.',
  'x-agentic-mermaid-validation-expectation': 'a finite, acyclic JSON value without prototype keys',
} as const satisfies JsonSchemaNode

const GRAPH_LAYOUT_OPTION_FAMILIES = [
  'flowchart', 'state', 'class', 'er', 'architecture', 'c4',
] as const satisfies readonly DiagramKind[]

// Families whose drawn cards match the shared drop-shadow selectors. Chart,
// Mindmap and GitGraph shapes do not, so shadow draws nothing there.
const SHADOW_OPTION_FAMILIES = [
  'flowchart', 'state', 'sequence', 'timeline', 'class', 'er', 'journey', 'sankey', 'c4', 'zenuml', 'swimlane', 'agentflow',
] as const satisfies readonly DiagramKind[]

/**
 * The single checked manifest for fields shared by first-party adapters.
 * Output adapters may add their own fields (PNG scale/fontDirs, terminal
 * width/encoding), but must not re-declare or hand-forward this set.
 */
const GRAPH_LAYOUT_QUALITY_FIELDS = { quality: { type: 'string', enum: ['balanced'] }, viewport: closedObjectSchema({ width: positiveNumberSchema('Target viewport width.'), height: positiveNumberSchema('Target viewport height.') }, 'Flowchart target viewport.', ['width', 'height']) } as const

export const SHARED_RENDER_OPTION_FIELD_DESCRIPTORS = deepFreeze({
  fontMetrics: { typeScript: "'estimate' | 'bundled-inter'", description: 'Optional pinned Inter ASCII advances and pair corrections. Does not load fonts; unsupported runs retain estimates.', defaultLabel: '`estimate`', validationExpectation: 'be estimate or bundled-inter', schema: { type: 'string', enum: ['estimate', 'bundled-inter'] }, terminal: 'not-applicable', terminalNote: 'terminal cells do not use font advances' },
  layoutHints: { typeScript: '{ ranks?: Record<string, number>; adjacent?: string[][]; shortEdges?: string[] }', description: 'Relative ranks, sibling adjacency and short-edge preferences.', defaultLabel: 'unset', validationExpectation: 'contain integer ranks, node groups and edge IDs', schema: { type: 'object', additionalProperties: false, properties: { ranks: { type: 'object', additionalProperties: { type: 'integer', minimum: 0, maximum: 10000 } }, adjacent: { type: 'array', items: { type: 'array', minItems: 2, items: { type: 'string' } } }, shortEdges: { type: 'array', items: { type: 'string' } } } }, terminal: 'not-applicable', terminalNote: 'not used by terminals', applicableBuiltinFamilies: ['flowchart', 'state', 'usecase', 'swimlane', 'agentflow'] },
  graphLayout: { typeScript: "{ quality?: 'balanced'; viewport?: { width: number; height: number } }", description: 'ELK graph placement quality preferences. ELK is the only graph engine, so there is no engine to select.', defaultLabel: 'unset', validationExpectation: 'be an ELK graph layout preference object', schema: closedObjectSchema(GRAPH_LAYOUT_QUALITY_FIELDS, 'ELK graph layout preferences.'), terminal: 'projected', terminalNote: 'configures pixel placement, not terminal-cell placement; a terminal receipt lists a pixel placement only for a family that ran one', applicableBuiltinFamilies: ['flowchart', 'state', 'architecture', 'class', 'er', 'requirement'] },
  mergeEdges: { typeScript: 'boolean', description: 'Allow optional post-layout fan-in/fan-out trunks in Flowchart, State, Usecase and Agentflow. False skips bundling; natural solver overlaps and shared endpoint geometry may remain.', defaultLabel: '`true`', validationExpectation: 'be a boolean', schema: booleanSchema('Allow optional post-layout fan-in/fan-out trunks; false does not guarantee disjoint routes.', true), terminal: 'not-applicable', terminalNote: 'terminal cells use their own routing', applicableBuiltinFamilies: ['flowchart', 'state', 'usecase', 'agentflow'] },
  layoutSafety: { typeScript: "'report' | 'strict'", description: 'Report bounded layout evidence, still drawing a layout that fails certification only on drawable checks (verify then fails), or require a passed final certificate. Strict mode rejects missing, unverified or failed evidence.', defaultLabel: '`report`', validationExpectation: 'be report or strict', schema: { type: 'string', enum: ['report', 'strict'], default: 'report', description: 'Require a passed final layout certificate.' }, terminal: 'consumed' },
  bg: { typeScript: 'string', description: 'Background color or CSS variable.', defaultLabel: '`#FFFFFF`', validationExpectation: 'be a safe non-fetching CSS paint', schema: paintSchema('Background color or CSS variable.', '#FFFFFF'), terminal: 'consumed' },
  fg: { typeScript: 'string', description: 'Primary foreground and text color.', defaultLabel: '`#27272A`', validationExpectation: 'be a safe non-fetching CSS paint', schema: paintSchema('Primary foreground and text color.', '#27272A'), terminal: 'consumed' },
  line: { typeScript: 'string', description: 'Connector and secondary-line color.', defaultLabel: 'derived', validationExpectation: 'be a safe non-fetching CSS paint', schema: paintSchema('Connector and secondary-line color.'), terminal: 'consumed' },
  accent: { typeScript: 'string', description: 'Arrowhead, highlight, and data accent color.', defaultLabel: 'derived', validationExpectation: 'be a safe non-fetching CSS paint', schema: paintSchema('Arrowhead, highlight, and data accent color.'), terminal: 'consumed' },
  muted: { typeScript: 'string', description: 'Secondary text and label color.', defaultLabel: 'derived', validationExpectation: 'be a safe non-fetching CSS paint', schema: paintSchema('Secondary text and label color.'), terminal: 'projected', terminalNote: 'terminal themes have no dedicated muted-text role' },
  surface: { typeScript: 'string', description: 'Node and group surface color.', defaultLabel: 'derived', validationExpectation: 'be a safe non-fetching CSS paint', schema: paintSchema('Node and group surface color.'), terminal: 'projected', terminalNote: 'terminal cells do not paint graphical surfaces' },
  border: { typeScript: 'string', description: 'Node and group border color.', defaultLabel: 'derived', validationExpectation: 'be a safe non-fetching CSS paint', schema: paintSchema('Node and group border color.'), terminal: 'consumed' },
  font: { typeScript: 'string', description: 'CSS font family or stack.', defaultLabel: '`Inter`', validationExpectation: 'be a safe non-fetching CSS font family or stack', schema: fontFamilySchema('CSS font family or stack.', 'Inter'), terminal: 'projected', terminalNote: 'the host terminal owns the font face' },
  style: { typeScript: 'StyleInput | StyleInput[]', description: 'Registered Style/Palette name, inline StyleSpec, or left-to-right stack.', defaultLabel: '`crisp`', validationExpectation: 'be a registered Style name or StyleSpec, or an array of them', schema: STYLE_OPTION_SCHEMA, terminal: 'consumed' },
  padding: { typeScript: 'number', description: 'Canvas padding in SVG user units. Layout keeps at least the 8-unit paint margin, so smaller values draw as 8.', defaultLabel: '`40`', validationExpectation: SPACING_EXPECTATION, schema: spacingSchema('Canvas padding in SVG user units. Layout keeps at least the 8-unit paint margin, so smaller values draw as 8.', 40), terminal: 'not-applicable', terminalNote: 'terminal output uses paddingX, paddingY, and boxBorderPadding', applicableBuiltinFamilies: ['flowchart', 'state', 'architecture', 'c4', 'requirement', 'block', 'packet', 'kanban', 'eventmodeling', 'usecase', 'wardley', 'cynefin', 'swimlane', 'agentflow'] },
  nodeSpacing: { typeScript: 'number', description: 'Horizontal spacing between sibling nodes.', defaultLabel: `family default (Flowchart and State: \`${DEFAULTS.nodeSpacing}\`)`, validationExpectation: SPACING_EXPECTATION, schema: spacingSchema('Horizontal spacing between sibling nodes.'), terminal: 'not-applicable', terminalNote: 'terminal layout has a cell-grid spacing contract', applicableBuiltinFamilies: [...GRAPH_LAYOUT_OPTION_FAMILIES, 'eventmodeling', 'swimlane'] },
  layerSpacing: { typeScript: 'number', description: 'Vertical spacing between graph layers.', defaultLabel: `family default (Flowchart and State: \`${DEFAULTS.layerSpacing}\`)`, validationExpectation: SPACING_EXPECTATION, schema: spacingSchema('Vertical spacing between graph layers.'), terminal: 'not-applicable', terminalNote: 'terminal layout has a cell-grid spacing contract', applicableBuiltinFamilies: [...GRAPH_LAYOUT_OPTION_FAMILIES, 'requirement', 'usecase', 'agentflow'] },
  wrappingWidth: { typeScript: 'number', description: 'Flowchart measured-label wrapping budget in pixels.', defaultLabel: 'unset', validationExpectation: 'be a positive finite number', schema: positiveNumberSchema('Flowchart measured-label wrapping budget in pixels.'), terminal: 'not-applicable', terminalNote: 'terminal output uses maxWidth or targetWidth', applicableBuiltinFamilies: ['flowchart'] },
  componentSpacing: { typeScript: 'number', description: 'Spacing between disconnected graph components for compatible extension families; no built-in family currently consumes it.', defaultLabel: 'extension-defined', validationExpectation: 'be a non-negative finite number', schema: nonNegativeNumberSchema('Spacing between disconnected graph components for compatible extension families; no built-in family currently consumes it.'), terminal: 'not-applicable', terminalNote: 'terminal layout has a cell-grid spacing contract', applicableBuiltinFamilies: [] },
  transparent: { typeScript: 'boolean', description: 'Omit the painted SVG canvas background.', defaultLabel: '`false`', validationExpectation: 'be a boolean', schema: booleanSchema('Omit the painted SVG canvas background.', false), terminal: 'projected', terminalNote: 'terminal output has no painted canvas background' },
  interactive: { typeScript: 'boolean', description: 'Enable hover tooltips for supported chart data points.', defaultLabel: '`false`', validationExpectation: 'be a boolean', schema: booleanSchema('Enable hover tooltips for supported chart data points.', false), terminal: 'projected', terminalNote: 'terminal output is a static semantic projection', applicableBuiltinFamilies: ['xychart', 'pie', 'quadrant'] },
  shadow: { typeScript: 'boolean', description: 'Paint explicit drop shadows on node shapes.', defaultLabel: '`false`', validationExpectation: 'be a boolean', schema: booleanSchema('Paint explicit drop shadows on node shapes.', false), terminal: 'projected', terminalNote: 'elevation projects to borders and labels', applicableBuiltinFamilies: SHADOW_OPTION_FAMILIES },
  class: { typeScript: '{ hierarchicalNamespaces?: boolean }', description: 'Class-diagram rendering controls.', defaultLabel: '`hierarchicalNamespaces: true`', validationExpectation: 'be a class options object', schema: closedObjectSchema({ hierarchicalNamespaces: booleanSchema('Nest namespace compounds.', true) }, 'Class-diagram rendering controls.'), terminal: 'not-applicable', terminalNote: 'this option configures graphical class layout', applicableBuiltinFamilies: ['class'] },
  kanban: { typeScript: '{ maxWidth?: number }', description: 'Opt-in Kanban column wrapping with readable column widths.', defaultLabel: '`maxWidth`: unset', validationExpectation: 'be a kanban options object', schema: closedObjectSchema({ maxWidth: positiveNumberSchema('Best-effort width budget for wrapping whole Kanban columns into rows.') }, 'Kanban layout controls.'), terminal: 'not-applicable', terminalNote: 'terminal layout uses its own targetWidth', applicableBuiltinFamilies: ['kanban'] },
  pie: { typeScript: '{ maxWidth?: number }', description: 'Opt-in Pie title and legend fitting without shrinking typography.', defaultLabel: '`maxWidth`: unset', validationExpectation: 'be a pie options object', schema: closedObjectSchema({ maxWidth: positiveNumberSchema('Best-effort graphical width budget; authored legend placement retains precedence.') }, 'Pie layout controls.'), terminal: 'not-applicable', terminalNote: 'terminal layout uses its own targetWidth', applicableBuiltinFamilies: ['pie'] },
  radar: { typeScript: '{ maxWidth?: number }', description: 'Opt-in Radar plot and legend fitting without shrinking typography.', defaultLabel: '`maxWidth`: unset', validationExpectation: 'be a radar options object', schema: closedObjectSchema({ maxWidth: positiveNumberSchema('Best-effort graphical width budget; authored frames retain precedence.') }, 'Radar layout controls.'), terminal: 'not-applicable', terminalNote: 'terminal layout uses its own targetWidth', applicableBuiltinFamilies: ['radar'] },
  architecture: { typeScript: '{ visual?: ArchitectureVisualOverrides }', description: 'Sparse architecture renderer visual metric and paint overrides.', defaultLabel: 'built-in metrics', validationExpectation: 'be an architecture options object', schema: closedObjectSchema({ visual: ARCHITECTURE_VISUAL_SCHEMA }, 'Architecture renderer visual metric and paint overrides.'), terminal: 'not-applicable', terminalNote: 'this option configures graphical architecture rendering', applicableBuiltinFamilies: ['architecture'] },
  timeline: { typeScript: '{ maxWidth?: number }', description: 'Timeline layout controls.', defaultLabel: '`maxWidth`: unset', validationExpectation: 'be a timeline options object', schema: closedObjectSchema({ maxWidth: positiveNumberSchema('Best-effort width budget for horizontal timelines.') }, 'Timeline layout controls.'), terminal: 'not-applicable', terminalNote: 'terminal output uses maxWidth or targetWidth', applicableBuiltinFamilies: ['timeline'] },
  journey: { typeScript: '{ experienceCurve?: boolean }', description: 'User-journey graphical controls.', defaultLabel: '`experienceCurve: true`', validationExpectation: 'be a journey options object', schema: closedObjectSchema({ experienceCurve: booleanSchema('Connect journey score markers with an experience curve.', true) }, 'User-journey graphical controls.'), terminal: 'not-applicable', terminalNote: 'experience curves are graphical-only', applicableBuiltinFamilies: ['journey'] },
  gantt: { typeScript: '{ dependencyArrows?: boolean; criticalPath?: boolean }', description: 'Gantt dependency and critical-path overlays.', defaultLabel: 'both `false`', validationExpectation: 'be a Gantt options object', schema: closedObjectSchema({ dependencyArrows: booleanSchema('Draw scheduled dependency connectors.', false), criticalPath: booleanSchema('Emphasize critical-path tasks and connectors.', false) }, 'Gantt dependency and critical-path overlays.'), terminal: 'not-applicable', terminalNote: 'graphical Gantt connector emphasis is not represented in cells', applicableBuiltinFamilies: ['gantt'] },
  mermaidConfig: { typeScript: 'MermaidRuntimeConfig', description: 'Mermaid-style recursive runtime configuration.', defaultLabel: 'source config', validationExpectation: 'be a plain JSON object', schema: { type: 'object', description: 'Mermaid-style recursive runtime configuration.', additionalProperties: { $ref: '#/$defs/jsonValue' } }, terminal: 'consumed' },
  embedFontImport: { typeScript: 'boolean', description: 'Embed the Google Fonts import in SVG styles; PNG forces this off for offline rasterization.', defaultLabel: '`false`', validationExpectation: 'be a boolean', schema: booleanSchema('Embed the Google Fonts import in SVG styles; PNG forces this off for offline rasterization.', false), terminal: 'not-applicable', terminalNote: 'terminal output embeds no web-font import' },
  compact: { typeScript: 'boolean', description: 'Compact SVG serialization while preserving agent hooks.', defaultLabel: '`false`', validationExpectation: 'be a boolean', schema: booleanSchema('Compact SVG serialization while preserving agent hooks.', false), terminal: 'not-applicable', terminalNote: 'compact controls SVG serialization' },
  idPrefix: { typeScript: 'string', description: 'Non-empty namespace for generated SVG definition IDs and local references.', defaultLabel: 'unset', validationExpectation: 'be non-empty and contain only ASCII letters, digits, underscore, hyphen, dot, and colon', schema: { ...stringSchema('Non-empty namespace for generated SVG definition IDs and local references.'), pattern: '^[A-Za-z0-9_.:-]+$' }, terminal: 'not-applicable', terminalNote: 'terminal output has no SVG definition ids' },
  security: { typeScript: "'default' | 'strict'", description: 'Active SVG content is rejected in every mode; strict additionally rejects every external reference. Raw Mermaid themeCSS is never applied in either mode: the diagram draws without it and the config diagnostics name it.', defaultLabel: '`default`', validationExpectation: 'be default or strict', schema: { type: 'string', enum: ['default', 'strict'], description: 'Active SVG content is rejected in every mode; strict additionally rejects every external reference. Raw Mermaid themeCSS is never applied in either mode: the diagram draws without it and the config diagnostics name it.', default: 'default' }, terminal: 'not-applicable', terminalNote: 'terminal text has its own control-character and HTML-color safety projection' },
  ganttToday: { typeScript: 'string', description: 'Explicit deterministic date for the Gantt today marker.', defaultLabel: 'unset', validationExpectation: 'be a string', schema: stringSchema('Explicit deterministic date for the Gantt today marker.'), terminal: 'consumed', applicableBuiltinFamilies: ['gantt'] },
  seed: { typeScript: 'number', description: 'Deterministic re-roll seed for stochastic Styles.', defaultLabel: '`0`', validationExpectation: 'be a finite number', schema: numberSchema('Deterministic re-roll seed for stochastic Styles.', 0), terminal: 'not-applicable', terminalNote: 'terminal glyph geometry is deterministic and has no stochastic ink' },
} as const satisfies Readonly<Record<SerializableRenderOptionField, SharedRenderOptionFieldDescriptor>>)

export type SharedRenderOptionField = keyof typeof SHARED_RENDER_OPTION_FIELD_DESCRIPTORS

export const SHARED_RENDER_OPTION_FIELDS: readonly SharedRenderOptionField[] = Object.freeze(
  Object.keys(SHARED_RENDER_OPTION_FIELD_DESCRIPTORS) as SharedRenderOptionField[],
)

/** Shared fields whose effect depends on the selected family implementation. */
export type FamilyScopedRenderOptionField = {
  [Field in SharedRenderOptionField]:
    (typeof SHARED_RENDER_OPTION_FIELD_DESCRIPTORS)[Field] extends {
      readonly applicableBuiltinFamilies: readonly DiagramKind[]
    }
      ? Field
      : never
}[SharedRenderOptionField]

/** Canonical family-scoped field manifest. Built-in and extension
 * applicability decisions must project from this exact list. */
export const FAMILY_SCOPED_RENDER_OPTION_FIELDS: readonly FamilyScopedRenderOptionField[] = Object.freeze(
  SHARED_RENDER_OPTION_FIELDS.filter((field): field is FamilyScopedRenderOptionField =>
    'applicableBuiltinFamilies' in SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field]),
)

/** Validate the declarative extension adoption list after the family registry
 * has snapshotted it, but before any executable conformance callback runs. */
export function assertFamilyScopedRenderOptionDeclaration(
  family: Pick<FamilyDescriptor, 'id' | 'applicableRenderOptions'>,
): void {
  const declared = family.applicableRenderOptions
  if (declared === undefined) return
  if (!Array.isArray(declared)) {
    throw new TypeError(`Family "${family.id}" applicableRenderOptions must be an array`)
  }
  const seen = new Set<string>()
  for (const field of declared as readonly unknown[]) {
    if (typeof field !== 'string'
      || !FAMILY_SCOPED_RENDER_OPTION_FIELDS.includes(field as FamilyScopedRenderOptionField)) {
      throw new Error(
        `Family "${family.id}" applicableRenderOptions contains unknown family-scoped field "${String(field)}"`,
      )
    }
    if (seen.has(field)) {
      throw new Error(`Family "${family.id}" applicableRenderOptions repeats "${field}"`)
    }
    seen.add(field)
  }
}

/** Effective family-scoped applicability used by runtime diagnostics and
 * capability reporting. Built-ins derive from the field manifest; extensions
 * opt in explicitly and otherwise consume none of these fields. */
export function applicableFamilyScopedRenderOptions(
  family: Pick<FamilyDescriptor, 'id' | 'applicableRenderOptions'>,
): readonly FamilyScopedRenderOptionField[] {
  if (family.id.startsWith('family:')) {
    return Object.freeze([...(family.applicableRenderOptions ?? [])])
  }
  const builtInFamily = family.id as DiagramKind
  return Object.freeze(FAMILY_SCOPED_RENDER_OPTION_FIELDS.filter(field => {
    const applicable: readonly DiagramKind[] =
      SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field].applicableBuiltinFamilies
    return applicable.includes(builtInFamily)
  }))
}

type AllRenderFieldsAccountedFor = Exclude<keyof RenderOptions, SharedRenderOptionField | typeof NON_SERIALIZABLE_RENDER_OPTION_FIELDS[number] | typeof RENDER_CONTROL_OPTION_FIELDS[number]> extends never
  ? true
  : never

/** Compile-time tripwire: adding a RenderOptions field requires a manifest decision. */
export const ALL_RENDER_FIELDS_ACCOUNTED_FOR: AllRenderFieldsAccountedFor = true

/** TypeScript-shaped projection consumed by the Code Mode SDK declaration. */
export function sharedRenderOptionsTypeScriptDeclaration(): string {
  const fields = SHARED_RENDER_OPTION_FIELDS.map(field =>
    `  ${field}?: ${SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field].typeScript}`)
  return `interface SharedRenderOptions {\n${fields.join('\n')}\n}`
}

function schemaTypeScript(schema: JsonSchemaNode): string {
  if (Array.isArray(schema.enum)) return schema.enum.map(value => JSON.stringify(value)).join(' | ')
  if (schema.type === 'string') return 'string'
  if (schema.type === 'number' || schema.type === 'integer') return 'number'
  if (schema.type === 'boolean') return 'boolean'
  return 'unknown'
}

/** Code Mode declaration projected from the nested sparse-override authority. */
export function architectureVisualOverridesTypeScriptDeclaration(): string {
  const fields = Object.entries(ARCHITECTURE_VISUAL_SCHEMA_PROPERTIES).map(([field, schema]) =>
    `  ${field}?: ${schemaTypeScript(schema)}`)
  return `interface ArchitectureVisualOverrides {\n${fields.join('\n')}\n}`
}

function cloneSchema(schema: JsonSchemaNode): Record<string, unknown> {
  const cloneValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(cloneValue)
    if (isPlainRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneValue(child)]))
    return value
  }
  return cloneValue(schema) as Record<string, unknown>
}

/** Domain rules shared by render fields and tool-schema projections. */
export function renderSchemaProblems(value: unknown, schema: JsonSchema, path: readonly (string | number)[]): SchemaProblem[] {
  const runtimeValidator = schema['x-agentic-mermaid-runtime-validator']
  // Name a character XML cannot carry: it is often invisible, so the value looks right to its author.
  const uncarriable = typeof value === 'string' ? xmlUncarriableCodePoint(value) : undefined
  const because = uncarriable ? `: it contains ${uncarriable}, which SVG (XML) cannot carry` : ''
  if (runtimeValidator === 'safeCssColor' && safeCssColor(value) === undefined) {
    return [{ path, message: `must be a safe, non-fetching CSS color${because}`, generic: false }]
  }
  if (runtimeValidator === 'safeCssPaint' && safeCssPaint(value) === undefined) {
    return [{ path, message: `must be a safe, non-fetching CSS paint${because}`, generic: false }]
  }
  if ((runtimeValidator === 'safeCssColor' || runtimeValidator === 'safeCssPaint') && !isRecognizableCssColor(value as string)) {
    return [{ path, message: `must be a CSS color, not ${JSON.stringify(value)} (use ${cssColorSpellings(runtimeValidator === 'safeCssPaint')})`, generic: false }]
  }
  if (runtimeValidator === 'safeCssFontFamily' && safeCssFontFamily(value) === undefined) {
    return [{ path, message: `must be a safe, non-fetching CSS font family or stack${because}`, generic: false }]
  }
  if (runtimeValidator === 'styleInput') {
    const refusal = styleInputProblem(value, path)
    if (refusal) return [refusal]
  }
  if (runtimeValidator === 'architectureVisual' && isPlainRecord(value)) {
    const outer = value.junctionOuterRadius
    const inner = value.junctionInnerRadius
    // A sparse input can be checked here only when both sides are explicit.
    // resolveArchitectureVisualConfig repeats the invariant after merging the
    // actual request-derived defaults.
    if (typeof outer === 'number' && typeof inner === 'number' && inner > outer) {
      return [{
        path: [...path, 'junctionInnerRadius'],
        message: 'must not exceed junctionOuterRadius',
        generic: false,
      }]
    }
  }
  return []
}

let validationRootSchema: JsonSchemaNode | undefined

/** Option names callers guess for settings that live elsewhere. */
const MISPLACED_RENDER_OPTION_HINTS: Readonly<Record<string, string>> = Object.freeze({
  theme: 'set a Mermaid theme with mermaidConfig.theme, or a registered Style or Palette with style',
  themeVariables: 'set Mermaid theme variables with mermaidConfig.themeVariables',
})

/** Nested render option fields removed in a breaking release, with what to do instead. */
const REMOVED_GRAPH_LAYOUT_FIELD_HINT = 'backend and fallback were removed in 0.6.0; ELK is the only graph engine'
const REMOVED_RENDER_OPTION_FIELD_HINTS: Readonly<Record<string, string>> = Object.freeze({
  'graphLayout.backend': REMOVED_GRAPH_LAYOUT_FIELD_HINT,
  'graphLayout.fallback': REMOVED_GRAPH_LAYOUT_FIELD_HINT,
})

function removedRenderOptionFieldHint(path: readonly (string | number)[]): string | undefined {
  const key = path.join('.')
  return Object.hasOwn(REMOVED_RENDER_OPTION_FIELD_HINTS, key) ? REMOVED_RENDER_OPTION_FIELD_HINTS[key] : undefined
}

/** Where an unknown render option's setting lives, when it is a known guess. */
export function misplacedRenderOptionHint(field: string): string | undefined {
  return Object.hasOwn(MISPLACED_RENDER_OPTION_HINTS, field) ? MISPLACED_RENDER_OPTION_HINTS[field] : undefined
}

/** Validate the shared advanced JSON object used by CLI/MCP/editor adapters:
 * the render's own admission of it, then the option schema over its copy. */
export function validateSerializableRenderOptions(value: unknown): string[] {
  const admitted = admitRenderOptionsData(value)
  if (admitted.problems.length > 0) return admitted.problems
  return admittedRenderOptionsProblems(admitted.data)
}

/** What the style registry says of a style option, as a schema problem. */
function styleInputProblem(value: unknown, path: readonly (string | number)[]): { path: readonly (string | number)[]; message: string; generic: false } | undefined {
  try {
    resolveStyleStack(value as RenderOptions['style'])
    return undefined
  } catch (error) {
    return { path, message: `is invalid: ${error instanceof Error ? error.message : String(error)}`, generic: false }
  }
}

/** The option schema's problems with options admission already read. */
function admittedRenderOptionsProblems(value: AdmittedRenderOptionsData): string[] {
  const problems: string[] = []
  // The schema is a projection of frozen module constants: build it once.
  const rootSchema = validationRootSchema ??= deepFreeze(sharedRenderOptionsJsonSchema())
  for (const [field, fieldValue] of Object.entries(value)) {
    if (!Object.hasOwn(SHARED_RENDER_OPTION_FIELD_DESCRIPTORS, field)) {
      const hint = misplacedRenderOptionHint(field)
      problems.push(`unknown render option "${field}"${hint ? `; ${hint}` : ''}`)
      continue
    }
    if (fieldValue === null) {
      problems.push(`render option "${field}" must be omitted instead of null`)
      continue
    }
    // The style registry is the one authority on a style: the render asks it
    // before the option schema, so a style it refuses is refused here in its
    // words, not the schema's.
    if (field === 'style') {
      const refusal = styleInputProblem(fieldValue, [field])
      if (refusal) {
        problems.push(`${renderOptionPath(refusal.path)} ${refusal.message}`)
        continue
      }
    }
    const descriptor = SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field as SharedRenderOptionField]
    const schemaProblems = validateJsonSchema(fieldValue, descriptor.schema, rootSchema, [field], { diagnostics: 'field', validateRuntime: renderSchemaProblems })
    if (schemaProblems.length > 0 && schemaProblems.every(problem => problem.generic && problem.path.length === 1)) {
      problems.push(`render option "${field}" must ${descriptor.validationExpectation}`)
    } else {
      problems.push(...schemaProblems.map(problem => {
        const hint = removedRenderOptionFieldHint(problem.path)
        return `${renderOptionPath(problem.path)} ${problem.message}${hint ? `; ${hint}` : ''}`
      }))
    }
  }
  return limitJsonConfigDiagnostics(problems, 'render options')
}

/** JSON Schema projection generated from the same field manifest. */
export function sharedRenderOptionsJsonSchema(): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const field of SHARED_RENDER_OPTION_FIELDS) {
    const descriptor = SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field]
    const terminalNote = 'terminalNote' in descriptor ? descriptor.terminalNote : undefined
    const applicableBuiltinFamilies = 'applicableBuiltinFamilies' in descriptor
      ? descriptor.applicableBuiltinFamilies
      : undefined
    properties[field] = {
      ...cloneSchema(descriptor.schema),
      'x-agentic-mermaid-terminal': descriptor.terminal,
      ...(terminalNote === undefined ? {} : { 'x-agentic-mermaid-terminal-note': terminalNote }),
      ...(applicableBuiltinFamilies === undefined
        ? {}
        : { 'x-agentic-mermaid-applicable-builtin-families': [...applicableBuiltinFamilies] }),
    }
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://agentic-mermaid.dev/schemas/render-options.schema.json',
    type: 'object',
    additionalProperties: false,
    properties,
    $defs: renderOptionsSchemaDefinitions(),
  }
}

/** The local definitions `sharedRenderOptionsJsonSchema()` references by
 * `#/$defs/<name>`. A schema that embeds the render options object without
 * its root (an MCP tool's `options` argument) places these at its own root. */
export function renderOptionsSchemaDefinitions(): Record<string, unknown> {
  return {
    jsonValue: cloneSchema(JSON_VALUE_SCHEMA),
    ...Object.fromEntries(Object.entries(STYLE_SCHEMA_DEFINITIONS).map(([name, definition]) => [name, cloneSchema(definition)])),
  }
}

/** Public StyleInput projection reused by advanced and convenience adapters.
 * Self-contained: it carries the StyleSpec definitions its references name. */
export function styleInputJsonSchema(description?: string): Record<string, unknown> {
  return {
    ...cloneSchema(STYLE_OPTION_SCHEMA),
    ...(description === undefined ? {} : { description }),
    $defs: Object.fromEntries(Object.entries(STYLE_SCHEMA_DEFINITIONS).map(([name, definition]) => [name, cloneSchema(definition)])),
  }
}

export interface ResolvedAppearance {
  readonly version: typeof RENDER_CONTRACT_VERSION
  readonly colors: Readonly<DiagramColors>
  readonly font: string
  /** Resolved left-to-right Style stack, never an unresolved public input. */
  readonly style?: Readonly<StyleSpec>
  readonly face?: Readonly<InternalStyleFace>
  readonly styled: boolean
  readonly inferredBackend: string
  /** Canonical identities for named stack entries. */
  readonly styleReferences: readonly ResolvedStyleReference[]
  /** Raw Mermaid theme keys rejected during the sole boundary resolution. */
  readonly unsafeThemeColorKeys?: readonly string[]
  /** Family-owned, serializable visual/config projection resolved at the same
   * boundary as the shared palette. It is data, never an executable registry. */
  readonly family?: Readonly<Record<string, unknown>>
  readonly digest: string
}

export type { ResolvedStyleReference } from './scene/style-registry.ts'

export interface ResolvedRenderRequest {
  readonly version: typeof RENDER_CONTRACT_VERSION
  readonly output: RenderOutput
  readonly source: Readonly<NormalizedMermaidSource>
  /** Canonical normalized options consumed by family code. */
  readonly renderOptions: Readonly<RenderOptions>
  readonly appearance: ResolvedAppearance
  /** Family-owned normalized geometry/config data, kept separate from appearance. */
  readonly familyConfig?: Readonly<Record<string, unknown>>
  /** Version/range decisions made at the request boundary. */
  readonly capabilityDecision: CapabilityDecision
  /** Authored public fields, retained so output projections diagnose only user intent. */
  readonly explicitOptionFields: readonly SharedRenderOptionField[]
  /** Stable diagnostics produced while resolving the shared request boundary. */
  readonly resolutionDiagnostics?: readonly RenderArtifactDiagnostic[]
  /** Output-agnostic digest used for transport-parity comparisons. */
  readonly sharedRequestDigest: string
  /** Full digest including output adapter and normalized output-only controls. */
  readonly requestDigest: string
}

export interface RenderRequestReceipt {
  /** Actual graph geometry decisions, retained outside caller-owned metadata. */
  layoutDecisions?: readonly GraphLayoutDecision[]
  /** Present only when the drawn layout is uncertified: no layout candidate
   * certified, or the final family check failed drawably. The same value an
   * asked certificate carries as `geometry`, recorded on every graphical and
   * layout render, asked or not, so it survives serialization (owner decision 63). */
  uncertifiedLayout?: import('./layout/uncertified-layout.ts').UncertifiedLayoutReceipt
  /** Bounded evidence from the actual pixel or terminal-cell projection. */
  layoutCertification?: import('./scene/paint-certification.ts').PaintLayoutCertification | import('./ascii/terminal-certification.ts').TerminalLayoutCertification
  version: typeof RENDER_CONTRACT_VERSION
  output: RenderOutput
  sharedRequestDigest: string
  requestDigest: string
  appearanceDigest: string
  capabilityDecision: CapabilityDecision
  /** Request-resolution and output-policy decisions. */
  diagnostics?: readonly RenderArtifactDiagnostic[]
  /** Digest of the secured graphical projection emitted by this execution. */
  graphicalProjectionDigest?: string
  /** Family/backend selected at execution, including trusted host policy. */
  executionDecision?: RenderExecutionDecision
  /** Pixel metrics used by graphical outputs; contains no executable host inputs. */
  textMeasurement?: TextMeasurementProfileIdentity
  /** Actual bounded optional layout work, separate from mandatory fallbacks. */
  layoutOptimization?: LayoutOptimizationEvidence
}

export interface RenderExecutionDecision {
  readonly family: { readonly id: string; readonly version: string }
  readonly backend:
    | { readonly mode: 'scene'; readonly requestedId: string; readonly selectedId: string; readonly version: string; readonly hostPolicy: boolean }
    | { readonly mode: 'family-svg' }
  readonly digest: string
  readonly textMeasurement?: TextMeasurementProfileIdentity
}

/** Trusted, non-serializable inputs used while freezing an execution plan. */
export interface RenderExecutionResolutionOptions {
  readonly backendPolicy?: HostBackendPolicy
  readonly textMeasurement?: TextMeasurementProfile
  /** Internal identity assertion carried by ParsedDiagram adapters. */
  readonly expectedFamilyId?: FamilyId
  /** Internal source-bound custody from our parser; public objects cannot forge it. */
  readonly parsedModelHandoff?: ParsedRenderModelHandoff
  /** Internal browser-lazy seam: one already-classified, already-loaded family. */
  readonly familyDescriptor?: FamilyDescriptor
}

/** A ParsedDiagram serializer must reproduce source for that same family. */
export class ParsedDiagramFamilyMismatchError extends Error {
  readonly expectedFamilyId: FamilyId
  readonly detectedFamilyId: FamilyId
  readonly name = 'ParsedDiagramFamilyMismatchError'
  readonly code = 'PARSED_DIAGRAM_FAMILY_MISMATCH'

  constructor(
    expectedFamilyId: FamilyId,
    detectedFamilyId: FamilyId,
  ) {
    super(`Parsed Mermaid family "${expectedFamilyId}" serialized as family "${detectedFamilyId}"`)
    this.expectedFamilyId = expectedFamilyId
    this.detectedFamilyId = detectedFamilyId
  }
}

/**
 * Exact references selected at request resolution. This plan is deliberately
 * kept in a WeakMap instead of the public request value: descriptors contain
 * executable hooks and host policy must never become serializable payload.
 */
export interface InternalRenderExecutionPlan {
  readonly output: RenderOutput
  readonly mode: 'scene' | 'family-svg' | 'terminal' | 'layout'
  readonly family: FamilyDescriptor
  readonly backend?: BackendDescriptor
  readonly requestedBackendId?: string
  /** The backend that draws this request's paint: a Scene plan's backend,
   * and for a layout the one the SVG call of the same request draws with,
   * by the same decision (owner decision 108(4)). Undefined for terminal and
   * family-SVG output. */
  readonly paintBackend?: BackendDescriptor
  /** Immutable diagnostics computed from the exact admitted pre-normalization
   * config while this family execution plan is captured. */
  readonly configDiagnostics?: readonly ConfigDiagnostic[]
  /** Captured separately from the serializable request. The callback is a
   * trusted in-process observer, never receipt or family-normalizer data. */
  readonly onConfigDiagnostic?: NonNullable<RenderOptions['onConfigDiagnostic']>
  /** The caller's `certify: true`: this render computes its paint
   * certificate (plan decision 52). Not request data, so not digested. */
  readonly certify?: true
  readonly capabilityDecision: CapabilityDecision
  readonly executionDecision?: RenderExecutionDecision
  readonly textMeasurement?: TextMeasurementExecution
  /** Internal async selection; undefined keeps the synchronous scope API. */
  readonly stagedGraphicalRenderer: StagedGraphicalRenderer | undefined
}

/** Structured preflight failure for hosts that need more than an error string. */
export class RenderCapabilityError extends Error {
  readonly name = 'RenderCapabilityError'
  readonly code = 'UNSATISFIED_RENDER_CAPABILITIES'
  readonly output: RenderOutput
  readonly family: { readonly id: string; readonly version: string }
  readonly decision: CapabilityDecision

  constructor(
    message: string,
    output: RenderOutput,
    family: FamilyDescriptor,
    decision: CapabilityDecision,
  ) {
    super(message)
    this.output = output
    this.family = Object.freeze({ id: family.identity.id, version: family.identity.version })
    this.decision = decision
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      output: this.output,
      family: this.family,
      decision: this.decision,
    }
  }
}

const EXECUTION_PLAN_BY_REQUEST = new WeakMap<ResolvedRenderRequest, InternalRenderExecutionPlan>()

/** Internal consumer seam for layout/render adapters. Not re-exported by a
 * public package barrel. */
export function resolvedRenderExecutionPlanOf(
  request: ResolvedRenderRequest,
): InternalRenderExecutionPlan {
  const plan = EXECUTION_PLAN_BY_REQUEST.get(request)
  if (!plan) throw new Error('Resolved render request has no internal execution plan')
  return plan
}
// The staged-writer dispatch asks a writer only for its installed families.
installRequestFamilyReader(request => resolvedRenderExecutionPlanOf(request).family.id)

export interface RenderArtifactDiagnostic {
  readonly code: string
  readonly message?: string
  readonly reference?: string
  readonly feature?: string
}

function renderOptionApplicabilityDiagnostics(
  family: FamilyDescriptor,
  explicitOptionFields: readonly SharedRenderOptionField[],
): readonly RenderArtifactDiagnostic[] {
  if (family.id.startsWith('family:')) {
    const applicable = new Set(family.applicableRenderOptions ?? [])
    return Object.freeze(explicitOptionFields.flatMap(field => {
      if (!FAMILY_SCOPED_RENDER_OPTION_FIELDS.includes(field as FamilyScopedRenderOptionField)
        || applicable.has(field as FamilyScopedRenderOptionField)) return []
      return [Object.freeze({
        code: 'RENDER_OPTION_NOT_APPLICABLE',
        feature: `render-option:${field}`,
        message: `Render option "${field}" does not apply to extension family "${family.id}". Its FamilyDescriptor does not list the field in applicableRenderOptions.`,
      } satisfies RenderArtifactDiagnostic)]
    }))
  }
  const builtInFamily = family.id as DiagramKind
  return Object.freeze(explicitOptionFields.flatMap(field => {
    const descriptor = SHARED_RENDER_OPTION_FIELD_DESCRIPTORS[field]
    if (!('applicableBuiltinFamilies' in descriptor)) return []
    const applicableBuiltinFamilies: readonly DiagramKind[] = descriptor.applicableBuiltinFamilies
    if (applicableBuiltinFamilies.includes(builtInFamily)) return []
    const applicability = applicableBuiltinFamilies.length === 0
      ? 'No built-in family currently consumes this option.'
      : `Applicable built-in families: ${applicableBuiltinFamilies.join(', ')}.`
    return [Object.freeze({
      code: 'RENDER_OPTION_NOT_APPLICABLE',
      feature: `render-option:${field}`,
      message: `Render option "${field}" does not apply to built-in Mermaid family "${builtInFamily}". ${applicability}`,
    } satisfies RenderArtifactDiagnostic)]
  }))
}

function receiptDiagnostics(
  request: ResolvedRenderRequest,
  diagnostics: readonly RenderArtifactDiagnostic[],
): readonly RenderArtifactDiagnostic[] {
  const seen = new Set<string>()
  return Object.freeze([
    ...(Object.hasOwn(request, 'resolutionDiagnostics') ? request.resolutionDiagnostics! : []),
    ...diagnostics,

  ].flatMap(diagnostic => {
    const key = canonicalJson(diagnostic)
    if (seen.has(key)) return []
    seen.add(key)
    return [Object.freeze({ ...diagnostic })]
  }))
}

export function receiptOf(
  request: ResolvedRenderRequest,
  diagnostics: readonly RenderArtifactDiagnostic[] = [],
): RenderRequestReceipt {
  const executionPlan = EXECUTION_PLAN_BY_REQUEST.get(request)
  const executionDecision = executionPlan?.executionDecision
  // Frozen records still inherit optional fields. Evidence consumed later
  // must only read fields captured by request admission, never a late getter.
  const textMeasurement = executionPlan && Object.hasOwn(executionPlan, 'textMeasurement')
    ? executionPlan.textMeasurement
    : undefined
  return Object.freeze({
    version: request.version,
    output: request.output,
    sharedRequestDigest: request.sharedRequestDigest,
    requestDigest: request.requestDigest,
    appearanceDigest: request.appearance.digest,
    capabilityDecision: request.capabilityDecision,
    diagnostics: receiptDiagnostics(request, diagnostics),
    ...(executionDecision ? { executionDecision } : {}),
    ...(textMeasurement ? { textMeasurement: textMeasurement.identity } : {}),
    ...(layoutOptimization()?.layoutOptimizationEvidenceOf(request) ? { layoutOptimization: layoutOptimization()?.layoutOptimizationEvidenceOf(request) } : {}),
    ...(graphLayoutDecisionsOf(request).length ? { layoutDecisions: graphLayoutDecisionsOf(request) } : {}),
  })
}

/** One explicit projection consumed by every family layout/render adapter. */
export function resolvedFamilyRenderContextOf(
  request: ResolvedRenderRequest,
): ResolvedFamilyRenderContext {
  const prior = FAMILY_CONTEXT_BY_REQUEST.get(request)
  if (prior) return prior
  const paintBackendId = EXECUTION_PLAN_BY_REQUEST.get(request)?.paintBackend?.identity.id
  const context = Object.freeze({
    renderOptions: request.renderOptions,
    ...(request.appearance.face ? { styleFace: request.appearance.face } : {}),
    ...(paintBackendId ? { paintBackendId } : {}),
    ...(request.familyConfig ? { familyConfig: request.familyConfig } : {}),
    ...(request.appearance.family ? { familyAppearance: request.appearance.family } : {}),
  })
  if (EXECUTION_PLAN_BY_REQUEST.has(request)) FAMILY_CONTEXT_BY_REQUEST.set(request, context)
  return context
}

const FAMILY_CONTEXT_BY_REQUEST = new WeakMap<ResolvedRenderRequest, ResolvedFamilyRenderContext>()

function applyStyleDefaults(
  options: RenderOptions,
  spec: StyleSpec,
  themeVars?: Record<string, unknown>,
): RenderOptions {
  const out: RenderOptions = { ...options }
  const themed = (channel: keyof typeof CHANNEL_THEME_KEYS): boolean =>
    CHANNEL_THEME_KEYS[channel].some(key => themeVars?.[key] !== undefined)
  const channels = ['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border'] as const
  for (const channel of channels) {
    if (out[channel] === undefined && !themed(channel) && spec.colors?.[channel] !== undefined) {
      out[channel] = spec.colors[channel]
    }
  }
  if (out.font === undefined && spec.font !== undefined) out.font = spec.font
  return out
}

function serializableOptions(options: RenderOptions): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const field of SHARED_RENDER_OPTION_FIELDS) {
    const value = options[field]
    if (value !== undefined) out[field] = value
  }
  return out
}

const FAMILY_NORMALIZABLE_OPTION_FIELDS = new Set<SharedRenderOptionField>([
  'padding', 'nodeSpacing', 'layerSpacing', 'wrappingWidth', 'class',
])

function serializableOptionCandidate(options: RenderOptions): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(options).filter(([field, value]) =>
      value !== undefined
      && !(NON_SERIALIZABLE_RENDER_OPTION_FIELDS as readonly string[]).includes(field)),
  )
}

function capturedRequestFamily(
  source: NormalizedMermaidSource,
  classification: ReturnType<typeof classifyMermaidFamilyDescriptorFromFirstLine>,
): FamilyDescriptor {
  if (classification.kind === 'registered') return classification.family
  throw new MermaidFamilyDetectionError(familyDetectionDiagnostic(
    classification.kind === 'unknown' ? { ...classification, header: source.lines[0] ?? source.firstLine } : classification,
    source.originalText,
    source.authoredWrapperLength ?? source.wrapperSource?.length ?? 0,
    source.authoredHeader ?? source.lines[0] ?? source.firstLine,
    null,
  ))
}

/** Admit the options a family's normalizer leaves, as a caller's are
 * admitted, into the copy the request keeps; refuse a change to a field the
 * family may not rewrite. */
function assertFamilyGeometryOptions(
  family: FamilyDescriptor,
  before: RenderOptions,
  after: unknown,
): AdmittedRenderOptionsData {
  if (!isPlainRecord(after)) {
    throw new TypeError(`Family "${family.id}" request normalizer returned renderOptions that are not a plain object`)
  }
  // The options are admitted at their own root, as a caller's are: the
  // result record holding them is not part of their depth.
  let executable = false
  // A family composes its options from the admitted ones (the source's
  // configuration among them, a kept copy admitted at its own root).
  const admitted = admitRenderOptionsData(after, {
    take: field => field === 'onConfigDiagnostic' && (executable = true),
    composed: true,
  })
  if (executable) {
    throw new TypeError(`Family "${family.id}" request normalizer may not return executable option "onConfigDiagnostic"`)
  }
  const problems = admitted.problems.length > 0 ? admitted.problems : admittedRenderOptionsProblems(admitted.data)
  if (problems.length > 0) {
    // A built-in normalizer passes the author's config through; a problem
    // the options already had (an unsafe theme font, an out-of-range size)
    // is the author's. One the family's result added is the family's.
    const authored = new Set(validateSerializableRenderOptions(serializableOptionCandidate(before)))
    const added = problems.filter(problem => !authored.has(problem))
    if (added.length > 0) throw new TypeError(`Family "${family.id}" request normalizer returned invalid renderOptions: ${added.join('; ')}`)
    throw new RenderConfigError(`Family "${family.id}" returned invalid normalized RenderOptions: ${problems.join('; ')}`)
  }
  const beforeSerializable = serializableOptions(before)
  const afterSerializable = serializableOptions(admitted.data)
  for (const field of SHARED_RENDER_OPTION_FIELDS) {
    if (FAMILY_NORMALIZABLE_OPTION_FIELDS.has(field)) continue
    if (canonicalJson(beforeSerializable[field]) !== canonicalJson(afterSerializable[field])) {
      throw new TypeError(`Family "${family.id}" request normalizer may not rewrite non-geometry option "${field}"`)
    }
  }
  return admitted.data
}

function normalizedFamilyColors(
  family: FamilyDescriptor,
  value: Readonly<Partial<DiagramColors>>,
  base: DiagramColors,
): DiagramColors {
  const allowed = new Set(['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border', 'shadow', 'font', 'embedFontImport'])
  const unknown = Object.keys(value).find(key => !allowed.has(key))
  if (unknown) throw new TypeError(`Family "${family.id}" returned unknown appearance color field "${unknown}"`)
  const out: DiagramColors = { ...base }
  for (const field of ['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border'] as const) {
    const candidate = value[field]
    if (candidate === undefined) continue
    const safe = safeCssPaint(candidate)
    // The value is the author's theme or config, passed through by the family.
    if (safe === undefined) throw new RenderConfigError(`Family "${family.id}" returned an unsafe ${field} paint`)
    out[field] = safe
  }
  if (value.font !== undefined) {
    const font = safeCssFontFamily(value.font)
    if (font === undefined) throw new RenderConfigError(`Family "${family.id}" returned an unsafe font family`)
    if (font !== base.font) {
      throw new TypeError(`Family "${family.id}" request normalizer may not rewrite appearance field "font"`)
    }
  }
  if (value.shadow !== undefined) {
    if (typeof value.shadow !== 'boolean') throw new TypeError(`Family "${family.id}" returned a non-boolean shadow value`)
    if (value.shadow !== base.shadow) {
      throw new TypeError(`Family "${family.id}" request normalizer may not rewrite appearance field "shadow"`)
    }
  }
  if (value.embedFontImport !== undefined) {
    if (typeof value.embedFontImport !== 'boolean') throw new TypeError(`Family "${family.id}" returned a non-boolean embedFontImport value`)
    if (value.embedFontImport !== base.embedFontImport) {
      throw new TypeError(`Family "${family.id}" request normalizer may not rewrite appearance field "embedFontImport"`)
    }
  }
  return out
}

/** Admit request data under the one JSON/config admission rule, with the
 * request-data character bound: its problems, and its frozen copy, which this
 * module keeps as a snapshot unless `discard` says the copy is only read. */
function captureRequestData(value: unknown, options: Omit<JsonConfigAdmissionOptions, 'keep' | 'maxAggregateTextCharacters'> = {}, discard = false): ReturnType<typeof captureJsonConfig> {
  return captureJsonConfig(value, { ...options, keep: !discard, maxAggregateTextCharacters: REQUEST_DATA_MAX_CHARS })
}

/** Admit request data into its frozen copy, or throw its problems. */
function admitRequestData<T>(value: T, context: string, options?: Omit<JsonConfigAdmissionOptions, 'keep' | 'maxAggregateTextCharacters'>): T {
  const { problems, copy } = captureRequestData(value, options)
  if (problems.length > 0) throw new JsonConfigAdmissionError(context, problems)
  return copy as T
}

/** A part of a normalizer result admission already copied: a plain object,
 * or absent. */
function normalizedFamilyData(
  family: FamilyDescriptor,
  value: Readonly<Record<string, unknown>> | undefined,
  label: 'config' | 'appearance',
): Readonly<Record<string, unknown>> | undefined {
  if (value === undefined) return undefined
  if (!isPlainRecord(value)) {
    throw new TypeError(`Family "${family.id}" returned ${label} data that is not a plain object`)
  }
  return value
}

function applyFamilyRequestNormalization(
  family: FamilyDescriptor,
  source: NormalizedMermaidSource,
  renderOptions: RenderOptions,
  colors: DiagramColors,
  style: StyleSpec | undefined,
  face: Readonly<InternalStyleFace> | undefined,
): {
  renderOptions: RenderOptions
  colors: DiagramColors
  familyConfig?: Readonly<Record<string, unknown>>
  familyAppearance?: Readonly<Record<string, unknown>>
} {
  if (!family.normalizeRequest) return { renderOptions, colors }
  const context = Object.freeze({
    source: immutableSnapshot(source),
    renderOptions: immutableSnapshot(renderOptions),
    colors: immutableSnapshot(colors),
    ...(style ? { style: immutableSnapshot(style) } : {}),
    ...(face ? { styleFace: immutableSnapshot(face) } : {}),
  })
  let raw: ReturnType<NonNullable<FamilyDescriptor['normalizeRequest']>>
  try {
    raw = family.normalizeRequest(context)
  } catch (error) {
    // A registered family's untyped throw is its own defect, not the
    // author's source. A typed refusal (a config colour, a work limit) keeps
    // its owner, and a first-party normalizer that reads the diagram reports
    // the author's mistakes as its parsers do.
    if (isOwnedFamily(family) || (error instanceof Error && Object.getPrototypeOf(error) !== Error.prototype)) throw error
    throw new TypeError(`Family "${family.id}" request normalizer failed: ${thrownReason(error)}`)
  }
  if (raw === undefined) return { renderOptions, colors }
  // Each field of the result is read once; the options are taken out and
  // admitted at their own root below.
  let rawOptions: unknown
  let hasOptions = false
  const { problems, copy: admitted } = captureRequestData(raw, {
    composed: true,
    take: (key, value) => {
      if (key !== 'renderOptions') return false
      rawOptions = value
      hasOptions = true
      return true
    },
  })
  if (problems.length > 0) {
    // The family's code returned it, so the failure is the engine's, not the
    // caller's configuration: a TypeError, as the normalizer's other refusals.
    throw new TypeError(`Family "${family.id}" request normalizer returned invalid data: ${problems.map(problem =>
      `${formatJsonConfigPath(problem.path)} ${problem.message}`).join('; ')}`)
  }
  if (!isPlainRecord(admitted)) {
    throw new TypeError(`Family "${family.id}" request normalizer must return a plain object`)
  }
  const unknownResultKey = Object.keys(admitted).find(key =>
    !['renderOptions', 'familyConfig', 'appearance'].includes(key))
  if (unknownResultKey) {
    throw new TypeError(`Family "${family.id}" request normalizer returned unknown field "${unknownResultKey}"`)
  }
  const result = admitted as FamilyRequestNormalizationResult
  const appearance: FamilyAppearanceNormalization | undefined = result.appearance
  if (appearance !== undefined) {
    const appearanceValue: unknown = appearance
    if (!isPlainRecord(appearanceValue)) {
      throw new TypeError(`Family "${family.id}" request normalizer returned a non-object appearance`)
    }
    const unknownAppearanceKey = Object.keys(appearanceValue).find(key =>
      !['colors', 'family'].includes(key))
    if (unknownAppearanceKey) {
      throw new TypeError(`Family "${family.id}" request normalizer returned unknown appearance field "${unknownAppearanceKey}"`)
    }
  }
  const normalizedOptions = assertFamilyGeometryOptions(family, renderOptions, hasOptions ? rawOptions : renderOptions)
  const normalizedColors = appearance?.colors
    ? normalizedFamilyColors(family, appearance.colors, colors)
    : colors
  const familyConfig = normalizedFamilyData(family, result.familyConfig, 'config')
  const familyAppearance = normalizedFamilyData(family, appearance?.family, 'appearance')
  return {
    renderOptions: normalizedOptions,
    colors: normalizedColors,
    ...(familyConfig ? { familyConfig } : {}),
    ...(familyAppearance ? { familyAppearance } : {}),
  }
}

// A snapshot this module branded is deeply frozen plain data, so its canonical
// text is a function of its identity. Receipts embed the same cached parts
// (capability decisions, option receipts) on every read; their text is kept
// with them. Only parts directly inside the serialized value keep text: the
// value itself is usually per request, and keeping every level below a part
// would hold its text once per level.
const CANONICAL_TEXT = new WeakMap<object, string>()

function canonicalJson(value: unknown, depth = 0): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const snapshot = isImmutableSnapshot(value)
  const kept = snapshot ? CANONICAL_TEXT.get(value) : undefined
  if (kept !== undefined) return kept
  let text: string
  if (Array.isArray(value)) text = `[${value.map(item => canonicalJson(item, depth + 1)).join(',')}]`
  else {
    const record = value as Record<string, unknown>
    let separator = ''
    text = '{'
    for (const key of Object.keys(record).sort()) {
      const child = record[key]
      if (child === undefined) continue
      text += `${separator}${JSON.stringify(key)}:${canonicalJson(child, depth + 1)}`
      separator = ','
    }
    text += '}'
  }
  if (snapshot && depth === 1) CANONICAL_TEXT.set(value, text)
  return text
}

/** Stable, browser-safe FNV-1a-64 receipt (not a security primitive). */
/** What admission charges for a receipt's fields: characters (keys and
 * strings) and values (containers included). The record holding the fields is
 * not counted, so the shares of one receipt add. An admitted copy charges its
 * recorded totals; internal parts are otherwise small. */
interface ReceiptTotals { readonly chars: number; readonly values: number }

function receiptFieldTotals(...records: readonly Readonly<Record<string, unknown>>[]): ReceiptTotals {
  const totals = { chars: 0, values: 0 }
  for (const record of records) chargeReceiptFields(record, totals)
  return totals
}

function chargeReceiptFields(record: Readonly<Record<string, unknown>>, totals: { chars: number; values: number }): void {
  for (const key of Object.keys(record)) chargeReceiptField(key, record[key], totals)
}

/** One field of a receipt record, its key and value, unless the value is
 * undefined and the field absent. An admitted value (a cached decision)
 * charges its recorded totals. */
function chargeReceiptField(key: string, value: unknown, totals: { chars: number; values: number }): void {
  if (value === undefined) return
  totals.chars += key.length
  chargeReceiptValue(value, totals)
}

function chargeReceiptValue(value: unknown, totals: { chars: number; values: number }): void {
  if (value !== null && typeof value === 'object') {
    const admitted = admittedJsonConfigTotals(value)
    if (admitted) {
      totals.chars += admitted.textCharacters
      totals.values += admitted.nodes
      return
    }
    totals.values++
    if (Array.isArray(value)) for (const item of value) chargeReceiptValue(item, totals)
    else chargeReceiptFields(value as Record<string, unknown>, totals)
    return
  }
  totals.values++
  if (typeof value === 'string') totals.chars += value.length
}

/** Whether a receipt whose fields charge these totals stays inside every
 * bound with the record that holds them. When it might not, the caller admits
 * the receipt itself, so the error keeps the walk's exact type and path. */
function receiptTotalsFit(chars: number, values: number): boolean {
  return chars <= REQUEST_DATA_MAX_CHARS && values < JSON_CONFIG_ADMISSION_LIMITS.maxNodes
}

function admitWholeReceipt(receipt: object, sourceCharacters: number): void {
  try {
    admitRenderContractDigestInput(receipt)
  } catch (error) {
    throw receiptAdmissionError(error, sourceCharacters)
  }
}

/** The output options, admitted as the last field of the full receipt whose
 * other fields charged `seed`: the `{ outputOptions }` record stands for the
 * whole receipt. */
function admitOutputOptionsField(outputOptions: unknown, seed: ReceiptTotals, sourceCharacters: number): unknown {
  try {
    return (admitRenderContractDigestInput({ outputOptions }, seed) as { readonly outputOptions?: unknown }).outputOptions
  } catch (error) {
    throw receiptAdmissionError(error, sourceCharacters)
  }
}

/** A capture that overflows the character budget is a source too large for
 * this host. Node, depth and value errors name the data that crossed them. */
function receiptAdmissionError(error: unknown, sourceCharacters: number): unknown {
  return error instanceof JsonConfigAdmissionError && error.problems.some(problem => problem.code === 'JSON_TEXT_CHARACTER_LIMIT')
    ? new DiagramWorkLimitError('sourceCharacters', sourceCharacters, true)
    : error
}

function lazyDigest(receipt: () => object): () => string {
  let digest: string | undefined
  return () => digest ??= canonicalTextDigest(canonicalJson(receipt()))
}

export function renderContractDigest(value: unknown): string {
  return canonicalTextDigest(canonicalJson(admitRenderContractDigestInput(value)))
}

/** Digest of evidence this process built from frozen plain values, such as a
 * receipt section projected from an already validated scene. The request-data
 * admission above guards caller-supplied graphs (accessors, cycles, hostile
 * size); applying its node bound here refused receipts for diagrams that the
 * renderer accepts and draws. Internal only. */
export function producedRenderContractDigest(value: unknown): string {
  return canonicalTextDigest(canonicalJson(value))
}

/** Capture and admit now, but serialize and hash only if evidence is consumed.
 * The closure never reads caller-owned data or mutable registries. Releasing
 * the captured graph after hashing also avoids retaining duplicate snapshots
 * for a long-lived receipt consumer. Internal only: public digest calls remain
 * eager, including all their admission errors. */
export function deferredRenderContractDigest(value: unknown): () => string {
  return deferredAdmittedDigest(admitRenderContractDigestInput(value))
}

/** Serialize and hash an already-admitted snapshot only when consumed. */
function deferredAdmittedDigest(admitted: unknown): () => string {
  let snapshot: unknown = admitted
  let digest: string | undefined
  return () => {
    if (digest === undefined) {
      digest = canonicalTextDigest(canonicalJson(snapshot))
      snapshot = undefined
    }
    return digest
  }
}

/** Admit a digest's input into its frozen copy, under the request-data
 * bound, or throw. Only the copy is serialized: a getter is read once, so it
 * cannot present valid data to admission and a cycle to canonicalJson. `seed`
 * admits `value` as the last field of a larger receipt whose other fields
 * were charged already. */
function admitRenderContractDigestInput(value: unknown, seed?: ReceiptTotals): unknown {
  return admitRequestData(value, 'render contract digest input', seed ? { seed: { nodes: seed.values, textCharacters: seed.chars } } : undefined)
}

/** Internal hash primitive for already-admitted canonical JSON text.
 * Public callers still enter through renderContractDigest's data admission. */
export function canonicalTextDigest(text: string): string {
  // The 64-bit hash as two 32-bit halves; BigInt arithmetic per code unit made
  // hashing each rendered SVG cost more than some of its passes. The prime is
  // 2^40 + 0x1b3, so a multiply is each half times 0x1b3, plus the low half
  // shifted 40 bits and the carry out of the low product into the high half.
  let high = 0xcbf29ce4 | 0
  let low = 0x84222325 | 0
  for (let i = 0; i < text.length; i++) {
    const xored = low ^ text.charCodeAt(i)
    const carry = ((xored >>> 16) * 0x1b3 + (((xored & 0xffff) * 0x1b3) >>> 16)) >>> 16
    low = Math.imul(xored, 0x1b3)
    high = (Math.imul(high, 0x1b3) + carry + (xored << 8)) | 0
  }
  return `fnv1a64:${(high >>> 0).toString(16).padStart(8, '0')}${(low >>> 0).toString(16).padStart(8, '0')}`
}

/**
 * Clone and deeply freeze one request snapshot. Shared references are allowed;
 * cycles are not, because receipts must have a finite canonical form.
 */
const IMMUTABLE_SNAPSHOTS = new WeakSet<object>()

/** A snapshot made here, or a copy request-data admission kept: both are
 * deeply frozen plain data. */
function isImmutableSnapshot(value: object): boolean {
  return IMMUTABLE_SNAPSHOTS.has(value) || admittedJsonConfigTotals(value) !== undefined
}

function freezeSnapshot<T extends object>(value: T, reusable = true): T {
  // Branding is observable if a host replaces WeakSet.prototype.add. Expose
  // only the frozen container, after its captured descendants are frozen too.
  Object.freeze(value)
  if (reusable) IMMUTABLE_SNAPSHOTS.add(value)
  return value
}

function immutableSnapshot<T>(value: T, path = '$', ancestors?: Set<object>, copies?: WeakMap<object, object>): T {
  if (value === null || typeof value !== 'object') return value
  // Object.isFrozen is insufficient: an externally frozen object may retain
  // getters or mutable descendants. Reuse only snapshots created here.
  if (isImmutableSnapshot(value)) return value
  ancestors ??= new Set<object>()
  copies ??= new WeakMap<object, object>()
  if (ancestors.has(value)) throw new TypeError(`render request contains a cycle at ${path}`)
  const existing = copies.get(value)
  if (existing) return existing as T
  const proto = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) {
    throw new TypeError(`render request contains a non-JSON object at ${path}`)
  }
  ancestors.add(value)
  let clone: unknown
  if (Array.isArray(value)) {
    const length = value.length
    const items: unknown[] = new Array(length)
    for (let index = 0; index < length; index++) {
      if (index in value) items[index] = immutableSnapshot(value[index], `${path}[${index}]`, ancestors, copies)
    }
    clone = items
  } else {
    const record: Record<string, unknown> = {}
    // Capture entries before descending, retaining the existing accessor-read
    // order without allocating a second array of key/value pairs per object.
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const captured = immutableSnapshot(child, `${path}.${key}`, ancestors, copies)
      if (key in record) Object.defineProperty(record, key, { value: captured, enumerable: true })
      else record[key] = captured
    }
    clone = record
  }
  ancestors.delete(value)
  copies.set(value, clone as object)
  return freezeSnapshot(clone as object) as T
}

/** Render options as admission leaves them, its `mermaidConfig` included:
 * own plain data within every JSON/config limit, which nothing walks again. */
export type AdmittedRenderOptionsView = Readonly<RenderOptions> & { readonly mermaidConfig?: JsonConfigAdmitted<MermaidRuntimeConfig> }
type AdmittedRenderOptionsData = JsonConfigAdmitted<AdmittedRenderOptionsView>

interface AdmittedRenderOptions {
  readonly serializable: AdmittedRenderOptionsData
  readonly onConfigDiagnostic?: NonNullable<RenderOptions['onConfigDiagnostic']>
  readonly certify?: true
  readonly capturedStyle?: ReturnType<typeof resolveStyleStackWithFace>
}

const EMPTY_ADMITTED_OPTIONS: AdmittedRenderOptions = Object.freeze({
  serializable: immutableSnapshot({}) as AdmittedRenderOptionsData,
})
const CAPTURED_OPTIONS = new WeakMap<object, AdmittedRenderOptions>()
const NO_EXPLICIT_OPTION_FIELDS: readonly never[] = Object.freeze([])
const CAPTURED_STYLE_REFERENCES = new WeakMap<object, readonly ResolvedStyleReference[]>()

/** The render's first step, taken by a surface that reads the options before
 * it renders (verify): the caller's object is read once, into the copy every
 * later read and the render itself use. Validation stays with the request. */
export function admitRenderOptions(options: RenderOptions): AdmittedRenderOptionsView {
  // Membership says admission made it.
  if (CAPTURED_OPTIONS.has(options)) return options as AdmittedRenderOptionsView
  const admitted = admitRenderOptionsInput(options)
  const copy = admittedOptionsObject(admitted)
  CAPTURED_OPTIONS.set(copy, admitted)
  return copy
}

function admittedOptionsObject(admitted: AdmittedRenderOptions): AdmittedRenderOptionsView {
  return Object.freeze({ ...admitted.serializable, ...(admitted.onConfigDiagnostic ? { onConfigDiagnostic: admitted.onConfigDiagnostic } : {}), ...(admitted.certify ? { certify: admitted.certify } : {}) })
}

/** Snapshot once before an async feature load. Only this private membership,
 * never a caller's freeze or object identity, authorizes admission reuse. */
export function captureRenderOptions(options: RenderOptions): Readonly<RenderOptions> {
  if (CAPTURED_OPTIONS.get(options)?.capturedStyle) return options
  const admitted = admitRenderOptionsInput(options)
  const asyncStyle = capturedOptionStyle(options)
  const capturedStyle = immutableSnapshot(asyncStyle?.resolved ?? resolveStyleStackWithFace(admitted.serializable.style))
  const problems = admittedRenderOptionsProblems(admitted.serializable)
  if (problems.length) throw new RenderConfigError(`Invalid RenderOptions: ${problems.join('; ')}`)
  const references = asyncStyle?.references ?? resolveNamedStyleReferences(admitted.serializable.style)
  const captured = admittedOptionsObject(admitted)
  CAPTURED_OPTIONS.set(captured, Object.freeze({ ...admitted, capturedStyle }))
  CAPTURED_STYLE_REFERENCES.set(admitted.serializable, references)
  return captured
}

export function capturedRenderBackend(options: RenderOptions): string {
  const captured = CAPTURED_OPTIONS.get(options)?.capturedStyle
  if (!captured) throw new TypeError('Render options have not been captured')
  return captured.style ? inferBackend(captured.style) : 'default'
}

/** A caller's render options admitted (admitRenderOptionsCopy). A request
 * keeps the copy as a snapshot; validation reads its copy once and drops it. */
function admitRenderOptionsData(
  value: unknown,
  request?: { readonly take?: (key: string, value: unknown) => boolean; readonly composed?: boolean },
): { readonly data: AdmittedRenderOptionsData; readonly problems: string[] } {
  const { copy, problems } = admitRenderOptionsCopy(value, { ...request, keep: request !== undefined })
  return { data: copy as AdmittedRenderOptionsData, problems }
}

/** Capture the complete enumerable RenderOptions surface once. The sole
 * executable fields are taken from the declarative data as they are read;
 * the data is admitted into the copy that is validated, normalized and
 * receipted. */
function admitRenderOptionsInput(untrusted: RenderOptions): AdmittedRenderOptions {
  const prior = CAPTURED_OPTIONS.get(untrusted)
  if (prior) return prior
  throwRenderOptionsRefusal(untrusted)
  let onConfigDiagnostic: unknown
  let certify: unknown
  const admitted = admitRenderOptionsData(untrusted, {
    take: (field, value) => {
      if (field === 'onConfigDiagnostic') onConfigDiagnostic = value
      else if (field === 'certify') certify = value
      else return false
      return true
    },
  })
  if (admitted.problems.length) throw new RenderConfigError(`Invalid RenderOptions: ${admitted.problems.join('; ')}`)
  if (onConfigDiagnostic !== undefined && typeof onConfigDiagnostic !== 'function') {
    throw new RenderConfigError('Invalid RenderOptions: onConfigDiagnostic must be a function')
  }
  if (certify !== undefined && typeof certify !== 'boolean') {
    throw new RenderConfigError('Invalid RenderOptions: certify must be a boolean')
  }
  const serializable = admitted.data
  if (onConfigDiagnostic === undefined && certify !== true && Object.keys(serializable).length === 0) return EMPTY_ADMITTED_OPTIONS
  return Object.freeze({
    serializable,
    ...(onConfigDiagnostic === undefined
      ? {}
      : { onConfigDiagnostic: onConfigDiagnostic as NonNullable<RenderOptions['onConfigDiagnostic']> }),
    ...(certify === true ? { certify } : {}),
  })
}

type PreparedOptionStyle = ReturnType<typeof resolveStyleStackWithFace>
const NO_OPTION_STYLE: PreparedOptionStyle = Object.freeze({})
// Keys come only from admitted own-data snapshots, never live caller objects.
// Source, host callbacks, backend resolution and family defaults stay per call.
const PREPARED_OPTIONS_MAX_WEIGHT = 256 * 1024
const preparedOptions = new WeightedLru<string, PreparedOptionStyle>(32, PREPARED_OPTIONS_MAX_WEIGHT)
let preparedOptionsRevision = -1

function prepareOptionStyle(admitted: AdmittedRenderOptions): PreparedOptionStyle {
  if (admitted.capturedStyle) return admitted.capturedStyle
  if (admitted === EMPTY_ADMITTED_OPTIONS) return NO_OPTION_STYLE
  const revision = styleRegistryRevision()
  if (revision !== preparedOptionsRevision) { preparedOptions.clear(); preparedOptionsRevision = revision }
  // Admission already refused non-JSON data, so the copy serializes as read.
  const serialized = JSON.stringify(admitted.serializable)
  const key = serialized.length <= 4096 ? serialized : undefined
  const previous = key === undefined ? undefined : preparedOptions.get(key)
  if (previous) return previous
  // Keep the established StyleInput error boundary ahead of option schema
  // failures. Only successful preparations can be reused by later requests.
  const resolved = resolveStyleStackWithFace(admitted.serializable.style)
  const problems = admittedRenderOptionsProblems(admitted.serializable)
  if (problems.length) throw new RenderConfigError(`Invalid RenderOptions: ${problems.join('; ')}`)
  if (key !== undefined && revision === styleRegistryRevision()) {
    const weight = (key.length + JSON.stringify(resolved).length) * 2 + 256
    if (weight <= PREPARED_OPTIONS_MAX_WEIGHT) {
      // Built-in object cloning (structuredClone) owns the retained strings (including sliced parents)
      // without normalizing optional fields, shared aliases or signed zero.
      const retained = immutableSnapshot(structuredClone(resolved))
      preparedOptions.set(key, retained, weight)
      return retained
    }
  }
  return immutableSnapshot(resolved)
}

function unsafeThemeColorKeys(source: NormalizedMermaidSource): readonly string[] {
  const rejected = new Set<string>()
  for (const keys of Object.values(CHANNEL_THEME_KEYS)) {
    for (const key of keys) {
      const raw = source.config.themeVariables?.[key]
      if (typeof raw === 'string' && raw.length > 0 && safeCssColor(raw) === undefined) rejected.add(key)
    }
  }
  return Object.freeze([...rejected].sort())
}

const EXECUTION_CAPABILITY_VERSION = '1.0.0'

function executionOffer(id: CapabilityId, available: boolean, version = EXECUTION_CAPABILITY_VERSION): CapabilityOffer[] {
  return available ? [{ id, version }] : []
}

function executionRequirement(id: CapabilityId, range = `^${EXECUTION_CAPABILITY_VERSION}`): CapabilityRequirement {
  return { id, range, level: 'required' }
}

function primitiveCapabilityId(
  requirement: EssentialScenePrimitiveCapability,
): CapabilityId {
  return `scene-primitive:${requirement.primitive}/${requirement.feature}/${requirement.operation}`
}

function requiredBackendCapabilities(family: FamilyDescriptor): readonly EssentialScenePrimitiveCapability[] {
  const applicable = new Set(family.scenePrimitiveEvidence
    .filter(cell => cell.applicability === 'applicable')
    .map(cell => cell.primitive))
  return ESSENTIAL_SCENE_PRIMITIVE_CAPABILITIES.filter(requirement => applicable.has(requirement.primitive))
}

const SUPPORTED_BACKEND_REQUIREMENTS = new WeakMap<BackendDescriptor['backend'], ReadonlySet<EssentialScenePrimitiveCapability>>()

function backendSupportsCapability(
  backend: BackendDescriptor,
  requirement: EssentialScenePrimitiveCapability,
): boolean {
  // Registration captures immutable claims. Cache by the captured backend,
  // so replacing a registration cannot inherit its predecessor's support.
  let supported = SUPPORTED_BACKEND_REQUIREMENTS.get(backend.backend)
  if (!supported) {
    supported = new Set(ESSENTIAL_SCENE_PRIMITIVE_CAPABILITIES.filter(candidate =>
      backend.backend.capabilities.some(claim =>
        claim.primitive === candidate.primitive
        && claim.feature === candidate.feature
        && claim.operation === candidate.operation
        && claim.realization !== 'unsupported')))
    SUPPORTED_BACKEND_REQUIREMENTS.set(backend.backend, supported)
  }
  return supported.has(requirement)
}

function unsatisfiedCapabilityIds(decision: CapabilityDecision): string {
  return decision.resolutions
    .filter(resolution => resolution.level === 'required' && resolution.status !== 'selected')
    .map(resolution => resolution.id)
    .join(', ')
}

function executionCapabilityError(
  output: RenderOutput,
  family: FamilyDescriptor,
  appearance: ResolvedAppearance,
  mode: InternalRenderExecutionPlan['mode'],
  backend: BackendDescriptor | undefined,
  decision: CapabilityDecision,
): RenderCapabilityError {
  const detail = unsatisfiedCapabilityIds(decision)
  const suffix = detail ? ` (unsatisfied capabilities: ${detail})` : ''
  if (output === 'layout') {
    return new RenderCapabilityError(`No public layout projection registered for Mermaid family "${family.id}"${suffix}`, output, family, decision)
  }
  if (output === 'ascii' || output === 'unicode' || output === 'html') {
    return new RenderCapabilityError(`No ASCII renderer registered for Mermaid family ${family.id}${suffix}`, output, family, decision)
  }
  if (appearance.styled && !family.lowerScene) {
    return new RenderCapabilityError(`Family "${family.id}" does not support styled rendering (no SceneGraph lowering registered). Render without the style option, or register a lowerScene hook for the family.${suffix}`, output, family, decision)
  }
  if (mode === 'scene' && family.layout && family.lowerScene && !backend) {
    // The first-party sketch backends load with every entry but the focused
    // `agentic-mermaid/svg`, which leaves them to an opt-in import.
    if (appearance.styled && (appearance.inferredBackend === 'rough' || appearance.inferredBackend === 'hybrid')) {
      return new RenderCapabilityError(`Style "${appearance.style?.name ?? '(inline)'}" draws with the built-in "${appearance.inferredBackend}" sketch backend, which is not loaded: import 'agentic-mermaid/svg/styles' beside 'agentic-mermaid/svg' (or use the root or agent entry).`, output, family, decision)
    }
    return new RenderCapabilityError(appearance.styled
      ? `Style "${appearance.style?.name ?? '(inline)'}" requires an unavailable SceneGraph backend${suffix}`
      : `Default SceneGraph backend is not registered${suffix}`, output, family, decision)
  }
  return new RenderCapabilityError(`No SVG renderer registered for Mermaid family ${family.id}${suffix}`, output, family, decision)
}

const EXECUTION_CAPABILITY_DECISIONS = new Map<string, CapabilityDecision>()

// Normalization is a pure function of the text, the (empty) Mermaid config
// overrides and family routing, for the package's own family descriptors.
// Results are reused within one routing revision and for the same explicit
// descriptor. Each request receives its own frozen top-level snapshot over the
// shared frozen views, so request-scoped custody keyed by source identity is
// unchanged.
interface RememberedNormalizedSource {
  readonly revision: number
  readonly descriptor: FamilyDescriptor | undefined
  readonly source: NormalizedMermaidSource
  readonly classification: ReturnType<typeof classifyMermaidFamilyDescriptorFromFirstLine> | undefined
}
const NORMALIZED_SOURCES = new WeightedLru<string, RememberedNormalizedSource>(64, 4 * 1024 * 1024)

function rememberedNormalizedSource(text: string, descriptor: FamilyDescriptor | undefined): RememberedNormalizedSource | undefined {
  const remembered = NORMALIZED_SOURCES.get(text)
  return remembered && remembered.revision === familyRoutingRevision() && remembered.descriptor === descriptor ? remembered : undefined
}

function rememberNormalizedSource(text: string, descriptor: FamilyDescriptor | undefined, source: NormalizedMermaidSource, classification: RememberedNormalizedSource['classification']): void {
  // The normalized views hold about eight copies of the text.
  NORMALIZED_SOURCES.set(text, { revision: familyRoutingRevision(), descriptor, source, classification }, text.length * 18 + 4096)
}

function requestSourceSnapshot(shared: NormalizedMermaidSource): NormalizedMermaidSource {
  return freezeSnapshot({ ...shared })
}

// resolveAppearance is a pure function of the family, the normalized source,
// the admitted options and the style and face prepared from them; named style
// references also read the style registry. Its deeply frozen result is reused
// under the same registry revision, options and prepared style identities,
// remembered against what it reads of the source:
// - a source with no configuration of its own (no frontmatter, no init
//   directive, no Mermaid config option) gives a first-party family nothing to
//   read but the admitted options, unless the family's request normalizer
//   reads the diagram itself, so the result is remembered against the family
//   descriptor and shared by every such source of that family;
// - any other remembered source keeps its own entries, which live as long as
//   the source does.
interface RememberedAppearance {
  readonly style: Readonly<StyleSpec> | undefined
  readonly face: Readonly<InternalStyleFace> | undefined
  readonly context: ResolvedAppearanceContext
}
const REMEMBERED_APPEARANCES = new WeakMap<NormalizedMermaidSource | FamilyDescriptor, Map<string, RememberedAppearance>>()
const REMEMBERED_APPEARANCES_PER_SOURCE = 8

function appearanceOwner(shared: NormalizedMermaidSource | undefined, { family, source }: ResolveAppearanceInput): NormalizedMermaidSource | FamilyDescriptor | undefined {
  const configured = Object.keys(source.config).length > 0 || Object.keys(source.frontmatter).length > 0
  return configured || !isOwnedFamily(family) || requestNormalizationReadsDiagram(family) ? shared : family
}

function appearanceMemoKey(admitted: AdmittedRenderOptions): string | undefined {
  // Captured options carry the style and references of their capture instant.
  if (admitted.capturedStyle) return undefined
  const options = admitted === EMPTY_ADMITTED_OPTIONS ? '' : JSON.stringify(admitted.serializable)
  return options.length <= 4096 ? `${styleRegistryRevision()}:${options}` : undefined
}

function rememberedAppearance(
  shared: NormalizedMermaidSource | undefined,
  key: string | undefined,
  input: ResolveAppearanceInput,
): ResolvedAppearanceContext {
  // An active parser observer asks to see the family normalizer's actual parse.
  if (key === undefined || parserObservationActive(input.family.id)) return resolveAppearance(input)
  const owner = appearanceOwner(shared, input)
  if (!owner) return resolveAppearance(input)
  let entries = REMEMBERED_APPEARANCES.get(owner)
  const remembered = entries?.get(key)
  if (remembered && remembered.style === input.style && remembered.face === input.styleFace) return remembered.context
  const context = resolveAppearance(input)
  if (!entries) REMEMBERED_APPEARANCES.set(owner, entries = new Map())
  entries.delete(key)
  entries.set(key, { style: input.style, face: input.styleFace, context })
  if (entries.size > REMEMBERED_APPEARANCES_PER_SOURCE) entries.delete(entries.keys().next().value as string)
  return context
}

/** Keys contain only captured tuple metadata, never source, hooks or policy.
 * Length prefixes preserve order and boundaries without serialization hooks. */
function executionCapabilityKey(output: RenderOutput, offers: readonly CapabilityOffer[], requirements: readonly CapabilityRequirement[], available: boolean): string | undefined {
  const count = offers.length + requirements.length
  if (typeof output !== 'string' || count > 256) return undefined
  let characters = output.length + count * 16
  if (characters > 16384) return undefined
  let key = `${output.length}:${output};${available};${offers.length};${requirements.length};`
  for (const offer of offers) {
    if (typeof offer.id !== 'string' || typeof offer.version !== 'string') return undefined
    characters += offer.id.length + offer.version.length
    if (characters > 16384) return undefined
    key += `${offer.id.length}:${offer.id}${offer.version.length}:${offer.version}`
  }
  for (const requirement of requirements) {
    if (typeof requirement.id !== 'string' || typeof requirement.range !== 'string' || typeof requirement.level !== 'string') return undefined
    characters += requirement.id.length + requirement.range.length + requirement.level.length
    if (characters > 16384) return undefined
    key += `${requirement.id.length}:${requirement.id}${requirement.range.length}:${requirement.range}${requirement.level.length}:${requirement.level}`
  }
  return key.length <= 8192 ? key : undefined
}

function executionCapabilityDecision(output: RenderOutput, offers: readonly CapabilityOffer[], requirements: readonly CapabilityRequirement[], outputAvailable: boolean): CapabilityDecision {
  const key = executionCapabilityKey(output, offers, requirements, outputAvailable)
  const retained = key === undefined ? undefined : EXECUTION_CAPABILITY_DECISIONS.get(key)
  observeCache('capability-decision', key === undefined ? 'bypass' : retained ? 'hit' : 'miss', key === undefined ? 'tuple-budget' : undefined)
  if (retained) return retained
  // Admitted once here, so every request receipt that embeds this cached
  // decision reuses it instead of copying its resolutions again.
  const decision = admitRequestData(negotiateRenderCapabilityTuple(output, { offers, requirements, outputAvailable }), 'capability decision')
  if (key !== undefined) {
    if (EXECUTION_CAPABILITY_DECISIONS.size < 32) EXECUTION_CAPABILITY_DECISIONS.set(key, decision)
    else observeCache('capability-decision', 'store-skipped', 'capacity')
  }
  return decision
}

// Descriptor identities own the executable capability tuple. Replacing a
// family/backend naturally invalidates it; per-request policy selection and
// measurement/config remain outside this cache.
const DESCRIPTOR_CAPABILITY_DECISIONS = new WeakMap<FamilyDescriptor, WeakMap<object, Map<string, CapabilityDecision>>>()
const NO_EXECUTION_BACKEND = Object.freeze({})

function descriptorCapabilityDecision(family: FamilyDescriptor, backend: BackendDescriptor | undefined, mode: InternalRenderExecutionPlan['mode'], output: RenderOutput): CapabilityDecision {
  const cacheable = Object.isFrozen(family) && (backend === undefined || Object.isFrozen(backend))
  let decisions: Map<string, CapabilityDecision> | undefined
  const key = `${mode}:${output}`
  if (cacheable) {
    let backends = DESCRIPTOR_CAPABILITY_DECISIONS.get(family)
    if (!backends) DESCRIPTOR_CAPABILITY_DECISIONS.set(family, backends = new WeakMap())
    const owner = backend ?? NO_EXECUTION_BACKEND
    decisions = backends.get(owner)
    if (!decisions) backends.set(owner, decisions = new Map())
    const retained = decisions.get(key)
    if (retained) {
      observeCache('capability-decision', 'hit')
      return retained
    }
  }
  const backendCapabilityRequirements = mode === 'scene'
    ? requiredBackendCapabilities(family)
    : []
  const backendCapabilityOffers = backend
    ? backendCapabilityRequirements.flatMap(requirement => executionOffer(
        primitiveCapabilityId(requirement),
        backendSupportsCapability(backend, requirement),
      ))
    : []

  const offers: CapabilityOffer[] = [
    { id: family.identity.id, version: family.identity.version },
    ...executionOffer('operation:layout', family.layout !== undefined),
    ...executionOffer('operation:project-positioned', family.projectPositioned !== undefined),
    ...executionOffer('operation:lower-scene', family.lowerScene !== undefined),
    ...executionOffer('operation:render-svg', family.renderSvg !== undefined),
    ...executionOffer('operation:render-terminal', family.renderAscii !== undefined),
    ...executionOffer('core:scene', mode === 'scene'),
    ...executionOffer('backend:scene-renderer', backend !== undefined, backend?.identity.version),
    ...backendCapabilityOffers,
  ]
  const requirements: CapabilityRequirement[] = [
    executionRequirement('core:family-descriptor'),
    executionRequirement(family.identity.id, family.identity.version),
  ]
  let outputAvailable: boolean
  switch (mode) {
    case 'scene':
      requirements.push(
        executionRequirement('core:scene'),
        executionRequirement('operation:layout'),
        executionRequirement('operation:lower-scene'),
        executionRequirement('backend:scene-renderer', backend?.identity.version ?? EXECUTION_CAPABILITY_VERSION),
        ...backendCapabilityRequirements.map(requirement => executionRequirement(primitiveCapabilityId(requirement))),
      )
      outputAvailable = Boolean(
        family.layout
        && family.lowerScene
        && backend
        && backendCapabilityRequirements.every(requirement => backendSupportsCapability(backend, requirement)),
      )
      break
    case 'family-svg':
      requirements.push(
        executionRequirement('operation:layout'),
        executionRequirement('operation:render-svg'),
      )
      outputAvailable = Boolean(family.layout && family.renderSvg)
      break
    case 'terminal':
      requirements.push(executionRequirement('operation:render-terminal'))
      outputAvailable = family.renderAscii !== undefined
      break
    case 'layout':
      requirements.push(
        executionRequirement('operation:layout'),
        executionRequirement('operation:project-positioned'),
      )
      outputAvailable = Boolean(family.layout && family.projectPositioned)
      break
  }

  const capabilityDecision = executionCapabilityDecision(output, offers, requirements, outputAvailable)
  decisions?.set(key, capabilityDecision)
  return capabilityDecision
}

// Without a host measurement profile, the execution decision is a function of
// the frozen family descriptor and the selected backend's identity.
const EXECUTION_DECISIONS = new WeakMap<FamilyDescriptor, Map<string, RenderExecutionDecision>>()

function resolveExecutionPlan(
  family: FamilyDescriptor,
  appearance: ResolvedAppearance,
  output: RenderOutput,
  resolutionOptions: RenderExecutionResolutionOptions,
  explicitMermaidConfig?: NonNullable<RenderOptions['mermaidConfig']>,
  onConfigDiagnostic?: NonNullable<RenderOptions['onConfigDiagnostic']>,
  fontMetrics?: RenderOptions['fontMetrics'],
  stagedRenderer?: StagedGraphicalRenderer,
  certify?: true,
): InternalRenderExecutionPlan {
  let mode: InternalRenderExecutionPlan['mode']
  let backend: BackendDescriptor | undefined
  let paintBackend: BackendDescriptor | undefined
  // The one backend decision for a Scene's paint, whichever output asks.
  const paintBackendId = appearance.styled ? appearance.inferredBackend : 'default'
  let requestedBackendId: string | undefined
  if (output === 'svg' || output === 'png') {
    mode = appearance.styled || family.lowerScene ? 'scene' : 'family-svg'
    if (mode === 'scene') {
      requestedBackendId = paintBackendId
      backend = paintBackend = getBackendDescriptor(paintBackendId, resolutionOptions.backendPolicy)
    }
  } else if (output === 'layout') {
    mode = 'layout'
    paintBackend = getBackendDescriptor(paintBackendId, resolutionOptions.backendPolicy)
  } else {
    mode = 'terminal'
  }

  const capabilityDecision = descriptorCapabilityDecision(family, backend, mode, output)
  if (!capabilityDecision.accepted) {
    throw executionCapabilityError(output, family, appearance, mode, backend, capabilityDecision)
  }

  if (mode !== 'terminal' && resolutionOptions.textMeasurement && fontMetrics === 'bundled-inter') throw new RenderConfigError('fontMetrics cannot be combined with a host textMeasurement profile')
  const textMeasurement = mode === 'terminal'
    ? undefined
    : createTextMeasurementExecution(resolutionOptions.textMeasurement ?? (fontMetrics === 'bundled-inter' ? bundledInterMetrics() : undefined), appearance.font)
  let executionDecision: RenderExecutionDecision | undefined
  const decisionKey = !textMeasurement && (mode === 'scene' || mode === 'family-svg') && Object.isFrozen(family)
    ? `${mode}:${requestedBackendId ?? ''}:${backend?.identity.id ?? ''}:${backend?.identity.version ?? ''}:${resolutionOptions.backendPolicy !== undefined}`
    : undefined
  const decisions = decisionKey === undefined ? undefined : EXECUTION_DECISIONS.get(family)
  executionDecision = decisionKey === undefined ? undefined : decisions?.get(decisionKey)
  if (!executionDecision && (mode === 'scene' || mode === 'family-svg')) {
    const backendDecision: RenderExecutionDecision['backend'] = mode === 'scene'
      ? Object.freeze({
          mode: 'scene' as const,
          requestedId: requestedBackendId!,
          selectedId: backend!.identity.id,
          version: backend!.identity.version,
          hostPolicy: resolutionOptions.backendPolicy !== undefined,
        })
      : Object.freeze({ mode: 'family-svg' as const })
    const decisionBody = {
      family: Object.freeze({ id: family.identity.id, version: family.identity.version }),
      backend: backendDecision,
      ...(textMeasurement ? { textMeasurement: textMeasurement.identity } : {}),
    }
    executionDecision = Object.freeze({
      ...decisionBody,
      digest: renderContractDigest(decisionBody),
    })
    if (decisionKey !== undefined) {
      if (decisions) decisions.set(decisionKey, executionDecision)
      else EXECUTION_DECISIONS.set(family, new Map([[decisionKey, executionDecision]]))
    }
  }

  const configDiagnostics = explicitMermaidConfig === undefined
    ? undefined
    : Object.freeze(explicitFamilyConfigDiagnostics(family.id, explicitMermaidConfig, family.config, family.configDiagnostics)
      .map(diagnostic => Object.freeze({ ...diagnostic })))

  return Object.freeze({
    output,
    mode,
    family,
    ...(backend ? { backend } : {}),
    ...(requestedBackendId ? { requestedBackendId } : {}),
    ...(paintBackend ? { paintBackend } : {}),
    ...(configDiagnostics === undefined ? {} : { configDiagnostics }),
    ...(onConfigDiagnostic ? { onConfigDiagnostic } : {}),
    ...(certify ? { certify } : {}),
    capabilityDecision,
    ...(executionDecision ? { executionDecision } : {}),
    ...(textMeasurement ? { textMeasurement } : {}),
    stagedGraphicalRenderer: stagedRenderer,
  })
}

// Two parts of the request receipt depend only on values that request
// resolution already shares between requests: the cached capability decision
// and the remembered render options. Each is derived and admitted once per
// such value, so later receipts charge its recorded totals instead of walking
// it again. A part that cannot be admitted on its own is not kept: the
// receipt's own admission then walks it and reports the failure as before.
const SHARED_CAPABILITY_DECISIONS = new WeakMap<CapabilityDecision, CapabilityDecision>()
const OPTIONS_RECEIPTS = new WeakMap<RenderOptions, Record<string, unknown>>()

function admittedPart<K extends object, V>(cache: WeakMap<K, V>, key: K, derive: () => V): V {
  const kept = cache.get(key)
  if (kept !== undefined) return kept
  const value = derive()
  if (!Object.isFrozen(key)) return value
  try {
    const admitted = admitRequestData(value, 'request receipt part')
    cache.set(key, admitted)
    return admitted
  } catch {
    return value
  }
}

function sharedCapabilityDecisionOf(decision: CapabilityDecision): CapabilityDecision {
  return admittedPart(SHARED_CAPABILITY_DECISIONS, decision, () => {
    const resolutions = Object.freeze(decision.resolutions.filter(isSharedCapabilityResolution))
    return Object.freeze({
      version: decision.version,
      accepted: resolutions.every(resolution => resolution.level !== 'required' || resolution.status === 'selected'),
      resolutions,
    })
  })
}

function optionsReceiptOf(renderOptions: Readonly<RenderOptions>): Record<string, unknown> {
  return admittedPart(OPTIONS_RECEIPTS, renderOptions, () => serializableOptions(renderOptions))
}

function isSharedCapabilityResolution(resolution: CapabilityResolution): boolean {
  return !resolution.id.startsWith('output:')
    && !resolution.id.startsWith('operation:')
    && !resolution.id.startsWith('backend:')
    && !resolution.id.startsWith('scene-primitive:')
    && resolution.id !== 'core:scene'
}

export interface ResolveAppearanceInput {
  /** Descriptor captured once before any extension callback executes. */
  readonly family: FamilyDescriptor
  readonly source: NormalizedMermaidSource
  /** Already-admitted public options; this function never reads ambient host state. */
  readonly options: RenderOptions
  /** Style and private face resolved together from one registry snapshot. */
  readonly style?: Readonly<StyleSpec>
  readonly styleFace?: Readonly<InternalStyleFace>
}

export interface ResolvedAppearanceContext {
  readonly renderOptions: Readonly<RenderOptions>
  readonly appearance: ResolvedAppearance
  readonly familyConfig?: Readonly<Record<string, unknown>>
  /** Its fields of every request receipt (options receipt, appearance
   * digest, family config) and what they charge against the request-data
   * budget, measured once, here. */
  readonly receiptFields: Readonly<Record<string, unknown>>
  readonly receiptTotals: ReceiptTotals
}

/**
 * Pure request-boundary appearance projection. All mutable registry lookups,
 * source parsing, and host policy decisions happen before this function. Its
 * result is the explicit internal context shared by layout, graphical, and
 * terminal projections; public RenderOptions remain geometry/input data only.
 */
export function resolveAppearance(input: ResolveAppearanceInput): ResolvedAppearanceContext {
  const { family, source, options, style, styleFace } = input
  let effective: RenderOptions = options.security === 'strict'
    ? { ...options, embedFontImport: false }
    : { ...options }
  if (options.graphLayout) effective.graphLayout = { ...options.graphLayout }

  const styled = style !== undefined && isStyledSpec(style)
  if (styled) effective = applyStyleDefaults(effective, style, source.config.themeVariables)

  const authoredFont = options.font
    ?? source.config.fontFamily
    ?? readThemeValue(source.config.themeVariables, 'fontFamily')
    ?? effective.font
    ?? 'Inter'
  // Carry the safe spelling (double-quoted names requoted) into every sink; an
  // unsafe value stays as authored for the option validator to name.
  const font = safeCssFontFamily(authoredFont) ?? authoredFont
  // `style` is a public entry format (name, record, or stack), not family input.
  // Replace it with the already-resolved canonical record before any family
  // hook runs so a family can never branch on string-vs-record syntax. Keep the
  // canonical record in the resolved request for receipts and downstream code.
  const { style: _unresolvedStyle, ...canonicalEffective } = effective
  // The source's configuration is admitted at its own root and kept, so the
  // options that carry it, a family's request (its options, and config it
  // copies from its context's source) and the receipts reuse it rather than
  // count it deeper than its author wrote it.
  const mermaidConfig = admitRequestData(source.config, 'Mermaid configuration')
  const admittedSource: NormalizedMermaidSource = mermaidConfig === source.config ? source : { ...source, config: mermaidConfig }
  const baseRenderOptions: RenderOptions = {
    ...canonicalEffective,
    ...(style ? { style } : {}),
    font,
    mermaidConfig,
  }
  const baseColors = { ...resolveDiagramColors(baseRenderOptions, mermaidConfig, font) }
  const normalized = applyFamilyRequestNormalization(
    family,
    admittedSource,
    baseRenderOptions,
    baseColors,
    style,
    styleFace,
  )

  const colors = immutableSnapshot(normalized.colors)
  const styleReferences = CAPTURED_STYLE_REFERENCES.get(options) ?? resolveNamedStyleReferences(options.style)
  const rejectedThemeColors = unsafeThemeColorKeys(source)
  const appearanceReceipt = {
    version: RENDER_CONTRACT_VERSION,
    colors,
    font,
    style: immutableSnapshot(style),
    face: immutableSnapshot(styleFace),
    styled,
    inferredBackend: style ? inferBackend(style) : 'default',
    styleReferences,
    ...(rejectedThemeColors.length > 0 ? { unsafeThemeColorKeys: rejectedThemeColors } : {}),
    ...(normalized.familyAppearance ? { family: normalized.familyAppearance } : {}),
  }
  const appearance: ResolvedAppearance = immutableSnapshot({
    ...appearanceReceipt,
    digest: renderContractDigest(appearanceReceipt),
  })
  const renderOptions = immutableSnapshot(normalized.renderOptions)
  const familyConfig = normalized.familyConfig
  const receiptFields = {
    options: optionsReceiptOf(renderOptions),
    appearance: appearance.digest,
    ...(familyConfig ? { familyConfig } : {}),
  }
  return immutableSnapshot({
    renderOptions,
    appearance,
    ...(familyConfig ? { familyConfig } : {}),
    receiptFields,
    receiptTotals: receiptFieldTotals(receiptFields),
  })
}

export function resolveRenderRequest(
  text: string,
  options: RenderOptions = {},
  output: RenderOutput = 'svg',
  outputOptions?: unknown,
): ResolvedRenderRequest {
  return resolveRenderRequestForExecution(text, options, output, outputOptions)
}

/** Internal trusted-host variant. Public barrels expose only the four-argument
 * resolver above, keeping executable host policy outside serializable APIs. */
export function resolveRenderRequestForExecution(
  text: string,
  options: RenderOptions = {},
  output: RenderOutput = 'svg',
  outputOptions?: unknown,
  resolutionOptions: RenderExecutionResolutionOptions = {},
  stagedRenderer?: StagedGraphicalRenderer,
): ResolvedRenderRequest {
  const admitted = admitRenderOptionsInput(options)
  const admittedOptions = admitted.serializable
  const resolvedStyle = prepareOptionStyle(admitted)
  const style = resolvedStyle.style
  const face = immutableSnapshot(resolvedStyle.face)

  // Markdown/HTML parsers commonly hand renderers entity-encoded Mermaid.
  // Decode at the shared request waist so SVG, PNG, layout and terminal
  // transports agree on semantic text; retain authored bytes separately.
  let classification: ReturnType<typeof classifyMermaidFamilyDescriptorFromFirstLine> | undefined
  // Parsing consumes decoded semantic text, while provenance retains the
  // exact authored boundary bytes. Equivalent encodings may render alike but
  // must not collapse to the same request identity.
  let detectedSource: NormalizedMermaidSource
  let sharedSource: NormalizedMermaidSource | undefined
  const memoable = admittedOptions.mermaidConfig === undefined || Object.keys(admittedOptions.mermaidConfig).length === 0
  const remembered = memoable ? rememberedNormalizedSource(text, resolutionOptions.familyDescriptor) : undefined
  if (remembered) {
    classification = remembered.classification
    sharedSource = remembered.source
    detectedSource = requestSourceSnapshot(remembered.source)
  } else {
    const normalizedSource = normalizeMermaidRenderSource(text, admittedOptions.mermaidConfig, firstLine => {
      if (resolutionOptions.familyDescriptor) return resolutionOptions.familyDescriptor
      classification = classifyMermaidFamilyDescriptorFromFirstLine(firstLine)
      return classification.kind === 'registered' ? classification.family : null
    })
    detectedSource = immutableSnapshot(normalizedSource)
    const resolved = resolutionOptions.familyDescriptor ?? (classification?.kind === 'registered' ? classification.family : undefined)
    if (memoable && resolved && isOwnedFamily(resolved)) {
      rememberNormalizedSource(text, resolutionOptions.familyDescriptor, detectedSource, classification)
      sharedSource = detectedSource
      detectedSource = requestSourceSnapshot(detectedSource)
    }
  }
  // Capture one immutable descriptor before any extension callback runs. The
  // same object owns normalization, capability negotiation, layout and
  // lowering for the lifetime of this request.
  const family = resolutionOptions.familyDescriptor ?? capturedRequestFamily(detectedSource, classification!)
  // Pie keeps its authored label spelling in its own chunk (pieFamilyLines).
  const source = detectedSource
  if (resolutionOptions.expectedFamilyId !== undefined && family.id !== resolutionOptions.expectedFamilyId) {
    throw new ParsedDiagramFamilyMismatchError(resolutionOptions.expectedFamilyId, family.id)
  }
  // The receipt below digests both copies of the source under one data budget.
  // Name a source too long for it as the work limit it is, before the digest
  // would refuse it as malformed request data.
  assertDiagramWorkLimit('sourceCharacters', source.originalText.length + source.text.length)
  if (family.id !== 'architecture') checkThemeVariableColors(source.config.themeVariables, family.id, admittedOptions)
  checkFamilyConfigColors(source.frontmatter, family.id)
  const explicitOptionFields = admitted === EMPTY_ADMITTED_OPTIONS
    ? NO_EXPLICIT_OPTION_FIELDS
    : Object.freeze(SHARED_RENDER_OPTION_FIELDS.filter(field => admittedOptions[field] !== undefined))
  const resolutionDiagnostics = explicitOptionFields.length === 0 ? NO_EXPLICIT_OPTION_FIELDS : renderOptionApplicabilityDiagnostics(family, explicitOptionFields)
  const resolvedContext = rememberedAppearance(sharedSource, appearanceMemoKey(admitted), {
    family,
    source,
    options: admittedOptions,
    ...(style ? { style } : {}),
    ...(face ? { styleFace: face } : {}),
  })
  const { appearance, renderOptions, familyConfig } = resolvedContext
  const architectureVisual = appearance.family?.visual as ArchitectureVisualConfig | undefined
  if (family.id === 'architecture') {
    checkThemeVariableColors(source.config.themeVariables, family.id, admittedOptions, architectureVisual)
  }
  checkArchitectureRenderOptionColors(
    admittedOptions,
    family.id,
    architectureVisual,
  )

  const executionPlan = resolveExecutionPlan(
    family,
    appearance,
    output,
    resolutionOptions,
    admittedOptions.mermaidConfig,
    admitted.onConfigDiagnostic,
    admittedOptions.fontMetrics,
    stagedRenderer,
    admitted.certify,
  )
  const capabilityDecision = executionPlan.capabilityDecision

  // Every part of the receipt but the output options is internal and already
  // admitted. The request-data budget charges the appearance context's fields
  // as measured when it was resolved, this request's fields by measuring them,
  // and admits the output options last, from those totals, as the walk of the
  // whole receipt would.
  const sourceCharacters = source.originalText.length + source.text.length
  const textMeasurement = executionPlan.textMeasurement?.identity
  const sharedCapabilities = sharedCapabilityDecisionOf(capabilityDecision)
  const requestFields: Record<string, unknown> = {
    version: RENDER_CONTRACT_VERSION,
    authoredSource: source.originalText,
    source: source.text,
  }
  if (textMeasurement) requestFields.textMeasurement = textMeasurement
  const sharedRequestReceipt = () => ({
    ...requestFields,
    ...resolvedContext.receiptFields,
    capabilities: sharedCapabilities,
  })
  const fullRequestReceipt = (field?: { readonly outputOptions?: unknown }) => ({
    ...sharedRequestReceipt(),
    output,
    capabilities: capabilityDecision,
    outputOptions: field?.outputOptions,
  })
  // One record charges the receipt's internal fields: the appearance
  // context's share as measured when it was resolved, this request's own
  // fields, then the fields each receipt adds. The capability decisions are
  // admitted snapshots, so they charge their recorded totals. Receipts are
  // built only where a bound could be crossed.
  const contextTotals = resolvedContext.receiptTotals
  const internalTotals = { chars: contextTotals.chars, values: contextTotals.values }
  chargeReceiptFields(requestFields, internalTotals)
  const { chars, values } = internalTotals
  chargeReceiptField('capabilities', sharedCapabilities, internalTotals)
  if (!receiptTotalsFit(internalTotals.chars, internalTotals.values)) {
    admitWholeReceipt(sharedRequestReceipt(), sourceCharacters)
  }
  internalTotals.chars = chars
  internalTotals.values = values
  chargeReceiptField('output', output, internalTotals)
  chargeReceiptField('capabilities', capabilityDecision, internalTotals)
  if (!receiptTotalsFit(internalTotals.chars, internalTotals.values)) {
    admitWholeReceipt(fullRequestReceipt(), sourceCharacters)
  }
  const admittedOutputOptions = admitOutputOptionsField(outputOptions, internalTotals, sourceCharacters)
  // The shared receipt deliberately excludes the output-specific resolution:
  // callers use its digest to prove that SVG, PNG, terminal and layout
  // transports received the same source and appearance request. The full
  // request receipt restores the exact output negotiation decision.
  const sharedRequestDigest = lazyDigest(sharedRequestReceipt)
  const requestDigest = lazyDigest(() => fullRequestReceipt({ outputOptions: admittedOutputOptions }))
  const request: ResolvedRenderRequest = Object.freeze({
    version: RENDER_CONTRACT_VERSION,
    output,
    source: immutableSnapshot(source),
    renderOptions,
    appearance,
    ...(familyConfig ? { familyConfig } : {}),
    capabilityDecision,
    explicitOptionFields,
    ...(resolutionDiagnostics.length === 0 ? {} : { resolutionDiagnostics }),
    get sharedRequestDigest() { return sharedRequestDigest() },
    get requestDigest() { return requestDigest() },
  })
  EXECUTION_PLAN_BY_REQUEST.set(request, executionPlan)
  admitParsedModelHandoff(resolutionOptions.parsedModelHandoff, request.source, family)
  return request
}
