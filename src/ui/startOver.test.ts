// @vitest-environment happy-dom
//
// Odile made the room, so Odile's phone owns the button. Odile is also the first to
// fall, face down on the button, with Bram ten steps away and Cleo right behind.
// happy-dom lays nothing out; e2e/ws-start-over.mjs taps the real thing twice.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { createScreens } from './screens'

type State = 'up' | 'down' | 'dead'
const player = (slot: number, state: State): Entity => {
  const e = makeEntity('player', 'player', 100 + slot * 9, 100)
  e.id = slot + 1
  e.health = { hp: 50, max: 100, iframes: 0 }
  if (state === 'dead') e.dead = true
  e.playerCtl = { playerId: slot, ...(state === 'down' ? { downed: { bleedTicks: 900, reviveProgress: 0 } } : {}) } as Entity['playerCtl']
  return e
}
let tick = 0
/** The host first, then the friends. Everybody down is a run that is over. */
const crew = (...states: State[]): RenderView => {
  const entities = states.map((s, slot) => player(slot, s))
  return {
    entities,
    events: [],
    tick: ++tick,
    runEpoch: 1,
    level: { w: 200, h: 200, exit: { x: 20, y: 55 } },
    floor: 3,
    missionText: 'Extract the canister',
    missionComplete: false,
    gameOver: states.every((s) => s !== 'up'),
    self: entities[0],
  } as unknown as RenderView
}

const ran: string[] = []
let now = 0
let mount: HTMLElement
let screens: ReturnType<typeof createScreens>
const show = (...states: State[]): void => screens.update(crew(...states))
const buttons = (): HTMLButtonElement[] =>
  [...mount.querySelectorAll<HTMLButtonElement>('#btnRow button')].filter((b) => b.style.display !== 'none')
const labels = (): string[] => buttons().map((b) => b.textContent!)
const press = (label: string): void => {
  const b = buttons().find((x) => x.textContent === label)
  if (!b) throw new Error(`no "${label}" among ${labels().join(', ')}`)
  b.click()
}
const line = (): string => mount.querySelector('#stats')!.textContent!
const USUAL = ['Run it back', '🎲 New Seed', 'Main menu']
const shown = (): boolean => mount.querySelector<HTMLElement>('#headline')!.parentElement!.style.display !== 'none'

beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
  ran.length = 0
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  screens = createScreens(mount, () => ran.push('back'), undefined, () => ran.push('seed'), undefined, () => ran.push('menu'))
})

describe('with a friend still up, starting over is a question', () => {
  it.each([
    ['Run it back', 'back'],
    ['🎲 New Seed', 'seed'],
  ])('%s ends nothing on the first tap, says who is up and who it ends for, and does it on the answer', (label, act) => {
    show('down', 'up', 'up')
    expect(labels()).toEqual(USUAL)
    press(label)
    show('down', 'up', 'up')
    expect(ran).toEqual([])
    expect(line()).toBe('P2 and P3 are still up. Start over anyway?')
    expect(labels()).toEqual(['Keep playing', 'End it for all 3'])
    press('End it for all 3')
    expect(ran).toEqual([act])
    expect(shown()).toBe(false)
  })

  it('a thumb that keeps hammering ends nothing: the answer that comes up under it is the safe one', () => {
    show('down', 'up', 'up')
    for (let i = 0; i < 20; i++) {
      buttons()[0].click()
      show('down', 'up', 'up')
    }
    expect(ran).toEqual([])
  })

  it('Keep playing puts everything back as it was, the clock in the line too', () => {
    show('down', 'up', 'up')
    const before = line()
    press('Run it back')
    press('Keep playing')
    show('down', 'up', 'up')
    expect(labels()).toEqual(USUAL)
    expect(line()).toBe(before)
    expect(ran).toEqual([])
  })

  it('says it plainly for a crew of two, and for a crew of four', () => {
    show('down', 'up')
    press('Run it back')
    show('down', 'up')
    expect(line()).toBe('P2 is still up. Start over anyway?')
    expect(labels()).toEqual(['Keep playing', 'End it for both'])
    press('Keep playing')
    show('down', 'up', 'up', 'up')
    press('Run it back')
    show('down', 'up', 'up', 'up')
    expect(line()).toBe('P2, P3 and P4 are still up. Start over anyway?')
    expect(labels()).toEqual(['Keep playing', 'End it for all 4'])
  })

  it('asks the dead as well: their team plays on', () => {
    show('dead', 'up', 'down')
    press('Run it back')
    show('dead', 'up', 'down')
    expect(ran).toEqual([])
    expect(line()).toBe('P2 is still up. Start over anyway?')
    expect(labels()).toEqual(['Keep playing', 'End it for all 3'])
  })
})

describe('with nobody to end it for, it is one tap', () => {
  it.each<[string, State[]]>([
    ['alone and down', ['down']],
    ['alone and dead', ['dead']],
    ['everybody down', ['down', 'down', 'down']],
    ['everybody dead', ['dead', 'dead']],
  ])('%s', (_, states) => {
    show(...states)
    press('Run it back')
    expect(ran).toEqual(['back'])
    show(...states)
    press('🎲 New Seed')
    expect(ran).toEqual(['back', 'seed'])
  })

  it('a friend lying down is no reason to ask when the run is over', () => {
    screens.update({ ...crew('down', 'up'), gameOver: true })
    press('Run it back')
    expect(ran).toEqual(['back'])
  })
})

describe('while the question is open', () => {
  const ask = (...states: State[]): void => {
    show(...states)
    press('Run it back')
    show(...states)
  }

  it('a friend who falls drops out of the line, and is back in it once helped up', () => {
    ask('down', 'up', 'up')
    show('down', 'up', 'down')
    expect(line()).toBe('P2 is still up. Start over anyway?')
    expect(labels()[1]).toBe('End it for all 3') // Cleo is down, not out: it ends for Cleo as well
    show('down', 'up', 'up')
    expect(line()).toBe('P2 and P3 are still up. Start over anyway?')
  })

  it('a friend who has died for good has no run left to end', () => {
    ask('down', 'up', 'dead')
    expect(line()).toBe('P2 is still up. Start over anyway?')
    expect(labels()).toEqual(['Keep playing', 'End it for both'])
  })

  it('a friend who leaves is not counted', () => {
    ask('down', 'up', 'up')
    show('down', 'up')
    expect(labels()).toEqual(['Keep playing', 'End it for both'])
  })

  it('the last friend falls: the question goes, and a thumb on its way to "Keep playing" does not start over', () => {
    ask('down', 'up')
    show('down', 'down')
    expect(labels()).toEqual(USUAL)
    now += 300
    press('Run it back')
    press('🎲 New Seed')
    expect(ran).toEqual([])
    expect(shown()).toBe(true)
    now += 500
    press('Run it back') // that one was meant
    expect(ran).toEqual(['back'])
  })

  it('Bram gets Odile up: the question goes with the screen and is not there at the next fall', () => {
    ask('down', 'up')
    show('up', 'up')
    expect(shown()).toBe(false)
    show('down', 'up')
    expect(labels()).toEqual(USUAL)
    expect(line()).toContain('A teammate can get you up')
  })

  it('a Main menu armed while nobody was up asks, once somebody is', () => {
    show('dead', 'down', 'down')
    press('Main menu')
    show('dead', 'up', 'down')
    press('Quit to the menu? Press again')
    show('dead', 'up', 'down')
    expect(ran).toEqual([])
    expect(line()).toBe('P2 is still up. Quit anyway?')
    press('Keep playing')
    expect(labels()).toEqual(USUAL)
  })
})

describe('Main menu ends the room, so with a friend still up it asks as well', () => {
  it('says who is up, and does it on the answer', () => {
    show('down', 'up', 'up')
    press('Main menu')
    show('down', 'up', 'up')
    expect(ran).toEqual([])
    expect(line()).toBe('P2 and P3 are still up. Quit anyway?')
    press('End it for all 3')
    expect(ran).toEqual(['menu'])
  })

  it('is the last button of the row, and so is the safe answer: a hammering thumb never leaves', () => {
    show('down', 'up')
    for (let i = 0; i < 21; i++) {
      buttons().at(-1)!.click()
      show('down', 'up')
    }
    expect(ran).toEqual([])
    expect(labels()).toEqual(['End it for both', 'Keep playing'])
    expect(document.activeElement!.textContent).toBe('Keep playing')
    press('Keep playing')
    expect(document.activeElement!.textContent).toBe('Main menu')
  })

  it('each question puts the safe answer where its own button was, whichever came before', () => {
    show('down', 'up')
    for (const [label, order] of [
      ['Main menu', ['End it for both', 'Keep playing']],
      ['Run it back', ['Keep playing', 'End it for both']],
      ['Main menu', ['End it for both', 'Keep playing']],
      ['🎲 New Seed', ['Keep playing', 'End it for both']],
    ] as const) {
      press(label)
      show('down', 'up')
      expect(labels(), label).toEqual(order)
      expect(line()).toContain(label === 'Main menu' ? 'Quit' : 'Start over')
      press('Keep playing')
    }
    expect(ran).toEqual([])
  })

  it.each<[string, State[]]>([
    ['alone', ['down']],
    ['everybody down', ['down', 'down']],
    ['everybody dead', ['dead', 'dead']],
  ])('%s: two presses, as ever', (_, states) => {
    show(...states)
    press('Main menu')
    show(...states)
    expect(ran).toEqual([])
    press('Quit to the menu? Press again')
    expect(ran).toEqual(['menu'])
  })

  it('the last friend falls under the thumb: that tap neither leaves nor arms', () => {
    show('down', 'up')
    press('Main menu')
    show('down', 'down')
    expect(labels()).toEqual(USUAL)
    now += 300
    press('Main menu')
    expect(labels()).toEqual(USUAL)
    now += 500
    press('Main menu')
    press('Quit to the menu? Press again')
    expect(ran).toEqual(['menu'])
  })

  it('a full station is counted, not called out by name', () => {
    show('down', 'up', 'up', 'up', 'up', 'down')
    press('Main menu')
    show('down', 'up', 'up', 'up', 'up', 'down')
    expect(line()).toBe('4 friends are still up. Quit anyway?')
    expect(labels()[0]).toBe('End it for all 6')
  })
})

describe('Bram had to go, and said so. Bram’s body is taking its time', () => {
  const left = (gone: number[], ...states: State[]): void => screens.update({ ...crew(...states), gone })

  it('nobody is asked about it', () => {
    left([1], 'down', 'up')
    press('Run it back')
    expect(ran).toEqual(['back'])
    left([1], 'down', 'up')
    press('Main menu')
    press('Quit to the menu? Press again')
    expect(ran).toEqual(['back', 'menu'])
  })

  it('Cleo is still here: asked about Cleo, and ended for the two of you', () => {
    left([1], 'down', 'up', 'up')
    press('Run it back')
    left([1], 'down', 'up', 'up')
    expect(line()).toBe('P3 is still up. Start over anyway?')
    expect(labels()).toEqual(['Keep playing', 'End it for both'])
  })

  it('goodbye while the question is up: it was about Bram, and goes', () => {
    show('down', 'up')
    press('Main menu')
    show('down', 'up')
    left([1], 'down', 'up')
    expect(labels()).toEqual(USUAL)
    expect(line()).toContain("You'll get up on your own")
  })

  it('and back again after all: asked about like anybody', () => {
    left([1], 'down', 'up')
    show('down', 'up')
    press('Run it back')
    expect(ran).toEqual([])
  })
})

describe('keys and controllers', () => {
  const held = (b: HTMLButtonElement): boolean =>
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }))

  it('the safe answer has the focus, and so the next Enter', () => {
    show('down', 'up')
    press('🎲 New Seed')
    expect(document.activeElement!.textContent).toBe('Keep playing')
    press('Keep playing')
    expect(document.activeElement!.textContent).toBe('🎲 New Seed')
  })

  it('one held Enter is one press, on every button here', () => {
    show('down', 'up')
    for (const b of buttons()) expect(held(b)).toBe(false)
    press('Run it back')
    for (const b of buttons()) expect(held(b)).toBe(false)
  })
})

it('a guest, who cannot start over, is never asked', () => {
  mount.innerHTML = ''
  screens = createScreens(mount, undefined, undefined, undefined, undefined, () => ran.push('menu'))
  show('down', 'up', 'up')
  expect(labels()).toEqual(['Waiting for the host…', 'Main menu'])
  press('Main menu')
  show('down', 'up', 'up')
  expect(line()).not.toContain('anyway')
  press('Quit to the menu? Press again')
  expect(ran).toEqual(['menu'])
})
