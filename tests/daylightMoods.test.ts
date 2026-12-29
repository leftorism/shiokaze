import { describe, expect, it } from 'vitest'
import { Color, Matrix4, Vector3 } from 'three'
import {
  CYCLE_SECONDS, DaylightController, daylightSeaGLSL, daylightSkyGLSL,
  MOOD_NAMES, MOODS, TRANSITION_SECONDS,
} from '../src/world/daylightMoods'
import type { DaylightState } from '../src/world/daylightMoods'

// State is a live uniform source. Keep values, never references, between frames.
function snapshot(state: DaylightState) {
  return Object.values(state).flatMap(value => typeof value === 'number' ? [value] : value.toArray())
}

function luminance(c: Color) {
  return .2126 * c.r + .7152 * c.g + .0722 * c.b
}

function advance(controller: DaylightController, seconds: number) {
  for (let i = 0; i < seconds * 64; i++) controller.step(1 / 64)
}

describe('DaylightController', () => {
  it('starts in the original linear-RGB summer daylight and stays fixed', () => {
    expect(MOODS).toEqual(['day', 'sunset', 'night', 'dawn'])
    expect(MOODS.map(mood => MOOD_NAMES[mood])).toEqual(['盛夏晴昼', '琥珀晚霞', '夏祭星宵', '朝雾清晓'])
    const clock = new DaylightController()
    const day = clock.state
    expect(clock.mood).toBe('day')
    expect(clock.auto).toBe(false)
    expect(day.sunDirection.distanceTo(new Vector3(.55, .83, .36).normalize())).toBeLessThan(1e-12)
    expect(day.warmTint.toArray()).toEqual([1.11, 1.035, .895])
    expect(day.coolShadowTint.toArray()).toEqual([.36, .60, .79])
    expect(day.hazeColor.toArray()).toEqual([.44, .79, .96])
    expect(day.dawnMist).toBe(0)
    expect(day.beamColor.toArray()).toEqual([1, .83, .29])
    expect([day.lanternGlow, day.fireflyGlow, day.starAlpha, day.moonGlow]).toEqual([0, 0, 0, 0])
    const initial = snapshot(day)
    advance(clock, 20)
    expect(snapshot(clock.state)).toEqual(initial)
  })

  it('binds a low eastern sunrise, rose highlights and a live valley fog weight', () => {
    const clock = new DaylightController('night')
    const mist = clock.uniforms.dawnMist
    clock.setMood('dawn')
    advance(clock, TRANSITION_SECONDS / 2)
    expect(mist.value).toBe(.5)
    advance(clock, TRANSITION_SECONDS / 2)
    const { sunDirection, coolShadowTint, warmTint, skyTop, skyMid, skyHorizon } = clock.state
    expect(Math.atan2(sunDirection.x, sunDirection.z)).toBeCloseTo(1.18, 10)
    expect(sunDirection.y).toBeCloseTo(.31, 10)
    expect(coolShadowTint.toArray()).toEqual([.42, .64, .84])
    expect(warmTint.toArray()).toEqual([1.16, .98, .86])
    expect(skyTop.toArray()).toEqual([.12, .34, .74])
    expect(skyMid.toArray()).toEqual([.42, .68, .92])
    expect(skyHorizon.toArray()).toEqual([.98, .84, .76])
    expect(mist.value).toBe(1)
    expect(clock.state.starAlpha).toBe(0)
    expect(daylightSkyGLSL).toContain('milkyWay')
    expect(daylightSkyGLSL).toContain('summerStar(')
  })

  it('restores a paused three-channel save at its original pace, then starts four-channel legs', () => {
    const clock = new DaylightController('dawn'), copy = new DaylightController()
    const old = { from: [0, 1, 0], target: 'night', mode: 'paused', elapsed: 180, duration: CYCLE_SECONDS / 3 }
    expect(clock.restore(old)).toBe(true)
    expect(old.from).toHaveLength(3)
    expect(clock.snapshot().from).toEqual([0, 1, 0, 0])
    expect(clock.state.dawnMist).toBe(0)
    const paused = snapshot(clock.state)
    advance(clock, 2)
    expect(snapshot(clock.state)).toEqual(paused)
    expect(copy.restore(clock.snapshot())).toBe(true)
    expect(snapshot(copy.state)).toEqual(paused)
    copy.setAuto(true)
    advance(copy, 180)
    expect(snapshot(copy.state)).toEqual(snapshot(new DaylightController('night').state))
    copy.step(.0625)
    expect(copy.snapshot()).toMatchObject({ duration: CYCLE_SECONDS / 4, target: 'dawn' })
  })

  it('round-trips interrupted dawn mixes and rejects invalid saves without mutating the live state', () => {
    const clock = new DaylightController('dawn'), copy = new DaylightController()
    clock.setMood('day')
    advance(clock, 2)
    clock.setMood('sunset')
    advance(clock, 1)
    const save = clock.snapshot()
    expect(save.from[3]).toBeGreaterThan(0)
    expect(copy.restore(save)).toBe(true)
    expect(snapshot(copy.state)).toEqual(snapshot(clock.state))
    for (const from of [[1, 0], [1, 0, 0, 0, 0], [0, 0, 0, .5], [1, 0, 0, NaN], [1, 0, 0, -1]]) {
      expect(copy.restore({ ...save, from })).toBe(false)
      expect(copy.snapshot()).toEqual(save)
    }
    advance(clock, 2)
    advance(copy, 2)
    expect(snapshot(copy.state)).toEqual(snapshot(clock.state))
  })

  for (const from of MOODS) for (const to of MOODS) {
    if (from === to) continue
    it(`eases every channel from ${from} to ${to} without a cut`, () => {
      const clock = new DaylightController(from)
      let previous = snapshot(clock.state)
      clock.setMood(to)
      expect(snapshot(clock.step(0))).toEqual(previous)
      let largest = 0
      const frames = 64 * TRANSITION_SECONDS
      for (let i = 1; i <= frames; i++) {
        const frame = clock.step(1 / 64)
        const current = snapshot(frame)
        const delta = Math.max(...current.map((value, k) => Math.abs(previous[k] - value)))
        largest = Math.max(largest, delta)
        if (i === 1 || i === frames) expect(delta).toBeLessThan(.0001)
        if (i === frames / 2) {
          const start = new DaylightController(from).state
          const end = new DaylightController(to).state
          expect(frame.skyTop.r).toBeCloseTo((start.skyTop.r + end.skyTop.r) / 2, 12)
        }
        previous = current
      }
      expect(largest).toBeLessThan(6 / frames)
      const target = snapshot(new DaylightController(to).state)
      expect(previous).toEqual(target)
      advance(clock, TRANSITION_SECONDS)
      expect(snapshot(clock.state)).toEqual(target)
    })
  }

  it('retargets from the visible mix on repeated bench presses and menu changes', () => {
    const clock = new DaylightController()
    expect(clock.nextMood()).toBe('sunset')
    advance(clock, 2)
    const amber = snapshot(clock.state)
    expect(clock.nextMood()).toBe('night')
    expect(snapshot(clock.state)).toEqual(amber)
    advance(clock, 1)
    const interrupted = snapshot(clock.state)
    expect(clock.nextMood()).toBe('dawn')
    expect(snapshot(clock.state)).toEqual(interrupted)
    expect(clock.nextMood()).toBe('day')
    expect(snapshot(clock.state)).toEqual(interrupted)
    advance(clock, 1)
    clock.setMood('day')
    advance(clock, TRANSITION_SECONDS - 1)
    expect(snapshot(clock.state)).toEqual(snapshot(new DaylightController().state))
  })

  it('keeps the shadow camera safe through the whole cycle, including the return through dawn', () => {
    const clock = new DaylightController()
    clock.setAuto(true)
    let minY = 1, maxY = 0, normError = 0, maxTurn = 0
    const previous = clock.state.sunDirection.clone()
    for (const target of ['sunset', 'night', 'dawn', 'day'] as const) {
      for (let i = 0; i < CYCLE_SECONDS / MOODS.length * 16; i++) {
        const { sunDirection: sun } = clock.step(1 / 16)
        normError = Math.max(normError, Math.abs(sun.length() - 1))
        minY = Math.min(minY, sun.y)
        maxY = Math.max(maxY, sun.y)
        maxTurn = Math.max(maxTurn, previous.angleTo(sun))
        previous.copy(sun)
      }
      expect(clock.mood).toBe(target)
      expect(snapshot(clock.state)).toEqual(snapshot(new DaylightController(target).state))
    }
    expect(normError).toBeLessThan(1e-12)
    expect(minY).toBeGreaterThan(.25)
    expect(maxY).toBeLessThan(.85)
    expect(maxTurn).toBeLessThan(.001)
  })

  it('pauses the exact automatic blend, resumes it and lets manual selection take over', () => {
    const clock = new DaylightController()
    clock.setAuto(true)
    advance(clock, CYCLE_SECONDS / (2 * MOODS.length))
    const halfway = snapshot(clock.state)
    clock.setAuto(false)
    advance(clock, 1)
    expect(snapshot(clock.state)).toEqual(halfway)
    clock.setAuto(true)
    expect(snapshot(clock.state)).toEqual(halfway)
    expect(snapshot(clock.step(1 / 64))).not.toEqual(halfway)
    const prior = snapshot(clock.state)
    clock.setMood('night')
    expect(clock.auto).toBe(false)
    expect(snapshot(clock.state)).toEqual(prior)
    advance(clock, TRANSITION_SECONDS + 1)
    expect(snapshot(clock.state)).toEqual(snapshot(new DaylightController('night').state))
  })

  it('ignores invalid deltas and limits the first frame after tab suspension', () => {
    const clock = new DaylightController()
    clock.setMood('night')
    advance(clock, 2)
    const before = snapshot(clock.state)
    for (const dt of [-1, 0, NaN, Infinity, -Infinity]) expect(snapshot(clock.step(dt))).toEqual(before)
    const after = snapshot(clock.step(3600))
    expect(Math.max(...after.map((v, i) => Math.abs(v - before[i])))).toBeLessThan(.12)
    expect(after).not.toEqual(before)
  })

  it('lights the village in order, then the sea fireflies and mountain butterflies', () => {
    const clock = new DaylightController()
    const groups = ['shojiGlow', 'stoneLanternGlow', 'ryokanGlow', 'glassGlow',
      'lighthouseGlow', 'fireflyGlow', 'cloudButterflyGlow'] as const
    const channels = [...groups, 'lanternGlow', 'starAlpha', 'moonGlow'] as const
    const firstLight = new Map<string, number>()
    let tick = 0
    for (const target of ['sunset', 'night'] as const) {
      clock.setMood(target)
      for (let i = 0; i < TRANSITION_SECONDS * 32; i++) {
        const before = channels.map(key => clock.state[key])
        const state = clock.step(1 / 32)
        tick++
        channels.forEach((key, k) => {
          expect(state[key]).toBeGreaterThanOrEqual(before[k])
          expect(state[key]).toBeLessThanOrEqual(1)
          if (state[key] > 0 && !firstLight.has(key)) firstLight.set(key, tick)
        })
      }
      if (target === 'sunset') {
        for (const key of ['lanternGlow', 'starAlpha', 'fireflyGlow'] as const) {
          expect(clock.state[key]).toBeGreaterThan(0)
          expect(clock.state[key]).toBeLessThan(1)
        }
      }
    }
    for (let i = 1; i < groups.length; i++) {
      expect(firstLight.get(groups[i])).toBeGreaterThan(firstLight.get(groups[i - 1])!)
    }
    for (const key of channels) expect(clock.state[key]).toBe(1)
  })

  it('puts golden reflections in the west and keeps the moonlit ground readable', () => {
    const [day, sunset, night] = MOODS.map(mood => new DaylightController(mood).state)
    expect(sunset.sunDirection.x).toBeLessThan(-.8)
    expect(sunset.sunDirection.y).toBeLessThan(day.sunDirection.y)
    expect(sunset.warmTint.toArray()).toEqual([1.26, .84, .48])
    expect(sunset.coolShadowTint.toArray()).toEqual([.36, .42, .78])
    expect(sunset.shadowLift.toArray()).toEqual([.045, .052, .155])
    expect(sunset.skyTop.b).toBeGreaterThan(sunset.skyTop.r)
    expect(sunset.skyMid.r).toBeGreaterThan(sunset.skyMid.b)
    expect(sunset.skyHorizon.g).toBeGreaterThan(sunset.skyMid.g)
    expect(sunset.glitterTint.r).toBeGreaterThan(sunset.glitterTint.b)
    expect(sunset.glitterStrength).toBeGreaterThan(night.glitterStrength)
    expect(night.glitterTint.b).toBeGreaterThan(night.glitterTint.r)
    expect(night.beamColor.b).toBeGreaterThan(night.beamColor.r)
    expect(night.coolShadowTint.b).toBeGreaterThan(night.coolShadowTint.g)
    expect(luminance(night.coolShadowTint)).toBeGreaterThan(.36)
    // Worst brush darkening and downward-facing normal in gouache's cool band.
    const floor = luminance(night.shadowLift) * (.72 - .23)
    expect(floor * .935).toBeGreaterThan(.03)
    expect((.18 * luminance(night.coolShadowTint) + floor) * .935).toBeGreaterThan(.09)
  })

  it('keeps the summer blue cloud shadow and four distinct luminance steps in every mood', () => {
    for (const mood of MOODS) {
      const { cloudShadow, cloudDiffuse, cloudBody, cloudHighlight } = new DaylightController(mood).state
      if (mood === 'day') expect(cloudShadow.toArray()).toEqual([.49, .71, .91])
      const steps = [cloudShadow, cloudDiffuse, cloudBody, cloudHighlight].map(luminance)
      for (let i = 1; i < steps.length; i++) expect(steps[i], mood).toBeGreaterThan(steps[i - 1])
    }
  })

  it('advects two crossed cirrus washes on a bounded sky dome', () => {
    expect(daylightSkyGLSL).not.toContain('ray.xz/max(.03,high)')
    expect(daylightSkyGLSL).toContain('seconds * 0.008')
    expect(daylightSkyGLSL.match(/mat2\(/g)).toHaveLength(2)
    expect(daylightSkyGLSL).toContain('wash(downwind')
    expect(daylightSkyGLSL).toContain('wash(crosswind')
  })

  it('keeps the legacy sea entry point, projects waves into the mirror and applies Fresnel before foam', () => {
    expect(daylightSeaGLSL).toContain('vec3 daylightSeaSurface(vec3 water, vec3 offset, float foam, float wave, float ripple, float flash)')
    expect(daylightSeaGLSL).toContain('seaReflectionMatrix * vec4(cameraPosition + offset, 1.)')
    expect(daylightSeaGLSL).toContain('textureLod(seaReflection, uv, 0.0)')
    expect(daylightSeaGLSL).toContain('return daylightSeaSurfaceReflect(')
    expect(daylightSeaGLSL).toContain('vec3 waterNormal, vec3 reflectedColor, float hasReflection')
    expect(daylightSeaGLSL).toContain('mix(sky, reflectedColor')
    expect(daylightSeaGLSL).toContain('clamp(0.08 + 0.78 * pow(1.0 - clamp(dot(waterNormal, viewDir), 0.0, 1.0), 3.6), 0.0, 0.84)')
    const blend = daylightSeaGLSL.indexOf('water = mix(water, reflection, fresnel)')
    expect(blend).toBeGreaterThan(0)
    expect(blend).toBeLessThan(daylightSeaGLSL.indexOf('mix(water,foamTint'))
  })

  it('keeps uniform bindings live, typed for both shader chunks and isolated per world', () => {
    const clock = new DaylightController(), other = new DaylightController()
    const bindings = { ...clock.uniforms }
    const initial = snapshot(other.state)
    const sun = bindings.sunDirection.value, beam = bindings.beamColor.value
    clock.setMood('night')
    advance(clock, TRANSITION_SECONDS)
    expect(bindings.sunDirection.value).toBe(sun)
    expect(bindings.beamColor.value).toBe(beam)
    expect(bindings.starAlpha.value).toBe(1)
    expect(bindings.seaReflectionStrength.value).toBe(0)
    expect(bindings.seaReflectionMatrix.value).not.toBe(other.uniforms.seaReflectionMatrix.value)
    expect(bindings.seaReflection).not.toBe(other.uniforms.seaReflection)
    expect(snapshot(other.state)).toEqual(initial)
    for (const chunk of [daylightSkyGLSL, daylightSeaGLSL]) {
      for (const [, type, names] of chunk.matchAll(/uniform (vec3|float|mat4|sampler2D) ([^;]+);/g)) {
        for (const name of names.split(', ')) {
          const value = bindings[name as keyof typeof bindings].value
          if (type === 'float') expect(typeof value).toBe('number')
          else if (type === 'mat4') expect(value).toBeInstanceOf(Matrix4)
          else if (type === 'sampler2D') expect(value).toBeNull()
          else expect(value instanceof Vector3 || value instanceof Color).toBe(true)
        }
      }
    }
  })
})
