import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Line, Rect } from "react-native-svg";
import { loadHistory } from "@/bridge/history";
import type { WatchDevice } from "@/context/WatchContext";
import { palette } from "./BridgeUI";

export function StepChart({watch}: {watch: WatchDevice}) {
  const [hours, setHours] = useState<number[]>([]);
  const date = watch.capturedAt ? new Date(watch.capturedAt) : null;
  const day = date?.toDateString();
  useEffect(() => {
    let active = true;
    if (!day || !watch.historySupported) { setHours([]); return; }
    void loadHistory(watch.watchId).then(({samples}) => {
      const buckets = Array<number>(24).fill(0);
      for (const sample of samples) {
        const end = new Date(sample.end);
        if (sample.kind === "steps" && end.toDateString() === day) buckets[end.getHours()] += sample.value;
      }
      if (active) setHours(buckets);
    }).catch(() => { if (active) setHours([]); });
    return () => { active = false; };
  }, [day, watch.watchId, watch.historySupported, watch.historySyncedAt]);
  const peak = Math.max(0, ...hours);
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, peak / 3))));
  const step = Math.ceil(peak / (3 * unit)) * unit;
  return <View style={{gap: 10}}>
    <View style={styles.head}>
      <Text style={styles.title}>{date?.toLocaleDateString(undefined, {weekday: "short", month: "short", day: "numeric"}) ?? "Steps"}</Text>
      <View style={styles.summary}>
        {watch.distance != null && <Text style={styles.scale}>{watch.distance.toFixed(2)} km</Text>}
        <Text style={styles.total}>{watch.steps?.toLocaleString() ?? "—"}</Text>
        <Text style={styles.unit}>steps</Text>
      </View>
    </View>
    {peak > 0 && <View accessible accessibilityLabel={hours.map((n,i) => n ? i + "h, " + n + " steps" : "").filter(Boolean).join(". ")}>
      <View style={{flexDirection: "row"}}>
        <View style={{flex: 1}}>
          <Svg width="100%" height={86} viewBox="0 0 312 86" preserveAspectRatio="none">
            {[7,31,55,79].map(y => <Line key={y} x1={0} x2={312} y1={y} y2={y} stroke="#dbdcde" />)}
            {[0,78,156,234,311].map(x => <Line key={x} x1={x} x2={x} y1={7} y2={79} stroke="#c7c7cc" strokeDasharray="2 3" />)}
            {hours.map((n,i) => {
              const h = Math.max(2, n / step * 24);
              return n ? <Rect key={i} x={i * 13 + 2} y={79 - h} width={9} height={h} rx={2} fill="#34c759" /> : null;
            })}
          </Svg>
          <View style={{flexDirection: "row"}}>{["0:00","6:00","12:00","18:00"].map(t =>
            <Text key={t} style={[styles.scale,{flex: 1}]}>{t}</Text>)}</View>
        </View>
        <View style={{paddingLeft: 5}}>
          {[3,2,1,0].map(n => <Text key={n} style={[styles.scale,{height: 24}]}>{(step * n).toLocaleString()}</Text>)}
        </View>
      </View>
    </View>}
  </View>;
}
const styles = StyleSheet.create({
  head: {flexDirection: "row", flexWrap: "wrap", gap: 5, alignItems: "center", justifyContent: "space-between"},
  summary: {flexDirection: "row", gap: 7, flexWrap: "wrap", alignItems: "baseline"},
  title: {fontSize: 16, fontWeight: "600", color: palette.foreground, letterSpacing: -0.3},
  total: {fontSize: 21, fontFamily: "Georgia", letterSpacing: -0.4, color: palette.foreground},
  unit: {fontSize: 12, fontWeight: "600", color: palette.foreground},
  scale: {fontSize: 12, color: palette.mutedForeground},
});
