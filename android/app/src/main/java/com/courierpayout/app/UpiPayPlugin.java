package com.courierpayout.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "UpiPay")
public class UpiPayPlugin extends Plugin {

    @PluginMethod
    public void launchUpi(PluginCall call) {
        String uriStr = call.getString("uri", "");
        String targetPackage = call.getString("targetPackage", "");

        if (uriStr == null || uriStr.trim().isEmpty()) {
            JSObject err = new JSObject();
            err.put("success", false);
            err.put("error", "Invalid UPI URI");
            call.resolve(err);
            return;
        }

        Uri upiUri = Uri.parse(uriStr.trim());
        JSObject ret = new JSObject();

        // 1. Try launching specific requested UPI app package (GPay / PhonePe / Paytm)
        if (targetPackage != null && !targetPackage.trim().isEmpty()) {
            try {
                Intent pkgIntent = new Intent(Intent.ACTION_VIEW, upiUri);
                pkgIntent.setPackage(targetPackage.trim());
                pkgIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(pkgIntent);
                ret.put("success", true);
                ret.put("launched", true);
                ret.put("fallback", false);
                call.resolve(ret);
                return;
            } catch (ActivityNotFoundException | SecurityException ignored) {
                // App not installed or blocked; fall through to generic UPI chooser
            } catch (Exception ignored) {
                // Fall through to generic UPI chooser
            }
        }

        // 2. Safe fallback: generic UPI app chooser
        try {
            Intent genericIntent = new Intent(Intent.ACTION_VIEW, upiUri);
            Intent chooser = Intent.createChooser(genericIntent, "UPI ऐप चुनें (Pay with UPI)");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(chooser);
            ret.put("success", true);
            ret.put("launched", true);
            ret.put("fallback", targetPackage != null && !targetPackage.trim().isEmpty());
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("success", false);
            ret.put("launched", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "No UPI app found");
            call.resolve(ret);
        }
    }
}
