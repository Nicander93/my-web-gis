import { MenuBar } from './header/MenuBar'
import { Toolbar } from './header/Toolbar'
import { useProjectStore } from '@/project/project.store'
import { getProjectType } from '@/project/project-type'
import { isTauri } from '@tauri-apps/api/core'
import { WindowControls } from './header/WindowControls'
import { RecoveryDraftHost } from '@/ui/panels/project/RecoveryDraftHost'

/** 项目身份与完整菜单常驻，常用命令按任务分组。 */
export function Header({ showToolbar = true, onOpenBasemap }: { showToolbar?: boolean; onOpenBasemap(): void }) {
  const project = useProjectStore((state) => state.project)
  const dirty = useProjectStore((state) => state.dirty)
  const type = getProjectType(project)
  const native = isTauri()
  return (
    <header className="app-header">
      <div className={`window-bar${native ? ' window-bar--native' : ''}`}>
        <div className="brand-lockup">
          <span className="brand-mark">
            <img src="/brand/logo.png" alt="my-web-gis" width={20} height={20} />
          </span>
          <strong>my-web-gis</strong>
          <span className="window-separator" />
          <MenuBar hasProject={showToolbar} />
        </div>
        <div className="window-context" data-tauri-drag-region={native ? '' : undefined}>
          <span
            className="workspace-name"
            title={showToolbar ? project.metadata.name : undefined}
            data-tauri-drag-region={native ? '' : undefined}
          >
            {showToolbar
              ? project.metadata.name === 'Untitled Project'
                ? '未命名二维地图'
                : project.metadata.name
              : '未打开项目'}
          </span>
          {showToolbar && (
            <span className="project-kind" data-tauri-drag-region={native ? '' : undefined}>
              {type === '3d' ? '三维场景' : '二维地图'}
            </span>
          )}
          {dirty && (
            <span className="project-dirty" role="status" data-tauri-drag-region={native ? '' : undefined}>
              未保存
            </span>
          )}
        </div>
        <RecoveryDraftHost />
        {native && <WindowControls />}
      </div>
      {type === '2d' && showToolbar && <Toolbar onOpenBasemap={onOpenBasemap} />}
    </header>
  )
}
