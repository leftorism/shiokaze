import { vi } from 'vitest'

// Only the Web Audio backend is simulated. Both suites use the production mixer.
export function createAudioBackend() {
  const param = () => ({
    value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn<(level: number, at: number) => void>(), setTargetAtTime: vi.fn<(level: number, at: number, fade: number) => void>(),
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
    ...node(), loop: false, frequency: param(), detune: param(), onended: null as (() => void) | null,
    start: vi.fn<(at: number) => void>(), stop: vi.fn<(at?: number) => void>(),
  })
  const oscillators: ReturnType<typeof source>[] = [], buffers: ReturnType<typeof source>[] = []
  const gains: ReturnType<typeof gain>[] = [], rooms: ReturnType<typeof node>[] = [], notes: ReturnType<typeof node>[] = []
  const limiter = { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }
  const filter = () => ({ ...node(), gain: param(), frequency: param(), Q: param() })
  const filters: ReturnType<typeof filter>[] = []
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
    createDynamicsCompressor() { return limiter }
    createChannelSplitter = node
    sample = 0
    createAnalyser() {
      return { ...node(), fftSize: 0, getFloatTimeDomainData: (data: Float32Array) => data.fill(this.sample) }
    }
    createBiquadFilter() {
      const result = filter()
      filters.push(result)
      return result
    }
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
  return { Audio, get audio() { return audio }, gains, oscillators, buffers, notes, rooms, filters, limiter }
}
