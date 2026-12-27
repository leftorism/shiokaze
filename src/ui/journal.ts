import { names, recipients } from '../game/expedition'
import type { Expedition } from '../game/expedition'
import { neighborsBook, replies } from '../game/dialogue'
import { easels } from '../world/islandLayout'
import { painting, postcard } from './postcards'

export function journal(book: HTMLDialogElement, journey: Expedition, showCard = false) {
  const { player, rewards, met, mailDelivered, postcards, bestRally, bestFlight } = journey
  const tabs = ['邮便袋', '写生画册', '邻里风闻', '邻里回信']
  if (journey.fullResonance) tabs.push('纪念贺卡')
  book.innerHTML = `<div class="book-top"><div class="seal">風</div><h2>风语邮差手账</h2><button class="close" aria-label="合上手账">×</button></div>
    <nav>${tabs.map(tab => `<button>${tab}</button>`).join('')}</nav><article></article><div class="book-hints">A / D 或 ← → 翻页　 ·　 E 戴上或摘下草帽　 ·　 Tab / Esc 合上</div>`
  const article = book.querySelector('article')!
  const buttons = book.querySelectorAll<HTMLButtonElement>('nav button')
  const mail = recipients.map(name => `<div class="mail"><b>致　${name}</b><span>${!met.has('松伯') ? '尚未取信' : mailDelivered.has(name) ? '已送达' : '在邮包里'}</span></div>`).join('')
  const record = `<p class="records">夏滨最高　${bestRally} 拍　 ·　竹溪最快　${bestFlight ? bestFlight.toFixed(2) + ' 秒' : '未试飞'}</p>`
  function flip(page: number) {
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(page === index)))
    buttons[page].focus()
    article.scrollTop = 0
    if (page === 0) {
      const entries = [['风绒容量', `${player.capacity} / 11<small>已集灯果 ${player.capacity - 1} / 10</small>`], ['银辉风铃草', `${player.silver} / 2`], ['琥珀松果', journey.pinecones], ['海硝子', journey.seaGlass]]
      article.innerHTML = `<div class="inventory">${entries.map(([name, value]) => `<div>${name}<b>${value}</b></div>`).join('')}</div>
        <div class="parcel"><section><h3>两封明信片</h3>${mail}</section><section><h3>随身小物</h3>
        <div class="mail">古铜音簧<span>${journey.fullResonance ? '已归位' : journey.hasCopperReed ? '已收好' : '未拾得'}</span></div>
        <div class="mail">麦秆草帽${rewards.has('hat') ? '<button id="wear"></button>' : '<span>未获得</span>'}</div></section></div>
        <p>写生 ${postcards.size} / 6　 ·　风道 ${player.awake.size} / 11　 ·　${journey.fullResonance ? '四岛共鸣' : journey.summitPlayed ? '云顶初奏' : '遥望云顶'}</p>${record}
        ${journey.saved ? '' : '<strong>浏览器无法保存，进度仅在本次旅行中保留。</strong>'}`
      const hat = article.querySelector<HTMLButtonElement>('#wear')
      if (hat) {
        const sync = () => { hat.textContent = journey.wearingHat ? '戴着 · 摘下' : '收好 · 戴上'; hat.setAttribute('aria-pressed', String(journey.wearingHat)) }
        sync()
        hat.onclick = () => { journey.wearingHat = !journey.wearingHat; journey.save(); sync() }
      }
    } else if (page === 1) {
      article.innerHTML = `<div class="album">${easels.map((site, index) => postcard(index, postcards.has(site.name))).join('')}</div>`
    } else if (page === 2) {
      article.innerHTML = `<div class="rumors">${names.filter(name => met.has(name)).map(name => `<section><h3>${name}</h3>${neighborsBook[name].note}</section>`).join('') || '<p>青瓦邮便舍的门口，有人在向我招手。</p>'}</div>`
    } else if (page === 3) {
      const notes = replies(journey)
      article.innerHTML = `<div class="rumors letters">${notes.map(note => `<section><small>${note.paper}</small><h3>${note.name}</h3>${note.text}${note.paper === '铅笔速写' ? '<svg width="84" height="36" viewBox="0 0 84 36" fill="none" stroke="#476974" stroke-width="1.5"><path d="M5 9Q20 4 32 18Q39 4 56 5M4 28Q44 23 80 27M21 31L64 32"/><circle cx="59" cy="17" r="8" stroke="#cb714b"/></svg>' : ''}</section>`).join('') || '<p>信袋里还空着。捎去一张明信片，或替邻居完成一个心愿吧。</p>'}</div>`
    } else if (journey.fullResonance) {
      article.innerHTML = `<div class="keepsake">${painting(5)}<section><small>听澜祭 · 旅途纪念</small><h3>夏云寄声</h3>致小邮差禾风：<br>今天，四座岛一起替你签了收。<br>那枚迟到的高音，正好落在你回家的路上。<p>松伯与群岛的邻居们</p><div class="seal">汐</div></section></div>`
    }
  }
  buttons.forEach((button, index) => button.onclick = () => flip(index))
  book.querySelector<HTMLButtonElement>('.close')!.onclick = () => book.close()
  book.showModal()
  flip(showCard && journey.fullResonance ? 4 : 0)
}
