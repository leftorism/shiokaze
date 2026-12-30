import { classifyCourseVersion, classifySaveSlot, COURSE_VERSION } from './saveSchema'
import { DEFAULT_COMFORT_SETTINGS, EXPLORE_GRID_DIM, MAP_VERSION_V3, MIRROR_CAUSEWAY, MIRROR_ECHO_SPOTS, queryMirrorCausewayDeck, SKY_ISLANDS_V3, RESONANCE_CHIME_RINGS, explorationTileKey,
  type ComfortCameraSettings } from './v30Contracts'
import { anchor, atTeaRest, bambooCreek, braveMomo, bridgeDeck, buildings, clamp, distance, docks, easels, flowers, islandAt, islandIds, islands, islandStops, organPipes, syncMooredSkiff, syncStoryFixtures,
  DECK, LIMIT, neighbors, onPier, safeFooting, seaArch, shore, skiAxis, skiStartZ, spawn, starSprings, steps, summits, teaRest, travelers, trialSigns, walkingSurface, windSites, worldFruitSites,
  type Island, type Point, type Position } from '../world/archipelagoV2'
import { MOODS, type DaylightController } from '../world/daylightMoods'
import { PHOTO_COMMISSIONS, WILDLIFE_SPECIES, type MoodTag, type PhotoCommissionId, type PhotoSnapRecord, type WildlifeId } from './v26Contracts'
import { boatDeck } from '../player/boatController'
import { near, PlayerPhysics, STEP, supportedGardenAt } from '../player/playerPhysics'
import { islandPrintCount, restoreGyotakuRecords, type GyotakuRecords } from './anglingAndGyotaku'
import { CAMERA_MODE_LABELS, KEEPSAKE_OUTFITS, LOTUS_BOUNCE_SITES, NATURAL_LAWS, PAINTERLY_STYLES, SOUND_POSTCARDS,
  type CameraMode, type GuidingWindTarget, type IslandId, type NaturalLawId, type OutfitId, type SoundPostcardSpec } from './v25Contracts'

export { braveMomo, neighbors, travelers }
export type Neighbor = keyof typeof neighbors
export type Traveler = keyof typeof travelers
export type TalkableResident = Neighbor | Traveler
type JourneyPlayer = PlayerPhysics & {
  setResidents?: (sites: readonly Position[]) => void
  passedRings?: Set<string>
  koiEscortSeconds?: number
}
export const travelerNames = Object.keys(travelers) as Traveler[]
export const isTraveler = (name: TalkableResident): name is Traveler => Object.hasOwn(travelers, name)
export const activities = { battledore: buildings.court, flightTrial: buildings.mill, regatta: trialSigns.regatta, skyglide: trialSigns.skyglide }
export type Activity = keyof typeof activities
export const names = Object.keys(neighbors) as Neighbor[]
export const talkableNames = [...names, ...travelerNames]
const stages = ['meet_songbo', 'first_glide', 'first_climb', 'free_roam'] as const
export type OnboardingStage = typeof stages[number]
export interface UnlockedTools { sailboat: boolean; fishingRod: boolean; hagoita: boolean; reedFlute: boolean }
export interface WorldStory {
  summitChimeHung: boolean
  rallyBanner: boolean
  fisheryCurtain: boolean
  yunParasol: boolean
  momoBrave: boolean
  firstBuds: boolean
  acheVane: boolean
  liyinChimes: boolean
  leafBoatLaunched: boolean
  leafBoatFound: boolean
  ginzanWarmth: boolean
  koiCompanion: boolean
}
const freshQuests = () => ({
  summitChimeHung: false, rallyBanner: false, fisheryCurtain: false, yunParasol: false,
  telescope: false, summerEma: false, bottleRead: false,
  canOpener: false, cocoaShared: false, teaBasket: false, firstBuds: false, catPromise: false, luckyShell: false,
  flowersPressed: false, leafBoatLaunched: false, leafBoatFound: false, bellDelivered: false,
  footbath: false, sweetPotato: false, galleryHeard: false, keeperFocus: false, captainStory: false,
  towelSecret: false, autumnStory: false, ginzanWarmth: false, koiCompanion: false,
  waterfallPostcardFound: false, waterfallPostcardDelivered: false, regattaCleared: false, skyglideCleared: false,
  momoBrave: false, acheVane: false, liyinChimes: false, teaParcel: false, bellRequest: false, homecoming: false,
})
export type Reward = `fruit-${number}` | OutfitId
const isOutfit = (id: string): id is OutfitId => KEEPSAKE_OUTFITS.some(item => item.id === id)
export const postcardNames = easels.map(site => site.name)
const sketchAliases = new Map([
  ['竹林水车', '合掌水车'], ['樱见汤岛', '吉野千樱'], ['红叶岚岛', '岚山红叶'],
])
// The map remembers small patches of trail, even on an island visited out of order.
const tile = (at: Point & { y?: number }) => explorationTileKey(at.x, at.z, at.y ?? 0)
const springPier = docks.find(d => d.id === 'spring')!
const skiStart = anchor(skiAxis(skiStartZ), skiStartZ)
const ascentRing = RESONANCE_CHIME_RINGS.find(r => r.id === 'res-8')!
const relayRing = RESONANCE_CHIME_RINGS.find(r => r.id === 'res-9')!
const onGarden = (p: PlayerPhysics) => p.mode === 'walk' || p.mode === 'climb' || p.settled
  ? supportedGardenAt(p)
  : SKY_ISLANDS_V3.find(s => Math.abs(p.y - s.deckY) <= .55 && distance(p, s) <= s.radius)
const spawnIsland = islandAt(spawn.x, spawn.z) ?? 'spring'
const starterTools = (): UnlockedTools => ({ sailboat: true, fishingRod: false, hagoita: false, reedFlute: true })
const topStep = anchor(-668, 420)
const mistBank = anchor(-1240, 320)
const nightVoice = SOUND_POSTCARDS.find(spec => spec.nightPreferred)
const islandActions = {
  scope: ['透过青铜远望镜远眺群岛', '金色的光在树梢闪了一下。还没找到的风绒露和没醒的旋风花，都用小星圈标在旅图上了。'],
  bottle: ['拾读海潮短笺', '「昨夜替你守灯，发现船也会眨眼。」底下又添了一行小字。「那是我拿饭盒盖，反光给你报平安。」'],
  bath: ['泡一泡滨海暖足汤', '脚趾尖先暖起来，接着是翅尖。春汤暖身 180 秒，风绒已满，山雾也结不成露。'],
  ema: ['挂上禾风的四时绘马', '「愿远行的人总能赶上晚饭。」隔壁一块写着「晚点也没关系，我会留锅里的。」禾风把两块牌子系在了一起。'],
  potato: ['品尝刚煨熟的蜜烤红薯', '掰开的红薯冒着甜雾。还有半个，埋回灰里留给下一位。暖身 180 秒，风绒已满，不怕凝露。'],
  chimes: ['拂响五音琉璃风铃阵', '从海蓝到琥珀，五声刚好走完整条回廊。最后一声，海浪替你接住了。'],
  organ: ['轻叩潮音石柱', '石头里住着退潮时的海。沿着沙滩跑一跑，听它追上你的脚步。'],
  windsock: ['读一读风信木牌', '风往西北吹时，把背包扣好。去白垩塔前吹笛，循风铃的蓝丝带飞回紫阳花崖。'],
} as const
export type IslandAction = keyof typeof islandActions
const stopIds = Object.keys(islandActions) as IslandAction[]
const bells = [76, 79, 81, 84, 86] as const
export const finds = worldFruitSites
export interface Interaction { label: string; start?: () => void }
export type Candidate = Interaction & { site: Position; radius: number; enabled?: () => boolean; tool?: keyof UnlockedTools }
export interface JourneyHooks {
  talk?(neighbor: TalkableResident): void
  play?(activity: Activity): void
  score?(area: string, mode: PlayerPhysics['mode']): void
  journal?(expedition: Expedition): void
  summit?(): void
  bell?(): void
  mirrorEcho?(spot: typeof MIRROR_ECHO_SPOTS[number], complete: boolean): void
  landingHint?(): void
  corridorChime?(index: number, isEcho: boolean): void
  flute?(): void
  island?(id: IslandAction, text: string, notes: readonly number[]): void
}
export const saveKey = 'shiokaze.journey.2'
const photoKey = 'shiokaze.photos.1'
const albumLimit = 14
const validMood = (value: unknown): value is MoodTag => MOODS.some(mood => mood === value)
// Keep full-resolution exports and arbitrary URLs out of the thumbnail store.
const thumbnail = (value: unknown) => typeof value === 'string' && value.length <= 96000 &&
  /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : undefined
const mapVersion = MAP_VERSION_V3
const legacyKey = 'shiokaze.journey.1'
const timedRecords = ['bestFlight', 'bestRegatta', 'bestSkyglide'] as const
const unknownVersion = (data: unknown) =>
  classifySaveSlot(data) === 'future_or_unknown' || classifyCourseVersion(data) === 'future_or_unknown'
const freshRun = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)
function parseSlot(raw: string | null) {
  const data = JSON.parse(raw ?? '{}')
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid save')
  // A later schema may also version its runs differently.
  if (unknownVersion(data)) return data
  if (('runId' in data || 'revision' in data) &&
      (typeof data.runId !== 'string' || !data.runId || !Number.isSafeInteger(data.revision) || data.revision < 1))
    throw Error('Invalid journey version')
  return data
}
function safePosition(at: Position | undefined, version: unknown, residents: readonly Position[]) {
  if (version !== mapVersion || !at || !Number.isFinite(at.x) || !Number.isFinite(at.z) || !Number.isFinite(at.y) ||
      Math.max(Math.abs(at.x), Math.abs(at.z)) > LIMIT) return
  // Sample at the saved foot height so a bridge and its hidden shelf stay separate.
  const sameLayer = (height: number) => Math.abs(height - at.y) <= 1.2 + 1e-8
  const sample = (x: number, z: number) => {
    if (Math.max(Math.abs(x), Math.abs(z)) > LIMIT) return
    // Apply the live checkpoint inset before sampling, including during recovery.
    // The curved detours and the open boat channel keep their own layers.
    const road = MIRROR_CAUSEWAY, gate = road.torii, margin = .45
    if (sameLayer(road.deckY) && Math.abs(x - road.x) <= road.halfWidth &&
        z >= road.zStart && z <= road.zEnd && Math.abs(z - gate.z) > gate.channelHalfWidthZ) {
      x = clamp(x, road.x - road.halfWidth + margin, road.x + road.halfWidth - margin)
      z = clamp(z, road.zStart + margin, road.zEnd - margin)
      if (Math.abs(z - gate.z) < gate.channelHalfWidthZ + margin)
        z = gate.z + Math.sign(z - gate.z) * (gate.channelHalfWidthZ + margin)
    }
    const clear = (height: number) => safeFooting(x, height, z) && !residents.some(site =>
      height < site.y + 1.8 && height + 1.55 > site.y && Math.hypot(x - site.x, z - site.z) < .72 - 1e-8)
    const y = walkingSurface(x, z, at.y)
    if (sameLayer(y) && clear(y)) return { x, y, z }
    // Live traversal ignores decks more than 85 cm overhead so players
    // can walk beneath them. Old checkpoints can sit up to 1.2 m low.
    const deck = bridgeDeck(x, z)
    if (deck !== undefined && deck !== y && sameLayer(deck) &&
        walkingSurface(x, z, deck) === deck && clear(deck)) return { x, y: deck, z }
  }
  const exact = sample(at.x, at.z)
  if (exact) return exact
  // Outward search at 10 cm resolution, including the four axes at 2.5 m.
  for (let i = 1; i <= 25; i++) {
    const radius = i / 10, count = 4 * Math.ceil(i * Math.PI / 2)
    for (let j = 0; j < count; j++) {
      const angle = j * Math.PI * 2 / count
      const spot = sample(at.x + radius * Math.cos(angle), at.z + radius * Math.sin(angle))
      if (spot) return spot
    }
  }
}

// Step out radially on the tea terrace. At the exact centre, favour the
// table side. Check the live floor and fixtures before accepting a landing.
function teaLanding(from: Position, residents: readonly Position[]) {
  const angle = Math.atan2(from.z - teaRest.z, from.x - teaRest.x)
  for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
    const a = angle + turn * Math.PI / 4
    const at = safePosition({ x: teaRest.x + 1.12 * Math.cos(a), y: teaRest.y, z: teaRest.z + 1.12 * Math.sin(a) }, mapVersion, residents)
    if (at) return at
  }
}

export class Expedition {
  onboarding: OnboardingStage = 'meet_songbo'
  private climbedInOnboarding = false
  tools: UnlockedTools = starterTools()
  quests = freshQuests()
  hasMainChime = false
  get worldStory(): Readonly<WorldStory> { return this.quests }
  get summitChimeHung() { return this.quests.summitChimeHung }
  get lastSafePosition() { return this.player.lastSafePosition }
  get ensembleVoices() {
    const q = this.quests
    return 1 + [q.rallyBanner, q.fisheryCurtain, q.yunParasol, q.momoBrave, q.acheVane, q.liyinChimes].filter(Boolean).length
  }
  visited = new Set<Island>([spawnIsland])
  visitedGardens = new Set<string>()
  // Until the first landing or lift, a restored checkpoint is the origin.
  // -1 records a return to land or water even before a new checkpoint settles.
  private departureIndex?: number
  private explored = new Set([tile(spawn)])
  charted(at: Point & { y?: number }) { return this.explored.has(tile(at)) }
  postcards = new Set<string>()
  recordedVoices = new Set<string>()
  private mirrorStage = 0
  private mirrorStill = 0
  private landingHintSeen = false
  get mirrorEchoCount() { return this.mirrorStage }
  get mirrorEchoComplete() { return this.mirrorStage === MIRROR_ECHO_SPOTS.length }
  photographedWildlife = new Set<WildlifeId>()
  completedCommissions = new Set<PhotoCommissionId>()
  acknowledgedCommissions = new Set<PhotoCommissionId>()
  photoSaved = true
  photoAlbum: PhotoSnapRecord[] = []
  discoveredLaws = new Set<NaturalLawId>()
  guidingTargetId: IslandId | 'summit' | 'harbor' | null = null
  rewards = new Set<Reward>()
  outfits = new Set<OutfitId>()
  met = new Set<Neighbor>()
  metTravelers = new Set<Traveler>()
  bestRally = 0
  bestFlight = 0
  bestRegatta = 0
  bestSkyglide = 0
  longestGlide = 0
  private dirtyCheckpoint = false
  get wearingHat() { return this.outfits.has('hat') }
  set wearingHat(value: boolean) {
    if (value && this.rewards.has('hat')) this.outfits.add('hat')
    else this.outfits.delete('hat')
  }
  comfortSettings: ComfortCameraSettings = { ...DEFAULT_COMFORT_SETTINGS }
  cameraMode: CameraMode = 'comfort'
  musicVolume = 1
  ambientVolume = 1
  sfxVolume = 1
  volume = .65
  muted = false
  style = 0
  mood: MoodTag = 'day'
  autoDaylight = false
  gyotaku: GyotakuRecords = {}
  introSeen = false
  saved = true
  corrupt = false
  stale = false
  runId = freshRun()
  revision = 0
  hooks: JourneyHooks = {}
  private lastRaw: string | null = null
  private lastScore = ''
  private lastPipe = -1
  private chimeZone = -1
  private chimeStart = -1
  private chimeExit = -1
  private echoes: { end: number; ticks: number }[] = []
  private lastCheckpoint: Position = { ...spawn }
  private resetFailed = false
  private protection = ''
  private pendingBackupRaw: string | null = null
  get readOnly() { return !!this.protection || this.stale }
  private phase?: ReturnType<DaylightController['snapshot']>
  get saveWarning() {
    if (this.protection) return this.protection
    if (this.stale) return '另一标签页已更新旅程。本页已停止保存，请刷新后继续。'
    if (this.resetFailed) return '新旅程未能保存，原档已保留。请检查存储空间或权限后重新开启。'
    if (this.corrupt) return '存档读取异常，原档已保留。确认「开启新旅程」才会覆盖。'
    return this.saved ? '' : '浏览器无法保存，进度仅在本次旅行中保留。'
  }

  constructor(public player: JourneyPlayer, private readonly clock?: DaylightController) {
    this.syncFixtures()
    let migrate = false
    let courseBackfill: Record<string, unknown> | undefined
    try {
      const raw = this.lastRaw = localStorage.getItem(saveKey) ?? null
      if (raw !== null) {
        const data = parseSlot(raw)
        if (unknownVersion(data)) {
          this.protection = '存档来自更新版本或格式未知，已开启只读保护。原档已保留。'
          this.saved = false
          // Display known scores without interpreting an unfamiliar journey schema.
          for (const key of [...timedRecords, 'bestRally'] as const)
            if (Number.isFinite(data[key]) && data[key] > 0) this[key] = data[key]
        } else {
          if (classifySaveSlot(data) === 'supported-legacy' || classifyCourseVersion(data) === 'supported-legacy')
            this.pendingBackupRaw = raw
          migrate = this.restore(data)
          // No timers or checkpoint changed. Upgrade only the course tag,
          // preserving the existing journey revision and all other fields.
          if (!migrate && this.pendingBackupRaw !== null) courseBackfill = data
        }
      } else {
        const legacy = localStorage.getItem(legacyKey)
        // A damaged v1 file must never lock a clean v2 slot.
        if (legacy) try { this.readPreferences(parseSlot(legacy)); migrate = true } catch { /* leave v1 untouched */ }
      }
    } catch { this.corrupt = true; this.saved = false }
    if (clock && !clock.restore(this.phase)) clock.reset(this.mood, this.autoDaylight)
    this.apply()
    this.syncBoat()
    this.player.snapPrevPose()
    this.lastCheckpoint = { ...this.lastSafePosition }
    if (migrate) this.save()
    else if (courseBackfill) this.commit(false, courseBackfill)
  }
  private readPreferences(data: ReturnType<typeof parseSlot>) {
    const prefs = data.comfortSettings
    if (prefs) this.comfortSettings = {
      baseFov: [52, 58, 64].includes(prefs.baseFov) ? prefs.baseFov : DEFAULT_COMFORT_SETTINGS.baseFov,
      antiVimsEnabled: typeof prefs.antiVimsEnabled === 'boolean' ? prefs.antiVimsEnabled : DEFAULT_COMFORT_SETTINGS.antiVimsEnabled,
      centerAnchorDot: typeof prefs.centerAnchorDot === 'boolean' ? prefs.centerAnchorDot : DEFAULT_COMFORT_SETTINGS.centerAnchorDot,
    }
    if (PAINTERLY_STYLES.some(style => style.index === data.style)) this.style = data.style
    if (typeof data.cameraMode === 'string' && Object.hasOwn(CAMERA_MODE_LABELS, data.cameraMode)) this.cameraMode = data.cameraMode
    for (const key of ['volume', 'musicVolume', 'ambientVolume', 'sfxVolume'] as const)
      if (Number.isFinite(data[key])) this[key] = clamp(data[key], 0, 1)
    this.muted = data.muted === true
    this.gyotaku = restoreGyotakuRecords(data.gyotaku)
  }
  private restore(data: ReturnType<typeof parseSlot>) {
    this.readPreferences(data)
    if (data.runId) { this.runId = data.runId; this.revision = data.revision }
    this.introSeen = data.introSeen === true
    this.landingHintSeen = data.landingHintSeen === true
    if (Number.isInteger(data.mirrorEchoCount) && data.mirrorEchoCount >= 0 && data.mirrorEchoCount <= MIRROR_ECHO_SPOTS.length)
      this.mirrorStage = data.mirrorEchoCount
    if (validMood(data.mood)) this.mood = data.mood
    this.autoDaylight = data.autoDaylight === true
    this.phase = data.daylightPhase
    const has = (list: unknown, key: string) => Array.isArray(list) && list.includes(key)
    for (const site of [...windSites, ...LOTUS_BOUNCE_SITES]) if (has(data.awake, site.id)) this.player.awake.add(site.id)
    for (const name of Array.isArray(data.postcards) ? data.postcards : []) {
      const current = sketchAliases.get(name) ?? name
      if (postcardNames.includes(current)) this.postcards.add(current)
    }
    for (const { id } of SOUND_POSTCARDS) if (has(data.recordedVoices, id)) this.recordedVoices.add(id)
    for (const { id } of WILDLIFE_SPECIES) if (has(data.photographedWildlife, id)) this.photographedWildlife.add(id)
    for (const { id } of PHOTO_COMMISSIONS) if (has(data.completedCommissions, id)) {
      this.completedCommissions.add(id)
      if (has(data.acknowledgedCommissions, id)) this.acknowledgedCommissions.add(id)
    }
    this.photoSaved = data.photoSaved !== false
    this.restorePhotos()
    for (const { id } of NATURAL_LAWS) if (has(data.discoveredLaws, id)) this.discoveredLaws.add(id)
    if ([...islandIds, 'summit', 'harbor'].includes(data.guidingTargetId)) this.guidingTargetId = data.guidingTargetId
    for (const key of data.mapVersion === mapVersion && Array.isArray(data.explored) ? data.explored : []) {
      if (Number.isInteger(key) && key >= 0 && key < 2 * EXPLORE_GRID_DIM ** 2) this.explored.add(key)
    }
    for (const id of islandIds) if (has(data.visited, id)) this.visited.add(id)
    for (const s of SKY_ISLANDS_V3) if (has(data.visitedGardens, s.id)) this.visitedGardens.add(s.id)
    for (const name of names) if (has(data.met, name)) this.met.add(name)
    for (const name of travelerNames) if (has(data.metTravelers, name)) this.metTravelers.add(name)
    for (const item of Array.isArray(data.rewards) ? data.rewards : []) {
      if (typeof item !== 'string') continue
      if (isOutfit(item)) this.rewards.add(item)
      if (!/^fruit-([1-9]|[12][0-9]|30)$/.test(item)) continue
      // v2 used 2..7 exclusively for gifts. Translate once before committing map 30.
      const index = Number(item.slice(6))
      const legacyGift = data.mapVersion !== mapVersion && index >= 2 && index <= 7
      this.rewards.add(`fruit-${legacyGift ? index + 23 : index}`)
    }
    for (const key of ['hagoita', 'fishingRod'] as const) this.tools[key] = data.tools?.[key] === true
    for (const key of Object.keys(this.quests) as (keyof typeof this.quests)[]) this.quests[key] = data.quests?.[key] === true
    if (stages.includes(data.onboarding)) this.onboarding = data.onboarding
    this.climbedInOnboarding = data.climbedInOnboarding === true
    this.hasMainChime = data.hasMainChime === true
    if (Number.isFinite(data.longestGlide) && data.longestGlide > 0) this.longestGlide = data.longestGlide
    this.bestRally = Number.isSafeInteger(data.bestRally) && data.bestRally > 0 ? data.bestRally : 0
    if (this.pendingBackupRaw === null) for (const key of timedRecords)
      if (Number.isFinite(data[key]) && data[key] > 0) this[key] = data[key]
    if (Array.isArray(data.outfits)) {
      for (const { id } of KEEPSAKE_OUTFITS) if (this.rewards.has(id) && has(data.outfits, id)) this.outfits.add(id)
    } else {
      if (data.wearingHat === true) this.rewards.add('hat')
      this.wearingHat = data.wearingHat !== false
    }
    const old = data.lastSafePosition
    this.reconcile()
    const safe = safePosition(old, data.mapVersion, this.residentSites)
    let at = safe ?? (data.mapVersion === mapVersion && old && this.quests.firstBuds && atTeaRest(old)
      ? teaLanding(old, this.residentSites) : undefined)
    const yaw = at && Number.isFinite(data.yaw) ? data.yaw : spawn.yaw
    if (!at) {
      // The shoreline allowance includes the entire old pier and its berth.
      const islandDock = Number.isFinite(old?.x) && Number.isFinite(old?.z) &&
        docks.find(d => data.mapVersion === mapVersion && this.visited.has(d.id) && shore(d.id, old.x, old.z) >= -30)
      at = islandDock ? { x: islandDock.x, y: DECK, z: islandDock.start } : { ...spawn }
      this.dirtyCheckpoint = true
    }
    Object.assign(this.player, at, { yaw, mode: 'walk', waterY: 0, vx: 0, vy: 0, vz: 0 })
    // A validated checkpoint already includes its layer (e.g. arch crown).
    // Preserve it even if we save again before the first physics tick.
    if (safe) Object.assign(this.player.lastSafePosition, safe)
    else this.player.lastSafePosition = at
    const id = islandAt(at.x, at.z)
    const dock = docks.find(d => d.id === id || onPier(d, at.x, at.z))
    if (dock) this.player.boat.call(dock)
    // Commit once, after the constructor restores the clock and applies rewards.
    return !safe || safe.x !== old.x || safe.y !== old.y || safe.z !== old.z ||
      (this.pendingBackupRaw !== null && (!this.revision || timedRecords.some(key => key in data))) ||
      (this.quests.ginzanWarmth && data.quests?.ginzanWarmth !== true)
  }

  private restorePhotos() {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(photoKey) ?? '[]')
      if (!Array.isArray(data)) return
      for (const photo of data) {
        if (this.photoAlbum.length >= albumLimit) break
        if (typeof photo?.id !== 'string' || !photo.id.startsWith(this.runId + '/') ||
            typeof photo.title !== 'string' || typeof photo.area !== 'string' || !validMood(photo.mood) ||
            !['wildlife', 'commission', 'vista'].includes(photo.kind)) continue
        const { id, kind, mood, title, area } = photo
        const commissions = PHOTO_COMMISSIONS.filter(c => Array.isArray(photo.commissions) && photo.commissions.includes(c.id)).map(c => c.id)
        const wildlife = WILDLIFE_SPECIES.filter(s => Array.isArray(photo.wildlife) && photo.wildlife.includes(s.id)).map(s => s.id)
        this.photoAlbum.push({ id, kind, mood, title: title.slice(0, 96), area: area.slice(0, 64),
          commissions, wildlife, dataUrl: thumbnail(photo.dataUrl) })
      }
    } catch { /* Damaged prints never lock the journey slot. */ }
  }
  acknowledgeCommission(id: PhotoCommissionId): boolean {
    if (!this.completedCommissions.has(id) || this.acknowledgedCommissions.has(id)) return false
    this.acknowledgedCommissions.add(id)
    this.save()
    return true
  }
  recordPhotograph(result: {
    wildlife: WildlifeId[]; commissions: PhotoCommissionId[]; title: string; mood: MoodTag; area: string; dataUrl?: string
  }) {
    const newWildlife = WILDLIFE_SPECIES.filter(s => result.wildlife.includes(s.id) && !this.photographedWildlife.has(s.id))
    const newCommissions = PHOTO_COMMISSIONS.filter(c => result.commissions.includes(c.id) && !this.completedCommissions.has(c.id))
    for (const s of newWildlife) this.photographedWildlife.add(s.id)
    for (const c of newCommissions) this.completedCommissions.add(c.id)
    this.photoAlbum.unshift({
      id: this.runId + '/' + freshRun(), title: result.title.slice(0, 96), area: result.area.slice(0, 64), mood: result.mood,
      kind: result.commissions.length ? 'commission' : result.wildlife.length ? 'wildlife' : 'vista',
      commissions: [...result.commissions], wildlife: [...result.wildlife], dataUrl: thumbnail(result.dataUrl),
    })
    if (this.photoAlbum.length > albumLimit) this.photoAlbum.length = albumLimit
    // Commit progress first. A stale tab cannot replace the current journey's prints.
    this.photoSaved = true
    if (this.save()) {
      try { localStorage.setItem(photoKey, JSON.stringify(this.photoAlbum)) }
      catch {
        // Keep the print in memory. Persist its status separately from the unlocks.
        this.photoSaved = false
        this.save()
      }
    } else this.photoSaved = false
    return { newWildlife, newCommissions, photoSaved: this.photoSaved }
  }

  syncBoat() {
    const { boat, riding } = this.player
    syncMooredSkiff(boat.x, boat.z, boat.yaw, !riding)
  }
  siteFor(name: TalkableResident) {
    if (name === '栗婶' && this.quests.firstBuds) return teaRest
    if (isTraveler(name)) return travelers[name]
    return name === '墨墨' && this.quests.momoBrave ? braveMomo : neighbors[name]
  }
  private residentSites: readonly Position[] = []
  private syncResidents() {
    this.residentSites = talkableNames.map(name => this.siteFor(name))
    this.player.setResidents?.(this.residentSites)
  }

  private syncMemories() {
    const q = this.quests
    const warmth = !q.ginzanWarmth && (q.cocoaShared || q.towelSecret)
    const companion = !q.koiCompanion && (this.player.koiEscortSeconds ?? 0) >= 2.8
    if (warmth) q.ginzanWarmth = true
    if (companion) q.koiCompanion = true
    return warmth || companion
  }

  reconcile() {
    this.syncFixtures()
    const state = () => [this.hasMainChime, ...Object.values(this.tools), this.onboarding, this.rewards.size]
    const before = state()
    if (this.met.has('松伯') || this.summitChimeHung) {
      this.hasMainChime = this.tools.sailboat = true
      if (this.onboarding === 'meet_songbo') this.onboarding = 'first_glide'
    }
    if (this.met.has('小浪')) this.tools.hagoita = true
    if (this.met.has('波波')) this.tools.fishingRod = true
    if (this.met.has('茶婶') || this.met.has('阿澈')) this.tools.reedFlute = true
    if (this.summitChimeHung) this.onboarding = 'free_roam'
    this.unlockKeepsakes()
    const changed = this.syncMemories() || state().some((v, i) => v !== before[i])
    if (changed) this.dirtyCheckpoint = true
    return changed
  }
  meet(name: TalkableResident) {
    if (isTraveler(name)) {
      if (this.metTravelers.has(name)) return false
      this.metTravelers.add(name)
      this.save()
      return true
    }
    const first = !this.met.has(name)
    this.met.add(name)
    if (first && name === '茶婶') this.quests.teaParcel = true
    if (first && name === '璃音') this.quests.bellRequest = true
    if (this.reconcile() || first) this.save()
    return first
  }
  private get onTrainingShelf() {
    const p = this.player
    return p.settled && p.mantleRemaining <= 0 && p.x >= topStep.x && p.y >= topStep.y
  }
  private get relayLeg() {
    const p = this.player
    if (p.draft) return starSprings.findIndex(s => s.id === p.draft)
    if (this.departureIndex !== undefined) return this.departureIndex
    const origin = supportedGardenAt(p.lastSafePosition)
    return origin ? SKY_ISLANDS_V3.indexOf(origin) : -1
  }
  private get inCloudRelay() {
    const p = this.player
    return !!onGarden(p) || ((p.mode === 'glide' || p.mode === 'air') &&
      p.y >= 205 && ((Math.abs(p.x) < 360 && p.z >= ascentRing.z - 12 && p.z < 225) || this.relayLeg >= 0))
  }
  private ascentTarget(): GuidingWindTarget {
    const p = this.player
    const bell = { label: '四时天风圣殿 · 460m 钟阁', ...buildings.tower }
    const flying = p.mode === 'glide' || p.mode === 'air'
    const target = (label: string, { x, y, z }: Position) => ({ label, x, y, z })
    const launch = (garden: typeof SKY_ISLANDS_V3[number], spring: typeof starSprings[number]) =>
      target(garden.name.split(' · ')[0] + ' · 踏入回风星泉升空', spring)
    const deck = onGarden(p)
    if (deck && !flying) {
      const spring = starSprings.find(s => s.id === 'star-' + deck.id)
      return spring ? launch(deck, spring) : bell
    }
    const restart = { label: '冬洲 · 藏王雪道起点', ...skiStart }
    const through = (ring: typeof ascentRing) => p.passedRings?.has(ring.id)
    // Only physics grants passage. The plane normal just chooses the wording
    // (the two winter hoops face back towards the ski slope).
    const turn = (ring: typeof ascentRing) => {
      const side = (p.x - ring.x) * Math.sin(ring.yaw) - (p.z - ring.z) * Math.cos(ring.yaw)
      return (ring.corridor === 'winter_ascent' ? -side : side) > 0 ? '回身' : ''
    }
    const cloudGate = () => target('藏王雪道尽头 · ' + turn(ascentRing) + '穿云风环', ascentRing)
    if (flying && this.inCloudRelay) {
      const overhead = (s: typeof SKY_ISLANDS_V3[number]) => distance(p, s) <= s.radius + 8 && p.y >= s.deckY - 2
      const land = (s: typeof SKY_ISLANDS_V3[number]) =>
        ({ label: s.name + ' · 收翼落庭 ' + s.deckY + 'm', x: s.x, y: s.deckY, z: s.z })
      // A fresh ascent starts at the snowfield even if the journal already
      // contains the entire route. Physics clears its events on returning low.
      let leg = this.relayLeg
      if (leg < 0 && distance(p, relayRing) > 100 && distance(p, ascentRing) > 100) {
        for (let i = starSprings.length - 1; i >= 0; i--) {
          const known = this.departureIndex === undefined && this.visitedGardens.has(SKY_ISLANDS_V3[i].id)
          if (through(starSprings[i].ring) || known) { leg = i; break }
        }
      }
      // Without a known departure, offer a nearby hoop for a retry.
      // Proximity never counts as crossing it.
      if (leg < 0) leg = starSprings.findIndex(s => distance(p, s.ring) <= 95)
      if (leg < 0) {
        const first = SKY_ISLANDS_V3[0]
        if (overhead(first) || through(relayRing)) return land(first)
        if (!through(ascentRing)) return distance(p, ascentRing) <= 95 && p.y >= ascentRing.y - 11 ? cloudGate() : restart
        return (p.y >= relayRing.y - 11 || p.vy > 0) && distance(p, relayRing) <= 95
          ? target('穿云第二环 · ' + turn(relayRing) + '迎风抬翼', relayRing) : restart
      }
      const spring = starSprings[leg]
      if (!spring) return bell
      const ring = spring.ring, next = SKY_ISLANDS_V3[leg + 1]
      const lifting = p.draft === spring.id && distance(p, spring) <= 3.5
      // A new draft always points at its own hoop, even on the first lift tick.
      if (!lifting && through(ring)) return land(next)
      // The first two springs themselves are just over 95 m from the hoop.
      if (lifting || (p.y >= ring.y - 11 && (distance(p, ring) <= 95 || distance(p, spring) <= 8)))
        return target(turn(ring) + '穿过接力共鸣风铃环 · ' + ring.y + 'm', ring)
      for (let i = leg; i >= 0; i--) {
        const lower = SKY_ISLANDS_V3[i]
        if (p.y < lower.deckY - 6 || (i !== leg && !this.visitedGardens.has(lower.id))) continue
        return target(lower.name.split(' · ')[0] + ' · 收翼回庭，借回风星泉再试', starSprings[i])
      }
      return restart
    }
    const skiing = p.z >= skiStartZ - 20 && p.z <= ascentRing.z + 14 &&
      Math.abs(p.x - skiAxis(p.z)) < 36 && p.y >= 190
    if (skiing || distance(p, ascentRing) < 24 && p.y > 190) return cloudGate()
    return restart
  }
  get nearSpringPort() {
    return distance(this.player, spawn) < 36 || onPier(springPier, this.player.x, this.player.z, 9)
  }
  resolveGuidingTarget(): GuidingWindTarget {
    const target = (label: string, { x, y, z }: Position) => ({ label, x, y, z })
    const summit = () => this.ascentTarget()
    const harbor = () => this.summitChimeHung && !this.quests.homecoming && !this.nearSpringPort
      ? target('归港 · 春洲初航港栈桥', springPier.bell) : target('归港 · 松伯 · 春渠栈桥屋檐', neighbors.松伯)
    const island = (id: IslandId) => target(islands[id].name, summits[id])
    const pin = this.guidingTargetId
    if (this.summitChimeHung && !this.quests.homecoming && this.nearSpringPort) return harbor()
    if (pin === 'summit') return summit()
    if (pin === 'harbor') return harbor()
    if (pin) return island(pin)
    if (!this.hasMainChime) return target('松伯 · 春渠栈桥', neighbors.松伯)
    if (!this.summitChimeHung) {
      if (this.inCloudRelay) return summit()
      if (this.onboarding === 'first_glide') return target('春渠断桥 · 试飞', { ...steps.at(-1)!, x: -696 })
      if (this.onboarding === 'first_climb') {
        if (this.player.awake.has('flower-1')) return target('母樱树龛 · 四时风绒露', finds[0])
        if (this.onTrainingShelf) return target('浮花风车 · 吹笛唤风', flowers[0])
        return target('青苔紫藤壁', topStep)
      }
      if (!this.met.has('茶婶')) return target('石垣茶席 · 茶婶', neighbors.茶婶)
      return summit()
    }
    if (!this.quests.homecoming) return harbor()
    const byDistance = (a: Point, b: Point) => distance(this.player, a) - distance(this.player, b)
    const voice = SOUND_POSTCARDS.filter(v => !this.recordedVoices.has(v.id)).sort(byDistance)[0]
    if (voice) return target(voice.title, anchor(voice.x, voice.z))
    return islandIds.filter(id => !this.visited.has(id)).map(island).sort(byDistance)[0] ?? harbor()
  }
  get wish() {
    if (!this.hasMainChime) return '去春渠栈桥，听听松伯的嘱托'
    if (this.quests.homecoming) return '四时都有好风，去想去的地方吧'
    if (this.summitChimeHung) return this.nearSpringPort
      ? '在春渠栈桥走几步，或去屋檐下和松伯说说话' : '循金环回春洲初航港，松伯在春渠栈桥等你'
    if (this.inCloudRelay) return '送铃上云顶 · ' + this.ascentTarget().label
    if (this.onboarding === 'first_glide') return '到春渠断桥试试展开翼膜'
    if (this.onboarding === 'first_climb' && this.player.awake.has('flower-1')) return '去母樱树洞，循风铃回音找风绒露'
    if (this.onboarding === 'first_climb') return this.onTrainingShelf
      ? '到浮花大风车前吹笛，唤醒旋风花' : '越过断桥，向东攀上青苔紫藤壁'
    if (!this.met.has('茶婶')) return '沿茶道去石垣茶席，找茶婶喝一杯茶'
    return '送铃上云顶 · ' + this.ascentTarget().label
  }
  get tutorialHint() {
    const p = this.player
    const echo = this.mirrorSpot()
    if (echo && !this.mirrorEchoComplete) {
      const next = MIRROR_ECHO_SPOTS[this.mirrorStage]
      if (echo === next) return '水纹正逆着脚步靠近……停一停，或按 F / R 吹笛'
      return echo.z > next.z ? '回声从北面传来。往回走，听听那串脚印。' : '沿浅滩向南，下一圈水纹在鸟居那边。'
    }
    if (this.onboarding === 'first_glide' && near(p, steps.at(-1)!, 10))
      return '面朝断桥，跳起并长按空格展开翼膜（按住 Shift 可收翼俯冲）'
    if (this.onboarding === 'first_climb') {
      if (p.mode === 'climb') return '贴着青苔紫藤壁继续向上爬，翻上岩台'
      if (p.awake.has('flower-1')) return '循风雀往东北，在树龛寻找四时风绒露'
      if (this.onTrainingShelf) return '去东边的浮花风车前，按 F 或 R 吹笛'
      if (distance(p, topStep) < 20)
        return '向东贴近青苔紫藤壁，向前攀上岩台'
    }
    if (nightVoice && distance(p, nightVoice) <= nightVoice.radius && !this.recordedVoices.has(nightVoice.id))
      return this.canListenVoice(p).hint
    if (this.tools.reedFlute && !p.awake.has(flowers[1].id) && near(p, flowers[1], 6))
      return '按 R 吹响青芦苇笛，走进旋风花的风里'
    return ''
  }
  updateOnboarding() {
    const p = this.player, old = this.onboarding
    // A pickup can save or a spring can launch before the checkpoint settles.
    // Remember the supported garden immediately and keep it until the next landing.
    const sky = (p.mode === 'walk' || p.mode === 'climb') && onGarden(p)
    if (p.mode !== 'air' && p.mode !== 'glide') this.departureIndex = sky ? SKY_ISLANDS_V3.indexOf(sky) : -1
    else if (p.draft) this.departureIndex = this.relayLeg
    const learning = old === 'first_glide' || old === 'first_climb'
    if (learning && p.mode === 'climb' && !this.climbedInOnboarding) {
      this.climbedInOnboarding = true
      this.dirtyCheckpoint = true
    }
    if (this.summitChimeHung || p.riding || (learning && p.x > -540) ||
        (old === 'first_climb' && this.rewards.has('fruit-1')))
      this.onboarding = 'free_roam'
    else if (old === 'first_glide' && p.x > -694 && Math.abs(p.z - 420) <= 18 && (p.mode === 'glide' || p.mode === 'climb'))
      this.onboarding = 'first_climb'
    const here = p.settled && !sky && (islandAt(p.x, p.z) ?? docks.find(d => onPier(d, p.x, p.z))?.id)
    const landed = here && !this.visited.has(here)
    if (here) this.visited.add(here)
    if (here || sky) {
      const key = tile(p)
      if (!this.explored.has(key)) { this.explored.add(key); this.dirtyCheckpoint = true }
      if (sky) {
        if (!this.visitedGardens.has(sky.id)) { this.visitedGardens.add(sky.id); this.dirtyCheckpoint = true }
        const center = explorationTileKey(sky.x, sky.z, sky.deckY)
        if (!this.explored.has(center)) { this.explored.add(center); this.dirtyCheckpoint = true }
      }
    }
    this.trackCheckpoint()
    if (old !== this.onboarding || landed || (this.saved && distance(this.lastCheckpoint, this.lastSafePosition) >= 24))
      this.save()
    return this.onboarding
  }
  // Tutorial pickups exclude the six quest gifts, even when they increase capacity.
  get collectedDewCount() {
    let count = 0
    for (const site of finds) if (this.rewards.has(site.id)) count++
    return count
  }
  grant(...items: Reward[]) {
    const fresh = items.filter(id => !this.rewards.has(id))
    if (!fresh.length) return false
    for (const item of fresh) {
      if (isOutfit(item)) this.unlockOutfit(item)
      else this.rewards.add(item)
    }
    if (this.onboarding === 'first_climb' && this.player.awake.has('flower-1') && this.rewards.has('fruit-1'))
      this.onboarding = 'free_roam'
    if (fresh.some(id => id.startsWith('fruit-'))) this.apply()
    this.save()
    return true
  }
  private unlockOutfit(id: OutfitId) {
    if (this.rewards.has(id)) return
    this.rewards.add(id)
    this.outfits.add(id)
  }
  // Rebuild missing gifts on old saves without re-equipping anything taken off.
  private unlockKeepsakes() {
    const q = this.quests
    if (this.bestRally >= 18) this.unlockOutfit('hat')
    if (q.footbath && q.towelSecret) this.unlockOutfit('towel')
    if (this.recordedVoices.size >= 4) this.unlockOutfit('scarf')
    if (q.luckyShell || q.waterfallPostcardDelivered) this.unlockOutfit('brooch')
  }
  toggleOutfit(id: OutfitId): boolean {
    if (!this.rewards.has(id)) return false
    if (!this.outfits.delete(id)) this.outfits.add(id)
    this.save()
    return this.outfits.has(id)
  }
  discoverLaw(id: NaturalLawId): boolean {
    if (this.discoveredLaws.has(id) || !NATURAL_LAWS.some(law => law.id === id)) return false
    this.discoveredLaws.add(id)
    this.save()
    return true
  }
  private hearFireflies(at: Position | Point, specId?: string) {
    if ((this.mood !== 'night' && this.mood !== 'sunset') || this.discoveredLaws.has('night_fireflies')) return false
    const habitat = specId === 'voice-mist-frogs' || distance(at, seaArch) <= 16 || bambooCreek.some(p => distance(at, p) <= 14)
    if (!habitat) return false
    const base = Math.max(0, walkingSurface(at.x, at.z))
    return (!('y' in at) || at.y < base + 12) && this.discoverLaw('night_fireflies')
  }
  canListenVoice(at: Position | Point = this.player) {
    const spec = SOUND_POSTCARDS.find(v => distance(at, v) <= v.radius)
    if (!spec || this.recordedVoices.has(spec.id)) return { spec, canRecord: false, hint: '' }
    if ('y' in at) {
      const groundY = walkingSurface(spec.x, spec.z)
      if (!Number.isFinite(at.y) || Math.abs(at.y - groundY) > 14)
        return { spec, canRecord: false, hint: '靠近地面，静静听一听这里的旬音。' }
    }
    if (spec.nightPreferred && this.mood !== 'night' && this.mood !== 'sunset')
      return { spec, canRecord: false, hint: '等到晚霞或星夜，再来听杉林里的溪蛙吧。' }
    return { spec, canRecord: true, hint: '按 R 倾听并收录《' + spec.title + '》' }
  }
  listenVoice(at: Position | Point = this.player): SoundPostcardSpec | undefined {
    const { spec, canRecord } = this.canListenVoice(at)
    if (!spec || !canRecord) {
      this.hearFireflies(at, spec?.id)
      return
    }
    this.recordedVoices.add(spec.id)
    this.unlockKeepsakes()
    if (!this.hearFireflies(at, spec.id)) this.save()
    return spec
  }
  rally(count: number) {
    if (!this.tools.hagoita || !Number.isSafeInteger(count) || count <= this.bestRally) return
    this.bestRally = count
    if (count >= 18) {
      this.quests.rallyBanner = true
      if (this.grant('fruit-25', 'hat')) return '小浪升起了优胜旗，麦秆草帽已戴好'
    }
    if (count >= 10 && this.grant('fruit-25')) return '四时风绒露 · 小浪的谢礼'
    this.save()
  }
  private hangCurtain() {
    if (!this.tools.fishingRod || this.quests.fisheryCurtain || islandPrintCount(this.gyotaku) < 3) return false
    this.quests.fisheryCurtain = true
    this.rewards.add('fruit-26')
    this.apply()
    return true
  }
  recordFishing(records = this.gyotaku) {
    if (!this.tools.fishingRod) return false
    this.gyotaku = records
    const hung = this.hangCurtain()
    this.save()
    return hung
  }
  private syncFixtures() {
    const q = this.quests
    syncStoryFixtures(q.momoBrave, q.yunParasol, q.firstBuds)
    this.syncResidents()
  }
  deliverBasket() {
    if (!this.quests.teaBasket || this.quests.firstBuds) return false
    Object.assign(this.quests, { teaBasket: false, firstBuds: true, teaParcel: true })
    this.syncFixtures()
    const p = this.player
    const move = atTeaRest(p)
    if (move || atTeaRest(p.lastSafePosition)) {
      const at = teaLanding(move ? p : p.lastSafePosition, this.residentSites)
      if (at) {
        if (move) {
          Object.assign(p, at, { vx: 0, vy: 0, vz: 0, mode: 'walk' })
          p.snapPrevPose()
        }
        p.lastSafePosition = at
      }
    }
    this.save()
    return true
  }
  deliverTea() {
    if (!this.quests.teaParcel || !this.met.has('云婆婆')) return false
    this.quests.teaParcel = false
    if (this.quests.yunParasol) { this.save(); return true }
    this.quests.yunParasol = true
    this.syncFixtures()
    this.player.dew = 0
    return this.grant('fruit-27')
  }
  showSketches() {
    if (!this.met.has('墨墨') || this.postcards.size < 3 || this.quests.momoBrave) return false
    this.quests.momoBrave = true
    this.syncFixtures()
    return this.grant('fruit-29')
  }
  finishFlight(time: number) {
    if (!this.met.has('阿澈') || !Number.isFinite(time) || time <= 0) return false
    const record = !this.bestFlight || time < this.bestFlight
    if (record) this.bestFlight = time
    this.quests.acheVane = true
    this.player.awake.add(flowers[2].id)
    if (!this.grant('fruit-28')) this.save()
    return record
  }
  private finishTrial(time: number, best: 'bestRegatta' | 'bestSkyglide', cleared: 'regattaCleared' | 'skyglideCleared') {
    if (!Number.isFinite(time) || time <= 0) return false
    const record = !this[best] || time < this[best]
    if (record) this[best] = time
    this.quests[cleared] = true
    this.save()
    return record
  }
  finishRegatta(time: number): boolean { return this.finishTrial(time, 'bestRegatta', 'regattaCleared') }
  finishSkyglide(time: number): boolean { return this.finishTrial(time, 'bestSkyglide', 'skyglideCleared') }
  canRingAutumnBell() {
    return this.quests.bellRequest && this.player.mode === 'walk' && near(this.player, buildings.shrine, 5)
  }
  ringAutumnBell() {
    if (!this.canRingAutumnBell()) return false
    this.quests.bellRequest = false
    this.quests.liyinChimes = true
    this.grant('fruit-30')
    this.hooks.bell?.()
    return true
  }
  canPerform() {
    return this.hasMainChime && this.player.mode === 'walk' && near(this.player, buildings.tower, 4.9)
  }
  perform() {
    this.reconcile()
    if (!this.canPerform()) return false
    this.quests.summitChimeHung = true
    this.reconcile()
    this.save()
    return true
  }

  restStep(dt: number, warm: boolean) {
    const p = this.player
    if (warm || this.mood === 'day' || this.mood === 'dawn') p.dew = Math.max(0, p.dew - dt * .55)
    p.fluff = Math.min(p.available, p.fluff + dt * 1.6)
  }
  warmUp() {
    this.player.warmShield = 180
    this.player.dew = 0
    this.player.fluff = this.player.capacity
  }
  private visitStop(id: IslandAction) {
    const q = this.quests
    let notes: readonly number[] = []
    if (id === 'scope') q.telescope = true
    if (id === 'bottle') q.bottleRead = true
    if (id === 'ema') { q.summerEma = true; notes = [84, 91] }
    if (id === 'bath') { q.footbath = true; this.unlockKeepsakes() }
    if (id === 'potato') q.sweetPotato = true
    if (id === 'chimes') q.galleryHeard = true
    if (id === 'bath' || id === 'potato') this.warmUp()
    if (id === 'chimes' || id === 'organ') notes = bells
    if (id !== 'organ' && id !== 'windsock') this.save()
    this.hooks.island?.(id, islandActions[id][1], notes)
  }
  private ringZone(index: number, echo: boolean) {
    if (this.hooks.corridorChime) this.hooks.corridorChime(index, echo)
    // The legacy island hook animates the entire gallery. Don't trigger that
    // animation just for loading a stationary checkpoint inside the corridor.
    else if (echo || this.player.vx || this.player.vz) this.hooks.island?.('chimes', '', [bells[index]])
  }
  private corridorMusic() {
    // Count simulation ticks, so pausing the world also pauses the answer.
    // A fast return pass must not replace an answer still travelling back.
    for (let i = this.echoes.length - 1; i >= 0; i--) {
      const echo = this.echoes[i]
      if (--echo.ticks > 0) continue
      this.echoes.splice(i, 1)
      this.ringZone(echo.end, true)
      this.quests.galleryHeard = true
      this.save()
    }
    const p = this.player, site = islandStops.chimes
    if (p.mode !== 'walk' || Math.abs(p.z - site.z) > 2.35 || Math.abs(p.y - site.y) > 2.5) {
      this.chimeZone = this.chimeExit = -1
      return
    }
    const left = site.x - 3.6, right = site.x + 3.6
    if (p.x < left || p.x > right) {
      const end = p.x < left ? 0 : 4
      if (this.chimeZone !== -1) {
        this.chimeExit = this.chimeZone === end && Math.abs(end - this.chimeStart) >= 2 ? end : -1
        this.chimeZone = -1
      }
      if (this.chimeExit !== end) this.chimeExit = -1
      else if (Math.abs(p.x - site.x) >= 3.6 + .12 - 1e-9) {
        this.echoes.push({ end, ticks: Math.round(1.55 / STEP) })
        this.chimeExit = -1
      }
      return
    }
    const zone = Math.min(4, Math.floor((p.x - left) * 5 / (right - left) + 1e-9))
    if (zone === this.chimeZone) return
    const step = zone - this.chimeZone
    // A gap breaks the run. A reversal starts a new run at the turning bell.
    if (this.chimeZone < 0 || Math.abs(step) !== 1) this.chimeStart = zone
    else if (step * (this.chimeZone - this.chimeStart) < 0) this.chimeStart = this.chimeZone
    this.chimeExit = -1
    this.chimeZone = zone
    this.ringZone(zone, false)
  }
  private sandMusic() {
    const p = this.player
    const pipe = p.mode === 'walk' && Math.hypot(p.vx, p.vz) > 6 && near(p, islandStops.organ, 5.8)
      ? organPipes.findIndex(s => Math.abs(s.z - p.z) <= .71 && Math.abs(s.x - p.x) < 4.4) : -1
    if (pipe >= 0 && pipe !== this.lastPipe)
      this.hooks.island?.('organ', this.lastPipe < 0 ? '沙子唱起来了，脚印排成一行小小的谱。' : '', [bells[pipe]])
    this.lastPipe = pipe
  }
  nearbyEvent(candidates: readonly Candidate[] = []): Interaction | undefined {
    const p = this.player
    if (p.riding) return p.pierLanding ? { label: '跳上栈桥' } : undefined
    const byBoat = distance(p, p.boat) <= 4.5 && Math.abs(p.y - boatDeck) <= 2.6
    const dock = docks.find(d => near(p, d.bell, 2.45))
    if (!this.tools.sailboat && (byBoat || dock)) return { label: '先去青瓦邮便舍门口听松伯交代一声吧' }
    if (this.canRingAutumnBell()) return { label: '敲响秋风晚钟', start: () => this.ringAutumnBell() }
    if (this.canPerform()) return {
      label: this.summitChimeHung ? '再听一次群岛共鸣' : '挂上四时主风铃',
      start: () => this.hooks.summit ? this.hooks.summit() : this.perform(),
    }
    if (p.mode === 'walk') {
      if (!this.quests.waterfallPostcardFound && near(p, mistBank, 3.2))
        return { label: '拾起岩龛里的油布旧明信片', start: () => {
          if (this.quests.waterfallPostcardFound) return
          this.quests.waterfallPostcardFound = true
          this.save()
          this.hooks.island?.('bottle', '油布里裹着一张三十年前寄往春洲初航港的明信片：「等水车修好那天，在港口挂一串听得见海潮的铃。」', [72, 76, 79])
        } }
      if (this.tools.sailboat && near(p, trialSigns.regatta, 3.1))
        return { label: '参加青岚扬帆乘风赛', start: () => this.hooks.play?.('regatta') }
      if (this.hasMainChime && near(p, trialSigns.skyglide, 3.4))
        return { label: '挑战云海掠浪长翔', start: () => this.hooks.play?.('skyglide') }
    }
    let nearest: Interaction | undefined, best = Infinity
    const consider = (site: Position, radius: number, event: Interaction) => {
      if (!near(p, site, radius)) return
      const gap = (site.x - p.x) ** 2 + (site.z - p.z) ** 2 + (site.y - p.y) ** 2
      if (gap < best) { nearest = event; best = gap }
    }
    for (const name of talkableNames) {
      const site = this.siteFor(name)
      const event = { label: '与' + name + '交谈', start: () => this.hooks.talk ? this.hooks.talk(name) : this.meet(name) }
      if (name === '松伯' && !this.hasMainChime && near(p, site, 6)) return event
      if (name === '茶婶' && this.quests.teaBasket && near(p, site, 2.6)) return event
      consider(site, 2.6, event)
    }
    if (p.mode === 'walk') for (const id of stopIds) {
      const label = id === 'ema' && this.quests.summerEma ? '读读邻里的四时绘马' : islandActions[id][0]
      const event = { label, start: () => this.visitStop(id) }
      if (id === 'organ') for (const site of organPipes) consider(site, 2.8, event)
      else consider(islandStops[id], id === 'chimes' ? 4.6 : 2.9, event)
    }
    for (const candidate of candidates) {
      if ((candidate.tool && !this.tools[candidate.tool]) || candidate.enabled?.() === false) continue
      if (!this.tools.reedFlute && windSites.some(site => site === candidate.site)) continue
      consider(candidate.site, candidate.radius, candidate)
    }
    if (nearest) return nearest
    if (this.tools.sailboat) {
      if (dock) return { label: '摇铃呼船', start: () => { p.boat.call(dock); this.syncBoat() } }
      if (byBoat) return { label: '登上邮便小木船', start: () => { if (p.boardBoat()) { this.syncBoat(); this.updateOnboarding() } } }
    }
    if (this.tools.reedFlute) {
      const lotus = LOTUS_BOUNCE_SITES.find(site => !p.awake.has(site.id) && distance(p, site) <= 6)
      if (lotus || windSites.some(site => !p.awake.has(site.id) && near(p, site, 6)))
        return { label: lotus ? '吹响苇笛唤醒山荷叶' : '吹响苇笛唤风', start: () => {
          const before = p.awake.size, revision = this.revision
          if (this.hooks.flute) this.hooks.flute()
          else p.playFlute(true)
          if (lotus && !p.awake.has(lotus.id)) {
            p.awake.add(lotus.id)
            this.save()
          } else if (p.awake.size > before && revision === this.revision) this.save()
          this.hearFireflies(p)
        } }
    }
  }
  updateScore(area: string) {
    if (this.syncMemories()) this.save()
    const score = area + ':' + this.player.mode
    if (score !== this.lastScore) this.hooks.score?.(area, this.player.mode)
    this.lastScore = score
  }
  private mirrorSpot() {
    const p = this.player
    if (p.riding || p.mode !== 'walk') return
    const deck = queryMirrorCausewayDeck(p.x, p.z)
    if (deck === undefined || Math.abs(p.y - deck) > .12) return
    return MIRROR_ECHO_SPOTS.find(spot => distance(p, spot) <= spot.radius)
  }
  // Only the answered prefix survives a save. A step breaks the pause,
  // while a flute note can answer immediately.
  updateMirrorEcho(dt: number, flute = false) {
    const spot = this.mirrorSpot()
    if (!spot || spot !== MIRROR_ECHO_SPOTS[this.mirrorStage] ||
        (!flute && Math.hypot(this.player.vx, this.player.vz) > .3)) {
      this.mirrorStill = 0
      return false
    }
    this.mirrorStill += dt
    if (!flute && this.mirrorStill < 1.2) return false
    this.mirrorStill = 0
    this.mirrorStage++
    this.save()
    this.hooks.mirrorEcho?.(spot, this.mirrorEchoComplete)
    return true
  }
  collect() {
    this.updateMirrorEcho(STEP)
    const p = this.player
    if (!this.landingHintSeen && !this.summitChimeHung && !p.draft &&
        (p.mode === 'air' || p.mode === 'glide') &&
        SKY_ISLANDS_V3.some(s => p.y >= s.deckY + 8 && p.y <= s.deckY + 22 && distance(p, s) <= s.radius + 6)) {
      this.landingHintSeen = this.dirtyCheckpoint = true
      this.hooks.landingHint?.()
    }
    this.sandMusic()
    this.corridorMusic()
    const law = this.player.discoveredLaw
    // Physics can suggest fireflies while a flute note is in flight. The
    // original sound position and the journey's current light still govern it.
    if (law && law !== 'night_fireflies') this.discoverLaw(law)
    if (this.player.song > 0) this.hearFireflies(this.player.songAt)
    this.updateOnboarding()
    for (const item of finds) {
      if (this.rewards.has(item.id) || distance(this.player, item) > 1.2 || Math.abs(this.player.y + .9 - item.y) > 1.14) continue
      this.grant(item.id)
      this.updateOnboarding()
      return item.id
    }
  }
  private apply() {
    this.player.tools = this.tools
    this.player.millBoost = this.quests.acheVane
    this.player.capacity = 1 + [...this.rewards].filter(id => id.startsWith('fruit-')).length
    this.player.fluff = this.player.available
  }
  private trackCheckpoint() {
    const at = this.lastSafePosition, previous = this.lastCheckpoint
    if (at.x !== previous.x || at.y !== previous.y || at.z !== previous.z) this.dirtyCheckpoint = true
    if (this.player.glideDistance > this.longestGlide) {
      this.longestGlide = this.player.glideDistance
      this.dirtyCheckpoint = true
    }
  }
  flush() {
    this.trackCheckpoint()
    return this.dirtyCheckpoint || this.clock?.changing ? this.save() : this.saved
  }
  private currentSlot() {
    if (this.readOnly) return false
    try {
      if ((localStorage.getItem(saveKey) ?? null) === this.lastRaw) return true
      this.stale = true
    } catch { /* an unreadable slot is unsafe to overwrite */ }
    this.saved = false
    return false
  }
  newJourney() {
    if (!this.currentSlot()) {
      if (!this.stale) this.resetFailed = true
      return this.player
    }
    // Stage fresh objects until the second version check and the write succeed.
    // In particular, the angling controller still owns the old album reference.
    const previous = { ...this }, oldPhase = this.clock?.snapshot()
    this.runId = freshRun()
    this.revision = 0
    this.phase = undefined
    this.clock?.reset()
    this.mood = 'day'
    this.autoDaylight = false
    this.onboarding = 'meet_songbo'
    this.climbedInOnboarding = false
    this.tools = starterTools()
    this.quests = freshQuests()
    this.hasMainChime = false
    this.gyotaku = {}
    this.visited = new Set<Island>([spawnIsland])
    this.visitedGardens = new Set()
    this.departureIndex = undefined
    this.explored = new Set([tile(spawn)])
    this.postcards = new Set()
    this.rewards = new Set()
    this.outfits = new Set()
    this.recordedVoices = new Set()
    this.mirrorStage = this.mirrorStill = 0
    this.landingHintSeen = false
    this.photographedWildlife = new Set()
    this.completedCommissions = new Set()
    this.acknowledgedCommissions = new Set()
    this.photoSaved = true
    this.photoAlbum = []
    this.discoveredLaws = new Set()
    this.guidingTargetId = null
    this.met = new Set()
    this.metTravelers = new Set()
    this.bestRally = this.bestFlight = this.bestRegatta = this.bestSkyglide = this.longestGlide = 0
    this.introSeen = false
    this.lastScore = ''
    this.lastPipe = -1
    this.chimeZone = this.chimeStart = this.chimeExit = -1
    this.echoes = []
    this.player = new PlayerPhysics()
    this.player.snapPrevPose()
    this.apply()
    if (!this.commit(true)) {
      const { stale, resetFailed } = this
      Object.assign(this, previous, { stale, resetFailed, saved: false, dirtyCheckpoint: true })
      if (oldPhase) this.clock?.restore(oldPhase)
      return this.player
    }
    this.syncFixtures()
    this.syncBoat()
    try { localStorage.removeItem(photoKey) } catch { /* Old run IDs are ignored on reload. */ }
    this.gyotaku = previous.gyotaku
    for (const key of Object.keys(this.gyotaku) as (keyof GyotakuRecords)[]) delete this.gyotaku[key]
    return this.player
  }
  returnToPort() {
    this.departureIndex = undefined
    this.mirrorStill = 0
    this.chimeZone = this.chimeExit = -1
    this.echoes = []
    const awake = this.player.awake
    this.player = new PlayerPhysics()
    this.syncResidents()
    this.player.snapPrevPose()
    this.player.awake = awake
    this.syncBoat()
    this.apply()
    this.save()
    return this.player
  }
  save() {
    this.syncMemories()
    this.hangCurtain()
    return this.commit(false)
  }
  private commit(reset: boolean, courseBackfill?: Record<string, unknown>) {
    this.saved = false
    if (!reset && this.corrupt) { this.dirtyCheckpoint = true; return false }
    if (!this.currentSlot()) {
      if (reset && !this.stale) this.resetFailed = true
      this.dirtyCheckpoint = true
      return false
    }
    const revision = courseBackfill ? this.revision : this.revision + 1
    if (!Number.isSafeInteger(revision)) return false
    try {
      if (this.pendingBackupRaw !== null) {
        const backup = saveKey + '.bak'
        if (localStorage.getItem(backup) !== this.pendingBackupRaw)
          localStorage.setItem(backup, this.pendingBackupRaw)
        if (localStorage.getItem(backup) !== this.pendingBackupRaw)
          throw Error('Backup unavailable')
        if (!this.currentSlot()) throw Error('Journey changed during backup')
      }
      const raw = JSON.stringify(courseBackfill ? { ...courseBackfill, courseVersion: COURSE_VERSION } : {
        runId: this.runId, revision, mapVersion, courseVersion: COURSE_VERSION, lastSafePosition: this.lastSafePosition, yaw: this.player.yaw,
        climbedInOnboarding: this.climbedInOnboarding, landingHintSeen: this.landingHintSeen,
        mirrorEchoCount: this.mirrorStage,
        acknowledgedCommissions: [...this.acknowledgedCommissions], photoSaved: this.photoSaved,
        photographedWildlife: [...this.photographedWildlife], completedCommissions: [...this.completedCommissions],
        onboarding: this.onboarding, tools: this.tools, quests: this.quests, hasMainChime: this.hasMainChime,
        daylightPhase: this.clock?.snapshot() ?? this.phase, mood: this.mood, autoDaylight: this.autoDaylight,
        gyotaku: this.gyotaku, awake: [...this.player.awake], visited: [...this.visited], visitedGardens: [...this.visitedGardens], explored: [...this.explored],
        postcards: [...this.postcards], rewards: [...this.rewards], met: [...this.met], metTravelers: [...this.metTravelers],
        bestRally: this.bestRally, bestFlight: this.bestFlight, longestGlide: this.longestGlide, introSeen: this.introSeen,
        recordedVoices: [...this.recordedVoices], discoveredLaws: [...this.discoveredLaws], outfits: [...this.outfits],
        bestRegatta: this.bestRegatta, bestSkyglide: this.bestSkyglide, guidingTargetId: this.guidingTargetId,
        comfortSettings: this.comfortSettings, cameraMode: this.cameraMode, musicVolume: this.musicVolume, ambientVolume: this.ambientVolume, sfxVolume: this.sfxVolume,
        style: this.style, wearingHat: this.wearingHat, volume: this.volume, muted: this.muted,
      })
      localStorage.setItem(saveKey, raw)
      this.pendingBackupRaw = null
      this.lastRaw = raw
      this.lastCheckpoint = { ...this.lastSafePosition }
      this.dirtyCheckpoint = false
      this.revision = revision
      this.corrupt = this.stale = this.resetFailed = false
      this.saved = true
    } catch {
      this.dirtyCheckpoint = true
      if (reset) this.resetFailed = true
    }
    return this.saved
  }
}
