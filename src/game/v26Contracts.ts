/**
 * Shared v2.6.0 contracts for Multi-Round Masterpiece Evolution:
 * - Alba-style Wildlife Photography Field Guide (11 live island species)
 * - Eastshade-style Scenic Photography Commissions (6 neighbor commissions)
 * - Unified Cloud Thermal & Creek/Sea Drift Fields (visual == physical)
 * - 4-Phase Summit Symphony Soundscape Integration (14 seasonal recordings)
 * - Ceremonial Sound Recording, Photo Poses, and 4-Mood Daylight ('dawn' support)
 * Pure data and deterministic math — zero DOM or Three.js side effects.
 */

import { CLOUD_THERMAL_ORBITS, cloudThermalPosition, type IslandId } from './v25Contracts'

export type { IslandId } from './v25Contracts'

export type WildlifeId =
  | 'tit'
  | 'gull'
  | 'calico'
  | 'capybara'
  | 'koi'
  | 'butterfly'
  | 'crab'
  | 'firefly'
  | 'monkey'
  | 'sky_koi'
  | 'origami'

export interface WildlifeSpec {
  readonly id: WildlifeId
  readonly name: string
  readonly habitat: string
  readonly island: IslandId
  readonly note: string
  readonly radius: number
}

/**
 * Photographable Island Wildlife Species (Alba: A Wildlife Adventure tribute).
 * IDs match `expansionScene.ts` `liveSightings` 1-to-1.
 */
export const WILDLIFE_SPECIES: readonly WildlifeSpec[] = [
  {
    id: 'tit',
    name: '银喉长尾山雀',
    habitat: '向阳草坡 · 杉木岭长椅',
    island: 'main',
    note: '蓬松得像糯米团子的小山雀。若是放轻脚步或在木椅上静坐片刻，它们便会歪着脑袋重新落回近处枝头。',
    radius: 0.55,
  },
  {
    id: 'gull',
    name: '黑尾海鸥',
    habitat: '汐见港 · 白鸥灯台',
    island: 'reef',
    note: '乘着海风滑翔的守塔常客，白昼追逐鱼群浪花，星夜则会收拢双翼在礁石与桩头安睡。',
    radius: 0.85,
  },
  {
    id: 'calico',
    name: '午睡三花猫',
    habitat: '青瓦邮便舍 · 石垣茶席',
    island: 'main',
    note: '最懂得在木廊与暖石上挑阴凉位置的岛猫，听见鱼篓轻响时耳朵会悄悄抖两下。',
    radius: 0.65,
  },
  {
    id: 'capybara',
    name: '汤烟水豚',
    habitat: '吉野千本樱洲 · 山樱露天汤',
    island: 'spring',
    note: '常年泡在桧木暖泉里的温顺邻居，头顶偶尔落着樱瓣，呼气时水面会浮起一串慢悠悠的小泡。',
    radius: 0.9,
  },
  {
    id: 'koi',
    name: '绯金锦鲤',
    habitat: '浅湾礁岸 · 溪潭清波',
    island: 'autumn',
    note: '成群游弋在清澈浅湾的游鱼，冒失跳水会惊散它们，轻浮水面时又会好奇地绕回来伴游。',
    radius: 0.75,
  },
  {
    id: 'butterfly',
    name: '山林凤蝶',
    habitat: '向日葵坡 · 紫阳花崖',
    island: 'main',
    note: '成双翩跹在盛夏花穗间的彩蝶，顺着山坡暖风起伏，最爱在晴昼与朝雾的花瓣上停驻。',
    radius: 0.5,
  },
  {
    id: 'crab',
    name: '潮间寄居蟹',
    habitat: '湿沙浅滩 · 鸣砂湾',
    island: 'east',
    note: '背着螺旋小贝壳在退潮湿沙上横行的害羞居民，脚步太急便缩进沙窝，安静等一会儿又会探出眼睛。',
    radius: 0.5,
  },
  {
    id: 'firefly',
    name: '星宵流萤',
    habitat: '海蚀拱门 · 竹溪夜岸',
    island: 'main',
    note: '暮色与星夜苏醒的微光生灵，听见呼风哨与青芦苇笛时会同步明灭，连成引向秘处的星河。',
    radius: 1.8,
  },
  { id: 'monkey', name: '温泉雪猴', habitat: '地狱谷 · 雪岩秘汤', island: 'winter', note: '雪花落在红脸颊上，很快化成水珠。', radius: .8 },
  { id: 'sky_koi', name: '巡天云鲤', habitat: '银山上空 · 双鲤浮庭', island: 'winter', note: '鱼尾扫过云层，山坡上便游过一片影子。', radius: 10 },
  { id: 'origami', name: '折纸引路风雀', habitat: '樱渠断桥 · 四时秘龛', island: 'spring', note: '纸翼顺风展开，偶尔停在苔石堆上回头等人。', radius: .48 },
] as const

export type PhotoCommissionId =
  | 'comm-harbor-post'
  | 'comm-cloud-sea'
  | 'comm-fish-school'
  | 'comm-morning-tea'
  | 'comm-night-arch'
  | 'comm-lit-beacon'

export type MoodTag = 'day' | 'sunset' | 'night' | 'dawn'

export interface PhotoCommissionSpec {
  readonly id: PhotoCommissionId
  readonly title: string
  readonly client: string
  readonly request: string
  readonly target: { readonly x: number; readonly y: number; readonly z: number }
  readonly minDistance: number
  readonly maxDistance: number
  /** Radius around `target` belonging to the subject itself (exempt from self-occlusion). */
  readonly selfRadius?: number
  /** Require camera `z` or `y` condition for faithful composition (e.g. seaward view of post house). */
  readonly minCameraZ?: number
  readonly minCameraY?: number
  readonly allowedMoods?: readonly MoodTag[]
  readonly requireGlow?: 'lighthouse' | 'firefly'
  readonly requiredWildlife?: WildlifeId
}

/**
 * 6 Neighbor Scenic Photography Commissions (Eastshade tribute).
 */
export const PHOTO_COMMISSIONS: readonly PhotoCommissionSpec[] = [
  {
    id: 'comm-harbor-post',
    title: '海上望归檐',
    client: '松伯',
    request: '从栈桥远端或海面上回望青瓦邮便舍，替老邮差留一张归港第一眼看见的屋檐。',
    target: { x: -26, y: 4.6, z: 540 },
    minDistance: 14,
    maxDistance: 82,
    selfRadius: 6.2,
    minCameraZ: 554,
  },
  {
    id: 'comm-cloud-sea',
    title: '云海见晴图',
    client: '墨墨',
    request: '登上高处雾林或云台（海拔 175m 以上），拍下翻涌云带与远方海岛同框的辽阔景致。',
    target: { x: -60, y: 66, z: 1360 },
    minDistance: 140,
    maxDistance: 3800,
    selfRadius: 18,
    minCameraY: 175,
  },
  {
    id: 'comm-fish-school',
    title: '浅湾聚鱼影',
    client: '波波',
    request: '在清澈浅滩把自然游弋的鱼影收入取景框，帮波波记下今天鱼群聚拢的水湾。',
    target: { x: -13, y: -0.25, z: 569 },
    minDistance: 2,
    maxDistance: 54,
    selfRadius: 4.5,
    requiredWildlife: 'koi',
  },
  {
    id: 'comm-morning-tea',
    title: '朝雾第一盏',
    client: '茶婶',
    request: '在朝雾清晓或盛夏晴昼，拍下石垣茶席与朱红野点伞迎着山风的茶烟。',
    target: { x: 173, y: 63, z: 358 },
    minDistance: 3.5,
    maxDistance: 38,
    selfRadius: 4.1,
    allowedMoods: ['dawn', 'day'],
  },
  {
    id: 'comm-night-arch',
    title: '星拱流萤夜',
    client: '璃音',
    request: '待到暮色入夜、夏祭星宵流萤亮起时，拍下海蚀拱门与夜海流萤相映的夜色。',
    target: { x: -240, y: 6.5, z: 711 },
    minDistance: 12,
    maxDistance: 58,
    selfRadius: 9.5,
    allowedMoods: ['sunset', 'night'],
    requireGlow: 'firefly',
    requiredWildlife: 'firefly',
  },
  {
    id: 'comm-lit-beacon',
    title: '暮海守灯人',
    client: '五郎',
    request: '在晚霞或星宵灯塔真正点亮之后，从外海或邻岸远眺白鸥灯台岛的守夜灯火。',
    target: { x: -60, y: 74, z: 1360 },
    minDistance: 22,
    maxDistance: 340,
    selfRadius: 7.5,
    allowedMoods: ['sunset', 'night'],
    requireGlow: 'lighthouse',
  },
] as const

export type PhotoAvatarPose = 'normal' | 'wave' | 'hidden'

export interface PhotoSnapRecord {
  readonly id: string
  readonly title: string
  readonly kind: 'wildlife' | 'commission' | 'vista'
  readonly mood: MoodTag
  readonly area: string
  readonly commissions?: readonly PhotoCommissionId[]
  readonly wildlife?: readonly WildlifeId[]
  readonly dataUrl?: string
}

/**
 * 4 Uncounted Back-Country Poetic Micro-Discoveries (Dimension 15 Anti-Checklist Wonders).
 * Placed in quiet back-slopes so curious explorers find intimate stories without map icons.
 */
export const BACKCOUNTRY_NOTES: readonly {
  readonly x: number
  readonly z: number
  readonly text: string
}[] = [
  { x: -152, z: -991, text: '【听风回音石】把耳朵贴在背风的苔石上，竟能听见云顶风铃在山腹里轻轻回响。' },
  { x: 1254, z: 362, text: '【枫岭旧竹帚】靠在石边的老竹帚柄上刻着一行小字：「扫完这一阵落叶，先等第五声铃落定再下山。」' },
  { x: 1320, z: -585, text: '【背风观鱼岩】潮水退到第三道礁痕时，飞鱼会顺着暖流在月光下连跃三次。' },
  { x: -1308, z: 485, text: '【后山落樱笺】不知是谁夹在树杈里的旧茶签：「山背面的风更慢些，适合把没写完的信留给明年春天。」' },
] as const

/**
 * Shared protected harbor homecoming corridor check so visual thermal plumes
 * and physical thermal lift ALWAYS tell the player the exact same truth (P0-07).
 */
export function inThermalExclusionLane(x: number, z: number): boolean {
  return Math.abs(x + 26) < 25 && z > 548 && z < 858
}

/**
 * Unified physical + visual cloud thermal sampler.
 * Ensures zero phantom visual particles inside protected lanes or below terrain/water.
 */
export function sampleCloudThermal(
  x: number,
  y: number,
  z: number,
  seconds: number,
  floorY = 0,
): { id: string; lift: number; radial: number; base: number; ceiling: number } | null {
  if (inThermalExclusionLane(x, z)) return null
  const base = Math.max(1.2, floorY + 0.45)
  if (y < base) return null
  for (const orbit of CLOUD_THERMAL_ORBITS) {
    if (y > orbit.ceiling + 10) continue
    const pos = cloudThermalPosition(orbit, seconds)
    if (inThermalExclusionLane(pos.x, pos.z) && Math.hypot(x - pos.x, z - pos.z) < orbit.radius) {
      // Orbit center drifted across central harbor lane; individual point check above already guards (x, z).
    }
    const d = Math.hypot(x - pos.x, z - pos.z)
    if (d >= orbit.radius) continue
    const radial = 1 - (d / orbit.radius) * (d / orbit.radius)
    const topFade = y > orbit.ceiling - 12 ? Math.max(0, Math.min(1, (orbit.ceiling + 10 - y) / 22)) : 1
    const lift = orbit.lift * (0.45 + 0.55 * radial) * topFade
    if (lift > 0.25) return { id: orbit.id, lift, radial, base, ceiling: orbit.ceiling }
  }
  return null
}

/**
 * Gentle maritime tailwind & surface current corridors between the six islands
 * (Europa / Abzû / Wind Waker sailing & Naiad floating feel).
 */
export interface SeaCurrentSample {
  readonly vx: number
  readonly vz: number
  readonly label: string
}

const SEA_LANES = [
  { label: '樱见暖潮带', ax: -35, az: 894, bx: -628, bz: 556, halfWidth: 32, speed: 2.3 },
  { label: '红叶顺风水道', ax: 341, az: 823, bx: 771, bz: 918, halfWidth: 32, speed: 2.3 },
  { label: '鸣砂信风带', ax: 600, az: -96, bx: 1096, bz: -351, halfWidth: 34, speed: 2.5 },
  { label: '银山融雪潮', ax: 104, az: -296, bx: 430, bz: -132, halfWidth: 30, speed: 2.1 },
  { label: '白鸥归航潮', ax: -120, az: 1160, bx: -132, bz: 880, halfWidth: 28, speed: 2.1 },
] as const

export function sampleSeaCurrent(x: number, z: number): SeaCurrentSample | null {
  for (const lane of SEA_LANES) {
    const dx = lane.bx - lane.ax, dz = lane.bz - lane.az
    const len2 = dx * dx + dz * dz
    const t = Math.max(0, Math.min(1, ((x - lane.ax) * dx + (z - lane.az) * dz) / len2))
    const px = lane.ax + dx * t, pz = lane.az + dz * t
    const dist = Math.hypot(x - px, z - pz)
    if (dist >= lane.halfWidth) continue
    const len = Math.sqrt(len2)
    const falloff = 1 - (dist / lane.halfWidth) * (dist / lane.halfWidth)
    const edgeFade = Math.min(1, Math.min(t, 1 - t) * 6 + 0.25)
    const s = lane.speed * falloff * edgeFade
    return { vx: (dx / len) * s, vz: (dz / len) * s, label: lane.label }
  }
  return null
}

/**
 * 4-Phase Summit Symphony Categorization for the 14 Seasonal Recordings (P0-10).
 * Maps recorded voice IDs into 4 poetic phases across the 13.5s summit ensemble climax!
 */
export const SUMMIT_VOICE_PHASES: readonly {
  readonly startSec: number
  readonly label: string
  readonly voiceIds: readonly string[]
}[] = [
  {
    startSec: 1.1,
    label: '海港潮音',
    voiceIds: ['voice-harbor-bell', 'voice-spring-footbath', 'voice-winter-ginzan', 'voice-reef-lighthouse'],
  },
  {
    startSec: 4.0,
    label: '山坡夏蝉与竹笕',
    voiceIds: ['voice-meadow-cicada', 'voice-tea-shishi', 'voice-east-sand'],
  },
  {
    startSec: 7.2,
    label: '幽谷溪轮与暖泉',
    voiceIds: ['voice-mill-wheel', 'voice-waterfall-veil', 'voice-spring-onsen', 'voice-winter-monkey'],
  },
  {
    startSec: 10.1,
    label: '星林蛙鸣与晚钟琉璃',
    voiceIds: ['voice-mist-frogs', 'voice-autumn-chimes', 'voice-autumn-bell'],
  },
] as const
