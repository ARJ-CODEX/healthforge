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
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintJob;
import android.print.PrintManager;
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

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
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
    private boolean printPending;
    private Handler printHandler;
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
                        final String outcome = writeSave(target, text);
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

    /* Write without destroying a previous file: the picker may target
       an existing document and "wt" truncates it immediately. Read the
       existing bytes first (bounded); if they cannot be preserved,
       refuse before truncating. On write failure restore the original
       and report "failed-restored", or "failed-damaged" if even the
       restore failed. A brand-new partial file is deleted ("failed"). */
    private String writeSave(Uri target, String text) {
        byte[] previous = null;
        try (InputStream in = getContentResolver().openInputStream(target)) {
            if (in != null) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[65536];
                int n;
                while ((n = in.read(chunk)) > 0) {
                    if (buf.size() + n > MAX_SAVE_CHARS * 4) return "failed";
                    buf.write(chunk, 0, n);
                }
                previous = buf.toByteArray();
            }
        } catch (Exception e) {
            return "failed"; /* cannot preserve existing file: do not truncate */
        }
        boolean existed = previous != null && previous.length > 0;
        try (OutputStream out = getContentResolver()
                .openOutputStream(target, "wt")) {
            if (out == null) throw new java.io.IOException("no stream");
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.flush();
            return "saved";
        } catch (Exception e) {
            if (!existed) { deletePartial(target); return "failed"; }
            try (OutputStream out = getContentResolver()
                    .openOutputStream(target, "wt")) {
                if (out == null) throw new java.io.IOException("no stream");
                out.write(previous);
                out.flush();
                return "failed-restored";
            } catch (Exception e2) {
                return "failed-damaged";
            }
        }
    }

    /* Outcome codes reported to the page: "saved" | "cancelled" |
       "failed" | "failed-restored" | "failed-damaged" | "too-large".
       A write failure is never "cancelled" or "nothing saved". */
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
        printPending = false;
        if (printHandler != null) {
            printHandler.removeCallbacksAndMessages(null);
            printHandler = null;
        }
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

    private void notifyPrint(String outcome) {
        if (web != null) {
            web.evaluateJavascript(
                    "window.__healthforgePrint && window.__healthforgePrint('"
                            + outcome + "')", null);
        }
    }

    /* The print adapter renders the WebView lazily while the system
       preview is open, so the page must keep the print-only report in
       place until the job ends. Poll (1s, UI thread) until terminal,
       then tell the page to clear it. Stops on destroy. */
    private void watchPrintJob(final PrintJob job) {
        if (printHandler == null)
            printHandler = new Handler(Looper.getMainLooper());
        printHandler.postDelayed(new Runnable() {
            @Override public void run() {
                if (web == null || isDestroyed()) {
                    printPending = false;
                    return;
                }
                boolean terminal;
                try {
                    terminal = job.isCompleted() || job.isCancelled()
                            || job.isFailed();
                } catch (Exception e) {
                    terminal = true;
                }
                if (terminal) {
                    printPending = false;
                    notifyPrint("done");
                } else {
                    printHandler.postDelayed(this, 1000);
                }
            }
        }, 1000);
    }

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
                    /* Use the caller's MIME (JSON backup, CSV, HTML
                       report), allowlisted; never force JSON. */
                    String safeMime = ("text/csv".equals(mime)
                            || "text/html".equals(mime)
                            || "application/json".equals(mime))
                            ? mime : "application/octet-stream";
                    intent.setType(safeMime);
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

        /* User-initiated clinician report printing. The page fills a
           print-only report area first; the system print screen lets
           the user print or save a PDF. Nothing is sent anywhere by
           the app itself.
           ASYNC by design (fresh7 N1): a @JavascriptInterface call
           blocks the page's JS until it returns, so the old version
           froze the UI while it latch-waited up to 10s for the UI
           thread -- and on timeout it reported failure even though
           the queued UI runnable could still open the print screen
           afterwards (freeze-and-lie). Now the bridge returns at
           once and the real outcome is reported back through
           window.__healthforgePrint('started'|'failed'|'done'):
           'started' only after PrintManager accepted the job,
           'failed' when it could not, and 'done' once the job is
           terminal so the page can clear the print-only report. */
        @JavascriptInterface
        public void printReport(final String jobName) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (printPending) { notifyPrint("failed"); return; }
                    printPending = true;
                    try {
                        if (web == null) throw new IllegalStateException("no web");
                        PrintManager pm = (PrintManager)
                            getSystemService(PRINT_SERVICE);
                        if (pm == null) throw new IllegalStateException("no pm");
                        String name = (jobName == null || jobName.isEmpty())
                            ? "HealthForge report" : jobName;
                        PrintDocumentAdapter adapter =
                            web.createPrintDocumentAdapter(name);
                        if (adapter == null)
                            throw new IllegalStateException("no adapter");
                        PrintJob job = pm.print(name, adapter,
                            new PrintAttributes.Builder().build());
                        if (job == null)
                            throw new IllegalStateException("no job");
                        notifyPrint("started");
                        watchPrintJob(job);
                    } catch (Exception e) {
                        printPending = false;
                        notifyPrint("failed");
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
