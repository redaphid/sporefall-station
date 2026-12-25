// Lifesteal on the hp bar: how much of the bar to paint as freshly stolen, and
// how brightly to light it, each frame. Pure; healFlash.ts puts it on the page.
//
// One number drives both, in hp: `shown` climbs to the hp stolen in the last
// moment and settles back to nothing. The sliver is that many hp wide and the
// glow is its strength, so a hit that heals five times as much flashes bigger
// because it IS bigger, and a volley swells as each body pays in.
//
// Why it cannot strobe: heals can land every tick, but once the light has begun
// to fall it may not climb again until MIN_FLASH_TICKS after its last climb
// began. That caps it at two flashes a second whatever the gun does.

import type { TickEvents } from '../app/eventLog'
import type { RenderView } from '../app/session'
import { SIM_RATE } from '../game/types'

export interface HealFlashLook {
  /** Hp at the top of the bar to paint as just stolen; 0 = none. */
  hp: number
  /** 0..1 strength of the light. */
  glow: number
}

/** How long a heal holds at full strength before it settles (0.4 s). Longer than
 * a round takes to cross a crowd, so the bodies of one pierce add up. */
const HOLD_TICKS = 12
/** Fewest ticks between the starts of two flashes: 2 a second, under the
 * 3 a second that can hurt a photosensitive player. */
const MIN_FLASH_TICKS = SIM_RATE / 2
/** Share of the remaining distance covered each tick, climbing and settling:
 * lit within 3 ticks, gone about half a second after the hold. */
const ATTACK = 0.6
const SETTLE = 0.2
/** Hp close enough to call arrived. */
const SNAP_HP = 0.15
/** Share of the whole bar that lights it to 63%; 1 hp of 120 is a glimmer (0.15),
 * a plain hit 0.4, a frost crack 0.9. */
const GLOW_SHARE = 0.05

const DARK: HealFlashLook = { hp: 0, glow: 0 }

interface Pulse {
  tick: number
  runEpoch: number
  heals: { hp: number; until: number }[]
  shown: number
  /** The light is falling, or was never lit. */
  settling: boolean
  /** Tick the last climb from settling began. */
  litAt: number
}

const dark = (tick: number, runEpoch: number): Pulse => ({
  tick, runEpoch, heals: [], shown: 0, settling: true, litAt: -Infinity,
})

const step = (p: Pulse): void => {
  p.tick++
  p.heals = p.heals.filter((h) => h.until > p.tick)
  const want = p.heals.reduce((n, h) => n + h.hp, 0)
  if (want > p.shown) {
    if (p.settling && p.tick - p.litAt < MIN_FLASH_TICKS) return // hold, do not flicker
    if (p.settling) p.litAt = p.tick
    p.settling = false
    p.shown += (want - p.shown) * ATTACK
  } else if (want < p.shown) {
    p.settling = true
    p.shown += (want - p.shown) * SETTLE
  }
  if (Math.abs(want - p.shown) < SNAP_HP) p.shown = want
}

/** The log entries not handed out before, each once. By identity, not tick: a
 * client drawing two frames on one tick can log an entry on the second, stamped
 * with a tick this reader has already been through. An entry the log has let go
 * of is older than any still in it. */
const createFreshEntries = (): ((log: readonly TickEvents[]) => readonly TickEvents[]) => {
  let last: TickEvents | undefined
  return (log) => {
    const fresh = last ? log.slice(log.lastIndexOf(last) + 1) : log.slice()
    last = log.at(-1) ?? last
    return fresh
  }
}

const stolenBy = (id: number | undefined, entries: readonly TickEvents[]): number => {
  let hp = 0
  for (const { events } of entries)
    for (const ev of events) if (ev.type === 'lifesteal' && ev.entityId === id) hp += ev.amount
  return hp
}

export const createHealFlash = (): {
  update(view: Pick<RenderView, 'self' | 'tick' | 'runEpoch' | 'eventLog'>): HealFlashLook
} => {
  let pulse: Pulse | undefined
  const fresh = createFreshEntries()

  return {
    update({ self, tick, runEpoch, eventLog }) {
      const stolen = stolenBy(self?.id, fresh(eventLog ?? []))
      if (!self?.health || self.dead || self.playerCtl?.downed) {
        pulse = undefined
        return DARK
      }
      if (!pulse || pulse.runEpoch !== runEpoch || tick < pulse.tick || tick - pulse.tick > SIM_RATE)
        pulse = dark(tick - 1, runEpoch)
      if (stolen > 0) pulse.heals.push({ hp: stolen, until: pulse.tick + 1 + HOLD_TICKS })
      while (pulse.tick < tick) step(pulse)
      const { hp, max } = self.health
      return {
        hp: Math.max(0, Math.min(pulse.shown, hp)),
        glow: 1 - Math.exp(-pulse.shown / max / GLOW_SHARE),
      }
    },
  }
}
