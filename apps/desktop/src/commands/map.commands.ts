import { emitCommandStatus } from '@/platform/command-status'
import { useWorkbenchStore } from '@/stores/workbench.store'
import { createId, requireMapContent, SetMapInitialViewCommand, type BasemapConfig } from '@desktop-webgis/project'
import { useProjectStore } from '@/project/project.store'
import { projectEdits } from '@/project/project-edits'
import { projectConfiguration } from '@/project/project-configuration'
import { canPersistCredentialsSafely, deleteSessionCredential, ensureCredentialLoaded, persistCredentialSecurely, putSessionCredential } from '@/platform/credentials'
import {
  clearMapSelection,
  getLiveMapState,
  isMapRuntimeMounted,
  isSelectionRuntimeMounted,
  setActiveEditTool,
  zoomMapBy,
  zoomMapToAll
} from '@/engine-host/map-runtime-host'

/** 地图操作命令：接入 OlMapRuntime 和 OlSelectionRuntime 后，驱动真实的视图与选择。 */
export const mapCommands = {
  async setBasemap(config: BasemapConfig, token: string): Promise<void> {
    const { projectEpoch, project } = useProjectStore.getState()
    if (project.content.kind !== 'map2d') return

    if (config.type === 'xyz') {
      const template = config.url
      let url: URL
      try { url = new URL(template) } catch { throw new Error('请输入有效的 XYZ 瓦片地址') }
      if (!['http:', 'https:'].includes(url.protocol) || !['{z}', '{x}', '{y}'].every(value => template.includes(value))) {
        throw new Error('瓦片地址需要包含 {z}、{x}、{y}，并使用 HTTP 或 HTTPS')
      }
      if (url.username || url.password || url.search || url.hash) {
        throw new Error('请使用不带登录信息、查询参数或片段的瓦片地址')
      }
    }
    let savedKey: string | undefined
    if (config.type === 'tianditu') {
      if (token) {
        savedKey = putSessionCredential({ kind: 'query-token', param: 'tk', value: token })
        if (canPersistCredentialsSafely() && !await persistCredentialSecurely(savedKey)) {
          deleteSessionCredential(savedKey)
          throw new Error('无法将天地图密钥保存到系统凭据库')
        }
        config = { ...config, credential: savedKey }
      } else if (!config.credential || !await ensureCredentialLoaded(config.credential)) {
        throw new Error('请输入天地图服务密钥')
      }
    }
    if (useProjectStore.getState().projectEpoch !== projectEpoch) {
      if (savedKey) deleteSessionCredential(savedKey)
      throw new Error('项目已切换，请重新选择底图')
    }
    const draft = projectConfiguration.getSnapshot()
    requireMapContent(draft).basemap = config
    if (projectConfiguration.apply(draft, '切换底图')) emitCommandStatus('已切换底图，可撤销')
  },

  setInitialView(): void {
    const project = useProjectStore.getState().project
    if (project.content.kind !== 'map2d') return
    const view = getLiveMapState()
    if (!view) { emitCommandStatus('地图尚未就绪'); return }
    const applied = projectEdits.execute(new SetMapInitialViewCommand(createId('cmd'), requireMapContent(project).initialView, view))
    emitCommandStatus(applied ? '已设为二维初始视角，可撤销' : '当前视角与初始视角一致')
  },
  identify(): void {
    if (!setActiveEditTool('pan')) { emitCommandStatus('地图尚未就绪'); return }
    useWorkbenchStore.getState().setIdentifyActive(true)
    emitCommandStatus('点击要素查看信息')
  },
  pan(): void {
    if (setActiveEditTool('pan')) {
      emitCommandStatus('平移地图')
      return
    }
    emitCommandStatus('平移地图（地图运行时未挂载）')
  },
  zoomIn(): void {
    if (zoomMapBy(1)) {
      emitCommandStatus('放大地图')
      return
    }
    emitCommandStatus('放大地图（地图运行时未挂载）')
  },
  zoomOut(): void {
    if (zoomMapBy(-1)) {
      emitCommandStatus('缩小地图')
      return
    }
    emitCommandStatus('缩小地图（地图运行时未挂载）')
  },
  zoomToAll(): void {
    if (zoomMapToAll()) {
      emitCommandStatus('缩放至全图')
      return
    }
    emitCommandStatus('缩放至全图（地图运行时未挂载）')
  },
  locate(): void {
    emitCommandStatus('定位（定位服务待接入）')
  },
  select(): void {
    if (setActiveEditTool('select')) {
      emitCommandStatus('选择要素')
      return
    }
    emitCommandStatus('选择要素（选择运行时未挂载）')
  },
  clearSelection(): void {
    clearMapSelection()
    emitCommandStatus('已清除选择')
  }
}

export function mapRuntimeReady(): boolean {
  return isMapRuntimeMounted()
}

export function selectionRuntimeReady(): boolean {
  return isSelectionRuntimeMounted()
}
