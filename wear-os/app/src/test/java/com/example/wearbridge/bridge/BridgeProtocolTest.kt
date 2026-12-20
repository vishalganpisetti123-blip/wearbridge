package com.example.wearbridge.bridge

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeProtocolTest {
    @Test
    fun acceptsOnlyExplicitAlertSourceMasks() {
        for (mask in 1..15) assertEquals(mask, BridgeProtocol.alertFilter(byteArrayOf(10, mask.toByte())))
        for (invalid in listOf(byteArrayOf(10), byteArrayOf(8, 1), byteArrayOf(10, 0), byteArrayOf(10, 16),
            byteArrayOf(10, -1), byteArrayOf(10, 3, 4))) {
            assertNull(BridgeProtocol.alertFilter(invalid))
        }
    }

    @Test
    fun suppliesWholeIdentityToAttEvenWhenItsMtuIsUnknownToTheApp() {
        val identity = BridgeProtocol.encodeDeviceInfo(
            DeviceInfo(
                watchId = "fca58595-d1cd-4fca-a923-4fc79b80ee10",
                model = "Pixel Watch 3",
                displayName = "WearBridge Pixel Watch 3",
                firmwareVersion = "1.0",
            ),
        )
        assertTrue(identity.size > 22)
        assertArrayEquals(identity, BridgeProtocol.readResponseAtOffset(identity, 0))

        for (mtu in listOf(23, 48, 185)) {
            val received = ArrayList<Byte>()
            do {
                val suffix = requireNotNull(BridgeProtocol.readResponseAtOffset(identity, received.size))
                val fragment = suffix.take(mtu - 1)
                received.addAll(fragment)
            } while (fragment.size == mtu - 1)
            assertArrayEquals(identity, received.toByteArray())
        }

        assertArrayEquals(byteArrayOf(), BridgeProtocol.readResponseAtOffset(identity, identity.size))
        assertNull(BridgeProtocol.readResponseAtOffset(identity, identity.size + 1))
        assertNull(BridgeProtocol.readResponseAtOffset(identity, -1))
    }

    @Test
    fun compactCommandsFitTheDefaultAttPayload() {
        assertEquals("PING", BridgeProtocol.decodeCommand(byteArrayOf(1)).type)
        assertEquals("SYNC_NOW", BridgeProtocol.decodeCommand(byteArrayOf(2)).type)
        assertEquals("FIND_WATCH", BridgeProtocol.decodeCommand(byteArrayOf(3)).type)
        assertThrows(Exception::class.java) { BridgeProtocol.decodeCommand(byteArrayOf(0)) }
    }

    @Test
    fun acceptsOnlyVersionedBridgeCommands() {
        assertTrue(
            BridgeProtocol.isSupported(
                BridgeProtocol.decodeCommand(
                    """{"v":1,"id":"request-1","type":"SYNC_NOW"}""".encodeToByteArray()
                )
            )
        )
        assertFalse(
            BridgeProtocol.isSupported(
                BridgeProtocol.decodeCommand(
                    """{"v":2,"id":"request-2","type":"SYNC_NOW"}""".encodeToByteArray()
                )
            )
        )
        assertFalse(
            BridgeProtocol.isSupported(
                BridgeProtocol.decodeCommand(
                    """{"v":1,"id":"request-3","type":"DELETE_DATA"}""".encodeToByteArray()
                )
            )
        )
    }

    @Test
    fun telemetryPayloadStaysSmallEnoughForNegotiatedBleTransfers() {
        val payload = BridgeProtocol.encodeTelemetry(
            BleTelemetry(
                heartRate = 180,
                steps = 123_456,
                calories = 9_999,
                distanceMeters = 99_999,
                activeMinutes = 1_440,
                batteryLevel = 100,
                isCharging = true,
                capturedAt = 1_800_000_000_000,
            )
        )

        assertTrue(payload.decodeToString().contains("\"v\":1"))
        assertTrue(payload.size < 180)
    }

    @Test
    fun malformedCommandIsRejected() {
        assertThrows(Exception::class.java) {
            BridgeProtocol.decodeCommand("not-json".encodeToByteArray())
        }
        assertFalse(
            BridgeProtocol.isSupported(
                BridgeCommand(version = 1, id = "", type = "SYNC_NOW")
            )
        )
    }
}
