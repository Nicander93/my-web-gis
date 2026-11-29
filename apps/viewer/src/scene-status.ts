type SceneStatusKind = 'loading' | 'ready' | 'warning' | 'error'

/** 成功提示自行淡出。需要处理的信息保留在当前视图。 */
export function createSceneStatus(container: HTMLElement, text: HTMLElement, retry: HTMLButtonElement) {
  let timeout: ReturnType<typeof setTimeout> | undefined
  let previousKind: SceneStatusKind | undefined

  return (message: string, kind: SceneStatusKind, canRetry = false) => {
    if (text.textContent === message && previousKind === kind && retry.hidden === !canRetry) return
    previousKind = kind
    clearTimeout(timeout)
    text.textContent = message
    retry.hidden = !canRetry
    container.classList.remove('scene-status--quiet')
    container.classList.toggle('scene-status--error', kind === 'error')
    if (kind === 'ready') timeout = setTimeout(() => container.classList.add('scene-status--quiet'), 1800)
  }
}
