import { describe, expect, it } from 'vitest'
import type { CoopSample } from '../input/gamepadCoop'
import { serializeWorld, deserializeWorld } from '../game/serialize'
import { dealFloorDraft, DRAFT_TICKS, floorDraftOffer, OPENING_DRAFT_STREAM } from '../game/systems/draft'
import { weaponStack } from '../game/systems/inventory'
import { expectWorldEqual } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { tickWorld } from '../game/world'
import { createHandRest, REST_TICKS } from './handRest'
import { HostSession } from './hostSession'

// Gale never lets go of the trigger. Four landings running she has come away with the
// card on the left, and four times she has said that the station cheats.

const SEED = 8401
const OPENING = floorDraftOffer(SEED, OPENING_DRAFT_STREAM)

type Hands = (tick: number) => Partial<InputCmd>
const still: Hands = () => ({})
const holding: Hands = () => ({ attack: true })
/** Two ticks down, two up: a thumb at seven and a half a second. */
const hammering: Hands = (t) => ({ attack: t % 4 < 2 })

/** A run that opens on a hand of cards, and what the thumbs do from its first tick. */
const landfall = (hands: Hands, second?: Hands) => {
  let t = -1
  const cmd = (h: Hands): InputCmd => ({ ...emptyInput(), ...h(t) })
  const coop = second && {
    sample: (): CoopSample => ({ inputs: new Map([[1, cmd(second)]]), joins: t === 0 ? [1] : [], leaves: [], pauses: [] }),
  }
  const s = new HostSession(SEED, { sample: () => cmd(hands) }, coop, 'normal', true)
  const who = (slot: number) => s.world.entities.find((e) => e.playerCtl?.playerId === slot)!
  return {
    s,
    run: (n: number) => {
      for (let i = 0; i < n; i++) {
        t++
        s.tick()
      }
    },
    choosing: (slot = 0) => !!who(slot).playerCtl!.draft,
    cursor: (slot = 0) => who(slot).playerCtl!.draft!.cursor,
    mods: (slot = 0) => (weaponStack(who(slot))!.mods ?? []).map((m) => m.id),
  }
}
/** `first` until tick `at`, then `after`, counted from there. */
const then = (first: Hands, at: number, after: Hands): Hands => (t) => (t < at ? first(t) : after(t - at))
const press: Hands = (t) => ({ attack: t === 0 })

describe('the ring round a card', () => {
  it('is faint from the first frame, for cards that came up a moment ago', () => {
    const r = landfall(still)
    expect(r.s.renderView().restless, 'the opening hand').toEqual([0])
    r.run(REST_TICKS)
    expect(r.s.renderView().restless).toEqual([])
    // Two sets of stairs, the second taken by whoever did not wait for Gale.
    dealFloorDraft(r.s.world, 1)
    expect(r.s.renderView().restless, 'the next one').toEqual([0])
    r.run(REST_TICKS)
    expect(r.s.renderView().restless).toEqual([])
    delete r.s.self.playerCtl!.draft
    expect(r.s.renderView().restless, 'no cards at all').toEqual([])
  })

  it('waits for each player at this screen by themselves, tick for tick with the button', () => {
    const r = landfall(then(hammering, 30, still), still)
    r.run(REST_TICKS - 1)
    expect(r.s.renderView().restless).toEqual([0, 1])
    r.run(1)
    expect(r.s.renderView().restless).toEqual([0])
    // Gale's last press was in tick 29.
    r.run(29)
    expect(r.s.renderView().restless).toEqual([0])
    r.run(1)
    expect(r.s.renderView().restless).toEqual([])
  })

  it.each([0, 1, 2, 3])('takes the card from the first tick it is lit, and in no tick before (%i)', (phase) => {
    for (const early of [0, 1]) {
      const at = 30 + phase + REST_TICKS - early
      const r = landfall(then((t) => ({ attack: t % 4 === (29 + phase) % 4 }), 30 + phase, (t) => ({ attack: t === at - 30 - phase })))
      r.run(at)
      expect(r.s.renderView().restless).toEqual(early ? [0] : [])
      r.run(1)
      expect(r.choosing()).toBe(!!early)
    }
  })

  it('says nothing once nobody holds cards', () => {
    const r = landfall(then(still, 40, press))
    r.run(60)
    expect(r.choosing()).toBe(false)
    expect(r.s.renderView().restless).toEqual([])
  })
})

describe('a hand of cards comes up over the fight', () => {
  it.each([
    ['the trigger', hammering],
    ['the use button', ((t) => ({ interact: t % 4 < 2 })) as Hands],
    ['both in turn', ((t) => ({ attack: t % 6 < 2, interact: t % 6 > 2 && t % 6 < 5 })) as Hands],
    ['a slow thumb, twice a second', ((t) => ({ attack: t % 15 < 3 })) as Hands],
    ['one that lets go for a moment short of the rest', ((t) => ({ attack: t % (REST_TICKS + 1) < 2 })) as Hands],
  ])('hammering %s takes nothing', (_, hands) => {
    const r = landfall(hands)
    r.run(DRAFT_TICKS - 5)
    expect(r.choosing()).toBe(true)
    expect(r.mods()).toEqual([])
  })

  it('who never stops gets the card they point at when the time is up', () => {
    const r = landfall(hammering)
    r.run(DRAFT_TICKS + 1)
    expect(r.choosing()).toBe(false)
    expect(r.mods()).toEqual([OPENING[0]])
  })

  it('once the thumb has been still for a moment, the next press takes the card', () => {
    const r = landfall(then(hammering, 40, then(still, REST_TICKS, press)))
    r.run(40 + REST_TICKS)
    expect(r.choosing()).toBe(true)
    r.run(1)
    expect(r.choosing()).toBe(false)
    expect(r.mods()).toEqual([OPENING[0]])
  })

  it('and not one tick sooner', () => {
    const r = landfall(then(hammering, 40, then(still, REST_TICKS - 3, press))) // the last hammer stroke ended at 38
    r.run(80)
    expect(r.choosing()).toBe(true)
  })

  it('a press the moment the cards come up is not an answer to them, even from hands that were still', () => {
    const r = landfall(then(still, 5, press))
    r.run(REST_TICKS)
    expect(r.choosing()).toBe(true)
  })

  it('a trigger held down since before does not count as still, and letting go of it takes nothing', () => {
    const r = landfall(then(holding, 200, still))
    r.run(300)
    expect(r.choosing()).toBe(true)
  })

  it('the stick moves along the cards all the while, and the button takes the one it stopped at', () => {
    const flick: Hands = (t) => ({ moveX: t >= 0 && t < 12 && t % 6 < 3 ? 1 : 0 })
    const r = landfall(then((t) => ({ ...hammering(t), ...flick(t - 10) }), 22, then(still, REST_TICKS, press)))
    r.run(23)
    expect(r.cursor()).toBe(2)
    r.run(REST_TICKS + 1)
    expect(r.mods()).toEqual([OPENING[2]])
  })

  it('a tap on a card needs no rest', () => {
    const r = landfall((t) => ({ ...hammering(t), ...(t === 6 && { draftPick: 1 }) }))
    r.run(7)
    expect(r.mods()).toEqual([OPENING[1]])
  })

  it('on one sofa, each thumb is its own', () => {
    const r = landfall(then(still, REST_TICKS + 3, press), hammering)
    r.run(REST_TICKS + 20)
    expect([r.choosing(0), r.choosing(1)]).toEqual([false, true])
  })
})

describe('the next hand', () => {
  it('wants its own moment of rest', () => {
    const r = landfall(then(still, REST_TICKS, press))
    r.run(REST_TICKS + 1)
    expect(r.choosing()).toBe(false)
    const deal = () => (r.s.self.playerCtl!.draft = { offer: [...OPENING], cursor: 0, until: r.s.world.tick + DRAFT_TICKS, held: 7 })
    deal()
    r.run(REST_TICKS)
    expect(r.choosing()).toBe(true)
    deal() // the team took the stairs before this one was answered: new cards, no gap between
    const w = r.s.world
    const rest = createHandRest()
    const inputs = () => new Map([[0, { ...emptyInput(), attack: true }]])
    for (let i = 0; i < REST_TICKS; i++) rest.calm(w, new Map())
    const calm = inputs()
    rest.calm(w, calm)
    expect(calm.get(0)!.attack).toBe(true)
    deal()
    const again = inputs()
    rest.calm(w, again)
    expect(again.get(0)!.attack).toBe(false)
  })
})

describe('what it leaves alone', () => {
  it('nobody without cards, no other button, and never the command somebody else still holds', () => {
    const r = landfall(still)
    const rest = createHandRest()
    const given: InputCmd = { ...emptyInput(), seq: 9, moveX: 1, attack: true, interact: true, special: true, roll: true, hotbar: 2, draftPick: 1 }
    const kept = structuredClone(given)
    const inputs = new Map([[0, given], [5, { ...given }]])
    rest.calm(r.s.world, inputs)
    expect(given).toEqual(kept)
    expect(inputs.get(0)).toEqual({ ...kept, attack: false, interact: false })
    expect(inputs.get(5)).toEqual(kept) // no such player
    delete r.s.self.playerCtl!.draft
    const fight = new Map([[0, given]])
    rest.calm(r.s.world, fight)
    expect(fight.get(0)).toBe(given)
  })

  it('a recording holds what the sim was given: played back without this, it is the same run', () => {
    const r = landfall(then(hammering, 60, then(still, REST_TICKS + 1, hammering)))
    const w = deserializeWorld(serializeWorld(r.s.world))
    const tape: Map<number, InputCmd>[] = []
    r.s.onTickInputs = (inputs) => tape.push(new Map([...inputs].map(([k, v]) => [k, { ...v }])))
    r.run(200)
    expect(r.mods()).toEqual([OPENING[0]])
    for (const inputs of tape) tickWorld(w, inputs)
    expectWorldEqual(w, r.s.world)
  })
})
