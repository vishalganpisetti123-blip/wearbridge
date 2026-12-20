import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import tokens from "@/constants/colors";

export const palette = tokens.light;
type Icon = React.ComponentProps<typeof Feather>["name"];

export function BridgePage({ title, subtitle, onBack, children }: React.PropsWithChildren<{
  title: string; subtitle?: string; onBack?: () => void;
}>) {
  const insets = useSafeAreaInsets();
  return (
    <SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
      <StatusBar barStyle="dark-content" />
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + (onBack ? 30 : 106) }]} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          {onBack && <Pressable accessibilityRole="button" accessibilityLabel="Go back"
            onPress={onBack} style={styles.back}>
            <Feather name="arrow-left" size={20} color={palette.foreground} />
          </Pressable>}
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {subtitle && <Text style={styles.body}>{subtitle}</Text>}
        </View>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Panel({ children }: React.PropsWithChildren) {
  return <View style={styles.panel}>{children}</View>;
}

export function Group({title, children, note}: React.PropsWithChildren<{title: string; note?: string}>) {
  return <View style={{gap: 7, marginTop: 9}}>
    <Text accessibilityRole="header" style={styles.caption}>{title}</Text>
    <View style={styles.group}>{children}</View>
    {note && <Text style={styles.note}>{note}</Text>}
  </View>;
}

export function Row({icon, label, detail, onPress, children, disabled}: React.PropsWithChildren<{
  icon: Icon; label: string; detail?: string; onPress?: () => void; disabled?: boolean;
}>) {
  const content = <>
    <Feather name={icon} size={19} color={palette.foreground} />
    <View style={styles.rowContent}>
      <Text style={styles.rowLabel}>{label}</Text>
      {detail != null && <Text style={styles.detail}>{detail}</Text>}
      {children}
      {onPress && <Feather name="chevron-right" color="#939398" size={18} />}
    </View>
  </>;
  return onPress ? <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({pressed}) => [styles.row, (disabled || pressed) && styles.dim]}>{content}</Pressable>
    : <View style={styles.row}>{content}</View>;
}

export function SectionTitle({ children }: React.PropsWithChildren) {
  return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>;
}

export function Body({ children, error = false }: React.PropsWithChildren<{ error?: boolean }>) {
  return <Text accessibilityLiveRegion={error ? "polite" : undefined}
    style={[styles.body, error && styles.error]}>{children}</Text>;
}

export function StatusLabel({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "success" | "warning" }) {
  const color = tone === "success" ? palette.success : tone === "warning" ? palette.warning : palette.mutedForeground;
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.label, { color }]}>{label}</Text>
    </View>
  );
}

export function BridgeButton({ label, icon, onPress, secondary, busy, disabled }: {
  label: string; icon: Icon; onPress: () => void; secondary?: boolean; busy?: boolean; disabled?: boolean;
}) {
  const foreground = secondary ? palette.primary : palette.primaryForeground;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: busy || disabled }}
      disabled={busy || disabled}
      onPress={() => {
        if (Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [styles.button, secondary && styles.secondary, (pressed || disabled) && styles.dim]}>
      {busy ? <ActivityIndicator size="small" color={foreground} />
        : <Feather name={icon} size={17} color={foreground} />}
      <Text style={[styles.buttonLabel, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

export function Metric({ label, value, unit, icon, featured }: {
  label: string; value: string; unit?: string; icon: Icon; featured?: boolean;
}) {
  return (
    <View style={[styles.metric, featured && styles.featured]} accessible
      accessibilityLabel={`${label}, ${value === "—" ? "unavailable" : [value, unit].filter(Boolean).join(" ")}`}>
      <View style={styles.metricLabel}>
        <Feather name={icon} size={16} color={icon === "heart" ? "#d13948" : icon === "zap" ? palette.warning : palette.foreground} />
        <Text style={[styles.label, styles.metricText]}>{label}</Text>
      </View>
      <Text style={[styles.metricValue, featured && styles.featuredValue]}>
        {value}{unit && <Text style={styles.body}>{` ${unit}`}</Text>}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.background },
  content: { width: "100%", maxWidth: 600, alignSelf: "center", paddingHorizontal: 16, gap: 16 },
  header: { minHeight: 46, alignItems: "center", justifyContent: "center", paddingTop: 6, paddingHorizontal: 36 },
  title: { color: palette.foreground, fontWeight: "600", fontSize: 18, letterSpacing: -0.45, textAlign: "center" },
  back: { position: "absolute", left: -8, top: 0, width: 44, height: 46, justifyContent: "center", alignItems: "center" },
  heading: { color: palette.foreground, fontWeight: "600", letterSpacing: -0.35, fontSize: 19 },
  body: { color: palette.mutedForeground, fontSize: 14, lineHeight: 19 },
  error: { color: palette.destructive },
  panel: { padding: 16, gap: 11, backgroundColor: palette.card, borderRadius: 18 },
  group: { borderRadius: 11, backgroundColor: palette.card, overflow: "hidden", paddingLeft: 16, paddingBottom: 0 },
  caption: { paddingHorizontal: 16, fontSize: 13, letterSpacing: 0.15, color: palette.mutedForeground, textTransform: "uppercase" },
  note: { paddingHorizontal: 16, fontSize: 13, lineHeight: 18, color: palette.mutedForeground },
  row: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: -StyleSheet.hairlineWidth },
  rowContent: { flexDirection: "row", alignItems: "center", flex: 1, paddingRight: 14, minHeight: 46,
    paddingVertical: 8, gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border },
  rowLabel: { flex: 1, fontSize: 17, letterSpacing: -0.25, color: palette.foreground },
  detail: { flexShrink: 1, textAlign: "right", fontSize: 15, color: palette.mutedForeground },
  status: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  label: { fontWeight: "500", color: palette.mutedForeground, fontSize: 14 },
  button: { minHeight: 46, borderRadius: 14, gap: 8, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", flexDirection: "row", backgroundColor: palette.primary },
  secondary: { backgroundColor: palette.background },
  buttonLabel: { fontWeight: "600", flexShrink: 1, fontSize: 15, textAlign: "center" },
  dim: { opacity: 0.55 },
  metric: { flexGrow: 1, flexBasis: 110, paddingVertical: 4, gap: 6 },
  metricLabel: { flexDirection: "row", gap: 7, alignItems: "center" },
  metricText: { flexShrink: 1 },
  metricValue: { color: palette.foreground, fontWeight: "600", fontSize: 24, letterSpacing: -0.6, fontVariant: ["tabular-nums"] },
  featured: { flexBasis: "auto" },
  featuredValue: { fontSize: 28 },
});
