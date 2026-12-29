import { afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { CLOUD_THERMAL_ORBITS, cloudThermalPosition, KEEPSAKE_OUTFITS, LOTUS_BOUNCE_SITES, SOUND_POSTCARDS } from '../src/game/v25Contracts'
import { idle, lotusSiteAt, near, PlayerPhysics, STEP, type Controls } from '../src/player/playerPhysics'
import { PHOTO_COMMISSIONS, sampleCloudThermal, sampleSeaCurrent, SUMMIT_VOICE_PHASES, WILDLIFE_SPECIES } from '../src/game/v26Contracts'
import { model } from '../src/render/models'
import { islanders, residentMood, residentSites } from '../src/entities/npcs'
import { boatDeck, BoatController } from '../src/player/boatController'
import { sugarGliderAvatar } from '../src/player/sugarGliderAvatar'
import { buildings, cliffLedges, distance, homewardRings, islandStops, mapleCreek, navigable, seaArch,
  springSource, trialSigns, waterfallTiers, windSites, type Point } from '../src/world/archipelagoV2'
import { daylight } from '../src/world/daylightMoods'
import { Expedition, talkableNames } from '../src/game/expedition'
import { replies, talk } from '../src/game/dialogue'
import { Regatta, regattaBuoys, regattaStart, Skyglide, skyglideRings } from '../src/game/activities'
import { festival, homewardGuidance } from '../src/entities/festival'
import { summerGames } from '../src/entities/summer'
import { Soundscape } from '../src/audio/soundscape'
import { GhibliComposer, midiToHz, ringCorridorChime } from '../src/audio/ghibliComposer'
import { createAudioBackend } from './audioHarness'

afterEach(() => {
  vi.unstubAllGlobals()
  daylight.reset('day')
})

function stubCanvas() {
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
  }) }) })
}

const cruise = { ...idle(), forward: 1, jump: true }
function advance(p: PlayerPhysics, seconds: number, input: Partial<Controls> = {}) {
  for (let i = 0; i < Math.round(seconds / STEP); i++) p.step(STEP, { ...cruise, ...input })
}
function wing(x: number, y: number, z: number, speed = 13.6) {
  const p = new PlayerPhysics({ x, y, z, yaw: 0 }, () => -5)
  Object.assign(p, { mode: 'glide', speed, held: 1, vy: -2.12 })
  return p
}
const events = (p: PlayerPhysics) => p.drainMotionCues().map(c => c.kind)
const steer = (p: PlayerPhysics, t: Point) => {
  const angle = Math.atan2(t.x - p.x, p.z - t.z) - p.yaw
  const error = Math.atan2(Math.sin(angle), Math.cos(angle))
  return Math.abs(error) < .01 ? 0 : Math.sign(error)
}

describe('Flight energy and contact cues', () => {
  it.each([{ forward: -1 }, { forward: 0, pull: true, run: true }, { forward: 1, pull: true, dive: true }])(
    'converts one dive into one flare and a short apex with %o', input => {
      const p = new PlayerPhysics({ x: 390, y: 150, z: 380, yaw: 0 }, () => -5)
      advance(p, 5)
      expect(p.speed).toBeCloseTo(13.6, 2)
      expect(p.vy).toBeCloseTo(-2.12, 2)
      advance(p, 3.3, { run: true })
      expect(p.speed).toBeCloseTo(24.5, 0)
      expect(p.vy).toBeLessThan(-10)
      const y = p.y
      advance(p, .65, input)
      expect(p.y - y).toBeGreaterThan(.8)
      expect(p.speed).toBeLessThan(18)
      let float = 0
      for (let i = 0; i < 120; i++) {
        advance(p, STEP, input)
        if (Math.abs(p.vy) < .18) float++
      }
      expect(float * STEP).toBeGreaterThan(.16)
      expect(float * STEP).toBeLessThan(.27)
      expect(p.vy).toBeLessThan(-2)
      expect(events(p)).toEqual(['wing_open', 'dive_start', 'flare_pull', 'flare_apex'])
      expect(events(p)).toEqual([])
    })
  it('caps an undrained flight queue at 24 transitions', () => {
    const p = wing(400, 130, 380)
    for (let i = 0; i < 80; i++) advance(p, STEP, { run: i % 2 === 0, pull: i % 2 !== 0 })
    const cues = p.drainMotionCues()
    expect(cues).toHaveLength(24)
    expect(cues[23].kind).toBe('flare_pull')
    for (const cue of cues) expect(cue.intensity >= 0 && cue.intensity <= 1).toBe(true)
  })
  it.each([
    { bed: 1, vy: -4, kind: 'land_soft' }, { bed: 1, vy: -10, kind: 'land_heavy' },
    { bed: -2, vy: -5, kind: 'water_splash' },
  ])('uses incoming velocity for $kind and does not repeat on the ground', ({ bed, vy, kind }) => {
    const p = new PlayerPhysics({ x: 400, z: 380, y: Math.max(0, bed) + .075 }, () => bed)
    p.vy = vy
    for (let i = 0; i < 8; i++) p.step(STEP, idle())
    expect(p.vy).toBe(0)
    expect(events(p)).toEqual([kind])
  })
})

describe('Three natural laws and resonant canopies', () => {
  it('tracks the world clock and enters each moving thermal just once, excluding trials and dives', () => {
    for (const orbit of CLOUD_THERMAL_ORBITS) {
      const t = orbit.id === 'thermal-south-bay' ? 171 : 27
      const { x, z } = cloudThermalPosition(orbit, t)
      const p = wing(x, 50, z)
      p.step(STEP, { ...cruise, worldSeconds: t }, { x, y: 50, z: z - 30 })
      expect(p.inThermal).toBe(false)
      advance(p, STEP, { worldSeconds: t, run: true })
      expect(p.inThermal).toBe(false)
      advance(p, .45, { worldSeconds: t })
      expect(p.simTime).toBe(t)
      expect(p.vy).toBeGreaterThan(0)
      expect(p.discoveredLaw).toBe('cloud_thermal')
      expect(events(p)).toEqual(['dive_start', 'thermal_enter'])
      advance(p, STEP, { dive: true })
      expect(p.inThermal).toBe(false)
      expect(p.simTime).toBeCloseTo(t + STEP)
    }
    const bay = cloudThermalPosition(CLOUD_THERMAL_ORBITS[1], 0)
    const sheltered = wing(bay.x, 50, bay.z)
    advance(sheltered, .15)
    expect(sheltered.inThermal).toBe(false)
  })
  it('skims only fast, low and over deep water, preserving more speed and throttling spray', () => {
    const fast = wing(400, 1, 380, 22), slow = wing(400, 1, 380), high = wing(400, 9, 380, 22)
    const shallow = new PlayerPhysics({ x: 400, z: 380, y: 1 }, () => -.3)
    Object.assign(shallow, { mode: 'glide', held: 1, speed: 22 })
    for (const p of [fast, slow, high, shallow]) advance(p, .5)
    expect(fast.seaSkimming).toBe(true)
    expect(fast.discoveredLaw).toBe('sea_skim')
    expect(fast.vy).toBeCloseTo(-.58, 1)
    expect(fast.speed).toBeGreaterThan(high.speed + 2)
    expect(events(fast)).toEqual(['sea_skim', 'sea_skim', 'sea_skim'])
    expect(slow.mode).toBe('swim')
    for (const p of [slow, high, shallow]) expect(p.seaSkimming).toBe(false)
    advance(fast, STEP, { pull: true })
    expect(fast.seaSkimming).toBe(false)
  })
  it('answers a night flute at the sea arch and clears the light trail with the phrase', () => {
    const p = new PlayerPhysics({ ...seaArch, y: 0 })
    p.tools.reedFlute = true
    p.playFlute()
    expect(p.discoveredLaw).toBeNull()
    daylight.reset('night')
    p.playFlute()
    expect(p.discoveredLaw).toBe('night_fireflies')
    expect(p.fireflyGuide).toMatchObject({ x: seaArch.x, z: seaArch.z })
    for (let i = 0; i < 200; i++) p.step(STEP, idle())
    expect(p.fireflyGuide).toBeUndefined()
  })
  it.each(LOTUS_BOUNCE_SITES)('wakes $id and launches only once per contact', site => {
    const p = new PlayerPhysics(lotusSiteAt(site))
    expect(p.playFlute()).toBe(0)
    p.step(STEP, idle())
    expect(events(p)).toEqual([])
    p.tools.reedFlute = true
    p.fluff = 0
    p.step(STEP, { ...idle(), interact: true })
    expect(p.awake.has(site.id)).toBe(true)
    const awakened = p.lotusAwakenedAt.get(site.id)!
    for (let i = 0; i < 21; i++) p.step(STEP, idle())
    expect(p.simTime - awakened).toBeLessThan(.18)
    expect(events(p)).toEqual([])
    expect(p.playFlute()).toBe(0)
    p.step(STEP, idle())
    expect(p.simTime - awakened).toBeGreaterThanOrEqual(.18)
    expect(p).toMatchObject({ vy: site.boostVy, mode: 'air', fluff: p.available, coyote: 0, pendingSpin: false })
    for (let i = 0; i < 25; i++) p.step(STEP, idle())
    expect(p.y).toBeGreaterThan(lotusSiteAt(site).y + 2)
    expect(events(p)).toEqual(['lotus_bounce'])
    expect(p.playFlute()).toBe(0)
  })
  it('does not relaunch a rising glider until a canopy is cleared and re-entered', () => {
    const site = LOTUS_BOUNCE_SITES[0], p = new PlayerPhysics({ ...site, y: 1 }, () => 0)
    p.awake.add(site.id)
    p.vy = 12
    p.step(STEP, idle())
    expect(p.vy).toBe(site.boostVy)
    for (let i = 0; i < 3; i++) p.step(STEP, idle())
    expect(p.vy).toBeLessThan(site.boostVy)
    expect(events(p)).toEqual(['lotus_bounce'])
    for (let i = 0; i < 180 && p.vy < site.boostVy; i++) p.step(STEP, idle())
    expect(events(p)).toEqual(['lotus_bounce'])
  })
  it('keeps existing flute sites separate and bounces on the real tea parasol only', () => {
    for (const site of windSites) {
      const p = new PlayerPhysics(site)
      p.tools.reedFlute = true
      expect(p.playFlute()).toBe(windSites.filter(other => near(p, other, 6)).length)
      expect([...p.awake].some(id => id.startsWith('lotus-'))).toBe(false)
    }
    const at = { ...buildings.tea, y: buildings.tea.y + 4 }
    const real = new PlayerPhysics(at), mock = new PlayerPhysics(at, () => buildings.tea.y)
    for (const p of [real, mock]) { p.vy = -5; p.step(STEP, idle()) }
    expect(real.vy).toBe(12.2)
    expect(events(real)).toEqual(['lotus_bounce'])
    expect(mock.vy).toBeLessThan(0)
  })
})

describe('v2.6 free flight, currents and climbing assists', () => {
  it('uses thermal floor clearance and keeps level cruise outside the cliff boundary', () => {
    const t = 27, pos = cloudThermalPosition(CLOUD_THERMAL_ORBITS[0], t)
    for (const y of [48.3, 48.5]) {
      const p = new PlayerPhysics({ ...pos, y }, () => 48)
      Object.assign(p, { mode: 'glide', speed: 13.6, held: 1 })
      advance(p, STEP, { worldSeconds: t })
      expect(p.inThermal).toBe(!!sampleCloudThermal(pos.x, y, pos.z, t, 48))
    }
    const open = wing(400, 24, 380), wall = new PlayerPhysics({ x: 400, y: 24, z: 380, yaw: 0 }, x => x > 402 ? 30 : 1)
    Object.assign(wall, { mode: 'glide', held: 1, speed: 19, vy: -2.12 })
    const fast = wing(400, 24, 380, 19)
    for (const pilot of [wall, fast, open]) advance(pilot, .55)
    expect(open).toMatchObject({ speed: 13.6, vy: -2.12, ridgeDraft: false })
    expect(wall.ridgeDraft).toBe(true)
    expect(wall.speed).toBeGreaterThan(fast.speed)
    expect(wall.vy).toBeGreaterThan(-1.5)
    const arch = wing(seaArch.x, 5, seaArch.z + 4)
    advance(arch, STEP)
    expect(arch.ridgeDraft).toBe(true)
    expect(arch.speed).toBeCloseTo(15.2, 1)
    const entry = arch.speed
    advance(arch, .3)
    expect(arch.speed).toBeLessThan(entry)
  })
  it('catches a half-metre dive release, saves flare energy and eases into swimming over .35s', () => {
    const p = wing(400, .59, 380, 23)
    p.vy = -10.6
    advance(p, STEP, { dive: true })
    advance(p, .16)
    expect(p).toMatchObject({ mode: 'glide', seaSkimming: true })
    expect(p.vy).toBeGreaterThanOrEqual(-1.8)
    const surplus = p.speed - 13.6
    advance(p, .57, { pull: true })
    expect(p.y).toBeGreaterThan(1)
    expect(p.speed - 13.6).toBeGreaterThanOrEqual(surplus * .45)
    const splash = wing(400, .08, 380, 19)
    splash.vy = -10.6
    advance(splash, STEP, { dive: true })
    expect(splash.mode).toBe('swim')
    const speed = -splash.vz
    advance(splash, .175, { jump: false })
    expect(-splash.vz).toBeCloseTo((speed + 3.5) / 2, 4)
    advance(splash, .175, { jump: false })
    expect(-splash.vz).toBeCloseTo(3.5, 5)
  })
  it('follows both real channels, yielding to swim input and braking at waterfall lips', () => {
    for (const source of [springSource, mapleCreek[48]]) {
      const p = new PlayerPhysics(source)
      advance(p, 1, { forward: 0, jump: false })
      expect(p.mode).toBe('swim')
      expect(Math.hypot(p.vx, p.vz)).toBeCloseTo(.75, 2)
      expect(Math.sign(p.vz)).toBe(source === springSource ? 1 : -1)
      advance(p, .45, { forward: 0, right: 1, jump: false })
      expect(p.vx).toBeGreaterThan(3)
    }
    const pool = waterfallTiers[0].pool
    const p = new PlayerPhysics(pool)
    advance(p, 15, { forward: 0, jump: false })
    expect(distance(p, waterfallTiers[1].lip)).toBeGreaterThanOrEqual(6)
    expect(Math.hypot(p.vx, p.vz)).toBeLessThan(.08)
    const mapleUpstream = new PlayerPhysics({ x: 265, y: mapleCreek[10].y, z: 165, yaw: Math.PI })
    for (let i = 0; i < 420; i++) {
      mapleUpstream.step(STEP, { ...idle(), forward: 1, yaw: Math.PI })
      if (mapleUpstream.z >= 167.6 && mapleUpstream.z <= 169.6) expect(mapleUpstream.mode).toBe('swim')
    }
    expect(new PlayerPhysics({ x: 265, y: 38.68, z: 169 }).mode).toBe('swim')
    // Normal dry-bank entry (B-3 & Koi Pond confluence C-1/C-2/C-3) and mid-creek eastward drift (B-4) enter swim instead of underwater walk
    for (const [sx, sz, yaw, pushTicks] of [
      [-106, -108, -Math.PI / 2, 52], [268, 165, -Math.PI / 2, 32], [265, 165, Math.PI / 2, 48],
      [-106, -101.7, -Math.PI / 2, 53], [-106, -101.6, -Math.PI / 2, 52], [-114, -101.7, Math.PI / 2, 59],
    ] as const) {
      const walker = new PlayerPhysics({ x: sx, y: mapleUpstream.floor(sx, sz), z: sz, yaw })
      let enteredSwim = false
      for (let i = 0; i < pushTicks; i++) {
        walker.step(STEP, { ...idle(), forward: 1, yaw })
        if (walker.mode === 'swim') enteredSwim = true
      }
      for (let i = 0; i < 240; i++) {
        walker.step(STEP, idle())
        if (walker.mode === 'swim') enteredSwim = true
        const floor = walker.floor(walker.x, walker.z)
        if (walker.waterY - floor >= .48 && walker.y <= walker.waterY + .04) expect(walker.mode).toBe('swim')
      }
      expect(enteredSwim).toBe(true)
      expect(walker.mode).toBe(walker.waterY - walker.floor(walker.x, walker.z) >= .48 ? 'swim' : 'walk')
    }
  })
  it.each([-9.2, 9.2])('ascends the tea shortcut at %s degrees with two charges', degrees => {
    const start = cliffLedges[0], p = new PlayerPhysics(start)
    p.capacity = p.fluff = 2
    for (let i = 0; i < 780 && !(p.y >= 35.65 && p.settled); i++)
      p.step(STEP, { ...idle(), forward: 1, yaw: start.yaw + degrees * Math.PI / 180 })
    expect(p.y).toBeGreaterThanOrEqual(35.65)
    expect(p.settled).toBe(true)
  })
  it('finds a side shelf past a gap in the straight landing probe', () => {
    const p = new PlayerPhysics({ x: 400, y: 4.5, z: 380, yaw: 0 }, (x, z) =>
      z < 379.99 && (z > 379.72 || x > 400.08) ? 4.6 : 2)
    Object.assign(p, { mode: 'climb', vz: -5 })
    p.wallNormal.nz = 1
    p.step(STEP, { ...idle(), forward: 1 })
    expect(p.mantleRemaining).toBeGreaterThan(0)
    expect(p.vx).toBeGreaterThan(0)
    for (let i = 0; i < 55; i++) p.step(STEP, { ...idle(), forward: 1 })
    expect(p.mode).toBe('walk')
    expect(p.y).toBe(4.6)
  })
  it('adds a bounded following current only under sail and positive throttle', () => {
    const boat = new BoatController()
    Object.assign(boat, { x: -135, z: 96, speed: 14, underway: true, rowingTime: 1 })
    const current = sampleSeaCurrent(boat.x, boat.z)!
    boat.yaw = Math.atan2(current.vx, -current.vz)
    for (let i = 0; i < 120; i++) boat.step(STEP, 1, 0)
    expect(boat.sailingBoost).toBe(true)
    expect(boat.speed).toBeGreaterThan(15.5)
    expect(boat.speed).toBeLessThanOrEqual(16.2)
    boat.yaw += Math.PI
    boat.speed = 14
    boat.step(STEP, 1, 0)
    expect(boat.sailingBoost).toBe(false)
    expect(boat.speed).toBe(14)
    boat.yaw -= Math.PI
    boat.step(STEP, 0, 0)
    expect(boat.sailingBoost).toBe(false)
  })
})

describe('v2.7 layered contacts and skiff controls', () => {
  it('keeps the body and both paw shadows on the arch crown, with open water underneath', () => {
    const a = sugarGliderAvatar(new THREE.Scene())
    const p = new PlayerPhysics({ ...seaArch, y: 13.21 })
    expect(p.lastSafePosition).toMatchObject({ x: p.x, y: 13.21, z: p.z })
    for (let i = 0; i < 18; i++) p.step(STEP, idle())
    expect(p.mode).toBe('walk')
    expect(p.shadowY).toBeCloseTo(13.21)
    a.update(p, 1)
    const shadows = a.root.children.filter(o => o.name.endsWith('Shadow'))
    expect(shadows).toHaveLength(3)
    for (const shadow of shadows) expect(shadow.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(13.228, 4)
    expect(new PlayerPhysics({ ...seaArch, y: 6 }).shadowY).toBe(0)
    a.dispose()
  })
  it('only guides at sunset and at night, including a change to dawn during the phrase', () => {
    for (const mood of ['day', 'dawn', 'sunset', 'night'] as const) {
      const p = new PlayerPhysics({ ...seaArch, y: 0 })
      daylight.reset(mood)
      p.tools.reedFlute = true
      p.playFlute()
      expect(!!p.fireflyGuide).toBe(mood === 'sunset' || mood === 'night')
      daylight.reset('dawn')
      p.step(STEP, idle())
      expect(p.fireflyGuide).toBeUndefined()
    }
  })
  it('adds the signed hull velocity before clamping the leap, leaving the dock trajectory intact', () => {
    function leap(speed: number, right: number, dock = false) {
      const p = new PlayerPhysics()
      Object.assign(p.boat, { underway: true, speed, yaw: 0 }, dock ? {} : { x: 400, z: 380 })
      p.placeOnBoat()
      expect(!!p.pierLanding).toBe(dock)
      p.step(STEP, { ...idle(), pressed: true, right })
      expect(p.mode).toBe('air')
      return p
    }
    const cross = leap(12, 1)
    expect(cross.vx).toBeCloseTo(6.5)
    expect(cross.vz).toBeCloseTo(-6.6)
    expect(leap(-6, 1).vz).toBeCloseTo(3.3)
    expect(leap(.5, 0).vz).toBeCloseTo(-6.5)
    const fast = leap(16.2, 0)
    expect(Math.hypot(fast.vx, fast.vz)).toBeCloseTo(13.8)
    advance(fast, .5)
    expect(fast.mode).toBe('glide')
    expect(fast.speed).toBeGreaterThan(13)
    expect(fast.boat.speed).toBeLessThan(.2)
    const still = leap(0, 0, true)
    expect(leap(14, 1, true)).toMatchObject({ vx: still.vx, vz: still.vz, vy: 9.3, boat: { speed: 0 } })
  })
  it('keeps half throttle proportional and sheds a little speed only on a hard turn', () => {
    const speed = (throttle: number, steer: number) => {
      const boat = new BoatController()
      Object.assign(boat, { x: 400, z: 380, yaw: 0, underway: true })
      for (let i = 0; i < 420; i++) boat.step(STEP, throttle, steer)
      return boat.speed
    }
    expect(speed(.5, 0)).toBeCloseTo(7, 2)
    expect(speed(.001, 0)).toBeLessThan(.05)
    expect(speed(.05, 0)).toBeCloseTo(14 * 1.56 * .05, 2)
    expect(speed(.25, 0)).toBeGreaterThan(speed(.05, 0) + 1.5)
    expect(speed(-.5, 0)).toBeCloseTo(-3.5, 2)
    expect(speed(1, .7)).toBeCloseTo(14, 2)
    expect(speed(1, -1)).toBeGreaterThan(12)
    expect(speed(1, 1)).toBeLessThan(13.5)
  })
})

describe('Hefeng rig', () => {
  it('keeps the entire skinned brush in front of the slats on entry, at rest and during a portrait', () => {
    const a = sugarGliderAvatar(new THREE.Scene()), p = new PlayerPhysics()
    const tail = a.root.getObjectByName('BrushTail') as THREE.SkinnedMesh
    const point = new THREE.Vector3(), toBench = new THREE.Matrix4()
    a.update(p, 0)
    p.yaw += Math.PI
    let minZ = Infinity, minY = Infinity
    for (let frame = 1; frame <= 150; frame++) {
      a.update(p, frame / 60, { seated: true, photoPose: frame > 120 ? 'wave' : undefined, cameraYaw: p.yaw })
      toBench.makeRotationY(Math.PI - p.yaw).setPosition(p.x, p.y, p.z).invert().multiply(tail.matrixWorld)
      for (let i = 0; i < tail.geometry.attributes.position.count; i++) {
        tail.getVertexPosition(i, point).applyMatrix4(toBench)
        minZ = Math.min(minZ, point.z)
        minY = Math.min(minY, point.y)
      }
    }
    // The lower slat is centred at -.209 m and the seat top is .06 m below the root.
    expect(minZ).toBeGreaterThan(-.15)
    expect(minY).toBeGreaterThan(-.06)
    const local = (bone: THREE.Bone) => a.root.worldToLocal(bone.getWorldPosition(point))
    expect(local(a.rig.tail[3]).x).toBeLessThan(-.53)
    expect(local(a.rig.tail[6]).z).toBeGreaterThan(.42)
    expect(local(a.rig.tail[6]).y).toBeGreaterThan(.3)
    a.dispose()
  })
  it('waves at the same phase and amplitude at 30, 60, 120 and 144 Hz with a frozen simulation', () => {
    let now = 0
    vi.stubGlobal('performance', { now: () => now })
    const sample = (hz: number) => {
      const a = sugarGliderAvatar(new THREE.Scene()), p = new PlayerPhysics()
      const poses: THREE.Vector3[] = []
      for (let i = 0; i <= hz; i++) {
        now = i * 1000 / hz
        a.update(p, 7, { photoPose: 'wave', cameraYaw: p.yaw + Math.PI })
        if (i > 0 && i % (hz / 6) === 0) poses.push(a.root.worldToLocal(a.rig.wristR.getWorldPosition(new THREE.Vector3())))
      }
      a.dispose()
      return poses
    }
    const ref = sample(60)
    expect(ref[2].distanceTo(ref[4])).toBeGreaterThan(.12)
    for (const hz of [30, 120, 144]) sample(hz).forEach((pose, i) => expect(pose.distanceTo(ref[i])).toBeLessThan(.001))
  })
  it('splays both pairs of paws, cups the chime, turns to the lens, then restores an empty frame', () => {
    const a = sugarGliderAvatar(new THREE.Scene())
    const p = new PlayerPhysics({ x: 400, y: 4, z: 380, yaw: 0 }, () => 4)
    const local = (bone: string) => a.root.worldToLocal(a.rig.bones[bone].getWorldPosition(new THREE.Vector3()))
    p.mode = 'climb'
    for (let i = 0; i < 50; i++) a.update(p, i / 60)
    expect(local('AnkleL').x - local('AnkleR').x).toBeGreaterThan(.6)
    expect(local('WristL').x - local('WristR').x).toBeGreaterThan(.98)
    p.mode = 'walk'
    for (let i = 50; i < 100; i++) a.update(p, i / 60, { listening: 1 })
    expect(local('WristL').distanceTo(local('WristR'))).toBeLessThan(.36)
    expect(local('Chime').z).toBeGreaterThan(.3)
    expect(a.rig.head.rotation.z).toBeGreaterThan(.18)
    let now = 0
    vi.stubGlobal('performance', { now: () => now })
    for (let i = 0; i < 50; i++) {
      now = i * 1000 / 60
      a.update(p, 2, { photoPose: 'wave', cameraPosition: { x: 410, z: 380 } })
    }
    expect(a.root.getWorldDirection(new THREE.Vector3()).x).toBeGreaterThan(.99)
    expect(local('WristR').y).toBeGreaterThan(local('Head').y)
    expect(a.rig.bones.SmileL.scale.x).toBeGreaterThan(.95)
    a.update(p, 2, { photoPose: 'hidden' })
    expect(a.root.visible).toBe(false)
    a.update(p, 2.1, { photoPose: 'normal' })
    expect(a.root.visible).toBe(true)
    a.dispose()
  })
  it('keeps the wing folded on the bank until the delayed dry-land shake', () => {
    const a = sugarGliderAvatar(new THREE.Scene()), p = new PlayerPhysics({ x: 400, y: 0, z: 380 }, () => -1)
    a.update(p, 0)
    Object.assign(p, { mode: 'walk', y: .4 })
    for (let i = 1; i < 60; i++) {
      a.update(p, i / 60)
      if (i === 12 || i === 58) expect(a.rig.wings[0].visible).toBe(false)
      if (i === 40) expect(a.rig.wings[0].visible).toBe(true)
    }
    a.dispose()
  })
  it('fits all four keepsakes independently, animates both tails and releases owned geometry', () => {
    const a = sugarGliderAvatar(new THREE.Scene())
    const p = wing(405, 35, 400, 21)
    for (const { id } of KEEPSAKE_OUTFITS) {
      a.setOutfits(new Set([id]))
      for (const item of KEEPSAKE_OUTFITS) expect(a[item.id].visible).toBe(item.id === id)
    }
    a.setOutfits(new Set(['towel']))
    const top = a.towel.position.y
    a.setOutfits(new Set(KEEPSAKE_OUTFITS.map(item => item.id)))
    expect(a.towel.position.y).toBeLessThan(top)
    expect(a.towel.parent).toBe(a.rig.head)
    expect(a.scarf.parent).toBe(a.rig.chest)
    expect(a.brooch.parent).toBe(a.rig.chest)
    const tail = a.scarf.getObjectByName('ScarfTail1')!
    a.update(p, 0)
    const before = tail.quaternion.clone()
    a.update(p, .1)
    expect(tail.quaternion.angleTo(before)).toBeGreaterThan(.01)
    a.setOutfits(true)
    expect([a.hat, a.towel, a.scarf, a.brooch].map(o => o.visible)).toEqual([true, false, false, false])
    const dispose = vi.spyOn((a.towel.children[0] as THREE.Mesh).geometry, 'dispose')
    a.dispose()
    expect(dispose).toHaveBeenCalledOnce()
  })
  it('turns toward a world-space target, perks the near ear and relaxes behind or in a dive', () => {
    const a = sugarGliderAvatar(new THREE.Scene()), b = sugarGliderAvatar(new THREE.Scene())
    const p = new PlayerPhysics({ x: 400, y: 0, z: 380, yaw: 0 }, () => 0)
    let frame = 0
    function settle() {
      for (let i = 0; i < 45; i++) { a.update(p, ++frame / 60); b.update(p, frame / 60) }
    }
    a.setGazeTarget({ x: 395, y: 4, z: 376 })
    settle()
    expect(a.rig.head.rotation.y).toBeCloseTo(.58, 2)
    expect(a.rig.head.rotation.x).toBeLessThan(-.2)
    expect(a.rig.bones.EarL.rotation.x - b.rig.bones.EarL.rotation.x).toBeGreaterThan(.12)
    expect(a.rig.bones.EarR.rotation.x).toBeCloseTo(b.rig.bones.EarR.rotation.x)
    a.setGazeTarget({ x: 400, y: 1, z: 385 })
    settle()
    expect(a.rig.head.quaternion.angleTo(b.rig.head.quaternion)).toBeLessThan(.005)
    a.setGazeTarget({ x: 405, y: 1, z: 376 })
    settle()
    expect(a.rig.head.rotation.y).toBeLessThan(-.46)
    Object.assign(p, { mode: 'glide', speed: 22, vy: -10, y: 10 })
    settle()
    expect(a.rig.head.quaternion.angleTo(b.rig.head.quaternion)).toBeLessThan(.005)
    a.setGazeTarget(null)
    a.dispose()
    b.dispose()
  })
  it('reverses lateral tail balance with the leading climbing paw at a fixed animation time', () => {
    const a = sugarGliderAvatar(new THREE.Scene())
    const p = new PlayerPhysics({ x: 400, y: 4, z: 380, yaw: 0 }, () => 0)
    p.mode = 'climb'
    const offset = (phase: number) => {
      a.reset()
      p.climbPhase = phase
      for (let i = 0; i < 45; i++) a.update(p, i / 60)
      const lateral = (bone: THREE.Bone) => a.root.worldToLocal(bone.getWorldPosition(new THREE.Vector3())).x
      return lateral(a.rig.bones.Tail7) - lateral(a.rig.bones.Tail1)
    }
    const left = offset(.25), right = offset(.75)
    expect(left * right).toBeLessThan(0)
    expect(Math.abs(left - right)).toBeGreaterThan(.1)
    a.dispose()
  })
  it('widens the wake under acceleration and distinguishes thermal, skim and dew', () => {
    const a = sugarGliderAvatar(new THREE.Scene()), p = wing(400, 40, 380)
    const trail = a.root.getObjectByName('WingtipL') as THREE.Mesh
    let frame = 0
    const sample = () => {
      for (let i = 0; i < 24; i++) { p.z -= p.speed / 60; a.update(p, ++frame / 60) }
      const { position, color } = trail.geometry.attributes
      expect(trail.visible).toBe(true)
      return { width: new THREE.Vector3().fromBufferAttribute(position, 0).distanceTo(
        new THREE.Vector3().fromBufferAttribute(position, 1)), red: color.getX(0), blue: color.getZ(0) }
    }
    const slow = sample()
    p.speed = 24
    p.seaSkimming = true
    const skim = sample()
    expect(skim.width).toBeGreaterThan(slow.width * 2)
    expect(skim.blue).toBeGreaterThan(skim.red)
    p.seaSkimming = false
    p.inThermal = true
    const gold = sample()
    expect(gold.red).toBeGreaterThan(gold.blue)
    p.dew = 1
    expect(sample().blue).toBeGreaterThan(gold.blue)
    a.dispose()
  })
})

describe('Regatta, Skyglide and homeward beacons', () => {
  it('only credits an actual north-to-south crossing inside the arch', () => {
    const p = new PlayerPhysics(), journey = new Expedition(p), game = new Regatta(p), chime = vi.fn()
    game.passed = 2
    const cross = (offset: number, z: number, yaw: number) => {
      Object.assign(p.boat, { x: seaArch.x + offset, z: seaArch.z + z, yaw, speed: 14 })
      game.step(.1, cruise, journey, chime)
    }
    cross(20, -.4, Math.PI)
    cross(0, -3, Math.PI)
    cross(0, .4, 0)
    expect(chime).not.toHaveBeenCalled()
    cross(0, -.4, Math.PI)
    expect(chime).toHaveBeenCalledOnce()
  })
  it('keeps the swept hull navigable from the start through the arch and lighthouse channel', () => {
    for (const [i, target] of regattaBuoys.entries()) {
      const from = regattaBuoys[i - 1] ?? regattaStart
      const count = 2 * Math.ceil(distance(from, target))
      for (let k = 0; k <= count; k++) {
        const x = from.x + (target.x - from.x) * k / count, z = from.z + (target.z - from.z) * k / count
        expect(navigable(x, z, target.yaw), 'leg ' + i + ' at ' + x + ', ' + z).toBe(true)
      }
    }
    expect(regattaBuoys.slice(1, 4)).toMatchObject([{ x: seaArch.x, z: seaArch.z - 14 },
      { x: seaArch.x, z: seaArch.z, radius: 4.6 }, { x: seaArch.x, z: seaArch.z + 14 }])
  })
  it.each(['regatta', 'skyglide'] as const)('pilots %s with digital steering and saves exactly one result', kind => {
    const p = new PlayerPhysics(), journey = new Expedition(p)
    const record = vi.spyOn(journey, kind === 'regatta' ? 'finishRegatta' : 'finishSkyglide')
    const ring = vi.fn(), game = kind === 'regatta' ? new Regatta(p) : new Skyglide(p)
    const course = kind === 'regatta' ? regattaBuoys : skyglideRings
    if (kind === 'regatta') expect(p).toMatchObject({ ...regattaStart, mode: 'boat', y: boatDeck, riding: true })
    else {
      expect(p).toMatchObject({ x: trialSigns.skyglide.x + 6, y: 181, z: trialSigns.skyglide.z + 7, mode: 'glide' })
      expect(events(p)).toEqual(['wing_open'])
    }
    let archOffset = Infinity
    for (let i = 0; i < 5000 && !game.finished && !game.failed; i++) {
      game.step(STEP, { ...cruise, right: steer(p, game.target) }, journey, ring)
      if (game.passed === 2 && Math.abs(p.z - seaArch.z) < .15) archOffset = Math.min(archOffset, Math.abs(p.x - seaArch.x))
    }
    expect(game.finished).toBe(true)
    expect(game.record).toBe(true)
    expect(game.passed).toBe(course.length)
    expect(ring).toHaveBeenCalledTimes(course.length)
    game.step(STEP, idle(), journey, ring)
    expect(record).toHaveBeenCalledExactlyOnceWith(game.elapsed)
    if (kind === 'regatta') {
      expect(archOffset).toBeLessThan(3.5)
      expect(p.boat.speed).toBe(14.6)
      expect(p.x).toBe(p.boat.x)
    } else expect(p.mode).toBe('glide')
  })
  it('pulses only the next beacon and celebrates each in sequence, once', () => {
    const scene = new THREE.Scene(), chime = vi.fn()
    const beacons = homewardRings.map((at, i) => {
      const root = new THREE.Group()
      root.name = 'HomewardRing' + (i + 1)
      root.position.copy(at)
      root.scale.setScalar(9)
      scene.add(root)
      return root
    })
    const guide = homewardGuidance(scene), p = wing(0, 180, -150)
    Object.assign(p, homewardRings[1])
    guide(p, 0, chime)
    expect(chime).not.toHaveBeenCalled()
    expect(scene.getObjectByName('HomewardAura')?.parent).toBe(beacons[0])
    for (const [i, at] of homewardRings.entries()) {
      Object.assign(p, at)
      guide(p, i + 1, chime)
      guide(p, i + 1.2, chime)
      expect(chime).toHaveBeenCalledTimes(i + 1)
      expect(chime).toHaveBeenLastCalledWith(i)
      expect(scene.getObjectByName('HomewardPetals')?.visible).toBe(true)
    }
    guide(p, 8, chime)
    expect(scene.getObjectByName('HomewardPetals')?.visible).toBe(false)
  })
  it('billows once per frame and lets the flying fish finish their arc after a tack', () => {
    stubCanvas()
    const scene = new THREE.Scene(), p = new PlayerPhysics()
    const skiff = model('post_skiff', 'PostSkiff', scene)
    const school = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3)
    school.name = 'FlyingFish'
    scene.add(school)
    const update = summerGames(scene, new THREE.Group())
    const cloth = skiff.getObjectByName('SailCloth')!, rest = cloth.scale.z
    const fish = scene.getObjectByName('TailwindFish') as THREE.InstancedMesh
    Object.assign(p.boat, { x: -135, z: 96, speed: 14, underway: true, rowingTime: 1 })
    const flow = sampleSeaCurrent(p.boat.x, p.boat.z)!
    p.boat.yaw = Math.atan2(flow.vx, -flow.vz)
    p.boat.step(STEP, 1, 0)
    update(undefined, 1, p)
    update(undefined, 1.35, p)
    const filled = cloth.scale.z
    expect(filled).toBeGreaterThan(rest * 1.1)
    update(undefined, 1.35, p)
    expect(cloth.scale.z).toBe(filled)
    expect(fish.count).toBe(3)
    p.boat.yaw += Math.PI
    p.boat.step(STEP, 1, 0)
    update(undefined, 1.65, p)
    expect(fish.visible).toBe(true)
    update(undefined, 3, p)
    expect(fish.visible).toBe(false)
    expect(cloth.scale.z).toBeCloseTo(rest, 4)
  })
  it('renders active wind threads and keeps the finishing petal burst after dismissal', () => {
    stubCanvas()
    const scene = new THREE.Scene(), p = new PlayerPhysics(), journey = new Expedition(p)
    const boat = model('post_skiff', 'PostSkiff', scene)
    const update = summerGames(scene, new THREE.Group(), undefined, journey)
    const mixer = new THREE.AnimationMixer(boat)
    const v = new THREE.Vector3()
    let submerged = Infinity, clearance = Infinity
    for (const clip of boat.animations) {
      const action = mixer.clipAction(clip).play()
      action.clampWhenFinished = true
      action.setLoop(THREE.LoopOnce, 1)
      for (let frame = 0; frame <= 60; frame++) {
        mixer.setTime(clip.duration * frame / 60)
        for (const side of ['L', 'R']) {
          const oar = boat.getObjectByName('Oar' + side) as THREE.Mesh
          oar.updateMatrix()
          const vertices = oar.geometry.getAttribute('position')
          for (let i = 0; i < vertices.count; i++) {
            v.fromBufferAttribute(vertices, i).applyMatrix4(oar.matrix)
            if (clip.name === 'Row') submerged = Math.min(submerged, v.y)
            // The sheer rises towards both stems (kit_skiff_v2.curve).
            const t = v.z / 2.48
            const beam = (1.082 - .833 * t ** 2 + .152 * t - .043 * t ** 4) * 1.026
            const rail = 1.116 + .445 * t ** 4
            if (Math.abs(Math.abs(v.x) - beam) < .074 && Math.abs(t) < 1)
              clearance = Math.min(clearance, v.y - rail - .074)
          }
        }
      }
      mixer.stopAllAction()
    }
    expect(submerged).toBeLessThan(-.16)
    expect(clearance).toBeGreaterThan(.02)
    expect(Number.isFinite(clearance)).toBe(true)
    for (const name of ['CedarBarrel', 'BrassFurin', 'FestivalPennant', 'BuoyRipple'])
      expect(scene.getObjectByName(name)).toBeDefined()
    journey.quests.regattaCleared = journey.quests.skyglideCleared = true
    update(undefined, 0, p)
    expect(scene.getObjectByName('HarborRegattaPennants')?.visible).toBe(true)
    expect(scene.getObjectByName('MillSkyglideStreamers')?.visible).toBe(true)
    for (const game of [new Regatta(p), new Skyglide(p)]) {
      update(game, 0, p)
      const sea = game.kind === 'regatta'
      const visible = scene.children.filter(o => o.visible && o.name === (sea ? 'RegattaBuoy' : 'SkyglideRing'))
      expect(visible).toHaveLength(3)
      expect(visible[0].children.length).toBeGreaterThan(visible[1].children.length)
      game.passed = sea ? regattaBuoys.length : skyglideRings.length
      update(game, 1, p)
      update(undefined, 1.2, p)
      const petals = scene.children.filter(o => o.name === (sea ? 'RegattaPetals' : 'SkyglidePetals'))
      expect(petals.at(-1)?.visible).toBe(true)
      update(undefined, 2, p)
      expect(petals.some(o => o.visible)).toBe(false)
    }
  })
})

describe('Islanders remember the journey', () => {
  it('lets each client keep their own photograph once, including a return visit to the lighthouse', () => {
    const slots = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => slots.get(key) ?? null,
      setItem: (key: string, value: string) => { slots.set(key, value) },
    })
    const j = new Expedition(new PlayerPhysics())
    const memories = { 松伯: '拨亮一点', 墨墨: '挪半步', 波波: '学扎猛子', 茶婶: '青瓷小杯', 璃音: '听见了夜潮', 五郎: '值班日志' }
    talk(j, '五郎')
    talk(j, '五郎', 'showCommissionPhoto')
    expect(j.acknowledgedCommissions.size).toBe(0)
    for (const { id } of PHOTO_COMMISSIONS) j.completedCommissions.add(id)
    const first = talk(j, '松伯', 'chat')
    expect(first.text).toContain('180 米')
    expect(first.choices[0].action).toBe('ask')
    expect(j.hasMainChime).toBe(true)
    expect(j.acknowledgedCommissions.size).toBe(0)
    for (const { id, title, client } of PHOTO_COMMISSIONS) {
      const name = client as keyof typeof memories
      const line = talk(j, name)
      expect(line.choices.at(-1)).toMatchObject({ action: 'showCommissionPhoto', label: expect.stringContaining(title) })
      const result = talk(j, name, 'showCommissionPhoto')
      expect(result.text).toContain(memories[name])
      expect(j.acknowledgedCommissions.has(id)).toBe(true)
      const revision = j.revision
      expect(talk(j, name, 'chat').choices.some(c => c.action === 'showCommissionPhoto')).toBe(false)
      expect(talk(j, name, 'showCommissionPhoto').text).not.toBe(result.text)
      expect(j.revision).toBe(revision)
    }
    const restored = new Expedition(new PlayerPhysics())
    expect(restored.acknowledgedCommissions).toEqual(new Set(PHOTO_COMMISSIONS.map(c => c.id)))
    expect(talk(restored, '五郎', 'chat').choices.some(c => c.action === 'showCommissionPhoto')).toBe(false)
    expect(replies(restored).find(n => n.name === '松伯')?.text).toContain('第七个空位')
  })
  it('keeps all quest actions ahead of a photo and supports a journey without the acknowledgement method', () => {
    const j = new Expedition(new PlayerPhysics())
    j.quests.teaBasket = j.quests.waterfallPostcardFound = true
    j.metTravelers.add('黑太')
    j.postcards.add('汐见夏港').add('紫阳花崖').add('竹林水车')
    for (const { id } of PHOTO_COMMISSIONS) j.completedCommissions.add(id)
    const actions = (name: '松伯' | '茶婶' | '墨墨') => talk(j, name, 'chat').choices.map(c => c.action)
    expect(actions('松伯')).toEqual(['deliverOldPostcard', 'borrow', 'ask', 'showCommissionPhoto'])
    expect(actions('茶婶')).toEqual(['giveBasket', 'ask', 'showCommissionPhoto'])
    expect(actions('墨墨')).toEqual(['show', 'ask', 'showCommissionPhoto'])
    Object.assign(j, { acknowledgeCommission: undefined })
    const save = vi.spyOn(j, 'save')
    talk(j, '茶婶', 'showCommissionPhoto')
    expect(save).toHaveBeenCalledOnce()
    expect(j.acknowledgedCommissions).toEqual(new Set(['comm-morning-tea']))
    expect(j.quests.teaBasket).toBe(true)
    expect(actions('茶婶')).toEqual(['giveBasket', 'ask'])
  })
  it('distinguishes the summit and the return home for all sixteen residents without changing follow-up choices', () => {
    const j = new Expedition(new PlayerPhysics())
    Object.assign(j.quests, { cocoaShared: true, firstBuds: true, luckyShell: true, flowersPressed: true,
      bellDelivered: true, bottleRead: true, captainStory: true, momoBrave: true })
    for (const name of talkableNames) talk(j, name)
    const before = talkableNames.map(name => talk(j, name, 'chat'))
    j.quests.summitChimeHung = true
    for (const line of before.filter(l => l.name !== '松伯')) {
      const summit = talk(j, line.name, 'chat')
      expect(summit.text, line.name).not.toBe(line.text)
      expect(summit.choices).toEqual(line.choices)
      j.quests.homecoming = true
      const home = talk(j, line.name, 'chat')
      expect(home.text, line.name).not.toBe(summit.text)
      expect(home.text).toContain('铃')
      expect(talk(j, line.name, 'ask').text).not.toBe(home.text)
      j.quests.homecoming = false
    }
    expect(talk(j, '松伯').text).toContain('回来啦')
    expect(j.quests.homecoming).toBe(true)
  })
  it('recognizes both trials and full collections, without premature or duplicate letters', () => {
    const j = new Expedition(new PlayerPhysics())
    for (const { id } of WILDLIFE_SPECIES.slice(1)) j.photographedWildlife.add(id)
    for (const { id } of SOUND_POSTCARDS.slice(1)) j.recordedVoices.add(id)
    expect(talk(j, '团子').text).not.toContain('八种')
    expect(talk(j, '璃音').text).not.toContain('十二')
    j.photographedWildlife.add(WILDLIFE_SPECIES[0].id)
    j.recordedVoices.add(SOUND_POSTCARDS[0].id)
    j.bestRegatta = 44
    expect(talk(j, '波波').text).toContain('白帆')
    expect(talk(j, '小浪').text).toContain('海拱')
    expect(talk(j, '阿澈').text).toContain('白帆')
    j.bestRegatta = 0
    j.bestSkyglide = 39
    expect(talk(j, '波波').text).toContain('云海')
    expect(talk(j, '小浪').text).toContain('滑翔')
    j.bestRegatta = 44
    expect(talk(j, '阿澈').text).toContain('云海')
    expect(talk(j, '小浪').text).toContain('两场')
    expect(talk(j, '璃音').text).toContain('十二道夏声')
    expect(talk(j, '花音').text).toContain('八种生灵')
    expect(talk(j, '团子').text).toContain('三花猫那页')
    expect(replies(j).map(n => n.name)).toEqual(['璃音'])
    Object.assign(j.quests, { homecoming: true, liyinChimes: true, flowersPressed: true, luckyShell: true })
    expect(talk(j, '阿澈').text).toMatch(/铃声.*云海/)
    const letters = replies(j)
    expect(letters.map(n => n.name)).toEqual(['璃音', '团子', '花音'])
    expect(letters.map(n => n.text).join('')).toMatch(/十二道夏声.*爪印.*凤蝶/)
  })
})

describe('Resident attention and paper tags', () => {
  it('aims the keeper toward the scope, changes shifts and hides distant tags', () => {
    const tags: HTMLSpanElement[] = []
    vi.stubGlobal('document', { createElement: () => ({ style: {} }), getElementById: () => ({
      append: (tag: HTMLSpanElement) => tags.push(tag),
    }) })
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 1.6, .1, 150)
    const update = islanders(scene), site = residentSites.五郎
    const p = new PlayerPhysics({ ...site, x: site.x + 14 })
    camera.position.set(site.x, site.y + 2, site.z + 6)
    camera.lookAt(site.x, site.y + 1, site.z)
    update(p, 2, camera, site, false)
    const scope = new THREE.Vector3(islandStops.scope.x - site.x, 0, islandStops.scope.z - site.z).normalize()
    expect(scene.getObjectByName('Goro')!.getWorldDirection(new THREE.Vector3()).dot(scope)).toBeGreaterThan(.99)
    expect(tags.every(tag => tag.hidden)).toBe(true)
    p.x = site.x + 6
    update(p, 3, camera, site, false)
    const visible = tags.filter(tag => !tag.hidden)
    expect(visible.length).toBeGreaterThan(0)
    expect(visible.length).toBeLessThanOrEqual(2)
    expect(Number(visible[0].style.opacity)).toBeLessThan(1)
    camera.rotateY(Math.PI)
    update(p, 4, camera, site, false)
    expect(tags.every(tag => tag.hidden)).toBe(true)
    daylight.reset('night')
    expect(residentMood('松伯')).toContain('夜航灯')
    expect(residentMood('波波')).toContain('夜潮')
    daylight.reset('dawn')
    expect(residentMood('茶婶')).toContain('朝雾')
  })
})

function mixer() {
  const backend = createAudioBackend()
  vi.stubGlobal('window', { AudioContext: backend.Audio })
  const sound = new Soundscape()
  sound.unlock({ muted: false, volume: 1 })
  return { ...backend, sound }
}

describe('Diegetic field recordings and mixer', () => {
  it('connects a live expedition to the effects bus once, releases ringing glass and respects an installed hook', () => {
    const { sound, oscillators } = mixer()
    const j = new Expedition(new PlayerPhysics(islandStops.chimes))
    sound.unlock(j)
    const bound = j.hooks.corridorChime
    sound.unlock(j)
    expect(j.hooks.corridorChime).toBe(bound)
    j.collect()
    expect(sound.scheduled).toBeGreaterThan(0)
    expect(oscillators[0].frequency.setValueAtTime).toHaveBeenCalledWith(midiToHz(81), 1)
    sound.end(true)
    expect(oscillators.every(o => !o.outputs.length && !o.onended)).toBe(true)
    const custom = vi.fn()
    j.hooks.corridorChime = custom
    sound.unlock(j)
    expect(j.hooks.corridorChime).toBe(custom)
  })
  it('plays five distinct corridor strikes and a softer, longer answer on the last pane', () => {
    const { sound, audio, oscillators, gains } = mixer()
    const bus = sound.sfxBus, p = new PlayerPhysics(islandStops.chimes), j = new Expedition(p)
    ringCorridorChime(undefined, 0)
    ringCorridorChime(null, 3)
    for (const index of [-1, .5, 5, NaN]) ringCorridorChime(bus, index)
    expect(oscillators).toHaveLength(0)
    const notes: { index: number; echo: boolean; level: number; decay: number }[] = []
    j.hooks.corridorChime = (index, echo) => {
      const i = oscillators.length, g = gains.length
      ringCorridorChime(bus, index, echo)
      const tone = oscillators[i]
      expect(tone.frequency.setValueAtTime).toHaveBeenCalledWith(midiToHz([76, 79, 81, 84, 86][index]), audio.currentTime)
      expect(oscillators.length - i).toBeGreaterThan(1)
      expect(gains.slice(g).every(env => env.outputs.includes(bus))).toBe(true)
      notes.push({ index, echo, level: gains[g].gain.linearRampToValueAtTime.mock.calls[0][0],
        decay: tone.stop.mock.calls[0][0]! - audio.currentTime })
    }
    for (const dx of [-3, -1.5, 0, 1.5, 3, 5.6]) {
      p.x = islandStops.chimes.x + dx
      j.collect()
      audio.advance(audio.currentTime + .24)
    }
    expect(notes.map(n => n.index)).toEqual([0, 1, 2, 3, 4])
    for (let i = 0; i < 2 / STEP; i++) {
      audio.advance(audio.currentTime + STEP)
      j.collect()
    }
    expect(notes.map(n => n.echo)).toEqual([false, false, false, false, false, true])
    expect(notes[5].index).toBe(4)
    expect(notes[5].level).toBeLessThan(notes[4].level)
    expect(notes[5].decay).toBeGreaterThan(notes[4].decay)
    audio.advance(audio.currentTime + 3)
    expect(oscillators.every(o => !o.onended && !o.outputs.length)).toBe(true)
  })
  it.each(['ring', 'fruit'] as const)('keeps the %s attacks in the audible chord and retains three sine partials each', kind => {
    const { sound, audio, oscillators } = mixer()
    const harmony = vi.spyOn(GhibliComposer.prototype, 'getHarmonyAt')
      .mockImplementation((at = 0) => ({ rootMidi: at < 1.1 ? 48 : 50, scaleOffsets: [0, 4, 7] }))
    try {
      sound.cue(kind)
      const count = kind === 'ring' ? 3 : 5
      expect(oscillators).toHaveLength(count * 3)
      let last = 0
      for (let i = 0; i < count; i++) {
        const [hz, at] = oscillators[3 * i].frequency.setValueAtTime.mock.calls[0]
        expect(at).toBeCloseTo(audio.currentTime + i * .073)
        expect(harmony).toHaveBeenCalledWith(at)
        expect(hz).toBeGreaterThan(last)
        const midi = Math.round(69 + 12 * Math.log2(hz / 440))
        expect([0, 4, 7]).toContain((midi - (at < 1.1 ? 48 : 50)) % 12)
        last = hz
      }
      expect(oscillators.every(o => Reflect.get(o, 'type') === 'sine')).toBe(true)
    } finally {
      harmony.mockRestore()
      sound.end(true)
    }
  })
  it.each(['wing_open', 'land_heavy', 'water_splash', 'flare_pull', 'sea_skim', 'thermal_enter', 'lotus_bounce'] as const)(
    'limits %s on the audio clock, not by frame count or event identity', kind => {
      const { sound, audio } = mixer()
      const cue = { kind, x: 1, y: 4, z: 2, intensity: .72 }
      sound.playMotionCue(cue)
      const first = sound.scheduled
      expect(first).toBeGreaterThan(0)
      audio.currentTime += .219
      sound.playMotionCue({ ...cue })
      expect(sound.scheduled).toBe(first)
      audio.currentTime += .2
      sound.playMotionCue({ ...cue })
      expect(sound.scheduled).toBe(first * 2)
      sound.end(true)
      expect(sound.scheduled).toBe(0)
    })
  it('retains takeoff, flare and impact audio after the renderer consumes the particles', () => {
    const { sound } = mixer(), play = vi.spyOn(sound, 'playMotionCue')
    const listen = (p: PlayerPhysics, kind: string) => {
      expect(events(p)).toContain(kind)
      sound.update(p, false, 1)
      sound.update(p, false, 1.1)
      expect(play).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind }))
      play.mockClear()
    }
    const p = wing(400, 100, 380)
    p.openGlide(18)
    listen(p, 'wing_open')
    advance(p, STEP, { pull: true })
    listen(p, 'flare_pull')
    for (const bed of [-2, 2]) {
      const fall = new PlayerPhysics({ x: 400, z: 380, y: Math.max(0, bed) + .075 }, () => bed)
      fall.vy = -11
      fall.step(STEP, idle())
      listen(fall, bed < 0 ? 'water_splash' : 'land_heavy')
    }
    sound.end(true)
  })
  it('changes harmonic context at the audible downbeat, including an inverted chord', () => {
    const { audio, sound } = mixer()
    const composer = new GhibliComposer(audio as unknown as AudioContext, sound.sfxBus!)
    composer.setContextState({ island: 'east' })
    const downbeat = 1.012 + 6 * 30 / 108
    for (let t = 1; t < downbeat - .04; t += .05) {
      audio.advance(t)
      composer.tick()
    }
    expect(composer.getHarmonyAt().rootMidi % 12).toBe(2)
    expect(composer.getHarmonyAt(downbeat + .001).rootMidi % 12).toBe(7)
    expect(composer.getHarmonyAt(downbeat + .001).scaleOffsets).toEqual([0, 4, 7, 9])
    composer.stopAll()
  })
  it('routes all collected voices through the foreground ensemble at the four phase times', () => {
    const { sound, audio, oscillators, buffers } = mixer()
    const ids = new Set(SOUND_POSTCARDS.map(spec => spec.id))
    expect(SUMMIT_VOICE_PHASES.flatMap(p => p.voiceIds).sort()).toEqual([...ids].sort())
    sound.perform(true, 1)
    const baseline = sound.ensembleVoices
    sound.end()
    const first = oscillators.length
    sound.perform(true, 1, ids)
    expect(sound.ensembleVoices).toBeGreaterThan(baseline + 12)
    expect(sound.ensembleVoices).toBe(sound.scheduled)
    for (const phase of SUMMIT_VOICE_PHASES) phase.voiceIds.forEach((id, i) => {
      const spec = SOUND_POSTCARDS.find(s => s.id === id)!
      const start = audio.currentTime + phase.startSec + i * .24
      for (const note of spec.notes) expect(oscillators.slice(first).some(o =>
        o.frequency.setValueAtTime.mock.calls.some(([hz, at]) => hz === midiToHz(note) && at >= start && at < start + 2))).toBe(true)
    })
    sound.end(true)
    expect([...oscillators, ...buffers].every(v => !v.outputs.length && !v.onended)).toBe(true)
    stubCanvas()
    const scene = new THREE.Scene(), celebrate = festival(scene)
    const show = { full: true, time: 1.9, duration: 13.5, recordedVoices: new Set(['voice-autumn-bell']) }
    const dust = scene.getObjectByName('SummitVoiceMotes')!
    celebrate(0, true, show)
    expect(dust.visible).toBe(false)
    celebrate(1, true, { ...show, time: 10.9 })
    expect(dust.visible).toBe(true)
    celebrate(2, true)
    expect(dust.visible).toBe(false)
  })
  it('follows the live album on a legacy two-argument summit call, unless explicitly overridden', () => {
    const { sound } = mixer(), journey = new Expedition(new PlayerPhysics())
    sound.adjust(journey)
    journey.recordedVoices.add('voice-harbor-bell')
    sound.perform(true, 1)
    const withBell = sound.ensembleVoices
    sound.end()
    sound.perform(true, 1, new Set())
    expect(sound.ensembleVoices).toBeLessThan(withBell)
    sound.end(true)
  })
  it('preserves both opening and entering a thermal in one frame, with no replay on unfreeze', () => {
    const { sound } = mixer(), play = vi.spyOn(sound, 'playMotionCue')
    const pos = cloudThermalPosition(CLOUD_THERMAL_ORBITS[0], 27)
    const p = wing(pos.x, 50, pos.z)
    p.openGlide(16)
    advance(p, STEP, { worldSeconds: 27 })
    expect(events(p)).toEqual(['wing_open', 'thermal_enter'])
    sound.update(p, false, 27)
    expect(play.mock.calls.map(([cue]) => cue.kind)).toEqual(['wing_open', 'thermal_enter'])
    p.openGlide(16)
    sound.update(p, true, 27, { menu: true })
    sound.update(p, false, 28)
    expect(play).toHaveBeenCalledTimes(2)
    sound.end(true)
  })
  it('plays motion accents once even after the particle queue has been drained', () => {
    const { sound, oscillators } = mixer()
    const p = wing(400, 1, 380, 22)
    advance(p, STEP)
    const [cue] = p.drainMotionCues()
    const play = vi.spyOn(sound, 'playMotionCue')
    sound.update(p, false, 1)
    sound.update(p, false, 1.01)
    expect(play).toHaveBeenCalledExactlyOnceWith(cue)
    const count = oscillators.length
    sound.playMotionCue({ ...cue, kind: 'thermal_enter' })
    sound.playMotionCue({ ...cue, kind: 'lotus_bounce' })
    expect(oscillators.length).toBe(count + 5)
    sound.end(true)
  })
  it.each(SOUND_POSTCARDS)('plays every pitch of $timbre, tails included, within three seconds', spec => {
    const { sound, audio, oscillators, buffers } = mixer()
    sound.playSoundPostcard(spec)
    const pitches = oscillators.flatMap(o => o.frequency.setValueAtTime.mock.calls.map(([hz]) => hz))
    for (const note of spec.notes) expect(pitches).toContain(midiToHz(note))
    const sources = [...buffers, ...oscillators]
    const duration = Math.max(...sources.map(v => v.stop.mock.lastCall?.[0] ?? Infinity)) - audio.currentTime
    expect(duration).toBeGreaterThanOrEqual(2.2)
    expect(duration).toBeLessThanOrEqual(3)
    audio.advance(4.01)
    expect(sound.scheduled).toBe(0)
    expect(sources.every(v => !v.onended && !v.outputs.length)).toBe(true)
  })
  it('routes guiding wind to UI and ambience and releases all pending sounds on background', () => {
    const { sound, buffers, gains, oscillators } = mixer()
    const cue = vi.spyOn(sound, 'cue')
    sound.playGuidingWind()
    expect(cue).not.toHaveBeenCalled()
    expect(oscillators).toHaveLength(6)
    expect(buffers).toHaveLength(1)
    expect(gains.filter(g => g.outputs.includes(gains[5]))).toHaveLength(6)
    expect(gains.filter(g => g.outputs.includes(gains[2]))).toHaveLength(1)
    sound.playSoundPostcard(SOUND_POSTCARDS[9])
    sound.background()
    sound.playGuidingWind()
    sound.playSoundPostcard(SOUND_POSTCARDS[0])
    expect(sound.scheduled).toBe(0)
    expect([...oscillators, ...buffers].every(s => !s.onended && !s.outputs.length)).toBe(true)
  })
  it('combines independent channel trims with dialogue and restores unity defaults', () => {
    const { sound, gains } = mixer()
    const p = new PlayerPhysics()
    const settings = { muted: false, volume: .7, musicVolume: .5, ambientVolume: .25, sfxVolume: 0 }
    sound.adjust(settings)
    const level = (i: number) => gains[i].gain.setTargetAtTime.mock.lastCall?.[0]
    expect([level(1), level(2), level(3), level(4), level(5), level(6), level(7)]).toEqual([.36, .25, 0, 0, 0, .5, .7])
    sound.update(p, false, 0, { speaking: true })
    expect(level(1)).toBe(.36 * 10 ** (-4.5 / 20))
    expect(level(2)).toBe(.25 * 10 ** (-2 / 20))
    sound.adjust({ muted: false, volume: .7 })
    expect(level(1)).toBe(.72 * 10 ** (-4.5 / 20))
    expect(level(2)).toBe(10 ** (-2 / 20))
    sound.update(p, false, 1)
    expect([level(1), level(2), level(3)]).toEqual([.72, 1, 1])
    sound.end(true)
  })
  it('retunes a single wing stream with speed, skimming, thermal lift and flare', () => {
    const { sound, filters, buffers } = mixer(), p = wing(400, 50, 380)
    sound.update(p, false, 0)
    const wingFilter = filters.at(-2)!, frequency = () => wingFilter.frequency.setTargetAtTime.mock.lastCall![0]
    const low = frequency()
    p.speed = 22
    sound.update(p, false, .2)
    const fast = frequency()
    expect(fast).toBeGreaterThan(low)
    p.seaSkimming = true
    sound.update(p, false, .4)
    expect(frequency()).toBeGreaterThan(fast)
    p.seaSkimming = false
    p.inThermal = true
    sound.update(p, false, .6)
    expect(frequency()).toBeLessThan(fast)
    p.inThermal = false
    p.flaring = true
    sound.update(p, false, .8)
    expect(frequency()).toBeLessThan(fast * .8)
    expect(buffers.filter(b => b.loop && !b.stop.mock.calls.length)).toHaveLength(4)
    sound.end(true)
  })
})
