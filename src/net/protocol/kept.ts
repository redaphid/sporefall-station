// The book of what stands still.
//
// A picture for a friend had room for ninety-six things, and a floor of the station has
// three hundred that never move. So the host drew the nearest shelves ten times a second and
// the far door never. But a shelf need not be told twice to somebody who writes it down.
//
// Every picture is still whole in itself. The friend says which one they have hung up, and
// from then on the host leaves out what stood in it and stands there yet. A thing that has
// changed since, or gone, is told in every picture until one that says so is hung up as well.
// So after any picture at all, however many were lost before it, nothing in the friend's book
// is out of date. What they lack is at worst what they would have lacked without a book.
//
// Nobody trusts a book that is never counted. With every word back goes a sum of it, and a
// host that comes to another one begins a new book.

import { wireLine, type WireEntity, type WireSnapshot } from './messages'

/** What a picture says to a friend who keeps a book. */
export interface KeptWord {
  /** Which book (u8). Another number than last time: throw the old one away. */
  book: number
  /** The bodies from this one on are to be written down. */
  from: number
  /** And these struck out. */
  gone: number[]
}

/** What the friend says back: the newest picture they have hung up, and their sum. */
export interface KeptHeard {
  book: number
  tick: number
  sum: number
}

/** Struck out, or never in it. */
export const GONE = ''

/** Pictures waited for at the most. Whoever takes longer to answer is shown what they
 * would have been without a book. */
const LETTERS_KEPT = 64

/** Sums that may differ before we stop: that is not a slip, but a friend who counts
 * another way. */
const QUARRELS_MOST = 3

const mark = (id: number, line: string): number => {
  let h = 0x811c9dc5 ^ id
  for (let i = 0; i < line.length; i++) h = Math.imul(h ^ line.charCodeAt(i), 0x01000193)
  return h >>> 0
}

interface Entry {
  /** The last that was said of it, */
  last: string
  /** in this picture first, */
  since: number
  /** and that it is there at all, in this one. */
  first: number
  /** They have it so, and nothing else. */
  sure: boolean
  /** They may have it otherwise. */
  mixed: boolean
}

/** The host's end, one for each friend who keeps a book. */
export const createKeptDesk = (start: number) => {
  const entries = new Map<number, Entry>()
  let letters: { tick: number; lines: ReadonlyMap<number, string> }[] = []
  let book = start & 0xff
  let page = ''
  let sum = 0
  let quarrels = 0
  const anew = (): void => {
    book = (book + 1) & 0xff
    entries.clear()
    letters = []
    sum = 0
  }
  return {
    get book(): number {
      return book
    },
    /** Their sum has been another one too often. */
    get closed(): boolean {
      return quarrels >= QUARRELS_MOST
    },
    /** They may have lost anything: begin again. */
    anew,
    /** Entity ids are handed out again on the next floor. */
    open: (epoch: number, floor: number): void => {
      const here = `${epoch & 0xff}:${floor}`
      if (page !== here && page !== '') anew()
      page = here
    },
    /** `known`: leave it out. `may`: they may lack it. `must`: they may have it wrong. */
    asks: (id: number, line: string): 'known' | 'may' | 'must' => {
      const entry = entries.get(id)
      if (!entry) return line === GONE ? 'known' : 'may'
      if (entry.last !== line || entry.mixed) return 'must'
      return entry.sure ? 'known' : 'may'
    },
    /** Everything they may have. */
    ids: (): Iterable<number> => entries.keys(),
    /** This is what the picture of `tick` says. It may never arrive. */
    wrote: (tick: number, lines: ReadonlyMap<number, string>): void => {
      for (const [id, line] of lines) {
        const entry = entries.get(id)
        if (!entry) entries.set(id, { last: line, since: tick, first: tick, sure: false, mixed: false })
        else if (entry.last !== line) {
          if (entry.sure) sum = (sum - mark(id, entry.last)) >>> 0
          Object.assign(entry, { last: line, since: tick, sure: false, mixed: true })
        }
      }
      letters.push({ tick, lines })
      if (letters.length > LETTERS_KEPT) letters.shift()
    },
    /** They have hung one up. False: and their sum is not ours, so there is a new book. */
    heard: (word: KeptHeard): boolean => {
      if (word.book !== book) return true
      const at = letters.findIndex((l) => l.tick === word.tick)
      if (at < 0) return true
      const { lines } = letters[at]
      letters = letters.slice(at + 1)
      for (const [id, line] of lines) {
        const entry = entries.get(id)
        if (!entry || entry.sure || entry.since > word.tick) continue
        if (line === GONE) {
          entries.delete(id)
          continue
        }
        entry.sure = true
        entry.mixed = false
        sum = (sum + mark(id, line)) >>> 0
      }
      // Theirs is the sum as of that picture. While anything in it is in doubt, so is ours.
      for (const entry of entries.values()) if (!entry.sure && entry.first <= word.tick) return true
      if (word.sum === sum) return true
      quarrels++
      anew()
      return false
    },
  }
}

/** The friend's end. */
export const createKeeper = () => {
  const lines = new Map<number, WireEntity>()
  let page = ''
  let sum = 0
  let heard: KeptHeard | undefined
  const strike = (id: number): void => {
    const line = lines.get(id)
    if (!line) return
    sum = (sum - mark(id, wireLine(line))) >>> 0
    lines.delete(id)
  }
  const clear = (): void => {
    lines.clear()
    page = ''
    sum = 0
    heard = undefined
  }
  return {
    clear,
    /** To be said with the next word to the host, and again until there is a newer one. */
    get heard(): KeptHeard | undefined {
      return heard
    },
    /** Hang up this picture: everybody in it, and whatever is in the book and `near`. The
     * caller sees to it that none is older than the last. */
    hang: (snap: WireSnapshot, near: (line: WireEntity) => boolean = () => true): readonly Readonly<WireEntity>[] => {
      const { kept, entities } = snap
      if (!kept) {
        clear()
        return entities
      }
      const here = `${kept.book}:${snap.epoch}:${snap.floor}`
      if (page !== here) clear()
      page = here
      for (const id of kept.gone) strike(id)
      for (const e of entities.slice(kept.from)) {
        strike(e.id)
        lines.set(e.id, { ...e })
        sum = (sum + mark(e.id, wireLine(e))) >>> 0
      }
      heard = { book: kept.book, tick: snap.tick, sum }
      const shown = new Set(entities.map((e) => e.id))
      return [...entities, ...[...lines.values()].filter((l) => !shown.has(l.id) && near(l))]
    },
  }
}
