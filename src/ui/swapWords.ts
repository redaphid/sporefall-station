// "Stowed: swap it in." In where? A gun holds four, and the fifth find went into a
// drawer nobody had ever been shown. So until somebody at this screen has moved one
// about, the news of such a find also says how it is done, and so does the row of
// icons on the pause card that it sends them to (sequenceStrip.ts).

import { shelf } from '../app/shelf'
import { STOWED_VERDICT } from '../game/systems/modEffect'

/** Where these hands can do it now: on the pause card, or by the icons under their
 * life, which a finger reaches in the middle of a run with friends. A controller does
 * not, and has the same row in the menu, which pauses nothing there. */
export type SwapWay = 'pause' | 'icons' | 'menu'
export const HOW: Record<SwapWay, string> = {
  pause: 'stowed: pause to swap it in',
  icons: 'stowed: tap two icons to swap',
  menu: 'stowed: swap it in the menu',
}

const STORAGE_KEY = 'sporefall.swapped'
let way: () => SwapWay | undefined = () => undefined

/** The run on the screen says how, for as long as it is on. */
export const swapsAre = (how: () => SwapWay | undefined): void => {
  way = how
}

/** They have moved one. Kept on this device; without a shelf it is told again next time. */
export const swapDone = (): void => {
  try {
    shelf()?.setItem(STORAGE_KEY, '1')
  } catch {
    // Private mode, quota.
  }
}
/** Somebody at this screen has moved one. */
export const swapKnown = (): boolean => {
  try {
    return shelf()?.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/** What to say of a find that went into the drawer. */
export const stowedWords = (): string => {
  const how = way()
  return how && !swapKnown() ? HOW[how] : STOWED_VERDICT.reason
}
