// 共享 WebGL2 渲染层公共导出(唯一共享渲染层)。
// 架构:docs/adr/0002-webgl2-only-rendering.md;术语:同目录 GLOSSARY.md。

export { createRenderer } from './renderer'
export type { RendererOptions, SharedRenderer } from './renderer'
export { FrameScheduler } from './scheduler'
export type { SchedulerHooks, SchedulerConfig } from './scheduler'
export { TextureCache } from './texture-cache'
export type { TextureEntry, TextureCacheStats } from './texture-cache'
export { Primitives } from './primitives'
export { attachInput } from './input'
export type { InputTarget } from './input'
export { showErrorPage, clearErrorPage } from './error-page'
export {
  SemanticDomLayer,
  SEMANTIC_CONTAINER_ID,
  SEMANTIC_ID_ATTR,
  FOCUSED_ATTR,
} from './semantic-dom'
export type { SemanticDomOptions } from './semantic-dom'
export { mapClientToLogical } from './coords'
export type { ClientRectLike, LogicalPoint } from './coords'
export { FontManager, fontSpec, SYSTEM_FONT_STACK } from './text-fonts'
export type { FontMetrics } from './text-fonts'
export {
  GlyphAtlas,
  packShelf,
  glyphKey,
  buildTextQuads,
  ATLAS_PAD,
  ATLAS_WIDTH,
  ATLAS_MAX_HEIGHT,
  ATLAS_MAX_SIZE,
  MISSING_SENTINEL,
} from './text-atlas'
export type {
  AtlasPackInput,
  AtlasPackCell,
  AtlasPackResult,
  GlyphQuadMetrics,
  TextQuadFontMetrics,
  TextQuadOptions,
  AtlasGlyph,
  AtlasBuildResult,
} from './text-atlas'
export { TextScene } from './text-scene'
export type { TextSceneConfig, TextThemeConfig, TextAlign } from './text-scene'
export {
  mat3Identity,
  mat3Multiply,
  mat3Translate,
  mat3Scale,
  mat3Rotate,
  mat3ProjectToClip,
  mat3ToGLArray,
} from './mat3'
export type { Mat3 } from './mat3'
export type {
  RenderScene,
  SceneEnv,
  RenderInputEvent,
  RenderErrorReason,
  RendererStatus,
  RendererState,
  RGBA,
} from './types'
export {
  NativeInputLayer,
  nativeFieldDomId,
  effectiveFieldHeight,
  nativeFieldStyle,
  nativeSelectStyle,
  clampSelectionIndices,
  shouldAdoptExternalValue,
  optionsKey,
  diffNativeFields,
} from './native-input'
export type {
  NativeFieldKind,
  NativeFieldOption,
  NativeFieldSpec,
  NativeFieldType,
  NativeFieldEventRecord,
  NativeFieldEventHandler,
  NativeInputLayerOptions,
} from './native-input'
