// @vitest-environment happy-dom
//
// Whatever lies over the menu or the run has one way out, and says which.

import { beforeEach, expect, it, vi } from 'vitest'
import { createLobbyUi, pickHost, pickJoinTransport } from './menu'
import { pickOnline } from './onlineMenu'
import { createReelScreen } from './reelScreen'
import { openTestScenarios } from './testScenarios'
import { waysOut } from './wayOut'

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = ''
  root = document.body.appendChild(document.createElement('div'))
  // happy-dom lays nothing out: what is there and not put away has its place.
  HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    return (this.isConnected && getComputedStyle(this).display !== 'none' ? [{}] : []) as never
  }
})

const lies: Record<string, (leave: () => void) => void> = {
  'a lobby, as a guest': (leave) => void createLobbyUi(root, false, leave),
  'the host left': (leave) => void createLobbyUi(root, false, leave).offerBack('Host left').then(leave),
  'the host cannot get on the air': (leave) => void createLobbyUi(root, true, leave).offerBack('No Bluetooth').then(leave),
  'nearby games': (leave) => void pickHost(root, (found) => found({ deviceId: '9', name: 'Deck 9' }), leave),
  'the radio is off': (leave) => void pickHost(root, (_, failed) => failed('Bluetooth is off'), leave),
  'how to join': (leave) => void pickJoinTransport(root, () => new Promise(() => {}), leave),
  'play online': (leave) => void pickOnline(root).then((picked) => picked === null && leave()),
  'the test scenarios': (leave) => void openTestScenarios(root, { onClose: leave }),
  'the last seconds': (leave) => {
    const screen = createReelScreen(root, () => [])
    screen.start('Lurker: 34', () => (screen.end(), leave()))
  },
}
it.each(Object.keys(lies))('%s', async (name) => {
  const leave = vi.fn()
  lies[name](leave)
  const ways = waysOut()
  expect(ways).toHaveLength(1)
  ways[0]()
  await new Promise((done) => setTimeout(done))
  expect(leave).toHaveBeenCalledTimes(1)
})

it('a film that is not running lies over nothing', () => {
  createReelScreen(root, () => [])
  expect(waysOut()).toEqual([])
})

it('a host is asked first, as by the button, and nobody takes the room from them unasked', () => {
  const leave = vi.fn()
  createLobbyUi(root, true, leave)
  waysOut()[0]()
  expect([leave.mock.calls.length, root.textContent.includes('Stop hosting? Press again')]).toEqual([0, true])
  waysOut()[0]()
  expect(leave).toHaveBeenCalledTimes(1)
})
