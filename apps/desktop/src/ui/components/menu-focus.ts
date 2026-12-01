const focusOrigins = new WeakMap<Element, HTMLElement>()

/** 弹出菜单卸载后，打开的窗口仍可把焦点还给原来的入口。 */
export function rememberMenuFocusOrigin(menu: Element, origin: HTMLElement): void {
  focusOrigins.set(menu, origin)
}

export function captureFocusReturnTarget(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return null
  const menu = active.closest('[role="menu"]')
  return (menu && focusOrigins.get(menu)) || active
}
