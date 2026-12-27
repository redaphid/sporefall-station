// Everybody's gun, while the run stands still.
//
// The pause card used to be about one gun, and it was never yours if you sat on the left.
// Bram asked four times which one the magnet was on. With more than one player at this
// screen each has a card here in their own colour: the gun, its numbers, and its mods in
// the order they fire, to be put in another.
//
// A controller walks its own player's chips and nobody else's; it cannot even get there.
// A finger or a mouse belongs to whoever is nearest, and reaches them all.

import type { Entity } from '../game/entity'
import { weaponStack } from '../game/systems/inventory'
import { previewSwaps, type SwapQueues } from '../input/modSwapQueue'
import { perSeat, seatOf } from '../app/sofa'
import type { RenderView } from '../app/session'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { fallOf } from './downedModel'
import type { PadReading } from './gamepadMenu'
import { buildLoadout } from './loadoutModel'
import { escapeHtml, inShort, type WeaponThumb } from './loadoutPanel'
import { buildSequence, type SequenceEntry } from './sequenceModel'
import { createSequenceStrip, stripChips, type SequenceStrip } from './sequenceStrip'

/** Short boxes with four on the sofa set the measure: a card is its name, a row of
 * chips, and hardly a hair more. With room to spare the chips grow until a thumb or
 * somebody at the far end of the sofa is happy: `--n` cards share the height, and the
 * `--m` chips of one its width. */
export const CREW_CSS = `
.sf-crew{width:min(340px,100%);display:flex;flex-direction:column;gap:clamp(4px,1.5cqh,8px)}
.sf-crew__gun{--sf-chip:clamp(16px,min((100cqh - 78px) / var(--n) - 48px,(100cqi - 12px) / var(--m) - 8px),38px);container-type:inline-size;box-sizing:border-box;padding:4px 8px 5px;border-radius:10px;background:#141822f2;border:2px solid var(--who);
  text-align:left;color:#e7e7ee;font:700 13px system-ui}
.sf-crew__head{display:flex;align-items:center;gap:7px;height:20px;white-space:nowrap}
.sf-crew__who{flex:none;padding:0 5px;border-radius:3px;background:var(--who);color:#14161c;font:800 12px/16px system-ui}
.sf-crew__head img{flex:none;width:24px;height:20px;object-fit:contain;image-rendering:pixelated}
.sf-crew__name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;color:#ffd76a}
.sf-crew__key{flex:none;margin-left:auto;display:flex;gap:8px;font-size:12px}
.sf-crew__but{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;color:#ff9a7a;font-weight:600}
.sf-crew__none{height:var(--sf-chip);display:flex;align-items:center;color:#8b8b96;font:italic 500 12px system-ui}
.sf-crew__gun[data-out] .sf-crew__chips{opacity:.35;pointer-events:none}
.sf-crew__hint{color:#cfd3e0;font:500 13px system-ui;text-shadow:0 1px 3px #000}
@container (max-height:560px) and (min-width:480px){.sf-crew{width:100%}}
@container (max-width:380px){.sf-crew__mod~.sf-crew__key{display:none}}
@container (max-width:280px){.sf-crew__key>:nth-child(3){display:none}}
@container (max-height:440px){.sf-crew[data-n="4"] .sf-crew__hint{display:none}}
`

/** The gun as it will be once the queued moves are through. */
const sorted = (e: Entity, order: <T>(mods: readonly T[]) => T[]): Entity => {
  const stack = weaponStack(e)
  if (!stack?.mods) return e
  const inventory = e.loadout!.inventory.map((s) => (s === stack ? { ...s, mods: order(stack.mods!) } : s))
  return { ...e, loadout: { ...e.loadout!, inventory } }
}

const chipWords = ({ icon, name, stacks, live, verdict }: SequenceEntry): string =>
  `<span class="sf-crew__name sf-crew__mod" style="color:#fff">${icon} ${escapeHtml(name)}${stacks > 1 ? ` ×${stacks}` : ''}</span>` +
  (live && !verdict ? '' : `<span class="sf-crew__but">${escapeHtml(verdict ?? 'in the bag')}</span>`)

interface Card {
  el: HTMLElement
  head: HTMLElement
  none: HTMLElement
  strip: SequenceStrip
  /** Whose it is at the moment. */
  slot: number
  /** Where that player's controller stands among the chips. Nowhere: it is with the buttons. */
  at?: number
  said: string
}

export interface CrewGuns {
  el: HTMLElement
  /** How many cards there are; with one there is nothing to tell apart. */
  update(view: RenderView, beside: readonly number[], first: number | undefined): number
  /** The menu has just come up: nobody stands anywhere, nobody holds a chip. */
  reset(): void
  /** What a controller pressed. True: that was among its own player's chips. */
  press(slot: number | null | undefined, pressed: PadReading): boolean
}

export const createCrewGuns = (queues: SwapQueues, weaponThumb?: WeaponThumb): CrewGuns => {
  const el = document.createElement('div')
  el.className = 'sf-crew'
  el.dataset.role = 'crew-guns'
  const hint = document.createElement('div')
  hint.className = 'sf-crew__hint'
  hint.textContent = '▲▼ to your own mods, then press two to swap them'

  const div = (cls: string): HTMLElement => {
    const d = document.createElement('div')
    d.className = cls
    return d
  }
  const card = (): Card => {
    const c: Card = {
      el: div('sf-crew__gun'),
      head: div('sf-crew__head'),
      none: div('sf-crew__none'),
      strip: createSequenceStrip((a, b) => queues.of(c.slot).push(a, b), { compact: true, chip: 'var(--sf-chip)' }),
      slot: -1,
      said: '',
    }
    c.none.textContent = 'No mods yet'
    c.strip.el.classList.add('sf-crew__chips')
    c.strip.el.style.marginTop = '4px'
    c.el.append(c.head, c.strip.el, c.none)
    return c
  }
  const seats = perSeat(card)
  let cards: Card[] = []

  const chipsOf = (c: Card): HTMLButtonElement[] => (c.el.dataset.out === undefined ? stripChips(c.strip) : [])

  /** Their ring, on the chip they stand on. The strip draws its chips anew when it likes. */
  const ring = (c: Card): void => {
    const last = chipsOf(c).length - 1
    if (c.at !== undefined) c.at = last < 0 ? undefined : Math.min(c.at, last)
    for (const [i, chip] of stripChips(c.strip).entries()) {
      const outline = i === c.at ? `3px solid ${playerColor(c.slot)}` : ''
      if (chip.style.outline === outline) continue
      chip.style.outline = outline
      chip.style.outlineOffset = outline && '1px'
    }
  }

  const paint = (c: Card, view: RenderView, e: Entity): void => {
    const order = <T>(mods: readonly T[]): T[] => previewSwaps(mods, queues.of(c.slot).pending())
    const chips = buildSequence(e, view.simTick ?? view.tick, order)
    const fall = fallOf(view, e)
    if (fall) {
      c.el.dataset.out = ''
      c.strip.drop()
    } else delete c.el.dataset.out
    c.el.style.setProperty('--m', String(chips?.entries.length ?? 1))
    c.strip.update(chips)
    c.none.style.display = chips ? 'none' : ''
    ring(c)
    // Pictures need words, and there is room for those of one: the one in the hand, or under it.
    // The numbers stay beside them while there is width, for they are what the order is about.
    const on = c.at ?? c.strip.picked()
    const chip = on === undefined ? undefined : chips?.entries[on]
    const gun = fall ? null : buildLoadout(sorted(e, order))
    const thumb = weaponThumb?.(e.combat?.weapon ?? 'fists')
    const said =
      `<span class="sf-crew__who">${playerLabel(c.slot)}</span>${thumb ? `<img src="${thumb}" alt="">` : ''}` +
      (fall ? `<span class="sf-crew__but">${escapeHtml(fall.head)}</span>`
      : chip ? chipWords(chip)
      : gun ? `<span class="sf-crew__name">${escapeHtml(gun.name)}</span>`
      : '') +
      (gun ? `<span class="sf-crew__key">${inShort(gun)}</span>` : '')
    if (said === c.said) return
    c.said = said
    c.head.innerHTML = said
  }

  return {
    el,
    update(view, beside, first) {
      const now = seats({ ...view, sofa: beside }).flatMap(([e, c]) => (e?.playerCtl ? [[e, c] as const] : []))
      cards = now.map(([, c]) => c)
      el.style.setProperty('--n', String(cards.length))
      el.dataset.n = String(cards.length)
      if (cards.length < 2) return cards.length
      for (const [e, c] of now) {
        if (c.slot !== seatOf(e)) {
          c.slot = seatOf(e)
          c.at = undefined
          c.el.dataset.seat = String(c.slot)
          c.el.style.setProperty('--who', playerColor(c.slot))
        }
        const order = c.slot === first ? '-1' : ''
        if (c.el.style.order !== order) c.el.style.order = order
        paint(c, view, e)
      }
      const kids = [...cards.map((c) => c.el), hint]
      if (kids.length !== el.childElementCount || kids.some((k, i) => el.children[i] !== k)) el.replaceChildren(...kids)
      return cards.length
    },
    reset() {
      for (const c of cards) {
        c.at = undefined
        c.strip.drop()
      }
      el.scrollTop = 0
    },
    press(slot, { up, down, left, right, confirm, back }) {
      const c = cards.length > 1 ? cards.find((one) => one.slot === slot) : undefined
      const chips = c ? chipsOf(c) : []
      if (!c || chips.length === 0) return false
      if (c.at === undefined) {
        if (!up && !down) return false
        c.at = 0
      } else if (up || down) {
        c.at = undefined
        c.strip.drop()
      } else if (left !== right) c.at = (c.at + (right ? 1 : -1) + chips.length) % chips.length
      else if (confirm) chips[c.at].click()
      // The first B puts the chip back. The next one is everybody's, and resumes.
      else if (back && c.strip.picked() !== undefined) c.strip.drop()
      else return false
      ring(c)
      if (c.at !== undefined) chipsOf(c)[c.at]?.scrollIntoView({ block: 'nearest' })
      return true
    },
  }
}
