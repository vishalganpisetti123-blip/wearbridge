import AsyncStorage from "@react-native-async-storage/async-storage";
import type { BleManager } from "react-native-ble-plx";

import {
  decodeBase64Utf8,
  encodeBase64Utf8,
  HISTORY_CHARACTERISTIC_UUID,
  WEARBRIDGE_SERVICE_UUID,
} from "./protocol";

export type HistorySample = {
  id: number;
  kind: "hr" | "steps";
  start: number;
  end: number;
  value: number;
};

const PAGE_SIZE = 6;
const MAX_PAGES_PER_SYNC = 32;
const MAX_LOCAL_SAMPLES = 2048;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const historyKey = (watchID: string) => `@wearbridge_history_v1/${watchID}`;

export function parseHistoryPage(payload: string, cursor: number): HistorySample[] {
  const page = JSON.parse(payload) as { v?: unknown; records?: unknown } | null;
  if (page?.v !== 1 || !Array.isArray(page.records) || page.records.length > PAGE_SIZE) {
    throw new Error("The watch returned an unsupported history page.");
  }
  return page.records.map((record: unknown) => {
    if (!Array.isArray(record) || record.length !== 5) throw new Error("The watch returned an invalid reading.");
    const [id, kind, start, end, value] = record;
    if (!Number.isSafeInteger(id) || id <= cursor || !Number.isSafeInteger(start) || start <= 0 ||
        !Number.isSafeInteger(end) || end < start || !Number.isFinite(value) ||
        (kind === "hr" ? value < 20 || value > 300 || end !== start
          : kind !== "steps" || !Number.isSafeInteger(value) || value <= 0 || value > 1_000_000 || end === start)) {
      throw new Error("The watch returned an invalid reading.");
    }
    cursor = id;
    return { id, kind, start, end, value };
  });
}

export async function loadHistory(watchID: string): Promise<{ cursor: number; samples: HistorySample[] }> {
  const raw = await AsyncStorage.getItem(historyKey(watchID));
  if (raw === null) return { cursor: 0, samples: [] };
  const history = JSON.parse(raw);
  if (!Number.isSafeInteger(history?.cursor) || history.cursor < 0 || !Array.isArray(history?.samples)) {
    throw new Error("Saved watch history could not be read.");
  }
  return { cursor: history.cursor, samples: history.samples.filter((sample: HistorySample) => sample.end >= Date.now() - RETENTION_MS) };
}

export function removeHistory(watchID: string) {
  return AsyncStorage.removeItem(historyKey(watchID));
}

export async function receiveHistory(
  client: BleManager, deviceID: string, watchID: string, isCurrent: () => boolean,
) {
  const stored = await loadHistory(watchID);
  let cursor = stored.cursor;
  const added: HistorySample[] = [];
  try {
    for (let page = 0; page < MAX_PAGES_PER_SYNC && isCurrent(); page++) {
      await client.writeCharacteristicWithResponseForDevice(
        deviceID, WEARBRIDGE_SERVICE_UUID, HISTORY_CHARACTERISTIC_UUID, encodeBase64Utf8(String(cursor)),
      );
      if (!isCurrent()) break;
      const result = await client.readCharacteristicForDevice(
        deviceID, WEARBRIDGE_SERVICE_UUID, HISTORY_CHARACTERISTIC_UUID,
      );
      if (!result.value) throw new Error("The watch returned an empty history page.");
      const samples = parseHistoryPage(decodeBase64Utf8(result.value), cursor);
      if (samples.length === 0) break;
      added.push(...samples);
      cursor = samples[samples.length - 1].id;
      if (samples.length < PAGE_SIZE) break;
    }
  } finally {
    const samples = [...stored.samples, ...added].slice(-MAX_LOCAL_SAMPLES);
    if (added.length) await AsyncStorage.setItem(historyKey(watchID), JSON.stringify({ cursor, samples }));
  }
  return Math.min(stored.samples.length + added.length, MAX_LOCAL_SAMPLES);
}
