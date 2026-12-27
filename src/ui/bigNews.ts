// Where the big news of the floor stands ("LOCKDOWN…", "STATION ALERT…", "FLOOR 3").
//
// It comes at the worst moments, so it may not hide the one it is news for: it ends
// just over the head of a player in the middle of the screen, and a long line grows
// upward from there. CSS only, so a turned phone lays itself out anew.
//
// Two on one sofa stand anywhere but in the middle: the camera looks between them. Nor is
// one alone in the middle where the deck ends and the camera stops. Then the words go
// past whoever is where they would be read ({@link pastThem}).

import { meets, type Box } from './locatorModel'
import { onStage } from './orientation'
import { APART } from './toastSpot'

/** Its lower edge, up from the bottom. A player is 43 px from the middle of the
 * screen to the top of the hair. A tall screen has the room to say it higher. */
export const NEWS_BOTTOM = 'max(calc(50% + 48px), calc(65% - .6em))'

/** On a phone no wider than the column at the top (hudRoom.ts), which the player's
 * corner and the buttons keep out of. From the smallest big screen (540 px high) up
 * there is room for all of it on one line. */
export const NEWS_WIDTH = `min(calc(100% - 24px), max(340px, ${onStage('90vmin')}, calc(${onStage('254vmin')} - 722px)))`

/** Between the floor strip and the head there is room for one line on the smallest
 * phone (320 px high) and for two on the others; this fills it and no more. */
export const NEWS_SIZE = `clamp(14px, calc(${onStage('11vmin')} - 20px), 28px)`
export const NEWS_LINE = 1.2

/** How far down `words` go (up is less than 0) to leave every one of `people` in sight, and
 * without lying across anything in `taken` instead. The shortest way there is, up before
 * down. With people everywhere they go where the fewest are behind them. With nobody under
 * them, or no better place on a glass `height` high, they stay where they are, and that is
 * `since` if older words are up there still: a line that is replaced does not jump. */
export const pastThem = (words: Box, people: readonly Box[], taken: readonly Box[], height: number, since = 0): number => {
  const at = (by: number): Box => ({ ...words, top: words.top + by, bottom: words.bottom + by })
  const hidden = (by: number): number => people.filter((p) => meets(p, at(by))).length
  const free = (by: number): boolean => words.top + by >= 0 && words.bottom + by <= height && !taken.some((b) => meets(b, at(by)))
  const here = since !== 0 && free(since) ? since : 0
  if (hidden(here) === 0) return here
  const [best] = [...people, ...taken]
    .flatMap((b) => [b.top - APART - words.bottom, b.bottom + APART - words.top])
    .filter(free)
    .concat(here)
    .map((by) => ({ by, over: hidden(by) }))
    .sort((a, b) => a.over - b.over || Math.abs(a.by - here) - Math.abs(b.by - here) || a.by - b.by)
  return best.by
}
