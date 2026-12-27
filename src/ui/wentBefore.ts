// WENT BEFORE YOU, on the last screen: across the gun from what got you stand the
// ones who fell in this run (game/went.ts counts them). A face, a name and how many.
// Nobody is accused and nothing is scored. The cook is on it as well.

import type { Went } from '../game/went'
import { markHudBox } from './hudRoom'
import { escapeHtml } from './loadoutPanel'

/** Rows there are when there is room for them. */
export const MOST_ROWS = 3

export interface Fallen {
  archetype: string
  count: number
}

/** The kinds that fell, in the order each first did. Undefined for anything that is
 * not a whole count: better no number than one that is off. */
export const fallenIn = (went: unknown): Fallen[] | undefined => {
  if (typeof went !== 'object' || went === null || Array.isArray(went)) return undefined
  const fallen = Object.entries(went).map(([archetype, count]) => ({ archetype, count: count as number }))
  return fallen.every(({ count }) => Number.isSafeInteger(count) && count > 0) ? fallen : undefined
}

/** Who gets a row where there is room for `room`, and how many go without one. Those
 * you met by the dozen come first, but the last row is for whoever there was fewest
 * of, and of those the one you met last: the Alpha, or somebody with a ladle. */
export const rowsFor = (fallen: readonly Fallen[], room: number): { rows: Fallen[]; more: number } => {
  const byMany = [...fallen].sort((a, b) => b.count - a.count)
  const rows = byMany.length <= room ? byMany : room < 2 ? byMany.slice(0, room) : [...byMany.slice(0, room - 1), byMany.at(-1)!]
  return { rows, more: byMany.reduce((n, f) => n + f.count, 0) - rows.reduce((n, f) => n + f.count, 0) }
}

export interface WentBeforePanel {
  el: HTMLElement
  /** Who fell, or undefined for a run that is not over, or that nobody counted. */
  update(went: Went | undefined, nameOf: (archetype: string) => string): void
  /** Every frame it is on the screen. `room` is how high the whole screen is: with too
   * little of it there are fewer rows, and the last line still makes the sum right. */
  fit(room: number): void
}

const rowHtml = ({ archetype, count }: Fallen, nameOf: (archetype: string) => string, url?: string): string =>
  `<div data-fallen style="flex:none;display:flex;gap:7px;align-items:center">
      <div style="flex:none;width:28px;height:28px;display:flex;align-items:center;justify-content:center;
        border-radius:6px;background:#ffffff0c;overflow:hidden">${
          url
            ? `<img src="${escapeHtml(url)}" alt="" style="max-width:100%;max-height:100%;image-rendering:pixelated">`
            : '<span style="font-size:16px">👾</span>'
        }</div>
      <div style="flex:1;min-width:0">
        <div style="font:700 12px/15px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(nameOf(archetype))}</div>
        <div style="font:800 12px/14px system-ui;color:#c4c8d4">×${count}</div>
      </div>
    </div>`

/** `thumb`: an entity's picture by art key (renderer.entityThumb). */
export const createWentBeforePanel = (thumb?: (artKey: string) => string | undefined): WentBeforePanel => {
  const el = document.createElement('div')
  el.dataset.role = 'went-before'
  markHudBox(el)
  // Left of the gun, where the ring round a fallen player's body is while there is
  // still hope. The shadow is the card's edge, as across the gun.
  el.style.cssText =
    'grid-column:1;grid-row:1;display:none;flex-direction:column;gap:5px;align-self:start;justify-self:end;min-height:0;max-height:100%;' +
    'box-sizing:border-box;width:100%;max-width:150px;overflow:hidden;' +
    'background:#0e1018;box-shadow:0 0 0 6px #0e1018;border-radius:5px;pointer-events:none;color:#e7e7ee;text-align:left'
  let shown: string | undefined
  let fallen: readonly Fallen[] = []
  let name = (archetype: string): string => archetype
  let fitted: number | undefined

  const draw = (room: number): void => {
    const { rows, more } = rowsFor(fallen, room)
    el.style.display = rows.length ? 'flex' : 'none'
    el.innerHTML =
      '<div style="flex:none;font:700 11px/13px system-ui;letter-spacing:.06em;color:#aeb2be;white-space:nowrap">WENT BEFORE YOU</div>' +
      rows.map((row) => rowHtml(row, name, thumb?.(row.archetype))).join('') +
      (more ? `<div data-more style="flex:none;font:12px/14px system-ui;color:#c4c8d4">and ${more} more</div>` : '')
  }

  return {
    el,
    update(went, nameOf) {
      // A guest hears it anew with every word from the host.
      const now = JSON.stringify(went)
      if (now === shown) return
      shown = now
      name = nameOf
      fallen = fallenIn(went) ?? []
      fitted = undefined
      draw(MOST_ROWS)
    },
    fit(room) {
      if (room === fitted || !fallen.length) return
      fitted = room
      for (let rows = MOST_ROWS; rows >= 0; rows--) {
        draw(rows)
        if (el.scrollHeight <= el.clientHeight) return
      }
    },
  }
}
