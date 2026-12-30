/**
 * Shared v3.0.0 Master Contracts — 《汐风巡礼：四时风神之庭》 (Shiokaze: Sanctuary of the Four Winds)
 *
 * Pure data, coordinates, and deterministic math — zero DOM or Three.js side effects.
 * Frozen across Squad A (Models), Squad B (4800m World & Shaders), Squad C (Zero-VIMS Camera & Kinetic Physics),
 * and Squad D (Playable 3D Onboarding, Flute Sonar, Four-Season Audio & UI).
 */

export const WORLD_VERSION_V3 = '3.1.0'
export const MAP_VERSION_V3 = 30

/** Half-extent of the 4800m × 4800m world square (23.04 km² total expanse). */
export const WORLD_LIMIT = 2400
export const FOG_LINE_V3 = 168
export const CLOUD_LINE_V3 = 195
export const FROST_ENTER_Y = 190
export const FROST_EXIT_Y = 180

export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter' | 'sky'
export type ContinentId = 'main' | 'spring' | 'autumn' | 'winter' | 'reef' | 'east'

export interface Vec2 {
  readonly x: number
  readonly z: number
}

export interface Vec3 extends Vec2 {
  readonly y: number
}

export interface ContinentSpec {
  readonly id: ContinentId
  readonly season: Exclude<SeasonId, 'sky'>
  readonly name: string
  readonly subtitle: string
  readonly x: number
  readonly z: number
  readonly radius: number
  readonly peak: number
}

/**
 * Six mathematically disjoint surface continents & atolls arranged around the Central Mirror Sea.
 * Every pairwise center distance exceeds r1 + r2 + 80m, connected by 4 monumental bridges/causeways.
 */
export const CONTINENTS_V3: Readonly<Record<ContinentId, ContinentSpec>> = {
  spring: {
    id: 'spring',
    season: 'spring',
    name: '吉野千本樱洲',
    subtitle: '浮花风车谷 · 紫藤水都',
    x: -1120,
    z: 420,
    radius: 540,
    peak: 188,
  },
  main: {
    id: 'main',
    season: 'summer',
    name: '潮音镜海本洲',
    subtitle: '汐见夏港 · 琉璃青洞',
    x: -60,
    z: 420,
    radius: 440,
    peak: 168,
  },
  autumn: {
    id: 'autumn',
    season: 'autumn',
    name: '岚山红叶神洲',
    subtitle: '清水悬空台 · 千本朱鸟居',
    x: 1080,
    z: 380,
    radius: 560,
    peak: 238,
  },
  winter: {
    id: 'winter',
    season: 'winter',
    name: '极北银山圣岳洲',
    subtitle: '雪灯温泉街 · 藏王树冰峰',
    x: -40,
    z: -1060,
    radius: 740,
    peak: 360,
  },
  reef: {
    id: 'reef',
    season: 'summer',
    name: '白鸥灯台环礁',
    subtitle: '千寻镜海尽头 · 守夜灯塔',
    x: -60,
    z: 1360,
    radius: 165,
    peak: 64,
  },
  east: {
    id: 'east',
    season: 'summer',
    name: '鸣砂风琴群礁',
    subtitle: '白垩风车 · 潮音石琴湾',
    x: 1180,
    z: -680,
    radius: 280,
    peak: 96,
  },
} as const

export const CONTINENT_IDS = Object.keys(CONTINENTS_V3) as ContinentId[]

/** Exact root node names exported in `public/models/sanctuary.glb` by Squad A. */
export const SANCTUARY_MODEL_NODES = [
  'CC0_AlpineBoulder',
  'CC0_SeaStackRock',
  'CC0_GorgeCliffRock',
  'CC0_HollowSecretTrunk',
  'CC0_JuhyoSnowPine',
  'CC0_AncientMotherBough',
  'CC0_ForestFern',
  'CC0_GinzanGasLamp',
  'CC0_CausewayTimber',
  'GreatSeaTorii',
  'KiyomizuStage',
  'GinzanBathhouse',
  'GasshoWatermill',
  'PetalWindmill',
  'WisteriaPergola',
  'SkyRuinIsland',
  'SanctuaryTemple',
  'SkyKoiSpirit',
  'OrigamiGuideBird',
  'SnowMonkey',
  'ResonanceBellRing',
  'WindDewNook',
] as const

export type SanctuaryModelNode = (typeof SANCTUARY_MODEL_NODES)[number]

export interface MegaBridgeSpec {
  readonly id: string
  readonly name: string
  readonly from: Vec2
  readonly to: Vec2
  readonly deckBaseY: number
  readonly archRise: number
  readonly halfWidth: number
  /** Clear central water span where boats can sail freely underneath. */
  readonly boatClearHalfSpan: number
}

/**
 * Inter-continental monumental bridges connecting Spring <-> Summer <-> Autumn <-> Winter.
 * High arch profiles leave >= 9.5m mast clearance over central navigation channels.
 */
export const MEGA_BRIDGES: readonly MegaBridgeSpec[] = [
  {
    id: 'bridge-wisteria-spring-summer',
    name: '紫藤百灯跨海长桥',
    from: { x: -592, z: 420 },
    to: { x: -488, z: 420 },
    deckBaseY: 4.5,
    archRise: 7.4,
    halfWidth: 3.4,
    boatClearHalfSpan: 28,
  },
  {
    id: 'bridge-crimson-summer-autumn',
    name: '红叶云虹悬索长桥',
    from: { x: 368, z: 400 },
    to: { x: 532, z: 400 },
    deckBaseY: 16.0,
    archRise: 9.5,
    halfWidth: 3.6,
    boatClearHalfSpan: 48,
  },
  {
    id: 'bridge-hoarfrost-summer-winter',
    name: '雾凇朱红双曲雪桥',
    from: { x: -60, z: -12 },
    to: { x: -60, z: -332 },
    deckBaseY: 5.2,
    archRise: 11.5,
    halfWidth: 3.5,
    boatClearHalfSpan: 55,
  },
] as const

/**
 * 345m Spirited-Away-inspired Mirror Sea-Causeway linking Summer South Harbor to White-Gull Lighthouse Atoll,
 * passing through the 22m Vermilion Great Sea Torii with a central 10m-wide deep boat channel.
 */
export const MIRROR_CAUSEWAY = {
  x: -60,
  zStart: 852,
  zEnd: 1202,
  halfWidth: 5.5,
  deckY: 0.07,
  waterFilmY: 0.14,
  torii: {
    x: -60,
    z: 1030,
    height: 22,
    pillarHalfSpan: 6.8,
    pillarRadius: 1.05,
    clearHeight: 16.2,
    /** Central deep boat channel z ∈ [1024.5, 1035.5], flanked by curved stepping-stone bypasses. */
    channelHalfWidthZ: 5.5,
    channelDepthY: -2.1,
    bypassOuterRadiusX: 12.8,
    bypassInnerRadiusX: 8.6,
  },
} as const

export interface SkyIslandSpec {
  readonly id: `sky-${1 | 2 | 3 | 4 | 5 | 6 | 7}`
  readonly name: string
  readonly x: number
  readonly z: number
  readonly deckY: number
  readonly thickness: number
  readonly radius: number
  readonly waterfallYaw: number
  readonly hasSanctuaryBell?: boolean
}

/**
 * Layer-3 Floating Cloud-Sea Archipelago (7 Laputa-style mossy sky-garden ruins from 258m to 460m).
 */
export const SKY_ISLANDS_V3: readonly SkyIslandSpec[] = [
  { id: 'sky-1', name: '迎风浮庭 · 初云阶', x: -140, z: -920, deckY: 258, thickness: 18, radius: 36, waterfallYaw: 0.4 },
  { id: 'sky-2', name: '流瀑浮庭 · 垂银台', x: 85, z: -790, deckY: 292, thickness: 20, radius: 42, waterfallYaw: 1.8 },
  { id: 'sky-3', name: '星盘浮庭 · 候风坛', x: 220, z: -560, deckY: 328, thickness: 22, radius: 46, waterfallYaw: -1.1 },
  { id: 'sky-4', name: '双鲤浮庭 · 云游苑', x: 90, z: -340, deckY: 364, thickness: 24, radius: 52, waterfallYaw: 2.5 },
  { id: 'sky-5', name: '千钟浮庭 · 鸣霄廊', x: -135, z: -240, deckY: 398, thickness: 22, radius: 44, waterfallYaw: -0.6 },
  { id: 'sky-6', name: '四时回响台 · 望界阶', x: -110, z: -30, deckY: 430, thickness: 21, radius: 40, waterfallYaw: 0.9 },
  {
    id: 'sky-7',
    name: '四时天风圣殿 · 云顶终庭',
    x: -20,
    z: 120,
    deckY: 460,
    thickness: 28,
    radius: 64,
    waterfallYaw: Math.PI,
    hasSanctuaryBell: true,
  },
] as const

/** Cantilevered Autumn Cliff-Stage (清水悬空红叶大舞台) elevated deck over Momiji gorge. */
export const KIYOMIZU_STAGE_DECK = {
  x: 940,
  z: 430,
  deckY: 118,
  undersideY: 115.6,
  halfWidthX: 16,
  halfDepthZ: 11,
  yaw: 0,
} as const

export interface SkyKoiOrbitSpec {
  readonly id: 'koi-lower' | 'koi-upper'
  readonly name: string
  readonly centerX: number
  readonly centerZ: number
  readonly radiusX: number
  readonly radiusZ: number
  readonly baseY: number
  readonly ampY: number
  readonly periodSec: number
  readonly phase: number
  readonly lengthMeters: number
}

/** Dual 26-meter Sky-Koi Wind-Leviathans patrolling the upper clouds. */
export const SKY_KOI_ORBITS: readonly SkyKoiOrbitSpec[] = [
  {
    id: 'koi-lower',
    name: '巡天青云鲤',
    centerX: -35,
    centerZ: -600,
    radiusX: 125,
    radiusZ: 185,
    baseY: 316,
    ampY: 20,
    periodSec: 96,
    phase: 0,
    lengthMeters: 26,
  },
  {
    id: 'koi-upper',
    name: '巡天鎏金鲤',
    centerX: -20,
    centerZ: -78,
    radiusX: 118,
    radiusZ: 92,
    baseY: 468,
    ampY: 11,
    periodSec: 92,
    phase: 0.15,
    lengthMeters: 26,
  },
] as const

export function sampleSkyKoiPose(orbit: SkyKoiOrbitSpec, seconds: number): Vec3 & { yaw: number; pitch: number; vx: number; vy: number; vz: number } {
  const w = (Math.PI * 2) / orbit.periodSec
  const t = seconds * w + orbit.phase
  // Smooth Lissajous / figure-eight sky current
  const x = orbit.centerX + orbit.radiusX * Math.sin(t)
  const z = orbit.centerZ + orbit.radiusZ * Math.cos(t) * (0.78 + 0.22 * Math.cos(t))
  const y = orbit.baseY + orbit.ampY * Math.sin(t * 2 + 0.4)
  const dt = 0.05
  const t2 = (seconds + dt) * w + orbit.phase
  const x2 = orbit.centerX + orbit.radiusX * Math.sin(t2)
  const z2 = orbit.centerZ + orbit.radiusZ * Math.cos(t2) * (0.78 + 0.22 * Math.cos(t2))
  const y2 = orbit.baseY + orbit.ampY * Math.sin(t2 * 2 + 0.4)
  const vx = (x2 - x) / dt
  const vy = (y2 - y) / dt
  const vz = (z2 - z) / dt
  const horiz = Math.max(0.001, Math.hypot(vx, vz))
  return {
    x,
    y,
    z,
    yaw: Math.atan2(vx, -vz),
    pitch: Math.atan2(vy, horiz),
    vx,
    vy,
    vz,
  }
}

export interface ResonanceRingSpec {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly z: number
  readonly yaw: number
  readonly radius: number
  readonly boostSpeed: number
  readonly boostVy: number
  readonly midiNote: number
  readonly corridor: 'spring_bay' | 'bay_autumn' | 'winter_ascent' | 'sky_sanctuary'
}

/**
 * 18 Mid-Air Bronze Resonance Wind-Chime Gates forming aerial kinetic highways across continents & up to 460m Sky Sanctuary.
 */
export const RESONANCE_CHIME_RINGS: readonly ResonanceRingSpec[] = [
  // Spring Overlook -> Summer Harbor highway
  { id: 'res-1', x: -608, y: 42, z: 420, yaw: Math.PI / 2, radius: 6.5, boostSpeed: 28, boostVy: 4.2, midiNote: 74, corridor: 'spring_bay' },
  { id: 'res-2', x: -510, y: 38, z: 420, yaw: Math.PI / 2, radius: 6.5, boostSpeed: 28, boostVy: 4.5, midiNote: 76, corridor: 'spring_bay' },
  { id: 'res-3', x: -395, y: 34, z: 425, yaw: Math.PI / 2, radius: 6.5, boostSpeed: 29, boostVy: 4.2, midiNote: 79, corridor: 'spring_bay' },
  // Summer East Cliff -> Autumn Kiyomizu Gorge highway
  { id: 'res-4', x: 385, y: 48, z: 402, yaw: Math.PI / 2, radius: 6.8, boostSpeed: 29, boostVy: 5.5, midiNote: 76, corridor: 'bay_autumn' },
  { id: 'res-5', x: 510, y: 58, z: 404, yaw: Math.PI / 2, radius: 6.8, boostSpeed: 30, boostVy: 6.2, midiNote: 79, corridor: 'bay_autumn' },
  { id: 'res-6', x: 645, y: 74, z: 410, yaw: Math.PI / 2, radius: 6.8, boostSpeed: 30, boostVy: 11.0, midiNote: 81, corridor: 'bay_autumn' },
  { id: 'res-7', x: 810, y: 98, z: 422, yaw: Math.PI / 2, radius: 7.0, boostSpeed: 31, boostVy: 9.5, midiNote: 86, corridor: 'bay_autumn' },
  // Winter Zao Ski-Jump -> First Sky Island (sky-1 at 258m) — Monte-Carlo calibrated for 35/35 deck reach
  { id: 'res-8', x: -95, y: 218, z: -1020, yaw: 0.45, radius: 8.2, boostSpeed: 30, boostVy: 16.5, midiNote: 72, corridor: 'winter_ascent' },
  { id: 'res-9', x: -122, y: 252, z: -965, yaw: 0.45, radius: 8.2, boostSpeed: 24.5, boostVy: 6.5, midiNote: 76, corridor: 'winter_ascent' },
  // Sky-1 -> Sky-7 Celestial Spiral Highway (258m -> 460m)
  { id: 'res-10', x: -32, y: 278, z: -855, yaw: 2.10, radius: 7.8, boostSpeed: 31, boostVy: 12.5, midiNote: 74, corridor: 'sky_sanctuary' },
  { id: 'res-11', x: 155, y: 312, z: -675, yaw: 2.60, radius: 7.8, boostSpeed: 31, boostVy: 12.8, midiNote: 79, corridor: 'sky_sanctuary' },
  { id: 'res-12', x: 162, y: 348, z: -448, yaw: -2.61, radius: 7.8, boostSpeed: 32, boostVy: 13.0, midiNote: 81, corridor: 'sky_sanctuary' },
  { id: 'res-13', x: -24, y: 384, z: -288, yaw: -2.00, radius: 7.8, boostSpeed: 32, boostVy: 12.8, midiNote: 83, corridor: 'sky_sanctuary' },
  { id: 'res-14', x: -126, y: 416, z: -135, yaw: 3.03, radius: 7.8, boostSpeed: 32, boostVy: 12.5, midiNote: 86, corridor: 'sky_sanctuary' },
  { id: 'res-15', x: -66, y: 448, z: 45, yaw: 2.60, radius: 8.2, boostSpeed: 32, boostVy: 12.5, midiNote: 88, corridor: 'sky_sanctuary' },
  // Mirror Sea Torii Sail/Glide Boost Gates
  { id: 'res-16', x: -60, y: 11, z: 945, yaw: 0, radius: 7.0, boostSpeed: 28, boostVy: 3.5, midiNote: 76, corridor: 'spring_bay' },
  { id: 'res-17', x: -60, y: 12, z: 1030, yaw: 0, radius: 7.5, boostSpeed: 30, boostVy: 4.5, midiNote: 81, corridor: 'spring_bay' },
  { id: 'res-18', x: -60, y: 14, z: 1135, yaw: 0, radius: 7.0, boostSpeed: 28, boostVy: 3.8, midiNote: 86, corridor: 'spring_bay' },
] as const

export type TutorialBeatId =
  | 'move_sprint'
  | 'glide_gap'
  | 'climb_ledge'
  | 'flute_windmill'
  | 'hidden_dew'
  | 'vista_freedom'

export interface TutorialBeatSpec {
  readonly id: TutorialBeatId
  readonly order: 1 | 2 | 3 | 4 | 5 | 6
  readonly title: string
  readonly keyBadge: string
  readonly worldPrompt: string
  readonly anchor: Vec3
  readonly triggerRadius: number
  readonly birdPerch?: Vec3
  readonly birdTarget?: Vec3
}

/** Spawn & 6-Beat Zero-Menu Playable In-World Spring Onboarding Corridor. */
export const SPAWN_V3 = { x: -746, y: 4.2, z: 420, yaw: Math.PI / 2 } as const

export const SPRING_TUTORIAL_BEATS: readonly TutorialBeatSpec[] = [
  {
    id: 'move_sprint',
    order: 1,
    title: '春渠初步',
    keyBadge: 'WASD / Shift',
    worldPrompt: '【WASD】漫步樱渠 · 按住【Shift】轻跑（下坡可顺势滑坡！）',
    anchor: { x: -732, y: 5.4, z: 420 },
    triggerRadius: 22,
  },
  {
    id: 'glide_gap',
    order: 2,
    title: '飞膜越溪',
    keyBadge: 'Space × 2',
    worldPrompt: '看折纸风雀！【Space】跃起 → 空中按住【Space】展开飞膜滑翔过断桥',
    anchor: { x: -698, y: 6.2, z: 420 },
    triggerRadius: 18,
    birdPerch: { x: -702, y: 4.9, z: 418.4 },
    birdTarget: { x: -680, y: 5.2, z: 418.4 },
  },
  {
    id: 'climb_ledge',
    order: 3,
    title: '紫藤攀阶',
    keyBadge: '贴壁上行',
    worldPrompt: '贴近青苔藤壁向上移动即可【攀爬】（留意身旁风羽体力环）',
    anchor: { x: -668, y: 7.4, z: 420 },
    triggerRadius: 14,
  },
  {
    id: 'flute_windmill',
    order: 4,
    title: '笛唤春风',
    keyBadge: 'F 或 R',
    worldPrompt: '按【F】或【R】吹响风铃笛 · 唤醒浮花大风车并聆听秘境风铃回音',
    anchor: { x: -648, y: 11.2, z: 420 },
    triggerRadius: 15,
    birdPerch: { x: -646, y: 10.4, z: 416 },
    birdTarget: { x: -640, y: 10.2, z: 404 },
  },
  {
    id: 'hidden_dew',
    order: 5,
    title: '树龛寻露',
    keyBadge: '循音探秘',
    worldPrompt: '跟随引路风雀与清脆回音，走进侧畔千年空心樱树洞拾取「四时风绒露」',
    anchor: { x: -640, y: 10.6, z: 404 },
    triggerRadius: 16,
  },
  {
    id: 'vista_freedom',
    order: 6,
    title: '四时巡礼',
    keyBadge: 'E 扬帆 / P 留影',
    worldPrompt: '乘风车花流升上望岳樱台！过紫藤长桥、滑草滑雪，或至运河口按【E】扬帆环游四季',
    anchor: { x: -622, y: 36.5, z: 420 },
    triggerRadius: 28,
  },
] as const

export type HiddenNookKind =
  | 'hollow_tree'
  | 'waterfall_veil'
  | 'bridge_arch'
  | 'stage_rafter'
  | 'torii_fox_niche'
  | 'onsen_monkey_ledge'
  | 'grotto_lantern'
  | 'sky_astrolabe'

export interface HiddenWindDewSpec {
  readonly id: `fruit-${number}`
  readonly season: SeasonId
  readonly title: string
  readonly nookKind: HiddenNookKind
  /** Relative or world anchor specification; yOffset above local floor unless absoluteY is true. */
  readonly x: number
  readonly z: number
  readonly yOffset: number
  readonly absoluteY?: boolean
  readonly guideBirdOffset: Vec2
  readonly chimeMidi: number
}

/**
 * 24 World-Hidden Four-Season Wind-Dew Fruits (四时风绒露).
 * NO long-range neon aura billboards — discovered via Origami Guide-Birds (<26m), stone cairns,
 * architectural curiosity, and Flute Acoustic Sonar (`F`/`R` within 95m)!
 */
export const HIDDEN_WIND_DEW_SITES: readonly HiddenWindDewSpec[] = [
  // Spring (5)
  { id: 'fruit-1', season: 'spring', title: '初航母樱空心龛', nookKind: 'hollow_tree', x: -640, z: 404, yOffset: 1.05, guideBirdOffset: { x: -5, z: 8 }, chimeMidi: 76 },
  { id: 'fruit-2', season: 'spring', title: '紫藤长桥拱下梁', nookKind: 'bridge_arch', x: -565, z: 420, yOffset: 1.2, guideBirdOffset: { x: -10, z: -4 }, chimeMidi: 79 },
  { id: 'fruit-3', season: 'spring', title: '浮花二号风车阁檐', nookKind: 'stage_rafter', x: -960, z: 540, yOffset: 8.4, guideBirdOffset: { x: 8, z: -6 }, chimeMidi: 81 },
  { id: 'fruit-4', season: 'spring', title: '岚山幽竹水帘洞', nookKind: 'waterfall_veil', x: -1240, z: 320, yOffset: 1.15, guideBirdOffset: { x: 9, z: 7 }, chimeMidi: 83 },
  { id: 'fruit-5', season: 'spring', title: '吉野千本樱云顶祠', nookKind: 'hollow_tree', x: -1140, z: 435, yOffset: 1.2, guideBirdOffset: { x: 7, z: -7 }, chimeMidi: 88 },
  // Summer & Atolls (6)
  { id: 'fruit-6', season: 'summer', title: '潮音港石栈暗龛', nookKind: 'bridge_arch', x: -42, z: 548, yOffset: 1.0, guideBirdOffset: { x: 6, z: 8 }, chimeMidi: 74 },
  { id: 'fruit-7', season: 'summer', title: '海中大鸟居横木顶', nookKind: 'stage_rafter', x: -60, z: 1030, yOffset: 19.2, absoluteY: true, guideBirdOffset: { x: 11, z: -8 }, chimeMidi: 86 },
  { id: 'fruit-8', season: 'summer', title: '琉璃青洞天窗礁台', nookKind: 'grotto_lantern', x: -240, z: 680, yOffset: 2.2, guideBirdOffset: { x: 10, z: 9 }, chimeMidi: 79 },
  { id: 'fruit-9', season: 'summer', title: '千叠茶坡竹笕石洞', nookKind: 'hollow_tree', x: 185, z: 350, yOffset: 1.1, guideBirdOffset: { x: -8, z: 6 }, chimeMidi: 81 },
  { id: 'fruit-10', season: 'summer', title: '白鸥灯台背风礁窟', nookKind: 'grotto_lantern', x: -88, z: 1410, yOffset: 1.15, guideBirdOffset: { x: 8, z: -9 }, chimeMidi: 84 },
  { id: 'fruit-11', season: 'summer', title: '鸣砂风琴潮音石隙', nookKind: 'grotto_lantern', x: 1145, z: -655, yOffset: 1.2, guideBirdOffset: { x: -9, z: 7 }, chimeMidi: 78 },
  // Autumn (5)
  { id: 'fruit-12', season: 'autumn', title: '合掌水车轮下苔龛', nookKind: 'waterfall_veil', x: 686, z: 396, yOffset: 1.1, guideBirdOffset: { x: -8, z: -5 }, chimeMidi: 76 },
  { id: 'fruit-13', season: 'autumn', title: '清水悬空舞台榉梁暗阁', nookKind: 'stage_rafter', x: 940, z: 430, yOffset: 111.5, absoluteY: true, guideBirdOffset: { x: -14, z: 6 }, chimeMidi: 81 },
  { id: 'fruit-14', season: 'autumn', title: '千本朱鸟居狐狸秘径', nookKind: 'torii_fox_niche', x: 1065, z: 335, yOffset: 1.1, guideBirdOffset: { x: -7, z: 9 }, chimeMidi: 83 },
  { id: 'fruit-15', season: 'autumn', title: '红叶飞瀑三级岩窟', nookKind: 'waterfall_veil', x: 995, z: 515, yOffset: 1.2, guideBirdOffset: { x: -9, z: -8 }, chimeMidi: 85 },
  { id: 'fruit-16', season: 'autumn', title: '金银杏古刹钟楼顶梁', nookKind: 'stage_rafter', x: 1210, z: 270, yOffset: 6.4, guideBirdOffset: { x: -8, z: 6 }, chimeMidi: 88 },
  // Winter (4)
  { id: 'fruit-17', season: 'winter', title: '银山汤街暖桥石灯龛', nookKind: 'bridge_arch', x: -40, z: -615, yOffset: 1.1, guideBirdOffset: { x: 7, z: 9 }, chimeMidi: 72 },
  { id: 'fruit-18', season: 'winter', title: '地狱谷雪猴秘汤岩棚', nookKind: 'onsen_monkey_ledge', x: -116, z: -886, yOffset: 1.15, guideBirdOffset: { x: 9, z: 6 }, chimeMidi: 77 },
  { id: 'fruit-19', season: 'winter', title: '藏王树冰冰瀑回音洞', nookKind: 'waterfall_veil', x: 125, z: -1020, yOffset: 1.2, guideBirdOffset: { x: -10, z: 8 }, chimeMidi: 81 },
  { id: 'fruit-20', season: 'winter', title: '极北雪冠观星石祠', nookKind: 'torii_fox_niche', x: -40, z: -1272, yOffset: 1.25, guideBirdOffset: { x: 6, z: 10 }, chimeMidi: 86 },
  // Floating Sky Archipelago (4)
  { id: 'fruit-21', season: 'sky', title: '流瀑浮庭垂云石龛', nookKind: 'sky_astrolabe', x: 92, z: -784, yOffset: 293.2, absoluteY: true, guideBirdOffset: { x: -10, z: -6 }, chimeMidi: 83 },
  { id: 'fruit-22', season: 'sky', title: '双鲤浮庭星盘心蕊', nookKind: 'sky_astrolabe', x: 90, z: -340, yOffset: 365.5, absoluteY: true, guideBirdOffset: { x: -12, z: 8 }, chimeMidi: 86 },
  { id: 'fruit-23', season: 'sky', title: '千钟浮庭悬钟梁顶', nookKind: 'sky_astrolabe', x: -135, z: -240, yOffset: 403.5, absoluteY: true, guideBirdOffset: { x: 10, z: 6 }, chimeMidi: 88 },
  { id: 'fruit-24', season: 'sky', title: '四时天风圣殿穹顶露台', nookKind: 'sky_astrolabe', x: -20, z: 120, yOffset: 468.2, absoluteY: true, guideBirdOffset: { x: 0, z: 14 }, chimeMidi: 91 },
] as const

export interface ComfortCameraSettings {
  /** Strong anti-motion-sickness stabilization (default: true). */
  readonly antiVimsEnabled: boolean
  /** Base horizontal-friendly vertical FOV in degrees: 52 | 58 | 64 (default: 58). */
  readonly baseFov: 52 | 58 | 64
  /** Subtle center-screen translucent horizon anchor dot during movement (default: false, user-togglable). */
  readonly centerAnchorDot: boolean
}

export const DEFAULT_COMFORT_SETTINGS: ComfortCameraSettings = {
  antiVimsEnabled: true,
  baseFov: 58,
  centerAnchorDot: false,
}

export const VIMS_CAMERA_FILTER = {
  /** Grounded vertical deadband (±m) absorbing stairs, cobbles & triangle seams without pitching horizon. */
  verticalDeadbandMeters: 0.42,
  /** Gentle recentering speed inside deadband (s^-1) so long gentle slopes gradually re-align without jerk. */
  deadbandRecenterRate: 2.1,
  /** Outside-deadband smooth follow rate (s^-1). */
  outsideFollowRate: 8.5,
  /** Camera-local horizontal framing deadzone (±m) absorbing micro-strafe zigzags. */
  lateralDeadbandMeters: 0.20,
  /** Landing impact vertical absorber duration (s). */
  landingBufferSec: 0.24,
} as const

export const SLOPE_SURF_CONFIG = {
  minDownhillGrade: 0.20,
  maxSurfSpeed: 21.0,
  surfAccel: 14.5,
  skiJumpBonusVy: 3.4,
  skiJumpSpeedPreserve: 1.08,
} as const

export const CHIME_BOOST_CONFIG = {
  ringHitRadiusPadding: 1.8,
  staminaRefill: 1.5,
  boostHoldSeconds: 2.8,
  koiSlipstreamRadius: 13.5,
  koiHistorySeconds: 3.2,
  koiTailOffsetMeters: 12.0,
  koiTargetSpeed: 31.5,
  koiLiftVy: 9.5,
} as const

export interface MirrorEchoSpotSpec {
  readonly id: 'echo-north' | 'echo-mid' | 'echo-torii'
  readonly x: number
  readonly z: number
  readonly radius: number
  readonly midiNote: number
  readonly whisper: string
}

/** Three diegetic ripple-resonance spots along the 350m Mirror Sea-Causeway (「镜海余波」). */
export const MIRROR_ECHO_SPOTS: readonly MirrorEchoSpotSpec[] = [
  {
    id: 'echo-north',
    x: -60,
    z: 904,
    radius: 5.2,
    midiNote: 76,
    whisper: '浅水记住了一串向南远行的旧脚印，涟漪正朝海中朱红鸟居轻轻回荡……',
  },
  {
    id: 'echo-mid',
    x: -62.2,
    z: 956,
    radius: 5.2,
    midiNote: 79,
    whisper: '两圈水纹在此交叠，水面浮现出折纸风雀掠海的淡金倒影……',
  },
  {
    id: 'echo-torii',
    x: -57.8,
    z: 1004,
    radius: 5.5,
    midiNote: 84,
    whisper: '大鸟居的倒影在水波中合拢，昔日守灯人与老邮差的笛声跨海重逢！',
  },
] as const

/** Shortest-arc angle interpolation for 120Hz -> Display Refresh pose blending. */
export function lerpAngleRad(a: number, b: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a))
  return a + diff * alpha
}

/**
 * Pure vertical hysteresis deadband + smooth recenter step used by CameraRig
 * so BOTH focus.y and eye.y share a filtered pivot, eliminating 20cm-step pitch whip.
 */
export function stepVerticalDeadband(
  currentFilteredY: number,
  rawTargetY: number,
  dt: number,
  grounded: boolean,
  antiVimsEnabled: boolean,
): number {
  if (!Number.isFinite(currentFilteredY)) return rawTargetY
  if (!antiVimsEnabled) {
    return currentFilteredY + (rawTargetY - currentFilteredY) * (1 - Math.exp(-16 * dt))
  }
  const delta = rawTargetY - currentFilteredY
  const band = grounded ? VIMS_CAMERA_FILTER.verticalDeadbandMeters : 0.12
  const innerRate = grounded ? VIMS_CAMERA_FILTER.deadbandRecenterRate : 6.0
  const inner = Math.min(Math.abs(delta), band)
  const step = inner * (1 - Math.exp(-innerRate * dt)) +
    Math.max(0, Math.abs(delta) - band) * (1 - Math.exp(-VIMS_CAMERA_FILTER.outsideFollowRate * dt))
  return currentFilteredY + Math.sign(delta) * step
}

/** Multi-layer elevated sky-island & Kiyomizu stage surface query. Returns undefined when not supported by an elevated layer. */
export function queryElevatedSurface(x: number, z: number, footY?: number): number | undefined {
  // Check 7 Floating Sky-Garden Islands (top-down so higher overlapping terraces win)
  for (let i = SKY_ISLANDS_V3.length - 1; i >= 0; i--) {
    const isl = SKY_ISLANDS_V3[i]
    const dx = x - isl.x
    const dz = z - isl.z
    if (Math.abs(dx) > isl.radius || Math.abs(dz) > isl.radius) continue
    const r = Math.hypot(dx, dz)
    if (r > isl.radius) continue
    const rimDrop = r > isl.radius - 2.4 ? ((r - (isl.radius - 2.4)) / 2.4) * 0.45 : 0
    const surfaceY = isl.deckY - rimDrop
    if (footY === undefined || footY >= surfaceY - 1.65) {
      return surfaceY
    }
  }
  // Check Kiyomizu Cantilevered Cliff-Stage deck
  const st = KIYOMIZU_STAGE_DECK
  if (Math.abs(x - st.x) <= st.halfWidthX && Math.abs(z - st.z) <= st.halfDepthZ) {
    if (footY === undefined || footY >= st.deckY - 1.35) {
      return st.deckY
    }
  }
  return undefined
}

/** Underside ceiling collision for Floating Sky-Islands & Kiyomizu Stage so upward flight doesn't clip through bottoms. */
export function queryElevatedCeiling(x: number, z: number, bodyBottomY: number, bodyTopY: number): number | undefined {
  for (const isl of SKY_ISLANDS_V3) {
    const dx = x - isl.x
    const dz = z - isl.z
    if (Math.abs(dx) > isl.radius || Math.abs(dz) > isl.radius) continue
    const r = Math.hypot(dx, dz)
    if (r > isl.radius) continue
    const taper = Math.sqrt(Math.max(0, 1 - (r / isl.radius) ** 2))
    const undersideY = isl.deckY - isl.thickness * taper
    if (bodyBottomY < isl.deckY - 1.65 && bodyTopY >= undersideY && bodyBottomY <= isl.deckY - 0.5) {
      return undersideY
    }
  }
  const st = KIYOMIZU_STAGE_DECK
  if (Math.abs(x - st.x) <= st.halfWidthX && Math.abs(z - st.z) <= st.halfDepthZ) {
    if (bodyBottomY < st.deckY - 1.35 && bodyTopY >= st.undersideY && bodyBottomY <= st.deckY - 0.4) {
      return st.undersideY
    }
  }
  return undefined
}

/** Query Mega-Bridge deck elevation at (x, z). */
export function queryMegaBridgeDeck(x: number, z: number): number | undefined {
  for (const b of MEGA_BRIDGES) {
    const dx = b.to.x - b.from.x
    const dz = b.to.z - b.from.z
    const lenSq = dx * dx + dz * dz
    const t = ((x - b.from.x) * dx + (z - b.from.z) * dz) / lenSq
    if (t < 0 || t > 1) continue
    const px = b.from.x + t * dx
    const pz = b.from.z + t * dz
    const lateral = Math.hypot(x - px, z - pz)
    if (lateral > b.halfWidth) continue
    const u = t * 2 - 1
    return b.deckBaseY + b.archRise * (1 - u * u)
  }
  return undefined
}

/**
 * Query the 345m Mirror Sea-Causeway walkable stone height (+0.07m) or flanking stepping-stone bypasses
 * around the Great Sea Torii's central 10m boat channel. Returns undefined inside the central boat channel!
 */
export function queryMirrorCausewayDeck(x: number, z: number): number | undefined {
  const c = MIRROR_CAUSEWAY
  if (z < c.zStart || z > c.zEnd) return undefined
  const dzTorii = z - c.torii.z
  // Central boat channel directly under the 22m Great Sea Torii
  if (Math.abs(dzTorii) <= c.torii.channelHalfWidthZ) {
    const radial = Math.hypot(x - c.torii.x, dzTorii * 1.45)
    if (radial >= c.torii.bypassInnerRadiusX && radial <= c.torii.bypassOuterRadiusX) {
      return c.deckY + 0.03
    }
    return undefined
  }
  // Smooth flare into the flanking bypasses near the Torii
  if (Math.abs(dzTorii) <= 14) {
    const radial = Math.hypot(x - c.torii.x, dzTorii)
    if (radial <= c.torii.bypassOuterRadiusX && (Math.abs(x - c.x) <= c.halfWidth || radial >= c.torii.bypassInnerRadiusX)) {
      return c.deckY
    }
  }
  if (Math.abs(x - c.x) <= c.halfWidth) return c.deckY
  return undefined
}

/** Mirror water film level (+0.14m) on the Mirror Sea-Causeway for ankle-deep wading ripples & reflections. */
export function queryMirrorCausewayWater(x: number, z: number): number | undefined {
  return queryMirrorCausewayDeck(x, z) !== undefined ? MIRROR_CAUSEWAY.waterFilmY : undefined
}

/** Winter high-altitude frost check with 190m enter / 180m exit hysteresis (excludes celestial Sky-Islands). */
export function inWinterFrostZone(x: number, y: number, z: number, wasFrosted = false): boolean {
  const w = CONTINENTS_V3.winter
  const threshold = wasFrosted ? FROST_EXIT_Y : FROST_ENTER_Y
  if (y < threshold || y > 366) return false
  if (queryElevatedSurface(x, z, y) !== undefined) return false
  return Math.hypot(x - w.x, z - w.z) <= w.radius * 0.96
}

/** Collision-free exploration tile key for 4800m × 4800m + sky layer (`0 .. 73727`). */
export const EXPLORE_GRID_STRIDE = 28
export const EXPLORE_GRID_DIM = 192
export const EXPLORE_GRID_HALF = 96
export function explorationTileKey(x: number, z: number, y = 0): number {
  const ix = Math.max(0, Math.min(EXPLORE_GRID_DIM - 1, Math.floor(x / EXPLORE_GRID_STRIDE) + EXPLORE_GRID_HALF))
  const iz = Math.max(0, Math.min(EXPLORE_GRID_DIM - 1, Math.floor(z / EXPLORE_GRID_STRIDE) + EXPLORE_GRID_HALF))
  const skyBit = y >= 225 ? EXPLORE_GRID_DIM * EXPLORE_GRID_DIM : 0
  return skyBit + ix * EXPLORE_GRID_DIM + iz
}
