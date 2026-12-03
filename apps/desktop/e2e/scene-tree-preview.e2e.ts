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

test('三维预览的属性弹窗随相机移动，关闭弹窗不退出预览', async ({ page }, info) => {
  if (info.project.name === 'compact') {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
    await page.addInitScript(() => localStorage.setItem('desktop-webgis.preferences',
      JSON.stringify({ state: { theme: 'dark', fontSize: 14 }, version: 1 })))
  }
  await page.goto('/')
  await page.getByRole('button', { name: '三维场景', exact: true }).click()
  const ready = page.locator('.scene3d-footer__state')
  await expect(ready).toHaveText('就绪', { timeout: 30_000 })
  const scene = createCesiumScene()
  scene.camera.pitch = -90
  scene.nodes = [{
    id: 'popup-point', name: '弹窗观测点', type: 'graphic', visible: true,
    properties: { label: '预览属性' }, popup: { fields: [{ field: 'label' }] },
    style: { color: '#158377', width: 2, pointSize: 28 },
    geometry: { type: 'point', heightMode: 'absolute', positions: [[116.391, 39.907, 20]] }
  }]
  const transfer = await page.evaluateHandle(contents => {
    const data = new DataTransfer()
    data.items.add(new File([contents], 'preview-popup.scene.json', { type: 'application/json' }))
    return data
  }, JSON.stringify(scene))
  await page.getByRole('main', { name: '三维场景编辑器' }).dispatchEvent('drop', { dataTransfer: transfer })
  await transfer.dispose()
  await expect(page.getByText('弹窗观测点', { exact: true })).toBeAttached({ timeout: 30_000 })
  await expect(ready).toHaveText('就绪', { timeout: 30_000 })
  await page.getByRole('button', { name: '预览', exact: true }).click()
  const canvas = page.locator('.scene3d-canvas__viewport canvas')
  const bounds = (await canvas.boundingBox())!
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2
  await page.mouse.click(x, y)
  const popup = page.getByRole('dialog', { name: '对象属性', exact: true })
  await expect(popup).toContainText('预览属性')
  if (info.project.name === 'compact') {
    await expect(popup).toHaveCSS('animation-duration', '0s')
    await expect(popup).not.toHaveCSS('background-color', 'rgb(255, 255, 255)')
  }
  const before = await popup.evaluate(element => element.style.transform)
  await page.mouse.move(x, y + 75)
  await page.mouse.down()
  await page.mouse.move(x + 90, y + 65, { steps: 12 })
  await expect.poll(() => popup.evaluate(element => element.style.transform)).not.toBe(before)
  const box = (await popup.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(bounds.x + 11)
  expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width - 11)
  await page.mouse.up()
  await popup.getByRole('button', { name: '关闭属性弹窗', exact: true }).focus()
  await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await expect(canvas).toBeFocused()
  await expect(page.getByRole('button', { name: '退出预览', exact: true })).toBeVisible()
})
