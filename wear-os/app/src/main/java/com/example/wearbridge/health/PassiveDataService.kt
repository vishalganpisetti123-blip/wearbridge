package com.example.wearbridge.health

import androidx.health.services.client.PassiveListenerService
import androidx.health.services.client.data.DataPointContainer
import androidx.health.services.client.data.DataType
import androidx.health.services.client.data.UserActivityInfo
import androidx.health.services.client.data.UserActivityState
import com.example.wearbridge.bluetooth.BleCommunicationService

class PassiveDataService : PassiveListenerService() {
    override fun onUserActivityInfoReceived(info: UserActivityInfo) {
        val kind = when (info.userActivityState) {
            UserActivityState.USER_ACTIVITY_ASLEEP -> "sleep"
            UserActivityState.USER_ACTIVITY_EXERCISE -> "exercise"
            UserActivityState.USER_ACTIVITY_PASSIVE -> "passive"
            else -> "unknown"
        }
        TelemetryStore.activity(this, kind, info.stateChangeTime.toEpochMilli())
        BleCommunicationService.publishIfRunning()
    }

    override fun onNewDataPointsReceived(dataPoints: DataPointContainer) {
        val stepPoints = dataPoints.getData(DataType.STEPS_DAILY)
        val boot = HistoryStore.bootInstant()
        try {
            if (TelemetryStore.canReadPassiveHeartRate(this)) {
                dataPoints.getData(DataType.HEART_RATE_BPM).sortedBy { it.getTimeInstant(boot) }.forEach {
                    val time = it.getTimeInstant(boot).toEpochMilli()
                    if (time <= System.currentTimeMillis()) {
                        HistoryStore.recordHeartRate(this, time, it.value)
                        TelemetryStore.updateHeartRate(this, it.value, time)
                    }
                }
            }
            stepPoints.sortedBy { it.endDurationFromBoot }.forEach { point ->
                HistoryStore.recordSteps(this, point.getStartInstant(boot).toEpochMilli(),
                    point.getEndInstant(boot).toEpochMilli(), point.value)
            }
        } catch (failure: android.database.sqlite.SQLiteException) {
            android.util.Log.w("WearBridge", "Could not save watch history")
        }
        val today = java.time.LocalDate.now()
        fun today(end: java.time.Instant) = end.atZone(java.time.ZoneId.systemDefault()).toLocalDate() == today
        val steps = stepPoints.maxByOrNull { it.endDurationFromBoot }?.takeIf { today(it.getEndInstant(boot)) }?.value
        fun reading(type: androidx.health.services.client.data.DeltaDataType<Double, androidx.health.services.client.data.IntervalDataPoint<Double>>) =
            dataPoints.getData(type).maxByOrNull { it.endDurationFromBoot }?.takeIf { today(it.getEndInstant(boot)) }?.value
        val calories = reading(DataType.CALORIES_DAILY)

        TelemetryStore.updateDailyActivity(
            context = this,
            steps = steps,
            calories = calories,
            distanceMeters = reading(DataType.DISTANCE_DAILY),
            floors = reading(DataType.FLOORS_DAILY),
        )
        BleCommunicationService.publishIfRunning()
    }
}
