// One picture, four hands, one bang. "That was me," says Odile. "No, me," says Bram, and
// by then it is the second bang.
//
// So a controller hums for the one who holds it, and only for them: what hits their own
// body, what goes off next to it, what they pick up, and the fall. What lands on a friend
// or on the far wall is somebody else's news. The words for it are the phone's
// (haptics.ts), and so are the switch and the strength.

import type { GameSettings } from '../app/settings'
import type { RenderView } from '../app/session'
import type { SimEvent } from '../game/types'
import { motorOf, type Motor, type PadInHand } from '../input/padsInHand'
import { readMenuPad } from '../ui/gamepadMenu'
import { HARDEST, hapticForEvent, soften, type HapticCmd, type HapticStyle } from './haptics'

/** Past the edge of a blast, in tiles: this far it is felt whole, and from there on less
 * and less, until at the second it is only a sound. */
const BESIDE = 2
const FAR = 10

interface Body {
  id: number
  pos: { x: number; y: number }
}

/** How much of an event is for this body's hands, 0..1. `apart`: two places on two storeys. */
export const feltInHand =
  (me: Body, apart: (ax: number, bx: number) => boolean = () => false) =>
  (ev: SimEvent): number => {
    if (ev.type === 'hit' || ev.type === 'shock') return ev.targetId === me.id ? 1 : 0
    if (ev.type === 'death') return ev.entityId === me.id ? 1 : 0
    if (ev.type !== 'explosion' && ev.type !== 'shatter') return 1 // the phone's list asks whose it is
    if (apart(ev.x, me.pos.x)) return 0
    const off = Math.hypot(ev.x - me.pos.x, ev.y - me.pos.y) - ('radius' in ev ? ev.radius : 0)
    return off < FAR ? Math.min(1, (FAR - off) / (FAR - BESIDE)) : 0 // no number is no place
  }

interface Play {
  strong: number
  weak: number
  ms: number
}

/** The heavy motor sits in the left grip and the light one in the right. */
const PLAY: Record<HapticStyle, Play> = {
  light: { strong: 0, weak: 0.4, ms: 60 },
  medium: { strong: 0.4, weak: 0.6, ms: 110 },
  heavy: { strong: 0.9, weak: 0.8, ms: 170 },
}

const played = ({ style, vibrateMs = 0 }: HapticCmd): Play => ({ ...PLAY[style], ms: Math.round(PLAY[style].ms + vibrateMs) })

/** Harder first, and of two as hard the longer. */
const above = (a: Play, b: Play): number => a.strong + a.weak - (b.strong + b.weak) || a.ms - b.ms

/** One controller. A motor plays one thing at a time and the last one asked for wins, so
 * a scratch would cut a blast short. Only what is more than the hum that is on takes
 * over; the rest was felt in it. */
class Hum {
  private until = -Infinity
  private on: Play = PLAY.light

  constructor(
    public motor: Motor,
    private readonly now: () => number,
  ) {}

  play(cmds: readonly HapticCmd[], intensity: number): void {
    const most = cmds.map(played).sort(above).at(-1)
    const t = this.now()
    if (!most || (t < this.until && above(most, this.on) <= 0)) return
    this.on = most
    this.until = t + most.ms
    this.ask((m) => m.playEffect('dual-rumble', { duration: most.ms, strongMagnitude: most.strong * intensity, weakMagnitude: most.weak * intensity }))
  }

  stop(): void {
    if (this.now() < this.until) this.ask((m) => m.reset?.())
  }

  /** Not every motor knows this effect, and one just unplugged knows none. A game
   * without a hum is still a game. */
  private ask(what: (m: Motor) => unknown): void {
    try {
      void Promise.resolve(what(this.motor)).catch(() => {})
    } catch {
      // as above
    }
  }
}

export interface PadHaptics {
  /** Every frame: the controllers that hum now. One that is not among them any more is
   * stilled at once. `over`: the run is. Its last blow is still felt, and rings out;
   * what goes on behind the last screen is not. */
  hold(pads: readonly PadInHand[], over?: boolean): void
  /** The events of the ticks since the last call, to whom they happened. */
  handle(view: Pick<RenderView, 'entities' | 'events'>, apart?: (ax: number, bx: number) => boolean): void
  /** This player's hands feel it already, so the phone on the table need not. */
  holds(slot: number | undefined): boolean
  /** Somebody is choosing how strong it should be: the hardest hit there is, on the
   * controller they choose with, or, with a finger or a mouse, on every one there is.
   * True: it was a controller, and the phone need not join in. */
  tryOut(pads: readonly (Gamepad | null)[]): boolean
}

export const createPadHaptics = (getSettings: () => GameSettings, now: () => number = () => performance.now()): PadHaptics => {
  let held: readonly PadInHand[] = []
  const hums = new Map<number, Hum>()
  let wasOver = false
  return {
    hold(inHand, over = false) {
      const pads = over && wasOver ? [] : inHand
      wasOver = over
      held = pads
      for (const [pad, hum] of hums) {
        if (pads.some((p) => p.pad === pad)) continue
        if (!over) hum.stop()
        hums.delete(pad)
      }
      for (const { pad, motor } of pads) {
        const hum = hums.get(pad)
        if (hum) hum.motor = motor
        else hums.set(pad, new Hum(motor, now))
      }
    },
    handle(view, apart) {
      const { hapticsEnabled, hapticsIntensity } = getSettings()
      if (!hapticsEnabled || hapticsIntensity <= 0 || view.events.length === 0) return
      for (const { pad, slot } of held) {
        const me = view.entities.find((e) => e.playerCtl?.playerId === slot)
        if (!me) continue
        const felt = feltInHand(me, apart)
        const cmds = view.events.flatMap((ev) => {
          const cmd = hapticForEvent(ev, me)
          return (cmd && soften(cmd, felt(ev))) ?? []
        })
        hums.get(pad)!.play(cmds, hapticsIntensity)
      }
    },
    holds: (slot) => held.some((p) => p.slot === slot),
    tryOut(pads) {
      const { hapticsEnabled, hapticsIntensity } = getSettings()
      const there = pads.flatMap((p) => (p?.connected ? [p] : []))
      const chosenWith = there.filter((p) => Object.values(readMenuPad(p)).some(Boolean))
      if (hapticsEnabled && hapticsIntensity > 0)
        for (const p of chosenWith.length > 0 ? chosenWith : there) {
          const motor = motorOf(p)
          if (motor) new Hum(motor, now).play([HARDEST], hapticsIntensity)
        }
      return chosenWith.length > 0
    },
  }
}
