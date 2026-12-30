import { APP_VERSION, otaBundleVersion } from '../app/version'
import { deepestLine, loadDeepest } from './deepest'
import { MAX_PLAYERS } from '../net/types'
import { playerColor, playerLabel } from '../render/playerIdentity'
import { markUiChrome, widenTap } from './chrome'
import { BACK_LABEL, createPage, padOnPage, pageButton, pageDiv } from './fullPage'
import { formatReleaseNotes } from './releaseNotes'
import { installGamepadMenuNav } from './gamepadMenu'
import { answerPress } from './heard'
import { FINGER_SCROLL, onStage } from './orientation'
import { askName, type Naming } from './nameTag'
import { SEND_LABEL, sendsIt } from './passOn'
import { openTestScenarios } from './testScenarios'
import { say } from './say'
import { dayOf, todayLine } from './today'
import { createTwoPressGroup } from './twoPress'

export type GameMode = 'solo' | 'host' | 'join' | 'online'

/** The settings panel, as the start menu drives it (renderer.settingsUi):
 * `open` shows it with controller navigation armed; `isOpen` lets the menu's
 * own navigator stand down while the panel owns the pad. */
export interface SettingsControl {
  open(): void
  close(): void
  isOpen(): boolean
}

/**
 * Start-menu layout. A stylesheet rather than inline styles because it needs
 * container queries, which inline styles cannot express.
 *
 * WHY CONTAINER QUERIES, NOT MEDIA QUERIES: on a phone held in portrait the
 * whole stage is rotated to landscape (orientation.ts), so a 360x640 viewport
 * lays this menu out in a 640x360 box. A media query would read the VIEWPORT
 * (tall) and pick the tall layout for a short box. The overlay is the size
 * container, so `cqh`/`@container` always see the box the player actually sees.
 *
 * The old menu was a fixed ~450px centred column; in a ~360px landscape box it
 * overflowed at BOTH ends, and a centred flex overflow at the top can never be
 * scrolled back, so "Solo run" was simply gone. Now:
 *   • sizes scale with box height (clamp + cqh), buttons never under 48px;
 *   • a short, wide box puts the buttons in a 2x2 grid, narrow enough to leave
 *     the corner to the gear (settingsPanel.ts) and its wider tap;
 *   • padding respects the stage-space safe-area insets (--sf-safe-*,
 *     orientation.ts), so a notch on either physical edge is honoured;
 *   • if it STILL doesn't fit (tiny box, huge font setting) the overlay scrolls,
 *     and the centring is done with `margin:auto` on a min-height:100% child so
 *     overflow always extends downwards, never off the unreachable top.
 * Covered by e2e/start-menu-fit.mjs across phone viewports + desktop.
 */
const START_MENU_CSS = `
.sf-start{position:absolute;inset:0;container-type:size;${FINGER_SCROLL};
  overscroll-behavior:contain;pointer-events:auto;background:#0b0b12;color:#eee;font:16px system-ui}
.sf-start__inner{box-sizing:border-box;min-height:100%;display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:clamp(4px,1.6cqh,8px);
  padding:max(clamp(8px,3cqh,20px),var(--sf-safe-top,0px)) max(16px,var(--sf-safe-right,0px))
    max(clamp(8px,3cqh,20px),var(--sf-safe-bottom,0px)) max(16px,var(--sf-safe-left,0px))}
.sf-start__buttons{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(6px,2cqh,10px);width:min(320px,100%)}
.sf-start__btn{box-sizing:border-box;width:100%;min-height:48px;margin:0;text-align:left;cursor:pointer;
  font:600 clamp(15px,4.4cqh,17px)/1.2 system-ui;padding:clamp(7px,2.6cqh,14px) clamp(12px,3cqw,18px);
  border-radius:10px;border:2px solid #ffffff2e;background:#ffffff10;color:#eee;touch-action:manipulation}
.sf-start__btn--back{border-color:#7fd17f;background:#7fd17f24}
.sf-start__btn--room{grid-column:1/-1}
.sf-start__blurb{display:block;opacity:.6;font-weight:400;font-size:clamp(11px,3.4cqh,13px)}
.sf-start__name{margin-top:clamp(4px,4.5cqh,26px);font:800 clamp(16px,5.5cqh,22px) system-ui;letter-spacing:1px;
  text-align:center;overflow-wrap:anywhere}
.sf-start__ver{margin-left:.35em;color:#7fd17f}
.sf-start__deepest{font:600 clamp(12px,3.6cqh,14px)/1.35 system-ui;color:#ffd76a;text-align:center}
.sf-start__notes{display:flex;flex-direction:column;align-items:center;gap:2px;max-width:min(320px,100%);
  font:400 clamp(11px,3.2cqh,12px)/1.35 system-ui;color:#ffffff80;text-align:center}
@container (max-height:560px) and (min-width:480px){
  .sf-start__buttons{grid-template-columns:repeat(2,minmax(0,1fr));width:min(520px,100% - 68px)}
  .sf-start__notes{max-width:min(520px,100%)}
}
/* Four rows of buttons on a low phone: the latest news only, and none of it cut in two. */
@container (max-height:400px) and (min-width:480px){
  .sf-start__notes>:nth-child(n+2){display:none}
}
`

const START_MENU_STYLE_ID = 'sf-start-menu-style'

const installStartMenuStyle = (): void => {
  if (document.getElementById(START_MENU_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = START_MENU_STYLE_ID
  style.textContent = START_MENU_CSS
  document.head.appendChild(style)
}

/** Solo / Host / Join picker shown at boot. `onPick` fires SYNCHRONOUSLY inside
 * the button's click handler (before resolve) so the caller can run gesture-only
 * browser APIs — e.g. requesting fullscreen — while the user activation is live.
 * `settings` adds a fourth entry that opens the settings panel OVER the menu
 * (never resolving the promise) — the controller-only player's route to button
 * remapping; while the panel is open, the menu's pad navigation is suppressed
 * so exactly one navigator reacts. */
export const pickMode = (
  mount: HTMLElement,
  onPick?: (mode: GameMode) => void,
  settings?: SettingsControl,
  /** `openScenarios`: open the Test scenarios page at once (back from one).
   * `wayBack`: this phone was hosting a run that can be taken up again.
   * `ownRun`: and this one they were in by themselves.
   * `onToday`: offer the day's station (today.ts), and hear which day they took.
   * `turn`: a friend has sent them a station (yourTurn.ts). It stands in that one's place,
   * and before a new run, for it is what they came for.
   * `notice`: for whoever came by a link that leads nowhere, said where their mark is.
   * `browser`: no page can host over Bluetooth, only the app can. */
  opts: { browser?: boolean; openScenarios?: boolean; wayBack?: string; ownRun?: readonly [name: string, line: string]; onToday?: (day: string) => void; turn?: string; notice?: string } = {},
): Promise<GameMode | 'back' | 'today'> =>
  new Promise((resolve) => {
    installStartMenuStyle()
    const overlay = document.createElement('div')
    markUiChrome(overlay) // press-exempt UI chrome (chrome.ts)
    overlay.className = 'sf-start'
    overlay.dataset.role = 'start-menu'
    const inner = document.createElement('div')
    inner.className = 'sf-start__inner'
    const buttonsBox = document.createElement('div')
    buttonsBox.className = 'sf-start__buttons'
    inner.appendChild(buttonsBox)
    overlay.appendChild(inner)
    type Pick = GameMode | 'back' | 'today'
    const options: [Pick, string, string][] = [
      opts.ownRun ? ['solo', ...opts.ownRun] : ['solo', 'Solo run', 'Just you vs the spores'],
      ...(opts.onToday ? [['today', opts.turn ? 'Your turn' : "Today's station", ''] satisfies [Pick, string, string]] : []),
      ['host', 'Host co-op', opts.browser ? 'Nearby, from the Android app' : 'Nearby players join over Bluetooth'],
      ['join', 'Join co-op', 'Find a nearby host'],
      ['online', 'Play online', 'Host or join with a room code'],
    ]
    const navButtons: HTMLButtonElement[] = []
    let stopNav: () => void = () => {}
    const menuButton = (html: string): HTMLButtonElement => {
      const b = document.createElement('button')
      b.className = 'sf-start__btn'
      b.innerHTML = html
      navButtons.push(b)
      buttonsBox.appendChild(b)
      return b
    }
    const blurbed = (label: string, blurb: string): string =>
      `${label} <span class="sf-start__blurb">${blurb}</span>`
    /** The day on the button is the day they get, also while the clock strikes twelve. A
     * run that is kept would go for it, so then it asks. Returns whether a press is the
     * one that counts. */
    const offerToday = (b: HTMLButtonElement): (() => boolean) => {
      const line = b.lastElementChild as HTMLElement
      let day = ''
      let armed = false
      const paint = (): void => {
        armed = false
        day = dayOf(Date.now())
        say(line, opts.turn ?? todayLine(day))
      }
      paint()
      const clock = setInterval(paint, 5000)
      b.addEventListener('blur', paint)
      return () => {
        if (opts.ownRun && !armed) {
          armed = true
          say(line, 'Your kept run goes. Press again')
          return false
        }
        clearInterval(clock)
        opts.onToday!(day)
        return true
      }
    }
    if (opts.turn && !opts.ownRun) options.unshift(...options.splice(1, 1))
    if (opts.wayBack) options.unshift(['back', 'Back to your game', ''])
    for (const [mode, label, blurb] of options) {
      const b = menuButton(blurbed(label, blurb))
      if (mode === 'back') {
        // Friends type their own names, so this is text and no markup.
        b.lastElementChild!.textContent = opts.wayBack!
        b.classList.add('sf-start__btn--room')
      }
      if (mode === 'back' || (mode === 'solo' && opts.ownRun) || (mode === 'today' && opts.turn)) b.classList.add('sf-start__btn--back')
      const spent = mode === 'today' && offerToday(b)
      b.addEventListener('click', () => {
        if (spent && !spent()) return
        stopNav()
        settings?.close() // never carry the panel (and its navigator) into the lobby
        onPick?.(mode === 'back' ? 'host' : mode === 'today' ? 'solo' : mode) // gesture-live: fullscreen request happens here
        answerPress(() => {
          overlay.remove()
          resolve(mode)
        })
      })
    }
    if (settings) {
      // Opens the panel over the menu; deliberately does NOT resolve the mode
      // promise — closing the panel lands the player back on this menu.
      const b = menuButton(blurbed('Settings', 'Controls, theme, effects'))
      b.dataset.role = 'menu-settings'
      b.addEventListener('click', () => settings.open())
    }
    // Test scenarios: a page of playable moments over the menu. Every player
    // sees it (no ?debug): the owner tests on his phone. Like Settings it does
    // not resolve the mode; Back lands on this menu again.
    let scenariosOpen = false
    const scenariosBtn = menuButton(blurbed('Test scenarios', 'Jump straight into new stuff'))
    scenariosBtn.dataset.role = 'menu-test-scenarios'
    const showScenarios = (): void => {
      if (scenariosOpen) return
      scenariosOpen = true
      openTestScenarios(overlay, {
        onClose: () => {
          scenariosOpen = false
          if (location.hash) history.replaceState(history.state, '', location.pathname + location.search)
          scenariosBtn.focus()
        },
      })
    }
    scenariosBtn.addEventListener('click', showScenarios)
    // Controller support: a gamepad-only player can move focus + confirm here.
    // Suppressed while the settings panel is open — the panel runs its own
    // navigator, and two live navigators would both react to every press.
    let used = false
    stopNav = installGamepadMenuNav(() => navButtons, {
      suppress: () => {
        const away = scenariosOpen || (settings?.isOpen() ?? false)
        used ||= away
        return away
      },
      // Out of a run and still pressing: that starts no other one.
      uninvited: () => !used,
    })
    // What this is, for whoever was handed the phone, and big beside it which build is
    // on it (esp. after an OTA update). One line, so the buttons stay where they are.
    const name = document.createElement('div')
    name.className = 'sf-start__name'
    const ver = document.createElement('span')
    ver.className = 'sf-start__ver'
    ver.textContent = APP_VERSION
    name.append('Sporefall Station ', ver)
    inner.appendChild(name)
    void otaBundleVersion().then((b) => {
      if (b && b !== APP_VERSION) ver.textContent = `${APP_VERSION} · ota ${b}`
    })
    // Brief, player-facing "what's new" notes directly under the version number.
    // Small and muted so it reads as supporting text, not a headline. Source of
    // truth + formatting live in releaseNotes.ts (curated per merge to `main`).
    const deepest = opts.notice ?? deepestLine(loadDeepest())
    if (deepest) {
      const mark = document.createElement('div')
      mark.className = 'sf-start__deepest'
      mark.dataset.role = 'deepest'
      mark.textContent = deepest
      inner.appendChild(mark)
    }
    const notes = formatReleaseNotes()
    if (notes.length > 0) {
      const notesBox = document.createElement('div')
      notesBox.className = 'sf-start__notes'
      // The top one says what it is: "Dare a friend to beat your floor" is no order.
      for (const [i, line] of notes.entries()) {
        const row = document.createElement('div')
        row.textContent = i === 0 ? `New: ${line}` : line
        notesBox.appendChild(row)
      }
      inner.appendChild(notesBox)
    }
    mount.appendChild(overlay)
    if (opts.openScenarios) showScenarios()
  })

export type JoinTransportChoice = 'ble' | 'tabs'

/**
 * Desktop-browser join: Bluetooth (phone host) vs same-computer tabs (dev).
 * The Bluetooth button invokes `requestBleDevice` directly inside its click
 * handler because Chrome's requestDevice needs a user gesture; a cancelled
 * chooser keeps the picker open so the player can retry or fall back to tabs.
 */
export const pickJoinTransport = (
  mount: HTMLElement,
  requestBleDevice: () => Promise<void>,
  onLeave: () => void,
): Promise<JoinTransportChoice> =>
  new Promise((resolve) => {
    const { page: overlay, column } = createPage('join-via')
    const statusEl = pageDiv('text')
    statusEl.style.minHeight = '1.2em'
    column.append(pageDiv('title', 'JOIN VIA'), statusEl)
    const buttons: HTMLButtonElement[] = []
    const addButton = (label: string, blurb: string, onClick: () => void): void => {
      const b = document.createElement('button')
      b.style.cssText =
        'font:600 17px system-ui;padding:14px 18px;border-radius:10px;border:2px solid #ffffff2e;' +
        `background:#ffffff10;color:#eee;cursor:pointer;width:min(320px,${onStage('80vw')});text-align:left`
      b.innerHTML = `${label} <span style="opacity:.6;font-weight:400;font-size:13px"><br>${blurb}</span>`
      b.addEventListener('click', onClick)
      buttons.push(b)
      column.append(b)
    }
    let stopNav: () => void = () => {}
    addButton('Bluetooth (phone host)', 'Pick a nearby phone hosting a game', () => {
      statusEl.textContent = 'Opening Bluetooth chooser…'
      for (const b of buttons) b.disabled = true
      // Called directly in the click handler: Chrome requires a user gesture.
      requestBleDevice().then(
        () => {
          stopNav()
          overlay.remove()
          resolve('ble')
        },
        (err: unknown) => {
          for (const b of buttons) b.disabled = false
          const cancelled = err instanceof Error && err.name === 'NotFoundError'
          statusEl.textContent = cancelled ? 'No device picked — try again' : `Bluetooth error: ${String(err)}`
        },
      )
    })
    addButton('Same-computer tabs (dev)', 'Join a host tab in this browser', () => {
      stopNav()
      overlay.remove()
      resolve('tabs')
    })
    const actions = pageDiv('actions')
    const back = pageButton(BACK_LABEL, onLeave)
    actions.append(back)
    column.append(actions)
    buttons.push(back)
    stopNav = installGamepadMenuNav(() => buttons, padOnPage(onLeave))
    mount.appendChild(overlay)
  })

/** Whoever taps "Host co-op" in a browser. No page can host over Bluetooth, and a lobby
 * nobody can come into looks just like one that somebody is late for. `tabs`: here one can
 * join from another tab (pickJoinTransport), so there is one to host in. */
export const pickHosting = (mount: HTMLElement, { tabs = false } = {}): Promise<'online' | 'tabs' | null> =>
  new Promise((resolve) => {
    const { page, column } = createPage('host-unsupported')
    const leave = (how: 'online' | 'tabs' | null) => (): void => {
      stopNav()
      page.remove()
      resolve(how)
    }
    const online = pageButton('Host online game', leave('online'), true)
    const back = pageButton(BACK_LABEL, leave(null))
    const actions = pageDiv('actions')
    actions.append(online, back)
    column.append(
      pageDiv('title', "A browser can't host over Bluetooth"),
      pageDiv('text', "Nearby co-op takes the Android app on the host's phone. Online works from here: friends join with a code."),
      actions,
    )
    const buttons = [online, back]
    if (tabs) {
      const tab = pageButton('Another tab in this browser', leave('tabs'))
      tab.style.cssText = 'font-size:13px;opacity:.75'
      buttons.push(tab)
      column.append(tab)
    }
    const stopNav = installGamepadMenuNav(() => buttons, padOnPage(leave(null)))
    mount.append(page)
  })

/** The join screen for a device that cannot join (joinTransport.ts). It replaces
 * the lobby, which would otherwise read "Looking for a host…" forever. */
export const showJoinUnsupported = (
  mount: HTMLElement,
  message: { title: string; detail: string },
  onBack: () => void,
  /** What works from here, where there is a way to it. */
  onCode?: () => void,
): void => {
  const { page, column } = createPage('join-unsupported')
  const leave = (go: () => void) => (): void => {
    stopNav()
    page.remove()
    go()
  }
  const back = pageButton(BACK_LABEL, leave(onBack))
  const buttons = onCode ? [pageButton('Join with a code', leave(onCode), true), back] : [back]
  const actions = pageDiv('actions')
  actions.append(...buttons)
  const stopNav = installGamepadMenuNav(() => buttons, padOnPage(leave(onBack)))
  column.append(pageDiv('title', message.title), pageDiv('text', message.detail), actions)
  mount.append(page)
}

/** BLE join: list hosts as they're discovered; resolves with the chosen deviceId.
 * The way back is there from the start: with nobody hosting, a scan has no end. */
export const pickHost = (
  mount: HTMLElement,
  startScan: (onFound: (h: { deviceId: string; name: string }) => void, onError: (message: string) => void) => void,
  onLeave: () => void,
): Promise<string> =>
  new Promise((resolve) => {
    const { page, column } = createPage('nearby-games')
    const statusEl = pageDiv('text', 'Scanning over Bluetooth…')
    statusEl.id = 'scan-status'
    const hostsEl = pageDiv('list')
    hostsEl.id = 'hosts'
    const back = pageButton(BACK_LABEL, onLeave)
    back.id = 'scan-back'
    const actions = pageDiv('actions')
    actions.append(back)
    column.append(pageDiv('title', 'NEARBY GAMES'), statusEl, hostsEl, actions)
    mount.append(page)
    const seen = new Set<string>()
    let failed = false
    // Someone mashing A while the scan runs must not leave by it; B does that.
    const stopNav = installGamepadMenuNav(
      () => [...hostsEl.querySelectorAll('button'), ...(failed ? [back] : [])],
      padOnPage(onLeave),
    )
    startScan(
      (h) => {
        if (seen.has(h.deviceId)) return
        seen.add(h.deviceId)
        hostsEl.append(
          pageButton(h.name, () => {
            stopNav()
            page.remove()
            resolve(h.deviceId)
          }),
        )
      },
      // A scan that rejects used to go nowhere, so this page said "Scanning over
      // Bluetooth…" until the phone was force-quit, which to anyone watching looks
      // like the GAME is broken, not a setting. This is the only page up at that
      // moment (the lobby is behind it), so the bad news goes here.
      (message) => {
        failed = true
        statusEl.textContent = message
        statusEl.style.opacity = '1'
      },
    )
  })

export interface LobbyUi {
  /** Everybody aboard, and which of them is reading. */
  setPlayers(players: { slot: number; name: string }[], me?: number): void
  setStatus(text: string): void
  /** An online room's code, under the title and big enough to read out. */
  setRoomCode(code: string): void
  /** The code opens nothing just now: this phone has no connection. */
  setRoomShut(shut: boolean): void
  /** Host mode: reveal Start and resolve when it is pressed. Start stays hidden
   * until the host is really on the air, so a failed host never offers it. */
  waitForStart(): Promise<void>
  /** Show `message` with Retry and Back to menu buttons; resolves with the pick. */
  offerRetry(message: string): Promise<'retry' | 'back'>
  /** Show `message` with a Back to menu button; resolves when it is pressed. */
  offerBack(message: string): Promise<void>
  close(): void
}

/** The host's way back takes two presses: there may be six friends in the room. */
const STOP_HOSTING_LABEL = 'Stop hosting? Press again'

/** What a host reads once there is nobody left to wait for. */
export const FULL_HOUSE = "Everyone's here. The room is full"

/** What a host reads while the code under the title lets nobody in. No longer than the
 * words it stands in for: a second line would push Start away from under a thumb. */
export const ROOM_SHUT = 'No connection: the code is off for now'

/** What a phone is called whose owner never said: here by the host (callName), and on an
 * older one by a number out of a hat. Beside "P3" it says nothing. */
const NOBODY_SAID = /^(Player[ -]\d+)?$/

/** What stands on one's own row then: a question, and the row takes the answer. */
export const YOUR_NAME = 'your name?'

/** A hand on the list, by number and in the colour the station will know them by. One's
 * own has that colour round it: the first question in any lobby is "which one am I?" */
const lobbyRow = ({ slot, name }: { slot: number; name: string }, mine: boolean, ask?: () => void): HTMLElement => {
  const row = pageDiv('row')
  const who = document.createElement('b')
  who.textContent = playerLabel(slot)
  who.style.color = playerColor(slot)
  const called = NOBODY_SAID.test(name) ? mine && (ask ? YOUR_NAME : 'you') : name
  const words = [who, ...(called ? [` · ${called}`] : [])]
  if (mine) {
    row.style.boxShadow = `inset 0 0 0 2px ${playerColor(slot)}`
    row.setAttribute('aria-current', 'true')
  }
  if (!mine || !ask) {
    row.append(...words)
    return row
  }
  // All of the row is the button, and a little more than the row.
  const b = document.createElement('button')
  b.dataset.role = 'say-name'
  b.style.cssText =
    'display:block;width:100%;margin:-8px 0;padding:8px 0;border:0;background:none;color:inherit;font:inherit;font-size:min(16px,2.7cqw);cursor:pointer;' +
    'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;touch-action:manipulation'
  b.append(...words)
  b.addEventListener('click', ask)
  row.style.cssText += ';position:relative;overflow:visible;padding-inline:4px' // eight abreast on the smallest phone, and the question is whole
  widenTap(b, [4, 3, 4, 3])
  row.append(b)
  return row
}

/** `onLeave`: go back to the menu. Offered for as long as the lobby is up. */
export const createLobbyUi = (
  mount: HTMLElement,
  isHost: boolean,
  onLeave?: () => void,
  /** Send a friend the code that is on the glass. Resolves to what there is to say about it. */
  onSend?: (code: string) => Promise<string | undefined>,
  naming?: Naming,
): LobbyUi => {
  const { page, column } = createPage('lobby')
  const codeEl = document.createElement('div')
  codeEl.id = 'room-code'
  codeEl.style.cssText =
    'font:800 clamp(30px,12cqh,44px)/1.1 ui-monospace,monospace;letter-spacing:8px;color:#7fd17f;display:none'
  const codeRow = document.createElement('div')
  codeRow.style.cssText = 'display:none;align-items:center;justify-content:center;gap:12px;min-height:44px'
  codeRow.append(codeEl)
  const send = onSend && sendsIt(pageButton(SEND_LABEL), () => onSend(codeEl.textContent))
  if (send) send.style.cssText = 'display:none;min-width:132px;padding-inline:14px'
  if (send) codeRow.append(send)
  const statusEl = pageDiv('text')
  statusEl.id = 'status'
  const playersEl = pageDiv('list')
  playersEl.id = 'players'
  const actionsEl = pageDiv('actions')
  actionsEl.id = 'actions'
  column.append(pageDiv('title', isHost ? 'HOSTING' : 'LOBBY'), codeRow, statusEl, playersEl, actionsEl)

  const leaveButton = (): HTMLButtonElement[] => {
    if (!onLeave) return []
    const b = pageButton(BACK_LABEL, isHost ? undefined : onLeave)
    if (isHost) createTwoPressGroup().wire(b, STOP_HOSTING_LABEL, onLeave)
    return [b]
  }
  let stopNav: () => void = () => {}
  let closed = false
  /** Somebody is writing their name, over all this. */
  let stopAsking: (() => void) | undefined
  /** Replace the action row. The pad walks `walk`; B presses the row's way back. */
  const showActions = (buttons: HTMLButtonElement[], walk = buttons): void => {
    // A host can still go missing in mid-run. This page is long gone by then, and
    // its B button must not come back from the dead.
    if (closed) return
    stopNav()
    actionsEl.replaceChildren(...buttons)
    const back = buttons.at(-1)
    stopNav = back ? installGamepadMenuNav(() => walk, { ...padOnPage(() => back.click()), suppress: () => !!stopAsking }) : () => {}
  }
  const ownRow = (): HTMLElement | null => playersEl.querySelector('[data-role="say-name"]')
  const ask =
    naming &&
    ((): void =>
      void (stopAsking ??= askName(page, naming, (byHand) => {
        stopAsking = undefined
        if (byHand) ownRow()?.focus({ preventScroll: true }) // or the next Enter is on "Start game"
      })))
  /** Nothing to do but wait. A mashed A does not leave; B, a tap or a click does. */
  const showWaiting = (): void => showActions(leaveButton(), [])
  showWaiting()

  // Build/OTA version readout, so you can tell at a glance which build a phone is
  // running (esp. after an over-the-air update). Shows the baked-in code version
  // immediately, then appends the live OTA bundle id once the plugin answers. In the
  // corner: under a full lobby the middle is taken.
  const ver = document.createElement('div')
  ver.style.cssText =
    'position:absolute;bottom:max(8px,var(--sf-safe-bottom,0px));left:max(12px,var(--sf-safe-left,0px));z-index:2;' +
    'opacity:.5;font:600 12px system-ui;pointer-events:none'
  ver.textContent = `build ${APP_VERSION}`
  page.append(ver)
  void otaBundleVersion().then((b) => {
    if (b) ver.textContent = `build ${APP_VERSION} · ota ${b}`
  })

  mount.append(page)

  let status = ''
  let full = false
  let shut = false
  const showStatus = (): void => {
    statusEl.textContent = shut ? ROOM_SHUT : full ? FULL_HOUSE : status
  }
  /** Trouble is told whoever is here. */
  const tellTrouble = (message: string): void => {
    full = false
    status = message
    showStatus()
  }

  return {
    setPlayers(players, me): void {
      if (isHost && full !== players.length >= MAX_PLAYERS) {
        full = !full
        // Nobody is sent to a door that is shut behind the last of them.
        if (send) send.style.display = full ? 'none' : ''
        showStatus()
      }
      // The rows are new ones, and whoever stood on theirs with the keyboard still does.
      const stood = playersEl.contains(document.activeElement)
      playersEl.replaceChildren(...players.map((p) => lobbyRow(p, p.slot === me, ask)))
      if (stood) ownRow()?.focus({ preventScroll: true })
    },
    setStatus(text): void {
      status = text
      showStatus()
    },
    setRoomCode(code): void {
      codeEl.textContent = code
      codeEl.style.display = 'block'
      codeRow.style.display = 'flex'
      if (send) send.style.display = full ? 'none' : ''
    },
    setRoomShut(now): void {
      shut = now
      codeEl.style.opacity = shut ? '.35' : ''
      if (send) send.style.opacity = codeEl.style.opacity
      showStatus()
    },
    waitForStart: () =>
      new Promise((resolve) => {
        if (!isHost) return
        const row = [pageButton('Start game', () => answerPress(resolve, true), true), ...leaveButton()]
        showActions(row, send ? [...row, send] : row)
      }),
    offerRetry: (message) =>
      new Promise((resolve) => {
        tellTrouble(message)
        const pick = (choice: 'retry' | 'back') => (): void => {
          showWaiting()
          resolve(choice)
        }
        showActions([pageButton('Retry', pick('retry'), true), pageButton(BACK_LABEL, pick('back'))])
      }),
    offerBack: (message) =>
      new Promise((resolve) => {
        stopAsking?.() // there is nobody left to say it to
        tellTrouble(message)
        showActions([
          pageButton(BACK_LABEL, () => {
            showWaiting()
            resolve()
          }),
        ])
      }),
    close: () => {
      closed = true
      stopAsking?.()
      stopNav()
      page.remove()
    },
  }
}
