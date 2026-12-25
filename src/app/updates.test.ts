// A deep link waits for `freshen` before it starts the game, so `freshen` must
// settle in the time it was given whatever the platform updater is stuck on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startNativeUpdates } from './ota'
import { registerPwa } from './pwa'
import { startUpdates } from './updates'
import { createWebUpdater, type CheckOutcome, type WebUpdaterDeps } from './webUpdate'

vi.mock('./pwa', () => ({ registerPwa: vi.fn(() => null) }))
vi.mock('./ota', () => ({ startNativeUpdates: vi.fn(() => null) }))

const never = <T>(): Promise<T> => new Promise<T>(() => {})
const newer = () =>
  Promise.resolve({ ok: true, status: 200, contentType: 'application/json', body: '{"current":{"version":"2"}}' })

const web = (over: Partial<WebUpdaterDeps>): void => {
  vi.mocked(registerPwa).mockReturnValue(
    createWebUpdater({
      probe: newer,
      checkForWorker: () => Promise.resolve(),
      waiting: () => null,
      precacheEntries: () => Promise.resolve([]),
      reload: () => {},
      appVersion: '1',
      ...over,
    }),
  )
}

/** What `freshen(15 s)` answered by `ms`, or 'still waiting'. */
const answerBy = async (ms: number): Promise<CheckOutcome | 'timeout' | 'still waiting'> => {
  let got: CheckOutcome | 'timeout' | 'still waiting' = 'still waiting'
  void startUpdates().freshen(15_000).then((o) => (got = o))
  await vi.advanceTimersByTimeAsync(ms)
  return got
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(registerPwa).mockReturnValue(null)
  vi.mocked(startNativeUpdates).mockReturnValue(null)
})

describe('freshen keeps to its time limit', () => {
  it('a version check that never answers', async () => {
    web({ probe: never })
    expect(await answerBy(15_000)).toBe('timeout')
  })

  it('a worker check held up behind a first install, as on a first visit during a deploy', async () => {
    web({ checkForWorker: never })
    expect(await answerBy(14_999)).toBe('still waiting')
    expect(await answerBy(15_000)).toBe('timeout')
  })

  it('the Android updater, stuck on its own check', async () => {
    vi.mocked(startNativeUpdates).mockReturnValue({ staged: false, latest: null, reportMoment: () => {}, freshen: never })
    expect(await answerBy(15_000)).toBe('timeout')
  })

  it('the wait for the check and the wait for the download share the one limit', async () => {
    web({ probe: () => new Promise((r) => setTimeout(() => void newer().then(r), 10_000)) })
    expect(await answerBy(15_000)).toBe('timeout')
  })

  it('offline answers at once, and so does a platform with no updater', async () => {
    web({ probe: () => Promise.reject(new TypeError('Failed to fetch')) })
    expect(await answerBy(0)).toBe('unavailable')
    vi.mocked(registerPwa).mockReturnValue(null)
    expect(await answerBy(0)).toBe('unavailable')
  })
})
