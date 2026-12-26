// Draws snitchModel's and groupBeatsModel's output over the bodies: the
// tattler's speech bubble and its hand-over to the warden, the cracked bell or
// crossed-out ranks of a broken raid with a white flag on every runner, and the
// howl that lights a hound pack's eyes. World-space marks inside the effects container,
// like verbMarkerLayer, whose "!!" shape is left alone here.
//
// Each sign has its own silhouette (bubble, bell, crossed figures, flag, eyes), since
// several can be up at once and colour alone does not tell them apart. All are
// opaque with an ink rim, and leave by shrinking, so a crowd of them never
// blends into mud on pale plate or black bog.

import { Container, Graphics } from 'pixi.js'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { beltY } from './anim'
import { TILE_PX } from './art'
import { createGroupBeatsTracker, GLARE_TICKS, HOWL_TICKS, ROUT_TICKS, type GroupBeatsUi } from './groupBeatsModel'
import { houndEyes } from './houndEyes'
import { createSnitchTracker, POP_TICKS, TIP_TICKS, type SnitchUi } from './snitchModel'

const INK = 0x0a1412
const PAPER = 0xd8cfae
const EMBER = 0xff5a3c
const BRASS = 0xffcf5a
const BRASS_SHADE = 0xb57a26
const TEAL = 0x6fb3a6
const HOWL = 0xffb347

/** World px above a body's position the bubble's tail points at: over the marks
 * that sit right on the head (verbMarkerLayer). */
const BUBBLE_RISE = 42
/** Ticks the bubble takes to pass from the settler to the warden. */
const TIP_HOP = 9
/** Tiles. Further off is another storey, laid out beside this one in world space
 * (STOREY_STRIDE), and an arrow to it would point at a wall. */
const CHEVRON_REACH = 40
/** The eyes at this size sit inside a hound's own brow. */
const GLARE_SIZE = 0.67
/** Ticks a sign takes to shrink away. */
const LEAVE = 6

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const ease = (p: number): number => 1 - (1 - clamp01(p)) ** 3
/** Springs in past full size, settles, and shrinks away at the end of `life`. */
const sizeAt = (age: number, life: number): number => {
  if (age < 0 || age >= life) return 0
  const arrive = age < 4 ? 0.4 + 0.22 * age : age < 8 ? 1.28 - 0.07 * (age - 4) : 1
  return arrive * clamp01((life - age) / LEAVE)
}

interface Px {
  x: number
  y: number
}

/** Where the body is drawn this frame, in world px. */
const spot = (e: Entity, alpha: number): Px => ({
  x: (e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha) * TILE_PX,
  y: beltY(e.prevPos.y + (e.pos.y - e.prevPos.y) * alpha) * TILE_PX,
})

/** `pts` (x,y pairs) scaled, turned and moved to `at`. */
const place = (pts: readonly number[], at: Px, s = 1, turn = 0): number[] => {
  const c = Math.cos(turn) * s
  const n = Math.sin(turn) * s
  const out: number[] = []
  for (let i = 0; i < pts.length; i += 2) out.push(at.x + pts[i] * c - pts[i + 1] * n, at.y + pts[i] * n + pts[i + 1] * c)
  return out
}

// The bell, struck down the middle: both halves share the ragged edge. Domed
// shoulders, a straight waist and a flared lip, or it reads as a heap of sand.
const CRACK = [0, 0, 3, -5, -2, -10, 2, -15, -1, -20, 1, -25]
const BELL_LEFT = [...CRACK, -5, -24, -8, -21, -9, -16, -9.5, -10, -11, -6, -16, -3, -16, 0]
const BELL_RIGHT = [...CRACK, 5, -24, 8, -21, 9, -16, 9.5, -10, 11, -6, 16, -3, 16, 0]
/** Polish down the lit side, and the shaded band inside each half. */
const BELL_SHINE = [-6, -20, -4.5, -20, -5, -9, -7, -7]
const BELL_SHADE = [5, -22, 8, -20, 8.5, -10, 10, -5.5, 14, -2.5, 6, -2.5, 5.5, -10]
const BELL_LIP = [-12, -4.5, -1, -4.5, -2, -2.5, -15, -2.5]
/** A figure's shoulders; its head is a circle on top. */
const BUST = [-7.5, 0, -6.5, -5, -3.5, -7, 3.5, -7, 6.5, -5, 7.5, 0]
/** One glaring eye, the left; the right is its mirror. */
const EYE = [-10, -5, -2, 0, -2.5, 4, -8, 2]
const EYE_CORE = [-8, -2.5, -3.5, 0.5, -7, 0.5]

export class TellsLayer {
  readonly root = new Container()
  private readonly g = new Graphics()
  private readonly snitch = createSnitchTracker()
  private readonly beats = createGroupBeatsTracker()

  /** The current model output (also handy for inspection from the console). */
  last: SnitchUi & GroupBeatsUi = { runs: [], tips: [], pops: [], routs: [], flags: [], howls: [], glares: [] }

  constructor() {
    this.root.eventMode = 'none'
    this.root.zIndex = 1e7
    this.root.addChild(this.g)
  }

  update(view: Pick<RenderView, 'tick' | 'runEpoch' | 'entities' | 'events' | 'eventLog'>, alpha: number): void {
    const ui = (this.last = { ...this.snitch.update(view), ...this.beats.update(view) })
    this.g.clear()
    const byId = new Map(view.entities.map((e) => [e.id, e]))
    const now = view.tick + alpha
    // The bubble last: of all these it is the one the player has to act on.
    this.drawPack(ui, byId, alpha)
    this.drawRout(ui, byId, now, alpha)
    this.drawSnitches(ui, byId, now, alpha)
  }

  private drawSnitches(ui: SnitchUi, byId: ReadonlyMap<number, Entity>, now: number, alpha: number): void {
    // Lowest on screen last, so a crowd of bubbles overlaps like the crowd does.
    const runs = ui.runs.map((r) => ({ ...r, at: spot(byId.get(r.id)!, alpha) })).sort((a, b) => a.at.y - b.at.y)
    for (const { id, guardId, to, at } of runs) {
      const guard = guardId === undefined ? undefined : byId.get(guardId)
      if (guard) this.chevrons(at, spot(guard, alpha), PAPER, now)
      else if (to) this.chevrons(at, { x: to.x * TILE_PX, y: beltY(to.y) * TILE_PX }, PAPER, now)
      // A gasping bob, each settler on its own beat.
      const bob = Math.abs(Math.sin(now * 0.35 + id)) * 3
      this.bubble({ x: at.x, y: at.y - BUBBLE_RISE - bob }, 1, PAPER, EMBER)
    }
    // Two settlers can tell one warden: the newer tip replaces the older.
    const newest = new Map<number, number>()
    for (const t of ui.tips) if (t.age >= TIP_HOP) newest.set(t.guardId, Math.min(t.age, newest.get(t.guardId) ?? Infinity))
    for (const t of ui.tips) {
      const guard = byId.get(t.guardId)
      if (!guard || t.age > (newest.get(t.guardId) ?? Infinity)) continue
      const to = spot(guard, alpha)
      const age = t.age + alpha
      const p = ease(age / TIP_HOP)
      const x = t.x * TILE_PX + (to.x - t.x * TILE_PX) * p
      const from = beltY(t.y) * TILE_PX
      const y = from + (to.y - from) * p - Math.sin(p * Math.PI) * 10 - BUBBLE_RISE
      if (age < TIP_HOP) {
        this.bubble({ x, y }, 1, PAPER, EMBER)
        continue
      }
      const s = sizeAt(age - TIP_HOP, TIP_TICKS - TIP_HOP)
      const culprit = byId.get(t.culpritId)
      if (culprit) this.chevrons(to, spot(culprit, alpha), EMBER, now, Math.min(1, s))
      this.bubble({ x, y }, s, EMBER, PAPER)
    }
    for (const p of ui.pops) {
      const k = (p.age + alpha) / POP_TICKS
      for (let i = 0; i < 6; i++) {
        const dir = (i / 6) * Math.PI * 2 + 0.4
        const d = 8 + 13 * ease(k)
        const at = { x: p.x * TILE_PX + Math.cos(dir) * d, y: beltY(p.y) * TILE_PX - BUBBLE_RISE - 14 + Math.sin(dir) * d * 0.8 + 6 * k * k }
        this.solid(place([-3, -2, 3, -3, 1, 3], at, 1.2 - 0.8 * k, dir + k * 2), PAPER)
      }
    }
  }

  private drawRout(ui: GroupBeatsUi, byId: ReadonlyMap<number, Entity>, now: number, alpha: number): void {
    // Held at the shoulder, clear of the head, whipping as its bearer runs.
    for (const id of ui.flags) {
      const at = spot(byId.get(id)!, alpha)
      this.flag({ x: at.x + 9, y: at.y - 18 }, now + id * 7)
    }
    for (const r of ui.routs) {
      const age = r.age + alpha
      const x = r.x * TILE_PX
      const y = beltY(r.y) * TILE_PX
      if (r.reason === 'leader') {
        // Drops from its bearer's hands, bounces once, and splits where it lies.
        const drop = age < 7 ? 26 * (1 - (age / 7) ** 2) : age < 13 ? 6 * Math.sin(((age - 7) / 6) * Math.PI) : 0
        const split = ease((age - 13) / 8)
        const s = 1.15 * clamp01((ROUT_TICKS - age) / LEAVE)
        this.bell({ x, y: y - 10 - drop }, s, split)
      } else {
        // The ranks, knocked down one by one, and the one left standing. Over
        // head height: the middle of a raid is often where the player stands.
        for (const i of [0, 1, 2]) this.raider({ x: x + (i - 1) * 25, y: y - 44 }, sizeAt(age - i * 5, ROUT_TICKS - i * 5), i < 2)
      }
    }
  }

  private drawPack(ui: GroupBeatsUi, byId: ReadonlyMap<number, Entity>, alpha: number): void {
    for (const h of ui.howls) {
      const at = spot(byId.get(h.id)!, alpha)
      for (let i = 0; i < 3; i++) {
        const k = (h.age + alpha - i * 5) / (HOWL_TICKS - 10)
        if (k <= 0 || k >= 1) continue
        const r = 14 + 40 * k
        const width = 4 * (1 - k) + 1
        for (const side of [0, Math.PI]) {
          for (const [color, w] of [[INK, width + 3], [HOWL, width]] as const) {
            this.g.moveTo(at.x + Math.cos(side - 0.6) * r, at.y - 10 + Math.sin(side - 0.6) * r)
            this.g.arc(at.x, at.y - 10, r, side - 0.6, side + 0.6).stroke({ color, width: w, cap: 'round' })
          }
        }
      }
    }
    if (ui.glares.length === 0) return
    const bodies = [...byId.values()]
      .filter((e) => (e.kind === 'npc' || e.kind === 'player') && !e.dead)
      .map((e) => ({ id: e.id, archetype: e.archetype, facing: e.facing, ...spot(e, alpha) }))
    for (const { id, age } of ui.glares) {
      const eyes = houndEyes(bodies.find((b) => b.id === id)!, bodies)
      if (eyes) this.glare(eyes, GLARE_SIZE * sizeAt(age + alpha, GLARE_TICKS))
    }
  }

  /** Three chevrons marching off a body's feet toward `to`. */
  private chevrons(from: Px, to: Px, color: number, now: number, s = 1): void {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const tiles = Math.hypot(dx, dy) / TILE_PX
    if (tiles < 1.5 || tiles > CHEVRON_REACH) return
    const dir = Math.atan2(dy, dx)
    for (let i = 0; i < 3; i++) {
      const k = (i + ((now / 12) % 1)) / 3
      const r = 22 + 34 * k
      const pts = place([-5, -6, 1, 0, -5, 6], { x: from.x + Math.cos(dir) * r, y: from.y + 4 + Math.sin(dir) * r }, s * Math.sin(k * Math.PI), dir)
      for (const [c, width] of [[INK, 6], [color, 3]] as const) this.g.poly(pts, false).stroke({ color: c, width, cap: 'round', join: 'round' })
    }
  }

  /** A filled shape with an ink rim. */
  private solid(pts: number[], color: number, rim = 3): void {
    this.g.poly(pts).stroke({ color: INK, width: rim, join: 'round' })
    this.g.poly(pts).fill(color)
  }

  /** "It was THEM": a speech bubble with a figure in it, tail tip at `at`. */
  private bubble(at: Px, s: number, paper: number, figure: number): void {
    if (s <= 0) return
    const g = this.g
    const { x, y } = at
    const tail = place([-5, -8, 5, -8, 0, 0], at, s)
    g.roundRect(x - 14 * s, y - 28 * s, 28 * s, 21 * s, 6 * s).stroke({ color: INK, width: 4 })
    g.poly(tail).stroke({ color: INK, width: 4, join: 'round' })
    g.roundRect(x - 14 * s, y - 28 * s, 28 * s, 21 * s, 6 * s).fill(paper)
    g.poly(tail).fill(paper)
    g.poly(place(BUST, { x, y: y - 9 * s }, s)).fill(figure)
    g.circle(x, y - 20.5 * s, 4.2 * s).fill(figure).stroke({ color: paper, width: 1.2 * s })
  }

  private flag(at: Px, now: number): void {
    const wave = (i: number): number => Math.sin(now * 0.5 - i * 1.1) * (i * 0.7)
    const top: number[] = []
    const foot: number[] = []
    for (let i = 0; i <= 3; i++) {
      top.push(i * 5.5, -27 + wave(i))
      foot.unshift(i * 5.5, -16 + wave(i))
    }
    this.solid(place([-1, 0, -1, -28, 1, -28, 1, 0], at), BRASS_SHADE)
    this.solid(place([...top, ...foot], at), PAPER)
  }

  private bell(at: Px, s: number, split: number): void {
    if (s <= 0) return
    // The clapper hangs under the lip, then rolls out: this bell calls nobody.
    this.dot({ x: at.x + 22 * split * s, y: at.y + (split > 0 ? 1 : 2) * s }, 3 * s, PAPER)
    const half = (side: number): [Px, number, number] => [{ x: at.x + side * 6 * split * s, y: at.y }, s, side * 0.32 * split]
    const [left, right] = [half(-1), half(1)]
    const crown = place([0, -27], ...left)
    this.g.circle(crown[0], crown[1], 3 * s).stroke({ color: INK, width: 5 * s }).circle(crown[0], crown[1], 3 * s).stroke({ color: BRASS_SHADE, width: 2 * s })
    this.solid(place(BELL_RIGHT, ...right), BRASS)
    this.g.poly(place(BELL_SHADE, ...right)).fill(BRASS_SHADE)
    this.solid(place(BELL_LEFT, ...left), BRASS)
    this.g.poly(place(BELL_LIP, ...left)).fill(BRASS_SHADE)
    this.g.poly(place(BELL_SHINE, ...left)).fill(0xfff0b8)
  }

  private dot(at: Px, r: number, color: number): void {
    this.g.circle(at.x, at.y, r + 1.5).fill(INK)
    this.g.circle(at.x, at.y, r).fill(color)
  }

  /** One of the ranks, feet at `at`; the `lost` are crossed out. */
  private raider(at: Px, s: number, lost: boolean): void {
    if (s <= 0) return
    const cloth = lost ? 0x9a9f8d : TEAL
    this.solid(place(BUST, at, 1.4 * s), cloth)
    this.dot({ x: at.x, y: at.y - 16.5 * s }, 5.5 * s, cloth)
    if (!lost) return
    for (const [color, width] of [[INK, 5.5], [EMBER, 3]] as const)
      for (const turn of [Math.PI / 4, -Math.PI / 4])
        this.g.poly(place([-11, 0, 11, 0], { x: at.x, y: at.y - 10 * s }, s, turn), false).stroke({ color, width: width * s, cap: 'round' })
  }

  private glare(at: Px, s: number): void {
    if (s <= 0) return
    for (const side of [1, -1]) {
      const eye = (pts: readonly number[]): number[] => place(pts.map((v, i) => (i % 2 === 0 ? v * side : v)), at, s)
      this.solid(eye(EYE), EMBER)
      this.g.poly(eye(EYE_CORE)).fill(BRASS)
    }
  }
}
