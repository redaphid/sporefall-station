import type { SimEvent } from '../game/types'
import { AT_YOUR_EAR, evenOut, type Heard } from './hearing'

/** What nobody would hear is not played. */
const FAINTEST = 0.01

/** A browser lets a page be heard from a press on. For a finger that is the moment it
 * lifts, not the moment it lands; Safari wants the asking done right there. */
const PRESSES = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const
/** Asked at one press and still silent at another, this long after: it is stuck. */
const STUCK_MS = 1000
/** New ones made in one silence. During a call none of them will play. */
const TRIES = 3
/** How often the sounds themselves ask. */
const ASK_MS = 1000

/**
 * Zero-asset WebAudio synth: every effect is an oscillator/noise envelope.
 *
 * It falls silent without being told: before the first press (autoplay policy), and on an
 * iPhone after a call, a lock or a look at another app ('interrupted', until somebody
 * asks). Every press and every return to the page wake it. While it is not running nothing
 * is put on it: its clock stands still, and all of it would sound at once on waking.
 */
export class Sound {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private lastPlayed = new Map<string, { at: number; vol: number }>()

  /** When a press first asked in vain, and when a sound last did. */
  private pressed: number | undefined
  private asked = -Infinity
  private tries = 0

  constructor() {
    // For good, and before anybody who keeps a press to themselves.
    for (const type of PRESSES) window.addEventListener(type, this.press, { capture: true, passive: true })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return
      this.afresh()
      if (this.ctx) this.wake(this.ctx)
    })
  }

  /** It plays, or there is a new reason to believe that it will. */
  private afresh(): void {
    this.pressed = undefined
    this.tries = 0
  }

  private readonly press = (): void => {
    if (this.ctx?.state === 'running') return
    const now = performance.now()
    this.pressed ??= now
    if (this.ctx && now - this.pressed > STUCK_MS && this.tries++ < TRIES) {
      // Some iPhones never wake one up again. A new one, made at a press, plays.
      this.ctx.close().catch(() => {})
      this.ctx = null
      this.pressed = now
    }
    const ctx = this.open()
    if (ctx) this.wake(ctx)
  }

  private open(): AudioContext | null {
    if (this.ctx) return this.ctx
    try {
      const ctx = new AudioContext()
      this.master = ctx.createGain()
      this.master.gain.value = 0.35
      this.master.connect(ctx.destination)
      return (this.ctx = ctx)
    } catch {
      return null
    }
  }

  private wake(ctx: AudioContext): void {
    if (ctx.state !== 'running') ctx.resume().catch(() => {}) // not now: at the next press
  }

  /** What a sound can be put on. */
  private ensure(): AudioContext | null {
    const ctx = this.open()
    if (!ctx) return null
    if (ctx.state === 'running') {
      this.afresh()
      return ctx
    }
    const now = performance.now()
    if (now - this.asked > ASK_MS) {
      this.asked = now
      this.wake(ctx)
    }
    return null
  }

  /** `hear`: how each of them reaches this screen (hearing.ts). Of several of a kind in
   * one call the loudest is played. */
  handle(events: readonly SimEvent[], hear: (ev: SimEvent) => Heard = () => AT_YOUR_EAR): void {
    const heard = events.map((ev) => [ev, hear(ev)] as const).filter(([, h]) => h.vol > FAINTEST)
    for (const [ev, h] of heard.sort(([, a], [, b]) => b.vol - a.vol)) {
      switch (ev.type) {
        case 'hit':
          this.blip('hit', 160, 90, 0.06, 'square', 0.5, h)
          break
        case 'death':
          this.sweep('death', 220, 40, 0.25, h)
          break
        case 'pickup':
          this.blip('pickup', 660, 990, 0.09, 'sine', 0.6, h)
          break
        case 'modPickup':
          // A brighter two-step chirp than a plain pickup — "you upgraded your gun".
          this.blip('modPickup', 880, 1320, 0.14, 'triangle', 0.7, h)
          break
        case 'doorToggle':
          this.blip('door', 120, 80, 0.08, 'triangle', 0.7, h)
          break
        case 'pickStart':
          // Soft tumbler click — "the pick is in, hold still".
          this.blip('pick', 880, 440, 0.05, 'square', 0.35, h)
          break
        case 'pickCancel':
          // Low dud thunk — the channel broke, distinct from any success sound.
          this.blip('pickfail', 140, 60, 0.12, 'sawtooth', 0.5, h)
          break
        case 'doorBreach':
          // Splintering crack on top of the blast's boom.
          this.blip('breach', 500, 90, 0.18, 'sawtooth', 0.8, h)
          break
        case 'explosion':
          this.noise('boom', 0.35, 0.9, h)
          break
        case 'missionComplete':
          this.jingle()
          break
        case 'stationAlert':
          // The loudest cue in the game: the station has noticed. A three-cycle
          // two-tone wail under the completion jingle — unmistakably an alarm,
          // and clearly not a reward sound.
          this.klaxon()
          break
        case 'windup':
          // A snort and a scrape: the brute is about to charge, on screen or off.
          this.noise('windup', 0.3, 0.6, h)
          break
        case 'noise':
          this.blip('crack', 300, 150, 0.12, 'sawtooth', 0.4, h)
          break
        case 'floorChange':
          this.jingle(1.25)
          break
        case 'burnDoused':
          // A short falling hiss — steam off a smothered burn.
          this.noise('douse', 0.12, 0.35, h)
          break
        case 'steam':
          // A longer, brighter hiss: a whole soaking boiling off at once. Quiet on
          // purpose, since a high-passed burst carries far more than a low one.
          this.noise('steam', 0.4, 0.1, h, 'highpass', 2500)
          break
      }
    }
  }

  /** A friend is back on their feet: soft and rising, under everything else. */
  revived(): void {
    this.blip('revived', 523, 784, 0.3, 'sine', 0.45)
  }

  /** Rate-limit each effect key so event bursts don't stack into noise. A near one does
   * not wait for the echo of one far off. */
  private gate(key: string, minGapMs = 60, vol = 1): boolean {
    const now = performance.now()
    const last = this.lastPlayed.get(key)
    if (last && now - last.at < minGapMs && vol <= last.vol * 2) return false
    this.lastPlayed.set(key, { at: now, vol })
    return true
  }

  /** Where a sound goes in, and how loud, for it to come out from over there. A browser
   * that cannot turn a sound to a side plays it in the middle. */
  private from(ctx: AudioContext, { vol, pan, cut }: Heard): { to: AudioNode; loud: number } {
    let to: AudioNode = this.master!
    let loud = vol
    if (pan && typeof ctx.createStereoPanner === 'function') {
      const side = ctx.createStereoPanner()
      side.pan.value = pan
      side.connect(to)
      to = side
      loud *= evenOut(pan)
    }
    if (cut < Infinity) {
      const walls = ctx.createBiquadFilter()
      walls.type = 'lowpass'
      walls.frequency.value = cut
      walls.connect(to)
      to = walls
    }
    return { to, loud }
  }

  private blip(key: string, high: number, low: number, dur: number, type: OscillatorType, vol: number, h = AT_YOUR_EAR): void {
    const ctx = this.ensure()
    if (!ctx || !this.gate(key, 60, h.vol)) return
    const { to, loud } = this.from(ctx, h)
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(high, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, low), ctx.currentTime + dur)
    gain.gain.setValueAtTime(vol * loud, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001 * loud, ctx.currentTime + dur)
    osc.connect(gain).connect(to)
    osc.start()
    osc.stop(ctx.currentTime + dur)
  }

  private sweep(key: string, from: number, to: number, dur: number, h: Heard): void {
    this.blip(key, from, to, dur, 'sawtooth', 0.5, h)
  }

  private noise(key: string, dur: number, vol: number, h: Heard, cut: BiquadFilterType = 'lowpass', freq = 400): void {
    const ctx = this.ensure()
    if (!ctx || !this.gate(key, 150, h.vol)) return
    const { to, loud } = this.from(ctx, h)
    const buffer = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length)
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(vol * loud, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001 * loud, ctx.currentTime + dur)
    const filter = ctx.createBiquadFilter()
    filter.type = cut
    filter.frequency.value = freq
    src.connect(filter).connect(gain).connect(to)
    src.start()
  }

  private jingle(mult = 1): void {
    const ctx = this.ensure()
    if (!ctx || !this.gate('jingle', 500)) return
    const notes = [523, 659, 784, 1047]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.value = freq * mult
      const t = ctx.currentTime + i * 0.09
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.4, t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25)
      osc.connect(gain).connect(this.master!)
      osc.start(t)
      osc.stop(t + 0.3)
    })
  }

  /**
   * STATION ALERT klaxon: three cycles of a two-tone wail (a rising-then-falling
   * sawtooth), scheduled ahead on the audio clock so it rides over whatever else
   * is firing on the same tick. Sawtooth and the slow ~0.45s sweep are what make
   * it read as an industrial alarm rather than a game jingle.
   */
  private klaxon(): void {
    const ctx = this.ensure()
    if (!ctx || !this.gate('klaxon', 2000)) return
    const CYCLE = 0.45
    for (let i = 0; i < 3; i++) {
      const t = ctx.currentTime + i * CYCLE
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(320, t)
      osc.frequency.linearRampToValueAtTime(620, t + CYCLE * 0.45)
      osc.frequency.linearRampToValueAtTime(320, t + CYCLE * 0.9)
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.5, t + 0.05)
      gain.gain.setValueAtTime(0.5, t + CYCLE * 0.7)
      gain.gain.exponentialRampToValueAtTime(0.001, t + CYCLE * 0.95)
      osc.connect(gain).connect(this.master!)
      osc.start(t)
      osc.stop(t + CYCLE)
    }
  }
}
