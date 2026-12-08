import UIKit
import WebKit

/* Hetzelfde idee als MainActivity op Android: het portaal laden, app.js erin zetten en het portaal zelf verbergen. */
final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    nonisolated static let portalHost = "leerlingen.ichthuscollege.nl"
    nonisolated static let startURL = URL(string: "https://\(portalHost)/portaal/mijn_info/cijfers_en_examendossier")!
    nonisolated static let shellURL = URL(string: "https://\(portalHost)/portaal/ichthusplus")!

    var web: WKWebView!
    var bridge: Bridge!
    var zermelo: ZermeloLogin?
    private var currentURL: URL?
    private var bottom: NSLayoutConstraint!
    private var started = false // de pagina pas laden als je de app echt opent, niet bij een achtergrondcontrole
    private var ready = false // app.js draait
    private var pendingTab: String? // op een melding of de widget getikt voordat de app klaar was
    private var mark: UIImageView! // het logo van het opstartscherm
    private var firstReveal = true // de logo-overgang alleen bij het openen; later (opnieuw laden) gewoon overvloeien

    override var preferredStatusBarStyle: UIStatusBarStyle { Prefs.theme == "dark" ? .lightContent : .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.background()
        bridge = Bridge(controller: self)

        // het visje (zoals het opstartscherm) zolang de app nog laadt
        mark = UIImageView(image: UIImage(named: "LaunchMark"))
        mark.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(mark)
        NSLayoutConstraint.activate([mark.centerXAnchor.constraint(equalTo: view.centerXAnchor), mark.centerYAnchor.constraint(equalTo: view.centerYAnchor)])

        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        cfg.mediaTypesRequiringUserActionForPlayback = .all
        let uc = cfg.userContentController
        uc.addUserScript(WKUserScript(source: Bridge.shimJS, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        uc.addUserScript(WKUserScript(source: Self.appScript(), injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        uc.addUserScript(WKUserScript(source: Self.loginCSS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        uc.add(WeakHandler(self), name: "cpReady")
        uc.add(WeakHandler(self), name: "cpRetry")

        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = Theme.background()
        web.alpha = 0 // tot de app klaar is zie je het opstartscherm, niet het portaal
        // de pagina zelf mag niet scrollen of zoomen: alleen de lijsten in de app scrollen
        web.scrollView.bounces = false
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        bottom = web.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            bottom,
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        // toetsenbord: de app wordt kleiner (zoals op Android), zodat het tekstvak en de knoppen erboven blijven
        NotificationCenter.default.addObserver(self, selector: #selector(keyboard(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboard(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)

        // terugvegen vanaf de linkerrand = de terugknop van Android
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edgeBack(_:)))
        edge.edges = .left
        view.addGestureRecognizer(edge)

        // gestart door iOS voor een achtergrondcontrole: nog niks laden (dat kost tijd en zou meldingen "wegkijken")
        if UIApplication.shared.applicationState != .background { startIfNeeded() }
    }

    func startIfNeeded() {
        if started || web == nil { return }
        started = true
        start()
    }

    /* naar een tabblad: meteen als de app al draait, anders zodra hij klaar is */
    func openTab(_ tab: String) {
        let t = tab.filter { $0.isLetter && $0.isLowercase }
        if ready { js("window.__cpApp && window.__cpApp.go('\(t)')") } else { pendingTab = t }
    }

    /* al eens ingelogd: meteen de app in een lege pagina op het adres van het portaal (zelfde cookies en opslag).
       Is de sessie verlopen, dan laadt de app zelf het echte portaal. */
    func start() {
        ready = false
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
            let loggedIn = cookies.contains { Self.portalHost.hasSuffix($0.domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))) }
            DispatchQueue.main.async {
                if loggedIn {
                    self.web.loadHTMLString("<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1, maximum-scale=1'></head><body></body></html>", baseURL: Self.shellURL)
                } else {
                    self.web.load(URLRequest(url: Self.startURL))
                }
            }
        }
    }

    func loadStart() { ready = false; web.load(URLRequest(url: Self.startURL)) }

    /* inlogpagina van Microsoft: het logo van school niet tonen, en een algemene voorbeeldtekst in het e-mailveld.
       De app leest niks uit de velden, dus ziet je e-mailadres en wachtwoord niet (zoals hideLoginLogo op Android) */
    nonisolated static let loginCSS = """
    (function () {
      var h = location.hostname;
      if (!/(^|\\.)(login\\.microsoftonline\\.com|login\\.microsoft\\.com|login\\.live\\.com)$/.test(h) || document.getElementById('wsp-hide')) return;
      var s = document.createElement('style');
      s.id = 'wsp-hide';
      s.textContent = 'img.logo,.logo img,#bannerLogo,.banner-logo,img[data-bind*="bannerLogo"]{display:none!important}'
        + '.background-image,.backgroundImage,.background-image-holder{background-image:none!important}';
      (document.head || document.documentElement).appendChild(s);
      // alleen de grijze voorbeeldtekst in het e-mailveld; wat je typt leest de app niet.
      // In Safari tekent Microsoft die tekst als los vakje over het veld (div.placeholder): dan dat vakje aanpassen,
      // en niet ook nog het veld, anders staan de twee teksten over elkaar
      var ph = function () {
        var t = 'gebruikersnaam@school.nl';
        var i = document.querySelector('input[name=loginfmt],input[type=email]');
        if (i && i.placeholder && i.placeholder !== t) i.placeholder = t;
        var d = document.querySelector('.placeholderContainer .placeholder');
        if (d && d.textContent !== t) d.textContent = t;
      };
      ph();
      new MutationObserver(ph).observe(document.documentElement, { childList: true, subtree: true });
    })();
    """

    static func isPortal(_ url: URL?) -> Bool {
        guard let u = url, u.host?.lowercased() == portalHost else { return false }
        return !u.path.hasPrefix("/oidc")
    }

    /* app.js met de plaatjes en lettertypes als data-URL ervoor (WKWebView kan /__ichthusplus/ niet onderscheppen) */
    static func appScript() -> String {
        let base = Bundle.main.resourceURL!.appendingPathComponent("web")
        let js = (try? String(contentsOf: base.appendingPathComponent("app.js"), encoding: .utf8)) ?? ""
        var assets: [String: String] = [:]
        let types = ["woff2": "font/woff2", "png": "image/png", "svg": "image/svg+xml", "mp3": "audio/mpeg"]
        for dir in ["fonts", "themes"] {
            let files = (try? FileManager.default.contentsOfDirectory(atPath: base.appendingPathComponent(dir).path)) ?? []
            for f in files {
                guard let mime = types[(f as NSString).pathExtension.lowercased()],
                      let data = try? Data(contentsOf: base.appendingPathComponent(dir).appendingPathComponent(f)) else { continue }
                assets["\(dir)/\(f)"] = "data:\(mime);base64,\(data.base64EncodedString())"
            }
        }
        let map = (try? JSONSerialization.data(withJSONObject: assets)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return """
        if (location.hostname === '\(portalHost)' && location.pathname.indexOf('/oidc') !== 0) {
          window.__cpPlatform = 'ios';
          // lang indrukken op een plaatje of link: geen iOS-menuutje (zoals een app, niet als een website)
          document.documentElement.style.webkitTouchCallout = 'none';
          window.__cpAssets = \(map);
          if (location.pathname.indexOf('/portaal/ichthusplus') === 0) window.__cpShell = true;
          // ook als app.js bij het starten een fout geeft: de app laten zien, niet op het visje blijven hangen
          try {
          \(js)
          } catch (e) { console.error(e); }
          try { window.webkit.messageHandlers.cpReady.postMessage(1); } catch (e) {}
        }
        """
    }

    // MARK: - zichtbaar maken

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        // alleen de foutpagina van de app zelf (hoofdvenster) mag opnieuw laten proberen, geen ingebedde pagina
        if message.name == "cpRetry" { if message.frameInfo.isMainFrame { web.alpha = 0; start() }; return }
        guard message.name == "cpReady", Self.isPortal(message.frameInfo.request.url ?? web.url) || web.url == Self.shellURL else { return }
        ready = true
        if let t = pendingTab { pendingTab = nil; js("window.__cpApp ? window.__cpApp.go('\(t)') : (window.__cpStartTab='\(t)')") }
        // eerst de inlog vasthouden (ook als je de app meteen weer sluit), dan wat je al ziet onthouden,
        // zodat dat later geen melding meer geeft. Niet als iOS ons op de achtergrond draait: dat doet Background zelf.
        if UIApplication.shared.applicationState != .background {
            Task.detached {
                await Portal.persistCookies()
                try? await Checker.runAll(notify: false)
            }
        }
        NSLog("C.R.H opstarttijd: %d ms tot de app klaar is", Int(Date().timeIntervalSince(AppDelegate.launched) * 1000))
        // de eerste keer: de app komt tevoorschijn door het logo heen; daarna (opnieuw laden) zacht overvloeien
        if firstReveal && web.alpha == 0 && mark.superview != nil && view.bounds.width > 0 {
            firstReveal = false
            logoReveal()
        } else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
                UIView.animate(withDuration: 0.22) { self.web.alpha = 1 }
            }
        }
    }

    /* zoals op Android: het opstartscherm krijgt een venster in de vorm van het logo (afgerond vierkant). Eerst wordt het
       logo van binnen doorzichtig, zodat je de app in het logo ziet, daarna groeit dat venster tot het hele scherm.
       Het gat is een masker dat iOS zelf animeert: dat blijft soepel, ook als de app net druk aan het opstarten is */
    private func logoReveal() {
        let b = view.bounds, c = CGPoint(x: b.midX, y: b.midY)
        let side0 = mark.bounds.width * 358 / 640 // het vierkant in het logo-plaatje (358 van 640 pixels)
        let side1 = 2.2 * hypot(b.width / 2, b.height / 2) // groot genoeg dat ook de afgeronde hoeken buiten beeld zijn
        func path(_ s: CGFloat) -> CGPath {
            let p = UIBezierPath(rect: b)
            p.append(UIBezierPath(roundedRect: CGRect(x: c.x - s / 2, y: c.y - s / 2, width: s, height: s), cornerRadius: s * 0.223))
            return p.cgPath
        }
        // achtergrond van het opstartscherm, met het gat, boven de app; het logo daar weer bovenop
        let cover = UIView(frame: b)
        cover.backgroundColor = view.backgroundColor
        cover.isUserInteractionEnabled = false
        let m = CAShapeLayer()
        m.fillRule = .evenOdd
        m.path = path(side0)
        cover.layer.mask = m
        view.addSubview(cover)
        view.bringSubviewToFront(mark)
        web.alpha = 1
        // twee beeldjes wachten: dan heeft de app zich onder het logo getekend voordat het venster opengaat
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
            let curve = CAMediaTimingFunction(controlPoints: 0.75, 0, 0.25, 1)
            CATransaction.begin()
            CATransaction.setCompletionBlock {
                cover.removeFromSuperview()
                // het logo terug achter de app, voor als hij later opnieuw moet laden
                self.mark.layer.removeAllAnimations()
                self.mark.transform = .identity
                self.mark.alpha = 1
                self.view.insertSubview(self.mark, belowSubview: self.web)
            }
            let a = CABasicAnimation(keyPath: "path")
            a.fromValue = path(side0)
            a.toValue = path(side1)
            a.duration = 0.72
            a.timingFunction = curve
            m.path = path(side1)
            m.add(a, forKey: "open")
            // het logo groeit mee met het venster en wordt in het eerste stuk doorzichtig
            let k = side1 / side0
            let grow = CABasicAnimation(keyPath: "transform.scale")
            grow.fromValue = 1
            grow.toValue = k
            grow.duration = 0.72
            grow.timingFunction = curve
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 1
            fade.toValue = 0
            fade.duration = 0.3
            fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            self.mark.layer.opacity = 0
            self.mark.layer.transform = CATransform3DMakeScale(k, k, 1)
            self.mark.layer.add(grow, forKey: "grow")
            self.mark.layer.add(fade, forKey: "fade")
            CATransaction.commit()
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        currentURL = webView.url
        webView.layer.removeAllAnimations()
        webView.alpha = 0
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let url = webView.url
        currentURL = url
        if Self.isPortal(url) || url == Self.shellURL { return }
        // nog een keer, zoals Android bij elke pagina (doet niks als hij er al staat)
        webView.evaluateJavaScript(Self.loginCSS, completionHandler: nil)
        // een inlogpagina pas laten zien als hij blijft staan (dus echt iets van je vraagt), niet als hij meteen doorstuurt
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            if self.web.url == url && !webView.isLoading { webView.alpha = 1 }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { return decisionHandler(.allow) }
        if ["http", "https", "about", "data", "blob"].contains(scheme) { return decisionHandler(.allow) }
        // een andere app openen (bijv. SideStore of mail) mag alleen vanuit het hoofdvenster, niet vanuit een ingebedde pagina
        if action.targetFrame?.isMainFrame ?? true { UIApplication.shared.open(url) }
        decisionHandler(.cancel)
    }

    /* links die een nieuw venster willen: gewoon in hetzelfde venster openen (zoals op Android) */
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.targetFrame == nil { webView.load(action.request) }
        return nil
    }

    /* laden mislukt (geen internet, of een beveiligde verbinding die niet lukt): niet op het visje blijven hangen */
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { loadFailed(error) }

    private func loadFailed(_ error: Error) {
        let e = error as NSError
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return } // gewoon doorgestuurd
        if e.domain == "WebKitErrorDomain" && e.code == 102 { return } // geen pagina (bijv. een download)
        let why = e.code == NSURLErrorNotConnectedToInternet ? "Je hebt geen internet." :
            [NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasBadDate].contains(e.code)
            ? "De beveiligde verbinding met het portaal lukte niet (zit je op een netwerk dat verkeer onderschept?)." : "Het portaal reageert niet."
        let dark = Prefs.theme == "dark"
        let html = """
        <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
        <style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:0 28px;
        box-sizing:border-box;font:16px -apple-system,system-ui,sans-serif;text-align:center;background:\(dark ? "#0d0c0a" : "#f3f1ec");color:\(dark ? "#f3f1ec" : "#1a1814")}
        h1{font-size:22px;margin:0}p{margin:0;opacity:.7;line-height:1.45}
        button{margin-top:8px;font:700 16px -apple-system,system-ui;padding:14px 28px;border:0;border-radius:14px;background:#ffd34d;color:#1a1814}</style></head>
        <body><h1>Geen verbinding</h1><p>\(why)</p><p style="font-size:13px">(\(e.code))</p>
        <button onclick="window.webkit.messageHandlers.cpRetry.postMessage(1)">Opnieuw</button></body></html>
        """
        web.loadHTMLString(html, baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { UIView.animate(withDuration: 0.2) { self.web.alpha = 1 } }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // de webpagina is gestopt (bijv. weinig geheugen): stil opnieuw starten, en onthouden voor de ontwikkelaar (zoals Android)
        CrashLog.append("WebView-proces gestopt (niet fataal, de app is opnieuw gestart)")
        webView.alpha = 0
        start()
    }

    // MARK: - brug en dialoogjes

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        if prompt == Bridge.marker {
            // alleen het portaal zelf mag de app aanspreken
            guard frame.isMainFrame, frame.securityOrigin.host.lowercased() == Self.portalHost else { return completionHandler(nil) }
            return completionHandler(bridge.handle(defaultText ?? ""))
        }
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Annuleren", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Annuleren", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }

    /* JavaScript in de app uitvoeren (altijd los van een lopende brug-aanroep, anders loopt de pagina vast) */
    func js(_ code: String) {
        DispatchQueue.main.async { self.web?.evaluateJavaScript(code, completionHandler: nil) }
    }

    func applyTheme(_ mode: String) {
        UIView.animate(withDuration: 0.2) {
            self.view.backgroundColor = Theme.background(mode)
            self.web.backgroundColor = Theme.background(mode)
        }
        setNeedsStatusBarAppearanceUpdate()
    }

    @objc private func keyboard(_ n: Notification) {
        guard let end = (n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let hiding = n.name == UIResponder.keyboardWillHideNotification
        // hoeveel het toetsenbord over de app heen komt (boven de veilige rand onderaan)
        let overlap = hiding ? 0 : max(0, view.bounds.maxY - view.convert(end, from: nil).minY - view.safeAreaInsets.bottom)
        if bottom.constant == -overlap { return }
        bottom.constant = -overlap
        let dur = n.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        UIView.animate(withDuration: dur) { self.view.layoutIfNeeded() }
    }

    @objc private func edgeBack(_ g: UIScreenEdgePanGestureRecognizer) {
        guard g.state == .recognized else { return }
        if let z = zermelo, z.visible { z.cancel(); return }
        web.evaluateJavaScript("(window.__cpBack && window.__cpBack()) ? 'yes' : 'no'") { res, _ in
            if (res as? String) == "yes" { return }
            if !Self.isPortal(self.web.url) && self.web.canGoBack { self.web.goBack() }
        }
    }
}

/* WKUserContentController houdt zijn handler vast; zo blijft de controller niet eeuwig in het geheugen */
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(uc, didReceive: message)
    }
}
