/**
 * Shared v2.5.0 contracts across Renderer, Terrain, Physics, Avatar, Audio, and Journal.
 * Pure data and deterministic math — zero DOM or Three.js side effects.
 */

export type IslandId = 'main' | 'spring' | 'autumn' | 'winter' | 'reef' | 'east'

export type PainterlyStyleId = 'gouache' | 'ukiyoe' | 'washi'

export interface PainterlyStyleSpec {
  readonly id: PainterlyStyleId
  readonly index: 0 | 1 | 2
  readonly name: string
  readonly medium: string
  readonly scale: 1
}

/**
 * Pure full-resolution (1x, 4x MSAA) Japanese painterly art styles.
 * Pixel downscaling modes have been retired to establish a distinct visual identity.
 */
export const PAINTERLY_STYLES: readonly PainterlyStyleSpec[] = [
  { id: 'gouache', index: 0, name: '吉卜力水粉原画', medium: '厚涂水粉', scale: 1 },
  { id: 'ukiyoe', index: 1, name: '木版浮世绘套色', medium: '巴水版画', scale: 1 },
  { id: 'washi', index: 2, name: '淡彩和纸水彩', medium: '和纸湿彩', scale: 1 },
] as const

export type CameraMode = 'comfort' | 'freelook' | 'drag'

export const CAMERA_MODE_LABELS: Readonly<Record<CameraMode, string>> = {
  comfort: '电影跟随',
  freelook: '自由鼠标',
  drag: '经典拖动',
}

export type OutfitId = 'hat' | 'towel' | 'scarf' | 'brooch'

export interface OutfitSpec {
  readonly id: OutfitId
  readonly name: string
  readonly desc: string
}

export const KEEPSAKE_OUTFITS: readonly OutfitSpec[] = [
  { id: 'hat', name: '夏日麦秆草帽', desc: '小浪在夏滨羽子板连拍十八回后赠予的遮阳草帽' },
  { id: 'towel', name: '温泉叠顶小手巾', desc: '泡过樱见暖足汤与猿吉讨教秘诀后叠在头顶的温泉手巾' },
  { id: 'scarf', name: '绀青风语领巾', desc: '在《四时寄声录》收录满四景海岛旬音后系上的邮差风领巾' },
  { id: 'brooch', name: '潮音海螺徽章', desc: '寻回水帘洞陈年明信片或获团子回赠后别在邮袋上的小徽章' },
] as const

export type SoundTimbre =
  | 'surf_bell'
  | 'cicada_breeze'
  | 'shishi_odoshi'
  | 'mill_creak'
  | 'waterfall_thunder'
  | 'starry_frogs'
  | 'onsen_spring'
  | 'footbath_tide'
  | 'five_glass'
  | 'temple_bell'
  | 'lighthouse_gulls'
  | 'singing_sand'

export interface SoundPostcardSpec {
  readonly id: string
  readonly title: string
  readonly island: IslandId
  readonly x: number
  readonly z: number
  readonly radius: number
  readonly nightPreferred?: boolean
  readonly poem: string
  readonly notes: readonly number[]
  readonly timbre: SoundTimbre
}

/**
 * Four-season soundscapes for 《四时寄声录》 (Acoustic Field-Recording Archive).
 */
export const SOUND_POSTCARDS: readonly SoundPostcardSpec[] = [
  {
    id: 'voice-harbor-bell',
    title: '汐见港 · 潮声与檐下风铃',
    island: 'main',
    x: -26,
    z: 550,
    radius: 11,
    poem: '木栈桥轻晃着退潮的泡沫，邮便舍檐角风铃先替海风报了信。',
    notes: [76, 71, 74, 67],
    timbre: 'surf_bell',
  },
  {
    id: 'voice-meadow-cicada',
    title: '向阳草坡 · 夏蝉与葵浪',
    island: 'main',
    x: 69,
    z: 480,
    radius: 14,
    poem: '日头把向日葵晒出暖香，樟树梢头的蝉声一浪推着一浪。',
    notes: [67, 74, 69, 79],
    timbre: 'cicada_breeze',
  },
  {
    id: 'voice-tea-shishi',
    title: '石垣茶畑 · 竹笕添水声',
    island: 'main',
    x: 173,
    z: 358,
    radius: 10,
    poem: '山泉注满青竹筒，咔哒一声轻叩石钵，茶垄间的暑气便散了一半。',
    notes: [76, 72, 81, 69],
    timbre: 'shishi_odoshi',
  },
  {
    id: 'voice-mill-wheel',
    title: '竹溪水车 · 木轮掬水歌',
    island: 'autumn',
    x: 680,
    z: 392,
    radius: 13,
    poem: '老杉木水轮吱呀转过半圈，溪水顺着竹槽落成一串银珠。',
    notes: [62, 71, 67, 74],
    timbre: 'mill_creak',
  },
  {
    id: 'voice-waterfall-veil',
    title: '幽竹飞瀑 · 水帘岩龛回响',
    island: 'spring',
    x: -1240,
    z: 320,
    radius: 13,
    poem: '飞瀑在岩壁外织成白雾，钻进水帘后，轰鸣忽然化作温润的闷雷。',
    notes: [74, 67, 64, 60],
    timbre: 'waterfall_thunder',
  },
  {
    id: 'voice-mist-frogs',
    title: '杉林夜露 · 林风与溪蛙',
    island: 'main',
    x: -122,
    z: 249,
    radius: 14,
    nightPreferred: true,
    poem: '暮色漫过老杉树根，苔石间的雨蛙替夜行旅人打着节拍。',
    notes: [64, 71, 67, 76],
    timbre: 'starry_frogs',
  },
  {
    id: 'voice-spring-onsen',
    title: '樱见汤池 · 桧木暖泉涌',
    island: 'spring',
    x: -968,
    z: 523,
    radius: 12,
    poem: '乳白热气绕着落樱打转，泉眼每隔几息便轻轻咕嘟一声。',
    notes: [69, 65, 77, 72],
    timbre: 'onsen_spring',
  },
  {
    id: 'voice-spring-footbath',
    title: '樱见水巷 · 足汤听风',
    island: 'spring',
    x: -784,
    z: 428,
    radius: 11,
    poem: '脚心泡在暖汤里，风卷起几瓣樱花，贴着水面打了个转。',
    notes: [74, 79, 71, 67],
    timbre: 'footbath_tide',
  },
  {
    id: 'voice-autumn-chimes',
    title: '红叶回廊 · 五音琉璃齐鸣',
    island: 'autumn',
    x: 709,
    z: 411,
    radius: 11,
    poem: '海蓝至琥珀五枚琉璃铃次第轻碰，余音顺着红枫叶尖滑进海湾。',
    notes: [76, 81, 79, 86, 84],
    timbre: 'five_glass',
  },
  {
    id: 'voice-autumn-bell',
    title: '岚山古祠 · 暮色铜钟余韵',
    island: 'autumn',
    x: 1210,
    z: 270,
    radius: 13,
    poem: '木槌轻触青铜古钟，低沉嗡鸣越过红叶峡谷，惊起两三片金银杏。',
    notes: [69, 57, 64, 76],
    timbre: 'temple_bell',
  },
  {
    id: 'voice-reef-lighthouse',
    title: '白鸥灯台 · 礁浪与白鸥哨',
    island: 'reef',
    x: -65,
    z: 1355,
    radius: 13,
    poem: '白塔顶上的海风最干净，海鸥掠过青铜望远镜时留下一声长哨。',
    notes: [60, 72, 67, 79],
    timbre: 'lighthouse_gulls',
  },
  {
    id: 'voice-east-sand',
    title: '鸣砂东岛 · 帆翼与退潮鸣砂',
    island: 'east',
    x: 1143,
    z: -652,
    radius: 13,
    poem: '白垩风车的帆布在头顶呼呼吃风，脚下金砂每踏一步便轻唱一拍。',
    notes: [62, 69, 66, 78, 74],
    timbre: 'singing_sand',
  },
  {
    id: 'voice-winter-ginzan', island: 'winter', x: -40, z: -615, radius: 18,
    title: '银山汤街 · 雪灯暖流', poem: '热溪从雪檐下流过，灯焰在桥洞里摇晃。', notes: [59, 66, 74], timbre: 'onsen_spring',
  },
  {
    id: 'voice-winter-monkey', island: 'winter', x: -116, z: -886, radius: 14,
    title: '地狱谷 · 猴群踏雪', poem: '松枝上积雪扑簌簌落下，惊起汤池里的一圈水纹。', notes: [64, 71, 78], timbre: 'footbath_tide',
  },
] as const

export type NaturalLawId = 'cloud_thermal' | 'sea_skim' | 'night_fireflies'

export interface NaturalLawSpec {
  readonly id: NaturalLawId
  readonly title: string
  readonly hint: string
  readonly masteredText: string
}

export const NATURAL_LAWS: readonly NaturalLawSpec[] = [
  {
    id: 'cloud_thermal',
    title: '流云借风 · 积云暖柱',
    hint: '传闻海面与山腰缓缓飘移的云影边缘，藏着被日头晒暖的上升云柱……',
    masteredText: '只要滑进大地上流动云影向阳侧的暖白微尘柱，积云热气流就能托着翼膜一路升上高空！',
  },
  {
    id: 'sea_skim',
    title: '掠海气垫 · 贴水长翔',
    hint: '波波说海鸥俯冲到贴近浪尖一米内拉平时，海风会像软垫一样托住翅膀……',
    masteredText: '从高处俯冲加速后贴近海面 1.8 米内巡航，双翼会激起银白水花气垫，下沉大幅减缓、平飞更远！',
  },
  {
    id: 'night_fireflies',
    title: '星宵萤语 · 笛声引路',
    hint: '入夜后竹溪与海蚀拱门会亮起微光，吹响短笛似乎能听见它们的回应……',
    masteredText: '在夕照或星夜吹响呼风哨与芦苇笛，溪流夜萤与海萤会同步明灭，引向瀑布水帘与礁洞秘处！',
  },
] as const

export interface LotusBounceSpec {
  readonly id: `lotus-${1 | 2 | 3 | 4 | 5 | 6}`
  readonly island: IslandId
  readonly x: number
  readonly z: number
  readonly boostVy: number
  readonly label: string
}

/**
 * 6 Acoustic-awakened Giant Mountain Fuki/Lotus Bounce Canopies (山荷叶高弹台).
 * Awakened by pressing R (wind call / reed flute) nearby, permanently forming zero-stamina vertical shortcuts.
 */
export const LOTUS_BOUNCE_SITES: readonly LotusBounceSpec[] = [
  { id: 'lotus-1', island: 'main', x: 164, z: 360, boostVy: 16.5, label: '茶坡山荷叶' },
  { id: 'lotus-2', island: 'main', x: 245, z: 296, boostVy: 18.0, label: '紫阳崖山荷叶' },
  { id: 'lotus-3', island: 'main', x: -245, z: 671, boostVy: 18.5, label: '飞瀑潭山荷叶' },
  { id: 'lotus-4', island: 'spring', x: -711, z: 429, boostVy: 17.5, label: '樱溪山荷叶' },
  { id: 'lotus-5', island: 'autumn', x: 664, z: 409, boostVy: 18.5, label: '枫桥山荷叶' },
  { id: 'lotus-6', island: 'east', x: 1152, z: -638, boostVy: 18.0, label: '鸣砂坡山荷叶' },
] as const

export interface CloudThermalOrbit {
  readonly id: string
  readonly cx: number
  readonly cz: number
  readonly rx: number
  readonly rz: number
  readonly omega: number
  readonly phase: number
  readonly radius: number
  readonly ceiling: number
  readonly lift: number
}

/**
 * 5 Drifting Summer Cumulus Thermal Columns over sea channels & mountain flanks.
 */
export const CLOUD_THERMAL_ORBITS: readonly CloudThermalOrbit[] = [
  { id: 'thermal-east-channel', cx: 783, cz: -250, rx: 46, rz: 28, omega: 0.032, phase: 0.4, radius: 22, ceiling: 142, lift: 11.5 },
  { id: 'thermal-south-bay', cx: -18, cz: 937, rx: 42, rz: 34, omega: -0.028, phase: 1.7, radius: 23, ceiling: 132, lift: 11.0 },
  { id: 'thermal-spring-strait', cx: -540, cz: 510, rx: 38, rz: 30, omega: 0.030, phase: 3.1, radius: 22, ceiling: 136, lift: 11.2 },
  { id: 'thermal-autumn-strait', cx: 451, cz: 458, rx: 40, rz: 32, omega: -0.026, phase: 4.5, radius: 22, ceiling: 138, lift: 11.5 },
  { id: 'thermal-main-west', cx: -373, cz: 377, rx: 30, rz: 40, omega: 0.025, phase: 5.4, radius: 20, ceiling: 158, lift: 12.0 },
] as const

export function cloudThermalPosition(orbit: CloudThermalOrbit, seconds: number) {
  const a = orbit.phase + seconds * orbit.omega
  return {
    x: orbit.cx + Math.cos(a) * orbit.rx,
    z: orbit.cz + Math.sin(a) * orbit.rz,
  }
}

/**
 * Deterministic rising thermal lift at world (x, y, z) at `seconds`.
 * Returns 0 outside thermal columns or above their cloud ceiling.
 */
export function cloudThermalLiftAt(x: number, y: number, z: number, seconds: number): { id: string; lift: number } | null {
  if (y < 1.5) return null
  for (const orbit of CLOUD_THERMAL_ORBITS) {
    if (y > orbit.ceiling + 10) continue
    const pos = cloudThermalPosition(orbit, seconds)
    const d = Math.hypot(x - pos.x, z - pos.z)
    if (d >= orbit.radius) continue
    const radial = 1 - (d / orbit.radius) * (d / orbit.radius)
    const topFade = y > orbit.ceiling - 12 ? Math.max(0, Math.min(1, (orbit.ceiling + 10 - y) / 22)) : 1
    const lift = orbit.lift * (0.45 + 0.55 * radial) * topFade
    if (lift > 0.25) return { id: orbit.id, lift }
  }
  return null
}

/**
 * Shared drifting cloud-shadow factor in [0, 1] (0 = clear sun, 1 = soft cumulus shadow core).
 * Mirrored in pixelRenderer.ts GLSL so visual ground shadows align with summer breeze drift.
 */
export function cloudShadowAt(x: number, z: number, seconds: number): number {
  const u = (x + seconds * 2.6) * 0.0095
  const v = (z - seconds * 1.4) * 0.0095
  const w1 = Math.sin(u * 1.7 + Math.cos(v * 1.3)) * 0.5 + 0.5
  const w2 = Math.cos(u * 0.9 - v * 1.6 + Math.sin(u + v) * 0.7) * 0.5 + 0.5
  const raw = w1 * 0.58 + w2 * 0.42
  if (raw <= 0.58) return 0
  if (raw >= 0.80) return 1
  const t = (raw - 0.58) / 0.22
  return t * t * (3 - 2 * t)
}

export interface GuidingWindTarget {
  readonly label: string
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface GazeTarget {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly priority?: number
}

export type MotionCueKind =
  | 'wing_open'
  | 'dive_start'
  | 'flare_pull'
  | 'flare_apex'
  | 'sea_skim'
  | 'thermal_enter'
  | 'lotus_bounce'
  | 'land_soft'
  | 'land_heavy'
  | 'water_splash'
  | 'guiding_wind'

export interface MotionCueEvent {
  readonly kind: MotionCueKind
  readonly x: number
  readonly y: number
  readonly z: number
  readonly intensity: number
  readonly surface?: 'sand' | 'grass' | 'wood' | 'stone' | 'rock' | 'water'
}
