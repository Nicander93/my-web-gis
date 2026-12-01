import { requireMapContent } from '@desktop-webgis/project'
import {
  applyFieldFilter,
  cloneValue,
  sortFeatures,
  type GisFeature
} from '@desktop-webgis/project'
import type { Layer, Project, SelectionState } from '@desktop-webgis/project'

/** Four export scopes per plan §4.2. */
export type ExportScope = 'all' | 'layer-filter' | 'selection' | 'table-result'

export interface TableViewState {
  searchQuery: string
  selectedOnly: boolean
  sortField: string | null
  sortDirection: 'asc' | 'desc'
}

export interface ExportScopeCounts {
  all: number
  'layer-filter': number
  selection: number
  'table-result': number
}

export const EXPORT_SCOPE_LABELS: Record<ExportScope, string> = {
  all: '全部（图层全部要素）',
  'layer-filter': '图层筛选结果（F）',
  selection: '当前选中（S）',
  'table-result': '当前表格结果'
}

function queryTableRows(rows: GisFeature[], tableView: TableViewState, selectedIds: ReadonlySet<string>): GisFeature[] {
  if (tableView.selectedOnly) rows = rows.filter(feature => selectedIds.has(feature.id))
  const query = tableView.searchQuery.trim().toLowerCase()
  return query
    ? rows.filter(feature => Object.values(feature.properties).some(value => String(value ?? '').toLowerCase().includes(query)))
    : rows
}

export interface ExportRowsQuery {
  scope: ExportScope
  layer: Layer
  allFeatures: GisFeature[]
  selection: SelectionState
  tableView: TableViewState
}

/** 保留当前查询的行引用，供已拥有独立数据的后台任务读取。 */
export function selectExportRows(args: ExportRowsQuery): GisFeature[] {
  const { scope, layer, allFeatures, selection, tableView } = args
  if (scope === 'all') return allFeatures
  const filtered = applyFieldFilter(allFeatures, layer.filter)
  const selectedIds = new Set(selection.layerId === layer.id ? selection.featureIds : [])

  let rows: GisFeature[]
  switch (scope) {
    case 'layer-filter':
      rows = filtered
      break
    case 'selection': {
      rows = filtered.filter((f) => selectedIds.has(f.id))
      break
    }
    case 'table-result': {
      rows = sortFeatures(queryTableRows(filtered, tableView, selectedIds), tableView.sortField
        ? [
          { field: tableView.sortField, direction: tableView.sortDirection }
        ] : [])
      break
    }
  }

  return rows
}

/** 复制操作的快照独立于源图层，后续可作为新图层编辑。 */
export function resolveExportFeatures(args: ExportRowsQuery): GisFeature[] {
  return cloneValue(selectExportRows(args))
}

export function countExportScopes(args: Omit<ExportRowsQuery, 'scope'>): ExportScopeCounts {
  const { layer, allFeatures, selection, tableView } = args
  const filtered = applyFieldFilter(allFeatures, layer.filter)
  const selectedIds = new Set(selection.layerId === layer.id ? selection.featureIds : [])
  return {
    all: allFeatures.length,
    'layer-filter': filtered.length,
    selection: selectedIds.size ? filtered.filter(feature => selectedIds.has(feature.id)).length : 0,
    'table-result': queryTableRows(filtered, tableView, selectedIds).length
  }
}

export function defaultTableView(): TableViewState {
  return {
    searchQuery: '',
    selectedOnly: false,
    sortField: null,
    sortDirection: 'asc'
  }
}

export function findLayer(project: Project, layerId: string | null): Layer | null {
  if (!layerId) return null
  return requireMapContent(project).layers.find((l) => l.id === layerId) ?? null
}
