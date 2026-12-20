package com.example.wearbridge.bluetooth

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.annotation.RequiresPermission
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.example.wearbridge.BuildConfig
import com.example.wearbridge.R
import com.example.wearbridge.presentation.MainActivity

internal class IPhoneMessageNotifications(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    init {
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL, context.getString(R.string.iphone_message_channel), NotificationManager.IMPORTANCE_DEFAULT,
            ).apply { enableVibration(true) },
        )
    }

    fun enabled(): Boolean = manager.areNotificationsEnabled() &&
        manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

    fun update(previous: List<IPhoneAlert>, current: List<IPhoneAlert>) {
        val activeIDs = current.mapTo(mutableSetOf()) { it.id }
        for (alert in previous) {
            if (alert.id !in activeIDs) manager.cancel(CHANNEL, alert.id)
        }

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        if (!enabled()) return
        for (alert in current) {
            val prior = previous.find { it.id == alert.id }
            if (prior == alert) continue
            if (prior == null || manager.activeNotifications.any { it.tag == CHANNEL && it.id == alert.id }) {
                post(alert)
            }
        }
    }

    @RequiresPermission(Manifest.permission.POST_NOTIFICATIONS)
    private fun post(alert: IPhoneAlert) {
        val openApp = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val fallback = context.getString(R.string.iphone_message_hidden)
        val preview = alert.preview.ifBlank { if (alert.source in setOf("Incoming call", "Missed call")) alert.source else fallback }
        val publicVersion = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_iphone_message)
            .setContentTitle(fallback)
            .build()
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_iphone_message)
            .setSubText(alert.source)
            .setContentTitle(alert.title.ifBlank { alert.source })
            .setContentText(preview)
            .setStyle(NotificationCompat.BigTextStyle().bigText(preview))
            .setGroup("wearbridge." + alert.appID)
            .setCategory(when (alert.source) {
                "Messages", "WhatsApp" -> Notification.CATEGORY_MESSAGE
                "Incoming call", "Missed call" -> Notification.CATEGORY_CALL
                else -> Notification.CATEGORY_STATUS
            })
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion)
            .setLocalOnly(true)
            .setOnlyAlertOnce(true)
            .setSilent(alert.silent)
            .setContentIntent(openApp)
            .setAutoCancel(true)
            .build()
        try {
            manager.notify(CHANNEL, alert.id, notification)
            if (BuildConfig.DEBUG) Log.d(TAG, "Posted iPhone message")
        } catch (_: SecurityException) {
            // The permission can be revoked between the check and the post.
        }
    }

    private companion object {
        const val CHANNEL = "iphone_messages"
        const val TAG = "WearBridgeMessages"
    }
}
