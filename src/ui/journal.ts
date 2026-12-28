import { finds, type Expedition } from '../game/expedition'
import { neighborWish, neighborsBook, replies, travelerNews } from '../game/dialogue'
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
const colours = { main: '#79ab83', spring: '#dc879b', autumn: '#d37445', reef: '#73a49e', east: '#dcb862' }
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
  east: '<g data-landmark="windmill"><path d="M-6 7L-4-9H4L6 7Z" fill="#fff4cf"/><path d="M-7-9L0-16L7-9Z" fill="#ce5341"/><path d="M-10-16L10 4M10-16L-10 4M-10-16l-2 3 8 5M10-16l-3-2-5 8M10 4l2-3-8-5M-10 4l3 2 5-8" fill="#ffecbc"/><circle cy="-6" r="1.8" fill="#925434"/></g>',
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
  // The northern pair have open sea above them. Leave a full line of
  // separation from the southern shores, even at the mobile font size.
  const north = id === 'main' || id === 'east'
  const labelX = x + (id === 'spring' ? -60 : id === 'autumn' ? 60 : id === 'east' ? 12 : 0)
  const baseline = north ? y - .34 * island.radius - 14 : y + .34 * island.radius + (id === 'reef' ? 27 : 32)
  const overlap = Math.abs(px - labelX) < (id === 'reef' ? 84 : 71) && py > baseline - 40 && py < baseline + 18
  const dx = overlap && north ? (id === 'east' ? 148 : -148) : 0
  const dy = overlap && !north ? 58 : 0
  return `<text class="island-name" x="${labelX + dx}" y="${baseline + dy}" paint-order="stroke">${island.name}</text>`
}
export function travelMap(journey: Expedition) {
  const p = journey.player, awake = p.awake
  const lanes = winds.filter(w => awake.has(w.id)).map(w =>
    `<path d="M${xy(w)} Q${paperPoint(w.to)[0]} ${paperPoint(w)[1]} ${xy(w.to)}" fill="none" stroke="#247d89" stroke-dasharray="6 4" stroke-width="2.5" marker-end="url(#arrow)"/>`).join('')
  const gusts = flowers.filter(f => awake.has(f.id)).map(f =>
    `<path transform="translate(${xy(f)})" d="M-5 2q1-10 8-6t-3 6q-4-2 0-3M-5 6h9" fill="none" stroke="#176b7e" stroke-width="2"/>`).join('')
  const clues = journey.quests.telescope ? [
    ...finds.filter(f => !journey.rewards.has(f.id)), ...flowers.filter(f => !awake.has(f.id)),
  ].map(f => `<g data-clue="${f.id}" transform="translate(${xy(f)})" stroke="#956622" stroke-width="1.1" stroke-linejoin="round">
    <path d="M-6-3Q-2-10 5-5Q10 1 4 6Q-4 10-7 3Q-9-4-2-7" fill="none" stroke="#ffe391" stroke-width="2"/>
    <path d="M0-5L1.4-1.5 5-1 2 1.2 3 4.5 0 2.5-3 4.5-2 1.2-5-1-1.4-1.5Z" fill="#ffe295"/></g>`).join('') : ''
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
    ${islandIds.map((id, i) => drawIsland(journey, id, i)).join('')}${lanes}${gusts}${clues}
    ${islandIds.filter(id => journey.visited.has(id)).map(id => islandLabel(id, p)).join('')}
    <g transform="translate(${xy(p)}) rotate(${p.yaw * 180 / Math.PI})"><circle r="10" fill="#fff7d9" stroke="#b03a2d"/>
      <path d="M0-13L7 6 0 3 -7 6Z" fill="#bc3828" stroke="#fff4d4" stroke-width="1.3"/></g>
  </svg>`
}

const drawings = {
  便携开罐器: 'M7 41L3 37 19 15Q14 3 30 4L26 11 32 15 26 22 22 20ZM9 32l9-12M18 9l4-3',
  朝露茶篓: 'M4 14Q18-8 32 14L28 38Q17 43 8 38ZM4 14Q18 19 32 14M6 24l24 1M8 33h20M11 17l3 22M24 17l-2 22',
  小铜铃: 'M18 9C9 8 9 0 18 6C27 0 27 8 18 9ZM5 29Q9 26 9 18Q18-2 27 18Q27 26 31 29ZM14 30q4 10 8 0M18 35v7',
  猫爪幸运贝: 'M16 40Q-2 25 3 15Q2 8 9 10Q12 3 18 7Q25 3 27 10Q34 8 33 17Q36 24 20 40ZM12 26Q18 15 24 26Q25 31 18 29Q10 31 12 26ZM8 18a2 3 0 1 0 4 0a2 3 0 1 0-4 0M16 15a2 3 0 1 0 4 0a2 3 0 1 0-4 0M24 18a2 3 0 1 0 4 0a2 3 0 1 0-4 0',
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
    ${item('便携开罐器', j.quests.canOpener)}${item('朝露茶篓', j.quests.teaBasket)}
    ${item('猫爪幸运贝', j.quests.luckyShell)}${item('小铜铃', j.quests.leafBoatFound && !j.quests.bellDelivered)}
    ${j.rewards.has('hat') ? `<button data-outfit="hat" aria-pressed="${j.wearingHat}">${item('麦秆草帽', true)}${j.wearingHat ? '摘下' : '戴上'}</button>` : ''}
    <em>风绒灯果　${j.player.capacity - 1} / 9</em></div>`
}

const sketch = `<svg width="126" height="47" viewBox="0 0 126 47" fill="none" stroke="#596761" stroke-width="1.4" aria-hidden="true">
  <path d="M4 12Q23 7 33 21Q42 6 58 8M32 24L36 20M6 35Q35 30 83 32L106 28 123 33M8 40L88 37M70 29L92 10 111 30M85 31l9-12 7 12"/>
  <circle cx="62" cy="18" r="9" stroke="#b85538"/></svg>`

const flowerCard = `<figure class="flower-card">
  <svg viewBox="0 0 326 110" role="img" aria-label="群岛四季压花笺，向日葵金瓣、落樱粉瓣、红枫叶与金色海麦穗" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 7Q87 3 320 6L322 102Q198 106 4 103Z" fill="#f8e9c4" stroke="#c6a472"/>
    <path d="M12 14L313 12L315 96H11Z" fill="#fff9e7" stroke="#b8a67e" stroke-dasharray="2 3"/>
    <g stroke="#a76b30" stroke-width=".85" transform="translate(46 78) rotate(-12)">
      ${[-32, 1, 33].map((angle, index) => `<g transform="rotate(${angle})"><path d="M0 0Q-23-24 2-55Q20-26 0 0Z" fill="${['#f7c23f','#ffdc60','#ed9b31'][index]}" fill-opacity=".87"/><path d="M0-3Q-5-24 1-44M0-6Q5-24 5-31" fill="none"/></g>`).join('')}
    </g>
    <g transform="translate(115 52) rotate(12)" stroke="#bd7977" stroke-width=".9">
      ${[0,72,144,216,288].map(angle => `<path transform="rotate(${angle})" d="M0 2Q-22-15-5-30L0-25L6-30Q21-14 0 2M0 0L1-19" fill="#f3a9b8" fill-opacity=".72"/>`).join('')}
      <circle r="5" fill="#ffc35a"/><path d="M24 28q-5-13 13-12l-2 4 4 1q-4 9-15 7" fill="#fac3c6"/>
    </g>
    <g transform="translate(194 66) rotate(-14)" stroke="#9e4935">
      <path d="M0 0L-25 3L-17-5L-36-22L-15-17L-23-39L-6-26L1-49L7-25L24-38L17-16L34-21L18-6L25 2Z" fill="#d9633f"/>
      <path d="M-6 21Q1 9 0-3L1-41M-29-18L0-3L29-17M-19-32L0-3L19-31" stroke="#ffd58d" fill="none" stroke-width="1.5"/>
    </g>
    <g transform="translate(257 86) rotate(27)" stroke="#997436" fill="#ebba53">
      <path d="M0 0V-67M0-10Q-21-24-20-40Q-6-32 0-10" fill="#9eaf69"/>
      ${[0,1,2,3,4].map(index => `<path transform="translate(0 ${-19-index*8})" d="M0 0Q-9-1-9-12Q0-9 0 0Q10-1 9-12Q1-9 0 0M-9-12L-12-20M9-12L12-20"/>`).join('')}
      <path d="M0-57Q-6-67 0-72Q6-65 0-57V-80"/>
    </g>
    <path d="M35 75l22-3m42 9 27 2m55-3 23 3m40-6 22 6" stroke="#c5b38a" stroke-width="8" opacity=".53"/>
  </svg><figcaption>群岛四季压花笺　·　花音与禾风</figcaption></figure>`

const pawPrint = `<svg width="82" height="38" viewBox="0 0 82 38" aria-hidden="true" fill="#b4553e" opacity=".82">
  ${[12,55].map((left, index) => `<g transform="translate(${left} ${index ? 21 : 26}) rotate(${index ? 18 : -24})"><path d="M-7 0Q0-14 8 0Q11 8 0 5Q-11 8-7 0"/><ellipse cx="-10" cy="-6" rx="2.6" ry="3.8"/><ellipse cx="-4" cy="-12" rx="3" ry="4"/><ellipse cx="4" cy="-12" rx="3" ry="4"/><ellipse cx="10" cy="-6" rx="2.6" ry="3.8"/></g>`).join('')}</svg>`
const cocoaToast = `<svg width="100" height="50" viewBox="0 0 100 50" fill="none" stroke="#784d37" stroke-width="1.6" aria-hidden="true">
  ${[-1,1].map(side => `<g transform="translate(${50 + side * 14} 26) rotate(${-side * 22})"><rect x="-10" y="-13" width="20" height="31" rx="4" fill="#ca744a"/><ellipse cy="-13" rx="10" ry="3" fill="#ffe8ac"/><circle cy="2" r="6" fill="#ffe8ac"/><path d="M-4 3Q0 0 4 1M-8 14H8"/></g>`).join('')}<path d="M50 9V2M45 10l-4-5M55 10l4-5"/></svg>`

export function pageContent(page: Page, j: Expedition, includeEncounters = false) {
  if (page === 'gyotaku') return j.tools.fishingRod ? renderGyotakuGalleryHTML(j.gyotaku) : ''
  if (page === 'map') return `${travelMap(j)}${kit(j)}
    <h3>随身写生夹<small>最远连续滑翔　${Math.floor(j.longestGlide)} m</small></h3><div class="album">${easels.map((e, i) => postcard(i, j.postcards.has(e.name))).join('')}</div>`
  const travelers = [...j.metTravelers].filter(name => includeEncounters || travelerNews(j, name))
  const notes = [...j.met, ...travelers].map(name => `<section><h3>${name}</h3><small>${neighborsBook[name].role}</small>
    <p>${neighborsBook[name].note}</p><em>${neighborWish(j, name)}</em></section>`).join('')
  const mail = replies(j).map(note => `<section><small>${note.paper}</small>
    <p>${note.text}</p>${note.name === '墨墨' ? sketch : note.name === '团子' ? pawPrint : note.name === '黑太' ? cocoaToast : ''}<b>—— ${note.name}</b></section>`).join('')
  const letters = mail ? '<h3>寄到港口的信</h3><div class="letters">' + mail + '</div>' : ''
  const wishes = `${j.quests.flowersPressed ? flowerCard : ''}<div class="notes">${notes || '<p>青瓦屋檐下，有人在向我招手。</p>'}</div>`
  return j.quests.homecoming ? letters + wishes : wishes + letters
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
    article.innerHTML = (welcome ? '<h3>欢迎回到汐见港，禾风！</h3>' : '') + pageContent(page, journey, true)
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
    if (p.mode !== 'walk' || p.warmShield > 0 || p.dew > 0 || p.fluff < p.capacity || p.capacity !== this.capacity || this.run !== j.runId)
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
  const warm = Math.ceil(j.player.warmShield)
  const key = `${capacity}/${amount}/${current}/${available}/${wet}/${warm}`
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
  const detail = warm ? `暖身 ${warm} 秒` : wet ? `凝露 ${wet}%` : ''
  if (frost.textContent !== detail) frost.textContent = detail
  frost.hidden = !detail
  meter.setAttribute('aria-valuenow', amount.toFixed(2))
  meter.setAttribute('aria-valuetext', `${label}${detail ? '，' + detail : ''}`)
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
