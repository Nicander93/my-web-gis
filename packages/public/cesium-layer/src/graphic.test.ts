import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Cartesian3, CustomDataSource, EntityCollection, JulianDate, ScreenSpaceEventType } from 'cesium'
import type { Viewer } from 'cesium'
import { DrawSession, EditSession, Graphic, GraphicLayer, resolveGraphicLabel } from './index'
import { createBillboardStyle, type GraphicNode } from '@desktop-webgis/cesium-scene-schema'

const handlers = vi.hoisted(() => [] as Array<{ actions: Map<number, (event: unknown) => void>; destroy: ReturnType<typeof vi.fn> }>)
vi.mock('cesium', async original => ({ ...await original<typeof import('cesium')>(), ScreenSpaceEventHandler: class {
  actions = new Map<number, (event: unknown) => void>(); destroy = vi.fn()
  constructor() { handlers.push(this) }
  setInputAction(action: (event: unknown) => void, type: number): void { this.actions.set(type, action) }
} }))
beforeEach(() => { handlers.length = 0 })
afterEach(() => vi.unstubAllGlobals())
function graphic(): GraphicNode { return { id: 'p', name: 'Point', type: 'graphic', visible: true, geometry: { type: 'point', positions: [[116,39,0]], heightMode: 'ground' }, style: { color: '#336699', width: 3, pointSize: 10 }, properties: { name: 'Point' } } }
function viewer() {
  const keyTarget = new EventTarget(), sources: unknown[] = []
  const host = {
    canvas: { ownerDocument: { defaultView: keyTarget } }, isDestroyed: () => false,
    entities: new EntityCollection(), camera: { getPickRay: () => ({}), pickEllipsoid: () => undefined },
    scene: { requestRender: vi.fn(), pick: vi.fn(), screenSpaceCameraController: { enableInputs: true }, globe: { pick: vi.fn(() => Cartesian3.fromDegrees(116,39,0)) } },
    dataSources: { add: vi.fn(async (source: unknown) => { sources.push(source); return source }), remove: vi.fn() }
  }
  return { host, value: host as unknown as Viewer, keyTarget, sources }
}
function click(): void { handlers.at(-1)?.actions.get(ScreenSpaceEventType.LEFT_CLICK)?.({ position: {} }) }

describe('draw session lifecycle', () => {
  it('keeps the first corner after an invalid second corner and completes after a corrected click', async () => {
    const v = viewer(), onInvalid = vi.fn(), session = new DrawSession(v.value, { type: 'rectangle', onInvalid })
    click()
    v.host.scene.globe.pick.mockReturnValue(Cartesian3.fromDegrees(116,40,0)); click()
    expect(session.count).toBe(1); expect(session.isActive).toBe(true)
    expect(onInvalid).toHaveBeenCalledWith(expect.stringContaining('范围无效'))
    v.host.scene.globe.pick.mockReturnValue(Cartesian3.fromDegrees(117,40,0)); click()
    await expect(session.result).resolves.toMatchObject({ status: 'completed' })
    expect(v.host.entities.values).toHaveLength(0)
  })
  it.each(['rectangle','ellipse'] as const)('creates %s with two clicks, normalizes height and releases native preview', async type => {
    const v = viewer(), session = new DrawSession(v.value, { type, heightMode: 'absolute' })
    click(); expect(session.count).toBe(1); expect(session.finish()).toBe(false)
    v.host.scene.globe.pick.mockReturnValue(Cartesian3.fromDegrees(116.01,39.02,20))
    handlers.at(-1)?.actions.get(ScreenSpaceEventType.MOUSE_MOVE)?.({ endPosition: {} })
    expect(v.host.entities.values[0][type]?.show?.getValue(JulianDate.now())).toBe(true)
    click()
    const result = await session.result
    if (result.status !== 'completed') throw new Error('Expected completed shape')
    expect(result.graphic.geometry.type).toBe(type)
    expect(result.graphic.geometry.positions).toHaveLength(2)
    expect(result.graphic.geometry.positions[1][2]).toBe(result.graphic.geometry.positions[0][2])
    expect(v.host.entities.values).toHaveLength(0)
    expect(handlers[0].destroy).toHaveBeenCalledOnce()
  })
  it('previews the billboard image and commits a detached point style while releasing temporary objects', async () => {
    const v = viewer(), billboard = createBillboardStyle(), session = new DrawSession(v.value, { type: 'point', style: { billboard } })
    billboard.width = 100
    handlers.at(-1)?.actions.get(ScreenSpaceEventType.MOUSE_MOVE)?.({ endPosition: {} })
    expect(v.host.entities.values[0].billboard?.width?.getValue(JulianDate.now())).toBe(32)
    expect(v.host.entities.values[0].point).toBeUndefined()
    click()
    const result = await session.result
    if (result.status !== 'completed') throw new Error('Expected completed drawing')
    expect(result.graphic.geometry.type).toBe('point')
    expect(result.graphic.style.billboard?.width).toBe(32)
    expect(v.host.entities.values).toHaveLength(0)
  })
  it('removes the preview when Backspace removes the final vertex', async () => {
    vi.stubGlobal('Element', class {})
    const v = viewer(), session = new DrawSession(v.value, { type: 'polygon' })
    click(); expect(v.host.entities.values).toHaveLength(1)
    const key = new Event('keydown'); Object.defineProperty(key, 'key', { value: 'Backspace' })
    v.keyTarget.dispatchEvent(key)
    expect(session.count).toBe(0); expect(v.host.entities.values).toHaveLength(0)
    session.cancel(); await session.result
  })
  it('finishes one point, releases temporary entities and does not add persisted geometry', async () => {
    const v = viewer(), session = new DrawSession(v.value, { type: 'point', properties: { count: 1 } })
    click()
    const result = await session.result
    expect(result.status).toBe('completed')
    if (result.status === 'completed') expect(result.graphic.geometry.positions[0][0]).toBeCloseTo(116)
    expect(v.host.entities.values).toHaveLength(0)
    expect(handlers[0].destroy).toHaveBeenCalledOnce()
    session.destroy(); expect(handlers[0].destroy).toHaveBeenCalledOnce()
  })
  it('rejects premature finish and duplicate positions; a new gesture cancels the previous one', async () => {
    const v = viewer(), first = new DrawSession(v.value, { type: 'polygon' })
    click(); click(); expect(first.count).toBe(1); expect(first.finish()).toBe(false)
    expect(v.host.entities.values).toHaveLength(1)
    const second = new DrawSession(v.value, { type: 'polyline' })
    await expect(first.result).resolves.toEqual({ status: 'cancelled' })
    expect(v.host.entities.values).toHaveLength(0)
    v.keyTarget.dispatchEvent(new Event('blur'))
    await expect(second.result).resolves.toEqual({ status: 'cancelled' })
    expect(handlers.every(handler => handler.destroy.mock.calls.length === 1)).toBe(true)
  })
  it('validates options before creating handlers or cancelling the active gesture', async () => {
    const v = viewer(), active = new DrawSession(v.value, { type: 'polygon' })
    expect(() => new DrawSession(v.value, { type: 'point', style: { color: 'invalid' } })).toThrow('参数')
    expect(active.isActive).toBe(true); expect(handlers).toHaveLength(1)
    active.cancel(); await active.result
  })
})

describe('independent GraphicLayer', () => {
  it.each(['rectangle','ellipse'] as const)('uses native %s rendering and fixed control editing with cancel and apply', async type => {
    const v = viewer(), node = graphic(); node.geometry = { type, heightMode: 'absolute', positions: [[116,39,12],[116.01,39.02,12]] }
    const layer = new GraphicLayer({ id: type, graphics: [node] }); await layer.mount(v.value)
    const source = v.sources[0] as CustomDataSource, item = layer.getGraphic(node.id)!
    expect(source.entities.values[0][type]).toBeDefined()
    expect(source.entities.values[0].polygon).toBeUndefined()
    const initial = layer.getGraphicPresentation(node.id)!
    expect(initial[type]?.height).toBe(12)
    const editing = layer.startEditing(node.id)
    expect(v.host.entities.values).toHaveLength(2)
    expect(() => editing.insertVertex(0)).toThrow('插入')
    expect(editing.removeVertex(0)).toBe(false)
    const handle = v.host.entities.values[1]
    v.host.scene.pick.mockReturnValue({ id: handle })
    handlers.at(-1)?.actions.get(ScreenSpaceEventType.LEFT_DOWN)?.({ position: {} })
    expect(v.host.scene.screenSpaceCameraController.enableInputs).toBe(false)
    v.host.scene.globe.pick.mockReturnValue(Cartesian3.fromDegrees(116.02,39.02,12))
    handlers.at(-1)?.actions.get(ScreenSpaceEventType.MOUSE_MOVE)?.({ endPosition: {} })
    handlers.at(-1)?.actions.get(ScreenSpaceEventType.LEFT_UP)?.({})
    expect(item.toJSON().geometry.positions[1][0]).toBeCloseTo(116.02,8)
    expect(v.host.scene.screenSpaceCameraController.enableInputs).toBe(true)
    editing.setVertexPosition(0, [115.99,39,30])
    expect(item.toJSON().geometry.positions.every(position => position[2] === 30)).toBe(true)
    editing.cancel(); expect(item.toJSON().geometry).toEqual(node.geometry)
    expect(layer.getGraphicPresentation(node.id)).toEqual(initial)
    const next = layer.startEditing(node.id)
    next.setVertexPosition(1,[116.02,39.02,12]); next.finish()
    const result = await next.result
    expect(result.status).toBe('completed')
    expect(item.toJSON().geometry.positions[1][0]).toBe(116.02)
    expect(v.host.entities.values).toHaveLength(0)
    expect(source.entities.values).toHaveLength(1)
    layer.destroy()
  })
  it('renders billboard plus label, updates native dimensions and switches back to point without leaking entities', async () => {
    const v = viewer(), node = graphic(); node.style.billboard = createBillboardStyle(); node.style.label = 'Icon'
    const layer = new GraphicLayer({ id: 'icons', graphics: [node] })
    await layer.mount(v.value)
    const source = v.sources[0] as CustomDataSource, entity = source.entities.values[0], time = JulianDate.now()
    expect(entity.billboard?.image?.getValue(time)).toBe(node.style.billboard.image)
    expect(entity.billboard?.width?.getValue(time)).toBe(32)
    expect(entity.point).toBeUndefined(); expect(entity.label?.text?.getValue(time)).toBe('Icon')
    const item = layer.getGraphic(node.id)!
    item.setOptions({ style: { ...node.style, billboard: { ...node.style.billboard, width: 64 } } })
    expect(layer.getGraphicPresentation(node.id)).toMatchObject({ point: false, billboard: { width: 64 }, label: 'Icon' })
    expect(source.entities.values).toHaveLength(1)
    const editing = layer.startEditing(node.id)
    editing.setVertexPosition(0, [117,39,12]); editing.cancel()
    await expect(editing.result).resolves.toEqual({ status: 'cancelled' })
    expect(item.toJSON().geometry).toEqual(node.geometry)
    expect(layer.getGraphicPresentation(node.id)).toMatchObject({ billboard: { width: 64 }, label: 'Icon' })
    expect(v.host.entities.values).toHaveLength(0)
    const { billboard: _icon, ...style } = node.style
    item.setOptions({ style })
    expect(layer.getGraphicPresentation(node.id)).toEqual({ point: true, label: 'Icon' })
    expect(source.entities.values[0].billboard).toBeUndefined()
    expect(v.host.dataSources.add).toHaveBeenCalledOnce()
    layer.destroy(); expect(source.entities.values).toHaveLength(0)
  })
  it('owns one native data source, updates style without remount and cleans gestures on hiding/removal', async () => {
    const v = viewer(), layer = new GraphicLayer({ id: 'drawings', graphics: [graphic()] })
    await layer.mount(v.value)
    const item = layer.getGraphic('p')!
    item.setOptions({ name: 'Layer name', properties: { name: 'Attribute name' } })
    const source = v.sources[0] as CustomDataSource
    expect(source.entities.values[0]?.properties?.getValue(JulianDate.now()).name).toBe('Attribute name')
    item.setOptions({ style: { ...item.toJSON().style, color: '#ff0000' } })
    expect(v.host.dataSources.add).toHaveBeenCalledOnce()
    expect(layer.toJSON()[0].style.color).toBe('#ff0000')
    const session = layer.startDraw({ type: 'polygon' }); click(); layer.show = false
    await expect(session.result).resolves.toEqual({ status: 'cancelled' })
    expect(v.host.entities.values).toHaveLength(0)
    layer.destroy(); layer.destroy(); expect(v.host.dataSources.remove).toHaveBeenCalledOnce()
  })
  it('shares one native data source across independent graphic layers without cross-removal', async () => {
    const v = viewer(), first = new GraphicLayer({ id: 'first', graphics: [graphic()] })
    const secondGraphic = { ...graphic(), id: 'second', name: 'Second' }
    const second = new GraphicLayer({ id: 'second', graphics: [secondGraphic] })
    await Promise.all([first.mount(v.value), second.mount(v.value)])
    expect(v.host.dataSources.add).toHaveBeenCalledOnce()
    const source = v.sources[0] as CustomDataSource
    expect(source.entities.values).toHaveLength(2)
    const replacement = new GraphicLayer({ id: 'first', graphics: [graphic()] }); await replacement.mount(v.value)
    expect(source.entities.values).toHaveLength(3)
    replacement.destroy(); expect(source.entities.values).toHaveLength(2)
    first.destroy(); expect(v.host.dataSources.remove).not.toHaveBeenCalled(); expect(source.entities.values).toHaveLength(1)
    expect(second.contains({ id: source.entities.values[0] })).toBe(true)
    second.destroy(); expect(v.host.dataSources.remove).toHaveBeenCalledOnce()
  })
  it('detaches serialized values and validates changes atomically', () => {
    const layer = new GraphicLayer({ id: 'graphics' }), original = graphic(), item = layer.addGraphic(original)
    original.geometry.positions[0][0] = 0
    expect(item.toJSON().geometry.positions[0][0]).toBe(116)
    expect(() => layer.addGraphic(graphic())).toThrow('重复')
    expect(() => item.bindPopup({ fields: 'invalid' } as never)).toThrow()
    expect(item.toJSON().popup).toBeUndefined()
    const detached = new Graphic(item.toJSON()); detached.bindPopup({ fields: [{ field: 'name' }] })
    expect(detached.toJSON().popup?.fields[0].field).toBe('name')
    layer.removeGraphic('p'); expect(layer.toJSON()).toEqual([])
  })
})

function polygon(): GraphicNode { return { ...graphic(), geometry: { type: 'polygon', heightMode: 'ground', positions: [[116,39,0],[116.01,39,0],[116.01,39.01,0],[116,39.01,0]] } } }
function action(type: number, event: unknown = {}): void { handlers.at(-1)?.actions.get(type)?.(event) }

describe('graphic editing transaction', () => {
  it('previews multiple vertex operations and finishes with one detached before/after result', async () => {
    const v = viewer(), item = new Graphic(polygon()), original = item.toJSON(), session = new EditSession(v.value, item)
    session.setVertexPosition(0, [115.99,39,0]); session.insertVertex(1); session.removeVertex(3)
    expect(item.toJSON().geometry.positions).toHaveLength(4)
    expect(session.finish()).toBe(true); expect(session.finish()).toBe(false)
    const result = await session.result
    expect(result.status).toBe('completed')
    if (result.status === 'completed') {
      expect(result.before).toEqual(original.geometry); expect(result.after).toEqual(item.toJSON().geometry); expect(result.changed).toBe(true)
      result.after.positions[0][0] = 0; expect(item.toJSON().geometry.positions[0][0]).toBe(115.99)
    }
    expect(v.host.entities.values).toHaveLength(0); expect(handlers[0].destroy).toHaveBeenCalledOnce()
  })
  it('drags handles, preserves elevation, restores camera and geometry on cancellation during a drag', async () => {
    const v = viewer(), item = new Graphic({ ...polygon(), geometry: { ...polygon().geometry, heightMode: 'absolute', positions: polygon().geometry.positions.map(p => [p[0],p[1],40]) } })
    const original = item.toJSON().geometry, session = new EditSession(v.value, item)
    v.host.scene.pick.mockReturnValue({ id: v.host.entities.values[0] })
    action(ScreenSpaceEventType.LEFT_DOWN, { position: {} })
    expect(v.host.scene.screenSpaceCameraController.enableInputs).toBe(false)
    v.host.scene.globe.pick.mockReturnValue(Cartesian3.fromDegrees(115.98,39,0))
    action(ScreenSpaceEventType.MOUSE_MOVE, { endPosition: {} })
    expect(item.toJSON().geometry.positions[0][0]).toBeCloseTo(115.98); expect(item.toJSON().geometry.positions[0][2]).toBe(40)
    session.cancel(); await expect(session.result).resolves.toEqual({ status: 'cancelled' })
    expect(item.toJSON().geometry).toEqual(original); expect(v.host.scene.screenSpaceCameraController.enableInputs).toBe(true)
    expect(v.host.entities.values).toHaveLength(0)
  })
  it('inserts through midpoint handles, prevents deleting below minimum and rejects invalid geometry atomically', async () => {
    const v = viewer(), item = new Graphic(polygon()), session = new EditSession(v.value, item)
    v.host.scene.pick.mockReturnValue({ id: v.host.entities.values[1] }); action(ScreenSpaceEventType.LEFT_DOWN, { position: {} }); action(ScreenSpaceEventType.LEFT_UP)
    expect(session.state.selectedIndex).toBe(1); expect(session.state.geometry.positions).toHaveLength(5)
    expect(session.removeVertex(1)).toBe(true); expect(session.removeVertex(1)).toBe(true); expect(session.removeVertex(1)).toBe(false)
    const valid = session.state
    expect(() => session.setVertexPosition(0, [181,39,0])).toThrow(); expect(session.state).toEqual(valid)
    expect(() => session.insertVertex(0, valid.geometry.positions[1])).toThrow('重复'); expect(session.state).toEqual(valid)
    const detached = session.state; detached.geometry.positions[0][0] = 0; expect(session.state).toEqual(valid)
    session.cancel(); await session.result
  })
  it('shares one input owner with drawing; hiding a layer restores its serialized geometry', async () => {
    const v = viewer(), layer = new GraphicLayer({ id: 'layer', graphics: [polygon()] }); await layer.mount(v.value)
    const first = layer.startEditing('p'); first.setVertexPosition(0, [115.99,39,0])
    const second = layer.startEditing('p'); await expect(first.result).resolves.toEqual({ status: 'cancelled' })
    expect(second.state.geometry).toEqual(polygon().geometry)
    const drawing = new DrawSession(v.value, { type: 'polygon' }); await expect(second.result).resolves.toEqual({ status: 'cancelled' })
    const editing = layer.startEditing('p'); await expect(drawing.result).resolves.toEqual({ status: 'cancelled' })
    editing.setVertexPosition(0, [115.98,39,0]); layer.show = false
    await expect(editing.result).resolves.toEqual({ status: 'cancelled' }); expect(layer.toJSON()[0].geometry).toEqual(polygon().geometry)
    layer.destroy(); expect(v.host.entities.values).toHaveLength(0)
  })
  it('consumes Delete for vertices and leaves the original camera input state intact', async () => {
    vi.stubGlobal('Element', class {})
    const v = viewer(), session = new EditSession(v.value, new Graphic(polygon()))
    const key = new Event('keydown', { cancelable: true }); Object.defineProperty(key, 'key', { value: 'Delete' }); v.keyTarget.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(true); expect(session.state.geometry.positions).toHaveLength(3)
    v.host.scene.screenSpaceCameraController.enableInputs = false
    v.host.scene.pick.mockReturnValue({ id: v.host.entities.values[0] }); action(ScreenSpaceEventType.LEFT_DOWN, { position: {} }); action(ScreenSpaceEventType.LEFT_UP)
    expect(v.host.scene.screenSpaceCameraController.enableInputs).toBe(false)
    v.keyTarget.dispatchEvent(new Event('blur')); await expect(session.result).resolves.toEqual({ status: 'cancelled' })
  })
  it('does not serialize selection styling and rejects locked edits without cancelling drawing', async () => {
    const v = viewer(), layer = new GraphicLayer({ id: 'layer', graphics: [{ ...polygon(), locked: true }] }); await layer.mount(v.value)
    const before = layer.toJSON(); layer.setSelected(['p']); expect(layer.toJSON()).toEqual(before)
    const drawing = new DrawSession(v.value, { type: 'polygon' })
    expect(() => layer.startEditing('p')).toThrow('锁定'); expect(drawing.isActive).toBe(true)
    drawing.cancel(); layer.destroy()
  })
  it('redraws only graphics whose selection changed', async () => {
    const v = viewer()
    const layer = new GraphicLayer({ id: 'layer', graphics: [polygon(), { ...polygon(), id: 'other' }] })
    await layer.mount(v.value)
    const redraw = v.host.scene.requestRender
    redraw.mockClear()
    layer.setSelected([])
    expect(redraw).not.toHaveBeenCalled()
    layer.setSelected(['p'])
    expect(redraw).toHaveBeenCalledTimes(1)
    layer.setSelected(['p'])
    expect(redraw).toHaveBeenCalledTimes(1)
    layer.setSelected(['other'])
    expect(redraw).toHaveBeenCalledTimes(3)
    layer.destroy()
  })
})

describe('attribute-driven labels', () => {
  it('preserves zero/false and uses fixed text for missing or structured attributes', () => {
    const node = graphic(); node.style = { ...node.style, label: 'Fallback', labelField: 'value' }
    for (const [value, expected] of [[0,'0'],[false,'false'],['',''],[null,'Fallback'],[{},'Fallback']]) {
      node.properties.value = value; expect(resolveGraphicLabel(node)).toBe(expected)
    }
    delete node.properties.value; expect(resolveGraphicLabel(node)).toBe('Fallback')
    node.style.labelField = 'name'; expect(resolveGraphicLabel(node)).toBe('Point')
    node.properties.name = 'Actual attribute'; expect(resolveGraphicLabel(node)).toBe('Actual attribute')
    expect(() => new Graphic({ ...node, style: { ...node.style, labelField: '  ' } })).toThrow()
  })
  it('updates a field label when properties change without remounting the layer', async () => {
    const v = viewer(), node = graphic(); node.style.labelField = 'count'; node.properties.count = 0
    const layer = new GraphicLayer({ id: 'labels', graphics: [node] }); await layer.mount(v.value)
    const source = v.sources[0] as CustomDataSource
    expect(source.entities.values[0]?.label?.text?.getValue(JulianDate.now())).toBe('0')
    layer.getGraphic('p')!.setOptions({ properties: { count: 12 } })
    expect(source.entities.values[0]?.label?.text?.getValue(JulianDate.now())).toBe('12')
    expect(v.host.dataSources.add).toHaveBeenCalledOnce(); layer.destroy()
  })
})
