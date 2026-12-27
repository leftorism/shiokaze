import { afterEach, describe, expect, it, vi } from 'vitest'
import { playAnglingCue } from '../src/game/anglingAndGyotaku'
import { Soundscape } from '../src/audio/soundscape'
import { Expedition } from '../src/game/expedition'
import { PlayerPhysics } from '../src/player/playerPhysics'

function audioFixture() {
  const param = () => ({
    value: 1, setValueAtTime() {}, setTargetAtTime: vi.fn<(level: number, at: number, fade: number) => void>(),
    exponentialRampToValueAtTime() {}, linearRampToValueAtTime: vi.fn<(level: number, at: number) => void>(),
  })
  const node = () => {
    const outputs: unknown[] = []
    return {
      outputs, connect(to: unknown) { outputs.push(to); return to },
      disconnect: vi.fn(() => { outputs.length = 0 }),
    }
  }
  const gain = () => ({ ...node(), gain: param() })
  const source = () => ({
    ...node(), frequency: param(), detune: param(), onended: null as (() => void) | null,
    start: vi.fn<(at: number) => void>(), stop: vi.fn<(at?: number) => void>(),
  })
  const oscillators: ReturnType<typeof source>[] = [], buffers: ReturnType<typeof source>[] = []
  const gains: ReturnType<typeof gain>[] = [], rooms: ReturnType<typeof node>[] = [], notes: ReturnType<typeof node>[] = []
  let audio!: Audio
  class Audio {
    constructor() { audio = this }
    state = 'running'
    currentTime = 1
    sampleRate = 16000
    destination = node()
    createGain() {
      const result = Object.assign(gain(), { context: this })
      gains.push(result)
      return result
    }
    createDynamicsCompressor = node
    createBiquadFilter() { return { ...node(), frequency: param(), Q: param() } }
    createStereoPanner() {
      const result = { ...node(), pan: param() }
      notes.push(result)
      return result
    }
    createConvolver() {
      const room = node()
      rooms.push(room)
      return room
    }
    createBuffer(count: number, length: number) {
      const channels = Array.from({ length: count }, () => new Float32Array(length))
      return { getChannelData: (index: number) => channels[index] }
    }
    createBufferSource() {
      const noise = source()
      buffers.push(noise)
      return noise
    }
    createOscillator() {
      const oscillator = source()
      oscillators.push(oscillator)
      return oscillator
    }
    suspend = vi.fn(async () => {
      await Promise.resolve()
      this.state = 'suspended'
    })
    resume = vi.fn(async () => { this.state = 'running' })
    advance(time: number) {
      this.currentTime = time
      for (const voice of [...oscillators, ...buffers]) {
        const stop = voice.stop.mock.lastCall?.[0]
        if (stop !== undefined && stop <= time) voice.onended?.()
      }
    }
  }
  vi.stubGlobal('window', { AudioContext: Audio })
  const sound = new Soundscape(), player = new PlayerPhysics(), journey = new Expedition(player)
  player.z = 180
  sound.unlock(journey)
  return { sound, player, journey, audio, oscillators, buffers, notes, rooms, gains, suspend: audio.suspend }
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
    expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 1, .045)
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
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 1, expect.any(Number))
  })

  it('同一区域可进入和退出比赛，滑翔起音响应玩家状态，休息时不触发', () => {
    const { sound, player, notes, rooms } = audioFixture()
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
    expect(sound.musicTheme).toBe('autumn')
    sound.update(player, false, 0, { area: '天风神乐台' })
    expect(sound.musicTheme).toBe('summit')
    expect(rooms).toHaveLength(1)
  })

  it('暂停时原声自然收尾，恢复不补播错过的段落', () => {
    const { sound, audio, player, notes, rooms, gains } = audioFixture()
    sound.update(player, false, 0)
    const initial = notes.length
    const output = gains.find(bus => bus.outputs.includes(gains[1]))!.gain
    sound.update(player, true, 0)
    expect(output.setTargetAtTime).toHaveBeenLastCalledWith(0, 1, expect.any(Number))
    audio.advance(90)
    sound.update(player, true, 0)
    expect(sound.musicNotes).toBe(0)
    expect(notes).toHaveLength(initial)
    sound.update(player, false, 0)
    expect(output.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(0)
    audio.advance(90.3)
    sound.update(player, false, .3)
    expect(sound.musicNotes).toBeGreaterThan(0)
    expect(sound.musicNotes).toBeLessThan(8)
    expect(rooms).toHaveLength(1)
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
  it.each(['opening', 'ensemble'])('%s 跳过时已响声部淡出 25ms，未响声部立即撤回', scene => {
    const { sound, audio, oscillators, gains } = audioFixture()
    if (scene === 'opening') sound.opening(0)
    else sound.perform(true)
    audio.advance(2)
    const active = oscillators.filter(voice => voice.onended && voice.start.mock.calls[0][0] < 2)
    const future = oscillators.filter(voice => voice.start.mock.calls[0][0] > 2)
    expect(active.length).toBeGreaterThan(0)
    expect(future.length).toBeGreaterThan(0)
    sound.end()
    expect(gains[3].gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 2.025)
    expect(future.every(voice => !voice.onended && voice.disconnect.mock.calls.length === 1)).toBe(true)
    audio.advance(2.024)
    expect(active.every(voice => voice.stop.mock.lastCall?.[0] === 2.025 && !!voice.onended)).toBe(true)
    expect(gains[3].disconnect).not.toHaveBeenCalled()
    audio.advance(2.025)
    expect(active.every(voice => !voice.onended && voice.disconnect.mock.calls.length === 1)).toBe(true)
    expect(gains[3].disconnect).toHaveBeenCalledOnce()
  })

  it.each([true, false])('俯冲暂停、手账与后台只淡出环境总线，快速返回 %s', fast => {
    const { sound, audio, player, gains, journey, buffers } = audioFixture()
    player.mode = 'glide'
    player.speed = 24
    sound.update(player, false, 0)
    const ambient = gains[2], streams = buffers.filter(source => !source.stop.mock.calls.length)
    expect(streams).toHaveLength(3)
    expect(gains.filter(node => node.outputs.includes(ambient))).toHaveLength(3)
    expect(ambient.outputs).toContain(gains[0])
    audio.advance(1.2)
    sound.update(player, true, .2)
    sound.update(player, true, .3)
    expect(ambient.gain.setTargetAtTime).toHaveBeenCalledOnce()
    expect(ambient.gain.setTargetAtTime).toHaveBeenCalledWith(0, 1.2, .025)
    audio.advance(1.5)
    sound.update(player, false, .5)
    expect(ambient.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 1.5, .025)
    sound.background()
    expect(ambient.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 1.5, .005)
    expect(audio.suspend).not.toHaveBeenCalled()
    if (fast) sound.unlock(journey)
    audio.advance(1.526)
    expect(audio.suspend).toHaveBeenCalledTimes(fast ? 0 : 1)
    expect(streams.every(source => !source.onended && source.disconnect.mock.calls.length === 1)).toBe(true)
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
