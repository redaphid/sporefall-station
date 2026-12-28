// The arrow lay on the third card for nineteen seconds, while Ines read it out loud and
// asked whether anybody minded. The ring was on the first. The clock took the first.

import { describe, expect, it } from 'vitest'
import type { DraftHand, Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { DRAFT_TICKS } from '../game/systems/draft'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { tickWorld, type World } from '../game/world'
import { STEP_TICKS, withDraftPicks } from './draftPick'

const OFFER = ['velocity', 'pierce', 'homing']

/** One player, a hand of `offer`, and whatever their keys are doing meanwhile. */
const table = (offer = OFFER, cursor = 0) => {
  const made = worldFromRows(walledRoom(20, 9), { seed: 5 })
  const p = spawnPlayer(made, 0, 6.5, 4.5)
  p.playerCtl!.draft = { offer: [...offer], cursor, until: made.tick + DRAFT_TICKS, held: 7 }
  const w: World = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(made))))
  const me = (): Entity => w.entities.find((e) => e.playerCtl)!
  let keys: Partial<InputCmd> = {}
  const src = withDraftPicks({ sample: () => ({ ...emptyInput(), ...keys }) }, () => me().playerCtl!.draft)
  const sent: InputCmd[] = []
  const tick = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      const cmd = src.sample()
      sent.push(cmd)
      tickWorld(w, new Map([[0, cmd]]))
    }
  }
  return { w, me, src, tick, sent, hand: () => me().playerCtl!.draft, keys: (k: Partial<InputCmd>) => void (keys = k) }
}
const mods = (e: Entity): string[] => e.loadout!.inventory.flatMap((s) => (s.mods ?? []).map((m) => m.id))

describe('the ring comes to the arrow', () => {
  it.each([0, 1, 2].flatMap((from) => [0, 1, 2].map((to) => [from, to])))('from card %i to card %i, in no time, and stays', (from, to) => {
    const t = table(OFFER, from)
    t.tick(2)
    t.src.point(to)
    t.tick(3)
    expect(t.hand()!.cursor).toBe(to)
    t.tick(60)
    expect(t.hand()!.cursor).toBe(to)
  })

  it('on the very tick the cards come up, when no push counts yet', () => {
    const t = table()
    t.src.point(2)
    t.tick(STEP_TICKS + 6)
    expect(t.hand()!.cursor).toBe(2)
  })

  it('the clock takes the card under the arrow', () => {
    const t = table()
    t.tick(5)
    t.src.point(2)
    t.tick(DRAFT_TICKS)
    expect(t.hand()).toBeUndefined()
    expect(mods(t.me())).toEqual(['homing'])
  })

  it('and so does a button', () => {
    const t = table()
    t.tick(5)
    t.src.point(1)
    t.tick(4)
    t.keys({ attack: true })
    t.tick()
    expect(mods(t.me())).toEqual(['pierce'])
  })

  it('a longer row, the short way round; and from one to the next and back without waiting', () => {
    const t = table(['velocity', 'pierce', 'homing', 'bulk', 'rapid'])
    t.tick(2)
    t.src.point(4)
    t.tick(4)
    expect(t.hand()!.cursor).toBe(4)
    t.src.point(2)
    t.tick(1)
    t.src.point(1)
    t.tick(12)
    expect(t.hand()!.cursor).toBe(1)
    t.tick(30)
    expect(t.hand()!.cursor).toBe(1)
  })

  it('every step it takes is one that a stick could have taken', () => {
    const t = table()
    t.tick(2)
    t.src.point(1)
    t.tick(20)
    for (const cmd of t.sent) expect({ ...cmd, moveX: 0 }).toEqual(emptyInput())
    expect(new Set(t.sent.map((c) => c.moveX))).toEqual(new Set([0, 1]))
  })
})

describe('and leaves everything else alone', () => {
  it('whoever pushes the stick has the last word', () => {
    const t = table()
    t.tick(2)
    t.src.point(2)
    t.keys({ moveX: 1 })
    t.tick(3)
    t.keys({})
    t.tick(40)
    expect(t.hand()!.cursor).toBe(1)
  })

  it('once it is there it is done: a friend`s controller that shares this seat may take it on', () => {
    const t = table()
    t.tick(2)
    t.src.point(2)
    t.tick(10)
    t.hand()!.cursor = 1 // joined further out (input/sharedPads.ts), and never seen here
    t.tick(30)
    expect(t.hand()!.cursor).toBe(1)
  })

  it('a click takes the card it is on, wherever the ring was going', () => {
    const t = table()
    t.tick(2)
    t.src.point(1)
    t.src.pick(2)
    t.tick()
    expect(t.hand()).toBeUndefined()
    expect(mods(t.me())).toEqual(['homing'])
    t.tick(20)
    expect(t.sent.slice(2).every((c) => c.moveX === 0)).toBe(true)
  })

  it('no cards: nobody takes a step for it, now or when the next ones come', () => {
    const t = table()
    delete t.me().playerCtl!.draft
    const at = { ...t.me().pos }
    t.src.point(2)
    t.tick(20)
    expect(t.me().pos).toEqual(at)
    t.me().playerCtl!.draft = { offer: [...OFFER], cursor: 0, until: t.w.tick + 300, held: 0 }
    t.tick(20)
    expect(t.hand()!.cursor).toBe(0)
  })

  it('the hand closes under the push: not one step into the room', () => {
    const t = table()
    t.tick(2)
    t.src.point(1)
    t.tick()
    delete t.me().playerCtl!.draft
    const at = { ...t.me().pos }
    t.tick(20)
    expect(t.me().pos).toEqual(at)
  })

  it('no such card, or no number at all: the ring stays', () => {
    const t = table()
    t.tick(2)
    for (const bad of [3, 99, -1, 0.5, NaN]) {
      t.src.point(bad)
      t.tick(15)
      expect(t.hand()!.cursor).toBe(0)
    }
    expect(t.sent.every((c) => c.moveX === 0)).toBe(true)
  })

  it('a hand of one, and a source nobody told of any hand', () => {
    const t = table(['velocity'])
    t.tick(2)
    t.src.point(0)
    t.tick(5)
    expect(t.sent.every((c) => c.moveX === 0)).toBe(true)
    const deaf = withDraftPicks({ sample: emptyInput })
    deaf.point(1)
    expect(deaf.sample()).toEqual(emptyInput())
  })
})

describe('a host far away', () => {
  /** The ring moves `late` samples after a push that is `heard`. */
  const far = (late: number, heard: (push: number) => boolean) => {
    const hand: DraftHand = { offer: [...OFFER], cursor: 0, until: 9999, held: 0 }
    const due: number[] = []
    let [held, pushes, t] = [0, 0, 0]
    const src = withDraftPicks({ sample: emptyInput }, () => hand)
    return {
      hand,
      src,
      run(n: number) {
        for (let i = 0; i < n; i++, t++) {
          if (due[0] === t) hand.cursor = (hand.cursor + (due.shift(), 1)) % 3
          const { moveX } = src.sample()
          if (moveX !== 0 && !held && heard(pushes++)) due.push(t + late)
          held = moveX
        }
      },
      pushes: () => pushes,
    }
  }

  it('is not pushed twice while it thinks', () => {
    const f = far(9, () => true)
    f.src.point(1)
    f.run(60)
    expect([f.hand.cursor, f.pushes()]).toEqual([1, 1])
  })

  it('that never heard of the push is told again', () => {
    const f = far(4, (n) => n > 1)
    f.src.point(1)
    f.run(80)
    expect([f.hand.cursor, f.pushes()]).toEqual([1, 3])
  })
})
