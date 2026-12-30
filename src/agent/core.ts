export { ResolvedSceneError, type ResolvedSceneFeature } from '../scene/resolved-error.ts'
export { renderResolvedScene, renderResolvedSceneWithReceipt, type RenderedResolvedScene } from '../resolved-scene.ts'
export { RESOLVED_SCENE_VERSION, type ResolvedScene } from '../scene/resolved-types.ts'
export { PaintLayoutCertificationError, type PaintLayoutCertification } from '../scene/paint-certification.ts'
import { hasRetainedPaintCertification, retainedPaintCertification, retainRenderedPaintCertification } from '../scene/paint-certification.ts'
import { withLazyReceiptCertification } from '../shared/receipt-certification.ts'
// ============================================================================
// agentic-mermaid — runtime-neutral agent surface (v4).
// Everything here is pure JS/TS (elkjs bundled build included) and safe to
// bundle for workerd/browser targets. The public barrel (`./index.ts`)
// re-exports this plus the Node-native `renderMermaidPNG`; import this module
// from code that must not drag in the napi resvg addon.
// No LayoutContext / SeededRNG / Clock / font-metrics: that apparatus did
// nothing (ELK is deterministic on its own). See AGENT_NATIVE.md § (1).
// ============================================================================

// Basalt renders the ten graph-kit families (Basalt plan decision 41). The CLI
// and the MCP servers draw through this module too.
import '../basalt/graph-kit.ts'
import '../scene/backend-conformance-kit.ts'
export type { LabelContent, PreparedDisplayText, DisplayRun } from '../shared/display-text.ts'
export type { AsciiRenderOptions, AsciiWidthErrorReason, RenderedAscii } from '../ascii/index.ts'
export { AsciiWidthError } from '../ascii/index.ts'
export type { AsciiRegion, AsciiWarning, AsciiWarningCode, AsciiWithMeta, RegionKind } from '../ascii/meta.ts'
export { ASCII_ROUTE_PARITY_CONTRACT, renderMermaidASCIIWithMeta } from '../ascii/meta.ts'
export { asciiToMermaid } from '../ascii/reverse.ts'
export type { FamilyDetectionDiagnostic, MermaidFamilyClassification } from '../family-detection.ts'
export { classifyMermaidFamilyFromFirstLine, MermaidFamilyDetectionError } from '../family-detection.ts'
export type { TextMeasurementContract, TextMeasurementInput, TextMeasurementResult } from '../text-metrics.ts'
export { measureText, measureTextWidth, TEXT_MEASUREMENT_CONTRACT } from '../text-metrics.ts'
export type { AnyPort, DiamondFacet, EdgeRouteCertificate, FamilyEdgeRouteCertificate, FamilyRouteCertificate, LayoutRouteCertificate, LayoutRouteClass, PortSemanticRole, PortSide, RegionContainmentCertificate, RouteBlocker, RouteCertificate, RouteClass, RoutePortAssignment } from '../types.ts'
export type { UpstreamFamilyDescriptor, UpstreamHeaderDescriptor, UpstreamHeaderMatch, UpstreamMermaidFamilyIndex } from '../upstream-family-index.ts'
export { findUpstreamFamilyByHeader, UPSTREAM_MERMAID_FAMILY_INDEX } from '../upstream-family-index.ts'
export { analyzeMermaid, analyzeMermaidSource, collectActionRecords } from './analyze.ts'
export type { ApplyOpsInput, CheckedBuildError, OpEnvelope, VerifySummary } from './apply.ts'
export { applyOps, buildChecked, verifySummary } from './apply.ts'
export type { LayoutCertificateProof } from './certificates.ts'
export { layoutCertificateProof } from './certificates.ts'
export type { BuildError, CreateMermaidOptions } from './create.ts'
export { buildMermaid, createMermaid } from './create.ts'
export type { DescribeOptions, DescribeTree } from './describe.ts'
export { describeMermaid, describeMermaidSource, describeMermaidTree } from './describe.ts'
export type { CheckMermaidObjectSpec, CheckMermaidResult, CheckMermaidSpec, MermaidFact } from './facts.ts'
export { checkMermaid, checkMermaidSource, describeMermaidFacts, describeMermaidFactsSource } from './facts.ts'
export type {
  BuiltinFamilyId,
  BuiltinFamilyMetadata,
  ExtensionIdentity,
  ExtractedLabel,
  FamilyCapability,
  FamilyCapabilityConformanceResult,
  FamilyCapabilityEvidence,
  FamilyCapabilityState,
  FamilyConformanceReport,
  FamilyConformanceStatus,
  FamilyDescriptor,
  FamilyOperations,
  FamilyPositionedProjectionContext,
  FamilyPositionedProjectionOptions,
  FamilyPositionedView,
  FamilyScenePositivePrimitive,
  FamilyScenePrimitiveApplicability,
  FamilyScenePrimitiveEvidence,
  FamilySceneRolePrimitiveDeclaration,
} from './families.ts'
export {
  BUILTIN_FAMILY_METADATA,
  BUILTIN_FAMILY_METADATA_COVERS_DIAGRAM_KIND,
  builtinFamilyMetadata,
  declareFamilyScenePrimitiveEvidence,
  detectRegisteredFamilyFromFirstLine,
  effectiveFamilyCapabilityState,
  FAMILY_CAPABILITY_COLUMNS,
  FAMILY_CONFORMANCE_MAX_EXAMPLE_BYTES,
  FAMILY_CONFORMANCE_VERSION,
  FAMILY_DESCRIPTOR_CONTRACT_VERSION,
  getFamilyConformanceReport,
  isBuiltinFamilyId,
  isExternalFamilyId,
  knownBuiltinFamilies,
  knownFamilies,
  UNREGISTERED_FAMILY_CAPABILITY_STATES,
} from './families.ts'
export { getFamily } from './public-family.ts'
export { projectPositionedView } from './family-layouts.ts'
export { FamilyConformanceError, registerFamily } from './family-registration.ts'
export { edgeIdOf, mutate, mutateChecked, mutatePreservingSource } from './mutate.ts'
export type { SourceMutationResult } from './mutate.ts'
export type { OpFamily, OpFieldDoc, OpValidationError } from './op-schema.ts'
export { describeOps, hasOpSchema, opMenu, opSignatures, validateOp } from './op-schema.ts'
export { parseRegisteredMermaid } from './parse.ts'
export * from '../diagram-parsers.ts'
export type { BoundBasis, BoundProvenance, QualityBounds, QualityMeasurementOptions, QualityMetrics, QualityVerdict, RankedViolation, ViolationSeverity } from './quality.ts'
export { BOUND_PROVENANCE, checkQuality, DEFAULT_BOUNDS, measureQuality } from './quality.ts'
export { serializeMermaid } from './serialize.ts'
export { synthesizeFromGraph } from './synthesize.ts'
export type {
  Accessibility,
  AnyMutationOp,
  ArchitectureBody,
  ArchitectureEdge,
  ArchitectureEndpoint,
  ArchitectureEndpointBoundary,
  ArchitectureGroup,
  ArchitectureJunction,
  ArchitectureMutationOp,
  ArchitectureService,
  ArchitectureSide,
  ArchitectureValidDiagram,
  ClassBody,
  ClassMutationOp,
  ClassNode,
  ClassNote,
  ClassRelation,
  ClassRelationKind,
  ClassValidDiagram,
  DiagramActionKind,
  DiagramActionRecord,
  DiagramActionSecurity,
  DiagramAnalysis,
  DiagramBody,
  DiagramKind,
  EdgeId,
  ErAttribute,
  ErBody,
  ErCardinality,
  ErEntity,
  ErMutationOp,
  ErRelation,
  ErValidDiagram,
  ExtensionDiagramBody,
  ExtensionValidDiagram,
  ExternalFamilyId,
  FamilyId,
  FamilyParsedBody,
  FeedbackEdgeAnalysis,
  Finite,
  FlowchartMutationOp,
  FlowchartValidDiagram,
  GanttBody,
  GanttBodySection,
  GanttBodyTask,
  GanttBodyTaskTag,
  GanttMutationOp,
  GanttScheduleAnalysisSummary,
  GanttStatement,
  GanttValidDiagram,
  GitGraphBody,
  GitGraphMutationOp,
  GitGraphValidDiagram,
  GroupId,
  InitDirective,
  JourneyBody,
  JourneyMutationOp,
  JourneySection,
  JourneyTask,
  JourneyValidDiagram,
  LayoutWarning,
  MindmapBody,
  MindmapMutationOp,
  MindmapValidDiagram,
  MutableValidDiagram,
  MutationError,
  NodeId,
  ParsedDiagram,
  ParseError,
  ParticipantId,
  PieBody,
  PieMutationOp,
  PieSlice,
  PieValidDiagram,
  PreservedDiagramBody,
  PreservedSourceSpans,
  PreservedValidDiagram,
  QuadrantAxis,
  QuadrantBody,
  QuadrantMutationOp,
  QuadrantPoint,
  QuadrantValidDiagram,
  RadarBody,
  RadarBodyAxis,
  RadarBodyCurve,
  RadarMutationOp,
  RadarValidDiagram,
  RenderedLayout,
  RenderedLayoutEdge,
  RenderedLayoutGroup,
  RenderedLayoutLabel,
  RenderedLabelBounds,
  RenderedLayoutNode,
  RenderedRegion,
  RenderedRegionKind,
  Result,
  SankeyBody,
  SankeyBodyLink,
  SankeyMutationOp,
  SankeyValidDiagram,
  SequenceBody,
  SequenceMessage,
  SequenceMessageStyle,
  SequenceMutationOp,
  SequenceParticipant,
  SequenceValidDiagram,
  SerializedFlowchartGraph,
  SourceComment,
  SourceMap,
  SourceMapSpans,
  SourcePreservationReceipt,
  SourceSpan,
  SourceSpanPoint,
  StateBody,
  StateFloatingNote,
  StateMutationOp,
  StateNode,
  StateTransition,
  StateValidDiagram,
  Tier1WarningCode,
  Tier2WarningCode,
  TimelineBody,
  TimelineEvent,
  TimelineMutationOp,
  TimelinePeriod,
  TimelineSection,
  TimelineValidDiagram,
  ValidDiagram,
  ValidDiagramMeta,
  ValidDiagramPayload,
  VerifyOptions,
  VerifyResult,
  WarningCode,
  WarningSeverity,
  WarningTier,
  XyChartAxis,
  XyChartAxisSpec,
  XyChartBody,
  XyChartMutationOp,
  XyChartSeries,
  XyChartValidDiagram,
} from './types.ts'
export { asC4, asArchitecture, asClass, asEr, asFlowchart, asGantt, asGitGraph, asJourney, asMindmap, asPie, asQuadrant, asRadar, asSankey, asSequence, asState, asTimeline, asXyChart, DEFAULT_LABEL_CHAR_CAP, err, ok, toFinite, WARNING_SEVERITY, WARNING_TIER } from './types.ts'
export { libraryVerifyMermaid as verifyMermaid } from './verify.ts'

import { renderMermaidSVG as _svg, renderMermaidSVGWithReceipt as _svgWithReceipt } from '../index.ts'

export type { ArchitectureVisualOverrides } from '../architecture/config.ts'
export type { CapabilityDecision, CapabilityId, CapabilityOffer, CapabilityRequirement, CapabilityRequirementLevel, CapabilityResolution } from '../capability-negotiation.ts'
export {
  CAPABILITY_NEGOTIATION_VERSION,
  CORE_CAPABILITY_OFFERS,
  negotiateCapabilities,
  negotiateRenderCapabilities,
  parseSemVer,
  semVerSatisfies,
} from '../capability-negotiation.ts'
export {
  HOSTED_FONT_RESOURCES,
  hostedFontResource,
  RESOURCE_MANIFEST,
  validateResourceManifest,
} from '../font-manifest.ts'
export { verifyNoExternalRefs } from '../index.ts'
export type {
  NativePngHostOnlyOptionField,
  NativePngOutputPolicyField,
  PngFitTo,
  PngFontSource,
  PngOutputOptionField,
  PngOutputOptionFieldDescriptor,
  PngOutputOptionInputKind,
  PngOutputOptionPolicyState,
  PngOutputOptionReceiptState,
  PngOutputOptionScope,
  PngOutputPolicyInput,
  PngRasterDimensions,
  PngRuntimeProvenance,
  PortablePngOutputOptionField,
  PortablePngOutputOptions,
  ResolvedPngOutputPolicy,
} from '../png-contract.ts'
export {
  assertHostedPngRasterBudget,
  assertPngRasterBudget,
  MAX_HOSTED_PNG_BYTES,
  MAX_HOSTED_PNG_PIXELS,
  MAX_PNG_FONT_DIRECTORIES,
  MAX_PNG_FONT_DIRECTORY_LENGTH,
  MAX_PNG_PIXELS,
  MAX_PNG_RASTER_DIMENSION,
  NATIVE_PNG_HOST_ONLY_OPTION_FIELDS,
  NATIVE_PNG_OUTPUT_POLICY_FIELDS,
  normalizePortablePngBackground,
  omitPngOutputOptions,
  PNG_DEFAULT_FONT_FAMILY,
  PNG_DEFAULT_MIN_LABEL_PX,
  PNG_DEFAULT_SCALE,
  PNG_FONT_SOURCES,
  PNG_NAPI_RUNTIME,
  PNG_OUTPUT_OPTION_FIELD_DESCRIPTORS,
  PNG_OUTPUT_OPTION_FIELDS,
  PNG_OUTPUT_POLICY_VERSION,
  PNG_WASM_RUNTIME,
  PORTABLE_PNG_OUTPUT_OPTION_FIELDS,
  pngNapiRuntimeProvenance,
  pngOutputOptionsJsonSchema,
  pngRasterDimensions,
  prepareSvgForPngRasterization,
  projectNativePngOutputPolicyInput,
  projectPortablePngOutputOptions,
  resolvePngOutputPolicy,
  resolvePortablePngOutputPolicy,
  svgIntrinsicDimensions,
} from '../png-contract.ts'
export type {
  CliRenderTransport,
  CodeModeRenderTransport,
  LibraryRenderTransport,
  RenderOutputDescriptor,
  RenderOutputTransports,
  RenderRequestReceipt,
} from '../render-contract.ts'
export {
  RENDER_CONTRACT_VERSION,
  RENDER_OUTPUT_DESCRIPTORS,
  RENDER_OUTPUTS,
  RenderCapabilityError,
  SHARED_RENDER_OPTION_FIELDS,
  sharedRenderOptionsJsonSchema,
  styleInputJsonSchema,
  validateSerializableRenderOptions,
} from '../render-contract.ts'
export { RESOURCE_MANIFEST_VERSION, verifyResourceBytes } from '../resource-manifest.ts'
export type { BackendDescriptor, BackendRegistrationOptions, HostBackendPolicy, StyleBackend, StyleBackendContext } from '../scene/backend.ts'
export { DefaultBackend, getBackend, knownBackendDescriptors, registerBackend } from '../scene/backend.ts'
export type { BackendCapabilityConformanceResult, BackendCapabilityConformanceStatus, BackendConformanceCheck, BackendConformanceCheckId, BackendConformanceReport } from '../scene/backend-conformance.ts'
export {
  BACKEND_CONFORMANCE_CHECK_IDS,
  BACKEND_CONFORMANCE_FIXTURE_ID,
  BACKEND_CONFORMANCE_VERSION,
  runBackendConformance,
} from '../scene/backend-conformance.ts'
export { CORE_SCENE_FEATURES, CORE_SCENE_OPERATIONS, CORE_SCENE_PRIMITIVES, PRIMITIVE_REALIZATIONS, terminalConnectorCapabilityClaims, validatePrimitiveCapabilities } from '../scene/capabilities.ts'
export type {
  ExternalSceneConnector,
  ExternalSceneConnectorGeometry,
  ExternalSceneConnectorLabel,
  ExternalSceneContainer,
  ExternalSceneDataMark,
  ExternalSceneDocument,
  ExternalSceneGeometry,
  ExternalSceneInput,
  ExternalSceneMarker,
  ExternalSceneNode,
  ExternalSceneNodeBase,
  ExternalSceneShape,
  ExternalSceneText,
} from '../scene/external-scene.ts'
export { buildExternalScene, EXTERNAL_SCENE_API_VERSION } from '../scene/external-scene.ts'
export type {
  ConnectorContourSemantics,
  ConnectorEndpoints,
  ConnectorGeometry,
  ConnectorHitGeometry,
  ConnectorLabelDescriptor,
  ConnectorMark,
  ConnectorRelationship,
  ConnectorRoute,
  ConnectorStroke,
  ConnectorSubpath,
  ConnectorTerminalLabelProjection,
  ConnectorTerminalMarkerPlacement,
  ConnectorTerminalMarkerProjection,
  ConnectorTerminalProjection,
  ConnectorTerminalStrokeLoss,
  MarkerDescriptor,
  SceneDoc,
  SceneNode,
  SceneRole,
  SemanticChannels,
} from '../scene/ir.ts'
export { SCENE_CONTRACT_VERSION } from '../scene/ir.ts'
export { BUILTIN_SCENE_ROLE_TRAITS, resolveSceneRoleTraits, SCENE_ROLE_DESCRIPTORS, sceneRoleTraits } from '../scene/roles.ts'
export type { SceneValidationDiagnostic, SceneValidationDiagnosticCode, SceneValidationOptions, SceneValidationResult } from '../scene/scene-validation.ts'
export { assertValidSceneDoc, SCENE_VALIDATION_LIMITS, SCENE_VALIDATION_VERSION, SceneValidationError, validateSceneDoc } from '../scene/scene-validation.ts'
export type {
  BindableSceneRole,
  BrandConstraint,
  BrandConstraintAction,
  BrandConstraintKind,
  ExactStyleSceneRole,
  RoleStyleFor,
  RoleStyleSpec,
  RoleStyles,
  SemanticBinding,
  SemanticBindingChannel,
  SemanticSlots,
  StyleColors,
  StyleDescriptor,
  StyleInput,
  StyleReferenceResolution,
  StyleRegistrationOptions,
  StyleSpec,
} from '../scene/style-registry.ts'
// Style system — agents reach the library through this entry, so the style
// registry must be importable here too, not only from the main entry.
export {
  BINDABLE_ROLE_STYLE_PROPERTIES,
  BINDABLE_SCENE_ROLES,
  BRAND_CONSTRAINT_DESCRIPTORS,
  BRAND_CONSTRAINT_KINDS,
  EXACT_ROLE_STYLE_CONTRACT,
  EXACT_STYLE_SCENE_ROLES,
  getStyle,
  inferBackend,
  knownStyleDescriptors,
  knownStyles,
  ROLE_STYLE_PROPERTY_DESCRIPTORS,
  registerStyle,
  resolveStyleReference,
  resolveStyleStack,
  SEMANTIC_BINDING_CHANNELS,
  STYLE_COLOR_TOKEN_DESCRIPTORS,
  STYLE_SPEC_FIELD_DESCRIPTORS,
  STYLE_SPEC_FORMAT_VERSION,
  styleSpecJsonSchema,
  validateStyleSpec,
} from '../scene/style-registry.ts'
export { createExtensionIdentity } from '../shared/extension-identity.ts'
export type {
  AsciiRenderColorMode,
  ResolvedTerminalOutputPolicy,
  TerminalOutputPolicyInput,
} from '../terminal-contract.ts'
export { resolveTerminalOutputPolicy, TERMINAL_BOUNDED_PADDING_X, TERMINAL_DEFAULT_BOX_BORDER_PADDING, TERMINAL_DEFAULT_PADDING_X, TERMINAL_DEFAULT_PADDING_Y, TERMINAL_OUTPUT_POLICY_VERSION, TerminalOutputPolicyError } from '../terminal-contract.ts'

import { renderMermaidASCII as _ascii, renderMermaidASCIIWithReceipt as _asciiWithReceipt } from '../ascii/index.ts'
import { emitResolvedConfigDiagnostics } from '../render-config-diagnostics.ts'
import { receiptOf as _receiptOf, resolvedRenderExecutionPlanOf, resolveRenderRequestForExecution as _resolveRenderRequest } from '../render-contract.ts'
import type { RenderOptions } from '../types.ts'
import { collectActionRecords as collectRenderedActionRecords } from './analyze.ts'
import { isBuiltinFamilyId } from './family-registry.ts'
import { finishedFamilyLayout, FamilyLayoutError } from './family-layouts.ts'
import { GanttError } from '../gantt/types.ts'
import { MermaidFamilyDetectionError } from '../family-detection.ts'
import { LocatedParserError } from '../shared/syntax-error.ts'
import { frozenUncertifiedLayout } from '../layout/uncertified-layout.ts'
import { parseRegisteredMermaid as _parse } from './parse.ts'
import { prepareRenderInput } from './render-input.ts'
import { withRequestLocalCaches } from '../shared/request-local.ts'
import type { ParsedDiagram, RenderedLayout, ValidDiagram } from './types.ts'
import { buildRenderedRegions } from './rendered-regions.ts'

export function renderMermaidSVG(input: ParsedDiagram | string, opts: Parameters<typeof _svg>[1] = {}): string {
  return _svg(input, opts)
}
export function renderMermaidSVGWithReceipt(input: ParsedDiagram | string, opts: Parameters<typeof _svg>[1] = {}) {
  return _svgWithReceipt(input, opts)
}
export function renderMermaidASCII(input: ParsedDiagram | string, opts: Parameters<typeof _ascii>[1] = {}): string {
  return _ascii(input, opts)
}
export function renderMermaidASCIIWithReceipt(input: ParsedDiagram | string, opts: Parameters<typeof _ascii>[1] = {}) {
  return _asciiWithReceipt(input, opts)
}

export interface LayoutMermaidOptions extends RenderOptions {
  debug?: boolean
  regions?: boolean
  actions?: boolean
}

export type LayoutRenderOptions = LayoutMermaidOptions

export interface RenderedLayoutArtifact {
  layout: RenderedLayout
  receipt: import('../render-contract.ts').RenderRequestReceipt
}

/** Canonical layout transport for Code Mode and other receipt-aware adapters. */
export function layoutMermaidWithReceipt(input: ParsedDiagram | string, opts: LayoutRenderOptions = {}): RenderedLayoutArtifact {
  return withRequestLocalCaches(() => layoutWithReceipt(input, opts))
}

function layoutWithReceipt(input: ParsedDiagram | string, opts: LayoutRenderOptions): RenderedLayoutArtifact {
  const { debug, regions, actions, ...renderOptions } = opts
  const layoutOptions = { debug, regions, actions }
  const preparedInput = prepareRenderInput(input)
  const source = preparedInput.source
  const request = _resolveRenderRequest(source, renderOptions, 'layout', layoutOptions, preparedInput.resolutionOptions)
  emitResolvedConfigDiagnostics(request)
  // Flowchart and State draw their admitted canonical source, so regions and
  // actions come from that source's own parse, never the caller's object.
  const kind = preparedInput.resolutionOptions.expectedFamilyId
  const enriched = debug || regions || actions
  // A plain layout of a built-in family's source reads nothing from the typed
  // parse but the family the request already resolved (owner decision 104),
  // so it parses only to diagnose a layout that failed. Regions, actions and
  // debug read the parsed diagram, and an extension family's own parser
  // admits its source, so those parse first.
  const planned = resolvedRenderExecutionPlanOf(request).family.id
  const skipsParse = typeof input === 'string' && !enriched && isBuiltinFamilyId(planned)
  const fromSource = typeof input === 'string' ? !skipsParse : (kind === 'flowchart' || kind === 'state') && enriched
  const diagram = fromSource ? parsedSource(source) : typeof input === 'string' ? undefined : input
  const family = kind ?? diagram?.kind ?? planned as ParsedDiagram['kind']
  let finished: ReturnType<typeof finishedFamilyLayout>
  try {
    finished = finishedFamilyLayout({ kind: family }, request, { debug })
  } catch (error) {
    if (skipsParse && syntaxDiagnosable(error)) parsedSource(source)
    throw error
  }
  if (!finished) {
    if (skipsParse) parsedSource(source)
    throw new Error(`No public layout projection registered for Mermaid family "${family}"`)
  }
  const familyLayout = finished.layout
  // The layout's evidence, as the request that laid it out recorded it: the
  // same as this request's own when it laid the layout out.
  const requestReceipt = _receiptOf(request)
  const evidence = Object.freeze({
    ...requestReceipt,
    ...(finished.layoutOptimization ? { layoutOptimization: finished.layoutOptimization } : {}),
    ...(finished.layoutDecisions.length ? { layoutDecisions: finished.layoutDecisions } : {}),
  })
  // An uncertified drawn layout is recorded as a graphical receipt records it
  // (owner decision 63), asked or not.
  const uncertified = finished.uncertifiedLayout
  const receipt: import('../render-contract.ts').RenderRequestReceipt = uncertified ? Object.freeze({ ...evidence, uncertifiedLayout: frozenUncertifiedLayout(uncertified) }) : evidence
  return {
    layout: diagram ? enrichRenderedLayout(diagram, familyLayout, layoutOptions) : familyLayout,
    // The certificate is read when the receipt's field is (plan decision 45),
    // from what Basalt retained, never from the returned layout's writable
    // `paintCertification` (review R28-2).
    receipt: hasRetainedPaintCertification(familyLayout)
      ? withLazyReceiptCertification(receipt, () => retainedPaintCertification(familyLayout))
      : receipt,
  }
}

/** The typed parse of a layout's source: a source it rejects throws its
 * syntax errors, as the SVG call reports them. */
function parsedSource(source: string): ParsedDiagram {
  const parsed = _parse(source)
  if (!parsed.ok) throw new Error(parsed.error.map(error => error.message).join('; '))
  return parsed.value
}

/** Whether a failed layout may be reported as its source's syntax errors:
 * every link of its cause chain is a parser's rejection, an untyped Error or
 * the family hook's wrapper. A typed refusal (configuration, a work budget,
 * paint or layout certification, an engine invariant) passes unchanged. */
function syntaxDiagnosable(error: unknown): boolean {
  const seen = new Set<Error>()
  for (let link = error; link instanceof Error && !seen.has(link); link = link.cause) {
    seen.add(link)
    if (!(link instanceof FamilyLayoutError || link instanceof LocatedParserError || link instanceof GanttError || link instanceof MermaidFamilyDetectionError || Object.getPrototypeOf(link) === Error.prototype)) return false
  }
  return true
}

export function layoutMermaid(d: ParsedDiagram, opts: LayoutMermaidOptions = {}): RenderedLayout {
  // The receipt-aware adapter owns request admission and config diagnostics;
  // direct layout delegates so a second execution path cannot drift.
  return layoutMermaidWithReceipt(d, opts).layout
}

function enrichRenderedLayout(d: ParsedDiagram, layout: RenderedLayout, opts: LayoutMermaidOptions): RenderedLayout {
  const wantRegions = opts.debug || opts.regions
  const wantActions = opts.debug || opts.actions
  if (!wantRegions && !wantActions) return layout
  const next: RenderedLayout = { ...layout }
  if (wantRegions) next.regions = buildRenderedRegions(d, layout)
  if (wantActions) {
    const renderedIds = new Set<string>([...layout.nodes, ...layout.groups, ...layout.edges].map(element => element.id))
    next.actions = (d.body.kind === 'extension' || d.body.kind === 'preserved' ? [] : collectRenderedActionRecords(d as ValidDiagram)).filter(a => renderedIds.has(a.target)).map(a => ({ ...a, regionId: a.regionId ?? `node:${a.target}` }))
  }
  if (hasRetainedPaintCertification(layout)) retainRenderedPaintCertification(next, () => retainedPaintCertification(layout)!)
  return next
}


export type { C4Body, C4MutationOp, C4ValidDiagram } from './types.ts'
export type { C4Element, C4Boundary, C4Relationship, C4Variant, C4ElementInput, C4BoundaryInput, C4RelationshipInput, C4Style, C4Argument, C4ArgumentInput, C4Directive, C4Statement, C4Diagnostic, C4Direction, C4ElementKind, C4BoundaryKind, C4Shape } from '../c4/types.ts'

export { asPacket } from './types.ts'
export type { PacketBody, PacketMutationOp, PacketValidDiagram } from './types.ts'
export { asKanban } from './types.ts'
export type { KanbanBody, KanbanMutationOp, KanbanValidDiagram } from './types.ts'
export { asRequirement } from './types.ts'
export type { RequirementBody, RequirementMutationOp, RequirementValidDiagram } from './types.ts'
export { asTreemap } from './types.ts'
export type { TreemapBody, TreemapMutationOp, TreemapValidDiagram } from './types.ts'
export { asIshikawa } from './types.ts'
export type { IshikawaBody, IshikawaMutationOp, IshikawaValidDiagram } from './types.ts'
export { asBlock } from './types.ts'
export type { BlockBody, BlockMutationOp, BlockValidDiagram } from './types.ts'

export { asZenUML } from './types.ts'
export type { ZenUMLBody, ZenUMLMutationOp, ZenUMLValidDiagram, ZenUMLParticipant, ZenUMLStatement, ZenUMLBranch } from './types.ts'
export { asEventModeling } from './types.ts'
export type { EventModelingBody, EventModelingMutationOp, EventModelingValidDiagram, EventFrame, EventFrameType, EventData, EventSpecification } from './types.ts'

export { asSwimlane, asTreeview } from './types.ts'
export type { SwimlaneBody, SwimlaneMutationOp, SwimlaneValidDiagram, TreeviewBody, TreeviewNode, TreeviewMutationOp, TreeviewValidDiagram } from './types.ts'

export { asAgentflow } from './types.ts'
export type { AgentflowBody, AgentflowMutationOp, AgentflowValidDiagram } from './types.ts'

export { asUsecase } from './types.ts'
export type { UsecaseBody, UsecaseMutationOp, UsecaseValidDiagram } from './types.ts'

export { asWardley } from './types.ts'
export type { WardleyBody, WardleyMutationOp, WardleyValidDiagram } from './types.ts'

export { asVenn } from './types.ts'
export type { VennBody, VennMutationOp, VennValidDiagram } from './types.ts'

export { asCynefin } from './types.ts'
export type { CynefinBody, CynefinMutationOp, CynefinValidDiagram } from './types.ts'

export { asRailroad } from './types.ts'
export type { RailroadBody, RailroadMutationOp, RailroadValidDiagram, RailroadNode, RailroadRule, RailroadNotation } from './types.ts'
