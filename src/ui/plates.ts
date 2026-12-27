// A plate for everybody else on the sofa: in their own colour, in a corner of their own.
// Same words, same order as player one's corner (hud.ts), so nobody has to learn two.
//
// A plate looks for a corner with nothing in it and stays there: people learn where to
// look. On a TV that is the bottom ones. On a phone somebody's thumbs may live there.
//
// Whoever walks behind one shines through it: no number is worth losing your own feet.

import { eyesOf, type RenderView } from '../app/session'
import { cameraRect } from '../game/stairs'
import { TILE_PX } from '../render/art'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { hudBoxes, markHudBox, markVeiled, stageBox } from './hudRoom'
import { meets, projectToScreen, type Box, type CameraState } from './locatorModel'
import { createPlateReader, type Plate } from './plateModel'
import { say } from './say'

const STYLE = `
[data-role=plate]{position:absolute;width:168px;color:#eee;font:13px system-ui;text-shadow:0 1px 2px #000;pointer-events:none;transition:opacity .15s}
.sf-life{display:flex;gap:2px;height:16px;font:800 12px/16px system-ui}
.sf-who{padding:0 5px;border-radius:3px;color:#14161c;text-shadow:none}
.sf-bar{position:relative;flex:1;box-sizing:border-box;border:1px solid #000;background:#1c1f26cc;border-radius:3px;overflow:hidden}
.sf-bar>i{position:absolute;inset:0 auto 0 0;transition:width .15s}
.sf-bar>i:first-child{background:#ffd9a0;transition:width .5s .25s}
.sf-better>i:first-child{transition:none}
.sf-bar>b{position:absolute;right:5px;line-height:14px;color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000}
[data-role=plate]>div{margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-role=plate]>.sf-mods{white-space:normal}
[data-role=plate]>.sf-fell{white-space:normal;text-wrap:balance}
.sf-fell b{display:block;font:700 14px system-ui;color:#ff8a80}
.sf-mods{font-size:14px;display:flex;flex-wrap:wrap;gap:0 5px}
.sf-things{display:flex;gap:4px;font-size:11px}
.sf-things>span{padding:1px 6px;border:1px solid #ffffff1f;border-radius:4px;background:#00000073;color:#c9c9c9}
.sf-things>.sf-hand{border-color:#d4af3799;background:#151009c0;color:#e8c96a}`

const GREEN = 'linear-gradient(#7fd17f,#4a9a4a)'
const RED = 'linear-gradient(#d17f7f,#9a4a4a)'

/** Icons in a plate's row before the rest is a number. */
export const MOST_MODS = 8
/** A phone with three or more playing on it: on a glass lower than this a plate for each
 * of them would lie over somebody, so it says only what a fight asks for: who, how
 * much, and what is on the gun. */
const LOW_GLASS = 480

export const modWords = (mods: Plate['mods'], tight: boolean): string[] => {
  const words = mods.map((m) => (m.stacks > 1 && !tight ? `${m.icon}×${m.stacks}` : m.icon))
  const most = tight ? MOST_MODS - 1 : MOST_MODS
  return words.length > most ? [...words.slice(0, most - 1), `+${words.length - most + 1}`] : words
}

/** Clear space round a plate, and to the edge of the glass. */
const GAP = 12
const APART = 8

/** Where a plate may stand, best first: the bottom corners, the next place along the
 * bottom, then the sides, from the bottom up. */
export const plateSpots = (glass: Box, { w, h }: { w: number; h: number }): Box[] => {
  const [left, right, low] = [glass.left + GAP, glass.right - GAP - w, glass.bottom - GAP - h]
  const at = (x: number, y: number): Box => ({ left: x, top: y, right: x + w, bottom: y + h })
  const spots = [at(right, low), at(left, low), at(right - w - APART, low), at(left + w + APART, low)]
  for (let y = low - h - APART; y >= glass.top + GAP; y -= h + APART) spots.push(at(right, y), at(left, y))
  return spots
}

/** The first spot with nothing in it. `was` keeps its place while it can, whatever has
 * become free since. None free: none, and no plate. */
export const plateSpot = (glass: Box, size: { w: number; h: number }, taken: readonly Box[], was?: number): number | undefined => {
  const on = (s: Box): boolean => s.left >= glass.left && s.right <= glass.right && s.top >= glass.top
  const free = plateSpots(glass, size).map((s) => on(s) && !taken.some((t) => meets(t, s)))
  if (was !== undefined && free[was]) return was
  const first = free.indexOf(true)
  return first < 0 ? undefined : first
}

/** What the camera sees, as main.ts has it. */
export type Screen = Pick<CameraState, 'x' | 'y' | 'zoom' | 'screenW' | 'screenH'>

/** Where everybody's figure stands on the glass: feet at their spot, a tile and a half high. */
const figures = (view: RenderView, screen: Screen): Box[] => {
  const cam = { ...screen, ...cameraRect(view.level, eyesOf(view)?.pos.x ?? screen.x) }
  const tile = TILE_PX * screen.zoom
  return view.entities
    .filter((e) => e.playerCtl && !e.dead)
    .map((e) => projectToScreen(e.pos.x, e.pos.y, cam))
    .map(({ x, y }) => ({ left: x - tile / 3, right: x + tile / 3, top: y - tile * 1.4, bottom: y + tile / 8 }))
}
/** How much of a plate is left while somebody is behind it. */
const THIN = '0.3'

interface Drawn {
  el: HTMLElement
  update(p: Plate, tight: boolean): void
  spot?: number
}

/** `el` holds these, each a word and its class. Written only when it changes. */
const fill = (el: HTMLElement, words: string[][]): void => {
  const key = words.join('|')
  if (el.dataset.key === key) return
  el.dataset.key = key
  el.replaceChildren(
    ...words.map(([text, name = '']) => {
      const s = document.createElement('span')
      s.className = name
      s.textContent = text
      return s
    }),
  )
}

const draw = (slot: number): Drawn => {
  const el = document.createElement('div')
  el.dataset.role = 'plate'
  el.dataset.slot = String(slot)
  el.innerHTML = `<div class="sf-life"><b class="sf-who"></b><div class="sf-bar"><i></i><i></i><b></b></div></div><div></div><div></div><div class="sf-mods"></div><div class="sf-things"></div><div class="sf-fell"><b></b><span></span></div>`
  const [life, gun, purse, mods, things, fell] = [...el.children] as HTMLElement[]
  const [name, bar] = [...life.children] as HTMLElement[]
  const [lost, left, hp] = [...bar.children] as HTMLElement[]
  const [head, tail] = [...fell.children] as HTMLElement[]
  name.style.background = playerColor(slot)
  say(name, playerLabel(slot))
  const show = (part: HTMLElement, on: boolean): void => {
    const display = on ? '' : 'none'
    if (part.style.display !== display) part.style.display = display
  }
  let had = 0
  return {
    el,
    update(p, tight) {
      if (p.share !== had) {
        // What was just lost stays pale for a moment. What comes back leaves nothing behind.
        bar.classList.toggle('sf-better', p.share > had)
        lost.style.width = left.style.width = `${(p.share * 100).toFixed(1)}%`
        had = p.share
      }
      const color = p.little ? RED : GREEN
      if (left.dataset.color !== color) left.style.background = left.dataset.color = color
      say(hp, p.fall ? '' : String(p.hp))
      for (const part of [gun, purse]) show(part, !p.fall && !tight)
      show(mods, !p.fall && p.mods.length > 0)
      show(things, !p.fall && !tight && p.things.length > 0)
      show(fell, !!p.fall)
      if (p.fall) {
        say(head, p.fall.head)
        say(tail, tight ? '' : p.fall.tail)
        return
      }
      say(gun, p.gun)
      say(purse, p.purse)
      fill(mods, modWords(p.mods, tight).map((m) => [m]))
      fill(things, [...p.things.map((t) => [`${t.name}\u00a0${t.qty}`, t.inHand ? 'sf-hand' : '']), ...(p.more ? [[`+${p.more}`]] : [])])
    },
  }
}

export const createPlates = (mount: HTMLElement): { update(view: RenderView, screen?: Screen): void } => {
  const safe = document.createElement('div')
  safe.dataset.role = 'plates'
  safe.style.cssText =
    'position:absolute;pointer-events:none;inset:var(--sf-safe-top, 0px) var(--sf-safe-right, 0px) var(--sf-safe-bottom, 0px) var(--sf-safe-left, 0px)'
  const style = document.createElement('style')
  style.textContent = STYLE
  safe.appendChild(style)
  mount.appendChild(safe)
  const reader = createPlateReader()
  const drawn = new Map<number, Drawn>()
  return {
    update(view, screen) {
      const plates = reader.of(view)
      for (const [slot, d] of drawn)
        if (!plates.some((p) => p.slot === slot)) {
          d.el.remove()
          drawn.delete(slot)
        }
      if (plates.length === 0) return
      const glass = stageBox(safe)
      const taken = hudBoxes(mount, safe)
      const people = screen ? figures(view, screen) : []
      const tight = plates.length > 1 && !!glass && glass.bottom - glass.top < LOW_GLASS
      for (const p of plates) {
        let d = drawn.get(p.slot)
        if (!d) {
          d = draw(p.slot)
          drawn.set(p.slot, d)
          markHudBox(d.el)
          markVeiled(d.el)
          safe.appendChild(d.el)
        }
        d.update(p, tight)
        if (!glass) continue
        const size = { w: d.el.offsetWidth, h: d.el.offsetHeight }
        d.spot = plateSpot(glass, size, taken, d.spot)
        const box = d.spot === undefined ? undefined : plateSpots(glass, size)[d.spot]
        const seen = box ? 'visible' : 'hidden'
        if (d.el.style.visibility !== seen) d.el.style.visibility = seen
        if (!box) continue
        taken.push(box)
        const thick = people.some((f) => meets(f, box)) ? THIN : '1'
        if (d.el.style.opacity !== thick) d.el.style.opacity = thick
        const [left, top] = [`${box.left - glass.left}px`, `${box.top - glass.top}px`]
        if (d.el.style.left !== left) d.el.style.left = left
        if (d.el.style.top !== top) d.el.style.top = top
      }
    },
  }
}
