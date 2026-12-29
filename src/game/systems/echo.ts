// The Echo: a boss that learns what hits it. It has the Alpha's committed blow and a
// smaller brood. Every kind of harm (rounds and swings, fire, shocks) dulls by itself: the
// more of it lands, the less the next one does, down to a quarter. Left alone it comes
// back, slowly.
//
//   STRIKE, THEN FORGET. While it stands spent after a blow it forgets everything, and
//     learns nothing until it is up again. So the answer to a dull gun is not another
//     gun: make it strike, step aside, shoot.
//   NEVER DEAF. A harm that would have done anything does at least one.
//   NOT BEFORE IT IS SEEN. A stray fire in its room teaches it nothing.
//
// To the wire it is the Alpha: archetype 'boss', and `who` in its entrance. What it has
// learned is told in an 'echo' event when the words over its bar change, so that a guest
// reads why the gun is dull in the same moment as the host. No dice, no clock but the tick.

import type { Entity } from '../entity'
import type { SimEvent } from '../types'
import type { World } from '../world'

/** What it can learn. Fixed order: the events name them in it. */
export const ECHO_KINDS = ['physical', 'burning', 'electrified'] as const
export type EchoKind = (typeof ECHO_KINDS)[number]

/** Thousandths taken off each kind of harm, and what the players were last told. */
export type EchoState = Partial<Record<EchoKind, number>> & { said?: string }

/** The most it learns: three quarters off. */
export const ECHO_DULLEST = 750
/** Thousandths learned from a harm worth its whole bar. Fire takes its hp in crumbs, and
 * at a gun's rate it would forget them as fast as they fall. */
export const ECHO_LEARNS: Readonly<Record<EchoKind, number>> = { physical: 6000, burning: 8000, electrified: 6000 }
/** The most a single harm teaches it, however hard it was. */
export const ECHO_LESSON = 250
/** Thousandths forgotten a tick. */
export const ECHO_FORGETS = 2
/** From here on the screen says so: a third off, which a player feels. */
export const ECHO_TELLS = 330

const known = (kind: string): kind is EchoKind => (ECHO_KINDS as readonly string[]).includes(kind)

export const echoSpent = (e: Entity): boolean => e.ai?.attack?.phase === 'recover'

/** What is left of a harm of this kind: 1 for everybody but an Echo. */
export const echoMult = (e: Entity, kind: string): number => (e.echo && known(kind) ? 1 - (e.echo[kind] ?? 0) / 1000 : 1)

/** `dealt` hp of `kind` have landed on `e`. */
export const echoLearn = (w: World, e: Entity, kind: string, dealt: number): void => {
  if (!e.echo || !known(kind) || !(dealt > 0) || !e.health || echoSpent(e) || !w.mission.bossRevealed) return
  e.echo[kind] = Math.min(ECHO_DULLEST, (e.echo[kind] ?? 0) + Math.min(ECHO_LESSON, Math.round((dealt / e.health.max) * ECHO_LEARNS[kind])))
}

/** The kinds the screen calls dull. */
const dullOf = (echo: EchoState): EchoKind[] => ECHO_KINDS.filter((k) => (echo[k] ?? 0) >= ECHO_TELLS)

/** What there is to tell of it now. */
const echoNews = (e: Entity): SimEvent => ({
  type: 'echo',
  entityId: e.id,
  dull: dullOf(e.echo ?? {}),
  ...(echoSpent(e) && { spent: true as const }),
})

/** The same for whoever comes in late: nothing, unless there is an Echo somebody has met. */
export const echoInForce = (w: World): SimEvent | undefined => {
  const e = w.mission.bossRevealed ? w.entities.find((b) => b.echo && b.health && !b.dead) : undefined
  // The last thing said, not what would be said now: they all read the same words.
  const said = e?.echo?.said
  if (!e) return undefined
  return said === 'spent' ? { type: 'echo', entityId: e.id, dull: [], spent: true } : { type: 'echo', entityId: e.id, dull: (said?.split(',') ?? []) as EchoKind[] }
}

export const echoSystem = (w: World): void => {
  for (const e of w.entities) {
    if (!e.echo || e.dead || !w.mission.bossRevealed) continue
    const { echo } = e
    for (const k of ECHO_KINDS) {
      const left = echoSpent(e) ? 0 : (echo[k] ?? 0) - ECHO_FORGETS
      if (left > 0) echo[k] = left
      else delete echo[k]
    }
    // Between two words it holds its tongue: a dull gun is dull until it is well again.
    const news = echoNews(e) as Extract<SimEvent, { type: 'echo' }>
    const held = !news.spent && echo.said !== undefined && echo.said !== 'spent' ? echo.said.split(',').filter((k) => (echo[k as EchoKind] ?? 0) > ECHO_TELLS / 2) : []
    const dull = ECHO_KINDS.filter((k) => news.dull.includes(k) || held.includes(k))
    const say = news.spent ? 'spent' : dull.join(',')
    if (say === (echo.said ?? '')) continue
    if (say) echo.said = say
    else delete echo.said
    w.events.push({ ...news, dull: news.spent ? [] : dull })
  }
}
