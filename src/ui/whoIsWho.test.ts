// @vitest-environment happy-dom
//
// Cleo is lost, and shouts "follow my arrow". There are two gold arrows. One is
// Cleo's. The other is the reason they came down here.
//
// The colours are read off the real screens, not out of the list they come from:
// the lobby, the hands of cards, the arrows at the edge, and the corners of one TV.
import { beforeEach, describe, expect, it } from 'vitest'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { emptyInput } from '../game/types'
import { MAX_PLAYERS } from '../net/types'
import { hexColor } from '../render/playerIdentity'
import { markerStyle } from '../render/playerMarkers'
import { createDraftScreen } from './draftScreen'
import { FOCUS_SHADOW } from './gamepadMenu'
import { createHud } from './hud'
import { createLobbyUi } from './menu'
import { createMissionPanel } from './missionPanel'
import { createPlates } from './plates'
import { createScreens } from './screens'

const SLOTS = Array.from({ length: MAX_PLAYERS }, (_, slot) => slot)
let mount: HTMLElement
beforeEach(() => {
  document.body.innerHTML = ''
  mount = document.createElement('div')
  document.body.appendChild(mount)
})
/** However the page chooses to write a colour, as `#rrggbb`. */
const hex = (css: string): string => {
  const rgb = css.match(/\d+/g)
  return css.startsWith('#') ? css.toLowerCase() : `#${rgb!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`
}

const inLobby = (isHost: boolean): string[] => {
  const ui = createLobbyUi(mount, isHost)
  ui.setPlayers(SLOTS.map((slot) => ({ slot, name: `Hand ${slot + 1}` })))
  return [...mount.querySelectorAll<HTMLElement>('#players > div b')].map((b) => hex(b.style.color))
}
/** Each at a screen of their own, and then each on a couch with somebody else. */
const onCards = (): { chips: string[]; alone: string[]; couch: string[] } => {
  const screen = createDraftScreen(mount, () => {})
  const frames = (playerId: number, others: number[]): string => {
    screen.update(['pierce', 'frost', 'overload'], [{ playerId, cursor: 1 }, ...others.map((o) => ({ playerId: o, cursor: 0 }))], 12)
    return hex(mount.querySelectorAll<HTMLElement>('.draft-card')[1].style.outline.match(/#\w+|rgb\([^)]*\)/)![0])
  }
  const alone = SLOTS.map((slot) => frames(slot, []))
  const couch = SLOTS.map((slot) => frames(slot, [(slot + 1) % MAX_PLAYERS]))
  screen.update(['pierce', 'frost', 'overload'], SLOTS.map((playerId) => ({ playerId, cursor: 1 })), 12)
  const chips = [...mount.querySelectorAll<HTMLElement>('.draft-card span')].filter((s) => /^P\d$/.test(s.textContent!))
  return { alone, couch, chips: chips.map((s) => hex(s.style.background || s.style.backgroundColor)) }
}
/** Seven friends scattered a long way off, and the goal further still. */
const atTheEdge = () => {
  const session = new HostSession(7, { sample: emptyInput })
  const self = session.self!
  const me = { ...self.pos }
  const friends = SLOTS.slice(1).map((slot): Entity => {
    const e = { ...structuredClone(self), id: 9000 + slot, pos: { x: me.x + 40, y: me.y - 12 + slot * 4 } }
    e.playerCtl!.playerId = slot
    return e
  })
  const camera = () => ({ ...me, zoom: 1, screenW: 852, screenH: 393 })
  const view: RenderView = { ...session.renderView(), entities: [self, ...friends] }
  createScreens(mount, undefined, camera).update(view)
  createMissionPanel(mount, { cameraSource: camera }).update(view)
  const arrows = [...mount.querySelectorAll<HTMLElement>('*')].filter((e) => e.children.length === 0 && /^P\d · \d+m$/.test(e.textContent!))
  const worn = (e: HTMLElement | null): string => (!e ? '' : e.style.color ? hex(e.style.color) : worn(e.parentElement))
  return {
    friends: Object.fromEntries(arrows.map((e) => [e.textContent!.split(' ')[0], worn(e)])),
    goal: hex(mount.querySelector<HTMLElement>('[data-mission-marker="edge"]')!.style.color),
  }
}
const atTheirFeet = SLOTS.map((slot) => hexColor(markerStyle({ slot, self: false, downed: false }).color))

describe('one colour each', () => {
  it('the colour you are given in the lobby is the one at your feet', () => {
    expect(inLobby(true)).toEqual(atTheirFeet)
    mount.replaceChildren()
    expect(inLobby(false)).toEqual(atTheirFeet)
  })

  it('and behind your number on the cards, and round the card when two share a screen', () => {
    const { chips, couch } = onCards()
    expect(chips).toEqual(atTheirFeet)
    expect(couch).toEqual(atTheirFeet)
  })

  it('alone at the screen the frame is the menu’s own: a blue one round a blue card is no frame', () => {
    expect(new Set(onCards().alone)).toEqual(new Set([FOCUS_SHADOW.match(/#\w{6}/)![0]]))
  })

  it('and on the arrow that says where you are, which is never the goal’s', () => {
    const { friends, goal } = atTheEdge()
    expect(friends).toEqual(Object.fromEntries(SLOTS.slice(1).map((slot) => [`P${slot + 1}`, atTheirFeet[slot]])))
    expect(goal).toBe('#ffd76a')
    expect(Object.values(friends)).not.toContain(goal)
  })

  it('on one TV: on the ring at your feet and behind your name, player one like the rest', () => {
    const session = new HostSession(7, { sample: emptyInput })
    const crew = [0, 1, 2, 3].map((slot) => Object.assign(structuredClone(session.self!), { id: 900 + slot, playerCtl: { ...session.self!.playerCtl, playerId: slot } }) as Entity)
    const view: RenderView = { ...session.renderView(), entities: crew, self: crew[0], sofa: [1, 2, 3] }
    createHud(mount).update(view)
    createPlates(mount).update(view)
    const names = [...mount.querySelectorAll<HTMLElement>('[data-role="whose"], .sf-who')]
    expect(names.map((e) => e.textContent)).toEqual(['P1', 'P2', 'P3', 'P4'])
    const rings = [0, 1, 2, 3].map((slot) => hexColor(markerStyle({ slot, self: slot === 0, downed: false, sofa: true }).color))
    expect(rings).toEqual(atTheirFeet.slice(0, 4))
    expect(names.map((e) => hex(e.style.background || e.style.backgroundColor))).toEqual(rings)
  })

  it('a name on the list is a name, whatever it is made of', () => {
    const ui = createLobbyUi(mount, true)
    ui.setPlayers([{ slot: 0, name: '<i style="color:gold">P3</i>' }, { slot: 2, name: '' }])
    const rows = [...mount.querySelectorAll('#players > div')]
    expect(rows.map((r) => r.textContent)).toEqual(['P1 · <i style="color:gold">P3</i>', 'P3'])
    expect(mount.querySelector('#players i')).toBeNull()
  })
})

describe('"which one am I?"', () => {
  const list = (players: { slot: number; name: string }[], me?: number) => {
    const ui = createLobbyUi(mount, me === 0)
    ui.setPlayers(players, me)
    const rows = [...mount.querySelectorAll<HTMLElement>('#players > div')]
    return { ui, says: rows.map((r) => r.textContent), mine: rows.flatMap((r, i) => (r.getAttribute('aria-current') === 'true' ? [i] : [])), rows }
  }
  const unnamed = SLOTS.map((slot) => ({ slot, name: `Player ${slot + 1}` }))

  it.each(SLOTS)('P%i of eight reads it off their own glass, in their own colour', (me) => {
    const { says, mine, rows } = list(unnamed, me)
    expect(says).toEqual(SLOTS.map((slot) => (slot === me ? `P${slot + 1} · you` : `P${slot + 1}`)))
    expect(mine).toEqual([me])
    const ring = rows.map((r) => r.style.boxShadow.match(/#\w{6}|rgb\([^)]*\)/)?.[0])
    expect(ring.map((c) => c && hex(c))).toEqual(SLOTS.map((slot) => (slot === me ? atTheirFeet[me] : undefined)))
  })

  it('whoever said their name keeps it, and is still marked', () => {
    const { says, mine } = list([{ slot: 0, name: 'Odile' }, { slot: 1, name: 'Bram' }], 1)
    expect(says).toEqual(['P1 · Odile', 'P2 · Bram'])
    expect(mine).toEqual([1])
  })

  it('a chair in the middle got free: a row is known by its number, not by its place', () => {
    const { says, mine } = list([{ slot: 0, name: 'Odile' }, { slot: 4, name: 'Player 5' }, { slot: 6, name: 'Player 7' }], 4)
    expect(says).toEqual(['P1 · Odile', 'P5 · you', 'P7'])
    expect(mine).toEqual([1])
  })

  it.each(['Player-42', 'Player 9', ''])('an older phone calls itself "%s": that is no name', (name) => {
    expect(list([{ slot: 2, name }], 0).says).toEqual(['P3'])
  })

  it.each(['Player One', 'Players 2', 'xPlayer 2', 'P3', 'you'])('and "%s" is one', (name) => {
    expect(list([{ slot: 2, name }], 0).says).toEqual([`P3 · ${name}`])
  })

  it('nobody is marked before the host has given out a chair', () => {
    expect(list(unnamed, -1).mine).toEqual([])
    mount.replaceChildren()
    expect(list(unnamed).mine).toEqual([])
  })

  it('stays marked when the list is written anew', () => {
    const { ui } = list(unnamed.slice(0, 2), 1)
    ui.setPlayers(unnamed.slice(0, 5), 1)
    expect([...mount.querySelectorAll('[aria-current="true"]')].map((r) => r.textContent)).toEqual(['P2 · you'])
  })
})
