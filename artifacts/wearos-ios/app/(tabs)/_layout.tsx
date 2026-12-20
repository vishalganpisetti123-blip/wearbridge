import { Tabs } from "expo-router";
import React from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlassSlider } from "@/components/ActivitySlider";

const destinations = {
  index: { label: "Home", icon: "home" },
  devices: { label: "Devices", icon: "watch" },
  settings: { label: "Settings", icon: "settings" },
} as const;

export default function TabLayout() {
  const { bottom } = useSafeAreaInsets();
  return <Tabs screenOptions={{ headerShown: false }}
    tabBar={({ state, navigation }) => <View style={[styles.dock, { bottom: Math.max(12, bottom) }]}>
      <GlassSlider navigation selected={state.index}
        options={state.routes.map(route => destinations[route.name as keyof typeof destinations])}
        onSelect={index => {
          const route = state.routes[index];
          const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!event.defaultPrevented && index !== state.index) navigation.navigate(route.name);
        }} />
    </View>}>
    <Tabs.Screen name="index" options={{ title: "Home" }} />
    <Tabs.Screen name="devices" options={{ title: "Devices" }} />
    <Tabs.Screen name="settings" options={{ title: "Settings" }} />
  </Tabs>;
}

const styles = StyleSheet.create({
  dock: { position: "absolute", alignSelf: "center", width: "90%", maxWidth: 470 },
});
