import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import type { HistorySample } from "./history";

type AppleBridge = {
  chooseNumber(): Promise<{ name: string; number: string } | null>;
  openCamera(mode: "photo" | "clip" | "video"): Promise<number>;
  shutter(): Promise<number>;
  closeCamera(): Promise<void>;
  addListener(event: "cameraClosed", listener: () => void): { remove(): void };
  accessories(): Promise<string[]>;
  pickAccessory(serviceUUID: string, savedID: string | null): Promise<string | null>;
  requestHealthWriteAccess(): Promise<Record<HistorySample["kind"], boolean>>;
  writeHealthSamples(watchID: string, samples: HistorySample[]): Promise<number>;
  requestPhoneAlerts(): Promise<boolean>;
  sendPhoneAlert(): Promise<boolean>;
  scheduleTestAlert(): Promise<void>;
  addListener(event: "accessoriesChanged", listener: (event: { ids: string[] }) => void): { remove(): void };
};

export const appleBridge = Platform.OS === "ios"
  ? requireOptionalNativeModule<AppleBridge>("WearBridgeApple")
  : null;

export const supportsAccessorySetup = appleBridge !== null && parseInt(String(Platform.Version), 10) >= 18;
