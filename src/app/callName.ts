/** Plenty for a name; a narrow row of the lobby ends a long one with "…" by itself. */
export const NAME_MOST = 24

/** And as much as anybody listens to: a Hello longer than a message may be is never sent. */
export const HEARD_MOST = 200

/** A letter as whoever reads it counts them: a flag is one, and so is a whole family. */
const letters = (s: string): string[] =>
  typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (g) => g.segment) : [...s]

/** Letters nobody can read, and those that turn a line of text around. */
const UNSAID = /[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu

/** At least one thing that shows. */
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u

/**
 * What to call whoever says that they are called `said`.
 *
 * A name comes out of the address (`?name=`) or off the wire, and goes to every phone in
 * the room, into every GameStart and into the host's log. One of sixteen thousand letters
 * made the GameStart too long to send: the others were told to go, and not where. They
 * stood in the dark with their buttons.
 */
export const callName = (said: unknown, slot: number): string => {
  if (typeof said !== 'string') return `Player ${slot + 1}`
  const heard = letters(said.slice(0, HEARD_MOST).replace(/[\ud800-\udbff]$/, ''))
  if (said.length >= HEARD_MOST) heard.pop() // half of it may be all that was heard
  const name = letters(heard.join('').replace(UNSAID, ' ').replace(/\s+/g, ' ').trim()).slice(0, NAME_MOST).join('').trim()
  return SEEN.test(name) ? name : `Player ${slot + 1}`
}
