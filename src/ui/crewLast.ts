// The last screen, when more than one of you sat in front of it.
//
// It was always about whoever held the first controller: their gun, and what got them.
// Dov went down on floor three with the best gun of the evening, watched for six floors,
// and then read about somebody else's. So everybody here has a card, in the colour of
// the ring at their feet: the gun they fell with, and who did it.
//
// It asks nothing of the game that a player on this screen could not have seen.

import type { Entity } from '../game/entity'
import type { EntityId } from '../game/types'
import type { RenderView } from '../app/session'
import { seatOf } from '../app/sofa'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { markHudBox } from './hudRoom'
import { buildLoadout, type LoadoutMod } from './loadoutModel'
import { escapeHtml, inShort, type WeaponThumb } from './loadoutPanel'
import { createFallReader, type Culprit } from './whatGotYou'
import { rowsFor, type Row } from './whatGotYouPanel'

/** One of you, as they fell. */
export interface Stand {
  /** Their body, as it was when it left the world if it has. */
  body: Entity
  /** Who took their last bar of health. Absent: nobody here saw it. */
  fall?: readonly Culprit[]
}

/** Everybody who has played on this screen in this run, by seat; `fall` is the first
 * player's (screens.ts reads it for the card they have when they lie there alone).
 * Every frame: it counts the blows while they stand. Somebody whose controller went
 * dark, or who has been out of it since floor three, is still one of you. */
export const createStands = (): ((view: RenderView, fall: readonly Culprit[] | undefined) => Stand[]) => {
  let epoch = NaN
  let others = new Map<number, Stand & { read: ReturnType<typeof createFallReader> }>()
  return (view, fall) => {
    if (view.runEpoch !== epoch) others = new Map()
    epoch = view.runEpoch
    const { self, sofa = [] } = view
    for (const slot of new Set([...others.keys(), ...sofa])) {
      const body = view.entities.find((e) => seatOf(e) === slot) ?? others.get(slot)?.body
      if (!body || body === self) continue
      const one = others.get(slot) ?? { body, read: createFallReader() }
      others.set(slot, one)
      one.body = body
      one.fall = one.read({ ...view, self: body })
    }
    const all: Stand[] = [...(self ? [{ body: self, fall }] : []), ...others.values()]
    return all.sort((a, b) => seatOf(a.body) - seatOf(b.body))
  }
}

/** From everything to a gun and a name: each is what a shorter glass has room for. */
const LEVELS = [
  { who: 3, mods: 'named' },
  { who: 2, mods: 'named' },
  { who: 2, mods: 'small' },
  { who: 1, mods: 'small' },
  { who: 1, mods: 'none' },
] as const
type Level = (typeof LEVELS)[number]

const STYLE_ID = 'sf-last-style'
const CSS = `
.sf-last{display:none;grid-column:2 / 4;grid-row:1;box-sizing:border-box;width:100%;max-width:760px;min-height:0;max-height:100%;overflow:hidden;
  grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 8px;align-content:start;align-self:start;pointer-events:none}
.sf-last[data-wide]{grid-column:1 / -1;justify-self:center}
.sf-last__one{box-sizing:border-box;min-width:0;padding:4px 8px 5px;border-radius:10px;border:2px solid var(--who);background:#141822f2;
  display:flex;flex-direction:column;gap:4px;text-align:left;color:#e7e7ee;font:700 13px system-ui}
.sf-last[data-least]{gap:5px 8px}
.sf-last[data-least] .sf-last__one{padding:2px 8px 3px;gap:2px}
.sf-last__line{display:flex;align-items:center;gap:7px;min-width:0;white-space:nowrap}
.sf-last__head{flex-wrap:wrap;gap:0 7px}
.sf-last__who{flex:none;padding:0 5px;border-radius:3px;background:var(--who);color:#14161c;font:800 12px/16px system-ui}
.sf-last__face{flex:none;width:24px;height:20px;display:flex;align-items:center;justify-content:center;font-size:14px}
.sf-last__face img{max-width:100%;max-height:100%;object-fit:contain;image-rendering:pixelated}
.sf-last__name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.sf-last__gun{color:#ffd76a}
.sf-last__key{display:flex;gap:9px;font-size:12px;margin-left:auto;flex:none}
.sf-last__mods{display:flex;flex-wrap:wrap;gap:4px}
.sf-last__mod{display:flex;align-items:center;gap:4px;height:18px;padding:0 6px;border-radius:9px;border:1px solid var(--rim);background:#ffffff0a;font-size:11px}
.sf-last__hp{flex:none;margin-left:auto;color:#ff8a7a;font-size:12px}
`

const face = (row: Row, thumb?: (artKey: string) => string | undefined): string => {
  const url = row.art && thumb?.(row.art)
  return `<span class="sf-last__face">${url ? `<img src="${escapeHtml(url)}" alt="">` : row.glyph}</span>`
}

/** What did nothing on this gun is only its picture, as on the card of one alone. */
const mod = ({ id, icon, name, stacks, color, verdict }: LoadoutMod, named: boolean): string =>
  verdict.kind === 'inert'
    ? `<span class="sf-last__mod" data-mod-id="${id}" style="--rim:#6b6b76;opacity:.55">${icon}</span>`
    : `<span class="sf-last__mod" data-mod-id="${id}" style="--rim:${color}">${icon}${named ? ` ${escapeHtml(name)}` : ''}${stacks > 1 ? ` ×${stacks}` : ''}</span>`

export interface CrewLast {
  el: HTMLElement
  /** The run is over for all of these, or undefined while it is not. False: there is
   * only one of you, who has the whole screen (loadoutPanel.ts). `alone`: nothing
   * stands on the left of it. */
  update(stands: readonly Stand[] | undefined, nameOf: (archetype: string) => string, alone: boolean): boolean
  /** Every frame it is on the screen, with how large that is. */
  fit(width: number, height: number): void
}

/** `gunThumb`, `thumb`: the pictures of a gun, and of whoever did it (renderer.ts). */
export const createCrewLast = (gunThumb?: WeaponThumb, thumb?: (artKey: string) => string | undefined): CrewLast => {
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const el = document.createElement('div')
  el.className = 'sf-last'
  el.dataset.role = 'crew-last'
  markHudBox(el)
  let shown: readonly Stand[] = []
  let name = (archetype: string): string => archetype
  let fitted: string | undefined

  /** Its numbers go without "next shot": there is none. */
  const card = ({ body, fall }: Stand, level: Level): string => {
    const gun = buildLoadout(body)
    const labels = new Map<EntityId, string>(shown.map((s) => [s.body.id, playerLabel(seatOf(s.body))]))
    const names = { nameOf: name, selfId: body.id, teammate: (id: EntityId) => labels.get(id) }
    const rows = rowsFor(fall ?? [], names, level.who)
    const art = gun && gunThumb?.(gun.weaponId)
    const mods = level.mods === 'none' ? [] : (gun?.mods ?? [])
    return `<div class="sf-last__one" data-seat="${seatOf(body)}" style="--who:${playerColor(seatOf(body))}">
      <div class="sf-last__line sf-last__head"><span class="sf-last__who">${playerLabel(seatOf(body))}</span>${
        gun ? `${art ? `<span class="sf-last__face"><img src="${escapeHtml(art)}" alt=""></span>` : ''}<span class="sf-last__name sf-last__gun">${escapeHtml(gun.name)}</span>` : ''
      }${gun && level.mods === 'named' ? `<span class="sf-last__key">${inShort({ ...gun, statsScope: 'every shot' })}</span>` : ''}</div>
      ${mods.length ? `<div class="sf-last__mods">${mods.map((m) => mod(m, level.mods === 'named')).join('')}</div>` : ''}
      ${rows.map((r) => `<div class="sf-last__line" data-culprit>${face(r, thumb)}<span class="sf-last__name">${escapeHtml(r.name)}</span><span class="sf-last__hp">${r.hp}</span></div>`).join('')}
    </div>`
  }
  const draw = (level: Level): void => {
    el.toggleAttribute('data-least', level.mods === 'none')
    el.innerHTML = shown.map((s) => card(s, level)).join('')
  }

  return {
    el,
    update(stands, nameOf, alone) {
      const together = !!stands && stands.length > 1
      if (together && !shown.length) {
        // As they fell, once: nothing on it changes any more.
        shown = [...stands]
        name = nameOf
        fitted = undefined
        el.style.display = 'grid'
        draw(LEVELS[0])
      } else if (!together && shown.length) {
        shown = []
        el.style.display = 'none'
        el.replaceChildren()
      }
      el.toggleAttribute('data-wide', alone)
      return together
    },
    fit(width, height) {
      const glass = `${width}x${height}`
      if (glass === fitted || !shown.length) return
      fitted = glass
      for (const level of LEVELS) {
        draw(level)
        if (el.scrollHeight <= el.clientHeight) return
      }
    },
  }
}
