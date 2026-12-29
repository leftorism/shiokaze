import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createServer, type RequestListener, type Server } from 'node:http'
import { once } from 'node:events'
import { JSDOM } from 'jsdom'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import html from '../index.html?raw'
import { Expedition } from '../src/game/expedition'
import { boatDeck } from '../src/player/boatController'
import { idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import { sugarGliderAvatar } from '../src/player/sugarGliderAvatar'
import { libraries, model } from '../src/render/models'
import { gouache, setGouacheAtlas, ShadowCamera, swayDepthMaterial } from '../src/render/pixelRenderer'
import { travelMap, updateTravelHud } from '../src/ui/journal'
import { StaminaWheel } from '../src/ui/staminaWheel'
import { placeGLBInstancedFlora } from '../src/world/glbSceneUpgrade'
import { FOG_LINE, islandIds, islands, registerTrunks } from '../src/world/archipelagoV2'
import { daylightSkyGLSL } from '../src/world/daylightMoods'
import { sampleEcology } from '../src/world/ecologyField'
import { skyline } from '../src/world/landscape'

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

describe('山坡连续行走、抓握与暖身', () => {
  const start = { x: 220, y: 8, z: 7 }
  const grade = (degrees: number) => Math.tan(degrees * Math.PI / 180)
  const uphill = { ...idle(), forward: 1 }

  it.each([
    { degrees: 36, right: 0 }, { degrees: 43, right: 0 }, { degrees: 46, right: 0 },
    { degrees: 43, right: .75, seam: .03 },
  ])('$degrees° 草坡从静止起步连续三秒，横向输入 $right，无误抓或停帧', ({ degrees, right, seam = 0 }) => {
    const floor = (_: number, z: number) => start.y + (start.z - z) * grade(degrees) + (z < 4 ? seam : 0)
    const p = new PlayerPhysics(start, floor)
    const input = { ...uphill, right }
    let slowest = Infinity
    for (let frame = 0; frame < 3 / STEP; frame++) {
      const { x, z } = p
      p.step(STEP, input)
      const along = ((p.x - x) * right + z - p.z) / Math.hypot(1, right)
      slowest = Math.min(slowest, along / STEP)
      expect(p.mode, `frame ${frame}`).toBe('walk')
      expect(p.y).toBeCloseTo(floor(p.x, p.z), 8)
    }
    expect(slowest).toBeGreaterThan(3.5)
    expect(Math.hypot(p.vx, p.vz)).toBeLessThan(5.8)
    expect(p.climbPhase).toBe(0)
    expect(p.fluff).toBe(p.capacity)
  })

  it.each([0, .75, 1])('44.75° 锯齿折棱坡，横向输入 %s，360 帧持续向前且模式切换不超过两次', right => {
    const floor = (_: number, z: number) => {
      const run = start.z - z
      return 8 + run * grade(44.75) + .08 * Math.abs(run - 2 * Math.round(run / 2))
    }
    const p = new PlayerPhysics(start, floor)
    p.capacity = p.fluff = 6
    const input = { ...uphill, right }
    let switches = 0, climbed = false
    for (let i = 0; i < 360; i++) {
      const { mode, z } = p
      p.step(STEP, input)
      if (mode !== p.mode) switches++
      climbed ||= p.mode === 'climb'
      expect(z - p.z, 'frame ' + i).toBeGreaterThan(1e-6)
      expect(p.mantleRemaining).toBe(0)
    }
    expect(climbed).toBe(true)
    expect(switches).toBeLessThanOrEqual(2)
    expect(p.y).toBeGreaterThan(19)
  })

  it('陡壁中间短暂转缓，越过折棱前不松爪，松开推杆后立即脱手', () => {
    const floor = (_: number, z: number) => {
      const run = start.z - z
      return start.y + run * grade(52) - .6 * Math.min(.62, Math.max(0, run - 2))
    }
    const p = new PlayerPhysics(start, floor)
    for (let frame = 0; frame < 1 / STEP; frame++) {
      const previous = p.climbPhase
      p.step(STEP, uphill)
      expect(p.mode, `frame ${frame}`).toBe('climb')
      expect(p.climbPhase).toBeGreaterThan(previous)
    }
    expect(start.z - p.z).toBeGreaterThan(2.62)
    const remaining = p.fluff
    p.step(STEP, idle())
    expect(p.mode).not.toBe('climb')
    expect(p.fluff).toBe(remaining)
  })

  it.each([[1, 0], [1, 1], [.5, 1]])('52° 岩面推杆 (%s, %s)，三秒内只抓一次，拉拽相位和实际位移逐帧前进', (forward, right) => {
    const summit = start.y + 14.4
    const floor = (_: number, z: number) => Math.min(summit, start.y + (start.z - z) * grade(52))
    const p = new PlayerPhysics(start, floor)
    p.capacity = p.fluff = 4
    const input = { ...idle(), forward, right }
    let switches = 0
    for (let frame = 0; frame < 3 / STEP; frame++) {
      const { mode, climbPhase, z } = p
      p.step(STEP, input)
      if (p.mode !== mode) switches++
      expect(p.mode, `frame ${frame}`).toBe('climb')
      expect(p.climbPhase).toBeGreaterThan(climbPhase)
      expect(p.z).toBeLessThan(z)
    }
    expect(switches).toBe(1)
    expect(p.fluff).toBeLessThan(4)
    let released = false
    for (let i = 0; i < 2 / STEP && !p.settled; i++) {
      const z = p.z
      p.step(STEP, input)
      expect(p.z).toBeLessThan(z)
      expect(p.y).toBeGreaterThanOrEqual(floor(p.x, p.z) - 1e-6)
      if (p.mode !== 'climb') released = true
      if (released) expect(p.mode).not.toBe('climb')
    }
    expect(p.settled).toBe(true)
    expect(p.y).toBeCloseTo(summit)
  })

  it('耗尽风绒时沿等高线绕行，持续轻滑且不会靠斜推蹭高', () => {
    const p = new PlayerPhysics(start, (_, z) => start.y + (start.z - z) * grade(52))
    p.fluff = 0
    for (let frame = 0; frame < 3 / STEP; frame++) {
      const { x, z } = p
      p.step(STEP, { ...uphill, right: 1 })
      expect(p.mode).toBe('walk')
      expect(p.x).toBeGreaterThan(x)
      expect(p.z).toBeGreaterThan(z)
      expect((p.z - z) / STEP).toBeLessThan(1)
    }
    expect(p.x - start.x).toBeGreaterThan(10)
    expect(p.fluff).toBe(0)
  })

  it('雾中风绒全冻结，斜推到坡脚后只沿壁移动，不反复上蹭回滑', () => {
    const y = FOG_LINE + 5
    const p = new PlayerPhysics({ ...start, y, z: start.z + .7 },
      (_, z) => y + Math.max(0, start.z - z) * grade(52))
    p.dew = p.capacity
    const input = { ...uphill, right: .6 }
    for (let frame = 0; frame < 1 / STEP; frame++) p.step(STEP, input)
    const { x, z } = p
    for (let frame = 0; frame < 2 / STEP; frame++) {
      p.step(STEP, input)
      expect(p.z).toBeCloseTo(z, 6)
    }
    expect(p.x - x).toBeGreaterThan(5)
    expect(p.fluff).toBe(0)
  })

  it('暖身在雾线以上清露并保持满风绒，到期恢复凝露与攀爬消耗', () => {
    const y = FOG_LINE + 5
    const p = new PlayerPhysics({ ...start, y }, (_, z) => y + (start.z - z) * grade(52))
    p.capacity = 3
    p.fluff = 0
    p.dew = 2
    p.warmShield = 3 + STEP / 2
    for (let frame = 0; frame < 3 / STEP; frame++) {
      p.step(STEP, uphill)
      expect(p.dew).toBe(0)
      expect(p.fluff).toBe(p.capacity)
    }
    expect(p.mode).toBe('climb')
    expect(p.warmShield).toBeCloseTo(STEP / 2, 8)
    p.step(STEP, uphill)
    expect(p.warmShield).toBe(0)
    expect(p.dew).toBeGreaterThan(0)
    expect(p.fluff).toBeLessThan(p.capacity)
  })
})

describe('水粉图集、接地与材质兼容性', () => {
  it('五类叶簇共用风摆后的镂空和木漏日投影，旧网格实心，透光边不写入墨线通道', () => {
    const leaves = gouache(0xffffff, 'leaves'), depth = swayDepthMaterial()
    const mask = (shader: string) => shader.match(/vec2 leafFrame[\s\S]*?float leafClusterAlpha[\s\S]*?\n  }/)![0]
    try {
      for (const material of [leaves, depth]) {
        expect(material.defaultAttributeValues.uv1).toEqual([0, 0])
        expect(material.vertexShader).toContain('attribute vec2 uv1;')
        expect(material.vertexShader).toContain('vLeafCard = uv1;')
        expect(material.fragmentShader).toContain('varying vec2 vLeafCard;')
        expect(material.depthWrite).toBe(true)
        expect(material.transparent).toBe(false)
      }
      const shared = mask(leaves.fragmentShader)
      expect(mask(depth.fragmentShader)).toBe(shared)
      expect(shared).toContain('if (vLeafCard.y <= 0.25) return 1.0;')
      expect(shared).toContain('floor(vLeafCard.x + 0.5)')
      expect(shared).toContain('vec2(vLeafCard.x - shapeId, vLeafCard.y - 1.0) / 0.45')
      expect(shared).toContain('wash(worldPos.xz')
      expect(shared).toContain('float t = smoothstep(.72, 1.0, r);')
      expect(shared).toContain('cos(20.0 * a + 1.35 * sin(3.0 * a) + .62 * cos(7.0 * a) - 1.6 * t)')
      expect(shared).toContain('float pineRadius = .72 + (.16 + .063 * sin(7.0 * a) + .041 * cos(4.0 * a)) * tuft * tuft;')
      expect(shared).toContain('return pineRadius - r;')
      expect(shared).not.toMatch(/\b(for|while|texture|dFdx|dFdy|fwidth)\s*\(/)
      for (const [i, stroke] of ['ovalLeaf', 'blossom', 'maple', 'ginkgo', 'pineNeedle'].entries()) {
        expect(shared).toContain(`shapeId == ${i + 1}.0`)
        expect(shared).toContain(`d = ${stroke}(`)
      }
      expect(depth.vertexShader.indexOf('vWorld = world')).toBeGreaterThan(depth.vertexShader.indexOf('applyWind(world, rawLocalY)'))
      expect(depth.fragmentShader).toContain('if (leafClusterAlpha(vLeafCard, vWorld) < 0.5) discard;')
      expect(leaves.fragmentShader).toContain('float leafAlpha = leafClusterAlpha(vLeafCard, world);')
      expect(leaves.fragmentShader).toContain('if (leafAlpha < 0.5) discard;')
      expect(leaves.fragmentShader).toContain('smoothstep(0.48, 0.68, leafAlpha)')
      expect(leaves.fragmentShader).toContain('outlineWeight = 0.03')
      expect(leaves.fragmentShader).toContain('gl_FragColor=vec4(color,outlineWeight)')
      expect(leaves.alphaToCoverage).toBe(false)
    } finally {
      depth.dispose()
    }
  })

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
      expect(material.defines.LAND_GOUACHE).toBe(kind === 'land' ? 1 : undefined)
      expect(material.defines.LEAF_LIGHTING).toBe(kind === 'leaves' ? 1 : undefined)
      if (kind === 'painted' || kind === 'leaves' || kind === 'land') {
        expect(material.defines.USE_GOUACHE_ATLAS).toBe(1)
        expect(material.uniforms.gouacheAtlas).toBe(rooted.uniforms.gouacheAtlas)
      } else expect(material.defines.USE_GOUACHE_ATLAS).toBeUndefined()
    }
    expect(rooted.vertexShader).toContain('vRawLocalY = rawLocalY')
    expect(rooted.fragmentShader).toContain('wash(world.xz * 1.85)')
    expect(rooted.fragmentShader).toContain('smoothstep(-0.35, 0.58, rootY)')
    expect(rooted.fragmentShader).toContain('color *= contactAO')
  })

  it('无 UV 地形以世界米制投影三层水粉，峭壁改用两侧岩层，纸纹在 28 米退净', () => {
    const land = gouache(0xffffff, 'land')
    expect(land.vertexColors).toBe(true)
    expect(land.defines.LAND_GOUACHE).toBe(1)
    const shader = land.fragmentShader
    const terrain = shader.split('#ifdef LAND_GOUACHE')[1].split('#else')[0]
    expect(terrain).not.toContain('vAtlasUv')
    for (const term of [
      'STONE_MORTAR = 2.0', 'PLASTER_WALL = 3.0',
      'world.xz / period', 'world.zy / period', 'world.xy / period', '1.0 - abs(geometricNormal.y)',
      'landBrush(FOLIAGE_DAB, 14.0', 'landBrush(FOLIAGE_DAB, 1.6', 'landBrush(PLASTER_WALL, 1.6',
      'landBrush(STONE_MORTAR, 1.6', 'brushRelief(normal', 'landBrush(PLASTER_WALL, 0.32',
      '1.0 - smoothstep(8.0, 28.0, dist)',
    ]) expect(terrain).toContain(term)
    expect(shader).toContain('FOLIAGE_DAB = 5.0')
    expect(shader).toContain('base = landGouache(base, geometricNormal, normal, dist)')
    expect(shader.indexOf('base = landGouache')).toBeLessThan(shader.indexOf('discard;'))
    expect(shader).toContain('smoothstep(.032, .16, base.g - base.r)')
  })

  it('树皮与石材仅接收两成实例染色，草根使用可选地色，缺省时低岸保留湿沙亮度', () => {
    const leaves = gouache(0xffffff, 'leaves')
    expect(leaves.defaultAttributeValues).toMatchObject({ instanceGround: [0, 0, 0], floraRoot: [0] })
    for (const term of [
      'attribute vec3 instanceGround', 'dot(instanceGround, instanceGround) > 0.001',
      'vRawLocalY *= length(mat3(modelMatrix) * instanceMatrix[1].xyz)',
      'floor(vAtlasUv.x / 32.0)', 'abs(tileId - 4.0) < 0.5 || abs(tileId - 2.0) < 0.5',
      'mix(vec3(1.0), instanceColor, woody ? 0.20 : 1.0)',
    ]) expect(leaves.vertexShader).toContain(term)
    const shader = leaves.fragmentShader
    for (const term of [
      'smoothstep(0.0, 0.36, vRawLocalY)', 'mix(base, vGround, 0.78 * root)', 'contactAO = 1.0 - .14 * root * root',
      'vec3(0.0, 1.0, 0.0), 0.60 * root', 'vec3(0.86, 0.69, 0.42)',
      'smoothstep(2.4, 3.5, world.y)', 'mix(.055, .24, inland)',
    ]) expect(shader).toContain(term)
    expect(shader.indexOf('0.60 * root')).toBeLessThan(shader.indexOf('float lambert='))
  })

  it('叶簇包裹光、透射与有机近镜淡出独立于镜像裁切，彩色和投影共用可调风摆', () => {
    const leaves = gouache(0xffffff, 'leaves'), depth = swayDepthMaterial()
    for (const material of [leaves, depth]) {
      expect(material.uniforms.swayStart.value).toBe(.65)
      expect(material.uniforms.swayHeight.value).toBe(4.8)
      expect(material.vertexShader).toContain('smoothstep(swayStart, swayHeight, rawLocalY)')
    }
    expect(leaves.uniforms.reflectionClip).toBe(gouache(0xffffff, 'land').uniforms.reflectionClip)
    expect(leaves.vertexShader).toContain('smoothstep(1.55, 3.45, rawLocalY)')
    expect(leaves.vertexShader).toContain('length(position.xz)')
    const shader = leaves.fragmentShader
    for (const term of [
      'if (!woody && !isStone)', 'normalize(mix(normal, dome, .30))',
      'clamp((lambert + 0.44) / 1.44', 'mix(wet, wrapped, .16)',
      'smoothstep(.18, .28, wrapped)', 'smoothstep(.46, .57, wrapped)', 'smoothstep(.78, .88, wrapped)',
      'dot(-view, sun)', '0.16 * warmTint * sunlightFactor', 'reflectionClip > 0.5 && world.y < -0.12',
      'if (reflectionClip < 0.5 && occluderEnabled > 0.5)', '0.42 + min(0.52, along * 0.075)', 'smoothstep(radius - .05, radius + .12, gap)',
      'if (dist < 0.85) discard;', 'if (keep < 0.18) discard;', 'color += vec3(.096, .048, .062)',
      'outlineWeight = 0.03', 'mix(color, hazeColor', 'warmTint * tips * sunlightFactor',
      'vCrownShade.x', 'vCrownShade.y', 'sampleBrush(FOLIAGE_DAB, clusterUV', 'sampleBrush(FOLIAGE_DAB, tipUV',
      'wash(clusterUV)', 'wash(tipUV)', 'lambert += foliageDetail * clamp(leafDab, -.52, .52)',
    ]) expect(shader).toContain(term)
    expect(shader.lastIndexOf('sampleBrush(FOLIAGE_DAB')).toBeLessThan(shader.indexOf('discard;'))
    expect(shader.indexOf('mix(normal, dome')).toBeLessThan(shader.indexOf('float lambert='))
    expect(shader.indexOf('lambert +=')).toBeLessThan(shader.indexOf('float wrapped'))
    expect(shader).not.toContain('bayer4')
    depth.dispose()
  })

  it('岩石沿用地形的三段岩彩，去掉亮边并减淡墨线', () => {
    const shader = gouache(0xffffff, 'painted').fragmentShader
    expect(shader).toContain('bool isStone = abs(tileId - 2.0) < 0.5')
    expect(shader).toContain('if (isStone) bands = mineralBands(lambert) * sunlightFactor')
    expect(shader).toContain('rimStrength = isStone ? 0.0 : 1.0')
    expect(shader).toContain('if (isStone) outlineWeight = 0.22')
    expect(shader).toContain('outlineWeight = 0.10')
    expect(shader).not.toContain('outlineWeight = 0.95')
  })

  it('云层按视线取真实天空底色，云底与轮廓零墨线', () => {
    const cloud = gouache(0xffffff, 'cloud')
    expect(cloud.uniforms.cloud.value).toBe(1)
    expect(cloud.fragmentShader).toContain(daylightSkyGLSL)
    for (const term of ['daylightSky(ray, time)', 'smoothstep(18.0, 68.0, world.y', 'mix(cloudShadow, cloudDiffuse',
      'mix(milk, cloudBody', 'mix(milk, cloudHighlight', 'mix(skyBg, milk, coverage)', 'outlineWeight = 0.0']) {
      expect(cloud.fragmentShader).toContain(term)
    }
  })

  it('每片夏云都宽展贴近凝结层，云肩宽阔且中高部没有成片下陷的法线', () => {
    const sky = new THREE.Group()
    skyline(sky)
    expect(sky.children.length).toBeGreaterThan(0)
    for (const cloud of sky.children as THREE.Mesh[]) {
      const geo = cloud.geometry, p = geo.attributes.position
      // Each bank should be a single shell with no tunnels between lobes.
      // On a closed triangular manifold 2E = 3F, so V - E + F = V - F/2.
      expect(p.count - geo.index!.count / 6).toBe(2)
      geo.computeBoundingBox()
      const box = geo.boundingBox!, height = box.max.y - box.min.y
      const centre = box.getCenter(new THREE.Vector3())
      const tangent = new THREE.Vector3(centre.z, 0, -centre.x).normalize()
      const width = new THREE.Box2(), point = new THREE.Vector2()
      const shelf = new THREE.Box2(), shoulder = new THREE.Box2()
      const normal = new THREE.Vector3()
      let upper = 0, down = 0, unitError = 0
      for (let i = 0; i < p.count; i++) {
        const level = (p.getY(i) - box.min.y) / height
        normal.fromBufferAttribute(geo.attributes.normal, i)
        unitError = Math.max(unitError, Math.abs(normal.length() - 1))
        if (level > .35) {
          upper++
          if (normal.y < -.15) down++
        }
        point.set(p.getX(i) * tangent.x + p.getZ(i) * tangent.z, level)
        width.expandByPoint(point)
        if (level < .2) shelf.expandByPoint(point)
        if (level > .5) shoulder.expandByPoint(point)
      }
      const span = width.max.x - width.min.x
      expect(span / height).toBeGreaterThanOrEqual(1.8)
      expect(span / height).toBeLessThanOrEqual(2.6)
      expect(shelf.max.x - shelf.min.x).toBeGreaterThan(.9 * span)
      expect(shoulder.max.x - shoulder.min.x).toBeGreaterThan(.5 * span)
      expect(unitError).toBeLessThan(1e-5)
      expect(down / upper).toBeLessThan(.01)
      geo.dispose()
    }
  })

  it('木条棱边、掠射面和远景抑制浮雕，九点比较滤波不随阴影纹素跳转', () => {
    const shader = gouache(0xffffff, 'painted').fragmentShader
    for (const term of ['length(fwidth(norm))', 'smoothstep(0.06, 0.22, edgeJump)', 'smoothstep(0.12, 0.35, facing)',
      'smoothstep(18.0, 58.0, distance(cameraPosition, world))', 'area * area + softArea * softArea',
      'strength *= smoothstep(.04, .19, abs(area) / max(spanSq, 2.5e-6))',
      'smoothstep(-.04,.22,light)', 'sampler2DShadow shadowMap', 'turn * offset * (2.2 / 2048.)',
      'textureLod(shadowMap, vec3(tap, cmp), 0.)', 'float cmp = coord.z - bias', 'sunlight(geometricNormal)']) expect(shader).toContain(term)
    expect(shader).not.toContain('max(abs(area), 1e-7)')
    const pcf = shader.slice(shader.indexOf('float shadowTap('), shader.indexOf('float mineralBands('))
    expect(pcf).not.toMatch(/\b(?:for|while|floor|hash21)\s*\(/)
    const taps = [...pcf.matchAll(/shadowTap\(coord\.xy, cmp, vec2\(([-.\d]+), ([-.\d]+)\)\)/g)]
    expect(taps).toHaveLength(9)
    const goldenAngle = Math.PI * (3 - Math.sqrt(5))
    taps.forEach(([, x, y], i) => {
      const radius = Math.sqrt(i / 8)
      expect(Math.abs(Number(x) - radius * Math.cos(i * goldenAngle))).toBeLessThan(.01)
      expect(Math.abs(Number(y) - radius * Math.sin(i * goldenAngle))).toBeLessThan(.01)
    })
    expect(pcf).toContain('visibility/9.')
  })

  it('港湾同一离岸距离的湿沙有扇贝起伏，干湿两端都保留蜜沙色', () => {
    // Sample parallel to the real contour. B/R cancels the common patch brightness.
    const middle: number[] = []
    for (let x = -12; x <= 12; x += .5) {
      let z = 60
      for (const d of [0, 1.55, 4]) {
        for (let i = 0; i < 4; i++) z += sampleEcology(x, z).coastDistance - d
        const { coastDistance, groundPigment: [r, g, b] } = sampleEcology(x, z)
        expect(coastDistance).toBeCloseTo(d, 1)
        expect(r).toBeGreaterThan(g)
        expect(g).toBeGreaterThan(b)
        if (d === 0) expect(r).toBeGreaterThan(.60)
        if (d === 1.55) middle.push(b / r)
        if (d === 4) expect(b / r).toBeCloseTo(.43, 2)
      }
    }
    expect(Math.max(...middle) - Math.min(...middle)).toBeGreaterThan(.04)
  })

  it('阴影相机三轴吸附，亚纹素移动时整幅光空间矩阵逐位稳定', () => {
    const light = new ShadowCamera(), texel = 104 / 2048
    const focus = new THREE.Vector3(31.26, 82.26, -44.81)
    light.frame(focus)
    const origin = new THREE.Vector3().applyMatrix4(light.matrixWorldInverse)
    for (const offset of origin.toArray()) expect(offset / texel).toBeCloseTo(Math.round(offset / texel), 9)
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(light.quaternion)
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(light.quaternion)
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(light.quaternion)
    const snapped = light.position.clone().addScaledVector(forward, -210)
    const matrix = light.matrixWorldInverse.clone()
    for (const axis of [right, up, forward]) for (const fraction of [-.49, -.001, .001, .49]) {
      light.frame(snapped.clone().addScaledVector(axis, fraction * texel))
      expect(light.matrixWorldInverse.elements).toEqual(matrix.elements)
    }
    light.frame(snapped.clone().addScaledVector(forward, .51 * texel))
    expect(light.matrixWorldInverse.elements[14] - matrix.elements[14]).toBeCloseTo(-texel, 10)
    light.frame(new THREE.Vector3().addScaledVector(right, .4 * texel).addScaledVector(up, -.4 * texel))
    const stable = new THREE.Vector3().project(light)
    expect(stable.x).toBeCloseTo(0, 12)
    expect(stable.y).toBeCloseTo(0, 12)
    light.frame(new THREE.Vector3().addScaledVector(right, .6 * texel).addScaledVector(up, -.6 * texel))
    const moved = new THREE.Vector3().project(light)
    expect(moved.x).toBeCloseTo(-2 / 2048, 12)
    expect(moved.y).toBeCloseTo(2 / 2048, 12)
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
    const land = gouache(0xffffff, 'land').uniforms.gouacheAtlas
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
      expect(land.value).toBe(hd)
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
        if (name === 'MossRock') {
          expect(material).toBe(plain)
          expect(material.defines.LEAF_LIGHTING).toBeUndefined()
          expect(material.uniforms.sway.value).toBe(0)
        } else {
          expect(material.defines.LEAF_LIGHTING).toBe(1)
          if (name === 'LushShrub') expect(material.uniforms).toMatchObject({
            sway: { value: .14 }, swayStart: { value: .18 }, swayHeight: { value: 1.05 },
          })
        }
      }
      const shell = model('props', 'PuffFruit_Pigment') as THREE.Mesh
      expect(shell.geometry.hasAttribute('floraRoot')).toBe(false)
      expect(plain.defaultAttributeValues).toMatchObject({ floraRoot: [0] })
    } finally {
      registerTrunks([])
    }
  })

  it('手持竹竿共用水粉图集，正划和倒划全周期双掌始终贴住实模桨柄', () => {
    const avatar = sugarGliderAvatar(new THREE.Scene())
    const boat = model('post_skiff', 'PostSkiff')
    const mixer = new THREE.AnimationMixer(boat)
    const clip = THREE.AnimationClip.findByName(boat.animations, 'Row')!
    const action = mixer.clipAction(clip).play()
    const sides = ['L', 'R'] as const
    const oars = sides.map(side => boat.getObjectByName('Oar' + side)!)
    const pivot = oars[0].position.z
    const grips = { L: new THREE.Vector3(), R: new THREE.Vector3() }
    const hand = new THREE.Vector3()
    const motion = { x: 0, y: boatDeck, z: 0, vy: 0, yaw: 0, mode: 'boat' as const, boat: { rowing: true, speed: 5 } }
    try {
      const rod = avatar.toolSocket.getObjectByName('FishingRod') as THREE.Mesh
      expect(rod.material).toBe(gouache(0xffffff, 'painted'))
      expect(rod.getObjectByName('RodTip')!.parent).toBe(rod)
      expect(rod.geometry.attributes.color.count).toBe(rod.geometry.attributes.position.count)
      for (const speed of [5, -7]) {
        avatar.reset()
        motion.boat.speed = speed
        let peak = 0
        for (let i = 0; i <= 720; i++) {
          const phase = i * Math.PI / 360
          action.time = clip.duration * i / 720
          mixer.update(0)
          boat.rotation.z = .029 * Math.cos(phase * 3)
          boat.updateMatrix()
          for (const [j, side] of sides.entries()) {
            oars[j].updateMatrix()
            const grip = grips[side].set(j ? -.71 : .71, 0, 0).applyMatrix4(oars[j].matrix)
            // Mirror the animated point about the rowlock independently of
            // the runtime's reverse quaternion tracks.
            if (speed < 0) grip.z = 2 * pivot - grip.z
            grip.applyMatrix4(boat.matrix)
          }
          avatar.update(motion, i / 120, { paddlePhase: phase, grips })
          for (const side of sides) {
            avatar.rig.bones['HandTool' + side].getWorldPosition(hand)
            peak = Math.max(peak, hand.distanceTo(grips[side]))
          }
        }
        expect(peak, `speed=${speed}`).toBeLessThan(.02)
      }
    } finally {
      mixer.stopAllAction()
      avatar.dispose()
    }
  })

  it('半分辨率镜像保持相机俯仰、材质和可见性，统计与主画面分开，失效时撤销倒影', async () => {
    vi.resetModules()
    vi.stubGlobal('innerWidth', 1920)
    vi.stubGlobal('innerHeight', 1080)
    vi.stubGlobal('devicePixelRatio', 1)
    const scene = new THREE.Scene(), focus = new THREE.Vector3(2, 0, -5)
    const camera = new THREE.PerspectiveCamera(57, 16 / 9, .12, 560)
    camera.position.set(-4, 8, 11)
    camera.lookAt(focus)
    camera.rotateZ(.24)
    const excluded = new THREE.Group(), invisible = new THREE.Group()
    excluded.userData.noReflect = invisible.userData.noReflect = true
    invisible.visible = false
    scene.add(excluded, invisible)
    const full = new THREE.BoxGeometry(), lod = new THREE.BufferGeometry()
    const objects = [new THREE.Mesh(full), new THREE.InstancedMesh(full, new THREE.MeshBasicMaterial(), 1)]
    for (const mesh of objects) mesh.userData.reflectGeometry = lod
    scene.add(...objects)
    let target: THREE.WebGLRenderTarget | null = null
    let mirrorTarget: THREE.WebGLRenderTarget | undefined
    let lost = false, fail = false
    const tally = { calls: 0, triangles: 0 }
    const passes: string[] = []
    const renderer = {
      autoClear: true, setSize() {}, clearDepth() {},
      info: { render: tally, reset() { tally.calls = tally.triangles = 0; passes.length = 0 } },
      setRenderTarget(next: THREE.WebGLRenderTarget | null) { target = next },
      getContext() { return lost ? null : { isContextLost: () => false } },
      render: vi.fn<(world: THREE.Scene, lens: THREE.Camera) => void>(),
    }
    vi.doMock('three', () => ({ ...THREE, WebGLRenderer: class { constructor() { return renderer } } }))
    try {
      const { PixelRenderer, gouache, seaReflection, seaReflectionMatrix, seaReflectionStrength } =
        await import('../src/render/pixelRenderer')
      const { daylight } = await import('../src/world/daylightMoods')
      const pixels = new PixelRenderer({} as HTMLCanvasElement)
      const clip = gouache(0xffffff, 'land').uniforms.reflectionClip
      expect(gouache(0xffffff, 'painted').uniforms.shadowMap.value).toMatchObject({
        compareFunction: THREE.LessEqualCompare, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      })
      expect(daylight.uniforms.seaReflection).toBe(seaReflection)
      expect(daylight.uniforms.seaReflectionMatrix).toBe(seaReflectionMatrix)
      expect(daylight.uniforms.seaReflectionStrength).toBe(seaReflectionStrength)
      renderer.render.mockImplementation((world, lens) => {
        expect(invisible.visible).toBe(false)
        const pass = world !== scene ? 'post' : world.overrideMaterial ? 'shadow' : lens === camera ? 'main' : 'mirror'
        passes.push(pass)
        for (const mesh of objects) expect(mesh.geometry).toBe(pass === 'mirror' ? lod : full)
        expect(excluded.visible).toBe(pass !== 'mirror')
        expect(clip.value).toBe(pass === 'mirror' ? 1 : 0)
        if (pass === 'mirror') {
          expect(seaReflection.value).toBeNull()
          expect(seaReflectionStrength.value).toBe(0)
          expect(lens.position.toArray()).toEqual([-4, -8, 11])
          const direction = camera.getWorldDirection(new THREE.Vector3())
          direction.y *= -1
          expect(lens.getWorldDirection(new THREE.Vector3()).distanceTo(direction)).toBeLessThan(1e-10)
          const planePoint = new THREE.Vector3(3, 0, -1)
          const main = planePoint.clone().project(camera)
          main.y *= -1
          expect(planePoint.applyMatrix4(seaReflectionMatrix.value).distanceTo(main)).toBeLessThan(1e-10)
          mirrorTarget = target!
          if (fail) throw new Error('mirror interrupted')
        } else if (pass === 'main') {
          expect(target!.samples).toBe(4)
          expect(target!.texture).toMatchObject({ minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
        } else if (pass === 'post') {
          const post = (world.children[0] as THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>).material
          expect(post.fragmentShader).toContain('edge *= outlineWeight')
          expect(post.fragmentShader).toContain('min(left,right)')
          expect(post.uniforms.styleMode.value).toBe(pixels.style)
          expect(post.fragmentShader).toContain('halfPixel = .5 * texel')
          expect(post.fragmentShader).toContain('gl_FragColor=vec4(color,1.)')
          expect(target).toBeNull()
        }
        const count = { shadow: 2, mirror: 3, main: 5, post: 1 }[pass]
        tally.calls += count
        tally.triangles += count * 2
      })
      const draw = () => pixels.draw(scene, camera, focus)
      draw()
      expect(passes).toEqual(['shadow', 'shadow', 'mirror', 'main', 'post'])
      expect(mirrorTarget).toMatchObject({ width: 960, height: 540 })
      expect(seaReflection.value).toBe(mirrorTarget!.texture)
      expect(seaReflection.value).toMatchObject({ minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
      expect(seaReflectionStrength.value).toBe(1)
      expect(pixels.metrics).toMatchObject({ calls: 13, triangles: 26, shadowCalls: 4, shadowTriangles: 8,
        reflectionCalls: 3, reflectionTriangles: 6, mainCalls: 5, mainTriangles: 10, postCalls: 1, postTriangles: 2 })
      pixels.resize(1)
      draw()
      expect(mirrorTarget).toMatchObject({ width: 960, height: 540 })
      const sea = new THREE.Mesh(new THREE.PlaneGeometry(10, 10))
      sea.userData.isSeaSurface = sea.userData.noReflect = true
      sea.position.set(0, 0, 100)
      scene.add(sea)
      draw()
      expect(passes).toEqual(['shadow', 'shadow', 'main', 'post'])
      expect(seaReflection.value).toBeNull()
      expect(seaReflectionStrength.value).toBe(0)
      const near = sea.clone()
      near.position.copy(focus)
      near.visible = false
      scene.add(near)
      draw()
      expect(passes).toEqual(['shadow', 'shadow', 'main', 'post'])
      near.visible = true
      draw()
      expect(passes).toEqual(['shadow', 'shadow', 'mirror', 'main', 'post'])
      expect(near.visible).toBe(true)
      expect(seaReflectionStrength.value).toBe(1)
      near.rotation.x = -Math.PI / 2
      near.scale.setScalar(360)
      const look = camera.quaternion.clone()
      camera.lookAt(10, 40, 0)
      draw()
      expect(passes).toEqual(['shadow', 'shadow', 'main', 'post'])
      expect(seaReflection.value).toBeNull()
      expect(seaReflectionStrength.value).toBe(0)
      camera.quaternion.copy(look)
      camera.position.y = -.5
      draw()
      expect(seaReflection.value).toBeNull()
      expect(seaReflectionStrength.value).toBe(0)
      expect(pixels.metrics).toMatchObject({ reflectionCalls: 0, reflectionTriangles: 0, mainCalls: 5, mainTriangles: 10 })
      camera.position.y = 8
      lost = true
      draw()
      expect(passes).toEqual(['shadow', 'shadow', 'main', 'post'])
      lost = false
      fail = true
      expect(draw).toThrow('mirror interrupted')
      for (const mesh of objects) expect(mesh.geometry).toBe(full)
      expect(near.visible).toBe(true)
      expect(target).toBeNull()
      expect(clip.value).toBe(0)
      expect(excluded.visible).toBe(true)
      expect(invisible.visible).toBe(false)
      expect(seaReflection.value).toBeNull()
      expect(seaReflectionStrength.value).toBe(0)
      vi.stubGlobal('innerWidth', 3)
      pixels.resize(0)
      draw()
      expect(passes).toEqual(['shadow', 'shadow', 'main', 'post'])
    } finally {
      vi.doUnmock('three')
      vi.unstubAllGlobals()
      vi.resetModules()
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
