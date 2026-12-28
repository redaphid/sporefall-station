// WHAT GOT YOU, beside the loadout on the run-over screen: a face, a name and a
// bar for each dealer, worst first (whatGotYou.ts counts them). The bars say it
// at a glance; the numbers are there for whoever wants to argue.

import type { EntityId } from '../game/types'
import { markHudBox } from './hudRoom'
import { escapeHtml } from './loadoutPanel'
import type { Culprit } from './whatGotYou'

/** Rows that fit beside the loadout on the shortest phone. */
export const MAX_ROWS = 3

/** The hazard a status comes from: it has a name and a picture, a status has neither. */
const FROM: ReadonlyMap<string, string> = new Map([['burning', 'fire']])
/** Statuses with nothing in the world to point at. */
const BARE: ReadonlyMap<string, Pick<Row, 'name' | 'glyph'>> = new Map([
  ['poisoned', { name: 'Poison', glyph: '☠️' }],
  ['electrified', { name: 'Live water', glyph: '⚡' }],
])

/** What a status is called in the hands of whoever put it on you. */
const HELD: ReadonlyMap<string, Pick<Row, 'name' | 'art' | 'glyph'>> = new Map([
  ['burning', { name: 'fire', art: 'fire', glyph: '🔥' }],
  ['electrified', { name: 'spark', glyph: '⚡' }],
])

export interface Row {
  name: string
  hp: number
  last: boolean
  /** Art key of the picture, or `glyph` when there is none to show. */
  art?: string
  glyph: string
}

export interface Names {
  /** Themed name of an archetype. */
  nameOf(archetype: string): string
  /** What the locator calls a teammate, by entity id. */
  teammate(id: EntityId): string | undefined
  selfId?: EntityId
}

/** Whom to name: the worst few, and always the one that landed last, since that is
 * the one you saw. With room for one it is whoever did most of it. */
const named = (culprits: readonly Culprit[], room: number): Culprit[] => {
  const worst = culprits.slice(0, room)
  const last = culprits.find((c) => c.last)
  if (last && room > 1 && !worst.includes(last)) worst[worst.length - 1] = last
  return worst
}

/** The rows to draw, where there is room for so many. */
export const rowsFor = (culprits: readonly Culprit[], names: Names, room = MAX_ROWS): Row[] =>
  named(culprits, room).map(({ by, byPlayer, hp, last }) => {
    const row = { hp, last }
    if (byPlayer !== undefined) {
      const who = names.teammate(byPlayer) ?? 'A teammate'
      const held = by === undefined ? undefined : HELD.get(by)
      if (held) return { ...row, ...held, name: `${who}'s ${held.name}` }
      const name = byPlayer === names.selfId ? 'Your own blast' : who
      return { ...row, name, art: by, glyph: '💥' }
    }
    if (by === undefined) return { ...row, name: 'Somebody long gone', glyph: '👻' }
    const bare = BARE.get(by)
    if (bare) return { ...row, ...bare }
    const art = FROM.get(by) ?? by
    return { ...row, name: names.nameOf(art), art, glyph: '👾' }
  })

export interface WhatGotYouPanel {
  el: HTMLElement
  /** The fall to show, or undefined for none. */
  update(culprits: readonly Culprit[] | undefined, names: Names): void
  /** Every frame it is on the screen, with how high the row is that it stands in. */
  fit(room: number): void
}

const GAP = 5
/** What "last blow" takes for a line of its own. */
const OWN_LINE = 12

const rowHtml = (row: Row, most: number, thumb?: (artKey: string) => string | undefined): string => {
  const url = row.art && thumb?.(row.art)
  const face = url
    ? `<img src="${escapeHtml(url)}" alt="" style="max-width:100%;max-height:100%;image-rendering:pixelated">`
    : `<span style="font-size:16px">${row.glyph}</span>`
  return `<div data-culprit style="flex:none;width:100%;display:flex;gap:7px;align-items:center;text-align:left">
      <div style="flex:none;width:28px;height:28px;display:flex;align-items:center;justify-content:center;
        border-radius:6px;background:#ffffff0c;overflow:hidden">${face}</div>
      <div style="flex:1;min-width:0">
        <div style="font:700 12px/15px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(row.name)}</div>
        <div style="display:flex;align-items:center;gap:6px;height:14px">
          <div data-track style="flex:1;display:flex">
            <div data-bar style="width:${Math.max(3, Math.round((row.hp / most) * 100))}%;height:7px;border-radius:0 3px 3px 0;background:#e0483f"></div>
          </div>
          <span style="flex:none;min-width:2em;text-align:right;font:800 12px/14px system-ui">${row.hp}</span>
        </div>
        ${row.last ? '<div data-last style="flex:1;font:11px/12px system-ui;color:#c4c8d4">last blow</div>' : ''}
      </div>
    </div>`
}

/** `thumb`: an entity's picture by art key (renderer.entityThumb). */
export const createWhatGotYouPanel = (thumb?: (artKey: string) => string | undefined): WhatGotYouPanel => {
  const el = document.createElement('div')
  el.dataset.role = 'what-got-you'
  markHudBox(el)
  // It lives in the run-over screen's middle row, right of the loadout. The
  // column wraps out of sight, so where a phone is too short a row goes whole.
  // The shadow is the card's edge: padding would cost a short phone that row.
  el.style.cssText =
    `grid-column:3;grid-row:1;display:none;flex-flow:column wrap;gap:${GAP}px;align-self:start;min-height:0;max-height:100%;max-width:210px;overflow:hidden;` +
    'background:#0e1018;box-shadow:0 0 0 6px #0e1018;border-radius:5px;pointer-events:none;color:#e7e7ee'
  let shown: readonly Culprit[] | undefined
  let fitted: number | undefined
  /** A line for each of them, however they are stacked at the moment. */
  let line = new Map<Culprit, HTMLElement>()
  return {
    el,
    update(culprits, names) {
      if (culprits === shown) return
      shown = culprits
      fitted = undefined
      el.style.display = culprits?.length ? 'flex' : 'none'
      if (!culprits?.length) return
      const rows = rowsFor(culprits, names)
      const most = Math.max(...rows.map((r) => r.hp))
      el.innerHTML =
        '<div style="flex:none;width:100%;font:700 11px/13px system-ui;letter-spacing:.1em;color:#aeb2be;text-align:left">WHAT GOT YOU</div>' +
        rows.map((r) => rowHtml(r, most, thumb)).join('') +
        `<div data-spare style="flex:none;width:100%;height:${OWN_LINE - GAP}px;display:none"></div>`
      const lines = el.querySelectorAll<HTMLElement>('[data-culprit]')
      line = new Map(named(culprits, MAX_ROWS).map((c, i) => [c, lines[i]]))
    },
    fit(room) {
      if (!shown?.length || room === fitted || !(room > 0)) return
      fitted = room
      // What does not fit stays, wrapped out of sight, so how much room this asks for
      // does not hang on how much it got. What does fit stands first.
      const spare = el.querySelector<HTMLElement>('[data-spare]')!
      const last = el.querySelector<HTMLElement>('[data-last]')
      const track = last?.closest('[data-culprit]')?.querySelector<HTMLElement>('[data-track]')
      const fits = (n: number, tight: boolean): boolean => {
        // Before anybody is left out, "last blow" gives up its line and takes its bar's place.
        if (last && track) {
          if (tight) track.before(last)
          else track.parentElement!.after(last)
          track.style.display = tight ? 'none' : 'flex'
          spare.style.display = tight ? 'block' : 'none'
        }
        const title = (el.firstElementChild as HTMLElement).offsetHeight
        return named(shown!, n).reduce((sum, c) => sum + GAP + line.get(c)!.offsetHeight, title) <= room
      }
      let n = line.size
      while (!fits(n, false) && !fits(n, true) && n > 1) n--
      el.append(...new Set([...named(shown, n), ...line.keys()].map((c) => line.get(c)!)), spare)
    },
  }
}
