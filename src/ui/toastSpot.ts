// Where a message at the foot of the screen stands, when somebody's health is there first.
//
// It belongs in the middle, low, under whoever plays. With one player nothing else ever
// stood there but the edge of a hint. On one TV, or worse, one small phone, player two's
// plate does.
//
// Pure: boxes in, a place out (stage px). screens.ts puts the words there.

import { meets, type Box } from './locatorModel'

/** Clear space between the words and what they give way to. */
export const APART = 6
/** And to the edge of the glass. */
export const MARGIN = 12
/** Narrower than this a sentence becomes a column, and nobody reads a column in a fight. */
export const NARROWEST = 220
/** As far as words may step aside and still be read as the ones in the middle. */
export const STEP = 48

/** The widest clear stretch of the band from `top` to `bottom`, across a glass `width`
 * wide. Undefined: none is wide enough for words. */
export const gapIn = (width: number, top: number, bottom: number, taken: readonly Box[]): { left: number; right: number } | undefined => {
  const there = taken.filter((t) => t.top < bottom && t.bottom > top).sort((a, b) => a.left - b.left)
  let from = MARGIN
  let best = { left: 0, right: 0 }
  const see = (to: number): void => {
    if (to - from > best.right - best.left) best = { left: from, right: to }
  }
  for (const t of there) {
    see(Math.min(t.left - APART, width - MARGIN))
    from = Math.max(from, t.right + APART)
  }
  see(width - MARGIN)
  return best.right - best.left >= NARROWEST ? best : undefined
}

/** The middle of a line `wide` px long in `gap`: as near to the middle of the glass as it gets. */
export const middleIn = (gap: { left: number; right: number }, wide: number, width: number): number =>
  Math.min(Math.max(width / 2, gap.left + wide / 2), gap.right - wide / 2)

/** How far aside `words` go (left is less than 0) to stand clear of everything in `taken`,
 * no higher and no narrower than they are. Undefined: it takes more than a step. */
export const aStepAside = (words: Box, width: number, taken: readonly Box[]): number | undefined => {
  const gap = gapIn(width, words.top, words.bottom, taken)
  const wide = words.right - words.left
  if (!gap || gap.right - gap.left < wide) return undefined
  const by = middleIn(gap, wide, width) - (words.left + words.right) / 2
  return Math.abs(by) <= STEP ? by : undefined
}

/** Where `words` stand clear of everything in `taken`: `up` px higher, and `aside` as far
 * as {@link aStepAside} goes. As low as can be, but never over `ceiling`: above that are
 * the feet of whoever plays. Undefined: there is no room up there. */
export const clearOf = (words: Box, width: number, taken: readonly Box[], ceiling: number): { up: number; aside: number } | undefined => {
  const h = words.bottom - words.top
  const floors = taken.map((t) => t.top - APART).filter((y) => y < words.bottom && y - h >= ceiling)
  for (const bottom of [words.bottom, ...floors.sort((a, b) => b - a)]) {
    const at = { ...words, top: bottom - h, bottom }
    const aside = taken.some((t) => meets(t, at)) ? aStepAside(at, width, taken) : 0
    if (aside !== undefined) return { up: words.bottom - bottom, aside }
  }
  return undefined
}
