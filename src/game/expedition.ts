import { anchor, breakwater, bridgeDeck, buildings, easels, flowers, trialSigns, walkingSurface, windSites } from '../world/islandLayout'
import { distance } from '../world/islandTerrain'
import type { Position } from '../world/islandTerrain'
import { near, PlayerPhysics } from '../player/playerPhysics'
import { piles, trinkets } from './trails'
import { AlmanacAndRiddles, type Sighting, type AlmanacEvent } from './almanacAndRiddles'
import { GYOTAKU_MILESTONES, GYOTAKU_SPECIES, gyotakuCount, restoreGyotakuRecords, type GyotakuRecords } from './anglingAndGyotaku'
import { createFestivalProgress, FESTIVAL_SAVE_KEY } from './festivalExtras'
import { MOODS, type DaylightController, type DaylightMood } from '../world/daylightMoods'
import { trialAwards, type TrialResult } from './seaAndSkyTrials'

export const neighbors = {
  松伯: anchor(5, 61.5), 小浪: anchor(-42, 56), 茶婶: anchor(67, -4), 阿澈: anchor(-76, -32),
  墨墨: anchor(52.65, -31.95), 云婆婆: anchor(-147, 100), 璃音: anchor(147, 93.5),
}
export const activities = { battledore: buildings.court, flightTrial: buildings.mill, ...trialSigns }
const activityLabels = { battledore: '夏滨羽子板风球', flightTrial: '竹溪御风穿环试飞',
  regatta: '青岚海峡 · 登船竞速', skyglide: '樱岚大滑翔 · 迎风起飞' }
export type Neighbor = keyof typeof neighbors
export type Activity = keyof typeof activities
export interface Interaction { label: string; start?: () => void }
export type Candidate = Interaction & { site: Position; radius: number; enabled?: () => boolean }
export const names = Object.keys(neighbors) as Neighbor[]
export const recipients = ['墨墨', '云婆婆'] as const
export type Fruit = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
export type Reward = `fruit-${Fruit}` | 'silver-1' | 'silver-2' | 'hat' | 'reed'
export const finds = [
  { id: 'fruit-1', ...breakwater, y: walkingSurface(breakwater.x, breakwater.z) + .7 },
  { id: 'fruit-8', x: -66.36, y: buildings.mill.y + .04, z: -30 },
  { id: 'fruit-9', x: flowers[6].x, y: flowers[6].y + 13, z: flowers[6].z },
  { id: 'fruit-10', ...buildings.cave, y: buildings.cave.y + 1.5, z: buildings.cave.z + .9 },
  { id: 'silver-2', ...buildings.lighthouse, y: walkingSurface(buildings.lighthouse.x, buildings.lighthouse.z) + 1 },
] as const
export interface JourneyHooks {
  talk?(neighbor: keyof typeof neighbors): void
  play?(activity: keyof typeof activities): void
  score?(area: string, mode: PlayerPhysics['mode']): void
  journal?(expedition: Expedition): void
  discovery?(event: AlmanacEvent): void
}

export const saveKey = 'shiokaze.journey.1'
function parseSlot(raw: string | null) {
  const data = JSON.parse(raw ?? '{}')
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid save')
  if ('runId' in data || 'revision' in data) {
    if (typeof data.runId !== 'string' || !data.runId || !Number.isSafeInteger(data.revision) || data.revision < 1)
      throw Error('Invalid journey version')
  }
  return data
}
const freshRun = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)

export class Expedition {
  private handbook = new AlmanacAndRiddles()
  get almanac() { return this.handbook }
  readonly medals = new Set<string>()
  private improvements = 0
  bestRegatta = 0
  bestSkyglide = 0
  postcards = new Set<string>()
  rewards = new Set<Reward>()
  met = new Set<Neighbor>()
  mailDelivered = new Set<Neighbor>()
  collected = new Set<string>()
  opened = new Set<string>()
  pinecones = 0
  seaGlass = 0
  bestRally = 0
  bestFlight = 0
  summitPlayed = false
  fullResonance = false
  wearingHat = false
  volume = .65
  muted = false
  style = 0
  mood: DaylightMood = 'day'
  autoDaylight = false
  gyotaku: GyotakuRecords = {}
  introSeen = false
  saved = true
  corrupt = false
  stale = false
  private resetFailed = false
  runId = freshRun()
  revision = 0
  readonly festival = createFestivalProgress(this)
  private lastRaw: string | null = null
  private phase?: ReturnType<DaylightController['snapshot']>
  private migrate = false
  get saveWarning() {
    if (this.resetFailed) return '新旅程未能保存，原档已保留。请检查存储空间或权限后重新开启。'
    if (this.corrupt) return '存档读取异常，原档已保留。请先备份或检查浏览器权限，确认「开启新旅程」才会覆盖。'
    if (this.stale) return '另一标签页已更新旅程。本页已停止保存，请刷新后继续。'
    return this.saved ? '' : '浏览器无法保存，进度仅在本次旅行中保留。'
  }
  private popTime = new Map<string, number>()
  hooks: JourneyHooks = {}
  private readonly events: Candidate[] = [
    ...names.map(name => ({ site: neighbors[name], radius: 2.3, label: `与${name}交谈`,
      enabled: () => !!this.hooks.talk, start: () => this.hooks.talk?.(name) })),
    ...(Object.keys(activities) as Activity[]).map(activity => ({ site: activities[activity], radius: activity in trialSigns ? 2.5 : 5,
      label: activityLabels[activity],
      enabled: () => !!this.hooks.play, start: () => this.hooks.play?.(activity) })),
  ]
  player: PlayerPhysics
  private lastScore = ''
  constructor(player: PlayerPhysics, private readonly clock?: DaylightController) {
    this.player = player
    try {
      const raw = this.lastRaw = localStorage.getItem(saveKey) ?? null
      const data = parseSlot(raw)
      if (data.runId) {
        this.runId = data.runId
        this.revision = data.revision
      }
      if ('festival' in data) {
        this.festival.restore(data.festival)
      } else {
        const legacy = localStorage.getItem(FESTIVAL_SAVE_KEY)
        if (legacy != null) {
          this.festival.restore(parseSlot(legacy))
          this.migrate = true
        }
      }
      this.handbook = new AlmanacAndRiddles(data)
      this.introSeen = !!raw && data.introSeen !== false
      if ([0, 1, 2].includes(data.style)) this.style = data.style
      if (MOODS.includes(data.mood)) this.mood = data.mood
      this.autoDaylight = data.autoDaylight === true
      this.phase = data.daylightPhase
      this.gyotaku = restoreGyotakuRecords(data.gyotaku)
      const kinds = gyotakuCount(this.gyotaku)
      for (const milestone of GYOTAKU_MILESTONES) if (kinds >= milestone.kinds) this.pinecones += milestone.pinecones
      const has = (list: unknown, key: string) => Array.isArray(list) && list.includes(key)
      for (const site of windSites) if (has(data.awake, site.id)) player.awake.add(site.id)
      for (const site of easels) if (has(data.postcards, site.name)) this.postcards.add(site.name)
      for (const item of Array.isArray(data.rewards) ? data.rewards : []) {
        if (typeof item === 'string' && /^(fruit-([1-9]|10)|silver-[12]|hat|reed)$/.test(item)) this.rewards.add(item as Reward)
      }
      for (const name of names) if (has(data.met, name)) this.met.add(name)
      for (const name of recipients) if (has(data.mailDelivered, name)) this.mailDelivered.add(name)
      for (const pile of piles) if (has(data.opened, pile.id)) this.opened.add(pile.id)
      for (const item of trinkets) if (has(data.collected, item.id)) this.collected.add(item.id)
      for (const item of trinkets) if (this.collected.has(item.id)) {
        if (item.kind === 'glass') this.seaGlass++
        else this.pinecones++
      }
      if (this.mailDelivered.has('墨墨')) this.pinecones += 6
      const earnings = this.almanac.earnings
      this.pinecones += earnings.pinecones
      this.seaGlass += earnings.seaGlass
      const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
      this.bestRegatta = time(data.bestRegatta)
      this.bestSkyglide = time(data.bestSkyglide)
      // A valid finish is the receipt for a first-win medal. Rebuild the purse
      // from receipts, never from a user-editable cached balance.
      if (this.bestRegatta) this.medals.add(trialAwards.regatta)
      if (this.bestSkyglide) this.medals.add(trialAwards.skyglide)
      if (this.medals.size && Number.isSafeInteger(data.improvements) && data.improvements > 0 &&
          Number.isSafeInteger(data.improvements * trialAwards.record)) this.improvements = data.improvements
      this.pinecones += this.medals.size * trialAwards.first + this.improvements * trialAwards.record
      this.pinecones = Math.max(0, this.pinecones - 15 * (Number(this.rewards.has('fruit-3')) + Number(this.rewards.has('fruit-4'))))
      this.seaGlass = Math.max(0, this.seaGlass - (this.hasCopperReed ? 8 : 0))
      this.bestRally = Number.isSafeInteger(data.bestRally) && data.bestRally > 0 ? data.bestRally : 0
      this.bestFlight = time(data.bestFlight)
      this.fullResonance = this.hasCopperReed && data.fullResonance === true
      this.summitPlayed = this.fullResonance || data.summitPlayed === true
      this.wearingHat = this.rewards.has('hat') && data.wearingHat !== false
      if (Number.isFinite(data.volume) && data.volume >= 0 && data.volume <= 1) this.volume = data.volume
      this.muted = data.muted === true
    } catch { this.corrupt = true; this.saved = false }
    if (clock && !clock.restore(this.phase)) clock.reset(this.mood, this.autoDaylight)
    this.apply()
    if (this.migrate && !this.corrupt) this.save()
  }
  get hasCopperReed() { return this.rewards.has('reed') }
  grant(...items: Reward[]) {
    const fresh = items.filter(item => !this.rewards.has(item))
    if (!fresh.length) return false
    for (const item of fresh) this.rewards.add(item)
    if (fresh.includes('hat')) this.wearingHat = true
    if (fresh.some(item => item.startsWith('fruit') || item.startsWith('silver'))) this.apply()
    this.save()
    return true
  }
  deliver(name: typeof recipients[number]) {
    if (!this.met.has('松伯') || this.mailDelivered.has(name)) return false
    this.mailDelivered.add(name)
    if (name === '墨墨') this.pinecones += 6
    else {
      this.player.dew = 0
      if (this.grant('fruit-6')) return true
    }
    this.save()
    return true
  }
  exchange() {
    const fruit = (['fruit-3', 'fruit-4'] as const).find(item => !this.rewards.has(item))
    if (!fruit || this.pinecones < 15) return false
    this.pinecones -= 15
    return this.grant(fruit)
  }
  repairLamp() {
    if (this.hasCopperReed || this.seaGlass < 8) return false
    this.seaGlass -= 8
    return this.grant('fruit-7', 'reed')
  }
  rally(count: number) {
    if (count <= this.bestRally) return
    this.bestRally = count
    if (count >= 18 && this.grant('fruit-2', 'hat')) return '夏日麦秆草帽 · 已戴上'
    if (count >= 10 && this.grant('fruit-2')) return '风绒灯果 · 小浪的谢礼'
    this.save()
  }
  finishFlight(time: number) {
    const record = !this.bestFlight || time < this.bestFlight
    if (record) this.bestFlight = time
    this.player.awake.add(flowers[2].id)
    if (!this.grant('fruit-5')) this.save()
    return record
  }
  finishTrial(result: TrialResult) {
    const key = result.kind === 'regatta' ? 'bestRegatta' : 'bestSkyglide'
    const previous = this[key]
    if (!Number.isFinite(result.elapsed) || result.elapsed <= 0 || !result.record ||
        (previous && result.elapsed >= previous)) return 0
    this[key] = result.elapsed
    if (previous) this.improvements++
    else this.medals.add(trialAwards[result.kind])
    const prize = previous ? trialAwards.record : trialAwards.first
    this.pinecones += prize
    this.save()
    return prize
  }
  canPerform() {
    return this.player.settled && Math.hypot(this.player.vx, this.player.vz) < 1 && near(this.player, buildings.tower, 4.9)
  }
  perform() {
    this.summitPlayed = true
    this.fullResonance = this.hasCopperReed
    this.save()
    return this.fullResonance
  }
  rustle(seconds: number) {
    const before = this.opened.size
    for (const pile of piles) {
      if (this.opened.has(pile.id) || !near(this.player, pile, 5)) continue
      this.opened.add(pile.id)
      this.popTime.set(pile.id, seconds)
    }
    if (before !== this.opened.size) this.save()
  }
  popAge(id: string, seconds: number) { return seconds - (this.popTime.get(id) ?? -Infinity) }
  gather(seconds: number) {
    for (const item of trinkets) {
      if (Math.abs(item.x - this.player.x) > 1.5 || distance(item, this.player) > 1.5 || this.collected.has(item.id)) continue
      if (item.pile && (!this.opened.has(item.pile) || this.popAge(item.pile, seconds) < .56)) continue
      if (Math.abs(item.y - this.player.y) > 1.65 || Math.abs(this.player.y + .65 - item.y) > 1.55) continue
      const deck = bridgeDeck(this.player.x, this.player.z)
      if (deck !== undefined && this.player.y >= deck - .01 && item.y < deck - .01) continue
      this.collected.add(item.id)
      if (item.kind === 'glass') this.seaGlass++
      else this.pinecones++
      this.save()
      return item.kind
    }
  }
  newJourney() {
    this.runId = freshRun()
    this.revision = 0
    this.phase = undefined
    this.clock?.reset()
    this.festival.reset()
    this.handbook = new AlmanacAndRiddles()
    this.bestRegatta = this.bestSkyglide = this.improvements = 0
    this.mood = 'day'
    this.autoDaylight = false
    // The mounted angling controller keeps this same object for the whole session.
    for (const { id } of GYOTAKU_SPECIES) delete this.gyotaku[id]
    this.medals.clear()
    this.postcards.clear()
    this.rewards.clear()
    this.met.clear()
    this.mailDelivered.clear()
    this.collected.clear()
    this.opened.clear()
    this.popTime.clear()
    this.pinecones = this.seaGlass = this.bestRally = this.bestFlight = 0
    this.summitPlayed = this.fullResonance = this.wearingHat = this.introSeen = false
    this.lastScore = ''
    this.player = new PlayerPhysics()
    this.commit(true)
    return this.player
  }
  returnToPort() {
    const awake = this.player.awake
    this.player = new PlayerPhysics()
    this.player.awake = awake
    this.apply()
    return this.player
  }
  nearbyEvent(candidates: readonly Candidate[] = [], live: readonly Sighting[] = [], seconds?: number): Interaction | undefined {
    let nearest: Candidate | undefined, best = Infinity
    for (const group of [candidates, this.events]) for (const candidate of group) {
      const { site, radius } = candidate
      const dx = site.x - this.player.x, dz = site.z - this.player.z
      if (Math.abs(dx) > radius || !near(this.player, site, radius) || candidate.enabled?.() === false) continue
      const gap = dx * dx + dz * dz + (site.y - this.player.y) ** 2
      if (gap < best) { nearest = candidate; best = gap }
    }
    const field = this.almanac.nearbyEvent(this, live)
    if (field && field.distance ** 2 < best) return { label: field.label, start: () => {
      const event = field.start(seconds)
      if (event) this.hooks.discovery?.(event)
    } }
    return nearest
  }
  updateScore(area: string) {
    const score = `${area}:${this.player.mode}`
    if (score !== this.lastScore) this.hooks.score?.(area, this.player.mode)
    this.lastScore = score
  }
  collect() {
    for (const item of finds) {
      if (this.rewards.has(item.id) || distance(this.player, item) > 1.2 || Math.abs(this.player.y + .9 - item.y) > 1.14) continue
      if (item.id === 'fruit-1' && (distance(this.player, breakwater) > .91 || this.player.y < item.y - .78)) continue
      if (item.id === 'fruit-8' && this.player.x < -67.25) continue
      if (item.id === 'fruit-9' && !this.player.awake.has(flowers[6].id)) continue
      this.grant(item.id)
      return item.id
    }
  }
  private apply() {
    this.player.millBoost = this.rewards.has('fruit-5')
    this.player.capacity = 1 + [...this.rewards].filter(id => id.startsWith('fruit-')).length
    this.player.silver = [...this.rewards].filter(id => id.startsWith('silver-')).length
    this.player.fluff = this.player.available
  }
  save() { return this.commit(false) }

  private commit(reset: boolean) {
    this.almanac.syncHat(this)
    this.saved = false
    if (!reset) {
      if (this.corrupt || this.stale || this.resetFailed) return false
      try {
        const raw = localStorage.getItem(saveKey) ?? null
        const current = parseSlot(raw)
        // Compare the original bytes too. This covers unversioned saves, removal,
        // and two writers that happened to produce the same revision.
        if (raw !== this.lastRaw || (current.runId && current.runId !== this.runId) ||
            current.revision > this.revision) {
          this.stale = true
          return false
        }
      } catch { this.corrupt = true; return false }
    }
    const revision = this.revision + 1
    if (!Number.isSafeInteger(revision)) return false
    try {
      const raw = JSON.stringify({
        runId: this.runId, revision, festival: this.festival.toJSON(),
        daylightPhase: this.clock?.snapshot() ?? this.phase,
        mood: this.mood, autoDaylight: this.autoDaylight, gyotaku: this.gyotaku,
        almanac: this.almanac.toJSON(), medals: [...this.medals], improvements: this.improvements,
        bestRegatta: this.bestRegatta, bestSkyglide: this.bestSkyglide,
        awake: [...this.player.awake], postcards: [...this.postcards], rewards: [...this.rewards],
        met: [...this.met], mailDelivered: [...this.mailDelivered], opened: [...this.opened], collected: [...this.collected],
        summitPlayed: this.summitPlayed, fullResonance: this.fullResonance, bestRally: this.bestRally, bestFlight: this.bestFlight,
        introSeen: this.introSeen, style: this.style, wearingHat: this.wearingHat, volume: this.volume, muted: this.muted,
      })
      localStorage.setItem(saveKey, raw)
      this.lastRaw = raw
      this.revision = revision
      this.corrupt = this.stale = this.resetFailed = false
      this.saved = true
      if (reset || this.migrate) {
        // A committed main slot always wins, even if legacy cleanup fails.
        try { localStorage.removeItem(FESTIVAL_SAVE_KEY) } catch { /* read-only legacy slot */ }
        this.migrate = false
      }
    } catch {
      // An unsuccessful explicit reset must never overwrite the old run on retry.
      if (reset) this.resetFailed = true
    }
    return this.saved
  }
}
