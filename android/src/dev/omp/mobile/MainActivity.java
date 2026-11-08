package dev.omp.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.JsResult;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final String PREFS = "omp-mobile";
    private static final String KEY_URL = "bridge-url";
    private static final String KEY_TOKEN = "bridge-token";
    private static final String KEY_SESSION = "current-session";
    private static final String KEY_NOTIFICATIONS = "notify-enabled";
    private static final String KEY_POLL_MS = "poll-interval-ms";
    private static final String KEY_DND_START = "dnd-start";
    private static final String KEY_DND_END = "dnd-end";
    private static final String BG = "#080a0f";
    private static final String PANEL = "#11161f";
    private static final String BORDER = "#33405a";
    private static final String TEXT = "#e8edf7";
    private static final String MUTED = "#8b97ab";
    private static final String ACCENT = "#7c9cff";
    private static final long SPLASH_MIN_MS = 1800;
    private static final long SPLASH_MAX_MS = 3000;
    private static final int REQUEST_FILE_CHOOSER = 1001;

    public static volatile boolean visible;
    public static volatile long backgroundAt;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private SharedPreferences prefs;
    private View appRoot;
    private WebView appWebView;
    private boolean setupVisible;
    private long pausedAt;
    private View splashOverlay;
    private boolean splashDone;
    private boolean splashPageReady;
    private long splashStart;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (prefs.getString(KEY_TOKEN, "").isEmpty() && !LocalConfig.DEFAULT_TOKEN.isEmpty()) {
            prefs.edit().putString(KEY_TOKEN, LocalConfig.DEFAULT_TOKEN).apply();
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.parseColor(BG));
        getWindow().setNavigationBarColor(Color.parseColor(BG));
        WebView.setWebContentsDebuggingEnabled(true);

        String saved = prefs.getString(KEY_URL, "");
        if (saved.isEmpty() && !LocalConfig.DEFAULT_URL.isEmpty()) {
            saved = LocalConfig.DEFAULT_URL;
            prefs.edit().putString(KEY_URL, saved).apply();
        }
        if (saved.isEmpty()) {
            showSetup(saved);
        } else {
            showWeb(saved);
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable rounded(String fill, String stroke, int radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(Color.parseColor(fill));
        drawable.setCornerRadius(dp(radiusDp));
        if (stroke != null) drawable.setStroke(dp(1), Color.parseColor(stroke));
        return drawable;
    }

    private TextView label(String text, int sizeSp, String color) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(sizeSp);
        view.setTextColor(Color.parseColor(color));
        return view;
    }

    private void showSetup(String current) {
        webView = null;
        setupVisible = true;

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(22), dp(30), dp(22), dp(24));
        content.setBackgroundColor(Color.parseColor(BG));

        TextView title = label("omp mobile", 28, TEXT);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        ImageView brand = new ImageView(this);
        brand.setImageResource(R.drawable.omp_logo);
        brand.setContentDescription("omp");
        content.addView(brand, new LinearLayout.LayoutParams(dp(88), dp(88)));
        content.addView(title);

        TextView intro = label(
            "连接电脑上的 omp bridge。手机通过带域名和受信任证书的 HTTPS 地址访问云端入口，再填入 bridge 的地址。",
            14, MUTED);
        LinearLayout.LayoutParams introParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        introParams.topMargin = dp(10);
        content.addView(intro, introParams);

        TextView urlLabel = label("BRIDGE URL", 11, MUTED);
        LinearLayout.LayoutParams labelParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        labelParams.topMargin = dp(24);
        content.addView(urlLabel, labelParams);

        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://ompmobile.example.cn/");
        input.setText(current);
        input.setTextColor(Color.parseColor(TEXT));
        input.setHintTextColor(Color.parseColor(MUTED));
        input.setBackground(rounded(PANEL, BORDER, 12));
        input.setPadding(dp(12), dp(12), dp(12), dp(12));
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        inputParams.topMargin = dp(7);
        content.addView(input, inputParams);

        Button back = new Button(this);
        back.setText("返回主界面");
        back.setAllCaps(false);
        back.setTextSize(16);
        back.setTextColor(Color.parseColor("#081020"));
        back.setBackground(rounded(ACCENT, ACCENT, 12));
        LinearLayout.LayoutParams backParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(50));
        backParams.topMargin = dp(14);
        back.setOnClickListener(view -> returnToMain(input));
        content.addView(back, backParams);

        Button update = new Button(this);
        update.setText("检查更新");
        update.setAllCaps(false);
        update.setTextSize(15);
        update.setTextColor(Color.parseColor(TEXT));
        update.setBackground(rounded(PANEL, BORDER, 12));
        LinearLayout.LayoutParams updateParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(46));
        updateParams.topMargin = dp(8);
        update.setOnClickListener(view -> {
            String target = normalizeUrl(input.getText().toString());
            if (target == null) {
                Toast.makeText(this, "请先填入有效的 bridge 地址", Toast.LENGTH_SHORT).show();
                return;
            }
            new UpdateChecker(this, target).check(true);
        });
        content.addView(update, updateParams);

        Button keepAlive = new Button(this);
        keepAlive.setText("后台保活设置");
        keepAlive.setAllCaps(false);
        keepAlive.setTextSize(15);
        keepAlive.setTextColor(Color.parseColor(TEXT));
        keepAlive.setBackground(rounded(PANEL, BORDER, 12));
        LinearLayout.LayoutParams keepAliveParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(46));
        keepAliveParams.topMargin = dp(8);
        keepAlive.setOnClickListener(view -> requestBackgroundKeepAlive());
        content.addView(keepAlive, keepAliveParams);

        TextView note = label(
            "公网入口只放在云端 Nginx 的 443，由 frp 转发。bridge 应只监听 127.0.0.1，不要把 8787 映射到公网。\n\n进入后可在右上角设置中重新配置连接。",
            12, MUTED);
        LinearLayout.LayoutParams noteParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        noteParams.topMargin = dp(16);
        content.addView(note, noteParams);

        String version = "?";
        try {
            version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception ignored) {
        }
        boolean batteryExempt = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
            batteryExempt = power != null && power.isIgnoringBatteryOptimizations(getPackageName());
        }
        TextView status = label(
            "版本 " + version
                + " · 后台连接 " + (ConnectionService.running ? "已启用" : "未启用")
                + " · 电池优化 " + (batteryExempt ? "已关闭" : "仍开启"),
            11, MUTED);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        statusParams.topMargin = dp(10);
        statusParams.bottomMargin = dp(20);
        content.addView(status, statusParams);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor(BG));
        scroll.addView(content);
        setContentView(scroll);
    }

    private void returnToMain(EditText input) {
        String normalized = normalizeUrl(input.getText() == null ? "" : input.getText().toString());
        if (normalized == null) {
            Toast.makeText(this, "请输入有效的 http:// 或 https:// 地址", Toast.LENGTH_SHORT).show();
            return;
        }
        String saved = prefs.getString(KEY_URL, "");
        prefs.edit().putString(KEY_URL, normalized).apply();
        setupVisible = false;
        if (normalized.equals(saved) && appRoot != null) {
            webView = appWebView;
            setContentView(appRoot);
            return;
        }
        showWeb(normalized);
    }

    private void restoreApp() {
        if (appRoot != null) {
            setupVisible = false;
            webView = appWebView;
            setContentView(appRoot);
            return;
        }
        String saved = prefs.getString(KEY_URL, "");
        if (!saved.isEmpty()) {
            setupVisible = false;
            showWeb(saved);
        }
    }

    private String normalizeUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return null;
        if (!value.contains("://")) value = "http://" + value;
        try {
            URI uri = URI.create(value);
            String scheme = uri.getScheme();
            if (scheme == null || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) return null;
            if (uri.getHost() == null || uri.getHost().isEmpty()) return null;
            return value;
        } catch (IllegalArgumentException error) {
            return null;
        }
    }

    private void showWeb(String url) {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor(BG));

        WebView view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        String appVersion = "";
        int appVersionCode = 0;
        try {
            android.content.pm.PackageInfo info = getPackageManager()
                .getPackageInfo(getPackageName(), 0);
            appVersion = info.versionName == null ? "" : info.versionName;
            appVersionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? (int) info.getLongVersionCode()
                : info.versionCode;
        } catch (Exception ignored) {
        }
        if (!appVersion.isEmpty()) {
            settings.setUserAgentString(
                settings.getUserAgentString() + " omp-mobile/" + appVersion
            );
        }
        if (prefs.getInt("webview-cache-version", -1) != appVersionCode) {
            view.clearCache(true);
            prefs.edit().putInt("webview-cache-version", appVersionCode).apply();
        }
        view.addJavascriptInterface(new TokenBridge(), "OmpNative");

        view.setWebViewClient(new SplashWebViewClient(() -> {
            splashPageReady = true;
            maybeDismissSplash();
        }));
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsConfirm(WebView web, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton("确定", (dialog, which) -> result.confirm())
                    .setNegativeButton("取消", (dialog, which) -> result.cancel())
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
                return true;
            }

            @Override
            public boolean onShowFileChooser(
                WebView web,
                ValueCallback<Uri[]> callback,
                WebChromeClient.FileChooserParams params
            ) {
                if (callback == null) return false;
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                intent.putExtra(
                    Intent.EXTRA_MIME_TYPES,
                    new String[]{"image/jpeg", "image/png", "image/webp"}
                );
                try {
                    startActivityForResult(
                        Intent.createChooser(intent, "选择图片"),
                        REQUEST_FILE_CHOOSER
                    );
                } catch (Exception error) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });
        root.addView(view, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView = view;
        appRoot = root;
        appWebView = view;
        setupVisible = false;
        setContentView(root);
        wireKeyboardInset(root, view);
        showSplash(root, view);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            view.post(() ->
                view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false));
        }
        view.loadUrl(withAppVersion(url));
        view.postDelayed(() -> maybeCheckForUpdate(url), 4500);
        view.postDelayed(() -> captureToken(view, 0), 800);
        startConnectionService();
        requestNotificationPermission();
        view.postDelayed(() -> injectTokenWhenReady(view, 0), 500);
        if (!prefs.getBoolean("hint-shown", false)) {
            Toast.makeText(this, "提示：右上角齿轮可修改连接", Toast.LENGTH_LONG).show();
            prefs.edit().putBoolean("hint-shown", true).apply();
        }
    }

    // Android 15 对 targetSdk 35 强制全面屏，窗口不再因输入法而缩小。
    // 这里按 IME inset 缩小 WebView，页面视口随之变矮，输入框抬到输入法上方。
    private void wireKeyboardInset(FrameLayout root, WebView view) {
        root.setOnApplyWindowInsetsListener((target, insets) -> {
            target.post(() -> applyKeyboardInset(root, view, insets));
            return insets;
        });
        root.getViewTreeObserver().addOnGlobalLayoutListener(
            () -> applyKeyboardInset(root, view, null));
        root.requestApplyInsets();
    }

    private void applyKeyboardInset(FrameLayout root, WebView view, WindowInsets source) {
        if (view.getParent() != root) return;
        int keyboard = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            WindowInsets insets = source != null ? source : root.getRootWindowInsets();
            if (insets != null) {
                keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
            }
            if (keyboard == 0) {
                // 部分 WebView 不上报 IME inset，按窗口可见区域兜底。
                Rect visible = new Rect();
                root.getWindowVisibleDisplayFrame(visible);
                int[] origin = new int[2];
                root.getLocationOnScreen(origin);
                int covered = origin[1] + root.getHeight() - visible.bottom;
                if (covered > dp(100)) keyboard = covered;
            }
        }
        setWebViewBottomMargin(view, keyboard);
    }

    private void setWebViewBottomMargin(WebView view, int margin) {
        ViewGroup.LayoutParams params = view.getLayoutParams();
        if (!(params instanceof FrameLayout.LayoutParams)) return;
        FrameLayout.LayoutParams frameParams = (FrameLayout.LayoutParams) params;
        if (frameParams.bottomMargin == margin) return;
        frameParams.bottomMargin = margin;
        view.setLayoutParams(frameParams);
    }

    private String withAppVersion(String url) {
        try {
            String version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            if (version == null || version.isEmpty()) return url;
            int hash = url.indexOf('#');
            String base = hash >= 0 ? url.substring(0, hash) : url;
            String suffix = hash >= 0 ? url.substring(hash) : "";
            String separator = base.contains("?") ? "&" : "?";
            return base + separator + "app=" + Uri.encode(version) + suffix;
        } catch (Exception ignored) {
            return url;
        }
    }

    private void maybeCheckForUpdate(String baseUrl) {
        if (baseUrl == null || baseUrl.isEmpty()) return;
        if (isFinishing() || isDestroyed()) return;
        new UpdateChecker(this, baseUrl).check();
    }

    private void showSplash(FrameLayout root, WebView view) {
        if (splashOverlay != null && splashOverlay.getParent() instanceof ViewGroup) {
            ((ViewGroup) splashOverlay.getParent()).removeView(splashOverlay);
        }
        splashDone = false;
        splashPageReady = false;
        splashStart = SystemClock.elapsedRealtime();

        FrameLayout splash = new FrameLayout(this);
        GradientDrawable background = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { Color.parseColor("#111b2e"), Color.parseColor(BG) }
        );
        splash.setBackground(background);
        splash.setClickable(true);

        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER_HORIZONTAL);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.omp_logo);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        center.addView(logo, new LinearLayout.LayoutParams(dp(96), dp(96)));

        TextView wordmark = label("omp mobile", 24, TEXT);
        wordmark.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        wordmark.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams wordmarkParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        wordmarkParams.topMargin = dp(18);
        center.addView(wordmark, wordmarkParams);

        splash.addView(center, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        ));

        FrameLayout progressWrap = new FrameLayout(this);
        View track = new View(this);
        track.setBackgroundColor(Color.parseColor(BORDER));
        View progress = new View(this);
        progress.setBackgroundColor(Color.parseColor(ACCENT));
        progress.setPivotX(0f);
        progressWrap.addView(track, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        progressWrap.addView(progress, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
            dp(96), dp(2), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        progressParams.bottomMargin = dp(72);
        splash.addView(progressWrap, progressParams);
        progress.setScaleX(0f);
        progress.animate().scaleX(1f).setDuration(SPLASH_MIN_MS).start();

        root.addView(splash, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        splashOverlay = splash;
        view.postDelayed(this::maybeDismissSplash, SPLASH_MIN_MS);
        view.postDelayed(this::dismissSplash, SPLASH_MAX_MS);
    }

    private void maybeDismissSplash() {
        if (splashOverlay == null || splashDone) return;
        long elapsed = SystemClock.elapsedRealtime() - splashStart;
        if (!splashPageReady && elapsed < SPLASH_MAX_MS) return;
        if (elapsed < SPLASH_MIN_MS) {
            splashOverlay.postDelayed(this::maybeDismissSplash, SPLASH_MIN_MS - elapsed);
            return;
        }
        dismissSplash();
    }

    private void dismissSplash() {
        if (splashOverlay == null || splashDone) return;
        splashDone = true;
        final View overlay = splashOverlay;
        overlay.animate()
            .alpha(0f)
            .setDuration(220)
            .withEndAction(() -> {
                if (overlay.getParent() instanceof ViewGroup) {
                    ((ViewGroup) overlay.getParent()).removeView(overlay);
                }
                if (splashOverlay == overlay) splashOverlay = null;
            })
            .start();
    }

    private void injectTokenWhenReady(WebView view, int attempt) {
        String token = !LocalConfig.DEFAULT_TOKEN.isEmpty()
            ? LocalConfig.DEFAULT_TOKEN
            : prefs.getString(KEY_TOKEN, "");
        if (token.isEmpty()) return;
        String current = view.getUrl();
        if (view.getProgress() >= 100 && current != null && current.startsWith("https://")
            && sameOrigin(current, prefs.getString(KEY_URL, ""))) {
            final String saved = token;
            view.evaluateJavascript(
                "(function(){try{return localStorage.getItem('omp-mobile.token')||''}catch(e){return ''}})()",
                value -> {
                    if (saved.equals(jsString(value))) return;
                    view.evaluateJavascript(
                        "localStorage.setItem('omp-mobile.token', " + JSONObject.quote(saved) + ");",
                        null
                    );
                    view.postDelayed(() -> view.reload(), 250);
                }
            );
            return;
        }
        if (attempt < 40) {
            view.postDelayed(() -> injectTokenWhenReady(view, attempt + 1), 300);
        }
    }

    private void startConnectionService() {
        Intent service = new Intent(this, ConnectionService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(service);
        } else {
            startService(service);
        }
    }

    private void captureToken(WebView view, int attempt) {
        if (view != webView) return;
        view.evaluateJavascript(
            "(function(){try{return localStorage.getItem('omp-mobile.token')||''}catch(e){return ''}})()",
            value -> {
                String token = jsString(value);
                if (!token.isEmpty()) {
                    prefs.edit().putString(KEY_TOKEN, token).apply();
                    return;
                }
                if (attempt < 20) view.postDelayed(() -> captureToken(view, attempt + 1), 1000);
            }
        );
    }

    private static String jsString(String value) {
        if (value == null || "null".equals(value)) return "";
        try {
            return new JSONArray("[" + value + "]").getString(0).trim();
        } catch (Exception error) {
            return "";
        }
    }

    private static boolean sameOrigin(String left, String right) {
        try {
            URI a = URI.create(left);
            URI b = URI.create(right);
            if (a.getScheme() == null || b.getScheme() == null) return false;
            if (!a.getScheme().equalsIgnoreCase(b.getScheme())) return false;
            if (a.getHost() == null || b.getHost() == null) return false;
            if (!a.getHost().equalsIgnoreCase(b.getHost())) return false;
            return defaultPort(a) == defaultPort(b);
        } catch (IllegalArgumentException error) {
            return false;
        }
    }

    private static int defaultPort(URI uri) {
        if (uri.getPort() != -1) return uri.getPort();
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }

    private final class TokenBridge {
        @JavascriptInterface
        public void setToken(String token) {
            prefs.edit().putString(KEY_TOKEN, token == null ? "" : token.trim()).apply();
        }

        @JavascriptInterface
        public void setSession(String name) {
            prefs.edit().putString(KEY_SESSION, name == null ? "" : name.trim()).apply();
        }

        @JavascriptInterface
        public void openSetup() {
            runOnUiThread(() -> showSetup(prefs.getString(KEY_URL, "")));
        }

        @JavascriptInterface
        public String getConfig() {
            JSONObject json = new JSONObject();
            try {
                json.put("url", prefs.getString(KEY_URL, ""));
                json.put("notifications", prefs.getBoolean(KEY_NOTIFICATIONS, true));
                json.put("pollIntervalMs", prefs.getInt(KEY_POLL_MS, 2000));
                json.put("dndStart", prefs.getInt(KEY_DND_START, -1));
                json.put("dndEnd", prefs.getInt(KEY_DND_END, -1));
            } catch (Exception ignored) {
                // Missing prefs fall back to the defaults above.
            }
            return json.toString();
        }

        @JavascriptInterface
        public void setUrl(String url) {
            final String normalized = normalizeUrl(url);
            if (normalized == null) return;
            prefs.edit().putString(KEY_URL, normalized).apply();
            runOnUiThread(() -> showWeb(normalized));
        }

        @JavascriptInterface
        public void setNotificationsEnabled(boolean enabled) {
            prefs.edit().putBoolean(KEY_NOTIFICATIONS, enabled).apply();
            if (enabled) runOnUiThread(MainActivity.this::requestNotificationPermission);
        }

        @JavascriptInterface
        public void setPollIntervalMs(int value) {
            int clamped = Math.max(1000, Math.min(60_000, value));
            prefs.edit().putInt(KEY_POLL_MS, clamped).apply();
        }

        @JavascriptInterface
        public void setDnd(int startMinutes, int endMinutes) {
            boolean valid = startMinutes >= 0 && startMinutes < 24 * 60
                && endMinutes >= 0 && endMinutes < 24 * 60;
            prefs.edit()
                .putInt(KEY_DND_START, valid ? startMinutes : -1)
                .putInt(KEY_DND_END, valid ? endMinutes : -1)
                .apply();
        }

        @JavascriptInterface
        public void testConnection(String url, String token) {
            final String rawUrl = url;
            final String bearer = token == null ? "" : token.trim();
            new Thread(() -> {
                JSONObject result = new JSONObject();
                HttpURLConnection connection = null;
                try {
                    String normalized = normalizeUrl(rawUrl);
                    if (normalized == null) throw new IllegalArgumentException("地址无效");
                    String base = normalized.endsWith("/") ? normalized : normalized + "/";
                    connection = (HttpURLConnection) new URL(base + "api/health").openConnection();
                    connection.setConnectTimeout(8000);
                    connection.setReadTimeout(8000);
                    connection.setRequestProperty("Authorization", "Bearer " + bearer);
                    connection.setRequestProperty("Accept", "application/json");
                    connection.setRequestProperty("User-Agent", "omp-mobile-test");
                    int code = connection.getResponseCode();
                    if (code == HttpURLConnection.HTTP_OK) {
                        JSONObject body = new JSONObject(readString(connection.getInputStream()));
                        result.put("ok", true);
                        result.put("status", code);
                        result.put("version", body.optString("version", ""));
                    } else {
                        result.put("ok", false);
                        result.put("error", code == HttpURLConnection.HTTP_UNAUTHORIZED
                            ? "令牌无效"
                            : "HTTP " + code);
                    }
                } catch (Exception error) {
                    try {
                        result.put("ok", false);
                        result.put("error", error.getMessage() == null ? "连接失败" : error.getMessage());
                    } catch (Exception ignored) {
                        // JSONObject never rejects string values.
                    }
                } finally {
                    if (connection != null) connection.disconnect();
                }
                final String payload = result.toString();
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript(
                            "window.ompNativeConnectionTest && window.ompNativeConnectionTest("
                                + JSONObject.quote(payload) + ")",
                            null
                        );
                    }
                });
            }, "omp-connection-test").start();
        }
    }

    private static String readString(InputStream input) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 0x0f12);
        }
    }

    private void requestBackgroundKeepAlive() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager manager = (PowerManager) getSystemService(POWER_SERVICE);
            if (manager != null && !manager.isIgnoringBatteryOptimizations(getPackageName())) {
                Intent request = new Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getPackageName())
                );
                startActivity(request);
                return;
            }
        }
        Intent details = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getPackageName())
        );
        startActivity(details);
        Toast.makeText(
            this,
            "ColorOS/OPPO 还需允许后台运行，并关闭耗电限制",
            Toast.LENGTH_LONG
        ).show();
    }

    @Override
    public void onBackPressed() {
        if (setupVisible) {
            restoreApp();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        // Keep the WebView running while the app is in the background.
        // The foreground ConnectionService keeps the process/network alive.
        visible = false;
        backgroundAt = System.currentTimeMillis();
        pausedAt = SystemClock.elapsedRealtime();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        if (webView == null) return;
        webView.onResume();
        if (pausedAt != 0) {
            long elapsed = SystemClock.elapsedRealtime() - pausedAt;
            pausedAt = 0;
            if (elapsed > 1500) {
                String script =
                    "(function(elapsed){"
                        + "if(window.ompMobileOnResume){window.ompMobileOnResume(elapsed);return;}"
                        + "var frame=document.getElementById('chat-frame');"
                        + "var overlay=document.getElementById('chat-overlay');"
                        + "if(!frame||!overlay||overlay.classList.contains('hidden'))return;"
                        + "try{"
                        + "var url=new URL(frame.src);"
                        + "url.searchParams.set('_reconnect',String(Date.now()));"
                        + "var loading=document.getElementById('chat-loading');"
                        + "if(loading)loading.classList.remove('hidden');"
                        + "frame.src=url.toString();"
                        + "}catch(error){}"
                        + "})(" + elapsed + ")";
                webView.evaluateJavascript(script, null);
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_FILE_CHOOSER) {
            if (filePathCallback != null) {
                Uri[] result = null;
                if (resultCode == RESULT_OK && data != null) {
                    ClipData clipData = data.getClipData();
                    if (clipData != null) {
                        result = new Uri[clipData.getItemCount()];
                        for (int index = 0; index < clipData.getItemCount(); index += 1) {
                            result[index] = clipData.getItemAt(index).getUri();
                        }
                    } else if (data.getData() != null) {
                        result = new Uri[]{data.getData()};
                    }
                }
                filePathCallback.onReceiveValue(result);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        visible = false;
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
