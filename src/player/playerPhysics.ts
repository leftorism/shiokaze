import { breakwater, buildings, clamp, creekFlowAt, DECK, distance, docks, effectiveWaterAt, flowers, FOG_LINE, homewardRings, inWarmth, islandAt, lanterns, onsenSource,
  islandIds, nookShelves, residentSites, starSprings, templeBays, templeScale,
  ground, obstructed, overArch, pushOut, safeFooting, slideAlongObstacle, smooth, spawn, steps, stoneSurface, walkingSurface,
  seaArch, waterSurfaceAt, winds, windSites, type Point, type Position } from '../world/archipelagoV2'
import { daylight } from '../world/daylightMoods'
import { inThermalExclusionLane, sampleCloudThermal } from '../game/v26Contracts'
import { LOTUS_BOUNCE_SITES, type MotionCueEvent, type NaturalLawId } from '../game/v25Contracts'
import { CHIME_BOOST_CONFIG, CONTINENTS_V3, inWinterFrostZone, MIRROR_CAUSEWAY, queryElevatedCeiling, queryElevatedSurface,
  queryMirrorCausewayDeck, queryMirrorCausewayWater, RESONANCE_CHIME_RINGS, sampleSkyKoiPose,
  SKY_ISLANDS_V3, SKY_KOI_ORBITS, SLOPE_SURF_CONFIG, SPRING_TUTORIAL_BEATS, WORLD_LIMIT } from '../game/v30Contracts'
import { BoatController, boatDeck, cameraAxes, heading } from './boatController'

export const COYOTE = .13, BUFFER = .12, HOLD = .245, STEP = 1 / 120
/** Travel along the face between successive holds of the same forepaw. */
export const CLIMB_STRIDE = 1.15
const climbSpeed = 4.6
const walkGrade = 1.06, gentleGrade = .95
const gripReach = .32, lipHeight = .14
const swimDepth = .48
const planeDuration = .35
const runSpeed = 9.6
const bodyHeight = 1.55
const fluteRadius = SPRING_TUTORIAL_BEATS.find(beat => beat.id === 'flute_windmill')!.triggerRadius
const withinFlute = (p: Position, site: Position) =>
  Math.hypot(p.x - site.x, p.y - site.y, p.z - site.z) <= fluteRadius
const probeTurns = [14, -14, 26, -26].map(deg => deg * Math.PI / 180)

// A ridge can rise over 100 m in the last 20 m. Propagate its clearance
// backwards along the centreline at a grade the current can actually climb.
function windCorridor(wind: typeof winds[number]) {
  const length = distance(wind, wind.to)
  const dx = (wind.to.x - wind.x) / length, dz = (wind.to.z - wind.z) / length
  const endY = 'y' in wind.to ? wind.to.y : walkingSurface(wind.to.x, wind.to.z)
  const count = Math.ceil(length / 6), interval = length / count
  const heights = new Float64Array(count + 1)
  for (let i = count; i >= 0; i--) {
    const run = interval * i
    heights[i] = Math.max(wind.y + (endY - wind.y) * i / count,
      walkingSurface(wind.x + dx * run, wind.z + dz * run) + 24,
      i === count ? -Infinity : heights[i + 1] - .38 * interval)
  }
  // Ease down the far side too, keeping the pilot in the flow over a cliff.
  for (let i = 1; i <= count; i++) heights[i] = Math.max(heights[i], heights[i - 1] - .14 * interval)
  return { wind, dx, dz, length, interval, heights }
}
const corridors = winds.map(windCorridor)
const raisedCenters = new Set(SKY_ISLANDS_V3.filter(s => nookShelves.some(p =>
  p.x === s.x && p.z === s.z && p.y > s.deckY)).map(s => s.id))

/** Only for supported feet or a validated checkpoint, including the raised shrines. */
export const supportedGardenAt = (p: Position) => SKY_ISLANDS_V3.find(s =>
  p.y >= s.deckY - .65 && p.y <= s.deckY + 19.5 && distance(p, s) <= s.radius + 1.5)

export interface Controls {
  forward: number; right: number; yaw: number; run: boolean; dive?: boolean; pull?: boolean; worldSeconds?: number
  jump: boolean; pressed: boolean; instantSpin?: boolean; interact: boolean; flute: boolean
}
export const idle = (): Controls => ({ forward: 0, right: 0, yaw: 0, run: false, jump: false, pressed: false, interact: false, flute: false })
export type Mode = 'walk' | 'air' | 'glide' | 'climb' | 'swim' | 'boat'
export const near = (player: Position, site: Position, range: number) => distance(player, site) <= range && Math.abs(site.y - player.y) < 3.2

export function lotusSiteAt(site: (typeof LOTUS_BOUNCE_SITES)[number], floor = walkingSurface): Position {
  return { x: site.x, y: Math.max(0, floor(site.x, site.z)), z: site.z }
}

const firefliesActive = () => daylight.mood === 'sunset' || daylight.mood === 'night'
const waterGuides = {
  spring: { x: -1240, z: 320 },
  main: { x: -240, z: 680 },
  autumn: { x: 995, z: 515 },
  winter: { x: -116, z: -886 },
  reef: { x: -60, z: 1320 },
  east: { x: 1145, z: -655 },
}
function nightGuide(at: Position & { yaw: number }): Position | undefined {
  if (!firefliesActive()) return
  let island = islandAt(at.x, at.z)
  if (!island) {
    const dir = heading(at.yaw)
    let best = Infinity
    for (const id of islandIds) {
      const coast = CONTINENTS_V3[id], range = distance(at, coast)
      const gap = range - coast.radius
      if (gap > 95) continue
      const facing = ((coast.x - at.x) * dir.x + (coast.z - at.z) * dir.z) / Math.max(1, range)
      if (gap - .5 * facing < best) { island = id; best = gap - .5 * facing }
    }
  }
  if (!island) return
  const { x, z } = waterGuides[island]
  return { x, z, y: Math.max(.2, walkingSurface(x, z), effectiveWaterAt(x, z) ?? -Infinity) }
}

const { koiSlipstreamRadius: wakeRadius, koiHistorySeconds, koiTailOffsetMeters: tailOffset } = CHIME_BOOST_CONFIG
const wakeSegments = 6
type KoiOrbit = typeof SKY_KOI_ORBITS[number]
type KoiState = 'patrol' | 'invite' | 'escort' | 'wait'
function koiTail(orbit: KoiOrbit, seconds: number) {
  const { x, y, z, vx, vz, yaw, pitch } = sampleSkyKoiPose(orbit, seconds)
  return { x: x - tailOffset * Math.sin(yaw), y: y - tailOffset * Math.sin(pitch), z: z + tailOffset * Math.cos(yaw), vx, vz }
}

function insideWake(at: Position, start: Position, end: Position) {
  const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z
  const px = at.x - start.x, py = at.y - start.y, pz = at.z - start.z
  const along = clamp((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz || 1), 0, 1)
  return Math.hypot(px - along * dx, py - along * dy, pz - along * dz) <= wakeRadius
}

// The old eight walk cylinders sit on a regular circle, including the
// middle of both entrances. Only replace their footprint at the sanctuary.
export function legacyTemplePost(x: number, y: number, z: number) {
  if (y < buildings.tower.y - .25 || y > buildings.tower.y + 10.5) return false
  const u = Math.abs(x - buildings.tower.x), v = Math.abs(z - buildings.tower.z)
  const diagonal = 7.42 / Math.SQRT2
  return (Math.max(u, v) - 7.42) ** 2 + Math.min(u, v) ** 2 <= .8 ** 2 ||
    (u - diagonal) ** 2 + (v - diagonal) ** 2 <= .8 ** 2
}

// The GLB pavilion and the full-size lamp court share the same octagon.
const galleries = [templeScale, 1].flatMap(scale => templeBays.map(([x, z], i) => {
  const [u, v] = templeBays[(i + 1) % templeBays.length]
  const dx = (u - x) * 1.154 * scale, dz = (v - z) * 1.154 * scale
  return { x: x * scale, z: z * scale, dx, dz, lenSq: dx * dx + dz * dz, rail: i % 4 !== 0, outer: scale === 1 }
}))
export function templeBlocked(x: number, y: number, z: number, margin = 0) {
  y -= buildings.tower.y
  if (y < .1 || y > 12) return false
  x -= buildings.tower.x
  z -= buildings.tower.z
  const east = Math.abs(x), south = Math.abs(z)
  // The south gate is on the same deck, 34 m from the bell.
  const gateZ = z - (buildings.gate.z - buildings.tower.z)
  if (Math.abs(gateZ) < 1.1 + margin)
    return (east - 2.62 * 1.55) ** 2 + gateZ ** 2 <= (.84 + margin) ** 2 ||
      (y >= 7.5 && east <= 7.45 + margin)
  const centerSq = x * x + z * z
  if (centerSq > 24 ** 2) return false
  if (Math.abs(south - 14) <= 1.55 + margin) {
    if (y <= 5.2 && (east - 14) ** 2 + (south - 14) ** 2 <= (.88 + margin) ** 2) return true
    if (y <= 3.9 && Math.abs(east - 10.25) <= 2.1 + margin && Math.abs(south - 14) <= 1.2 + margin) return true
    // Low branches reach in past the pot. The chime hangs from the crossbar.
    if (y >= 1.7 && y <= 4.3 && east >= 6.8 - margin && east <= 13.2 + margin) return true
    return y > 3.6 && y < 4.9 && east >= 11.8 - margin && east <= 14 + margin && Math.abs(south - 14) < .42 + margin
  }
  if (centerSq > 10 ** 2) return false
  if (y >= 3.25 && y <= 11.1 && east <= 5.6 && south <= 5.05) return true
  // Allow for the swinging bell lip (3 m below the pivot, up to .077 rad).
  if (y <= 4.1 && centerSq < (1.77 + margin) ** 2) return true
  for (const b of galleries) {
    if (y <= (b.outer ? 3.25 : 4.25) && (x - b.x) ** 2 + (z - b.z) ** 2 <= ((b.outer ? .88 : .4) + margin) ** 2) return true
    if (!b.rail || y > (b.outer ? 1.75 : 1.09)) continue
    const u = x - b.x * 1.154, v = z - b.z * 1.154
    const t = clamp((u * b.dx + v * b.dz) / b.lenSq, 0, 1)
    const width = b.outer ? .29 : .19
    if ((u - t * b.dx) ** 2 + (v - t * b.dz) ** 2 <= (width + margin) ** 2) return true
  }
  return false
}

// The player's head cannot be framed from any angle if it is inside a
// stone rail. Resolve the nearest clear tread, also respecting world posts.
function templeExit(x: number, y: number, z: number) {
  if (y < buildings.tower.y - .1 || y > buildings.tower.y + 1.18) return
  const height = Math.min(y + .92, buildings.tower.y + 1.5)
  const occupied = (px: number, pz: number) => templeBlocked(px, height, pz, .24) ||
    (!legacyTemplePost(px, y, pz) && obstructed(px, y, pz))
  if (!occupied(x, z)) return
  // Select the nearest face, not the first open direction. A biased normal
  // can send an approaching walker along the entire outside of the gallery.
  let best = 2.5, exit
  for (let i = 0; i < 24; i++) {
    const nx = Math.cos(i * Math.PI / 12), nz = Math.sin(i * Math.PI / 12)
    const blocked = (d: number) => occupied(x + d * nx, z + d * nz)
    let hi = Math.min(.08, best), lo = 0
    while (hi < best && blocked(hi)) { lo = hi; hi = Math.min(best, hi * 2) }
    if (blocked(hi)) continue
    for (let j = 0; j < 10; j++) {
      const mid = (lo + hi) / 2
      if (blocked(mid)) lo = mid
      else hi = mid
    }
    if (hi >= best) continue
    const tx = x + (hi + .0001) * nx, tz = z + (hi + .0001) * nz
    best = hi
    exit = { x: tx, z: tz, nx, nz }
  }
  return exit
}

export class PlayerPhysics {
  x: number = spawn.x
  y: number = spawn.y
  z: number = spawn.z
  yaw: number = spawn.yaw
  prevX = this.x
  prevY = this.y
  prevZ = this.z
  prevYaw = this.yaw
  poseVersion = 0
  vx = 0
  vy = 0
  vz = 0
  mode: Mode = 'walk'
  waterY = 0
  simTime = 0
  surfing = false
  private surfGrace = 0
  private skiLaunch = 0
  resonanceBoostTimer = 0
  resonanceTargetSpeed = 0
  lastResonanceMidi = 0
  readonly passedRings = new Set<string>()
  lastPassedRingId = ''
  koiDrafting = false
  koiEscortSeconds = 0
  private koiCoDirTimer = 0
  koiCompanionState: KoiState = 'patrol'
  koiCompanionId?: KoiOrbit['id']
  private koiWarmth = 0
  // Preserve the path already flown when the lead fish changes speed.
  private readonly koiClocks = new Map<KoiOrbit['id'], { time: number; offset: number; rate: number }[]>(
    SKY_KOI_ORBITS.map(orbit => [orbit.id, [{ time: 0, offset: 0, rate: 1 }]]))
  private koiSpeed = 0
  private resonanceLift = 0
  private resonanceCoast = false
  private readonly ringCooldowns = new Map<string, number>()
  private frosted = false
  inThermal = false
  seaSkimming = false
  ridgeDraft = false
  private inArch = false
  private skimGrace = 0
  private skimReserve = 0
  private hydroplane = 0
  readonly lotusAwakenedAt = new Map<string, number>()
  discoveredLaw: NaturalLawId | null = null
  fireflyGuide?: Position
  private cues: MotionCueEvent[] = []
  // Several physics ticks can precede the next audio frame. Retain one
  // attack per kind independently of the renderer's particle queue.
  private acousticCues: MotionCueEvent[] = []
  get lastAcousticCue() { return this.acousticCues.at(-1) }
  private skimCooldown = 0
  private homewardLeg = 0
  private lotusContact?: string
  private diving = false
  flaring = false
  private flareClimb = false
  private apexTime = 0
  capacity = 1
  fluff = 1
  tools = { sailboat: false, fishingRod: false, hagoita: false, reedFlute: false }
  dew = 0
  warmShield = 0
  spin = 0
  speed = 0
  glideDistance = 0
  held = 0
  coyote = 0
  buffer = 0
  pendingSpin = false
  song = 0
  songAt: Position = { ...spawn }
  draft = ''
  lastFlower = ''
  boat = new BoatController()
  private followedBoatStep = -1
  awake = new Set<string>(starSprings.map(site => site.id))
  private coast = 0
  readonly wallNormal = { nx: 0, nz: 0 }
  readonly prevWallNormal = { nx: 0, nz: 0 }
  /** Horizontal distance into the wall at foot level, and run per metre of rise. */
  wallContactOffset = 0
  prevWallContactOffset = 0
  wallRun = 0
  prevWallRun = 0
  climbPhase = 0
  prevClimbPhase = 0
  private pullClock = 0
  private climbStick = 0
  readonly mantleContact = { x: 0, y: Infinity, z: 0 }
  get mantleRemaining() { return this.mantle }
  private steepEscapeAvailable = true
  millBoost = false
  grounded = 0
  private checkpoint: Position = { x: spawn.x, y: spawn.y, z: spawn.z }
  get lastSafePosition() { return this.checkpoint }
  set lastSafePosition(at: Position) {
    let { x, y, z } = at
    const deck = queryMirrorCausewayDeck(x, z)
    if (deck !== undefined && Math.abs(y - deck) < .05) {
      const road = MIRROR_CAUSEWAY, gate = road.torii, margin = .45
      const gap = Math.abs(z - gate.z), inChannel = gap <= gate.channelHalfWidthZ
      if (!inChannel && Math.abs(x - road.x) <= road.halfWidth) {
        x = clamp(x, road.x - road.halfWidth + margin, road.x + road.halfWidth - margin)
        z = clamp(z, road.zStart + margin, road.zEnd - margin)
        if (gap < gate.channelHalfWidthZ + margin) z = gate.z + Math.sign(z - gate.z) * (gate.channelHalfWidthZ + margin)
      } else if (!safeFooting(x, deck, z)) {
        const scale = inChannel ? 1.45 : 1
        const inset = inChannel ? Math.min(gap, gate.channelHalfWidthZ - margin) : Math.max(gap, gate.channelHalfWidthZ + margin)
        z = gate.z + Math.sign(z - gate.z) * inset
        const offset = inset * scale
        const radial = clamp(Math.hypot(x - gate.x, offset), gate.bypassInnerRadiusX + margin * scale, gate.bypassOuterRadiusX - margin * scale)
        x = gate.x + Math.sign(x - gate.x) * Math.sqrt(Math.max(0, radial ** 2 - offset ** 2))
      }
      y = queryMirrorCausewayDeck(x, z) ?? deck
    }
    if (this.floor === walkingSurface && (Math.abs(this.support(x, z, y) - y) > .05 || !safeFooting(x, y, z))) return
    this.checkpoint.x = x
    this.checkpoint.y = y
    this.checkpoint.z = z
  }
  private wingGrace = 0
  private autoGlide = false
  private foldedWings = false
  private landingAssist = false
  private skyLandingIntentTimer = 0
  private skyLandingTargetId = ''
  private approach?: Point
  private mantle = 0
  private mantleTurn = 0
  private activeResidents: Position[] = Object.values(residentSites)

  get currentResidents(): readonly Position[] { return this.activeResidents }

  setResidents(sites: readonly Position[]): void {
    this.activeResidents = sites.map(({ x, y, z }) => ({ x, y, z }))
    if (this.floor === walkingSurface && !this.riding && this.separateResidents()) this.snapPrevPose()
  }

  constructor(at: Position & { yaw?: number } = spawn, readonly floor = walkingSurface) {
    this.teleport(at)
    if (this.mode === 'walk' && this.gentle(this.x, this.z) && this.canCheckpoint(this.support(this.x, this.z)))
      this.lastSafePosition = this
  }

  private capturePrevPose() {
    this.prevX = this.x
    this.prevY = this.y
    this.prevZ = this.z
    this.prevYaw = this.yaw
    this.prevClimbPhase = this.climbPhase
    this.prevWallContactOffset = this.wallContactOffset
    this.prevWallRun = this.wallRun
    this.prevWallNormal.nx = this.wallNormal.nx
    this.prevWallNormal.nz = this.wallNormal.nz
  }

  /** Call after any out-of-step placement (including save restoration and cutscene exits). */
  snapPrevPose() {
    this.capturePrevPose()
    this.boat.snapPrevPose()
    this.poseVersion++
  }

  teleport(at: Position & { yaw?: number }) {
    for (const site of starSprings) this.awake.add(site.id)
    this.x = at.x
    this.y = at.y
    this.z = at.z
    this.yaw = at.yaw ?? this.yaw
    this.vx = this.vy = this.vz = this.speed = this.grounded = 0
    this.boat.underway = false
    this.surfing = this.frosted = false
    this.surfGrace = this.skimCooldown = 0
    this.fireflyGuide = undefined
    this.clearSkyWind()
    this.clearFlight()
    this.cancelInput()
    this.draft = ''
    this.wingGrace = this.coast = this.coyote = this.mantle = 0
    this.autoGlide = false
    this.approach = undefined
    this.waterY = this.waterLevel(at.x, at.z)
    const bed = this.support(at.x, at.z, at.y)
    if (this.waterY - bed >= swimDepth && at.y <= this.waterY + .04) {
      this.mode = 'swim'
      this.y = this.waterY
    } else this.mode = at.y > Math.max(0, bed) + .06 ? 'air' : 'walk'
    if (this.floor === walkingSurface) {
      const exit = templeExit(this.x, this.y, this.z)
      if (exit) { this.x = exit.x; this.z = exit.z }
    }
    if (!this.riding && this.floor === walkingSurface) this.separateResidents()
    this.resetRelayAtRest()
    this.snapPrevPose()
  }

  // The world sampler covers the sea and horizontal pools. The connecting
  // stream ribbons have a sloping surface, never a water plane over a bridge.
  private waterLevel(x: number, z: number) {
    const film = queryMirrorCausewayWater(x, z)
    if (film !== undefined) return film
    if (this.floor !== walkingSurface) return waterSurfaceAt(x, z) ?? 0
    return effectiveWaterAt(x, z) ?? 0
  }

  get available() { return Math.max(0, this.capacity - Math.floor(this.dew)) }
  get riding() { return this.boat.underway }
  get shadowY() { return this.riding ? boatDeck : this.mode === 'swim' ? this.waterY : Math.max(0, this.support(this.x, this.z, this.y)) }

  get settled() { return this.mode === 'walk' && this.grounded >= .1 && Math.abs(this.vy) < .01 }

  private cue(kind: MotionCueEvent['kind'], intensity = 1) {
    if (this.cues.length === 24) this.cues.shift()
    const cue = { kind, x: this.x, y: this.y, z: this.z, intensity: clamp(intensity, 0, 1) }
    this.cues.push(cue)
    if (kind === 'sea_skim' || kind === 'thermal_enter' || kind === 'lotus_bounce' ||
      kind === 'wing_open' || kind === 'land_heavy' || kind === 'water_splash' || kind === 'flare_pull') {
      const old = this.acousticCues.findIndex(event => event.kind === kind)
      if (old !== -1) this.acousticCues.splice(old, 1)
      this.acousticCues.push(cue)
    }
  }

  drainAcousticCues(): MotionCueEvent[] {
    return this.acousticCues.splice(0)
  }

  drainMotionCues(): MotionCueEvent[] {
    return this.cues.splice(0)
  }

  /** Convert world seconds (including historical wake samples) to this fish's orbit seconds. */
  koiTimeAt(orbit: KoiOrbit, seconds = this.simTime) {
    const clock = this.koiClocks.get(orbit.id)!
    let index = clock.length - 1
    while (index > 0 && seconds < clock[index].time) index--
    const { time, offset, rate } = clock[index]
    return seconds + offset + (seconds - time) * (rate - 1)
  }

  private companion(state: KoiState, fish?: KoiOrbit) {
    if (this.koiCompanionState === state && this.koiCompanionId === fish?.id) return
    this.koiCompanionState = state
    this.koiCompanionId = fish?.id
    for (const orbit of SKY_KOI_ORBITS) {
      const clock = this.koiClocks.get(orbit.id)!
      const rate = fish === orbit && (state === 'invite' || state === 'wait') ? .62 : 1
      if (rate === clock.at(-1)!.rate) continue
      const offset = this.koiTimeAt(orbit) - this.simTime
      clock.push({ time: this.simTime, offset, rate })
      while (clock.length > 1 && clock[1].time < this.simTime - koiHistorySeconds) clock.shift()
    }
  }

  private clearSkyWind() {
    this.companion('patrol')
    this.koiCoDirTimer = this.skyLandingIntentTimer = 0
    this.skyLandingTargetId = ''
    this.foldedWings = this.landingAssist = false
    this.koiDrafting = this.resonanceCoast = false
    this.resonanceBoostTimer = this.resonanceTargetSpeed = this.resonanceLift = this.skiLaunch = 0
  }

  private forgetRing(id: string) {
    if (!this.passedRings.delete(id)) return
    this.ringCooldowns.delete(id)
    if (this.lastPassedRingId === id) this.lastPassedRingId = ''
  }

  // Each spring owns its outgoing hoop. Keep the incoming leg and all earlier ones.
  private resetGardenRelay(index: number) {
    if (index < 0) return
    for (let i = index; i < starSprings.length; i++) this.forgetRing(starSprings[i].ring.id)
  }

  private resetRelayAtRest() {
    if (!this.passedRings.size || !(this.mode === 'walk' || this.mode === 'swim' || this.riding)) return
    if (this.y < 185) {
      for (const ring of RESONANCE_CHIME_RINGS) {
        if (ring.corridor === 'winter_ascent' || ring.corridor === 'sky_sanctuary') this.forgetRing(ring.id)
      }
    } else if (this.mode === 'walk') {
      const garden = supportedGardenAt(this)
      if (garden) this.resetGardenRelay(SKY_ISLANDS_V3.indexOf(garden))
    }
  }

  /** Test the actual, collision-resolved flight segment against each oriented hoop. */
  private sampleSkyWind(dt: number) {
    const dx = this.x - this.prevX, dy = this.y - this.prevY, dz = this.z - this.prevZ
    for (const ring of RESONANCE_CHIME_RINGS) {
      const radius = ring.radius + CHIME_BOOST_CONFIG.ringHitRadiusPadding
      const x = this.prevX - ring.x, y = this.prevY + bodyHeight / 2 - ring.y, z = this.prevZ - ring.z
      if (Math.abs(x) > radius + Math.abs(dx) || Math.abs(y) > radius + Math.abs(dy) ||
          Math.abs(z) > radius + Math.abs(dz) || this.simTime < (this.ringCooldowns.get(ring.id) ?? -Infinity)) continue
      const normal = heading(ring.yaw)
      const from = x * normal.x + z * normal.z, along = dx * normal.x + dz * normal.z
      if (!along || from * (from + along) > 0) continue
      const t = clamp(-from / along, 0, 1)
      if (Math.hypot(x + t * dx, y + t * dy, z + t * dz) > radius) continue
      this.ringCooldowns.set(ring.id, this.simTime + 1.8)
      this.passedRings.add(ring.id)
      this.lastPassedRingId = ring.id
      this.fluff = Math.min(this.available, this.fluff + CHIME_BOOST_CONFIG.staminaRefill)
      this.resonanceBoostTimer = CHIME_BOOST_CONFIG.boostHoldSeconds
      this.resonanceTargetSpeed = ring.boostSpeed
      // The bay routes are level or descending. Keep their initial lift impulse
      // but level off during the speed hold so the next hoop stays in reach.
      this.resonanceLift = ring.corridor === 'spring_bay' ? 0 : ring.boostVy
      this.resonanceCoast = ring.corridor === 'winter_ascent' || ring.corridor === 'sky_sanctuary'
      this.vy = Math.max(this.vy, ring.boostVy)
      this.lastResonanceMidi = ring.midiNote
    }

    const previousWake = this.koiDrafting ? this.koiCompanionId : undefined
    const continuous = this.koiCoDirTimer
    this.koiCoDirTimer = 0
    this.koiDrafting = false
    for (const orbit of SKY_KOI_ORBITS) {
      if (Math.abs(this.y - orbit.baseY) > orbit.ampY + 40) continue
      const now = this.koiTimeAt(orbit)
      let start = koiTail(orbit, now)
      if (distance(this, start) > 90) continue
      for (let segment = 1; segment <= wakeSegments; segment++) {
        const time = this.simTime - koiHistorySeconds * segment / wakeSegments
        const end = koiTail(orbit, this.koiTimeAt(orbit, time))
        if (insideWake(this, start, end)) {
          this.koiDrafting = true
          const speed = Math.hypot(start.vx, start.vz)
          const cosine = (Math.sin(this.yaw) * start.vx - Math.cos(this.yaw) * start.vz) / speed
          if (cosine > .35) this.koiCoDirTimer = (previousWake === orbit.id ? continuous : 0) + dt
          if (this.koiCoDirTimer >= .4 - 1e-9) {
            this.companion('escort', orbit)
            this.koiEscortSeconds += dt
          } else this.companion('patrol', orbit)
          this.koiSpeed = clamp(speed + 2, 14.5, CHIME_BOOST_CONFIG.koiTargetSpeed)
          this.fluff = Math.min(this.available, this.fluff + .9 * dt)
          return
        }
        start = end
      }
      if (this.mode !== 'glide') continue
      const fish = sampleSkyKoiPose(orbit, now)
      const dx = fish.x - this.x, dz = fish.z - this.z
      const gap = Math.hypot(dx, fish.y - this.y, dz)
      const behind = dx * Math.sin(fish.yaw) - dz * Math.cos(fish.yaw)
      const chasing = dx * Math.sin(this.yaw) - dz * Math.cos(this.yaw)
      if (gap >= 14 && gap <= 40 && behind > .5 * gap && chasing > .35 * gap) {
        this.companion(gap > 25 ? 'wait' : 'invite', orbit)
        return
      }
    }
    this.companion('patrol')
  }

  private get windSpeed() {
    return Math.max(this.resonanceTargetSpeed, this.koiDrafting ? this.koiSpeed : 0)
  }

  private get windLift() {
    return Math.max(this.resonanceLift, this.koiDrafting ? CHIME_BOOST_CONFIG.koiLiftVy : 0)
  }

  private clearFlight() {
    this.diving = this.flaring = this.flareClimb = this.seaSkimming = this.inThermal = false
    this.ridgeDraft = this.inArch = false
    this.skimGrace = this.skimReserve = 0
    this.apexTime = this.homewardLeg = 0
  }

  // The drifting eastern column can graze the calibrated descent between
  // beacons one and two. Only shield a pilot who actually flew through a
  // beacon and stayed on its outbound leg. Leaving the corridor restores lift.
  private followingBeacons() {
    const target = homewardRings[this.homewardLeg]
    if (target && Math.hypot(this.x - target.x, this.y + .8 - target.y, this.z - target.z) <= 8.5)
      this.homewardLeg++
    if (!this.homewardLeg) return false
    const a = homewardRings[this.homewardLeg - 1], b = homewardRings[this.homewardLeg] ?? docks[0].bell
    const dx = b.x - a.x, dz = b.z - a.z
    const t = clamp(((this.x - a.x) * dx + (this.z - a.z) * dz) / (dx * dx + dz * dz), 0, 1)
    if (Math.hypot(this.x - a.x - t * dx, this.z - a.z - t * dz) > 16) this.homewardLeg = 0
    return !!this.homewardLeg
  }

  private canCheckpoint(floor: number) {
    return floor > 0 && this.waterY - floor < .35 && Math.abs(this.y - floor) < .35
  }

  // A surface far above the feet cannot act as a stair, shadow receiver or
  // floor. Its walls still collide where the body intersects the actual mesh.
  private support(x: number, z: number, footY = this.y) {
    const deck = queryMirrorCausewayDeck(x, z)
    if (deck !== undefined) return deck
    if (this.floor !== walkingSurface) {
      const elevated = queryElevatedSurface(x, z, footY)
      if (elevated !== undefined) return elevated
    }
    const floor = this.floor(x, z, footY)
    return this.floor === walkingSurface && floor > footY + .18 && floor === stoneSurface(x, z)
      ? ground(x, z, footY) : floor
  }

  cancelInput() {
    this.pendingSpin = false
    this.buffer = this.held = 0
    if (this.mode === 'glide') this.wingGrace = .52
  }

  handOffGlide(landAtPort = false) {
    this.cancelInput()
    this.autoGlide = this.mode === 'glide'
    if (landAtPort && this.autoGlide) this.approach = { x: docks[0].x, z: docks[0].bell.z - 4 }
  }

  flowerLift(site: typeof flowers[number]) {
    return this.millBoost && site === flowers[2] ? 92 : site.lift
  }

  private gentle(x: number, z: number, limit = gentleGrade, r = .09) {
    // A neighbouring boulder's vertical side must not turn a jump from
    // level ground into a downhill escape. Rock faces are slope-tested at the hit.
    const east = this.support(x + r, z), west = this.support(x - r, z)
    const south = this.support(x, z + r), north = this.support(x, z - r)
    if (Math.hypot(east - west, south - north) <= 2 * r * limit + 1e-6) return true
    const center = this.floor(x, z, this.y)
    if (this.floor === walkingSurface && center === stoneSurface(x, z)) return true
    return Math.min(east, west, south, north) < center - 1 &&
      Number(east === center) + Number(west === center) + Number(south === center) + Number(north === center) === 3
  }

  private walkable(x: number, z: number) {
    // The channel has no film. The narrow outer stones do, even where two
    // of the four slope probes already hang over open water.
    if (queryMirrorCausewayWater(x, z) !== undefined) return true
    // A 3 cm seam adds .17 to the grade across the short probe. Confirm a
    // steep reading over a full footfall before treating it as a cliff.
    return this.gentle(x, z, walkGrade) || this.gentle(x, z, walkGrade, .28)
  }

  private separateResidents() {
    if (this.floor !== walkingSurface || this.riding) return
    for (const site of this.activeResidents) {
      const dx = this.x - site.x, dz = this.z - site.z
      if (Math.abs(dx) >= .72 || Math.abs(dz) >= .72 || this.y >= site.y + 1.8 || this.y + bodyHeight <= site.y) continue
      const r = Math.hypot(dx, dz)
      if (r >= .72) continue
      const angle = r > .001 ? Math.atan2(dz, dx) : this.yaw + .35
      for (let i = 0; i < 24; i++) {
        const a = angle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 12
        const nx = Math.cos(a), nz = Math.sin(a)
        // Round outward at large world coordinates. The wider tea-seat exclusion
        // only applies to checkpoints, not to a live, collision-resolved pose.
        const x = site.x + .720001 * nx, z = site.z + .720001 * nz
        const floor = this.support(x, z, site.y)
        if (Math.abs(floor - site.y) > .65 || !this.walkable(x, z) || !safeFooting(x, floor, z, false)) continue
        this.x = x
        this.z = z
        this.waterY = this.waterLevel(x, z)
        if (this.mode === 'walk') this.y = floor
        const inward = Math.min(0, this.vx * nx + this.vz * nz)
        this.vx -= inward * nx
        this.vz -= inward * nz
        return true
      }
    }
  }

  private escapeSlope() {
    const dx = this.floor(this.x - .09, this.z, this.y) - this.floor(this.x + .09, this.z, this.y)
    const dz = this.floor(this.x, this.z - .09, this.y) - this.floor(this.x, this.z + .09, this.y)
    const push = 5 / Math.hypot(dx, dz)
    this.vx = dx * push
    this.vz = dz * push
    this.yaw = Math.atan2(dx, -dz)
    this.vy = 5.4
    this.coast = .25
    this.steepEscapeAvailable = false
  }

  private slideDownhill(x: number, z: number, under: number, stable: boolean, dt: number) {
    const r = .09
    const dx = this.support(x - r, z) - this.support(x + r, z)
    const dz = this.support(x, z - r) - this.support(x, z + r)
    const length = Math.hypot(dx, dz)
    if (length < 1e-6) return
    const nx = dx / length, nz = dz / length
    // Gravity acts only on the incline itself, never on a flat apron at its foot.
    const drop = stable ? 0 : under - this.support(this.x + nx * r, this.z + nz * r)
    const drift = .48 * smooth(.01, r, drop)
    const outward = Math.max(0, drift - this.vx * nx - this.vz * nz)
    return { x: x + outward * nx * dt, z: z + outward * nz * dt, nx, nz, drift }
  }

  private measureWall(move: Point, height: number, stairs: boolean) {
    // Locate the contour ahead, even when both samples at the player are on
    // the flat apron. Two flanking intersections also resolve diagonal steps.
    const ray = (side: number) => {
      const x = this.x + side * move.z, z = this.z - side * move.x
      // Find the first crossing, including narrow convex ledges. A missed
      // probe must never become a fictitious wall at the far end of the ray.
      let lo = -.22, hi = .08
      while (this.floor(x + hi * move.x, z + hi * move.z, this.y) < height) {
        if (hi >= gripReach) return undefined
        lo = hi
        hi += .08
      }
      for (let i = 0; i < 10; i++) {
        const t = (lo + hi) * .5
        if (this.floor(x + t * move.x, z + t * move.z, this.y) >= height) hi = t
        else lo = t
      }
      return hi
    }
    const depth = ray(0)
    if (depth === undefined) return false
    const x = this.x + depth * move.x, z = this.z + depth * move.z
    const dx = this.floor(x - .025, z, this.y) - this.floor(x + .025, z, this.y)
    const dz = this.floor(x, z - .025, this.y) - this.floor(x, z + .025, this.y)
    const gradient = Math.hypot(dx, dz)
    // The last triangle on a convex lip can already be walkable ahead
    // while the feet are still on the steep face behind it.
    if (!stairs && gradient < .04) return false
    const face = this.wallNormal
    if (gradient > .01 && gradient < .55) {
      face.nx = dx / gradient
      face.nz = dz / gradient
      this.wallRun = Math.min(2.6, .05 / gradient)
    } else {
      const skew = ((ray(.085) ?? depth) - (ray(-.085) ?? depth)) / .17
      const length = Math.hypot(1, skew)
      face.nx = (-move.x + skew * move.z) / length
      face.nz = (-move.z - skew * move.x) / length
      this.wallRun = 0
    }
    this.wallContactOffset = -depth * (face.nx * move.x + face.nz * move.z) - (height - this.y) * this.wallRun
    return true
  }

  private markLip(top: number) {
    const depth = this.wallContactOffset + (top - this.y) * this.wallRun
    this.mantleContact.x = this.x - this.wallNormal.nx * depth
    this.mantleContact.z = this.z - this.wallNormal.nz * depth
    this.mantleContact.y = top
  }

  private pull(rise: number) {
    // Integrate two sine pulses per stride exactly. Over complete cycles the
    // displacement is unchanged, independently of the physics step size.
    const period = CLIMB_STRIDE / Math.hypot(1, this.wallRun)
    const before = this.pullClock
    this.pullClock = (before + rise / period) % 1
    const w = 4 * Math.PI
    return rise + .28 * period / w * (Math.cos(w * before) - Math.cos(w * this.pullClock))
  }

  playFlute(allowStarter = false) {
    if (!allowStarter && !this.tools.reedFlute) return 0
    this.song = 1.6
    this.songAt = { x: this.x, y: this.y + .8, z: this.z }
    this.fireflyGuide = nightGuide(this)
    if (this.fireflyGuide) this.discoveredLaw = 'night_fireflies'
    const before = this.awake.size
    for (const site of windSites) if (withinFlute(this, site)) this.awake.add(site.id)
    for (const site of LOTUS_BOUNCE_SITES)
      if (!this.awake.has(site.id) && distance(this, site) <= 6.5 && near(this, lotusSiteAt(site, this.floor), 6.5)) {
        this.awake.add(site.id)
        this.lotusAwakenedAt.set(site.id, this.simTime)
      }
    return this.awake.size - before
  }

  boardBoat() {
    if (!this.tools.sailboat || !this.boat.board(this)) return false
    this.song = 0
    this.placeOnBoat()
    return true
  }

  placeOnBoat() {
    // Regattas also call this directly after boat.step(). Preserve the hull's previous
    // transform during normal sailing, but snap both transforms on first boarding.
    const following = this.mode === 'boat' && this.followedBoatStep !== this.boat.stepNumber &&
      this.x === this.boat.prevX && this.z === this.boat.prevZ
    this.followedBoatStep = this.boat.stepNumber
    if (following) this.capturePrevPose()
    this.clearFlight()
    this.clearSkyWind()
    this.surfing = false
    this.surfGrace = this.grounded = 0
    this.steepEscapeAvailable = true
    this.draft = ''
    this.mode = 'boat'
    this.waterY = 0
    this.x = this.boat.x
    this.z = this.boat.z
    this.y = boatDeck
    this.resetRelayAtRest()
    this.yaw = this.boat.yaw
    this.vx = this.vy = this.vz = this.speed = this.held = this.buffer = this.coyote = 0
    this.pendingSpin = false
    this.fluff = this.available
    if (!following) this.snapPrevPose()
  }

  get pierLanding() {
    for (const dock of docks) {
      const x = clamp(this.x, dock.x - 1.06, dock.x + 1.06)
      const z = clamp(this.z, Math.min(dock.start, dock.end) + 1, Math.max(dock.start, dock.end) - 1)
      if (distance(this, { x, z }) <= 7.4) return { x: clamp(x, dock.x - .45, dock.x + .45), z }
    }
  }

  private leaveBoat(move: Point) {
    this.boat.underway = false
    const landing = this.pierLanding
    this.vy = 7.8
    if (landing) {
      this.boat.speed = 0
      // A mooring post can line up with the berth. Aim farther inboard
      // and clear its cap before descending onto the planks.
      this.vy = 9.3
      // Semi-implicit Euler crosses the deck on the descending branch.
      const speed = this.vy - 23 * STEP / 2
      const time = (speed + Math.sqrt(speed ** 2 - 46 * (DECK - boatDeck))) / 23
      this.vx = (landing.x - this.x) / time
      this.vz = (landing.z - this.z) / time
      this.coast = time + STEP
    } else {
      const bow = heading(this.boat.yaw)
      if (!move.x && !move.z) move = bow
      const carry = Math.abs(this.boat.speed) > .5 ? this.boat.speed * .55 : 0
      const vx = move.x * 6.5 + bow.x * carry, vz = move.z * 6.5 + bow.z * carry
      const scale = 13.8 / Math.max(13.8, Math.hypot(vx, vz))
      this.vx = vx * scale
      this.vz = vz * scale
      this.coast = .45
    }
    this.mode = 'air'
    this.grounded = 0
    this.snapPrevPose()
  }

  private weather(dt: number) {
    this.warmShield = Math.max(0, this.warmShield - dt)
    const warm = inWarmth(this)
    if (warm && (lanterns.some(lamp => distance(this, lamp) <= 5) || distance(this, onsenSource) <= 14 ||
      (this.mode === 'walk' && distance(this, buildings.bath) < 1.5))) this.warmShield = 180
    this.frosted = inWinterFrostZone(this.x, this.y, this.z, this.frosted)
    const warmTime = this.koiDrafting ? dt : Math.min(this.koiWarmth, dt)
    this.koiWarmth = this.koiDrafting ? 3 : Math.max(0, this.koiWarmth - dt)
    this.dew = warm || this.warmShield > 0 ? 0 :
      clamp(this.dew - .45 * warmTime + (this.frosted ? .17 : -.35) * (dt - warmTime), 0, this.capacity)
    this.fluff = Math.min(this.fluff, this.available)
  }

  private updraft() {
    if (!this.draft) {
      const flower = flowers.find(site => this.awake.has(site.id) && near(this, site, 2.1))
      if (!flower) {
        if (!flowers.some(site => site.id === this.lastFlower && distance(this, site) <= 2.1)) this.lastFlower = ''
        return
      }
      if (this.lastFlower === flower.id) return
      this.draft = this.lastFlower = flower.id
      // A low fly-by can trigger a spring without ever touching the deck.
      this.resetGardenRelay(starSprings.findIndex(s => s.id === flower.id))
      this.mode = 'air'
      this.pendingSpin = false
      this.coyote = 0
      this.fluff = this.available
    }
    const source = flowers.find(site => site.id === this.draft)!
    if (this.y > source.y + this.flowerLift(source) || distance(this, source) > 3.5) { this.draft = ''; return }
    this.vy = Math.min(20, Math.sqrt(Math.max(0, source.y + this.flowerLift(source) - this.y) * 44) + 3)
  }

  openGlide(speed: number) {
    this.clearFlight()
    this.mode = 'glide'
    this.surfing = this.foldedWings = false
    this.speed = speed
    this.cue('wing_open')
  }

  // Intersect the heading with the deck, reserving its sloped outer rim and
  // the distance covered while braking. Never steer the player onto the island.
  private landingPlan(yaw: number, speed: number, intent: boolean) {
    if (this.draft || this.skiLaunch > 0) return
    const dir = heading(yaw)
    for (const island of SKY_ISLANDS_V3) {
      const height = this.y - island.deckY
      if (height < -4 || height > 32 || distance(this, island) > island.radius + 6) continue
      if (intent) {
        this.skyLandingIntentTimer = 1.65
        this.skyLandingTargetId = island.id
      }
      if (this.skyLandingTargetId !== island.id || (!this.skyLandingIntentTimer && !this.landingAssist) || height < -.45) return
      const dx = island.x - this.x, dz = island.z - this.z
      const along = dx * dir.x + dz * dir.z
      const cross = dx * dir.z - dz * dir.x
      const chord = Math.sqrt(Math.max(0, island.radius ** 2 - cross ** 2))
      if (!chord || along + chord <= 0) continue
      // Shed surplus speed during a flare, without turning the climb into a
      // forced dive. A brief tap can be released before we reach the apex.
      this.resonanceBoostTimer = this.resonanceTargetSpeed = this.resonanceLift = 0
      this.resonanceCoast = false
      if (this.vy > 2.5 || height > 28) return
      const entry = Math.max(0, along - chord)
      if (entry > 3 || height < 0 && entry > 0) return
      // Leave room for the raised fruit shrine on a centreline approach.
      const stop = raisedCenters.has(island.id) && Math.abs(cross) < 3 && along > 0 ? along - 8 : along + chord - 4
      const remaining = Math.max(0, stop - speed / 3)
      const sink = clamp(8.5 * height / Math.max(1, remaining), 3.8, 6.5)
      const target = clamp(remaining * sink / Math.max(.5, height), 0, 8.5)
      // A very low approach must clear the near lip before settling.
      return { speed: target, vy: entry ? -Math.min(sink, height * target / (entry + 1)) : -sink }
    }
  }

  private fly(dt: number, input: Controls, ring?: Position) {
    if (this.mode !== 'glide') this.openGlide(Math.max(11, Math.hypot(this.vx, this.vz)))
    // Ease around the last buoy toward the pier. Any steering, dive or
    // jump immediately hands the wing back to the pilot.
    if (input.right || input.forward || input.pull || input.pressed || (input.dive ?? input.run)) this.approach = undefined
    if (this.approach) {
      this.clearFlight()
      const target = this.approach
      const turn = Math.atan2(target.x - this.x, this.z - target.z) - this.yaw
      const angle = Math.atan2(Math.sin(turn), Math.cos(turn))
      this.yaw += clamp(angle, -2.55 * dt, 2.55 * dt)
      const range = Math.max(1, distance(this, target))
      this.speed += (clamp(range, 5, 11) - this.speed) * (1 - Math.exp(-dt * 3.5))
      this.vy += (clamp((DECK - .32 - this.y) * this.speed / range, -9, -.8) - this.vy) * (1 - Math.exp(-dt * 8))
      this.vx = Math.sin(this.yaw) * this.speed
      this.vz = -Math.cos(this.yaw) * this.speed
      return
    }
    this.yaw += input.right * dt * 1.85
    // S bleeds off the surplus from a dive. At cruise speed there is
    // insufficient energy to climb, even with repeated flare inputs.
    const pull = input.pull ? 1 : clamp(-input.forward, 0, 1)
    const dive = !pull && (input.dive ?? input.run) && this.skiLaunch <= 0
    if (dive && !this.diving) this.cue('dive_start')
    if (pull > .5 && !this.flaring) this.cue('flare_pull', this.speed / 24.5)
    const alt = this.y - this.waterY, floor = this.support(this.x, this.z)
    const low = (!ring || ring.y <= 8) && !dive && alt < 2.05 && this.waterY - floor >= swimDepth &&
      ((this.speed >= 14.2 && alt > .14) || (this.skimGrace > 0 && alt > .04))
    if (low && this.diving) this.skimGrace = .16
    if (!low) this.skimGrace = 0
    if (pull && this.seaSkimming) this.skimReserve = .45 * Math.max(0, this.speed - 13.6)
    if (!pull) this.skimReserve = 0
    this.diving = dive
    this.flaring = pull > .5
    this.seaSkimming = low && !pull
    const cushion = this.seaSkimming ? smooth(2.05, .7, alt) : 0
    const free = !ring && !dive && !pull && this.speed >= 13.4 && !inThermalExclusionLane(this.x, this.z)
    const arch = Math.abs(this.x - seaArch.x) < 4.6 && Math.abs(this.z - seaArch.z) < 5.5 &&
      this.y > .8 && this.y < seaArch.clearance
    const sideX = 2.2 * Math.cos(this.yaw), sideZ = 2.2 * Math.sin(this.yaw)
    this.ridgeDraft = free && (arch || this.support(this.x + sideX, this.z + sideZ) > this.y + .8 ||
      this.support(this.x - sideX, this.z - sideZ) > this.y + .8)
    if (free && arch && !this.inArch) this.speed = Math.min(26.1, this.speed + 1.6)
    this.inArch = arch
    if (this.seaSkimming) {
      this.discoveredLaw = 'sea_skim'
      if (this.skimCooldown <= 0) {
        this.cue('sea_skim', (.35 + .65 * cushion) * this.speed / 24.5)
        this.skimCooldown = .23
      }
    }
    // Only expend the unreserved energy in a flare. A held pull must
    // still reach an apex rather than turning the reserve into endless lift.
    // Select one target per tick. Applying cruise drag on top of a boost would
    // immediately bleed off a ring's thrust, even while still in the corridor.
    const intent = input.forward <= 0 || !!pull || dive || (!input.jump && !this.autoGlide)
    const landing = !ring && (intent || this.skyLandingIntentTimer || this.landingAssist)
      ? this.landingPlan(this.yaw, this.speed, intent) : undefined
    this.landingAssist = !!landing
    const thrust = !ring && !pull && !dive && !landing ? this.windSpeed : 0
    const target = thrust || (dive ? 24.5 : pull ? (this.skimReserve ? 13.6 + this.skimReserve : 8.3) : 13.6)
    const surplus = Math.max(0, this.speed - 13.6 - this.skimReserve)
    // Gaps between the high-altitude rings reach 260 m. Once thrust expires,
    // coast on the remaining airspeed. A dive, flare or slow wing ends the carry.
    if (pull || dive || ring || landing || (!thrust && this.speed <= 14)) this.resonanceCoast = false
    const flareBrake = this.skyLandingIntentTimer > 0 && !ring && !landing && this.speed > 14
    const bleed = thrust ? 5.5 : flareBrake ? 2.6 : pull ? .94 : this.skiLaunch > 0 ? 0 : this.resonanceCoast ? .14 :
      1.55 * (this.seaSkimming ? .35 : this.ridgeDraft ? .65 : 1)
    const approachSpeed = landing?.speed ?? (flareBrake ? Math.min(13.6, target) : target)
    this.speed += (approachSpeed - this.speed) * (1 - Math.exp(-dt * (landing ? 3 : bleed)))
    const carry = this.resonanceCoast ? smooth(13.6, 24, this.speed) : 0
    const sink = 2.12 * (1 - .84 * carry) * (this.ridgeDraft && !this.seaSkimming ? .65 : 1)
    const vertical = landing ? landing.vy : thrust ? this.windLift : dive ? -10.6 :
      -sink + pull * (Math.min(10, surplus * 1.55) - .65) + 1.54 * cushion
    // Arrest the last of the dive before a fast wing can plunge through the cushion.
    const previousVy = this.vy
    this.vy += (vertical - this.vy) * (1 - Math.exp(-dt * (pull ? 9 : 4.8 + 36 * cushion)))
    if (this.skimGrace > 0) {
      this.vy = Math.max(this.vy, -1.8, (.075 - alt) / Math.max(dt, this.skimGrace))
      this.skimGrace = Math.max(0, this.skimGrace - dt)
    }
    if (this.flaring && this.speed > 15.5 && this.vy > .5 && !this.inThermal) this.flareClimb = true
    if (!this.flaring || ring || landing) {
      this.flareClimb = false
      this.apexTime = 0
    } else if (this.flareClimb && previousVy > .18 && this.vy <= .18) {
      this.flareClimb = false
      this.apexTime = .18
      this.cue('flare_apex')
    }
    if (this.apexTime > 0) {
      this.vy = Math.max(this.vy, this.apexTime - .04)
      this.apexTime = Math.max(0, this.apexTime - dt)
    }
    const thermal = !landing && !thrust && !ring && !this.followingBeacons() && !dive
      ? sampleCloudThermal(this.x, this.y, this.z, this.simTime, Math.max(this.waterY, floor)) : null
    if (thermal) {
      this.vy += (thermal.lift - this.vy) * (1 - Math.exp(-dt * 4.6))
      if (!this.inThermal) this.cue('thermal_enter', thermal.lift / 12)
      this.discoveredLaw = 'cloud_thermal'
    }
    this.inThermal = !!thermal
    const direction = heading(this.yaw)
    this.vx = direction.x * this.speed
    this.vz = direction.z * this.speed
    // During takeoff, tuck the feet before brushing a low rock on the
    // launch lip. Never lift the player or bypass a solid collision.
    if (this.floor === walkingSurface && !ring && !dive && !pull && this.vy < 0 && this.glideDistance < 13) {
      for (let reach = .25; reach < 3.6; reach += .75) {
        const stone = stoneSurface(this.x + direction.x * reach, this.z + direction.z * reach)
        if (stone <= this.y && stone > this.y - 2.12 * reach / Math.max(1, this.speed) - .21) {
          this.vy = Math.max(this.vy, -.16)
          break
        }
      }
    }
    // Flare on a low broadside approach. Hold the feet above the piles,
    // then bleed horizontal speed over the clear central landing strip.
    if (!dive && this.y > DECK && this.y < DECK + 1.2 && this.vy <= 0) {
      for (const dock of docks) {
        const side = this.x - dock.x, gap = Math.abs(side)
        if (gap > 6 || (this.z - dock.start) * dock.direction < 1 ||
          (dock.end - this.z) * dock.direction < 1 || side * this.vx >= 0) continue
        if (gap >= 1.47 && this.y >= DECK + .9)
          this.vy = Math.max(this.vy, (DECK + .9 - this.y) / Math.max(dt, .001))
        else if (gap < 1.47 && Math.abs(this.vx) > 3) {
          this.vx *= .42
          this.vy = Math.min(this.vy, -3.6)
        }
      }
    }
    if (ring) {
      const range = distance(this, ring)
      const turn = Math.atan2(ring.x - this.x, this.z - ring.z) - this.yaw
      const error = Math.atan2(Math.sin(turn), Math.cos(turn))
      if (Math.abs(error) < .68 && range < 52) {
        this.yaw += error * dt * (input.right ? .12 : .16)
        const glide = (ring.y - .8 - this.y) * this.speed / Math.max(3, range)
        this.vy += (clamp(glide, -16, 6) - this.vy) * (1 - Math.exp(-dt * 24))
      }
      return
    }
    for (const { wind, dx, dz, length, heights, interval } of corridors) {
      if (!this.awake.has(wind.id)) continue
      const along = (this.x - wind.x) * dx + (this.z - wind.z) * dz
      const lateral = (this.x - wind.x) * dz - (this.z - wind.z) * dx
      if (along <= -5 || along >= length || Math.abs(lateral) >= 7) continue
      const sample = Math.max(0, along) / interval
      const index = Math.min(heights.length - 2, Math.floor(sample))
      const line = heights[index] + (heights[index + 1] - heights[index]) * (sample - index)
      const centerY = Math.max(line, walkingSurface(this.x, this.z) + 24)
      const strength = smooth(-5, 6, along) * smooth(length, length - 23, along)
        * smooth(7, 2, Math.abs(lateral)) * smooth(56, 29, Math.abs(this.y - centerY))
      if (!strength) continue
      if (!input.right) {
        const turn = Math.atan2(dx, -dz) - this.yaw
        this.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * dt * 6.5 * strength
        this.vx -= lateral * dz * 2 * strength
        this.vz += lateral * dx * 2 * strength
      }
      this.vx += dx * 16 * strength
      this.vz += dz * 16 * strength
      if (!dive && !pull) {
        const lift = clamp((centerY - this.y) * 1.65, -5, 19)
        this.vy += (lift - this.vy) * (1 - Math.exp(-dt * 18 * strength))
      }
    }
  }

  private updateSurf(dt: number, move: Point, under: number, eligible: boolean) {
    const effort = Math.hypot(move.x, move.z)
    const wasSurfing = this.surfing
    this.surfing = false
    if (!eligible || effort < .1) {
      this.surfGrace = 0
      return
    }
    // Probe a full stride so a single plank seam cannot start a slide.
    const span = 1.2, scale = span / effort
    const ahead = this.support(this.x + move.x * scale, this.z + move.z * scale)
    const grade = (under - ahead) / span
    const downhill = grade + 1e-6 >= SLOPE_SURF_CONFIG.minDownhillGrade && grade <= walkGrade
    this.surfGrace = downhill ? .65 : Math.max(0, this.surfGrace - dt)
    const speed = Math.hypot(this.vx, this.vz)
    const carrying = wasSurfing && this.surfGrace > 0 && grade > -.08 && grade <= walkGrade &&
      speed > runSpeed && move.x * this.vx + move.z * this.vz > 0
    if (!downhill && !carrying) return
    this.surfing = true
    const next = downhill ? Math.min(SLOPE_SURF_CONFIG.maxSurfSpeed, speed + SLOPE_SURF_CONFIG.surfAccel * dt)
      : Math.max(runSpeed, speed - 2.4 * dt)
    const yaw = Math.atan2(move.x, -move.z)
    const previous = speed > .1 ? Math.atan2(this.vx, -this.vz) : yaw
    this.yaw = previous + Math.atan2(Math.sin(yaw - previous), Math.cos(yaw - previous)) * (1 - Math.exp(-dt * 6))
    this.vx = Math.sin(this.yaw) * next
    this.vz = -Math.cos(this.yaw) * next
    if (!wasSurfing) this.skimCooldown = 0
  }

  step(dt: number, input: Controls, ring?: Position) {
    this.integrate(dt, input, ring)
    this.resetRelayAtRest()
    // Apply frost once, after contact resolution, including the first tick inside a wake.
    this.weather(dt)
  }

  private integrate(dt: number, input: Controls, ring?: Position) {
    this.capturePrevPose()
    this.simTime = input.worldSeconds ?? (this.simTime + dt)
    this.skimCooldown = Math.max(0, this.skimCooldown - dt)
    this.skiLaunch = Math.max(0, this.skiLaunch - dt)
    this.skyLandingIntentTimer = Math.max(0, this.skyLandingIntentTimer - dt)
    this.resonanceBoostTimer = Math.max(0, this.resonanceBoostTimer - dt)
    if (!this.resonanceBoostTimer) this.resonanceTargetSpeed = this.resonanceLift = 0
    const startX = this.x, startZ = this.z
    if (this.mode !== 'glide') this.glideDistance = 0
    this.wingGrace = Math.max(0, this.wingGrace - dt)
    if (input.pressed || this.mode !== 'glide' || ring || input.instantSpin) {
      this.autoGlide = false
      this.approach = undefined
    }
    this.spin = Math.max(0, this.spin - dt)
    this.song = Math.max(0, this.song - dt)
    if (this.fireflyGuide) this.fireflyGuide = this.song ? nightGuide(this) : undefined
    this.coast = Math.max(0, this.coast - dt)
    this.mantle = Math.max(0, this.mantle - dt)
    this.climbStick = Math.max(0, this.climbStick - dt)
    const drifting = this.mode === 'swim' && this.floor === walkingSurface && Math.hypot(input.forward, input.right) < .08
    const drive = input.yaw + this.mantleTurn * smooth(0, .16, this.mantle)
    const move = drifting ? { x: 0, z: 0 } : cameraAxes(drive, input.forward, input.right)
    const moving = !!(move.x || move.z)
    if (input.flute) this.playFlute()
    if (this.riding) {
      if (input.interact || input.pressed) { this.placeOnBoat(); this.leaveBoat(move); return }
      this.boat.step(dt, input.forward, input.right)
      this.placeOnBoat()
      return
    }
    if (this.boat.speed) this.boat.step(dt, 0, 0)
    if (input.interact) {
      const dock = docks.find(site => near(this, site.bell, 2.45))
      if (dock && this.tools.sailboat) this.boat.call(dock)
      else if (this.boardBoat()) return
      else if (this.tools.reedFlute && (windSites.some(site => withinFlute(this, site)) ||
        LOTUS_BOUNCE_SITES.some(site => distance(this, site) <= 6 && near(this, lotusSiteAt(site, this.floor), 6)))) this.playFlute()
    }
    const floorAt = (x: number, z: number) => Math.max(0, this.support(x, z))
    const under = floorAt(this.x, this.z)
    const walking = this.mode === 'walk' && this.y <= under + .08
    const swimming = this.mode === 'swim'
    const stable = walking && this.walkable(this.x, this.z)
    const wasLifting = !!this.draft
    this.updraft()
    const lifting = wasLifting || !!this.draft
    const jumpingFromSurf = this.surfing && stable && input.pressed
    this.updateSurf(dt, move, under, input.run && stable && !lifting && !this.coast)
    if (stable || swimming || lifting) this.steepEscapeAvailable = true
    this.coyote = stable ? COYOTE : walking ? 0 : Math.max(0, this.coyote - dt)
    this.buffer = input.pressed ? BUFFER : Math.max(0, this.buffer - dt)
    if (input.pressed) {
      const resume = this.mode === 'glide' && this.wingGrace > 0
      this.held = resume ? HOLD : 0
      this.pendingSpin = !resume && !this.coyote && !swimming && (this.y - under > 1.1 || this.vy > 0)
    }
    if (input.jump) this.held += dt
    const instant = input.instantSpin && (this.mode === 'air' || this.mode === 'glide' || this.mode === 'climb')
    const escape = walking && !stable && this.steepEscapeAvailable
    let launched = false
    if (lifting) {
      this.pendingSpin = false
      this.coyote = this.buffer = 0
    } else if (!instant && this.buffer && (this.coyote || swimming || escape)) {
      if (escape) this.escapeSlope()
      else this.vy = swimming ? 8.7 : 9.6
      this.coyote = this.buffer = 0
      this.mode = 'air'
      this.pendingSpin = false
      const speed = Math.hypot(this.vx, this.vz)
      if ((this.surfing || jumpingFromSurf) && speed >= runSpeed) {
        this.vy += SLOPE_SURF_CONFIG.skiJumpBonusVy
        this.openGlide(Math.min(22.5, speed * SLOPE_SURF_CONFIG.skiJumpSpeedPreserve))
        this.vx *= this.speed / speed
        this.vz *= this.speed / speed
        this.held = HOLD
        this.wingGrace = .45
        this.skiLaunch = 1.2
        launched = true
      }
      this.surfing = false
      if (!moving && !escape && !launched) this.yaw = input.yaw
    } else if ((instant || (!input.jump && this.pendingSpin && this.held < HOLD)) && this.fluff >= 1) {
      this.pendingSpin = this.autoGlide = false
      this.wingGrace = this.coyote = 0
      this.fluff--
      this.vy = 10.6
      this.spin = .42
      this.mode = 'air'
      this.buffer = 0
    }
    if (!input.jump) { this.held = 0; this.pendingSpin = false }
    const wingsHeld = this.held >= HOLD || (this.mode === 'glide' && (this.wingGrace > 0 || this.autoGlide))
    const canGlide = this.mode === 'glide' || (this.mode === 'air' && (this.vy <= 1 || this.windSpeed > 0))
    if (!this.draft && !this.coast && wingsHeld && canGlide) {
      // Integrate the full takeoff impulse once, before applying glide drag.
      if (!launched) this.fly(dt, input, ring)
    } else {
      this.clearFlight()
      if (this.mode === 'glide') {
        this.foldedWings = true
        this.mode = 'air'
      }
      let pace = swimming ? 3.5 : input.run ? runSpeed : 5.8
      const reverse = move.x * this.vx + move.z * this.vz < -.01
      const drag = walking || this.mode === 'climb' ? 20 : swimming || reverse ? 7 : 1.35
      // Folded wings normally retain the hoop's impulse. On approach, brake
      // along the actual flight path instead of letting that impulse carry us past.
      const airSpeed = Math.hypot(this.vx, this.vz)
      const landing = this.foldedWings && this.mode === 'air' && !ring && !input.jump && airSpeed > 0
        ? this.landingPlan(Math.atan2(this.vx, -this.vz), airSpeed, true) : undefined
      this.landingAssist = !!landing
      const windborne = !landing && this.mode === 'air' && this.windSpeed > 0 && !this.draft
      let ease = this.coast > 0 || this.surfing || windborne || landing ? 0 : 1 - Math.exp(-dt * drag)
      if (stable && this.mode === 'walk' && moving && ease > 0) {
        // Sample the intended stride, independent of the previous frame's speed.
        // Put weight on the first uphill step, then ease towards the hiking pace.
        const dx = move.x * pace * dt, dz = move.z * pace * dt
        const grade = (floorAt(this.x + dx, this.z + dz) - under) / Math.max(Math.hypot(dx, dz), 1e-3)
        if (grade > 0 && grade <= walkGrade + 1e-5) {
          pace *= 1 - .22 * smooth(0, 1.1, grade)
          if (Math.hypot(this.vx, this.vz) < .01) ease = Math.max(ease, .8 * smooth(.2, .65, grade))
        }
      }
      if (swimming && this.hydroplane > 0) {
        // Integrate a smoothstep in remaining time, including the last
        // partial step. Steering changes the destination throughout the slide.
        const weight = smooth(0, planeDuration, this.hydroplane)
        this.hydroplane = Math.max(0, this.hydroplane - dt)
        ease = 1 - smooth(0, planeDuration, this.hydroplane) / weight
      }
      const drift = drifting && this.mode === 'swim' ? creekFlowAt(this.x, this.z)?.velocity : undefined
      this.vx += ((drift?.x ?? move.x * pace) - this.vx) * ease
      this.vz += ((drift?.z ?? move.z * pace) - this.vz) * ease
      if (moving && !this.coast && !this.surfing) this.yaw = Math.atan2(move.x, -move.z)
      const preparing = this.pendingSpin && input.jump && this.held < HOLD && this.vy < 0
      if (landing) {
        const brake = 1 - Math.exp(-dt * 3)
        const scale = 1 + (Math.min(1, landing.speed / airSpeed) - 1) * brake
        this.vx *= scale
        this.vz *= scale
        this.vy += (landing.vy - this.vy) * (1 - Math.exp(-dt * 4.8))
      } else if (windborne) {
        const push = 1 - Math.exp(-5.5 * dt)
        this.vx += (Math.sin(this.yaw) * this.windSpeed - this.vx) * push
        this.vz += (-Math.cos(this.yaw) * this.windSpeed - this.vz) * push
        this.vy += (this.windLift - this.vy) * push
      } else this.vy -= (preparing ? 9 : 23) * dt
    }
    // The first relay hoop is below its deck. Finish the upward impulse
    // outside the lip, even if the pilot starts folding the wing on approach.
    if (this.resonanceBoostTimer && (this.resonanceCoast || this.skyLandingIntentTimer) && this.vy > 0) {
      for (const island of SKY_ISLANDS_V3) {
        const rise = island.deckY + 1.6 - this.y
        if (rise <= 0 || rise > 9) continue
        const range = distance(this, island), gap = range - island.radius
        if (gap < 0 || gap > 14) continue
        const inbound = ((island.x - this.x) * this.vx + (island.z - this.z) * this.vz) / range
        this.vy = Math.max(this.vy, Math.min(18, rise * inbound / Math.max(.5, gap)))
      }
    }
    this.bounce()
    let nextX = clamp(this.x + this.vx * dt, -WORLD_LIMIT, WORLD_LIMIT)
    let nextZ = clamp(this.z + this.vz * dt, -WORLD_LIMIT, WORLD_LIMIT)
    if (nextX === this.x && Math.abs(nextX) === WORLD_LIMIT) this.vx = 0
    if (nextZ === this.z && Math.abs(nextZ) === WORLD_LIMIT) this.vz = 0
    // Entering a tapered island from the side is a wall contact. Keep rising
    // alongside the rim instead of being pushed many metres down its underside.
    const airborne = this.mode === 'glide' || this.mode === 'air'
    const headroom = this.y + bodyHeight + Math.max(0, this.vy * dt) + .26
    const oldCeiling = airborne ? queryElevatedCeiling(startX, startZ, this.y, headroom) : undefined
    const blocked = (x: number, z: number) => {
      if (this.floor === walkingSurface && obstructed(x, this.y, z, this) && !legacyTemplePost(x, this.y, z)) return true
      if (!airborne) return false
      const ceiling = queryElevatedCeiling(x, z, this.y, headroom)
      return ceiling !== undefined && ceiling < (oldCeiling ?? Infinity)
    }
    let target = floorAt(nextX, nextZ)
    const travel = Math.hypot(nextX - startX, nextZ - startZ)
    let uphill = target > under + 1e-5
    const bathStep = walking && this.floor === walkingSurface && distance(this, buildings.bath) < 2.65
    // Use the same budget for a direct step and a deflected step. A seam
    // between walkable triangles can look steep to the central differences.
    const strideAt = (x: number, z: number, floor: number, run: number) => {
      if (bathStep) return .14
      if (this.floor === walkingSurface && floor <= this.y + .18 && floor === stoneSurface(x, z)) return .18
      if (floor <= under + 1e-5) return 1e-5
      return this.walkable(x, z) ? Math.max(.12, run * 1.16) : 0
    }
    const stride = strideAt(nextX, nextZ, target, travel)
    let wall = target > this.y + stride
    const effort = Math.hypot(move.x, move.z)
    const dir = moving ? { x: move.x / effort, z: move.z / effort } : move
    const aheadX = this.x + dir.x * .55, aheadZ = this.z + dir.z * .55
    let ahead = floorAt(aheadX, aheadZ)
    // The glazed lantern has no handholds. Jump to its rim instead.
    const lamp = this.floor === walkingSurface && distance({ x: nextX, z: nextZ }, breakwater) < .91
    // The training wall has a continuous collision ramp under its stone
    // treads. Follow its real rise while gripping, without vaulting above it.
    const stairGrip = this.floor === walkingSurface && Math.abs(nextX - steps[0].x) < 1.7 &&
      this.z <= steps[0].z + .04 && this.z > steps[steps.length - 1].z && move.z < -.2 &&
      (walking || this.mode === 'climb') && uphill && Math.abs(this.y - under) < .1
    let collision = blocked(nextX, nextZ)
    const climbing = this.mode === 'climb'
    // A single easy triangle is often the back of a fold. Only reach over
    // a lip if both the landing and the next footfall can support a walk.
    const pushing = dir.x * this.wallNormal.nx + dir.z * this.wallNormal.nz < -.01
    const shelf = (direction: Point, height: number, blockedStride: boolean) => {
      if (!climbing || !pushing || blockedStride) return false
      const x = this.x + direction.x * .45, z = this.z + direction.z * .45
      const fx = this.x + direction.x * 1.2, fz = this.z + direction.z * 1.2
      const y = floorAt(x, z), far = floorAt(fx, fz)
      if (y < this.y - .08 || Math.abs(far - y) > .42 || !this.gentle(x, z) || !this.gentle(fx, fz) ||
        (this.floor === walkingSurface && (obstructed(x, y, z) || obstructed(fx, far, fz)))) return false
      const rounded = this.wallRun > 0 && !stairGrip && Math.abs(this.y - under) < .08 && Math.abs(far - y) > .025
      return { rounded, low: Math.max(y, height) <= this.y + lipHeight }
    }
    let platform = shelf(dir, ahead, collision)
    // A razor-thin ridge can have a low walkable shelf on its far side.
    // Resolve the final few centimetres of rise before releasing the grip.
    if (climbing && pushing && !platform && !collision && wall && target <= this.y + lipHeight && ahead < this.y) {
      const x = this.x + dir.x * 1.2, z = this.z + dir.z * 1.2, y = floorAt(x, z)
      if (y <= this.y && y >= this.y - 3.6 && this.gentle(x, z) && !obstructed(x, y, z) && !blocked(aheadX, aheadZ)) {
        platform = { low: true, rounded: false }
        ahead = target
      }
    }
    let crest = !!platform && platform.low && (!platform.rounded || !wall)
    let assistTurn = 0
    const entering = !crest && wall && ahead > this.y + lipHeight
    const holding = climbing && pushing && !crest &&
      (this.climbStick > 0 || ahead > this.y + lipHeight || floorAt(this.x + dir.x * 1.2, this.z + dir.z * 1.2) > this.y + .42)
    let grabbing = false, followingFold = false
    if (!lamp && moving && !collision && !this.draft && this.fluff > 0 && this.vy <= 0 &&
      (stairGrip || entering || holding) && (this.floor !== walkingSurface || ahead !== stoneSurface(aheadX, aheadZ))) {
      const height = this.y + clamp(Math.max(ahead, target) - this.y, .001, .035)
      const dipping = holding && target < under - 1e-5 && Math.abs(under - this.y) < .1
      if (!dipping && this.measureWall(dir, height, stairGrip)) {
        grabbing = stairGrip || holding || this.wallRun < 1 / walkGrade
        if (stairGrip || this.wallRun < 1 / walkGrade) this.climbStick = .24
      } else if (holding) {
        // Stay in contact across a shallow dip. Never pull against empty
        // space or carry the old upward velocity over a receding surface.
        followingFold = Math.abs(under - this.y) < .1 && Math.abs(target - this.y) < .14 &&
          floorAt(this.x + dir.x * gripReach, this.z + dir.z * gripReach) >= this.y - gripReach
        grabbing = followingFold
      }
    }
    // A shallow crease or the corner of a shelf can lose the centre ray.
    // Keep a solid straight grip first. Never use the fan to climb past a
    // blocker, to pull on empty air, or to override a deliberate retreat.
    if (climbing && pushing && !crest && !lamp && !stairGrip && !this.draft && this.fluff > 0 &&
      this.vy <= 0 && travel > 0 && (!grabbing || followingFold || (!platform && ahead <= this.y + lipHeight))) {
      for (const turn of probeTurns) {
        const ray = heading(this.yaw + turn)
        if (ray.x * this.wallNormal.nx + ray.z * this.wallNormal.nz >= -.01) continue
        const x = startX + ray.x * travel, z = startZ + ray.z * travel
        if (blocked(x, z) || Math.abs(x) > WORLD_LIMIT || Math.abs(z) > WORLD_LIMIT) continue
        const ax = startX + ray.x * .55, az = startZ + ray.z * .55
        const front = floorAt(ax, az), step = floorAt(x, z)
        if (this.floor === walkingSurface && front === stoneSurface(ax, az)) continue
        const ledge = shelf(ray, front, false)
        const steep = step > this.y + strideAt(x, z, step, travel)
        const top = !!ledge && ledge.low && (!ledge.rounded || !steep)
        if (!top) {
          if ((grabbing && !followingFold) || front <= this.y + lipHeight || step < under - 1e-5 ||
            blocked(ax, az) || !this.measureWall(ray, this.y + .035, false)) continue
          this.climbStick = .24
        }
        assistTurn = turn
        this.yaw += turn * (1 - Math.exp(-dt * 14))
        this.vx = ray.x * travel / dt
        this.vz = ray.z * travel / dt
        nextX = x
        nextZ = z
        target = step
        uphill = step > under + 1e-5
        wall = steep
        ahead = front
        platform = ledge
        crest = top
        grabbing = !top
        collision = followingFold = false
        break
      }
    }
    if (grabbing) {
      if (!climbing) {
        this.pullClock = this.climbPhase = this.prevClimbPhase = 0
        this.prevWallContactOffset = this.wallContactOffset
        this.prevWallRun = this.wallRun
        this.prevWallNormal.nx = this.wallNormal.nx
        this.prevWallNormal.nz = this.wallNormal.nz
      }
      // Get the hands onto a flat lip before the collision point crests it.
      // A continuous ramp (including the training steps) is not a ledge.
      if (platform && this.wallRun < 1 && ahead - this.y < 1.35 && ahead >= this.y) this.markLip(ahead)
      else this.mantleContact.y = Infinity
      this.mode = 'climb'
      // A glancing approach has less rise available than a head-on pull.
      // Match its mean advance so the paws never outrun the next contact.
      const advance = this.wallRun > 0 && uphill ? target - under : Infinity
      const rise = followingFold ? Math.max(0, Math.min(target - this.y, dt * climbSpeed * effort)) :
        stairGrip ? Math.max(0, target - this.y) : this.pull(Math.min(dt * climbSpeed * effort, advance))
      const slopeRise = followingFold ? Math.hypot(travel, target - under) : rise * Math.hypot(1, this.wallRun)
      this.wallContactOffset += rise * this.wallRun
      this.fluff = Math.max(0, this.fluff - rise / climbSpeed * (this.y < 35 ? .87 : this.y < FOG_LINE ? 1.06 : 1.32))
      this.vy = 0
      this.y = followingFold ? Math.min(target, this.y + rise) : this.y + rise
      this.mantle = 0
      ;(this as { _pendingSlopeRise?: number })._pendingSlopeRise = slopeRise
    } else if (climbing) {
      this.mode = 'air'
      if (crest && platform && !platform.rounded) {
        this.mantleTurn = assistTurn
        this.vy = 3.6
        this.mantle = .22
        if (!Number.isFinite(this.mantleContact.y)) this.markLip(ahead)
      }
    }
    if (grabbing || (!collision && this.mantle > 0 && this.vy > 0 && uphill && this.wallRun > 0)) {
      // Spend the fractional stride earned by this pull. Waiting for a whole
      // horizontal step produces repeated zero-motion frames on sloping rock.
      const reach = this.y + this.vy * dt
      let fraction = target <= reach ? 1 : this.wallRun > 0 && uphill
        ? clamp((reach - under) / (target - under), 0, 1) : 0
      const dx = nextX - startX, dz = nextZ - startZ
      // At a convex lip the end of this stride lies on a different triangle.
      // Only refine if the linear interpolation would bury the feet.
      if (fraction > 0 && fraction < 1 && floorAt(startX + dx * fraction, startZ + dz * fraction) > reach + 1e-6) {
        let hi = fraction
        fraction = 0
        for (let i = 0; i < 8; i++) {
          const t = (fraction + hi) * .5
          if (floorAt(startX + dx * t, startZ + dz * t) <= reach) fraction = t
          else hi = t
        }
      }
      this.x += dx * fraction
      this.z += dz * fraction
      if (grabbing) {
        const stepX = this.x - startX, stepZ = this.z - startZ
        this.wallContactOffset += stepX * this.wallNormal.nx + stepZ * this.wallNormal.nz
        const latAlongWall = stepX * this.wallNormal.nz - stepZ * this.wallNormal.nx
        const slopeRise = (this as { _pendingSlopeRise?: number })._pendingSlopeRise ?? 0
        this.climbPhase += Math.max(slopeRise, Math.abs(latAlongWall) * 1.18) / CLIMB_STRIDE
      }
    } else if (!wall && !collision) {
      this.x = nextX
      this.z = nextZ
    } else {
      const slope = !collision && walking && this.mode === 'walk' && uphill
        ? this.slideDownhill(nextX, nextZ, under, stable, dt) : undefined
      const slide = collision ? slideAlongObstacle(this.x, this.z, nextX, nextZ, this.y) : slope
      const canMove = (x: number, z: number) => {
        if (blocked(x, z)) return false
        const floor = floorAt(x, z)
        return floor <= this.y + strideAt(x, z, floor, Math.hypot(x - startX, z - startZ))
      }
      if (slide && canMove(slide.x, slide.z)) {
        this.x = slide.x
        this.z = slide.z
        const drift = slope?.drift ?? 0
        const inward = Math.min(0, this.vx * slide.nx + this.vz * slide.nz - drift)
        this.vx -= inward * slide.nx
        this.vz -= inward * slide.nz
      } else {
        if (canMove(nextX, this.z)) this.x = nextX
        else if (this.mantle <= 0) this.vx = 0
        if (canMove(this.x, nextZ)) this.z = nextZ
        else if (this.mantle <= 0) this.vz = 0
      }
    }
    if (this.mode === 'glide') this.glideDistance += Math.hypot(this.x - startX, this.z - startZ)
    const world = this.floor === walkingSurface, arch = world && overArch(this.x, this.z)
    const beforeFall = this.y
    if (arch && this.y < 7.55 && this.y + this.vy * dt >= 7.55) this.vy = 0
    this.y += this.vy * dt
    if (this.vy > 0) {
      // Sweep from the old feet through the new head, even on a long fixed step.
      const ceiling = queryElevatedCeiling(this.x, this.z, beforeFall, this.y + bodyHeight)
      if (ceiling !== undefined) {
        this.y = ceiling - bodyHeight
        this.vy = 0
        this.draft = ''
      }
    }
    const snap = (walking || crest || this.mantle > 0) ? Math.max(.14, travel * 1.15) : 0
    const fallingY = this.y
    let floor = 0, deep = false, landing = false
    // Resolve at the new foot height, including in mid-air. A push off a
    // post can change the supporting deck or put the player over water.
    for (let pass = 0; pass < 4; pass++) {
      floor = this.support(this.x, this.z, beforeFall)
      this.waterY = this.waterLevel(this.x, this.z)
      deep = this.waterY - floor >= swimDepth
      landing = !grabbing && this.vy <= 0 && fallingY <= (deep ? this.waterY + .04 : Math.max(0, floor) + snap)
      this.y = landing ? deep ? this.waterY : Math.max(0, floor) : fallingY
      const solid = world && !legacyTemplePost(this.x, this.y, this.z) && pushOut(this.x, this.y, this.z)
      const exit = solid || (world && templeExit(this.x, this.y, this.z))
      if (!exit) break
      this.x = exit.x
      this.z = exit.z
      const inward = Math.min(0, this.vx * exit.nx + this.vz * exit.nz)
      this.vx -= inward * exit.nx
      this.vz -= inward * exit.nz
    }
    if (landing) {
      const impactSpeed = -this.vy
      if (!swimming || !deep) this.hydroplane = deep && Math.hypot(this.vx, this.vz) > 9.5 ? planeDuration : 0
      if (deep && impactSpeed > 3.2) this.cue('water_splash', impactSpeed / 12)
      else if (!deep && impactSpeed > 3) this.cue(impactSpeed > 8.2 ? 'land_heavy' : 'land_soft', impactSpeed / 12)
      this.clearFlight()
      this.clearSkyWind()
      this.vy = 0
      if (deep) this.surfing = false
      this.mode = deep ? 'swim' : 'walk'
      if (!deep) {
        this.separateResidents()
        floor = this.y
      }
      this.pendingSpin = false
      if (this.approach) {
        this.approach = undefined
        this.vx = this.vz = 0
      }
      this.grounded = !deep && floor >= 0 && this.walkable(this.x, this.z) ? this.grounded + dt : 0
      if (this.settled) {
        this.fluff = Math.min(this.available, this.fluff + dt * (this.warmShield > 0 ? 8 : 5))
        if (this.canCheckpoint(floor)) this.lastSafePosition = this
      }
    } else {
      this.grounded = 0
      this.surfing = false
      if (!grabbing && this.mode !== 'glide') this.mode = 'air'
      if (grabbing) {
        this.clearFlight()
        this.clearSkyWind()
      } else this.sampleSkyWind(dt)
    }
    if (this.mode !== 'glide') this.speed = Math.hypot(this.vx, this.vz)
    if (this.mode === 'walk' && this.surfing && this.speed > 1 && this.skimCooldown <= 0) {
      const intensity = Math.min(1, this.speed / SLOPE_SURF_CONFIG.maxSurfSpeed)
      this.cue('land_soft', .3 + .7 * intensity)
      this.skimCooldown = .12 - .065 * intensity
    }
  }

  private bounce() {
    let boost = 0
    if (this.vy < -1 && (this.mode === 'air' || this.mode === 'glide') && this.floor === walkingSurface &&
      distance(this, buildings.tea) < 2.15 && this.y >= buildings.tea.y + 3.1 && this.y <= buildings.tea.y + 4.95)
      boost = 12.2
    // Latch the contact until the feet clear the canopy, including a jump
    // that enters from the side. The outgoing impulse must not retrigger it.
    let contact: string | undefined
    for (const site of LOTUS_BOUNCE_SITES) {
      if (!this.awake.has(site.id) || distance(this, site) > 1.55) continue
      if (this.simTime - (this.lotusAwakenedAt.get(site.id) ?? -Infinity) < .18) continue
      const height = this.y - lotusSiteAt(site, this.floor).y
      if (height < -.35 || height > 1.35) continue
      contact = site.id
      if (this.lotusContact !== site.id && (this.vy <= .2 || this.mode === 'air' || this.mode === 'glide'))
        boost = site.boostVy
      break
    }
    this.lotusContact = contact
    if (!boost) return
    this.clearFlight()
    this.mode = 'air'
    this.vy = boost
    this.fluff = this.available
    this.coyote = this.buffer = 0
    this.pendingSpin = this.autoGlide = false
    this.approach = undefined
    this.cue('lotus_bounce')
  }
}
