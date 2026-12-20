# WearBridge

WearBridge connects a Wear OS watch directly to an iPhone or Android phone. The apps use BLE GATT for watch identity, supported health and activity metrics, battery status, and sync commands.

Both phone builds share the [Expo phone app](artifacts/wearos-ios). The [Wear OS project](wear-os) builds independently in Android Studio. This branch includes both sides of the Bluetooth protocol. The API prototype and UI mockup sandbox are separate from the BLE connection.

## What works in the MVP

- Service-UUID-filtered discovery of the WearBridge watch companion
- Device-info validation and protocol versioning
- Saved peripheral identity, cached snapshots, and automatic or manual reconnect
- Live GATT telemetry subscription
- Heart rate from Wear OS Health Services when supported and permitted
- Daily steps/calories from passive Health Services updates when supported
- Real watch battery and charging state
- Sync, link latency, and Find Watch on an updated watch build
- iOS background Bluetooth-central declaration and restoration

## Run the phone and watch apps

Both phone builds use `react-native-ble-plx` and need a physical phone for Bluetooth testing. Expo Go, simulators, and the web preview can’t verify the bridge.

```sh
pnpm install
pnpm --filter @workspace/wearos-ios run ios:release
```

The Release build embeds JavaScript. For a Debug build, use `pnpm --filter @workspace/wearos-ios run ios:device` and keep Metro reachable.

For Android, run `pnpm --filter @workspace/wearos-ios run android:release` from a checkout without spaces in its path. This embeds JavaScript and signs the APK with the debug key for local testing. Use `android:device` with Metro for development.

Open `wear-os/` in Android Studio, or run the following from the repository root with the Android SDK configured.

```sh
cd wear-os
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

Install `wear-os/app/build/outputs/apk/debug/app-debug.apk` on the watch. On the watch, tap **Start pairing** and grant the requested Bluetooth and health permissions. On the phone, open **Devices** and follow the pairing guide. Disconnect the current phone before connecting another.

See the [verification log](docs/BRIDGE_CHECKS.md) for tested behavior and limitations. See the [physical-device checklist](docs/DEVICE_TEST_CHECKLIST.md) for installation, recovery, and switching between phones.

## Verify source changes

```sh
pnpm run typecheck
pnpm run build
```

The workspace retains the minimum package-release-age policy and supports both its Replit/Linux deployment and the macOS host needed for native iOS development.

## Repair a Bluetooth pairing

If iOS reports that its pairing information no longer matches the watch, tap **Repair pairing**. In iPhone Bluetooth settings forget only the stale watch entry. Keep the watch in WearBridge so its history is preserved. Open WearBridge on both devices and tap **Devices → Pair again**, or scan if the Bluetooth identifier changed. Confirm the matching prompts. Verify **Connected** and a new response under **Settings → Test link**.

## iPhone alerts and media

After pairing, open **Settings → Share iPhone alerts** and approve sharing if prompted. The watch requests new previews from Apple's Notification Center Service. Messages and WhatsApp can appear in the watch tray. Other app alerts and incoming or missed call alerts are opt-in. Calls use the iPhone for audio. Use **Alert options** on the watch to manage muted apps or opt into a short, in-memory history that resets at disconnect. The phone remembers the selection for this watch and displays the watch's subscription status and session count.

Start playback on the iPhone and tap **Music** or **Now playing** at the bottom of WearBridge on the watch. While the player is open, turn the crown for volume or use the on-screen buttons. Tap the title to cycle colors. An ongoing notification can reopen the player during playback. Wear OS controls whether the shortcut appears on the watch face. The watch shows commands the active player advertises through Apple's Media Service. See the [BLE protocol](docs/BLE_PROTOCOL.md) for the wire format.


## Controls and data

- **Home → Controls** tests the connection and changes the foreground sync interval. iPhone users with an updated watch can open the camera remote or share a selected contact number for the current connection.
- **Settings → Start alert test** (with sharing off) schedules a local test 12 seconds later. Lock the phone after granting permission and check the watch. This checks one notification event. Verify Messages and WhatsApp separately.
- **Settings → Apple Health** supports manual or automatic export of permitted heart-rate and step readings.
- Use the built-in Pixel Watch app to record workouts. Existing WearBridge sessions are archived under watch details. The watch can send the latest completed exercise and sleep intervals if Health Services reports transitions. Full workout records and sleep stages are unavailable over this link. Select **Allow background heart rate** on the watch to request passive sampling.
- From `artifacts/wearos-ios`, run `node --test scripts/bridge-protocol.test.mjs` with Node 22.18+ to verify phone tool packets.
