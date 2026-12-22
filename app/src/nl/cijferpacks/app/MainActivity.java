package nl.cijferpacks.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;

public class MainActivity extends Activity {
    static final String PORTAL_HOST = "leerlingen.ichthuscollege.nl";
    static final String START_URL = "https://" + PORTAL_HOST + "/portaal/mijn_info/cijfers_en_examendossier";

    WebView web;
    WebView zermeloWeb; // los venster voor inloggen bij Zermelo via je schoolaccount
    android.widget.FrameLayout root;
    String appJs;
    android.view.View cover; // opstartscherm-laag bovenop de app, tot de app de eerste keer klaar is

    /* de app (of een inlogpagina) laten zien. De eerste keer vervaagt de opstartlaag; de WebView krijgt eerst twee beelden
       om zich te tekenen onder die laag, zodat het overvloeien zelf soepel blijft */
    void reveal(boolean fade) {
        if (web == null) return;
        web.animate().cancel();
        web.setAlpha(1f);
        android.view.View c = cover;
        if (c == null) return;
        cover = null;
        if (!fade) { removeView(c); return; }
        /* het opstartscherm vervaagt en de app komt eronder tevoorschijn. Pas beginnen als de app echt getekend
           klaarstaat onder het logo (anders zie je even een leeg scherm, of hapert het begin omdat het eerste beeld van
           de app tegelijk gemaakt wordt). Uiterlijk na 300 ms gaat hij toch, zodat het opstarten altijd kort blijft */
        final boolean[] gestart = { false };
        Runnable go = () -> {
            if (gestart[0]) return;
            gestart[0] = true;
            /* withLayer: het vervagen gebeurt op de grafische chip, dus het blijft soepel als de app nog druk is */
            c.animate().alpha(0f).setDuration(280).setInterpolator(new android.view.animation.DecelerateInterpolator())
                    .withLayer().withEndAction(() -> removeView(c)).start();
        };
        try {
            web.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                @Override public void onComplete(long id) { c.postDelayed(go, 34); }
            });
        } catch (Throwable t) { c.postDelayed(go, 50); }
        c.postDelayed(go, 300);
    }

    static void removeView(android.view.View v) {
        if (v.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) v.getParent()).removeView(v);
    }
    boolean injected;
    volatile long lastGradesSeen;
    volatile boolean shellMode;
    volatile String currentUrl;

    @Override
    protected void onCreate(Bundle state) {
        /* gedeelde plaatjes van "Overzicht als plaatje" niet langer bewaren dan nodig */
        try { ImageProvider.cleanup(this, 10 * 60 * 1000L); } catch (Throwable ignored) { }
        // zwart thema gekozen: meteen het donkere thema (en opstartscherm), zodat er bij het openen niks wit flitst
        if ("dark".equals(GradeChecker.prefs(this).getString("ui_theme", "light"))) setTheme(R.style.AppTheme_Dark);
        getTheme().applyStyle(accentStyle(GradeChecker.prefs(this).getString("ui_accent", "#3ddc97")), true);
        super.onCreate(state);
        // Android 12+: het opstartscherm van het systeem meteen weghalen in plaats van uit te laten faden. Daaronder staat
        // precies hetzelfde logo (windowBackground); met het faden werd het logo even donker en weer licht (flikkeren)
        if (Build.VERSION.SDK_INT >= 31) {
            try { getSplashScreen().setOnExitAnimationListener(v -> v.remove()); } catch (Throwable ignored) { }
        }
        String crash = CrashLog.read(this);
        if (crash != null) { showCrash(crash, state); return; }
        start(state);
    }

    void start(Bundle state) {
        /* app.js wordt niet meer hier ingelezen: de pagina laadt hem zelf (zie inject); alleen als dat mislukt lezen we hem alsnog.
           Meldingen instellen gebeurt pas nadat de app begonnen is met laden (zie onderaan): dat hoeft niet vóór de app */

        // opstartscherm in het thema van de gebruiker: wit (standaard) of donker
        boolean light = !"dark".equals(GradeChecker.prefs(this).getString("ui_theme", "light"));
        applyBars(light);

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        /* zichtbaar, maar onder de opstartlaag (logo): zo tekent de app zich alvast, en staat hij helemaal klaar als de
           logo-animatie begint (anders kost dat eerste beeld juist tijdens de animatie tijd, en hapert die) */
        web.setAlpha(1f);
        // de pagina zelf mag niet scrollen of meeveren: alleen de lijsten in de app scrollen
        web.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        root = new android.widget.FrameLayout(this);
        root.setFitsSystemWindows(true);
        root.addView(web);
        setContentView(root);
        /* het opstartscherm (logo) als laag bovenop alles, precies op de plek van het systeem-opstartscherm. Als de app klaar
           is vervaagt deze laag. Vroeger vervaagde de WebView zelf: dat is zwaar op Android (elk beeld ±20 ms, haperen) */
        cover = new android.view.View(this);
        cover.setBackgroundResource(light ? R.drawable.splash_light : R.drawable.splash);
        ((android.view.ViewGroup) getWindow().getDecorView()).addView(cover, new android.widget.FrameLayout.LayoutParams(-1, -1));

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        // de viewport-tag van het portaal volgen (width=device-width), anders wordt alles piepklein
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Bridge(), "CijferApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String scheme = u.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) return false;
                openExternal(u.toString());
                return true;
            }

            /* foto's en logo's die in de app zitten, op een eigen adres binnen het portaal (zelfde origin, dus geen CORS) */
            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String path = u.getPath();
                if (path == null || !PORTAL_HOST.equalsIgnoreCase(u.getHost()) || !path.startsWith("/__ichthusplus/")) return null;
                String name = path.substring("/__ichthusplus/".length());
                if (!name.matches("[a-z0-9/_-]+\\.(jpg|png|svg|webp|mp3|woff2|js)")) return null;
                try {
                    String mime = name.endsWith(".js") ? "text/javascript" : name.endsWith(".woff2") ? "font/woff2" : name.endsWith(".mp3") ? "audio/mpeg" : name.endsWith(".svg") ? "image/svg+xml" : name.endsWith(".png") ? "image/png" : name.endsWith(".webp") ? "image/webp" : "image/jpeg";
                    android.webkit.WebResourceResponse r = new android.webkit.WebResourceResponse(mime, null, getAssets().open(name));
                    java.util.Map<String, String> h = new java.util.HashMap<>();
                    h.put("Cache-Control", "max-age=31536000");
                    r.setResponseHeaders(h);
                    return r;
                } catch (Exception e) {
                    return null;
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                // zonder dit sluit Android de hele app als de WebView-renderer stopt; we starten stil opnieuw
                if (detail.didCrash()) CrashLog.writeNonFatal(MainActivity.this, "WebView-renderer gecrasht");
                setContentView(new android.view.View(MainActivity.this));
                view.destroy();
                web = null;
                startActivity(new Intent(MainActivity.this, MainActivity.class));
                finish();
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                // het portaal zelf verbergen we; de app tekent er zijn eigen scherm overheen
                // onzichtbaar tot de app klaar is: het portaal zelf, maar ook de tussenpagina's van de inlog
                // (Microsoft stuurt je bij het openen vaak stil door; die pagina's flitsten anders even in beeld)
                injected = false;
                currentUrl = url;
                if (url == null || !(url.startsWith(SHELL_URL) || url.startsWith("data:") || url.startsWith("about:"))) shellMode = false;
                view.animate().cancel();
                /* zolang het logo erover ligt is alles al onzichtbaar; dan zichtbaar laten zodat de app zich alvast tekent */
                if (cover == null) view.setAlpha(0f);
            }

            /* de app al starten zodra de pagina zichtbaar wordt, niet pas als alle plaatjes en scripts van het
               (verborgen) portaal binnen zijn; het scherm blijft onzichtbaar tot de app klaar is */
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                if ((isPortal(url) || shellMode) && url.equals(currentUrl)) inject(view);
                else if (isMsLogin(url)) view.evaluateJavascript(LOGIN_JS, null);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                CookieManager.getInstance().flush();
                if (isPortal(url) || shellMode) {
                    inject(view);
                    syncKnownGrades();
                } else {
                    if (isMsLogin(url)) view.evaluateJavascript(LOGIN_JS, null);
                    // een inlogpagina pas laten zien als hij blijft staan (dus echt iets van je vraagt),
                    // niet als hij meteen doorstuurt
                    view.postDelayed(() -> { if (url.equals(currentUrl)) reveal(false); }, 600);
                }
            }

            void inject(WebView view) {
                if (injected) return;
                injected = true;
                /* sleutel voor het opslaan/delen van een plaatje: alleen in het hoofdvenster gezet, dus een ingesloten
                   (iframe-)pagina van een ander kan die bridge-functies niet gebruiken */
                view.evaluateJavascript("window.__cpImgKey='" + IMG_KEY + "'", null);
                /* de lege startpagina heeft app.js al zelf (zie onderaan start) */
                if (shellMode && shellScript && currentUrl != null && currentUrl.startsWith(SHELL_URL)) return;
                String tab = getIntent().getStringExtra("tab");
                if (shellMode) view.evaluateJavascript("window.__cpShell=true", null);
                if (tab != null) {
                    view.evaluateJavascript("window.__cpStartTab='" + tab.replaceAll("[^a-z]", "") + "'", null);
                    getIntent().removeExtra("tab");
                }
                // de pagina laadt app.js zelf (als gewoon script vanaf /__ichthusplus/app.js, zie shouldInterceptRequest).
                // Vroeger gaven we de hele app.js (±320 KB) als tekst door met evaluateJavascript: dat hield het scherm
                // ±90 ms vast tijdens het opstarten (schokkerig). Klaar: appReady() laat de app zien; mislukt: appFailed()
                // en dan alsnog op de oude manier
                view.evaluateJavascript("(function(){var s=document.createElement('script');s.src='/__ichthusplus/app.js?v=" + appStamp() + "';"
                        + "s.onload=function(){CijferApp.appReady()};s.onerror=function(){CijferApp.appFailed()};"
                        + "(document.head||document.documentElement).appendChild(s);})()", null);
            }
        });

        /* <input type="file"> voor een eigen achtergrondfoto */
        web.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, android.webkit.ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Kies een foto"), REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    cb.onReceiveValue(null);
                }
                return true;
            }
        });

        // al eens ingelogd: de app meteen starten in een lege pagina op het adres van het portaal (zelfde cookies en opslag),
        // zonder eerst op de hele portaalpagina te wachten. Is de sessie verlopen, dan laadt de app zelf het echte portaal.
        String ck = CookieManager.getInstance().getCookie(START_URL);
        if (ck != null && !ck.isEmpty()) {
            shellMode = true;
            /* app.js staat meteen in de lege pagina (defer: wordt meteen opgehaald, en draait zodra de pagina er is).
               Vroeger werd hij pas toegevoegd als de pagina klaar was (inject): dat was een extra rondje */
            String tab = getIntent().getStringExtra("tab");
            String pre = "window.__cpShell=true;" + (tab != null ? "window.__cpStartTab='" + tab.replaceAll("[^a-z]", "") + "';" : "");
            if (tab != null) getIntent().removeExtra("tab");
            shellScript = true;
            web.loadDataWithBaseURL(SHELL_URL, "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'>"
                    + "<script>" + pre + "</script><script defer src='/__ichthusplus/app.js?v=" + appStamp() + "' onload='CijferApp.appReady()' onerror='CijferApp.appFailed()'></script>"
                    + "</head><body></body></html>", "text/html", "utf-8", null);
        } else {
            web.loadUrl(START_URL);
        }
        /* meldingen instellen pas nu: de app is al aan het laden, dit hoeft daar niet op te wachten */
        root.post(() -> {
            try {
                GradeChecker.createChannels(this);
                GradeChecker.schedule(this);
            } catch (Throwable t) {
                CrashLog.write(this, "Meldingen instellen", t);
            }
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, 1);
            }
        });
    }

    boolean shellScript; // de lege startpagina heeft app.js al zelf    /* versie van de app (tijd van installeren/bijwerken): na een update haalt de pagina de nieuwe app.js op */
    long appStamp() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime; } catch (Exception e) { return 0; }
    }

    /* de inlogpagina van Microsoft laten we zoals hij is: niets aanpassen of erin uitvoeren
       (een app die een inlogpagina aanpast lijkt voor Google Play Protect op phishing) */

    static final String SHELL_URL = "https://" + PORTAL_HOST + "/portaal/ichthusplus";
    static final int REQ_FILE = 42;
    android.webkit.ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        if (req != REQ_FILE || fileCallback == null) return;
        Uri u = result == RESULT_OK && data != null ? data.getData() : null;
        fileCallback.onReceiveValue(u == null ? null : new Uri[] { u });
        fileCallback = null;
    }

    static boolean isPortal(String url) {
        if (url == null) return false;
        Uri u = Uri.parse(url);
        return PORTAL_HOST.equalsIgnoreCase(u.getHost()) && !u.getPath().startsWith("/oidc");
    }

    /* de inlogpagina van Microsoft (school-inlog) */
    static boolean isMsLogin(String url) {
        if (url == null) return false;
        String h = Uri.parse(url).getHost();
        if (h == null) return false;
        h = h.toLowerCase(java.util.Locale.ROOT);
        return h.equals("login.microsoftonline.com") || h.endsWith(".login.microsoftonline.com") || h.equals("login.microsoft.com") || h.equals("login.live.com");
    }

    /* inlogpagina van Microsoft: het logo van school niet tonen, en een algemene voorbeeldtekst in het e-mailveld
       (zoals op de iPhone). De app leest niks uit de velden: je e-mailadres en wachtwoord ziet hij niet */
    static final String LOGIN_JS = "(function(){"
            + "if(document.getElementById('wsp-hide'))return;"
            + "var s=document.createElement('style');s.id='wsp-hide';"
            + "s.textContent='img.logo,.logo img,#bannerLogo,.banner-logo,img[data-bind*=\"bannerLogo\"]{display:none!important}'"
            + "+'.background-image,.backgroundImage,.background-image-holder{background-image:none!important}';"
            + "(document.head||document.documentElement).appendChild(s);"
            + "var ph=function(){var t='gebruikersnaam@school.nl';"
            + "var i=document.querySelector('input[name=loginfmt],input[type=email]');if(i&&i.placeholder&&i.placeholder!==t)i.placeholder=t;"
            + "var d=document.querySelector('.placeholderContainer .placeholder');if(d&&d.textContent!==t)d.textContent=t;};"
            + "ph();new MutationObserver(ph).observe(document.documentElement,{childList:true,subtree:true});"
            + "})()";

    /* geen web.saveState(): de WebView-geschiedenis (met de Microsoft-login) kan groter worden
       dan Android toestaat, en dan crasht de app zodra hij naar de achtergrond gaat */

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) {
            CookieManager.getInstance().flush();
            /* batterij: op de achtergrond staan de klokjes in de pagina stil (anders tekent hij elke minuut het rooster opnieuw) */
            web.onPause();
            web.pauseTimers();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) { web.onResume(); web.resumeTimers(); }
        // de app is open: de melding "nieuw cijfer" mag weg (je ziet de cijfers nu in de app).
        // Andere meldingen (huiswerk, rooster, uitgelogd) blijven staan zoals ze waren
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) { nm.cancel(GradeChecker.ID_GRADES); nm.cancel(GradeChecker.ID_TEST); }
        } catch (Exception ignored) { }
    }

    /* terugknop en terugvegen (zoals 2.7.5): eerst laat app.js een scherm sluiten of naar het rooster gaan, anders sluit
       de app. De app nooit zichzelf naar de achtergrond laten verplaatsen in plaats van sluiten: daarmee zag Google Play
       Protect W.S.P als schadelijke app (getest, 8-11-2026; build.ps1 controleert hierop) */
    @Override
    public void onBackPressed() {
        if (zermeloWeb != null && zermeloWeb.getParent() != null) { closeZermelo("Inloggen bij Zermelo geannuleerd."); return; }
        if (web == null) { finish(); return; }
        web.evaluateJavascript("(window.__cpBack && window.__cpBack()) ? 'yes' : 'no'", res -> {
            if (res != null && res.contains("yes")) return;
            if (web != null && !isPortal(web.getUrl()) && web.canGoBack()) web.goBack();
            else finish();
        });
    }

    /* wat je in de app al ziet, hoeft later geen melding meer te geven; meteen ook de sessie vasthouden */
    void syncKnownGrades() {
        new Thread(() -> {
            try { GradeChecker.runAll(getApplicationContext(), false); }
            catch (java.io.IOException ignored) { }
            catch (Throwable t) { CrashLog.write(getApplicationContext(), "Synchroniseren", t); }
        }).start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String tab = intent.getStringExtra("tab");
        if (tab != null && web != null) web.evaluateJavascript("window.__cpApp ? window.__cpApp.go('" + tab.replaceAll("[^a-z]", "") + "') : (window.__cpStartTab='" + tab.replaceAll("[^a-z]", "") + "')", null);
    }

    void showCrash(String text, Bundle state) {
        android.widget.LinearLayout box = new android.widget.LinearLayout(this);
        box.setOrientation(android.widget.LinearLayout.VERTICAL);
        box.setBackgroundColor(Color.BLACK);
        box.setFitsSystemWindows(true);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);

        android.widget.TextView title = new android.widget.TextView(this);
        title.setText("De app is de vorige keer vastgelopen");
        title.setTextColor(Color.WHITE);
        title.setTextSize(20);
        title.setTypeface(null, android.graphics.Typeface.BOLD);
        box.addView(title);

        android.widget.TextView info = new android.widget.TextView(this);
        /* automatisch naar de ontwikkelaar via ntfy.sh, net als op de iPhone (op 11-11-2026 zag Play Protect dat als
           verdacht; opnieuw getest in een canary). Lukt het niet, dan kun je hem nog zelf kopiëren */
        info.setText("De foutmelding wordt naar de developer gestuurd… Er staan geen cijfers, rooster of inloggegevens in.");
        CrashReporter.send(this, text, ok -> info.setText(ok
                ? "De foutmelding is naar de developer gestuurd. Bedankt! Er staan geen cijfers, rooster of inloggegevens in."
                : "Versturen lukte niet (geen internet?). Kopieer de foutmelding hieronder en stuur hem zelf naar de developer. Er staan geen cijfers, rooster of inloggegevens in."));
        info.setTextColor(0xFF9A9AA2);
        info.setPadding(0, pad / 2, 0, pad / 2);
        box.addView(info);

        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        android.widget.TextView log = new android.widget.TextView(this);
        log.setText(text);
        log.setTextColor(0xFFDDDDDD);
        log.setTextSize(11);
        log.setTypeface(android.graphics.Typeface.MONOSPACE);
        log.setTextIsSelectable(true);
        sv.addView(log);
        box.addView(sv, new android.widget.LinearLayout.LayoutParams(-1, 0, 1f));

        android.widget.Button copy = new android.widget.Button(this);
        copy.setText("Kopieer foutmelding");
        copy.setOnClickListener(v -> {
            android.content.ClipboardManager cb = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            cb.setPrimaryClip(android.content.ClipData.newPlainText("C.R.H fout", text));
            copy.setText("Gekopieerd ✓");
        });
        box.addView(copy);

        android.widget.Button go = new android.widget.Button(this);
        go.setText("Doorgaan naar de app");
        go.setOnClickListener(v -> { CrashLog.clear(this); start(null); });
        box.addView(go);

        setContentView(box);
    }

    /* de app-iconen (activity-alias in het manifest): <app-id>.IconX; in de Music Edition is dat nl.cijferpacks.music.IconX */
    static final String[] ICONS = { "Default", "Zwart", "Kaal", "Zwartkaal", "Glas" };
    android.content.ComponentName iconAlias(String a) { return new android.content.ComponentName(this, getPackageName() + ".Icon" + a); }

    void openExternal(String url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) { }
    }

    String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    /* zie inject(): willekeurige sleutel per keer dat de app start */
    static final String IMG_KEY = java.util.UUID.randomUUID().toString();
    long lastImageAt;

    class Bridge {
        /* alleen de app zelf (op het portaal) mag de brug gebruiken, niet de inlogpagina's van Microsoft of een andere
           site die in de WebView is geopend: anders kan zo'n pagina bijvoorbeeld je Zermelo-sleutel opvragen */
        boolean ok() { return shellMode || isPortal(currentUrl); }

        /* widget: achtergrond zwart of wit, en de accentkleur van de app (meteen bijwerken) */
        @JavascriptInterface
        public void setWidgetLook(String theme, String accent, int alpha) {
            if (!ok()) return;
            try { NextLessonWidget.setLook(getApplicationContext(), theme, accent, alpha); } catch (Throwable t) { CrashLog.write(MainActivity.this, "Widget-uiterlijk", t); }
        }

        /* app.js is geladen en heeft het scherm getekend: zacht overvloeien van het opstartscherm naar de app */
        @JavascriptInterface
        public void appReady() {
            runOnUiThread(() -> {
                if (web == null) return;
                if (cover != null) { reveal(true); return; }
                /* later (bijv. na opnieuw inloggen): geen opstartlaag meer, dan kort de WebView zelf laten verschijnen */
                web.postDelayed(() -> { if (web != null) web.animate().alpha(1f).setDuration(160).start(); }, 32);
            });
        }

        /* app.js laden lukte niet (bijv. geblokkeerd door de pagina): dan op de oude manier, als tekst */
        @JavascriptInterface
        public void appFailed() {
            runOnUiThread(() -> {
                if (web == null) return;
                if (appJs == null) appJs = readAsset("app.js");
                web.evaluateJavascript(appJs, x -> appReady());
            });
        }

        @JavascriptInterface
        public void vibrate(long ms) {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v == null) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(ms);
        }

        /* link buiten de app openen: alleen vanaf de eigen pagina, en alleen veilige soorten links (zoals op de iPhone).
           Anders kon een vreemde site die binnen de app open stond zomaar bel-, sms- of app-links laten openen */
        @JavascriptInterface
        public void open(String url) {
            if (!ok() || url == null) return;
            String scheme = Uri.parse(url).getScheme();
            if (scheme == null) return;
            scheme = scheme.toLowerCase(java.util.Locale.ROOT);
            if (!(scheme.equals("http") || scheme.equals("https") || scheme.equals("mailto") || scheme.equals("tel"))) return;
            runOnUiThread(() -> openExternal(url));
        }

        /* "Overzicht als plaatje": PNG (base64) opslaan in Foto's (map Pictures/C.R.H). Vanaf Android 10 zonder toestemming;
           op oudere Android gaat het via het deel-scherm (daar kun je ook opslaan), dan geeft dit "share" terug */
        @JavascriptInterface
        public String saveImage(String b64, String name, String key) {
            byte[] png = checkImage(b64, key);
            if (png == null) return "";
            String n = safeName(name);
            if (Build.VERSION.SDK_INT < 29) return doShare(png, n).isEmpty() ? "" : "share";
            try {
                android.content.ContentResolver cr = getContentResolver();
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, n.replace(".png", "") + "-" + System.currentTimeMillis() / 1000 + ".png");
                v.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, "image/png");
                v.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_PICTURES + "/C.R.H");
                v.put(android.provider.MediaStore.MediaColumns.IS_PENDING, 1);
                Uri u = cr.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (u == null) return "";
                try (java.io.OutputStream os = cr.openOutputStream(u)) { if (os == null) throw new java.io.IOException(); os.write(png); }
                catch (Throwable t) { cr.delete(u, null, null); throw t; }
                v.clear();
                v.put(android.provider.MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(u, v, null, null);
                return "ok";
            } catch (Throwable t) { CrashLog.write(MainActivity.this, "Plaatje opslaan", t); return ""; }
        }

        /* het deel-scherm van Android (WhatsApp, Drive, opslaan…) met het plaatje via de eigen ImageProvider */
        @JavascriptInterface
        public String shareImage(String b64, String name, String key) {
            byte[] png = checkImage(b64, key);
            return png == null ? "" : doShare(png, name);
        }

        private String doShare(byte[] png, String name) {
            try {
                java.io.File d = ImageProvider.dir(MainActivity.this);
                d.mkdirs();
                ImageProvider.cleanup(MainActivity.this, 10 * 60 * 1000L);
                /* elke keer een eigen naam: een eerdere deel-actie die nog bezig is, houdt zijn bestand */
                java.io.File f = new java.io.File(d, safeName(name).replace(".png", "") + "-" + System.currentTimeMillis() + ".png");
                try (java.io.FileOutputStream os = new java.io.FileOutputStream(f)) { os.write(png); }
                Uri u = Uri.parse("content://" + ImageProvider.AUTH + "/" + f.getName());
                Intent i = new Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                i.setClipData(android.content.ClipData.newRawUri("", u));
                Intent ch = Intent.createChooser(i, "Overzicht delen");
                ch.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> { try { startActivity(ch); } catch (Throwable t) { CrashLog.write(MainActivity.this, "Plaatje delen", t); } });
                return "ok";
            } catch (Throwable t) { CrashLog.write(MainActivity.this, "Plaatje delen", t); return ""; }
        }

        /* alleen een echt PNG-plaatje (niet te groot), alleen met de sleutel uit het hoofdvenster, en niet vaker dan
           eens per seconde: zo kan geen andere pagina je foto's volzetten of steeds een deel-scherm openen */
        private byte[] checkImage(String b64, String key) {
            if (!ok() || b64 == null || key == null || !IMG_KEY.equals(key) || b64.length() > 16 * 1024 * 1024) return null;
            long now = android.os.SystemClock.elapsedRealtime();
            if (now - lastImageAt < 1000) return null;
            lastImageAt = now;
            byte[] png;
            try { png = android.util.Base64.decode(b64, android.util.Base64.DEFAULT); } catch (Throwable t) { return null; }
            if (png.length < 100 || (png[0] & 0xff) != 0x89 || png[1] != 'P' || png[2] != 'N' || png[3] != 'G') return null;
            return png;
        }

        private String safeName(String n) {
            String s = n == null ? "" : n.replaceAll("[^A-Za-z0-9._-]", "");
            if (!s.endsWith(".png") || s.length() < 5) s = "cijfers.png";
            return s;
        }

        @JavascriptInterface
        public void logout() {
            if (!ok()) return;
            runOnUiThread(() -> {
                // alles van deze leerling weg: Zermelo-koppeling, bekende cijfers, huiswerk, rooster en de widget.
                // Instellingen van de telefoon (thema, icoon, meldingssoorten) blijven staan.
                android.content.SharedPreferences sp = GradeChecker.prefs(MainActivity.this);
                android.content.SharedPreferences.Editor ed = sp.edit();
                for (String k : new String[] { "known", "grades_full_t", "bg_last", "last_r", "last_c", "last_h", "hw_known", "hw_items", "hw_rules", "remind_last", "rooster_key", "rooster_snap", "rooster_days",
                        "zm_snap", "zm_school", "zm_token", "zm_sso", "zm_url", "w_lessons", "w_free" }) ed.remove(k);
                ed.commit();
                GradeChecker.schoolOk(MainActivity.this); /* de melding "Uitgelogd bij school" en de teller horen bij de vorige login */
                try { Reminders.schedule(MainActivity.this); Reminders.logoutOwner(MainActivity.this); } catch (Throwable ignored) { }
                NextLessonWidget.update(MainActivity.this);
                android.webkit.WebStorage.getInstance().deleteOrigin("https://ichthus.zportal.nl");
                CookieManager cm = CookieManager.getInstance();
                cm.removeAllCookies(ok -> {
                    cm.flush();
                    web.clearHistory();
                    web.loadUrl(START_URL);
                });
            });
        }

        @JavascriptInterface
        public void relogin() {
            runOnUiThread(() -> web.loadUrl(START_URL));
        }

        /* heeft de achtergrondcontrole al de melding "Uitgelogd bij school" gegeven? Dan vraagt de app meteen om in te loggen */
        @JavascriptInterface
        public boolean schoolOut() {
            if (!ok()) return false;
            return GradeChecker.prefs(MainActivity.this).getBoolean("out_told", false);
        }

        /* de app haalde net gewoon iets op bij het portaal: weer ingelogd, dus de melding "Uitgelogd bij school" weg */
        @JavascriptInterface
        public void schoolOk() {
            if (!ok()) return;
            GradeChecker.schoolOk(MainActivity.this);
        }

        @JavascriptInterface
        public String getSettings() {
            if (!ok()) return "{}";
            return GradeChecker.settingsJson(MainActivity.this);
        }

        @JavascriptInterface
        public void setSetting(String key, String value) {
            if (!ok()) return;
            try { GradeChecker.set(MainActivity.this, key, value); }
            catch (Throwable t) { CrashLog.write(MainActivity.this, "Instelling opslaan", t); }
            if ("true".equals(value)) askNotificationPermission();
        }

        /* widget "volgende les" op het startscherm laten zetten; "no" als de launcher dat niet vanuit de app kan */
        @JavascriptInterface
        public String pinWidget() { return pinWidgetKind("wide3"); }

        /* kind: "wide3" (3x1), "square" (2x2) of "wide4" (4x1) */
        @JavascriptInterface
        public String pinWidgetKind(String kind) {
            try {
                if (Build.VERSION.SDK_INT < 26) return "no";
                android.appwidget.AppWidgetManager wm = getSystemService(android.appwidget.AppWidgetManager.class);
                if (wm == null || !wm.isRequestPinAppWidgetSupported()) return "no";
                Class<?> c = "square".equals(kind) ? NextLessonWidget.Square.class : "wide4".equals(kind) ? NextLessonWidget.Wide.class : NextLessonWidget.class;
                return wm.requestPinAppWidget(new android.content.ComponentName(MainActivity.this, c), null, null) ? "ok" : "no";
            } catch (Throwable t) {
                return "no";
            }
        }

        /* app-icoon wisselen: één activity-alias aan, de rest uit (de launcher kan het icoon even weghalen en terugzetten) */
        @JavascriptInterface
        public void setIcon(String name) {
            if (!ok()) return;
            boolean known = false;
            for (String a : ICONS) if (a.equalsIgnoreCase(name)) known = true;
            if (!known) return;
            android.content.pm.PackageManager pm = getPackageManager();
            for (String a : ICONS) {
                int state = a.equalsIgnoreCase(name) ? android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED : android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
                pm.setComponentEnabledSetting(iconAlias(a), state, android.content.pm.PackageManager.DONT_KILL_APP);
            }
        }

        /* welk icoon aan staat; staat geen ander aan, dan is het de standaard (Zwartkaal) */
        @JavascriptInterface
        public String getIcon() {
            android.content.pm.PackageManager pm = getPackageManager();
            for (String a : ICONS) {
                if (a.equals("Zwartkaal")) continue;
                if (pm.getComponentEnabledSetting(iconAlias(a)) == android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return a.toLowerCase(java.util.Locale.ROOT);
            }
            return "zwartkaal";
        }

        /* ontwikkelaar: een testcrash opslaan en de app opnieuw starten, zodat het crashscherm te zien is */
        @JavascriptInterface
        public void devCrash() {
            if (!ok()) return;
            CrashLog.write(MainActivity.this, "TEST: gesimuleerde crash (ontwikkelaar)", new RuntimeException("Dit is een testcrash vanuit het ontwikkelaarsscherm"));
            runOnUiThread(() -> {
                startActivity(new Intent(MainActivity.this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
                finish();
            });
        }

        /* meldingsinstellingen van Android voor deze app (op Xiaomi staan daar zwevende meldingen en vergrendelscherm) */
        @JavascriptInterface
        public void openNotifSettings() {
            runOnUiThread(() -> {
                try {
                    GradeChecker.createChannels(MainActivity.this);
                    startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName()));
                } catch (Exception e) {
                    startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + getPackageName())));
                }
            });
        }

        @JavascriptInterface
        public void testNotify() {
            askNotificationPermission();
            GradeChecker.testNotify(MainActivity.this);
        }

        @JavascriptInterface
        public void setZermelo(String school, String token) {
            if (!ok()) return;
            GradeChecker.setZermelo(MainActivity.this, school, token);
            if (!token.isEmpty()) new Thread(() -> {
                try { GradeChecker.checkZermelo(getApplicationContext(), false); } catch (Throwable ignored) { }
            }).start();
        }

        /* ontwikkelaarsscherm: testmelding na een aantal seconden (zolang de app niet helemaal is afgesloten) */
        @JavascriptInterface
        public void devNotify(String type, int delaySeconds) {
            if (!ok()) return;
            askNotificationPermission();
            final android.content.Context app = getApplicationContext();
            final String t = type == null ? "grades" : type.replaceAll("[^a-z]", "");
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                try { GradeChecker.devNotify(app, t); } catch (Throwable e) { CrashLog.write(app, "Testmelding", e); }
            }, Math.max(0, delaySeconds) * 1000L);
        }

        /* huiswerkherinneringen: regels en afgevinkt huiswerk uit de app, en het huiswerk dat de app net heeft geladen */
        @JavascriptInterface
        public void setHwRules(String json) {
            if (!ok()) return;
            try { Reminders.setRules(getApplicationContext(), json); } catch (Throwable t) { CrashLog.write(MainActivity.this, "Herinneringsregels", t); }
        }

        /* een cijfer is in de app geopend (unboxt): de achtergrondcontrole moet dat cijfer ook als bekend zien, anders kwam
           er later nog een melding "Nieuw cijfer voor ..." over een cijfer dat je al had gezien. Hooguit eens per halve minuut */
        @JavascriptInterface
        public void gradesSeen() {
            if (!ok()) return;
            long t = System.currentTimeMillis();
            if (t - lastGradesSeen < 30_000L) return;
            lastGradesSeen = t;
            new Thread(() -> {
                try { GradeChecker.gradesSeen(getApplicationContext()); }
                catch (java.io.IOException ignored) { }
                catch (Throwable e) { CrashLog.write(getApplicationContext(), "Cijfers onthouden", e); }
            }).start();
        }

        @JavascriptInterface
        public void setHwItems(String json) {
            if (!ok()) return;
            try {
                /* {from, to, items}: al het huiswerk van die week (wat er niet meer bij staat gaat eruit); een lijst: alleen toevoegen */
                if (json != null && json.trim().startsWith("{")) {
                    org.json.JSONObject o = new org.json.JSONObject(json);
                    Reminders.mergeItems(getApplicationContext(), o.getJSONArray("items"), o.optLong("from"), o.optLong("to"));
                } else Reminders.mergeItems(getApplicationContext(), new org.json.JSONArray(json));
            } catch (Throwable t) { CrashLog.write(MainActivity.this, "Huiswerk voor herinneringen", t); }
        }

        /* eigen reminders: lijst ophalen/opslaan, en Android om "precies op tijd" vragen */
        @JavascriptInterface
        public String getOwnReminders() {
            if (!ok()) return "[]";
            return Reminders.ownList(getApplicationContext()).toString();
        }

        @JavascriptInterface
        public void setOwnReminders(String json) {
            if (!ok()) return;
            try { Reminders.setOwn(getApplicationContext(), json); } catch (Throwable t) { CrashLog.write(MainActivity.this, "Eigen reminders", t); }
        }

        /* updaten vanuit de app: versie opvragen en de nieuwe APK laten installeren */
        @JavascriptInterface
        public String appVersion() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return ""; }
        }

        /* batterijbesparing: mag de app op de achtergrond blijven werken (meldingen en reminders op tijd)? */
        @JavascriptInterface
        public boolean batteryOk() {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        }

        /* het venster van Android "op de achtergrond laten werken?" (canary-test: of Play Protect deze toestemming verdacht vindt) */
        @JavascriptInterface
        public void askBattery() {
            try { startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); }
            catch (Exception e) {
                try { startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception e2) { openAppInfo(); }
            }
        }

        /* app-info van de app (bij Xiaomi staat daar "Batterijbesparing" → "Geen beperkingen") */
        @JavascriptInterface
        public void openAppInfo() {
            try { startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public boolean isXiaomi() {
            String m = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase(java.util.Locale.ROOT);
            return m.contains("xiaomi") || m.contains("redmi") || m.contains("poco");
        }

        /* zit je op 4G/5G (betaald netwerk) in plaats van wifi? */
        @JavascriptInterface
        public boolean onMobile() {
            return GradeJobService.onMobile(MainActivity.this);
        }

        /* nieuwste versie op GitHub opvragen (buiten de webpagina om, zodat het portaal het niet kan tegenhouden) */
        @JavascriptInterface
        public void fetchRelease() {
            new Thread(() -> {
                String json = "null";
                try {
                    /* 1. welke versie is de nieuwste: de doorverwijzing van github.com/.../releases/latest (geen limiet,
                          anders dan de GitHub-API die op school-wifi voor iedereen samen maar 60 keer per uur mag) */
                    /* doorverwijzingen zelf volgen: na het hernoemen van het project (de oude projectnaam -> W.S.P) stuurt GitHub
                       eerst door naar de nieuwe naam, en pas daarna naar de nieuwste versie */
                    String target = "https://github.com/" + Updater.REPO + "/releases/latest", loc = null;
                    for (int hop = 0; hop < 4; hop++) {
                        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(target).openConnection();
                        c.setInstanceFollowRedirects(false);
                        c.setConnectTimeout(10000);
                        c.setReadTimeout(15000);
                        c.getResponseCode();
                        loc = c.getHeaderField("Location");
                        c.disconnect();
                        if (loc == null || loc.contains("/releases/tag/")) break;
                        target = new java.net.URL(new java.net.URL(target), loc).toString();
                    }
                    java.util.regex.Matcher m = loc == null ? null : java.util.regex.Pattern.compile("github\\.com/(wesssaa/[^/]+)/releases/tag/([^/?#]+)").matcher(loc);
                    if (m != null && m.find()) {
                        String repo = m.group(1), tag = m.group(2);
                        org.json.JSONObject rel = new org.json.JSONObject().put("tag_name", tag).put("body", "")
                                .put("assets", new org.json.JSONArray().put(new org.json.JSONObject().put("name", "C.R.H-" + tag + ".apk").put("size", 0)
                                        .put("browser_download_url", "https://github.com/" + repo + "/releases/download/" + tag + "/C.R.H-" + tag + ".apk")));
                        /* 2. alleen als het een andere versie is: wat er nieuw is ophalen (mag mislukken) */
                        String mine = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                        if (!tag.replaceFirst("^v", "").equals(mine)) {
                            try {
                                java.net.HttpURLConnection a = (java.net.HttpURLConnection) new java.net.URL("https://api.github.com/repos/" + repo + "/releases/tags/" + tag).openConnection();
                                a.setRequestProperty("Accept", "application/vnd.github+json");
                                a.setConnectTimeout(10000);
                                a.setReadTimeout(15000);
                                if (a.getResponseCode() == 200) {
                                    java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
                                    try (java.io.InputStream in = a.getInputStream()) { byte[] buf = new byte[8192]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); }
                                    rel = new org.json.JSONObject(b.toString("UTF-8"));
                                }
                            } catch (Exception ignored) { }
                        }
                        json = org.json.JSONObject.quote(rel.toString());
                    }
                } catch (Exception ignored) { }
                final String arg = json;
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__cpRel && window.__cpRel(" + arg + ")", null); });
            }).start();
        }

        /* canary (alleen voor de ontwikkelaar): de nieuwste release, ook als dat een pre-release is */
        @JavascriptInterface
        public void fetchReleaseCanary() {
            new Thread(() -> {
                String json = "null";
                try {
                    java.net.HttpURLConnection a = (java.net.HttpURLConnection) new java.net.URL("https://api.github.com/repos/" + Updater.REPO + "/releases?per_page=5").openConnection();
                    a.setRequestProperty("Accept", "application/vnd.github+json");
                    a.setConnectTimeout(10000);
                    a.setReadTimeout(15000);
                    if (a.getResponseCode() == 200) {
                        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
                        try (java.io.InputStream in = a.getInputStream()) { byte[] buf = new byte[8192]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); }
                        org.json.JSONArray list = new org.json.JSONArray(b.toString("UTF-8"));
                        /* GitHub zet de nieuwste bovenaan; concepten (draft) overslaan */
                        for (int i = 0; i < list.length(); i++) {
                            org.json.JSONObject r = list.getJSONObject(i);
                            if (!r.optBoolean("draft")) { json = org.json.JSONObject.quote(r.toString()); break; }
                        }
                    }
                } catch (Exception ignored) { }
                final String arg = json;
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__cpRel && window.__cpRel(" + arg + ")", null); });
            }).start();
        }

        /* ontwikkelaar: de laatste releases (gewoon en canary), om er zelf een te kiezen */
        @JavascriptInterface
        public void fetchReleaseList() {
            new Thread(() -> {
                String json = "null";
                try {
                    java.net.HttpURLConnection a = (java.net.HttpURLConnection) new java.net.URL("https://api.github.com/repos/" + Updater.REPO + "/releases?per_page=12").openConnection();
                    a.setRequestProperty("Accept", "application/vnd.github+json");
                    a.setConnectTimeout(10000);
                    a.setReadTimeout(15000);
                    if (a.getResponseCode() == 200) {
                        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
                        try (java.io.InputStream in = a.getInputStream()) { byte[] buf = new byte[8192]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); }
                        json = org.json.JSONObject.quote(b.toString("UTF-8"));
                    }
                } catch (Exception ignored) { }
                final String arg = json;
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__cpRelList && window.__cpRelList(" + arg + ")", null); });
            }).start();
        }

        @JavascriptInterface
        public void installUpdate(String url) {
            if (!ok()) return;
            Updater.install(MainActivity.this, url, (state, pct) -> runOnUiThread(() -> {
                if (web != null) web.evaluateJavascript("window.__cpUpd && window.__cpUpd('" + state + "'," + pct + ")", null);
            }));
        }

        /* instellingen van het meldingenkanaal Updates (op Xiaomi: Zwevende meldingen aanzetten voor de pop-up) */
        @JavascriptInterface
        public void openUpdateChannel() {
            if (!ok()) return;
            runOnUiThread(() -> Updater.openChannel(MainActivity.this));
        }

        /* Downloads openen om de nieuwe versie te installeren */
        @JavascriptInterface
        public void openDownloads() {
            if (!ok()) return;
            Updater.openDownloads(MainActivity.this);
        }

        /* na een update: de gedownloade APK uit Downloads weghalen */
        @JavascriptInterface
        public boolean cleanupUpdate() {
            if (!ok()) return false;
            return Updater.cleanup(MainActivity.this);
        }

        @JavascriptInterface
        public boolean setRemOwner(String name) {
            if (!ok()) return false;
            try { return Reminders.setOwner(getApplicationContext(), name); } catch (Throwable t) { CrashLog.write(MainActivity.this, "Reminders van account", t); return false; }
        }

        @JavascriptInterface
        public void openExactSettings() {
            if (Build.VERSION.SDK_INT < 31) return;
            try { startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) { }
        }

        /* rooster voor de widget op het startscherm */
        @JavascriptInterface
        public void setRoosterCache(String json, String accent, String weeks) {
            if (!ok()) return;
            try { NextLessonWidget.saveWeeks(getApplicationContext(), new org.json.JSONArray(json), accent, new org.json.JSONArray(weeks)); } catch (Throwable t) { CrashLog.write(MainActivity.this, "Widget-rooster", t); }
        }
        /* vrije dagen en vakanties, zodat de widget "Vrij" kan tonen */
        @JavascriptInterface
        public void setFreeDays(String json) {
            if (!ok()) return;
            try { NextLessonWidget.saveFree(getApplicationContext(), new org.json.JSONArray(json)); } catch (Throwable t) { CrashLog.write(MainActivity.this, "Widget-vrije dagen", t); }
        }

        @JavascriptInterface
        public String nextReminders() {
            if (!ok()) return "[]";
            try {
                org.json.JSONArray a = new org.json.JSONArray();
                for (Reminders.Due d : Reminders.compute(getApplicationContext(), System.currentTimeMillis())) {
                    a.put(new org.json.JSONObject().put("at", d.at).put("vak", d.vak).put("ond", d.ond));
                    if (a.length() >= 5) break;
                }
                return a.toString();
            } catch (Exception e) { return "[]"; }
        }

        /* jaaragenda (vrije dagen): direct de bewaarde versie, en op de achtergrond verversen */
        @JavascriptInterface
        public String getAgenda() {
            if (!ok()) return "[]";
            new Thread(() -> {
                long before = GradeChecker.prefs(MainActivity.this).getLong("agenda_t", 0);
                GradeChecker.refreshAgenda(getApplicationContext(), false);
                if (GradeChecker.prefs(MainActivity.this).getLong("agenda_t", 0) != before)
                    runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__cpAgenda && window.__cpAgenda()", null); });
            }).start();
            return GradeChecker.prefs(MainActivity.this).getString("agenda", "[]");
        }

        @JavascriptInterface
        public String getZermelo() {
            if (!ok()) return "{}";
            android.content.SharedPreferences sp = GradeChecker.prefs(MainActivity.this);
            try {
                return new org.json.JSONObject().put("school", sp.getString("zm_school", "")).put("token", sp.getString("zm_token", ""))
                        .put("sso", sp.getBoolean("zm_sso", false)).toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void zermeloSso(String url, boolean silent) {
            if (!ok()) return;
            if (url == null || !url.startsWith("https://")) return;
            runOnUiThread(() -> startZermeloSso(url, silent));
        }

        @JavascriptInterface
        public void setTheme(String mode) {
            GradeChecker.prefs(MainActivity.this).edit().putString("ui_theme", mode).apply(); // voor het opstartscherm de volgende keer
            // Android 13+: ook het systeem-opstartscherm (vóór de app zelf start) de volgende keer in de juiste kleur
            if (Build.VERSION.SDK_INT >= 33) {
                try { getSplashScreen().setSplashScreenTheme("light".equals(mode) ? R.style.AppTheme : R.style.AppTheme_Dark); } catch (Throwable ignored) { }
            }
            runOnUiThread(() -> applyBars("light".equals(mode)));
        }

        /* accentkleur ook voor het systeem: het druppeltje onder de tekstcursor (en tekst selecteren) krijgt die kleur */
        @JavascriptInterface
        public void setAccent(String hex) {
            if (!ok()) return;
            if (hex == null || !hex.matches("#[0-9a-fA-F]{6}")) return;
            GradeChecker.prefs(MainActivity.this).edit().putString("ui_accent", hex).apply();
            runOnUiThread(() -> getTheme().applyStyle(accentStyle(hex), true));
        }
    }

    /* SWATCHES uit app.js (zelfde volgorde als Accent0..6 in styles.xml); een eigen kleur krijgt de dichtstbijzijnde */
    static final int[] ACCENTS = { 0x3DDC97, 0xFFD34D, 0xFF4D6D, 0xFF8A3D, 0x4DA3FF, 0xB07CFF, 0xFFFFFF, 0x6B6B6B };
    static final int[] ACCENT_STYLES = { R.style.Accent0, R.style.Accent1, R.style.Accent2, R.style.Accent3,
            R.style.Accent4, R.style.Accent5, R.style.Accent6, R.style.Accent7 };

    static int accentStyle(String hex) {
        int c;
        try { c = Integer.parseInt(hex.replace("#", ""), 16); } catch (Throwable t) { return R.style.Accent0; }
        int best = 0; long bestD = Long.MAX_VALUE;
        for (int i = 0; i < ACCENTS.length; i++) {
            long dr = ((c >> 16) & 255) - ((ACCENTS[i] >> 16) & 255), dg = ((c >> 8) & 255) - ((ACCENTS[i] >> 8) & 255), db = (c & 255) - (ACCENTS[i] & 255);
            long d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
            if (d < bestD) { bestD = d; best = i; }
        }
        return ACCENT_STYLES[best];
    }

    /* de Zermelo-webapp bewaart zijn toegangssleutel in localStorage onder "activeToken" (gewone tekst, soms JSON) */
    static final String ZM_TOKEN_JS = "(function(){var t='';try{t=localStorage.getItem('activeToken')||'';}catch(e){return '';}"
            + "try{var v=JSON.parse(t);if(typeof v==='string')return v;if(v&&typeof v==='object')return v.access_token||v.token||'';}catch(e){}return t;})()";

    /**
     * Zermelo openen zoals de link op het portaal doet (https://ichthus.zportal.nl/). Je logt in met je schoolaccount
     * ("ingelogd blijven" zetten we zelf aan); daarna zet de Zermelo-webapp zijn toegangssleutel in localStorage.
     * Die lezen we elke 250 ms uit en dan sluit het venster vanzelf.
     * silent: zonder venster (om een verlopen login stil te vernieuwen); lukt dat niet binnen 25 s, dan stoppen we.
     */
    void startZermeloSso(String url, boolean silent) {
        if (zermeloWeb != null) closeZermelo(null);
        WebView zw = new WebView(this);
        zermeloWeb = zw;
        zw.setBackgroundColor(Color.WHITE);
        WebSettings s = zw.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(zw, true);
        final boolean[] handled = { false }, away = { false };
        final String[] prev = { null };
        zw.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String scheme = req.getUrl().getScheme();
                return !("http".equals(scheme) || "https".equals(scheme));
            }

            @Override
            public void onPageStarted(WebView view, String u, android.graphics.Bitmap icon) {
                Uri p = Uri.parse(u);
                String h = p.getHost();
                if (h == null || !h.endsWith(".zportal.nl")) { away[0] = true; return; }
                rememberZermelo(view);
                /* terug van het inloggen bij school (Microsoft): Zermelo zelf hoef je niet te zien, de app neemt het over
                   zodra de sleutel er is. Lukt dat niet binnen 15 s, dan toch weer laten zien (met eventuele foutmelding) */
                if (!silent && (away[0] || p.getQueryParameter("code") != null)) {
                    view.setAlpha(0f);
                    view.postDelayed(() -> { if (!handled[0] && zermeloWeb == view) view.setAlpha(1f); }, 15000);
                }
            }

            @Override
            public void onPageFinished(WebView view, String u) {
                String h = u == null ? null : Uri.parse(u).getHost();
                if (h != null && h.endsWith(".zportal.nl")) rememberZermelo(view);
            }

            /* stopt de WebView-renderer terwijl dit inlogvenster open is: alleen dit venster sluiten, niet de hele app */
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                runOnUiThread(() -> closeZermelo(silent ? null : "Inloggen bij Zermelo werd onderbroken. Probeer het opnieuw."));
                return true;
            }
        });
        final int[] empty = { 0 }; // hoe vaak achter elkaar we al in Zermelo zijn zonder sleutel
        final boolean[] retried = { false };
        final boolean[] cleared = { false };
        Runnable poll = new Runnable() {
            @Override
            public void run() {
                if (handled[0] || zermeloWeb != zw) return;
                String u = zw.getUrl();
                String host = u == null ? null : Uri.parse(u).getHost();
                boolean onApp = host != null && host.endsWith(".zportal.nl") && Uri.parse(u).getPath() != null && Uri.parse(u).getPath().startsWith("/app");
                /* na het inloggen bij school toont Zermelo een keuzescherm (WebApp, Ingelogd blijven): daar zelf op WebApp
                   tikken. Dat scherm is verborgen, dus anders wachtte het op een tik die je niet kon zien */
                if (host != null && host.endsWith(".zportal.nl") && !onApp) zw.evaluateJavascript(ZM_CHOOSE_JS, null);
                if (onApp) {
                    zw.evaluateJavascript(ZM_TOKEN_JS, res -> {
                        String token = res == null ? "" : res.replace("\"", "").trim();
                        if (handled[0] || zermeloWeb != zw) return;
                        if (!token.matches("[A-Za-z0-9._-]{10,}")) {
                            /* 4 s in Zermelo en nog geen sleutel: dan was "ingelogd blijven" te laat aangezet. Eén keer
                               opnieuw beginnen (gaat snel, je bent al ingelogd bij school); nu bewaart Zermelo hem wel */
                            if (++empty[0] >= 16 && !retried[0] && away[0]) { retried[0] = true; rememberZermelo(zw); zw.loadUrl(url); }
                            return;
                        }
                        /* nog de oude (verlopen) sleutel van vorige keer: die telt niet, anders sloot het venster meteen
                           (een flits) en vroeg de app daarna weer om in te loggen. Eén keer weggooien en opnieuw beginnen,
                           dan logt Zermelo echt opnieuw in en komt er een nieuwe sleutel */
                        if (token.equals(prev[0])) {
                            if (!cleared[0]) { cleared[0] = true; zw.evaluateJavascript(ZM_CLEAR_JS, x -> { if (zermeloWeb == zw && !handled[0]) { rememberZermelo(zw); zw.loadUrl(url); } }); }
                            return;
                        }
                        handled[0] = true;
                        String school = host.substring(0, host.indexOf('.'));
                        closeZermelo(null);
                        linkZermelo(school, token, url);
                    });
                }
                zw.postDelayed(this, 250); // vaak kijken: dan sluit het venster meteen als je bent ingelogd
            }
        };
        prev[0] = GradeChecker.prefs(this).getString("zm_token", null);
        if (!silent) {
            root.addView(zw, new android.widget.FrameLayout.LayoutParams(-1, -1));
        } else {
            zw.postDelayed(() -> {
                if (!handled[0] && zermeloWeb == zw) { closeZermelo(null); zmFailed("Opnieuw inloggen bij Zermelo lukte niet vanzelf. Koppel opnieuw in Meer."); }
            }, 25000);
        }
        zw.loadUrl(url);
        zw.postDelayed(poll, 500);
    }

    /* "Ingelogd blijven" van Zermelo alvast aanzetten. Zonder dat bewaart Zermelo zijn sleutel nergens (alleen zolang de
       pagina open is) en kan de app hem niet overnemen: dan bleef je in Zermelo hangen */
    static final String ZM_REMEMBER_JS = "try{localStorage.setItem('rememberMe','true')}catch(e){}";
    static final String ZM_CLEAR_JS = "(function(){try{localStorage.removeItem('activeToken')}catch(e){}})()";

    static void rememberZermelo(WebView v) { v.evaluateJavascript(ZM_REMEMBER_JS, null); }

    /* het keuzescherm van Zermelo na het inloggen: "Ingelogd blijven" aan en dan op "WebApp" tikken (één keer per pagina) */
    static final String ZM_CHOOSE_JS = "(function(){if(window.__crhChose)return;"
            + "var b=document.evaluate(\"//*[normalize-space(text())='Ingelogd blijven']\",document,null,9,null).singleNodeValue;"
            + "var w=document.evaluate(\"//*[normalize-space(text())='WebApp']\",document,null,9,null).singleNodeValue;"
            + "if(!b||!w)return;window.__crhChose=1;"
            + "var c=document.querySelector('input[type=checkbox]');if(c&&!c.checked)c.click();"
            + "try{localStorage.setItem('rememberMe','true')}catch(e){}"
            + "(w.closest('a,button,[onclick],[role=button]')||w).click();})()";

    /* sleutel controleren met users/~me en dan opslaan voor de app en de achtergrondcontrole */
    void linkZermelo(String school, String token, String url) {
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new java.net.URL("https://" + school + ".zportal.nl/api/v3/users/~me?access_token=" + java.net.URLEncoder.encode(token, "UTF-8")).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(20000);
                int code = c.getResponseCode();
                c.disconnect();
                if (code != 200) throw new java.io.IOException("Zermelo accepteerde de login niet (" + code + ")");
                GradeChecker.setZermeloSso(getApplicationContext(), school, token, url);
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__cpZmLinked && window.__cpZmLinked('" + school.replaceAll("[^a-z0-9-]", "") + "','" + token + "','sso')", null); });
                try { GradeChecker.checkZermelo(getApplicationContext(), false); } catch (Throwable ignored) { }
            } catch (Throwable t) {
                zmFailed("Inloggen bij Zermelo lukte niet: " + t.getMessage());
            }
        }).start();
    }

    void closeZermelo(String cancelMsg) {
        WebView zw = zermeloWeb;
        zermeloWeb = null;
        if (zw == null) return;
        if (zw.getParent() != null) root.removeView(zw);
        zw.stopLoading();
        zw.post(zw::destroy);
        if (cancelMsg != null) zmFailed(cancelMsg);
    }

    void zmFailed(String msg) {
        String safe = msg == null ? "" : msg.replace("\\", "").replace("'", "’").replace("\n", " ");
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript("window.__cpZmFailed && window.__cpZmFailed('" + safe + "')", null); });
    }

    void askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            runOnUiThread(() -> requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, 1));
        }
    }

    /* statusbalk en navigatiebalk in de kleur van het thema */
    void applyBars(boolean light) {
        int bg = light ? 0xFFF3F1EC : 0xFF0D0C0A;
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(light ? 0xFFFFFFFF : 0xFF0D0C0A);
        if (web != null) web.setBackgroundColor(bg);
        /* Android 15+ tekent de app achter de statusbalk (de kleur hierboven telt dan niet meer): dan is de achtergrond
           van het venster zelf zichtbaar. Die ook in de kleur van het thema, anders staat er een witte balk bij Zwart */
        if (root != null) root.setBackgroundColor(bg);
        getWindow().getDecorView().setBackgroundColor(bg);
        int flags = getWindow().getDecorView().getSystemUiVisibility();
        int lightFlags = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | (Build.VERSION.SDK_INT >= 26 ? android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
        getWindow().getDecorView().setSystemUiVisibility(light ? flags | lightFlags : flags & ~lightFlags);
    }
}
