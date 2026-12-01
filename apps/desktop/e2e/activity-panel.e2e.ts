import { expect, test, type Page } from '@playwright/test'
test.use({ actionTimeout: 15_000, screenshot: 'off', trace: { mode: 'retain-on-failure', screenshots: false } })
async function snapshot(page: Page) { return page.evaluate(async () => { const { projectSession } = await import(performance.getEntriesByType('resource').map(entry => entry.name).filter(name => new URL(name).pathname === '/src/project/project-session.ts').at(-1) ?? '/src/project/project-session.ts'); return projectSession.getSnapshot() }) }
async function importRows(page: Page, name: string) {
  await page.getByRole('tab', { name: '数据', exact: true }).click()
  await page.getByRole('region', { name: '二维功能区' }).getByRole('button', { name: '添加数据', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({ name: `${name}.geojson`, mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [2, 0, 4].map((value, index) => ({
      type: 'Feature', id: `${name}-${index}`, properties: { value },
      geometry: { type: 'Point', coordinates: [116 + index, 39] }
    })) })) })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
}
async function open(page: Page, name: string) {
  await page.getByRole('button', { name: '窗口', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name, exact: true }).click()
}
test.beforeEach(async ({ page, context }) => {
  test.setTimeout(120_000)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('**/*tile.openstreetmap.org/**', route => route.abort())
  await page.goto('/')
})

test('floating window cancels an active move or resize before Escape closes it', async ({ page }) => {
  await page.getByRole('button', { name: /^二维地图/ }).click()
  await open(page, '任务中心')
  const tasks = page.getByRole('dialog', { name: '任务中心' })
  const header = tasks.getByLabel('移动任务中心窗口', { exact: true })
  const resize = tasks.getByRole('separator', { name: '调整任务中心窗口大小' })
  const before = (await tasks.boundingBox())!
  const titleBar = (await header.boundingBox())!

  await page.mouse.move(titleBar.x + 50, titleBar.y + 12)
  await page.mouse.down()
  await page.mouse.move(titleBar.x + 50, titleBar.y - 30, { steps: 8 })
  await expect.poll(async () => (await tasks.boundingBox())?.y).toBeCloseTo(before.y - 42)
  await expect(tasks).toHaveCSS('top', `${before.y}px`)
  await page.keyboard.press('ArrowUp')
  await expect.poll(async () => (await tasks.boundingBox())?.y).toBeCloseTo(before.y - 42)
  await page.keyboard.down('Escape')
  await page.keyboard.down('Escape')
  await page.keyboard.up('Escape')
  await page.mouse.up()
  await expect.poll(() => tasks.boundingBox()).toEqual(before)
  await expect(tasks).toHaveCSS('transform', 'none')

  const corner = (await resize.boundingBox())!
  const x = corner.x + corner.width / 2
  const y = corner.y + corner.height / 2
  await resize.evaluate(element => {
    element.addEventListener('gotpointercapture', event => {
      if (event instanceof PointerEvent) element.setAttribute('data-test-pointer-id', String(event.pointerId))
    }, { once: true })
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 35, y - 25, { steps: 8 })
  await expect.poll(async () => (await tasks.boundingBox())?.width).toBeCloseTo(before.width - 35)
  const pointerId = Number(await resize.getAttribute('data-test-pointer-id'))
  expect(pointerId).toBeGreaterThan(0)
  await resize.dispatchEvent('pointercancel', { pointerId: pointerId + 1, bubbles: true })
  await expect.poll(async () => (await tasks.boundingBox())?.width).toBeCloseTo(before.width - 35)
  await resize.dispatchEvent('pointercancel', { pointerId, bubbles: true })
  await page.mouse.up()
  await expect.poll(() => tasks.boundingBox()).toEqual(before)

  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 35, y - 25, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await tasks.boundingBox())?.width).toBeCloseTo(before.width - 35)
  await expect.poll(async () => (await tasks.boundingBox())?.height).toBeCloseTo(before.height - 25)

  await page.mouse.move(titleBar.x + 50, titleBar.y + 12)
  await page.mouse.down()
  await page.mouse.move(titleBar.x + 50, titleBar.y - 23, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await tasks.boundingBox())?.y).toBeCloseTo(before.y - 35)
  await expect(tasks).toHaveCSS('transform', 'none')
  await page.keyboard.press('Escape')
  await expect(tasks).toHaveCount(0)
})

test('task and diagnostic windows coexist without resetting attribute-table state', async ({ page }) => {
  await page.getByRole('button', { name: /^二维地图/ }).click()
  await importRows(page, 'panel-state')
  await page.getByRole('button', { name: '属性表', exact: true }).click()
  const attributes = page.getByRole('complementary', { name: '属性表面板' })
  const tableSearch = attributes.getByLabel('表内搜索')
  await tableSearch.fill('panel-state-1')
  const before = await snapshot(page)
  await open(page, '任务中心')
  const tasks = page.getByRole('dialog', { name: '任务中心' })
  await expect(tasks).toBeVisible()
  await page.getByLabel('移动图层窗口', { exact: true }).focus()
  await open(page, '诊断中心')
  const diagnostics = page.getByRole('dialog', { name: '诊断中心' })
  await expect(diagnostics).toBeVisible()
  await expect(tasks).toBeVisible()
  await diagnostics.getByRole('button', { name: '刷新诊断', exact: true }).click()
  await expect(attributes).toBeVisible()
  await expect(tableSearch).toHaveValue('panel-state-1')
  await diagnostics.getByRole('button', { name: '关闭诊断中心', exact: true }).click()
  await expect(diagnostics).toHaveCount(0)
  await expect(tasks).toBeVisible()
  await expect(tableSearch).toHaveValue('panel-state-1')
  await tasks.getByRole('button', { name: '关闭任务中心', exact: true }).click()
  await expect(tasks).toHaveCount(0)
  await expect(tableSearch).toHaveValue('panel-state-1')
  expect(await snapshot(page)).toEqual(before)
})

test('real import logs, error filtering, clipboard and separate diagnostics keep project data unchanged', async ({ page }) => {
  test.setTimeout(120_000)
  await page.getByRole('button', { name: /^二维地图/ }).click()
  await page.getByRole('tab', { name: '数据', exact: true }).click()
  await page.getByRole('region', { name: '二维功能区' }).getByRole('button', { name: '添加数据', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({ name: 'points.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'Point', coordinates: [116, 39] })) })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  const before = await snapshot(page)
  await open(page, '任务中心')
  const tasks = page.getByRole('dialog', { name: '任务中心' })
  await expect(tasks.getByRole('button', { name: '解析 GeoJSON', exact: true })).toBeVisible()
  await expect(tasks.getByRole('button', { name: '导入数据', exact: true })).toBeVisible()
  await tasks.getByRole('button', { name: '解析 GeoJSON', exact: true }).click()
  await expect(tasks.getByRole('region', { name: '任务详情' })).toContainText('等待确认导入')
  await tasks.getByRole('button', { name: '复制任务详情', exact: true }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('解析完成：1 个图层，1 个要素')
  await page.evaluate(async () => { await (await import('/src/io/import.ts')).importGeoJson(new File(['bad JSON'], 'broken.json')) })
  await tasks.getByRole('combobox', { name: '任务状态筛选' }).click()
  await page.getByRole('option', { name: '失败', exact: true }).click()
  await expect(tasks.getByRole('button', { name: '导入数据', exact: true })).toHaveCount(0)
  await expect(tasks.getByRole('row').filter({ hasText: '解析 GeoJSON' })).toContainText('失败')
  await open(page, '诊断中心')
  const diagnostics = page.getByRole('dialog', { name: '诊断中心' })
  await expect(diagnostics).toContainText('二维要素数')
  await diagnostics.getByRole('button', { name: '刷新诊断', exact: true }).click()
  await diagnostics.getByRole('button', { name: '复制诊断信息', exact: true }).click()
  const report = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))
  expect(report.project).toMatchObject({ layers: 1, features: 1 })
  expect(report.environment).toMatchObject({ engine: 'OpenLayers', running: true })
  expect(await snapshot(page)).toEqual(before)
})

test('log cancellation terminates a real import and clearing preserves active tasks', async ({ page, context }) => {
  await page.getByRole('button', { name: /^二维地图/ }).click()
  await open(page, '任务中心')
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let workerRequested!: () => void
  const workerStarted = new Promise<void>(resolve => { workerRequested = resolve })
  await context.route(/\/io\/import\.worker\.ts(?:\?|$)/, async route => {
    workerRequested()
    await gate
    await route.continue().catch(() => {})
  })
  const before = await snapshot(page)
  try {
    await page.evaluate(async () => {
      const { importGeoJson } = await import('/src/io/import.ts')
      void importGeoJson(new File(['{"type":"Point","coordinates":[116,39]}'], 'pending.json')).catch(() => {})
    })
    await workerStarted
    const tasks = page.getByRole('dialog', { name: '任务中心' })
    await expect(tasks.getByRole('button', { name: '取消任务', exact: true })).toBeVisible()
    await tasks.getByRole('button', { name: '清空已结束记录', exact: true }).click()
    await expect(tasks.getByRole('button', { name: '取消任务', exact: true })).toBeVisible()
    await tasks.getByRole('button', { name: '关闭任务中心', exact: true }).click()
    await expect(tasks).toHaveCount(0)
    await open(page, '任务中心')
    await expect(tasks.getByRole('button', { name: '取消任务', exact: true })).toBeVisible()
    await tasks.getByRole('button', { name: '取消任务', exact: true }).click()
    release()
    await expect(tasks.getByRole('row').filter({ hasText: '解析 GeoJSON' })).toContainText('已取消')
    await expect(tasks.getByRole('button', { name: '取消任务', exact: true })).toHaveCount(0)
    expect(await snapshot(page)).toEqual(before)
  } finally { release() }
})

test('3D resource failures appear in both diagnostics and task logs and navigate to the source inspector', async ({ page }) => {
  test.setTimeout(120_000)
  await page.getByRole('button', { name: /^三维场景/ }).click()
  await expect(page.locator('.scene3d-footer__state')).toHaveText('就绪', { timeout: 30_000 })
  await page.route('**/missing.glb', route => route.fulfill({ status: 404, body: 'missing' }))
  await page.evaluate(async () => { (await import('/src/ui/panels/scene3d/scene3d-commands.ts')).addSceneAsset('model', `${location.origin}/missing.glb`, 'Missing model') })
  await open(page, '任务中心')
  const tasks = page.getByRole('dialog', { name: '任务中心' })
  await expect(tasks.getByRole('row').filter({ hasText: '加载资源：Missing model' })).toContainText('失败', { timeout: 30_000 })
  const before = await snapshot(page)
  await open(page, '诊断中心')
  const diagnostics = page.getByRole('dialog', { name: '诊断中心' })
  await expect(diagnostics).toContainText('存在加载失败的资源')
  await expect(diagnostics.getByRole('row').filter({ hasText: 'Missing model' })).toContainText('失败')
  await diagnostics.getByRole('button', { name: 'Missing model', exact: true }).click()
  await expect(page.locator('.scene3d-properties')).toContainText('数据源')
  await diagnostics.getByRole('button', { name: '复制诊断信息', exact: true }).click()
  const report = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()))
  expect(report.resources[0]).toMatchObject({ name: 'Missing model', state: 'error' })
  expect(report.environment.engine).toBe('Cesium')
  expect(await snapshot(page)).toEqual(before)
})
