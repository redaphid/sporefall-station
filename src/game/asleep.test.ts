// "Mum? No, I can talk. No, nothing important. I am only standing in a corridor."

import { describe, expect, it } from 'vitest'
import { isAsleep } from './asleep'
import type { Entity } from './entity'
import { CONSIDERATIONS } from './systems/behaviors'
import { livePlayers } from './systems/groups'
import { BATTLE, PURSUE } from './systems/goalCodes'
import { populateWorld, spawnNpc } from './populate'
import { spawnPlayer } from './player'
import { deserializeWorld, serializeWorld } from './serialize'
import { applyDamage, kill } from './systems/combat'
import { shock } from './systems/interactions'
import { applyAreaEffect } from './systems/itemEffects'
import { setupFloor, WAKE_TICKS } from './systems/missions'
import { addStatus, applyStatus } from './systems/statusFx'
import { arm, expectWorldEqual, runTicks, walledRoom, worldFromRows } from './testkit'
import type { InputCmd } from './types'
import { createWorld, type World } from './world'

const AWAY = { away: true } as const
type Hands = Map<number, Partial<InputCmd>>
const bramAway: Hands = new Map([[1, AWAY]])

/** One hall, Ann by the lift and Bram in the middle of it. */
const hall = ({ hostile = true, revives = 0 } = {}) => {
  const rows = walledRoom(40, 16)
  rows[13] = `${rows[13].slice(0, 36)}E${rows[13].slice(37)}`
  const w = worldFromRows(rows, { seed: 9, mode: 'normal', hostile })
  w.revivesLeft = revives
  const [ann, bram] = [spawnPlayer(w, 0, 36.5, 2.5), spawnPlayer(w, 1, 14.5, 8.5)]
  for (const e of [ann, bram]) {
    arm(e, 'rivetDriver')
    e.health!.iframes = 0
  }
  return { w, ann, bram }
}
const populated = (seed: number, floor: number): World => {
  const w = createWorld(seed, floor)
  populateWorld(w)
  setupFloor(w)
  return w
}
const doze = (w: World): void => void runTicks(w, bramAway, 1)
const ROUGHS = ['warden', 'brute', 'mutant', 'gloamhound', 'stalker', 'robot', 'breacher', 'lobber', 'drowner', 'cinder']
const roughsRound = (w: World, at: Entity, kinds = ROUGHS): Entity[] =>
  kinds.map((kind, i) => {
    const turn = (i / kinds.length) * Math.PI * 2
    const e = spawnNpc(w, kind, at.pos.x + Math.cos(turn) * 4, at.pos.y + Math.sin(turn) * 4)
    e.ai!.mode = 'aggro'
    e.ai!.targetId = at.id
    return e
  })

describe('a body whose phone is asleep', () => {
  it.each(ROUGHS)('a %s that was after it leaves it alone, and goes for it again after the first press', (kind) => {
    const { w, ann, bram } = hall()
    ann.pos = { x: 36.5, y: 2.5 }
    roughsRound(w, bram, [kind, kind])
    doze(w)
    const at = { ...bram.pos }
    for (let i = 0; i < 40; i++) {
      runTicks(w, bramAway, 30)
      ann.health!.hp = ann.health!.max
      expect(bram.health!.hp).toBe(bram.health!.max)
      expect(bram.playerCtl!.downed).toBeUndefined()
    }
    expect(Math.hypot(bram.pos.x - at.x, bram.pos.y - at.y), 'nobody drags them off').toBeLessThan(3)
    // One step, and they are in the middle of it.
    runTicks(w, new Map([[1, { moveX: 1 }]]), 1)
    expect(isAsleep(bram)).toBe(false)
    for (let i = 0; i < 60 && bram.health!.hp === bram.health!.max; i++) runTicks(w, new Map([[1, { moveX: i % 2 ? 1 : -1 }]]), 30)
    expect(bram.health!.hp).toBeLessThan(bram.health!.max)
  })

  it('nobody in a whole room of them has it for a target', () => {
    const { w, ann, bram } = hall()
    const roughs = roughsRound(w, bram)
    doze(w)
    runTicks(w, bramAway, 30)
    for (let i = 0; i < 600; i++) {
      runTicks(w, bramAway, 1)
      ann.health!.hp = ann.health!.max
      for (const e of roughs) if (!e.dead && e.ai!.attack) expect(e.ai!.targetId, e.archetype).not.toBe(bram.id)
    }
  })

  it.each([[1, 1], [2, 2], [5, 3], [7, 4], [8, 5], [11, 7]])('on a real floor, in the room everybody guards (seed %i, floor %i): nobody goes for it', (seed, floor) => {
    const w = populated(seed, floor)
    const ann = spawnPlayer(w, 0, w.level.spawn.x + 0.5, w.level.spawn.y + 0.5)
    const guards = w.entities.filter((e) => e.ai)
    expect(guards.length).toBeGreaterThan(8)
    let hunted = 0
    for (const post of guards.filter((_, i) => i % 7 === 0).slice(0, 4)) {
      const bram = spawnPlayer(w, 1, post.pos.x + 0.9, post.pos.y)
      bram.health!.iframes = 0
      for (let i = 0; i < 200; i++) {
        runTicks(w, bramAway, 1)
        ann.health!.hp = ann.health!.max
        if (w.entities.some((e) => !e.dead && e.ai?.targetId === bram.id && (e.ai.goal === BATTLE || e.ai.goal === PURSUE))) hunted++
      }
      expect([bram.health!.hp, hunted]).toEqual([bram.health!.max, 0])
      w.entities.splice(w.entities.indexOf(bram), 1)
      w.byId.delete(bram.id)
    }
  })

  it('no thought in any of their heads is about it, though every one of these is about somebody awake', () => {
    const about = { asleep: new Set<string>(), awake: new Set<string>() }
    for (const [seed, floor] of [[1, 1], [5, 3], [8, 5]]) {
      const w = populated(seed, floor)
      w.aiFlags = { ...w.aiFlags, infection: true }
      for (const e of w.entities.filter((e) => e.ai && !e.dead)) {
        const bram = spawnPlayer(w, 1, e.pos.x + 0.9, e.pos.y)
        delete e.ai!.dormant
        for (const as of ['asleep', 'awake'] as const) {
          if (as === 'asleep') bram.playerCtl!.asleep = 0
          else delete bram.playerCtl!.asleep
          for (const [name, consider] of Object.entries(CONSIDERATIONS)) {
            e.infected = name === 'infest'
            if (consider(w, e).some((c) => c.target === bram.id)) about[as].add(name)
          }
          e.infected = false
          if (livePlayers(w).includes(bram)) about[as].add('raids and packs')
        }
        w.entities.pop()
        w.byId.delete(bram.id)
      }
    }
    expect([...about.asleep]).toEqual([])
    expect([...about.awake]).toEqual(expect.arrayContaining(['threat', 'defendMyWing', 'pounce', 'infest', 'stalkWeakest', 'raids and packs']))
  })

  it('nothing hurts it: not a blow, a blast, a shock, a flame or frost', () => {
    const { w, bram } = hall({ hostile: false })
    doze(w)
    expect(applyDamage(w, bram, 50, 0, 0, 5, 0)).toBeNull()
    applyAreaEffect(w, bram.pos.x, bram.pos.y, { kind: 'explode', radius: 3, damage: 200 }, 0)
    for (const status of ['wet', 'burning', 'frozen', 'spore', 'stun', 'sleep', 'electrified']) applyStatus(w, bram, status, 90, 0)
    for (const status of ['wet', 'spore']) addStatus(w, bram, status, 90) // waded in, or breathed in
    shock(w, bram, 60, 0)
    expect(bram.fx ?? {}).toEqual({})
    expect([bram.status!.stun, bram.status!.sleep]).toEqual([0, 0])
    runTicks(w, bramAway, 120)
    expect([bram.health!.hp, bram.vel]).toEqual([bram.health!.max, { x: 0, y: 0 }])
  })

  it('was on fire when the phone went dark: it does not burn on', () => {
    const { w, bram } = hall({ hostile: false })
    applyStatus(w, bram, 'burning', 300)
    runTicks(w, new Map(), 30)
    const { hp } = bram.health!
    expect(hp).toBeLessThan(bram.health!.max)
    runTicks(w, bramAway, 120)
    expect(bram.health!.hp).toBe(hp)
  })

  it('nor does it mend: a pocket is not a sick bay', () => {
    const { w, ann, bram } = hall({ hostile: false })
    ann.health!.hp = bram.health!.hp = 20
    runTicks(w, bramAway, 1200)
    expect(ann.health!.hp).toBeGreaterThan(20)
    expect(bram.health!.hp).toBe(20)
  })

  it('does not get anybody up by lying near them, and is itself got up by whoever is there', () => {
    const { w, ann, bram } = hall({ hostile: false, revives: 3 })
    ann.pos = { x: bram.pos.x + 0.8, y: bram.pos.y }
    doze(w)
    kill(w, ann)
    runTicks(w, bramAway, 200)
    expect(ann.playerCtl!.downed).toMatchObject({ reviveProgress: 0 })
    runTicks(w, new Map([[1, { interact: true }]]), 1)
    runTicks(w, new Map(), 200)
    expect(ann.playerCtl!.downed).toBeUndefined()
    kill(w, bram)
    runTicks(w, bramAway, 200)
    expect(bram.playerCtl!.downed).toBeUndefined()
  })

  it('but a friend half on their feet is not let go, and a second fall is another matter', () => {
    const { w, ann, bram } = hall({ hostile: false, revives: 3 })
    ann.pos = { x: bram.pos.x + 0.8, y: bram.pos.y }
    kill(w, ann)
    runTicks(w, new Map(), 20)
    runTicks(w, bramAway, 60)
    expect(ann.playerCtl!.downed!.reviveProgress).toBeGreaterThan(75)
    runTicks(w, bramAway, 20)
    expect([ann.playerCtl!.downed, w.revivesLeft]).toEqual([undefined, 2])
    ann.health!.iframes = 0
    kill(w, ann)
    runTicks(w, bramAway, 200)
    expect(ann.playerCtl!.downed).toMatchObject({ reviveProgress: 0 })
  })
})

// Somebody's stray shot, a barrel, two of them quarrelling: the goal falls, and the nearest
// of the crew is standing right there with their eyes shut.
describe('the goal falls at the sleeper\'s feet', () => {
  /** Bram next to the goal, Ann at the far end, the whole hall awake. */
  const beside = () => {
    const it = hall()
    const goal = spawnNpc(it.w, 'mutant', 15.5, 8.5)
    Object.assign(it.w.mission, { template: 'assassinate', targetEntityId: goal.id, complete: false })
    const roughs = roughsRound(it.w, it.ann)
    return { ...it, goal, roughs }
  }
  const alert = (w: World) => w.events.find((e) => e.type === 'stationAlert')

  it('the station calls for whoever is up, however far off, and nobody turns on the sleeper', () => {
    const { w, ann, bram, goal } = beside()
    doze(w)
    goal.dead = true
    runTicks(w, bramAway, 1)
    expect(alert(w)).toMatchObject({ focusId: ann.id })
    expect(w.mission.alertFocusId).toBe(ann.id)
    for (const e of w.entities) if (e.ai && !e.dead) expect(e.ai.rel?.[bram.id], e.archetype).toBeUndefined()
    for (let i = 0; i < 90; i++) {
      runTicks(w, bramAway, 1)
      ann.health!.hp = ann.health!.max
      expect(w.entities.filter((e) => !e.dead && e.ai?.targetId === bram.id)).toEqual([])
    }
  })

  it('with their phone in hand it is them, as ever', () => {
    const { w, bram, goal } = beside()
    goal.dead = true
    runTicks(w, new Map(), 1)
    expect(alert(w)).toMatchObject({ focusId: bram.id })
  })

  it('a friend on the floor is called for before the sleeper, and after anybody on their feet', () => {
    const { w, ann, bram, goal } = beside()
    const cleo = spawnPlayer(w, 2, 30.5, 8.5)
    doze(w)
    cleo.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    goal.dead = true
    const again = deserializeWorld(serializeWorld(w))
    runTicks(w, bramAway, 1)
    expect(alert(w)).toMatchObject({ focusId: ann.id })
    again.byId.get(ann.id)!.dead = true
    runTicks(again, bramAway, 1)
    expect(alert(again)).toMatchObject({ focusId: cleo.id })
    expect(bram.dead).toBeUndefined()
  })

  it('nobody but sleepers left: the doors fly open and the exit is free all the same', () => {
    const { w, ann, bram, goal } = beside()
    doze(w)
    ann.dead = true
    goal.dead = true
    runTicks(w, bramAway, 1)
    expect([w.mission.complete, w.mission.exitUnlocked, w.mission.alertFocusId]).toEqual([true, true, bram.id])
  })
})

describe('awake again', () => {
  it.each<[string, Partial<InputCmd>]>([
    ['a step', { moveY: -1 }],
    ['a shot', { attack: true }],
    ['Use', { interact: true }],
    ['a grenade', { special: true }],
    ['a roll', { roll: true }],
    ['a throw', { throwItem: true }],
    ['another gun', { hotbar: 0 }],
    ['a mod', { modSwap: 1 }],
    ['a card', { draftPick: 0 }],
  ])('with %s', (_, cmd) => {
    const { w, bram } = hall({ hostile: false })
    doze(w)
    runTicks(w, new Map([[1, cmd]]), 1)
    expect('asleep' in bram.playerCtl!).toBe(false)
  })

  it('but not by lying there and pointing at things, for however long', () => {
    const { w, bram } = hall({ hostile: false })
    doze(w)
    const since = bram.playerCtl!.asleep
    for (let i = 0; i < 300; i++) runTicks(w, new Map([[1, { aimX: Math.cos(i), aimY: Math.sin(i) }]]), 1)
    expect(bram.playerCtl!.asleep).toBe(since)
    expect(applyDamage(w, bram, 10, 0, 0, 0, 0)).toBeNull()
  })

  it('a press in the tick the phone goes dark is still a press', () => {
    const { w, bram } = hall({ hostile: false })
    runTicks(w, new Map([[1, { ...AWAY, roll: true }]]), 1)
    expect(isAsleep(bram)).toBe(false)
    doze(w)
    expect(isAsleep(bram)).toBe(true)
  })
})

describe('the others go on', () => {
  it('to the exit, and the sleeper is taken along, still asleep and still safe', () => {
    const { w, ann, bram } = hall()
    doze(w)
    w.mission.complete = w.mission.exitUnlocked = true
    ann.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
    runTicks(w, bramAway, 1)
    expect(w.floor).toBe(2)
    expect(w.entities).toContain(bram)
    bram.health!.iframes = 0
    expect(applyDamage(w, bram, 50, 0, 0, 5, 0)).toBeNull()
  })

  it('the last one awake is down: up again on a revive, as if alone', () => {
    const { w, ann } = hall({ hostile: false, revives: 1 })
    runTicks(w, bramAway, WAKE_TICKS + 1)
    kill(w, ann)
    runTicks(w, bramAway, 30 * 30 + 1)
    expect([w.gameOver, ann.dead, ann.playerCtl!.downed, w.revivesLeft]).toEqual([false, undefined, undefined, 0])
  })

  it('the last one awake is dead for good: the run waits half a minute from when the phone went dark, and no longer', () => {
    const { w, ann } = hall({ hostile: false })
    doze(w)
    runTicks(w, bramAway, 100)
    kill(w, ann)
    runTicks(w, bramAway, WAKE_TICKS - 101)
    expect(w.gameOver).toBe(false)
    runTicks(w, bramAway, 2)
    expect(w.gameOver).toBe(true)
  })

  it('and it goes on if they press something in time, and brings the other back a floor down', () => {
    const { w, ann, bram } = hall({ hostile: false })
    doze(w)
    kill(w, ann)
    runTicks(w, bramAway, 600)
    runTicks(w, new Map([[1, { moveX: 1 }]]), 1)
    runTicks(w, new Map(), WAKE_TICKS)
    expect(w.gameOver).toBe(false)
    w.mission.exitUnlocked = true
    bram.pos = { x: w.level.exit.x + 0.5, y: w.level.exit.y + 0.5 }
    runTicks(w, new Map(), 1)
    expect(w.entities.filter((e) => e.playerCtl).map((e) => e.playerCtl!.playerId)).toEqual([1, 0])
  })

  it('two down and a third who has slept long: that is the end of it', () => {
    const { w, ann } = hall({ hostile: false, revives: 5 })
    const cleo = spawnPlayer(w, 2, 30, 8)
    runTicks(w, bramAway, WAKE_TICKS + 1)
    kill(w, ann)
    kill(w, cleo)
    runTicks(w, bramAway, 1)
    expect(w.gameOver).toBe(true)
  })
})

it('saved in the middle of the call, it is the same world', () => {
  const { w, bram } = hall()
  roughsRound(w, bram)
  runTicks(w, bramAway, 40)
  const again = deserializeWorld(serializeWorld(w))
  expect(isAsleep(again.byId.get(bram.id)!)).toBe(true)
  runTicks(w, bramAway, 200)
  runTicks(again, bramAway, 200)
  expectWorldEqual(again, w)
})

it('a run in which nobody dozes off carries no mark of it', () => {
  const { w } = hall()
  runTicks(w, new Map([[1, { moveX: 1 }]]), 60)
  expect(JSON.stringify(serializeWorld(w))).not.toContain('asleep')
})
