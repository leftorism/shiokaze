import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAudioBackend } from './audioHarness'
import { playAnglingCue } from '../src/game/anglingAndGyotaku'
import { Soundscape, TARGET_LUFS } from '../src/audio/soundscape'
import * as archipelago from '../src/world/archipelagoV2'
import { Expedition } from '../src/game/expedition'
import { PlayerPhysics } from '../src/player/playerPhysics'

function audioFixture(sound = new Soundscape()) {
  const backend = createAudioBackend()
  const { Audio, gains, oscillators, buffers, notes, rooms, filters, limiter } = backend
  vi.stubGlobal('window', { AudioContext: Audio })
  const player = new PlayerPhysics(), journey = new Expedition(player)
  player.z = 180
  sound.unlock(journey)
  const { audio } = backend
  const [master, music, ambience, foley, voice, ui, cinematic, volume, trim] = gains
  const mix = { master, music, ambience, foley, voice, ui, cinematic, volume, trim }
  const feeding = (bus: typeof master) => gains.filter(g => g.outputs.includes(bus))
  return { sound, player, journey, audio, oscillators, buffers, notes, rooms, gains, filters, mix, limiter, feeding, suspend: audio.suspend }
}
afterEach(() => vi.unstubAllGlobals())

describe('原声引擎接入', () => {
  it('切到后台立即断开两段咬钩音及包络，包括尚未起音的第二段', () => {
    const { sound, oscillators, gains } = audioFixture()
    playAnglingCue(sound.sfxBus!, 'bite', sound.trackAnglingCue)
    expect(oscillators).toHaveLength(2)
    sound.background()
    for (const osc of oscillators) {
      expect(osc.stop).toHaveBeenLastCalledWith()
      expect(osc.disconnect).toHaveBeenCalledOnce()
    }
    for (const gain of gains.slice(-2)) expect(gain.disconnect).toHaveBeenCalledOnce()
  })
  it.each(['walk', 'swim'] as const)('摄影和绘马冻结 %s 脉冲，海浪与风继续播放', mode => {
    const { sound, player, buffers } = audioFixture()
    Object.assign(player, { mode, vx: 4 })
    sound.update(player, false, 1, { movementFrozen: true })
    const loops = buffers.filter(b => !b.stop.mock.calls.length)
    expect(loops.length).toBeGreaterThanOrEqual(3)
    const before = buffers.length
    sound.update(player, false, 1)
    expect(buffers.length).toBe(before + 1)
    expect(loops.every(b => b.outputs.length)).toBe(true)
  })

  it('音效只接入受静音控制的主总线，远海花火按声程延迟并回落', () => {
    const { sound, player, gains, oscillators, journey, audio } = audioFixture()
    expect(new Soundscape().sfxBus).toBeUndefined()
    expect(sound.sfxBus).toBe(sound.sfxBus)
    expect(gains[3].outputs).toEqual([gains[0]])
    sound.firework(player, { x: player.x, z: player.z, y: player.y + 171.5 })
    expect(oscillators[0].start).toHaveBeenCalledWith(1.5)
    expect(oscillators.at(-1)!.start.mock.calls[0][0]).toBeGreaterThan(2)
    sound.cue('stamp')
    journey.muted = true
    sound.adjust(journey)
    expect(gains[7].gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 1, .045)
    audio.advance(6)
    expect(sound.scheduled).toBe(0)
  })
  it('解锁前不排程；解锁后只按音频时钟排原声，音符不按泛音或音效重复计数', () => {
    const { sound, player, notes, oscillators, gains, journey } = audioFixture()
    const locked = new Soundscape()
    locked.update(player, false, 0, { area: '竹溪水车' })
    expect([locked.state, locked.musicTheme, locked.musicNotes]).toEqual(['locked', null, 0])
    sound.score('竹溪水车', 'walk')
    sound.update(player, false, 80)
    const count = sound.musicNotes
    expect(sound.musicTheme).toBe('terrace')
    expect(count).toBeGreaterThan(0)
    expect(notes).toHaveLength(count)
    expect(sound.scheduled).toBe(count)
    expect(oscillators.length).toBeGreaterThan(count)
    expect(oscillators[0].start.mock.calls[0][0]).toBeCloseTo(1.012)
    sound.unlock(journey)
    sound.update(player, false, 120)
    expect(notes).toHaveLength(count)
    sound.cue('flute')
    expect(sound.musicNotes).toBe(count)
    expect(sound.scheduled).toBeGreaterThan(count)
    const [master, music] = gains
    expect(music.outputs).toContain(master)
    journey.muted = true
    sound.adjust(journey)
    expect(gains[7].gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 1, expect.any(Number))
  })

  it('同一区域可进入和退出比赛，滑翔起音响应玩家状态，休息时不触发', () => {
    const { sound, player, notes, rooms, audio } = audioFixture()
    const place = { island: '樱见汤岛', area: '山樱露天汤' }
    sound.update(player, false, 0, place)
    expect(sound.musicTheme).toBe('spring')
    sound.update(player, false, 0, { ...place, minigame: true, resting: false })
    expect(sound.musicTheme).toBe('minigame')
    const initial = notes.length
    player.mode = 'glide'
    player.speed = 24
    sound.update(player, false, 0, { ...place, minigame: false, resting: true })
    expect(sound.musicTheme).toBe('spring')
    expect(notes).toHaveLength(initial)
    sound.update(player, false, 0, place)
    expect(notes).toHaveLength(initial + 1)
    sound.update(player, false, 0, { island: '红叶岚岛' })
    expect(sound.musicTheme).toBe('spring')
    audio.advance(3.4)
    sound.update(player, false, 0, { island: '红叶岚岛' })
    expect(sound.musicTheme).toBe('autumn')
    sound.update(player, false, 0, { area: '天风神乐台' })
    audio.advance(5.81)
    sound.update(player, false, 0, { area: '天风神乐台' })
    expect(sound.musicTheme).toBe('summit')
    expect(rooms).toHaveLength(1)
  })

  it('系统菜单清空声源、混响及排程，恢复后不会补播', async () => {
    const { sound, audio, player, notes, rooms, mix, buffers, oscillators } = audioFixture()
    sound.update(player, false, 0)
    const initial = notes.length
    sound.update(player, true, 0, { menu: true })
    sound.update(player, true, 0, { menu: true })
    await audio.suspend.mock.results[0].value
    expect(sound.state).toBe('suspended')
    for (const bus of [mix.master, mix.music, mix.ambience]) expect(bus.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 1)
    expect([...oscillators, ...buffers].every(v => v.onended === null && !v.outputs.length)).toBe(true)
    expect(rooms[0].disconnect).toHaveBeenCalledOnce()
    audio.advance(90)
    sound.cue('spin')
    sound.stepFoot('grass')
    sound.update(player, true, 0)
    expect(sound.scheduled).toBe(0)
    expect(notes).toHaveLength(initial)
    sound.update(player, false, 0)
    expect(mix.master.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 90, .025)
    expect(sound.musicNotes).toBeGreaterThan(0)
    expect(sound.musicNotes).toBeLessThan(8)
    expect(rooms).toHaveLength(2)
  })

  it.each(['opening', 'ensemble'])('%s 平滑压低但不中断原声，普通结束保留原声和独立音效并恢复增益', scene => {
    const { sound, player, audio, notes, gains, rooms } = audioFixture()
    sound.update(player, false, 0)
    const count = notes.length, music = gains[1].gain
    if (scene === 'opening') sound.opening(0)
    else sound.perform(true)
    const [level, start, fade] = music.setTargetAtTime.mock.lastCall!
    expect(level).toBeGreaterThan(0)
    expect(level).toBeLessThan(music.value)
    expect(start).toBe(1)
    expect(fade).toBeGreaterThan(0)
    for (let frame = 0; frame <= 10; frame++) {
      audio.advance(1 + frame / 10)
      sound.update(player, false, frame / 10)
    }
    expect(notes.length).toBeGreaterThan(count)
    expect(music.setTargetAtTime).toHaveBeenCalledOnce()
    const playing = sound.musicNotes
    expect(playing).toBeGreaterThan(0)
    sound.callBell(player, player)
    sound.end()
    expect(sound.scheduled).toBe(playing + 3)
    expect(sound.musicNotes).toBe(playing)
    expect(music.setTargetAtTime).toHaveBeenLastCalledWith(music.value, 2, expect.any(Number))
    expect(rooms).toHaveLength(1)
  })

  it('end(true) 同步清空原声、混响、合奏、瞬态及循环声源，重复清理后可从开场重启', () => {
    const { sound, audio, player, oscillators, buffers, rooms } = audioFixture()
    sound.update(player, false, 0, { island: 'spring' })
    expect(sound.musicNotes).toBeGreaterThan(0)
    sound.perform(true)
    sound.cue('rally')
    sound.end(true)
    sound.end(true)
    expect([sound.scheduled, sound.ensembleVoices, sound.musicNotes]).toEqual([0, 0, 0])
    expect(rooms[0].disconnect).toHaveBeenCalledOnce()
    for (const voice of [...oscillators, ...buffers]) {
      expect(voice.stop).toHaveBeenLastCalledWith()
      expect(voice.onended).toBeNull()
      expect(voice.disconnect).toHaveBeenCalledOnce()
    }
    expect(audio.suspend).not.toHaveBeenCalled()
    sound.opening(0)
    expect(sound.musicNotes).toBe(0)
    expect(sound.scheduled).toBe(15)
    sound.update(player, false, 0, { area: '汐见渔港' })
    expect(sound.musicNotes).toBeGreaterThan(0)
    expect(sound.scheduled).toBe(15 + sound.musicNotes)
    sound.end()
    sound.update(player, false, 0, { area: '汐见渔港' })
    expect(sound.musicTheme).toBe('harbor')
    expect(sound.musicNotes).toBeGreaterThan(0)
    expect(rooms).toHaveLength(2)
  })

  it.each([true, false])('切后台即禁止重排，回前台复用上下文，快速切回 %s', async fast => {
    const { sound, player, journey, audio, rooms } = audioFixture()
    sound.update(player, false, 0)
    sound.background()
    sound.update(player, false, 0)
    sound.cue('spin')
    expect(sound.scheduled).toBe(0)
    expect(rooms[0].disconnect).toHaveBeenCalledOnce()
    const suspended = audio.suspend.mock.results[0].value
    if (!fast) {
      await suspended
      expect(sound.state).toBe('suspended')
    }
    sound.unlock(journey)
    await suspended
    expect(audio.resume).toHaveBeenCalledOnce()
    expect(sound.state).toBe('running')
    sound.update(player, false, 0, { area: '杉并木雾林' })
    expect(sound.musicTheme).toBe('summit')
    expect(sound.musicNotes).toBeGreaterThan(0)
    expect(rooms).toHaveLength(2)
  })
})

describe('风铃与合奏生命周期', () => {
  it.each(['opening', 'ensemble'])('%s 跳过时撤回未来音符，开场淡出，合奏保留原始尾音', scene => {
    const { sound, audio, oscillators, mix, feeding } = audioFixture()
    if (scene === 'opening') sound.opening(0)
    else sound.perform(true)
    const [bus] = feeding(mix.cinematic)
    audio.advance(2)
    const active = oscillators.filter(v => v.onended && v.start.mock.calls[0][0] < 2)
    const future = oscillators.filter(v => v.start.mock.calls[0][0] > 2)
    const natural = active.map(v => v.stop.mock.lastCall?.[0])
    expect(active.length).toBeGreaterThan(0)
    expect(future.length).toBeGreaterThan(0)
    sound.end()
    expect(future.every(v => !v.onended && v.disconnect.mock.calls.length === 1)).toBe(true)
    if (scene === 'opening') {
      expect(bus.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 2.025)
      expect(active.every(v => v.stop.mock.lastCall?.[0] === 2.025)).toBe(true)
    } else {
      expect(bus.gain.linearRampToValueAtTime).not.toHaveBeenCalled()
      expect(active.map(v => v.stop.mock.lastCall?.[0])).toEqual(natural)
    }
    audio.advance(2.024)
    expect(bus.disconnect).not.toHaveBeenCalled()
    audio.advance(scene === 'opening' ? 2.025 : 7)
    expect(active.every(v => !v.onended && v.disconnect.mock.calls.length === 1)).toBe(true)
    expect(bus.disconnect).toHaveBeenCalledOnce()
  })

  it('旧主循环的对话与手账保留环境声，后台回收所有风声和海浪', () => {
    const { sound, player, mix, audio, buffers } = audioFixture()
    const menu = { open: false }, conversation = { open: true }
    vi.stubGlobal('document', { getElementById: (id: string) => id === 'menu' ? menu : conversation })
    player.mode = 'glide'
    player.speed = 24
    sound.update(player, false, 0)
    const loops = buffers.filter(v => v.loop && !v.stop.mock.calls.length)
    expect(loops).toHaveLength(4)
    sound.update(player, true, .2)
    expect(mix.ambience.gain.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(0)
    conversation.open = false
    sound.update(player, true, .3)
    expect(mix.ambience.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 1, .5)
    expect(audio.suspend).not.toHaveBeenCalled()
    sound.background()
    expect(mix.ambience.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 1)
    expect(audio.suspend).toHaveBeenCalledOnce()
    expect(loops.every(v => !v.onended && v.disconnect.mock.calls.length === 1)).toBe(true)
  })

  it('开场风铃只排一次，抬望山巅时留白，跳过后立即停止', () => {
    const { sound, oscillators } = audioFixture()
    sound.opening(0)
    sound.opening(.1)
    expect(oscillators).toHaveLength(15)
    expect(Math.max(...oscillators.map(o => Number(o.start.mock.calls[0][0])))).toBeLessThan(4)
    sound.end()
    expect(sound.scheduled).toBe(0)
    for (const voice of oscillators) {
      expect(voice.stop).toHaveBeenLastCalledWith()
      expect(voice.disconnect).toHaveBeenCalledOnce()
    }
  })
  it.each([true, false])('中止演奏或切后台回收未来的振荡器，完整合奏 %s', full => {
    const { sound, oscillators, suspend } = audioFixture()
    sound.perform(full)
    expect(sound.ensembleVoices).toBeGreaterThan(40)
    sound.end()
    expect(sound.scheduled).toBe(0)
    sound.perform(full)
    sound.cue('rally')
    sound.background()
    expect(suspend).toHaveBeenCalledOnce()
    expect(sound.scheduled).toBe(0)
    for (const voice of oscillators) {
      expect(voice.stop).toHaveBeenLastCalledWith()
      expect(voice.disconnect).toHaveBeenCalledOnce()
    }
  })
})


describe('六总线与近场拟音', () => {
  it('独立六路汇合后限幅，音量控制位于响度采样点之后', () => {
    const { mix, feeding, limiter, audio, sound } = audioFixture()
    expect(feeding(mix.master)).toEqual([mix.music, mix.ambience, mix.foley, mix.voice, mix.ui, mix.cinematic])
    expect(mix.master.outputs).toEqual([limiter])
    expect([limiter.threshold.value, limiter.knee.value, limiter.ratio.value]).toEqual([-3, 12, 4])
    expect(limiter.outputs).toContain(mix.volume)
    expect(mix.volume.outputs).toEqual([audio.destination])
    expect(sound.sfxBus).toBe(mix.foley)
    sound.cue('paper')
    sound.cue('stamp')
    expect(feeding(mix.ui)).toHaveLength(3)
    expect(feeding(mix.foley)).toHaveLength(0)
  })

  it('可直接使用新群岛坐标，瀑布随距离衰减，旧船控按键只在按下时划桨', () => {
    const { mix, player, sound, audio, feeding, journey } = audioFixture(new Soundscape(archipelago))
    Object.assign(player, archipelago.waterfallTiers[0].pool)
    sound.update(player, false, 0, archipelago.region(player))
    const [falls] = feeding(mix.ambience)
    expect(falls.gain.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(.085)
    Object.assign(player, archipelago.docks[0].berth)
    player.boat.underway = true
    player.boat.speed = 1
    const keyboard = new EventTarget()
    vi.stubGlobal('window', Object.assign(keyboard, { AudioContext: class {} }))
    sound.unlock(journey)
    keyboard.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }))
    sound.update(player, false, 0)
    expect(falls.gain.setTargetAtTime.mock.lastCall![0]).toBe(0)
    expect(feeding(mix.foley)).toHaveLength(2)
    keyboard.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW' }))
    audio.advance(3)
    sound.update(player, false, 2)
    expect(feeding(mix.foley)).toHaveLength(1)
    sound.background()
  })

  it('响度控制只微调配乐，在静音、目标电平或对话时不追增益', () => {
    const { audio, sound, player, mix } = audioFixture()
    const measure = (sample: number, speaking = false) => {
      audio.sample = sample
      for (let i = 0; i < 32; i++) {
        audio.advance(audio.currentTime + .11)
        sound.update(player, false, 0, { speaking })
      }
    }
    expect(TARGET_LUFS).toBe(-18)
    measure(0)
    measure(Math.sqrt(10 ** ((TARGET_LUFS + .691) / 10) / 2))
    expect(mix.trim.gain.setTargetAtTime).not.toHaveBeenCalled()
    measure(.001, true)
    expect(mix.trim.gain.setTargetAtTime).not.toHaveBeenCalled()
    measure(.014)
    expect(mix.trim.gain.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(1)
    expect(mix.foley.gain.setTargetAtTime).not.toHaveBeenCalled()
  })

  it('全速、滑行与停船共用连续微浪，收帆离船时释放，不再有定时尖音', () => {
    const { player, sound, audio, mix, feeding, buffers, oscillators } = audioFixture()
    player.boat.underway = true
    player.mode = 'boat'
    sound.update(player, false, 0)
    player.boat.rowingTime = 1
    const [wake] = feeding(mix.foley)
    expect(wake.gain.setTargetAtTime.mock.lastCall![0]).toBe(.008)
    for (const speed of [4, 6.5, 9, 14, 19, -7, 0]) {
      audio.advance(audio.currentTime + 1.36)
      player.boat.speed = speed
      sound.update(player, false, 0, { throttle: speed >= 6.5 ? 1 : 0 })
      sound.onOarDip()
      for (const gain of feeding(mix.foley)) {
        expect(gain.gain.setTargetAtTime.mock.lastCall![0]).toBeLessThanOrEqual(.04)
        expect(gain.gain.linearRampToValueAtTime).not.toHaveBeenCalled()
      }
      expect(feeding(mix.foley)[0]).toBe(wake)
    }
    expect(Math.max(...wake.gain.setTargetAtTime.mock.calls.map(c => c[0]))).toBe(.032)
    expect(oscillators.some(o => o.frequency.setValueAtTime.mock.calls.some(([hz]) => hz === 221))).toBe(false)
    const loops = buffers.filter(v => v.loop)
    player.boat.underway = false
    player.mode = 'walk'
    sound.update(player, false, 0)
    expect(feeding(mix.foley)).toHaveLength(0)
    expect(wake.disconnect).toHaveBeenCalledOnce()
    sound.end(true)
    expect(loops.every(b => b.disconnect.mock.calls.length === 1)).toBe(true)
  })

  it.each([-1, 1])('低速有输入才按 1.35 秒划桨，帧事件与计时不会重复，方向 %s', throttle => {
    const { sound, audio, player, mix, feeding } = audioFixture()
    player.boat.underway = true
    player.mode = 'boat'
    player.boat.speed = 4 * throttle
    const dips = () => feeding(mix.foley).filter(g => g.gain.linearRampToValueAtTime.mock.calls.length)
    sound.update(player, false, 0, { throttle: 0 })
    sound.onOarDip()
    expect(dips()).toHaveLength(0)
    sound.update(player, false, 0, { throttle })
    sound.onOarDip()
    expect(dips()).toHaveLength(1)
    expect(dips()[0].gain.linearRampToValueAtTime.mock.lastCall![0]).toBe(.068)
    audio.advance(2.349)
    sound.update(player, false, 0, { throttle })
    expect(dips()).toHaveLength(0)
    audio.advance(2.35)
    sound.update(player, false, 0, { throttle, oarTiming: 'frames' })
    expect(dips()).toHaveLength(0)
    const dip = sound.onOarDip
    dip()
    dip()
    expect(dips()).toHaveLength(1)
    audio.advance(3.71)
    sound.update(player, false, 0, { throttle })
    expect(dips()).toHaveLength(1)
  })

  it('六种脚步材质按落脚帧播放，峰值与滤波偏移有界，所有临时节点释放', () => {
    const { sound, audio, buffers, mix, filters, feeding } = audioFixture()
    const surfaces = ['wood', 'stone', 'grass', 'sand', 'water', 'rock'] as const
    const centers = [420, 1380, 2280, 1020, 680, 840]
    const initial = filters.length
    const onContact = sound.stepFoot
    surfaces.forEach((surface, i) => onContact(surface, i % 2 ? 'L' : 'R', i * 3))
    const steps = feeding(mix.foley)
    expect(sound.scheduled).toBe(6)
    expect(steps).toHaveLength(6)
    const sounds = filters.slice(initial)
    steps.forEach((step, i) => {
      const peak = step.gain.linearRampToValueAtTime.mock.lastCall![0]
      expect(peak).toBeGreaterThanOrEqual(.045)
      expect(peak).toBeLessThanOrEqual(.055)
      expect(Math.abs(sounds[i].frequency.value / centers[i] - 1)).toBeLessThanOrEqual(.09)
    })
    audio.advance(1.3)
    expect(sound.scheduled).toBe(0)
    for (const n of [...steps, ...sounds, ...buffers]) expect(n.disconnect).toHaveBeenCalledOnce()
  })
  it('帧同步关闭周期脚步，兼容模式也不会在同一触地帧重复', () => {
    const { sound, player, audio, mix, feeding } = audioFixture()
    player.vx = 6
    sound.update(player, false, 0, { footTiming: 'frames' })
    expect(feeding(mix.foley)).toHaveLength(0)
    sound.stepFoot('wood', 'L')
    sound.update(player, false, 0)
    expect(feeding(mix.foley)).toHaveLength(1)
    audio.advance(1.7)
    sound.update(player, false, .7)
    sound.stepFoot('wood', 'R')
    expect(feeding(mix.foley)).toHaveLength(1)
  })

  it('对话时只轻压配乐与环境，两个至三个轻语气泡，退场恢复', () => {
    const { sound, player, audio, mix, feeding } = audioFixture()
    sound.update(player, false, 0)
    sound.speak('松伯', '早上好。')
    expect(feeding(mix.voice)).toHaveLength(2)
    sound.speak('松伯', '你看，海那头的白石拱门正透出一点光。')
    expect(feeding(mix.voice)).toHaveLength(3)
    for (const v of feeding(mix.voice)) expect(v.gain.linearRampToValueAtTime.mock.lastCall![0]).toBe(.052)
    sound.update(player, true, 0, { speaking: true })
    expect(mix.music.gain.setTargetAtTime).toHaveBeenLastCalledWith(.72 * 10 ** (-4.5 / 20), 1, .12)
    expect(mix.ambience.gain.setTargetAtTime).toHaveBeenLastCalledWith(10 ** (-2 / 20), 1, .12)
    expect(feeding(mix.ambience)).toHaveLength(3)
    expect(audio.suspend).not.toHaveBeenCalled()
    audio.advance(1.7)
    sound.update(player, false, .7, { speaking: false })
    expect(feeding(mix.voice)).toHaveLength(0)
    expect(mix.music.gain.setTargetAtTime).toHaveBeenLastCalledWith(.72, 1.7, .5)
    expect(mix.ambience.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 1.7, .5)
    expect(sound.musicNotes).toBeGreaterThan(0)
  })

  it('反复过界会撤销候选，连续驻留 2.4 秒才换曲，比赛立即响应', () => {
    const { sound, player, audio } = audioFixture()
    const enter = (time: number, area: string, minigame = false) => {
      audio.advance(time)
      sound.update(player, false, 999, { area, minigame })
      return sound.musicTheme
    }
    expect(enter(1, '汐见渔港')).toBe('harbor')
    expect(enter(1.2, '竹溪水车')).toBe('harbor')
    expect(enter(3.5, '汐见渔港')).toBe('harbor')
    expect(enter(4, '竹溪水车')).toBe('harbor')
    expect(enter(6.399, '石垣茶畑')).toBe('harbor')
    expect(enter(6.4, '石垣茶畑')).toBe('terrace')
    expect(enter(6.41, '石垣茶畑', true)).toBe('minigame')
    expect(enter(6.42, '石垣茶畑')).toBe('terrace')
  })
})

describe('邮船实帧与邻里合奏', () => {
  it('倒船 -7 持续划桨，无帆声，350 ms 防抖不吞连续入水', () => {
    const { sound, player, mix, feeding, audio, buffers } = audioFixture()
    player.boat.underway = true
    player.mode = 'boat'
    const update = (speed: number, seconds: number) => {
      player.boat.speed = speed
      player.boat.rowingTime = seconds
      sound.update(player, false, seconds, { oarTiming: 'frames', throttle: 0 })
    }
    update(7, .549)
    expect(feeding(mix.foley)).toHaveLength(1)
    update(6.5, .55)
    expect(feeding(mix.foley)).toHaveLength(2)
    update(-7, 1)
    expect(feeding(mix.foley)).toHaveLength(1)
    const count = () => buffers.filter(b => !b.loop).length
    const initial = count(), t = audio.currentTime
    for (const offset of [0, .03, .349, .351, 1.34, 2.32]) {
      audio.advance(t + offset)
      sound.onOarDip()
    }
    expect(count() - initial).toBe(4)
    expect(player.boat.sailing).toBe(false)
  })
  it('一至七声部逐层增加，结束时取消全部未来发声', () => {
    const { sound } = audioFixture()
    let previous = 0
    for (let n = 1; n <= 7; n++) {
      sound.perform(true, n)
      expect(sound.ensembleVoices).toBeGreaterThan(previous)
      previous = sound.ensembleVoices
      sound.end()
      expect(sound.ensembleVoices).toBe(0)
    }
  })
})

describe('风神庭院回音', () => {
  it('95 米内延迟 380 ms，转身后声像反向，超过范围不再安排音源', () => {
    const { sound, audio, oscillators } = audioFixture()
    const panner = vi.spyOn(audio, 'createStereoPanner')
    sound.playSecretSonarEcho(95.01, 0, 0, 76)
    expect(panner).not.toHaveBeenCalled()
    for (const yaw of [0, Math.PI]) {
      const before = oscillators.length
      sound.playSecretSonarEcho(95, 0, yaw, 76)
      const pan = panner.mock.results.at(-1)!.value.pan
      expect(pan.setValueAtTime).toHaveBeenCalledWith(yaw ? -.85 : .85, audio.currentTime + .38)
      const echo = oscillators.slice(before)
      expect(echo).toHaveLength(4)
      expect(Math.min(...echo.map(o => o.start.mock.calls[0][0]))).toBeCloseTo(audio.currentTime + .38, 8)
    }
    sound.end(true)
  })
  it('连续通过同音环也重新奏响，云鲤只在进入尾流时起音', () => {
    const { sound, player, audio } = audioFixture()
    const chord = vi.spyOn(sound, 'ringResonanceChord')
    const frame = (time: number) => {
      audio.advance(time)
      sound.update(player, false, time)
    }
    frame(1)
    player.lastResonanceMidi = 74
    player.resonanceBoostTimer = 2.8
    frame(2)
    player.resonanceBoostTimer = 2.2
    frame(2.6)
    player.resonanceBoostTimer = 2.8
    frame(3)
    player.koiDrafting = true
    frame(4)
    frame(5)
    expect(chord.mock.calls.map(([pitch]) => pitch)).toEqual([74, 74, 81])
    sound.end(true)
  })
})
