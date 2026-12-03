import { Cartesian2, Cartesian3, SceneTransforms } from 'cesium'
import type { Viewer } from 'cesium'

export interface PopupContext {
  position: Cartesian3
  properties: Record<string, unknown>
  title?: string
}
export interface PopupFields {
  title?: string
  titleField?: string
  fields: Array<{ field: string; label?: string }>
}
export type PopupValue = string | HTMLElement | PopupFields
export type PopupContent = PopupValue | ((context: PopupContext) => PopupValue | Promise<PopupValue>)

/** 锚定在世界坐标上的弹窗。字符串和属性内容一律按纯文本渲染。 */
export class Popup {
  private readonly element: HTMLElement
  private readonly body: HTMLElement
  private readonly removePostRender: () => void
  private readonly resize: ResizeObserver
  private readonly pixel = new Cartesian2()
  private readonly cameraOffset = new Cartesian3()
  private viewport: { width: number; height: number }
  private popupSize = { width: 0, height: 0 }
  private above: boolean | undefined
  private context?: PopupContext
  private revision = 0
  private destroyed = false

  constructor(private readonly viewer: Viewer) {
    this.element = document.createElement('aside')
    this.element.className = 'cesium-feature-popup'
    this.element.setAttribute('role', 'dialog')
    this.element.setAttribute('aria-label', '对象属性')
    Object.assign(this.element.style, {
      position: 'absolute', zIndex: '20', top: '0', left: '0', boxSizing: 'border-box',
      width: 'min(260px, calc(100% - 24px))', maxHeight: 'min(320px, calc(100% - 24px))', overflow: 'auto',
      padding: '14px', borderRadius: '6px', overflowWrap: 'anywhere',
      background: 'var(--cesium-popup-background, var(--color-surface, #fff))',
      color: 'var(--cesium-popup-text, var(--color-text-primary, #17212e))',
      boxShadow: '0 4px 24px #0004', font: '13px/1.6 system-ui', display: 'none'
    })
    this.body = document.createElement('div')
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = '×'
    close.setAttribute('aria-label', '关闭属性弹窗')
    Object.assign(close.style, { float: 'right', border: '0', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: '18px' })
    close.addEventListener('click', () => this.close())
    this.element.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      this.close()
    })
    this.element.append(close, this.body)
    viewer.container.append(this.element)
    this.viewport = { width: viewer.canvas.clientWidth, height: viewer.canvas.clientHeight }
    this.resize = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target === viewer.canvas) this.viewport = { width: entry.contentRect.width, height: entry.contentRect.height }
        else {
          const box = entry.borderBoxSize?.[0]
          if (box?.inlineSize && box.blockSize) this.popupSize = { width: box.inlineSize, height: box.blockSize }
        }
      }
      this.updatePosition()
    })
    this.resize.observe(viewer.canvas)
    this.resize.observe(this.element, { box: 'border-box' })
    this.removePostRender = viewer.scene.postRender.addEventListener(() => this.updatePosition())
  }

  async open(context: PopupContext, content: PopupContent): Promise<void> {
    if (this.destroyed) throw new Error('Popup 已销毁')
    const revision = ++this.revision
    this.context = undefined
    this.hide()
    const value = typeof content === 'function' ? await content(context) : content
    if (this.destroyed || revision !== this.revision) return
    this.context = context
    this.body.replaceChildren()
    if (typeof value === 'string') this.body.textContent = value
    else if (value instanceof HTMLElement) this.body.append(value)
    else {
      const title = document.createElement('strong')
      title.textContent = value.title ?? (value.titleField ? formatPopupValue(context.properties[value.titleField]) : context.title ?? '')
      const fields = document.createElement('dl')
      for (const field of value.fields) {
        const term = document.createElement('dt'), description = document.createElement('dd')
        term.textContent = field.label ?? field.field
        description.textContent = formatPopupValue(context.properties[field.field])
        description.style.margin = '0 0 8px'
        fields.append(term, description)
      }
      this.body.append(title, fields)
    }
    this.element.style.display = 'block'
    const { width, height } = this.element.getBoundingClientRect()
    this.popupSize = { width, height }
    this.above = undefined
    this.updatePosition()
    this.viewer.scene.requestRender()
  }

  close(): void {
    this.revision++
    this.context = undefined
    this.hide()
  }

  destroy(): void {
    if (this.destroyed) return
    this.close()
    this.destroyed = true
    this.removePostRender()
    this.resize.disconnect()
    this.element.remove()
  }

  private hide(): void {
    if (this.element.style.display === 'none') return
    const focus = document.activeElement
    if (focus && this.element.contains(focus)) {
      const canvas = this.viewer.canvas
      if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = -1
      canvas.focus({ preventScroll: true })
    }
    this.element.style.display = 'none'
  }

  private updatePosition(): void {
    if (!this.context || this.destroyed) return
    const camera = this.viewer.camera
    const offset = Cartesian3.subtract(this.context.position, camera.positionWC, this.cameraOffset)
    const pixel = SceneTransforms.worldToWindowCoordinates(this.viewer.scene, this.context.position, this.pixel)
    const { width, height } = this.viewport
    if (!pixel || Cartesian3.dot(offset, camera.directionWC) <= 0 || pixel.x < 0 || pixel.y < 0 || pixel.x > width || pixel.y > height) {
      this.hide()
      return
    }
    const margin = 12, gap = 14
    const { width: popupWidth, height: popupHeight } = this.popupSize
    if (width <= margin * 2 || height <= margin * 2) { this.hide(); return }
    if (this.above === undefined) this.above = pixel.y - popupHeight - gap >= margin
    const left = Math.max(margin, Math.min(pixel.x - popupWidth / 2, width - popupWidth - margin))
    const preferredTop = this.above ? pixel.y - popupHeight - gap : pixel.y + gap
    const top = Math.max(margin, Math.min(preferredTop, height - popupHeight - margin))
    const transform = `translate3d(${Math.round(left * 100) / 100}px, ${Math.round(top * 100) / 100}px, 0)`
    if (this.element.style.transform !== transform) this.element.style.transform = transform
    if (this.element.style.display !== 'block') this.element.style.display = 'block'
  }
}

export function formatPopupValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}
