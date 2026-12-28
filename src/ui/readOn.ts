// A card with more on it than its box holds.
//
// Odile leans the phone against a crate, sits back with the controller and reads her gun:
// damage, fire rate, and there the glass ends. The card went on for six more lines. A finger
// would have found them; the thing in her hands had nothing to turn the page with, and
// nothing on the card said that there was a page to turn.
//
// So the card says it, and the right stick turns it. In a menu that stick has nothing else to do.

import { padProfile } from '../input/padProfile'
import { axisValue, radialDeadzone } from '../input/readPad'

/** A stick held all the way down, in stage px a second: a card in half of one. */
export const READ_PX_PER_S = 480
/** A page that was away for a while does not make up for it in one leap. */
const LONGEST_LOOK_S = 0.05

export interface ReadOn {
  /** The foot of the card, up as long as there is more below it. */
  sign: HTMLElement
  /** Once a frame while the card can be seen. */
  look(now: number): void
  /** Out of sight: the next look is a first one, from the top. */
  away(): void
}

/** How far down the stick that aims is held, -1 to 1; undefined where there is none to trust. */
const stick = (pad: Gamepad | null): number | undefined => {
  const aim = pad && padProfile(pad).aimAxes
  return aim ? radialDeadzone(axisValue(pad, aim[0]) ?? 0, axisValue(pad, aim[1]) ?? 0).y : undefined
}

export const createReadOn = (
  card: HTMLElement,
  pads: () => readonly (Gamepad | null)[] = () => navigator.getGamepads?.() ?? [],
): ReadOn => {
  const sign = document.createElement('div')
  sign.dataset.role = 'read-on'
  // It has no height of its own, so it makes nothing longer; it hangs on the card's lower edge.
  sign.style.cssText = 'position:sticky;bottom:-16px;height:0;margin:0 -14px;pointer-events:none;display:none'
  const foot = document.createElement('div')
  foot.style.cssText =
    'position:absolute;left:0;right:0;bottom:0;height:46px;box-sizing:border-box;padding:24px 0 5px;text-align:center;' +
    'font:700 12px/17px system-ui;color:#ffd76a;background:linear-gradient(#0c0f1600,#0c0f16 52%)'
  sign.append(foot)
  let last: number | undefined
  return {
    sign,
    look(now) {
      const s = last === undefined ? 0 : Math.min(LONGEST_LOOK_S, Math.max(0, now - last) / 1000)
      if (last === undefined) card.scrollTop = 0
      last = now
      const sticks = pads().flatMap((p) => stick(p) ?? [])
      const push = sticks.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0)
      if (push) card.scrollTop += push * READ_PX_PER_S * s
      if (!sign.parentElement) card.append(sign) // the card writes itself anew
      const more = card.scrollHeight - card.clientHeight - card.scrollTop > 4
      sign.style.display = more ? 'block' : 'none'
      const words = sticks.length > 0 ? 'right stick ▼' : '▼'
      if (foot.textContent !== words) foot.textContent = words
    },
    away() {
      last = undefined
    },
  }
}
