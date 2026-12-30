// "Bram." Four letters, said once. The phone keeps them, and says them for him in the next
// room, where he may be somebody else's P4.
//
// It is what they typed and nothing they had to: whoever says none is P2, or P4. It goes
// into a room they are in and nowhere else.

import { shelf } from './shelf'

const STORAGE_KEY = 'sporefall.name'

/** What this phone's owner is called, or '' for whoever never said. */
export const ownName = (): string => {
  try {
    return shelf()?.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export const keepName = (name: string): void => {
  try {
    if (name) shelf()?.setItem(STORAGE_KEY, name)
    else shelf()?.removeItem(STORAGE_KEY)
  } catch {
    // It holds for this evening.
  }
}
