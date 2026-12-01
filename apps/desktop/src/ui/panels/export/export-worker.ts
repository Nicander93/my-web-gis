import type { ExportRowsQuery } from './exportScopes'
import type { CoordinateExportCrs, ExportFormat } from './serializeVectorExport'

export interface VectorExportRequest {
  query: ExportRowsQuery
  format: ExportFormat
  coordinateCrs: CoordinateExportCrs
}

interface PreparedExport {
  content: string
  count: number
}

/** 在后台生成导出内容；终止任务会释放该次导出的数据。 */
export async function prepareVectorExport(request: VectorExportRequest, signal: AbortSignal): Promise<PreparedExport> {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' })
  let abort: () => void = () => {}
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }: MessageEvent<PreparedExport | { error: string }>) => {
        if ('error' in data) reject(new Error(data.error))
        else resolve(data)
      }
      worker.onerror = (event) => reject(new Error(event.message || '无法生成导出文件。'))
      worker.onmessageerror = () => reject(new Error('无法读取导出结果。'))
      worker.postMessage(request)
    })
  } finally {
    signal.removeEventListener('abort', abort)
    worker.terminate()
  }
}
