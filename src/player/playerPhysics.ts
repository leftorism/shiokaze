import { breakwater, buildings, DECK, docks, flowers, inWarmth, obstructed, spawn, walkingSurface, winds, windSites } from '../world/islandLayout'
import { clamp, distance, FOG_LINE, islandAt, LIMIT, shore } from '../world/islandTerrain'
import type { Point, Position } from '../world/islandTerrain'
import { BoatController, boatDeck, cameraAxes, heading } from './boatController'

export const COYOTE = .13, BUFFER = .12, HOLD = .245, STEP = 1 / 120
export interface Controls {
  forward: number; right: number; yaw: number; run: boolean
  jump: boolean; pressed: boolean; instantSpin?: boolean; interact: boolean; flute: boolean
}
export const idle = (): Controls => ({ forward: 0, right: 0, yaw: 0, run: false, jump: false, pressed: false, interact: false, flute: false })
export type Mode = 'walk' | 'air' | 'glide' | 'climb' | 'swim' | 'boat'
export const near = (player: Position, site: Position, range: number) => distance(player, site) <= range && Math.abs(site.y - player.y) < 3.2

export class PlayerPhysics {
  x = spawn.x
  y = spawn.y
  z = spawn.z
  yaw = 0
  vx = 0
  vy = 0
  vz = 0
  mode: Mode = 'walk'
  capacity = 1
  fluff = 1
  silver = 0
  dew = 0
  spin = 0
  speed = 0
  held = 0
  coyote = 0
  buffer = 0
  pendingSpin = false
  song = 0
  songAt = { ...spawn }
  draft = ''
  lastFlower = ''
  boat = new BoatController()
  awake = new Set<string>()
  private coast = 0
  private reefPermit = false
  private highLaunch = false
  private liftedHigh = false
  private steepEscapeAvailable = true
  millBoost = false
  grounded = 0
  private wingGrace = 0
  private autoGlide = false
  private approach?: Point
  private mantle = 0

  constructor(at = spawn, readonly floor = walkingSurface) {
    this.x = at.x
    this.y = at.y
    this.z = at.z
    if (at.y > Math.max(0, floor(at.x, at.z)) + .06) this.mode = 'air'
    this.reefPermit = this.mode === 'walk' && shore('reef', at.x, at.z) > 2 && at.y >= 20
  }

  get available() { return Math.max(0, this.capacity - Math.floor(this.dew)) }
  get riding() { return this.boat.underway }
  get shadowY() { return this.riding ? boatDeck : Math.max(0, this.floor(this.x, this.z)) }

  get settled() { return this.mode === 'walk' && this.grounded >= .1 && Math.abs(this.vy) < .01 }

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

  private gentle(x: number, z: number) {
    const r = .09
    const east = this.floor(x + r, z), west = this.floor(x - r, z)
    const south = this.floor(x, z + r), north = this.floor(x, z - r)
    if (Math.hypot(east - west, south - north) <= 2 * r * .95) return true
    const center = this.floor(x, z)
    return Math.min(east, west, south, north) < center - 1 &&
      Number(east === center) + Number(west === center) + Number(south === center) + Number(north === center) === 3
  }

  private resetLaunch() {
    this.highLaunch = this.liftedHigh = this.reefPermit = false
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

  playFlute() {
    this.song = 1.6
    this.songAt = { x: this.x, y: this.y + .8, z: this.z }
    const before = this.awake.size
    for (const site of windSites) if (near(this, site, 6)) this.awake.add(site.id)
    return this.awake.size - before
  }

  boardBoat() {
    if (!this.boat.board(this)) return false
    this.placeOnBoat()
    return true
  }

  private placeOnBoat() {
    this.resetLaunch()
    this.steepEscapeAvailable = true
    this.draft = ''
    this.mode = 'boat'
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
      if (distance(this, { x, z }) <= 7.4) return { x, z }
    }
  }

  private leaveBoat(move: Point) {
    this.boat.underway = false
    this.boat.speed = 0
    const landing = this.pierLanding
    this.vy = 7.8
    if (landing) {
      // Semi-implicit Euler crosses the deck on the descending branch.
      const speed = this.vy - 23 * STEP / 2
      const time = (speed + Math.sqrt(speed ** 2 - 46 * (DECK - boatDeck))) / 23
      this.vx = (landing.x - this.x) / time
      this.vz = (landing.z - this.z) / time
      this.coast = time + STEP
    } else {
      if (!move.x && !move.z) move = heading(this.yaw)
      this.vx = move.x * 6.5
      this.vz = move.z * 6.5
      this.coast = .45
    }
    this.mode = 'air'
    this.grounded = 0
  }

  private weather(dt: number) {
    if (inWarmth(this)) { this.dew = 0; this.fluff = this.capacity }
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
    if (this.y >= 23.5) this.liftedHigh = true
    if (this.y > source.y + this.flowerLift(source) || distance(this, source) > 3.5) { this.draft = ''; return }
    this.vy = Math.min(20, Math.sqrt(Math.max(0, source.y + this.flowerLift(source) - this.y) * 44) + 3)
  }

  private fly(dt: number, input: Controls, ring?: Position) {
    if (this.mode !== 'glide') {
      this.mode = 'glide'
      this.speed = Math.max(11, Math.hypot(this.vx, this.vz))
    }
    // Ease around the last buoy toward the pier. Any steering, dive or
    // jump immediately hands the wing back to the pilot.
    if (input.right || input.forward || input.pressed) this.approach = undefined
    if (this.approach) {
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
    const dive = Math.max(input.forward, 0), pull = Math.max(-input.forward, 0)
    const target = dive ? 24 : pull ? 7 : 13
    const lift = pull * clamp((this.speed - 10) * .74, 0, 6.8)
    this.speed += (target - this.speed) * dt * (pull ? 1.1 : .82)
    const sink = 2.25 - this.silver * .25 + dive * 8.2 + pull * 1.1
    this.vy += (-sink + lift - this.vy) * (1 - Math.exp(-dt * (pull ? 5.5 : 4)))
    const direction = heading(this.yaw)
    this.vx = direction.x * this.speed
    this.vz = direction.z * this.speed
    if (ring) {
      const range = distance(this, ring)
      const turn = Math.atan2(ring.x - this.x, this.z - ring.z) - this.yaw
      const error = Math.atan2(Math.sin(turn), Math.cos(turn))
      if (Math.abs(error) < .54 && range < 34) {
        this.yaw += error * dt * (input.right ? .6 : 1.48)
        const glide = (ring.y - .8 - this.y) * this.speed / Math.max(3, range)
        this.vy += (clamp(glide, -9, 5) - this.vy) * dt * 17
      }
      return
    }
    for (const wind of winds) {
      if (!this.awake.has(wind.id)) continue
      const length = distance(wind, wind.to)
      const dx = (wind.to.x - wind.x) / length, dz = (wind.to.z - wind.z) / length
      const along = (this.x - wind.x) * dx + (this.z - wind.z) * dz
      const lateral = (this.x - wind.x) * dz - (this.z - wind.z) * dx
      if (along < -3 || along > length - 6 || Math.abs(lateral) > 4 || Math.abs(this.y - wind.y) > 8) continue
      if (!input.right) {
        const turn = Math.atan2(dx, -dz) - this.yaw
        this.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * dt * 6.5
        this.vx -= lateral * dz * 2
        this.vz += lateral * dx * 2
      }
      this.vx += dx * 16
      this.vz += dz * 16
      this.vy = Math.max(this.vy, .15)
      if (this.y >= 23.5) this.highLaunch = true
    }
  }

  step(dt: number, input: Controls, ring?: Position) {
    this.wingGrace = Math.max(0, this.wingGrace - dt)
    if (input.pressed || this.mode !== 'glide' || ring || input.instantSpin) {
      this.autoGlide = false
      this.approach = undefined
    }
    this.spin = Math.max(0, this.spin - dt)
    this.song = Math.max(0, this.song - dt)
    this.coast = Math.max(0, this.coast - dt)
    this.mantle = Math.max(0, this.mantle - dt)
    const move = cameraAxes(input.yaw, input.forward, input.right)
    const moving = !!(move.x || move.z)
    this.weather(dt)
    if (input.flute) this.playFlute()
    if (this.riding) {
      if (input.interact || input.pressed) { this.placeOnBoat(); this.leaveBoat(move); return }
      this.boat.step(dt, input.forward, input.right)
      this.placeOnBoat()
      return
    }
    if (input.interact) {
      const dock = docks.find(site => near(this, site.bell, 2.45))
      if (dock) this.boat.call(dock)
      else if (this.boardBoat()) return
      else if (windSites.some(site => near(this, site, 6))) this.playFlute()
    }
    const floorAt = (x: number, z: number) => Math.max(0, this.floor(x, z))
    const under = floorAt(this.x, this.z)
    const walking = this.mode === 'walk' && this.y <= under + .08
    const swimming = this.mode === 'swim'
    const stable = walking && this.gentle(this.x, this.z)
    if (swimming || (walking && this.y < 10)) this.resetLaunch()
    const launching = walking && this.y >= 23.5 && islandAt(this.x, this.z)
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
      this.fluff--
      this.vy = 10.6 * (1 + .12 * this.silver)
      this.spin = .42
      this.mode = 'air'
      this.buffer = 0
    }
    if (!input.jump) { this.held = 0; this.pendingSpin = false }
    if (!this.draft && !this.coast && (this.held >= HOLD || (this.mode === 'glide' && (this.wingGrace > 0 || this.autoGlide))) && (this.mode === 'glide' || (this.mode === 'air' && this.vy <= 1))) {
      this.fly(dt, input, ring)
      if (this.liftedHigh || (under >= 23.5 && this.y >= 23.5 && shore('reef', this.x, this.z) < 0 && islandAt(this.x, this.z))) this.highLaunch = true
    } else {
      if (this.mode === 'glide') this.mode = 'air'
      const pace = swimming ? 3.5 : input.run ? 8.6 : 5.8
      const ease = this.coast > 0 ? 0 : 1 - Math.exp(-dt * (walking ? 20 : 7))
      this.vx += (move.x * pace - this.vx) * ease
      this.vz += (move.z * pace - this.vz) * ease
      if (moving && !this.coast) this.yaw = Math.atan2(move.x, -move.z)
      const preparing = this.pendingSpin && input.jump && this.held < HOLD && this.vy < 0
      this.vy -= (preparing ? 9 : 23) * dt
    }
    const nextX = clamp(this.x + this.vx * dt, -LIMIT, LIMIT)
    const nextZ = clamp(this.z + this.vz * dt, -LIMIT, LIMIT)
    const rim = shore('reef', nextX, nextZ)
    if (rim < -1) this.reefPermit = false
    if (rim >= -.25 && this.highLaunch && this.mode === 'glide' && this.y >= 19.5) this.reefPermit = true
    const blocked = (x: number, z: number) => (!this.reefPermit && shore('reef', x, z) >= -.25) || obstructed(x, this.y, z, this)
    const target = floorAt(nextX, nextZ)
    if (this.reefPermit && rim >= 0 && this.y >= 19 && this.y < 20 && target >= this.y &&
        (this.mode === 'glide' || this.mode === 'air')) this.y = 20
    const travel = Math.hypot(this.vx, this.vz) * dt
    const stepUp = travel * .92 + 1e-6
    // A cross-slope shuffle must not bypass the cost of climbing.
    const uphill = target > under + 1e-5
    const steep = uphill && !this.gentle(nextX, nextZ)
    const bathStep = walking && this.floor === walkingSurface && distance(this, buildings.bath) < 2.65
    const stride = bathStep ? .14 : steep ? 0 : stepUp
    const wall = target > this.y + stride
    const ahead = floorAt(this.x + move.x * .55, this.z + move.z * .55)
    // The glazed lantern has no handholds. Jump to its rim instead.
    const lamp = this.floor === walkingSurface && distance({ x: nextX, z: nextZ }, breakwater) < .91
    const grabbing = !lamp && moving && !blocked(nextX, nextZ) && !this.draft && this.fluff > 0 && this.vy <= 0 &&
      (wall || (this.mode === 'climb' && ahead > this.y + .1) || (input.run && ahead > this.y + .65))
    if (grabbing) {
      this.mode = 'climb'
      this.fluff = Math.max(0, this.fluff - dt * (this.y < 35 ? .87 : this.y < FOG_LINE ? 1.06 : 1.32))
      this.vy = 0
      this.y += dt * 4.6 * (1 + this.silver * .22)
      this.mantle = 0
    } else if (this.mode === 'climb') {
      this.mode = 'air'
      if (moving && ahead <= this.y + .15 && ahead >= this.y - .4 &&
        this.gentle(this.x + move.x * .55, this.z + move.z * .55)) {
        this.vy = 3.6
        this.mantle = .22
      }
    }
    if (target <= this.y + stride && !blocked(nextX, nextZ)) {
      this.x = nextX
      this.z = nextZ
    } else if (!grabbing) {
      if (!blocked(nextX, this.z) && floorAt(nextX, this.z) <= this.y + 1e-6) this.x = nextX
      if (!blocked(this.x, nextZ) && floorAt(this.x, nextZ) <= this.y + 1e-6) this.z = nextZ
    }
    const floor = this.floor(this.x, this.z)
    this.y += this.vy * dt
    const snap = (walking || this.mantle > 0) ? Math.max(.14, travel * 1.15) : 0
    if (!grabbing && this.vy <= 0 && this.y <= Math.max(0, floor) + snap) {
      this.y = Math.max(0, floor)
      this.vy = 0
      this.mode = floor < 0 ? 'swim' : 'walk'
      this.liftedHigh = false
      if (this.y < 10) this.resetLaunch()
      this.pendingSpin = false
      if (this.approach) {
        this.approach = undefined
        this.vx = this.vz = 0
      }
      this.grounded = floor >= 0 && this.gentle(this.x, this.z) ? this.grounded + dt : 0
      if (this.settled) this.fluff = Math.min(this.available, this.fluff + dt * 5)
    } else {
      this.grounded = 0
      if (!grabbing && this.mode !== 'glide') this.mode = 'air'
      if (launching && launching !== 'reef' && !this.draft && !grabbing) this.highLaunch = true
    }
  }
}
