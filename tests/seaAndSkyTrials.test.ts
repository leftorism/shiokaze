import { describe, expect, it } from 'vitest'
import {
  createTrialMarkers, RegattaTrial, regattaBuoys, regattaStart,
  SkyglideTrial, skyglideRings, skyglideStart,
} from '../src/game/seaAndSkyTrials'
import type { SeaAndSkyTrial, TrialResult } from '../src/game/seaAndSkyTrials'
import { BoatController, navigable } from '../src/player/boatController'
import { idle, PlayerPhysics, STEP } from '../src/player/playerPhysics'
import { flowers, ground, inWarmth, winds } from '../src/world/islandLayout'
import { distance, islandAt, mix } from '../src/world/islandTerrain'
import type { Position } from '../src/world/islandTerrain'

// Include the launch leg and both ends of each segment at <= 5 cm intervals.
function* samples(start: Position, gates: typeof regattaBuoys) {
  let from = start
  for (const gate of gates) {
    const count = Math.ceil(distance(from, gate) / .05)
    for (let i = 0; i <= count; i++) {
      const t = i / count
      yield {
        x: mix(from.x, gate.x, t), y: mix(from.y, gate.y, t), z: mix(from.z, gate.z, t),
        yaw: gate.yaw,
      }
    }
    from = gate
  }
}

// Only use ordinary digital controls. No corrections to pose, speed or altitude.
function steer(trial: SeaAndSkyTrial) {
  return Math.abs(trial.steering) > .012 ? Math.sign(trial.steering) : 0
}

function sail(trial: RegattaTrial, delay = 0) {
  const player = trial.player
  const bells: number[] = []
  const pulses: number[] = []
  let result: TrialResult | undefined
  const startTime = trial.elapsed
  let frames = 0
  while (trial.active && frames < 60 / STEP) {
    const input = { ...idle(), forward: frames < delay ? 0 : 1, right: steer(trial) }
    result = trial.step(STEP, input, count => {
      bells.push(count)
      pulses.push(player.boat.speed)
    })
    frames++
    if (!navigable(player.x, player.z, player.yaw)) throw Error(`Grounded on frame ${frames}`)
  }
  expect(trial.finished).toBe(true)
  expect(bells).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  expect(Math.min(...pulses)).toBeGreaterThan(17)
  expect(trial.elapsed - startTime).toBeGreaterThan((frames - 1) * STEP)
  expect(trial.elapsed - startTime).toBeLessThanOrEqual(frames * STEP + 1e-9)
  expect(result?.elapsed).toBe(trial.elapsed)
  return result!
}

describe('青岚海峡·乘风帆船计时赛', () => {
  it('keeps every leg, both posts and a full boat-width margin in deep water', () => {
    expect(regattaBuoys).toHaveLength(8)
    let depth = Infinity
    for (const { x, z, yaw } of samples(regattaStart, regattaBuoys)) {
      depth = Math.min(depth, -ground(x, z))
      if (!navigable(x, z) || !navigable(x, z, yaw)) throw Error(`Blocked at ${x}, ${z}`)
      for (const side of [-1, 1]) {
        const dx = side * Math.cos(yaw), dz = side * Math.sin(yaw)
        if (!navigable(x + 3 * dx, z + 3 * dz, yaw)) throw Error(`Narrow at ${x}, ${z}`)
      }
    }
    for (const { x, z, yaw, radius } of regattaBuoys) {
      for (const side of [-radius, radius]) {
        expect(navigable(x + side * Math.cos(yaw), z + side * Math.sin(yaw))).toBe(true)
      }
    }
    expect(depth).toBeGreaterThan(2.8)
  })

  it('sails through all gates at 120 Hz, coasts within reach of the pier and accepts fresh helm input', () => {
    expect(STEP).toBe(1 / 120)
    const player = new PlayerPhysics()
    const trial = new RegattaTrial(player)
    expect(player.boat).toBeInstanceOf(BoatController)
    expect(player.riding).toBe(true)
    expect(player).toMatchObject(regattaStart)
    expect(trial.direction).toBe('直行')
    const win = sail(trial)
    expect(win).toMatchObject({ firstWin: true, record: true, best: trial.elapsed, medal: trial.medal })
    expect(win.pinecones).toBeGreaterThan(0)
    const finish = { x: player.x, z: player.z }
    let previous = player.boat.speed
    for (let frame = 0; frame < 3 / STEP; frame++) {
      const result = trial.step(STEP, idle())
      expect(result).toBeUndefined()
      expect(player.boat.speed).toBeLessThan(previous)
      previous = player.boat.speed
    }
    expect(distance(player, finish)).toBeGreaterThan(5)
    expect(player.pierLanding).toBeDefined()
    expect(player.boat.speed).toBeLessThan(.02)
    expect(trial.elapsed).toBe(win.elapsed)
    const yaw = player.yaw
    for (let i = 0; i < 30; i++) trial.step(STEP, { ...idle(), right: 1, forward: 1 })
    expect(player.yaw).toBeGreaterThan(yaw)
    expect(player.boat.speed).toBeGreaterThan(5)
  })

  it('keeps a best across R restarts and only rewards an improvement once', () => {
    const trial = new RegattaTrial(new PlayerPhysics())
    const first = sail(trial, 120)
    trial.step(STEP, { ...idle(), restart: true })
    expect(trial.passed).toBe(0)
    expect(trial.elapsed).toBe(STEP)
    expect(trial.best).toBe(first.elapsed)
    expect(trial.record).toBe(false)
    const faster = sail(trial)
    expect(faster).toMatchObject({ firstWin: false, record: true, best: faster.elapsed })
    expect(faster.pinecones).toBeGreaterThan(0)
    expect(faster.best).toBeLessThan(first.best)
    const replay = sail(new RegattaTrial(new PlayerPhysics(), faster.best), 240)
    expect(replay).toMatchObject({ record: false, firstWin: false, best: faster.best, pinecones: 0 })
  })
})

describe('云巅跨海·樱岚大滑翔航线', () => {
  it('clears the terrain along the entire route and ends over spring', () => {
    expect(skyglideRings).toHaveLength(8)
    expect(islandAt(skyglideStart.x, skyglideStart.z)).toBe('main')
    let minimum = Infinity
    for (const { x, y, z } of samples(skyglideStart, skyglideRings)) {
      minimum = Math.min(minimum, y - ground(x, z))
    }
    expect(minimum).toBeGreaterThanOrEqual(4.5)
    const end = skyglideRings[7]
    expect(islandAt(end.x, end.z)).toBe('spring')
  })

  it.each(['steering only', 'dive and flare', 'full dive'])('flies eight rings and lands after %s', style => {
    const player = new PlayerPhysics()
    player.dew = .5
    player.awake.add(winds[1].id)
    player.awake.add(flowers[5].id)
    if (style !== 'steering only') player.silver = 3
    const trial = new SkyglideTrial(player)
    const bells: number[] = []
    const results: TrialResult[] = []
    let warm = false, offshore = false, minimum = Infinity
    for (let frame = 0; frame < 40 / STEP && trial.active; frame++) {
      const range = distance(player, trial.target!)
      const forward = style === 'steering only' ? 0 : style === 'full dive' ? 1 :
        range > 13 ? 1 : range < 4 ? -1 : 0
      const result = trial.step(STEP, { ...idle(), forward, right: steer(trial) }, n => bells.push(n))
      if (result) results.push(result)
      if (!islandAt(player.x, player.z)) offshore = true
      if (trial.passed < 2 && inWarmth(player) && !player.dew) warm = true
      minimum = Math.min(minimum, player.y - ground(player.x, player.z))
    }
    expect(trial.finished).toBe(true)
    expect(trial.failed).toBe(false)
    expect(bells).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(warm && offshore).toBe(true)
    expect(minimum).toBeGreaterThan(4.5)
    expect(player.mode).toBe('glide')
    expect(islandAt(player.x, player.z)).toBe('spring')
    const finish = { x: player.x, y: player.y, z: player.z }
    for (let i = 0; i < 3 / STEP; i++) {
      const result = trial.step(STEP, idle())
      if (result) results.push(result)
      if (i === 0) expect(distance(player, finish)).toBeGreaterThan(0)
      expect(islandAt(player.x, player.z)).toBe('spring')
    }
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ elapsed: trial.elapsed, best: trial.elapsed, record: true })
    expect(distance(player, finish)).toBeGreaterThan(5)
    expect(player.mode).toBe('walk')
    expect(player.y).toBeCloseTo(ground(player.x, player.z))
    trial.step(STEP, { ...idle(), restart: true })
    expect(trial.active).toBe(true)
    expect(trial.passed).toBe(0)
    expect(distance(player, skyglideStart)).toBeLessThan(.2)
    expect(trial.best).toBe(results[0].best)
  })

  it('hands a missed ring back to free flight without freezing or awarding a finish', () => {
    const player = new PlayerPhysics()
    const trial = new SkyglideTrial(player)
    for (let i = 0; i < 5 / STEP && trial.active; i++) {
      trial.step(STEP, { ...idle(), right: i < 40 ? 1 : 0 })
    }
    expect(trial.failed).toBe(true)
    expect(trial.finished).toBe(false)
    expect(trial.best).toBe(0)
    expect(player.mode).toBe('glide')
    const miss = { x: player.x, z: player.z, yaw: player.yaw }
    const elapsed = trial.elapsed
    for (let i = 0; i < 60; i++) trial.step(STEP, { ...idle(), right: -1 })
    expect(distance(player, miss)).toBeGreaterThan(3)
    expect(player.yaw).toBeLessThan(miss.yaw)
    expect(trial.elapsed).toBe(elapsed)
  })
})

it.each(['escape', 'interact'])('%s exits in place without also disembarking or folding the wing', key => {
  for (const trial of [new RegattaTrial(new PlayerPhysics()), new SkyglideTrial(new PlayerPhysics())]) {
    const player = trial.player
    const mode = player.mode
    trial.step(STEP, { ...idle(), forward: 1 })
    const here = { x: player.x, z: player.z }
    trial.step(STEP, { ...idle(), [key]: true })
    expect(trial.exited).toBe(true)
    expect(player.mode).toBe(mode)
    expect(distance(here, player)).toBeGreaterThan(0)
    expect(distance(here, player)).toBeLessThan(.3)
    expect(trial.best).toBe(0)
  }
})

it('places the live marker and preview, animates both courses and hides them on exit', () => {
  for (const trial of [new RegattaTrial(new PlayerPhysics()), new SkyglideTrial(new PlayerPhysics())]) {
    const markers = createTrialMarkers(trial)
    const [live, next] = markers.group.children
    expect(distance(live.position, trial.gates[0])).toBeCloseTo(0)
    expect(distance(next.position, trial.gates[1])).toBeCloseTo(0)
    const before = trial.kind === 'regatta' ? live.position.y : live.rotation.z
    markers.update(.5)
    expect(trial.kind === 'regatta' ? live.position.y : live.rotation.z).not.toBe(before)
    trial.exit()
    markers.update(1)
    expect(live.visible || next.visible).toBe(false)
    markers.dispose()
  }
})
