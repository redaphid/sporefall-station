// @vitest-environment happy-dom
// The start-menu Settings entry: opens the settings panel OVER the menu
// without resolving the mode promise, and hands the panel the pad (the menu's
// own navigator suppression is exercised in gamepadMenu.test.ts).

import { describe, expect, it, vi } from 'vitest'
import { createLobbyUi, FULL_HOUSE, pickHosting, pickMode, showJoinUnsupported, type SettingsControl } from './menu'
import { JOIN_UNSUPPORTED } from '../app/joinTransport'
import { MAX_PLAYERS } from '../net/types'

const mount = (): HTMLElement => {
  document.body.innerHTML = ''
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
/** A press that starts something is answered first (heard.ts). */
const answered = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r)))
}

const fakeSettings = (): SettingsControl & { open: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } => {
  let open = false
  const s = {
    open: vi.fn(() => {
      open = true
    }),
    close: vi.fn(() => {
      open = false
    }),
    isOpen: () => open,
  }
  return s
}

const menuButtons = (root: HTMLElement): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('button'))

// "What is this?" said whoever was handed the phone. "2497," said the phone.
describe('pickMode — what this is', () => {
  it('says its name, with the build beside it, in one line under the buttons', () => {
    const root = mount()
    void pickMode(root, undefined, fakeSettings())
    const name = root.querySelector('.sf-start__name')!
    const ver = name.querySelector('.sf-start__ver')!
    expect(name.textContent).toBe(`Sporefall Station ${ver.textContent}`)
    expect(ver.textContent).toMatch(/\d/)
    expect(name.previousElementSibling).toBe(menuButtons(root)[0].parentElement)
  })
})

describe('pickMode — the Settings entry', () => {
  it('without a settings control there are exactly the four mode buttons and Test scenarios (no dead entry)', () => {
    const root = mount()
    void pickMode(root)
    expect(menuButtons(root)).toHaveLength(5)
    expect(root.querySelector('[data-role="menu-settings"]')).toBeNull()
  })

  it('with a settings control a Settings entry appears too', () => {
    const root = mount()
    void pickMode(root, undefined, fakeSettings())
    const btns = menuButtons(root)
    expect(btns).toHaveLength(6)
    expect(root.querySelector('[data-role="menu-settings"]')?.textContent).toContain('Settings')
  })

  it('clicking Settings opens the panel and does NOT resolve the mode or remove the menu', async () => {
    const root = mount()
    const settings = fakeSettings()
    let resolved: string | null = null
    void pickMode(root, undefined, settings).then((m) => (resolved = m))
    root.querySelector<HTMLButtonElement>('[data-role="menu-settings"]')!.click()
    await flush()
    expect(settings.open).toHaveBeenCalledTimes(1)
    expect(resolved).toBeNull()
    expect(root.querySelector('[data-role="menu-settings"]')).not.toBeNull() // menu still up
  })

  it('picking a mode resolves, removes the menu, and CLOSES a still-open settings panel', async () => {
    const root = mount()
    const settings = fakeSettings()
    const onPick = vi.fn()
    let resolved: string | null = null
    void pickMode(root, onPick, settings).then((m) => (resolved = m))
    root.querySelector<HTMLButtonElement>('[data-role="menu-settings"]')!.click()
    expect(settings.isOpen()).toBe(true)
    menuButtons(root)[0]!.click() // Solo run
    await answered()
    expect(resolved).toBe('solo')
    expect(onPick).toHaveBeenCalledWith('solo')
    expect(settings.close).toHaveBeenCalled()
    expect(root.querySelector('button')).toBeNull() // overlay gone
  })
})

describe('pickMode in a browser', () => {
  const host = (browser?: boolean): string => {
    const root = mount()
    void pickMode(root, undefined, undefined, { browser })
    return menuButtons(root).find((b) => b.textContent!.startsWith('Host co-op'))!.textContent!
  }

  it('says before the tap who can host nearby, and the app as it was', () => {
    expect(host(true)).toBe('Host co-op Nearby, from the Android app')
    expect(host(false)).toBe('Host co-op Nearby players join over Bluetooth')
    expect(host()).toBe(host(false))
  })
})

describe('pickHosting', () => {
  const ask = (tabs?: boolean): { root: HTMLElement; labels: string[]; tap: (label: string) => void; how: Promise<unknown> } => {
    const root = mount()
    const how = pickHosting(root, tabs === undefined ? undefined : { tabs })
    const all = [...root.querySelectorAll('button')]
    return { root, how, labels: all.map((b) => b.textContent!), tap: (label) => all.find((b) => b.textContent === label)!.click() }
  }

  it.each([
    ['Host online game', 'online'],
    ['Back to menu', null],
    ['Another tab in this browser', 'tabs'],
  ])('%s', async (label, means) => {
    const { root, tap, how } = ask(true)
    tap(label)
    expect(await how).toBe(means)
    expect(root.childElementCount).toBe(0)
  })

  it('says why, and what works, which is the first to hand', () => {
    const { root, labels } = ask()
    expect(root.textContent).toContain("A browser can't host over Bluetooth")
    expect(root.textContent).toContain('the Android app')
    expect(root.textContent).not.toContain('Waiting for players')
    expect(labels).toEqual(['Host online game', 'Back to menu'])
  })
})

describe('pickMode, on a phone that was hosting', () => {
  const LINE = 'Room DAKY, floor 3, with Bram'

  it('the way back comes first, says where to, and is the one that lights up', async () => {
    const root = mount()
    const onPick = vi.fn()
    let picked: string | null = null
    void pickMode(root, onPick, undefined, { wayBack: LINE }).then((m) => (picked = m))
    const [first, second] = menuButtons(root)
    expect(first!.textContent).toBe(`Back to your game ${LINE}`)
    expect(first!.classList).toContain('sf-start__btn--back')
    expect(second!.textContent).toContain('Solo run')
    expect(second!.classList).not.toContain('sf-start__btn--back')
    first!.click()
    await answered()
    expect(picked).toBe('back')
    expect(onPick).toHaveBeenCalledWith('host') // a gesture like any other: full screen
    expect(root.querySelector('button')).toBeNull()
  })

  it('without a run to go back to there is no such button', () => {
    const root = mount()
    void pickMode(root, undefined, undefined, { wayBack: undefined })
    expect(menuButtons(root)).toHaveLength(5)
    expect(root.textContent).not.toContain('Back to your game')
  })

  it('a friend may be called anything, and it stays a name', () => {
    const root = mount()
    const name = 'Room DAKY, floor 1, with <img src=x onerror=alert(1)>'
    void pickMode(root, undefined, undefined, { wayBack: name })
    expect(root.querySelector('img')).toBeNull()
    expect(menuButtons(root)[0]!.textContent).toContain(name)
  })
})

describe('pickMode, on a phone with a run of its own', () => {
  const RUN = ['Back to your solo run', 'Floor 4, 5 cards, yesterday'] as const

  it('names it where "Solo run" was, lights it up, and is the same button', async () => {
    const root = mount()
    const onPick = vi.fn()
    let picked: string | null = null
    void pickMode(root, onPick, undefined, { ownRun: RUN }).then((m) => (picked = m))
    const all = menuButtons(root)
    expect(all).toHaveLength(5) // the menu keeps its shape
    expect(all[0]!.textContent).toBe(RUN.join(' '))
    expect(all.map((b) => b.classList.contains('sf-start__btn--back'))).toEqual([true, false, false, false, false])
    expect(all[0]!.classList).not.toContain('sf-start__btn--room') // half a row, as ever
    expect(root.textContent).not.toContain('Just you vs the spores')
    all[0]!.click()
    await answered()
    expect(picked).toBe('solo')
    expect(onPick).toHaveBeenCalledWith('solo')
  })

  it('beside a room they were hosting, each says which it is', () => {
    const root = mount()
    void pickMode(root, undefined, undefined, { ownRun: RUN, wayBack: 'Room DAKY, floor 3, with Bram' })
    expect(menuButtons(root).slice(0, 2).map((b) => b.textContent)).toEqual([
      'Back to your game Room DAKY, floor 3, with Bram',
      RUN.join(' '),
    ])
    expect(menuButtons(root).slice(0, 2).map((b) => b.classList.contains('sf-start__btn--room'))).toEqual([true, false])
  })

  it('without one it is "Solo run", unlit', () => {
    const root = mount()
    void pickMode(root, undefined, undefined, { ownRun: undefined })
    expect(menuButtons(root)[0]!.textContent).toBe('Solo run Just you vs the spores')
    expect(root.querySelector('.sf-start__btn--back')).toBeNull()
  })
})

// Layout contract for phones (the visual proof is e2e/start-menu-fit.mjs, which
// measures real boxes at phone viewports). These pin the pieces that proof
// depends on, so a refactor back to a fixed, viewport-queried column fails here.
describe('pickMode — fits a phone', () => {
  const css = (): string => document.getElementById('sf-start-menu-style')?.textContent ?? ''

  it('the overlay is the size container, scrolls instead of clipping, and holds every button', () => {
    const root = mount()
    void pickMode(root, undefined, fakeSettings())
    const overlay = root.querySelector<HTMLElement>('[data-role="start-menu"]')!
    expect(overlay).not.toBeNull()
    expect(overlay.classList.contains('sf-start')).toBe(true)
    expect(Array.from(overlay.querySelectorAll('button'))).toHaveLength(6)
    expect(css()).toMatch(/\.sf-start\{[^}]*container-type:size/)
    expect(css()).toMatch(/\.sf-start\{[^}]*overflow:auto/)
    // Centring must not be on the scroller itself: a centred flex overflow is
    // unreachable at the top. The min-height:100% child centres instead.
    expect(css()).not.toMatch(/\.sf-start\{[^}]*justify-content/)
    expect(css()).toMatch(/\.sf-start__inner\{[^}]*min-height:100%/)
  })

  it('queries the CONTAINER, never the viewport (the stage is rotated on portrait phones)', () => {
    void pickMode(mount())
    expect(css()).toContain('@container')
    expect(css()).not.toContain('@media')
    expect(css()).not.toMatch(/\d(vw|vh)\b/)
  })

  it('respects every stage-space safe-area inset and keeps buttons >= 44px', () => {
    void pickMode(mount())
    for (const edge of ['top', 'right', 'bottom', 'left']) expect(css()).toContain(`var(--sf-safe-${edge},0px)`)
    const minH = /\.sf-start__btn\{[^}]*min-height:(\d+)px/.exec(css())
    expect(Number(minH?.[1])).toBeGreaterThanOrEqual(44)
    expect(css()).toMatch(/\.sf-start__btn\{[^}]*font:600 clamp\(/)
  })

  it('installs the stylesheet once however many times the menu is shown', () => {
    void pickMode(mount())
    void pickMode(mount())
    expect(document.querySelectorAll('#sf-start-menu-style')).toHaveLength(1)
  })
})

describe('pickMode: how deep this phone has been', () => {
  const line = (saved?: string): string | null | undefined => {
    localStorage.clear()
    if (saved) localStorage.setItem('sporefall.deepest', saved)
    const root = mount()
    void pickMode(root)
    return root.querySelector('[data-role="deepest"]')?.textContent
  }

  it('says it, and says nothing before there is anything to say', () => {
    expect(line('{"v":1,"floor":8}')).toBe('Your deepest: floor 8')
    expect(line()).toBeUndefined()
    expect(line('{"v":1,"floor":1}')).toBeUndefined()
    expect(line('floor 8')).toBeUndefined()
  })
})

describe('showJoinUnsupported: a device that cannot join says so', () => {
  it('shows the reason in words instead of an empty lobby', () => {
    const root = mount()
    showJoinUnsupported(root, JOIN_UNSUPPORTED['apple-mobile'], () => {})
    const screen = root.querySelector<HTMLElement>('[data-role="join-unsupported"]')!
    expect(screen).not.toBeNull()
    expect(screen.textContent).toContain(JOIN_UNSUPPORTED['apple-mobile'].title)
    expect(screen.textContent).toContain(JOIN_UNSUPPORTED['apple-mobile'].detail)
    expect(screen.textContent).not.toMatch(/Looking for a host|LOBBY/)
  })

  it('offers exactly one way out, Back to menu, which calls onBack', () => {
    const root = mount()
    const onBack = vi.fn()
    showJoinUnsupported(root, JOIN_UNSUPPORTED['no-adapter'], onBack)
    const buttons = menuButtons(root)
    expect(buttons.map((b) => b.textContent)).toEqual(['Back to menu'])
    buttons[0]!.click()
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('treats the copy as text, never markup', () => {
    const root = mount()
    showJoinUnsupported(root, { title: '<b>x</b>', detail: '<img src=x onerror=alert(1)>' }, () => {})
    expect(root.querySelector('img')).toBeNull()
    expect(root.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('the lobby', () => {
  const crew = (n: number) => Array.from({ length: n }, (_, slot) => ({ slot, name: `Hand ${slot + 1}` }))
  const lobby = (isHost: boolean) => {
    const root = mount()
    const ui = createLobbyUi(root, isHost)
    return { ui, says: () => root.querySelector('#status')!.textContent }
  }

  it('waits for players until there is nobody left to wait for, and again when one leaves', () => {
    const { ui, says } = lobby(true)
    ui.setPlayers(crew(1))
    ui.setStatus('Waiting for players…')
    for (let n = 1; n < MAX_PLAYERS; n++) {
      ui.setPlayers(crew(n))
      expect(says(), `${n} here`).toBe('Waiting for players…')
    }
    ui.setPlayers(crew(MAX_PLAYERS))
    expect(says()).toBe(FULL_HOUSE)
    ui.setPlayers(crew(MAX_PLAYERS - 1))
    expect(says()).toBe('Waiting for players…')
  })

  it('sends nobody to a full house, nor before there is a code, and Start stays where it is', () => {
    const root = mount()
    const ui = createLobbyUi(root, true, undefined, () => Promise.resolve('Sent'))
    const there = (): boolean => {
      const b = root.querySelector<HTMLElement>('[data-role="send-code"]')!
      return b.style.display !== 'none' && b.parentElement!.style.display !== 'none'
    }
    expect(there()).toBe(false)
    ui.setPlayers(crew(MAX_PLAYERS)) // a crew that took its seats before the code came
    ui.setRoomCode('K7QX')
    expect(there()).toBe(false)
    ui.setPlayers(crew(MAX_PLAYERS - 1))
    expect(there()).toBe(true)
    ui.setPlayers(crew(MAX_PLAYERS))
    expect(there()).toBe(false)
    expect(root.querySelector<HTMLElement>('#room-code')!.parentElement!.style.minHeight).toBe('44px')
  })

  it('a line that comes while the room is full waits its turn', () => {
    const { ui, says } = lobby(true)
    ui.setPlayers(crew(MAX_PLAYERS))
    ui.setStatus('Friends join with this code from Play online')
    expect(says()).toBe(FULL_HOUSE)
    ui.setPlayers(crew(2))
    expect(says()).toBe('Friends join with this code from Play online')
  })

  it('trouble is told to a full room too', () => {
    const { ui, says } = lobby(true)
    ui.setPlayers(crew(MAX_PLAYERS))
    void ui.offerBack('The radio is off')
    expect(says()).toBe('The radio is off')
  })

  it('a friend in a full room is still waiting for the host', () => {
    const { ui, says } = lobby(false)
    ui.setStatus('Connected — waiting for host to start')
    ui.setPlayers(crew(MAX_PLAYERS))
    expect(says()).toBe('Connected — waiting for host to start')
  })
})
