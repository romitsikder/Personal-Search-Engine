(() => {
  "use strict";

  const STORAGE_KEYS = {
    theme: "scout-theme",
    history: "scout-history",
  };

  const MAX_HISTORY = 12;

  const EXTERNAL_ENGINES = {
    google: { name: "Google", url: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}` },
    duckduckgo: { name: "DuckDuckGo", url: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}` },
    bing: { name: "Bing", url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}` },
    youtube: { name: "YouTube", url: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` },
    github: { name: "GitHub", url: (q) => `https://github.com/search?q=${encodeURIComponent(q)}` },
  };

  const state = {
    query: "",
    tab: "all",
    offset: 0,
    page: 0,
    hasMore: false,
    loading: false,
    abortController: null,
    suggestAbort: null,
    suggestions: [],
    activeSuggestion: -1,
    history: loadHistory(),
    lastImages: [],
  };

  // DOM references
  const els = {
    app: document.getElementById("app"),
    brandHomeLink: document.getElementById("brandHomeLink"),
    themeToggle: document.getElementById("themeToggle"),
    heroSearchSlot: document.getElementById("heroSearchSlot"),
    headerSearchSlot: document.getElementById("headerSearchSlot"),
    searchForm: document.getElementById("searchForm"),
    searchBox: document.getElementById("searchBox"),
    searchInput: document.getElementById("searchInput"),
    clearBtn: document.getElementById("clearBtn"),
    voiceBtn: document.getElementById("voiceBtn"),
    suggestionsList: document.getElementById("suggestionsList"),
    homeView: document.getElementById("homeView"),
    resultsView: document.getElementById("resultsView"),
    tabs: Array.from(document.querySelectorAll(".tab")),
    externalBar: document.getElementById("externalBar"),
    engineRow: document.getElementById("engineRow"),
    quickTopics: document.getElementById("quickTopics"),
    recentSection: document.getElementById("recentSection"),
    recentList: document.getElementById("recentList"),
    clearHistoryBtn: document.getElementById("clearHistoryBtn"),
    resultsMeta: document.getElementById("resultsMeta"),
    instantAnswer: document.getElementById("instantAnswer"),
    resultsLayout: document.getElementById("resultsLayout"),
    resultsContainer: document.getElementById("resultsContainer"),
    knowledgePanel: document.getElementById("knowledgePanel"),
    paginationArea: document.getElementById("paginationArea"),
    loadMoreBtn: document.getElementById("loadMoreBtn"),
    lightbox: document.getElementById("lightbox"),
    lightboxBackdrop: document.getElementById("lightboxBackdrop"),
    lightboxClose: document.getElementById("lightboxClose"),
    lightboxImg: document.getElementById("lightboxImg"),
    lightboxTitle: document.getElementById("lightboxTitle"),
    lightboxMeta: document.getElementById("lightboxMeta"),
    lightboxSource: document.getElementById("lightboxSource"),
    lightboxDownload: document.getElementById("lightboxDownload"),
  };

  // -------------------------
  // Theme & Storage Helpers
  // -------------------------
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (prefersDark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.history);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(state.history.slice(0, MAX_HISTORY)));
    } catch {
      // Ignore quota / privacy errors
    }
  }

  function addToHistory(query) {
    const q = query.trim();
    if (!q) return;
    state.history = [q, ...state.history.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, MAX_HISTORY);
    saveHistory();
    renderRecentSearches();
  }

  function removeFromHistory(query) {
    state.history = state.history.filter((item) => item !== query);
    saveHistory();
    renderRecentSearches();
  }

  function clearHistory() {
    state.history = [];
    saveHistory();
    renderRecentSearches();
  }

  // -------------------------
  // Escaping & Formatting
  // -------------------------
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function highlightText(text, query) {
    const safe = escapeHtml(text);
    const terms = query
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 6);
    if (!terms.length) return safe;
    const regex = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
    return safe.replace(regex, "<mark>$1</mark>");
  }

  function stripHtml(html) {
    const div = document.createElement("div");
    div.innerHTML = html || "";
    return div.textContent || div.innerText || "";
  }

  function formatRelativeDate(dateInput) {
    const date = new Date(dateInput);
    if (Number.isNaN(date.getTime())) return "";
    const diffMs = Date.now() - date.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return "just now";
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function formatNumber(n) {
    return Number(n).toLocaleString(undefined, { maximumFractionDigits: 6 });
  }

  function getDomain(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  }

  // -------------------------
  // Instant Answers (Math, Units, Color)
  // -------------------------
  function evalMathExpression(expr) {
    const cleaned = expr
      .trim()
      .replace(/[×x]/gi, (m, offset, str) => {
        // Treat 'x' as multiply only between numbers/parens/spaces
        if (m === "×") return "*";
        const prev = str[offset - 1] || "";
        const next = str[offset + 1] || "";
        return /[\d)\s]/.test(prev) && /[\d(\s]/.test(next) ? "*" : m;
      })
      .replace(/÷/g, "/")
      .replace(/−/g, "-")
      .replace(/\^/g, "**")
      .replace(/,/g, "");

    if (!/^[\d\s+\-*/().%]+$/.test(cleaned)) return null;
    if (!/\d/.test(cleaned) || !/[+\-*/%]/.test(cleaned)) return null;

    // Tokenize
    const tokens = [];
    let i = 0;
    while (i < cleaned.length) {
      const ch = cleaned[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (/\d|\./.test(ch)) {
        let num = "";
        while (i < cleaned.length && /[\d.]/.test(cleaned[i])) {
          num += cleaned[i++];
        }
        const val = Number(num);
        if (!Number.isFinite(val)) return null;
        tokens.push({ type: "num", value: val });
        continue;
      }
      if (ch === "*" && cleaned[i + 1] === "*") {
        tokens.push({ type: "op", value: "**" });
        i += 2;
        continue;
      }
      if ("+-*/%()".includes(ch)) {
        tokens.push({ type: "op", value: ch });
        i++;
        continue;
      }
      return null;
    }

    let pos = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
        const op = consume().value;
        const right = parseTerm();
        left = op === "+" ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parsePower();
      while (peek() && peek().type === "op" && ["*", "/", "%"].includes(peek().value)) {
        const op = consume().value;
        const right = parsePower();
        if (op === "*") left *= right;
        else if (op === "/") {
          if (right === 0) return NaN;
          left /= right;
        } else {
          left %= right;
        }
      }
      return left;
    }

    function parsePower() {
      const base = parseUnary();
      if (peek() && peek().type === "op" && peek().value === "**") {
        consume();
        const exp = parsePower();
        return Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
        const op = consume().value;
        return op === "-" ? -parseUnary() : parseUnary();
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) throw new Error("Unexpected end");
      if (tok.type === "num") {
        consume();
        return tok.value;
      }
      if (tok.type === "op" && tok.value === "(") {
        consume();
        const val = parseExpr();
        if (!peek() || peek().value !== ")") throw new Error("Unclosed parenthesis");
        consume();
        return val;
      }
      throw new Error("Unexpected token");
    }

    try {
      const result = parseExpr();
      if (pos !== tokens.length || !Number.isFinite(result)) return null;
      return {
        label: "Calculator",
        expression: `${expr.trim()} =`,
        value: formatNumber(Number(result.toPrecision(12))),
      };
    } catch {
      return null;
    }
  }

  function convertUnits(query) {
    const match = query.trim().match(/^(-?\d+(?:\.\d+)?)\s*([a-zA-Z°]+)\s+(?:to|in)\s+([a-zA-Z°]+)$/i);
    if (!match) return null;
    const amount = parseFloat(match[1]);
    const from = match[2].toLowerCase().replace("°", "");
    const to = match[3].toLowerCase().replace("°", "");

    // Temperature
    const tempAliases = { c: "c", celsius: "c", f: "f", fahrenheit: "f", k: "k", kelvin: "k" };
    if (tempAliases[from] && tempAliases[to]) {
      const f = tempAliases[from];
      const t = tempAliases[to];
      let celsius = amount;
      if (f === "f") celsius = (amount - 32) * (5 / 9);
      else if (f === "k") celsius = amount - 273.15;
      let out = celsius;
      if (t === "f") out = celsius * (9 / 5) + 32;
      else if (t === "k") out = celsius + 273.15;
      const names = { c: "°C", f: "°F", k: "K" };
      return {
        label: "Unit converter",
        expression: `${amount} ${names[f]} →`,
        value: `${formatNumber(Number(out.toFixed(4)))} ${names[t]}`,
      };
    }

    // Linear unit groups (factor to base unit)
    const groups = {
      length: {
        m: 1, meter: 1, meters: 1,
        km: 1000, kilometer: 1000, kilometers: 1000,
        cm: 0.01, mm: 0.001,
        mi: 1609.344, mile: 1609.344, miles: 1609.344,
        yd: 0.9144, yard: 0.9144, yards: 0.9144,
        ft: 0.3048, foot: 0.3048, feet: 0.3048,
        in: 0.0254, inch: 0.0254, inches: 0.0254,
      },
      weight: {
        g: 1, gram: 1, grams: 1,
        kg: 1000, kilogram: 1000, kilograms: 1000,
        mg: 0.001,
        lb: 453.59237, lbs: 453.59237, pound: 453.59237, pounds: 453.59237,
        oz: 28.349523125, ounce: 28.349523125, ounces: 28.349523125,
      },
      data: {
        b: 1, byte: 1, bytes: 1,
        kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4,
      },
    };

    for (const group of Object.values(groups)) {
      if (group[from] && group[to]) {
        const result = (amount * group[from]) / group[to];
        return {
          label: "Unit converter",
          expression: `${amount} ${match[2]} →`,
          value: `${formatNumber(Number(result.toPrecision(8)))} ${match[3]}`,
        };
      }
    }
    return null;
  }

  function parseColorPreview(query) {
    const q = query.trim();
    const hexMatch = q.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
      let hex = hexMatch[1];
      if (hex.length === 3) {
        hex = hex.split("").map((c) => c + c).join("");
      }
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return {
        type: "color",
        label: "Color preview",
        hex: `#${hex.toUpperCase()}`,
        rgb: `rgb(${r}, ${g}, ${b})`,
      };
    }
    const rgbMatch = q.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
    if (rgbMatch) {
      const [r, g, b] = rgbMatch.slice(1).map(Number);
      if ([r, g, b].every((n) => n >= 0 && n <= 255)) {
        const toHex = (n) => n.toString(16).padStart(2, "0").toUpperCase();
        return {
          type: "color",
          label: "Color preview",
          hex: `#${toHex(r)}${toHex(g)}${toHex(b)}`,
          rgb: `rgb(${r}, ${g}, ${b})`,
        };
      }
    }
    return null;
  }

  function computeInstantAnswer(query) {
    return evalMathExpression(query) || convertUnits(query) || parseColorPreview(query);
  }

  function renderInstantAnswer(answer) {
    if (!answer) {
      els.instantAnswer.classList.add("hidden");
      els.instantAnswer.innerHTML = "";
      return;
    }

    if (answer.type === "color") {
      els.instantAnswer.innerHTML = `
        <div class="instant-label">${escapeHtml(answer.label)}</div>
        <div class="color-swatch-row">
          <div class="color-swatch" style="background:${escapeHtml(answer.hex)}"></div>
          <div>
            <div class="instant-value" style="font-size:1.45rem">${escapeHtml(answer.hex)}</div>
            <div class="instant-expression">${escapeHtml(answer.rgb)}</div>
          </div>
        </div>
      `;
    } else {
      els.instantAnswer.innerHTML = `
        <div class="instant-label">${escapeHtml(answer.label)}</div>
        <div class="instant-expression">${escapeHtml(answer.expression)}</div>
        <div class="instant-value">${escapeHtml(answer.value)}</div>
      `;
    }
    els.instantAnswer.classList.remove("hidden");
  }

  // -------------------------
  // View Switching & URL Sync
  // -------------------------
  function setView(view) {
    els.app.dataset.view = view;
    if (view === "results") {
      els.homeView.hidden = true;
      els.resultsView.hidden = false;
      els.headerSearchSlot.appendChild(els.searchForm);
    } else {
      els.homeView.hidden = false;
      els.resultsView.hidden = true;
      els.heroSearchSlot.appendChild(els.searchForm);
      document.title = "Scout — Web Search";
      renderRecentSearches();
    }
  }

  function updateUrl(query, tab, replace = false) {
    try {
      const url = new URL(window.location.href);
      if (query) {
        url.searchParams.set("q", query);
        url.searchParams.set("tab", tab);
      } else {
        url.searchParams.delete("q");
        url.searchParams.delete("tab");
      }
      if (replace) {
        window.history.replaceState({ query, tab }, "", url.toString());
      } else {
        window.history.pushState({ query, tab }, "", url.toString());
      }
    } catch {
      // Fallback safely on restricted origins / file://
    }
  }

  function renderExternalBar(query) {
    if (!query) {
      els.externalBar.innerHTML = "";
      return;
    }
    const buttons = Object.entries(EXTERNAL_ENGINES)
      .slice(0, 3)
      .map(
        ([, engine]) =>
          `<a class="external-link" href="${escapeHtml(engine.url(query))}" target="_blank" rel="noopener noreferrer">${escapeHtml(engine.name)} ↗</a>`
      )
      .join("");
    els.externalBar.innerHTML = `<span class="external-bar-label">Open on</span>${buttons}`;
  }

  function renderRecentSearches() {
    if (!state.history.length) {
      els.recentSection.classList.add("hidden");
      return;
    }
    els.recentSection.classList.remove("hidden");
    els.recentList.innerHTML = state.history
      .slice(0, 8)
      .map(
        (item) => `
          <span class="recent-item">
            <button type="button" class="recent-query-btn" data-recent="${escapeHtml(item)}">
              <span>${escapeHtml(item)}</span>
            </button>
            <button type="button" class="recent-remove-btn" data-remove="${escapeHtml(item)}" aria-label="Remove ${escapeHtml(item)}">×</button>
          </span>
        `
      )
      .join("");
  }

  function updateClearButton() {
    const hasVal = els.searchInput.value.length > 0;
    els.clearBtn.classList.toggle("hidden", !hasVal);
    els.searchBox.classList.toggle("has-value", hasVal);
  }

  // -------------------------
  // Suggestions / Autocomplete
  // -------------------------
  let suggestTimer = null;

  function closeSuggestions() {
    els.suggestionsList.hidden = true;
    els.suggestionsList.innerHTML = "";
    els.searchBox.classList.remove("has-suggestions");
    els.searchInput.setAttribute("aria-expanded", "false");
    state.suggestions = [];
    state.activeSuggestion = -1;
  }

  function renderSuggestions(items) {
    state.suggestions = items;
    state.activeSuggestion = -1;
    if (!items.length) {
      closeSuggestions();
      return;
    }

    els.suggestionsList.innerHTML = items
      .map((item, idx) => {
        const icon =
          item.source === "history"
            ? `<svg class="suggestion-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`
            : `<svg class="suggestion-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>`;
        const tag = item.source === "history" ? `<span class="suggestion-tag">Recent</span>` : "";
        return `
          <li class="suggestion-item" role="option" data-index="${idx}" aria-selected="false">
            ${icon}
            <span class="suggestion-text">${escapeHtml(item.text)}</span>
            ${tag}
          </li>
        `;
      })
      .join("");

    els.suggestionsList.hidden = false;
    els.searchBox.classList.add("has-suggestions");
    els.searchInput.setAttribute("aria-expanded", "true");
  }

  function updateActiveSuggestion(nextIndex) {
    const items = Array.from(els.suggestionsList.querySelectorAll(".suggestion-item"));
    if (!items.length) return;
    if (nextIndex < -1) nextIndex = items.length - 1;
    if (nextIndex >= items.length) nextIndex = -1;
    state.activeSuggestion = nextIndex;
    items.forEach((el, idx) => {
      const isActive = idx === nextIndex;
      el.classList.toggle("active", isActive);
      el.setAttribute("aria-selected", String(isActive));
    });
    if (nextIndex >= 0 && state.suggestions[nextIndex]) {
      els.searchInput.value = state.suggestions[nextIndex].text;
      updateClearButton();
    }
  }

  function scheduleSuggestions(value) {
    clearTimeout(suggestTimer);
    const q = value.trim();
    if (!q) {
      const recent = state.history.slice(0, 5).map((text) => ({ text, source: "history" }));
      if (document.activeElement === els.searchInput && recent.length) {
        renderSuggestions(recent);
      } else {
        closeSuggestions();
      }
      return;
    }

    // Immediate local history match
    const localMatches = state.history
      .filter((h) => h.toLowerCase().includes(q.toLowerCase()))
      .slice(0, 3)
      .map((text) => ({ text, source: "history" }));

    if (q.length < 2) {
      renderSuggestions(localMatches);
      return;
    }

    suggestTimer = setTimeout(async () => {
      if (state.suggestAbort) state.suggestAbort.abort();
      state.suggestAbort = new AbortController();
      try {
        const url = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=6&namespace=0&format=json&origin=*`;
        const res = await fetch(url, { signal: state.suggestAbort.signal });
        if (!res.ok) throw new Error("Suggest request failed");
        const data = await res.json();
        const remote = Array.isArray(data[1]) ? data[1] : [];
        const seen = new Set(localMatches.map((m) => m.text.toLowerCase()));
        const merged = [
          ...localMatches,
          ...remote
            .filter((text) => !seen.has(text.toLowerCase()))
            .map((text) => ({ text, source: "web" })),
        ].slice(0, 7);
        if (document.activeElement === els.searchInput) {
          renderSuggestions(merged);
        }
      } catch (err) {
        if (err.name !== "AbortError" && localMatches.length) {
          renderSuggestions(localMatches);
        }
      }
    }, 180);
  }

  // -------------------------
  // Loaders & States
  // -------------------------
  function showSkeleton(tab) {
    if (tab === "images") {
      els.resultsLayout.classList.add("full-width");
      els.knowledgePanel.classList.add("hidden");
      els.resultsContainer.innerHTML = `<div class="images-grid">${Array.from({ length: 8 })
        .map(() => `<div class="skeleton" style="aspect-ratio:4/3;border-radius:12px;"></div>`)
        .join("")}</div>`;
      return;
    }

    if (tab === "books") {
      els.resultsLayout.classList.add("full-width");
      els.knowledgePanel.classList.add("hidden");
      els.resultsContainer.innerHTML = `<div class="books-grid">${Array.from({ length: 6 })
        .map(() => `<div class="skeleton" style="height:136px;border-radius:12px;"></div>`)
        .join("")}</div>`;
      return;
    }

    els.resultsLayout.classList.toggle("full-width", tab !== "all");
    if (tab !== "all") els.knowledgePanel.classList.add("hidden");
    els.resultsContainer.innerHTML = Array.from({ length: 5 })
      .map(
        () => `
          <div class="skeleton-result">
            <div class="skeleton skeleton-line" style="width:36%;"></div>
            <div class="skeleton skeleton-title"></div>
            <div class="skeleton skeleton-line" style="width:94%;"></div>
            <div class="skeleton skeleton-line" style="width:76%;"></div>
          </div>
        `
      )
      .join("");
  }

  function renderStateCard(title, message, query) {
    const actions = Object.entries(EXTERNAL_ENGINES)
      .slice(0, 4)
      .map(
        ([, engine]) =>
          `<a class="btn-secondary" href="${escapeHtml(engine.url(query))}" target="_blank" rel="noopener noreferrer">Search ${escapeHtml(engine.name)} ↗</a>`
      )
      .join("");

    els.resultsContainer.innerHTML = `
      <div class="state-card">
        <h2 class="state-title">${escapeHtml(title)}</h2>
        <p class="state-text">${escapeHtml(message)}</p>
        <div class="state-actions">${actions}</div>
      </div>
    `;
    els.paginationArea.classList.add("hidden");
  }

  // -------------------------
  // Search Providers
  // -------------------------
  async function fetchAllResults(query, offset, signal) {
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrlimit: "10",
      gsroffset: String(offset),
      prop: "extracts|pageimages|info",
      exintro: "1",
      explaintext: "1",
      exsentences: "2",
      exlimit: "10",
      piprop: "thumbnail",
      pithumbsize: "240",
      pilimit: "10",
      inprop: "url",
      format: "json",
      origin: "*",
    });

    const res = await fetch(`https://en.wikipedia.org/w/api.php?${params}`, { signal });
    if (!res.ok) throw new Error(`Search failed (${res.status})`);
    const data = await res.json();

    const pages = data.query && data.query.pages ? Object.values(data.query.pages) : [];
    pages.sort((a, b) => (a.index || 0) - (b.index || 0));

    const hasMore = Boolean(data.continue && typeof data.continue.gsroffset === "number");
    const nextOffset = hasMore ? data.continue.gsroffset : offset + pages.length;

    return { items: pages, hasMore, nextOffset };
  }

  async function fetchKnowledgePanel(title, signal) {
    try {
      const res = await fetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`,
        { signal }
      );
      if (!res.ok) return null;
      const summary = await res.json();
      if (!summary || !summary.extract || summary.type === "disambiguation") return null;
      return summary;
    } catch {
      return null;
    }
  }

  function renderAllResults(items, query, append) {
    const html = items
      .map((page) => {
        const url = page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`;
        const extract = page.extract || "Open article on Wikipedia to read the full entry.";
        const thumb = page.thumbnail && page.thumbnail.source
          ? `<img class="result-thumb" src="${escapeHtml(page.thumbnail.source)}" alt="" loading="lazy" />`
          : "";
        return `
          <article class="result-card">
            <div class="result-source-row">
              <span class="result-badge" aria-hidden="true">W</span>
              <span class="result-url">${escapeHtml(url)}</span>
            </div>
            <h2 class="result-title">
              <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${highlightText(page.title, query)}</a>
            </h2>
            <div class="result-body-row">
              <p class="result-snippet">${highlightText(extract, query)}</p>
              ${thumb}
            </div>
          </article>
        `;
      })
      .join("");

    if (append) {
      els.resultsContainer.insertAdjacentHTML("beforeend", html);
    } else {
      els.resultsContainer.innerHTML = html;
    }
  }

  function renderKnowledgePanel(summary) {
    if (!summary) {
      els.knowledgePanel.classList.add("hidden");
      els.resultsLayout.classList.add("full-width");
      return;
    }
    const imgUrl = (summary.originalimage && summary.originalimage.source) || (summary.thumbnail && summary.thumbnail.source);
    const imgHtml = imgUrl
      ? `<div class="kp-image-wrap"><img class="kp-image" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(summary.title)}" loading="lazy" /></div>`
      : "";
    const pageUrl =
      (summary.content_urls && summary.content_urls.desktop && summary.content_urls.desktop.page) ||
      `https://en.wikipedia.org/wiki/${encodeURIComponent(summary.title.replace(/ /g, "_"))}`;

    els.knowledgePanel.innerHTML = `
      ${imgHtml}
      <div class="kp-body">
        <h2 class="kp-title">${escapeHtml(summary.title)}</h2>
        ${summary.description ? `<p class="kp-subtitle">${escapeHtml(summary.description)}</p>` : ""}
        <p class="kp-extract">${escapeHtml(summary.extract)}</p>
        <div class="kp-actions">
          <a class="btn-primary" href="${escapeHtml(pageUrl)}" target="_blank" rel="noopener noreferrer">Read on Wikipedia</a>
          <a class="btn-secondary" href="${escapeHtml(EXTERNAL_ENGINES.google.url(state.query))}" target="_blank" rel="noopener noreferrer">Google ↗</a>
        </div>
      </div>
    `;
    els.knowledgePanel.classList.remove("hidden");
    els.resultsLayout.classList.remove("full-width");
  }

  async function fetchImageResults(query, offset, signal) {
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: `${query} filetype:bitmap`,
      gsrlimit: "16",
      gsroffset: String(offset),
      prop: "imageinfo",
      iiprop: "url|size|mime|extmetadata",
      iiurlwidth: "520",
      format: "json",
      origin: "*",
    });
    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, { signal });
    if (!res.ok) throw new Error(`Image search failed (${res.status})`);
    const data = await res.json();
    const pages = data.query && data.query.pages ? Object.values(data.query.pages) : [];
    const items = pages
      .map((p) => {
        const info = p.imageinfo && p.imageinfo[0];
        if (!info || !info.thumburl) return null;
        const mime = info.mime || "";
        if (!mime.startsWith("image/") || mime === "image/svg+xml" || mime === "image/tiff") return null;
        return {
          title: p.title.replace(/^File:/, "").replace(/\.[^.]+$/, "").replace(/_/g, " "),
          thumbUrl: info.thumburl,
          fullUrl: info.url,
          sourceUrl: info.descriptionurl || info.url,
          width: info.width,
          height: info.height,
        };
      })
      .filter(Boolean);

    const hasMore = Boolean(data.continue && typeof data.continue.gsroffset === "number");
    const nextOffset = hasMore ? data.continue.gsroffset : offset + pages.length;
    return { items, hasMore, nextOffset };
  }

  function renderImageResults(items, append) {
    if (!append) state.lastImages = [];
    const startIdx = state.lastImages.length;
    state.lastImages.push(...items);

    const cards = items
      .map(
        (img, i) => `
          <button type="button" class="image-card" data-img-idx="${startIdx + i}" aria-label="Preview ${escapeHtml(img.title)}">
            <div class="image-card-media">
              <img src="${escapeHtml(img.thumbUrl)}" alt="${escapeHtml(img.title)}" loading="lazy" />
            </div>
            <div class="image-card-caption">
              <div class="image-card-title">${escapeHtml(img.title)}</div>
              <div class="image-card-dim">${img.width && img.height ? `${img.width} × ${img.height} · ` : ""}Wikimedia Commons</div>
            </div>
          </button>
        `
      )
      .join("");

    if (append) {
      const grid = els.resultsContainer.querySelector(".images-grid");
      if (grid) grid.insertAdjacentHTML("beforeend", cards);
    } else {
      els.resultsContainer.innerHTML = `<div class="images-grid">${cards}</div>`;
    }
  }

  async function fetchNewsResults(query, page, signal) {
    const params = new URLSearchParams({
      query,
      tags: "story",
      hitsPerPage: "12",
      page: String(page),
    });
    const res = await fetch(`https://hn.algolia.com/api/v1/search?${params}`, { signal });
    if (!res.ok) throw new Error(`News search failed (${res.status})`);
    const data = await res.json();
    const items = Array.isArray(data.hits) ? data.hits : [];
    const hasMore = page + 1 < (data.nbPages || 0);
    return { items, hasMore, nextPage: page + 1 };
  }

  function renderNewsResults(items, query, append) {
    const html = items
      .map((hit) => {
        const hnUrl = `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`;
        const url = hit.url || hnUrl;
        const domain = getDomain(url) || "news.ycombinator.com";
        const badge = (domain[0] || "H").toUpperCase();
        const rawSnippet = hit.story_text ? stripHtml(hit.story_text).slice(0, 220) : "";
        return `
          <article class="result-card">
            <div class="result-source-row">
              <span class="result-badge" aria-hidden="true">${escapeHtml(badge)}</span>
              <span class="result-url">${escapeHtml(domain)}</span>
            </div>
            <h2 class="result-title">
              <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${highlightText(hit.title || "Untitled story", query)}</a>
            </h2>
            ${rawSnippet ? `<p class="result-snippet">${highlightText(rawSnippet, query)}${rawSnippet.length >= 220 ? "…" : ""}</p>` : ""}
            <div class="result-meta-line">
              <span>${hit.points || 0} points</span>
              <span>by ${escapeHtml(hit.author || "unknown")}</span>
              <span>${escapeHtml(formatRelativeDate(hit.created_at))}</span>
              <a href="${escapeHtml(hnUrl)}" target="_blank" rel="noopener noreferrer">${hit.num_comments || 0} comments</a>
            </div>
          </article>
        `;
      })
      .join("");

    if (append) {
      els.resultsContainer.insertAdjacentHTML("beforeend", html);
    } else {
      els.resultsContainer.innerHTML = html;
    }
  }

  async function fetchBookResults(query, page, signal) {
    const params = new URLSearchParams({
      q: query,
      limit: "12",
      page: String(page + 1),
      fields: "key,title,author_name,first_publish_year,cover_i,edition_count",
    });
    const res = await fetch(`https://openlibrary.org/search.json?${params}`, { signal });
    if (!res.ok) throw new Error(`Book search failed (${res.status})`);
    const data = await res.json();
    const items = Array.isArray(data.docs) ? data.docs : [];
    const total = data.numFound || 0;
    const hasMore = (page + 1) * 12 < total;
    return { items, hasMore, nextPage: page + 1, total };
  }

  function renderBookResults(items, append) {
    const cards = items
      .map((book) => {
        const url = `https://openlibrary.org${book.key}`;
        const authors = Array.isArray(book.author_name) ? book.author_name.slice(0, 2).join(", ") : "Unknown author";
        const cover = book.cover_i
          ? `<img class="book-cover" src="https://covers.openlibrary.org/b/id/${encodeURIComponent(book.cover_i)}-M.jpg" alt="${escapeHtml(book.title)}" loading="lazy" />`
          : `<div class="book-cover-placeholder">No cover</div>`;
        const metaParts = [];
        if (book.first_publish_year) metaParts.push(`First published ${book.first_publish_year}`);
        if (book.edition_count) metaParts.push(`${book.edition_count} ed.`);
        return `
          <article class="book-card">
            <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${cover}</a>
            <div class="book-info">
              <h2 class="book-title"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(book.title || "Untitled")}</a></h2>
              <div class="book-author">${escapeHtml(authors)}</div>
              <div class="book-meta">${escapeHtml(metaParts.join(" · "))}</div>
            </div>
          </article>
        `;
      })
      .join("");

    if (append) {
      const grid = els.resultsContainer.querySelector(".books-grid");
      if (grid) grid.insertAdjacentHTML("beforeend", cards);
    } else {
      els.resultsContainer.innerHTML = `<div class="books-grid">${cards}</div>`;
    }
  }

  // -------------------------
  // Main Search Orchestrator
  // -------------------------
  async function runSearch(query, { tab = state.tab, append = false, pushHistory = true } = {}) {
    const q = (query || "").trim();
    if (!q) {
      setView("home");
      updateUrl("", "all");
      return;
    }

    if (state.abortController) state.abortController.abort();
    state.abortController = new AbortController();
    const { signal } = state.abortController;

    const isNewSearch = !append;
    state.query = q;
    state.tab = tab;
    state.loading = true;

    if (isNewSearch) {
      state.offset = 0;
      state.page = 0;
      state.hasMore = false;
      els.searchInput.value = q;
      updateClearButton();
      closeSuggestions();
      addToHistory(q);
      setView("results");
      renderExternalBar(q);
      updateTabsUI();
      document.title = `${q} — Scout Search`;
      if (pushHistory) updateUrl(q, tab);
      els.resultsMeta.textContent = "Searching…";
      els.paginationArea.classList.add("hidden");

      const instant = tab === "all" ? computeInstantAnswer(q) : null;
      renderInstantAnswer(instant);
      showSkeleton(tab);
      window.scrollTo({ top: 0, behavior: "auto" });
    } else {
      els.loadMoreBtn.disabled = true;
      els.loadMoreBtn.textContent = "Loading…";
    }

    const startTime = performance.now();

    try {
      if (tab === "all") {
        const res = await fetchAllResults(q, state.offset, signal);
        const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
        state.offset = res.nextOffset;
        state.hasMore = res.hasMore;

        if (isNewSearch && !res.items.length) {
          els.resultsMeta.textContent = `No encyclopedia results found for "${q}" (${elapsed}s)`;
          els.knowledgePanel.classList.add("hidden");
          els.resultsLayout.classList.add("full-width");
          renderStateCard(
            "No direct matches found",
            `We couldn't find Wikipedia entries for "${q}". Try different keywords or search across the full web below.`,
            q
          );
        } else {
          renderAllResults(res.items, q, append);
          els.resultsMeta.textContent = `Showing results for "${q}" · Wikipedia index (${elapsed}s)`;
          if (isNewSearch && res.items[0]) {
            fetchKnowledgePanel(res.items[0].title, signal).then((summary) => {
              if (!signal.aborted && state.tab === "all" && state.query === q) {
                renderKnowledgePanel(summary);
              }
            });
          }
        }
      } else if (tab === "images") {
        els.resultsLayout.classList.add("full-width");
        els.knowledgePanel.classList.add("hidden");
        const res = await fetchImageResults(q, state.offset, signal);
        const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
        state.offset = res.nextOffset;
        state.hasMore = res.hasMore;

        if (isNewSearch && !res.items.length) {
          els.resultsMeta.textContent = `No images found for "${q}" (${elapsed}s)`;
          renderStateCard("No images found", `No matching images on Wikimedia Commons for "${q}".`, q);
        } else {
          renderImageResults(res.items, append);
          els.resultsMeta.textContent = `Images for "${q}" · Wikimedia Commons (${elapsed}s)`;
        }
      } else if (tab === "news") {
        els.resultsLayout.classList.add("full-width");
        els.knowledgePanel.classList.add("hidden");
        const res = await fetchNewsResults(q, state.page, signal);
        const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
        state.page = res.nextPage;
        state.hasMore = res.hasMore;

        if (isNewSearch && !res.items.length) {
          els.resultsMeta.textContent = `No news discussions found for "${q}" (${elapsed}s)`;
          renderStateCard("No news matches", `No Hacker News stories matched "${q}".`, q);
        } else {
          renderNewsResults(res.items, q, append);
          els.resultsMeta.textContent = `Tech & news discussions for "${q}" · Hacker News (${elapsed}s)`;
        }
      } else if (tab === "books") {
        els.resultsLayout.classList.add("full-width");
        els.knowledgePanel.classList.add("hidden");
        const res = await fetchBookResults(q, state.page, signal);
        const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
        state.page = res.nextPage;
        state.hasMore = res.hasMore;

        if (isNewSearch && !res.items.length) {
          els.resultsMeta.textContent = `No books found for "${q}" (${elapsed}s)`;
          renderStateCard("No books found", `Open Library returned no matches for "${q}".`, q);
        } else {
          renderBookResults(res.items, append);
          els.resultsMeta.textContent = `${res.total.toLocaleString()} books matching "${q}" · Open Library (${elapsed}s)`;
        }
      }

      els.paginationArea.classList.toggle("hidden", !state.hasMore);
    } catch (err) {
      if (err.name === "AbortError") return;
      els.resultsMeta.textContent = "Connection error";
      if (!append) {
        els.knowledgePanel.classList.add("hidden");
        els.resultsLayout.classList.add("full-width");
        renderStateCard(
          "Could not load results",
          "Check your internet connection or try searching on an external engine below.",
          q
        );
      }
    } finally {
      state.loading = false;
      els.loadMoreBtn.disabled = false;
      els.loadMoreBtn.textContent = "Load more results";
    }
  }

  function updateTabsUI() {
    els.tabs.forEach((btn) => {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  }

  // -------------------------
  // Lightbox
  // -------------------------
  function openLightbox(img) {
    if (!img) return;
    els.lightboxImg.src = img.thumbUrl;
    els.lightboxImg.alt = img.title;
    els.lightboxTitle.textContent = img.title;
    els.lightboxMeta.textContent = `${img.width && img.height ? `${img.width} × ${img.height} px · ` : ""}Wikimedia Commons`;
    els.lightboxSource.href = img.sourceUrl;
    els.lightboxDownload.href = img.fullUrl;
    els.lightbox.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    els.lightboxClose.focus();
  }

  function closeLightbox() {
    els.lightbox.classList.add("hidden");
    els.lightboxImg.src = "";
    document.body.style.overflow = "";
  }

  // -------------------------
  // Voice Search
  // -------------------------
  function initVoiceSearch() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    els.voiceBtn.classList.remove("hidden");
    const recognition = new SpeechRecognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    let listening = false;

    recognition.addEventListener("result", (event) => {
      const transcript = event.results[0][0].transcript;
      els.searchInput.value = transcript;
      updateClearButton();
      runSearch(transcript, { tab: state.tab });
    });

    recognition.addEventListener("end", () => {
      listening = false;
      els.voiceBtn.classList.remove("listening");
    });

    recognition.addEventListener("error", () => {
      listening = false;
      els.voiceBtn.classList.remove("listening");
    });

    els.voiceBtn.addEventListener("click", () => {
      if (listening) {
        recognition.stop();
        return;
      }
      listening = true;
      els.voiceBtn.classList.add("listening");
      try {
        recognition.start();
      } catch {
        listening = false;
        els.voiceBtn.classList.remove("listening");
      }
    });
  }

  // -------------------------
  // Event Wiring
  // -------------------------
  function bindEvents() {
    els.themeToggle.addEventListener("click", toggleTheme);

    els.brandHomeLink.addEventListener("click", (e) => {
      e.preventDefault();
      state.query = "";
      state.tab = "all";
      els.searchInput.value = "";
      updateClearButton();
      closeSuggestions();
      setView("home");
      updateUrl("", "all");
      els.searchInput.focus();
    });

    els.searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      runSearch(els.searchInput.value, { tab: state.tab });
    });

    els.searchInput.addEventListener("input", () => {
      updateClearButton();
      scheduleSuggestions(els.searchInput.value);
    });

    els.searchInput.addEventListener("focus", () => {
      if (els.searchInput.value.trim() || state.history.length) {
        scheduleSuggestions(els.searchInput.value);
      }
    });

    els.searchInput.addEventListener("keydown", (e) => {
      if (els.suggestionsList.hidden) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        updateActiveSuggestion(state.activeSuggestion + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        updateActiveSuggestion(state.activeSuggestion - 1);
      } else if (e.key === "Escape") {
        closeSuggestions();
      }
    });

    els.suggestionsList.addEventListener("mousedown", (e) => {
      const li = e.target.closest(".suggestion-item");
      if (!li) return;
      e.preventDefault();
      const idx = Number(li.dataset.index);
      const item = state.suggestions[idx];
      if (item) {
        runSearch(item.text, { tab: state.tab });
      }
    });

    document.addEventListener("click", (e) => {
      if (!els.searchForm.contains(e.target)) {
        closeSuggestions();
      }
    });

    els.clearBtn.addEventListener("click", () => {
      els.searchInput.value = "";
      updateClearButton();
      els.searchInput.focus();
      scheduleSuggestions("");
    });

    els.tabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTab = btn.dataset.tab;
        if (nextTab === state.tab) return;
        runSearch(state.query || els.searchInput.value, { tab: nextTab });
      });
    });

    els.engineRow.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-engine]");
      if (!chip) return;
      const engine = EXTERNAL_ENGINES[chip.dataset.engine];
      const q = els.searchInput.value.trim();
      if (!engine) return;
      if (q) {
        addToHistory(q);
        window.open(engine.url(q), "_blank", "noopener,noreferrer");
      } else {
        els.searchInput.focus();
      }
    });

    els.quickTopics.addEventListener("click", (e) => {
      const pill = e.target.closest("[data-query]");
      if (!pill) return;
      runSearch(pill.dataset.query, { tab: pill.dataset.tab || "all" });
    });

    els.recentList.addEventListener("click", (e) => {
      const removeBtn = e.target.closest("[data-remove]");
      if (removeBtn) {
        removeFromHistory(removeBtn.dataset.remove);
        return;
      }
      const queryBtn = e.target.closest("[data-recent]");
      if (queryBtn) {
        runSearch(queryBtn.dataset.recent, { tab: "all" });
      }
    });

    els.clearHistoryBtn.addEventListener("click", clearHistory);

    els.loadMoreBtn.addEventListener("click", () => {
      if (!state.loading && state.hasMore) {
        runSearch(state.query, { tab: state.tab, append: true, pushHistory: false });
      }
    });

    els.resultsContainer.addEventListener("click", (e) => {
      const card = e.target.closest("[data-img-idx]");
      if (!card) return;
      openLightbox(state.lastImages[Number(card.dataset.imgIdx)]);
    });

    els.lightboxBackdrop.addEventListener("click", closeLightbox);
    els.lightboxClose.addEventListener("click", closeLightbox);

    // Global keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !els.lightbox.classList.contains("hidden")) {
        closeLightbox();
        return;
      }
      if (
        e.key === "/" &&
        document.activeElement !== els.searchInput &&
        !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)
      ) {
        e.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
      }
    });

    window.addEventListener("popstate", () => {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("q") || "";
      const tab = params.get("tab") || "all";
      if (q) {
        runSearch(q, { tab, pushHistory: false });
      } else {
        setView("home");
        els.searchInput.value = "";
        updateClearButton();
      }
    });
  }

  // -------------------------
  // Bootstrap
  // -------------------------
  function init() {
    initTheme();
    initVoiceSearch();
    bindEvents();
    renderRecentSearches();

    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("q");
      const tab = params.get("tab") || "all";
      if (q) {
        const validTabs = new Set(["all", "images", "news", "books"]);
        runSearch(q, { tab: validTabs.has(tab) ? tab : "all", pushHistory: false });
      } else {
        setView("home");
      }
    } catch {
      setView("home");
    }
  }

  init();
})();
