import type { Transport } from '../net/types'
import { BleClientTransport } from '../net/transport/bleTransport'
import { BroadcastChannelTransport } from '../net/transport/broadcastChannelTransport'
import { WebBluetoothClientTransport } from '../net/transport/webBluetoothTransport'
import { onlineTransport } from '../net/transport/rtcTransport'
import { pickJoinTransport, showJoinUnsupported } from '../ui/menu'
import { JOIN_UNSUPPORTED, isAppleMobile, planJoinTransport, probeWebBluetooth, type JoinPlan } from './joinTransport'

export interface JoinTransportDeps {
  /** Play online: join `room` on the relay, whatever the device. */
  online: boolean
  /** Capacitor native build. */
  native: boolean
  /** `location.search`. */
  search: string
  /** `navigator`, or a stand-in with the same shape. */
  nav: { userAgent: string; maxTouchPoints: number }
  room: string
  uiMount: HTMLElement
  log: (msg: string) => void
  backToMenu: () => void
}

export const planJoin = async (on: Pick<JoinTransportDeps, 'online' | 'native' | 'search' | 'nav'>): Promise<JoinPlan> =>
  planJoinTransport({
    online: on.online,
    native: on.native,
    transport: new URLSearchParams(on.search).get('transport'),
    webBluetooth: await probeWebBluetooth(on.nav),
    appleMobile: isAppleMobile(on.nav.userAgent, on.nav.maxTouchPoints),
  })

/** Whoever taps "Join co-op" where that cannot be done: the reason, and whether they go
 * on with a code instead. Nothing where it can. */
export const joinWithCodeInstead = async (mount: HTMLElement, on: Parameters<typeof planJoin>[0]): Promise<boolean | undefined> => {
  const plan = await planJoin(on)
  if (plan.kind !== 'unsupported') return undefined
  return new Promise((says) => showJoinUnsupported(mount, JOIN_UNSUPPORTED[plan.reason], () => says(false), () => says(true)))
}

/**
 * The whole join-transport decision: probe the device, plan, and open what the
 * plan chose. A device that cannot join sees why and gets null back.
 * BroadcastChannel comes only from `?transport=tabs` or the picker's tabs button.
 * Picking Bluetooth runs Chrome's requestDevice chooser inside the picker
 * button's click handler (gesture required).
 */
export const openJoinTransport = async (deps: JoinTransportDeps): Promise<Transport | null> => {
  const plan = await planJoin(deps)
  deps.log(`join: plan ${plan.kind}${plan.kind === 'unsupported' ? ` (${plan.reason})` : ''}`)
  switch (plan.kind) {
    case 'native-ble':
      return new BleClientTransport(deps.log)
    case 'ws':
      return onlineTransport('client', deps.room, deps.search, deps.log)
    case 'tabs':
      return new BroadcastChannelTransport('client', deps.room)
    case 'web-ble': {
      const webBle = new WebBluetoothClientTransport()
      const choice = await pickJoinTransport(deps.uiMount, () => webBle.requestDevice(), deps.backToMenu)
      return choice === 'ble' ? webBle : new BroadcastChannelTransport('client', deps.room)
    }
    case 'unsupported':
      showJoinUnsupported(deps.uiMount, JOIN_UNSUPPORTED[plan.reason], deps.backToMenu)
      return null
  }
}
