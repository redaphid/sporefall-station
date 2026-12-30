// @vitest-environment happy-dom
//
// Bram's phone is the oldest of the four. He taps "Solo run", nothing happens, he taps
// it again. e2e/it-heard-you.mjs does it on a real page, and looks at the glass.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDraftScreen, type DraftScreen } from './draftScreen'
import { answerPress, listenForPresses } from './heard'
import { createLobbyUi, pickMode } from './menu'

/** A page is painted when we say so: its callbacks first, and then what waited for it. */
const frames: (() => void)[] = []
const picture = async (): Promise<void> => {
  for (const f of frames.splice(0)) f()
  await new Promise((r) => setTimeout(r))
}
/** Two for a press and its answer. A menu looks at the controllers in every one there is. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await picture()
}

let row: HTMLElement
let did: string[]
const button = (name: string, act: () => void): HTMLButtonElement => {
  const b = document.createElement('button')
  b.textContent = name
  b.addEventListener('click', act)
  row.append(b)
  return b
}
const lit = (): string[] => [...document.querySelectorAll('[data-heard]')].map((b) => b.textContent!)
const dim = (): string[] => [...document.querySelectorAll('[data-answers] > :not([data-heard])')].map((b) => b.textContent!)

/** Time goes by, and nobody touches the glass. */
const pass = (ms: number): void => void (gone += ms)
let gone = 0
const clock = performance.now.bind(performance)

/** A finger comes down at `at` and is told of now, as from behind a slow frame. */
const down = (el: Element, at = performance.now()): void => {
  const e = new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'timeStamp', { value: at })
  el.dispatchEvent(e)
}
const click = (el: Element, at = performance.now(), detail = 1): void => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, detail })
  Object.defineProperty(e, 'timeStamp', { value: at })
  el.dispatchEvent(e)
}
const tap = (el: Element, at?: number): void => {
  down(el, at)
  click(el, at)
}

beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f))
  vi.stubGlobal('cancelAnimationFrame', () => {})
  Object.defineProperty(performance, 'now', { configurable: true, value: () => clock() + gone })
  listenForPresses()
})
afterAll(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(performance, 'now')
})
beforeEach(async () => {
  pass(1000)
  await settle()
  document.body.innerHTML = ''
  row = document.body.appendChild(document.createElement('div'))
  did = []
})

describe('a press that takes a while', () => {
  it('lights up, dims the others, and begins only when that has been painted', async () => {
    const go = button('Solo run', () => answerPress(() => did.push('built')))
    button('Host co-op', () => {})
    tap(go)
    expect([lit(), dim(), did]).toEqual([['Solo run'], ['Host co-op'], []])
    for (const f of frames.splice(0)) f()
    expect(did).toEqual([]) // its callbacks have run, and it is not on the glass yet
    await picture()
    expect([lit(), did]).toEqual([['Solo run'], ['built']]) // and it stays lit until there is something else to see
    await picture()
    expect([lit(), dim(), document.querySelectorAll('[data-answers]').length]).toEqual([[], [], 0])
  })

  it('a second tap in the meantime starts nothing twice, and nothing else either', async () => {
    const go = button('Solo run', () => answerPress(() => did.push('built')))
    const other = button('Host co-op', () => did.push('hosting'))
    tap(go)
    tap(go)
    tap(other)
    await picture()
    tap(go)
    tap(other)
    await settle()
    expect(did).toEqual(['built'])
  })

  it('nor does a key held down, or a controller: their clicks have no finger behind them', async () => {
    const go = button('Solo run', () => answerPress(() => did.push('built')))
    const other = button('Host co-op', () => did.push('hosting'))
    go.click()
    expect(lit()).toEqual(['Solo run'])
    go.click()
    other.click()
    await settle()
    expect(did).toEqual(['built'])
    other.click()
    expect(did).toEqual(['built', 'hosting'])
  })

  it('where nobody can see it, it begins without a picture', async () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    tap(button('Solo run', () => answerPress(() => did.push('built'))))
    await new Promise((r) => setTimeout(r, 5))
    vi.restoreAllMocks()
    expect([did, frames.length, lit()]).toEqual([['built'], 0, []])
  })

  it('without a button behind it, it lights none: not that of the click before', async () => {
    tap(button('Resume', () => {}))
    await new Promise((r) => setTimeout(r, 5))
    answerPress(() => did.push('built'))
    expect(lit()).toEqual([])
    await settle()
    expect(did).toEqual(['built'])
  })

  it('on a page that goes with it is lit to the last, however long that takes, and nothing there is pressed any more', async () => {
    const start = button('Start game', () => answerPress(() => did.push('asked for the log'), true))
    const leave = button('Back to menu', () => did.push('left'))
    tap(start)
    await settle()
    await settle()
    expect(lit()).toEqual(['Start game'])
    tap(leave)
    leave.click()
    tap(start)
    expect(did).toEqual(['asked for the log'])
  })

  it('that goes wrong leaves no menu in the dark, and can be pressed again', async () => {
    let broken = true
    const wrong: string[] = []
    const real = setTimeout
    // What the page would print. The error is still an error.
    vi.stubGlobal('setTimeout', (f: () => void, ms?: number) => real(() => {
      try { f() } catch (e) { wrong.push((e as Error).message) }
    }, ms))
    const go = button('Solo run', () => answerPress(() => {
      if (broken) throw new Error('no station today')
      did.push('built')
    }))
    tap(go)
    await settle()
    vi.stubGlobal('setTimeout', real)
    expect([wrong, lit(), dim()]).toEqual([['no station today'], [], []])
    broken = false
    tap(go)
    await settle()
    expect(did).toEqual(['built'])
  })
})

describe('the tap that waited behind the work', () => {
  /** The station is built, the cards are up. Returns when they were first to be seen. */
  const dealt = async (): Promise<{ card: HTMLButtonElement; seen: number }> => {
    let card!: HTMLButtonElement
    tap(button('Solo run', () => answerPress(() => {
      row.replaceChildren()
      card = button('Splinter Shot', () => did.push('Splinter Shot'))
    })))
    await settle()
    return { card, seen: performance.now() }
  }

  it('takes no card nobody has seen, however late it is told of', async () => {
    const { card, seen } = await dealt()
    tap(card, seen - 900)
    expect(did).toEqual([])
  })

  it('nor when only the finger was early, and lifts long after', async () => {
    const { card, seen } = await dealt()
    down(card, seen - 900)
    click(card, seen + 400)
    expect(did).toEqual([])
  })

  it('but one that begins when the cards are there counts at once', async () => {
    const { card } = await dealt()
    tap(card)
    expect(did).toEqual(['Splinter Shot'])
  })

  it('also behind an early one, a while ago', async () => {
    const { card, seen } = await dealt()
    tap(card, seen - 900)
    tap(card)
    expect(did).toEqual(['Splinter Shot'])
  })
})

describe('the cards', () => {
  const OFFER = ['splinterShot', 'homing', 'choke']
  const deal = (offer = OFFER): { screen: DraftScreen; card: () => Element; took: number[]; again: () => void } => {
    const took: number[] = []
    const screen = createDraftScreen(row, (i) => took.push(i))
    const seat = { playerId: 0, cursor: 0, mine: true, alone: true } as unknown as Parameters<DraftScreen['update']>[1][number]
    const again = (): void => screen.update(offer, [seat], 20)
    again()
    return { screen, card: () => row.querySelector('.draft-card')!, took, again }
  }

  it('come up on a phone where nobody pressed anything, under a thumb that was only bored', async () => {
    down(document.body)
    const { card, took } = deal()
    await picture()
    click(card())
    expect(took).toEqual([])
    pass(500)
    tap(card())
    expect(took).toEqual([0])
  })

  it('are not for a hand that is hammering, which stops when it has seen them and not before', async () => {
    const { card, took } = deal()
    await picture()
    const seen = performance.now()
    for (const ms of [-600, -400, -200, -10, 190, 390]) tap(ms < 0 ? document.body : card(), seen + ms)
    expect(took).toEqual([])
    tap(card(), seen + 495) // and not for good: whoever goes on is not left before a dead card
    expect(took).toEqual([0])
  })

  it('and whoever was not hammering loses no time at all', async () => {
    down(document.body, performance.now() - 501)
    const { card, took } = deal()
    await picture()
    tap(card())
    tap(card()) // nor does a second tap, for the hand is only shut with the next picture
    expect(took).toEqual([0, 0])
  })

  it('nor whoever has just pressed what brought them, on a phone that is quick', async () => {
    let hand!: ReturnType<typeof deal>
    tap(button('Solo run', () => answerPress(() => (hand = deal()))))
    await settle()
    tap(hand.card())
    expect(hand.took).toEqual([0])
  })

  it('told of in the very frame they are made in, a tap is too early; after its picture it is not', async () => {
    const { card, took } = deal()
    tap(card())
    expect(took).toEqual([])
    await picture()
    pass(500)
    tap(card())
    expect(took).toEqual([0])
  })

  it('a thumb on its way is no less meant because a number on them has changed', async () => {
    const { card, took, screen } = deal()
    await picture()
    down(card())
    const seat = { playerId: 0, cursor: 1, mine: true, alone: true, gun: undefined } as unknown as Parameters<DraftScreen['update']>[1][number]
    screen.update(OFFER, [seat], 19)
    click(card())
    expect(took).toEqual([0])
  })

  it('dealt again, they are new ones', async () => {
    const { card, took, screen } = deal()
    await picture()
    down(card())
    screen.update(null, [], 0)
    screen.update(OFFER, [{ playerId: 0, cursor: 0, mine: true, alone: true } as never], 20)
    await picture()
    click(card())
    expect(took).toEqual([])
  })

  it('at one screen with several hands every hand looks for itself, and a hand somebody has just paid for looks anew', async () => {
    const took: number[] = []
    const screen = createDraftScreen(row, (i) => took.push(i))
    const seat = (playerId: number, offer: string[]) => ({ playerId, cursor: 0, mine: playerId === 0, alone: true, offer }) as never
    const cards = (k: number): Element => row.querySelectorAll('.draft-table .draft-row')[k].querySelector('.draft-card')!
    const [mine, theirs] = [OFFER, ['frost', 'shock', 'bulk']]
    down(document.body)
    screen.update(mine, [seat(0, mine), seat(1, theirs)], 20)
    await picture()
    click(cards(0))
    expect(took).toEqual([])
    const bought = ['pierce', 'bounce', 'rapid']
    down(cards(0))
    screen.update(bought, [seat(0, bought), seat(1, theirs)], 19)
    await picture()
    click(cards(0))
    expect(took).toEqual([])
    pass(500)
    tap(cards(1)) // a friend's, at any time
    expect(took).toEqual([])
    tap(cards(0))
    expect(took).toEqual([0])
  })

  it('a key and a controller are judged elsewhere (app/handRest.ts), and not twice', () => {
    const { card, took } = deal()
    ;(card() as HTMLElement).click()
    expect(took).toEqual([0])
  })

  it('nor do they lose anything to somebody else’s finger, at a screen they share', async () => {
    for (const ms of [-300, -100]) tap(document.body, performance.now() + ms)
    const { card, took } = deal()
    await picture()
    tap(card())
    expect(took).toEqual([]) // the finger's
    for (const type of ['keydown', 'keydown', 'keyup']) card().dispatchEvent(new KeyboardEvent(type, { key: 'Enter', bubbles: true }))
    ;(card() as HTMLElement).click()
    expect(took).toEqual([0])
  })
})

describe('the menus', () => {
  // No fingers here: the start menu turns away those still in the fight (restedHands.ts).
  const named = (words: string): HTMLButtonElement => [...row.querySelectorAll('button')].find((b) => b.textContent!.includes(words))!

  it('the start menu does in the press itself what only a press may do, and the run after it', async () => {
    const full = vi.fn()
    let picked: string | undefined
    void pickMode(row, full).then((mode) => (picked = mode))
    const solo = named('Solo run')
    solo.click()
    expect(full).toHaveBeenCalledExactlyOnceWith('solo') // full screen
    expect(lit()).toEqual([solo.textContent])
    await new Promise((r) => setTimeout(r))
    expect([picked, solo.isConnected]).toEqual([undefined, true])
    await settle()
    expect([picked, solo.isConnected]).toEqual(['solo', false])
  })

  it('who comes back to it finds it as bright as ever, and can take something else', async () => {
    void pickMode(row)
    named('Play online').click()
    await settle()
    let picked: string | undefined
    void pickMode(row).then((mode) => (picked = mode))
    expect([lit(), dim()]).toEqual([[], []])
    named('Solo run').click()
    await settle()
    expect(picked).toBe('solo')
  })

  it('a kept run asks before it goes, and that question is no answer yet', async () => {
    const day = vi.fn()
    void pickMode(row, undefined, undefined, { ownRun: ['Back to floor 3', ''], onToday: day })
    const today = named("Today's station")
    today.click()
    expect([lit(), day.mock.calls.length]).toEqual([[], 0])
    today.click()
    expect(lit()).toEqual([today.textContent])
    expect(day).toHaveBeenCalledTimes(1)
  })

  it('Start game lights up in the lobby, and "Back to menu" beside it is not to be hit any more', async () => {
    const left = vi.fn()
    let started = 0
    const lobby = createLobbyUi(row, true, left)
    void lobby.waitForStart().then(() => started++)
    const [start, back] = [...row.querySelectorAll('button')]
    start.click()
    back.click()
    start.click()
    expect([lit(), started]).toEqual([['Start game'], 0])
    await settle()
    expect([started, left.mock.calls.length]).toEqual([1, 0])
  })
})
