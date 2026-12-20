import { WorkoutList } from "@/components/WorkoutList";
import { router, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Body, BridgeButton, BridgePage, Metric, Panel, SectionTitle, Group, Row } from "@/components/BridgeUI";
import { WatchSummary } from "@/components/WatchSummary";
import { useWatch } from "@/context/WatchContext";

const back = () => router.canGoBack() ? router.back() : router.replace("/");

export default function WatchDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { devices, action, syncDevice } = useWatch();
  const [failure, setFailure] = useState<string | null>(null);
  const watch = devices.find((item) => item.id === id);
  if (!watch) return <BridgePage title="Watch details" onBack={back}>
    <Panel><Body>This watch is no longer saved on this phone.</Body></Panel>
  </BridgePage>;

  return <BridgePage title="Watch details" subtitle={`${watch.model} · Firmware ${watch.firmwareVersion}`} onBack={back}>
    <WatchSummary watch={watch} status={watch.isConnected ? "Connected" : "Disconnected"}
      tone={watch.isConnected ? "success" : "neutral"}>
      {watch.isConnected
        ? <BridgeButton label="Sync now" icon="refresh-cw" busy={action === "SYNC_NOW"}
          disabled={action !== null && action !== "SYNC_NOW"} onPress={() => {
            setFailure(null);
            void syncDevice(watch.id).catch((error: Error) => setFailure(error.message));
          }} />
        : <BridgeButton label="Manage connection" icon="bluetooth" secondary
          onPress={() => router.navigate("/devices")} />}
      {failure && <Body error>{failure}</Body>}
    </WatchSummary>
    <Panel>
      <SectionTitle>{watch.isConnected ? "Latest measurements" : "Saved measurements"}</SectionTitle>
      <View style={styles.metrics}>
        <Metric icon="heart" label="Heart rate" value={watch.heartRate?.toLocaleString() ?? "—"}
          unit={watch.heartRate == null ? undefined : "bpm"} />
        <Metric icon="activity" label="Daily steps" value={watch.steps?.toLocaleString() ?? "—"} />
        <Metric icon="zap" label="Calories" value={watch.calories?.toLocaleString() ?? "—"}
          unit={watch.calories == null ? undefined : "kcal"} />
        <Metric icon="map-pin" label="Distance" value={watch.distance?.toLocaleString(undefined, { maximumFractionDigits: 2 }) ?? "—"}
          unit={watch.distance == null ? undefined : "km"} />
        {watch.floors != null && <Metric icon="layers" label="Floors" value={String(watch.floors)} />}
        <Metric icon="clock" label="Active time" value={watch.activeMinutes?.toLocaleString() ?? "—"}
          unit={watch.activeMinutes == null ? undefined : "min"} />
      </View>
      <Body>A dash means the watch hasn’t supplied a reading.</Body>
    </Panel>
    {watch.historySupported && <Panel>
      <SectionTitle>Saved readings</SectionTitle>
      <Body>{watch.historyCount ? `${watch.historyCount.toLocaleString()} step and heart-rate readings on this phone.`
        : "New readings transfer here when the watch reconnects."}</Body>
    </Panel>}
    {!!watch.periods?.length && <Group title="Detected activity" note="Intervals reported by the watch. Sleep stages and workout details are unavailable.">
      {watch.periods.map(({kind, start, end}) => {
        const minutes = Math.round((end - start) / 60000);
        const day = new Date(start).toLocaleDateString(undefined, {month: "short", day: "numeric"});
        return <Row key={kind + start} icon={kind === "sleep" ? "moon" : "activity"}
          label={(kind === "sleep" ? "Sleep" : "Exercise") + " · " + day}
          detail={(minutes >= 60 ? Math.floor(minutes / 60) + "h " : "") + minutes % 60 + "m"} />;
      })}
    </Group>}
    <WorkoutList workouts={watch.workouts ?? []} />
  </BridgePage>;
}

const styles = StyleSheet.create({ metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8 } });
