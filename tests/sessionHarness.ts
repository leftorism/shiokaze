import { afterAll, beforeAll, expect, vi } from 'vitest'
import * as THREE from 'three'
import { Expedition } from '../src/game/expedition'

// Run the real main.ts bindings and fixed-step loop without a GPU or browser.
// Only the rendering backends, frame scheduling and DOM surface are stand-ins.
let focused: Control | undefined
class Control extends EventTarget {
  style = {}
  dataset: Record<string, string> = {}
  getContext() { return null }
  open = false
  hidden = false
  innerHTML = ''
  children: Control[] = []
  attributes = new Map<string, string>()
  classList = { add() {}, remove() {}, toggle() {}, contains: () => false }
  onclick?: () => void
  click() { this.onclick?.() }
  inert = false
  focus() { focused = this }
  blur() { if (focused === this) focused = undefined }
  contains(target: Control): boolean { return this === target || this.children.some(child => child.contains(target)) }
  getBoundingClientRect() { return { left: 0, top: 0, width: 1280, height: 720 } }
  remove() {}
  setAttribute(k: string, v: string) { this.attributes.set(k, v) }
  getAttribute(k: string) { return this.attributes.get(k) }
  showModal() { this.open = true }
  close() { this.open = false; this.dispatchEvent(new Event('close')) }
  append(...children: Control[]) { this.children.push(...children) }
  replaceChildren() { this.children = [] }
  querySelectorAll(selector: string) { return selector === 'nav button' ? tabs.slice(0, this.innerHTML.includes('纪念贺卡') ? 9 : 8) : this.children }
  querySelector(selector: string) {
    if (selector === '#wear') return null
    return selector === 'button' ? this.children[0] : control(selector)
  }
}
const tabs = Array.from({length:9}, () => new Control())
const nodes = new Map<string, Control>()
function control(id: string) {
  if (!nodes.has(id)) nodes.set(id, new Control())
  return nodes.get(id)!
}
const browser = new EventTarget()
const drawWorld = vi.fn()
let journey: Expedition
const state = () => JSON.parse(window.render_game_to_text())
const advance = (ms = 25) => window.advanceTime(ms)
function send(code: string, type = 'keydown') {
  return browser.dispatchEvent(Object.assign(new Event(type, {cancelable:true}), {code}))
}
function tap(code: string, ms = 25) {
  send(code)
  advance(ms)
  send(code, 'keyup')
}

export function useSession() {
  beforeAll(async () => {
    vi.stubGlobal('window', Object.assign(browser, { setTimeout: () => 0 }))
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 720)
    vi.stubGlobal('requestAnimationFrame', () => 0)
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v),
      removeItem: (k: string) => values.delete(k),
    })
    vi.stubGlobal('HTMLButtonElement', Control)
    vi.stubGlobal('document', Object.assign(new EventTarget(), {
      body: control('body'), getElementById: control, createElement: () => new Control(),
    }))
    Object.defineProperty(document, 'activeElement', { get: () => focused })
    const score = vi.spyOn(Expedition.prototype, 'updateScore')
    const models = await import('../src/render/models')
    vi.spyOn(models, 'loadModels').mockResolvedValue() // GLBs loaded by models.setup.mjs
    const pixel = await import('../src/render/pixelRenderer')
    vi.doMock('../src/render/pixelRenderer', () => ({ ...pixel, PixelRenderer: class {
      renderer = { domElement: control('game') }
      style = 0
      resize(index = this.style) { this.style = index }
      draw() {}
    }}))
    vi.doMock('../src/world/worldBuilder', () => ({ buildWorld: () => ({ scene:new THREE.Scene(), update:drawWorld }) }))
    vi.doMock('../src/entities/trinkets', () => ({ souvenirs: () => vi.fn() }))
    vi.doMock('../src/entities/summer', () => ({ summerGames: () => vi.fn() }))
    vi.doMock('../src/entities/festival', () => ({ festival: () => vi.fn() }))
    await import('../src/main')
    journey = score.mock.instances[0] as Expedition
    expect(state().opening).toBe(0)
    advance(6000)
    expect(state().camera.view).toBe('follow')
  })
  afterAll(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
}
export { advance, browser, control, drawWorld, focused, journey, send, state, tabs, tap }
