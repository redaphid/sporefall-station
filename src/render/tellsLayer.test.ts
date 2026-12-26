// The layer on a busy night: a settler telling, a raid breaking and a pack
// turning at once, drawn every frame from both seats.

import { describe, expect, it } from 'vitest'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { applyDamage } from '../game/systems/combat'
import { membersOf, spawnPack, spawnRaid } from '../game/systems/groups'
import { walledRoom, worldFromRows } from '../game/testkit'
import { TellsLayer } from './tellsLayer'
import { SEATS, watch } from './tellsTestkit'

/** How much is drawn: shapes on the layer's one Graphics. */
const strokes = (layer: TellsLayer): number =>
  (layer as unknown as { g: { context: { instructions: unknown[] } } }).g.context.instructions.length

describe.each(SEATS)('the tells layer, on the %s', (seat) => {
  it('draws nothing on a quiet deck, draws all three beats, and clears up after itself', () => {
    const w = worldFromRows(walledRoom(48, 30), { seed: 9 })
    const player = spawnPlayer(w, 0, 10.5, 15.5)
    player.health = { hp: 100000, max: 100000, iframes: 0 }
    const victim = spawnNpc(w, 'civilian', 12.5, 15.5)
    spawnNpc(w, 'civilian', 15.5, 12.5)
    spawnNpc(w, 'warden', 25.5, 11.5).ai!.guard = true
    const layer = new TellsLayer()
    const screen = watch(w, seat)
    const seen = { runs: false, tips: false, routs: false, flags: false, howls: false, glares: false }
    let most = 0
    const draw = (v: Parameters<TellsLayer['update']>[0]): void => {
      layer.update(v, 0.5)
      const up = (Object.keys(seen) as (keyof typeof seen)[]).filter((k) => layer.last[k].length > 0)
      for (const k of up) seen[k] = true
      most = Math.max(most, strokes(layer))
      const busy = up.length > 0 || layer.last.pops.length > 0
      expect(strokes(layer) > 0).toBe(busy)
    }
    screen.run(5, draw)
    expect(most).toBe(0)
    const raid = spawnRaid(w, 'assault', { x: 42.5, y: 25.5 }, player, ['leader', 'grunt', 'grunt'])
    const pack = spawnPack(w, { x: 6.5, y: 25.5 }, 4)!
    screen.run(5, draw)
    screen.strike(() => {
      for (const [target, amount] of [[victim, 999], [membersOf(w, raid.id)[0], 9999], [membersOf(w, pack.id)[0], 1]] as const)
        applyDamage(w, target, amount, player.pos.x, player.pos.y, 0, player.id)
    })
    screen.run(400, draw)
    expect(seen).toEqual({ runs: true, tips: true, routs: true, flags: true, howls: true, glares: true })

    // Everyone gone between two frames: nothing is left hanging in the air.
    layer.update({ ...screen.view(), entities: [], tick: w.tick + 500 }, 0)
    expect(strokes(layer)).toBe(0)
  })
})

it('the arrows at a snitch`s feet are drawn the same for a friend who cannot see the warden', () => {
  const w = worldFromRows(walledRoom(48, 30), { seed: 9 })
  const player = spawnPlayer(w, 0, 10.5, 15.5)
  const victim = spawnNpc(w, 'civilian', 12.5, 15.5)
  victim.health = { hp: 500, max: 500, iframes: 0 }
  const warden = spawnNpc(w, 'warden', 25.5, 11.5)
  warden.ai!.guard = true
  const [sees, blind] = [new TellsLayer(), new TellsLayer()]
  const drawn = (l: TellsLayer): string => {
    const { bounds } = (l as unknown as { g: { context: { bounds: Record<'minX' | 'minY' | 'maxX' | 'maxY', number> } } }).g.context
    return [strokes(l), bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].map((n) => n.toFixed(3)).join(' ')
  }
  const screen = watch(w, 'guest')
  let pointed = 0
  screen.strike(() => applyDamage(w, victim, 3, player.pos.x, player.pos.y, 0, player.id))
  screen.run(40, (v) => {
    sees.update(v, 0)
    blind.update({ ...v, entities: v.entities.filter((e) => e.id !== warden.id) }, 0)
    expect(drawn(blind)).toBe(drawn(sees))
    if (sees.last.runs[0]?.guardId === warden.id && blind.last.runs[0]?.to) pointed++
  })
  expect(pointed).toBeGreaterThan(20)
})
