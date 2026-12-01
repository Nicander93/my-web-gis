import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { X } from 'lucide-react'
import { constrainWindow, type WindowBounds } from '@/stores/docking-layout'
import { usePreferencesStore } from '@/stores/preferences.store'
import { captureFocusReturnTarget } from './menu-focus'
import './modeless-window.css'

interface ModelessWindowProps {
  title: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
  onClose(): void
  closeLabel?: string
  width?: number
  height?: number
  minimumSize?: Pick<WindowBounds, 'width' | 'height'>
  className?: string
  freezeScale?: boolean
  hidden?: boolean
}

interface WindowGesture {
  pointerId: number
  target: HTMLElement
  startX: number
  startY: number
  bounds: WindowBounds
  area: ReturnType<typeof windowArea>
  minimumSize: ModelessWindowProps['minimumSize']
  resize: boolean
  pendingFrame: number | null
  clientX: number
  clientY: number
}

/** 可复用的非模态桌面窗框；关闭它不会接管或取消业务操作。 */
export function ModelessWindow({ title, subtitle, children, footer, onClose, closeLabel = `关闭${title}`,
  width = 720, height = 440, minimumSize, className = '', freezeScale = false, hidden = false }: ModelessWindowProps) {
  const scale = usePreferencesStore(state => state.fontSize / 12)
  const frame = useRef<HTMLElement>(null)
  const [trigger] = useState(() => typeof document !== 'undefined' ? captureFocusReturnTarget() : null)
  const constrain = useCallback((value: WindowBounds) => constrainWindow(value, windowArea(), minimumSize), [minimumSize])
  const [bounds, setBounds] = useState(() => constrain({ x: (window.innerWidth - width * scale) / 2, y: 140 * scale, width: width * scale, height: height * scale }))
  const previousScale = useRef(scale)
  const gesture = useRef<WindowGesture | null>(null)

  const endGesture = useCallback(() => {
    const active = gesture.current
    if (!active) return
    gesture.current = null
    if (active.pendingFrame !== null) cancelAnimationFrame(active.pendingFrame)
    if (!active.resize) {
      frame.current?.style.removeProperty('transform')
      frame.current?.style.removeProperty('will-change')
    }
    if (active.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId)
    return active
  }, [])

  const cancelGesture = useCallback(() => {
    const active = endGesture()
    if (active?.resize) setBounds(constrain(active.bounds))
  }, [constrain, endGesture])

  useLayoutEffect(() => {
    if (hidden) cancelGesture()
  }, [hidden, cancelGesture])

  useLayoutEffect(() => {
    if (freezeScale) return
    const ratio = scale / previousScale.current
    previousScale.current = scale
    if (ratio === 1) return
    cancelGesture()
    setBounds(value => constrain({ x: value.x + value.width * (1 - ratio) / 2, y: value.y + value.height * (1 - ratio) / 2, width: value.width * ratio, height: value.height * ratio }))
  }, [scale, freezeScale, cancelGesture, constrain])

  useLayoutEffect(() => {
    const section = frame.current
    section?.focus({ preventScroll: true })
    const resize = () => {
      cancelGesture()
      setBounds(constrain)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !gesture.current) return
      // 拖动中的 Escape 只恢复窗框位置，避免触发其他关闭快捷键。
      event.preventDefault()
      event.stopImmediatePropagation()
      cancelGesture()
    }
    window.addEventListener('resize', resize)
    window.addEventListener('keydown', escape, true)
    return () => {
      endGesture()
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', escape, true)
      // 等待确认框一同卸载，避免它的焦点边界挡住返回操作。
      queueMicrotask(() => {
        if (!section?.isConnected && trigger?.isConnected && document.activeElement === document.body) {
          trigger.focus({ preventScroll: true })
        }
      })
    }
  }, [cancelGesture, constrain, endGesture, trigger])

  function start(event: PointerEvent<HTMLElement>, resize: boolean) {
    if (event.button !== 0 || gesture.current || (event.target as HTMLElement).closest('button')) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = {
      pointerId: event.pointerId, target: event.currentTarget,
      startX: event.clientX, startY: event.clientY, bounds, area: windowArea(), minimumSize, resize,
      pendingFrame: null, clientX: event.clientX, clientY: event.clientY,
    }
    if (!resize && frame.current) frame.current.style.willChange = 'transform'
  }

  function move(event: PointerEvent<HTMLElement>) {
    const active = gesture.current
    if (active?.pointerId !== event.pointerId) return
    active.clientX = event.clientX
    active.clientY = event.clientY
    if (active.pendingFrame !== null) return
    active.pendingFrame = requestAnimationFrame(() => {
      active.pendingFrame = null
      const next = gestureBounds(active, active.clientX, active.clientY)
      if (active.resize) setBounds(next)
      // 移动时只更新合成位置，松手后再提交窗口坐标。
      else if (frame.current) frame.current.style.transform = `translate(${next.x - active.bounds.x}px, ${next.y - active.bounds.y}px)`
    })
  }

  const pointerEvents = {
    onPointerMove: move,
    onPointerUp(event: PointerEvent<HTMLElement>) {
      if (gesture.current?.pointerId !== event.pointerId) return
      const active = endGesture()
      if (active) setBounds(gestureBounds(active, event.clientX, event.clientY))
    },
    onPointerCancel: cancelPointer,
    onLostPointerCapture: cancelPointer,
  }

  function cancelPointer(event: PointerEvent<HTMLElement>) {
    if (gesture.current?.pointerId === event.pointerId) cancelGesture()
  }

  return createPortal(<section ref={frame} role="dialog" aria-modal="false" aria-label={title} tabIndex={-1} hidden={hidden}
    className={`modeless-window ${className}`.trim()} style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}
    onPointerDownCapture={event => {
      const control = (event.target as HTMLElement).closest('button,input,textarea,select,[tabindex]')
      if (!control || control === frame.current) frame.current?.focus({ preventScroll: true })
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) onClose()
      }
    }}>
    <header className="modeless-window__header" tabIndex={0} aria-label={`移动${title}窗口`}
      onPointerDown={event => start(event, false)} {...pointerEvents}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || !event.key.startsWith('Arrow')) return
        event.preventDefault()
        if (gesture.current) return
        const step = event.shiftKey ? 20 : 5
        setBounds(value => constrain({ ...value, x: value.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0), y: value.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0) }))
      }}>
      <div className="modeless-window__title">
        <h2>{title}</h2>
        {subtitle && <small>{subtitle}</small>}
      </div>
      <Button variant="icon" aria-label={closeLabel} title={closeLabel} onClick={onClose}><X size={15} /></Button>
    </header>
    <div className="modeless-window__body">{children}</div>
    {footer && <footer>{footer}</footer>}
    <div className="modeless-window__resize" role="separator" tabIndex={0} aria-label={`调整${title}窗口大小`}
      onPointerDown={event => start(event, true)} {...pointerEvents}
      onKeyDown={event => {
        if (!event.key.startsWith('Arrow')) return
        event.preventDefault()
        if (gesture.current) return
        setBounds(value => constrain({ ...value, width: value.width + (event.key === 'ArrowRight' ? 10 : event.key === 'ArrowLeft' ? -10 : 0), height: value.height + (event.key === 'ArrowDown' ? 10 : event.key === 'ArrowUp' ? -10 : 0) }))
      }} />
  </section>, document.body)
}

function gestureBounds(active: WindowGesture, clientX: number, clientY: number) {
  const dx = clientX - active.startX
  const dy = clientY - active.startY
  const { bounds } = active
  return constrainWindow(active.resize
    ? { ...bounds, width: bounds.width + dx, height: bounds.height + dy }
    : { ...bounds, x: bounds.x + dx, y: bounds.y + dy }, active.area, active.minimumSize)
}

function windowArea() {
  const statusHeight = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--status-height')) || 0
  return { width: window.innerWidth, height: Math.max(1, window.innerHeight - statusHeight) }
}
