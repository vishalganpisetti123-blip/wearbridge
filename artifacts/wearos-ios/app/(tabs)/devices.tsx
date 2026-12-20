import React, { useState } from "react";
import { router } from "expo-router";
import { Alert, Linking, Platform, StyleSheet, Text, View } from "react-native";

import { Body, BridgeButton, BridgePage, Panel, SectionTitle, StatusLabel, palette } from "@/components/BridgeUI";
import { WatchSummary } from "@/components/WatchSummary";
import { useWatch } from "@/context/WatchContext";

export default function Devices() {
  const bridge = useWatch();
  const [scanned, setScanned] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const repair = bridge.devices.find(item => item.needsPairing);
  const connecting = bridge.phase === "connecting" || bridge.phase === "reconnecting";
  const blocked = bridge.bluetoothState !== "enabled";
  const denied = bridge.bluetoothState === "unauthorized";
  const needsAndroidPermission = denied && Platform.OS === "android";
  const paired = bridge.connectedDevice?.id === bridge.pairedId ? bridge.connectedDevice : null;
  const pairingCaption = bridge.pairingStep === "approval"
    ? "Confirm the Bluetooth pairing request if it appears on either device."
    : bridge.pairingStep === "identity" ? "Checking the WearBridge service on your watch."
    : "Opening a Bluetooth connection. Keep the watch nearby.";

  function run(operation: () => Promise<unknown>) {
    setActionError(null);
    void operation().catch((failure: Error) => setActionError(failure.message));
  }

  function scan() {
    setScanned(true);
    run(bridge.startScan);
  }

  return (
    <BridgePage title="Devices">
      {paired && <Panel>
        <StatusLabel label="Pairing complete" tone="success" />
        <SectionTitle>{paired.name} is connected</SectionTitle>
        <BridgeButton label="View dashboard" icon="arrow-right" onPress={() => router.navigate("/")} />
      </Panel>}
      {repair && <Panel>
        <SectionTitle>Pair again</SectionTitle>
        <SetupStep number={1} title="Remove the old pairing">
          In iPhone Settings → Bluetooth, tap ⓘ next to {repair.name.replace(/^WearBridge /, "")} or WearBridge, then Forget This Device. Skip this step if it’s missing.
        </SetupStep>
        <SetupStep number={2} title="Reconnect nearby">
          Open WearBridge on the watch. Tap Pair again below and confirm any matching codes on both screens. If that fails, scan for watches.
        </SetupStep>
        <Body>Your saved readings stay in WearBridge.</Body>
      </Panel>}
      {bridge.devices.length > 0 && !repair && <SectionTitle>Saved watches</SectionTitle>}
      {bridge.devices.map((watch) => (
        <WatchSummary key={watch.id} watch={watch}
          status={watch.isConnected ? "Connected" : bridge.pendingId === watch.id ? "Reconnecting" : "Disconnected"}
          tone={watch.isConnected ? "success" : bridge.pendingId === watch.id ? "warning" : "neutral"}>
          {watch.isConnected
            ? <BridgeButton label="Disconnect" icon="x-circle" secondary onPress={() => bridge.disconnectDevice(watch.id)} />
            : <BridgeButton label={watch.needsPairing ? "Pair again" : "Connect"} icon="link" busy={bridge.pendingId === watch.id}
                disabled={blocked || connecting || bridge.pickerBusy} onPress={() => run(() => bridge.connectDevice(watch.id))} />}
          {bridge.accessoryIDs && !bridge.accessoryIDs.some((id) => id.toLowerCase() === watch.id.toLowerCase()) && <>
            <Body>Finish iPhone setup to enable supported Bluetooth recovery while WearBridge is in the background.</Body>
            <BridgeButton label="Finish iPhone setup" icon="link" secondary
              disabled={connecting || bridge.pickerBusy} onPress={() => run(() => bridge.setupAccessory(watch.id))} />
          </>}
          {!watch.needsPairing && <BridgeButton label="Forget watch" icon="trash-2" secondary onPress={() =>
            Alert.alert("Forget watch?", "WearBridge will remove this watch and its saved snapshot from this phone. System Bluetooth pairing is managed in Settings.",
              [{ text: "Cancel", style: "cancel" }, { text: "Forget", style: "destructive", onPress: () => bridge.removeDevice(watch.id) }])} />}
        </WatchSummary>
      ))}
      <Panel>
        <SectionTitle>{repair ? "Find your watch" : bridge.devices.length ? "Add another watch" : "Pair a watch"}</SectionTitle>
        {!repair && <><SetupStep number={1} title="Get your watch ready">
          Open WearBridge on the watch and tap Start pairing.
        </SetupStep>
        <SetupStep number={2} title="Find it on this phone">
          Keep the watch nearby until it shows Connected.
        </SetupStep></>}
        {bridge.ready && bridge.supportsAccessorySetup && <BridgeButton label="Set up with iPhone" icon="link"
          busy={bridge.pickerBusy} disabled={connecting || bridge.isScanning}
          onPress={() => run(() => bridge.setupAccessory())} />}
        {!bridge.ready ? <Body>Loading Bluetooth settings…</Body>
          : bridge.bluetoothState === "unsupported" ? <Body>Open WearBridge on your iPhone or Android phone to connect over Bluetooth.</Body>
          : connecting ? <>
            <StatusLabel label={bridge.phase === "reconnecting" ? "Reconnecting" : "Pairing in progress"} tone="warning" />
            <Body>{pairingCaption}</Body>
            <BridgeButton label="Cancel connection" icon="x" secondary onPress={bridge.cancelPairing} />
          </> : !bridge.bluetoothStarted ? <BridgeButton label={bridge.supportsAccessorySetup ? "Use manual pairing" : "Enable Bluetooth access"}
            icon="bluetooth" secondary={bridge.supportsAccessorySetup} disabled={bridge.pickerBusy} onPress={bridge.beginBluetooth} />
          : blocked && !needsAndroidPermission ? <>
            <StatusLabel label={denied ? "Bluetooth access denied" : bridge.bluetoothState === "disabled" ? "Bluetooth is off" : "Waiting for Bluetooth"} tone="warning" />
            {bridge.bluetoothState === "disabled" && Platform.OS === "ios" && <Body>Turn on Bluetooth in iOS Settings, then return here.</Body>}
            {(denied || bridge.bluetoothState === "disabled" && Platform.OS === "android") && <BridgeButton label="Open Settings" icon="settings"
              onPress={() => run(() => bridge.bluetoothState === "disabled" && Platform.OS === "android"
                ? Linking.sendIntent("android.settings.BLUETOOTH_SETTINGS") : Linking.openSettings())} />}
          </> : bridge.isScanning ? <>
            <StatusLabel label="Scanning nearby" tone="warning" />
            <Body>Keep WearBridge open on the watch. Available watches will appear below.</Body>
            <BridgeButton label="Stop scan" icon="square" secondary onPress={bridge.stopScan} />
          </> : <BridgeButton label={needsAndroidPermission ? "Allow Bluetooth and scan" : "Scan for watches"}
            icon="search" secondary={bridge.supportsAccessorySetup} onPress={scan} disabled={connecting || bridge.pickerBusy} />}
        {needsAndroidPermission && <BridgeButton label="Open app settings" icon="settings" secondary
          onPress={() => run(() => Linking.openSettings())} />}
        {!bridge.isScanning && scanned && !blocked && !bridge.discoveredDevices.length &&
          <Body>No new watches found. Check that the watch says Ready to pair and disconnect it from any other phone before scanning again.</Body>}
        {(actionError || bridge.error) && <Body error>{actionError ?? bridge.error}</Body>}
      </Panel>
      {bridge.discoveredDevices.map((item) => (
        <Panel key={item.id}>
          <SectionTitle>{item.name}</SectionTitle>
          <Body>{item.rssi == null ? "Signal unavailable" : `Signal strength · ${item.rssi} dBm`}</Body>
          <BridgeButton label={bridge.pendingId === item.id ? "Pairing…" : "Pair"} icon="link"
            busy={bridge.pendingId === item.id} disabled={connecting} onPress={() => {
              setScanned(false);
              run(() => bridge.pairDevice(item));
            }} />
        </Panel>
      ))}
    </BridgePage>
  );
}

function SetupStep({ number, title, children }: React.PropsWithChildren<{ number: number; title: string }>) {
  return <View style={styles.step}>
    <Text style={styles.number} accessibilityLabel={`Step ${number}`}>{number}</Text>
    <View style={styles.stepContent}>
      <Text style={styles.stepTitle}>{title}</Text>
      <Body>{children}</Body>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  step: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  number: { width: 28, borderRadius: 8, paddingVertical: 5, textAlign: "center",
    color: palette.primary, backgroundColor: palette.background, fontFamily: "Inter_700Bold" },
  stepContent: { flex: 1, gap: 2 },
  stepTitle: { color: palette.foreground, fontFamily: "Inter_600SemiBold", fontSize: 14 },
});
