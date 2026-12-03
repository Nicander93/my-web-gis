import { useLayerViewStore } from '@/stores/layer-view.store'
import { requireMapContent } from '@desktop-webgis/project'
import { MousePointer2 } from 'lucide-react'
import type { EditTool } from '@desktop-webgis/project'
import { useWorkbenchStore } from '@/stores/workbench.store'
import { useProjectStore } from '@/project/project.store'
import { useFeatureEditState } from '@/project/datasets/feature-data'
import { MapProjectionControl } from '@/ui/panels/map/MapProjectionControl'
import { viewCommands } from '@/commands/view.commands'
import { useTaskLogStore } from '@/stores/task-log.store'
import { Button } from '@/ui/components/Button'
import { useSyncExternalStore } from 'react'
import { getCommandStatus, subscribeCommandStatus } from '@/platform/command-status'

const TOOL_LABELS: Record<EditTool, string> = {
  none: '浏览',
  pan: '平移',
  select: '选择',
  'draw-point': '绘制点',
  'draw-line': '绘制线',
  'draw-polygon': '绘制面',
  modify: '修改几何',
  delete: '点选删除'
}

/** 状态栏集中显示工作目标和地图读数，消息保留完整内容供悬停查看。 */
export function StatusBar({ onOpenBasemap }: { onOpenBasemap(): void }) {
  const message = useSyncExternalStore(subscribeCommandStatus, getCommandStatus)
  const tool = useWorkbenchStore((state) => state.activeTool)
  const readout = useWorkbenchStore((state) => state.mapReadout)
  const editLayerId = useWorkbenchStore((state) => state.editLayerId)
  const project = useProjectStore((state) => state.project)
  const selection = useLayerViewStore((state) => state.selection)
  const dirty = useProjectStore((state) => state.dirty)
  const { saving: savingData, unsavedCount } = useFeatureEditState()
  const target = requireMapContent(project).layers.find((layer) => layer.id === editLayerId)
  const epoch = useProjectStore(state => state.projectEpoch)
  const missingBasemapCredential = useWorkbenchStore(state => state.missingBasemapCredentialEpoch === epoch)
  const entries = useTaskLogStore(state => state.entries)
  const running = entries.filter(entry => entry.projectEpoch === epoch && entry.status === 'running').length
  const identify = useWorkbenchStore(state => state.identifyActive)
  return (
    <footer className="status-bar">
      {missingBasemapCredential && (
        <Button variant="ghost" className="status-item status-item--pending" onClick={onOpenBasemap}
          aria-label="补填天地图密钥" title="当前临时显示 OpenStreetMap，点击补填天地图密钥">
          补填底图密钥
        </Button>
      )}
      <span className="status-message" role="status" title={message}>
        {message || '就绪'}
      </span>
      <span className="status-item">
        <MousePointer2 size={12} />
        {identify ? '识别' : TOOL_LABELS[tool]}
        {target ? ` · ${target.name}` : ''}
      </span>
      {!!selection.featureIds.length && (
        <span className="status-item">选中 {selection.featureIds.length}</span>
      )}
      <span className="status-item status-coordinate">
        {readout || '移动指针查看坐标'}
      </span>
      <MapProjectionControl />
      <Button variant="ghost" onClick={viewCommands.openTaskLog} title="打开任务中心">任务{running ? ` ${running}` : ''}</Button>
      <Button variant="ghost" onClick={viewCommands.openDiagnostics} title="打开诊断中心">诊断</Button>
      <span className="status-item">{dirty ? '配置待保存' : '配置已保存'}</span>
      {(savingData || unsavedCount > 0) && <span className="status-item status-item--pending">
        {savingData ? '正在保存数据…' : '数据待提交'}
      </span>}
    </footer>
  )
}
