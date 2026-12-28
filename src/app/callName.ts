/** As much as fits on one line of the smallest phone's lobby. */
export const NAME_MOST = 24

/** And as much as anybody listens to: a Hello longer than a message may be is never sent. */
export const HEARD_MOST = 200

/** Letters nobody can read, and those that turn a line of text around. */
const UNSAID = /[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu

/**
 * What to call whoever says that they are called `said`.
 *
 * A name comes out of the address (`?name=`) or off the wire, and goes to every phone in
 * the room, into every GameStart and into the host's log. One of sixteen thousand letters
 * made the GameStart too long to send, and the others stood in the lobby for good.
 */
export const callName = (said: unknown, slot: number): string => {
  const name = typeof said === 'string' ? said.slice(0, HEARD_MOST).replace(UNSAID, ' ').replace(/\s+/g, ' ').trim() : ''
  return [...name].slice(0, NAME_MOST).join('').trim() || `Player ${slot + 1}`
}
