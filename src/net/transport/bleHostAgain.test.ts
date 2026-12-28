// The page of a radio host dies and the app around it lives: Android puts the page
// back, and whoever held it taps "Host" again. The radio never heard that anything
// had happened. It still keeps the last station's door open and still calls its name.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BLE_SERVICE_UUID } from '../types'

/** The plugin's Java side, as far as a host leans on it: what it holds outlives the page. */
const radio = vi.hoisted(() => {
  const r = {
    services: [] as string[],
    /** Every call on the air. Only the newest can be called off: the plugin keeps one handle. */
    onAir: [] as number[],
    calls: 0,
    handle: undefined as number | undefined,
    opened: false,
    said: [] as string[],
    /** What goes wrong tonight, by the plugin's own name for it. */
    broken: new Map<string, string>(),
  }
  const act = (name: string, fn: () => void = () => {}) =>
    vi.fn(async () => {
      r.said.push(name)
      const why = r.broken.get(name)
      if (why) throw new Error(why)
      fn()
    })
  const plugin = {
    requestPermissions: act('requestPermissions'),
    isAvailable: vi.fn(async () => ({ available: true })),
    isEnabled: vi.fn(async () => ({ enabled: true })),
    initialize: act('initialize'),
    addListener: vi.fn(async () => ({ remove: async () => {} })),
    removeAllListeners: act('removeAllListeners'),
    addGattService: vi.fn(async ({ service }: { service: string }) => {
      r.said.push('addGattService')
      const why = r.broken.get('addGattService')
      if (why) throw new Error(why)
      r.opened = true
      if (r.services.includes(service)) throw new Error('Service already exists')
      r.services.push(service)
    }),
    removeGattService: vi.fn(async ({ service }: { service: string }) => {
      r.said.push('removeGattService')
      const why = r.broken.get('removeGattService')
      if (why) throw new Error(why)
      if (!r.opened) throw new Error('GATT server is not initialized')
      if (!r.services.includes(service)) throw new Error('Service not found')
      r.services = r.services.filter((s) => s !== service)
    }),
    startAdvertising: act('startAdvertising', () => {
      r.handle = ++r.calls
      r.onAir.push(r.handle)
    }),
    stopAdvertising: act('stopAdvertising', () => {
      r.onAir = r.onAir.filter((c) => c !== r.handle)
    }),
  }
  return Object.assign(r, { plugin })
})

vi.mock('@capgo/capacitor-bluetooth-low-energy', () => ({ BluetoothLowEnergy: radio.plugin }))

const { BleHostTransport } = await import('./bleTransport')

/** A page that hosts, and that nobody ever closes properly. */
const host = async () => {
  const t = new BleHostTransport('Odile')
  await t.start()
  return t
}

beforeEach(() => {
  Object.assign(radio, { services: [], onAir: [], calls: 0, handle: undefined, opened: false, said: [] })
  radio.broken.clear()
})

describe('a radio host whose page died', () => {
  it('hosts again: one door, and one voice on the air', async () => {
    await host()
    await host()
    expect(radio.services).toEqual([BLE_SERVICE_UUID])
    expect(radio.onAir).toEqual([2])
  })

  it('and again, as often as it takes', async () => {
    for (let i = 0; i < 10; i++) await host()
    expect(radio.services).toEqual([BLE_SERVICE_UUID])
    expect(radio.onAir).toHaveLength(1)
  })

  it('the first station of the evening opens all the same, with nothing there to clear away', async () => {
    await host()
    expect(radio.services).toEqual([BLE_SERVICE_UUID])
    expect(radio.onAir).toHaveLength(1)
  })

  it('a host who closed up properly opens again', async () => {
    const t = await host()
    await t.stop()
    expect(radio.services).toEqual([])
    expect(radio.onAir).toEqual([])
    await host()
    expect(radio.services).toEqual([BLE_SERVICE_UUID])
    expect(radio.onAir).toHaveLength(1)
  })

  it('clears away before it opens, and only once the radio is a host at all', async () => {
    await host()
    const at = (what: string) => radio.said.indexOf(what)
    expect(at('initialize')).toBeLessThan(at('removeGattService'))
    expect(at('removeGattService')).toBeLessThan(at('addGattService'))
    expect(at('stopAdvertising')).toBeLessThan(at('startAdvertising'))
    expect(at('requestPermissions')).toBe(0)
  })

  it('the old door is stuck: the host reads what the radio says, as before', async () => {
    await host()
    radio.broken.set('removeGattService', 'Permission denied')
    await expect(host()).rejects.toThrow('Service already exists')
  })

  it('the old call cannot be called off: the host is open for all that', async () => {
    await host()
    radio.broken.set('stopAdvertising', 'Permission denied')
    await host()
    expect(radio.services).toEqual([BLE_SERVICE_UUID])
    expect(radio.onAir).toHaveLength(2)
  })

  it('what really stands in the way of hosting is still said', async () => {
    radio.broken.set('addGattService', 'Failed to open GATT server')
    await expect(host()).rejects.toThrow('Failed to open GATT server')
    radio.broken.clear()
    radio.broken.set('startAdvertising', 'Bluetooth advertiser not available')
    await expect(host()).rejects.toThrow('Bluetooth advertiser not available')
  })
})
