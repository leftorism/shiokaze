import { afterAll, beforeAll, beforeEach, expect, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import type { PixelRenderer } from '../src/render/pixelRenderer'
import { Expedition } from '../src/game/expedition'
import type { Position } from '../src/world/archipelagoV2'
import { Soundscape } from '../src/audio/soundscape'
import { CameraRig } from '../src/player/cameraRig'
import { createAudioBackend } from './audioHarness'
import html from '../index.html?raw'

export let journey: Expedition
export let rig: CameraRig
export let sound: Soundscape
export let avatar: ReturnType<typeof import('../src/player/sugarGliderAvatar').sugarGliderAvatar>
export let fishing: ReturnType<typeof import('../src/game/anglingAndGyotaku').createAnglingSystem>
export let world: ReturnType<typeof import('../src/world/worldBuilder').buildWorld>
export const backend = createAudioBackend()
export const draw = vi.fn<PixelRenderer['draw']>()
export const state = () => JSON.parse(window.render_game_to_text())
export const control = (id: string) => document.getElementById(id)!
export function advance(ms = 25) {
  if (backend.audio?.state === 'running') backend.audio.advance(backend.audio.currentTime + ms / 1000)
  window.advanceTime(ms)
}
export function send(code: string, type = 'keydown') {
  const target = document.activeElement ?? document.body
  return target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }))
}
export function tap(code: string, ms = 25) {
  send(code)
  advance(ms)
  send(code, 'keyup')
}
export function release(...keys: string[]) {
  for (const key of keys) send(key, 'keyup')
}
// Set up a distant checkpoint. All movement from it uses the game's fixed-step loop.
export function standAt({ x, y, z }: Position, yaw = 0) {
  const p = journey.player
  p.boat.underway = false
  Object.assign(p, { x, y, z, yaw, mode: 'walk', grounded: 0, vx: 0, vy: 0, vz: 0, draft: '', song: 0 })
  p.snapPrevPose()
  rig.yaw = yaw
  advance(150)
}
export function visibility(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}

export function useSession() {
  beforeAll(async () => {
    // Load the actual DOM, GLBs, scene, actor rigs, activities and audio graph.
    // jsdom has no native modal stack, canvas rendering or Web Audio device.
    const { window: page } = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true })
    vi.stubGlobal('getComputedStyle', page.getComputedStyle.bind(page))
    for (const key of ['window', 'document', 'localStorage', 'innerWidth', 'innerHeight', 'Event', 'KeyboardEvent',
      'HTMLCanvasElement', 'HTMLDialogElement', 'AbortController'] as const) vi.stubGlobal(key, page[key])
    Object.assign(page, { AudioContext: backend.Audio })
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true },
      close(this: HTMLDialogElement) {
        this.open = false
        this.blur()
        ;(this.querySelector(':focus') as HTMLElement | null)?.blur()
        this.dispatchEvent(new Event('close'))
      },
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    } as unknown as CanvasRenderingContext2D)
    vi.stubGlobal('requestAnimationFrame', () => 0)
    const pixel = await import('../src/render/pixelRenderer')
    vi.doMock('../src/render/pixelRenderer', () => ({ ...pixel, PixelRenderer: class {
      style = 0
      resize(index = this.style) { this.style = index }
      draw = draw
    } }))
    const models = await import('../src/render/models')
    vi.spyOn(models, 'loadModels').mockResolvedValue() // Preloaded by models.setup.mjs.
    const build = vi.spyOn(await import('../src/world/worldBuilder'), 'buildWorld')
    const glider = vi.spyOn(await import('../src/player/sugarGliderAvatar'), 'sugarGliderAvatar')
    const angling = vi.spyOn(await import('../src/game/anglingAndGyotaku'), 'createAnglingSystem')
    const score = vi.spyOn(Expedition.prototype, 'updateScore')
    const follow = vi.spyOn(CameraRig.prototype, 'updateRenderFrame')
    const mix = vi.spyOn(Soundscape.prototype, 'update')
    await import('../src/main')
    world = build.mock.results[0].value
    avatar = glider.mock.results[0].value
    fishing = angling.mock.results[0].value
    journey = score.mock.instances[0] as Expedition
    sound = mix.mock.instances[0] as Soundscape
    rig = follow.mock.instances[0] as CameraRig
    expect(build).toHaveBeenCalledWith({ onOarDip: sound.onOarDip })
    expect(state()).toMatchObject({ opening: 6, seconds: 0, tutorialStep: 0, camera: { view: 'follow' } })
    expect(control('loading').hidden).toBe(true)
    advance(16)
    expect(state().camera.view).toBe('follow')
  }, 30000)
  beforeEach(() => {
    window.dispatchEvent(new Event('blur'))
    if (document.hidden) visibility(false)
    if (state().opening < 6) tap('Space')
    if (state().dialogue || state().journalOpen || state().rest || rig.view || state().performance ||
        state().minigame || fishing.controller.active) tap('Escape')
    if (!control('menu').hasAttribute('open')) tap('Escape')
    control('newJourney').click()
    control('resetSave').click()
    advance(0)
    expect(state()).toMatchObject({ onboarding: 'meet_songbo', tutorialStep: 0, opening: 6 })
  })
  afterAll(() => {
    sound?.end(true)
    window.close()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
}
