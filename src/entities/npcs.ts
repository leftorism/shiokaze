import * as THREE from 'three'
import { model, joint } from '../render/models'
import { isTraveler, neighbors, talkableNames, travelers, type Expedition, type TalkableResident } from '../game/expedition'
import { islandSessions, type Rally } from '../game/activities'
import type { PlayerPhysics } from '../player/playerPhysics'
import { buildings, clamp, distance, islandStops, obstructed, walkingSurface, originalEasel, railEasel, mix, smooth, waterwheel, type Point } from '../world/archipelagoV2'
import { daylight } from '../world/daylightMoods'
import { beam, group, pole } from '../world/model'

export type Resident = TalkableResident
export const residentNames = talkableNames
export const residentSites = { ...neighbors, ...travelers }
export const residentModels: Record<Resident, string> = {
  松伯: 'Songbo', 波波: 'Nami', 小浪: 'Xiaolang', 茶婶: 'Chashen', 阿澈: 'Ache', 墨墨: 'Momo', 云婆婆: 'Yun', 璃音: 'Liyin',
  花音: 'Hana', 栗婶: 'Kuri', 豆豆: 'Mame', 黑太: 'Kuro', 猿吉: 'Saru', 玄叔: 'Gen', 五郎: 'Goro', 团子: 'CalicoCat',
}

// A short movement with a soft approach, a hold and a slower release.
function gesture(time: number, period: number, start: number, length: number) {
  const t = (time % period - start) / length
  return smooth(0, .29, t) * (1 - smooth(.61, 1, t))
}

function calico(scene: THREE.Scene) {
  const root = model('wildlife', residentModels.团子, scene), tail = joint(root, 'CatTail')
  const height = new THREE.Box3().setFromObject(root).max.y
  // The face and coat are one mesh. Give this cat two local poses without
  // deforming the shared GLB or lifting the sleeping cat's paws off the rock.
  const coat = joint(root, 'CalicoCat_Pigment') as THREE.Mesh
  const geometry = coat.geometry.clone(), p = geometry.getAttribute('position')
  const breath = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3)
  const chin = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const face = (1 - smooth(-.07, .04, x)) * smooth(-.09, .05, z) * smooth(.035, .105, y)
    breath.setY(i, .009 * smooth(.04, .23, y) * (1 - .72 * face))
    chin.setXYZ(i, 0, face * (.016 + .17 * (z - .055)), -.17 * face * (y - .141))
  }
  geometry.morphTargetsRelative = true
  geometry.morphAttributes.position = [breath, chin]
  coat.geometry = geometry
  coat.updateMorphTargets()
  const poses = coat.morphTargetInfluences!
  return { root, height, animate(seconds: number, near: number) {
    const slow = seconds * 1.53, flick = Math.sin(seconds * 3.67 + .7 * Math.sin(slow))
    poses[0] = .5 + .5 * Math.sin(seconds * 2.23)
    poses[1] = near * (.9 + .1 * Math.sin(slow))
    tail.rotation.set(-.095 - .076 * Math.cos(slow) - .019 * flick,
      .29 * Math.sin(slow) + (.07 + .07 * near) * flick, .04 * Math.cos(slow + .6))
  } }
}

// The two tunic sleeves have slightly different resting lengths. Follow
// both palm centres as the tea is offered, keeping the liquid level.
function teaBowl(body: THREE.Object3D, left: THREE.Object3D, right: THREE.Object3D, name: '茶婶' | '云婆婆' | '栗婶' | '黑太') {
  const bowl = group(body), hand = new THREE.Vector3()
  const porcelain = { 茶婶: 0x548e7d, 云婆婆: 0x9ebcc5, 栗婶: 0xf4b556, 黑太: 0xe86843 }[name]
  const palm = name === '黑太' ? new THREE.Vector3(.048, -.454, .144) : name === '栗婶' ? new THREE.Vector3(.046, -.428, .226) : undefined
  bowl.name = name === '黑太' ? 'CocoaCup' : 'TeaCup'
  bowl.visible = !palm
  pole(bowl, porcelain, 0, 0, 0, .122, .158, 1.44, 20)
  pole(bowl, 0xffe3ad, 0, .079, 0, .178, .018, 1, 20)
  pole(bowl, name === '黑太' ? 0x85452b : 0x9dba58, 0, .089, 0, .153, .006, 1, 20)
  return (sharing: boolean) => {
    bowl.visible = !palm || sharing
    if (!bowl.visible) return
    if (palm) {
      bowl.position.copy(palm)
      hand.set(-palm.x, palm.y, palm.z)
    } else {
      bowl.position.set(.069, -.398, .257)
      hand.set(-.069, -.482, .257)
    }
    bowl.position.applyQuaternion(right.quaternion).add(right.position)
    hand.applyQuaternion(left.quaternion).add(left.position)
    bowl.position.lerp(hand, .5)
    bowl.position.z += palm ? .055 : .12
    bowl.quaternion.copy(body.quaternion).invert()
  }
}

function residentMesh(scene: THREE.Scene, name: Resident, journey?: Expedition) {
  if (name === '团子') return calico(scene)
  const id = residentModels[name]
  const root = model(isTraveler(name) || name === '波波' ? 'expansion' : 'neighbors', id, scene)
  const body = joint(root, id + 'Body'), head = joint(root, id + 'Head')
  const right = joint(root, id + 'ArmR'), left = joint(root, id + 'ArmL')
  const neck = head.position.clone(), offset = residentNames.indexOf(name) * .83
  const height = Math.max(neck.y + 1.07, new THREE.Box3().setFromObject(head).max.y + .2)
  const serve = name === '茶婶' || name === '云婆婆' || name === '栗婶' || name === '黑太'
    ? teaBowl(body, left, right, name) : undefined
  const bat = name === '小浪' ? model('props', 'HagoitaPaddle', right) : undefined
  bat?.position.set(.069, -.398, .257)
  if (name === '阿澈') {
    // The large belt mallet is baked into the coat. The small tuning hammer
    // pivots with the paw, clear of the leather tool roll behind the elbow.
    const tool = group(right, .069, -.398, .257)
    tool.rotation.x = 1.33
    beam(tool, 0xd6984f, [0, -.17, 0], [0, .34, 0], .031)
    beam(tool, 0x995226, [-.136, .28, 0], [.136, .28, 0], .077)
    for (const s of [-1, 1]) beam(tool, 0xf4bc62, [s * .103, .28, 0], [s * .124, .28, 0], .081)
  }
  const lantern = name === '松伯' ? group(left, -.069, -.482, .257) : undefined
  if (lantern) {
    lantern.name = 'NightPostLantern'
    const paper = new THREE.MeshBasicMaterial({ color: 0xffcc75 })
    pole(lantern, paper, 0, -.225, 0, .13, .25, 1.04, 12)
    for (const y of [-.09, -.36]) pole(lantern, 0x893f29, 0, y, 0, .143, .036, 1, 12)
    beam(lantern, 0xd49241, [0, 0, 0], [0, -.1, 0], .014)
    lantern.visible = false
  }
  let playing = 0, pause = 0
  const restHand = new THREE.Quaternion(), restAngle = new THREE.Euler()
  return { root, height, animate(seconds: number, near: number, turn: number, greeting: number, dt: number, swing?: number, attend = 0) {
    const t = seconds + offset, breath = Math.sin(2.32 * t + .21 * Math.sin(t)), sway = Math.sin(t * 1.37)
    const look = 1 - near * .74
    pause = THREE.MathUtils.damp(pause, smooth(.22, .57, attend), 10, dt)
    const mood = journey?.mood ?? daylight.mood
    const night = mood === 'night'
    let pitch = .015 * breath, roll = .012 * sway, twist = 0, step = 0
    let nod = -.022 * breath, glance = .078 * Math.sin(t * .91), tilt = .027 * Math.sin(t * 1.67)
    const sharing = !!journey && ((name === '栗婶' && journey.quests.firstBuds) || (name === '黑太' && journey.quests.cocoaShared))
    switch (sharing ? '捧杯' : name) {
      case '捧杯': {
        const sip = gesture(t, 5.8, 1.28, 2.6)
        const lift = (name === '黑太' ? .89 : .72) + .25 * sip + .02 * breath
        nod += .08 + .12 * sip
        tilt += .043 * sway
        left.position.z = right.position.z = .18
        right.rotation.set(-lift, -.57, 0, 'YXZ')
        left.rotation.set(-lift, .57, 0, 'YXZ')
        break
      }
      case '松伯': {
        const wave = greeting * (1 - near), hello = gesture(t, 3.8, .22, 1.19) * near
        const welcoming = night || !!journey?.summitChimeHung
        if (lantern) lantern.visible = welcoming
        pitch += .046 * hello
        nod += .165 * hello
        tilt += .049 * near
        right.rotation.set(-.18 - .08 * sway, -.14 * near, mix(.04 - .092 * hello, 2.24 + .34 * Math.sin(7.6 * t), wave), 'YXZ')
        left.rotation.set(-.09 + .09 * breath, .05 * sway, -.085 - .11 * wave)
        if (welcoming && lantern) {
          left.rotation.set(-1.07 + .043 * breath, .32, -.08)
          nod += .23 * (1 - near)
          glance -= .24 * (1 - near)
        }
        break
      }
      case '墨墨': {
        const study = gesture(t, 6.6, 3.95, 2.36), stroke = 1 - study
        pitch += .049 * stroke
        twist = -.047 * Math.sin(2.8 * t) * stroke
        nod += .08 * stroke - .17 * study
        glance += .33 * study
        tilt -= .19 * study
        right.rotation.set(-.12 - stroke * (.28 + .16 * Math.sin(4.3 * t)), -.14 + stroke * .18 * Math.sin(t * 2.15),
          -.08 + .115 * Math.cos(t * 4.3) * stroke, 'YXZ')
        left.rotation.set(-.16 - .17 * stroke, .08 * breath, -.13 + .05 * sway)
        break
      }
      case '阿澈': {
        const inspect = gesture(t, 5.6, 2.91, 2.5)
        const tap = (1 - inspect) * (.5 + .5 * Math.cos(t * 8.976)) ** 3
        pitch += .036 * tap
        nod += .135 + .052 * tap - .4 * inspect
        glance += .15 * inspect
        right.rotation.set(-.83 + .49 * tap + .58 * inspect, -.18 + .05 * sway, .055 + .08 * tap, 'YXZ')
        left.rotation.set(-.54 + .27 * inspect + .05 * breath, .32, -.11 + .05 * sway, 'YXZ')
        break
      }
      case '茶婶':
      case '云婆婆': {
        const tea = name === '茶婶'
        const offer = tea ? .38 * near + .42 * gesture(t, 4.3, 1.1, 2.3) : gesture(t, 7.2, 2.45, 3.6)
        const circle = tea ? .071 * Math.sin(3.3 * t) * (1 - pause) : .024 * sway
        if (tea && mood === 'dawn') nod += .118 * gesture(t, 6, 1, 3)
        const lift = .57 + offer * (tea ? .22 : .32) + .035 * breath
        pitch += tea ? .052 * offer : .023 * sway
        roll += tea ? .017 * sway : .042 * Math.sin(1.08 * t)
        nod += tea ? .12 - .11 * near : .105 * offer
        tilt += tea ? -.035 * sway : .083 * Math.cos(t * 1.08)
        right.rotation.set(-lift, -.62 + circle, -.12 - .025 * breath, 'YXZ')
        left.rotation.set(-lift - .087, .51 + circle, .11 + .025 * breath, 'YXZ')
        break
      }
      case '栗婶': {
        left.position.z = right.position.z = 0
        const wipe = gesture(t, 7.4, 4.48, 2.41), adjust = .5 + .5 * Math.sin(t * 2.73)
        pitch += .059 * (1 - wipe)
        twist = -.07 * adjust
        nod += .09 * adjust - .13 * wipe
        tilt -= .124 * wipe
        right.rotation.set(-.21 - .28 * adjust - 1.61 * wipe, -.1 * wipe, .12 + .12 * wipe * Math.sin(5 * t), 'YXZ')
        left.rotation.set(.24 + .43 * adjust, -.2, -.14 - .075 * breath)
        break
      }
      case '波波': {
        const reel = t * (night ? .86 : 2.9), draw = gesture(t, 5.8, 1.38, 2.7) * (night ? .19 : 1)
        if (night) { tilt += .14 * sway; nod -= .12 }
        roll += .046 * sway
        twist = .066 * Math.sin(reel * .5)
        nod += .125 * draw - .06 * sway
        glance += .245 * draw
        right.rotation.set(-.13 - .13 * draw + .053 * Math.cos(reel), .055 * sway, -.085 + .034 * breath)
        left.rotation.set(-.29 - draw * (.53 + .12 * Math.sin(reel)), .41 + draw * .32, .05 + .11 * Math.cos(reel), 'YXZ')
        break
      }
      case '五郎': {
        const gust = .5 + .5 * Math.sin(t * 1.46)
        pitch -= .039 * gust
        roll += .026 * sway
        nod -= .086 + .083 * gust
        glance += .33 * Math.sin(.73 * t)
        right.rotation.set(-.12 + .09 * breath, .045 * sway, .47 + .37 * gust)
        left.rotation.set(-.14 - .08 * breath, -.065 * sway, -.42 - .42 * gust)
        break
      }
      case '璃音': {
        const listen = gesture(t, 5.7, 1.28, 3.26)
        roll -= .033 * listen
        nod += .137 * listen
        tilt -= .24 * listen
        glance -= .18 * listen
        right.rotation.set(-.09 - .29 * listen, .08 * sway, .13 + .14 * listen + .044 * breath)
        left.rotation.set(-.12 - .07 * breath, .065 * listen, -.12 - .068 * sway)
        break
      }
      case '花音': {
        const note = gesture(t, 5.35, 2.38, 2.77), inspect = 1 - note
        pitch += .106 * inspect
        nod += .115 + .19 * inspect
        glance += .16 * Math.sin(t * 1.8) * inspect
        tilt += .134 * inspect
        right.rotation.set(-.04 - note * (.26 + .059 * Math.sin(10 * t)), -.13 * note, .065 * Math.cos(5 * t) * note, 'YXZ')
        left.rotation.set(-.05 * note, .047 * breath, -.035 * sway)
        break
      }
      case '豆豆': {
        const rock = Math.sin(t * 2.64), hug = .5 + .5 * Math.cos(t * 3.8)
        roll += .091 * rock
        step = .018 * hug
        nod += .097 * hug
        tilt += .091 * Math.sin(t * 2.64 - .72)
        right.rotation.set(-.068 * hug + .031 * rock, -.062 * hug, -.045 * hug)
        left.rotation.set(-.068 * hug - .031 * rock, .062 * hug, .045 * hug)
        break
      }
      case '黑太': {
        const summit = gesture(t, 7.3, 4.42, 2.57), warm = 1 - summit
        const blow = gesture(t, 7.3, 2.26, 1.98), rub = Math.sin(t * 13) * warm * (1 - blow)
        pitch += .05 * blow
        nod += .135 * warm + .073 * blow - .29 * summit
        glance += .18 * summit
        const lift = .27 + .84 * warm + .29 * blow
        left.position.z = right.position.z = .146 * warm
        right.rotation.set(-lift + .097 * rub, -.87 * warm, -.067 * warm + .023 * sway, 'YXZ')
        left.rotation.set(-lift - .097 * rub, .87 * warm, .067 * warm + .023 * sway, 'YXZ')
        break
      }
      case '猿吉': {
        const soak = .5 + .5 * Math.sin(t * 1.51)
        pitch -= .047 * soak
        roll += .03 * sway
        nod -= .085 + .11 * soak
        tilt += .147 * Math.sin(t * 1.51 - .65)
        right.rotation.set(-.076 * soak, .044 * sway, .053 + .164 * soak)
        left.rotation.set(-.088 * soak, -.042 * sway, -.056 - .152 * soak)
        break
      }
      case '小浪': {
        playing = THREE.MathUtils.damp(playing, swing === undefined ? 0 : 1, 9, dt)
        const stroke = 1 - clamp((swing ?? 0) / .32, 0, 1)
        const hit = smooth(0, .4, stroke) * (1 - smooth(.4, 1, stroke))
        const practice = gesture(t, 3.9, 1.6, 1.08) * (1 - playing)
        const drive = mix(.62 * practice, 1, hit), bounce = Math.max(0, Math.sin(6.3 * t))
        step = .059 * bounce ** 2 * (1 - .77 * playing) + .156 * hit
        pitch += .046 + .042 * drive
        twist = -.18 * drive
        nod -= .09 * drive + .037 * bounce
        right.rotation.set(-.58 - .67 * drive + .073 * breath, -.17 - .32 * drive, .12 + .13 * sway, 'YXZ')
        left.rotation.set(-.28 + .39 * drive - .096 * breath, .09, -.31 - .36 * drive)
        if (bat) bat.rotation.set(1.05 + 1.98 * drive, .096 * sway, -.18 + .1 * drive)
        break
      }
      case '玄叔': {
        const sweep = Math.sin(t * 1.86 + .21 * Math.sin(t * 1.86))
        pitch += .024
        twist = .137 * sweep
        nod += .126 + .05 * breath
        glance += .17 * sweep
        right.rotation.set(-.054 - .068 * Math.cos(t * 1.86), .086 * sweep, -.048 + .23 * sweep)
        left.rotation.set(-.23 - .103 * sway, .12, -.19 - .141 * sweep)
        break
      }
    }
    // Retract working tools before turning away from the easel or the bench.
    // The brush/hammer stay on the hand, and the cup is solved afterwards.
    if (pause > .001 && (name === '墨墨' || name === '阿澈' || name === '茶婶' || name === '豆豆')) {
      const cup = name === '茶婶', fold = name === '豆豆'
      const hold = cup ? .84 : fold ? .31 : .52
      const inward = cup ? .59 : fold ? .23 : .32
      right.quaternion.slerp(restHand.setFromEuler(restAngle.set(-hold + .025 * breath, -inward, cup ? -.12 : .035, 'YXZ')), pause)
      left.quaternion.slerp(restHand.setFromEuler(restAngle.set(-hold - (cup ? .087 : 0), inward, cup ? .11 : -.056, 'YXZ')), pause)
      twist *= 1 - pause
      pitch *= 1 - .65 * pause
      nod = mix(nod, .042 + .075 * gesture(t, 4, .2, 1.4), pause)
    }
    body.position.set(.012 * sway, step + .004 * (1 + breath), 0)
    body.rotation.set(pitch, twist, roll, 'YXZ')
    // Arms are children of Body. Head is its sibling, so carry the neck
    // socket through the same lean before adding gaze and delayed breathing.
    head.position.copy(neck).applyQuaternion(body.quaternion).add(body.position)
    head.position.y += .009 * Math.sin(t * 2.32 - .33)
    head.rotation.set(nod * (1 - .37 * near), turn + glance * look, tilt, 'YXZ')
    head.quaternion.premultiply(body.quaternion)
    if (lantern?.visible) {
      lantern.quaternion.copy(body.quaternion).multiply(left.quaternion).invert()
      lantern.rotateZ(.075 * sway)
    }
    serve?.(sharing)
  } }
}

export function residentMood(name: Resident, journey?: Expedition) {
  const story = journey?.quests
  const mood = journey?.mood ?? daylight.mood
  if (mood === 'night') {
    if (name === '松伯') return '守着夜航灯♪'
    if (name === '波波') return '听夜潮拍岸…'
    if (name === '五郎') return '望着灯下的帆…'
    if (name === '团子') return '蜷起尾巴打盹…'
  }
  if (mood === 'dawn' && name === '茶婶') return '候朝雾第一沸…'
  const needsOpener = journey?.metTravelers.has('黑太') && !story?.canOpener && !story?.cocoaShared
  switch (name) {
    case '松伯': return needsOpener ? '翻找工具盒' : story?.summitChimeHung ? '备好了回信♪' : '擦拭邮灯…'
    case '小浪': return story?.rallyBanner ? '守擂中♪' : '等个球友…'
    case '波波': return story?.catPromise ? '备好小鱼饵' : story?.fisheryCurtain ? '听风帘响♪' : '胡须动了…'
    case '墨墨': return story?.momoBrave ? '迎风写生♪' : '偷瞄崖边…'
    case '阿澈': return story?.leafBoatLaunched && !story.leafBoatFound ? '水里有红旗！' : needsOpener ? '摊开工具卷' : story?.acheVane ? '数风车转圈' : '给竹圈打结'
    case '茶婶': return story?.firstBuds ? '给老友添茶' : story?.teaBasket ? '等头道芽…' : '揉新茶…'
    case '云婆婆': return story?.yunParasol ? '红伞下等你' : '捞落樱…'
    case '璃音': return story?.liyinChimes ? '听海那头♪' : '等一声晚钟'
    case '黑太': return story?.cocoaShared ? '捧着热可可♪' : story?.canOpener ? '举起罐子！' : '盯着罐头叹气'
    case '栗婶': return story?.firstBuds ? '喝头道新茶♪' : story?.teaBasket ? '偷偷数石阶' : '扇风歇脚中…'
    case '团子': return story?.luckyShell ? '呼噜晒太阳♪' : journey && Object.keys(journey.gyotaku).length ? '嗅嗅鱼篓！' : '推推空鱼碟…'
    case '花音': return story?.flowersPressed ? '轻抚花笺♪' : '整理压花夹…'
    case '豆豆': return story?.bellDelivered ? '叮！咕嘟♪' : story?.leafBoatLaunched ? '等水车回音' : '折竹叶小船…'
    case '猿吉': return story?.summerEma ? '数晚饭碗筷' : story?.footbath ? '比比谁脚暖' : '顶毛巾看海'
    case '玄叔': return story?.galleryHeard ? '听第五声铃' : story?.sweetPotato ? '闻到蜜香了' : '拢一堆枫叶'
    case '五郎': return story?.captainStory ? '向海眨眼♪' : story?.bottleRead ? '认出旧绳结' : story?.keeperFocus ? '数风车叶片' : '擦亮镜片…'
  }
}

function workFacing(name: Resident, site: Point) {
  const target = name === '墨墨' ? (site === neighbors.墨墨 ? originalEasel : railEasel)
    : name === '栗婶' && site !== travelers.栗婶 ? neighbors.茶婶
    : name === '阿澈' ? waterwheel : name === '五郎' ? islandStops.scope
    : name === '黑太' ? buildings.tower : name === '小浪' ? buildings.court : undefined
  return target ? Math.atan2(target.x - site.x, target.z - site.z) : 0
}

function islander(scene: THREE.Scene, name: Resident, scenery: boolean, journey?: Expedition) {
  const { root, height, animate } = residentMesh(scene, name, journey)
  root.userData.noReflect = true
  const bubble = document.createElement('span')
  bubble.className = 'speech'
  Object.assign(bubble.style, {
    background: 'var(--fiber, none), #fff5dce8', borderRadius: '6px 11px 7px 10px',
    boxShadow: 'inset 3px 0 #b55138, 0 2px 5px #243d4426', fontFamily: 'var(--hand, serif)',
    fontWeight: '600', padding: '5px 11px 5px 13px',
  })
  bubble.hidden = true
  document.getElementById('bubbles')!.append(bubble)
  const projection = new THREE.Vector3(), eye = new THREE.Vector3(), sight = new THREE.Vector3()
  let near = 0, beckon = 0
  return (player: PlayerPhysics, seconds: number, dt: number, camera: THREE.Camera, focus: Point, greeting: boolean, rally?: Rally) => {
    const site = journey?.siteFor(name) ?? residentSites[name]
    const playing = name === '小浪' ? rally : undefined
    const point = playing?.dog ?? site
    const range = distance(player, point)
    root.visible = distance(focus, point) < 118
    bubble.hidden = true
    if (!root.visible) return
    const wave = Math.sin(seconds * 2.6 + site.x)
    root.position.copy(point)
    const visitor = Math.hypot(range, player.y - point.y)
    near = THREE.MathUtils.damp(near, 1 - smooth(3.1, 6.6, visitor), 7, dt)
    beckon = THREE.MathUtils.damp(beckon, greeting ? 1 : 1 - smooth(18, 24, visitor), 6, dt)
    const attend = playing ? 1 : 1 - smooth(5, name === '松伯' ? 23 : 10, visitor)
    const rest = workFacing(name, site) + .048 * wave
    const toward = Math.atan2(player.x - point.x, player.z - point.z) - rest
    const yaw = rest + attend * Math.atan2(Math.sin(toward), Math.cos(toward))
    const delta = yaw - root.rotation.y
    root.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-dt * 5))
    animate(seconds, near, Math.sin(delta) * .38, beckon, dt, playing?.dogSwing, attend)
    if (visitor >= 7.2 || rally) return
    projection.copy(root.position)
    projection.y += height + (name === '团子' ? .4 : 0) + wave * .08
    camera.getWorldPosition(eye)
    sight.copy(projection)
    projection.project(camera)
    if (Math.abs(projection.z) > 1 || Math.abs(projection.x) >= .78 || Math.abs(projection.y) >= .82) return
    // Test the line to the head, below the extra space reserved for paper.
    sight.y -= .24
    const samples = scenery ? 2 * Math.min(16, Math.max(1, Math.ceil(eye.distanceTo(sight) / 2))) : 0
    for (let i = 1; i < samples; i++) {
      const t = i / samples
      const x = mix(eye.x, sight.x, t), y = mix(eye.y, sight.y, t), z = mix(eye.z, sight.z, t)
      if (walkingSurface(x, z) > y || obstructed(x, y, z)) return
    }
    bubble.style.opacity = String(1 - smooth(3.5, 7.2, visitor))
    const text = journey ? `${name} · ${residentMood(name, journey)}` : name + '  ···'
    if (bubble.textContent !== text) bubble.textContent = text
    bubble.style.left = `clamp(5.5em, ${(projection.x + 1) * 50}%, 100% - 5.5em)`
    bubble.style.top = `${clamp((1 - projection.y) * 50, 6, 93)}%`
    return { visitor, bubble, x: projection.x, y: projection.y }
  }
}

export function islanders(scene: THREE.Scene, journey?: Expedition) {
  // A standalone character preview contains no island geometry.
  const scenery = !!journey || scene.children.length > 0
  // The photo controls also work while the simulation clock is frozen.
  // Explicit poses supplied by a view take precedence over the viewfinder.
  if (journey) islandSessions.set(scene, {
    journey,
    get photoPose() {
      const panel = document.querySelector?.('.photo-camera:not([hidden])')
      if (!panel) return undefined
      if (panel.querySelector('[data-photo="avatar"][aria-pressed="true"]')) return 'hidden'
      return panel.querySelector('[data-photo="pose"][aria-pressed="true"]') ? 'wave' : 'normal'
    },
  })
  const session = islandSessions.get(scene)
  const residents = residentNames.map(name => islander(scene, name, scenery, journey))
  let previous = 0
  return (player: PlayerPhysics, seconds: number, camera: THREE.Camera, focus: Point, greeting: boolean, rally?: Rally) => {
    camera.updateMatrixWorld()
    if (session) session.lens = camera.position
    const dt = Math.max(0, seconds - previous)
    const visible = []
    for (const update of residents) {
      const tag = update(player, seconds, dt, camera, focus, greeting, rally)
      if (tag) visible.push(tag)
    }
    visible.sort((a, b) => a.visitor - b.visitor)
    const closest = visible[0]
    if (closest) {
      closest.bubble.hidden = false
      const second = visible.find(tag => Math.abs(tag.x - closest.x) > .36 || Math.abs(tag.y - closest.y) > .15)
      if (second) second.bubble.hidden = false
    }
    previous = seconds
  }
}
