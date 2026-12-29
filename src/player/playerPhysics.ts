import { bambooCreek, breakwater, buildings, clamp, creekFlowAt, DECK, distance, docks, effectiveWaterAt, flowers, FOG_LINE, homewardRings, inWarmth, LIMIT,
  ground, obstructed, overArch, pushOut, safeFooting, slideAlongObstacle, smooth, spawn, steps, stoneSurface, walkingSurface,
  seaArch, waterfallTiers, waterSurfaceAt, winds, windSites, type Point, type Position } from '../world/archipelagoV2'
import { daylight } from '../world/daylightMoods'
import { inThermalExclusionLane, sampleCloudThermal } from '../game/v26Contracts'
import { LOTUS_BOUNCE_SITES, type MotionCueEvent, type NaturalLawId } from '../game/v25Contracts'
import { BoatController, boatDeck, cameraAxes, heading } from './boatController'

export const COYOTE = .13, BUFFER = .12, HOLD = .245, STEP = 1 / 120
/** Travel along the face between successive holds of the same forepaw. */
export const CLIMB_STRIDE = 1.15
const climbSpeed = 4.6
const walkGrade = 1.06, gentleGrade = .95
const gripReach = .32, lipHeight = .14
const swimDepth = .48
const planeDuration = .35
const probeTurns = [14, -14, 26, -26].map(deg => deg * Math.PI / 180)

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
function nightGuide(at: Position): Position | undefined {
  if (!firefliesActive()) return
  if (distance(at, seaArch) <= 14 && at.y < seaArch.clearance + 7) return { x: seaArch.x, y: 1.4, z: seaArch.z }
  if (bambooCreek.some(p => distance(at, p) <= 12 && Math.abs(at.y - p.y) <= 15))
    return waterfallTiers[2].pool
}

export class PlayerPhysics {
  x = spawn.x
  y = spawn.y
  z = spawn.z
  yaw = spawn.yaw
  vx = 0
  vy = 0
  vz = 0
  mode: Mode = 'walk'
  waterY = 0
  simTime = 0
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
  awake = new Set<string>()
  private coast = 0
  readonly wallNormal = { nx: 0, nz: 0 }
  /** Horizontal distance into the wall at foot level, and run per metre of rise. */
  wallContactOffset = 0
  wallRun = 0
  climbPhase = 0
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
    // Homecoming can request a checkpoint directly, outside the step loop.
    if (this.floor === walkingSurface && (!safeFooting(at.x, at.y, at.z) ||
      Math.abs(walkingSurface(at.x, at.z, at.y) - at.y) > .05)) return
    this.checkpoint = { x: at.x, y: at.y, z: at.z }
  }
  private wingGrace = 0
  private autoGlide = false
  private approach?: Point
  private mantle = 0
  private mantleTurn = 0

  constructor(at: Position & { yaw?: number } = spawn, readonly floor = walkingSurface) {
    this.x = at.x
    this.y = at.y
    this.z = at.z
    const bed = floor(at.x, at.z, at.y)
    this.waterY = this.waterLevel(at.x, at.z)
    if (this.waterY - bed >= swimDepth && at.y <= this.waterY + .04) {
      this.mode = 'swim'
      this.y = this.waterY
    } else if (at.y > Math.max(0, bed) + .06) this.mode = 'air'
    this.yaw = at.yaw ?? spawn.yaw
    if (this.mode === 'walk' && this.gentle(at.x, at.z) && this.canCheckpoint(bed))
      this.lastSafePosition = { x: at.x, y: at.y, z: at.z }
  }

  // The world sampler covers the sea and horizontal pools. The connecting
  // stream ribbons have a sloping surface, never a water plane over a bridge.
  private waterLevel(x: number, z: number) {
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
    return floor > 0 && this.waterY - floor < .35 && Math.abs(this.y - floor) < .35 &&
      (this.floor !== walkingSurface || safeFooting(this.x, floor, this.z))
  }

  // A surface far above the feet cannot act as a stair, shadow receiver or
  // floor. Its walls still collide where the body intersects the actual mesh.
  private support(x: number, z: number, footY = this.y) {
    const floor = this.floor(x, z, footY)
    return this.floor === walkingSurface && floor > footY + .18 && floor === stoneSurface(x, z)
      ? ground(x, z) : floor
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
    const center = this.floor(x, z)
    if (this.floor === walkingSurface && center === stoneSurface(x, z)) return true
    return Math.min(east, west, south, north) < center - 1 &&
      Number(east === center) + Number(west === center) + Number(south === center) + Number(north === center) === 3
  }

  private walkable(x: number, z: number) {
    // A 3 cm seam adds .17 to the grade across the short probe. Confirm a
    // steep reading over a full footfall before treating it as a cliff.
    return this.gentle(x, z, walkGrade) || this.gentle(x, z, walkGrade, .28)
  }

  private escapeSlope() {
    const dx = this.floor(this.x - .09, this.z) - this.floor(this.x + .09, this.z)
    const dz = this.floor(this.x, this.z - .09) - this.floor(this.x, this.z + .09)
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
      while (this.floor(x + hi * move.x, z + hi * move.z) < height) {
        if (hi >= gripReach) return undefined
        lo = hi
        hi += .08
      }
      for (let i = 0; i < 10; i++) {
        const t = (lo + hi) * .5
        if (this.floor(x + t * move.x, z + t * move.z) >= height) hi = t
        else lo = t
      }
      return hi
    }
    const depth = ray(0)
    if (depth === undefined) return false
    const x = this.x + depth * move.x, z = this.z + depth * move.z
    const dx = this.floor(x - .025, z) - this.floor(x + .025, z)
    const dz = this.floor(x, z - .025) - this.floor(x, z + .025)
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

  playFlute() {
    if (!this.tools.reedFlute) return 0
    this.song = 1.6
    this.songAt = { x: this.x, y: this.y + .8, z: this.z }
    this.fireflyGuide = nightGuide(this)
    if (this.fireflyGuide) this.discoveredLaw = 'night_fireflies'
    const before = this.awake.size
    for (const site of windSites) if (near(this, site, 6)) this.awake.add(site.id)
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
    this.clearFlight()
    this.steepEscapeAvailable = true
    this.draft = ''
    this.mode = 'boat'
    this.waterY = 0
    this.x = this.boat.x
    this.z = this.boat.z
    this.y = boatDeck
    this.yaw = this.boat.yaw
    this.vx = this.vy = this.vz = this.held = this.buffer = this.coyote = 0
    this.pendingSpin = false
    this.fluff = this.available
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
  }

  private weather(dt: number) {
    this.warmShield = Math.max(0, this.warmShield - dt)
    if (this.warmShield > 0 || inWarmth(this)) { this.dew = 0; this.fluff = this.capacity }
    else {
      this.dew = clamp(this.dew + (this.y >= FOG_LINE ? .17 : -.35) * dt, 0, this.capacity)
      this.fluff = Math.min(this.fluff, this.available)
    }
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
    this.speed = speed
    this.cue('wing_open')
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
    const dive = !pull && (input.dive ?? input.run)
    if (dive && !this.diving) this.cue('dive_start')
    if (pull > .5 && !this.flaring) this.cue('flare_pull', this.speed / 24.5)
    const alt = this.y - this.waterY, floor = this.floor(this.x, this.z)
    const low = !ring && !dive && alt < 2.05 && this.waterY - floor >= swimDepth &&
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
    this.ridgeDraft = free && (arch || this.floor(this.x + sideX, this.z + sideZ) > this.y + .8 ||
      this.floor(this.x - sideX, this.z - sideZ) > this.y + .8)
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
    const target = dive ? 24.5 : pull ? (this.skimReserve ? 13.6 + this.skimReserve : 8.3) : 13.6
    const surplus = Math.max(0, this.speed - 13.6 - this.skimReserve)
    const bleed = pull ? .94 : 1.55 * (this.seaSkimming ? .35 : this.ridgeDraft ? .65 : 1)
    this.speed += (target - this.speed) * (1 - Math.exp(-dt * bleed))
    const sink = 2.12 * (this.ridgeDraft && !this.seaSkimming ? .65 : 1)
    const vertical = dive ? -10.6 : -sink + pull * (Math.min(10, surplus * 1.55) - .65) + 1.54 * cushion
    // Arrest the last of the dive before a fast wing can plunge through the cushion.
    const previousVy = this.vy
    this.vy += (vertical - this.vy) * (1 - Math.exp(-dt * (pull ? 9 : 4.8 + 36 * cushion)))
    if (this.skimGrace > 0) {
      this.vy = Math.max(this.vy, -1.8, (.075 - alt) / Math.max(dt, this.skimGrace))
      this.skimGrace = Math.max(0, this.skimGrace - dt)
    }
    if (this.flaring && this.speed > 15.5 && this.vy > .5 && !this.inThermal) this.flareClimb = true
    if (!this.flaring || ring) {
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
    const thermal = !ring && !this.followingBeacons() && !dive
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
    for (const wind of winds) {
      if (!this.awake.has(wind.id)) continue
      const length = distance(wind, wind.to)
      const dx = (wind.to.x - wind.x) / length, dz = (wind.to.z - wind.z) / length
      const along = (this.x - wind.x) * dx + (this.z - wind.z) * dz
      const lateral = (this.x - wind.x) * dz - (this.z - wind.z) * dx
      const strength = smooth(-5, 6, along) * smooth(length, length - 23, along)
        * smooth(7, 2, Math.abs(lateral)) * smooth(16, 7, Math.abs(this.y - wind.y))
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
        const ahead = this.floor(this.x + dx * 14, this.z + dz * 14)
        const clearance = Math.max(wind.y + 4, ahead + 5) - this.y
        this.vy += (clamp(clearance, 0, 9) - this.vy) * (1 - Math.exp(-dt * 14 * strength))
      }
    }
  }

  step(dt: number, input: Controls, ring?: Position) {
    this.simTime = input.worldSeconds ?? (this.simTime + dt)
    this.skimCooldown = Math.max(0, this.skimCooldown - dt)
    const startX = this.x, startZ = this.z
    if (this.mode !== 'glide') this.glideDistance = 0
    this.wingGrace = Math.max(0, this.wingGrace - dt)
    if (input.pressed || this.mode !== 'glide' || ring || input.instantSpin) {
      this.autoGlide = false
      this.approach = undefined
    }
    this.spin = Math.max(0, this.spin - dt)
    this.song = Math.max(0, this.song - dt)
    if (!this.song || (this.fireflyGuide && !firefliesActive())) this.fireflyGuide = undefined
    this.coast = Math.max(0, this.coast - dt)
    this.mantle = Math.max(0, this.mantle - dt)
    this.climbStick = Math.max(0, this.climbStick - dt)
    const drifting = this.mode === 'swim' && this.floor === walkingSurface && Math.hypot(input.forward, input.right) < .08
    const drive = input.yaw + this.mantleTurn * smooth(0, .16, this.mantle)
    const move = drifting ? { x: 0, z: 0 } : cameraAxes(drive, input.forward, input.right)
    const moving = !!(move.x || move.z)
    this.weather(dt)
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
      else if (this.tools.reedFlute && (windSites.some(site => near(this, site, 6)) ||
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
    if (lifting) {
      this.pendingSpin = false
      this.coyote = this.buffer = 0
    } else if (!instant && this.buffer && (this.coyote || swimming || escape)) {
      if (escape) this.escapeSlope()
      else this.vy = swimming ? 8.7 : 9.6
      this.coyote = this.buffer = 0
      this.mode = 'air'
      this.pendingSpin = false
      if (!moving && !escape) this.yaw = input.yaw
    } else if ((instant || (!input.jump && this.pendingSpin && this.held < HOLD)) && this.fluff >= 1) {
      this.pendingSpin = this.autoGlide = false
      this.wingGrace = this.coyote = 0
      if (this.warmShield <= 0) this.fluff--
      this.vy = 10.6
      this.spin = .42
      this.mode = 'air'
      this.buffer = 0
    }
    if (!input.jump) { this.held = 0; this.pendingSpin = false }
    if (!this.draft && !this.coast && (this.held >= HOLD || (this.mode === 'glide' && (this.wingGrace > 0 || this.autoGlide))) && (this.mode === 'glide' || (this.mode === 'air' && this.vy <= 1))) {
      this.fly(dt, input, ring)
    } else {
      this.clearFlight()
      if (this.mode === 'glide') this.mode = 'air'
      let pace = swimming ? 3.5 : input.run ? 8.6 : 5.8
      const reverse = move.x * this.vx + move.z * this.vz < -.01
      const drag = walking || this.mode === 'climb' ? 20 : swimming || reverse ? 7 : 1.35
      let ease = this.coast > 0 ? 0 : 1 - Math.exp(-dt * drag)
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
      if (moving && !this.coast) this.yaw = Math.atan2(move.x, -move.z)
      const preparing = this.pendingSpin && input.jump && this.held < HOLD && this.vy < 0
      this.vy -= (preparing ? 9 : 23) * dt
    }
    this.bounce()
    let nextX = clamp(this.x + this.vx * dt, -LIMIT, LIMIT)
    let nextZ = clamp(this.z + this.vz * dt, -LIMIT, LIMIT)
    const blocked = (x: number, z: number) => obstructed(x, this.y, z, this)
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
        obstructed(x, y, z) || obstructed(fx, far, fz)) return false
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
        if (blocked(x, z) || Math.abs(x) > LIMIT || Math.abs(z) > LIMIT) continue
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
      if (!climbing) this.pullClock = this.climbPhase = 0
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
      this.climbPhase += (followingFold ? Math.hypot(travel, target - under) : rise * Math.hypot(1, this.wallRun)) / CLIMB_STRIDE
      this.wallContactOffset += rise * this.wallRun
      if (this.warmShield <= 0)
        this.fluff = Math.max(0, this.fluff - rise / climbSpeed * (this.y < 35 ? .87 : this.y < FOG_LINE ? 1.06 : 1.32))
      this.vy = 0
      this.y = followingFold ? Math.min(target, this.y + rise) : this.y + rise
      this.mantle = 0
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
      if (grabbing) this.wallContactOffset += (this.x - startX) * this.wallNormal.nx + (this.z - startZ) * this.wallNormal.nz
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
        if (canMove(this.x, nextZ)) this.z = nextZ
      }
    }
    if (this.mode === 'glide') this.glideDistance += Math.hypot(this.x - startX, this.z - startZ)
    const world = this.floor === walkingSurface, arch = world && overArch(this.x, this.z)
    const beforeFall = this.y
    if (arch && this.y < 7.55 && this.y + this.vy * dt >= 7.55) this.vy = 0
    this.y += this.vy * dt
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
      const exit = world && pushOut(this.x, this.y, this.z)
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
      this.vy = 0
      this.mode = deep ? 'swim' : 'walk'
      this.pendingSpin = false
      if (this.approach) {
        this.approach = undefined
        this.vx = this.vz = 0
      }
      this.grounded = !deep && floor >= 0 && this.walkable(this.x, this.z) ? this.grounded + dt : 0
      if (this.settled) {
        this.fluff = Math.min(this.available, this.fluff + dt * 5)
        if (this.canCheckpoint(floor)) {
          this.lastSafePosition.x = this.x
          this.lastSafePosition.y = this.y
          this.lastSafePosition.z = this.z
        }
      }
    } else {
      this.grounded = 0
      if (!grabbing && this.mode !== 'glide') this.mode = 'air'
      if (grabbing) this.clearFlight()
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
