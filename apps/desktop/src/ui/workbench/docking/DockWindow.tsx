import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { Maximize2, Minimize2, PanelsTopLeft, X } from 'lucide-react'
import { useDockingStore } from '@/stores/docking.store'
import { constrainDockedPanelSize, useWorkspaceStore } from '@/stores/workspace.store'
import { usePreferencesStore } from '@/stores/preferences.store'
import { emitCommandStatus } from '@/platform/command-status'
import { constrainWindow, panelDefinitions, type DockPanelId, type DockPosition, type WindowBounds, type WindowPlacement } from '@/stores/docking-layout'
import './docking.css'

interface DockWindowProps {
  titleContent?: ReactNode
  id: DockPanelId
  title: string
  label: string
  actions?: ReactNode
  children: ReactNode
  footer?: ReactNode
  onClose?(): void
  reserveBottom?: boolean
  suppressed?: boolean
}

interface Gesture {
  startX: number
  startY: number
  bounds: WindowBounds
  kind: 'move' | 'resize'
  target: HTMLElement
  pointerId: number
  placement: WindowPlacement
  draft: WindowPlacement | null
  frame: number | null
}

/** 覆盖式窗口：停靠和浮动都不参与地图的布局和生命周期。 */
export function DockWindow({ id, title, label, actions, children, footer, onClose, titleContent, reserveBottom = false, suppressed = false }: DockWindowProps) {
  const ref = useRef<HTMLElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const placement = useDockingStore(state => state.layout[id])
  const stackIndex = useDockingStore(state => state.order.indexOf(id))
  const reserveForTable = useDockingStore(state => reserveBottom && state.layout.bottom.dock === 'bottom' && !state.layout.bottom.maximized)
  const panel = useWorkspaceStore(state => state[id])
  const bottomHeight = useWorkspaceStore(state => reserveForTable && state.bottom.open ? state.bottom.height : 0)
  const fontSize = usePreferencesStore(state => state.fontSize)
  const scale = fontSize / 12
  const [draft, setDraft] = useState<WindowPlacement | null>(null)
  const [area, setArea] = useState({ width: 1000, height: 600 })
  const current = draft ?? placement
  const bounds = draft?.bounds ?? constrainWindow(placement.bounds, area)
  const tableHeight = Math.min(bottomHeight * scale, area.height)
  const style: CSSProperties = current.maximized ? { top: 0, left: 0, bottom: 0, right: 'var(--workspace-right-offset, 0px)' } : current.dock === 'floating'
    ? { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }
    : current.dock === 'bottom'
      ? { left: 0, right: 'var(--workspace-right-offset, 0px)', bottom: 0, height: Math.min(!draft ? (current.dock === id && 'height' in panel ? panel.height : current.bounds.height) * scale : bounds.height, area.height) }
      : { top: 0, bottom: tableHeight, [current.dock]: current.dock === 'right' ? 'var(--workspace-right-offset, 0px)' : 0, width: Math.min(!draft ? (current.dock === id && 'width' in panel ? panel.width : current.bounds.width) * scale : bounds.width, area.width) }
  style.zIndex = 5 + stackIndex
  const moving = gesture.current
  if (draft && moving?.kind === 'move' && moving.placement.dock === 'floating') {
    style.left = moving.bounds.x
    style.top = moving.bounds.y
    style.transform = `translate(${bounds.x - moving.bounds.x}px, ${bounds.y - moving.bounds.y}px)`
  }

  useEffect(() => {
    if (panel.open) useDockingStore.getState().activate(id)
  }, [id, panel.open])

  useEffect(() => {
    const root = ref.current?.parentElement
    if (!root) return
    const measure = () => {
      const railWidth = Number.parseFloat(getComputedStyle(root).getPropertyValue('--workspace-right-offset')) || 0
      setArea({ width: Math.max(1, root.clientWidth - railWidth), height: root.clientHeight })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [fontSize])

  useEffect(() => {
    function cancel(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || !gesture.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      releaseGesture()
      setDraft(null)
    }
    window.addEventListener('keydown', cancel, true)
    return () => {
      window.removeEventListener('keydown', cancel, true)
      releaseGesture()
    }
  }, [])

  function releaseGesture(): void {
    const active = gesture.current
    if (!active) return
    gesture.current = null
    if (active.frame !== null) cancelAnimationFrame(active.frame)
    if (active.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId)
  }

  function begin(event: PointerEvent<HTMLElement>, kind: Gesture['kind']): void {
    if (gesture.current || event.button !== 0 || current.maximized || (kind === 'move' && (event.target as HTMLElement).closest('button,select,input,[role="tab"],.ant-tabs'))) return
    const root = ref.current?.parentElement?.getBoundingClientRect()
    const rect = ref.current?.getBoundingClientRect()
    if (!root || !rect) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const initial = { x: rect.left - root.left, y: rect.top - root.top, width: rect.width, height: rect.height }
    gesture.current = {
      startX: event.clientX, startY: event.clientY, bounds: initial, kind,
      target: event.currentTarget, pointerId: event.pointerId, placement, draft: null, frame: null
    }
  }

  function updateGesture(active: Gesture, event: PointerEvent<HTMLElement>): void {
    const dx = event.clientX - active.startX, dy = event.clientY - active.startY
    if (active.kind === 'move') {
      if (!active.draft && Math.abs(dx) + Math.abs(dy) < 4) return
      active.draft = { dock: 'floating', bounds: constrainWindow({ ...active.bounds, x: active.bounds.x + dx, y: active.bounds.y + dy }, area), maximized: false }
    } else {
      const { dock } = active.placement
      if (!active.draft && (dock === 'bottom' ? dy === 0 : dock === 'floating' ? dx === 0 && dy === 0 : dx === 0)) return
      const resized = { ...active.bounds }
      if (dock === 'floating') { resized.width += dx; resized.height += dy }
      else if (dock === 'bottom') { resized.y += dy; resized.height -= dy }
      else if (dock === 'right') { resized.x += dx; resized.width -= dx }
      else resized.width += dx
      if (dock === id) {
        if (id === 'bottom') resized.height = constrainDockedPanelSize(id, resized.height / scale) * scale
        else resized.width = constrainDockedPanelSize(id, resized.width / scale) * scale
      }
      const minimum = dock === 'floating' ? undefined : { width: (id === 'right' ? 220 : 180) * scale, height: 140 * scale }
      active.draft = { ...active.placement, bounds: constrainWindow(resized, area, minimum) }
    }
  }

  function move(event: PointerEvent<HTMLElement>): void {
    const active = gesture.current
    if (!active || event.pointerId !== active.pointerId) return
    updateGesture(active, event)
    if (!active.draft || active.frame !== null) return
    active.frame = requestAnimationFrame(() => {
      active.frame = null
      setDraft(active.draft)
    })
  }

  function cancelPointer(event: PointerEvent<HTMLElement>): void {
    if (gesture.current?.pointerId !== event.pointerId) return
    releaseGesture()
    setDraft(null)
  }

  function finish(event: PointerEvent<HTMLElement>): void {
    const active = gesture.current
    if (!active || event.pointerId !== active.pointerId) return
    // 松手位置可能先于下一帧到达，直接读取本次手势的最终坐标。
    updateGesture(active, event)
    const final = active.draft
    releaseGesture()
    setDraft(null)
    if (!final) return
    if (active.kind === 'resize' && final.dock === id) {
      const store = useWorkspaceStore.getState()
      if (final.dock === 'bottom') store.setBottomHeight(final.bounds.height / scale)
      else if (id === 'left') store.setLeftWidth(final.bounds.width / scale)
      else if (id === 'right') store.setRightWidth(final.bounds.width / scale)
    }
    const committed = final.dock !== 'floating' && final.dock !== id
      ? { ...final.bounds, width: final.bounds.width / scale, height: final.bounds.height / scale }
      : final.bounds
    useDockingStore.getState().update(id, { ...final, bounds: committed })
  }

  function dock(position: DockPosition): void {
    const rect = ref.current?.getBoundingClientRect()
    const root = ref.current?.parentElement?.getBoundingClientRect()
    const nextBounds = position === 'floating' && rect && root
      ? constrainWindow({ x: rect.left - root.left + 30, y: rect.top - root.top + 30, width: Math.min(rect.width, panelDefinitions[id].bounds.width), height: Math.min(rect.height, 440) }, area)
      : bounds
    useDockingStore.getState().update(id, { dock: position, bounds: nextBounds, maximized: false })
  }

  function close(): void {
    if (ref.current?.contains(document.activeElement)) {
      document.getElementById('workbench-menu-view')?.focus({ preventScroll: true })
    }
    onClose?.()
    const store = useWorkspaceStore.getState()
    if (id === 'left') store.setLeftOpen(false)
    else if (id === 'right') store.setRightOpen(false)
    else store.setBottomOpen(false)
    emitCommandStatus(`${title}已收起`)
  }

  return <aside ref={ref} className={`workspace-panel dock-window dock-window--${current.dock} panel-${id}`} style={style} aria-label={label} aria-hidden={!panel.open || suppressed} inert={!panel.open || suppressed} data-suppressed={suppressed || undefined}
    onPointerDownCapture={() => useDockingStore.getState().activate(id)} onFocusCapture={() => useDockingStore.getState().activate(id)}>
    <header className="panel-titlebar dock-window__title" tabIndex={0} aria-label={`移动${title}窗口`}
      onPointerDown={event => begin(event, 'move')} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || current.dock !== 'floating' || current.maximized || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        const step = event.shiftKey ? 20 : 5
        useDockingStore.getState().update(id, { ...current, bounds: constrainWindow({ ...bounds, x: bounds.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0), y: bounds.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) }, area) })
      }}>
      <h2 title={title}>{title}</h2>
      {titleContent}
      <div className="panel-actions">
        {actions}
        <select className="dock-window__position" aria-label={`${title}停靠位置`} value={current.dock} onChange={event => dock(event.target.value as DockPosition)}>
          <option value="left">左侧</option><option value="right">右侧</option><option value="bottom">底部</option><option value="floating">浮动</option>
        </select>
        <button type="button" className="ui-button ui-button-icon" title={current.dock === 'floating' ? '停靠窗口' : '浮动窗口'} aria-label={current.dock === 'floating' ? `停靠${title}` : `浮动${title}`} onClick={() => dock(current.dock === 'floating' ? id : 'floating')}><PanelsTopLeft size={14} /></button>
        <button type="button" className="ui-button ui-button-icon" aria-label={`${current.maximized ? '还原' : '最大化'}${title}`} onClick={() => useDockingStore.getState().update(id, { ...current, maximized: !current.maximized })}>{current.maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
        <button type="button" className="ui-button ui-button-icon" title={`关闭${title}`} aria-label={id === 'left' ? '收起图层面板' : id === 'right' ? '收起右侧面板' : `关闭${title}窗口`} onClick={close}><X size={14} /></button>
      </div>
    </header>
    <div className="panel-body">{children}</div>
    {footer}
    {!current.maximized && <div role="separator" tabIndex={0} aria-label={`调整${title}窗口大小`} className={`dock-window__resize dock-window__resize--${current.dock}`}
      onPointerDown={event => begin(event, 'resize')} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}
      onKeyDown={event => {
        if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        const dx = event.key === 'ArrowRight' ? 10 : event.key === 'ArrowLeft' ? -10 : 0
        const dy = event.key === 'ArrowDown' ? 10 : event.key === 'ArrowUp' ? -10 : 0
        if (current.dock === 'floating') useDockingStore.getState().update(id, { ...current, bounds: constrainWindow({ ...bounds, width: bounds.width + dx, height: bounds.height + dy }, area) })
        else if (current.dock !== id) {
          useDockingStore.getState().update(id, { ...current, bounds: constrainWindow({ ...bounds, width: bounds.width + (current.dock === 'right' ? -dx : dx) / scale, height: bounds.height - dy / scale }, area) })
        } else {
          const state = useWorkspaceStore.getState()
          if (id === 'bottom') state.setBottomHeight(state.bottom.height - dy / scale)
          else if (id === 'left') state.setLeftWidth(state.left.width + dx / scale)
          else state.setRightWidth(state.right.width - dx / scale)
        }
      }} />}
  </aside>
}
