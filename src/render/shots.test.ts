// @vitest-environment happy-dom
//
// "Whose was that?" asks Ilse, face down behind a crate. "Mine," says Ada. "That one was
// not." You can tell now. It used to be a guess.
//
// Every gun has a voice: who is heard firing, how loud, how many at once, and when not.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coopRig } from '../app/earshotTestkit'
import type { RenderView } from '../app/session'
import { WEAPONS } from '../game/data/items'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type InputCmd } from '../game/types'
import type { World } from '../game/world'
import { hasVoice, pitchOf, reckon } from './gunVoices'
import { AT_YOUR_EAR, hearingIn, type Heard } from './hearing'
import type { Glass } from './nearness'
import { createShots, type Shot } from './shots'
import { Sound } from './sound'

const GUNS = Object.values(WEAPONS).filter((w) => w.kind === 'ranged').map((w) => w.id)
const RATE = 48_000

/** Everything that was put on the air: which wave, how loud, and from when. */
interface Played { wave: Float32Array; loud: number; at: number; pitch: number }
const air = { now: 0, played: [] as Played[], made: 0, nodes: 0, state: 'running', master: { value: 0 } }
class Audio {
  destination = {}
  sampleRate = RATE
  get state() {
    return air.state
  }
  get currentTime() {
    return air.now
  }
  constructor() {
    air.made++
  }
  private first = true
  createGain = () => {
    air.nodes++
    const gain = { value: 1, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {}, linearRampToValueAtTime: () => {} }
    if (this.first) air.master = gain
    this.first = false
    return { gain, connect: (to: unknown) => to }
  }
  createBiquadFilter = () => ({ frequency: { value: 0 }, connect: (to: unknown) => to })
  createOscillator = () => ({ frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {}, linearRampToValueAtTime: () => {} }, connect: (to: unknown) => to, start: () => {}, stop: () => {} })
  createBuffer = (_: number, n: number, sampleRate: number) => {
    const wave = new Float32Array(n)
    return { getChannelData: () => wave, duration: n / sampleRate, sampleRate }
  }
  createBufferSource = () => {
    air.nodes++
    const src = {
      buffer: undefined as unknown as { getChannelData: () => Float32Array },
      playbackRate: { value: 1 },
      gain: undefined as undefined | { gain: { value: number } },
      connect: (to: { gain: { value: number } }) => (src.gain = to),
      start: () => void air.played.push({ wave: src.buffer.getChannelData(), loud: src.gain!.gain.value, at: air.now, pitch: src.playbackRate.value }),
    }
    return src
  }
  resume = () => Promise.resolve()
  close = () => Promise.resolve()
}

beforeEach(() => {
  Object.assign(air, { now: 0, played: [], made: 0, nodes: 0, state: 'running' })
  vi.stubGlobal('AudioContext', Audio)
  vi.spyOn(performance, 'now').mockImplementation(() => 10_000 + air.now * 1000)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const range = (): World => worldFromRows(walledRoom(24, 14), { seed: 5 })
const viewOf = (w: World): RenderView => ({ entities: w.entities, tick: w.tick }) as unknown as RenderView
/** What is heard of `n` ticks. */
const listen = (w: World, cmds: Record<number, Partial<InputCmd>>, n: number): Shot[] => {
  const shots = createShots()
  shots(viewOf(w))
  const out: Shot[] = []
  for (let i = 0; i < n; i++) {
    runTicks(w, new Map(Object.entries(cmds).map(([k, v]) => [Number(k), v])), 1)
    out.push(...shots(viewOf(w)))
  }
  return out
}
const fire = { attack: true, aimX: 1, aimY: 0 }

describe('the voices', () => {
  it('every gun there is has one, and nothing that is swung', () => {
    expect(GUNS.length).toBeGreaterThanOrEqual(7)
    for (const w of Object.values(WEAPONS)) expect(hasVoice(w.id), w.id).toBe(w.kind === 'ranged')
    for (const odd of ['', 'toString', '__proto__', 'constructor']) expect(hasVoice(odd)).toBe(false)
  })

  it.each([...GUNS, 'lob'])('%s: a clean, short wave that ends in silence', (gun) => {
    for (const rate of [8000, 44_100, RATE]) {
      const { wave, loud } = reckon(gun, rate)
      const top = wave.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
      expect(top).toBeCloseTo(1, 5)
      expect(wave.every(Number.isFinite)).toBe(true)
      expect(Math.abs(wave.at(-1)!)).toBeLessThan(0.02)
      expect(wave.length / rate).toBeLessThan(0.35)
      expect(loud).toBeLessThanOrEqual(0.45)
    }
  })

  it('no two of them are the same wave', () => {
    const said = [...GUNS, 'lob'].map((g) => reckon(g, 8000).wave.join())
    expect(new Set(said).size).toBe(said.length)
  })

  it('what fires fast is soft: nobody has to sit beside a hammer for minutes', () => {
    /** Loudness a second, of a trigger held down. */
    const din = (g: string): number => {
      const { wave, loud } = reckon(g, 8000)
      return (loud * loud * wave.reduce((sum, x) => sum + x * x, 0) * 30) / 8000 / WEAPONS[g].cooldownTicks
    }
    for (const g of GUNS.filter((g) => WEAPONS[g].cooldownTicks < 10)) expect(din(g), g).toBeLessThan(din('rivetDriver'))
  })

  it('shots differ a little, and never much', () => {
    const p = Array.from({ length: 200 }, (_, n) => pitchOf(n))
    expect(Math.min(...p)).toBeGreaterThanOrEqual(0.94)
    expect(Math.max(...p)).toBeLessThanOrEqual(1.06)
    for (let n = 1; n < p.length; n++) expect(Math.abs(p[n] - p[n - 1])).toBeGreaterThan(0.02)
  })
})

describe('who fired', () => {
  it.each(GUNS)('%s: one sound for every pull of the trigger, from where it was pulled', (gun) => {
    const w = range()
    const p = spawnPlayer(w, 0, 3.5, 7.5)
    arm(p, gun)
    const heard = listen(w, { 0: fire }, 120)
    const pulls = heard.length
    expect(pulls).toBeGreaterThanOrEqual(Math.floor(120 / (WEAPONS[gun].cooldownTicks + (WEAPONS[gun].rechargeOnWrap ?? 0) + 2)))
    expect(pulls).toBeLessThanOrEqual(Math.ceil(120 / WEAPONS[gun].cooldownTicks) + 1)
    for (const s of heard) expect(s).toMatchObject({ type: 'shot', gun, entityId: p.id, x: p.pos.x })
  })

  it('five pellets are one shot, and what a round splits into is none', () => {
    const w = range()
    const p = spawnPlayer(w, 0, 3.5, 7.5)
    arm(p, 'scatterFunnel').mods = [{ id: 'split', stacks: 3 }, { id: 'splinterShot', stacks: 3 }]
    const cooldowns: number[] = []
    let pulls = 0
    const shots = createShots()
    shots(viewOf(w))
    let heard = 0
    for (let i = 0; i < 90; i++) {
      const was = p.combat!.cooldown
      runTicks(w, new Map([[0, fire]]), 1)
      if (p.combat!.cooldown > was) pulls++
      cooldowns.push(p.combat!.cooldown)
      heard += shots(viewOf(w)).length
    }
    expect(pulls).toBeGreaterThan(1)
    expect(heard).toBe(pulls)
  })

  it('muzzle against the wall, where the round is gone the tick it is made', () => {
    const w = range()
    const p = spawnPlayer(w, 0, 22.6, 7.5)
    arm(p, 'rivetDriver')
    expect(listen(w, { 0: fire }, 3)).toHaveLength(1)
  })

  it('a hand with nothing in it, a gun at rest and a thrown grenade are no shot', () => {
    const w = range()
    const [a, b, c] = [0, 1, 2].map((slot) => spawnPlayer(w, slot, 4.5, 3.5 + slot * 3))
    arm(a, 'fists')
    arm(b, 'rivetDriver')
    arm(c, 'rivetDriver')
    c.loadout!.inventory.push({ itemId: 'grenade', qty: 3 })
    const heard = listen(w, { 0: fire, 2: { throwItem: true, aimX: 1, aimY: 0 } }, 4)
    expect(c.loadout!.inventory.find((s) => s.itemId === 'grenade')!.qty).toBeLessThan(3)
    expect(heard).toEqual([])
  })

  it('the wardens and the raiders are heard as well', () => {
    const w = range()
    const p = spawnPlayer(w, 0, 6.5, 7.5)
    p.health!.hp = p.health!.max = 1e6
    const foe = spawnNpc(w, 'breacher', 11.5, 7.5)
    arm(foe, 'rivetDriver')
    foe.ai!.mode = 'aggro'
    foe.ai!.targetId = p.id
    const heard = listen(w, {}, 300)
    expect(heard.length).toBeGreaterThan(0)
    expect(new Set(heard.map((s) => s.entityId))).toEqual(new Set([foe.id]))
  })

  it('a body first seen in the middle of it, and a new run with the same numbers, start nothing', () => {
    const w = range()
    const p = spawnPlayer(w, 0, 3.5, 7.5)
    arm(p, 'rivetDriver')
    runTicks(w, new Map([[0, fire]]), 2)
    const shots = createShots()
    expect(shots(viewOf(w))).toEqual([]) // its cooldown is up, and we were not there
    expect(shots({ entities: [] })).toEqual([])
    expect(shots(viewOf(w))).toEqual([]) // gone and back
  })

  it('a friend over the network hears every gun, his own too, and nothing twice', async () => {
    const trigger = { sample: (): InputCmd => ({ ...emptyInput(), ...fire }) }
    const rig = await coopRig({ hostInput: trigger, guestInput: () => trigger })
    const [host, guest] = [createShots(), createShots()]
    const said = { host: new Map<number, number>(), guest: new Map<number, number>() }
    const note = (who: 'host' | 'guest', heard: Shot[]): void => heard.forEach((s) => said[who].set(s.entityId, (said[who].get(s.entityId) ?? 0) + 1))
    rig.host.readers.push((v) => note('host', host(v)))
    rig.guest.readers.push((v) => note('guest', guest(v)))
    await rig.play({ frames: 600 })
    for (const slot of [0, 1]) {
      const id = rig.hostSession.world.entities.find((e) => e.playerCtl?.playerId === slot)!.id
      expect(said.host.get(id)).toBeGreaterThan(5)
      expect(Math.abs(said.guest.get(id)! - said.host.get(id)!), `slot ${slot}`).toBeLessThanOrEqual(1)
    }
  })
})

/** 26 tiles by 12, its middle at 53, 26. */
const PHONE: Glass = { x: 40 * 32, y: 20 * 32, w: 26 * 32, h: 12 * 32 }
const shotAt = (x: number, entityId = 9, gun = 'rivetDriver'): Shot => ({ type: 'shot', entityId, gun, x, y: 26 })
const hear = (onStorey = (x: number): boolean => x < 1000) =>
  hearingIn({ self: { id: 1, pos: { x: 53, y: 26 } } as Entity, entities: [] } as unknown as RenderView, PHONE, onStorey)

describe('how loud', () => {
  it('yours is whole, wherever the camera went; theirs never is, and less the further off', () => {
    expect(hear()(shotAt(500, 1))).toEqual(AT_YOUR_EAR)
    let last = 0.71
    for (const x of [53, 57, 61, 66, 72, 80, 88]) {
      const { vol } = hear()(shotAt(x))
      expect(vol, `${x}`).toBeLessThan(last)
      last = vol
    }
    expect(hear()(shotAt(93)).vol).toBe(0)
  })

  it('a gun on another storey says nothing', () => {
    expect(hear()(shotAt(1053)).vol).toBe(0)
  })
})

const own = (id: number): boolean => id === 1
const full = (): Heard => AT_YOUR_EAR
const step = (s: Sound, shots: Shot[], dt: number, h: (x: Shot) => Heard = full): void => {
  s.shots(shots, h, own)
  air.now += dt
}
/** The loudest the speaker is ever driven, 1 being where it breaks up. */
const peak = (): number => {
  const mix = new Float32Array(Math.ceil((air.now + 1) * RATE))
  for (const p of air.played) {
    const from = Math.round(p.at * RATE)
    for (let i = 0; i * p.pitch < p.wave.length; i++) mix[from + i] += p.wave[Math.floor(i * p.pitch)] * p.loud * air.master.value
  }
  return mix.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
}

describe('many at once', () => {
  it('four machine guns side by side for ten seconds: never past a third of the way', () => {
    const s = new Sound()
    for (let tick = 0; tick < 300; tick++)
      step(s, [1, 2, 3, 4].filter((id) => tick % 5 === id % 5).map((id) => shotAt(53, id, 'coilRepeater')), 1 / 30)
    const top = peak()
    console.log(`four coil repeaters: peak ${top.toFixed(3)} (${(20 * Math.log10(top)).toFixed(1)} dB), ${air.played.length} voices in 10 s`)
    expect(top).toBeGreaterThan(0.03)
    expect(top).toBeLessThan(0.33)
  })

  it('forty of the biggest in one tick, over and over: no louder than all guns may be', () => {
    const s = new Sound()
    const mob = Array.from({ length: 40 }, (_, i) => shotAt(53, i + 1, ['scatterFunnel', 'rivetDriver', 'sparkCoil', 'phosphorHose'][i % 4]))
    for (let tick = 0; tick < 60; tick++) step(s, mob, 1 / 30)
    const top = peak()
    console.log(`forty guns: peak ${top.toFixed(3)}, ${air.played.length} voices in 2 s`)
    expect(top).toBeLessThanOrEqual(0.35 * 0.8 + 1e-6)
  })

  it('and yours is heard through all of them', () => {
    const s = new Sound()
    const crowd = Array.from({ length: 12 }, (_, i) => shotAt(53, i + 2, GUNS[i % GUNS.length]))
    for (let i = 0; i < 6; i++) step(s, crowd, 1 / 30)
    air.played.length = 0
    s.shots([...crowd, shotAt(53, 1)], (x) => (x.entityId === 1 ? AT_YOUR_EAR : { ...AT_YOUR_EAR, vol: 0.7 }), own)
    expect(Math.max(...air.played.map((p) => p.loud))).toBeCloseTo(0.3, 6)
  })

  it('a wave is reckoned once, and a shot is two nodes', () => {
    const s = new Sound()
    step(s, [shotAt(53, 1)], 1)
    const before = air.nodes
    for (let i = 0; i < 10; i++) step(s, [shotAt(53, 1)], 1)
    expect(air.nodes - before).toBe(20)
    expect(new Set(air.played.map((p) => p.wave)).size).toBe(1)
    expect(new Set(air.played.map((p) => p.pitch)).size).toBe(11)
  })

  it('a phone that was locked piles none of them up, and a new clock starts with room for all', () => {
    const s = new Sound()
    air.now = 500
    step(s, [shotAt(53, 1, 'scatterFunnel')], 0)
    air.state = 'interrupted'
    for (let i = 0; i < 50; i++) step(s, [shotAt(53, 1, 'scatterFunnel')], 1 / 30)
    expect(air.played).toHaveLength(1)
    Object.assign(air, { state: 'running', now: 0 }) // made anew at a press: its clock is at nothing
    vi.mocked(performance.now).mockImplementation(() => 900_000)
    step(s, [shotAt(53, 1, 'scatterFunnel')], 0)
    expect(air.played).toHaveLength(2)
    expect(air.played[1].loud).toBeCloseTo(0.4, 6)
  })
})

describe('quiet', () => {
  it('muted, nothing is made, asked for or put on the air, not even by a press', () => {
    const s = new Sound()
    s.mute(true)
    window.dispatchEvent(new Event('pointerup'))
    document.dispatchEvent(new Event('visibilitychange'))
    step(s, [shotAt(53, 1)], 0.1)
    s.handle([{ type: 'explosion', x: 0, y: 0, radius: 2 }, { type: 'missionComplete', description: '' }])
    s.revived()
    expect(air).toMatchObject({ made: 0, played: [] })
  })

  it('what is sounding is cut off at once, and the switch brings it all back', () => {
    const s = new Sound()
    step(s, [shotAt(53, 1)], 0)
    expect(air.master.value).toBe(0.35)
    s.mute(true)
    expect(air.master.value).toBe(0)
    air.now += 1
    s.mute(false)
    expect(air.master.value).toBe(0.35)
    step(s, [shotAt(53, 1)], 0)
    expect(air.played).toHaveLength(2)
  })
})
