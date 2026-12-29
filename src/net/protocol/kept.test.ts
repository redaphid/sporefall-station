// The quartermaster of deck nine kept two books, one here and one with whoever was away.
// Nobody could say which was the true one, until it was agreed that the hall was.
//
// Odile stands in the hall. Bram has the book, and a line that loses every third letter.

import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../../game/rng'
import { createKeeper, createKeptDesk, GONE, type KeptHeard } from './kept'
import { decodeSnapshot, encodeInputBundle, encodeSnapshot, decodeInputBundle, readInput, wireLine, type WireEntity } from './messages'
import { emptyInput } from '../../game/types'

const shelf = (id: number, x = 3, y = 4): WireEntity => ({ id, archetype: 'shelf', x, y, facing: 0, hpPct: 1, flags: 0 })

/** The hall, the desk in it, and Bram. `room`: how many things a letter holds. */
const hall = (room = 96) => {
  const things = new Map<number, WireEntity>()
  const desk = createKeptDesk(250)
  const bram = createKeeper()
  let tick = 0
  const at = { epoch: 1, floor: 6 }
  return {
    things,
    desk,
    bram,
    at,
    /** What the host writes now, as it goes over the wire. */
    write: (): Uint8Array => {
      tick += 3
      desk.open(at.epoch, at.floor)
      const word = (id: number) => desk.asks(id, things.has(id) ? wireLine(things.get(id)!) : GONE)
      const amiss = [...desk.ids()].filter((id) => word(id) === 'must')
      const told = [...things.values()].filter((e) => word(e.id) !== 'known').slice(0, room)
      const gone = amiss.filter((id) => !told.some((e) => e.id === id))
      desk.wrote(tick, new Map([...gone.map((id) => [id, GONE] as const), ...told.map((e) => [e.id, wireLine(e)] as const)]))
      return encodeSnapshot({ tick, epoch: at.epoch, floor: at.floor, alarm: 0, lastInputSeq: 0, entities: told, kept: { book: desk.book, from: 0, gone } })
    },
    /** What is wrong on Bram's wall, by the hall as it stood when the letter was written. */
    wrong: (wall: readonly WireEntity[], then: ReadonlyMap<number, string>): string[] => wall.filter((e) => then.get(e.id) !== wireLine(e)).map((e) => `${e.id}: ${e.archetype} at ${e.x},${e.y}, flags ${e.flags}`),
    now: (): Map<number, string> => new Map([...things].map(([id, e]) => [id, wireLine(e)])),
  }
}
const there = (h: ReturnType<typeof hall>, letter = h.write()): readonly WireEntity[] => h.bram.hang(decodeSnapshot(letter))
const back = (h: ReturnType<typeof hall>): boolean => h.desk.heard(h.bram.heard!)

describe('a book of what stands still', () => {
  it('has the whole hall in it, however few go into one letter', () => {
    const h = hall(10)
    for (let id = 1; id <= 35; id++) h.things.set(id, shelf(id, id))
    const seen = [1, 2, 3, 4].map(() => [there(h).length, back(h)][0])
    expect(seen).toEqual([10, 20, 30, 35])
    // And then there is nothing more to say about it.
    expect(decodeSnapshot(h.write()).entities).toEqual([])
    expect(there(h)).toHaveLength(35)
  })

  it('a letter nobody hung up is written again', () => {
    const h = hall(10)
    h.things.set(1, shelf(1))
    h.write()
    h.write()
    expect(there(h).map((e) => e.id)).toEqual([1])
    expect(decodeSnapshot(h.write()).entities).toHaveLength(1) // he has not answered yet
    back(h)
    expect(decodeSnapshot(h.write()).entities).toHaveLength(0)
  })

  it('a door that opens is told until he has it, and what is smashed is struck out', () => {
    const h = hall()
    h.things.set(1, { ...shelf(1), archetype: 'door' })
    h.things.set(2, shelf(2))
    there(h)
    back(h)
    h.things.set(1, { ...h.things.get(1)!, flags: 8 })
    h.things.delete(2)
    h.write() // lost
    const wall = there(h)
    expect(wall.map((e) => [e.id, e.flags])).toEqual([[1, 8]])
    back(h)
    const quiet = decodeSnapshot(h.write())
    expect([quiet.entities, quiet.kept!.gone]).toEqual([[], []])
  })

  it('open and shut again before he has answered: he is told, for he may have it open', () => {
    const h = hall()
    const door = { ...shelf(1), archetype: 'door' }
    h.things.set(1, door)
    there(h)
    back(h)
    h.things.set(1, { ...door, flags: 8 })
    there(h) // he saw it open, and his answer is still on its way
    const late = h.bram.heard!
    h.things.set(1, door)
    h.desk.heard(late)
    expect(there(h)[0].flags).toBe(0)
    expect(back(h)).toBe(true)
    expect(decodeSnapshot(h.write()).entities).toEqual([])
  })

  it('an answer to an old letter does not stand for a newer one', () => {
    const h = hall()
    h.things.set(1, shelf(1, 3))
    there(h)
    const first = h.bram.heard!
    h.things.set(1, shelf(1, 9))
    h.write() // lost
    h.desk.heard(first)
    expect(decodeSnapshot(h.write()).entities.map((e) => e.x)).toEqual([9])
  })

  it('new stairs, a new run: a new book on both sides', () => {
    for (const turn of [{ floor: 7 }, { epoch: 2 }]) {
      const h = hall()
      h.things.set(1, shelf(1))
      h.things.set(2, shelf(2))
      there(h)
      back(h)
      Object.assign(h.at, turn)
      h.things.clear()
      // The numbers are given out again, and one shelf is very like another.
      h.things.set(1, shelf(1))
      h.things.set(2, { ...shelf(2, 20), archetype: 'crate' })
      expect(there(h).map((e) => [e.id, e.archetype])).toEqual([[1, 'shelf'], [2, 'crate']])
      expect(back(h)).toBe(true)
    }
  })

  it('a book that has lost a page is found out, and begun again', () => {
    const h = hall()
    for (let id = 1; id <= 5; id++) h.things.set(id, shelf(id, id))
    there(h)
    back(h)
    // Something nobody thought of has been at his book.
    const { book } = h.desk
    h.bram.hang({ tick: 4, epoch: 1, floor: 6, alarm: 0, lastInputSeq: 0, entities: [], kept: { book, from: 0, gone: [3] } })
    expect(there(h)).toHaveLength(4)
    expect(back(h)).toBe(false)
    expect(h.desk.book).not.toBe(book)
    expect(there(h)).toHaveLength(5)
    expect(back(h)).toBe(true)
  })

  it('with a friend who counts another way there is a third time, and no fourth', () => {
    const h = hall()
    h.things.set(1, shelf(1))
    for (let i = 0; i < 3; i++) {
      expect(h.desk.closed).toBe(false)
      there(h)
      h.desk.heard({ ...h.bram.heard!, sum: 7 })
    }
    expect(h.desk.closed).toBe(true)
  })

  it('a host with no word of a book gets no answer, and what it leaves out is gone', () => {
    const h = hall()
    h.things.set(1, shelf(1))
    there(h)
    const plain = decodeSnapshot(encodeSnapshot({ tick: 99, epoch: 1, floor: 6, alarm: 0, lastInputSeq: 0, entities: [shelf(2)] }))
    expect(plain).not.toHaveProperty('kept')
    expect(h.bram.hang(plain).map((e) => e.id)).toEqual([2])
    expect(h.bram.heard).toBeUndefined()
  })

  it('he can paint his wall over, and the book is as it was', () => {
    const h = hall()
    h.things.set(1, shelf(1))
    there(h)[0].flags = 255
    expect(there(h)[0].flags).toBe(0)
  })

  // Four hundred evenings. Shelves are pushed, doors slam, chairs burn, whole halls come
  // down. Letters are lost, late, doubled and out of order, both ways.
  it.each([
    ['a good line', 0, 0],
    ['a bad one', 0.3, 6],
    ['a terrible one', 0.7, 25],
  ])('on %s nothing on his wall is ever out of date, and in the end it is all there', (_, loss, late) => {
    const rng = mulberry32(94)
    const some = (n: number) => Math.floor(rng.next() * n)
    for (let evening = 0; evening < 130; evening++) {
      const h = hall(1 + some(20))
      let next = 0
      const put = () => h.things.set(++next, { ...shelf(next, some(60), some(40)), archetype: ['shelf', 'door', 'crate', 'mod.rapid'][some(4)] })
      const down: { at: number; letter: Uint8Array; then: Map<number, string>; where: string }[] = []
      const up: { at: number; heard: KeptHeard }[] = []
      let last = -1
      const step = (t: number, quiet: boolean) => {
        const lost = () => !quiet && rng.next() < loss
        const when = () => t + (quiet ? 0 : some(late + 1))
        if (!quiet) {
          if (rng.next() < 0.4) put()
          for (const [id, e] of h.things) {
            const r = rng.next()
            if (r < 0.03) h.things.set(id, { ...e, x: e.x + rng.next() })
            else if (r < 0.05) h.things.set(id, { ...e, flags: e.flags ^ 8 })
            else if (r < 0.06) h.things.set(id, { ...e, statuses: e.statuses ? undefined : ['burning'] })
            else if (r < 0.07) h.things.delete(id)
          }
          if (rng.next() < 0.005) h.things.clear()
          if (rng.next() < 0.004) {
            h.at.floor++
            h.things.clear()
            next = 0
          }
          if (rng.next() < 0.004) h.desk.anew()
        }
        const [letter, then, where] = [h.write(), h.now(), `${h.at.floor}`]
        if (!lost()) down.push({ at: when(), letter, then, where })
        if (rng.next() < loss / 4) down.push({ at: when() + 3, letter, then, where })
        for (const d of down.filter((d) => d.at <= t)) {
          down.splice(down.indexOf(d), 1)
          const snap = decodeSnapshot(d.letter)
          if (snap.tick <= last) continue // as the friend's own guard has it
          last = snap.tick
          expect(h.wrong(h.bram.hang(snap), d.then), `evening ${evening}, tick ${snap.tick}`).toEqual([])
          if (!lost()) up.push({ at: when(), heard: h.bram.heard! })
        }
        for (const u of up.filter((u) => u.at <= t)) {
          up.splice(up.indexOf(u), 1)
          expect(h.desk.heard(u.heard), `evening ${evening}, tick ${u.heard.tick}: their sums agree`).toBe(true)
        }
      }
      for (let t = 0; t < 150; t++) step(t, false)
      for (let t = 150; t < 260; t++) step(t, true)
      const [wall, now] = [there(h), h.now()]
      expect(h.wrong(wall, now)).toEqual([])
      expect(wall.length, `evening ${evening}`).toBe(now.size)
      back(h)
      expect(decodeSnapshot(h.write()).entities).toEqual([])
    }
  })
})

describe('on the wire', () => {
  const bundle = [{ cmd: { ...emptyInput(), seq: 9 }, edges: 1 }]
  it('the answer rides behind the last record, and an older host does not see it', () => {
    const heard: KeptHeard = { book: 255, tick: 4_000_000_000, sum: 0xffffffff }
    const bytes = encodeInputBundle(bundle, heard)
    expect(readInput(bytes).heard).toEqual(heard)
    expect(decodeInputBundle(bytes)).toEqual(decodeInputBundle(encodeInputBundle(bundle)))
    expect(readInput(encodeInputBundle(bundle))).not.toHaveProperty('heard')
    expect(readInput(bytes.slice(0, -1))).not.toHaveProperty('heard')
  })

  it('a word about the book costs four bytes and three, and nothing to who has none', () => {
    const plain = { tick: 1, epoch: 1, floor: 1, alarm: 0, lastInputSeq: 0, entities: [shelf(1)] }
    const size = encodeSnapshot(plain).length
    expect(encodeSnapshot({ ...plain, kept: { book: 0, from: 0, gone: [] } }).length).toBe(size + 7)
    expect(encodeSnapshot({ ...plain, kept: { book: 0, from: 0, gone: [7, 8] } }).length).toBe(size + 11)
  })

  it('and all the rest of a picture is where it was', () => {
    const entities: WireEntity[] = [
      { ...shelf(1), archetype: 'brute', aiming: true, struck: true },
      { ...shelf(2), archetype: 'brute', activity: { kind: 'cards', playing: true } } as WireEntity,
      { ...shelf(3), statuses: ['burning'] },
    ]
    const plain = { tick: 1, epoch: 1, floor: 1, alarm: 0, lastInputSeq: 0, entities }
    const kept = { book: 9, from: 2, gone: [500, 65_535] }
    expect(decodeSnapshot(encodeSnapshot({ ...plain, kept }))).toEqual({ ...decodeSnapshot(encodeSnapshot(plain)), kept })
  })

  it('the same on both sides of the wire, to the last digit', () => {
    const rng = mulberry32(5)
    for (let i = 0; i < 500; i++) {
      const e: WireEntity = { id: i, archetype: 'crate', x: rng.next() * 100, y: rng.next() * 100, facing: rng.next() * 20 - 10, hpPct: rng.next() * 1.2, flags: Math.floor(rng.next() * 256), ...(i % 3 ? {} : { statuses: ['burning'] }) }
      const [there] = decodeSnapshot(encodeSnapshot({ tick: 1, epoch: 0, floor: 1, alarm: 0, lastInputSeq: 0, entities: [e] })).entities
      expect(wireLine(there)).toBe(wireLine(e))
    }
  })
})
