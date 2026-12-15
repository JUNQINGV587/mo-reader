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
export { mapClientToLogical } from './coords'
export type { ClientRectLike, LogicalPoint } from './coords'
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
