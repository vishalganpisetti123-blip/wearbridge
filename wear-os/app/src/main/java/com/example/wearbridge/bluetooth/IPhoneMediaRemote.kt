package com.example.wearbridge.bluetooth

import android.annotation.SuppressLint
import com.example.wearbridge.BuildConfig
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.example.wearbridge.bridge.BridgeProtocol
import java.util.UUID
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

internal enum class MediaCommand(val code: Int, val label: String) {
    PLAY(0, "Play"), PAUSE(1, "Pause"), TOGGLE(2, "Play / pause"),
    NEXT(3, "Next"), PREVIOUS(4, "Previous"), LOUDER(5, "Volume +"), QUIETER(6, "Volume −"),
}

internal data class RemoteState(
    val status: String = "",
    val supported: Set<MediaCommand> = emptySet(),
    val busy: Boolean = false,
    val track: String = "",
    val artist: String = "",
    val playing: Boolean? = null,
    val volume: Float? = null,
)

/** One Apple Media Service subscription per active phone session. */
@SuppressLint("MissingPermission")
internal class IPhoneMediaRemote(private val context: Context) {
    private val serviceId = UUID.fromString("89D3502B-0F36-433A-8EF4-C502AD55F8DC")
    private val entityId = UUID.fromString("2F7CABCE-808D-411F-9A0C-BB92BA96C102")
    private val remoteId = UUID.fromString("9B3C81D8-57B1-4A8A-B8DF-0E56F7CA51C2")
    private val main = Handler(Looper.getMainLooper())
    private val current = MutableStateFlow(RemoteState())
    val state = current.asStateFlow()
    private var client: BluetoothGatt? = null
    private var remote: BluetoothGattCharacteristic? = null
    private var subscribed = false
    private var playerRequested = false
    val active get() = client != null
    private val timeout = Runnable { close("iPhone media timed out") }

    fun open(phone: BluetoothDevice) {
        close()
        current.value = RemoteState("Connecting to media…", busy = true)
        client = runCatching { phone.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE) }.getOrNull()
        if (client == null) close("Media unavailable") else main.postDelayed(timeout, 15000)
    }

    fun close(reason: String = "") {
        main.removeCallbacks(timeout)
        val connection = client
        client = null
        remote = null
        subscribed = false
        playerRequested = false
        connection?.close()
        current.value = RemoteState(reason)
    }

    @Suppress("DEPRECATION")
    fun send(command: MediaCommand) {
        val connection = client ?: return
        val characteristic = remote ?: return
        if (!subscribed || current.value.busy || command !in current.value.supported) return
        val bytes = byteArrayOf(command.code.toByte())
        val mode = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        val queued = runCatching {
            if (Build.VERSION.SDK_INT >= 33) {
                connection.writeCharacteristic(characteristic, bytes, mode) == BluetoothStatusCodes.SUCCESS
            } else {
                characteristic.writeType = mode
                characteristic.value = bytes
                connection.writeCharacteristic(characteristic)
            }
        }.getOrDefault(false)
        if (!queued) return close("Command unavailable")
        current.value = current.value.copy(busy = true)
        main.postDelayed(timeout, 6000)
    }

    @Suppress("DEPRECATION")
    private fun subscribe(connection: BluetoothGatt, id: UUID = remoteId): Boolean {
        val control = connection.getService(serviceId)?.getCharacteristic(id) ?: return false
        val descriptor = control.getDescriptor(BridgeProtocol.CLIENT_CONFIGURATION_UUID) ?: return false
        if (id == remoteId) remote = control
        if (!connection.setCharacteristicNotification(control, true)) return false
        val bytes = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        return if (Build.VERSION.SDK_INT >= 33) {
            connection.writeDescriptor(descriptor, bytes) == BluetoothStatusCodes.SUCCESS
        } else {
            descriptor.value = bytes
            connection.writeDescriptor(descriptor)
        }
    }

    @Suppress("DEPRECATION")
    private fun requestAttributes(gatt: BluetoothGatt, entity: BluetoothGattCharacteristic, player: Boolean): Boolean {
        // AMS expects one entity per write. Subscribe to title/artist first, then playback/volume.
        val selection = if (player) byteArrayOf(0, 1, 2) else byteArrayOf(2, 0, 2)
        val mode = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        return if (Build.VERSION.SDK_INT >= 33) {
            gatt.writeCharacteristic(entity, selection, mode) == BluetoothStatusCodes.SUCCESS
        } else {
            entity.writeType = mode
            entity.value = selection
            gatt.writeCharacteristic(entity)
        }
    }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            main.post {
                if (gatt !== client) return@post
                if (status != BluetoothGatt.GATT_SUCCESS || newState != BluetoothProfile.STATE_CONNECTED ||
                    !runCatching { gatt.discoverServices() }.getOrDefault(false)
                ) close("Media disconnected")
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            main.post {
                if (gatt !== client) return@post
                if (status != BluetoothGatt.GATT_SUCCESS || !runCatching { subscribe(gatt) }.getOrDefault(false)) {
                    close("iPhone media unavailable")
                }
            }
        }

        override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            main.post {
                if (gatt !== client) return@post
                val target = descriptor.characteristic
                if (target.uuid == remoteId) {
                    if (status != BluetoothGatt.GATT_SUCCESS) return@post close("Media access denied")
                    subscribed = true
                    if (runCatching { subscribe(gatt, entityId) }.getOrDefault(false)) return@post
                } else if (target.uuid == entityId && status == BluetoothGatt.GATT_SUCCESS &&
                    runCatching { requestAttributes(gatt, target, false) }.getOrDefault(false)
                ) return@post
                main.removeCallbacks(timeout)
                current.value = current.value.copy(busy = false, status = label(current.value.supported))
            }
        }

        private fun label(commands: Set<MediaCommand>) =
            if (commands.isEmpty()) "Start music on iPhone" else "iPhone media"

        @Deprecated("Used before Android 13")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            characteristic.value?.copyOf()?.let { changed(gatt, characteristic, it) }
        }

        override fun onCharacteristicChanged(
            gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray,
        ) = changed(gatt, characteristic, value)

        private fun changed(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, bytes: ByteArray) {
            main.post {
                if (gatt !== client) return@post
                if (characteristic.uuid == entityId && bytes.size >= 3 && bytes[0].toInt() == 0) {
                    val text = bytes.decodeToString(3, bytes.size)
                    current.value = when (bytes[1].toInt()) {
                        1 -> current.value.copy(playing = PlayerInput.playing(text))
                        2 -> current.value.copy(volume = PlayerInput.volume(text))
                        else -> current.value
                    }
                    return@post
                }
                if (characteristic.uuid == entityId && bytes.size >= 3 && bytes[0].toInt() == 2) {
                    val text = bytes.decodeToString(3, bytes.size).trim().take(96) +
                        if (bytes[2].toInt() and 1 != 0) "…" else ""
                    current.value = when (bytes[1].toInt()) {
                        0 -> current.value.copy(artist = text)
                        2 -> current.value.copy(track = text)
                        else -> current.value
                    }
                    return@post
                }
                if (characteristic.uuid != remoteId) return@post
                val commands = MediaCommand.entries.filterTo(mutableSetOf()) { it.code.toByte() in bytes }
                current.value = current.value.copy(supported = commands, status = label(commands))
            }
        }

        override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
            main.post {
                if (gatt !== client) return@post
                main.removeCallbacks(timeout)
                if (characteristic.uuid == entityId && !playerRequested) {
                    playerRequested = true
                    if (runCatching { requestAttributes(gatt, characteristic, true) }.getOrDefault(false)) return@post
                }
                if (BuildConfig.DEBUG && characteristic.uuid == remoteId) {
                    android.util.Log.d("WearBridgePlayer", "Remote write status $status")
                }
                val title = if (characteristic.uuid == entityId || status == BluetoothGatt.GATT_SUCCESS) label(current.value.supported) else "Command declined"
                current.value = current.value.copy(busy = false, status = title)
            }
        }
    }
}
