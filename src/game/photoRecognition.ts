import { Vector3, type PerspectiveCamera } from 'three'
import { daylight } from '../world/daylightMoods'
import { CLOUD_LINE_V3 } from './v30Contracts'
import { buildings, summits, obstructed as worldObstructed, terrainHeight, type Position } from '../world/archipelagoV2'
import { PHOTO_COMMISSIONS, WILDLIFE_SPECIES, type MoodTag, type PhotoCommissionId, type WildlifeId } from './v26Contracts'

export interface ViewfinderOptions {
  camera: PerspectiveCamera
  liveSightings: readonly (Position & { id: WildlifeId; visible?: boolean })[]
  mood: MoodTag
  island: string
  area: string
  lighthouseGlow?: number
  fireflyGlow?: number
  obstructed?: (x: number, y: number, z: number) => boolean
}

export interface PhotoSubject {
  kind: 'wildlife' | 'commission' | 'landmark'
  id: string
  title: string
  /** Fractions of the full picture, measured from its top left. */
  screenX: number
  screenY: number
  isNew?: boolean
}

const species = new Map(WILDLIFE_SPECIES.map(s => [s.id, s]))
const scratchEye = new Vector3(), scratchNdc = new Vector3(), sightLine = new Vector3()
// Use one silhouette per sea island. The commission already supplies the
// reef lighthouse, and a floating deck alone cannot satisfy the brief.
const cloudViews = Object.values(summits).filter(p => p !== summits.reef).map(p => ({ ...p, y: p.y + 5 }))
const cloudLayers = [CLOUD_LINE_V3, CLOUD_LINE_V3 + 16] // Both veils in atmosphere.ts
function cloudStripY(camera: PerspectiveCamera, point: Position, minDistance: number) {
  const eye = scratchEye, dx = point.x - eye.x, dz = point.z - eye.z
  // The camera's local -Z axis is its sight line. Exclude overhead and
  // straight-down shots even with a very wide lens.
  if (Math.abs(camera.matrixWorld.elements[9]) > .9 || Math.hypot(dx, dz) < minDistance) return
  // Project a strip on the cloud plane towards the silhouette. Near the
  // cloud line keep it out of the immediate foreground. A mountain above
  // the clouds must still leave room for the cloud bank beneath it.
  for (const height of cloudLayers) {
    const crossing = (height - eye.y) / (point.y - eye.y)
    const t = crossing > 0 && crossing < 1 ? Math.max(.25, crossing) : 1
    const cloud = sightLine.set(eye.x + dx * t, height, eye.z + dz * t).project(camera)
    if (cloud.z > -1 && cloud.z < 1 && Math.abs(cloud.x) <= .88 && Math.abs(cloud.y) <= .86) return cloud.y
  }
}
const landmarks = [
  { id: 'summit', title: '四时天风圣殿', ...buildings.tower, y: buildings.tower.y + 3, range: 150 },
  { id: 'mill', title: '合掌水车', ...buildings.mill, y: buildings.mill.y + 3, range: 65 },
  { id: 'shrine', title: '岚山古祠', ...buildings.shrine, y: buildings.shrine.y + 2.6, range: 65 },
  { id: 'onsen', title: '山樱露天汤', ...buildings.bath, y: buildings.bath.y + 1, range: 48 },
]

interface ViewfinderResult {
  primarySubject: PhotoSubject | null
  matchedWildlife: WildlifeId[]
  matchedCommissions: PhotoCommissionId[]
}

/** One per live viewfinder. The shutter copies the id lists before the next scan. */
export class ViewfinderBuffer {
  readonly result: ViewfinderResult = { primarySubject: null, matchedWildlife: [], matchedCommissions: [] }
  private readonly subject: PhotoSubject = { kind: 'landmark', id: '', title: '', screenX: 0, screenY: 0 }
  private readonly inFrameSightings: (Position & { id: WildlifeId })[] = []
  private camera!: PerspectiveCamera
  private obstructed = worldObstructed
  private best = Infinity

  begin(camera: PerspectiveCamera, obstructed: typeof worldObstructed) {
    this.camera = camera
    this.obstructed = obstructed
    this.best = Infinity
    this.result.primarySubject = null
    this.result.matchedWildlife.length = this.result.matchedCommissions.length = 0
    this.inFrameSightings.length = 0
    camera.updateWorldMatrix(true, false)
    scratchEye.setFromMatrixPosition(camera.matrixWorld)
  }

  recordSighting(sighting: Position & { id: WildlifeId }) {
    this.inFrameSightings.push(sighting)
  }

  hasWildlifeNear(id: WildlifeId, center: Position, radius: number) {
    const r2 = radius * radius
    for (let i = 0; i < this.inFrameSightings.length; i++) {
      const s = this.inFrameSightings[i]
      if (s.id === id && (s.x - center.x) ** 2 + (s.z - center.z) ** 2 <= r2) return true
    }
    return false
  }

  private clearRay(direction: Vector3, end: number) {
    // Keep the short foreground segment on close-ups, and always test the
    // final point just outside the subject, even for a fractional last step.
    let d = end < 4.5 ? .6 : .8
    for (;;) {
      const x = scratchEye.x + direction.x * d, y = scratchEye.y + direction.y * d, z = scratchEye.z + direction.z * d
      if (y < terrainHeight(x, z) + .25 || (d <= 160 && this.obstructed(x, y, z))) return false
      if (d >= end) return true
      d = Math.min(end, d < 360 ? Math.min(360, d + 4.5) : d + 14)
    }
  }

  private openCloudView(stripY: number) {
    // Trace the visible cloud band across the centre of the actual frame.
    // Clamp the two 8° offsets inside the picture on narrow portrait lenses.
    const offset = Math.min(.8, Math.tan(8 * Math.PI / 180) * this.camera.projectionMatrix.elements[0])
    let clear = 0
    for (let i = -1; i <= 1; i++) {
      sightLine.set(i * offset, stripY, .5).unproject(this.camera).sub(scratchEye).normalize()
      if (this.clearRay(sightLine, 260)) clear++
      if (clear === 2) return true
    }
    return false
  }

  inFrame(point: Position, min: number, max: number, kind: PhotoSubject['kind'], id: string, title: string, selfRadius = .8) {
    const eye = scratchEye, ndc = scratchNdc
    const dx = point.x - eye.x, dy = point.y - eye.y, dz = point.z - eye.z
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 < min * min || d2 > max * max) return false
    const cloudSea = id === 'comm-cloud-sea'
    ndc.set(point.x, point.y, point.z).project(this.camera)
    if (!(ndc.z > -1 && ndc.z < 1 && Math.abs(ndc.x) <= (cloudSea ? .88 : .82) &&
        Math.abs(ndc.y) <= (cloudSea ? .86 : .78))) return false
    // Leave the camera's immediate surroundings and the subject's own geometry out.
    const dist = Math.sqrt(d2)
    if (!this.clearRay(sightLine.set(dx, dy, dz).normalize(), Math.max(.6, dist - selfRadius))) return false
    if (cloudSea) {
      const stripY = cloudStripY(this.camera, point, min)
      if (stripY === undefined || !this.openCloudView(stripY)) return false
    }
    const score = ndc.x * ndc.x + ndc.y * ndc.y
    // A distant skyline can satisfy a commission behind a close animal.
    // Keep the animal's reticle and title when both are in the same shot.
    if (cloudSea && this.result.primarySubject?.kind === 'wildlife') return true
    if (score < this.best) {
      this.best = score
      const subject = this.subject
      subject.kind = kind
      subject.id = id
      subject.title = title
      subject.screenX = (1 + ndc.x) / 2
      subject.screenY = (1 - ndc.y) / 2
      this.result.primarySubject = subject
    }
    return true
  }
}

/** Standalone queries own their results. Preview callers may reuse a buffer. */
export function inspectViewfinder({ camera, liveSightings, mood, obstructed = worldObstructed,
  lighthouseGlow = daylight.state.lighthouseGlow, fireflyGlow = daylight.state.fireflyGlow }: ViewfinderOptions,
  buffer = new ViewfinderBuffer()) {
  buffer.begin(camera, obstructed)
  const { matchedWildlife, matchedCommissions } = buffer.result
  const eye = scratchEye
  for (const sighting of liveSightings) {
    if (sighting.visible === false) continue
    const animal = species.get(sighting.id)
    const maxRange = animal?.id === 'firefly' ? 58 : 38
    if (animal && buffer.inFrame(sighting, 0, maxRange, 'wildlife', animal.id, animal.name, animal.radius ?? .8)) {
      buffer.recordSighting(sighting)
      if (!matchedWildlife.includes(animal.id)) matchedWildlife.push(animal.id)
    }
  }
  for (const c of PHOTO_COMMISSIONS) {
    if (c.minCameraY !== undefined && eye.y < c.minCameraY) continue
    if (c.minCameraZ !== undefined && eye.z < c.minCameraZ) continue
    if (c.requireGlow === 'lighthouse' && (lighthouseGlow ?? 1) < .22) continue
    if (c.requireGlow === 'firefly' && (fireflyGlow ?? 1) < .22) continue
    if (c.allowedMoods && !c.allowedMoods.includes(mood)) continue
    if (c.requiredWildlife && (!matchedWildlife.includes(c.requiredWildlife) || !buffer.hasWildlifeNear(c.requiredWildlife, c.target, 32))) continue
    if (c.id === 'comm-cloud-sea') {
      const visible = (p: Position) => buffer.inFrame(p, c.minDistance, c.maxDistance, 'commission', c.id, c.title, c.selfRadius)
      if (visible(c.target) || cloudViews.some(visible)) matchedCommissions.push(c.id)
    } else if (buffer.inFrame(c.target, c.minDistance, c.maxDistance, 'commission', c.id, c.title, c.selfRadius ?? 4.5)) {
      matchedCommissions.push(c.id)
    }
  }
  for (const site of landmarks) buffer.inFrame(site, 0, site.range, 'landmark', site.id, site.title, 5.5)
  return buffer.result
}
