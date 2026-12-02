import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 8000 })
const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')

test('二维底图可切换和撤销，天地图密钥仅存在凭据库', async ({ page, context }) => {
  await context.route('**/*tile.openstreetmap.org/**', route => route.fulfill({ contentType: 'image/png', body: tile }))
  await context.route('https://*.tianditu.gov.cn/**', route => route.fulfill({ contentType: 'image/png', body: tile }))
  await page.goto('/')
  await page.getByRole('button', { name: '二维地图', exact: true }).click()
  const ribbon = page.getByRole('region', { name: '二维功能区' })
  const picker = page.getByRole('dialog', { name: '切换底图', exact: true })
  const apply = picker.getByRole('button', { name: '应用底图', exact: true })
  await ribbon.getByRole('button', { name: '底图', exact: true }).click()
  await picker.getByRole('combobox', { name: '底图来源' }).click()
  await page.getByRole('option', { name: '天地图 · 矢量', exact: true }).click()
  await apply.click()
  await expect(picker.getByRole('alert')).toHaveText('请输入天地图服务密钥')
  const token = 'local-fixture-not-a-secret'
  await picker.getByLabel('天地图服务密钥').fill(token)
  const request = page.waitForRequest(req => req.url().includes('/vec_w/wmts') && new URL(req.url()).searchParams.get('tk') === token)
  await apply.click()
  await expect(picker).toHaveCount(0)
  await request
  const saved = page.waitForEvent('download')
  await ribbon.getByRole('button', { name: '保存项目', exact: true }).click()
  const stream = await (await saved).createReadStream()
  const parts = []
  for await (const part of stream!) parts.push(part)
  const file = Buffer.concat(parts).toString('utf8')
  expect(file).toContain('"tianditu"')
  expect(file).not.toContain(token)
  expect((JSON.parse(file).project.content.basemap).credential).toMatch(/^svc-/)
  await ribbon.getByRole('button', { name: '撤销', exact: true }).click()
  await ribbon.getByRole('button', { name: '底图', exact: true }).click()
  await expect(picker.getByTitle('OpenStreetMap', { exact: true })).toBeVisible()
})

test('自定义 XYZ 使用已对齐的瓦片地址，不保存查询参数', async ({ page, context }) => {
  await context.route('**/*tile.openstreetmap.org/**', route => route.abort())
  await context.route('https://tiles.test/**', route => route.fulfill({ contentType: 'image/png', body: tile }))
  await page.goto('/')
  await page.getByRole('button', { name: '二维地图', exact: true }).click()
  await page.getByRole('button', { name: '底图', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '切换底图', exact: true })
  await picker.getByRole('combobox', { name: '底图来源' }).click()
  await page.getByRole('option', { name: '自定义 XYZ', exact: true }).click()
  const template = picker.getByRole('textbox', { name: '瓦片地址', exact: true })
  await template.fill('https://tiles.test/{z}/{x}/{y}.png?access=fixture')
  const apply = picker.getByRole('button', { name: '应用底图', exact: true })
  await apply.click()
  await expect(picker.getByRole('alert')).toContainText('查询参数')
  await template.fill('https://tiles.test/{z}/{x}/{y}.png')
  const request = page.waitForRequest(req => req.url().startsWith('https://tiles.test/'))
  await apply.click()
  await expect(picker).toHaveCount(0)
  await request
})

test('项目缺少天地图本机密钥时仍会加载业务图层并保留底图配置', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'desktop', '项目打开和导入路径在桌面视口验证')
  await context.route('**/*tile.openstreetmap.org/**', route => route.fulfill({ contentType: 'image/png', body: tile }))
  await page.goto('/')
  await page.getByRole('button', { name: '二维地图', exact: true }).click()
  const ribbon = page.getByRole('region', { name: '二维功能区' })
  await ribbon.getByRole('tab', { name: '数据', exact: true }).click()
  await ribbon.getByRole('button', { name: '添加数据', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({ name: 'reference.geojson', mimeType: 'application/json',
    buffer: Buffer.from('{"type":"Feature","properties":{},"geometry":{"type":"Point","coordinates":[116,39]}}') })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  const saved = page.waitForEvent('download')
  await ribbon.getByRole('button', { name: '保存项目', exact: true }).click()
  const stream = await (await saved).createReadStream()
  const parts = []
  for await (const part of stream!) parts.push(part)
  const file = JSON.parse(Buffer.concat(parts).toString('utf8'))
  file.project.content.basemap = { type: 'tianditu', mapType: 'imagery', credential: 'missing-local-test-key' }
  const layer = file.project.content.layers[0].id
  await page.reload()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /^打开项目/ }).click()
  await (await chooser).setFiles({ name: 'reference.webgis.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)) })
  await expect.poll(() => page.evaluate(async id => {
    const runtimeUrl = performance.getEntriesByType('resource').map(entry => entry.name)
      .filter(url => new URL(url).pathname === '/src/engine-host/map-runtime-host.ts').at(-1)
    const { getMapRuntime } = await import(runtimeUrl ?? '/src/engine-host/map-runtime-host.ts')
    return Boolean(getMapRuntime()?.registry.getVector(id))
  }, layer)).toBe(true)
  await ribbon.getByRole('tab', { name: '地图', exact: true }).click()
  await ribbon.getByRole('button', { name: '底图', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '切换底图' }).getByTitle('天地图 · 影像', { exact: true })).toBeVisible()
})
