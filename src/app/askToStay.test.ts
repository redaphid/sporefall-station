import { describe, expect, it, vi } from 'vitest'
import { askToStay, stayer, type Caretaker } from './askToStay'

const phone = (vendor: string, already = false, answer: () => Promise<boolean> = async () => true) => {
  const persist = vi.fn(answer)
  return { who: { vendor, storage: { persisted: async () => already, persist } } satisfies Caretaker, persist }
}

describe('asking the browser to keep our things', () => {
  it('Chrome and Safari are asked: they settle it by themselves', async () => {
    for (const vendor of ['Google Inc.', 'Apple Computer, Inc.']) {
      const { who, persist } = phone(vendor)
      await askToStay(who)
      expect(persist, vendor).toHaveBeenCalledTimes(1)
    }
  })

  it('ADVERSARIAL: Firefox is not, and nobody we do not know: a question would come up in mid-run', async () => {
    for (const vendor of ['', 'Mozilla', 'Not Google Inc.', 'Googlesque']) {
      const { who, persist } = phone(vendor)
      await askToStay(who)
      expect(persist, vendor).not.toHaveBeenCalled()
    }
  })

  it('who has said yes is left in peace', async () => {
    const { who, persist } = phone('Google Inc.', true)
    await askToStay(who)
    expect(persist).not.toHaveBeenCalled()
  })

  it('ADVERSARIAL: a no, a fault, and a browser without any of it: silence', async () => {
    await expect(askToStay(phone('Google Inc.', false, async () => false).who)).resolves.toBeUndefined()
    await expect(askToStay(phone('Google Inc.', false, () => Promise.reject(new TypeError('no'))).who)).resolves.toBeUndefined()
    await expect(askToStay({ vendor: 'Google Inc.' })).resolves.toBeUndefined()
    await expect(askToStay({ vendor: 'Apple Computer, Inc.', storage: {} as StorageManager })).resolves.toBeUndefined()
    await expect(askToStay({} as Caretaker)).resolves.toBeUndefined()
  })
})

describe('when it asks', () => {
  it('once, with the first stairs behind them, and the run kept', () => {
    const ask = vi.fn()
    const watch = stayer(ask)
    watch(true, 1)
    watch(false, 2)
    expect(ask).not.toHaveBeenCalled()
    watch(true, 2)
    expect(ask).toHaveBeenCalledTimes(1)
    for (const floor of [2, 3, 1, 9]) watch(true, floor)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('a kept run from yesterday, on floor 4: at once', () => {
    const ask = vi.fn()
    stayer(ask)(true, 4)
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
