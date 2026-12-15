# App Handoff: Building Wire[Less] Around the Real Hardware

Prepared 2026-12-01 by the firmware team for the app developer.

This document is the plan for the next phase of the app. It explains the problem we're solving, how the
hardware works, every decision that's been made, what in the current app carries forward, and what to
build next, in order. The exact Bluetooth format is in [`app_protocol.md`](app_protocol.md); this file
explains how the app should use it.

The current app is a strong starting point: sign-in, account screens, the Bluetooth layer and the
visual design are solid and stay. What changes is the **model**: the app was built around "equipment"
(a truck + trailer linked to one Bluetooth device), and the hardware design is a **company's
trailers, each with an in-cab module that manages that trailer's lamps**.

---

## 0. How to use this document

**Developer:** read sections 1–4 once for context, then work through the milestones in section 12.
Sections 6–11 are the reference for each milestone.

**Claude (or any AI assistant) working in this repo:**

1. Treat this file and `docs/app_protocol.md` as the plan of record. Before starting a task, find the
   milestone it belongs to (section 12) and the sections it references.
2. **Never change the protocol** (`app_protocol.md`) from the app side. If something there is missing,
   unclear or seems wrong, stop and tell the developer to ask the firmware team. Every detail in the
   protocol is confirmed; timing values (timeouts, thresholds) may still be tuned in hardware testing,
   so keep them as named constants.
3. Follow `AGENTS.md`: Expo SDK **58**; check the versioned Expo docs before using any Expo or React
   Native API; use `npx expo install` for packages; run `npx expo lint` and `npx tsc --noEmit` before
   calling a task done.
4. Libraries that touch native code (Bluetooth, background work, notifications) must be checked against
   their current docs and SDK 58 / the New Architecture before use. Don't rely on memory for APIs.
5. Until the ICM firmware has Bluetooth, everything is built and tested against the **mock ICM**
   (section 9). Keep the mock in step with the protocol.
6. When this document and the code disagree, the document describes where we're going; the code
   describes where we are. Ask before deviating from the document.

---

## 1. The problem

**Client:** Professional Cemetery Services runs a fleet of Ford F-450 trucks that tow trailers
(testing is on a 2018 F-150). The trailer's 7-pin connector is a failure point: they replace
connectors about yearly, and when the lamp circuits fail, the trailer's lights fail.

**Goal:** carry the trailer **lamp signals** (running, left turn/stop, right turn/stop, later backup)
**wirelessly** from the truck to the trailer, so the lamps no longer depend on the 7-pin lamp
contacts. Power, ground and brake stay hardwired with redundant wires.

**Fleet reality:** trailers move between trucks and drivers. The in-cab module **travels with its
trailer** and plugs into whichever truck is towing it. So in the app, the thing you manage is a
**trailer**, not a truck.

This is a Rose-Hulman ECE capstone (Team 11). The firmware repo is
`RHIT-Capstone-Team-11/Wireless_Trailer`; its `docs/` folder (`problem_definition.md`,
`system_plan.md`, `pairing.md`, `app_protocol.md`) is the source of truth for system behavior.

## 2. How the system works

```
 Truck's trailer module (TRM)
   │ lamp signals, tapped by an interposer cable
   ▼
 ICM (in-cab module) ──── ESP-NOW radio, 2.4 GHz ────►  OTM ─ lamp
   │  travels with the trailer                          OTM ─ lamp     one OTM per lamp,
   │                                                    OTM ─ lamp     up to 16 per trailer
   │ Bluetooth LE                                       ...
   ▼
 Phone app (this repo)  ── internet ──  Supabase (company accounts, trailer list, history)
```

- **ICM (in-cab module):** reads the truck's lamp signals and broadcasts them 20 times a second to the
  trailer's lamp modules. It has a speaker and LEDs for driver alerts, a button (**SW3**) and Bluetooth
  for the app. **It is the only thing the app talks to over Bluetooth.**
- **OTM (on-trailer module), called a "lamp" in the app:** one per trailer lamp. It drives its lamp
  from the signals it was assigned, reports its health (12 V feeds, lamp faults, supercap voltage) to
  the ICM, and keeps a history log. If the trailer loses power, its supercap lets it report
  `POWER_LOST`.
- **The app's jobs:** add trailers to the company; set up a trailer's lamps (pairing, labeling,
  assigning signals); show live status and alerts; download diagnostic logs; update firmware; manage
  the company's users (admins).

## 3. Glossary

| Term | Meaning |
|---|---|
| **Company** | The client's account. All trailers and users belong to one company |
| **Admin / Driver** | User roles. Admins change things; drivers view status, get alerts and silence alerts |
| **Trailer** | One ICM and its lamps. Identified by the ICM's **serial** |
| **ICM serial** | The ICM's factory MAC (`AA:BB:CC:DD:EE:FF`), sent in its Bluetooth advertisement. The only identity the app uses for an ICM |
| **Lamp** | One OTM. Identified by its MAC. Has a **label** and **signals** |
| **Label** | Free-text lamp name, up to 48 characters, e.g. "left tail light" |
| **Signals** | Which truck signals a lamp follows: `RUN`, `LEFT`, `RIGHT` (`BACKUP` later) |
| **Bonding** | Phone ↔ ICM Bluetooth trust, done once per phone by pressing SW3. In the UI call this **"Add trailer" / "Connect"**, not "pair" |
| **Pairing / lamp setup** | ICM ↔ lamp. In the UI call this **"Set up lamps"** |
| **Trip** | One power-on of the ICM. Log timestamps are "trip number + seconds since power-on" |

The current code uses "pair" for the phone ↔ ICM link. Since "pairing" now means lamp setup, please use
the words above in the UI and in code names to avoid confusion.

## 4. Where things stand

### Firmware (December 2026)

- ESP-NOW link and the lamp-output module exist; the lamp outputs pass their on-board tests.
- **Bluetooth is not built yet on the ICM.** The protocol is fully specified, so the app is built
  against a mock ICM (section 9) and switched to the real one when it's ready. The firmware team will
  let you know, and the ICM side can be checked with nRF Connect first.

### App (current `main`)

Built and working well:
- Supabase sign-in/sign-up, profile, change password, log out everywhere, delete account, with sound
  row-level security.
- A careful Bluetooth layer (`src/bluetooth/`): permissions, adapter state, scanning, connect timeout,
  already-connected detection, user-friendly errors, and a Web Bluetooth version.
- Expo Router navigation with protected routes, and a consistent design system (`theme.ts`,
  `components/ui.tsx`).

Built for the earlier model, to be reshaped:
- "Equipment" (truck + trailer names) linked to a Bluetooth device ID, per user.
- Home's System status section is placeholder content.
- No commands are exchanged with the ICM yet (that's this phase).

---

## 5. Decisions

All decisions below were made by the firmware team on 2026-12-01. Protocol details are in
`app_protocol.md`; this table is the summary.

### Connection and identity

| # | Decision |
|---|---|
| D1 | The ICM advertises the **trailer name** (max 24 characters). New ICMs show `New Trailer XXXX` until named |
| D2 | The ICM is identified by its **factory MAC (serial)** in the advertisement's manufacturer data (company ID `0xFFFF`). Phone Bluetooth IDs are not used as identity |
| D3 | Version check with a `VERSION` command on connect |
| D4 | Bonding: press **SW3** → 30 s window → phone's system pair prompt. Up to 8 phones per ICM; the least recently used is replaced |
| D5 | **One phone connected per ICM** at a time. A connected ICM stops advertising, so busy trailers don't appear to other phones |
| D6 | Big transfers (logs, firmware) use a binary **Data** characteristic; everything else is text |

### Lamp setup

| # | Decision |
|---|---|
| D7 | `PAIR START` / `FLASH` / `LABEL` / `DONE` / `PAIR CANCEL`. **Each lamp is saved at its `OK`**, so a dropped phone loses at most the lamp in progress |
| D8 | One lamp blinks at a time; selecting another stops the first (no error) |
| D9 | `FOUND` includes signal strength; list strongest first |
| D10 | A lamp **can't follow both LEFT and RIGHT** (they share an output; it would blink with both turn signals) |
| D11 | **BACKUP** is shown greyed out, not selectable, with "Not implemented yet" |
| D12 | Max **16 lamps** per trailer |
| D13 | Removing reports whether the lamp was reset; if not (`NOT_REACHED`), tell the user to press the lamp module's button before reusing it. "Remove all" needs type-to-confirm |
| D14 | Pairing failures include a reason (`FAIL <MAC> <REASON>`), shown as friendly text |
| D14b | Admins can also **blink a lamp that's already set up** ("Find this lamp") with `FLASH`. The lamp ignores the truck's signals while blinking, so the app asks "Is the truck parked?" first and shows a **Stop** button (`FLASH STOP`); the blink ends after 60 s at most |

### Alerts and status

| # | Decision |
|---|---|
| D15 | Alerts arrive as `ALERT` / `CLEAR` events; the app also asks for all active alerts (`ALERTS`) on connect |
| D16 | Silence **one alert at a time** from the app (the ICM button silences all) |
| D17 | Levels: CRITICAL, URGENT, WARNING, INFO. "Lamp silent" stage 1 is INFO (in app only); stage 2 is WARNING. Trailer-wide alerts (`UNPLUGGED`, `LINK_LOST`, `LAMPS_MISSING`) appear once, not once per lamp; one lamp losing power alone is `LAMP_POWER_LOST` (urgent). Full list: protocol section 8.2 |
| D18 | Notifications: CRITICAL, URGENT, WARNING notify, **also in the background**. Users can mute WARNING; CRITICAL/URGENT can't be muted; INFO never notifies |
| D19 | Lamp status is pushed on change; a 1 s live stream runs only while the diagnostics screen is open |

### Logs, time and firmware

| # | Decision |
|---|---|
| D20 | Phone sends UTC time on every connect. Logs use trip # + seconds since power-on; real dates only for trips where a phone connected |
| D21 | Log download fetches **only new records** (cloud tracks the last record per lamp); records go to the cloud, and a CSV can be shared from the phone |
| D22 | Firmware: admins **upload releases to the cloud**; the user confirms the truck is parked; lamps first, ICM last; 3 retries per lamp, then "Retry failed lamps"; the ICM isn't updated until every lamp succeeds; SHA-256 check (signing later) |
| D23 | Firmware versions are date based (`2026.12.01`); the app compares only the **protocol number** |

### Accounts, data and scope

| # | Decision |
|---|---|
| D24 | **Company accounts.** All company users see all company trailers. One company per person |
| D25 | **Roles:** admins add/remove trailers, set up/edit/remove/blink lamps, update firmware, manage users; drivers connect, view status and alerts, silence alerts, and **download lamp logs**. Enforced by the app (the ICM accepts any bonded phone) |
| D26 | Joining: admin **email invites** and a **company join code** (admins can regenerate/disable it; joiners start as drivers). The first admin is set up by hand |
| D27 | The last admin can't delete their account or leave until another admin exists |
| D28 | Trailer name: **the cloud wins**. Admins rename anywhere; the app sends `NAME` to the ICM on the next connect |
| D29 | Cloud stores: trailer name + serial, **lamp-list snapshot** (updated on each connect, shown "as of"), **alert history**, log records, firmware releases |
| D30 | **Auto-connect** when the app opens / near a company trailer; keep reconnecting in the background. Pick the strongest-signal company trailer; the driver can switch from a "Nearby trailers" list |
| D31 | Android keeps the background connection with a permanent "Connected to <trailer>" notification; iPhone uses background Bluetooth mode |
| D32 | First release includes: background alerts, diagnostics log download, firmware updates. **Dark mode later** |
| D33 | Platforms: **iPhone + Android**. **Web is supported for admins** (users, trailers, alert history, logs, firmware releases; Bluetooth only where the browser allows). The Apple Developer account already exists |

---

## 6. Data: what lives where

| Data | Lives on | Notes |
|---|---|---|
| Lamps: MAC, label, signals | **ICM** (source of truth) | App reads with `LIST`; uploads a snapshot to the cloud on each connect |
| Live lamp status, active alerts | **ICM** | Read over Bluetooth; never stored as truth in the cloud |
| Trailer name | **Cloud** (wins) + ICM (advertised copy) | App pushes `NAME` when they differ |
| ICM serial | ICM (factory) + cloud | Links a cloud trailer to a physical ICM |
| Company, users, roles, invites, join code | Cloud | |
| Alert history, log records, firmware releases | Cloud | Written by whichever phone saw/downloaded them |
| Trip → real time mapping | Cloud | Recorded from each `TIME` reply |
| Bonding keys, phone Bluetooth IDs | Phone / ICM | Never in the cloud |

### 6.1 Cloud schema (Supabase, sketch)

A starting point. Check current Supabase docs for RLS, storage policies and invites before
finalizing. The existing `equipment` table holds test data from the earlier prototype; confirm with the
team, then replace it.

```sql
-- Companies and people ------------------------------------------------------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  join_code text unique,                      -- null = joining by code is off
  created_at timestamptz not null default now()
);

create table public.memberships (
  user_id uuid primary key references auth.users (id) on delete cascade,  -- one company per person
  company_id uuid not null references public.companies (id) on delete cascade,
  role text not null check (role in ('admin', 'driver')),
  created_at timestamptz not null default now()
);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  email text not null,
  role text not null default 'driver' check (role in ('admin', 'driver')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);

-- Trailers and their lamps ----------------------------------------------------
create table public.trailers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  icm_serial text not null unique check (icm_serial ~ '^([0-9A-F]{2}:){5}[0-9A-F]{2}$'),
  lamps_captured_at timestamptz,              -- when the lamp snapshot below was taken
  created_at timestamptz not null default now()
);

create table public.trailer_lamps (          -- snapshot, replaced on each connect
  trailer_id uuid not null references public.trailers (id) on delete cascade,
  mac text not null,
  label text not null,
  signals text[] not null,
  primary key (trailer_id, mac)
);

create table public.trip_clock (             -- from each TIME reply
  trailer_id uuid not null references public.trailers (id) on delete cascade,
  trip integer not null,
  icm_uptime_s bigint not null,
  utc timestamptz not null,
  primary key (trailer_id, trip)
);

create table public.alert_history (
  id uuid primary key default gen_random_uuid(),
  trailer_id uuid not null references public.trailers (id) on delete cascade,
  level text not null,
  type text not null,
  lamp_mac text,                              -- null for trailer-level alerts
  detail text,
  started_at timestamptz not null,
  cleared_at timestamptz,
  reported_by uuid references auth.users (id) on delete set null
);

-- Logs and firmware -----------------------------------------------------------
create table public.log_cursors (            -- "new since last download"
  trailer_id uuid not null references public.trailers (id) on delete cascade,
  lamp_mac text not null,
  last_record bigint not null,
  updated_at timestamptz not null default now(),
  primary key (trailer_id, lamp_mac)
);
-- Raw log records: Storage bucket `lamp-logs`, one file per download:
--   <company_id>/<trailer_id>/<lamp_mac>/<first_record>-<last_record>.bin  (16-byte records)

create table public.firmware_releases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  version text not null,                      -- e.g. 2026.12.01
  protocol integer not null,
  icm_path text not null, icm_size integer not null, icm_sha256 text not null,
  otm_path text not null, otm_size integer not null, otm_sha256 text not null,
  notes text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
-- Files: Storage bucket `firmware`, <company_id>/<version>/icm.bin and otm.bin

-- Helpers for policies ----------------------------------------------------------
create function public.my_company_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select company_id from public.memberships where user_id = (select auth.uid())
$$;

create function public.i_am_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships
    where user_id = (select auth.uid()) and role = 'admin'
  )
$$;
```

**Policy outline** (enable RLS on every table; `revoke all` then grant what's needed, as the current
migrations already do well):

| Table | Read | Write |
|---|---|---|
| companies | own company | admins: name, join code |
| memberships | own company | admins (role changes, removal); joining goes through RPCs below |
| invites | admins | admins |
| trailers | own company | admins (insert, rename, delete) |
| trailer_lamps, trip_clock, alert_history, log_cursors | own company | any member (phones upload what they saw) |
| firmware_releases + `firmware` bucket | own company | admins |
| `lamp-logs` bucket | own company | any member (upload); admins export |

**Functions needed:**
- `join_company(code)`: security definer; adds the caller as a driver if the code matches and they're
  in no company.
- Invite flow: sending an invite email needs the service role, so use an **Edge Function**
  (`invite-user`) that checks the caller is an admin. Accepting: on first sign-in, match pending
  invites by email and create the membership.
- `delete_my_account()`: update the existing function to **refuse when the caller is the last admin**
  (D27). Same check when an admin leaves or is demoted.
- `replace_lamp_snapshot(trailer_id, lamps jsonb)`: replaces `trailer_lamps` and sets
  `lamps_captured_at` in one transaction.

---

## 7. What to keep

These carry forward as they are or with small changes. Nice work here; it saves a lot of time.

| Keep | Where | Notes |
|---|---|---|
| Supabase auth and session | `src/auth/session.tsx`, `src/lib/supabase.ts` | Add company + role to the session (section 8.1) |
| Account screens | `src/app/settings/profile.tsx`, `security.tsx` | Security: add the last-admin rule (D27) |
| Bluetooth platform handling | `src/bluetooth/manager.ts` | Permissions, adapter state, scan cleanup, connect timeout, error messages: all still needed |
| Web Bluetooth | `src/bluetooth/manager.web.ts` | Needed for admins on web (D33) and handy for bench testing |
| Provider pattern | `src/bluetooth/connection.tsx` | Becomes the home of the ICM client (section 8.3) |
| Protected routing, modal flows | `src/app/_layout.tsx` | Extend with role-based guards |
| Design system | `theme.ts`, `components/ui.tsx`, `dialogs.ts`, `TabBar.tsx`, `Wordmark.tsx` | Extend (section 10) |
| Migrations style | `supabase/migrations/` | Same careful revoke/grant/RLS pattern for the new tables |

## 8. What to change

### 8.1 Accounts → company accounts

- After sign-in, load the user's **membership** (company + role). If none: a **"Join your company"**
  screen with "Enter company code" and "Waiting for an invite? Ask your admin to invite <email>."
- Expose `company` and `role` from `useSession()`. Hide admin actions for drivers (don't just disable
  them), and guard admin-only routes.
- Profile, password, log out everywhere: unchanged.
- Delete account: show the D27 message when the user is the last admin.

### 8.2 Equipment → trailers

- Replace `src/equipment/` with `src/trailers/` (cloud API for trailers, lamp snapshots, alert history,
  trip clock, log cursors).
- A trailer is **name + ICM serial**. Drop the truck field everywhere (the ICM moves between trucks).
- Phone Bluetooth IDs are only a local cache (e.g. in device storage) to speed up reconnecting; the
  serial is the identity.

### 8.3 Bluetooth layer → ICM client

| Today | Change to |
|---|---|
| `config.ts`: `DEVICE_NAME = 'WireLess-ICM'`, empty `SERVICE_UUIDS` | Protocol constants: service + 3 characteristic UUIDs, company ID `0xFFFF`, `PROTOCOL_VERSION = 1`, limits (section 12 of the protocol) |
| Scan matches by name | Scan filters on the **service UUID** and reads the **serial from manufacturer data** (company ID `0xFFFF` + 6 bytes). Name is display only |
| `connectToTrailer(onLost, deviceId?)` connects to the first ICM found if no ID | Connect to a **specific serial** only. Never connect to an unknown ICM except in "Add trailer" |
| Connect, then nothing | After connecting: request MTU (Android), bond (Android: create bond; iOS: triggered by the encrypted characteristic), subscribe to Events, run the connection sequence (protocol section 7) |
| `BluetoothProvider` inside the `(app)` tabs | Move up to wrap **all signed-in screens**, so trailer detail, lamp setup, diagnostics and updates can use it |
| Status: disconnected / connecting / connected | Add: `bonding`, `version-mismatch` (ICM older / app older), `wrong-device` |

Check the `react-native-ble-manager` docs (v12) for the exact names of the manufacturer-data field, MTU
request, bonding and notification APIs. On web, the advertisement isn't readable before connecting,
so web confirms the serial from the `VERSION` reply.

### 8.4 Screens

| Screen | Today | Change to |
|---|---|---|
| Home `(app)/index.tsx` | Status card, equipment list, placeholder health | Connected trailer card + active alerts + trailer list (section 9.2) |
| Add equipment `add-equipment.tsx` | Names + optional scan | **Add trailer** (admin): bond with SW3, name, save (section 9.3) |
| Menu `(app)/menu.tsx` | Notifications on/off switch | Notification preferences: "Warning alerts" on/off with a note that critical and urgent alerts always notify (D18) |
| Help `settings/help.tsx` | FAQ for the earlier model | Update FAQ: adding a trailer (SW3), setting up lamps, alerts, who can see data (company) |
| App settings | Permissions + version | Add notification permission status, and on Android explain the persistent notification (D31) |

### 8.5 Project setup

- Lint: add the ESLint setup `npx expo lint` expects, so `AGENTS.md`'s lint step works.
- EAS builds: add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` as EAS
  environment variables (`.env.local` is not uploaded to EAS, and `src/lib/supabase.ts` stops at
  startup without them).
- `app.json`: add `ios.bundleIdentifier` and `android.package`; add iOS background Bluetooth mode and
  the Android foreground-service setup (section 9.7). Check the SDK 58 config docs for exact keys.
- README: replace the placeholder-login and Expo Go notes. Bluetooth needs a **development build**;
  describe `.env.local` setup and the mock ICM switch.

## 9. What to add

### 9.1 Protocol layer and mock ICM (build this first)

Suggested structure (adjust names as you like):

```
src/icm/
  constants.ts      UUIDs, company ID, PROTOCOL_VERSION, limits, signal and alert enums
  messages.ts       parse(text) → typed event/reply; format(command) → text; label/name validation
  client.ts         IcmClient: one command at a time, timeouts, multi-line replies, event emitter
  transport.ts      interface Transport { connect, writeCommand(text), onEvent(text),
                                          writeData(bytes), onData(bytes), mtu, disconnect }
  transports/
    ble.ts          react-native-ble-manager
    ble.web.ts      Web Bluetooth
    mock.ts         in-memory MockIcm (below)
  data.ts           Data packets: 1-byte stream type + 4-byte offset; reassembly; CRC-32; SHA-256
  records.ts        16-byte log record decoding; CSV export
```

**IcmClient rules** (from protocol section 5.2):
- One outstanding command at a time; queue the rest.
- A reply is matched to the waiting command; **events** are routed to listeners even while waiting.
- Multi-line replies: `LIST <n>`, `ALERTS <n>`, `STATUS <n>` (count first, then n lines), `REMOVE ALL`
  (per-lamp lines, then `OK ALL`), `LOG` (header, Data packets, `LOG END`).
- Timeouts: 5 s default; 15 s for `LABEL`; 10 s per lamp for `REMOVE` / `REMOVE ALL`.
- Validate labels (1–48 chars, `A–Z a–z 0–9 space - ' / &`) and names (1–24 chars) before sending;
  filter input as the user types.

**Unit tests:** parser and formatter for every line in protocol sections 6–9, the multi-line reply
handling, and log record decoding. Use the test runner recommended for SDK 58 in the Expo docs.

**Mock ICM** (`transports/mock.ts`), switched on from a developer setting (e.g. "Use simulated
trailer", only in development builds). It should behave like the real ICM described in the protocol:
- Advertises one or more simulated trailers (name, serial, RSSI).
- Requires "bonding" the first time (simulate the SW3 window with a button in the dev menu).
- Answers every command with correct replies and timing; enforces the rules (16 lamps, `BAD_SIGNALS`
  for LEFT+RIGHT or BACKUP, `NOT_NOW` outside pairing, label validation).
- Pairing: emits `FOUND` for 3–6 fake lamps with varied RSSI, occasional `LOST`, `FAIL NOT_SELECTED`
  after the blink timeout (make the 60 s configurable so testing is quick).
- `REMOVE` sometimes returns `NOT_REACHED` (toggle).
- A scenario menu to trigger alerts: lamp fault, feed lost, lamp silent (INFO then WARNING),
  lamps missing, unplugged (trailer-wide), one lamp losing power (`LAMP_POWER_LOST`), link lost,
  version mismatch; and clear them. Include the `SOUND` field changing when silenced.
- `FLASH` on set-up lamps outside pairing, `FLASH STOP`, and the 60 s blink limit.
- During an update, reply `ERR <COMMAND> NOT_NOW` to everything except `VERSION`, `ALERTS`,
  `SILENCE`, `STATUS` and `UPDATE ...`.
- `STATUS ON` stream with slowly changing RSSI and supercap values.
- Log download producing valid 16-byte records with a correct CRC; option to drop a packet.
- Firmware update with progress, one lamp failing twice then succeeding, and `UPDATE REBOOTING`.
- Simulated protocol versions lower and higher than the app's.

### 9.2 Home

- **Connection card** (keep the dark card): connected trailer name, "6 lamps · all OK" or the most
  severe active alert, Connect/Disconnect.
- **Active alerts banner** under the card: highest level first, each with a **Silence** button (D16)
  while it's sounding.
- **Trailers list:** the company's trailers. Nearby ones show signal and a Connect action; others show
  "Not nearby" and "Lamps as of <date>" from the snapshot. Tap opens trailer detail.
- **Nearby trailers** sheet to switch which trailer the phone is connected to (D30).
- Admins see "+ Add trailer".

### 9.3 Add trailer (admin)

1. Instructions: "Press the button on the ICM. If an alarm is sounding, press again after it stops.
   You have 30 seconds."
2. Scan for ICMs (service UUID) whose serial is **not already a company trailer**; list by signal
   strength with their advertised names (`New Trailer 1A2B`).
3. Select → connect → system pair prompt → `VERSION`.
   - Bonding refused → "The ICM isn't accepting new phones. Press its button and try again within 30
     seconds."
4. Name the trailer (1–24 chars) → save to cloud (name + serial) → `NAME` → `TIME` → `LIST`.
5. Offer **Set up lamps now** (9.5) or **Later**.

If the serial already belongs to another company, the database's unique constraint rejects it; show
"This ICM is registered to another company."

### 9.4 Trailer detail

- Header: trailer name (admins can rename; D28), connection state, ICM firmware version.
- **Lamps list** from `LIST` + `STATUS`: label, signal chips, online/offline, faults, feed warnings.
  When not connected: the snapshot with "as of <date>".
- Admin actions: **Find this lamp** (D14b: parked prompt → `FLASH` → blinking state with a **Stop**
  button → `FLASH STOP`; the blink also ends by itself after 60 s), **Set up lamps** (add more),
  **Edit** (label/signals via `LABEL`), **Remove**
  (`REMOVE`), **Remove all** (type the trailer name to confirm), **Update firmware**, **Delete
  trailer** (cloud only; explain that lamps stay paired to the ICM unless removed first).
- Everyone: tap a lamp → **Diagnostics** (9.8).

### 9.5 Lamp setup (admin)

The heart of the hardware's design. Follow `pairing.md` and protocol section 6 (Pairing).

1. `PAIR START`. Explain: "Make sure the trailer is plugged in. New lamps appear below."
2. Live list of `FOUND` lamps, strongest first; remove on `LOST`. Show the count of lamps already on
   the trailer and the 16 limit.
3. Tap a lamp → `FLASH` → a clear **blinking** state on that row: "Look for the blinking lamp on the
   trailer." Tapping another lamp moves the blink there (D8).
4. Label form: text field (48 chars, filtered as typed), signal chips **RUN / LEFT / RIGHT**, with
   **BACKUP** greyed out and "Not implemented yet". Selecting LEFT unselects RIGHT and the reverse
   (D10). At least one signal.
5. Save → `LABEL` → on `OK` the lamp moves to "Set up" with a check mark.
   - `FAIL <MAC> <REASON>` → friendly text (protocol section 9); the user can retry.
   - `FAIL <MAC> NOT_SELECTED` (60 s) → "Lamp not selected. Tap it to try again."
6. **Done** → `DONE`; **Cancel** → `PAIR CANCEL` ("Lamps already set up are kept").
   `PAIR ENDED TIMEOUT` or a disconnect → explain and offer to start again; saved lamps are kept.

### 9.6 Alerts

- Model alerts by **type + MAC + detail** (protocol 8.1). Load `ALERTS` on connect; apply `ALERT`,
  `CLEAR` and `SILENCED` events.
- Show each with its level, the lamp's **label** (look up the MAC in the lamp list), and plain text,
  e.g. "Left tail light: stop/turn lamp fault".
- **Silence** sends `SILENCE <TYPE> <MAC> <DETAIL>`; the row shows "Silenced" until `CLEAR`.
- **Alert history:** write each alert to `alert_history` when first seen and set `cleared_at` on
  `CLEAR`. Avoid duplicates when several phones report the same alert (e.g. match on trailer + type +
  MAC + detail + no `cleared_at`).

### 9.7 Notifications and background

- **Local notifications** for CRITICAL, URGENT and (unless muted) WARNING (D18). Alerts arrive over
  Bluetooth, so no push server is needed. Check `expo-notifications` for SDK 58.
- **iPhone:** background Bluetooth mode (`bluetooth-central`) so notifications from the ICM keep
  arriving with the app in the background. Check the BLE library's guidance for background use and
  state restoration.
- **Android:** a **foreground service** with a permanent "Connected to <trailer>" notification (D31),
  using the connected-device service type required by current Android versions. This needs a native
  module/config plugin; research options that support SDK 58 and the New Architecture before choosing.
- Auto-connect (D30): when the app starts or returns to the foreground, and in the background where
  the OS allows, reconnect to the strongest nearby company trailer.

### 9.8 Diagnostics (per lamp)

- **Live view:** `STATUS ON` while the screen is open, `STATUS OFF` when leaving. Show online,
  signal strength, feed A/B, faults per output, supercap voltage, firmware version, last heard.
- **Download log** (drivers and admins): `LOG <MAC> FROM <last_record + 1>` using
  `log_cursors`. Show progress (bytes received / total). Verify the CRC; on a gap or bad CRC, resume
  from the last complete record. Upload the raw records to the `lamp-logs` bucket and update the
  cursor. Then **Share CSV** through the system share sheet.
- **CSV columns:** trailer, lamp label, lamp MAC, record #, trip #, time (UTC if the trip is in
  `trip_clock`, otherwise "Trip N +hh:mm:ss"), record type, event / status, detail, feed A, feed B,
  faults, supercap mV, RSSI.

### 9.9 Firmware update (admin)

1. Connected to an ICM whose `VERSION` is older than the newest company release → "Update available".
2. Download both files from the `firmware` bucket; check each SHA-256 against the release record.
3. Ask: "Is the truck parked? Lamps may turn off briefly during the update." (D22; the ICM doesn't
   check.)
4. **OTM file:** `UPDATE START OTM …` → Data packets → `UPDATE STATUS` every 32 KB → `UPDATE FINISH` →
   `UPDATE INSTALL`. Show per-lamp progress from `UPDATE PROGRESS` / `UPDATE DONE`.
5. If `UPDATE SUMMARY` reports failures: list those lamps with **Retry failed lamps** (`UPDATE RETRY`).
   Don't continue to the ICM until every lamp succeeds.
6. **ICM file:** same transfer → `UPDATE INSTALL` → `UPDATE REBOOTING` → reconnect → `VERSION` shows
   the new version.
7. A dropped connection resumes from `bytes_have` (protocol 11.2). Keep the screen awake during
   transfers.

### 9.10 Web admin

Same codebase, shown on web to **admins**:
- **Users:** list, invite by email, change role, remove; show/regenerate/disable the join code.
- **Trailers:** list, rename, delete, lamp snapshots.
- **Alert history:** filter by trailer, level and date.
- **Logs:** pick a trailer and lamp; export CSV from the stored records.
- **Firmware releases:** upload ICM + OTM files with version, protocol number and notes; the page
  computes size and SHA-256.
- Bluetooth features on web only where the browser supports Web Bluetooth (Chrome/Edge on computers
  and Android, not iPhone Safari).

## 10. Visual design

The current look works well for this product, so keep it and build on it:

- **Palette:** warm off-white background, deep ink panels and amber accents feel like work equipment
  and stay readable in sunlight.
- **The Wire[Less] wordmark** with amber brackets is a simple, strong brand mark.
- **Consistent hierarchy:** the small uppercase eyebrow above a bold title makes every screen feel like
  part of one app.
- **The dark status card** puts the one thing a driver needs (connected or not) at the top.
- **Large touch targets** and a floating tab bar suit use in a truck cab.
- A **shared component set** (Card, Pill, IconTile, Button variants) means new screens match by default.
- Accessibility labels are already on key controls; keep that habit for every new control.

Additions this phase needs:

| Add | Why | Suggested start |
|---|---|---|
| Alert level colors | Four levels plus OK need to be told apart | Critical `#B3261E`, urgent `#C2410C`, warning: the existing amber with `amberText`, info `#475569`, OK: existing `success`. Check contrast; always pair color with an icon and a word |
| `Pill` variants | Status pills currently look the same | `ok`, `info`, `warning`, `urgent`, `critical`, `neutral` |
| Signal chips | Lamp signals appear in setup, lists and edit | Toggle chips for RUN / LEFT / RIGHT; BACKUP disabled with a "Not implemented yet" note |
| Blinking state | Lamp setup must show which lamp is flashing | A gently pulsing row or icon at about 2 Hz, with text, not color alone |
| Alert banner | Alerts must be visible from Home | Full-width card under the status card, level color strip, Silence button |
| Progress views | Log downloads and updates take time | Progress bar with bytes / lamps and a Cancel where allowed |
| Trailer layout diagram (added Dec 2026) | Shows where each lamp is; placing a lamp during setup suggests its name and signals | Top-down truck + trailer (`TrailerDiagram`, `TrailerLayout`); lamps dragged into place; the blinking lamp (`FLASH`) blinks on the diagram at 2 Hz; the truck's wired brake lights are fixed reference marks. Positions live in the cloud (`lamp_positions`, by ICM serial + lamp MAC; per user until M2/M3 moves them to the company's trailers), never on the ICM |

Dark mode is planned for later (D32); using `theme.ts` tokens everywhere (no raw hex in screens) will
make it easy to add.

## 11. What to remove

Each of these was reasonable for the earlier model and is replaced by something above.

| Remove | Replaced by |
|---|---|
| `truck_name` and the Truck field | Trailers only (the ICM moves between trucks) |
| `ble_device_id` / `ble_device_name` as stored identity | ICM serial (D2) |
| `equipment` table and `src/equipment/` | `trailers` and related tables, `src/trailers/` |
| Placeholder `health` array on Home | Live lamp status and alerts |
| The always-on green dot on the avatar | Connection state shown in the status card |
| Connecting to the first ICM found when no ID is given | Connect by serial; "Add trailer" for new ICMs |
| Pairing from Home (`pairableId`, the "Pair" pill) | Add trailer (9.3) and Set up lamps (9.5) |
| Single Notifications on/off switch | Warning-alerts preference (D18) |
| README sections about placeholder login and Expo Go Bluetooth | Updated README (8.5) |

## 12. Milestones

Each milestone ends with lint and typecheck passing and a short demo.

| # | Milestone | Done when |
|---|---|---|
| M0 | **Project setup** (8.5) | Development builds install on an iPhone and an Android phone; EAS env vars set; lint configured |
| M1 | **Protocol layer + mock ICM** (9.1) | Unit tests cover every message in the protocol; a debug screen can connect to the mock and run `VERSION`, `LIST`, `ALERTS`, `STATUS` |
| M2 | **Company accounts** (6.1, 8.1, 9.10 users) | Join by code and by invite; roles in the session; admin-only UI hidden for drivers; last-admin rule; RLS tested with two companies |
| M3 | **Trailers** (8.2, 8.3, 9.2, 9.3) | Admin adds a (mock) trailer with the SW3 flow; auto-connect and the Nearby list work; the connection sequence runs; rename pushes `NAME` |
| M4 | **Lamps** (9.4, 9.5) | Full lamp setup against the mock including every FAIL reason, edit, remove, remove all; snapshot uploads and shows "as of" when disconnected |
| M5 | **Alerts + status + background** (9.6, 9.7, 9.8 live) | Every alert type from the mock shows correctly, silences, clears, writes history; notifications arrive with the app in the background on both platforms |
| M6 | **Logs** (9.8) | Incremental download with resume after a dropped packet; CSV shares; records in the cloud; web export |
| M7 | **Firmware updates** (9.9, 9.10 releases) | Admin uploads a release on web; phone updates the mock including a failing lamp and resume after disconnect |
| M8 | **Polish** (10, 8.4, README) | Visual additions done; help text updated; README accurate |
| M9 | **Real ICM** | When the firmware team says BLE is ready: test text commands in nRF Connect, then switch the app from mock to the real transport and rerun M3–M7 |

## 13. Testing checklist

- Bluetooth off, permission denied, out of range, ICM not in bonding window, wrong ICM serial.
- Version mismatch in both directions (ICM older, app older).
- Phone disconnects mid-pairing, mid-log download and mid-update; each resumes or recovers as specified.
- Two company trailers nearby; a trailer already connected to another phone doesn't appear.
- Driver account: no admin actions visible; can silence alerts and download logs.
- "Find this lamp" on a set-up lamp: parked prompt, Stop button, ends on its own after 60 s.
- Whole trailer unplugged shows **one** alert; one lamp losing power shows `LAMP_POWER_LOST` for that
  lamp only.
- Two companies: no data crosses between them (RLS).
- Last admin: can't delete account or leave.
- Background: alerts notify on iPhone and Android with the app in the background; Android shows the
  persistent notification only while connected.
- Web admin in Chrome: users, trailers, history, log export, release upload.
- Accessibility: screen reader labels on new controls; status never shown by color alone.

## 14. What may still move

The protocol is fully confirmed (see its "Confirmed details" section). A few things may still be
adjusted after hardware testing, so keep them as named constants or easy to change:

1. **Timing values:** the 5 s `LOST` delay, the 10 s `LAMPS_MISSING` check, the ~2 s `UNPLUGGED`
   window, the "lamp silent" stage 2 time, and how long a silenced critical alert stays quiet. These
   are set on the ICM; the app only reacts to events, so it shouldn't hard-code them.
2. **Log event codes:** the firmware may add codes later. Show unknown codes as "Event 0x0A" instead
   of failing.
3. **Alert level colors** (section 10) are starting points, not final.
4. **Speeds:** real transfer rates for logs and firmware are unknown until tested on hardware. Show
   progress, not time estimates, until then.

**Questions about hardware behavior or the protocol go to the firmware team.** App-only choices
(layout, wording, code structure) are yours to make within this plan.
