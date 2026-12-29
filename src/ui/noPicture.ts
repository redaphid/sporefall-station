// The phone took the picture (render/lostPicture.ts) and does not give it back: the driver
// has given up, or the browser will not let this page have a chip again. Nobody should
// have to find out by themselves that only a new page helps.

import { createPage, pageButton, pageDiv } from './fullPage'
import { installGamepadMenuNav } from './gamepadMenu'

/** Seconds in the dark before it is said. A phone that gives the picture back does so
 * well within one, and drawing it again takes a slow one two or three. */
export const DARK_S = 8

export interface NoPicture {
  /** Every frame. `gone`: there is no picture. */
  frame(gone: boolean, dt: number): void
  readonly up: boolean
}

/** `then`: what becomes of the run, asked when the page comes up. */
export const createNoPicture = (mount: HTMLElement, then: () => string, again: () => void): NoPicture => {
  let dark = 0
  let page: HTMLElement | undefined
  let letGo = (): void => {}
  const show = (): void => {
    const made = createPage('no-picture')
    page = made.page
    page.style.zIndex = '90'
    const actions = pageDiv('actions')
    const button = pageButton('Load the game again', again, true)
    actions.append(button)
    made.column.append(pageDiv('title', 'The picture is gone'), pageDiv('text', `This device took it away and has not given it back. ${then()}`), actions)
    mount.append(page)
    letGo = installGamepadMenuNav(() => [button], { uninvited: () => true })
  }
  const hide = (): void => {
    letGo()
    page?.remove()
    page = undefined
  }
  return {
    get up() {
      return page !== undefined
    },
    frame(gone, dt) {
      dark = gone ? dark + dt : 0
      if (dark >= DARK_S && !page) show()
      else if (!gone && page) hide()
    },
  }
}
