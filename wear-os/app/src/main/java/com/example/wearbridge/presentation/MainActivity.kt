package com.example.wearbridge.presentation

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.border
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.Brush
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.lifecycleScope
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.PositionIndicator
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import androidx.wear.compose.material.Vignette
import androidx.wear.compose.material.VignettePosition
import com.example.wearbridge.bluetooth.BleCommunicationService
import com.example.wearbridge.R
import com.example.wearbridge.bluetooth.IPhoneAlert
import com.example.wearbridge.bridge.BleTelemetry
import com.example.wearbridge.health.HealthDataManager
import com.example.wearbridge.health.TelemetryStore
import com.example.wearbridge.presentation.theme.WearbridgeTheme
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import java.text.NumberFormat

class MainActivity : ComponentActivity() {
    private lateinit var healthDataManager: HealthDataManager
    private val pairingStarted = MutableStateFlow(false)
    private val bridgeRunning = MutableStateFlow(false)
    private val bleServiceState = MutableStateFlow<BleCommunicationService?>(null)
    private var isBound = false
    private var heartRateJob: Job? = null
    private var passiveRegistrationJob: Job? = null

    private val offerBackground = MutableStateFlow(false)
    private val backgroundLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        passiveRegistrationJob?.cancel()
        passiveRegistrationJob = null
        startHealthCollectionIfAllowed()
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        if (hasBluetoothPermissions()) startBridge()
        startHealthCollectionIfAllowed()
    }

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(className: ComponentName, binder: IBinder) {
            val service = (binder as BleCommunicationService.LocalBinder).getService()
            bleServiceState.value = service
            isBound = true
            service.publishTelemetry()
        }

        override fun onServiceDisconnected(className: ComponentName) {
            bleServiceState.value = null
            isBound = false
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        healthDataManager = HealthDataManager(applicationContext)
        setContent {
            val started by pairingStarted.collectAsState()
            val running by bridgeRunning.collectAsState()
            val service by bleServiceState.collectAsState()
            var bridgeStatus by remember { mutableStateOf("Ready") }
            var connectedDeviceName by remember { mutableStateOf<String?>(null) }
            var telemetry by remember { mutableStateOf<BleTelemetry?>(null) }
            var phoneAlertsAllowed by remember { mutableStateOf(false) }
            var phoneAlertStatus by remember { mutableStateOf<String?>(null) }
            var notificationProbeStatus by remember { mutableStateOf<String?>(null) }
            var iPhoneAlerts by remember { mutableStateOf(emptyList<IPhoneAlert>()) }

            LaunchedEffect(service) {
                val current = service ?: run {
                    bridgeStatus = "Bridge off"
                    connectedDeviceName = null
                    phoneAlertsAllowed = false
                    phoneAlertStatus = null
                    notificationProbeStatus = null
                    iPhoneAlerts = emptyList()
                    return@LaunchedEffect
                }
                launch { current.connectionState.collect { bridgeStatus = it } }
                launch { current.connectedDeviceName.collect { connectedDeviceName = it } }
                launch { current.telemetry.collect { telemetry = it } }
                launch { current.phoneAlertsAllowed.collect { phoneAlertsAllowed = it } }
                launch { current.phoneAlertStatus.collect { phoneAlertStatus = it } }
                launch { current.notificationProbeStatus.collect { notificationProbeStatus = it } }
                launch { current.iPhoneAlerts.collect { iPhoneAlerts = it } }
            }

            WearApp(
                bridgeStatus = bridgeStatus,
                connectedDeviceName = connectedDeviceName,
                telemetry = telemetry,
                pairingStarted = started,
                hasBluetoothPermission = hasBluetoothPermissions(),
                onStartPairing = ::beginPairing,
                backgroundAvailable = offerBackground.collectAsState().value,
                onBackground = { TelemetryStore.backgroundPermission?.let { backgroundLauncher.launch(it) } },
                bridgeRunning = running,
                onStopBridge = ::stopBridge,
                onOpenWifiSettings = ::openWifiSettings,
                service = service,
                phoneAlertsAllowed = phoneAlertsAllowed,
                phoneAlertStatus = phoneAlertStatus,
                onFindPhone = { service?.findPhone() },
                notificationProbeStatus = notificationProbeStatus,
                iPhoneAlerts = iPhoneAlerts,
            )
        }
    }

    private fun beginPairing() {
        pairingStarted.value = true
        val missing = runtimePermissions().filterNot(::hasPermission)
        if (missing.isNotEmpty()) permissionLauncher.launch(missing.toTypedArray())
        if (hasBluetoothPermissions()) startBridge()
        startHealthCollectionIfAllowed()
    }

    private fun openWifiSettings() {
        try {
            startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.wifi_settings_unavailable, Toast.LENGTH_SHORT).show()
        }
    }

    private fun startBridge() {
        val intent = Intent(this, BleCommunicationService::class.java)
        ContextCompat.startForegroundService(this, intent)
        getPreferences(MODE_PRIVATE).edit().putBoolean("resumeBridge", true).apply()
        if (!isBound) isBound = bindService(intent, connection, Context.BIND_AUTO_CREATE)
        bridgeRunning.value = true
    }

    private fun stopBridge() {
        getPreferences(MODE_PRIVATE).edit().putBoolean("resumeBridge", false).apply()
        if (isBound) unbindService(connection)
        isBound = false
        bleServiceState.value = null
        bridgeRunning.value = false
        stopService(Intent(this, BleCommunicationService::class.java))
    }

    override fun onStart() {
        super.onStart()
        if (!BleCommunicationService.isRunning() && !isBound && hasBluetoothPermissions() &&
            getPreferences(MODE_PRIVATE).getBoolean("resumeBridge", false)
        ) {
            pairingStarted.value = true
            startBridge()
        } else if (BleCommunicationService.isRunning()) {
            pairingStarted.value = true
            bridgeRunning.value = true
            if (!isBound) {
                isBound = bindService(Intent(this, BleCommunicationService::class.java), connection, 0)
            }
        }
        startHealthCollectionIfAllowed()
    }

    override fun onStop() {
        heartRateJob?.cancel()
        heartRateJob = null
        super.onStop()
    }

    private fun startHealthCollectionIfAllowed() {
        offerBackground.value = TelemetryStore.hasHeartRatePermission(this) && !TelemetryStore.canReadPassiveHeartRate(this)
        if (TelemetryStore.hasHeartRatePermission(this) && heartRateJob?.isActive != true) {
            heartRateJob = lifecycleScope.launch {
                try {
                    healthDataManager.heartRateFlow().collect {
                        BleCommunicationService.publishIfRunning()
                    }
                } catch (error: IllegalStateException) {
                    android.util.Log.w("WearBridge", "Heart rate measurement unavailable", error)
                } catch (error: SecurityException) {
                    android.util.Log.w("WearBridge", "Heart rate permission unavailable", error)
                }
            }
        }
        if (hasPermission(Manifest.permission.ACTIVITY_RECOGNITION) &&
            passiveRegistrationJob?.isActive != true
        ) {
            passiveRegistrationJob = lifecycleScope.launch {
                runCatching { healthDataManager.registerPassiveActivityData() }
            }
        }
    }

    private fun runtimePermissions(): List<String> = buildList {
        add(Manifest.permission.BLUETOOTH_ADVERTISE)
        add(Manifest.permission.BLUETOOTH_CONNECT)
        add(Manifest.permission.ACTIVITY_RECOGNITION)
        if (Build.VERSION.SDK_INT >= 36) {
            add(READ_HEART_RATE_PERMISSION)
        } else {
            add(Manifest.permission.BODY_SENSORS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            add(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun hasBluetoothPermissions(): Boolean =
        hasPermission(Manifest.permission.BLUETOOTH_ADVERTISE) &&
            hasPermission(Manifest.permission.BLUETOOTH_CONNECT)

    private fun hasPermission(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    override fun onDestroy() {
        heartRateJob?.cancel()
        passiveRegistrationJob?.cancel()
        if (isBound) unbindService(connection)
        bleServiceState.value = null
        isBound = false
        super.onDestroy()
    }

    companion object {
        private const val READ_HEART_RATE_PERMISSION =
            "android.permission.health.READ_HEART_RATE"
    }
}

@Composable
private fun WearApp(
    bridgeStatus: String,
    connectedDeviceName: String?,
    telemetry: BleTelemetry?,
    pairingStarted: Boolean,
    hasBluetoothPermission: Boolean,
    onStartPairing: () -> Unit,
    backgroundAvailable: Boolean,
    onBackground: () -> Unit,
    bridgeRunning: Boolean,
    onStopBridge: () -> Unit,
    onOpenWifiSettings: () -> Unit,
    service: BleCommunicationService?,
    phoneAlertsAllowed: Boolean,
    phoneAlertStatus: String?,
    onFindPhone: () -> Unit,
    notificationProbeStatus: String?,
    iPhoneAlerts: List<IPhoneAlert>,
) {
    val listState = rememberScalingLazyListState()
    WearbridgeTheme {
        Scaffold(
            timeText = { if (pairingStarted) TimeText() },
            vignette = { Vignette(vignettePosition = VignettePosition.TopAndBottom) },
            positionIndicator = {
                if (pairingStarted) PositionIndicator(scalingLazyListState = listState)
            },
        ) {
            if (!pairingStarted) {
                Column(
                    modifier = Modifier.fillMaxSize().padding(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(
                        "WearBridge",
                        style = MaterialTheme.typography.title2,
                        color = MaterialTheme.colors.secondary,
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        "Connect to WearBridge on a nearby phone",
                        style = MaterialTheme.typography.caption2,
                        textAlign = TextAlign.Center,
                    )
                    Spacer(modifier = Modifier.height(16.dp))
                    Button(onClick = onStartPairing, modifier = Modifier.height(48.dp).fillMaxWidth(0.85f)) {
                        Text("Start Pairing")
                    }
                }
            } else {
                val player = bridgeRunning && connectedDeviceName != null && service != null
                Box(modifier = Modifier.fillMaxSize()) {
                ScalingLazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    state = listState,
                    contentPadding = PaddingValues(top = 32.dp, bottom = if (player) 78.dp else 32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    item {
                        Text(
                            "WearBridge",
                            style = MaterialTheme.typography.title3,
                            color = MaterialTheme.colors.secondary,
                        )
                    }
                    item {
                        StatusCard(
                            status = if (hasBluetoothPermission) bridgeStatus else "Permission needed",
                            deviceName = connectedDeviceName,
                        )
                    }
                    if (bridgeRunning && connectedDeviceName != null && service != null) {
                        item { PhoneTools(service) }
                    }
                    notificationProbeStatus?.let { status ->
                        item {
                            Text(
                                status,
                                style = MaterialTheme.typography.caption1,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.fillMaxWidth(0.8f),
                            )
                        }
                    }
                    if (service != null && notificationProbeStatus == "iPhone alerts on") {
                        item { InboxControls(service) }
                    }
                    iPhoneAlerts.groupBy { it.appID }.values.flatten().forEach { alert ->
                        item(key = "alert-${alert.id}") {
                            Column(
                                modifier = Modifier.fillMaxWidth(0.88f)
                                    .background(Color(0xFF222224), RoundedCornerShape(18.dp))
                                    .padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(alert.source, style = MaterialTheme.typography.caption2, color = Color(0xFFF5F5F7))
                                if (alert.title.isNotBlank()) Text(
                                    alert.title, style = MaterialTheme.typography.caption1,
                                    maxLines = 2, overflow = TextOverflow.Ellipsis,
                                )
                                if (alert.preview.isNotBlank()) Text(
                                    alert.preview, style = MaterialTheme.typography.caption2,
                                    maxLines = 4, overflow = TextOverflow.Ellipsis,
                                )
                                if (service != null && alert.appID.isNotBlank()) {
                                    Button(onClick = { service.muteApp(alert) },
                                        modifier = Modifier.fillMaxWidth().height(44.dp)) {
                                        Text("Mute this app", style = MaterialTheme.typography.caption2)
                                    }
                                }
                                if (alert.canDismiss && service != null) {
                                    Button(onClick = { service.dismissAlert(alert) },
                                        modifier = Modifier.fillMaxWidth().height(44.dp)) {
                                        Text("Dismiss on iPhone")
                                    }
                                }
                            }
                        }
                    }
                    if (bridgeRunning && phoneAlertsAllowed) {
                        item {
                            Button(
                                onClick = onFindPhone,
                                enabled = phoneAlertStatus != "Waiting for iPhone",
                                modifier = Modifier.height(48.dp).fillMaxWidth(0.85f),
                            ) {
                                Text("Find iPhone")
                            }
                        }
                        phoneAlertStatus?.let { status ->
                            item { Text(status, style = MaterialTheme.typography.caption2, textAlign = TextAlign.Center) }
                        }
                    }
                    if (bridgeRunning) {
                        item {
                            HealthCard(
                                label = "Heart rate",
                                value = telemetry?.heartRate?.toString(),
                                unit = "bpm",
                                valueColor = Color(0xFFFF838A),
                            )
                        }
                        item {
                            HealthCard(
                                label = "Daily steps",
                                value = telemetry?.steps?.let { NumberFormat.getIntegerInstance().format(it) },
                                valueColor = Color(0xFFF5F5F7),
                            )
                        }
                        item {
                            HealthCard(
                                label = "Calories",
                                value = telemetry?.calories?.let { NumberFormat.getIntegerInstance().format(it) },
                                unit = "kcal",
                                valueColor = Color(0xFFE0DFE2),
                            )
                        }
                        item {
                            HealthCard(
                                label = "Battery",
                                value = telemetry?.batteryLevel?.let { "$it%" },
                                unit = if (telemetry?.isCharging == true) "Charging" else null,
                                valueColor = Color(0xFFF5F5F7),
                            )
                        }
                    }
                    item {
                        Button(
                            onClick = onOpenWifiSettings,
                            colors = androidx.wear.compose.material.ButtonDefaults.buttonColors(
                                backgroundColor = MaterialTheme.colors.surface, contentColor = Color.White,
                            ),
                            modifier = Modifier.height(48.dp).fillMaxWidth(0.85f),
                        ) {
                            Text(stringResource(R.string.wifi_settings))
                        }
                    }
                    if (backgroundAvailable) item {
                        Button(onClick = onBackground, modifier = Modifier.height(52.dp).fillMaxWidth(0.86f)) {
                            Text("Allow background\nheart rate", textAlign = TextAlign.Center)
                        }
                    }
                    item {
                        Button(
                            onClick = if (bridgeRunning) onStopBridge else onStartPairing,
                            modifier = Modifier.height(48.dp).fillMaxWidth(0.85f),
                        ) {
                            Text(if (bridgeRunning) "Stop sharing" else if (hasBluetoothPermission) "Start pairing" else "Allow Bluetooth")
                        }
                    }
                }
                if (player && service != null) {
                    val context = LocalContext.current
                    val remote by service.media.state.collectAsState()
                    Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 11.dp)) {
                        Button(
                            onClick = { context.startActivity(Intent(context, NowPlayingActivity::class.java)) },
                            modifier = Modifier.fillMaxWidth(0.59f).height(45.dp),
                        ) {
                            Text(if (remote.playing == true) "♫  Now playing" else "♫  Music",
                                style = MaterialTheme.typography.caption1, maxLines = 1, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                }
            }
        }
    }
}

private fun Modifier.glassSurface(accent: Color = Color(0xFF272729)): Modifier {
    val shape = RoundedCornerShape(24.dp)
    return background(Brush.linearGradient(listOf(accent, Color(0xFF222224), Color(0xFF1C1C1E))), shape)
        .border(1.dp, Color(0x24FFFFFF), shape)
}

@Composable
private fun InboxControls(service: BleCommunicationService) {
    val inbox = service.inbox
    val history by inbox.history.collectAsState()
    val enabled by inbox.historyEnabled.collectAsState()
    val muted by inbox.muted.collectAsState()
    var index by remember(history) { mutableStateOf(0) }
    var expanded by remember(inbox) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(0.85f), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Button(onClick = { expanded = !expanded }, modifier = Modifier.fillMaxWidth().height(44.dp)) {
            Text(if (expanded) "Close options" else "Alert options")
        }
        if (!expanded) return@Column
        Text("These settings reset on disconnect.", style = MaterialTheme.typography.caption2,
            textAlign = TextAlign.Center)
        muted.forEach { (id, source) ->
            Button(onClick = { inbox.unmute(id) }, modifier = Modifier.fillMaxWidth().height(48.dp)) {
                Text("Unmute " + if (source == "iPhone notification") id.substringAfterLast('.') else source,
                    maxLines = 2, style = MaterialTheme.typography.caption2)
            }
        }
        Text("Keep the last 12 cleared previews on the watch?", style = MaterialTheme.typography.caption2,
            textAlign = TextAlign.Center)
        Button(onClick = inbox::toggleHistory, modifier = Modifier.fillMaxWidth().height(46.dp)) {
            Text(if (enabled) "Stop and clear" else "Keep history")
        }
        if (enabled && history.isNotEmpty()) {
            val entry = history[index]
            Text(entry.source, color = Color(0xFFF5F5F7), style = MaterialTheme.typography.caption1)
            Text(listOf(entry.title, entry.preview).filter { it.isNotBlank() }.joinToString(" · "),
                maxLines = 4, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.caption2)
            if (history.size > 1) {
                Button(onClick = { index = (index + 1) % history.size }, modifier = Modifier.fillMaxWidth().height(44.dp)) {
                    Text("Next · " + (index + 1) + "/" + history.size)
                }
            }
        }
    }
}

@Composable
private fun PhoneTools(service: BleCommunicationService) {
    val camera by service.camera.collectAsState()
    val contacts by service.contacts.collectAsState()
    var expanded by remember(contacts) { mutableStateOf(false) }
    var search by remember(contacts) { mutableStateOf("") }
    val matches = contacts.filter { it.name.contains(search, true) || it.number.contains(search) }
    var selected by remember(contacts, search) { mutableStateOf(0) }
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        camera?.let { label ->
            Button(onClick = { service.shutter() }, enabled = label != "Waiting…" && label != "Check iPhone",
                modifier = Modifier.fillMaxWidth(0.84f).height(48.dp)) { Text(label) }
        }
        if (contacts.isNotEmpty()) {
            Button(onClick = { expanded = !expanded }, modifier = Modifier.fillMaxWidth(0.84f).height(46.dp)) {
                Text(if (expanded) "Hide contacts" else "Contacts · " + contacts.size)
            }
            if (expanded) {
                if (contacts.size > 1) {
                    BasicTextField(value = search, onValueChange = { search = it.take(40) },
                        modifier = Modifier.fillMaxWidth(0.78f).glassSurface().padding(12.dp),
                        textStyle = MaterialTheme.typography.caption1.copy(color = Color.White),
                        cursorBrush = SolidColor(Color.White), singleLine = true,
                        decorationBox = { field ->
                            Box {
                                if (search.isEmpty()) Text("Search contacts", style = MaterialTheme.typography.caption1)
                                field()
                            }
                        })
                }
                if (matches.isEmpty()) {
                    Text("No matches", style = MaterialTheme.typography.caption1)
                    return@Column
                }
                val card = matches[selected]
                Text(card.name, maxLines = 2, textAlign = TextAlign.Center, overflow = TextOverflow.Ellipsis)
                Text(card.number, style = MaterialTheme.typography.caption1, textAlign = TextAlign.Center)
                if (matches.size > 1) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Button(onClick = { selected = (selected + matches.size - 1) % matches.size }) { Text("Prev") }
                    Button(onClick = { selected = (selected + 1) % matches.size }) { Text("Next") }
                }
            }
        }
    }
}

@Composable
private fun StatusCard(status: String, deviceName: String?) {
    val connected = deviceName != null
    val indicator = if (connected) Color(0xFF58D67B) else Color(0xFFF5F5F7)
    Column(
        modifier = Modifier.fillMaxWidth(0.9f)
            .glassSurface()
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            androidx.compose.foundation.Canvas(Modifier.size(20.dp)) {
                val path = androidx.compose.ui.graphics.Path().apply {
                    moveTo(size.width * .2f, size.height * .24f)
                    lineTo(size.width * .75f, size.height * .74f)
                    lineTo(size.width * .47f, size.height * .97f)
                    lineTo(size.width * .47f, size.height * .03f)
                    lineTo(size.width * .75f, size.height * .26f)
                    lineTo(size.width * .2f, size.height * .76f)
                }
                drawPath(path, indicator, style = androidx.compose.ui.graphics.drawscope.Stroke(
                    width = 1.7.dp.toPx(), join = androidx.compose.ui.graphics.StrokeJoin.Round,
                ))
            }
            Spacer(modifier = Modifier.size(8.dp))
            Column {
                Text(status, color = indicator, style = MaterialTheme.typography.caption1, fontWeight = FontWeight.Bold)
                Text(
                    deviceName ?: when (status) {
                        "Ready to pair" -> "Open Devices on your phone"
                        "Pairing" -> "Confirm the Bluetooth request"
                        "Bridge off" -> "Start pairing to share readings"
                        "Bluetooth is off" -> "Turn on Bluetooth in Settings"
                        "Permission needed" -> "Grant Nearby Devices access"
                        else -> "Check the watch’s Bluetooth settings"
                    },
                    style = MaterialTheme.typography.caption2,
                    color = Color.LightGray,
                )
            }
        }
    }
}

@Composable
private fun HealthCard(
    label: String,
    value: String?,
    unit: String? = null,
    valueColor: Color,
) {
    Row(
        modifier = Modifier.fillMaxWidth(0.9f).glassSurface().padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.caption1, color = Color.LightGray)
        Column(horizontalAlignment = Alignment.End) {
            Text(value ?: "—", color = valueColor, fontSize = 19.sp, fontWeight = FontWeight.Bold)
            if (unit != null && value != null) Text(unit, style = MaterialTheme.typography.caption2)
        }
    }
}
