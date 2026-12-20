import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AppState, PermissionsAndroid, Platform } from "react-native";
import { BleManager, BleErrorCode, type Device, type Subscription } from "react-native-ble-plx";

import { appleBridge, supportsAccessorySetup } from "@/bridge/apple";
import { loadHistory, receiveHistory, removeHistory } from "@/bridge/history";
import { receiveWorkouts, type Workout } from "@/bridge/workouts";
import {
  COMMAND_CHARACTERISTIC_UUID,
  DEVICE_INFO_CHARACTERISTIC_UUID,
  START_NOTIFICATION_PROBE_BASE64,
  TELEMETRY_CHARACTERISTIC_UUID,
  TELEMETRY_CHANGED_BASE64,
  WEARBRIDGE_SERVICE_UUID,
  decodeBase64Utf8,
  encodeCommand, encodeBytes, contactPackets, cameraMode, cameraRequest, isCameraPacket,
  encodeAlertSharing,
  encodePhoneAlertPreference,
  encodePhoneAlertResponse,
  parseDeviceInfo,
  parseTelemetry,
  phoneAlertRequest,
  type BridgeCommandType,
  type BridgeTelemetry,
} from "@/bridge/protocol";

export interface DiscoveredDevice {
  id: string;
  name: string;
  rssi: number | null;
}

export interface WatchDevice extends DiscoveredDevice {
  watchId: string;
  model: string;
  macAddress: string;
  isConnected: boolean;
  lastSync: string;
  capturedAt?: number;
  firmwareVersion: string;
  compactCommands?: boolean;
  historySupported?: boolean;
  historyCount?: number;
  historySyncedAt?: number;
  findPhoneSupported?: boolean;
  notificationProbeSupported?: boolean;
  appleAlertsSupported?: boolean;
  alertFiltersSupported?: boolean;
  callAlertsSupported?: boolean;
  needsPairing?: boolean;
  floors?: number;
  periods?: { kind: "sleep" | "exercise"; start: number; end: number }[];
  shareAlerts?: boolean;
  alertSources?: number;
  alertState?: BridgeTelemetry["alertState"];
  alertsReceived?: number;
  phoneTools?: boolean;
  healthCursor?: number;
  workoutsSupported?: boolean;
  workouts?: Workout[];
  heartRate: number | null;
  steps: number | null;
  calories: number | null;
  distance: number | null;
  activeMinutes: number | null;
  batteryLevel: number | null;
  isCharging: boolean;
}

type BluetoothState = "unknown" | "disabled" | "enabled" | "unauthorized" | "unsupported";
type Phase = "disconnected" | "connecting" | "reconnecting" | "connected";
type PairingStep = "link" | "identity" | "approval";
type Session = {
  id: string;
  monitor?: Subscription;
  disconnect?: Subscription;
  read?: Promise<void>;
  workoutRead?: Promise<void>;
  refreshQueued?: boolean;
  command?: boolean;
  cameraToken?: number;
  lastShutter?: string;
  missed?: number;
  archived?: boolean;
  ready?: boolean;
  automatic?: boolean;
  alertedRequest?: string;
  phoneAlertsConfigured?: boolean;
  configuringAlerts?: boolean;
  resumeAlerts?: boolean;
  finishLookup?: () => void;
  setupTimeout?: ReturnType<typeof setTimeout>;
};
type Scan = { timer: ReturnType<typeof setTimeout>; resolve: () => void };
type Preference = { autoReconnect: boolean; watchId: string | null; findPhone?: boolean; interval?: number };
type Diagnostic = { time: number; detail: string };

const DEVICES_KEY = "@wearbridge_devices_v3";
const PREFERENCE_KEY = "@wearbridge_connection_v1";
const DEFAULT_PREFERENCE: Preference = { autoReconnect: true, watchId: null };

// A small local ring buffer survives an app relaunch. Never store device IDs,
// BLE payloads, error messages, contacts or health data in the diagnostics.
const linkEvents: { time: number; step: string; code?: number; ios?: number; att?: number }[] = [];
function traceLink(step: string, failure?: unknown) {
  const error = failure as { errorCode?: number; iosErrorCode?: number; attErrorCode?: number } | undefined;
  const code = (value?: number) => Number.isInteger(value) ? value : undefined;
  linkEvents.push({ time: Date.now(), step, code: code(error?.errorCode),
    ios: code(error?.iosErrorCode), att: code(error?.attErrorCode) });
  if (linkEvents.length > 16) linkEvents.shift();
  void AsyncStorage.setItem("@wearbridge_link_events_v1", JSON.stringify(linkEvents)).catch(() => {});
}

function androidPermissions() {
  const { BLUETOOTH_SCAN, BLUETOOTH_CONNECT, ACCESS_FINE_LOCATION } = PermissionsAndroid.PERMISSIONS;
  return Number(Platform.Version) >= 31 ? [BLUETOOTH_SCAN, BLUETOOTH_CONNECT] : [ACCESS_FINE_LOCATION];
}

function describe(error: unknown) {
  if ((error as { iosErrorCode?: number })?.iosErrorCode === 14) {
    return "The Bluetooth pairing has changed. Open Devices to pair again.";
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/device [0-9a-f:-]+ connection failed/i.test(message)) {
    return "Couldn’t connect. Open WearBridge on the watch and keep it nearby.";
  }
  return message.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, "watch");
}

function bluetoothStateFor(state: string): BluetoothState {
  switch (state) {
    case "PoweredOn": return "enabled";
    case "PoweredOff": return "disabled";
    case "Unauthorized": return "unauthorized";
    case "Unsupported": return "unsupported";
    default: return "unknown";
  }
}

function applySnapshot(watch: WatchDevice, data: BridgeTelemetry): WatchDevice {
  const capturedAt = data.capturedAt ?? Date.now();
  if (watch.capturedAt && capturedAt < watch.capturedAt) return watch;
  let periods = watch.periods ?? [];
  for (const kind of ["sleep", "exercise"] as const) {
    const pair = data[kind];
    if (!pair || periods.some(p => p.kind === kind && p.start === pair[0])) continue;
    periods = [...periods, {kind, start: pair[0], end: pair[1]}].sort((a,b) => b.end - a.end).slice(0, 32);
  }
  return {
    ...watch,
    floors: data.floors, periods,
    alertState: data.alertState,
    alertsReceived: data.alertsReceived,
    heartRate: data.heartRate ?? null,
    steps: data.steps ?? null,
    calories: data.calories ?? null,
    distance: data.distanceMeters === undefined ? null : data.distanceMeters / 1000,
    activeMinutes: data.activeMinutes ?? null,
    batteryLevel: data.batteryLevel ?? null,
    isCharging: data.isCharging ?? false,
    capturedAt,
    lastSync: new Date(capturedAt).toLocaleTimeString(),
  };
}

function usePhoneBridge() {
  const [devices, setDevices] = useState<WatchDevice[]>([]);
  const [ready, setReady] = useState(false);
  const [preference, setPreference] = useState(DEFAULT_PREFERENCE);
  const [radio, setRadio] = useState<BluetoothState>("unknown");
  const [bluetoothStarted, setBluetoothStarted] = useState(Platform.OS !== "ios");
  const [permission, setPermission] = useState(Platform.OS !== "android");
  const [isScanning, setIsScanning] = useState(false);
  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredDevice[]>([]);
  const [phase, setPhase] = useState<Phase>("disconnected");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pairingStep, setPairingStep] = useState<PairingStep | null>(null);
  const [pairedId, setPairedId] = useState<string | null>(null);
  const [action, setAction] = useState<BridgeCommandType | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [foreground, setForeground] = useState(AppState.currentState !== "background");
  const [accessoryIDs, setAccessoryIDs] = useState<string[] | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [accessorySelection, setAccessorySelection] = useState<string | null>(null);
  const [appleAlertsRequested, setAppleAlertsRequested] = useState(false);
  const [alertsBusy, setAlertsBusy] = useState(false);
  const manager = useRef<BleManager | null>(null);
  const saved = useRef<WatchDevice[]>([]);
  const preferences = useRef(DEFAULT_PREFERENCE);
  const restored = useRef<Device[]>([]);
  const scan = useRef<Scan | null>(null);
  const session = useRef<Session | null>(null);
  const closing = useRef<Promise<unknown>>(Promise.resolve());
  const historyOperation = useRef<Promise<void> | null>(null);

  const bluetoothState: BluetoothState = radio === "unsupported"
    ? radio
    : !permission ? "unauthorized" : radio;

  function log(detail: string) {
    setDiagnostics((entries) => [{ time: Date.now(), detail }, ...entries].slice(0, 25));
  }

  function report(message: string) {
    setError(message);
    log(message);
  }

  function updateWatches(change: (current: WatchDevice[]) => WatchDevice[]) {
    saved.current = change(saved.current);
    setDevices(saved.current);
    void AsyncStorage.setItem(DEVICES_KEY, JSON.stringify(saved.current)).catch(() => {});
  }

  function storePreference(next: Preference) {
    preferences.current = next;
    setPreference(next);
    void AsyncStorage.setItem(PREFERENCE_KEY, JSON.stringify(next)).catch(() => {});
  }

  function stopScan(client = manager.current) {
    if (!scan.current) return;
    const active = scan.current;
    scan.current = null;
    clearTimeout(active.timer);
    void client?.stopDeviceScan().catch(() => {});
    active.resolve();
    setIsScanning(false);
  }

  function release(current: Session, client = manager.current, cancel = true) {
    if (session.current !== current) return;
    session.current = null;
    current.finishLookup?.();
    if (current.cameraToken) void appleBridge?.closeCamera().catch(() => {});
    if (current.setupTimeout) clearTimeout(current.setupTimeout);
    current.monitor?.remove();
    current.disconnect?.remove();
    if (cancel && client) {
      closing.current = client.cancelDeviceConnection(current.id).catch(() => {});
    }
    setPendingId(null);
    setPairingStep(null);
    setAction(null);
    setLatency(null);
    setAppleAlertsRequested(false);
    setAlertsBusy(false);
    setPhase("disconnected");
    if (saved.current.some((watch) => watch.id === current.id && watch.isConnected)) {
      updateWatches((watches) => watches.map((watch) => watch.id === current.id
        ? { ...watch, isConnected: false } : watch));
    }
  }

  useEffect(() => {
    let active = true;
    void AsyncStorage.multiGet([DEVICES_KEY, PREFERENCE_KEY]).then((records) => {
      if (!active) return;
      const rawDevices: unknown = JSON.parse(records[0][1] ?? "[]");
      if (Array.isArray(rawDevices)) {
        saved.current = rawDevices.filter((watch): watch is WatchDevice =>
          typeof watch?.id === "string",
        ).map((watch) => ({ ...watch, watchId: watch.watchId || watch.id, isConnected: false }));
        setDevices(saved.current);
        if (saved.current.length) setBluetoothStarted(true);
      }
      const stored = JSON.parse(records[1][1] ?? "null") as Preference | null;
      if (stored && typeof stored.autoReconnect === "boolean") {
        preferences.current = stored;
        setPreference(stored);
      } else if (saved.current[0]) {
        preferences.current = { ...DEFAULT_PREFERENCE, watchId: saved.current[0].id };
        setPreference(preferences.current);
      }
    }).catch(() => {}).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!bluetoothStarted) return;
    let active = true;
    if (Platform.OS === "web") {
      setRadio("unsupported");
      return () => { active = false; };
    }
    const client = new BleManager(Platform.OS === "ios" ? {
      restoreStateIdentifier: "wearbridge-central-v1",
      restoreStateFunction: (state) => { restored.current = state?.connectedPeripherals ?? []; },
    } : undefined);
    manager.current = client;
    const state = client.onStateChange(setRadioState, true);
    function setRadioState(value: string) {
      const next = bluetoothStateFor(value);
      traceLink("radio-" + next);
      setRadio(next);
      if (next !== "enabled") {
        stopScan(client);
        if (session.current) release(session.current, client);
      }
    }
    async function checkPermission() {
      if (Platform.OS !== "android") return;
      const grants = await Promise.all(androidPermissions().map((item) => PermissionsAndroid.check(item)));
      if (active) setPermission(grants.every(Boolean));
    }
    void checkPermission().catch(() => {});
    const appState = AppState.addEventListener("change", (value) => {
      setForeground(value === "active");
      if (value === "active") void checkPermission().then(() => client.state()).then((next) => {
        if (active) setRadioState(next);
      }).catch(() => {});
    });
    return () => {
      active = false;
      stopScan(client);
      if (session.current) release(session.current, client);
      state.remove();
      appState.remove();
      manager.current = null;
      void client.destroy();
    };
  }, [bluetoothStarted]);

  async function requestBluetoothPermission() {
    if (Platform.OS !== "android") return false;
    const required = androidPermissions();
    const grants = await PermissionsAndroid.requestMultiple(required);
    const granted = required.every((item) => grants[item] === PermissionsAndroid.RESULTS.GRANTED);
    setPermission(granted);
    const next = await manager.current?.state().catch(() => undefined);
    if (next) setRadio(bluetoothStateFor(next));
    return granted;
  }

  useEffect(() => {
    if (!supportsAccessorySetup || !appleBridge) return;
    let active = true;
    const subscription = appleBridge.addListener("accessoriesChanged", ({ ids }) => setAccessoryIDs(ids));
    void appleBridge.accessories().then((ids) => {
      if (active) setAccessoryIDs(ids);
    }).catch(() => {});
    return () => { active = false; subscription.remove(); };
  }, []);

  async function setupAccessory(savedID?: string) {
    if (!appleBridge || !supportsAccessorySetup) return;
    setPickerBusy(true);
    setError(null);
    try {
      const selected = await appleBridge.pickAccessory(WEARBRIDGE_SERVICE_UUID, savedID ?? null);
      if (!selected) return;
      setAccessoryIDs(await appleBridge.accessories());
      if (savedID && session.current?.ready) return;
      setBluetoothStarted(true);
      setAccessorySelection(selected);
    } finally {
      setPickerBusy(false);
    }
  }

  async function startScan() {
    if (!ready || !manager.current || session.current && !session.current.ready) return;
    const client = manager.current;
    if (!permission && !await requestBluetoothPermission()) {
      throw new Error("Allow Bluetooth access in Settings to find the watch.");
    }
    if (await client.state() !== "PoweredOn") throw new Error("Turn on Bluetooth, then scan again.");
    if (scan.current) return;
    setError(null);
    setDiscoveredDevices([]);
    setIsScanning(true);
    log("Scanning for the WearBridge service");
    await new Promise<void>((resolve) => {
      const active: Scan = { timer: setTimeout(() => stopScan(client), 10000), resolve };
      scan.current = active;
      const onError = (failure: unknown) => {
        if (scan.current !== active) return;
        stopScan(client);
        report(describe(failure));
      };
      void client.startDeviceScan([WEARBRIDGE_SERVICE_UUID], { allowDuplicates: false }, (failure, device) => {
        if (scan.current !== active) return;
        if (failure) return onError(failure);
        if (!device || saved.current.some((watch) => watch.id === device.id && !watch.needsPairing)) return;
        const result = { id: device.id, name: device.localName ?? device.name ?? `WearBridge · ${device.id.slice(-4)}`, rssi: device.rssi };
        setDiscoveredDevices((list) => [...list.filter((item) => item.id !== result.id), result]
          .sort((a, b) => (b.rssi ?? -127) - (a.rssi ?? -127)));
      }).catch(onError);
    });
  }

  async function readSnapshot(client: BleManager, current: Session) {
    if (current.read) {
      current.refreshQueued = true;
      return current.read;
    }
    current.read = (async () => {
      do {
        current.refreshQueued = false;
        const characteristic = await client.readCharacteristicForDevice(current.id, WEARBRIDGE_SERVICE_UUID, TELEMETRY_CHARACTERISTIC_UUID);
        if (!characteristic.value) throw new Error("The watch returned an empty telemetry snapshot.");
        const snapshot = parseTelemetry(decodeBase64Utf8(characteristic.value));
        if (session.current !== current) return;
        updateWatches((watches) => watches.map((watch) => watch.id === current.id ? applySnapshot(watch, snapshot) : watch));
      } while (current.refreshQueued);
    })();
    try {
      await current.read;
    } finally {
      current.read = undefined;
    }
  }

  async function locateSavedWatch(client: BleManager, current: Session) {
    // Refresh Core Bluetooth's peripheral cache after an update or watch reboot.
    // An unfamiliar advertiser must go through explicit pairing in Devices.
    if (typeof client.startDeviceScan !== "function") return;
    let other = false;
    traceLink("looking-for-watch");
    await new Promise<void>((resolve) => {
      const done = (step: string, failure?: unknown) => {
        if (!current.finishLookup) return;
        current.finishLookup = undefined;
        clearTimeout(timer);
        traceLink(step, failure);
        void client.stopDeviceScan().catch(() => {}).finally(resolve);
      };
      const timer = setTimeout(() => done(other ? "different-advertiser" : "no-advertisement"), 4000);
      current.finishLookup = () => done("scan-cancelled");
      void client.startDeviceScan([WEARBRIDGE_SERVICE_UUID], { allowDuplicates: false }, (failure, device) => {
        if (failure) return done("scan-failed", failure);
        if (!device) return;
        if (device.id.toLowerCase() === current.id.toLowerCase()) done("saved-watch-nearby");
        else other = true;
      }).catch((failure) => done("scan-failed", failure));
    });
    if (other && session.current === current) log("Another WearBridge identifier was seen. Use Devices to pair if your watch was reset.");
  }

  async function connect(id: string, automatic = false, discovery?: DiscoveredDevice) {
    const client = manager.current;
    if (!client || bluetoothState !== "enabled" || !ready) throw new Error("Bluetooth is unavailable.");
    if (session.current?.id === id) return;
    if (session.current && automatic) return;
    if (session.current) release(session.current);
    stopScan(client);
    const current: Session = { id, automatic };
    session.current = current;
    setPendingId(id);
    setPairingStep("link");
    setPairedId(null);
    setPhase(automatic ? "reconnecting" : "connecting");
    setError(null);
    function startSetupTimeout() {
      current.setupTimeout = setTimeout(() => {
        if (session.current !== current || current.ready) return;
        release(current, client);
        setAttempt((value) => value + 1);
        report("Pairing timed out. Make sure the bridge is on and confirm the Bluetooth prompt on both devices.");
      }, 45000);
    }
    const keepPending = automatic && Platform.OS === "ios" && !foreground;
    traceLink(automatic ? "auto-connect" : "connect");
    if (!keepPending) startSetupTimeout();
    log(automatic ? "Trying saved watch" : "Opening GATT connection");
    function ensureCurrent() {
      if (session.current !== current) throw new Error("Connection cancelled.");
    }
    try {
      await closing.current;
      ensureCurrent();
      const restoredDevice = restored.current.find((device) => device.id === id);
      restored.current = restored.current.filter((device) => device.id !== id);
      const isRestored = restoredDevice && await restoredDevice.isConnected();
      ensureCurrent();
      if (!isRestored && !discovery && foreground && Platform.OS === "ios" &&
          saved.current.some((item) => item.id === id)) {
        await locateSavedWatch(client, current);
        ensureCurrent();
      }
      traceLink("opening-link");
      const peripheral = isRestored && restoredDevice
        ? restoredDevice : await client.connectToDevice(id, keepPending ? undefined : { timeout: 15000 });
      ensureCurrent();
      traceLink("link-open");
      // A pending Core Bluetooth connection can complete when the watch returns.
      // Apply our setup deadline once the link is up.
      if (keepPending) startSetupTimeout();
      current.disconnect = client.onDeviceDisconnected(id, (error) => {
        if (session.current !== current) return;
        traceLink("disconnected", error);
        const wasReady = current.ready;
        release(current, client, false);
        setAttempt((value) => value + 1);
        if (wasReady) log("Watch link disconnected");
        else report("The watch disconnected during setup. Check the watch and try again.");
      });
      if (Platform.OS === "android") {
        const negotiated = await peripheral.requestMTU(185).catch(() => null);
        log(negotiated ? `ATT MTU ${negotiated.mtu}` : "Using default ATT payload");
        ensureCurrent();
      }
      setPairingStep("identity");
      await peripheral.discoverAllServicesAndCharacteristics();
      ensureCurrent();
      traceLink("reading-identity");
      const identity = await peripheral.readCharacteristicForService(WEARBRIDGE_SERVICE_UUID, DEVICE_INFO_CHARACTERISTIC_UUID);
      if (!identity.value) throw new Error("WearBridge identity is missing.");
      const info = parseDeviceInfo(decodeBase64Utf8(identity.value));
      ensureCurrent();
      setPairingStep("approval");
      traceLink("encrypted-read");
      const telemetry = await peripheral.readCharacteristicForService(WEARBRIDGE_SERVICE_UUID, TELEMETRY_CHARACTERISTIC_UUID);
      if (!telemetry.value) throw new Error("The encrypted telemetry read returned no data.");
      ensureCurrent();
      const initialSnapshot = parseTelemetry(decodeBase64Utf8(telemetry.value));
      const previous = saved.current.find((item) => item.watchId === info.watchId);
      const watch = applySnapshot({
        id, watchId: info.watchId, name: info.displayName, model: info.model,
        macAddress: id, isConnected: true, lastSync: "Not yet", firmwareVersion: info.firmwareVersion,
        compactCommands: info.compactCommands, rssi: peripheral.rssi ?? discovery?.rssi ?? null,
        historySupported: info.history, historyCount: previous?.historyCount,
        findPhoneSupported: info.findPhone,
        notificationProbeSupported: info.notificationProbe,
        appleAlertsSupported: info.appleAlerts,
        alertFiltersSupported: info.alertFilters,
        callAlertsSupported: info.callAlerts,
        shareAlerts: previous?.id === id && previous.shareAlerts === true,
        alertSources: ((previous?.alertSources ?? 3) & (info.callAlerts ? 15 : 7)) || 3,
        phoneTools: info.phoneTools,
        healthCursor: previous?.id === id ? previous.healthCursor : undefined,
        periods: previous?.periods,
        workoutsSupported: info.workouts, workouts: previous?.workouts,
        heartRate: null, steps: null, calories: null, distance: null, activeMinutes: null,
        batteryLevel: null, isCharging: false,
      }, initialSnapshot);
      // An encrypted read is possible before the watch accepts us as its command peer.
      // Confirm ownership before exposing actions or resuming a saved share.
      let sawSubscription = false;
      traceLink("subscribing");
      current.monitor = peripheral.monitorCharacteristicForService(WEARBRIDGE_SERVICE_UUID, TELEMETRY_CHARACTERISTIC_UUID, (failure, data) => {
        if (session.current !== current) return;
        if (failure && failure.errorCode !== BleErrorCode.OperationCancelled) {
          traceLink("subscription-failed", failure);
          release(current, client);
          setAttempt((value) => value + 1);
          report(describe(failure));
          return;
        }
        if (!data?.value) return;
        if (!current.ready) {
          sawSubscription = true;
          return;
        }
        // The watch accepts commands only after it has acknowledged the telemetry subscription.
        if (current.resumeAlerts) {
          current.resumeAlerts = false;
          void setAppleAlerts(id, true).catch((failure) => {
            if (session.current === current) report(`Alert sharing: ${describe(failure)}`);
          });
        }
        try {
          const shot = current.cameraToken && cameraRequest(data.value, current.cameraToken);
          if (shot && appleBridge) {
            if (current.lastShutter === data.value) return;
            current.lastShutter = data.value;
            void appleBridge.shutter().catch(() => 0).then((result) => {
              if (!current.cameraToken) return;
              return writeTool(current, encodeBytes(Uint8Array.of(12, ...shot, result)));
            }).catch(() => {});
            return;
          }
          // Ignore late shutter packets after the user has closed the camera.
          if (isCameraPacket(data.value)) return;
          const request = watch.findPhoneSupported ? phoneAlertRequest(data.value) : null;
          if (request) {
            if (current.alertedRequest === data.value) return;
            current.alertedRequest = data.value;
            void respondToPhoneAlert(client, current, request);
          } else if (data.value === TELEMETRY_CHANGED_BASE64) {
            void readSnapshot(client, current).catch((failure) => {
              if (session.current === current) report(describe(failure));
            });
          } else {
            const snapshot = parseTelemetry(decodeBase64Utf8(data.value));
            updateWatches((watches) => watches.map((item) => item.id === id ? applySnapshot(item, snapshot) : item));
          }
        } catch (failure) {
          report(describe(failure));
        }
      });
      if (info.compactCommands) {
        // The descriptor write and initial notification can race the first command.
        for (const delay of [150, 450, 1000]) {
          await new Promise<void>((resolve) => setTimeout(resolve, delay));
          ensureCurrent();
          try {
            await client.writeCharacteristicWithResponseForDevice(id, WEARBRIDGE_SERVICE_UUID,
              COMMAND_CHARACTERISTIC_UUID, encodeCommand("PING", true));
            break;
          } catch (failure) {
            traceLink("command-failed", failure);
            if ((failure as {iosErrorCode?: number})?.iosErrorCode === 14) throw failure;
            if (delay === 1000) throw new Error("The watch didn't confirm the link. Open WearBridge on the watch and try again.");
          }
        }
      }
      ensureCurrent();
      current.ready = true;
      traceLink("confirmed");
      current.resumeAlerts = !!appleBridge && watch.shareAlerts === true && info.appleAlerts;
      clearTimeout(current.setupTimeout);
      updateWatches((watches) => [watch, ...watches.filter((item) => item.id !== id && item.watchId !== info.watchId)]);
      if (current.resumeAlerts && (sawSubscription || info.compactCommands)) {
        current.resumeAlerts = false;
        void setAppleAlerts(id, true).catch((failure) => {
          if (session.current === current) report(`Alert sharing: ${describe(failure)}`);
        });
      }
      storePreference({ ...preferences.current, watchId: id });
      setDiscoveredDevices((list) => list.filter((item) => item.id !== id));
      setPhase("connected");
      setPendingId(null);
      setPairingStep(null);
      if (discovery) setPairedId(id);
      setAttempt(0);
      log("Watch identity verified and encrypted telemetry read");
    } catch (failure) {
      if (session.current !== current) return;
      traceLink("setup-failed", failure);
      if ((failure as { iosErrorCode?: number })?.iosErrorCode === 14) {
        updateWatches(items => items.map(item => item.id === id ? { ...item, needsPairing: true } : item));
      }
      release(current, client);
      setAttempt((value) => value + 1);
      report(describe(failure));
      if (!automatic) throw new Error(describe(failure));
    }
  }

  useEffect(() => {
    if (!accessorySelection || !ready || !manager.current) return;
    if (bluetoothState === "unknown") return;
    setAccessorySelection(null);
    if (bluetoothState !== "enabled") {
      report("Allow Bluetooth and turn it on to finish connecting the watch.");
      return;
    }
    const id = saved.current.find((watch) => watch.id.toLowerCase() === accessorySelection.toLowerCase())?.id
      ?? accessorySelection;
    void connect(id, false, { id, name: "WearBridge Watch", rssi: null }).catch((failure) => report(describe(failure)));
  }, [accessorySelection, ready, bluetoothState]);

  useEffect(() => {
    if (!ready || !preference.autoReconnect || !preference.watchId ||
        bluetoothState !== "enabled" || phase !== "disconnected" || isScanning ||
        pickerBusy || accessorySelection) return;
    const id = preference.watchId;
    // Retrying a revoked iOS bond cannot fix it. Wait for explicit repair.
    if (saved.current.some(item => item.id === id && item.needsPairing)) return;
    const timer = setTimeout(() => void connect(id, true).catch(() => {}),
      attempt ? Math.min(30000, 1000 * 2 ** Math.min(attempt - 1, 5)) : 300);
    return () => clearTimeout(timer);
  }, [ready, preference, bluetoothState, phase, attempt, isScanning, foreground, pickerBusy, accessorySelection]);

  async function writeTool(current: Session, payload: string) {
    const client = manager.current;
    if (!client || session.current !== current || !current.ready) throw new Error("The watch disconnected.");
    await client.writeCharacteristicWithResponseForDevice(current.id, WEARBRIDGE_SERVICE_UUID,
      COMMAND_CHARACTERISTIC_UUID, payload);
  }

  useEffect(() => {
    if (!appleBridge?.addListener) return;
    const subscription = appleBridge.addListener("cameraClosed", () => {
      const current = session.current;
      if (!current?.cameraToken) return;
      current.cameraToken = undefined;
      void writeTool(current, cameraMode(0, 0)).catch(() => {});
    });
    return () => subscription.remove();
  }, []);

  async function phoneTool(type: "photo" | "clip" | "video" | "number" | "clear") {
    const current = session.current;
    if (!appleBridge || !current?.ready || !saved.current.some((w) => w.id === current.id && w.phoneTools)) {
      throw new Error("Connect an updated watch first.");
    }
    if (type === "clear") return writeTool(current, encodeBytes(Uint8Array.of(14)));
    if (type === "number") {
      const card = await appleBridge.chooseNumber();
      if (!card) return;
      for (const packet of contactPackets(card.name, card.number)) await writeTool(current, packet);
      return;
    }
    const mode = await appleBridge.openCamera(type);
    current.cameraToken = Date.now() % 0xffffffff || 1;
    current.lastShutter = undefined;
    try {
      await writeTool(current, cameraMode(mode, current.cameraToken));
    } catch (failure) {
      await appleBridge.closeCamera();
      throw failure;
    }
  }

  async function runCommand(type: BridgeCommandType, id: string) {
    const current = session.current;
    const client = manager.current;
    if (!current?.ready || current.id !== id || !client) throw new Error("Connect the watch first.");
    if (current.command) {
      if (type === "PING") return;
      throw new Error("Wait for the current watch command to finish.");
    }
    current.command = true;
    setAction(type);
    const timeout = setTimeout(() => {
      if (session.current !== current) return;
      release(current, client);
      setAttempt((value) => value + 1);
      report("The watch stopped responding. Check that sharing is on.");
    }, 15000);
    try {
      const watch = saved.current.find((item) => item.id === id);
      const started = performance.now();
      await client.writeCharacteristicWithResponseForDevice(id, WEARBRIDGE_SERVICE_UUID,
        COMMAND_CHARACTERISTIC_UUID, encodeCommand(type, watch?.compactCommands === true));
      if (session.current !== current) return;
      if (type === "PING") setLatency(Math.round(performance.now() - started));
      if (type === "PING" || type === "SYNC_NOW") await readSnapshot(client, current);
      if (session.current !== current) return;
      current.missed = 0;
      log(`${type === "PING" ? "Heartbeat" : type === "SYNC_NOW" ? "Manual sync" : "Find watch"} acknowledged`);
    } catch (failure) {
      if (session.current === current && type === "PING") {
        current.missed = (current.missed ?? 0) + 1;
        if (current.missed >= 2) {
          release(current, client);
          setAttempt((value) => value + 1);
        }
      }
      throw failure;
    } finally {
      clearTimeout(timeout);
      current.command = false;
      if (session.current === current) setAction(null);
    }
  }

  async function setHealthSync(id: string, enabled: boolean) {
    if (!appleBridge) return;
    const watch = saved.current.find((item) => item.id === id);
    if (!watch) return;
    if (enabled) {
      const access = await appleBridge.requestHealthWriteAccess();
      if (!access.hr && !access.steps) throw new Error("Allow Steps or Heart Rate in Apple Health.");
    }
    updateWatches((items) => items.map((item) => item.id === id && item.watchId === watch.watchId
      ? { ...item, healthCursor: enabled ? 0 : undefined } : item));
    if (enabled) syncHistory(id);
  }

  async function exportNewSamples(watch: WatchDevice, isCurrent: () => boolean) {
    if (!appleBridge || watch.healthCursor === undefined) return;
    const { samples } = await loadHistory(watch.watchId);
    const pending = samples.filter((sample) => sample.id > watch.healthCursor!);
    for (let offset = 0; offset < pending.length; offset += 50) {
      const enabled = () => isCurrent() && saved.current.some((w) => w.id === watch.id && w.healthCursor !== undefined);
      if (!enabled()) return;
      const page = pending.slice(offset, offset + 50);
      await appleBridge.writeHealthSamples(watch.watchId, page);
      if (!enabled()) return;
      updateWatches((items) => items.map((item) => item.id === watch.id
        ? { ...item, healthCursor: page[page.length - 1].id } : item));
    }
  }

  function syncHistory(id: string) {
    const current = session.current;
    const client = manager.current;
    const watch = saved.current.find((item) => item.id === id);
    if (!current?.ready || current.id !== id || !client || !watch?.historySupported || historyOperation.current) return;
    const isCurrent = () => session.current === current && current.ready === true;
    historyOperation.current = receiveHistory(client, id, watch.watchId, isCurrent)
      .then(async (count) => {
        if (!isCurrent()) return;
        updateWatches((watches) => watches.map((item) => item.id === id
          ? { ...item, historyCount: count, historySyncedAt: Date.now() } : item));
        await exportNewSamples(watch, isCurrent).catch(() => log("Apple Health sync failed. Check write permissions."));
      })
      .catch((failure) => { if (isCurrent()) log(`Reading history: ${describe(failure)}`); })
      .finally(() => { historyOperation.current = null; });
  }

  async function syncWorkouts(id: string) {
    const current = session.current;
    const client = manager.current;
    const watch = saved.current.find((item) => item.id === id);
    if (!current?.ready || current.id !== id || !client || !watch?.workoutsSupported) return;
    if (current.workoutRead) return current.workoutRead;
    current.workoutRead = receiveWorkouts(client, id, watch.workouts ?? [],
      () => session.current === current,
      (workouts) => updateWatches((items) => items.map((item) => item.id === id ? { ...item, workouts } : item)),
    ).finally(() => { current.workoutRead = undefined; });
    return current.workoutRead;
  }

  async function respondToPhoneAlert(client: BleManager, current: Session, request: Uint8Array) {
    const received = preferences.current.findPhone && appleBridge
      ? await appleBridge.sendPhoneAlert().catch(() => false) : false;
    if (session.current !== current) return;
    await client.writeCharacteristicWithResponseForDevice(
      current.id, WEARBRIDGE_SERVICE_UUID, COMMAND_CHARACTERISTIC_UUID,
      encodePhoneAlertResponse(request, received),
    ).catch(() => {});
  }

  async function configurePhoneAlerts(id: string) {
    const current = session.current;
    const client = manager.current;
    const enabled = !!appleBridge && preferences.current.findPhone === true;
    if (!current?.ready || current.id !== id || !client || current.phoneAlertsConfigured === enabled ||
        !saved.current.some((watch) => watch.id === id && watch.findPhoneSupported)) return;
    await client.writeCharacteristicWithResponseForDevice(
      id, WEARBRIDGE_SERVICE_UUID, COMMAND_CHARACTERISTIC_UUID, encodePhoneAlertPreference(enabled),
    );
    current.phoneAlertsConfigured = enabled;
  }

  async function setFindPhone(enabled: boolean) {
    if (!appleBridge) return;
    if (enabled && !await appleBridge.requestPhoneAlerts()) {
      throw new Error("Allow WearBridge notifications in iPhone Settings to use Find iPhone.");
    }
    storePreference({ ...preferences.current, findPhone: enabled });
    if (session.current?.ready) await configurePhoneAlerts(session.current.id);
  }

  async function testIPhoneNotifications(id: string) {
    const client = manager.current;
    const current = session.current;
    if (!appleBridge || !client || current?.id !== id || !current.ready) throw new Error("Connect the watch first.");
    const allowed = await appleBridge.requestPhoneAlerts();
    if (session.current !== current) throw new Error("Reconnect the watch and try again.");
    if (!allowed) throw new Error("Allow WearBridge notifications in iPhone Settings to send a test alert.");
    await client.writeCharacteristicWithResponseForDevice(
      id, WEARBRIDGE_SERVICE_UUID, COMMAND_CHARACTERISTIC_UUID, START_NOTIFICATION_PROBE_BASE64,
    );
    if (session.current !== current) return;
    await appleBridge.scheduleTestAlert();
  }

  async function setAppleAlerts(id: string, enabled: boolean, sources?: number) {
    const client = manager.current;
    const current = session.current;
    const watch = saved.current.find((item) => item.id === id);
    if (!appleBridge || !client || current?.id !== id || !current.ready || !watch?.appleAlertsSupported) {
      throw new Error("Connect the watch first.");
    }
    if (current.configuringAlerts) return;
    current.resumeAlerts = false;
    const mask = sources ?? watch.alertSources ?? 3;
    const command = encodeAlertSharing(enabled, watch.alertFiltersSupported ? mask : undefined, watch.callAlertsSupported);
    current.configuringAlerts = true;
    setAlertsBusy(true);
    // An interrupted stop must also disable resuming sharing on the next connection.
    if (!enabled) {
      updateWatches((items) => items.map((item) => item.id === id ? { ...item, shareAlerts: false } : item));
    }
    try {
      await client.writeCharacteristicWithResponseForDevice(
        id, WEARBRIDGE_SERVICE_UUID, COMMAND_CHARACTERISTIC_UUID, command,
      );
      if (current !== session.current) return;
      updateWatches((items) => items.map((item) => item.id === id
        ? { ...item, shareAlerts: enabled, alertSources: mask } : item));
      setAppleAlertsRequested(enabled);
      if (watch.alertFiltersSupported) await readSnapshot(client, current);
    } finally {
      current.configuringAlerts = false;
      if (session.current === current) setAlertsBusy(false);
    }
  }

  const connectedDevice = devices.find((watch) => watch.isConnected) ?? null;
  const connectedId = connectedDevice?.id;
  const backgroundRead = useRef({ id: "", time: 0 });
  // A Core Bluetooth update can wake the app even when foreground timers are suspended.
  useEffect(() => {
    if (foreground || !connectedId || !connectedDevice?.capturedAt) return;
    const last = backgroundRead.current;
    if (last.id === connectedId && Date.now() - last.time < 60000) return;
    backgroundRead.current = { id: connectedId, time: Date.now() };
    syncHistory(connectedId);
    void configurePhoneAlerts(connectedId).catch(() => {});
  }, [foreground, connectedId, connectedDevice?.capturedAt]);
  const interval = [15, 30, 60].includes(preference.interval ?? 0) ? preference.interval! : 30;
  useEffect(() => {
    if (!connectedId || !foreground) return;
    const heartbeat = () => void runCommand("PING", connectedId).then(() => {
      const active = session.current;
      if (!active || active.id !== connectedId) return;
      // Recover legacy recordings once per connection. No recorder runs on current watches.
      void (active.archived ? Promise.resolve() : syncWorkouts(connectedId).then(() => { active.archived = true; }))
        .catch((failure) => log(`Workout sync: ${describe(failure)}`))
        .finally(() => syncHistory(connectedId));
      void configurePhoneAlerts(connectedId).catch(() => {});
    }).catch((failure) => {
      if (session.current?.id === connectedId) {
        setLatency(null);
        log(`Heartbeat unavailable: ${describe(failure)}`);
      }
    });
    heartbeat();
    const timer = setInterval(heartbeat, interval * 1000);
    return () => clearInterval(timer);
  }, [connectedId, foreground, interval]);

  function disconnectDevice(id: string) {
    if (preferences.current.watchId === id) storePreference({ ...preferences.current, watchId: null });
    if (session.current?.id === id) release(session.current);
    log("Disconnected by request");
  }

  return {
    ready, devices, connectedDevice, bluetoothState, isScanning, discoveredDevices,
    pairingStep, pairedId,
    supportsAccessorySetup, accessoryIDs, pickerBusy, setupAccessory,
    bluetoothStarted,
    beginBluetooth: () => setBluetoothStarted(true),
    phase, pendingId, action, isSyncing: action === "SYNC_NOW", latency, diagnostics, error,
    phoneTool, setHealthSync, interval,
    setIntervalSeconds: (seconds: number) => storePreference({ ...preferences.current, interval: seconds }),
    autoReconnect: preference.autoReconnect,
    setAutoReconnect: (enabled: boolean) => {
      storePreference({ ...preferences.current, autoReconnect: enabled,
        watchId: preferences.current.watchId ?? (enabled ? connectedId ?? null : null) });
      if (!enabled && session.current?.automatic && !session.current.ready) release(session.current);
    },
    findPhoneEnabled: preference.findPhone === true,
    setFindPhone,
    testIPhoneNotifications,
    appleAlertsRequested, alertsBusy,
    setAppleAlerts,
    startScan, stopScan: () => stopScan(),
    requestBluetoothPermission,
    pairDevice: (device: DiscoveredDevice) => connect(device.id, false, device),
    cancelPairing: () => {
      const current = session.current;
      if (current && !current.ready) disconnectDevice(current.id);
    },
    connectDevice: (id: string) => connect(id),
    disconnectDevice,
    removeDevice: (id: string) => {
      const watch = saved.current.find((item) => item.id === id);
      disconnectDevice(id);
      if (pairedId === id) setPairedId(null);
      updateWatches((watches) => watches.filter((watch) => watch.id !== id));
      if (watch) void Promise.resolve(historyOperation.current).then(() => removeHistory(watch.watchId)).catch(() => {});
      log("Saved watch and telemetry removed");
    },
    syncDevice: async (id: string) => {
      await runCommand("SYNC_NOW", id);
      try {
        await syncWorkouts(id);
      } finally {
        syncHistory(id);
      }
    },
    pingDevice: (id: string) => runCommand("PING", id),
    findWatch: (id: string) => runCommand("FIND_WATCH", id),
  };
}

const WatchContext = createContext<ReturnType<typeof usePhoneBridge> | null>(null);

export function WatchProvider({ children }: { children: React.ReactNode }) {
  return <WatchContext.Provider value={usePhoneBridge()}>{children}</WatchContext.Provider>;
}

export function useWatch() {
  const bridge = useContext(WatchContext);
  if (!bridge) throw new Error("useWatch must be used within WatchProvider");
  return bridge;
}
