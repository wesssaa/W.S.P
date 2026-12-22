import WidgetKit
import SwiftUI

/*
 Widget "volgende les", zoals NextLessonWidget op Android: je les van nu of je volgende les, het lokaal en of hij uitvalt.
 De app zet de lessen in een gedeelde opslag (app group); SideStore past de naam van die groep aan en zet hem in ALTAppGroups.
 */
enum Shared {
    /* widget met witte achtergrond? (Meer → Thema → Widget); standaard zwart */
    static var light: Bool { defaults?.string(forKey: "w_theme") == "light" }
    /* hoe dicht de achtergrond is (Meer → Thema → Widget): 1 = dicht, 0 = doorzichtig */
    static var opacity: Double { (defaults?.object(forKey: "w_alpha") as? Int).map { Double(max(0, min(100, $0))) / 100 } ?? 1 }

    /* één keer opzoeken: het profiel lezen kost tijd, en de widget vraagt dit voor elk van de ±150 standen in een tijdlijn */
    static let defaults: UserDefaults? = group.flatMap { UserDefaults(suiteName: $0) }

    /* de echte naam van de groep (SideStore maakt er group.nl.cijferpacks.app.<team> van): eerst ALTAppGroups, dan het profiel
       in de widget zelf. Alleen een groep waar iOS echt toegang toe geeft telt, anders leest de widget iets anders dan de app schrijft */
    static let group: String? = {
        var names = (Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String]) ?? []
        names += profileGroups()
        names.append("group.nl.cijferpacks.app")
        return names.first { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) != nil }
    }()

    static func profileGroups() -> [String] {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url),
              let a = data.range(of: Data("<?xml".utf8)),
              let b = data.range(of: Data("</plist>".utf8), in: a.lowerBound..<data.endIndex),
              let p = (try? PropertyListSerialization.propertyList(from: Data(data[a.lowerBound..<b.upperBound]), format: nil)) as? [String: Any],
              let ent = p["Entitlements"] as? [String: Any] else { return [] }
        return ent["com.apple.security.application-groups"] as? [String] ?? []
    }
}

struct Lesson {
    let s: Date, e: Date, vak: String, lok: String, uur: String, uit: Bool
    var label: String { vak.isEmpty ? "Les" : vak.uppercased() }
}

struct Entry: TimelineEntry {
    let date: Date
    let when: String
    let vak: String
    let lok: String
    let info: String
    let next: String?
    let uit: Bool
    let accent: Color
    var light: Bool = false // achtergrond wit (Meer → Thema → Widget) in plaats van zwart
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry {
        Entry(date: Date(), when: "Straks om 10:40, 4e uur", vak: "EN", lok: "b112", info: "4e uur, 10:40–11:25", next: "Daarna WI in a138, 5e uur", uit: false, accent: .yellow, light: Shared.light)
    }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : entry(at: Date(), lessons()))
    }

    /* een stand per 5 minuten (voor "nog x min") en op elke begin- en eindtijd, voor de komende 12 uur */
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let all = lessons(), now = Date()
        var times = Set<Date>([now])
        var t = now
        while t < now.addingTimeInterval(12 * 3600) { t = t.addingTimeInterval(300); times.insert(t) }
        for l in all where l.s > now && l.s < now.addingTimeInterval(12 * 3600) { times.insert(l.s); times.insert(l.e) }
        let entries = times.sorted().map { entry(at: $0, all) }
        completion(Timeline(entries: entries, policy: .atEnd))
    }

    func lessons() -> [Lesson] {
        guard let d = Shared.defaults?.string(forKey: "w_lessons")?.data(using: .utf8),
              let a = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]] else { return [] }
        let ms = { (v: Any?) -> Date in Date(timeIntervalSince1970: ((v as? NSNumber)?.doubleValue ?? 0) / 1000) }
        return a.map { Lesson(s: ms($0["s"]), e: ms($0["e"]), vak: $0["vak"] as? String ?? "", lok: $0["lok"] as? String ?? "",
                              uur: ($0["uur"] as? String) ?? ($0["uur"] as? NSNumber)?.stringValue ?? "", uit: $0["uit"] as? Bool ?? false) }
            .sorted { $0.s < $1.s }
    }

    /* de vakantie of vrije dag van die dag: (titel, zegt de titel zelf dat je vrij bent) */
    func freeDay(_ now: Date) -> (t: String, v: Bool)? {
        guard let d = Shared.defaults?.string(forKey: "w_free")?.data(using: .utf8),
              let a = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]] else { return nil }
        let from = Calendar.current.startOfDay(for: now).timeIntervalSince1970 * 1000, until = from + 86_400_000
        let today = a.filter { (($0["s"] as? NSNumber)?.doubleValue ?? 0) < until && (($0["e"] as? NSNumber)?.doubleValue ?? 0) > from }
        guard let f = today.first(where: { $0["v"] as? Bool == true }) ?? today.first else { return nil }
        return (f["t"] as? String ?? "Vrij", f["v"] as? Bool ?? false)
    }

    func entry(at now: Date, _ all: [Lesson]) -> Entry {
        let light = Shared.light
        let accent = Color(readableHex: Shared.defaults?.string(forKey: "w_accent") ?? "", onLight: light)
            ?? Color(readableHex: "#FFD34D", onLight: light) ?? .yellow
        // lessen die uitvallen tellen als "nu" niet mee
        var cur: Lesson?, next: Lesson?, after: Lesson?
        for l in all where l.e > now {
            if l.s <= now && cur == nil && !l.uit { cur = l; continue }
            if l.s > now { if next == nil { next = l } else if after == nil { after = l; break } }
        }
        /* wat en waar je daarna hebt (zoals op Android): "Daarna AK in b151, 3e uur"; uitval: "Daarna AK, valt uit" */
        let daarna = { (l: Lesson) -> String in
            if l.uit { return "Daarna \(l.label), valt uit" }
            return "Daarna \(l.label)" + (l.lok.isEmpty ? "" : " in \(l.lok)") + ", " + (l.uur.isEmpty ? "om \(time(l.s))" : "\(l.uur)e uur")
        }
        /* vakantie of vrije dag: geen les vandaag en de agenda zegt waarom (zoals op Android) */
        let hadToday = all.contains { !$0.uit && Calendar.current.isDate($0.s, inSameDayAs: now) }
        let weerLes = all.first { $0.s > now && !$0.uit } // de eerste les die doorgaat
        if !hadToday, let f = freeDay(now), f.v || weerLes != nil {
            let weer = weerLes.map { "Weer les \(dayWord($0.s, now).lowercased()) om \(time($0.s))" } ?? "Geniet ervan"
            return Entry(date: now, when: f.t, vak: "Vrij", lok: "", info: weer, next: nil, uit: false, accent: accent, light: light)
        }
        if let c = cur {
            let left = max(1, Int((c.e.timeIntervalSince(now) + 59) / 60))
            return Entry(date: now, when: "Nu, \(uurUp(c))nog \(left) min", vak: c.label, lok: c.lok, info: info(c), next: next.flatMap { Calendar.current.isDate($0.s, inSameDayAs: now) ? daarna($0) : nil }, uit: false, accent: accent, light: light)
        }
        if let n = next {
            /* "Straks om 10:40, 4e uur" / "Morgen om 08:50, 2e uur" */
            let day: String = Calendar.current.isDate(n.s, inSameDayAs: now) ? "Straks" : dayWord(n.s, now).prefix(1).uppercased() + dayWord(n.s, now).dropFirst()
            let when = day + " om " + time(n.s) + (n.uur.isEmpty ? "" : ", \(n.uur)e uur")
            let a = after.flatMap { Calendar.current.isDate($0.s, inSameDayAs: n.s) ? daarna($0) : nil }
            return Entry(date: now, when: when, vak: n.label, lok: n.uit ? "" : n.lok, info: info(n), next: a, uit: n.uit, accent: accent, light: light)
        }
        /* leeg maar wel opgehaald = geen les, niet "nog laden" */
        let loaded = Shared.defaults?.object(forKey: "w_lessons") != nil
        let weekend = !hadToday && loaded && Calendar.current.isDateInWeekend(now)
        return Entry(date: now, when: weekend ? "Weekend" : "C.R.H", vak: !loaded ? "Rooster" : weekend ? "Vrij" : "Geen les", lok: "",
                     info: !loaded ? "Open de app om je rooster te laden" : hadToday ? "Je bent klaar voor vandaag" : "Open de app voor je rooster",
                     next: nil, uit: false, accent: accent, light: light)
    }

    /* "3e uur, " bovenaan tijdens een les, zoals op Android (leeg als het uur onbekend is) */
    func uurUp(_ l: Lesson) -> String { l.uur.isEmpty ? "" : "\(l.uur)e uur, " }

    func info(_ l: Lesson) -> String { (l.uur.isEmpty ? "" : "\(l.uur)e uur, ") + "\(time(l.s))–\(time(l.e))" + (l.uit ? ", valt uit" : "") }

    func time(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: d)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }

    func dayWord(_ d: Date, _ now: Date) -> String {
        let diff = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: now), to: Calendar.current.startOfDay(for: d)).day ?? 0
        if diff == 1 { return "morgen" }
        /* verder dan een week (na een vakantie): "ma 4 jan" */
        if diff > 6 {
            let f = DateFormatter()
            f.locale = Locale(identifier: "nl_NL")
            f.dateFormat = "EE d MMM"
            return f.string(from: d).replacingOccurrences(of: ".", with: "")
        }
        return ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"][Calendar.current.component(.weekday, from: d) - 1]
    }
}

struct WidgetView: View {
    @Environment(\.widgetFamily) var family
    let e: Entry

    var body: some View {
        content
            .widgetURL(URL(string: "ichthusplus://rooster"))
            .modifier(Background(light: e.light))
            // tekstkleuren (primary/secondary) volgen de gekozen achtergrond, niet de donkere modus van de iPhone
            .environment(\.colorScheme, e.light ? .light : .dark)
    }

    @ViewBuilder var content: some View {
        switch family {
        case .accessoryInline:
            // één regel boven de klok op het toegangsscherm
            Text(e.vak == "Rooster" ? "C.R.H" : e.vak == "Geen les" ? "Geen les" : e.vak == "Vrij" ? "Vrij · \(e.when)" : "\(e.vak)\(e.uit ? " valt uit" : e.lok.isEmpty ? "" : " in " + e.lok), \(e.when.replacingOccurrences(of: "Straks om ", with: ""))")
        case .accessoryCircular:
            VStack(spacing: 0) {
                Text(e.vak).font(.system(size: 15, weight: .heavy)).minimumScaleFactor(0.5).lineLimit(1)
                Text(e.uit ? "UIT" : e.lok).font(.system(size: 10, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.6)
            }
            .padding(4)
            .modifier(CircleBackground())
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(e.when).font(.system(size: 11, weight: .bold)).lineLimit(1).widgetAccentable()
                Text(e.vak + (e.lok.isEmpty ? "" : " · " + e.lok)).font(.system(size: 15, weight: .heavy)).lineLimit(1)
                /* toegangsscherm: op de derde regel wat en waar je daarna hebt (als dat er is), anders de tijden */
                Text(e.uit ? "Valt uit" : e.next ?? e.info).font(.system(size: 11)).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 4) {
                Text(e.when).font(.system(size: 12, weight: .bold)).foregroundColor(e.accent).lineLimit(family == .systemSmall ? 2 : 1)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(e.vak).font(.system(size: family == .systemSmall ? 28 : 32, weight: .heavy, design: .rounded)).lineLimit(1).minimumScaleFactor(0.6)
                    if !e.lok.isEmpty { Text(e.lok).font(.system(size: 15, weight: .semibold, design: .monospaced)).foregroundColor(.secondary).lineLimit(1) }
                }
                if e.uit {
                    Text("VALT UIT").font(.system(size: 10, weight: .heavy)).foregroundColor(.white)
                        .padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(Color.red))
                }
                Text(e.info).font(.system(size: 12, weight: .medium)).foregroundColor(.secondary).lineLimit(family == .systemSmall ? 2 : 1)
                Spacer(minLength: 0)
                if let n = e.next { Text(n).font(.system(size: 11)).foregroundColor(.secondary).lineLimit(family == .systemSmall ? 2 : 1) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

/* iOS 17 wil de achtergrond via containerBackground; oudere versies gewoon met padding (niet op het toegangsscherm) */
struct Background: ViewModifier {
    @Environment(\.widgetFamily) var family
    let light: Bool
    func body(content: Content) -> some View {
        let lock = [WidgetFamily.accessoryInline, .accessoryCircular, .accessoryRectangular].contains(family)
        let bg = (light ? Color.white : Color(red: 0.067, green: 0.067, blue: 0.078)).opacity(Shared.opacity)
        if #available(iOS 17, *) {
            content.containerBackground(for: .widget) { lock ? Color.clear : bg }
        } else if lock {
            content
        } else {
            content.padding().background(bg)
        }
    }
}

/* rond widgetje op het toegangsscherm: de standaard doorschijnende achtergrond */
struct CircleBackground: ViewModifier {
    func body(content: Content) -> some View {
        ZStack { AccessoryWidgetBackground(); content }
    }
}

@main
struct IchthusWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextLesson", provider: Provider()) { WidgetView(e: $0) }
            .configurationDisplayName("Volgende les")
            .description("Je les van nu of straks, het lokaal en of hij uitvalt.")
            .supportedFamilies(families)
    }

    var families: [WidgetFamily] {
        // ook op het toegangsscherm: onder de klok (rechthoek of rondje) en één regel erboven
        [.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular, .accessoryInline]
    }
}

extension Color {
    init?(hex: String) {
        guard hex.count == 7, hex.hasPrefix("#"), let v = UInt32(hex.dropFirst(), radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }

    /* de accentkleur, maar op een witte widget donker genoeg om te lezen (contrastnorm 4,5:1). Geel, wit of mintgroen
       vallen anders weg op wit. Zelfde tint, alleen donkerder; bijna-wit (geen kleur) wordt gewoon bijna zwart */
    init?(readableHex hex: String, onLight: Bool) {
        guard hex.count == 7, hex.hasPrefix("#"), let v = UInt32(hex.dropFirst(), radix: 16) else { return nil }
        var r = Double((v >> 16) & 0xFF) / 255, g = Double((v >> 8) & 0xFF) / 255, b = Double(v & 0xFF) / 255
        if onLight {
            func lin(_ x: Double) -> Double { x <= 0.03928 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4) }
            func onWhite() -> Double { 1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05) }
            if max(r, g, b) - min(r, g, b) < 0.08 { r = 0.07; g = 0.07; b = 0.08 }
            var n = 0
            while onWhite() < 4.5 && n < 40 { r *= 0.94; g *= 0.94; b *= 0.94; n += 1 }
        }
        self.init(red: r, green: g, blue: b)
    }
}
