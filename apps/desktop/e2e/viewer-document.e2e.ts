import { expect, test } from '@playwright/test'

const style = { mode: 'single', symbol: { type: 'circle', radius: 12, fill: { r: 255, g: 0, b: 0, a: 1 } } }
const interaction = { selectable: true, popup: { titleField: 'name', fields: [{ field: 'name', label: '名称' }] } }
const data = { type: 'FeatureCollection', features: [{ type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [0, 0] }, properties: { name: '中心点' } }] }
const view = { projection: 'EPSG:3857', center: [0, 0], zoom: 3 }

for (const version of [2, 3]) {
  test(`Viewer loads version ${version}, resolves resources and preserves popup and visibility`, async ({ page }) => {
    const resource = { type: 'geojson', url: './points.geojson' }
    const layer = { type: 'vector', id: 'points', name: '测试点', visible: true, style, interaction }
    const scene = version === 3
      ? { version, id: 'viewer', title: 'Viewer v3', activeView: 'map', views: { map: { type: '2d', ...view } }, resources: { data: resource }, nodes: [{ ...layer, resource: 'data' }], widgets: { layerSwitcher: true, legend: true } }
      : { version, id: 'viewer', title: 'Viewer v2', view, sources: { data: resource }, layers: [{ ...layer, source: 'data' }], widgets: { layerSwitcher: true, legend: true } }
    await page.route('**/fixtures/scene.json', route => route.fulfill({ json: scene }))
    // Redirected requests bypass Playwright's second route: serve the actual public v3 example.
    if (version === 3) await page.route('**/entry/scene.json', route => route.fulfill({ status: 302, headers: { location: '/examples/v3/scene.json' } }))
    let resourceRequests = 0
    await page.route(version === 3 ? '**/examples/v3/points.geojson' : '**/fixtures/points.geojson', route => { resourceRequests++; return route.fulfill({ json: data }) })
    await page.goto(`/?scene=./${version === 3 ? 'entry' : 'fixtures'}/scene.json&mode=2d`)
    await expect(page.locator('#scene-title')).toHaveText(`Viewer v${version}`)
    await expect(page.locator('#scene-status')).toHaveText('场景已加载')
    expect(resourceRequests).toBe(1)
    await expect(page.locator('#legend-list')).toContainText('测试点')
    const map = page.locator('#map'), box = await map.boundingBox()
    if (!box) throw new Error('Map missing')
    await expect(async () => {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(page.locator('#popup-title')).toHaveText('中心点')
      await expect(page.locator('#popup')).toBeVisible()
    }).toPass()
    await expect(async () => {
      const highlighted = await page.locator('#map canvas').evaluateAll(canvases => canvases.some(element => {
        const canvas = element as HTMLCanvasElement, context = canvas.getContext('2d')
        if (!context) return false
        const pixels = context.getImageData(Math.floor(canvas.width / 2) - 20, Math.floor(canvas.height / 2) - 20, 40, 40).data
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index] > 180 && pixels[index + 1] > 120 && pixels[index + 2] < 100 && pixels[index + 3] > 0) return true
        }
        return false
      }))
      expect(highlighted).toBe(true)
    }).toPass()
    await page.locator('#popup-close').click()
    const toggle = page.locator('#layer-list input')
    await toggle.uncheck()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.locator('#popup')).toBeHidden()
    await toggle.check()
    await expect(async () => {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await expect(page.locator('#popup')).toBeVisible()
    }).toPass()
    expect(resourceRequests).toBe(1)
    await page.locator('#popup-close').click()
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 90)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 140, box.y + box.height / 2 + 90, { steps: 8 })
    // Pause while holding the mouse to end the gesture without kinetic pan after release.
    await page.waitForTimeout(200)
    await page.mouse.up()
    await expect(async () => {
      await page.mouse.click(box.x + box.width / 2 + 80, box.y + box.height / 2)
      await expect(page.locator('#popup')).toBeVisible()
    }).toPass()
  })
}

test('Viewer dismisses stale popups and reopens during exit, with reduced motion', async ({ page }) => {
  const scene = { version: 3, id: 'popup-motion', title: '属性弹窗', activeView: 'map',
    views: { map: { type: '2d', ...view } }, resources: { points: { type: 'geojson', url: './popup-points.geojson' } },
    nodes: [
      { type: 'group', id: 'group', scope: '2d', name: '观测点分组', visible: true },
      { type: 'vector', id: 'points', name: '观测点', parentId: 'group', resource: 'points', visible: true, style, interaction }
    ] }
  await page.route('**/fixtures/popup-motion.json', route => route.request().isNavigationRequest()
    ? route.continue() : route.fulfill({ json: scene }))
  await page.route('**/fixtures/popup-points.geojson', route => route.fulfill({ json: { type: 'FeatureCollection', features: [
    ...data.features,
    { type: 'Feature', id: 2, geometry: { type: 'Point', coordinates: [10, 0] }, properties: { name: '东侧点' } }
  ] } }))
  await page.goto('/?scene=./fixtures/popup-motion.json')
  await expect(page.locator('#scene-status')).toHaveText('场景已加载')
  const map = page.locator('#map')
  const rect = (await map.boundingBox())!
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
  const popup = page.locator('#popup')
  const title = page.locator('#popup-title')
  async function clickPoint(offset: number, name: string) {
    await expect(async () => {
      await page.mouse.click(x + offset, y)
      await expect(title).toHaveText(name, { timeout: 700 })
      await expect(popup).toBeVisible({ timeout: 700 })
    }).toPass({ timeout: 8000 })
  }
  await clickPoint(0, '中心点')
  await expect(popup).toHaveAttribute('data-anchor-edge', 'bottom')
  const close = popup.getByRole('button', { name: '关闭', exact: true })
  await close.focus()
  await popup.evaluate(element => {
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') element.getAnimations().forEach(animation => animation.pause())
    }, { once: true })
  })
  await page.keyboard.press('Escape')
  await expect(map).toBeFocused()
  await expect(popup).toHaveAttribute('inert', '')
  await clickPoint(57, '东侧点')
  await expect(popup).not.toHaveAttribute('inert')
  await expect(popup).toBeVisible()
  await page.mouse.click(x - 70, y)
  await expect(popup).toBeHidden()

  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await clickPoint(0, '中心点')
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark')
  expect(await popup.evaluate(element => element.getAnimations().length)).toBe(0)
  expect(await popup.evaluate(element => getComputedStyle(element, '::after').backgroundColor))
    .toBe(await popup.evaluate(element => getComputedStyle(element).backgroundColor))
  await page.getByRole('checkbox', { name: '观测点分组', exact: true }).uncheck()
  await expect(popup).toBeHidden()
  await expect(page.getByRole('checkbox', { name: '观测点分组', exact: true })).toBeFocused()
})

test('Viewer keeps an edge popup inside the viewport without panning the map', async ({ page }) => {
  const viewport = page.viewportSize()!
  const center = [0, 0]
  const clickX = 35, clickY = 145
  const longitude = (clickX - viewport.width / 2) * 360 / 2048
  const latitude = Math.atan(Math.sinh((viewport.height / 2 - clickY) * 2 * Math.PI / 2048)) * 180 / Math.PI
  const fields = Array.from({ length: 12 }, (_, index) => ({ field: `detail-${index}`, label: `信息 ${index + 1}` }))
  const scene = { version: 3, id: 'edge-popup', title: '边缘要素', activeView: 'map',
    views: { map: { type: '2d', ...view, center } }, resources: { point: { type: 'geojson', url: './edge-point.geojson' } },
    nodes: [{ type: 'vector', id: 'point', name: '边缘要素图层', resource: 'point', visible: true, style,
      interaction: { popup: { titleField: 'name', fields } } }] }
  await page.route('**/fixtures/edge-popup.json', route => route.request().isNavigationRequest()
    ? route.continue() : route.fulfill({ json: scene }))
  await page.route('**/fixtures/edge-point.geojson', route => route.fulfill({ json: { type: 'FeatureCollection', features: [{
    type: 'Feature', geometry: { type: 'Point', coordinates: [longitude, latitude] },
    properties: { name: '左上观测点', ...Object.fromEntries(fields.map(field => [field.field, '地理观测信息'])) }
  }] } }))
  await page.goto('/?scene=./fixtures/edge-popup.json')
  await expect(page.locator('#scene-status')).toHaveText('场景已加载')
  const popup = page.locator('#popup')
  async function openAtAnchor() {
    await expect(async () => {
      await page.mouse.click(clickX, clickY)
      await expect(popup).toBeVisible({ timeout: 1000 })
    }).toPass({ timeout: 10000 })
    await expect(popup.getByRole('heading')).toHaveText('左上观测点')
  }
  await openAtAnchor()
  const bounds = (await popup.boundingBox())!
  expect(bounds.x).toBeGreaterThanOrEqual(11)
  expect(bounds.y).toBeGreaterThanOrEqual(clickY)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width - 11)
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height - 11)
  await expect(popup).toHaveAttribute('data-anchor-edge', 'top')
  await expect(popup).toHaveCSS('backdrop-filter', 'none')
  await popup.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(popup).toBeHidden()
  await openAtAnchor()
  const beforeResize = (await popup.boundingBox())!
  await page.setViewportSize({ width: viewport.width + 80, height: viewport.height - 50 })
  await expect.poll(async () => (await popup.boundingBox())!.y).toBeLessThan(beforeResize.y - 15)
  const resized = (await popup.boundingBox())!
  expect(resized.y).toBeGreaterThanOrEqual(11)
  expect(resized.y + resized.height).toBeLessThanOrEqual(viewport.height - 61)

  const dragX = viewport.width + 55, dragY = (viewport.height - 50) / 2
  await popup.evaluate(element => {
    const measure = element.getBoundingClientRect.bind(element)
    element.setAttribute('data-test-layout-reads', '0')
    element.getBoundingClientRect = () => {
      const reads = Number(element.getAttribute('data-test-layout-reads'))
      element.setAttribute('data-test-layout-reads', String(reads + 1))
      return measure()
    }
  })
  await page.mouse.move(dragX, dragY)
  await page.mouse.down()
  await page.mouse.move(dragX - 180, dragY, { steps: 12 })
  await expect(popup).toBeVisible()
  expect((await popup.boundingBox())!.x).toBeGreaterThanOrEqual(11)
  await expect(popup).toHaveAttribute('data-test-layout-reads', '0')
  await page.mouse.up()
  await expect(popup).toBeHidden({ timeout: 4000 })
})

test('Viewer prepares a real GLB while hidden before publishing the city scene', async ({ page }) => {
  const scene = { version: 3, id: 'prepared-model', title: 'Prepared model', activeView: 'city', resources: {
    tower: { type: 'glb', url: './city-sample/tower.glb' }
  }, nodes: [{ type: 'model', id: 'tower', name: 'Tower', visible: true, resource: 'tower', position: [116.391, 39.907, 0], transform: { translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } }], views: {
    city: { type: '3d', heightReference: 'ellipsoid', camera: { position: [116.391, 39.907, 2500], heading: 0, pitch: -45, roll: 0 } }
  } }
  await page.route('**/scene-model.json', route => route.request().isNavigationRequest() ? route.continue() : route.fulfill({ json: scene }))
  let modelRequests = 0
  page.on('response', response => { if (response.url().endsWith('/city-sample/tower.glb')) modelRequests++ })
  const modelResponse = page.waitForResponse(response => response.url().endsWith('/city-sample/tower.glb'))
  await page.goto('/?scene=./scene-model.json&mode=2d')
  expect((await modelResponse).ok()).toBe(true)
  await expect(page.locator('#scene-status')).toHaveText('三维场景已加载', { timeout: 30_000 })
  await expect(page.locator('.cesium-widget canvas')).toBeVisible()
  const toggle = page.locator('#layer-list input')
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await expect(toggle).not.toBeChecked()
  await toggle.check()
  await expect(toggle).toBeChecked()
  await expect(page.locator('#scene-status')).toHaveText('三维场景已加载')
  expect(modelRequests).toBe(1)
})

test('Viewer reports retained unsupported objects and load failures', async ({ page }) => {
  const scene = { version: 3, id: 'mixed', title: 'Mixed', activeView: 'map', views: { map: { type: '2d', ...view } }, resources: { model: { type: 'glb', url: './model.glb' } }, nodes: [{ type: 'model', id: 'model', name: 'Model', visible: true, resource: 'model', position: [0, 0, 0], transform: { translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } }] }
  await page.route('**/fixtures/scene.json', route => route.fulfill({ json: scene }))
  await page.goto('/?scene=./fixtures/scene.json&mode=2d')
  await expect(page.locator('#scene-status')).toContainText('OL does not render model')
  await expect(page.getByRole('button', { name: '重新加载' })).toBeHidden()
  let requests = 0
  await page.route('**/fixtures/broken.json', route => {
    if (route.request().isNavigationRequest()) return route.continue()
    return ++requests === 1 ? route.fulfill({ status: 503 }) : route.fulfill({ json: scene })
  })
  await page.goto('/?scene=./fixtures/broken.json')
  await expect(page.locator('#scene-status')).toContainText('HTTP 503')
  await expect(page.getByRole('heading', { name: '场景未能打开' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '二维渲染后端' })).toBeHidden()
  await expect(page.locator('#map')).not.toHaveAttribute('aria-busy', 'true')
  await page.getByRole('button', { name: '重新加载' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Mixed' })).toBeVisible()
  await expect(page.locator('#scene-status')).toContainText('OL does not render model')
  await expect(page.getByRole('button', { name: '重新加载' })).toBeHidden()
  expect(requests).toBe(2)
  await page.route('**/fixtures/not-a-scene.json', route => route.request().isNavigationRequest()
    ? route.continue()
    : route.fulfill({ contentType: 'text/html', body: '<h1>Missing scene</h1>' }))
  await page.goto('/?scene=./fixtures/not-a-scene.json')
  await expect(page.getByRole('status')).toHaveText('无法读取场景文件，请检查场景链接是否正确。')
  await expect(page.getByRole('button', { name: '重新加载' })).toBeVisible()
})

test('Viewer respects the canonical active view and can explicitly open the 3D runtime', async ({ page }) => {
  const scene = { version: 3, id: 'views', title: 'Two engines', activeView: 'map', resources: {}, nodes: [], views: {
    map: { type: '2d', ...view }, city: { type: '3d', heightReference: 'ellipsoid', camera: { position: [116.391, 39.907, 2500], heading: 0, pitch: -45, roll: 0 } }
  } }
  await page.route('**/fixtures/views.json*', route => route.request().isNavigationRequest() ? route.continue() : route.fulfill({ json: scene }))
  await page.goto('/?scene=./fixtures/views.json')
  await expect(page.locator('#scene-status')).toHaveText('场景已加载')
  await expect(page.locator('.ol-viewport')).toBeVisible()
  await page.getByRole('link', { name: '查看三维场景' }).click()
  await expect(page.locator('#scene-status')).toHaveText('三维场景已加载', { timeout: 30_000 })
  await expect(page.locator('.cesium-widget canvas')).toBeVisible()
  await page.getByRole('link', { name: '查看二维地图' }).click()
  await expect(page.locator('#scene-status')).toHaveText('场景已加载')
})

test('Viewer keeps startup actions hidden while reading a scene', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  let finish!: () => void
  const response = new Promise<void>(resolve => { finish = resolve })
  const scene = { version: 3, id: 'slow', title: '延迟地图', activeView: 'map', views: { map: { type: '2d', ...view } }, resources: {}, nodes: [] }
  await page.route('**/fixtures/slow.json', async route => {
    if (route.request().isNavigationRequest()) return route.continue()
    await response
    await route.fulfill({ json: scene })
  })
  try {
    await page.goto('/?scene=./fixtures/slow.json', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('status')).toHaveText('正在读取场景…')
    await expect(page.locator('#map')).toHaveAttribute('aria-busy', 'true')
    await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark')
    await expect(page.getByRole('combobox', { name: '二维渲染后端' })).toBeHidden()
  } finally { finish() }
  await expect(page.getByRole('heading', { name: '延迟地图' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('场景已加载')
  await expect(page.locator('#map')).not.toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('combobox', { name: '二维渲染后端' })).toBeVisible()
  await expect(page.locator('#scene-status-panel')).toHaveCSS('transition-duration', '0s')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'light')
  await expect(page.getByRole('heading', { name: '延迟地图' })).toBeVisible()
})

test('Viewer 3D keeps the feature popup inside the canvas and closes it when the object is hidden', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const position = [116.391, 39.907, 20]
  const scene = { version: 3, id: 'popup-city', title: 'Popup city', activeView: 'city', resources: {}, nodes: [{
    type: 'graphic', id: 'point', name: 'Observation point', visible: true, properties: { note: 'Alpine point' },
    geometry: { type: 'point', heightMode: 'absolute', positions: [position] },
    style: { color: '#158377', width: 2, pointSize: 28 }, popup: { fields: [{ field: 'note' }] }
  }], views: { city: { type: '3d', heightReference: 'ellipsoid',
    camera: { position: [116.391, 39.907, 2500], heading: 0, pitch: -90, roll: 0 } } } }
  await page.route('**/scene-popup-city.json', route => route.request().isNavigationRequest() ? route.continue() : route.fulfill({ json: scene }))
  await page.goto('/?scene=./scene-popup-city.json')
  await expect(page.locator('#scene-status')).toHaveText('三维场景已加载', { timeout: 30_000 })
  const canvas = page.locator('.cesium-widget canvas')
  const bounds = (await canvas.boundingBox())!
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  const popup = page.getByRole('dialog', { name: '对象属性', exact: true })
  await expect(popup).toContainText('Alpine point')
  await expect(popup).toHaveCSS('animation-duration', '0s')
  await expect(popup).toHaveCSS('background-color', 'rgb(15, 23, 42)')
  const box = (await popup.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(bounds.y + 11)
  expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width - 11)
  await page.locator('#layer-list input').uncheck()
  await expect(popup).toBeHidden()
  await page.locator('#layer-list input').check()
  await expect(popup).toBeHidden()
})
