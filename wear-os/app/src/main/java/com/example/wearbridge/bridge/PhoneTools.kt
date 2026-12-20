package com.example.wearbridge.bridge

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

internal data class SharedContact(val name: String, val number: String)

/** In-memory, selected phone numbers only. One length-bounded, sequential transfer at a time. */
internal class ContactTransfer {
    private val bytes = ByteArrayOutputStream()
    private var next = -1

    fun reset() {
        next = -1
        bytes.reset()
    }

    fun append(packet: ByteArray, commit: (SharedContact) -> Unit): Boolean {
        if (packet.size !in 4..20 || packet[0].toInt() != 13 || packet[2].toInt() !in 0..1) return false
        val index = packet[1].toInt()
        if (index == 0) {
            reset()
            next = 0
        }
        if (index !in 0..15 || index != next) return false
        bytes.write(packet, 3, packet.size - 3)
        next++
        if (packet[2].toInt() == 1) {
            val data = bytes.toByteArray()
            reset()
            val fields = data.decodeToString(throwOnInvalidSequence = true).split('\u0000')
            if (fields.size != 2 || fields.any { it.isBlank() || it.any(Char::isISOControl) } ||
                fields[0].length > 60 || fields[1].length > 32) return false
            commit(SharedContact(fields[0], fields[1]))
        }
        return true
    }
}

internal fun cameraRequest(token: Int, sequence: Int): ByteArray =
    ByteBuffer.allocate(9).put(3.toByte()).putInt(token).putInt(sequence).array()
