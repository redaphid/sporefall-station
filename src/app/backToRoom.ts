// Bram only wanted to see what the weather did. Back, a look at the clouds, and in again:
// everything as he left it, the corridor, the light, Odile round the corner. He told her
// about the clouds for a minute. She had buried him at the first one.
//
// A phone's browser puts a page by when somebody goes to another, and gives it back as it
// was. A run of one's own comes back well that way. One with friends in it does not: the
// line was hung up on the way out, and nothing in the page that comes back knows.
//
// So a page with a line comes back anew, and it goes in again by itself: whoever was in a
// coded room stands in it, in the body the host has held for them, without the menu and
// without a code nobody wrote down. A page that the browser did not put by, or that
// somebody loads again by hand, comes the same way.
//
// And whoever loads it again while it still loads: the first page hands on where it was
// going. A page that crashes on the way hands on nothing, so nobody is led into that twice.

import { LOG_KEEPS_MS } from './captainsLog'
import { goOwnWay } from './ownWay'
import type { KeyValueStore } from './persistence'
import { parseRoomCode, type RoomCode } from './roomCode'

export interface RoomLeft {
  /** `asked`: by a friend's link, and never got in yet. */
  role: 'host' | 'join' | 'asked'
  code: RoomCode
  /** Since when. A page that never got in hands this on as it was. */
  at: number
}

const MARK = 'sporefall.inroom'
/** As long as a host's own way back is kept. A tab can be shut and be there again the next
 * day, and by then the code may be somebody else's. */
const MARK_KEEPS_MS = LOG_KEEPS_MS

/** The page goes, out of this room. */
export const markRoom = (tab: KeyValueStore | undefined, { role, code, at }: RoomLeft): void => {
  try {
    tab?.setItem(MARK, `${role} ${code} ${at}`)
  } catch {
    // Then it is the menu, and the code by hand.
  }
}

/** There is nothing to come back to. */
export const forgetRoom = (tab: KeyValueStore | undefined): void => {
  try {
    tab?.removeItem(MARK)
  } catch {
    // It reads so soon enough.
  }
}

/** Which room it was, once: should nobody be in there any more, the next try begins at
 * the menu. */
export const takeRoom = (tab: KeyValueStore | undefined, now = Date.now()): RoomLeft | undefined => {
  try {
    const [role, said = '', since] = (tab?.getItem(MARK) ?? '').split(' ')
    tab?.removeItem(MARK)
    const at = Number(since)
    const ago = now - at
    if (!(ago >= 0 && ago < MARK_KEEPS_MS)) return undefined // nor from tomorrow: that clock was wrong
    const code = parseRoomCode(said)
    return code && (role === 'host' || role === 'join' || role === 'asked') ? { role, code, at } : undefined
  } catch {
    return undefined
  }
}

/** Given back as it was, this page loads itself anew. Once: the new one was never put by. */
export const comeBackAnew = (): void => {
  const shown = (e: PageTransitionEvent): void => {
    if (!e.persisted) return
    window.removeEventListener('pageshow', shown)
    goOwnWay(() => location.reload())
  }
  window.addEventListener('pageshow', shown)
}
