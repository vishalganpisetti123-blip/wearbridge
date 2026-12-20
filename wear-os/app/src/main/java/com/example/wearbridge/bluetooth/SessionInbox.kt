package com.example.wearbridge.bluetooth

import kotlinx.coroutines.flow.MutableStateFlow

internal data class IPhoneAlert(
    val id: Int,
    val source: String,
    val title: String,
    val preview: String,
    val silent: Boolean,
    val canDismiss: Boolean,
    val appID: String,
)

/** Cleared on every ANCS stop. History is off by default, never written to disk. */
internal class SessionInbox {
    val historyEnabled = MutableStateFlow(false)
    val history = MutableStateFlow<List<IPhoneAlert>>(emptyList())
    val muted = MutableStateFlow<Map<String, String>>(emptyMap())

    fun toggleHistory() {
        historyEnabled.value = !historyEnabled.value
        clearHistory()
    }

    fun removed(alert: IPhoneAlert) {
        if (!historyEnabled.value || alert.appID in muted.value) return
        history.value = (listOf(alert.copy(canDismiss = false)) + history.value.filterNot { it.id == alert.id }).take(12)
    }

    fun mute(alert: IPhoneAlert) {
        muted.value = muted.value + (alert.appID to alert.source)
        history.value = history.value.filterNot { it.appID == alert.appID }
    }

    fun unmute(id: String) { muted.value = muted.value - id }

    fun clearHistory() { history.value = emptyList() }

    fun reset() {
        historyEnabled.value = false
        muted.value = emptyMap()
        clearHistory()
    }
}
