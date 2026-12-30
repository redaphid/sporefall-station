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

import { LOG_KEEPS_MS } from './captainsLog'
import { goOwnWay } from './ownWay'
import type { KeyValueStore } from './persistence'
import { parseRoomCode, type RoomCode } from './roomCode'

export interface RoomLeft {
  role: 'host' | 'join'
  code: RoomCode
}

const MARK = 'sporefall.inroom'
/** As long as a host's own way back is kept. A tab can be shut and be there again the next
 * day, and by then the code may be somebody else's. */
const MARK_KEEPS_MS = LOG_KEEPS_MS

/** The page goes, out of this room. */
export const markRoom = (tab: KeyValueStore | undefined, { role, code }: RoomLeft, now = Date.now()): void => {
  try {
    tab?.setItem(MARK, `${role} ${code} ${now}`)
  } catch {
    // Then it is the menu, and the code by hand.
  }
}

/** Which room it was, once: should nobody be in there any more, the next try begins at
 * the menu. */
export const takeRoom = (tab: KeyValueStore | undefined, now = Date.now()): RoomLeft | undefined => {
  try {
    const [role, said = '', at] = (tab?.getItem(MARK) ?? '').split(' ')
    tab?.removeItem(MARK)
    const ago = now - Number(at)
    if (!(ago >= 0 && ago < MARK_KEEPS_MS)) return undefined // nor from tomorrow: that clock was wrong
    const code = parseRoomCode(said)
    return code && (role === 'host' || role === 'join') ? { role, code } : undefined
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
