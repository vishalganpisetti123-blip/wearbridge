package com.example.wearbridge.health

import android.content.Context
import android.util.Log
import androidx.concurrent.futures.await
import androidx.health.services.client.HealthServices
import androidx.health.services.client.MeasureCallback
import androidx.health.services.client.data.Availability
import androidx.health.services.client.data.DataPointContainer
import androidx.health.services.client.data.DataType
import androidx.health.services.client.data.DeltaDataType
import androidx.health.services.client.data.PassiveListenerConfig
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

class HealthDataManager(private val context: Context) {
    private val healthServicesClient = HealthServices.getClient(context)
    private val measureClient = healthServicesClient.measureClient
    private val passiveMonitoringClient = healthServicesClient.passiveMonitoringClient

    suspend fun registerPassiveActivityData() {
        val baseline = setOf(DataType.STEPS_DAILY, DataType.CALORIES_DAILY)
        val capabilities = passiveMonitoringClient.getCapabilitiesAsync().await()
        val requested = buildSet<DeltaDataType<*, *>> {
            addAll(baseline)
            add(DataType.DISTANCE_DAILY)
            add(DataType.FLOORS_DAILY)
            if (TelemetryStore.canReadPassiveHeartRate(context)) add(DataType.HEART_RATE_BPM)
        }.filter { it in capabilities.supportedDataTypesPassiveMonitoring }.toSet()
        val states = capabilities.supportedUserActivityStates
        Log.i("WearBridge", "Supported passive activity states: $states")
        suspend fun subscribe(data: Set<DeltaDataType<*, *>>, activity: Boolean) {
            val config = PassiveListenerConfig.builder().setDataTypes(data)
                .setShouldUserActivityInfoBeRequested(activity).build()
            passiveMonitoringClient.setPassiveListenerServiceAsync(PassiveDataService::class.java, config).await()
        }
        try {
            subscribe(requested, states.isNotEmpty())
        } catch (cancel: kotlinx.coroutines.CancellationException) {
            throw cancel
        } catch (_: Exception) {
            Log.w("WearBridge", "Using basic activity readings")
            subscribe(baseline.filter { it in requested }.toSet(), false)
        }
    }

    /**
     * Streams real-time heart rate data points.
     */
    fun heartRateFlow(): Flow<Double> = callbackFlow {
        val callback = object : MeasureCallback {
            override fun onAvailabilityChanged(dataType: DeltaDataType<*, *>, availability: Availability) {
                Log.d("HealthDataManager", "HR Availability changed: $availability")
            }

            override fun onDataReceived(data: DataPointContainer) {
                val sample = data.getData(DataType.HEART_RATE_BPM).lastOrNull()
                if (sample != null) {
                    val heartRate = sample.value
                    try {
                        val time = sample.getTimeInstant(HistoryStore.bootInstant()).toEpochMilli()
                        HistoryStore.recordHeartRate(context, time, heartRate)
                    } catch (failure: android.database.sqlite.SQLiteException) {
                        Log.w("HealthDataManager", "Could not save watch history")
                    }
                    TelemetryStore.updateHeartRate(context, heartRate)
                    trySend(heartRate)
                }
            }
        }

        measureClient.registerMeasureCallback(DataType.HEART_RATE_BPM, callback)
        awaitClose {
            measureClient.unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, callback)
        }
    }

    suspend fun getCapabilities() {
        val capabilities = measureClient.getCapabilitiesAsync().await()
        Log.d("HealthDataManager", "Capabilities: $capabilities")
    }
}
