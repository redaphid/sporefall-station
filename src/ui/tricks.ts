// The line that names a button nobody has mentioned: one key, a few words, at the
// foot of the screen where the first two stood (firstSteps.ts). When to say it, and
// when no longer, is tricksModel.ts. It keeps out of the way of everything: with no
// room to stand it says nothing, and the moment is not counted as told.

import { keyName } from '../input/keyNames'
import { buttonName, getButtonMap } from '../input/remap'
import { bodyBox, keyCap } from './firstSteps'
import { hudBoxes, markHudBox, NEWS, stageBox, standsAt } from './hudRoom'
import { meets, type Box, type CameraState } from './locatorModel'
import type { Trick, TrickHands } from './tricksModel'

const INK = '#ffd76a'
/** What it does for you, not what it is called: the button's name stands before it. */
const WORDS: Record<Trick, string> = { roll: 'roll through it', grenade: 'lob a grenade', throw: 'throw what you carry' }
const KEYS: Record<Trick, string> = { roll: 'F', grenade: 'SHIFT', throw: 'Q' } // input/keyboard.ts
const ACTION = { roll: 'roll', grenade: 'special', throw: 'throw' } as const

/** The button that does it in these hands, as the player has set it. */
export const trickKey = (trick: Trick, hands: TrickHands): string | undefined => {
  if (hands === 'keys') return trick === 'grenade' ? KEYS[trick] : keyName(KEYS[trick])
  const [bound] = getButtonMap()[ACTION[trick]]
  return bound === undefined ? undefined : buttonName(bound)
}

/** Heights it may rest at: at the foot, or a little higher when that is taken. */
const RISE = [26, 66, 106]

export interface TrickLineFrame {
  say: Trick | undefined
  hands: TrickHands | undefined
  /** Something else worth a word, when there is no button to name. */
  words?: string
  /** Bodies that must not lie under it: the player's own, and everybody who is down. */
  bodies: readonly { x: number; y: number }[]
  cam: CameraState
}

/** Shows the line, if there is one and it has room. Answers whether it stands there. */
export const createTrickLine = (mount: HTMLElement): ((f: TrickLineFrame) => boolean) => {
  /** The screen less its notches. */
  const safe = document.createElement('div')
  safe.dataset.role = 'trick-room'
  safe.style.cssText =
    'position:absolute;pointer-events:none;inset:var(--sf-safe-top, 0px) var(--sf-safe-right, 0px) var(--sf-safe-bottom, 0px) var(--sf-safe-left, 0px)'
  mount.appendChild(safe)
  const el = document.createElement('div')
  el.dataset.role = 'trick'
  el.style.cssText =
    'position:absolute;left:50%;transform:translateX(-50%);pointer-events:none;display:none;align-items:center;gap:8px;padding:5px 12px 5px 6px;' +
    `border-radius:10px;background:#0c0e16b8;color:${INK};font:700 14px system-ui;white-space:nowrap;text-shadow:0 1px 2px #000`
  safe.appendChild(el)
  let written = ''
  let rise: number | undefined

  const hide = (): false => {
    if (el.style.display !== 'none') el.style.display = 'none'
    rise = undefined
    return false
  }

  return ({ say, hands, words, bodies, cam }) => {
    const key = say && hands && trickKey(say, hands)
    const line = say && key ? { key, words: WORDS[say] } : words ? { words } : undefined
    if (!line) return hide()
    const now = JSON.stringify(line)
    if (written !== now) {
      written = now
      el.innerHTML = line.key ? keyCap(line.key, line.key.length > 2 ? line.key.length * 9 + 14 : 0) : ''
      const said = document.createElement('span')
      said.textContent = line.words
      if (!line.key) said.style.padding = '4px 0 4px 6px'
      el.append(said)
    }
    if (el.style.display !== 'flex') el.style.display = 'flex'
    const box = stageBox(el)
    const room = stageBox(safe)
    if (!box || !room) return hide()
    const [w, h] = [box.right - box.left, box.bottom - box.top]
    const middle = (room.left + room.right) / 2
    const at = (up: number): Box => ({ left: middle - w / 2, right: middle + w / 2, top: room.bottom - up - h, bottom: room.bottom - up })
    const taken = [...hudBoxes(mount, el), ...bodies.map((b) => bodyBox(b.x, b.y, cam)), ...NEWS.flatMap((who) => standsAt(mount, who) ?? [])]
    const free = (up: number): boolean => !taken.some((t) => meets(t, at(up)))
    const spot = rise !== undefined && free(rise) ? rise : RISE.find(free)
    if (spot === undefined) {
      // Laid out but not to be seen, so that it can be measured again next time.
      el.style.visibility = 'hidden'
      delete el.dataset.hudBox
      rise = undefined
      return false
    }
    rise = spot
    el.style.visibility = 'visible'
    el.style.bottom = `${spot}px`
    markHudBox(el, 'trick') // arrows and tags keep off it
    return true
  }
}
