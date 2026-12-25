// What the tells need from the wire. `aiGoal` is the bulk of a guest's event
// traffic, so the host may keep back every one that has neither `alert` nor
// `flee` on either side of the change. A guest must then see the same tells.

import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { populateWorld, spawnNpc } from '../game/populate'
import { playerSpawnPoint } from '../game/spawnPlacement'
import { applyDamage } from '../game/systems/combat'
import { ALERT, BATTLE, FLEE, WANDER } from '../game/systems/goalCodes'
import { membersOf, spawnPack, spawnRaid } from '../game/systems/groups'
import { setupFloor } from '../game/systems/missions'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import { createWorld, type World } from '../game/world'
import { createGroupBeatsTracker } from './groupBeatsModel'
import { createSnitchTracker, type SnitchUi } from './snitchModel'
import { watch } from './tellsTestkit'

/** The least a host has to send. */
const needed = (ev: SimEvent): boolean =>
  ev.type !== 'aiGoal' || [ev.goal, ev.prev].some((g) => g === ALERT || g === FLEE)

const deck = (): { w: World; player: Entity } => {
  const w = worldFromRows(walledRoom(48, 30), { seed: 4 })
  const player = spawnPlayer(w, 0, 8.5, 15.5)
  player.health = { hp: 1e6, max: 1e6, iframes: 0 }
  return { w, player }
}
const shoot = (w: World, target: Entity, by: Entity, amount: number): void => {
  target.health!.iframes = 0
  applyDamage(w, target, amount, by.pos.x, by.pos.y, 0, by.id)
}

/** A world, and what is done to it on given ticks. */
interface Scene {
  w: World
  blows: (tick: number) => (() => void) | undefined
  ticks: number
}
type Saw = 'runs' | 'tips' | 'pops' | 'routs' | 'flags' | 'howls' | 'glares'

const SCENES: Record<string, { stage: () => Scene; shows: Saw[] }> = {
  'a witness runs and tells': {
    shows: ['runs', 'tips'],
    stage: () => {
      const { w, player } = deck()
      const victim = spawnNpc(w, 'civilian', 10.5, 15.5)
      spawnNpc(w, 'civilian', 13.5, 17.5)
      spawnNpc(w, 'warden', 23.5, 15.5).ai!.guard = true
      return { w, ticks: 300, blows: (t) => (t === 9 ? () => shoot(w, victim, player, 999) : undefined) }
    },
  },
  'a witness is shot on the way': {
    shows: ['runs', 'pops'],
    stage: () => {
      const { w, player } = deck()
      const victim = spawnNpc(w, 'civilian', 10.5, 15.5)
      const witness = spawnNpc(w, 'civilian', 13.5, 17.5)
      spawnNpc(w, 'warden', 23.5, 15.5).ai!.guard = true
      return { w, ticks: 120, blows: (t) => (t === 9 ? () => shoot(w, victim, player, 999) : t === 24 ? () => shoot(w, witness, player, 999) : undefined) }
    },
  },
  'a raid loses its bell': {
    shows: ['routs', 'flags'],
    stage: () => {
      const { w, player } = deck()
      const raid = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, player, ['leader', 'medic', 'grunt', 'grunt'])
      const leader = membersOf(w, raid.id).find((m) => m.archetype === 'bellwether')!
      return { w, ticks: 120, blows: (t) => (t === 9 ? () => shoot(w, leader, player, 9999) : undefined) }
    },
  },
  'a raid is worn down': {
    shows: ['routs', 'flags'],
    stage: () => {
      const { w, player } = deck()
      const raid = spawnRaid(w, 'assault', { x: 24.5, y: 15.5 }, player, ['grunt', 'grunt', 'grunt', 'grunt'])
      return { w, ticks: 120, blows: (t) => (t === 9 || t === 20 ? () => shoot(w, membersOf(w, raid.id)[0], player, 9999) : undefined) }
    },
  },
  'a pack is roused': {
    shows: ['howls', 'glares'],
    stage: () => {
      const { w, player } = deck()
      const pack = spawnPack(w, { x: 20.5, y: 15.5 }, 4)!
      return { w, ticks: 120, blows: (t) => (t === 9 ? () => shoot(w, membersOf(w, pack.id)[0], player, 1) : undefined) }
    },
  },
  'a lived-in floor, its settlers shot at for twenty seconds': {
    shows: ['runs', 'tips', 'pops'],
    stage: () => {
      const w = createWorld(12, 1)
      populateWorld(w)
      setupFloor(w)
      const at = playerSpawnPoint(w.level, 0)
      const player = spawnPlayer(w, 0, at.x, at.y)
      player.health = { hp: 1e6, max: 1e6, iframes: 0 }
      const settlers = (): Entity[] => w.entities.filter((e) => !e.dead && e.ai?.faction === 'civ')
      return {
        w,
        ticks: 600,
        blows: (t) => {
          const target = t % 30 === 0 ? settlers()[(t / 30) % Math.max(1, settlers().length)] : undefined
          if (!target) return undefined
          return () => {
            player.pos = { x: target.pos.x + 1, y: target.pos.y }
            shoot(w, target, player, t % 60 === 0 ? 3 : 999)
          }
        },
      }
    },
  },
}

describe('a guest sent only the aiGoal events with alert or flee on one side', () => {
  it.each(Object.entries(SCENES))('%s: every tick looks the same', (_, { stage, shows }) => {
    const { w, blows, ticks } = stage()
    const screen = watch(w, 'guest')
    const full = { snitch: createSnitchTracker(), beats: createGroupBeatsTracker() }
    const thin = { snitch: createSnitchTracker(), beats: createGroupBeatsTracker() }
    const thinLog = createEventLog()
    const seen = new Set<string>()
    let dropped = 0
    for (let t = 0; t < ticks; t++) {
      const blow = blows(t)
      if (blow) screen.strike(blow)
      screen.run(1, (view) => {
        const news = view.eventLog.filter((e) => e.tick === view.tick).flatMap((e) => e.events)
        dropped += news.filter((ev) => !needed(ev)).length
        thinLog.afterTick(view.tick, news.filter(needed))
        const thinView = { ...view, eventLog: thinLog.entries }
        const a = { ...full.snitch.update(view), ...full.beats.update(view) }
        const b = { ...thin.snitch.update(thinView), ...thin.beats.update(thinView) }
        expect(b).toEqual(a)
        for (const [k, v] of Object.entries(a)) if (v.length > 0) seen.add(k)
      })
    }
    expect([...seen]).toEqual(expect.arrayContaining(shows)) // it was worth watching
    expect(dropped).toBeGreaterThan(0) // and something was kept back
  })

  // Every order of up to five things that can befall a settler, likely or not.
  it('can cost a bubble in one case only, and can never put one where the full log has none', () => {
    const PLAYER = 1
    const SETTLER = 2
    const STALKER = 3
    const body = (id: number, archetype: string, more: Partial<Entity> = {}): Entity =>
      ({ id, archetype, pos: { x: id, y: 5 }, prevPos: { x: id, y: 5 }, facing: 0, ...more }) as Entity
    const entities = [body(PLAYER, 'player', { playerCtl: {} as Entity['playerCtl'] }), body(SETTLER, 'civilian'), body(STALKER, 'stalker')]

    type Step = 'hit' | { goal: string; targetId?: number }
    const STEPS: Step[] = ['hit', { goal: WANDER }, { goal: BATTLE }, { goal: ALERT }, { goal: FLEE }, { goal: FLEE, targetId: PLAYER }, { goal: FLEE, targetId: STALKER }]
    const play = (events: readonly SimEvent[], keep: (ev: SimEvent) => boolean): SnitchUi[] => {
      const tracker = createSnitchTracker()
      const log = createEventLog()
      return events.map((ev, tick) => {
        log.afterTick(tick, [ev].filter(keep))
        return tracker.update({ tick, runEpoch: 1, entities, events: [], eventLog: log.entries })
      })
    }

    let cases = 0
    let costly = 0
    const walk = (events: SimEvent[], goal: string): void => {
      if (events.length > 0) {
        cases++
        const now = play(events, () => true).at(-1)!
        const thin = play(events, needed).at(-1)!
        expect(thin.tips).toEqual(now.tips)
        if (thin.runs.length !== now.runs.length) {
          costly++
          expect(thin.runs).toEqual([])
          // The case: hurt, never frightened by it, and then from one calm goal
          // to another. The guest is not told it calmed down, and stays unsure.
          const after = events.slice(events.map((ev) => ev.type).lastIndexOf('hit') + 1)
          expect(after.length).toBeLessThan(events.length)
          expect(needed(after[0])).toBe(false)
        }
      }
      if (events.length === 5) return
      for (const step of STEPS) {
        if (step === 'hit') walk([...events, { type: 'hit', x: 2, y: 5, targetId: SETTLER, amount: 1 }], goal)
        else if (step.goal !== goal) walk([...events, { type: 'aiGoal', entityId: SETTLER, prev: goal, ...step }], step.goal)
      }
    }
    walk([], 'none')
    expect(cases).toBeGreaterThan(5000)
    expect(costly).toBeGreaterThan(0)
  })
})
