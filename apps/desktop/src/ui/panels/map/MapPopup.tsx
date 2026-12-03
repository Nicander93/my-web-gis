import { useFeaturesByDataset, featureData } from '@/project/datasets/feature-data'
import { requireMapContent } from '@desktop-webgis/project'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Feature from 'ol/Feature'
import Overlay from 'ol/Overlay'
import { useProjectStore } from '@/project/project.store'
import { useWorkbenchStore } from '@/stores/workbench.store'
import { getActiveEditTool, getMapRuntime } from '@/engine-host/map-runtime-host'
import { findPopupPosition, type PopupBounds } from './popup-position'
import { observePopupObstacles } from './popup-obstacles'

interface PopupTarget { layerId: string; featureId: string; coordinate: number[] }

const margin = 12
const gap = 10

function displayValue(value: unknown, format?: string): string {
  if (value === null || value === undefined) return '—'
  if (format === 'number' && typeof value === 'number') return value.toLocaleString('zh-CN')
  if (format === 'date' && typeof value === 'string') {
    const date = new Date(value)
    if (Number.isFinite(date.getTime())) return date.toLocaleString('zh-CN')
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

/** 非模态的纯文本弹窗，与编辑权限和地图选择权限无关。 */
export function MapPopup() {
  const [element] = useState(() => document.createElement('div'))
  const overlay = useRef<Overlay | null>(null)
  const popup = useRef<HTMLDivElement>(null)
  const popupSize = useRef<{ width: number; height: number } | null>(null)
  const popupSide = useRef({ right: true, above: true })
  const obstacles = useRef<PopupBounds[]>([])
  const current = useRef<PopupTarget | null>(null)
  const [target, setTarget] = useState<PopupTarget | null>(null)
  const popupOpen = target !== null
  const project = useProjectStore(state => state.project)
  const features = useFeaturesByDataset()
  const activeTool = useWorkbenchStore(state => state.activeTool)
  const identifyActive = useWorkbenchStore(state => state.identifyActive)
  const layer = requireMapContent(project).layers.find(item => item.id === target?.layerId)
  const feature = layer && features[layer.datasetId]?.find(item => item.id === target?.featureId)
  const definition = layer?.interaction?.popup
  const close = useCallback(() => {
    if (popup.current?.contains(document.activeElement)) popup.current.closest<HTMLElement>('.map-canvas')?.focus({ preventScroll: true })
    current.current = null
    setTarget(null)
  }, [])

  const place = useCallback((phase: 'open' | 'moving' | 'settled' = 'moving') => {
    const mounted = overlay.current, size = popupSize.current, anchor = current.current?.coordinate
    const map = mounted?.getMap(), viewport = map?.getSize()
    const pixel = anchor && map?.getPixelFromCoordinate(anchor)
    if (!mounted || !viewport || !pixel || !size) return
    const [x, y] = pixel, [width, height] = viewport
    if (phase === 'settled' && (x < 0 || y < 0 || x > width || y > height)) { close(); return }

    // 拖动时沿用打开方向，靠近边缘时不会突然翻到锚点另一侧。
    if (phase === 'open') popupSide.current = { right: x + gap + size.width <= width - margin, above: y - size.height - gap >= margin }
    const left = popupSide.current.right ? x + gap : x - size.width - gap
    const top = popupSide.current.above ? y - size.height - gap : y + gap
    const position = findPopupPosition(left, top, size, viewport, obstacles.current)
    if (!position) {
      if (popup.current?.contains(document.activeElement)) popup.current.closest<HTMLElement>('.map-canvas')?.focus({ preventScroll: true })
      if (mounted.getPosition()) mounted.setPosition(undefined)
      return
    }
    if (mounted.getPosition() !== anchor) mounted.setPosition(anchor)
    const dx = Math.round((position[0] - x) * 100) / 100
    const dy = Math.round((position[1] - y) * 100) / 100
    const [oldX, oldY] = mounted.getOffset()
    if (dx !== oldX || dy !== oldY) mounted.setOffset([dx, dy])
  }, [close])

  useEffect(() => {
    const runtime = getMapRuntime()
    if (!runtime) return
    const map = runtime.getMap()
    const mounted = new Overlay({ element, positioning: 'top-left', stopEvent: true })
    overlay.current = mounted
    map.addOverlay(mounted)
    const click = (event: { pixel: number[]; coordinate: number[] }) => {
      if (useWorkbenchStore.getState().identifyActive) return
      if (!['select', 'pan'].includes(getActiveEditTool())) return
      const hit = map.forEachFeatureAtPixel(event.pixel, (native, nativeLayer) => {
        if (!(native instanceof Feature)) return undefined
        const entry = runtime.registry.entries().find(([, candidate]) => candidate === nativeLayer)
        if (!entry || !runtime.isLayerVisible(entry[0]) || !runtime.isFeatureIncluded(entry[0], native)) return undefined
        const state = useProjectStore.getState(), stateFeatureData = featureData.readSnapshot()
        const candidate = requireMapContent(state.project).layers.find(item => item.id === entry[0])
        const id = native.get('domainFeatureId') ?? native.getId()
        if (!candidate?.interaction?.popup?.fields.length || id === undefined) return undefined
        if (!stateFeatureData[candidate.datasetId]?.some(item => item.id === String(id))) return undefined
        return { layerId: candidate.id, featureId: String(id), coordinate: event.coordinate }
      }, { hitTolerance: 6 })
      if (!hit) { close(); return }
      current.current = hit
      setTarget(hit)
    }
    const verify = () => {
      const value = current.current
      if (!value) return
      const native = runtime.registry.getVector(value.layerId)?.getSource()?.getFeatureById(value.featureId)
      if (!(native instanceof Feature) || !runtime.isLayerVisible(value.layerId) || !runtime.isFeatureIncluded(value.layerId, native)) close()
      else place()
    }
    const settle = () => place('settled')
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize?.[0]
      if (!box?.inlineSize || !box.blockSize) return
      popupSize.current = { width: box.inlineSize, height: box.blockSize }
      place()
    })
    if (popup.current) observer.observe(popup.current, { box: 'border-box' })
    map.on('singleclick', click)
    map.on('postrender', verify)
    map.on('moveend', settle)
    return () => {
      observer.disconnect()
      map.un('singleclick', click); map.un('postrender', verify); map.un('moveend', settle)
      map.removeOverlay(mounted); mounted.setElement(undefined)
      overlay.current = null; current.current = null
    }
  }, [close, element, place])

  useLayoutEffect(() => {
    const viewport = overlay.current?.getMap()?.getViewport()
    if (!popupOpen || !viewport) return
    return observePopupObstacles(viewport, bounds => { obstacles.current = bounds; place() })
  }, [popupOpen, place])

  useLayoutEffect(() => {
    overlay.current?.setPosition(target?.coordinate)
    if (!target || !popup.current) return
    const { width, height } = popup.current.getBoundingClientRect()
    popupSize.current = { width, height }
    place('open')
  }, [target, place])
  useEffect(() => { close() }, [requireMapContent(project).crs, close])
  useEffect(() => {
    if (identifyActive || !feature || !definition?.fields.length || !['select', 'pan'].includes(activeTool)) close()
  }, [feature, definition, activeTool, identifyActive, close])

  return createPortal(<div ref={popup} className="map-popup" role="dialog" aria-label="要素属性弹窗" hidden={!target || !feature || !definition}
    onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); close()
      }
    }}>
    <header><strong>{definition?.titleField && feature ? displayValue(feature.properties[definition.titleField]) : layer?.name}</strong>
      <button type="button" aria-label="关闭属性弹窗" onClick={close}>×</button></header>
    <dl>{definition?.fields.map(field => <div key={field.field}>
      <dt>{field.label ?? field.field}</dt><dd>{displayValue(feature?.properties[field.field], field.format)}</dd>
    </div>)}</dl>
  </div>, element)
}
