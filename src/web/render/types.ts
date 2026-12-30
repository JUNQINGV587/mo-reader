// #196 共享 WebGL2 渲染层:共享类型。
// 架构约束见 docs/adr/0002-webgl2-only-rendering.md;术语见同目录 GLOSSARY.md。
// 本目录不得 import react/vue;不得提供 DOM 回退或 Canvas2D 降级(严格支持面)。

import type { Primitives } from './primitives'
import type { TextureCache } from './texture-cache'

/** 错误页原因(ADR-0002:无 WebGL2 或上下文恢复失败 → 明确错误页,不降级)。 */
export type RenderErrorReason = 'webgl2-unavailable' | 'context-lost-unrecoverable'

/** 渲染器生命周期状态。 */
export type RendererStatus =
  | 'idle'           // 未挂载
  | 'ready'          // WebGL2 可用,按调度器排帧
  | 'context-lost'   // 上下文丢失,等待恢复
  | 'unrecoverable'  // 丢失后超时未恢复 → 错误页
  | 'no-webgl2'      // WebGL2 不可用 → 错误页
  | 'destroyed'      // 已销毁

/** RGBA 颜色:0..255 整数通道(与 readPixels 的字节值同域,便于像素断言)。 */
export type RGBA = [number, number, number, number]

/** 输入事件:DOM 事件经坐标映射为画布逻辑坐标(CSS px,左上原点)后分发。 */
export type RenderInputEvent =
  | {
      type: 'pointerdown' | 'pointermove' | 'pointerup'
      x: number
      y: number
      pointerId: number
      button: number
      /** #202a 指针设备类型(input.ts 从原生 PointerEvent.pointerType 映射;非 mouse/touch/pen 回落 'mouse')。 */
      pointerType?: 'mouse' | 'touch' | 'pen'
    }
  | { type: 'touchstart' | 'touchmove' | 'touchend'; x: number; y: number; touchCount: number }
  | { type: 'wheel'; x: number; y: number; deltaX: number; deltaY: number }
  | { type: 'keydown'; key: string; x: number; y: number; shiftKey?: boolean }

/** 场景环境:每帧重建(width/height/dpr/draw 随帧与上下文代更新);cache 与 requestFrame 是稳定引用。 */
export interface SceneEnv {
  /** 逻辑宽度(CSS px)。 */
  readonly width: number
  /** 逻辑高度(CSS px)。 */
  readonly height: number
  /** 设备像素比。 */
  readonly dpr: number
  /** GL MAX_TEXTURE_SIZE(图集分页/上限用;缺省按 4096 处理)。 */
  readonly maxTextureSize?: number
  /** 基础图元绘制器(实心矩形/圆角矩形/线/纹理 quad/裁剪/变换/透明度)。 */
  readonly draw: Primitives
  /** 共享纹理缓存:同一 key+url 只加载、每代上下文只上传一次。 */
  readonly cache: TextureCache
  /** 请求重画一帧(静态场景收到输入或异步资源就绪后调用)。 */
  requestFrame(): void
}

/** 可渲染场景:由共享渲染器统一挂载/卸载/切换,同一时刻只有一个活动场景。 */
export interface RenderScene {
  readonly id: string
  /** 挂载:可异步(如加载纹理);返回 Promise 时完成后渲染器自动请求一帧。 */
  mount?(env: SceneEnv): void | Promise<void>
  /** 卸载:释放场景自有资源(共享纹理缓存由渲染器持有,不在此释放)。 */
  unmount?(): void
  /** 每帧回调:dtMs 为 rAF 时间差(启动/恢复后首帧为 0,钳制在 0..250)。 */
  draw(env: SceneEnv, dtMs: number): void
  /** 动画期间返回 true:调度器连续排帧;返回 false 且无待决请求 → 自停(静态不重绘)。 */
  isAnimating?(): boolean
  /** 输入分发:指针/触摸/滚轮/键盘(已映射为逻辑坐标)。 */
  onInput?(ev: RenderInputEvent): void
  /**
   * 是否阻止该输入的默认行为(如画布内 Tab 焦点移动不应把焦点带出画布)。
   * 缺省不阻止;返回 true 时 input 层对同一事件 preventDefault。
   */
  onInputPrevent?(ev: RenderInputEvent): boolean
}

/** 渲染器对外状态快照(测试与观测用)。 */
export interface RendererState {
  status: RendererStatus
  /** WebGL2 上下文是否成功取得。 */
  webgl2: boolean
  /** 当前是否处于上下文丢失态。 */
  glLost: boolean
  /** 上下文代:初次取得为 1,每次恢复重建 +1(用于断言「上下文只创建一次/恢复后重建」)。 */
  contextGeneration: number
  dpr: number
  frameCount: number
  activeScene: string | null
  /** 画布 backing 尺寸(设备像素)。 */
  canvasWidth: number
  canvasHeight: number
  errorReason: RenderErrorReason | null
}
