# WearBridge BLE protocol v1

WearBridge uses a local Bluetooth Low Energy connection. The Wear OS companion is the GATT peripheral. The shared Expo phone app is the GATT central on iOS and Android. Health telemetry stays on the watch and connected phone.

## UUIDs

- Service: `7f510001-1b15-4f0d-9c6e-2d92f1d5c001`
- Device info, read: `7f510002-1b15-4f0d-9c6e-2d92f1d5c001`
- Telemetry, read and notify: `7f510003-1b15-4f0d-9c6e-2d92f1d5c001`
- Command, write with or without response: `7f510004-1b15-4f0d-9c6e-2d92f1d5c001`
- History, encrypted read and write: `7f510005-1b15-4f0d-9c6e-2d92f1d5c001`
- Workouts, encrypted read and write: `7f510006-1b15-4f0d-9c6e-2d92f1d5c001`

Device information and telemetry reads use UTF-8 JSON. Telemetry notifications and commands have the compact forms documented below.

## Device info

```json
{
  "v": 1,
  "id": "stable-watch-id",
  "m": "Pixel Watch 3",
  "n": "WearBridge Pixel Watch 3",
  "fw": "1.0",
  "compact": true
}
```

`v` is the protocol version, `id` is a stable app-generated watch ID, `m` is the model, `n` is the display name, and `fw` is the companion version. Optional `compact: true` advertises support for one-byte commands and Find Watch. Its absence selects legacy JSON commands.

Optional `history`, `findPhone`, `notificationProbe`, `workouts`, `phoneTools`, `alertFilters` and `appleAlerts` flags advertise the corresponding additions below. Phones and watches omit feature-specific operations when a peer lacks support.

## Telemetry

```json
{
  "v": 1,
  "hr": 72,
  "s": 5312,
  "cal": 340,
  "dm": 4100,
  "am": 28,
  "b": 81,
  "c": false,
  "ts": 1788940800000
}
```

The optional health fields are heart rate (`hr`), daily steps (`s`), daily calories (`cal`), distance in metres (`dm`), and active minutes (`am`). Battery percentage (`b`), charging state (`c`), and snapshot capture time in Unix milliseconds (`ts`) accompany the snapshot when available. An absent or null metric is displayed as unavailable.

When the JSON fits within ATT MTU minus 3 bytes, a notification contains the full snapshot. Otherwise the payload is the single byte `0x01`, meaning “snapshot changed.” The central responds with a GATT read of the same characteristic. ATT Read/Read Blob handles segmentation and reassembly at the native stack level. The watch keeps the bytes stable across offsets for each central and characteristic. The default MTU is 23, giving 20 bytes of notification payload. Android requests a larger MTU and can continue at the default if negotiation fails. CoreBluetooth manages MTU on iOS.

## Command

```json
{ "v": 1, "id": "1788940800000", "type": "SYNC_NOW" }
```

Legacy JSON accepts `PING` and `SYNC_NOW`. Watches advertising compact command support also accept these one-byte writes:

- `0x01` — `PING`. The write response measures GATT round-trip latency.
- `0x02` — `SYNC_NOW`. Publish a fresh snapshot from the current Health Services cache and battery state.
- `0x03` — `FIND_WATCH`. Request vibration and a notification tone subject to sound settings, with a five-second watch-side cooldown.

Telemetry reads/subscriptions and command writes require an encrypted BLE link. OS-managed BLE pairing owns key exchange and storage. The device-info characteristic is readable before pairing and contains no health measurements. Resetting a bond uses system Bluetooth settings on both devices.

## Connection flow

1. The watch starts its connected-device foreground service and advertises after the GATT service is registered.
2. The phone scans for that UUID, connects, and discovers services.
3. The phone reads and validates device info. A protocol version mismatch fails pairing.
4. The phone completes an encrypted telemetry read, then subscribes through the encrypted CCCD.
5. The watch notifies telemetry changes while connected.
6. The phone writes `SYNC_NOW` for manual refresh and `PING` at the selected interval (default 30 seconds) while the app is active. The watch serves one phone at a time and resumes advertising after it disconnects. The watch coalesces snapshot updates while a notification is in flight. The phone retries a lost link with backoff if enabled.

Pairing and live BLE behavior require physical devices. The iOS simulator, Wear OS emulator, Expo Go, and web build do not provide a representative end-to-end BLE test.

## iPhone pairing

The watch puts the WearBridge service UUID in its advertisement and the two bytes `57 42` under that UUID in its scan response. On iOS 18 and later, **Set up with iPhone** uses AccessorySetupKit to match both values. **Finish iPhone setup** submits a saved watch's Core Bluetooth identifier for migration. The phone uses the existing encrypted data connection after the picker completes. Manual pairing remains available.

## Saved readings

The watch keeps up to 2,048 readings for seven days. Heart-rate readings preserve the sensor timestamp. Step records contain the increase between cumulative Health Services readings and the corresponding time interval.

After subscribing to live telemetry, the phone writes its last saved sequence number to History as ASCII decimal and reads the next JSON page from the same characteristic. One page contains up to six records in sequence order. Each record contains the sequence number, metric, start and end timestamps in Unix milliseconds, and value.

```json
{"v":1,"records":[[42,"steps",1788940800000,1788941100000,128],[43,"hr",1788941120000,1788941120000,72]]}
```

An empty page means the phone is caught up. The phone persists the cursor and local readings together. Apple Health requires write authorization. Users can choose a manual export or turn on automatic export for a specific watch. Automatic export processes saved readings in batches of up to 50 after history sync. Each sample has a stable sync identifier so another export can reuse it.

## Passive updates

When available, telemetry includes daily floors (fl) and the latest completed exercise and sleep intervals as pairs of timestamps in milliseconds. The watch requires activity recognition. An unknown state never completes an interval. These events do not include sleep stages, exercises from before monitoring started, or Fitbit history. Heart-rate monitoring in the background requires an additional grant on supported watches. Background iOS Bluetooth updates can trigger a history pull at most once a minute, subject to OS scheduling.

## iPhone alerts

- The phone writes `04` to enable Find iPhone for the active encrypted session, or `05` to disable it. The watch emits `02` followed by a four-byte big-endian request ID on the telemetry characteristic. The phone writes `06`, the same four-byte ID, and one status byte. A status of `01` means iOS accepted the local alert request. Actual sound follows iPhone settings.
- An explicit `07` write starts the watch's iPhone notification test. The watch subscribes to the Apple Notification Center Service for at most 90 seconds and checks for one new event. It never requests notification attributes. The result appears on the watch.
- An explicit `08` write requests live iPhone alert previews and `09` stops sharing. Apple authorizes the watch to access its Notification Center Service. The watch retrieves app identifiers, short titles, and previews for new events only. The watch keeps active previews in memory. By default a removed notification disappears. If the user enables session history on the watch, it can also keep the last 12 cleared previews until history is disabled, the source mask changes, sharing stops or the phone disconnects. These entries have no remote actions.
- With WearBridge notifications enabled on the watch, enabled app groups also appear in the Wear OS notification tray. The watch respects the iPhone's silent-alert flag and clears the system notification with its preview.
- A watch advertising `alertFilters` accepts `0A` and a one-byte mask. Bit 0 selects Messages, bit 1 selects WhatsApp, and bit 2 selects other app alerts. Valid masks are 1–7 unless the watch also advertises callAlerts. With this flag, bit 3 opts into incoming and missed call notifications and the valid range is 1–15. Use `09` to stop. The iPhone resumes an opted-in subscription only when the saved watch identity and Bluetooth peripheral both match.
- Telemetry carries `alerts` (null, `checking`, `on`, `muted`, or `failed`) and `received`, a count of new, selected previews since sharing began. Stopping or disconnecting resets the count. Message bodies stay on the watch and never enter WearBridge telemetry.

- A live preview offers **Dismiss on iPhone** only when the phone advertises a negative action and its text is Dismiss or Clear. A swipe in the watch tray is local. Incoming and missed calls never expose remote actions. Voicemail is excluded.
- **Mute this app** suppresses the selected source for this session. Disconnecting clears the mute list. No notification content goes to a server.

## Connection checks and phone tools

After subscribing, the phone sends a compact PING to updated watches before reporting Connected. The watch requires a successful encrypted subscription for commands. While the phone app is active, it checks the link at the chosen 15, 30 or 60 second interval. Two failed pings or a 15-second command timeout release the link. Reconnection follows the saved preference.

Watches with `phoneTools` support the following binary messages. Packet types use hexadecimal. All 32-bit integers use big endian order.

- Command `0B` opens a camera session with a one-byte mode (0 closed, 1 photo, 2 video, 3 recording) and four-byte session ID. Only the iPhone user can open the preview. A 10-second clip uses video mode with an iPhone-side duration limit.
- Telemetry `03` carries the session ID and a four-byte shutter sequence. Command `0C` echoes both IDs and the resulting mode. An acknowledgement indicates acceptance only. The iPhone reports whether Photos saved the capture.
- Command `0D` carries a zero-based one-byte fragment index, a final flag (0 or 1), and up to 17 bytes. Concatenated UTF-8 data contains the selected name, a NUL separator, and the chosen phone number. The watch accepts at most 16 ordered fragments. Command `0E` clears all shared numbers. The watch holds at most 20 in memory and clears them on disconnect.
- The watch opens Apple Media Service when the user opens the player or enables iPhone alerts or Find iPhone on the connected phone. It requests artist, title, playback state and volume, and displays controls for commands advertised by the iPhone. It closes the media link on disconnect. The phone app never receives the music metadata.

## Legacy workout archive

WearBridge no longer starts or records workouts. Use the watch's built-in workout app. The legacy characteristic preserves completed WearBridge sessions from earlier versions. It does not read workouts recorded by Google or Fitbit.

The phone writes its last saved workout sequence number as ASCII decimal to Workouts, then reads the next JSON page. Each page has up to four records in sequence order. A record contains sequence number, exercise type, start and end timestamps in Unix milliseconds, active seconds, steps, distance in metres, calories, and average heart rate. Unavailable measurements are null. An empty page means there are no newer workouts.

```json
{"v":1,"records":[[12,"walk",1788940800000,1788941100000,298,340,240.2,20.4,101.6]]}
```

Both characteristics for reading workout and health history require an encrypted BLE session and the currently subscribed phone. The iPhone and Android apps use the same workout cursor and rendering code.
