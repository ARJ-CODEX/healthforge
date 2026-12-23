package com.arj.healthforge;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * HealthForge Android shell by A.R.J.
 *
 * Private, local-only health tracking: no internet permission, no native
 * network bridge. The only native bridges are (1) saving a backup file the
 * user explicitly requested, through the system document picker — Android
 * WebView has no handler for blob downloads, so an in-page download link
 * would silently do nothing — and (2) posting a medication-due
 * notification while the app is open, when the user enabled it and granted
 * permission. Background alarms are not promised.
 *
 * Hardened shell (2026-12-16 lessons): predictive back, WebView lifecycle
 * teardown, file-chooser callback closed exactly once, state-restore
 * fallback, runtime-only assets, executor shut down on destroy so no
 * worker outlives the app.
 */
public class MainActivity extends Activity {
    private static final int REQ_OPEN = 42;
    private static final int REQ_SAVE = 43;
    private static final int REQ_NOTIFY = 44;
    private static final String CHANNEL_ID = "medication-due";
    /* Unified with core.js LIMITS: export/import/save all cap at
       16,000,000 (bytes in JS, chars here as an upper bound). */
    private static final int MAX_SAVE_CHARS = 16_000_000;

    private WebView web;
    private ValueCallback<Uri[]> fileCb;
    private OnBackInvokedCallback backCb;
    private ExecutorService executor;
    private String pendingSaveText;
    private int notifySeq = 1000;

    private void closeFileCb(Uri[] value) {
        if (fileCb != null) {
            ValueCallback<Uri[]> cb = fileCb;
            fileCb = null;
            cb.onReceiveValue(value);
        }
    }

    private boolean backPending;

    /* Back law (2026-12-17): ask the page first. It shows Stay/Exit at
       the root and Discard/Keep editing for a dirty form, and only
       returns "back" for an ordinary internal history step. If the page
       cannot answer, never exit silently: confirm natively. */
    private void handleBack() {
        if (web == null) { finish(); return; }
        if (backPending) return;
        backPending = true;
        web.evaluateJavascript(
            "window.__arjBack ? window.__arjBack() : null",
            new ValueCallback<String>() {
                @Override public void onReceiveValue(String value) {
                    backPending = false;
                    if (web == null) return;
                    if ("\"handled\"".equals(value)) return;
                    if (web.canGoBack()) { web.goBack(); return; }
                    if ("\"back\"".equals(value)) {
                        web.evaluateJavascript(
                            "window.__arjRootExit && window.__arjRootExit()", null);
                    } else {
                        showExitDialog();
                    }
                }
            });
    }

    private void showExitDialog() {
        new AlertDialog.Builder(this)
            .setTitle("Exit HealthForge?")
            .setMessage("Exit HealthForge?")
            .setNegativeButton("Stay", null)
            .setPositiveButton("Exit", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int w) { finish(); }
            })
            .show();
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        /* Health data: keep it out of screenshots, screen recording and
           the recents thumbnail. */
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE,
                WindowManager.LayoutParams.FLAG_SECURE);
        executor = Executors.newSingleThreadExecutor();
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(11, 11, 15));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        /* No file:// access beyond the bundled android_asset pages
           (assets stay reachable with allowFileAccess off). Content
           access stays on only because the import file picker hands
           the page a content:// file to read. */
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        web.addJavascriptInterface(new NativeBridge(), "HealthForgeNative");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (u.startsWith("file:///android_asset/")) return false;
                if (u.startsWith("https://")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u))); }
                    catch (Exception e) { /* no handler; stay in app */ }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb,
                                                       FileChooserParams p) {
                closeFileCb(null);
                fileCb = cb;
                try {
                    startActivityForResult(p.createIntent(), REQ_OPEN);
                } catch (Exception e) {
                    closeFileCb(null);
                    return false;
                }
                return true;
            }
        });
        setContentView(web);
        if (Build.VERSION.SDK_INT >= 33) {
            backCb = new OnBackInvokedCallback() {
                @Override public void onBackInvoked() { handleBack(); }
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCb);
        }
        WebBackForwardList restored = (b != null) ? web.restoreState(b) : null;
        if (restored == null || web.getUrl() == null) {
            web.loadUrl("file:///android_asset/index.html");
        }
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_OPEN) {
            closeFileCb(WebChromeClient.FileChooserParams.parseResult(res, data));
        } else if (req == REQ_SAVE) {
            final String text = pendingSaveText;
            pendingSaveText = null;
            Uri uri = (res == RESULT_OK && data != null) ? data.getData() : null;
            if (uri == null) {
                /* Distinguish the user backing out of the picker from a
                   real failure: only the former is "cancelled". */
                notifySaved(res == RESULT_CANCELED ? "cancelled" : "failed");
                return;
            }
            if (text == null || executor == null) {
                notifySaved("failed");
                return;
            }
            final Uri target = uri;
            try {
                executor.execute(new Runnable() {
                    @Override public void run() {
                        boolean ok = false;
                        try (OutputStream out = getContentResolver()
                                .openOutputStream(target, "wt")) {
                            if (out != null) {
                                out.write(text.getBytes(StandardCharsets.UTF_8));
                                out.flush();
                                ok = true;
                            }
                        } catch (Exception e) {
                            ok = false;
                        }
                        if (!ok) deletePartial(target);
                        final String outcome = ok ? "saved" : "failed";
                        runOnUiThread(new Runnable() {
                            @Override public void run() { notifySaved(outcome); }
                        });
                    }
                });
            } catch (Exception e) {
                notifySaved("failed");
            }
        }
    }

    /* Outcome codes reported to the page: "saved" | "cancelled" |
       "failed" | "too-large". A write failure is never "cancelled". */
    private void notifySaved(String outcome) {
        if (web != null) {
            web.evaluateJavascript(
                    "window.__healthforgeSaved && window.__healthforgeSaved('"
                            + outcome + "')", null);
        }
    }

    /* A failed write must not leave a truncated backup behind that
       looks like a real one. Best effort: some providers refuse. */
    private void deletePartial(Uri uri) {
        try {
            if (DocumentsContract.isDocumentUri(this, uri)) {
                DocumentsContract.deleteDocument(getContentResolver(), uri);
            } else {
                getContentResolver().delete(uri, null, null);
            }
        } catch (Exception e) { /* provider refused; nothing more to do */ }
    }

    @Override public void onRequestPermissionsResult(int req,
            String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(req, permissions, grantResults);
        if (req != REQ_NOTIFY) return;
        boolean granted = grantResults.length > 0 &&
                grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (web != null) {
            web.evaluateJavascript(
                    "window.__healthforgeNotifyPermission && "
                            + "window.__healthforgeNotifyPermission('"
                            + (granted ? "granted" : "denied") + "')", null);
        }
    }

    @Override public boolean onKeyDown(int code, KeyEvent e) {
        if (code == KeyEvent.KEYCODE_BACK && Build.VERSION.SDK_INT < 33) {
            handleBack();
            return true;
        }
        return super.onKeyDown(code, e);
    }

    @Override protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        if (web != null) web.saveState(b);
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override protected void onDestroy() {
        closeFileCb(null);
        pendingSaveText = null;
        if (backCb != null && Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCb);
            backCb = null;
        }
        if (executor != null) { executor.shutdownNow(); executor = null; }
        if (web != null) {
            ViewGroup parent = (ViewGroup) web.getParent();
            if (parent != null) parent.removeView(web);
            web.stopLoading();
            web.removeJavascriptInterface("HealthForgeNative");
            web.setWebChromeClient(null);
            web.setWebViewClient(null);
            web.clearHistory();
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private int smallIcon() {
        int id = getResources().getIdentifier(
                "ic_launcher", "mipmap", getPackageName());
        return id != 0 ? id : android.R.drawable.ic_dialog_info;
    }

    /* ------------- Native bridges (user-initiated actions only) ------------- */

    public class NativeBridge {
        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(new Runnable() {
                @Override public void run() { finish(); }
            });
        }
        @JavascriptInterface
        public void saveText(final String name, final String mime, final String text) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    /* Busy guard: a second save must never overwrite the
                       pending text of the save whose picker is open. It
                       is dropped silently here because reporting an
                       outcome would settle the FIRST save in the page;
                       core.js already returns "busy" to the second
                       caller before it reaches this bridge. */
                    if (pendingSaveText != null) return;
                    if (text == null) {
                        notifySaved("failed");
                        return;
                    }
                    if (text.length() > MAX_SAVE_CHARS) {
                        notifySaved("too-large");
                        return;
                    }
                    pendingSaveText = text;
                    String safeName = (name == null || name.isEmpty())
                            ? "healthforge-backup.json"
                            : name.replaceAll("[^A-Za-z0-9._-]", "_");
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/json");
                    intent.putExtra(Intent.EXTRA_TITLE, safeName);
                    try {
                        startActivityForResult(intent, REQ_SAVE);
                    } catch (Exception e) {
                        pendingSaveText = null;
                        notifySaved("failed");
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean notificationsGranted() {
            return Build.VERSION.SDK_INT < 33 ||
                    checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                            == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestNotifications() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (Build.VERSION.SDK_INT >= 33 &&
                            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                                    != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(
                                new String[]{Manifest.permission.POST_NOTIFICATIONS},
                                REQ_NOTIFY);
                    } else if (web != null) {
                        /* Already allowed: still report the outcome so the
                           page state reflects reality. */
                        web.evaluateJavascript(
                                "window.__healthforgeNotifyPermission && "
                                        + "window.__healthforgeNotifyPermission('granted')",
                                null);
                    }
                }
            });
        }

        @JavascriptInterface
        public void notify(final String title, final String body) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (Build.VERSION.SDK_INT >= 33 &&
                            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                                    != PackageManager.PERMISSION_GRANTED) {
                        return; /* in-app due badge remains the source of truth */
                    }
                    NotificationManager nm = (NotificationManager)
                            getSystemService(NOTIFICATION_SERVICE);
                    if (nm == null) return;
                    Notification.Builder builder;
                    if (Build.VERSION.SDK_INT >= 26) {
                        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                            nm.createNotificationChannel(new NotificationChannel(
                                    CHANNEL_ID, "Medication due",
                                    NotificationManager.IMPORTANCE_DEFAULT));
                        }
                        builder = new Notification.Builder(MainActivity.this, CHANNEL_ID);
                    } else {
                        builder = new Notification.Builder(MainActivity.this);
                    }
                    /* Tapping opens the app (singleTask activity, so no
                       duplicate instance). The medication name/dose is
                       private: lock-screen / public version is generic. */
                    Intent open = new Intent(MainActivity.this, MainActivity.class);
                    open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                    PendingIntent contentIntent = PendingIntent.getActivity(
                            MainActivity.this, 0, open,
                            PendingIntent.FLAG_UPDATE_CURRENT
                                    | PendingIntent.FLAG_IMMUTABLE);
                    Notification.Builder publicBuilder;
                    if (Build.VERSION.SDK_INT >= 26) {
                        publicBuilder = new Notification.Builder(
                                MainActivity.this, CHANNEL_ID);
                    } else {
                        publicBuilder = new Notification.Builder(MainActivity.this);
                    }
                    Notification publicVersion = publicBuilder
                            .setSmallIcon(smallIcon())
                            .setContentTitle("HealthForge")
                            .setContentText("Medication due")
                            .build();
                    Notification n = builder
                            .setSmallIcon(smallIcon())
                            .setContentTitle(title == null ? "HealthForge" : title)
                            .setContentText(body == null ? "" : body)
                            .setContentIntent(contentIntent)
                            .setVisibility(Notification.VISIBILITY_PRIVATE)
                            .setPublicVersion(publicVersion)
                            .setAutoCancel(true)
                            .build();
                    nm.notify(notifySeq++, n);
                }
            });
        }
    }
}
