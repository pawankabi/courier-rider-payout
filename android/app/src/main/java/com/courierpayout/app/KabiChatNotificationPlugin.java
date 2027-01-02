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
import android.content.res.AssetFileDescriptor;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import java.util.concurrent.atomic.AtomicBoolean;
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
    private static volatile AudioManager activeAudioManager = null;
    private static volatile AudioFocusRequest activeAudioFocusRequest = null;
    private static volatile AudioManager.OnAudioFocusChangeListener activeFocusListener = null;
    private static volatile Runnable activeFinishCallback = null;
    private static final Object PLAYER_LOCK = new Object();

    private static boolean isAdminAppPackage(Context context) {
        return context != null && "com.courierpayout.pro".equals(context.getPackageName());
    }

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

    private static void abandonActiveAudioFocusLocked() {
        AudioManager am = activeAudioManager;
        if (am != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activeAudioFocusRequest != null) {
                    am.abandonAudioFocusRequest(activeAudioFocusRequest);
                } else if (activeFocusListener != null) {
                    am.abandonAudioFocus(activeFocusListener);
                }
            } catch (Exception ignored) {
            }
        }
        activeAudioManager = null;
        activeAudioFocusRequest = null;
        activeFocusListener = null;
    }

    private static void invokeFinishCallback(Runnable callback) {
        if (callback == null) return;
        try {
            callback.run();
        } catch (Exception ignored) {
        }
    }

    private static void stopActiveAlertPlayer() {
        Runnable cbToRun = null;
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
            abandonActiveAudioFocusLocked();
            cbToRun = activeFinishCallback;
            activeFinishCallback = null;
        }
        invokeFinishCallback(cbToRun);
    }

    private static void finishPlayerInstance(MediaPlayer player, Runnable guardedCallback) {
        boolean owned = false;
        synchronized (PLAYER_LOCK) {
            if (activeAlertPlayer == player) {
                activeAlertPlayer = null;
                abandonActiveAudioFocusLocked();
                activeFinishCallback = null;
                owned = true;
            }
        }
        try {
            if (owned && player.isPlaying()) {
                player.stop();
            }
        } catch (Exception ignored) {
        }
        try {
            player.release();
        } catch (Exception ignored) {
        }
        invokeFinishCallback(guardedCallback);
    }

    /**
     * Picks the best audible AudioAttributes usage for Rider App so SMS alerts play loudly
     * even if Alarm volume OR Notification volume is set to 0 on the phone.
     * Falls back across Alarm -> Media -> Ring -> Notification when a stream is muted at 0.
     */
    private static AudioAttributes buildBestAudioAttributes(
        Context context,
        boolean forceLoudRiderMode,
        boolean inCallMode
    ) {
        AudioAttributes.Builder ab = new AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION);

        if (inCallMode && !forceLoudRiderMode && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ab.setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT);
            return ab.build();
        }

        if (!forceLoudRiderMode) {
            ab.setUsage(AudioAttributes.USAGE_NOTIFICATION);
            return ab.build();
        }

        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                int alarmVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
                int musicVol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                int ringVol = am.getStreamVolume(AudioManager.STREAM_RING);
                int notifVol = am.getStreamVolume(AudioManager.STREAM_NOTIFICATION);

                if (alarmVol > 0) {
                    ab.setUsage(AudioAttributes.USAGE_ALARM);
                    return ab.build();
                }
                if (musicVol > 0) {
                    ab.setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC);
                    return ab.build();
                }
                if (ringVol > 0) {
                    ab.setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE);
                    return ab.build();
                }
                if (notifVol > 0) {
                    ab.setUsage(AudioAttributes.USAGE_NOTIFICATION);
                    return ab.build();
                }
            }
        } catch (Exception ignored) {
        }

        // Default to USAGE_ALARM (best chance to break through Silent/Vibrate on Android)
        ab.setUsage(AudioAttributes.USAGE_ALARM);
        return ab.build();
    }

    /**
     * Plays our exact bundled 4.65s custom loud alert via MediaPlayer.
     * - Rider App calls this on EVERY incoming SMS (Normal, Silent, Vibrate, In-Call) with forceLoud=true.
     * - Admin App calls this only for Test Ringtone and In-Call when NOT in Silent/Vibrate mode.
     */
    public static boolean playCustomAlertSound(Context context, boolean isTestMode, boolean inCallMode) {
        return playCustomAlertSound(context, isTestMode, inCallMode, null);
    }

    public static boolean playCustomAlertSound(
        Context context,
        boolean forceLoudStream,
        boolean inCallMode,
        final Runnable onFinished
    ) {
        final AtomicBoolean finishedOnce = new AtomicBoolean(false);
        final Runnable guardedCallback = onFinished == null ? null : new Runnable() {
            @Override
            public void run() {
                if (finishedOnce.compareAndSet(false, true)) {
                    onFinished.run();
                }
            }
        };

        if (context == null) {
            invokeFinishCallback(guardedCallback);
            return false;
        }
        stopActiveAlertPlayer();

        final Context appCtx = context.getApplicationContext() != null
            ? context.getApplicationContext()
            : context;

        try {
            AudioAttributes audioAttrs = buildBestAudioAttributes(appCtx, forceLoudStream, inCallMode);
            final MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(audioAttrs);
            mp.setWakeMode(appCtx, PowerManager.PARTIAL_WAKE_LOCK);

            boolean sourceLoaded = false;
            AssetFileDescriptor afd = null;
            try {
                afd = appCtx.getResources().openRawResourceFd(R.raw.kabitech_loud_alert);
                if (afd != null) {
                    mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
                    sourceLoaded = true;
                }
            } catch (Exception ignored) {
                sourceLoaded = false;
            } finally {
                if (afd != null) {
                    try {
                        afd.close();
                    } catch (Exception ignored) {
                    }
                }
            }

            if (!sourceLoaded) {
                Uri uri = getCustomAlertSoundUri(appCtx);
                if (uri == null) {
                    mp.release();
                    invokeFinishCallback(guardedCallback);
                    return false;
                }
                mp.setDataSource(appCtx, uri);
            }

            mp.setLooping(false);
            float vol = (inCallMode && !forceLoudStream) ? 0.85f : 1.0f;
            mp.setVolume(vol, vol);

            // Request transient audio focus so music/videos briefly duck while the SMS ringtone plays
            AudioManager am = null;
            AudioFocusRequest focusRequest = null;
            AudioManager.OnAudioFocusChangeListener focusListener = new AudioManager.OnAudioFocusChangeListener() {
                @Override
                public void onAudioFocusChange(int focusChange) {
                    // Do not stop alert on transient duck/loss; let full 4.65s alert finish.
                }
            };
            try {
                am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
                if (am != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                            .setAudioAttributes(audioAttrs)
                            .setAcceptsDelayedFocusGain(false)
                            .setWillPauseWhenDucked(false)
                            .setOnAudioFocusChangeListener(focusListener)
                            .build();
                        am.requestAudioFocus(focusRequest);
                    } else {
                        int streamType = forceLoudStream ? AudioManager.STREAM_ALARM : AudioManager.STREAM_NOTIFICATION;
                        am.requestAudioFocus(focusListener, streamType, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
                    }
                }
            } catch (Exception ignored) {
            }

            mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override
                public void onCompletion(MediaPlayer player) {
                    finishPlayerInstance(player, guardedCallback);
                }
            });
            mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override
                public boolean onError(MediaPlayer player, int what, int extra) {
                    finishPlayerInstance(player, guardedCallback);
                    return true;
                }
            });

            mp.prepare();
            synchronized (PLAYER_LOCK) {
                activeAlertPlayer = mp;
                activeAudioManager = am;
                activeAudioFocusRequest = focusRequest;
                activeFocusListener = focusListener;
                activeFinishCallback = guardedCallback;
            }
            mp.start();

            // Safety cleanup after 6.2 seconds in case completion callback is delayed on OEM ROMs
            new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                @Override
                public void run() {
                    finishPlayerInstance(mp, guardedCallback);
                }
            }, 6200);
            return true;
        } catch (Exception ignored) {
            stopActiveAlertPlayer();
            invokeFinishCallback(guardedCallback);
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
        postSystemMessageNotification(context, senderName, messageText, chatId, totalUnread, silent, null);
    }

    public static void postSystemMessageNotification(
        Context context,
        String senderName,
        String messageText,
        String chatId,
        int totalUnread,
        boolean silent,
        Runnable onAudioComplete
    ) {
        if (context == null) {
            invokeFinishCallback(onAudioComplete);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            invokeFinishCallback(onAudioComplete);
            return;
        }

        if (!silent && shouldSuppressDuplicateAlert(context, chatId, messageText)) {
            invokeFinishCallback(onAudioComplete);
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

        boolean isAdminApp = isAdminAppPackage(context);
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
        // Rider-App-Only rule: ALWAYS play loud 4.65s custom alert directly via MediaPlayer
        // in EVERY mode (Normal, Silent, Vibrate, In-Call) so muted Notification Volume or OEM channels never silence it!
        boolean adminSilentVibrateOnly = isAdminApp && isRingerSilentOrVibrate;
        boolean riderAlwaysMediaPlayer = !isAdminApp;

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
            if (isAdminApp && !inCall && !adminSilentVibrateOnly) {
                // Admin App Normal Mode: single clean playback via v3 notification channel
                builder.setSound(customSound);
            } else {
                // Suppress channel sound to prevent double-audio or silent override:
                // - Admin on Silent/Vibrate -> vibrate only (zero sound)
                // - Admin in-call -> MediaPlayer handles playback
                // - Rider (ALL modes) -> MediaPlayer handles loud playback with smart stream fallback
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

        if (silent) {
            invokeFinishCallback(onAudioComplete);
            return;
        }

        // Always fire powerful ~4.4s vibration (works in Silent mode & during phone calls!)
        triggerStrongVibration(context);

        if (adminSilentVibrateOnly) {
            // Strictly vibrate only on Admin App in Silent/Vibrate mode (zero sound, even during calls).
            invokeFinishCallback(onAudioComplete);
            return;
        }

        if (riderAlwaysMediaPlayer) {
            // Rider App plays 4.65s WAV directly in Normal, Silent, Vibrate, AND In-Call modes!
            playCustomAlertSound(context, true, inCall, onAudioComplete);
            return;
        }

        if (inCall) {
            playCustomAlertSound(context, false, true, onAudioComplete);
            return;
        }

        invokeFinishCallback(onAudioComplete);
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
        boolean played = playCustomAlertSound(getContext(), true, false, null);
        JSObject ret = new JSObject();
        ret.put("played", played);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAudioHealth(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        boolean isAdmin = isAdminAppPackage(ctx);
        String ringerModeStr = "normal";
        boolean dndActive = false;
        boolean dndTotalSilence = false;
        int alarmVol = 0, alarmMax = 7;
        int ringVol = 0, ringMax = 7;
        int musicVol = 0, musicMax = 15;
        int notifVol = 0, notifMax = 7;

        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                int mode = am.getRingerMode();
                if (mode == AudioManager.RINGER_MODE_SILENT) ringerModeStr = "silent";
                else if (mode == AudioManager.RINGER_MODE_VIBRATE) ringerModeStr = "vibrate";

                alarmVol = am.getStreamVolume(AudioManager.STREAM_ALARM);
                alarmMax = Math.max(1, am.getStreamMaxVolume(AudioManager.STREAM_ALARM));
                ringVol = am.getStreamVolume(AudioManager.STREAM_RING);
                ringMax = Math.max(1, am.getStreamMaxVolume(AudioManager.STREAM_RING));
                musicVol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                musicMax = Math.max(1, am.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
                notifVol = am.getStreamVolume(AudioManager.STREAM_NOTIFICATION);
                notifMax = Math.max(1, am.getStreamMaxVolume(AudioManager.STREAM_NOTIFICATION));
            }
        } catch (Exception ignored) {
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    int filter = nm.getCurrentInterruptionFilter();
                    if (filter == NotificationManager.INTERRUPTION_FILTER_NONE) {
                        dndActive = true;
                        dndTotalSilence = true;
                    } else if (filter == NotificationManager.INTERRUPTION_FILTER_PRIORITY ||
                        filter == NotificationManager.INTERRUPTION_FILTER_ALARMS) {
                        dndActive = true;
                    }
                }
            }
        } catch (Exception ignored) {
        }

        boolean allZero = alarmVol == 0 && musicVol == 0 && ringVol == 0 && notifVol == 0;
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean alertMuted = prefs.getBoolean("alertMuted", false);

        ret.put("isAdminApp", isAdmin);
        ret.put("ringerMode", ringerModeStr);
        ret.put("dndActive", dndActive);
        ret.put("dndTotalSilence", dndTotalSilence);
        ret.put("alarmVolume", alarmVol);
        ret.put("alarmMaxVolume", alarmMax);
        ret.put("ringVolume", ringVol);
        ret.put("ringMaxVolume", ringMax);
        ret.put("musicVolume", musicVol);
        ret.put("musicMaxVolume", musicMax);
        ret.put("notificationVolume", notifVol);
        ret.put("notificationMaxVolume", notifMax);
        ret.put("allVolumesZero", allZero);
        ret.put("alertMuted", alertMuted);
        ret.put("canPlayLoudly", !allZero && !dndTotalSilence && !alertMuted);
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
