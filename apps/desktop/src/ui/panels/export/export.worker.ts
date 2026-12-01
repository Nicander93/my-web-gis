import { selectExportRows } from './exportScopes'
import { serializeVectorExport } from './serializeVectorExport'
import type { VectorExportRequest } from './export-worker'

self.onmessage = ({ data }: MessageEvent<VectorExportRequest>) => {
  try {
    const rows = selectExportRows(data.query)
    const { content } = serializeVectorExport(rows, data.format, data.coordinateCrs)
    self.postMessage({ content, count: rows.length })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
