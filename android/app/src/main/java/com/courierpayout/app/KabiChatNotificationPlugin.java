package com.courierpayout.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "KabiChatNotification",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class KabiChatNotificationPlugin extends Plugin {
    public static final String CHANNEL_ID_OLD = "kabitech_sms_alerts_v1";
    public static final String CHANNEL_ID = "kabitech_sms_alerts_v2";
    public static final String CHANNEL_NAME = "KabiTech SMS (Loud Ringtone Alert)";
    public static final String PREFS_NAME = "kabitech_sms_sync_prefs";
    public static final int SUMMARY_NOTIFICATION_ID = 418400;
    public static final int SYNC_JOB_ID = 418499;
    private static final long[] LOUD_VIBRATION_PATTERN = new long[] { 0, 500, 160, 500, 160, 650 };
    private static volatile KabiChatNotificationPlugin activeInstance = null;

    public static void notifyTokenRefreshed(String token) {
        KabiChatNotificationPlugin inst = activeInstance;
        if (inst != null && token != null && !token.trim().isEmpty()) {
            JSObject data = new JSObject();
            data.put("token", token.trim());
            inst.notifyListeners("fcmTokenRefresh", data);
        }
    }

    private static Uri getLoudAlertSoundUri() {
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        if (sound == null) {
            sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        }
        if (sound == null) {
            sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
        return sound;
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        ensureNotificationChannel(getContext());
    }

    public static void ensureNotificationChannel(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        // Cleanly retire old quiet channel so existing phones immediately switch to loud v2 channel
        try {
            if (manager.getNotificationChannel(CHANNEL_ID_OLD) != null) {
                manager.deleteNotificationChannel(CHANNEL_ID_OLD);
            }
        } catch (Exception ignored) {
        }

        NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;

        Uri loudSound = getLoudAlertSoundUri();
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Loud ringtone alerts, strong vibration, and unread badge for KabiTech Solution SMS");
        channel.enableLights(true);
        channel.setLightColor(Color.parseColor("#008069"));
        channel.enableVibration(true);
        channel.setVibrationPattern(LOUD_VIBRATION_PATTERN);
        channel.setShowBadge(true);
        channel.setSound(loudSound, audioAttributes);
        channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);

        manager.createNotificationChannel(channel);
    }

    public static synchronized boolean shouldSuppressDuplicateAlert(
        Context context,
        String chatId,
        String messageText
    ) {
        if (context == null) return false;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String key = (chatId != null ? chatId.trim() : "") + ":::" + (messageText != null ? messageText.trim() : "");
        if (key.equals(":::")) return false;
        long now = System.currentTimeMillis();
        String lastKey = prefs.getString("lastAlertDedupeKey", "");
        long lastAt = prefs.getLong("lastAlertDedupeAt", 0L);
        if (key.equals(lastKey) && (now - lastAt) < 3500L) {
            return true;
        }
        prefs.edit()
            .putString("lastAlertDedupeKey", key)
            .putLong("lastAlertDedupeAt", now)
            .apply();
        return false;
    }

    public static void postSystemMessageNotification(
        Context context,
        String senderName,
        String messageText,
        String chatId,
        int totalUnread,
        boolean silent
    ) {
        if (context == null) return;
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        if (!silent && shouldSuppressDuplicateAlert(context, chatId, messageText)) {
            return;
        }

        ensureNotificationChannel(context);

        Intent launchIntent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launchIntent == null) {
            launchIntent = new Intent(context, MainActivity.class);
        }
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (chatId != null && !chatId.isEmpty()) {
            launchIntent.putExtra("kabi_open_chat_id", chatId);
        }

        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(context, 4184, launchIntent, pendingFlags);

        Uri loudSound = getLoudAlertSoundUri();
        String safeTitle = (senderName != null && !senderName.trim().isEmpty())
            ? senderName.trim()
            : "KabiTech Solution SMS";
        String safeBody = (messageText != null && !messageText.trim().isEmpty())
            ? messageText.trim()
            : "नया मैसेज आया है";

        int badgeNum = Math.max(1, totalUnread);
        String subText = badgeNum == 1
            ? "KabiTech Solution SMS • 1 अपठित"
            : "KabiTech Solution SMS • " + badgeNum + " अपठित";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setSubText(subText)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(contentIntent)
            .setNumber(badgeNum)
            .setBadgeIconType(NotificationCompat.BADGE_ICON_SMALL)
            .setColor(Color.parseColor("#008069"))
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);

        if (silent) {
            builder.setSilent(true);
            builder.setOnlyAlertOnce(true);
        } else {
            builder.setOnlyAlertOnce(false);
            builder.setSound(loudSound);
            builder.setVibrate(LOUD_VIBRATION_PATTERN);
            builder.setDefaults(NotificationCompat.DEFAULT_LIGHTS);
        }

        try {
            NotificationManagerCompat.from(context).notify(SUMMARY_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Permission not granted
        }
    }

    @PluginMethod
    public void checkNotificationPermission(PluginCall call) {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= 33) {
            granted = ContextCompat.checkSelfPermission(
                getContext(),
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermCallback");
    }

    @PermissionCallback
    private void notificationsPermCallback(PluginCall call) {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= 33) {
            granted = ContextCompat.checkSelfPermission(
                getContext(),
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED;
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void showMessageNotification(PluginCall call) {
        String senderName = call.getString("senderName", "KabiTech Solution SMS");
        String messageText = call.getString("messageText", "नया मैसेज आया है");
        String chatId = call.getString("chatId", "");
        int totalUnread = call.getInt("totalUnread", 1);
        boolean silent = call.getBoolean("silent", false);

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putLong("lastNotifiedAt", System.currentTimeMillis()).apply();

        postSystemMessageNotification(getContext(), senderName, messageText, chatId, totalUnread, silent);

        JSObject ret = new JSObject();
        ret.put("success", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearNotifications(PluginCall call) {
        try {
            NotificationManagerCompat.from(getContext()).cancel(SUMMARY_NOTIFICATION_ID);
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("success", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void configureBackgroundSync(PluginCall call) {
        String hubId = call.getString("hubId", "");
        String participantId = call.getString("participantId", "");
        String projectId = call.getString("projectId", "");
        String databaseId = call.getString("databaseId", "");
        String apiKey = call.getString("apiKey", "");
        boolean alertMuted = call.getBoolean("alertMuted", false);

        if (hubId == null || hubId.isEmpty() || participantId == null || participantId.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("scheduled", false);
            call.resolve(ret);
            return;
        }

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putString("hubId", hubId)
            .putString("participantId", participantId)
            .putString("projectId", projectId)
            .putString("databaseId", databaseId)
            .putString("apiKey", apiKey)
            .putBoolean("alertMuted", alertMuted)
            .putBoolean("enabled", true)
            .apply();

        boolean hasFcmToken = prefs.getBoolean("hasFcmToken", false);

        try {
            JobScheduler scheduler = (JobScheduler) getContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler != null) {
                if (hasFcmToken) {
                    // FCM is active! Cancel redundant 15-min polling to save Firestore reads.
                    scheduler.cancel(SYNC_JOB_ID);
                } else {
                    ComponentName serviceComponent = new ComponentName(getContext(), KabiChatSyncJobService.class);
                    JobInfo.Builder builder = new JobInfo.Builder(SYNC_JOB_ID, serviceComponent)
                        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                        .setPeriodic(15 * 60 * 1000L);
                    if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECEIVE_BOOT_COMPLETED) == PackageManager.PERMISSION_GRANTED) {
                        builder.setPersisted(true);
                    }
                    scheduler.schedule(builder.build());
                }
            }
        } catch (Exception ignored) {
        }

        JSObject ret = new JSObject();
        ret.put("scheduled", !hasFcmToken);
        ret.put("fcmActive", hasFcmToken);
        call.resolve(ret);
    }

    @PluginMethod
    public void getFcmToken(final PluginCall call) {
        try {
            if (FirebaseApp.getApps(getContext()).isEmpty()) {
                try {
                    FirebaseApp.initializeApp(getContext());
                } catch (Throwable ignored) {
                }
            }
            if (FirebaseApp.getApps(getContext()).isEmpty()) {
                JSObject ret = new JSObject();
                ret.put("token", "");
                ret.put("configured", false);
                call.resolve(ret);
                return;
            }
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                JSObject ret = new JSObject();
                if (task.isSuccessful() && task.getResult() != null && !task.getResult().trim().isEmpty()) {
                    String token = task.getResult().trim();
                    SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                    prefs.edit()
                        .putString("fcmToken", token)
                        .putBoolean("hasFcmToken", true)
                        .apply();
                    // Pause redundant 15-min polling once real FCM token is obtained
                    try {
                        JobScheduler scheduler = (JobScheduler) getContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
                        if (scheduler != null) {
                            scheduler.cancel(SYNC_JOB_ID);
                        }
                    } catch (Exception ignored) {
                    }
                    ret.put("token", token);
                    ret.put("configured", true);
                } else {
                    ret.put("token", "");
                    ret.put("configured", false);
                }
                call.resolve(ret);
            });
        } catch (Throwable t) {
            JSObject ret = new JSObject();
            ret.put("token", "");
            ret.put("configured", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void setAlertMuted(PluginCall call) {
        boolean muted = call.getBoolean("muted", false);
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean("alertMuted", muted).apply();
        JSObject ret = new JSObject();
        ret.put("muted", muted);
        call.resolve(ret);
    }

    @PluginMethod
    public void testLoudRingtone(PluginCall call) {
        boolean played = false;
        try {
            Uri uri = getLoudAlertSoundUri();
            if (uri != null) {
                final Ringtone r = RingtoneManager.getRingtone(getContext(), uri);
                if (r != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        r.setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build());
                    }
                    r.play();
                    played = true;
                    new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                if (r.isPlaying()) r.stop();
                            } catch (Exception ignored) {}
                        }
                    }, 3000);
                }
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("played", played);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearBackgroundSync(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putBoolean("enabled", false).apply();
            JobScheduler scheduler = (JobScheduler) getContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler != null) {
                scheduler.cancel(SYNC_JOB_ID);
            }
            NotificationManagerCompat.from(getContext()).cancel(SUMMARY_NOTIFICATION_ID);
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }
}
