// @vitest-environment happy-dom
//
// From one phone to another: the last screen of a run, a link, and the start menu of
// whoever opens it. On the real page.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayOf, seedOfDay } from '../ui/today'
import { turnCode } from '../ui/yourTurn'
import { answered, click, draw, menu, page, playing, press, until, world } from './bootTestkit'
import { SAVE_KEY } from './persistence'

vi.mock('../render/renderer', async () => (await import('./bootTestkit')).noPicture())
vi.mock('./pwa', async () => (await import('./bootTestkit')).noWorker())

const NOW = Date.parse('2026-12-29T12:00:00Z')
const copied: string[] = []
beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  sessionStorage.clear()
  copied.length = 0
  vi.spyOn(Date, 'now').mockImplementation(() => NOW)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t: string) => Promise.resolve(void copied.push(t)) } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const open = async (path: string): Promise<void> => {
  vi.resetModules()
  sessionStorage.clear()
  page(path)
  await import('../main')
  await menu()
}
const labels = (): string[] => [...document.querySelectorAll('[data-role="start-menu"] button')].map((b) => b.textContent!)
const label = (start: string): string => labels().find((t) => t.startsWith(start)) ?? ''
const passButton = (): HTMLElement => document.querySelector<HTMLElement>('[data-role="gameover-pass"]')!
const cards = (): string => JSON.stringify(world().entities.find((e) => e.playerCtl)!.playerCtl!.draft)
/** The run ends on that floor. */
const fall = (floor: number): string => {
  world().floor = floor
  for (const e of world().entities) if (e.playerCtl) Object.assign(e, { dead: true })
  world().gameOver = true
  draw(3)
  return document.querySelector('#stats')!.textContent!
}
const LINK = `/?turn=${turnCode({ seed: 4242, floor: 4 }, NOW)}`

describe('sent', () => {
  it('the last screen gives a link with this station and this floor, and it opens on the same', async () => {
    await open('/')
    click('Solo run')
    await playing()
    draw(5)
    const [seed, dealt] = [world().seed, cards()]
    expect(passButton().style.display).toBe('none')
    fall(3)
    expect([passButton().style.display, passButton().textContent]).toEqual(['', 'Dare a friend'])
    passButton().click()
    await until(() => passButton().textContent === 'Link copied')
    const url = new URL(copied[0].split(' ').at(-1)!)
    expect([...url.searchParams.keys()]).toEqual(['turn'])
    expect(copied[0]).toContain('Beat floor 3')

    localStorage.clear()
    await open(url.pathname + url.search)
    expect(label('Your turn')).toBe('Your turn Same map, same first cards. Beat floor 3')
    click('Your turn')
    await playing()
    draw(5)
    expect([world().seed, world().floor, cards()]).toEqual([seed, 1, dealt])
    expect(fall(4)).toContain('Made it to floor 4')
    expect(document.querySelector('#stats')!.textContent).toContain('you beat floor 3')
  })

  it('down, and going to get up again: there is nothing to beat yet', async () => {
    await open('/')
    click('Solo run')
    await playing()
    world().entities.find((e) => e.playerCtl)!.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    draw(3)
    expect(document.querySelector<HTMLElement>('#btnRow')!.parentElement!.style.display).toBe('flex')
    expect(passButton().style.display).toBe('none')
  })

  it('the next run has its button back as it was', async () => {
    await open('/')
    click('Solo run')
    await playing()
    fall(1)
    passButton().click()
    await until(() => passButton().textContent === 'Link copied')
    click('Run it back')
    await answered()
    draw(3)
    expect(document.querySelector<HTMLElement>('#btnRow')!.parentElement!.style.display).toBe('none')
    fall(2)
    expect(passButton().textContent).toBe('Dare a friend')
    passButton().click()
    await until(() => copied.length === 2)
    expect(copied[1]).toContain('Beat floor 2')
  })

  it.each(['/?mode=solo&seed=9', '/?mode=solo&debug', '/?mode=solo&floor=3&scenario=armed'])('a run that a link made up is not theirs to give (%s)', async (path) => {
    page(path)
    await import('../main')
    await playing()
    fall(6)
    expect(passButton()).toBeNull()
  })
})

describe('received', () => {
  it("stands where today's station does, and the menu has not grown", async () => {
    await open('/')
    const usual = labels().length
    await open(LINK)
    expect(labels()).toHaveLength(usual)
    expect([label("Today's station"), labels()[0].startsWith('Your turn')]).toEqual(['', true])
  })

  it('a kept run is asked about first, and nothing is lost by opening the link', async () => {
    await open('/')
    click('Solo run')
    await playing()
    draw(120)
    window.dispatchEvent(new Event('pagehide'))
    const kept = localStorage.getItem(SAVE_KEY)
    expect(kept).toBeTruthy()
    await open(LINK)
    expect(localStorage.getItem(SAVE_KEY)).toBe(kept)
    expect(labels()[0]).toContain('Back to your solo run')
    click('Your turn')
    expect(label('Your turn')).toBe('Your turn Your kept run goes. Press again')
    click('Your turn')
    await playing()
    draw(3)
    expect([world().seed, world().floor]).toEqual([4242, 1])
  })

  it('the page loaded again in the middle of it: the same run, and it still knows what to beat', async () => {
    await open(LINK)
    click('Your turn')
    await playing()
    draw(120)
    window.dispatchEvent(new Event('pagehide'))
    await open(LINK)
    click('Back to your solo run')
    await playing()
    draw(1)
    expect([world().seed, world().tick > 30]).toEqual([4242, true])
    expect(fall(2)).toContain('your friend got to floor 4')
  })

  it('New map and Solo run have nothing to do with it', async () => {
    await open(LINK)
    click('Your turn')
    await playing()
    draw(3)
    press('pause-new-seed')
    press('pause-new-seed')
    await answered()
    draw(3)
    expect(world().seed).not.toBe(4242)
    expect(fall(9)).not.toContain('friend')
    localStorage.clear()
    await open(LINK)
    click('Solo run')
    await playing()
    expect(world().seed).not.toBe(4242)
    expect(fall(9)).not.toContain('beat')
  })

  it("somebody sends today's own station: it is a turn, and counts for the day as well", async () => {
    const seed = seedOfDay(dayOf(NOW))
    await open(`/?turn=${turnCode({ seed, floor: 1 }, NOW)}`)
    click('Your turn')
    await playing()
    draw(5)
    expect(fall(2)).toContain('you beat floor 1')
    expect(localStorage.getItem('sporefall.today')).toContain('"floor":1')
  })

  it.each([
    ['over', turnCode({ seed: 1, floor: 2 }, NOW - 40 * 86_400_000), 'That turn is over. They last 30 days'],
    ['made up', '%3Cimg%20src=x%20onerror=alert(1)%3E', 'That link is broken. Here is the game'],
    ['cut off in the mail', '1-3a', 'That link is broken. Here is the game'],
    ['half a letter', '%E0%A4%A', 'That link is broken. Here is the game'],
    ['nothing in it', '', 'That link is broken. Here is the game'],
  ])('%s: the menu, with a word about it, and it plays', async (_, code, words) => {
    await open(`/?turn=${code}`)
    expect(document.querySelector('.sf-start__deepest')!.textContent).toBe(words)
    expect(document.querySelector('[data-role="start-menu"] img')).toBeNull()
    expect([label('Your turn'), label("Today's station") !== '']).toEqual(['', true])
    click('Solo run')
    await playing()
    draw(3)
    expect(world().floor).toBe(1)
    expect(fall(2)).toContain('Made it to floor 2')
  })
})
