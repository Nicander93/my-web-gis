import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { usePreferencesStore } from './preferences.store'

export interface WorkspaceState {
  ribbonCategory: string
  ribbonExpanded: boolean
  setRibbonCategory(category: string): void
  toggleRibbon(): void
  left: {
    open: boolean
    width: number
  }
  right: {
    open: boolean
    width: number
  }
  bottom: {
    open: boolean
    height: number
  }
  focusMode: boolean
  savedLayout: {
    left: { open: boolean; width: number }
    right: { open: boolean; width: number }
    bottom: { open: boolean; height: number }
  } | null
  setLeftOpen(open: boolean): void
  setLeftWidth(width: number): void
  setRightOpen(open: boolean): void
  setRightWidth(width: number): void
  setBottomOpen(open: boolean): void
  setBottomHeight(height: number): void
  restoreLeft(): void
  restoreRight(): void
  restoreBottom(): void
  resetLayout(): void
  enterFocusMode(): void
  exitFocusMode(): void
  constrainPanelSizes(): void
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

function getBottomMaxHeight(): number {
  if (typeof window === 'undefined') return 720
  return Math.max(140, Math.floor(window.innerHeight * 0.5 / (usePreferencesStore.getState().fontSize / 12)))
}

/** 停靠窗口拖动与保存使用相同的逻辑尺寸范围。 */
export function constrainDockedPanelSize(panel: 'left' | 'right' | 'bottom', size: number): number {
  if (panel === 'left') return clamp(size, 180, 380)
  if (panel === 'right') return clamp(size, 220, 420)
  return clamp(size, 140, getBottomMaxHeight())
}

/** 更新旧的默认尺寸，同时保留用户明确调整过尺寸的面板。 */
export function migrateWorkspaceLayout(stored: unknown, version: number) {
  const previous = (stored ?? {}) as Partial<WorkspaceState>
  if (version < 1) return { left: previous.left ?? { open: true, width: 240 }, right: { open: false, width: 300 }, bottom: { open: false, height: 220 }, ribbonCategory: 'edit', ribbonExpanded: true }
  const left = previous.left ?? { open: true, width: 240 }
  const right = previous.right ?? { open: false, width: 300 }
  const bottom = previous.bottom ?? { open: false, height: 220 }
  return {
    left: { ...left, width: left.width === 260 ? 240 : left.width },
    right: { ...right, width: right.width === 320 ? 300 : right.width },
    bottom: { ...bottom, height: bottom.height === 280 ? 220 : bottom.height },
    ribbonCategory: previous.ribbonCategory ?? 'edit',
    ribbonExpanded: previous.ribbonExpanded ?? true
  }
}

/** 保存 Desktop Workspace 的布局设置，不承载 GIS 业务状态。 */
export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      ribbonCategory: 'edit',
      ribbonExpanded: true,
      setRibbonCategory: (ribbonCategory) => set({ ribbonCategory, ribbonExpanded: true }),
      toggleRibbon: () => set(state => ({ ribbonExpanded: !state.ribbonExpanded })),
      left: { open: true, width: 240 },
      right: { open: false, width: 300 },
      bottom: { open: false, height: 220 },
      focusMode: false,
      savedLayout: null,
      setLeftOpen: (open) =>
        set((state) => ({ left: { ...state.left, open } })),
      setLeftWidth: (width) =>
        set((state) => ({
          left: { ...state.left, width: constrainDockedPanelSize('left', width) }
        })),
      setRightOpen: (open) =>
        set((state) => ({ right: { ...state.right, open } })),
      setRightWidth: (width) =>
        set((state) => ({
          right: { ...state.right, width: constrainDockedPanelSize('right', width) }
        })),
      setBottomOpen: (open) =>
        set((state) => ({ bottom: { ...state.bottom, open } })),
      setBottomHeight: (height) =>
        set((state) => ({
          bottom: {
            ...state.bottom,
            height: constrainDockedPanelSize('bottom', height)
          }
        })),
      restoreLeft: () =>
        set((state) => ({ left: { ...state.left, open: true } })),
      restoreRight: () =>
        set((state) => ({ right: { ...state.right, open: true } })),
      restoreBottom: () =>
        set((state) => ({ bottom: { ...state.bottom, open: true } })),
      resetLayout: () =>
        set({
          left: { open: true, width: 240 },
          right: { open: false, width: 300 },
          bottom: { open: false, height: 220 },
          focusMode: false,
          savedLayout: null
        }),
      enterFocusMode: () => {
        const state = get()
        if (state.focusMode) return
        set({
          savedLayout: {
            left: { ...state.left },
            right: { ...state.right },
            bottom: { ...state.bottom }
          },
          left: { ...state.left, open: false },
          right: { ...state.right, open: false },
          bottom: { ...state.bottom, open: false },
          focusMode: true
        })
      },
      exitFocusMode: () => {
        const state = get()
        if (!state.focusMode || !state.savedLayout) return
        set({
          left: { ...state.savedLayout.left },
          right: { ...state.savedLayout.right },
          bottom: { ...state.savedLayout.bottom },
          savedLayout: null,
          focusMode: false
        })
      },
      constrainPanelSizes: () => {
        const state = get()
        if (typeof window === 'undefined') return

        const windowWidth = window.innerWidth / (usePreferencesStore.getState().fontSize / 12)
        // 覆盖式面板独立约束；不再从地图宽度中扣除左右窗口。
        set({
          left: { ...state.left, width: Math.min(state.left.width, windowWidth) },
          right: { ...state.right, width: Math.min(state.right.width, windowWidth) }
        })

        const maxBottomHeight = getBottomMaxHeight()
        if (state.bottom.height > maxBottomHeight) {
          set({
            bottom: {
              ...state.bottom,
              height: clamp(maxBottomHeight, 140, maxBottomHeight)
            }
          })
        }
      }
    }),
    {
      name: 'desktop-webgis.workspace-layout',
      version: 2,
      migrate: migrateWorkspaceLayout,
      partialize: (state) => ({ ...(state.focusMode && state.savedLayout ? state.savedLayout : { left: state.left, right: state.right, bottom: state.bottom }), ribbonCategory: state.ribbonCategory, ribbonExpanded: state.ribbonExpanded })
    }
  )
)
