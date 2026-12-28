import type { Expedition } from '../game/expedition'
import { neighborWish, neighborsBook, replies } from '../game/dialogue'
import type { Minigame } from '../game/activities'
import { renderGyotakuGalleryHTML, type AnglingPhase } from '../game/anglingAndGyotaku'
import { easels, flowers, islandIds, islands, region, roads, shore, summits, winds,
  type Island, type Point } from '../world/archipelagoV2'
import { postcard } from './postcards'
import { staminaCount } from './staminaWheel'

const titles = { map: '群岛旅图', letters: '邻里书信', gyotaku: '和纸鱼拓' }
type Page = keyof typeof titles
export function journalPages(journey: Expedition): Page[] {
  return journey.tools.fishingRod ? ['map', 'letters', 'gyotaku'] : ['map', 'letters']
}
export const paperPoint = (p: Point) => [380 + .34 * p.x, 210 + .34 * p.z]
const xy = (p: Point) => paperPoint(p).map(n => n.toFixed(1)).join(' ')
const colours = { main: '#79ab83', spring: '#dc879b', autumn: '#d37445', reef: '#73a49e' }
// Fit an ink contour to the actual coastline. Cache only geography, never progress.
function coastline(id: Island) {
  const center = islands[id]
  const edge = Array.from({ length: 96 }, (_, i) => {
    const a = i * Math.PI / 48
    const point = (r: number) => ({ x: center.x + r * Math.sin(a), z: center.z - r * Math.cos(a) })
    let r: number = center.radius
    for (let pass = 0; pass < 3; pass++) {
      const p = point(r)
      r += shore(id, p.x, p.z)
    }
    return xy(point(r))
  })
  return 'M' + edge.join('L') + 'Z'
}
const edges = islandIds.map(coastline)
const landmarks = {
  main: '<path d="M-30 7l15-18 6 6 8-12 19 24M-14-4l4 4 6-4"/><path d="M-6 5V-9H6V5M-12-9L0-16 12-9Z" fill="#b6623d"/>',
  spring: '<path d="M-10 6v-22m-14 7q12-14 28 0z" fill="#cd615a"/><ellipse rx="20" ry="5" cy="6" fill="#9fc8c4"/><path d="M4 0q-5-5 0-10t0-8M10 0q-4-4 0-9"/>',
  autumn: '<path d="M-10 7v-19h20V7M-15-8h30M-18-13q18 4 36 0" stroke="#934632" stroke-width="3"/><path d="M-5 1q5-16 10 0Z" fill="#d8a535"/>',
  reef: '<path d="M-6 6l2-18h8L6 6Z" fill="ivory"/><path d="M-5-4H5M-7-12H7L0-18Z" fill="#cf5944" stroke="#b74c3a"/>',
}
function drawIsland(journey: Expedition, id: Island, index: number) {
  const at = islands[id], [x, y] = paperPoint(at)
  const outline = edges[index]
  if (!journey.visited.has(id)) return `<g opacity=".65">
    <path d="${outline}" stroke="#688784" stroke-dasharray="4 5" fill="#b7c8bc"/>
    <g transform="translate(${x} ${y})" opacity=".52" fill="#fdf9e9" filter="url(#mist)">
      <ellipse rx="${at.radius * .31}" ry="${at.radius * .17}"/><ellipse cx="-6" cy="-6" rx="${at.radius * .19}" ry="${at.radius * .11}"/>
    </g></g>`
  let penDown = false, path = ''
  if (id !== 'reef') for (const p of roads[id]) {
    if (!journey.charted(p)) { penDown = false; continue }
    path += (penDown ? 'L' : 'M') + xy(p)
    penDown = true
  }
  const trail = path ? `<path d="${path}" stroke="#fef1bb" stroke-width="2.2" fill="none" stroke-dasharray="3 2"/>` : ''
  return `<g class="charted">
    <path d="${outline}" stroke="#81b4aa" stroke-width="8" stroke-opacity=".3" fill="#efdea6"/>
    <path d="${outline}" fill="${colours[id]}" opacity=".86" filter="url(#pigment)"/>
    <path d="${outline}" fill="none" stroke="#416258" stroke-width="1.5" stroke-dasharray="54 3 11 2"/>
    ${trail}<g transform="translate(${xy(summits[id])})" stroke="#454e43" stroke-width="1.6" stroke-linejoin="round" fill="none">${landmarks[id]}</g>
  </g>`
}
function islandLabel(id: Island, player: Point) {
  const island = islands[id], [x, y] = paperPoint(island), [px, py] = paperPoint(player)
  const baseline = y + .34 * island.radius + (id === 'reef' ? 38 : 29)
  const overlap = Math.abs(px - x) < 80 && py > baseline - 37 && py < baseline + 20
  // Keep the player and the text on separate lines even out at sea.
  const dx = !overlap ? 0 : id === 'spring' ? -130 : id === 'autumn' ? 130 : 0
  const dy = !overlap || dx ? 0 : id === 'reef' ? (py < 362 ? 33 : -65) : 54
  return `<text class="island-name" x="${x + dx}" y="${baseline + dy}" paint-order="stroke">${island.name}</text>`
}
export function travelMap(journey: Expedition) {
  const p = journey.player, awake = p.awake
  const lanes = winds.filter(w => awake.has(w.id)).map(w =>
    `<path d="M${xy(w)} Q${paperPoint(w.to)[0]} ${paperPoint(w)[1]} ${xy(w.to)}" fill="none" stroke="#247d89" stroke-dasharray="6 4" stroke-width="2.5" marker-end="url(#arrow)"/>`).join('')
  const gusts = flowers.filter(f => awake.has(f.id)).map(f =>
    `<path transform="translate(${xy(f)})" d="M-5 2q1-10 8-6t-3 6q-4-2 0-3M-5 6h9" fill="none" stroke="#176b7e" stroke-width="2"/>`).join('')
  return `<svg class="atlas" viewBox="0 0 760 420" role="img" aria-label="群岛旅图，朱红箭头是禾风">
    <defs>
      <filter id="pigment" x="-18%" width="136%" y="-18%" height="136%">
        <feTurbulence baseFrequency=".05 .07" type="fractalNoise" numOctaves="3" seed="11" result="grain"/>
        <feDisplacementMap in="SourceGraphic" in2="grain" scale="12" xChannelSelector="R" yChannelSelector="G"/>
        <feGaussianBlur stdDeviation="1.7"/>
      </filter>
      <filter id="mist"><feGaussianBlur stdDeviation="6"/></filter>
      <marker id="arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L8 4 0 8 2 4Z" fill="#247d89"/></marker>
      <pattern id="waves" width="78" height="56" patternUnits="userSpaceOnUse">
        <path d="M10 12q9 6 18 0t19 0M17 17q6 4 11 0M47 43q6 4 12 0t12 0" stroke="#528e91" stroke-width="1.2" fill="none" opacity=".32"/>
      </pattern>
    </defs>
    <path d="M12 8Q380 16 748 7L752 410Q380 404 7 412Z" fill="#abdbd8" fill-opacity=".49" filter="url(#pigment)"/>
    <path d="M10 10H750V410H10Z" fill="url(#waves)"/>
    <g transform="translate(70 70)" fill="none" stroke="#456660"><circle r="25" stroke-dasharray="1 4"/><path d="M-35 0h70M0 33v-66M-6 8L0-26 6 8 0 3Z" fill="#bb583d"/><text y="-38">北</text></g>
    <g fill="none" stroke="#517471" stroke-width="2"><path d="M602 81q13-5 20 6q4-12 18-13M632 106q9-8 18 0q3-10 15-13M592 96q6-4 11 0l8-6"/></g>
    ${islandIds.map((id, i) => drawIsland(journey, id, i)).join('')}${lanes}${gusts}
    ${islandIds.filter(id => journey.visited.has(id)).map(id => islandLabel(id, p)).join('')}
    <g transform="translate(${xy(p)}) rotate(${p.yaw * 180 / Math.PI})"><circle r="10" fill="#fff7d9" stroke="#b03a2d"/>
      <path d="M0-13L7 6 0 3 -7 6Z" fill="#bc3828" stroke="#fff4d4" stroke-width="1.3"/></g>
  </svg>`
}

const drawings = {
  主风铃: 'M18 1v7M7 24Q8 3 18 7Q29 5 30 24ZM18 24v7l-5 9 6 2 3-11',
  船铃匙: 'M16 18L6 37l6 3 3-5-3-2 7-13M16 18a9 9 0 1 1 4 2M22 8a3 3 0 1 0 .1 0',
  竹钓竿: 'M4 41Q10 16 24 4L27 5Q14 21 8 42ZM26 5Q33 10 31 27M31 27q-5 9 0 9t0-9',
  羽子板: 'M4 5L23 2 26 23 21 26 24 40 18 41 15 27 9 25ZM13 15l3-5 5 5-4 5Z',
  青芦苇笛: 'M5 37L25 3 31 6 11 41ZM18 20l4 2m-7 3 4 2m-7 3 4 2M25 11q12 7 5 22',
  麦秆草帽: 'M2 26Q16 17 34 26Q20 41 2 26ZM8 24Q10 3 18 7Q27 4 29 24Q18 28 8 24ZM9 20q10 3 19-1',
}
function kit(j: Expedition) {
  const item = (name: keyof typeof drawings, held: boolean) => held ?
    `<span><svg viewBox="0 0 36 44" aria-hidden="true"><path d="${drawings[name]}" stroke="#65523e" stroke-width="1.5" fill="${name === '主风铃' ? '#91c7be' : '#efc37d'}" stroke-linejoin="round"/></svg>${name}</span>` : ''
  const t = j.tools
  return `<div class="satchel">${item('主风铃', j.hasMainChime && !j.summitChimeHung)}${item('船铃匙', t.sailboat)}
    ${item('竹钓竿', t.fishingRod)}${item('羽子板', t.hagoita)}${item('青芦苇笛', t.reedFlute)}
    ${j.rewards.has('hat') ? `<button data-outfit="hat" aria-pressed="${j.wearingHat}">${item('麦秆草帽', true)}${j.wearingHat ? '摘下' : '戴上'}</button>` : ''}
    <em>风绒灯果　${j.player.capacity - 1} / 8</em></div>`
}

const sketch = `<svg width="126" height="47" viewBox="0 0 126 47" fill="none" stroke="#596761" stroke-width="1.4" aria-hidden="true">
  <path d="M4 12Q23 7 33 21Q42 6 58 8M32 24L36 20M6 35Q35 30 83 32L106 28 123 33M8 40L88 37M70 29L92 10 111 30M85 31l9-12 7 12"/>
  <circle cx="62" cy="18" r="9" stroke="#b85538"/></svg>`

export function pageContent(page: Page, j: Expedition) {
  if (page === 'gyotaku') return j.tools.fishingRod ? renderGyotakuGalleryHTML(j.gyotaku) : ''
  if (page === 'map') return `${travelMap(j)}${kit(j)}
    <h3>随身写生夹<small>最远连续滑翔　${Math.floor(j.longestGlide)} m</small></h3><div class="album">${easels.map((e, i) => postcard(i, j.postcards.has(e.name))).join('')}</div>`
  const notes = [...j.met].map(name => `<section><h3>${name}</h3><small>${neighborsBook[name].role}</small>
    <p>${neighborsBook[name].note}</p><em>${neighborWish(j, name)}</em></section>`).join('')
  const mail = replies(j).map(note => `<section><small>${note.paper}</small>
    <p>${note.text}</p>${note.name === '墨墨' ? sketch : ''}<b>—— ${note.name}</b></section>`).join('')
  return `<div class="notes">${notes || '<p>青瓦屋檐下，有人在向我招手。</p>'}</div>
    ${mail ? '<h3>寄到港口的信</h3><div class="letters">' + mail + '</div>' : ''}`
}
export function journal(book: HTMLDialogElement, journey: Expedition, showLetters = false) {
  const pages = journalPages(journey)
  book.innerHTML = `<div class="book-top"><div class="seal">汐</div><h2>禾风的夏日手账</h2><button class="close" aria-label="合上手账">×</button></div>
    <nav aria-label="手账目录">${pages.map(key => `<button data-page="${key}">${titles[key]}</button>`).join('')}</nav>
    <article tabindex="0"></article><div class="book-hints"></div>`
  const article = book.querySelector('article')!
  const buttons = book.querySelectorAll<HTMLButtonElement>('nav button')
  const hints = book.querySelector<HTMLElement>('.book-hints')!
  function flip(page: Page) {
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(page === pages[index])))
    buttons[pages.indexOf(page)].focus()
    article.dataset.page = page
    article.setAttribute('aria-label', titles[page])
    const welcome = showLetters && page === 'letters' && journey.quests.homecoming
    article.innerHTML = (welcome ? '<h3>欢迎回到汐见港，禾风！</h3>' : '') + pageContent(page, journey)
    article.scrollTop = 0
    const hat = article.querySelector<HTMLButtonElement>('[data-outfit="hat"]')
    if (hat) hat.onclick = () => {
      journey.wearingHat = !journey.wearingHat
      hat.setAttribute('aria-pressed', String(journey.wearingHat))
      hat.lastChild!.textContent = journey.wearingHat ? '摘下' : '戴上'
      journey.save()
      if (!journey.saved) hints.textContent = journey.saveWarning
    }
    hints.textContent = journey.saveWarning || '← → 翻页　' + (hat ? 'E 穿脱草帽　' : '') + 'Tab / Esc 合上'
    book.onkeydown = event => {
      const code = event.code
      const direction = ['ArrowRight', 'KeyD'].includes(code) ? 1 : ['ArrowLeft', 'KeyA'].includes(code) ? -1 : 0
      if (direction) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) flip(pages[(pages.indexOf(page) + direction + pages.length) % pages.length])
      } else if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(code)) {
        event.preventDefault()
        article.scrollTop += (code.startsWith('Page') ? article.clientHeight * .85 : 60) * (code.endsWith('Down') ? 1 : -1)
      } else if (code === 'KeyE' && !event.repeat && hat) {
        event.preventDefault()
        hat.click()
      }
    }
  }
  buttons.forEach((button, index) => button.onclick = () => flip(pages[index]))
  book.querySelector<HTMLButtonElement>('.close')!.onclick = () => book.close()
  book.showModal()
  flip(showLetters ? 'letters' : 'map')
}

// Keep the legacy hideMeter signal for quiet travel. The readout remains visible.
export class TravelHud {
  private area = ''
  private wish = ''
  private locationUntil = 0
  private meterUntil = 0
  private capacity = 0
  private run = ''
  update(j: Expedition, seconds: number) {
    const p = j.player, place = region(p)
    const changed = this.area !== place.area || this.run !== j.runId
    if (changed || this.wish !== j.wish) this.locationUntil = seconds + 4.5
    if (p.mode !== 'walk' || p.dew > 0 || p.fluff < p.capacity || p.capacity !== this.capacity || this.run !== j.runId)
      this.meterUntil = seconds + 3
    this.run = j.runId
    this.area = place.area
    this.wish = j.wish
    this.capacity = p.capacity
    return { ...place, wish: this.wish, compact: seconds >= this.locationUntil, hideMeter: seconds >= this.meterUntil }
  }
}
export function activityHint(j: Expedition, game?: Minigame, phase: AnglingPhase = 'idle') {
  if (game?.kind === 'battledore' && j.tools.hagoita)
    return game.canHit(j.player) ? '现在按空格挥拍！' : game.incoming ? '走到亮圈旁，等球落进手边' : '小浪接球中'
  if (game?.kind === 'flightTrial')
    return game.finished ? '六阵风都收到啦，按 E 继续旅行' : game.failed ? '按 R 再飞一趟，或按 E 离开' : '用 A、D 顺着风圈转向'
  if (!j.tools.fishingRod || phase === 'idle') return ''
  if (phase === 'biting') return '！　按 F 提竿'
  if (phase === 'lifting' || phase === 'catch' || phase === 'returning') return '把这道水光印在纸上……'
  return phase === 'casting' ? '浮漂飞出去啦' : '看着浮漂，等「！」出现'
}

const plume = 'M5 26Q1 8 25 3L24 11 19 15 23 14Q20 26 5 26Z'
function plumeSlot(i: number, gained: boolean) {
  return `<svg viewBox="0 0 30 31" class="plume${gained ? ' gained' : ''}">
    <defs>
      <clipPath id="plume${i}"><path d="${plume}"/></clipPath>
      <linearGradient id="fluff${i}" x1="0" y1="1" x2=".35" y2="0">
        <stop stop-color="#ed9029"/><stop offset=".55" stop-color="#ffca43"/><stop offset="1" stop-color="#fff296"/>
      </linearGradient>
    </defs>
    <path class="plume-track" d="${plume}"/>
    <g clip-path="url(#plume${i})"><g class="liquid">
      <rect x="3" y="3" width="24" height="23" fill="url(#fluff${i})"/>
      <path d="M3 3H26" stroke="white" stroke-width="2.4"/>
    </g></g>
    <path class="plume-shaft" d="M3 29L19 10M11 19l1-6M10 21l6-1" fill="none" stroke-linecap="round"/>
  </svg>`
}

function updateMeter(meter: HTMLElement, j: Expedition) {
  const { capacity, fluff, available, dew } = j.player
  const wet = dew > .02 ? Math.max(1, Math.round(dew / capacity * 100)) : 0
  const current = fluff > 0 && fluff < .1 ? '<0.1' : staminaCount(fluff, 10)
  const amount = staminaCount(fluff, 100)
  const key = `${capacity}/${amount}/${current}/${available}/${wet}`
  if (meter.dataset.level === key) return
  meter.dataset.level = key
  const strip = meter.querySelector<HTMLElement>('.plumes')!
  const previous = strip.childElementCount
  if (previous !== capacity) {
    strip.innerHTML = Array.from({ length: capacity }, (_, i) => plumeSlot(i, previous > 0 && i >= previous)).join('')
    meter.setAttribute('aria-valuemax', String(capacity))
  }
  const readout = meter.querySelector('b')!, label = `${current} / ${capacity}`
  if (readout.textContent !== label) readout.textContent = label
  const frost = meter.querySelector<HTMLElement>('.dew')!
  const detail = wet ? `凝露 ${wet}%` : ''
  if (frost.textContent !== detail) frost.textContent = detail
  frost.hidden = !wet
  meter.setAttribute('aria-valuenow', amount.toFixed(2))
  meter.setAttribute('aria-valuetext', `${label}${wet ? '，' + detail : ''}`)
  for (let i = 0; i < capacity; i++) {
    const slot = strip.children[i] as SVGSVGElement
    const fill = Math.max(0, Math.min(100, Math.round(amount * 100) - 100 * i))
    if (slot.dataset.fill === String(fill) && slot.classList.contains('frozen') === (i >= available)) continue
    slot.dataset.fill = String(fill)
    slot.classList.toggle('frozen', i >= available)
    slot.classList.toggle('empty', fill === 0)
    slot.classList.toggle('full', fill === 100)
    slot.classList.toggle('partial', fill > 0 && fill < 100)
    slot.querySelector('.liquid')!.setAttribute('transform', `translate(0 ${23 * (1 - fill / 100)})`)
  }
}
const displays = new WeakMap<HTMLElement, TravelHud>()
export function resetTravelHud() {
  displays.delete(document.getElementById('hud')!)
}
/** Draw once per frame. Pass the current activity/fishing instruction as hint. */
export function updateTravelHud(j: Expedition, seconds: number, hint = '', interaction = j.nearbyEvent()?.label ?? '') {
  const hud = document.getElementById('hud')!
  const display = displays.get(hud) ?? new TravelHud()
  displays.set(hud, display)
  const state = display.update(j, seconds)
  function label(id: string, value: string) {
    const element = document.getElementById(id)!
    if (element.textContent !== value) element.textContent = value
    return element
  }
  label('island', state.island)
  label('area', state.area)
  label('height', Math.round(j.player.y) + ' m')
  label('wish', state.wish)
  hud.classList.toggle('compact', state.compact)
  const meter = document.getElementById('meter')!
  updateMeter(meter, j)
  meter.classList.toggle('quiet', state.hideMeter)
  const locked = interaction.startsWith('先去青瓦')
  const message = hint || (locked ? interaction : j.tutorialHint)
  const action = message ? '' : interaction
  label('hint', message).hidden = !message
  label('action', action ? 'E　' + action : '').hidden = !action
}
