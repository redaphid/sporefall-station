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

/** How well the one can be read on the other, as the web counts it. */
const contrast = (...colors: string[]): number => {
  const [dark, light] = colors
    .map((c) => (c.startsWith('#') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g)!.map(Number)))
    .map((c) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)))
    .map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b)
    .sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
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
const USUAL = ['Run it back', '🎲 New map', 'Main menu']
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
    ['🎲 New map', 'seed'],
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
    screens.update({ ...crew('up', 'up', 'up'), gameOver: false }) // the new run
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

// Wren had the canister, the way out open and sixteen seconds on the floor to go. The
// only thing that shone was a green button, so Wren took it for the way up.
describe('alone, and about to get up: that run is not over', () => {
  const lying = (left: number): void => {
    const view = { ...crew('down'), gameOver: false }
    view.self!.playerCtl!.downed!.bleedTicks = left
    screens.update(view)
  }

  it.each([
    ['Run it back', 'back'],
    ['🎲 New map', 'seed'],
  ])('%s asks, tells how long it is still, and does it on the answer', (label, act) => {
    lying(480)
    press(label)
    lying(480)
    expect(ran).toEqual([])
    expect(line()).toBe("You're up again in 16s. Start over anyway?")
    expect(labels()).toEqual(['Keep playing', 'End the run'])
    lying(90)
    expect(line()).toBe("You're up again in 3s. Start over anyway?")
    press('End the run')
    expect(ran).toEqual([act])
    screens.update({ ...crew('up'), gameOver: false }) // the new run
    expect(shown()).toBe(false)
  })

  it('a thumb that is still going when they fall ends nothing', () => {
    for (let left = 900; left > 0; left -= 30) {
      lying(left)
      buttons()[0].click()
    }
    expect(ran).toEqual([])
  })

  it('on their feet again: the question is gone, and not there at the next fall', () => {
    lying(3)
    press('🎲 New map')
    lying(1)
    screens.update({ ...crew('up'), gameOver: false })
    expect(shown()).toBe(false)
    lying(900)
    expect(labels()).toEqual(USUAL)
    expect(line()).toBe("You'll get up on your own in 30s")
  })

  it('Keep playing keeps it, and the clock goes on', () => {
    lying(480)
    press('Run it back')
    press('Keep playing')
    lying(450)
    expect(labels()).toEqual(USUAL)
    expect(line()).toBe("You'll get up on your own in 15s")
  })

  it('Main menu leaves the run where it is, to be gone on with, and takes two presses as ever', () => {
    lying(480)
    press('Main menu')
    lying(480)
    expect(line()).not.toContain('anyway')
    press('Quit to the menu? Press again')
    expect(ran).toEqual(['menu'])
  })
})

describe('what is lit is the way up', () => {
  const GREEN = '#7fd17f'
  const button = (): CSSStyleDeclaration => mount.querySelector<HTMLElement>('#restart')!.style
  const words = (): CSSStyleDeclaration => mount.querySelector<HTMLElement>('#stats')!.style
  const dial = (): CSSStyleDeclaration => mount.querySelector<HTMLElement>('[data-role="revive-dial"]')!.style
  const on = (states: State[], over: Partial<RenderView> = {}): { button: boolean; words: boolean; dial: boolean } => {
    screens.update({ ...crew(...states), ...over })
    return { button: button().background === GREEN, words: words().color === GREEN, dial: dial().filter.includes(GREEN) }
  }
  const WAY_UP = { button: false, words: true, dial: true }
  const WAY_ON = { button: true, words: false, dial: false }

  it.each<[string, State[], Partial<RenderView>, object]>([
    ['alone and getting up', ['down'], { gameOver: false }, WAY_UP],
    ['a friend on their feet', ['down', 'up'], {}, WAY_UP],
    ['a friend who is gone, whose body stands', ['down', 'up'], { gone: [1] }, WAY_UP],
    ['somebody else down as well: only a hand can help', ['down', 'up', 'down'], {}, WAY_ON],
    ['dead, and the others play on', ['dead', 'up'], {}, WAY_ON],
    ['the run is over', ['down'], { gameOver: true }, WAY_ON],
  ])('%s', (_, states, over, want) => {
    expect(on(states, over)).toEqual(want)
  })

  it('changes with the fall, both ways, and never brings back a button the question put away', () => {
    expect(on(['down', 'up', 'up'])).toEqual(WAY_UP)
    press('Run it back')
    expect(on(['down', 'up', 'down'])).toEqual(WAY_ON)
    expect(labels()).toEqual(['Keep playing', 'End it for all 3'])
    expect(on(['down', 'up', 'up'])).toEqual(WAY_UP)
    expect(labels()).toEqual(['Keep playing', 'End it for all 3'])
  })

  it('unlit, it looks like the button beside it', () => {
    on(['down', 'up'])
    const seed = mount.querySelector<HTMLElement>('#newseed')!.style
    expect([button().background, button().color, button().border]).toEqual([seed.background, seed.color, seed.border])
  })
})

describe('no controller and no key is on a button until somebody points at one', () => {
  let due: (() => void) | undefined
  let pressed: number[]
  const frame = (): void => {
    now += 20
    const cb = due
    due = undefined
    cb?.()
  }
  const rest = (ms: number): void => {
    for (let t = 0; t < ms; t += 20) frame()
  }
  const tap = (b: number): void => {
    pressed = [b]
    frame()
    pressed = []
    frame()
  }
  const [A, RIGHT] = [0, 15]
  beforeEach(() => {
    pressed = []
    document.body.innerHTML = ''
    mount = document.createElement('div')
    document.body.appendChild(mount)
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => ((due = cb), 1))
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })), axes: [0, 0] }],
    })
    // Laid out nowhere, so say what is up by what is not put away.
    Object.defineProperty(HTMLButtonElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) {
        const away = (el: HTMLElement | null): boolean => !!el && (el.style.display === 'none' || away(el.parentElement))
        return away(this) ? null : document.body
      },
    })
    screens = createScreens(mount, () => ran.push('back'), undefined, () => ran.push('seed'), undefined, () => ran.push('menu'))
    return () => {
      Reflect.deleteProperty(HTMLButtonElement.prototype, 'offsetParent')
      vi.unstubAllGlobals()
    }
  })

  it('about to get up: A does nothing, however often; a direction picks one, and A asks', () => {
    screens.update({ ...crew('down'), gameOver: false })
    rest(1500)
    for (let i = 0; i < 5; i++) tap(A)
    expect(labels()).toEqual(USUAL)
    expect(document.activeElement).toBe(document.body)
    tap(RIGHT)
    tap(A)
    screens.update({ ...crew('down'), gameOver: false })
    expect(labels()).toEqual(['Keep playing', 'End the run'])
    tap(A)
    expect(labels()).toEqual(USUAL)
    expect(ran).toEqual([])
  })

  it('the run is over: A runs it back, as ever', () => {
    show('down')
    rest(1500)
    tap(A)
    expect(ran).toEqual(['back'])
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
    press('🎲 New map')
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
    press('🎲 New map')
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
      ['🎲 New map', ['Keep playing', 'End it for both']],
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

  it('nobody is asked about Bram: it is about you, who will get up', () => {
    left([1], 'down', 'up')
    press('Run it back')
    left([1], 'down', 'up')
    expect(line()).toBe("You're up again in 30s. Start over anyway?")
    press('End the run')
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
    press('🎲 New map')
    expect(document.activeElement!.textContent).toBe('Keep playing')
    press('Keep playing')
    expect(document.activeElement!.textContent).toBe('🎲 New map')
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
  expect(labels()).toEqual(['Main menu'])
  press('Main menu')
  show('down', 'up', 'up')
  expect(line()).not.toContain('anyway')
  press('Quit to the menu? Press again')
  expect(ran).toEqual(['menu'])
})

it('a guest waits for the host once the run is over, and until then for whoever can get them up', () => {
  mount.innerHTML = ''
  screens = createScreens(mount, undefined, undefined, undefined, undefined, () => ran.push('menu'))
  const over = ['Waiting for the host…', 'Main menu']
  for (const [states, says] of [
    [['down', 'up'], ['Main menu']],
    [['down', 'down', 'up'], ['Main menu']],
    [['dead', 'up'], ['Main menu']],
    [['down', 'down'], over],
    [['dead', 'dead'], over],
    [['down', 'up'], ['Main menu']], // the host ran it back, and down they go again
  ] as [State[], string[]][]) {
    show(...states)
    expect([states, labels()]).toEqual([states, says])
  }
  const { color, background } = mount.querySelector<HTMLElement>('#restart')!.style
  expect(contrast(color, background)).toBeGreaterThan(4.5)
})
