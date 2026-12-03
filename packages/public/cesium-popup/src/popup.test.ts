import { afterEach, describe, expect, it, vi } from 'vitest'
import { Cartesian3 } from 'cesium'
import type { Viewer } from 'cesium'
import { Popup } from './index'

const pixel = vi.hoisted(() => ({ x: 30, y: 40 }))
vi.mock('cesium', async original => ({ ...await original<typeof import('cesium')>(), SceneTransforms: { worldToWindowCoordinates: () => pixel } }))
// 极简的 DOM 环境：特意不提供 innerHTML，用来发现 HTML 注入问题。
class Element {
  style: Record<string, unknown> = {}
  children: Element[] = []
  textContent = ''
  removed = false
  setAttribute(): void {}
  addEventListener(): void {}
  append(...elements: Element[]): void { this.children.push(...elements) }
  replaceChildren(): void { this.children = []; this.textContent = '' }
  getBoundingClientRect = vi.fn(() => ({ width: 64, height: 36 }))
  remove(): void { this.removed = true }
}
afterEach(() => vi.unstubAllGlobals())
function setup() {
  vi.stubGlobal('HTMLElement', Element)
  vi.stubGlobal('document', { createElement: () => new Element() })
  pixel.x = 30; pixel.y = 40
  const disconnect = vi.fn(), remove = vi.fn()
  let resize!: ResizeObserverCallback, render!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resize = callback }
    observe(): void {}
    disconnect = disconnect
  })
  const container = new Element()
  const readWidth = vi.fn(() => 100), readHeight = vi.fn(() => 100)
  const canvas = { get clientWidth() { return readWidth() }, get clientHeight() { return readHeight() } }
  const viewer = {
    container, canvas, camera: { positionWC: Cartesian3.ZERO, directionWC: Cartesian3.UNIT_X },
    scene: { postRender: { addEventListener: (callback: () => void) => { render = callback; return remove } }, requestRender: vi.fn() }
  } as unknown as Viewer
  const popup = new Popup(viewer), element = container.children[0]
  return { popup, element, body: element.children[1], remove, disconnect, render, resize, canvas, readWidth, readHeight, context: { position: new Cartesian3(1,0,0), properties: { name: '<img src=x onerror=alert(1)>' } } }
}
describe('popup content and asynchronous lifecycle', () => {
  it('treats field values as text and removes the DOM and render listener', async () => {
    const s = setup()
    await s.popup.open(s.context, { fields: [{ field: 'name' }] })
    expect(s.body.children[1].children[1].textContent).toBe(s.context.properties.name)
    expect(s.element.style.display).toBe('block')
    s.popup.destroy(); s.popup.destroy()
    expect(s.remove).toHaveBeenCalledOnce(); expect(s.element.removed).toBe(true)
    expect(s.disconnect).toHaveBeenCalledOnce()
  })
  it('keeps the popup in view using compositor offsets and cached sizes', async () => {
    const s = setup()
    await s.popup.open(s.context, 'point')
    expect(s.element.style.transform).toBe('translate3d(12px, 52px, 0)')
    pixel.x = 99; pixel.y = 2
    s.render()
    expect(s.element.style.transform).toBe('translate3d(24px, 16px, 0)')
    expect(s.element.getBoundingClientRect).toHaveBeenCalledOnce()
    expect(s.readWidth).toHaveBeenCalledOnce()
    expect(s.readHeight).toHaveBeenCalledOnce()
    pixel.x = 102
    s.render()
    expect(s.element.style.display).toBe('none')
    s.resize([{ target: s.canvas, contentRect: { width: 140, height: 100 } }] as unknown as ResizeObserverEntry[], {} as ResizeObserver)
    expect(s.element.style.display).toBe('block')
    expect(s.element.style.transform).toBe('translate3d(64px, 16px, 0)')
    s.popup.destroy()
  })
  it('does not reopen after closing an unresolved callback', async () => {
    const s = setup(); let resolve!: (text: string) => void
    const pending = s.popup.open(s.context, () => new Promise<string>(done => { resolve = done }))
    s.popup.close(); resolve('late'); await pending
    expect(s.element.style.display).toBe('none'); expect(s.body.textContent).toBe('')
  })
  it('discards stale content when another object is opened', async () => {
    const s = setup(); let resolve!: (text: string) => void
    const pending = s.popup.open(s.context, () => new Promise<string>(done => { resolve = done }))
    await s.popup.open(s.context, 'current'); resolve('old'); await pending
    expect(s.body.textContent).toBe('current'); s.popup.destroy()
  })
})
