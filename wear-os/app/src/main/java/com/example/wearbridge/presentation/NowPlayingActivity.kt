package com.example.wearbridge.presentation

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.IBinder
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.ButtonDefaults
import androidx.wear.compose.material.Text
import com.example.wearbridge.BuildConfig
import com.example.wearbridge.bluetooth.BleCommunicationService
import com.example.wearbridge.bluetooth.MediaCommand
import com.example.wearbridge.bluetooth.PlayerInput
import com.example.wearbridge.presentation.theme.WearbridgeTheme
import kotlin.math.roundToInt

/** A separate focus surface so the dashboard cannot steal crown events. */
class NowPlayingActivity : ComponentActivity() {
    private var bridge by mutableStateOf<BleCommunicationService?>(null)
    private var bound = false
    private var lastTurn = 0L
    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            bridge = (binder as BleCommunicationService.LocalBinder).getService()
            bridge?.openMedia()
        }
        override fun onServiceDisconnected(name: ComponentName) { bridge = null; finish() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            WearbridgeTheme {
                bridge?.let { service ->
                    val phone by service.connectedDeviceName.collectAsState()
                    if (phone == null) LaunchedEffect(Unit) { finish() }
                    else Player(service)
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        bound = bindService(Intent(this, BleCommunicationService::class.java), connection, 0)
        if (!bound) finish()
    }

    override fun onStop() {
        if (bound) unbindService(connection)
        bound = false
        bridge = null
        super.onStop()
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        if (event.actionMasked != MotionEvent.ACTION_SCROLL || !event.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER))
            return super.dispatchGenericMotionEvent(event)
        val player = bridge?.media ?: return true
        val now = SystemClock.elapsedRealtime()
        val state = player.state.value
        val command = PlayerInput.crown(event.getAxisValue(MotionEvent.AXIS_SCROLL), lastTurn, now, state.busy)
        if (command != null && command in state.supported) {
            lastTurn = now
            if (BuildConfig.DEBUG) android.util.Log.d("WearBridgePlayer", "Crown input accepted")
            player.send(command)
        }
        return true
    }
}

@Composable
private fun Player(service: BleCommunicationService) {
    val state by service.media.state.collectAsState()
    val prefs = LocalContext.current.getSharedPreferences("remote_ui", Context.MODE_PRIVATE)
    val accents = listOf(Color.White, Color(0xFFFFCEA0), Color(0xFFB2CFFF))
    var theme by remember { mutableStateOf(prefs.getInt("theme", 0).coerceIn(accents.indices)) }
    val accent = accents[theme]
    val dim = Color(0xFF28282B)
    val waiting = state.supported.isEmpty()
    val vol = state.volume
    val canAdjust = MediaCommand.LOUDER in state.supported || MediaCommand.QUIETER in state.supported
    val paused = state.playing == false
    val play = when {
        MediaCommand.TOGGLE in state.supported -> MediaCommand.TOGGLE
        paused && MediaCommand.PLAY in state.supported -> MediaCommand.PLAY
        MediaCommand.PAUSE in state.supported -> MediaCommand.PAUSE
        else -> MediaCommand.PLAY
    }

    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        val scale = (minOf(maxWidth, maxHeight).value / 220f).coerceIn(.72f, 1.12f)
        if (canAdjust) Canvas(Modifier.fillMaxSize().padding(5.dp)) {
            val stroke = Stroke(3.dp.toPx(), cap = StrokeCap.Round)
            drawArc(dim, 151f, 238f, false, style = stroke)
            if (vol != null) drawArc(accent, 151f, 238f * vol, false, style = stroke)
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy((4 * scale).dp)) {
            Button(
                onClick = { theme = (theme + 1) % accents.size; prefs.edit().putInt("theme", theme).apply() },
                modifier = Modifier.fillMaxWidth(.68f).height((44 * scale).dp).semantics { contentDescription = "Change player color" },
                colors = ButtonDefaults.buttonColors(backgroundColor = Color.Transparent, contentColor = Color.White),
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(state.track.ifBlank { "iPhone music" }, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center, color = Color.White, fontSize = (15 * scale).sp, fontWeight = FontWeight.Bold)
                    Text(if (waiting || state.status == "Command declined") state.status else state.artist.ifBlank {
                        if (paused) "Paused" else "Now playing"
                    }, maxLines = 1, overflow = TextOverflow.Ellipsis, color = Color.LightGray, fontSize = (12 * scale).sp)
                }
            }
            if (waiting) {
                Button(onClick = service::openMedia, enabled = !state.busy, modifier = Modifier.fillMaxWidth(.64f)) {
                    Text(if (state.busy) "Connecting…" else "Retry")
                }
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy((7 * scale).dp), verticalAlignment = Alignment.CenterVertically) {
                    for (action in listOf(MediaCommand.PREVIOUS, play, MediaCommand.NEXT)) {
                        val main = action == play
                        val label = if (action == MediaCommand.TOGGLE && state.playing != null)
                            (if (paused) "Play" else "Pause") else action.label
                        Button(onClick = { service.media.send(action) }, enabled = action in state.supported && !state.busy,
                            colors = ButtonDefaults.buttonColors(backgroundColor = if (main) accent else dim),
                            modifier = Modifier.size(((if (main) 56 else 46) * scale).dp).semantics { contentDescription = label }) {
                            TransportIcon(if (action == MediaCommand.TOGGLE && state.playing == true) MediaCommand.PAUSE else action,
                                if (main) Color.Black else Color.White)
                        }
                    }
                }
                if (canAdjust) {
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                        for (action in listOf(MediaCommand.QUIETER, MediaCommand.LOUDER)) {
                            if (action == MediaCommand.LOUDER) {
                                Text(vol?.let { (it * 100).roundToInt().toString() + "%" } ?: "Vol",
                                    modifier = Modifier.width((42 * scale).dp), textAlign = TextAlign.Center,
                                    fontSize = (13 * scale).sp, color = Color.White)
                            }
                            Button(onClick = { service.media.send(action) }, enabled = action in state.supported && !state.busy,
                                colors = ButtonDefaults.buttonColors(backgroundColor = dim, contentColor = Color.White),
                                modifier = Modifier.size((44 * scale).dp).semantics { contentDescription = action.label }) {
                                Text(if (action == MediaCommand.LOUDER) "+" else "−", fontSize = 22.sp)
                            }
                        }
                    }
                    Text("Turn crown", fontSize = (11 * scale).sp, color = Color.LightGray)
                }
            }
        }
    }
}

@Composable
private fun TransportIcon(action: MediaCommand, tint: Color) {
    Canvas(Modifier.size(23.dp)) {
        val w = size.width
        fun bar(x: Float, width: Float) = drawLine(tint, Offset(w*x,w*.16f), Offset(w*x,w*.84f), w*width)
        if (action == MediaCommand.PAUSE) {
            bar(.33f, .18f)
            bar(.67f, .18f)
        } else {
            val back = action == MediaCommand.PREVIOUS
            val x = if (back) .81f else .19f
            val tip = if (back) .27f else .73f
            drawPath(Path().apply {
                moveTo(w*x,w*.14f)
                lineTo(w*tip,w*.5f)
                lineTo(w*x,w*.86f)
                close()
            }, tint)
            if (back || action == MediaCommand.NEXT) bar(if (back) .2f else .8f, .12f)
        }
    }
}
