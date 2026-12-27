// Who has gone quiet, who is back, who left. The host works it out and the whole
// crew reads the same line, so nobody stands over a dazed friend wondering.
//
// It is news, not a meter. A gap of a few seconds is a lift or a doorway and says
// nothing. A line that comes and goes all evening is told of once a minute at the
// most, and caught up with then: the last thing said is the way things are.

import type { CrewNews } from '../net/protocol/messages'
import { playerLabel } from '../render/playerIdentity'

type CrewWord = CrewNews['word']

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
}

export const createCrewWatch = () => {
  const crew = new Map<number, Friend>()
  let news: (CrewNews & { at: number }) | undefined
  let told = 0

  const dueWord = (tick: number, f: Friend, line: CrewLine | undefined): CrewWord | undefined => {
    if (!line) return 'left'
    if (line.quiet >= BACK_TICKS / 2) f.talkingSince = tick
    if (line.quiet >= QUIET_TICKS) {
      if (line.left) return 'left'
      return f.told === 'back' && tick - f.quietAt >= AGAIN_TICKS ? 'quiet' : undefined
    }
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
      f.told = word
      if (word === 'quiet') f.quietAt = tick
    }
  }

  return {
    look(tick: number, lines: readonly CrewLine[]): void {
      if (news && tick - news.at >= NEWS_TICKS) news = undefined
      for (const { slot, waiting } of lines) {
        if (!waiting && !crew.has(slot)) crew.set(slot, { told: 'back', quietAt: -Infinity, talkingSince: tick })
      }
      for (const [slot, f] of crew) {
        const line = lines.find((l) => l.slot === slot)
        const word = dueWord(tick, f, line)
        f.due = word === f.told ? undefined : word
        if (!line && !f.due) crew.delete(slot)
      }
      for (const word of ['left', 'quiet', 'back'] as const) tell(tick, word)
    },
    /** The line to read now, for everybody. */
    get news(): CrewNews | undefined {
      return news && { n: news.n, word: news.word, who: news.who }
    },
    /** A new run: whoever is here is here. */
    reset(): void {
      crew.clear()
      news = undefined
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
const crewNewsText = ({ word, who }: CrewNews, reader: number): string | undefined => {
  const others = who.filter((slot) => slot !== reader).map(playerLabel)
  const last = others.pop()
  if (last === undefined) return undefined
  const one = others.length === 0
  const names = one ? last : others.length > 2 ? `${others.length + 1} friends` : `${others.join(', ')} and ${last}`
  if (word === 'quiet') return one ? `${names}'s phone went quiet` : `${names} went quiet`
  if (word === 'back') return `${names} ${one ? 'is' : 'are'} back`
  return `${names} left the run`
}

export const crewNewsLine = (news: CrewNews | undefined, reader: number): CrewLineNews | undefined => {
  const text = news && crewNewsText(news, reader)
  return text === undefined ? undefined : { n: news!.n, text }
}
