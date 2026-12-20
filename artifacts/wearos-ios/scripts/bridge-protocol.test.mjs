// Run with Node 22.18+ from the Expo project.
import test from "node:test";
import assert from "node:assert/strict";
import {
  cameraMode, cameraRequest, contactPackets, encodeAlertSharing, encodeCommand,
  parseTelemetry, parseDeviceInfo, phoneAlertRequest, encodePhoneAlertResponse,
} from "../bridge/protocol.ts";

const bytes = (encoded) => Buffer.from(encoded, "base64");

test("tools require an explicit capability on the connected peer", () => {
  assert.equal(parseDeviceInfo('{"v":1,"id":"watch"}').phoneTools, false);
  assert.equal(parseDeviceInfo('{"v":1,"id":"watch","phoneTools":true}').phoneTools, true);
});

test("contacts fit the minimum BLE payload and preserve split UTF-8 characters", () => {
  const name = "abcdefghijklmnop🙂";
  const packets = contactPackets(name, "+1 555 0100").map(bytes);
  assert.ok(packets.length > 1);
  for (const [index, packet] of packets.entries()) {
    assert.ok(packet.length <= 20);
    assert.deepEqual([...packet.subarray(0, 3)], [13, index, Number(index === packets.length - 1)]);
  }
  const payload = Buffer.concat(packets.map(packet => packet.subarray(3)));
  assert.equal(payload.toString(), name + "\0+1 555 0100");
  for (const invalid of ["", " ", "a\0b", "a\nb", "a".repeat(61)]) {
    assert.throws(() => contactPackets(invalid, "123"));
  }
});

test("shutter correlates only to the open preview and cannot ring the phone", () => {
  const token = 0x01020304;
  assert.deepEqual([...bytes(cameraMode(2, token))], [11, 2, 1, 2, 3, 4]);
  const packet = Buffer.from([3, 1, 2, 3, 4, 0, 0, 0, 1]).toString("base64");
  assert.deepEqual([...cameraRequest(packet, token)], [1, 2, 3, 4, 0, 0, 0, 1]);
  assert.equal(cameraRequest(packet, token + 1), null);
  assert.equal(cameraRequest(packet.slice(0, 8), token), null);
  assert.equal(phoneAlertRequest(packet), null);
  assert.equal(cameraRequest(encodeCommand("FIND_WATCH", true), token), null);
});

test("find phone and iPhone sharing commands remain distinct", () => {
  const id = phoneAlertRequest(Buffer.from([2, 1, 2, 3, 4]).toString("base64"));
  assert.deepEqual([...bytes(encodePhoneAlertResponse(id, true))], [6, 1, 2, 3, 4, 1]);
  assert.deepEqual([...bytes(encodeAlertSharing(true, 3))], [10, 3]);
  assert.deepEqual([...bytes(encodeAlertSharing(false))], [9]);
  assert.throws(() => encodeAlertSharing(true, 0));
  assert.throws(() => encodeAlertSharing(true, 8));
});

test("calls require the new watch capability and an explicit mask", () => {
  assert.throws(() => encodeAlertSharing(true, 8));
  assert.equal(parseDeviceInfo('{"v":1,"id":"watch","callAlerts":true}').callAlerts, false);
  assert.deepEqual([...bytes(encodeAlertSharing(true, 11, true))], [10, 11]);
  assert.throws(() => encodeAlertSharing(true, 16, true));
});

test("reject malformed passive intervals without losing valid readings", () => {
  const time = Date.now();
  const result = parseTelemetry(JSON.stringify({v:1, fl:3, sleep:[time - 3600000, time], exercise:[time, time - 10]}));
  assert.equal(result.floors, 3);
  assert.deepEqual(result.sleep, [time - 3600000, time]);
  assert.equal(result.exercise, undefined);
});
