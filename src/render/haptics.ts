/**
 * Tasteful vibration driven off sim events. The event → pattern mapping is a
 * pure function (`hapticForEvent`) so it can be exhaustively unit-tested, and
 * the runtime side (`createHaptics`) takes an injected driver so tests can run
 * with no native platform and assert exactly what would fire. Every real call
 * is native-guarded by the driver, so web/desktop is a silent no-op.
 */

import type { EntityId, SimEvent } from '../game/types'
import type { GameSettings } from '../app/settings'

export type HapticStyle = 'light' | 'medium' | 'heavy'

export interface HapticCmd {
  /** Debounce bucket — bursts of the same key collapse to one buzz. */
  key: string
  style: HapticStyle
  /** Optional extra buzz (ms) for distinct patterns (explosion/shatter/stun). */
  vibrateMs?: number
}

/** Who the local player is, so "you got hit" can hit harder than "you hit". */
export interface HapticSelf {
  id: EntityId
}

/**
 * Map one sim event to a haptic pulse, or null to stay silent. Only REAL event
 * types from game/types.ts are handled; everything else (doorToggle, use,
 * noise, runOver, pickup-by-others) is intentionally ignored to keep it tasteful.
 */
export const hapticForEvent = (ev: SimEvent, self?: HapticSelf): HapticCmd | null => {
  switch (ev.type) {
    case 'hit': {
      if (ev.amount <= 0) return null // door-nudge / zero-damage taps don't buzz
      const mine = self != null && ev.targetId === self.id
      // Getting hit is heavier than landing one; big hits ramp up.
      if (mine) return { key: 'hurt', style: ev.amount >= 20 ? 'heavy' : 'medium' }
      return { key: 'hit', style: ev.amount >= 20 ? 'medium' : 'light' }
    }
    case 'death': {
      const mine = self != null && ev.entityId === self.id
      return mine
        ? { key: 'death-self', style: 'heavy', vibrateMs: 120 }
        : { key: 'death', style: 'medium' }
    }
    case 'explosion':
      return { key: 'explosion', style: 'heavy', vibrateMs: 70 }
    case 'shatter':
      return { key: 'shatter', style: 'heavy', vibrateMs: 40 }
    case 'shock':
      return { key: 'shock', style: 'medium', vibrateMs: 30 }
    case 'pickup':
      // Only my own pickups buzz.
      return self != null && ev.byId === self.id ? { key: 'pickup', style: 'light' } : null
    case 'modPickup':
      // Grabbing a weapon mod is a bigger moment than a plain pickup — a firmer
      // buzz, but only for the player who grabbed it.
      return self != null && ev.byId === self.id ? { key: 'modPickup', style: 'medium', vibrateMs: 45 } : null
    case 'missionComplete':
      return { key: 'mission', style: 'medium', vibrateMs: 90 }
    case 'stationAlert':
      // The station just turned on you — the hardest buzz in the game, longer
      // than a death, because it is the moment the level changes character.
      return { key: 'stationAlert', style: 'heavy', vibrateMs: 200 }
    case 'floorChange':
      return { key: 'floor', style: 'light' }
    case 'roll':
      // Only my own roll buzzes — a light tap on the dodge's kick-off.
      return self != null && ev.entityId === self.id ? { key: 'roll', style: 'light' } : null
    case 'burnDoused':
      // Smothering your own burn earns a firmer confirmation than the roll's tap.
      return self != null && ev.entityId === self.id ? { key: 'burnDoused', style: 'medium', vibrateMs: 35 } : null
    case 'steam':
      // Fire just boiled the water off YOU: no harm done, but the next flame takes.
      return self != null && ev.entityId === self.id ? { key: 'steam', style: 'light' } : null
    default:
      return null
  }
}

const STEPS: readonly HapticStyle[] = ['light', 'medium', 'heavy']

/** The same pulse for something past the edge of the picture (nearness.ts): each third
 * of a screen takes a step off it, until there is nothing left to feel. */
export const soften = (cmd: HapticCmd, near: number): HapticCmd | null => {
  if (near >= 1) return cmd
  const style = STEPS[STEPS.indexOf(cmd.style) - Math.ceil((1 - near) * STEPS.length)]
  return style ? { ...cmd, style, ...(cmd.vibrateMs ? { vibrateMs: cmd.vibrateMs * near } : {}) } : null
}

/** The side-effecting surface — real impl wraps @capacitor/haptics; tests pass
 * a spy. `isNative` gates EVERY buzz so non-phone platforms never call in. */
export interface HapticDriver {
  isNative(): boolean
  impact(cmd: HapticCmd, intensity: number): void
  now(): number
}

/** Min ms between any two buzzes so an event storm can't machine-gun the motor. */
const GLOBAL_GAP_MS = 55
/** Min ms between two buzzes sharing a key (e.g. rapid-fire hits). */
const KEY_GAP_MS = 90

const STYLE_WEIGHT: Record<HapticStyle, number> = { light: 0, medium: 1000, heavy: 2000 }
const weight = (cmd: HapticCmd): number => STYLE_WEIGHT[cmd.style] + (cmd.vibrateMs ?? 0)

export interface Haptics {
  /** Feed the events of the ticks since the last call, like Sound.handle. One
   * buzz fits in GLOBAL_GAP_MS, so the heaviest of them gets it. `felt`: how much of
   * each reaches this screen, 0..1. */
  handle(events: readonly SimEvent[], self?: HapticSelf, felt?: (ev: SimEvent) => number): void
  /** The hardest hit there is, for somebody choosing how hard that should be. */
  tryOut(): void
}

export const HARDEST: HapticCmd = { key: 'try', style: 'heavy' }

/**
 * Wire the pure mapping + debounce to a driver. No native/settings work happens
 * unless a buzz actually clears the guards, so this is cheap on every platform.
 */
export const createHaptics = (driver: HapticDriver, getSettings: () => GameSettings): Haptics => {
  let lastAny = -Infinity
  const lastByKey = new Map<string, number>()

  const fire = (cmd: HapticCmd): void => {
    const settings = getSettings()
    if (!settings.hapticsEnabled || settings.hapticsIntensity <= 0) return
    if (!driver.isNative()) return
    const t = driver.now()
    if (t - lastAny < GLOBAL_GAP_MS) return
    if (t - (lastByKey.get(cmd.key) ?? -Infinity) < KEY_GAP_MS) return
    lastAny = t
    lastByKey.set(cmd.key, t)
    driver.impact(cmd, settings.hapticsIntensity)
  }

  return {
    handle(events, self, felt = () => 1): void {
      const cmds = events.flatMap((ev) => {
        const cmd = hapticForEvent(ev, self)
        return (cmd && soften(cmd, felt(ev))) ?? []
      })
      for (const cmd of cmds.sort((a, b) => weight(b) - weight(a))) fire(cmd)
    },
    tryOut: () => fire(HARDEST),
  }
}
