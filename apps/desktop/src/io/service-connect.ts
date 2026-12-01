import {
  fetchCapabilitiesXml,
  formatOgcErrorMessage,
  listSelectableLayers,
  normalizeServiceUrl,
  parseCapabilitiesXml,
  type OgcServiceType,
  type ServiceAuthInput,
  type ServiceDescription,
  type ServiceLayerInfo
} from '@desktop-webgis/ogc-io'
import { fetchTextPreferNative } from '@/platform/native-http'
import {
  canPersistCredentialsSafely,
  deleteSessionCredential,
  persistCredentialSecurely,
  putSessionCredential
} from '@/platform/credentials'

export type ConnectAuthForm =
  | { mode: 'none' }
  | { mode: 'query-token'; param: string; token: string }
  | { mode: 'bearer'; token: string }

export interface ConnectServiceInput {
  url: string
  service: OgcServiceType | 'auto'
  version?: string
  auth: ConnectAuthForm
  timeoutMs?: number
  signal?: AbortSignal
  /** Monotonic generation — 忽略 stale responses when description inputs change. */
  generation: number
}

export interface ConnectServiceSuccess {
  ok: true
  generation: number
  shareableUrl: string
  description: ServiceDescription
  selectable: ServiceLayerInfo[]
  /** 提供认证时返回凭据引用的键；Dataset 上只保存这个键。 */
  credentialRefKey?: string
  authMode: ConnectAuthForm['mode']
  tokenParam?: string
}

export interface ConnectServiceFailure {
  ok: false
  generation: number
  message: string
}

export type ConnectServiceResult = ConnectServiceSuccess | ConnectServiceFailure

function detectServiceFromUrl(url: URL): OgcServiceType {
  for (const [name, value] of url.searchParams) {
    if (name.toLowerCase() !== 'service') continue
    const service = value.trim().toUpperCase()
    if (service === 'WMS' || service === 'WMTS' || service === 'WFS') return service
  }
  const path = url.pathname.toLowerCase()
  if (path.includes('wmts')) return 'WMTS'
  if (path.includes('wfs')) return 'WFS'
  return 'WMS'
}

/**
 * 连接一个 OGC 服务：规范化 URL、拉取 Capabilities、解析结果。
 * 不会往项目里添加图层。
 */
export async function connectService(input: ConnectServiceInput): Promise<ConnectServiceResult> {
  const generation = input.generation
  try {
    input.signal?.throwIfAborted()
    const normalized = normalizeServiceUrl(input.url, {
      tokenParamNames: input.auth.mode === 'query-token' ? [input.auth.param] : undefined
    })

    let auth: ServiceAuthInput = { mode: 'none' }
    let tokenParam: string | undefined

    if (input.auth.mode === 'query-token') {
      if (!input.auth.token.trim()) {
        return { ok: false, generation, message: '请填写 Query Token 值' }
      }
      auth = {
        mode: 'query-token',
        param: input.auth.param || 'token',
        token: input.auth.token
      }
      tokenParam = auth.param
    } else if (input.auth.mode === 'bearer') {
      if (!input.auth.token.trim()) {
        return { ok: false, generation, message: '请填写 Bearer Token' }
      }
      auth = { mode: 'bearer', token: input.auth.token }
    }

    const service: OgcServiceType =
      input.service === 'auto' ? detectServiceFromUrl(normalized.url) : input.service

    const xmlResult = await fetchCapabilitiesXml({
      url: normalized.shareableUrl,
      service,
      version: input.version,
      auth,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
      fetchImpl: ((url, init) =>
        fetchTextPreferNative(String(url), {
          headers: init?.headers as Record<string, string> | undefined,
          signal: init?.signal ?? undefined,
          timeoutMs: input.timeoutMs
        })) as typeof fetch
    })

    if (input.signal?.aborted) {
      return { ok: false, generation, message: '已取消连接。' }
    }

    const description = parseCapabilitiesXml(xmlResult.xml, {
      shareableUrl: xmlResult.shareableUrl,
      hint: service
    })
    const selectable = listSelectableLayers(description)
    const credentialRefKey = input.auth.mode === 'none' ? undefined : putSessionCredential({
      kind: input.auth.mode,
      param: tokenParam,
      value: input.auth.token
    })

    if (credentialRefKey && canPersistCredentialsSafely()) {
      await persistCredentialSecurely(credentialRefKey)
    }
    if (input.signal?.aborted) {
      if (credentialRefKey) deleteSessionCredential(credentialRefKey)
      return { ok: false, generation, message: '已取消连接。' }
    }

    return {
      ok: true,
      generation,
      shareableUrl: xmlResult.shareableUrl,
      description,
      selectable,
      credentialRefKey,
      authMode: input.auth.mode,
      tokenParam
    }
  } catch (err) {
    return {
      ok: false,
      generation,
      message: input.signal?.aborted ? '已取消连接。' : formatOgcErrorMessage(err)
    }
  }
}
