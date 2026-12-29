// A friend holding a hand of cards stands stock still in the open, and on every other
// phone looked like somebody whose battery had died. So it says so over their head.
// Friends who land together choose together: one line for all of them, over the lot.

import { eyesOf, type RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { cameraRect, onViewerStorey } from '../game/stairs'
import { playerLabel } from '../render/playerIdentity'
import type { CameraSource } from './screens'
import { hudBoxes, markLooseBox, stand, standsAt, underNews } from './hudRoom'
import { meets, pointMarker, projectToScreen, type Box } from './locatorModel'

/** The friends still holding a hand, for a player who is up and has answered their own,
 * or one who is dead and watching somebody stand there.
 * `local`: who plays on this screen, where their cards are in plain sight. */
export const stillChoosing = (view: RenderView, local: ReadonlySet<number>): Entity[] => {
  const me = view.self
  const upright = !!me?.playerCtl && !me.dead && !me.playerCtl.downed && !me.playerCtl.draft
  if (view.gameOver || (!upright && !view.watching)) return []
  return view.entities.filter(
    ({ playerCtl: p, dead }) => p?.draft && !p.downed && !dead && !local.has(p.playerId) && !view.gone?.includes(p.playerId),
  )
}

export const choosingText = (slots: readonly number[]): string => {
  const names = [...slots].sort((a, b) => a - b).map(playerLabel)
  const last = names.pop()
  return names.length ? `${names.join(', ')} and ${last} are choosing cards` : `${last} is choosing a card`
}

/** From a player's spot on the floor to clear of their hair, and of their feet. */
const OVER = 48
const UNDER = 20
/** Half as wide as anybody is. */
const BODY = 20
/** How far above or below the friend a bystander can stand and still be written over. */
const CROWD = 64
/** Kept clear at the edges of the screen, and around the words. */
const MARGIN = 6

/** The words may stand up to their own width off the middle, a step at a time. */
const STEP = 12
/** With both rows full, how far from the friends the middle of the words may go: across,
 * and up or down. Further off nobody looks for them, and a television is a large place
 * to search on every frame. */
const REACH = { x: 300, y: 180 }

interface Spot {
  x: number
  y: number
}

/** Where the words go, `w` by `h`: over the heads of the friends they are about and of
 * whoever stands among them, or under all their feet, and a little to one side where
 * something `taken` is in the way of both. On a small glass both rows may be full: then
 * in the free place nearest to them. With none in reach, under their feet. */
export const choosingSpot = (
  about: readonly Spot[],
  bystanders: readonly Spot[],
  { w, h }: { w: number; h: number },
  screen: { screenW: number; screenH: number },
  taken: (box: Box) => boolean,
): { left: number; top: number } => {
  const mid = about.reduce((sum, p) => sum + p.x, 0) / about.length
  const near = bystanders.filter((p) => about.some((q) => Math.abs(p.y - q.y) < CROWD))
  const spots = (off: number): { left: number; top: number }[] => {
    const left = Math.round(Math.max(MARGIN, Math.min(screen.screenW - w - MARGIN, mid - w / 2 + off)))
    const ys = [...about, ...near.filter((p) => p.x > left - BODY && p.x < left + w + BODY)].map((p) => p.y)
    return [Math.min(...ys) - OVER - h, Math.max(...ys) + UNDER].map((top) => ({ left, top: Math.round(top) }))
  }
  // A pixel less each way: the two rows are rounded.
  const bodies = [...about, ...bystanders].map((p): Box => ({ left: p.x - BODY, right: p.x + BODY, top: p.y - OVER + 1, bottom: p.y + UNDER - 1 }))
  const free = ({ left, top }: { left: number; top: number }): boolean => {
    const box = { left, top, right: left + w, bottom: top + h }
    return top >= MARGIN && box.bottom <= screen.screenH - MARGIN && !bodies.some((b) => meets(b, box)) && !taken(box)
  }
  for (let off = 0; off <= w; off += STEP) {
    const spot = [...spots(off), ...spots(-off)].find(free)
    if (spot) return spot
  }
  const height = about.reduce((sum, p) => sum + p.y, 0) / about.length - (OVER - UNDER) / 2
  let best = spots(0)[1]
  let least = Infinity
  const from = { left: Math.max(MARGIN, Math.round(mid - w / 2 - REACH.x)), top: Math.max(MARGIN, Math.round(height - h / 2 - REACH.y)) }
  const to = { right: Math.min(screen.screenW - MARGIN, mid + w / 2 + REACH.x), bottom: Math.min(screen.screenH - MARGIN, height + h / 2 + REACH.y) }
  for (let top = from.top; top + h <= to.bottom; top += STEP)
    for (let left = from.left; left + w <= to.right; left += STEP) {
      const far = Math.hypot(left + w / 2 - mid, top + h / 2 - height)
      if (far < least && free({ left, top })) [best, least] = [{ left, top }, far]
    }
  return best
}

export interface ChoosingTag {
  /** Every frame. No camera: a menu has the screen. */
  update(view: RenderView, local: ReadonlySet<number>, cam: ReturnType<CameraSource> | undefined): void
}

export const createChoosingTag = (mount: HTMLElement): ChoosingTag => {
  const el = document.createElement('div')
  el.dataset.role = 'choosing-tag'
  el.style.cssText =
    'position:absolute;left:0;top:0;z-index:64;pointer-events:none;opacity:0;white-space:nowrap;will-change:transform;' +
    'padding:4px 10px;border-radius:9px;background:#10141ce6;color:#eee;border:1px solid #ffd75e;font:700 13px system-ui'
  markLooseBox(el)
  mount.appendChild(el)
  /** Up at `box`, or gone. Friends' arrows step aside for it (screens.ts). */
  const show = (box?: Box): void => {
    stand(mount, 'choosing', box)
    const opacity = box ? '1' : '0'
    if (el.style.opacity !== opacity) el.style.opacity = opacity
  }

  return {
    update(view, local, screen) {
      const friends = screen ? stillChoosing(view, local) : []
      if (!screen || friends.length === 0) return show()
      const me = eyesOf(view)!.pos
      const cam = { ...screen, ...cameraRect(view.level, me.x) }
      // Out of sight, or on another deck: the arrow at the edge says it instead.
      const inSight = friends.flatMap((e) => {
        const at = onViewerStorey(view.level, me.x, e.pos)
        const m = at.dz === 0 ? pointMarker(me, at, cam) : undefined
        return m?.onScreen ? [{ x: m.sx, y: m.sy, slot: e.playerCtl!.playerId }] : []
      })
      if (inSight.length === 0) return show()
      const words = choosingText(inSight.map((p) => p.slot))
      if (el.textContent !== words) el.textContent = words
      const size = { w: el.offsetWidth, h: el.offsetHeight }
      const others = view.entities.filter((e) => e.playerCtl && !e.dead).map((e) => projectToScreen(e.pos.x, e.pos.y, cam))
      const goal = standsAt(mount, 'goal')
      const up = [...hudBoxes(mount), ...(goal ? [goal] : [])]
      const { left, top } = choosingSpot(inSight, others, size, cam, (b) => up.some((o) => meets(o, b)))
      const at = `translate(${left}px,${top}px)`
      if (el.style.transform !== at) el.style.transform = at
      const box = { left, top, right: left + size.w, bottom: top + size.h }
      show(underNews(mount, box) ? undefined : box)
    },
  }
}
