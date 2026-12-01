import { stringifyGeoJson, type GisFeature } from '@desktop-webgis/project'
import { featuresToCsv, pointsToCoordinateCsv, type CrsPresetCode } from '@desktop-webgis/vector-io'

export type ExportFormat = 'geojson' | 'csv' | 'coordinate-csv'
export type CoordinateExportCrs = CrsPresetCode

/** 将导出快照转换为文件内容，并保持项目坐标独立。 */
export function serializeVectorExport(features: GisFeature[], format: ExportFormat, targetCrs: CoordinateExportCrs): { content: string; extension: string } {
  if (!features.length) throw new Error('当前导出范围没有要素。')
  if (format === 'geojson') return { content: stringifyGeoJson(features), extension: 'geojson' }
  const content = format === 'coordinate-csv'
    ? pointsToCoordinateCsv(features, { code: 'EPSG:4326' }, { code: targetCrs })
    : featuresToCsv(features, { formulaGuard: true })
  if (!content) throw new Error('当前导出范围没有要素。')
  return { content, extension: 'csv' }
}
