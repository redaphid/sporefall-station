import { describe, expect, it } from 'vitest'
import { openKeptPlace, PLACE_KEY, PLACE_LOCK, placeTaken, type PlaceDeps, type Ticket } from './keptPlace'

/** One phone: storage that outlives its tabs, and a browser that knows which tab holds the lock. */
const phone = () => {
  const kept = new Map<string, string>()
  const store = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  }
  let holder: symbol | undefined
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const tab = (over: Partial<PlaceDeps> = {}) => {
    const me = Symbol('tab')
    let state: DocumentVisibilityState = 'visible'
    let onChange = () => {}
    const locks = {
      request: async (_name: string, _how: LockOptions, held: (lock: Lock | null) => unknown) => {
        if (holder) return held(null)
        holder = me
        await held({ name: _name, mode: 'exclusive' })
        if (holder === me) holder = undefined
      },
    } as unknown as PlaceDeps['locks']
    const page = {
      get visibilityState() {
        return state
      },
      addEventListener: (_: string, f: () => void) => void (onChange = f),
    } as unknown as PlaceDeps['page']
    const show = async (s: DocumentVisibilityState) => {
      state = s
      onChange()
      await settle()
    }
    return {
      open: (room = 'AF98') => openKeptPlace(room, { store, locks, page, ...over }),
      show,
      /** Closed, or killed: no last words, but the browser takes the lock back. */
      close: () => {
        if (holder === me) holder = undefined
      },
    }
  }
  return { kept, tab }
}

const BRAM: Ticket = { slot: 1, token: 'k3ycard' }

describe('the place a phone keeps in a run', () => {
  it('is there for the next visit to the same room, and not before the first', async () => {
    const { tab } = phone()
    const first = tab()
    const place = await first.open()
    expect(place.ticket).toBeUndefined()
    place.keep(BRAM)
    first.close()
    expect((await tab().open()).ticket).toEqual(BRAM)
  })

  it('opens no other room, though the phone still has it', async () => {
    const { tab } = phone()
    const first = tab()
    ;(await first.open('AF98')).keep(BRAM)
    first.close()
    const second = tab()
    expect((await second.open('D4HF')).ticket).toBeUndefined()
    second.close()
    expect((await tab().open('AF98')).ticket).toEqual(BRAM)
  })

  it('is over once forgotten: the run ended, or the host gave the place away', async () => {
    const { tab, kept } = phone()
    const first = tab()
    const place = await first.open()
    place.keep(BRAM)
    place.forget()
    expect(kept.size).toBe(0)
    first.close()
    const again = await tab().open()
    expect(again.ticket).toBeUndefined()
  })

  it('a wrong room on the way back does not cost the right one', async () => {
    const { tab } = phone()
    const first = tab()
    ;(await first.open('AF98')).keep(BRAM)
    first.close()
    const typo = tab()
    ;(await typo.open('AF89')).forget()
    typo.close()
    expect((await tab().open('AF98')).ticket).toEqual(BRAM)
  })

  it('a forgotten claim is not made again by the same visit', async () => {
    const { tab } = phone()
    const first = tab()
    ;(await first.open()).keep(BRAM)
    first.close()
    const back = await tab().open()
    expect(back.ticket).toEqual(BRAM)
    back.forget()
    expect(back.ticket).toBeUndefined()
  })

  it('two windows side by side are two players: the second claims nothing and writes over nothing', async () => {
    const { tab, kept } = phone()
    ;(await tab().open()).keep(BRAM)
    const beside = await tab().open()
    expect(beside.ticket).toBeUndefined()
    beside.keep({ slot: 2, token: 'other' })
    beside.forget()
    expect(JSON.parse(kept.get(PLACE_KEY)!)).toMatchObject(BRAM)
  })

  it('a tab opened over the game takes the place, and gives it back when the first one is in front again', async () => {
    const { tab, kept } = phone()
    const old = tab()
    ;(await old.open()).keep(BRAM)
    await old.show('hidden')
    const fresh = tab()
    const place = await fresh.open()
    expect(place.ticket).toEqual(BRAM)
    place.keep(BRAM)
    await fresh.show('hidden')
    await old.show('visible')
    expect((await tab().open()).ticket).toBeUndefined()
    expect(JSON.parse(kept.get(PLACE_KEY)!)).toMatchObject(BRAM)
  })

  it('a tab put away and brought back, with nobody else about, still has its place', async () => {
    const { tab } = phone()
    const only = tab()
    ;(await only.open()).keep(BRAM)
    for (let i = 0; i < 3; i++) {
      await only.show('hidden')
      await only.show('visible')
    }
    expect((await tab().open()).ticket).toBeUndefined() // held
    only.close()
    expect((await tab().open()).ticket).toEqual(BRAM)
  })

  it('let in while the tab was in the background, it is written down on the way back', async () => {
    const { tab, kept } = phone()
    const first = tab()
    const place = await first.open()
    await first.show('hidden')
    place.keep(BRAM)
    expect(kept.size).toBe(0)
    await first.show('visible')
    expect(JSON.parse(kept.get(PLACE_KEY)!)).toMatchObject(BRAM)
  })

  it.each([
    ['nonsense', '{'],
    ['nothing', 'null'],
    ['a list', '[]'],
    ['no secret', '{"room":"AF98","slot":1}'],
    ['an empty secret', '{"room":"AF98","slot":1,"token":""}'],
    ['a slot in words', '{"room":"AF98","slot":"1","token":"k"}'],
  ])('%s in storage is no ticket', async (_, text) => {
    const { tab, kept } = phone()
    kept.set(PLACE_KEY, text)
    expect((await tab().open()).ticket).toBeUndefined()
  })

  it('a browser that cannot say which tab is in front, or that shuts its storage, plays on without', async () => {
    const { tab, kept } = phone()
    const old = await tab({ locks: undefined }).open()
    old.keep(BRAM)
    expect(old.ticket).toBeUndefined()
    expect(kept.size).toBe(0)
    const angry = () => {
      throw new Error('SecurityError')
    }
    const shut = await tab({ store: { getItem: angry, setItem: angry, removeItem: angry } }).open()
    expect(shut.ticket).toBeUndefined()
    expect(() => (shut.keep(BRAM), shut.forget())).not.toThrow()
    const refused = await tab({ locks: { request: () => Promise.reject(new Error('SecurityError')) } as unknown as PlaceDeps['locks'] }).open()
    expect(refused.ticket).toBeUndefined()
  })
})

describe('whether another tab has the place', () => {
  /** What the phone says of its locks, look by look. */
  const locks = (...looks: string[][]) => ({
    query: () => Promise.resolve({ held: (looks.length > 1 ? looks.shift()! : looks[0]!).map((name) => ({ name, mode: 'exclusive' as const, clientId: '' })) }),
  })

  it.each([
    ['nobody', [[]], false],
    ['somebody else’s lock', [['sporefall.log']], false],
    ['another tab, which stays', [[PLACE_LOCK]], true],
    ['the page before this one, that a slow phone has not cleared away yet', [[PLACE_LOCK], []], false],
  ])('%s', async (_, looks, taken) => {
    expect(await placeTaken(locks(...looks), 1)).toBe(taken)
  })

  it('a browser that cannot say keeps nobody out', async () => {
    expect(await placeTaken(undefined, 1)).toBe(false)
    expect(await placeTaken({}, 1)).toBe(false)
    expect(await placeTaken({ query: () => Promise.reject(new Error('SecurityError')) }, 1)).toBe(false)
  })
})
