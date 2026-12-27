// "Stop hosting? Press again." Odile presses again, and Bram, in the airlock with his
// boots on, is to hear that from her and not from the silence.
//
// The three ways without a relay, each with the transports the game ships: tabs, two
// phones, and a laptop that joined a phone. A radio that only ever carries what the
// Android plugin does: taking the service down does not hang up on anybody.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyInput } from '../game/types'
import { BLE_DATA_C2H_UUID as C2H, MsgType, type Transport } from '../net/types'
import { type ClientPhase, NetClientSession, RECONNECT_GIVE_UP_MS } from './netClient'
import { NetHostSession } from './netHost'

/** Where a packet that is a whole message says which. */
const TYPE_AT = vi.hoisted(() => 2)
type Heard = (ev: Record<string, unknown>) => void

/** The air between a phone that hosts and whoever is on its line. */
const air = vi.hoisted(() => {
  const ears = new Map<string, Heard[]>()
  const tell = (name: string, ev: Record<string, unknown>): void => ears.get(name)?.forEach((hear) => hear(ev))
  const state = {
    ears,
    tell,
    /** The host's service is up. */
    serving: false,
    /** The guest's line is. */
    line: false,
    /** Out of range: a call rings for ever. */
    far: false,
    /** How long the radio takes to accept a packet. */
    slow: 0,
    /** The laptop's end of the notifications, when a laptop has joined. */
    laptop: undefined as ((bytes: number[]) => void) | undefined,
    /** What went out over the air and what was done to the radio, in order. */
    log: [] as string[],
  }
  const plugin = {
    requestPermissions: async () => {},
    isAvailable: async () => ({ available: true }),
    isEnabled: async () => ({ enabled: true }),
    initialize: async () => {},
    addGattService: async () => void (state.serving = true),
    startAdvertising: async () => {},
    stopAdvertising: async () => {},
    removeGattService: async () => {
      state.log.push('service down')
      state.serving = false
    },
    // Only hosts hang up in here, so only a host's ears go.
    removeAllListeners: async () => ['centralConnected', 'centralDisconnected', 'gattCharacteristicWriteRequest'].forEach((name) => ears.delete(name)),
    addListener: async (name: string, hear: Heard) => {
      ears.set(name, [...(ears.get(name) ?? []), hear])
      return { remove: async () => {} }
    },
    notifyGattCharacteristicChanged: async ({ characteristic, value }: { characteristic: string; value: number[] }) => {
      if (!state.serving) throw new Error('Characteristic not found')
      if (!state.line) throw new Error('Central not connected')
      if (state.slow) await new Promise((r) => setTimeout(r, state.slow))
      state.log.push(`notify ${value[TYPE_AT]}`)
      if (state.laptop) state.laptop(value)
      else tell('characteristicChanged', { characteristic, value })
    },
    connect: async () => {
      if (state.far) return new Promise(() => {})
      if (!state.serving) throw new Error('nobody there')
      state.line = true
      tell('centralConnected', { deviceId: 'guest' })
    },
    disconnect: async () => {},
    requestMtu: async () => ({ mtu: 512 }),
    discoverServices: async () => {},
    startCharacteristicNotifications: async () => {},
    writeCharacteristic: async ({ characteristic, value }: { characteristic: string; value: number[] }) =>
      tell('gattCharacteristicWriteRequest', { deviceId: 'guest', characteristic, value }),
  }
  return Object.assign(state, { plugin })
})
vi.mock('@capgo/capacitor-bluetooth-low-energy', () => ({ BluetoothLowEnergy: air.plugin }))

const { BleClientTransport, BleHostTransport } = await import('../net/transport/bleTransport')
const { WebBluetoothClientTransport } = await import('../net/transport/webBluetoothTransport')
const { BroadcastChannelTransport } = await import('../net/transport/broadcastChannelTransport')

/** Tabs of one browser. A channel that is closed says nothing more. */
const tabs = new Set<Channel>()
class Channel {
  onmessage: ((ev: { data: unknown }) => void) | null = null
  constructor(readonly name: string) {
    tabs.add(this)
  }
  postMessage(data: unknown): void {
    if (!tabs.has(this)) throw new Error('InvalidStateError')
    const others = [...tabs].filter((t) => t !== this && t.name === this.name)
    queueMicrotask(() => others.forEach((t) => tabs.has(t) && t.onmessage?.({ data })))
  }
  close(): void {
    tabs.delete(this)
  }
}

/** A laptop's Bluetooth, as Chrome shows it to a page. */
const laptop = () => {
  const device = Object.assign(new EventTarget(), {
    gatt: {
      connect: async () => {
        await air.plugin.connect()
        return device.gatt
      },
      disconnect: () => {},
      // Chrome forgets the old ones with the line, and hands out new ones.
      getPrimaryService: async () => {
        const characteristic = Object.assign(new EventTarget(), {
          value: undefined as DataView | undefined,
          startNotifications: async () => {},
          writeValueWithoutResponse: async (bytes: Uint8Array) => air.plugin.writeCharacteristic({ characteristic: C2H, value: [...bytes] }),
        })
        air.laptop = (bytes) => {
          characteristic.value = new DataView(new Uint8Array(bytes).buffer)
          characteristic.dispatchEvent(new Event('characteristicvaluechanged'))
        }
        return { getCharacteristic: async () => characteristic }
      },
    },
  })
  return device
}

interface Way {
  name: string
  host: () => Transport
  guest: () => Transport & { reconnect?: () => Promise<void> }
  /** What the guest's page does to get on the line. */
  call: (guest: Transport) => Promise<void>
  /** The line goes, and nobody meant it to. */
  lose: () => void
}

let device: ReturnType<typeof laptop>
const WAYS: Way[] = [
  {
    name: 'two phones',
    host: () => new BleHostTransport('Odile'),
    guest: () => new BleClientTransport(),
    call: async (guest) => {
      await guest.start()
      await (guest as InstanceType<typeof BleClientTransport>).connect('odile')
    },
    lose: () => {
      air.line = false
      air.tell('deviceDisconnected', { deviceId: 'odile' })
      air.tell('centralDisconnected', { deviceId: 'guest' })
    },
  },
  {
    name: 'a laptop and a phone',
    host: () => new BleHostTransport('Odile'),
    guest: () => new WebBluetoothClientTransport(),
    call: async (guest) => {
      device = laptop()
      vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => device } })
      const web = guest as InstanceType<typeof WebBluetoothClientTransport>
      await web.requestDevice()
      await web.connect()
    },
    lose: () => {
      air.line = false
      device.dispatchEvent(new Event('gattserverdisconnected'))
      air.tell('centralDisconnected', { deviceId: 'guest' })
    },
  },
  {
    name: 'two tabs',
    host: () => new BroadcastChannelTransport('host', 'airlock'),
    guest: () => new BroadcastChannelTransport('client', 'airlock'),
    call: async () => {},
    lose: () => {},
  },
]

const still = { sample: () => emptyInput() }
let clock = 0
const run = async (ms: number, ...sessions: { tick: () => void }[]): Promise<void> => {
  for (let t = 0; t < ms; t += 100) {
    clock += 100
    for (const s of sessions) for (let i = 0; i < 3; i++) s.tick()
    await vi.advanceTimersByTimeAsync(100)
  }
}

const airlock = async (way: Way) => {
  const line = way.host()
  const host = new NetHostSession(3, 'Odile', still, line, 'normal', () => clock)
  await host.start()
  const theirs = way.guest()
  const bram = new NetClientSession('Bram', still, theirs, () => clock)
  const phases: ClientPhase[] = []
  bram.onPhaseChange = (p) => phases.push(p)
  await way.call(theirs)
  await bram.start()
  await run(500)
  expect(phases).toEqual(['lobby'])
  expect(host.lobbyPlayers()).toHaveLength(2)
  return {
    host,
    bram,
    phases,
    /** The page is taken away: what is not said now is never said (main.ts). */
    pageGoes: () => {
      host.sayBye()
      void line.stop().catch(() => {})
    },
  }
}

beforeEach(() => {
  clock = 0
  Object.assign(air, { serving: false, line: false, far: false, slow: 0, laptop: undefined, log: [] })
  air.ears.clear()
  tabs.clear()
  vi.stubGlobal('BroadcastChannel', Channel)
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe.each(WAYS)('$name: the host goes', (way) => {
  const goingHome = async (room: Awaited<ReturnType<typeof airlock>>): Promise<void> => {
    expect(room.phases.at(-1)).toBe('ended')
    expect(room.phases).not.toContain('reconnecting')
    expect(room.bram.hostLeft).toBe(true)
    // And that is the last of it: nobody calls an empty room.
    const { length } = room.phases
    await run(RECONNECT_GIVE_UP_MS)
    expect(room.phases).toHaveLength(length)
  }

  it('"Stop hosting": the friend in the lobby hears it from them, at once', async () => {
    const room = await airlock(way)
    void room.host.close()
    await run(300)
    await goingHome(room)
  })

  it('the page is closed in the lobby: so does the friend', async () => {
    const room = await airlock(way)
    room.pageGoes()
    await run(300)
    await goingHome(room)
  })

  it('the page is closed in the middle of a run', async () => {
    const room = await airlock(way)
    room.host.beginGame()
    await run(1000, room.host, room.bram)
    expect(room.bram.phase).toBe('playing')
    await run(200) // the last picture is out
    room.pageGoes()
    await run(300, room.bram)
    expect(room.phases).toEqual(['lobby', 'starting', 'playing', 'ended'])
    expect(room.bram.menuTitle()).toBe('HOST LEFT')
  })

  it('the menu, and the page goes on the heels of it: once is enough', async () => {
    const room = await airlock(way)
    const closed = room.host.close()
    await run(300)
    await closed
    room.pageGoes()
    await run(300)
    await goingHome(room)
  })

  it('an empty lobby closes without a fuss', async () => {
    const host = new NetHostSession(3, 'Odile', still, way.host(), 'normal', () => clock)
    await host.start()
    let closed = false
    void host.close().then(() => (closed = true))
    await run(100)
    expect(closed).toBe(true)
  })
})

describe.each(WAYS.filter((w) => w.name !== 'two tabs'))('$name: nobody said a word', (way) => {
  it('taking the service down hangs up on nobody, so the word goes out first', async () => {
    const room = await airlock(way)
    air.log.length = 0
    room.pageGoes()
    await run(100)
    expect(air.log).toEqual([`notify ${MsgType.Bye}`, 'service down'])
    expect(air.line).toBe(true)
  })

  it('a line that blinks in the lobby is called again, and comes back', async () => {
    const room = await airlock(way)
    way.lose()
    expect(room.bram.phase).toBe('reconnecting')
    await run(4000)
    expect(room.phases).toEqual(['lobby', 'reconnecting', 'lobby'])
    expect(room.host.lobbyPlayers()).toHaveLength(2)
  })

  it('a host whose battery died is called for a minute and a half, and not all evening', async () => {
    const room = await airlock(way)
    air.serving = false
    air.far = way.name === 'two phones' // every call rings out its ten seconds
    way.lose()
    await run(RECONNECT_GIVE_UP_MS - 5000)
    expect(room.bram.phase).toBe('reconnecting')
    await run(20_000)
    expect(room.phases).toEqual(['lobby', 'reconnecting', 'ended'])
    expect(room.bram.hostLeft).toBe(false)
  })

  it('a slow radio with a great deal still to say: the service stays up until the word is out', async () => {
    const room = await airlock(way)
    air.slow = 60
    air.log.length = 0
    room.host.beginGame()
    void room.host.close()
    await run(1000)
    expect(air.log.slice(-2)).toEqual([`notify ${MsgType.Bye}`, 'service down'])
    expect(air.log.length).toBeGreaterThan(3)
    expect(room.bram.hostLeft).toBe(true)
  })

  it('a phone that slept on it still gets to call', async () => {
    const room = await airlock(way)
    air.serving = false
    way.lose()
    await run(5000)
    clock += 10 * 60_000
    await run(5000)
    expect(room.bram.phase).toBe('reconnecting')
    air.serving = true
    await run(5000)
    expect(room.bram.phase).toBe('lobby')
  })
})

describe('two tabs', () => {
  it('a friend who closes theirs is not a host who does: the chair is free, the room stands', async () => {
    const room = await airlock(WAYS[2])
    void room.bram.close()
    await run(300)
    expect(room.host.lobbyPlayers()).toHaveLength(1)
    const cleo = new NetClientSession('Cleo', still, new BroadcastChannelTransport('client', 'airlock'), () => clock)
    await cleo.start()
    await run(500)
    expect(cleo.phase).toBe('lobby')
  })

  it('and only the host they joined can hang up on them', async () => {
    const room = await airlock(WAYS[2])
    const other = new BroadcastChannelTransport('host', 'airlock')
    await other.start()
    await other.stop()
    await run(500)
    expect(room.phases).toEqual(['lobby'])
  })
})
