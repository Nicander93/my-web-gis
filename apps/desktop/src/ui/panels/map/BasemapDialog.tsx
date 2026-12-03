import { useState } from 'react'
import { Button, Input, Select } from 'antd'
import type { BasemapConfig } from '@desktop-webgis/project'
import { useProjectStore } from '@/project/project.store'
import { useWorkbenchStore } from '@/stores/workbench.store'
import { mapCommands } from '@/commands/map.commands'
import { EditorDialog } from '@/ui/components/EditorDialog'

const basemaps = [
  { value: 'osm', label: 'OpenStreetMap' },
  { value: 'vector', label: '天地图 · 矢量' },
  { value: 'imagery', label: '天地图 · 影像' },
  { value: 'terrain', label: '天地图 · 地形' },
  { value: 'xyz', label: '自定义 XYZ' }
] as const
type Choice = typeof basemaps[number]['value'] | 'current'

/** 选择项目底图，密钥由系统凭据库单独保存。 */
export function BasemapDialog({ current, onClose }: { current: BasemapConfig; onClose(): void }) {
  const epoch = useProjectStore(state => state.projectEpoch)
  const missingCredential = useWorkbenchStore(state => state.missingBasemapCredentialEpoch === epoch)
  const [choice, setChoice] = useState<Choice>(current.type === 'tianditu' ? current.mapType
    : current.type === 'google-map-tiles' ? 'current' : current.type)
  const [template, setTemplate] = useState(current.type === 'xyz' ? current.url : '')
  const [attribution, setAttribution] = useState(current.type === 'xyz' ? current.attribution ?? '' : '')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tianditu = choice === 'vector' || choice === 'imagery' || choice === 'terrain'

  async function apply() {
    setBusy(true)
    setError('')
    try {
      if (choice !== 'current') {
        const config: BasemapConfig = choice === 'osm' ? { type: 'osm' } : choice === 'xyz'
          ? { type: 'xyz', url: template.trim(), attribution: attribution.trim() || undefined,
              ...(current.type === 'xyz' && current.url === template.trim() ? { maxZoom: current.maxZoom } : {}) }
          : { ...(current.type === 'tianditu' ? current : { type: 'tianditu', credential: '' }), mapType: choice }
        await mapCommands.setBasemap(config, token.trim())
      }
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '底图切换失败')
    } finally {
      setBusy(false)
    }
  }

  return <EditorDialog title="切换底图" busy={busy} onClose={onClose}
    fallbackFocus={() => document.querySelector<HTMLElement>('.map-canvas')}>
    <form onSubmit={event => { event.preventDefault(); void apply() }}>
      <div className="dialog-body">
        <label className="editor-field"><span>底图来源</span>
          <Select<Choice> aria-label="底图来源" value={choice} disabled={busy} virtual={false}
            options={current.type === 'google-map-tiles' ? [{ value: 'current', label: '保留当前底图' }, ...basemaps] : [...basemaps]}
            onChange={value => { setChoice(value); setError('') }} />
        </label>
        {tianditu && missingCredential && <p className="muted">本机缺少天地图密钥，当前临时显示 OpenStreetMap。补填后即可切回天地图。</p>}
        {tianditu && <label className="editor-field"><span>天地图服务密钥</span>
          <Input.Password aria-label="天地图服务密钥" autoComplete="off" value={token} disabled={busy}
            placeholder={current.type === 'tianditu' && !missingCredential ? '留空沿用本项目的密钥' : '输入天地图开放平台的密钥'}
            onChange={event => setToken(event.target.value)} />
        </label>}
        {choice === 'xyz' && <>
          <label className="editor-field"><span>瓦片地址</span><Input aria-label="瓦片地址" value={template}
            disabled={busy} placeholder="https://example.com/{z}/{x}/{y}.png" onChange={event => setTemplate(event.target.value)} /></label>
          <label className="editor-field"><span>地图署名</span><Input aria-label="地图署名" value={attribution}
            disabled={busy} onChange={event => setAttribution(event.target.value)} /></label>
          <p className="muted">使用有权访问、按 Web 墨卡托对齐的瓦片服务。地址会随项目保存，请勿在路径中填写密钥。</p>
        </>}
        {error && <p role="alert" className="editor-error">{error}</p>}
      </div>
      <footer className="dialog-footer">
        <Button disabled={busy} onClick={onClose}>取消</Button>
        <Button type="primary" htmlType="submit" loading={busy}>应用底图</Button>
      </footer>
    </form>
  </EditorDialog>
}
