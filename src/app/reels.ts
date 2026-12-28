// From the end of a run to "See it again" and back: develops the film while nobody is
// waiting for it, offers it, and shows it. While it runs nothing else is told what is on
// the screen, so the card, the tally and the log stand afterwards as they stood before.

import type { Entity } from '../game/entity'
import { playerLabel } from '../render/playerIdentity'
import { themeDisplayName } from '../render/themeState'
import type { ReelScreen } from '../ui/reelScreen'
import { rowsFor } from '../ui/whatGotYouPanel'
import { createEventLog, type EventLog } from './eventLog'
import { develop, project, type Ending, type Film, type LastBlow, type Reel } from './lastSeconds'
import type { RenderView } from './session'

/** What a frame may spend on a film that nobody has asked for yet: this much, or a sixth
 * of how long a frame takes here anyway. On a slow machine the button would else come
 * when everybody has left. */
const DARKROOM_MS = 5
const DARKROOM_SHARE = 1 / 6
/** Round whoever did it: from this far under the feet to as far over the head, in tiles. */
const RING_CLEAR = 0.3
/** And never tighter than this: what is low is long. */
const RING_LEAST = 1
/** Whoever has no head, a node, a barrel that is gone: as if so high. */
const HEADLESS = 0.7
/** From the middle of a body on the floor to its soles. */
const FEET = 0.4

export interface Theatre {
  /** The end of the run, while it is over. */
  film(): Film | undefined
  screen: ReelScreen
  /** Puts the button on the last screen, or takes it off. */
  offer(watch: (() => void) | undefined): void
  camera: { x: number; y: number; readonly steady: boolean; snapTo(x: number, y: number): void; follow(x: number, y: number, dt: number): void }
  /** How wide the picture is, and how wide the words over it take it to be. */
  glass(): { w: number; ui: number }
  worldToScreen(x: number, y: number): { x: number; y: number }
  /** The top of a body's head as drawn, in tiles, if it has one. */
  headOf(id: number): { y: number } | undefined
  draw(view: RenderView, alpha: number, dt: number): void
  begins(): void
  ends(): void
  now?(): number
}

export interface Reels {
  /** Once a frame, which came `dt` seconds after the one before. */
  develop(dt: number): void
  /** Draws a frame of the film, if one is running. False: there is none. */
  show(dt: number): boolean
}

/** Whose blow it was, and how hard, in the words of the card (ui/whatGotYouPanel.ts). */
export const nameOf = ({ by, byPlayer, hp }: LastBlow, star: Entity, entities: readonly Entity[]): string => {
  const teammate = (id: number): string | undefined => {
    const mate = entities.find((e) => e.id === id)?.playerCtl
    return mate && playerLabel(mate.playerId)
  }
  const [{ name }] = rowsFor([{ by, byPlayer, hp, last: true }], { nameOf: themeDisplayName, selfId: star.id, teammate })
  return `${name}: ${Math.round(hp)}`
}

export const createReels = (t: Theatre): Reels => {
  const now = t.now ?? (() => performance.now())
  let film: Film | undefined
  let bath: ReturnType<typeof develop> | undefined
  let on: { reel: Reel; log: EventLog; back: { x: number; y: number } } | undefined
  // A run of its own, each time, for everything in the picture that keeps count of one.
  let epoch = 0

  const close = (): void => {
    if (!on) return
    t.screen.end()
    t.camera.snapTo(on.back.x, on.back.y)
    on = undefined
    t.ends()
  }
  const watch = (which: Film, ending: Ending) => (): void => {
    if (on) return
    const reel = project(which, ending, --epoch, t.camera.steady)
    const log = createEventLog()
    reel.onTick = () => log.afterTick(reel.world.tick, reel.world.events)
    on = { reel, log, back: { x: t.camera.x, y: t.camera.y } }
    if (reel.star) t.camera.snapTo(reel.star.pos.x, reel.star.pos.y)
    t.begins()
    if (!reel.star) return close()
    // Or lie there, in a saved run, with nobody who has picked them up.
    const crew = Math.max(which.crew, reel.world.entities.filter((e) => e.playerCtl).length)
    t.screen.start(nameOf(ending.blow, reel.star, reel.world.entities), close, crew > 1 ? playerLabel(reel.star.playerCtl!.playerId) : undefined)
  }

  return {
    develop(dt) {
      const newest = t.film()
      if (newest !== film) {
        close()
        t.offer(undefined)
        film = newest
        bath = film && develop(film)
        // The frame that brings the last screen has enough to carry.
        return
      }
      const until = now() + Math.max(DARKROOM_MS, dt * 1000 * DARKROOM_SHARE)
      while (bath && film) {
        const ending = bath()
        if (ending !== undefined) bath = undefined
        if (ending) t.offer(watch(film, ending))
        if (now() >= until) return
      }
    },
    show(dt) {
      if (!on) return false
      const { reel, log } = on
      const passed = reel.advance(dt)
      const { alpha, star, culprit } = reel
      if (star) t.camera.follow(star.prevPos.x + (star.pos.x - star.prevPos.x) * alpha, star.prevPos.y + (star.pos.y - star.prevPos.y) * alpha, dt)
      t.draw({ ...reel.view(), eventLog: log.entries }, alpha, passed)
      const { w, ui } = t.glass()
      const px = ({ x, y }: { x: number; y: number }): { x: number; y: number } => {
        const p = t.worldToScreen(x, y)
        return { x: (p.x * ui) / w, y: (p.y * ui) / w }
      }
      if (!culprit) t.screen.frame({ left: reel.left })
      else {
        const top = t.headOf(culprit.id)?.y ?? culprit.y - HEADLESS
        const foot = culprit.y + FEET
        const mid = (top + foot) / 2
        const at = px({ x: culprit.x, y: mid })
        const edge = px({ x: culprit.x, y: mid + Math.max(RING_LEAST, foot + RING_CLEAR - mid) })
        t.screen.frame({ left: reel.left, culprit: { ...at, size: edge.y - at.y } })
      }
      if (reel.over) close()
      return true
    },
  }
}
