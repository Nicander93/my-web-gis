import { expect, test } from '@playwright/test'
import { createCesiumScene } from '@desktop-webgis/cesium-scene-schema'

test('长场景树在预览前后保留滚动和屏幕外对象的键盘访问', async ({ page }, testInfo) => {
  test.setTimeout(60_000)
  await page.route('**/*tile.openstreetmap.org/**', route => route.abort())
  if (testInfo.project.use.colorScheme === 'dark') {
    await page.addInitScript(() => localStorage.setItem('desktop-webgis.preferences', JSON.stringify({
      state: { theme: 'dark', density: 'standard', fontSize: 14 }, version: 1
    })))
  }
  await page.goto('/')
  if (testInfo.project.use.colorScheme === 'dark') {
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  }
  await page.getByRole('button', { name: '三维场景', exact: true }).click()
  await expect(page.locator('.scene3d-footer__state')).toHaveText('就绪', { timeout: 30_000 })
  const scene = createCesiumScene()
  scene.nodes = Array.from({ length: 160 }, (_, index) => ({
    id: `node-${index}`, name: `观测站 ${index}`, type: 'graphic', visible: true,
    properties: {}, style: { color: '#158377', width: 2, pointSize: 8 },
    geometry: { type: 'point', heightMode: 'absolute', positions: [[116.39 + index % 20 * .001, 39.9, 20]] }
  }))
  const transfer = await page.evaluateHandle(contents => {
    const data = new DataTransfer()
    data.items.add(new File([contents], 'scene-tree-preview.scene.json', { type: 'application/json' }))
    return data
  }, JSON.stringify(scene))
  await page.getByRole('main', { name: '三维场景编辑器' }).dispatchEvent('drop', { dataTransfer: transfer })
  await transfer.dispose()
  const tree = page.getByRole('complementary', { name: '场景对象面板' })
  const scroller = tree.locator('.scene3d-panel__scroll')
  const last = tree.getByRole('button', { name: /观测站 159/, exact: false }).filter({ has: page.getByText('观测站 159', { exact: true }) })
  await expect(last).toBeAttached({ timeout: 30_000 })
  await expect(page.locator('.scene3d-footer__state')).toHaveText('就绪', { timeout: 30_000 })
  const scrollHeight = await scroller.evaluate(element => element.scrollHeight)
  expect(scrollHeight).toBeGreaterThan(5000)
  await last.focus()
  await expect(last).toBeInViewport()
  await last.press('Enter')
  await expect(last).toHaveAttribute('aria-pressed', 'true')
  const before = await scroller.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight }))
  expect(before.top).toBeGreaterThan(0)
  expect(before.height).toBe(scrollHeight)
  await page.getByRole('button', { name: '预览', exact: true }).click()
  await expect(tree).toHaveCount(0)
  await page.getByRole('button', { name: '退出预览', exact: true }).press('Escape')
  await expect(last).toHaveAttribute('aria-pressed', 'true')
  expect(await scroller.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight }))).toEqual(before)
})
