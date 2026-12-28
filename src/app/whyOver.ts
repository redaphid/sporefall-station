// Turned away at the door, or asked to get up in the middle of it. Whoever does the
// asking owes them a reason, and until now it stood in small print where the mission goes.
//
// The reason is a host's: another machine, perhaps with last month's game on it, perhaps
// no game at all. It is read out, never obeyed, and no longer than two short lines.

import type { CardLine } from './controllerOff'

const LONGEST = 160

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** What came over the line, as something that can be read out. */
export const readReason = (reason: unknown): string => {
  if (typeof reason !== 'string') return ''
  const said = reason.replace(/\s+/g, ' ').trim()
  return said.length > LONGEST ? `${said.slice(0, LONGEST - 1).trimEnd()}…` : said
}

/** "Away too long. Join again to start fresh": what happened, and under it what to do.
 * Null when they gave no reason, for then there is nothing to say. */
export const whyOver = (reason: string): CardLine | null => {
  if (!reason) return null
  const [, what, then] = /^(.+?)(?:\.| —) (.+)$/.exec(reason) ?? [null, reason, '']
  return { who: [], text: capital(what), hint: capital(then) }
}

/** The same on the way in, where one line is all there is. There they are owed some
 * answer even when the host gave none. */
export const whyNot = (reason: string): string => {
  const line = whyOver(reason)
  if (!line) return 'The host turned you away'
  return line.hint ? `${line.text}. ${line.hint}` : line.text
}
