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
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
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
    public static final String CHANNEL_ID_V1 = "kabitech_sms_alerts_v1";
    public static final String CHANNEL_ID_V2 = "kabitech_sms_alerts_v2";
    public static final String CHANNEL_ID = "kabitech_sms_alerts_v3";
    public static final String CHANNEL_NAME = "KabiTech SMS (Custom Loud 4.6s Alert)";
    public static final String PREFS_NAME = "kabitech_sms_sync_prefs";
    public static final int SUMMARY_NOTIFICATION_ID = 418400;
    public static final int SYNC_JOB_ID = 418499;
    // Strong ~4.4s vibration pattern synced with the 4 ascending pulses of kabitech_loud_alert.wav
    private static final long[] LOUD_VIBRATION_PATTERN = new long[] { 0, 520, 140, 520, 140, 520, 140, 520, 140, 750 };
    private static final int[] LOUD_VIBRATION_AMPLITUDES = new int[] { 0, 255, 0, 255, 0, 255, 0, 255, 0, 255 };
    private static volatile KabiChatNotificationPlugin activeInstance = null;
    private static volatile MediaPlayer activeAlertPlayer = null;
    private static final Object PLAYER_LOCK = new Object();

    public static void notifyTokenRefreshed(String token) {
        KabiChatNotificationPlugin inst = activeInstance;
        if (inst != null && token != null && !token.trim().isEmpty()) {
            JSObject data = new JSObject();
            data.put("token", token.trim());
            inst.notifyListeners("fcmTokenRefresh", data);
        }
    }

    /**
     * Always returns our bundled custom 4.65s loud SMS alert sound (NEVER the phone's calling ringtone!).
     */
    private static Uri getCustomAlertSoundUri(Context context) {
        if (context != null) {
            try {
                return Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.kabitech_loud_alert);
            } catch (Exception ignored) {
            }
        }
        return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
    }

    private static boolean isInPhoneCall(Context context) {
        if (context == null) return false;
        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            return mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION;
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * Triggers a powerful ~4.4s vibration that works even when phone is on SILENT mode or during a call.
     */
    public static void triggerStrongVibration(Context context) {
        if (context == null) return;
        try {
            Vibrator vibrator = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) {
                    vibrator = vm.getDefaultVibrator();
                }
            } else {
                vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator == null || !vibrator.hasVibrator()) return;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                VibrationEffect effect = vibrator.hasAmplitudeControl()
                    ? VibrationEffect.createWaveform(LOUD_VIBRATION_PATTERN, LOUD_VIBRATION_AMPLITUDES, -1)
                    : VibrationEffect.createWaveform(LOUD_VIBRATION_PATTERN, -1);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    VibrationAttributes attrs = new VibrationAttributes.Builder()
                        .setUsage(VibrationAttributes.USAGE_ALARM)
                        .build();
                    vibrator.vibrate(effect, attrs);
                } else {
                    AudioAttributes audioAttrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                    vibrator.vibrate(effect, audioAttrs);
                }
            } else {
                vibrator.vibrate(LOUD_VIBRATION_PATTERN, -1);
            }
        } catch (Exception ignored) {
        }
    }

    private static void stopActiveAlertPlayer() {
        synchronized (PLAYER_LOCK) {
            if (activeAlertPlayer != null) {
                try {
                    if (activeAlertPlayer.isPlaying()) {
                        activeAlertPlayer.stop();
                    }
                } catch (Exception ignored) {
                }
                try {
                    activeAlertPlayer.release();
                } catch (Exception ignored) {
                }
                activeAlertPlayer = null;
            }
        }
    }

    /**
     * Plays our exact bundled 4.65s custom loud alert via MediaPlayer.
     * Used for the Test Ringtone button AND when an SMS arrives during an active phone call
     * (so Android doesn't suppress the notification sound while the user is talking).
     */
    public static boolean playCustomAlertSound(Context context, boolean isTestMode, boolean inCallMode) {
        if (context == null) return false;
        stopActiveAlertPlayer();
        try {
            Uri uri = getCustomAlertSoundUri(context);
            if (uri == null) return false;

            final MediaPlayer mp = new MediaPlayer();
            AudioAttributes.Builder ab = new AudioAttributes.Builder()
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION);
            if (isTestMode) {
                ab.setUsage(AudioAttributes.USAGE_ALARM);
            } else if (inCallMode && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ab.setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT);
            } else {
                ab.setUsage(AudioAttributes.USAGE_NOTIFICATION);
            }
            mp.setAudioAttributes(ab.build());
            mp.setDataSource(context, uri);
            mp.setLooping(false);
            float vol = inCallMode ? 0.85f : 1.0f;
            mp.setVolume(vol, vol);
            mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override
                public void onCompletion(MediaPlayer player) {
                    synchronized (PLAYER_LOCK) {
                        if (activeAlertPlayer == player) {
                            activeAlertPlayer = null;
                        }
                    }
                    try {
                        player.release();
                    } catch (Exception ignored) {
                    }
                }
            });
            mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override
                public boolean onError(MediaPlayer player, int what, int extra) {
                    synchronized (PLAYER_LOCK) {
                        if (activeAlertPlayer == player) {
                            activeAlertPlayer = null;
                        }
                    }
                    try {
                        player.release();
                    } catch (Exception ignored) {
                    }
                    return true;
                }
            });
            mp.prepare();
            synchronized (PLAYER_LOCK) {
                activeAlertPlayer = mp;
            }
            mp.start();
            // Safety cleanup after 6 seconds in case completion callback is delayed
            new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                @Override
                public void run() {
                    synchronized (PLAYER_LOCK) {
                        if (activeAlertPlayer == mp) {
                            try {
                                if (mp.isPlaying()) mp.stop();
                            } catch (Exception ignored) {}
                            try {
                                mp.release();
                            } catch (Exception ignored) {}
                            activeAlertPlayer = null;
                        }
                    }
                }
            }, 6000);
            return true;
        } catch (Exception ignored) {
            stopActiveAlertPlayer();
            return false;
        }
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

        // Cleanly retire old v1 & v2 channels (v2 used phone's calling TYPE_RINGTONE!)
        for (String oldId : new String[] { CHANNEL_ID_V1, CHANNEL_ID_V2 }) {
            try {
                if (manager.getNotificationChannel(oldId) != null) {
                    manager.deleteNotificationChannel(oldId);
                }
            } catch (Exception ignored) {
            }
        }

        NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;

        Uri customSound = getCustomAlertSoundUri(context);
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Custom loud 4.6s SMS alert sound and strong vibration for KabiTech Solution SMS");
        channel.enableLights(true);
        channel.setLightColor(Color.parseColor("#008069"));
        channel.enableVibration(true);
        channel.setVibrationPattern(LOUD_VIBRATION_PATTERN);
        channel.setShowBadge(true);
        channel.setSound(customSound, audioAttributes);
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
        if (key.equals(lastKey) && (now - lastAt) < 4000L) {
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

        Uri customSound = getCustomAlertSoundUri(context);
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

        boolean isAdminApp = context != null && "com.courierpayout.pro".equals(context.getPackageName());
        boolean inCall = !silent && isInPhoneCall(context);
        boolean isRingerSilentOrVibrate = false;
        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                int ringerMode = am.getRingerMode();
                isRingerSilentOrVibrate =
                    ringerMode == AudioManager.RINGER_MODE_SILENT ||
                    ringerMode == AudioManager.RINGER_MODE_VIBRATE;
            }
        } catch (Exception ignored) {
        }

        // Admin-App-Only rule: when phone is on SILENT or VIBRATE, Admin App MUST ONLY vibrate (zero sound).
        // Rider App keeps loud 4.65s custom alert + vibration even on Silent/Vibrate (unless user muted in-app).
        boolean adminSilentVibrateOnly = isAdminApp && isRingerSilentOrVibrate;
        boolean riderLoudOverrideOnSilent = !isAdminApp && isRingerSilentOrVibrate;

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
            if (!inCall && !adminSilentVibrateOnly && !riderLoudOverrideOnSilent) {
                // Single clean playback via v3 notification channel (Android 8+ uses channel URI)
                builder.setSound(customSound);
            } else {
                // Suppress channel sound: either Admin is on Silent/Vibrate (vibrate only!)
                // or MediaPlayer directly plays our 4.65s alert for in-call / Rider Silent override.
                builder.setSilent(true);
            }
            builder.setVibrate(LOUD_VIBRATION_PATTERN);
            builder.setDefaults(NotificationCompat.DEFAULT_LIGHTS);
        }

        try {
            NotificationManagerCompat.from(context).notify(SUMMARY_NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Permission not granted
        }

        if (!silent) {
            // Always fire powerful ~4.4s vibration (works in Silent mode & during phone calls!)
            triggerStrongVibration(context);

            if (adminSilentVibrateOnly) {
                // Strictly vibrate only on Admin App in Silent/Vibrate mode (zero sound, even during calls).
                return;
            }

            // Rider App overrides Silent/Vibrate with loud alarm-stream 4.65s alert;
            // In-call mode plays directly on both apps (except Admin when on Silent/Vibrate above).
            if (riderLoudOverrideOnSilent) {
                playCustomAlertSound(context, true, inCall);
            } else if (inCall) {
                playCustomAlertSound(context, false, true);
            }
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
        triggerStrongVibration(getContext());
        boolean played = playCustomAlertSound(getContext(), true, false);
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
