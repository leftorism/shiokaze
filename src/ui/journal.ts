import { names, recipients } from '../game/expedition'
import type { Expedition } from '../game/expedition'
import { neighborsBook, replies } from '../game/dialogue'
import { trialAwards } from '../game/seaAndSkyTrials'
import { bindOutfits, renderAlmanac, renderAlmanacRumors, renderOutfits, renderRiddles } from '../game/almanacAndRiddles'
import { renderGyotakuGalleryHTML } from '../game/anglingAndGyotaku'
import { renderStampRally } from '../game/festivalExtras'
import { easels } from '../world/islandLayout'
import { painting, postcard } from './postcards'

const titles = {
  bag: '邮便袋', album: '写生画册', almanac: '博物手帖', riddles: '藏宝诗笺',
  gyotaku: '和纸鱼拓', stamps: '御朱印帖', rumors: '邻里风闻', letters: '邻里回信', keepsake: '纪念贺卡',
}
type Page = keyof typeof titles

function bag(journey: Expedition) {
  const { player, met, mailDelivered, postcards, medals } = journey
  const mail = recipients.map(name => `<div class="mail"><b>致　${name}</b><span>${!met.has('松伯') ? '尚未取信' : mailDelivered.has(name) ? '已送达' : '在邮包里'}</span></div>`).join('')
  const entries = [
    ['风绒容量', `${player.capacity} / 11<small>已集灯果 ${player.capacity - 1} / 10</small>`],
    ['银辉风铃草', `${player.silver} / 2`], ['琥珀松果', journey.pinecones], ['海硝子', journey.seaGlass],
  ]
  const fastest = (time: number) => time ? time.toFixed(2) + ' 秒' : '尚未完赛'
  const ribbon = (name: string, hint: string) => medals.has(name) ? '勋章 · ' + name : hint
  const records = [
    ['夏滨羽子板', `${journey.bestRally} 拍`, '夏滨球场找小浪'],
    ['竹溪御风试飞', fastest(journey.bestFlight), '水车屋找阿澈'],
    ['青岚乘风帆船', fastest(journey.bestRegatta), ribbon(trialAwards.regatta, '汐见港东侧航标')],
    ['樱岚跨海滑翔', fastest(journey.bestSkyglide), ribbon(trialAwards.skyglide, '云顶鸟居南侧风铃')],
  ]
  return `<div class="inventory">${entries.map(([name, value]) => `<div>${name}<b>${value}</b></div>`).join('')}</div>
    <div class="parcel">
      <section><h3>两封明信片</h3>${mail}
        <div class="mail">古铜音簧<span>${journey.fullResonance ? '已归位' : journey.hasCopperReed ? '已收好' : '未拾得'}</span></div>
        <p>写生 ${postcards.size} / ${easels.length}　·　风道 ${player.awake.size} / 11　·　${journey.fullResonance ? '四岛共鸣' : journey.summitPlayed ? '云顶初奏' : '遥望云顶'}</p>
      </section>
      <section class="wardrobe"><h3>夏祭装扮</h3>${renderOutfits(journey.almanac, journey)}</section>
    </div>
    <div class="records" aria-label="赛事最佳成绩">${records.map(([name, value, note]) =>
      `<div>${name}<b>${value}</b><small>${note}</small></div>`).join('')}</div>
    ${journey.saved ? '' : `<strong>${journey.saveWarning}</strong>`}`
}

interface JournalExtras { gyotaku: () => string; stamps: () => string }

function pageContent(page: Page, journey: Expedition, extras?: JournalExtras) {
  switch (page) {
    case 'bag': return bag(journey)
    case 'album': return `<div class="album">${easels.map((site, index) => postcard(index, journey.postcards.has(site.name))).join('')}</div>`
    case 'almanac': return renderAlmanac(journey.almanac)
    case 'riddles': return renderRiddles(journey.almanac)
    case 'gyotaku': return extras?.gyotaku() ?? renderGyotakuGalleryHTML(journey.gyotaku)
    case 'stamps': return extras?.stamps() ?? renderStampRally(new Set())
    case 'rumors': {
      const notes = names.filter(name => journey.met.has(name)).map(name => {
        const person = neighborsBook[name]
        return `<section><h3>${name}</h3><small>${person.role}</small><p>${person.note}</p></section>`
      }).join('') + renderAlmanacRumors(journey.almanac)
      return `<div class="rumors">${notes || '<p>青瓦邮便舍的门口，有人在向我招手。</p>'}</div>`
    }
    case 'letters': {
      const notes = replies(journey)
      return `<div class="rumors letters">${notes.map(note => `<section><small>${note.paper}</small><h3>${note.name}</h3>${note.text}${note.paper === '铅笔速写' ? '<svg width="84" height="36" viewBox="0 0 84 36" fill="none" stroke="#476974" stroke-width="1.5"><path d="M5 9Q20 4 32 18Q39 4 56 5M4 28Q44 23 80 27M21 31L64 32"/><circle cx="59" cy="17" r="8" stroke="#cb714b"/></svg>' : ''}</section>`).join('') || '<p>信袋里还空着。捎去一张明信片，或替邻居完成一个心愿吧。</p>'}</div>`
    }
    case 'keepsake':
      return `<div class="keepsake">${painting(5)}<section><small>听澜祭 · 旅途纪念</small><h3>夏云寄声</h3>致小邮差禾风：<br>今天，四座岛一起替你签了收。<br>那枚迟到的高音，正好落在你回家的路上。<p>松伯与群岛的邻居们</p><div class="seal">汐</div></section></div>`
  }
}

export function journal(book: HTMLDialogElement, journey: Expedition, showCard = false, extras?: JournalExtras) {
  const pages = (Object.keys(titles) as Page[]).filter(key => key !== 'keepsake' || journey.fullResonance)
  book.innerHTML = `<div class="book-top"><div class="seal">風</div><h2>风语邮差手账</h2><button class="close" aria-label="合上手账">×</button></div>
    <nav aria-label="手账目录">${pages.map(key => `<button data-page="${key}">${titles[key]}</button>`).join('')}</nav>
    <article></article><div class="book-hints"></div>`
  const article = book.querySelector('article')!
  const buttons = book.querySelectorAll<HTMLButtonElement>('nav button')
  const hints = book.querySelector<HTMLElement>('.book-hints')!
  function flip(page: Page) {
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(page === pages[index])))
    buttons[pages.indexOf(page)].focus()
    article.setAttribute('data-page', page)
    article.setAttribute('aria-label', titles[page])
    article.innerHTML = pageContent(page, journey, extras)
    article.scrollTop = 0
    if (page === 'bag') bindOutfits(article, journey.almanac, journey)
    const outfits = [...article.querySelectorAll<HTMLButtonElement>('button[data-outfit]')]
    hints.textContent = `A / D 或 ← → 翻页　·　${outfits.length ? '↑ ↓ 选装扮，E 穿脱　·　' : ''}Tab / Esc 合上`
    book.onkeydown = event => {
      const down = event.code === 'ArrowDown', up = event.code === 'ArrowUp'
      if (event.code === 'PageDown' || event.code === 'PageUp') {
        event.preventDefault()
        article.scrollTop += article.clientHeight * .85 * (event.code === 'PageDown' ? 1 : -1)
      } else if (up || down) {
        event.preventDefault()
        if (!outfits.length) { article.scrollTop += down ? 64 : -64; return }
        const current = outfits.findIndex(button => button === document.activeElement)
        const next = current < 0 ? (down ? 0 : outfits.length - 1) : (current + (down ? 1 : -1) + outfits.length) % outfits.length
        outfits[next].focus()
      } else if (event.code === 'KeyE' && !event.repeat && outfits.length) {
        const selected = outfits.find(button => button === document.activeElement) ?? outfits[0]
        selected.focus()
        selected.click()
      }
    }
  }
  buttons.forEach((button, index) => button.onclick = () => flip(pages[index]))
  book.querySelector<HTMLButtonElement>('.close')!.onclick = () => book.close()
  book.showModal()
  flip(showCard && journey.fullResonance ? 'keepsake' : 'bag')
}
