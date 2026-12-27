(function () {
  "use strict";

  var API = "https://media.ccc.de";
  var STREAMING = "https://streaming.media.ccc.de";
  var HLS_CDN = "https://cdn.c3voc.de/hls/";
  var HISTORY_KEY = "ccc-tv.history.v1";
  var HISTORY_LIMIT = 150;

  var viewEl = document.getElementById("view");
  var statusHint = document.getElementById("hint");
  var netStatus = document.getElementById("netstatus");
  var clockEl = document.getElementById("clock");
  var tabsEl = document.getElementById("tabs");
  var playerEl = document.getElementById("player");
  var playerVideo = document.getElementById("playerVideo");
  var playerOverlay = document.getElementById("playerOverlay");
  var playerTitleEl = document.getElementById("playerTitle");
  var playerSubtitleEl = document.getElementById("playerSubtitle");
  var playerNoticeEl = document.getElementById("playerNotice");
  var playerSpinnerEl = document.getElementById("playerSpinner");
  var playerProgressFill = document.getElementById("playerProgressFill");
  var playerTimeEl = document.getElementById("playerTime");
  var playerHintEl = document.getElementById("playerHint");

  var history = readHistory();

  var state = {
    view: "live",
    eventReturnView: "search",
    live: { loaded: false, loading: false, error: null, conference: "", title: "", rooms: [] },
    recent: { loaded: false, loading: false, refreshing: false, error: null, items: [], page: 1, hasMore: false, filterSlug: "", filterTitle: "", sort: "newest" },
    conferences: { loaded: false, loading: false, error: null, items: [] },
    search: { query: "", submitted: false, loading: false, error: null, items: [] },
    event: { loading: false, error: null, slug: "", data: null }
  };

  var KNOWN_ROOM_SLUGS = [
    "access", "distribute", "fork", "inspect", "modify",
    "sendezentrum", "c3lounge", "infobeamer", "chaos-mauldasch",
    "critical-decentralisation-cluster", "cdc"
  ];
  var ROOM_TAG_RE = /(saal|raum|hörsaal|hoersaal|hall|glashalle|galerie|gallerie|bühne|buehne|stage|room|venue|upstairs)/i;

  var player = {
    open: false,
    item: null,
    hls: null,
    overlayTimer: null,
    lastSave: 0,
    pendingResume: 0,
    nativeFallbackTried: false,
    noticeTimer: null
  };

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function fmtTime(seconds) {
    var sec = Math.max(0, Math.floor(Number(seconds) || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    if (h > 0) return h + ":" + pad2(m) + ":" + pad2(s);
    return m + ":" + pad2(s);
  }

  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + "." + d.getFullYear();
  }

  function fmtDateTime(ts) {
    var d = new Date(Number(ts) || 0);
    if (isNaN(d.getTime())) return "";
    return fmtDate(d.toISOString()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function fmtTalkDateTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 16).replace("T", " ");
    return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + "." + d.getFullYear() +
      ", " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      if (ch === "&") return "&amp;";
      if (ch === "<") return "&lt;";
      if (ch === ">") return "&gt;";
      if (ch === '"') return "&quot;";
      return "&#39;";
    });
  }

  function textFromHtml(html) {
    var d = document.createElement("div");
    d.innerHTML = html || "";
    return String(d.textContent || d.innerText || "").replace(/\s+/g, " ").trim();
  }

  function readHistory() {
    try {
      var raw = window.localStorage.getItem(HISTORY_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveHistory() {
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch (e) {
      // storage must not break playback
    }
  }

  function historyKeyFor(slug, language) {
    return String(slug || "") + "::" + String(language || "");
  }

  function getHistoryEntry(slug, language) {
    return history[historyKeyFor(slug, language)] || null;
  }

  function getEventHistorySummary(slug) {
    var best = null;
    Object.keys(history).forEach(function (key) {
      var entry = history[key];
      if (entry && entry.slug === slug) {
        if (!best || (entry.updatedAt || 0) > (best.updatedAt || 0)) best = entry;
      }
    });
    return best;
  }

  function recordProgress(meta, position, duration, completed) {
    var key = meta.historyKey || historyKeyFor(meta.slug, meta.language);
    var existing = history[key] || {};
    var dur = Number(duration) || Number(existing.duration) || 0;
    var pos = Number(position) || 0;
    var done = !!completed || (dur > 0 && pos >= dur * 0.95);
    var entry = {
      key: key,
      slug: meta.slug || "",
      title: meta.title || "",
      subtitle: meta.subtitle || "",
      conference: meta.conference || "",
      language: meta.language || "",
      label: meta.label || "",
      url: meta.url || "",
      position: done ? 0 : pos,
      duration: dur,
      completed: done,
      updatedAt: Date.now()
    };
    history[key] = entry;
    var keys = Object.keys(history);
    if (keys.length > HISTORY_LIMIT) {
      keys.sort(function (a, b) { return (history[a].updatedAt || 0) - (history[b].updatedAt || 0); });
      keys.slice(0, keys.length - HISTORY_LIMIT).forEach(function (k) { delete history[k]; });
    }
    saveHistory();
  }

  function historySummary(entry) {
    if (!entry) return "";
    if (entry.completed) return "Gesehen";
    var pct = 0;
    if (entry.duration > 0) pct = Math.max(1, Math.round((entry.position / entry.duration) * 100));
    return "Weiterschauen ab " + fmtTime(entry.position) + (pct ? " (" + pct + " %)" : "");
  }

  function providerNetworkStatus() {
    netStatus.textContent = navigator.onLine === false ? "Offline" : "Online";
  }

  function setStatusHint(text) {
    statusHint.textContent = text;
  }

  function fetchJson(url) {
    return fetch(url, { headers: { "Accept": "application/json" } }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    });
  }

  function fetchText(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.text();
    });
  }

  function updateClock() {
    var d = new Date();
    clockEl.textContent = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function updateTabs() {
    var activeView = state.view;
    if (activeView === "event") activeView = state.eventReturnView;
    else if (activeView === "conferences") activeView = "recent";
    var tabs = tabsEl.querySelectorAll(".tab");
    Array.prototype.forEach.call(tabs, function (tab) {
      if (tab.getAttribute("data-view") === activeView) tab.classList.add("active");
      else tab.classList.remove("active");
    });
  }

  function setView(view) {
    state.view = view;
    updateTabs();
    if (view === "live") {
      if (!state.live.loaded && !state.live.loading) loadLive();
      else renderCurrent();
    } else if (view === "recent") {
      if (!state.recent.loaded && !state.recent.loading) loadRecent(1);
      else renderCurrent();
    } else if (view === "search") {
      renderCurrent();
      focusSearchInputIfPresent();
    } else if (view === "history") {
      renderCurrent();
      focusFirst();
    }
  }

  function focusSearchInputIfPresent() {
    var input = document.getElementById("searchInput");
    if (input) {
      input.focus();
    } else {
      focusFirst();
    }
  }

  function focusFirst(preferCard) {
    window.setTimeout(function () {
      if (player.open) return;
      var list = getFocusables();
      if (!list.length) return;
      var target = null;
      if (!preferCard) target = document.querySelector("#view .focus-default");
      if (!target) target = document.querySelector("#view .card");
      if (!target) target = document.querySelector("#view .focus-default");
      if (!target || target.offsetParent === null) target = list[0];
      target.focus();
    }, 30);
  }

  function focusSelector(selector) {
    window.setTimeout(function () {
      if (player.open) return;
      var target = document.querySelector(selector);
      if (target && target.offsetParent !== null) target.focus();
      else focusFirst();
    }, 30);
  }

  function renderCurrent() {
    if (state.view === "live") renderLive();
    else if (state.view === "recent") renderRecent();
    else if (state.view === "conferences") renderConferences();
    else if (state.view === "search") renderSearch();
    else if (state.view === "history") renderHistory();
    else if (state.view === "event") renderEvent();
  }

  function conferenceSlugFromEvent(ev) {
    var url = (ev && ev.conference_url) ? String(ev.conference_url) : "";
    if (!url) return "";
    var clean = url.replace(/\/+$/, "");
    var idx = clean.lastIndexOf("/");
    return idx >= 0 ? clean.slice(idx + 1) : clean;
  }

  function eventRoom(ev) {
    var tags = (ev && ev.tags && ev.tags.length) ? ev.tags : [];
    if (!tags.length) return "";
    var i, tag, lower;
    var liveConf = state.live ? state.live.conference : "";
    var confSlug = conferenceSlugFromEvent(ev);
    if (state.live && state.live.rooms && state.live.rooms.length && (!confSlug || confSlug === liveConf)) {
      for (i = 0; i < tags.length; i++) {
        lower = String(tags[i]).toLowerCase();
        for (var r = 0; r < state.live.rooms.length; r++) {
          var room = state.live.rooms[r];
          if (String(room.slug).toLowerCase() === lower || String(room.title).toLowerCase() === lower) {
            return room.title || room.slug;
          }
        }
      }
    }
    for (i = 0; i < tags.length; i++) {
      tag = String(tags[i] || "");
      lower = tag.toLowerCase();
      if (KNOWN_ROOM_SLUGS.indexOf(lower) !== -1) return tag;
    }
    for (i = 0; i < tags.length; i++) {
      tag = String(tags[i] || "");
      if (ROOM_TAG_RE.test(tag)) return tag;
    }
    var candidates = [];
    var acronym = confSlug.toLowerCase();
    for (i = 3; i < tags.length; i++) {
      tag = String(tags[i] || "");
      lower = tag.toLowerCase();
      if (!tag) continue;
      if (/^\d{4}$/.test(tag)) continue;
      if (/^day\s+\d+$/i.test(tag)) continue;
      if (lower === acronym) continue;
      if (acronym && lower.indexOf(acronym + "-") === 0) continue;
      if (/^[a-z0-9_-]+-(deu|eng|fra|spa|ita|por|pol|rus|nld|jpn|zho|tur|ces|slk|swe|nor|dan|fin)$/i.test(tag)) continue;
      candidates.push(tag);
    }
    if (candidates.length === 1) return candidates[0];
    return "";
  }

  function eventSummary(ev) {
    var parts = [];
    var when = fmtTalkDateTime(ev.date) || fmtDate(ev.release_date);
    if (when) parts.push(when);
    var room = eventRoom(ev);
    if (room) parts.push("Saal: " + room);
    return parts.join(" · ");
  }

  function eventCardHtml(ev) {
    var hist = getEventHistorySummary(ev.slug);
    var badge = "";
    if (hist) {
      if (hist.completed) badge = '<div class="card-badge done">Gesehen</div>';
      else if (hist.position > 0) badge = '<div class="card-badge">' + esc(historySummary(hist)) + '</div>';
      else badge = '<div class="card-badge">In Verlauf</div>';
    }
    var title = ev.title || ev.slug || "Ohne Titel";
    var metaLine = eventSummary(ev);
    return '<button type="button" class="card" data-action="open-event" data-slug="' + esc(ev.slug) + '">' +
      '<div class="card-title">' + esc(title) + '</div>' +
      (metaLine ? '<div class="card-meta">' + esc(metaLine) + '</div>' : '') +
      (ev.conference_title ? '<div class="card-meta">' + esc(ev.conference_title) + '</div>' : '') +
      badge +
      '</button>';
  }

  function loadLive() {
    state.live.loading = true;
    state.live.error = null;
    renderLive();
    discoverLiveConference().then(function (conf) {
      state.live.conference = conf;
      return fetchText(STREAMING + "/" + encodeURIComponent(conf)).then(function (html) {
        var title = conf;
        var tm = html.match(/<title>([\s\S]*?)<\/title>/i);
        if (tm) {
          title = textFromHtml(tm[1]).replace(/^Live-Streams\s*[–-]\s*/i, "").replace(/\s+Streaming$/i, "");
        }
        state.live.title = title;
        var slugs = extractRoomSlugs(html, conf);
        return Promise.all(slugs.map(function (slug) { return loadRoom(conf, slug); }));
      });
    }).then(function (rooms) {
      state.live.rooms = rooms.filter(function (room) { return room.stream; });
      state.live.loaded = true;
      state.live.loading = false;
      renderCurrent();
      focusFirst();
    }).catch(function (err) {
      state.live.loading = false;
      state.live.loaded = true;
      state.live.error = String(err && err.message ? err.message : err);
      renderCurrent();
      focusFirst();
    });
  }

  function discoverLiveConference() {
    return fetchText(STREAMING + "/").then(function (html) {
      var re = /href="([a-z0-9][a-z0-9-]*)\/"/g;
      var m;
      while ((m = re.exec(html))) {
        var slug = m[1];
        if (slug !== "assets" && slug !== "about") return slug;
      }
      return "40c3";
    }).catch(function () { return "40c3"; });
  }

  function extractRoomSlugs(html, conf) {
    var slugs = [];
    var re = new RegExp('href="' + conf.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '/([^"/#?]+)"', "g");
    var m;
    while ((m = re.exec(html))) {
      var slug = m[1];
      if (["about", "feedback", "relive", "schedule", "gen", ""].indexOf(slug) !== -1) continue;
      if (slugs.indexOf(slug) === -1) slugs.push(slug);
    }
    return slugs;
  }

  function loadRoom(conf, slug) {
    return fetchText(STREAMING + "/" + encodeURIComponent(conf) + "/" + encodeURIComponent(slug)).then(function (html) {
      var streamMatch = html.match(/window\.room\s*=\s*\{[\s\S]*?stream:\s*"([^"]+)"/);
      var nameMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      var title = nameMatch ? textFromHtml(nameMatch[1]) : slug;
      return { slug: slug, title: title || slug, stream: streamMatch ? streamMatch[1] : "" };
    }).catch(function () {
      return { slug: slug, title: slug, stream: "" };
    });
  }

  function renderLive() {
    var live = state.live;
    setStatusHint("Pfeiltasten: Navigieren · OK: Stream starten · Zurück: Bereich wechseln");
    if (live.loading) {
      viewEl.innerHTML = '<div class="view-head"><div><h1 class="view-title">Live-Streams</h1>' +
        '<div class="view-subtitle">Suche aktuelle Konferenz …</div></div></div>' +
        '<div class="empty-state">Lade Live-Streams …</div>';
      return;
    }
    if (live.error) {
      viewEl.innerHTML = '<div class="view-head"><div><h1 class="view-title">Live-Streams</h1></div></div>' +
        '<div class="empty-state">Live-Streams konnten nicht geladen werden: ' + esc(live.error) + '</div>' +
        '<button type="button" class="primary-btn focus-default" data-action="retry-live">Erneut versuchen</button>';
      return;
    }
    if (!live.rooms.length) {
      viewEl.innerHTML = '<div class="view-head"><div><h1 class="view-title">Live-Streams</h1></div></div>' +
        '<div class="empty-state">Momentan sind keine Live-Streams verfügbar.</div>' +
        '<button type="button" class="primary-btn focus-default" data-action="retry-live">Aktualisieren</button>';
      return;
    }
    var cards = live.rooms.map(function (room) {
      var url = HLS_CDN + room.stream + "/native_hd.m3u8";
      return '<button type="button" class="card" data-action="play-live" data-url="' + esc(url) + '" ' +
        'data-title="' + esc(room.title) + '" data-subtitle="' + esc(live.title || live.conference) + '">' +
        '<div class="card-title">' + esc(room.title) + '</div>' +
        '<div class="card-meta">Stream ' + esc(room.stream) + '</div>' +
        '<div class="card-badge live">LIVE</div>' +
        '</button>';
    }).join("");
    viewEl.innerHTML = '<div class="view-head"><div><h1 class="view-title">Live-Streams</h1>' +
      '<div class="view-subtitle">' + esc(live.title || live.conference) + ' · ' + live.rooms.length + ' Streams</div></div>' +
      '<button type="button" class="secondary-btn" data-action="refresh-live">Aktualisieren</button></div>' +
      '<div class="grid">' + cards + '</div>';
  }

  function loadRecent(page, isRefresh) {
    var keepItems = page === 1 && !!isRefresh && state.recent.items.length > 0;
    state.recent.loading = true;
    state.recent.refreshing = page === 1 && !!isRefresh;
    state.recent.error = null;
    if (page === 1 && !keepItems) {
      state.recent.items = [];
      state.recent.loaded = true;
    }
    renderRecent();
    fetchJson(API + "/public/events/recent?per_page=50&page=" + page).then(function (data) {
      var events = data.events || [];
      if (page === 1) state.recent.items = events;
      else state.recent.items = state.recent.items.concat(events);
      state.recent.page = page;
      state.recent.hasMore = events.length === 100;
      state.recent.loading = false;
      state.recent.refreshing = false;
      state.recent.loaded = true;
      renderCurrent();
      focusFirst();
    }).catch(function (err) {
      state.recent.loading = false;
      state.recent.refreshing = false;
      state.recent.loaded = true;
      state.recent.error = String(err && err.message ? err.message : err);
      renderCurrent();
      focusFirst();
    });
  }

  function loadConferenceEvents(slug, isRefresh) {
    var keepItems = !!isRefresh && state.recent.items.length > 0;
    state.recent.loading = true;
    state.recent.refreshing = !!isRefresh;
    state.recent.error = null;
    state.recent.page = 1;
    state.recent.hasMore = false;
    state.recent.loaded = true;
    if (!keepItems) state.recent.items = [];
    renderRecent();
    fetchJson(API + "/public/conferences/" + encodeURIComponent(slug)).then(function (data) {
      state.recent.items = data.events || [];
      state.recent.filterTitle = data.title || state.recent.filterTitle || slug;
      state.recent.loading = false;
      state.recent.refreshing = false;
      state.recent.loaded = true;
      renderCurrent();
      focusFirst();
    }).catch(function (err) {
      state.recent.loading = false;
      state.recent.refreshing = false;
      state.recent.loaded = true;
      state.recent.error = String(err && err.message ? err.message : err);
      renderCurrent();
      focusFirst();
    });
  }

  function refreshRecent() {
    if (state.recent.loading) return;
    if (state.recent.filterSlug) loadConferenceEvents(state.recent.filterSlug, true);
    else loadRecent(1, true);
  }

  function retryRecent() {
    if (state.recent.loading) return;
    if (state.recent.filterSlug) loadConferenceEvents(state.recent.filterSlug, false);
    else loadRecent(1, false);
  }

  function eventTime(ev) {
    var t = Date.parse(ev && ev.date ? ev.date : "");
    return isNaN(t) ? 0 : t;
  }

  function sortRecentItems(items, sort) {
    var arr = items.slice();
    if (sort === "title") {
      arr.sort(function (a, b) {
        var la = String((a && (a.title || a.slug)) || "").toLowerCase();
        var lb = String((b && (b.title || b.slug)) || "").toLowerCase();
        try {
          return la.localeCompare(lb, "de", { sensitivity: "base" });
        } catch (e) {
          return la < lb ? -1 : (la > lb ? 1 : 0);
        }
      });
    } else if (sort === "oldest") {
      arr.sort(function (a, b) { return eventTime(a) - eventTime(b); });
    } else {
      arr.sort(function (a, b) { return eventTime(b) - eventTime(a); });
    }
    return arr;
  }

  function setRecentSort(sort) {
    if (["newest", "oldest", "title"].indexOf(sort) === -1) return;
    state.recent.sort = sort;
    renderRecent();
    focusSelector('[data-action="set-sort"][data-sort="' + sort + '"]');
  }

  function loadConferences() {
    state.conferences.loading = true;
    state.conferences.error = null;
    renderConferences();
    fetchJson(API + "/public/conferences/recent?limit=100").then(function (data) {
      state.conferences.items = data.conferences || [];
      state.conferences.loading = false;
      state.conferences.loaded = true;
      renderConferences();
      focusFirst();
    }).catch(function (err) {
      state.conferences.loading = false;
      state.conferences.loaded = true;
      state.conferences.error = String(err && err.message ? err.message : err);
      renderConferences();
      focusFirst();
    });
  }

  function openConferencePicker() {
    state.view = "conferences";
    updateTabs();
    if (!state.conferences.loaded && !state.conferences.loading) loadConferences();
    else {
      renderConferences();
      focusFirst();
    }
  }

  function backFromConferences() {
    state.view = "recent";
    updateTabs();
    renderCurrent();
    focusFirst();
  }

  function selectConference(slug, title) {
    state.view = "recent";
    state.recent.filterSlug = slug || "";
    state.recent.filterTitle = slug ? (title || slug) : "";
    updateTabs();
    if (slug) loadConferenceEvents(slug, false);
    else loadRecent(1, false);
  }

  function renderConferences() {
    var conf = state.conferences;
    setStatusHint("Pfeiltasten: Navigieren · OK: Auswählen · Zurück: Zurück zur Liste");
    var html = '<div class="toolbar"><button type="button" class="secondary-btn" data-action="back-conferences">Zurück</button></div>' +
      '<div class="view-head"><div><h1 class="view-title">Veranstaltung wählen</h1>' +
      '<div class="view-subtitle">Neueste Veranstaltungen auf media.ccc.de</div></div></div>';
    if (conf.loading && !conf.items.length) {
      html += '<div class="empty-state">Lade Veranstaltungen …</div>';
      viewEl.innerHTML = html;
      return;
    }
    if (conf.error) {
      html += '<div class="empty-state">Veranstaltungen konnten nicht geladen werden: ' + esc(conf.error) + '</div>' +
        '<button type="button" class="primary-btn focus-default" data-action="retry-conferences">Erneut versuchen</button>';
      viewEl.innerHTML = html;
      return;
    }
    var current = state.recent.filterSlug || "";
    var cards = '<button type="button" class="card' + (current === "" ? ' selected' : '') + '" ' +
      'data-action="select-conference" data-slug="" data-title="Alle Veranstaltungen">' +
      '<div class="card-title">Alle Veranstaltungen</div>' +
      '<div class="card-meta">Die neuesten Aufzeichnungen aller Veranstaltungen</div>' +
      (current === "" ? '<div class="card-badge done">Ausgewählt</div>' : '') +
      '</button>';
    conf.items.forEach(function (item) {
      var slug = "";
      if (item && item.url) {
        var clean = String(item.url).replace(/\/+$/, "");
        slug = clean.slice(clean.lastIndexOf("/") + 1);
      }
      if (!slug && item && item.slug) slug = String(item.slug).split("/").pop();
      if (!slug) return;
      var title = (item && item.title) || slug;
      cards += '<button type="button" class="card' + (current === slug ? ' selected' : '') + '" ' +
        'data-action="select-conference" data-slug="' + esc(slug) + '" data-title="' + esc(title) + '">' +
        '<div class="card-title">' + esc(title) + '</div>' +
        (current === slug ? '<div class="card-badge done">Ausgewählt</div>' : '') +
        '</button>';
    });
    viewEl.innerHTML = html + '<div class="list">' + cards + '</div>';
  }

  function renderRecent() {
    var recent = state.recent;
    setStatusHint("Pfeiltasten: Navigieren · OK: Öffnen · Zurück: Bereich wechseln");
    var refreshBtn = "";
    if (!recent.error && !(recent.loading && !recent.items.length)) {
      refreshBtn = '<button type="button" class="secondary-btn" data-action="refresh-recent">' +
        (recent.refreshing ? "Aktualisiere …" : "Aktualisieren") + '</button>';
    }
    var subtitle = "Aktuelle Veröffentlichungen auf media.ccc.de";
    if (recent.filterSlug) {
      subtitle = (recent.filterTitle || recent.filterSlug) +
        (recent.items.length ? " · " + recent.items.length + " Videos" : "");
    }
    var header = '<div class="view-head"><div><h1 class="view-title">Neueste Aufzeichnungen</h1>' +
      '<div class="view-subtitle">' + esc(subtitle) + '</div></div>' +
      refreshBtn + '</div>';
    var controls = "";
    if (!(recent.loading && !recent.items.length)) {
      var filterLabel = recent.filterSlug ? (recent.filterTitle || recent.filterSlug) : "Alle";
      var sorts = [["newest", "Neueste"], ["oldest", "Älteste"], ["title", "A–Z"]];
      var sortBtns = sorts.map(function (item) {
        return '<button type="button" class="sort-btn' + (recent.sort === item[0] ? ' active' : '') + '" ' +
          'data-action="set-sort" data-sort="' + item[0] + '">' + item[1] + '</button>';
      }).join("");
      controls = '<div class="recent-controls">' +
        '<button type="button" class="filter-btn" data-action="open-conferences">Veranstaltung: ' +
        esc(filterLabel) + ' ▾</button>' +
        '<div class="sort-group">' + sortBtns + '</div>' +
        '</div>';
    }
    if (recent.loading && !recent.items.length) {
      viewEl.innerHTML = header + '<div class="empty-state">Lade Aufzeichnungen …</div>';
      return;
    }
    if (recent.error) {
      viewEl.innerHTML = header + controls + '<div class="empty-state">Fehler: ' + esc(recent.error) + '</div>' +
        '<button type="button" class="primary-btn focus-default" data-action="retry-recent">Erneut versuchen</button>';
      return;
    }
    if (!recent.items.length) {
      viewEl.innerHTML = header + controls + '<div class="empty-state">Keine Einträge gefunden.</div>';
      return;
    }
    var sortedItems = sortRecentItems(recent.items, recent.sort);
    var cards = sortedItems.map(eventCardHtml).join("");
    var more = "";
    if (recent.loading && !recent.refreshing) {
      more = '<div class="empty-state">Lade weitere …</div>';
    } else if (!recent.filterSlug && recent.hasMore && !recent.loading) {
      more = '<button type="button" class="primary-btn" data-action="more-recent">Mehr laden</button>';
    }
    viewEl.innerHTML = header + controls + '<div class="list">' + cards + '</div>' + more;
  }

  function renderSearch() {
    var search = state.search;
    setStatusHint(search.items.length ? "Pfeiltasten: Navigieren · OK: Öffnen · Eingabe: Suchbegriff ändern" : "Suchbegriff eingeben und OK drücken");
    var html = '<div class="view-head"><div><h1 class="view-title">Suche</h1>' +
      '<div class="view-subtitle">Vorträge und Aufzeichnungen durchsuchen</div></div></div>' +
      '<form id="searchForm" class="toolbar">' +
      '<input id="searchInput" class="search-input focus-default" type="search" autocomplete="off" ' +
      'placeholder="Titel, Stichwort, Konferenz …" value="' + esc(search.query) + '">' +
      '<button type="submit" class="primary-btn">Suchen</button>' +
      '</form>';
    if (search.loading) {
      html += '<div class="empty-state">Suche …</div>';
    } else if (search.error) {
      html += '<div class="empty-state">Suche fehlgeschlagen: ' + esc(search.error) + '</div>';
    } else if (search.submitted && !search.items.length) {
      html += '<div class="empty-state">Keine Treffer für „' + esc(search.query) + '“.</div>';
    } else if (!search.submitted) {
      html += '<div class="empty-state">Zum Beispiel „40C3“, „Nikon“, „Security“ oder einen Titel eingeben.</div>';
    } else {
      html += '<div class="list">' + search.items.map(eventCardHtml).join("") + '</div>';
    }
    viewEl.innerHTML = html;
    var form = document.getElementById("searchForm");
    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        doSearch();
      });
    }
  }

  function doSearch() {
    var input = document.getElementById("searchInput");
    var query = input ? input.value.trim() : state.search.query;
    if (!query) {
      state.search.query = "";
      state.search.submitted = false;
      state.search.items = [];
      state.search.error = null;
      renderSearch();
      focusSearchInputIfPresent();
      return;
    }
    state.search.query = query;
    state.search.submitted = true;
    state.search.loading = true;
    state.search.error = null;
    state.search.items = [];
    renderSearch();
    fetchJson(API + "/public/events/search?q=" + encodeURIComponent(query) + "&per_page=50").then(function (data) {
      state.search.loading = false;
      state.search.items = data.events || [];
      renderSearch();
      focusFirst();
    }).catch(function (err) {
      state.search.loading = false;
      state.search.error = String(err && err.message ? err.message : err);
      renderSearch();
      focusFirst();
    });
  }

  function renderHistory() {
    setStatusHint("Pfeiltasten: Navigieren · OK: Weiterschauen · Zurück: Bereich wechseln");
    var entries = Object.keys(history).map(function (key) { return history[key]; })
      .filter(function (entry) { return entry && entry.slug && entry.url; })
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    var html = '<div class="view-head"><div><h1 class="view-title">Verlauf</h1>' +
      '<div class="view-subtitle">Was du gesehen hast und wo es weitergeht</div></div>';
    if (entries.length) {
      html += '<button type="button" class="secondary-btn" data-action="clear-history">Verlauf leeren</button>';
    }
    html += '</div>';
    if (!entries.length) {
      html += '<div class="empty-state">Noch nichts gesehen. Öffne eine Aufzeichnung, dann erscheint sie hier.</div>';
    } else {
      html += '<div class="list">';
      entries.forEach(function (entry) {
        var pct = entry.duration > 0 ? Math.min(100, Math.round((entry.position / entry.duration) * 100)) : 0;
        var meta = [];
        if (entry.label || entry.language) meta.push(entry.label || entry.language);
        if (entry.conference) meta.push(entry.conference);
        meta.push(entry.completed ? "Gesehen" : "Weiterschauen ab " + fmtTime(entry.position));
        meta.push("zuletzt " + fmtDateTime(entry.updatedAt));
        html += '<button type="button" class="card" data-action="play-history" data-key="' + esc(entry.key) + '">' +
          '<div class="card-title">' + esc(entry.title) + '</div>' +
          '<div class="card-meta">' + esc(meta.join(" · ")) + '</div>' +
          (pct ? '<div class="card-progress"><div class="card-progress-fill" style="width:' + pct + '%"></div></div>' : '') +
          '</button>';
      });
      html += '</div>';
    }
    viewEl.innerHTML = html;
  }

  function openEvent(slug) {
    if (state.view !== "event") state.eventReturnView = state.view || "search";
    state.view = "event";
    state.event = { loading: true, error: null, slug: slug, data: null };
    updateTabs();
    renderEvent();
    fetchJson(API + "/public/events/" + encodeURIComponent(slug)).then(function (data) {
      state.event.loading = false;
      state.event.data = data;
      renderEvent();
      focusFirst();
    }).catch(function (err) {
      state.event.loading = false;
      state.event.error = String(err && err.message ? err.message : err);
      renderEvent();
      focusFirst();
    });
  }

  function backFromEvent() {
    var target = state.eventReturnView || "search";
    state.view = target;
    state.event = { loading: false, error: null, slug: "", data: null };
    updateTabs();
    renderCurrent();
    focusFirst();
  }

  function recordingRank(lang) {
    if (lang === "deu") return 0;
    if (lang === "eng") return 1;
    if (lang === "deu-eng-fra") return 2;
    return 3;
  }

  function eventRecordings(ev) {
    var recordings = (ev && ev.recordings) ? ev.recordings.slice() : [];
    recordings = recordings.filter(function (r) { return r && r.mime_type === "video/mp4" && r.recording_url; });
    recordings.sort(function (a, b) {
      var la = a.language || "";
      var lb = b.language || "";
      var d = recordingRank(la) - recordingRank(lb);
      if (d) return d;
      if (la !== lb) return la < lb ? -1 : 1;
      var qa = (Number(a.width) || 0) * (Number(a.height) || 0);
      var qb = (Number(b.width) || 0) * (Number(b.height) || 0);
      return qb - qa;
    });
    return recordings;
  }

  function renderEvent() {
    var ev = state.event;
    setStatusHint("Pfeiltasten: Navigieren · OK: Abspielen · Zurück: Zurück zur Liste");
    if (ev.loading) {
      viewEl.innerHTML = '<div class="empty-state">Lade Veranstaltung …</div>';
      return;
    }
    if (ev.error || !ev.data) {
      viewEl.innerHTML = '<button type="button" class="secondary-btn focus-default" data-action="back-event">Zurück</button>' +
        '<div class="empty-state">Veranstaltung konnte nicht geladen werden: ' + esc(ev.error || "unbekannter Fehler") + '</div>';
      return;
    }
    var data = ev.data;
    var recs = eventRecordings(data);
    var meta = [];
    var talkWhen = fmtTalkDateTime(data.date) || fmtDate(data.release_date);
    if (talkWhen) meta.push(talkWhen);
    var room = eventRoom(data);
    if (room) meta.push("Saal: " + room);
    if (data.conference_title) meta.push(data.conference_title);
    if (data.persons && data.persons.length) meta.push(data.persons.join(", "));
    if (data.length) meta.push(fmtTime(data.length));
    var html = '<div class="toolbar"><button type="button" class="secondary-btn focus-default" data-action="back-event">Zurück</button></div>' +
      '<div class="view-head"><div><h1 class="view-title">' + esc(data.title || data.slug) + '</h1>' +
      (data.subtitle ? '<div class="view-subtitle">' + esc(data.subtitle) + '</div>' : '') +
      '<div class="hint-text">' + esc(meta.join(" · ")) + '</div></div></div>';
    if (data.description) {
      var desc = textFromHtml(data.description);
      if (desc.length > 700) desc = desc.slice(0, 700) + " …";
      html += '<div class="hint-text">' + esc(desc) + '</div>';
    }
    if (!recs.length) {
      html += '<div class="empty-state">Für diese Veranstaltung gibt es noch keine Video-Aufzeichnung.</div>';
    } else {
      html += '<div class="grid">';
      recs.forEach(function (rec) {
        var lang = rec.language || "";
        var entry = getHistoryEntry(data.slug, lang);
        var label = rec.label || lang || "Video";
        var title = label + " · " + fmtTime(rec.length);
        var metaLine = [];
        if (rec.width && rec.height) metaLine.push(rec.width + "×" + rec.height);
        if (entry) metaLine.push(historySummary(entry));
        var pct = entry && entry.duration > 0 ? Math.min(100, Math.round((entry.position / entry.duration) * 100)) : 0;
        html += '<button type="button" class="card" data-action="play-recording" ' +
          'data-slug="' + esc(data.slug) + '" data-lang="' + esc(lang) + '" data-label="' + esc(label) + '" ' +
          'data-url="' + esc(rec.recording_url) + '" data-title="' + esc(data.title || data.slug) + '" ' +
          'data-conference="' + esc(data.conference_title || "") + '">' +
          '<div class="card-title">' + esc(title) + '</div>' +
          '<div class="card-meta">' + esc(metaLine.join(" · ")) + '</div>' +
          (pct ? '<div class="card-progress"><div class="card-progress-fill" style="width:' + pct + '%"></div></div>' : '') +
          '</button>';
      });
      html += '</div>';
    }
    viewEl.innerHTML = html;
  }

  function showPlayerNotice(text, duration) {
    playerNoticeEl.textContent = text || "";
    if (player.noticeTimer) window.clearTimeout(player.noticeTimer);
    if (text && duration) {
      player.noticeTimer = window.setTimeout(function () {
        if (playerNoticeEl.textContent === text) playerNoticeEl.textContent = "";
      }, duration);
    }
  }

  function setPlayerSpinner(visible) {
    if (visible) playerSpinnerEl.classList.remove("hidden");
    else playerSpinnerEl.classList.add("hidden");
  }

  function showOverlay() {
    playerOverlay.classList.remove("overlay-hidden");
    if (player.overlayTimer) window.clearTimeout(player.overlayTimer);
    player.overlayTimer = window.setTimeout(function () {
      if (player.open && !playerVideo.paused && !playerVideo.ended) {
        playerOverlay.classList.add("overlay-hidden");
      }
    }, 3500);
  }

  function clearLiveLoadingNotice() {
    if (player.item && player.item.live && playerNoticeEl.textContent === "Live-Stream wird geladen …") {
      showPlayerNotice("", 0);
    }
  }

  function tryPlay() {
    var p = playerVideo.play();
    if (p && typeof p.then === "function") {
      p.then(clearLiveLoadingNotice).catch(function () {
        showPlayerNotice("OK drücken zum Abspielen", 0);
        showOverlay();
      });
    }
  }

  function destroyHls() {
    if (player.hls) {
      try { player.hls.destroy(); } catch (e) {}
      player.hls = null;
    }
  }

  function startHls(url) {
    var nativeSupported = !!(playerVideo.canPlayType && playerVideo.canPlayType("application/vnd.apple.mpegurl"));
    player.nativeFallbackTried = false;
    if (window.Hls && window.Hls.isSupported()) {
      player.hls = new window.Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 60 });
      player.hls.on(window.Hls.Events.MANIFEST_PARSED, function () {
        tryPlay();
      });
      player.hls.on(window.Hls.Events.ERROR, function (evt, data) {
        if (!data || !data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          try { player.hls.recoverMediaError(); return; } catch (e) {}
        }
        if (nativeSupported && !player.nativeFallbackTried) {
          player.nativeFallbackTried = true;
          destroyHls();
          playerVideo.src = url;
          playerVideo.load();
          tryPlay();
          return;
        }
        setPlayerSpinner(false);
        showPlayerNotice("Stream konnte nicht geladen werden.", 0);
        showOverlay();
      });
      player.hls.loadSource(url);
      player.hls.attachMedia(playerVideo);
    } else if (nativeSupported) {
      playerVideo.src = url;
      playerVideo.load();
      tryPlay();
    } else {
      setPlayerSpinner(false);
      showPlayerNotice("HLS-Wiedergabe wird von diesem Browser nicht unterstützt.", 0);
      showOverlay();
    }
  }

  function openPlayer(item) {
    player.open = true;
    player.item = item;
    player.pendingResume = 0;
    player.lastSave = 0;
    player.nativeFallbackTried = false;
    destroyHls();
    playerVideo.pause();
    playerVideo.removeAttribute("src");
    playerVideo.load();

    playerEl.classList.remove("hidden");
    playerEl.setAttribute("aria-hidden", "false");
    playerTitleEl.textContent = item.title || "";
    playerSubtitleEl.textContent = item.subtitle || "";
    playerProgressFill.style.width = "0%";
    playerTimeEl.textContent = item.live ? "LIVE" : "";
    playerHintEl.textContent = "OK: Play/Pause · ◀/▶: 10s zurück / 30s vor · Zurück: Liste";
    playerNoticeEl.textContent = "";
    setPlayerSpinner(true);
    showOverlay();

    if (item.live) {
      showPlayerNotice("Live-Stream wird geladen …", 0);
      startHls(item.url);
    } else {
      var entry = getHistoryEntry(item.slug, item.language);
      if (entry && !entry.completed && entry.position > 1) {
        player.pendingResume = entry.position;
      }
      playerVideo.src = item.url;
      playerVideo.load();
      tryPlay();
    }
  }

  function saveCurrentProgress(completed) {
    if (!player.open || !player.item || player.item.live) return;
    var item = player.item;
    var pos = Number(playerVideo.currentTime) || 0;
    var dur = isFinite(playerVideo.duration) ? Number(playerVideo.duration) || 0 : 0;
    if (!completed && pos < 1) return;
    if (completed || (dur > 0 && pos >= dur * 0.95)) {
      recordProgress(item, 0, dur, true);
    } else {
      recordProgress(item, pos, dur, false);
    }
  }

  function closePlayer() {
    if (!player.open) return;
    saveCurrentProgress(!!playerVideo.ended);
    player.open = false;
    if (player.overlayTimer) window.clearTimeout(player.overlayTimer);
    if (player.noticeTimer) window.clearTimeout(player.noticeTimer);
    destroyHls();
    playerVideo.pause();
    playerVideo.removeAttribute("src");
    playerVideo.load();
    player.item = null;
    playerEl.classList.add("hidden");
    playerEl.setAttribute("aria-hidden", "true");
    renderCurrent();
    focusFirst(true);
  }

  function togglePlay() {
    if (!player.open) return;
    if (playerVideo.paused || playerVideo.ended) {
      if (playerVideo.ended) {
        try { playerVideo.currentTime = 0; } catch (e) {}
      }
      tryPlay();
    } else {
      playerVideo.pause();
    }
    showOverlay();
  }

  function seekRelative(delta) {
    if (!player.open || (player.item && player.item.live)) return;
    var d = playerVideo.duration;
    if (!isFinite(d)) return;
    var next = Math.max(0, Math.min(d - 0.5, (Number(playerVideo.currentTime) || 0) + delta));
    try { playerVideo.currentTime = next; } catch (e) {}
    showOverlay();
    updatePlayerTimeUI();
  }

  function updatePlayerTimeUI() {
    if (!player.open || !player.item) return;
    if (player.item.live) {
      playerTimeEl.textContent = "LIVE";
      playerProgressFill.style.width = "0%";
      return;
    }
    var pos = Number(playerVideo.currentTime) || 0;
    var dur = isFinite(playerVideo.duration) ? Number(playerVideo.duration) || 0 : 0;
    playerTimeEl.textContent = fmtTime(pos) + (dur ? " / " + fmtTime(dur) : "");
    if (dur > 0) playerProgressFill.style.width = Math.min(100, Math.max(0, (pos / dur) * 100)) + "%";
    else playerProgressFill.style.width = "0%";
  }

  playerVideo.addEventListener("loadedmetadata", function () {
    if (!player.open || !player.item) return;
    setPlayerSpinner(false);
    if (!player.item.live && player.pendingResume > 1) {
      var d = isFinite(playerVideo.duration) ? Number(playerVideo.duration) || 0 : 0;
      var target = Math.min(player.pendingResume, d > 1 ? d - 1 : player.pendingResume);
      try { playerVideo.currentTime = target; } catch (e) {}
      showPlayerNotice("Fortgesetzt bei " + fmtTime(target), 2500);
      player.pendingResume = 0;
    }
    updatePlayerTimeUI();
    showOverlay();
  });

  playerVideo.addEventListener("timeupdate", function () {
    updatePlayerTimeUI();
    if (player.open && player.item && !player.item.live && !playerVideo.paused) {
      var now = Date.now();
      if (now - player.lastSave > 3000) {
        player.lastSave = now;
        saveCurrentProgress(false);
      }
    }
  });

  playerVideo.addEventListener("play", function () {
    setPlayerSpinner(false);
    clearLiveLoadingNotice();
    showOverlay();
  });

  playerVideo.addEventListener("playing", function () {
    setPlayerSpinner(false);
    if (player.item && player.item.live) showPlayerNotice("", 0);
    showOverlay();
  });

  playerVideo.addEventListener("waiting", function () {
    setPlayerSpinner(true);
  });

  playerVideo.addEventListener("canplay", function () {
    setPlayerSpinner(false);
  });

  playerVideo.addEventListener("pause", function () {
    updatePlayerTimeUI();
    saveCurrentProgress(false);
    showOverlay();
  });

  playerVideo.addEventListener("ended", function () {
    saveCurrentProgress(true);
    updatePlayerTimeUI();
    playerOverlay.classList.remove("overlay-hidden");
    showPlayerNotice("Fertig", 0);
    showOverlay();
  });

  playerVideo.addEventListener("error", function () {
    if (!player.open || !player.item) return;
    if (player.item.live && window.Hls && window.Hls.isSupported() && !player.nativeFallbackTried) {
      player.nativeFallbackTried = true;
      var liveUrl = player.item.url;
      destroyHls();
      playerVideo.src = liveUrl;
      playerVideo.load();
      tryPlay();
      return;
    }
    setPlayerSpinner(false);
    showPlayerNotice("Wiedergabefehler.", 0);
    showOverlay();
  });

  var playerClickHandler = function () {
    if (player.open) togglePlay();
  };
  playerVideo.addEventListener("click", playerClickHandler);
  playerOverlay.addEventListener("click", playerClickHandler);

  function getFocusables() {
    var selector = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
    var nodes = document.querySelectorAll(selector);
    var result = [];
    Array.prototype.forEach.call(nodes, function (el) {
      if (el.offsetParent === null) return;
      if (el.closest && el.closest(".hidden")) return;
      result.push(el);
    });
    return result;
  }

  function moveFocus(direction) {
    var list = getFocusables();
    if (!list.length) return;
    var current = document.activeElement;
    if (!current || list.indexOf(current) === -1) {
      list[0].focus();
      return;
    }
    var r = current.getBoundingClientRect();
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    var best = null;
    var bestScore = Infinity;
    list.forEach(function (el) {
      if (el === current) return;
      var b = el.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) return;
      var ex = b.left + b.width / 2;
      var ey = b.top + b.height / 2;
      var dx = ex - cx;
      var dy = ey - cy;
      var primary = 0;
      var secondary = 0;
      if (direction === "left" && dx < -4) { primary = -dx; secondary = Math.abs(dy); }
      else if (direction === "right" && dx > 4) { primary = dx; secondary = Math.abs(dy); }
      else if (direction === "up" && dy < -4) { primary = -dy; secondary = Math.abs(dx); }
      else if (direction === "down" && dy > 4) { primary = dy; secondary = Math.abs(dx); }
      else return;
      var score = primary + secondary * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    });
    if (best) best.focus();
  }

  function isBackKey(ev) {
    var key = ev.key || "";
    var code = ev.keyCode || ev.which || 0;
    return key === "Escape" || key === "Backspace" || key === "BrowserBack" || key === "XF86Back" || code === 27 || code === 8 || code === 10009;
  }

  function handlePlayerKey(ev) {
    var key = ev.key || "";
    var code = ev.keyCode || ev.which || 0;
    if (isBackKey(ev)) {
      ev.preventDefault();
      closePlayer();
      return;
    }
    if (key === "Enter" || key === " " || key === "MediaPlayPause" || key === "MediaPlay" || key === "MediaPause" || code === 13 || code === 19 || code === 415 || code === 179 || code === 10252) {
      ev.preventDefault();
      togglePlay();
      return;
    }
    if (key === "MediaStop" || code === 413) {
      ev.preventDefault();
      closePlayer();
      return;
    }
    if (key === "ArrowLeft" || key === "MediaRewind" || key === "MediaTrackPrevious" || code === 37 || code === 412 || code === 10232) {
      ev.preventDefault();
      seekRelative(-10);
      return;
    }
    if (key === "ArrowRight" || key === "MediaFastForward" || key === "MediaTrackNext" || code === 39 || code === 417 || code === 10233) {
      ev.preventDefault();
      seekRelative(30);
      return;
    }
    if (key === "ArrowUp" || key === "ArrowDown" || code === 38 || code === 40) {
      ev.preventDefault();
      showOverlay();
    }
  }

  function handleGlobalKey(ev) {
    if (player.open) {
      handlePlayerKey(ev);
      return;
    }
    var active = document.activeElement;
    var inInput = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA");
    if (inInput) {
      if (isBackKey(ev)) {
        active.blur();
        ev.preventDefault();
      }
      return;
    }
    var key = ev.key || "";
    var code = ev.keyCode || ev.which || 0;
    if (key === "ArrowLeft" || code === 37) { ev.preventDefault(); moveFocus("left"); }
    else if (key === "ArrowRight" || code === 39) { ev.preventDefault(); moveFocus("right"); }
    else if (key === "ArrowUp" || code === 38) { ev.preventDefault(); moveFocus("up"); }
    else if (key === "ArrowDown" || code === 40) { ev.preventDefault(); moveFocus("down"); }
    else if ((key === "Enter" || code === 13) && active && (active.tagName === "BUTTON" || active.tagName === "A")) {
      ev.preventDefault();
      active.click();
    } else if (isBackKey(ev)) {
      if (state.view === "event") {
        ev.preventDefault();
        backFromEvent();
      } else if (state.view === "conferences") {
        ev.preventDefault();
        backFromConferences();
      } else if (state.view !== "live") {
        ev.preventDefault();
        setView("live");
      }
    }
  }

  viewEl.addEventListener("click", function (ev) {
    var target = ev.target;
    while (target && target !== viewEl && !(target.getAttribute && target.getAttribute("data-action"))) {
      target = target.parentNode;
    }
    if (!target || target === viewEl) return;
    var action = target.getAttribute("data-action");
    if (!action) return;
    if (action === "open-event") {
      openEvent(target.getAttribute("data-slug"));
    } else if (action === "back-event") {
      backFromEvent();
    } else if (action === "retry-live" || action === "refresh-live") {
      if (!state.live.loading) loadLive();
    } else if (action === "retry-recent") {
      retryRecent();
    } else if (action === "refresh-recent") {
      refreshRecent();
    } else if (action === "more-recent") {
      if (!state.recent.loading && !state.recent.filterSlug) loadRecent((state.recent.page || 1) + 1);
    } else if (action === "set-sort") {
      setRecentSort(target.getAttribute("data-sort"));
    } else if (action === "open-conferences") {
      openConferencePicker();
    } else if (action === "back-conferences") {
      backFromConferences();
    } else if (action === "select-conference") {
      selectConference(target.getAttribute("data-slug") || "", target.getAttribute("data-title") || "");
    } else if (action === "retry-conferences") {
      if (!state.conferences.loading) loadConferences();
    } else if (action === "play-live") {
      openPlayer({
        live: true,
        url: target.getAttribute("data-url"),
        title: target.getAttribute("data-title") || "Live-Stream",
        subtitle: target.getAttribute("data-subtitle") || ""
      });
    } else if (action === "play-recording") {
      openPlayer({
        live: false,
        slug: target.getAttribute("data-slug") || "",
        language: target.getAttribute("data-lang") || "",
        label: target.getAttribute("data-label") || "",
        url: target.getAttribute("data-url"),
        title: target.getAttribute("data-title") || "",
        subtitle: target.getAttribute("data-label") || "",
        conference: target.getAttribute("data-conference") || ""
      });
    } else if (action === "play-history") {
      var key = target.getAttribute("data-key");
      var entry = history[key];
      if (!entry) return;
      openPlayer({
        live: false,
        slug: entry.slug,
        language: entry.language,
        label: entry.label,
        url: entry.url,
        title: entry.title,
        subtitle: entry.label,
        conference: entry.conference
      });
    } else if (action === "clear-history") {
      if (window.confirm("Den gesamten Verlauf löschen?")) {
        history = {};
        saveHistory();
        renderHistory();
        focusFirst();
      }
    }
  });

  tabsEl.addEventListener("click", function (ev) {
    var target = ev.target;
    while (target && target !== tabsEl && !(target.getAttribute && target.getAttribute("data-view"))) {
      target = target.parentNode;
    }
    if (!target || target === tabsEl) return;
    setView(target.getAttribute("data-view"));
  });

  document.addEventListener("keydown", handleGlobalKey, false);

  window.addEventListener("online", providerNetworkStatus);
  window.addEventListener("offline", providerNetworkStatus);
  window.addEventListener("beforeunload", function () {
    if (player.open) saveCurrentProgress(!!playerVideo.ended);
  });
  window.addEventListener("pagehide", function () {
    if (player.open) saveCurrentProgress(!!playerVideo.ended);
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && player.open) {
      saveCurrentProgress(!!playerVideo.ended);
    }
  });

  updateClock();
  window.setInterval(updateClock, 30000);
  providerNetworkStatus();
  updateTabs();
  setView("live");
})();
