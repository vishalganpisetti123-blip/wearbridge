import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { GlassSlider, ActivitySlider, type ActivitySection } from "@/components/ActivitySlider";
import { Body, BridgeButton, BridgePage, Metric, Panel, SectionTitle, StatusLabel, palette } from "@/components/BridgeUI";
import { HeartTrend } from "@/components/HeartTrend";
import { StepChart } from "@/components/StepChart";
import { WatchDial, WatchSummary } from "@/components/WatchSummary";
import { appleBridge } from "@/bridge/apple";
import { useWatch } from "@/context/WatchContext";

export default function Dashboard() {
  const { ready, connectedDevice, devices, pendingId, phase, bluetoothState, error, action, syncDevice, findWatch, connectDevice } = useWatch();
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const [section, setSection] = useState<ActivitySection>("Today");
  const watch = connectedDevice ?? devices[0];
  const pending = watch != null && pendingId === watch.id;
  const label = connectedDevice ? "Connected" : !pending ? "Disconnected" :
    phase === "reconnecting" ? "Reconnecting" : "Connecting";
  const watchError = actionError?.id === watch?.id ? actionError?.message : null;

  React.useEffect(() => setActionError(null), [connectedDevice?.id]);

  function run(id: string, operation: (watchId: string) => Promise<void>) {
    setActionError(null);
    void operation(id).catch((failure: Error) => setActionError({ id, message: failure.message }));
  }

  return (
    <BridgePage title="WearBridge">
      {watch ? <WatchSummary watch={watch} status={label}
        tone={connectedDevice ? "success" : pending ? "warning" : "neutral"}>
        {connectedDevice
          ? <View style={styles.actions}>
            <View style={styles.action}>
              <BridgeButton label="Sync now" icon="refresh-cw" busy={action === "SYNC_NOW"}
                disabled={action !== null && action !== "SYNC_NOW"} onPress={() => run(watch.id, syncDevice)} />
            </View>
            {watch.compactCommands && <View style={styles.action}>
              <BridgeButton label="Find watch" icon="bell" secondary busy={action === "FIND_WATCH"}
                disabled={action !== null && action !== "FIND_WATCH"} onPress={() => run(watch.id, findWatch)} />
            </View>}
          </View>
           : watch.needsPairing ? <>
            <Body>The Bluetooth pairing changed. Pair again to keep syncing your saved watch.</Body>
            <BridgeButton label="Repair pairing" icon="bluetooth" onPress={() => router.navigate("/devices")} />
          </> : pendingId === null && bluetoothState === "enabled"
            ? <BridgeButton label="Reconnect watch" icon="bluetooth" onPress={() => run(watch.id, connectDevice)} />
            : <BridgeButton label="Manage connection" icon="bluetooth" onPress={() => router.navigate("/devices")} />}
        {!watch.needsPairing && (watchError || error) && <Body error>{watchError ?? error}</Body>}
      </WatchSummary> : <Panel>
        {!ready ? <StatusLabel label="Loading saved watches" /> : <>
          <View style={styles.pairing}>
            <WatchDial size={198} />
            <SectionTitle>Pair a Wear OS watch</SectionTitle>
          </View>
          <Body>Open WearBridge on your watch to get started.</Body>
          <BridgeButton label="Find a watch" icon="watch" onPress={() => router.navigate("/devices")} />
        </>}
      </Panel>}
      {watch && <ActivitySlider value={section} onChange={setSection} />}
      {watch && section === "Controls" && <Controls />}
      {section === "Today" && watch && <>
        <Panel>
          <StepChart key={watch.watchId} watch={watch} />
          <View style={styles.metrics}>
            <Metric label="Calories" icon="zap" value={watch.calories?.toLocaleString() ?? "—"}
              unit={watch.calories != null ? "kcal" : undefined} />
            <Metric label="Heart rate" icon="heart" value={watch.heartRate?.toLocaleString() ?? "—"}
              unit={watch.heartRate != null ? "bpm" : undefined} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="View all metrics" style={styles.metricsLink}
            onPress={() => router.push({ pathname: "/watch/[id]", params: { id: watch.id } })}>
            <Text style={{color: palette.primary, fontSize: 16}}>All health data</Text>
            <Feather name="chevron-right" size={18} color={palette.mutedForeground} />
          </Pressable>
        </Panel>
        {watch.historySupported && <HeartTrend key={watch.watchId} watch={watch} chartOnly />}
      </>}
    </BridgePage>
  );
}

const styles = StyleSheet.create({
  pairing: { alignItems: "center", gap: 18, paddingTop: 12 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  action: { flexGrow: 1, flexBasis: 116 },
  metricsLink: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 44, marginVertical: -7 },
  metrics: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: palette.border, paddingVertical: 6, flexDirection: "row", flexWrap: "wrap", gap: 8 },
});

const intervals = [15, 30, 60];
const cameraModes = ["photo", "clip", "video"] as const;

function Controls() {
  const { connectedDevice: watch, action, latency, pingDevice, autoReconnect, interval,
    setIntervalSeconds, phoneTool, appleAlertsRequested } = useWatch();
  const [mode, setMode] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    void operation().catch((failure: Error) => setError(failure.message)).finally(() => setBusy(false));
  }
  return <>
    <Panel>
      <SectionTitle>Connection</SectionTitle>
      <Body>{watch ? latency == null ? "Waiting for a response" : "Last response in " + latency + " ms"
        : "Watch offline"} · Auto-reconnect {autoReconnect ? "on" : "off"}</Body>
      <BridgeButton label="Check connection" icon="bluetooth" secondary disabled={!watch || !!action || busy}
        onPress={() => watch && run(() => pingDevice(watch.id))} />
      <Body>Sync interval while the app is open</Body>
      <GlassSlider selected={intervals.indexOf(interval)} options={intervals.map(n => ({ label: n + " sec" }))}
        onSelect={i => setIntervalSeconds(intervals[i])} />
    </Panel>
    {appleBridge && watch && <Panel>
      <SectionTitle>iPhone alerts</SectionTitle>
      <Body>{!appleAlertsRequested ? "Sharing is off" : watch.alertState === "on"
        ? (watch.alertsReceived ?? 0) + " received this session" : "Check notification access in Settings."}</Body>
      <BridgeButton label="Manage alerts" icon="bell" secondary onPress={() => router.navigate("/settings")} />
      <Body>For playback and volume, open Music controls on the watch while audio plays on this iPhone.</Body>
    </Panel>}
    {error ? <Body error>{error}</Body> : null}
    {appleBridge && watch?.phoneTools && <>
      <Panel>
        <SectionTitle>Camera remote</SectionTitle>
        <GlassSlider selected={mode} options={[{ label: "Photo" }, { label: "10s clip" }, { label: "Video" }]}
          onSelect={setMode} />
        <Body>Keep the preview open. Use the watch shutter to capture and save to Photos.</Body>
        <BridgeButton label="Open camera" icon="camera" disabled={busy} onPress={() => run(() => phoneTool(cameraModes[mode]))} />
      </Panel>
      <Panel>
        <SectionTitle>Contacts</SectionTitle>
        <Body>Choose a phone number to share with this watch. Up to 20 names and numbers stay until you disconnect.</Body>
        <BridgeButton label="Share a number" icon="user-plus" secondary disabled={busy} onPress={() => run(() => phoneTool("number"))} />
        <BridgeButton label="Clear shared numbers" icon="trash-2" secondary disabled={busy} onPress={() => run(() => phoneTool("clear"))} />
      </Panel>
    </>}
  </>;
}
