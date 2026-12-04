# App ↔ ICM Bluetooth protocol

What the in-cab module (ICM) firmware needs so the phone app can show live trailer status.
Builds on the command table in the firmware repo's `docs/pairing.md` and items 3, 16, 17 and 24 of
`docs/system_plan.md`. Commands marked **new** are additions proposed here.

Status: the app side is built (`src/bluetooth/protocol.ts`). The firmware side isn't yet.

## Advertising

- Device name: `WireLess-ICM`, exactly. The app finds the ICM by name only.
- The service UUID doesn't need to be advertised: a 128-bit UUID and the name don't both fit in one
  31-byte advertising packet.

## GATT service

| Item | UUID | Properties |
|---|---|---|
| Service | `b5d1d7ee-0884-45e0-8793-65930ee6f5e8` | |
| Command (app → ICM) | `b5d1d7ef-0884-45e0-8793-65930ee6f5e8` | Write (with response) |
| Events (ICM → app) | `b5d1d7f0-0884-45e0-8793-65930ee6f5e8` | Notify (add a CCCD / `BLE2902`) |

These replace the example UUIDs in `ICM_BLE_Test.ino`.

## Message format

Plain UTF-8 text, so everything can be tested from nRF Connect before the app is involved.

- **App → ICM:** one command per write, no line ending. Commands can be longer than the MTU; the
  phone then uses a long write, and the ESP32 BLE stack delivers the whole value to `onWrite` at once.
  Ignore a trailing `\r` or `\n` if one is there (handy when typing in nRF Connect).
- **ICM → app:** every message ends with `\n`. A message can be split across notifications. The
  app joins the pieces until it sees `\n`, so long lines work even at the 20-byte default MTU.
  Send each message's pieces back to back, not interleaved with another message.
- The app requests a 247-byte MTU on Android; iPhones pick their own (usually 185).
- Words are separated by single spaces. `<MAC>` is `AA:BB:CC:DD:EE:FF`. A list is comma-separated
  with no spaces, and `-` means an empty list.
- The app ignores lines it doesn't recognize, and unknown `key=value` fields in `STAT`, so new
  fields can be added without breaking older apps.

## App → ICM commands

| Command | Meaning | Reply |
|---|---|---|
| `LIST` | Send the paired OTMs | `PAIRED` lines, then `OK LIST`, then current state (see below) |
| `TIME <unix seconds>` **new** | Phone's clock, for log timestamps (plan item 24) | None |
| `FLASH <MAC>` | Identify an OTM (pairing) | `OK <MAC>` / `FAIL <MAC>` |
| `LABEL <MAC> <SIGNALS> <label text>` | Name an OTM and set its signals | `OK <MAC>` / `FAIL <MAC>` |
| `DONE` | Finish pairing | `OK DONE` |
| `REMOVE <MAC>` | Remove an OTM (plan item 5) | `OK <MAC>` / `FAIL <MAC>` |
| `SILENCE` **new** | Silence the alarm that's sounding, same as pressing the ICM button during an alert (plan item 17) | `OK SILENCE` |

On every connection the app sends `TIME`, then `LIST`. The app sends `SILENCE` when the driver taps
**Silence alarm**. The pairing commands aren't sent by the app yet. Reply `ERR <reason>` **new** to
anything the ICM can't parse.

`SILENCE` only stops the sound. Alerts stay active, and the LEDs stay on, until each fault clears and
the ICM sends `CLEAR`. A critical alert comes back after the silenced period, as in plan item 17. When
it does, send its `ALERT` line again so the app shows the Silence button again.

## ICM → app messages

### Paired list
```
PAIRED <MAC> <SIGNALS> <online|offline> <label text>
OK LIST
```
- `<SIGNALS>`: `RUN`, `LEFT`, `RIGHT`, `BACKUP`, e.g. `RUN,LEFT`.
- `OK LIST` **new** marks the end of the list. The app drops any OTM that wasn't in it, so a removed
  module disappears from the screen.

### OTM status — `STAT` **new**
```
STAT <MAC> link=<online|offline> rssi=<dBm> feeds=<A|B|AB|-> fault=<OUTPUTS> cap=<mV> fw=<version>
```
Example: `STAT AA:BB:CC:DD:EE:01 link=online rssi=-62 feeds=AB fault=- cap=5120 fw=0.3.1`

| Field | Meaning | Source in the plan |
|---|---|---|
| `link` | ICM is hearing this OTM's status reports | items 11, 15 |
| `rssi` | Signal strength of the OTM's last packet at the ICM, in dBm | item 24 |
| `feeds` | Which 12 V feeds are present (`AB` = both, `-` = neither) | item 13 |
| `fault` | Outputs with a lamp fault: `RUN`, `STOP` (stop/turn, OUT2), `BACKUP` | item 14 |
| `cap` | Supercap voltage in millivolts | item 16 |
| `fw` | OTM firmware version | items 16, 23 |

- Send one `STAT` per paired OTM right after `OK LIST`, then again whenever anything in it changes.
  Repeat no more than about once a second per OTM, to leave radio time for ESP-NOW (item 3).
- Fields can be left out; the app keeps the last value it got. So a change can be sent as just
  `STAT <MAC> fault=STOP`.

### Truck signals — `LIGHTS` **new**
```
LIGHTS <SIGNALS>
```
The truck signals that are on right now, e.g. `LIGHTS RUN,LEFT`, or `LIGHTS -` when all are off.
Send it after `OK LIST` and whenever it changes, after the check-pulse filter (item 18). Don't send it
at the 50 ms ESP-NOW rate: only on change.

### Alerts — `ALERT` / `CLEAR` **new**
```
ALERT <CRITICAL|URGENT|WARNING> <CODE> <MAC|-> <optional detail text>
CLEAR <CODE> <MAC|->
```
| Code | Level | Plan item |
|---|---|---|
| `VERSION_MISMATCH` | CRITICAL | 23 |
| `UNPLUGGED` | URGENT | 12 (`POWER_LOST`) |
| `LINK_LOST` | URGENT | 11 |
| `FEED_LOST` | WARNING | 13 |
| `LAMP_FAULT` | WARNING | 14 |
| `NO_RESPONSE` | WARNING | 15 |

- `<MAC>` is the OTM it's about, or `-` for the whole trailer.
- One alert is active per code + MAC. Sending the same pair again replaces it. `CLEAR` removes it
  when the fault goes away.
- Send every active alert again after `OK LIST`, so a phone that connects late sees them.

### Pairing replies
`FOUND <MAC>`, `LOST <MAC>`, `OK <MAC>`, `FAIL <MAC>`, `OK DONE` as in `pairing.md`. The app
parses these but has no pairing screen yet.

## Example session
```
app → LIST
ICM → PAIRED AA:BB:CC:DD:EE:01 RUN,LEFT online left turn and brake light
ICM → PAIRED AA:BB:CC:DD:EE:02 RUN offline rear running light
ICM → OK LIST
ICM → STAT AA:BB:CC:DD:EE:01 link=online rssi=-58 feeds=AB fault=- cap=5120 fw=0.3.1
ICM → STAT AA:BB:CC:DD:EE:02 link=offline
ICM → LIGHTS RUN
ICM → ALERT WARNING NO_RESPONSE AA:BB:CC:DD:EE:02
...
ICM → LIGHTS RUN,LEFT
ICM → STAT AA:BB:CC:DD:EE:01 fault=STOP
ICM → ALERT WARNING LAMP_FAULT AA:BB:CC:DD:EE:01 open circuit
```

## Testing without the app

1. Flash the ICM with the service above.
2. In nRF Connect, connect to `WireLess-ICM`, enable notifications on Events, and write `LIST` as
   text to Command.
3. Check that each reply line ends with `\n` and matches the formats here.

To test the app before OTMs exist, the ICM can answer `LIST` with fixed fake lines like the example.
