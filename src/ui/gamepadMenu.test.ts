// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  emptyNavMemory,
  FOCUS_SHADOW,
  installGamepadMenuNav,
  MENU_STICK_DEADZONE,
  readMenuPad,
  stepMenuNav,
  type NavFocus,
  type PadLike,
  type PadReading,
} from './gamepadMenu'

/** Build a PadLike with the given pressed button indices and axis values. */
const pad = (down: number[], axes: number[] = []): PadLike => ({
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i) })),
  axes,
})

const idle = emptyNavMemory()
const r = (over: Partial<PadReading>): PadReading => ({ ...idle, ...over })

describe('readMenuPad', () => {
  it('is inert for a null pad or a pad at rest', () => {
    expect(readMenuPad(null)).toEqual(idle)
    expect(readMenuPad(pad([], [0, 0, 0, 0]))).toEqual(idle)
  })

  it('maps the d-pad to the four directions', () => {
    expect(readMenuPad(pad([12]))).toEqual(r({ up: true }))
    expect(readMenuPad(pad([13]))).toEqual(r({ down: true }))
    expect(readMenuPad(pad([14]))).toEqual(r({ left: true }))
    expect(readMenuPad(pad([15]))).toEqual(r({ right: true }))
  })

  it('maps the left stick past the deadzone', () => {
    const dz = MENU_STICK_DEADZONE
    expect(readMenuPad(pad([], [0, -dz]))).toEqual(r({ up: true }))
    expect(readMenuPad(pad([], [0, dz]))).toEqual(r({ down: true }))
    expect(readMenuPad(pad([], [-dz, 0]))).toEqual(r({ left: true }))
    expect(readMenuPad(pad([], [dz, 0]))).toEqual(r({ right: true }))
  })

  it('ignores sub-deadzone drift (a resting stick never navigates)', () => {
    expect(readMenuPad(pad([], [0.2, -0.3]))).toEqual(idle)
  })

  it('does NOT read the high hat axis some pads park at -1 while idle', () => {
    // 8BitDo Lite 2 parks its d-pad hat on axis 9 at -1 when idle.
    expect(readMenuPad(pad([], [0, 0, 0, 0, 0, 0, 0, 0, 0, -1]))).toEqual(idle)
  })

  it('treats any face button or Start as confirm by default, and nothing as back', () => {
    for (const i of [0, 1, 2, 3, 9]) expect(readMenuPad(pad([i]))).toEqual(r({ confirm: true }))
  })

  it('honours caller-chosen confirm and back buttons', () => {
    expect(readMenuPad(pad([0]), [0], [1])).toEqual(r({ confirm: true }))
    expect(readMenuPad(pad([1]), [0], [1])).toEqual(r({ back: true }))
    expect(readMenuPad(pad([9]), [0], [1])).toEqual(idle)
  })
})

describe('stepMenuNav', () => {
  const at = (row: number, col: number): NavFocus => ({ row, col })

  it('one row: Up/Left step back and Down/Right step forward, wrapping', () => {
    expect(stepMenuNav(r({ right: true }), idle, at(0, 0), [3]).focus).toEqual(at(0, 1))
    expect(stepMenuNav(r({ down: true }), idle, at(0, 2), [3]).focus).toEqual(at(0, 0))
    expect(stepMenuNav(r({ left: true }), idle, at(0, 0), [3]).focus).toEqual(at(0, 2))
    expect(stepMenuNav(r({ up: true }), idle, at(0, 1), [3]).focus).toEqual(at(0, 0))
  })

  it('several rows: Up/Down change row and wrap, keeping the column where it fits', () => {
    expect(stepMenuNav(r({ up: true }), idle, at(1, 1), [4, 5]).focus).toEqual(at(0, 1))
    expect(stepMenuNav(r({ up: true }), idle, at(1, 4), [2, 5]).focus).toEqual(at(0, 1))
    expect(stepMenuNav(r({ down: true }), idle, at(1, 0), [4, 5]).focus).toEqual(at(0, 0))
    expect(stepMenuNav(r({ right: true }), idle, at(1, 4), [4, 5]).focus).toEqual(at(1, 0))
  })

  it('several rows: an empty row is skipped and never focused', () => {
    expect(stepMenuNav(r({ up: true }), idle, at(2, 0), [3, 0, 2]).focus).toEqual(at(0, 0))
    expect(stepMenuNav(idle, idle, at(1, 0), [3, 0, 2]).focus).toEqual(at(0, 0))
    // with one live row left, Up walks that row instead
    expect(stepMenuNav(r({ up: true }), idle, at(1, 0), [0, 3]).focus).toEqual(at(1, 2))
  })

  it('edge-detects: a HELD direction acts once, not every frame', () => {
    let s = stepMenuNav(r({ right: true }), idle, at(0, 0), [3])
    expect(s.focus).toEqual(at(0, 1))
    s = stepMenuNav(r({ right: true }), s.mem, s.focus, [3])
    expect(s.focus).toEqual(at(0, 1))
    s = stepMenuNav(idle, s.mem, s.focus, [3])
    s = stepMenuNav(r({ right: true }), s.mem, s.focus, [3])
    expect(s.focus).toEqual(at(0, 2))
  })

  it('activates and backs once on the press edge only', () => {
    let s = stepMenuNav(r({ confirm: true, back: true }), idle, at(0, 0), [2])
    expect(s).toMatchObject({ activate: true, back: true })
    s = stepMenuNav(r({ confirm: true, back: true }), s.mem, s.focus, [2])
    expect(s).toMatchObject({ activate: false, back: false })
  })

  it('never activates with zero items, but back still works', () => {
    const s = stepMenuNav(r({ up: true, right: true, confirm: true, back: true }), idle, at(0, 0), [0])
    expect(s).toMatchObject({ focus: at(0, 0), activate: false, back: true })
  })
})

describe('installGamepadMenuNav (DOM driver)', () => {
  // A hand-cranked scheduler so we can step frames deterministically.
  const makeClock = (): { schedule: (cb: () => void) => number; cancel: (h: number) => void; tick: () => void } => {
    let pending: (() => void) | null = null
    return {
      schedule: (cb) => {
        pending = cb
        return 1
      },
      cancel: () => {
        pending = null
      },
      tick: () => {
        const cb = pending
        pending = null
        cb?.()
      },
    }
  }

  const setup = (): { a: HTMLButtonElement; b: HTMLButtonElement } => {
    document.body.innerHTML = ''
    const a = document.createElement('button')
    const b = document.createElement('button')
    // offsetParent is null in jsdom by default; force it truthy so liveButtons keeps them.
    Object.defineProperty(a, 'offsetParent', { value: document.body, configurable: true })
    Object.defineProperty(b, 'offsetParent', { value: document.body, configurable: true })
    document.body.append(a, b)
    return { a, b }
  }

  it('suppress makes the nav inert, and a press consumed while suppressed can NEVER edge-fire on resume', () => {
    const { a, b } = setup()
    let aClicks = 0
    a.addEventListener('click', () => aClicks++)
    let bClicks = 0
    b.addEventListener('click', () => bClicks++)

    const clock = makeClock()
    const pads: (PadLike | null)[] = [null]
    const orig = navigator.getGamepads
    ;(navigator as unknown as { getGamepads: () => (PadLike | null)[] }).getGamepads = () => pads

    let suppressed = true
    const teardown = installGamepadMenuNav(() => [a, b], {
      schedule: clock.schedule,
      cancel: clock.cancel,
      suppress: () => suppressed,
    })
    try {
      pads[0] = pad([0]) // A pressed — but this press belongs to someone else
      clock.tick()
      expect(aClicks).toBe(0)
      expect(a.style.boxShadow).toBe('') // no focus paint while suppressed
      // Suppression lifts WHILE the button is still held (the adversarial case:
      // e.g. the press that closed the other overlay is not yet released).
      suppressed = false
      clock.tick() // resync frame: baseline, paint, no action
      expect(aClicks).toBe(0)
      expect(a.style.boxShadow).not.toBe('') // cursor appears at once
      clock.tick() // still held → still no edge
      expect(aClicks).toBe(0)
      pads[0] = pad([]) // release…
      clock.tick()
      pads[0] = pad([0]) // …then a FRESH press
      clock.tick()
      expect(aClicks).toBe(1)
      expect(bClicks).toBe(0)
    } finally {
      teardown()
      ;(navigator as unknown as { getGamepads?: typeof orig }).getGamepads = orig
    }
  })

  it('clears the focus paint when suppression begins mid-flight', () => {
    const { a } = setup()
    const clock = makeClock()
    const pads: (PadLike | null)[] = [null]
    const orig = navigator.getGamepads
    ;(navigator as unknown as { getGamepads: () => (PadLike | null)[] }).getGamepads = () => pads

    let suppressed = false
    const teardown = installGamepadMenuNav(() => [a], {
      schedule: clock.schedule,
      cancel: clock.cancel,
      suppress: () => suppressed,
    })
    try {
      clock.tick()
      expect(a.style.boxShadow).not.toBe('')
      suppressed = true
      clock.tick()
      expect(a.style.boxShadow).toBe('')
    } finally {
      teardown()
      ;(navigator as unknown as { getGamepads?: typeof orig }).getGamepads = orig
    }
  })

  it("gives a control back its own shadow when the cursor leaves it, and on teardown", () => {
    const { a, b } = setup()
    const glow = 'rgb(255, 215, 106) 0px 0px 8px'
    a.style.boxShadow = glow // e.g. the wand strip's next-chip glow
    const clock = makeClock()
    const pads: (PadLike | null)[] = [null]
    const orig = navigator.getGamepads
    ;(navigator as unknown as { getGamepads: () => (PadLike | null)[] }).getGamepads = () => pads
    const teardown = installGamepadMenuNav(() => [a, b], { schedule: clock.schedule, cancel: clock.cancel })
    try {
      clock.tick()
      expect(a.style.boxShadow).toBe(FOCUS_SHADOW)
      pads[0] = pad([15]) // right → b
      clock.tick()
      expect(a.style.boxShadow).toBe(glow)
      expect(b.style.boxShadow).toBe(FOCUS_SHADOW)
      pads[0] = pad([])
      clock.tick()
      pads[0] = pad([14]) // left → back to a
      clock.tick()
      expect(a.style.boxShadow).toBe(FOCUS_SHADOW)
      expect(b.style.boxShadow).toBe('')
    } finally {
      teardown()
      ;(navigator as unknown as { getGamepads?: typeof orig }).getGamepads = orig
    }
    expect(a.style.boxShadow).toBe(glow)
  })

  // Cleo is dead and watching. The stairs load, for a moment there is no other friend
  // to watch, and the one button left on the bar is the way out. She presses A.
  it('a place of their own: what a controller presses there never reaches the cursor they share', () => {
    const { a, b } = setup()
    const clicked: string[] = []
    a.addEventListener('click', () => clicked.push('a'))
    b.addEventListener('click', () => clicked.push('b'))
    const clock = makeClock()
    const pads: (PadLike | null)[] = [pad([]), null, pad([])]
    const orig = navigator.getGamepads
    ;(navigator as unknown as { getGamepads: () => (PadLike | null)[] }).getGamepads = () => pads
    const heard: string[] = []
    let theirs = true
    const teardown = installGamepadMenuNav(() => [a, b], {
      schedule: clock.schedule,
      cancel: clock.cancel,
      own: (who, pressed) => {
        heard.push(`${who}:${Object.entries(pressed).flatMap(([k, on]) => (on ? [k] : [])).join('+')}`)
        return who === 2 && theirs
      },
    })
    const press = (who: number, ...buttons: number[]): void => {
      pads[who] = pad(buttons)
      clock.tick()
      clock.tick() // held: said once
      pads[who] = pad([])
      clock.tick()
    }
    try {
      clock.tick()
      press(2, 15)
      press(2, 0, 13)
      expect(heard).toEqual(['2:right', '2:down+confirm'])
      expect(clicked).toEqual([])
      expect(a.style.boxShadow).toBe(FOCUS_SHADOW)
      press(0, 15)
      press(0, 0)
      expect(clicked).toEqual(['b'])
      // Both in one breath: one is for the menu, one is not.
      pads[0] = pad([14])
      press(2, 0)
      pads[0] = pad([])
      clock.tick()
      expect(clicked).toEqual(['b'])
      expect(a.style.boxShadow).toBe(FOCUS_SHADOW)
      theirs = false
      press(2, 0)
      expect(clicked).toEqual(['b', 'a'])
      heard.length = 0
      for (let i = 0; i < 5; i++) clock.tick()
      expect(heard).toEqual([])
    } finally {
      teardown()
      ;(navigator as unknown as { getGamepads: typeof orig }).getGamepads = orig
    }
  })

  describe('a button that goes away for a moment', () => {
    const bar = () => {
      const { a, b } = setup()
      const c = document.createElement('button')
      document.body.appendChild(c)
      Object.defineProperty(c, 'offsetParent', { value: document.body, configurable: true })
      const clock = makeClock()
      const pads: (PadLike | null)[] = [null]
      vi.stubGlobal('navigator', { getGamepads: () => pads })
      let live = [a, b, c]
      const stop = installGamepadMenuNav(() => live, { schedule: clock.schedule, cancel: clock.cancel })
      /** What is on the bar, and what is held, for three frames. */
      const go = (now: HTMLButtonElement[], down: number[] | null = null): HTMLButtonElement | undefined => {
        // A browser takes real focus off what it no longer shows.
        if (!now.includes(document.activeElement as HTMLButtonElement)) (document.activeElement as HTMLElement).blur()
        live = now
        pads[0] = down && pad(down)
        for (let i = 0; i < 3; i++) clock.tick()
        return [a, b, c].find((el) => el.style.boxShadow !== '')
      }
      onTestFinished(() => {
        stop()
        vi.unstubAllGlobals()
      })
      return { a, b, c, go }
    }

    it.each([['a controller in hand', []], ['only thumbs', null]] as const)('takes the ring with it when it comes back: %s', (_, idle) => {
      const { a, b, c, go } = bar()
      const held = idle && [...idle]
      expect(go([a, b, c], held)).toBe(a)
      expect(go([b, c], held)).toBe(b)
      expect(go([a, b, c], held)).toBe(a)
      expect(document.activeElement).toBe(a)
      expect(go([c], held)).toBe(c)
      expect(go([b, c], held), 'b is not where the ring was left').toBe(c)
      expect(go([a, b, c], held)).toBe(a)
    })

    it('but not from a player who has moved it, pressed there or tapped elsewhere since', () => {
      const moved = bar()
      moved.go([moved.a, moved.b, moved.c], [])
      moved.go([moved.b, moved.c], [])
      expect(moved.go([moved.b, moved.c], [15])).toBe(moved.c)
      expect(moved.go([moved.a, moved.b, moved.c], [])).toBe(moved.c)

      const pressed = bar()
      pressed.go([pressed.a, pressed.b], [])
      pressed.go([pressed.b], [])
      pressed.go([pressed.b], [0])
      expect(pressed.go([pressed.a, pressed.b], [])).toBe(pressed.b)

      const tapped = bar()
      tapped.go([tapped.a, tapped.b, tapped.c])
      tapped.go([tapped.b, tapped.c])
      tapped.c.focus()
      expect(tapped.go([tapped.b, tapped.c])).toBe(tapped.c)
      expect(tapped.go([tapped.a, tapped.b, tapped.c])).toBe(tapped.c)
    })

    it('ADVERSARIAL: the press that was down while it was away does not press it on its return, and a menu closed meanwhile starts afresh', () => {
      const { a, b, go } = bar()
      const clicks: string[] = []
      a.addEventListener('click', () => clicks.push('a'))
      b.addEventListener('click', () => clicks.push('b'))
      go([a, b], [])
      go([b], [])
      go([b], [0])
      go([a, b], [0])
      expect(clicks).toEqual(['b'])

      go([a, b], [])
      expect(go([a, b], [14])).toBe(a)
      go([b], [])
      expect(go([], [])).toBeUndefined()
      b.focus()
      expect(go([a, b], []), 'the page was put up anew: real focus says where').toBe(b)
    })
  })

  // The night the crew could host online and never join: one press of A chose
  // "Play online" and, still down a frame later, "Host online game" under it.
  describe('a press belongs to the screen it began on', () => {
    const rig = (rows: () => HTMLButtonElement[], options: object = {}) => {
      const clock = makeClock()
      const pads: (PadLike | null)[] = [null]
      const orig = navigator.getGamepads
      ;(navigator as unknown as { getGamepads: () => (PadLike | null)[] }).getGamepads = () => pads
      /** Hold these buttons for that many frames; null is no pad at all. */
      const hold = (down: number[] | null, frames = 1): void => {
        pads[0] = down && pad(down)
        for (let i = 0; i < frames; i++) clock.tick()
      }
      let stop: () => void = () => {}
      const open = (): void => void (stop = installGamepadMenuNav(rows, { schedule: clock.schedule, cancel: clock.cancel, ...options }))
      const done = (): void => {
        stop()
        ;(navigator as unknown as { getGamepads?: typeof orig }).getGamepads = orig
      }
      return { hold, open, done, pads }
    }
    const counted = (b: HTMLButtonElement): (() => number) => {
      let n = 0
      b.addEventListener('click', () => n++)
      return () => n
    }

    it.each([0, 1, 2, 3, 9])('button %i held since before the menu came up presses nothing until it is let go', (btn) => {
      const { a, b } = setup()
      const clicks = counted(a)
      const { hold, open, done, pads } = rig(() => [a, b])
      try {
        pads[0] = pad([btn])
        open()
        hold([btn], 30)
        expect(clicks()).toBe(0)
        expect(document.activeElement).toBe(a) // the cursor shows all the same
        hold([])
        hold([btn], 30)
        expect(clicks()).toBe(1)
      } finally {
        done()
      }
    })

    it('nor does a held direction walk it', () => {
      const { a, b } = setup()
      const { hold, open, done } = rig(() => [a, b])
      try {
        open()
        hold([13], 10)
        expect(document.activeElement).toBe(a)
        hold([])
        hold([13], 10)
        expect(document.activeElement).toBe(b)
      } finally {
        done()
      }
    })

    it('the same for a menu that was there, with nothing on it to press until now', () => {
      const { a } = setup()
      const clicks = counted(a)
      let live: HTMLButtonElement[] = []
      const { hold, open, done } = rig(() => live)
      try {
        open()
        hold([], 5)
        hold([0]) // the last shot of a run, and then the run is over
        live = [a]
        hold([0], 10)
        expect(clicks()).toBe(0)
        hold([])
        live = []
        hold([], 3)
        hold([0], 3) // a second run, a second last shot
        live = [a]
        hold([0], 3)
        expect(clicks()).toBe(0)
        hold([])
        hold([0])
        expect(clicks()).toBe(1)
      } finally {
        done()
      }
    })

    it("a pad's first press counts, though the browser shows the pad only once it is pressed", () => {
      const { a } = setup()
      const clicks = counted(a)
      const { hold, open, done } = rig(() => [a])
      try {
        open()
        hold(null, 3)
        hold([0], 5)
        expect(clicks()).toBe(1)
      } finally {
        done()
      }
    })

    it('back works while there is nothing to confirm, once a press, and never for one held from before', () => {
      let backs = 0
      const { hold, open, done, pads } = rig(() => [], { confirmButtons: [0], back: { buttons: [1], run: () => backs++ } })
      try {
        pads[0] = pad([1])
        open()
        hold([1], 5)
        expect(backs).toBe(0)
        hold([0], 5)
        expect(backs).toBe(0)
        hold([1], 5)
        expect(backs).toBe(1)
      } finally {
        done()
      }
    })
  })

  it('a custom activate receives the focused control instead of .click()', () => {
    const { a, b } = setup()
    let clicks = 0
    b.addEventListener('click', () => clicks++)
    const clock = makeClock()
    const pads: (PadLike | null)[] = [null]
    const orig = navigator.getGamepads
    ;(navigator as unknown as { getGamepads: () => (PadLike | null)[] }).getGamepads = () => pads

    const activated: HTMLElement[] = []
    const teardown = installGamepadMenuNav(() => [a, b], {
      schedule: clock.schedule,
      cancel: clock.cancel,
      activate: (el) => activated.push(el),
    })
    try {
      clock.tick() // up, with nothing held
      pads[0] = pad([13]) // down → focus b
      clock.tick()
      pads[0] = pad([])
      clock.tick()
      pads[0] = pad([0]) // confirm
      clock.tick()
      expect(activated).toEqual([b])
      expect(clicks).toBe(0) // the default .click() was replaced, not doubled
    } finally {
      teardown()
      ;(navigator as unknown as { getGamepads?: typeof orig }).getGamepads = orig
    }
  })

  it('clicks the focused button when confirm is pressed', () => {
    const { a, b } = setup()
    let aClicks = 0
    let bClicks = 0
    a.addEventListener('click', () => aClicks++)
    b.addEventListener('click', () => bClicks++)

    const clock = makeClock()
    const pads: (PadLike | null)[] = [null]
    const orig = navigator.getGamepads
    ;(navigator as unknown as { getGamepads: () => (PadLike | null)[] }).getGamepads = () => pads

    const teardown = installGamepadMenuNav(() => [a, b], { schedule: clock.schedule, cancel: clock.cancel })
    try {
      clock.tick() // up, with nothing held
      pads[0] = pad([13]) // down → focus b
      clock.tick()
      pads[0] = pad([]) // release
      clock.tick()
      pads[0] = pad([0]) // A → confirm focused (b)
      clock.tick()
      expect(bClicks).toBe(1)
      expect(aClicks).toBe(0)
    } finally {
      teardown()
      ;(navigator as unknown as { getGamepads?: typeof orig }).getGamepads = orig
    }
  })
})
