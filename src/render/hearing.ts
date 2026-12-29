// Shut your eyes. There is a door on the left, two decks of nothing, and then Bea,
// who has found something that goes bang.
//
// How each thing that happens out there reaches the ears at this screen: how loud, from
// which side, and how dull. The measure is the picture (nearness.ts): what is on it is
// as loud as it ever was, and past its edge everything gets softer and duller. The ear
// is the middle of the picture, whoever is in it.

import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { TILE_PX } from './art'
import { nearness, oursIn, type Glass } from './nearness'
import type { Shot } from './shots'

export interface Heard {
  /** 1 is as it was made, 0 is not at all. */
  vol: number
  /** -1 left .. 1 right, and never that far. */
  pan: number
  /** Nothing above this, in Hz. Infinity: all of it. */
  cut: number
}

/** In the middle and whole: what happens to you, and news for everybody. */
export const AT_YOUR_EAR: Heard = { vol: 1, pan: 0, cut: Infinity }

/** The near ear never gets more than two thirds of a sound, so whoever hears with one, or
 * has one bud in, still hears all there is. */
export const PAN_MAX = (4 * Math.atan(2)) / Math.PI - 1
/** What walls leave of a sound from far away. */
export const FAR_CUT = 500
const NEAR_CUT = 8000

/** What stays of the loud and the urgent from anywhere on this storey: a blast is a thud
 * in the hull, and whatever calls for you is never quite out of earshot. */
const THUD = 0.12
const CALL = 0.35

/** A friend's gun, or theirs, is never as loud as yours: this much beside you, and this
 * much of that at the edge of the picture. */
const GUN_BESIDE = 0.7
const GUN_AT_THE_EDGE = 0.4

/** What makes both sides together exactly as loud as the same sound in the middle, on a
 * StereoPannerNode, which turns by equal power. A phone's one speaker plays the sum. */
export const evenOut = (pan: number): number => {
  const a = ((pan + 1) * Math.PI) / 4
  return 2 / (Math.cos(a) + Math.sin(a))
}

/** Ears for one frame's events. Before the first picture everything is at your ear. */
export const hearingIn = (view: Pick<RenderView, 'self' | 'sofa' | 'entities'>, glass: Glass, onStorey: (x: number) => boolean) => {
  const ours = oursIn(view)
  const body = (id: number | undefined): Entity | undefined => (id === undefined ? undefined : view.entities.find((e) => e.id === id))
  /** The faintest it gets. A friend who falls calls through any floor. */
  const least = (ev: SimEvent | Shot, here: boolean): number => {
    if (ev.type === 'death' && body(ev.entityId)?.playerCtl) return CALL
    if (!here) return 0
    return ev.type === 'windup' ? CALL : ev.type === 'explosion' || ev.type === 'doorBreach' ? THUD : 0
  }
  return (ev: SimEvent | Shot): Heard => {
    const whom = 'targetId' in ev ? ev.targetId : 'entityId' in ev ? ev.entityId : undefined
    const who = 'byId' in ev ? ev.byId : undefined
    if (ours(whom) || ours(who)) return AT_YOUR_EAR
    // A door has no place in its news, and what was picked up is no longer anywhere.
    const at = 'x' in ev ? ev : (body(whom) ?? body(who))?.pos
    if (!at || !(glass.w > 0)) return AT_YOUR_EAR
    const here = onStorey(at.x)
    const near = here ? nearness(glass, at.x, at.y, 'radius' in ev ? ev.radius : 0) : 0
    const side = here ? Math.max(-1, Math.min(1, (at.x * TILE_PX - glass.x) / (glass.w / 2) - 1)) : 0
    const far = Math.min(1, Math.hypot(side, ((at.y * TILE_PX - glass.y) / (glass.h / 2) - 1) || 0))
    const gun = ev.type === 'shot' ? GUN_BESIDE * (1 - (1 - GUN_AT_THE_EDGE) * far) : 1
    return {
      vol: gun * Math.max(near * near, least(ev, here)),
      pan: PAN_MAX * side || 0,
      cut: near === 1 ? Infinity : FAR_CUT * (NEAR_CUT / FAR_CUT) ** near,
    }
  }
}
