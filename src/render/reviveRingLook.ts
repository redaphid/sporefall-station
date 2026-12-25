// How the ring round a downed player looks, as plain marks: arcs, dots and
// lines, in world pixels about the middle of the body. Two painters draw them:
// reviveRingLayer.ts in the world, ui/reviveDial.ts on the downed player's own
// screen, where the overlay hides the world.
//
// Each meaning has a shape and a motion of its own, so it reads with no colour
// at all (the look test takes the colour away and checks):
//   helped : one thick band filling clockwise, arrows climbing.
//   waking : ten separate pips lighting one by one, one slow arrow.
//   dying  : a band burning away like a fuse, a heartbeat closing in, a "!".

import { DOWNED_COLOR_INT } from './playerIdentity'
import type { ReviveBeat, ReviveRing } from './reviveRing'

/** Positions are px from the body's middle, y down. */
export type Mark =
  /** `from` and `to` are turns, clockwise from the top. */
  | { kind: 'arc'; x?: number; y?: number; r: number; from: number; to: number; width: number; color: number; alpha: number }
  | { kind: 'dot'; x: number; y: number; r: number; color: number; alpha: number }
  | { kind: 'line'; points: readonly (readonly [number, number])[]; width: number; color: number; alpha: number }

/** A body is about 14 x 45 px. The ring clears it from hair to feet, and the
 * marker under the feet too, which is why its middle sits a little low. */
export const RING_R = 31
export const FEET_BELOW_MIDDLE = 20

const INK = 0x000000
const LIFE = 0x6dff8a
const CALM = 0xe8f4f8
const ALARM = DOWNED_COLOR_INT
const HOT = 0xffc2bd
const WHITE = 0xffffff

export const PIPS = 10

/** Where the sign goes: over the ring, or inside it when there is no body. */
export interface SignAt {
  y: number
  scale: number
}
export const OVER_THE_HEAD: SignAt = { y: -RING_R - 20, scale: 1 }
export const INSIDE: SignAt = { y: 0, scale: 1.7 }
const UNDER_THE_FEET: SignAt = { y: RING_R + 20, scale: 1 }

/** The part of the picture somebody else fills: their body and their marker. */
export interface Body {
  left: number
  right: number
  top: number
  bottom: number
}
/** A player whose feet are this far from the downed one's, px. */
export const bodyAt = (dx: number, dy: number): Body => ({ left: dx - 9, right: dx + 9, top: FEET_BELOW_MIDDLE + dy - 48, bottom: FEET_BELOW_MIDDLE + dy + 7 })

const inside = (b: Body, x: number, y: number, pad = 0): boolean => x > b.left - pad && x < b.right + pad && y > b.top - pad && y < b.bottom + pad

/** Over the ring, unless somebody is standing there. */
export const signClearOf = (bodies: readonly Body[]): SignAt => (bodies.some((b) => inside(b, 0, OVER_THE_HEAD.y, 10)) ? UNDER_THE_FEET : OVER_THE_HEAD)

/** How much of a band shows through the player it passes behind. */
const BEHIND = 0.25
const SLICES = 180

/** Dim every band where it crosses a body, as if it ran round behind them. The
 * layer itself has to stay on top (worldLayers.ts), so this is what keeps it
 * off the helper's face. */
export const passBehind = (marks: readonly Mark[], bodies: readonly Body[]): Mark[] => {
  const near = bodies.filter((b) => b.left < RING_R * 2 && b.right > -RING_R * 2 && b.top < RING_R * 2 && b.bottom > -RING_R * 2)
  if (near.length === 0) return [...marks]
  return marks.flatMap((m) => {
    if (m.kind !== 'arc') return [m]
    const n = Math.max(1, Math.ceil((m.to - m.from) * SLICES))
    const at = (i: number): number => m.from + ((m.to - m.from) * i) / n
    const hidden = (i: number): boolean => {
      const a = at(i + 0.5) * Math.PI * 2
      return near.some((b) => inside(b, (m.x ?? 0) + Math.sin(a) * m.r, (m.y ?? 0) - Math.cos(a) * m.r))
    }
    const runs: Mark[] = []
    for (let i = 0, start = 0; i < n; i++) {
      if (i + 1 < n && hidden(i + 1) === hidden(i)) continue
      runs.push({ ...m, from: at(start), to: at(i + 1), alpha: m.alpha * (hidden(i) ? BEHIND : 1) })
      start = i + 1
    }
    return runs
  })
}

const arc = (r: number, from: number, to: number, width: number, color: number, alpha: number): Mark => ({ kind: 'arc', r, from, to, width, color, alpha })
/** The dark groove a gauge runs in, so it does not depend on the floor behind it.
 * With no amount there is no groove either: an empty gauge would say "none left". */
const track = (amount: number | undefined, r = RING_R): Mark[] => (amount === undefined ? [] : [arc(r, 0, 1, 9, INK, 0.5)])
const easeOut = (u: number): number => 1 - (1 - u) * (1 - u)

/** A dark twin under each mark that has no groove of its own. */
const inked = (marks: readonly Mark[], over = 1.5): Mark[] => [
  ...marks.map((m): Mark => (m.kind === 'dot' ? { ...m, r: m.r + over, color: INK, alpha: m.alpha * 0.6 } : { ...m, width: m.width + 2 * over, color: INK, alpha: m.alpha * 0.6 })),
  ...marks,
]

const arrow = (y: number, size: number, width: number, color: number, alpha: number): Mark => ({
  kind: 'line',
  points: [
    [-size, y + size * 0.6],
    [0, y - size * 0.4],
    [size, y + size * 0.6],
  ],
  width,
  color,
  alpha,
})

const helped = (amount: number | undefined, t: number, sign: SignAt): Mark[] => {
  const climb = (t % 18) / 18
  const step = 8 * sign.scale
  const size = 6 * sign.scale
  return [
    ...track(amount),
    ...(amount ? [arc(RING_R, 0, amount, 6, LIFE, 1)] : []),
    ...inked([
      arrow(sign.y + step / 2 - climb * step, size, 3 * sign.scale, LIFE, 1 - climb * 0.3),
      arrow(sign.y + step * 1.5 - climb * step, size, 3 * sign.scale, LIFE, 0.2 + climb * 0.8),
    ]),
  ]
}

const waking = (amount: number | undefined, t: number, sign: SignAt): Mark[] => {
  const lit = (amount ?? 0) * PIPS
  const pips = Array.from({ length: PIPS }, (_, i): Mark => {
    const a = (i / PIPS) * Math.PI * 2
    const on = Math.min(1, Math.max(0, lit - i))
    const at = { x: Math.sin(a) * RING_R, y: -Math.cos(a) * RING_R }
    return { kind: 'dot', ...at, r: 2 + 2 * on, color: CALM, alpha: on > 0 ? 1 : 0.5 }
  })
  const bob = Math.sin((t / 60) * Math.PI * 2) * 1.5 * sign.scale
  return [...track(amount), ...(amount === undefined ? [] : pips), ...inked([arrow(sign.y + 2 + bob, 5 * sign.scale, 2.25 * sign.scale, CALM, 0.9)])]
}

/** Ticks between heartbeats: faster as the time goes. */
const pulseOf = (left: number | undefined): number => (left === undefined || left > 2 / 3 ? 30 : left > 1 / 3 ? 20 : 12)

const dying = (left: number | undefined, t: number, sign: SignAt): Mark[] => {
  const period = pulseOf(left)
  const p = (t % period) / period
  const thump = Math.max(0, 1 - p * 3)
  const r = RING_R + thump * 2.5
  const s = sign.scale * (1 + thump * 0.25)
  const color = thump > 0.5 ? HOT : ALARM
  return [
    ...track(left, r),
    arc(RING_R + 14 * (1 - p), 0, 1, 2, ALARM, p * 0.8),
    ...(left ? [arc(r, 1 - left, 1, 6, color, 1)] : []),
    ...inked([
      { kind: 'line', points: [[0, sign.y - 7 * s], [0, sign.y + 1.5 * s]], width: 4.5 * s, color, alpha: 1 },
      { kind: 'dot', x: 0, y: sign.y + 6.5 * s, r: 2.4 * s, color, alpha: 1 },
    ]),
  ]
}

const LOOK = { helped, waking, dying }

/** The ring at view time `t` (ticks). */
export const ringMarks = ({ fate, amount }: Pick<ReviveRing, 'fate' | 'amount'>, t: number, sign: SignAt = OVER_THE_HEAD): Mark[] => LOOK[fate](amount, t, sign)

/** The ring bursts open round somebody standing. */
const up = (u: number): Mark[] => {
  const out = easeOut(u)
  const rays = Array.from({ length: 8 }, (_, i): Mark => {
    const a = ((i + 0.5) / 8) * Math.PI * 2
    const [near, far] = [RING_R + 4 + 16 * out, RING_R + 10 + 22 * out]
    return { kind: 'line', points: [[Math.sin(a) * near, -Math.cos(a) * near], [Math.sin(a) * far, -Math.cos(a) * far]], width: 3, color: WHITE, alpha: 1 - u }
  })
  return [
    arc(RING_R + 20 * out, 0, 1, 2 + 7 * (1 - out), u < 0.15 ? WHITE : LIFE, 1 - u),
    ...rays,
  ]
}

/** What had filled breaks into pieces, which fall. */
const lost = (u: number, amount = 0): Mark[] => {
  const n = Math.max(1, Math.round(amount * 8))
  return inked(
    Array.from({ length: n }, (_, i): Mark => {
      const [from, to] = [((i + 0.12) / n) * amount, ((i + 0.88) / n) * amount]
      const a = ((from + to) / 2) * Math.PI * 2
      const fling = 9 * easeOut(u)
      return { ...arc(RING_R, from, to, 5, 0xb9c9bd, 1 - u), x: Math.sin(a) * fling, y: -Math.cos(a) * fling + 16 * u * u } as Mark
    }),
  )
}

/** The ring closes on nobody. */
const gone = (u: number): Mark[] => [arc(RING_R * (1 - easeOut(u)), 0, 1, 5, INK, 0.6 * (1 - u)), arc(RING_R * (1 - easeOut(u)), 0, 1, 3, ALARM, 1 - u)]

const BEAT_LOOK = { up, lost, gone }

/** A beat, `u` of the way through (0..1). */
export const beatMarks = ({ kind, amount }: Pick<ReviveBeat, 'kind' | 'amount'>, u: number): Mark[] => BEAT_LOOK[kind](Math.min(1, Math.max(0, u)), amount)
