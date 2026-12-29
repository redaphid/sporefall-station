import type { SimEvent } from '../game/types'

/** What events have learned to say since the first tapes were made, a list for each lesson. */
const LEARNED: { readonly [T in SimEvent['type']]?: readonly (readonly string[])[] } = {
  // The killing blow, since issue 179.
  death: [['dir', 'force']],
  // Who dealt it, to a player.
  hit: [['by', 'byPlayer', 'took'], ['ice']],
  // And later, for a shock, from whom it jumped.
  shock: [['amount', 'by', 'byPlayer', 'took'], ['fromId']],
  // Whose step into the exit it was.
  floorChange: [['bySlot']],
}

/** Events that older builds never sent at all. */
const NEW: readonly SimEvent['type'][] = ['alarmBlame']

/** `actual`, as the build that recorded `expected` would have written it.
 *
 * A tape or a `?state=` link from before an event learned to say more holds the
 * shorter one, and comparing them whole would call every old replay that shows
 * a death a divergence. An event that says any of one lesson is held to all of it. An event
 * the tape has none of on that tick, though the sim has learned to send it, is left
 * out: whatever it tells of stands in the world, which is compared as it is. */
export const asRecorded = (expected: readonly SimEvent[], actual: readonly SimEvent[]): SimEvent[] =>
  actual.filter((ev) => !NEW.includes(ev.type) || expected.some((was) => was.type === ev.type)).map((ev, i) => {
    const was = expected[i]
    if (was?.type !== ev.type) return ev
    const unheard = (LEARNED[ev.type] ?? []).filter((lesson) => !lesson.some((k) => k in was)).flat()
    if (!unheard.some((k) => k in ev)) return ev
    return Object.fromEntries(Object.entries(ev).filter(([k]) => !unheard.includes(k))) as unknown as SimEvent
  })
