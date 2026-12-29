// @vitest-environment happy-dom
//
// "P2 is back", on a screen that has other things to say. When there is news at all is
// app/crewWatch.test.ts; who gets it is app/netCrewNews.test.ts; how it looks is
// e2e/ws-crew-news.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOST_AWAY } from '../app/linkHealth'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { playerColor } from '../render/playerIdentity'
import { createScreens } from './screens'

const QUIET = { n: 1, text: "P2's phone went quiet" }
const BACK = { n: 2, text: 'P2 is back' }
const FLOOR = { type: 'floorChange', floor: 3 } as SimEvent
const BOSS = { type: 'bossReveal', entityId: 9, x: 1, y: 1, maxHp: 320 } as SimEvent

const stage = () => {
  const mount = document.createElement('div')
  document.body.appendChild(mount)
  const screens = createScreens(mount)
  const me = makeEntity('player', 'player', 10, 10)
  me.id = 1
  me.health = { hp: 100, max: 100, iframes: 0 }
  me.playerCtl = { playerId: 0 } as Entity['playerCtl']
  let tick = 0
  let floor = 1
  /** What lies over the glass: the menu, or a hand of cards. */
  const over = { menu: false, cards: false }
  const draw = (seen: Partial<RenderView> = {}): void => {
    for (const ev of seen.events ?? []) if (ev.type === 'floorChange') floor = ev.floor
    screens.update({
      entities: [me],
      events: [],
      tick: ++tick,
      runEpoch: 1,
      level: { w: 40, h: 40, exit: { x: 5, y: 5 } },
      floor,
      missionText: 'Purge the Alpha',
      gameOver: false,
      self: me,
      ...seen,
    } as unknown as RenderView, over.menu, over.cards)
  }
  const up = (name: string): string | undefined => {
    const el = mount.querySelector<HTMLElement>(`[data-role="${name}"]`)!
    return el.style.opacity === '1' ? el.textContent! : undefined
  }
  /** Draw `over` for `ms`, ten frames a second. */
  const play = (ms: number, over?: Partial<RenderView>): void => {
    for (let t = 0; t < ms; t += 100) {
      draw(over)
      vi.advanceTimersByTime(100)
    }
    draw(over)
  }
  const goDown = (down: boolean): void => {
    me.playerCtl!.downed = down ? ({ bleedTicks: 900, reviveProgress: 0 }) : undefined
  }
  return { draw, up, play, goDown, over }
}

describe('news of a friend', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it('is said once, however long it is news', () => {
    const { draw, up, play } = stage()
    draw({ crewNews: QUIET })
    expect(up('banner')).toBe(QUIET.text)
    play(2500, { crewNews: QUIET })
    expect(up('banner')).toBe(QUIET.text)
    play(200, { crewNews: QUIET })
    expect(up('banner')).toBeUndefined()
    play(5000, { crewNews: QUIET })
    play(5000)
    expect([up('banner'), up('toast')]).toEqual([undefined, undefined])
  })

  it('newer news takes its place on the spot, and has its whole time', () => {
    const { draw, up, play } = stage()
    play(2000, { crewNews: QUIET })
    draw({ crewNews: BACK })
    expect(up('banner')).toBe(BACK.text)
    play(2400, { crewNews: BACK })
    expect(up('banner')).toBe(BACK.text)
    play(300, { crewNews: BACK })
    expect(up('banner')).toBeUndefined()
  })

  it('waits for the news of the floor to be read', () => {
    const { draw, up, play } = stage()
    draw({ events: [FLOOR] })
    play(2000, { crewNews: QUIET })
    expect(up('banner')).toBe('FLOOR 3')
    play(300, { crewNews: QUIET })
    expect(up('banner')).toBe(QUIET.text)
  })

  it('is overtaken while it waits: only the last word is said', () => {
    const { draw, up, play } = stage()
    draw({ events: [FLOOR] })
    play(1000, { crewNews: QUIET })
    play(1500, { crewNews: BACK })
    expect(up('banner')).toBe(BACK.text)
    play(6000, { crewNews: BACK })
    expect(up('banner')).toBeUndefined()
  })

  it('and gives way to it', () => {
    const { draw, up, play } = stage()
    draw({ crewNews: QUIET })
    draw({ crewNews: QUIET, events: [FLOOR] })
    expect(up('banner')).toBe('FLOOR 3')
    play(3000, { crewNews: QUIET })
    expect(up('banner')).toBeUndefined()
  })

  it('leaves the boss his entrance', () => {
    const { draw, up, play } = stage()
    draw({ events: [BOSS] })
    draw({ crewNews: QUIET })
    expect(up('boss-card')).toBeDefined()
    expect(up('banner')).toBeUndefined()
    let shown = false
    for (let i = 0; i < 80 && !shown; i++) {
      play(100, { crewNews: QUIET })
      shown = up('banner') === QUIET.text
      if (shown) expect(up('boss-card')).toBeUndefined()
    }
    expect(shown).toBe(true)
  })

  it('is dropped when the wait makes it old', () => {
    const { up, play } = stage()
    play(6000, { waiting: HOST_AWAY, crewNews: QUIET })
    expect(up('banner')).toBe(HOST_AWAY)
    for (let i = 0; i < 30; i++) {
      play(100, { crewNews: QUIET })
      expect(up('banner')).toBeUndefined()
    }
  })

  it('on the floor it is read under the buttons, not across the headline', () => {
    const { draw, up, goDown } = stage()
    goDown(true)
    draw({ crewNews: QUIET })
    expect([up('banner'), up('toast')]).toEqual([undefined, QUIET.text])
  })

  it('goes where you go: down with you, and up again', () => {
    const { draw, up, goDown, play } = stage()
    draw({ crewNews: QUIET })
    goDown(true)
    draw({ crewNews: QUIET })
    expect([up('banner'), up('toast')]).toEqual([undefined, QUIET.text])
    goDown(false)
    draw({ crewNews: QUIET })
    expect([up('banner'), up('toast')]).toEqual([QUIET.text, undefined])
    play(6000, { crewNews: QUIET })
    expect([up('banner'), up('toast')]).toEqual([undefined, undefined])
  })

  it('going down in the middle of a line that was overtaken says the new one', () => {
    const { draw, up, goDown } = stage()
    draw({ crewNews: QUIET })
    goDown(true)
    draw({ crewNews: BACK })
    expect([up('banner'), up('toast')]).toEqual([undefined, BACK.text])
  })

  it.each(['cards', 'menu'] as const)('under the %s it waits, however long they lie there, and is read when they are down', (what) => {
    const { up, play, over } = stage()
    const JOINED = { n: 1, text: 'P3 joined the run' }
    over[what] = true
    play(4900, { crewNews: JOINED })
    play(15_000)
    expect([up('banner'), up('toast')]).toEqual([undefined, undefined])
    over[what] = false
    play(100)
    expect(up('banner')).toBe('P3 joined the run')
    play(6000)
    expect(up('banner')).toBeUndefined()
  })

  it('cards that come in the middle of a line: it is said again after them, or what is news by then', () => {
    const { up, play, over } = stage()
    play(500, { crewNews: QUIET })
    expect(up('banner')).toBe(QUIET.text)
    over.cards = true
    play(100, { crewNews: QUIET })
    expect(up('banner')).toBeUndefined()
    play(8000)
    over.cards = false
    play(200)
    expect(up('banner')).toBe(QUIET.text)
    over.cards = true
    play(3000, { crewNews: BACK })
    over.cards = false
    play(200)
    expect(up('banner')).toBe(BACK.text)
    play(8000)
    expect(up('banner')).toBeUndefined()
  })

  it('the name of the floor comes first when the cards are down, and then the friend', () => {
    const { up, play, over } = stage()
    over.cards = true
    play(100, { events: [FLOOR] })
    play(3000, { crewNews: { n: 1, text: 'P3 joined the run' } })
    over.cards = false
    const read: string[] = []
    for (let i = 0; i < 90; i++) {
      play(100)
      const line = up('banner')
      if (line && read.at(-1) !== line) read.push(line)
    }
    expect(read).toEqual(['FLOOR 3', 'P3 joined the run'])
  })

  it('each friend in the colour they wear, and the words are the words', () => {
    const s = stage()
    const colours = (role: string): string[] => [...document.querySelectorAll<HTMLElement>(`[data-role="${role}"] span`)].map((e) => `${e.textContent} ${e.style.color}`)
    s.draw({ crewNews: { n: 1, text: 'P2, P3 and P12 joined the run' } })
    expect(s.up('banner')).toBe('P2, P3 and P12 joined the run')
    expect(colours('banner')).toEqual([1, 2, 11].map((slot) => `P${slot + 1} ${playerColor(slot)}`))
    s.draw({ crewNews: { n: 2, text: '4 friends joined the run' } })
    expect([s.up('banner'), colours('banner')]).toEqual(['4 friends joined the run', []])
    s.draw({ crewNews: { n: 3, text: "P2's phone went quiet" }, gameOver: true })
    expect([s.up('toast'), colours('toast')]).toEqual(["P2's phone went quiet", [`P2 ${playerColor(1)}`]])
  })

  it('a screen with no friends on it says nothing', () => {
    const { up, play } = stage()
    play(3000)
    expect([up('banner'), up('toast')]).toEqual([undefined, undefined])
  })
})
