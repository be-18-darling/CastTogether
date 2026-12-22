package com.togethercast.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/** Foreground-служба: Android вимагає її на час захоплення екрана й показує користувачу сповіщення. */
class ShareService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel("share", "Трансляція екрана", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, "share").setContentTitle("TogetherCast")
            .setContentText("Триває трансляція екрана").setSmallIcon(android.R.drawable.ic_menu_share).setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION) else startForeground(1, n)
        onReady?.invoke(); onReady = null
        return START_NOT_STICKY
    }

    companion object { @Volatile var onReady: (() -> Unit)? = null }
}
