package com.example.wearbridge.bridge

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.util.UUID

object BridgeProtocol {
    const val VERSION = 1
    const val MAX_COMMAND_BYTES = 180
    const val TELEMETRY_CHANGED: Byte = 1

    val SERVICE_UUID: UUID = UUID.fromString("7f510001-1b15-4f0d-9c6e-2d92f1d5c001")
    val DEVICE_INFO_UUID: UUID = UUID.fromString("7f510002-1b15-4f0d-9c6e-2d92f1d5c001")
    val TELEMETRY_UUID: UUID = UUID.fromString("7f510003-1b15-4f0d-9c6e-2d92f1d5c001")
    val COMMAND_UUID: UUID = UUID.fromString("7f510004-1b15-4f0d-9c6e-2d92f1d5c001")
    val HISTORY_UUID: UUID = UUID.fromString("7f510005-1b15-4f0d-9c6e-2d92f1d5c001")
    val WORKOUTS_UUID: UUID = UUID.fromString("7f510006-1b15-4f0d-9c6e-2d92f1d5c001")
    val CLIENT_CONFIGURATION_UUID: UUID =
        UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

    private val json = Json {
        encodeDefaults = true
        ignoreUnknownKeys = true
    }

    fun encodeDeviceInfo(info: DeviceInfo): ByteArray =
        json.encodeToString(DeviceInfo.serializer(), info).encodeToByteArray()

    fun encodeTelemetry(telemetry: BleTelemetry): ByteArray =
        json.encodeToString(BleTelemetry.serializer(), telemetry).encodeToByteArray()

    /** The ATT server trims this suffix to the negotiated read response size. */
    fun readResponseAtOffset(value: ByteArray?, offset: Int): ByteArray? =
        if (value == null || offset !in 0..value.size) null
        else if (offset == 0) value
        else value.copyOfRange(offset, value.size)

    fun alertFilter(value: ByteArray): Int? {
        if (value.size != 2 || value[0] != 10.toByte()) return null
        return value[1].toInt().takeIf { it in 1..15 }
    }

    fun decodeCommand(value: ByteArray): BridgeCommand =
        when {
            value.contentEquals(byteArrayOf(1)) -> BridgeCommand(VERSION, "compact", "PING")
            value.contentEquals(byteArrayOf(2)) -> BridgeCommand(VERSION, "compact", "SYNC_NOW")
            value.contentEquals(byteArrayOf(3)) -> BridgeCommand(VERSION, "compact", "FIND_WATCH")
            else -> json.decodeFromString(BridgeCommand.serializer(), value.decodeToString())
        }

    fun isSupported(command: BridgeCommand): Boolean =
        command.version == VERSION &&
            command.id.isNotBlank() &&
            command.id.length <= 64 &&
            command.type in setOf("PING", "SYNC_NOW", "FIND_WATCH")
}

@Serializable
data class DeviceInfo(
    @SerialName("v") val version: Int = BridgeProtocol.VERSION,
    @SerialName("id") val watchId: String,
    @SerialName("m") val model: String,
    @SerialName("n") val displayName: String,
    @SerialName("fw") val firmwareVersion: String,
    @SerialName("compact") val compactCommands: Boolean = true,
    @SerialName("history") val history: Boolean = true,
    @SerialName("findPhone") val findPhone: Boolean = true,
    @SerialName("notificationProbe") val notificationProbe: Boolean = true,
    @SerialName("phoneTools") val phoneTools: Boolean = true,
    @SerialName("workouts") val workouts: Boolean = true,
    @SerialName("appleAlerts") val appleAlerts: Boolean = true,
    @SerialName("callAlerts") val callAlerts: Boolean = true,
    @SerialName("alertFilters") val alertFilters: Boolean = true,
)

@Serializable
data class BleTelemetry(
    @SerialName("v") val version: Int = BridgeProtocol.VERSION,
    @SerialName("hr") val heartRate: Int? = null,
    @SerialName("s") val steps: Long? = null,
    @SerialName("cal") val calories: Int? = null,
    @SerialName("dm") val distanceMeters: Int? = null,
    @SerialName("fl") val floors: Int? = null,
    @SerialName("sleep") val sleep: List<Long>? = null,
    @SerialName("exercise") val exercise: List<Long>? = null,
    @SerialName("am") val activeMinutes: Int? = null,
    @SerialName("b") val batteryLevel: Int?,
    @SerialName("c") val isCharging: Boolean,
    @SerialName("ts") val capturedAt: Long = System.currentTimeMillis(),
    @SerialName("alerts") val alertState: String? = null,
    @SerialName("received") val received: Int = 0,
)

@Serializable
data class BridgeCommand(
    @SerialName("v") val version: Int,
    val id: String,
    val type: String,
)
