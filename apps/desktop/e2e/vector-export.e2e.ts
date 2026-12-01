import { expect, test } from '@playwright/test'

test('取消保存和文件写入失败后保留导出选项，重试只写入一次', async ({ page }) => {
  await page.route('**/*tile.openstreetmap.org/**', route => route.abort())
  await page.goto('/')
  await page.getByRole('button', { name: '二维地图', exact: true }).click()
  await page.getByRole('tab', { name: '数据', exact: true }).click()
  await page.getByRole('region', { name: '二维功能区' }).getByRole('button', { name: '添加数据', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'stations.geojson',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [116, 39] },
      properties: { name: '=1+2' }
    }))
  })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await page.getByRole('button', { name: '导出图层', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '导出图层' })
  const exportButton = dialog.getByRole('button', { name: '导出', exact: true })
  const csv = dialog.getByRole('radio', { name: '属性 CSV', exact: true })
  await csv.check()

  await page.evaluate(() => {
    const state = { saves: 0, attempts: 0, files: [] as { path: string; content: string }[] }
    Object.assign(window, {
      exportTest: state,
      __TAURI_INTERNALS__: { invoke: async (command: string, args: { path: string; content: string }) => {
        if (command === 'plugin:dialog|save') return ++state.saves === 1 ? null : 'C:/fixture/stations.csv'
        if (command === 'write_text_path') {
          if (++state.attempts === 1) throw new Error('模拟磁盘写入失败')
          state.files.push(args)
          return
        }
        throw new Error(`未知测试命令 ${command}`)
      } }
    })
  })
  let workers = 0
  page.on('worker', () => { workers++ })
  await exportButton.click()
  await expect(dialog.getByRole('status')).toHaveText('已取消选择保存位置，可继续导出。')
  await expect(csv).toBeChecked()
  expect(workers).toBe(0)

  let release = () => {}
  const workerGate = new Promise<void>(resolve => { release = resolve })
  const workerUrl = '**/*export.worker*'
  await page.route(workerUrl, async route => {
    await workerGate
    await route.continue().catch(() => {})
  })
  try {
    await exportButton.click()
    await expect(dialog.getByRole('status')).toHaveText('正在准备导出文件…')
    await dialog.getByRole('button', { name: '取消准备', exact: true }).click()
    await expect(dialog.getByRole('status')).toHaveText('已取消准备文件，可继续导出。')
    await expect(csv).toBeChecked()
  } finally {
    release()
    await page.unroute(workerUrl)
  }

  await exportButton.click()
  await expect(dialog.getByRole('alert')).toContainText('模拟磁盘写入失败')
  await expect(csv).toBeChecked()
  await exportButton.click()
  await expect(dialog).toBeHidden()
  const state = await page.evaluate(() => Reflect.get(window, 'exportTest') as {
    saves: number; attempts: number; files: Array<{ path: string; content: string }>
  })
  expect(state).toMatchObject({ saves: 4, attempts: 2 })
  expect(state.files).toHaveLength(1)
  expect(state.files[0].path).toBe('C:/fixture/stations.csv')
  expect(state.files[0].content).toContain("'=1+2")
})
