// Bram's phone, as it was before there was a book: it had an excellent memory, and did not say so.

import { decodeJson, encodeJson } from '../net/framing/codec'
import type { HelloMsg } from '../net/protocol/messages'
import { MsgType } from '../net/types'
import type { NetHostSession } from './netHost'

/** This host never hears that a friend keeps a book: as if either of them were older. */
export const bookless = <H extends NetHostSession>(host: H): H => {
  const desk = host as unknown as { handleMessage: (p: unknown, msg: Uint8Array) => void }
  const listen = desk.handleMessage.bind(host)
  desk.handleMessage = (p, msg) => {
    if (msg[0] !== MsgType.Hello) return listen(p, msg)
    const hello = decodeJson<HelloMsg>(msg)
    delete hello.keeps
    listen(p, encodeJson(MsgType.Hello, hello))
  }
  return host
}
