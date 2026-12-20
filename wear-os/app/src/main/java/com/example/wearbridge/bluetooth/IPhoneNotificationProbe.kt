package com.example.wearbridge.bluetooth

import android.annotation.SuppressLint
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
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

/** Apple notification events and user-authorized previews, held only for the active connection. */
@SuppressLint("MissingPermission")
internal class IPhoneNotificationProbe(
    private val context: Context,
    private val status: (String?) -> Unit,
    private val alertsChanged: (List<IPhoneAlert>) -> Unit,
) {
    private data class Event(val id: Int, val category: Int, val silent: Boolean, val negative: Boolean)

    private val main = Handler(Looper.getMainLooper())
    private var client: BluetoothGatt? = null
    private var sharing = false
    internal val inbox = SessionInbox()
    private var filter = 7
    private var controlPoint: BluetoothGattCharacteristic? = null
    private var pending: Event? = null
    private var removedPending = false
    private var writeInFlight = false
    private val buffer = ByteArrayOutputStream()
    private val queue = ArrayDeque<Event>()
    private var alerts = emptyList<IPhoneAlert>()
    private val timeout = Runnable { stop(if (sharing) "iPhone alert access timed out" else "No new iPhone alert was received") }
    private val responseTimeout = Runnable { stop("iPhone did not send an alert preview") }
    private val notificationService = UUID.fromString("7905F431-B5CE-4E99-A40F-4B1E122D00D0")
    private val notificationSource = UUID.fromString("9FBF120D-6301-42D9-8C58-25E699A21DBD")
    private val dataSource = UUID.fromString("22EAC6E9-24D6-4BB5-BE44-B36ACE7C7BFB")
    private val controlUUID = UUID.fromString("69D1D8F3-45E1-49A8-9821-9BBDFDAAD9D9")

    fun start(phone: BluetoothDevice, sharePreviews: Boolean = false, sources: Int = 7) {
        if (filter != sources) inbox.clearHistory()
        filter = sources
        if (client != null && sharing == sharePreviews) {
            alerts = alerts.filter { allowed(it.source) }
            alertsChanged(alerts)
            return
        }
        stop()
        sharing = sharePreviews
        status("Checking iPhone alerts")
        client = runCatching { phone.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE) }.getOrNull()
        if (client == null) stop("Could not open the iPhone alert service")
        else main.postDelayed(timeout, 90_000)
    }

    private fun allowed(source: String): Boolean {
        val flag = when (source) {
            "Messages" -> 1
            "WhatsApp" -> 2
            "Incoming call", "Missed call" -> 8
            else -> 4
        }
        return filter and flag != 0
    }

    fun stop(result: String? = null) {
        main.removeCallbacks(timeout)
        main.removeCallbacks(responseTimeout)
        inbox.reset()
        val current = client
        client = null
        controlPoint = null
        pending = null
        removedPending = false
        writeInFlight = false
        queue.clear()
        buffer.reset()
        alerts = emptyList()
        alertsChanged(alerts)
        current?.close()
        status(result)
    }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, result: Int, state: Int) {
            main.post {
                if (gatt !== client) return@post
                val connected = result == BluetoothGatt.GATT_SUCCESS && state == BluetoothProfile.STATE_CONNECTED
                if (!connected || !runCatching { gatt.discoverServices() }.getOrDefault(false)) {
                    stop("iPhone alert service did not connect")
                }
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, result: Int) {
            main.post {
                if (gatt !== client) return@post
                val service = gatt.getService(notificationService)
                controlPoint = service?.getCharacteristic(controlUUID)
                val source = service?.getCharacteristic(if (sharing) dataSource else notificationSource)
                if (result != BluetoothGatt.GATT_SUCCESS || source == null || (sharing && controlPoint == null) ||
                    !subscribe(gatt, source)
                ) stop("iPhone did not expose its alert service")
            }
        }

        override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, result: Int) {
            main.post {
                if (gatt !== client) return@post
                if (result != BluetoothGatt.GATT_SUCCESS) {
                    stop("iPhone alert access was unavailable")
                } else if (descriptor.characteristic.uuid == dataSource) {
                    val source = gatt.getService(notificationService)?.getCharacteristic(notificationSource)
                    if (source == null || !subscribe(gatt, source)) stop("Could not request iPhone alerts")
                } else if (sharing) {
                    main.removeCallbacks(timeout)
                    status("iPhone alerts on")
                } else {
                    status("Trigger one notification on the iPhone")
                }
            }
        }

        override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, result: Int) {
            main.post {
                if (gatt !== client || characteristic.uuid != controlUUID) return@post
                writeInFlight = false
                if (result != BluetoothGatt.GATT_SUCCESS) {
                    // An alert can disappear on the phone while its attributes are in flight.
                    main.removeCallbacks(responseTimeout)
                    pending = null
                    buffer.reset()
                }
                fetchNext()
            }
        }

        @Deprecated("Used by Android before API 33")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            characteristic.value?.copyOf()?.let { accept(gatt, characteristic.uuid, it) }
        }

        override fun onCharacteristicChanged(
            gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray,
        ) = accept(gatt, characteristic.uuid, value)

        private fun accept(gatt: BluetoothGatt, characteristic: UUID, value: ByteArray) {
            main.post {
                if (gatt !== client) return@post
                when (characteristic) {
                    notificationSource -> event(value)
                    dataSource -> if (sharing) preview(value)
                }
            }
        }
    }

    private fun event(value: ByteArray) {
        if (value.size != 8) return
        val kind = value[0].toInt()
        val flags = value[1].toInt()
        val request = Event(
            ByteBuffer.wrap(value, 4, 4).order(ByteOrder.LITTLE_ENDIAN).int,
            value[2].toInt(),
            silent = flags and FLAG_SILENT != 0,
            negative = flags and 0x10 != 0 && value[2].toInt() !in 1..3,
        )
        if (kind == 2 && sharing) {
            queue.removeAll { it.id == request.id }
            if (pending?.id == request.id) removedPending = true
            alerts.firstOrNull { it.id == request.id }?.let(inbox::removed)
            alerts = alerts.filterNot { it.id == request.id }
            alertsChanged(alerts)
            return
        }
        if (flags and FLAG_PREEXISTING != 0) return
        if (request.category == 3) return
        if (request.category in 1..2 && (!sharing || filter and 8 == 0)) return
        val known = pending?.id == request.id || queue.any { it.id == request.id } || alerts.any { it.id == request.id }
        if (kind != 0 && !(kind == 1 && sharing && known)) return
        if (!sharing) {
            stop("One new iPhone alert received")
            return
        }
        queue.removeAll { it.id == request.id }
        if (queue.size == 12) queue.removeFirst()
        queue.addLast(request)
        fetchNext()
    }

    @Suppress("DEPRECATION")
    private fun fetchNext() {
        val gatt = client ?: return
        val control = controlPoint ?: return
        if (pending != null || writeInFlight || queue.isEmpty()) return
        val request = queue.removeFirst()
        pending = request
        removedPending = false
        buffer.reset()
        val bytes = ByteBuffer.allocate(if (request.negative) 13 else 12).order(ByteOrder.LITTLE_ENDIAN).put(0.toByte())
            .putInt(request.id).put(0.toByte()).put(1.toByte()).putShort(64.toShort())
            .put(3.toByte()).putShort(144.toShort()).apply { if (request.negative) put(7.toByte()) }.array()
        if (write(gatt, control, bytes)) {
            main.postDelayed(responseTimeout, 8000)
        } else stop("Could not request an alert preview")
    }

    fun mute(alert: IPhoneAlert) {
        if (alert !in alerts || alert.appID.isBlank()) return
        inbox.mute(alert)
        alerts = alerts.filterNot { it.appID == alert.appID }
        alertsChanged(alerts)
    }

    fun dismiss(alert: IPhoneAlert): Boolean {
        val gatt = client ?: return false
        val control = controlPoint ?: return false
        if (!sharing || !alert.canDismiss || alerts.none { it === alert } ||
            pending != null || writeInFlight || queue.any { it.id == alert.id }
        ) return false
        // ANCS negative action can also mean Delete or Decline. Never infer dismissal from flags.
        val packet = ByteBuffer.allocate(6).order(ByteOrder.LITTLE_ENDIAN)
            .put(2.toByte()).putInt(alert.id).put(1.toByte()).array()
        return write(gatt, control, packet)
    }

    @Suppress("DEPRECATION")
    private fun write(gatt: BluetoothGatt, control: BluetoothGattCharacteristic, bytes: ByteArray): Boolean {
        val written = runCatching {
            if (Build.VERSION.SDK_INT >= 33) {
                gatt.writeCharacteristic(control, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) ==
                    BluetoothStatusCodes.SUCCESS
            } else {
                control.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                control.value = bytes
                gatt.writeCharacteristic(control)
            }
        }.getOrDefault(false)
        writeInFlight = written
        return written
    }

    private fun preview(value: ByteArray) {
        val request = pending ?: return
        if (buffer.size() + value.size > 1024) {
            stop("iPhone returned an unsupported alert preview")
            return
        }
        buffer.write(value)
        val bytes = buffer.toByteArray()
        if (bytes.size < 5) return
        val packet = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        if (packet.get().toInt() != 0 || packet.int != request.id) {
            stop("iPhone returned an unexpected alert preview")
            return
        }
        val attributes = mutableMapOf<Int, String>()
        val order = if (request.negative) listOf(0, 1, 3, 7) else listOf(0, 1, 3)
        for (expected in order) {
            if (packet.remaining() < 3) return
            val attribute = packet.get().toInt()
            val length = packet.short.toInt() and 0xffff
            if (attribute != expected || length > 512) {
                stop("iPhone returned an unsupported alert preview")
                return
            }
            if (packet.remaining() < length) return
            val text = ByteArray(length)
            packet.get(text)
            attributes[attribute] = text.decodeToString().trim()
        }
        val source = when {
            request.category == 1 -> "Incoming call"
            request.category == 2 -> "Missed call"
            attributes[0].equals("net.whatsapp.WhatsApp", ignoreCase = true) -> "WhatsApp"
            attributes[0].equals("com.apple.MobileSMS", ignoreCase = true) -> "Messages"
            else -> when (attributes[0]) {
                "com.apple.mobilemail" -> "Mail"
                "com.google.Gmail" -> "Gmail"
                "ph.telegra.Telegraph" -> "Telegram"
                "com.burbn.instagram" -> "Instagram"
                else -> "iPhone notification"
            }
        }
        val appID = attributes[0].orEmpty()
        if (!removedPending && allowed(source) && !inbox.muted.value.containsKey(appID)) {
            val alert = IPhoneAlert(
                request.id, source, attributes[1].orEmpty(), attributes[3].orEmpty(), request.silent,
                request.negative && attributes[7]?.lowercase() in setOf("dismiss", "clear"),
                appID,
            )
            alerts = (listOf(alert) + alerts.filterNot { it.id == request.id }).take(20)
            alertsChanged(alerts)
        }
        main.removeCallbacks(responseTimeout)
        pending = null
        fetchNext()
    }

    @Suppress("DEPRECATION")
    private fun subscribe(gatt: BluetoothGatt, source: BluetoothGattCharacteristic): Boolean = runCatching {
        val descriptor = source.getDescriptor(BridgeProtocol.CLIENT_CONFIGURATION_UUID) ?: return false
        if (!gatt.setCharacteristicNotification(source, true)) return false
        val enable = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        if (Build.VERSION.SDK_INT >= 33) {
            gatt.writeDescriptor(descriptor, enable) == BluetoothStatusCodes.SUCCESS
        } else {
            descriptor.value = enable
            gatt.writeDescriptor(descriptor)
        }
    }.getOrDefault(false)

    private companion object {
        const val FLAG_SILENT = 0x01
        const val FLAG_PREEXISTING = 0x04
    }
}
