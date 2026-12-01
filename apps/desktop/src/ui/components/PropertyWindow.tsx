import { useLayoutEffect, useState, type ReactNode } from 'react'
import { registerWorkspaceDraft } from '@/stores/workspace-drafts'
import { Button, Input, Menu } from 'antd'
import { EditorDialog } from './EditorDialog'
import { ModelessWindow } from './ModelessWindow'
import './property-window.css'

interface Props {
  title: string
  subtitle: string
  dirty: boolean
  categories: Array<{ key: string; label: string }>
  section: string
  onSection(section: string): void
  query: string
  onQuery(query: string): void
  onClose(): void
  children: ReactNode
  footer: ReactNode
  hidden?: boolean
}

const minimumSize = { width: 340, height: 300 }

/** 非模态窗框；草稿和项目归属仍然由具体功能负责。 */
export function PropertyWindow({ title, subtitle, dirty, categories, section, onSection, query, onQuery, onClose, children, footer, hidden }: Props) {
  useLayoutEffect(() => dirty ? registerWorkspaceDraft('请先应用或取消完整属性窗口中的编辑。', undefined, 'property') : undefined, [dirty])
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  function requestClose() {
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }

  return <>
    <ModelessWindow title={title} subtitle={dirty ? `${subtitle} · 未应用` : subtitle}
      className="scene-property-window" closeLabel="关闭完整属性" width={670} height={514}
      minimumSize={minimumSize} hidden={hidden} footer={footer} onClose={requestClose}>
      <div className="scene-property-window__search"><Input.Search aria-label="搜索属性字段" placeholder="搜索字段名称或 API 名称" value={query} onChange={event => onQuery(event.target.value)} allowClear />{query && <small>当前分类：{categories.find(item => item.key === section)?.label}</small>}</div>
      <div className="scene-property-window__body"><Menu selectedKeys={[section]} items={categories} onClick={({ key }) => onSection(key)} /><div className="scene-property-window__fields">{children}</div></div>
    </ModelessWindow>
    {confirmDiscard && <EditorDialog title="放弃属性修改？" onClose={() => setConfirmDiscard(false)}>
      <div className="dialog-body"><p>关闭完整属性窗口会丢弃尚未应用的修改。</p></div>
      <footer className="dialog-footer">
        <Button type="primary" onClick={() => setConfirmDiscard(false)}>继续编辑</Button>
        <Button danger onClick={onClose}>放弃修改</Button>
      </footer>
    </EditorDialog>}
  </>
}
