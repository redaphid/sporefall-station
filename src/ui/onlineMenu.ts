import { newRoomCode, parseRoomCode, ROOM_CODE_LENGTH, type RoomCode } from '../app/roomCode'
import { BACK_LABEL, createPage, padOnPage, pageButton, pageDiv } from './fullPage'
import { installGamepadMenuNav } from './gamepadMenu'
import { isWayOut } from './wayOut'

export interface OnlinePick {
  role: 'host' | 'join'
  code: RoomCode
}

const BUTTON_CSS =
  'font:600 17px system-ui;padding:12px 18px;border-radius:10px;border:2px solid #ffffff2e;' +
  'background:#ffffff10;color:#eee;cursor:pointer;touch-action:manipulation'

/**
 * The "Play online" screen: host a game under a fresh room code, or join one by
 * typing the code a friend reads out. Resolves null when the player backs out.
 * Online games go through the Worker's relay, so every player needs a
 * connection; Bluetooth co-op stays on the start menu for when there is none.
 */
export const pickOnline = (mount: HTMLElement, makeCode: () => RoomCode = newRoomCode): Promise<OnlinePick | null> =>
  new Promise((resolve) => {
    const { page, column } = createPage('online-menu')
    const title = pageDiv('title', 'PLAY ONLINE')
    const note = pageDiv('text', 'Over the internet, so everyone needs a connection.')

    const host = document.createElement('button')
    host.dataset.role = 'online-host'
    host.style.cssText = `${BUTTON_CSS};width:min(320px,100%)`
    host.textContent = 'Host online game'

    const row = document.createElement('div')
    row.style.cssText = 'display:flex;gap:8px;width:min(320px,100%)'
    const input = document.createElement('input')
    input.dataset.role = 'online-code'
    input.placeholder = 'CODE'
    input.maxLength = ROOM_CODE_LENGTH + 2 // room for a stray space or dash
    input.autocomplete = 'off'
    input.spellcheck = false
    input.setAttribute('autocapitalize', 'characters')
    input.setAttribute('aria-label', 'Room code')
    input.style.cssText =
      'flex:1;min-width:0;box-sizing:border-box;font:700 20px ui-monospace,monospace;letter-spacing:4px;' +
      'text-transform:uppercase;text-align:center;padding:10px;border-radius:10px;border:2px solid #ffffff2e;' +
      'background:#ffffff08;color:#eee'
    const join = document.createElement('button')
    join.dataset.role = 'online-join'
    join.style.cssText = BUTTON_CSS
    join.textContent = 'Join'
    row.append(input, join)

    const error = document.createElement('div')
    error.dataset.role = 'online-error'
    error.style.cssText = 'min-height:1.2em;color:#ff9d9d'

    const back = isWayOut(pageButton('Back', () => finish(null)))
    const actions = pageDiv('actions')
    actions.append(back)

    const stopNav = installGamepadMenuNav(() => [host, join, back], padOnPage(() => finish(null)))
    const finish = (pick: OnlinePick | null): void => {
      stopNav()
      page.remove()
      resolve(pick)
    }
    const tryJoin = (): void => {
      const code = parseRoomCode(input.value)
      if (code) finish({ role: 'join', code })
      else error.textContent = `A code is ${ROOM_CODE_LENGTH} letters and numbers, like K7QX.`
    }
    host.addEventListener('click', () => finish({ role: 'host', code: makeCode() }))
    join.addEventListener('click', tryJoin)
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') tryJoin()
    })
    input.addEventListener('input', () => (error.textContent = ''))

    column.append(title, note, host, row, error, actions)
    mount.append(page)
  })

/** What a code that was sent (app/invitation.ts) means on this phone: a friend's room, one's
 * own that was closed (and the words for that), or one's own in another tab. */
export type Invitation = 'friend' | 'open' | { mine: string }

/** The first page of whoever taps such a link. It asks, and asks nothing else: no name, no
 * code. `onYes` fires inside the tap, for what a browser only gives to one: sound, and the
 * whole screen. */
export const answerInvitation = (mount: HTMLElement, code: RoomCode, whose: Invitation, onYes?: () => void): Promise<boolean> =>
  new Promise((resolve) => {
    const { page, column } = createPage('invited')
    const finish = (yes: boolean) => (): void => {
      stopNav()
      page.remove()
      if (yes) onYes?.()
      resolve(yes)
    }
    const back = pageButton(BACK_LABEL, finish(false))
    const actions = pageDiv('actions')
    actions.append(back)
    const buttons = [back]
    if (whose === 'open') column.append(pageDiv('title', `${code} is your own room`), pageDiv('text', 'You have it open in another tab. This link is for your friends.'))
    else {
      const yes = pageButton(whose === 'friend' ? `Join ${code}` : `Back to ${code}`, finish(true), true)
      yes.style.cssText = 'font-size:clamp(24px,9cqh,34px);padding:.5em 1.2em'
      column.append(pageDiv('text', whose === 'friend' ? 'A friend asks you in' : whose.mine), yes)
      buttons.unshift(yes)
    }
    column.append(actions)
    const stopNav = installGamepadMenuNav(() => buttons, padOnPage(finish(false)))
    mount.append(page)
  })
