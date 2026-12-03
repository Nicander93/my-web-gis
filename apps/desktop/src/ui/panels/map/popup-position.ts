export interface PopupBounds {
  left: number
  top: number
  right: number
  bottom: number
}

interface PopupSize {
  width: number
  height: number
}

const margin = 12

/** 优先沿用锚点旁的位置，再查找离它最近且能完整容纳弹窗的空位。 */
export function findPopupPosition(left: number, top: number, size: PopupSize, viewport: number[], obstacles: PopupBounds[]) {
  const maxLeft = viewport[0] - size.width - margin
  const maxTop = viewport[1] - size.height - margin
  if (maxLeft < margin || maxTop < margin) return undefined

  const clampLeft = (x: number) => Math.max(margin, Math.min(x, maxLeft))
  const clampTop = (y: number) => Math.max(margin, Math.min(y, maxTop))
  const fits = (x: number, y: number) => obstacles.every(box =>
    x + size.width <= box.left || x >= box.right || y + size.height <= box.top || y >= box.bottom
  )
  const preferred = [clampLeft(left), clampTop(top)]
  if (fits(preferred[0], preferred[1])) return preferred

  // 任意可行矩形都能推到首选位置、视口边缘或面板边缘之一。
  const columns = [preferred[0]], rows = [preferred[1]]
  for (const box of obstacles) {
    columns.push(clampLeft(box.left - size.width), clampLeft(box.right))
    rows.push(clampTop(box.top - size.height), clampTop(box.bottom))
  }

  let best: number[] | undefined, nearest = Infinity
  for (const x of columns) {
    for (const y of rows) {
      const distance = (x - left) ** 2 + (y - top) ** 2
      if (distance >= nearest || !fits(x, y)) continue
      nearest = distance
      best = [x, y]
    }
  }
  return best
}
