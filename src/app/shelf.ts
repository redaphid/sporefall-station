// Where a phone keeps things between visits, and who may touch what.
//
// Betas (`/betas/<slug>/`, betaSlug.ts) come from the same address as the live game, so
// the browser gives them the same shelf. Whoever looked at a beta and pressed "Solo run"
// was in their own live run, on another build; Main menu there threw it away, and a beta
// that builds its stations otherwise threw it away on reading it. Nobody wrote it down.
//
// So a beta puts its things beside, with its name on them, and never lays a hand on what
// is the live game's or another beta's. What the live game keeps is where it always was.
// It may look at how somebody likes to play: their settings, their buttons, their zoom,
// and what they have been taught already. It may not look at a run, a place among
// friends or the deepest floor: those are the live game's, and mean nothing in another.

import { betaSlugFromBase, isBetaSlug } from './betaSlug'
import type { KeyValueStore } from './persistence'

/** What a beta cannot see at all, not even to start from. */
const NOT_FOR_BETAS = new Set(['sporefall.savegame', 'sor.savegame', 'sporefall.place', 'sporefall.deepest', 'sporefall.today', 'sporefall.midrun'])

/** `sporefall.savegame.pr-415`: that beta's. The live game's names have two parts. */
const leftByABeta = (key: string): string | undefined => {
  const [game, , slug, ...more] = key.split('.')
  return game === 'sporefall' && slug !== undefined && more.length === 0 && isBetaSlug(slug) ? slug : undefined
}

/** The way back to friends who may still be playing: a guest's seat and a host's log. */
const AMONG_FRIENDS = /^sporefall\.(place|hosting)\./

/** A full shelf: what other betas have left goes first. Nobody comes back to tidy up
 * after a beta, and a run of the live game is not to be lost over it. */
const putDown = (store: Storage, key: string, value: string, beta: string | null): void => {
  try {
    store.setItem(key, value)
  } catch (full) {
    const names = Array.from({ length: store.length }, (_, i) => store.key(i) ?? '')
    const old = names.filter((name) => leftByABeta(name) !== undefined && leftByABeta(name) !== beta && !AMONG_FRIENDS.test(name))
    if (!old.length) throw full
    for (const name of old) store.removeItem(name)
    store.setItem(key, value)
  }
}

/** The shelf as the live game (`null`) or a beta sees it. */
export const shelfFor = (store: Storage, beta: string | null): KeyValueStore => {
  // The host's log (captainsLog.ts) has its beta in the name already.
  const mine = (key: string): string => (beta === null || leftByABeta(key) === beta ? key : `${key}.${beta}`)
  return {
    getItem: (key) => store.getItem(mine(key)) ?? (beta === null || NOT_FOR_BETAS.has(key) ? null : store.getItem(key)),
    setItem: (key, value) => putDown(store, mine(key), value, beta),
    removeItem: (key) => store.removeItem(mine(key)),
  }
}

/** This page's, or nothing where there is none (private mode and locked-down webviews can
 * throw on the first look). `tab`: the small one that goes when the tab is shut. */
export const shelf = (kind: 'phone' | 'tab' = 'phone'): KeyValueStore | undefined => {
  try {
    if (typeof localStorage === 'undefined') return undefined
    return shelfFor(kind === 'tab' ? sessionStorage : localStorage, betaSlugFromBase(import.meta.env.BASE_URL))
  } catch {
    return undefined
  }
}
