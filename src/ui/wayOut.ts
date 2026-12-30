// Every page, list and film that lies over something has one press that takes it away
// again. It says so itself, and so whoever means "back" by other means finds it.

const MARK = 'wayOut'
const own = new WeakMap<HTMLElement, () => void>()

/** `press` closes what it stands on. A page whose buttons all do more than that is marked
 * itself, and says what does: `act`. */
export const isWayOut = <T extends HTMLElement>(press: T, act?: () => void): T => {
  press.dataset[MARK] = ''
  if (act) own.set(press, act)
  return press
}

/** The ways out of all that can be seen, from the undermost up. */
export const waysOut = (): (() => void)[] =>
  [...document.querySelectorAll<HTMLElement>('[data-way-out]')].filter((el) => el.getClientRects().length > 0).map((el) => own.get(el) ?? (() => el.click()))
