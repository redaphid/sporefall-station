// Monday, twenty to eleven, two per cent of battery and something with horns. The phone
// went out like a lamp. On Tuesday the menu said "Solo run, just you vs the spores", and
// behind it the thing with the horns had not moved an inch: a tap, and it did.
//
// The run was always kept (persistence.ts). What was missing is that anybody said so, and
// that it waits until you have found yourself in it again. So the menu names it, it opens
// on the pause card, and a page that goes away in the middle of a run and comes straight
// back, for a new build or because somebody reloaded it, does not stop at the menu.

import { ago } from './ago'
import type { Entity } from '../game/entity'
import { playerLabel } from '../render/playerIdentity'
import type { CardLine } from './controllerOff'
import { clearSave, readKept, type KeptRun, type KeyValueStore } from './persistence'

export type { KeptRun }

/** The run this device was in, if there is one to go back to. One that is over is not:
 * its last screen has been read, and there is nothing behind it. */
export const runToGoBackTo = (store: KeyValueStore | undefined): KeptRun | undefined => {
  const kept = store && readKept(store)
  if (!kept) return undefined
  if (!kept.world.gameOver) return kept
  clearSave(store)
  return undefined
}

/** Who is still in it, held by somebody or not. */
const crewOf = ({ world }: KeptRun): Entity[] => [...world.entities.filter((e) => e.playerCtl && !e.dead), ...(world.aside ?? [])]

/** The button on the menu: "Back to your solo run", and "Floor 4, 5 cards, yesterday" */
export const keptRunWords = (kept: KeptRun, now?: number): [name: string, line: string] => {
  const crew = crewOf(kept)
  const cards = crew[0]?.loadout?.inventory.flatMap((s) => s?.mods ?? []).reduce((n, m) => n + m.stacks, 0) ?? 0
  const what = crew.length > 1 ? `${crew.length} players` : cards && `${cards} card${cards === 1 ? '' : 's'}`
  return [`Back to your ${crew.length > 1 ? '' : 'solo '}run`, [`Floor ${kept.world.floor}`, what, ago(kept.savedAt, now)].filter(Boolean).join(', ')]
}

const MARK = 'sporefall.midrun'

/** The page goes, in the middle of a run: which build it was. The mark lives as long as
 * the tab does, so whoever shuts it comes to the menu next time. */
export const markMidRun = (tab: KeyValueStore | undefined, build: string): void => {
  try {
    tab?.setItem(MARK, build)
  } catch {
    // Then it is the menu, which knows of the run as well.
  }
}

/** The build it was, once: should the run not open, the next try begins at the menu. */
export const takeMidRun = (tab: KeyValueStore | undefined): string | undefined => {
  try {
    const build = tab?.getItem(MARK) ?? undefined
    tab?.removeItem(MARK)
    return build
  } catch {
    return undefined
  }
}

/** What the pause card says to whoever has just come back. `was`: the build they left, if
 * the page went from under them. More than one on a sofa: seats go by who presses first
 * (input/padAssign.ts), so it says how each of them gets their own body back. Whoever does
 * not press is left out of it (game/aside.ts). */
export const backLine = (kept: KeptRun, build: string, was?: string, now?: number): CardLine => {
  const crew = crewOf(kept).map((_, seat) => seat)
  const then = ago(kept.savedAt, now)
  return {
    who: crew.length > 1 ? crew : [],
    text: was !== undefined && was !== build ? 'The game was updated' : 'Back in your run',
    hint: crew.length > 1 ? `Press a button in turn: ${crew.map(playerLabel).join(', ')}. Whoever does not sits out` : `All as you left it${then && ` ${then}`}`,
  }
}
