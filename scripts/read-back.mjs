// Read something back until it is what was written, or the patience runs out.
//
// Cloudflare KV is eventually consistent: a key read straight after its first
// write can answer 404, and an overwritten one can answer with its old bytes,
// for a while. A single read-back calls that a failed publish when the upload
// is sitting there, fine, a few seconds behind the news.

/** Seconds between tries: 90 in all, past the 60 KV asks for. */
export const WAITS = [2, 4, 8, 16, 30, 30]

/** Calls `read` until `matches` likes the answer, waiting between tries.
 * `read` returns undefined for "not there yet". Answers with the number of
 * tries it took, or undefined if it never matched.
 *
 * @template T
 * @param {() => T | undefined} read
 * @param {(value: T) => boolean} matches
 * @param {(seconds: number) => Promise<unknown>} wait
 * @returns {Promise<number | undefined>} */
export const readBack = async (read, matches, wait = (s) => new Promise((r) => setTimeout(r, s * 1000))) => {
  for (let tries = 1; ; tries++) {
    const value = read()
    if (value !== undefined && matches(value)) return tries
    const pause = WAITS[tries - 1]
    if (pause === undefined) return undefined
    await wait(pause)
  }
}
