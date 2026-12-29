// Which button does what, for somebody who missed the line that said so (tricks.ts).
//
// One short row on the pause card, for the hands that are on the game: a keyboard, a
// controller, or both of them on one sofa. A controller's buttons are named as they
// have been set. Thumbs need no such row: their buttons say it themselves.

import { keyName } from '../input/keyNames'
import { buttonName, getButtonMap, type PadAction } from '../input/remap'
import type { HeldWith } from '../input/useKey'

/** What there is to do in a fight, in the order it is wanted. Walking is the stick. Four
 * letters are four keys, and one is one; the others are called the same everywhere. */
const DOES: readonly { does: string; key: string; action?: PadAction }[] = [
  { does: 'walk', key: 'WASD' }, // input/keyboard.ts
  { does: 'shoot', key: 'SPACE', action: 'attack' },
  { does: 'roll', key: 'F', action: 'roll' },
  { does: 'grenade', key: 'SHIFT', action: 'special' },
  { does: 'throw', key: 'Q', action: 'throw' },
  { does: 'use', key: 'E', action: 'interact' },
]

/** The row for one kind of hands. An action whose button was taken away is left out. */
export const keyRow = (on: HeldWith): { key: string; does: string }[] => {
  const map = getButtonMap()
  return DOES.flatMap(({ does, key, action }) => {
    if (on === 'keys') return [{ key: key.length === 1 || !action ? [...key].map(keyName).join('') : key, does }]
    const bound = action && map[action][0]
    return bound === undefined ? [] : [{ key: buttonName(bound), does }]
  })
}

export const KEY_ROW_CSS = `
.sf-keys{display:none;flex-direction:column;gap:6px;width:min(400px,100%);flex:none}
.sf-keys>div{text-align:center;text-wrap:balance;line-height:26px}
.sf-keys span{display:inline-flex;align-items:center;gap:5px;margin:0 6px;font:500 13px system-ui;color:#cfd3e0;white-space:nowrap}
.sf-keys kbd{box-sizing:border-box;min-width:22px;padding:2px 5px;border-radius:5px;border:1px solid #ffffff55;border-bottom-width:2px;
  background:#0c0e16;color:#fff;font:700 11px system-ui;text-align:center}`

export interface KeyRow {
  el: HTMLElement
  update(held: readonly HeldWith[]): void
}

export const createKeyRow = (): KeyRow => {
  const el = document.createElement('div')
  el.className = 'sf-keys'
  el.dataset.role = 'pause-keys'
  let written = ''
  return {
    el,
    update(held) {
      const rows = held.map(keyRow)
      const said = JSON.stringify(rows)
      if (said === written) return
      written = said
      el.style.display = rows.length > 0 ? 'flex' : 'none'
      el.replaceChildren(
        ...rows.map((row) => {
          const line = document.createElement('div')
          for (const { key, does } of row) {
            const cap = document.createElement('kbd')
            cap.textContent = key
            const pair = document.createElement('span')
            pair.append(cap, does)
            line.append(pair, ' ') // where it may break
          }
          return line
        }),
      )
    },
  }
}
