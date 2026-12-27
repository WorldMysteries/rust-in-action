(function () {
  'use strict';

  const STORAGE_KEY = 'rust_in_action_state_v1';
  const manifest = window.__RUST_BOOK_MANIFEST || { title: 'Rust в действии', chapters: [] };
  window.__RUST_BOOK_CHAPTERS = window.__RUST_BOOK_CHAPTERS || {};
  const chaptersCache = window.__RUST_BOOK_CHAPTERS;

  // Safe localStorage wrapper
  const store = {
    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch (e) {}
      return null;
    },
    save(obj) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
      } catch (e) {}
    }
  };

  const defaultState = {
    theme: 'dark',
    font: 'sans',
    fontSize: 17,
    width: 'medium',
    completed: [],
    bookmarks: [],
    notes: {},
    lastChapter: null,
    lastScroll: {},
    sidebarTab: 'toc',
    zen: false,
  };

  const state = Object.assign({}, defaultState, store.load() || {});
  let currentChapterId = null;
  let searchLoaded = false;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function persist() { store.save(state); }

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Safe linkifier operating on already HTML-escaped text (skips HTML tags)
  function linkifyEscaped(html, extraClass = '') {
    const cls = extraClass ? `inline-link ${extraClass}` : 'inline-link';
    const tokenRe = /(<[^>]+>)|((?:https?:\/\/|www\.)[^\s<"'`()[\]{}]+)/gi;
    return html.replace(tokenRe, (match, tag, rawUrl) => {
      if (tag) return tag;
      let url = rawUrl;
      let trail = '';
      // Unescape trailing entities/punctuation that shouldn't be part of the URL
      while (url.length > 0) {
        if (url.endsWith('&quot;') || url.endsWith('&gt;') || url.endsWith('&lt;')) {
          const ent = url.endsWith('&quot;') ? '&quot;' : (url.endsWith('&gt;') ? '&gt;' : '&lt;');
          trail = ent + trail;
          url = url.slice(0, -ent.length);
        } else if (/[.,;:!?»›"'\\]$/.test(url)) {
          trail = url.slice(-1) + trail;
          url = url.slice(0, -1);
        } else {
          break;
        }
      }
      if (!url || url === 'http://' || url === 'https://' || url === 'www.') return match;
      // Avoid matching bare localhost/incomplete fragments without a dot
      const noScheme = url.replace(/^https?:\/\//i, '');
      if (!noScheme.includes('.')) return match;
      const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      return `<a class="${cls}" href="${href}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`;
    });
  }

  // Fast offline Rust syntax highlighter
  function highlightRust(raw) {
    const placeholders = [];
    // Encode placeholder index using Private Use Area chars (never matched by keyword/number/word regexes)
    const makeId = (n) => {
      const digits = String(n).split('').map(d => String.fromCharCode(0xE000 + Number(d))).join('');
      return `\uE010${digits}\uE011`;
    };
    const idRe = /\uE010([\uE000-\uE009]+)\uE011/g;
    const decodeId = (enc) => Number(enc.split('').map(c => c.charCodeAt(0) - 0xE000).join(''));

    const stash = (cls, text) => {
      const id = makeId(placeholders.length);
      placeholders.push(`<span class="${cls}">${escapeHtml(text)}</span>`);
      return id;
    };
    const stashUrl = (rawUrl) => {
      let url = rawUrl;
      let trail = '';
      while (url.length > 0 && /[.,;:!?»›"'\\]$/.test(url)) {
        trail = url.slice(-1) + trail;
        url = url.slice(0, -1);
      }
      const noScheme = url.replace(/^https?:\/\//i, '');
      if (!url || !noScheme.includes('.')) return rawUrl;
      const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      const escUrl = escapeHtml(url);
      const escHref = escapeHtml(href);
      const id = makeId(placeholders.length);
      placeholders.push(`<a class="inline-link code-link" href="${escHref}" target="_blank" rel="noopener noreferrer">${escUrl}</a>`);
      return id + trail;
    };

    let s = raw;
    // URLs first (so comment regex "//" never splits "https://...")
    s = s.replace(/(?:https?:\/\/|www\.)[^\s<>"'`()[\]{}]+/gi, (m) => stashUrl(m));
    // Comments (ignoring URL schemes already stashed)
    s = s.replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, (m) => stash('tok-com', m));
    // Strings
    s = s.replace(/("(?:\\.|[^"\\])*")/g, (m) => stash('tok-str', m));
    // Attributes
    s = s.replace(/(#!?\[[^\]]+\])/g, (m) => stash('tok-attr', m));
    // Lifetimes
    s = s.replace(/('[a-z_][a-zA-Z0-9_]*)\b/g, (m) => stash('tok-life', m));

    s = escapeHtml(s);

    // Macros
    s = s.replace(/\b([a-z_][a-zA-Z0-9_]*!)/g, '<span class="tok-mac">$1</span>');
    // Keywords
    s = s.replace(/\b(as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|Self|static|struct|super|trait|true|type|unsafe|use|where|while)\b/g, '<span class="tok-kw">$1</span>');
    // Common types
    s = s.replace(/\b(i8|i16|i32|i64|i128|isize|u8|u16|u32|u64|u128|usize|f32|f64|bool|char|str|String|Vec|Option|Some|None|Result|Ok|Err|Box|Rc|Arc|RefCell|Mutex|File|Path|BufReader|HashMap|BTreeMap)\b/g, '<span class="tok-ty">$1</span>');
    // Numbers
    s = s.replace(/\b(0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[uif]\d+|usize|isize)?)\b/g, '<span class="tok-num">$1</span>');

    // Restore stashed tokens (twice for nested URLs inside comments/strings)
    s = s.replace(idRe, (_, enc) => placeholders[decodeId(enc)]);
    s = s.replace(idRe, (_, enc) => placeholders[decodeId(enc)]);
    return s;
  }

  function formatInlineProse(text) {
    let html = escapeHtml(text);
    // Lightly highlight inline backtick snippets if any
    html = html.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
    // Turn plain URLs into clickable external links
    html = linkifyEscaped(html);
    return html;
  }

  function applySettings() {
    document.documentElement.setAttribute('data-theme', state.theme);
    document.documentElement.style.setProperty('--prose-font', state.font === 'serif' ? 'var(--font-serif)' : 'var(--font-sans)');
    document.documentElement.style.setProperty('--prose-size', state.fontSize + 'px');
    const widths = { narrow: '650px', medium: '740px', wide: '880px' };
    document.documentElement.style.setProperty('--prose-width', widths[state.width] || '740px');
    document.body.classList.toggle('zen-mode', !!state.zen);
    $('#fontSizeDisplay').textContent = state.fontSize + 'px';

    $$('[data-set-theme]').forEach(b => b.classList.toggle('active', b.dataset.setTheme === state.theme));
    $$('[data-set-font]').forEach(b => b.classList.toggle('active', b.dataset.setFont === state.font));
    $$('[data-set-width]').forEach(b => b.classList.toggle('active', b.dataset.setWidth === state.width));
    $('#zenBtn')?.classList.toggle('active', !!state.zen);
  }

  function getProgressStats() {
    const total = manifest.chapters.length;
    const doneSet = new Set(state.completed);
    const doneCount = manifest.chapters.filter(c => doneSet.has(c.id)).length;
    const pct = total ? Math.round((doneCount / total) * 100) : 0;
    const totalWords = manifest.chapters.reduce((a, c) => a + (c.words || 0), 0);
    const totalCode = manifest.chapters.reduce((a, c) => a + (c.codeCount || 0), 0);
    const totalMin = manifest.chapters.reduce((a, c) => a + (c.readingMinutes || 0), 0);
    const remMin = manifest.chapters.filter(c => !doneSet.has(c.id)).reduce((a, c) => a + (c.readingMinutes || 0), 0);
    return { total, doneCount, pct, totalWords, totalCode, totalMin, remMin };
  }

  function renderSidebar() {
    const st = getProgressStats();
    $('#progressText').textContent = `${st.doneCount} из ${st.total} глав (${st.pct}%)`;
    $('#progressFill').style.width = st.pct + '%';

    $$('.stab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.sidebarTab));
    const body = $('#sidebarBody');

    if (state.sidebarTab === 'toc') {
      let lastPart = '';
      let html = '';
      for (const ch of manifest.chapters) {
        if (ch.part !== lastPart) {
          html += `<div class="nav-part-label">${escapeHtml(ch.part)}</div>`;
          lastPart = ch.part;
        }
        const isDone = state.completed.includes(ch.id);
        const isActive = currentChapterId === ch.id;
        const shortNum = ch.id.startsWith('ch') ? ch.id.replace('ch', '').replace(/^0/, '') : (ch.id === 'preface' ? 'П' : ch.id === 'about' ? 'О' : 'Б');
        html += `
          <button class="nav-ch ${isActive ? 'active' : ''} ${isDone ? 'done' : ''}" data-open-ch="${ch.id}">
            <span class="nav-ch-dot">${isDone ? '✓' : escapeHtml(shortNum)}</span>
            <span class="nav-ch-meta">
              <span>${escapeHtml(ch.title)}</span>
              <span class="nav-ch-sub">стр. ${ch.startPage}–${ch.endPage} · ~${ch.readingMinutes} мин</span>
            </span>
          </button>`;
      }
      body.innerHTML = html;
      body.querySelectorAll('[data-open-ch]').forEach(btn => {
        btn.addEventListener('click', () => {
          openChapter(btn.dataset.openCh);
          closeMobileSidebar();
        });
      });
    } else if (state.sidebarTab === 'bookmarks') {
      if (!state.bookmarks.length) {
        body.innerHTML = `<div class="empty-side">Пока нет закладок.<br>Нажмите «В закладки» в любой главе или разделе.</div>`;
        return;
      }
      body.innerHTML = state.bookmarks.map(bm => `
        <button class="saved-item" data-jump-ch="${escapeHtml(bm.ch)}" data-jump-sec="${escapeHtml(bm.secId || '')}">
          <div class="saved-item-title">${escapeHtml(bm.title)}</div>
          <div class="saved-item-meta">${escapeHtml(bm.chTitle)}${bm.page ? ' · стр. ' + bm.page : ''}</div>
        </button>`).join('');
      body.querySelectorAll('[data-jump-ch]').forEach(btn => {
        btn.addEventListener('click', () => {
          openChapter(btn.dataset.jumpCh, btn.dataset.jumpSec || null);
          closeMobileSidebar();
        });
      });
    } else {
      const entries = Object.entries(state.notes).filter(([, txt]) => txt && txt.trim());
      if (!entries.length) {
        body.innerHTML = `<div class="empty-side">Заметок пока нет.<br>В конце каждой главы есть поле для ваших личных мыслей и шпаргалок.</div>`;
        return;
      }
      body.innerHTML = entries.map(([chId, txt]) => {
        const ch = manifest.chapters.find(c => c.id === chId);
        return `
          <button class="saved-item" data-jump-ch="${escapeHtml(chId)}">
            <div class="saved-item-title">${escapeHtml(ch ? ch.title : chId)}</div>
            <div class="saved-item-note">${escapeHtml(txt)}</div>
          </button>`;
      }).join('');
      body.querySelectorAll('[data-jump-ch]').forEach(btn => {
        btn.addEventListener('click', () => {
          openChapter(btn.dataset.jumpCh);
          closeMobileSidebar();
        });
      });
    }
  }

  function renderHome() {
    currentChapterId = null;
    $('#main').classList.remove('has-toc');
    $('#tocRail').style.display = 'none';
    $('#scroll-progress').style.width = '0%';
    renderSidebar();

    const st = getProgressStats();
    const lastCh = manifest.chapters.find(c => c.id === state.lastChapter);
    const hours = Math.round(st.totalMin / 60);
    const wordsK = Math.round(st.totalWords / 1000);

    // Group chapters by part
    const parts = [];
    for (const ch of manifest.chapters) {
      let p = parts.find(x => x.name === ch.part);
      if (!p) { p = { name: ch.part, items: [] }; parts.push(p); }
      p.items.push(ch);
    }

    let html = `
      <div class="home-wrap">
        <section class="hero">
          <div class="hero-badge">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 2L14.8 8.5L22 9.3L16.5 14L18.2 21L12 17.3L5.8 21L7.5 14L2 9.3L9.2 8.5L12 2Z"/></svg>
            Личная база знаний · ${escapeHtml(manifest.author)} · ${manifest.year}
          </div>
          <h1>${escapeHtml(manifest.title)}</h1>
          <p class="hero-desc">${escapeHtml(manifest.subtitle)}. Все 529 страниц книги переработаны в удобный веб-учебник с мгновенным поиском, подсветкой кода, закладками, личными заметками и отслеживанием прогресса.</p>
          <div class="hero-actions">
            ${lastCh ? `<button class="btn-primary" id="continueBtn">Продолжить: ${escapeHtml(lastCh.title.split('.')[0])} →</button>` : `<button class="btn-primary" id="startBtn">Начать с Главы 1 →</button>`}
            <button class="btn-secondary" id="openSearchHero">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
              Поиск по всей книге
            </button>
          </div>
          <div class="stats-row">
            <div class="stat-box"><span class="stat-val">${manifest.totalPages}</span><span class="stat-lbl">страниц материала</span></div>
            <div class="stat-box"><span class="stat-val">${wordsK}k</span><span class="stat-lbl">слов (~${hours} ч чтения)</span></div>
            <div class="stat-box"><span class="stat-val">${st.totalCode}</span><span class="stat-lbl">блоков кода Rust</span></div>
            <div class="stat-box"><span class="stat-val">${st.pct}%</span><span class="stat-lbl">пройдено (${st.doneCount}/${st.total})</span></div>
          </div>
        </section>
    `;

    for (const part of parts) {
      html += `
        <div class="section-heading">
          <h2>${escapeHtml(part.name)}</h2>
          <span>${part.items.length} ${part.items.length === 1 ? 'материал' : (part.items.length < 5 ? 'материала' : 'материалов')}</span>
        </div>
        <div class="cards-grid">
      `;
      for (const ch of part.items) {
        const isDone = state.completed.includes(ch.id);
        html += `
          <button class="ch-card ${isDone ? 'done' : ''}" data-open-ch="${ch.id}">
            <div class="ch-card-top">
              <span class="ch-pill">стр. ${ch.startPage}–${ch.endPage}</span>
              ${isDone ? '<span class="ch-done-badge">✓ Прочитано</span>' : ''}
            </div>
            <h3>${escapeHtml(ch.title)}</h3>
            <p>${escapeHtml(ch.excerpt || '')}</p>
            <div class="ch-card-foot">
              <span>⏱ ~${ch.readingMinutes} мин</span>
              ${ch.codeCount ? `<span>⌘ ${ch.codeCount} листингов</span>` : ''}
              ${ch.sectionsCount ? `<span>§ ${ch.sectionsCount} разделов</span>` : ''}
            </div>
          </button>
        `;
      }
      html += `</div>`;
    }

    html += `</div>`;
    $('#content').innerHTML = html;
    window.scrollTo({ top: 0 });

    $('#continueBtn')?.addEventListener('click', () => openChapter(lastCh.id));
    $('#startBtn')?.addEventListener('click', () => openChapter('ch01'));
    $('#openSearchHero')?.addEventListener('click', openSearch);
    $$('#content [data-open-ch]').forEach(btn => {
      btn.addEventListener('click', () => openChapter(btn.dataset.openCh));
    });
  }

  function loadChapterScript(chId) {
    return new Promise((resolve, reject) => {
      window.__RUST_BOOK_CHAPTERS = window.__RUST_BOOK_CHAPTERS || {};
      if (window.__RUST_BOOK_CHAPTERS[chId]) return resolve(window.__RUST_BOOK_CHAPTERS[chId]);
      const sc = document.createElement('script');
      sc.src = `data/${chId}.js`;
      sc.onload = () => {
        const data = window.__RUST_BOOK_CHAPTERS[chId];
        if (data) resolve(data);
        else reject(new Error('Данные главы не найдены: ' + chId));
      };
      sc.onerror = () => reject(new Error('Не удалось загрузить главу ' + chId));
      document.head.appendChild(sc);
    });
  }

  function loadSearchScript() {
    return new Promise((resolve) => {
      if (searchLoaded || window.__RUST_BOOK_SEARCH) {
        searchLoaded = true;
        return resolve(window.__RUST_BOOK_SEARCH || []);
      }
      const sc = document.createElement('script');
      sc.src = 'data/search.js';
      sc.onload = () => { searchLoaded = true; resolve(window.__RUST_BOOK_SEARCH || []); };
      sc.onerror = () => resolve([]);
      document.head.appendChild(sc);
    });
  }

  async function openChapter(chId, targetSecId = null) {
    const meta = manifest.chapters.find(c => c.id === chId);
    if (!meta) return renderHome();

    let chData;
    try {
      chData = await loadChapterScript(chId);
    } catch (e) {
      toast('Ошибка загрузки главы');
      return;
    }

    currentChapterId = chId;
    state.lastChapter = chId;
    persist();
    renderSidebar();

    const idx = manifest.chapters.findIndex(c => c.id === chId);
    const prev = idx > 0 ? manifest.chapters[idx - 1] : null;
    const next = idx < manifest.chapters.length - 1 ? manifest.chapters[idx + 1] : null;
    const isDone = state.completed.includes(chId);
    const isBookmarked = state.bookmarks.some(b => b.ch === chId && !b.secId);

    // Render blocks
    let bodyHtml = '';
    let codeIdx = 0;
    for (const b of chData.blocks) {
      if (b.type === 'h') {
        const tag = b.level === 2 ? 'h2' : 'h3';
        bodyHtml += `<${tag} id="${escapeHtml(b.id)}">
          <span>${escapeHtml(b.text)}</span>
          <button class="sec-anchor" data-bm-sec="${escapeHtml(b.id)}" data-bm-title="${escapeHtml(b.text)}" data-bm-page="${b.page}" title="Сохранить раздел в закладки">🔖</button>
          <span class="page-tag">с.${b.page}</span>
        </${tag}>`;
      } else if (b.type === 'p') {
        bodyHtml += `<p>${formatInlineProse(b.text)}</p>`;
      } else if (b.type === 'ul') {
        bodyHtml += `<ul>${b.items.map(it => `<li>${formatInlineProse(it)}</li>`).join('')}</ul>`;
      } else if (b.type === 'caption') {
        bodyHtml += `<div class="caption-card ${escapeHtml(b.kind)}">${formatInlineProse(b.text)}</div>`;
      } else if (b.type === 'callout') {
        const cls = /ПРЕДУПРЕЖДЕНИЕ|ВНИМАНИЕ|ВАЖНО/i.test(b.text) ? 'warn' : (/СОВЕТ|ПОДСКАЗКА/i.test(b.text) ? 'info' : '');
        bodyHtml += `<div class="callout ${cls}">${formatInlineProse(b.text)}</div>`;
      } else if (b.type === 'code') {
        const cid = `code-${codeIdx++}`;
        bodyHtml += `<div class="code-card">
          <div class="code-head">
            <span>rust · стр. ${b.page}</span>
            <button class="copy-btn" data-copy-id="${cid}">Копировать</button>
          </div>
          <pre><code id="${cid}">${highlightRust(b.code)}</code></pre>
        </div>`;
      }
    }

    const noteVal = state.notes[chId] || '';
    const html = `
      <article class="article-wrap">
        <header class="article-head">
          <div class="breadcrumb">
            <button id="crumbHome">Главная</button>
            <span>/</span>
            <span>${escapeHtml(meta.part)}</span>
          </div>
          <h1>${escapeHtml(chData.title)}</h1>
          <div class="article-meta">
            <span>📄 стр. ${chData.startPage}–${chData.endPage}</span>
            <span>⏱ ~${chData.readingMinutes} мин чтения</span>
            <span>⌘ ${chData.codeCount} блоков кода</span>
            <span>📝 ${chData.words.toLocaleString('ru-RU')} слов</span>
          </div>
          <div class="article-actions">
            <button class="btn-primary" id="toggleDoneBtn" style="height:36px;padding:0 14px;font-size:13px;${isDone ? 'background:var(--ok);' : ''}">
              ${isDone ? '✓ Прочитано' : 'Отметить прочитанной'}
            </button>
            <button class="btn-secondary" id="toggleBmBtn" style="height:36px;padding:0 14px;font-size:13px;">
              ${isBookmarked ? '★ В закладках' : '☆ В закладки'}
            </button>
          </div>
        </header>

        <div class="prose">${bodyHtml}</div>

        <section class="notes-panel">
          <h3>📝 Личные заметки к этой главе</h3>
          <textarea id="chapterNote" placeholder="Запишите ключевые идеи, вопросы или фрагменты кода для повторения…">${escapeHtml(noteVal)}</textarea>
          <div class="notes-hint">
            <span id="noteStatus">Сохраняется автоматически в браузере</span>
            <span>${escapeHtml(chData.title)}</span>
          </div>
        </section>

        <nav class="pager">
          ${prev ? `<button class="pager-btn" data-nav-ch="${prev.id}"><span class="pager-dir">← Предыдущая</span><span class="pager-title">${escapeHtml(prev.title)}</span></button>` : '<div></div>'}
          ${next ? `<button class="pager-btn next" data-nav-ch="${next.id}"><span class="pager-dir">Следующая →</span><span class="pager-title">${escapeHtml(next.title)}</span></button>` : '<div></div>'}
        </nav>
      </article>
    `;

    $('#content').innerHTML = html;

    // Render Right TOC
    const toc = chData.toc || [];
    if (toc.length > 0) {
      $('#main').classList.add('has-toc');
      $('#tocRail').style.display = 'block';
      $('#tocList').innerHTML = toc.map(item => `
        <button class="toc-link lvl-${item.level}" data-toc-id="${escapeHtml(item.id)}">${escapeHtml(item.text)}</button>
      `).join('');
      $$('#tocList .toc-link').forEach(btn => {
        btn.addEventListener('click', () => {
          const target = document.getElementById(btn.dataset.tocId);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
    } else {
      $('#main').classList.remove('has-toc');
      $('#tocRail').style.display = 'none';
    }

    // Bind events
    $('#crumbHome')?.addEventListener('click', renderHome);
    $('#toggleDoneBtn')?.addEventListener('click', () => {
      if (state.completed.includes(chId)) {
        state.completed = state.completed.filter(x => x !== chId);
        toast('Отметка о прочтении снята');
      } else {
        state.completed.push(chId);
        toast('Глава отмечена прочитанной!');
      }
      persist();
      const nowDone = state.completed.includes(chId);
      const b = $('#toggleDoneBtn');
      b.textContent = nowDone ? '✓ Прочитано' : 'Отметить прочитанной';
      b.style.background = nowDone ? 'var(--ok)' : '';
      renderSidebar();
    });

    $('#toggleBmBtn')?.addEventListener('click', () => {
      const idxBm = state.bookmarks.findIndex(b => b.ch === chId && !b.secId);
      if (idxBm >= 0) {
        state.bookmarks.splice(idxBm, 1);
        toast('Удалено из закладок');
      } else {
        state.bookmarks.unshift({ ch: chId, chTitle: chData.title, title: chData.title, page: chData.startPage, secId: '' });
        toast('Добавлено в закладки');
      }
      persist();
      const nowBm = state.bookmarks.some(b => b.ch === chId && !b.secId);
      $('#toggleBmBtn').textContent = nowBm ? '★ В закладках' : '☆ В закладки';
      renderSidebar();
    });

    $$('[data-bm-sec]').forEach(btn => {
      btn.addEventListener('click', () => {
        const secId = btn.dataset.bmSec;
        const exists = state.bookmarks.some(b => b.ch === chId && b.secId === secId);
        if (!exists) {
          state.bookmarks.unshift({
            ch: chId,
            chTitle: chData.title,
            title: btn.dataset.bmTitle,
            page: Number(btn.dataset.bmPage),
            secId,
          });
          persist();
          renderSidebar();
          toast('Раздел сохранён в закладки');
        } else {
          toast('Раздел уже в закладках');
        }
      });
    });

    $$('[data-copy-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const el = document.getElementById(btn.dataset.copyId);
        if (!el) return;
        const txt = el.innerText;
        const done = () => {
          const old = btn.textContent;
          btn.textContent = 'Скопировано!';
          setTimeout(() => { btn.textContent = old; }, 1400);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(done).catch(() => fallbackCopy(txt, done));
        } else {
          fallbackCopy(txt, done);
        }
      });
    });

    const noteEl = $('#chapterNote');
    let noteTimer = null;
    noteEl?.addEventListener('input', () => {
      $('#noteStatus').textContent = 'Сохранение…';
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        state.notes[chId] = noteEl.value;
        persist();
        $('#noteStatus').textContent = 'Сохранено ✓';
        if (state.sidebarTab === 'notes') renderSidebar();
      }, 300);
    });

    $$('[data-nav-ch]').forEach(btn => {
      btn.addEventListener('click', () => openChapter(btn.dataset.navCh));
    });

    // Scroll to target section or restored scroll
    if (targetSecId) {
      setTimeout(() => {
        const el = document.getElementById(targetSecId);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    } else {
      window.scrollTo({ top: state.lastScroll[chId] || 0 });
    }
    updateScrollState();
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    cb();
  }

  // Scroll spy & reading progress
  let scrollSaveTimer = null;
  function updateScrollState() {
    if (!currentChapterId) {
      $('#scroll-progress').style.width = '0%';
      return;
    }
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100));
    $('#scroll-progress').style.width = pct.toFixed(1) + '%';

    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = setTimeout(() => {
      state.lastScroll[currentChapterId] = Math.round(window.scrollY);
      persist();
    }, 350);

    const headings = $$('.prose h2, .prose h3');
    if (headings.length) {
      let activeId = headings[0].id;
      const offset = 110;
      for (const h of headings) {
        if (h.getBoundingClientRect().top <= offset) activeId = h.id;
      }
      $$('#tocList .toc-link').forEach(link => {
        link.classList.toggle('active', link.dataset.tocId === activeId);
      });
    }
  }
  window.addEventListener('scroll', updateScrollState, { passive: true });

  // Search
  async function openSearch() {
    $('#searchModal').classList.add('open');
    const input = $('#searchInput');
    input.focus();
    input.select();
    const list = await loadSearchScript();
    if (!input.value.trim()) {
      $('#searchResults').innerHTML = `<div class="empty-side">Индекс готов: <strong>${list.length}</strong> фрагментов по всем 529 страницам.<br>Введите запрос, например: <code>ownership</code>, <code>Mutex</code>, <code>заимствование</code>, <code>TCP</code>, <code>FledgeOS</code></div>`;
    }
  }

  function closeSearch() {
    $('#searchModal').classList.remove('open');
  }

  let searchTimer = null;
  function handleSearchInput() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const q = $('#searchInput').value.trim();
      const box = $('#searchResults');
      if (q.length < 2) {
        box.innerHTML = `<div class="empty-side">Введите минимум 2 символа для поиска по книге.</div>`;
        return;
      }
      const list = await loadSearchScript();
      const ql = q.toLowerCase();
      const words = ql.split(/\s+/).filter(Boolean);
      const hits = [];
      for (const item of list) {
        const hay = (item.chTitle + ' ' + item.secTitle + ' ' + item.text).toLowerCase();
        if (words.every(w => hay.includes(w))) {
          hits.push(item);
          if (hits.length >= 45) break;
        }
      }
      if (!hits.length) {
        box.innerHTML = `<div class="empty-side">По запросу «${escapeHtml(q)}» ничего не найдено.</div>`;
        return;
      }
      const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const hiRe = new RegExp(`(${words.map(escRe).join('|')})`, 'gi');
      box.innerHTML = hits.map(h => {
        const snip = escapeHtml(h.text).replace(hiRe, '<mark>$1</mark>');
        return `<button class="search-hit" data-hit-ch="${escapeHtml(h.ch)}" data-hit-sec="${escapeHtml(h.secId || '')}">
          <div class="search-hit-head">
            <span>${escapeHtml(h.chTitle)}${h.secTitle && h.secTitle !== h.chTitle ? ' → ' + escapeHtml(h.secTitle) : ''}</span>
            <span class="search-hit-page">с.${h.page}</span>
          </div>
          <div class="search-hit-snip">${snip}</div>
        </button>`;
      }).join('');
      box.querySelectorAll('.search-hit').forEach(btn => {
        btn.addEventListener('click', () => {
          closeSearch();
          openChapter(btn.dataset.hitCh, btn.dataset.hitSec || null);
        });
      });
    }, 140);
  }

  // Mobile Sidebar
  function toggleMobileSidebar() {
    $('#sidebar').classList.toggle('open');
    $('#sidebarScrim').classList.toggle('open');
  }
  function closeMobileSidebar() {
    $('#sidebar').classList.remove('open');
    $('#sidebarScrim').classList.remove('open');
  }

  // Export/Import backup
  function exportBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rust-in-action-progress.json';
    a.click();
    URL.revokeObjectURL(url);
    toast('Прогресс и заметки экспортированы');
  }

  // Init bindings
  function init() {
    applySettings();
    renderSidebar();
    renderHome();

    $('#brandBtn').addEventListener('click', () => { renderHome(); closeMobileSidebar(); });
    $('#searchTrigger').addEventListener('click', openSearch);
    $('#searchInput').addEventListener('input', handleSearchInput);
    $('#searchCloseBtn').addEventListener('click', closeSearch);
    $('#searchModal').addEventListener('click', (e) => { if (e.target.id === 'searchModal') closeSearch(); });

    $('#mobileMenuBtn').addEventListener('click', toggleMobileSidebar);
    $('#sidebarScrim').addEventListener('click', closeMobileSidebar);

    $('#zenBtn').addEventListener('click', () => {
      state.zen = !state.zen;
      persist();
      applySettings();
      toast(state.zen ? 'Режим фокуса включён (F — выход)' : 'Боковые панели возвращены');
    });

    const pop = $('#settingsPop');
    $('#settingsBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      pop.classList.toggle('open');
    });
    document.addEventListener('click', (e) => {
      if (!pop.contains(e.target) && e.target.id !== 'settingsBtn') pop.classList.remove('open');
    });

    $$('[data-set-theme]').forEach(b => b.addEventListener('click', () => {
      state.theme = b.dataset.setTheme; persist(); applySettings();
    }));
    $$('[data-set-font]').forEach(b => b.addEventListener('click', () => {
      state.font = b.dataset.setFont; persist(); applySettings();
    }));
    $$('[data-set-width]').forEach(b => b.addEventListener('click', () => {
      state.width = b.dataset.setWidth; persist(); applySettings();
    }));
    $('#fontDecBtn').addEventListener('click', () => {
      state.fontSize = Math.max(14, state.fontSize - 1); persist(); applySettings();
    });
    $('#fontIncBtn').addEventListener('click', () => {
      state.fontSize = Math.min(24, state.fontSize + 1); persist(); applySettings();
    });
    $('#exportBtn').addEventListener('click', exportBackup);

    $$('.stab').forEach(b => b.addEventListener('click', () => {
      state.sidebarTab = b.dataset.tab; persist(); renderSidebar();
    }));

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearch();
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        openSearch();
      } else if (e.key === 'Escape') {
        closeSearch();
        pop.classList.remove('open');
        closeMobileSidebar();
      } else if (e.key.toLowerCase() === 'f' && !typing && !e.ctrlKey && !e.metaKey) {
        state.zen = !state.zen; persist(); applySettings();
      } else if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && currentChapterId) {
        const i = manifest.chapters.findIndex(c => c.id === currentChapterId);
        const ni = e.key === 'ArrowRight' ? i + 1 : i - 1;
        if (ni >= 0 && ni < manifest.chapters.length) openChapter(manifest.chapters[ni].id);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
