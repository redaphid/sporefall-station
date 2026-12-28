// @vitest-environment happy-dom
//
// The LOAD path's behaviour, which is where the tolerance actually changes what
// a person sees:
//
//   within tolerance  -> hands over control, SILENTLY. No banner about it, no
//                        console.warn. Noise in the last bits of a double is
//                        not information, and a "diverged slightly" notice
//                        trains the viewer to ignore the message that matters.
//   beyond tolerance  -> refuses loudly, and says which tick, which field, both
//                        values, and by how much.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureState, StateRing, type StateLinkCheck, type StateLinkPayload } from '../debug/stateLink'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { deserializeWorld } from '../game/serialize'
import { runTicks } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { BUTTONS_LEFT } from '../ui/hudRoom'
import { startStateReplay } from './stateReplay'

const DRIVE: Map<number, InputCmd> = new Map([[0, { ...emptyInput(), moveX: 1, attack: true }]])

const buildMidRun = (seed: number): World => {
  const w = createWorld(seed, 1)
  const sp = w.level.spawn
  spawnPlayer(w, 0, sp.x, sp.y)
  spawnNpc(w, 'warden', sp.x + 3, sp.y)
  spawnNpc(w, 'mutant', sp.x - 3, sp.y)
  return runTicks(w, new Map([[0, { moveX: -1, attack: true }]]), 50)
}

const captureWithRewind = (seed: number): StateLinkPayload => {
  const w = buildMidRun(seed)
  const ring = new StateRing(w, 20)
  for (let i = 0; i < 50; i++) {
    tickWorld(w, new Map(DRIVE))
    ring.observe(w, DRIVE)
  }
  return JSON.parse(JSON.stringify(captureState(w, { note: 'replay' }, ring.rewind()))) as StateLinkPayload
}

/** Drive a payload's replay to completion against a world restored from its
 * rewind — exactly what main.ts's frame loop does. */
const runReplay = (payload: StateLinkPayload): { check: StateLinkCheck; banner: string; mount: HTMLElement } => {
  const mount = document.createElement('div')
  const world = deserializeWorld(payload.rewind!.world)
  let check!: StateLinkCheck
  const replay = startStateReplay(payload, () => world, mount, (c) => (check = c))
  while (replay.active) replay.step()
  const el = mount.querySelector('[data-role="state-replay-banner"]')
  return { check, banner: el?.textContent ?? '', mount }
}

afterEach(() => vi.restoreAllMocks())

describe('a replay that reconverges', () => {
  it('hands over control and says nothing about float noise', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const { check, banner } = runReplay(captureWithRewind(0xc0de))

    expect(check.ok).toBe(true)
    expect(check.difference).toBeUndefined()
    expect(banner).toContain('LIVE')
    expect(banner).not.toMatch(/DIVERG|toleran|drift/i)
    // SILENT. This is the assertion he asked for by name.
    expect(errors).not.toHaveBeenCalled()
    expect(warns).not.toHaveBeenCalled()
  })

  it('publishes the verdict for e2e and for anyone automating a bug report', () => {
    runReplay(captureWithRewind(0xb0b))
    const published = (window as unknown as { __stateReplay: { ok: boolean; world: { tick: number } } }).__stateReplay
    expect(published.ok).toBe(true)
    expect(published.world.tick).toBeGreaterThan(0)
  })
})

describe('a link from before deaths carried the killing blow', () => {
  /** Captured on the very tick a rivet drops the mutant in front of the player. */
  const onTheKill = (): StateLinkPayload => {
    const w = createWorld(0xdead, 1)
    const sp = w.level.spawn
    spawnPlayer(w, 0, sp.x, sp.y)
    const m = spawnNpc(w, 'mutant', sp.x + 0.6, sp.y)
    m.health!.hp = 1
    const swing: Map<number, InputCmd> = new Map([[0, { ...emptyInput(), aimX: 1, attack: true }]])
    const ring = new StateRing(w, 20)
    for (let i = 0; i < 60 && !w.events.some((e) => e.type === 'death'); i++) {
      tickWorld(w, swing)
      ring.observe(w, swing)
    }
    return JSON.parse(JSON.stringify(captureState(w, {}, ring.rewind()))) as StateLinkPayload
  }

  it('still plays and hands over control, its bare death read as it was written', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const payload = onTheKill()
    const death = payload.world.events.find((e) => e.type === 'death')!
    expect(death).toHaveProperty('force')
    expect(runReplay(payload).check).toMatchObject({ ok: true })
    delete (death as { dir?: number }).dir
    delete (death as { force?: number }).force
    expect(runReplay(payload).check).toMatchObject({ ok: true })
  })

  it('a new link whose blow points elsewhere is refused, naming the field', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const payload = onTheKill()
    const death = payload.world.events.find((e) => e.type === 'death') as { force?: number }
    death.force = 99
    expect(runReplay(payload).check).toMatchObject({ ok: false, difference: { path: expect.stringMatching(/^events\[\d+\]\.force$/) } })
  })
})

describe('a replay that genuinely diverges', () => {
  it('refuses, and names the tick, the field, both values and the magnitude', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const payload = captureWithRewind(0xa11ce)
    // Sabotage the RNG cursor of the world the replay STARTS from: every
    // subsequent roll comes off the wrong stream. The world still LOOKS right.
    payload.rewind!.world.rng += 1

    const { check, banner } = runReplay(payload)

    expect(check.ok).toBe(false)
    // THE TICK — recorded per-tick signatures, which the load path used to
    // throw away. The very first replayed tick already draws from the stream.
    expect(check.divergedAtTick).toBe(payload.rewind!.frames[0]!.tick)
    expect(check.reason).toMatch(/from tick \d+/)
    expect(banner).toContain('DIVERGED')
    expect(banner).toMatch(/first drifted at tick \d+/)
    expect(banner).toContain('expected')
    expect(banner).toContain('got')
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('did not reconverge'))
  })

  it('names a nudged position and how far past the tolerance it is', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const payload = captureWithRewind(0xdecaf)
    // Corrupt the CAPTURED end state instead, so the replay itself is fine and
    // the final compare is what fails — on one nameable float field.
    const e = payload.world.entities[0] as { pos: { x: number } }
    e.pos.x += 0.25

    const { check, banner } = runReplay(payload)

    expect(check.ok).toBe(false)
    expect(check.difference?.path).toBe('entities[0].pos.x')
    // No per-tick signature moved (a position drift draws no dice and spawns
    // nothing), so the tick is honestly unknown rather than guessed.
    expect(check.divergedAtTick).toBeUndefined()
    expect(banner).not.toMatch(/first drifted at tick/)
    expect(banner).toMatch(/off by 2\.50e-1/)
    expect(banner).toMatch(/tolerance 1e-10/)
  })

  it('blames build skew on the banner when the capture came from another build', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const payload = captureWithRewind(0xfeed)
    payload.meta.build = 'some-other-build'
    ;(payload.world.entities[0] as { pos: { x: number } }).pos.x += 0.25

    expect(runReplay(payload).banner).toContain('captured on build some-other-build')
  })

  it('does NOT blame build skew when the builds match', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const payload = captureWithRewind(0xbeef)
    delete payload.meta.build
    ;(payload.world.entities[0] as { pos: { x: number } }).pos.x += 0.25

    expect(runReplay(payload).banner).not.toContain('captured on build')
  })
})

describe('a still link (no run-up)', () => {
  const capturedStill = (): { payload: StateLinkPayload; world: World } => {
    const w = buildMidRun(0x5717)
    const payload = JSON.parse(JSON.stringify(captureState(w, { note: 'still' }))) as StateLinkPayload
    return { payload, world: deserializeWorld(payload.world) }
  }
  const published = () =>
    (window as unknown as { __stateReplay?: { ok: boolean; still: boolean; tick: number } }).__stateReplay

  it('publishes a green verdict flagged as a still, at once, with nothing to step', () => {
    ;(window as unknown as { __stateReplay?: unknown }).__stateReplay = undefined
    const { payload, world } = capturedStill()
    let check: StateLinkCheck | undefined
    const mount = document.createElement('div')
    const replay = startStateReplay(payload, () => world, mount, (c) => (check = c))
    expect(replay.active).toBe(false)
    expect(check).toEqual({ ok: true, rewindTicks: 0 })
    expect(published()).toMatchObject({ ok: true, still: true, tick: world.tick })
    expect(mount.textContent).toContain('captured frame')
  })

  it('is red when the loaded frame is not the captured one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { payload, world } = capturedStill()
    world.entities[0]!.pos.x += 3
    startStateReplay(payload, () => world, document.createElement('div'))
    expect(published()).toMatchObject({ ok: false, still: true })
  })

  it('a replayed link is not flagged as a still', () => {
    runReplay(captureWithRewind(0xb0b))
    expect(published()?.still).toBe(false)
  })
})

// Where the banner sits is checked in a real browser (e2e/hud-room.mjs); here,
// what it says, how long it stays, and that nothing in a note can hurt the page.
describe('the banner is a caption anyone can read', () => {
  const bannerIn = (mount: HTMLElement): HTMLElement | null => mount.querySelector('[data-role="state-replay-banner"]')
  /** A link that plays back green, carrying `note` exactly as an upload could. */
  const landed = (note: unknown): { mount: HTMLElement; el: HTMLElement } => {
    const payload = captureWithRewind(0x10e)
    ;(payload.meta as { note?: unknown }).note = note
    const { mount, check } = runReplay(payload)
    expect(check.ok).toBe(true)
    return { mount, el: bannerIn(mount)! }
  }

  it('the arrows know about it, a finger goes straight through it, and it steps aside for the knocked-down, in every state', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const running = document.createElement('div')
    const payload = captureWithRewind(0x0d11e)
    const world = deserializeWorld(payload.rewind!.world)
    startStateReplay(payload, () => world, running).step()
    const red = captureWithRewind(0xbad)
    ;(red.world.entities[0] as { pos: { x: number } }).pos.x += 0.25
    const states = { running: bannerIn(running)!, green: landed('Odile, hatch nine').el, red: bannerIn(runReplay(red).mount)! }
    expect(states.running.textContent).toContain('REPLAY')
    expect(states.red.textContent).toContain('DIVERGED')
    for (const [name, el] of Object.entries(states)) {
      expect(el.dataset.hudBox, name).toBeDefined()
      expect(el.style.pointerEvents, name).toBe('none')
      for (const child of el.querySelectorAll<HTMLElement>('*')) expect(child.style.pointerEvents, name).not.toBe('auto')
      // The run-over screen says it is up with this (screens.ts); its veil has no
      // z-index, and the pause screen sits at 60.
      const css = el.getAttribute('style')! // as written: happy-dom drops a nested calc from `top`
      for (const prop of ['top', 'max-width', 'max-height']) expect(css, name).toMatch(new RegExp(`;${prop}:[^;]*var\\(--sf-run-over, 0\\)`))
      expect(Number(el.style.zIndex), name).toBe(1)
    }
  })

  // Down, the line that says who can get you up runs under this corner, 109px from the
  // top at its highest, or 97 on the smallest phone, whose title is smaller. Whatever the
  // link has to say ends above it.
  it.each([
    [740, 360, 34],
    [568, 320, 24],
    [320, 568, 24],
  ])('knocked down at %i x %i, neither a red verdict nor a long note reaches the line about getting up', (w, h, title) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('innerWidth', w)
    vi.stubGlobal('innerHeight', h)
    const vmin = Math.min(w, h) / 100
    expect(Math.min(34, Math.max(24, 25 * vmin - 56))).toBe(title)
    const room = 57.2 + 1.2 * title
    const red = captureWithRewind(0xbad)
    ;(red.world.entities[0] as { pos: { x: number } }).pos.x += 0.25
    red.meta.build = 'W'.repeat(9000)
    /** A style as written, with the run-over screen up (1) or not (0). */
    const css = (el: Element, up: 0 | 1): string => el.getAttribute('style')!.replaceAll('var(--sf-run-over, 0)', String(up))
    const rows = (el: Element, up: 0 | 1): number => {
      const [, base, more, times] = css(el, up).match(/-webkit-line-clamp:\s*calc\((-?\d+) \+ (-?\d+) \* (\d)\)/)!
      return Number(base) + Number(more) * Number(times)
    }
    for (const el of [bannerIn(runReplay(red).mount)!, landed('log\n'.repeat(500)).el]) {
      const words = el.lastElementChild!
      expect(css(el, 1)).toContain('+ 1 * (57.2px + 1.2 * clamp(24px, calc(25vmin / var(--sf-scale, 1)) - 56px, 34px)));')
      expect(css(el, 1)).toContain('+ 1 * (var(--sf-safe-top, 0px) + 10px))')
      // The headline and these, at 15px a row, with the padding.
      const headline = el.textContent!.startsWith('▶') ? 1 : 2
      expect(4 + headline * 15 + rows(words, 1) * 15 + 4).toBeLessThanOrEqual(room)
      expect(rows(words, 0)).toBeGreaterThanOrEqual(3)
    }
    vi.unstubAllGlobals()
  })

  it.each([320, 340, 359, 360, 375, 390, 412, 720])('on a stage %i px high it starts below three rows of mods and ends on the glass', (h) => {
    const css = landed('Odile, hatch nine').el.getAttribute('style')!
    /** A length as the browser works it out: nobody down, no notch. */
    const px = (prop: string, under: number): number => {
      const sum = css.match(new RegExp(`;${prop}:calc\\((.*?)\\);`))![1]
        .replaceAll('var(--sf-run-over, 0)', '0')
        .replaceAll('var(--sf-under-hud, 196px)', String(under))
        .replaceAll(/var\(--sf-safe-\w+, 0px\)/g, '0')
        .replaceAll(/([\d.]+)%/g, (_, n) => String((n / 100) * h))
        .replaceAll(/([\d.]+)vmin/g, (_, n) => String((n / 100) * h))
        .replaceAll('var(--sf-scale, 1)', '1') // told at the size it is drawn for
        .replaceAll('calc(', '(')
        .replaceAll('px', '')
      return Function('min', 'max', 'clamp', `return ${sum}`)(Math.min, Math.max, (lo: number, x: number, hi: number) => Math.max(lo, Math.min(x, hi)))
    }
    // Under the health bar, or across, where a left-handed player's cards are.
    for (const under of [196, 208]) {
      expect(px('top', under)).toBeGreaterThanOrEqual(under)
      expect(px('max-height', under)).toBeGreaterThanOrEqual(8 + 6 * 15)
      expect(px('top', under) + px('max-height', under)).toBeLessThanOrEqual(h - 10)
    }
  })

  it('goes to the other side from the buttons, whichever that is, but not on the run-over screen', () => {
    const { el, mount } = landed('Odile, hatch nine')
    const css = [...document.head.querySelectorAll('style')].map((s) => s.textContent!).find((s) => s.includes('state-replay-banner'))!
    const [, when, what] = css.match(/^(.*) \[data-role=state-replay-banner\]\{(.*)\}$/)!
    const stage = mount
    expect(el.parentElement).toBe(stage)
    expect(stage.matches(when)).toBe(false)
    stage.toggleAttribute(BUTTONS_LEFT, true)
    expect(stage.matches(when)).toBe(true)
    stage.toggleAttribute('data-run-over', true) // there it is over the greyed health bar
    expect(stage.matches(when)).toBe(false)
    // Its own style is written on it, so this has to be louder.
    expect(what.split(';').sort()).toEqual(['--sf-under-hud:208px', 'left:auto!important', 'right:calc(var(--sf-safe-right, 0px) + 12px)!important'])
  })

  it('leaves out words where there is no room for them: "you have control" on the run-over screen, half the verdict on a short stage', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const folded = 'font-size:calc((1 - var(--sf-run-over, 0)) * 12px)'
    const green = landed(undefined).el
    expect(green.textContent).toBe('▶ LIVE — you have control')
    expect(green.querySelector('span')!.textContent).toBe(' — you have control')
    expect(green.querySelector('span')!.getAttribute('style')).toBe(folded)
    const red = captureWithRewind(0xbad)
    ;(red.world.entities[0] as { pos: { x: number } }).pos.x += 0.25
    try {
      vi.stubGlobal('innerWidth', 568)
      vi.stubGlobal('innerHeight', 320)
      expect(bannerIn(runReplay(red).mount)!.textContent).toMatch(/^⚠ REPLAY DIVERGED\n/)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a red verdict gives the likely cause first, so it is never what gets cut', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const payload = captureWithRewind(0xfeed)
    payload.rewind!.world.rng += 1
    payload.meta.build = '1241+'
    const el = bannerIn(runReplay(payload).mount)!
    const [cause, tick, field] = el.lastElementChild!.textContent!.split('\n')
    expect(cause).toMatch(/^captured on build 1241\+, you are on .+ — likely the cause$/)
    expect(tick).toMatch(/^first drifted at tick \d+$/)
    expect(field).toMatch(/^first difference: /)
    // The headline's second half folds away on the run-over screen, and only there.
    const aside = el.querySelector('span')!
    expect(el.textContent).toMatch(/^⚠ REPLAY DIVERGED — this link does not reproduce the sender's state\n/)
    expect(aside.textContent).toBe(" — this link does not reproduce the sender's state")
    expect(aside.getAttribute('style')).toContain('calc((1 - var(--sf-run-over, 0)) * 12px)')
  })

  it('stays five seconds for a note, three for none, then leaves the page', () => {
    vi.useFakeTimers()
    try {
      const noted = landed('soaked mutant: the first fire round only steams it dry, the next one lights it')
      vi.advanceTimersByTime(4500)
      expect(noted.el.style.opacity).toBe('1')
      vi.advanceTimersByTime(1000)
      expect(bannerIn(noted.mount)).toBeNull()

      const bare = landed(undefined)
      vi.advanceTimersByTime(2100)
      expect(bare.el.style.opacity).toBe('1')
      vi.advanceTimersByTime(900)
      expect(bannerIn(bare.mount)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a red verdict never leaves on its own', () => {
    vi.useFakeTimers()
    try {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const payload = captureWithRewind(0xbad)
      ;(payload.world.entities[0] as { pos: { x: number } }).pos.x += 0.25
      const { mount } = runReplay(payload)
      vi.advanceTimersByTime(600_000)
      expect(bannerIn(mount)!.style.opacity).toBe('1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps its words: the headline, a line break, the note in quotes', () => {
    expect(landed('the tide comes in').el.textContent).toBe('▶ LIVE — you have control\n"the tide comes in"')
  })

  it.each([
    ['none', undefined],
    ['null', null],
    ['empty', ''],
    ['only spaces and line breaks', ' \n\t \r\n '],
    ['a number', 404],
    ['an object', { toString: 'gotcha' }],
    ['a list', ['a', 'b']],
  ])('a note that is not words (%s) shows no empty quotes and does not throw', (_, note) => {
    expect(landed(note).el.textContent).toBe('▶ LIVE — you have control')
  })

  it('markup in a note is text, not markup', () => {
    const { el } = landed('<img src=x onerror="window.sunk=1"><b>bold</b>')
    expect(el.querySelector('img, b')).toBeNull()
    expect(el.textContent).toContain('<img src=x')
  })

  it('a note of five hundred lines, or one endless word, still wraps inside the box', () => {
    const tall = landed(Array.from({ length: 500 }, (_, i) => `log ${i}`).join('\n')).el
    expect(tall.textContent!.split('\n')).toHaveLength(2) // headline, note
    for (const el of [tall, landed('A'.repeat(20_000)).el]) {
      expect(el.style.maxWidth).not.toBe('')
      expect(el.style.maxHeight).not.toBe('')
      expect(el.style.overflow).toBe('hidden')
      expect(el.style.whiteSpace).not.toMatch(/pre|nowrap/)
      expect(el.style.overflowWrap).toBe('anywhere')
    }
  })

  it('a still says so, with the same note rules', () => {
    const w = buildMidRun(0x5717)
    const payload = JSON.parse(JSON.stringify(captureState(w, { note: '  ' }))) as StateLinkPayload
    const mount = document.createElement('div')
    startStateReplay(payload, () => deserializeWorld(payload.world), mount)
    expect(mount.textContent).toBe('▶ LIVE — captured frame')
  })
})
