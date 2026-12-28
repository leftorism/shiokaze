import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import { once } from 'node:events'
import { JSDOM } from 'jsdom'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import html from '../index.html?raw'
import { Expedition } from '../src/game/expedition'
import { idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import { libraries, model } from '../src/render/models'
import { gouache, setGouacheAtlas } from '../src/render/pixelRenderer'
import { travelMap, updateTravelHud } from '../src/ui/journal'
import { StaminaWheel } from '../src/ui/staminaWheel'
import { placeGLBInstancedFlora } from '../src/world/glbSceneUpgrade'
import { islandIds, islands, registerTrunks } from '../src/world/archipelagoV2'

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
const element = (id: string) => document.getElementById(id)!

describe('风绒体力双显示', () => {
  let page: JSDOM
  beforeEach(() => {
    page = new JSDOM(html, { url: 'http://localhost/' })
    vi.stubGlobal('document', page.window.document)
    vi.stubGlobal('localStorage', page.window.localStorage)
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    element('hud').hidden = false
  })
  afterEach(() => {
    page.window.close()
    vi.unstubAllGlobals()
  })

  it('平地行走十二秒再停下，安静状态保留读数和全部羽毛，只有赏景隐藏 HUD', () => {
    const p = new PlayerPhysics({ x: 100, y: 8, z: 100 }, () => 8)
    const j = new Expedition(p), meter = element('meter'), hud = element('hud')
    p.capacity = p.fluff = 3
    updateTravelHud(j, 0, '', '')
    const input = { ...idle(), forward: .5 }
    for (let frame = 1; frame <= 12 / STEP; frame++) {
      p.step(STEP, input)
      if (frame % 30 === 0) updateTravelHud(j, frame * STEP, '', '')
    }
    expect(p.mode).toBe('walk')
    expect(p.z).not.toBe(100)
    for (const seconds of [12, 23]) {
      updateTravelHud(j, seconds, '', '')
      expect(meter.classList.contains('quiet')).toBe(true)
      // Walking can cross a region boundary and temporarily expand the location card.
      if (seconds === 23) expect(hud.classList.contains('compact')).toBe(true)
      expect(meter.querySelector('.meter-label')!.textContent).toBe('体力 3 / 3')
      expect(meter.querySelectorAll('.plume.full')).toHaveLength(3)
      expect(Number(page.window.getComputedStyle(meter).opacity)).toBeGreaterThanOrEqual(.92)
      for (const node of [meter, meter.parentElement!, hud]) {
        expect(page.window.getComputedStyle(node).display).not.toBe('none')
        expect(page.window.getComputedStyle(node).visibility).not.toBe('hidden')
      }
    }
    hud.classList.add('resting')
    expect(page.window.getComputedStyle(hud).opacity).toBe('0')
  })

  it('上限增长闪金光，液面沿用原节点，耗尽保留暖色虚线槽，凝露按实际锁格标蓝', () => {
    const j = new Expedition(new PlayerPhysics()), meter = element('meter')
    updateTravelHud(j, 0, '', '')
    expect(meter.querySelector('.gained')).toBeNull()
    Object.assign(j.player, { capacity: 9, fluff: 2.5, dew: 1.8 })
    updateTravelHud(j, 1, '', '')
    expect(meter.textContent).toContain('体力 2.5 / 9')
    expect(meter.querySelector('.plume:last-child')!.classList.contains('gained')).toBe(true)
    expect(meter.querySelectorAll('.full')).toHaveLength(2)
    expect(meter.querySelectorAll('.empty')).toHaveLength(6)
    expect(meter.querySelectorAll('.frozen')).toHaveLength(1)
    expect(meter.querySelector('.dew')!.textContent).toBe('凝露 20%')
    const liquid = meter.querySelector('.partial .liquid')!
    expect(liquid.getAttribute('transform')).toBe('translate(0 11.5)')
    expect(liquid.querySelector('[stroke="white"]')).not.toBeNull()
    j.player.fluff = 2.75
    updateTravelHud(j, 1.1, '', '')
    expect(meter.querySelector('.partial .liquid')).toBe(liquid)
    expect(liquid.getAttribute('transform')).toBe('translate(0 5.75)')
    j.player.fluff = j.player.dew = 0
    updateTravelHud(j, 2, '', '')
    expect(meter.textContent).toContain('体力 0 / 9')
    expect(meter.querySelectorAll('.empty .plume-track')).toHaveLength(9)
    expect(meter.querySelector('.frozen')).toBeNull()
    expect(meter.querySelector<HTMLElement>('.dew')!.hidden).toBe(true)
    const track = page.window.getComputedStyle(meter.querySelector('.plume-track')!)
    expect(track.strokeDasharray).toMatch(/3/)
    expect(track.stroke).not.toBe('none')
  })

  function setupWheel() {
    const p = new PlayerPhysics()
    Object.assign(p, { x: 0, y: 0, z: 0, capacity: 4, fluff: 4, mode: 'walk' })
    const { innerWidth: width, innerHeight: height } = page.window
    const camera = new THREE.PerspectiveCamera(60, width / height, .1, 500)
    camera.position.set(0, 1.15, 10)
    const host = element('staminaWheel'), wheel = new StaminaWheel()
    const update = (seconds: number) => wheel.update(p, camera, seconds)
    return { p, camera, width, height, host, wheel, update }
  }

  it('满体力攀爬即显，肩部投影跟随、双向钳制，背面回到中心偏右', () => {
    const { p, width, height, host, update } = setupWheel()
    const x = () => parseFloat(host.style.left), y = () => parseFloat(host.style.top)
    update(0)
    expect(host.hidden).toBe(true)
    p.mode = 'climb'
    update(.01)
    expect(host.hidden).toBe(false)
    expect(host.style.opacity).toBe('1')
    expect(x()).toBe(width / 2 + 58)
    expect(y()).toBe(height / 2 - 20)
    p.x = p.y = 1
    update(.02)
    expect(x()).toBeGreaterThan(width / 2 + 58)
    expect(y()).toBeLessThan(height / 2 - 20)
    for (const side of [-1, 1]) {
      p.x = p.y = side * 1000
      update(.03)
      expect(x() / width).toBeCloseTo(side > 0 ? .93 : .07)
      expect(y() / height).toBeCloseTo(side > 0 ? .07 : .93)
    }
    p.z = 11
    update(.04)
    expect(x()).toBe(width / 2 + 58)
    expect(y()).toBe(height / 2 - 20)
  })

  it('消耗和回复复用分段，亮边随液面移动，低体力阈值随上限变化', () => {
    const { p, host, update } = setupWheel()
    p.fluff = 2.25
    update(0)
    expect(host.hidden).toBe(false)
    const segments = host.querySelectorAll('.wheel-segment'), edge = host.querySelector('.wheel-edge')!
    expect(segments).toHaveLength(4)
    expect(Array.from(segments, slot => Number(slot.getAttribute('stroke-dashoffset')))).toEqual([0, 0, 75, 100])
    expect(host.querySelector('text')!.textContent).toBe('2')
    expect(edge.getAttribute('visibility')).toBe('visible')
    const angle = edge.getAttribute('transform')
    p.fluff = 2.4
    update(.1)
    expect(host.querySelector('.wheel-edge')).toBe(edge)
    expect(edge.getAttribute('transform')).not.toBe(angle)
    expect(Number(segments[2].getAttribute('stroke-dashoffset'))).toBe(60)
    p.fluff = .85
    update(.2)
    expect(host.classList.contains('low')).toBe(true)
    expect(host.classList.contains('empty')).toBe(false)
    expect(page.window.getComputedStyle(host.querySelector('.wheel-fill')!).stroke).toMatch(/#ff624f|rgb\(255, 98, 79\)/)
    for (let n = 1; n <= 9; n++) {
      p.capacity = n
      p.fluff = .31
      update(.3 + n / 10)
      expect(host.querySelectorAll('.wheel-fill')).toHaveLength(n)
      expect(host.classList.contains('low')).toBe(n !== 1)
    }
  })

  it.each(['walk', 'boat'] as const)('%s 凝露只在新增锁格时提醒 1.1 秒，持续起雾或全部冻结也不常驻', mode => {
    const { p, host, update } = setupWheel()
    p.mode = mode
    p.dew = .03
    update(0)
    expect(host.hidden).toBe(true)
    p.dew = 2.4
    p.fluff = p.available
    update(.1)
    expect(host.hidden).toBe(false)
    expect(host.querySelectorAll('.wheel-segment.frozen')).toHaveLength(2)
    update(1)
    expect(host.style.opacity).toBe('1')
    update(1.1)
    expect(Number(host.style.opacity)).toBeCloseTo(.5)
    expect(host.hidden).toBe(false)
    p.dew = 2.9
    update(1.21)
    expect(host.hidden).toBe(true)
    p.dew = 4
    p.fluff = 0
    update(2)
    expect(host.hidden).toBe(false)
    expect(host.querySelectorAll('.frozen')).toHaveLength(4)
    update(3.11)
    expect(host.hidden).toBe(true)
  })

  it('回满稳定 0.85 秒后渐隐，途中消耗可取消', () => {
    const { p, host, update } = setupWheel()
    p.fluff -= .5
    update(0)
    p.fluff = p.capacity
    update(1)
    update(1.84)
    expect(host.style.opacity).toBe('1')
    update(1.95)
    expect(Number(host.style.opacity)).toBeCloseTo(.5)
    p.fluff -= .5
    update(2)
    expect(host.style.opacity).toBe('1')
    p.fluff = p.capacity
    update(2.1)
    update(3.2)
    expect(host.hidden).toBe(true)
    expect(host.style.opacity).toBe('0')
  })

  it('旋尾只计完整格，左上角显示可继续攀爬的余量，临界值不会进位', () => {
    const { p, host, update } = setupWheel()
    const j = new Expedition(p)
    for (const [fluff, hud, spins] of [[.5, '0.5', '0'], [.9999, '0.9', '0'], [1, '1', '1'], [1.25, '1.2', '1']] as const) {
      p.capacity = 4
      p.fluff = fluff
      update(1)
      updateTravelHud(j, 1, '', '')
      expect(host.querySelector('text')!.textContent).toBe(spins)
      expect(element('meter').querySelector('b')!.textContent).toBe(hud + ' / 4')
      expect(element('meter').getAttribute('aria-valuetext')).toBe(hud + ' / 4')
    }
  })

  it('回港和重开清除尚未计时的预警、凝露提示、旧的闪烁和回满倒计时', () => {
    const { p, host, wheel, update } = setupWheel()
    wheel.flashEmpty()
    wheel.reset()
    update(0)
    expect(host.hidden).toBe(true)
    p.dew = 1.2
    p.fluff = p.available
    update(1)
    wheel.flashEmpty(1)
    wheel.reset()
    expect(host.hidden).toBe(true)
    expect(host.matches('.empty,.low')).toBe(false)
    update(1.01)
    expect(host.hidden).toBe(true)
    p.mode = 'climb'
    update(1.02)
    expect(host.querySelector('text')!.textContent).toBe('3')
    expect(host.querySelectorAll('.frozen')).toHaveLength(1)
  })

  it('空白档只标主岛，踏足后才在薄雾处标记岛名', () => {
    const j = new Expedition(new PlayerPhysics())
    for (const id of islandIds) {
      const svg = travelMap(j)
      expect(svg.includes(islands[id].name)).toBe(id === 'main')
      j.visited.add(id)
      expect(travelMap(j)).toContain(islands[id].name)
    }
  })

  it('空中耗尽和外部预警显示朱红空环，滞空时回满也不会持续遮挡视线', () => {
    const { p, host, update, wheel, camera } = setupWheel()
    wheel.flashEmpty()
    update(10)
    expect(host.hidden).toBe(false)
    expect(host.classList.contains('empty')).toBe(true)
    expect(host.querySelector('text')!.textContent).toBe('0')
    update(10.7)
    expect(host.classList.contains('empty')).toBe(false)
    update(12)
    expect(host.hidden).toBe(true)
    wheel.flashEmpty(13)
    update(13.2)
    expect(host.classList.contains('empty')).toBe(true)
    p.fluff = .06
    for (const mode of ['climb', 'air', 'glide'] as const) {
      p.mode = mode
      update(14)
      expect(host.hidden).toBe(false)
      expect(host.classList.contains('empty')).toBe(true)
      expect(host.classList.contains('low')).toBe(true)
    }
    p.fluff = p.capacity
    update(15)
    expect(host.hidden).toBe(false)
    expect(host.classList.contains('low')).toBe(false)
    update(20)
    expect(host.hidden).toBe(true)
    wheel.update(Object.assign(p, { exhausted: true }), camera, 21)
    expect(host.classList.contains('empty')).toBe(true)
  })

  it('不足一百分之一格时不会打扰漫步，但已经显示的圆环会等最后一点体力回满', () => {
    const { p, host, update } = setupWheel()
    p.fluff = p.capacity - .005
    update(0)
    expect(host.hidden).toBe(true)
    p.fluff -= .1
    update(1)
    p.fluff = p.capacity - .005
    update(2)
    update(5)
    expect(host.hidden).toBe(false)
    expect(host.style.opacity).toBe('1')
    p.fluff = p.capacity
    update(6)
    update(7.1)
    expect(host.hidden).toBe(true)
  })
})

describe('水粉图集、接地与材质兼容性', () => {
  it('便携入口在回环地址提供原始高清 PNG 与 SVG，查询串和 HEAD 不影响类型', async () => {
    const png = readFileSync(new URL('../public/models/gouache_atlas.png', import.meta.url))
    // Mount the portable layout in memory. Exercise the actual HTTP handler
    // on an ephemeral loopback port without writing an archive or starting a browser.
    const files = new Map([
      ['index.html', Buffer.from(html)], ['models/gouache_atlas.png', png], ['assets/mark.svg', Buffer.from('<svg/>')],
    ])
    const root = new URL('../scripts/', import.meta.url)
    vi.doMock('node:fs', () => ({
      readFileSync: (url: URL) => files.get(url.href.slice(root.href.length)),
      readdirSync: (url: URL) => [...files.keys()].filter(key => new URL(key, root).href.startsWith(url.href))
        .map(key => ({ name: key.split('/').at(-1), isFile: () => true })),
    }))
    let server: Server | undefined
    vi.doMock('node:http', () => ({
      createServer(handler: RequestListener) {
        const http = server = createServer(handler)
        return {
          on: http.on.bind(http),
          listen: (_port: number, host: string) => http.listen(0, host),
        }
      },
    }))
    try {
      const entry = '../scripts/serve_release.mjs'
      await import(entry)
      if (!server) throw new Error('便携服务未启动')
      if (!server.listening) await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('没有本机地址')
      expect(address.address).toBe('127.0.0.1')
      const url = `http://127.0.0.1:${address.port}`
      const res = await fetch(url + '/models/gouache_atlas.png')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      const bytes = Buffer.from(await res.arrayBuffer())
      expect(bytes.equals(png)).toBe(true)
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([2048, 1024])
      const svg = await fetch(url + '/assets/mark.svg?v=2', { method: 'HEAD' })
      expect(svg.status).toBe(200)
      expect(svg.headers.get('content-type')).toBe('image/svg+xml')
    } finally {
      vi.doUnmock('node:fs')
      vi.doUnmock('node:http')
      server?.close()
      server?.closeAllConnections()
    }
  })

  it('同键单例、遮挡宏和接地宏互相独立，所有变体共享同一个阴影 uniform', () => {
    const plain = gouache(0xffffff, 'painted')
    const rooted = gouache(0xffffff, 'painted', false, true)
    const leaves = gouache(0xffffff, 'leaves', true)
    expect(plain).toBe(gouache(0xffffff, 'painted', false, false))
    expect(rooted).not.toBe(plain)
    expect(rooted).toBe(gouache(0xffffff, 'painted', false, true))
    expect(plain.defines.GROUND_BLEND).toBeUndefined()
    expect(rooted.defines.GROUND_BLEND).toBe(1)
    expect(leaves.defines.CAMERA_OCCLUDER).toBe(1)
    expect(plain.defines.CAMERA_OCCLUDER).toBeUndefined()
    for (const kind of ['solid', 'land', 'cloud', 'leaves', 'painted'] as const) {
      const material = gouache(0x8fbd90, kind)
      expect(material.uniforms.shadowMap).toBe(plain.uniforms.shadowMap)
      if (kind === 'painted' || kind === 'leaves') {
        expect(material.defines.USE_GOUACHE_ATLAS).toBe(1)
        expect(material.uniforms.gouacheAtlas).toBe(rooted.uniforms.gouacheAtlas)
      } else expect(material.defines.USE_GOUACHE_ATLAS).toBeUndefined()
    }
    expect(rooted.vertexShader).toContain('vRawLocalY = rawLocalY')
    expect(rooted.fragmentShader).toContain('wash(world.xz * 1.85)')
    expect(rooted.fragmentShader).toContain('smoothstep(-0.35, 0.58, rootY)')
    expect(rooted.fragmentShader).toContain('color *= contactAO')
  })

  it('8 个周期槽用连续梯度采样，明度微法线和笔触一起退至远景，无 UV 保持原色', () => {
    const shader = gouache(0xffffff, 'painted')
    expect(shader.defaultAttributeValues.uv).toEqual([0, 0])
    expect(shader.vertexShader).toContain('vAtlasUv = uv')
    const fragment = shader.fragmentShader
    for (const term of [
      'abs(vAtlasUv.x) + abs(vAtlasUv.y) < 1e-4', 'floor(vAtlasUv.x / 32.0)',
      'mod(tileId, 4.0)', 'floor(tileId / 4.0)', 'slotOrigin + (0.25 + 0.5 * wrapped) * slotScale',
      'dFdx(localUv) * 0.5 * slotScale', 'dFdy(localUv) * 0.5 * slotScale',
      'textureGrad(gouacheAtlas, atlasUv, dUx, dUy)', 'dFdx(height)', 'dFdy(height)',
      'smoothstep(85.0, 140.0, camDist)', 'mix(texBrush, vec3(1.0), distant)',
    ]) expect(fragment).toContain(term)
    expect(fragment.indexOf('base *= paintBrush')).toBeLessThan(fragment.indexOf('discard;'))
  })

  it('内置图集是 64 × 32 的周期笔触，换图后已缓存的实例化树冠同步更新', () => {
    const uniform = gouache(0xffffff, 'painted').uniforms.gouacheAtlas
    const leaves = gouache(0xffffff, 'leaves').uniforms.gouacheAtlas
    const fallback = uniform.value as THREE.DataTexture
    expect(fallback).toBeInstanceOf(THREE.DataTexture)
    expect(fallback.flipY).toBe(false)
    expect(fallback.image).toMatchObject({ width: 64, height: 32 })
    const pixels = fallback.image.data!
    expect(new Set(pixels).size).toBeGreaterThan(12)
    for (let tile = 0; tile < 8; tile++) {
      const origin = 4 * ((tile % 4) * 16 + Math.floor(tile / 4) * 16 * 64)
      for (let y = 0; y < 16; y++) {
        const row = origin + y * 64 * 4
        const repeat = origin + (y % 8) * 64 * 4
        expect(pixels.slice(row, row + 32)).toEqual(pixels.slice(repeat + 32, repeat + 64))
      }
    }
    const hd = new THREE.Texture()
    try {
      setGouacheAtlas(hd)
      expect(leaves.value).toBe(hd)
      expect(hd).toMatchObject({ flipY: false, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
        minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.NoColorSpace })
    } finally {
      setGouacheAtlas(fallback)
      hd.dispose()
    }
  })

  it('实载九库区分静态根部、悬挂和动态件，灯果与船体继续引用原单例', () => {
    const plain = gouache(0xffffff, 'painted')
    for (const library of libraries) {
      const scene = model(library, 'Scene')
      for (const asset of scene.children) asset.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return
        const material = node.material
        if (material.transparent) {
          expect(material).toBeInstanceOf(THREE.MeshStandardMaterial)
          expect(material.depthWrite).toBe(false)
          return
        }
        const moving = ['GreatBell', 'Waterwheel', 'ShishiOdoshiPivot'].includes(node.parent!.name)
        const grounded = !moving && (library === 'flora' || (library === 'landmarks' && asset.name !== 'EdoChime') ||
          (library === 'architecture' && asset.name !== 'NodateParasol' && node.name !== 'MillCurrent'))
        expect(material.defines.GROUND_BLEND, node.name).toBe(grounded ? 1 : undefined)
        expect(material.uniforms.gouacheAtlas, node.name).toBe(plain.uniforms.gouacheAtlas)
        expect(material.uniforms.shadowMap, node.name).toBe(plain.uniforms.shadowMap)
      })
    }
    for (const [library, name] of [['props', 'PuffFruit_Pigment'], ['post_skiff', 'PostSkiff_Pigment']] as const)
      expect((model(library, name) as THREE.Mesh).material).toBe(plain)
  })

  it('森林实例化更换材质后，树、灌木和岩石仍保留接地标记，动态道具没有标记', { timeout: 30000 }, () => {
    const plain = gouache(0xffffff, 'painted')
    try {
      const batches = placeGLBInstancedFlora(new THREE.Scene(), model)
      for (const name of ['SummerCamphorA', 'LushShrub', 'MossRock']) {
        const batch = batches.find(mesh => mesh.name === name)!
        const marker = batch.geometry.getAttribute('floraRoot')
        expect(marker.count).toBe(batch.geometry.getAttribute('position').count)
        expect(marker.array.every(value => value === 1)).toBe(true)
        const material = batch.material as THREE.ShaderMaterial
        expect(material.uniforms.gouacheAtlas).toBe(plain.uniforms.gouacheAtlas)
        expect(material.vertexShader).toContain('if (floraRoot > .5) vRawLocalY = rawLocalY')
        if (name !== 'SummerCamphorA') expect(material).toBe(plain)
      }
      const shell = model('props', 'PuffFruit_Pigment') as THREE.Mesh
      expect(shell.geometry.hasAttribute('floraRoot')).toBe(false)
      expect(plain.defaultAttributeValues).toMatchObject({ floraRoot: [0] })
    } finally {
      registerTrunks([])
    }
  })

  it('浏览器并行请求一次高清图，缺图回退，传入 read 时完全跳过图片加载', async () => {
    // Keep the real setup GLBs intact while exercising all loader paths with an empty scene.
    vi.resetModules()
    const { loadModels } = await import('../src/render/models')
    const { gouache: paint } = await import('../src/render/pixelRenderer')
    const uniform = paint(0xffffff, 'painted').uniforms.gouacheAtlas
    const fallback = uniform.value, image = new THREE.Texture<HTMLImageElement>()
    const scene = new TextEncoder().encode('{"asset":{"version":"2.0"},"scenes":[{}]}').buffer
    const atlas = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValueOnce(image)
      .mockRejectedValueOnce(new Error('missing atlas'))
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(() => new GLTFLoader().parseAsync(scene, ''))
    try {
      await loadModels()
      expect(atlas).toHaveBeenCalledWith(`${import.meta.env.BASE_URL}models/gouache_atlas.png`)
      expect(uniform.value).toBe(image)
      await loadModels()
      expect(uniform.value).toBe(fallback)
      await loadModels(() => scene)
      expect(atlas).toHaveBeenCalledTimes(2)
    } finally {
      vi.restoreAllMocks()
      image.dispose()
    }
  })
})
