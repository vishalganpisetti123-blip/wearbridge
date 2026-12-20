import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

import { loadHistory, type HistorySample } from "@/bridge/history";
import type { WatchDevice } from "@/context/WatchContext";
import { Body, Metric, Panel, SectionTitle, palette } from "./BridgeUI";

export function HeartTrend({ watch, chartOnly }: { watch: WatchDevice; chartOnly?: boolean }) {
  const [readings, setReadings] = useState<HistorySample[]>([]);
  useEffect(() => {
    if (!watch.historySupported) return;
    let active = true;
    void loadHistory(watch.watchId).then(({ samples }) => {
      const cutoff = Date.now() - 86400000;
      if (active) setReadings(samples.filter(s => s.kind === "hr" && s.end >= cutoff)
        .sort((a, b) => a.end - b.end));
    }).catch(() => { if (active) setReadings([]); });
    return () => { active = false; };
  }, [watch.watchId, watch.historySupported, watch.historySyncedAt]);
  const values = readings.map(sample => sample.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const start = readings[0]?.end;
  const end = readings[readings.length - 1]?.end;
  const points = readings.map(sample => ({
    x: 5 + (sample.end - start) / Math.max(1, end - start) * 290,
    y: max === min ? 32 : 56 - (sample.value - min) / (max - min) * 48,
  }));
  const time = (stamp: number) => new Date(stamp).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (chartOnly && (points.length < 2 || end <= start)) return null;
  const card = <View style={styles.card}>
    {chartOnly ? null : <Metric label="Heart rate" icon="heart" value={watch.heartRate?.toLocaleString() ?? "—"}
      unit={watch.heartRate != null ? "bpm" : undefined} featured />}
    {points.length >= 2 && end > start && <View style={styles.chart}>
      {chartOnly ? <View style={styles.times}><SectionTitle>Heart rate</SectionTitle><Body>{Math.round(min)}–{Math.round(max)} bpm · 24h</Body></View>
        : <Body>{Math.round(min)}–{Math.round(max)} bpm · Past 24 hours</Body>}
      <Svg width="100%" height={46} viewBox="0 0 300 64" preserveAspectRatio="none">
        {[8, 32, 56].map(y => <Line key={y} x1={0} y1={y} x2={300} y2={y} stroke="#dfdfe3" strokeDasharray="3 5" />)}
        <Path d={points.map(({x, y}, index) =>
          `${index && readings[index].end - readings[index - 1].end < 900000 ? "L" : "M"}${x} ${y}`).join(" ")}
          stroke="#d53945" strokeWidth={2.5} strokeLinejoin="round" fill="none" />
        {points.map(({x, y}, index) => <Circle key={readings[index].id} cx={x} cy={y} r={2.2} fill="#d53945" />)}
      </Svg>
      <View style={styles.times}>
        <Text style={styles.time}>{time(start)}</Text><Text style={styles.time}>{time(end)}</Text>
      </View>
    </View>}
  </View>;
  return chartOnly ? <Panel>{card}</Panel> : card;
}

const styles = StyleSheet.create({
  card: { gap: 8 },
  chart: { gap: 5, paddingHorizontal: 4 },
  times: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" },
  time: { fontSize: 11, color: palette.mutedForeground, fontFamily: "Inter_500Medium" },
});
