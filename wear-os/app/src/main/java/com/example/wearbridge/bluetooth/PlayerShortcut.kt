package com.example.wearbridge.bluetooth

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import com.example.wearbridge.R
import com.example.wearbridge.presentation.NowPlayingActivity

/** Wear OS owns the watch face indicator. Do not forward music metadata to other devices. */
internal class PlayerShortcut(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val id = 1012
    private val channel = "wearbridge_remote_audio"

    @SuppressLint("MissingPermission")
    fun update(playing: Boolean) {
        if (!playing || !manager.areNotificationsEnabled()) {
            manager.cancel(id)
            return
        }
        manager.createNotificationChannel(NotificationChannel(channel, "iPhone music", NotificationManager.IMPORTANCE_LOW))
        val pending = PendingIntent.getActivity(context, id,
            Intent(context, NowPlayingActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder = NotificationCompat.Builder(context, channel)
            .setOngoing(true).setOnlyAlertOnce(true).setLocalOnly(true).setSilent(true)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setSmallIcon(R.drawable.ic_remote_audio)
            .setContentTitle("Now playing").setContentText("Tap for iPhone controls")
            .setContentIntent(pending)
        OngoingActivity.Builder(context, id, builder)
            .setStaticIcon(R.drawable.ic_remote_audio).setTouchIntent(pending)
            .setStatus(Status.forPart(Status.TextPart("iPhone music")))
            .build().apply(context)
        manager.notify(id, builder.build())
    }
}
