import { MEGA_BRIDGES, MIRROR_CAUSEWAY, SKY_ISLANDS_V3 } from '../game/v30Contracts'
import { postcardPhrase } from '../audio/ghibliComposer'
import { finds, postcardNames, type Expedition } from '../game/expedition'
import { neighborWish, neighborsBook, replies, travelerNews } from '../game/dialogue'
import { SKIM_TARGET_METERS, SKIM_TARGET_SECONDS, type Minigame } from '../game/activities'
import { renderGyotakuGalleryHTML, type AnglingPhase } from '../game/anglingAndGyotaku'
import { KEEPSAKE_OUTFITS, LOTUS_BOUNCE_SITES, NATURAL_LAWS, SOUND_POSTCARDS, type SoundPostcardSpec } from '../game/v25Contracts'
import { PHOTO_COMMISSIONS, WILDLIFE_SPECIES, type WildlifeId } from '../game/v26Contracts'
import { flowers, islandAt, islandIds, islands, region, roads, winds,
  type Island, type Point } from '../world/archipelagoV2'
import { postcard } from './postcards'
import { staminaCount } from './staminaWheel'

const titles = { map: '群岛旅图', letters: '邻里书信', gyotaku: '和纸鱼拓', voices: '四时寄声录' }
export type Page = keyof typeof titles
export function journalPages(_journey: Expedition): Page[] {
  return ['map', 'letters', 'gyotaku', 'voices']
}
// One scale for coastlines, soundings, trails and the traveller. At the far
// limits of the ocean the entire drawing zooms out, keeping true bearings.
const metresToInk = .098
export const paperPoint = (p: Point) => [380 + metresToInk * p.x, 210 + metresToInk * (p.z + 120)]
const xy = (p: Point) => paperPoint(p).join(' ')
const colours = { winter: '#94bdd0', main: '#7db596', spring: '#e49ca9', autumn: '#dc894f', reef: '#78b1a5', east: '#dfbd6a' }

// Individual pen outlines, in local units of 1/50 island radius. The inlets
// at the spring pier, summer post office and waterfall are left open to sea.
const shoreSketches: Record<Island, string> = {
  spring: 'M-49-3 Q-52-15-43-18L-40-27Q-30-23-34-36L-23-42L-20-36Q-13-32-12-46L2-49L9-45L17-46Q27-44 20-34Q24-28 34-36L40-30L38-24Q46-20 46-11L42-7L49-3L49 3Q34 2 34 9L37 16L43 14Q44 28 32 29L27 40Q18 40 11 46L3 42L-3 49L-15 45Q-11 35-21 34L-27 40L-37 34L-35 27Q-47 26-43 15L-49 13L-43 5Z',
  main: 'M-49 1L-45-10L-48-16Q-40-17-37-26L-30-24Q-21-30-29-36L-18-43L-13-40L-6-47L2-49L10-41Q13-47 26-40L31-31Q26-24 37-25L43-22L42-14L48-11L49 3L42 6Q37 16 46 18L36 30L29 28Q27 42 15 43L9 39L9 19Q3 10 0 23L-3 47L-13 46L-18 34L-23 32L-29 40L-39 31Q-36 23-44 19L-42 12L-48 10Z',
  autumn: 'M-49 5Q-46-3-49-11L-42-17Q-33-11-31-24L-38-29L-29-39L-22-37Q-19-48-8-44L-3-49L10-47L7-40Q14-31 21-45L32-39L32-30L41-27L43-19Q34-12 45-10L50 2L45 9L48 13L42 22L36 21Q25 26 33 34L27 40L19 37Q16 50 2 48L-7 42L-13 47L-20 40Q-14 32-23 30L-31 38L-39 32L-39 25Q-46 22-44 14L-38 10Z',
  winter: 'M-48-6L-43-16L-47-22L-35-28Q-39-36-29-38L-24-33L-16-45L-9-43L-3-49L8-46L12-38L20-45L26-40L24-29Q29-24 36-36L42-30L38-20L48-17L43-8L50-2L47 8Q33 6 32 12L45 18L40 26L30 22Q24 23 36 33L23 42L16 36L9 47L-3 50L-10 42L-19 45L-16 32Q-22 30-29 40L-36 34L-32 26Q-43 30-45 20L-39 15L-46 10L-42 5L-50 0Z',
  east: 'M-48-4Q-32-7-37-18L-41-25L-28-38L-16-33Q-12-31-8-47L8-45L16-36L30-38L27-31Q24-24 40-21L36-11L48-4L43 14Q22 12 36 28L20 39L9 32L-1 49L-16 45Q-10 28-22 35L-32 34L-41 20L-35 13L-47 11Z',
  reef: 'M-48 6L-39-22Q-16-18-18-31L-8-48L12-41L15-33L34-28L30-20L46-9Q26-3 44 12L34 32L16 29L1 45L-17 39Q1 16-22 15L-35 29L-46 19Z',
}
// Round each headland with a short brush turn. The hand-cut fjords retain
// their own quadratic curves instead of being averaged into the next cape.
function inkCoast(path: string) {
  const segments = path.match(/[MLQ][^MLQZ]+/g)!.map(segment => ({
    curve: segment[0] === 'Q',
    coords: segment.slice(1).match(/-?\d+/g)!.map(Number),
  }))
  const point = (i: number) => segments[(i + segments.length) % segments.length].coords.slice(-2)
  // Long headlands round off more slowly than short, rocky inlets.
  const blend = (a: number[], b: number[]) => {
    const weight = .25 + .13 * Math.sin(a[0] * .51 + b[1] * .73)
    return a.map((v, i) => (v + (b[i] - v) * weight).toFixed(2)).join(' ')
  }
  return segments.map(({ curve, coords }, i) => {
    const p = point(i), next = segments[(i + 1) % segments.length]
    if (curve) return 'Q' + coords.join(' ')
    const move = i ? 'L' : 'M'
    if (next.curve) return move + p.join(' ')
    return move + blend(p, point(i - 1)) + 'Q' + p.join(' ') + ' ' + blend(p, point(i + 1))
  }).join('') + 'Z'
}
const shores = Object.fromEntries(islandIds.map(id => [id, inkCoast(shoreSketches[id])]))
const sails = [0, 90, 180, 270].map(angle =>
  `<path transform="rotate(${angle})" d="M0 0L-3-11L1-14L2-5Z" fill="#fff5ce"/>`).join('')
const landmarks: Record<Island, string> = {
  spring: `<g data-landmark="sakura"><path d="M-28 15Q-18 9-10 13T25 12" stroke="#984e51"/>
    <path d="M-16 12Q-15-9-24-13M-16 5Q-11-8-4-11" stroke="#834e41" stroke-width="3"/>
    <path d="M-30-8Q-34-16-25-16Q-26-23-17-20Q-9-26-7-17Q2-18 0-10L-9-8L-13-10Q-18-4-26-9Z" fill="#fff0e4" stroke="#ac5b65"/>
    <path d="M-28-11q3 7 0 14M-23-10q4 6 1 10M-7-11q2 11-1 14M-3-10l1 7" stroke="#bb596d" stroke-dasharray="2 2" stroke-width="2"/>
    <path d="M4 13L7-8H18L22 13Z" fill="#fff0c3"/><path d="M3-7L12-17L21-7Z" fill="#bf4c40"/><path d="M10 13V6H15V13" fill="#885747"/>
    <g transform="translate(12 -6) rotate(26)">${sails}<circle r="2" fill="#bd5746"/></g></g>`,
  main: `<g data-landmark="post"><path d="M-26 8V-6H6V8Z" fill="#ffedb7"/>
    <path d="M-31-5L-21-15H1L12-5Z" fill="#3a7575"/><path d="M-26-9H5M-18-14L-23-6M-12-14L-14-6M-3-14L1-6" stroke="#d7e6ce" stroke-width=".9"/>
    <path d="M-21 8V0H-14V8M-9-1H-2V4H-9Z" fill="#9c6045"/>
    <path d="M-13-4V-20L-5-17L-13-15" fill="#c14f36"/>
    <path d="M-24 13Q-15 10-4 13T27 12M1 17H22" stroke="#2f817c"/>
    <path d="M10 12L11-8M22 12L21-8M5-9Q16-6 27-9M6-3H26" stroke="#b84b31" stroke-width="2.8"/><path d="M4-11Q16-8 28-11" stroke="#5a4741"/></g>`,
  autumn: `<g data-landmark="kiyomizu"><path d="M-31 15L-20-9L-8 15Z" fill="#fcdf9e"/><path d="M-34 14L-20-12L-6 14M-21 0H-18M-23 6H-16" stroke="#784838" stroke-width="3"/>
    <path d="M-5-1V17M4-1V14M13-1V17M22-1V13M-6 6H24M-5 2L4 13L13 2L22 12" stroke="#844d32" stroke-width="1.7"/>
    <path d="M-9 0H28M-8-4H27" stroke="#9a392a" stroke-width="2.5"/><path d="M-3-4V-14H21V-4Z" fill="#ffd796"/>
    <path d="M-9-13Q1-14 5-21H13Q20-14 29-13L25-10H-6Z" fill="#52645a"/><path d="M2-10V-4M8-10V-4M15-10V-4"/>
    <path d="M-26-13l-4-7 6 3 3-7 2 8 7-2-6 7Z" fill="#c54b29" stroke="#b3412a"/></g>`,
  winter: `<g data-landmark="ginzan" transform="translate(0 -16)"><path d="M-35 3L-14-26L-7-17L1-22L10-10L18-20L34 4Z" fill="#aec3d0"/>
    <path d="M-28-7L-14-26L-7-17L1-22L13-5L1-11L-4-7L-12-16L-19-8L-21-12Z" fill="#fffef6"/>
    <path d="M-19 19V-6H17V19Z" fill="#945540"/>
    ${[0, 1, 2].map(row => `<g transform="translate(0 ${row * 8})"><path d="M-24-5Q-8-8-3-12H3Q9-8 22-5L19-3H-21Z" fill="#fafbfb"/>
      <path d="M-15-1h4v4h-4zM-7-1h4v4h-4zM2-1h4v4H2zM10-1h4v4h-4z" fill="#ffdf86" stroke="#ffe5a1" stroke-width=".5"/></g>`).join('')}
    <path d="M-29 19Q-21 16-9 20T30 18" stroke="#f4feff" stroke-width="3"/><path d="M25 12q-6-6 0-10t0-10M30 8q-3-4 1-8" stroke="#f4feff"/></g>`,
  east: `<g data-landmark="windmill"><path d="M-19 10V1H-15V-6H-10V-1H-6V11Z" fill="#b49368"/>
    <path d="M-15 2V10M-10 0V10M-21 12H17"/><path d="M-2 10L2-7H9L14 10Z" fill="#fffce5"/><path d="M-2-6L6-14L13-6Z" fill="#c65437"/>
    <g transform="translate(6 -6) rotate(37)">${sails}<circle r="1.7" fill="#945239"/></g></g>`,
  reef: `<g data-landmark="lighthouse"><path d="M-10 7Q-4 3 9 7M-7 10H5" stroke="#357a77"/><path d="M-5 6L-3-9H3L5 6Z" fill="#fffdf1"/>
    <path d="M-4-1H4M-6-8H6" stroke="#c54d35" stroke-width="2"/><path d="M-3-9V-14H3V-9" fill="#ffe387"/><path d="M-5-14L0-18L5-14Z" fill="#b74933"/></g>`,
}
function drawIsland(journey: Expedition, id: Island) {
  const at = islands[id], known = journey.visited.has(id)
  const size = at.radius * metresToInk / 50, outline = shores[id]
  let penDown = false, path = ''
  if (known && id !== 'reef') for (const p of roads[id]) {
    if (!journey.charted(p)) { penDown = false; continue }
    path += (penDown ? 'L' : 'M') + xy(p)
    penDown = true
  }
  const trail = path ? `<path d="${path}" stroke="#fef1bb" stroke-width="2.2" fill="none" stroke-dasharray="3 2"/>` : ''
  const contours = [.82, .65, .49].map((k, i) => `<path transform="translate(${i * 1.7} ${-i * 2}) scale(${k})"
    d="${outline}" fill="none" stroke="#48594b" stroke-width="1.1" stroke-dasharray="17 2 28 3" opacity=".38"/>`).join('')
  return `<g data-continent="${id}" class="${known ? 'charted' : 'uncharted'}" opacity="${known ? 1 : .65}">
    <g transform="translate(${xy(at)}) scale(${size})" stroke-linejoin="round">
      <path d="${outline}" stroke="#6bb3af" stroke-width="9" stroke-opacity=".34" fill="#f5e5b9"/>
      <path d="${outline}" stroke="#fff8dc" stroke-width="4" stroke-opacity=".83" fill="${known ? colours[id] : '#bdcfc5'}"/>
      <path d="${outline}" fill="url(#islandWash)" filter="url(#pigment)"/>
      <path d="${outline}" fill="none" stroke="#416258" stroke-width="1.25" stroke-dasharray="${known ? '52 2 15 1' : '5 4'}" vector-effect="non-scaling-stroke"/>
      ${contours}
      <path d="M-27-17l8-8 4 4 6-9 6 7M-22-18l3-3 2 2M12 27l4-6 3 2 4-6 5 7" fill="none" stroke="#455c51" opacity=".45"/>
    </g>${trail}
    <g transform="translate(${xy(at)})" stroke="#504c3f" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round" fill="none" opacity="${known ? 1 : .48}">${known ? landmarks[id] : '<path d="M-15 3H7q7-2 3-7q-2-2-6-1q-3-9-10-3q-5-2-6 4H-17M-6 7H15" stroke="#fffdf6" stroke-width="3"/>'}</g>
  </g>`
}

// Short ink leaders start on the named coast. Keep the secondary position on
// the same side of that coast when the player sails underneath the caption.
const labelPositions: Record<Island, [number, number, number, number]> = {
  winter: [204, 96, 320, 95], east: [598, 155, 518, 155],
  spring: [151, 278, 226, 271], autumn: [611, 271, 534, 264],
  main: [288, 361, 350, 293], reef: [482, 370, 388, 357],
}
function islandLabel(id: Island, px: number, py: number, known: boolean) {
  const [x, y, ax, ay] = labelPositions[id]
  const ty = Math.abs(px - x) < 86 && Math.abs(py - y + 6) < 24 ? y - 43 : y
  const name = known ? islands[id].name : bearings[id]
  const end = x + Math.sign(ax - x) * (name.length * 8 + 5)
  return `<g data-label="${id}"><path d="M${ax} ${ay}L${end} ${ty - 6}" fill="none" stroke="#587575" stroke-width="1.1"/>
    <circle cx="${ax}" cy="${ay}" r="2.1" fill="#9c6535"/>
    <text class="island-name" x="${x}" y="${ty}" paint-order="stroke">${name}</text></g>`
}
const seaRoutes = MEGA_BRIDGES.map(b => `<g data-bridge="${b.id}"><title>${b.name}</title>
  <path d="M${xy(b.from)}L${xy(b.to)}" stroke="#924738" stroke-width="5"/>
  <path d="M${xy(b.from)}L${xy(b.to)}" stroke="#ffe1a2" stroke-width="2" stroke-dasharray="3 1"/></g>`).join('')
const causeway = MIRROR_CAUSEWAY
// Offsets in paper units, fanning out between the snow peaks and the post office.
const skyLabels = [[-68, -3], [51, -5], [-87, -10], [50, -8], [-66, -11], [-55, -2], [58, -14]]
function skyChart(journey: Expedition) {
  const charted = journey.visitedGardens.size > 0
  return `<g fill="none" stroke-linejoin="round" stroke-linecap="round">
    <path d="M${SKY_ISLANDS_V3.map(xy).join('L')}" stroke="#fff6d9" stroke-width="3" opacity=".75"/>
    <path d="M${SKY_ISLANDS_V3.map(xy).join('L')}" stroke="#bc9050" stroke-width="1.5" stroke-dasharray="2 4"/>
    ${SKY_ISLANDS_V3.map((s, i) => {
      const [dx, dy] = skyLabels[i], side = Math.sign(dx)
      const lit = journey.visitedGardens.has(s.id)
      return `<g ${charted ? 'data-sky' : 'data-sky-outline'}="${s.id}" data-visited="${lit}" transform="translate(${xy(s)})">
        <title>${s.name} · ${s.deckY} m · ${lit ? '已登庭' : '未登庭'}</title>
        <path d="M${side * 10} 0L${dx - side * 25} ${dy}" stroke="#876530" stroke-width="1.3"/>
        <text class="sky-height" x="${dx}" y="${dy + 5}">${s.deckY}m</text>
        <g stroke="${lit ? '#a66128' : '#466f70'}" stroke-width="1.35">
          <path d="M-10 4C-15 2-12-4-7-4C-5-10 4-10 6-4C13-6 15 4 9 5Q0 8-10 4Z"
            fill="${lit ? '#ffe4a2' : '#fff9e7'}" stroke-dasharray="${lit ? 'none' : '6 2'}"/>
          <path d="M-10 2H-4C3 2 2-5-2-4Q-5-3-3-1M0 4H7Q12 2 8 0H5"/>
        </g>
        ${lit ? '<path d="M5-10L7-6L11-5L7-4L5 0L4-4L0-5L4-6Z" fill="#b9572a" stroke="#fff7d4"/>' : ''}
      </g>`
    }).join('')}</g>`
}
export function travelMap(journey: Expedition) {
  const p = journey.player, awake = p.awake
  const [px, py] = paperPoint(p)
  const extent = Math.abs(p.z + 120)
  const zoom = extent <= 1480 ? 1 : (1480 + (extent - 1480) * .34) / extent
  const lanes = winds.filter(w => awake.has(w.id)).map(w => {
    // Both washes use the exact affine projection of the physics segment.
    const d = `M${xy(w)}L${xy(w.to)}`
    return `<g data-wind="${w.id}" fill="none" stroke-linecap="round">
      <path d="${d}" stroke="#60cfc5" stroke-width="6" opacity=".42"/>
      <path d="${d}" stroke="#166f78" stroke-dasharray="8 3 2 3" stroke-width="2" marker-end="url(#arrow)"/>
    </g>`
  }).join('')
  const gusts = flowers.filter(f => awake.has(f.id)).map(f =>
    `<path transform="translate(${xy(f)})" d="M-5 2q1-10 8-6t-3 6q-4-2 0-3M-5 6h9" fill="none" stroke="#176b7e" stroke-width="2"/>`).join('')
  const leaves = LOTUS_BOUNCE_SITES.filter(site => awake.has(site.id) && journey.visited.has(site.island)).map(site =>
    `<g data-lotus="${site.id}" transform="translate(${xy(site)})"><title>${site.label}</title>
      <path d="M-1 4Q-9 3-6-3Q-2-9 6-6Q8 3 1 4Z" fill="#127852" stroke="#fff8d0" stroke-width="1.3"/>
      <path d="M-3 6L3-3M0 1L-3-2" fill="none" stroke="#cced9d"/></g>`).join('')
  const residents = [...journey.met, ...journey.metTravelers].map(name => {
    const site = journey.siteFor(name), id = islandAt(site.x, site.z)
    if (!id || !journey.visited.has(id)) return ''
    return `<circle data-resident="${name}" cx="${paperPoint(site)[0]}" cy="${paperPoint(site)[1]}" r="3.6" fill="#8b4040" stroke="#fff2cb" stroke-width="1.6"><title>${name}</title></circle>`
  }).join('')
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
      <linearGradient id="islandWash" x2=".35" y2="1">
        <stop stop-color="#fff4c5" stop-opacity=".72"/><stop offset=".51" stop-color="#fff2bf" stop-opacity=".08"/>
        <stop offset="1" stop-color="#685e55" stop-opacity=".33"/>
      </linearGradient>
      <marker id="arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L8 4 0 8 2 4Z" fill="#247d89"/></marker>
      <pattern id="waves" width="78" height="56" patternUnits="userSpaceOnUse">
        <path d="M10 12q9 6 18 0t19 0M17 17q6 4 11 0M47 43q6 4 12 0t12 0" stroke="#528e91" stroke-width="1.2" fill="none" opacity=".32"/>
      </pattern>
    </defs>
    <path d="M12 8Q380 16 748 7L752 410Q380 404 7 412Z" fill="#abdbd8" fill-opacity=".49" filter="url(#pigment)"/>
    <path d="M10 10H750V410H10Z" fill="url(#waves)"/>
    <g transform="translate(70 70)" fill="none" stroke="#456660"><circle r="25" stroke-dasharray="1 4"/><path d="M-35 0h70M0 33v-66M-6 8L0-26 6 8 0 3Z" fill="#bb583d"/><text y="-38">北</text></g>
    <g fill="none" stroke="#517471" stroke-width="2"><path d="M602 81q13-5 20 6q4-12 18-13M632 106q9-8 18 0q3-10 15-13M592 96q6-4 11 0l8-6"/></g>
    <g transform="translate(380 210) scale(${zoom}) translate(-380 -210)">
    ${islandIds.map(id => drawIsland(journey, id)).join('')}${seaRoutes}
    <g data-causeway="mirror" stroke="#754735"><title>千寻镜海漫道 · 海中大鸟居</title>
      <path d="M${xy({x: causeway.x,z: causeway.zStart})}L${xy({x: causeway.x,z: causeway.zEnd})}" stroke="#fff1bd" stroke-width="4"/>
      <path transform="translate(${xy(causeway.torii)})" d="M-5 5V-4M5 5V-4M-8-5Q0-3 8-5M-7-1H7" stroke="#bc4a35" stroke-width="2" fill="none"/>
    </g>${lanes}${gusts}${leaves}${residents}${clues}${skyChart(journey)}
    ${islandIds.map(id => islandLabel(id, px, py, journey.visited.has(id))).join('')}
    <g transform="translate(${px} ${py}) rotate(${p.yaw * 180 / Math.PI})"><circle r="10" fill="#fff7d9" stroke="#b03a2d"/>
      <path d="M0-13L7 6 0 3 -7 6Z" fill="#bc3828" stroke="#fff4d4" stroke-width="1.3"/></g></g>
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
}
const bearings = { main: '镜海本洲', spring: '西方樱洲', autumn: '东方红叶', winter: '极北雪岳', reef: '正南岛影', east: '东北群礁' }
function windPins(j: Expedition) {
  const pin = (id: Island | 'summit' | 'harbor' | 'auto', label: string) =>
    `<button data-pin="${id}" data-guide="${id}" aria-pressed="${(j.guidingTargetId ?? 'auto') === id}">${label}</button>`
  return `<div class="wind-pins" role="group" aria-label="引路风目标"><strong>引路风目标 · F / R</strong>
    ${pin('auto', '自动')}${pin('summit', '云顶')}${pin('harbor', '归港')}${islandIds.map(id => pin(id, j.visited.has(id) ? islands[id].name : bearings[id])).join('')}</div>`
}
function kit(j: Expedition) {
  const item = (name: keyof typeof drawings, held: boolean) => held ?
    `<span><svg viewBox="0 0 36 44" aria-hidden="true"><path d="${drawings[name]}" stroke="#65523e" stroke-width="1.5" fill="${name === '主风铃' ? '#91c7be' : '#efc37d'}" stroke-linejoin="round"/></svg>${name}</span>` : ''
  const t = j.tools
  return `<div class="satchel">${item('主风铃', j.hasMainChime && !j.summitChimeHung)}${item('船铃匙', t.sailboat)}
    ${item('竹钓竿', t.fishingRod)}${item('羽子板', t.hagoita)}${item('青芦苇笛', t.reedFlute)}
    ${item('便携开罐器', j.quests.canOpener)}${item('朝露茶篓', j.quests.teaBasket)}
    ${item('猫爪幸运贝', j.quests.luckyShell)}${item('小铜铃', j.quests.leafBoatFound && !j.quests.bellDelivered)}
    ${j.quests.waterfallPostcardFound && !j.quests.waterfallPostcardDelivered ? '<span>油布旧明信片 · 寄给松伯</span>' : ''}
    <em>四时风绒露　${j.player.capacity - 1} / 30</em></div>
    <div class="keepsakes">${KEEPSAKE_OUTFITS.filter(o => j.rewards.has(o.id)).map(o =>
      `<button data-outfit="${o.id}" title="${o.desc}" aria-pressed="${j.outfits.has(o.id)}">${o.name}<small>${j.outfits.has(o.id) ? '摘下' : '戴上'}</small></button>`).join('')}</div>`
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

function fieldNotes(j: Expedition) {
  const cards = NATURAL_LAWS.map(law => {
    const known = j.discoveredLaws.has(law.id)
    // Keep the blank journal free of spoilers about people and tools.
    const anonymous = law.id === 'night_fireflies' && !known && !j.tools.reedFlute
    const title = anonymous ? '星宵萤语' : law.title
    const hint = anonymous ? '入夜后，溪水和海蚀拱门下的点点微光，似乎在等一声回应……'
      : j.met.has('波波') ? law.hint : law.hint.replace('波波说', '听说')
    return `<section data-law="${law.id}" class="${known ? 'mastered' : 'rumor'}">
      <small>${known ? '已亲历' : '岛上传闻'}</small><h4>${title}</h4><p>${known ? law.masteredText : hint}</p></section>`
  }).join('')
  const time = (value: number) => value ? value.toFixed(2) + ' 秒' : '未挑战'
  return `<h3>海岛自然法则与试炼纪录</h3><div class="field-notes">${cards}</div>
    <dl class="trial-records"><div><dt>夏滨连拍</dt><dd>${j.bestRally ? j.bestRally + ' 拍' : '未挑战'}</dd></div>
    <div><dt>竹溪御风</dt><dd>${time(j.bestFlight)}</dd></div><div><dt>青岚扬帆乘风赛</dt><dd>${time(j.bestRegatta)}</dd></div>
    <div><dt>云海掠浪长翔</dt><dd>${time(j.bestSkyglide)}</dd></div></dl>`
}

const listeningPlaces: Record<Island, string> = {
  spring: '春渠', main: '夏港', autumn: '秋涧', winter: '雪谷', reef: '孤礁', east: '鸣砂',
}
const listeningHints: Record<string, string> = {
  'voice-harbor-bell': '去汐见夏港，在青瓦邮便舍檐下等一阵风。',
  'voice-meadow-cicada': '沿试飞坡往东，在葵花间停一停。',
  'voice-tea-shishi': '茶垄尽头有根竹筒，一直在点头。',
  'voice-mill-wheel': '秋洲合掌村的水渠旁，木轮把溪水一捧捧舀起来。',
  'voice-waterfall-veil': '春洲竹溪上游，水帘外白雾弥漫，岩壁深处有回声。',
  'voice-mist-frogs': '暮色落进杉林，听听苔石旁的动静。',
  'voice-spring-onsen': '在落樱飘进热汤时，靠近泉眼。',
  'voice-spring-footbath': '坐在浅湾的足汤边，等下一朵浪。',
  'voice-autumn-chimes': '听听回廊里，哪一枚琉璃响得最迟。',
  'voice-autumn-bell': '黄昏穿过枫林，循着鸟居上山。',
  'voice-reef-lighthouse': '在白塔上迎风站一会儿。',
  'voice-east-sand': '白色帆翼下，退潮的沙子会唱歌。',
  'voice-winter-ginzan': '银山汤街的桥上，听雪灯下的暖流穿过桥洞。',
  'voice-winter-monkey': '循热溪往雪谷深处走，雪猴泡汤时会轻轻哼歌。',
}
// Each wash is drawn in a 64-unit square. The same stamp shows faintly
// through the blank paper before a sound has been collected.
const voiceMotifs: Record<SoundPostcardSpec['timbre'], string> = {
  surf_bell: 'M32 3v8M15 33Q13 12 32 11Q51 12 49 33Q32 39 15 33ZM16 30q15 5 32 0M32 27v14l-5 16 9 3 1-18ZM20 23q2-6 7-6',
  cicada_breeze: 'M31 36q1 12-4 23M30 50Q14 52 10 42Q24 39 30 50M31 44Q35 32 54 37Q49 48 31 44M32 13Q40-3 42 16Q59 7 48 24Q64 30 46 32Q48 50 35 36Q25 50 24 35Q4 42 16 28Q1 18 19 19Q14 2 32 13ZM23 24a9 9 0 1 0 18 0a9 9 0 1 0-18 0',
  shishi_odoshi: 'M10 42V9h6v33M10 13h6M13 14l20 4-1 6-16-4M32 24v4m0 4v1M9 30l44 11 2-7-45-11ZM29 36v17h7V37M6 52q27 6 51 0M42 12Q54 1 59 6Q55 15 42 12',
  mill_creak: 'M10 29a22 22 0 1 0 44 0a22 22 0 1 0-44 0M14 29a18 18 0 1 0 36 0a18 18 0 1 0-36 0M32 7v44M10 29h44M17 14l30 30M17 44l30-30M28 29a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 53q8-3 15 0t16 0t23 1',
  waterfall_thunder: 'M5 11l13-2 4 6-3 20-7 4M59 8L46 6l-5 8 5 20 10 4M23 12h17M26 13q2 14-4 27M34 14q-3 16 1 23M39 14q-2 13 4 25M7 48q-7-9 7-7q7-8 14 0q8-11 14-1q12-3 15 6M13 52q13 4 34 0M23 58h13',
  starry_frogs: 'M11 41Q9 29 17 25Q16 14 27 23L36 23Q48 14 47 27Q55 33 51 41Q32 56 11 41ZM21 26h1M41 26h1M25 36q7 4 14-1M18 44l-7 7 11 1M45 44l7 7-11 1M48 17l5-12 6 12h-3l5 9H51M8 15l5-6',
  onsen_spring: 'M13 37Q-5 48 31 54Q67 51 52 37M16 42q16 7 32 0M20 36Q12 26 20 20T21 9M32 37Q22 27 32 17Q37 11 33 5M44 36Q36 26 44 20T45 9',
  footbath_tide: 'M5 21h54v5H5ZM13 27v14m38-14v15M22 26l-1 14q5 9 9 2l1-16M36 26l-1 10q0 6 7 5l2-15M5 46q6-4 13 0t14 0t14 0t14 0M10 53q6-3 13 0t13 0M40 14q6-6 11 0q4-8 9-6',
  five_glass: 'M4 8Q32 16 60 8M15 10v7m16-5v14m17-16v5M8 29q7-24 14 0ZM24 38q7-24 14 0ZM41 27q7-24 14 0ZM15 29v6l-3 15 6-1-1-14M31 38v6l-1 15 6-2-3-13M48 27v6l2 14 5-2-5-13',
  temple_bell: 'M6 14l26-9 26 9-26 3ZM12 16v40M52 16v40M29 17v5h6v-5M17 48Q22 45 22 32Q22 21 32 21Q42 21 42 32Q42 45 47 48ZM21 40h22M23 31h18M19 44h26M29 49q3 7 6 0',
  lighthouse_gulls: 'M13 52l5-31h13l6 31ZM17 35h16M17 40h16M15 21h19l-9-7ZM20 14v-4h9v5M39 20q4-6 10 1q3-7 11-6M38 30q3-4 7 0q4-6 9-4M4 55q9-3 18 0t18 0t19 0',
  singing_sand: 'M18 48l4-22h16l5 24M18 26l12-9 12 9ZM30 24L17 6l-5 5ZM30 24L48 11l4 5ZM30 24l13 18 5-5ZM30 24L12 37l-4-5ZM4 52q16-8 32-2t25 1M12 58q11-5 23 0',
}

function voiceStamp(spec: SoundPostcardSpec) {
  const ink = colours[spec.island]
  return `<svg class="voice-motif" aria-hidden="true" viewBox="0 0 64 64" opacity="0.14">
    <path fill="${ink}" opacity=".55" d="M7 27Q9 5 33 7Q62 4 57 40Q52 61 25 54Q-2 56 7 27"/>
    <path d="${voiceMotifs[spec.timbre]}" fill="${ink}" fill-opacity=".35" stroke="#42645b" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/>
  </svg>`
}
function pitchContour(spec: SoundPostcardSpec) {
  const { notes } = spec
  const phrase = postcardPhrase(spec)
  // A fixed MIDI range preserves register as well as intervals between cards.
  const points = notes.map((note, i) => ({ x: 11 + i * 110 / (notes.length - 1), y: 39 - (note - 57) * 1.08 }))
  return `<svg class="voice-score" viewBox="0 0 132 46" aria-hidden="true" style="width:48%;max-width:165px">
    ${[7, 15, 23, 31, 39].map(y => `<line x1="2" x2="130" y1="${y}" y2="${y}" stroke="#8d7858" opacity=".4"/>`).join('')}
    <polyline points="${points.map(p => p.x + ',' + p.y.toFixed(2)).join(' ')}" fill="none" stroke="#be8142" stroke-width="1.4" stroke-linejoin="round"/>
    ${points.map(({ x, y }, i) => `<g transform="translate(${x} ${y.toFixed(2)})" data-pitch="${notes[i]}" style="--attack:${phrase[i].at}s">
      <path d="${y < 19 ? 'M-3.5 0v12' : 'M3.5 0v-12'}" stroke="#88422e" stroke-width="1.4"/>
      <ellipse rx="4.3" ry="3" transform="rotate(-23)" fill="#984831"/></g>`).join('')}
  </svg>`
}

const sketches: Record<WildlifeId, string> = {
  monkey: 'M11 18Q2 11 5 23L10 25Q11 36 23 35Q35 34 35 24Q43 19 38 14L33 16Q22 1 11 18ZM15 19q4-5 7 0q8-7 9 3q0 9-9 9t-7-12M16 23h2m7 0h2m-7 4h4M4 34q8 5 17 3t20-2M8 10q-4-3 0-7',
  origami: 'M2 23L12 17L16 19L13 4L28 17L42 9L32 25L41 33L19 29L12 21ZM13 4L24 27L28 17M16 19L24 27L32 25M12 17V21',
  sky_koi: 'M3 27Q11 8 29 16L36 7L41 8L36 19L42 27Q35 28 29 22Q14 35 3 27ZM9 23h1M15 16Q19 20 14 29M17 15L22 8L27 15M20 23L24 29L27 23M6 28Q0 32 5 36M3 14Q7 10 12 12M19 36q9-4 18-2',
  tit: 'M7 27l9-8q2-12 12-8t6 16q-5 10-18 3L5 36l8-9ZM33 16l6 3-5 1M27 16h1M14 25q11 4 10-6M17 32l-2 4m10-4v4',
  gull: 'M2 13Q15 10 22 21Q28 9 42 10L28 22L24 28L20 27L16 22ZM7 33q8-4 16 0t14-1',
  calico: 'M9 17L8 6L18 13Q23 11 27 13L35 6L34 17Q42 33 22 35Q1 33 9 17ZM13 22q3 4 6 0m6 0q3 4 6 0M21 27h2l-1 2ZM12 28L3 26M32 28l9-2M19 13l-2 5',
  capybara: 'M7 28Q6 14 14 13Q13 6 18 9L21 13Q29 12 32 20L38 24V30H7ZM23 21h2m8 4h1M4 34q8-3 16 0t18 0M26 11q-3-3 1-7',
  koi: 'M4 23Q16 8 31 20L41 13L39 29L31 24Q18 35 4 23ZM15 15Q21 24 13 28M10 22h1M17 16l6-6 4 7M20 23l6 2',
  butterfly: 'M21 21C6-4-3 17 13 23C1 29 14 41 22 25C31 41 43 29 31 23C47 17 38-4 23 21ZM22 18V30M22 18l-4-8m4 8 4-8',
  crab: 'M10 24Q22 14 34 24Q32 34 22 33Q12 34 10 24ZM11 24L5 18L3 10L9 14L12 9Q15 15 8 19M33 24L39 18L41 10L35 14L32 9Q29 15 36 19M16 20v-4m12 4v-4M11 27l-7 4m10 0-6 5m25-9 7 4m-10 0 6 5',
  firefly: 'M18 18q4-9 8 0l1 11q-5 8-10 0ZM18 18Q1 9 9 24L17 27M26 18Q43 9 35 24L27 27M18 26h8M8 7v6M5 10h6m22 21v6m-3-3h6',
}
const escapeText = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const season = { dawn: '朝雾', day: '晴昼', sunset: '晚霞', night: '星宵' }
function scrapbook(j: Expedition) {
  const wildlife = WILDLIFE_SPECIES.map(s => {
    const seen = j.photographedWildlife.has(s.id)
    return `<section data-wildlife="${s.id}" class="${seen ? 'mastered' : 'rumor'}">
      <svg viewBox="0 0 44 42" width="50" height="48" aria-hidden="true" style="float:right" opacity="${seen ? 1 : .4}">
        <path d="${sketches[s.id]}" stroke="#305a54" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7" fill="${colours[s.island]}" fill-opacity=".47"/>
      </svg><small>${seen ? '已留影' : '候影'}</small><h4>${s.name}</h4>
      <p>${s.habitat.replace('汐见港', '汐见夏港')}</p>${seen ? `<p>${s.note.replace('盛夏花穗', '山野花穗')}</p>` : ''}</section>`
  }).join('')
  const commissions = PHOTO_COMMISSIONS.map(c => {
    const done = j.completedCommissions.has(c.id)
    const status = !done ? c.client + ' · 待写生' : j.acknowledgedCommissions.has(c.id)
      ? '已亲手交稿 ✓' : '已拍得 · 可拿给' + c.client + '看'
    return `<section data-commission="${c.id}" class="${done ? 'mastered' : 'rumor'}"><small>${status}</small>
      <h4>《${c.title}》</h4><p>${c.id === 'comm-harbor-post' ? '从汐见夏港的栈桥尽头或海上，回望青瓦邮便舍的屋檐。' :
        c.request.replace('朝雾清晓或盛夏晴昼', '朝雾初樱或晴昼流云').replace('夏祭星宵', '星宵雪灯')}</p></section>`
  }).join('')
  const prints = j.photoAlbum.map(photo => `<figure class="photo-print">
    ${photo.dataUrl ? `<img width="160" height="90" loading="lazy" src="${escapeText(photo.dataUrl)}" alt="${escapeText(photo.title)}">` : ''}
    <figcaption>${escapeText(photo.title)}<br><small>${season[photo.mood]}${photo.title.includes(photo.area) ? '' : ' · ' + escapeText(photo.area)}</small></figcaption></figure>`).join('')
  return `<h3>《海岛生灵与写生留影帖》</h3>
    <p class="voice-tip">按 P 打开相机。等金框落定，按空格留影。C 招手，V 拍一张空镜。</p>
    <h3>生灵图鉴　${j.photographedWildlife.size} / ${WILDLIFE_SPECIES.length}</h3><div class="field-notes">${wildlife}</div>
    <h3>邻里写生委托　${j.completedCommissions.size} / ${PHOTO_COMMISSIONS.length}</h3><div class="field-notes">${commissions}</div>
    <h3>禾风的留影　${j.photoAlbum.length} / 14</h3>
    ${prints ? `<div class="photo-prints">${prints}</div>` : '<p class="voice-tip">给第一张照片留了一角。这里会贴上最近的十四张留影。</p>'}`
}

const albumStyle = `<style>
  .voice-album .voice-card{position:relative;isolation:isolate;overflow:hidden}
  .voice-card .voice-motif{position:absolute;z-index:-1;right:6px;bottom:5px;width:min(16%,50px);transform:rotate(-7deg);pointer-events:none}
  .voice-card.misty p{padding-right:12%}
  .voice-card footer{padding-right:10%}
  .voice-score.playing ellipse{transform-box:fill-box;transform-origin:center;animation:voice-note .52s ease-out var(--attack)}
  @keyframes voice-note{18%{fill:#e98b25;stroke:#ce7940;stroke-width:1.3;scale:1.34}100%{scale:1}}
  @media(prefers-reduced-motion:reduce){.voice-score.playing ellipse{scale:1!important}}
  .voice-album .voice-card.misty{
    background:var(--fiber),radial-gradient(ellipse at 90% 28%,#f3d69b73,transparent 58%),#fff3d9;
    color:#665134;border:1px dashed #b79057;outline:1px dashed #be935b99;outline-offset:-6px;
    clip-path:polygon(0 2%,14% 0,37% 1%,59% 0,83% 1.5%,100% 0,99.4% 36%,100% 71%,99.5% 99%,72% 100%,54% 98.6%,29% 100%,0 99%,.6% 63%,0 33%)
  }
  .voice-card.misty :is(h4,small){color:#795b39;border-color:#b9915b80}
  .photo-prints{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(178px,100%),1fr));gap:23px 13px;padding:12px 3px 24px}
  .photo-prints .photo-print{position:relative;justify-self:center;margin:0;padding:9px;width:min(178px,100%);background:var(--fiber),#fffbef;box-shadow:0 2px 7px #5c45273d;transform:rotate(-1deg);overflow-wrap:anywhere}
  .photo-prints .photo-print:nth-child(even){transform:rotate(1.5deg)}
  .photo-print:before{content:"";position:absolute;top:-6px;left:31%;width:39%;height:16px;background:repeating-linear-gradient(45deg,#e4cc8caa 0 4px,#ecd8aabb 4px 8px);transform:rotate(-4deg)}
  .photo-print img{display:block;width:100%;height:auto}
  .photo-print figcaption{padding:7px 0 2px;text-align:center;color:#294f4a;font:16px/1.4 var(--hand)}
  .photo-print small{color:#855433}
</style>`

function voiceAlbum(j: Expedition) {
  const cards = SOUND_POSTCARDS.map((spec, index) => {
    const heard = j.recordedVoices.has(spec.id)
    return `<section class="voice-card ${heard ? 'recorded' : 'misty'}" data-voice="${spec.id}">
      ${voiceStamp(spec)}
      <header><small>${islands[spec.island].name}</small><span>№ ${String(index + 1).padStart(2, '0')}</span></header>
      ${heard ? `<h4>${spec.title}</h4><p>${spec.poem}</p><footer>${pitchContour(spec)}
        <button data-play-voice="${spec.id}">试听旬音 ♪</button></footer>`
      : `<h4>${listeningPlaces[spec.island]}候音</h4><p>${listeningHints[spec.id] ?? spec.poem}</p>`}</section>`
  }).join('')
  return `${albumStyle}<h3>已收录四时旬音　${j.recordedVoices.size} / ${SOUND_POSTCARDS.length} 景</h3>
    <p class="voice-tip">在群岛风物处按 F / R 呼风倾听，即可采录旬音（满四景获赠绀青风语领巾）</p>
    <div class="voice-album">${cards}</div>${scrapbook(j)}`
}

const windSeal = `<div class="wind-seal"><svg viewBox="0 0 110 86" role="img" aria-label="四时风神 · 朱砂闲章">
  <g fill="none" stroke="currentColor" stroke-linecap="round">
    <path d="M5 58q15-9 30-3M77 22q16-8 27-3M81 28q10-4 17-3M11 63q9-5 17-4" opacity=".48"/>
    <g transform="rotate(-7 55 43)">
      <path d="M25 14Q54 12 84 14L85 70Q60 74 26 71Z" stroke-width="3.2" stroke-dasharray="69 2 82 1 72 2 17"/>
      <path d="M29 17H81V68H29ZM55 18V67M30 43H80" stroke-width="1.2"/>
      <text x="68" y="39">四</text><text x="68" y="64">时</text>
      <text x="42" y="39">风</text><text x="42" y="64">神</text>
    </g>
  </g></svg></div>`

export function pageContent(page: Page, j: Expedition, includeEncounters = false) {
  if (page === 'gyotaku') return (j.tools.fishingRod ? '' :
    '<p class="voice-tip">先去汐见夏港东岸的渔舍，找波波借一支钓竿。十景鱼拓的寻访线索都留在纸上了。</p>') +
    renderGyotakuGalleryHTML(j.gyotaku)
  if (page === 'voices') return voiceAlbum(j)
  if (page === 'map') return `<div class="chart-column">${travelMap(j)}${windPins(j)}${kit(j)}</div>
    <div class="sketch-column"><h3>随身写生夹<small>最远连续滑翔　${Math.floor(j.longestGlide)} m</small></h3><div class="album" role="region" tabindex="0" aria-label="随身写生夹">${postcardNames.map((name, i) => postcard(i, j.postcards.has(name))).join('')}${windSeal}</div></div>`
  const travelers = [...j.metTravelers].filter(name => includeEncounters || travelerNews(j, name))
  const notes = [...j.met, ...travelers].map(name => `<section><h3>${name}</h3><small>${neighborsBook[name].role}</small>
    <p>${neighborsBook[name].note}</p><em>${neighborWish(j, name)}</em></section>`).join('')
  const tidalLetter = j.mirrorEchoComplete ? `<section class="tidal-letter" data-keepsake="mirror-echo">
    <small>《镜海余波 · 潮汐回音笺》</small>
    <p>那年雾大，望不见灯塔。我吹了两声笛，海上回了第三声。今天你站的地方，正是我当年停下脚步，等他答我的地方。</p>
    <b>—— 松伯，写在一张旧潮汐表背面</b></section>` : ''
  const mail = tidalLetter + replies(j).map(note => `<section><small>${note.paper}</small>
    <p>${note.text}</p>${note.name === '墨墨' ? sketch : note.name === '团子' ? pawPrint : note.name === '黑太' ? cocoaToast : ''}<b>—— ${note.name}</b></section>`).join('')
  const letters = mail ? '<h3>寄到港口的信</h3><div class="letters">' + mail + '</div>' : ''
  const wishes = `${j.quests.flowersPressed ? flowerCard : ''}<div class="notes">${notes || '<p>青瓦屋檐下，有人在向我招手。</p>'}</div>`
  const photoProgress = j.hasMainChime || j.photoAlbum.length
    ? `<h3>海岛留影</h3><p class="voice-tip">生灵图鉴　${j.photographedWildlife.size} / ${WILDLIFE_SPECIES.length}　·　邻里写生委托　${j.completedCommissions.size} / ${PHOTO_COMMISSIONS.length}</p>
      <p class="voice-tip">翻到《四时寄声录》，查看委托与留影。</p>` : ''
  return (j.quests.homecoming || tidalLetter ? letters + wishes : wishes + letters) + fieldNotes(j) + photoProgress
}
export function journal(book: HTMLDialogElement, journey: Expedition,
  options: boolean | { showLetters?: boolean; onPlayVoice?: (spec: SoundPostcardSpec) => void } = false) {
  const { showLetters, onPlayVoice } = typeof options === 'boolean' ? { showLetters: options } : options
  const pages = journalPages(journey)
  book.innerHTML = `<div class="book-top"><div class="seal">汐</div><h2>四时风语手账</h2><button class="close" aria-label="合上手账">×</button></div>
    <nav aria-label="手账目录">${pages.map(key => `<button data-page="${key}">${titles[key]}</button>`).join('')}</nav>
    <article tabindex="0"></article><div class="washi-scrollbar" aria-hidden="true" hidden><i></i></div><div class="book-hints"></div>
    <style>
      #journal>article{-webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 14px,#000 calc(100% - 14px),transparent 100%);mask-image:linear-gradient(to bottom,transparent 0,#000 14px,#000 calc(100% - 14px),transparent 100%);scroll-padding-block:20px;padding-top:15px;scrollbar-gutter:stable}
      #journal article button:focus{outline:2px solid #bf532f;outline-offset:3px}
    </style>`
  const article = book.querySelector('article')!
  const scrollBar = book.querySelector<HTMLElement>('.washi-scrollbar')!
  const scrollThumb = scrollBar.querySelector('i')!
  const syncScrollbar = () => {
    const sh = article.scrollHeight, ch = article.clientHeight
    if (ch <= 0 || sh <= ch + 2) { scrollBar.hidden = true; return }
    scrollBar.hidden = false
    const trackH = Math.max(44, ch - 18)
    scrollBar.style.top = `${article.offsetTop + 9}px`
    scrollBar.style.height = `${trackH}px`
    const thumbH = Math.max(30, Math.round(trackH * (ch / sh)))
    const ratio = Math.min(1, Math.max(0, article.scrollTop / Math.max(1, sh - ch)))
    scrollThumb.style.height = `${thumbH}px`
    scrollThumb.style.transform = `translateY(${Math.round((trackH - thumbH) * ratio)}px)`
  }
  article.onscroll = syncScrollbar
  const buttons = book.querySelectorAll<HTMLButtonElement>('nav button')
  const hints = book.querySelector<HTMLElement>('.book-hints')!
  function flip(page: Page) {
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(page === pages[index])))
    buttons[pages.indexOf(page)].focus()
    article.dataset.page = page
    article.setAttribute('aria-label', titles[page])
    const welcome = showLetters && page === 'letters' && journey.quests.homecoming
    article.innerHTML = (welcome ? '<h3>欢迎回到春洲初航港，禾风！</h3>' : '') + pageContent(page, journey, true)
    article.scrollTop = 0
    syncScrollbar()
    book.ownerDocument.defaultView?.requestAnimationFrame?.(syncScrollbar)
    const hat = article.querySelector<HTMLButtonElement>('[data-outfit="hat"]')
    for (const button of article.querySelectorAll<HTMLButtonElement>('[data-outfit]')) button.onclick = () => {
      const outfit = KEEPSAKE_OUTFITS.find(o => o.id === button.dataset.outfit)
      if (!outfit) return
      const worn = journey.toggleOutfit(outfit.id)
      button.setAttribute('aria-pressed', String(worn))
      button.querySelector('small')!.textContent = worn ? '摘下' : '戴上'
      if (!journey.saved) hints.textContent = journey.saveWarning
    }
    const pins = article.querySelectorAll<HTMLButtonElement>('[data-guide]')
    for (const button of pins) button.onclick = () => {
      const id = button.dataset.pin
      journey.guidingTargetId = id === 'summit' || id === 'harbor' ? id : islandIds.find(island => island === id) ?? null
      pins.forEach(pin => pin.setAttribute('aria-pressed', String(pin === button)))
      journey.save()
      if (!journey.saved) hints.textContent = journey.saveWarning
    }
    for (const button of article.querySelectorAll<HTMLButtonElement>('[data-play-voice]')) button.onclick = () => {
      const spec = SOUND_POSTCARDS.find(v => v.id === button.dataset.playVoice)
      if (!spec || !journey.recordedVoices.has(spec.id)) return
      const score = button.closest('.voice-card')!.querySelector<SVGSVGElement>('.voice-score')!
      // Restart even when the same postcard is played twice in quick succession.
      score.classList.remove('playing')
      score.getBoundingClientRect()
      score.classList.add('playing')
      score.onanimationend = event => {
        if (event.target === score.querySelector('g:last-child ellipse')) score.classList.remove('playing')
      }
      onPlayVoice?.(spec)
    }
    const controls = [...article.querySelectorAll<HTMLButtonElement>('[data-pin], [data-outfit], [data-play-voice]')]
    hints.textContent = journey.saveWarning || '← → 翻页　↑ ↓ ' + (controls.length ? '选择　A 确认　' : '滚动　') +
      (hat ? 'E 穿脱草帽　' : '') + 'B / Tab / Esc 合上'
    book.onkeydown = event => {
      const code = event.code
      const direction = ['ArrowRight', 'KeyD'].includes(code) ? 1 : ['ArrowLeft', 'KeyA'].includes(code) ? -1 : 0
      if (direction) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) flip(pages[(pages.indexOf(page) + direction + pages.length) % pages.length])
      } else if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(code)) {
        event.preventDefault()
        event.stopPropagation()
        const step = code.endsWith('Down') ? 1 : -1
        if (code.startsWith('Arrow') && controls.length) {
          const active = controls.findIndex(button => button === book.ownerDocument.activeElement)
          const next = controls[active < 0 ? (step > 0 ? 0 : controls.length - 1) : active + step]
          if (next) {
            next.focus({ preventScroll: true })
            const card = next.closest('.voice-card') ?? next
            card.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
            return
          }
        }
        const album = article.querySelector<HTMLElement>('.album')
        if (album && album.scrollHeight > album.clientHeight && (step > 0 ? article.scrollTop + article.clientHeight >= article.scrollHeight - 1 : album.scrollTop > 0)) {
          album.scrollTop += (code.startsWith('Page') ? album.clientHeight * .85 : 60) * step
          return
        }
        // At the ends keep the drawings and scrapbook below the controls reachable.
        article.scrollTop += (code.startsWith('Page') ? article.clientHeight * .85 : 60) * step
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
  if (game?.kind === 'regatta') return game.finished
    ? '按 E 返回春洲报名港，或按 Esc 留在海拱继续航行'
    : '从正面穿过浮标门，沿南岸绕向白石拱门'
  if (game?.kind === 'skyglide') {
    if (game.finished) return '按 E 继续滑翔'
    if (game.failed) return '按 R 重飞，或按 E 继续旅行'
    if (game.passed >= 9 || game.skimDistance > 0 || game.target?.y <= 15) {
      const metres = Math.min(SKIM_TARGET_METERS, Math.floor(game.skimDistance))
      const seconds = Math.min(SKIM_TARGET_SECONDS, Math.floor(game.skimTime * 10) / 10).toFixed(1)
      const progress = `${metres} / ${SKIM_TARGET_METERS}m · ${seconds} / ${SKIM_TARGET_SECONDS}s`
      return game.skimDistance >= SKIM_TARGET_METERS && game.skimTime >= SKIM_TARGET_SECONDS
        ? `✓ 贴海掠浪已达标（${progress}），冲向终环！` : `贴海掠浪 ${progress}`
    }
    return game.passed < 8 ? '穿过云庭八环 · A / D 转向，Shift 俯冲，S 拉升'
      : '沿两道风圈俯冲向海面，接近浪尖时松开 Shift'
  }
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
