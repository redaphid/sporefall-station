// What a player who is dead for good still has in hand: whose shoulder they look over,
// a button for the next one, and the way out. The run-over card's own buttons sit in it
// while the card is down, questions and all (startOver.ts), so there is one of each.

import type { Watched } from '../app/session'
import type { Entity } from '../game/entity'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { markUiChrome, widenTap } from './chrome'
import { markHudBox } from './hudRoom'
import { createLifeBar, LIFE_BAR_STYLE } from './lifeBar'
import { lifeOf } from './plateModel'
import { say } from './say'

export interface SeatBar {
  readonly next: HTMLButtonElement
  /** Every frame. `body`: theirs, for the bar. `line`: a question over the buttons
   * (startOver.ts). `until`: how long they are to sit here, and a question goes before it. */
  update(watching: Watched | undefined, body: Entity | undefined, line: string | undefined, until?: string): void
}

const STYLE = `${LIFE_BAR_STYLE}
[data-role=seat-bar]{position:absolute;left:0;right:0;bottom:calc(var(--sf-safe-bottom, 0px) + 6px);z-index:67;width:fit-content;
  max-width:calc(100% - 12px - 2*max(var(--sf-safe-left, 0px), var(--sf-safe-right, 0px)));margin:0 auto;display:flex;flex-direction:column;
  align-items:center;gap:6px;pointer-events:none;color:#eee;font:600 14px system-ui;text-shadow:0 1px 2px #000}
[data-role=seat-row]{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px 10px}
[data-role=seat-bar] button{pointer-events:auto;font:600 14px system-ui!important;padding:7px 12px!important;border-radius:8px;white-space:nowrap;touch-action:manipulation}
[data-role=seat-bar] button:disabled{display:none!important}
[data-role=seat-life],[data-role=seat-line]{padding:6px 11px;border-radius:8px;background:#10141ce6;white-space:nowrap}
[data-role=seat-life]{border:1px solid;display:flex;align-items:center;gap:8px}
[data-role=seat-life]>.sf-bar{width:64px;height:16px}`

/** `buttons` is the run-over card's row. While the bar is up, it is in here. */
export const createSeatBar = (mount: HTMLElement, buttons: HTMLElement, onNext: () => void): SeatBar => {
  const home = buttons.parentElement!
  const below = buttons.nextSibling
  const style = document.createElement('style')
  style.textContent = STYLE
  const bar = document.createElement('div')
  bar.dataset.role = 'seat-bar'
  bar.style.display = 'none'
  markUiChrome(bar)
  const line = document.createElement('div')
  line.dataset.role = 'seat-line'
  const pill = document.createElement('div')
  pill.dataset.role = 'seat-life'
  const who = document.createElement('div')
  who.dataset.role = 'seat-who'
  const [words, name] = [document.createTextNode('Watching '), document.createElement('b')]
  who.append(words, name)
  const theirs = document.createElement('div')
  pill.append(who, theirs)
  const next = document.createElement('button')
  next.dataset.role = 'seat-next'
  next.style.cssText = 'position:relative;border:1px solid;background:#1b1e28;cursor:pointer'
  const to = document.createElement('span')
  next.append(to)
  widenTap(next, [10, 5, 6, 5])
  next.addEventListener('click', onNext)
  const row = document.createElement('div')
  row.dataset.role = 'seat-row'
  row.append(pill, next)
  bar.append(style, line, row)
  mount.appendChild(bar)
  for (const el of [line, pill, next]) markHudBox(el, 'seat')

  let up = false
  let life: ReturnType<typeof createLifeBar> | undefined
  let whose: number | undefined
  return {
    next,
    update(watching, body, asked, until) {
      if (up !== !!watching) {
        up = !!watching
        bar.style.display = up ? '' : 'none'
        if (up) row.appendChild(buttons)
        else home.insertBefore(buttons, below)
      }
      if (!watching) return
      const { slot, other } = watching
      if (slot !== whose || !life) {
        // A bar of their own: what the last one had more is not what this one lost.
        whose = slot
        life = createLifeBar(theirs)
        say(name, playerLabel(slot))
        name.style.color = pill.style.borderColor = playerColor(slot)
      }
      // Between two floors nobody has a body, and the bar stays as it was.
      if (body) life.show(lifeOf(body))
      next.style.display = other === undefined || asked !== undefined ? 'none' : ''
      pill.style.display = asked === undefined ? '' : 'none'
      if (other !== undefined) {
        say(to, `${playerLabel(other)} ›`)
        next.setAttribute('aria-label', `Watch ${playerLabel(other)}`)
        next.style.color = next.style.borderColor = playerColor(other)
      }
      const words = asked ?? until
      say(line, words ?? '')
      line.style.display = words === undefined ? 'none' : ''
    },
  }
}

/** The dark while the eyes move from one body to the next. Under all that is written
 * on the screen, over all that is drawn. */
export const createLids = (mount: HTMLElement): { show(dark: number): void } => {
  const el = document.createElement('div')
  el.dataset.role = 'seat-lids'
  el.style.cssText = 'position:absolute;inset:0;background:#05070b;pointer-events:none;opacity:0;display:none'
  mount.prepend(el)
  let was = 0
  return {
    show(dark) {
      if (dark === was) return
      was = dark
      el.style.display = dark > 0 ? '' : 'none'
      el.style.opacity = String(dark)
    },
  }
}
