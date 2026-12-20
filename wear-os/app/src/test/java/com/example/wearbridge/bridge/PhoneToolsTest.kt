package com.example.wearbridge.bridge

import org.junit.Assert.*
import org.junit.Test

class PhoneToolsTest {
    @Test fun commitsOnlyCompleteContact() {
        val receiver = ContactTransfer()
        val result = mutableListOf<SharedContact>()
        val payload = "Zoë\u0000+123456".encodeToByteArray()
        assertTrue(receiver.append(byteArrayOf(13, 0, 0) + payload.take(3).toByteArray()) { result.add(it) })
        assertTrue(result.isEmpty())
        assertFalse(receiver.append(byteArrayOf(13, 2, 1, 1)) { fail() })
        assertTrue(receiver.append(byteArrayOf(13, 1, 1) + payload.drop(3).toByteArray()) { result.add(it) })
        assertEquals(listOf(SharedContact("Zoë", "+123456")), result)
        assertFalse(receiver.append(byteArrayOf(13, 1, 1, 1)) { fail() })
    }

    @Test fun sessionResetRejectsStaleData() {
        val receiver = ContactTransfer()
        receiver.append(byteArrayOf(13, 0, 0, 65, 0)) { fail() }
        receiver.reset()
        assertFalse(receiver.append(byteArrayOf(13, 1, 1, 49)) { fail() })
        assertFalse(receiver.append(byteArrayOf(13, 0, 1, 0, 49)) { fail() })
    }

    @Test fun shutterCarriesSessionAndSequence() {
        assertArrayEquals(byteArrayOf(3, 1, 2, 3, 4, 0, 0, 0, 1), cameraRequest(0x01020304, 1))
    }
}
