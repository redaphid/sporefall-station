// @vitest-environment happy-dom
// Bram's phone was in his pocket when the others found the lift, and Cleo was still on
// the bus. The station does not repeat itself for either of them; their own phones do.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { createScreens } from '../ui/screens'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'
import type { Session } from './session'

const still = { sample: emptyInput }
let clock = 0
const open: (() => void)[] = []
beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
  document.body.replaceChildren()
})

const evening = async () => {
  const hub = new Hub()
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Odile', still, line, 'normal', () => clock)
  await host.start()
  open.push(() => void line.stop())
  const signs = new Map<Session, { read: string[]; look: () => void }>()
  /** Somebody's glass, and every floor that was ever named on it. */
  const glass = (s: Session): void => {
    const mount = document.body.appendChild(document.createElement('div'))
    const screens = createScreens(mount)
    const banner = mount.querySelector<HTMLElement>('[data-role="banner"]')!
    const read: string[] = []
    let up = ''
    const look = (): void => {
      screens.update(s.renderView())
      const now = banner.style.opacity === '1' && banner.textContent!.startsWith('FLOOR') ? banner.textContent! : ''
      if (now && now !== up) read.push(now)
      up = now
    }
    signs.set(s, { read, look })
  }
  const join = async (name: string): Promise<NetClientSession> => {
    const wire = new WsTransport('client', 'AF98', 'ws://relay/ws', hub.connect)
    const me = new NetClientSession(name, still, wire, () => clock)
    await me.start()
    open.push(() => void wire.stop())
    await vi.advanceTimersByTimeAsync(50)
    return me
  }
  const run = async (seconds: number, ...awake: Session[]): Promise<void> => {
    for (let t = 0; t < seconds * 10; t++) {
      clock += 100
      for (const s of awake) {
        for (let i = 0; i < 3; i++) {
          s.tick()
          if (!signs.has(s)) glass(s)
          signs.get(s)!.look()
        }
      }
      await vi.advanceTimersByTimeAsync(100)
    }
  }
  const calm = (): void => {
    for (const e of host.world.entities) {
      if (e.ai) e.dead = true
      if (e.playerCtl) delete e.playerCtl.draft
    }
  }
  const lift = async (floor: number, ...awake: Session[]): Promise<void> => {
    const { world } = host
    Object.assign(world.mission, { complete: true, exitUnlocked: true, lockdownTick: -1e6 })
    for (const e of world.entities) if (e.playerCtl) for (const q of [e.pos, e.prevPos]) Object.assign(q, { x: world.level.exit.x + 0.5, y: world.level.exit.y + 0.5 })
    for (let n = 0; n < 50 && host.world.floor < floor; n++) await run(0.1, ...awake)
    expect(host.world.floor).toBe(floor)
    calm()
  }
  return { host, join, run, lift, calm, reads: (s: Session) => signs.get(s)!.read }
}

describe('whoever was not on the stairs', () => {
  it('joining a run two decks down, reads the number of the third, once', async () => {
    const e = await evening()
    const bram = await e.join('Bram')
    e.host.beginGame()
    e.calm()
    await e.run(2, e.host, bram)
    await e.lift(2, e.host, bram)
    await e.run(6, e.host, bram)
    await e.lift(3, e.host, bram)
    const cleo = await e.join('Cleo')
    await e.run(12, e.host, bram, cleo)
    expect(e.reads(cleo)).toEqual(['FLOOR 3'])
    expect(e.reads(bram), 'and nobody else reads it twice').toEqual(['FLOOR 2', 'FLOOR 3'])
    expect(e.reads(e.host)).toEqual(['FLOOR 2', 'FLOOR 3'])
  })

  it('in from the first minute, reads nothing until there are stairs', async () => {
    const e = await evening()
    const bram = await e.join('Bram')
    e.host.beginGame()
    e.calm()
    await e.run(3, e.host, bram)
    const cleo = await e.join('Cleo')
    await e.run(4, e.host, bram, cleo)
    expect(e.reads(cleo)).toEqual([])
    await e.lift(2, e.host, bram, cleo)
    await e.run(8, e.host, bram, cleo)
    expect(e.reads(cleo)).toEqual(['FLOOR 2'])
  })

  it('back with a page that was loaded anew: it knows nothing, and is told', async () => {
    const e = await evening()
    const bram = await e.join('Bram')
    e.host.beginGame()
    e.calm()
    await e.run(2, e.host, bram)
    bram.sayBye = () => {}
    await bram.close()
    await e.lift(2, e.host)
    await e.run(3, e.host)
    const again = await e.join('Bram')
    await e.run(8, e.host, again)
    expect(e.reads(again)).toEqual(['FLOOR 2'])
  })
})
