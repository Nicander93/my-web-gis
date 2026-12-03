import { OlDocumentRuntime, toOlLayerStyle } from '@desktop-webgis/ol-scene-runtime'
import { buildLegendItems } from '@desktop-webgis/ol-style'
import { buildCartographyLegendItems } from '@desktop-webgis/ol-style/cartography-model'
import { bindSceneRuntime, SceneController } from '@desktop-webgis/scene-core'
import {
  getSceneCartography,
  type PopupField,
  type SceneColor,
  type SceneDocument,
  type SceneNode
} from '@desktop-webgis/scene-schema'
import Overlay from 'ol/Overlay'
import { defaults as defaultControls, FullScreen, MousePosition, ScaleLine } from 'ol/control.js'
import { loadViewerDocument } from './scene-document'
import { createSceneStatus } from './scene-status'
import { createViewerSelection } from './selection'
import 'ol/ol.css'
import './style.css'

interface RuntimeConfig {
  credentials?: Record<string, string>
}

const mapTarget = requireElement<HTMLElement>('map')
const titleElement = requireElement<HTMLElement>('scene-title')
const descriptionElement = requireElement<HTMLElement>('scene-description')
const layerPanel = requireElement<HTMLElement>('layer-panel')
const layerList = requireElement<HTMLElement>('layer-list')
const legendPanel = requireElement<HTMLElement>('legend-panel')
const legendList = requireElement<HTMLElement>('legend-list')
const popupElement = requireElement<HTMLElement>('popup')
const popupTitle = requireElement<HTMLElement>('popup-title')
const popupFields = requireElement<HTMLElement>('popup-fields')
const popupClose = requireElement<HTMLButtonElement>('popup-close')
const statusElement = requireElement<HTMLElement>('scene-status-panel')
const retry = requireElement<HTMLButtonElement>('retry-scene')
const showStatus = createSceneStatus(statusElement, requireElement('scene-status'), retry)
retry.addEventListener('click', () => location.reload())

type MapNode = Extract<SceneNode, { type: 'tile' | 'vector' }>
type VectorNode = Extract<SceneNode, { type: 'vector' }>
let sceneController: SceneController

function mapNodes(document: SceneDocument): MapNode[] {
  return document.nodes.filter((node): node is MapNode => node.type === 'tile' || node.type === 'vector')
}

void start()

async function start(): Promise<void> {
  const startup = new AbortController()
  const darkMode = matchMedia('(prefers-color-scheme: dark)')
  let colorScheme: 'light' | 'dark' | 'system' = 'system'
  function syncColorScheme(): void {
    const resolved = colorScheme === 'system' ? darkMode.matches ? 'dark' : 'light' : colorScheme
    document.documentElement.dataset.colorScheme = resolved
    document.documentElement.style.colorScheme = resolved
  }
  syncColorScheme()
  darkMode.addEventListener('change', syncColorScheme, { signal: startup.signal })
  window.addEventListener('pagehide', event => { if (!event.persisted) startup.abort() })
  let documentReady = false
  try {
    const sceneUrl = new URL(new URLSearchParams(window.location.search).get('scene') ?? './scene.json', document.baseURI).href
    const scene = await loadViewerDocument(sceneUrl, fetch, startup.signal)
    startup.signal.throwIfAborted()
    documentReady = true

    document.title = scene.title
    titleElement.textContent = scene.title
    descriptionElement.textContent = scene.description ?? ''
    descriptionElement.hidden = !scene.description

    applyTheme(scene)
    colorScheme = scene.theme?.colorScheme ?? 'system'
    syncColorScheme()
    const active = scene.views[scene.activeView]
    const view2D = active.type === '2d' ? scene.activeView : Object.entries(scene.views).find(([, view]) => view.type === '2d')?.[0]
    const view3D = active.type === '3d' ? scene.activeView : Object.entries(scene.views).find(([, view]) => view.type === '3d')?.[0]
    const mode = new URLSearchParams(window.location.search).get('mode')
    if (view3D && (!view2D || (mode !== '2d' && (mode === '3d' || active.type === '3d')))) {
      if (view2D) enableViewSwitch('2d')
      showStatus('正在准备三维视图…', 'loading')
      const { renderViewer3D } = await import('./viewer-3d')
      startup.signal.throwIfAborted()
      await renderViewer3D(scene, sceneUrl, view3D, showStatus, startup.signal)
      return
    }
    if (!view2D) throw new Error('场景没有二维视图')
    if (view3D) enableViewSwitch('3d')
    showStatus('正在准备二维视图…', 'loading')
    mapTarget.setAttribute('aria-label', '二维地图场景')
    const runtimeConfig = await loadRuntimeConfig(startup.signal)
    startup.signal.throwIfAborted()
    sceneController = new SceneController(scene)
    const renderer = requireElement<HTMLSelectElement>('vector-renderer')
    renderer.value = new URLSearchParams(location.search).get('renderer') === 'webgl' ? 'webgl' : 'canvas'
    renderer.addEventListener('change', () => {
      const url = new URL(location.href)
      url.searchParams.set('renderer', renderer.value)
      location.assign(url.href)
    })
    const runtime = new OlDocumentRuntime({
      target: mapTarget,
      viewId: view2D,
      vectorRenderer: renderer.value === 'webgl' ? 'webgl' : 'canvas',
      credentials: runtimeConfig.credentials
    })
    let selection: ReturnType<typeof createViewerSelection> | undefined
    const binding = bindSceneRuntime(sceneController, runtime)
    startup.signal.addEventListener('abort', () => { binding.dispose(); selection?.dispose(); runtime.destroy(); sceneController.dispose() }, { once: true })
    const synchronized = await binding.settled()
    startup.signal.throwIfAborted()
    if (synchronized.status === 'error') throw synchronized.error
    const map = runtime.getNativeMap()
    selection = createViewerSelection(runtime)
    const widgets = scene.widgets ?? {}
    defaultControls({ zoom: widgets.zoom ?? true, rotate: false, attribution: true }).forEach(control => map.addControl(control))
    if (widgets.scaleLine) map.addControl(new ScaleLine())
    if (widgets.fullscreen) map.addControl(new FullScreen())
    if (widgets.mousePosition) map.addControl(new MousePosition())
    const popupOverlay = new Overlay({
      element: popupElement,
      positioning: 'top-left',
      stopEvent: true
    })
    map.addOverlay(popupOverlay)
    mapTarget.tabIndex = -1
    const popupNodes = scene.nodes.filter((node): node is VectorNode => node.type === 'vector' && !!node.interaction?.popup)
    let popupLayerId: string | undefined
    let popupMotion: Animation | undefined
    let popupSize: { width: number; height: number } | undefined
    let popupAbove = true

    function animatePopup(open: boolean): void {
      const style = getComputedStyle(popupElement)
      const from = popupElement.hidden ? 0 : Number(style.opacity)
      const token = style.getPropertyValue(open ? '--motion-enter' : '--motion-exit').trim()
      const duration = Number.parseFloat(token) * (token.endsWith('ms') ? 1 : 1000)
      const easing = style.getPropertyValue('--motion-ease').trim()
      popupMotion?.cancel()
      popupMotion = undefined
      popupElement.inert = !open
      if (open) popupElement.hidden = false
      function finish() {
        if (!open) {
          popupElement.hidden = true
          popupOverlay.setPosition(undefined)
        }
      }
      const to = open ? 1 : 0
      if (!duration || from === to) { finish(); return }
      const motion = popupElement.animate([{ opacity: from }, { opacity: to }], { duration, easing, fill: 'forwards' })
      popupMotion = motion
      void motion.finished.then(() => {
        if (popupMotion !== motion) return
        finish()
        popupMotion = undefined
        motion.cancel()
      }, () => {})
    }

    function closePopup() {
      if (!popupLayerId) return
      popupLayerId = undefined
      if (popupElement.contains(document.activeElement)) mapTarget.focus({ preventScroll: true })
      animatePopup(false)
    }

    function positionPopup(pixel: number[], chooseSide = false) {
      const size = map.getSize()
      if (!size || !popupSize) return
      const [x, y] = pixel, [width, height] = size
      const { width: popupWidth, height: popupHeight } = popupSize
      const margin = 12, gap = 14
      const above = y - popupHeight - gap
      if (chooseSide) popupAbove = above >= margin
      const preferredTop = popupAbove ? above : y + gap
      const left = Math.max(margin, Math.min(x - popupWidth / 2, width - popupWidth - margin))
      const top = Math.max(margin, Math.min(preferredTop, height - popupHeight - margin))
      // 调整弹窗位置，保持地图和被点选对象在原来的位置。
      const visible = x >= 0 && x <= width && y >= 0 && y <= height
      const edge = !visible ? '' : top >= y ? 'top' : top + popupHeight <= y ? 'bottom' : ''
      if (popupElement.dataset.anchorEdge !== edge) popupElement.dataset.anchorEdge = edge
      if (edge) {
        const anchor = `${Math.round(Math.max(12, Math.min(x - left, popupWidth - 12)))}px`
        if (popupElement.style.getPropertyValue('--popup-anchor-x') !== anchor) popupElement.style.setProperty('--popup-anchor-x', anchor)
        const anchorY = edge === 'top' ? '0px' : `${Math.round(popupHeight)}px`
        if (popupElement.style.getPropertyValue('--popup-anchor-y') !== anchorY) popupElement.style.setProperty('--popup-anchor-y', anchorY)
      }
      const dx = Math.round((left - x) * 100) / 100, dy = Math.round((top - y) * 100) / 100
      const offset = popupOverlay.getOffset()
      if (offset[0] !== dx || offset[1] !== dy) popupOverlay.setOffset([dx, dy])
    }

    function alignPopup(settled = false) {
      const coordinate = popupOverlay.getPosition()
      const size = map.getSize()
      if (!coordinate || !size) return
      const pixel = map.getPixelFromCoordinate(coordinate)
      if (!pixel) return
      const [x, y] = pixel
      if (settled && (x < 0 || x > size[0] || y < 0 || y > size[1])) closePopup()
      else positionPopup(pixel, settled)
    }

    const popupResize = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize?.[0]
      if (!box?.inlineSize || !box.blockSize) return
      popupSize = { width: box.inlineSize, height: box.blockSize }
      alignPopup()
    })
    popupResize.observe(popupElement, { box: 'border-box' })

    map.on('singleclick', event => {
      const hit = map.forEachFeatureAtPixel(event.pixel, (feature, layer) => {
        const node = popupNodes.find(node => runtime.getLayer(node.id) === layer)
        return node ? { node, properties: feature.getProperties() } : undefined
      })
      if (!hit) { closePopup(); return }
      const opening = !popupLayerId
      popupLayerId = hit.node.id
      showPopup(hit.node, hit.properties)
      popupOverlay.setPosition(event.coordinate)
      if (opening) animatePopup(true)
      const { width, height } = popupElement.getBoundingClientRect()
      popupSize = { width, height }
      positionPopup(event.pixel, true)
    })
    map.on('postrender', () => alignPopup())
    map.on('moveend', () => alignPopup(true))
    map.on('change:size', () => {
      if (popupLayerId) map.once('postrender', () => alignPopup(true))
    })

    popupClose.addEventListener('click', closePopup, { signal: startup.signal })
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat || !popupLayerId) return
      event.preventDefault()
      closePopup()
    }, { signal: startup.signal })
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
    reducedMotion.addEventListener('change', () => {
      if (reducedMotion.matches && popupMotion) animatePopup(Boolean(popupLayerId))
    }, { signal: startup.signal })
    startup.signal.addEventListener('abort', () => {
      popupResize.disconnect()
      popupMotion?.cancel()
    }, { once: true })

    renderLayerSwitcher(scene, (id, visible) => {
      try { sceneController.setNodeVisible(id, visible) }
      catch (error) { showError(String(error)); return }
      void binding.settled().then(state => {
        if (state.status === 'error') showError(String(state.error))
        if (state.status === 'ready') {
          selection?.refresh()
          const layer = popupLayerId ? runtime.getLayer(popupLayerId) : undefined
          if (popupLayerId && !map.getLayerGroup().getLayerStatesArray().some(item => item.layer === layer && item.visible)) closePopup()
          refreshRuntimeStatus()
        }
      })
    })
    renderLegend(scene)
    function refreshRuntimeStatus() {
      const issues = runtime.getIssues()
      const text = issues.length ? issues.map(issue => `${issue.path}: ${issue.message}`).join('\n') : renderer.value === 'webgl' ? '场景已加载 · WebGL' : '场景已加载'
      showStatus(text, issues.length ? 'warning' : 'ready')
    }
    refreshRuntimeStatus()
    renderer.closest('label')?.removeAttribute('hidden')
    map.getViewport().addEventListener('webglcontextlost', () => {
      // 在图层登记回退诊断后更新界面，平移和缩放期间无需逐帧读取诊断。
      queueMicrotask(() => { if (!startup.signal.aborted) refreshRuntimeStatus() })
    }, { capture: true, signal: startup.signal })
  } catch (error) {
    if (startup.signal.aborted) return
    startup.abort()
    if (!documentReady) titleElement.textContent = '场景未能打开'
    showStatus(error instanceof Error ? error.message : String(error), 'error', true)
  } finally {
    mapTarget.removeAttribute('aria-busy')
  }
}

function enableViewSwitch(mode: '2d' | '3d'): void {
  const link = requireElement<HTMLAnchorElement>('switch-view')
  const url = new URL(location.href)
  url.searchParams.set('mode', mode)
  link.href = url.href
  link.textContent = mode === '2d' ? '查看二维地图' : '查看三维场景'
  link.hidden = false
}

async function loadRuntimeConfig(signal: AbortSignal): Promise<RuntimeConfig> {
  try {
    const response = await fetch('./runtime-config.json', { signal })
    if (!response.ok) return {}
    const value = (await response.json()) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const credentials = (value as Record<string, unknown>).credentials
    if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) return {}
    return {
      credentials: Object.fromEntries(
        Object.entries(credentials).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      )
    }
  } catch {
    return {}
  }
}

function applyTheme(manifest: SceneDocument): void {
  const theme = manifest.theme
  if (!theme) return
  if (theme.accent) document.documentElement.style.setProperty('--scene-accent', theme.accent)
  if (theme.fontFamily) document.documentElement.style.setProperty('--scene-font-family', theme.fontFamily)
  if (theme.surface) document.documentElement.dataset.surface = theme.surface
}

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Viewer 缺少 #${id} 元素`)
  return element as T
}

function renderLayerSwitcher(manifest: SceneDocument, setVisible: (layerId: string, visible: boolean) => void): void {
  if (manifest.widgets?.layerSwitcher === false) return
  layerPanel.hidden = false
  layerList.replaceChildren(
    ...manifest.nodes.filter(node => node.type === 'tile' || node.type === 'vector' || node.type === 'group' && node.scope !== '3d').reverse().map((layer) => {
      const label = document.createElement('label')
      label.className = 'layer-row'
      const checkbox = document.createElement('input')
      const basemap = 'role' in layer && layer.role === 'basemap'
      checkbox.type = basemap ? 'radio' : 'checkbox'
      if (basemap) checkbox.name = 'scene-basemap'
      checkbox.checked = layer.visible ?? true
      checkbox.addEventListener('change', () => {
        if (basemap && checkbox.checked) {
          for (const candidate of mapNodes(manifest)) {
            if (candidate.role === 'basemap') setVisible(candidate.id, candidate.id === layer.id)
          }
        } else {
          setVisible(layer.id, checkbox.checked)
        }
      })
      const name = document.createElement('span')
      name.textContent = layer.name
      label.append(checkbox, name)
      return label
    })
  )
}

function colorToCss(color: SceneColor | undefined, fallback = 'transparent'): string {
  if (!color) return fallback
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`
}

function renderLegend(manifest: SceneDocument): void {
  if (manifest.widgets?.legend === false) return
  const vectorLayers = mapNodes(manifest).filter((layer): layer is VectorNode => layer.type === 'vector')
  const cartography = getSceneCartography(manifest)
  if (vectorLayers.length === 0) return
  legendPanel.hidden = false
  legendList.replaceChildren(
    ...vectorLayers.map((layer) => {
      const group = document.createElement('section')
      group.className = 'legend-layer'
      const title = document.createElement('h3')
      title.textContent = layer.name
      group.append(title)
      const drawingIds = new Set(cartography?.bindings.find(binding => binding.gisLayerId === layer.id)?.styleLayerIds)
      let items: ReturnType<typeof buildLegendItems>
      try {
        items = cartography ? buildCartographyLegendItems(cartography.styleLayers.filter(style => drawingIds.has(style.id))) : buildLegendItems(toOlLayerStyle(layer.style))
      } catch {
        const notice = document.createElement('p')
        notice.textContent = '当前样式无法用固定色块表示。'
        group.append(notice)
        return group
      }
      for (const item of items) {
        const row = document.createElement('div')
        row.className = 'legend-row'
        const symbol = document.createElement('span')
        symbol.className = `legend-symbol legend-symbol--${item.kind}`
        symbol.style.background = colorToCss(item.color)
        const label = document.createElement('span')
        label.textContent = item.label
        row.append(symbol, label)
        group.append(row)
      }
      return group
    })
  )
}

function showPopup(layer: VectorNode, properties: Record<string, unknown>): void {
  const popup = layer.interaction?.popup
  if (!popup) return

  popupTitle.textContent = popup.titleField ? formatText(properties[popup.titleField]) : layer.name
  popupFields.replaceChildren(
    ...popup.fields.map((field) => createPopupField(field, properties[field.field]))
  )
}

function createPopupField(field: PopupField, value: unknown): HTMLElement {
  const group = document.createElement('div')
  group.className = 'popup-field'
  const term = document.createElement('dt')
  term.textContent = field.label ?? field.field
  const description = document.createElement('dd')

  if (field.format === 'url' && typeof value === 'string' && isSafeHttpUrl(value)) {
    const link = document.createElement('a')
    link.href = value
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = value
    description.append(link)
  } else if (field.format === 'number' && typeof value === 'number') {
    description.textContent = new Intl.NumberFormat().format(value)
  } else if (field.format === 'date' && (typeof value === 'string' || typeof value === 'number')) {
    const date = new Date(value)
    description.textContent = Number.isNaN(date.getTime()) ? formatText(value) : date.toLocaleString()
  } else {
    description.textContent = formatText(value)
  }

  group.append(term, description)
  return group
}

function formatText(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function isSafeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function showError(message: string): void {
  showStatus(message, 'error')
}
