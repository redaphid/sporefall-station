// "Run it back" and "New Seed" end the run for everyone in it, and the phone that
// owns them belongs to whoever made the room. When that player falls first, the
// buttons come up under their thumb while the others are still fighting. So with a
// friend on their feet it is a question; alone, or with everybody down, it is not.
//
// The question is not twoPress.ts's "press again": a thumb that hammers would answer
// that. Here the safe answer comes up over the button that was tapped, all of it.

import type { RenderView } from '../app/session'
import { playerLabel } from '../render/playerIdentity'

type Crew = Pick<RenderView, 'entities' | 'self' | 'gameOver'>

/** Whose run it is besides your own: the friends on their feet, and how many
 * players are in it, yourself among them. */
const crewOf = ({ entities, self, gameOver }: Crew): { up: number[]; all: number } => {
  const friends = entities.filter((e) => e.playerCtl && e.id !== self?.id && !e.dead)
  const up = gameOver ? [] : friends.filter((e) => !e.playerCtl!.downed).map((e) => e.playerCtl!.playerId)
  return { up: up.sort((a, b) => a - b), all: friends.length + 1 }
}

const question = (up: readonly number[]): string => {
  const names = up.map(playerLabel)
  const last = names.pop()!
  return `${names.length ? `${names.join(', ')} and ${last} are` : `${last} is`} still up. Start over anyway?`
}

/** After a question nobody answered, how long the buttons it covered stay deaf: a
 * thumb already on its way to "Keep playing" would land on "Run it back". */
const DEAF_MS = 700

const STYLE = 'font:600 16px system-ui;padding:10px 26px;border-radius:8px;cursor:pointer;white-space:nowrap;'

/** From the left end of the first button to the right end of the last. By layout, not
 * by where it lands on the glass: a phone held upright shows the page on its side. */
const span = (els: readonly HTMLElement[]): number => {
  const on = els.filter((el) => el.offsetWidth > 0)
  if (on.length === 0) return 0
  return Math.max(...on.map((el) => el.offsetLeft + el.offsetWidth)) - Math.min(...on.map((el) => el.offsetLeft))
}

export interface StartOverAsk {
  /** Make `b` run `act`: at once, or after asking. */
  wire(b: HTMLButtonElement, act: () => void): void
  /** Every frame. `shown`: the screen these buttons are on is up. */
  update(view: Crew, shown: boolean): void
  /** What the question says while it is open. */
  readonly line: string | undefined
  /** Its answers, for a controller. The safe one is first. */
  readonly answers: readonly HTMLButtonElement[]
}

/** `row` holds the buttons, `line` the words above it. `asking` runs just before the
 * question takes the row over. */
export const createStartOverAsk = (row: HTMLElement, line: HTMLElement, asking: () => void): StartOverAsk => {
  const keep = document.createElement('button')
  keep.textContent = 'Keep playing'
  keep.style.cssText = `${STYLE}border:1px solid #7fd17f;background:#7fd17f;color:#0b0b12`
  const end = document.createElement('button')
  end.style.cssText = `${STYLE}border:1px solid #ffd76a;background:#5a1f22;color:#ffd76a`
  const answers = [keep, end]
  for (const b of answers) b.style.display = 'none'
  row.append(...answers)

  const wired: HTMLButtonElement[] = []
  let crew: ReturnType<typeof crewOf> = { up: [], all: 1 }
  /** The open question: what was tapped, what it would do, and the room it had. */
  let open: { from: HTMLButtonElement; act: () => void; hidden: [HTMLElement, string][]; wide: number; rest: number } | undefined
  let deafUntil = 0

  // One hold is one press, and one tap is one answer.
  const once = (b: HTMLButtonElement): void =>
    b.addEventListener('keydown', (e) => {
      if (e.repeat) e.preventDefault()
    })
  answers.forEach(once)

  /** The row is centred, so "Keep playing" has to outgrow what it covers by as much
   * as the other answer differs from what stood beside it. */
  const fit = (): void => {
    if (!open) return
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0
    keep.style.minWidth = `${Math.ceil(open.wide + Math.abs(end.offsetWidth + gap - open.rest))}px`
  }

  const paint = (): void => {
    const { all } = crew
    const label = all === 2 ? 'End it for both' : `End it for all ${all}`
    if (end.textContent === label) return
    end.textContent = label
    fit()
  }

  const close = (): void => {
    if (!open) return
    for (const b of answers) b.style.display = 'none'
    for (const [el, display] of open.hidden) el.style.display = display
    line.style.minHeight = ''
    open = undefined
  }

  const ask = (from: HTMLButtonElement, act: () => void): void => {
    asking()
    const others = ([...row.children] as HTMLElement[]).filter((el) => !answers.includes(el as HTMLButtonElement))
    const wide = span(wired)
    // The words keep their height, or the row would move from under the thumb.
    line.style.minHeight = `${line.offsetHeight}px`
    open = { from, act, hidden: others.map((el) => [el, el.style.display]), wide, rest: span(others) - wide }
    for (const el of others) el.style.display = 'none'
    for (const b of answers) b.style.display = ''
    end.textContent = ''
    paint()
    keep.focus({ preventScroll: true })
  }

  keep.addEventListener('click', () => {
    const from = open?.from
    close()
    from?.focus({ preventScroll: true })
  })
  end.addEventListener('click', () => {
    const act = open?.act
    close()
    act?.()
  })

  return {
    answers,
    get line() {
      return open && question(crew.up)
    },
    wire(b, act) {
      wired.push(b)
      once(b)
      b.addEventListener('click', () => {
        if (performance.now() < deafUntil) return
        if (crew.up.length > 0) ask(b, act)
        else act()
      })
    },
    update(view, shown) {
      crew = crewOf(view)
      if (!open) return
      if (!shown) return close()
      if (crew.up.length > 0) return paint()
      deafUntil = performance.now() + DEAF_MS
      close()
    },
  }
}
