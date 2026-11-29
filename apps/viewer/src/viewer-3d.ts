import { createCesiumDocumentRuntime, type CesiumDocumentRuntime } from '@desktop-webgis/cesium-scene-runtime'
import { bindSceneRuntime, SceneController, type SceneRuntimeBinding } from '@desktop-webgis/scene-core'
import type { SceneDocument } from '@desktop-webgis/scene-schema'
import type { createSceneStatus } from './scene-status'
import 'cesium/Build/Cesium/Widgets/widgets.css'

/** 只读三维场景查看器（Cesium），不依赖 Desktop 编辑器或 React。 */
export async function renderViewer3D(scene: SceneDocument, sceneUrl: string, viewId: string, showStatus: ReturnType<typeof createSceneStatus>, signal: AbortSignal): Promise<void> {
  const target = document.getElementById('map')
  if (!target) throw new Error('Viewer 缺少地图容器')
  target.setAttribute('aria-label', '三维场景')
  const controller = new SceneController(scene)
  let mounted: CesiumDocumentRuntime | undefined, binding: SceneRuntimeBinding | undefined
  const destroy = (): void => {
    binding?.dispose()
    binding = undefined
    mounted?.destroy()
    mounted = undefined
    controller.dispose()
  }
  signal.addEventListener('abort', destroy, { once: true })
  let loaded: CesiumDocumentRuntime
  try {
    loaded = await createCesiumDocumentRuntime({ target, document: controller.getDocument(), viewId, sceneUrl, signal, cesiumBaseUrl: new URL('cesium/', document.baseURI).href })
    mounted = loaded
    signal.throwIfAborted()
    binding = bindSceneRuntime(controller, loaded)
    const state = await binding.settled()
    signal.throwIfAborted()
    if (state.status === 'error') throw state.error
  } catch (error) { destroy(); signal.removeEventListener('abort', destroy); throw error }
  const list = document.getElementById('layer-list'), panel = document.getElementById('layer-panel')
  if (list && panel && scene.widgets?.layerSwitcher !== false) {
    panel.hidden = false
    list.replaceChildren(...scene.nodes.filter(node => node.type !== 'tile' && node.type !== 'vector' && !(node.type === 'group' && node.scope === '2d')).map(node => {
      const label = document.createElement('label'); label.className = 'layer-row'
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = node.visible ?? true
      checkbox.addEventListener('change', () => {
        const report = (error: unknown): void => showStatus(String(error), 'error')
        try { controller.setNodeVisible(node.id, checkbox.checked) }
        catch (error) { report(error); return }
        void binding!.settled().then(state => {
          if (state.status === 'error') report(state.error)
          if (state.status === 'ready') reportReady()
        })
      })
      const name = document.createElement('span'); name.textContent = node.name
      label.append(checkbox,name); return label
    }))
  }
  function reportReady(): void {
    showStatus(loaded.issues.length ? loaded.issues.map(issue => `${issue.path}: ${issue.message}`).join('\n') : '三维场景已加载',
      loaded.issues.length ? 'warning' : 'ready')
  }
  reportReady()
}
