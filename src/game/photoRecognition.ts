import { Vector3, type PerspectiveCamera } from 'three'
import { daylight } from '../world/daylightMoods'
import { buildings, obstructed as worldObstructed, terrainHeight, type Position } from '../world/archipelagoV2'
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
const scratchEye = new Vector3(), scratchNdc = new Vector3()
const landmarks = [
  { id: 'summit', title: '云顶天风台', ...buildings.tower, y: buildings.tower.y + 3, range: 150 },
  { id: 'mill', title: '竹溪水车', ...buildings.mill, y: buildings.mill.y + 3, range: 65 },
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

  inFrame(point: Position, min: number, max: number, kind: PhotoSubject['kind'], id: string, title: string, selfRadius = .8) {
    const eye = scratchEye, ndc = scratchNdc
    const dx = point.x - eye.x, dy = point.y - eye.y, dz = point.z - eye.z
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 < min * min || d2 > max * max) return false
    ndc.set(point.x, point.y, point.z).project(this.camera)
    if (!(ndc.z > -1 && ndc.z < 1 && Math.abs(ndc.x) <= .82 && Math.abs(ndc.y) <= .78)) return false
    // Leave the camera's immediate surroundings and the subject's own geometry out.
    const dist = Math.sqrt(d2), end = Math.max(.6, dist - selfRadius)
    for (let i = 0; i <= 4; i++) {
      const t = (.6 + (end - .6) * i / 4) / dist
      const x = eye.x + dx * t, y = eye.y + dy * t, z = eye.z + dz * t
      if (y < terrainHeight(x, z) || this.obstructed(x, y, z)) return false
    }
    const score = ndc.x * ndc.x + ndc.y * ndc.y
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
    if (buffer.inFrame(c.target, c.minDistance, c.maxDistance, 'commission', c.id, c.title, c.selfRadius ?? 4.5)) matchedCommissions.push(c.id)
  }
  for (const site of landmarks) buffer.inFrame(site, 0, site.range, 'landmark', site.id, site.title, 5.5)
  return buffer.result
}
