// Somebody rolling uphill can shut the tab without meaning to, so the browser asks them
// first (input/keyboard.ts). When it is the game that leaves, to the menu or for a new
// build, it knows where it is going: nobody is asked.

let own = false
let good = false

/** Leave the page, because the game said so. `andBack`: this page is spent, but not the
 * run on it, and the next one goes in where this one was. */
export const goOwnWay = (go: () => void, andBack = false): void => {
  own = true
  good = !andBack
  go()
}

export const goesOwnWay = (): boolean => own
export const goesForGood = (): boolean => good
