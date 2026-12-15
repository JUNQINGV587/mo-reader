// 错误页(ADR-0002 严格支持面):WebGL2 不可用、或上下文丢失后超时未恢复时,
// 显示唯一可见视图 = 明确错误页。不做 DOM 内容回退、不切 Canvas2D、不降质降帧。

import type { RenderErrorReason } from './types'

const REASON_TEXT: Record<RenderErrorReason, string> = {
  'webgl2-unavailable': '当前浏览器不支持 WebGL2,渲染器无法启动。',
  'context-lost-unrecoverable': 'WebGL 上下文丢失且未能恢复。',
}

/** 在宿主内显示错误页(先清旧错误页);返回错误页元素。 */
export function showErrorPage(host: HTMLElement, reason: RenderErrorReason): HTMLElement {
  clearErrorPage(host)
  const el = document.createElement('div')
  el.setAttribute('data-testid', 'render-error-page')
  el.setAttribute('data-render-error', reason)
  el.setAttribute('role', 'alert')
  el.style.cssText =
    'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
    'gap:12px;background:#12161d;color:#e6e9ef;font:16px/1.6 system-ui,sans-serif;text-align:center;' +
    'padding:24px;z-index:10;'
  const title = document.createElement('p')
  title.style.cssText = 'margin:0;font-size:20px;font-weight:600;'
  title.textContent = '渲染不可用'
  const detail = document.createElement('p')
  detail.style.cssText = 'margin:0;max-width:40em;opacity:0.85;'
  detail.textContent = REASON_TEXT[reason]
  el.append(title, detail)
  host.appendChild(el)
  return el
}

/** 移除宿主内的错误页(若存在)。 */
export function clearErrorPage(host: HTMLElement): void {
  host.querySelector('[data-testid="render-error-page"]')?.remove()
}
