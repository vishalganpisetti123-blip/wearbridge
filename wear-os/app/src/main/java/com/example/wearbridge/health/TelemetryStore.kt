package com.example.wearbridge.health

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Build
import androidx.core.content.edit
import com.example.wearbridge.bridge.BleTelemetry
import java.util.UUID

/** Small persistent cache shared by Health Services and the local BLE bridge. */
object TelemetryStore {
    private const val PREFERENCES = "wearbridge_telemetry"
    private const val WATCH_ID = "watch_id"
    private const val HEART_RATE = "heart_rate"
    private const val HEART_RATE_AT = "heart_rate_at"
    private const val ACTIVITY_DAY = "activity_day"
    private const val HEART_RATE_FRESHNESS_MS = 60_000L
    private const val STEPS = "steps"
    private const val CALORIES = "calories"
    private const val DISTANCE_METERS = "distance_meters"
    private const val ACTIVE_MINUTES = "active_minutes"

    fun hasHeartRatePermission(context: Context): Boolean {
        val permission = if (Build.VERSION.SDK_INT >= 36) {
            "android.permission.health.READ_HEART_RATE"
        } else {
            Manifest.permission.BODY_SENSORS
        }
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    }

    val backgroundPermission: String? get() = when {
        Build.VERSION.SDK_INT >= 36 -> "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND"
        Build.VERSION.SDK_INT >= 33 -> "android.permission.BODY_SENSORS_BACKGROUND"
        else -> null
    }

    fun canReadPassiveHeartRate(context: Context): Boolean = hasHeartRatePermission(context) &&
        backgroundPermission?.let { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } != false

    // Keep only completed intervals explicitly reported by Health Services.
    @Synchronized
    fun activity(context: Context, kind: String, time: Long) {
        val prefs = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        val previous = prefs.getString("state", "").orEmpty()
        val start = prefs.getLong("since", 0)
        if (time <= start || time > System.currentTimeMillis() || kind == previous) return
        prefs.edit {
            if (kind != "unknown" && previous in setOf("sleep", "exercise") && time - start in 60000L..86400000L) {
                putLong(previous + "_start", start)
                putLong(previous + "_end", time)
            }
            putString("state", kind)
            putLong("since", time)
        }
    }

    @Synchronized
    fun updateHeartRate(context: Context, beatsPerMinute: Double, time: Long = System.currentTimeMillis()) {
        if (beatsPerMinute !in 20.0..300.0 || time <= context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
                .getLong(HEART_RATE_AT, 0)) return
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit {
            putInt(HEART_RATE, beatsPerMinute.toInt())
            putLong(HEART_RATE_AT, time)
        }
    }

    fun updateDailyActivity(
        context: Context,
        steps: Long? = null,
        calories: Double? = null,
        distanceMeters: Double? = null,
        floors: Double? = null,
    ) {
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        val today = java.time.LocalDate.now().toString()
        preferences.edit {
            if (preferences.getString(ACTIVITY_DAY, null) != today) {
                remove("floors")
                remove(STEPS)
                remove(CALORIES)
                remove(DISTANCE_METERS)
                remove(ACTIVE_MINUTES)
            }
            putString(ACTIVITY_DAY, today)
            floors?.let { putInt("floors", it.toInt()) }
            steps?.let { putLong(STEPS, it) }
            calories?.let { putInt(CALORIES, it.toInt()) }
            distanceMeters?.let { putInt(DISTANCE_METERS, it.toInt()) }
        }
    }

    fun watchId(context: Context): String {
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        preferences.getString(WATCH_ID, null)?.let { return it }

        val generatedId = UUID.randomUUID().toString()
        preferences.edit(commit = true) { putString(WATCH_ID, generatedId) }
        return preferences.getString(WATCH_ID, generatedId) ?: generatedId
    }

    fun snapshot(context: Context): BleTelemetry {
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        val battery = context.registerReceiver(
            null,
            IntentFilter(Intent.ACTION_BATTERY_CHANGED),
        )
        val status = battery?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val isCharging =
            status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
        val level = battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = battery?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val batteryLevel =
            if (level >= 0 && scale > 0) (level * 100 / scale).coerceIn(0, 100) else null
        val now = System.currentTimeMillis()
        val hasCurrentHeartRate = hasHeartRatePermission(context) &&
            now - preferences.getLong(HEART_RATE_AT, 0) in 0..HEART_RATE_FRESHNESS_MS
        val hasDailyActivity = preferences.getString(ACTIVITY_DAY, null) == java.time.LocalDate.now().toString() &&
            context.checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

        fun interval(key: String): List<Long>? {
            val start = preferences.getLong(key + "_start", 0)
            val end = preferences.getLong(key + "_end", 0)
            return if (start > 0 && end > start && now - end in 0..604800000L &&
                context.checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED
            ) listOf(start, end) else null
        }
        return BleTelemetry(
            floors = preferences.getInt("floors", -1).takeIf { hasDailyActivity && it >= 0 },
            sleep = interval("sleep"),
            exercise = interval("exercise"),
            heartRate = preferences.getInt(HEART_RATE, 0).takeIf { hasCurrentHeartRate && it > 0 },
            steps = preferences.getLong(STEPS, -1).takeIf { hasDailyActivity && it >= 0 },
            calories = preferences.getInt(CALORIES, -1).takeIf { hasDailyActivity && it >= 0 },
            distanceMeters = preferences.getInt(DISTANCE_METERS, -1).takeIf { hasDailyActivity && it >= 0 },
            activeMinutes = preferences.getInt(ACTIVE_MINUTES, -1).takeIf { hasDailyActivity && it >= 0 },
            batteryLevel = batteryLevel,
            isCharging = isCharging,
            capturedAt = now,
        )
    }
}
