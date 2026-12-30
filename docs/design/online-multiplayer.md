# Online multiplayer: census and plan

Status: **measured** on `main` at `b040944` (after #144). The menu entry described
under "What shipped" lands with this doc. Everything under "What's left" is a plan
and not built.

## Census

Four transports implement the `Transport` contract in `src/net/types.ts`. The
session layer (`NetHostSession`, `NetClientSession`) doesn't know which one it
is talking to.

| Transport | Code | Selected by | Reach |
|---|---|---|---|
| BLE host and client (native) | `src/net/transport/bleTransport.ts` | Capacitor build, always | One room, no signal needed |
| Web Bluetooth client | `src/net/transport/webBluetoothTransport.ts` | Join on a desktop or Android browser, from the picker in `openJoinTransport` | Joins a phone host |
| BroadcastChannel | `src/net/transport/broadcastChannelTransport.ts` | `?transport=tabs`, or the picker's dev button | Tabs in one browser |
| WebSocket relay | `src/net/transport/wsTransport.ts`, `wsWire.ts` | `?transport=ws` (and `?room=`), and now **Play online** | Anywhere with a connection |

The WebSocket path dials `/ws/:room` on the same Worker that serves the game.
`src/worker/router.ts` maps the room name to a `RoomDO` Durable Object through
`idFromName`. `roomDO.ts` is a thin adapter over the pure planner in
`roomRelay.ts`. The relay forwards bytes between one host and N clients. It
never inspects or stores them. It uses the Hibernation API and keeps no state
beyond its live sockets. It is bound in `wrangler.jsonc` (`ROOM` / `RoomDO`,
migration `v1`) and is deployed. On 2026-10-04,
`GET https://sporefall.hypnodroid.com/ws/<any>` answered `426 expected
websocket`, which is the DO's own reply. It does not come from the debug hub.
The debug hub (`tools/debug-hub`) is a separate dev-only WebSocket for the
`?debug` verbs.

**Why there was no menu option.** The relay was never wired into the UI. Commit
`73ba513` (2026-07-20) added it "behind `?transport=ws` (BLE/tabs unchanged)".
Nothing gated it or hid it later. The URL parameter was the only way in, and
the room defaulted to `car`, so every user of the parameter shared one room.
The native app could not have used it either. `resolveWsBaseUrl` built
`wss://localhost/ws` inside the Capacitor shell, and the join path never
consulted `?transport` on native.

## Measured: two browser contexts over a local relay

Two contexts ran in one Windows Chrome over CDP against `wrangler dev`. The
guest's socket went through a proxy that adds one-way delay with jitter, cuts
the connection, or holds frames. The harness and proxy are out-of-tree scratch.
`e2e/ws-online-menu.mjs` is the in-tree proof of the menu flow.

| Check | Result |
|---|---|
| Lobby, start, both worlds ticking | Works. Host and guest ticks stay within 10 of each other. |
| Bandwidth, relay to guest, 2 players at rest | 3.4 KB/s, 12.9 frames/s, largest frame 361 B (p50 262 B). Guest to relay: 15 frames/s, 165 B/s. |
| Own-movement prediction, enemies cleared | Visible within 10 to 57 ms at 0, 60, 120 and 250 ms one-way delay. No backward snaps. |
| Own movement in a fight, 120 ms one-way | The predicted avatar moved in snapshot-sized steps with one backward snap. 0.25 tiles took 570 to 590 ms, against 65 to 120 ms at 0 ms. Enemy hits are a likely confound, not yet isolated. |
| Socket killed mid-run | Reconnects in about 2.4 s and reclaims the same avatar (ids unchanged). |
| Socket silently stalled 15 s | **Never noticed.** The phase stays `playing` and the world freezes with no message. It recovers when the frames resume. |
| Host closes the tab | The guest sees "reconnecting…" within 0.3 s, then waits **100 s** for a host that can't return before it says "Connection lost". |
| Second host claims a taken room | The relay answers 409. The page reads "Can't host: ws error before open" and still shows Start. |
| Host migration | None. The host is authoritative and `WsTransport.reconnect` refuses the host role. |
| NAT | Not an issue. Every peer dials out to the Worker over `wss`, so no inbound port or hole punching is needed. |

The snapshot budget was sized for BLE (`SNAPSHOT_ENTITY_CAP = 48`, 10 Hz,
latest-wins lane), and it is far below what the internet path can carry. So online a
friend is sent more: 96 things (`ONLINE_ENTITY_CAP`, which with its extras still fits
one datagram of a direct link) out of 24 by 16 tiles each way, a laptop's screen and a
little. Over
either line what moves or burns goes before what stands still. Measured on 96 floors,
at every place where a creature stands:

| Creatures on the friend's screen they are not told of | 48 nearest things | Now |
|---|---|---|
| Phone, 740 x 360, over Bluetooth | 11.0% | 0.1% |
| Phone, 740 x 360, online | 11.0% | 0.0% |
| Phone zoomed all the way out, online | 49.3% | 0.2% |
| Laptop, 1440 x 900, online | 56.5% | 0.2% |

What gives way is furniture at the rim. Online a phone lacks 2.4% of what it shows
(from 13%) and a laptop 30% (from 60%), and at 99 places in 100 the nearest of it is nine
tiles off. Over Bluetooth, where the number stays 48, a phone now lacks 22% (from 13%),
and at 9 places in 10 none of it is within six tiles. A friend online is sent 86 things
on average instead of 43.

The list is made anew for every snapshot, and a thing that is not on it is gone from the
friend's screen. So what was on it last time counts as a fifth nearer, or the last places
change hands ten times a second. Over 24 floors of walking and fighting, things that
vanish a minute though they are there, and how many of them are back within a second:

| | Before | Now, without that fifth | Now |
|---|---|---|---|
| Phone, online | 148, 44 | 59, 22 | 24, 2 |
| Laptop, online | 496, 138 | 417, 135 | 260, 21 |
| Phone, over Bluetooth | 148, 44 | 153, 50 | 92, 12 |

| Bytes in a snapshot | middle | 99th in 100 | most |
|---|---|---|---|
| Before | 499 | 529 | 562 |
| Over Bluetooth now | 499 | 536 | 570 |
| Online now | 980 | 1025 | 1061 |

If everybody burns, aims and shoots at once, the host leaves out the farthest until it is
`MAX_DATAGRAM` (1100) again; the crew and the mission's target stand first in the list and
are never what goes. For one friend that is 10 KB a second, for a host with three of them
some 245 kbit/s up instead of 126.

### A host whose line up is thinner than that

A socket takes whatever it is given, and what the line cannot carry waits in the browser,
the phone and the modem. Until 28 Dec a host on 100 kbit/s showed three friends a room
that was half a minute gone, and older by the minute. Now the snapshots over the relay
are paced by its echo (`src/net/transport/pace.ts`). The relay answers a `ping` by
itself, in its turn, without waking up and free of charge; the host sends one behind every
round of snapshots, and the `pong` says that the round is out of the house. While the
rounds on their way are as many as the line takes, the next snapshot waits in the capacity-1
slot, where a newer one replaces it. Everything else goes past it and is never held back.

How many rounds that is follows from the echoes: up to ten; one fewer for each echo that
comes 350 ms later than the distance explains, one more for each that comes within 250 ms
of it (a slow phone reads its mail only once a frame). Roads have holes, so a round may
be out for half a second longer than the distance before the next one waits for it. The
distance is the quickest echo so far. It may have grown since: when no echo has come within
those 250 ms for five seconds, the line is let run empty and asked anew. A relay that does
not echo for ten seconds, or never did, is sent everything as before.

Four pages, the host's upload held at so many kbit/s, a minute later
(`e2e/thin-line.mjs`), the age of the picture on the friends' screens and how many of the
snapshots come through:

| Host's upload | Relay, there and back | Before | Now |
|---|---|---|---|
| 100 kbit/s | 60 ms | 32.5 s and growing | 0.7 s, 3 in 10 |
| 180 kbit/s | 60 ms | 16.8 s and growing | 0.4 s, 6 in 10 |
| 300 kbit/s | 60 ms | 0.2 s, all | 0.3 s, all |
| 300 kbit/s | 300 ms | 0.5 s, all | 0.5 s, all |

The friends on the relay share the host's one line to it, so they wait together and get the
same rounds. A friend whose own line down is slow is another matter: their snapshots wait
at the relay, and nobody else's do.

**On a direct link** there is no relay to echo, so the friend's phone does it: every datagram
but a heartbeat is answered with a receipt, a zero and its first eight bytes (no message type
is 0). The host sends nothing extra, counts for each friend apart, by the same rule, and the
receipt also tells of the friend's own line down. What differs is that things get lost there
and may overtake each other. So a receipt speaks for everything that went before it, and when
none comes for half a second longer than the last one took, one snapshot goes all the same:
its receipt may be the one that gets through. Nor does one go while the browser still has the
one before (`bufferedAmount`). An older page sends no receipts and is sent
everything as before; an older host makes nothing of them.

Two things that hold on the relay do not hold here. The answer to a friend's ping (`Pong`) goes
past the snapshots and is not counted: once the line is two seconds long there are always one
or two of those on their way, and with room for one round no snapshot went for up to 11 s. And
nobody stops to ask how far the friend is, for on this line the news fills the modem by itself
and it never runs empty. The next snapshot is the question.

The reliable channel had the same fault, for a data channel takes whatever it is given too:
with 110 KB of news and long snapshots waiting in it, a friend was 15 s behind. Now the
`SendQueue` asks for room (`hasRoom`), and there is none while the channel holds more than 2 KB
(`CTL_FULL`). The rest waits in the queue, where small news travels together and a newer
snapshot replaces an older. A goodbye asks for no room and goes past all of it (`lastWord`), so
"Main menu" takes half a second at the most (`LAST_WORD_MS`), however dark a friend's phone.

The same four pages, three direct links 60 ms there and back, and a modem that holds two
seconds:

| Host's upload | Before | Now |
|---|---|---|
| 100 kbit/s | 7 to 15 s, one of three thrown back to the relay | 1.3 to 2.4 s, 1 in 6; 3 to 7 s in a big fight |
| 180 kbit/s | 4 to 21 s | 0.5 s, 1 in 2 |
| 300 kbit/s | 2.4 s, 7 in 10 | 0.3 s, all |

At 100 kbit/s the news and the packets' own headers took 90 of them. Most of that news was
none: of 300 letters on how the run stands (`State`, 545 bytes, twice a second to each
friend) 288 said the same as the one before. It still goes twice a second when something has
changed, and otherwise every 1.5 s, in case one was lost with a line; a friend who hears
nothing for two seconds would think the host has gone quiet (`STATE_REPEAT` in `netHost.ts`).

`maxPacket` is 64 KiB on the WebSocket, so framing almost never splits a frame.

## Recommendation: keep the WebSocket relay, (a)

The relay in option (a) already exists and is deployed. The work left is
product work around it, not new infrastructure.

- **Reuse.** It speaks the existing wire protocol byte for byte. Snapshots,
  rewind, prediction and rejoin tokens all work over it unchanged (measured
  above).
- **Offline-first is untouched.** BLE stays the default for Host co-op and Join
  co-op. Online is a separate menu entry. Nothing on the BLE path dials out.
- **Cost.** Durable Objects bill incoming WebSocket messages at 20:1, and
  outgoing messages are free. A 2-player run is about 28 incoming messages a
  second, so about 5,000 billed requests an hour. Duration is billed only while
  a handler runs, because the sockets are hibernatable. The free plan's
  100,000 requests a day covers about 20 two-player hours a day. On the paid
  plan the cost is about $0.001 per room-hour beyond the included million
  requests a month (estimate from the published rates and the measured message
  rates).
- **Latency.** Each packet takes two hops, guest to DO and DO to host. The DO
  is placed near whoever creates it first, which is usually the host. The
  overhead against a direct path is likely tens of milliseconds (estimate). The
  game predicts its own movement and interpolates everyone else, so this is
  well inside what it hides (measured at 250 ms one-way with no enemies).
- **Why not WebRTC, (b).** Data channels would cut one hop and could carry
  snapshots unordered. In exchange they need a signalling flow, STUN, and a
  TURN fallback for the 10 to 20 percent of pairs behind symmetric NAT (an
  industry estimate, not measured here). TURN is billed per GB, and the
  failures land on the hardest networks to debug. Revisit only if relay latency
  measures badly between real distant players.

  Superseded for the owner's case: everyone plays in one place, mostly on one
  wifi network, and the relay sits on the mainland. See "Peer to peer over
  WebRTC" below.

## What shipped with this doc

- **Play online** on the start menu opens `src/ui/onlineMenu.ts`, where the
  player chooses **Host online game** or types a code and presses **Join**.
- `src/app/roomCode.ts` makes 4-character codes from 32 unambiguous characters
  (no I, O, 0 or 1) with `crypto.getRandomValues`. Parsing forgives case,
  spaces and dashes and rejects anything else. A code maps to relay room
  `online-<CODE>`, inside the beta-slug namespace.
- The host lobby shows the code in large type. A guest waiting on a code sees
  "Waiting for the host of CODE…", so a typo is visible.
- `resolveWsBaseUrl` now dials `SITE_ORIGIN` from inside the native shell
  (`src/app/workerOrigin.ts`, shared with `stateShare`), so the APK can reach
  the relay. This is untested on a phone.
- A WebSocket open failure now reads "can't reach the online server", and a
  join whose transport fails to start says so instead of hanging.
- The reconnect banner says "Connection dropped" rather than "Bluetooth
  dropped".
- Joiners without Bluetooth (iPhones, Firefox) are pointed at Play online.

## Reliability (the follow-up PR)

The behaviour below is measured by `e2e/ws-online-reliability.mjs`, which puts
`e2e/ws-fault-proxy.mjs` between the pages and the relay.

- **Link watchdog (online only).** The guest pings the host once a second on
  the data lane (`Ping`/`Pong`, protocol 12) and counts silence from the host's
  last byte (`src/app/linkHealth.ts`). After 2 s of silence the HUD chip reads
  "Weak connection". After 5 s the guest reconnects even though its socket is
  still open. With the socket frozen for 15 s, the chip warned at 2.4 s, the
  guest reconnected at 5.2 s, and play resumed on the same avatar 0.4 s after
  the network came back. Bluetooth keeps its own drop detection and sends no
  pings.
- **Link chip.** A dot and the round trip ("84 ms"). It turns amber over 250 ms
  and reads "Weak connection", "Reconnecting…" or "Disconnected" when those
  apply. The host's chip shows its worst player's round trip, which each guest
  reports in its Ping.
- **Host left, or only the line.** A door closed and a line that broke are two
  things, and the relay says which (`host-` with `remote` or `error`). A host who
  closed it has left: HOST LEFT at once, the same menu their Bye uses. One whose
  line broke gets a minute to come back (`HOST_AWAY_MS`), and the guest reads
  "The host dropped out — waiting…" meanwhile. The relay may be long in noticing: a
  phone that goes into a lift says nothing. So a guest who has dialled again, was let
  in, and then got no answer for two seconds reads the same. Said once, it stands until the
  game goes on or the guest's own line breaks: a host who is back at the door has not
  answered yet. A guest whose own line was down at
  the moment the host left is told on the next dial (`nohost` with `left`). A slow
  or lost frame never ends the run. A host the relay still lists but that never
  answers gives up after 90 s as CONNECTION LOST, in the lobby ("Lost the connection to
  the host") as in the run. The lobby says whose line it is in the same words as the run. Over Bluetooth a Hello can go unheard, so a guest who is back on the line says
  it again every two seconds, nine times at most. Online it is said once: nothing gets
  lost there, and a host who wakes up need not answer nine. No online text says Bluetooth:
  `LINK_COPY` words each message per medium.
- **Room codes.** `hostOnline` (`src/app/onlineSession.ts`) tries up to three
  codes, because a held code and a dropped network fail the same way in the
  browser. Only after every attempt fails does it show the reason with Retry and
  Back to menu. The code and Start appear only once a room is open. A guest
  whose code nobody hosts sees "No game with that code" and Back to menu after
  10 s (`watchForHost`).
- **A code that sends itself.** "Send it" in the host's lobby passes on `/?join=<code>`
  (`src/app/invitation.ts`). The page behind it asks ("Join K7QX") and dials only after
  that tap, so whatever else opens links takes no seat; then the address forgets the code.
- **Relay boundary.** `/ws/:room` refuses names outside
  `^([a-z0-9-]+~)?[A-Za-z0-9-]{1,64}$` with 400. A room admits
  `MAX_PLAYERS` (8) clients and refuses the next with 409. A frame over 64 KiB
  plus the peer-id header closes its sender with 1009. A host that rejects a
  player (version, full lobby, expired rejoin) sends `drop`, and the relay
  closes that socket with 4003. `e2e/ws-relay.mjs` checks each of these against
  the real Durable Object.

- **The way back.** Each transport makes up a name of 128 random bits
  (`newCaller`) and says it on every dial. With it the relay gives a caller its own
  old seat back even while it still counts the old line, which on a changed network
  can take minutes to die; anybody else gets the 409. A guest's name stays in the
  page's memory and on the relay's side of the line, and goes with them; a host's
  also stands in the captain's log, below. The host knows a
  guest by a digest of theirs, which is the same from line to line. (It is part of
  the address, so it does stand in the Worker's own request log, beside the room
  code. It is of no use once the page, or the log, is gone.) A host dials its own room again by
  itself, for as long as it hosts: after 0.25, 0.5, 1 and 2 s, then every 5 s. Once
  the code has opened nothing for two seconds, the lobby and the menu say so.
- **Lines fall.** Measured on the live site on 2026-12-27, from behind our own proxy,
  so we do not know how often a phone's road does it. A line on which nobody speaks
  went after 300 s, ten times out of ten. Lines in full use went too: two rooms with
  traffic every second lost theirs after 43 and 45 minutes, with no update near. So
  the way back is the cure, and the murmur only makes the need for it rarer.
- **The murmur.** A game on direct links has nothing to say to the relay, nor has a
  host alone in a lobby. So both ends send `ping` every 25 s, and the Durable Object's
  auto-response answers `pong` without waking up. It is the answer that counts: a line
  that only spoke and was never spoken to fell like the silent ones, only later. It is
  also how a dead line is found out: three murmurs unanswered, on a relay that has
  answered before and with the page awake all the while, and the line is left for a
  new one (close code 4005, which says that it is no goodbye).
- **The captain's log.** The run is in the host's page and nowhere else, so a reload
  used to end it for everybody. The host of a coded room now writes it down on their
  own phone (`src/app/captainsLog.ts`): the world, every seat with its secret, the
  code, and the page's name at the relay. It is written every 10 s and on a new floor
  or a new friend, between two frames, and once more as the page goes. A page that got
  that last line down hangs up with 4005 and not with a goodbye, so the crew waits its
  minute. The start menu then offers "Back to your game" first, and says which room,
  which floor, with whom and how long ago. Back in, the host asks for the old code twice before
  trying another; everybody's seat is kept for the five minutes that any lost player gets.
  - *When there is no way back:* the run is over; the host chose Main menu; an hour has
    passed; the log is from a game with another `SAVE_VERSION`, `PROTOCOL_VERSION` or
    level generator (the checksum); or another page on this phone hosts right now. A
    Web Lock says so. It is taken when the button is pressed, before the room is
    opened, so of two pages with the button on them one has the run and the other is
    back at its menu. A beta keeps a log of its own, as it has rooms of its own.
  - *A full phone:* then there is no log, and a page that goes says goodbye as before.
  - *What is in it that is secret:* the page's name at the relay and the seats' tokens.
    They are in this phone's storage and in no link, dump or snapshot.
  - *What it cannot do:* bring back the moments after the last line, when the page dies
    without a word. The crew then sees the station jump back by up to 12 s: ten between
    two lines, and two that a line waits for a quiet moment.
- **A page that is no more has not said goodbye.** When a page crashes, or the phone
  takes it for the room, Chrome hangs up in its name with code 1001. The relay took that
  for a goodbye, and the crew read HOST LEFT a fifth of a second after the crash. It is a
  broken line now, with its minute (`goodbyeOrBroken`). Our own pages say goodbye with
  1000, and the ones from before that with no code at all.
- **An update never catches both sides at once.** A page from before the names, or a
  relay from before them, plays as it did: the guest's blink costs a rejoin, and a
  host is let back in as soon as the relay has seen the old line go. An older relay
  never answers a murmur and is not left for that.

- **Sharing online moments.** An online host arms the `?state=` ring like a
  solo run. Its ring records every player's commands, so the guest replays as
  a scripted slot, and the e2e link replayed green with both players. When a
  run-up cannot replay (the host edits its world between ticks, as when a
  dropped guest's body expires), the share goes up as a still and the console
  says why. Guests do not share; they do not own the world.

## Peer to peer over WebRTC

The owner plays with his nephews in Hawaii, everyone in one house or hotel,
mostly on one wifi network and some on cellular. The relay cannot be near
them. Honolulu (HNL) cannot host a Durable Object, and a room created from
there is placed in San Jose ([where.durableobjects.live](https://where.durableobjects.live/colo/HNL)).
Every relayed packet then crosses the Pacific twice: about 100 to 110 ms
added round trip for players who sit in the same room (inferred from the
~50 ms HNL to San Jose ping on [WonderNetwork](https://wondernetwork.com/pings/Honolulu/San%20Jose)).
A `locationHint` cannot help. No hint covers Hawaii, and `wnam` can place the
room in Dallas, which is further. Room codes are fresh per game, so a room is
never pinned to where it was first used.

So online play is now peer to peer where it can be, with the relay as the
fallback (`src/net/transport/rtcTransport.ts`, #155).

- **Topology.** Host star, up to 8 players. Each guest opens one
  RTCPeerConnection to the host. The relay still announces who is in the room
  and carries the offer, answer and ICE candidates, behind a one-byte lane tag
  on its binary frames.
- **Two data channels.** `ctl` is reliable and ordered: the framed stream for
  Hello/Welcome/Reject, LobbyState, GameStart/Go, Bye, Events, Inventory,
  State and edge inputs. `fast` is unordered with `maxRetransmits: 0`: one
  whole message per datagram for snapshots, input bundles and Ping/Pong. A
  message over `MAX_DATAGRAM` (1100 B) goes on `ctl` rather than splitting.
- **Redundant input.** Every Input message carries the newest four records
  (`INPUT_REDUNDANCY`). The host folds each record once by its seq
  (`src/app/inputGate.ts`), so a lost datagram costs nothing unless four in a
  row go. Taps with no held state (roll, throw, hotbar, mod swap, draft pick)
  also go on `ctl`.
- **The LAN first.** ICE ranks host candidates first, so two devices on one
  wifi network connect directly, with no STUN mapping and no internet
  hairpin. STUN is `stun.cloudflare.com:3478`, for players on different
  networks. There is no TURN.
- **Fallback.** A link that has not opened within 3 s puts that peer on the
  relay. This covers symmetric NAT, hotel wifi with client isolation (host
  candidates fail and the router does not hairpin), and a browser without
  WebRTC. A link that closes, fails ICE, or goes 2 s without a byte moves that
  peer to the relay mid-run. Heartbeats keep an idle link's clock fed. The
  session does not drop: the peer keeps its slot and avatar, and both sides
  stop using the link. `?p2p=0` on the host keeps every peer on the relay; on a guest it keeps that
  guest there, and the host stops offering it a direct link.
- **The relay may go.** A direct link does not need the relay any more. When either
  end's line to it breaks, or the relay is started again, the sessions hear nothing
  of it: the link is `adrift`, the host's transport and the guest's each see to their
  own line, and a peer that comes back into the room under the same id is moored to
  the link it had. Only if the direct link dies as well is the peer gone. One end may
  have lost the link while the other still holds it, so whoever meets a peer anew says
  `new` first, and the other lets go of what it had.
- **The last word.** A goodbye goes over the direct link, and "they are gone" over the
  relay, and either may be there first. So who leaves waits until the goodbye is off
  the phone (half a second at most, and not at all when the page is going)
  before hanging up on the relay, and who is told by the relay that a peer is gone
  gives the direct link a quarter of a second to say why. A line that is only being
  dialled again hangs up with 4005, which is no goodbye. A relay that is slow to
  answer is waited for longer each time (2 s, 4 s, up to 32 s), or a road that takes
  three seconds would be hung up on for ever.
- **Back to P2P.** A peer on the relay does not stay there. The host retries a
  direct link after 5 s, 15 s, then every 60 s, and the peer moves back the
  moment one opens, so a wifi blip or a locked phone costs seconds of relay
  play, not the rest of the run. A link that held for a minute starts the
  next round of retries from 5 s again.
- **Nothing reordered, little lost.** Moving down to the relay loses what was
  in flight on the dying link. The host says the admission again (Welcome,
  GameStart, Go, inventory), so a "play again" lost in the switch still lands;
  the guest resends taps the host has not acknowledged; the host folds each
  record once, so the repeats are harmless. As a backstop, a guest that sees
  a second of snapshots from another run asks for its admission again. Moving
  back up, the direct link is faster than the relay, so each side sends a
  `p2p` marker behind its last relay frame, and the other side holds its
  `ctl` messages until the marker lands.
- **What the player sees.** The link chip reads "P2P 42 ms" or "Relay 88 ms".
  `sporefall.session()` reports `link.path`, the ICE candidate types per link
  (`pairs`), and the guest's `predictionCorrections`.
- **Bluetooth still needs no internet.** An all-Android group can play over
  Bluetooth with no network at all, which is the zero-lag option. iPhones
  cannot do Web Bluetooth, so a mixed group plays online.

### Prerequisites fixed first

- The host's single input gate dropped a reliable roll that arrived after a
  later unreliable input. Held state and edges are now gated apart: held state
  takes only a newer seq, and edges fire once per record seq inside a 256-seq
  window (`netInputGate.test.ts`).
- "Play again" resets the client's newest-snapshot tick, so a late snapshot
  from the previous run applied and froze the new one. Snapshots and GameStart
  now carry the host's run epoch, and the client drops a snapshot from another
  run (`netSnapshotEpoch.test.ts`).

### Measured

`scripts/netlab/measure.mjs` runs the real host and guest sessions in two
Chromium contexts inside a network namespace, with `netem` delaying and
dropping relay traffic and P2P traffic separately (`scripts/netlab/README.md`).
Each row is 60 s of a scripted guest walking and tapping attack. The relay row
is the game before this change, apart from the input bundles. Added RTT and
loss are end to end; loss is one way. The Hawaii row puts the relay across
the Pacific (+110 ms, 1.5% loss) and P2P on a clean LAN.

| profile | path | RTT p50 / p95 (ms) | jitter (ms) | snapshot gap p95 (ms) | corrections / min | taps lost |
|---|---|---|---|---|---|---|
| clean | relay | 4.2 / 6.4 | 2.6 | 102.3 | 20 | 0 of 216 |
| clean | p2p | 2.8 / 3.9 | 1.5 | 101.3 | 2.9 | 0 of 216 |
| +80 ms | relay | 85.7 / 87.6 | 2 | 102 | 36.2 | 0 of 217 |
| +80 ms | p2p | 83.7 / 85.2 | 1.6 | 101.4 | 57.1 | 0 of 216 |
| +80 ms, 2% loss | relay | 85.5 / 136.8 | 8 | 105.4 | 65.7 | 0 of 217 |
| +80 ms, 2% loss | p2p | 83.4 / 86.7 | 2.6 | 102.8 | 49.5 | 0 of 217 |
| +80 ms, 5% loss | relay | 88.3 / 501.7 | 52.6 | 152.4 | 137.1 | 9 of 214 |
| +80 ms, 5% loss | p2p | 83.7 / 86.7 | 2.1 | 199 | 40 | 0 of 217 |
| Hawaii (relay +110 ms, 1.5% loss; LAN P2P) | relay | 116 / 187 | 51.9 | 137.9 | 69.5 | 0 of 217 |
| Hawaii (relay +110 ms, 1.5% loss; LAN P2P) | p2p | 2.6 / 3.7 | 1.4 | 101.7 | 20 | 0 of 216 |

- **Round trip and jitter.** With the same added delay on both paths, P2P
  matches the relay's median and keeps its p95 and jitter flat under loss. On
  the relay a lost TCP segment stalls everything behind it until it is resent
  (p95 502 ms at 5% loss). Jitter is the p95 minus the p50 of each snapshot's
  lateness against its host tick. A lost P2P snapshot shows up instead as a
  200 ms gap (snapshot gap p95).
- **Hawaii.** On one wifi network P2P takes the round trip from about 120 ms
  to a few milliseconds.
- **Taps.** No attack tap was lost on P2P at any loss rate. At 5% loss the
  relay lost 9 of 214: a TCP stall delivers several taps inside one host
  tick, and they merge into one attack.
- **Rubber-banding is noisy.** Two runs of the same row differ by up to
  40 corrections a minute, so read only large differences.
  Corrections grew with latency on both paths, though walking alone produced
  none on a clean link. The cause, since found and fixed: the host repeats the
  last input while the next is late, and the guest then replayed that input
  again on top. It now goes by the host's clock (see below). Rolls were not
  predicted at all then and snapped on any link; the bench left them out.

### A guest's own figure

What a guest sees of themselves is their own guess, borne out or corrected at
each snapshot (`NetClientSession.reconcile`). Four rules keep it from jumping:

- **Replay by the host's clock, not by its receipts.** The host takes one step a
  tick, heard or not, so its tick says which of our inputs it has already
  walked. The quickest letter of the last half second says how far its clock
  runs ahead of ours.
- **Step out of the wall first.** Positions travel in 1/32 tiles, which puts
  whoever touches a wall a hair inside it, and from in there no step along it
  is allowed.
- **Never move the figure to the truth, move the drawing.** The figure goes on
  from where the host has it; what is drawn lags behind and catches up in small
  steps. Moving the figure itself dragged it into door jambs.
- **Begin a roll on the press** (`src/app/ownRoll.ts`) and give it back if the
  host says no. Setting off, turning, stopping and rolling are sent at once
  rather than on the every-other-tick turn, so both ends take them alike.

### TURN, if wanted later

Without TURN, two peers whose NATs both refuse hole punching play over the
relay: most often a guest on a cellular carrier's NAT reaching a host on
another network, or a hotel network that isolates clients and does not
hairpin. On one house wifi network none of this applies. Cloudflare Realtime
TURN costs $0.05 per GB after 1,000 GB free each month
([pricing](https://developers.cloudflare.com/realtime/turn/faq/)). A guest
receives about 3.6 KB/s, about 13 MB an hour, so the free tier covers tens of
thousands of guest-hours a month. Adding it needs a TURN key and a Worker
route that mints short-lived credentials for `iceServers`.

## What's left

1. **Share link.** Add `?join=CODE` so a host can send a link instead of reading
   the code out.
2. **Host migration** stays out of scope. The host owns the only authoritative
   world. Migration would mean shipping that world to a new host mid-run, which
   is the `?state=` machinery and a separate design.
