/* Aspect dashboard: hash-routed single-page prototype built from the Figma file.
   Plain JS, no build step. All state lives in memory and resets on reload. */
(function () {
  'use strict';

  const D = window.ASPECT_DATA;
  const TABLE_PAGE_SIZE = 20; // per page on All runs and Evaluating skills, and the default on Video archive and Recently deleted
  const MAX_PER_PAGE = 60;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ---------------------------------------------------------------- state */

  function freshUpload() {
    return {
      step: 1, skills: [], skillQuery: '', level: '', tokens: '', prompt: '', video: null, project: null,
      complete: '', editable: '', fidelity: '', quality: '', runsAtLevel: null, uploaded: todayIso(), errors: {}, touched: {},
      runId: null, compareId: null, liked: '', change: '', suggested: false, editingPrompt: false, improved: '',
      newSkillDescs: {} // optional one-line descriptions for skills added in this upload
    };
  }

  const state = {
    runs: D.runs,
    skills: D.skills,
    authUser: null,
    authError: '',
    authLoading: false,
    overview: { range: 'Month' },
    activity: { q: '', type: 'All', date: 'Last 30 days', page: 1 },
    runsView: { q: '', skills: [], skillSearch: '', level: 'All', quality: 'Any', date: 'All time', sort: 'Newest', page: 1 },
    archive: { q: '', skills: [], skillSearch: '', level: 'All', quality: 'Any', date: 'All time', sort: 'Newest', page: 1, perPage: TABLE_PAGE_SIZE },
    deleted: { q: '', skills: [], skillSearch: '', level: 'All', quality: 'Any', date: 'All time', sort: 'Newest', page: 1, perPage: TABLE_PAGE_SIZE },
    skillsEdit: null,
    skillsView: { q: '', page: 1 },
    upload: freshUpload(),
    openMenu: null,
    confirm: null,
    route: { page: 'overview', id: null }
  };

  /* -------------------------------------------------------------- helpers */

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, s) => window.icon(n, s);

  function parseDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
  function fmtShort(iso) { const d = parseDate(iso); return MONTHS[d.getMonth()] + ' ' + d.getDate(); }
  function fmtLong(iso) { const d = parseDate(iso); return fmtShort(iso) + ', ' + d.getFullYear(); }
  function ts(run) {
    const d = parseDate(run.date);
    const m = /^(\d+):(\d+)(am|pm)$/.exec(run.time || '') || [];
    let h = Number(m[1] || 0) % 12; if (m[3] === 'pm') h += 12;
    d.setHours(h, Number(m[2] || 0));
    return d.getTime();
  }
  function overviewRuns() {
    const runs = activeRuns();
    const range = state.overview.range;
    if (range === 'All') return runs;
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (range === 'Week') start.setDate(start.getDate() - 6); // last 7 days (today and the 6 before), not the calendar week
    else if (range === 'Month') start.setDate(start.getDate() - 29); // last 30 days
    else if (range === 'Year') start.setDate(start.getDate() - 364); // last 365 days
    return runs.filter(run => ts(run) >= start.getTime() && ts(run) <= now.getTime());
  }
  function todayIso() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function nowTime(at) { const d = at || new Date(); let h = d.getHours(); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return h + ':' + String(d.getMinutes()).padStart(2, '0') + ap; }
  const skillLabel = run => run.skills.join(' + '); // stored names, for the CSV
  const skillLabelShown = run => run.skills.map(padSkillNumber).join(' + ');
  const activeRuns = () => state.runs.filter(r => !r.deleted);
  const deletedRuns = () => state.runs.filter(r => r.deleted);
  // Runs at level: how many runs share this exact skill set and level. Runs in
  // Recently deleted don't count and show "—". Call again whenever runs are
  // added, deleted, restored or removed so every row stays in step.
  function recountRunsAtLevel(runs = state.runs) {
    const keyOf = run => `${run.level}|${run.skillIds.slice().sort().join('|')}`;
    const counts = new Map();
    runs.forEach(run => { if (!run.deleted) counts.set(keyOf(run), (counts.get(keyOf(run)) || 0) + 1); });
    runs.forEach(run => { run.runsAtLevel = run.deleted ? '—' : String(counts.get(keyOf(run)) || 0); });
  }
  const findRun = id => state.runs.find(r => r.id === id);
  const skillDesc = name => (state.skills.find(s => s.name === name) || {}).desc;
  function allSkillNames() {
    const set = new Set(state.skills.map(s => s.name));
    state.runs.forEach(r => r.skills.forEach(s => set.add(s)));
    return Array.from(set);
  }
  // New skills typed in the upload flow are shown like the ones in the database:
  // "kinetic-title" or "kinetic title" becomes "Kinetic Title". Short joining words
  // stay lowercase ("Build a Storyboard Sequence"). If the name matches an existing
  // skill (ignoring case, spaces and dashes), that skill is used instead.
  const SKILL_MINOR_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with']);
  const skillKey = name => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function skillDisplayName(raw) {
    const match = allSkillNames().concat(state.upload.skills).find(n => skillKey(n) === skillKey(raw));
    if (match) return match;
    return raw.trim().split(/[\s_-]+/).filter(Boolean).map((w, i) =>
      i && SKILL_MINOR_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }


  const LEVEL_COLOR = { Single: 'blue', Combined: 'pink', Storyboard: 'orange' };
  const tag = (label, color, extra = '') => `<span class="tag tag-${color}" ${extra}>${esc(label)}</span>`;
  const levelTag = l => tag(l, LEVEL_COLOR[l] || 'grey');
  // Skills page shows a skill's leading number as three digits ("01 Mask Reveal" -> "001 Mask Reveal"); the stored name is unchanged.
  const padSkillNumber = name => String(name || '').replace(/^(\d{1,2})(?=\s)/, m => m.padStart(3, '0'));
  const passTag = v => tag(v, v === 'Pass' || v === 'Yes' ? 'green' : v === 'Fail' || v === 'No' ? 'red' : 'grey');
  const bestTag = () => tag('Best', 'green');
  // Table cells show Complete and Editable as a ✓/✗ pill in the same green/red
  // as the text tags; the word is kept as the accessible label and tooltip.
  const iconPill = (v, label) => {
    const ok = v === 'Pass' || v === 'Yes', bad = v === 'Fail' || v === 'No';
    if (!ok && !bad) return passTag(v);
    const text = label ? `${label}: ${v}` : v;
    return `<span class="tag ${ok ? 'tag-green' : 'tag-red'} tag-icon" role="img" aria-label="${text}" title="${text}">${ic(ok ? 'check' : 'x', 14)}</span>`;
  };
  const completeIcon = v => iconPill(v, 'Complete');
  // Small ⓘ after a field label; hovering or focusing it shows what the field is for.
  // text is trusted markup (one or more <span> lines); wide gives multi-line tips more room.
  const infoTip = (id, label, text, wide) => `<span class="tip-wrap info-tip"><button type="button" class="info-btn" aria-label="About ${label}" aria-describedby="${id}">${ic('info', 18)}</button><span class="tooltip${wide ? ' tooltip-wide' : ''}" role="tooltip" id="${id}">${text.startsWith('<') ? text : `<span>${text}</span>`}</span></span>`;

  function skillTagWithTip(name, uid) {
    const desc = skillDesc(name);
    const tipId = 'tip-' + uid + '-' + name.replace(/[^a-z0-9]/gi, '');
    return `<span class="tip-wrap"><span class="tag tag-grey" tabindex="0" aria-describedby="${tipId}">${esc(padSkillNumber(name))}</span>` +
      `<span class="tooltip" role="tooltip" id="${tipId}"><b>${esc(padSkillNumber(name))}</b><span>${esc(desc || 'No description yet')}</span></span></span>`;
  }

  // Archive cards: the first skill, then "+N" for the rest (hover or focus lists them), so every card stays one line tall.
  function skillTagsCapped(skills, uid) {
    if (skills.length <= 1) return skills.map(s => skillTagWithTip(s, uid)).join('');
    const rest = skills.slice(1);
    const tipId = 'tip-' + uid + '-more';
    return skillTagWithTip(skills[0], uid) +
      `<span class="tip-wrap more-wrap"><span class="tag tag-grey tag-more" tabindex="0" aria-label="${rest.length} more skill${rest.length === 1 ? '' : 's'}" aria-describedby="${tipId}">+${rest.length}</span>` +
      `<span class="tooltip" role="tooltip" id="${tipId}"><b>Also tested</b>${rest.map(n => `<span>${esc(padSkillNumber(n))}</span>`).join('')}</span></span>`;
  }

  /* --------------------------------------------------------------- toasts */

  function toast(msg, action) {
    const region = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button type="button">${esc(action.label)}</button>` : '');
    if (action) el.querySelector('button').addEventListener('click', () => { el.remove(); action.fn(); });
    region.appendChild(el);
    setTimeout(() => el.remove(), 5000);
  }

  /* -------------------------------------------------------------- players */
  // Placeholder players: there is no real video yet, so playback animates the
  // progress bar across the 6-second duration shown in the design.
  const players = new Map();
  const DURATION = 6;
  function playerState(id) { if (!players.has(id)) players.set(id, { playing: false, elapsed: 0, last: 0 }); return players.get(id); }
  const fmtTime = s => '0:' + String(Math.floor(s)).padStart(2, '0');
  function tickPlayers(t) {
    let any = false;
    players.forEach((p, id) => {
      if (!p.playing) return;
      any = true;
      p.elapsed += (t - (p.last || t)) / 1000; p.last = t;
      if (p.elapsed >= DURATION) { p.elapsed = DURATION; p.playing = false; }
      syncPlayerDom(id);
    });
    if (any) requestAnimationFrame(tickPlayers);
  }
  function syncPlayerDom(id) {
    const p = playerState(id);
    document.querySelectorAll(`[data-player="${id}"]`).forEach(el => {
      if (el.classList.contains('video')) el.classList.toggle('is-playing', p.playing);
      const bar = el.querySelector('.progress span'); if (bar) bar.style.width = (p.elapsed / DURATION * 100) + '%';
      const time = el.querySelector('.time'); if (time) time.textContent = fmtTime(p.elapsed) + ' / ' + fmtTime(DURATION);
      el.querySelectorAll('[data-action="play"]').forEach(b => {
        // Only swap the icon when play/pause changes. Replacing it every frame
        // while playing swallowed clicks, so the video couldn't be paused.
        const state = p.playing ? 'pause' : 'play';
        if (b.dataset.icon === state) return;
        b.dataset.icon = state;
        b.innerHTML = ic(state, b.classList.contains('play-btn') ? 18 : 14);
        b.classList.toggle('is-playing', p.playing);
        b.setAttribute('aria-label', p.playing ? 'Pause' : 'Play');
      });
    });
  }
  function togglePlayer(id) {
    const p = playerState(id);
    if (p.elapsed >= DURATION) p.elapsed = 0;
    p.playing = !p.playing; p.last = 0;
    // Starting playback hides the overlay right away, even with the cursor still on the frame.
    if (p.playing) document.querySelectorAll(`.video[data-player="${id}"]`).forEach(v => v.classList.remove('show-controls'));
    syncPlayerDom(id);
    if (p.playing) requestAnimationFrame(tickPlayers);
  }
  function videoBlock(id, filename, opts = {}) {
    const p = playerState(id);
    // The whole frame toggles playback; the button stays as the keyboard control.
    const bg = opts.thumb ? ` style="background-image:url('${opts.thumb}')"` : '';
    return `<div class="video ${opts.thumb ? 'has-thumb' : ''} ${p.playing ? 'is-playing' : ''} ${opts.cls || ''}" data-player="${id}" data-action="play" data-id="${id}"${bg}>
      <div class="video-overlay">
        <button type="button" class="play-btn" data-action="play" data-id="${id}" aria-label="${p.playing ? 'Pause' : 'Play'}">${ic(p.playing ? 'pause' : 'play', 18)}</button>
        ${filename ? `<span class="filename">${esc(filename)}</span>` : ''}
      </div>
    </div>`;
  }
  // A real <video> for the file chosen on the upload step, with the same
  // overlay and dark control bar as the archive preview.
  function realPlayer(v) {
    return `<div class="player-card" data-real-player>
      <div class="video real-video" data-player="real" data-action="real-play">
        <video src="${esc(v.url)}" preload="metadata" playsinline${v.thumb ? ` poster="${esc(v.thumb)}"` : ''}></video>
        <div class="video-overlay">
          <button type="button" class="play-btn" data-action="real-play" aria-label="Play">${ic('play', 18)}</button>
          <span class="filename">${esc(v.name)}</span>
        </div>
      </div>
      <div class="player-bar dark">
        <button type="button" class="bar-play" data-action="real-play" aria-label="Play">${ic('play', 14)}</button>
        <div class="progress" data-action="real-seek" role="slider" aria-label="Seek" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0"><span></span></div>
        <span class="time">0:00 / ${v.duration ? fmtDuration(v.duration) : '0:00'}</span>
      </div>
    </div>`;
  }
  // card: the player to update (pages like Comparison show more than one); defaults to the first.
  function syncRealPlayer(card = document.querySelector('[data-real-player]')) {
    if (!card) return;
    const v = card.querySelector('video');
    const playing = !v.paused && !v.ended;
    const box = card.querySelector('.real-video');
    box.classList.toggle('is-playing', playing);
    card.querySelectorAll('[data-action="real-play"]').forEach(b => {
      if (b.tagName !== 'BUTTON') return;
      const want = playing ? 'pause' : 'play';
      if (b.dataset.icon !== want) { b.dataset.icon = want; b.innerHTML = ic(want, b.classList.contains('play-btn') ? 18 : 14); }
      b.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    });
    const dur = isFinite(v.duration) ? v.duration : 0;
    const pct = dur ? (v.currentTime / dur) * 100 : 0;
    const bar = card.querySelector('.progress');
    bar.querySelector('span').style.width = pct + '%';
    bar.setAttribute('aria-valuenow', Math.round(pct));
    card.querySelector('.time').textContent = fmtDuration(v.currentTime) + ' / ' + fmtDuration(dur);
  }
  function playerBar(id, dark) {
    const p = playerState(id);
    return `<div class="player-bar ${dark ? 'dark' : ''}" data-player="${id}">
      <button type="button" class="bar-play" data-action="play" data-id="${id}" aria-label="Play">${ic(p.playing ? 'pause' : 'play', 14)}</button>
      <div class="progress" aria-hidden="true"><span style="width:${p.elapsed / DURATION * 100}%"></span></div>
      <span class="time">${fmtTime(p.elapsed)} / ${fmtTime(DURATION)}</span>
    </div>`;
  }

  /* ------------------------------------------------------- shared widgets */

  function dropdown(key, label, menuHtml, opts = {}) {
    const open = state.openMenu === key;
    return `<div class="dd-wrap">
      <button type="button" class="dropdown" data-action="toggle-menu" data-key="${key}" aria-haspopup="true" aria-expanded="${open}" id="dd-${key}">
        <span class="dd-label">${esc(label)}</span>${ic('chevD', 16)}
      </button>
      ${open ? `<div class="menu ${opts.right ? 'align-right' : ''}" role="menu" style="${opts.width ? 'min-width:' + opts.width + 'px' : ''}">${menuHtml}</div>` : ''}
    </div>`;
  }
  function singleMenu(path, options, current, keepOpen) {
    return options.map(o => `<button type="button" role="menuitemradio" aria-checked="${o === current}" class="menu-item ${o === current ? 'is-selected' : ''}" data-action="set" data-path="${path}" data-value="${esc(o)}"${keepOpen ? ' data-keep-open' : ''}>${esc(o)}</button>`).join('');
  }
  const skillFilterLabel = list => 'Skill: ' + (list.length ? list.map(padSkillNumber).join(', ') : 'All');
  function skillsMultiMenu(scope) {
    const view = state[scope];
    const q = view.skillSearch.trim().toLowerCase();
    const names = allSkillNames().filter(n => !q || n.toLowerCase().includes(q));
    return `<label class="menu-search">${ic('search', 14)}<input id="${scope}-skill-search" data-bind="${scope}.skillSearch" data-live value="${esc(view.skillSearch)}" placeholder="Search skills" autocomplete="off" aria-label="Search skills"></label>
      <div class="menu-list">${names.length ? names.map(n => {
        const on = view.skills.includes(n);
        return `<button type="button" role="menuitemcheckbox" aria-checked="${on}" class="menu-item ${on ? 'is-selected' : ''}" data-action="toggle-skill-filter" data-scope="${scope}" data-value="${esc(n)}"><span class="check">${on ? ic('check', 12) : ''}</span>${esc(padSkillNumber(n))}</button>`;
      }).join('') : '<p class="menu-empty">No matching skills</p>'}</div>
      <div class="menu-divider"></div>
      <div class="menu-footer"><span>${view.skills.length} selected</span><button type="button" class="link-btn" data-action="clear-skill-filter" data-scope="${scope}">Clear</button></div>`;
  }

  function pageList(page, pages) {
    if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1);
    if (page <= 3) return [1, 2, 3, '…', pages];
    if (page >= pages - 2) return [1, '…', pages - 2, pages - 1, pages];
    return [1, '…', page, '…', pages];
  }
  function pagination(scope, page, pages) {
    if (pages < 1) pages = 1;
    return `<nav class="pagination" aria-label="Pagination">
      <button type="button" class="page-btn" data-action="page" data-scope="${scope}" data-value="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="Previous page">${ic('chevL', 14)}</button>
      ${pageList(page, pages).map(p => p === '…'
        ? '<span class="page-btn" aria-hidden="true">…</span>'
        : `<button type="button" class="page-btn ${p > 9 ? 'wide' : ''}" data-action="page" data-scope="${scope}" data-value="${p}" ${p === page ? 'aria-current="page"' : ''}>${p}</button>`).join('')}
      <button type="button" class="page-btn" data-action="page" data-scope="${scope}" data-value="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="Next page">${ic('chevR', 14)}</button>
    </nav>`;
  }

  // Run table rows show the skill(s) under the test name (no version number).
  // href: where the run name links to (keyboard access to the run details card).
  function runRowCells(r, href) {
    return `<td><div class="skill-cell"><b title="${esc(r.file)}">${href ? `<a class="row-link-inline" href="${href}">${esc(r.file)}</a>` : esc(r.file)}</b><small title="${esc(skillLabelShown(r))}">${esc(skillLabelShown(r))}</small></div></td>
      <td>${levelTag(r.level)}</td>
      <td>${esc(r.runsAtLevel)}</td>
      <td>${completeIcon(r.complete)}</td>
      <td>${esc(r.fidelity)}</td>
      <td>${iconPill(r.editable, 'Editable')}</td>
      <td><span class="quality-cell">${esc(r.quality)}${r.best ? bestTag() : ''}</span></td>
      <td>${esc(r.tokens)}</td>
      <td class="muted">${fmtShort(r.date)}</td>`;
  }
  // One definition per benchmark field, shared by the upload form and the run table headers.
  const FIELD_TIPS = {
    Level: '<span><b>Single:</b> Testing one skill in isolation, with no storyboard.</span><span><b>Combined:</b> Testing multiple skills simultaneously, with no storyboard.</span><span><b>Storyboard:</b> Testing skills within the context of a provided storyboard.</span>',
    Complete: 'Did the run do everything the prompt asked?',
    Editable: 'Are text, timing and layers adjustable in After Effects?',
    Fidelity: 'Share of requested properties visible in the render.',
    Quality: 'Score from your local quality check.',
    'Runs at level': 'Total runs for this skill set and level.'
  };
  // Run table header cell: the column name; when the column has a definition, hovering or
  // focusing the name underlines it and shows the definition (adds no width).
  const runHeadCell = (h, scope) => FIELD_TIPS[h]
    ? `<th scope="col"><span class="tip-wrap th-tip"><span class="th-label" tabindex="0" aria-describedby="th-${scope}-${h.toLowerCase().replace(/ /g, '-')}">${h}</span><span class="tooltip${h === 'Level' ? ' tooltip-wide' : ''}" role="tooltip" id="th-${scope}-${h.toLowerCase().replace(/ /g, '-')}">${FIELD_TIPS[h].startsWith('<') ? FIELD_TIPS[h] : `<span>${FIELD_TIPS[h]}</span>`}</span></span></th>`
    : `<th scope="col">${h}</th>`;
  const RUN_HEAD = ['Test name', 'Level', 'Runs at level', 'Complete', 'Fidelity', 'Editable', 'Quality', 'Token cost', 'Uploaded'];

  /* ---------------------------------------------------------------- views */

  /* ------------------------------------------------------------- account */
  // Only the email is stored, so the name is read from it: "emily.dong@…" shows as Emily Dong.
  function accountName(email) {
    const local = String(email || '').split('@')[0].replace(/[._-]+/g, ' ').replace(/\d+/g, ' ').trim();
    return local ? local.split(/\s+/).map(w => w[0].toUpperCase() + w.slice(1)).join(' ') : 'Account';
  }
  function renderAccount() {
    const user = state.authUser;
    const box = $('#profile');
    if (!box || !user) return;
    const email = user.email || '';
    const name = accountName(email);
    box.hidden = false;
    $('#profile-name').textContent = name;
    $('#profile-email').textContent = email;
    $('#profile-menu-email').textContent = email;
    $('#profile-avatar').textContent = name.split(' ').slice(0, 2).map(w => w[0]).join('');
    $('#profile-btn').setAttribute('aria-label', `Account: ${name}, ${email}`);
  }
  function setProfileMenu(open) {
    const menu = $('#profile-menu'), btn = $('#profile-btn');
    if (!menu || !btn) return;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) $('#sign-out').focus();
  }

  /* ------------------------------------------------------------ overview */
  const RANGE_DAYS = { Day: 1, Week: 7, Month: 30, Year: 365 };
  const RANGE_PREV = { Day: 'yesterday', Week: 'previous 7 days', Month: 'previous 30 days', Year: 'previous year' };
  // The same-length window just before the selected one, for the "vs previous" change.
  function previousRangeRuns(range) {
    if (!RANGE_DAYS[range]) return null;
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    end.setDate(end.getDate() - (RANGE_DAYS[range] - 1)); // start of the current window
    const start = new Date(end); start.setDate(start.getDate() - RANGE_DAYS[range]);
    return activeRuns().filter(run => ts(run) >= start.getTime() && ts(run) < end.getTime());
  }
  // Change vs the previous window. `goodWhenUp` decides green or red: more tokens per run is worse.
  function kpiChange(now, before, { goodWhenUp = true, points = false, prevLabel }) {
    if (!Number.isFinite(now) || !Number.isFinite(before) || (!points && before === 0)) {
      return `<p class="kpi-note">No runs in the ${esc(prevLabel)}</p>`;
    }
    const diff = points ? Math.round(now - before) : Math.round((now - before) / before * 100);
    const good = diff === 0 ? null : (diff > 0) === goodWhenUp;
    const cls = good == null ? 'flat' : good ? 'good' : 'bad';
    const arrow = diff > 0 ? '↑' : diff < 0 ? '↓' : '';
    return `<div class="kpi-foot"><span class="kpi-change ${cls}">${arrow ? arrow + ' ' : ''}${Math.abs(diff)}${points ? ' pts' : '%'}</span><span class="kpi-note">vs ${esc(prevLabel)}</span></div>`;
  }
  // Buckets for the Runs and quality chart: hours for Day, days for Week and Month, months for Year and All.
  function chartBuckets(range, runs) {
    const now = new Date();
    const buckets = [];
    if (range === 'Day') {
      for (let h = 0; h < 24; h++) {
        const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h);
        buckets.push({ start: s, end: new Date(s.getTime() + 3600000), label: h === 0 ? '12am' : h < 12 ? h + 'am' : h === 12 ? '12pm' : (h - 12) + 'pm', title: s.toLocaleTimeString('en-US', { hour: 'numeric' }) });
      }
    } else if (range === 'Week' || range === 'Month') {
      const n = RANGE_DAYS[range];
      for (let i = n - 1; i >= 0; i--) {
        const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const e = new Date(s); e.setDate(e.getDate() + 1);
        const label = MONTHS[s.getMonth()] + ' ' + s.getDate();
        buckets.push({ start: s, end: e, label, title: label });
      }
    } else {
      let first = new Date(now.getFullYear(), now.getMonth() - 11, 1);
      if (range === 'All' && runs.length) {
        const earliest = new Date(Math.min(...runs.map(ts)));
        first = new Date(earliest.getFullYear(), earliest.getMonth(), 1);
      }
      for (let s = first; s <= now; s = new Date(s.getFullYear(), s.getMonth() + 1, 1)) {
        const e = new Date(s.getFullYear(), s.getMonth() + 1, 1);
        buckets.push({ start: s, end: e, label: MONTHS[s.getMonth()], title: MONTHS[s.getMonth()] + ' ' + s.getFullYear() });
      }
    }
    return buckets.map(b => {
      const inB = runs.filter(r => ts(r) >= b.start.getTime() && ts(r) < b.end.getTime());
      const q = inB.map(r => Number.parseFloat(r.quality)).filter(Number.isFinite);
      return { ...b, count: inB.length, quality: q.length ? q.reduce((a, c) => a + c, 0) / q.length : null };
    });
  }
  function runsQualityChart(range, runs) {
    const buckets = chartBuckets(range, runs);
    const n = buckets.length;
    const maxCount = Math.max(1, ...buckets.map(b => b.count));
    const step = maxCount <= 4 ? 1 : Math.ceil(maxCount / 4);
    const top = Math.ceil(maxCount / step) * step;
    const qs = buckets.map(b => b.quality).filter(v => v != null);
    const qLo = qs.length ? Math.max(0, Math.min(4, Math.floor(Math.min(...qs) - 0.3))) : 0;
    const qTicks = []; for (let v = 5; v >= qLo; v--) qTicks.push(v);
    const yQ = v => (5 - v) / (5 - qLo) * 100; // % from the top
    const x = i => (i + 0.5) / n * 100;
    const pts = buckets.map((b, i) => b.quality == null ? null : [x(i), yQ(b.quality)]).filter(Boolean);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' ');
    const labelEvery = Math.ceil(n / 6);
    const xLabels = buckets.map((b, i) => (n - 1 - i) % labelEvery === 0 ? `<span style="left:${x(i).toFixed(2)}%">${esc(b.label)}</span>` : '').join('');
    const countTicks = []; for (let v = top; v >= 0; v -= step) countTicks.push(v);
    if (!runs.length) return '<div class="rq-empty">No test runs in this time range yet.</div>';
    return `<div class="rq-chart">
        <div class="rq-axis rq-axis-left" aria-hidden="true">${qTicks.map(v => `<span style="top:${yQ(v).toFixed(2)}%">${v.toFixed(1)}</span>`).join('')}</div>
        <div class="rq-plot">
          ${qTicks.map(v => `<i class="rq-grid" style="top:${yQ(v).toFixed(2)}%"></i>`).join('')}
          ${pts.length > 1 ? `<svg class="rq-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${line}" vector-effect="non-scaling-stroke"/></svg>` : ''}
          <div class="rq-bars" role="group" aria-label="Runs and average quality for each period. Use the arrow keys to move between them.">${buckets.map((b, i) => {
            // Hover or keyboard focus shows a tooltip above the bar or the quality dot, whichever is higher.
            const h = b.count / top * 100;
            const dotTop = b.quality == null ? null : yQ(b.quality);
            const tipTop = Math.min(100 - h, dotTop == null ? 100 : dotTop);
            const runsText = `${b.count} run${b.count === 1 ? '' : 's'}`;
            const qText = b.quality == null ? 'No quality score' : b.quality.toFixed(1) + ' / 5';
            const edge = i < n * 0.15 ? ' is-left' : i >= n * 0.85 ? ' is-right' : '';
            // One Tab stop for the whole chart (the latest bar); arrow keys move between days.
            return `<div class="rq-col" tabindex="${i === n - 1 ? 0 : -1}" role="img" aria-label="${esc(b.title)}: ${runsText}${b.quality == null ? "" : ", average quality " + esc(qText)}">
              <span class="rq-bar" style="height:${h.toFixed(2)}%"></span>
              ${dotTop == null ? '' : `<i class="rq-dot" style="top:${dotTop.toFixed(2)}%"></i>`}
              <span class="rq-tip${edge}" aria-hidden="true" style="bottom:calc(${(100 - tipTop).toFixed(2)}% + 12px)"><b>${esc(b.title)}</b>
                <span class="rq-tip-row"><i class="lg-bar"></i>Runs<em>${b.count}</em></span>
                <span class="rq-tip-row"><i class="lg-line"></i>Avg quality<em>${b.quality == null ? '—' : b.quality.toFixed(1)}</em></span></span>
            </div>`;
          }).join('')}</div>
        </div>
        <div class="rq-axis rq-axis-right" aria-hidden="true">${countTicks.map(v => `<span style="top:${((top - v) / top * 100).toFixed(2)}%">${v}</span>`).join('')}</div>
        <div class="rq-xaxis" aria-hidden="true">${xLabels}</div>
      </div>`;
  }
  const RANGE_SPAN = { Day: 'by hour, today', Week: 'per day, last 7 days', Month: 'per day, last 30 days', Year: 'per month, last 12 months', All: 'per month, all time' };
  const RANGE_IN = { Day: 'today', Week: 'in the last 7 days', Month: 'in the last 30 days', Year: 'in the last year', All: 'of all time' };
  function shareBars(rows, total, colorFor, valueFor) {
    return rows.map(([label, count]) => {
      const w = total ? Math.round(count / total * 100) : 0;
      return `<div class="share-row"><span class="share-label" title="${esc(label)}">${esc(label)}</span><span class="share-track"><span style="width:${w}%${colorFor ? ';background:' + colorFor(label) : ''}"></span></span><span class="share-value">${valueFor(count, w)}</span></div>`;
    }).join('');
  }

  /* ------------------------------------------------------- recent activity */
  // Uploads, deletions and storyboards, newest first. Who did each isn't recorded yet,
  // so items say what happened without a name.
  const ACTIVITY_SHOWN = 6;
  function agoText(ms) {
    const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (mins < 1) return 'Just now';
    if (mins < 60) return mins + 'm ago';
    const hours = Math.round(mins / 60);
    if (hours < 24) return hours + 'h ago';
    const days = Math.round(hours / 24);
    return days < 7 ? days + 'd ago' : new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  function dayLabel(ms) {
    const d = new Date(ms); d.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - d) / 86400000);
    return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  }
  function activityItems() {
    const items = [];
    state.runs.forEach(r => {
      const skills = r.skills.map(padSkillNumber).join(' + ');
      if (r.uploadedMs) items.push({ kind: 'Uploads', text: r.file, ms: r.uploadedMs, icon: 'upload', href: r.deleted ? '#/deleted' : '#/runs/' + r.id,
        html: `Uploaded <b>${esc(r.file)}</b>${r.best && !r.deleted ? ' ' + tag('Best', 'green') : ''}`,
        sub: [skills, r.level, r.quality && 'Quality ' + r.quality].filter(Boolean).join(' · ') });
      if (r.deleted && r.deletedMs) items.push({ kind: 'Deletions', text: r.file, ms: r.deletedMs, icon: 'trash', href: '#/deleted',
        html: `Deleted <b>${esc(r.file)}</b>`, sub: `In Recently deleted for ${r.daysLeft} more day${r.daysLeft === 1 ? '' : 's'}` });
    });
    (window.ASPECT_STORYBOARDS.recent ? window.ASPECT_STORYBOARDS.recent() : []).forEach(sb => {
      if (sb.ms) items.push({ kind: 'Storyboards', text: sb.title, ms: sb.ms, icon: 'layers', href: '#/storyboards/' + sb.id,
        html: `Planned the storyboard <b>${esc(sb.title)}</b>`, sub: `${sb.shots} shot${sb.shots === 1 ? '' : 's'}${sb.gaps ? ` · ${sb.gaps} not covered by current skills` : ' · All covered by current skills'}` });
    });
    return items.sort((a, b) => b.ms - a.ms);
  }
  // One list, grouped under a day heading whenever the day changes.
  function activityList(items) {
    let lastDay = '';
    return `<ul class="act-list">${items.map(it => {
      const day = dayLabel(it.ms);
      const head = day !== lastDay ? `<li class="act-day" aria-hidden="true">${esc(day)}</li>` : '';
      lastDay = day;
      return `${head}<li><a class="act-item" href="${it.href}"><span class="act-icon" aria-hidden="true">${ic(it.icon, 16)}</span>
        <span class="act-text"><span class="act-title">${it.html}</span><small>${esc(it.sub)}</small></span>
        <time datetime="${new Date(it.ms).toISOString()}" title="${esc(new Date(it.ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}"><span class="visually-hidden">${esc(day)}, </span>${esc(agoText(it.ms))}</time></a></li>`;
    }).join('')}</ul>`;
  }
  function recentActivity() {
    const items = activityItems().slice(0, ACTIVITY_SHOWN);
    return `<section class="card act-card" aria-labelledby="act-title">
        <div class="act-head"><h2 class="card-title display-title" id="act-title">Recent activity</h2><span class="spacer"></span>
          ${items.length ? `<a class="link-btn" href="#/activity">View all ${ic('arrow', 14)}</a>` : ''}</div>
        <p class="chart-sub">Uploads, deletions and storyboards from the team</p>
        ${items.length ? activityList(items) : '<p class="muted act-empty">Nothing yet. Uploads and storyboards will show here.</p>'}
      </section>`;
  }

  // Recent activity page: everything, with search, type and date filters, 30 at a time.
  const ACTIVITY_PAGE = 30;
  const ACTIVITY_DAYS = { 'Last 7 days': 7, 'Last 30 days': 30, 'Last year': 365, 'All time': null };
  const activityFiltered = v => {
    const q = v.q.trim().toLowerCase(), days = ACTIVITY_DAYS[v.date];
    const since = days ? Date.now() - days * 86400000 : 0;
    return activityItems().filter(it => (v.type === 'All' || it.kind === v.type) && it.ms >= since && (!q || it.text.toLowerCase().includes(q)));
  };
  const activityFiltersOn = v => v.q || v.type !== 'All' || v.date !== 'Last 30 days';
  function viewActivity() {
    const v = state.activity;
    const all = activityFiltered(v);
    const shown = all.slice(0, v.page * ACTIVITY_PAGE);
    const empty = activityItems().length === 0;
    return `<header class="page-header"><div class="title-stack"><a class="back-link" href="#/overview">${ic('arrowL', 14)} Back</a><h1 class="page-title">Recent activity</h1></div></header>
      <div class="filters">
        <label class="search lg">${ic('search', 16)}<input id="activity-q" data-bind="activity.q" data-live value="${esc(v.q)}" placeholder="Search" aria-label="Search activity by file or storyboard name" autocomplete="off"></label>
        ${dropdown('activity-type', 'Type: ' + v.type, singleMenu('activity.type', ['All', 'Uploads', 'Deletions', 'Storyboards'], v.type))}
        ${dropdown('activity-date', 'Date: ' + v.date, singleMenu('activity.date', Object.keys(ACTIVITY_DAYS), v.date))}
        <span class="spacer"></span>
        <button type="button" class="link-btn clear-filters" data-action="clear-activity" ${activityFiltersOn(v) ? '' : 'disabled'}>${ic('x', 14)} Clear filters</button>
      </div>
      <p class="visually-hidden" role="status">${all.length} item${all.length === 1 ? '' : 's'}</p>
      <section class="card act-card" aria-label="Activity">
        ${shown.length ? activityList(shown)
          : empty ? emptyBox('No activity yet', 'Uploads, deletions and storyboards will show here.', uploadLink)
          : emptyBox('Nothing matches these filters', v.date !== 'All time' ? 'Try a longer date range, or clear the filters.' : 'Try a different search, or clear the filters.', `<button type="button" class="link-btn" data-action="clear-activity">${ic('x', 14)} Clear filters</button>`)}
        ${all.length > shown.length ? `<div class="act-more"><span class="muted">Showing ${shown.length} of ${all.length}</span><button type="button" class="btn btn-secondary btn-sm" data-action="activity-more">Show ${Math.min(ACTIVITY_PAGE, all.length - shown.length)} more</button></div>` : ''}
      </section>`;
  }

  function viewOverview() {
    const range = state.overview.range;
    const runs = overviewRuns();
    const tokenCounts = runs.map(run => toNumber(run.tokens)).filter(Number.isFinite);
    const averageTokens = tokenCounts.length
      ? formatTokenCount(tokenCounts.reduce((sum, count) => sum + count, 0) / tokenCounts.length)
      : '—';
    const completionRate = runs.length
      ? Math.round(runs.filter(run => run.complete === 'Pass').length / runs.length * 100) + '%'
      : '—';
    // Same three numbers for the window before, so each card can show its change.
    const prev = previousRangeRuns(range);
    const avgTokens = list => { const t = list.map(run => toNumber(run.tokens)).filter(Number.isFinite); return t.length ? t.reduce((a, b) => a + b, 0) / t.length : NaN; };
    const passRate = list => list.length ? list.filter(run => run.complete === 'Pass').length / list.length * 100 : NaN;
    const prevLabel = RANGE_PREV[range];
    const change = (a, b, opts) => prev ? kpiChange(a, b, { prevLabel, ...opts }) : '';
    const kpis = [
      ['Total test runs', runs.length.toLocaleString('en-US'), change(runs.length, prev && prev.length)],
      ['Avg tokens per run', averageTokens, change(avgTokens(runs), prev && avgTokens(prev), { goodWhenUp: false })],
      ['Avg completion rate', completionRate, change(passRate(runs), prev && passRate(prev), { points: true })]
    ];
    const recent = runs.slice().sort((a, b) => ts(b) - ts(a)).slice(0, 10);
    const LEVEL_COLOR = { Single: 'var(--accent-blue)', Combined: 'var(--accent-pink)', Storyboard: 'var(--accent-orange)' };
    const levelRows = ['Single', 'Combined', 'Storyboard'].map(l => [l, runs.filter(r => r.level === l).length]);
    const skillCounts = new Map();
    runs.forEach(r => r.skills.forEach(n => skillCounts.set(n, (skillCounts.get(n) || 0) + 1)));
    const topSkills = [...skillCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([n, c]) => [padSkillNumber(n), c]);
    const topMax = topSkills.length ? topSkills[0][1] : 0;
    return `<header class="page-header"><h1 class="page-title">Overview</h1></header>
      <section class="stack-12" aria-label="Summary">
        <div class="segmented" role="group" aria-label="Time range">
          ${['Day', 'Week', 'Month', 'Year', 'All'].map(r => `<button type="button" aria-pressed="${r === range}" data-action="range" data-value="${r}">${r}</button>`).join('')}
        </div>
        <div class="kpis">${kpis.map(([l, v, c]) => `<div class="card kpi"><p class="label">${l}</p><div class="value-row"><p class="value">${v}</p></div>${c}</div>`).join('')}</div>
      </section>
      <div class="overview-charts">
        <section class="card chart-card" aria-labelledby="rq-title">
          <h2 class="card-title display-title" id="rq-title">Runs and quality</h2>
          <p class="chart-sub">Runs uploaded ${RANGE_SPAN[range]}, and their average quality</p>
          <div class="chart-legend" aria-hidden="true"><span><i class="lg-bar"></i>Runs</span><span><i class="lg-line"></i>Avg quality</span></div>
          ${runsQualityChart(range, runs)}
        </section>
        <section class="card chart-card" aria-labelledby="lvl-title">
          <h2 class="card-title display-title" id="lvl-title">Runs by level</h2>
          <p class="chart-sub">Share of runs ${RANGE_IN[range]}</p>
          ${runs.length ? shareBars(levelRows, runs.length, l => LEVEL_COLOR[l], (c, w) => w + '%') : '<p class="muted">No runs yet.</p>'}
          <h2 class="card-title display-title chart-gap" id="top-title">Most tested skills</h2>
          <p class="chart-sub">Runs covering each skill</p>
          ${topSkills.length ? shareBars(topSkills, topMax, null, c => c) : '<p class="muted">No runs yet.</p>'}
        </section>
      </div>
      ${recentActivity()}
      <section class="card table-card" aria-labelledby="recent-title">
        <div class="table-card-header"><h2 class="card-title display-title" id="recent-title">Most recent runs</h2><span class="spacer"></span>
          <a class="link-btn" href="#/runs">View all runs ${ic('arrow', 14)}</a></div>
        <div class="table-scroll"><table class="table table-runs">
          <thead><tr>${RUN_HEAD.map(h => runHeadCell(h, 'ov')).join('')}</tr></thead>
          <tbody>${recent.length ? recent.map(r => `<tr class="clickable ${r.id === state.route.id ? 'is-selected' : ''}" data-action="open-run" data-id="${r.id}">${runRowCells(r, '#/overview/' + r.id)}</tr>`).join('') : activeRuns().length ? emptyRow(9, 'No test runs in this time range', 'Pick a longer range above to see earlier runs.') : emptyRow(9, 'No test runs yet', 'Upload your first run to start tracking quality.', uploadLink)}</tbody>
        </table></div>
      </section>`;
  }

  // Shared by All runs and Video archive: name search + Skill, Level, Quality and Date filters.
  function applyRunFilters(list, v) {
    const q = v.q.trim().toLowerCase();
    const ref = Math.max(...state.runs.map(ts));
    const days = { 'Last 7 days': 7, 'Last 30 days': 30 }[v.date];
    const out = list.filter(r =>
      (!q || r.file.toLowerCase().includes(q)) &&
      (!v.skills.length || r.skills.some(s => v.skills.includes(s))) &&
      (v.level === 'All' || r.level === v.level) &&
      (v.quality === 'Any' || (v.quality === 'Best only' ? r.best : v.quality === 'Passed completion' ? r.complete === 'Pass' : r.complete === 'Fail')) &&
      (!days || ref - ts(r) <= days * 864e5));
    return out.sort(v.sort === 'Oldest' ? (a, b) => ts(a) - ts(b) : (a, b) => ts(b) - ts(a));
  }
  function filteredRuns() { return applyRunFilters(activeRuns(), state.runsView); }

  // The same four filter menus on All runs and Video archive.
  function runFilterMenus(scope, prefix) {
    const v = state[scope];
    return `${dropdown(prefix + '-skill', skillFilterLabel(v.skills), skillsMultiMenu(scope), { width: 206 })}
        ${dropdown(prefix + '-level', 'Level: ' + v.level, singleMenu(scope + '.level', ['All'].concat(D.levels), v.level))}
        ${dropdown(prefix + '-quality', 'Quality: ' + v.quality, singleMenu(scope + '.quality', ['Any', 'Best only', 'Passed completion', 'Failed completion'], v.quality))}
        ${dropdown(prefix + '-date', 'Date: ' + v.date + ' · ' + v.sort,
          `<p class="menu-label" id="${prefix}-date-range-label">Range</p><div role="group" aria-labelledby="${prefix}-date-range-label">${singleMenu(scope + '.date', ['All time', 'Last 7 days', 'Last 30 days'], v.date, true)}</div>
           <div class="menu-divider"></div>
           <p class="menu-label" id="${prefix}-date-order-label">Order</p><div role="group" aria-labelledby="${prefix}-date-order-label">${singleMenu(scope + '.sort', ['Newest', 'Oldest'], v.sort, true)}</div>`, { width: 180 })}`;
  }

  function viewRuns() {
    const v = state.runsView;
    const list = filteredRuns();
    const pages = Math.max(1, Math.ceil(list.length / TABLE_PAGE_SIZE));
    if (v.page > pages) v.page = pages;
    const start = (v.page - 1) * TABLE_PAGE_SIZE;
    const rows = list.slice(start, start + TABLE_PAGE_SIZE);
    const id = state.route.id;
    return `<header class="page-header">
        <div class="title-stack"><a class="back-link" href="#/overview">${ic('arrowL', 14)} Back</a><h1 class="page-title">All runs</h1></div>
        <span class="spacer"></span>
        <button type="button" class="btn btn-secondary" data-action="export-csv">${ic('download', 14)} Export CSV</button>
      </header>
      <div class="filters">
        <label class="search lg">${ic('search', 16)}<input id="runs-q" data-bind="runsView.q" data-live value="${esc(v.q)}" placeholder="Search by name" aria-label="Search runs by name" autocomplete="off"></label>
        ${runFilterMenus('runsView', 'runs')}
        <span class="spacer"></span>
        ${clearFiltersBtn('runsView', v)}
      </div>
      <section class="card table-card" aria-label="Runs">
        <div class="table-scroll"><table class="table table-runs">
          <thead><tr>${RUN_HEAD.map(h => runHeadCell(h, 'runs')).join('')}</tr></thead>
          <tbody>${rows.length ? rows.map(r => `<tr class="clickable ${r.id === id ? 'is-selected' : ''}" data-action="open-run" data-id="${r.id}">${runRowCells(r, '#/runs/' + r.id)}</tr>`).join('')
            : activeRuns().length ? emptyRow(9, 'No runs match these filters', 'Try another skill, level or date range.', clearLink('runsView'))
            : emptyRow(9, 'No test runs yet', 'Runs you upload show here with their scores.', uploadLink)}</tbody>
        </table></div>
        ${!list.length ? '' : `<div class="table-footer"><span class="count">Showing ${list.length ? start + 1 : 0}–${start + rows.length} of ${list.length} run${list.length === 1 ? '' : 's'}</span><span class="spacer"></span>${pagination('runsView', v.page, pages)}</div>`}
      </section>`;
  }

  function archiveFiltered(scope) {
    return applyRunFilters(scope === 'deleted' ? deletedRuns() : activeRuns(), state[scope]);
  }
  const filtersActive = v => v.q || v.skills.length || v.level !== 'All' || (v.quality && v.quality !== 'Any') || (v.date && v.date !== 'All time') || (v.sort && v.sort !== 'Newest');
  // Always shown on the right of the filter row; disabled until a filter or search is set.
  // Empty states: one for "nothing yet" (with the next step) and one for "nothing matches" (with Clear filters).
  const uploadLink = `<a class="link-btn" href="#/upload">${ic('upload', 14)} Upload a test run</a>`;
  const emptyBox = (title, text, action) => `<div class="empty"><b>${title}</b>${text}${action ? `<span class="empty-action">${action}</span>` : ''}</div>`;
  const emptyRow = (cols, title, text, action) => `<tr><td colspan="${cols}" class="empty-cell">${emptyBox(title, text, action)}</td></tr>`;
  const clearLink = scope => `<button type="button" class="link-btn" data-action="clear-filters" data-scope="${scope}">${ic('x', 14)} Clear filters</button>`;
  const clearFiltersBtn = (scope, v) => `<button type="button" class="link-btn clear-filters" data-action="clear-filters" data-scope="${scope}" ${filtersActive(v) ? '' : 'disabled'}>${ic('x', 14)} Clear filters</button>`;

  // Archive thumbnails: a still from 3 seconds in, so the card shows what the run is about
  // rather than a blank first frame. A frame this browser saved before shows straight away;
  // otherwise the video loads (once the card is near the screen) and seeks to 3 seconds.
  const midThumb = r => {
    const saved = r.storageKey && thumbUrls.get(r.storageKey);
    if (saved) return `<img class="vcard-still is-ready" src="${saved}" alt="" aria-hidden="true">`;
    return r.videoUrl ? `<video class="vcard-still" data-src="${esc(r.videoUrl)}" data-thumb-key="${esc(r.storageKey || '')}" crossorigin="anonymous" preload="metadata" muted playsinline tabindex="-1" aria-hidden="true"></video>` : '';
  };

  /* ------------------------------------------------- saved thumbnails (this browser only) */
  // The 3-second frame of each run, kept as a small JPEG in IndexedDB under the video's storage
  // key, so later visits don't need to load any video for the archive grid.
  const THUMB_TAG = '3s|';
  const thumbUrls = new Map(); // storage key -> object URL of the saved frame
  let thumbDbPromise = null;
  function thumbDb() {
    if (!thumbDbPromise) thumbDbPromise = new Promise(resolve => {
      try {
        const req = indexedDB.open('aspect-thumbs', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('thumbs');
        req.onsuccess = () => resolve(req.result);
        req.onerror = req.onblocked = () => resolve(null);
      } catch (e) { resolve(null); }
    });
    return thumbDbPromise;
  }
  async function loadThumbCache(keys) {
    const db = await thumbDb(); if (!db) return;
    const want = new Set(keys.filter(k => !thumbUrls.has(k)).map(k => THUMB_TAG + k));
    if (!want.size) return;
    await new Promise(resolve => {
      try {
        const cur = db.transaction('thumbs').objectStore('thumbs').openCursor();
        cur.onsuccess = () => {
          const c = cur.result; if (!c) return resolve();
          if (want.has(c.key) && c.value instanceof Blob) thumbUrls.set(c.key.slice(THUMB_TAG.length), URL.createObjectURL(c.value));
          c.continue();
        };
        cur.onerror = () => resolve();
      } catch (e) { resolve(); }
    });
  }
  function saveThumb(v) {
    const key = v.dataset.thumbKey;
    if (!key || thumbUrls.has(key) || !v.videoWidth) return;
    try {
      const w = Math.min(640, v.videoWidth), h = Math.round(w * v.videoHeight / v.videoWidth);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(v, 0, 0, w, h);
      c.toBlob(async blob => {
        if (!blob) return;
        thumbUrls.set(key, URL.createObjectURL(blob));
        const db = await thumbDb();
        if (db) try { db.transaction('thumbs', 'readwrite').objectStore('thumbs').put(blob, THUMB_TAG + key); } catch (e) { /* storage full or blocked: just not saved */ }
      }, 'image/jpeg', 0.82);
    } catch (e) { /* the video's pixels can't be read; the live still keeps working */ }
  }
  // Start loading a card's video only when it's on or near the screen, top cards first.
  const stillObserver = 'IntersectionObserver' in window ? new IntersectionObserver(entries => entries.forEach(e => {
    if (!e.isIntersecting) return;
    stillObserver.unobserve(e.target);
    e.target.src = e.target.dataset.src;
  }), { rootMargin: '300px 0px' }) : null;

  function archiveCard(r) {
    return `<article class="vcard has-hover">
      <div class="vcard-thumb">${midThumb(r)}
        <span class="tl">${levelTag(r.level)}</span>${r.best ? `<span class="tr">${bestTag()}</span>` : ''}
        <span class="duration">${r.duration}</span>
      </div>
      <div class="vcard-body">
        <div class="vcard-title-row"><h2 class="vcard-title">${esc(r.file)}</h2><span class="vcard-date">${fmtShort(r.date)}</span></div>
        <div class="tag-row is-capped">${skillTagsCapped(r.skills, r.id)}</div>
      </div>
      <a class="vcard-open" href="#/archive/${r.id}" aria-label="View details for ${esc(r.file)}"></a>
      <div class="vcard-hover" aria-hidden="true"><span>View details</span></div>
    </article>`;
  }

  function viewArchive() {
    const v = state.archive;
    const list = archiveFiltered('archive');
    const per = v.perPage;
    const pages = Math.max(1, Math.ceil(list.length / per));
    if (v.page > pages) v.page = pages;
    const start = (v.page - 1) * per;
    const items = list.slice(start, start + per);
    return `<header class="page-header"><h1 class="page-title">Archive</h1><span class="spacer"></span>
        <a class="ghost-btn" href="#/deleted">${ic('trash', 16)} View recently deleted</a>
      </header>
      <div class="filters">
        <label class="search lg">${ic('search', 16)}<input id="archive-q" data-bind="archive.q" data-live value="${esc(v.q)}" placeholder="Search by name" aria-label="Search videos by name" autocomplete="off"></label>
        ${runFilterMenus('archive', 'archive')}
        <span class="spacer"></span>
        ${clearFiltersBtn('archive', v)}
      </div>
      ${items.length ? `<section class="video-grid" aria-label="Videos">${items.map(archiveCard).join('')}</section>`
        : !activeRuns().length ? emptyBox('No videos yet', 'Every test run you upload is kept here with its video.', uploadLink)
        : emptyBox(v.q.trim() ? `No videos named “${esc(v.q.trim())}”` : 'No videos match these filters', v.q.trim() ? 'Check the spelling, or search part of the file name.' : 'Try another skill, level or date range.', clearLink('archive'))}
      ${videoGridFooter('archive', list.length, start, items.length, pages)}`;
  }

  // Under the Video archive and Recently deleted grids: count, Per page and page buttons.
  function videoGridFooter(scope, total, start, shown, pages) {
    const v = state[scope];
    if (!total) return ''; // the empty state says it all
    return `<div class="table-footer" style="border:0;padding:0">
        <span class="count">Showing ${total ? start + 1 : 0}–${start + shown} of ${total} video${total === 1 ? '' : 's'}</span><span class="spacer"></span>
        <label class="per-page" for="${scope}-per-page">Per page <input class="per-page-input" id="${scope}-per-page" data-scope="${scope}" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" autocomplete="off" value="${v.perPage}" role="spinbutton" aria-valuemin="1" aria-valuemax="${MAX_PER_PAGE}" aria-valuenow="${v.perPage}" aria-label="Videos per page" title="Type 1–${MAX_PER_PAGE}, or use the arrow keys"></label>
        ${pagination(scope, v.page, pages)}
      </div>`;
  }

  function viewDeleted() {
    const v = state.deleted;
    const list = archiveFiltered('deleted');
    const total = deletedRuns().length;
    const per = v.perPage;
    const pages = Math.max(1, Math.ceil(list.length / per));
    if (v.page > pages) v.page = pages;
    const start = (v.page - 1) * per;
    const items = list.slice(start, start + per);
    return `<header class="page-header">
        <div class="title-stack"><a class="back-link" href="#/archive">${ic('arrowL', 14)} Back</a><h1 class="page-title">Recently deleted</h1></div>
        <span class="spacer"></span>
        <button type="button" class="btn btn-danger-outline" data-action="delete-all" ${total ? '' : 'disabled'}>${ic('trash', 16)} Delete all</button>
      </header>
      <div class="filters">
        <label class="search lg">${ic('search', 16)}<input id="deleted-q" data-bind="deleted.q" data-live value="${esc(v.q)}" placeholder="Search by name" aria-label="Search deleted videos by name" autocomplete="off"></label>
        ${runFilterMenus('deleted', 'deleted')}
        <span class="spacer"></span>
        ${clearFiltersBtn('deleted', v)}
      </div>
      <div class="alert" role="note">${ic('info', 16)} Deleted videos stay here for 30 days, then they're removed permanently. Restore a video to move it back to the archive with its benchmark results.</div>
      ${items.length ? `<section class="video-grid" aria-label="Deleted videos">${items.map(r => `<article class="vcard is-deleted">
          <div class="vcard-thumb">${midThumb(r)}<span class="tl">${levelTag(r.level)}</span><span class="duration">${r.duration}</span></div>
          <div class="vcard-body">
            <div class="vcard-title-row"><h2 class="vcard-title">${esc(r.file)}</h2><span class="days-left ${r.daysLeft <= 3 ? 'urgent' : ''}">${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} left</span></div>
            <div class="tag-row is-capped">${skillTagsCapped(r.skills, r.id)}</div>
            <div class="deleted-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-action="restore" data-id="${r.id}">${ic('restore', 14)} Restore</button>
              <button type="button" class="link-danger" data-action="delete-forever" data-id="${r.id}">Delete forever</button>
            </div>
          </div></article>`).join('')}</section>`
        : total ? emptyBox('No deleted videos match these filters', 'Try another skill, level or date range.', clearLink('deleted'))
        : emptyBox('Nothing here', 'Videos you delete from the archive stay here for 30 days, so you can restore them.', `<a class="link-btn" href="#/archive">${ic('arrowL', 14)} Back to Archive</a>`)}
      ${videoGridFooter('deleted', list.length, start, items.length, pages)}`;
  }

  function viewSkills() {
    const editing = !!state.skillsEdit;
    const head = editing
      ? ['Skill', 'Tier', 'Tests covering', 'Levels covered', 'Best quality', 'Avg cost / run', 'Last run']
      : ['Skill', 'Tests covering', 'Levels covered', 'Best quality', 'Avg cost / run', 'Last run'];
    let body, total, start = 0, onPage = 0, pages = 1;
    const sv = state.skillsView;
    // 20 skills per page; returns the slice for the current page.
    const paginate = list => {
      total = list.length;
      pages = Math.max(1, Math.ceil(total / TABLE_PAGE_SIZE));
      if (sv.page > pages) sv.page = pages;
      start = (sv.page - 1) * TABLE_PAGE_SIZE;
      const page = list.slice(start, start + TABLE_PAGE_SIZE);
      onPage = page.length;
      return page;
    };
    const sq = state.skillsView.q.trim().toLowerCase();
    const noMatch = cols => `<tr><td colspan="${cols}" class="empty-row">No skills match “${esc(state.skillsView.q.trim())}”. <button type="button" class="link-btn" data-action="clear-skills-search">Clear search</button></td></tr>`;
    if (!editing) {
      const shown = state.skills.filter(s => !sq || s.name.toLowerCase().includes(sq) || (s.desc || '').toLowerCase().includes(sq));
      body = shown.length ? paginate(shown).map(s => `<tr>
        <td><div class="skill-cell"><b>${esc(padSkillNumber(s.name))}</b><span class="desc">${esc(s.desc || '')}</span></div></td>
        <td>${esc(s.tests)}</td><td><div class="tag-row">${s.levels.map(levelTag).join('') || '<span class="muted">—</span>'}</div></td>
        <td>${esc(s.best)}</td><td>${esc(s.cost)}</td><td class="muted">${esc(s.last)}</td></tr>`).join('')
        : (paginate(shown), state.skills.length ? noMatch(6) : emptyRow(6, 'No skills yet', 'Skills are added when you upload a test run that uses them.', uploadLink));
    } else {
      // The search filters the editable rows too (by current or original name, or description).
      // Rows it hides keep their edits and are still saved; new rows always stay in view.
      const matches = row => !sq || !row.skill || [row.name, row.orig, row.desc].some(x => (x || '').toLowerCase().includes(sq));
      // Existing skills are paged 20 at a time; rows added with "Add skill" always stay in view.
      const onThisPage = new Set(paginate(state.skillsEdit.rows.map((row, i) => i).filter(i => state.skillsEdit.rows[i].skill && matches(state.skillsEdit.rows[i]))));
      body = state.skillsEdit.rows.map((row, i) => {
        if (row.skill && !onThisPage.has(i)) return '';
        if (!matches(row)) return '';
        if (row.removed) {
          return `<tr class="is-removed"><td><span class="struck">${esc(padSkillNumber(row.orig))}</span></td><td>${esc(row.skillType)}</td><td>${esc(row.skill.tests)}</td>
            <td><div class="tag-row">${row.skill.levels.map(levelTag).join('') || '<span class="muted">—</span>'}</div></td><td>${esc(row.skill.best)}</td><td>${esc(row.skill.cost)}</td><td>${esc(row.skill.last)}</td>
            <td style="text-align:right"><button type="button" class="link-btn" data-action="undo-remove" data-index="${i}">Undo</button></td></tr>`;
        }
        const s = row.skill;
        return `<tr>
          <td><div class="skill-edit"><input class="name-input" id="skill-name-${i}" data-bind-skill="${i}" value="${esc(row.name)}" aria-label="Skill name" placeholder="New skill name" autocomplete="off">
            <textarea class="desc-input" id="skill-desc-${i}" data-bind-skill-desc="${i}" rows="3" aria-label="Short description for ${esc(row.name || 'new skill')}" placeholder="Short description" maxlength="160">${esc(row.desc || '')}</textarea></div></td>
          <td><select class="input" data-skill-type="${i}" aria-label="Tier for ${esc(row.name || 'new skill')}">${['Pipeline', 'Technique', 'Workflow'].map(type => `<option value="${type}" ${row.skillType === type ? 'selected' : ''}>${type}</option>`).join('')}</select></td>
          <td>${s ? esc(s.tests) : '<span class="muted">—</span>'}</td>
          <td>${s ? `<div class="tag-row">${s.levels.map(levelTag).join('') || '<span class="muted">—</span>'}</div>` : '<span class="muted">—</span>'}</td>
          <td>${s ? esc(s.best) : '<span class="muted">—</span>'}</td><td>${s ? esc(s.cost) : '<span class="muted">—</span>'}</td>
          <td class="muted">${s ? esc(s.last) : '—'}</td>
          <td style="text-align:right"><button type="button" class="icon-btn" data-action="remove-skill" data-index="${i}" aria-label="Remove ${esc(row.name || 'new skill')}">${ic('trash', 16)}</button></td></tr>`;
      }).join('') || (sq ? noMatch(head.length + 1) : '');
    }
    return `<header class="page-header"><h1 class="page-title">Skills</h1></header>
      <div class="filters">
        <label class="search lg">${ic('search', 16)}<input id="skills-q" data-bind="skillsView.q" data-live value="${esc(state.skillsView.q)}" placeholder="Search skills" aria-label="Search skills by name or description" autocomplete="off"></label>
        ${editing
          ? `<button type="button" class="btn btn-secondary" data-action="cancel-edit" ${state.skillsSaving ? 'disabled' : ''}>Cancel</button><button type="button" class="btn btn-primary" data-action="save-skills" ${state.skillsSaving ? 'disabled' : ''}>${state.skillsSaving ? 'Saving…' : 'Save changes'}</button>`
          : `<button type="button" class="btn btn-secondary" data-action="edit-skills">${ic('pencil', 14)}<span class="btn-label">Edit skills</span></button>`}
      </div>
      ${editing ? `<div class="alert" role="note">${ic('info', 16)} Removing a skill moves every test run tagged only with that skill to Recently deleted. Runs that also include other skills stay in the archive.</div>` : ''}
      <section class="card table-card" aria-label="Skills">
        <div class="table-scroll"><table class="table skills-table ${editing ? '' : 'with-desc'}">
          <thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}${editing ? '<th><span class="visually-hidden">Remove</span></th>' : ''}</tr></thead>
          <tbody>${editing ? `<tr class="add-skill-row"><td colspan="${head.length + 1}"><button type="button" class="link-btn" data-action="add-skill" ${state.skillsSaving ? 'disabled' : ''}>${ic('plus', 14)} Add skill</button></td></tr>` : ''}${body}</tbody></table></div>
        ${!total ? '' : `<div class="table-footer"><span class="count">Showing ${total ? start + 1 : 0}–${start + onPage} of ${total} skill${total === 1 ? '' : 's'}</span><span class="spacer"></span>${pagination('skillsView', sv.page, pages)}</div>`}
      </section>`;
  }

  /* ---------------------------------------------------------- upload flow */
  // Steps: 1 Enter run, 2 Feedback, 3 Review & upload, 4 Comparison.
  // Nothing is saved until "Upload run" on step 3, which saves the run with its
  // feedback in one go. Comparison (pick Best) only appears when that skill and
  // level already has a run to compare against; otherwise the upload finishes there.

  const STEPS = ['Enter run', 'Feedback', 'Review & upload', 'Comparison'];
  function stepper(step) {
    return `<ol class="stepper" aria-label="Upload progress" style="list-style:none;margin:0;padding:0">${STEPS.map((label, i) => {
      const n = i + 1;
      const cls = n < step ? 'is-done' : n === step ? 'is-current' : '';
      const dot = n < step ? ic('check', 14) : n;
      const inner = `<span class="step-dot">${dot}</span><span class="step-label">${label}</span>`;
      return (i ? `<li aria-hidden="true" style="display:contents"><span class="step-line ${n <= step ? 'is-done' : ''}"></span></li>` : '') +
        `<li style="display:contents">${n < step && step <= 3 // before the upload you can go back to any earlier step
          ? `<button type="button" class="step ${cls}" data-action="up-goto" data-value="${n}" aria-label="Back to step ${n}: ${label}">${inner}</button>`
          : `<span class="step ${cls}" ${n === step ? 'aria-current="step"' : ''}>${inner}</span>`}</li>`;
    }).join('')}</ol>`;
  }
  function uploadHeader(title) {
    return `<header class="page-header"><h1 class="page-title">${title}</h1><span class="spacer"></span>
      <div class="header-actions" style="width:auto">${stepper(state.upload.step)}<span class="v-divider"></span>
        <button type="button" class="btn btn-secondary btn-sm btn-muted" data-action="up-cancel" ${state.upload.saving ? 'disabled title="The run is uploading. Cancel is available again if it fails."' : ''}>${ic('x', 14)} Cancel</button></div></header>`;
  }
  const fmtDuration = sec => Math.floor(sec / 60) + ':' + String(Math.round(sec % 60)).padStart(2, '0');
  const fmtBytes = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
  const toNumber = v => { const s = String(v).replace(/[^\d.]/g, ''); return s === '' ? NaN : Number(s); };
  function formatTokenCount(n) {
    if (!Number.isFinite(n)) return '—';
    return n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'K' : Math.round(n).toLocaleString('en-US');
  }
  function tokensLabel(u) {
    const n = toNumber(u.tokens);
    return formatTokenCount(n);
  }
  const fidelityValue = u => toNumber(u.fidelity);
  const qualityValue = u => toNumber(u.quality);
  function buildSuggestedPrompt(u) {
    const sections = [];
    if (u.prompt.trim()) sections.push(u.prompt.trim());
    const feedback = [];
    if (u.liked.trim()) feedback.push(`Preserve: ${u.liked.trim()}`);
    if (u.change.trim()) feedback.push(`Change: ${u.change.trim()}`);
    sections.push(`Revise the next version using this feedback:\n${feedback.map(item => `- ${item}`).join('\n')}`);
    return sections.join('\n\n');
  }
  function uploadVideoName(u) { return u.video ? u.video.name : 'test_run.mp4'; }
  function videoExtension(file) {
    const name = String(file && file.name || '').toLowerCase();
    return name.endsWith('.mov') ? 'mov' : name.endsWith('.mp4') ? 'mp4' : null;
  }
  function videoContentType(file) { return videoExtension(file) === 'mov' ? 'video/quicktime' : 'video/mp4'; }
  // Count of runs for this exact skill set and level, including the one being uploaded.
  function runsAtLevel(u) {
    if (!u.skills.length) return '—';
    const key = u.skills.slice().sort().join('|');
    return String(activeRuns().filter(r => r.level === u.level && r.skills.slice().sort().join('|') === key).length + 1);
  }
  // What gets saved: the user's entry, or the automatic value when left blank.
  // runsAtLevel is null until the user edits the prefilled count.
  const runsAtLevelEdited = u => u.runsAtLevel !== null && u.runsAtLevel.trim() !== runsAtLevel(u);
  const runsAtLevelValue = u => u.runsAtLevel !== null ? u.runsAtLevel.trim() : runsAtLevel(u);
  const uploadedLabel = u => u.uploaded === todayIso() ? 'Today' : fmtLong(u.uploaded);
  const uploadedText = u => /^\d{4}-\d{2}-\d{2}$/.test(u.uploaded) ? fmtLong(u.uploaded) : 'Pick a date';
  function nextVersion(u) {
    const key = u.skills.slice().sort().join('|');
    const vs = state.runs.filter(r => r.skills.slice().sort().join('|') === key).map(r => r.version);
    return vs.length ? Math.max(...vs) + 1 : 1;
  }
  function validateUpload(u) {
    const errors = {};
    if (!u.skills.length) errors.skills = 'Pick at least one skill this run tests.';
    if (!u.video) errors.video = 'Choose an MP4 or MOV output for this test run.';
    if (!u.complete) errors.complete = 'Pick Pass or Fail.';
    if (!u.editable) errors.editable = 'Pick Yes or No.';
    const f = fidelityValue(u);
    if (isNaN(f)) errors.fidelity = 'Enter the fidelity score from local testing.';
    else if (f < 0 || f > 100) errors.fidelity = 'Fidelity is a percentage from 0 to 100.';
    const q = qualityValue(u);
    if (isNaN(q)) errors.quality = 'Enter the quality score from local testing.';
    else if (q < 0 || q > 5) errors.quality = 'Quality is a score from 0 to 5.';
    return errors;
  }

  // Auto-filled fields (Level, Runs at level, Date uploaded) never show errors: if one
  // is left blank or invalid, it quietly goes back to its automatic value on Review run.
  function resetAutoFields(u) {
    if (!u.level) { u.touched.level = false; syncLevel(u); }
    if (u.runsAtLevel !== null && !/^[1-9]\d*$/.test(u.runsAtLevel.trim())) u.runsAtLevel = null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(u.uploaded) || u.uploaded > todayIso()) u.uploaded = todayIso();
  }

  // Until someone picks a Level themselves, it follows the skills: one skill is
  // Single, two or more is Combined (Storyboard is only ever picked by hand).
  function syncLevel(u) {
    if (u.touched.level) return;
    u.level = !u.skills.length ? '' : u.skills.length === 1 ? 'Single' : 'Combined';
  }

  // Errors only appear after Review run; each one clears as soon as its field is filled.
  function clearFixedErrors(u) {
    if (!u.errors) return;
    if (u.skills.length) delete u.errors.skills;
    if (u.video) delete u.errors.video;
  }

  function viewUpload() {
    const u = state.upload;
    syncLevel(u);
    clearFixedErrors(u);
    return [null, uploadEnter, uploadFeedback, uploadReview, uploadCompare][u.step](u);
  }

  function segmented(label, id, action, options, current) {
    return `<div class="choice-group" role="radiogroup" aria-labelledby="${id}">
      ${options.map(o => `<button type="button" role="radio" aria-checked="${current === o}" data-action="${action}" data-value="${o}">${o}</button>`).join('')}
    </div>`;
  }
  const fieldError = msg => msg ? `<p class="field-error" role="alert">${esc(msg)}</p>` : '';

  // "What gets recorded": each column shows the value entered so far, or
  // "Awaiting response" until there is one. Level, Complete and Editable start
  // empty (Level fills in from the skills picked). Rows are grouped
  // to match the form: Run details first, then Benchmark results.
  function recordedList(u) {
    const inRange = (v, max) => !isNaN(v) && v >= 0 && v <= max;
    const f = fidelityValue(u), q = qualityValue(u), tok = toNumber(u.tokens);
    const groups = [
      [
        ['Skill(s)', u.skills.length ? u.skills.map(padSkillNumber) : ''], // one line per skill
        ['Level', u.level],
        ['Token cost', Number.isNaN(tok) ? '' : tok.toLocaleString('en-US') + ' tokens'],
        ['Prompt', u.prompt.trim() ? 'Uploaded' : ''],
        ['Video', u.video ? 'Uploaded' : ''],
        ['AE project', u.project ? 'Uploaded' : '']
      ],
      [
        ['Complete', u.complete],
        ['Editable', u.editable],
        ['Fidelity', inRange(f, 100) ? f + '%' : ''],
        ['Quality', inRange(q, 5) ? q + ' / 5' : ''],
        ['Runs at level', null],
        ['Date uploaded', null]
      ]
    ];
    const row = ([k, val]) => {
      if (Array.isArray(val)) return `<div><dt>${k}</dt><dd class="is-complete is-lines">${val.map(v => `<span title="${esc(v)}">${esc(v)}</span>`).join('')}</dd></div>`;
      const [text, cls] = val === null ? ['Auto-filled', 'muted'] : val ? [val, 'is-complete'] : ['Awaiting response', 'muted'];
      return `<div><dt>${k}</dt><dd class="${cls}" title="${esc(text)}">${esc(text)}</dd></div>`;
    };
    return groups.map(g => `<dl class="recorded-group">${g.map(row).join('')}</dl>`).join('');
  }
  function refreshRecorded() {
    const el = document.getElementById('recorded-list');
    if (el) el.innerHTML = recordedList(state.upload);
  }

  function uploadEnter(u) {
    const err = u.errors || {};
    const open = state.openMenu === 'up-skills';
    const q = u.skillQuery.trim();
    const names = state.skills.map(s => s.name).concat(u.skills.filter(n => !state.skills.some(s => s.name === n)));
    const shown = names.filter(n => !q || n.toLowerCase().includes(q.toLowerCase()));
    const canAdd = q && !names.some(n => skillKey(n) === skillKey(q));
    const newSkills = u.skills.filter(n => !state.skills.some(s => s.name === n));
    const menu = `<div class="menu ms-menu" role="listbox" aria-multiselectable="true" aria-label="Skills">
      <div class="menu-list">${shown.map(n => {
        const on = u.skills.includes(n);
        return `<button type="button" role="option" aria-selected="${on}" class="menu-item lg ${on ? 'is-selected' : ''}" data-action="up-toggle-skill" data-value="${esc(n)}"><span class="check">${on ? ic('check', 12) : ''}</span>${esc(padSkillNumber(n))}</button>`;
      }).join('') || '<p class="menu-empty">No matching skills</p>'}</div>
      <div class="menu-divider"></div>
      <button type="button" class="menu-item lg link-btn" style="font-size:15px" data-action="up-add-skill">${ic('plus', 14)} ${canAdd ? `Add “${esc(skillDisplayName(q))}”` : 'Add new skill'}</button></div>`;
    const vid = u.video;
    const videoField = vid
      ? `<div class="video-file" id="dropzone">
          <div class="vf-thumb">${vid.thumb
            ? `<img src="${vid.thumb}" alt="First frame of ${esc(vid.name)}">`
            : `<span class="vf-placeholder">${vid.loading ? 'Loading preview…' : ic('play', 18)}</span>`}
            ${vid.duration ? `<span class="duration">${fmtDuration(vid.duration)}</span>` : ''}</div>
          <div class="vf-meta"><p class="vf-name">${esc(vid.name)}</p><p class="vf-sub">${fmtBytes(vid.size)}${vid.duration ? ' · ' + fmtDuration(vid.duration) : ''}</p></div>
          <span class="spacer"></span>
          <button type="button" class="btn btn-secondary btn-sm" data-action="up-browse">Replace</button>
          <button type="button" class="close-btn" data-action="up-remove-video" aria-label="Remove video">${ic('x', 16)}</button>
        </div>`
      : `<div class="dropzone" role="button" tabindex="0" data-action="up-browse" id="dropzone" aria-label="Upload test run video, MP4 or MOV"><span class="dz-icon">${ic('upload', 20)}</span><span class="dz-title">Drag &amp; drop your test run video</span><span class="dz-sub">or <b>click to browse</b> · MP4 or MOV</span></div>`;
    // After Effects project is optional and is stored privately with the run.
    const proj = u.project;
    const projectField = proj
      ? `<div class="video-file project-file" id="projectzone">
          <span class="pf-icon">${ic('file', 18)}</span>
          <div class="vf-meta"><p class="vf-name">${esc(proj.name)}</p><p class="vf-sub">${fmtBytes(proj.size)}</p></div>
          <span class="spacer"></span>
          <button type="button" class="btn btn-secondary btn-sm" data-action="up-browse-project">Replace</button>
          <button type="button" class="close-btn" data-action="up-remove-project" aria-label="Remove After Effects project">${ic('x', 16)}</button>
        </div>`
      : `<div class="dropzone" role="button" tabindex="0" data-action="up-browse-project" id="projectzone" aria-label="Upload After Effects project, AEP or ZIP"><span class="dz-icon">${ic('upload', 20)}</span><span class="dz-title">Drag &amp; drop your After Effects project</span><span class="dz-sub">or <b>click to browse</b> · AEP or ZIP</span></div>`;
    return uploadHeader('Upload test run') + `<form class="upload-body" id="upload-form" novalidate>
      <div class="col" style="gap:24px">
        <section class="card form-card" aria-labelledby="rd-title">
          <div class="card-header"><h2 class="card-title" id="rd-title">Run details</h2></div>
          <div class="field">
            <label class="field-label" for="up-skill-q">Skill(s) tested</label>
            <div class="dd-wrap">
              <div class="multiselect ${open ? 'is-open' : ''} ${err.skills ? 'is-invalid' : ''}" data-action="focus-skill-input">
                ${u.skills.map(n => `<span class="chip">${esc(padSkillNumber(n))}<button type="button" data-action="up-remove-skill" data-value="${esc(n)}" aria-label="Remove ${esc(padSkillNumber(n))}">${ic('x', 12)}</button></span>`).join('')}
                <input id="up-skill-q" data-bind="upload.skillQuery" data-live value="${esc(u.skillQuery)}" placeholder="Search or add a skill…" autocomplete="off" role="combobox" aria-expanded="${open}" aria-autocomplete="list" ${err.skills ? 'aria-invalid="true"' : ''}>
              </div>
              ${open ? menu : ''}
            </div>
            ${fieldError(err.skills)}
            ${newSkills.length ? `<div class="new-skill-descs">${newSkills.map((n, i) => `<div class="field">
              <label class="field-label" for="up-new-desc-${i}">Short description for “${esc(n)}”</label>
              <p class="field-hint" id="up-new-desc-hint-${i}">This skill will be added to the Skills page once you upload this run</p>
              <input class="input" id="up-new-desc-${i}" data-new-skill-desc="${esc(n)}" value="${esc(u.newSkillDescs[n] || '')}" maxlength="160" placeholder="What this skill does, in one line" autocomplete="off" aria-describedby="up-new-desc-hint-${i}"></div>`).join('')}</div>` : ''}
          </div>
          <div class="field-row">
            <div class="field"><div class="label-row"><span class="field-label" id="lvl-label">Level</span>${infoTip('lvl-tip', 'Level', FIELD_TIPS.Level, true)}</div>${segmented('Level', 'lvl-label', 'up-level', D.levels, u.level)}</div>
            <div class="field"><div class="label-row"><label class="field-label" for="up-tokens">Token cost</label><span class="tag tag-grey tag-strong">Optional</span></div>
              <div class="input-affix"><input class="input" id="up-tokens" data-bind="upload.tokens" value="${esc(u.tokens)}" inputmode="numeric" placeholder="e.g. 48,000" autocomplete="off"><span class="affix">tokens</span></div></div>
          </div>
          <div class="field"><label class="field-label" for="up-prompt">Original prompt</label>
            <textarea class="textarea" id="up-prompt" data-bind="upload.prompt" placeholder="Paste the exact prompt you used to generate this run…">${esc(u.prompt)}</textarea></div>
          <div class="field"><span class="field-label">Test run video</span>
            ${videoField}${fieldError(err.video)}</div>
          <div class="field"><div class="label-row"><span class="field-label">After Effects project</span><span class="tag tag-grey tag-strong">Optional</span></div>
            ${projectField}</div>
        </section>
        <section class="card form-card" aria-labelledby="br-title">
          <div class="card-header"><h2 class="card-title" id="br-title">Benchmark results</h2></div>
          <div class="field-row">
            <div class="field"><div class="label-row"><span class="field-label" id="cmp-label">Complete</span>${infoTip('cmp-tip', 'Complete', FIELD_TIPS.Complete)}</div>${segmented('Complete', 'cmp-label', 'up-complete', ['Pass', 'Fail'], u.complete)}${fieldError(err.complete)}</div>
            <div class="field"><div class="label-row"><span class="field-label" id="edit-label">Editable</span>${infoTip('edit-tip', 'Editable', FIELD_TIPS.Editable)}</div>${segmented('Editable', 'edit-label', 'up-editable', ['Yes', 'No'], u.editable)}${fieldError(err.editable)}</div>
          </div>
          <div class="field-row">
            <div class="field"><div class="label-row"><label class="field-label" for="up-fidelity">Fidelity</label>${infoTip('fid-hint', 'Fidelity', FIELD_TIPS.Fidelity)}</div>
              <div class="input-affix short"><input class="input ${err.fidelity ? 'is-invalid' : ''}" id="up-fidelity" data-bind="upload.fidelity" value="${esc(u.fidelity)}" inputmode="decimal" placeholder="e.g. 85" autocomplete="off" aria-describedby="fid-hint" ${err.fidelity ? 'aria-invalid="true"' : ''}><span class="affix">%</span></div>
              ${fieldError(err.fidelity)}</div>
            <div class="field"><div class="label-row"><label class="field-label" for="up-quality">Quality</label>${infoTip('q-hint', 'Quality', FIELD_TIPS.Quality)}</div>
              <div class="input-affix short"><input class="input ${err.quality ? 'is-invalid' : ''}" id="up-quality" data-bind="upload.quality" value="${esc(u.quality)}" inputmode="decimal" placeholder="e.g. 4.2" autocomplete="off" aria-describedby="q-hint" ${err.quality ? 'aria-invalid="true"' : ''}><span class="affix">/ 5</span></div>
              ${fieldError(err.quality)}</div>
          </div>
          <div class="field-row">
            <div class="field"><div class="label-row"><label class="field-label" for="up-runs-at-level">Runs at level</label>${infoTip('ral-tip', 'Runs at level', FIELD_TIPS['Runs at level'])}<span class="tag tag-grey tag-strong">Auto-filled</span></div>
              <input class="input" id="up-runs-at-level" data-bind="upload.runsAtLevel" value="${esc(u.runsAtLevel !== null ? u.runsAtLevel : (u.skills.length ? runsAtLevel(u) : ''))}" placeholder="${u.skills.length ? '' : 'Fills in once you pick a skill'}" inputmode="numeric" autocomplete="off">
              </div>
            <div class="field"><div class="label-row"><label class="field-label" for="up-uploaded">Date uploaded</label><span class="tag tag-grey tag-strong">Auto-filled</span></div>
              <div class="date-field" data-action="open-date">${ic('calendar', 16)}<span class="date-text" id="up-uploaded-text">${esc(uploadedText(u))}</span>
                <input class="date-native" type="date" id="up-uploaded" data-bind="upload.uploaded" value="${esc(u.uploaded)}" max="${todayIso()}"></div>
              </div>
          </div>
        </section>
        <div class="form-footer"><button type="submit" class="btn btn-primary">Review run</button></div>
      </div>
      <aside class="card recorded-card" aria-labelledby="rec-title">
        <h2 class="card-title" id="rec-title">What gets recorded</h2>
        <div class="recorded-list" id="recorded-list" aria-live="polite">${recordedList(u)}</div>
      </aside>
    </form>`;
  }

  function uploadReview(u) {
    const f = fidelityValue(u);
    const q = qualityValue(u);
    const hasFeedback = u.liked.trim() || u.change.trim();
    const suggested = u.suggested && u.improved ? u.improved : hasFeedback ? buildSuggestedPrompt(u) : '';
    const copyBtn = suggested ? '<button type="button" class="link-btn note-copy" data-action="up-copy-prompt">Copy prompt</button>' : '';
    const notes = [['Original prompt', u.prompt.trim() || 'No prompt added', ''], ['What worked well', u.liked.trim() || '—', ''], ['Areas for improvement', u.change.trim() || '—', ''],
      ['Suggested prompt', suggested || 'Add feedback to get a suggested prompt.', copyBtn]];
    const drops = notes.map(([label, text, extra]) => `<details class="note-drop"><summary><span>${label}</span>${ic('chevD', 16)}</summary>
        <div class="note-body"><div class="prompt-scroll note-text" tabindex="0" aria-label="${label}">${esc(text)}</div>${extra}</div></details>`).join('');
    return uploadHeader('Review &amp; upload') + `<div class="checks-body review-split">
      <div class="review-left">
        ${u.video && u.video.url ? realPlayer(u.video) : `<div class="player-card">${videoBlock('up-video', uploadVideoName(u))}${playerBar('up-video', true)}</div>`}
        <section class="card review-notes" aria-label="Prompt and feedback">${drops}</section>
      </div>
      <div class="review-right">
      <section class="card result-card review-details" aria-labelledby="ri-title">
        <div class="bench-head"><h3 id="ri-title">Run details</h3></div>
        <dl class="info-grid info-grid-auto">
          <dt>Skill(s)</dt><dd class="tag-row skill-fit" data-fit-skills>${u.skills.map(s => tag(padSkillNumber(s), 'grey')).join('')}<span class="tip-wrap more-wrap" hidden><span class="tag tag-grey tag-more" tabindex="0" aria-describedby="tip-rv-more"></span><span class="tooltip" role="tooltip" id="tip-rv-more"></span></span></dd>
          <dt>Level</dt><dd>${levelTag(u.level)}</dd><dd></dd>
          <dt>Token cost</dt><dd>${tokensLabel(u)} tokens</dd><dd></dd>
          <dt>AE project</dt><dd class="file-name-cell" title="${esc(u.project ? u.project.name : '')}">${u.project ? esc(u.project.name) : '<span class="muted">None added</span>'}</dd><dd></dd>
          <dt>Runs at level</dt><dd>${esc(runsAtLevelValue(u))}</dd><dd class="auto">${runsAtLevelEdited(u) ? 'Edited' : 'Automatic'}</dd>
          <dt>Uploaded</dt><dd>${esc(uploadedLabel(u))}</dd><dd class="auto">${u.uploaded === todayIso() ? 'Automatic' : 'Edited'}</dd>
        </dl>
        <div class="bench-head review-subhead"><h3 id="br-title">Benchmark results</h3></div>
        <dl class="info-grid" aria-labelledby="br-title">
          <dt>Complete</dt><dd>${passTag(u.complete)}</dd>
          <dt>Editable</dt><dd>${passTag(u.editable)}</dd>
          <dt>Fidelity</dt><dd>${esc(f + '%')}</dd>
          <dt>Quality</dt><dd>${esc(q + ' / 5')}</dd>
        </dl>
      </section>
      <div class="actions-right review-actions">
        <button type="button" class="btn btn-secondary" data-action="up-goto" data-value="2" ${u.saving ? 'disabled' : ''}>Back</button>
        <button type="button" class="btn btn-primary${u.saving ? ' is-busy' : ''}" data-action="up-upload" ${u.saving ? 'disabled aria-busy="true"' : ''}>${u.saving ? `<span class="btn-spinner" aria-hidden="true"></span>Uploading video…` : 'Upload run'}</button>
      </div>
      </div>
    </div>`;
  }

  // Comparison: play the real videos (the new run's signed URL, or the local file it was uploaded from).
  function cmpPlayer(url, r, id) {
    return url ? realPlayer({ url, name: r.file, duration: Number.parseFloat(r.duration) || null }) : `<div class="player-card">${videoBlock(id, r.file)}${playerBar(id)}</div>`;
  }
  function uploadCompare(u) {
    const run = findRun(u.runId);
    const target = findRun(u.compareId);
    return uploadHeader('Comparison') + `
      <h2 class="question">${target.best ? 'Is the new run better than your current best?' : 'Which run is better?'}</h2>
      <p class="note">${ic('info', 16)} Your pick sets the best version for this skill and level.</p>
      <div class="compare-grid">
        <section class="card compare-card" aria-label="${target.best ? 'Current best' : 'Earlier run'}">
          <div class="compare-head">${tag(target.best ? 'Current best' : 'Earlier run', target.best ? 'green' : 'grey')}<span class="name">${esc(target.file)}</span><span class="meta">${esc(target.quality)}</span></div>
          ${cmpPlayer(target.videoUrl, target, 'cmp-best')}
          <button type="button" class="btn btn-primary btn-block" data-action="up-pick" data-value="best">${target.best ? 'Keep current best' : 'Choose this run as Best'}</button>
        </section>
        <section class="card compare-card" aria-label="New run">
          <div class="compare-head">${tag('New run', 'brand')}<span class="name">${esc(run.file)}</span><span class="meta">${esc(run.quality)}</span></div>
          ${cmpPlayer(run.videoUrl || (u.video && u.video.url), run, 'cmp-new')}
          <button type="button" class="btn btn-primary btn-block" data-action="up-pick" data-value="new">New run is better</button>
        </section>
      </div>`;
  }

  function uploadFeedback(u) {
    const run = findRun(u.runId);
    const original = (run && run.prompt) || u.prompt.trim() || 'No original prompt recorded.';
    return uploadHeader('Feedback') + `
      <section class="card feedback-card" aria-labelledby="fb-title">
        <div class="suggest-head"><h2 class="card-title" id="fb-title">Your feedback</h2>${tag('Optional', 'grey')}</div>
        <div class="field"><label class="field-label" for="up-liked">What worked well in this run?</label>
          <textarea class="textarea sm" id="up-liked" data-bind="upload.liked">${esc(u.liked)}</textarea></div>
        <div class="field"><label class="field-label" for="up-change">What areas need improvement?</label>
          <textarea class="textarea sm" id="up-change" data-bind="upload.change">${esc(u.change)}</textarea></div>
        <div class="actions-right">
          <button type="button" class="btn btn-secondary" id="up-suggest" data-action="up-suggest" ${u.suggested ? 'aria-pressed="true"' : ''} ${u.change.trim() ? '' : 'disabled'} title="${u.change.trim() ? '' : 'Add areas for improvement first'}">${u.suggested ? 'Refresh suggested prompt' : 'Suggest prompt'}</button>
          <button type="button" class="btn btn-primary" data-action="up-goto" data-value="3">Continue to review</button></div>
      </section>
      ${u.suggested ? `<section class="card feedback-card" aria-labelledby="sp-title" id="suggested">
        <div class="suggest-head"><span class="suggest-icon">${ic('sparkle', 16)}</span><h2 class="card-title" id="sp-title">Suggested prompt</h2>${tag('Optional', 'grey')}</div>
        <div class="field"><p class="label-xs">Original</p><div class="prompt-original">${esc(original)}</div></div>
        <div class="field"><label class="label-xs brand" for="up-improved">Improved</label>
          ${u.editingPrompt
            ? `<textarea class="prompt-improved" id="up-improved" data-bind="upload.improved">${esc(u.improved)}</textarea>`
            : `<div class="prompt-improved" id="up-improved">${esc(u.improved)}</div>`}</div>
        <div class="field"><p class="label-xs">Feedback used</p><div class="tag-row">${[
          ...(u.liked.trim() ? [`Keep: ${u.liked.trim()}`] : []),
          ...(u.change.trim() ? [`Change: ${u.change.trim()}`] : [])
        ].map(t => tag(t, 'brand')).join('')}</div></div>
        <div class="actions-right">
          <button type="button" class="btn btn-secondary" data-action="up-edit-prompt">${u.editingPrompt ? 'Done editing' : 'Edit prompt'}</button>
          <button type="button" class="btn btn-primary" data-action="up-copy-prompt">Copy prompt</button></div>
      </section>` : ''}`;
  }


  /* --------------------------------------------------------------- modals */

  // Editing an uploaded run (details card). Only the benchmark results, the original
  // prompt and the feedback can change. Skills, level, version, token cost and the video
  // stay read-only and are never sent in the update (skills/level drive best-run picks).
  function startRunEdit(r) {
    const num = v => { const n = Number.parseFloat(String(v)); return Number.isFinite(n) ? String(n) : ''; }; // "85%" → 85, "4 / 5" → 4
    state.runEdit = {
      id: r.id, v: 0, saving: false, errors: {},
      prompt: r.prompt || '', complete: r.complete === 'Fail' ? 'Fail' : 'Pass', editable: r.editable === 'No' ? 'Fail' : 'Pass',
      fidelity: num(r.fidelity), quality: num(r.quality), liked: r.liked || '', change: r.change || ''
    };
  }
  function runEditInput(ed, key, label, attrs = '') {
    return `<input class="input ${ed.errors[key] ? 'is-invalid' : ''}" id="re-${key}" data-run-edit="${key}" value="${esc(ed[key])}" aria-label="${label}" autocomplete="off" ${ed.errors[key] ? 'aria-invalid="true"' : ''} ${attrs}>`;
  }
  async function saveRunEdit() {
    const ed = state.runEdit;
    const run = ed && findRun(ed.id);
    if (!run || ed.saving) return;
    const errors = {};
    const f = toNumber(ed.fidelity), q = toNumber(ed.quality);
    if (isNaN(f)) errors.fidelity = 'Enter the fidelity score.'; else if (f < 0 || f > 100) errors.fidelity = 'Fidelity is a percentage from 0 to 100.';
    if (isNaN(q)) errors.quality = 'Enter the quality score.'; else if (q < 0 || q > 5) errors.quality = 'Quality is a score from 0 to 5.';
    ed.errors = errors; ed.v++;
    if (Object.keys(errors).length) { renderModal(); const el = $('#re-' + Object.keys(errors)[0]); if (el) { el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true }); } return; }
    ed.saving = true; renderModal();
    try {
      await window.ASPECT_SUPABASE.request(`rest/v1/test_runs?id=eq.${encodeURIComponent(run.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({
          original_prompt: ed.prompt.trim(),
          complete: ed.complete === 'Pass', editable: ed.editable === 'Pass', fidelity_percent: f, quality_score: q,
          liked_feedback: ed.liked.trim(), change_feedback: ed.change.trim()
        })
      });
      Object.assign(run, {
        prompt: ed.prompt.trim(),
        complete: ed.complete, editable: ed.editable === 'Pass' ? 'Yes' : 'No', fidelity: `${f}%`, quality: `${q} / 5`,
        liked: ed.liked.trim(), change: ed.change.trim()
      });
      state.runEdit = null;
      refreshSkillStats();
      render(); renderModal();
      toast('Run updated');
    } catch (error) {
      ed.saving = false; ed.v++; renderModal();
      toast(`Could not save changes: ${error.message || 'try again.'}`);
    }
  }

  // Same text the upload Feedback step suggests: the original prompt plus the feedback. Built here, not stored.
  function runSuggestedPrompt(r) {
    const liked = r.liked && r.liked !== '—' ? r.liked : '';
    const change = r.change && r.change !== '—' ? r.change : '';
    if (!liked.trim() && !change.trim()) return '';
    return buildSuggestedPrompt({ prompt: r.prompt || '', liked, change });
  }
  // Run details card: one scrolling column, for viewing and for editing (ed set).
  function runModalView(r, archive, ed) {
    const suggested = runSuggestedPrompt(r);
    const copyBtn = suggested ? '<button type="button" class="link-btn note-copy" data-action="run-copy-prompt">Copy prompt</button>' : '';
    const player = r.videoUrl ? realPlayer({ url: r.videoUrl, name: r.file, duration: Number.parseFloat(r.duration) || null }) : `<div class="player-card">${videoBlock('m-' + r.id, r.file)}${playerBar('m-' + r.id, true)}</div>`;
    const head = `<div class="modal-title-row"><h2 class="modal-title" id="modal-title">${esc(r.file)}</h2>
        ${ed ? '<span class="tag tag-brand">Editing</span>' : `<button type="button" class="btn btn-secondary btn-sm modal-edit" data-action="run-edit">${ic('pencil', 14)} Edit</button>`}
        <button type="button" class="close-btn" data-action="close-modal" aria-label="Close">${ic('x', 20)}</button></div>
      <p class="muted">Uploaded ${fmtLong(r.date)} · ${esc(r.time)}</p>`;
    const meta = `<dl class="meta-grid">
        <dt>Skills</dt><dd>${r.skills.map(s => tag(padSkillNumber(s), 'grey')).join('')}</dd>
        <dt>Level</dt><dd>${levelTag(r.level)}${r.best ? bestTag() : ''}</dd>
        <dt>Token cost</dt><dd>${esc(r.tokens)}${archive && r.tokens !== '—' ? ' tokens' : ''}${archive && r.cost && r.cost !== '—' ? ' · ' + esc(r.cost) : ''}</dd>
        <dt>AE project</dt><dd>${r.projectKey
          ? `<button type="button" class="link-btn project-link" data-action="download-project" data-id="${esc(r.id)}" title="Download ${esc(r.projectName || 'After Effects project')}">${ic('download', 14)}<span>${esc(r.projectName || 'After Effects project')}</span></button>`
          : '<span class="muted">None added</span>'}</dd>
      </dl>`;
    const benchGrid = `<div class="bench-grid">
        <div class="bench"><p class="k">Completion</p><p class="v">${esc(r.complete)}</p></div>
        <div class="bench"><p class="k">Fidelity</p><p class="v">${esc(r.fidelity)}</p></div>
        <div class="bench"><p class="k">Editability</p><p class="v">${r.editable === 'Yes' ? 'Pass' : r.editable === 'No' ? 'Fail' : esc(r.editable)}</p></div>
        <div class="bench"><p class="k">Quality</p><p class="v">${esc(r.quality)}</p></div>
      </div>`;
    const notes = [['Original prompt', r.prompt || 'No prompt recorded', ''], ['What worked well', r.liked || '—', ''], ['Areas for improvement', r.change || '—', ''],
      ['Suggested prompt', suggested || 'Add feedback to get a suggested prompt.', copyBtn]];
    const drops = notes.map(([label, text, extra]) => `<details class="note-drop"><summary><span>${label}</span>${ic('chevD', 16)}</summary>
        <div class="note-body"><div class="prompt-scroll note-text" tabindex="0" aria-label="${label}">${esc(text)}</div>${extra}</div></details>`).join('');
    const actions = `<div class="modal-actions">
        ${r.videoUrl ? `<a class="btn btn-secondary" href="${esc(videoDownloadUrl(r.videoUrl, r.file))}" download="${esc(r.file)}" rel="noreferrer">Download video</a>` : `<button type="button" class="btn btn-secondary" disabled>Video unavailable</button>`}
        ${archive ? `<button type="button" class="btn btn-danger-outline" data-action="delete-run" data-id="${r.id}">${ic('trash', 16)} Delete</button>` : `<a class="btn btn-primary" href="#/archive/${r.id}">Open in archive</a>`}
      </div>`;
    let content;
    if (ed) {
      const passFail = (key, l) => `<div class="segmented re-seg" role="radiogroup" aria-label="${l}">${['Pass', 'Fail'].map(o =>
        `<button type="button" role="radio" aria-checked="${ed[key] === o}" data-action="run-edit-set" data-key="${key}" data-value="${o}">${o}</button>`).join('')}</div>`;
      const area = (key, l, rows) => `<label class="label-xs" for="re-${key}">${l}</label><textarea class="input re-text" id="re-${key}" data-run-edit="${key}" rows="${rows}">${esc(ed[key])}</textarea>`;
      content = `<p class="label-xs" id="re-start">Benchmark results</p><div class="bench-grid">
          <div class="bench"><p class="k">Completion</p>${passFail('complete', 'Completion')}</div>
          <div class="bench"><label class="k" for="re-fidelity">Fidelity</label><div class="input-affix">${runEditInput(ed, 'fidelity', 'Fidelity', 'inputmode="decimal" placeholder="e.g. 85"')}<span class="affix">%</span></div>${fieldError(ed.errors.fidelity)}</div>
          <div class="bench"><p class="k">Editability</p>${passFail('editable', 'Editability')}</div>
          <div class="bench"><label class="k" for="re-quality">Quality</label><div class="input-affix">${runEditInput(ed, 'quality', 'Quality', 'inputmode="decimal" placeholder="e.g. 4.2"')}<span class="affix">/ 5</span></div>${fieldError(ed.errors.quality)}</div>
        </div>
        ${area('prompt', 'Original prompt', 3)}${area('liked', 'What worked well', 3)}${area('change', 'Areas for improvement', 3)}
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" data-action="run-edit-cancel" ${ed.saving ? 'disabled' : ''}>Cancel</button>
          <button type="button" class="btn btn-primary" data-action="run-edit-save" ${ed.saving ? 'disabled' : ''}>${ed.saving ? 'Saving…' : 'Save changes'}</button>
        </div>`;
    } else {
      content = `<p class="label-xs">Benchmark results</p>${benchGrid}<div class="stack-drops">${drops}</div>${actions}`;
    }
    const body = `<div class="stack-col${ed ? ' is-editing' : ''}">${head}${player}${meta}${content}</div>
      <button type="button" class="scroll-hint" data-action="run-scroll-more" tabindex="-1" aria-hidden="true">More below ${ic('chevD', 14)}</button>`;
    return `<div class="scrim" data-action="scrim">
      <div class="modal modal-stack" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1" id="modal">${body}</div></div>`;
  }
  function runModal(r, context) {
    const ed = state.runEdit && state.runEdit.id === r.id ? state.runEdit : null;
    return runModalView(r, context === 'archive', ed);
  }

  function confirmDialog(c) {
    return `<div class="scrim" style="z-index:60;background:rgba(10,13,59,.35)" data-action="confirm-cancel">
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body" tabindex="-1" id="confirm">
        <span class="dialog-icon">${ic(c.icon || 'trash', 22)}</span>
        <h2 class="dialog-title" id="confirm-title">${esc(c.title)}</h2>
        <p class="dialog-body" id="confirm-body">${esc(c.body)}</p>
        <div class="dialog-actions"><button type="button" class="btn btn-secondary" data-action="confirm-cancel">Cancel</button>
          <button type="button" class="btn btn-danger" data-action="confirm-ok">${esc(c.ok)}</button></div>
      </div></div>`;
  }

  /* --------------------------------------------------------------- render */

  /* ------------------------------------------------------ loading skeletons */
  // Grey placeholder blocks in the shape of each page, shown while data loads, so the
  // layout doesn't jump when it arrives. Screen readers hear one "Loading …" status instead.
  const sk = (w, h = 12, extra = '') => `<span class="skel" style="width:${w};height:${h}px${extra}"></span>`;
  const skTable = (cols, rows = 8) => `<section class="card table-card skel-table">
      <div class="skel-thead">${cols.map(w => sk(w, 10)).join('')}</div>
      ${Array.from({ length: rows }, (_, i) => `<div class="skel-row">${cols.map((w, c) => c === 0
        ? `<span class="skel-stack" style="width:${w}">${sk(['62%', '48%', '70%', '55%'][i % 4], 12)}${sk(['38%', '30%', '44%', '34%'][i % 4], 10)}</span>`
        : sk(w, 12)).join('')}</div>`).join('')}</section>`;
  const skFilters = n => `<div class="filters">${sk('280px', 40, ';border-radius:10px')}${Array.from({ length: n }, () => sk('120px', 40, ';border-radius:10px')).join('')}</div>`;
  function skeletonView(page) {
    const title = `<header class="page-header"><h1 class="page-title">${TITLES[page] || ''}</h1></header>`;
    const status = `<p class="visually-hidden" role="status">Loading ${esc((TITLES[page] || 'dashboard').toLowerCase())}…</p>`;
    let body;
    if (page === 'overview') body = `<div class="kpis">${[0, 1, 2].map(() => `<div class="card kpi">${sk('40%', 12)}${sk('55%', 30, ';margin:4px 0')}${sk('48%', 10)}</div>`).join('')}</div>
        <div class="overview-charts"><section class="card chart-card skel-chart">${sk('30%', 16)}<div class="skel-bars">${[45, 70, 35, 80, 55, 65, 40, 75, 50, 60].map(h => `<span class="skel" style="height:${h}%"></span>`).join('')}</div></section>
        <section class="card chart-card">${sk('45%', 16)}${[80, 55, 30].map(w => `<div class="skel-share">${sk('30%', 10)}${sk(w + '%', 8)}</div>`).join('')}${sk('50%', 16, ';margin-top:20px')}${[90, 70, 60, 45].map(w => `<div class="skel-share">${sk('30%', 10)}${sk(w + '%', 8)}</div>`).join('')}</section></div>
        ${skTable(['26%', '9%', '9%', '8%', '8%', '8%', '10%', '9%', '8%'], 5)}`;
    else if (page === 'archive' || page === 'deleted') body = `${skFilters(4)}<section class="video-grid">${Array.from({ length: 8 }, () => `<div class="vcard"><div class="vcard-thumb skel-thumb"></div><div class="vcard-body">${sk('70%', 14)}${sk('45%', 22, ';border-radius:999px')}</div></div>`).join('')}</section>`;
    else if (page === 'activity') body = `${skFilters(2)}<section class="card act-card">${Array.from({ length: 8 }, (_, i) => `<div class="skel-act">${sk('32px', 32, ';border-radius:50%')}<span class="skel-stack" style="flex:1">${sk(['46%', '38%', '52%', '42%'][i % 4], 12)}${sk(['30%', '26%', '34%', '28%'][i % 4], 10)}</span>${sk('44px', 10)}</div>`).join('')}</section>`;
    else if (page === 'skills') body = skTable(['34%', '14%', '14%', '14%', '14%'], 7);
    else if (page === 'storyboards') body = skTable(['36%', '8%', '9%', '10%', '11%', '10%', '10%'], 3);
    else if (page === 'upload') body = `<section class="card skel-form">${[0, 1, 2, 3].map(() => `${sk('22%', 12)}${sk('100%', 44, ';border-radius:10px;margin:8px 0 20px')}`).join('')}</section>`;
    else body = `${skFilters(4)}${skTable(['26%', '9%', '9%', '8%', '8%', '8%', '10%', '9%', '8%'], 10)}`;
    return `<div class="skel-page" aria-busy="true">${title}${status}${body}</div>`;
  }

  const VIEWS = { activity: viewActivity, overview: viewOverview, runs: viewRuns, upload: viewUpload, skills: viewSkills, archive: viewArchive, deleted: viewDeleted, storyboards: () => window.ASPECT_STORYBOARDS.view() };
  const TITLES = { activity: 'Recent activity', overview: 'Overview', runs: 'All runs', upload: 'Upload test run', skills: 'Skills', archive: 'Archive', deleted: 'Recently deleted', storyboards: 'Storyboards' };
  const NAV_FOR = { activity: 'overview', overview: 'overview', runs: 'overview', upload: 'upload', skills: 'skills', archive: 'archive', deleted: 'archive', storyboards: 'storyboards' };

  let lastFocusBeforeModal = null;

  const readyStills = new Map(); // video URL -> thumbnail <video> already showing its 3-second frame

  let redrawing = false; // true while render() swaps the page content
  function render() {
    if (state.authUser) refreshSkillStats();
    const view = $('#view');
    const app = $('#app');
    if (!state.authUser && state.authRestoring) { // signed in earlier in this tab: reload data, skip the sign-in card
      app.classList.remove('auth-gate');
      view.innerHTML = skeletonView(state.route.page);
      document.querySelectorAll('[data-nav]').forEach(a => {
        if (a.dataset.nav === NAV_FOR[state.route.page]) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
      return;
    }
    if (!state.authUser) {
      app.classList.add('auth-gate');
      view.innerHTML = `<section class="auth-shell"><div class="card auth-card">
        <h1 class="auth-logo"><svg width="27" height="22" viewBox="0 0 27 22" fill="currentColor" aria-hidden="true"><path d="M4.49167 0H26.3607V12.3095L22.3012 16.1071V6.02381H4.49167V0Z"/><path d="M0.0392857 10.0833L4.09881 6.0238V16.2381H22.0393V22H0.0392857V10.0833Z"/></svg><span aria-hidden="true">Aspect</span><span class="visually-hidden">Sign in to Aspect</span></h1>
        <p class="muted auth-sub">Use your approved dashboard account or ask an admin to add you.</p>
        ${state.authError ? `<p class="field-error" role="alert">${esc(state.authError)}</p>` : ''}
        <form id="sign-in-form" class="auth-form">
          <label class="field-label" for="auth-email">Email</label>
          <input class="input" id="auth-email" name="email" type="email" autocomplete="username" required>
          <label class="field-label" for="auth-password">Password</label>
          <input class="input" id="auth-password" name="password" type="password" autocomplete="current-password" required>
          <button class="btn btn-primary" type="submit" ${state.authLoading ? 'disabled' : ''}>${state.authLoading ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div></section>`;
      renderModal();
      return;
    }
    app.classList.remove('auth-gate');
    const { page } = state.route;
    const active = document.activeElement;
    const focusId = active && active.id;
    const sel = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
    // Replacing the view removes the focused field, which fires its focusout; that
    // isn't the person leaving the field, so the Per page check below skips it.
    redrawing = true;
    try { view.innerHTML = VIEWS[page](); } finally { redrawing = false; }
    // Reuse archive thumbnails that already show their 3-second frame, so filtering or
    // coming back to the page doesn't reload every video (which made the grid flicker).
    view.querySelectorAll('video.vcard-still[data-src]').forEach(v => {
      const kept = readyStills.get(v.dataset.src);
      if (kept && kept !== v) { v.replaceWith(kept); return; }
      if (stillObserver) stillObserver.observe(v); else v.src = v.dataset.src;
    });
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el && el !== document.activeElement && view.contains(el)) {
        el.focus({ preventScroll: true });
        if (sel && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text field */ }
      }
    }
    document.querySelectorAll('[data-nav]').forEach(a => {
      if (a.dataset.nav === NAV_FOR[page]) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    renderAccount();
    balanceSkillsTable();
    fitSkillRows();
    renderModal();
  }

  // Skill rows that must stay one line: show as many skills as fit, then "+N"
  // (hover or focus lists the rest). Re-measured after each render and on resize.
  function fitSkillRows() {
    document.querySelectorAll('[data-fit-skills]').forEach(row => {
      const tags = [...row.querySelectorAll(':scope > .tag')];
      const more = row.querySelector('.more-wrap');
      tags.forEach(t => { t.hidden = false; });
      more.hidden = true;
      const fits = () => row.scrollWidth <= row.clientWidth + 1;
      if (fits()) return;
      more.hidden = false;
      let shown = tags.length;
      while (shown > 1) {
        tags[--shown].hidden = true;
        const rest = tags.slice(shown).map(t => t.textContent);
        const pill = more.querySelector('.tag-more');
        pill.textContent = '+' + rest.length;
        pill.setAttribute('aria-label', `${rest.length} more skill${rest.length === 1 ? '' : 's'}`);
        more.querySelector('.tooltip').innerHTML = '<b>Also tested</b>' + rest.map(n => `<span>${esc(n)}</span>`).join('');
        if (fits()) break;
      }
    });
  }

  // Evaluating skills: size each column to its content, then share the leftover width
  // equally so the gaps between columns come out even. Layout only; no data involved.
  function balanceSkillsTable() {
    const table = document.querySelector('.skills-table');
    if (!table || !table.tHead) return;
    const ths = [...table.tHead.rows[0].cells];
    ths.forEach(th => { th.style.width = ''; });
    table.style.width = 'auto'; table.style.minWidth = '0';
    const natural = ths.map(th => th.getBoundingClientRect().width);
    table.style.width = ''; table.style.minWidth = '';
    const spare = table.parentElement.clientWidth - natural.reduce((a, b) => a + b, 0);
    if (spare <= 0) return;
    ths.forEach((th, i) => { th.style.width = `${natural[i] + spare / ths.length}px`; });
  }

  // Per-skill numbers on Evaluating skills, worked out from the runs. Called on every
  // render, so uploads, deletes and restores show up without reloading the page.
  function refreshSkillStats() {
    state.skills.forEach(skill => {
      const related = state.runs.filter(run => !run.deleted && run.skillIds && run.skillIds.includes(skill.id));
      const qualities = related.map(run => Number.parseFloat(run.quality)).filter(Number.isFinite);
      const costs = related.map(run => run.cost === '—' ? NaN : Number(run.cost.replace('$', ''))).filter(Number.isFinite);
      const latest = related.reduce((a, run) => (!a || run.date > a.date ? run : a), null);
      Object.assign(skill, {
        tests: String(related.length).padStart(3, '0'), // shown as 001, 011, 123
        levels: Array.from(new Set(related.map(run => run.level))),
        best: qualities.length ? `${Math.max(...qualities).toFixed(1)} / 5` : '—',
        cost: costs.length ? `$${(costs.reduce((a, b) => a + b, 0) / costs.length).toFixed(2)}` : '—',
        last: latest ? fmtShort(latest.date) : '—'
      });
    });
  }

  async function loadDashboardData(user) {
    const api = window.ASPECT_SUPABASE;
    const ownMembership = await api.request(`rest/v1/dashboard_members?select=user_id&user_id=eq.${encodeURIComponent(user.id)}`);
    if (!Array.isArray(ownMembership) || !ownMembership.length) {
      throw new Error('Your account is not on the dashboard member list yet. Ask an admin to add it.');
    }

    const [skillRows, runRows, links, bestRows] = await Promise.all([
      api.request('rest/v1/skills?select=*&deleted_at=is.null&order=name.asc'),
      api.request('rest/v1/test_runs?select=*&order=uploaded_at.desc'),
      api.request('rest/v1/run_skills?select=run_id,skill_id,skill_version'),
      api.request('rest/v1/best_runs?select=skill_id,level,run_id')
    ]);
    const skillNames = new Map(skillRows.map(s => [s.id, s.name]));
    const skillLinks = new Map();
    links.forEach(link => {
      if (!skillLinks.has(link.run_id)) skillLinks.set(link.run_id, []);
      skillLinks.get(link.run_id).push(link);
    });
    const bestIds = new Set(bestRows.map(row => row.run_id));
    const runs = runRows.map(row => {
      const runLinks = skillLinks.get(row.id) || [];
      const uploaded = new Date(row.uploaded_at);
      const deletedAt = row.deleted_at ? new Date(row.deleted_at) : null;
      return {
        id: row.id,
        file: row.file_name,
        skills: runLinks.map(link => skillNames.get(link.skill_id)).filter(Boolean),
        skillIds: runLinks.map(link => link.skill_id),
        version: row.version,
        level: row.level,
        runsAtLevel: '—',
        complete: row.complete == null ? '—' : row.complete ? 'Pass' : 'Fail',
        fidelity: `${Number(row.fidelity_percent)}%`,
        editable: row.editable == null ? '—' : row.editable ? 'Yes' : 'No',
        quality: `${Number(row.quality_score)} / 5`,
        best: bestIds.has(row.id),
        tokens: row.token_count == null ? '—' : Number(row.token_count).toLocaleString('en-US'),
        cost: row.cost_usd == null ? '—' : `$${Number(row.cost_usd).toFixed(2)}`,
        duration: row.duration_seconds == null ? '0:00' : fmtDuration(Number(row.duration_seconds)),
        date: uploaded.toISOString().slice(0, 10),
        time: nowTime(uploaded),
        uploadedMs: uploaded.getTime(),
        deletedMs: deletedAt ? deletedAt.getTime() : null,
        prompt: row.original_prompt,
        liked: row.liked_feedback || '',
        change: row.change_feedback || '',
        deleted: Boolean(deletedAt),
        daysLeft: deletedAt ? Math.max(0, Math.ceil((deletedAt.getTime() + 30 * 86400000 - Date.now()) / 86400000)) : null,
        storageKey: row.video_storage_key,
        // Older runs have no project attachment.
        projectKey: row.project_storage_key || null,
        projectName: row.project_file_name || null
      };
    });
    recountRunsAtLevel(runs);
    // One request signs every video link (any it misses are signed one by one), while the
    // thumbnails this browser saved before load alongside.
    const keys = [...new Set(runs.map(r => r.storageKey).filter(Boolean))];
    const [signed] = await Promise.all([api.signedVideoUrls(keys).catch(() => ({})), loadThumbCache(keys)]);
    await Promise.all(runs.map(async run => {
      if (!run.storageKey) return;
      if (signed[run.storageKey]) { run.videoUrl = signed[run.storageKey]; return; }
      try { run.videoUrl = await api.signedVideoUrl(run.storageKey); } catch { run.videoUrl = null; }
    }));
    state.skills = skillRows.map(skill => ({
      id: skill.id,
      name: skill.name,
      skillType: skill.skill_type,
      desc: skill.description || '',
      status: skill.status
    }));
    state.runs = runs;
    refreshSkillStats();
  }

  async function submitSignIn(form) {
    const data = new FormData(form);
    state.authLoading = true;
    state.authError = '';
    render();
    try {
      const user = await window.ASPECT_SUPABASE.signIn(String(data.get('email')).trim(), String(data.get('password')));
      await loadDashboardData(user);
      state.authUser = user;
      render();
    } catch (error) {
      await window.ASPECT_SUPABASE.signOut().catch(() => {});
      state.authError = error.message || 'Sign-in could not be completed.';
    } finally {
      state.authLoading = false;
      render();
    }
  }

  // The run modal and the confirm dialog live in separate layers so opening
  // or cancelling a confirmation doesn't rebuild (and re-animate) the modal.
  let lastFocusBeforeConfirm = null;
  function layer(root, name) {
    let el = root.querySelector(`:scope > [data-layer="${name}"]`);
    if (!el) { el = document.createElement('div'); el.dataset.layer = name; if (name === 'run') root.prepend(el); else root.appendChild(el); }
    return el;
  }
  function renderModal() {
    const root = $('#modal-root');
    const { page, id } = state.route;
    const run = id && findRun(id);
    const showRun = !!(run && !(page === 'archive' && run.deleted));
    const wasOpen = !root.hidden;
    if (!showRun && !state.confirm) {
      if (wasOpen) {
        root.hidden = true; root.innerHTML = ''; document.body.style.overflow = '';
        if (lastFocusBeforeModal && document.contains(lastFocusBeforeModal)) lastFocusBeforeModal.focus();
        lastFocusBeforeModal = null; lastFocusBeforeConfirm = null;
      }
      return;
    }
    if (!wasOpen) lastFocusBeforeModal = document.activeElement;
    root.hidden = false; document.body.style.overflow = 'hidden';

    const runLayer = layer(root, 'run');
    const ed = state.runEdit && showRun && state.runEdit.id === run.id ? state.runEdit : null;
    const runKey = showRun ? run.id + '|' + page + (ed ? '|edit' + ed.v : '') : '';
    if (runLayer.dataset.key !== runKey) {
      // Same run, only switching between viewing and editing: keep the loaded video (and
      // where it's playing) and don't replay the pop-in, so the card doesn't flash.
      const oldKey = runLayer.dataset.key || '', base = showRun ? run.id + '|' + page : null;
      const sameRun = !!base && (oldKey === base || oldKey.startsWith(base + '|'));
      const keptCard = sameRun ? runLayer.querySelector('.modal .player-card') : null;
      const oldModal = sameRun ? runLayer.querySelector('#modal') : null;
      const keptScroll = oldModal ? oldModal.scrollTop : 0; // stay where the reader was
      runLayer.innerHTML = showRun ? runModal(run, page === 'archive' ? 'archive' : 'run') : '';
      if (keptScroll) { const m = runLayer.querySelector('#modal'); if (m) m.scrollTop = keptScroll; }
      runLayer.dataset.key = runKey;
      if (keptCard) {
        const fresh = runLayer.querySelector('.modal .player-card');
        const src = el => { const v = el && el.querySelector('video'); return v ? v.getAttribute('src') : null; };
        if (fresh && src(fresh) === src(keptCard)) fresh.replaceWith(keptCard);
        const scrim = runLayer.querySelector('.scrim'); scrim && scrim.classList.add('no-anim');
      }
      if (showRun && !state.confirm && !ed) { const m = $('#modal'); m && m.focus(); }
      if (showRun) {
        alignRunCard();
        const modalEl = runLayer.querySelector('#modal'); // measure again once the pop-in animation settles
        if (modalEl) modalEl.addEventListener('animationend', alignRunCard, { once: true });
        const card = runLayer.querySelector('.modal .player-card'); // and if the player resizes
        if (card && window.ResizeObserver) { runCardObserver && runCardObserver.disconnect(); runCardObserver = new ResizeObserver(() => alignRunCard()); runCardObserver.observe(card); }
      } else if (runCardObserver) { runCardObserver.disconnect(); runCardObserver = null; }
    }

    const confirmLayer = layer(root, 'confirm');
    const confirmKey = state.confirm ? state.confirm.title + '|' + state.confirm.ok : '';
    if (confirmLayer.dataset.key !== confirmKey) {
      const opening = !!state.confirm && !confirmLayer.dataset.key;
      if (opening) lastFocusBeforeConfirm = document.activeElement;
      confirmLayer.innerHTML = state.confirm ? confirmDialog(state.confirm) : '';
      confirmLayer.dataset.key = confirmKey;
      if (state.confirm) { const b = $('#confirm [data-action="confirm-cancel"]'); b && b.focus(); }
      else if (lastFocusBeforeConfirm && document.contains(lastFocusBeforeConfirm)) { lastFocusBeforeConfirm.focus(); lastFocusBeforeConfirm = null; }
    }
  }

  /* --------------------------------------------------------------- router */

  function parseRoute() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    const page = VIEWS[parts[0]] ? parts[0] : 'overview';
    return { page, id: parts[1] || null };
  }
  let lastHash = null;
  function onRoute() {
    if (location.hash === lastHash) return;
    lastHash = location.hash;
    const prev = state.route;
    state.route = parseRoute();
    state.openMenu = null;
    if (state.runEdit && state.runEdit.id !== state.route.id) state.runEdit = null;
    if (prev.page !== state.route.page) {
      if (state.route.page !== 'skills') state.skillsEdit = null;
      render();
      if (!state.route.id) { window.scrollTo(0, 0); $('#view').focus({ preventScroll: true }); }
    } else {
      render();
    }
    document.title = (state.route.id && findRun(state.route.id) ? findRun(state.route.id).file + ' · ' : '') + TITLES[state.route.page] + ' · Aspect';
  }
  // Navigate and render right away; the hashchange event that follows is ignored.
  const go = hash => { if (location.hash !== hash) location.hash = hash; lastHash = null; onRoute(); };
  const closeModal = () => go('#/' + state.route.page);

  /* -------------------------------------------------------------- actions */

  function setPath(path, value) {
    const [scope, key] = path.split('.');
    state[scope][key] = value;
    if ('page' in state[scope] && key !== 'page') state[scope].page = 1;
  }

  function askConfirm(c) { state.confirm = c; renderModal(); }

  async function setRunDeleted(r, deleted) {
    const deletedAt = deleted ? new Date().toISOString() : null;
    await window.ASPECT_SUPABASE.request(`rest/v1/test_runs?id=eq.${encodeURIComponent(r.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ deleted_at: deletedAt })
    });
    r.deleted = deleted;
    r.daysLeft = deleted ? 30 : null;
    r.deletedMs = deleted ? Date.parse(deletedAt) : null;
    recountRunsAtLevel();
    render();
  }

  async function deleteRun(r) {
    try {
      await setRunDeleted(r, true);
      toast(`Moved ${r.file} to Recently deleted`, { label: 'Undo', fn: () => setRunDeleted(r, false).catch(error => toast(`Could not restore run: ${error.message}`)) });
    } catch (error) {
      toast(`Could not delete run: ${error.message || 'try again.'}`);
    }
  }

  async function permanentlyDeleteRun(r) {
    if (r.projectKey) await window.ASPECT_SUPABASE.deleteProject(r.projectKey);
    if (r.storageKey) await window.ASPECT_SUPABASE.deleteVideo(r.storageKey);
    await window.ASPECT_SUPABASE.request(`rest/v1/test_runs?id=eq.${encodeURIComponent(r.id)}`, { method: 'DELETE' });
    state.runs = state.runs.filter(item => item.id !== r.id);
    recountRunsAtLevel();
    render();
    toast(`${r.file} deleted permanently`);
  }

  // Run details card (view mode): the Original prompt box ends level with the bottom of the video, and
  // "What worked well" starts level with "Benchmark results". Layout only.
  let runCardObserver = null;
  // One-column card: show "More below" until the reader reaches the bottom.
  function watchRunScroll(modal) {
    const update = () => modal.classList.toggle('at-bottom', modal.scrollTop + modal.clientHeight >= modal.scrollHeight - 8);
    if (!modal.dataset.scrollWatch) {
      modal.dataset.scrollWatch = '1';
      modal.addEventListener('scroll', update, { passive: true });
      modal.addEventListener('toggle', update, true); // a dropdown opening or closing changes the height
    }
    update();
  }
  // Browsers ignore a link's download attribute for files on another site (the videos live in
  // Supabase storage), so ask storage to send the file as an attachment under the run's name.
  function videoDownloadUrl(url, name) {
    try { const u = new URL(url); u.searchParams.set('download', name || ''); return u.toString(); } catch (e) { return url; }
  }
  // Scroll el to top over ms, fast at first and slowing gently into place (ease-out quint).
  // Stops if the reader scrolls or the card is replaced.
  function easeScroll(el, top, ms) {
    const from = el.scrollTop, dist = Math.min(top, el.scrollHeight - el.clientHeight) - from;
    if (Math.abs(dist) < 2) return;
    let stopped = false; const stop = () => { stopped = true; };
    el.addEventListener('wheel', stop, { once: true, passive: true });
    el.addEventListener('touchstart', stop, { once: true, passive: true });
    const t0 = performance.now();
    const step = now => {
      if (stopped || !el.isConnected) return;
      const p = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - p, 5);
      el.scrollTop = from + dist * e;
      if (p < 1) requestAnimationFrame(step);
      else { el.removeEventListener('wheel', stop); el.removeEventListener('touchstart', stop); }
    };
    requestAnimationFrame(step);
  }
  function alignRunCard() {
    const modal = $('#modal');
    if (modal && modal.classList.contains('modal-stack')) watchRunScroll(modal);
  }

  function exportCsv() {
    const rows = filteredRuns();
    const head = ['test_name', 'skill', 'level', 'runs_at_level', 'completion', 'fidelity', 'editable', 'quality', 'best', 'token_cost', 'uploaded'];
    const q = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
    const csv = [head.join(',')].concat(rows.map(r => [r.file, skillLabel(r), r.level, r.runsAtLevel, r.complete, r.fidelity, r.editable, r.quality, r.best ? 'yes' : 'no', r.tokens, r.date + ' ' + r.time].map(q).join(','))).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'aspect-runs.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Exported ${rows.length} run${rows.length === 1 ? '' : 's'} as CSV`);
  }

  async function saveSkills() {
    if (state.skillsSaving || !state.skillsEdit) return;
    const rows = state.skillsEdit.rows;
    const names = rows.filter(r => !r.removed).map(r => r.name.trim()).filter(Boolean);
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (dup) { toast(`Two skills are named “${dup}”. Rename one before saving.`); return; }
    const slugFor = name => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const slugs = names.map(slugFor);
    const duplicateSlug = slugs.find((slug, i) => slugs.indexOf(slug) !== i);
    if (duplicateSlug) { toast(`Two skills create the same URL name (“${duplicateSlug}”). Rename one before saving.`); return; }
    state.skillsSaving = true;
    render();
    let moved = 0;
    const api = window.ASPECT_SUPABASE;
    try {
      for (const row of rows) {
        if (row.skill && row.removed) {
          const deletedAt = new Date().toISOString();
          await api.request(`rest/v1/skills?id=eq.${encodeURIComponent(row.skill.id)}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
            body: JSON.stringify({ deleted_at: deletedAt, updated_at: deletedAt })
          });
          const onlySkill = activeRuns().filter(run => run.skillIds && run.skillIds.length === 1 && run.skillIds[0] === row.skill.id);
          if (onlySkill.length) {
            const ids = onlySkill.map(run => encodeURIComponent(run.id)).join(',');
            await api.request(`rest/v1/test_runs?id=in.(${ids})`, {
              method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
              body: JSON.stringify({ deleted_at: deletedAt })
            });
            moved += onlySkill.length;
          }
          continue;
        }
        const name = row.name.trim();
        if (!name) continue;
        const description = (row.desc || '').trim();
        const skillType = ['Pipeline', 'Technique', 'Workflow'].includes(row.skillType) ? row.skillType : 'Technique';
        if (row.skill) {
          if (name !== row.orig || skillType !== row.skill.skillType || description !== (row.skill.desc || '')) {
            await api.request(`rest/v1/skills?id=eq.${encodeURIComponent(row.skill.id)}`, {
              method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
              body: JSON.stringify({ name, slug: slugFor(name), description: description || null, skill_type: skillType, updated_at: new Date().toISOString() })
            });
          }
        } else {
          await api.request('rest/v1/skills', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
            body: JSON.stringify({
              id: crypto.randomUUID(), slug: slugFor(name), name, description: description || null, skill_type: skillType,
              owner: state.authUser.email || null, status: 'draft'
            })
          });
        }
      }
      await loadDashboardData(state.authUser);
      state.skillsEdit = null;
      render();
      toast('Skills saved' + (moved ? ` · ${moved} run${moved === 1 ? '' : 's'} moved to Recently deleted` : ''));
    } catch (error) {
      toast(`Could not save all skill changes: ${error.message || 'try again.'}`);
    } finally {
      state.skillsSaving = false;
      render();
    }
  }

  let quietSkillFocus = false; // set while Review run moves focus to the skills field, so the list stays closed
  function reviewUpload() {
    const u = state.upload;
    resetAutoFields(u);
    u.errors = validateUpload(u);
    state.openMenu = null;
    const first = Object.keys(u.errors)[0];
    render();
    if (first) { const el = { skills: '#up-skill-q', video: '#dropzone', complete: '[data-action="up-complete"]', editable: '[data-action="up-editable"]', fidelity: '#up-fidelity', quality: '#up-quality' }[first]; if ($(el)) { quietSkillFocus = true; $(el).focus(); quietSkillFocus = false; } return; }
    u.step = 2; render(); window.scrollTo(0, 0);
  }

  const sameSkillSet = (a, b) => a.slice().sort().join('|') === b.slice().sort().join('|');

  async function saveBestRun(run) {
    if (!run.skillIds || !run.skillIds.length) return;
    await window.ASPECT_SUPABASE.request('rest/v1/best_runs?on_conflict=skill_id%2Clevel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(run.skillIds.map(skillId => ({ skill_id: skillId, level: run.level, run_id: run.id })))
    });
  }

  async function uploadRun() {
    const u = state.upload;
    if (u.saving) return;
    if (!u.video || !u.video.file) {
      toast('Choose an MP4 or MOV for this test run.');
      return;
    }
    const v = nextVersion(u);
    const runId = crypto.randomUUID();
    const storageKey = `${state.authUser.id}/${runId}/output.${videoExtension(u.video.file)}`;
    const projectFile = u.project && u.project.file;
    const projectKey = projectFile ? `${state.authUser.id}/${runId}/project.${/\.zip$/i.test(projectFile.name) ? 'zip' : 'aep'}` : null;
    let skillIds = [];
    const createdSkillIds = [];
    const matchingRuns = activeRuns().filter(r => r.level === u.level && sameSkillSet(r.skills, u.skills));
    const target = matchingRuns.find(r => r.best) || matchingRuns[0] || null;
    u.saving = true;
    render();
    let fileUploaded = false;
    let projectAttempted = false;
    let runAttempted = false;
    try {
      await window.ASPECT_SUPABASE.uploadVideo(storageKey, u.video.file);
      fileUploaded = true;
      if (projectFile) {
        projectAttempted = true;
        await window.ASPECT_SUPABASE.uploadProject(projectKey, projectFile);
      }
      // Skills typed in as new are added to the skills table first (same insert Edit skills
      // uses: Technique tier, draft status), so the run can be linked to them.
      for (const name of u.skills) {
        if (state.skills.some(skill => skill.name === name)) continue;
        const desc = (u.newSkillDescs[name] || '').trim();
        const skill = { id: crypto.randomUUID(), name, skillType: 'Technique', desc, status: 'draft', tests: '000', levels: [], best: '—', cost: '—', last: '—' };
        createdSkillIds.push(skill.id);
        await window.ASPECT_SUPABASE.request('rest/v1/skills', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ id: skill.id, slug: skillKey(name), name, description: desc || null, skill_type: skill.skillType, owner: state.authUser.email || null, status: skill.status })
        });
        state.skills.push(skill);
        state.skills.sort((a, b) => a.name.localeCompare(b.name));
      }
      skillIds = u.skills.map(name => state.skills.find(skill => skill.name === name).id);
      runAttempted = true;
      const saved = await window.ASPECT_SUPABASE.request('rest/v1/test_runs?select=*', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({
          id: runId,
          file_name: u.video.name,
          level: u.level,
          version: v,
          original_prompt: u.prompt.trim(),
          video_storage_key: storageKey,
          video_content_type: videoContentType(u.video.file),
          ...(projectFile ? {
            project_storage_key: projectKey,
            project_file_name: projectFile.name,
            project_content_type: /\.zip$/i.test(projectFile.name) ? 'application/zip' : 'application/octet-stream',
            project_size_bytes: projectFile.size
          } : {}),
          duration_seconds: u.video.duration,
          token_count: Number.isNaN(toNumber(u.tokens)) ? null : toNumber(u.tokens),
          complete: u.complete === 'Pass',
          editable: u.editable === 'Yes',
          fidelity_percent: fidelityValue(u),
          quality_score: qualityValue(u),
          uploaded_at: new Date(`${u.uploaded}T12:00:00`).toISOString(),
          // Feedback from step 2 is saved with the run (same columns the details card edits).
          liked_feedback: u.liked.trim(),
          change_feedback: u.change.trim(),
          feedback_submitted_at: u.liked.trim() || u.change.trim() ? new Date().toISOString() : null
        })
      });
      await window.ASPECT_SUPABASE.request('rest/v1/run_skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(skillIds.map(skillId => ({ run_id: runId, skill_id: skillId })))
      });
      const row = Array.isArray(saved) ? saved[0] : saved;
      const uploadedAt = new Date(row.uploaded_at);
      const run = {
        id: row.id, file: row.file_name, skills: u.skills.slice(), skillIds, version: row.version, level: row.level,
        runsAtLevel: runsAtLevelValue(u), complete: row.complete ? 'Pass' : 'Fail', fidelity: `${row.fidelity_percent}%`,
        editable: row.editable ? 'Yes' : 'No', quality: `${row.quality_score} / 5`, best: false,
        tokens: row.token_count == null ? '—' : Number(row.token_count).toLocaleString('en-US'), cost: '—',
        duration: row.duration_seconds == null ? '0:00' : fmtDuration(Number(row.duration_seconds)),
        date: uploadedAt.toISOString().slice(0, 10), time: nowTime(uploadedAt), uploadedMs: uploadedAt.getTime(), deletedMs: null, prompt: row.original_prompt,
        liked: row.liked_feedback || '', change: row.change_feedback || '', deleted: false, daysLeft: null, storageKey,
        projectKey: row.project_storage_key || null, projectName: row.project_file_name || null,
        videoUrl: await window.ASPECT_SUPABASE.signedVideoUrl(storageKey).catch(() => null)
      };
      state.runs.unshift(run);
      recountRunsAtLevel();
      u.runId = run.id;
      u.saving = false;
      if (target) { u.compareId = target.id; u.step = 4; toast('Run uploaded'); render(); window.scrollTo(0, 0); }
      else finishUpload('First run uploaded. Compare a second run at this skill and level to choose Best.');
    } catch (error) {
      // A failed response does not prove an insert failed. Delete by our generated
      // ID before removing attachments, even if the insert response was lost.
      let runCleanupSucceeded = !runAttempted;
      if (runAttempted) {
        try {
          await window.ASPECT_SUPABASE.request(`rest/v1/test_runs?id=eq.${encodeURIComponent(runId)}`, { method: 'DELETE' });
          runCleanupSucceeded = true;
        } catch { /* Keep any newly created skill if its run could not be removed. */ }
      }
      if (runCleanupSucceeded) {
        for (const skillId of createdSkillIds) {
          try {
            const links = await window.ASPECT_SUPABASE.request(`rest/v1/run_skills?select=run_id&skill_id=eq.${encodeURIComponent(skillId)}`);
            if (Array.isArray(links) && links.length) continue;
            const deletedAt = new Date().toISOString();
            await window.ASPECT_SUPABASE.request(`rest/v1/skills?id=eq.${encodeURIComponent(skillId)}`, {
              method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
              body: JSON.stringify({ deleted_at: deletedAt, updated_at: deletedAt })
            });
            state.skills = state.skills.filter(skill => skill.id !== skillId);
          } catch { /* Leave the draft skill in place if safe cleanup is unavailable. */ }
        }
      }
      let cleanupFailed = !runCleanupSucceeded;
      if (runCleanupSucceeded) {
        if (projectAttempted) await window.ASPECT_SUPABASE.deleteProject(projectKey).catch(() => { cleanupFailed = true; });
        if (fileUploaded) await window.ASPECT_SUPABASE.deleteVideo(storageKey).catch(() => { cleanupFailed = true; });
      }
      u.saving = false;
      render();
      toast(`Could not save this run: ${error.message || 'check the connection and try again.'}${cleanupFailed ? ` Cleanup could not finish; ask an admin to check run ${runId} before retrying.` : ''}`);
    }
  }

  async function pickBest(choice) {
    const u = state.upload;
    const run = findRun(u.runId);
    const target = findRun(u.compareId);
    try {
      const winner = choice === 'new' ? run : target;
      if (!winner) throw new Error('The run to mark Best is no longer available.');
      await saveBestRun(winner);
      state.runs.forEach(item => {
        if (item.level === winner.level && item.skillIds && winner.skillIds.some(id => item.skillIds.includes(id))) item.best = false;
      });
      winner.best = true;
      finishUpload(choice === 'new' ? 'Run uploaded and set as Best' : 'Run uploaded');
    } catch (error) {
      toast(`Could not save the best-run choice: ${error.message || 'try again.'}`);
    }
  }

  // Leave the upload flow once the run is saved (and Best picked, if there was a comparison).
  function finishUpload(message) {
    const u = state.upload;
    const run = findRun(u.runId);
    releaseVideo(u);
    state.upload = freshUpload();
    go('#/overview');
    if (run) toast(message || 'Run uploaded', { label: 'View', fn: () => go('#/overview/' + run.id) });
  }

  function handleAction(el, e) {
    const a = el.dataset.action;
    const val = el.dataset.value;
    const u = state.upload;
    switch (a) {
      case 'sign-out':
        // Ask first; the sign-out itself is unchanged and only runs after confirming.
        state.confirm = {
          icon: 'logOut', title: 'Sign out of Aspect?', ok: 'Sign out',
          body: 'You’ll need to sign in again to view runs or upload tests. Any upload in progress will be lost.',
          fn: () => {
            state.confirm = null;
            window.ASPECT_SUPABASE.signOut().finally(() => {
              state.authUser = null; state.runs = []; state.skills = []; readyStills.clear(); state.authError = ''; render();
            });
          }
        };
        renderModal();
        break;
      case 'range': state.overview.range = val; render(); break;
      case 'toggle-menu': {
        const key = el.dataset.key;
        state.openMenu = state.openMenu === key ? null : key;
        render();
        if (state.openMenu) {
          const search = document.querySelector('.menu .menu-search input');
          const first = document.querySelector('.menu .menu-item');
          if (key === 'up-skills') $('#up-skill-q').focus(); else (search || first) && (search || first).focus();
        }
        break;
      }
      case 'set': {
        setPath(el.dataset.path, val);
        if (el.dataset.path.startsWith('activity.')) state.activity.page = 1;
        if (!('keepOpen' in el.dataset)) { const key = state.openMenu; state.openMenu = null; render(); const b = document.getElementById('dd-' + key); b && b.focus(); }
        else render();
        break;
      }
      case 'toggle-skill-filter': {
        const v = state[el.dataset.scope];
        v.skills = v.skills.includes(val) ? v.skills.filter(s => s !== val) : v.skills.concat(val);
        if ('page' in v) v.page = 1;
        render(); break;
      }
      case 'clear-activity': Object.assign(state.activity, { q: '', type: 'All', date: 'Last 30 days', page: 1 }); render(); break;
      case 'activity-more': {
        const before = document.querySelectorAll('.act-list .act-item').length;
        state.activity.page += 1; render();
        const next = document.querySelectorAll('.act-list .act-item')[before]; // keep keyboard users in place
        if (next) next.focus({ preventScroll: true });
        break;
      }
      case 'clear-skill-filter': state[el.dataset.scope].skills = []; render(); break;
      case 'clear-filters': {
        const v = state[el.dataset.scope];
        Object.assign(v, { q: '', skills: [], skillSearch: '', level: 'All', quality: 'Any', date: 'All time', sort: 'Newest' });
        if ('page' in v) v.page = 1;
        render(); break;
      }
      case 'page': state[el.dataset.scope].page = Number(val); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); break;
      case 'export-csv': exportCsv(); break;
      case 'open-run':
        if (e.target.closest('a')) return; // the link inside the row handles navigation
        go('#/' + state.route.page + '/' + el.dataset.id); break;
      case 'scrim': if (e.target === el) closeModal(); break;
      case 'close-modal': closeModal(); break;
      case 'run-scroll-more': {
        const modal = el.closest('.modal');
        modal.scrollBy({ top: modal.clientHeight * 0.7, behavior: 'smooth' });
        break;
      }
      case 'run-copy-prompt': {
        const r = findRun(state.route.id);
        const text = r && runSuggestedPrompt(r);
        const fail = () => toast('Could not copy. Select the text and copy it instead.');
        if (text && navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Suggested prompt copied'), fail);
        else fail();
        break;
      }
      case 'run-edit': {
        const r = findRun(state.route.id);
        if (r) {
          startRunEdit(r); renderModal(); const f = $('#re-prompt'); f && f.focus({ preventScroll: true });
          // Glide down so the editable fields start at the top of the card (instant if reduced motion is on).
          const m = $('#modal'), start = $('#re-start');
          if (m && start) {
            const top = m.scrollTop + start.getBoundingClientRect().top - m.getBoundingClientRect().top - 28;
            const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (calm) m.scrollTop = top; else easeScroll(m, top, 700);
          }
        }
        break;
      }
      case 'run-edit-set': if (state.runEdit) { state.runEdit[el.dataset.key] = val; state.runEdit.v++; renderModal(); const b = document.querySelector(`[data-action="run-edit-set"][data-key="${el.dataset.key}"][data-value="${val}"]`); b && b.focus(); } break;
      case 'run-edit-cancel': state.runEdit = null; renderModal(); { const b = document.querySelector('.modal-edit'); b && b.focus(); } break;
      case 'run-edit-save': saveRunEdit(); break;
      case 'play': togglePlayer(el.dataset.id); break;
      case 'real-play': {
        const card = el.closest('[data-real-player]') || document.querySelector('[data-real-player]');
        const v = card && card.querySelector('video');
        if (!v) break;
        if (v.paused || v.ended) { card.querySelector('.real-video').classList.remove('show-controls'); v.play().catch(() => toast('This video format can’t be played in your browser.')); }
        else v.pause();
        break;
      }
      case 'real-seek': {
        const card = el.closest('[data-real-player]') || document.querySelector('[data-real-player]');
        const v = card && card.querySelector('video');
        if (!v || !isFinite(v.duration)) break;
        const r = el.getBoundingClientRect();
        v.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * v.duration;
        break;
      }
      case 'download': toast('Sample run: there is no video file to download yet.'); break;
      case 'download-project': {
        const r = state.runs.find(x => x.id === el.dataset.id);
        if (!r || !r.projectKey) break;
        window.ASPECT_SUPABASE.signedProjectUrl(r.projectKey)
          .then(url => { window.location.href = videoDownloadUrl(url, r.projectName || ''); })
          .catch(() => toast('Couldn’t get the After Effects project. Try again.'));
        break;
      }
      case 'delete-run': {
        const r = findRun(el.dataset.id);
        askConfirm({ title: 'Delete this test run?', body: 'If not restored within 30 days, this run will be permanently deleted along with its benchmark results and feedback.', ok: 'Delete',
          fn: () => { deleteRun(r); state.confirm = null; go('#/archive'); } });
        break;
      }
      case 'restore': {
        const r = findRun(el.dataset.id);
        setRunDeleted(r, false).then(() => toast(`Restored ${r.file} to the archive`, { label: 'View', fn: () => go('#/archive/' + r.id) }))
          .catch(error => toast(`Could not restore run: ${error.message || 'try again.'}`));
        break;
      }
      case 'delete-forever': {
        const r = findRun(el.dataset.id);
        askConfirm({ title: 'Delete forever?', body: `${r.file} and its benchmark results and feedback will be removed now. This can't be undone.`, ok: 'Delete forever',
          fn: async () => {
            try { await permanentlyDeleteRun(r); state.confirm = null; go('#/deleted'); }
            catch (error) { state.confirm = null; render(); toast(`Could not permanently delete run: ${error.message || 'try again.'}`); }
          } });
        break;
      }
      case 'delete-all': {
        const n = deletedRuns().length;
        askConfirm({ title: `Delete all ${n} videos?`, body: "Every video in Recently deleted will be removed now, along with its benchmark results and feedback. This can't be undone.", ok: 'Delete all',
          fn: async () => {
            try {
              for (const run of deletedRuns().slice()) await permanentlyDeleteRun(run);
              state.confirm = null; render(); toast(`${n} videos deleted permanently`);
            } catch (error) { state.confirm = null; render(); toast(`Some videos could not be deleted: ${error.message || 'try again.'}`); }
          } });
        break;
      }
      case 'confirm-cancel': if (e.target === el || el.tagName === 'BUTTON') { state.confirm = null; renderModal(); } break;
      case 'confirm-ok': { const fn = state.confirm.fn; fn(); renderModal(); break; }

      case 'edit-skills':
        state.skillsEdit = { rows: state.skills.map(s => ({ skill: s, name: s.name, orig: s.name, desc: s.desc || '', skillType: s.skillType || 'Technique', removed: false })) };
        render(); { const f = $('.skills-table .name-input'); f && f.focus(); } break;
      case 'clear-skills-search': state.skillsView.q = ''; render(); { const i = $('#skills-q'); i && i.focus(); } break;
      case 'cancel-edit': state.skillsEdit = null; render(); break;
      case 'save-skills': saveSkills(); break;
      case 'remove-skill': {
        const i = Number(el.dataset.index); const row = state.skillsEdit.rows[i];
        if (!row.skill) { state.skillsEdit.rows.splice(i, 1); render(); break; } // unsaved new row: nothing to lose
        const name = row.orig;
        const only = activeRuns().filter(r => r.skills.length === 1 && r.skills[0] === name).length;
        const shared = activeRuns().filter(r => r.skills.length > 1 && r.skills.includes(name)).length;
        const runs = n => `${n} test run${n === 1 ? '' : 's'}`;
        const body = (only ? `${runs(only)} tagged only with ${name} will move to Recently deleted when you save changes.` : `No test runs are tagged only with ${name}.`) +
          (shared ? ` ${runs(shared)} that also include other skills will stay in the archive.` : '');
        askConfirm({ title: `Remove “${name}”?`, body, ok: 'Remove skill',
          fn: () => {
            row.removed = true; state.confirm = null; render();
            const undo = document.querySelector(`[data-action="undo-remove"][data-index="${i}"]`); undo && undo.focus();
          } });
        break;
      }
      case 'undo-remove': state.skillsEdit.rows[Number(el.dataset.index)].removed = false; render(); break;
      case 'add-skill': {
        // New rows go at the top, right under the button, so there's no scrolling to reach them.
        state.skillsEdit.rows.unshift({ skill: null, name: '', orig: '', desc: '', skillType: 'Technique', removed: false });
        render(); const f = $('#skill-name-0'); f && f.focus(); break;
      }

      case 'focus-skill-input':
        // Clicking the box or the search field opens the list (the field may already have
        // focus from Review run, which leaves the list closed so the error stays visible).
        if (e.target === el || e.target.id === 'up-skill-q') { if (e.target === el) $('#up-skill-q').focus(); if (state.openMenu !== 'up-skills') { state.openMenu = 'up-skills'; render(); $('#up-skill-q').focus(); } }
        break;
      case 'up-toggle-skill':
        u.skills = u.skills.includes(val) ? u.skills.filter(s => s !== val) : u.skills.concat(val);
        u.skillQuery = ''; render(); $('#up-skill-q').focus(); break;
      case 'up-remove-skill': u.skills = u.skills.filter(s => s !== val); render(); $('#up-skill-q').focus(); break;
      case 'up-add-skill': {
        const q = u.skillQuery.trim() ? skillDisplayName(u.skillQuery) : '';
        if (!q) { toast('Type a skill name in the field, then add it.'); $('#up-skill-q').focus(); break; }
        if (!u.skills.includes(q)) u.skills.push(q);
        u.skillQuery = ''; render(); $('#up-skill-q').focus(); break;
      }
      case 'up-level': u.level = val; u.touched.level = true; render(); break;
      case 'up-browse': $('#file-video').click(); break;
      case 'up-remove-video': releaseVideo(u); u.video = null; render(); { const d = $('#dropzone'); d && d.focus(); } break;
      case 'up-browse-project': $('#file-project').click(); break;
      case 'up-remove-project': u.project = null; render(); { const d = $('#projectzone'); d && d.focus(); } break;
      case 'open-date': {
        const input = $('#up-uploaded');
        if (input && e.target !== input && input.showPicker) { try { input.showPicker(); } catch (err) { input.focus(); } }
        break;
      }
      case 'up-complete': u.complete = val; u.touched.complete = true; delete u.errors.complete; render(); break;
      case 'up-editable': u.editable = val; u.touched.editable = true; delete u.errors.editable; render(); break;
      case 'up-cancel': {
        if (u.saving) break; // leaving mid-upload could leave a half-saved run
        if (u.runId) { // the run (with its feedback) is already uploaded; only the Best pick is skipped
          askConfirm({ title: 'Leave without comparing?', body: 'Your test run and feedback are already uploaded. Best stays as it is for this skill and level.', ok: 'Leave', icon: 'x',
            fn: () => { state.confirm = null; finishUpload('Run uploaded'); } });
          break;
        }
        const reset = () => { releaseVideo(u); state.upload = freshUpload(); state.confirm = null; go('#/overview'); };
        askConfirm({ title: 'Discard this test run?',
          body: 'Your progress won’t be saved.',
          ok: 'Discard', icon: 'x', fn: reset });
        break;
      }
      case 'up-goto': if (u.saving) break; u.step = Number(val); render(); window.scrollTo(0, 0); break;
      case 'up-upload': uploadRun(); break;
      case 'up-pick': pickBest(val); break;
      case 'up-suggest':
        if (!u.change.trim()) break; // needs feedback on what to change first
        u.improved = buildSuggestedPrompt(u);
        u.suggested = true; render();
        { const sec = $('#suggested'); sec && sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
        break;
      case 'up-edit-prompt': u.editingPrompt = !u.editingPrompt; render(); if (u.editingPrompt) $('#up-improved').focus(); break;
      case 'up-copy-prompt': {
        const fail = () => toast('Could not copy. Select the text and copy it instead.');
        if (navigator.clipboard) navigator.clipboard.writeText(u.improved || buildSuggestedPrompt(u)).then(() => toast('Improved prompt copied'), fail);
        else fail();
        break;
      }
      default: break;
    }
  }

  /* --------------------------------------------------------------- events */

  // Table-header tips: pin the tooltip to the viewport under the column name, so the
  // table's sideways-scroll box can't cut it off when there are only a few rows.
  const placeHeadTip = e => {
    const wrap = e.target.closest && e.target.closest('.th-tip');
    if (!wrap) return;
    const btn = wrap.querySelector('.th-label').getBoundingClientRect(), tip = wrap.querySelector('.tooltip');
    tip.style.position = 'fixed';
    tip.style.left = Math.max(8, Math.min(btn.left - 12, window.innerWidth - tip.offsetWidth - 8)) + 'px';
    tip.style.top = (btn.bottom + 10) + 'px';
  };
  document.addEventListener('mouseover', placeHeadTip);
  document.addEventListener('focusin', placeHeadTip);
  // Collapsible sidebar (wide screens). The choice is remembered in this browser only.
  const COLLAPSE_KEY = 'aspect.sidebarCollapsed';
  function setSidebarCollapsed(collapsed) {
    document.getElementById('app').classList.toggle('sidebar-collapsed', collapsed);
    const btn = $('#collapse-btn');
    const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    btn.setAttribute('aria-label', label); btn.title = label;
    btn.setAttribute('aria-expanded', String(!collapsed));
    // Icons alone need their names on hover.
    document.querySelectorAll('.sidebar .nav-item').forEach(a => {
      if (collapsed) a.title = a.querySelector('.nav-label').textContent; else a.removeAttribute('title');
    });
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0'); } catch { /* storage blocked */ }
  }
  let startCollapsed = false;
  try { startCollapsed = localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { /* storage blocked */ }
  if (startCollapsed) setSidebarCollapsed(true);
  $('#collapse-btn').addEventListener('click', () => setSidebarCollapsed(!document.getElementById('app').classList.contains('sidebar-collapsed')));

  // Account menu in the sidebar: the button toggles it; a click elsewhere, Sign out or Escape closes it.
  document.addEventListener('click', e => {
    const menu = $('#profile-menu');
    if (!menu) return;
    if (e.target.closest('#profile-btn')) setProfileMenu(menu.hidden);
    else if (!menu.hidden && (!e.target.closest('#profile-menu') || e.target.closest('#sign-out'))) setProfileMenu(false);
  });
  document.addEventListener('keydown', e => {
    const menu = $('#profile-menu');
    if (e.key === 'Escape' && menu && !menu.hidden) { e.stopImmediatePropagation(); setProfileMenu(false); $('#profile-btn').focus(); }
  }, true);

  document.addEventListener('click', e => {
    if (state.openMenu && !e.target.closest('.dd-wrap')) { state.openMenu = null; render(); }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    if (el.closest('.is-dimmed')) return;
    handleAction(el, e);
  });

  document.addEventListener('submit', e => {
    if (e.target.id === 'upload-form') { e.preventDefault(); reviewUpload(); }
    if (e.target.id === 'sign-in-form') { e.preventDefault(); submitSignIn(e.target); }
  });

  // Jump each archive thumbnail to 3 seconds in once the length is known (the middle, for clips of 3 seconds or less).
  document.addEventListener('loadedmetadata', e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !v.classList.contains('vcard-still')) return;
    if (Number.isFinite(v.duration) && v.duration > 0) v.currentTime = v.duration > 3 ? 3 : v.duration / 2;
  }, true);
  document.addEventListener('loadeddata', e => {
    const v = e.target;
    if (v instanceof HTMLVideoElement && v.parentElement && v.parentElement.classList.contains('real-video')) v.parentElement.classList.add('is-loaded');
  }, true);
  document.addEventListener('seeked', e => {
    if (!(e.target instanceof HTMLVideoElement) || !e.target.classList.contains('vcard-still')) return;
    e.target.classList.add('is-ready');
    readyStills.set(e.target.dataset.src, e.target);
    saveThumb(e.target);
  }, true);
  // If storage won't share the video for saving (no CORS), load it the plain way instead.
  document.addEventListener('error', e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !v.classList.contains('vcard-still') || !v.hasAttribute('crossorigin')) return;
    v.removeAttribute('crossorigin'); v.src = v.dataset.src;
  }, true);

  // Runs and quality chart: Left/Right (and Home/End) move between days.
  document.addEventListener('keydown', e => {
    const col = e.target.closest && e.target.closest('.rq-col');
    if (!col || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const cols = [...col.parentElement.children];
    const i = cols.indexOf(col);
    const next = cols[e.key === 'Home' ? 0 : e.key === 'End' ? cols.length - 1 : Math.max(0, Math.min(cols.length - 1, i + (e.key === 'ArrowLeft' ? -1 : 1)))];
    e.preventDefault();
    cols.forEach(c => { c.tabIndex = c === next ? 0 : -1; });
    next.focus();
  });
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.classList.contains('per-page-input')) {
      const digits = el.value.replace(/\D/g, '');
      if (digits !== el.value) el.value = digits;
      const n = Number(digits), pv = state[el.dataset.scope];
      if (Number.isInteger(n) && n >= 1 && n <= MAX_PER_PAGE && n !== pv.perPage) {
        pv.perPage = n; pv.page = 1; render();
      }
      return;
    }
    if (el.dataset.bind) {
      const [scope, key] = el.dataset.bind.split('.');
      state[scope][key] = el.value;
      if (scope === 'upload' && state.upload.errors[key]) { delete state.upload.errors[key]; el.classList.remove('is-invalid'); el.removeAttribute('aria-invalid'); const df = el.closest('.date-field'); if (df) df.classList.remove('is-invalid'); const fe = el.closest('.field') && el.closest('.field').querySelector('.field-error'); if (fe) fe.remove(); }
      if (scope === 'upload') refreshRecorded();
      if (el.id === 'up-change') { // Suggest prompt unlocks once there's feedback on what to change
        const b = document.getElementById('up-suggest'), has = !!el.value.trim();
        if (b) { b.disabled = !has; b.title = has ? '' : 'Add areas for improvement first'; }
      }
      if (el.id === 'up-uploaded') { const t = document.getElementById('up-uploaded-text'); if (t) t.textContent = uploadedText(state.upload); }
      if ('page' in state[scope] && key === 'q') state[scope].page = 1;
      if (el.dataset.bind === 'upload.skillQuery') state.openMenu = 'up-skills';
      if ('live' in el.dataset) render();
    } else if (el.dataset.bindSkill != null) {
      state.skillsEdit.rows[Number(el.dataset.bindSkill)].name = el.value;
    } else if (el.dataset.bindSkillDesc != null) {
      state.skillsEdit.rows[Number(el.dataset.bindSkillDesc)].desc = el.value;
    } else if (el.dataset.runEdit != null && state.runEdit) {
      state.runEdit[el.dataset.runEdit] = el.value;
      if (state.runEdit.errors[el.dataset.runEdit]) { delete state.runEdit.errors[el.dataset.runEdit]; el.classList.remove('is-invalid'); el.removeAttribute('aria-invalid'); }
    } else if (el.dataset.newSkillDesc != null) {
      state.upload.newSkillDescs[el.dataset.newSkillDesc] = el.value;
    }
  });

  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.skillType != null && state.skillsEdit) {
      state.skillsEdit.rows[Number(el.dataset.skillType)].skillType = el.value;
    }
  });

  document.addEventListener('keydown', e => {
    const t = e.target;
    if (e.key === 'Escape') {
      if (state.confirm) { state.confirm = null; renderModal(); }
      else if (state.openMenu) { const key = state.openMenu; state.openMenu = null; render(); const b = document.getElementById('dd-' + key) || $('#up-skill-q'); b && b.focus(); }
      else if (state.route.id) closeModal();
      return;
    }
    if (t.id === 'up-skill-q') {
      const u = state.upload;
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = u.skillQuery.trim();
        if (!q) return;
        const name = skillDisplayName(q);
        if (!u.skills.includes(name)) u.skills.push(name);
        u.skillQuery = ''; render();
      } else if (e.key === 'Backspace' && !t.value && u.skills.length) {
        u.skills.pop(); render();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault(); state.openMenu = 'up-skills'; render(); const f = document.querySelector('.ms-menu .menu-item'); f && f.focus();
      }
      return;
    }
    if (t.id === 'dropzone' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); $('#file-video').click(); return; }
    if (t.id === 'projectzone' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); $('#file-project').click(); return; }
    // Arrow navigation within open menus
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && t.closest && t.closest('.menu')) {
      e.preventDefault();
      const items = Array.from(t.closest('.menu').querySelectorAll('.menu-item, input'));
      const i = items.indexOf(t);
      const next = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
      next && next.focus();
    }
    // Keep focus inside an open dialog
    if (e.key === 'Tab' && !$('#modal-root').hidden) {
      const scope = $('#confirm') || $('#modal');
      if (!scope) return;
      const f = Array.from(scope.querySelectorAll('button, a[href], input, textarea, [tabindex]:not([tabindex="-1"])')).filter(x => !x.disabled);
      if (!f.length) return;
      if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === scope)) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });

  // Per page: snap back to a valid value when the field loses focus.
  document.addEventListener('focusout', e => {
    if (!e.target.classList || !e.target.classList.contains('per-page-input')) return;
    if (redrawing) return;
    const n = Math.round(Number(e.target.value));
    const v = state[e.target.dataset.scope];
    const clamped = Number.isFinite(n) && e.target.value !== '' ? Math.min(MAX_PER_PAGE, Math.max(1, n)) : v.perPage;
    if (clamped !== v.perPage) { v.perPage = clamped; v.page = 1; render(); }
    else e.target.value = v.perPage;
  });
  document.addEventListener('keydown', e => {
    if (!e.target.classList || !e.target.classList.contains('per-page-input')) return;
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const v = state[e.target.dataset.scope];
      const n = Math.min(MAX_PER_PAGE, Math.max(1, v.perPage + (e.key === 'ArrowUp' ? 1 : -1)));
      if (n !== v.perPage) { v.perPage = n; v.page = 1; render(); }
    }
  });

  document.addEventListener('focusin', e => {
    if (e.target.id === 'up-skill-q' && !quietSkillFocus && state.openMenu !== 'up-skills') { state.openMenu = 'up-skills'; render(); }
  });

  // File inputs and drag & drop for the upload step
  // The chosen file stays playable (Review & upload) until it is replaced,
  // removed, or the upload is finished or discarded.
  function releaseVideo(u) { if (u && u.video && u.video.url) URL.revokeObjectURL(u.video.url); }
  function setProject(file) {
    if (!file) return;
    if (!/\.(aep|zip)$/i.test(file.name)) { toast('Upload an After Effects project (.aep) or a .zip of it.'); return; }
    if (file.size <= 0 || file.size > 50 * 1024 * 1024) { toast('Choose a non-empty project file no larger than 50 MB.'); return; }
    state.upload.project = { name: file.name, size: file.size, file }; render();
  }

  function setVideo(file) {
    if (!file) return;
    const extension = videoExtension(file);
    const mimeType = String(file.type || '').toLowerCase();
    const validType = !mimeType || (extension === 'mp4' && mimeType === 'video/mp4') ||
      (extension === 'mov' && ['video/quicktime', 'video/x-quicktime'].includes(mimeType));
    if (!extension || !validType) { toast('Upload an MP4 or MOV file.'); return; }
    releaseVideo(state.upload);
    const video = { name: file.name, size: file.size, file, thumb: null, duration: null, loading: true, url: URL.createObjectURL(file) };
    state.upload.video = video; render();
    makeThumbnail(file).then(({ thumb, duration }) => {
      Object.assign(video, { thumb, duration, loading: false });
      if (state.upload.video === video) render();
    });
  }

  // Grab a frame from the selected video in the browser for the preview.
  // Resolves without a thumbnail if the browser can't decode the file.
  function makeThumbnail(file) {
    return new Promise(resolve => {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      let done = false, tries = 0;
      const finish = (thumb, duration) => {
        if (done) return; done = true;
        URL.revokeObjectURL(url); v.removeAttribute('src'); v.load();
        resolve({ thumb, duration: isFinite(duration) ? duration : null });
      };
      const capture = () => {
        try {
          const w = 480, h = Math.round(w * (v.videoHeight / v.videoWidth || 9 / 16));
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          const ctx = c.getContext('2d');
          ctx.drawImage(v, 0, 0, w, h);
          // A frame that isn't decoded yet draws as solid black: try a later frame.
          const px = ctx.getImageData(0, 0, w, h).data;
          let sum = 0; for (let k = 0; k < px.length; k += 400) sum += px[k] + px[k + 1] + px[k + 2];
          if (sum === 0 && tries++ < 3) { v.currentTime = Math.min(v.duration - 0.05, v.currentTime + 0.5); return; }
          finish(sum === 0 ? null : c.toDataURL('image/jpeg', 0.82), v.duration);
        } catch (e) { finish(null, v.duration); }
      };
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.addEventListener('loadedmetadata', () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); });
      v.addEventListener('seeked', () => setTimeout(capture, 120));
      v.addEventListener('error', () => finish(null, null));
      setTimeout(() => finish(null, v.duration), 6000);
      v.src = url;
    });
  }

  $('#file-video').addEventListener('change', e => { setVideo(e.target.files[0]); e.target.value = ''; });
  $('#file-project').addEventListener('change', e => { setProject(e.target.files[0]); e.target.value = ''; });
  document.addEventListener('dragover', e => {
    const dz = e.target.closest && e.target.closest('#dropzone, #projectzone');
    if (dz) { e.preventDefault(); dz.classList.add('is-drag'); }
  });
  document.addEventListener('dragleave', e => {
    const dz = e.target.closest && e.target.closest('#dropzone, #projectzone');
    if (dz && !dz.contains(e.relatedTarget)) dz.classList.remove('is-drag');
  });
  document.addEventListener('drop', e => {
    const dz = e.target.closest && e.target.closest('#dropzone, #projectzone');
    if (!dz) return;
    e.preventDefault(); dz.classList.remove('is-drag');
    (dz.id === 'projectzone' ? setProject : setVideo)(e.dataTransfer.files[0]);
  });

  // While a video plays, moving the cursor over the frame brings the play/pause
  // button back; it fades again after a moment without movement.
  let hoverVideo = null, hoverTimer = null;
  document.addEventListener('mousemove', e => {
    const v = e.target.closest && e.target.closest('.video[data-player]');
    if (hoverVideo && hoverVideo !== v) hoverVideo.classList.remove('show-controls');
    hoverVideo = v;
    clearTimeout(hoverTimer);
    if (!v) return;
    v.classList.add('show-controls');
    hoverTimer = setTimeout(() => v.classList.remove('show-controls'), 2000);
  });

  ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'seeked'].forEach(type =>
    document.addEventListener(type, e => { const card = e.target.closest && e.target.closest('[data-real-player]'); if (card) syncRealPlayer(card); }, true));

  // Storyboards live in js/storyboards.js; these are the pieces of this file they reuse.
  window.ASPECT_STORYBOARDS.init({ state, render, go, esc, ic, tag, toast, askConfirm, freshUpload, padSkillNumber, skeletonView });

  window.addEventListener('hashchange', onRoute);
  window.addEventListener('resize', balanceSkillsTable);
  window.addEventListener('resize', () => alignRunCard());
  window.addEventListener('resize', fitSkillRows);
  if (!location.hash) history.replaceState(null, '', '#/overview');
  // Stay signed in across a refresh of the same tab (see restoreSession in supabase.js).
  const IDLE_MESSAGE = 'You were signed out after 30 minutes of inactivity.';
  state.authRestoring = !!window.ASPECT_SUPABASE.currentUser();
  onRoute();
  window.ASPECT_SUPABASE.restoreSession().then(async ({ user, reason }) => {
    if (reason === 'idle') state.authError = IDLE_MESSAGE;
    if (!user) return;
    try {
      await loadDashboardData(user);
      state.authUser = user;
    } catch (error) {
      await window.ASPECT_SUPABASE.signOut().catch(() => {});
      state.authError = error.message || 'Please sign in again.';
    }
  }).finally(() => { state.authRestoring = false; render(); });
  // Activity keeps the sign-in alive; 30 minutes without any signs the tab out.
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(type =>
    window.addEventListener(type, () => window.ASPECT_SUPABASE.markActive(), { passive: true, capture: true }));
  const checkIdle = () => {
    if (!state.authUser || !window.ASPECT_SUPABASE.idleExpired()) return;
    window.ASPECT_SUPABASE.signOut().catch(() => {}).finally(() => {
      state.authUser = null; state.runs = []; state.skills = []; readyStills.clear(); state.confirm = null; state.authError = IDLE_MESSAGE; render();
    });
  };
  setInterval(checkIdle, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });
})();
