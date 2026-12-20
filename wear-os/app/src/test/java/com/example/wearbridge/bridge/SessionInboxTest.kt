package com.example.wearbridge.bridge

import com.example.wearbridge.bluetooth.IPhoneAlert
import com.example.wearbridge.bluetooth.SessionInbox
import org.junit.Assert.*
import org.junit.Test

class SessionInboxTest {
    private val sample = IPhoneAlert(1, "Messages", "Example", "Preview", false, true, "com.apple.MobileSMS")

    @Test fun optInIsBoundedAndClearsAtDisconnect() {
        val inbox = SessionInbox()
        inbox.removed(sample)
        assertTrue(inbox.history.value.isEmpty())
        inbox.toggleHistory()
        repeat(20) { inbox.removed(sample.copy(id = it)) }
        assertEquals(12, inbox.history.value.size)
        assertTrue(inbox.history.value.none { it.canDismiss })
        inbox.reset()
        assertFalse(inbox.historyEnabled.value)
        assertTrue(inbox.history.value.isEmpty())
    }

    @Test fun muteClearsOnlyOneAppAndDoesNotSurviveReset() {
        val inbox = SessionInbox()
        inbox.toggleHistory()
        inbox.removed(sample)
        inbox.removed(sample.copy(id = 2, appID = "other.app"))
        inbox.mute(sample)
        inbox.removed(sample)
        assertEquals(listOf("other.app"), inbox.history.value.map { it.appID })
        inbox.reset()
        assertTrue(inbox.muted.value.isEmpty())
    }
}
