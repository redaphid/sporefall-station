// Buttons that end a run (New Seed, Run it back, Main menu) act only on a
// second press. The first press arms the button and says so; the second acts.
// A group keeps at most one button armed, and leaving a button disarms it. The
// owner closes a menu with disarmAll(), because a tap never focuses the button
// and so never blurs it.

import { say } from './say'

export interface TwoPressGroup {
  /** Make `b` arm on its first press (showing `armedLabel`) and run `act` on its second.
   * `instead` gets every press first, and one it takes (true) does neither. */
  wire(b: HTMLButtonElement, armedLabel: string, act: () => void, instead?: () => boolean): void
  disarmAll(): void
}

const ARMED_BACKGROUND = '#5a1f22'
const ARMED_COLOR = '#ffd76a'
/** From a finger landing on a button to its click, a slow finger's too. */
const LAND_MS = 400

export const createTwoPressGroup = (): TwoPressGroup => {
  const disarms: (() => void)[] = []
  const disarmAll = (): void => disarms.forEach((d) => d())
  return {
    disarmAll,
    wire(b, armedLabel, act, instead) {
      const label = b.textContent ?? ''
      const { background, color } = b.style
      const disarm = (): void => {
        delete b.dataset.armed
        say(b, label)
        b.style.background = background
        b.style.color = color
      }
      disarms.push(disarm)
      b.addEventListener('click', () => {
        if (instead?.()) return
        if (b.dataset.armed !== undefined) {
          disarm()
          act()
          return
        }
        disarmAll()
        b.dataset.armed = ''
        b.textContent = armedLabel
        b.style.background = ARMED_BACKGROUND
        b.style.color = ARMED_COLOR
      })
      b.addEventListener('blur', () => {
        // A tap on the button beside this one takes the focus first and clicks after.
        // The short words are back at once, but the room of the long ones is kept
        // until then, or the row would slide and the click land on nothing.
        if (b.dataset.armed !== undefined) {
          const [w, h] = [b.offsetWidth, b.offsetHeight]
          Object.assign(b.style, { minWidth: `${w}px`, minHeight: `${h}px` })
          setTimeout(() => Object.assign(b.style, { minWidth: '', minHeight: '' }), LAND_MS)
        }
        disarm()
      })
      // A held Enter autorepeats its keydown, and each one clicks: one hold
      // would arm and then act. Only a fresh keypress may count.
      b.addEventListener('keydown', (e) => {
        if (e.repeat) e.preventDefault()
      })
    },
  }
}

export const MAIN_MENU_LABEL = 'Main menu'
export const MAIN_MENU_ARMED_LABEL = 'Quit to the menu? Press again'
