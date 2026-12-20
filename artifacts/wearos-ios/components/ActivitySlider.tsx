import { Feather } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, PanResponder, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { palette } from "@/components/BridgeUI";

type Option = { label: string; icon?: React.ComponentProps<typeof Feather>["name"] };
const sections = [{ label: "Today" }, { label: "Controls" }] as const;
export type ActivitySection = typeof sections[number]["label"];
const inset = 3;
const glassSupported = Platform.OS === "ios" && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();

export function GlassSlider({ options, selected, onSelect, navigation = false }: {
  options: readonly Option[];
  selected: number;
  onSelect: (index: number) => void;
  navigation?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(true);
  const progress = useRef(new Animated.Value(selected)).current;
  const segment = Math.max(0, (width - inset * 2 - 2) / options.length);
  const last = options.length - 1;

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => listener.remove();
  }, []);

  const settle = React.useCallback((index: number) => {
    if (reduceMotion) progress.setValue(index);
    else Animated.spring(progress, {
      toValue: index, stiffness: 340, damping: 30, mass: 0.86, useNativeDriver: false,
    }).start();
  }, [progress, reduceMotion]);

  useEffect(() => {
    settle(selected);
    return () => progress.stopAnimation();
  }, [selected, settle, progress]);

  function choose(index: number) {
    settle(index);
    if (index !== selected && Platform.OS !== "web") void Haptics.selectionAsync().catch(() => {});
    onSelect(index);
  }

  const position = (dx: number) => Math.min(last, Math.max(0, selected + dx / Math.max(1, segment)));
  const pan = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) =>
      Math.abs(gesture.dx) > 7 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onPanResponderMove: (_, gesture) => progress.setValue(position(gesture.dx)),
    onPanResponderRelease: (_, gesture) => choose(Math.round(position(gesture.dx + gesture.vx * 50))),
    onPanResponderTerminate: () => settle(selected),
  });

  return <View accessibilityRole="tablist" style={[styles.track, navigation && styles.nav]}
    onLayout={(event) => setWidth(event.nativeEvent.layout.width)} {...pan.panHandlers}>
    {navigation && Platform.OS === "ios" && <View pointerEvents="none" style={styles.blur}>
      <BlurView intensity={64} tint="light" style={StyleSheet.absoluteFill} />
    </View>}
    {segment > 0 && <Animated.View pointerEvents="none" style={[styles.thumb, {
      width: segment, transform: [{ translateX: Animated.multiply(progress, segment) }],
    }]}>
      {glassSupported
        ? <GlassView colorScheme="light" glassEffectStyle="regular" tintColor="#ffffffba" style={styles.glass} />
        : <LinearGradient colors={["#ffffff", "#fefefe", "#f9f9fa"]} style={styles.glass} />}
    </Animated.View>}
    {options.map(({label, icon}, index) => <Pressable key={label} accessibilityRole="tab"
      aria-selected={index === selected} accessibilityState={{ selected: index === selected }}
      style={[styles.option, navigation && styles.navOption]} onPress={() => choose(index)}>
      {icon && <Feather name={icon} size={19} color={index === selected ? palette.primary : palette.mutedForeground} />}
      <Text style={[styles.label, navigation && styles.navLabel, index === selected && styles.selected, navigation && index === selected && {color: palette.primary}]}>{label}</Text>
    </Pressable>)}
  </View>;
}

export function ActivitySlider({ value, onChange }: {
  value: ActivitySection;
  onChange: (value: ActivitySection) => void;
}) {
  return <GlassSlider options={sections} selected={sections.findIndex(item => item.label === value)}
    onSelect={index => onChange(sections[index].label)} />;
}

const styles = StyleSheet.create({
  track: { flexDirection: "row", backgroundColor: "#e6e6e9", borderRadius: 36, padding: inset,
    borderWidth: 1, borderColor: "#00000004" },
  blur: { ...StyleSheet.absoluteFillObject, overflow: "hidden", borderRadius: 36 },
  nav: { backgroundColor: Platform.OS === "ios" ? "#ffffffc2" : "#efeff2fc", shadowColor: "#000", shadowOpacity: 0.13, shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 }, elevation: 10 },
  thumb: { position: "absolute", left: inset, top: inset, bottom: inset, borderRadius: 30,
    overflow: "hidden", borderColor: "#ffffff", borderWidth: 1 },
  glass: { flex: 1, borderRadius: 30 },
  option: { flex: 1, minHeight: 38, alignItems: "center", justifyContent: "center", padding: 6 },
  navOption: { minHeight: 54, gap: 4 },
  label: { color: palette.mutedForeground, fontWeight: "600", fontSize: 14 },
  navLabel: { fontSize: 11 },
  selected: { color: palette.foreground },
});
