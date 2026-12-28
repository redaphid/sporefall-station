// Somebody rolling uphill can shut the tab without meaning to, so the browser asks them
// first (input/keyboard.ts). When it is the game that leaves, to the menu or for a new
// build, it knows where it is going: nobody is asked.

let own = false

/** Leave the page, because the game said so. */
export const goOwnWay = (go: () => void): void => {
  own = true
  go()
}

export const goesOwnWay = (): boolean => own
