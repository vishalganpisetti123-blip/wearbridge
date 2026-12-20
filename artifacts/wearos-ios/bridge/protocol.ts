export const BRIDGE_PROTOCOL_VERSION = 1;

export const WEARBRIDGE_SERVICE_UUID = "7f510001-1b15-4f0d-9c6e-2d92f1d5c001";
export const DEVICE_INFO_CHARACTERISTIC_UUID =
  "7f510002-1b15-4f0d-9c6e-2d92f1d5c001";
export const TELEMETRY_CHARACTERISTIC_UUID =
  "7f510003-1b15-4f0d-9c6e-2d92f1d5c001";
export const COMMAND_CHARACTERISTIC_UUID =
  "7f510004-1b15-4f0d-9c6e-2d92f1d5c001";
export const HISTORY_CHARACTERISTIC_UUID =
  "7f510005-1b15-4f0d-9c6e-2d92f1d5c001";
export const WORKOUTS_CHARACTERISTIC_UUID =
  "7f510006-1b15-4f0d-9c6e-2d92f1d5c001";

export interface BridgeDeviceInfo {
  version: number;
  watchId: string;
  model: string;
  displayName: string;
  firmwareVersion: string;
  compactCommands: boolean;
  history: boolean;
  findPhone: boolean;
  notificationProbe: boolean;
  phoneTools: boolean;
  workouts: boolean;
  appleAlerts: boolean;
  alertFilters: boolean;
  callAlerts: boolean;
}

export interface BridgeTelemetry {
  version: number;
  heartRate?: number;
  steps?: number;
  calories?: number;
  distanceMeters?: number;
  floors?: number;
  sleep?: [number, number];
  exercise?: [number, number];
  activeMinutes?: number;
  batteryLevel?: number;
  isCharging?: boolean;
  capturedAt?: number;
  alertState?: "checking" | "on" | "muted" | "failed";
  alertsReceived?: number;
}

export type BridgeCommandType = "PING" | "SYNC_NOW" | "FIND_WATCH";

export const TELEMETRY_CHANGED_BASE64 = "AQ==";
const compactCommands: Record<BridgeCommandType, string> = {
  PING: "AQ==",
  SYNC_NOW: "Ag==",
  FIND_WATCH: "Aw==",
};

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("WearBridge sent an invalid JSON object");
  }
  return value as Record<string, unknown>;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function numberInRange(
  value: unknown,
  minimum: number,
  maximum: number,
): number | undefined {
  const number = finiteNumber(value);
  return number !== undefined && number >= minimum && number <= maximum
    ? number
    : undefined;
}

export function parseDeviceInfo(json: string): BridgeDeviceInfo {
  const value = asRecord(JSON.parse(json));
  if (value.v !== BRIDGE_PROTOCOL_VERSION) {
    throw new Error(
      `Unsupported WearBridge protocol version: ${String(value.v)}`,
    );
  }
  if (typeof value.id !== "string" || !value.id.trim()) {
    throw new Error("WearBridge device info is missing its watch ID");
  }

  return {
    version: BRIDGE_PROTOCOL_VERSION,
    watchId: value.id,
    model: typeof value.m === "string" ? value.m : "Wear OS Watch",
    displayName: typeof value.n === "string" ? value.n : "WearBridge Watch",
    firmwareVersion: typeof value.fw === "string" ? value.fw : "Unknown",
    compactCommands: value.compact === true,
    history: value.history === true,
    findPhone: value.findPhone === true,
    notificationProbe: value.notificationProbe === true,
    phoneTools: value.phoneTools === true,
    workouts: value.workouts === true,
    appleAlerts: value.appleAlerts === true,
    alertFilters: value.alertFilters === true,
    callAlerts: value.callAlerts === true && value.alertFilters === true,
  };
}

function observedPeriod(raw: unknown): [number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 2 || !raw.every(Number.isSafeInteger)) return;
  const [start, end] = raw;
  if (start > 0 && end <= Date.now() + 60000 && end - start >= 60000 && end - start <= 86400000) {
    return [start, end];
  }
}

export function parseTelemetry(json: string): BridgeTelemetry {
  const value = asRecord(JSON.parse(json));
  if (value.v !== BRIDGE_PROTOCOL_VERSION) {
    throw new Error(
      `Unsupported WearBridge protocol version: ${String(value.v)}`,
    );
  }

  return {
    version: BRIDGE_PROTOCOL_VERSION,
    heartRate: numberInRange(value.hr, 20, 300),
    steps: numberInRange(value.s, 0, 1_000_000),
    calories: numberInRange(value.cal, 0, 100_000),
    distanceMeters: numberInRange(value.dm, 0, 1_000_000),
    floors: numberInRange(value.fl, 0, 10000),
    sleep: observedPeriod(value.sleep),
    exercise: observedPeriod(value.exercise),
    activeMinutes: numberInRange(value.am, 0, 1_440),
    batteryLevel: numberInRange(value.b, 0, 100),
    isCharging:
      typeof value.c === "boolean"
        ? value.c
        : value.c === 1
          ? true
          : value.c === 0
            ? false
            : undefined,
    capturedAt: numberInRange(value.ts, 1, Number.MAX_SAFE_INTEGER),
    alertState: value.alerts === "checking" || value.alerts === "on" || value.alerts === "muted" ||
      value.alerts === "failed" ? value.alerts : undefined,
    alertsReceived: numberInRange(value.received, 0, Number.MAX_SAFE_INTEGER),
  };
}

export function encodeCommand(type: BridgeCommandType, compact: boolean): string {
  if (compact) return compactCommands[type];
  if (type === "FIND_WATCH") throw new Error("Update WearBridge on the watch to use Find Watch.");
  return encodeBase64Utf8(JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, id: String(Date.now()), type }));
}

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBase64Utf8(value: string): string {
  return encodeBytes(new TextEncoder().encode(value));
}

export function encodeBytes(bytes: Uint8Array): string {
  let result = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    result += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)];
    result += index + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : "=";
    result += index + 2 < bytes.length ? alphabet[c & 63] : "=";
  }
  return result;
}

export function decodeBase64Utf8(value: string): string {
  return new TextDecoder().decode(decodeBytes(value));
}

function decodeBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(Math.floor(value.length * 3 / 4));
  let bits = 0;
  let buffer = 0;
  let length = 0;
  for (const character of value.replace(/=+$/, "")) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error("WearBridge sent invalid Base64");
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[length++] = (buffer >> bits) & 255;
    }
  }
  return bytes.subarray(0, length);
}

export const encodePhoneAlertPreference = (enabled: boolean) => enabled ? "BA==" : "BQ==";
export function encodeAlertSharing(enabled: boolean, sources?: number, callsSupported = false) {
  if (!enabled) return "CQ==";
  if (sources === undefined) return "CA==";
  if (!Number.isInteger(sources) || sources < 1 || sources > (callsSupported ? 15 : 7)) {
    throw new Error("Select at least one alert source.");
  }
  return encodeBytes(Uint8Array.of(10, sources));
}

export const START_NOTIFICATION_PROBE_BASE64 = "Bw==";

export function phoneAlertRequest(value: string): Uint8Array | null {
  if (value.length !== 8) return null;
  const bytes = decodeBytes(value);
  return bytes.length === 5 && bytes[0] === 2 ? bytes.subarray(1) : null;
}

export function encodePhoneAlertResponse(request: Uint8Array, received: boolean): string {
  return encodeBytes(Uint8Array.of(6, ...request, received ? 1 : 0));
}

export function isCameraPacket(value: string) {
  return value.length === 12 && decodeBytes(value)[0] === 3;
}

export function cameraRequest(value: string, token: number) {
  if (value.length !== 12) return null;
  const bytes = decodeBytes(value);
  if (bytes.length !== 9 || bytes[0] !== 3 || new DataView(bytes.buffer, bytes.byteOffset).getUint32(1) !== token) return null;
  return bytes.subarray(1);
}

export function cameraMode(mode: number, token: number) {
  const bytes = Uint8Array.of(11, mode, 0, 0, 0, 0);
  new DataView(bytes.buffer).setUint32(2, token);
  return encodeBytes(bytes);
}

export function contactPackets(name: string, number: string): string[] {
  if (name.length > 60 || number.length > 32 || !name.trim() || !number.trim() ||
      /[\x00-\x1f\x7f-\x9f]/.test(name + number)) throw new Error("Choose a shorter name or phone number.");
  const bytes = new TextEncoder().encode(name + "\0" + number);
  if (bytes.length > 272) throw new Error("Contact exceeds the watch limit.");
  const packets = [];
  for (let i = 0; i < bytes.length; i += 17) {
    packets.push(encodeBytes(Uint8Array.of(13, i / 17, i + 17 >= bytes.length ? 1 : 0, ...bytes.slice(i, i + 17))));
  }
  return packets;
}
