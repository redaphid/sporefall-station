// Odile has player one and Bram has player two, one television between them, and a
// storeroom nobody has the whole of. Each reads their own sign, presses, and the thing
// it named is the thing that answers.

import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { keycardId } from '../game/data/items'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { applyDamage, kill } from '../game/systems/combat'
import { spawnObject } from '../game/systems/objects'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import { SLOT_COLORS } from '../render/playerIdentity'
import { createUseHint } from './useHintModel'
import { createUseSigns, hang, signFor, type UseSign } from './useSigns'

const CARD = keycardId('wing1', 'essence lab')
const door = (w: World, tx: number, ty: number, d: Partial<NonNullable<Entity['door']>> = {}): Entity => {
  const e = makeEntity('door', 'door', tx + 0.5, ty + 0.5, 0.5)
  e.door = { open: false, locked: false, lockLevel: 0, ...d }
  e.interact = { verb: 'open', range: 1.3 }
  return addEntity(w, e)
}
const HATCH = { locked: true, sealKind: 'keycard', keyId: CARD, wing: 'wing1' } as const

const evening = (stands: [number, number][], furnish: (w: World) => unknown = () => {}) => {
  const w = worldFromRows(walledRoom(24, 12), { floor: 3, hostile: false })
  w.mode = 'normal'
  w.revivesLeft = 5
  furnish(w)
  const people = stands.map(([x, y], slot) => spawnPlayer(w, slot, x, y))
  const signs = createUseSigns()
  /** What is in each pair of hands: a keyboard, then controllers. */
  let keys: (string | undefined)[] = ['E', 'B', 'B', 'B']
  let sofa: number[] | undefined = people.slice(1).map((_, i) => i + 1)
  const view = (): RenderView => ({
    entities: w.entities,
    events: w.events,
    tick: w.tick,
    runEpoch: 1,
    level: w.level,
    floor: w.floor,
    missionText: '',
    missionComplete: false,
    gameOver: w.gameOver,
    self: people[0],
    ...(sofa?.length && { sofa }),
  })
  const look = (menu = false) => signs.update(view(), (slot) => keys[slot], menu)
  const play = (ticks: number, inputs: Record<number, Partial<InputCmd>> = {}, menu = false) => {
    let now: ReturnType<typeof signs.update> = { signs: [] }
    for (let t = 0; t < ticks; t++) {
      runTicks(w, new Map(Object.entries(inputs).map(([slot, cmd]) => [Number(slot), cmd])), 1)
      now = look(menu)
    }
    return now
  }
  return { w, people, view, look, play, hold: (k: typeof keys) => (keys = k), sit: (s?: number[]) => (sofa = s), read: (ticks = 30) => play(ticks).signs.map(said) }
}
const said = (s: UseSign): string => `${s.readers.map((r) => `P${r + 1}`).join('+')} ${[...s.keys, s.text].join(' ')}`

describe('a sign each', () => {
  it('by the thing they stand at, in their colour, with the button in their hands, and it does what it says', () => {
    let d!: Entity
    let machine!: Entity
    const { w, people, play } = evening([[5.5, 5.6], [15.5, 5.6]], (w) => ((d = door(w, 5, 4)), (machine = spawnObject(w, 'vending', 15, 4))))
    const { signs } = play(30)
    expect(signs.map(said)).toEqual(['P1 E Open', 'P2 B Take 10 scrip'])
    expect(signs.map((s) => [s.id, s.color, s.stand])).toEqual([[d.id, SLOT_COLORS[0], [people[0].pos]], [machine.id, SLOT_COLORS[1], [people[1].pos]]])
    runTicks(w, new Map([[1, { interact: true }]]), 1)
    expect([people[0].playerCtl!.cash, people[1].playerCtl!.cash, d.door!.open]).toEqual([0, 10, false])
  })

  it('two at one door who would do the same read one sign, a key for each kind of hands', () => {
    const { people, play, hold } = evening([[5.2, 5.6], [5.9, 5.6]], (w) => door(w, 5, 4))
    const { signs } = play(30)
    expect(signs.map(said)).toEqual(['P1+P2 E B Open'])
    expect(signs[0].color, 'nobody’s in particular').toBeUndefined()
    expect(signs[0].stand).toEqual(people.map((p) => p.pos))
    hold(['B', 'B'])
    expect(play(1).signs.map(said), 'the same button is one key').toEqual(['P1+P2 B Open'])
    hold([undefined, 'B'])
    expect(play(1).signs.map(said), 'thumbs on the glass have a button with the words on it').toEqual(['P1+P2 B Open'])
  })

  it('one has the keycard and one has not: a sign each, and neither is a lie', () => {
    let d!: Entity
    const { w, people, play } = evening([[5.2, 5.6], [5.9, 5.6]], (w) => (d = door(w, 5, 4, HATCH)))
    people[1].loadout!.inventory.push({ itemId: CARD, qty: 1 })
    expect(play(30).signs.map(said)).toEqual(['P1 Needs keycard', 'P2 B Unlock'])
    runTicks(w, new Map([[0, { interact: true }]]), 1)
    expect(d.door!.locked).toBe(true)
    runTicks(w, new Map([[1, { interact: true }]]), 1)
    expect(d.door!.locked).toBe(false)
  })

  it('whoever comes late does not make the sign blink, and whoever leaves takes only their key along', () => {
    const { people, play } = evening([[5.5, 5.6], [9.5, 5.6]], (w) => door(w, 5, 4))
    expect(play(30).signs.map((s) => [said(s), s.alpha])).toEqual([['P1 E Open', 1]])
    people[1].pos = { x: 5.9, y: 5.6 }
    const seen = Array.from({ length: 20 }, () => play(1).signs)
    expect(new Set(seen.map((s) => s.map((x) => x.alpha).join()))).toEqual(new Set(['1']))
    expect([...new Set(seen.map((s) => s.map(said).join()))]).toEqual(['P1 E Open', 'P1+P2 E B Open'])
    people[0].pos = { x: 9.5, y: 8.5 }
    expect(play(1).signs.map((s) => [said(s), s.color, s.alpha])).toEqual([['P2 B Open', SLOT_COLORS[1], 1]])
  })

  it('a fight at one end of the room is no reason to be quiet at the other', () => {
    const { w, look, read } = evening([[4.5, 5.6], [19.5, 5.6]], (w) => (door(w, 4, 4), door(w, 19, 4)))
    expect(read()).toEqual(['P1 E Open', 'P2 B Open'])
    const brute = spawnNpc(w, 'mutant', 20.5, 8.5)
    brute.ai!.dormant = true
    brute.status!.stun = 9999
    applyDamage(w, brute, 1, 19, 8, 0, 0)
    expect(w.events.some((e) => e.type === 'hit')).toBe(true)
    expect(look().signs.map(said)).toEqual(['P1 E Open'])
    expect(read(30), 'for as long as it is a fight').toEqual(['P1 E Open'])
    expect(read(60)).toEqual(['P1 E Open', 'P2 B Open'])
  })

  it('down, holding cards or with a menu up: nothing for them, and nothing taken from the other', () => {
    const { w, people, play, read } = evening([[5.5, 5.6], [15.5, 5.6]], (w) => (door(w, 5, 4), door(w, 15, 4)))
    expect(read()).toHaveLength(2)
    kill(w, people[0])
    expect(read(5)).toEqual(['P2 B Open'])
    expect(play(5, {}, true).signs).toEqual([])
  })

  it('alone it is the tag it always was, to the letter, and its edge has nobody’s colour', () => {
    const { view, play, sit } = evening([[5.5, 5.6], [15.5, 5.6]], (w) => (door(w, 5, 4), door(w, 15, 4)))
    sit(undefined)
    const alone = createUseHint()
    for (let t = 0; t < 40; t++) {
      const { intent, signs } = play(1)
      const { intent: was, tag } = alone.update(view())
      expect(intent).toEqual(was)
      expect(signs).toEqual(tag ? [{ ...tag, readers: [0], keys: ['E'], stand: [tag.self] }] : [])
    }
  })

  it('what a press would do is asked for whoever the screen follows, not for the friend beside them', () => {
    const { play } = evening([[9.5, 8.5], [5.5, 5.6]], (w) => door(w, 5, 4))
    const { intent, signs } = play(30)
    expect(intent).toBeUndefined()
    expect(signs.map(said)).toEqual(['P2 B Open'])
  })

  it('four of them, one door: one sign, and never a key twice', () => {
    const { read } = evening([[5.5, 5.6], [5.5, 3.4], [4.4, 4.5], [6.6, 4.5]], (w) => door(w, 5, 4))
    expect(read()).toEqual(['P1+P2+P3+P4 E B Open'])
  })
})

describe('hanging one with the others', () => {
  const tag = (over: Partial<UseSign> = {}) => ({ id: 7, x: 1, y: 1, text: 'Open', acts: true, alpha: 0.5, below: false, self: { x: 1, y: 2 }, fallen: [], ...over })
  const who = { playerCtl: { playerId: 2 } } as unknown as Entity

  it('a refusal has no key, whatever is in the hands', () => {
    expect(signFor({ sofa: [1] }, who, tag({ acts: false }), 'B').keys).toEqual([])
    expect(signFor({ sofa: [1] }, who, tag(), 'B')).toMatchObject({ keys: ['B'], readers: [2], color: SLOT_COLORS[2] })
    expect(signFor({ sofa: [] }, who, tag(), 'B').color).toBeUndefined()
  })

  it('the same words by another door are another sign', () => {
    const signs: UseSign[] = []
    for (const over of [{}, { id: 8 }, { text: 'Close' }]) hang(signs, signFor({}, who, tag(over), 'B'))
    expect(signs).toHaveLength(3)
    hang(signs, signFor({}, who, tag({ alpha: 0.9 }), 'E'))
    expect(signs).toHaveLength(3)
    expect(signs[0]).toMatchObject({ alpha: 0.9, keys: ['B', 'E'], readers: [2, 2] })
  })
})
