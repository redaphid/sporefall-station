// The offline copy holds the art as light packs only (src/app/swConfig.ts), so a pack
// that went bad in there is bad on every visit. Here a whole one takes its place.

/** A pack is named by this much of its SHA-256 (scripts/light-art.ts). */
export const HASH_CHARS = 12

const whole = async (bytes: ArrayBuffer, url: string): Promise<boolean> => {
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return url.endsWith(`/art-${hash.slice(0, HASH_CHARS)}.bin`)
}

/** Looks at the kept copy of the pack at `url` and, if it is not what its name says,
 * fetches it again. True when a bad copy was replaced. Never throws, and leaves the
 * old copy alone until a whole one is here: half the art is better than none. */
export const mendKept = async (url: string): Promise<boolean> => {
  try {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      const kept = await cache.match(url)
      if (!kept || (await whole(await kept.arrayBuffer(), url))) continue
      // The service worker answers for the plain address, out of that same copy.
      const res = await fetch(`${url}?again`, { cache: 'no-store' })
      const fresh = res.clone()
      if (!res.ok || !(await whole(await res.arrayBuffer(), url))) return false
      await cache.put(url, fresh)
      return true
    }
  } catch (err) {
    console.warn('[theme] could not mend the offline copy of the art', err)
  }
  return false
}
