# WearBridge physical-device checklist

## Install

1. Use Android Studio or ADB to install the Wear OS APK from `wear-os/app/build/outputs/apk/debug/app-debug.apk`. Replace any older watch build to exercise the compact protocol and Find Watch.
2. In the phone repo, run `pnpm --filter @workspace/wearos-ios run ios:release` with a connected, trusted iPhone in Developer Mode. Release embeds JavaScript. For a Debug build, run `pnpm --filter @workspace/wearos-ios run ios:device` with the phone able to reach Metro.
3. From a checkout with no spaces in its path, run `pnpm --filter @workspace/wearos-ios run android:release` with an Android phone selected. Release embeds JavaScript and uses a debug signing key for local installation. The Android phone and Wear OS apps have separate application IDs.

## Pair and verify data

If iOS blocks the developer build at launch, check the signing profile first. An expired profile requires signing and reinstalling via Xcode. For an untrusted developer prompt, verify the signing identity under **Settings → General → VPN & Device Management**. Only trust the account used for this build. These steps do not require erasing the watch pairing.

1. Enable Bluetooth on the watch and iPhone. Open WearBridge on the watch, tap **Start pairing**, and grant Nearby Devices, activity, and heart-rate access where prompted.
2. Open **Devices** on the iPhone, tap **Enable Bluetooth access** on first use, then **Scan for watches**. Confirm the watch appears, signal strength is shown when supplied, and tapping **Pair** opens the OS pairing prompt if the devices are unbonded. Confirm the phone shows **Pairing complete** and the watch shows **Connected**. Repeat with a denied permission, a canceled pairing, and a pairing timeout.
3. Wear the watch and walk. Keep WearBridge visible on the watch for live heart-rate measurements and allow for Health Services batching of daily steps. Compare battery, heart rate, steps, and calories on the watch and phone dashboard. Open **All health data** to check distance and active time when available. Confirm expired heart-rate data displays as unavailable and the phone marks disconnected snapshots as saved.
4. On **Home**, tap **Sync now** and check the last sync timestamp. Tap **Find watch** and confirm the watch vibrates and, if sound is enabled, plays its notification tone. Then tap **Settings → Test link** and verify that a round-trip time appears.
5. With an Android HCI trace or a peripheral test fixture configured for MTU 23, confirm a one-byte change notification triggers a full read and all fields decode. Repeat at the negotiated MTU and confirm both forms work.

## Recovery and switching

1. With auto-reconnect enabled, lock the phone briefly. Check whether the existing link delivers telemetry with the phone locked and document the observed OS behavior. Stop the watch bridge or move it out of range, then restore it while the phone is foregrounded. Confirm retry, reconnection, and fresh telemetry. Repeat while the phone is backgrounded and after resuming. Record OS versions and whether the app was suspended or force-stopped.
2. Turn off auto-reconnect and repeat the drop. Confirm the watch stays disconnected until **Connect** is tapped. Verify permission-denied, Bluetooth-off, and empty-scan guidance independently.
3. On the iPhone, tap **Disconnect**. The watch should return to **Ready to pair**. On Android, grant Nearby Devices (Android 12+) or Location for legacy BLE scanning, then repeat pairing, telemetry, sync, heartbeat, and Find Watch. While Android is connected, confirm an iPhone cannot take over the current link. Verify the iPhone stays disconnected and its old snapshot is labeled as saved. Disconnect Android and reconnect the iPhone.
4. Tap **Forget watch**, relaunch, and confirm the watch and snapshot are gone. For a fresh encryption test, remove the bond through system Bluetooth settings on both sides before repeating the pairing steps.

Android phone auto-reconnect runs while the app process is available. This build does not include a separate Android phone foreground service or a notifications feature. iOS requests CoreBluetooth restoration, but OS scheduling and force-quit behavior must be checked on hardware. The watch foreground service maintains advertising and the GATT server while the service is running.

## iPhone system pairing and saved readings

1. Install the updated builds on both physical devices. For an existing iPhone pair, start with **Devices → Finish iPhone setup**. For a new watch, start sharing on the watch and select **Set up with iPhone** on the phone. Verify the system picker finds the watch, then check for a fresh reading.
2. Lock the iPhone and take the watch out of range. Walk enough to create new steps, return to range, and look for recovery and saved readings under **Home → View all metrics**. Repeat with the iPhone app backgrounded, after iPhone restart, and after manually closing the app. Record which states require opening WearBridge again.
3. Open **Settings → Export to Apple Health**. Try granting only one data type, check the corresponding timestamped records in Apple Health, then repeat export and confirm it does not add duplicates.
4. In iPhone Settings within WearBridge, select **Find iPhone** and approve iOS notification access. Tap **Find iPhone** on the connected watch. Verify the watch reports that the iPhone accepted the alert. Repeat with the phone locked and check notification sound settings.
5. On the iPhone, open **Settings → iPhone alert test** and select **Start alert test**. Approve Apple’s system notification-sharing prompt if shown. Lock the iPhone before the scheduled local test arrives after 12 seconds. If approval took longer, retry after approving. Check that the watch reports one event and still sends new readings afterward. Repeat after declining or revoking access to confirm health sync can continue.

## Controls and alert previews

1. Open the watch app. Confirm there is no exercise recorder. In **Home → Controls**, check the link and switch between the 15, 30 and 60 second intervals. With the phone app foregrounded, confirm response time and sync time refresh. Stop sharing on the watch, restart it and verify the phone reconnects if enabled.
2. On a phone upgraded from an earlier build, open the watch details. **Earlier WearBridge sessions** should appear only for saved data. Repeat **Sync now** and confirm older sessions remain unique. Use the built-in watch app to record any new workouts.
3. Open **Settings → iPhone alerts → Share iPhone alerts**. Approve system sharing if prompted. With the watch showing **iPhone alerts on**, return to the watch face, lock the iPhone, and receive a fresh test text. Open the Wear OS notification tray and verify the Messages notification. Repeat with a WhatsApp message. Check the previews inside WearBridge and confirm the two locations clear when sharing stops.
4. Open **Wi-Fi settings** in WearBridge on the watch. Check that Wear OS offers available networks and select the same network as the iPhone if needed. Return to WearBridge and verify Bluetooth sync continues.
5. Confirm only safe actions show **Dismiss on iPhone**. On a test notification, verify dismissal on both devices. Try **Mute this app** and unmute it under **Alert options**. Turn on history, clear a test alert on the phone, and check that it has no remote action in history. Disconnect and verify all previews are gone.
6. Start music on the iPhone and tap **Music** or **Now playing** on the watch. Check that the ongoing notification opens the player and disappears on pause. Confirm the crown controls the remote volume in the player and scrolls the list after leaving it. Test play, pause, title, artist and volume as available. Test crown volume only at a comfortable listening level. Confirm the color choice survives closing and reopening the panel.
7. In **Home → Controls**, select a camera mode and open the preview. Verify shutter controls appear only while the preview is open. Test with a nonprivate subject. Verify the saved photo, short clip and longer video in Photos. Check cancellation, denied access and disconnection.
8. Select two test numbers separately in Controls. Search by name and number on the watch, then clear them and verify they disappear. Repeat after a disconnect.
9. In **Settings → Apple Health**, enable automatic sync for authorized readings. Verify a second sync skips identical readings. Stop automatic sync, produce another reading and confirm only manual export writes it.
