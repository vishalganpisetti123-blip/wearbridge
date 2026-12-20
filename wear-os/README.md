# WearBridge for Wear OS

WearBridge for Wear OS is the watch-side BLE companion for the [WearBridge iPhone app](https://github.com/vishalganpisetti123-blip/wearbridge). The watch advertises a custom GATT service; the iPhone connects as the BLE central and receives supported health/activity and battery telemetry directly. The default build contains no cloud endpoint and performs no background health upload.

## Requirements

- Wear OS 3 or newer (API 31+)
- A physical watch with BLE peripheral advertising support
- Android Studio's bundled JDK
- A native build of the [phone companion](../artifacts/wearos-ios) on an iPhone or Android phone

## Build

```sh
./gradlew testDebugUnitTest lintDebug assembleDebug
```

Install `app/build/outputs/apk/debug/app-debug.apk`, open the app, tap **Start Pairing**, and grant the requested Bluetooth and health permissions. The status changes to **Ready to pair**. In the iPhone app, open **Devices**, scan, and pair the WearBridge result.

## Data and permissions

- `BLUETOOTH_ADVERTISE` and `BLUETOOTH_CONNECT` publish and maintain the local GATT link.
- `READ_HEART_RATE` on API 36, or `BODY_SENSORS` on older supported versions, powers an on-screen heart-rate measurement after consent.
- `ACTIVITY_RECOGNITION` allows supported passive daily step/calorie updates.
- The foreground-service permission keeps the user-visible BLE connection active.
- The app does not request contacts, SMS, phone-state, location, or BLE scan permission.
- Health telemetry reads/subscriptions and command writes require an encrypted BLE link managed by the watch and iPhone.

Health metrics remain absent when the watch does not support them or the user denies permission. The app never fills missing values with test data.

## iPhone controls

Enable sharing in the phone app and approve the system request. The watch uses Apple Notification Center Service. New alerts can appear in WearBridge or the watch notification tray, depending on permission. Incoming and missed call alerts are optional and carry no call audio.

Tap **Music** on the connected watch for playback controls. Turn the crown in the compact player to adjust iPhone volume. The watch uses Apple Media Service directly and requests a Wear OS ongoing activity while music plays.

See [Bluetooth protocol](../docs/BLE_PROTOCOL.md), [testing](../docs/DEVICE_TEST_CHECKLIST.md) and [verification results](../docs/BRIDGE_CHECKS.md).
