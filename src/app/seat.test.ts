import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { createSeat, FALLEN_FRIEND_S, LIDS_DOWN_S, LIDS_UP_S, OWN_BODY_S, watchable, type Seat, type SeatView } from './seat'

// Bram (P2) dies early, as Bram does. Odile (P1) and Cleo (P3) carry on without them,
// and Dov (P4) is in the kitchen, fetching crisps.

const DT = 1 / 60
const body = (slot: number, x: number, y = 0, over: { downed?: boolean; dead?: boolean } = {}): Entity =>
  ({
    id: 100 + slot,
    kind: 'player',
    pos: { x, y },
    prevPos: { x, y },
    dead: !!over.dead,
    playerCtl: { playerId: slot, ...(over.downed ? { downed: { bleedOut: 900 } } : {}) },
  }) as unknown as Entity

const bram = (over = {}): Entity => body(1, 0, 0, { dead: true, ...over })
const view = (entities: Entity[], over: Partial<SeatView> = {}): SeatView => ({ entities, self: bram(), gameOver: false, floor: 1, runEpoch: 1, ...over })

/** Looks for `s` seconds and says whom the eyes were on, each once, in order. */
const sit = (seat: Seat, v: SeatView, s: number, ...more: [ReadonlySet<number>?, boolean?]): (number | undefined)[] => {
  const seen: (number | undefined)[] = []
  for (let t = 0; t < s - DT / 2; t += DT) {
    const slot = seat.look(v, DT, ...more)?.slot
    if (!seen.length || seen.at(-1) !== slot) seen.push(slot)
  }
  return seen
}
const seated = (v: SeatView): Seat => {
  const seat = createSeat()
  sit(seat, v, OWN_BODY_S + 2)
  return seat
}

describe('who sits down', () => {
  it('nobody alive, and nobody who is only down: help comes to where they lie', () => {
    const crew = [body(0, 3), body(2, 5)]
    for (const self of [body(1, 0), body(1, 0, 0, { downed: true })]) {
      const seat = createSeat()
      expect(sit(seat, view([self, ...crew], { self }), 30)).toEqual([undefined])
      expect(seat.asks).toBeUndefined()
      expect(seat.dark).toBe(0)
    }
  })

  it('the dead, after a moment by their own body', () => {
    const seat = createSeat()
    const v = view([body(0, 3)])
    expect(sit(seat, v, OWN_BODY_S - 0.1)).toEqual([undefined])
    expect(seat.asks).toBeUndefined()
    expect(sit(seat, v, 1)).toEqual([undefined, 0])
  })

  it('not once the run is over, and not in a run of one', () => {
    expect(sit(createSeat(), view([body(0, 3)], { gameOver: true }), 30)).toEqual([undefined])
    expect(sit(createSeat(), view([]), 30)).toEqual([undefined])
    expect(sit(createSeat(), view([body(0, 3)], { self: undefined }), 30)).toEqual([undefined])
  })

  it('and up they get for a new run, with a new body or with the old one still dead', () => {
    const v = view([body(0, 3)])
    const seat = seated(v)
    expect(sit(seat, { ...v, runEpoch: 2 }, 1)).toEqual([undefined])
    expect(seat.asks).toBeUndefined()
    expect(sit(seat, { ...v, runEpoch: 2 }, OWN_BODY_S)).toEqual([undefined, 0])
  })

  it('a rule that brings them back needs to tell nobody: their own eyes, that very frame, no dark', () => {
    const crew = [body(0, 3), body(2, 9)]
    for (const mid of [0, LIDS_DOWN_S / 2, LIDS_DOWN_S + LIDS_UP_S / 2]) {
      const seat = seated(view(crew))
      seat.next()
      sit(seat, view(crew), mid)
      const up = body(1, 40)
      expect(seat.look(view([up, ...crew], { self: up }), DT)).toBeUndefined()
      expect([seat.dark, seat.asks, seat.cut]).toEqual([0, undefined, mid < 1])
      // And killed again, it starts from the beginning.
      expect(sit(seat, view(crew), OWN_BODY_S - 0.1)).toEqual([undefined])
      expect(sit(seat, view(crew), 1)).toEqual([undefined, 0])
    }
  })
})

describe('whom they watch', () => {
  it('the nearest friend on their feet, before a nearer one on the floor', () => {
    expect(seated(view([body(0, 30), body(2, 9), body(3, 2, 0, { downed: true })])).look(view([body(0, 30), body(2, 9), body(3, 2, 0, { downed: true })]), DT)?.slot).toBe(2)
    const down = view([body(3, 2, 0, { downed: true })])
    expect(seated(down).look(down, DT)?.slot).toBe(3)
  })

  it('stays by a friend who goes down: somebody is coming, and it is worth seeing', () => {
    const seat = seated(view([body(0, 3), body(2, 9)]))
    expect(sit(seat, view([body(0, 3, 0, { downed: true }), body(2, 9)]), 60)).toEqual([0])
  })

  it('the picture follows the body itself, not a copy of where it was', () => {
    const odile = body(0, 3)
    const v = view([odile])
    const seat = seated(v)
    odile.prevPos = { ...odile.pos }
    odile.pos.x = 3.2
    expect(seat.look(v, DT)).toEqual({ slot: 0, pos: { x: 3.2, y: 0 }, prevPos: { x: 3, y: 0 }, other: undefined, beside: false })
  })

  it('a friend who falls keeps the picture for a moment, then the one nearest to them', () => {
    const [odile, cleo, dov] = [body(0, 3), body(2, 60), body(3, 5)]
    const seat = seated(view([odile, cleo]))
    sit(seat, view([odile, cleo]), 1)
    odile.pos.x = 55
    seat.look(view([odile, cleo, dov]), DT)
    const after = view([cleo, dov])
    expect(sit(seat, after, FALLEN_FRIEND_S - 0.1)).toEqual([0])
    expect(seat.look(after, DT)?.pos).toEqual({ x: 55, y: 0 })
    expect(sit(seat, after, 1)).toEqual([0, 2])
  })

  it('moves on from one who said goodbye, though the body still stands there', () => {
    const v = view([body(0, 3), body(2, 9)])
    const seat = seated(v)
    expect(sit(seat, { ...v, gone: [0] }, FALLEN_FRIEND_S + 1)).toEqual([0, 2])
    expect(watchable({ ...v, gone: [0, 2] })).toEqual([])
  })

  it('and back to the card when that was the last of them', () => {
    const seat = seated(view([body(0, 3)]))
    expect(sit(seat, view([]), FALLEN_FRIEND_S + 5)).toEqual([0, undefined])
    expect(seat.asks).toBeUndefined()
  })

  it('the end of the run stays where the last of them fell, in the light, for the card to come up over', () => {
    const v = view([body(0, 3), body(2, 9)])
    const seat = seated(v)
    seat.next()
    sit(seat, v, LIDS_DOWN_S / 2)
    expect(seat.look(view([], { gameOver: true }), DT)).toMatchObject({ slot: 0, pos: { x: 3, y: 0 } })
    expect(seat.dark).toBe(0)
    expect(seat.cut).toBe(false)
    expect(sit(seat, view([], { gameOver: true }), 20)).toEqual([0])
    // And the next run finds them on their own feet.
    const up = body(1, 70)
    expect(seat.look(view([up], { self: up, runEpoch: 2 }), DT)).toBeUndefined()
    expect(seat.cut).toBe(true)
  })

  it('takes the stairs with them: no body to stay by, and no card between two floors', () => {
    const seat = createSeat()
    sit(seat, view([body(0, 3)]), 0.5)
    expect(sit(seat, view([body(0, 70)], { floor: 2 }), 0.5)).toEqual([undefined, 0])
    // A guest's floor is empty until the first word of the new one.
    expect(sit(seat, view([], { floor: 3 }), 0.5)).toEqual([0])
    expect(sit(seat, view([body(0, 12)], { floor: 3 }), 5)).toEqual([0])
  })

  it('who died while the phone was asleep, some floors up, has no body here to stay by either', () => {
    const seat = createSeat()
    const crew = [body(0, 70)]
    expect(sit(seat, view(crew, { self: body(1, 0) }), 5)).toEqual([undefined])
    // The new floor is up before the word that they are dead.
    expect(sit(seat, view(crew, { floor: 3, self: undefined }), 0.1)).toEqual([undefined])
    expect(sit(seat, view(crew, { floor: 3 }), 0.5)).toEqual([undefined, 0])
  })

  it('but one who came down those stairs alive and died here has', () => {
    const seat = createSeat()
    const crew = [body(0, 70)]
    sit(seat, view(crew, { self: body(1, 0) }), 5)
    sit(seat, view(crew, { floor: 3, self: undefined }), 0.1)
    sit(seat, view(crew, { floor: 3, self: body(1, 40) }), DT)
    expect(sit(seat, view(crew, { floor: 3 }), OWN_BODY_S - 0.1)).toEqual([undefined])
  })

  it('somebody alive on this very screen has it to themselves', () => {
    const v = view([body(0, 1), body(2, 50), body(3, 60)])
    const seat = createSeat()
    expect(sit(seat, v, OWN_BODY_S + 1, new Set([1, 2]))).toEqual([undefined, 2])
    expect(seat.look(v, DT, new Set([1, 2]))).toMatchObject({ slot: 2, other: undefined, beside: true })
    seat.next()
    expect(sit(seat, v, 3, new Set([1, 2]))).toEqual([2])
    // Until they have fallen as well.
    expect(sit(seat, view([body(0, 1), body(3, 60)]), 3, new Set([1, 2]))).toEqual([2, 3])
  })
})

describe('a body', () => {
  it('that is dead and not yet swept from the floor is nobody to watch', () => {
    const v = view([body(0, 1, 0, { dead: true }), body(2, 50)])
    const seat = seated(v)
    expect(seat.look(v, DT)).toMatchObject({ slot: 2, other: undefined })
  })
})

describe('the button', () => {
  it('goes round all of them by number, and says beforehand whom it goes to', () => {
    const v = view([body(3, 9), body(0, 3), body(2, 1)])
    const seat = seated(v)
    const went: (number | undefined)[] = []
    for (let i = 0; i < 4; i++) {
      const to = seat.look(v, DT)!.other
      went.push(to)
      seat.next()
      expect(sit(seat, v, 1).at(-1)).toBe(to)
    }
    expect(went).toEqual([3, 0, 2, 3])
  })

  it('does nothing with one friend left, while still by the body, and for the living', () => {
    const one = view([body(0, 3)])
    const seat = seated(one)
    expect(seat.look(one, DT)!.other).toBeUndefined()
    seat.next()
    expect(sit(seat, one, 2)).toEqual([0])
    expect(seat.dark).toBe(0)

    const early = createSeat()
    const two = view([body(0, 3), body(2, 9)])
    sit(early, two, 1)
    early.next()
    expect(sit(early, two, 1)).toEqual([undefined])

    const alive = createSeat()
    const up = body(1, 0)
    alive.look(view([up, body(0, 3)], { self: up }), DT)
    alive.next()
    expect(alive.asks).toBeUndefined()
  })

  it('hammered, it ends where the last tap said, and never shows the card', () => {
    const v = view([body(0, 3), body(2, 9), body(3, 12)])
    const seat = seated(v)
    let to: number | undefined
    for (let i = 0; i < 7; i++) {
      to = seat.look(v, DT)!.other
      seat.next()
      expect(sit(seat, v, 0.05)).not.toContain(undefined)
    }
    expect(sit(seat, v, 2).at(-1)).toBe(to)
    expect(seat.dark).toBe(0)
  })

  it('goes where it says and never offers the friend on the screen, however it is pressed', () => {
    const v = view([body(0, 3), body(2, 9)])
    const seat = seated(v)
    for (let i = 0; i < 200; i++) {
      const seen = seat.look(v, DT)!
      expect(seen.other).toBe(seen.slot === 0 ? 2 : 0)
      if (i % 7 < 3) seat.next()
    }
  })

  it('pressed on somebody who falls in that very blink: not the card, but the next one up', () => {
    const v = view([body(0, 3), body(2, 9), body(3, 12)])
    const seat = seated(v)
    seat.next()
    seat.look(v, DT)
    const seen = sit(seat, view([body(0, 3), body(3, 12)]), FALLEN_FRIEND_S + 2)
    expect(seen).not.toContain(undefined)
    expect(seen).not.toContain(2)
    expect(seat.dark).toBe(0)
  })
})

describe('the blink', () => {
  it('asks the host before it looks, looks only in the dark, and opens again', () => {
    const v = view([body(0, 3), body(2, 9)])
    const seat = seated(v)
    seat.next()
    expect(seat.asks).toBe(2)
    const film: [number | undefined, number][] = []
    const cuts: number[] = []
    for (let t = 0; t < LIDS_DOWN_S + LIDS_UP_S + 0.1; t += DT) {
      film.push([seat.look(v, DT)?.slot, seat.dark])
      if (seat.cut) cuts.push(film.length - 1)
    }
    const cut = film.findIndex(([slot]) => slot === 2)
    expect(cuts).toEqual([cut])
    expect(film[cut][1]).toBe(1)
    expect(cut * DT).toBeGreaterThanOrEqual(LIDS_DOWN_S - 2 * DT)
    expect(film.at(-1)).toEqual([2, 0])
    // Never lighter on the way down, never darker on the way up.
    for (let i = 1; i < film.length; i++) expect(Math.sign(film[i][1] - film[i - 1][1]) * (i <= cut ? 1 : -1)).toBeGreaterThanOrEqual(0)
  })

  it('one long frame, as when a phone wakes, does not get it stuck in the dark', () => {
    const v = view([body(0, 3)])
    const seat = createSeat()
    seat.look(v, DT)
    for (let i = 0; i < 6; i++) seat.look(v, 40)
    expect(seat.look(v, 40)?.slot).toBe(0)
    expect(seat.dark).toBe(0)
  })
})

describe('a question on the card', () => {
  it('is not pulled away from under a thumb, stairs or no stairs', () => {
    const v = view([body(0, 3)])
    const seat = createSeat()
    expect(sit(seat, v, OWN_BODY_S * 4, undefined, true)).toEqual([undefined])
    expect(sit(seat, { ...v, floor: 2 }, 5, undefined, true)).toEqual([undefined])
    expect(sit(seat, { ...v, floor: 2 }, OWN_BODY_S + 1)).toEqual([undefined, 0])
  })

  it('and once they sit, a question does not hold them by a friend who fell', () => {
    const seat = seated(view([body(0, 3), body(2, 9)]))
    expect(sit(seat, view([body(2, 9)]), FALLEN_FRIEND_S + 1, undefined, true)).toEqual([0, 2])
  })
})
