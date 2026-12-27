// Who owns which part of the screen, so HUD elements do not cover each other.
// Fixed elements mark themselves with markHudBox; the off-screen arrows, which
// roam the screen edge, read the marked boxes and stop short of them
// (locatorModel.ts arrowAnchor).

import { meets, type Box } from './locatorModel'
import { onStage, toStage } from './orientation'

/** Widest the top-centre column gets (mission chip, modifier strip; the boss bar
 * is never wider). The player HUD wraps before it. */
export const TOP_COLUMN_WIDTH = `min(${onStage('78vw')}, 340px)`

/** Off-screen arrows keep clear of `el`. Elements that share a `group` count as
 * one box, so an arrow does not hop between the buttons of a cluster. */
export const markHudBox = (el: HTMLElement, group = ''): void => {
  el.dataset.hudBox = group
}

/** Where `el` is, in stage px. Undefined when it is not laid out. */
export const stageBox = (el: HTMLElement): Box | undefined => {
  const r = el.getBoundingClientRect()
  if (!(r.width > 0 && r.height > 0)) return undefined
  // Client rects come out turned with the stage (orientation.ts): map two
  // opposite corners back and sort them.
  const a = toStage(r.left, r.top)
  const b = toStage(r.right, r.bottom)
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  }
}

/** Print that comes and goes or roams (the toast, the off-screen arrows). The
 * arrows take no notice of it; the Use tag keeps out from under it
 * (render/useTagLayer.ts). */
export const markLooseBox = (el: HTMLElement): void => {
  el.dataset.hudLoose = ''
}

/** The loose print on screen right now, in stage px. */
export const looseBoxes = (mount: HTMLElement): Box[] =>
  [...mount.querySelectorAll<HTMLElement>('[data-hud-loose]')].flatMap((el) => (el.style.opacity === '0' ? [] : (stageBox(el) ?? [])))

/** What said where it stands on this stage: announcements and off-screen arrows. */
const standing = new WeakMap<HTMLElement, Map<string, Box>>()

/** `who` stands in `box` from now on, or, with no box, has left. Told rather than
 * measured, so the others can ask on every frame without a layout. */
export const stand = (mount: HTMLElement, who: string, box?: Box): void => {
  const all = standing.get(mount) ?? new Map<string, Box>()
  standing.set(mount, all)
  if (box) all.set(who, box)
  else all.delete(who)
}

/** Where `who` stands, if on screen. */
export const standsAt = (mount: HTMLElement, who: string): Box | undefined => standing.get(mount)?.get(who)

/** The announcements: they come up over the world, say their piece and go. */
export const NEWS = ['banner', 'boss-card', 'toast'] as const

/** Is `box` under an announcement? An arrow that is gives way until the words have gone. */
export const underNews = (mount: HTMLElement, box: Box): boolean =>
  NEWS.some((who) => {
    const words = standsAt(mount, who)
    return !!words && meets(words, box)
  })

/** The marked elements on screen right now, in stage px. Hidden ones are left out,
 * and so is all inside `but`: whoever is asking is not in its own way. */
export const hudBoxes = (mount: HTMLElement, but?: HTMLElement): Box[] => {
  const boxes: Box[] = []
  const groups = new Map<string, Box>()
  for (const el of mount.querySelectorAll<HTMLElement>('[data-hud-box]')) {
    if (but?.contains(el)) continue
    const box = stageBox(el)
    if (!box) continue
    const group = el.dataset.hudBox
    const known = group ? groups.get(group) : undefined
    if (known) {
      known.left = Math.min(known.left, box.left)
      known.top = Math.min(known.top, box.top)
      known.right = Math.max(known.right, box.right)
      known.bottom = Math.max(known.bottom, box.bottom)
      continue
    }
    if (group) groups.set(group, box)
    boxes.push(box)
  }
  return boxes
}
