import type { BleManager } from "react-native-ble-plx";
import { decodeBase64Utf8, encodeBase64Utf8, WEARBRIDGE_SERVICE_UUID, WORKOUTS_CHARACTERISTIC_UUID } from "./protocol";

export type Workout = {
  id: number;
  type: "walk" | "run" | "bike";
  start: number;
  end: number;
  seconds: number;
  steps?: number;
  meters?: number;
  calories?: number;
  heartRate?: number;
};

const PAGE_SIZE = 4;
const MAX_WORKOUTS = 120;

function metric(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

export function parseWorkoutPage(json: string, after: number): Workout[] {
  const page = JSON.parse(json) as { v?: unknown; records?: unknown } | null;
  if (page?.v !== 1 || !Array.isArray(page.records) || page.records.length > PAGE_SIZE) {
    throw new Error("The watch returned an unsupported workout page.");
  }
  return page.records.map((entry: unknown) => {
    if (!Array.isArray(entry) || entry.length !== 9) throw new Error("The watch returned an invalid workout.");
    const [id, type, start, end, seconds, steps, meters, calories, heartRate] = entry;
    if (!Number.isSafeInteger(id) || id <= after || !["walk", "run", "bike"].includes(type) ||
        !Number.isSafeInteger(start) || start <= 0 || !Number.isSafeInteger(end) || end < start ||
        !Number.isSafeInteger(seconds) || seconds < 0 || seconds > (end - start) / 1000 + 2) {
      throw new Error("The watch returned an invalid workout.");
    }
    after = id;
    return { id, type, start, end, seconds, steps: metric(steps, 0, 1_000_000),
      meters: metric(meters, 0, 1_000_000), calories: metric(calories, 0, 100_000), heartRate: metric(heartRate, 20, 300) };
  });
}

export async function receiveWorkouts(
  client: BleManager, device: string, saved: Workout[], active: () => boolean,
  store: (workouts: Workout[]) => void,
) {
  let workouts = saved;
  let cursor = workouts[workouts.length - 1]?.id ?? 0;
  for (let index = 0; index < MAX_WORKOUTS / PAGE_SIZE && active(); index++) {
    await client.writeCharacteristicWithResponseForDevice(
      device, WEARBRIDGE_SERVICE_UUID, WORKOUTS_CHARACTERISTIC_UUID, encodeBase64Utf8(String(cursor)),
    );
    if (!active()) return;
    const result = await client.readCharacteristicForDevice(device, WEARBRIDGE_SERVICE_UUID, WORKOUTS_CHARACTERISTIC_UUID);
    if (!active()) return;
    if (!result.value) throw new Error("The watch returned an empty workout page.");
    const page = parseWorkoutPage(decodeBase64Utf8(result.value), cursor);
    if (!page.length) return;
    workouts = [...workouts, ...page].slice(-MAX_WORKOUTS);
    store(workouts);
    cursor = page[page.length - 1].id;
    if (page.length < PAGE_SIZE) return;
  }
}
