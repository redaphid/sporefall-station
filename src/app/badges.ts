// The clerk at the gate.
//
// Everything on the station has a number, every rivet that was ever fired as well, and no
// floor begins them anew. Nobody inside minds how long they get. But a friend's phone is told
// of a number in two bytes, and four people who like their triggers run out of those in an
// hour or two. Then 65,730 was told as 194, and 194 was Bram: his phone stood him on a crate.
//
// So whoever is told of over the line goes by a badge. Up to the last one it is the number
// itself. After that the badges go round, and nobody is given one that somebody still wears.
// The crew keep theirs for the whole evening, dead or alive: their phones go by it.

import type { EntityId } from '../game/types'

/** The highest there is: two bytes. */
export const LAST_BADGE = 0xffff

/** Where to look next when a badge is taken: half way round, where nobody has been for
 * longest, and every badge comes up once before the first does again. */
const ELSEWHERE = 0x8000

/** Badges remembered, and how many of the oldest go when there are more. */
const REMEMBERED = 4000
const FORGET = 2000

/** What in a piece of news is somebody's number. All of `EntityId` in types.ts, and what
 * wireEvents adds. */
export const NAMES_IN_NEWS = ['entityId', 'targetId', 'byId', 'byPlayer', 'fromId', 'focusId', 'doorId', 'shell', 'seats', 'about', 'pack', 'by', 'a', 'b'] as const

export interface Badges {
  /** The badge this body goes by. */
  of(id: EntityId): number
  /** News, with badges for numbers. */
  news<E extends object>(events: E[]): E[]
}

/** `stands`: is there a body with this number? `crew`: the numbers of everybody who has a
 * seat, whether or not they still have a body. */
export const createBadges = (stands: (id: EntityId) => boolean, crew: () => Iterable<EntityId>): Badges => {
  const given = new Map<EntityId, number>()
  const wearers = new Map<number, EntityId>()
  const isCrew = (id: EntityId): boolean => [...crew()].includes(id)
  const taken = (badge: number): boolean => {
    if (stands(badge) || isCrew(badge)) return true
    const whose = wearers.get(badge)
    return whose !== undefined && (stands(whose) || isCrew(whose))
  }
  const forget = (): void => {
    let n = 0
    for (const [id, badge] of given) {
      if (n === FORGET) return
      if (stands(id) || isCrew(id)) continue
      given.delete(id)
      if (wearers.get(badge) === id) wearers.delete(badge)
      n++
    }
  }
  const of = (id: EntityId): number => {
    if (id <= LAST_BADGE) return id
    const had = given.get(id)
    if (had !== undefined) return had
    let badge = ((id - 1) % LAST_BADGE) + 1
    for (let tries = 1; tries < LAST_BADGE && taken(badge); tries++) badge = ((badge - 1 + ELSEWHERE) % LAST_BADGE) + 1
    given.set(id, badge)
    wearers.set(badge, id)
    if (given.size > REMEMBERED) forget()
    return badge
  }
  const isLong = (who: unknown): boolean => (Array.isArray(who) ? who.some(isLong) : typeof who === 'number' && who > LAST_BADGE)
  return {
    of,
    news: (events) =>
      events.map((ev) => {
        const said = ev as Record<string, unknown>
        const long = NAMES_IN_NEWS.filter((name) => isLong(said[name]))
        const names = long.map((name) => [name, Array.isArray(said[name]) ? (said[name] as EntityId[]).map(of) : of(said[name] as EntityId)] as const)
        return names.length > 0 ? { ...ev, ...Object.fromEntries(names) } : ev
      }),
  }
}
