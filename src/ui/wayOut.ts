// Every page, list and film that lies over something has one press that takes it away
// again. It says so itself, and so whoever means "back" by other means finds it.

const MARK = 'wayOut'

/** `press` closes what it stands on. */
export const isWayOut = <T extends HTMLElement>(press: T): T => {
  press.dataset[MARK] = ''
  return press
}

/** The ways out of all that can be seen, from the undermost up. */
export const waysOut = (): (() => void)[] =>
  [...document.querySelectorAll<HTMLElement>('[data-way-out]')].filter((el) => el.getClientRects().length > 0).map((el) => () => el.click())
