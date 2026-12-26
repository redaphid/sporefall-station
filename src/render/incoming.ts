/**
 * A siege shell on its way (systems/groups.ts): the ring on the floor where it will
 * come down, and the shell itself, up over the walls and down again. It used to
 * slide along the floor as a green dot on green moss, and the first you knew of it
 * was the bang.
 *
 * The ring is as wide as the blast will be, and stays that wide. Four arrowheads,
 * the ones a charge marks its lane with (windupFx.ts), close on the middle and meet
 * as it lands: how long you have. It lies on the floor, under everybody.
 *
 * All of it comes from the one event that says where the shell will land and when.
 * Every phone in the room is sent that, so every phone draws the same one.
 */

import { Container, Graphics, GraphicsContext, Sprite, type Texture } from 'pixi.js'
import type { TickEvents } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { LOB_RADIUS } from '../game/systems/groups'
import type { EntityId, SimEvent } from '../game/types'
import { TILE_PX } from './art'
import { LANE } from './windupFx'

type Lob = Extract<SimEvent, { type: 'lob' }>

/** World px and ticks, but where it says tiles. */
export const INCOMING = {
  /** The edge: this thick, inside the reach. */
  ring: 2,
  /** An arrowhead: half its width, how far its arms trail the tip, how thick. */
  arrow: { half: 9, sweep: 8, thick: 4 },
  /** Between the tips when they have met. */
  gap: 2,
  /** The floor inside it is this much darker, so it is one thing and not five. */
  bed: 0.2,
  /** How solid the lines are that show through fire and spores. */
  over: 0.75,
  /** Ticks it takes to appear, and the last ticks, when it burns bright. */
  fadeIn: 2,
  hotTicks: 7,
  /** How high the shell goes, in tiles: from the barrel, by how far it has to go. */
  muzzle: 0.9,
  rise: { by: 0.28, min: 1.6, max: 3 },
  /** Its size on the floor, and how much it gains at the top: nearer to you. */
  size: { floor: 1.2, top: 0.8 },
  turns: 1.5,
  /** Its outline is the ring's light, so the one belongs to the other, with a dark
   * line round that: how far out each one goes. */
  outline: { lit: 1, dark: 2 },
  shadow: { rx: 10, ry: 5, alpha: 0.5 },
  /** Ticks it is waited for past its time: a friend's phone may hear late. */
  late: 10,
} as const

export interface Shell {
  /** 0 as it leaves the barrel, 1 as it lands. */
  u: number
  /** Where it is over the floor, and how high, in tiles. */
  x: number
  y: number
  up: number
  /** How near the top of its flight: 0 to 1. */
  aloft: number
}

/** The shell `age` ticks after it was fired. The sim's shell keeps to the same line
 * at the same speed; how high it goes is only in the picture. */
export const shellAt = (lob: Pick<Lob, 'x' | 'y' | 'tx' | 'ty' | 'ticks'>, age: number): Shell => {
  // Fired and moved in the one tick, so it lands a tick sooner than it says.
  const u = Math.max(0, Math.min(1, age / Math.max(1, lob.ticks - 1)))
  const { by, min, max } = INCOMING.rise
  const top = Math.max(min, Math.min(max, by * Math.hypot(lob.tx - lob.x, lob.ty - lob.y)))
  const aloft = 4 * u * (1 - u)
  return { u, x: lob.x + (lob.tx - lob.x) * u, y: lob.y + (lob.ty - lob.y) * u, up: INCOMING.muzzle * (1 - u) + top * aloft, aloft }
}

/** How far the tip of each arrowhead is from the middle, in px, `u` of the way. */
export const tipAt = (radius: number, u: number): number => {
  const from = radius * TILE_PX - INCOMING.ring - INCOMING.arrow.sweep - INCOMING.arrow.thick
  return Math.round(from + (INCOMING.gap - from) * u)
}

type Inside = (x: number, y: number) => boolean

/** A shape as one rect per run of world pixels, so it sits on the grid like the
 * lane, white, to be tinted. `rim`: only the pixels just outside it. */
const pixels = (reach: number, inside: Inside, rim = false): GraphicsContext => {
  const on = (x: number, y: number): boolean => inside(x + 0.5, y + 0.5)
  const has = rim ? (x: number, y: number) => !on(x, y) && (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) : on
  const g = new GraphicsContext()
  const end = Math.ceil(reach) + 1
  for (let y = -end; y < end; y++) {
    for (let x = -end, from = -end; x <= end; x++) {
      if (x < end && has(x, y)) continue
      if (x > from) g.rect(from, y, x - from, 1)
      from = x + 1
    }
  }
  return g.fill(0xffffff)
}

/** The mark of a blast of `radius` tiles, in its three parts. The arrowhead has its
 * tip at 0,0 and points left. */
export const markParts = (radius: number): Record<'bed' | 'ring' | 'arrow', Inside> => {
  const R = radius * TILE_PX
  const { half, sweep, thick } = INCOMING.arrow
  return {
    bed: (x, y) => Math.hypot(x, y) <= R,
    ring: (x, y) => Math.hypot(x, y) <= R && Math.hypot(x, y) > R - INCOMING.ring,
    arrow: (x, y) => Math.abs(y) < half && Math.floor(x) >= Math.round((Math.abs(y) / half) * sweep) && Math.floor(x) < Math.round((Math.abs(y) / half) * sweep) + thick,
  }
}

const drawnMark = () => {
  const { bed, ring, arrow } = markParts(LOB_RADIUS)
  const [far, near] = [LOB_RADIUS * TILE_PX, INCOMING.arrow.half + INCOMING.arrow.sweep]
  return {
    bed: pixels(far, bed),
    ring: pixels(far, ring),
    ringRim: pixels(far, ring, true),
    arrow: pixels(near, arrow),
    arrowRim: pixels(near, arrow, true),
  }
}

/** The ring and its arrows, over one another, at one depth. */
interface Lines {
  at: Container
  /** What is lit, as against its rim. */
  lit: Graphics[]
  /** By the side they come from: right, below, left, above. */
  arrows: Graphics[][]
}

interface Flight {
  lob: Lob
  start: number
  bed: Graphics
  floor: Lines
  /** The same again over the heads of fire and spores, which would bury it. */
  over: Lines
  shadow: Graphics
  shell: Container
  /** Its silhouette, out by a pixel or two each way: the dark, then the lit. */
  outline: Sprite[][]
}

const spotOf = ({ tx, ty }: Lob): { x: number; y: number } => ({ x: Math.round(tx * TILE_PX), y: Math.round(ty * TILE_PX) })

/** Is this something that stands on the mark and hides it, and is not a body? */
const buries = (e: Entity, { tx, ty }: Lob): boolean =>
  !e.dead && (e.kind === 'fire' || e.archetype === 'spore') && Math.hypot(e.pos.x - tx, e.pos.y - ty) < LOB_RADIUS + 1

/** The shells in the air. `floor` is under everybody, `sky` is over them. */
export class IncomingLayer {
  private readonly flights = new Map<EntityId, Flight>()
  private readonly read = new WeakSet<TickEvents>()
  private readonly shapes = drawnMark()
  private readonly dot = new GraphicsContext().ellipse(0, 0, INCOMING.shadow.rx, INCOMING.shadow.ry).fill(0x000000)

  constructor(
    private readonly root: Container,
    private readonly art: { shell: () => Texture; white: (frame: Texture) => Texture },
    private readonly z: { floor: number; sky: number },
  ) {}

  /** Is this body drawn here, and not among the others on the floor? */
  holds(id: EntityId): boolean {
    return this.flights.has(id)
  }

  /** `t`: view-time. `cut`: another world, floor or an earlier tick. */
  update(entities: readonly Entity[], eventLog: readonly TickEvents[], tick: number, t: number, cut: boolean): void {
    if (cut) for (const id of [...this.flights.keys()]) this.drop(id)
    for (const entry of eventLog) {
      if (entry.tick > tick || this.read.has(entry)) continue
      this.read.add(entry)
      for (const ev of entry.events) {
        if (ev.type === 'lob') this.launch(ev, entry.tick)
        else if (ev.type === 'explosion') this.land(ev.x, ev.y)
      }
    }
    for (const [id, f] of this.flights) {
      if (tick - f.start >= f.lob.ticks + INCOMING.late) this.drop(id)
      else this.pose(f, t - f.start, entities.some((e) => buries(e, f.lob)))
    }
  }

  private launch(lob: Lob, start: number): void {
    if (this.flights.has(lob.shell) || !(lob.ticks > 0)) return
    const bed = new Graphics(this.shapes.bed)
    Object.assign(bed, { tint: LANE.shade, zIndex: this.z.floor, label: 'incoming.bed' })
    bed.position.copyFrom(spotOf(lob))
    const shadow = new Graphics(this.dot)
    Object.assign(shadow, { zIndex: this.z.floor + 0.2, label: 'incoming.shadow' })
    const shell = new Container()
    const { lit, dark } = INCOMING.outline
    const outline = [dark, lit].map((out) =>
      [[out, 0], [-out, 0], [0, out], [0, -out]].map(([x, y]) => {
        const s = shell.addChild(new Sprite({ anchor: 0.5, tint: out === lit ? LANE.lit : LANE.shade }))
        s.position.set(x, y)
        return s
      }),
    )
    shell.addChild(new Sprite({ texture: this.art.shell(), anchor: 0.5 }))
    Object.assign(shell, { zIndex: this.z.sky + 1, label: 'incoming.shell' })
    this.root.addChild(bed, shadow, shell)
    // Every bed under every ring: two that overlap do not put out each other's light.
    this.flights.set(lob.shell, { lob, start, bed, floor: this.lines(lob, this.z.floor + 0.1, 'floor'), over: this.lines(lob, this.z.sky, 'over'), shadow, shell, outline })
  }

  private lines(lob: Lob, z: number, where: 'floor' | 'over'): Lines {
    const at = this.root.addChild(new Container())
    at.position.copyFrom(spotOf(lob))
    Object.assign(at, { zIndex: z, label: `incoming.${where}` })
    const put = (shape: GraphicsContext, tint: number, turn = 0): Graphics => {
      const g = new Graphics(shape)
      Object.assign(g, { tint, rotation: (turn * Math.PI) / 2 })
      return at.addChild(g)
    }
    // Whatever is lit has a dark rim: it reads on pale plate, on black bog and in
    // no colour at all.
    put(this.shapes.ringRim, LANE.shade)
    const ring = put(this.shapes.ring, LANE.lit)
    const arrows = [0, 1, 2, 3].map((k) => [put(this.shapes.arrowRim, LANE.shade, k), put(this.shapes.arrow, LANE.lit, k)])
    return { at, lit: [ring, ...arrows.map(([, head]) => head)], arrows }
  }

  private pose(f: Flight, age: number, buried: boolean): void {
    const { u, x, y, up, aloft } = shellAt(f.lob, age)
    const shown = Math.max(0, Math.min(1, (age + 1) / INCOMING.fadeIn))
    const tint = f.lob.ticks - 1 - age <= INCOMING.hotTicks ? LANE.hot : LANE.lit
    const tip = tipAt(LOB_RADIUS, u)
    const white = this.art.white(this.art.shell()) // asked for each frame, or it is swept away
    f.bed.alpha = INCOMING.bed * shown
    f.floor.at.alpha = shown
    f.over.at.alpha = INCOMING.over * shown
    f.over.at.visible = buried
    for (const { lit, arrows } of [f.floor, f.over]) {
      for (const g of lit) g.tint = tint
      arrows.forEach((parts, k) => {
        for (const g of parts) g.position.set([tip, 0, -tip, 0][k], [0, tip, 0, -tip][k])
      })
    }
    f.shadow.position.set(x * TILE_PX, y * TILE_PX)
    f.shadow.scale.set(1 - 0.35 * aloft)
    f.shadow.alpha = INCOMING.shadow.alpha * (1 - 0.5 * aloft)
    f.shell.position.set(x * TILE_PX, (y - up) * TILE_PX)
    f.shell.rotation = u * INCOMING.turns * Math.PI * 2 * (f.lob.tx < f.lob.x ? -1 : 1)
    for (const s of f.outline.flat()) s.texture = white
    for (const s of f.outline[1]) s.tint = tint
    f.shell.scale.set(INCOMING.size.floor + INCOMING.size.top * aloft)
  }

  /** Something went off here: the shell that was coming down on this spot. */
  private land(x: number, y: number): void {
    for (const [id, { lob }] of this.flights) {
      if (Math.hypot(lob.tx - x, lob.ty - y) < 0.05) return this.drop(id)
    }
  }

  private drop(id: EntityId): void {
    const f = this.flights.get(id)!
    this.flights.delete(id)
    for (const c of [f.bed, f.floor.at, f.over.at, f.shadow, f.shell]) {
      this.root.removeChild(c)
      c.destroy({ children: true })
    }
  }
}
