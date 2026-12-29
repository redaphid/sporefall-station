// The two sticks, shown before a thumb has found them.
//
// A ring rests where each thumb falls, its nub sliding out and back: the same ring
// that comes up under the thumb. On the one is the player's own face, on the other
// the gun in hand, so it is told before the words are read. It makes way for the real one, comes back when the
// thumb lifts, and goes for good once the player has walked, or fired
// (firstStepsModel.ts). A keyboard gets the keys instead. Nothing here takes a tap.

import { STEADY } from '../app/steady'
import { keyName } from '../input/keyNames'
import { meets, projectToScreen, type Box, type CameraState } from './locatorModel'
import { hudBoxes, markHudBox, stageBox, underNews } from './hudRoom'
import type { Done, Hands, Step } from './firstStepsModel'
import { TILE_PX } from '../render/art'

/** As wide as the stick itself (input/touch.ts). */
export const RING = 110
/** From the side of the screen each is on. The buttons are beside the one that shoots. */
const INSET = { walk: 28, shoot: 146 }
/** Heights it may rest at, best first: low, where thumbs fall, then up out of the way. */
const RISE = [14, 48, 84, 120]
/** And this much further in, as far as the middle: at the edge of the map the camera
 * stops, and he walks on to where the ring was. Room for him between the two. */
const ASIDE = 160
/** Room left round the player's body, in tiles, from the feet. */
const BODY = { w: 0.7, up: 1.7, down: 0.3 }

/** Where a ring rests: the lowest spot inside `safe` that covers nothing. None
 * free, no ring: a hint is not worth hiding the player or a button for. `was`
 * keeps its place while it can. */
export const restingPlace = (step: Step, safe: Box, taken: readonly Box[], was?: Box, leftHanded = false): Box | undefined => {
  const free = (b: Box): boolean => b.top >= safe.top && !taken.some((t) => meets(t, b))
  const middle = (safe.left + safe.right) / 2
  const onLeft = (step === 'walk') !== leftHanded
  const edge = onLeft ? safe.left + INSET[step] : safe.right - INSET[step] - RING
  const inner = onLeft ? Math.min(edge + ASIDE, middle - RING) : Math.max(edge - ASIDE, middle)
  const spots = RISE.flatMap((up) =>
    [edge, inner].map((left): Box => ({ left, top: safe.bottom - up - RING, right: left + RING, bottom: safe.bottom - up })),
  )
  if (was && free(was) && spots.some((s) => s.left === was.left && s.top === was.top)) return was
  return spots.find(free)
}

/** The player's body on the screen. */
export const bodyBox = (x: number, y: number, cam: CameraState): Box => {
  const p = projectToScreen(x, y, cam)
  const t = TILE_PX * cam.zoom
  return { left: p.x - BODY.w * t, top: p.y - BODY.up * t, right: p.x + BODY.w * t, bottom: p.y + BODY.down * t }
}

export interface FirstStepsFrame {
  /** Whose hands to show it to. None: nothing shows. */
  hands: Hands | undefined
  playing: boolean
  /** A real stick is up under this thumb: its ring makes way. */
  held: Record<Step, boolean>
  /** The thumbs have changed places (app/settings.ts). */
  leftHanded?: boolean
  /** What each thumb has hold of, as a picture: him, and his gun. Asked only for a
   * ring that shows; without one, a bare nub. */
  picture?: (step: Step) => string | undefined
  /** Where the player stands, and through what camera. */
  at: { x: number; y: number }
  cam: CameraState
}

export interface FirstSteps {
  update(f: FirstStepsFrame): void
}

const WORD: Record<Step, string> = { walk: 'WALK', shoot: 'SHOOT' }
const INK = '#ffd76a'
const LAYER = 'position:absolute;pointer-events:none;'

let cssInjected = false
const injectCss = (): void => {
  if (cssInjected) return
  cssInjected = true
  const style = document.createElement('style')
  // Out, a moment held there, and back to the middle: what a thumb has to do.
  style.textContent =
    '@keyframes sporefall-thumb{0%,12%{transform:translateX(0)}45%,70%{transform:translateX(27px)}92%,100%{transform:translateX(0)}}' +
    '@keyframes sporefall-ring-in{from{opacity:0}}[data-first-step]{animation:sporefall-ring-in .3s ease-out}' +
    '[data-first-step] [data-nub]{animation:sporefall-thumb 1.9s ease-in-out infinite}' +
    `[${STEADY}] [data-first-step] [data-nub]{animation:none;transform:translateX(27px)}`
  document.head.appendChild(style)
}

export const keyCap = (key: string, wide = 0): string =>
  `<span style="display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;height:30px;width:${wide || 30}px;border-radius:6px;` +
  `border:1px solid #ffffff66;border-bottom-width:3px;background:#0c0e16cc;color:#fff;font:700 13px system-ui">${key}</span>`

/** A mouse with its left button lit. */
const MOUSE =
  '<svg width="34" height="46" viewBox="0 0 34 46" style="display:block">' +
  '<rect x="1.5" y="1.5" width="31" height="43" rx="14" fill="#0c0e16" fill-opacity=".8" stroke="#fff" stroke-opacity=".4"/>' +
  `<path d="M16 2.5V19H2.5V15.5A13 13 0 0 1 15.5 2.5Z" fill="${INK}"/>` +
  '<path d="M2 19.5H32M17 2V19" stroke="#fff" stroke-opacity=".4"/></svg>'

const KEYS: Record<Step, () => string> = {
  walk: () =>
    `<div style="display:flex;flex-direction:column;align-items:center;gap:4px">${keyCap(keyName('W'))}<div style="display:flex;gap:4px">${keyCap(keyName('A'))}${keyCap(keyName('S'))}${keyCap(keyName('D'))}</div></div>`,
  shoot: () => `<div style="display:flex;align-items:flex-end;gap:10px;height:64px">${MOUSE}<span style="font:700 13px/30px system-ui;color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000">or</span>${keyCap('SPACE', 76)}</div>`,
}
const KEY_WORD: Record<Step, string> = { walk: 'walk', shoot: 'point and shoot' }

export const createFirstSteps = (mount: HTMLElement, done: Done): FirstSteps => {
  injectCss()
  /** The screen less its notches, for the rings to rest in. */
  const safe = document.createElement('div')
  safe.dataset.role = 'first-steps'
  safe.style.cssText =
    LAYER + 'inset:var(--sf-safe-top, 0px) var(--sf-safe-right, 0px) var(--sf-safe-bottom, 0px) var(--sf-safe-left, 0px)'
  mount.appendChild(safe)

  const rings = {} as Record<Step, HTMLElement>
  for (const step of ['walk', 'shoot'] as const) {
    const el = document.createElement('div')
    el.dataset.firstStep = step
    markHudBox(el, `first-${step}`) // arrows and tags keep off it
    el.style.cssText =
      LAYER +
      `display:none;box-sizing:border-box;width:${RING}px;height:${RING}px;border-radius:50%;background:#0c0e1670;border:2px solid #ffffff80`
    el.innerHTML =
      `<div data-nub style="${LAYER}left:29px;top:34px;width:48px;height:48px;border-radius:50%;background:#e8eaf0e0 center/36px no-repeat;image-rendering:pixelated;box-shadow:0 0 0 1px #0006"></div>` +
      `<div style="${LAYER}left:0;right:0;top:11px;text-align:center;font:800 13px system-ui;letter-spacing:.6px;color:${INK};text-shadow:0 1px 2px #000,0 0 3px #000">${WORD[step]}</div>`
    safe.appendChild(el)
    rings[step] = el
  }

  const keys = document.createElement('div')
  keys.dataset.role = 'first-keys'
  keys.style.cssText = LAYER + 'left:50%;bottom:26px;transform:translateX(-50%);display:none;gap:44px;align-items:flex-end'
  const caps = {} as Record<Step, HTMLElement>
  for (const step of ['walk', 'shoot'] as const) {
    const el = document.createElement('div')
    el.dataset.firstKey = step
    el.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:6px'
    el.innerHTML = `<div data-caps></div><div style="font:700 13px system-ui;color:${INK};text-shadow:0 1px 2px #000,0 0 3px #000;white-space:nowrap">${KEY_WORD[step]}</div>`
    keys.appendChild(el)
    caps[step] = el
  }
  safe.appendChild(keys)

  /** What is printed on them is known a moment later, or with the first press. */
  const lettered = {} as Record<Step, string>
  const letter = (step: Step): void => {
    const now = KEYS[step]()
    if (lettered[step] === now) return
    lettered[step] = now
    caps[step].querySelector('[data-caps]')!.innerHTML = now
  }
  letter('walk')
  letter('shoot')

  const drawn: Partial<Record<Step, string>> = {}
  const draw = (step: Step, picture: string | undefined): void => {
    if (picture === drawn[step]) return
    drawn[step] = picture
    rings[step].querySelector<HTMLElement>('[data-nub]')!.style.backgroundImage = picture ? `url(${picture})` : ''
  }
  const show = (el: HTMLElement, display: string): void => {
    if (el.style.display !== display) el.style.display = display
  }
  const at: Partial<Record<Step, Box>> = {}

  return {
    update(f) {
      const wanted = (hands: Hands, step: Step): boolean => f.playing && f.hands === hands && !done[hands][step]
      const typing = wanted('keys', 'walk') || wanted('keys', 'shoot')
      show(keys, typing ? 'flex' : 'none')
      const body = bodyBox(f.at.x, f.at.y, f.cam)
      if (typing) {
        letter('walk')
        for (const step of ['walk', 'shoot'] as const) show(caps[step], wanted('keys', step) ? 'flex' : 'none')
        // Out of sight over the player or under news, and then in no arrow's way either.
        const box = stageBox(keys)
        const over = !!box && (meets(box, body) || underNews(mount, box))
        keys.style.visibility = over ? 'hidden' : 'visible'
        if (over) delete keys.dataset.hudBox
        else markHudBox(keys, 'first-keys')
      }

      const due = (['walk', 'shoot'] as const).filter((s) => wanted('thumbs', s) && !f.held[s])
      for (const step of ['walk', 'shoot'] as const) if (!due.includes(step)) show(rings[step], 'none')
      if (due.length === 0) return
      const room = stageBox(safe) ?? { left: 0, top: 0, right: f.cam.screenW, bottom: f.cam.screenH }
      const taken = [...hudBoxes(mount, safe), body]
      for (const step of due) {
        const box = restingPlace(step, room, taken, at[step], f.leftHanded)
        at[step] = box
        const el = rings[step]
        show(el, box && !underNews(mount, box) ? 'block' : 'none')
        if (!box) continue
        draw(step, f.picture?.(step))
        el.style.left = `${box.left - room.left}px`
        el.style.top = `${box.top - room.top}px`
      }
    },
  }
}

