const fs = require("node:fs");
const ts = require(process.cwd() + "/node_modules/typescript");
const assert = require("node:assert/strict");
// Use a matching React and renderer from a separate test environment.
// This keeps React Native and native Bluetooth permissions out of the test.
const testRequire = require("node:module").createRequire(
  require.resolve("react-test-renderer"),
);
const React = testRequire("react");
const { create, act } = require("react-test-renderer");
global.IS_REACT_ACT_ENVIRONMENT = true;
const storage = new Map();
const asyncStorage = {
  getItem: async (key) => storage.get(key) ?? null,
  setItem: async (key, value) => storage.set(key, value),
  removeItem: async (key) => storage.delete(key),
  multiGet: async (keys) => keys.map((key) => [key, storage.get(key) ?? null]),
};
const subscription = { remove() {} };
const mocks = {
  react: React,
  "react/jsx-runtime": testRequire("react/jsx-runtime"),
  "react-native": {
    Platform: { OS: "ios" },
    AppState: { currentState: "active", addEventListener: () => subscription },
  },
  "@react-native-async-storage/async-storage": asyncStorage,
  "@/bridge/apple": {
    appleBridge: {
      openCamera: async () => 1,
      shutter: async () => {
        shots++;
        return 1;
      },
      closeCamera: async () => {},
      chooseNumber: async () => ({ name: "Test", number: "+123" }),
      requestHealthWriteAccess: async () => ({ hr: true, steps: true }),
      writeHealthSamples: async (id, rows) => {
        writes += rows.length;
        return rows.length;
      },
      requestPhoneAlerts: async () => true,
      scheduleTestAlert: async () => {
        testAlerts++;
      },
    },
    supportsAccessorySetup: false,
  },
};
function load(file) {
  const source = fs.readFileSync(file, "utf8");
  const js = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const result = {};
  Function(
    "exports",
    "require",
    js,
  )(result, (key) => mocks[key] ?? require(key));
  return result;
}
const protocol =
  (mocks["./protocol"] =
  mocks["@/bridge/protocol"] =
    load("bridge/protocol.ts"));
mocks["@/bridge/history"] = load("bridge/history.ts");
mocks["@/bridge/workouts"] = load("bridge/workouts.ts");
const char = (obj) => ({
  value: protocol.encodeBase64Utf8(JSON.stringify({ v: 1, ...obj })),
});
const commands = [],
  wire = [];
let lostBond = false,
  failLink = false,
  shots = 0,
  writes = 0,
  testAlerts = 0,
  acknowledged = false;
let monitor,
  alertState,
  watchId = "original",
  workoutCursor = 0,
  historyCursor = 0;
let lookups = 0,
  scanOpen = false,
  failScan = false;
class BleManager {
  async startDeviceScan(services, _, cb) {
    assert.deepEqual(services, [protocol.WEARBRIDGE_SERVICE_UUID]);
    assert.equal(scanOpen, false);
    lookups++;
    scanOpen = true;
    if (failScan) throw new Error("Scan unavailable");
    cb(null, { id: "unknown-peer" });
    cb(null, { id: "PHONE-PEER" });
  }
  async stopDeviceScan() {
    scanOpen = false;
  }

  onStateChange(fn) {
    fn("PoweredOn");
    return subscription;
  }
  async connectToDevice(id) {
    if (lostBond)
      throw Object.assign(new Error("Device UUID connection failed"), {
        iosErrorCode: 14,
      });
    assert.equal(id, "phone-peer");
    assert.equal(scanOpen, false);
    return {
      id,
      discoverAllServicesAndCharacteristics: async () => {},
      readCharacteristicForService: async (_, uuid) =>
        uuid === protocol.DEVICE_INFO_CHARACTERISTIC_UUID
          ? char({
              id: watchId,
              m: "Pixel Watch 3",
              compact: true,
              phoneTools: true,
              workouts: true,
              history: true,
              appleAlerts: true,
              alertFilters: true,
              callAlerts: true,
            })
          : char({ b: 68, ts: Date.now() }),
      monitorCharacteristicForService: (_, uuid, cb) => {
        monitor = cb;
        return subscription;
      },
    };
  }
  async writeCharacteristicWithResponseForDevice(id, _, uuid, data) {
    if (uuid === protocol.WORKOUTS_CHARACTERISTIC_UUID)
      workoutCursor = Number(protocol.decodeBase64Utf8(data));
    if (uuid === protocol.HISTORY_CHARACTERISTIC_UUID)
      historyCursor = Number(protocol.decodeBase64Utf8(data));
    if (uuid === protocol.COMMAND_CHARACTERISTIC_UUID) {
      const bytes = [...Buffer.from(data, "base64")];
      wire.push(bytes);
      if (bytes[0] === 1) {
        if (failLink) throw new Error("Not subscribed");
        acknowledged = true;
      }
      if (bytes[0] === 10 || bytes[0] === 9) {
        assert.ok(acknowledged);
        commands.push(bytes);
        alertState = bytes[0] === 10 ? "on" : null;
      }
    }
  }
  async readCharacteristicForDevice(id, _, uuid) {
    if (uuid === protocol.WORKOUTS_CHARACTERISTIC_UUID)
      return char({
        records: workoutCursor
          ? []
          : [[1, "walk", 1000, 38000, 37, 82, 63, 3, 82]],
      });
    if (uuid === protocol.HISTORY_CHARACTERISTIC_UUID) {
      let stamp = Date.now() - 100;
      return char({
        records: historyCursor ? [] : [[1, "hr", stamp, stamp, 80]],
      });
    }
    return char({ ts: Date.now(), alerts: alertState, b: 68, received: 0 });
  }
  onDeviceDisconnected() {
    return subscription;
  }
  async cancelDeviceConnection() {}
  async destroy() {}
}
mocks["react-native-ble-plx"] = { BleManager, BleErrorCode: {} };
const { WatchProvider, useWatch } = load("context/WatchContext.tsx");
let current, root;
function Probe() {
  current = useWatch();
  return null;
}
const step = (fn) =>
  act(async () => {
    await fn();
  });
async function connect() {
  await step(() => current.connectDevice("phone-peer"));
}
async function disconnect() {
  await step(() => current.disconnectDevice("phone-peer"));
  alertState = null;
}
async function test() {
  await step(() => {
    root = create(
      React.createElement(WatchProvider, null, React.createElement(Probe)),
    );
  });
  await step(() => current.beginBluetooth());
  await connect();
  assert.equal(current.connectedDevice.batteryLevel, 68);
  assert.ok(current.connectedDevice.phoneTools);
  await step(() => current.testIPhoneNotifications("phone-peer"));
  assert.equal(testAlerts, 1);
  await step(() => current.phoneTool("number"));
  assert.equal(wire.at(-1)[0], 13);
  await step(() => current.phoneTool("clear"));
  assert.deepEqual(wire.at(-1), [14]);
  await step(() => current.phoneTool("photo"));
  const token = wire.at(-1).slice(2);
  const shot = {
    value: Buffer.from([3, ...token, 0, 0, 0, 1]).toString("base64"),
  };
  await step(() => monitor(null, shot));
  await step(() => monitor(null, shot));
  assert.equal(shots, 1);
  assert.deepEqual(wire.at(-1), [12, ...token, 0, 0, 0, 1, 1]);
  await step(() => current.setHealthSync("phone-peer", true));
  assert.equal(writes, 1);
  await step(() => current.syncDevice("phone-peer"));
  assert.equal(writes, 1);
  await step(() => current.setHealthSync("phone-peer", false));
  await step(() => current.setAppleAlerts("phone-peer", true));
  assert.equal(current.connectedDevice.alertState, "on");
  assert.deepEqual(commands, [[10, 3]]);
  await step(() => current.setAppleAlerts("phone-peer", true, 2));
  await step(() => current.syncDevice("phone-peer"));
  await step(() => current.syncDevice("phone-peer"));
  assert.equal(current.connectedDevice.workouts.length, 1);
  assert.equal(current.connectedDevice.workouts[0].seconds, 37);
  assert.equal(current.connectedDevice.historyCount, 1);
  await disconnect();
  acknowledged = false;
  await connect();
  assert.equal(lookups, 1);
  assert.equal(commands.length, 3);
  failScan = true;
  await step(() => monitor(null, char({ ts: Date.now(), b: 67 })));
  assert.deepEqual(commands, [
    [10, 3],
    [10, 2],
    [10, 2],
  ]);
  await step(() =>
    monitor(null, char({ ts: Date.now(), b: 67, alerts: "on", received: 1 })),
  );
  assert.equal(current.connectedDevice.alertsReceived, 1);
  assert.equal(commands.length, 3);
  await step(() => current.setAppleAlerts("phone-peer", false));
  await disconnect();
  acknowledged = false;
  await connect();
  await step(() => monitor(null, char({ ts: Date.now() })));
  assert.equal(commands.length, 4);
  assert.deepEqual(commands.at(-1), [9]);
  await step(() => current.setAppleAlerts("phone-peer", true));
  await disconnect();
  watchId = "different";
  await connect();
  await step(() => monitor(null, char({ ts: Date.now() })));
  assert.equal(commands.length, 5);
  assert.equal(current.connectedDevice.shareAlerts, false);
  await disconnect();
  failLink = true;
  await step(async () => {
    await assert.rejects(
      () => current.connectDevice("phone-peer"),
      /confirm the link/,
    );
  });
  assert.equal(current.connectedDevice, null);
  assert.equal(lookups, 4);
  const events = JSON.parse(storage.get("@wearbridge_link_events_v1"));
  assert.ok(events.some((e) => e.step === "scan-failed"));
  assert.ok(events.length <= 16);
  assert.ok(!JSON.stringify(events).includes("phone-peer"));
  failLink = false;
  lostBond = true;
  const saved = current.devices[0].watchId;
  await step(async () => {
    await assert.rejects(
      () => current.connectDevice("phone-peer"),
      /pairing has changed/,
    );
  });
  assert.equal(current.devices[0].needsPairing, true);
  assert.equal(current.devices[0].watchId, saved);
  lostBond = false;
  await connect();
  assert.ok(!current.connectedDevice.needsPairing);
  await step(() => current.setAppleAlerts("phone-peer", true, 11));
  assert.deepEqual(commands.at(-1), [10, 11]);
  const end = Date.now();
  const interval = {
    sleep: [end - 3600000, end],
    exercise: [end - 7200000, end - 6100000],
    fl: 4,
  };
  for (let i = 0; i < 2; i++)
    await step(() => monitor(null, char({ ts: Date.now(), ...interval })));
  assert.equal(current.connectedDevice.periods.length, 2);
  assert.equal(current.connectedDevice.periods[0].kind, "sleep");
  assert.equal(current.connectedDevice.floors, 4);
  await step(() => current.findWatch("phone-peer"));
  assert.ok(wire.some((bytes) => bytes.length === 1 && bytes[0] === 3));
  console.log(
    "Stale pairing recovery, alert masks, activity deduplication and watch finder passed",
  );
  console.log(
    "Saved watch scan, ignore other peer, scanner failure, bounded diagnostics passed.",
  );
  console.log(
    "Simulated BLE passed: unacknowledged peer blocked, camera duplicate, selected contact, local test, automatic Health,  pairing, repeat sync, workout deduplication, history, alert filters, reconnect ordering, stop, different identity.",
  );
}
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => step(() => root?.unmount()));
