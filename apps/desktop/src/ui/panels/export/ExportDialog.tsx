import { layerContentCommands } from '@/commands/layer-content.commands'
import { useFeaturesByDataset } from '@/project/datasets/feature-data'
import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorDialog } from '@/ui/components/EditorDialog'
import { inferLayerStyleKind, type GisFeature } from '@desktop-webgis/project'
import {
  type ExportFormat,
  type CoordinateExportCrs
} from './serializeVectorExport'
import { prepareVectorExport } from './export-worker'
import { CRS_PRESETS } from '@desktop-webgis/vector-io'
import { useProjectStore } from '@/project/project.store'
import { useLayerViewStore } from '@/stores/layer-view.store'
import { pickSaveFile, writeTextFile } from '@/platform/files'
import { emitCommandStatus } from '@/platform/command-status'
import { getLayerCapabilities } from '@/commands/layer.commands'
import type { ExportDialogMode } from '@/commands/project.commands'
import {
  EXPORT_SCOPE_LABELS,
  countExportScopes,
  defaultTableView,
  findLayer,
  resolveExportFeatures,
  type ExportScope
} from './exportScopes'

export type { ExportFormat } from './serializeVectorExport'

const phaseMessage = {
  choosing: '请选择保存位置。',
  preparing: '正在准备导出文件…',
  writing: '正在写入文件…'
}

interface ExportDialogProps {
  open: boolean
  onClose: () => void
  /** 可选的固定图层；默认取当前选中的图层。 */
  layerId?: string | null
  /** P14：导出和复制打开同一个对话框，只是主操作不同。 */
  mode?: ExportDialogMode
}

export function ExportDialog({
  open,
  onClose,
  layerId,
  mode = 'export'
}: ExportDialogProps) {
  const project = useProjectStore((s) => s.project)
  const featuresByDataset = useFeaturesByDataset()
  const selection = useLayerViewStore((s) => s.selection)
  const selectedLayerId = useLayerViewStore((s) => s.selectedLayerId)
  const copyFeaturesToLocalLayer = layerContentCommands.copyFeaturesToLocalLayer

  const targetLayerId = layerId ?? selectedLayerId
  const layer = findLayer(project, targetLayerId)
  const allFeatures = layer ? (featuresByDataset[layer.datasetId] ?? []) : []

  const layerSession = useLayerViewStore((s) =>
    targetLayerId ? s.sessions[targetLayerId] : undefined
  )
  const tableView = useMemo(
    () => ({
      searchQuery: layerSession?.attributeTable?.searchQuery ?? '',
      selectedOnly: layerSession?.attributeTable?.selectedOnly ?? false,
      sortField: layerSession?.attributeTable?.sortField ?? null,
      sortDirection: (layerSession?.attributeTable?.sortDirection ?? 'asc') as
        'asc' | 'desc'
    }),
    [layerSession]
  )

  const [scope, setScope] = useState<ExportScope>('all')
  const [format, setFormat] = useState<ExportFormat>('geojson')
  const [coordinateCrs, setCoordinateCrs] =
    useState<CoordinateExportCrs>('EPSG:4326')
  const job = useRef<AbortController | null>(null)
  const [phase, setPhase] = useState<keyof typeof phaseMessage | null>(null)
  const busy = phase !== null
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setScope('all')
      setFormat('geojson')
      setCoordinateCrs('EPSG:4326')
      setPhase(null)
      setFeedback('')
      setError(null)
    }
    return () => {
      job.current?.abort()
      job.current = null
    }
  }, [open, targetLayerId])

  const counts = useMemo(() => {
    if (!open || !layer) {
      return { all: 0, 'layer-filter': 0, selection: 0, 'table-result': 0 }
    }
    return countExportScopes({
      layer,
      allFeatures,
      selection,
      tableView: tableView ?? defaultTableView()
    })
  }, [open, layer, allFeatures, selection, tableView])

  const currentCount = counts[scope]

  if (!open) return null

  function handleClose(): void {
    setError(null)
    onClose()
  }

  function takeSnapshot(): GisFeature[] {
    if (!layer) return []
    return resolveExportFeatures({
      scope,
      layer,
      allFeatures,
      selection,
      tableView
    })
  }

  async function handleExport(): Promise<void> {
    if (job.current) return
    if (!layer) {
      setError('请先选择图层')
      return
    }
    const caps = getLayerCapabilities(layer.id)
    if (!caps.canExport) {
      setError('当前图层不支持矢量导出（服务瓦片图层不可导出为 GeoJSON/CSV）')
      emitCommandStatus('服务图层不支持矢量导出')
      return
    }
    if (currentCount === 0) {
      setError('当前导出范围为 0 个要素，未生成文件。')
      emitCommandStatus('导出取消：范围为空')
      return
    }

    const controller = new AbortController()
    job.current = controller
    setError(null)
    setFeedback('')
    try {
      // 记录点击时的不可变查询视图，原生选择器返回后仍按它导出。
      const request = { query: { scope, layer, allFeatures, selection, tableView }, format, coordinateCrs }
      function prepare() {
        setPhase('preparing')
        return prepareVectorExport(request, controller.signal)
      }
      // 点坐标导出先检查几何和字段冲突，再让用户选择文件位置。
      const coordinates = format === 'coordinate-csv' ? await prepare() : undefined
      if (controller.signal.aborted) return
      const extension = format === 'geojson' ? 'geojson' : 'csv'
      const suffix =
        format === 'coordinate-csv' ? `_${coordinateCrs.replace(':', '-')}` : ''
      const defaultName = `${layer.name || 'layer'}${suffix}.${extension}`
      setPhase('choosing')
      const path = await pickSaveFile({
        title: '导出数据',
        defaultPath: defaultName,
        filters: extension === 'csv'
          ? [{ name: 'CSV', extensions: ['csv'] }]
          : [{ name: 'GeoJSON', extensions: ['geojson', 'json'] }]
      })
      if (controller.signal.aborted) return
      if (!path) {
        setFeedback('已取消选择保存位置，可继续导出。')
        return
      }
      const serialized = coordinates ?? await prepare()
      if (controller.signal.aborted) return
      setPhase('writing')
      await writeTextFile(path, serialized.content)
      if (!controller.signal.aborted) {
        emitCommandStatus(`已导出 ${serialized.count} 个要素 → ${path}`)
        handleClose()
      }
    } catch (err) {
      if (controller.signal.aborted) return
      const message = err instanceof Error ? err.message : String(err)
      setError(`导出失败：${message}`)
      emitCommandStatus('导出失败')
    } finally {
      if (job.current === controller) {
        job.current = null
        setPhase(null)
        if (controller.signal.aborted) setFeedback('已取消准备文件，可继续导出。')
      }
    }
  }

  function handleCopyLocal(): void {
    if (!layer) {
      setError('请先选择图层')
      return
    }
    const caps = getLayerCapabilities(layer.id)
    if (!caps.canCopy) {
      setError('当前图层不支持复制为本地图层')
      emitCommandStatus('服务图层不支持复制为本地图层')
      return
    }
    const snapshot = takeSnapshot()
    if (snapshot.length === 0) {
      setError('当前范围为 0 个要素，未创建图层。')
      emitCommandStatus('复制取消：范围为空')
      return
    }

    const newName = `${layer.name}（副本）`
    const result = copyFeaturesToLocalLayer(
      snapshot,
      newName,
      inferLayerStyleKind(snapshot)
    )
    if (!result) {
      setError('复制失败')
      return
    }
    emitCommandStatus(
      `已复制为本地图层「${newName}」，共 ${snapshot.length} 个要素`
    )
    handleClose()
  }

  return (
    <EditorDialog
      title={mode === 'copy' ? '复制为本地图层' : '导出图层'}
      onClose={handleClose}
      busy={busy}
      className="export-dialog"
    >
      <div className="dialog-body">
        {!layer ? (
          <p className="export-empty">请先在图层面板选择一个矢量图层。</p>
        ) : (
          <>
            <p className="export-layer-name export-target">
              图层：<strong>{layer.name}</strong>
            </p>

            <fieldset className="export-fieldset" disabled={busy}>
              <legend>导出范围</legend>
              {(Object.keys(EXPORT_SCOPE_LABELS) as ExportScope[]).map(
                (key) => (
                  <label key={key} className="export-radio">
                    <input
                      type="radio"
                      name="export-scope"
                      checked={scope === key}
                      onChange={() => {
                        setScope(key)
                        setError(null)
                      }}
                    />
                    <span>
                      {EXPORT_SCOPE_LABELS[key]}
                      <span className="export-count">（{counts[key]}）</span>
                    </span>
                  </label>
                )
              )}
              <p className="export-hint">
                {mode === 'copy'
                  ? '确认后使用同一快照复制为本地图层；之后改动不影响本次结果。'
                  : '确认后使用同一快照导出；之后改动不影响本次结果。'}
              </p>
            </fieldset>

            {mode === 'export' && (
              <fieldset className="export-fieldset" disabled={busy}>
                <legend>导出格式</legend>
                <label className="export-radio">
                  <input
                    type="radio"
                    name="export-format"
                    checked={format === 'geojson'}
                    onChange={() => setFormat('geojson')}
                  />
                  <span>GeoJSON · 几何与属性</span>
                </label>
                <label className="export-radio">
                  <input
                    type="radio"
                    name="export-format"
                    checked={format === 'csv'}
                    onChange={() => setFormat('csv')}
                  />
                  <span>属性 CSV</span>
                </label>
                {mode === 'export' && (
                  <>
                    <label className="export-radio">
                      <input
                        type="radio"
                        name="export-format"
                        checked={format === 'coordinate-csv'}
                        onChange={() => setFormat('coordinate-csv')}
                      />
                      <span>点坐标 CSV（X、Y、坐标系 + 属性）</span>
                    </label>
                    {format === 'coordinate-csv' && (
                      <label>
                        目标坐标系{' '}
                        <select
                          value={coordinateCrs}
                          onChange={(event) =>
                            setCoordinateCrs(
                              event.target.value as CoordinateExportCrs
                            )
                          }
                          disabled={busy}
                        >
                          {CRS_PRESETS.map((preset) => (
                            <option key={preset.code} value={preset.code}>
                              {preset.name}（{preset.code}）
                            </option>
                          ))}
                        </select>
                        <p className="export-hint">
                          仅支持单点；新增 id、x、y、crs
                          列，同名属性冲突时拒绝导出。仅转换导出快照，不更改项目；Z
                          不写入 CSV。重新导入时请选择相同坐标系。Web Mercator
                          米制坐标不代表准确地面距离。
                        </p>
                      </label>
                    )}
                  </>
                )}
                {format === 'geojson' && (
                  <p className="export-hint">
                    GeoJSON 固定输出 WGS84
                    经度/纬度；地图显示投影不改变导出坐标。
                  </p>
                )}
                {format !== 'geojson' ? (
                  <details className="property-section">
                    <summary>CSV 输出说明</summary>
                    <p className="export-hint export-formula-help">
                      CSV 默认启用电子表格公式防护：以 <code>=</code>{' '}
                      <code>+</code> <code>-</code> <code>@</code>{' '}
                      或制表符/回车开头的单元格会加上前导 <code>&apos;</code>
                      ，避免 Excel / LibreOffice 将其当作公式执行。GeoJSON
                      不受此处理，始终保留原始字符串。
                    </p>
                  </details>
                ) : null}
              </fieldset>
            )}

            {currentCount === 0 ? (
              <p className="export-warn">
                当前范围无要素，不会生成文件或图层。
              </p>
            ) : null}
          </>
        )}
      </div>

      <p className="export-feedback" role="status">{phase ? phaseMessage[phase] : feedback}</p>
      {error && <p className="export-error export-feedback" role="alert">{error}</p>}
      <footer className="dialog-footer">
        <button
          type="button"
          className="button-secondary"
          onClick={phase === 'preparing' ? () => job.current?.abort() : handleClose}
          disabled={busy && phase !== 'preparing'}
        >
          {phase === 'preparing' ? '取消准备' : '取消'}
        </button>
        {mode === 'copy' ? (
          <button
            type="button"
            className="button-primary"
            onClick={handleCopyLocal}
            disabled={!layer || busy || currentCount === 0}
            title="将当前范围复制为独立本地图层（独立 Dataset）"
          >
            复制为本地图层
          </button>
        ) : (
          <button
            type="button"
            className="button-primary"
            onClick={() => void handleExport()}
            disabled={!layer || busy || currentCount === 0}
          >
            导出
          </button>
        )}
      </footer>
    </EditorDialog>
  )
}
