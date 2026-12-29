// The lift doors stand open. Somebody has gone to fetch a glass of water, and on the
// first deck of the station a cultist and a warden go on with an older argument.
import { describe, expect, it } from 'vitest'
import { HostSession } from '../../app/hostSession'
import { NetHostSession } from '../../app/netHost'
import type { Transport } from '../../net/types'
import { coopRig } from '../../app/earshotTestkit'
import type { Entity } from '../entity'
import { spawnPlayer } from '../player'
import { spawnNpc } from '../populate'
import { deserializeWorld, serializeWorld } from '../serialize'
import { expectWorldEqual, runTicks, walledRoom, worldFromRows } from '../testkit'
import { emptyInput, type InputCmd } from '../types'
import type { World } from '../world'
import { OFF_THE_CARDS_TICKS, startCalm } from './calm'
import { applyDamage } from './combat'
import { dealOpeningDraft, DRAFT_TICKS } from './draft'
import { nextFloor } from './missions'

const STILL: Partial<InputCmd> = { aimX: 0 }
const player = (w: World, id = 0): Entity => w.entities.find((e) => e.playerCtl?.playerId === id)!
/** One lit room, `crew` players at the door, one enemy eight steps off, looking. */
const room = ({ crew = 1, calm = true, cards = false } = {}): World => {
  const w = worldFromRows(walledRoom(16, 9), { seed: 5 })
  for (let id = 0; id < crew; id++) {
    const p = spawnPlayer(w, id, 2.5, 2.5 + id * 1.5)
    p.health!.iframes = 0
  }
  const foe = spawnNpc(w, 'acolyte', 10.5, 3.5)
  foe.facing = Math.PI
  if (cards) dealOpeningDraft(w)
  if (calm) startCalm(w)
  return deserializeWorld(serializeWorld(w))
}
const foe = (w: World): Entity => w.entities.find((e) => e.archetype === 'acolyte')!
const run = (w: World, n: number, cmd: Partial<InputCmd> = STILL, id = 0): World => runTicks(w, new Map([[id, cmd]]), n)
const hunted = (w: World): boolean => foe(w).ai!.targetId !== undefined

describe('nobody has touched anything yet', () => {
  it('and nobody comes, for five minutes; without the calm the same room is a fight', () => {
    const w = room()
    const before = player(w).health!.hp
    for (let i = 0; i < 300; i++) {
      run(w, 30)
      expect(hunted(w)).toBe(false)
    }
    expect(player(w).health!.hp).toBe(before)
    expect(w.calm).toBeDefined()

    const loud = room({ calm: false })
    run(loud, 150)
    expect(player(loud).health!.hp).toBeLessThan(before)
  })

  it.each<[string, Partial<InputCmd>]>([
    ['a step', { ...STILL, moveX: 1 }],
    ['half a push on the stick', { ...STILL, moveY: -0.2 }],
    ['a shot', { ...STILL, attack: true }],
    ['the special', { ...STILL, special: true }],
    ['a hand on something', { ...STILL, interact: true }],
    ['a throw', { ...STILL, throwItem: true }],
    ['a roll', { ...STILL, roll: true }],
    ['something out of the bag', { ...STILL, hotbar: 0 }],
    ['taking aim', { aimX: 0, aimY: 1 }],
  ])('%s ends it, at once and for good', (_, cmd) => {
    const w = room()
    run(w, 60)
    run(w, 1, cmd)
    expect(w.calm).toBeUndefined()
    // The special may have settled the matter already.
    if (!cmd.special) expect(run(w, 60) && hunted(w)).toBe(true)
    expect('calm' in serializeWorld(w)).toBe(false)
  })

  it('from then on it is the very run it would have been', () => {
    const [w, plain] = [room(), room({ calm: false })]
    // One tick of nothing, then the first step as soon as a step counts.
    delete w.calm
    startCalm(w)
    w.calm![0] = { since: -OFF_THE_CARDS_TICKS }
    for (const x of [w, plain]) run(x, 200, { ...STILL, moveX: 0.3, attack: true })
    expectWorldEqual(w, plain)
  })

  it('a stray shot passes by, until somebody has moved', () => {
    const w = room()
    run(w, 30)
    const p = player(w)
    expect(applyDamage(w, p, 10, 5, 5, 0, foe(w).id)).toBeNull()
    run(w, 1, { ...STILL, moveX: 1 })
    run(w, 3)
    expect(applyDamage(w, p, 10, 5, 5, 0, foe(w).id)).toBe(10)
  })

  it('the others still quarrel', () => {
    const w = room()
    const cultist = spawnNpc(w, 'mutant', 9.5, 6.5)
    const warden = spawnNpc(w, 'warden', 12.5, 6.5)
    run(w, 200)
    expect([cultist, warden].some((e) => e.dead || e.health!.hp < e.health!.max)).toBe(true)
    expect(w.calm).toBeDefined()
  })
})

describe('a hand that is not a move', () => {
  it('a mouse at rest points somewhere, and may drift; a turn is aiming', () => {
    const at = (deg: number): Partial<InputCmd> => ({ aimX: Math.cos((deg * Math.PI) / 180), aimY: Math.sin((deg * Math.PI) / 180) })
    const w = room()
    run(w, 100, at(80))
    run(w, 30, at(90))
    run(w, 30, at(70))
    // A mouse that leaves the window and comes back to where it was.
    run(w, 30)
    run(w, 30, at(80))
    expect(w.calm).toBeDefined()
    run(w, 1, at(100))
    expect(w.calm).toBeUndefined()
  })

  it('the press that takes the card is not the first shot, unless the finger stays on it', () => {
    const w = room({ cards: true })
    run(w, 40)
    const take = { ...STILL, attack: true }
    run(w, 1, take)
    expect(player(w).playerCtl!.draft).toBeUndefined()
    run(w, 5, take)
    run(w, 60)
    expect(w.calm).toBeDefined()
    expect(hunted(w)).toBe(false)

    const held = room({ cards: true })
    run(held, 40)
    run(held, 1 + OFF_THE_CARDS_TICKS, take)
    expect(held.calm).toBeDefined()
    run(held, 1, take)
    expect(held.calm).toBeUndefined()
  })

  it('steering the cards is not walking, and cards nobody picks change nothing', () => {
    const w = room({ cards: true })
    for (let i = 0; i < 5; i++) {
      run(w, 4, { ...STILL, moveX: 1 })
      run(w, 4)
    }
    run(w, DRAFT_TICKS + 100)
    expect(player(w).playerCtl!.draft).toBeUndefined()
    expect(w.calm).toBeDefined()
    expect(hunted(w)).toBe(false)
  })
})

describe('more than one', () => {
  it('the first of them to move moves for all', () => {
    const w = room({ crew: 3 })
    const still = new Map([0, 1, 2].map((id) => [id, STILL]))
    runTicks(w, still, 60)
    expect(w.calm).toBeDefined()
    runTicks(w, new Map(still).set(2, { ...STILL, moveY: 1 }), 1)
    expect(w.calm).toBeUndefined()
  })

  it('a friend over the air ends it on the host', async () => {
    let hand = emptyInput()
    const rig = await coopRig({ guestInput: () => ({ sample: () => ({ ...hand }) }) })
    const { world: w } = rig.hostSession
    expect(w.calm, 'a session without an opening has none').toBeUndefined()
    w.calm = {}
    await rig.play({ frames: 120 })
    expect(w.calm).toBeDefined()
    hand = { ...hand, moveX: 1 }
    await rig.play({ frames: 120 })
    expect(w.calm).toBeUndefined()
  })
})

describe('where it is and is not', () => {
  it('a run that opens on its cards has it, on each "Run it back" anew; a scenario, a link or an old save has not', () => {
    const open = new HostSession(3, { sample: emptyInput }, undefined, 'normal', true)
    expect(open.world.calm).toEqual({})
    open.world.calm = undefined
    open.restart()
    expect(open.world.calm).toEqual({})
    expect(new HostSession(3, { sample: emptyInput }).world.calm).toBeUndefined()
    open.playAuthored(() => room({ calm: false }))
    expect(open.world.calm).toBeUndefined()
  })

  it('a host for friends has it too, and anew each time', () => {
    const wire: Transport = { role: 'host', medium: 'local', maxPacket: 180, start: async () => {}, stop: async () => {}, sendPacket: async () => {}, on: () => () => {}, peers: () => [], reconnect: async () => {} }
    const host = new NetHostSession(3, 'Host', { sample: emptyInput }, wire, 'normal', undefined, undefined, true)
    host.beginGame()
    expect(host.world.calm).toEqual({})
    host.world.calm = undefined
    host.restart()
    expect(host.world.calm).toEqual({})
  })

  it('never begins in the middle of a run or on a later floor, and does not go downstairs', () => {
    const w = room({ calm: false })
    run(w, 1)
    startCalm(w)
    expect(w.calm).toBeUndefined()
    const deep = worldFromRows(walledRoom(8, 8), { floor: 2 })
    startCalm(deep)
    expect(deep.calm).toBeUndefined()
    const first = room()
    nextFloor(first)
    expect('calm' in first).toBe(false)
  })

  it('a run put away before the first step is taken up as calm, and is the same run', () => {
    const w = room()
    run(w, 47)
    const again = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))))
    expect(again.calm).toEqual(w.calm)
    for (const x of [w, again]) {
      run(x, 100)
      expect(hunted(x)).toBe(false)
      run(x, 100, { ...STILL, moveX: 1 })
    }
    expectWorldEqual(w, again)
  })
})
