// Who has gone quiet, who is back, who left, who has just come. The host works it out and the whole
// crew reads the same line, so nobody stands over a dazed friend wondering.
//
// It is news, not a meter. A gap of a few seconds is a lift or a doorway and says
// nothing. A line that comes and goes all evening is told of once a minute at the
// most, and caught up with then: the last thing said is the way things are.

import type { CrewNews } from '../net/protocol/messages'
import { playerLabel } from '../render/playerIdentity'

type CrewWord = CrewNews['word'] | 'came'

/** One friend, as the host has them. */
export interface CrewLine {
  slot: number
  /** Ticks since their phone last said what the thumbs are doing. */
  quiet: number
  /** They said goodbye. Their place is still held for a while. */
  left?: boolean
  /** They have a place but no body: they wait in the lobby for the next run. */
  waiting?: boolean
}

const SECOND = 30
/** Shorter than this and nobody hears of it. */
export const QUIET_TICKS = 4 * SECOND
/** A phone counts as back once it has kept talking for this long. */
export const BACK_TICKS = 2 * SECOND
/** From one "went quiet" to the next about the same friend, at the least. */
export const AGAIN_TICKS = 60 * SECOND
/** How long news is news. */
export const NEWS_TICKS = 5 * SECOND
/** How long one line stands before another may take its place. */
export const READ_TICKS = 2 * SECOND

interface Friend {
  /** What the crew was last told. */
  told: CrewWord
  /** When it was told of a silence. */
  quietAt: number
  /** When this phone last came out of a silence. */
  talkingSince: number
  /** What there is to say now. */
  due?: CrewWord
  /** They came in on a run that was under way, and nobody has been told. */
  isNew?: boolean
}

export const createCrewWatch = () => {
  const crew = new Map<number, Friend>()
  let news: { n: number; word: CrewWord; who: number[]; at: number } | undefined
  let told = 0
  /** Whoever is here at the first look was here before it. */
  let looked = false

  const dueWord = (tick: number, f: Friend, line: CrewLine | undefined): CrewWord | undefined => {
    if (!line) return f.isNew ? undefined : 'left' // gone before anybody heard they were here
    if (line.quiet >= BACK_TICKS / 2) f.talkingSince = tick
    if (line.quiet >= QUIET_TICKS) {
      if (line.left) return 'left'
      if (f.isNew) return 'came'
      return f.told === 'back' && tick - f.quietAt >= AGAIN_TICKS ? 'quiet' : undefined
    }
    if (f.isNew) return 'came'
    return tick - f.talkingSince >= BACK_TICKS ? 'back' : undefined
  }

  /** Friends in the same tunnel share a line. Other news waits its turn, and is
   * looked at afresh when that comes. */
  const tell = (tick: number, word: CrewWord): void => {
    const who = [...crew.keys()].filter((slot) => crew.get(slot)!.due === word)
    if (who.length === 0) return
    if (news && news.word !== word && tick - news.at < READ_TICKS) return
    const beside = news?.word === word ? news.who : []
    news = { n: ++told, word, who: [...new Set([...beside, ...who])].sort((a, b) => a - b), at: tick }
    for (const slot of who) {
      const f = crew.get(slot)!
      f.told = word === 'came' ? 'back' : word
      f.isNew = false
      if (word === 'quiet') f.quietAt = tick
    }
  }

  return {
    /** `underWay`: the crew has a floor behind it. On the first they all arrive
     * together, and nobody needs telling. */
    look(tick: number, lines: readonly CrewLine[], underWay = false): void {
      if (news && tick - news.at >= NEWS_TICKS) news = undefined
      for (const { slot, waiting } of lines) {
        if (!waiting && !crew.has(slot)) crew.set(slot, { told: 'back', quietAt: -Infinity, talkingSince: tick, isNew: looked && underWay })
      }
      looked = true
      for (const [slot, f] of crew) {
        const line = lines.find((l) => l.slot === slot)
        const word = dueWord(tick, f, line)
        f.due = word === f.told ? undefined : word
        if (!line && !f.due) crew.delete(slot)
      }
      for (const word of ['left', 'quiet', 'came', 'back'] as const) tell(tick, word)
    },
    /** The line to read now, for everybody. */
    get news(): CrewNews | undefined {
      if (!news) return undefined
      const { n, word, who } = news
      return word === 'came' ? { n, word: 'back', came: true, who } : { n, word, who }
    },
    /** A new run: whoever is here is here. */
    reset(): void {
      crew.clear()
      news = undefined
      looked = false
    },
  }
}

/** One line for one player's screen. A new `n` is a new line. */
export interface CrewLineNews {
  n: number
  text: string
}

/** The news as one player reads it, by the labels their arrows wear. Nobody is
 * told about their own phone. */
const crewNewsText = ({ word, came, who }: CrewNews, reader: number): string | undefined => {
  const others = who.filter((slot) => slot !== reader).map(playerLabel)
  const last = others.pop()
  if (last === undefined) return undefined
  const one = others.length === 0
  const names = one ? last : others.length > 2 ? `${others.length + 1} friends` : `${others.join(', ')} and ${last}`
  if (word === 'quiet') return one ? `${names}'s phone went quiet` : `${names} went quiet`
  if (came) return `${names} joined the run`
  if (word === 'back') return `${names} ${one ? 'is' : 'are'} back`
  return `${names} left the run`
}

export const crewNewsLine = (news: CrewNews | undefined, reader: number): CrewLineNews | undefined => {
  const text = news && crewNewsText(news, reader)
  return text === undefined ? undefined : { n: news!.n, text }
}
