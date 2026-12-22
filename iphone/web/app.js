(function () {
  'use strict';
  const HOST = 'leerlingen.ichthuscollege.nl';
  const P_CIJFERS = '/portaal/mijn_info/cijfers_en_examendossier';
  const P_HUISWERK = '/Portaal/Mijn_info/Huiswerk';
  const P_ROOSTER = '/Portaal/Roosters_en_toetsen/Lesrooster';
  const P_ABSENTIE = '/Portaal/Mijn_info/Absentie';
  const DEMO = window.__cpDemo || null; /* alleen voor de preview met voorbeelddata */
  if (location.hostname !== HOST && !DEMO) return;
  if (window.__cpApp) { window.__cpApp.refresh(); return; }

  const Native = window.CijferApp || (DEMO && DEMO.native) || null;
  /* plaatjes en lettertypes uit de app zelf; de iPhone-app kan /__ichthusplus/ niet onderscheppen en geeft ze als data-URL mee */
  const ASSETS = window.__cpAssets || null;
  const assetUrl = p => (ASSETS && ASSETS[p]) || (DEMO ? '/app/assets/' : '/__ichthusplus/') + p;
  /* iPhone-app: andere uitleg voor de widget, geen "trillen" */
  const IOS = window.__cpPlatform === 'ios';
  const IOS_WIDGET = '<p class="small"><b>Zo zet je hem neer:</b> houd een leeg plekje op je beginscherm ingedrukt → tik linksboven op <b>+</b> (of <b>Wijzig</b> → <b>Voeg widget toe</b>) → zoek <b>C.R.H</b> → kies een maat → <b>Voeg widget toe</b>. Ook op je toegangsscherm kan hij erbij.</p>';

  /* ---------- opslag ---------- */
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  let store = ls.get('cijferpacks:v1', { init: false, seen: {} });
  const saveStore = () => ls.set('cijferpacks:v1', store);
  let done = ls.get('cp:hwdone', {});
  /* afgevinkt? Jouw eigen keuze gaat voor: 1 = gemaakt, 0 = toch niet gemaakt (ook als school zegt dat het gemaakt is),
     niets = wat school zegt */
  const hwIsDone = it => !!it && (done[it.id] != null ? !!done[it.id] : !!it.gemaakt);

  /* ---------- helpers ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /* huiswerk: de titel staat er altijd helemaal; de uitleg hooguit één regel (zo breed als het scherm), met "…". Past
     die niet, dan komt er een knop "Lees meer" die alles laat zien. tHtml(tekst) en xHtml(tekst) maken de titel en de
     uitleg (al ge-escaped). Of het past, meet hwFit() nadat het op het scherm staat. Open blijft open tot de app sluit. */
  const hwOpen = new Set();
  const hwText = (id, title, txt, tHtml, xHtml) => {
    if (!txt) return tHtml(`<span class="hwl-t">${esc(title)}</span>`);
    const open = hwOpen.has(id);
    return `<div class="hwlong${open ? ' open' : ''}" data-hwl="${esc(id)}">${tHtml(`<span class="hwl-t">${esc(title)}</span>`)}${xHtml(`<span class="hwl-c">${esc(txt)}</span>`)}<button class="hwmore" aria-expanded="${open}"><span>${open ? 'Minder' : 'Lees meer'}</span> <i class="chev">›</i></button></div>`;
  };
  /* knop alleen laten zien als de uitleg niet op één regel past */
  const hwFit = root => root.querySelectorAll('.hwlong:not(.open)').forEach(w => {
    const cs = [...w.querySelectorAll('.hwl-c')];
    if (cs.some(e => !e.clientHeight)) return; /* (nog) niet zichtbaar: later opnieuw meten */
    const over = cs.some(e => e.scrollHeight > e.clientHeight + 1);
    w.classList.toggle('fits', !over);
  });
  /* de app staat in een shadow root: e.target is dan de host, dus de echte knop uit composedPath halen */
  document.addEventListener('click', e => {
    const b = (e.composedPath ? e.composedPath() : [e.target]).find(n => n.classList && n.classList.contains('hwmore'));
    if (!b) return;
    const w = b.closest('.hwlong'), open = w.classList.toggle('open');
    w.classList.toggle('opening', open);
    if (open) hwOpen.add(w.dataset.hwl); else { hwOpen.delete(w.dataset.hwl); w.classList.remove('fits'); hwFit(w.parentNode); }
    b.setAttribute('aria-expanded', open);
    b.firstElementChild.textContent = open ? 'Minder' : 'Lees meer';
  });
  const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  /* tekst uit een cel met de regels erin (een <br>, alinea, blok of lijstpunt wordt een nieuwe regel). textContent
     plakt die anders aan elkaar ("LeerstofBestudeer …"); innerText helpt niet, want het document staat niet op het scherm */
  const cellLines = el => {
    if (!el) return '';
    const c = el.cloneNode(true);
    c.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
    c.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6, ul, ol, table').forEach(b => { b.before('\n'); b.append('\n'); });
    return c.textContent.split('\n').map(clean).filter(Boolean).join('\n');
  };
  const toNum = v => { const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; };
  const LETTERS = { ZG: 9, G: 8, RV: 6, V: 6.5, M: 5.5, O: 4.5, ZO: 3.5 };
  const score = g => g.num != null ? g.num : (LETTERS[String(g.val).toUpperCase()] != null ? LETTERS[String(g.val).toUpperCase()] : 6);
  const TIERS = [
    { k: 'rood', label: 'Onvoldoende', min: -1 },
    { k: 'brons', label: 'Brons', min: 5.5 },
    { k: 'zilver', label: 'Zilver', min: 6.5 },
    { k: 'goud', label: 'Goud', min: 7.5 },
    { k: 'held', label: 'Held', min: 8.5 },
    { k: 'icoon', label: 'Icoon', min: 9.5 }
  ];
  const tierIdx = g => { const s = score(g); let i = 0; TIERS.forEach((t, j) => { if (s >= t.min) i = j; }); return i; };
  const tier = g => TIERS[tierIdx(g)];
  /* vakcode als gekleurd label; elke afkorting krijgt een vaste kleur */
  const emoji = afk => {
    const code = String(afk || '?').toLowerCase().replace(/^\d+/, '').split(/[ ,]/)[0].slice(0, 4) || '?';
    let h = 0;
    for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `<span class="vk-chip" style="--vh:${(h * 7) % 360}">${esc(code)}</span>`;
  };
  /* volledige vaknaam bij een afkorting (uit je cijferlijst), anders de afkorting zelf */
  const vakName = afk => {
    const code = String(afk || '').toLowerCase().split(/[ ,]/)[0];
    const subs = (window.__cpApp && window.__cpApp.subjects && window.__cpApp.subjects()) || [];
    const s = subs.find(x => x.afk.toLowerCase() === code);
    if (s) return s.name;
    const dv = window.__cpApp && window.__cpApp.docVak && window.__cpApp.docVak(code);
    return dv ? cap(dv) : String(afk || '').toUpperCase();
  };
  /* Nederlandse komma in cijfers: 7.4 wordt 7,4 */
  const dec = v => String(v == null ? '' : v).replace(/(\d)\.(\d)/, '$1,$2');
  const SOORT = { 'schriftelijke overhoring': 'SO', 'praktische opdracht': 'PO', 'theoretische toets': 'TOETS', 'repetitie': 'REP', 'mondeling': 'MO', 'proefwerk': 'PW' };
  const soortKort = g => SOORT[g.soort.toLowerCase()] || g.soort.split(/\s+/).map(w => w[0] || '').join('').toUpperCase().slice(0, 4) || '–';
  const shortDate = d => d ? d.split('-').slice(0, 2).join('-') : '–';
  const buzz = ms => { try { if (Native) Native.vibrate(Array.isArray(ms) ? ms.reduce((a, b) => a + b, 0) : ms); else if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} };
  /* datum en tijd van de telefoon (die via netwerk/wifi gelijk wordt gezet); wijkt die meer dan 2 minuten af
     van de klok van de schoolserver, dan nemen we de servertijd */
  let clockOffset = 0;
  /* ontwikkelaar: doen alsof het een andere dag en tijd is. Alleen in de app; meldingen en wekkers volgen de echte tijd */
  const realNow = Date.now.bind(Date);
  const simOff = (ls.get('cp:simNow', null) || {}).off || 0;
  if (simOff) Date.now = () => realNow() + simOff;
  const now = () => new Date(Date.now() + clockOffset);
  function syncClock(res) {
    const d = Date.parse(res.headers.get('Date') || '');
    if (!isNaN(d)) clockOffset = Math.abs(d - realNow()) > 120000 ? d - realNow() : 0;
  }

  const pad = n => String(n).padStart(2, '0');
  const fmt = d => pad(d.getDate()) + '-' + pad(d.getMonth() + 1) + '-' + d.getFullYear();
  const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const mondayOf = d => { const x = dayStart(d); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
  const sameDay = (a, b) => a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const MONTHS = { jan: 0, feb: 1, mrt: 2, maa: 2, apr: 3, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, okt: 9, nov: 10, dec: 11 };
  const DAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
  const DAYS_SHORT = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
  const parseNlDate = s => {
    const m = clean(s).toLowerCase().match(/(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})/);
    return m && MONTHS[m[2]] != null ? new Date(+m[3], MONTHS[m[2]], +m[1]) : null;
  };
  const niceDay = d => {
    const t = dayStart(now());
    if (sameDay(d, t)) return 'Vandaag';
    if (sameDay(d, addDays(t, 1))) return 'Morgen';
    if (sameDay(d, addDays(t, -1))) return 'Gisteren';
    return cap(DAYS[d.getDay()]) + ' ' + d.getDate() + ' ' + Object.keys(MONTHS).find(k => MONTHS[k] === d.getMonth() && k !== 'maa');
  };
  /* in het weekend toon je liever de komende week */
  const defaultMonday = () => { const t = now(); return mondayOf(t.getDay() === 6 || t.getDay() === 0 ? addDays(t, 2) : t); };

  /* ---------- ophalen ---------- */
  async function fetchDoc(url, mustHave) {
    let r;
    /* geen internet of het portaal is even onbereikbaar: dat is iets anders dan uitgelogd zijn */
    const offline = () => Object.assign(new Error('Geen verbinding met het portaal. Je ziet de laatst opgehaalde gegevens.'), { offline: true });
    try { r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' }); }
    catch (e) {
      /* een verlopen sessie stuurt je door naar Microsoft (ander adres); fetch mag dat niet volgen en geeft dan dezelfde
         fout als zonder internet. Met internet nog even kijken of het een doorverwijzing was: dan ben je echt uitgelogd */
      if (navigator.onLine !== false) {
        try {
          const r2 = await fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' });
          if (r2.type === 'opaqueredirect') throw loggedOut();
        } catch (e2) { if (e2 && e2.message === 'login') throw e2; }
      }
      throw offline();
    }
    /* alleen een doorverwijzing naar de inlogpagina (ander adres) betekent echt uitgelogd */
    if (new URL(r.url).hostname !== HOST) throw loggedOut();
    if (!r.ok) throw r.status === 401 || r.status === 403 ? loggedOut() : offline();
    syncClock(r);
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    if (mustHave && !doc.querySelector(mustHave)) {
      if (!doc.querySelector('.wp3-portal-main, .main-content')) throw loggedOut();
      throw new Error('Deze pagina van het portaal ziet er anders uit dan verwacht.');
    }
    /* het portaal antwoordt weer gewoon: niet (meer) uitgelogd. Stond de vraag of het vakje nog, dan weg ermee */
    /* ook een eerdere "uitgelogd" uit de controle telt niet meer, en een vraag die nog onderweg is gaat niet meer open.
       Pas hier, na de controle hierboven: een pagina "sessie verlopen" (ook gewoon 200) is geen bewijs dat je ingelogd bent */
    if (mustHave || doc.querySelector('.wp3-portal-main, .main-content')) {
      S.okAt = Date.now(); S.wantLogin = 0; /* weer ingelogd: een tik op de melding hoeft niet meer naar het inlogscherm */
      /* de melding "Uitgelogd bij school" (als die er nog staat) weg, en de achtergrondcontrole weet weer dat je bent ingelogd */
      /* (ook als de melding pas kwam terwijl de app open stond) */
      try { if (Native && Native.schoolOk && (S.nativeOut || Native.schoolOut())) Native.schoolOk(); } catch (e) {}
      S.nativeOut = false;
      if (S.outCheck && S.outCheck.out) S.outCheck = null;
      if (S.schoolOut || sh.querySelector('.modal.relog')) setTimeout(schoolBack, 0); else S.schoolOut = false;
    }
    return doc;
  }

  function details(a) {
    const out = {};
    const d = new DOMParser().parseFromString(a.getAttribute('rel') || '', 'text/html');
    d.querySelectorAll('tr').forEach(tr => { if (tr.cells.length >= 3) out[tr.cells[0].textContent.trim()] = tr.cells[2].textContent.trim(); });
    return out;
  }

  function parsePeriod(doc, p, subjects, grades, ids) {
    const table = doc.querySelector('.som_cijfers table');
    if (!table) return;
    const heads = [...table.querySelectorAll('thead th')].map(th => (th.getAttribute('title') || th.textContent).trim().toLowerCase());
    const cT = heads.indexOf('toets'), cG = heads.indexOf('berekend rapportcijfer'), cR = heads.indexOf('rapportcijfer');
    table.querySelectorAll('tbody tr').forEach(tr => {
      const vs = tr.querySelector('td.vak span');
      if (!vs) return;
      const afk = vs.textContent.trim();
      const name = cap(vs.getAttribute('title') || afk);
      let s = subjects.get(afk);
      if (!s) subjects.set(afk, s = { afk, name, periods: {} });
      const per = s.periods[p] = { gem: null, rapport: null, items: [] };
      const anchors = c => c >= 0 && tr.cells[c] ? [...tr.cells[c].querySelectorAll('.wp3-cijfer > a.result__figure')] : [];
      anchors(cT).forEach(a => {
        const wrap = a.closest('.wp3-cijfer');
        const d = details(a);
        if (/^rapportcijfer van/i.test(d.Beschrijving || '')) return;
        const nested = !!wrap.parentElement.closest('.bubble');
        /* voor "wat moet ik halen": alleen de cijfers die zelf meetellen (een SO-blok telt als geheel) */
        const v = toNum(a.textContent.trim()), w = toNum(d.Weging);
        if (!nested && v != null && w) per.items.push({ v, w });
        if (wrap.classList.contains('triggerBubble')) return; /* samengevoegd SO-cijfer: de deelcijfers tellen los */
        const val = a.textContent.trim();
        const kind = nested ? 'deel' : 'toets';
        const g = {
          vak: name, afk, p, kind, val, num: toNum(val),
          oms: d.Beschrijving || d.Toetscode || 'Toets',
          code: d.Toetscode || '', soort: d.Toetssoort || '', weging: d.Weging || '',
          datum: d['Laatst gewijzigd op'] || '', herk: d.Herkansing || ''
        };
        /* deelcijfer van een SO-blok: onthouden bij welk blok het hoort. Het blok telt als geheel mee (met zijn eigen
           weging), de deelcijfers niet los; zo staat het ook in het portaal */
        if (nested) {
          const tb = wrap.parentElement.closest('.triggerBubble'), ba = tb && tb.querySelector(':scope > a.result__figure');
          if (ba) { const bd = details(ba); g.blok = { key: [afk, p, bd.Toetscode || '', bd.Beschrijving || ''].join('|'), val: ba.textContent.trim(), w: bd.Weging || '1', oms: bd.Beschrijving || 'SO' }; }
        }
        let id = [afk, p, kind, g.code, g.oms].join('|');
        while (ids.has(id)) id += '+';
        ids.add(id);
        g.id = id;
        grades.push(g);
      });
      /* rapportcijfers worden live herberekend: alleen in het overzicht, geen pack */
      const ga = anchors(cG)[0];
      if (ga) per.gem = ga.textContent.trim();
      const ra = anchors(cR)[0];
      if (ra) per.rapport = ra.textContent.trim();
    });
  }

  /* full: alle perioden opnieuw (bij vernieuwen, of als het laatste volledige ophalen 6 uur geleden is).
     Anders data sparen: de actieve periode staat al op de eerste pagina, alleen "Eind" erbij, en oudere perioden uit het geheugen */
  async function loadGrades(full) {
    if (DEMO) return DEMO.grades;
    const base = await fetchDoc(P_CIJFERS, '.som_cijfers');
    const links = [...base.querySelectorAll('.som_cijfers .wp3-group-period-btns a.period-btn')];
    const periods = links.map(a => ({
      p: (a.getAttribute('rel') || a.textContent).trim(),
      url: new URL(a.getAttribute('href'), location.origin + P_CIJFERS).href,
      active: a.classList.contains('active')
    }));
    /* alleen de vorige keer hergebruiken als het dezelfde leerling is */
    const who = clean((base.querySelector('.wp3-portal-detail-user .hidden-xs') || {}).textContent || '');
    const prev = S.grades && S.grades.grades && S.grades.fullT && (!who || S.grades.student === who) ? S.grades : null;
    const light = !full && prev && Date.now() - prev.fullT < 6 * 3600000 && periods.some(x => x.active);
    const last = periods.length ? periods[periods.length - 1].p : null;
    const fetchP = x => light && !x.active && x.p !== last ? null : x.active && light ? base : fetchDoc(x.url, '.som_cijfers');
    const docs = periods.length ? await Promise.all(periods.map(fetchP)) : [base];
    if (!periods.length) periods.push({ p: '1', active: true });
    const yearEl = [...base.querySelectorAll('.som_cijfers .wp3-portlet-navigation-btns li')].find(li => /Leerjaar/.test(li.textContent));
    const subjects = new Map(), grades = [], ids = new Set();
    docs.forEach((d, i) => {
      if (d) return parsePeriod(d, periods[i].p, subjects, grades, ids);
      /* niet opgehaald: deze periode uit de vorige keer overnemen */
      const p = periods[i].p;
      prev.subjects.forEach(s => {
        if (!s.periods[p]) return;
        let t = subjects.get(s.afk);
        if (!t) subjects.set(s.afk, t = { afk: s.afk, name: s.name, periods: {} });
        t.periods[p] = s.periods[p];
      });
      prev.grades.filter(g => g.p === p).forEach(g => { ids.add(g.id); grades.push(g); });
    });
    const nameEl = base.querySelector('.wp3-portal-detail-user .hidden-xs');
    /* huidige periode: wat het portaal als actief aangeeft, of later als daar al cijfers in staan
       (zodra het eerste cijfer van periode 2 binnen is, opent Cijfers op periode 2). "Eind" telt niet mee */
    const realP = periods.length > 2 ? periods.slice(0, -1) : periods;
    const iActive = Math.max(0, realP.findIndex(x => x.active));
    let iGraded = -1;
    realP.forEach((x, i) => { if (grades.some(g => g.p === x.p && g.kind === 'toets')) iGraded = i; });
    const current = realP[Math.max(iActive, iGraded)].p;
    return {
      year: yearEl ? clean(yearEl.textContent.replace('Leerjaar:', '')) : '',
      student: nameEl ? clean(nameEl.textContent) : '',
      periods: periods.map(x => x.p),
      current,
      last: periods[periods.length - 1].p,
      subjects: [...subjects.values()],
      grades,
      prevUrl: yearLink(base, 'Vorige'),
      fullT: light ? prev.fullT : Date.now()
    };
  }
  /* de knop "Vorige" (of "Volgende") van het portaal: daarmee kom je bij de cijfers van een ander leerjaar */
  /* Mijn info, PTA en PTO: daar staan alle toetsen van het jaar per vak (de app opent die pagina in de browser) */
  const P_PTO = '/Portaal/Mijn_info/PTA_en_PTO';
  function yearLink(doc, label) {
    const a = [...doc.querySelectorAll('.som_cijfers .wp3-portlet-navigation-btns a')].find(x => new RegExp(label, 'i').test(x.textContent));
    return a && a.getAttribute('href') ? new URL(a.getAttribute('href'), location.origin + P_CIJFERS).pathname + new URL(a.getAttribute('href'), location.origin + P_CIJFERS).search : null;
  }
  /* cijfers van een eerder leerjaar: alleen ophalen als je erop tikt (niet bij elk vernieuwen; dat kost data en tijd).
     Alleen in het geheugen zolang de app open is; geen packs of meldingen */
  async function loadOldYear(url) {
    if (DEMO) {
      const d = JSON.parse(JSON.stringify(DEMO.grades));
      const y = /^demo:(\d{4})$/.exec(url); d.year = y ? y[1] + ' - ' + (+y[1] + 1) : '2025 - 2026'; d.prevUrl = null; d.grades.forEach(g => { g.id = 'old|' + g.id; });
      return d;
    }
    const base = await fetchDoc(url, '.som_cijfers');
    const periods = [...base.querySelectorAll('.som_cijfers a.period-btn')].map(a => ({
      p: (a.getAttribute('rel') || a.textContent).trim(),
      url: new URL(a.getAttribute('href'), location.origin + P_CIJFERS).href,
      active: a.classList.contains('active')
    }));
    /* na elkaar ophalen, niet tegelijk: het portaal onthoudt per sessie welk jaar je bekijkt, en tegelijk vragen
       gaf soms een lege pagina terug */
    const docs = [];
    for (const x of periods) docs.push(x.active ? base : await fetchDoc(x.url, '.som_cijfers'));
    if (!periods.length) { periods.push({ p: '1' }); docs.push(base); }
    const subjects = new Map(), grades = [], ids = new Set();
    docs.forEach((d, i) => parsePeriod(d, periods[i].p, subjects, grades, ids));
    grades.forEach(g => { g.id = 'old|' + url + '|' + g.id; });
    const yearEl = [...base.querySelectorAll('.som_cijfers .wp3-portlet-navigation-btns li')].find(li => /Leerjaar/.test(li.textContent));
    return {
      year: yearEl ? clean(yearEl.textContent.replace('Leerjaar:', '')) : '',
      periods: periods.map(x => x.p), current: periods[0].p, last: periods[periods.length - 1].p,
      subjects: [...subjects.values()], grades, prevUrl: yearLink(base, 'Vorige')
    };
  }

  /* ---------- huiswerkherinneringen ---------- */
  /* regel: m = off | once | daily | every, d = dagen, t = "HH:MM"; de meest specifieke regel wint (item > vak > standaard) */
  let hwRules = ls.get('cp:hwrules', { def: { m: 'once', d: 1, t: '18:00' }, vak: {}, item: {} });
  function saveRules() {
    ls.set('cp:hwrules', hwRules);
    try { if (Native && Native.setHwRules) Native.setHwRules(JSON.stringify(Object.assign({}, hwRules, { done: Object.keys(done).filter(k => done[k]), notDone: Object.keys(done).filter(k => done[k] === 0) }))); } catch (e) {}
  }
  const ruleFor = (id, vak) => (hwRules.item || {})[id] || (hwRules.vak || {})[String(vak).toLowerCase()] || hwRules.def;
  function ruleLabel(r) {
    if (!r || r.m === 'off') return 'Uit';
    const at = ' · ' + (r.t || '18:00');
    if (r.m === 'once') return (r.d === 1 ? 'De dag ervoor' : r.d + ' dagen ervoor') + at;
    if (r.m === 'daily') return 'Elke dag, vanaf ' + r.d + (r.d === 1 ? ' dag' : ' dagen') + ' ervoor' + at;
    return 'Om de ' + r.d + ' dagen' + at;
  }
  /* blad om een regel te kiezen; allowDefault: ook "Standaard" (= de regel erboven volgen) */
  function ruleSheet(title, current, allowDefault, onSave) {
    let r = current ? Object.assign({}, current) : null;
    const m = document.createElement('div');
    m.className = 'modal';
    const draw = () => {
      const mode = r ? r.m : 'std';
      const dOpts = mode === 'every' ? [2, 3, 4, 5, 7] : [1, 2, 3, 4, 5, 7];
      m.innerHTML = `<div class="sheet"><h3>${esc(title)}</h3>
        <div class="lbl">Herinnering</div>
        <div class="seg" style="flex-wrap:wrap">${(allowDefault ? [['std', 'Standaard']] : []).concat([['off', 'Uit'], ['once', '1×'], ['daily', 'Elke dag'], ['every', 'Om de … dagen']])
          .map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-rm="${k}">${l}</button>`).join('')}</div>
        ${r && r.m !== 'off' ? `<div class="lbl">${r.m === 'once' ? 'Hoeveel dagen van tevoren' : r.m === 'daily' ? 'Vanaf hoeveel dagen ervoor' : 'Om de hoeveel dagen'}</div>
          <div class="seg">${dOpts.map(d => `<button class="${r.d === d ? 'on' : ''}" data-rd="${d}">${d}</button>`).join('')}</div>
          <div class="lbl">Tijd</div><input type="time" id="rule-time" value="${esc(r.t || '18:00')}" style="width:100%;background:var(--surface2);color:var(--fg);border:1px solid var(--line);border-radius:12px;padding:11px 12px;font:600 15px var(--f-body)">` : ''}
        <p class="small muted">${r ? ruleLabel(r) : 'Volgt de regel erboven.'}</p>
        <div class="row"><button class="btn" data-a="save">Opslaan</button><button class="btn ghost" data-a="close">Annuleren</button></div></div>`;
      m.querySelectorAll('[data-rm]').forEach(b => {
        b.onclick = () => {
          const k = b.dataset.rm;
          if (k === 'std') r = null;
          else r = Object.assign({ d: k === 'every' ? 2 : 1, t: (r && r.t) || '18:00' }, r || {}, { m: k });
          if (r && r.m === 'every' && r.d < 2) r.d = 2;
          draw();
        };
      });
      m.querySelectorAll('[data-rd]').forEach(b => { b.onclick = () => { r.d = +b.dataset.rd; draw(); }; });
      const ti = m.querySelector('#rule-time');
      if (ti) ti.onchange = () => { r.t = ti.value || '18:00'; };
      m.querySelector('[data-a=save]').onclick = () => { if (ti && r) r.t = ti.value || '18:00'; m.remove(); onSave(r); };
      m.querySelector('[data-a=close]').onclick = () => m.remove();
    };
    m.addEventListener('click', e => { if (e.target === m) m.remove(); });
    draw();
    app.appendChild(m);
  }
  function openReminders(onClose) {
    const p = document.createElement('div');
    p.className = 'panel';
    const vakken = () => {
      const set = new Map();
      Object.values(S.hw).flat().forEach(it => set.set(it.vak.toLowerCase(), vakName(it.vak)));
      (S.grades ? S.grades.subjects : []).forEach(s => set.set(s.afk.toLowerCase(), s.name));
      return [...set.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    };
    const draw = () => {
      let next = [];
      try { next = Native && Native.nextReminders ? JSON.parse(Native.nextReminders()) : []; } catch (e) {}
      p.innerHTML = `<div class="panel-h"><h2>Herinneringen</h2><button class="btn" data-a="done">Klaar</button></div>
        <p class="small muted">Herinneringen voor huiswerk en toetsen. Huiswerk dat je hebt afgevinkt krijgt geen herinnering meer. Per huiswerkitem stel je het in met het belletje bij Huiswerk.</p>
        <div class="card-box"><button class="setrow" data-a="def" style="border-bottom:0;padding-bottom:4px"><span class="sr-t"><b>Standaard</b><small>${esc(ruleLabel(hwRules.def))}</small></span><span class="go">›</span></button></div>
        <div class="card-box"><div class="setting-h">Per vak</div>
          ${vakken().map(([k, name]) => `<button class="setrow" data-vak="${esc(k)}"><span>${emoji(k)}</span><span class="sr-t"><b>${esc(name)}</b><small>${hwRules.vak[k] ? esc(ruleLabel(hwRules.vak[k])) : 'Standaard'}</small></span><span class="go">›</span></button>`).join('') || '<p class="small muted">Nog geen vakken geladen.</p>'}
        </div>
        ${next.length ? `<div class="card-box"><div class="setting-h">Komende herinneringen</div>${next.map(n => { const d = new Date(n.at); return `<div class="listrow"><span>${emoji(n.vak)} ${esc(n.ond || vakName(n.vak))}</span><b>${esc(niceDay(dayStart(d)))} ${pad(d.getHours())}:${pad(d.getMinutes())}</b></div>`; }).join('')}</div>` : ''}`;
      p.querySelector('[data-a=done]').onclick = close;
      p.querySelector('[data-a=def]').onclick = () => ruleSheet('Standaard herinnering', hwRules.def, false, r => { hwRules.def = r || { m: 'off', d: 1, t: '18:00' }; saveRules(); draw(); });
      p.querySelectorAll('[data-vak]').forEach(b => {
        b.onclick = () => ruleSheet('Herinnering voor ' + vakName(b.dataset.vak), hwRules.vak[b.dataset.vak], true, r => {
          if (r) hwRules.vak[b.dataset.vak] = r; else delete hwRules.vak[b.dataset.vak];
          saveRules();
          draw();
        });
      });
    };
    function close() { p.remove(); if (onClose) onClose(); }
    p.closePanel = close;
    draw();
    app.appendChild(p);
  }

  /* eigen reminders: zelf typen waaraan, welke dag en hoe laat. Android bewaart ze en geeft de melding (in de preview: localStorage) */
  const REP = [['none', 'Eenmalig'], ['daily', 'Elke dag'], ['days', 'Om de … dagen'], ['weekly', 'Om de … weken']];
  const ownRem = {
    get() {
      let l = [];
      try { l = Native && Native.getOwnReminders ? JSON.parse(Native.getOwnReminders()) : ls.get('cp:ownRem', []) || []; } catch (e) {}
      /* eenmalige die al geweest zijn blijven nog 2 weken in het rooster staan (doorgestreept), ook na de melding */
      const from = dayStart(now()).getTime() - 14 * 864e5;
      return l.filter(r => r.rep !== 'none' || r.at >= from).sort((a, b) => a.at - b.at);
    },
    /* voor Meer: alleen wat nog moet komen */
    upcoming() { return this.get().filter(r => !r.fired && (r.rep !== 'none' || r.at > Date.now())); },
    set(l) { if (Native && Native.setOwnReminders) Native.setOwnReminders(JSON.stringify(l)); else ls.set('cp:ownRem', l); },
    /* welke reminders er op een bepaalde dag afgaan, met het tijdstip op die dag */
    on(date) {
      const d = dayStart(new Date(date)), out = [];
      this.get().forEach(r => {
        const at = new Date(r.at), base = dayStart(at);
        if (r.rep === 'none') { if (sameDay(at, d)) out.push({ r, t: at }); return; }
        const step = r.rep === 'weekly' ? 7 * (r.n || 1) : r.rep === 'days' ? r.n || 1 : 1;
        const diff = Math.round((d - base) / 86400000);
        if (d < dayStart(new Date(r.start || r.at)) || ((diff % step) + step) % step) return;
        out.push({ r, t: new Date(d.getFullYear(), d.getMonth(), d.getDate(), at.getHours(), at.getMinutes()) });
      });
      return out.sort((a, b) => a.t - b.t);
    }
  };
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function ownRemLabel(r) {
    const d = new Date(r.at), t = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (r.rep === 'daily' || (r.rep === 'days' && r.n === 1)) return 'Elke dag · ' + t;
    if (r.rep === 'days') return 'Om de ' + r.n + ' dagen · ' + t;
    if (r.rep === 'weekly') return (r.n > 1 ? 'Om de ' + r.n + ' weken op ' : 'Elke ') + ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'][d.getDay()] + ' · ' + t;
    return niceDay(dayStart(d)) + ' · ' + t;
  }
  /* blad om een reminder te zetten of aan te passen; zonder 'cur' een nieuwe */
  function ownRemSheet(cur, onSave) {
    const start = cur ? new Date(cur.at) : new Date(Date.now() + 3600000);
    if (!cur) start.setMinutes(0);
    let rep = cur ? cur.rep : 'none';
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>${cur ? 'Reminder aanpassen' : 'Zet reminder'}</h3>
      <div class="lbl">Waaraan moet je denken?</div>
      <input class="inp" id="or-text" maxlength="140" placeholder="Bijv. gymspullen meenemen" value="${esc(cur ? cur.text : '')}">
      <div class="two"><div><div class="lbl">Dag</div><input class="inp" type="date" id="or-date" value="${ymd(start)}"></div>
        <div><div class="lbl">Tijd</div><input class="inp" type="time" id="or-time" value="${pad(start.getHours())}:${pad(start.getMinutes())}"></div></div>
      <div class="lbl">Herhalen</div>
      <div class="seg" style="flex-wrap:wrap">${REP.map(([k, l]) => `<button class="${rep === k ? 'on' : ''}" data-rep="${k}">${l}</button>`).join('')}</div>
      <div id="or-every" class="every"${rep === 'days' || rep === 'weekly' ? '' : ' hidden'}><span>Om de</span>
        <input class="inp" type="number" inputmode="numeric" min="1" max="99" id="or-n" value="${cur && cur.n ? cur.n : rep === 'days' ? 2 : 1}"><span id="or-unit">${rep === 'days' ? 'dagen' : 'weken'}</span></div>
      <p class="small muted" id="or-msg"></p>
      <div class="row">${cur ? '<button class="btn ghost" data-a="del" style="color:var(--red)">Verwijderen</button>' : '<button class="btn ghost" data-a="close">Annuleren</button>'}<button class="btn" data-a="save">Opslaan</button></div></div>`;
    const $ = s => m.querySelector(s);
    m.querySelectorAll('[data-rep]').forEach(b => {
      b.onclick = () => {
        rep = b.dataset.rep;
        m.querySelectorAll('[data-rep]').forEach(x => x.classList.toggle('on', x === b));
        $('#or-every').hidden = rep !== 'days' && rep !== 'weekly';
        $('#or-unit').textContent = rep === 'days' ? 'dagen' : 'weken';
      };
    });
    $('[data-a=save]').onclick = () => {
      const text = $('#or-text').value.trim(), dv = $('#or-date').value, tv = $('#or-time').value;
      const msg = t => { $('#or-msg').textContent = t; $('#or-msg').style.color = 'var(--red)'; };
      if (!text) return msg('Typ eerst waaraan je moet denken.');
      if (!dv || !tv) return msg('Kies een dag en een tijd.');
      const [y, mo, d] = dv.split('-').map(Number), [h, mi] = tv.split(':').map(Number);
      const at = new Date(y, mo - 1, d, h, mi);
      /* herhalend en het tijdstip is al voorbij: vanaf de eerstvolgende keer */
      const n = rep === 'days' || rep === 'weekly' ? Math.round(+$('#or-n').value) : 1;
      if (!(n >= 1 && n <= 99)) return msg('Vul bij "om de" een getal van 1 t/m 99 in.');
      const step = rep === 'weekly' ? 7 * n : n;
      while (rep !== 'none' && at.getTime() <= Date.now()) at.setDate(at.getDate() + step);
      if (at.getTime() <= Date.now()) return msg('Dat tijdstip is al voorbij.');
      m.remove();
      onSave({ id: cur ? cur.id : Date.now().toString(36), text, at: at.getTime(), start: at.getTime(), rep, n });
    };
    if (cur) $('[data-a=del]').onclick = () => confirmSheet('Reminder verwijderen?', `"${cur.text}" komt dan niet meer.`, 'Verwijderen', () => { m.remove(); onSave(null); });
    else $('[data-a=close]').onclick = () => m.remove();
    m.addEventListener('click', e => { if (e.target === m) m.remove(); });
    app.appendChild(m);
    if (!cur) setTimeout(() => $('#or-text').focus(), 250);
  }

  /* ---------- eigen huiswerk: zelf invullen (bijv. uit je agenda) als de docent het niet online zet ----------
     bewaard op deze telefoon onder je account: { id, vak, date (dag), onderwerp, huiswerk, toets } */
  const ownHwList = () => ls.get('cp:ownHw', []) || [];
  const ownHwItem = x => ({ id: 'own-' + x.id, vak: x.vak, onderwerp: x.onderwerp, huiswerk: x.huiswerk, date: x.date, datum: niceDay(new Date(x.date)),
    toets: !!x.toets, uur: '', docent: '', gemaakt: false, own: true });
  function ownHwWeek(mon) {
    const from = mon.getTime(), to = addDays(mon, 7).getTime();
    return ownHwList().filter(x => x.date >= from && x.date < to).map(ownHwItem);
  }
  /* de herinneringen op Android ook voor je eigen huiswerk (verwijderd = als gemaakt, dan komt er geen herinnering meer) */
  const ownHwToNative = (list, removed) => {
    try {
      if (Native && Native.setHwItems) Native.setHwItems(JSON.stringify(list.map(x => ({ id: 'own-' + x.id, vak: x.vak, ond: x.onderwerp, date: x.date, toets: !!x.toets, gemaakt: false }))
        .concat(removed ? [{ id: 'own-' + removed.id, vak: removed.vak, ond: removed.onderwerp, date: removed.date, toets: !!removed.toets, gemaakt: true }] : [])));
    } catch (e) {}
  };
  function ownHwSheet(cur) {
    const subs = new Map();
    (S.grades ? S.grades.subjects : []).forEach(s => subs.set(s.afk.toLowerCase(), s.name));
    /* keuze-uren zijn geen vak (je kiest daar pas een vak) */
    Object.values(S.rooster).flat().filter(Boolean).forEach(d => d.lessons.forEach(l => { const k = String(l.vak || '').toLowerCase(); if (k && !l.keuze && !subs.has(k)) subs.set(k, vakName(k)); }));
    const vakken = [...subs.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const start = cur ? new Date(cur.date) : dayStart(addDays(now(), 1));
    let toets = cur ? !!cur.toets : false;
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>${cur ? 'Huiswerk aanpassen' : 'Zelf huiswerk toevoegen'}</h3>
      <p class="small muted">Voor huiswerk dat de docent niet online heeft gezet. Alleen jij ziet het.</p>
      <div class="two"><div><div class="lbl">Vak</div><select class="inp" id="oh-vak">${vakken.map(([k, n]) => `<option value="${esc(k)}"${cur && cur.vak === k ? ' selected' : ''}>${esc(n)}</option>`).join('') || '<option value="">Vak</option>'}</select></div>
        <div><div class="lbl">Inleveren / toets op</div><input class="inp" type="date" id="oh-date" value="${ymd(start)}"></div></div>
      <div class="lbl">Wat moet je doen?</div>
      <input class="inp" id="oh-ond" maxlength="80" placeholder="Bijv. Opdracht 4 t/m 9" value="${esc(cur ? cur.onderwerp : '')}">
      <textarea class="inp" id="oh-txt" rows="3" maxlength="400" placeholder="Meer uitleg (mag leeg)" style="margin-top:8px;resize:vertical">${esc(cur ? cur.huiswerk : '')}</textarea>
      <div class="seg" style="margin-top:8px">${[[false, 'Huiswerk'], [true, 'Toets']].map(([k, l]) => `<button class="${toets === k ? 'on' : ''}" data-oht="${k}">${l}</button>`).join('')}</div>
      <p class="small" id="oh-msg" style="color:var(--red)"></p>
      <div class="row">${cur ? '<button class="btn ghost" data-a="del" style="color:var(--red)">Verwijderen</button>' : '<button class="btn ghost" data-a="close">Annuleren</button>'}<button class="btn" data-a="save">Opslaan</button></div></div>`;
    const $ = s => m.querySelector(s);
    m.querySelectorAll('[data-oht]').forEach(b => { b.onclick = () => { toets = b.dataset.oht === 'true'; m.querySelectorAll('[data-oht]').forEach(x => x.classList.toggle('on', x === b)); }; });
    const finish = () => { m.remove(); renderHomework(); };
    $('[data-a=save]').onclick = () => {
      const ond = $('#oh-ond').value.trim(), dv = $('#oh-date').value;
      if (!ond) { $('#oh-msg').textContent = 'Typ eerst wat je moet doen.'; return; }
      if (!dv) { $('#oh-msg').textContent = 'Kies een dag.'; return; }
      const [y, mo, d] = dv.split('-').map(Number);
      const item = { id: cur ? cur.id : Date.now().toString(36), vak: $('#oh-vak').value, date: new Date(y, mo - 1, d).getTime(), onderwerp: ond, huiswerk: $('#oh-txt').value.trim(), toets };
      const list = ownHwList().filter(x => x.id !== item.id).concat(item);
      ls.set('cp:ownHw', list);
      ownHwToNative(list);
      /* naar de week van dat huiswerk, zodat je het meteen ziet */
      S.hwMonday = mondayOf(new Date(item.date));
      toast(cur ? 'Aangepast' : 'Toegevoegd voor ' + niceDay(new Date(item.date)).toLowerCase());
      finish();
    };
    if (cur) $('[data-a=del]').onclick = () => confirmSheet('Huiswerk verwijderen?', 'Dit huiswerk dat je zelf hebt toegevoegd, is dan weg.', 'Verwijderen', () => { const list = ownHwList().filter(x => x.id !== cur.id); ls.set('cp:ownHw', list); ownHwToNative(list, cur); toast('Verwijderd'); finish(); });
    else $('[data-a=close]').onclick = () => m.remove();
    m.addEventListener('click', e => { if (e.target === m) m.remove(); });
    app.appendChild(m);
  }

  /* nog niet bekeken nieuw huiswerk: { id: maandag van de week (ms) }. Oude opslag (een lijst zonder week) is niet
     meer terug te vinden, die vervalt. Huiswerk van weken die al voorbij zijn telt niet meer mee */
  function hwPending() {
    const v = ls.get('cp:hwNew', null), out = {}, cur = mondayOf(now()).getTime();
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.keys(v).forEach(id => { if (typeof v[id] === 'number' && v[id] >= cur) out[id] = v[id]; });
    return out;
  }
  function setHwPending(p) {
    const ks = Object.keys(p);
    ks.slice(0, Math.max(0, ks.length - 50)).forEach(k => { delete p[k]; });
    ls.set('cp:hwNew', p);
  }
  /* onthoudt per huiswerkitem de tekst, zodat nieuwe items en nieuwe aantekeningen een label krijgen */
  async function loadHomework(monday) {
    const items = DEMO ? DEMO.homework(monday) : await loadHomeworkRaw(monday);
    if (items.unsure) return items; /* geen tabel gekregen: niets onthouden of als gezien markeren */
    const seen = ls.get('cp:hwseen', null);
    const next = seen || {};
    /* nieuw of aangepast: onthouden voor het rode getalletje bij Huiswerk (per item in welke week het staat), tot je
       die week bekijkt. Staat het er bij opnieuw ophalen niet meer (weggehaald of aangepast door de docent), dan telt
       het ook niet meer mee; anders bleef het getalletje staan zonder dat je het ergens kon vinden */
    const wk = monday.getTime(), pending = hwPending();
    const here = new Set(items.map(it => it.id));
    Object.keys(pending).forEach(id => { if (pending[id] === wk && !here.has(id)) delete pending[id]; });
    /* vergelijken zonder spaties en enters: oudere versies bewaarden de tekst zonder regels, dat is geen aanpassing */
    const sameHw = (a, b) => String(a || '').replace(/\s+/g, '') === String(b || '').replace(/\s+/g, '');
    items.forEach(it => {
      if (seen) it.badge = !(it.id in seen) ? 'NIEUW' : !sameHw(seen[it.id], it.huiswerk) ? 'AANGEPAST' : '';
      if (!it.badge && it.id in pending) it.badge = 'NIEUW'; /* nog niet bekeken: label blijft staan */
      if (it.badge) pending[it.id] = wk;
      if (it.id in next) delete next[it.id]; /* opnieuw achteraan, zodat de oudste bovenaan staan */
      next[it.id] = it.huiswerk;
    });
    /* niet eindeloos laten groeien: alleen de laatste 400 huiswerkitems onthouden */
    const ks = Object.keys(next);
    if (ks.length > 400) ks.slice(0, ks.length - 400).forEach(k => { delete next[k]; });
    ls.set('cp:hwseen', next);
    setHwPending(pending);
    /* de herinneringen kennen zo meteen het nieuwste huiswerk. Met de week erbij: wat in die week niet meer bij school
       staat (bijv. een toets die eruit is gehaald) gaat uit de herinneringen */
    try {
      if (Native && Native.setHwItems) Native.setHwItems(JSON.stringify({ from: wk, to: addDays(monday, 7).getTime(),
        items: items.filter(it => it.date && !String(it.id).startsWith('own-')).map(it => ({ id: it.id, vak: it.vak, ond: it.onderwerp, date: it.date, toets: !!it.toets, gemaakt: !!it.gemaakt && done[it.id] !== 0 })) }));
    } catch (e) {}
    return items;
  }
  async function loadHomeworkRaw(monday, tries = 0) {
    const doc = await fetchDoc(P_HUISWERK + '?startdate=' + fmt(monday) + '&done=all', '.som_huiswerk');
    const table = doc.querySelector('.som_huiswerk table.wp3-portlet-table-data');
    /* net opgestart (verse sessie): het portaal stuurt het huiswerk-blok soms nog zonder tabel; de inhoud komt pas bij
       een volgende keer. Eén keer kort opnieuw proberen. Komt er dan nog geen tabel, dan is het een lege week (bijv.
       vakantie), maar "onzeker": niet bewaren en snel opnieuw kijken (zie refreshWeek), zodat er nooit lang een lege week
       blijft staan die eigenlijk wel huiswerk had */
    if (!table) {
      const txt = clean((doc.querySelector('.som_huiswerk') || {}).textContent || '');
      if (!/geen\s+(huiswerk|gegevens|resultaten|items|opdrachten)/i.test(txt)) {
        if (tries < 1) { await new Promise(r => setTimeout(r, 800)); return loadHomeworkRaw(monday, tries + 1); }
        return Object.assign([], { unsure: true });
      }
    }
    const items = [];
    if (table) {
      const heads = [...table.querySelectorAll('thead th')].map(th => clean(th.textContent).toLowerCase());
      const col = n => heads.indexOf(n);
      const c = { vak: col('vak'), ond: col('onderwerp'), dat: col('datum'), hw: col('huiswerk'), doc: col('docent'), uur: col('lesuur'), gem: col('gemaakt'), toets: col('toets') };
      table.querySelectorAll('tbody tr').forEach(tr => {
        const cell = i => i >= 0 && tr.cells[i] ? tr.cells[i] : null;
        const txt = i => cell(i) ? clean(cell(i).textContent) : '';
        if (tr.cells.length < 3) return;
        const date = parseNlDate(txt(c.dat));
        const it = {
          vak: txt(c.vak), onderwerp: txt(c.ond), date: date ? date.getTime() : null, datum: txt(c.dat),
          huiswerk: cellLines(cell(c.hw)),
          docent: txt(c.doc), uur: txt(c.uur), gemaakt: /ja|✓|x/i.test(txt(c.gem)), toets: /ja/i.test(txt(c.toets))
        };
        it.id = [it.vak, it.datum, it.onderwerp].join('|');
        items.push(it);
      });
    }
    return items;
  }

  /* ---------- Zermelo (actueel rooster met uitval) ---------- */
  let zm = ls.get('cp:zermelo', null); /* { school, token, sso } */
  /* de app-kant kan de toegang op de achtergrond vernieuwd hebben: die is leidend */
  try {
    const nz = Native && Native.getZermelo ? JSON.parse(Native.getZermelo()) : null;
    if (nz && nz.token) { zm = { school: nz.school, token: nz.token, sso: !!nz.sso }; ls.set('cp:zermelo', zm); }
  } catch (e) {}
  /* Zermelo schrijft wijzigingen als "Er is een wijziging bij docenten: coe,laa wordt laa." In gewone taal:
     "Docent: Laa (was Coe, Laa)". Een lokaalwissel staat al bij het lokaal (was …): die zin dan weglaten */
  function zmChange(desc, lokShown) {
    const KIND = { docenten: ['Docent', cap], docent: ['Docent', cap], lokalen: ['Lokaal', x => x], lokaal: ['Lokaal', x => x], groepen: ['Groep', x => x], vakken: ['Vak', x => x.toUpperCase()] };
    const list = (v, f) => v.split(/\s*,\s*/).filter(Boolean).map(f).join(', ');
    return String(desc || '').split(/(?<=\.)\s+/).map(z => {
      const m = /^\s*er is een wijziging bij (\w+):\s*(.*?)\s+wordt\s+(.*?)\s*\.?\s*$/i.exec(z);
      if (!m) return clean(z);
      const k = KIND[m[1].toLowerCase()];
      if (k && k[0] === 'Lokaal' && lokShown) return '';
      const [label, f] = k || [cap(m[1].toLowerCase()), x => x];
      const nu = list(m[3], f), was = list(m[2], f);
      return nu ? `${label}: ${nu} (was ${was || 'niemand'})` : `${label}: ${was} vervalt`;
    }).filter(Boolean).join(' · ');
  }
  const zmBase = () => 'https://' + zm.school + '.zportal.nl/api/v3';
  async function zermeloLink(school, code) {
    school = school.trim().toLowerCase().replace(/\.zportal\.nl.*$/, '').replace(/^https?:\/\//, '');
    code = code.replace(/\s+/g, '');
    if (!/^[a-z0-9-]+$/.test(school)) throw new Error('Die schoolnaam klopt niet. Je ziet hem in Zermelo bij "Koppel App".');
    if (!/^\d{8,16}$/.test(code)) throw new Error('De koppelcode bestaat uit cijfers (meestal 12).');
    let r;
    try {
      r = await fetch('https://' + school + '.zportal.nl/api/v3/oauth/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=authorization_code&code=' + encodeURIComponent(code)
      });
    } catch (e) { throw new Error('Geen verbinding met Zermelo. Klopt de schoolnaam?'); }
    if (!r.ok) throw new Error(r.status === 400 || r.status === 401 ? 'Deze koppelcode werkt niet (meer). Maak in Zermelo een nieuwe aan.' : 'Zermelo gaf een fout (' + r.status + ').');
    const j = await r.json();
    if (!j.access_token) throw new Error('Zermelo gaf geen toegang terug.');
    zm = { school, token: j.access_token };
    ls.set('cp:zermelo', zm);
    if (Native && Native.setZermelo) Native.setZermelo(school, j.access_token);
  }
  /* inloggen via je schoolaccount: de app opent Zermelo zoals de link op het portaal dat doet */
  async function zmSsoUrl() {
    let u = ls.get('cp:zmurl2', null);
    try { if (u && /^[a-z0-9-]+\.zportal\.nl$/i.test(new URL(u).hostname) && u.startsWith('https://')) return u; } catch (e) {}
    u = null;
    try {
      const doc = await fetchDoc('/portaal/home');
      /* alleen een echte Zermelo-link (https, adres eindigt op .zportal.nl); niet elke link waar "zportal.nl" ergens in staat */
      for (const a of doc.querySelectorAll('a[href*="zportal.nl"]')) {
        try {
          const x = new URL(a.getAttribute('href'), location.origin);
          if (x.protocol === 'https:' && /^[a-z0-9-]+\.zportal\.nl$/i.test(x.hostname)) { u = x.href; break; }
        } catch (e) {}
      }
    } catch (e) {}
    u = u || 'https://ichthus.zportal.nl/';
    ls.set('cp:zmurl2', u);
    return u;
  }
  async function zermeloSso(silent) {
    if (!Native || !Native.zermeloSso) throw new Error('Inloggen via je schoolaccount werkt alleen in de app.');
    Native.zermeloSso(await zmSsoUrl(), !!silent);
  }
  window.__cpZmLinked = (school, token, mode) => {
    zm = { school, token, sso: mode === 'sso' };
    S.zmNeedLogin = false; S.zmLoginAsked = false; /* verloopt het later weer, dan opnieuw netjes vragen */
    zmDir = null; /* nieuwe koppeling (misschien een andere school): zoeklijst opnieuw ophalen */
    ls.set('cp:zermelo', zm);
    S.rooster = {}; S.fresh = {}; try { localStorage.removeItem('cp:wk:r'); } catch (e) {}
    S.rDay = null;
    S.zmRenewing = false;
    /* ook de vraag "Opnieuw inloggen bij Zermelo" weg: je bent net ingelogd (bijv. stil vernieuwd terwijl hij openstond) */
    sh.querySelectorAll('.modal.zm, .modal.relogzm').forEach(x => x.remove());
    if (S.tab === 'rooster') renderRooster(); else if (S.tab === 'meer') renderMore();
  };
  window.__cpZmFailed = msg => {
    S.zmRenewing = false;
    const e = sh.querySelector('.modal.zm .zerr');
    const sb = sh.querySelector('.modal.zm [data-a=sso]');
    if (sb) { sb.textContent = 'Inloggen met schoolaccount'; sb.disabled = false; }
    if (e) { e.innerHTML = errBox(msg); return; }
    /* stil opnieuw inloggen bij Zermelo lukte niet (meestal: ook de login bij school is verlopen). De koppeling NIET
       weghalen: je ziet het laatst opgehaalde rooster, en na opnieuw inloggen bij school werkt Zermelo vanzelf weer */
    if (zm) {
      const again = S.zmLoginAsked; /* al eens gevraagd: dit was dus jouw eigen inlogpoging */
      S.zmNeedLogin = true; promptZermelo();
      if (again) toast('Inloggen bij Zermelo lukte niet. Tik op het vakje bovenaan je rooster om het opnieuw te proberen.');
      if (S.tab === 'rooster' && !sh.querySelector('.modal, .panel, .ov')) { S.rooster = {}; renderRooster(); }
    }
  };
  function zermeloUnlink() {
    zm = null;
    zmDir = null; /* zoeklijst hoorde bij deze koppeling */
    ls.set('cp:zermelo', null);
    if (Native && Native.setZermelo) Native.setZermelo('', '');
  }
  /* ---------- eigen namen bij leerlingnummers: alleen op deze telefoon, door jou zelf bedacht ---------- */
  const nickAll = () => { const n = ls.get('cp:nicks', {}); return n && typeof n === 'object' && !Array.isArray(n) ? n : {}; };
  const nickOf = nr => { const v = nickAll()[String(nr)]; return typeof v === 'string' ? v : ''; };
  function nickSet(nr, name) {
    const n = nickAll(), k = String(nr), v = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (v) n[k] = v; else delete n[k];
    ls.set('cp:nicks', n);
  }
  /* jouw namen die passen bij een zoekwoord (stuk van de naam of het nummer) */
  const nickFind = q => { const n = nickAll(); return Object.keys(n).filter(k => n[k].toLowerCase().includes(q) || k.includes(q)).map(k => ({ nr: k, name: n[k] })).sort((a, b) => a.name.localeCompare(b.name, 'nl')); };
  /* naam geven, wijzigen of weghalen; nr leeg = ook het nummer laten invullen */
  function nickSheet(nr, after) {
    const old = nr ? nickOf(nr) : '';
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>${nr ? (old ? 'Naam wijzigen' : 'Naam geven') : 'Naam toevoegen'}</h3>
      <p class="small muted">${nr ? 'Leerling ' + esc(nr) + '. ' : ''}Alleen jij ziet deze naam: hij blijft op deze telefoon en gaat nergens heen.</p>
      ${nr ? '' : '<input class="inp" data-nr inputmode="numeric" placeholder="Leerlingnummer, bijv. 123456" autocomplete="off" style="margin-top:8px">'}
      <input class="inp" data-nm placeholder="Naam, bijv. Sam" maxlength="40" autocomplete="off" spellcheck="false" value="${esc(old)}" style="margin-top:8px">
      <p class="small" data-err style="color:var(--red);display:none;margin-top:6px"></p>
      <div class="row" style="margin-top:10px"><button class="btn ghost" data-a="close" style="flex:1">Annuleren</button><button class="btn" data-a="ok" style="flex:1">Bewaren</button></div>
      ${old ? '<button class="linkbtn red" data-a="del" style="border-bottom:0;text-align:center">Naam weghalen</button>' : ''}</div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    const nrI = m.querySelector('[data-nr]'), nmI = m.querySelector('[data-nm]'), err = m.querySelector('[data-err]');
    const fail = t => { err.textContent = t; err.style.display = ''; };
    const ok = () => {
      const k = nr || (nrI.value || '').replace(/\D/g, ''), v = nmI.value.trim();
      if (!/^\d{3,}$/.test(k)) return fail('Typ een leerlingnummer (alleen cijfers).');
      if (!v) return fail('Typ een naam.');
      nickSet(k, v); m.remove(); buzz(8); toast('Naam bewaard'); if (after) after(k);
    };
    m.querySelector('[data-a=ok]').onclick = ok;
    [nrI, nmI].forEach(i => { if (i) i.onkeydown = e => { if (e.key === 'Enter') ok(); }; });
    const del = m.querySelector('[data-a=del]');
    if (del) del.onclick = () => confirmSheet('Naam weghalen?', `De naam "${old}" bij leerling ${nr} wordt weggehaald. Het rooster van deze leerling kun je gewoon nog bekijken.`, 'Weghalen',
      () => { nickSet(nr, ''); m.remove(); buzz(8); toast('Naam weggehaald'); if (after) after(nr); });
    app.appendChild(m);
    setTimeout(() => (nrI || nmI).focus(), 50);
  }
  /* lijst met al jouw namen: openen, wijzigen, weghalen, toevoegen */
  function nicksSheet(onChange) {
    const m = document.createElement('div');
    m.className = 'modal';
    const show = () => {
      const n = nickAll(), list = Object.keys(n).map(k => ({ nr: k, name: n[k] })).sort((a, b) => a.name.localeCompare(b.name, 'nl'));
      m.innerHTML = `<div class="sheet"><h3>Jouw namen</h3>
        <p class="small muted">Namen die je zelf bij een leerlingnummer hebt gezet. Ze hoeven niet te kloppen en staan alleen op deze telefoon. Zoek erop bij Rooster van iemand anders.</p>
        ${list.length ? list.map(x => `<div class="listrow" style="gap:8px"><button class="linkbtn" data-open="${esc(x.nr)}" style="flex:1;border:0;padding:6px 0;text-align:left"><b>${esc(x.name)}</b> <span class="muted">· ${esc(x.nr)}</span></button><button class="btn ghost" data-edit="${esc(x.nr)}" style="padding:6px 10px;font-size:13px">Wijzig</button><button class="btn ghost" data-del="${esc(x.nr)}" style="padding:6px 10px;font-size:13px;color:var(--red)">Weg</button></div>`).join('')
          : '<p class="small muted" style="text-align:center;margin:10px 0">Nog geen namen. Open het rooster van een leerling en tik op ✎, of voeg er hier een toe.</p>'}
        <button class="linkbtn" data-a="add" style="border-bottom:0">+ Naam toevoegen</button>
        <button class="btn ghost" data-a="close">Sluiten</button></div>`;
      m.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => { m.remove(); const p = otherRooster(b.dataset.open, 'Leerling ' + b.dataset.open); if (p && onChange) p.onNick = onChange; }; });
      m.querySelectorAll('[data-edit]').forEach(b => { b.onclick = () => nickSheet(b.dataset.edit, () => { show(); if (onChange) onChange(); }); });
      m.querySelectorAll('[data-del]').forEach(b => { b.onclick = () => confirmSheet('Naam weghalen?', `De naam "${nickOf(b.dataset.del)}" bij leerling ${b.dataset.del} wordt weggehaald. Het rooster van deze leerling kun je gewoon nog bekijken.`, 'Weghalen',
        () => { nickSet(b.dataset.del, ''); buzz(8); toast('Naam weggehaald'); show(); if (onChange) onChange(); }); });
      m.querySelector('[data-a=add]').onclick = () => nickSheet('', () => { show(); if (onChange) onChange(); });
    };
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    show();
    app.appendChild(m);
  }

  /* ---------- rooster van iemand anders (Zermelo, als je school dat toestaat) ---------- */
  function otherRooster(code, name) {
    const p = document.createElement('div');
    p.className = 'panel';
    let mon = defaultMonday();
    const close = () => p.remove();
    p.closePanel = close;
    /* kop (met Klaar) en weekbalk blijven staan; alleen het rooster zelf wisselt (en schuift mee bij vegen) */
    /* leerling (nummer): jouw eigen naam erboven als je die gaf, met ✎ om hem te geven, wijzigen of weghalen */
    const isLln = /^\d{3,}$/.test(String(code));
    const title = () => { const n = isLln && nickOf(code); return n ? `${esc(n)}<small class="muted" style="display:block;font-size:13px;font-weight:600">${esc(name)}</small>` : esc(name); };
    p.innerHTML = `<div class="panel-h"><h2 style="font-size:22px;min-width:0" data-title>${title()}</h2>${isLln ? '<button class="ibtn" data-a="nick" aria-label="Eigen naam geven" style="margin-left:auto;margin-right:8px">✎</button>' : ''}<button class="btn" data-a="done">Klaar</button></div>
      <div class="weeknav"><button class="ibtn" data-d="-7" aria-label="Vorige week">‹</button><div class="lbl"></div><button class="ibtn" data-a="today" style="display:none;width:auto;padding:0 10px;font-size:13px;font-weight:700">Vandaag</button><button class="ibtn" data-d="7" aria-label="Volgende week">›</button></div>
      <div data-body></div>
      <div class="cmpbar"><button class="cmpbtn" data-a="cmp" aria-pressed="false">Vergelijk met mij</button></div>`;
    const body = p.querySelector('[data-body]'), lbl = p.querySelector('.weeknav .lbl');
    p.querySelector('[data-a=done]').onclick = close;
    const nb = p.querySelector('[data-a=nick]');
    if (nb) nb.onclick = () => nickSheet(String(code), () => { p.querySelector('[data-title]').innerHTML = title(); if (p.onNick) p.onNick(); });
    /* vergelijken met je eigen rooster: blijft aan als je naar een andere week gaat */
    let cmpOn = false;
    const cmpBtn = p.querySelector('[data-a=cmp]');
    cmpBtn.onclick = () => {
      cmpOn = !cmpOn; buzz(8);
      cmpBtn.classList.toggle('on', cmpOn); cmpBtn.setAttribute('aria-pressed', String(cmpOn));
      cmpBtn.textContent = cmpOn ? 'Stoppen met vergelijken' : 'Vergelijk met mij';
      draw(0, true);
    };
    /* weken van de ander die je al zag: zolang dit scherm open is 5 minuten onthouden (terugvegen en vergelijken aan/uit
       gaan dan meteen). Alleen in het geheugen: na sluiten is het weg, gegevens van anderen bewaren we niet */
    const weeks = new Map();
    const otherWeek = m => {
      const k = m.getTime(), w = weeks.get(k);
      if (w && Date.now() - w.t < 5 * 60000) return w.p;
      const p = (DEMO ? Promise.resolve(DEMO.rooster(m)) : loadZermelo(m, code)).then(days => {
        days.forEach(d => { d.lessons = d.lessons.filter(l => l.vak); });
        const e = weeks.get(k); if (e && e.p === p) e.days = days;
        return days;
      });
      weeks.set(k, { p, t: Date.now() });
      p.catch(() => { if (weeks.get(k) && weeks.get(k).p === p) weeks.delete(k); });
      return p;
    };
    const klaar = m => { const w = weeks.get(m.getTime()); return !!(w && w.days && Date.now() - w.t < 5 * 60000); };
    /* jouw eigen rooster van die week: staat het al in de app, dan dat (niet opnieuw ophalen) */
    const myWeek = m => S.rooster[m.getTime()] ? Promise.resolve(S.rooster[m.getTime()]) : Promise.resolve().then(() => loadRooster(m));
    /* elke keer tekenen krijgt een nummer: komt een oudere (tragere) lading later binnen, dan wordt die genegeerd */
    let drawGen = 0;
    /* naar een andere week; dir: waar de nieuwe week vandaan komt (1 = van rechts, -1 = van links) */
    const step = dir => { mon = addDays(mon, 7 * dir); draw(dir); };
    /* terug naar deze week (komt van de kant waar die week ligt) */
    const todayBtn = p.querySelector('[data-a=today]');
    todayBtn.onclick = () => { const to = defaultMonday(); const dir = to > mon ? 1 : -1; buzz(8); mon = to; draw(dir); };
    p.querySelectorAll('[data-d]').forEach(b => { b.onclick = () => step(+b.dataset.d > 0 ? 1 : -1); });
    /* vegen: naar links = volgende week, naar rechts = vorige. Het rooster volgt je vinger */
    let sw = null;
    p.addEventListener('touchstart', e => { sw = e.touches.length === 1 && !sh.querySelector('.modal') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, axis: null, dx: 0 } : null; }, { passive: true });
    p.addEventListener('touchmove', e => {
      if (!sw) return;
      const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
      if (!sw.axis && Math.hypot(dx, dy) > 10) sw.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
      if (sw.axis !== 'x') return;
      sw.dx = dx;
      body.style.transition = 'none';
      body.style.transform = `translateX(${dx * 0.9}px)`;
      body.style.opacity = String(1 - Math.min(Math.abs(dx) / (p.clientWidth || 1), 1) * 0.5);
    }, { passive: true });
    const settleBody = () => { body.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1), opacity .22s'; body.style.transform = ''; body.style.opacity = ''; };
    p.addEventListener('touchend', () => {
      const s = sw; sw = null;
      if (!s || s.axis !== 'x') return;
      if (Math.abs(s.dx) < 60) { settleBody(); return; }
      const dir = s.dx < 0 ? 1 : -1;
      buzz(8);
      /* de oude week schuift weg, de nieuwe komt van de andere kant binnen */
      body.style.transition = 'transform .16s ease-in, opacity .16s';
      body.style.transform = `translateX(${-dir * 45}%)`;
      body.style.opacity = '0';
      setTimeout(() => step(dir), 150);
    }, { passive: true });
    p.addEventListener('touchcancel', () => { if (sw && sw.axis === 'x') settleBody(); sw = null; }, { passive: true });
    /* soft: alleen vergelijken aan/uit. Dan geen skelet: het rooster blijft staan, wordt even iets vager en gaat zacht
       over in het nieuwe (zelfde week, dus alleen de inhoud verandert) */
    const rustig = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
    const draw = async (dir, soft) => {
      const fri = addDays(mon, 4);
      lbl.innerHTML = `Week ${isoWeek(mon)}<small>${mon.getDate()}/${mon.getMonth() + 1} t/m ${fri.getDate()}/${fri.getMonth() + 1}</small>`;
      /* "Vandaag" komt zacht tevoorschijn in plaats van ineens */
      const toonVandaag = mon.getTime() !== defaultMonday().getTime();
      if (toonVandaag && todayBtn.style.display === 'none') {
        todayBtn.style.display = '';
        try { if (!rustig()) todayBtn.animate([{ opacity: 0, transform: 'scale(.85)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' }); } catch (e) {}
      } else if (!toonVandaag) todayBtn.style.display = 'none';
      soft = soft && body.querySelector('.wk');
      if (soft) { body.style.transition = 'opacity .18s ease'; body.style.opacity = '.45'; }
      /* al opgehaald (ook je eigen week bij vergelijken): geen laadscherm ertussen */
      else if (!klaar(mon) || (cmpOn && !S.rooster[mon.getTime()])) body.innerHTML = skeleton('rooster');
      if (dir) {
        /* binnenkomen van de kant waar je heen veegde */
        body.style.transition = 'none';
        body.style.transform = `translateX(${dir * 30}%)`;
        body.style.opacity = '0';
        void body.offsetWidth;
        settleBody();
      }
      const gen = ++drawGen;
      try {
        const [days, mine] = await Promise.all([otherWeek(mon), cmpOn ? myWeek(mon).catch(() => null) : null]);
        if (gen !== drawGen || !p.isConnected) return;
        body.innerHTML = otherWeekHtml(days, mine ? mine.map(d => ({ ...d, lessons: d.lessons.filter(l => l.vak) })) : null);
        if (cmpOn && !mine) body.insertAdjacentHTML('afterbegin', '<p class="small muted" style="text-align:center">Je eigen rooster kon niet worden geladen.</p>');
        /* verkorte lessen op de juiste hoogte zetten (zoals in je eigen rooster), en "verkort ⓘ" toont de lestijden */
        placeShort(body);
        placeSpans(body);
        body.querySelectorAll('.wk').forEach(w => { w.style.position = 'relative'; todayCol(w); });
        /* de volgende week alvast ophalen (alleen op wifi): vooruit vegen gaat dan zonder laadscherm */
        try { if (!(Native && Native.onMobile && Native.onMobile())) otherWeek(addDays(mon, 7)).catch(() => {}); } catch (e) {}
        if (soft) {
          /* vager → nieuwe inhoud → zacht weer scherp, met een klein beetje beweging */
          body.style.transition = 'none';
          /* bij "minder beweging" alleen vervagen, niet schalen */
          try { body.animate(rustig() ? [{ opacity: .45 }, { opacity: 1 }] : [{ opacity: .45, transform: 'scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' }); } catch (e) {}
          body.style.opacity = '';
        }
        body.querySelectorAll('[data-lestijden]').forEach(b => { b.onclick = e => { e.stopPropagation(); lestijdenSheet(); }; });
        /* tik op een vakje: alle lessen van dat uur (ook wat uitvalt en wat ervoor in de plaats komt) */
        /* bij vergelijken is elk vakje (ook een leeg) aan te tikken: dan zie je wat de ander en wat jij dat uur hebt */
        body.querySelectorAll(mine ? '[data-c]' : '[data-ou]').forEach(b => {
          b.onclick = () => {
            const [di, u] = (b.dataset.c || b.dataset.ou).split(':').map(Number), d = days[di];
            const ofUur = ls => ls.filter(l => l.vak && parseInt(l.uur, 10) === u);
            const rowsOf = ls => ls.length ? ls.map(l => `<div class="listrow"><span class="muted">${esc(lesTijd(l.tijd))}</span><b>${esc(vakName(l.vak))}${l.uitval ? ' <span class="tag red">UITVAL</span>' : ''}${l.lokaal ? ' · ' + esc(l.lokaal) : ''}${l.docent ? ' · ' + l.docent.split(/,\s*/).filter(Boolean).map(c => docBtn(c)).join(', ') : ''}</b></div>`).join('')
              : '<div class="listrow"><span class="muted">Geen les</span><b>vrij</b></div>';
            const ls2 = ofUur(d.lessons);
            let inhoud = rowsOf(ls2);
            if (mine) {
              const md = mine.find(x => sameDay(new Date(x.date), new Date(d.date)));
              inhoud = `<div class="setting-h sub">${esc(name)}</div>${inhoud}<div class="setting-h sub">Jij</div>${rowsOf(md ? ofUur(md.lessons) : [])}`;
            }
            const m = document.createElement('div');
            m.className = 'modal';
            m.innerHTML = `<div class="sheet"><h3>${esc(niceDay(new Date(d.date)))} · ${u}e uur</h3>
              ${inhoud}
              <button class="btn ghost" data-a="close">Sluiten</button></div>`;
            m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
            app.appendChild(m);
          };
        });
      } catch (e) { if (gen === drawGen && p.isConnected) { body.style.opacity = ''; body.innerHTML = errBox(e); } }
    };
    /* eerst in beeld zetten, dan tekenen (in de preview komt het rooster meteen, en dan moet het scherm er al zijn) */
    app.appendChild(p);
    draw();
    return p;
  }
  /* weekoverzicht voor het rooster van iemand anders: dagen naast elkaar, lesuren als rijen (zoals de Week-weergave
     van je eigen rooster). Valt een les uit en komt er een ander vak voor in de plaats, dan staan ze allebei in het
     vakje: het nieuwe vak groot, het uitgevallen vak klein en doorgestreept */
  function otherWeekHtml(days, mine) {
    const today = dayStart(now());
    /* vergelijken (mine = jouw rooster van dezelfde week): per dag jouw lessen die doorgaan */
    const act = ls => ls.filter(l => !l.uitval && !isNaN(parseInt(l.uur, 10)));
    const mijnDag = new Map();
    /* een keuze-uur dat je nog niet hebt gekozen is geen les */
    if (mine) mine.forEach(d => mijnDag.set(dayStart(new Date(d.date)).getTime(), act(d.lessons.filter(l => !l.keuze))));
    const mijnVan = d => mijnDag.get(dayStart(new Date(d.date)).getTime()) || [];
    const cmpOf = (d, u, theirs) => {
      /* alleen op dagen waarop jullie allebei les hebben (geen kleuren op vakantie of een vrije dag) */
      if (!mine || !act(d.lessons).length || !mijnVan(d).length) return { c: '', me: [] };
      const me = mijnVan(d).filter(l => parseInt(l.uur, 10) === u), th = act(theirs);
      /* samen vrij: een tussenuur voor jullie allebei, dus na de eerste en voor de laatste les van jou én van de ander
         (dan zijn jullie allebei op school). Ervoor of erna is geen tussenuur */
      const tussen = ls => { const us = ls.map(l => parseInt(l.uur, 10)); return u > Math.min(...us) && u < Math.max(...us); };
      return { c: !me.length && !th.length && tussen(mijnVan(d)) && tussen(act(d.lessons)) ? ' cmp-vrij' : '', me };
    };
    const uren = [...new Set([...days, ...(mine || [])].flatMap(d => d.lessons.map(l => parseInt(l.uur, 10)).filter(u => !isNaN(u))))].sort((a, b) => a - b);
    const rows = uren.length ? Array.from({ length: uren[uren.length - 1] - uren[0] + 1 }, (_, i) => uren[0] + i) : [];
    /* tijden, pauzes en verkorte dagen: precies zoals bij je eigen rooster */
    const { hm, uurAB, uurTijdOf, breakAfter, shortDay, tijdOp, vkOf } = weekTimes(days);
    /* de hele week leeg en geen vakantie: het rooster is er nog niet */
    const noRooster = days.every(d => !d.lessons.length) && addDays(new Date(days[0].date), 7).getTime() > today.getTime();
    /* vergelijken: per dag het eerste en laatste uur van jou en van de ander (voor de lijntjes langs de dag, zie placeSpans) */
    const range = ls => { const us = ls.map(l => parseInt(l.uur, 10)); return us.length ? [Math.min(...us), Math.max(...us)] : null; };
    const spans = mine ? days.map((d, di) => ({ di, ik: range(mijnVan(d)), hij: range(act(d.lessons)) })).filter(s => s.ik || s.hij) : [];
    let html = `<div class="wk${spans.length ? ' cmpw' : ''}" style="grid-template-columns: 38px repeat(${days.length}, minmax(0, 1fr))"${spans.length ? ` data-spans="${esc(JSON.stringify(spans))}"` : ''}><div></div>`;
    days.forEach(d => {
      const x = new Date(d.date), why = dayReason(d.date);
      /* vrij met een reden uit de jaaragenda (bijv. Kerstvakantie): die reden eronder, kort */
      const tag = d.lessons.length ? (shortDay(d) ? '<i class="wfree vk" data-lestijden>verkort ⓘ</i>' : d.lessons.some(l => l.project && !l.uitval) ? '<i class="wfree pj">project</i>' : '')
        : why ? `<i class="wfree" title="${esc(why)}">${esc(/vakantie/i.test(why) ? 'vakantie' : 'vrij')}</i>` : noRooster ? '<i class="wfree">–</i>' : '<i class="wfree">vrij</i>';
      html += `<div class="wkh${sameDay(x, today) ? ' today' : ''}">${DAYS_SHORT[x.getDay()]}<b>${x.getDate()}</b>${tag}</div>`;
    });
    rows.forEach((u, ri) => {
      if (ri > 0) { const p = breakAfter(rows[ri - 1]); if (p) html += `<div class="wkp"><span>${esc(p)}</span></div>`; }
      const ab = uurTijdOf(u);
      html += `<div class="wku"${ab ? ` data-a="${ab[0]}" data-b="${lesEnd(ab[0], ab[1])}"` : ''}><b>${u}</b>${ab ? `<small>${hm(ab[0])}</small><small class="end">${hm(lesEnd(ab[0], ab[1]))}</small>` : ''}</div>`;
      days.forEach((d, di) => {
        const ls2 = d.lessons.filter(l => parseInt(l.uur, 10) === u);
        const cmp = cmpOf(d, u, ls2);
        /* vergelijken: in een gekleurd vakje alleen de tijd (begin en eind onder elkaar); de kleur zegt de rest */
        const tijdIn = (a, b) => `<span class="wkct">${hm(a)}<br>${hm(lesEnd(a, b))}</span>`;
        if (!ls2.length) {
          /* op een verkorte dag staat een gekleurd leeg vakje op de verkorte tijd van dat uur (net als de lessen eromheen) */
          const v = cmp.c && shortDay(d) ? vkOf(u) : null;
          const k = v ? ` data-kort data-ka="${v[0]}" data-kb="${v[1]}" style="min-height:30px;height:30px;align-self:start"` : '';
          const t = v || uurTijdOf(u);
          html += cmp.c ? `<div class="wkc empty${cmp.c}" data-c="${di}:${u}"${k}>${t ? tijdIn(t[0], t[1]) : ''}</div>` : `<div class="wkc empty"${mine ? ` data-c="${di}:${u}"` : ''}></div>`;
          return;
        }
        const l = ls2.find(x => !x.uitval) || ls2[0];
        /* uitgevallen lessen naast een les die wel doorgaat: dat is wat er in de plaats van komt */
        const weg = l.uitval ? [] : ls2.filter(x => x.uitval);
        const meer = ls2.filter(x => x !== l && !weg.includes(x)).length;
        /* verkorte les: lager vakje met de echte tijd erin (zoals bij je eigen rooster) */
        const [a, b] = tijdOp(d, l), abN = uurAB(u);
        const kort = a != null && b != null && abN && shortDay(d) && b - a < abN[1] - abN[0];
        const kortH = kort ? Math.max(30, Math.round(48 * (b - a) / (abN[1] - abN[0]))) : 0;
        /* bij vergelijken geen kleuren voor project, toets of wijziging: dan is alleen "samen vrij" gekleurd (anders leek
           een projectles in je accentkleur op een gezamenlijk tussenuur) */
        const plain = !!mine;
        html += `<button class="wkc${d.date < today.getTime() ? ' past' : ''}${l.uitval ? ' uit' : ''}${!plain && l.type === 'exam' ? ' exam' : ''}${!plain && (weg.length || l.lokaalAnders || l.tijdAnders) ? ' chg' : ''}${!plain && l.project && !l.uitval ? ' proj' : ''}${cmp.c}" data-ou="${di}:${u}" data-c="${di}:${u}"${kort ? ` style="min-height:${kortH}px;height:${kortH}px;align-self:start" data-kort data-ka="${a}" data-kb="${b}"` : ''}>
          ${mine && a != null && b != null ? tijdIn(a, b) : `<b>${esc(l.vak.toUpperCase().slice(0, 5))}</b><span>${esc((l.lokaal || '').split(',')[0])}</span>${kort ? `<em class="wkt">${hm(a)}–${hm(b)}</em>` : ''}${weg.map(x => `<s class="wkx">${esc(x.vak.toUpperCase().slice(0, 5))}</s>`).join('')}${meer ? '<i>+' + meer + '</i>' : ''}`}</button>`;
      });
    });
    html += '</div>';
    if (mine) html += '<div class="cmp-leg"><span><i class="cmp-vrij"></i>samen vrij</span><span><i class="span-ik"></i>jouw dag</span><span><i class="span-hij"></i>dag van de ander</span></div>';
    /* vrije dagen met een reden (vakantie, studiedag): eronder uitgeschreven, zoals bij je eigen rooster */
    const freeHtml = days.filter(d => !d.lessons.length && dayReason(d.date))
      .map(d => `<div class="free small-free"><b>Vrij · ${esc(niceDay(new Date(d.date)))}</b><span>${esc(dayReason(d.date))}</span></div>`).join('');
    html += freeHtml;
    const other = days.flatMap(d => d.lessons.filter(l => isNaN(parseInt(l.uur, 10))).map(l => [d, l]));
    if (other.length) html += `<div class="day-h">Overig</div>` + other.map(([d, l]) => `<div class="card-box small">${esc(niceDay(new Date(d.date)))} · ${esc(lesTijd(l.tijd))} · ${esc(vakName(l.vak))}${l.lokaal ? ' · ' + esc(l.lokaal) : ''}${l.uitval ? ' · <b style="color:var(--red)">uitval</b>' : ''}</div>`).join('');
    /* geen enkele les: geen lege tabel, maar wat er aan de hand is (vakantie, nog geen rooster of gewoon geen lessen) */
    /* alleen naar de lessen van de ander kijken (bij vergelijken komen de uren ook uit jouw rooster) */
    if (!days.some(d => d.lessons.some(l => !isNaN(parseInt(l.uur, 10)))) && !other.length) {
      if (noRooster && days.some(d => !dayReason(d.date))) return freeHtml + emptyHtml('rooster', 'Nog geen rooster', 'Het rooster voor deze week is er nog niet.');
      return freeHtml || emptyHtml('rooster', 'Geen lessen deze week', '');
    }
    return html + `<p class="small muted" style="text-align:center;margin-top:8px">${mine ? 'Tik op een uur om te zien wat jullie allebei hebben' : 'Tik op een les voor details'}</p>`;
  }
  /* zoeklijst voor "rooster van iemand anders", zoals Alle roosters in Zermelo: leerlingen (nummer + klas) en docenten
     (code + naam). Alleen in het geheugen: gegevens van anderen bewaren we niet */
  /* de belofte zelf bewaren: tegelijk zoeken haalt de lijst maar één keer op; mislukt het, dan de volgende keer opnieuw */
  let zmDir = null;
  function zmDirectory() {
    if (!zmDir) zmDir = loadZmDirectory().catch(e => { zmDir = null; throw e; });
    return zmDir;
  }
  async function loadZmDirectory() {
    if (DEMO) {
      const students = [];
      ['h2b', 'h2c', 'h3b', 'h3c'].forEach((k, i) => { for (let n = 0; n < 9; n++) students.push({ nr: String(140100 + i * 50 + n * 3), klas: k }); });
      const list = (DEMO.docenten && DEMO.docenten.list) || {};
      return { students, teachers: Object.keys(list).map(c => ({ code: c, name: list[c].name })) };
    }
    const get = async p => {
      const r = await fetch(zmBase() + p + '&access_token=' + encodeURIComponent(zm.token));
      if (r.status === 401 || r.status === 403) throw new Error('Je school staat niet toe dat je deze lijst bekijkt.');
      if (!r.ok) throw new Error('Zermelo gaf een fout (' + r.status + ').');
      return ((await r.json()).response || {}).data || [];
    };
    /* het schooljaar van nu (vanaf augustus het nieuwe) */
    const t = now(), year = t.getMonth() >= 7 ? t.getFullYear() : t.getFullYear() - 1;
    const ids = (await get('/schoolsinschoolyears?archived=false&fields=id,year')).filter(s => s.year === year).map(s => s.id);
    if (!ids.length) throw new Error('Geen schooljaar gevonden in Zermelo.');
    /* alleen je eigen school (zoals Zermelo zelf): de school waar jouw leerlingnummer bij staat */
    const me = String(await zmMyCode()).toLowerCase();
    let own = null, st = null;
    for (const id of ids) {
      const list = await get('/studentsindepartments?schoolInSchoolYear=' + id + '&fields=student,mainGroupName');
      if (list.some(s => String(s.student).toLowerCase() === me)) { own = id; st = list; break; }
    }
    if (!own) throw new Error('Je eigen school kon niet worden gevonden in Zermelo.');
    const co = await get('/contracts?schoolInSchoolYear=' + own + '&fields=employee,prefix,lastName');
    const students = new Map(), teachers = new Map();
    st.forEach(s => { if (s.student && s.mainGroupName) students.set(String(s.student), { nr: String(s.student), klas: String(s.mainGroupName).toLowerCase() }); });
    co.forEach(c => { if (c.employee) teachers.set(String(c.employee).toLowerCase(), { code: String(c.employee).toLowerCase(), name: [c.prefix, c.lastName].filter(Boolean).join(' ') || String(c.employee).toUpperCase() }); });
    return { students: [...students.values()], teachers: [...teachers.values()] };
  }
  /* je eigen leerlingnummer in Zermelo (voor het live-rooster); per koppeling één keer opvragen */
  let zmMe = null;
  async function zmMyCode() {
    const key = zm.school + '|' + String(zm.token).slice(-6);
    if (zmMe && zmMe.key === key) return zmMe.code;
    const r = await fetch(zmBase() + '/users/~me?fields=code&access_token=' + encodeURIComponent(zm.token));
    if (!r.ok) return '';
    const code = String(((((await r.json()).response || {}).data || [])[0] || {}).code || '');
    zmMe = { key, code };
    return code;
  }
  /* uitval uit het live-rooster van Zermelo die niet bij je eigen afspraken staat: een vakje met precies één les die
     vervalt (zo laat Zermelo zelf ook "uitval" zien). Bij een echt keuze-uur (meer lessen om uit te kiezen) niets */
  let zmLiveOff = false; /* school staat het live-rooster niet toe: niet elke week opnieuw proberen */
  async function zmCancelledExtra(monday) {
    if (zmLiveOff || !zm) return [];
    const me = await zmMyCode();
    if (!me) return [];
    const wk = addDays(monday, 3).getFullYear() + String(isoWeek(monday)).padStart(2, '0');
    const r = await fetch(zmBase() + '/liveschedule?student=' + encodeURIComponent(me) + '&week=' + wk + '&fields=appointments&access_token=' + encodeURIComponent(zm.token));
    if (r.status === 403 || r.status === 404) zmLiveOff = true;
    if (!r.ok) return [];
    const week = ((((await r.json()).response || {}).data || [])[0] || {}).appointments || [];
    const off = week.filter(s => s.cancelled && !(s.subjects || []).length && (s.actions || []).length === 1)
      .map(s => s.actions[0].appointment)
      .filter(a => a && a.cancelled && (a.subjects || []).length)
      .map(a => Object.assign({}, a, { type: a.appointmentType || 'lesson', valid: true }));
    /* keuze-uren (zoals in Zermelo "Keuze: WI"): een vakje zonder eigen vak, met de lessen waaruit je kunt kiezen.
       Ingeschreven? Dan staat die les al gewoon in je rooster (en tonen we het keuze-uur niet). Met slotje als
       inschrijven nu niet kan */
    const keuze = week.filter(s => s.appointmentType === 'choice' && !s.cancelled && !(s.subjects || []).length && (s.actions || []).length)
      .filter(s => !s.actions.some(x => x.appointment && x.appointment.studentEnrolled))
      .map(s => {
        const opts = s.actions.map(x => x.appointment).filter(a => a && !a.cancelled);
        return {
          start: s.start, end: s.end, startTimeSlotName: s.startTimeSlotName, startTimeSlot: s.startTimeSlot, valid: true, type: 'choice',
          subjects: [], locations: [], teachers: [], cancelled: false,
          keuze: {
            opties: opts.map(a => ({ vak: (a.subjects || []).join(', '), lok: (a.locations || []).join(', '), doc: (a.teachers || []).join(', '), plek: a.availableSpace })),
            dicht: !s.actions.some(x => x.allowed),
            status: ((s.status || [])[0] || {}).nl || ''
          }
        };
      })
      .filter(a => a.keuze.opties.length);
    return off.concat(keuze);
  }
  /* project: het vak "proj" (zo zet school projecten in Zermelo, als activiteit). Andere activiteiten (mentoruur,
     excursie…) zijn geen project en houden hun eigen vak */
  const isProj = a => (a.subjects || []).some(s => /^proj/i.test(s));
  /* user: ~me (jezelf) of de leerlingcode van iemand anders (als je school dat toestaat) */
  async function loadZermelo(monday, user = '~me') {
    const start = Math.floor(monday.getTime() / 1000), end = Math.floor(addDays(monday, 7).getTime() / 1000);
    /* zonder valid=true: dan komen ook de oude versies van gewijzigde lessen mee (valid: false), zodat we bij een
       lokaalwijziging kunnen laten zien waar het eerst was. Die oude versies tonen we verder niet */
    /* tegelijk ophalen: uitval die niet bij je eigen afspraken staat (zie zmCancelledExtra) */
    /* alleen voor deze week en later: een week die voorbij is verandert niet meer (scheelt een aanvraag per oude week) */
    const extraP = user === '~me' && addDays(monday, 7).getTime() > now().getTime() ? zmCancelledExtra(monday).catch(() => []) : Promise.resolve([]);
    const r = await fetch(zmBase() + '/appointments?user=' + encodeURIComponent(user) + '&start=' + start + '&end=' + end + '&access_token=' + encodeURIComponent(zm.token));
    /* rooster van iemand anders: geen toegang betekent niet dat jouw koppeling verlopen is */
    if (user !== '~me' && (r.status === 403 || r.status === 404)) {
      /* Zermelo zegt ook "geen toegang" bij een leerlingnummer dat niet bestaat: dan in de zoeklijst kijken of het nummer er is */
      if (/^\d+$/.test(String(user))) {
        const dir = await zmDirectory().catch(() => null);
        if (dir && dir.students.length && !dir.students.some(s => s.nr === String(user))) throw new Error('Leerlingnummer ' + user + ' bestaat niet op jouw school. Kijk of je het goed hebt getypt.');
      }
      throw new Error(r.status === 404 ? 'Dit rooster is niet gevonden.' : 'Je school staat niet toe dat je dit rooster bekijkt.');
    }
    if (r.status === 401 || r.status === 403) {
      if (zm.sso && Native && Native.zermeloSso) {
        /* stil opnieuw inloggen lukte net niet: vragen om opnieuw in te loggen bij Zermelo (alleen Zermelo) */
        if (S.zmNeedLogin) { promptZermelo(); throw new Error('Log opnieuw in bij Zermelo om je rooster bij te werken. Je ziet het laatst opgehaalde rooster.'); }
        /* een login via je schoolaccount verloopt na ongeveer 16 uur: stil opnieuw inloggen */
        if (!S.zmRenewing) { S.zmRenewing = true; zermeloSso(true); }
        throw new Error('Opnieuw verbinden met Zermelo… Even geduld.');
      }
      /* gekoppeld met een code en die is verlopen: niet stil ontkoppelen, maar vragen om opnieuw in te loggen bij Zermelo */
      S.zmNeedLogin = true; promptZermelo();
      throw new Error('Je login bij Zermelo is verlopen. Log opnieuw in bij Zermelo om je rooster bij te werken.');
    }
    if (!r.ok) throw new Error('Zermelo gaf een fout (' + r.status + ').');
    const all = ((await r.json()).response || {}).data || [];
    /* oude versie per les (zelfde appointmentInstance), de laatst gewijzigde */
    const old = new Map();
    all.filter(a => a.valid === false && a.appointmentInstance != null).forEach(a => {
      const o = old.get(a.appointmentInstance);
      if (!o || (a.lastModified || 0) > (o.lastModified || 0)) old.set(a.appointmentInstance, a);
    });
    const data = all.filter(a => a.valid !== false);
    const hm = t => { const d = new Date(t * 1000); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
    const byDay = new Map();
    /* uitgevallen lessen waar Zermelo je voor heeft uitgeschreven (bijv. "Les vervalt" op het laatste uur) komen niet
       mee in je eigen afspraken: in Zermelo staan die als een los vakje. Die halen we uit het live-rooster erbij */
    const extra = await extraP;
    const taken = new Set(data.filter(a => a.type !== 'choice').map(a => a.start));
    /* zelfde tijd: de les die doorgaat eerst, de uitgevallen erna (die staat dan als "+1" bij het vakje) */
    data.filter(a => a.type !== 'choice').concat(extra.filter(a => !taken.has(a.start))).sort((a, b) => a.start - b.start || !!a.cancelled - !!b.cancelled).forEach(a => {
      const lok = (a.locations || []).join(', ');
      /* waar was het eerst: de oude versie van deze les, anders uit de omschrijving ("van a138 naar b065") */
      const o = old.get(a.appointmentInstance), oLok = o ? (o.locations || []).join(', ') : '';
      const fromText = (/van\s+([a-z]?\d{2,3}[a-z]?)\s+naar/i.exec(a.changeDescription || '') || [])[1] || '';
      const was = oLok && oLok !== lok ? oLok : fromText && fromText.toLowerCase() !== lok.toLowerCase() ? fromText : '';
      const k = dayStart(new Date(a.start * 1000)).getTime();
      if (!byDay.has(k)) byDay.set(k, []);
      if (a.keuze) {
        const kv = [...new Set(a.keuze.opties.map(o => o.vak).filter(Boolean))];
        byDay.get(k).push({
          tijd: hm(a.start) + ' - ' + hm(a.end),
          uur: (() => { const s = a.startTimeSlotName != null ? String(a.startTimeSlotName) : a.startTimeSlot != null ? String(a.startTimeSlot) : ''; const n = parseInt(s.replace(/^\D+/, ''), 10); return isNaN(n) ? '' : String(n); })(),
          vak: 'keuze', keuzeVak: kv.join(', '), keuze: a.keuze, type: 'choice',
          lokaal: [...new Set(a.keuze.opties.map(o => o.lok).filter(Boolean))].join(', '),
          docent: [...new Set(a.keuze.opties.map(o => o.doc).filter(Boolean))].map(cap).join(', '),
          groep: '', uitval: false, wijziging: '', opmerking: '', lokaalAnders: false, tijdAnders: false, nieuw: false
        });
        return;
      }
      byDay.get(k).push({
        tijd: hm(a.start) + ' - ' + hm(a.end),
        uur: (() => { const s = a.startTimeSlotName != null ? String(a.startTimeSlotName) : a.startTimeSlot != null ? String(a.startTimeSlot) : ''; const n = parseInt(s.replace(/^\D+/, ''), 10); return isNaN(n) ? '' : String(n); })(),
        lokaal: lok, wasLokaal: was, vak: (a.subjects || []).join(', ') || (a.type === 'exam' ? 'toets' : a.type || ''),
        docent: (a.teachers || []).map(cap).join(', '), groep: (a.groups || []).join(', '),
        uitval: !!a.cancelled, wijziging: a.cancelled && /vervalt/i.test(a.changeDescription || '') ? '' : zmChange(a.changeDescription, !!was),
        lokaalAnders: !!a.locationChanged || !!was || /lokaal/i.test(a.changeDescription || ''), tijdAnders: !!(a.timeChanged || a.moved), nieuw: !!a.new, type: a.type || 'lesson',
        /* project (in Zermelo een activiteit met vak "proj", bijv. "Beroepenmarkt"): de naam staat in de opmerking */
        project: isProj(a), projNaam: isProj(a) ? clean(a.schedulerRemark || a.remark || '') : '',
        opmerking: isProj(a) ? '' : clean(a.remark || a.schedulerRemark || '')
      });
    });
    /* verkort rooster: een uitgevallen les houdt in Zermelo zijn oude (gewone) tijd, de rest schuift naar voren.
       Op tijd gesorteerd kwam dan bijv. het 6e uur (uitval, 11:20) na het 7e (verkort, 10:45). Uitgevallen lessen
       met een lesuur zetten we daarom vóór het eerste les met een hoger uur */
    byDay.forEach((list, k) => {
      const out = list.filter(x => !(x.uitval && x.uur));
      list.filter(x => x.uitval && x.uur).forEach(c => {
        const n = +c.uur, i = out.findIndex(x => x.uur && +x.uur > n);
        out.splice(i < 0 ? out.length : i, 0, c);
      });
      byDay.set(k, out);
    });
    const days = [];
    for (let i = 0; i < 5; i++) { const k = addDays(monday, i).getTime(); days.push({ date: k, lessons: byDay.get(k) || [] }); }
    return days;
  }

  let roosterKey = ls.get('cp:roosterKey', null);
  /* het portaal geeft soms een lege week terug; dan nog één keer proberen */
  async function loadRooster(monday) {
    if (DEMO) return DEMO.rooster(monday);
    /* uitgelogd bij Zermelo: het rooster van het portaal laten zien (de koppeling blijft staan), tot je weer inlogt */
    if (zm && !S.zmNeedLogin) {
      try { return rememberRooms(await loadZermelo(monday)); } catch (e) { if (!S.zmNeedLogin) throw e; }
    }
    const days = await loadRoosterOnce(monday);
    return rememberRooms(days.length ? days : await loadRoosterOnce(monday));
  }
  /* het gewone lokaal per les onthouden (dag + tijd + vak); is het later anders, dan weten we waar het eerst was */
  function rememberRooms(days) {
    const seen = ls.get('cp:lokSeen', {}) || {}, cutoff = Date.now() - 21 * 864e5;
    days.forEach(d => d.lessons.forEach(l => {
      if (!l.lokaal || !l.vak) return;
      const k = d.date + '|' + (l.tijd || '').split('-')[0].trim() + '|' + l.vak.toLowerCase();
      if (l.lokaalAnders) { if (!l.wasLokaal && seen[k] && seen[k] !== l.lokaal) l.wasLokaal = seen[k]; }
      else seen[k] = l.lokaal;
    }));
    Object.keys(seen).forEach(k => { if (+k.split('|')[0] < cutoff) delete seen[k]; });
    ls.set('cp:lokSeen', seen);
    return days;
  }
  async function loadRoosterOnce(monday) {
    if (!roosterKey) {
      const base = await fetchDoc(P_ROOSTER, '.som_rooster');
      const a = base.querySelector('.som_rooster .wp3-portlet-navigation a[href*="startdate"]');
      const m = a && a.getAttribute('href').match(/(startdate\d*)=/);
      roosterKey = m ? m[1] : 'startdate';
      ls.set('cp:roosterKey', roosterKey);
    }
    const doc = await fetchDoc(P_ROOSTER + '?' + roosterKey + '=' + fmt(monday), '.som_rooster');
    const days = [];
    doc.querySelectorAll('.som_rooster .wp3-portlet-content .wp3-portlet-table-wrapper').forEach(w => {
      const h = w.querySelector('.wp3-portlet-table-data-currday');
      const date = h ? parseNlDate(h.textContent) : null;
      if (!date) return;
      const lessons = [];
      w.querySelectorAll(':scope > table > tbody > tr').forEach(tr => {
        const q = cls => { const td = tr.querySelector('td.' + cls); return td ? clean(td.textContent) : ''; };
        if (!q('time') && !q('course')) return;
        lessons.push({ tijd: q('time'), uur: q('hour'), lokaal: q('classroom'), vak: q('course'), groep: q('group'), docent: q('teacher'), status: clean(tr.className) });
      });
      days.push({ date: date.getTime(), lessons });
    });
    return days;
  }

  /* docenten: code (= begin van het e-mailadres) -> naam, e-mail, vakken. Een week bewaard. */
  let docenten = ls.get('cp:docenten', null);
  async function loadDocenten(force) {
    if (DEMO) return (docenten = DEMO.docenten || { list: {}, vakken: {}, t: Date.now() });
    /* een lege lijst (bijv. opgehaald terwijl je uitgelogd was) telt niet: dan opnieuw ophalen */
    const filled = docenten && docenten.list && Object.keys(docenten.list).length;
    if (!force && filled && Date.now() - docenten.t < 7 * 864e5) return docenten;
    const base = await fetchDoc('/Portaal/Mijn_info/Docenten', '.som_docenten');
    const w = base.querySelector('.som_docenten');
    const id = w.getAttribute('rel') || (w.id || '').replace(/\D/g, '');
    const r = await fetch('/Portaal/Mijn_info/Docenten?wis_ajax&ajax_object=' + encodeURIComponent(id), { credentials: 'same-origin', cache: 'no-store' });
    if (new URL(r.url).hostname !== HOST || r.status === 401 || r.status === 403) throw loggedOut();
    if (!r.ok) throw new Error('De docentenlijst van het portaal kon niet worden opgehaald.');
    const d = new DOMParser().parseFromString(await r.text(), 'text/html');
    const list = {}, vakken = {};
    d.querySelectorAll('li').forEach(li => {
      const name = clean((li.querySelector('.wp3-header') || {}).textContent);
      const mail = (li.querySelector('a[href^="mailto:"]') || { getAttribute: () => '' }).getAttribute('href').replace(/^mailto:/i, '');
      if (!name || !mail) return;
      const code = mail.split('@')[0].toLowerCase();
      const vk = [...li.querySelectorAll('.wp3-course span[title]')].map(s => { vakken[clean(s.textContent).toLowerCase()] = s.getAttribute('title'); return s.getAttribute('title'); });
      list[code] = { name, mail, vakken: vk };
    });
    if (!Object.keys(list).length) throw new Error('De docentenlijst van het portaal is leeg.');
    docenten = { list, vakken, t: Date.now() };
    ls.set('cp:docenten', docenten);
    return docenten;
  }
  const docent = code => docenten && docenten.list[String(code || '').toLowerCase().split(/[ ,]/)[0]];
  function showDocent(code, tried) {
    const dc = docent(code);
    /* niet gevonden: de lijst kan oud of leeg zijn (bijv. opgehaald terwijl je uitgelogd was). Eén keer opnieuw ophalen */
    if (!dc && !tried && !DEMO) {
      const w = document.createElement('div');
      w.className = 'modal';
      w.innerHTML = `<div class="sheet"><h3>${esc(String(code).toUpperCase())}</h3><div class="spinner" style="margin:6px auto"></div><p class="small muted" style="text-align:center">Docent opzoeken…</p></div>`;
      app.appendChild(w);
      loadDocenten(true).catch(e => e).then(res => {
        if (!w.isConnected) return;
        w.remove();
        showDocent(code, res instanceof Error && res.message === 'login' ? 'login' : true);
      });
      return;
    }
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>${esc(dc ? dc.name : String(code).toUpperCase())}</h3>
      ${dc ? `<div class="listrow"><span class="muted">Code</span><b>${esc(String(code).toUpperCase())}</b></div>
        <div class="listrow"><span class="muted">E-mail</span><b style="user-select:text">${esc(dc.mail)}</b></div>
        ${dc.vakken.length ? `<div class="listrow"><span class="muted">Vakken</span><b>${esc(dc.vakken.join(', '))}</b></div>` : ''}
        <div class="row"><button class="btn" data-a="mail">Mail sturen</button><button class="btn ghost" data-a="copy">Kopieer e-mail</button></div>`
        : tried === 'login' ? `<p class="small muted">Je bent uitgelogd bij school. Log opnieuw in om de gegevens van deze docent te zien.</p><button class="btn" data-a="relog">Opnieuw inloggen</button>`
        : `<p class="small muted">${docenten && docenten.list && Object.keys(docenten.list).length ? 'Deze docent staat niet in je docentenlijst op het portaal.' : 'De docentenlijst kon niet worden opgehaald. Probeer het later opnieuw.'}</p>`}
      <button class="btn ghost" data-a="close">Sluiten</button></div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    const rb = m.querySelector('[data-a=relog]');
    if (rb) rb.onclick = () => { m.remove(); relogin(); };
    const mb = m.querySelector('[data-a=mail]');
    if (mb) mb.onclick = () => { if (Native && Native.open) Native.open('mailto:' + dc.mail); else location.href = 'mailto:' + dc.mail; };
    const cb = m.querySelector('[data-a=copy]');
    if (cb) cb.onclick = async () => { try { await navigator.clipboard.writeText(dc.mail); cb.textContent = 'Gekopieerd ✓'; } catch (e) { cb.textContent = dc.mail; } };
    app.appendChild(m);
  }

  /* docentcode als tikbare knop; volledige naam als die bekend is (full: hele naam, anders achternaam) */
  function docBtn(code, full) {
    const dc = docent(code);
    const label = dc ? (full ? dc.name : dc.name.replace(/^([A-Z]\.)+\s*/, '').split(' - ')[0]) : cap(String(code));
    return `<button class="doc" data-doc="${esc(String(code).split(/[ ,]/)[0])}">${esc(label)}</button>`;
  }

  async function loadAbsence() {
    if (DEMO) return DEMO.absence;
    let doc = await fetchDoc(P_ABSENTIE, '.som_absentie');
    /* het portaal laadt de absentie vaak pas na via ajax (net als de docentenlijst): dan staat er bij de eerste keer niks.
       Haal in dat geval zelf het ajax-deel op, en probeer het zo nodig nog één keer */
    const hasTotals = d => d.querySelector('.wp3-absence_stats_overview .totals');
    for (let i = 0; i < 2 && !hasTotals(doc); i++) {
      const w = doc.querySelector('.som_absentie');
      const id = w && (w.getAttribute('rel') || (w.id || '').replace(/\D/g, ''));
      if (id) {
        const r = await fetch(P_ABSENTIE + '?wis_ajax&ajax_object=' + encodeURIComponent(id), { credentials: 'same-origin', cache: 'no-store' });
        const d = new DOMParser().parseFromString('<div class="som_absentie">' + await r.text() + '</div>', 'text/html');
        if (hasTotals(d)) { doc = d; break; }
      }
      await new Promise(res => setTimeout(res, 1200));
      doc = await fetchDoc(P_ABSENTIE, '.som_absentie');
    }
    const totals = [...doc.querySelectorAll('.som_absentie .wp3-absence_stats_overview .totals')].map(t => ({
      label: clean((t.querySelector('.wp3-small-header') || t).textContent).replace(/:$/, '').replace(/\s+,/g, ','),
      value: clean((t.querySelector('.wp3-absence-stats-result') || t).textContent).replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
    }));
    const items = [];
    doc.querySelectorAll('.som_absentie .wp3-portlet-content .wp3-portlet-table-wrapper').forEach(w => {
      const h = w.querySelector('.wp3-portlet-table-data-currday');
      const date = h ? parseNlDate(h.textContent) : null;
      w.querySelectorAll(':scope > table > tbody > tr').forEach(tr => {
        const q = cls => { const td = tr.querySelector('td.' + cls); return td ? clean(td.textContent) : ''; };
        const abs = q('absentie');
        if (abs) items.push({ date: date ? date.getTime() : null, uur: q('hour'), vak: q('course'), absentie: abs, afgehandeld: q('handled') });
      });
    });
    return { totals, items };
  }

  /* ---------- stijl ---------- */
  const CSS = `
  /* Ontwerp: een lesrooster-bord. Grote dagtitel, rustige lijsten met haarlijnen; kaarten alleen voor wat los staat.
     Display: Bricolage Grotesque (titels en cijfers) · tekst: Figtree · data: JetBrains Mono (tijden, lokalen, vakcodes). */
  :host { all: initial; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  .app {
    --bg: #0d0c0a; --surface: #161512; --surface2: #201e1a; --line: #2b2924; --fg: #f3f1ec; --fg2: #c9c5bb; --muted: #8d887d; --nav: #0d0c0a;
    --accent: #ffd34d; --ink: #000; --accent-text: var(--accent);
    --red: #ff6b5e; --red-bg: #2b1311; --red-line: #5e2822; --red-fg: #ffd9d4; --good: #4fd98a; --good-bg: #10261a; --gold: #ffc83d; --gold-bg: #2b2310; --blue: #5aa9ff; --violet: #b58cff;
    --vk-l: 74%; --vk-bg: .16;
    --f-display: 'Bricolage Grotesque', 'Segoe UI', system-ui, sans-serif;
    --f-body: 'Figtree', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    --f-mono: 'JetBrains Mono', ui-monospace, Consolas, monospace;
    --card: var(--surface); --card2: var(--surface2);
    position: fixed; inset: 0; background: var(--bg); color: var(--fg); font: 15px/1.45 var(--f-body);
    display: flex; flex-direction: column; overflow: hidden; user-select: none; color-scheme: dark;
    touch-action: manipulation; /* tikken reageert meteen (geen wachten op een eventuele dubbeltik) */
  }
  .app.light {
    --bg: #f6f5f2; --surface: #ffffff; --surface2: #efede8; --line: #e2dfd7; --fg: #17160f; --fg2: #45423a; --muted: #6f6b61; --nav: #ffffff;
    --red: #d6382b; --red-bg: #fdecea; --red-line: #f2bdb7; --red-fg: #7d1d15; --good: #138a4a; --good-bg: #e5f5ec; --gold: #a86f00; --gold-bg: #fdf3dc; --blue: #1f6fd1; --violet: #7a4fd6;
    --vk-l: 36%; --vk-bg: .13; color-scheme: light; --accent-text: color-mix(in srgb, var(--accent) 42%, #000); /* 42%: ook met een witte of gele accentkleur goed leesbaar op wit (minstens 4,5:1) */
  }
  /* thema met achtergrondfoto: foto onder een donkere (of lichte) waas, vlakken half doorzichtig */
  .app.photo { background: linear-gradient(180deg, rgb(var(--shade) / .25) 0%, rgb(var(--shade) / .55) 35%, rgb(var(--shade) / .82) 100%), var(--photo) center / cover no-repeat, var(--bg);
    --shade: 13 12 10; --surface: rgb(22 21 18 / .82); --surface2: rgb(40 38 33 / .78); --line: rgb(255 255 255 / .12); --nav: rgb(13 12 10 / .9); }
  .app.photo.light { --shade: 246 245 242; --surface: rgb(255 255 255 / .86); --surface2: rgb(239 237 232 / .86); --line: rgb(0 0 0 / .1); --nav: rgb(255 255 255 / .92); }
  .app.photo header h1, .app.photo .hdate { text-shadow: 0 1px 12px rgb(var(--shade) / .7); }
  .app.photo .card-box.les:not(.now):not(.vervallen) { background: rgb(var(--shade) / .62); border-radius: 12px; border-bottom: 0; margin-bottom: 4px; padding-inline: 10px; }
  .panel { position: absolute; inset: 0; z-index: 45; background: var(--bg); overflow-y: auto; padding: 18px 20px 28px; display: flex; flex-direction: column; gap: 14px; }
  .panel > * { flex-shrink: 0; } /* anders worden bij een lang scherm de knoppenrijen platgedrukt tot niks */
  /* volledig scherm (rooster van iemand anders, tabbalk, datagebruik…): openen met een klein stukje omhoog schuiven en
     invagen; sluiten met vervagen (een stille kopie speelt dat af, zie Element.remove hieronder) */
  .panel { animation: panelin .3s cubic-bezier(.2, .8, .2, 1) backwards; }
  @keyframes panelin { from { opacity: 0; transform: translateY(18px); } }
  .panel.pghost { animation: panelout .22s ease forwards; pointer-events: none; z-index: 46; }
  @keyframes panelout { to { opacity: 0; transform: translateY(12px); } }
  /* de lessen in een net geladen rooster rustig laten verschijnen (in plaats van in één keer) */
  .panel [data-body] > * { animation: tipfade .25s ease backwards; }
  /* de sluit-kopie: de inhoud niet opnieuw laten invagen (een kopie begint zijn animaties opnieuw), alleen het geheel vervaagt */
  .panel.pghost * { animation: none !important; }
  @media (prefers-reduced-motion: reduce) { .panel, .panel.pghost, .panel [data-body] > * { animation: none; } }
  .app.photo .panel { background: rgb(var(--shade) / .94); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); }
  .panel-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .panel-h h2 { font-size: 28px; }
  .panel-h .btn { padding: 9px 16px; font-size: 15px; }
  .setrow { appearance: none; display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; background: none; border: 0; border-bottom: 1px solid var(--line); padding: 4px 0 12px; color: var(--fg); }
  .setrow .sr-pic { width: 46px; height: 46px; border-radius: 12px; background: var(--pic) var(--pos, 50% 50%) / cover no-repeat; box-shadow: 0 0 0 1px var(--line); flex-shrink: 0; }
  .setrow .sr-t { flex: 1; min-width: 0; }
  .setrow .sr-t b { display: block; font: 700 16px var(--f-display); }
  .setrow .sr-t small { color: var(--muted); font-size: 13px; }
  .setrow .go { color: var(--muted); font: 700 20px var(--f-display); }
  .themes { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .theme { appearance: none; border: 2px solid transparent; border-radius: 14px; padding: 0; overflow: hidden; background: var(--surface2); color: var(--fg); text-align: left; }
  .theme .tpic { display: block; aspect-ratio: 16 / 11; background: var(--pic) var(--pos, 50% 50%) / cover no-repeat, linear-gradient(160deg, #222, #000); position: relative; }
  .theme .tpic i { position: absolute; left: 6px; bottom: 6px; width: 14px; height: 14px; border-radius: 50%; background: var(--dot); box-shadow: 0 0 0 2px rgb(0 0 0 / .4); }
  .theme span.tn { display: block; padding: 6px 8px 7px; font: 600 12px var(--f-body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .theme.on { border-color: var(--accent); }
  .photo-row { display: flex; gap: 8px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
  .photo-row .btn { padding: 9px 14px; font-size: 14px; }
  .photo-row input[type=file] { display: none; }
  /* logo's */
  .logos { display: flex; align-items: center; justify-content: center; gap: 22px; padding: 14px; border-radius: 14px; background: #fff; }
  .logos img { height: 38px; width: auto; }
  .zm-mark { display: inline-flex; align-items: center; gap: 6px; }
  .zm-mark img { height: 12px; width: auto; }
  /* voorwaarden bij de eerste start */
  .terms { position: absolute; inset: 0; z-index: 90; background: var(--bg); overflow-y: auto; padding: 24px 22px 28px; display: flex; flex-direction: column; gap: 14px; }
  .terms h2 { font-size: 28px; }
  .terms ul { margin: 0; padding-left: 18px; display: grid; gap: 8px; color: var(--fg2); font-size: 14px; }
  .terms ul b { color: var(--fg); }
  .terms label.agree { display: flex; gap: 12px; align-items: flex-start; padding: 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); font-size: 14px; }
  .terms label.agree input { width: 22px; height: 22px; accent-color: var(--accent); flex-shrink: 0; margin: 0; }
  .terms .btn[disabled] { opacity: .4; }
  button { font-family: inherit; cursor: pointer; }
  button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  /* kop en tabbalk */
  header { display: flex; align-items: flex-end; gap: 12px; padding: 16px 20px 10px; flex-shrink: 0; }
  .hmark { width: 40px; height: 40px; border-radius: 11px; flex-shrink: 0; align-self: center; }
  .hd { flex: 1; min-width: 0; }
  .hdate { margin: 0 0 2px; font: 600 13px/1.1 var(--f-body); color: var(--fg2); }
  header h1 { margin: 0; font: 800 30px/1.05 var(--f-display); letter-spacing: -.025em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  header h1 i { font-style: normal; color: var(--accent-text); }
  .ibtn { appearance: none; border: 1px solid var(--line); background: var(--surface); color: var(--fg); width: 40px; height: 40px; border-radius: 12px;
    font-size: 18px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .ibtn svg { width: 18px; height: 18px; }
  .ibtn.spin svg { animation: rot .8s linear infinite; }
  .pageghost { position: absolute; left: 0; right: 0; overflow: hidden; pointer-events: none; z-index: 4; transition: transform .3s cubic-bezier(.2, .8, .2, 1), opacity .2s; }
  main { flex: 1; overflow-y: auto; overflow-x: hidden; -webkit-overflow-scrolling: touch; position: relative; overscroll-behavior: contain; }
  .pad { padding: 4px 20px 28px; display: flex; flex-direction: column; gap: 12px; }
  nav.tabs { flex-shrink: 0; display: grid; grid-template-columns: repeat(5, 1fr); border-top: 1px solid var(--line); background: var(--nav); padding: 6px 6px 10px; position: relative; }
  /* het gekleurde vlakje achter het actieve icoon schuift mee naar het tabblad waar je heen gaat */
  nav.tabs .tabpill { position: absolute; left: 0; top: 0; height: 28px; width: 46px; border-radius: 14px; background: color-mix(in srgb, var(--accent) 22%, transparent); pointer-events: none;
    transition: transform .32s cubic-bezier(.3, 1.3, .5, 1), width .32s; }
  nav.tabs .tabpill.instant { transition: none; }
  nav.tabs button { z-index: 1; }
  nav.tabs button { appearance: none; border: 0; background: none; color: var(--muted); font: 600 11px var(--f-body); display: flex; flex-direction: column;
    align-items: center; gap: 3px; padding: 4px 0; position: relative; }
  nav.tabs button .ico { width: 46px; height: 28px; border-radius: 14px; display: flex; align-items: center; justify-content: center; transition: background .2s; }
  nav.tabs button svg { width: 22px; height: 22px; }
  nav.tabs button.on { color: var(--fg); }
  nav.tabs button.on .ico { color: var(--accent-text); }
  nav.tabs .dot { position: absolute; top: 0; left: calc(50% + 7px); min-width: 17px; height: 17px; padding: 0 4px; border-radius: 9px; background: var(--red);
    color: #fff; font: 700 10px/17px var(--f-mono); text-align: center; box-shadow: 0 0 0 2px var(--nav); }
  /* telefoon liggend: kop en tabbalk kleiner, zodat er genoeg plek overblijft voor de inhoud */
  @media (orientation: landscape) and (max-height: 500px) {
    header { padding: 8px 20px 6px; align-items: center; }
    .hmark, header .ibtn { width: 34px; height: 34px; }
    header h1 { font-size: 22px; }
    nav.tabs { padding: 3px 6px 5px; }
    nav.tabs button { flex-direction: row; justify-content: center; gap: 6px; padding: 2px 0; }
    nav.tabs .dot { left: calc(50% - 6px); }
  }

  /* basis */
  .card-box { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; padding: 14px 16px; }
  .muted { color: var(--muted); }
  .small { font-size: 13px; }
  .center { min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 28px 24px; text-align: center; gap: 14px; }
  .center p { max-width: 34ch; }
  h2 { margin: 0; font: 800 24px/1.15 var(--f-display); letter-spacing: -.02em; text-wrap: balance; }
  p { margin: 0; }
  .btn { appearance: none; border: 0; font: 700 16px var(--f-display); padding: 13px 22px; border-radius: 14px; background: var(--accent); color: var(--ink); }
  .btn:active { transform: scale(.97); }
  .btn.ghost { background: var(--surface2); color: var(--fg); border: 1px solid var(--line); font-weight: 600; }
  /* rode knop: in donker zwarte tekst op het lichte rood, in licht witte tekst op iets donkerder rood (goed leesbaar) */
  .btn.danger { background: var(--red); color: #000; }
  .app.light .btn.danger { background: color-mix(in srgb, var(--red) 85%, #000); color: #fff; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; }
  .spinner { width: 34px; height: 34px; border-radius: 50%; border: 3px solid var(--line); border-top-color: var(--accent); animation: rot .8s linear infinite; }
  @keyframes rot { to { transform: rotate(360deg); } }
  .seg { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
  .seg.wrap { flex-wrap: wrap; overflow: visible; }
  .inp { width: 100%; box-sizing: border-box; background: var(--surface2); color: var(--fg); border: 1px solid var(--line); border-radius: 12px; padding: 11px 12px; font: 600 15px var(--f-body); }
  .inp:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
  .every { display: flex; align-items: center; gap: 10px; margin-top: 10px; font-weight: 600; }
  .every span { white-space: nowrap; }
  .every input.inp { flex: 0 0 80px; width: 80px; text-align: center; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .absx { appearance: none; border: 0; background: var(--surface2); color: var(--muted); width: 26px; height: 26px; border-radius: 13px; font: 700 16px/1 var(--f-body); flex-shrink: 0; margin-left: 8px; }
  .listrow.gone-out { transition: opacity .2s, transform .2s; opacity: 0; transform: translateX(30px); }
  .seg::-webkit-scrollbar { display: none; }
  .seg.fadeR { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 32px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 32px), transparent); }
  .seg button { appearance: none; border: 1px solid var(--line); background: transparent; color: var(--fg2); font: 600 14px var(--f-body); padding: 7px 14px;
    border-radius: 999px; white-space: nowrap; flex-shrink: 0; }
  .seg button.on { background: var(--fg); border-color: var(--fg); color: var(--bg); }
  /* schuivend blokje achter de gekozen knop (zie animSegs) */
  /* altijd (ook vóór het vlakje er is) de rij zelf als ankerpunt, anders stond het vlakje de eerste keer één beeld verkeerd */
  .has-pill, .seg, .modes { position: relative; }
  .has-pill > button { position: relative; z-index: 1; transition: color .22s, border-color .22s; }
  .seg.has-pill > button.on { background: transparent; border-color: transparent; }
  .modes.has-pill > button.on { background: transparent; box-shadow: none; }
  /* alleen zijwaarts schuiven (en breder/smaller worden), nooit omhoog of omlaag komen */
  .segpill { position: absolute; z-index: 0; pointer-events: none; transition: left .3s cubic-bezier(.2,.8,.2,1), width .3s cubic-bezier(.2,.8,.2,1); }
  .seg > .segpill { background: var(--fg); border-radius: 999px; }
  .modes > .segpill { background: var(--surface); border-radius: 9px; box-shadow: 0 1px 0 var(--line), 0 0 0 1px var(--line); }
  @media (prefers-reduced-motion: reduce) { .segpill { transition: none; } }
  .weeknav { display: flex; align-items: center; gap: 8px; }
  .weeknav .lbl { flex: 1; text-align: center; font: 700 16px var(--f-display); color: var(--fg); text-transform: none; letter-spacing: -.01em; }
  .weeknav .lbl small { display: block; font: 500 11px var(--f-mono); color: var(--muted); letter-spacing: .06em; margin-top: 2px; }
  .err { background: var(--red-bg); border: 1px solid var(--red-line); color: var(--red-fg); border-radius: 14px; padding: 12px 14px; font-size: 14px; }
  .empty { color: var(--muted); text-align: center; padding: 30px 10px; display: flex; flex-direction: column; align-items: center; gap: 6px; }
  .empty b { color: var(--fg); font: 700 16px var(--f-display); }
  .skel { display: grid; gap: 10px; }
  .sk { display: block; border-radius: 7px; background: linear-gradient(90deg, var(--surface2) 0%, color-mix(in srgb, var(--fg) 9%, var(--surface2)) 50%, var(--surface2) 100%); background-size: 200% 100%; animation: skmove 1.3s ease-in-out infinite; }
  .sk-les { display: grid; grid-template-columns: 40px 1fr auto; gap: 12px; align-items: center; padding: 12px 4px; border-bottom: 1px solid var(--line); }
  .sk-les > div, .sk-card > div { display: grid; gap: 7px; }
  .sk-card { display: grid; grid-template-columns: 40px 1fr; gap: 12px; }
  @keyframes skmove { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  @media (prefers-reduced-motion: reduce) { .sk { animation: none; } }
  .empty span { font-size: 13px; }
  .empty-ic { width: 46px; height: 46px; color: var(--accent-text); padding: 12px; border-radius: 18px; background: color-mix(in srgb, var(--accent) 14%, var(--surface)); margin-bottom: 4px; }
  .free .empty-ic { width: 38px; height: 38px; padding: 9px; margin-bottom: 2px; }
  .remc { appearance: none; display: flex; align-items: center; gap: 14px; width: 100%; text-align: left; color: var(--fg); font: inherit; padding: 12px 16px; }
  .remc .rt { font: 700 14px var(--f-mono); color: var(--accent-ink, var(--fg)); background: color-mix(in srgb, var(--accent) 22%, transparent); border-radius: 8px; padding: 5px 8px; flex-shrink: 0; }
  .remc + .remc { margin-top: 10px; }
  .day-h + .remc { margin-top: 10px; }
  .remc .rx { flex: 1; min-width: 0; }
  .remc .rx b { display: block; font: 700 15px var(--f-display); overflow-wrap: anywhere; }
  .remc .rx small { color: var(--muted); font-size: 12px; }
  .remc.gone { color: var(--muted); }
  .remc.gone .rx b { text-decoration: line-through; }
  /* kopjes in gewone letters (geen kleine gespatieerde hoofdletters): leest makkelijker. De typemachine-letter (mono)
     is er alleen nog voor gegevens: tijden, lokalen, datums */
  .day-h { font: 600 14px var(--f-body); color: var(--fg2); margin: 12px 2px -2px; }
  .day-h.today { color: var(--accent-text); }
  .setting-h { font: 700 17px var(--f-display); letter-spacing: -.01em; margin-bottom: 10px; }
  .lbl { font: 600 13px var(--f-body); color: var(--fg2); }
  /* vaste afstanden: een kopje of label dat een nieuw stuk in een kaart begint 14 px, een label boven een invulveld 10 px */
  .lbl.sec { display: block; margin-top: 14px; }
  .lbl.fld { display: block; margin-top: 10px; }
  .setting-h.sub { margin-top: 14px; }
  .tag { display: inline-block; font: 700 10px var(--f-mono); padding: 3px 7px; border-radius: 6px; background: var(--accent); color: var(--ink); letter-spacing: .06em; vertical-align: middle; }
  .tag.dim { background: var(--surface2); color: var(--muted); }
  /* de dag op een afgevinkt huiswerkkaartje (onder "Gemaakt"): goed leesbaar, niet doorgestreept */
  .tag.hwday { background: color-mix(in srgb, var(--accent) 16%, var(--surface2)); color: var(--fg); text-transform: uppercase; }
  .hw.past .tag.hwday { background: var(--surface2); color: var(--fg2); }
  .tag.red { background: var(--red); color: #fff; }

  /* vakcode als gekleurd label (kleur per vak) */
  .vk-chip { display: inline-flex; align-items: center; justify-content: center; min-width: 34px; height: 24px; padding: 0 6px; border-radius: 7px;
    font: 700 11px var(--f-mono); letter-spacing: .04em; text-transform: uppercase; vertical-align: middle;
    /* alle vakken één stijl: witte letters op een licht doorzichtig vakje in de accentkleur */
    color: #fff; text-shadow: 0 1px 2px rgb(0 0 0 / .35); background: color-mix(in srgb, var(--accent) 38%, transparent); /* 38%: ook met wit als accent nog leesbaar (4,5:1) */ box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 70%, rgb(255 255 255 / .3)); }
  /* (geen blur achter elk vakje: dat kost op telefoons veel bij het scrollen en je ziet het nauwelijks) */
  /* licht thema: zachte, warme schaduwen in plaats van harde randen, zodat vlakken van de achtergrond loskomen */
  .app.light { --bg: #f3f1ec; --line: #e7e3da; --sh: 0 1px 2px rgb(60 45 10 / .06), 0 4px 16px rgb(60 45 10 / .07); --sh-sm: 0 1px 2px rgb(60 45 10 / .07), 0 2px 6px rgb(60 45 10 / .05); }
  .app.light .card-box, .app.light .stats, .app.light .sheet { border-color: transparent; box-shadow: var(--sh); }
  .app.light .nowcard { box-shadow: var(--sh); }
  .app.light .ibtn, .app.light .wkc:not(.empty), .app.light .seg button:not(.on) { border-color: transparent; box-shadow: var(--sh-sm); background-color: var(--surface); }
  .app.light .wkc.now { background: color-mix(in srgb, var(--accent) 26%, var(--surface)); }
  .app.light .wkc.uit { box-shadow: var(--sh-sm); }
  .app.light .les.now { border-color: transparent; box-shadow: var(--sh), inset 0 0 0 1.5px color-mix(in srgb, var(--accent) 70%, transparent); }
  .app.light .stat + .stat { border-left-color: var(--line); }
  .app.light nav.tabs { border-top-color: transparent; box-shadow: 0 -6px 20px rgb(60 45 10 / .07); }
  .app.light .modal, .app.light .mghost { background: rgb(40 32 15 / .35); } /* ook de sluit-kopie, anders flitste het donker */
  .app.light .nowline, .app.light .nowdot { background: var(--accent-text); box-shadow: none; }
  .app.light .todaycol { background: color-mix(in srgb, var(--accent) 8%, transparent); }
  .app.light .calc-entry { background: color-mix(in srgb, var(--accent) 12%, var(--surface)); }
  .app.light .card-box.hw + .card-box.hw { margin-top: 8px; } /* met schaduwen hebben losse kaarten wat lucht nodig */
  .app.light .check { border-color: #8f897d; } /* goed zichtbaar op wit (contrast ±3,5:1), net als in zwart */
  .app.light .vk-chip { color: var(--fg); background: color-mix(in srgb, var(--accent) 30%, rgb(255 255 255 / .5)); box-shadow: inset 0 0 0 1px rgb(0 0 0 / .08); }

  /* cijfers */
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; border: 1px solid var(--line); border-radius: 18px; overflow: hidden; }
  .stat { padding: 12px 14px; background: var(--surface); }
  .stat + .stat { border-left: 1px solid var(--line); }
  .stat b { display: block; font: 800 28px/1.05 var(--f-display); letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
  .stat span { font-size: 12px; color: var(--muted); }
  .stat.acc b { color: var(--accent-text); }
  /* feitjes-vakje: tikbaar, wisselt met een kort opschuiven; de lijst eronder klapt open zoals de kaarten in Meer */
  .stat.fact { appearance: none; border: 0; border-left: 1px solid var(--line); text-align: left; color: inherit; font: inherit; width: 100%; min-width: 0; cursor: pointer; position: relative; }
  /* nooit afkappen met "...": past de tekst niet op één regel, dan gaat hij netjes naar een tweede regel */
  /* altijd één regel (anders wordt de hele balk hoger) en nooit afgekapt met puntjes: past het niet, dan worden de
     letters iets kleiner (fitFact) */
  .stat.fact span { display: block; white-space: nowrap; overflow: hidden; line-height: 1.25; padding-right: 4px; }
  .stat.fact .chev { position: absolute; top: 12px; right: 11px; font: 700 15px/1 var(--f-body); font-style: normal; color: var(--muted); display: inline-block; transition: transform .34s cubic-bezier(.2, .8, .2, 1); }
  .stat.fact.open .chev { transform: rotate(90deg); }
  .stat.fact.swap b, .stat.fact.swap span { animation: factin .5s cubic-bezier(.2, .8, .2, 1) both; }
  .stat.fact.swap span { animation-delay: .06s; }
  @keyframes factin { from { opacity: 0; transform: translateY(9px); } }
  .facts { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .36s cubic-bezier(.2, .8, .2, 1); }
  .facts.open { grid-template-rows: 1fr; }
  .facts-in { min-height: 0; overflow: hidden; visibility: hidden; transition: visibility 0s .36s; }
  .facts.open .facts-in { visibility: visible; transition: visibility 0s; }
  .facts-box { margin-top: 8px; padding: 4px 14px 10px; border: 1px solid var(--line); border-radius: 18px; background: var(--surface); }
  .app.light .facts-box { border-color: transparent; box-shadow: var(--sh); }
  .fact-row { appearance: none; border: 0; background: none; color: inherit; font: inherit; width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 0; text-align: left; border-bottom: 1px solid var(--line); }
  .fact-row span { font-size: 14px; }
  .fact-row b { font: 800 18px var(--f-display); font-variant-numeric: tabular-nums; flex-shrink: 0; }
  .fact-row.on b { color: var(--accent-text); }
  .fact-row.on span { font-weight: 700; }
  .facts-note { margin: 10px 0 0; }
  /* Eind: de periodecijfers waar het eindcijfer van komt */
  .eind-ps { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; }
  .eind-ps span { padding: 5px 10px; border-radius: 99px; background: var(--surface2); font-size: 12.5px; color: var(--muted); }
  .eind-ps span b { color: var(--fg); font: 800 14px var(--f-display); font-variant-numeric: tabular-nums; margin-left: 2px; }
  .eind-ps i { font-style: normal; color: var(--muted); font-size: 12px; }
  @media (prefers-reduced-motion: reduce) { .facts, .facts-in, .stat.fact .chev { transition: none; } .stat.fact.swap b, .stat.fact.swap span { animation: none; } }
  .vak-h { display: flex; align-items: center; gap: 12px; }
  .vak-h .em { flex-shrink: 0; }
  .vak-h .nm { flex: 1; min-width: 0; }
  .vak-h .nm b { display: block; font: 700 16px/1.2 var(--f-display); overflow-wrap: break-word; } /* lange vaknamen op twee regels, niet afkappen */
  .vak-h .nm span { font-size: 12px; color: var(--muted); }
  .rap { text-align: center; }
  .rap span { display: block; font: 600 9px var(--f-mono); color: var(--muted); text-transform: uppercase; letter-spacing: .1em; margin-top: 3px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
  .chip, .badge { --face: var(--surface2); --cink: var(--fg); }
  .t-rood { --face: var(--red-bg); --cink: var(--red); }
  .t-goud, .t-zilver { --face: var(--good-bg); --cink: var(--good); }
  .t-held, .t-icoon { --face: var(--gold-bg); --cink: var(--gold); }
  .chip { appearance: none; border: 0; min-width: 48px; height: 38px; padding: 0 10px; border-radius: 11px; font: 800 16px var(--f-display);
    background: var(--face); color: var(--cink); position: relative; font-variant-numeric: tabular-nums; }
  .chip small { font: 600 10px var(--f-mono); opacity: .75; margin-left: 4px; }
  /* SO-blok: één bolletje met het blokcijfer en een ›; open schuiven de losse SO's er soepel naast (de rest schuift op) */
  .sob { display: inline-flex; align-items: center; border-radius: 15px; transition: padding .34s cubic-bezier(.2, .8, .2, 1), margin .34s cubic-bezier(.2, .8, .2, 1), box-shadow .3s, background-color .3s; }
  /* open: één "bakje" met een dunne lijn eromheen, zodat je ziet dat de losse SO's bij dit blok horen.
     Lijn als schaduw-rand en de ruimte met negatieve marge: de rij verspringt niet in hoogte */
  .sob.open { padding: 3px; margin: -3px 0; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent) 70%, transparent); background-color: color-mix(in srgb, var(--accent) 8%, transparent); }
  .app.light .sob.open { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent-text) 55%, transparent); background-color: color-mix(in srgb, var(--accent) 12%, transparent); }
  /* het pijltje in dezelfde kleur als het cijfer (zwart op wit, wit op zwart), zodat je ziet dat het blok open kan */
  .sobtn .chev { font-style: normal; font: 800 16px/1 var(--f-body); color: var(--fg); margin-left: 5px; display: inline-block; transition: transform .34s cubic-bezier(.2, .8, .2, 1); }
  .sob.open .sobtn .chev { transform: rotate(180deg); }
  .sosubs { display: inline-grid; grid-template-columns: 0fr; transition: grid-template-columns .34s cubic-bezier(.2, .8, .2, 1); }
  .sob.open .sosubs { grid-template-columns: 1fr; }
  /* alleen uitschuiven, niet ook nog invagen: dat maakte bij begin en eind een extra laag aan en weer weg (schokje) */
  .sosubs-in { min-width: 0; overflow: hidden; display: flex; gap: 6px; padding: 4px 0; margin: -4px 0; transition: padding-left .34s cubic-bezier(.2, .8, .2, 1); }
  .sob.open .sosubs-in { padding-left: 6px; }
  .sosubs .chip { flex-shrink: 0; height: 34px; min-width: 42px; font-size: 14px; background: color-mix(in srgb, var(--accent) 10%, var(--surface2)); }
  .sosubs .chip.locked { height: 34px; }
  @media (prefers-reduced-motion: reduce) { .sob, .sosubs, .sosubs-in, .sobtn .chev { transition: none; } }
  /* "Ga ik over?" */
  .ovcard { display: grid; }
  .ov-h { appearance: none; border: 0; background: none; color: inherit; padding: 0; width: 100%; text-align: left; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .ov-right { display: flex; align-items: center; gap: 8px; }
  .ov-h .chev { font: 700 18px/1 var(--f-body); font-style: normal; color: var(--muted); display: inline-block; transition: transform .34s cubic-bezier(.2, .8, .2, 1); }
  .ovcard.open .ov-h .chev { transform: rotate(90deg); }
  .ov-more { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .36s cubic-bezier(.2, .8, .2, 1); }
  .ovcard.open .ov-more { grid-template-rows: 1fr; }
  .ov-more-in { min-height: 0; overflow: hidden; display: grid; gap: 8px; opacity: 0; transition: opacity .25s, padding-top .36s cubic-bezier(.2, .8, .2, 1); }
  .ovcard.open .ov-more-in { opacity: 1; padding-top: 10px; }
  @media (prefers-reduced-motion: reduce) { .ov-more, .ov-more-in, .ov-h .chev { transition: none; } }
  /* inklapbare kaart (Meldingen, Instellingen): zelfde beweging als "Ga ik over?" */
  .fold-h { appearance: none; border: 0; background: none; color: inherit; padding: 0; width: 100%; text-align: left; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .fold-t { display: grid; gap: 2px; min-width: 0; flex: 1; }
  .fold-r { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .fold-h .sr-pic { width: 38px; height: 38px; border-radius: 11px; background: var(--pic); box-shadow: 0 0 0 1px var(--line); flex-shrink: 0; margin-right: -2px; }
  .ov-list { display: grid; gap: 8px; }
  .fold .setting-h.sub:first-child { margin-top: 0; }
  .fold-t b { font: 700 17px var(--f-display); letter-spacing: -.01em; }
  .fold-t small { font-size: 12.5px; color: var(--muted); }
  .fold-h .chev { font: 700 18px/1 var(--f-body); font-style: normal; color: var(--muted); flex-shrink: 0; transition: transform .34s cubic-bezier(.2, .8, .2, 1); }
  /* met > zodat een uitgeklapte kaart niet ook de kaartjes erbinnen (bijv. per vak) openzet */
  .fold.open > .fold-h .chev { transform: rotate(90deg); }
  .fold-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .36s cubic-bezier(.2, .8, .2, 1); }
  .fold.open > .fold-body { grid-template-rows: 1fr; }
  .fold-in { min-height: 0; overflow: hidden; visibility: hidden; transition: padding-top .36s cubic-bezier(.2, .8, .2, 1), visibility 0s .36s; }
  .fold.open > .fold-body > .fold-in { visibility: visible; padding-top: 10px; transition: padding-top .36s cubic-bezier(.2, .8, .2, 1), visibility 0s; }
  /* knop naar het PTO op de schoolsite, onderaan Cijfers: smal, zoals een dichte kaart */
  .pto-link { appearance: none; width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 11px; padding-bottom: 11px; text-align: left; color: inherit; font: inherit; cursor: pointer; }
  .pto-link .fold-t b { font: 700 15.5px var(--f-display); letter-spacing: -.01em; }
  .sheet.shot { display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
  .sheet.shot > .shot-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; border-radius: 16px; }
  .shot-img { display: block; width: 100%; height: auto; border-radius: 16px; }
  .shot-new { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; font-size: 13px; color: var(--fg2);
    background: color-mix(in srgb, var(--accent) 12%, var(--surface2)); border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line)); }
  .shot-new span { flex: 1; }
  .shot-new .btn { padding: 8px 14px; font-size: 14px; flex-shrink: 0; }
  .shot-btns { gap: 8px; flex-wrap: nowrap; flex-shrink: 0; }
  .shot-btns .btn { flex: 1; }
  .sheet.shot > .btn.ghost[data-a=close] { width: 100%; flex-shrink: 0; }
  .pto-link .chev { font: 700 18px/1 var(--f-body); font-style: normal; color: var(--muted); flex-shrink: 0; }
  /* het kruisje onderaan: rond, in het midden, maakt de kaart weer klein */
  .fold-x { appearance: none; display: grid; place-items: center; width: 36px; height: 36px; margin: 12px auto 2px; border-radius: 50%; border: 1px solid var(--line); background: var(--surface2); color: var(--fg2); font: 600 14px/1 var(--f-body); position: relative; }
  .fold-x::before { content: ''; position: absolute; inset: -4px; }
  .fold-h .chev { transition: transform .34s cubic-bezier(.2, .8, .2, 1); }
  @media (prefers-reduced-motion: reduce) { .fold-body, .fold-in, .fold-h .chev { transition: none; } }
  .ov-pill { padding: 4px 10px; border-radius: 99px; font: 700 12px var(--f-body); white-space: nowrap; }
  .ov-pill.over { background: color-mix(in srgb, var(--good) 18%, var(--surface)); color: var(--good); }
  .app.light .ov-pill.over { color: #1d6b2c; } /* donkerder groen: op het lichte groen anders slecht leesbaar */
  .ov-pill.bespreking { background: color-mix(in srgb, var(--accent) 22%, var(--surface)); color: var(--accent-text); }
  .ov-pill.niet { background: color-mix(in srgb, var(--red) 14%, var(--surface)); color: var(--red); }
  .ov-chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .ov-chip { padding: 4px 8px; border-radius: 8px; background: var(--surface2); font: 600 11px var(--f-mono); color: var(--fg2); }
  .ov-chip b { color: var(--fg); }
  .ov-chip.low { background: color-mix(in srgb, var(--red) 14%, var(--surface)); }
  .ov-chip.low b { color: var(--red); }
  .ov-line { display: flex; gap: 8px; font-size: 13px; align-items: baseline; }
  .ov-line > span:first-child { font-weight: 800; width: 14px; flex-shrink: 0; }
  .ov-line.ok > span:first-child { color: var(--good); }
  .ov-line.no > span:first-child { color: var(--red); }
  /* Leerjaar + "Vorige jaren" en de vakken van een eerder jaar */
  .yearrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .yearrow .linkbtn { width: auto; padding: 6px 0; border-bottom: 0; font-size: 13px; color: var(--accent-text); }
  .oy-vak { padding: 10px 0; border-bottom: 1px solid var(--line); display: grid; gap: 8px; }
  .oy-vak:last-of-type { border-bottom: 0; }  /* cijfer in gewone tekstkleur (wit of zwart) op een rustig grijs vakje */
  .chip.gc, .badge.gc { color: var(--fg); background: var(--surface2); box-shadow: inset 0 0 0 1px var(--line); }
  .hdate { display: flex; white-space: nowrap; overflow: hidden; }
  .hdate .hg { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .hdate .hdd { flex-shrink: 0; }
  /* datum rechtsboven, naast de vernieuwknop: dag erboven, datum eronder */
  .hday { margin: 0 -4px 0 0; align-self: center; display: grid; justify-items: end; gap: 2px; font: 600 11px/1 var(--f-mono); letter-spacing: .1em; text-transform: uppercase; color: var(--muted); white-space: nowrap; flex-shrink: 0; }
  .hday b { color: var(--accent-text); font-weight: 700; }
  /* smalle telefoon: letters van de groet iets dichter op elkaar, zodat ook een langere naam past */
  @media (max-width: 400px) { .hdate { letter-spacing: .04em; } .hday { letter-spacing: .06em; } header { gap: 10px; } }
  .chip.locked { position: relative; overflow: hidden; background: color-mix(in srgb, var(--accent) 16%, var(--surface2)); border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); }
  .chip.locked .blur { filter: blur(5px); user-select: none; }
  .chip.locked::after { content: ''; position: absolute; top: 3px; right: 3px; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); animation: pulse 1.6s ease-in-out infinite; }
  .hide-new { filter: blur(5px); user-select: none; }
  .rap.hide-new .badge { background: var(--surface2) !important; color: var(--fg2) !important; border-color: var(--line) !important; box-shadow: none !important; }
  .chip.locked .blur { color: var(--fg); }
  .chip.locked i { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font: 800 10px var(--f-mono); letter-spacing: .12em; color: var(--accent-text); font-style: normal; animation: pulse 1.6s ease-in-out infinite; }
  .bn.first { display: block; }
  .bn.first .row .btn { flex: 1; }
  .chip.isnew::after { content: ''; position: absolute; top: -3px; right: -3px; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 2px var(--surface); }
  .chip.dev { outline: 2px dashed var(--accent); outline-offset: 1px; }
  .badge { display: inline-flex; align-items: center; justify-content: center; min-width: 46px; height: 38px; padding: 0 8px; border-radius: 11px;
    font: 800 19px var(--f-display); background: var(--face); color: var(--cink); }
  .calc-entry { appearance: none; display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; border: 1px dashed color-mix(in srgb, var(--accent) 60%, var(--line));
    background: color-mix(in srgb, var(--accent) 8%, transparent); color: var(--fg); border-radius: 18px; padding: 14px 16px; }
  .calc-entry b { display: block; font: 700 16px var(--f-display); }
  .calc-entry span { font-size: 12px; color: var(--muted); }
  /* pijltje in een eigen rondje, zodat het op elke achtergrond goed te zien is */
  .calc-entry .go { margin-left: auto; flex-shrink: 0; width: 30px; height: 30px; border-radius: 15px; display: grid; place-items: center; background: var(--accent); color: var(--ink); font: 700 18px/1 var(--f-display); }

  /* huiswerk */
  .hw { display: flex; gap: 12px; align-items: flex-start; }
  .hw + .hw { margin-top: 10px; }
  .hw .em { flex-shrink: 0; padding-top: 1px; }
  .hw .body { flex: 1; min-width: 0; }
  .hw .t { font-weight: 700; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .hw .t .vk { display: none; }
  .hw .txt { color: var(--fg2); font-size: 14px; margin-top: 6px; white-space: pre-line; word-wrap: break-word; user-select: text; }
  .hw .meta { color: var(--muted); font: 500 11px var(--f-mono); margin-top: 6px; letter-spacing: .04em; }
  /* huiswerk: de titel altijd helemaal, de uitleg hooguit één regel met "…"; "Lees meer" klapt hem uit (alleen als het niet past) */
  .hwl-c, .hwl-t { display: block; min-width: 0; flex: 1 1 auto; overflow-wrap: anywhere; }
  .hwlong:not(.open) .hwl-c { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; line-clamp: 1; overflow: hidden; white-space: normal; }
  .hwlong.fits .hwmore { display: none; }
  .hwlong.opening .hwl-c { animation: hwlIn .3s cubic-bezier(.2, .8, .2, 1); }
  @keyframes hwlIn { from { opacity: .4; } }
  .hwmore { appearance: none; border: 0; background: var(--surface2); color: var(--fg); font: 600 12.5px var(--f-body); padding: 6px 11px; border-radius: 999px; margin-top: 8px; display: inline-flex; align-items: center; gap: 4px; cursor: pointer; position: relative; }
  .hwmore::before { content: ''; position: absolute; inset: -6px -4px; }
  .hwmore .chev { font-style: normal; font: 700 14px/1 var(--f-body); color: var(--muted); display: inline-block; transform: rotate(90deg); transition: transform .3s cubic-bezier(.2, .8, .2, 1); }
  .hwlong.open .hwmore .chev { transform: rotate(-90deg); }
  .hw-in-les .hwmore { background: var(--surface); }
  .hw.isdone .hwmore { opacity: .7; }
  @media (prefers-reduced-motion: reduce) { .hwlong.opening .hwl-c { animation: none; } .hwmore .chev { transition: none; } }
  .doc { appearance: none; border: 0; background: none; padding: 0; font: inherit; color: inherit; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; }
  /* "Uitgelogd bij Zermelo / school": blijft staan tot je weer bent ingelogd */
  .outbar { appearance: none; display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; margin: 10px 0 2px; padding: 12px 16px; border-radius: 16px; border: 1px solid color-mix(in srgb, var(--red) 35%, transparent); background: color-mix(in srgb, var(--red) 8%, var(--surface)); color: var(--fg); font: 600 15px var(--f-body); }
  .outbar b { font-weight: 700; color: var(--red); }
  .outbar span { font-size: 13px; color: var(--fg2); }
  /* uitleg bijwerken: een telefoontje dat lijkt op het echte scherm (C.R.H, Android-melding, Downloads, installeren) */
  .ut .sheet { text-align: center; }
  .ut-phone { position: relative; width: 214px; height: 430px; margin: 4px auto 0; border-radius: 30px; border: 7px solid #111; background: var(--bg); overflow: hidden; box-shadow: 0 10px 30px rgba(0, 0, 0, .18); }
  .ut-scr { position: absolute; inset: 0; font-family: var(--f-body); text-align: left; color: var(--fg); }
  /* de vinger: de buitenkant schuift naar de knop (transform), de binnenkant (::before) is het rondje dat bij een tik
     even krimpt. Zo blijft hij bij het tikken op de knop staan (krimpen en verplaatsen op hetzelfde element trok hem
     naar linksboven) en werkt het ook op oudere telefoons */
  .ut-finger { position: absolute; left: 0; top: 0; width: 28px; height: 28px; opacity: 0; transition: transform .65s cubic-bezier(.3, .8, .3, 1), opacity .25s; pointer-events: none; z-index: 9; }
  .ut-finger::before { content: ''; position: absolute; inset: 0; border-radius: 50%; background: rgba(120, 120, 120, .42); border: 2px solid rgba(255, 255, 255, .85); }
  .ut-finger.tap::before { animation: uttap .42s ease; }
  @keyframes uttap { 45% { transform: scale(.72); background: rgba(120, 120, 120, .7); } 100% { transform: none; } }
  /* vaste hoogte voor de uitleg (tot 3 regels) en de knoppen eronder: anders schoof het hele venster op en neer */
  .ut-cap { height: 62px; margin: 12px 4px 4px; font-size: 14px; line-height: 1.4; color: var(--fg2); display: flex; align-items: flex-start; justify-content: center; }
  .ut-cap > span { display: block; }
  .ut-end, .ut-skip { height: 52px; align-items: center; } .ut-end .btn { white-space: nowrap; }
  .ut-cap .ut-nr { display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--accent); color: var(--ink); font: 800 12px var(--f-mono); margin-right: 4px; }
  /* statusbalk van Android */
  .ut-status { position: absolute; top: 0; left: 0; right: 0; height: 20px; padding: 0 12px; display: flex; justify-content: space-between; align-items: center; font: 600 9px var(--f-body); z-index: 6; }
  .ut-sicons { display: flex; gap: 3px; align-items: center; }
  .ut-sicons i { width: 7px; height: 7px; border-radius: 1px; background: currentColor; opacity: .8; }
  .ut-sicons b { width: 14px; height: 7px; border-radius: 2px; border: 1px solid currentColor; }
  /* C.R.H op de achtergrond (het rooster, versimpeld) */
  .ut-app { position: absolute; inset: 20px 0 0; padding: 6px 10px; }
  .ut-hd { display: flex; align-items: center; gap: 7px; margin-bottom: 8px; }
  .ut-hd b { font: 800 17px var(--f-display); }
  .ut-icon { width: 22px; height: 22px; border-radius: 6px; background: #000; object-fit: contain; flex-shrink: 0; }
  .ut-hd .ut-icon { width: 24px; height: 24px; border-radius: 7px; }
  .ut-wk { display: flex; gap: 4px; margin-bottom: 8px; }
  .ut-wk i { flex: 1; height: 16px; border-radius: 8px; background: var(--surface2); }
  .ut-wk i:nth-child(2) { background: var(--fg); }
  .ut-les { display: grid; grid-template-columns: 16px 1fr 26px; gap: 6px; align-items: center; height: 40px; padding: 0 8px; margin-bottom: 6px; border-radius: 12px; background: var(--surface); border: 1px solid var(--line); }
  .ut-les b { height: 12px; border-radius: 3px; background: var(--surface2); }
  .ut-les span { height: 8px; border-radius: 4px; background: var(--surface2); }
  .ut-les i { height: 14px; border-radius: 5px; background: var(--surface2); }
  .ut-nav { position: absolute; left: 0; right: 0; bottom: 0; height: 34px; display: flex; justify-content: space-around; align-items: center; background: var(--nav); border-top: 1px solid var(--line); }
  .ut-nav i { width: 14px; height: 14px; border-radius: 4px; border: 1.6px solid var(--muted); }
  .ut-nav i.on { border-color: var(--fg); background: color-mix(in srgb, var(--accent) 50%, transparent); }
  .ut-dim { position: absolute; inset: 0; background: rgba(0, 0, 0, .38); z-index: 3; animation: utfade .25s ease both; }
  @keyframes utfade { from { opacity: 0; } }
  /* het updatevenster zoals in C.R.H */
  .ut-sheet { position: absolute; left: 0; right: 0; bottom: 0; z-index: 4; padding: 12px 12px 10px; border-radius: 18px 18px 0 0; background: var(--surface); display: grid; gap: 5px; animation: utup .35s ease both; }
  .ut-sheet .h { font: 800 14px var(--f-display); }
  .ut-sheet small, .ut-row small, .ut-heads small, .ut-done small { font-size: 9.5px; line-height: 1.3; color: var(--muted); }
  .ut-sheet small.lbl { color: var(--fg2); font-weight: 600; margin-top: 2px; }
  .ut-notes { padding: 6px 8px; border-radius: 9px; background: var(--surface2); font-size: 9.5px; line-height: 1.35; color: var(--fg2); }
  .ut-msg { text-align: center; color: var(--accent-text) !important; font-weight: 700; min-height: 12px; }
  @keyframes utup { from { transform: translateY(60px); opacity: 0; } }
  .ut-btn { padding: 8px; border-radius: 11px; background: var(--accent); color: var(--ink); font: 700 12px var(--f-body); text-align: center; transition: transform .15s, filter .15s, opacity .2s; }
  .ut-btn.ghost { background: transparent; color: var(--fg); border: 1px solid var(--line); font-weight: 600; }
  .ut-btn.off { opacity: .45; }
  .ut-seg { display: flex; gap: 4px; }
  .ut-seg i { flex: 1; padding: 4px 0; border-radius: 99px; border: 1px solid var(--line); font: 600 8.5px var(--f-body); font-style: normal; text-align: center; color: var(--fg2); }
  .ut-seg i.on { background: var(--fg); color: var(--bg); border-color: var(--fg); }
  /* ingedrukt: even kleiner en weer terug. Dat gebeurt in tapOn met een losse animatie op "scale": een CSS-animatie hier
     verving de inschuif-animatie van het element (bijv. de downloadmelding), waardoor het naar zijn beginplek sprong */
  .ut-store { position: absolute; left: 8px; right: 8px; top: 196px; z-index: 4; padding: 8px 12px; border-radius: 14px; background: var(--surface); border: 1px solid var(--line); display: grid; gap: 5px; animation: utup .35s .2s ease both; }
  .ut-sh { display: flex; justify-content: space-between; align-items: baseline; }
  .ut-sh b { font: 700 11px var(--f-body); } .ut-sh small { font-size: 9.5px; color: var(--muted); }
  .ut-sb { height: 6px; border-radius: 3px; background: var(--surface2); overflow: hidden; }
  .ut-sb i { display: block; height: 100%; width: 64%; border-radius: 3px; background: var(--accent); transition: width .9s cubic-bezier(.3, .8, .3, 1); }
  .ut-store.freed .ut-sb i { width: 52%; }
  .ut-free { font: 700 9.5px var(--f-body); color: var(--accent-text); opacity: 0; transform: translateY(4px); transition: opacity .4s .3s, transform .4s .3s; }
  .ut-store.freed .ut-free { opacity: 1; transform: none; }
  /* melding van Android bovenin */
  .ut-heads { position: absolute; top: 22px; left: 6px; right: 6px; z-index: 7; padding: 8px 10px; border-radius: 16px; background: #f4f2f8; color: #1b1b1f; box-shadow: 0 6px 18px rgba(0, 0, 0, .25); display: grid; gap: 2px; animation: utdown .35s ease both; transition: transform .15s; }
  .ut-heads > b { font-size: 11px; }
  .ut-heads small { color: #46464f !important; }
  .ut-nh { display: flex; align-items: center; gap: 5px; font-size: 8.5px; color: #46464f; margin-bottom: 2px; }
  .ut-nh b { font-weight: 600; } .ut-nh em { font-style: normal; opacity: .7; }
  .ut-nh .ut-icon { width: 13px; height: 13px; border-radius: 4px; }
  .ut-dlic { width: 13px; height: 13px; border-radius: 50%; background: #3a6ea5; color: #fff; display: grid; place-items: center; font: 700 9px/1 var(--f-body); }
  @keyframes utdown { from { transform: translateY(-50px); opacity: 0; } }
  .ut-prog { height: 4px; border-radius: 2px; background: #d9d7e0; overflow: hidden; margin-top: 4px; }
  .ut-prog i { display: block; height: 100%; width: 0; background: #3a6ea5; transition: width .08s linear; }
  /* de app Downloads van Android */
  .ut-dl { position: absolute; inset: 20px 0 0; background: #fbf8fd; color: #1b1b1f; padding: 0 8px; animation: utfade .25s ease both; }
  .ut-dlbar { display: flex; align-items: center; gap: 10px; height: 40px; padding: 0 4px; font-size: 14px; }
  .ut-dlbar b { flex: 1; font: 600 15px var(--f-body); }
  .ut-dlday { display: block; margin: 8px 6px 4px; font-size: 9px; color: #46464f; font-weight: 600; }
  .ut-row { display: flex; gap: 9px; align-items: center; padding: 7px 6px; border-radius: 12px; transition: transform .15s, filter .15s, background .2s; }
  .ut-row b { display: block; font-size: 10.5px; font-weight: 600; }
  .ut-row small { color: #46464f !important; }
  .ut-fic { flex-shrink: 0; width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; font: 800 7.5px var(--f-body); color: #fff; }
  .ut-fic.apk { background: #e3f6ea; color: #3ddc84; }
  .ut-fic.img { background: linear-gradient(135deg, #7fb6e8, #e8c37f); }
  .ut-fic.pdf { background: #e2574c; }
  .ut-apkic { width: 22px; height: 22px; fill: currentColor; color: #3ddc84; }
  /* het installatievenster van Android */
  .ut-inst { position: absolute; left: 8px; right: 8px; bottom: 14px; z-index: 5; padding: 14px; border-radius: 22px; background: #fbf8fd; color: #1b1b1f; animation: utup .3s ease both; }
  .ut-ih { display: flex; align-items: center; gap: 8px; }
  .ut-ih .ut-icon { width: 30px; height: 30px; border-radius: 8px; }
  .ut-ih b { font: 600 14px var(--f-body); }
  .ut-inst p { margin: 10px 0 12px; font-size: 10.5px; line-height: 1.4; color: #46464f; }
  .ut-ib { display: flex; justify-content: flex-end; gap: 16px; font: 600 11px var(--f-body); color: #3a6ea5; }
  .ut-ib span { padding: 4px 6px; border-radius: 8px; transition: transform .15s, background .15s; }
  .ut-ib .pressed { background: rgba(58, 110, 165, .15); }
  .ut-ind { height: 4px; border-radius: 2px; background: #d9d7e0; overflow: hidden; margin-bottom: 4px; }
  .ut-ind i { display: block; width: 40%; height: 100%; background: #3a6ea5; animation: utind 1s ease-in-out infinite; }
  @keyframes utind { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
  /* zwart thema: dan staat je telefoon meestal ook donker, dus de schermen van Android ook donker (zoals echt) */
  .app:not(.light) .ut-heads, .app:not(.light) .ut-inst { background: #2b2930; color: #e6e1e5; }
  .app:not(.light) .ut-dl { background: #141218; color: #e6e1e5; }
  .app:not(.light) .ut-heads small, .app:not(.light) .ut-nh, .app:not(.light) .ut-row small, .app:not(.light) .ut-dlday, .app:not(.light) .ut-inst p { color: #cac4d0 !important; }
  .app:not(.light) .ut-prog, .app:not(.light) .ut-ind { background: #49454f; }
  .app:not(.light) .ut-prog i, .app:not(.light) .ut-ind i { background: #a8c7fa; }
  .app:not(.light) .ut-ib { color: #a8c7fa; }
  .app:not(.light) .ut-ib .pressed { background: rgba(168, 199, 250, .16); }
  .app:not(.light) .ut-dlic { background: #a8c7fa; color: #062e6f; }
  .app:not(.light) .ut-fic.apk { background: #1f3a2a; }
  /* weer in C.R.H: "Bijgewerkt" (zoals in de app) en de download gaat de prullenbak in */
  .ut-done { position: absolute; left: 8px; right: 8px; top: 120px; z-index: 4; padding: 10px 12px; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); box-shadow: 0 10px 26px rgba(0, 0, 0, .22); display: grid; gap: 4px; animation: utup .35s ease both; }
  .ut-dh { display: flex; align-items: center; gap: 7px; }
  .ut-dh span { width: 18px; height: 18px; border-radius: 9px; background: var(--accent); color: var(--ink); display: grid; place-items: center; font: 700 10px var(--f-mono); }
  .ut-dh b { font: 800 12px var(--f-display); }
  .ut-clean { position: absolute; left: 0; right: 0; bottom: 34px; height: 120px; z-index: 4; background: linear-gradient(to top, var(--bg) 70%, transparent); }
  .ut-ground { position: absolute; left: 10px; right: 10px; bottom: 16px; height: 2px; background: var(--line); }
  .ut-bin { position: absolute; right: 16px; bottom: 18px; width: 36px; height: 44px; fill: none; stroke: var(--fg); stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .ut-lid { transform-origin: 6px 10px; }
  .ut-walker { position: absolute; left: -70px; bottom: 18px; width: 72px; height: 66px; }
  .ut-man { position: absolute; left: 0; bottom: 0; width: 38px; height: 66px; fill: none; stroke: var(--fg); stroke-width: 3; stroke-linecap: round; }
  .ut-file { position: absolute; right: 0; bottom: 20px; width: 28px; height: 34px; border-radius: 5px; background: #e3f6ea; border: 1px solid #3ddc84; display: grid; place-items: center; align-content: center; gap: 0; transform: rotate(-8deg); }
  .ut-file .ut-apkic { width: 16px; height: 16px; }
  .ut-file small { font: 800 6.5px var(--f-mono); color: #1d7a45; }
  .ut-leg1, .ut-leg2 { transform-origin: 20px 40px; }
  /* het poppetje loopt naar de prullenbak met de download; daar gaat de klep open en valt hij erin */
  .ut-clean.go .ut-walker { animation: utwalk 2.2s ease-in-out forwards; }
  .ut-clean.go .ut-leg1 { animation: utstep .35s ease-in-out 6 alternate; }
  .ut-clean.go .ut-leg2 { animation: utstep .35s ease-in-out 6 alternate-reverse; }
  .ut-clean.go .ut-lid { animation: utlid 3.4s ease forwards; }
  .ut-clean.go .ut-file { animation: utdrop 3.4s ease forwards; }
  @keyframes utwalk { to { left: 110px; } } /* stopt vlak voor de prullenbak: de download hangt er precies boven */
  @keyframes utstep { from { transform: rotate(-18deg); } to { transform: rotate(18deg); } }
  @keyframes utlid { 0%, 55% { transform: none; } 65%, 85% { transform: rotate(-40deg); } 100% { transform: none; } }
  @keyframes utdrop { 0%, 64% { transform: rotate(-8deg); opacity: 1; } 72% { transform: translate(2px, -12px) rotate(14deg); opacity: 1; } 88% { transform: translate(4px, 30px) rotate(40deg) scale(.55); opacity: 0; } 100% { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .ut-clean.go .ut-walker { animation-duration: .01s; } .ut-finger { transition: none; } }
  /* "… nieuw in week …" bij Huiswerk: zelfde vorm, in de accentkleur */
  .outbar.newbar { border-color: color-mix(in srgb, var(--accent) 35%, transparent); background: color-mix(in srgb, var(--accent) 8%, var(--surface)); }
  .outbar.newbar b { color: var(--accent-text); }
  .newwks { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .newwks button { appearance: none; border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); background: var(--surface); color: var(--fg); font: 600 13px var(--f-body); padding: 7px 12px; border-radius: 999px; }
  .bell { appearance: none; border: 0; background: none; color: var(--muted); font: 500 11px var(--f-mono); padding: 0; display: inline-flex; align-items: center; gap: 4px; letter-spacing: .02em; }
  .bell svg { width: 12px; height: 12px; }
  .bell.own { color: var(--accent-text); }
  .check { appearance: none; flex-shrink: 0; width: 28px; height: 28px; border-radius: 9px; border: 2px solid var(--muted); background: none; color: var(--ink); /* rand in de grijze tekstkleur: goed te zien (contrast 3:1+), ook in donker */
    font: 900 15px var(--f-body); display: flex; align-items: center; justify-content: center; margin-top: 1px; }
  .check.on { background: var(--accent); border-color: var(--accent); }
  .check.pop { position: relative; animation: chk .42s cubic-bezier(.3, 1.6, .5, 1); }
  .check.pop::after { content: ''; position: absolute; inset: -2px; border-radius: 11px; border: 2px solid var(--accent); animation: ring .5s ease-out forwards; }
  /* net afgevinkt: een kort accent-randje dat wegvloeit (de oude vervaging deed niks meer sinds er geen doorzichtigheid is) */
  .card-box.hw.justdone { animation: justdone .6s ease; }
  @keyframes justdone { from { box-shadow: 0 0 0 2px var(--accent); } }
  @keyframes chk { 0% { transform: scale(.6); } 60% { transform: scale(1.25); } 100% { transform: scale(1); } }
  @keyframes ring { from { transform: scale(1); opacity: .9; } to { transform: scale(1.9); opacity: 0; } }
  /* voorbeeld van de widget op een gekleurde "achtergrond van je scherm", zodat je de doorzichtigheid ziet */
  .wpw { background: linear-gradient(135deg, #3b4bd8, #b04ad8 55%, #f08a4b); border-radius: 26px; padding: 8px; margin: 10px 0 12px; }
  .wpw > .wprev { margin: 0; }
  .wrange { width: 100%; accent-color: var(--accent); }
  .wprev { background: color-mix(in srgb, #111114 var(--wa, 100%), transparent); border: 1px solid color-mix(in srgb, #262629 var(--wa, 100%), transparent); border-radius: 22px; padding: 14px 16px; margin: 10px 0 12px; color: #f4f4f6; display: grid; gap: 2px; }
  .wprev small { font: 700 12px var(--f-body); color: var(--accent); }
  .wprev div { display: flex; align-items: center; justify-content: space-between; }
  .wprev b { font: 800 22px var(--f-display); }
  .wprev span { background: #26262b; border-radius: 10px; padding: 3px 9px; font: 700 15px var(--f-body); }
  .wprev em { font-style: normal; color: #b4b4bc; font-size: 13px; }
  .wprev.sq { width: 150px; height: 150px; margin-inline: auto; align-content: center; box-sizing: border-box; }
  .wprev.sq div { justify-content: flex-start; gap: 8px; }
  .wprev.sq b { font-size: 28px; }
  .wprev.sq em { font-size: 12px; }
  /* widget met witte achtergrond */
  .wprev.lt { background: color-mix(in srgb, #fff var(--wa, 100%), transparent); border-color: color-mix(in srgb, #e2e2e6 var(--wa, 100%), transparent); color: #111114; }
  .wprev.lt span { background: #ececf0; }
  .wprev.lt em { color: #55555c; }
  .wprev em.nx { color: #80808a; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .wprev.wd { display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-radius: 18px; }
  .wprev.wd div { order: -1; gap: 8px; }
  .wprev.wd p { margin: 0; display: grid; gap: 1px; min-width: 0; flex: 1; }
  .wprev.wd small, .wprev.wd em { font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* themakeuze bij de eerste keer: twee mini-schermpjes */
  input.secret { -webkit-text-security: disc; }
  .tpick { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 14px 0; }
  /* eerste keer: "Stel zelf je eigen thema samen" klapt open onder de twee snelle keuzes */
  .tp-own { display: flex; align-items: center; justify-content: center; gap: 6px; text-align: center; border-bottom: 0; color: var(--accent-text); font-weight: 700; }
  .tp-own .chev { font-style: normal; display: inline-block; transition: transform .34s cubic-bezier(.2, .8, .2, 1); }
  .tp-own[aria-expanded="true"] .chev { transform: rotate(90deg); }
  .tp-fold .fold-in > .tpick { margin-top: 0; }
  /* zelf samenstellen open: de twee snelle keuzes (en de voorbeelden in "zelf samenstellen") kleiner, zodat alles past */
  .tp-fold .tmini { width: 46%; }
  .tp-pre > .fold-body > .fold-in { padding-top: 0 !important; }
  .tpick button { appearance: none; border: 0; background: none; padding: 6px; border-radius: 18px; display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--fg2); font: 700 14px var(--f-body); }
  .tp-rec { font: 700 11px var(--f-mono); font-style: normal; letter-spacing: .06em; text-transform: uppercase; color: var(--ink); background: var(--accent); padding: 3px 8px; border-radius: 8px; margin-top: -4px; }
  .tp-rec.none { visibility: hidden; }
  .tpick button.on { background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--fg); }
  .tmini { width: 100%; aspect-ratio: 9 / 15; border-radius: 14px; padding: 8px; display: flex; flex-direction: column; gap: 6px; box-shadow: 0 0 0 1px var(--line); }
  .tpick button.on .tmini { box-shadow: 0 0 0 2px var(--accent); }
  .tmini.light { background: #f3f1ec; } .tmini.dark { background: #0d0c0a; }
  .tmini i { display: block; border-radius: 6px; }
  .tm-h { height: 14%; background: var(--accent); }
  .tmini.light .tm-c { background: #fff; box-shadow: 0 1px 4px rgb(60 45 10 / .12); } .tmini.dark .tm-c { background: #201e1a; }
  .tm-c { flex: 1; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
  .tm-c b, .tm-c s { display: block; height: 6px; border-radius: 3px; text-decoration: none; }
  .tm-c b { width: 70%; background: var(--accent); } .tmini.light .tm-c s { width: 45%; background: #d9d4c8; } .tmini.dark .tm-c s { width: 45%; background: #3a3732; }
  .tm-n { height: 10%; display: flex; align-items: center; justify-content: center; } .tmini.light .tm-n { background: #fff; } .tmini.dark .tm-n { background: #161512; }
  .tm-n b { width: 22%; height: 40%; border-radius: 4px; background: color-mix(in srgb, var(--accent) 60%, transparent); }
  .icgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 10px; margin: 12px 0; }
  .icpick { appearance: none; background: none; border: 0; padding: 6px 2px; border-radius: 16px; display: flex; flex-direction: column; align-items: center; gap: 6px; color: var(--fg2); font: 600 12px var(--f-body); }
  .icpick img { width: 60px; height: 60px; border-radius: 16px; box-shadow: 0 0 0 1px var(--line); transition: transform .15s; }
  .icpick.on { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--fg); }
  .icpick.on img { box-shadow: 0 0 0 2px var(--accent); transform: scale(1.04); }
  .vol { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
  .vol input { flex: 1; min-width: 0; accent-color: var(--accent); height: 28px; }
  .vol b { font: 700 13px var(--f-mono); min-width: 40px; text-align: right; color: var(--fg2); }
  .tabrow { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--line); }
  .tabrow .ico { width: 36px; height: 36px; border-radius: 11px; background: var(--surface2); display: flex; align-items: center; justify-content: center; color: var(--accent-text); flex-shrink: 0; }
  .tabrow .ico svg { width: 20px; height: 20px; }
  .tabrow b { flex: 1; min-width: 0; font: 700 16px var(--f-display); }
  .tabrow small { color: var(--muted); font-size: 13px; }
  .tabrow.off .ico, .tabrow.off b { opacity: .45; }
  .tabrow.fixed { border-bottom: 0; }
  .tabrow .toggle-row { flex: 0 0 auto; margin-left: 4px; }
  .ibtn.sm { width: 34px; height: 34px; border-radius: 10px; font: 700 16px var(--f-body); }
  .ibtn:disabled { opacity: .3; }
  /* gemaakt huiswerk: doorgestreept in de gedempte tekstkleur (geen doorzichtigheid, dan blijft het leesbaar) */
  .hw.isdone .t, .hw.isdone .txt, .hw.isdone .hwl-c, .hw.isdone .hwl-t { color: var(--muted); text-decoration: line-through; }
  /* de bovenste regel met de labeltjes (dag, TOETS, 2e uur) niet doorstrepen: die moet je nog gewoon kunnen lezen */
  .hw.isdone .body > .t:first-child { text-decoration: none; }
  /* voorbij (huiswerk, lessen, dagen): rustiger vlak en gedempte kleuren, maar de tekst houdt genoeg contrast (≥ 4.5:1).
     Vroeger: half doorzichtig, en dan werd grijze tekst te grijs */
  .hw.past, .les.gone, .les.pastday, .wkc.past:not(.uit) { background: color-mix(in srgb, var(--surface) 45%, var(--bg)); box-shadow: none; border-color: var(--line); }
  .hw.past .t, .les.gone .wat b, .les.pastday .wat b, .les.gone .uur b, .les.pastday .uur b, .wkc.past b { color: var(--fg2); }
  .hw.past .vk-chip, .les.gone .vk-chip, .les.pastday .vk-chip,
  .hw.past .tag, .les.gone .tag, .les.pastday .tag, .wkc.past .hwb { background: var(--surface2); color: var(--muted); box-shadow: none; }
  .les.gone .lok, .les.pastday .lok { background: var(--surface2); color: var(--fg2); box-shadow: none; }
  .wkc.past span { color: var(--muted); }
  .hw-past-h { display: flex; align-items: center; gap: 10px; font: 600 13px var(--f-body); color: var(--muted); margin: 22px 2px 12px; }
  .hw-past-h::before, .hw-past-h::after { content: ''; flex: 1; height: 1px; background: currentColor; opacity: .3; }

  /* rooster: dag als lijst met tijdkolom, week als bord */
  /* elke les een eigen kaartje, net als bij Huiswerk en Cijfers (de achtergrond, rand en schaduw komen van .card-box) */
  .card-box.les { display: grid; grid-template-columns: 50px 1fr auto; gap: 12px; align-items: center; padding: 12px 14px; }
  .card-box.les + .card-box.les, .gap + .card-box.les, .card-box.les + .gap { margin-top: 8px; }
  /* wat ruimte tussen een kopje ("Vandaag, 5 lessen", "Morgen") en het eerste kaartje eronder, in Rooster én Huiswerk */
  .day-h + .card-box { margin-top: 10px; }
  /* pauze tussen twee lessen: klein, gedempt (niet in de accentkleur), met een lijntje aan weerszijden */
  .pz { display: flex; align-items: center; gap: 10px; font: 500 12px var(--f-body); color: var(--muted); margin: 10px 6px 0; }
  .pz::before, .pz::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  .pz + .card-box.les, .pz + .gap { margin-top: 10px; }
  /* in het weekrooster: een smalle rij over de hele breedte */
  .wkp { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; font: 500 10px var(--f-body); color: var(--muted); padding: 0 2px; }
  .wkp::before, .wkp::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  /* het nu-streepje loopt ónder de pauzetekst door: de tekst ligt erboven, met een vlakje in de achtergrondkleur */
  .wk > .wkp:not(.todaycol):not(.nowline):not(.nowdot), .pz { position: relative; z-index: 4; }
  .wkp > span, .pz > span { background: var(--bg); padding: 1px 6px; border-radius: 6px; }
  /* het nu-streepje staat op deze pauze: dan alleen dat streepje, niet ook nog de grijze lijntjes */
  .wkp.hasnow::before, .wkp.hasnow::after, .pz.hasnow::before, .pz.hasnow::after { visibility: hidden; }
  .les .uur { text-align: left; }
  .les .uur b { display: block; font: 800 22px/1 var(--f-display); font-variant-numeric: tabular-nums; }
  .les .uur span { font: 500 11px var(--f-mono); color: var(--muted); }
  .les .wat { min-width: 0; }
  .les .wat b { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; font: 700 16px var(--f-display); overflow-wrap: anywhere; }
  .les .lok { white-space: nowrap; }
  .les .wat > span { display: block; font: 500 12px var(--f-mono); color: var(--muted); margin-top: 3px; letter-spacing: .02em; }
  .les .lok { font: 700 14px var(--f-mono); color: var(--fg); padding: 5px 9px; border-radius: 9px; background: color-mix(in srgb, var(--accent) 14%, var(--surface2)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent); }
  .les .lok.changed { background: var(--accent); color: var(--ink); box-shadow: none; }
  .les .lok small { display: block; font: 600 9.5px var(--f-mono); text-decoration: line-through; opacity: .75; text-align: center; margin-top: 1px; }
  .les.now { background: var(--surface); border: 1px solid color-mix(in srgb, var(--accent) 70%, transparent); }
  .les.now .uur b { color: var(--accent-text); }
  /* project (in Zermelo een activiteit met vak "proj", bijv. "Beroepenmarkt"): in je accentkleur, zodat je het meteen ziet */
  .les.proj { background: color-mix(in srgb, var(--accent) 16%, var(--surface)); box-shadow: inset 4px 0 0 var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); }
  .app.light .les.proj { box-shadow: var(--sh), inset 4px 0 0 var(--accent-text); }
  .tag.pj { background: var(--accent); color: var(--ink); border-color: transparent; }
  .wkc.proj { background: color-mix(in srgb, var(--accent) 30%, var(--surface)); box-shadow: inset 0 0 0 1.5px var(--accent); }
  .app.light .wkc.proj { background: color-mix(in srgb, var(--accent) 30%, var(--surface)); box-shadow: var(--sh-sm), inset 0 0 0 1.5px var(--accent-text); }
  .wkh .wfree.pj { color: var(--accent-text); font-weight: 800; }
  /* keuze-uur (zoals in Zermelo "Keuze: WI"): gestippeld en rustig, met een slotje als inschrijven nu niet kan */
  .les.keuze, .wkc.keuze { background: transparent; border: 1.5px dashed color-mix(in srgb, var(--muted) 70%, transparent); box-shadow: none; cursor: pointer; }
  .les.keuze .wat b { font-weight: 600; color: var(--fg2); }
  .les.keuze .kz-vak { font-weight: 800; color: var(--fg); }
  .les.keuze .uur b { color: var(--muted); }
  .kz-lock { display: inline-flex; color: var(--muted); }
  .kz-lock svg { width: 14px; height: 14px; }
  .les.keuze .uur .kz-lock { margin-top: 6px; }
  .wkc.keuze { position: relative; color: var(--fg2); }
  .app.light .wkc.keuze, .app.light .les.keuze { background: transparent; border-color: color-mix(in srgb, var(--muted) 70%, transparent); box-shadow: none; }
  .wkc.keuze b { font-size: 10px; letter-spacing: .04em; color: var(--muted); }
  .wkc.keuze .kz-lock { position: absolute; top: 3px; right: 3px; }
  .wkc.keuze .kz-lock svg { width: 10px; height: 10px; }
  .sheet h3 .tag svg { width: 11px; height: 11px; vertical-align: -1px; }
  .les.vervallen { background: var(--red-bg); border: 1px solid var(--red-line); }
  .les.vervallen .wat b { color: var(--red-fg); }
  .les.vervallen .wat b .vk-chip { text-decoration: line-through; }
  .les .note { grid-column: 2 / 4; font-size: 12px; color: var(--fg2); margin-top: -6px; }
  /* "Nog 44 dagen tot de kerstvakantie": dichter bij de week erboven en het kaartje eronder (hoort bij elkaar) */
  .count { font-size: 13px; color: var(--fg2); text-align: center; margin: -6px 0 -5px; }
  .count b { color: var(--accent-text); }
  .nowcard { display: grid; gap: 10px; padding: 14px 16px; border-radius: 18px; background: var(--surface); border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line)); }
  .nowcard.mini { display: flex; align-items: center; gap: 12px; padding: 11px 14px; border-color: var(--line); }
  .nc-dot { width: 9px; height: 9px; border-radius: 50%; background: var(--muted); flex-shrink: 0; box-shadow: 0 0 0 4px color-mix(in srgb, var(--muted) 18%, transparent); }
  .nc-mini { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .nc-mini b { font: 700 15px var(--f-display); }
  .nc-mini span { font: 500 13px/1.3 var(--f-body); color: var(--fg2); overflow-wrap: break-word; }
  .nc-part { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .nc-part + .nc-part { border-top: 1px solid var(--line); padding-top: 10px; }
  .nc-part small { font: 700 13px var(--f-body); color: var(--accent-text); }
  .nc-part b { display: flex; align-items: center; gap: 8px; font: 800 19px var(--f-display); min-width: 0; }
  .nc-vak { min-width: 0; overflow-wrap: break-word; line-height: 1.2; }
  .nc-part > span { font: 500 13px var(--f-body); color: var(--fg2); }
  /* "Nu" en "Straks" naast elkaar: het kaartje wordt een stuk minder hoog */
  .nowcard.two { grid-template-columns: 1fr 1fr; gap: 0 14px; }
  .nowcard.two .nc-part + .nc-part { border-top: 0; padding-top: 0; border-left: 1px solid var(--line); padding-left: 14px; }
  .nowcard.two .nc-part b { font-size: 16px; gap: 6px; }
  .nowcard.two .nc-part > span { font-size: 12px; }
  /* hoe ver de les is: over de hele breedte, maar dun */
  .nc-bar { height: 3px; border-radius: 2px; background: var(--surface2); overflow: hidden; margin-top: 4px; }
  .nc-bar i { display: block; height: 100%; background: var(--accent); border-radius: 2px; transition: width .4s; }
  .free { display: flex; flex-direction: column; align-items: center; gap: 4px; text-align: center; padding: 28px 16px; border-radius: 18px;
    background: color-mix(in srgb, var(--accent) 12%, var(--surface)); border: 1px dashed color-mix(in srgb, var(--accent) 50%, var(--line)); }
  .free b { font: 800 30px var(--f-display); letter-spacing: -.02em; color: var(--accent-text); }
  .free span { color: var(--fg2); font-size: 15px; }
  .free.small-free { flex-direction: row; justify-content: space-between; padding: 12px 14px; margin-top: 8px; text-align: left; }
  .free.small-free b { font-size: 15px; }
  .free.small-free span { font-size: 13px; }
  .wkh .wfree { display: block; font: 700 9px var(--f-mono); font-style: normal; color: var(--accent-text); letter-spacing: .08em; margin-top: 1px; }
  .les.compact { padding: 9px 12px; grid-template-columns: 40px 1fr auto; }
  .gap { text-align: center; color: var(--muted); font: 500 11px var(--f-mono); padding: 6px 0; letter-spacing: .06em; }
  .wk { display: grid; gap: 3px; align-items: stretch; }
  .wkh { text-align: center; font: 600 10px var(--f-mono); color: var(--muted); text-transform: uppercase; letter-spacing: .08em; padding-bottom: 4px; }
  .wkh b { display: block; font: 800 17px var(--f-display); color: var(--fg); letter-spacing: 0; }
  .wkh.today, .wkh.today b { color: var(--accent-text); }
  .wku { font: 700 11px var(--f-mono); color: var(--muted); display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 1px; padding-left: 2px; line-height: 1; }
  .wku b { font: 800 13px var(--f-display); color: var(--fg); }
  .wku small { font: 600 8.5px var(--f-mono); color: var(--fg2); letter-spacing: -.02em; }
  .wku small.end { color: var(--muted); }
  .wkc { appearance: none; min-height: 48px; border-radius: 9px; border: 0; background: var(--surface); color: var(--fg); padding: 4px 2px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; position: relative; overflow: hidden; }
  .wkc b { font: 700 12px/1.1 var(--f-mono); text-transform: uppercase; }
  .wkc span { font: 700 9px/1.1 var(--f-mono); color: var(--accent-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  .wkc i { position: absolute; top: 2px; right: 3px; font: 600 8px var(--f-mono); font-style: normal; color: var(--muted); }
  /* vrije uren: een rustig, licht vlakje in plaats van een stippellijn */
  .wkc[data-kort] { padding: 1px 2px; gap: 0; line-height: 1.05; }
  .wkc[data-kort] b { font-size: 10.5px; }
  .wkc[data-kort] span { font-size: 8px; }
  .wkc .wkx { font: 700 8px/1.1 var(--f-mono); color: var(--red); text-decoration: line-through; opacity: .85; }
  /* verkort vakje is te laag voor nog een regel: de rand laat al zien dat er iets veranderd is, tikken toont wat */
  .wkc[data-kort] .wkx { display: none; }
  .wkc .wkt { font: 600 7px/1.1 var(--f-mono); font-style: normal; color: var(--muted); letter-spacing: -.04em; white-space: nowrap; }
  .wkh .wfree.vk { cursor: pointer; text-decoration: underline dotted; white-space: nowrap; letter-spacing: 0; }
  .vkbtn { appearance: none; border: 0; background: none; padding: 0; font: inherit; color: var(--accent-text); text-decoration: underline dotted; }
  table.lt { width: 100%; border-collapse: collapse; margin: 10px 0; font: 500 14px var(--f-mono); }
  table.lt th { text-align: left; font: 700 11px var(--f-mono); text-transform: uppercase; letter-spacing: .08em; color: var(--muted); padding: 4px 0; }
  table.lt td { padding: 6px 0; border-top: 1px solid var(--line); }
  table.lt td:first-child { color: var(--fg2); }
  .wkend { display: grid; gap: 5px; padding: 8px 10px; margin-block: 8px; border-radius: 14px; }
  .wkend-h { display: flex; align-items: center; gap: 6px; font: 600 10.5px var(--f-mono); color: var(--muted); }
  .wkend-h .tag { font-size: 9px; padding: 2px 6px; }
  .wkend-r { appearance: none; border: 0; border-radius: 8px; background: color-mix(in srgb, var(--accent) 14%, var(--surface2)); color: var(--fg); display: flex; align-items: center; gap: 8px; padding: 5px 8px; text-align: left; font: inherit; }
  .wkend-r b { font: 700 11px var(--f-mono); color: var(--accent-text); flex-shrink: 0; }
  .wkend-r span { font: 700 12.5px var(--f-display); min-width: 0; overflow-wrap: break-word; }
  .wkend-r.gone { color: var(--muted); }
  .wkend-r.gone span { text-decoration: line-through; }
  .wkr-l, .wkr { margin-top: 10px; }
  .wkr-l { display: flex; justify-content: center; padding-top: 6px; color: var(--muted); }
  .wkr-l svg { width: 16px; height: 16px; }
  .wkr { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .wkr.none { background: color-mix(in srgb, var(--surface) 40%, transparent); border-radius: 9px; min-height: 30px; }
  .wkri { appearance: none; border: 0; border-radius: 9px; background: color-mix(in srgb, var(--accent) 16%, var(--surface)); color: var(--fg); padding: 5px 4px; text-align: left; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .wkri b { font: 700 9px var(--f-mono); color: var(--accent-text); }
  .wkri span { font: 600 10px/1.15 var(--f-body); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: break-word; hyphens: auto; }
  .wkri.gone { color: var(--muted); }
  .wkri.gone span { text-decoration: line-through; }
  .wkc.empty { background: color-mix(in srgb, var(--surface) 40%, transparent); border: 0; border-radius: 9px; }
  /* donker: lessen iets grijzer en met een heel dun randje, zodat ze los van elkaar en van de achtergrond staan */
  .app:not(.light) .wkc:not(.empty) { background: var(--surface2); box-shadow: inset 0 0 0 1px rgb(255 255 255 / .06); }
  .app:not(.light) .wkc.now { background: color-mix(in srgb, var(--accent) 24%, var(--surface2)); }
  .app:not(.light) .wkc.empty { background: color-mix(in srgb, var(--surface) 70%, transparent); }
  /* de regel hierboven (alle vakjes grijs met een dun randje) won ook van project, uitval, toets, keuze-uur en "al
     geweest", zodat die in donker hun rand of streepjes kwijt waren. Hier krijgen ze die terug, net als in licht */
  .app:not(.light) .wkc.proj:not(.empty) { background: color-mix(in srgb, var(--accent) 26%, var(--surface2)); box-shadow: inset 0 0 0 1.5px var(--accent); }
  /* een projectuur dat nu bezig is: voller dan een gewoon projectuur, zodat je ziet welk uur er nu is */
  .app:not(.light) .wkc.proj.now:not(.empty) { background: color-mix(in srgb, var(--accent) 42%, var(--surface2)); }
  .app.light .wkc.proj.now:not(.empty) { background: color-mix(in srgb, var(--accent) 46%, var(--surface)); }
  .app.acc-dark:not(.light) .wkc.proj:not(.empty) { box-shadow: inset 0 0 0 1.5px var(--accent-text); }
  .app:not(.light) .wkc.exam:not(.empty) { box-shadow: inset 0 0 0 1px var(--accent); }
  .app.acc-dark:not(.light) .wkc.exam:not(.empty) { box-shadow: inset 0 0 0 1px var(--accent-text); }
  .app:not(.light) .wkc.uit:not(.empty) { background: repeating-linear-gradient(135deg, var(--red-bg) 0 7px, color-mix(in srgb, var(--red) 16%, var(--red-bg)) 7px 10px); box-shadow: none; }
  .app:not(.light) .wkc.keuze:not(.empty) { background: transparent; box-shadow: none; }
  .app:not(.light) .wkc.past:not(.uit):not(.proj):not(.keuze):not(.empty) { background: color-mix(in srgb, var(--surface2) 55%, var(--bg)); }
  .app:not(.light) .wkc.past.proj:not(.empty) { background: color-mix(in srgb, var(--accent) 14%, var(--surface2)); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent) 55%, transparent); }
  /* licht: ook daar wint "alle vakjes met schaduw" van de rand van een toets; project zeker stellen */
  .app.light .wkc.proj:not(.empty) { background: color-mix(in srgb, var(--accent) 30%, var(--surface)); box-shadow: var(--sh-sm), inset 0 0 0 1.5px var(--accent-text); }
  .app.light .wkc.exam:not(.empty) { box-shadow: var(--sh-sm), inset 0 0 0 1px var(--accent-text); }
  /* uitval: schuine streepjes, ook zonder kleur herkenbaar */
  .wkc.uit, .les.vervallen { background: repeating-linear-gradient(135deg, var(--red-bg) 0 7px, color-mix(in srgb, var(--red) 16%, var(--red-bg)) 7px 10px); }
  /* vandaag in de weekweergave en het streepje van "nu" */
  .todaycol { position: absolute; z-index: 0; border-radius: 12px; background: color-mix(in srgb, var(--accent) 8%, transparent); pointer-events: none; }
  .wk > :not(.todaycol):not(.nowline):not(.nowdot) { position: relative; z-index: 1; }
  /* zwart thema: vandaag duidelijker dan de vakjes zelf (anders bijna dezelfde kleur) */
  /* kolom van vandaag: zacht, zodat hij niet schreeuwt (vooral bij felle kleuren zoals cyaan op zwart) */
  .app:not(.light) .todaycol { background: color-mix(in srgb, var(--accent) 8%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 18%, transparent); }
  .app:not(.light) .wkc[data-today]:not(.uit):not(.now):not(.proj):not(.keuze) { background: color-mix(in srgb, var(--accent) 9%, var(--surface)); }
  .nowline { position: absolute; left: 0; right: 0; height: 2px; margin-top: -1px; background: var(--accent); z-index: 3; pointer-events: none; border-radius: 1px; box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 60%, transparent); }
  /* half doorzichtig: valt hij over een pauzetekst, dan kun je die nog redelijk lezen */
  .nowdot { position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; background: var(--accent); opacity: .6; z-index: 6; pointer-events: none; }
  .swipe-area > .nowline { left: -6px; right: -6px; }
  /* cijfers: een klein beetje ruimte tussen de vakken */
  .swipe-area.grades { display: flex; flex-direction: column; gap: 8px; }
  /* lange lijsten: kaarten buiten beeld pas tekenen als je ernaartoe scrolt (sneller openen en soepeler scrollen) */
  .swipe-area.grades > .card-box, .card-box.hw { content-visibility: auto; contain-intrinsic-size: auto 130px; }
  /* tijdens het verschuiven echte hoogtes (anders meet het glijden en de scrollpositie met een geschatte 130px) */
  .swipe-area.flip .card-box.hw { content-visibility: visible; }
  .wkc.uit b { text-decoration: line-through; color: var(--red); }
  .wkc.exam { box-shadow: 0 0 0 1px var(--accent) inset; }
  /* huiswerk voor deze les: klein labeltje HW (afgevinkt = grijs met een vinkje) */
  .wkc .hwb { position: absolute; bottom: 2px; right: 2px; font: 700 7px/1 var(--f-mono); text-decoration: none; letter-spacing: .02em; padding: 2px 3px; border-radius: 4px; background: var(--accent); color: var(--ink); }
  /* verkorte les: de tijd staat onderaan, dus het HW-labeltje rechtsboven in het vakje (onder een eventuele "+1") */
  .wkc[data-kort] .hwb { bottom: auto; top: 2px; }
  .wkc[data-kort] i + .hwb { top: 12px; }
  .wkc .hwb.done, .tag.hwt.done { background: var(--surface2); color: var(--muted); }
  /* dagen die al geweest zijn: een heel klein beetje grijzer, het HW-labeltje ook */
  .hw-in-les { background: var(--surface2); border-radius: 12px; padding: 10px 12px; margin-top: 8px; }
  .hw-in-les .t { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
  .hw-in-les .t b { min-width: 0; flex: 1 1 auto; display: block; }
  .hw-in-les .txt { margin-top: 4px; font-size: 14px; color: var(--fg2, var(--fg)); white-space: pre-line; }
  .hw-in-les.isdone b, .hw-in-les.isdone .txt { opacity: .5; }
  .wkc.chg::after { content: ''; position: absolute; top: 4px; left: 4px; width: 5px; height: 5px; border-radius: 50%; background: var(--accent); }
  .wkc.now { background: color-mix(in srgb, var(--accent) 22%, var(--surface)); }
  /* rooster van iemand anders vergelijken met dat van jou: samen vrij (groen), tegelijk les (blauw), alleen jij les (geel, gestippeld) */
  .app .wk .wkc.cmp-vrij, .app:not(.light) .wk .wkc.cmp-vrij { background: color-mix(in srgb, var(--good) 20%, var(--surface)); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--good) 70%, transparent); }
  .wkc .wkct { font: 700 10px/1.25 var(--f-mono); color: var(--fg); text-align: center; letter-spacing: -.02em; }
  .wk .wkc { transition: background .25s, box-shadow .25s; }
  .cmpbar { display: flex; justify-content: center; margin: 10px 0 2px; }
  .cmpbtn { appearance: none; border: 1px solid var(--line); background: var(--surface); color: var(--fg); font: 600 14px var(--f-body); padding: 8px 16px; border-radius: 999px; transition: background .2s, color .2s, border-color .2s, transform .12s; }
  .cmpbtn:active { transform: scale(.96); }
  .cmpbtn.on { background: var(--accent); border-color: var(--accent); color: var(--ink); }
  .cmp-leg { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 14px; margin: 10px 0 0; font-size: 12px; color: var(--fg2); }
  .cmp-leg span { display: inline-flex; align-items: center; gap: 6px; }
  .cmp-leg i { width: 14px; height: 14px; border-radius: 4px; display: inline-block; }
  .cmp-leg i.cmp-vrij { background: color-mix(in srgb, var(--good) 20%, var(--surface)); box-shadow: inset 0 0 0 1.5px var(--good); }
  /* lijntjes langs de dag: links jouw dag (geel), rechts die van de ander (paars) */
  .wk.cmpw { column-gap: 18px; position: relative; }
  /* elke dag een eigen lichte achtergrond, zodat je ziet welke lijntjes en vakjes bij welke dag horen */
  .wk > .daybg { position: absolute !important; z-index: 0 !important; border-radius: 12px; pointer-events: none; background: color-mix(in srgb, var(--fg) 3%, transparent); box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--fg) 14%, transparent); animation: dayin .3s ease both; }
  /* om en om een donkerdere kolom: zo zie je in één oogopslag waar een dag begint en eindigt */
  /* de omlijning loopt links verder door (daar staan de lijntjes): de dagnaam schuift mee naar het midden ervan */
  .wk.cmpw .wkh { transform: translateX(-6px); }
  .wk.cmpw .wkh .wfree.vk { font-size: 8px; }
  .wk > .daybg.alt { background: color-mix(in srgb, var(--fg) 9%, transparent); }
  @keyframes dayin { from { opacity: 0; } to { opacity: 1; } }
  .wk > .spanbar { position: absolute !important; z-index: 2; width: 3px; border-radius: 2px; pointer-events: none; animation: spanin .35s cubic-bezier(.2, .8, .2, 1) both; transform-origin: top; }
  .spanbar.ik { background: var(--gold); }
  .spanbar.hij { background: var(--violet); }
  @keyframes spanin { from { transform: scaleY(0); opacity: 0; } to { transform: scaleY(1); opacity: 1; } }
  .cmp-leg i.span-ik, .cmp-leg i.span-hij { width: 4px; height: 16px; border-radius: 2px; }
  .cmp-leg i.span-ik { background: var(--gold); }
  .cmp-leg i.span-hij { background: var(--violet); }

  /* meer */
  .swatches { display: flex; flex-wrap: wrap; gap: 10px; position: relative; }
  /* het randje om de gekozen kleur schuift mee naar de nieuwe keuze (zie swRings) */
  .sw-ring { position: absolute; left: 0; top: 0; width: 40px; height: 40px; border-radius: 50%; border: 3px solid var(--fg); pointer-events: none; box-sizing: border-box;
    transition: left .32s cubic-bezier(.2, .8, .2, 1), top .32s cubic-bezier(.2, .8, .2, 1), opacity .2s; }
  .swatches.has-ring > .sw.on { border-color: transparent; }
  @media (prefers-reduced-motion: reduce) { .sw-ring { transition: none; } }
  .sw { appearance: none; width: 40px; height: 40px; border-radius: 50%; border: 3px solid transparent; background: var(--c); box-shadow: 0 0 0 1px var(--line) inset; }
  .sw.on { border-color: var(--fg); }
  .sw.custom { background: conic-gradient(red, yellow, lime, cyan, blue, magenta, red); position: relative; overflow: hidden; }
  .sw.custom input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; }
  /* widget: "zelfde als de app" (de kleur van de app met APP erin) */
  .sw.same { display: inline-flex; align-items: center; justify-content: center; }
  .sw.same i { font: 800 9px var(--f-mono); font-style: normal; letter-spacing: .04em; color: var(--ink); }
  /* widget-stap: voorbeelden van alle maten, en de stapjes bovenaan */
  .wall { margin-top: 6px; display: block; }
  /* maat kiezen in de widget-stap: tik op een voorbeeld */
  button.wall.pick { appearance: none; width: 100%; text-align: left; background: none; border: 2px solid transparent; border-radius: 26px; padding: 6px 8px 0; color: inherit; font: inherit; }
  button.wall.pick.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
  button.wall.pick.on .wall-l { color: var(--accent-text); }
  .wall .wprev { margin: 4px 0 6px; }
  .wall-l { font: 600 13px var(--f-body); color: var(--fg2); }
  .wsteps { display: flex; gap: 6px; justify-content: center; margin-bottom: 10px; }
  .wsteps i { width: 22px; height: 4px; border-radius: 2px; background: var(--line); }
  .wsteps i.on { background: var(--accent); }
  .wsteps i.done { background: color-mix(in srgb, var(--accent) 45%, var(--line)); }
  .tour-card .wsteps { margin-bottom: 0; }
  .tour-card .wsteps i { flex: 1; max-width: 34px; transition: background .25s; }
  .listrow { display: flex; justify-content: space-between; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--line); }
  .listrow:last-child { border-bottom: 0; }
  .listrow b { font-variant-numeric: tabular-nums; text-align: right; }
  /* Accounts: altijd één regel, anders wordt de ruimte tot de knop eronder ongelijk */
  .listrow .acc { min-width: 0; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .linkbtn { appearance: none; width: 100%; text-align: left; border: 0; background: none; color: var(--fg); font: 600 15px var(--f-body); padding: 13px 0; border-bottom: 1px solid var(--line); }
  .linkbtn:last-child { border-bottom: 0; }
  .linkbtn.red { color: var(--red); }
  .toggle-row { display: flex; align-items: center; gap: 12px; }
  .toggle-row span { flex: 1; min-width: 0; }
  .toggle-row small { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; }
  .toggle-row input { position: absolute; opacity: 0; pointer-events: none; }
  .toggle { flex-shrink: 0; width: 50px; height: 30px; border-radius: 15px; background: var(--surface2); border: 1px solid var(--line); position: relative; transition: background .2s; }
  .toggle::after { content: ''; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: var(--muted); transition: transform .2s, background .2s; }
  .toggle-row input:checked + .toggle { background: var(--accent); border-color: var(--accent); }
  .toggle-row input:checked + .toggle::after { transform: translateX(20px); background: var(--ink); }
  .modes { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 4px; margin-top: 8px; padding: 3px; background: var(--surface2); border-radius: 12px; }
  .modes button { appearance: none; border: 0; background: none; color: var(--fg2); border-radius: 9px; padding: 7px 2px; font: 600 12px var(--f-body); }
  .modes button.on { background: var(--surface); color: var(--fg); box-shadow: 0 1px 0 var(--line), 0 0 0 1px var(--line); }
  .modes button.on[data-mode$=":uit"] { color: var(--red); }
  /* tikvlakken: kleine knoppen onzichtbaar groter maken (richtlijn: 44 px), alleen in de richting waar geen buurknop zit,
     zodat ze nooit over elkaar heen vallen. Het uiterlijk verandert niet */
  .seg button, .modes button, .chip, .check, .doc, .bell, .linkbtn { position: relative; }
  .seg button::before, .modes button::before { content: ''; position: absolute; inset: -6px 0; }
  .seg { padding-block: 6px; margin-block: -6px; } /* .seg scrollt opzij en zou het grotere tikvlak anders afknippen */
  .chip::before { content: ''; position: absolute; inset: -3px 0; } /* 38 -> 44, rijen staan 6 px uit elkaar */
  .check::before { content: ''; position: absolute; inset: -8px; } /* 28 -> 44 */
  /* docent en reminder staan op een smal scherm onder elkaar: 12 px tussen de regels, en elk tikvlak 6 px groter naar
     boven en onder (14 -> 26 px). Zo raken ze elkaar wel, maar overlappen ze nooit */
  .hw .meta { display: flex; flex-wrap: wrap; align-items: center; column-gap: 4px; row-gap: 12px; }
  .doc::before, .bell::before { content: ''; position: absolute; inset: -6px 0; }
  .linkbtn[style*="padding-bottom:0"]::before { content: ''; position: absolute; inset: 0 0 -12px; }
  /* ontwikkelaar: tikvlakken zichtbaar maken (rood = de knop, gestreept = het extra tikvlak) */
  .showhit :is(button, a[href], input, select, textarea, label.toggle-row, [role=button]) { outline: 1px solid rgba(255, 40, 40, .75) !important; outline-offset: -1px; }
  .showhit :is(.seg button, .modes button, .chip, .check, .doc, .bell, .linkbtn[style*="padding-bottom:0"])::before { background: rgba(255, 40, 40, .16); outline: 1px dashed rgba(255, 40, 40, .9); }
  .nrow { padding: 10px 0; border-bottom: 1px solid var(--line); }
  .nrow > b { font: 700 15px var(--f-display); }
  .dev-box { border-style: dashed; border-color: color-mix(in srgb, var(--accent) 60%, var(--line)); }
  .btn .aanb { display: inline-block; margin-left: 6px; padding: 2px 7px; border-radius: 6px; background: color-mix(in srgb, var(--ink) 16%, transparent); font: 700 9.5px var(--f-mono); letter-spacing: .06em; text-transform: uppercase; vertical-align: middle; }
  .tour { position: absolute; inset: 0; z-index: 75; overflow: hidden; }
  /* meteen donker (nog voor het eerste vak er staat), zodat het begin niet hapert */
  .tour.pre { background: rgba(0,0,0,.66); }
  .tour.pre .tour-hole, .tour.pre .tour-ring { opacity: 0; }
  .tour.out { animation: tipfadeout .25s ease both; }
  /* (geen overgang op left/top/width/height: met de schaduw van 9999px moest het hele scherm elk beeld opnieuw getekend worden) */
  /* rondleiding: het uitgelichte vak verandert bij elke stap vloeiend van vorm en plek, ook naar een ander tabblad */
  .tour-hole { position: absolute; border-radius: 18px; box-shadow: 0 0 0 9999px rgba(0,0,0,.66); outline: 2px solid var(--accent); outline-offset: 2px; pointer-events: none; will-change: left, top, width, height;
    transition: left .28s cubic-bezier(.2, .8, .2, 1), top .28s cubic-bezier(.2, .8, .2, 1), width .28s cubic-bezier(.2, .8, .2, 1), height .28s cubic-bezier(.2, .8, .2, 1), opacity .16s ease; }
  .tour-ring { position: absolute; border-radius: 16px; box-shadow: 0 0 0 2px var(--accent); background: color-mix(in srgb, var(--accent) 22%, transparent); transition: left .28s cubic-bezier(.2, .8, .2, 1), top .28s cubic-bezier(.2, .8, .2, 1), width .28s cubic-bezier(.2, .8, .2, 1), opacity .16s ease; pointer-events: none; animation: tourpulse 1.4s ease-in-out infinite; }
  @media (prefers-reduced-motion: reduce) { .tour-hole, .tour-ring { transition: none; } }
  @keyframes tourpulse { 50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 35%, transparent); } }
  .tour-card { position: absolute; left: 12px; right: 12px; background: var(--surface); border: 1px solid var(--line); border-radius: 20px; padding: 14px 16px 12px; box-shadow: 0 18px 50px rgba(0,0,0,.4); display: grid; gap: 10px; opacity: 0; transform: translateY(8px); transition: opacity .16s ease, transform .2s cubic-bezier(.2, .8, .2, 1); }
  .tour-card .btn:active { transform: scale(.97); }
  .tour-card.in { opacity: 1; transform: none; }
  .tour-card .tip-h small { margin-left: auto; font: 600 11px var(--f-mono); color: var(--muted); }
  .tour-card p { margin: 0; color: var(--fg2, var(--fg)); font-size: 14.5px; line-height: 1.45; }
  .tour-btns { display: flex; justify-content: flex-end; gap: 10px; margin-top: -6px; } /* knop dichter op de tekst: meer ruimte voor het uitgelichte vak */
  .ptr { position: absolute; left: 50%; top: calc(86px + env(safe-area-inset-top, 0px)); z-index: 30; width: 38px; height: 38px; border-radius: 19px; background: var(--surface); box-shadow: 0 4px 16px rgba(0,0,0,.25), 0 0 0 1px var(--line); display: grid; place-items: center; color: var(--muted); transform: translate(-50%, -50px); opacity: 0; transition: transform .3s ease, opacity .3s; pointer-events: none; }
  .ptr svg { width: 20px; height: 20px; }
  .ptr.ready, .ptr.spin, .ptr.settle { color: var(--accent-text); }
  .ptr.spin svg { animation: ptrspin .8s linear infinite; }
  @keyframes ptrspin { to { transform: rotate(360deg); } }
  .updnotes { max-height: 170px; overflow-y: auto; background: var(--surface2); border-radius: 12px; padding: 10px 12px; font-size: 13px; line-height: 1.45; color: var(--fg2, var(--fg)); }
  .simpill { position: absolute; top: calc(4px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%); z-index: 90; border: 0; border-radius: 999px; background: var(--red); color: #fff; font: 700 10px var(--f-mono); letter-spacing: .06em; padding: 4px 10px; }
  /* kaartje onderin (nog gebruikt voor "Bijgewerkt naar …" na een update) */
  .tipwrap { position: absolute; inset: 0; z-index: 70; background: rgba(0,0,0,.32); display: flex; align-items: flex-end; padding: 12px 12px calc(84px + env(safe-area-inset-bottom, 0px)); animation: tipfade .2s ease both; }
  .tipcard { width: 100%; background: var(--surface); border: 1px solid var(--line); border-radius: 22px; padding: 16px 18px 14px; box-shadow: 0 18px 50px rgba(0,0,0,.35); display: grid; gap: 10px; animation: tipup .32s cubic-bezier(.2,.9,.3,1.15) both; }
  .tipcard p { margin: 0; color: var(--fg2, var(--fg)); font-size: 14.5px; line-height: 1.45; }
  .tipwrap.out { animation: tipfadeout .2s ease both; }
  .tipwrap.out .tipcard { animation: tipdown .2s ease both; }
  @keyframes tipup { from { transform: translateY(110%); } to { transform: none; } }
  @keyframes tipdown { to { transform: translateY(110%); } }
  /* kop van een stap in de rondleiding */
  .tip-h { display: flex; align-items: center; gap: 10px; }
  .tip-h b { font: 700 17px var(--f-display); }
  .tip-i { width: 26px; height: 26px; border-radius: 13px; background: var(--accent); color: var(--ink); display: grid; place-items: center; font: 700 14px/1 var(--f-mono); flex-shrink: 0; }
  /* rondleiding in- en uitfaden (weggaan met een eigen animatie: een afgelopen animatie omkeren startte hem niet opnieuw) */
  @keyframes tipfadeout { to { opacity: 0; } }
  @keyframes tipfade { from { opacity: 0; } to { opacity: 1; } }
  /* midden zetten met "translate" (los van transform), anders schoof de melding tijdens het opploppen opzij */
  .toast { position: absolute; left: 50%; bottom: 88px; translate: -50% 0; z-index: 80; background: var(--fg); color: var(--bg); padding: 10px 16px;
    border-radius: 12px; font-weight: 700; font-size: 14px; box-shadow: 0 8px 30px rgba(0,0,0,.4); animation: pop .3s both; max-width: 90%; text-align: center; }
  .toast.out { animation: toastout .25s cubic-bezier(.4, 0, 1, 1) forwards; pointer-events: none; }
  @keyframes toastout { from { transform: scale(1); opacity: 1; } to { transform: scale(.8); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .toast.out { animation-duration: .01s; } }
  .calc-row { display: grid; grid-template-columns: 1fr 1.6fr; gap: 8px; }
  select, .card-box input[type=text], .card-box input[type=number], .sheet input[type=text], .sheet input[type=number], .sheet input[type=password] {
    width: 100%; background: var(--surface2); color: var(--fg); border: 1px solid var(--line); border-radius: 12px; padding: 11px 12px; font: 600 15px var(--f-body); }
  .calc-out { border-radius: 14px; padding: 12px 14px; font-size: 13px; background: var(--surface2); }
  .calc-out b { display: block; font: 800 40px/1.05 var(--f-display); letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
  .calc-out.safe { background: var(--good-bg); color: var(--good); }
  .calc-out.need { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--fg); }
  .calc-out.need b { color: var(--accent-text); }
  .calc-out.imp { background: var(--red-bg); color: var(--red); }
  .calc-eind { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 2px 10px; margin-top: 8px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--line); font-size: 13.5px; }
  .calc-eind b { font: 800 24px/1 var(--f-display); font-variant-numeric: tabular-nums; color: var(--accent-text); }
  .calc-eind small { grid-column: 1 / -1; color: var(--muted); font-size: 12px; }

  /* bladen en vensters */
  .modal { position: absolute; inset: 0; background: rgba(0,0,0,.72); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; z-index: 50; padding: 16px; }
  .sheet { background: var(--surface); border: 1px solid var(--line); border-radius: 22px; padding: 20px; width: min(100%, 420px); max-height: 100%; overflow-y: auto;
    display: flex; flex-direction: column; gap: 12px; }
  /* is het venster langer dan het scherm, dan scrollen in plaats van de onderdelen platdrukken
     (anders werden bijv. de knoppen Zwart/Wit 0 pixels hoog en dus onzichtbaar) */
  .sheet > * { flex-shrink: 0; }
  /* openen: het venster groeit vanaf de plek waar je tikte (--ox/--oy, zie growFromTap), de achtergrond komt rustig op */
  /* backwards: na afloop laat de animatie los (bij "both" bleef hij vastgehouden en tekende de browser het hele venster
     opnieuw bij elke verandering erin, wat flikkerde, bijv. bij het uitklappen van een SO-blok) */
  .modal { animation: mfade .22s ease backwards; }
  .modal > .sheet { transform-origin: var(--ox, 50%) var(--oy, 50%); animation: mgrow .3s cubic-bezier(.2, .9, .3, 1.08) backwards; }
  /* al open: een venster dat zijn inhoud opnieuw tekent (bijv. na een keuze) groeit niet nog eens open */
  .modal.shown, .modal.shown > .sheet { animation: none; }
  @keyframes mfade { from { background: rgba(0, 0, 0, 0); } }
  /* titel bovenin bij een ander tabblad */
  .tswap { animation: tswap .34s cubic-bezier(.2, .8, .2, 1) both; }
  @keyframes tswap { from { opacity: 0; transform: translateY(10px); filter: blur(2px); } }
  /* titel wisselen bij een ander tabblad: het nieuwe woord duwt het oude weg (geen vervagen), dezelfde kant op als het
     scherm. De titel knipt af wat buiten de kop valt */
  header h1 { position: relative; }
  .tin, .tout { animation: .4s cubic-bezier(.4, 0, .2, 1) both; }
  .tin { display: inline-block; animation-name: tin; }
  .tout { position: absolute; left: 0; top: 0; white-space: nowrap; pointer-events: none; animation-name: tout; }
  @keyframes tin { from { transform: translateX(calc(var(--d) * var(--x, 120px))); } }
  @keyframes tout { to { transform: translateX(calc(var(--d) * var(--x, 120px) * -1)); } }
  @media (prefers-reduced-motion: reduce) { .tswap { animation: none; } }
  @keyframes mgrow { from { transform: scale(.82); opacity: 0; } }
  /* dichtgaan: een stille kopie van het venster krimpt en vervaagt (zie Element.prototype.remove) */
  .mghost { position: absolute; inset: 0; background: rgba(0,0,0,.72); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; z-index: 50; padding: 16px; pointer-events: none; animation: mfadeout .2s ease forwards; }
  .mghost > .sheet { transform-origin: var(--ox, 50%) var(--oy, 50%); animation: mshrink .2s cubic-bezier(.4, 0, 1, 1) forwards; }
  @keyframes mfadeout { to { background: rgba(0, 0, 0, 0); } }
  /* sluiten: het vakje krimpt terug en vervaagt (zoals altijd). In de kopie alles binnenin stilzetten: anders begon de
     "pop" van het grote cijfer opnieuw (schokkerig); het cijfer vervaagt alleen, iets sneller dan het vakje */
  @keyframes mshrink { to { transform: scale(.86); opacity: 0; } }
  .mghost > .sheet * { animation: none !important; transition: none !important; }
  .mghost > .sheet .rb-grade { animation: rbfade .14s ease forwards !important; }
  @keyframes rbfade { to { opacity: 0; } }
  /* het unbox-scherm na het openen: vervagen in plaats van in één keer weg */
  .ov.ov-out { animation: ovout .22s ease forwards; pointer-events: none; }
  .ov.ov-out * { animation-play-state: paused !important; }
  @keyframes ovout { to { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .modal, .modal > .sheet { animation: none; } }
  .sheet h3 { margin: 0; font: 800 20px var(--f-display); display: flex; align-items: center; gap: 10px; }
  .sheet .lbl { margin-top: 4px; }
  @keyframes pop { from { transform: scale(.4); opacity: 0; } 70% { transform: scale(1.06); } }
  @keyframes pulse { 50% { opacity: .4; } }
  @keyframes bob { 50% { transform: translateY(-6px); } }

  /* nieuw: sloten en lijst */
  .bn { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px; border-radius: 18px; background: var(--accent); color: var(--ink); }
  .bn b { font: 800 18px var(--f-display); letter-spacing: -.01em; }
  .bn small { display: block; opacity: .9; /* .75 was op een grijze accentkleur net niet leesbaar genoeg */ font-size: 12px; margin-top: 2px; }
  .bn .btn { background: var(--ink); color: var(--accent); padding: 11px 16px; }
  .glist { display: flex; flex-direction: column; }

  /* cijferkaart (bekijken / opnieuw afspelen) */
  .rbox { border-radius: 22px; background: var(--surface); border: 1px solid var(--line); display: flex; flex-direction: column; align-items: center; gap: 10px;
    padding: 22px 18px; text-align: center; }
  .rb-vak { font: 700 18px var(--f-display); display: flex; align-items: center; gap: 10px; }
  .rb-oms { color: var(--fg2); font-size: 14px; }
  .rb-grade { font: 800 96px/1 var(--f-display); letter-spacing: -.04em; font-variant-numeric: tabular-nums; animation: pop .5s both; }
  .rbox.good .rb-grade { color: var(--good); }
  .rbox.bad .rb-grade { color: var(--red); }
  .rv-stats { display: grid; grid-template-columns: repeat(3, 1fr); width: 100%; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
  .rv-stats div { padding: 9px 4px; }
  .rv-stats div + div { border-left: 1px solid var(--line); }
  .rv-stats b { display: block; font: 700 15px var(--f-mono); }
  .rv-stats span { font-size: 11px; color: var(--muted); }
  .sheet.rbox { width: min(100%, 360px); }

  /* unboxen (stijl van de Cijferbox-extensie) */
  .ov { position: absolute; inset: 0; z-index: 50; background: color-mix(in srgb, var(--bg) 96%, transparent); display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 14px; overflow: hidden; padding: 20px; }
  .ov .skip { position: absolute; right: 16px; bottom: 16px; appearance: none; border: 1px solid var(--line); background: var(--surface); color: var(--fg); font: 600 13px var(--f-body); padding: 8px 14px; border-radius: 999px; }
  .ov .tap { color: var(--muted); font-size: 13px; animation: pulse 1.4s ease-in-out infinite; }
  .ub-count { font: 600 11px var(--f-mono); color: var(--muted); letter-spacing: .14em; text-transform: uppercase; min-height: 14px; }
  .ub-pack { width: 170px; height: 240px; border: 2px solid var(--accent); border-radius: 18px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px;
    background: repeating-linear-gradient(45deg, color-mix(in srgb, var(--accent) 14%, transparent) 0 6px, transparent 6px 14px), var(--surface);
    color: var(--accent-text); font: 800 15px var(--f-display); letter-spacing: 6px; box-shadow: 0 0 60px var(--accent); animation: charge 1.6s ease-in-out infinite; cursor: pointer; }
  .ub-pack .vk-chip { transform: scale(1.6); }
  /* openen: het pakje draait een kwartslag weg, de cijferkaart draait verder het beeld in (met een klein naveertje) */
  .ov.ub { perspective: 900px; }
  .ub-pack.flipout { animation: ubflipout .26s cubic-bezier(.5, 0, .9, .5) forwards; }
  @keyframes ubflipout { from { transform: rotateY(0); } to { transform: rotateY(90deg); } }
  .ub-card.flipin { animation: ubflipin .5s cubic-bezier(.2, .8, .3, 1.15) backwards; }
  @keyframes ubflipin { from { transform: rotateY(-90deg); } }
  /* geen rand en geen gloed tijdens het rollen: die komen pas als het cijfer stilstaat (zie final). Het cijfer zelf gloeit niet */
  .ub-card { position: relative; z-index: 1; width: min(84vw, 320px); border: 2px solid transparent; border-radius: 22px; background: var(--surface); padding: 22px; text-align: center; --ug: var(--uc); --ugs: 60px; }
  .app.light .ub-card { --ug: color-mix(in srgb, var(--uc) 45%, transparent); --ugs: 44px; }
  /* cijfer staat stil: gloed komt op als de rand halverwege is */
  /* de gloed ligt klaar op een laagje erachter en komt op door alleen de doorzichtigheid te veranderen (geen schaduw
     die elk beeldje opnieuw getekend moet worden: dat haperde) */
  .ub-card::after { content: ''; position: absolute; inset: -2px; border-radius: 22px; box-shadow: 0 0 var(--ugs) var(--ug); opacity: 0; pointer-events: none; z-index: -1; }
  .ub-card.won::after { animation: ubglowin .9s .35s ease-out forwards; }
  @keyframes ubglowin { to { opacity: 1; } }
  /* de rand tekent zich vanaf het midden bovenaan naar beide kanten om en sluit onderaan */
  .ub-edge { position: absolute; inset: -2px; width: calc(100% + 4px); height: calc(100% + 4px); pointer-events: none; z-index: 2; overflow: visible; }
  .ub-edge path { fill: none; stroke: var(--uc); stroke-width: 2.5; stroke-linecap: round; stroke-dasharray: 1 1; stroke-dashoffset: 1; animation: ubdraw .75s cubic-bezier(.5, 0, .3, 1) forwards; }
  @keyframes ubdraw { to { stroke-dashoffset: 0; } }
  /* topcijfer: als de rand rond is, wordt hij een draaiende regenboog. Een groot draaiend vlak achter een masker in de
     vorm van de rand (geen @property: dat kan iOS pas vanaf 16.4) */
  .ub-holo { position: absolute; inset: -2px; border-radius: 22px; padding: 2px; overflow: hidden; pointer-events: none; z-index: 2;
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude;
    animation: ubin .4s .85s both; }
  .ub-holo::before { content: ''; position: absolute; left: 50%; top: 50%; width: 480px; height: 480px; margin: -240px 0 0 -240px;
    background: conic-gradient(#ff5e8a, #ffd34d, #4fd98a, #5aa9ff, #b58cff, #ff5e8a); animation: rot 3s linear infinite; }
  .ub-card.top .ub-edge { animation: ubout .4s .85s forwards; }
  @keyframes ubin { from { opacity: 0; } }
  @keyframes ubout { to { opacity: 0; } }
  /* glans die over de kaart veegt (7,5 en hoger) */
  .ub-shine { position: absolute; inset: 0; border-radius: 20px; overflow: hidden; pointer-events: none; z-index: 3; }
  .ub-shine::before { content: ''; position: absolute; top: -20%; bottom: -20%; width: 40%; left: -60%; background: linear-gradient(100deg, transparent, rgba(255, 255, 255, .5), transparent); transform: skewX(-18deg); animation: ubsweep 1s .65s ease-in-out both; }
  @keyframes ubsweep { to { left: 130%; } }
  /* ringen (schokgolf) vanuit het midden van de kaart */
  .ub-ring { position: absolute; z-index: 0; width: 600px; height: 600px; margin: -300px 0 0 -300px; border-radius: 50%; border: 2px solid currentColor; pointer-events: none; will-change: transform, opacity; animation: ubring 1s cubic-bezier(.1, .7, .3, 1) both; }
  /* groot getekend en klein begonnen (scherp, en alleen schalen en doorzichtigheid: geen hapering) */
  @keyframes ubring { 0% { transform: scale(.06); opacity: 0; } 1% { opacity: 1; } 100% { transform: scale(1); opacity: 0; } }
  .ub-ltr { display: inline-block; animation: ubltr .4s cubic-bezier(.3, 1.6, .5, 1) backwards; }
  @keyframes ubltr { from { transform: translateY(-26px) scale(.4); opacity: 0; } }
  .ub-lblin { animation: ubin .25s .3s backwards; }
  .ub-card h2 { display: flex; align-items: center; justify-content: center; gap: 10px; text-transform: uppercase; font-size: 20px; animation: pop .4s both; }
  .ub-vak { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ub-oms { font-size: 13px; color: var(--muted); margin-top: 4px; }
  .ub-pills { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin: 12px 0 4px; min-height: 28px; }
  .ub-pill { display: inline-flex; align-items: center; justify-content: center; height: 26px; box-sizing: border-box; border: 1px solid var(--accent); color: var(--accent-text); border-radius: 20px; padding: 0 12px; font: 700 12px/1 var(--f-mono); animation: pillup .8s cubic-bezier(.2, .8, .2, 1) both; }
  /* weging, type en datum komen rustig van onder omhoog (langzamer dan de rest, zodat je ze kunt lezen) */
  @keyframes pillup { from { transform: translateY(18px) scale(.9); opacity: 0; } 40% { opacity: 1; } }
  .ub-n { font: 800 88px/1.1 var(--f-display); color: var(--muted); font-variant-numeric: tabular-nums; letter-spacing: -.03em; }

  .reel { overflow: hidden; width: 100%; -webkit-mask-image: linear-gradient(90deg, transparent, #000 22%, #000 78%, transparent); mask-image: linear-gradient(90deg, transparent, #000 22%, #000 78%, transparent); }
  .reel-strip { display: flex; width: max-content; will-change: transform; position: relative; }
  .reel-strip span { flex-shrink: 0; text-align: center; color: var(--fg2); padding: 0 18px; }
  .reel-strip .reel-q { color: var(--muted); }
  .ub-lbl { min-height: 24px; font: 700 14px var(--f-mono); letter-spacing: .14em; }
  .ub-next { min-width: 160px; }
  /* SO-blok onder de kaart: schuift rustig open als alles uitgespeeld is */
  .ub-blok { width: min(84vw, 320px); box-sizing: border-box; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); padding: 10px 14px; text-align: center; }
  .ub-next.show { animation: ubblokin .4s cubic-bezier(.2, .8, .2, 1) backwards; }
  @keyframes ubblokin { from { opacity: 0; transform: translateY(10px); } }
  .ub-blok-h { font: 600 12px var(--f-body); color: var(--muted); margin-bottom: 8px; }
  .ub-blok-row { display: flex; align-items: center; justify-content: center; gap: 10px; }
  .ub-bcs { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
  .ub-bc { display: inline-flex; align-items: center; justify-content: center; min-width: 34px; height: 28px; box-sizing: border-box; padding: 0 8px; border-radius: 9px; background: var(--surface2); font: 700 14px/1 var(--f-display); }
  .ub-bc.me { box-shadow: inset 0 0 0 1.5px var(--uc, var(--accent)); color: var(--uc, var(--accent-text)); }
  .ub-barr { color: var(--muted); font-weight: 700; }
  .ub-blok-row b { font: 800 22px/1 var(--f-display); }
  /* de knop houdt vanaf het begin zijn plek vrij: zo schuift de kaart niet omhoog als hij verschijnt (dan kwamen de
     ringen een stukje onder het cijfer vandaan) */
  .ov .ub-next[hidden] { display: block; visibility: hidden; }
  .flash { position: absolute; inset: 0; background: #fff; pointer-events: none; animation: flash .6s ease-out forwards; z-index: 51; }
  @keyframes flash { from { opacity: .95; } to { opacity: 0; } }
  .sp { position: absolute; bottom: -6px; width: 4px; height: 4px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 8px var(--accent); animation: rise 1.5s linear infinite; }
  /* het pakje trilt niet meer, maar 'ademt' rustig (groter en kleiner) tot je het opent */
  @keyframes charge { 50% { transform: scale(1.04); } }
  @keyframes rise { to { transform: translateY(-110vh); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) {
    /* "minder beweging" aan op de telefoon: geen omdraaien van het pakje, ringen of glans;
       het cijfer, de rand en de gloed staan er meteen */
    .ub-pack, .ub-card.flipin, .sp, .lock i, .flash, .ub-ltr, .ub-lblin, .ub-holo, .ub-holo::before, .ub-next.show { animation: none; }
    .flash, .ub-ring, .ub-shine { display: none; }
    .ub-card.won::after { animation: none; opacity: 1; }
    .ub-edge path { animation: none; stroke-dashoffset: 0; }
    .ub-card.top .ub-edge { animation: none; opacity: 0; }
    .wk > .daybg, .wk > .spanbar { animation: none; }
  }
  .app.acc-dark:not(.light) { --accent-text: color-mix(in srgb, var(--accent) 45%, #fff); }
  `;

  /* ---------- opbouw ---------- */
  const host = document.createElement('div');
  host.id = 'cijferpacks-app';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000;';
  const sh = host.attachShadow({ mode: 'open' });
  /* lang huiswerk: kijken of het op één regel past zodra het op het scherm komt, zichtbaar wordt of van breedte
     verandert (draaien). Alleen nieuw toegevoegd huiswerk wordt gevolgd, niet elke wijziging in de app. */
  {
    let fitQ = 0;
    const fitSoon = () => { if (!fitQ) fitQ = setTimeout(() => { fitQ = 0; hwFit(sh); }, 30); };
    /* weggehaald huiswerk (ander tabblad, venster dicht) niet meer volgen */
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(es => { es.forEach(e => { if (!e.target.isConnected) ro.unobserve(e.target); }); fitSoon(); }) : null;
    new MutationObserver(recs => {
      let found = false;
      for (const r of recs) for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        const ws = n.classList.contains('hwlong') ? [n] : n.querySelectorAll('.hwlong');
        ws.forEach(w => { found = true; if (ro) ro.observe(w); });
      }
      if (found) fitSoon();
    }).observe(sh, { childList: true, subtree: true });
    if (!ro) addEventListener('resize', fitSoon);
    if (document.fonts) document.fonts.ready.then(fitSoon);
  }
  /* lettertypes (Google Fonts); zonder internet valt de app terug op de systeemletters */
  if (!document.getElementById('ip-fonts')) {
    /* lettertypes zitten in de app zelf (sneller, en ook zonder internet); @font-face moet in het document staan, niet in de shadow root */
    const F = n => assetUrl('fonts/' + n);
    const l = document.createElement('style');
    l.id = 'ip-fonts';
    l.textContent = `@font-face{font-family:'Bricolage Grotesque';font-weight:600 800;font-display:swap;src:url(${F('bricolage.woff2')}) format('woff2')}`
      + `@font-face{font-family:'Figtree';font-weight:400 700;font-display:swap;src:url(${F('figtree.woff2')}) format('woff2')}`
      + `@font-face{font-family:'JetBrains Mono';font-weight:500 700;font-display:swap;src:url(${F('jetbrains.woff2')}) format('woff2')}`;
    (document.head || document.documentElement).appendChild(l);
  }
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    rooster: svg('<rect x="3" y="4.5" width="18" height="16" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4M7.5 13.5h3M13.5 13.5h3M7.5 17h3"/>'),
    huiswerk: svg('<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6"/>'),
    cijfers: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
    packs: svg('<rect x="3" y="8" width="18" height="13" rx="2"/><path d="M3 12h18M12 8v13M12 8c-1.5-3-5.5-4-5.5-1.5S10 8 12 8zM12 8c1.5-3 5.5-4 5.5-1.5S14 8 12 8z"/>'),
    meer: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    refresh: svg('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5"/>'),
    bell: svg('<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>')
  };
  const TABS = [
    { k: 'rooster', label: 'Rooster' },
    { k: 'huiswerk', label: 'Huiswerk' },
    { k: 'cijfers', label: 'Cijfers' },
    { k: 'meer', label: 'Meer' }
  ];
  sh.innerHTML = `<style>${CSS}</style><div class="app"><header><img class="hmark" alt="C.R.H" width="40" height="40"><div class="hd"><p class="hdate"></p><h1></h1></div>
    <p class="hday"></p><button class="ibtn" data-a="refresh" aria-label="Vernieuwen">${ICONS.refresh}</button></header><main></main>
    <nav class="tabs"></nav></div>`;
  const app = sh.querySelector('.app');
  /* gesimuleerde tijd: een labeltje bovenin, zodat je niet vergeet dat het niet de echte tijd is (tik = terug naar echt) */
  if (simOff) {
    const pill = document.createElement('button');
    pill.className = 'simpill';
    const d = now();
    pill.textContent = 'SIM · ' + ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ' ×';
    pill.onclick = () => { try { localStorage.removeItem('cp:simNow'); } catch (e) {} location.reload(); };
    app.appendChild(pill);
  }
  const main = sh.querySelector('main');
  const title = sh.querySelector('header h1');
  const refreshBtn = sh.querySelector('[data-a=refresh]');
  (document.body || document.documentElement).appendChild(host);
  /* de portaalpagina zelf uitzetten: die scrolde mee (waardoor de tabbalk wegschoof) en kostte geheugen */
  function hidePortal() {
    const st = document.createElement('style');
    st.textContent = 'html,body{overflow:hidden!important;height:100%!important;margin:0!important;overscroll-behavior:none!important;background:#000!important}'
      + 'body>*:not(#cijferpacks-app){display:none!important}'
      /* ook losse tekst van het portaal onzichtbaar (die valt niet onder de regel hierboven) */
      + 'body{visibility:hidden!important}#cijferpacks-app{visibility:visible!important}';
    (document.head || document.documentElement).appendChild(st);
    document.querySelectorAll('body > img, body > iframe, body > video').forEach(el => el.remove());
    window.scrollTo(0, 0);
  }
  if (!DEMO) hidePortal(); else document.documentElement.style.overflow = 'hidden';

  /* accentkleur */
  function applyAccent(c) {
    const m = /^#?([0-9a-f]{6})$/i.exec(c || '');
    const hex = m ? '#' + m[1] : '#ffd34d';
    const n = parseInt(hex.slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    /* tekst op de accentkleur: zwart of wit, wat het meeste contrast geeft (echte helderheid, zoals bij de contrastnorm;
       de oude schatting gaf wit op cyaan en roze, en dat was slecht leesbaar) */
    const lin = x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; };
    const lum = .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
    app.style.setProperty('--accent', hex);
    app.style.setProperty('--ink', (lum + .05) / .05 >= 1.05 / (lum + .05) ? '#000' : '#fff');
    /* een donkere accentkleur (grijs) als tekst op zwart: te weinig contrast, dus in het zwarte thema lichter */
    app.classList.toggle('acc-dark', (lum + .05) / .05 < 6);
    sysAccent(hex);
    return hex;
  }
  /* ook het systeem (druppeltje onder de tekstcursor, selecteren) in de accentkleur. Een heel lichte kleur (wit) in het
     lichte thema: donkerder, net als --accent-text, anders zie je het druppeltje niet op een witte achtergrond */
  function sysAccent(hex) {
    const n = parseInt(hex.slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    const licht = Math.min(r, g, b) > 200 && app.classList.contains('light');
    const sys = licht ? '#' + [r, g, b].map(x => pad2hex(Math.round(x * 0.42))).join('') : hex;
    try { if (Native && Native.setAccent) Native.setAccent(sys); } catch (e) {}
  }
  const pad2hex = x => x.toString(16).padStart(2, '0');
  let accent = applyAccent(ls.get('cp:accent', '#ffd34d'));

  /* thema: zwart (standaard) of licht */
  function applyTheme(t) {
    app.classList.toggle('light', t === 'light');
    host.style.background = t === 'light' ? '#f2f2f5' : '#000';
    try { if (Native && Native.setTheme) Native.setTheme(t); } catch (e) {}
    /* het druppeltje hangt af van het thema (wit op wit), dus opnieuw doorgeven */
    try { sysAccent(accent); } catch (e) {} /* (bij het opstarten bestaat accent nog niet: dan doet applyAccent het) */
    /* het logo bovenin: zwart vierkant in het witte thema, wit vierkant in het zwarte thema */
    const mk = sh.querySelector('.hmark');
    if (mk) mk.src = assetUrl('themes/' + (t === 'light' ? 'mark.png' : 'mark-wit.png'));
    return t;
  }
  let theme = applyTheme(ls.get('cp:theme', 'light')); /* standaard: wit met geel */
  let soundOn = ls.get('cp:sound', true);

  /* weergave: wit of zwart, met een eigen accentkleur (geen achtergrondfoto's: die kostten veel geheugen) */
  const ASSET = n => assetUrl('themes/' + n);
  sh.querySelector('.hmark').src = ASSET(theme === 'light' ? 'mark.png' : 'mark-wit.png');
  /* van een oudere versie: een gekozen foto-thema of eigen foto opruimen */
  if (ls.get('cp:themeSet', 'custom') !== 'custom' || ls.get('cp:ownPhoto', null)) {
    try { localStorage.removeItem('cp:ownPhoto'); localStorage.removeItem('cp:themeSet'); } catch (e) {}
  }
  function applyLook() {
    applyTheme(theme);
    applyAccent(accent);
    app.classList.remove('photo');
  }
  applyLook();
  const S = { tab: 'rooster', rView: ls.get('cp:rview', 'week'), /* eerste keer: de hele week; daarna wat je zelf koos */ dev: [], devSeen: new Set(), devOn: false, grades: ls.get('cp:cache:grades', null), gradesErr: null, loadingGrades: false, ovPeriod: null,
    hwMonday: defaultMonday(), hw: {}, rMonday: defaultMonday(), rooster: {}, rDay: null, abs: null, packBusy: false, fresh: {}, failT: {} };
  /* ontwikkelaar "Zonder code": alleen in de opslag van de app op deze telefoon (gaat nergens heen, ook niet mee
     naar een ander account). Dan staat het kopje Ontwikkelaar er (dicht, tik om te openen) zonder code, en krijg je ook canary-updates */
  const devAlways = () => !!ls.get('cp:devAlways', false);
  if (devAlways()) S.devOn = true;
  /* ontwikkelaar: tikvlakken tonen (alleen op deze telefoon) */
  app.classList.toggle('showhit', !!ls.get('cp:showHit', false));
  /* rijtjes knopjes die opzij scrollen (dagen, doelcijfers): rechts zacht laten vervagen zolang er nog meer is.
     Anders leek een half afgekapt knopje ("vr 2…") kapot in plaats van "hier kun je vegen" */
  const fadeRow = s => s.classList.toggle('fadeR', s.scrollWidth - s.clientWidth - s.scrollLeft > 4);
  const markScrollRows = () => sh.querySelectorAll('.seg').forEach(s => {
    fadeRow(s);
    if (!s.dataset.fw) { s.dataset.fw = '1'; s.addEventListener('scroll', () => fadeRow(s), { passive: true }); }
  });
  let scrollRowsQ = 0;
  /* sluiten: een venster verdwijnt niet in één keer maar krimpt en vervaagt (terug naar waar het vandaan kwam).
     Het echte venster gaat meteen weg (de rest van de app ziet het dus direct als dicht); een stille kopie ervan
     speelt het wegkrimpen af. Werkt overal waar een venster met .remove() wordt gesloten */
  /* een venster is klaar met opengroeien: vanaf nu niet meer opnieuw laten groeien als het zijn inhoud vervangt
     (thema, icoon, widget en andere keuzes tekenen het venster opnieuw; dan leek het steeds opnieuw open te gaan) */
  app.addEventListener('animationend', e => {
    const s = e.target;
    if (e.animationName === 'mgrow' && s.classList && s.classList.contains('sheet') && s.parentElement && s.parentElement.classList.contains('modal')) s.parentElement.classList.add('shown');
  }, true);
  const removeNow = Element.prototype.remove;
  Element.prototype.remove = function () {
    if (this.classList && this.classList.contains('modal') && this.isConnected && this.getRootNode() === sh && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const g = this.cloneNode(true), s = this.querySelector(':scope > .sheet'), gs = g.querySelector(':scope > .sheet');
      g.className = this.className.replace(/\bmodal\b/, 'mghost'); /* eigen klassen (bijv. .ut) houden, zodat hij er hetzelfde uitziet */
      g.setAttribute('aria-hidden', 'true');
      g.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
      if (s && gs) gs.scrollTop = s.scrollTop;
      this.after(g);
      if (s && gs) gs.scrollTop = s.scrollTop;
      setTimeout(() => removeNow.call(g), 220);
    }
    /* volledig scherm sluiten: een stille kopie vervaagt (het echte scherm is meteen weg) */
    else if (this.classList && this.classList.contains('panel') && !this.classList.contains('pghost') && this.isConnected && this.getRootNode() === sh && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const g = this.cloneNode(true);
      g.classList.add('pghost');
      g.setAttribute('aria-hidden', 'true');
      g.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
      const top = this.scrollTop;
      this.after(g);
      g.scrollTop = top;
      setTimeout(() => removeNow.call(g), 240);
    }
    return removeNow.call(this);
  };
  /* een venster laten groeien vanaf de plek waar je net tikte (bijv. op een les, docent of herinnering) */
  let lastTap = null;
  /* alleen tikken op iets aantikbaars telt (een knop, les, docent of herinnering), en alleen als het venster meteen opengaat */
  sh.addEventListener('pointerdown', e => { lastTap = e.target.closest && e.target.closest('button, a, [data-les], [data-doc], [data-bell], [role=button]') ? { x: e.clientX, y: e.clientY, t: Date.now() } : null; }, { capture: true, passive: true });
  const growFromTap = m => {
    const s = m.querySelector(':scope > .sheet');
    if (!s || !lastTap || Date.now() - lastTap.t > 700) return;
    const b = s.getBoundingClientRect();
    if (!b.width) return;
    s.style.setProperty('--ox', Math.max(0, Math.min(b.width, lastTap.x - b.left)) + 'px');
    s.style.setProperty('--oy', Math.max(0, Math.min(b.height, lastTap.y - b.top)) + 'px');
  };
  new MutationObserver(muts => {
    let rows = false;
    muts.forEach(mu => mu.addedNodes.forEach(n => {
      if (n.nodeType !== 1) return;
      if (n.classList.contains('modal')) growFromTap(n);
      if (!rows && (n.matches('.seg') || n.querySelector('.seg'))) rows = true;
    }));
    /* alleen opnieuw kijken als er rijtjes bij zijn gekomen (niet bij elke kleine wijziging, zoals de voortgang van een animatie) */
    if (rows && !scrollRowsQ) scrollRowsQ = requestAnimationFrame(() => { scrollRowsQ = 0; markScrollRows(); });
  }).observe(sh, { childList: true, subtree: true });

  /* het vakje "Uitgelogd bij …": opnieuw inloggen, alleen bij die ene */
  sh.querySelector('.app').addEventListener('click', e => {
    const b = e.target.closest('.outbar[data-a]'); /* niet het vakje "nieuw in week …" (dat heeft geen data-a) */
    if (!b) return;
    if (b.dataset.a === 'relogzm') zmRelogin(); else relogin();
  });
  /* overal in de app: tik op een docent */
  sh.querySelector('.app').addEventListener('click', e => {
    const b = e.target.closest('[data-doc]');
    if (!b) return;
    e.stopPropagation();
    showDocent(b.dataset.doc);
  }, true);
  /* tabbalk zelf indelen: volgorde en zichtbaarheid (Meer staat altijd achteraan) */
  function tabLayout() {
    const saved = ls.get('cp:tabs', null);
    const keys = TABS.filter(t => t.k !== 'meer').map(t => t.k);
    const list = Array.isArray(saved) ? saved.filter(t => keys.includes(t.k)) : [];
    keys.forEach(k => { if (!list.some(t => t.k === k)) list.push({ k, on: true }); });
    return list;
  }
  const visibleTabs = () => tabLayout().filter(t => t.on).map(t => t.k).concat('meer');
  function drawNav() {
    const nav = sh.querySelector('nav.tabs'), vis = visibleTabs();
    nav.style.gridTemplateColumns = `repeat(${vis.length}, 1fr)`;
    nav.innerHTML = '<span class="tabpill instant"></span>' + vis.map(k => { const t = TABS.find(x => x.k === k); return `<button data-tab="${t.k}"><span class="ico">${ICONS[t.k]}</span>${t.label}</button>`; }).join('');
  }
  drawNav();
  /* ---------- datagebruik: hoe vaak op wifi en op 4G/5G, wat er op 4G/5G mag, en een schatting ---------- */
  /* op 4G/5G per onderdeel: elke 60/150/240 minuten, "open" (alleen bij openen/vernieuwen) of "off" (alleen op wifi) */
  const DATA_DEF = { wifi: '30', r: '150', c: '150', h: 'off' }; /* huiswerk standaard alleen op wifi */
  const MOB_KEY = t => 'n_mob_' + t + '_mode';
  /* gemeten op een telefoon (november 2026, versie 2.6.3): app openen ~265 KB (inclusief huiswerk voor het getalletje);
     één controle ~96 KB (cijfers ~45, huiswerk ~35, rooster ~16), en eens per 6 uur alle perioden van de cijfers (~140 KB extra) */
  const KB = { open: 265, c: 45, h: 35, r: 16, full: 140 };
  function dataEstimate(st, opens) {
    const checks = t => /^\d+$/.test(st[t]) ? 17 * 60 / +st[t] : 0; /* alleen tussen 6 en 23 uur */
    const bg = ['r', 'c', 'h'].reduce((a, t) => a + checks(t) * KB[t], 0) + Math.min(checks('c'), 17 / 6) * KB.full;
    const morning = ['r', 'c', 'h'].reduce((a, t) => a + (checks(t) ? KB[t] : 0), 0); /* de ochtendcontrole op een schooldag */
    const open = KB.open - (st.h === 'off' ? KB.h : 0); /* huiswerk "nooit": bij openen ook niet op de achtergrond voor het getalletje */
    const school = bg + morning + opens * open;
    const free = bg + Math.max(1, Math.round(opens / 2)) * open;
    const month = 21 * school + 9 * free;
    const mb = kb => kb < 1024 ? '<1 MB' : '~' + dec((kb / 1024).toFixed(kb < 10240 ? 1 : 0)) + ' MB';
    return { school: mb(school), free: mb(free), month: mb(month), pct: Math.max(1, Math.round(month / 1024 / 2048 * 100)) };
  }
  function openData(onClose) {
    let ns = {};
    try { ns = JSON.parse(Native.getSettings()); } catch (e) {}
    const st = { wifi: ns.n_wifi_mode || DATA_DEF.wifi };
    ['r', 'c', 'h'].forEach(t => { st[t] = ns[MOB_KEY(t)] || DATA_DEF[t]; });
    let tab = 'mobile', opens = ls.get('cp:opens', 6);
    const save = (k, v) => { st[k] = v; try { Native.setSetting(k === 'wifi' ? 'n_wifi_mode' : MOB_KEY(k), v); } catch (e) {} };
    const p = document.createElement('div');
    p.className = 'panel';
    const opt = (k, list) => `<div class="modes">${list.map(([v, l]) => `<button class="${st[k] === v ? 'on' : ''}" data-set="${k}:${v}">${l}</button>`).join('')}</div>`;
    const TYPES = [['r', 'Rooster', 'uitval en lokaalwijzigingen'], ['c', 'Cijfers', 'nieuwe cijfers'], ['h', 'Huiswerk', 'nieuw huiswerk en aantekeningen']];
    const MOB_OPTS = [['60', '1 uur'], ['150', '2,5 uur'], ['240', '4 uur'], ['open', 'Openen'], ['off', 'Nooit']];
    const draw = () => {
      const e = dataEstimate(st, opens);
      p.innerHTML = `<div class="panel-h"><h2>Datagebruik</h2><button class="btn" data-a="done">Klaar</button></div>
        <p class="small muted">Hoe vaak C.R.H op de achtergrond naar nieuwe cijfers, huiswerk en roosterwijzigingen kijkt. 's Nachts (23:00–06:00) kijkt hij niet. Als je de app opent of op vernieuwen tikt, haalt hij altijd alles op.${IOS ? ' Op iPhone bepaalt iOS zelf wanneer de app mag kijken (meestal een paar keer per dag): wat je hier kiest is hoe vaak hij hooguit kijkt, de schatting is dus het maximum.' : ''}</p>
        <div class="seg">${[['wifi', 'Wifi'], ['mobile', '4G/5G']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-tab2="${k}">${l}</button>`).join('')}</div>
        ${tab === 'wifi' ? `<div class="card-box"><div class="setting-h">Op wifi kijken</div>
            ${opt('wifi', [['30', 'Elk half uur'], ['60', 'Elk uur'], ['120', 'Elke 2 uur']])}
            <p class="small muted" style="margin-top:8px">Aanbevolen: elk half uur. Wifi telt niet mee voor je databundel.</p></div>
          <div class="card-box"><div class="setting-h">Updates</div>
            <p class="small muted">Op wifi kijkt de app elke keer dat je hem opent of er een nieuwe versie is. Op 4G/5G niet, om je databundel te sparen.</p></div>`
        : `<div class="card-box"><div class="setting-h">Op 4G/5G kijken</div>
            <p class="small muted">Kies per onderdeel hoe vaak. <b>Openen</b>: alleen als je de app opent of op vernieuwen tikt. <b>Nooit</b>: alleen op wifi.</p>
            ${TYPES.map(([t, l, sub]) => `<div class="nrow"><b>${l}</b><div class="small muted">${sub}</div>${opt(t, MOB_OPTS)}</div>`).join('')}
            <div class="toggle-row" style="padding:8px 0;border-bottom:0"><span><b>Zoeken naar updates</b><small>alleen op wifi. Via Meer → Zoek naar updates kan het altijd</small></span></div></div>
          <div class="card-box"><div class="setting-h">Schatting op 4G/5G</div>
            <div class="vol"><span>Ik open de app</span><input type="range" min="1" max="20" step="1" value="${opens}" data-opens aria-label="Hoe vaak per dag"><b data-e="opens">${opens}× per dag</b></div>
            <div class="listrow"><span class="muted">Schooldag</span><b data-e="school">${e.school}</b></div>
            <div class="listrow"><span class="muted">Vrije dag</span><b data-e="free">${e.free}</b></div>
            <div class="listrow" style="border-bottom:0"><span class="muted">Per maand</span><b data-e="month">${e.month} · ${e.pct}% van 2 GB</b></div>
            <p class="small muted">Alleen als je de hele dag op 4G/5G zit. Thuis en op school op wifi telt het niet. Op een vrije dag gaan we uit van half zo vaak openen.</p></div>
          <button class="btn ghost" data-a="reset">Standaard herstellen</button>
          <p class="small muted" style="text-align:center;margin-top:-6px">4G/5G: rooster en cijfers elke 2,5 uur, huiswerk en updates alleen op wifi · wifi elk half uur</p>`}`;
      p.querySelector('[data-a=done]').onclick = close;
      p.querySelectorAll('[data-tab2]').forEach(b => { b.onclick = () => { tab = b.dataset.tab2; draw(); }; });
      p.querySelectorAll('[data-set]').forEach(b => { b.onclick = () => { const [k, v] = b.dataset.set.split(':'); save(k, v); buzz(8); draw(); }; });
      const r = p.querySelector('[data-opens]');
      /* schuiven: alleen de getallen bijwerken (opnieuw tekenen zou het schuifje onder je vinger weghalen) */
      if (r) r.oninput = () => {
        opens = +r.value;
        ls.set('cp:opens', opens);
        const x = dataEstimate(st, opens), set = (k, v) => { p.querySelector(`[data-e=${k}]`).textContent = v; };
        set('opens', opens + '× per dag'); set('school', x.school); set('free', x.free); set('month', x.month + ' · ' + x.pct + '% van 2 GB');
      };
      const rs = p.querySelector('[data-a=reset]');
      if (rs) rs.onclick = () => { Object.keys(DATA_DEF).forEach(k => save(k, DATA_DEF[k])); toast('Standaard hersteld'); draw(); };
    };
    function close() { p.remove(); if (onClose) onClose(); }
    p.closePanel = close;
    draw();
    app.appendChild(p);
  }

  function openTabs(onClose) {
    const p = document.createElement('div');
    p.className = 'panel';
    let list = tabLayout();
    const save = () => { ls.set('cp:tabs', list); drawNav(); updateNav(); };
    const draw = () => {
      p.innerHTML = `<div class="panel-h"><h2>Tabbalk</h2><button class="btn" data-a="done">Klaar</button></div>
        <p class="small muted">Kies welke tabbladen je onderin ziet en in welke volgorde. Het eerste tabblad opent als je de app start. Meer staat altijd achteraan.</p>
        <div class="card-box">${list.map((t, i) => { const d = TABS.find(x => x.k === t.k); return `<div class="tabrow${t.on ? '' : ' off'}">
          <span class="ico">${ICONS[t.k]}</span><b>${d.label}</b>
          <button class="ibtn sm" data-up="${i}" ${i ? '' : 'disabled'} aria-label="Omhoog">↑</button><button class="ibtn sm" data-dn="${i}" ${i < list.length - 1 ? '' : 'disabled'} aria-label="Omlaag">↓</button>
          <label class="toggle-row"><input type="checkbox" data-on="${i}" ${t.on ? 'checked' : ''}><i class="toggle"></i></label></div>`; }).join('')}
          <div class="tabrow fixed"><span class="ico">${ICONS.meer}</span><b>Meer</b><small>altijd zichtbaar</small></div></div>
        <button class="linkbtn" data-a="reset">Standaard herstellen</button>`;
      p.querySelector('[data-a=done]').onclick = close;
      p.querySelector('[data-a=reset]').onclick = () => { list = TABS.filter(t => t.k !== 'meer').map(t => ({ k: t.k, on: true })); save(); draw(); };
      const move = (i, j) => { const [t] = list.splice(i, 1); list.splice(j, 0, t); save(); buzz(10); draw(); };
      p.querySelectorAll('[data-up]').forEach(b => { b.onclick = () => move(+b.dataset.up, +b.dataset.up - 1); });
      p.querySelectorAll('[data-dn]').forEach(b => { b.onclick = () => move(+b.dataset.dn, +b.dataset.dn + 1); });
      p.querySelectorAll('[data-on]').forEach(c => { c.onchange = () => { list[+c.dataset.on].on = c.checked; save(); draw(); }; });
    };
    function close() { p.remove(); if (onClose) onClose(); }
    p.closePanel = close;
    draw();
    app.appendChild(p);
  }
  sh.querySelector('nav.tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    /* nog een keer op het tabblad waar je al bent: niet de hele pagina opnieuw opbouwen (dat flitste, bijv. bij
       Huiswerk), alleen rustig terug naar boven. Bij Cijfers in een andere periode wel terug naar de huidige */
    /* (staat er een foutmelding, iets dat nog laadt of een week die niet opgehaald is: dan wel opnieuw proberen) */
    if (b.dataset.tab === S.tab && !(S.tab === 'cijfers' && S.ovPeriod && S.ovPeriod !== S.ovCur) && !main.querySelector('.err, .skel, [data-nfretry], [data-wkgo]')) {
      main.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    go(b.dataset.tab);
  });
  refreshBtn.addEventListener('click', () => refreshCurrent(true));

  const MONTH_FULL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  function setHeader(t) {
    /* andere titel (ander tabblad): het oude woord schuift weg en het nieuwe komt binnen, dezelfde kant op als het
       scherm (tabblad rechts ervan: van rechts naar links). Zonder richting schuift het nieuwe rustig omhoog in beeld */
    if (title.dataset.t !== t) {
      const had = title.dataset.t != null, old = title.dataset.t, dir = performance.now() - (S.titleDirAt || 0) < 600 ? S.titleDir || 0 : 0;
      S.titleDir = 0;
      title.dataset.t = t;
      clearTimeout(title._tw);
      title.classList.remove('tswap');
      title.style.webkitMaskImage = title.style.maskImage = '';
      if (had && dir && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        title.innerHTML = `<span class="tin" style="--d:${dir}">${t}</span><span class="tout" aria-hidden="true" style="--d:${dir}">${old}</span>`;
        /* het nieuwe woord duwt het oude weg: allebei precies even ver en even snel, met een vaste ruimte ertussen */
        const [a, b] = title.children, mw = Math.max(a.offsetWidth, b.offsetWidth), x = mw + 16 + 'px';
        a.style.setProperty('--x', x); b.style.setProperty('--x', x);
        /* rechts van het woord loopt het zacht uit: wat daar naar buiten (of binnen) schuift, vervaagt op die plek */
        title.style.webkitMaskImage = title.style.maskImage = `linear-gradient(90deg, #000 ${mw}px, transparent ${mw + 26}px)`;
        /* opruimen als de beweging echt klaar is (een zwaar scherm kan de start een beeldje uitstellen); met een vangnet */
        const done = () => { clearTimeout(title._tw); if (title.dataset.t === t && a.isConnected) { title.innerHTML = t; title.style.webkitMaskImage = title.style.maskImage = ''; } };
        a.addEventListener('animationend', done, { once: true });
        title._tw = setTimeout(done, 1500);
      } else {
        title.innerHTML = t;
        if (had) { void title.offsetWidth; title.classList.add('tswap'); }
      }
    }
    const d = now();
    /* welkom met je voornaam (uit het portaal), anders alleen de datum */
    const first = S.grades && S.grades.student ? S.grades.student.trim().split(/\s+/)[0] : '';
    const h = d.getHours(), groet = h < 6 ? 'Goedenacht' : h < 12 ? 'Goedemorgen' : h < 18 ? 'Goedemiddag' : 'Goedenavond';
    const k = klas();
    /* links de groet met je naam en klas; de datum staat apart rechts, naast de vernieuwknop, zodat je naam
       op een smalle telefoon niet meer wordt afgekapt */
    sh.querySelector('.hdate').innerHTML = `<span class="hg">${esc(first ? groet + ', ' + first : groet)}</span>`;
    /* rechts: dag en datum, en je klas eronder */
    sh.querySelector('.hday').innerHTML = `<span><b>${esc(DAYS_SHORT[d.getDay()])}</b> ${d.getDate()} ${esc(MONTH_FULL[d.getMonth()].slice(0, 3))}</span>${k ? `<span>${esc(k)}</span>` : ''}`;
  }
  /* je klas (bijv. H3B): de groep die het vaakst bij je lessen staat (bij vakken als "h3b.ne2" telt het stuk voor de punt) */
  function klas() {
    const count = {};
    Object.values(S.rooster).flat().filter(Boolean).forEach(d => d.lessons.forEach(l => {
      new Set(String(l.groep || '').split(/[\s,]+/).map(g => g.split('.')[0].toLowerCase()).filter(g => /^[a-z]{1,4}\d{1,2}[a-z]{0,2}\d?$/.test(g)))
        .forEach(g => { count[g] = (count[g] || 0) + 1; });
    }));
    const best = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    if (best && count[best] >= 3) { if (ls.get('cp:klas', '') !== best) ls.set('cp:klas', best); return best.toUpperCase(); }
    return (ls.get('cp:klas', '') || '').toUpperCase();
  }
  /* vlakje achter het actieve icoon op zijn plek zetten (met animatie, behalve de eerste keer) */
  function movePill() {
    const pill = sh.querySelector('nav.tabs .tabpill'), on = sh.querySelector('nav.tabs button.on .ico');
    if (!pill) return;
    if (!on || !on.offsetWidth) { pill.style.opacity = '0'; return; }
    pill.style.opacity = '';
    const nav = pill.parentElement.getBoundingClientRect(), r = on.getBoundingClientRect();
    pill.style.transform = `translate(${r.left - nav.left}px, ${r.top - nav.top}px)`;
    pill.style.width = r.width + 'px';
    if (pill.classList.contains('instant')) requestAnimationFrame(() => requestAnimationFrame(() => pill.classList.remove('instant')));
  }
  window.addEventListener('resize', () => { const p = sh.querySelector('nav.tabs .tabpill'); if (p) p.classList.add('instant'); movePill(); });
  function updateNav() {
    sh.querySelectorAll('nav.tabs button').forEach(b => {
      b.classList.toggle('on', b.dataset.tab === S.tab);
      const old = b.querySelector('.dot');
      if (old) old.remove();
      /* rood getalletje: nieuwe cijfers bij Cijfers, nieuw/aangepast huiswerk bij Huiswerk, nieuwe absentie-aantekeningen bij Meer */
      const t = b.dataset.tab;
      const n = t === 'cijfers' ? ((S.grades || S.dev.length) && store.init ? newGrades().length : 0)
        : t === 'huiswerk' ? (S.tab === 'huiswerk' ? 0 : Object.keys(hwPending()).length + (S.devHwNew || 0))
        : t === 'meer' ? absNewCount() : 0;
      if (n) b.insertAdjacentHTML('beforeend', `<span class="dot">${n > 9 ? '9+' : n}</span>`);
    });
    movePill();
  }
  /* nieuwe absentie-aantekeningen: wat er nog niet stond toen je de vorige keer bij Meer keek */
  const absKey = i => [i.date, i.uur, i.vak, i.absentie].join('|');
  const absItemsAll = () => { const hidden = ls.get('cp:absHidden', []) || []; return (S.devAbs || []).concat(S.abs && S.abs.items ? S.abs.items : []).filter(i => !hidden.includes(absKey(i))); };
  const absIsNew = i => { const seen = ls.get('cp:absSeen', null); return !!seen && !seen.includes(absKey(i)); };
  const absNewCount = () => absItemsAll().filter(i => i.dev ? !i.seen : absIsNew(i)).length;
  /* totalen van het portaal, met de testaantekeningen erbij opgeteld (alleen in het geheugen; echte aantekeningen
     zitten al in de totalen van het portaal, die tellen we dus niet dubbel) */
  function absTotals() {
    const totals = (S.abs.totals || []).map(t => ({ ...t }));
    (S.devAbs || []).forEach(i => {
      const norm = s => s.toLowerCase().replace(/[\s,]+/g, '');
      const t = totals.find(x => norm(x.label) === norm(i.absentie));
      const n = t ? (parseInt(t.value, 10) || 0) + 1 : 1;
      /* te laat en absent tellen in lesuren, de rest (materiaal vergeten, eruit gestuurd…) in aantal keer */
      const uren = /^(te laat|absent)/i.test(i.absentie);
      const value = t ? t.value.replace(/\d+/g, n).replace(/\blesuur\b(?!en)/, n === 1 ? 'lesuur' : 'lesuren') : uren ? n + (n === 1 ? ' lesuur' : ' lesuren') : n + 'x';
      if (t) t.value = value; else totals.push({ label: i.absentie, value });
    });
    return totals;
  }
  function absMarkSeen() {
    const all = absItemsAll();
    all.forEach(i => { if (i.dev) i.seen = true; });
    const seen = new Set(ls.get('cp:absSeen', []) || []);
    all.filter(i => !i.dev).forEach(i => seen.add(absKey(i)));
    ls.set('cp:absSeen', [...seen].slice(-300));
    updateNav();
  }
  /* absentie op de achtergrond ophalen (voor het getalletje bij Meer); de eerste keer telt alles als gezien */
  async function loadAbsenceBg() {
    if (!S.abs) { const cached = ls.get('cp:abs', null); if (cached) S.abs = cached; }
    try { const a = await loadAbsence(); S.abs = a; if (a.totals.length) { ls.set('cp:abs', a); ls.set('cp:absT', Date.now()); } } catch (e) { if (!S.abs) S.abs = { error: e }; }
    if (ls.get('cp:absSeen', null) == null && S.abs && S.abs.items) ls.set('cp:absSeen', S.abs.items.map(absKey));
    updateNav();
    if (S.tab === 'meer' && !sh.querySelector('.modal, .panel, .ov')) renderMore();
  }
  /* welke tabbladen je eerder open had: de terugknop gaat daar stap voor stap naartoe terug
     (elk tabblad maar één keer in de lijst, het laatst bezochte achteraan, zodat terug niet heen en weer springt) */
  const tabHist = [];
  const histDrop = t => { const i = tabHist.indexOf(t); if (i >= 0) tabHist.splice(i, 1); };
  function go(tab, back, still) {
    if (tab === 'packs') tab = 'cijfers'; /* oude naam (meldingen): nieuwe cijfers staan nu bij Cijfers */
    /* getikt op de melding "Uitgelogd bij school": naar Cijfers, en is het echt zo, dan meteen het inlogscherm (geen extra vraag) */
    if (tab === 'login') { tab = 'cijfers'; S.wantLogin = Date.now(); S.loginAsked = false; sh.querySelectorAll('.modal.relog').forEach(m => m.remove()); if (!DEMO) refreshGrades(true); }
    /* het huidige tabblad staat nooit in de lijst: het nieuwe eruit, het oude achteraan erbij */
    if (!back) { histDrop(tab); if (S.tab && S.tab !== tab) { histDrop(S.tab); tabHist.push(S.tab); } }
    app.classList.remove('immersive');
    if (tab === 'cijfers') S.ovPeriod = null; /* Cijfers opent altijd op de huidige periode */
    /* schuifovergang: het oude scherm schuift weg, het nieuwe komt van de kant van het tabblad binnen */
    const vis = visibleTabs(), from = vis.indexOf(S.tab), to = vis.indexOf(tab);
    const slide = !still && S.tab !== tab && from >= 0 && to >= 0 && main.firstElementChild && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    let ghost = null;
    if (slide) {
      ghost = document.createElement('div');
      ghost.className = 'pageghost';
      ghost.style.cssText = `top:${main.offsetTop}px;height:${main.clientHeight}px`;
      const old = main.firstElementChild.cloneNode(true);
      old.style.transform = `translateY(${-main.scrollTop}px)`;
      ghost.appendChild(old);
      app.appendChild(ghost);
    }
    /* de titel bovenaan schuift dezelfde kant op als het scherm (ook bij vegen) */
    S.titleDir = S.tab !== tab && from >= 0 && to >= 0 ? (to > from ? 1 : -1) : 0;
    S.titleDirAt = performance.now(); /* alleen voor de titel van dit wisselen, niet voor een latere andere titel */
    S.tab = tab;
    main.scrollTop = 0;
    if (still) { const p = sh.querySelector('nav.tabs .tabpill'); if (p) p.classList.add('instant'); } /* het bolletje springt meteen mee */
    render();
    if (slide) {
      const dir = to > from ? 1 : -1, ease = 'cubic-bezier(.2, .8, .2, 1)', el = main; /* main zelf, want de inhoud kan tijdens het schuiven nog ververst worden */
      if (el) {
        el.style.transition = 'none';
        el.style.transform = `translateX(${dir * 34}%)`;
        el.style.opacity = '0';
        void el.offsetWidth;
        el.style.transition = `transform .3s ${ease}, opacity .25s`;
        el.style.transform = '';
        el.style.opacity = '';
      }
      requestAnimationFrame(() => { ghost.style.transform = `translateX(${-dir * 28}%)`; ghost.style.opacity = '0'; });
      setTimeout(() => ghost.remove(), 340);
    }
    /* uitgelogd bij school en je gaat naar een tabblad dat die inlog nodig heeft: nu pas vragen */
    if ((S.schoolOut || S.nativeOut) && !S.loginAsked && needsSchool(tab)) setTimeout(() => promptLogin(!!S.simOut), 200);
  }
  function render() {
    updateNav();
    const f = { cijfers: renderGrades, huiswerk: renderHomework, rooster: renderRooster, meer: renderMore }[S.tab];
    f();
    const t = S.tab;
  }
  /* het vernieuw-knopje draait alleen als jij zelf vernieuwt (knopje, omlaag trekken, opnieuw inloggen), niet bij
     het laden bij het openen of op de achtergrond. Telt hoeveel er nog bezig is: pas als alles klaar is, stopt hij */
  let spinN = 0;
  function spinning(on) {
    spinN = Math.max(0, spinN + (on ? 1 : -1));
    if (!spinN) S.userRefresh = false;
    const want = spinN > 0 && !!S.userRefresh;
    if (want) spinStart(refreshBtn);
    else spinStop(refreshBtn);
  }
  function spinStart(el) {
    if (!el || el.classList.contains('spin')) return;
    clearTimeout(el._spinT);
    const svg = el.querySelector('svg');
    if (svg) svg.style.transition = svg.style.transform = '';
    el.classList.remove('settle');
    el.classList.add('spin');
  }
  /* klaar met draaien: niet ineens terug naar recht, maar de draai rustig afmaken en uitlopen tot hij weer recht staat */
  function spinStop(el) {
    const svg = el && el.querySelector('svg');
    if (!el || !el.classList.contains('spin')) return 0;
    if (!svg || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.classList.remove('spin'); return 0; }
    const m = new DOMMatrix(getComputedStyle(svg).transform);
    let a = Math.atan2(m.b, m.a) * 180 / Math.PI;
    if (a < 0) a += 360;
    /* (bijna) niet gedraaid, bijv. er viel niets op te halen: gewoon stoppen, geen nep-draai */
    if (a < 3) { el.classList.remove('spin'); return 0; }
    el.classList.remove('spin');
    el.classList.add('settle');
    svg.style.transition = 'none';
    svg.style.transform = `rotate(${a.toFixed(1)}deg)`;
    void svg.getBoundingClientRect();
    /* bijna rond: nog een hele draai erbij, anders staat hij te abrupt stil */
    const to = a > 250 ? 720 : 360, ms = Math.round(Math.min(1300, Math.max(450, (to - a) * 2.6)));
    svg.style.transition = `transform ${ms}ms cubic-bezier(.3, .7, .35, 1)`;
    svg.style.transform = `rotate(${to}deg)`;
    clearTimeout(el._spinT);
    el._spinT = setTimeout(() => { el.classList.remove('settle'); if (!el.classList.contains('spin')) svg.style.transition = svg.style.transform = ''; }, ms + 40);
    return ms + 40;
  }

  /* Ben je echt uitgelogd bij school? Eén keer los navragen bij het portaal. Een enkele mislukte aanvraag (bijv. net
     na het inloggen, terwijl het portaal de login nog afrondt) is nog geen uitloggen. Geen internet: niet zeker, dus nee */
  async function reallyLoggedOut() {
    if (DEMO) return true;
    /* de achtergrondcontrole zag al (twee keer) dat je bent uitgelogd en gaf de melding, of je tikte op die melding:
       dan niet nog seconden lang navragen en stil proberen. Eén keer kort kijken is genoeg, dan meteen inloggen */
    /* niet vlak na het opnieuw inloggen: dan rondt het portaal de login soms nog af, en dat is geen uitloggen */
    if (!(S.justBack && performance.now() < 30000) && (S.nativeOut || (S.wantLogin && Date.now() - S.wantLogin < 120000))) {
      /* één haperende aanvraag is nog geen uitloggen: dan na een halve seconde nog één keer kijken */
      if (!(await outOnce())) return false;
      await new Promise(res => setTimeout(res, 500));
      return outOnce();
    }
    if (!(await outChecked())) return false;
    /* uitgelogd bij het portaal, maar Microsoft weet vaak nog wie je bent: dan eerst onzichtbaar opnieuw inloggen.
       Lukt dat, dan ben je dus niet (meer) uitgelogd en vraagt de app niets */
    if (await silentRelogin()) { setTimeout(refreshNow, 0); return false; }
    return true;
  }
  /* onzichtbaar opnieuw inloggen bij school: een verborgen pagina van het portaal volgt de doorverwijzing naar
     Microsoft en terug. Vraagt Microsoft echt om je wachtwoord, dan lukt dit niet (die pagina mag niet verborgen
     openen) en vraagt de app het je gewoon. Mislukt: 5 minuten niet opnieuw proberen */
  let silentP = null, silentFailAt = 0, silentOkAt = 0;
  function silentRelogin() {
    /* net nog gelukt en toch weer uitgelogd: niet steeds opnieuw proberen, dan gewoon vragen */
    if (DEMO || Date.now() - silentFailAt < 300000 || Date.now() - silentOkAt < 60000) return Promise.resolve(false);
    if (silentP) return silentP;
    return silentP = (async () => {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms'); /* geen allow-top-navigation: de app zelf blijft staan */
      f.setAttribute('aria-hidden', 'true');
      f.tabIndex = -1;
      f.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
      /* blijft de verborgen pagina stil op een pagina van Microsoft staan (die vraagt dus je wachtwoord), dan meteen
         opgeven in plaats van 12 seconden te wachten: zo komt het inlogscherm snel */
      let lastLoad = 0;
      f.onload = () => { lastLoad = Date.now(); };
      f.src = P_CIJFERS;
      document.body.appendChild(f);
      /* gelukt = de verborgen pagina staat echt op een pagina van het portaal (niet op een foutpagina of bij Microsoft) */
      const onPortal = () => { try { const d = f.contentDocument; return !!(d && f.contentWindow.location.hostname === HOST && d.querySelector('.wp3-portal-main, .main-content')); } catch (e) { return false; } };
      try {
        for (let i = 0; i < 24; i++) {
          await new Promise(res => setTimeout(res, 500));
          if (onPortal() && !(await outOnce())) { silentOkAt = Date.now(); return true; }
          /* 4 s niets meer geladen en niet op het portaal: nog één keer navragen (traag internet), anders opgeven */
          if (lastLoad && !onPortal() && Date.now() - lastLoad > 4000) {
            if (!(await outOnce())) { silentOkAt = Date.now(); return true; }
            break;
          }
        }
        silentFailAt = Date.now();
        return false;
      } finally { f.remove(); setTimeout(() => { silentP = null; }, 0); }
    })();
  }
  async function outChecked() {
    /* net na het inloggen rondt het portaal de login soms nog af: zegt de eerste keer "uitgelogd", dan na anderhalve
       seconde nog één keer kijken. Pas als het dan nog zo is, ben je echt uitgelogd */
    if (!(await outOnce())) return false;
    await new Promise(res => setTimeout(res, 1500));
    if (!(await outOnce())) return false;
    /* in de eerste halve minuut na het openen (vaak: net ingelogd) duurt dat afronden soms langer: nog één keer, na 3 s */
    if (performance.now() > 30000) return true;
    await new Promise(res => setTimeout(res, 3000));
    return outOnce();
  }
  async function outOnce() {
    try {
      let r = await fetch(P_CIJFERS, { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' });
      if (r.status === 401) return true;
      if (r.type === 'opaqueredirect') {
        /* een doorverwijzing binnen het portaal zelf is geen uitloggen; alleen naar een ander adres (de inlogpagina).
           fetch mag niet naar een ander adres volgen en geeft dan een fout: dat is dus de inlogpagina */
        try { r = await fetch(P_CIJFERS, { credentials: 'same-origin', cache: 'no-store' }); } catch (e) { return navigator.onLine !== false; }
        if (new URL(r.url).hostname !== HOST) return true;
      }
      if (!r.ok) return false; /* bijv. 403 of 500: het portaal hapert, dat is nog geen uitloggen */
      /* dezelfde toets als bij het ophalen: geen gewone portaalpagina (bijv. "sessie verlopen" op het portaal zelf) = uitgelogd */
      const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      return !doc.querySelector('.wp3-portal-main, .main-content');
    } catch (e) { return false; }
  }
  /* één gedeelde controle: tegelijk vragen geeft één aanvraag, en het antwoord geldt een minuut (ook "toch ingelogd") */
  function checkOut() {
    const c = S.outCheck;
    if (c && (c.out === undefined || Date.now() - c.at < 60000)) return c.p;
    const n = S.outCheck = { at: Date.now() };
    n.p = reallyLoggedOut().then(out => { n.out = out; n.at = Date.now(); return out; });
    return n.p;
  }
  /* uitgelogd op het tabblad dat je bekijkt: eerst navragen, dan het scherm "Je bent uitgelogd" met een knop.
     Nooit meer vanzelf naar de inlogpagina springen: altijd eerst vragen */
  function loginScreen() {
    app.classList.remove('immersive');
    const tab = S.tab, c = S.outCheck, fresh = c && c.out !== undefined && Date.now() - c.at < 60000;
    if (!fresh) {
      main.innerHTML = loading();
      checkOut().then(out => {
        if (S.tab !== tab) return;
        if (out) loginScreen();
        else { S.schoolOut = false; render(); } /* toch ingelogd: gewoon opnieuw laden */
      });
      return;
    }
    if (!c.out) {
      /* net nagevraagd en je bent wel ingelogd, maar het portaal doet toch raar: niet zeggen dat je uitgelogd bent */
      S.schoolOut = false;
      main.innerHTML = `<div class="center">${errBox('Het portaal gaf een onverwacht antwoord. Probeer het zo opnieuw.')}</div>`;
      return;
    }
    S.schoolOut = true;
    main.innerHTML = `<div class="center"><h2>Je bent uitgelogd</h2>
      <p class="muted">Log opnieuw in met je schoolaccount. De app slaat je wachtwoord niet op.</p>
      <button class="btn" data-a="login">Opnieuw inloggen</button></div>`;
    main.querySelector('[data-a=login]').onclick = relogin;
  }
  /* opnieuw inloggen: eerst (vers) kijken of je eigenlijk al ingelogd bent. Zo ja, dan niet naar de inlogpagina
     (die stuurde je dan meteen terug: een witte flits en dezelfde vraag), maar alles gewoon opnieuw ophalen */
  let reloginBusy = false;
  async function relogin() {
    if (reloginBusy) return;
    reloginBusy = true;
    S.reloginAt = Date.now();
    /* net (binnen een minuut) vastgesteld dat je uitgelogd bent: meteen naar het inlogscherm, niet nog eens navragen */
    const c = S.outCheck, known = c && c.out === true && Date.now() - c.at < 60000;
    if (!DEMO && !known) toast('Inloggen…', 6000); /* dit kan een paar seconden duren: laten zien dat de knop iets doet */
    const out = DEMO || known ? true : await reallyLoggedOut();
    reloginBusy = false;
    if (!out) {
      S.outCheck = { at: Date.now(), out: false, p: Promise.resolve(false) };
      schoolBack();
      toast('Je bent weer ingelogd bij school');
      refreshCurrent(true);
      return;
    }
    /* na het inloggen laadt de app opnieuw: dan terug naar het tabblad waar je was (niet naar het eerste tabblad) */
    ls.set('cp:backTab', { tab: S.tab, at: Date.now() });
    if (Native) Native.relogin(); else location.href = P_CIJFERS;
  }
  /* weer ingelogd bij school (een aanvraag lukte of de controle zegt het): de vraag en het vakje "Uitgelogd bij school" weg */
  function schoolBack() {
    const was = S.schoolOut;
    S.schoolOut = false; S.loginAsked = false;
    sh.querySelectorAll('.modal.relog').forEach(m => m.remove());
    if (was && (main.querySelector('[data-a=relogschool]') || main.querySelector('.center [data-a=login]'))) render();
  }
  /* Twee aparte logins, elk met een eigen vraag om opnieuw in te loggen:
     - uitgelogd bij het leerlingportaal (school): alleen daar opnieuw inloggen; Zermelo blijft gekoppeld
     - uitgelogd bij Zermelo: alleen bij Zermelo opnieuw inloggen; de login bij school blijft staan */
  function loggedOut() {
    /* het portaal zegt nu "uitgelogd": een eerder antwoord "toch ingelogd" telt dan niet meer */
    if (S.outCheck && S.outCheck.out === false) S.outCheck = null;
    setTimeout(promptLogin, 0);
    return new Error('login');
  }
  function reloginSheet(cls, title, text, btn, onLogin) {
    const m = document.createElement('div');
    m.className = 'modal ' + cls;
    m.innerHTML = `<div class="sheet"><h3>${esc(title)}</h3><p class="small" style="color:var(--fg2)">${esc(text)}</p>
      <p class="small muted">De app slaat je wachtwoord niet op.</p>
      <div class="row"><button class="btn ghost" data-a="later" style="flex:1">Later</button><button class="btn" data-a="login" style="flex:1">${esc(btn)}</button></div></div>`;
    m.querySelector('[data-a=later]').onclick = () => m.remove();
    m.querySelector('[data-a=login]').onclick = () => { m.remove(); onLogin(); };
    app.appendChild(m);
  }
  async function promptLogin(sim) {
    /* één keer per keer openen; staat het inlogscherm van het tabblad al open, dan niet nog een venster erover.
       sim: vanuit de ontwikkelaarsopties (ook in de preview). Altijd eerst vragen, nooit vanzelf naar de inlogpagina */
    if ((DEMO && !sim) || S.loginAsked || sh.querySelector('.modal.relog') || main.querySelector('.center [data-a=login]')) return;
    S.loginAsked = true;
    /* eerst navragen of je echt bent uitgelogd (geen vals alarm, bijv. net na het inloggen). Lukte er intussen een
       gewone aanvraag bij het portaal, dan ben je dus wel ingelogd: niet vragen */
    const asked = Date.now();
    if (!sim && (!(await checkOut()) || (S.okAt || 0) >= asked)) {
      S.loginAsked = false; S.schoolOut = false; S.wantLogin = 0;
      /* toch niet uitgelogd: Cijfers niet laten wachten op een controle die al klaar is */
      if (S.tab === 'cijfers' && !S.packBusy && S.gradesErr && S.gradesErr.message === 'login') render();
      return;
    }
    S.schoolOut = true;
    /* pas nu (zeker uitgelogd) het vakje "Uitgelogd bij school" laten zien; daarvoor zie je gewoon je laatste gegevens */
    if (needsSchool(S.tab) && !(S.tab === 'cijfers' && S.packBusy) && !main.querySelector('.center [data-a=login]')) render();
    /* je tikte al op de melding "Tik om opnieuw in te loggen": dan meteen inloggen, geen vraag ertussen */
    if (!sim && S.wantLogin && Date.now() - S.wantLogin < 120000) { S.wantLogin = 0; S.loginAsked = false; relogin(); return; }
    /* alleen vragen op een tabblad dat de schoollogin nodig heeft (Huiswerk, Cijfers, en het rooster als het van het
       portaal komt). Elders (bijv. het Zermelo-rooster) nog niet: dan vraagt go() het zodra je zo'n tabblad opent */
    if (!needsSchool(S.tab)) { S.loginAsked = false; return; }
    if (sh.querySelector('.modal.relog') || main.querySelector('.center [data-a=login]')) return;
    /* intussen al naar het inlogscherm gegaan (bijv. na een tik op de melding): geen vraag meer */
    if (Date.now() - (S.reloginAt || 0) < 15000) { S.loginAsked = false; return; }
    reloginSheet('relog', 'Opnieuw inloggen bij school',
      'Je bent uitgelogd bij het leerlingportaal. Log opnieuw in om je cijfers en huiswerk bij te werken.' + (zm ? ' Je Zermelo-rooster blijft gewoon gekoppeld.' : ''),
      'Inloggen', relogin);
  }
  /* opnieuw inloggen bij alleen Zermelo: via je schoolaccount het Zermelo-venster (niet stil); met een code opnieuw koppelen */
  function zmRelogin() {
    if (zm && zm.sso && Native && Native.zermeloSso) { S.zmRenewing = true; zermeloSso(false).catch(e => { S.zmRenewing = false; toast(e.message); }); }
    else zermeloSheet();
  }
  function promptZermelo(sim) {
    if ((DEMO && !sim) || (!zm && !sim) || S.zmLoginAsked || sh.querySelector('.modal.relogzm')) return;
    S.zmLoginAsked = true;
    reloginSheet('relogzm', 'Opnieuw inloggen bij Zermelo',
      'Je login bij Zermelo is verlopen, daardoor kan je rooster uit Zermelo niet worden bijgewerkt. Je login bij school blijft gewoon staan.',
      'Inloggen bij Zermelo', zmRelogin);
  }
  /* blijvend vakje bovenaan Rooster en Huiswerk zolang je ergens uitgelogd bent; tik = opnieuw inloggen (alleen daar) */
  /* tabbladen die de schoollogin (leerlingportaal) nodig hebben: Huiswerk en Cijfers, en het rooster alleen als het niet
     uit Zermelo komt (geen koppeling, of uitgelogd bij Zermelo: dan toont de app het rooster van het portaal) */
  function needsSchool(tab) { return tab === 'huiswerk' || tab === 'cijfers' || (tab === 'rooster' && (!zm || S.zmNeedLogin)); }
  const schoolBar = () => `<button class="outbar" data-a="relogschool"><b>Uitgelogd bij school</b><span>Tik om opnieuw in te loggen ›</span></button>`;
  /* Cijfers kon niet bijwerken omdat het portaal "uitgelogd" zei: echt uitgelogd = het vakje; nog aan het nakijken =
     niets (je ziet je laatste cijfers); nagekeken en toch ingelogd = een gewone melding dat bijwerken niet lukte */
  const gradesLoginNote = () => S.schoolOut ? schoolBar() : S.outCheck && S.outCheck.out === false ? errBox('Je cijfers konden net niet worden bijgewerkt. Probeer het zo opnieuw.') : '';
  function outBar() {
    let h = '';
    if ((zm || DEMO) && S.zmNeedLogin) h +=`<button class="outbar" data-a="relogzm"><b>Uitgelogd bij Zermelo</b><span>Tik om opnieuw in te loggen ›</span></button>`;
    if (S.schoolOut && needsSchool(S.tab)) h += schoolBar();
    return h;
  }
  function errBox(e) { return `<div class="err">${esc(e && e.message ? e.message : e)}</div>`; }
  /* lege toestand met een rustig lijn-icoontje (geen emoji) */
  const EMPTY_ICON = {
    hw: '<path d="M6 4h9l3 3v13H6z"/><path d="M15 4v3h3"/><path d="m9 13 2 2 4-4"/>',
    rooster: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    cijfers: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
    vrij: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'
  };
  const emptyIcon = k => `<svg class="empty-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EMPTY_ICON[k] || EMPTY_ICON.rooster}</svg>`;
  const emptyHtml = (k, title, sub) => `<div class="empty">${emptyIcon(k)}<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`;
  /* uitgelogd bij school en deze week staat nog niet op je telefoon: geen heel scherm "Je bent uitgelogd", maar het
     vakje bovenaan (via outBar) plus de week die de app het laatst heeft opgehaald, met een tik erheen */
  /* same(): staat dit scherm (tabblad en week) er nog; redo(): de week opnieuw proberen */
  function notFetched(name, key, kind, go, same, redo) {
    const ks = Object.keys(ls.get('cp:wk:' + name, {}) || {}).map(Number).filter(k => k !== key).sort((a, b) => Math.abs(a - key) - Math.abs(b - key));
    const k = ks[0], out = S.schoolOut;
    /* pas "uitgelogd" zeggen als dat zeker is; het portaal kan ook even raar doen (bijv. net terug uit de achtergrond) */
    const html = (out
      ? emptyHtml(kind, 'Deze week is nog niet opgehaald', 'Je bent uitgelogd bij school, dus nieuwe dingen ophalen lukt nu niet. Log opnieuw in om deze week te zien.')
      : emptyHtml(kind, 'Deze week is nog niet opgehaald', 'Ophalen lukte net niet. Probeer het zo opnieuw.') + '<button class="btn ghost" data-nfretry style="display:block;margin:0 auto 8px">Opnieuw proberen</button>')
      + (k ? `<button class="linkbtn" data-wkgo="${k}" style="text-align:center;border-bottom:0">Dichtstbijzijnde opgehaalde week: week ${isoWeek(new Date(k))} ›</button>` : '');
    const bind = () => {
      main.querySelectorAll('[data-wkgo]').forEach(b => { b.onclick = () => go(new Date(+b.dataset.wkgo)); });
      const r = main.querySelector('[data-nfretry]');
      if (r) r.onclick = redo;
      if (out) return;
      /* navragen of je echt bent uitgelogd: ja, dan dat laten zien (en vragen om in te loggen); nee, dan één keer
         per minuut vanzelf opnieuw proberen (niet vaker: anders blijft hij rondjes draaien als het portaal raar doet) */
      checkOut().then(o => {
        if (!same()) return;
        if (o) { S.schoolOut = true; if (S.loginAsked) redo(); else promptLogin(); } /* promptLogin tekent zelf opnieuw */
        else {
          const wait = 60000 - (Date.now() - (S.nfRetryAt || 0));
          const again = () => { S.nfRetryAt = Date.now(); redo(); };
          if (wait <= 0) again();
          else setTimeout(() => { if (same() && main.querySelector('[data-nfretry]') && Date.now() - (S.nfRetryAt || 0) >= 60000) again(); }, wait + 50);
        }
      });
    };
    return { html, bind };
  }
  /* laden: grijze vakjes in de vorm van wat er komt (voelt sneller dan een draaiend rondje) */
  const skeleton = kind => {
    const line = (w, h = 10) => `<i class="sk" style="width:${w};height:${h}px"></i>`;
    if (kind === 'hw') return `<div class="skel" aria-label="Laden">${[0, 1, 2].map(() => `<div class="card-box sk-card">${line('34px', 22)}<div>${line('55%', 14)}${line('85%')}${line('40%')}</div></div>`).join('')}</div>`;
    return `<div class="skel" aria-label="Laden">${[0, 1, 2, 3, 4].map(() => `<div class="sk-les">${line('26px', 22)}<div>${line('60%', 14)}${line('40%')}</div>${line('44px', 26)}</div>`).join('')}</div>`;
  };
  const loading = (txt) => `<div class="center"><div class="spinner"></div><p class="muted">${esc(txt || 'Laden…')}</p></div>`;

  /* ---------- per account bewaren: bij uitloggen apart zetten, bij weer inloggen terug ----------
     (geopende cijfers, afgevinkt huiswerk, herinneringsregels, geziene en weggeklikte aantekeningen) */
  const ACCT_KEYS = ['cijferpacks:v1', 'cp:hwdone', 'cp:hwrules', 'cp:absSeen', 'cp:absHidden', 'cp:tourDone', 'cp:ownHw', 'cp:nicks'];
  const acctKey = name => 'cp:acct:' + name.trim().toLowerCase();
  function stashAccount() {
    const name = S.grades && S.grades.student;
    if (!name) return;
    const b = {};
    ACCT_KEYS.forEach(k => { try { const v = localStorage.getItem(k); if (v != null) b[k] = v; } catch (e) {} });
    ls.set(acctKey(name), b);
  }
  /* true als er iets terugkwam (dan opnieuw tekenen) */
  function restoreAccount(name) {
    const b = ls.get(acctKey(name), null);
    if (!b) return false;
    try { localStorage.removeItem(acctKey(name)); } catch (e) {}
    const parse = v => { try { return JSON.parse(v); } catch (e) { return null; } };
    const old = parse(b['cijferpacks:v1']);
    /* geopende cijfers samenvoegen met wat je sinds het inloggen al hebt geopend */
    if (old) { store = { init: old.init || store.init, seen: Object.assign({}, old.seen, store.seen) }; saveStore(); }
    const d = parse(b['cp:hwdone']);
    if (d) { done = Object.assign({}, d, done); ls.set('cp:hwdone', done); }
    const r = parse(b['cp:hwrules']);
    if (r && !ls.get('cp:hwrules', null)) { hwRules = r; saveRules(); }
    ['cp:absSeen', 'cp:absHidden', 'cp:tourDone', 'cp:ownHw', 'cp:nicks'].forEach(k => { if (b[k] != null && ls.get(k, null) == null) try { localStorage.setItem(k, b[k]); } catch (e) {} });
    return true;
  }

  /* ---------- cijfers laden ---------- */
  async function refreshGrades(full) {
    if (S.loadingGrades) return;
    S.loadingGrades = true;
    spinning(true);
    try {
      try { S.grades = await loadGrades(full); }
      catch (e) {
        /* net terug uit de achtergrond is de sessie soms nog even aan het vernieuwen: één keer opnieuw proberen
           voordat we zeggen dat je bent uitgelogd */
        if (!e || (e.message !== 'login' && !e.offline)) throw e;
        await new Promise(r => setTimeout(r, 1500));
        S.grades = await loadGrades(full);
      }
      /* intussen uitgelogd: deze cijfers horen bij de vorige leerling, niets meer bewaren of terugzetten */
      if (S.loggingOut) { S.grades = null; S.loadingGrades = false; spinning(false); return; }
      S.gradesErr = null;
      ls.set('cp:cache:grades', S.grades);
      /* weer ingelogd: je geopende cijfers enz. van de vorige keer terugzetten */
      if (S.grades.student && restoreAccount(S.grades.student)) S.remChanged = true;
      /* reminders horen bij je account: andere leerling ingelogd, dan diens reminders */
      try {
        if (S.grades.student && Native && Native.setRemOwner && Native.setRemOwner(S.grades.student)) {
          /* andere leerling: de app-kant wiste de lessen van de vorige uit de widget. Wat net voor jou is opgehaald opnieuw sturen */
          Object.keys(widgetWeeks).forEach(k => pushWidget(+k));
          if (S.tab === 'rooster' || S.tab === 'meer') S.remChanged = true;
        }
      } catch (e) {}
    } catch (e) {
      S.gradesErr = e;
    }
    S.loadingGrades = false;
    spinning(false);
    /* de servertijd is nu bekend: klopt de dag van de telefoon niet, dan meteen naar de echte dag */
    /* (op Cijfers tekent checkDay niks opnieuw: dan hieronder gewoon de cijfers tekenen) */
    if (S.dayKey && checkDay(true) && S.tab !== 'cijfers') return updateNav();
    if ((S.tab === 'cijfers' && !S.packBusy) || S.remChanged) { S.remChanged = false; render(); }
    else updateNav();
  }

  /* vernieuwen: rooster, huiswerk en cijfers (en op wifi ook updates), niet alleen het tabblad waar je bent.
     Op 4G/5G alleen wat daar mag (Meer → Datagebruik) plus het tabblad waar je nu bent */
  function refreshCurrent(force) {
    /* door jou gestart: dan mag het knopje draaien tot alles hieronder klaar is */
    S.userRefresh = true;
    spinning(true);
    try { refreshNow(); } finally { spinning(false); }
  }
  function refreshNow() {
    let mobile = false, types = 'rch';
    try {
      mobile = !!(Native && Native.onMobile && Native.onMobile());
      if (mobile) { const ns = JSON.parse(Native.getSettings()); types = 'rch'.split('').filter(x => (ns['n_mob_' + x + '_mode'] || DATA_DEF[x]) !== 'off').join(''); } /* op 4G/5G alles behalve wat op nooit staat */
    } catch (e) {}
    const want = (t, tab) => S.tab === tab || types.includes(t);
    /* het tabblad waar je bent: opnieuw laden met laadscherm; de andere stil op de achtergrond */
    if (want('r', 'rooster')) {
      if (S.tab === 'rooster' && S.rooster[S.rMonday.getTime()]) refreshShown('r', S.rMonday.getTime(), S.rMonday);
      else if (S.tab === 'rooster') renderRooster();
      else refreshWeek('r', S.rMonday.getTime(), S.rMonday);
    }
    if (want('h', 'huiswerk')) {
      if (S.tab === 'huiswerk' && S.hw[S.hwMonday.getTime()]) refreshShown('hw', S.hwMonday.getTime(), S.hwMonday);
      else if (S.tab === 'huiswerk') renderHomework();
      else refreshWeek('hw', S.hwMonday.getTime(), S.hwMonday);
    }
    if (want('c', 'cijfers')) refreshGrades(true); /* vernieuwen = alle perioden opnieuw */
    if (S.tab === 'meer') { S.abs = null; renderMore(); }
    if (!mobile) checkUpdate(false, false, true); /* updates alleen op wifi */
    const what = ['rooster', 'huiswerk', 'cijfers'].filter((tab, i) => want('rhc'[i], tab));
    toast('Vernieuwen: ' + what.join(', ') + (mobile ? ' (4G/5G)' : ' en updates'), 1300); /* korter dan andere meldingen */
  }

  /* testcijfers uit het ontwikkelaarsscherm leven alleen in het geheugen: na het sluiten van de app zijn ze weg */
  const allGrades = () => (S.grades ? S.grades.grades : []).concat(S.dev);
  const isNew = g => g.dev ? !S.devSeen.has(g.id) : store.seen[g.id] !== g.val;
  const newGrades = () => S.grades || S.dev.length ? allGrades().filter(isNew).sort((a, b) => score(a) - score(b)) : [];
  /* geopend cijfer: ook de achtergrondcontrole laten weten dat het bekend is (geen melding meer achteraf) */
  const markSeen = g => {
    if (g.dev) { S.devSeen.add(g.id); return; }
    store.seen[g.id] = g.val; saveStore();
    try { if (Native && Native.gradesSeen) Native.gradesSeen(); } catch (e) {}
  };
  const findGrade = id => allGrades().find(g => g.id === id);
  /* geen gemiddelde van het portaal (bijv. alleen een testcijfer): zelf uitrekenen met de cijfers die meetellen */
  const ownAvg = gs => {
    const xs = gs.filter(g => g.num != null).map(g => ({ v: g.num, w: toNum(g.weging) == null ? 1 : toNum(g.weging) })).filter(x => x.w > 0);
    const W = xs.reduce((a, x) => a + x.w, 0);
    return W ? xs.reduce((a, x) => a + x.v * x.w, 0) / W : null;
  };

  const pass = g => score(g) >= 5.5;
  const gradeClass = g => g.num == null && LETTERS[String(g.val).toUpperCase()] == null ? 'neutral' : pass(g) ? 'good' : 'bad';
  /* letters tellen mee zoals hun waarde (ZG = 9, G = 8), dus een ZG krijgt ook het feest van een 9 */
  /* een cijfer zonder voldoende/onvoldoende (bijv. AV of -): neutraal, zoals in de lijst */
  const unboxTier = g => { const v = score(g); return v == null || isNaN(v) ? 'neutral' : v >= 8.5 ? 'gold' : v >= 7.5 ? 'goed' : v < 5.5 ? 'fail' : 'pass'; };

  const statsHTML = g => `<div class="rv-stats"><div><b>${esc(g.weging || '–')}x</b><span>Weging</span></div><div><b>${esc(soortKort(g))}</b><span>Type</span></div><div><b>${esc(shortDate(g.datum))}</b><span>Datum</span></div></div>`;
  function showModal(g) {
    if (!g) return;
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet rbox shown ${gradeClass(g)}"><div class="rb-vak">${emoji(g.afk)} ${esc(g.vak)}</div><div class="rb-grade">${esc(dec(g.val))}</div>
      <div class="rb-oms">${esc(g.oms)}</div>${statsHTML(g)}
      <div class="muted small" style="text-align:center">Periode ${esc(g.p)}${g.kind === 'deel' ? (g.blok ? ` · deelcijfer van ${esc(g.blok.oms)} (${esc(dec(g.blok.val))}, telt samen ${esc(g.blok.w)}× mee)` : ' · deelcijfer') : ''}${g.herk && g.herk !== 'Geen' ? ' · herkansing' : ''}${g.dev ? ' · testcijfer' : ''}</div>
      <button class="btn" data-a="replay">▶ Opnieuw afspelen</button><button class="btn ghost" data-a="close">Sluiten</button></div>`;
    m.addEventListener('click', e => {
      if (e.target === m || e.target.closest('[data-a=close]')) m.remove();
      else if (e.target.closest('[data-a=replay]')) { m.remove(); unbox(g); }
    });
    app.appendChild(m);
  }

  /* ---------- geluid (Web Audio, geen bestanden nodig) ---------- */
  let actx = null;
  function audio() {
    if (!ls.get('cp:sound', true)) return null;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      return actx;
    } catch (e) { return null; }
  }
  /* alle geluiden lopen via één volumeknop (Instellingen → Geluid bij cijfers) */
  let master = null, volume = ls.get('cp:vol', 0.8);
  function out(c) {
    if (!master) { master = c.createGain(); master.connect(c.destination); }
    master.gain.value = volume;
    return master;
  }
  /* "bo-womp" bij een onvoldoende: echt geluidsbestand, via fetch zodat de app het uit de APK kan leveren */
  let wompBuf = null;
  function loadWomp(c) {
    if (wompBuf) return wompBuf;
    wompBuf = fetch(ASSET('bo-womp.mp3')).then(r => r.arrayBuffer()).then(b => new Promise((ok, no) => c.decodeAudioData(b, ok, no)));
    wompBuf.catch(() => { wompBuf = null; });
    return wompBuf;
  }
  function note(c, o) {
    const osc = c.createOscillator(), g = c.createGain(), t = c.currentTime + (o.t || 0);
    osc.type = o.type || 'triangle';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + o.dur);
    let node = osc;
    if (o.filter) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = o.filter; osc.connect(fl); node = fl; }
    if (o.vib) {
      const lfo = c.createOscillator(), lg = c.createGain();
      lfo.frequency.value = 6; lg.gain.value = 6;
      lfo.connect(lg).connect(osc.frequency);
      lfo.start(t + o.dur * .3); lfo.stop(t + o.dur + .05);
    }
    const v = o.vol || .15;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + .02);
    if (o.hold) g.gain.setValueAtTime(v, t + o.dur * .75);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    node.connect(g).connect(out(c));
    osc.start(t); osc.stop(t + o.dur + .05);
    return osc;
  }
  function noise(c, dur, vol, from, to) {
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate), x = buf.getChannelData(0);
    for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
    s.buffer = buf; f.type = 'lowpass';
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(out(c)); s.start();
  }
  const SND = {
    woosh() { const c = audio(); if (c) noise(c, .5, .25, 600, 5000); },
    /* het pakje gaat open: een kort, zacht plopje (geen zware knal meer) */
    pop() { const c = audio(); if (!c) return; note(c, { type: 'sine', f: 240, f2: 400, dur: .18, vol: .1 }); },
    /* tikje (bij het draaien en de bolletjes): een zachte, ronde druppel */
    tick() { const c = audio(); if (c) note(c, { type: 'sine', f: 900, f2: 420, dur: .05, vol: .09 }); },
    /* vrolijk loopje omhoog */
    /* voldoende (en topcijfer, hetzelfde geluid): een kort fluitje dat omhoog glijdt. Even hard als de bo-womp: gemeten
       iets zachter dan het oude loopje, omdat het oor hoge tonen harder hoort */
    happy() { const c = audio(); if (!c) return; note(c, { type: 'sine', f: 700, f2: 1900, dur: .28, vol: .125 }); note(c, { type: 'sine', f: 1900, t: .27, dur: .18, vol: .1 }); },
    gold() { SND.happy(); },
    /* "whomp whomp whomp whoooomp": dalende trombone. Het bestand staat op vol volume (gemeten -13,8 dB tegen -25,8 dB
       voor het vrolijke loopje): op een kwart, zodat goed en slecht nieuws bij elke volumestand even hard klinken */
    sad() {
      const c = audio(); if (!c) return;
      loadWomp(c).then(buf => { const s = c.createBufferSource(), g = c.createGain(); g.gain.value = .25; s.buffer = buf; s.connect(g).connect(out(c)); s.start(); }).catch(() => SND.trombone());
    },
    /* reserve als het geluidsbestand niet laadt (ook even hard als het vrolijke loopje) */
    trombone() {
      const c = audio(); if (!c) return;
      [233.1, 220, 207.7].forEach((f, k) => note(c, { type: 'sawtooth', f, f2: f * .96, t: k * .38, dur: .34, vol: .11, filter: 850, hold: true }));
      note(c, { type: 'sawtooth', f: 196, f2: 182, t: 3 * .38, dur: 1.2, vol: .11, filter: 850, vib: true, hold: true });
    }
  };
  /* oude namen, gebruikt door de geluidsknop in Meer */
  const playHappy = () => SND.happy();

  /* ---------- unboxen (in de stijl van de Cijferbox-extensie) ---------- */
  function unbox(g, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      const tier = unboxTier(g);
      const PILLS = [[g.weging ? g.weging + '× weging' : 'telt niet mee'], [soortKort(g)], [shortDate(g.datum)]];
      const ov = document.createElement('div');
      ov.className = 'ov ub';
      let sparks = '';
      for (let i = 0; i < 16; i++) sparks += `<i class="sp" style="left:${i * 37 % 100}%;animation-delay:${(i % 10) * .2}s"></i>`;
      ov.innerHTML = sparks + `<div class="ub-count">${esc(opts.label || '')}</div><div class="ub-pack"><b>${emoji(g.afk)}</b><span>CIJFER</span></div>
        <div class="tap">Tik om te openen</div>${opts.onSkip ? '<button class="skip">Alles overslaan »</button>' : ''}`;
      app.appendChild(ov);
      SND.woosh();
      let stage = 0;
      const timers = [];
      const later = (fn, ms) => timers.push(setTimeout(fn, ms));
      later(open, 4500);
      /* doortikken: pakje dicht = openen, tijdens het onthullen = meteen het cijfer, cijfer zichtbaar = volgende */
      ov.addEventListener('click', e => {
        if (e.target.closest('.skip')) return;
        if (stage === 0) open();
        /* net open: tikken doet even niets (anders sprong een tweede tik op het pakje meteen naar het eind) */
        else if (stage === 1 && performance.now() - revealAt > 1500) finishNow();
        else if (stage === 2) { if (ov._rest) ov._rest(); else next(); }
      });
      const sk = ov.querySelector('.skip');
      if (sk) sk.onclick = e => { e.stopPropagation(); timers.forEach(clearTimeout); ov.remove(); opts.onSkip(); resolve('skip'); };
      function open() {
        if (stage) return;
        /* het pakje draait om als een kaart; de achterkant is je cijferkaart. Tijdens het omdraaien (stage 0,5) doet
           tikken niets */
        stage = 0.5;
        timers.forEach(clearTimeout);
        SND.pop();
        const pk = ov.querySelector('.ub-pack');
        if (!pk || matchMedia('(prefers-reduced-motion: reduce)').matches) return reveal();
        pk.classList.add('flipout');
        later(reveal, 260);
      }
      let revealAt = 0;
      /* cijfer uit een SO-blok: onder de kaart het blokcijfer met de andere cijfers uit dat blok. Staat er nog een
         ander nieuw SO van dat blok dicht, dan blijven dat cijfer en het blokcijfer een ? (anders verraad je ze).
         Pas aan het eind: dan schuift het rustig open onder de kaart */
      function blokBox() {
        const b = g.blok;
        /* alleen bij een cijfer van dit jaar (een oud jaar opnieuw afspelen: de andere SO's staan niet in allGrades) */
        if (!b || !allGrades().some(x => x.id === g.id)) return '';
        const deel = allGrades().filter(x => x.blok && x.blok.key === b.key);
        const dicht = x => x.id !== g.id && store.init && isNew(x);
        const hide = deel.some(dicht);
        const chips = deel.map(x => `<span class="ub-bc${x.id === g.id ? ' me' : ''}">${dicht(x) ? '?' : esc(dec(x.val))}</span>`).join('');
        return `<div class="ub-blok" aria-hidden="true"><div class="ub-blok-h">${esc(b.oms)} · telt ${esc(b.w)}× mee</div>
          <div class="ub-blok-row"><span class="ub-bcs">${chips}</span><span class="ub-barr">→</span><b>${hide ? '?' : esc(dec(b.val))}</b></div></div>`;
      }
      function reveal() {
        if (stage !== 0.5) return;
        /* overlay intussen weg (bijv. opnieuw getekend): de wachtende code niet laten hangen */
        if (!ov.isConnected) { stage = 3; resolve('done'); return; }
        stage = 1;
        revealAt = performance.now();
        ov.innerHTML = `<div class="ub-card flipin"><h2>${emoji(g.afk)}<span class="ub-vak">${esc(g.vak)}</span></h2><div class="ub-oms">${esc(g.oms)}</div>
          <div class="ub-pills"></div><div class="ub-n">?</div><div class="ub-lbl"></div></div><button class="btn ub-next" hidden>Verder</button><div class="tap ub-hint">Tik om door te gaan</div>`;
        /* vaknaam op één regel naast het vakje (lange namen zoals Beeldende vormgeving worden iets kleiner) */
        const vk = ov.querySelector('.ub-vak');
        for (let f = 20; vk.scrollWidth > vk.clientWidth + 1 && f > 13; ) vk.style.fontSize = (f -= .5) + 'px';
        const pills = ov.querySelector('.ub-pills');
        PILLS.forEach(([t], k) => later(() => {
          pills.insertAdjacentHTML('beforeend', `<span class="ub-pill">${esc(t)}</span>`);
          SND.tick();
        }, 700 + k * 650)); /* rustig na elkaar omhoog, zodat je ze alle drie (ook de datum) kunt lezen voordat het cijfer gaat rollen */
        later(spinReel, 3300);
      }
      /* cijfers rollen van links naar rechts voorbij, steeds langzamer, tot het echte cijfer in het midden stopt */
      function spinReel() {
        if (stage !== 1) return;
        const n = ov.querySelector('.ub-n');
        /* lang en ver: in het begin snel, daarna een lange, langzame uitloop (spannend tot het laatst) */
        const R = (a, b) => a + Math.random() * (b - a);
        const N = Math.round(R(36, 52));
        /* een letter-cijfer (V, O, G…) rolt tussen letters, een getal tussen getallen; nooit twee keer hetzelfde naast elkaar */
        const LET = Object.keys(LETTERS), isLet = g.num == null && LETTERS[String(g.val).toUpperCase()] != null;
        const real = isLet ? String(g.val).toUpperCase() : dec(g.val);
        let prev = null;
        const rnd = (not = prev) => {
          let v;
          do v = isLet ? LET[Math.floor(Math.random() * LET.length)] : dec((1 + Math.random() * 9).toFixed(1)); while (v === not || v === real && not !== real);
          return (prev = v);
        };
        /* het echte cijfer staat op plek 1, met links (plek 0) en rechts nog een willekeurig cijfer: als hij stilstaat
           zie je aan beide kanten een buurcijfer, dus je weet niet of hij nog één verder gaat */
        const vals = [rnd(real), real];
        prev = real;
        for (let i = 2; i < N; i++) vals.push(rnd());
        /* elk cijfer zo breed als het is, met vaste ruimte ertussen (dichter bij elkaar, maar duidelijk los). Helemaal
           rechts het vraagteken dat er al stond: de cijfers komen van links binnen en duwen het weg (niet opeens) */
        n.innerHTML = `<div class="reel"><div class="reel-strip">${vals.map(v => `<span>${esc(v)}</span>`).join('')}<span class="reel-q">?</span></div></div>`;
        const reel = n.firstElementChild, strip = reel.firstElementChild, spans = [...strip.children];
        /* positie van de strook waarbij cijfer k precies in het midden staat */
        const at = k => reel.clientWidth / 2 - (spans[k].offsetLeft + spans[k].offsetWidth / 2);
        /* lege ruimte voor het vraagteken: bij de start staat links nog niets, de cijfers komen van de linkerrand */
        spans[N].style.marginLeft = Math.max(0, reel.clientWidth / 2 - spans[N].offsetWidth / 2) + 'px';
        const go = (x, ms, ease) => { strip.style.transition = ms ? `transform ${ms}ms ${ease}` : 'none'; strip.style.transform = `translateX(${x}px)`; return ms; };
        go(at(N), 0);
        void strip.offsetWidth;
        /* elke keer anders, zodat je nooit weet wanneer hij stopt:
           - gewoon uitlopen (soms lang, soms kort)
           - opeens wat eerder stil
           - bijna stil op het cijfer ervoor, even wachten... en dan toch nog één verder */
        /* altijd minstens MIN lang rollen (zo lang als vroeger), daarna is alles willekeurig */
        const MIN = 3800;
        const kind = Math.random(), done = () => later(final, R(90, 220));
        /* volgende stap na het einde van de beweging; met een vangnet als transitionend nooit komt (WebView gepauzeerd, beweging afgebroken) */
        const end = (fn, ms) => {
          let gone = false;
          const h = e => { if (e.target === strip && e.propertyName === 'transform' && !strip._phaseA) run(); };
          const run = () => { if (gone) return; gone = true; strip.removeEventListener('transitionend', h); if (stage === 1) fn(); };
          strip.addEventListener('transitionend', h);
          later(run, ms + 400);
        };
        const step1 = at(0) - at(1); /* één cijfer verder (de strook schuift naar rechts) */
        /* niet meteen op volle snelheid: eerst ~0,9 s optrekken, dan met precies die snelheid verder in de uitloop.
           tail = de tweede helft van de uitloop-curve (hoe lang en zacht hij uitloopt) */
        const spin = (x, ms, tail) => {
          const x0 = at(N), D = x - x0, A = 900;
          const dA = 3 * D * A / (2 * ms + 3 * A); /* eindsnelheid optrekken (2·dA/A) = beginsnelheid uitloop (3·rest/ms) */
          /* transitionend van het optrekken telt niet; pas na het starten van de uitloop (een beeldje later) mag hij meetellen */
          strip._phaseA = true;
          go(x0 + dA, A, 'cubic-bezier(.33, 0, .67, .33)'); /* gelijkmatig sneller (t²) */
          later(() => { if (stage === 1) go(x, ms, `cubic-bezier(.2, .6, ${tail})`); requestAnimationFrame(() => requestAnimationFrame(() => { strip._phaseA = false; })); }, A);
          return A + ms;
        };
        if (kind < 0.3) {
          /* zacht doorglijden: lange, rustige uitloop */
          end(done, spin(at(1), Math.round(R(MIN, MIN + 1600)), `${R(.06, .12).toFixed(2)}, 1`));
        } else if (kind < 0.5) {
          /* abrupt: blijft lang vaart houden en staat dan ineens stil */
          end(done, spin(at(1), Math.round(R(MIN, MIN + 700)), `${R(.4, .55).toFixed(2)}, 1`));
        } else if (kind < 0.7) {
          /* net iets te ver, en dan terugveren naar het echte cijfer */
          end(() => end(done, go(at(1), Math.round(R(380, 620)), 'cubic-bezier(.4, 0, .2, 1)')),
            spin(at(1) + step1 * R(.18, .4), Math.round(R(MIN, MIN + 900)), '.12, 1'));
        } else {
          /* bijna stil vóór het midden op het buurcijfer, kruipt nog heel even... en klikt dan toch door naar het echte cijfer */
          const near = at(1) - step1 * R(.65, .88);
          end(() => end(() => end(done, go(at(1), Math.round(R(320, 480)), 'cubic-bezier(.25, .9, .3, 1.15)')),
              go(near + step1 * R(.03, .08), Math.round(R(350, 950)), 'linear')),
            spin(near, Math.round(R(MIN, MIN + 900)), '.1, 1'));
        }
        /* tikje bij elk cijfer dat het midden passeert */
        const mids = spans.map((_, k) => at(k));
        let last = null;
        const tick = () => {
          if (stage !== 1) return;
          const x = new DOMMatrix(getComputedStyle(strip).transform).m41;
          let idx = 0;
          for (let k = 1; k < mids.length; k++) if (Math.abs(mids[k] - x) < Math.abs(mids[idx] - x)) idx = k;
          if (idx !== last) { if (last != null) SND.tick(); last = idx; }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
      function finishNow() {
        timers.forEach(t => { clearTimeout(t); clearInterval(t); });
        ov.querySelector('.ub-pills').innerHTML = PILLS.map(([t]) => `<span class="ub-pill">${esc(t)}</span>`).join('');
        final();
      }
      function next() {
        if (stage === 3) return;
        stage = 3;
        /* vervagen; de app gaat meteen verder (het scherm eronder is al klaar) */
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) ov.remove();
        else { ov.classList.add('ov-out'); setTimeout(() => ov.remove(), 240); }
        resolve('done');
      }
      function final() {
        if (stage >= 2) return;
        stage = 2;
        const n = ov.querySelector('.ub-n'), card = ov.querySelector('.ub-card');
        const col = tier === 'gold' ? 'var(--gold)' : tier === 'fail' ? 'var(--red)' : tier === 'neutral' ? 'var(--accent-text)' : 'var(--good)';
        /* 5,5 en hoger: ringen achter de kaart; 7,5 en hoger ook glans en de tekst letter voor letter. Onvoldoende: alleen
           rand en gloed */
        const big = tier === 'gold' || tier === 'goed';
        const word = tier === 'gold' ? 'TOPCIJFER!' : tier === 'goed' ? 'GOED GEDAAN' : tier === 'fail' ? 'ONVOLDOENDE' : tier === 'neutral' ? 'GEOPEND' : 'VOLDOENDE';
        /* het cijfer staat stil in het midden: gewoon blijven staan (geen stempel meer) */
        n.textContent = dec(g.val);
        n.className = 'ub-n';
        n.style.color = col;
        ov.querySelector('.ub-lbl').innerHTML = big
          ? `<b style="color:${col}" aria-label="${word}">${[...word].map((ch, i) => `<span class="ub-ltr" aria-hidden="true" style="animation-delay:${(.4 + i * .05).toFixed(2)}s">${ch === ' ' ? '&nbsp;' : ch}</span>`).join('')}</b>`
          : `<b class="ub-lblin" style="color:${col}">${word}</b>`;
        /* alles loopt met CSS-vertragingen: doortikken (finishNow) wist de timers, en bij het sluiten
           worden de animaties gewoon stilgezet */
        card.style.setProperty('--uc', col);
        card.classList.add('won');

        if (tier === 'gold') card.classList.add('top');
        /* eerst alleen het cijfer; de rand en de ringen een beeldje later (alles in één keer gaf
           een hapering precies op het moment dat het cijfer stilstaat) */
        requestAnimationFrame(() => {
        if (!ov.isConnected) return;
        const w = card.offsetWidth, h = card.offsetHeight, r = 22, o = 1.25, m = w / 2, ra = r - o;
        const half = sw => `M${m},${o} H${sw ? r : w - r} A${ra},${ra} 0 0 ${sw ? 0 : 1} ${sw ? o : w - o},${r} V${h - r} A${ra},${ra} 0 0 ${sw ? 0 : 1} ${sw ? r : w - r},${h - o} H${m}`;
        card.insertAdjacentHTML('beforeend', `<svg class="ub-edge" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path pathLength="1" d="${half(0)}"/><path pathLength="1" d="${half(1)}"/></svg>`
          + (big ? '<i class="ub-shine"></i>' : '') + (tier === 'gold' ? '<i class="ub-holo"></i>' : ''));
        const oR = ov.getBoundingClientRect(), cR = card.getBoundingClientRect();
        /* de ringen vanuit het midden van de kaart, zodat ze aan alle kanten even ver uitkomen */
        const kx = cR.left - oR.left + cR.width / 2, ky = cR.top - oR.top + cR.height / 2;
        let fx = '';
        if (tier !== 'fail' && tier !== 'neutral') for (let i = 0; i < (tier === 'gold' ? 3 : 2); i++) fx += `<i class="ub-ring" style="color:${col};left:${kx.toFixed(1)}px;top:${ky.toFixed(1)}px;animation-delay:${(.3 + i * .16).toFixed(2)}s"></i>`;
        ov.insertAdjacentHTML('beforeend', fx);
        });
        /* geen geluid bij het onthullen; bij een onvoldoende alleen even trillen */
        if (tier === 'fail') buzz(400);
        if (opts.onReveal) opts.onReveal();
        /* de knop "Verder" pas als alles uitgespeeld is (ringen, rand en tekst: ongeveer 1,6 s), niet er al doorheen */
        const b = ov.querySelector('.ub-next');
        b.onclick = e => { e.stopPropagation(); next(); };
        const showNext = () => { if (!b.hidden) return; b.hidden = false; b.classList.add('show'); };
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        /* SO-blok: pas als alles uitgespeeld is, en dan rustig openschuiven (de kaart schuift soepel mee omhoog) */
        const showBlok = () => {
          const html = blokBox();
          if (!html || !ov.isConnected || ov.querySelector('.ub-blok')) return;
          card.insertAdjacentHTML('afterend', html);
          const nb = card.nextElementSibling;
          nb.style.setProperty('--uc', col);
          nb.removeAttribute('aria-hidden');
          if (still) return;
          const hgt = nb.offsetHeight, ease = ' .45s cubic-bezier(.2, .8, .2, 1)';
          /* ook de binnenruimte van 0 af (anders stond er meteen een randje van ruim 20 px) */
          Object.assign(nb.style, { height: '0px', paddingTop: '0px', paddingBottom: '0px', marginTop: '-14px', opacity: '0', overflow: 'hidden' });
          void nb.offsetHeight;
          nb.style.transition = ['height', 'padding-top', 'padding-bottom', 'margin-top'].map(x => x + ease).join(', ') + ', opacity .35s ease .12s';
          Object.assign(nb.style, { height: hgt + 'px', paddingTop: '', paddingBottom: '', marginTop: '0px', opacity: '1' });
          later(() => { nb.style.height = ''; nb.style.overflow = ''; nb.style.transition = ''; }, 500);
        };
        /* het blok pas na de laatste ring (die is rond 1,6 s klaar), anders schuift de kaart onder de ringen weg.
           Tikken of terug vóór die tijd: eerst meteen het blok en Verder laten zien, de volgende tik gaat verder */
        const rest = [];
        const at2 = (fn, ms) => rest.push(setTimeout(() => { rest.length = 0; fn(); }, ms));
        ov._rest = () => { rest.forEach(clearTimeout); rest.length = 0; ov._rest = null; showBlok(); showNext(); };
        if (still) ov._rest();
        else if (g.blok) { at2(() => { showBlok(); at2(() => { ov._rest = null; showNext(); }, 500); }, 1700); }
        else at2(() => { ov._rest = null; showNext(); }, 1700);
      }
    });
  }


  async function openQueue(list) {
    /* een cijfer dat net is veranderd of weg is (bijv. na vernieuwen) overslaan, anders blijft Cijfers vastzitten */
    list = (list || []).filter(Boolean);
    S.packBusy = true;
    let skipped = false;
    try {
      for (let i = 0; i < list.length && !skipped; i++) {
        const g = list[i];
        await unbox(g, {
          label: list.length > 1 ? `Cijfer ${i + 1} van ${list.length}` : '',
          onReveal: () => markSeen(g),
          onSkip: list.length > 1 ? () => { skipped = true; list.forEach(markSeen); } : null
        });
        markSeen(g);
        updateNav();
      }
    } finally {
      S.packBusy = false;
    }
    if (S.tab === 'cijfers') renderGrades();
  }

  /* ---------- tab: cijfers ---------- */
  const calcEntry = () => `<button class="calc-entry" data-a="calc"><span><b>Wat moet ik halen?</b><span>Reken uit welk cijfer je nodig hebt voor een 5,5 of hoger</span></span><span class="go">›</span></button>`;
  /* de cijferbolletjes van een vak. Een SO-blok is één bolletje met het blokcijfer (dat telt mee) en een ›. Tik je erop,
     dan schuift het open en staan de losse SO's ernaast; de andere cijfers schuiven op. old: eerder leerjaar (niks nieuw) */
  S.sobOpen = S.sobOpen || new Set();
  function gradeChips(gs, old) {
    const fresh = g => !old && store.init && isNew(g);
    const chip = g => fresh(g)
      ? `<button class="chip locked" data-new="${esc(g.id)}" aria-label="Nieuw cijfer, tik om te openen"><span class="blur">${esc(dec(g.val))}</span></button>`
      : `<button class="chip gc${g.dev ? ' dev' : ''}" data-id="${esc(g.id)}">${esc(dec(g.val))}${g.weging && g.weging !== '1' && !g.blok ? `<small>${esc(g.weging)}x</small>` : ''}</button>`;
    const out = [], done = new Set();
    gs.forEach(g => {
      if (!g.blok) { out.push(chip(g)); return; }
      const b = g.blok;
      if (done.has(b.key)) return;
      done.add(b.key);
      const deel = gs.filter(x => x.blok && x.blok.key === b.key);
      /* nog een nieuw SO dicht: blok open, en het blokcijfer nog niet laten zien (dat zou het verraden) */
      const hide = deel.some(fresh), open = hide || S.sobOpen.has(b.key);
      out.push(`<span class="sob${open ? ' open' : ''}" data-sob="${esc(b.key)}"><button class="chip gc sobtn" aria-expanded="${open}" aria-label="${esc(b.oms)}${hide ? '' : ' ' + esc(dec(b.val))}, telt ${esc(b.w)}× mee. Tik voor de losse cijfers">${hide ? '<span class="blur">SO</span>' : esc(dec(b.val))}${b.w !== '1' ? `<small>${esc(b.w)}x</small>` : ''}<i class="chev" aria-hidden="true">›</i></button><span class="sosubs"><span class="sosubs-in">${deel.map(chip).join('')}</span></span></span>`);
    });
    return out.join('');
  }
  /* SO-blok open/dicht (blijft onthouden zolang de app open is) */
  function bindSob(root) {
    root.querySelectorAll('.sob > .sobtn').forEach(b => {
      b.onclick = () => {
        const s = b.parentElement, open = !s.classList.contains('open');
        s.classList.toggle('open', open);
        b.setAttribute('aria-expanded', open);
        if (open) S.sobOpen.add(s.dataset.sob); else S.sobOpen.delete(s.dataset.sob);
        buzz(6);
      };
    });
  }
  /* cijfers van eerdere leerjaren: pas ophalen als je een jaar kiest. Bovenin kies je het jaar (tot 5 jaar terug),
     daaronder de periode. Alleen in het geheugen zolang de app open is */
  S.oldYears = S.oldYears || {};
  function earlierYears(prevUrl) {
    if (DEMO) return [0, 1, 2].map(k => ({ url: 'demo:' + (2025 - k), label: (2025 - k) + ' - ' + (2026 - k) }));
    if (!prevUrl) return [];
    const u = new URL(prevUrl, location.origin), m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(u.searchParams.get('startdate') || '');
    if (!m) return [{ url: prevUrl, label: 'Vorig jaar' }];
    const out = [];
    for (let k = 0; k < 5; k++) {
      const y = +m[3] - k, sy = +m[2] >= 8 ? y : y - 1; /* vanaf augustus hoort de datum bij het nieuwe schooljaar */
      u.searchParams.set('startdate', m[1] + '-' + m[2] + '-' + y);
      out.push({ url: u.pathname + u.search, label: sy + ' - ' + (sy + 1) });
    }
    return out;
  }
  function openOldYear(prevUrl) {
    const years = earlierYears(prevUrl);
    if (!years.length) return;
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = '<div class="sheet oldyear"></div>';
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    app.appendChild(m);
    const sheet = m.querySelector('.sheet');
    let yi = 0, p = null;
    const yearSeg = () => `<h3>Eerdere jaren</h3><div class="seg oy-years">${years.map((y, i) => `<button class="${i === yi ? 'on' : ''}" data-oy="${i}">${esc(y.label)}</button>`).join('')}</div>`;
    const bindYears = () => sheet.querySelectorAll('[data-oy]').forEach(b => { b.onclick = () => { if (+b.dataset.oy !== yi) { yi = +b.dataset.oy; p = null; show(); } }; });
    const close = '<button class="btn" data-a="close">Sluiten</button>';
    async function show() {
      const y = years[yi];
      let data = S.oldYears[y.url];
      if (!data) {
        sheet.innerHTML = `${yearSeg()}<div class="spinner" style="margin:14px auto 4px"></div><p class="small muted" style="text-align:center">Cijfers van ${esc(y.label)} ophalen…</p>${close}`;
        bindYears();
        try { data = await loadOldYear(y.url); if (data.subjects.length) S.oldYears[y.url] = data; /* leeg: niet onthouden, later opnieuw proberen */ }
        catch (e) {
          if (!m.isConnected || years[yi] !== y) return;
          sheet.innerHTML = `${yearSeg()}${errBox(e.message === 'login' ? 'Je bent uitgelogd bij school. Log opnieuw in om oudere cijfers te zien.' : e)}${close}`;
          bindYears();
          return;
        }
        if (!m.isConnected || years[yi] !== y) return;
      }
      if (!data.subjects.length) {
        sheet.innerHTML = `${yearSeg()}<p class="small muted">Geen cijfers in ${esc(y.label)}. Toen zat je waarschijnlijk nog niet op deze school.</p>${close}`;
        bindYears();
        return;
      }
      const pL = x => x === data.last && data.periods.length > 2 ? 'Eind' : 'Periode ' + x;
      /* openen op Eind (het overzicht van dat jaar), of anders op de eerste periode met cijfers */
      const has = x => data.subjects.some(s => { const q = s.periods[x] || {}; return q.gem || q.rapport; }) || data.grades.some(g => g.p === x);
      if (!p || data.periods.indexOf(p) < 0) p = data.periods.length > 2 && has(data.last) ? data.last : data.periods.find(has) || data.periods[0];
      const subs = data.subjects.map(s => ({ s, per: s.periods[p] || {}, gs: data.grades.filter(g => g.p === p && g.afk === s.afk) })).filter(x => x.gs.length || x.per.gem || x.per.rapport);
      sheet.innerHTML = `${yearSeg()}
        <div class="seg">${data.periods.map(x => `<button class="${x === p ? 'on' : ''}" data-op="${esc(x)}">${esc(pL(x))}</button>`).join('')}</div>
        ${subs.map(({ s, per, gs }) => `<div class="oy-vak"><div class="vak-h"><div class="em">${emoji(s.afk)}</div>
          <div class="nm"><b>${esc(s.name)}</b><span>${per.gem ? 'Gemiddeld ' + esc(dec(per.gem)) : 'Geen gemiddelde'}</span></div>
          ${per.rapport ? `<div class="rap"><div class="badge gc">${esc(dec(per.rapport))}</div><span>Rapport</span></div>` : ''}</div>
          ${gs.length ? `<div class="chips">${gradeChips(gs, true)}</div>` : ''}</div>`).join('') || '<p class="small muted">Geen cijfers in deze periode.</p>'}
        ${close}`;
      bindYears();
      sheet.querySelectorAll('[data-op]').forEach(b => { b.onclick = () => { p = b.dataset.op; show(); }; });
      sheet.querySelectorAll('.chip[data-id]').forEach(b => { b.onclick = () => showModal(data.grades.find(g => g.id === b.dataset.id)); });
      bindSob(sheet);
    }
    show();
  }
  /* het derde vakje bovenaan Cijfers: steeds een ander feitje (beste cijfer, hoogste gemiddelde, voldoendes…).
     Elke keer dat je de app opent een volgende, en daarna elke 10 minuten. Nog niet geopende cijfers tellen niet mee
     (anders verraadt het vakje ze) */
  const FACT_MS = 10 * 60 * 1000;
  /* letter in plaats van cijfer: true = voldoende (V, RV, G, ZG), false = onvoldoende (O, ZO), null = onbekend */
  const letterPass = v => { const s = String(v || '').trim().toLowerCase(); return /^(v|rv|g|zg|gd|voldoende|voldaan|goed)$/.test(s) ? true : /^(o|zo|ov|onvoldoende|niet voldaan)$/.test(s) ? false : null; };
  function gradeFacts(p, nums) {
    const data = S.grades, F = [];
    const nm = afk => { const s = data.subjects.find(x => x.afk === afk); return s ? s.name : afk.toUpperCase(); };
    const A = afk => esc(afk.toUpperCase());
    /* per vak en periode: een nog niet geopend cijfer verandert het gemiddelde, dus dat gemiddelde niet gebruiken */
    const hidden = new Set(store.init ? allGrades().filter(isNew).map(g => g.afk + '|' + g.p) : []);
    const gemOf = (s, x) => hidden.has(s.afk + '|' + x) ? null : toNum((s.periods[x] || {}).gem);
    if (nums.length) {
      const b = nums.reduce((a, c) => c.num > a.num ? c : a);
      F.push({ k: 'best', v: esc(dec(b.val)), l: A(b.afk) + ' · beste', t: 'Je beste cijfer, bij ' + esc(nm(b.afk)) });
    }
    const gems = data.subjects.map(s => ({ s, g: gemOf(s, p) })).filter(x => x.g != null);
    if (gems.length > 1) {
      const t = gems.reduce((a, c) => c.g > a.g ? c : a);
      F.push({ k: 'topgem', v: esc(dec(t.g.toFixed(1))), l: A(t.s.afk) + ' · beste gem.', t: 'Je beste gemiddelde, bij ' + esc(nm(t.s.afk)) });
    }
    /* voldoendes: elk los cijfer (ook elke losse SO; het SO-blok zelf is geen gehaald cijfer en telt niet). Een V(oldaan),
       G(oed) en dergelijke telt als voldoende, een O(nvoldoende) als onvoldoende */
    const lets = allGrades().filter(g => g.p === p && g.num == null && letterPass(g.val) != null && !(store.init && isNew(g)));
    const tot = nums.length + lets.length;
    if (tot > 1) {
      const ok = nums.filter(g => g.num >= 5.5).length + lets.filter(g => letterPass(g.val)).length;
      F.push({ k: 'vold', v: ok + '/' + tot, l: 'voldoendes', t: lets.length ? 'Cijfers van 5,5 of hoger (een V telt als voldoende)' : 'Cijfers van 5,5 of hoger' });
    }
    const eight = nums.filter(g => g.num >= 8).length;
    if (eight) F.push({ k: 'eight', v: String(eight), l: eight === 1 ? 'keer 8+' : 'keer 8 of hoger', t: 'Zoveel keer haalde je een 8 of hoger' });
    const per = {};
    nums.forEach(g => { per[g.afk] = (per[g.afk] || 0) + 1; });
    const most = Object.keys(per).sort((a, b) => per[b] - per[a])[0];
    if (most && per[most] > 1) F.push({ k: 'most', v: String(per[most]), l: 'cijfers bij ' + A(most), t: 'Bij ' + esc(nm(most)) + ' heb je de meeste cijfers' });
    /* gestegen: welk gemiddelde ging het meest omhoog sinds de vorige periode (niet bij Eind) */
    const i = data.periods.indexOf(p);
    if (i > 0 && !(p === data.last && data.periods.length > 2)) {
      const q = data.periods[i - 1];
      const up = data.subjects.map(s => ({ s, d: gemOf(s, p) != null && gemOf(s, q) != null ? gemOf(s, p) - gemOf(s, q) : null })).filter(x => x.d != null && x.d >= 0.1);
      if (up.length) { const u = up.reduce((a, c) => c.d > a.d ? c : a); F.push({ k: 'up', v: '+' + esc(dec(u.d.toFixed(1))), l: A(u.s.afk) + ' · gestegen', t: esc(nm(u.s.afk)) + ' ging het meest omhoog sinds periode ' + esc(q) }); }
    }
    return F;
  }
  /* welk feitje nu: bij elke start van de app één verder, daarna elke 10 minuten; zelf gekozen (in de lijst) tot de volgende wissel */
  function factSlot() {
    if (S.factT0 == null) { S.factT0 = Date.now(); S.factBase = (+ls.get('cp:factIdx', 0) || 0) + 1; ls.set('cp:factIdx', S.factBase); }
    return S.factBase + Math.floor((Date.now() - S.factT0) / FACT_MS);
  }
  function currentFact(F) {
    if (!F.length) return null;
    const slot = factSlot();
    if (S.factPick && S.factPick.slot === slot) { const f = F.find(x => x.k === S.factPick.k); if (f) return f; }
    return F[slot % F.length];
  }
  const factInner = f => f ? `<b>${f.v}</b><span>${f.l}</span><i class="chev" aria-hidden="true">›</i>` : `<b>–</b><span>Beste</span>`;
  /* de tekst onder het getal op één regel houden: zo nodig de letters stapje voor stapje kleiner maken (niet kleiner dan 10px) */
  function fitFact(el) {
    const s = el && el.querySelector('span');
    if (!s) return;
    s.style.fontSize = '';
    let f = parseFloat(getComputedStyle(s).fontSize);
    while (s.scrollWidth > s.clientWidth + 1 && f > 10) { f -= .5; s.style.fontSize = f + 'px'; }
  }
  /* het vakje vervangen met een korte animatie (zonder de hele pagina opnieuw te tekenen) */
  function swapFact(f) {
    const el = main.querySelector('[data-a=facts]');
    if (!el || !f || el.dataset.k === f.k) return;
    el.dataset.k = f.k; S.factLastK = f.k;
    el.innerHTML = factInner(f);
    fitFact(el);
    el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
    main.querySelectorAll('.fact-row').forEach(r => r.classList.toggle('on', r.dataset.fk === f.k));
  }
  setInterval(() => { if (S.tab === 'cijfers' && S.factList && !document.hidden) swapFact(currentFact(S.factList)); }, 20000);
  /* de app weer openen vanuit de achtergrond (langer dan een minuut weg) telt ook als "opnieuw openen": volgend feitje */
  let factAway = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { factAway = Date.now(); return; }
    if (factAway && Date.now() - factAway > 60000 && S.factT0 != null) {
      S.factBase++; ls.set('cp:factIdx', S.factBase);
      if (S.tab === 'cijfers' && S.factList) swapFact(currentFact(S.factList));
    }
    factAway = 0;
  });
  /* onderaan Cijfers: een smalle knop naar het PTO (alle toetsen van het jaar per vak) op de schoolsite, in de browser.
     Daar ben je niet ingelogd, dus eerst inloggen met je schoolaccount */
  const ptoLink = () => `<button class="card-box pto-link" data-a="ptosite"><span class="fold-t"><b>Check hier je toetsen (PTO)</b><small>Alle toetsen van dit jaar per vak, op de schoolwebsite. Daar log je eerst nog in.</small></span><i class="chev" aria-hidden="true">›</i></button>`;
  function openPtoSite() {
    toast('Log in de browser in met je schoolaccount');
    if (Native && Native.open) Native.open('https://' + HOST + P_PTO);
  }
  /* onderaan Cijfers: al je cijfers van één periode (met het rapport- of eindcijfer) als één plaatje, in de kleuren van je
     thema. Je kiest de periode; opslaan in je foto's of meteen delen (WhatsApp enzovoort). Het plaatje wordt op een canvas
     getekend, dus wat je ziet is precies wat er wordt opgeslagen. Nog niet geopende cijfers staan er niet op (en dan ook
     geen gemiddelde of rapport van dat vak, want dat verraadt ze) */
  const shotLink = () => `<button class="card-box pto-link" data-a="shot"><span class="fold-t"><b>Overzicht als plaatje</b><small>Alle cijfers van een periode in één plaatje, om op te slaan of door te sturen.</small></span><i class="chev" aria-hidden="true">›</i></button>`;
  function shotData(p) {
    const data = S.grades, isEind = p === data.last && data.periods.length > 2;
    const hidden = g => store.init && isNew(g);
    const realPs = isEind ? data.periods.slice(0, -1) : [];
    let skipped = 0;
    const rows = [];
    data.subjects.forEach(s => {
      const all = allGrades().filter(g => g.p === p && g.afk === s.afk);
      const gs = all.filter(g => !hidden(g));
      skipped += all.length - gs.length;
      const secret = all.length !== gs.length || (isEind && allGrades().some(g => g.afk === s.afk && hidden(g)));
      const per = s.periods[p] || {};
      const ps = realPs.map(x => { const q = s.periods[x] || {}; return q.gem || q.rapport || null; }); /* niet afgerond: het gemiddelde van die periode */
      if (!all.length && !per.gem && !per.rapport && !ps.some(v => v)) return;
      const avg = per.gem ? dec(per.gem) : ownAvg(gs) != null ? dec(ownAvg(gs).toFixed(1)) : null;
      rows.push({ name: s.name, gs, rap: secret || !per.rapport ? null : dec(per.rapport), avg: secret ? null : avg, ps: ps.map(v => secret || !v ? null : dec(v)), secret });
    });
    const raps = rows.map(r => toNum(r.rap)).filter(n => n != null);
    const mean = raps.length ? dec((raps.reduce((a, b) => a + b, 0) / raps.length).toFixed(1)) : null;
    return { p, isEind, realPs, rows, skipped, mean, meanLabel: isEind ? 'Gem. eindcijfer' : 'Gem. rapport',
      title: isEind ? 'Eindcijfers' : 'Cijfers periode ' + p, sub: 'Leerjaar ' + data.year + ' · ' + new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }) };
  }
  /* kleuren van het thema als rgb (een probe-element rekent var() en color-mix() om naar iets wat een canvas snapt) */
  function themeColors() {
    const pr = document.createElement('span');
    pr.style.display = 'none';
    app.appendChild(pr);
    const c = v => { pr.style.color = ''; pr.style.color = `var(${v})`; return getComputedStyle(pr).color; };
    const out = { bg: c('--bg'), surface: c('--surface'), surface2: c('--surface2'), line: c('--line'), fg: c('--fg'), fg2: c('--fg2'), muted: c('--muted'), accent: c('--accent'), accentText: c('--accent-text') };
    const cs = getComputedStyle(app);
    out.fd = cs.getPropertyValue('--f-display').trim() || 'sans-serif';
    out.fb = cs.getPropertyValue('--f-body').trim() || 'sans-serif';
    out.fm = cs.getPropertyValue('--f-mono').trim() || 'monospace';
    pr.remove();
    return out;
  }
  /* een smalle tabel, zoals het rapportoverzicht van school: per vak één rij met het gemiddelde en het rapportcijfer.
     Met cijfers: de losse cijfers klein eronder. Eind: per vak de periodes, het gemiddelde en het eindcijfer op één rij */
  function drawShot(d, withGrades) {
    const T = themeColors(), W = 380, P = 14, IN = 16;
    let K = 3;
    const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    const font = (w, px, f) => `${w} ${px}px ${f}`;
    const tw = (t, f) => { ctx.font = f; return ctx.measureText(t).width; };
    const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
    const fit = (t, f, max) => { if (tw(t, f) <= max) return t; while (t.length > 1 && tw(t + '…', f) > max) t = t.slice(0, -1); return t + '…'; };
    const L = P + IN, R = W - P - IN;
    /* kolommen van rechts naar links: rapport/eind, gemiddeld, (bij Eind) de periodes */
    const CW = d.isEind ? 38 : 44, CG = d.isEind ? 4 : 6;
    const cols = [{ k: 'main', label: d.isEind ? 'Eind' : 'Rapport' }, { k: 'avg', label: 'Gem.' }];
    if (d.isEind) d.realPs.slice().reverse().forEach((x, i) => cols.push({ k: 'p' + (d.realPs.length - 1 - i), label: 'P' + x }));
    cols.forEach((c, i) => { c.x = R - CW - i * (CW + CG); });
    const nameMax = cols[cols.length - 1].x - 8 - L;
    const RH = 30, PH = 22;
    const fChip = font(700, 12, T.fd), fW8 = font(600, 9, T.fm), CH = 20, GAP = 4;
    const ops = [];
    let y = P + IN;
    ops.push({ k: 'title', y }); y += 26;
    ops.push({ k: 'sub', y }); y += 24;
    ops.push({ k: 'head', y }); y += 18;
    d.rows.forEach((r, i) => {
      const o = { k: 'row', y, r, i, chips: [] };
      ops.push(o); y += RH;
      if (withGrades && !d.isEind && r.gs.length) {
        let x = 0;
        r.gs.forEach(g => {
          const t = dec(g.val), w8 = g.weging && g.weging !== '1' && !g.blok ? g.weging + 'x' : '';
          const w = Math.max(28, tw(t, fChip) + (w8 ? tw(w8, fW8) + 3 : 0) + 12);
          if (x && x + w > R - L) { x = 0; y += CH + GAP; }
          o.chips.push({ x, y, w, t, w8 }); x += w + GAP;
        });
        y += CH + 6;
      }
      o.h = y - o.y;
    });
    if (!d.rows.length) { ops.push({ k: 'empty', y }); y += 30; }
    y += 6;
    ops.push({ k: 'foot', y }); y += 16;
    if (d.rows.some(r => r.secret)) { ops.push({ k: 'skip', y }); y += 16; }
    const H = y + IN - 4 + P;
    /* niet groter dan een browser aankan (iPhone: ±16 miljoen pixels, max ±16000 hoog), anders wordt het plaatje leeg */
    K = Math.max(1, Math.min(3, Math.sqrt(15e6 / (W * H)), 15000 / H));
    cv.width = W * K; cv.height = Math.ceil(H * K);
    ctx.scale(K, K);
    ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);
    rr(P, P, W - 2 * P, H - 2 * P, 20); ctx.fillStyle = T.surface; ctx.fill(); ctx.strokeStyle = T.line; ctx.lineWidth = 1; ctx.stroke();
    const text = (t, x, yy, f, col, align) => { ctx.font = f; ctx.fillStyle = col; ctx.textAlign = align || 'left'; ctx.fillText(t, x, yy); };
    const pill = (v, x, yy, strong, secret) => {
      if (secret) { rr(x, yy, CW, PH, 7); ctx.setLineDash([3, 3]); ctx.strokeStyle = T.muted; ctx.stroke(); ctx.setLineDash([]); text('?', x + CW / 2, yy + 15.5, font(800, 13, T.fd), T.muted, 'center'); return; }
      if (v == null) { text('–', x + CW / 2, yy + 15, font(600, 13, T.fb), T.muted, 'center'); return; }
      rr(x, yy, CW, PH, 7);
      if (strong) { ctx.fillStyle = T.fg; ctx.fill(); text(v, x + CW / 2, yy + 15.5, font(800, 13, T.fd), T.surface, 'center'); }
      else { ctx.fillStyle = T.surface2; ctx.fill(); ctx.strokeStyle = T.line; ctx.stroke(); text(v, x + CW / 2, yy + 15.5, font(600, 13, T.fb), T.fg, 'center'); }
    };
    ops.forEach(o => {
      if (o.k === 'title') text(d.title, L, o.y + 19, font(700, 21, T.fd), T.fg);
      else if (o.k === 'sub') text(d.sub, L, o.y + 11, font(500, 12, T.fb), T.muted);
      else if (o.k === 'head') {
        text('Vak', L, o.y + 9, font(600, 9, T.fm), T.muted);
        cols.forEach(c => text(c.label.toUpperCase(), c.x + CW / 2, o.y + 9, font(600, 9, T.fm), T.muted, 'center'));
      } else if (o.k === 'row') {
        const r = o.r, top = o.y;
        if (o.i % 2 === 0) { ctx.fillStyle = T.surface2; ctx.globalAlpha = .45; rr(L - 8, top, R - L + 16, o.h, 8); ctx.fill(); ctx.globalAlpha = 1; }
        const fN = font(600, d.isEind ? 13 : 14, T.fb);
        text(fit(r.name, fN, nameMax), L, top + 19.5, fN, T.fg);
        const py = top + (RH - PH) / 2;
        cols.forEach(c => {
          if (c.k === 'main') pill(r.rap, c.x, py, true, r.secret);
          else if (c.k === 'avg') pill(r.avg, c.x, py, false, r.secret);
          else pill(r.ps[+c.k.slice(1)], c.x, py, false, r.secret);
        });
        o.chips.forEach(c => {
          rr(L + c.x, c.y, c.w, CH, 6); ctx.strokeStyle = T.line; ctx.stroke();
          const tW = tw(c.t, fChip), wW = c.w8 ? tw(c.w8, fW8) + 3 : 0, sx = L + c.x + (c.w - tW - wW) / 2;
          text(c.t, sx, c.y + 14, fChip, T.fg2);
          if (c.w8) text(c.w8, sx + tW + 3, c.y + 14, fW8, T.muted);
        });
      } else if (o.k === 'empty') text('Nog geen cijfers in deze periode.', L, o.y + 16, font(500, 14, T.fb), T.muted);
      else if (o.k === 'foot') {
        const n = d.rows.reduce((a, r) => a + r.gs.length, 0);
        const lt = [d.mean ? d.meanLabel + ' ' + d.mean : '', !d.isEind ? n + (n === 1 ? ' cijfer' : ' cijfers') : ''].filter(Boolean).join(' · ');
        text(lt, L, o.y + 11, font(600, 12, T.fb), T.fg2);
        ctx.fillStyle = T.accent; ctx.beginPath(); ctx.arc(R - tw('C.R.H', font(700, 12, T.fd)) - 9, o.y + 7, 3.5, 0, 7); ctx.fill();
        text('C.R.H', R, o.y + 11, font(700, 12, T.fd), T.fg, 'right');
      } else if (o.k === 'skip') text('? = er is een nieuw cijfer dat nog niet is geopend', L, o.y + 11, font(500, 11, T.fb), T.muted);
    });
    return cv;
  }
  async function openShot(startP) {
    const data = S.grades;
    if (!data) return;
    try { await document.fonts.ready; } catch (e) {}
    const pL = x => x === data.last && data.periods.length > 2 ? 'Eind' : 'Periode ' + x;
    let p = [startP, S.ovPeriod].find(x => x && data.periods.indexOf(x) >= 0) || data.current;
    let mode = ls.get('cp:shotMode', 'rapport') === 'cijfers' ? 'cijfers' : 'rapport';
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = '<div class="sheet shot"></div>';
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    app.appendChild(m);
    const sheet = m.querySelector('.sheet');
    let url = '', name = '';
    const show = () => {
      const d = shotData(p);
      url = drawShot(d, mode === 'cijfers').toDataURL('image/png');
      if (url.length < 200) url = ''; /* tekenen mislukt (te groot): dan niks opslaan of delen */
      name = 'cijfers-' + (d.isEind ? 'eind' : 'periode-' + p + (mode === 'cijfers' ? '-alles' : '')).replace(/[^a-z0-9-]/gi, '') + '.png';
      sheet.innerHTML = `<h3>Overzicht als plaatje</h3>
        <div class="seg">${data.periods.map(x => `<button class="${x === p ? 'on' : ''}" data-sp="${esc(x)}">${esc(pL(x))}</button>`).join('')}</div>
        ${d.isEind ? '' : `<div class="seg">${[['rapport', 'Alleen rapport'], ['cijfers', 'Met cijfers']].map(([k, l]) => `<button class="${k === mode ? 'on' : ''}" data-sm="${k}">${l}</button>`).join('')}</div>`}
        ${store.init && newGrades().length ? `<div class="shot-new"><span>${newGrades().length === 1 ? '1 nieuw cijfer is nog niet geopend. Dat vak staat' : newGrades().length + ' nieuwe cijfers zijn nog niet geopend. Die vakken staan'} er met een ? op.</span><button class="btn" data-a="shotopen">Nu openen</button></div>` : ''}
        <div class="shot-scroll"><img class="shot-img" alt="${esc(d.title)}" src="${url}"></div>
        <div class="row shot-btns">${Native && Native.saveImage ? '<button class="btn ghost" data-a="save">Opslaan</button>' : ''}<button class="btn" data-a="share">${!(Native && Native.shareImage) ? 'Downloaden' : Native.saveImage ? 'Delen' : 'Opslaan of delen'}</button></div>
        <button class="btn ghost" data-a="close">Sluiten</button>`;
      sheet.querySelectorAll('[data-sp]').forEach(b => { b.onclick = () => { if (b.dataset.sp !== p) { p = b.dataset.sp; buzz(6); show(); } }; });
      const so = sheet.querySelector('[data-a=shotopen]');
      if (so) so.onclick = async () => { const back = p; m.remove(); await openQueue(newGrades()); if (S.grades) openShot(back); };
      sheet.querySelectorAll('[data-sm]').forEach(b => { b.onclick = () => { if (b.dataset.sm !== mode) { mode = b.dataset.sm; ls.set('cp:shotMode', mode); buzz(6); show(); } }; });
      const b64 = () => url.slice(url.indexOf(',') + 1);
      const sv = sheet.querySelector('[data-a=save]');
      if (sv) sv.onclick = () => {
        let r = '';
        if (!url) { toast('Het plaatje is te groot. Kies Alleen rapport'); return; }
        try { r = Native.saveImage(b64(), name, window.__cpImgKey || ''); } catch (e) {}
        if (r === 'ok') { buzz(10); toast('Opgeslagen in je foto\'s'); }
        else if (r === 'share') { toast('Kies "Opslaan" of een app om het plaatje te bewaren'); }
        else toast('Opslaan lukte niet. Probeer het zo nog eens');
      };
      sheet.querySelector('[data-a=share]').onclick = () => {
        if (!url) { toast('Het plaatje is te groot. Kies Alleen rapport'); return; }
        if (Native && Native.shareImage) {
          let r = '';
          try { r = Native.shareImage(b64(), name, window.__cpImgKey || ''); } catch (e) {}
          if (r !== 'ok') toast('Delen lukte niet. Probeer het zo nog eens');
          return;
        }
        const a = document.createElement('a'); a.href = url; a.download = name; app.appendChild(a); a.click(); a.remove();
      };
    };
    show();
  }
  function renderGrades() {
    setHeader('Cijfers');
    const data = S.grades;
    if (!data) {
      const isLogin = S.gradesErr && S.gradesErr.message === 'login';
      const msg = S.gradesErr && !isLogin ? errBox(S.gradesErr) : isLogin && gradesLoginNote() ? gradesLoginNote() : `<div class="center" style="min-height:auto"><div class="spinner"></div><p class="muted">Cijfers ophalen…</p></div>`;
      main.innerHTML = `<div class="pad">${msg}${calcEntry()}</div>`;
      main.querySelector('[data-a=calc]').onclick = openCalc;
      return;
    }
    if (!S.ovPeriod || data.periods.indexOf(S.ovPeriod) < 0) S.ovPeriod = data.current;
    S.ovCur = data.current;
    const p = S.ovPeriod;
    const inP = allGrades().filter(g => g.p === p);
    const gems = data.subjects.map(s => toNum((s.periods[p] || {}).gem)).filter(n => n != null);
    const avg = gems.length ? (gems.reduce((a, b) => a + b, 0) / gems.length).toFixed(1) : '–';
    const nums = inP.filter(g => g.num != null && !(store.init && isNew(g)));
    /* Eind: laten zien van welke periodecijfers het eindcijfer het gemiddelde is (bijv. Periode 1 6,9 en Periode 2 5,8) */
    const isEind = p === data.last && data.periods.length > 2;
    const eindParts = (s, hid) => {
      const ps = data.periods.slice(0, -1).map(x => { const q = s.periods[x] || {}; return { x, v: q.gem || q.rapport }; }).filter(o => o.v);
      return ps.length ? `<div class="eind-ps${hid}">${ps.map(o => `<span>Periode ${esc(o.x)} <b>${esc(dec(o.v))}</b></span>`).join('<i aria-hidden="true">+</i>')}</div>` : '';
    };
    const facts = S.factList = gradeFacts(p, nums), fact = currentFact(facts);
    const factSwap = fact && S.factLastK && S.factLastK !== fact.k;
    S.factLastK = fact ? fact.k : null;
    const pLabel = x => x === data.last && data.periods.length > 2 ? 'Eind' : 'Periode ' + x;
    const withGrades = [], without = [];
    data.subjects.forEach(s => {
      const gs = inP.filter(g => g.afk === s.afk);
      const per = s.periods[p] || {};
      const parts = isEind && data.periods.slice(0, -1).some(x => (s.periods[x] || {}).gem || (s.periods[x] || {}).rapport);
      (gs.length || per.gem || per.rapport || parts ? withGrades : without).push({ s, gs, per });
    });
    main.innerHTML = `<div class="pad">
      ${newBanner()}
      <div class="yearrow"><span class="muted small">Leerjaar ${esc(data.year)}</span>${data.prevUrl || DEMO ? '<button class="linkbtn" data-a="oldyear">‹ Vorige jaren</button>' : ''}</div>
      <div class="seg">${data.periods.map(x => `<button class="${x === p ? 'on' : ''}" data-p="${esc(x)}">${esc(pLabel(x))}</button>`).join('')}</div>
      <div class="swipe-area grades"><div class="stats">
        <div class="stat acc"><b>${dec(avg)}</b><span>Gem. rapport</span></div>
        <div class="stat"><b>${inP.length}</b><span>Cijfers</span></div>
        ${fact ? `<button class="stat fact${factSwap ? ' swap' : ''}${S.factsOpen ? ' open' : ''}" data-a="facts" data-k="${fact.k}" aria-expanded="${!!S.factsOpen}" aria-label="Meer feitjes over je cijfers">${factInner(fact)}</button>` : `<div class="stat">${factInner(null)}</div>`}
      </div>
      ${fact ? `<div class="facts${S.factsOpen ? ' open' : ''}"><div class="facts-in"><div class="facts-box">
        ${facts.map(f => `<button class="fact-row${f.k === fact.k ? ' on' : ''}" data-fk="${f.k}"><span>${f.t}</span><b>${f.v}</b></button>`).join('')}
        <p class="small muted facts-note">Wisselt elke keer dat je de app opent en elke 10 minuten. Tik op een regel om die bovenaan te zetten.</p>
      </div></div></div>` : ''}
      ${calcEntry()}
      ${S.gradesErr ? (S.gradesErr.message === 'login' ? gradesLoginNote() : errBox(S.gradesErr)) : ''}
      ${withGrades.map(({ s, gs, per }) => {
        const rg = per.rapport ? { val: per.rapport, num: toNum(per.rapport) } : null;
        const hid = store.init && gs.some(isNew) ? ' hide-new' : ''; /* gemiddelde en rapport verraden een nog niet geopend cijfer */
        return `<div class="card-box"><div class="vak-h"><div class="em">${emoji(s.afk)}</div>
          <div class="nm"><b>${esc(s.name)}</b><span class="${hid}">${per.gem ? 'Gemiddeld ' + esc(dec(per.gem)) : ownAvg(gs) != null ? 'Gemiddeld ' + dec(ownAvg(gs).toFixed(1)) : 'Nog geen gemiddelde'}</span></div>
          ${rg ? `<div class="rap${hid}"><div class="badge gc">${esc(dec(rg.val))}</div><span>Rapport</span></div>` : ''}</div>
          ${isEind ? eindParts(s, store.init && allGrades().some(g => g.afk === s.afk && isNew(g)) ? ' hide-new' : '') : ''}
          ${gs.length ? `<div class="chips">${gradeChips(gs)}</div>` : ''}
        </div>`;
      }).join('') || emptyHtml('cijfers', 'Nog geen cijfers in deze periode', 'Zodra er een cijfer is, kun je het hier unboxen.')}
      ${without.length ? `<p class="small muted">Nog niks voor: ${without.map(x => esc(x.s.name)).join(', ')}</p>` : ''}
      ${shotLink()}
      ${ptoLink()}
    </div></div>`;
    main.querySelector('[data-a=ptosite]').onclick = openPtoSite;
    main.querySelector('[data-a=shot]').onclick = () => openShot();
    main.querySelectorAll('[data-p]').forEach(b => { b.onclick = () => { S.ovPeriod = b.dataset.p; renderGrades(); }; });
    main.querySelectorAll('.chip[data-id]').forEach(b => { b.onclick = () => showModal(findGrade(b.dataset.id)); });
    main.querySelectorAll('[data-new]').forEach(b => { b.onclick = () => openQueue([findGrade(b.dataset.new)]); });
    bindSob(main);
    /* op het feitjes-vakje tikken: de hele lijst schuift eronder open (en weer dicht) */
    const fb = main.querySelector('[data-a=facts]');
    fitFact(fb);
    if (fb) fb.onclick = () => {
      S.factsOpen = !S.factsOpen;
      fb.classList.toggle('open', S.factsOpen);
      fb.setAttribute('aria-expanded', S.factsOpen);
      main.querySelector('.facts').classList.toggle('open', S.factsOpen);
      buzz(6);
    };
    main.querySelectorAll('[data-fk]').forEach(r => {
      r.onclick = () => { S.factPick = { k: r.dataset.fk, slot: factSlot() }; buzz(6); swapFact(facts.find(f => f.k === r.dataset.fk)); };
    });
    const oy = main.querySelector('[data-a=oldyear]');
    if (oy) oy.onclick = () => openOldYear(data.prevUrl);
    const oa = main.querySelector('[data-a=openall]');
    if (oa) oa.onclick = () => openQueue(newGrades());
    const ia = main.querySelector('[data-a=all]');
    if (ia) ia.onclick = () => { store.init = true; saveStore(); render(); };
    const ini = main.querySelector('[data-a=now]');
    if (ini) ini.onclick = () => { store.init = true; S.grades.grades.forEach(g => { store.seen[g.id] = g.val; }); saveStore(); render(); };
    main.querySelector('[data-a=calc]').onclick = openCalc;
  }
  /* bovenaan Cijfers: nieuwe cijfers openen (of bij de eerste keer: alles unboxen of alleen nieuwe) */
  function newBanner() {
    if (!store.init && S.grades) return `<div class="bn first"><div><b>Welkom${S.grades.student ? ', ' + esc(S.grades.student.split(' ')[0]) : ''}!</b>
      <small>Er staan al ${S.grades.grades.length} cijfers in het portaal. Allemaal unboxen, of alleen nieuwe vanaf nu?</small>
      <div class="row" style="margin-top:10px"><button class="btn" data-a="all">Alles unboxen</button><button class="btn" data-a="now">Alleen nieuwe</button></div></div></div>`;
    const n = newGrades().length;
    if (!n) return '';
    return `<div class="bn"><div><b>${n} ${n === 1 ? 'nieuw cijfer' : 'nieuwe cijfers'}!</b><small>Tik op een wazig cijfer of open ze allemaal.</small></div><button class="btn" data-a="openall">Nu openen</button></div>`;
  }

  /* "wat moet ik halen": voor iedereen, in Cijfers en Meer. Met je cijfers uit het portaal, of zelf ingevuld
     (handig als de cijfers nog niet geladen zijn of als je wilt rekenen met een ander gemiddelde). */
  function calcBody() {
    const data = S.grades;
    const c = S.calc || (S.calc = { p: data ? data.current : '1', afk: null, target: ls.get('cp:calcTarget', 5.5), weight: 1, manual: !data, mAvg: '6,0', mW: '3' });
    /* Eind: het eindcijfer is het gemiddelde van je rapportcijfers per periode, afgerond op een heel getal
       (overgangsnormen van school). Dus rekenen met de rapportcijfers, niet met losse toetsen */
    const eind = !!data && !c.manual && c.p === data.last && data.periods.length > 2;
    const realPs = data ? data.periods.slice(0, -1) : [];
    const rOf = s => realPs.map(x => toNum((s.periods[x] || {}).gem));
    /* alleen vakken met cijfers die meetellen (weging 0 telt niet, anders deel je door nul) */
    const subs = data ? data.subjects.filter(s => eind ? rOf(s).some(v => v != null) : ((s.periods[c.p] || {}).items || []).some(x => x.w > 0)) : [];
    if (!data) c.manual = true;
    if (!subs.some(s => s.afk === c.afk)) c.afk = subs.length ? subs[0].afk : null;
    let W, Sum, info, none = false;
    /* "Mijn cijfers" blijft altijd te kiezen, ook als de gekozen periode nog leeg is (anders kon je niet meer terug) */
    let top = data ? `<div class="seg" style="margin-bottom:10px">${[[false, 'Mijn cijfers'], [true, 'Zelf invullen']].map(([k, l]) => `<button class="${c.manual === k ? 'on' : ''}" data-cm="${k}">${l}</button>`).join('')}</div>` : '';
    if (!c.manual) {
      const pLabel = x => x === data.last && data.periods.length > 2 ? 'Eind' : 'Periode ' + x;
      top += `<div class="calc-row"${subs.length ? '' : ' style="grid-template-columns:1fr"'}><select data-calc="p" aria-label="Periode">${data.periods.map(x => `<option value="${esc(x)}"${x === c.p ? ' selected' : ''}>${esc(pLabel(x))}</option>`).join('')}</select>
        ${subs.length ? `<select data-calc="afk" aria-label="Vak">${subs.map(s => `<option value="${esc(s.afk)}"${s.afk === c.afk ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}</div>`;
    }
    if (eind && subs.length) {
      const s = subs.find(x => x.afk === c.afk), rs = rOf(s), n = realPs.length;
      const known = rs.filter(v => v != null), open = realPs.filter((x, i) => rs[i] == null), sum = known.reduce((a, b) => a + b, 0);
      const T = c.eTarget || (c.eTarget = 6), per = open.map(x => 'periode ' + x).join(' en ');
      let big, verdict, cls;
      if (!open.length) {
        const e = Math.round(sum / n);
        big = String(e); cls = e >= T ? 'safe' : 'imp';
        verdict = `Je eindcijfer voor ${esc(s.name)} wordt een ${e} (gemiddeld ${dec((sum / n).toFixed(2))}).`;
      } else {
        /* afgerond minstens T: het gemiddelde moet minstens T - 0,5 zijn */
        const need = (n * (T - 0.5) - sum) / open.length;
        if (need <= 1) { big = '✓'; cls = 'safe'; verdict = `Je haalt sowieso een ${T} of hoger als eindcijfer, wat je in ${per} ook haalt.`; }
        else if (need > 10) { big = '✗'; cls = 'imp'; verdict = `Een ${T} als eindcijfer is niet meer haalbaar (je zou in ${per} gemiddeld een ${dec(need.toFixed(1))} nodig hebben).`; }
        else { big = dec((Math.ceil(need * 10 - 1e-9) / 10).toFixed(1)); cls = 'need'; verdict = `minimaal nodig als rapportcijfer in ${per} voor een ${T} als eindcijfer`; }
      }
      const info = `Eindcijfer = gemiddelde van je rapportcijfers, afgerond op een heel getal. Nu: ${realPs.map((x, i) => 'periode ' + esc(x) + ' ' + (rs[i] == null ? 'nog niks' : `<b style="color:var(--fg)">${dec(rs[i].toFixed(1))}</b>`)).join(' · ')}`;
      return `${top}
        <div class="muted small" style="margin:10px 0">${info}</div>
        <label class="lbl">Doel eindcijfer</label>
        <div class="seg" style="margin:6px 0 12px">${[5, 6, 7, 8, 9].map(t => `<button class="${t === T ? 'on' : ''}" data-cet="${t}">${t}</button>`).join('')}</div>
        <div class="calc-out ${cls}" data-calcout><b>${big}</b>${verdict}</div>`;
    }
    if (!c.manual && !subs.length) {
      none = true;
      W = 0; Sum = 0;
      info = `Nog geen cijfers in ${data.last === c.p && data.periods.length > 2 ? 'Eind' : 'periode ' + esc(c.p)}. Kies een andere periode, of tik op Zelf invullen.`;
    } else if (!c.manual) {
      const s = subs.find(x => x.afk === c.afk), per = s.periods[c.p], items = per.items;
      W = items.reduce((a, x) => a + x.w, 0);
      Sum = items.reduce((a, x) => a + x.v * x.w, 0);
      info = `Nu gemiddeld <b style="color:var(--fg)">${dec((Sum / W).toFixed(2))}</b> over ${items.length} ${items.length === 1 ? 'cijfer' : 'cijfers'} (weging ${W})${per.gem ? ' · portaal: ' + esc(dec(per.gem)) : ''}`;
    } else {
      top += `<div class="calc-row" style="grid-template-columns:1fr 1fr"><label class="lbl">Huidig gemiddelde<input type="text" inputmode="decimal" id="calc-avg" data-cmf="mAvg" value="${esc(c.mAvg)}" style="margin-top:6px"></label>
        <label class="lbl">Totale weging tot nu<input type="text" inputmode="numeric" id="calc-w" data-cmf="mW" value="${esc(c.mW)}" style="margin-top:6px"></label></div>`;
      const a = toNum(c.mAvg), w = toNum(c.mW);
      W = w != null && w >= 0 ? w : 0;
      Sum = a != null ? a * W : 0;
      info = data ? 'Vul je eigen gemiddelde en weging in.' : 'Je cijfers zijn nog niet geladen, dus vul ze zelf in.';
    }
    const need = (c.target * (W + c.weight) - Sum) / c.weight;
    let big, verdict, cls;
    if (none) { big = '–'; cls = 'need'; verdict = 'Geen cijfers om mee te rekenen in deze periode.'; }
    else if (need <= 1) { big = '✓'; cls = 'safe'; verdict = `Je staat safe: zelfs met een 1 blijf je op ${dec(c.target.toFixed(1))} of hoger.`; }
    else if (need > 10) { big = '✗'; cls = 'imp'; verdict = `Niet meer haalbaar met één toets (je zou een ${dec(need.toFixed(1))} nodig hebben).`; }
    else { big = dec((Math.ceil(need * 10 - 1e-9) / 10).toFixed(1)); cls = 'need'; verdict = `minimaal nodig voor gemiddeld een ${dec(c.target.toFixed(1))}`; }
    /* wat wordt dan je eindcijfer? (gemiddelde van de rapportcijfers per periode, afgerond op een heel getal; met deze
       periode op je doel, of op je huidige gemiddelde als je toch al safe staat) */
    let eindLine = '';
    if (!none && !c.manual && data && data.periods.length > 2 && c.p !== data.last && need <= 10) {
      const s = subs.find(x => x.afk === c.afk), rs = rOf(s), at = realPs.indexOf(c.p);
      if (s && at >= 0) {
        const pg = need <= 1 ? Sum / W : c.target;
        const vals = rs.map((v, n) => n === at ? pg : v);
        const known = vals.filter(v => v != null), avg = known.reduce((a, b) => a + b, 0) / known.length;
        const parts = realPs.map((x, n) => 'periode ' + esc(x) + ' ' + (vals[n] == null ? 'nog niks' : dec(vals[n].toFixed(1)))).join(' · ');
        eindLine = `<div class="calc-eind"><span>${need <= 1 ? 'Eindcijfer met je huidige gemiddelde' : 'Haal je dat, dan is je eindcijfer'}</span><b>${Math.round(avg)}</b>
          <small>gemiddeld ${dec(avg.toFixed(2))}: ${parts}${known.length < realPs.length ? ' (zonder de periodes die nog niet bekend zijn)' : ''}</small></div>`;
      }
    }
    return `${top}
      <div class="muted small" style="margin:10px 0">${info}</div>
      <label class="lbl">Doel</label>
      <div class="seg" style="margin:6px 0 12px">${[5.5, 6, 6.5, 7, 7.5, 8].map(t => `<button class="${t === c.target ? 'on' : ''}" data-ct="${t}">${dec(t.toFixed(1))}</button>`).join('')}</div>
      <label class="lbl">Weging volgende toets</label>
      <div class="seg" style="margin:6px 0 12px">${[1, 2, 3, 4, 5, 6].map(w => `<button class="${w === c.weight ? 'on' : ''}" data-cw="${w}">${w}×</button>`).join('')}</div>
      <div class="calc-out ${cls}" data-calcout><b>${big}</b>${verdict}</div>${eindLine}`;
  }
  /* ---------- "Ga ik over?": de overgangsnormen 2026-2027 van school (klas 1 t/m 3 van havo, vwo en vmbo) ----------
     Eindcijfer per vak = gemiddelde van de rapportcijfers, afgerond op een heel getal. Tekorten: 5 = 1, 4 = 2, 3 of lager = 3.
     BO telt niet mee. Bespreking: als het met één eindcijfer één punt hoger wel zou lukken. De rapportvergadering beslist */
  function overgang() {
    const data = S.grades;
    if (!data) return null;
    const k = String(klas() || ls.get('cp:klas', '') || '').toLowerCase(), m = /^([a-z]+?)(\d)/.exec(k);
    const level = !m ? '' : /^v/.test(m[1]) ? 'vwo' : /^h/.test(m[1]) ? 'havo' : 'vmbo', year = m ? +m[2] : 0;
    const realPs = data.periods.length > 2 ? data.periods.slice(0, -1) : data.periods;
    const E = {}, names = {};
    let prognose = false;
    data.subjects.forEach(s => {
      if (/^(bo|lo)$/i.test(s.afk)) return;
      const rs = realPs.map(x => toNum((s.periods[x] || {}).gem)).filter(v => v != null);
      if (!rs.length) return;
      if (rs.length < realPs.length) prognose = true;
      E[s.afk.toLowerCase()] = Math.round(rs.reduce((a, b) => a + b, 0) / rs.length);
      names[s.afk.toLowerCase()] = s.name;
    });
    if (!Object.keys(E).length) return { none: true, level, year };
    const tek = e => e >= 6 ? 0 : e === 5 ? 1 : e === 4 ? 2 : 3;
    const core = ['ne', 'en', 'wi'].filter(a => a in E);
    const check = X => {
      const vals = Object.values(X), cores = core.map(a => X[a]);
      const t = vals.reduce((s, e) => s + tek(e), 0), avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      const A = level === 'vwo' ? cores.every(e => e >= 6) : cores.every(e => e >= 5) && cores.filter(e => e === 5).length <= 1;
      const maxT = level === 'havo' ? (year <= 2 ? 2 : vals.length >= 13 ? 3 : 2) : level === 'vwo' ? (year <= 2 ? 2 : 3) : 3;
      return { A, B: t <= maxT && avg >= 6 - 1e-9, t, maxT, avg, ok: A && t <= maxT && avg >= 6 - 1e-9 };
    };
    const r = check(E);
    /* bespreking: welke vakken met één punt meer het wel halen */
    const lift = r.ok ? [] : Object.keys(E).filter(a => E[a] < 10 && check(Object.assign({}, E, { [a]: E[a] + 1 })).ok);
    return { level, year, E, names, core, r, lift, prognose, supported: !!level && year >= 1 && year <= 3, extra: level === 'havo' && year === 3 ? { ok: core.every(a => E[a] >= 6) && r.avg >= 6.8 - 1e-9, avg: r.avg } : null };
  }
  function overgangCard() {
    const o = overgang();
    if (!o) return '';
    const msg = t => foldCard('overgang', 'Ga ik over?', 'Nog niet uit te rekenen', `<div class="small muted">${t}</div>`, { cls: 'ovcard' });
    if (o.none) return msg('Zodra je rapportcijfers hebt, rekent de app hier uit of je overgaat.');
    if (!o.level) return msg('De app weet je klas nog niet. Open even je rooster, dan rekent hij het hier uit.');
    if (!o.supported) return msg(`Voor jouw klas${o.level ? ' (' + esc(o.level) + ' ' + o.year + ')' : ''} gelden andere overgangsnormen (bijvoorbeeld met een combinatiecijfer). Die rekent de app nog niet uit.`);
    const { r, E, names, core, lift } = o;
    const state = r.ok ? ['over', 'Je gaat over'] : lift.length ? ['bespreking', 'Bespreking'] : ['niet', 'Nog niet'];
    const line = (ok, text) => `<div class="ov-line ${ok ? 'ok' : 'no'}"><span>${ok ? '✓' : '✗'}</span><span>${text}</span></div>`;
    const coreTxt = core.map(a => `${esc(a.toUpperCase())} ${E[a]}`).join(' · ');
    /* dicht: alleen de uitkomst; tik op de kop (met ›) en de uitleg schuift er soepel onder */
    return foldCard('overgang', 'Ga ik over?', `Overgangsnormen voor ${esc(o.level)} ${o.year}`, `<div class="ov-list">
      <div class="small muted">${o.prognose ? 'Als het zo blijft: ' : ''}eindcijfers met de overgangsnormen van school voor ${esc(o.level)} ${o.year}.</div>
      <div class="ov-chips">${Object.keys(E).sort().map(a => `<span class="ov-chip${E[a] < 6 ? ' low' : ''}" title="${esc(names[a])}">${esc(a.toUpperCase())} <b>${E[a]}</b></span>`).join('')}</div>
      ${line(r.A, o.level === 'vwo' ? `Ne, En en Wi een 6 of hoger <span class="muted">(${coreTxt})</span>` : `Ne, En en Wi: hooguit één 5, de rest 6 of hoger <span class="muted">(${coreTxt})</span>`)}
      ${line(r.t <= r.maxT, `Tekorten: ${r.t} van maximaal ${r.maxT}`)}
      ${line(r.avg >= 6 - 1e-9, `Gemiddelde eindcijfers: ${dec(r.avg.toFixed(2))} (minimaal 6,0)`)}
      ${!r.ok && lift.length ? `<div class="small" style="margin-top:4px">Eén punt hoger bij ${lift.map(a => `<b>${esc(names[a])}</b>`).join(' of ')} en je gaat over. Nu kom je in bespreking.</div>` : ''}
      ${!r.ok && !lift.length ? '<div class="small" style="margin-top:4px">Er moet meer dan één cijfer omhoog. Kijk bij "Wat moet ik halen?" welk cijfer je per vak nodig hebt.</div>' : ''}
      ${o.extra ? line(o.extra.ok, `Extra vak in havo 4: geen tekort bij Ne/En/Wi en gemiddeld 6,8+ <span class="muted">(nu ${dec(o.extra.avg.toFixed(2))})</span>`) : ''}
      <div class="small muted" style="margin-top:6px">Een indicatie: de rapportvergadering beslist, en kijkt ook naar inzet en motivatie.</div></div>`, { cls: 'ovcard', right: `<span class="ov-pill ${state[0]}">${state[1]}</span>` });
  }
  /* inklapbare kaart (Meer): dicht alleen het kopje met een korte samenvatting en ›; open schuift de inhoud eronder,
     met onderaan een ✕ om hem weer klein te maken (blijft onthouden zolang de app open is).
     opt.right: iets rechts in het kopje (bijv. de uitkomst van "Ga ik over?"), opt.pic: een kleurvlakje links, opt.cls: extra klasse */
  function foldCard(key, title, sum, inner, opt = {}) {
    S.fold = S.fold || {};
    const open = !!S.fold[key];
    return `<div class="card-box fold${open ? ' open' : ''}${opt.cls ? ' ' + opt.cls : ''}" data-fold="${key}">
      <button class="fold-h" data-foldt aria-expanded="${open}">${opt.pic ? `<span class="sr-pic" style="--pic:${opt.pic}"></span>` : ''}<span class="fold-t"><b>${title}</b><small>${sum}</small></span><span class="fold-r">${opt.right || ''}<i class="chev" aria-hidden="true">›</i></span></button>
      <div class="fold-body"><div class="fold-in">${inner}<button class="fold-x" data-foldt aria-label="${title} inklappen"><span aria-hidden="true">✕</span></button></div></div></div>`;
  }
  function calcCard() {
    return foldCard('calc', 'Wat moet ik halen?', 'Welk cijfer je nodig hebt voor je doel of je eindcijfer', `<div data-calcbody>${calcBody()}</div>`);
  }
  /* alleen het rekenblok opnieuw tekenen, zodat een invoerveld de focus houdt */
  function bindCalc(root) {
    const box = root.querySelector('[data-calcbody]');
    if (!box) return;
    const redraw = () => { box.innerHTML = calcBody(); bindCalc(root); };
    box.querySelectorAll('[data-calc]').forEach(el => { el.onchange = () => { S.calc[el.dataset.calc] = el.value; redraw(); }; });
    box.querySelectorAll('[data-cm]').forEach(b => { b.onclick = () => { S.calc.manual = b.dataset.cm === 'true'; redraw(); }; });
    box.querySelectorAll('[data-ct]').forEach(b => { b.onclick = () => { S.calc.target = +b.dataset.ct; ls.set('cp:calcTarget', S.calc.target); redraw(); }; });
    box.querySelectorAll('[data-cw]').forEach(b => { b.onclick = () => { S.calc.weight = +b.dataset.cw; redraw(); }; });
    box.querySelectorAll('[data-cet]').forEach(b => { b.onclick = () => { S.calc.eTarget = +b.dataset.cet; redraw(); }; });
    box.querySelectorAll('[data-cmf]').forEach(inp => {
      inp.oninput = () => {
        S.calc[inp.dataset.cmf] = inp.value;
        const tmp = document.createElement('div');
        tmp.innerHTML = calcBody();
        const out = box.querySelector('[data-calcout]'), fresh = tmp.querySelector('[data-calcout]');
        if (out && fresh) { out.className = fresh.className; out.innerHTML = fresh.innerHTML; }
      };
    });
  }
  function openCalc() {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>Wat moet ik halen?</h3><div data-calcbody>${calcBody()}</div><button class="btn ghost" data-a="close">Sluiten</button></div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    app.appendChild(m);
    bindCalc(m);
  }

  /* ---------- tab: huiswerk ---------- */
  /* weeknummer zoals op school en in de agenda (ISO: week 1 is de week met de eerste donderdag van het jaar) */
  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
  }
  function weekNav(monday, which) {
    const fri = addDays(monday, 4);
    const thisMon = mondayOf(now());
    const diff = Math.round((monday - thisMon) / 6048e5);
    const rel = diff === 0 ? 'Deze week' : diff === 1 ? 'Volgende week' : diff === -1 ? 'Vorige week' : 'Week van ' + monday.getDate() + '/' + (monday.getMonth() + 1);
    const t = now(), atToday = monday.getTime() === defaultMonday().getTime() && (which !== 'r' || S.rView === 'week' || !S.rDay || sameDay(new Date(S.rDay), t) || t.getDay() % 6 === 0);
    return `<div class="weeknav"><button class="ibtn" data-w="${which}" data-d="-7" aria-label="Vorige week">‹</button>
      <div class="lbl">${rel}<small>${monday.getDate()}/${monday.getMonth() + 1} t/m ${fri.getDate()}/${fri.getMonth() + 1} · week ${isoWeek(monday)}</small></div>
      ${atToday ? '' : `<button class="ibtn" data-today="${which}" style="width:auto;padding:0 10px;font-size:13px;font-weight:700">Vandaag</button>`}
      <button class="ibtn" data-w="${which}" data-d="7" aria-label="Volgende week">›</button></div>`;
  }
  function bindWeekNav(key, rerender) {
    /* het doel pas uitrekenen nadat een vorige tik is afgemaakt: twee keer snel tikken = twee weken verder */
    const to = target => {
      weekFlush();
      const mon = target(), set = () => { S[key] = mon; if (key === 'rMonday') S.rDay = null; rerender(); };
      if (+mon === +S[key]) set(); /* al deze week (Vandaag): niet schuiven alsof er iets verandert */
      else weekSlide(mon > S[key] ? 1 : -1, set);
    };
    main.querySelectorAll('[data-w]').forEach(b => { b.onclick = () => to(() => addDays(S[key], +b.dataset.d)); });
    main.querySelectorAll('[data-today]').forEach(b => { b.onclick = () => to(defaultMonday); });
  }
  /* pijltje of Vandaag: de week schuift weg en de nieuwe komt van de andere kant binnen, net als bij vegen */
  let weekPend = null;
  /* een schuif die nog bezig is meteen afmaken (zonder de inschuif: de volgende schuif begint al) */
  function weekFlush() { const p = weekPend; if (!p) return; weekPend = null; clearTimeout(p.t); if (S.tab === p.tab) p.apply(); }
  function weekSlide(dir, apply) {
    const out = page(), lb = dateLbl(), tab = S.tab;
    if (!out || matchMedia('(prefers-reduced-motion: reduce)').matches) { apply(); return; }
    out.style.transition = 'transform .16s ease-in, opacity .16s';
    out.style.transform = `translateX(${-dir * 100}%)`;
    out.style.opacity = '0';
    if (lb) { lb.style.transition = 'opacity .15s'; lb.style.opacity = '0'; }
    /* intussen naar een ander tabblad: dan niets meer tekenen (anders stond het rooster onder Cijfers) */
    const p = weekPend = { tab, apply, t: setTimeout(() => { if (weekPend === p) weekPend = null; if (S.tab !== tab) return; apply(); slideIn(dir, true); }, 150) };
  }

  /* laatst opgehaalde weken bewaren (rooster en huiswerk), zodat ze bij het openen meteen klaarstaan.
     Daarna haalt de app op de achtergrond de nieuwste versie op en tekent opnieuw als er iets veranderd is */
  const weekCache = {
    get: (name, key) => (ls.get('cp:wk:' + name, {}) || {})[key] || null,
    set(name, key, v) {
      if (S.loggingOut) return; /* een antwoord dat na Uitloggen binnenkomt hoort bij de vorige leerling */
      const c = ls.get('cp:wk:' + name, {}) || {};
      c[key] = v;
      const out = {};
      /* de 3 weken die het dichtst bij deze week liggen bewaren (niet de 3 verste in de toekomst) */
      const cur = mondayOf(now()).getTime();
      Object.keys(c).map(Number).sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur)).slice(0, 3).forEach(k => { out[k] = c[k]; });
      ls.set('cp:wk:' + name, out);
    }
  };
  async function refreshWeek(name, key, mon) {
    S.fresh[name + key] = Date.now();
    const isR = name === 'r', tab = isR ? 'rooster' : 'huiswerk';
    try {
      const v = isR ? await loadRooster(mon) : await loadHomework(mon);
      /* onzeker leeg huiswerk: wat er al stond niet overschrijven, niet bewaren, en over een minuut weer mogen kijken */
      if (v.unsure) { S.fresh[name + key] = Date.now() - 9 * 60000; if ((S.hw)[key]) return null; }
      const same = JSON.stringify(v) === JSON.stringify((isR ? S.rooster : S.hw)[key]);
      (isR ? S.rooster : S.hw)[key] = v;
      if (!v.unsure) weekCache.set(name, key, v);
      if (isR) pushWidget(key);
      const onIt = S.tab === tab && (isR ? S.rMonday : S.hwMonday).getTime() === key;
      /* je kijkt al naar deze huiswerkweek: wat er net binnenkwam telt niet mee voor het getalletje (ook als er een venster open staat) */
      if (!isR && onIt) { const p = hwPending(); Object.keys(p).forEach(id => { if (p[id] === key) delete p[id]; }); setHwPending(p); }
      if (!same && onIt && !sh.querySelector('.modal, .panel, .ov')) (isR ? renderRooster : renderHomework)();
      /* huiswerk binnen terwijl je naar het rooster van die week kijkt: HW-labeltjes bijwerken */
      else if (!isR && !same && S.tab === 'rooster' && S.rMonday.getTime() === key && !sh.querySelector('.modal, .panel, .ov')) renderRooster();
      return null;
    } catch (e) {
      /* mislukt: wat er stond blijft staan; pas na 5 minuten vanzelf opnieuw proberen (niet elke minuut) */
      S.fresh[name + key] = 0;
      S.failT[name + key] = Date.now();
      return e;
    }
  }
  const recentlyFailed = (name, key) => Date.now() - (S.failT[name + key] || 0) < 5 * 60000;
  /* langer dan 10 minuten niet opgehaald: opnieuw (de app blijft op Android soms dagen in het geheugen; anders zag je
     nieuw huiswerk pas na zelf vernieuwen) */
  const stale = (name, key) => Date.now() - (S.fresh[name + key] || 0) > 10 * 60000;
  /* mag huiswerk nu opgehaald worden? Op 4G/5G niet als dat bij Meer → Datagebruik op nooit staat */
  function hwAllowed() {
    try { if (Native && Native.onMobile && Native.onMobile()) return (JSON.parse(Native.getSettings()).n_mob_h_mode || DATA_DEF.h) !== 'off'; } catch (e) {}
    return true;
  }
  /* zelf vernieuwen van het tabblad waar je bent: de oude gegevens blijven staan tot de nieuwe binnen zijn;
     lukt het niet, dan een melding (uitgelogd: het inlogscherm) */
  async function refreshShown(name, key, mon) {
    spinning(true);
    const err = await refreshWeek(name, key, mon);
    spinning(false);
    if (!err) return;
    /* uitgelogd: wat er al staat blijven laten zien, met bovenaan het vakje "Uitgelogd bij school" (geen leeg scherm) */
    if (err.message === 'login') {
      const tab = S.tab;
      checkOut().then(o => {
        if (o) { S.schoolOut = true; if (S.tab === tab) render(); if (!S.loginAsked) promptLogin(); }
        else toast('Het portaal gaf een onverwacht antwoord. Probeer het zo opnieuw.');
      });
    }
    else toast(err.offline ? 'Geen verbinding. Je ziet de laatst opgehaalde gegevens.' : String(err.message || err));
  }
  async function renderHomework() {
    setHeader('Huiswerk');
    const mon = S.hwMonday, key = mon.getTime();
    /* "Nog 44 dagen tot de kerstvakantie" staat bij Huiswerk, onder de week en boven het huiswerk */
    let newElsewhere = '';
    const shell = body => {
      main.innerHTML = `<div class="pad">${weekNav(mon, 'hw')}${outBar()}${newElsewhere}${countdownHtml()}<div class="swipe-area">${body}</div></div>`;
      bindWeekNav('hwMonday', renderHomework);
      main.querySelectorAll('.hwnew').forEach(b => { b.onclick = () => { S.hwMonday = new Date(+b.dataset.wk); renderHomework(); }; });
    };
    if (!S.hw[key] && !S.fresh['hw' + key]) { const c = weekCache.get('hw', key); if (c) { S.hw[key] = c; refreshWeek('hw', key, mon); } }
    /* wat er staat is al een tijdje oud: stil op de achtergrond bijwerken (tekent opnieuw als er iets nieuws is) */
    else if (S.hw[key] && stale('hw', key) && !recentlyFailed('hw', key) && hwAllowed()) refreshWeek('hw', key, mon);
    const cached = S.hw[key];
    if (!cached) {
      shell(skeleton('hw'));
      spinning(true);
      try { S.hw[key] = await loadHomework(mon); S.fresh['hw' + key] = S.hw[key].unsure ? Date.now() - 9 * 60000 : Date.now(); if (!S.hw[key].unsure) weekCache.set('hw', key, S.hw[key]); retryGrades(); /* het portaal werkt dus: je bent niet uitgelogd */ }
      catch (e) { spinning(false); if (S.tab !== 'huiswerk' || S.hwMonday.getTime() !== key) return; if (e.message === 'login') { const nf = notFetched('hw', key, 'hw', m => { S.hwMonday = m; renderHomework(); }, () => S.tab === 'huiswerk' && S.hwMonday.getTime() === key, renderHomework); shell(nf.html); nf.bind(); return; } return shell(errBox(e)); }
      spinning(false);
      if (S.tab !== 'huiswerk' || S.hwMonday.getTime() !== key) return;
    }
    /* je eigen huiswerk (zelf ingevuld, bijv. uit je agenda) komt erbij in deze week */
    const items = S.hw[key].concat(ownHwWeek(mon));
    /* je ziet het nu: niet meer meetellen voor het getalletje (de labels NIEUW blijven deze keer nog staan) */
    const pend = hwPending();
    const seenHere = Object.keys(pend).filter(id => pend[id] === key);
    if (seenHere.length) { seenHere.forEach(id => { delete pend[id]; }); setHwPending(pend); updateNav(); }
    /* nieuw huiswerk in een andere week (bijv. opgehaald via het rooster): laten zien waar het staat, met een tik erheen */
    const otherWeeks = {};
    Object.keys(pend).forEach(id => { otherWeeks[pend[id]] = (otherWeeks[pend[id]] || 0) + 1; });
    /* één vakje, ook als het in meer weken staat: per week een knopje om erheen te gaan */
    const wks = Object.keys(otherWeeks).map(Number).sort((a, b) => a - b), totNew = wks.reduce((s, w) => s + otherWeeks[w], 0);
    newElsewhere = !wks.length ? '' : wks.length === 1
      ? `<button class="outbar hwnew newbar" data-wk="${wks[0]}"><b>${totNew} nieuw in week ${isoWeek(new Date(wks[0]))}</b><span>Tik om die week te bekijken ›</span></button>`
      : `<div class="outbar newbar"><b>${totNew} nieuw in andere weken</b><div class="newwks">${wks.map(w => `<button class="hwnew" data-wk="${w}">week ${isoWeek(new Date(w))} · ${otherWeeks[w]} ›</button>`).join('')}</div></div>`;
    if (S.devHwNew && items.some(i => i.dev)) { S.devHwNew = 0; updateNav(); }
    const addBtn = '<button class="linkbtn" data-a="ownhw" style="text-align:center;border-bottom:0">+ Zelf huiswerk toevoegen</button>';
    if (!items.length) {
      shell(emptyHtml('hw', 'Geen huiswerk deze week', 'Lekker, niks om te doen.') + addBtn);
      main.querySelector('[data-a=ownhw]').onclick = () => ownHwSheet(null);
      return;
    }
    const byDay = new Map();
    /* afgevinkt huiswerk zakt naar een eigen stukje "Gemaakt" onderaan; daar staat de dag op het kaartje zelf */
    const isDoneIt = hwIsDone;
    const sorted = items.slice().sort((a, b) => (a.date || 0) - (b.date || 0) || (+a.uur || 0) - (+b.uur || 0));
    const doneItems = sorted.filter(isDoneIt);
    sorted.filter(it => !isDoneIt(it)).forEach(it => {
      const k = it.date || 0;
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(it);
    });
    const today = dayStart(now());
    /* dagen die al geweest zijn gaan onderaan de lijst, iets grijzer (vandaag en later blijven bovenaan) */
    const isPast = k => k && dayStart(new Date(k)).getTime() < today.getTime();
    const days = [...byDay.keys()];
    const order = days.filter(k => !isPast(k)).concat(days.filter(isPast));
    let html = '', pastHead = false;
    /* korte dag voor op een afgevinkt kaartje: "Vandaag", "Morgen" of "di 15 dec" */
    const dayTag = it => {
      if (!it.date) return 'zonder datum';
      const d = new Date(it.date);
      const n = niceDay(d);
      return /^(Vandaag|Morgen|Gisteren)$/.test(n) ? n : DAYS_SHORT[d.getDay()] + ' ' + d.getDate() + ' ' + Object.keys(MONTHS).find(k => MONTHS[k] === d.getMonth() && k !== 'maa');
    };
    const card = (it, past, withDay) => {
        const isDone = isDoneIt(it);
        return `<div class="card-box hw${isDone ? ' isdone' : ''}${past ? ' past' : ''}" data-hwid="${esc(it.id)}"><div class="em">${emoji(it.vak)}</div><div class="body">
          <div class="t"><span class="vk">${esc(it.vak)}</span>${withDay ? `<span class="tag hwday">${esc(dayTag(it))}</span>` : ''}${it.own ? '<span class="tag dim">EIGEN</span>' : ''}${it.badge ? `<span class="tag red">${it.badge}</span>` : ''}${it.toets ? '<span class="tag">TOETS</span>' : ''}${it.uur ? `<span class="tag dim">${esc(it.uur)}e uur</span>` : ''}</div>
          ${hwText(it.id, it.onderwerp || 'Huiswerk', it.huiswerk, t => `<div class="t" style="margin-top:2px">${t}</div>`, x => `<div class="txt">${x}</div>`)}
          <div class="meta">${it.own ? `<button class="bell" data-ownedit="${esc(it.id)}">Aanpassen</button> · ` : ''}${it.docent ? docBtn(it.docent) + ' · ' : ''}<button class="bell${(hwRules.item || {})[it.id] ? ' own' : ''}" data-bell="${esc(it.id)}" data-vak="${esc(it.vak)}">${ICONS.bell} ${isDone ? 'Gemaakt' : esc(ruleLabel(ruleFor(it.id, it.vak)))}</button></div>
        </div><button class="check${isDone ? ' on' : ''}" data-id="${esc(it.id)}" aria-label="Gemaakt">${isDone ? '✓' : ''}</button></div>`;
    };
    order.forEach(k => {
      const list = byDay.get(k), past = isPast(k);
      const d = k ? new Date(k) : null;
      if (past && !pastHead) { pastHead = true; html += '<div class="hw-past-h">Al geweest</div>'; }
      html += `<div class="day-h${d && sameDay(d, today) ? ' today' : ''}${past ? ' past' : ''}">${d ? esc(niceDay(d)) : 'Zonder datum'}</div>`;
      list.forEach(it => { html += card(it, past, false); });
    });
    if (doneItems.length) {
      html += `<div class="hw-past-h">Gemaakt · ${doneItems.length}</div>`;
      doneItems.forEach(it => { html += card(it, isPast(it.date), true); });
    }
    if (!order.length) html = `<p class="small muted" style="text-align:center;margin:14px 0 4px">Alles van deze week is af. Lekker bezig!</p>` + html;
    shell(html + addBtn);
    /* net verplaatst (afgevinkt of weer aangezet): op de nieuwe plek even oplichten */
    if (S.hwMoved) {
      /* niet CSS.escape: CSS is in dit bestand de stijl-tekst (dat gaf een fout en dan werkten de knoppen niet meer) */
      const c = [...main.querySelectorAll('[data-hwid]')].find(x => x.dataset.hwid === S.hwMoved);
      S.hwMoved = null;
      if (c) c.classList.add('justdone');
    }
    /* afgevinkt of weer aangezet: elk kaartje glijdt van zijn oude plek naar de nieuwe (in plaats van verspringen);
       het verplaatste kaartje schuift over de andere heen */
    if (S.hwFlip) {
      const f = S.hwFlip;
      S.hwFlip = null;
      const sa = main.querySelector('.swipe-area');
      if (sa) { sa.classList.add('flip'); setTimeout(() => sa.classList.remove('flip'), 700); }
      main.scrollTop = f.st;
      const moved = [];
      main.querySelectorAll('[data-hwid]').forEach(c => {
        const old = f.tops[c.dataset.hwid];
        if (old == null) { c.style.opacity = '0'; moved.push([c, null]); return; }
        const dy = old - c.getBoundingClientRect().top;
        if (Math.abs(dy) < 1) return;
        c.style.transform = `translateY(${dy}px)`;
        if (c.dataset.hwid === f.id) { c.style.position = 'relative'; c.style.zIndex = '2'; }
        moved.push([c, dy]);
      });
      if (moved.length) {
        void main.offsetHeight;
        moved.forEach(([c, dy]) => {
          c.style.transition = dy == null ? 'opacity .3s ease .15s' : `transform ${Math.min(.6, .3 + Math.abs(dy) / 2500).toFixed(2)}s cubic-bezier(.25, .8, .25, 1)`;
          c.style.transform = '';
          c.style.opacity = '';
        });
        setTimeout(() => moved.forEach(([c]) => { c.style.transition = c.style.position = c.style.zIndex = ''; }), 650);
      }
    }
    main.querySelector('[data-a=ownhw]').onclick = () => ownHwSheet(null);
    main.querySelectorAll('[data-ownedit]').forEach(b => { b.onclick = () => ownHwSheet((ls.get('cp:ownHw', []) || []).find(x => 'own-' + x.id === b.dataset.ownedit)); });
    main.querySelectorAll('.check').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.id;
        const it = items.find(x => x.id === id), card = b.closest('.card-box');
        /* ook iets dat school al als gemaakt heeft staan kun je weer uitvinken (dan onthouden als 0) */
        const nu = !hwIsDone(it || { id });
        if (nu) done[id] = 1; else if (it && it.gemaakt) done[id] = 0; else delete done[id];
        ls.set('cp:hwdone', done);
        saveRules();
        buzz(15);
        /* alleen dit kaartje bijwerken (niet het hele tabblad opnieuw tekenen: dat verschoof soms de lijst) */
        const isDone = nu;
        b.classList.toggle('on', isDone);
        b.textContent = isDone ? '✓' : '';
        if (card) {
          card.classList.toggle('isdone', isDone);
          const bell = card.querySelector('[data-bell]');
          if (bell && it) bell.innerHTML = `${ICONS.bell} ${isDone ? 'Gemaakt' : esc(ruleLabel(ruleFor(it.id, it.vak)))}`;
        }
        if (nu) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); if (card) { card.classList.remove('justdone'); void card.offsetWidth; card.classList.add('justdone'); } }
        /* even laten zien dat het is afgevinkt, dan glijdt het naar "Gemaakt" (of weer omhoog naar zijn dag). Zolang je
           nog tikt of scrolt wacht hij (anders schuift er een ander kaartje onder je vinger). De lijst blijft op dezelfde
           hoogte staan */
        const move = () => {
          S.hwMovePend = null;
          if (S.tab !== 'huiswerk' || S.hwMonday.getTime() !== key) return;
          const st = main.scrollTop;
          /* waar elk kaartje nu staat onthouden; na het opnieuw tekenen glijden ze daarvandaan naar hun nieuwe plek */
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            const tops = {};
            main.querySelectorAll('[data-hwid]').forEach(c => { tops[c.dataset.hwid] = c.getBoundingClientRect().top; });
            S.hwFlip = { tops, st, id };
          }
          S.hwMoved = id;
          renderHomework();
          main.scrollTop = st;
        };
        const later = () => { clearTimeout(S.hwMoveT); S.hwMoveT = setTimeout(move, 1200); };
        S.hwMovePend = later;
        later();
        if (!S.hwTouchBound) { S.hwTouchBound = true; main.addEventListener('pointerdown', () => { if (S.hwMovePend) S.hwMovePend(); }, true); }
      };
    });
    main.querySelectorAll('[data-bell]').forEach(b => {
      b.onclick = () => ruleSheet('Herinnering voor dit huiswerk', (hwRules.item || {})[b.dataset.bell], true, r => {
        hwRules.item = hwRules.item || {};
        if (r) hwRules.item[b.dataset.bell] = r; else delete hwRules.item[b.dataset.bell];
        saveRules();
        renderHomework();
      });
    });
  }

  /* ---------- jaaragenda: waarom ben je vrij? (Dankdag, Biddag, vakanties…) ---------- */
  /* vakanties en lesvrije dagen 2026-2027, overgenomen van ichthuscollege.nl → Lestijden en vakanties.
     Staan altijd in de app, ook als de online schoolagenda iets mist (4 januari en 13-15 juli stonden daar niet in) */
  const SCHOOL_VRIJ = [
    ['2026-08-31', '2026-08-31', 'Lesvrije dag'],
    ['2026-10-19', '2026-10-23', 'Herfstvakantie'],
    ['2026-11-04', '2026-11-04', 'Dankdag'],
    ['2026-12-21', '2027-01-01', 'Kerstvakantie'],
    ['2027-01-04', '2027-01-04', 'Lesvrij (inhalen toetsen en opdrachten)'],
    ['2027-02-19', '2027-02-26', 'Voorjaarsvakantie'],
    ['2027-03-10', '2027-03-10', 'Biddag'],
    ['2027-03-26', '2027-03-29', 'Goede Vrijdag en Tweede Paasdag'],
    ['2027-04-26', '2027-05-07', 'Meivakantie'],
    ['2027-05-17', '2027-05-17', 'Tweede Pinksterdag'],
    ['2027-07-13', '2027-07-15', 'Lesvrij (inhalen toetsen en opdrachten)'],
    ['2027-07-19', '2027-08-28', 'Zomervakantie']
  ].map(([a, b, t]) => { const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number); return { s: new Date(y1, m1 - 1, d1).getTime(), e: new Date(y2, m2 - 1, d2 + 1).getTime() - 60000, t, school: true }; });
  function agenda() {
    if (S.agenda) return S.agenda;
    let online = [];
    try { online = DEMO ? (DEMO.agenda || []) : Native && Native.getAgenda ? JSON.parse(Native.getAgenda()) : []; } catch (e) { online = []; }
    /* de vaste schoollijst heeft voorrang; dezelfde vakantie uit de online agenda niet dubbel tonen */
    /* (vrije dagen die binnen een vrije periode van school vallen, zoals Koningsdag in de meivakantie, ook niet) */
    const dup = a => !NOT_FREE.test(a.t) && SCHOOL_VRIJ.some(v => a.s >= v.s - 864e5 && a.e <= v.e + 864e5);
    S.agenda = SCHOOL_VRIJ.concat(online.filter(a => !dup(a)));
    return S.agenda;
  }
  /* vrije dagen en vakanties naar de widget: die kent zelf alleen lessen. v = de titel zegt zelf al dat je vrij bent */
  const FREE_WORD = /vakantie|\b(les)?vrij\b|\bvrije dag|paasdag|pinksterdag|goede vrijdag|biddag|dankdag|hemelvaart|koningsdag|bevrijding|kerstdag|nieuwjaar/i;
  function pushFree() {
    if (DEMO || !Native || !Native.setFreeDays) return;
    const t0 = dayStart(now()).getTime();
    const out = agenda().filter(a => a.e > t0 && a.s < t0 + 200 * 864e5 && !NOT_FREE.test(a.t))
      .map(a => ({ s: a.s, e: a.e, t: a.t.replace(/\s*\((leerlingen\s*)?(les)?vrij\)\s*$/i, '').trim(), v: FREE_WORD.test(a.t) }));
    try { Native.setFreeDays(JSON.stringify(out)); } catch (e) {}
  }
  window.__cpAgenda = () => { S.agenda = null; pushFree(); if (S.tab === 'rooster' && !sh.querySelector('.modal, .ov, .panel')) renderRooster(); };
  /* activiteiten die geen reden zijn om vrij te zijn */
  const NOT_FREE = /^periode\s*\d|avond|open dag|uitslag|centraal examen|stille week|activiteitendag|activiteitenweek|prinsjesdag|concert/i;
  function dayReason(ms) {
    const s = ms, e = ms + 86400000;
    return agenda().filter(a => a.s < e && a.e > s && !NOT_FREE.test(a.t))
      .map(a => a.t.replace(/\s*\((leerlingen\s*)?(les)?vrij\)\s*$/i, '').trim())
      .filter((v, i, arr) => v && arr.indexOf(v) === i).join(' · ');
  }

  /* aftellen naar de eerstvolgende vakantie (uit de jaaragenda), in schooldagen */
  function countdownHtml() {
    const t = dayStart(now()).getTime();
    const vac = agenda().filter(a => /vakantie/i.test(a.t) && a.s > t).sort((a, b) => a.s - b.s)[0];
    if (!vac) return '';
    let start = dayStart(new Date(vac.s + 3600000)); /* +1 uur: start ligt soms om 23:00 de avond ervoor (UTC) */
    /* de school zet alleen schooldagen in de agenda (maandag); het weekend ervoor is ook al vakantie */
    while ([0, 6].includes(addDays(start, -1).getDay())) start = addDays(start, -1);
    /* gewone dagen (kalenderdagen) tot de eerste vrije dag */
    const n = Math.round((start.getTime() - t) / 864e5);
    if (n < 0) return '';
    const name = vac.t.replace(/\s*\(.*\)\s*$/, '');
    if (n === 0) return `<div class="count"><b>${esc(name)}</b> begint vandaag!</div>`;
    if (n === 1) return `<div class="count"><b>Morgen</b> begint de ${esc(name.toLowerCase())}</div>`;
    return `<div class="count">Nog <b>${n} dagen</b> tot de ${esc(name.toLowerCase())}</div>`;
  }
  /* "Nu en straks": de les van nu met de minuten die nog over zijn, en de volgende les (alleen vandaag) */
  /* welke lessen van vandaag nog moeten komen (0), bezig zijn (1) of geweest zijn (2): verandert alleen bij begin/einde van een les */
  function lessonSig() {
    const n = now(), m = n.getHours() * 60 + n.getMinutes();
    const day = Object.values(S.rooster).flat().find(d => d && sameDay(new Date(d.date), n));
    if (!day) return '';
    return day.lessons.map(l => { const [a, b0] = (l.tijd || '').split('-').map(toMin), b = lesEnd(a, b0); return a == null || b == null ? '-' : m < a ? 0 : m < b ? 1 : 2; }).join('');
  }
  function nowCardHtml() {
    const n = now(), t0 = dayStart(n).getTime();
    /* vandaag en de komende dagen uit alle geladen weken (ook als je naar een andere week kijkt) */
    const allDays = Object.values(S.rooster).flat().filter(Boolean);
    const today = allDays.find(d => sameDay(new Date(d.date), n));
    const mins = n.getHours() * 60 + n.getMinutes();
    const hm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
    const timed = d => d.lessons.filter(l => !l.uitval && !l.keuze).map(l => { const [a, b0] = (l.tijd || '').split('-').map(toMin), b = lesEnd(a, b0); return Object.assign({ a, b }, l); }).filter(l => l.a != null && l.b != null);
    const ls2 = today ? timed(today) : [];
    const cur = ls2.find(l => mins >= l.a && mins < l.b), next = ls2.find(l => l.a > mins);
    if (!cur && !next) {
      /* niks aan de gang: klein kaartje met waarom (weekend, vrij, klaar) en de eerstvolgende les als die bekend is */
      const wd = n.getDay();
      const why = dayReason(t0);
      /* de hele week van vandaag zonder één les en geen vrije dag: het rooster is er nog niet (niet "vrij") */
      const mon0 = addDays(dayStart(n), -((n.getDay() + 6) % 7)).getTime();
      const weekLeeg = !!today && allDays.filter(d => d.date >= mon0 && d.date < mon0 + 7 * 864e5).every(d => !d.lessons.length);
      const head = why ? 'Vrij: ' + why : wd === 0 || wd === 6 ? 'Weekend' : ls2.length ? 'Klaar voor vandaag' : today && weekLeeg ? 'Nog geen rooster' : today ? 'Vrij vandaag' : 'Niks aan de gang';
      const nd = allDays.filter(d => d.date > t0).sort((a, b) => a.date - b.date).find(d => timed(d).length);
      const first = nd && timed(nd)[0];
      const when = nd && (sameDay(new Date(nd.date), new Date(t0 + 864e5)) ? 'morgen' : DAYS_SHORT[new Date(nd.date).getDay()]);
      return `<div class="nowcard mini"><span class="nc-dot"></span><div class="nc-mini"><b>${esc(head)}</b>${first ? `<span>Volgende les: ${esc(String(first.vak).toUpperCase())}${first.lokaal ? ' in ' + esc(first.lokaal) : ''}, ${esc(when)} om ${hm(first.a)}</span>` : '<span>Geen les op dit moment</span>'}</div></div>`;
    }
    const left = cur ? cur.b - mins : 0;
    /* "Nu" en "Straks" naast elkaar (minder hoog); het balkje hoort bij "Nu" en staat eronder */
    const part = (label, l, sub, extra) => `<div class="nc-part"><small>${label}</small><b>${emoji(l.vak)} <span class="nc-vak">${esc(vakName(l.vak))}</span></b><span>${l.lokaal ? 'In ' + esc(l.lokaal) + ', ' : ''}${sub}</span>${extra || ''}</div>`;
    const two = !!(cur && next);
    return `<div class="nowcard${two ? ' two' : ''}">
      ${cur ? part(`Nu, nog ${left} min`, cur, 'tot ' + hm(cur.b), `<div class="nc-bar"><i style="width:${Math.round((mins - cur.a) / (cur.b - cur.a) * 100)}%"></i></div>`)
        : part(`${ls2.some(l => l.b <= mins) ? 'Volgende les' : 'Eerste les'} over ${next.a - mins >= 60 ? Math.floor((next.a - mins) / 60) + ' u ' : ''}${(next.a - mins) % 60} min`, next, 'om ' + hm(next.a))}
      ${two ? part('Straks om ' + hm(next.a), next, (next.a - cur.b > 5 ? 'na een pauze' : 'direct erna')) : ''}
    </div>`;
  }

  /* de lessen van de week die net is opgehaald naar de widget op het startscherm. Alleen die week: een oudere week uit het
     geheugen zou anders uitval wissen die de achtergrondcontrole al had gezien */
  const widgetWeeks = {};
  function pushWidget(key) {
    const days = S.rooster[key];
    if (S.loggingOut || !days) return;
    setHeader(title.dataset.t || title.innerHTML); /* rooster geladen: nu is ook je klas bekend (bovenin naast je naam) */
    if (!Native || !Native.setRoosterCache) return;
    const t0 = dayStart(now()).getTime(), out = [];
    pushFree();
    if (!days.length) return; /* het portaal geeft soms een lege week terug: dan de bekende lessen laten staan */
    widgetWeeks[key] = 1;
    days.forEach(d => (d.lessons || []).forEach(l => {
      const [a, b0] = (l.tijd || '').split('-').map(toMin), b = lesEnd(a, b0); /* widget: les tot 12:10, niet tot 12:20 */
      if (a == null || b == null || l.keuze) return; /* een keuze-uur is (nog) geen les van jou */
      const s = d.date + a * 60000, e = d.date + b * 60000;
      /* ook de lessen van vandaag die al voorbij zijn: zo weet de widget dat je vandaag les had (en niet vrij was) */
      if (e > t0) out.push({ s, e, vak: l.vak || '', lok: l.lokaal || '', uit: !!l.uitval, uur: l.uur || '' });
    }));
    /* alleen deze week vervangen (ook als er geen les meer in staat); lessen van andere weken laat de widget staan */
    const weeks = [[+key, addDays(new Date(+key), 7).getTime()]];
    try { Native.setRoosterCache(JSON.stringify(out), widgetAccent(), JSON.stringify(weeks)); } catch (e) {}
  }

  /* streepje op de hoogte van "nu" (zoals in een agenda), en in de weekweergave een lichte achtergrond achter vandaag.
     Rijen met data-a/data-b (begin- en eindminuut) bepalen waar het streepje komt: in een les naar rato, in een pauze ertussen */
  /* tijd → hoogte in het weekrooster, volgens de tijdas links (lesuren en de pauzes ertussen) */
  /* end: de eindtijd van een les. Valt die na het einde van een rij maar niet later dan de volgende rij begint (bijv. een
     verkorte les tot 12:20 terwijl het 5e uur bij 12:10 stopt voor de etenspauze), dan eindigt het vakje bij die rij en
     loopt het niet over de pauzebalk heen */
  function weekY(wk, t, end) {
    const rows = [...wk.querySelectorAll('.wku[data-a]')];
    if (!rows.length) return null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], a = +r.dataset.a, b = +r.dataset.b, nx = rows[i + 1];
      if (t <= a && i === 0) return r.offsetTop;
      if (t >= a && t <= b) return r.offsetTop + (t - a) / (b - a) * r.offsetHeight;
      if (end && nx && t > b && t <= +nx.dataset.a) return r.offsetTop + r.offsetHeight;
      if (nx && t > b && t < +nx.dataset.a) { const end = r.offsetTop + r.offsetHeight; return end + (t - b) / (+nx.dataset.a - b) * (nx.offsetTop - end); }
    }
    const last = rows[rows.length - 1];
    return last.offsetTop + last.offsetHeight;
  }
  /* verkorte lessen: vakje verschuiven en inkorten tot het klopt met de tijden links */
  /* tijden per lesuur (de tijd die het vaakst bij dat uur hoort), pauzes en verkorte dagen voor een week */
  function weekTimes(days) {
    const uurTijd = {};
    days.forEach(d => d.lessons.forEach(l => {
      const u = parseInt(l.uur, 10), [a, b] = (l.tijd || '').split('-').map(toMin);
      if (isNaN(u) || a == null || b == null) return;
      const k = a + '-' + b;
      (uurTijd[u] = uurTijd[u] || {})[k] = ((uurTijd[u] || {})[k] || 0) + 1;
    }));
    const hm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
    /* de gewone tijd van een uur: komt de vaste schooltijd voor, dan die. Anders de tijd die het vaakst voorkomt, maar
       liefst niet die van een verkorte dag (had iemand een uur alleen op een verkorte dag les, dan leek de verkorte tijd
       "gewoon" en ontstond er een nep-pauze in de tabel) */
    const asKey = s => s ? s.split('-').map(toMin).join('-') : '';
    const uurAB = u => {
      const t = uurTijd[u];
      if (!t) return null;
      const g = asKey(LESTIJDEN.gewoon[u - 1]), vk = asKey(LESTIJDEN.verkort[u - 1]);
      if (g && t[g]) return g.split('-').map(Number);
      const ks = Object.keys(t).sort((x, y) => t[y] - t[x]), best = ks.find(k => k !== vk);
      /* alleen de verkorte tijd komt voor (bijv. het 1e uur alleen op een verkorte dag): dan de gewone schooltijd */
      if (!best && g) return g.split('-').map(Number);
      return (best || ks[0]).split('-').map(Number);
    };
    /* pauzes uit de lestijden zelf: een gat van 10+ minuten tussen twee uren is een pauze (met tijden), en een uur dat
       duidelijk langer is dan een les van 45 minuten heeft de etenspauze erin (bij school: het 5e uur, zie lesEnd) */
    /* tijden van een uur: uit het rooster, of (heeft niemand les dat uur deze week) uit de lestijden van school */
    const uurTijdOf = u => uurAB(u) || (LESTIJDEN.gewoon[u - 1] ? LESTIJDEN.gewoon[u - 1].split('-').map(toMin) : null);
    const pauzeUren = [];
    for (let u = 1; u < 12; u++) { const a = uurTijdOf(u), b = uurTijdOf(u + 1); if (a && b && b[0] - a[1] >= 10) pauzeUren.push(u); }
    const breakAfter = u => {
      const a = uurTijdOf(u), b = uurTijdOf(u + 1);
      if (!a) return null;
      if (b && b[0] - a[1] >= 10) { const n = pauzeUren.indexOf(u) + 1; return (n ? n + 'e pauze' : 'Pauze') + ', ' + hm(a[1]) + '–' + hm(b[0]); }
      /* na de les zelf (45 min) tot het einde van het uur: bij school 12:10–12:20, 10 minuten */
      if (lesEnd(a[0], a[1]) !== a[1]) { const e = lesEnd(a[0], a[1]); return 'Etenspauze, ' + hm(e) + '–' + hm(a[1]); }
      return null;
    };
    /* verkorte lessen: een dag waarop de meeste lessen minstens 5 minuten korter zijn dan normaal voor dat uur */
    const shortDay = d => {
      let n = 0, kort = 0;
      d.lessons.forEach(l => {
        const u = parseInt(l.uur, 10), [a, b] = (l.tijd || '').split('-').map(toMin), ab = uurAB(u);
        /* uitgevallen lessen tellen niet mee: die houdt Zermelo op de gewone tijd */
        if (l.uitval || l.keuze || isNaN(u) || a == null || b == null || !ab) return;
        n++;
        if (b - a <= ab[1] - ab[0] - 5) kort++;
      });
      return n > 0 && kort * 2 > n;
    };
    /* de verkorte tijd van elk uur: uit de lessen die op een verkorte dag wel doorgaan, anders uit de lestijden van school */
    const vkTijd = {};
    days.forEach(d => {
      if (!shortDay(d)) return;
      d.lessons.forEach(l => {
        const u = parseInt(l.uur, 10), [a, b] = (l.tijd || '').split('-').map(toMin);
        if (!l.uitval && !isNaN(u) && a != null && b != null && !vkTijd[u]) vkTijd[u] = [a, b];
      });
    });
    /* tijd van een les in de tabel. Een uitgevallen les op een verkorte dag houdt in Zermelo de gewone tijd; die zou dan
       tussen de verkorte lessen op de verkeerde plek staan (achter een andere les, of na de les van het uur erna).
       Daarom krijgt hij de verkorte tijd van zijn uur */
    const tijdOp = (d, l) => {
      const ab = (l.tijd || '').split('-').map(toMin), u = parseInt(l.uur, 10), n = uurAB(u);
      if (!l.uitval || isNaN(u) || ab[0] == null || ab[1] == null || !n || ab[1] - ab[0] < n[1] - n[0] - 5 || !shortDay(d)) return ab;
      if (vkTijd[u]) return vkTijd[u];
      const v = LESTIJDEN.verkort[u - 1];
      return v ? v.split('-').map(toMin) : ab;
    };
    /* verkorte tijd van een uur zonder les (voor lege vakjes bij het vergelijken) */
    const vkOf = u => vkTijd[u] || (LESTIJDEN.verkort[u - 1] ? LESTIJDEN.verkort[u - 1].split('-').map(toMin) : null);
    return { hm, uurAB, uurTijdOf, breakAfter, shortDay, tijdOp, vkOf };
  }
  /* vergelijken: langs elke dag een lijntje van het begin tot het einde van jouw dag (links, geel) en van de dag van de
     ander (rechts, paars). Na placeShort: de verkorte vakjes staan dan al op hun plek */
  function placeSpans(root) {
    const wk = root.querySelector('.wk[data-spans]');
    if (!wk) return;
    wk.querySelectorAll('.spanbar, .daybg').forEach(e => e.remove());
    let spans;
    try { spans = JSON.parse(wk.dataset.spans); } catch (e) { return; }
    const box = wk.getBoundingClientRect();
    const rectOf = (di, u) => { const c = wk.querySelector(`[data-c="${di}:${u}"]`); return c ? c.getBoundingClientRect() : null; };
    const add = (cls, left, top, w, h) => {
      const el = document.createElement('div');
      el.className = cls;
      el.style.cssText = `left:${Math.round(left - box.left)}px;top:${Math.round(top - box.top)}px;width:${Math.round(w)}px;height:${Math.round(h)}px`;
      wk.prepend(el);
    };
    /* achtergrond per dag: van het eerste tot het laatste vakje van die kolom, met ruimte links voor de lijntjes */
    const head = wk.querySelectorAll('.wkh');
    head.forEach((h, di) => {
      const cells = [...wk.querySelectorAll(`[data-c^="${di}:"]`)].map(c => c.getBoundingClientRect());
      if (!cells.length) return;
      /* breedte uit de vakjes (de dagnaam is iets verschoven, zie .wk.cmpw .wkh), hoogte vanaf de dagnaam */
      const hr = h.getBoundingClientRect(), left = Math.min(...cells.map(r => r.left)), right = Math.max(...cells.map(r => r.right));
      const bottom = Math.max(...cells.map(r => r.bottom));
      add('daybg' + (di % 2 ? ' alt' : ''), left - 12, hr.top - 6, right - left + 13, bottom - hr.top + 9);
    });
    /* de lijntjes: allebei links van de vakjes van die dag, eerst jij (geel), dan de ander (paars) */
    spans.forEach(s => [['ik', s.ik, 10], ['hij', s.hij, 6]].forEach(([who, r, dx]) => {
      if (!r) return;
      const a = rectOf(s.di, r[0]), b = rectOf(s.di, r[1]);
      if (!a || !b) return;
      add('spanbar ' + who, a.left - dx, a.top, 3, b.bottom - a.top);
    }));
  }
  function placeShort(root) {
    const wk = (root || main).querySelector('.wk');
    if (!wk) return;
    /* eerst alles opmeten, dan schrijven (anders rekende de browser na elk vakje de hele tabel opnieuw uit) */
    /* need: hoogte van wat erin staat (vak, lokaal, tijd), zodat de tijd nooit wordt afgesneden */
    const need = cell => { const k = [...cell.children].filter(x => getComputedStyle(x).position !== 'absolute'); return k.reduce((s, x) => s + x.offsetHeight, 0) + 4; };
    const todo = [...wk.querySelectorAll('.wkc[data-kort]')].map(cell => ({ cell, ka: +cell.dataset.ka, kb: +cell.dataset.kb, day: String(cell.dataset.les || cell.dataset.ou || '').split(':')[0], top: weekY(wk, +cell.dataset.ka), bottom: weekY(wk, +cell.dataset.kb, true), off: cell.offsetTop, min: need(cell) }))
      .filter(t => t.top != null && t.bottom != null);
    if (!todo.length) return;
    /* alle verkorte vakjes even hoog, met overal dezelfde ruimte ertussen. Op tijd uitgerekend werden ze 33 tot 38 px,
       omdat de uren links niet even lang zijn (50 of 45 minuten). Hoogte: het gemiddelde, maar minstens wat erin staat */
    const GAP = 3;
    const H = Math.max(26, ...todo.map(t => t.min), Math.round(todo.reduce((s, t) => s + (t.bottom - t.top - GAP), 0) / todo.length));
    const byDay = {};
    todo.forEach(t => { (byDay[t.day] = byDay[t.day] || []).push(t); });
    Object.values(byDay).forEach(col => {
      col.sort((a, b) => a.ka - b.ka);
      let prev = null;
      col.forEach(t => {
        /* direct na de vorige les: precies GAP eronder. Na een pauze: weer op de tijd (maar nooit over de vorige heen) */
        const top = prev && t.ka <= prev.kb ? prev.y + H + GAP : Math.max(t.top, prev ? prev.y + H + GAP : -Infinity);
        t.cell.style.minHeight = t.cell.style.height = H + 'px';
        t.cell.style.transform = `translateY(${Math.round(top - t.off + 1)}px)`;
        prev = { y: top, kb: t.kb };
      });
    });
  }
  /* zachte achtergrond achter de kolom van vandaag (eigen rooster en dat van iemand anders) */
  function todayCol(wk) {
    wk.querySelectorAll(':scope > .todaycol').forEach(el => el.remove());
    const th = wk.querySelector('.wkh.today');
    if (!th) return;
    const last = [...wk.children].pop();
    const col = document.createElement('div');
    col.className = 'todaycol';
    col.style.cssText = `left:${th.offsetLeft - 2}px;width:${th.offsetWidth + 4}px;top:${th.offsetTop - 4}px;height:${last.offsetTop + last.offsetHeight - th.offsetTop + 8}px`;
    wk.prepend(col);
  }
  function placeNowLine() {
    const n = now(), mins = n.getHours() * 60 + n.getMinutes();
    const wk = main.querySelector('.wk');
    const box = wk || main.querySelector('.swipe-area');
    if (!box) return;
    box.querySelectorAll('.nowline, .nowdot, .todaycol').forEach(el => el.remove());
    box.style.position = 'relative';
    const th = wk && wk.querySelector('.wkh.today');
    if (wk && !th) return; /* vandaag staat niet in deze week */
    /* week: de tijdas links (verkorte vakjes staan daar ook op hun echte tijd); dag: de lessen zelf */
    const rows = [...box.querySelectorAll(wk ? '.wku[data-a]' : '.les[data-a]')];
    if (wk) todayCol(wk);
    if (!rows.length) return;
    let y = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], a = +r.dataset.a, b = +r.dataset.b;
      if (mins >= a && mins < b) { y = r.offsetTop + (mins - a) / (b - a) * r.offsetHeight; break; }
      const nx = rows[i + 1];
      if (nx && mins >= b && mins < +nx.dataset.a) { y = (r.offsetTop + r.offsetHeight + nx.offsetTop) / 2; break; }
    }
    if (y == null) return;
    /* valt "nu" in een pauze: precies op het midden van de pauzeregel, en dan de grijze lijntjes van die regel weg
       (anders liepen er twee lijnen net niet op dezelfde hoogte langs de tekst) */
    box.querySelectorAll('.wkp.hasnow, .pz.hasnow').forEach(p => p.classList.remove('hasnow'));
    const pz = [...box.querySelectorAll(wk ? '.wkp' : '.pz')].find(p => y >= p.offsetTop - 6 && y <= p.offsetTop + p.offsetHeight + 6);
    if (pz) { y = pz.offsetTop + pz.offsetHeight / 2; pz.classList.add('hasnow'); }
    const line = document.createElement('div');
    line.className = 'nowline';
    line.style.top = Math.round(y) + 'px';
    const axis = wk && wk.querySelector('.wku');
    let dotX = 0;
    if (wk) { line.style.left = (axis.offsetLeft + axis.offsetWidth) + 'px'; dotX = th.offsetLeft + 3; } /* bolletje links in de kolom van vandaag, zodat vak en lokaal vrij blijven */
    box.appendChild(line);
    /* het bolletje is een los stukje dat altijd bovenop ligt: het streepje loopt onder een pauzetekst door, het bolletje
       blijft zichtbaar (ook als vandaag een middelste dag is en de tekst daar precies staat) */
    const dot = document.createElement('div');
    dot.className = 'nowdot';
    dot.style.top = Math.round(y) + 'px';
    dot.style.left = dotX + 'px';
    box.appendChild(dot);
  }

  /* lestijden van school (ichthuscollege.nl → Lestijden en vakanties); verkort o.a. tijdens rapportvergaderingen */
  const LESTIJDEN = {
    gewoon: ['08:00-08:50', '08:50-09:35', '09:35-10:20', '10:40-11:25', '11:25-12:20', '12:20-13:05', '13:25-14:10', '14:10-14:55', '14:55-15:40', '15:40-16:25'],
    verkort: ['08:00-08:35', '08:35-09:10', '09:10-09:45', '09:45-10:20', '10:35-11:10', '11:10-11:45', '11:45-12:20', '12:20-12:55', '12:55-13:30', '13:30-14:05']
  };
  function lestijdenSheet() {
    const m = document.createElement('div');
    m.className = 'modal';
    const row = (i) => `<tr><td>${i + 1}e uur</td><td>${LESTIJDEN.verkort[i].replace('-', ' – ')}</td><td class="muted">${LESTIJDEN.gewoon[i].replace('-', ' – ')}</td></tr>`;
    m.innerHTML = `<div class="sheet"><h3>Verkorte lestijden</h3>
      <p class="small muted">Lessen van 35 minuten, bijvoorbeeld tijdens rapportvergaderingen. Pauze van 10.20 tot 10.35.</p>
      <table class="lt"><tr><th></th><th>Verkort</th><th>Gewoon</th></tr>${LESTIJDEN.verkort.map((_, i) => row(i)).join('')}</table>
      <p class="small muted">Bron: de website van school → Lestijden en vakanties. De app volgt de tijden uit je rooster.</p>
      <button class="btn ghost" data-a="close">Sluiten</button></div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    app.appendChild(m);
  }

  /* ---------- tab: rooster ---------- */
  function toMin(t) { const m = /(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; }
  /* een les duurt 45 minuten (website van school). Staat een uur in het rooster langer (het 5e uur: 11:25–12:20), dan zit
     daar de etenspauze in: de les zelf eindigt na 45 minuten (12:10), daarna is het 10 minuten etenspauze */
  const LES_MIN = 45;
  function lesEnd(a, b) { return a != null && b != null && b - a >= LES_MIN + 8 ? a + LES_MIN : b; }
  const hhmm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  /* tijd van een les zoals je hem ziet: "11:25 - 12:10" in plaats van "11:25 - 12:20" */
  function lesTijd(tijd) {
    const [a, b] = String(tijd || '').split('-').map(toMin), e = lesEnd(a, b);
    return a == null || b == null || e === b ? (tijd || '') : hhmm(a) + ' - ' + hhmm(e);
  }
  async function renderRooster() {
    setHeader('Rooster');
    const mon = S.rMonday, key = mon.getTime();
    const shell = (body, raw) => { main.innerHTML = `<div class="pad">${weekNav(mon, 'r')}${outBar()}${raw ? body : `<div class="swipe-area">${body}</div>`}</div>`; bindWeekNav('rMonday', renderRooster); };
    if (!S.rooster[key] && !S.fresh['r' + key]) { const c = weekCache.get('r', key); if (c) { S.rooster[key] = c; refreshWeek('r', key, mon); } }
    if (!S.rooster[key]) {
      shell(skeleton('rooster'));
      spinning(true);
      try { S.rooster[key] = await loadRooster(mon); S.fresh['r' + key] = Date.now(); weekCache.set('r', key, S.rooster[key]); pushWidget(key); }
      catch (e) { spinning(false); if (S.tab !== 'rooster' || S.rMonday.getTime() !== key) return; if (e.message === 'login') { const nf = notFetched('r', key, 'rooster', m => { S.rMonday = m; renderRooster(); }, () => S.tab === 'rooster' && S.rMonday.getTime() === key, renderRooster); shell(nf.html); nf.bind(); return; } return shell(errBox(e)); }
      spinning(false);
      if (S.tab !== 'rooster' || S.rMonday.getTime() !== key) return;
    }
    const days = S.rooster[key];
    if (!days.length) return shell(emptyHtml('rooster', 'Geen lessen deze week', 'Misschien vakantie, of het rooster staat er nog niet.'));
    const today = dayStart(now());
    if (!S.rDay || !days.some(d => d.date === S.rDay)) {
      const t = days.find(d => sameDay(new Date(d.date), today));
      /* gevraagde dag staat niet in de week (bijv. vrijdag zonder lessen): dichtstbijzijnde dag kiezen */
      S.rDay = t ? t.date : S.rDay && S.rDay > days[days.length - 1].date ? days[days.length - 1].date : days[0].date;
    }
    const nowMin = now().getHours() * 60 + now().getMinutes();
    /* huiswerk van deze week (ook je eigen huiswerk): bij de les op de dag dat het af moet een labeltje HW.
       Nog niet geladen: stil ophalen, daarna wordt het rooster opnieuw getekend */
    const hwWeek = S.hw[key] || weekCache.get('hw', key);
    if (!S.hw[key] && !S.fresh['hw' + key] && !recentlyFailed('hw', key) && hwAllowed()) refreshWeek('hw', key, mon);
    const hwItems = (hwWeek || []).concat(ownHwWeek(mon));
    const hwFor = (d, l) => {
      const same = hwItems.filter(it => it.date && sameDay(new Date(it.date), new Date(d.date)) && String(it.vak || '').toLowerCase() === String(l.vak || '').toLowerCase());
      if (!same.length) return null;
      /* staat er een lesuur bij het huiswerk, dan bij dat uur; anders (of als dat uur er niet is) bij de eerste les van dat vak */
      const first = d.lessons.find(x => String(x.vak || '').toLowerCase() === String(l.vak || '').toLowerCase());
      const mine = same.filter(it => {
        const exact = it.uur && d.lessons.some(x => String(x.uur) === String(it.uur) && String(x.vak || '').toLowerCase() === String(l.vak || '').toLowerCase());
        return exact ? String(it.uur) === String(l.uur) : first === l;
      });
      if (!mine.length) return null;
      return { done: mine.every(hwIsDone), items: mine };
    };
    const hwTag = (d, l) => { const h = hwFor(d, l); return h ? `<span class="tag hwt${h.done ? ' done' : ''}">${h.done ? '✓ ' : ''}HW</span>` : ''; };
    const hwBadge = (d, l) => { const h = hwFor(d, l); return h ? `<u class="hwb${h.done ? ' done' : ''}">HW</u>` : ''; };
    /* in het venster van een les: het huiswerk voor die les, met een knop naar Huiswerk */
    const hwSheetHtml = (d, l) => {
      const h = hwFor(d, l);
      if (!h) return '';
      return `<div class="setting-h sub">Huiswerk</div>` + h.items.map(it => {
        const ok = hwIsDone(it);
        const tags = `${it.toets ? '<span class="tag">TOETS</span> ' : ''}${it.own ? '<span class="tag dim">EIGEN</span> ' : ''}`, okTag = ok ? ' <span class="tag dim">✓ GEMAAKT</span>' : '';
        return `<div class="hw-in-les${ok ? ' isdone' : ''}">${hwText('les-' + it.id, it.onderwerp || 'Huiswerk', it.huiswerk, t => `<div class="t">${tags}<b>${t}</b>${okTag}</div>`, x => `<div class="txt">${x}</div>`)}</div>`;
      }).join('') + '<button class="linkbtn" data-a="tohw" style="border-bottom:0">Naar Huiswerk ›</button>';
    };
    /* nog geen rooster: de hele week (nu of later) zonder één les. Dan is het geen "vrij", tenzij er een vakantie of
       vrije dag in de jaaragenda staat (die laten we gewoon zien) */
    const noRooster = days.every(d => !d.lessons.length) && addDays(mon, 7).getTime() > today.getTime();
    const lessonsHtml = (d, compact) => {
      const isToday = sameDay(new Date(d.date), today);
      if (!d.lessons.length) {
        const why = dayReason(d.date);
        /* de hele week leeg en geen vakantie of vrije dag: het rooster is er nog niet (niet "vrij") */
        if (!why && noRooster) return `<div class="free">${emptyIcon('rooster')}<b>Nog geen rooster</b><span>Het rooster voor deze dag is er nog niet</span></div>`;
        return `<div class="free">${emptyIcon('vrij')}<b>Vrij</b>${why ? `<span>${esc(why)}</span>` : '<span>Geen lessen deze dag</span>'}</div>`;
      }
      let out = '', prevUur = null;
      d.lessons.forEach(l => {
        const u = parseInt(l.uur, 10);
        /* tussen de vorige les en deze: tussenuren en pauzes in de goede volgorde, bijv. 4 · tussenuur · Etenspauze, 10 min ·
           tussenuur · 2e pauze · 7 (pauzes klein, met een lijntje) */
        if (prevUur != null && !isNaN(u) && u > prevUur) {
          let free = 0;
          const flush = () => { if (free) out += `<div class="gap">${free === 1 ? 'tussenuur' : free + ' tussenuren'}</div>`; free = 0; };
          for (let k = prevUur; k < u; k++) {
            const p = breakAfter(k);
            if (p) { flush(); out += `<div class="pz"><span>${esc(p)}</span></div>`; }
            if (k + 1 < u) free++;
          }
          flush();
        }
        if (!isNaN(u)) prevUur = u;
        const [a, b0] = (l.tijd || '').split('-').map(toMin), b = lesEnd(a, b0); /* einde van de les zelf (zonder etenspauze) */
        const now = isToday && a != null && b != null && nowMin >= a && nowMin < b;
        const gone = isToday && b != null && nowMin >= b;
        /* keuze-uur: gestippeld vakje "Keuze: WI", met een slotje als inschrijven nu niet kan (zoals in Zermelo) */
        if (l.keuze) {
          out += `<div class="card-box les keuze${compact ? ' compact' : ''}${gone ? ' gone' : ''}${d.date < today.getTime() ? ' pastday' : ''}" data-les="${days.indexOf(d)}:${d.lessons.indexOf(l)}" role="button">
            <div class="uur"><b>${esc(l.uur || '–')}</b>${l.keuze.dicht ? `<i class="kz-lock" aria-label="Inschrijven nu niet mogelijk">${ICONS.lock}</i>` : ''}</div>
            <div class="wat"><b>Keuze: <span class="kz-vak">${esc(l.keuzeVak ? l.keuzeVak.toUpperCase() : '?')}</span></b><span>${esc(lesTijd(l.tijd))}${l.keuze.dicht ? ' · inschrijven kan nu niet' : ' · kies in Zermelo'}</span></div>
            <div class="lok">${esc(l.lokaal || '–')}</div></div>`;
          return;
        }
        const uitval = l.uitval || /vervall|cancel|uitval/i.test(l.status || '');
        const note = [l.wijziging, l.opmerking].filter(Boolean).join(' · ');
        /* project (bijv. "Beroepenmarkt"): opvallend, met het label PROJECT en de naam van het project */
        const proj = l.project && !uitval;
        const titel = proj ? `<span class="tag pj">PROJECT</span> ${esc(l.projNaam || 'Project')}` : `${emoji(l.vak)} ${esc(vakName(l.vak))}`;
        out += `<div class="card-box les${compact ? ' compact' : ''}${now && !uitval ? ' now' : ''}${gone ? ' gone' : ''}${d.date < today.getTime() ? ' pastday' : ''}${uitval ? ' vervallen' : ''}${proj ? ' proj' : ''}"${isToday && a != null && b != null ? ` data-a="${a}" data-b="${b}"` : ''}>
          <div class="uur"><b>${esc(l.uur || '–')}</b></div>
          <div class="wat"><b>${titel} ${uitval ? '<span class="tag red">UITVAL</span>' : l.type === 'exam' ? '<span class="tag">TOETS</span>' : l.tijdAnders || l.nieuw ? '<span class="tag">GEWIJZIGD</span>' : ''} ${hwTag(d, l)}</b><span>${esc(lesTijd(l.tijd))}${l.docent ? ' · ' + (proj ? esc(l.docent) : docBtn(l.docent)) : ''}</span></div>
          <div class="lok${l.lokaalAnders ? ' changed' : ''}">${esc(l.lokaal || '–')}${l.wasLokaal ? `<small>was ${esc(l.wasLokaal)}</small>` : ''}</div>
          ${note ? `<div class="note">${esc(note)}</div>` : ''}</div>`;
      });
      return out;
    };
    /* eigen reminders van die dag, onderaan het rooster */
    const remHtml = (date, title) => {
      const list = ownRem.on(date);
      if (!list.length) return '';
      const isToday = sameDay(new Date(date), today), nu = now();
      return `<div class="day-h">${title}</div>` + list.map(({ r, t }) => `<button class="card-box remc${t <= nu ? ' gone' : ''}" data-rem="${esc(r.id)}">
        <span class="rt">${pad(t.getHours())}:${pad(t.getMinutes())}</span><span class="rx"><b>${esc(r.text)}</b>${r.rep !== 'none' ? `<small>${esc(ownRemLabel(r).split(' · ')[0])}</small>` : ''}</span></button>`).join('');
    };
    /* reminders in het weekend: geen roosterdag, dus een eigen vakje met duidelijk erbij welke dag.
       'na' = het weekend na deze week, 'voor' = het weekend van nu als je al naar volgende week kijkt */
    const weekendHtml = which => {
      const at = n => { const x = new Date(mon); x.setDate(x.getDate() + n); return x; };
      const wdays = [];
      if (which !== 'na' && today < mon) [at(-2), at(-1)].forEach(x => { if (x >= today) wdays.push(x); });
      if (which !== 'voor') wdays.push(at(5), at(6));
      const nu = now();
      return wdays.map(x => {
        const list = ownRem.on(x);
        if (!list.length) return '';
        return `<div class="card-box wkend"><div class="wkend-h"><span class="tag">${x.getDay() === 6 ? 'ZATERDAG' : 'ZONDAG'}</span><span>${x.getDate()} ${MONTH_FULL[x.getMonth()]}${sameDay(x, today) ? ' · vandaag' : ''}</span></div>
          ${list.map(({ r, t }) => `<button class="wkend-r${t <= nu ? ' gone' : ''}" data-rem="${esc(r.id)}"><b>${pad(t.getHours())}:${pad(t.getMinutes())}</b><span>${esc(r.text)}</span></button>`).join('')}</div>`;
      }).join('');
    };
    let html = nowCardHtml(days) + `<div class="seg">${[['dag', 'Dag'], ['week', 'Week']].map(([k, l]) => `<button class="${S.rView === k ? 'on' : ''}" data-rv="${k}">${l}</button>`).join('')}</div>`;
    /* tijden per lesuur, pauzes en verkorte dagen (zelfde berekening als bij het rooster van iemand anders) */
    const { hm, uurAB, uurTijdOf, breakAfter, shortDay, tijdOp } = weekTimes(days);
    if (S.rView === 'week') {
      /* roostertabel: dagen naast elkaar, lesuren als rijen */
      const uren = [...new Set(days.flatMap(d => d.lessons.map(l => parseInt(l.uur, 10)).filter(u => !isNaN(u))))].sort((a, b) => a - b);
      const rows = uren.length ? Array.from({ length: uren[uren.length - 1] - uren[0] + 1 }, (_, i) => uren[0] + i) : [];
      /* tijden links naast een uur; heeft niemand les dat uur deze week, dan de lestijden van school */
      const tijdVan = u => { const ab = uurTijdOf(u); return ab ? `<small>${hm(ab[0])}</small><small class="end">${hm(lesEnd(ab[0], ab[1]))}</small>` : ''; };
      /* het weekend van nu (je kijkt al naar volgende week) bovenaan, want dat is vandaag of morgen */
      html += `<div class="swipe-area">${weekendHtml('voor')}<div class="wk" style="grid-template-columns: 38px repeat(${days.length}, 1fr)"><div></div>`;
      days.forEach(d => { const x = new Date(d.date); html += `<div class="wkh${sameDay(x, today) ? ' today' : ''}">${DAYS_SHORT[x.getDay()]}<b>${x.getDate()}</b>${d.lessons.length ? (shortDay(d) ? '<i class="wfree vk" data-lestijden>verkort ⓘ</i>' : d.lessons.some(l => l.project && !l.uitval) ? '<i class="wfree pj">project</i>' : '') : noRooster && !dayReason(d.date) ? '<i class="wfree">–</i>' : '<i class="wfree">vrij</i>'}</div>`; });
      rows.forEach((u, ri) => {
        /* pauze vóór dit uur: een smalle rij over de hele breedte */
        if (ri > 0) { const p = breakAfter(rows[ri - 1]); if (p) html += `<div class="wkp"><span>${esc(p)}</span></div>`; }
        const ab = uurTijdOf(u);
        html += `<div class="wku"${ab ? ` data-a="${ab[0]}" data-b="${lesEnd(ab[0], ab[1])}"` : ''}><b>${u}</b>${tijdVan(u)}</div>`;
        days.forEach((d, di) => {
          const ls2 = d.lessons.filter(l => parseInt(l.uur, 10) === u);
          if (!ls2.length) { html += '<div class="wkc empty"></div>'; return; }
          /* meerdere lessen op hetzelfde uur (bijv. GS valt uit, BO komt ervoor in de plaats): de les die doorgaat in het vakje */
          const l = ls2.find(x => !x.uitval && !x.keuze) || ls2.find(x => !x.uitval) || ls2[0], uit = l.uitval || /vervall|cancel|uitval/i.test(l.status || '');
          /* keuze-uur: gestippeld vakje "KEUZE" met het vak (of de vakken) waaruit je kunt kiezen */
          if (l.keuze) {
            html += `<button class="wkc keuze${d.date < today.getTime() ? ' past' : ''}" data-les="${di}:${d.lessons.indexOf(l)}"><b>KEUZE</b><span>${esc((l.keuzeVak || '').toUpperCase().slice(0, 7))}</span>${l.keuze.dicht ? `<i class="kz-lock">${ICONS.lock}</i>` : ''}</button>`;
            return;
          }
          const isToday = sameDay(new Date(d.date), today);
          const [a, b] = tijdOp(d, l);
          const abN = uurAB(u), sd = shortDay(d);
          const now = isToday && a != null && b != null && nowMin >= a && nowMin < lesEnd(a, b); /* (tijdens de etenspauze is de les al voorbij) */
          /* verkorte les: het vakje is naar verhouding lager (bijv. 35 van de 50 minuten), en de begintijd staat erbij */
          const kort = a != null && b != null && abN && sd && b - a < abN[1] - abN[0];
          const kortH = kort ? Math.max(30, Math.round(48 * (b - a) / (abN[1] - abN[0]))) : 0;
          html += `<button class="wkc${d.date < today.getTime() ? ' past' : ''}${uit ? ' uit' : ''}${l.type === 'exam' ? ' exam' : ''}${now && !uit ? ' now' : ''}${l.lokaalAnders || l.tijdAnders || l.wijziging ? ' chg' : ''}${l.project && !uit ? ' proj' : ''}" data-les="${di}:${d.lessons.indexOf(l)}"${kort ? ` style="min-height:${kortH}px;height:${kortH}px;align-self:start" data-kort data-ka="${a}" data-kb="${b}"` : ''}${isToday && a != null && b != null ? ` data-today data-a="${a}" data-b="${b}"` : ''}>
            <b>${esc(l.vak.toUpperCase().slice(0, 5))}</b><span>${esc((l.lokaal || '').split(',')[0])}</span>${kort ? `<em class="wkt">${hm(a)}–${hm(b)}</em>` : ''}${ls2.length > 1 ? '<i>+' + (ls2.length - 1) + '</i>' : ''}${hwBadge(d, l)}</button>`;
        });
      });
      /* reminders: onder elke dag een eigen vakje, met wat ruimte tussen de lessen en de reminders */
      const remDays = days.map(d => ownRem.on(d.date));
      if (remDays.some(l => l.length)) {
        const nu = now();
        html += `<div class="wkr-l" aria-label="Reminders">${ICONS.bell}</div>`;
        remDays.forEach((l, di) => {
          const isToday = sameDay(new Date(days[di].date), today);
          html += `<div class="wkr${l.length ? '' : ' none'}">${l.map(({ r, t }) => `<button class="wkri${t <= nu ? ' gone' : ''}" data-rem="${esc(r.id)}"><b>${pad(t.getHours())}:${pad(t.getMinutes())}</b><span>${esc(r.text)}</span></button>`).join('')}</div>`;
        });
      }
      html += '</div>';
      const frees = days.filter(d => !d.lessons.length && !(noRooster && !dayReason(d.date)));
      if (frees.length) html += frees.map(d => { const why = dayReason(d.date); return `<div class="free small-free"><b>Vrij · ${esc(niceDay(new Date(d.date)))}</b>${why ? `<span>${esc(why)}</span>` : ''}</div>`; }).join('');
      const other = days.flatMap(d => d.lessons.filter(l => isNaN(parseInt(l.uur, 10))).map(l => [d, l]));
      if (other.length) html += `<div class="day-h">Overig</div>` + other.map(([d, l]) => `<div class="card-box small">${esc(niceDay(new Date(d.date)))} · ${esc(lesTijd(l.tijd))} · ${esc(l.vak)}${l.lokaal ? ' · ' + esc(l.lokaal) : ''}${l.uitval ? ' · <b style="color:var(--red)">uitval</b>' : ''}</div>`).join('');
      if (!rows.length && !other.length) html += noRooster && days.some(d => !dayReason(d.date))
        ? emptyHtml('rooster', 'Nog geen rooster', 'Het rooster voor deze week is er nog niet. Kijk later nog eens.')
        : emptyHtml('rooster', 'Geen lessen deze week', '');
      html += weekendHtml('na');
      html += '<p class="small muted" style="text-align:center;margin-top:4px">Tik op een les voor details</p></div>';
    } else {
      const day = days.find(d => d.date === S.rDay);
      const dd = new Date(day.date);
      html += `<div class="seg">${days.map(d => { const x = new Date(d.date); return `<button class="${d.date === S.rDay ? 'on' : ''}" data-day="${d.date}">${DAYS_SHORT[x.getDay()]} ${x.getDate()}${d.lessons.some(l => l.uitval) ? ' •' : ''}</button>`; }).join('')}</div>
        <div class="swipe-area">${day.date === days[0].date ? weekendHtml('voor') : ''}<div class="day-h${sameDay(dd, today) ? ' today' : ''}">${esc(niceDay(dd))}, ${day.lessons.length ? (n => n ? n + ' ' + (n === 1 ? 'les' : 'lessen') : 'alleen keuze-uren')(day.lessons.filter(l => !l.keuze).length) +(shortDay(day) ? ' <button class="vkbtn" data-lestijden>verkort ⓘ</button>' : '') : noRooster && !dayReason(day.date) ? 'nog geen rooster' : 'vrij'}</div>${lessonsHtml(day, false)}${remHtml(day.date, 'Reminders')}${day.date === days[days.length - 1].date ? weekendHtml('na') : ''}</div>`;
    }
    html += laterUpdateHtml();
    if (!zm && !DEMO) html += `<div class="card-box"><div class="setting-h">Koppel Zermelo voor uitval</div>
      <p class="small muted">Dit rooster komt nu van het portaal en laat geen uitval zien. Koppel Zermelo om uitval, lokaalwijzigingen en meldingen te krijgen.</p>
      <div class="row" style="margin-top:10px;justify-content:flex-start"><button class="btn" data-a="zm">Zermelo koppelen</button></div></div>`;
    else html += `<p class="small muted" style="text-align:center;margin-top:6px"><span class="zm-mark">Rooster uit <img src="${ASSET('zermelo.svg')}" alt="Zermelo"></span></p>`;
    shell(html, true);
    S.lesSig = lessonSig();
    placeShort();
    placeNowLine();
    main.querySelectorAll('[data-lestijden]').forEach(b => { b.onclick = e => { e.stopPropagation(); lestijdenSheet(); }; });
    main.querySelectorAll('[data-day]').forEach(b => { b.onclick = () => { S.rDay = +b.dataset.day; renderRooster(); }; });
    main.querySelectorAll('[data-les]').forEach(b => {
      b.onclick = () => {
        const [di, li] = b.dataset.les.split(':').map(Number);
        const d = days[di], l = d.lessons[li];
        const m = document.createElement('div');
        m.className = 'modal';
        /* keuze-uur: de lessen waaruit je kunt kiezen, en of inschrijven nu kan (dat doe je in Zermelo zelf) */
        if (l.keuze) {
          m.innerHTML = `<div class="sheet"><h3>Keuze-uur ${l.keuze.dicht ? `<span class="tag">${ICONS.lock} DICHT</span>` : ''}</h3>
            <div class="listrow"><span class="muted">Wanneer</span><b>${esc(niceDay(new Date(d.date)))} · ${esc(l.uur ? l.uur + 'e uur' : '')}</b></div>
            <div class="listrow"><span class="muted">Tijd</span><b>${esc(lesTijd(l.tijd))}</b></div>
            ${l.keuze.opties.map(o => `<div class="listrow"><span class="muted">Te kiezen</span><b>${esc(vakName(o.vak))}${o.lok ? ' · ' + esc(o.lok) : ''}${o.doc ? ' · ' + docBtn(o.doc) : ''}</b></div>`).join('')}
            <p class="small muted" style="margin-top:6px">${l.keuze.dicht ? esc(l.keuze.status || 'Inschrijven is op dit moment niet mogelijk.') + ' ' : ''}Je bent hier (nog) niet voor ingeschreven. Inschrijven doe je in Zermelo; daarna staat de les gewoon in je rooster.</p>
            <button class="btn ghost" data-a="close">Sluiten</button></div>`;
          m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
          app.appendChild(m);
          return;
        }
        m.innerHTML = `<div class="sheet"><h3>${l.project ? `<span class="tag pj">PROJECT</span> ${esc(l.projNaam || 'Project')}` : `${emoji(l.vak)} ${esc(vakName(l.vak))}`} ${l.uitval ? '<span class="tag red">UITVAL</span>' : ''}</h3>
          <div class="listrow"><span class="muted">Wanneer</span><b>${esc(niceDay(new Date(d.date)))} · ${esc(l.uur ? l.uur + 'e uur' : '')}</b></div>
          <div class="listrow"><span class="muted">Tijd</span><b>${esc(lesTijd(l.tijd))}</b></div>
          <div class="listrow"><span class="muted">Lokaal</span><b>${esc(l.lokaal || '–')}${l.wasLokaal ? ` <span class="muted" style="font-weight:500">(was ${esc(l.wasLokaal)})</span>` : ''}</b></div>
          ${l.docent ? `<div class="listrow"><span class="muted">Docent</span><b>${docBtn(l.docent, true)}</b></div>` : ''}
          ${l.wijziging || l.opmerking ? `<div class="listrow"><span class="muted">Wijziging</span><b>${esc([l.wijziging, l.opmerking].filter(Boolean).join(' · '))}</b></div>` : ''}
          ${d.lessons.filter(x => x !== l && x.uur && x.uur === l.uur && x.vak).map(x => `<div class="listrow"><span class="muted">Ook dit uur</span><b>${esc(vakName(x.vak))}${x.uitval ? ' <span class="tag red">UITVAL</span>' : x.lokaal ? ' · ' + esc(x.lokaal) : ''}</b></div>`).join('')}
          ${hwSheetHtml(d, l)}
          <button class="btn ghost" data-a="close">Sluiten</button></div>`;
        m.addEventListener('click', e => {
          if (e.target.closest('[data-a=tohw]')) { m.remove(); S.hwMonday = mon; go('huiswerk'); return; }
          if (e.target === m || e.target.closest('[data-a=close]')) m.remove();
        });
        app.appendChild(m);
      };
    });
    /* reminder aantikken: aanpassen of verwijderen (een eenmalige die al geweest is niet meer) */
    main.querySelectorAll('[data-rem]').forEach(b => {
      b.onclick = () => {
        const cur = ownRem.get().find(r => r.id === b.dataset.rem);
        if (!cur || cur.fired || (cur.rep === 'none' && cur.at <= Date.now())) return toast('Deze reminder is al geweest');
        /* de lijst pas bij opslaan opnieuw lezen: ging er net een reminder af, dan blijft dat bewaard */
        ownRemSheet(cur, r => { const all = ownRem.get(); ownRem.set(r ? all.map(x => x.id === r.id ? r : x) : all.filter(x => x.id !== cur.id)); renderRooster(); });
      };
    });
    main.querySelectorAll('[data-rv]').forEach(b => { b.onclick = () => { S.rView = b.dataset.rv; ls.set('cp:rview', S.rView); renderRooster(); }; });
    const zb = main.querySelector('[data-a=zm]');
    if (zb) zb.onclick = () => zermeloSheet(); /* niet de klik doorgeven: die telde als "eerste keer" */
    const lu = main.querySelector('[data-a=laterupd]');
    if (lu) lu.onclick = () => { const u = laterUpdate(); if (u) updSheet(u); };
  }
  /* "Later herinneren" gekozen bij een gewone update: tot die tijd onderaan het rooster een vakje om toch nu bij te werken */
  function laterUpdate() {
    const sn = ls.get('cp:updSnooze', null), u = ls.get('cp:updFound', null), cur = appVer();
    if (!sn || !u || !cur || sn.v !== u.v || Date.now() >= sn.until || /-(canary|beta)\./.test(u.v) || !newer(u.v, cur)) return null;
    return u;
  }
  function laterUpdateHtml() {
    const u = laterUpdate();
    return u ? `<button class="setrow" data-a="laterupd" style="margin-top:14px;border:1px solid var(--line);border-radius:16px;padding:12px 16px"><span class="sr-t"><b>Update beschikbaar: ${esc(u.v)}</b><small>Je koos later. Tik om nu bij te werken.</small></span><span class="go">›</span></button>` : '';
  }

  function zermeloSheet(first) {
    const m = document.createElement('div');
    m.className = 'modal zm';
    const sso = !!(Native && Native.zermeloSso);
    m.innerHTML = `<div class="sheet"><h3>Zermelo koppelen</h3>${first ? '<p class="small" style="color:var(--fg2)">Je rooster komt uit Zermelo. Koppel het nu, dan zie je meteen je echte rooster met uitval en lokaalwijzigingen.</p>' : ''}
      ${sso ? `<p class="small muted">Log in met je schoolaccount, net als via de Zermelo-link op het portaal.</p>
      <button class="btn" data-a="sso">Inloggen met schoolaccount</button>
      <div class="zerr"></div>
      <details class="small" style="color:var(--fg2)"><summary style="cursor:pointer">Of koppel met een koppelcode</summary>` : '<div class="zerr"></div>'}
      <ol class="small" style="margin:10px 0 0;padding-left:18px;color:var(--fg2);display:grid;gap:6px">
        <li>Open Zermelo (<b>ichthus.zportal.nl</b>) en log in.</li>
        <li>Ga in het menu naar <b>Koppelingen</b> en kies <b>Koppel App</b>.</li>
        <li>Vul de <b>schoolnaam</b> en <b>koppelcode</b> hieronder in.</li></ol>
      <label class="lbl fld">Schoolnaam</label><input type="text" data-f="school" value="${esc(zm ? zm.school : 'ichthus')}" autocapitalize="off" autocomplete="off">
      <label class="lbl fld">Koppelcode</label><input type="text" inputmode="numeric" data-f="code" placeholder="123 456 789 012">
      <div class="row" style="margin-top:12px"><button class="btn ${sso ? 'ghost' : ''}" data-a="go">Koppelen met code</button></div>
      ${sso ? '</details>' : ''}
      <button class="btn ghost" data-a="close">${first ? 'Later' : 'Annuleren'}</button></div>`;
    const err = m.querySelector('.zerr');
    m.querySelector('[data-a=close]').onclick = () => m.remove();
    const sb = m.querySelector('[data-a=sso]');
    /* "Koppelen…" blijft staan tot het gelukt is (dan gaat dit scherm vanzelf dicht) of mislukt (__cpZmFailed zet hem terug) */
    if (sb) sb.onclick = async () => {
      if (sb.disabled) return;
      sb.textContent = 'Koppelen…';
      sb.disabled = true;
      err.innerHTML = '';
      const reset = () => { sb.textContent = 'Inloggen met schoolaccount'; sb.disabled = false; };
      try { await zermeloSso(false); } catch (e) { err.innerHTML = errBox(e); reset(); return; }
      setTimeout(() => { if (m.isConnected) reset(); }, 60000); /* nooit voor altijd blijven hangen */
    };
    m.addEventListener('click', e => { if (e.target === m) m.remove(); });
    m.querySelector('[data-a=go]').onclick = async () => {
      const b = m.querySelector('[data-a=go]');
      b.textContent = 'Bezig…';
      err.innerHTML = '';
      try {
        await zermeloLink(m.querySelector('[data-f=school]').value, String(m.querySelector('[data-f=code]').value));
        m.remove();
        S.rooster = {}; S.fresh = {}; try { localStorage.removeItem('cp:wk:r'); } catch (e) {}
        S.rDay = null;
        if (S.tab === 'rooster') renderRooster(); else if (S.tab === 'meer') renderMore();
      } catch (e) {
        err.innerHTML = errBox(e);
        b.textContent = 'Koppelen met code';
      }
    };
    app.appendChild(m);
  }

  /* ---------- tab: meer ---------- */
  /* ---------- thema's kiezen (eigen scherm, zodat Meer niet vol foto's staat) ---------- */
  /* app-icoon op je startscherm */
  /* C.R.H in ronde letters: wit op zwart (standaard), zwart op wit, goud op zwart en goud op wit */
  const ICONS_APP = [['zwartkaal', 'Zwart'], ['kaal', 'Wit'], ['zwart', 'Goud op zwart'], ['default', 'Goud op wit']];
  const curIcon = () => { try { return Native && Native.getIcon ? Native.getIcon() : ls.get('cp:icon', 'zwartkaal'); } catch (e) { return 'zwartkaal'; } };
  const shownIcon = curIcon;
  const iconGrid = cur => `<div class="icgrid">${ICONS_APP.map(([k, l]) => `<button class="icpick${cur === k ? ' on' : ''}" data-icon="${k}"><img src="${ASSET('icon-' + (k === 'default' ? 'wit' : k) + '.png')}" alt=""><span>${l}</span></button>`).join('')}</div>`;
  function setIcon(k) {
    ls.set('cp:icon', k);
    try { if (Native && Native.setIcon) Native.setIcon(k === 'default' ? 'Default' : k.charAt(0).toUpperCase() + k.slice(1)); } catch (e) {}
    buzz(12);
  }
  /* iPhone met een gratis Apple ID: de app werkt 7 dagen, dan moet SideStore hem vernieuwen. Uitleg om dat 's nachts vanzelf te laten doen */
  const expiryMs = () => { try { return Native && Native.signExpiry ? +Native.signExpiry() || 0 : 0; } catch (e) { return 0; } };
  const expiryText = () => {
    const ms = expiryMs();
    if (!ms) return 'Elke paar nachten vanzelf via SideStore';
    const days = Math.floor((ms - Date.now()) / 864e5), d = new Date(ms);
    return (days < 1 ? 'Verloopt vandaag' : days === 1 ? 'Nog 1 dag' : 'Nog ' + days + ' dagen') + ' geldig (tot ' + d.getDate() + ' ' + MONTH_FULL[d.getMonth()] + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ')';
  };
  const refreshSteps = () => `<p class="small" style="color:var(--fg2)"><span class="tag">VERPLICHT</span> Met een gratis Apple ID werkt C.R.H 7 dagen. Daarna moet SideStore hem vernieuwen, anders opent hij niet meer. ${esc(expiryText())}.</p>
      <p class="small" style="color:var(--fg2)">Laat <b>LocalDevVPN</b> gewoon aan staan (hij werkt alleen binnen je telefoon en kost bijna geen batterij). Laat het vernieuwen dan 's nachts vanzelf gebeuren met de app <b>Opdrachten</b>, in 3 stappen:</p>
      <ol class="small" style="margin:0;padding-left:18px;color:var(--fg2);display:grid;gap:6px">
        <li>Open <b>Opdrachten</b> → <b>Automatisering</b> → <b>+</b> → <b>Tijdstip</b>.</li>
        <li>Kies <b>02:00</b>, herhaal <b>Wekelijks</b> en vink twee dagen aan (bijv. <b>maandag</b> en <b>donderdag</b>). Kies <b>Voer direct uit</b> → <b>Volgende</b>.</li>
        <li>Zoek <b>SideStore</b>, kies <b>Refresh All Apps</b> en tik op <b>Gereed</b>.</li></ol>
      <p class="small muted">SideStore doet het op de achtergrond; iOS legt hem daarna vanzelf weer stil, je hoeft niks af te sluiten. Je telefoon moet om 02:00 wel aan staan en internet hebben.</p>`;
  const openShortcuts = () => { try { Native.open('shortcuts://'); } catch (e) {} };
  /* eerst vragen of je het zeker weet (bij uitloggen en ontkoppelen); pas bij de rode knop gebeurt het echt */
  function confirmSheet(title, text, yes, onYes) {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>${esc(title)}</h3><p class="small muted">${esc(text)}</p>
      <div class="row"><button class="btn ghost" data-a="close" style="flex:1">Annuleren</button><button class="btn danger" data-a="yes" style="flex:1">${esc(yes)}</button></div></div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    m.querySelector('[data-a=yes]').onclick = () => { m.remove(); onYes(); };
    app.appendChild(m);
  }
  function sideStoreSheet() {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>Automatisch vernieuwen</h3>${refreshSteps()}
      <button class="btn" data-a="sc">Opdrachten openen</button><button class="btn ghost" data-a="close">Sluiten</button></div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    m.querySelector('[data-a=sc]').onclick = openShortcuts;
    app.appendChild(m);
  }
  /* eerste keer op iPhone (in plaats van de batterij-stap van Android): verplicht, eerst lezen en instellen */
  function askRefreshStep() {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>Automatisch vernieuwen</h3>${refreshSteps()}
      <p class="small muted">Je kunt dit later teruglezen bij Meer → Automatisch vernieuwen.</p>
      <div class="row"><button class="btn ghost" data-a="sc">Opdrachten openen</button><button class="btn" data-a="done" style="flex:1">Ik heb het ingesteld</button></div></div>`;
    m.querySelector('[data-a=sc]').onclick = openShortcuts;
    readFirst(m.querySelector('[data-a=done]'), () => { ls.set('cp:refreshAsked', 1); m.remove(); askWidgetStep(); }, 8);
    app.appendChild(m);
  }
  /* widget "volgende les": de app vraagt Android hem neer te zetten, anders uitleg hoe je hem zelf toevoegt */
  function widgetSheet() {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>Zien wat je hierna hebt</h3>
      <div data-wsize></div>
      <p class="small muted">Een widget op je ${IOS ? 'beginscherm of toegangsscherm' : 'startscherm'} met je les van nu of je volgende les, het lokaal en of er uitval is, ${IOS ? 'klein, middel of op je toegangsscherm' : 'in drie maten'}. Tik erop en je ziet je rooster.</p>
      <div class="ws-help" hidden><p class="small"><b>Zelf toevoegen:</b> houd een leeg plekje op je startscherm ingedrukt → <b>Widgets</b> → zoek <b>C.R.H</b> → sleep <b>Volgende les</b> naar je scherm.</p></div>
      <button class="btn" data-a="pin">Op startscherm zetten</button><button class="btn ghost" data-a="close">Sluiten</button></div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    if (IOS) {
      /* iPhone: een app kan zelf geen widget neerzetten, dus alleen de uitleg */
      m.querySelector('[data-wsize]').innerHTML = widgetPreview('');
      m.querySelector('.ws-help').outerHTML = IOS_WIDGET;
      m.querySelector('[data-a=pin]').remove();
      app.appendChild(m);
      return;
    }
    const kind = widgetSizePicker(m.querySelector('[data-wsize]'));
    m.querySelector('[data-a=pin]').onclick = () => {
      if (pinWidget(kind())) m.remove();
      else { m.querySelector('.ws-help').hidden = false; m.querySelector('[data-a=pin]').hidden = true; }
    };
    app.appendChild(m);
  }
  /* de widget in drie maten: keuze + voorbeeld; pinWidget(kind) zet hem neer (true = gelukt) */
  const WIDGET_SIZES = [['wide3', '3x1', ''], ['square', '2x2', 'sq'], ['wide4', '4x1', 'wd']];
  /* zoals NextLessonWidget: in alle maten bovenaan wanneer (met het uur), het vak met het lokaal ernaast,
     en wat en waar je daarna hebt. wt = achtergrond van de widget (zwart of wit) */
  const widgetTheme = () => ls.get('cp:wtheme', 'dark') === 'light' ? 'light' : 'dark';
  /* accentkleur van de widget: een eigen kleur (Meer → Thema → Widget), of anders dezelfde als de app */
  function widgetAccent() { const c = ls.get('cp:waccent', null); return /^#[0-9a-f]{6}$/i.test(c || '') ? c : accent; }
  /* widget meteen bijwerken: achtergrond en accentkleur */
  /* hoe dicht de achtergrond van de widget is, in procenten (100 = dicht, 0 = helemaal doorzichtig) */
  function widgetAlpha() { const a = +ls.get('cp:walpha', 100); return isNaN(a) ? 100 : Math.max(0, Math.min(100, a)); }
  function widgetLook() { try { if (Native && Native.setWidgetLook) Native.setWidgetLook(widgetTheme(), widgetAccent(), widgetAlpha()); } catch (e) {} }
  const widgetPreview = (cls, wt) => {
    const lt = (wt || widgetTheme()) === 'light' ? ' lt' : '';
    const st = ` style="--accent:${widgetAccent()};--wa:${widgetAlpha()}%"`; /* het voorbeeld in de kleur en doorzichtigheid van de widget */
    return `<div class="wpw">` + (cls === 'wd'
      ? `<div class="wprev ${cls}${lt}"${st}><div><b>EN</b><span>b112</span></div><p><small>Straks om 10:40, 4e uur</small><em>Daarna WI in a138, 5e uur</em></p></div>`
      : `<div class="wprev ${cls}${lt}"${st}><small>Straks om 10:40, 4e uur</small><div><b>EN</b><span>b112</span></div><em>Daarna WI in a138, 5e uur</em></div>`) + `</div>`;
  };
  function widgetSizePicker(box, onKind) {
    let kind = 'wide3';
    const draw = () => {
      box.innerHTML = `<div class="seg" style="justify-content:center">${WIDGET_SIZES.map(([k, l]) => `<button class="${kind === k ? 'on' : ''}" data-wk="${k}">${l}</button>`).join('')}</div>
        ${widgetPreview(WIDGET_SIZES.find(x => x[0] === kind)[2])}`;
      box.querySelectorAll('[data-wk]').forEach(b => { b.onclick = () => { kind = b.dataset.wk; onKind && onKind(kind); draw(); }; });
    };
    draw();
    return () => kind;
  }
  const pinWidget = kind => {
    try {
      if (Native && Native.pinWidgetKind) return Native.pinWidgetKind(kind) === 'ok';
      if (Native && Native.pinWidget) return Native.pinWidget() === 'ok';
    } catch (e) {}
    return false;
  };
  /* eerste keer, na de batterij-stap: de widget uitleggen met een voorbeeld, en meteen neerzetten of later */
  /* kleur van de widget kiezen: achtergrond (zwart/wit) en accentkleur (APP = dezelfde als de app).
     Gebruikt bij Meer → Thema en in de widget-stap van de eerste keer */
  function widgetColorHtml() {
    const own = ls.get('cp:waccent', null);
    return `<div class="lbl" style="margin:0 0 8px">Achtergrond</div>
      <div class="seg">${[['dark', 'Zwart'], ['light', 'Wit']].map(([k, l]) => `<button class="${widgetTheme() === k ? 'on' : ''}" data-wtheme="${k}">${l}</button>`).join('')}</div>
      <div class="lbl" style="margin:14px 0 8px">Accentkleur</div>
      <div class="swatches"><button class="sw same${!own ? ' on' : ''}" style="--c:${accent}" data-wc="" aria-label="Zelfde als de app"><i>APP</i></button>${SWATCHES.map(c => `<button class="sw${own === c ? ' on' : ''}" style="--c:${c}" data-wc="${c}" aria-label="Kleur ${c}"></button>`).join('')}
        <label class="sw custom${own && SWATCHES.indexOf(own) < 0 ? ' on' : ''}" aria-label="Eigen kleur"><input type="color" data-wpick value="${widgetAccent()}"></label></div>
      <div class="lbl" style="margin:14px 0 8px">Doorzichtigheid <span class="muted" data-walpha-v>${100 - widgetAlpha()}%</span></div>
      <input type="range" class="wrange" min="0" max="100" step="5" value="${100 - widgetAlpha()}" data-walpha aria-label="Doorzichtigheid van de widget">`;
  }
  function bindWidgetColor(root, redraw) {
    root.querySelectorAll('[data-wtheme]').forEach(b => { b.onclick = () => { ls.set('cp:wtheme', b.dataset.wtheme); widgetLook(); buzz(10); redraw(); }; });
    const setWAccent = c => { ls.set('cp:waccent', c || null); widgetLook(); buzz(10); redraw(); };
    root.querySelectorAll('[data-wc]').forEach(b => { b.onclick = () => setWAccent(b.dataset.wc); });
    const pick = root.querySelector('[data-wpick]');
    if (pick) pick.onchange = () => setWAccent(pick.value.toLowerCase());
    /* doorzichtigheid: tijdens het schuiven alleen het voorbeeld bijwerken, bij loslaten de echte widget */
    const rng = root.querySelector('[data-walpha]');
    if (rng) {
      rng.oninput = () => {
        const a = 100 - +rng.value;
        root.querySelectorAll('.wprev').forEach(w => w.style.setProperty('--wa', a + '%'));
        const lv = root.querySelector('[data-walpha-v]'); if (lv) lv.textContent = rng.value + '%';
      };
      rng.onchange = () => { ls.set('cp:walpha', 100 - +rng.value); widgetLook(); buzz(8); };
    }
  }
  /* voorbeelden van alle maten naast/onder elkaar (iPhone: klein en middel) */
  const allWidgetPreviews = () => (IOS ? [['sq', 'Klein'], ['wd', 'Middel']] : [['', '3x1'], ['sq', '2x2'], ['wd', '4x1']])
    .map(([c, l]) => `<div class="wall"><span class="wall-l">${l}</span>${widgetPreview(c)}</div>`).join('');

  /* eerste keer: de widget in drie stappen. 1) zo ziet hij eruit (alle maten), 2) kies de kleur, 3) op je scherm zetten */
  function askWidgetStep() {
    if (ls.get('cp:widgetAsked', 0)) return askZermelo();
    const m = document.createElement('div');
    m.className = 'modal';
    const where = IOS ? 'beginscherm' : 'startscherm';
    const done = () => { ls.set('cp:widgetAsked', 1); m.remove(); askZermelo(); };
    /* gekozen maat: Android wide3/square/wide4 (zoals pinWidget), iPhone klein/middel (alleen voor het voorbeeld) */
    const SIZES = IOS ? [['small', 'Klein', 'sq'], ['medium', 'Middel', 'wd']] : WIDGET_SIZES.map(([k, l, c]) => [k, l, c]);
    let step = 1, size = SIZES[0][0];
    const cls = () => SIZES.find(x => x[0] === size)[2];
    const label = () => SIZES.find(x => x[0] === size)[1];
    const dots = () => `<div class="wsteps">${[1, 2, 3].map(i => `<i class="${i === step ? 'on' : ''}"></i>`).join('')}</div>`;
    const draw = () => {
      if (step === 1) {
        m.innerHTML = `<div class="sheet">${dots()}<h3>Je volgende les op je ${where}</h3>
          <p class="small" style="color:var(--fg2)">Met de widget zie je zonder de app te openen welke les je nu of straks hebt, in welk lokaal, en wat je daarna hebt. <b>Tik op de maat die je wilt:</b></p>
          ${SIZES.map(([k, l, c]) => `<button class="wall pick${size === k ? ' on' : ''}" data-size="${k}"><span class="wall-l">${l}${size === k ? ' (gekozen)' : ''}</span>${widgetPreview(c)}</button>`).join('')}
          ${IOS ? '<p class="small muted">Op je toegangsscherm kan hij ook, onder de klok.</p>' : ''}
          <div class="row"><button class="btn ghost" data-a="later">Later</button><button class="btn" data-a="next">Volgende</button></div></div>`;
        m.querySelectorAll('[data-size]').forEach(b => { b.onclick = () => { size = b.dataset.size; buzz(8); draw(); }; });
      } else if (step === 2) {
        m.innerHTML = `<div class="sheet">${dots()}<h3>Kies de kleur</h3>
          <p class="small" style="color:var(--fg2)">Zwart of wit, en een accentkleur. <b>APP</b> is dezelfde kleur als in de app. Later aanpassen kan bij Meer → Thema.</p>
          ${widgetColorHtml()}
          <div class="wall"><span class="wall-l">${label()}</span>${widgetPreview(cls())}</div>
          <div class="row"><button class="btn ghost" data-a="back">Terug</button><button class="btn" data-a="next">Volgende</button></div></div>`;
        bindWidgetColor(m, draw);
      } else {
        m.innerHTML = `<div class="sheet">${dots()}<h3>Op je ${where} zetten</h3>
          <div class="wall"><span class="wall-l">${label()}</span>${widgetPreview(cls())}</div>
          ${IOS ? IOS_WIDGET.replace('kies een maat', 'kies <b>' + label().toLowerCase() + '</b>') : `<p class="small" style="color:var(--fg2)">Tik op <b>Op startscherm zetten</b>. Android vraagt daarna waar hij moet komen.</p>
          <div class="ws-help" hidden><p class="small"><b>Zelf neerzetten:</b> houd een leeg plekje op je startscherm ingedrukt → <b>Widgets</b> → zoek <b>C.R.H</b> → sleep <b>Volgende les (${label()})</b> naar je scherm.</p></div>`}
          <p class="small muted">Tik op de widget en je rooster opent. Je kunt dit later teruglezen bij Meer → Zien wat je hierna hebt.</p>
          <div class="row"><button class="btn ghost" data-a="back">Terug</button>${IOS ? '<button class="btn" data-a="later" style="flex:1">Begrepen</button>' : '<button class="btn ghost" data-a="later">Later</button><button class="btn" data-a="pin">Op startscherm zetten</button>'}</div></div>`;
        if (!IOS) {
          m.querySelector('[data-a=pin]').onclick = () => {
            /* Android vraagt zelf waar hij moet komen; kan dat niet op deze telefoon, dan uitleggen hoe het met de hand gaat */
            if (pinWidget(size)) return done();
            m.querySelector('.ws-help').hidden = false;
            const b = m.querySelector('[data-a=pin]');
            b.textContent = 'Klaar';
            b.onclick = done;
            m.querySelector('[data-a=later]').hidden = true;
          };
        }
      }
      const nx = m.querySelector('[data-a=next]'), bk = m.querySelector('[data-a=back]'), lt = m.querySelector('[data-a=later]');
      if (nx) nx.onclick = () => { step++; draw(); };
      if (bk) bk.onclick = () => { step--; draw(); };
      if (lt) lt.onclick = done;
    };
    draw();
    app.appendChild(m);
  }
  /* na het inloggen (en na voorwaarden en icoon): één keer vragen om Zermelo te koppelen */
  /* eerst lezen: de knop werkt pas na een paar seconden (met aftellen erin) */
  function readFirst(btn, onClick, secs = 3) {
    const label = btn.innerHTML; /* innerHTML: een labeltje als "aanbevolen" in de knop blijft staan */
    let left = secs;
    btn.disabled = true;
    btn.innerHTML = label + ' (' + left + ')';
    const t = setInterval(() => {
      if (--left > 0) { btn.innerHTML = label + ' (' + left + ')'; return; }
      clearInterval(t);
      btn.disabled = false;
      btn.innerHTML = label;
    }, 1000);
    btn.onclick = onClick;
  }
  /* lukt een instelling echt niet (sommige telefoons hebben dat scherm niet), dan toch verder kunnen */
  function stuckLink(m, onContinue) {
    const box = m.querySelector('[data-stuck]');
    if (!box || box.firstChild) return;
    box.innerHTML = '<button class="linkbtn" style="text-align:center;font-size:13px;color:var(--muted);border-bottom:0">Lukt het echt niet? Ga verder</button>';
    box.firstChild.onclick = onContinue;
  }
  /* eerste keer, na de update-instelling: batterijbesparing uit voor C.R.H, eerst uitleggen wat je moet doen */
  function askBatteryStep() {
    if (IOS) return ls.get('cp:refreshAsked', 0) ? askWidgetStep() : askRefreshStep();
    const ok = () => { try { return Native.batteryOk(); } catch (e) { return true; } };
    const xiaomi = (() => { try { return !!(Native.isXiaomi && Native.isXiaomi()); } catch (e) { return false; } })();
    if (ls.get('cp:batteryAsked', 0) || !(Native && Native.batteryOk && Native.askBattery)) return askWidgetStep();
    const m = document.createElement('div');
    m.className = 'modal';
    let step = ok() ? 2 : 1, poll = 0, tries = 0, opened = false, first = true;
    /* staat al goed (en geen Xiaomi met zijn extra instelling): toch even laten zien, met Verder */
    if (step === 2 && !xiaomi) {
      m.innerHTML = `<div class="sheet"><h3>Meldingen op tijd</h3>
        <p class="small" style="color:var(--fg2)">Om batterij te sparen zet je telefoon apps op de achtergrond soms in slaap. Dan komen meldingen en reminders te laat of niet. Daarom moet de <b>batterijbesparing uit staan voor C.R.H</b>.</p>
        <div class="small" style="font-weight:700;color:var(--accent-text)">✓ Staat bij jou al goed.</div>
        <div class="row"><button class="btn" data-a="set" style="flex:1">Verder</button></div></div>`;
      readFirst(m.querySelector('[data-a=set]'), () => { ls.set('cp:batteryAsked', 1); m.remove(); askWidgetStep(); });
      app.appendChild(m);
      return;
    }
    const draw = () => {
      m.innerHTML = `<div class="sheet"><h3>Meldingen op tijd</h3>
        <p class="small" style="color:var(--fg2)">Om batterij te sparen zet je telefoon apps op de achtergrond soms in slaap. Dan komen meldingen over nieuwe cijfers en uitval, en je reminders, te laat of helemaal niet. Zet daarom de <b>batterijbesparing uit voor C.R.H</b>.</p>
        <ol class="small" style="margin:0;padding-left:18px;color:var(--fg2);display:grid;gap:6px">
          <li${step > 1 ? ' style="opacity:.5;text-decoration:line-through"' : ''}>Tik op <b>Instellen</b>. Er komt een venster van Android met de vraag of C.R.H op de achtergrond mag blijven werken: tik op <b>Toestaan</b> (of <b>OK</b>).</li>
          ${xiaomi ? `<li>Daarna opent de app-info van C.R.H. Tik op <b>Batterijbesparing</b> en kies <b>Geen beperkingen</b>. Ga dan terug naar C.R.H.</li>` : ''}</ol>
        <p class="small muted">C.R.H gebruikt daardoor niet merkbaar meer batterij: hij kijkt alleen af en toe even.</p>
        <div class="small" data-bat style="font-weight:700;color:var(--accent-text)">${step > 1 && !xiaomi ? '✓ Staat goed.' : step > 1 ? '✓ Stap 1 gelukt.' : ''}</div>
        <div class="row"><button class="btn ghost" data-a="klaar">${opened ? 'Klaar' : 'Later'}</button><button class="btn" data-a="set" style="flex:1">${step > 1 && xiaomi ? 'App-info openen' : 'Instellen <span class="aanb">aanbevolen</span>'}</button></div></div>`;
      const k = m.querySelector('[data-a=klaar]');
      const setBtn = m.querySelector('[data-a=set]');
      /* eerst de uitleg lezen (3 seconden), dan zelf kiezen: instellen of later */
      const onSet = () => {
        if (step > 1 && xiaomi) { Native.openAppInfo(); if (!opened) { opened = true; setTimeout(draw, 800); } return; }
        tries++;
        Native.askBattery();
        /* het venster van Android staat over de app heen: even blijven kijken of het al is toegestaan */
        clearInterval(poll);
        let n = 0;
        poll = setInterval(() => {
          if (++n > 90) return clearInterval(poll);
          if (!ok()) return;
          clearInterval(poll);
          step = 2;
          if (xiaomi) { draw(); setTimeout(() => { Native.openAppInfo(); opened = true; setTimeout(draw, 800); }, 700); }
          else { draw(); setTimeout(done, 1200); }
        }, 1000);
      };
      if (first) { first = false; readFirst(setBtn, onSet); readFirst(k, done); } else { setBtn.onclick = onSet; k.onclick = done; }
    };
    let finished = false;
    const done = () => { if (finished) return; finished = true; clearInterval(poll); ls.set('cp:batteryAsked', 1); m.remove(); askWidgetStep(); };
    draw();
    app.appendChild(m);
  }
  function askZermelo() {
    if (ls.get('cp:zmAsked', 0)) return;
    if ((zm || DEMO) && !ls.get('cp:simNew', 0)) return; /* bij een gesimuleerde nieuwe gebruiker toch vragen */
    ls.set('cp:zmAsked', 1);
    zermeloSheet(true);
  }
  /* eerste keer: kies je icoon (na de voorwaarden) */
  /* eerste keer: na de voorwaarden kiezen tussen licht en donker (allebei met geel), daarna het icoon en Zermelo */
  function firstRun() {
    if (!ls.get('cp:themePicked', 0)) themePicker();
    else if (!ls.get('cp:iconPicked', 0)) iconPicker();
    else askBatteryStep();
  }
  /* randje om de gekozen kleur: één los randje per kleurenrij dat naar de nieuwe keuze schuift. Wordt het scherm opnieuw
     getekend (Meer → Thema), dan begint het op de plek waar het stond, zodat het ook dan meeschuift */
  const ringPos = new Map();
  function swRings(root) {
    root.querySelectorAll('.swatches').forEach((box, i) => {
      const first = box.querySelector(':scope > .sw');
      const key = (first ? [...first.attributes].map(a => a.name).filter(n => n.startsWith('data-')).join(',') : '') + '|' + i;
      const on = box.querySelector(':scope > .sw.on');
      let ring = box.querySelector(':scope > .sw-ring');
      if (!on) { if (ring) ring.style.opacity = '0'; return; }
      const to = { left: on.offsetLeft + 'px', top: on.offsetTop + 'px', width: on.offsetWidth + 'px', height: on.offsetHeight + 'px' };
      if (!ring) {
        ring = document.createElement('i');
        ring.className = 'sw-ring';
        box.appendChild(ring);
        box.classList.add('has-ring');
        ring.style.transition = 'none';
        Object.assign(ring.style, ringPos.get(key) || to);
        void ring.offsetWidth;
        ring.style.transition = '';
      }
      ring.style.opacity = '1';
      Object.assign(ring.style, to);
      ringPos.set(key, to);
    });
  }
  function themePicker() {
    const m = document.createElement('div');
    m.className = 'modal';
    const mini = mode => `<span class="tmini ${mode}"><i class="tm-h"></i><i class="tm-c"><b></b><s></s></i><i class="tm-c"><b></b><s></s></i><i class="tm-n"><b></b></i></span>`;
    /* standaard: wit met mintgroen (nog nooit een kleur gekozen). Snel kiezen uit wit of zwart met mint; daaronder kun je
       zelf je thema samenstellen (wit/zwart en elke accentkleur) */
    if (!ls.get('cp:accent', null)) { theme = 'light'; ls.set('cp:theme', theme); accent = applyAccent(CYAAN); ls.set('cp:accent', accent); applyLook(); widgetLook(); }
    let own = accent !== CYAAN;
    /* het venster één keer opbouwen; bij een keuze alleen bijwerken wat gekozen is (opnieuw opbouwen speelde de
       openingsanimatie van het venster weer af, alsof het opnieuw openging) */
    m.innerHTML = `<div class="sheet"><h3>Kies je thema</h3><p class="small muted">Je kunt dit later altijd aanpassen bij <b>Meer → Thema</b>.</p>
      <div class="fold tp-pre${own ? '' : ' open'}"><div class="fold-body"><div class="fold-in">
        <div class="tpick pre">${[['light', 'Wit en mint'], ['dark', 'Zwart en mint']].map(([k, l]) => `<button data-pre="${k}">${mini(k)}<span>${l}</span></button>`).join('')}</div>
      </div></div></div>
      <button class="linkbtn tp-own" data-a="own" aria-expanded="${own}">Stel zelf je eigen thema samen <i class="chev" aria-hidden="true">›</i></button>
      <div class="fold tp-fold${own ? ' open' : ''}"><div class="fold-body"><div class="fold-in">
        <div class="tpick">${[['light', 'Wit'], ['dark', 'Zwart']].map(([k, l]) => `<button data-tp="${k}">${mini(k)}<span>${l}</span></button>`).join('')}</div>
        <div class="lbl" style="margin:14px 0 10px">Accentkleur</div>
        <div class="swatches">${SWATCHES.map(c => `<button class="sw" style="--c:${c}" data-c="${c}" aria-label="Kleur ${c}"></button>`).join('')}
          <label class="sw custom" aria-label="Eigen kleur"><input type="color" id="first-accent" value="${accent}"></label></div>
      </div></div></div>
      <button class="btn" data-a="ok" style="margin-top:16px">Verder</button></div>`;
    /* wat gekozen is laten zien (zonder het venster opnieuw op te bouwen) */
    const sync = () => {
      m.querySelectorAll('[data-pre]').forEach(b => b.classList.toggle('on', theme === b.dataset.pre && accent === CYAAN));
      m.querySelectorAll('[data-tp]').forEach(b => b.classList.toggle('on', theme === b.dataset.tp));
      m.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', b.dataset.c === accent));
      m.querySelector('.sw.custom').classList.toggle('on', SWATCHES.indexOf(accent) < 0);
      if (m.isConnected) swRings(m);
    };
    m.querySelectorAll('[data-pre]').forEach(b => {
      b.onclick = () => {
        theme = b.dataset.pre; ls.set('cp:theme', theme);
        accent = applyAccent(CYAAN); ls.set('cp:accent', accent); widgetLook();
        applyLook(); buzz(10); sync();
      };
    });
    /* zelf samenstellen open: de twee snelle keuzes klappen weg (en komen terug als je hem weer dichtklapt) */
    m.querySelector('[data-a=own]').onclick = () => {
      own = !own;
      m.querySelector('.tp-fold').classList.toggle('open', own);
      m.querySelector('.tp-pre').classList.toggle('open', !own);
      m.querySelector('[data-a=own]').setAttribute('aria-expanded', own);
      buzz(6);
    };
    m.querySelectorAll('[data-tp]').forEach(b => {
      b.onclick = () => { theme = b.dataset.tp; ls.set('cp:theme', theme); applyLook(); buzz(10); sync(); };
    });
    const setAccent = c => { accent = applyAccent(c); ls.set('cp:accent', accent); widgetLook(); buzz(10); sync(); };
    m.querySelectorAll('[data-c]').forEach(b => { b.onclick = () => setAccent(b.dataset.c); });
    const ci = m.querySelector('#first-accent');
    ci.oninput = () => { accent = applyAccent(ci.value); };
    ci.onchange = () => setAccent(ci.value);
    m.querySelector('[data-a=ok]').onclick = () => {
      ls.set('cp:themePicked', 1); m.remove();
      if (!ls.get('cp:iconPicked', 0)) iconPicker(); else askBatteryStep();
    };
    sync();
    app.appendChild(m);
    swRings(m);
  }
  function iconPicker() {
    const m = document.createElement('div');
    m.className = 'modal';
    const draw = () => {
      m.innerHTML = `<div class="sheet"><h3>Kies je app-icoon</h3><p class="small muted">Zo staat C.R.H op je ${IOS ? 'beginscherm' : 'startscherm'}. Later aanpassen kan bij Meer → Thema.</p>
        ${iconGrid(ls.get('cp:icon', 'zwartkaal'))}<button class="btn" data-a="ok">Klaar</button></div>`;
      m.querySelectorAll('[data-icon]').forEach(b => { b.onclick = () => { ls.set('cp:icon', b.dataset.icon); draw(); }; });
      m.querySelector('[data-a=ok]').onclick = () => { setIcon(ls.get('cp:icon', 'zwartkaal')); ls.set('cp:iconPicked', 1); m.remove(); askBatteryStep(); };
    };
    draw();
    app.appendChild(m);
  }
  /* inhoud van Thema: los als paneel (in kaarten) of in de inklapbare kaart bij Meer (met kopjes) */
  function themeHtml(inFold) {
    const sec = (t, h) => inFold ? `<div class="setting-h sub" style="font-size:15px">${t}</div>${h}` : `<div class="card-box"><div class="setting-h">${t}</div>${h}</div>`;
    return sec('Weergave', `<div class="seg">${[['light', 'Wit'], ['dark', 'Zwart']].map(([k, l]) => `<button class="${theme === k ? 'on' : ''}" data-theme="${k}">${l}</button>`).join('')}</div>
          <div class="lbl" style="margin:14px 0 10px">Accentkleur</div>
          <div class="swatches">${SWATCHES.map(c => `<button class="sw${c === accent ? ' on' : ''}" style="--c:${c}" data-c="${c}" aria-label="Kleur ${c}"></button>`).join('')}
            <label class="sw custom${SWATCHES.indexOf(accent) < 0 ? ' on' : ''}" aria-label="Eigen kleur"><input type="color" id="accent-pick" value="${accent}"></label></div>`)
      + sec('Widget', `<div class="small muted" style="margin:-4px 0 10px">Hoe de widget op je ${IOS ? 'beginscherm' : 'startscherm'} eruitziet.</div>
          ${widgetColorHtml()}
          ${widgetPreview('wd', widgetTheme())}`)
      + sec('App-icoon', `${iconGrid(shownIcon())}
          <p class="small muted" style="margin-top:8px">${IOS ? 'Bij het wisselen laat iOS even een melding zien dat het icoon is veranderd.' : 'Na het wisselen kan het icoon op je startscherm even verdwijnen en terugkomen.'}</p>`);
  }
  function bindTheme(p, draw) {
    p.querySelectorAll('[data-icon]').forEach(b => { b.onclick = () => { setIcon(b.dataset.icon); draw(); }; });
    p.querySelectorAll('[data-theme]').forEach(b => { b.onclick = () => { theme = b.dataset.theme; ls.set('cp:theme', theme); applyLook(); draw(); }; });
    bindWidgetColor(p, draw); /* achtergrond en eigen accentkleur van de widget (leeg = dezelfde als de app) */
    const setAccent = c => { accent = applyAccent(c); ls.set('cp:accent', accent); widgetLook(); draw(); };
    p.querySelectorAll('[data-c]').forEach(b => { b.onclick = () => setAccent(b.dataset.c); });
    const ci = p.querySelector('#accent-pick');
    if (ci) { ci.oninput = () => { accent = applyAccent(ci.value); }; ci.onchange = () => setAccent(ci.value); }
  }
  function openThemes(onClose) {
    const p = document.createElement('div');
    p.className = 'panel';
    const draw = () => {
      p.innerHTML = `<div class="panel-h"><h2>Thema</h2><button class="btn" data-a="done">Klaar</button></div>${themeHtml(false)}`;
      p.querySelector('[data-a=done]').onclick = close;
      bindTheme(p, draw);
      if (p.isConnected) swRings(p);
    };
    function close() { p.remove(); if (onClose) onClose(); }
    p.closePanel = close;
    draw();
    app.appendChild(p);
    swRings(p);
  }
  /* ---------- voorwaarden: bij de eerste start akkoord geven ---------- */
  const TERMS_VERSION = 8; /* 8: Overzicht als plaatje (opslaan in foto's of delen, alleen als je zelf tikt), eigen namen bij leerlingnummers (alleen op je telefoon); 7: bij Zermelo met je schoolaccount kiest de app zelf WebApp en Ingelogd blijven; 2: foutmeldingen gaan automatisch naar de developer; 3: updates via GitHub, controle op de achtergrond, bewaren per account; 4: nieuwe naam W.S.P, inlogpagina zonder schoollogo, iPhone; 5: nieuwe naam C.R.H, update-download via Android die de app na de update weer weghaalt; 6: ook op Android foutmeldingen automatisch via ntfy.sh, en de inlogpagina zonder schoollogo */
  function showTerms(viewOnly) {
    const el = document.createElement('div');
    el.className = 'terms';
    el.innerHTML = `<div class="logos"><img src="${ASSET('mark.png')}" alt="C.R.H"><img src="${ASSET('zermelo.svg')}" alt="Zermelo"></div>
      <h2>${viewOnly ? 'Voorwaarden en privacy' : 'Voordat je begint'}</h2>
      <ul>
        <li><b>Onofficiële app.</b> C.R.H is een persoonlijke app van een leerling. Hij is niet gemaakt door of namens je school of Zermelo, en zij zijn er niet verantwoordelijk voor.</li>
        <li><b>Namen en logo's.</b> De naam van je school en de naam en het logo van Zermelo zijn van hun eigenaren. Ze staan in de app alleen om te laten zien waar de gegevens vandaan komen. Als de school of Zermelo dat niet wil, worden ze weggehaald.</li>
        <li><b>Inloggen</b> gaat via de gewone inlog van school (Microsoft) en Zermelo. De app ziet en bewaart je wachtwoord niet. Om je ingelogd te houden bewaart hij alleen de inlogcookies van het portaal (tot 30 dagen, bij elk gebruik verlengd) en de Zermelo-sleutel, in de afgeschermde opslag van de app op je telefoon. Andere apps kunnen daar niet bij. Uitloggen wist ze. Op de inlogpagina verbergt de app alleen het logo van school en zet hij een algemene voorbeeldtekst in het e-mailveld; wat je typt, leest hij niet. Koppel je Zermelo met je schoolaccount, dan kiest de app op de keuzepagina van Zermelo zelf voor WebApp en Ingelogd blijven, zodat je niet steeds opnieuw hoeft in te loggen.</li>
        ${IOS ? `<li><b>Installeren op iPhone</b> gaat met SideStore en je eigen Apple ID. Met een gratis Apple ID werkt de app 7 dagen per keer; SideStore vernieuwt hem (zie Meer → Automatisch vernieuwen). C.R.H staat niet in de App Store en is niet door Apple gecontroleerd.</li>` : ''}
        <li><b>Je gegevens</b> (cijfers, rooster, huiswerk, absentie, je reminders en huiswerk dat je zelf toevoegt) worden alleen op deze telefoon bewaard en nergens anders heen gestuurd.</li>
        <li><b>Overzicht als plaatje.</b> Alleen als jij op Opslaan of Delen tikt, maakt de app een plaatje van je cijfers (zonder je naam). Opslaan zet het in je foto's${IOS ? " (iOS vraagt de eerste keer toestemming om iets aan je foto's toe te voegen; de app kan je foto's niet bekijken)" : " (map C.R.H), waar andere apps met toegang tot je foto's en je foto-back-up het ook kunnen zien"}. Bij Delen kies je zelf naar wie of welke app het gaat.</li>
        <li><b>Rooster van iemand anders.</b> Staat je school het in Zermelo toe, dan kun je het rooster van een medeleerling of docent bekijken, en zoeken op klas, docentcode of leerlingnummer, net als bij Alle roosters in Zermelo, en het naast je eigen rooster leggen om te vergelijken. De app laat alleen zien wat Zermelo jou ook laat zien, en bewaart het niet. Je kunt zelf een naam bij een leerlingnummer zetten om makkelijker te zoeken: die naam bedenk je zelf, staat alleen op deze telefoon en gaat nergens heen. Gebruik het netjes.</li>
        <li><b>Op de achtergrond</b> kijkt de app in het leerlingportaal en Zermelo of er nieuwe cijfers, huiswerk of roosterwijzigingen zijn: ${IOS ? "zo vaak als iOS dat toestaat (meestal een paar keer per dag), hooguit zoals je instelt, en 's nachts niet" : "op wifi standaard elk half uur, op 4G/5G standaard elke 2,5 uur (alleen rooster en cijfers), elke schooldag een uur voor je eerste les, en 's nachts niet"}. Je stelt dit zelf in bij Meer → Datagebruik. Het gaat met je eigen inlog en alleen voor de meldingen die je aan hebt staan.</li>
        <li><b>Uitloggen</b> haalt je inlog en de Zermelo-koppeling weg. Welke cijfers je al hebt geopend, je afgevinkte huiswerk en je reminders blijven op deze telefoon bewaard onder jouw account, zodat ze terugkomen als je weer inlogt. Iemand anders die hier inlogt, ziet ze niet.</li>
        <li><b>Updates.</b> De app staat op GitHub. C.R.H kijkt daar als je de app opent op wifi of er een nieuwe versie is. GitHub krijgt daarbij alleen een gewoon verzoek (met je IP-adres, zoals bij elke website), geen gegevens over jou. ${IOS ? 'Bijwerken gaat via SideStore: de app opent SideStore met de nieuwe versie.' : 'Tik je op Bijwerken, dan downloadt Android de nieuwe versie daar (op Android 9 en ouder doet je browser dat); installeren doe je zelf. Na de update haalt de app alleen die ene download weer weg uit Downloads; andere bestanden kan en zal hij niet aanraken.'}</li>
        <li><b>Foutmeldingen.</b> Loopt de app vast, dan wordt de technische foutmelding automatisch naar de developer gestuurd (via de meldingsdienst ntfy.sh) de volgende keer dat je de app opent, met de app-versie en je telefoonmodel. Daar zitten geen cijfers, rooster, naam of inloggegevens in.</li>
        <li><b>Cookies en opslag.</b> De app gebruikt de cookies van het leerlingportaal en Zermelo om je ingelogd te houden, en lokale opslag voor je instellingen en reminders. De lettertypes zitten in de app zelf, daarvoor wordt niets van internet geladen. Er zijn geen advertenties en er wordt niets bijgehouden.</li>
        <li><b>Geen garantie.</b> De app kan fouten bevatten of verouderde informatie tonen. Controleer belangrijke dingen, zoals cijfers, toetsen en roosterwijzigingen, altijd in het leerlingportaal of Zermelo.</li>
        <li><b>Gebruik</b> is op eigen risico. Houd je aan de regels van school voor het gebruik van het portaal en Zermelo.</li>
      </ul>
      ${viewOnly ? `<p class="small muted">Akkoord gegeven: ${esc(ls.get('cp:termsDate', 'onbekend'))}</p><button class="btn" data-a="ok">Sluiten</button>`
        : `<label class="agree"><input type="checkbox" id="terms-ok"><span>Ik heb dit gelezen en ga akkoord met de voorwaarden, het gebruik van cookies en de privacyuitleg.</span></label>
      <button class="btn" data-a="ok" disabled>Akkoord en doorgaan</button>`}`;
    app.appendChild(el);
    const btn = el.querySelector('[data-a=ok]');
    const cb = el.querySelector('#terms-ok');
    if (cb) cb.onchange = () => { btn.disabled = !cb.checked; };
    btn.onclick = () => {
      if (!viewOnly) {
        if (!cb.checked) return;
        ls.set('cp:terms', TERMS_VERSION);
        const d = now();
        ls.set('cp:termsDate', d.getDate() + ' ' + MONTH_FULL[d.getMonth()] + ' ' + d.getFullYear());
      }
      el.remove();
      if (!viewOnly) firstRun();
    };
  }

  /* ---------- ontwikkelaar (achter een code) ---------- */
  function toast(msg, ms) {
    /* een nieuwe melding vervangt de vorige: anders stapelden ze bij vaak vernieuwen, en de schaduwen dus ook */
    app.querySelectorAll('.toast:not(.out)').forEach(toastOut);
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    app.appendChild(t);
    setTimeout(() => toastOut(t), ms || 2600);
  }
  /* weggaan: kleiner worden naar het midden en vervagen (niet in één keer weg) */
  function toastOut(t) {
    if (!t.isConnected || t.classList.contains('out')) return;
    t.classList.add('out');
    setTimeout(() => t.remove(), 260);
  }
  /* ---------- schuivend blokje bij keuzerijen (.seg en .modes) ----------
     De schermen worden bij een keuze opnieuw getekend; we onthouden per rij welke knop gekozen was
     (herkend aan de data-naam van de knoppen, bijv. data-mode="hw:…") en laten het blokje van daar naar de nieuwe keuze schuiven */
  const segLast = new Map();
  function segKey(box) {
    const b = box.querySelector(':scope > button');
    if (!b) return null;
    for (const a of b.attributes) if (a.name.startsWith('data-')) return a.name + ':' + (a.value.includes(':') ? a.value.split(':')[0] : '');
    return null;
  }
  /* Alleen schuiven als je zelf net een andere keuze in déze rij aantikte (zijwaarts, van de oude naar de nieuwe knop).
     Bij het openen van een scherm, of als er iets boven de rij verschuift (rooster laadt), staat het vlakje meteen op
     zijn plek: vroeger kwam het dan van ergens anders aanschuiven of omhoog, en dat gaf onrust */
  let segTap = { t: 0, key: null };
  app.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.seg > button, .modes > button');
    if (b) segTap = { t: performance.now(), key: segKey(b.parentElement) };
  }, true);
  /* eerst alles opmeten, dan pas schrijven: meten en schrijven door elkaar liet de browser per rij opnieuw rekenen (haperen) */
  /* waar het vlakje per rij het laatst stond, en een schuifbeweging die nog bezig is (een scherm wordt na een tik soms
     twee keer vlak na elkaar getekend: dan loopt de beweging gewoon door in plaats van te springen) */
  const segPos = new Map();
  let segAnim = { key: null, from: null, t: 0 };
  function animSegs() {
    const now = performance.now();
    const tapped = now - segTap.t < 700 ? segTap.key : null;
    const jobs = [];
    sh.querySelectorAll('.seg, .modes').forEach(box => {
      const key = segKey(box);
      const btns = [...box.querySelectorAll(':scope > button')], on = btns.findIndex(b => b.classList.contains('on'));
      if (!key || on < 0 || !box.offsetParent) return;
      segLast.set(key, on);
      const pill = box.querySelector(':scope > .segpill');
      const rect = el => ({ left: el.offsetLeft + 'px', top: el.offsetTop + 'px', width: el.offsetWidth + 'px', height: el.offsetHeight + 'px' });
      const to = rect(btns[on]);
      let from = null;
      if (key === tapped) {
        /* nog bezig met schuiven: vanaf hetzelfde beginpunt verder; anders vanaf waar het vlakje stond */
        const start = segAnim.key === key && now - segAnim.t < 320 ? segAnim.from : segPos.get(key);
        if (start && (start.left !== to.left || start.width !== to.width)) from = start;
      }
      segPos.set(key, to);
      jobs.push({ box, pill, slide: !!from, to, from: from && !pill ? from : null });
      if (from && !(segAnim.key === key && segAnim.from === from)) segAnim = { key, from, t: now };
    });
    const moving = [];
    jobs.forEach(j => {
      if (!j.pill) {
        j.pill = document.createElement('i');
        j.pill.className = 'segpill';
        j.box.prepend(j.pill);
        j.box.classList.add('has-pill');
      }
      if (j.from) { j.pill.style.transition = 'none'; Object.assign(j.pill.style, j.from); moving.push(j); } /* nieuw vlakje na een tik: begin bij de vorige keuze */
      else if (j.slide) { j.pill.style.transition = ''; Object.assign(j.pill.style, j.to); } /* bestaand vlakje na een tik: laten schuiven (een lopende overgang loopt door) */
      else { j.pill.style.transition = 'none'; Object.assign(j.pill.style, j.to); } /* niet getikt: meteen op zijn plek, zonder animatie */
    });
    if (moving.length) {
      void moving[0].pill.offsetWidth; /* één keer, voor alle schuivende vlakjes samen */
      moving.forEach(j => { j.pill.style.transition = ''; Object.assign(j.pill.style, j.to); });
    }
  }
  let segRaf = 0;
  /* alleen opnieuw plaatsen als er iets aan een knoppenrij verandert (een knop die "on" wordt, of een nieuwe rij),
     niet bij elke wijziging in de app (draaiend vernieuwen-icoontje, meldingen, het nu-streepje...) */
  const segRow = n => n && n.nodeType === 1 && (n.matches('.seg, .modes') || !!n.closest('.seg, .modes') || !!n.querySelector('.seg, .modes'));
  new MutationObserver(recs => {
    if (segRaf) return;
    const hit = recs.some(r => r.type === 'attributes'
      ? r.target.tagName === 'BUTTON' && !!r.target.closest('.seg, .modes')
      : [...r.addedNodes].some(segRow));
    if (hit) segRaf = requestAnimationFrame(() => { segRaf = 0; animSegs(); });
  }).observe(app, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });

  /* telefoon gedraaid (of het scherm verandert van grootte): alles wat met pixels op zijn plek is gezet opnieuw plaatsen,
     anders blijven het vlakje achter Dag/Week, de kolom van vandaag, het nu-streepje en de verkorte lessen op de oude plek staan */
  let relayT = 0;
  function relayout() {
    sh.querySelectorAll('.seg, .modes').forEach(box => {
      const pill = box.querySelector(':scope > .segpill'), on = box.querySelector(':scope > button.on');
      if (!pill || !on) return;
      pill.style.transition = 'none';
      Object.assign(pill.style, { left: on.offsetLeft + 'px', top: on.offsetTop + 'px', width: on.offsetWidth + 'px', height: on.offsetHeight + 'px' });
      void pill.offsetWidth;
      pill.style.transition = '';
    });
    if (S.tab === 'rooster' && main.querySelector('.wk, .swipe-area')) { placeShort(); placeNowLine(); }
    else if (main.querySelector('.nowline')) placeNowLine();
  }
  const relayoutSoon = () => { clearTimeout(relayT); relayout(); relayT = setTimeout(relayout, 250); }; /* nog een keer als het draaien klaar is */
  window.addEventListener('resize', relayoutSoon);
  window.addEventListener('orientationchange', relayoutSoon);

  /* ---------- uitleg bij de eerste keer: een blokje dat onderin omhoog schuift ---------- */
  /* teksten van de rondleiding: steeds dezelfde opbouw. Eerst wat je doet (een werkwoord), dan wat je ziet; hooguit twee
     zinnen; vetgedrukt alleen wat letterlijk zo in de app staat */
  const TIPS = {
    rooster: ['Rooster', 'Wissel tussen <b>Dag</b> en <b>Week</b> en veeg voor een andere week. Tik op een les voor het lokaal, de docent en wijzigingen; rood gestreept is uitval.'],
    huiswerk: ['Huiswerk', 'Vink het vakje rechts aan als je iets af hebt, en tik op het <b>belletje</b> voor een herinnering. Nieuw huiswerk in een andere week zie je bovenaan.'],
    cijfers: ['Cijfers', 'Tik op een wazig cijfer om het te <b>unboxen</b>. Bij een SO-blok met <b>›</b> schuiven de losse SO\'s ernaast, en met <b>Vorige jaren</b> zie je eerdere leerjaren.'],
    calc: ['Wat moet ik halen?', 'Kies een vak en je <b>doel</b>, dan zie je welk cijfer je nodig hebt. Kies <b>Eind</b> voor je eindcijfer, of <b>Zelf invullen</b> om met andere cijfers te rekenen.'],
    overgang: ['Ga ik over?', 'Tik op de <b>›</b> om te zien hoe je ervoor staat met de overgangsnormen van school: je eindcijfers, tekorten en gemiddelde.'],
    ownrem: ['Reminders', 'Tik op <b>+ Zet reminder</b>, typ waaraan je moet denken en kies de dag en tijd. Je ziet ze ook onderaan je rooster.'],
    meldingen: ['Meldingen', 'Kies per soort <b>Geluid</b>, <b>Trillen</b>, <b>Stil</b> of <b>Uit</b>. Komt er niks binnen? Tik onderaan op <b>Melding op je scherm laten zien</b>.'],
    hwremind: ['Huiswerkherinneringen', 'Kies wanneer je een seintje krijgt voordat huiswerk af moet zijn. <b>Standaard</b> geldt voor alles, per vak kun je het anders instellen.'],
    themes: ['Thema', 'Tik op <b>Thema</b> voor <b>Wit</b> of <b>Zwart</b>, je eigen accentkleur, de widget en het icoontje op je startscherm.'],
    data: ['Datagebruik', 'Tik hier om te kiezen hoe vaak de app kijkt op <b>wifi</b> en op <b>4G/5G</b>. Je ziet ook hoeveel data dat ongeveer kost.'],
    sidestore: ['Automatisch vernieuwen', 'Tik hier en stel het één keer in: zonder vernieuwen door SideStore opent C.R.H na 7 dagen niet meer. Je ziet er ook hoeveel dagen hij nog werkt.']
  };
  if (IOS) {
    TIPS.meldingen[1] = TIPS.meldingen[1].replace('<b>Trillen</b>, ', '');
    Object.values(TIPS).forEach(t => { t[1] = t[1].replace(/startscherm/g, 'beginscherm'); }); /* zo heet het op iPhone */
  }
  /* (de losse uitlegblokjes per scherm zijn weg: de rondleiding hieronder legt alles uit; TIPS zijn de teksten daarvan) */
  /* ---------- rondleiding voor een nieuw account: na inloggen en Zermelo langs alle onderdelen ----------
     het onderdeel wordt uitgelicht (de rest donker), de app gaat er zelf naartoe, met uitleg erbij */
  /* inklapbare kaart voor de rondleiding meteen (zonder animatie) openzetten, zodat het uitlichten klopt */
  const tourFold = key => {
    const c = main.querySelector(`[data-fold="${key}"]`);
    if (!c) return null;
    if (!c.classList.contains('open')) {
      S.fold = S.fold || {}; S.fold[key] = true;
      const parts = c.querySelectorAll('.fold-body, .fold-in, .fold-h .chev');
      parts.forEach(e => e.style.transition = 'none');
      c.classList.add('open');
      c.querySelector('.fold-h').setAttribute('aria-expanded', true);
      c.offsetHeight;
      parts.forEach(e => e.style.transition = '');
    }
    return c;
  };
  const TOUR = [
    ['rooster', 'rooster', () => { const v = main.querySelector('[data-rv]'), a = main.querySelector('.swipe-area'); return a && [v ? v.parentElement : a, a]; }],
    ['huiswerk', 'huiswerk', () => main.querySelector('.swipe-area')],
    /* met de regel "Leerjaar … ‹ Vorige jaren" erbij, want daar gaat de uitleg ook over */
    ['cijfers', 'cijfers', () => { const y = main.querySelector('.yearrow'), a = main.querySelector('.swipe-area.grades'); return a ? (y ? [y, a] : a) : main.querySelector('.bn.first'); }],
    /* Meer in de volgorde van de pagina: eerst de gewone kaarten, dan de inklapbare */
    ['ownrem', 'meer', () => { const b = main.querySelector('[data-a=ownadd]'); return b && b.closest('.card-box'); }],
    ['calc', 'meer', () => tourFold('calc')],
    ['overgang', 'meer', () => main.querySelector('[data-fold=overgang]')],
    ['meldingen', 'meer', () => tourFold('meldingen')],
    ['themes', 'meer', () => main.querySelector('[data-fold=theme]')],
    ['data', 'meer', () => { tourFold('inst'); return main.querySelector('[data-a=data]'); }],
    /* iPhone: zonder vernieuwen werkt de app na 7 dagen niet meer */
    ...(IOS ? [['sidestore', 'meer', () => main.querySelector('[data-a=sidestore]')]] : [])
  ];
  const tourDone = () => !!ls.get('cp:tourDone', 0);
  /* nieuw account (nog niks geopend) en nog geen rondleiding gehad: starten zodra er niks anders open staat */
  function maybeTour() {
    let tries = 0;
    const attempt = () => {
      if (tourDone() || store.init || app.querySelector('.tour')) return;
      /* zolang de eerste-keer-vensters open staan blijven wachten (dat kan lang duren); anders hooguit ~3 minuten */
      if (app.querySelector('.modal, .terms, .ov, .tipcard')) { setTimeout(attempt, 800); return; }
      if (!S.grades || main.querySelector('[data-a=login]')) { if (++tries < 200) setTimeout(attempt, 800); return; }
      startTour();
    };
    setTimeout(attempt, 600);
  }
  function startTour() {
    const ov = document.createElement('div');
    ov.className = 'tour pre';
    ov.innerHTML = '<div class="tour-hole"></div><div class="tour-ring"></div><div class="tour-card"></div>';
    app.appendChild(ov);
    const hole = ov.querySelector('.tour-hole'), ring = ov.querySelector('.tour-ring'), card = ov.querySelector('.tour-card');
    const wait = ms => new Promise(x => setTimeout(x, ms));
    let i = 0, place = null, stepN = 0, unScroll = () => {};
    const onTurn = () => { if (!ov.isConnected) { window.removeEventListener('resize', onTurn); return; } if (place) { place(); setTimeout(() => place && place(), 250); } };
    window.addEventListener('resize', onTurn);
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      unScroll();
      window.removeEventListener('resize', onTurn);
      ls.set('cp:tourDone', 1);
      const seen = ls.get('cp:tips', {}) || {};
      TOUR.forEach(([k]) => { seen[k] = 1; });
      ls.set('cp:tips', seen);
      ov.classList.add('out');
      setTimeout(() => ov.remove(), 250);
      go('rooster');
    };
    /* overslaan: twee keer snel op het logo linksboven tikken (de rondleiding ligt eroverheen, dus kijken we waar je tikt) */
    let logoTap = 0;
    ov.addEventListener('click', e => {
      const mk = sh.querySelector('.hmark');
      if (!mk) return;
      const r = mk.getBoundingClientRect(), pad = 10;
      if (e.clientX < r.left - pad || e.clientX > r.right + pad || e.clientY < r.top - pad || e.clientY > r.bottom + pad) return;
      const t = performance.now();
      if (t - logoTap < 500) { buzz(10); toast('Rondleiding overgeslagen'); finish(); }
      logoTap = t;
    });
    /* reageert meteen op "Volgende": het uitgelichte vak verandert direct van vorm en plek naar het volgende stuk
       (ook naar een ander tabblad), terwijl het kaartje wisselt. Geen wachttijden of donker scherm ertussen */
    const show = async () => {
      if (ended) return;
      const [k, tab, find] = TOUR[i];
      const my = ++stepN; place = null; unScroll(); /* een oude stap die nog bezig is, stopt hiermee */
      const t0 = performance.now();
      const fading = card.classList.contains('in');
      card.classList.remove('in');
      const other = S.tab !== tab;
      if (other) {
        go(tab, false, true); /* zonder schuiven, anders meet het vak een scherm dat nog onderweg is */
        /* wel zichtbaar wisselen: het nieuwe scherm komt zacht op (alleen doorzichtigheid, dan klopt het meten) en de rand
           van het vak trekt even samen */
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          try { main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'ease-out' }); } catch (e) {}
          try { hole.animate([{ outlineOffset: '14px', outlineColor: 'transparent' }, { outlineOffset: '2px' }], { duration: 340, easing: 'cubic-bezier(.2, .8, .2, 1)' }); } catch (e) {}
        }
      }
      let el = null;
      for (let t = 0; t < 100 && !ended && my === stepN && !(el = find()); t++) await wait(50); /* even wachten tot het geladen is (hooguit 5 s) */
      if (ended || my !== stepN) return;
      const tabBtn = sh.querySelector(`nav.tabs [data-tab="${tab}"]`);
      /* één stuk of meerdere stukken onder elkaar (dan het hele gebied eromheen uitlichten). Tijdens rustig scrollen
         rekenen we met de plek waar het stuk straks staat, zodat het vak meteen naar zijn eindplek gaat */
      let els = el ? [].concat(el) : [];
      let moving = false, target = main.scrollTop;
      /* het scherm is intussen opnieuw getekend (bijv. absentie of cijfers net binnen): de nieuwe stukken opzoeken */
      const fresh = () => { if (els.length && els.some(e => !e.isConnected)) { const f = find(); if (f) els = [].concat(f); } };
      const area = () => { fresh(); const dy = moving ? target - main.scrollTop : 0; return els.map(e => e.getBoundingClientRect()).reduce((u, b) => ({ left: Math.min(u.left, b.left), top: Math.min(u.top, b.top - dy), right: Math.max(u.right, b.right), bottom: Math.max(u.bottom, b.bottom - dy) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }); };
      const [title, text] = TIPS[k];
      const html = `<div class="wsteps" aria-label="Stap ${i + 1} van ${TOUR.length}">${TOUR.map((_, n) => `<i class="${n < i ? 'done' : n === i ? 'on' : ''}"></i>`).join('')}</div>
        <div class="tip-h"><span class="tip-i">${i + 1}</span><b>${esc(title)}</b></div><p>${text}</p>
        <div class="tour-btns"><button class="btn" data-a="next">${i === TOUR.length - 1 ? 'Klaar' : 'Volgende'}</button></div>`;
      /* hoe hoog het nieuwe kaartje wordt, al meten voordat de tekst erin staat (onzichtbare kopie), zodat het vak
         meteen weet waar het moet stoppen */
      const probe = card.cloneNode(false);
      probe.className = 'tour-card'; probe.style.cssText = 'visibility:hidden;top:0;bottom:auto;transition:none';
      probe.innerHTML = html; ov.appendChild(probe);
      let cardH = probe.offsetHeight; probe.remove();
      /* het kaartje staat altijd onderin, net boven de tabbalk; het uitgelichte stuk komt erboven */
      const nav = sh.querySelector('nav.tabs');
      const navTop = () => nav ? nav.getBoundingClientRect().top : app.getBoundingClientRect().bottom;
      const dock = () => { card.style.top = ''; card.style.bottom = (app.getBoundingClientRect().bottom - navTop() + 12) + 'px'; };
      /* naar het stuk scrollen: op een ander tabblad meteen, binnen hetzelfde tabblad rustig */
      if (els.length) {
        const M = main.getBoundingClientRect();
        target = Math.max(0, Math.min(main.scrollHeight - main.clientHeight, main.scrollTop + area().top - M.top - 10)); /* bovenkant van het stuk net onder de kop */
        if (Math.abs(target - main.scrollTop) > 2) {
          const smooth = !other && !matchMedia('(prefers-reduced-motion: reduce)').matches;
          main.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' });
          moving = smooth;
        }
      }
      /* uitlichten; opnieuw als de telefoon gedraaid wordt */
      place = () => {
        dock();
        const A = app.getBoundingClientRect(), M = main.getBoundingClientRect();
        const u = els.length ? area() : M, r = { left: u.left, top: u.top, bottom: u.bottom, width: u.right - u.left };
        const cardTop = navTop() - 12 - cardH;
        const top = Math.max(r.top, M.top + 4) - 6, bottom = Math.min(r.bottom, M.bottom - 4, cardTop - 12) + 6;
        Object.assign(hole.style, { left: (r.left - A.left - 6) + 'px', top: (top - A.top) + 'px', width: (r.width + 12) + 'px', height: Math.max(40, bottom - top) + 'px' });
        /* ring om het tabblad, binnen de breedte van de app (ook met het kloppen erbij, 6px) */
        if (tabBtn) { const b = tabBtn.getBoundingClientRect(), l = Math.max(b.left, A.left + 8), rt = Math.min(b.right, A.right - 8); Object.assign(ring.style, { left: (l - A.left) + 'px', top: (b.top - A.top) + 'px', width: Math.max(0, rt - l) + 'px', height: b.height + 'px' }); }
      };
      /* de eerste keer staat het vak meteen op zijn plek; daarna verandert het vloeiend van vorm en plek */
      if (!hole.dataset.placed) {
        [hole, ring].forEach(e => { e.style.transition = 'none'; });
        place();
        void hole.offsetWidth;
        [hole, ring].forEach(e => { e.style.transition = ''; });
        hole.dataset.placed = '1';
        ov.classList.remove('pre');
      } else place();
      /* het vak volgt het scrollen tot het echt stilstaat, zodat het altijd op de echte plek staat (ook als het rustig
         scrollen eerder stopt dan gepland of de pagina nog verschuift). Daarna nog een paar keer nakijken */
      let raf = 0, quiet = 0, lastScroll = 0, fixes = 0;
      const settle = () => {
        if (my !== stepN || ended) return;
        moving = false;
        /* staat het stuk niet waar het hoort (scrollen te vroeg gestopt, of het scrollen hapert even en gaat daarna
           door): er meteen heen. 'instant' stopt ook een rustig scrollen dat nog bezig is. Hooguit een paar keer */
        if (els.length && fixes < 8) {
          const M = main.getBoundingClientRect();
          const want = Math.max(0, Math.min(main.scrollHeight - main.clientHeight, main.scrollTop + area().top - M.top - 10));
          if (Math.abs(want - main.scrollTop) > 4) { fixes++; target = want; main.scrollTo({ top: want, behavior: 'instant' }); }
        }
        place();
      };
      const onScroll = () => {
        lastScroll = performance.now();
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (my === stepN && !ended) place(); });
        clearTimeout(quiet); quiet = setTimeout(settle, 220);
      };
      main.addEventListener('scroll', onScroll, { passive: true });
      main.addEventListener('scrollend', settle);
      const timers = [250, 500, 800, 1200].map(t => setTimeout(() => { if (performance.now() - lastScroll > 200) settle(); }, t));
      /* verschuift de pagina zonder dat er gescrold wordt (iets laadt later en duwt het stuk omlaag, of het scherm wordt
         opnieuw getekend): opnieuw plaatsen, en zo nodig er weer heen scrollen */
      const relayout = () => { if (my !== stepN || ended || performance.now() - lastScroll < 200) return; clearTimeout(quiet); quiet = setTimeout(settle, 60); };
      let ro = null, mo = null;
      try {
        ro = new ResizeObserver(relayout);
        const watch = () => { ro.disconnect(); if (main.firstElementChild) ro.observe(main.firstElementChild); els.forEach(e => e.isConnected && ro.observe(e)); };
        watch();
        mo = new MutationObserver(() => { fresh(); watch(); relayout(); });
        mo.observe(main, { childList: true });
      } catch (e) {}
      unScroll = () => { main.removeEventListener('scroll', onScroll); main.removeEventListener('scrollend', settle); clearTimeout(quiet); timers.forEach(clearTimeout); if (raf) cancelAnimationFrame(raf); raf = 0; if (ro) ro.disconnect(); if (mo) mo.disconnect(); };
      /* de nieuwe tekst pas als het oude kaartje weg is (anders wisselt hij midden in het vervagen) */
      if (fading) await wait(Math.max(0, 150 - (performance.now() - t0)));
      if (ended || my !== stepN) return;
      card.innerHTML = html;
      dock();
      if (Math.abs(card.offsetHeight - cardH) > 1) { cardH = card.offsetHeight; place(); }
      card.classList.add('in');
      let busyNext = false;
      card.querySelector('[data-a=next]').onclick = () => { if (busyNext) return; busyNext = true; buzz(8); if (++i >= TOUR.length) finish(); else show(); };
    };
    requestAnimationFrame(() => requestAnimationFrame(show)); /* eerst het donker laten zien, dan pas het (zware) rooster openen */
  }


  /* ---------- updates: zelf kijken of er een nieuwe versie op GitHub staat en die installeren ---------- */
  const UPD_API = 'https://api.github.com/repos/wesssaa/W.S.P/releases/latest';
  const verNum = v => String(v || '').replace(/^v/, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
  /* nummer achter -canary.N / -beta.N; een echte versie (zonder) is nieuwer dan elke canary van hetzelfde nummer */
  const preNum = v => { const m = /-(?:canary|beta)\.(\d+)$/.exec(String(v || '')); return m ? +m[1] : Infinity; };
  const newer = (a, b) => {
    const x = verNum(a), y = verNum(b);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return preNum(a) > preNum(b);
  };
  /* canary-updates (ontwikkelaarsopties): alleen op deze telefoon, dan ook pre-releases van GitHub */
  /* alleen als het ontwikkelaarsscherm met de code is ontgrendeld (dat geldt tot je de app sluit) én Canary-updates aan staat;
     zonder code krijg je altijd gewone versies, ook als de schakelaar van een eerdere keer nog aan staat */
  /* met "Zonder code" (ontwikkelaar) altijd canary; staat die uit, dan zoals eerst: alleen met de code én de schakelaar */
  /* opnieuw naar de nieuwste versie kijken (bijv. na het wisselen tussen canary en gewoon) */
  const resetUpdCheck = () => { ls.set('cp:updFound', null); ls.set('cp:updCheck', 0); };
  const canaryOn = () => !!(S.devOn && (devAlways() || ls.get('cp:canary', false)));
  const appVer = () => { try { return Native && Native.appVersion ? Native.appVersion() : ''; } catch (e) { return ''; } };
  const canUpdate = () => !!(Native && Native.installUpdate && appVer());
  /* via Android (het portaal kan verzoeken naar andere sites tegenhouden); in de preview gewoon met fetch */
  /* één vraag tegelijk (Android antwoordt via één callback). Vraag je iets voor een ander kanaal (canary/gewoon)
     terwijl er nog een loopt, dan eerst die afwachten en daarna een nieuwe vraag */
  let relPending = null; /* { ch, p } */
  const releaseJson = () => {
    if (!(Native && Native.fetchRelease)) return fetch(UPD_API, { headers: { Accept: 'application/vnd.github+json' } }).then(r => { if (!r.ok) throw new Error('GitHub ' + r.status); return r.json(); });
    const ch = canaryOn() && Native.fetchReleaseCanary ? 'canary' : 'gewoon';
    if (relPending) return relPending.ch === ch ? relPending.p : relPending.p.catch(() => {}).then(() => releaseJson());
    const job = { ch };
    job.p = new Promise((ok, bad) => {
      const end = () => { if (relPending === job) relPending = null; };
      window.__cpRel = t => { end(); t ? ok(JSON.parse(t)) : bad(new Error('GitHub')); };
      if (ch === 'canary') Native.fetchReleaseCanary(); else Native.fetchRelease();
      setTimeout(() => { if (relPending === job) { end(); bad(new Error('time-out')); } }, 20000);
    });
    relPending = job;
    return job.p;
  };
  /* de APK van een versie: C.R.H-v….apk; oudere versies hadden een APK met de oude naam */
  const apkAsset = assets => (assets || []).find(a => /^C\.R\.H.*\.apk$/i.test(a.name)) || (assets || []).find(a => /\.apk$/i.test(a.name));
  async function fetchRelease() {
    const j = await releaseJson(), asset = IOS ? (j.assets || []).find(a => /\.ipa$/i.test(a.name)) : apkAsset(j.assets);
    return asset ? { v: String(j.tag_name).replace(/^v/, ''), url: asset.browser_download_url, notes: j.body || '', size: asset.size } : null;
  }
  /* manual: via de knop in Meer (dan altijd tonen, ook als je hem had uitgesteld); test: ook als het geen nieuwere versie is */
  /* force: via de vernieuwknop (dan niet wachten op de 2 minuten tussen twee keer kijken) */
  async function checkUpdate(manual, test, force) {
    if (!canUpdate()) { if (manual) toast('Updaten kan alleen in de app'); return; }
    /* vanzelf zoeken naar updates alleen op wifi; via de knop in Meer altijd */
    if (!manual) { try { if (Native.onMobile && Native.onMobile()) return; } catch (e) {} }
    const cur = appVer();
    /* elke keer opnieuw kijken (dat kost bijna niks), maar niet vaker dan eens per 2 minuten als je snel heen en weer wisselt */
    let u = ls.get('cp:updFound', null);
    /* een eerder gevonden canary niet laten zien als canary nu niet mag (geen ontwikkelaarscode): opnieuw kijken */
    const isCanary = v => /-(canary|beta)\./.test(String(v || ''));
    if (u && isCanary(u.v) && !canaryOn()) { u = null; resetUpdCheck(); }
    if (manual || force || Date.now() - (ls.get('cp:updCheck', 0) || 0) > 2 * 60000) {
      try { u = await fetchRelease(); ls.set('cp:updCheck', Date.now()); ls.set('cp:updFound', u); }
      catch (e) { if (manual) toast('Kon niet kijken of er een update is'); return; }
    }
    if (!u || (!test && !newer(u.v, cur))) { if (manual) toast('Je hebt de nieuwste versie (' + cur + ')'); return; }
    let tries = 0, calm = 0;
    const attempt = () => {
      const sn = ls.get('cp:updSnooze', null);
      if (app.querySelector('.upd') || (!manual && sn && sn.v === u.v && Date.now() < sn.until)) return;
      /* niet midden in iets anders: een venster, cijfer unboxen, de rondleiding, of vernieuwen (draaiend rondje,
         cijfers nog aan het laden). Pas als het een halve seconde rustig is, zodat het scherm eerst klaar is met tekenen */
      const busy = app.querySelector('.modal, .ov, .terms, .tipcard, .tour') || sh.querySelector('.ptr.spin, [data-a=refresh].spin') || S.loadingGrades || S.packBusy;
      if (busy) calm = 0;
      if (busy || (!manual && calm < 1)) { if (!busy) calm++; if (++tries < 120) setTimeout(attempt, 500); return; }
      updSheet(u);
    };
    attempt();
  }
  const LATER = [[3600000, '1 uur'], [86400000, '1 dag'], [3 * 86400000, '3 dagen'], [7 * 86400000, '1 week']];
  /* ---------- uitleg bijwerken (Android): één keer, als animatie in een telefoontje ----------
     Zo echt mogelijk: het echte updatevenster van C.R.H, de downloadmelding van Android bovenin, de app Downloads,
     het installatievenster van Android, en daarna C.R.H zelf met "Bijgewerkt" en een poppetje dat de download in de
     prullenbak gooit. Ook af te spelen bij Ontwikkelaar */
  function updTutorial(onDone) {
    /* de eerste keer helemaal afspelen (geen overslaan); heb je hem al eens gezien, dan mag je hem overslaan */
    const seen = !!ls.get('cp:updTut', 0);
    const m = document.createElement('div');
    m.className = 'modal ut';
    m.innerHTML = `<div class="sheet"><h3>Zo werkt bijwerken</h3>
      <div class="ut-phone"><div class="ut-scr"></div><div class="ut-finger"></div></div>
      <p class="ut-cap" aria-live="polite"></p>
      <div class="row ut-end" style="display:none"><button class="btn ghost" data-a="again" style="flex:1">Opnieuw</button><button class="btn" data-a="ok" style="flex:1">Begrepen</button></div>
      ${seen ? '<button class="linkbtn ut-skip" data-a="skip" style="text-align:center;border-bottom:0;color:var(--muted);font-size:13px">Overslaan</button>' : '<div class="ut-skip" aria-hidden="true"></div>'}</div>`;
    app.appendChild(m);
    const scr = m.querySelector('.ut-scr'), fing = m.querySelector('.ut-finger'), cap = m.querySelector('.ut-cap');
    const found = ls.get('cp:updFound', null) || {}, v = found.v || '2.8.0', cur = appVer() || '2.7.9', file = 'C.R.H-v' + v + '.apk';
    const notes = (String(found.notes || '').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 2).join('\n')) || '- Kleine verbeteringen en fixes';
    const n = now(), clock = pad(n.getHours()) + ':' + pad(n.getMinutes());
    const icon = `<img class="ut-icon" src="${ASSET('mark.png')}" alt="">`;
    const status = `<div class="ut-status"><span>${clock}</span><span class="ut-sicons"><i></i><i></i><b></b></span></div>`;
    const apkIc = '<svg class="ut-apkic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18c0-3.3 2.7-6 6-6s6 2.7 6 6z"/><path d="M8 11.5 6.6 9.4M16 11.5l1.4-2.1" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="9.6" cy="15.3" r=".9" fill="#fff"/><circle cx="14.4" cy="15.3" r=".9" fill="#fff"/></svg>';
    let run = 0;
    const close = () => { run++; m.remove(); ls.set('cp:updTut', 1); if (onDone) onDone(); };
    m.querySelector('[data-a=ok]').onclick = close;
    m.querySelector('[data-a=again]').onclick = () => play();
    if (seen) m.querySelector('[data-a=skip]').onclick = close;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    /* vinger naar een knop in het scherm en tikken */
    const tapOn = async (sel, id) => {
      const t = scr.querySelector(sel);
      if (!t || id !== run) return;
      const p = m.querySelector('.ut-phone').getBoundingClientRect(), b = t.getBoundingClientRect();
      fing.style.opacity = '1';
      fing.style.transform = `translate(${b.left - p.left + b.width / 2 - 14}px, ${b.top - p.top + b.height / 2 - 14}px)`;
      await sleep(700); if (id !== run) return;
      /* indrukken en weer loslaten: even kleiner en dan terug (blijft niet ingedrukt staan) */
      fing.classList.add('tap'); t.classList.add('pressed');
      /* alleen schalen (los van transform en van andere animaties), dus het element blijft op zijn plek */
      try { t.animate([{ scale: 1, filter: 'none' }, { scale: .93, filter: 'brightness(.9)', offset: .45 }, { scale: 1, filter: 'none' }], { duration: 420, easing: 'ease' }); } catch (e) {}
      await sleep(420); fing.classList.remove('tap'); fing.style.opacity = '0';
    };
    const say = (nr, text) => { cap.innerHTML = `<span><b class="ut-nr">${nr}</b> ${text}</span>`; };
    /* het rooster van C.R.H, versimpeld, als achtergrond */
    const appBg = `<div class="ut-app"><div class="ut-hd">${icon}<b>Rooster</b></div>
      <div class="ut-wk"><i></i><i></i><i></i><i></i><i></i></div>
      ${[0, 1, 2, 3].map(() => '<div class="ut-les"><b></b><span></span><i></i></div>').join('')}
      <div class="ut-nav"><i class="on"></i><i></i><i></i><i></i></div></div>`;
    async function play() {
      const id = ++run;
      m.querySelector('.ut-end').style.display = 'none'; m.querySelector('.ut-skip').style.display = '';
      fing.style.opacity = '0'; fing.style.transform = 'translate(170px, 400px)';

      /* 1: het echte updatevenster */
      say(1, 'C.R.H laat weten dat er een nieuwe versie is. Tik op <b>Nu bijwerken</b>.');
      scr.innerHTML = status + appBg + `<div class="ut-dim"></div><div class="ut-sheet">
        <b class="h">Nieuwe versie: ${esc(v)}</b>
        <small>Je hebt nu ${esc(cur)} · download 0,5 MB. Je cijfers, reminders en instellingen blijven gewoon staan.</small>
        <div class="ut-notes">${esc(notes).replace(/\n/g, '<br>')}</div>
        <div class="ut-btn" data-t="go">Nu bijwerken</div>
        <small class="ut-msg"></small>
        <small class="lbl">Nu geen tijd? Herinner me over</small>
        <div class="ut-seg"><i class="on">1 uur</i><i>1 dag</i><i>3 dagen</i><i>1 week</i></div>
        <div class="ut-btn ghost">Later herinneren</div></div>`;
      await sleep(1300); await tapOn('[data-t=go]', id); if (id !== run) return;

      /* 2: Android downloadt: melding bovenin met de voortgang */
      say(2, 'Android downloadt de nieuwe versie. Bovenin zie je hoe ver hij is.');
      scr.querySelector('[data-t=go]').classList.add('off');
      const msg = scr.querySelector('.ut-msg');
      scr.insertAdjacentHTML('beforeend', `<div class="ut-heads"><div class="ut-nh"><span class="ut-dlic">↓</span><b>Downloads</b><em>nu</em></div>
        <b>C.R.H bijwerken</b><small class="ut-np">${esc(file)} · 0%</small><div class="ut-prog"><i></i></div></div>`);
      const bar = scr.querySelector('.ut-prog i'), np = scr.querySelector('.ut-np');
      for (let i = 0; i <= 100; i += 5) {
        if (id !== run) return;
        bar.style.width = i + '%'; np.textContent = file + ' · ' + i + '%'; msg.textContent = 'Downloaden… ' + i + '%';
        await sleep(90);
      }
      await sleep(400); if (id !== run) return;

      /* 3: klaar: de melding "Update klaar om te installeren", tik erop: Downloads gaat open */
      say(3, 'Klaar! Tik op de melding <b>Update klaar om te installeren</b> (of op <b>Open Downloads</b> in C.R.H).');
      msg.textContent = 'Gedownload! Tik op Open Downloads…';
      scr.querySelector('[data-t=go]').classList.remove('off'); scr.querySelector('[data-t=go]').textContent = 'Open Downloads';
      scr.querySelector('.ut-heads').outerHTML = `<div class="ut-heads" data-t="note"><div class="ut-nh">${icon}<b>C.R.H</b><em>nu</em></div>
        <b>Update klaar om te installeren</b><small>Tik hier, dan op ${esc(file)} en kies Installeren.</small></div>`;
      await sleep(1500); await tapOn('[data-t=note]', id); if (id !== run) return;

      say(3, 'Tik in <b>Downloads</b> op de nieuwe versie.');
      scr.innerHTML = status + `<div class="ut-dl"><div class="ut-dlbar"><span>←</span><b>Downloads</b><span>⌕</span></div>
        <small class="ut-dlday">Vandaag</small>
        <div class="ut-row" data-t="apk"><span class="ut-fic apk">${apkIc}</span><span><b>${esc(file)}</b><small>0,5 MB · ${clock}</small></span></div>
        <small class="ut-dlday">Eerder</small>
        <div class="ut-row"><span class="ut-fic img"></span><span><b>IMG_2041.jpg</b><small>2,1 MB · gisteren</small></span></div>
        <div class="ut-row"><span class="ut-fic pdf">PDF</span><span><b>Lestijden.pdf</b><small>140 kB · 12 nov.</small></span></div></div>`;
      await sleep(1200); await tapOn('[data-t=apk]', id); if (id !== run) return;

      /* 4: het installatievenster van Android */
      say(4, 'Android vraagt of je wilt bijwerken. Kies <b>Installeren</b>: het is een update, dus je gegevens blijven staan.');
      scr.insertAdjacentHTML('beforeend', `<div class="ut-dim"></div><div class="ut-inst">
        <div class="ut-ih">${icon}<b>C.R.H</b></div>
        <p>Wil je deze app updaten? Je bestaande gegevens blijven bewaard.</p>
        <div class="ut-ib"><span>Annuleren</span><span class="go" data-t="inst">Installeren</span></div></div>`);
      await sleep(1500); await tapOn('[data-t=inst]', id); if (id !== run) return;
      const inst = scr.querySelector('.ut-inst');
      inst.innerHTML = `<div class="ut-ih">${icon}<b>C.R.H</b></div><p>Installeren…</p><div class="ut-ind"><i></i></div>`;
      await sleep(1800); if (id !== run) return;
      inst.innerHTML = `<div class="ut-ih">${icon}<b>C.R.H</b></div><p>App geïnstalleerd.</p><div class="ut-ib"><span>Gereed</span><span class="go" data-t="open">Openen</span></div>`;
      await sleep(900); await tapOn('[data-t=open]', id); if (id !== run) return;

      /* 5: C.R.H gaat open: "Bijgewerkt", en de download gaat de prullenbak in */
      say(5, 'C.R.H is bijgewerkt. De download heb je niet meer nodig: die gooit de app zelf weg.');
      scr.innerHTML = status + appBg + `<div class="ut-done"><div class="ut-dh"><span>✓</span><b>Bijgewerkt naar ${esc(v)}</b></div>
        <small>De update is gelukt. Je cijfers, reminders en instellingen staan er nog.</small></div>
        <div class="ut-store"><div class="ut-sh"><b>Opslag</b><small class="ut-sv">Downloads · 12,5 MB</small></div><div class="ut-sb"><i></i></div><small class="ut-free">0,5 MB vrijgemaakt</small></div>
        <div class="ut-clean"><div class="ut-ground"></div>
          <svg class="ut-bin" viewBox="0 0 40 48" aria-hidden="true"><path class="ut-lid" d="M4 10h32M15 10V6h10v4"/><path d="M8 14l3 30h18l3-30M16 20v18M24 20v18"/></svg>
          <div class="ut-walker"><div class="ut-file">${apkIc}<small>APK</small></div>
            <svg class="ut-man" viewBox="0 0 40 70" aria-hidden="true"><circle cx="20" cy="9" r="7"/><path d="M20 16v24M20 24l14-4M20 24l-10 10"/><path class="ut-leg1" d="M20 40l-8 22"/><path class="ut-leg2" d="M20 40l8 22"/></svg></div></div>`;
      await sleep(700); if (id !== run) return;
      scr.querySelector('.ut-clean').classList.add('go');
      /* zodra de download in de prullenbak ligt: de opslag wordt een stukje leger */
      await sleep(2700); if (id !== run) return;
      scr.querySelector('.ut-store').classList.add('freed');
      scr.querySelector('.ut-sv').textContent = 'Downloads · 12,0 MB';
      await sleep(1900); if (id !== run) return;
      cap.innerHTML = '<span><b class="ut-nr">✓</b> Zo werkt het. De volgende keer ga je zelf door deze stappen.</span>';
      m.querySelector('.ut-end').style.display = ''; m.querySelector('.ut-skip').style.display = 'none';
    }
    play();
  }
  function updSheet(u) {
    let later = 3600000; /* standaard 1 uur */
    const m = document.createElement('div');
    m.className = 'modal upd';
    m.innerHTML = `<div class="sheet"><h3>Nieuwe versie: ${esc(u.v)}</h3>
      <p class="small muted">Je hebt nu ${esc(appVer())}${u.size ? ' · download ' + dec((u.size / 1048576).toFixed(1)) + ' MB' : ''}. Je cijfers, reminders en instellingen blijven gewoon staan.</p>
      ${u.notes ? `<div class="updnotes">${esc(u.notes).replace(/\n/g, '<br>')}</div>` : ''}
      <button class="btn" data-a="go">Nu bijwerken</button>
      <div class="small" data-updmsg style="text-align:center"></div>
      <div class="lbl" style="margin-top:6px">Nu geen tijd? Herinner me over</div>
      <div class="seg">${LATER.map(([k, l]) => `<button class="${k === later ? 'on' : ''}" data-later="${k}">${l}</button>`).join('')}</div>
      <button class="btn ghost" data-a="later">Later herinneren</button></div>`;
    const msg = m.querySelector('[data-updmsg]'), go = m.querySelector('[data-a=go]');
    m.querySelectorAll('[data-later]').forEach(b => {
      b.onclick = () => { later = +b.dataset.later; m.querySelectorAll('[data-later]').forEach(x => x.classList.toggle('on', x === b)); };
    });
    m.querySelector('[data-a=later]').onclick = () => {
      ls.set('cp:updSnooze', { v: u.v, until: Date.now() + later });
      m.remove();
      if (S.tab === 'rooster' && !sh.querySelector('.modal, .panel, .ov')) renderRooster(); /* vakje "Update beschikbaar" onderaan */
      toast('Je krijgt het over ' + LATER.find(x => x[0] === later)[1] + ' weer te zien');
    };
    const startDl = () => {
      go.disabled = true;
      msg.textContent = IOS ? 'SideStore openen…' : 'Downloaden…';
      if (!IOS) ls.set('cp:updDl', 1); /* na de update: tip om de download op te ruimen */
      Native.installUpdate(u.url);
    };
    go.onclick = () => {
      if (!canUpdate()) { msg.textContent = 'Updaten kan alleen in de app.'; return; }
      /* meteen downloaden (op de achtergrond), en op Android tegelijk altijd de uitleg laten zien (gewone versie en
         canary). Nog nooit gezien: helemaal afkijken; al eens gezien: met Overslaan (zie updTutorial) */
      startDl();
      if (!IOS) updTutorial();
    };
    window.__cpUpd = (st, pct) => {
      if (st === 'busy') { go.disabled = true; msg.textContent = 'Downloaden… ' + (pct || 0) + '%'; return; }
      go.disabled = false;
      msg.textContent = UPD_MSG[st] || 'Downloaden mislukt. Controleer je internet en probeer het opnieuw.';
      /* klaar: Downloads openen om te installeren (de app mag zelf niet installeren, dat wantrouwt Play Protect) */
      if (st === 'ready' && Native && Native.openDownloads) { go.textContent = 'Open Downloads'; go.onclick = () => Native.openDownloads(); }
      if (st === 'ready') popupHint(msg);
    };
    app.appendChild(m);
  }
  /* wat de app terugmeldt na "Nu bijwerken": iPhone geeft het aan SideStore (of Safari), Android aan de browser.
     De app installeert zelf niets (Play Protect); een andere stand is "fail" */
  const UPD_MSG = {
    sidestore: 'Tik in SideStore op Installeren. Daarna open je C.R.H gewoon weer.',
    browser: 'SideStore niet gevonden: de download staat in Safari. Zet hem via SideStore → My Apps → + erop.',
    download: 'De download start in je browser. Tik daarna op de download (of open hem in Bestanden) en kies Installeren.',
    busy: 'Downloaden…',
    ready: 'Gedownload! Tik op Open Downloads (of op de melding "Update klaar om te installeren"), tik op de nieuwe versie en kies Installeren. Na de update ruimt de app de download zelf op.',
  };
  /* Xiaomi/Redmi/POCO zetten "Zwevende meldingen" (de pop-up bovenin) standaard uit voor apps van buiten de Play Store.
     De app mag dat niet zelf aanzetten: één tik naar de juiste instelling, de volgende update komt dan als pop-up */
  function popupHint(el) {
    if (!el || IOS || !Native || !Native.openUpdateChannel || !(Native.isXiaomi && Native.isXiaomi()) || el.parentNode.querySelector('.pophint')) return;
    const b = document.createElement('button');
    b.className = 'linkbtn pophint';
    b.style.cssText = 'text-align:center;font-size:13px;border-bottom:0;margin-top:6px';
    b.textContent = 'Geen pop-up gezien? Zet "Zwevende meldingen" aan bij Updates ›';
    b.onclick = () => Native.openUpdateChannel();
    el.insertAdjacentElement('afterend', b);
  }
  /* bij het openen van de app, en als je terugkomt in de app (dan is "herinner me over…" misschien voorbij) */
  /* ontwikkelaar: zelf kiezen welke versie (canary of gewoon) je installeert */
  function pickRelease() {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>Kies een versie</h3><div class="spinner" style="margin:6px auto"></div><button class="btn ghost" data-a="close">Sluiten</button></div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    app.appendChild(m);
    let kind = 'canary', all = null;
    const show = list => {
      all = list;
      const cur = appVer();
      const rows = (list || []).filter(r => !r.draft && (kind === 'canary' ? r.prerelease : !r.prerelease)).map(r => {
        const asset = apkAsset(r.assets);
        const v = String(r.tag_name).replace(/^v/, ''), d = new Date(r.published_at);
        const mine = v === cur, older = cur && !mine && newer(cur, v);
        const state = mine ? 'je hebt deze' : older ? 'ouder: kan niet (Android staat terugzetten niet toe)' : '';
        return asset ? `<button class="setrow" data-rel="${esc(v)}"${mine || older ? ' disabled style="opacity:.45"' : ''}>
          <span class="sr-t"><b>${esc(v)} ${r.prerelease ? '<span class="tag">CANARY</span>' : ''}</b><small>${pad(d.getDate())}-${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}${state ? ' · ' + state : ''}</small></span><span class="go">›</span></button>` : '';
      }).join('');
      m.querySelector('.sheet').innerHTML = `<h3>Kies een versie</h3>
        <div class="seg">${[['normaal', 'Normaal'], ['canary', 'Canary']].map(([k, l]) => `<button class="${kind === k ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
        <div style="max-height:50vh;overflow-y:auto">${rows || `<p class="small muted">Geen ${kind === 'canary' ? 'canary-versies' : 'versies'} gevonden.</p>`}</div><button class="btn ghost" data-a="close">Sluiten</button>`;
      m.querySelectorAll('[data-kind]').forEach(b => { b.onclick = () => { kind = b.dataset.kind; show(all); }; });
      m.querySelectorAll('[data-rel]:not([disabled])').forEach(b => {
        b.onclick = () => {
          const r = all.find(x => String(x.tag_name).replace(/^v/, '') === b.dataset.rel), asset = apkAsset(r.assets);
          m.remove();
          updSheet({ v: b.dataset.rel, url: asset.browser_download_url, notes: r.body || '', size: asset.size });
        };
      });
    };
    if (Native && Native.fetchReleaseList) {
      window.__cpRelList = t => { let l = null; try { l = JSON.parse(t); } catch (e) {} show(l); };
      Native.fetchReleaseList();
    } else fetch('https://api.github.com/repos/wesssaa/W.S.P/releases?per_page=12').then(r => r.json()).then(show).catch(() => show(null));
  }

  /* allereerste keer: is deze APK al verouderd, dan eerst bijwerken (zo krijgt iedereen die de app doorgestuurd krijgt
     meteen de nieuwste). Het bijwerken begint meteen: SideStore (iPhone) of de browser (Android) neemt het over */
  async function firstUpdate(next) {
    let finished = false;
    /* klaar (geen update, of "Verder met deze versie"): niet meer luisteren */
    const go = () => {
      if (finished) return;
      finished = true;
      if (window.__cpUpd === onUpd) window.__cpUpd = null;
      ls.set('cp:firstUpd', 1);
      m.remove();
      next();
    };
    let onUpd = null;
    const m = document.createElement('div');
    m.className = 'modal upd';
    if (!canUpdate()) { ls.set('cp:firstUpd', 1); return next(); }
    m.innerHTML = `<div class="sheet"><h3>Even kijken…</h3><p class="small muted">Is er al een nieuwere versie van C.R.H?</p><div class="spinner" style="margin:6px auto"></div></div>`;
    app.appendChild(m);
    let u = null;
    try { u = await Promise.race([fetchRelease(), new Promise((_, bad) => setTimeout(() => bad(new Error('time-out')), 8000))]); } catch (e) {}
    if (!u || !newer(u.v, appVer())) return go();
    ls.set('cp:updFound', u);
    let started = false;
    const draw = () => {
      m.innerHTML = `<div class="sheet"><h3>Eerst bijwerken</h3>
        <p class="small" style="color:var(--fg2)">Je hebt versie ${esc(appVer())}, de nieuwste is <b>${esc(u.v)}</b>. ${IOS ? 'SideStore gaat zo open om hem bij te werken' : 'Hij wordt zo gedownload; daarna tik je op de download en kies je Installeren'}, dan heb je meteen alles wat nieuw is.</p>
        <div class="small" data-updmsg style="text-align:center;font-weight:700;color:var(--accent-text)"></div><div data-stuck></div></div>`;
    };
    const msg = t => { const el = m.querySelector('[data-updmsg]'); if (el) el.textContent = t; };
    /* opnieuw proberen of toch eerst met deze versie verder */
    /* mislukt of geannuleerd: opnieuw proberen (bijwerken is verplicht); pas na 2 keer mislukken een uitweg (bijv. geen internet) */
    let fails = 0;
    const choices = text => {
      fails++;
      msg(text);
      const box = m.querySelector('[data-stuck]');
      if (!box) return;
      box.innerHTML = '<div class="row"><button class="btn" data-a="again" style="flex:1">Opnieuw</button></div>';
      box.querySelector('[data-a=again]').onclick = () => { started = false; start(); };
      if (fails >= 2) { const s = document.createElement('div'); s.setAttribute('data-stuck2', ''); box.appendChild(s); s.innerHTML = '<button class="linkbtn" style="text-align:center;font-size:13px;color:var(--muted);border-bottom:0">Lukt het echt niet? Ga verder</button>'; s.firstChild.onclick = go; }
    };
    const start = () => {
      if (started || finished) return;
      started = true;
      draw();
      msg(IOS ? 'SideStore openen…' : 'Downloaden…');
      if (!IOS) ls.set('cp:updDl', 1);
      Native.installUpdate(u.url);
    };
    onUpd = (st, pct) => {
      if (finished) return;
      if (st === 'busy') { msg('Downloaden… ' + (pct || 0) + '%'); return; }
      started = false;
      if (!UPD_MSG[st]) { draw(); choices('Bijwerken mislukt. Controleer je internet.'); return; }
      /* SideStore of de browser neemt het over: niet vanzelf opnieuw openen als je terugkomt,
         zelf kiezen tussen nog eens proberen en verder met deze versie */
      msg(UPD_MSG[st]);
      if (st === 'ready') popupHint(m.querySelector('[data-updmsg]'));
      const box = m.querySelector('[data-stuck]');
      if (box) {
        const dlBtn = st === 'ready' && Native && Native.openDownloads;
        box.innerHTML = `<div class="row"><button class="btn ghost" data-a="on" style="flex:1">Verder met deze versie</button><button class="btn" data-a="again" style="flex:1">${dlBtn ? 'Open Downloads' : 'Opnieuw'}</button></div>`;
        box.querySelector('[data-a=on]').onclick = go;
        box.querySelector('[data-a=again]').onclick = dlBtn ? () => Native.openDownloads() : start;
      }
    };
    window.__cpUpd = onUpd;
    start();
  }

  /* bij het openen: eerst rooster en cijfers laten laden (die gaan voor), dan pas naar een update kijken */
  function checkUpdateWhenLoaded() {
    let tries = 0;
    const wait = () => {
      const busy = !S.rooster[S.rMonday && S.rMonday.getTime()] || (!S.grades && !S.gradesErr) || S.loadingGrades;
      if (busy && ++tries < 30) return setTimeout(wait, 1000);
      checkUpdate(false);
    };
    setTimeout(wait, 1500);
  }
  /* eerste keer openen na een update: laten zien dat het gelukt is, met wat er nieuw is */
  function showUpdated() {
    const cur = appVer();
    if (!cur) return;
    /* 2.5.6 onthield de versie nog niet: had die al eens naar updates gekeken, dan kom je van een oudere versie */
    const last = ls.get('cp:lastVer', null) || (ls.get('cp:updCheck', 0) ? '0' : null);
    ls.set('cp:lastVer', cur);
    /* bijgewerkt via de browser: de APK blijft in Downloads staan. De app mag die zelf niet weghalen (daar is weer
       extra toestemming voor nodig, en dat wantrouwt Play Protect), dus één keer zeggen dat het kan */
    let dl = !IOS && ls.get('cp:updDl', 0);
    if (!last || !newer(cur, last)) return;
    ls.set('cp:updDl', 0);
    /* door Android gedownload: de app mag die download zelf weghalen, dan is een tip niet nodig */
    try { if (Native && Native.cleanupUpdate && Native.cleanupUpdate()) dl = false; } catch (e) {}
    const found = ls.get('cp:updFound', null), notes = found && found.v === cur ? found.notes : '';
    let tries = 0;
    const attempt = () => {
      if (app.querySelector('.tipcard, .modal, .ov, .terms, .tour')) { if (++tries < 60) setTimeout(attempt, 1000); return; }
      const w = document.createElement('div');
      w.className = 'tipwrap';
      w.innerHTML = `<div class="tipcard" role="dialog"><div class="tip-h"><span class="tip-i">✓</span><b>Bijgewerkt naar ${esc(cur)}</b></div>
        <p>De update is gelukt. Je cijfers, reminders en instellingen staan er nog.</p>
        ${dl ? `<p class="small muted">Tip: de download (C.R.H-v${esc(cur)}.apk) heb je niet meer nodig. Je kunt hem verwijderen uit Downloads of Bestanden.</p>` : ''}
        ${notes ? `<div class="updnotes" hidden>${esc(notes).replace(/\n/g, '<br>')}</div>` : ''}
        <div class="tour-btns">${notes ? '<button class="btn ghost" data-a="new">Wat is er nieuw?</button>' : ''}<button class="btn" data-a="ok">Top</button></div></div>`;
      const close = () => { w.classList.add('out'); setTimeout(() => w.remove(), 220); };
      w.onclick = e => {
        if (e.target.closest('[data-a=new]')) { w.querySelector('.updnotes').hidden = false; e.target.closest('[data-a=new]').remove(); return; }
        if (e.target === w || e.target.closest('[data-a=ok]')) close();
      };
      app.appendChild(w);
    };
    setTimeout(attempt, 1200);
  }
  showUpdated();
  checkUpdateWhenLoaded();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdateWhenLoaded(); });

  /* link buiten de app openen (YouTube-app of browser) */
  const openUrl = url => { if (Native && Native.open) Native.open(url); else window.open(url, '_blank'); };
  function devUnlock(redraw) {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="sheet"><h3>Ontwikkelaar</h3><label class="lbl">Code</label>
      <input type="text" inputmode="text" class="secret" data-f="code" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"><div class="zerr"></div>
      <div class="row"><button class="btn" data-a="go">Openen</button><button class="btn ghost" data-a="close">Annuleren</button></div></div>`;
    /* alleen een SHA-256-hash van de code staat in de app, niet de code zelf */
    const DEV_HASH = '8ec53467b0cab19cdcca97a9273571fd10a273d57af52033721499cc0328684e';
    const go = async () => {
      let hex = '';
      try {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ichthusplus:' + m.querySelector('[data-f=code]').value.trim()));
        hex = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
      } catch (e) {}
      if (hex === DEV_HASH) { S.devOn = true; S.devOpen = true; m.remove(); redraw(); }
      else if (m.querySelector('[data-f=code]').value.trim().toLowerCase() === 'joep') { m.remove(); openUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'); } /* 🎵 */
      else m.querySelector('.zerr').innerHTML = errBox('Verkeerde code.');
    };
    m.querySelector('[data-a=go]').onclick = go;
    m.querySelector('[data-f=code]').onkeydown = e => { if (e.key === 'Enter') go(); };
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-a=close]')) m.remove(); });
    app.appendChild(m);
    setTimeout(() => m.querySelector('[data-f=code]').focus(), 50);
  }
  const ABS_SOORT = ['Te laat', 'Materiaal vergeten', 'Eruit gestuurd', 'Absent', 'Huiswerk vergeten'];
  const DEV_SUBJ = [['wi', 'Wiskunde'], ['ne', 'Nederlandse taal'], ['en', 'Engelse taal'], ['gs', 'Geschiedenis'], ['bi', 'Biologie']];
  const devSubjects = () => S.grades && S.grades.subjects.length ? S.grades.subjects.map(s => [s.afk, s.name]) : DEV_SUBJ;
  function addDevGrade(afk, val, w, soort) {
    const name = (devSubjects().find(s => s[0] === afk) || [afk, afk])[1];
    const num = toNum(val);
    S.dev.push({
      dev: true, id: 'dev' + Date.now() + Math.random().toString(36).slice(2, 6), vak: name, afk, p: S.grades ? S.grades.current : '1', kind: 'toets',
      val: num != null ? num.toFixed(1) : String(val).trim().toUpperCase() || '?', num, oms: 'Testcijfer', code: '', soort, weging: String(w),
      datum: fmt(now()), herk: 'Geen'
    });
    updateNav();
  }
  function devCard() {
    const subs = devSubjects();
    const d = S.devForm || (S.devForm = { afk: subs[0][0], val: '7.5', w: 1, soort: 'Schriftelijke overhoring', ntype: 'grades', delay: 10 });
    const left = S.devTimerEnd ? Math.max(0, Math.ceil((S.devTimerEnd - Date.now()) / 1000)) : null;
    /* alleen te zien na het kleine linkje Ontwikkelaar onderaan (met de code, of zonder als "Zonder code" aan staat) */
    return `<div class="card-box dev-box"><div class="setting-h">Ontwikkelaar</div>
      <div class="small muted">Testcijfers zijn weg zodra je de app sluit.</div>
      <label class="toggle-row" style="padding:10px 0 4px"><span><b>Zonder code</b><small>${devAlways() ? 'aan: tik op Ontwikkelaar en hij gaat open zonder code, en je krijgt canary-updates' : 'uit: elke keer de code, en alleen canary als je dat hieronder aanzet'}. Alleen op deze telefoon.</small></span><input type="checkbox" data-a="devalways"${devAlways() ? ' checked' : ''}><i class="toggle"></i></label>
      <label class="toggle-row" style="padding:4px 0"><span><b>Tikvlakken tonen</b><small>Rode rand = de knop, gestreept = het extra (onzichtbare) tikvlak. Alleen op deze telefoon.</small></span><input type="checkbox" data-a="showhit"${ls.get('cp:showHit', false) ? ' checked' : ''}><i class="toggle"></i></label>
      <label class="lbl sec">Testcijfer</label>
      <div class="calc-row" style="margin-top:6px"><select data-dev="afk">${subs.map(s => `<option value="${esc(s[0])}"${s[0] === d.afk ? ' selected' : ''}>${esc(s[1])}</option>`).join('')}</select>
        <input type="text" inputmode="text" data-dev="val" value="${esc(d.val)}" placeholder="7.5"></div>
      <div class="seg" style="margin-top:8px">${[1, 2, 3, 4, 5].map(w => `<button class="${w === d.w ? 'on' : ''}" data-dw="${w}">${w}×</button>`).join('')}</div>
      <div class="seg" style="margin-top:8px">${[['Schriftelijke overhoring', 'SO'], ['Repetitie', 'REP'], ['Praktische opdracht', 'PO']].map(([k, l]) => `<button class="${k === d.soort ? 'on' : ''}" data-dt="${k}">${l}</button>`).join('')}</div>
      <div class="row" style="margin-top:10px;justify-content:flex-start"><button class="btn" data-a="devadd">Toevoegen</button><button class="btn ghost" data-a="devrand">Willekeurig</button></div>
      ${S.dev.length ? `<div class="listrow" style="margin-top:8px"><span class="muted">${S.dev.length} testcijfer${S.dev.length === 1 ? '' : 's'} actief</span><button class="linkbtn" data-a="devclear" style="width:auto;padding:0;border:0">Wissen</button></div>` : ''}
      <label class="lbl sec">Testmelding</label>
      <div class="seg" style="margin-top:6px">${[['grades', 'Cijfer'], ['hw', 'Huiswerk'], ['rooster', 'Rooster']].map(([k, l]) => `<button class="${k === d.ntype ? 'on' : ''}" data-dn="${k}">${l}</button>`).join('')}</div>
      <div class="seg" style="margin-top:8px">${[[0, 'Nu'], [5, '5 s'], [10, '10 s'], [30, '30 s'], [60, '1 min'], [300, '5 min']].map(([k, l]) => `<button class="${k === d.delay ? 'on' : ''}" data-dd="${k}">${l}</button>`).join('')}</div>
      <div class="row" style="margin-top:10px;justify-content:flex-start"><button class="btn" data-a="devnotify">Plan melding</button></div>
      <div class="small" data-devcount style="margin-top:8px;color:var(--accent);font-weight:700">${left != null ? (left > 0 ? `Melding over ${left} s… (je mag de app op de achtergrond zetten)` : '✓ Melding verstuurd') : ''}</div>
      <label class="lbl sec">Nieuwe aantekening</label>
      <div class="small muted" style="margin-top:6px">Zet een testaantekening bij Absentie (vandaag, bij het gekozen vak hierboven), met het label NIEUW, en telt hem mee in de totalen. Niet opgeslagen: weg zodra je de app sluit.</div>
      <div class="seg wrap" style="margin-top:8px">${ABS_SOORT.map(k => `<button class="${(d.absSoort || ABS_SOORT[0]) === k ? 'on' : ''}" data-das="${k}">${k}</button>`).join('')}</div>
      ${(d.absSoort || ABS_SOORT[0]) === 'Te laat' ? `<div class="seg" style="margin-top:8px">${[[true, 'Geoorloofd'], [false, 'Ongeoorloofd']].map(([k, l]) => `<button class="${(d.absOk === true) === k ? 'on' : ''}" data-dao="${k}">${l}</button>`).join('')}</div>` : ''}
      <div class="seg" style="margin-top:8px">${[[0, 'Nu'], [5, '5 s'], [10, '10 s'], [30, '30 s'], [60, '1 min']].map(([k, l]) => `<button class="${(d.absDelay || 0) === k ? 'on' : ''}" data-dad="${k}">${l}</button>`).join('')}</div>
      <div class="row" style="margin-top:8px;justify-content:flex-start"><button class="btn" data-a="devabs">Simuleer nieuwe aantekening</button></div>
      <div class="small" data-abscount style="margin-top:6px;color:var(--accent-text);font-weight:700"></div>
      <label class="lbl sec">Huiswerk</label>
      <div class="small muted" style="margin-top:6px">Zet testhuiswerk bij het gekozen vak hierboven (morgen), met het label NIEUW en het rode getalletje bij Huiswerk. Niet opgeslagen: weg na vernieuwen of als je de app sluit.</div>
      <div class="seg" style="margin-top:8px">${[[false, 'Huiswerk'], [true, 'Toets']].map(([k, l]) => `<button class="${!!d.hwToets === k ? 'on' : ''}" data-dht="${k}">${l}</button>`).join('')}</div>
      <div class="row" style="margin-top:8px;justify-content:flex-start"><button class="btn" data-a="devhw">Simuleer nieuw huiswerk</button></div>
      <label class="lbl sec">Crash</label>
      <div class="small muted" style="margin-top:6px">${IOS ? 'Stuurt meteen een testfoutmelding naar de developer.' : 'Start de app opnieuw met een testfoutmelding, zodat je het foutscherm ziet.'}</div>
      <div class="row" style="margin-top:8px;justify-content:flex-start"><button class="btn" data-a="devcrash">Simuleer crashmelding</button></div>
      <label class="lbl sec">Uitgelogd</label>
      <div class="small muted" style="margin-top:6px">Doe alsof je bent uitgelogd bij school of bij Zermelo: je krijgt het venster om opnieuw in te loggen, en het vakje bovenaan Rooster en Huiswerk. Inloggen via dat vakje is echt.${S.schoolOut || S.zmNeedLogin ? ' <b style="color:var(--accent-text)">Nu uitgelogd bij ' + [S.schoolOut && 'school', S.zmNeedLogin && 'Zermelo'].filter(Boolean).join(' en ') + '.</b>' : ''}</div>
      <div class="row" style="margin-top:8px;justify-content:flex-start;flex-wrap:wrap"><button class="btn" data-a="simoutschool">School</button><button class="btn" data-a="simoutzm">Zermelo</button>${S.schoolOut || S.zmNeedLogin ? '<button class="btn ghost" data-a="simoutstop">Stoppen</button>' : ''}</div>
      <label class="lbl sec">Dag en tijd</label>
      <div class="small muted" style="margin-top:6px">Doe alsof het een andere dag en tijd is, om bijv. de les van nu, uitval of reminders te testen. Alleen in de app: meldingen volgen de echte tijd.</div>
      ${simOff ? `<div class="small" style="margin-top:6px;color:var(--accent-text);font-weight:700">Gesimuleerd: ${esc(niceDay(dayStart(now())))} ${pad(now().getHours())}:${pad(now().getMinutes())}</div>` : ''}
      <div class="two" style="margin-top:8px"><input class="inp" type="date" data-sim="d" value="${ymd(now())}"><input class="inp" type="time" data-sim="t" value="${pad(now().getHours())}:${pad(now().getMinutes())}"></div>
      <div class="row" style="margin-top:8px;justify-content:flex-start"><button class="btn" data-a="simtime">Simuleren</button>${simOff ? '<button class="btn ghost" data-a="realtime">Echte tijd</button>' : ''}</div>
      <label class="lbl sec">Canary</label>
      <div class="small muted" style="margin-top:6px">Test-versies (pre-releases op GitHub) krijgen, alleen op deze telefoon. Gewone gebruikers krijgen die niet.${appVer() && /canary|beta/.test(appVer()) ? ' Je hebt nu canary ' + esc(appVer()) + '.' : ''}</div>
      <label class="toggle-row" style="padding:8px 0${devAlways() ? ';opacity:.55' : ''}"><span><b>Canary-updates</b><small>${devAlways() ? 'aan door "Zonder code" hierboven' : canaryOn() ? 'aan: je krijgt ook test-versies' : 'uit: alleen gewone versies'}</small></span><input type="checkbox" data-a="canary"${canaryOn() ? ' checked' : ''}${devAlways() ? ' disabled' : ''}><i class="toggle"></i></label>
      <div class="row" style="margin-top:4px;justify-content:flex-start"><button class="btn" data-a="canarynow">Installeer nieuwste canary</button><button class="btn ghost" data-a="canarypick">Kies een versie (normaal/canary)…</button></div>
      <label class="lbl sec">Update</label>
      <div class="small muted" style="margin-top:6px">Toont het updatevenster met de nieuwste versie van GitHub, ook als je die al hebt (dan wordt dezelfde versie opnieuw geïnstalleerd).</div>
      <div class="row" style="margin-top:8px;justify-content:flex-start"><button class="btn" data-a="devupd">Simuleer update</button><button class="btn ghost" data-a="devtut">Speel update-uitleg</button></div>
      <label class="lbl sec">Nieuwe gebruiker</label>
      ${ls.get('cp:simBackup', null) ? `<div class="small" style="margin-top:6px;color:var(--accent-text);font-weight:700">Simulatie actief</div>
        <div class="row" style="margin-top:8px;justify-content:flex-start"><button class="btn" data-a="simstop">Stoppen en alles terugzetten</button></div>`
        : `<div class="small muted" style="margin-top:6px">Doorloop de app alsof je hem net hebt gekregen: voorwaarden, thema kiezen, icoon, Zermelo koppelen, welkom en alle cijfers openen. Daarna kun je alles terugzetten.</div>
        <div class="row" style="margin-top:8px;justify-content:flex-start;flex-wrap:wrap"><button class="btn" data-a="simnew">Ingelogd blijven</button><button class="btn ghost" data-a="simnewlogin">Opnieuw inloggen</button></div>
        <div class="small muted" style="margin-top:6px"><b>Opnieuw inloggen</b> logt je ook uit bij school en Zermelo, zodat je het inloggen ook doorloopt. Je cijfers, rooster en Zermelo-koppeling komen terug zodra je weer inlogt en koppelt.</div>`}
      <button class="linkbtn" data-a="devoff" style="border-bottom:0">Ontwikkelaar sluiten</button></div>`;
  }
  /* "nieuwe gebruiker": de eerste-keer-instellingen tijdelijk wissen (met een reservekopie) en de app opnieuw starten */
  const SIM_KEYS = ['cp:terms', 'cp:termsDate', 'cp:iconPicked', 'cp:themePicked', 'cp:zmAsked', 'cijferpacks:v1', 'cp:hwdone', 'cp:tabs', 'cp:tips', 'cp:tourDone', 'cp:batteryAsked', 'cp:refreshAsked', 'cp:firstUpd', 'cp:widgetAsked'];
  /* uitloggen: een andere leerling heeft ander rooster en andere cijfers: alles van deze leerling weg, ook Zermelo.
     Thema, icoon en geluid blijven staan (die horen bij de telefoon) */
  function logoutAll() {
    if (Native && !DEMO) S.loggingOut = true;
    S.rooster = {};
    zermeloUnlink();
    stashAccount();
    ['cp:cache:grades', 'cijferpacks:v1', 'cp:hwdone', 'cp:hwrules', 'cp:hwseen', 'cp:docenten', 'cp:roosterKey', 'cp:zmurl2', 'cp:calcTarget', 'cp:zmAsked', 'cp:abs', 'cp:wk:r', 'cp:wk:hw', 'cp:absSeen', 'cp:absHidden', 'cp:tourDone', 'cp:klas', 'cp:ownHw', 'cp:nicks', 'cp:hwNew', 'cp:lokSeen']
      .forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
    ls.set('cp:cache:grades', null);
    if (Native) Native.logout(); else location.href = '/?logout=true';
  }
  /* relogin = ook uitloggen bij school en Zermelo, zodat je ook het inloggen doorloopt (zoals een echte nieuwe gebruiker);
     anders blijf je ingelogd en zie je alleen de eerste-keer-schermen */
  function simNewUser(relogin) {
    const backup = {};
    SIM_KEYS.forEach(k => { try { backup[k] = localStorage.getItem(k); localStorage.removeItem(k); } catch (e) {} });
    ls.set('cp:simBackup', backup);
    ls.set('cp:simNew', 1);
    if (relogin === true) logoutAll(); else location.reload();
  }
  function simStop() {
    const backup = ls.get('cp:simBackup', {}) || {};
    SIM_KEYS.forEach(k => { try { if (backup[k] == null) localStorage.removeItem(k); else localStorage.setItem(k, backup[k]); } catch (e) {} });
    try { localStorage.removeItem('cp:simBackup'); localStorage.removeItem('cp:simNew'); } catch (e) {}
    location.reload();
  }
  function bindDev(redraw) {
    const d = S.devForm;
    const valIn = main.querySelector('[data-dev=val]');
    main.querySelector('[data-dev=afk]').onchange = e => { d.afk = e.target.value; };
    valIn.oninput = () => { d.val = valIn.value; };
    main.querySelectorAll('[data-dw]').forEach(b => { b.onclick = () => { d.w = +b.dataset.dw; redraw(); }; });
    main.querySelectorAll('[data-dt]').forEach(b => { b.onclick = () => { d.soort = b.dataset.dt; redraw(); }; });
    main.querySelectorAll('[data-dn]').forEach(b => { b.onclick = () => { d.ntype = b.dataset.dn; redraw(); }; });
    main.querySelectorAll('[data-dd]').forEach(b => { b.onclick = () => { d.delay = +b.dataset.dd; redraw(); }; });
    main.querySelector('[data-a=devadd]').onclick = () => {
      if (toNum(d.val) == null && !/^[a-z]{1,3}$/i.test(d.val.trim())) return toast('Vul een cijfer in, bijvoorbeeld 6.8');
      addDevGrade(d.afk, d.val, d.w, d.soort);
      toast('Testcijfer toegevoegd: kijk bij Cijfers');
      redraw();
    };
    main.querySelector('[data-a=devrand]').onclick = () => {
      const subs = devSubjects(), s = subs[Math.floor(Math.random() * subs.length)];
      addDevGrade(s[0], (Math.round((3 + Math.random() * 7) * 10) / 10).toFixed(1), 1 + Math.floor(Math.random() * 3), 'Schriftelijke overhoring');
      toast('Willekeurig testcijfer toegevoegd');
      redraw();
    };
    main.querySelectorAll('[data-das]').forEach(b => { b.onclick = () => { d.absSoort = b.dataset.das; redraw(); }; });
    main.querySelectorAll('[data-dao]').forEach(b => { b.onclick = () => { d.absOk = b.dataset.dao === 'true'; redraw(); }; });
    main.querySelectorAll('[data-dad]').forEach(b => { b.onclick = () => { d.absDelay = +b.dataset.dad; redraw(); }; });
    main.querySelectorAll('[data-dht]').forEach(b => { b.onclick = () => { d.hwToets = b.dataset.dht === 'true'; redraw(); }; });
    /* testhuiswerk: alleen in het geheugen, in de week van morgen, telt mee voor het rode getalletje tot je Huiswerk bekijkt */
    main.querySelector('[data-a=devhw]').onclick = () => {
      const day = dayStart(addDays(now(), 1)), mon = mondayOf(day), key = mon.getTime();
      const it = {
        id: 'dev-hw-' + Date.now(), vak: d.afk, onderwerp: d.hwToets ? 'Testtoets' : 'Testhuiswerk', date: day.getTime(),
        datum: niceDay(day), huiswerk: d.hwToets ? 'Leren: hoofdstuk 3 (test vanuit ontwikkelaar)' : 'Opdracht 1 t/m 5 maken (test vanuit ontwikkelaar)',
        toets: !!d.hwToets, uur: '', docent: '', gemaakt: false, badge: 'NIEUW', dev: true
      };
      S.hw[key] = (S.hw[key] || []).concat(it);
      S.devHwNew = (S.devHwNew || 0) + 1;
      updateNav();
      toast((d.hwToets ? 'Testtoets' : 'Testhuiswerk') + ' toegevoegd voor ' + niceDay(day).toLowerCase());
    };
    main.querySelector('[data-a=devabs]').onclick = () => {
      const soort = d.absSoort || ABS_SOORT[0], ok = d.absOk === true, afk = d.afk, delay = d.absDelay || 0;
      /* met vertraging: zet de app gerust op een ander tabblad, dan zie je het rode getalletje bij Meer verschijnen */
      if (delay) {
        const end = Date.now() + delay * 1000;
        clearInterval(S.absTick);
        S.absTick = setInterval(() => {
          const left = Math.ceil((end - Date.now()) / 1000), el = sh.querySelector('[data-abscount]');
          if (left > 0) { if (el) el.textContent = 'Aantekening over ' + left + ' s…'; return; }
          clearInterval(S.absTick);
          if (el) el.textContent = '';
          addAbs(soort, ok, afk);
        }, 250);
        return;
      }
      addAbs(soort, ok, afk);
    };
    function addAbs(soort, ok, afk) {
      S.devAbs = S.devAbs || [];
      S.devAbs.unshift({ date: dayStart(now()).getTime(), uur: String(1 + Math.floor(Math.random() * 7)), vak: afk.toUpperCase(),
        /* alleen te laat is geoorloofd of ongeoorloofd; zelfde naam als in de totalen van het portaal */
        absentie: soort === 'Te laat' ? 'Te laat, ' + (ok ? 'geoorloofd' : 'ongeoorloofd') : soort, afgehandeld: ok ? 'Ja' : 'Nee', dev: true });
      toast('Testaantekening toegevoegd bij Absentie');
      buzz(30);
      updateNav();
      if (S.tab !== 'meer' || sh.querySelector('.modal, .panel, .ov')) return;
      redraw();
      const card = main.querySelector('[data-abs]');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    /* simuleer uitgelogd: zet dezelfde vlaggen als bij echt uitloggen en toon het venster (ook in de preview) */
    const outSchool = main.querySelector('[data-a=simoutschool]'), outZm = main.querySelector('[data-a=simoutzm]'), outStop = main.querySelector('[data-a=simoutstop]');
    if (outSchool) outSchool.onclick = () => { S.schoolOut = true; S.simOut = true; S.loginAsked = false; promptLogin(true); toast('Uitgelogd bij school (simulatie): open Huiswerk of Cijfers, daar komt de vraag'); redraw(); };
    if (outZm) outZm.onclick = () => {
      if (!zm && !DEMO) { toast('Koppel eerst Zermelo'); return; }
      S.zmNeedLogin = true; S.zmLoginAsked = false; promptZermelo(true); redraw();
    };
    if (outStop) outStop.onclick = () => { S.schoolOut = false; S.simOut = false; S.zmNeedLogin = false; S.loginAsked = false; S.zmLoginAsked = false; S.rooster = {}; sh.querySelectorAll('.modal.relog, .modal.relogzm').forEach(x => x.remove()); toast('Weer ingelogd (simulatie gestopt)'); redraw(); };
    const dc = main.querySelector('[data-a=devcrash]');
    if (dc) dc.onclick = () => { if (Native && Native.devCrash) { Native.devCrash(); if (IOS) toast('Testfoutmelding verstuurd naar de developer'); } else toast('Testcrash (alleen in de app)'); };
    const sn = main.querySelector('[data-a=simnew]');
    if (sn) sn.onclick = () => simNewUser(false);
    const snl = main.querySelector('[data-a=simnewlogin]');
    if (snl) snl.onclick = () => simNewUser(true);
    const shb = main.querySelector('[data-a=showhit]');
    shb.onchange = () => { ls.set('cp:showHit', shb.checked); app.classList.toggle('showhit', shb.checked); };
    const da = main.querySelector('[data-a=devalways]');
    da.onchange = () => {
      ls.set('cp:devAlways', da.checked);
      /* canary verandert mee: opnieuw kijken welke versie de nieuwste is */
      resetUpdCheck();
      toast(da.checked ? 'Ontwikkelaar opent nu zonder code, met canary-updates' : 'Zonder code uit: de volgende keer weer met de code');
      redraw();
    };
    const cn = main.querySelector('[data-a=canary]');
    cn.onchange = () => { ls.set('cp:canary', cn.checked); resetUpdCheck(); toast(cn.checked ? 'Canary-updates aan' : 'Canary-updates uit'); redraw(); };
    main.querySelector('[data-a=canarynow]').onclick = () => {
      if (!canaryOn()) { ls.set('cp:canary', true); redraw(); }
      ls.set('cp:updFound', null);
      toast('Zoeken naar de nieuwste canary…');
      checkUpdate(true);
    };
    main.querySelector('[data-a=canarypick]').onclick = pickRelease;
    main.querySelector('[data-a=devtut]').onclick = () => updTutorial();
    main.querySelector('[data-a=devupd]').onclick = () => {
      if (canUpdate()) return checkUpdate(true, true);
      updSheet({ v: '9.9.9', url: '', notes: '- Voorbeeld van wat er nieuw is\n- Nog een regel', size: 580000 });
    };
    /* gesimuleerde tijd: opnieuw starten, zodat alles (rooster, nu-kaart, aftellen) met die tijd begint */
    main.querySelector('[data-a=simtime]').onclick = () => {
      const dv = main.querySelector('[data-sim=d]').value, tv = main.querySelector('[data-sim=t]').value;
      if (!dv || !tv) return toast('Kies een dag en een tijd');
      const [y, mo, dd] = dv.split('-').map(Number), [h, mi] = tv.split(':').map(Number);
      ls.set('cp:simNow', { off: new Date(y, mo - 1, dd, h, mi).getTime() - realNow() });
      location.reload();
    };
    const rt = main.querySelector('[data-a=realtime]');
    if (rt) rt.onclick = () => { try { localStorage.removeItem('cp:simNow'); } catch (e) {} location.reload(); };
    const ss = main.querySelector('[data-a=simstop]');
    if (ss) ss.onclick = simStop;
    const clr = main.querySelector('[data-a=devclear]');
    if (clr) clr.onclick = () => { S.dev = []; S.devSeen.clear(); updateNav(); redraw(); };
    main.querySelector('[data-a=devnotify]').onclick = () => {
      if (Native && Native.devNotify) Native.devNotify(d.ntype, d.delay);
      else setTimeout(() => toast('Testmelding (' + d.ntype + ')'), d.delay * 1000);
      S.devTimerEnd = Date.now() + d.delay * 1000;
      clearInterval(S.devTick);
      S.devTick = setInterval(() => {
        const el = sh.querySelector('[data-devcount]');
        const left = Math.max(0, Math.ceil((S.devTimerEnd - Date.now()) / 1000));
        if (el) el.textContent = left > 0 ? `Melding over ${left} s… (je mag de app op de achtergrond zetten)` : '✓ Melding verstuurd';
        if (left <= 0) clearInterval(S.devTick);
      }, 500);
      redraw();
    };
    main.querySelector('[data-a=devoff]').onclick = () => {
      /* terug naar het kleine linkje; zonder "Zonder code" ook weer op slot achter de code */
      S.devOpen = false;
      if (!devAlways()) S.devOn = false;
      redraw();
    };
  }

  const CYAAN = '#3ddc97'; /* standaard bij de eerste keer: wit met mintgroen */
  const SWATCHES = [CYAAN, '#ffd34d', '#ff4d6d', '#ff8a3d', '#4da3ff', '#b07cff', '#ffffff'];
  async function renderMore() {
    setHeader('Meer');
    const absHtml = () => {
      if (!S.abs) return `<div class="card-box"><div class="setting-h">Absentie</div><div class="muted small">Laden…</div></div>`;
      if (S.abs.error) return `<div class="card-box"><div class="setting-h">Absentie</div>${errBox(S.abs.error.message === 'login' ? 'Je bent uitgelogd.' : S.abs.error)}</div>`;
      /* weggeklikte aantekeningen niet meer tonen (de totalen blijven gewoon kloppen) */
      const hidden = ls.get('cp:absHidden', []) || [];
      const absItems = (S.devAbs || []).concat(S.abs.items).filter(i => !hidden.includes(absKey(i)));
      return `<div class="card-box" data-abs><div class="setting-h">Absentie dit schooljaar</div>
        ${absTotals().map(t => `<div class="listrow"><span class="muted">${esc(t.label)}</span><b>${esc(t.value)}</b></div>`).join('') || '<div class="muted small">Geen gegevens.</div>'}
        ${absItems.length ? `<div class="setting-h sub">Deze week</div>${absItems.map(i => `<div class="listrow"><span>${i.dev || absIsNew(i) ? '<span class="tag red">NIEUW</span> ' : ''}${i.date ? esc(niceDay(new Date(i.date))) : ''} · ${esc(i.uur)}e uur ${esc(i.vak)}</span><b${/ongeoorloofd/i.test(i.absentie) ? ' style="color:var(--red)"' : ''}>${esc(i.absentie)}</b><button class="absx" data-absx="${esc(absKey(i))}" aria-label="Wegklikken">×</button></div>`).join('')}` : ''}
      </div>`;
    };
    const toggle = (key, title, sub, on) => `<label class="toggle-row" style="padding:8px 0"><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>
      <input type="checkbox" data-n="${key}"${on ? ' checked' : ''}><i class="toggle"></i></label>`;
    const fold = foldCard;
    /* per soort melding: geluid, trillen, stil of helemaal uit */
    const modeRow = (type, title, sub, mode) => `<div class="nrow"><b>${title}</b>${sub ? `<div class="small muted">${sub}</div>` : ''}
      <div class="modes">${[['geluid', 'Geluid'], ...(IOS ? [] : [['trillen', 'Trillen']]), ['stil', 'Stil'], ['uit', 'Uit']].map(([k, l]) => `<button class="${(IOS && mode === 'trillen' ? 'geluid' : mode) === k ? 'on' : ''}" data-mode="${type}:${k}">${l}</button>`).join('')}</div></div>`;
    const draw = () => {
      let ns = null;
      try { ns = Native && Native.getSettings ? JSON.parse(Native.getSettings()) : null; } catch (e) {}
      const own = ownRem.upcoming();
      /* uitgelogd volgens de app zelf of volgens de achtergrondcontrole (die gaf de melding al) */
      const schOut = S.schoolOut || (!DEMO && S.nativeOut);
      main.innerHTML = `<div class="pad">
        ${absHtml()}
        <div class="card-box"><div class="setting-h">Reminders</div>
          ${own.map(r => `<button class="setrow" data-own="${esc(r.id)}"><span class="sr-t"><b>${esc(r.text)}</b><small>${esc(ownRemLabel(r))}</small></span><span class="go">›</span></button>`).join('')}
          ${own.length && ns && !ns.exact && Native.openExactSettings ? `<button class="setrow" data-a="exact"><span class="sr-t"><b>Precies op tijd</b><small>Zet "Wekkers en herinneringen" aan, anders kan een reminder een paar minuten later komen</small></span><span class="go">›</span></button>` : ''}
          <button class="linkbtn" data-a="ownadd" style="border-bottom:0;padding-bottom:0">+ Zet reminder</button>
        </div>
        ${zm || DEMO ? `<div class="card-box"><div class="setting-h">Rooster van iemand anders</div>
          <p class="small muted">Zoek op klas (bijv. h2c), docentcode (bijv. stl), leerlingnummer of een naam die je zelf bij een nummer zette, zoals bij Alle roosters in Zermelo. Werkt alleen als je school dat in Zermelo toestaat.</p>
          <div class="row" style="flex-wrap:nowrap;margin-top:8px"><input class="inp" id="zm-find" placeholder="Bijv. h2c, stl of 123456" autocomplete="off" autocapitalize="off" spellcheck="false" style="flex:1"><button class="btn" data-a="zmfind">Zoek</button></div>
          <div data-zmfound></div>
          <button class="linkbtn" data-a="nicks" style="border-bottom:0;padding-bottom:0;margin-top:6px"></button></div>` : ''}
        <div class="card-box"><div class="setting-h">Accounts</div>
          <div class="listrow" style="border-bottom:0;padding-bottom:2px"><b>School</b><span class="acc${schOut ? '' : ' muted'}" style="${schOut ? 'color:var(--red)' : ''}">${schOut ? 'Uitgelogd' : 'Ingelogd'}${!schOut && S.grades && S.grades.student ? ' als ' + esc(S.grades.student) : ''}</span></div>
          ${schOut ? '<button class="linkbtn" data-a="acrelog">Opnieuw inloggen bij school ›</button>' : ''}
          <button class="linkbtn red" data-a="logout">Uitloggen</button>
          <div class="listrow" style="border-bottom:0;padding-bottom:2px;margin-top:4px"><b>Zermelo</b><span class="acc muted" style="${zm && S.zmNeedLogin ? 'color:var(--red)' : ''}">${zm ? (S.zmNeedLogin ? 'Uitgelogd' : 'Gekoppeld met ' + esc(zm.school)) : 'Niet gekoppeld'}</span></div>
          ${zm ? `${S.zmNeedLogin ? '<button class="linkbtn" data-a="acrelogzm">Opnieuw inloggen bij Zermelo ›</button>' : ''}<button class="linkbtn red" data-a="zmoff" style="border-bottom:0">Ontkoppelen</button>`
            : `<p class="small muted">Koppel Zermelo voor je actuele rooster met uitval.</p><button class="linkbtn" data-a="zmon" style="border-bottom:0">Zermelo koppelen ›</button>`}
        </div>
        ${calcCard()}
        ${overgangCard()}
        ${ns ? fold('meldingen', 'Meldingen', 'Huiswerk, rooster, cijfers en herinneringen', `
          ${ns.allowed ? '' : `<div class="err" style="margin-bottom:8px">${IOS ? 'Meldingen staan uit voor C.R.H. Zet ze aan bij Instellingen → C.R.H → Berichtgeving.' : 'Meldingen staan uit in de Android-instellingen voor deze app.'}</div>`}
          <button class="setrow" data-a="remind"><span class="sr-t"><b>Herinneringen instellen</b><small>Standaard: ${esc(ruleLabel(hwRules.def))}</small></span><span class="go">›</span></button>
          ${modeRow('hw', 'Huiswerk', 'Nieuw huiswerk en nieuwe aantekeningen', ns.n_hw_mode)}
          ${modeRow('rooster', 'Rooster', zm ? 'Uitval en lokaalwijzigingen (Zermelo)' : 'Koppel Zermelo voor betrouwbare uitval', ns.n_rooster_mode)}
          ${modeRow('remind', 'Huiswerkherinneringen', 'Een seintje voordat iets af moet zijn', ns.n_remind_mode || 'geluid')}
          ${modeRow('own', 'Eigen reminders', 'Reminders die je zelf zet bij Meer', ns.n_own_mode || 'geluid')}
          ${modeRow('grades', 'Nieuwe cijfers', '', ns.n_grades_mode)}
          ${toggle('n_showgrade', 'Cijfer laten zien in melding', 'Uit: alleen het vak, het cijfer zie je bij het unboxen', ns.n_showgrade)}
          ${Native && Native.openNotifSettings ? `<button class="setrow" data-a="nsys" style="padding-top:10px;border-bottom:0"><span class="sr-t"><b>Melding op je scherm laten zien</b><small>${IOS ? 'In Instellingen → C.R.H → Berichtgeving: zet Toegangsscherm en Banners aan' : 'Xiaomi/Redmi: zet "Zwevende meldingen" en "Vergrendelscherm" aan voor C.R.H'}</small></span><span class="go">›</span></button>` : ''}
        `) : ''}
        ${fold('theme', 'Thema', `${theme === 'light' ? 'Wit' : 'Zwart'} met accentkleur, widget en app-icoon`, themeHtml(true), { pic: `linear-gradient(135deg, ${theme === 'light' ? '#f3f1ec' : '#0d0c0a'} 50%, ${accent} 50%)` })}
        ${fold('inst', 'Instellingen', 'Widget, datagebruik, tabbalk en geluid', `
          <button class="setrow" data-a="widget" style="padding-top:12px"><span class="sr-t"><b>Zien wat je hierna hebt</b><small>Widget op je ${IOS ? 'beginscherm' : 'startscherm'} met je volgende les, lokaal en uitval</small></span><span class="go">›</span></button>
          ${ns && ns.n_mob_r_mode ? `<button class="setrow" data-a="data" style="padding-top:12px"><span class="sr-t"><b>Datagebruik</b><small>Hoe vaak de app kijkt op wifi en op 4G/5G, met een schatting</small></span><span class="go">›</span></button>` : ''}
          <button class="setrow" data-a="tabs" style="padding-top:12px"><span class="sr-t"><b>Tabbalk</b><small>${visibleTabs().map(k => TABS.find(t => t.k === k).label).join(' · ')}</small></span><span class="go">›</span></button>
          ${IOS ? `<button class="setrow" data-a="sidestore" style="padding-top:12px"><span class="sr-t"><b>Automatisch vernieuwen</b><small>${expiryText()}</small></span><span class="go">›</span></button>` : ''}
          <div class="setting-h sub" style="font-size:15px">Geluid bij cijfers</div>
          <div class="seg">${[[true, 'Aan'], [false, 'Uit']].map(([k, l]) => `<button class="${soundOn === k ? 'on' : ''}" data-snd2="${k}">${l}</button>`).join('')}</div>
          ${soundOn ? `<div class="vol"><span aria-hidden="true">🔈</span><input type="range" min="0.05" max="1" step="0.05" value="${volume}" id="snd-vol" aria-label="Volume"><b id="snd-vol-v">${Math.round(volume * 100)}%</b></div>
          <div class="row" style="margin-top:8px"><button class="btn ghost" data-try="happy">▶ Voldoende</button><button class="btn ghost" data-try="sad">▶ Bo-womp</button></div>` : ''}
          <p class="small muted" style="margin-top:8px">Onder een 5,5 een "bo-womp", vanaf 5,5 een vrolijk geluidje.</p>
        `)}
        <div class="card-box">
          <button class="linkbtn" data-a="reset">Alle cijfers opnieuw unboxen</button>
          <button class="linkbtn" data-a="tipsreset">Rondleiding opnieuw doen</button>
          <button class="linkbtn" data-a="portal">Portaal openen in browser</button>
          <button class="linkbtn" data-a="profiel">Mijn profiel openen in browser</button>
          <button class="linkbtn" data-a="regels" style="border-bottom:0">Schoolregels uitgelegd openen <span class="muted" style="font-weight:500">· onofficiële samenvatting</span></button>
        </div>
        <div class="card-box"><div class="setting-h">Over C.R.H</div>
          <div class="logos"><img src="${ASSET('mark.png')}" alt="C.R.H"><img src="${ASSET('zermelo.svg')}" alt="Zermelo"></div>
          <p class="small muted" style="margin-top:10px">C.R.H is een onofficiële app. Hij is niet gemaakt door of namens je school of Zermelo. Gegevens komen van het leerlingportaal en Zermelo, met jouw eigen inlog.</p>
          <p class="small muted" style="margin-top:6px">Gemaakt met behulp van Claude, een AI van Anthropic.</p>
          ${canUpdate() ? `<button class="linkbtn" data-a="upd">Zoek naar updates <span class="muted" style="font-weight:500">· je hebt versie ${esc(appVer())}</span></button>` : ''}
          <button class="linkbtn" data-a="terms" style="border-bottom:0;padding-bottom:0">Voorwaarden en privacy bekijken</button>
        </div>
        ${S.devOpen ? devCard() : '<button class="linkbtn" data-a="dev" style="text-align:center;color:var(--muted);font-size:13px">Ontwikkelaar</button>'}
      </div>`;
      main.querySelectorAll('[data-n]').forEach(c => { c.onchange = () => { Native.setSetting(c.dataset.n, String(c.checked)); }; });
      main.querySelectorAll('[data-mode]').forEach(b => {
        b.onclick = () => { const [type, mode] = b.dataset.mode.split(':'); Native.setSetting('n_' + type + '_mode', mode); draw(); };
      });
      bindCalc(main);
      const dv = main.querySelector('[data-a=dev]');
      /* alleen met "Zonder code" aan meteen open; anders altijd eerst de code */
      if (dv) dv.onclick = () => { if (devAlways()) { S.devOn = true; S.devOpen = true; draw(); } else devUnlock(draw); };
      if (S.devOpen) bindDev(draw);
      /* thema-keuzes in de kaart: alles opnieuw tekenen, op dezelfde plek blijven */
      const tf = main.querySelector('[data-fold=theme]');
      if (tf) { bindTheme(tf, () => { const y = main.scrollTop; draw(); main.scrollTop = y; }); swRings(tf); }
      main.querySelector('[data-a=tabs]').onclick = () => openTabs(draw);
      const ss = main.querySelector('[data-a=sidestore]');
      if (ss) ss.onclick = sideStoreSheet;
      const db = main.querySelector('[data-a=data]');
      if (db) db.onclick = () => openData(draw);
      const wb = main.querySelector('[data-a=widget]');
      if (wb) wb.onclick = widgetSheet;
      /* aantekening wegklikken: schuift weg en komt niet meer terug */
      main.querySelectorAll('[data-absx]').forEach(b => {
        b.onclick = () => {
          const k = b.dataset.absx;
          S.devAbs = (S.devAbs || []).filter(i => absKey(i) !== k);
          const hidden = ls.get('cp:absHidden', []) || [];
          if (!hidden.includes(k)) hidden.push(k);
          ls.set('cp:absHidden', hidden.slice(-300));
          const row = b.closest('.listrow');
          row.classList.add('gone-out');
          buzz(10);
          setTimeout(() => { updateNav(); draw(); }, 220);
        };
      });
      const nsys = main.querySelector('[data-a=nsys]');
      if (nsys) nsys.onclick = () => Native.openNotifSettings();
      const rb = main.querySelector('[data-a=remind]');
      if (rb) rb.onclick = () => openReminders(draw);
      main.querySelectorAll('[data-fold] [data-foldt]').forEach(b => {
        b.onclick = () => {
          const c = b.closest('[data-fold]'), k = c.dataset.fold, open = !S.fold[k];
          S.fold[k] = open;
          c.classList.toggle('open', open);
          c.querySelector('.fold-h').setAttribute('aria-expanded', open);
          buzz(6);
          /* dichtklappen met het kruisje onderaan: het kopje in beeld houden */
          if (!open && b.classList.contains('fold-x')) { const r = c.getBoundingClientRect(), M = main.getBoundingClientRect(); if (r.top < M.top) main.scrollBy({ top: r.top - M.top - 12, behavior: 'smooth' }); }
        };
      });
      main.querySelector('[data-a=ownadd]').onclick = () => ownRemSheet(null, r => { ownRem.set(ownRem.get().concat(r)); buzz(10); toast('Reminder gezet: ' + ownRemLabel(r)); draw(); });
      main.querySelectorAll('[data-own]').forEach(b => {
        b.onclick = () => ownRemSheet(own.find(r => r.id === b.dataset.own), r => {
          const all = ownRem.get();
          ownRem.set(r ? all.map(x => x.id === r.id ? r : x) : all.filter(x => x.id !== b.dataset.own));
          if (!r) toast('Reminder verwijderd');
          draw();
        });
      });
      const ex = main.querySelector('[data-a=exact]');
      if (ex) ex.onclick = () => Native.openExactSettings();
      main.querySelector('[data-a=terms]').onclick = () => showTerms(true);
      const ub = main.querySelector('[data-a=upd]');
      if (ub) ub.onclick = () => { toast('Zoeken naar updates…'); checkUpdate(true); };
      /* de rondleiding opnieuw doen, en de losse uitlegblokjes weer laten zien */
      main.querySelector('[data-a=tipsreset]').onclick = () => { try { localStorage.removeItem('cp:tips'); } catch (e) {} startTour(); };
      main.querySelectorAll('[data-snd2]').forEach(b => {
        b.onclick = () => { soundOn = b.dataset.snd2 === 'true'; ls.set('cp:sound', soundOn); if (soundOn) playHappy(); draw(); };
      });
      const vol = main.querySelector('#snd-vol');
      if (vol) {
        vol.oninput = () => { volume = +vol.value; ls.set('cp:vol', volume); if (master) master.gain.value = volume; main.querySelector('#snd-vol-v').textContent = Math.round(volume * 100) + '%'; };
        vol.onchange = () => SND.tick();
      }
      main.querySelectorAll('[data-try]').forEach(b => { b.onclick = () => SND[b.dataset.try](); });
      const zf = main.querySelector('[data-a=zmfind]');
      if (zf) {
        const inp = main.querySelector('#zm-find'), out = main.querySelector('[data-zmfound]');
        /* zoeken zoals Alle roosters in Zermelo: een leerlingnummer opent meteen; een klas geeft de leerlingnummers van
           die klas om uit te kiezen; een docentcode of achternaam geeft de docenten */
        /* leerling met een eigen naam: die naam op de knop, het nummer klein eronder */
        const pill = (u, label, name) => { const n = nickOf(u); return `<button class="btn ghost" data-zmu="${esc(u)}" data-zmn="${esc(name)}" style="padding:10px 6px;font-size:14px;min-width:0;overflow:hidden;text-overflow:ellipsis">${n ? `${esc(n)}<small class="muted" style="display:block;font-size:11px;font-weight:600">${esc(u)}</small>` : esc(label)}</button>`; };
        /* "Jouw namen (3) ›": aantal bijwerken na wijzigen */
        const nb = main.querySelector('[data-a=nicks]');
        const nickBtn = () => { const c = Object.keys(nickAll()).length; nb.innerHTML = `Jouw namen bij leerlingnummers${c ? ` <span class="muted" style="font-weight:500">· ${c}</span>` : ''} ›`; };
        nickBtn();
        /* na een naam wijzigen: dezelfde zoekopdracht opnieuw tekenen (niet wat er nu in het vak staat) */
        let lastRun = '';
        const refresh = () => { nickBtn(); if (out.innerHTML && lastRun) search(lastRun); };
        nb.onclick = () => nicksSheet(refresh);
        const openLln = (u, n) => { const p = otherRooster(u, n); if (p) p.onNick = refresh; };
        const grid = h => `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px;margin-top:8px">${h}</div>`;
        let searchNo = 0;
        const search = async again => {
          /* raw: met spaties (voor namen als "van der Steen"); q: zonder spaties (klas, code, nummer) */
          const raw = (typeof again === 'string' ? again : inp.value).trim().toLowerCase().replace(/\s+/g, ' '), q = raw.replace(/ /g, '');
          if (!q) { searchNo++; out.innerHTML = ''; return; } /* leeg zoeken = lijst weer inklappen */
          const no = ++searchNo; /* alleen de laatste zoekopdracht mag de lijst tekenen */
          lastRun = raw;
          if (/^\d{3,}$/.test(q)) { out.innerHTML = ''; openLln(q, 'Leerling ' + q); return; }
          /* jouw eigen namen eerst (ook als de zoeklijst van Zermelo niet lukt) */
          const mine = nickFind(raw);
          const mineH = mine.length ? `<div class="setting-h sub">Jouw namen</div>` + grid(mine.map(x => pill(x.nr, x.nr, 'Leerling ' + x.nr)).join('')) : '';
          const wire = () => out.querySelectorAll('[data-zmu]').forEach(b => { b.onclick = () => openLln(b.dataset.zmu, b.dataset.zmn); });
          out.innerHTML = mineH + '<div class="spinner" style="margin:12px auto"></div>';
          wire();
          let dir;
          try { dir = await zmDirectory(); } catch (e) { if (no === searchNo) { out.innerHTML = mineH + `<div style="margin-top:8px">${errBox(e)}</div>`; wire(); } return; }
          if (no !== searchNo) return;
          const inKlas = dir.students.filter(s => s.klas === q).sort((a, b) => a.nr.localeCompare(b.nr, 'nl', { numeric: true }));
          const klassen = inKlas.length ? [] : [...new Set(dir.students.map(s => s.klas))].filter(k => k.startsWith(q)).sort().slice(0, 18);
          const nameHit = t => { const n = t.name.toLowerCase(); return n.includes(raw) || n.replace(/\s+/g, '').includes(q); };
          const docs = dir.teachers.filter(t => t.code === q || (q.length >= 2 && (t.code.startsWith(q) || nameHit(t)))).slice(0, 12);
          let h = mineH;
          if (inKlas.length) h += `<div class="setting-h sub">Klas ${esc(q.toUpperCase())} · ${inKlas.length} leerlingen</div>` + grid(inKlas.map(s => pill(s.nr, s.nr, 'Leerling ' + s.nr + ' · ' + s.klas.toUpperCase())).join(''));
          if (klassen.length) h += `<div class="setting-h sub">Klassen</div>` + grid(klassen.map(k => `<button class="btn ghost" data-zmklas="${esc(k)}" style="padding:10px 6px;font-size:14px">${esc(k.toUpperCase())}</button>`).join(''));
          if (docs.length) h += `<div class="setting-h sub">Docenten</div>` + docs.map(t => `<button class="linkbtn" data-zmu="${esc(t.code)}" data-zmn="${esc(t.name + ' (' + t.code.toUpperCase() + ')')}">${esc(t.code.toUpperCase())} · ${esc(t.name)} ›</button>`).join('');
          /* inklappen: de lijst weer dichtdoen (en het zoekvak leeg) */
          const fold = `<button class="fold-x" data-zmclose aria-label="Inklappen"><span aria-hidden="true">✕</span></button>`;
          out.innerHTML = h ? h + fold : '<p class="small muted" style="margin-top:8px">Niets gevonden. Typ een klas (bijv. h2c), een docentcode, een leerlingnummer of een naam die je zelf gaf.</p>' + fold;
          out.querySelectorAll('[data-zmclose]').forEach(b => { b.onclick = () => { searchNo++; lastRun = ''; out.innerHTML = ''; inp.value = ''; }; });
          wire();
          out.querySelectorAll('[data-zmklas]').forEach(b => { b.onclick = () => { inp.value = b.dataset.zmklas; search(); }; });
        };
        zf.onclick = search;
        inp.onkeydown = e => { if (e.key === 'Enter') search(); };
        inp.oninput = () => { if (!inp.value.trim()) { searchNo++; out.innerHTML = ''; } }; /* zoekvak leeggemaakt: lijst dicht */
      }
      const acr = main.querySelector('[data-a=acrelog]'), acz = main.querySelector('[data-a=acrelogzm]');
      if (acr) acr.onclick = relogin;
      if (acz) acz.onclick = zmRelogin;
      const zon = main.querySelector('[data-a=zmon]');
      if (zon) zon.onclick = () => zermeloSheet();
      const zoff = main.querySelector('[data-a=zmoff]');
      if (zoff) zoff.onclick = () => confirmSheet('Zermelo ontkoppelen?', 'Je rooster komt dan weer uit het leerlingportaal. Je kunt later altijd opnieuw koppelen.', 'Ontkoppelen',
        () => { zermeloUnlink(); S.rooster = {}; S.fresh = {}; try { localStorage.removeItem('cp:wk:r'); } catch (e) {} draw(); });
      main.querySelector('[data-a=reset]').onclick = () => {
        store = { init: true, seen: {} };
        saveStore();
        S.packList = null;
        S.packBusy = false;
        go('cijfers');
      };
      main.querySelector('[data-a=portal]').onclick = () => { if (Native) Native.open(location.origin + P_CIJFERS); };
      /* Mijn profiel (je gegevens bij school) opent in de browser; daar ben je niet ingelogd, dus eerst met je schoolaccount inloggen */
      /* schoolregels in gewone taal (een onofficiële samenvatting, op GitHub Pages van dit project) in de browser */
      main.querySelector('[data-a=regels]').onclick = () => { if (Native && Native.open) Native.open('https://wesssaa.github.io/W.S.P/schoolregels.html'); else window.open('https://wesssaa.github.io/W.S.P/schoolregels.html', '_blank', 'noopener'); };
      main.querySelector('[data-a=profiel]').onclick = () => { toast('Log in de browser in met je schoolaccount'); if (Native) Native.open('https://' + HOST + '/portaal/mijn_info/mijn_profiel'); };
      main.querySelector('[data-a=logout]').onclick = () => confirmSheet('Uitloggen?', 'Je wordt uitgelogd bij school en Zermelo. Je geopende cijfers, afgevinkt huiswerk en reminders blijven bewaard en komen terug als je weer inlogt.', 'Uitloggen', logoutAll);
    };
    draw();
    if (!S.abs) {
      /* laatst bekende absentie meteen tonen, intussen verversen */
      const cached = ls.get('cp:abs', null);
      if (cached) { S.abs = cached; if (S.tab === 'meer') draw(); }
      await loadAbsenceBg();
    }
    /* je hebt de absentie gezien: het getalletje bij Meer verdwijnt (het label NIEUW blijft tot je weer terugkomt) */
    clearTimeout(S.absSeenT);
    S.absSeenT = setTimeout(() => { if (S.tab === 'meer') absMarkSeen(); }, 1500);
  }

  /* ---------- terugknop (Android) ---------- */
  window.__cpBack = function () {
    const tm = sh.querySelector('.terms');
    if (tm) { if (ls.get('cp:terms', 0) === TERMS_VERSION) { tm.remove(); return true; } return false; }
    const pn = sh.querySelector('.panel:not(.pghost)'); /* een scherm dat al aan het vervagen is telt niet */
    if (pn && !sh.querySelector('.modal')) { pn.closePanel(); return true; }
    const ov = sh.querySelector('.ov:not(.ov-out)'); /* een unbox-scherm dat al aan het vervagen is telt niet meer */
    if (ov) { const nx = ov.querySelector('.ub-next:not([hidden])'); if (nx) nx.click(); else if (ov._rest) ov._rest(); return true; }
    const ms = sh.querySelectorAll('.modal'), m = ms[ms.length - 1]; /* de bovenste (bijv. naam wijzigen boven de lijst) */
    if (m) { m.remove(); return true; }
    /* een stap terug: het tabblad van hiervoor (dat er nog moet zijn); is er geen, dan eerst naar het rooster.
       Pas als ook dat niet kan, sluit de app (MainActivity doet dan finish()) */
    const vis = visibleTabs();
    while (tabHist.length) {
      const prev = tabHist.pop();
      if (vis.includes(prev)) { go(prev, true); return true; }
    }
    if (S.tab !== 'rooster' && vis.includes('rooster')) { go('rooster', true); return true; }
    return false;
  };

  /* vegen: naar rechts = terug, naar links = verder (rooster: week of dag, huiswerk: week, cijfers: periode) */
  /* de inhoud volgt je vinger; bij loslaten schuift hij weg en komt de volgende week/dag van de andere kant binnen */
  let swipe = null;
  const SWIPE_TABS = ['rooster', 'huiswerk', 'cijfers'];
  /* periodes bij Cijfers (zonder voorbij de eerste of laatste te gaan); rooster en huiswerk kunnen altijd verder */
  const nextPeriod = dir => { const ps = S.grades ? S.grades.periods : []; const i = ps.indexOf(S.ovPeriod) + dir; return i >= 0 && i < ps.length ? ps[i] : null; };
  const canSwipe = dir => S.tab !== 'cijfers' || !!nextPeriod(dir);
  /* alleen de lessen of het huiswerk schuift mee; de rest blijft staan en de datum vervaagt naar de nieuwe */
  const page = () => main.querySelector('.swipe-area') || main.firstElementChild;
  const dateLbl = () => main.querySelector('.weeknav .lbl');
  /* naar beneden trekken (bovenaan de pagina) = vernieuwen, met een rondje dat meekomt */
  const ptr = document.createElement('div');
  ptr.className = 'ptr';
  ptr.innerHTML = ICONS.refresh;
  app.appendChild(ptr);
  let pull = null;
  main.addEventListener('touchstart', e => {
    pull = main.scrollTop <= 0 && e.touches.length === 1 && !sh.querySelector('.modal, .panel, .ov, .tour') ? { y: e.touches[0].clientY, x: e.touches[0].clientX, d: 0 } : null;
  }, { passive: true });
  main.addEventListener('touchmove', e => {
    if (!pull) return;
    const dy = e.touches[0].clientY - pull.y, dx = e.touches[0].clientX - pull.x;
    if (pull.d === 0 && Math.abs(dx) > Math.abs(dy)) { pull = null; return; } /* zijwaarts vegen is voor de weken */
    pull.d = Math.max(0, Math.min(110, dy * 0.5));
    ptr.style.transition = 'none';
    ptr.style.transform = `translate(-50%, ${pull.d - 50}px) rotate(${pull.d * 3}deg)`;
    ptr.style.opacity = Math.min(1, pull.d / 50);
    ptr.classList.toggle('ready', pull.d > 60);
  }, { passive: true });
  main.addEventListener('touchend', () => {
    if (!pull) return;
    const go = pull.d > 60;
    pull = null;
    ptr.style.transition = '';
    ptr.classList.remove('ready');
    if (go) {
      spinStart(ptr);
      ptr.style.transform = 'translate(-50%, 18px)';
      buzz(10);
      refreshCurrent(true);
      /* eerst het icoontje rustig laten uitlopen, dan pas het bolletje wegschuiven */
      setTimeout(() => { const ms = spinStop(ptr); setTimeout(() => { if (!ptr.classList.contains('spin')) { ptr.style.transform = ''; ptr.style.opacity = ''; } }, ms); }, 1200);
    } else { ptr.style.transform = ''; ptr.style.opacity = ''; }
  });
  main.addEventListener('touchstart', e => {
    if (!SWIPE_TABS.includes(S.tab) || e.touches.length !== 1 || e.target.closest('.seg') || sh.querySelector('.modal, .panel, .ov')) { swipe = null; return; }
    swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, axis: null };
  }, { passive: true });
  /* vegen: per beweging alleen rekenen; het schrijven gebeurt één keer per beeld (requestAnimationFrame).
     Element, breedte en "andere week?" worden één keer opgezocht bij het begin van de veeg, niet bij elke beweging */
  let swipeRaf = 0;
  main.addEventListener('touchmove', e => {
    if (!swipe) return;
    const dx = e.touches[0].clientX - swipe.x, dy = e.touches[0].clientY - swipe.y;
    if (!swipe.axis && Math.hypot(dx, dy) > 10) {
      swipe.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
      if (swipe.axis === 'x') {
        swipe.el = page(); swipe.w = main.clientWidth || 1; swipe.lb = dateLbl();
        swipe.can = { 1: canSwipe(1), '-1': canSwipe(-1) }; swipe.wk = { 1: weekChanges(1), '-1': weekChanges(-1) };
      }
    }
    if (swipe.axis !== 'x' || !swipe.el) return;
    swipe.dx = dx;
    if (swipeRaf) return;
    swipeRaf = requestAnimationFrame(() => {
      swipeRaf = 0;
      const s = swipe;
      if (!s || !s.el) return;
      const d = s.dx < 0 ? 1 : -1;
      /* bij Cijfers voorbij de eerste of laatste periode: veert terug */
      const k = s.can[d] ? 0.9 : 0.25, f = Math.min(Math.abs(s.dx) / s.w, 1);
      s.week = s.wk[d];
      s.el.style.transition = 'none';
      s.el.style.transform = `translateX(${s.dx * k}px)`;
      s.el.style.opacity = String(1 - f * 0.5);
      if (s.lb) { s.lb.style.transition = 'none'; s.lb.style.opacity = s.week ? String(1 - f * 0.7) : ''; }
    });
  }, { passive: true });
  const settle = el => { if (!el) return; el.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1), opacity .22s'; el.style.transform = ''; el.style.opacity = ''; };
  /* veeg onderbroken (terug-gebaar van Android vanaf de rand, meldingenbalk, iOS): alles netjes terugzetten,
     anders bleef de pagina half verschoven en half doorzichtig staan */
  main.addEventListener('touchcancel', () => {
    if (swipeRaf) { cancelAnimationFrame(swipeRaf); swipeRaf = 0; }
    if (swipe && swipe.axis === 'x') { settle(page()); const lb = dateLbl(); if (lb) { lb.style.transition = 'opacity .2s'; lb.style.opacity = ''; } }
    swipe = null;
    if (pull) { pull = null; ptr.style.transition = ''; ptr.classList.remove('ready'); ptr.style.transform = ''; ptr.style.opacity = ''; }
  }, { passive: true });
  main.addEventListener('touchend', e => {
    if (!swipe || !SWIPE_TABS.includes(S.tab)) return;
    const t = e.changedTouches[0], dx = t.clientX - swipe.x, axis = swipe.axis;
    swipe = null;
    if (swipeRaf) { cancelAnimationFrame(swipeRaf); swipeRaf = 0; }
    if (axis !== 'x') return;
    if (Math.abs(dx) < 70 || !canSwipe(dx < 0 ? 1 : -1)) { settle(page()); const lb = dateLbl(); if (lb) { lb.style.transition = 'opacity .2s'; lb.style.opacity = ''; } return; }
    const dir = dx < 0 ? 1 : -1;
    const out = page();
    if (out) {
      out.style.transition = 'transform .16s ease-in, opacity .16s';
      out.style.transform = `translateX(${-dir * 100}%)`;
      out.style.opacity = '0';
    }
    const lb = dateLbl(), week = weekChanges(dir);
    if (lb && week) { lb.style.transition = 'opacity .15s'; lb.style.opacity = '0'; }
    setTimeout(() => swipeTo(dir, week), 150);
  }, { passive: true });
  /* gaat deze veeg naar een andere week? (dan vervaagt de datum bovenaan) */
  function weekChanges(dir) {
    if (S.tab === 'cijfers') return false;
    if (S.tab === 'huiswerk') return true;
    const days = S.rooster[S.rMonday.getTime()];
    if (S.rView === 'week' || !days || !days.length) return true;
    const i = days.findIndex(d => d.date === S.rDay) + dir;
    return i < 0 || i >= days.length;
  }
  function swipeTo(dir, week) {
    if (S.tab === 'cijfers') {
      const np = nextPeriod(dir);
      if (np) { S.ovPeriod = np; buzz(10); renderGrades(); slideIn(dir, false); }
      return;
    }
    if (S.tab === 'huiswerk') {
      S.hwMonday = addDays(S.hwMonday, 7 * dir);
      buzz(10);
      renderHomework();
      slideIn(dir, true);
      return;
    }
    const days = S.rooster[S.rMonday.getTime()];
    if (S.rView === 'week' || !days || !days.length) {
      S.rMonday = addDays(S.rMonday, 7 * dir);
      S.rDay = null;
    } else {
      const i = days.findIndex(d => d.date === S.rDay) + dir;
      if (i >= 0 && i < days.length) S.rDay = days[i].date;
      else {
        /* voorbij vrijdag of voor maandag: naar de volgende of vorige week */
        S.rMonday = addDays(S.rMonday, 7 * dir);
        S.rDay = dir > 0 ? S.rMonday.getTime() : addDays(S.rMonday, 4).getTime();
      }
    }
    buzz(10);
    renderRooster();
    slideIn(dir, week);
  }
  /* nieuwe inhoud komt van de andere kant binnen */
  function slideIn(dir, week) {
    const lb = dateLbl();
    if (lb && week) { lb.style.transition = 'none'; lb.style.opacity = '0'; void lb.offsetWidth; lb.style.transition = 'opacity .28s ease-out'; lb.style.opacity = ''; }
    const inEl = page();
    if (inEl && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      inEl.style.transition = 'none';
      inEl.style.transform = `translateX(${dir * 40}%)`;
      inEl.style.opacity = '0';
      void inEl.offsetWidth;
      settle(inEl);
    }
  }

  /* altijd het rooster van vandaag: bij openen, terugkomen in de app en als het middernacht wordt */
  S.dayKey = dayStart(now()).getTime();
  function goToday() {
    S.dayKey = dayStart(now()).getTime();
    S.rMonday = defaultMonday();
    S.hwMonday = defaultMonday();
    S.rDay = null;
  }
  function checkDay(rerender) {
    if (dayStart(now()).getTime() === S.dayKey) return false;
    goToday();
    if (rerender && (S.tab === 'rooster' || S.tab === 'huiswerk') && !sh.querySelector('.modal, .ov')) render();
    return true;
  }
  /* stond er een fout bij je cijfers (uitgelogd of geen verbinding)? Bij terugkomen in de app of als het internet
     terug is meteen opnieuw proberen, zodat de melding niet blijft staan tot je de app opnieuw opent */
  function retryGrades() { if (S.gradesErr && !S.loadingGrades && !document.hidden) refreshGrades(false); }
  window.addEventListener('online', retryGrades);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    retryGrades();
    /* terug in de app: het rooster dat er stond meteen bijwerken (les van nu) en stil op de achtergrond verversen;
       zonder internet blijft je rooster gewoon staan */
    if (!checkDay(true) && S.tab === 'rooster') {
      const key = S.rMonday.getTime();
      if (S.rooster[key] && !sh.querySelector('.modal, .ov')) renderRooster();
      refreshWeek('r', key, S.rMonday);
    }
    /* terug in de app op Huiswerk: is het al even oud, dan stil het nieuwste huiswerk ophalen */
    if (S.tab === 'huiswerk') {
      const key = S.hwMonday.getTime();
      if (S.hw[key] && stale('hw', key) && !recentlyFailed('hw', key) && hwAllowed()) refreshWeek('hw', key, S.hwMonday).then(updateNav);
    }
  });
  setInterval(() => {
    if (document.hidden || checkDay(true)) return; /* niet in beeld: niks doen (batterij) */
    /* elke minuut de les van nu bijwerken. Batterij: alleen het kaartje "Nu en straks" en het nu-streepje vervangen;
       het hele rooster pas opnieuw tekenen als er een les begint of afloopt (dan veranderen de vakjes zelf) */
    if (S.tab !== 'rooster' || !S.rooster[S.rMonday.getTime()] || sh.querySelector('.modal, .ov')) return;
    const sig = lessonSig();
    const nc = main.querySelector('.nowcard');
    if (sig !== S.lesSig || !nc) { S.lesSig = sig; renderRooster(); return; }
    nc.outerHTML = nowCardHtml();
    placeNowLine();
  }, 60000);

  window.__cpApp = { refresh: () => refreshGrades(true), go: t => { if (t === 'packs' || t === 'login' || TABS.some(x => x.k === t)) go(t); }, today: () => { goToday(); render(); },
    subjects: () => (S.grades ? S.grades.subjects : []), docVak: code => docenten && docenten.vakken[code] };
  /* docentenlijst op de achtergrond verversen; daarna kloppen namen in rooster en huiswerk */
  /* docenten pas na het opstarten ophalen, en alleen opnieuw tekenen als er echt een nieuwe lijst binnenkwam */
  setTimeout(() => { const before = docenten; loadDocenten().then(d => { if (d !== before && (S.tab === 'rooster' || S.tab === 'huiswerk') && !sh.querySelector('.modal, .panel, .ov')) render(); }).catch(() => {}); }, 3000);
  S.tab = visibleTabs()[0];
  {
    const b = ls.get('cp:backTab', null);
    if (b) { try { localStorage.removeItem('cp:backTab'); } catch (e) {} }
    if (b && Date.now() - b.at < 300000) S.justBack = true; /* net terug van het inlogscherm */
    if (b && Date.now() - b.at < 300000 && visibleTabs().includes(b.tab)) S.tab = b.tab;
  }
  /* kreeg je op de achtergrond al de melding "Uitgelogd bij school"? Dan vraagt de app het meteen (zie reallyLoggedOut) */
  const readNativeOut = () => { try { S.nativeOut = !!(Native && Native.schoolOut && Native.schoolOut()); } catch (e) { S.nativeOut = false; } };
  readNativeOut();
  /* terug in de app: misschien kwam de melding intussen (de app lag stil op de achtergrond) */
  document.addEventListener('visibilitychange', () => { if (document.hidden) return; readNativeOut();
    /* niet over het openen van een cijfer of een open venster heen: dan vraagt go() het bij het volgende tabblad */
    if (S.nativeOut && needsSchool(S.tab) && !S.packBusy && !sh.querySelector('.modal, .ov, .panel, .terms, .tour')) promptLogin();
  });
  if (window.__cpStartTab) {
    if (window.__cpStartTab === 'login') S.wantLogin = Date.now();
    S.tab = window.__cpStartTab === 'packs' || window.__cpStartTab === 'login' ? 'cijfers' : window.__cpStartTab;
    window.__cpStartTab = null;
  }
  render();
  /* cijfers staan al klaar uit het geheugen; opnieuw ophalen kan even wachten, zodat het rooster eerst het netwerk krijgt */
  if (S.tab === 'cijfers' || !S.grades) refreshGrades(); else setTimeout(refreshGrades, 1500);
  /* volgorde bij het openen: rooster (meteen), cijfers (1,5 s), huiswerk (2,5 s), docenten (3 s),
     dan de volgende week alvast (op wifi) en als laatste een update. Absentie pas bij Meer */
  /* huiswerk van deze week op de achtergrond, voor het getalletje bij Huiswerk (op 4G/5G alleen als huiswerk daar mag) */
  setTimeout(() => {
    const key = S.hwMonday.getTime();
    if (S.tab === 'huiswerk' || S.fresh['hw' + key] || !hwAllowed()) return;
    refreshWeek('hw', key, S.hwMonday).then(updateNav);
  }, 2500);
  /* absentie niet bij het openen: die wordt pas opgehaald als je naar Meer gaat (scheelt data en de rest laadt sneller) */
  /* het rooster van volgende week alvast ophalen, alleen op wifi: vooruit vegen gaat dan zonder laadscherm */
  setTimeout(() => {
    try { if (Native && Native.onMobile && Native.onMobile()) return; } catch (e) {}
    const next = addDays(defaultMonday(), 7), key = next.getTime();
    if (!S.rooster[key] && !S.fresh['r' + key] && !recentlyFailed('r', key)) refreshWeek('r', key, next);
  }, 6000);
  saveRules();
  pushFree();
  if (curIcon() === 'glas') setIcon('zwartkaal'); /* het glas-icoon bestaat niet meer */
  /* allereerste keer openen: eerst kijken of er al een nieuwere versie is (een doorgestuurde APK kan oud zijn) */
  if (!ls.get('cp:terms', 0) && !ls.get('cp:firstUpd', 0)) firstUpdate(() => showTerms(false));
  else if (ls.get('cp:terms', 0) !== TERMS_VERSION) showTerms(false);
  else firstRun();
  maybeTour(); /* wacht zelf tot voorwaarden, thema, icoon en Zermelo klaar zijn en de cijfers er zijn */
})();
