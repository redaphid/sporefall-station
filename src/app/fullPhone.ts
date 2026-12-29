// The delivery came four times that week, and four times it went back: "nobody took it
// in." There was somebody. There was only nowhere to put it down.

/** More than the biggest file an update brings anew: the game's own script, 2 MB. */
const ROOM_BYTES = 3 * 1024 * 1024
const NAME = 'sporefall-is-there-room'

/** Is this phone too full for an update? What the browser says about its room
 * (`storage.estimate`) is rounded and capped, so nobody can be known by it. So it is
 * tried: something of that size is put down, and taken away again. */
export const phoneIsFull = async (store: CacheStorage | undefined = typeof caches === 'undefined' ? undefined : caches): Promise<boolean> => {
  if (!store) return false
  try {
    const shelf = await store.open(NAME)
    await shelf.put('/is-there-room', new Response(new Blob([new Uint8Array(ROOM_BYTES)])))
    return false
  } catch (e) {
    return (e as { name?: string } | null)?.name === 'QuotaExceededError'
  } finally {
    await store.delete(NAME).catch(() => false)
  }
}
