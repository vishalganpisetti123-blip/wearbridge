package com.example.wearbridge.bluetooth

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.content.Context
import android.content.BroadcastReceiver
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Binder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelUuid
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import android.os.VibrationEffect
import android.os.VibratorManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.example.wearbridge.BuildConfig
import com.example.wearbridge.R
import com.example.wearbridge.bridge.BleTelemetry
import com.example.wearbridge.bridge.SharedContact
import com.example.wearbridge.bridge.ContactTransfer
import com.example.wearbridge.bridge.cameraRequest
import com.example.wearbridge.bridge.BridgeProtocol
import com.example.wearbridge.bridge.DeviceInfo
import com.example.wearbridge.health.HistoryStore
import com.example.wearbridge.health.TelemetryStore
import com.example.wearbridge.health.WorkoutStore
import java.nio.ByteBuffer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Foreground BLE peripheral advertised by the watch. The phone is the central:
 * it reads device information, subscribes to telemetry, and writes commands.
 */
class BleCommunicationService : Service() {
    private lateinit var bluetoothManager: BluetoothManager
    private val bluetoothAdapter: BluetoothAdapter?
        get() = bluetoothManager.adapter
    private var gattServer: BluetoothGattServer? = null
    private var advertising = false
    private var advertisingRequested = false
    private var serviceReady = false
    private val main = Handler(Looper.getMainLooper())
    // Android reports system BLE links to GATT servers as well. Only a client
    // using our encrypted notification descriptor owns a WearBridge session.
    private var connectedPhone: BluetoothDevice? = null
    private var notificationPending = false
    private var notificationInFlight = false
    private val notificationTimeout = Runnable {
        notificationInFlight = false
        sendLatestNotification()
    }
    private val linkMtu = mutableMapOf<BluetoothDevice, Int>()
    private val readSnapshots = mutableMapOf<Pair<BluetoothDevice, java.util.UUID>, ByteArray>()
    private var lastFind = -5000L
    private val contactTransfer = ContactTransfer()
    internal val contacts = MutableStateFlow<List<SharedContact>>(emptyList())
    internal val camera = MutableStateFlow<String?>(null)
    private var cameraToken = 0
    private var cameraSequence = 0
    private var cameraQueued: ByteArray? = null
    private val shutterTimeout = Runnable {
        cameraQueued = null
        camera.value = "Check iPhone"
    }

    internal fun shutter() {
        if (camera.value == null || camera.value == "Waiting…" || connectedPhone == null) return
        cameraSequence++
        cameraQueued = cameraRequest(cameraToken, cameraSequence)
        camera.value = "Waiting…"
        main.postDelayed(shutterTimeout, 10000)
        sendLatestNotification()
    }

    private fun resetCamera() {
        main.removeCallbacks(shutterTimeout)
        cameraQueued = null
        camera.value = null
        cameraToken = 0
    }

    private fun handleTool(value: ByteArray): Boolean {
        when (value.firstOrNull()?.toInt()) {
            11 -> {
                if (value.size != 6 || value[1].toInt() !in 0..3) return false
                resetCamera()
                cameraToken = ByteBuffer.wrap(value, 2, 4).int
                camera.value = listOf(null, "Take photo", "Record video", "Stop video")[value[1].toInt()]
            }
            12 -> {
                if (value.size != 10 || camera.value != "Waiting…" ||
                    ByteBuffer.wrap(value, 1, 4).int != cameraToken ||
                    ByteBuffer.wrap(value, 5, 4).int != cameraSequence) return false
                main.removeCallbacks(shutterTimeout)
                camera.value = when (value[9].toInt()) {
                    1 -> "Take photo"
                    2 -> "Record video"
                    3 -> "Stop video"
                    else -> "Check iPhone"
                }
            }
            13 -> return contactTransfer.append(value) { contact ->
                contacts.value = (listOf(contact) + contacts.value.filterNot { it.number == contact.number })
                    .take(20).sortedBy { it.name.lowercase() }
            }
            14 -> {
                if (value.size != 1) return false
                contactTransfer.reset()
                contacts.value = emptyList()
            }
            else -> return false
        }
        return true
    }

    private var phoneAlertCounter = 0
    private var phoneAlertPending: Int? = null
    private var phoneAlertQueued: ByteArray? = null
    private val phoneAlertTimeout = Runnable { finishPhoneAlert("No response from iPhone") }
    private val _phoneAlertsAllowed = MutableStateFlow(false)
    val phoneAlertsAllowed: StateFlow<Boolean> = _phoneAlertsAllowed
    private val _phoneAlertStatus = MutableStateFlow<String?>(null)
    val phoneAlertStatus: StateFlow<String?> = _phoneAlertStatus
    private val _notificationProbeStatus = MutableStateFlow<String?>(null)
    val notificationProbeStatus: StateFlow<String?> = _notificationProbeStatus
    private val _iPhoneAlerts = MutableStateFlow<List<IPhoneAlert>>(emptyList())
    internal val iPhoneAlerts: StateFlow<List<IPhoneAlert>> = _iPhoneAlerts
    private val messageNotifications by lazy { IPhoneMessageNotifications(this) }
    internal val media = IPhoneMediaRemote(this)
    private val playerScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val shortcut by lazy { PlayerShortcut(this) }
    private val subscribeMusic = Runnable { openMedia() }

    private fun prepareMedia() {
        if (!media.active && !main.hasCallbacks(subscribeMusic)) main.postDelayed(subscribeMusic, 1800)
    }
    private var received = 0
    private var sharingAlerts = false
    private val notificationProbe = IPhoneNotificationProbe(
        this,
        { status ->
            _notificationProbeStatus.value = status
            if (connectedPhone != null) publishTelemetry()
        },
        { alerts ->
            val previous = _iPhoneAlerts.value
            messageNotifications.update(previous, alerts)
            _iPhoneAlerts.value = alerts
            val added = alerts.count { alert -> previous.none { it.id == alert.id } }
            if (added > 0) {
                received += added
                publishTelemetry()
            }
        },
    )

    internal val inbox get() = notificationProbe.inbox
    internal fun muteApp(alert: IPhoneAlert) = notificationProbe.mute(alert)

    internal fun dismissAlert(alert: IPhoneAlert) {
        if (!notificationProbe.dismiss(alert)) {
            android.widget.Toast.makeText(this, "Alert busy or no longer available", android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    internal fun openMedia() {
        if (!media.active) connectedPhone?.let { media.open(it) }
    }

    private fun snapshot(): BleTelemetry {
        val status = _notificationProbeStatus.value
        val alertState = when {
            !sharingAlerts -> null
            status == "iPhone alerts on" -> if (messageNotifications.enabled()) "on" else "muted"
            status == null || status == "Checking iPhone alerts" -> "checking"
            else -> "failed"
        }
        return TelemetryStore.snapshot(this).copy(alertState = alertState, received = received)
    }
    private val radio = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)) {
                BluetoothAdapter.STATE_ON -> setupGattServer()
                BluetoothAdapter.STATE_TURNING_OFF -> {
                    closeGatt()
                    _connectionState.value = "Bluetooth is off"
                }
            }
        }
    }

    private val _connectionState = MutableStateFlow("Starting")
    val connectionState: StateFlow<String> = _connectionState

    private val _connectedDeviceName = MutableStateFlow<String?>(null)
    val connectedDeviceName: StateFlow<String?> = _connectedDeviceName

    private val _telemetry = MutableStateFlow<BleTelemetry?>(null)
    val telemetry: StateFlow<BleTelemetry?> = _telemetry

    private val binder = LocalBinder()

    inner class LocalBinder : Binder() {
        fun getService(): BleCommunicationService = this@BleCommunicationService
    }

    override fun onCreate() {
        super.onCreate()
        bluetoothManager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        createNotificationChannel()
        startBridgeForeground()
        playerScope.launch {
            media.state.map { it.playing == true }.distinctUntilChanged().collect { playing ->
                runCatching { shortcut.update(playing) }.onFailure { Log.w(TAG, "Music shortcut unavailable", it) }
            }
        }
        ContextCompat.registerReceiver(
            this, radio, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
            ContextCompat.RECEIVER_EXPORTED,
        )
        instance = this
        setupGattServer()
        publishTelemetry()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_PUBLISH_TELEMETRY) publishTelemetry()
        setupGattServer()
        startAdvertising()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder = binder

    private fun startBridgeForeground() {
        ServiceCompat.startForeground(
            this, NOTIFICATION_ID, createNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
        )
    }

    private fun createNotificationChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.ble_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        )
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun createNotification(): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.ble_notification_title))
            .setContentText(getString(R.string.ble_notification_text))
            .setOngoing(true)
            .setSmallIcon(R.mipmap.ic_launcher)
            .build()

    @SuppressLint("MissingPermission")
    private fun setupGattServer() {
        if (gattServer != null) return
        if (bluetoothAdapter?.isEnabled != true) {
            _connectionState.value = "Bluetooth is off"
            return
        }
        gattServer = bluetoothManager.openGattServer(this, gattServerCallback)
        if (gattServer == null) {
            _connectionState.value = "BLE GATT unavailable"
            return
        }

        val service = BluetoothGattService(
            BridgeProtocol.SERVICE_UUID,
            BluetoothGattService.SERVICE_TYPE_PRIMARY,
        )
        service.addCharacteristic(
            BluetoothGattCharacteristic(
                BridgeProtocol.DEVICE_INFO_UUID,
                BluetoothGattCharacteristic.PROPERTY_READ,
                BluetoothGattCharacteristic.PERMISSION_READ,
            ),
        )

        val telemetry = BluetoothGattCharacteristic(
            BridgeProtocol.TELEMETRY_UUID,
            BluetoothGattCharacteristic.PROPERTY_READ or
                BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ_ENCRYPTED,
        )
        telemetry.addDescriptor(
            BluetoothGattDescriptor(
                BridgeProtocol.CLIENT_CONFIGURATION_UUID,
                BluetoothGattDescriptor.PERMISSION_READ_ENCRYPTED or
                    BluetoothGattDescriptor.PERMISSION_WRITE_ENCRYPTED,
            ),
        )
        service.addCharacteristic(telemetry)
        service.addCharacteristic(
            BluetoothGattCharacteristic(
                BridgeProtocol.COMMAND_UUID,
                BluetoothGattCharacteristic.PROPERTY_WRITE or
                    BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
                BluetoothGattCharacteristic.PERMISSION_WRITE_ENCRYPTED,
            ),
        )
        service.addCharacteristic(
            BluetoothGattCharacteristic(
                BridgeProtocol.HISTORY_UUID,
                BluetoothGattCharacteristic.PROPERTY_READ or BluetoothGattCharacteristic.PROPERTY_WRITE,
                BluetoothGattCharacteristic.PERMISSION_READ_ENCRYPTED or BluetoothGattCharacteristic.PERMISSION_WRITE_ENCRYPTED,
            ),
        )
        service.addCharacteristic(
            BluetoothGattCharacteristic(
                BridgeProtocol.WORKOUTS_UUID,
                BluetoothGattCharacteristic.PROPERTY_READ or BluetoothGattCharacteristic.PROPERTY_WRITE,
                BluetoothGattCharacteristic.PERMISSION_READ_ENCRYPTED or BluetoothGattCharacteristic.PERMISSION_WRITE_ENCRYPTED,
            ),
        )
        if (gattServer?.addService(service) != true) {
            closeGatt()
            _connectionState.value = "Unable to publish BLE service"
        }
    }

    @SuppressLint("MissingPermission")
    private fun startAdvertising() {
        if (!serviceReady || advertising || advertisingRequested || connectedPhone != null) return
        val adapter = bluetoothAdapter
        if (adapter?.isEnabled != true) {
            _connectionState.value = "Bluetooth is off"
            return
        }
        if (!adapter.isMultipleAdvertisementSupported) {
            _connectionState.value = "BLE advertising unsupported"
            return
        }
        val advertiser = adapter.bluetoothLeAdvertiser
        if (advertiser == null) {
            _connectionState.value = "BLE advertiser unavailable"
            return
        }

        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
            .setConnectable(true)
            .setTimeout(0)
            .build()
        val data = AdvertiseData.Builder()
            .setIncludeDeviceName(false)
            .addServiceUuid(ParcelUuid(BridgeProtocol.SERVICE_UUID))
            .build()
        // Keep the service UUID in the main advertisement for existing clients.
        // The scan response identifies WearBridge to Apple's accessory picker.
        val scanResponse = AdvertiseData.Builder()
            .addServiceData(ParcelUuid(BridgeProtocol.SERVICE_UUID), byteArrayOf(0x57, 0x42))
            .build()
        advertisingRequested = true
        advertiser.startAdvertising(settings, data, scanResponse, advertiseCallback)
    }

    @SuppressLint("MissingPermission")
    private fun stopAdvertising() {
        if (!advertising && !advertisingRequested) return
        bluetoothAdapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
        advertisingRequested = false
        advertising = false
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun publishTelemetry(): Unit = onMain {
        _telemetry.value = snapshot()
        notificationPending = connectedPhone != null
        sendLatestNotification()
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun sendLatestNotification() {
        val phoneAlert = phoneAlertQueued
        if ((!notificationPending && phoneAlert == null && cameraQueued == null) || notificationInFlight) return
        val device = connectedPhone ?: return
        val characteristic = gattServer
            ?.getService(BridgeProtocol.SERVICE_UUID)
            ?.getCharacteristic(BridgeProtocol.TELEMETRY_UUID)
            ?: return
        val payload = if (cameraQueued != null) {
            cameraQueued!!.also { cameraQueued = null }
        } else if (phoneAlert != null) {
            phoneAlertQueued = null
            phoneAlert
        } else {
            val value = BridgeProtocol.encodeTelemetry(_telemetry.value ?: return)
            notificationPending = false
            if (value.size <= (linkMtu[device] ?: 23) - 3) value else byteArrayOf(BridgeProtocol.TELEMETRY_CHANGED)
        }
        notificationInFlight = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            gattServer?.notifyCharacteristicChanged(device, characteristic, false, payload) ==
                BluetoothStatusCodes.SUCCESS
        } else {
            characteristic.value = payload
            gattServer?.notifyCharacteristicChanged(device, characteristic, false) == true
        }
        if (notificationInFlight) {
            main.postDelayed(notificationTimeout, 2500)
        } else {
            Log.w(TAG, "Unable to queue WearBridge notification")
            if (payload.firstOrNull()?.toInt() == 3) {
                main.removeCallbacks(shutterTimeout)
                shutterTimeout.run()
                sendLatestNotification()
            } else if (phoneAlert != null) {
                finishPhoneAlert("Could not reach iPhone")
                sendLatestNotification()
            }
        }
    }

    fun findPhone() = onMain {
        if (!_phoneAlertsAllowed.value || connectedPhone == null || phoneAlertPending != null) return@onMain
        phoneAlertCounter = if (phoneAlertCounter == Int.MAX_VALUE) 1 else phoneAlertCounter + 1
        phoneAlertPending = phoneAlertCounter
        phoneAlertQueued = ByteBuffer.allocate(5).put(2.toByte()).putInt(phoneAlertCounter).array()
        _phoneAlertStatus.value = "Waiting for iPhone"
        main.postDelayed(phoneAlertTimeout, 8000)
        sendLatestNotification()
    }

    private fun finishPhoneAlert(status: String?) {
        main.removeCallbacks(phoneAlertTimeout)
        phoneAlertPending = null
        phoneAlertQueued = null
        _phoneAlertStatus.value = status
    }

    private fun handlePhoneAlertCommand(value: ByteArray): Boolean {
        if (value.size == 1 && value[0].toInt() in 4..5) {
            _phoneAlertsAllowed.value = value[0] == 4.toByte()
            if (_phoneAlertsAllowed.value) prepareMedia()
            if (!_phoneAlertsAllowed.value) finishPhoneAlert(null)
            return true
        }
        if (value.size != 6 || value[0] != 6.toByte() || value[5].toInt() !in 0..1) return false
        val receivedID = ByteBuffer.wrap(value, 1, 4).int
        if (receivedID != phoneAlertPending) return false
        finishPhoneAlert(if (value[5] == 1.toByte()) "iPhone accepted the alert" else "iPhone could not show the alert")
        return true
    }

    private var historyCursor = 0L
    private var workoutsCursor = 0L

    private fun clearPhone() {
        resetCamera()
        contactTransfer.reset()
        contacts.value = emptyList()
        historyCursor = 0L
        workoutsCursor = 0L
        _phoneAlertsAllowed.value = false
        finishPhoneAlert(null)
        connectedPhone = null
        received = 0
        sharingAlerts = false
        notificationProbe.stop()
        main.removeCallbacks(subscribeMusic)
        media.close()
        notificationInFlight = false
        notificationPending = false
        main.removeCallbacks(notificationTimeout)
        _connectedDeviceName.value = null
    }

    private fun releasePhone() {
        clearPhone()
        _connectionState.value = "Restarting Bluetooth"
        startAdvertising()
        Log.i(TAG, "WearBridge session ended")
    }

    private fun onMain(action: () -> Unit) {
        if (Looper.myLooper() == main.looper) action() else main.post {
            if (instance === this) action()
        }
    }

    private fun deviceInfo(): ByteArray = BridgeProtocol.encodeDeviceInfo(
        DeviceInfo(
            watchId = TelemetryStore.watchId(this),
            model = Build.MODEL,
            displayName = "WearBridge ${Build.MODEL}",
            firmwareVersion = BuildConfig.VERSION_NAME,
        ),
    )

    private fun characteristicValue(characteristic: BluetoothGattCharacteristic): ByteArray? =
        when (characteristic.uuid) {
            BridgeProtocol.DEVICE_INFO_UUID -> deviceInfo()
            BridgeProtocol.TELEMETRY_UUID ->
                BridgeProtocol.encodeTelemetry(snapshot())
            BridgeProtocol.WORKOUTS_UUID -> WorkoutStore.page(this, workoutsCursor)
            BridgeProtocol.HISTORY_UUID -> HistoryStore.page(
                this, historyCursor, TelemetryStore.hasHeartRatePermission(this),
                checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == android.content.pm.PackageManager.PERMISSION_GRANTED,
            )
            else -> null
        }

    @SuppressLint("MissingPermission")
    private fun sendReadResponse(
        device: BluetoothDevice,
        requestId: Int,
        offset: Int,
        value: ByteArray?,
    ) {
        val response = BridgeProtocol.readResponseAtOffset(value, offset)
        if (response == null) {
            gattServer?.sendResponse(
                device,
                requestId,
                BluetoothGatt.GATT_INVALID_OFFSET,
                offset,
                null,
            )
            return
        }
        gattServer?.sendResponse(
            device,
            requestId,
            BluetoothGatt.GATT_SUCCESS,
            offset,
            response,
        )
    }

    private val gattServerCallback = object : BluetoothGattServerCallback() {
        @SuppressLint("MissingPermission")
        override fun onServiceAdded(status: Int, service: BluetoothGattService) = onMain {
            if (gattServer == null) return@onMain
            if (status == BluetoothGatt.GATT_SUCCESS) {
                serviceReady = true
                startAdvertising()
            } else {
                closeGatt()
                _connectionState.value = "Unable to publish BLE service"
            }
        }

        override fun onConnectionStateChange(
            device: BluetoothDevice,
            status: Int,
            newState: Int,
        ) = onMain {
            if (!serviceReady) return@onMain
            if (status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED) return@onMain
            linkMtu.remove(device)
            readSnapshots.keys.removeAll { it.first == device }
            if (device == connectedPhone) releasePhone()
        }

        override fun onMtuChanged(device: BluetoothDevice, mtu: Int) = onMain {
            if (serviceReady) linkMtu[device] = mtu.coerceIn(23, 517)
        }

        override fun onNotificationSent(device: BluetoothDevice, status: Int) = onMain {
            if (device != connectedPhone) return@onMain
            main.removeCallbacks(notificationTimeout)
            notificationInFlight = false
            if (status != BluetoothGatt.GATT_SUCCESS) Log.w(TAG, "Telemetry notification failed: $status")
            sendLatestNotification()
        }

        @SuppressLint("MissingPermission")
        override fun onCharacteristicReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            characteristic: BluetoothGattCharacteristic,
        ) = onMain {
            if (!serviceReady) return@onMain
            if (characteristic.uuid == BridgeProtocol.TELEMETRY_UUID &&
                connectedPhone != null && device != connectedPhone
            ) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_READ_NOT_PERMITTED, offset, null)
                return@onMain
            }
            if ((characteristic.uuid == BridgeProtocol.HISTORY_UUID || characteristic.uuid == BridgeProtocol.WORKOUTS_UUID) &&
                device != connectedPhone
            ) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_READ_NOT_PERMITTED, offset, null)
                return@onMain
            }
            val key = device to characteristic.uuid
            val bytes = if (offset == 0) {
                readSnapshots.remove(key)
                try {
                    characteristicValue(characteristic)?.also { readSnapshots[key] = it }
                } catch (failure: android.database.sqlite.SQLiteException) {
                    Log.w(TAG, "Unable to read local history")
                    null
                }
            } else {
                readSnapshots[key]
            }
            sendReadResponse(device, requestId, offset, bytes)
            // Keep the snapshot for any Read Blob requests. A new offset-zero
            // read replaces it, and disconnect clears it.
            if (characteristic.uuid == BridgeProtocol.DEVICE_INFO_UUID && offset == 0 && bytes != null) {
                Log.d(TAG, "WearBridge identity read (${bytes.size} bytes)")
            }
        }

        @SuppressLint("MissingPermission")
        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray,
        ) = onMain {
            if (device != connectedPhone) {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_WRITE_NOT_PERMITTED, offset, null)
                }
                return@onMain
            }
            if (characteristic.uuid == BridgeProtocol.HISTORY_UUID || characteristic.uuid == BridgeProtocol.WORKOUTS_UUID) {
                val cursor = if (preparedWrite || offset != 0 || value.size !in 1..16) null
                    else value.decodeToString().toLongOrNull()?.takeIf { it >= 0 }
                if (cursor != null) {
                    if (characteristic.uuid == BridgeProtocol.HISTORY_UUID) historyCursor = cursor else workoutsCursor = cursor
                }
                if (responseNeeded) {
                    val status = if (cursor == null) BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED else BluetoothGatt.GATT_SUCCESS
                    gattServer?.sendResponse(device, requestId, status, offset, null)
                }
                return@onMain
            }
            var result = BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED
            var action: String? = null
            if (characteristic.uuid == BridgeProtocol.COMMAND_UUID &&
                !preparedWrite && offset == 0 &&
                value.size <= BridgeProtocol.MAX_COMMAND_BYTES
            ) {
                result = try {
                    val alertCommand = value.singleOrNull()?.toInt()
                    val filter = BridgeProtocol.alertFilter(value)
                    if (alertCommand in 7..9 || filter != null) {
                        if (responseNeeded) gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, null)
                        sharingAlerts = alertCommand == 8 || filter != null
                        if (!sharingAlerts) received = 0 else prepareMedia()
                        if (alertCommand == 9) notificationProbe.stop()
                        else notificationProbe.start(device, sharePreviews = sharingAlerts, sources = filter ?: 7)
                        return@onMain
                    }
                    if (handlePhoneAlertCommand(value) || handleTool(value)) {
                        if (responseNeeded) gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, null)
                        return@onMain
                    }
                    val command = BridgeProtocol.decodeCommand(value)
                    if (!BridgeProtocol.isSupported(command)) {
                        BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED
                    } else {
                        action = command.type
                        BluetoothGatt.GATT_SUCCESS
                    }
                } catch (error: Exception) {
                    Log.w(TAG, "Rejected malformed command", error)
                    BluetoothGatt.GATT_FAILURE
                }
            }
            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, result, offset, null)
            }
            when (action) {
                "SYNC_NOW" -> {
                    Log.i(TAG, "WearBridge sync requested")
                    publishTelemetry()
                }
                "FIND_WATCH" -> {
                    Log.i(TAG, "WearBridge find watch requested")
                    vibrateWatch()
                }
            }
        }

        @SuppressLint("MissingPermission")
        override fun onDescriptorReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            descriptor: BluetoothGattDescriptor,
        ) = onMain {
            val value = if (descriptor.uuid == BridgeProtocol.CLIENT_CONFIGURATION_UUID &&
                device == connectedPhone
            ) {
                BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            } else {
                BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
            }
            sendReadResponse(device, requestId, offset, value)
        }

        @SuppressLint("MissingPermission")
        override fun onDescriptorWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray,
        ) = onMain {
            if (!serviceReady) return@onMain
            val valid = descriptor.uuid == BridgeProtocol.CLIENT_CONFIGURATION_UUID &&
                !preparedWrite && offset == 0
            val result = when {
                !valid -> BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED
                value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) &&
                    (connectedPhone == null || connectedPhone == device) -> BluetoothGatt.GATT_SUCCESS
                value.contentEquals(BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE) -> BluetoothGatt.GATT_SUCCESS
                else -> BluetoothGatt.GATT_FAILURE
            }
            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, result, offset, null)
            }
            if (result == BluetoothGatt.GATT_SUCCESS) {
                if (value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)) {
                    if (connectedPhone == null) {
                        connectedPhone = device
                        stopAdvertising()
                        _connectedDeviceName.value = device.name ?: "Nearby phone"
                        _connectionState.value = "Connected"
                        Log.i(TAG, "WearBridge telemetry subscribed")
                    }
                    publishTelemetry()
                } else if (device == connectedPhone) {
                    releasePhone()
                }
            }
        }
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings) = onMain {
            if (!advertisingRequested) return@onMain
            advertisingRequested = false
            advertising = true
            if (connectedPhone == null) _connectionState.value = "Ready to pair"
            Log.i(TAG, "WearBridge BLE advertising started")
        }

        override fun onStartFailure(errorCode: Int) = onMain {
            if (!advertisingRequested) return@onMain
            advertisingRequested = false
            advertising = false
            _connectionState.value = "Advertising failed ($errorCode)"
            Log.e(TAG, "BLE advertising failed: $errorCode")
        }
    }

    private var finder: android.media.Ringtone? = null

    private fun vibrateWatch() {
        runCatching {
            finder?.stop()
            val tone = android.media.RingtoneManager.getRingtone(
                this, android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION)
            ) ?: return@runCatching
            finder = tone
            tone.play()
            main.postDelayed({ if (finder === tone) { tone.stop(); finder = null } }, 5000)
        }
        val now = android.os.SystemClock.elapsedRealtime()
        if (now - lastFind < 5000) return
        lastFind = now
        getSystemService(VibratorManager::class.java).defaultVibrator
            .vibrate(VibrationEffect.createWaveform(longArrayOf(0, 250, 120, 250), -1))
    }

    @SuppressLint("MissingPermission")
    private fun closeGatt() {
        serviceReady = false
        stopAdvertising()
        connectedPhone?.let { gattServer?.cancelConnection(it) }
        clearPhone()
        linkMtu.clear()
        readSnapshots.clear()
        gattServer?.close()
        gattServer = null
        _connectedDeviceName.value = null
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        unregisterReceiver(radio)
        closeGatt()
        playerScope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "WearBridgeBLE"
        private const val CHANNEL_ID = "wearbridge_ble"
        private const val NOTIFICATION_ID = 1001
        const val ACTION_PUBLISH_TELEMETRY =
            "com.example.wearbridge.action.PUBLISH_TELEMETRY"

        @Volatile
        private var instance: BleCommunicationService? = null

        fun isRunning(): Boolean = instance != null

        fun publishIfRunning() {
            instance?.publishTelemetry()
        }
    }
}
