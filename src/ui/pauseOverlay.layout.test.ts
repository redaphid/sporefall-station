// @vitest-environment happy-dom
//
// The pause menu on a short screen. How wide and how high is for a browser to say
// (e2e/pause-room.mjs); this pins what that layout stands on.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import { arm } from '../game/testkit'
import { emptyInput } from '../game/types'
import { onWidePage, WIDE_CARD_PX } from './loadoutPanel'
import { FINGER_SCROLL } from './orientation'
import { createPauseOverlay } from './pauseOverlay'

afterEach(() => {
  document.body.innerHTML = ''
})

const css = (): string => document.getElementById('sf-pause-style')!.textContent!
/** What the stylesheet says of `cls`, first outside and then inside the short-screen query. */
const rules = (cls: string): { tall: string; short: string } => {
  const [tall, short] = css().split('@container')
  const of = (part: string): string => [...part.matchAll(new RegExp(`\\.${cls}(?:,[^{]*)?\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';')
  return { tall: of(tall), short: of(short) }
}

/** A solo run, paused by whoever is holding the phone, with a much-loved gun. */
const paused = () => {
  const session = new HostSession(18, { sample: () => emptyInput() })
  arm(session.self, 'rivetDriver').mods = ['frost', 'heavy', 'shock'].map((id) => ({ id, stacks: 1 }))
  const overlay = createPauseOverlay(document.body, {
    onResume: () => {},
    onNewSeed: () => {},
    onRestart: () => {},
    onMainMenu: () => {},
    onRefresh: () => {},
    onShare: () => new Promise(() => {}),
  })
  const show = (on: boolean): void => overlay.update(on, session.renderView())
  show(true)
  const menu = document.querySelector<HTMLElement>('[data-role="pause-menu"]')!
  return { show, menu, card: menu.querySelector<HTMLElement>('.sf-pause__card')! }
}

describe('the pause menu makes room for the gun', () => {
  it('two groups to set side by side: the gun with its wand strip, the title with everything to press', () => {
    const { menu, card } = paused()
    const [gun, side] = ['gun', 'side'].map((c) => menu.querySelector<HTMLElement>(`.sf-pause__${c}`)!)
    expect(gun.contains(card)).toBe(true)
    expect(gun.querySelector('[data-role="mod-sequence"]')).not.toBeNull()
    for (const role of ['pause-title', 'pause-new-seed', 'pause-run-it-back', 'pause-main-menu', 'pause-refresh', 'refresh-status', 'share-status', 'share-url'])
      expect(side.querySelector(`[data-role="${role}"]`), role).not.toBeNull()
    expect(rules('sf-pause__side').tall).toContain('display:contents')
    expect(rules('sf-pause__inner').short).toContain('flex-direction:row')
  })

  it('lying flat with a wide page to lie on, the gun has room for its two columns', () => {
    paused()
    expect(css()).toContain(onWidePage(`.sf-pause__gun{flex-basis:${WIDE_CARD_PX}px}`))
  })

  it('goes by its own box, never the window: a turned stage is short in a tall one', () => {
    paused()
    expect(rules('sf-pause').tall).toContain('container-type:size')
    expect(css()).not.toMatch(/@media|\d(vw|vh)\b/)
  })

  it('the card takes its size from the layout, not from the run-over screen it also serves', () => {
    const { card } = paused()
    expect(card.style.width).toBe('')
    expect(card.style.maxHeight).toBe('')
    expect(rules('sf-pause__card').short).toContain('max-height:none')
  })

  it('starts below the mission chip, a boss bar and a notch included', () => {
    paused()
    for (const inset of ['--sf-safe-top', '--sf-boss-drop']) expect(rules('sf-pause__inner').tall).toContain(`var(${inset},0px)`)
  })

  it('lies over the arrows, the boss bar and the banners, and under the mission chip and the draft hand', () => {
    paused()
    const z = Number(/z-index:(\d+)/.exec(rules('sf-pause').tall)![1])
    expect(z).toBeGreaterThan(70)
    expect(z).toBeLessThan(72)
  })

  it('opens on the name of the gun, however far down the last look went', () => {
    const { show, card } = paused()
    card.scrollTop = 120
    show(true) // still the same look: it stays where the finger left it
    expect(card.scrollTop).toBe(120)
    show(false)
    show(true)
    expect(card.scrollTop).toBe(0)
  })
})

describe('what scrolls on a turned stage scrolls under a finger', () => {
  it('the rule opens both directions', () => {
    expect(FINGER_SCROLL).toMatch(/overflow:auto/)
    expect(FINGER_SCROLL).toMatch(/touch-action:pan-x pan-y/)
  })

  it('ADVERSARIAL: no scrolling box shuts one of them again', () => {
    const dirs = ['src/ui', 'src/render', 'src/input']
    const files = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => join(d, f)))
    expect(files.length).toBeGreaterThan(40)
    for (const f of files) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
      expect(code, f).not.toMatch(/overflow-x:\s*(hidden|clip)/)
      expect(code, f).not.toMatch(/touch-action:\s*pan-y/)
    }
  })
})
