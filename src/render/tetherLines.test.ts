// What the screens show of a line: the one that runs the sim, and the friend's across
// the bog, who hears of it once and has to work the rest out alone.

import { Graphics } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import { netGuest } from '../app/netGuestTestkit'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { kill } from '../game/systems/combat'
import { tie, TETHER_REACH, type TetherLine } from '../game/systems/tether'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import type { World } from '../game/world'
import { toWireEntity, wireEvents } from '../net/protocol/messages'
import { cordBlocks, createTethers, loopBlocks, TetherLayer } from './tetherLines'

const hall = (): { w: World; me: Entity; a: Entity; b: Entity; c: Entity } => {
  const w = worldFromRows(walledRoom(34, 15), { seed: 1229, hostile: true })
  const me = spawnPlayer(w, 0, 4.5, 7.5)
  const [a, b, c] = [[12.5, 7.5], [15.5, 7.5], [13.5, 9.5]].map(([x, y]) => {
    const e = spawnNpc(w, 'mutant', x, y)
    delete e.ai
    return e
  })
  return { w, me, a, b, c }
}

/** Both screens, for `ticks`: how each has the line, tick by tick. `at` does the deed. */
const watch = async (w: World, at: Record<number, () => void>, ticks: number, old = false) => {
  const g = await netGuest()
  const [hostLog, guestLog] = [createEventLog(), createEventLog()]
  const [host, guest] = [createTethers(), createTethers()]
  const seen: { host: TetherLine[]; guest: TetherLine[] }[] = []
  for (let i = 0; i < ticks; i++) {
    runTicks(w, new Map(), 1)
    at[i]?.()
    for (const e of w.entities) if (e.dead) w.byId.delete(e.id)
    w.entities = w.entities.filter((e) => !e.dead)
    const news = wireEvents(w.events) as SimEvent[]
    if (news.length > 0 && !old) g.events(...news)
    g.snap(...w.entities.map((e) => toWireEntity(e, w.tick)))
    g.session.tick()
    const drawn = g.session.renderView()
    guestLog.frame(drawn.tick, drawn.events)
    hostLog.afterTick(w.tick, w.events)
    seen.push({
      host: host({ events: w.events, eventLog: hostLog.entries, tick: w.tick, runEpoch: 0 }, w.entities),
      guest: guest({ ...drawn, eventLog: guestLog.entries }, drawn.entities),
    })
  }
  return seen
}
const who = (l: TetherLine[]) => l.map((t) => [t.a, t.b])

describe('the line on both screens', () => {
  it('a mark, a line, a death, a new line: the friend has each when the host has it', async () => {
    const { w, me, a, b, c } = hall()
    const seen = await watch(w, {
      5: () => tie(w, a, 120, me.id),
      25: () => tie(w, b, 120, me.id),
      55: () => kill(w, a),
      85: () => tie(w, c, 120, me.id),
    }, 240)
    for (const [t, line] of [[3, []], [15, [[a.id, undefined]]], [45, [[a.id, b.id]]], [75, [[b.id, undefined]]], [105, [[b.id, c.id]]], [230, []]] as const) {
      expect(who(seen[t].host), `host, ${t}`).toEqual(line)
      expect(who(seen[t].guest), `guest, ${t}`).toEqual(line)
    }
  })

  it('they part: it is gone from both, and nobody had to say so', async () => {
    const { w, me, a, b } = hall()
    const seen = await watch(w, { 5: () => { tie(w, a, 120, me.id); tie(w, b, 120, me.id) }, 40: () => { b.pos.x = a.pos.x + TETHER_REACH + 1 } }, 70)
    expect([who(seen[30].host), who(seen[30].guest)]).toEqual([[[a.id, b.id]], [[a.id, b.id]]])
    expect([who(seen[65].host), who(seen[65].guest)]).toEqual([[], []])
  })

  it('a host that knows nothing of lines says nothing, and nothing is drawn', async () => {
    const { w } = hall()
    expect((await watch(w, {}, 20, true)).flatMap((s) => s.guest)).toEqual([])
  })
})

describe('whose line it is', () => {
  const log = (tick: number, ...events: SimEvent[]) => ({ events, tick, runEpoch: 0 })
  it('two players, a line each; a new one takes the place of one’s own only', () => {
    const { a, b, c } = hall()
    const read = createTethers()
    const bodies = [a, b, c]
    expect(who(read(log(1, { type: 'tether', by: 90, a: a.id, b: b.id, ticks: 120 }, { type: 'tether', by: 91, a: b.id, b: c.id, ticks: 120 }), bodies))).toEqual([[a.id, b.id], [b.id, c.id]])
    expect(who(read(log(2, { type: 'tether', by: 91, a: c.id, ticks: 120 }), bodies))).toEqual([[a.id, b.id], [c.id, undefined]])
    expect(read(log(3, { type: 'floorChange', floor: 2 }), bodies), 'and none on the next floor').toEqual([])
  })

  it('a save opened in the middle of a line shows it, though nobody says so again', () => {
    const { w, me, a, b } = hall()
    tie(w, a, 120, me.id)
    tie(w, b, 120, me.id)
    expect(who(createTethers()(log(w.tick), w.entities))).toEqual([[a.id, b.id]])
  })
})

describe('how it looks', () => {
  it('unbroken from one to the other, however they stand, with an edge under every block', () => {
    for (const [x, y] of [[100, 0], [0, 100], [-70, 30], [3, 1], [0, 0], [192, 0]])
      for (const still of [false, true]) {
        const all = cordBlocks(10, 20, 10 + x, 20 + y, 7, false, still)
        const cord = all.slice(all.length / 2)
        for (const [ex, ey] of [[10, 20], [10 + x, 20 + y]])
          expect(cord.some((k) => Math.abs(k.x - ex) <= 1 && Math.abs(k.y - ey) <= 1)).toBe(true)
        cord.slice(1).forEach((k, i) => expect(Math.max(Math.abs(k.x - cord[i].x), Math.abs(k.y - cord[i].y))).toBeLessThanOrEqual(6))
      }
  })

  it('it hangs when they stand close and is straight before it snaps', () => {
    const sag = (len: number) => Math.max(...cordBlocks(0, 0, len, 0, 0, false, true).map((k) => k.y))
    expect(sag(64)).toBeGreaterThan(9)
    expect(sag(TETHER_REACH * 32 - 2)).toBeLessThanOrEqual(1)
  })

  it('it lights up all along when something goes over, and holds still for who asked for that', () => {
    const lit = (hurt: boolean) => cordBlocks(0, 0, 100, 0, 3, hurt).filter((k) => k.color === 0xdcc4ff).length
    expect(lit(true)).toBeGreaterThan(lit(false) * 4)
    expect(cordBlocks(0, 0, 90, 10, 3, false, true)).toEqual(cordBlocks(0, 0, 90, 10, 44, false, true))
    expect(loopBlocks(5, 5, 3, true)).toEqual(loopBlocks(5, 5, 44, true))
    expect(loopBlocks(5, 5, 3)).not.toEqual(loopBlocks(5, 5, 44))
  })

  it('no line, no paint; and none to somebody on another storey', () => {
    const { w, me, a, b } = hall()
    const layer = new TetherLayer()
    const g = layer.root.children[0] as Graphics
    const view = () => ({ events: [], tick: w.tick, runEpoch: 0, entities: w.entities })
    const strokes = (shown: Entity[]) => { layer.update(view(), shown, 1); return g.context.instructions.length }
    expect(strokes(w.entities)).toBe(0)
    tie(w, a, 120, me.id)
    tie(w, b, 120, me.id)
    expect(strokes(w.entities)).toBeGreaterThan(20)
    expect(strokes([a])).toBe(0)
  })
})
