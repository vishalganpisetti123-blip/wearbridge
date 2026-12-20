import { Feather } from "@expo/vector-icons";
import React, { useId } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Defs, G, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { Body, Panel, SectionTitle, StatusLabel, palette } from "@/components/BridgeUI";
import type { WatchDevice } from "@/context/WatchContext";

export function WatchDial({ battery, size = 91 }: { battery?: number | null; size?: number }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const url = (name: string) => `url(#${id}${name})`;
  return <View style={{ width: size, height: size }} accessible={false}>
    <Svg width="100%" height="100%" viewBox="0 0 200 200">
      <Defs>
        <LinearGradient id={id + "band"} x1="0%" y1="0%" x2="100%" y2="0%">
          <Stop offset="0" stopColor="#272729" /><Stop offset="0.12" stopColor="#555559" />
          <Stop offset="0.3" stopColor="#414143" /><Stop offset="0.9" stopColor="#262628" />
          <Stop offset="1" stopColor="#48484b" />
        </LinearGradient>
        <LinearGradient id={id + "metal"} x1="10%" y1="0%" x2="86%" y2="100%">
          <Stop offset="0" stopColor="#f9f9fa" /><Stop offset="0.21" stopColor="#a7a7aa" />
          <Stop offset="0.48" stopColor="#454548" /><Stop offset="0.76" stopColor="#666669" />
          <Stop offset="0.93" stopColor="#d6d6d8" /><Stop offset="1" stopColor="#373739" />
        </LinearGradient>
        <RadialGradient id={id + "face"} cx="28%" cy="12%" rx="82%" ry="82%">
          <Stop offset="0" stopColor="#3a3a3c" /><Stop offset="0.36" stopColor="#151517" />
          <Stop offset="1" stopColor="#030303" />
        </RadialGradient>
      </Defs>
      <G rotation={0} origin="100,100">
        <Rect x={53} y={3} width={94} height={194} rx={19} fill={url("band")} />
        <Rect x={176} y={88} width={11} height={24} rx={5} fill={url("metal")} />
        <Circle cx={100} cy={100} r={79} fill={url("metal")} />
        <Circle cx={100} cy={100} r={76} fill={url("face")} stroke="#101010" strokeWidth={3} />
        <Path d="M38 74 A66 66 0 0 1 121 36" stroke="#ffffff" strokeOpacity={0.24} strokeWidth={2} fill="none" />
      </G>
      {Array.from({length: 60}, (_,i) =>
        <Path key={i} rotation={i * 6} origin="100,100" d={i % 5 ? "M100 34 v2" : "M100 34 v5"}
          stroke={i % 5 ? "#77777e" : "#ffffff"} strokeWidth={1.5} />)}
      <Circle cx={100} cy={100} r={54} stroke="#333337" strokeWidth={5} fill="none" />
      {battery != null
        ? <Circle cx={100} cy={100} r={54} rotation={-90} origin="100,100" stroke={battery < 20 ? "#ffb43b" : "#f5f5f7"}
            strokeDasharray={[Math.PI * 108 * battery / 100, Math.PI * 108]} strokeWidth={5} strokeLinecap="round" fill="none" />
        : <G fill="none" strokeWidth={7} strokeLinecap="round">
            <Path d="M46 100 A54 54 0 0 1 131 56" stroke="#d7d7dc" />
            <Path d="M144 69 A54 54 0 0 1 111 153" stroke="#ededef" />
            <Path d="M91 153 A54 54 0 0 1 49 118" stroke="#a9a9ae" />
          </G>}
    </Svg>
    <View style={styles.center}>
      {battery != null ? <Text numberOfLines={1} style={[styles.battery, { fontSize: size * 0.15 }]}>{battery}%</Text>
        : <Feather name="bluetooth" size={size * 0.23} color="#ffffff" />}
    </View>
  </View>;
}

export function WatchSummary({ watch, status, tone, children }: React.PropsWithChildren<{
  watch: WatchDevice;
  status: string;
  tone: "neutral" | "success" | "warning";
}>) {
  const capturedAt = watch.capturedAt == null ? null : new Date(watch.capturedAt);
  const time = capturedAt && Number.isFinite(capturedAt.getTime())
    ? capturedAt.toLocaleString(undefined, {
        ...(capturedAt.toDateString() === new Date().toDateString() ? {} : { month: "short", day: "numeric" }),
        hour: "numeric", minute: "2-digit",
      }) : watch.lastSync;
  return <Panel>
    <View style={styles.row}>
      <WatchDial battery={watch.batteryLevel} />
      <View style={styles.identity}>
        <SectionTitle>{watch.name.replace(/^WearBridge /, "")}</SectionTitle>
        <StatusLabel label={status} tone={tone} />
        <Body>{watch.isConnected ? "Synced" : "Last sync"} {time || "unavailable"}</Body>
        {watch.isConnected && watch.isCharging && <Body>Charging</Body>}
      </View>
    </View>
    {children}
  </Panel>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 14 },
  identity: { flex: 1, gap: 5 },
  center: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" },
  battery: { color: "#ffffff", fontFamily: "Inter_700Bold", fontVariant: ["tabular-nums"] },
});
