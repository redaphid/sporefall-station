// Cleo comes aboard on the fourth deck and was not there for the first three. The
// station was. When the crew is lost, everybody's last screen says the same.
//
// Real sessions and the relay's own planner: a blink is a socket that closes.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawnNpc } from '../game/populate'
import { kill } from '../game/systems/combat'
import { nextFloor } from '../game/systems/missions'
import { emptyInput } from '../game/types'
import { createWorld } from '../game/world'
import { encodeJson } from '../net/framing/codec'
import { Hub } from '../net/transport/testRelay'
import { WsTransport } from '../net/transport/wsTransport'
import { MsgType } from '../net/types'
import { fallenIn } from '../ui/wentBefore'
import { NetClientSession } from './netClient'
import { NetHostSession } from './netHost'

let clock = 0
const still = { sample: () => emptyInput() }
const open: (() => void)[] = []
const run = async (ms: number, ...sessions: { tick: () => void }[]): Promise<void> => {
  for (let t = 0; t < ms; t += 100) {
    clock += 100
    for (const s of sessions) for (let i = 0; i < 3; i++) s.tick()
    await vi.advanceTimersByTimeAsync(100)
  }
}
const hosting = async (hub: Hub) => {
  const line = new WsTransport('host', 'AF98', 'ws://relay/ws', hub.connect)
  const host = new NetHostSession(3, 'Odile', still, line, 'normal', () => clock, (seed, mode) => createWorld(seed, 1, mode))
  await host.start()
  open.push(() => void line.stop())
  return Object.assign(host, {
    falls: (...kinds: string[]) => kinds.forEach((kind) => kill(host.world, spawnNpc(host.world, kind, host.world.level.spawn.x, host.world.level.spawn.y))),
    lose: () => void (host.world.gameOver = true),
  })
}
const phone = async (hub: Hub, name: string) => {
  let cut = (): void => {}
  const line = new WsTransport('client', 'AF98', 'ws://relay/ws', (url) => {
    const socket = hub.connect(url)
    cut = () => socket.close()
    return socket
  })
  const me = new NetClientSession(name, still, line, () => clock)
  await me.start()
  open.push(() => void line.stop())
  await vi.advanceTimersByTimeAsync(50)
  return Object.assign(me, { blink: () => cut() })
}

beforeEach(() => {
  clock = 0
  vi.useFakeTimers()
})
afterEach(() => {
  for (const close of open.splice(0)) close()
  vi.useRealTimers()
})

describe('who went, on every phone', () => {
  it('the friend who was there, the one whose line blinked, and the one who came on the fourth deck', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    host.beginGame()
    await run(500, host, bram)
    host.falls('sporeling', 'sporeling', 'shopkeeper')
    for (let floor = 2; floor <= 4; floor++) nextFloor(host.world)
    await run(1000, host, bram)
    bram.blink()
    host.falls('robot')
    await run(4000, host, bram)
    const cleo = await phone(hub, 'Cleo')
    await run(1000, host, bram, cleo)
    host.falls('sporeling')
    await run(500, host, bram, cleo)
    for (const s of [host, bram, cleo]) expect(s.renderView().went).toBeUndefined()

    host.lose()
    await run(1000, host, bram, cleo)
    for (const s of [host, bram, cleo]) {
      expect(s.renderView().gameOver).toBe(true)
      expect(s.renderView().went).toEqual({ sporeling: 3, shopkeeper: 1, robot: 1 })
      expect(Object.keys(s.renderView().went!)).toEqual(['sporeling', 'shopkeeper', 'robot'])
    }
  })

  it('"Run it back": gone from every screen, and the next run counts its own', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    host.beginGame()
    await run(500, host, bram)
    host.falls('sporeling')
    host.lose()
    await run(1000, host, bram)
    host.restart()
    await run(1000, host, bram)
    expect(bram.renderView().went).toBeUndefined()
    host.falls('robot')
    host.lose()
    await run(1000, host, bram)
    expect(bram.renderView().went).toEqual({ robot: 1 })
  })

  it('a host from before there was a list: the last screen as it was, and the game goes on', async () => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    host.beginGame()
    delete host.world.went
    host.falls('sporeling')
    host.lose()
    await run(1000, host, bram)
    expect(bram.renderView().gameOver).toBe(true)
    expect(bram.renderView().went).toBeUndefined()
  })

  it.each<[string, unknown]>([
    ['words', 'everybody'],
    ['a list', [1, 2]],
    ['nothing', null],
    ['half a body', { robot: 0.5 }],
    ['a count that is a thing', { robot: { hp: 3 } }],
  ])('a stranger says nonsense (%s): no list, and nobody falls over it', async (_, went) => {
    const hub = new Hub()
    const host = await hosting(hub)
    const bram = await phone(hub, 'Bram')
    host.beginGame()
    await run(500, host, bram)
    const { floor } = host.world
    const wire = bram as unknown as { onMessage(msg: Uint8Array): void }
    wire.onMessage(encodeJson(MsgType.State, { floor, missionText: '', missionComplete: false, gameOver: true, alarm: 0, huds: {}, went }))
    const view = bram.renderView()
    expect(view.gameOver).toBe(true)
    expect(fallenIn(view.went)).toBeUndefined()
    await run(300, bram)
    expect(bram.phase).toBe('playing')
  })
})
