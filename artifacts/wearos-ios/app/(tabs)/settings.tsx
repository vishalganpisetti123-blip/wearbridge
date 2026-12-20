import React, { useState } from "react";
import { Linking, Switch } from "react-native";

import { appleBridge } from "@/bridge/apple";
import { AppleHealthExport } from "@/components/AppleHealthExport";
import { Body, BridgePage, Group, Row } from "@/components/BridgeUI";
import { useWatch } from "@/context/WatchContext";

const alertSources = [
  { name: "Messages", bit: 1 },
  { name: "WhatsApp", bit: 2 },
  { name: "Other app alerts", bit: 4 },
  { name: "Call alerts", bit: 8 },
];

const alertStatus = {
  checking: "Waiting for iPhone approval…",
  on: "Sharing is active",
  muted: "Previews are available in WearBridge. Allow watch notifications for tray alerts.",
  failed: "Alert sharing stopped. Check Bluetooth notification sharing on the iPhone and retry.",
};

export default function Settings() {
  const bridge = useWatch();
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [probeRequested, setProbeRequested] = useState(false);
  const watch = bridge.connectedDevice;
  const historyWatch = watch ?? bridge.devices[0];

  function run(operation: () => Promise<unknown>) {
    setError(null);
    void operation().catch((failure: Error) => setError(failure.message));
  }

  const sharing = bridge.appleAlertsRequested || !!watch?.shareAlerts;
  return <BridgePage title="Settings">
    <Group title="Connection" note="Reconnect over Bluetooth and sync new readings when your watch is nearby.">
      <Row icon="bluetooth" label="Auto-reconnect">
        <Switch thumbColor="#ffffff" trackColor={{true: "#34c759"}} accessibilityLabel="Auto-reconnect" value={bridge.autoReconnect} disabled={!bridge.ready}
          onValueChange={bridge.setAutoReconnect} />
      </Row>
      {appleBridge && historyWatch?.findPhoneSupported && <Row icon="smartphone" label="Find iPhone">
        <Switch thumbColor="#ffffff" trackColor={{true: "#34c759"}} accessibilityLabel="Find iPhone" value={bridge.findPhoneEnabled}
          onValueChange={v => run(() => bridge.setFindPhone(v))} />
      </Row>}
      <Row label="App permissions" icon="settings" onPress={() => run(() => Linking.openSettings())} />
    </Group>
    {error && <Body error>{error}</Body>}
    {appleBridge && historyWatch?.appleAlertsSupported && <Group title="iPhone alerts"
      note={!watch ? "Connect your watch to change alert sharing." : sharing
        ? watch.alertState ? alertStatus[watch.alertState] : "Check the watch for approval."
        : "Choose which alerts appear on the watch after sharing is approved."}>
      <Row label="Share iPhone alerts" icon="bell">
        <Switch thumbColor="#ffffff" trackColor={{true: "#34c759"}} accessibilityLabel="Share iPhone alerts" value={sharing} disabled={!watch || bridge.alertsBusy}
          onValueChange={v => { if (watch) run(() => bridge.setAppleAlerts(watch.id, v)); }} />
      </Row>
      {watch && bridge.appleAlertsRequested && watch.alertFiltersSupported && <>
        {alertSources.filter(s => s.bit !== 8 || watch.callAlertsSupported).map(({name, bit}) => {
          const mask = watch.alertSources ?? 3;
          const next = mask ^ bit;
          return <Row key={bit} label={name} icon={bit === 8 ? "phone" : bit === 4 ? "grid" : "message-circle"}>
            <Switch thumbColor="#ffffff" trackColor={{true: "#34c759"}} accessibilityLabel={name} value={!!(mask & bit)} disabled={bridge.alertsBusy}
              onValueChange={() => run(() => bridge.setAppleAlerts(watch.id, !!next, next || mask))} />
          </Row>;
        })}
        {watch.alertState === "failed"
          ? <Row label="Retry sharing" icon="refresh-cw" disabled={bridge.alertsBusy} onPress={() => run(() => bridge.setAppleAlerts(watch.id, true))} />
          : <Row label="Received this session" icon="inbox" detail={String(watch.alertsReceived ?? 0)} />}
      </>}
      {watch?.notificationProbeSupported && !sharing &&
        <Row label="Start alert test" icon="send" onPress={() => {
          setProbeRequested(false);
          run(async () => {
            await bridge.testIPhoneNotifications(watch.id);
            setProbeRequested(true);
          });
        }} />}
    </Group>}
    {probeRequested && <Body>Approve sharing and lock the phone. Check the watch for a test alert after 12 seconds.</Body>}
    {historyWatch && <AppleHealthExport key={historyWatch.watchId} watch={historyWatch} />}
    <Group title="Watch" note={watch ? undefined : "Connect your watch to test the link and locate it."}>
      <Row label="Connection" icon="watch" detail={watch ? "Connected" : "Disconnected"} />
      {historyWatch && <Row label="Firmware" icon="cpu" detail={historyWatch.firmwareVersion} />}
      {watch && <Row label="Test link" icon="activity" detail={bridge.latency == null ? undefined : bridge.latency + " ms"}
        disabled={!!bridge.action} onPress={() => run(() => bridge.pingDevice(watch.id))} />}
      {watch?.compactCommands && <Row label="Find watch" icon="bell" disabled={!!bridge.action}
        onPress={() => run(() => bridge.findWatch(watch.id))} />}
      <Row label="Connection history" icon="clock" detail={expanded ? "Hide" : undefined} onPress={() => setExpanded(!expanded)} />
    </Group>
    {expanded && (bridge.diagnostics.length ? bridge.diagnostics.map((entry, index) => (
      <Body key={index}>{new Date(entry.time).toLocaleTimeString()} · {entry.detail}</Body>
    )) : <Body>Scan for a watch to start the log.</Body>)}
  </BridgePage>;
}
