# WearBridge verification log

## Question and scope

Can the saved Pixel Watch reconnect, deliver alerts and media commands, and refresh its activity data without manual sync? Compare the phone and watch apps to the feature descriptions in [Bridge](https://github.com/orienlabs/bridge_app) and the selected screen references. Check source, repeatable tests and device observations separately, following [Craft Anything](https://github.com/storytold/craft-anything/blob/main/crates/setup/src/skill.md). This project includes source. No binary investigation is needed.

## Plan and observations

1. Trace discovery through session confirmation. The iPhone logged saved-watch-nearby followed by setup-failed with Core Bluetooth error 14. The last stored reading predates the test. A cached snapshot does not establish a live link.
2. Test the prediction that stale pairing information stops automatic retries, preserves local history and allows an explicit retry. On hardware, require a fresh confirmation and response from the watch before checking remote commands.
3. Check that only opted-in notifications are forwarded and that calls require support on both ends. A command write alone cannot verify delivery or audio playback.
4. Render the application, compare navigation, grouped settings and hourly steps against the selected references, and repeat at phone widths. Keep sample data outside production.
5. Build both targets and record what remains unverified.

## Reference boundaries

The Bridge README describes contacts, camera, rich alerts, health sync, music and reconnection. It supplies goals, not proof of current platform support. Keep phone number sharing explicit and limit automatic health transfer to data available with permission. Never store notification content, device identifiers or keys here.

## Results

- The app-specific TypeScript check, six protocol tests and the simulated bridge passed. The simulated peer exercised stale-bond recovery, a new handshake, source masks, an unacknowledged link, finder packets, history, repeated exercise and sleep intervals, and duplicate camera requests. The simulator never controls a physical phone.
- The linked Xcode workspace built for a physical iPhone in Release with a bundled script. Three CocoaPods targets previously required the deployment override. The new post-install adjustment passed a direct Xcode build and left dependency versions unchanged.
- The Android phone release built for arm64 with Java 21. The Wear OS debug build and 13 watch tests passed. Android lint reported warnings but no errors.
- The design passes used [Train Fitness](https://refero.design/screens/4952acbf-fa3f-4dba-9a84-e701745bba6d), [Steps](https://refero.design/screens/6100d787-aed1-45bc-b8c5-e4ecd8565711) and the Apple palette from [Open Design](https://github.com/nexu-io/open-design). The second pass added the right-hand chart scale and one-line summary. The third checked narrow and simulated connected layouts. The phone screenshots are web renders with test data. The physical watch screen showed the new pairing guidance.
- The watch reported support for passive, exercising and asleep states. It had permission to post notifications and read activity and foreground heart rate. Background health access was off.

## Physical follow-up

The iPhone and Pixel Watch 3 completed the encrypted handshake after pairing again. The watch automatically reconnected after a companion upgrade. The phone received fresh steps, calories, distance, floors, heart rate and history. Apple Health export was enabled. The Health app records were not independently inspected.

The phone counted forwarded alerts and the watch posted a system notification. Individual app coverage and incoming calls still need separate checks. The tester confirmed playback, track navigation and touch volume controls. A subsequent test delivered simulated rotary input to the physical watch. The iPhone reported a lower volume and then a return to the starting level, with successful Bluetooth write acknowledgements. The ongoing notification was present during playback. Verify watch-face placement and manual crown direction separately.

Complete sleep and exercise transitions remain to be verified. Wi-Fi selection remains manual. No live Android phone test was performed in this pass.

## Repeat the simulated checks

Run these from the Expo app directory with dependencies installed. The renderer stays outside the phone package.

```sh
node --test scripts/bridge-protocol.test.mjs
test_dir=$(mktemp -d)
npm install --prefix "$test_dir" --ignore-scripts react@19.1.0 react-test-renderer@19.1.0
NODE_PATH="$test_dir/node_modules" node scripts/bridge-simulation.cjs
```
