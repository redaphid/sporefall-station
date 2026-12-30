// "K. Seven. Q." "Cue?" "Q! As in queue." "There's no queue here, it's just me." Bram is
// two towns away with his phone at his ear, and types what he hears. He has been waiting
// for the host of K7CU since a quarter past.
//
// So the code goes by itself, as a link in a message. It stands behind it for as long as
// the message does, and the room for an evening: a link opens a page that asks, and
// nothing knocks at the door before somebody has said yes. That keeps out whatever else
// opens links (a messenger that wants a picture of it), and a stranger's room.

import { parseRoomCode, type RoomCode } from './roomCode'

const WORD = 'join'

/** What a page was opened with. `broken`: somebody has been at it. */
export const readInvitation = (params: URLSearchParams): RoomCode | 'broken' | undefined => {
  const said = params.get(WORD)
  return said === null ? undefined : (parseRoomCode(said) ?? 'broken')
}

/** The link into a room. `site`: where this build is served, its beta with it. */
export const invitationTo = (code: RoomCode, site: string): string => {
  const url = new URL(site)
  url.searchParams.set(WORD, code)
  return url.href
}

export const invitationWords = (code: RoomCode): string => `Come aboard, I have a station open. The code is ${code}.`

/** The address without it: read once, it has said what it had to. */
export const withoutInvitation = (href: string): string => {
  const url = new URL(href)
  url.searchParams.delete(WORD)
  return url.href
}

const doorOf = (room: string): string => `sporefall.door.${room}`

/** This page is the host of `room`, for as long as it is there. Resolves with the way to
 * let go: a page that holds a lock is not put by when somebody goes back (backToRoom.ts). */
export const keepDoor = (locks: Pick<LockManager, 'request'> | undefined, room: string): (() => void) => {
  let letGo = (): void => {}
  const gone = new Promise<void>((done) => (letGo = done))
  void locks?.request(doorOf(room), { ifAvailable: true }, (lock) => (lock ? gone : undefined)).catch(() => {})
  return letGo
}

/** Another page of this same phone is the host of it. */
export const isOwnDoor = async (locks: Partial<Pick<LockManager, 'query'>> | undefined, room: string): Promise<boolean> => {
  try {
    return !!(await locks?.query?.())?.held?.some((lock) => lock.name === doorOf(room))
  } catch {
    return false
  }
}
