import { Feather } from "@expo/vector-icons";
import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { Workout } from "@/bridge/workouts";
import { Body, BridgeButton, Panel, SectionTitle, palette } from "@/components/BridgeUI";

const titles: Record<Workout["type"], string> = { walk: "Walk", run: "Run", bike: "Bike ride" };

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (hours) return `${hours}h ${minutes}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

export function WorkoutList({ workouts }: { workouts: Workout[] }) {
  const [limit, setLimit] = useState(12);
  const [open, setOpen] = useState(false);
  if (!workouts.length) return null;
  return <>
    <BridgeButton icon="archive" secondary label={open ? "Hide archive" : "Earlier WearBridge sessions"}
      onPress={() => setOpen(!open)} />
    {open && workouts.slice(-limit).reverse().map((workout) => <Panel key={workout.id}>
      <View style={styles.row}>
        <View style={styles.icon}>
          <Feather name={workout.type === "bike" ? "navigation" : "activity"} size={20} color={palette.primary} />
        </View>
        <View style={styles.identity}>
          <SectionTitle>{titles[workout.type]}</SectionTitle>
          <Body>{new Date(workout.start).toLocaleString(undefined, {
            month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
          })}</Body>
        </View>
        <Text style={styles.time}>{duration(workout.seconds)}</Text>
      </View>
      <View style={styles.stats}>
        {workout.meters !== undefined && <Body>{(workout.meters / 1000).toLocaleString(undefined,
          { maximumFractionDigits: 2 })} km</Body>}
        {workout.steps !== undefined && <Body>{workout.steps.toLocaleString()} steps</Body>}
        {workout.heartRate !== undefined && <Body>{Math.round(workout.heartRate)} bpm avg</Body>}
        {workout.calories !== undefined && <Body>{Math.round(workout.calories)} kcal</Body>}
      </View>
    </Panel>)}
    {open && workouts.length > limit && <BridgeButton label="Show older sessions" icon="chevron-down"
      secondary onPress={() => setLimit(limit + 12)} />}
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  icon: { alignItems: "center", justifyContent: "center", width: 42, height: 42,
    borderRadius: 14, backgroundColor: palette.background },
  identity: { flexGrow: 1, flexShrink: 1 },
  time: { fontFamily: "Inter_700Bold", fontVariant: ["tabular-nums"], color: palette.foreground, fontSize: 20 },
  stats: { flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 4 },
});
