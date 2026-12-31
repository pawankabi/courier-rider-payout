package com.courierpayout.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * Handles instant incoming Firebase Cloud Messaging (FCM) pushes even when the app
 * is completely force-closed (killed) or the phone screen is locked.
 * Routes every push through KabiChatNotificationPlugin.postSystemMessageNotification()
 * so riders ALWAYS get the loud kabitech_sms_alerts_v2 ringtone, strong vibration,
 * unread badge, and mute-setting respect.
 */
public class KabiFcmMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(String token) {
        super.onNewToken(token);
        if (token == null || token.trim().isEmpty()) return;

        SharedPreferences prefs = getSharedPreferences(
            KabiChatNotificationPlugin.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit()
            .putString("fcmToken", token.trim())
            .putBoolean("hasFcmToken", true)
            .apply();

        // Notify live JS layer if app is currently open
        KabiChatNotificationPlugin.notifyTokenRefreshed(token.trim());
    }

    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        if (remoteMessage == null) return;

        Map<String, String> data = remoteMessage.getData();
        String senderName = "KabiTech Solution SMS";
        String messageText = "नया मैसेज आया है";
        String chatId = "";
        int totalUnread = 1;

        if (data != null && !data.isEmpty()) {
            if (data.get("senderName") != null && !data.get("senderName").trim().isEmpty()) {
                senderName = data.get("senderName").trim();
            }
            if (data.get("messageText") != null && !data.get("messageText").trim().isEmpty()) {
                messageText = data.get("messageText").trim();
            }
            if (data.get("chatId") != null) {
                chatId = data.get("chatId").trim();
            }
            if (data.get("totalUnread") != null) {
                try {
                    totalUnread = Math.max(1, Integer.parseInt(data.get("totalUnread").trim()));
                } catch (Exception ignored) {
                }
            }
        } else if (remoteMessage.getNotification() != null) {
            if (remoteMessage.getNotification().getTitle() != null) {
                senderName = remoteMessage.getNotification().getTitle();
            }
            if (remoteMessage.getNotification().getBody() != null) {
                messageText = remoteMessage.getNotification().getBody();
            }
        }

        SharedPreferences prefs = getSharedPreferences(
            KabiChatNotificationPlugin.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        boolean alertMuted = prefs.getBoolean("alertMuted", false);
        prefs.edit().putLong("lastNotifiedAt", System.currentTimeMillis()).apply();

        KabiChatNotificationPlugin.postSystemMessageNotification(
            getApplicationContext(),
            senderName,
            messageText,
            chatId,
            totalUnread,
            alertMuted
        );
    }
}
