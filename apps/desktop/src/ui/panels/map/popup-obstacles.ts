import type { PopupBounds } from './popup-position'

const panelGap = 6

/** 面板改变时才更新遮挡区域，拖动地图和浮动窗口时复用测得的布局。 */
export function observePopupObstacles(viewport: HTMLElement, onChange: (bounds: PopupBounds[]) => void) {
  const workspace = viewport.closest('.workspace--2d')
  if (!workspace) return () => {}

  const panels = workspace.querySelectorAll<HTMLElement>(':scope > .dock-window, :scope > .workspace-toolrail')
  const cache = new Map<Element, { geometry: string; bounds: PopupBounds }>()
  let origin: DOMRect | undefined
  let frame: number | undefined
  const measure = () => {
    origin ??= viewport.getBoundingClientRect()
    const bounds: PopupBounds[] = []
    for (const panel of panels) {
      if (panel.getAttribute('aria-hidden') === 'true') continue
      const { left, top, right, bottom, width, height, transform } = panel.style
      const geometry = [panel.className, left, top, right, bottom, width, height].join(' ')
      const translation = transform ? new DOMMatrixReadOnly(transform) : undefined
      const dx = translation?.m41 ?? 0, dy = translation?.m42 ?? 0
      let cached = cache.get(panel)
      if (cached?.geometry !== geometry) {
        const rect = panel.getBoundingClientRect()
        if (!rect.width || !rect.height) continue
        cached = {
          geometry,
          bounds: {
            left: rect.left - origin.left - dx - panelGap,
            top: rect.top - origin.top - dy - panelGap,
            right: rect.right - origin.left - dx + panelGap,
            bottom: rect.bottom - origin.top - dy + panelGap
          }
        }
        cache.set(panel, cached)
      }
      const box = cached.bounds
      bounds.push(dx || dy ? { left: box.left + dx, top: box.top + dy, right: box.right + dx, bottom: box.bottom + dy } : box)
    }
    onChange(bounds)
  }
  const schedule = () => {
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => { frame = undefined; measure() })
  }

  const resize = new ResizeObserver(entries => {
    for (const { target } of entries) {
      if (target === viewport) { origin = undefined; cache.clear() }
      else cache.delete(target)
    }
    schedule()
  })
  const changes = new MutationObserver(schedule)
  resize.observe(viewport)
  for (const panel of panels) {
    resize.observe(panel)
    changes.observe(panel, { attributes: true, attributeFilter: ['aria-hidden', 'class', 'style'] })
  }
  measure()

  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    resize.disconnect()
    changes.disconnect()
  }
}
