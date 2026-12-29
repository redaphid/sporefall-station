import { describe, expect, it } from 'vitest'
import { phoneIsFull } from './fullPhone'

/** What a browser keeps for a site, with so many bytes left of its share. */
const phone = (left: number, over: { put?: () => Promise<void>; drop?: () => Promise<boolean> } = {}) => {
  const there = new Map<string, number>([['workbox-precache', 7_000_000]])
  const store = {
    open: async (name: string) => {
      there.set(name, there.get(name) ?? 0)
      return {
        put: async (_: string, r: Response) => {
          await over.put?.()
          const size = (await r.blob()).size
          if (size > left) throw new DOMException('no', 'QuotaExceededError')
          there.set(name, size)
        },
      }
    },
    delete: async (name: string) => (over.drop ? over.drop() : there.delete(name)),
  } as unknown as CacheStorage
  return { store, there }
}

describe('is there room for an update', () => {
  it('two and a half megabytes are too little, ten are enough; and nothing of the try stays behind', async () => {
    for (const [left, full] of [[0, true], [2_500_000, true], [10_000_000, false]] as const) {
      const { store, there } = phone(left)
      expect(await phoneIsFull(store), `${left}`).toBe(full)
      expect([...there]).toEqual([['workbox-precache', 7_000_000]])
    }
  })

  it('ADVERSARIAL: a browser with no such shelf, or one that is locked, is not a full one', async () => {
    expect(await phoneIsFull(undefined)).toBe(false)
    const { store } = phone(9e9, { put: () => Promise.reject(new DOMException('no', 'SecurityError')) })
    expect(await phoneIsFull(store)).toBe(false)
    expect(await phoneIsFull({ open: () => Promise.reject(new DOMException('no', 'QuotaExceededError')), delete: () => Promise.reject(new Error('no')) } as unknown as CacheStorage), 'not even an empty one fits').toBe(true)
  })
})
