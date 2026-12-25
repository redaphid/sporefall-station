// A reader's place in the RenderView's `eventLog` (app/eventLog.ts): each call
// returns the entries that reader has not seen, oldest first.
//
// The place is the last ENTRY read, by identity, not its tick. A client can draw
// two frames on one tick, and a packet that lands between them is stamped with a
// tick already passed: a tick cursor would skip it for good.
//
// Small and alone in its file so it can give way to a shared reader in eventLog.ts.

import type { TickEvents } from '../app/eventLog'

export const createEventCursor = (): ((log: readonly TickEvents[]) => readonly TickEvents[]) => {
  let last: TickEvents | undefined
  return (log) => {
    // Aged out, or the log was reset: nothing left in it has been read.
    const from = last === undefined ? 0 : log.lastIndexOf(last) + 1
    last = log[log.length - 1] ?? last
    return log.slice(from)
  }
}
