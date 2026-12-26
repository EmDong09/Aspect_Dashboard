/* Storyboards: upload a storyboard, get a shot-by-shot plan that names which skill
   builds each shot and which skills are missing, hand the plan to the After Effects
   agent, then score the finished run shot by shot.

   Kept apart from app.js on purpose. app.js registers the view and passes in the few
   helpers used here (see init); every control on these pages uses data-sb attributes,
   so app.js's own click and input handlers ignore them. */
(function () {
  'use strict';

  const P = window.ASPECT_PLAN;
  const FILE_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
  const TEXT_FILE = /\.(txt|md|markdown)$/i;
  const MAX_FILE = 3 * 1024 * 1024;
  const RESULTS = [['', 'Not scored'], ['match', 'Matches'], ['partial', 'Partly'], ['miss', 'Misses']];

  let ctx = null; // helpers from app.js, set in init
  const freshDraft = () => ({ title: '', text: '', file: null, busy: false, error: '', manual: false, pasted: '', pasteError: '' });
  const S = {
    userId: null,     // whose storyboards are loaded
    loaded: false,
    loadError: '',
    local: false,     // true when the storyboards table isn't in Supabase yet
    items: [],
    draft: freshDraft()
  };

  const api = () => window.ASPECT_SUPABASE;
  const esc = s => ctx.esc(s);
  const ic = (n, s) => ctx.ic(n, s);
  const localKey = () => 'aspect.storyboards.' + S.userId;
  const catalog = () => ctx.state.skills.map(s => ({ name: s.name, description: s.desc || '', type: s.skillType || 'Technique' }));
  const find = id => S.items.find(item => item.id === id);
  const fmtDate = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  /* ------------------------------------------------------------- storage */
  // Storyboards are saved in Supabase (public.storyboards). Until that table exists the
  // page still works: it keeps them in this browser and says so.

  const fromRow = row => ({
    id: row.id, title: row.title, text: row.source_text || '', fileName: row.source_file_name || '',
    plan: row.plan, results: row.results || {}, tokens: row.planner_tokens, createdAt: row.created_at
  });
  const toRow = item => ({
    id: item.id, title: item.title, source_text: item.text || null, source_file_name: item.fileName || null,
    plan: item.plan, results: item.results, planner_tokens: item.tokens == null ? null : item.tokens,
    created_at: item.createdAt, updated_at: new Date().toISOString()
  });
  function readLocal() {
    try { const list = JSON.parse(localStorage.getItem(localKey()) || '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
  }
  function writeLocal() {
    try { localStorage.setItem(localKey(), JSON.stringify(S.items)); return true; } catch { return false; }
  }

  async function load() {
    const userId = S.userId;
    try {
      const rows = await api().request('rest/v1/storyboards?select=*&deleted_at=is.null&order=created_at.desc');
      if (S.userId !== userId) return;
      S.items = rows.map(fromRow); S.local = false;
    } catch (error) {
      if (S.userId !== userId) return;
      // PostgREST names the table when it doesn't exist; anything else is a real failure.
      if (/storyboards/i.test(error.message || '')) { S.local = true; S.items = readLocal(); }
      else { S.loadError = error.message || 'Could not load storyboards.'; }
    }
    S.loaded = true;
    ctx.render();
  }
  function ensureLoaded() {
    const user = ctx.state.authUser;
    if (!user || S.userId === user.id) return;
    Object.assign(S, { userId: user.id, loaded: false, loadError: '', local: false, items: [], draft: freshDraft() });
    load();
  }

  async function save(item) {
    if (S.local) { if (!writeLocal()) ctx.toast('This browser is out of storage, so the change was not saved.'); return; }
    try {
      await api().request('rest/v1/storyboards?on_conflict=id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(toRow(item))
      });
    } catch (error) { ctx.toast('Could not save the storyboard: ' + (error.message || 'try again.')); }
  }
  async function remove(item) {
    S.items = S.items.filter(other => other !== item);
    if (S.local) { writeLocal(); return; }
    try {
      await api().request(`rest/v1/storyboards?id=eq.${encodeURIComponent(item.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleted_at: new Date().toISOString() })
      });
    } catch (error) { ctx.toast('Could not delete the storyboard: ' + (error.message || 'try again.')); }
  }

  /* ------------------------------------------------------------- planning */

  function addStoryboard(plan, tokens) {
    const d = S.draft;
    const item = {
      id: crypto.randomUUID(), title: d.title.trim() || plan.title || 'Untitled storyboard',
      text: d.text.trim(), fileName: d.file ? d.file.name : '', plan, results: {},
      tokens: tokens == null ? null : tokens, createdAt: new Date().toISOString()
    };
    S.items.unshift(item);
    S.draft = freshDraft();
    save(item);
    ctx.go('#/storyboards/' + item.id);
  }

  async function planWithAgent() {
    const d = S.draft;
    if (d.busy) return;
    if (!d.text.trim() && !d.file) { d.error = 'Paste the storyboard or attach a file first.'; ctx.render(); return; }
    d.busy = true; d.error = ''; ctx.render();
    try {
      const token = await api().accessToken();
      const response = await fetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ title: d.title, text: d.text, file: d.file ? { name: d.file.name, type: d.file.type, data: d.file.data } : null })
      });
      const body = await response.json().catch(() => ({}));
      if (S.draft !== d) return; // left the page and started over while waiting
      d.busy = false;
      if (response.ok && body.plan) { addStoryboard(body.plan, body.tokens); return; }
      if (body.code === 'planner_not_configured') {
        d.manual = true;
        d.error = 'The built-in planner has no API key on this deployment yet. You can still plan with your own agent below.';
      } else {
        d.error = body.error || 'Planning failed. Try again.';
      }
    } catch (error) {
      if (S.draft !== d) return;
      d.busy = false;
      d.error = 'Could not reach the planner. Check your connection and try again.';
    }
    ctx.render();
  }

  function usePastedPlan() {
    const d = S.draft;
    d.pasteError = '';
    let raw = d.pasted.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try { raw = JSON.parse(raw); } catch { d.pasteError = 'That is not valid JSON. Paste the whole object your agent returned.'; ctx.render(); return; }
    try { addStoryboard(P.normalizePlan(raw.plan && raw.plan.shots ? raw.plan : raw, catalog()), null); }
    catch (error) { d.pasteError = error.message; ctx.render(); }
  }

  function attach(file) {
    const d = S.draft;
    if (!file) return;
    d.error = '';
    if (TEXT_FILE.test(file.name)) {
      file.text().then(text => { d.text = d.text.trim() ? d.text.trim() + '\n\n' + text : text; ctx.render(); });
      return;
    }
    const type = FILE_TYPES[(file.name.split('.').pop() || '').toLowerCase()];
    if (!type) { d.error = 'Attach a TXT, MD, PDF, PNG or JPG file.'; ctx.render(); return; }
    if (!file.size || file.size > MAX_FILE) { d.error = 'The file has to be under 3 MB. For a longer storyboard, paste the text.'; ctx.render(); return; }
    const reader = new FileReader();
    reader.onload = () => { d.file = { name: file.name, type, size: file.size, data: String(reader.result).split(',')[1] || '' }; ctx.render(); };
    reader.onerror = () => { d.error = 'Could not read that file.'; ctx.render(); };
    reader.readAsDataURL(file);
  }

  /* ---------------------------------------------------------------- views */

  const header = (title, back, actions = '') => `<header class="page-header">
      ${back ? `<div class="title-stack"><a class="back-link" href="${back}">${ic('arrowL', 14)} Back</a><h1 class="page-title">${esc(title)}</h1></div>` : `<h1 class="page-title">${esc(title)}</h1>`}
      <span class="spacer"></span>${actions}</header>`;
  const localNote = () => S.local
    ? `<p class="note" role="note">${ic('info', 16)} Storyboards are saved in this browser only until the storyboards table is added to Supabase.</p>` : '';

  function viewList() {
    const rows = S.items.map(item => {
      const plan = item.plan;
      const gaps = plan.shots.filter(s => s.gap).length;
      const score = P.adherence(plan, item.results);
      return `<tr class="clickable" data-sb="open" data-id="${item.id}">
        <td><div class="skill-cell"><b><a class="row-link-inline" href="#/storyboards/${item.id}">${esc(item.title)}</a></b><small>${esc(plan.summary)}</small></div></td>
        <td>${plan.shots.length}</td>
        <td>${P.clockText(P.totalSeconds(plan))}</td>
        <td>${P.planSkills(plan).length}</td>
        <td>${gaps ? ctx.tag(gaps + (gaps === 1 ? ' shot' : ' shots'), 'orange') : '<span class="muted">None</span>'}</td>
        <td>${score == null ? '<span class="muted">Not scored</span>' : score + '%'}</td>
        <td class="muted">${fmtDate(item.createdAt)}</td></tr>`;
    }).join('');
    return header('Storyboards', null, `<a class="btn btn-primary" href="#/storyboards/new">${ic('plus', 14)} New storyboard</a>`) +
      `<p class="sb-intro">Upload a storyboard to see which skill builds each shot, which skills are still missing, and how closely the finished run follows it.</p>
      ${localNote()}
      ${S.items.length ? `<section class="card table-card" aria-label="Storyboards">
        <div class="table-scroll"><table class="table sb-list-table">
          <thead><tr>${['Storyboard', 'Shots', 'Length', 'Skills used', 'Not covered', 'Adherence', 'Created'].map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead>
          <tbody>${rows}</tbody></table></div></section>`
        : '<div class="empty"><b>No storyboards yet</b>Add one to plan your first end-to-end run.</div>'}`;
  }

  function viewNew() {
    const d = S.draft;
    const fileRow = d.file
      ? `<div class="video-file project-file">
          <span class="pf-icon">${ic('file', 18)}</span>
          <div class="vf-meta"><p class="vf-name">${esc(d.file.name)}</p><p class="vf-sub">${(d.file.size / 1024 / 1024).toFixed(1)} MB</p></div>
          <span class="spacer"></span>
          <button type="button" class="close-btn" data-sb="remove-file" aria-label="Remove ${esc(d.file.name)}">${ic('x', 16)}</button>
        </div>`
      : `<div class="sb-attach"><button type="button" class="btn btn-secondary btn-sm" data-sb="attach">${ic('upload', 14)} Attach a file</button><span class="field-hint">TXT, MD, PDF, PNG or JPG, up to 3 MB</span></div>`;
    const manual = d.manual ? `<section class="card form-card sb-form" aria-labelledby="sb-manual-title">
        <div class="card-header"><h2 class="card-title" id="sb-manual-title">Plan with your own agent</h2></div>
        <p class="sb-help">Copy the planning prompt into Claude Code, Codex or any other agent. The prompt carries this storyboard text and the current skill list. Paste the JSON the agent returns below.</p>
        <div><button type="button" class="btn btn-secondary btn-sm" data-sb="copy-prompt">Copy planning prompt</button></div>
        <div class="field"><label class="field-label" for="sb-pasted">Plan JSON</label>
          <textarea class="textarea sb-paste" id="sb-pasted" data-sb-bind="pasted" spellcheck="false" placeholder='{ "title": "…", "shots": [ … ] }'>${esc(d.pasted)}</textarea>
          ${d.pasteError ? `<p class="field-error" role="alert">${esc(d.pasteError)}</p>` : ''}</div>
        <div class="form-footer"><button type="button" class="btn btn-primary" data-sb="use-pasted">Use this plan</button></div>
      </section>` : '';
    return header('New storyboard', '#/storyboards') +
      `<form class="card form-card sb-form" id="sb-form" novalidate>
        <div class="field"><label class="field-label" for="sb-title">Title</label>
          <input class="input" id="sb-title" data-sb-bind="title" value="${esc(d.title)}" placeholder="Spring launch, 30 second cut" autocomplete="off" maxlength="200"></div>
        <div class="field"><label class="field-label" for="sb-text">Storyboard</label>
          <textarea class="textarea sb-text" id="sb-text" data-sb-bind="text" placeholder="Paste the storyboard or creative brief: the shots in order, timing, on-screen text and transitions.">${esc(d.text)}</textarea>
          ${fileRow}
          ${d.error ? `<p class="field-error" role="alert">${esc(d.error)}</p>` : ''}</div>
        <div class="sb-footer">
          ${d.manual ? '' : '<button type="button" class="link-btn" data-sb="toggle-manual">Plan with your own agent</button>'}
          <span class="spacer"></span>
          ${d.busy ? '<span class="field-hint" role="status">Reading the storyboard. This can take a minute.</span>' : ''}
          <button type="submit" class="btn btn-primary" ${d.busy ? 'disabled' : ''}>${d.busy ? 'Planning…' : 'Plan storyboard'}</button>
        </div>
      </form>${manual}`;
  }

  function shotRow(item, shot) {
    const names = ctx.state.skills.map(s => s.name);
    const addable = names.filter(n => !shot.skills.includes(n));
    const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
    const result = item.results[shot.number] || '';
    const detail = [['Media', shot.media_query], ['Text', shot.on_screen_text], ['Settings', shot.settings]]
      .filter(([, value]) => value).map(([label, value]) => `<small><b>${label}:</b> ${esc(value)}</small>`).join('');
    return `<tr>
      <td class="sb-num">${shot.number}</td>
      <td class="sb-time">${P.clockText(shot.start_seconds)} to ${P.clockText(shot.start_seconds + shot.duration_seconds)}<small>${shot.duration_seconds} s</small></td>
      <td><div class="sb-what"><span>${esc(shot.description)}</span>${detail}
        ${shot.gap ? `<span class="sb-gap">${ctx.tag('Not covered', 'orange')}<span>${esc(shot.gap)}</span></span>` : ''}</div></td>
      <td><div class="sb-skills">
        ${shot.skills.map(n => `<span class="chip">${esc(ctx.padSkillNumber(n))}<button type="button" data-sb="remove-skill" data-shot="${shot.number}" data-value="${esc(n)}" aria-label="Remove ${esc(n)} from shot ${shot.number}">${ic('x', 12)}</button></span>`).join('') || '<span class="muted">Plain footage</span>'}
        ${addable.length ? `<select class="sb-select" data-sb-add-skill="${shot.number}" aria-label="Add a skill to shot ${shot.number}">${option('', 'Add skill', true)}${addable.map(n => option(n, ctx.padSkillNumber(n))).join('')}</select>` : ''}
      </div></td>
      <td><select class="sb-select" data-sb-transition="${shot.number}" aria-label="Transition after shot ${shot.number}">${option('Cut', 'Cut', shot.transition_out === 'Cut')}${names.map(n => option(n, ctx.padSkillNumber(n), n === shot.transition_out)).join('')}</select></td>
      <td><select class="sb-select" data-sb-result="${shot.number}" aria-label="Result for shot ${shot.number}">${RESULTS.map(([value, label]) => option(value, label, value === result)).join('')}</select></td>
    </tr>`;
  }

  function viewDetail(item) {
    const plan = item.plan;
    const covered = plan.shots.filter(s => !s.gap).length;
    const scored = plan.shots.filter(s => item.results[s.number]).length;
    const score = P.adherence(plan, item.results);
    const kpis = [
      ['Length', P.clockText(P.totalSeconds(plan)), `${plan.shots.length} shot${plan.shots.length === 1 ? '' : 's'}, ${plan.width} x ${plan.height}, ${plan.fps} fps`],
      ['Shots covered by current skills', `${covered} of ${plan.shots.length}`, `${P.planSkills(plan).length} skill${P.planSkills(plan).length === 1 ? '' : 's'} used`],
      ['Storyboard adherence', score == null ? 'Not scored' : score + '%', scored ? `${scored} of ${plan.shots.length} shots scored` : 'Score each shot after the run']
    ];
    const missing = plan.missing_skills.length
      ? `<ul class="sb-items">${plan.missing_skills.map(m => `<li><b>${esc(m.name)}</b><span>${esc(m.why)}</span><small>${m.shots.length ? 'Shot' + (m.shots.length === 1 ? ' ' : 's ') + m.shots.join(', ') : 'Whole piece'}</small></li>`).join('')}</ul>`
      : '<p class="sb-none">Every part of this storyboard is covered by a skill in the catalog.</p>';
    const questions = plan.open_questions.length
      ? `<section class="card table-card" aria-labelledby="sb-q-title"><div class="table-card-header"><h2 class="card-title display-title" id="sb-q-title">Open questions</h2></div>
          <ul class="sb-items">${plan.open_questions.map(q => `<li><span>${esc(q)}</span></li>`).join('')}</ul></section>` : '';
    return header(item.title, '#/storyboards',
        `<button type="button" class="btn btn-secondary" data-sb="download">${ic('download', 14)} Download plan</button>
         <button type="button" class="btn btn-primary" data-sb="copy-brief">Copy agent brief</button>`) +
      `${plan.summary ? `<p class="sb-intro">${esc(plan.summary)}</p>` : ''}
      ${localNote()}
      <div class="kpis">${kpis.map(([label, value, note]) => `<div class="card kpi"><p class="label">${label}</p><div class="value-row"><p class="value">${value}</p></div><p class="kpi-note">${esc(note)}</p></div>`).join('')}</div>
      <section class="card table-card" aria-labelledby="sb-shots-title">
        <div class="table-card-header"><h2 class="card-title display-title" id="sb-shots-title">Shot list</h2></div>
        <div class="table-scroll"><table class="table sb-table">
          <thead><tr>${['Shot', 'Time', 'What happens', 'Skills', 'Into next shot', 'Result'].map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead>
          <tbody>${plan.shots.map(s => shotRow(item, s)).join('')}</tbody></table></div>
      </section>
      <section class="card table-card" aria-labelledby="sb-missing-title">
        <div class="table-card-header"><h2 class="card-title display-title" id="sb-missing-title">Skills to add</h2></div>${missing}
      </section>
      ${questions}
      <div class="sb-footer">
        <button type="button" class="link-btn link-danger" data-sb="delete">Delete storyboard</button>
        <span class="spacer"></span>
        <span class="field-hint">Ran the brief in After Effects?</span>
        <button type="button" class="btn btn-secondary" data-sb="log-run">${ic('upload', 14)} Log the run</button>
      </div>`;
  }

  function view() {
    ensureLoaded();
    const id = ctx.state.route.id;
    if (!S.loaded) return ctx.skeletonView ? ctx.skeletonView('storyboards') : header('Storyboards') + '<p class="muted" role="status">Loading storyboards…</p>';
    if (S.loadError) return header('Storyboards') + `<div class="empty"><b>Could not load storyboards</b>${esc(S.loadError)}<br><button type="button" class="link-btn" data-sb="retry">Try again</button></div>`;
    if (id === 'new') return viewNew();
    if (id) {
      const item = find(id);
      return item ? viewDetail(item) : header('Storyboards', '#/storyboards') + '<div class="empty"><b>Storyboard not found</b>It may have been deleted.</div>';
    }
    return viewList();
  }

  /* -------------------------------------------------------------- actions */

  const current = () => find(ctx.state.route.id);
  const shotOf = (item, number) => item && item.plan.shots.find(s => s.number === Number(number));
  function changed(item) { save(item); ctx.render(); }

  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); ctx.toast(done); }
    catch { ctx.toast('Copying is blocked in this browser. Use Download plan to get the same text.'); }
  }
  function download(item) {
    const body = { title: item.title, storyboard: item.text, plan: item.plan, results: item.results, agent_brief: P.agentBrief(item.plan, item.title) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = (P.skillKey(item.title) || 'storyboard') + '-plan.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // Opens Upload test with the level, skills, prompt and fidelity filled in from this plan.
  function logRun(item) {
    const u = ctx.state.upload;
    if (u.step !== 1 || u.video || u.skills.length || u.prompt.trim()) { ctx.toast('Finish or cancel the upload already in progress first.'); return; }
    const next = ctx.freshUpload();
    const score = P.adherence(item.plan, item.results);
    Object.assign(next, { level: 'Storyboard', skills: P.planSkills(item.plan), prompt: P.agentBrief(item.plan, item.title), fidelity: score == null ? '' : String(score) });
    ctx.state.upload = next;
    ctx.go('#/upload');
  }

  function onClick(e) {
    const el = e.target.closest('[data-sb]');
    if (!el || !ctx.state.authUser) return;
    const item = current();
    switch (el.dataset.sb) {
      case 'open': if (!e.target.closest('a')) ctx.go('#/storyboards/' + el.dataset.id); break;
      case 'retry': S.userId = null; ctx.render(); break;
      case 'toggle-manual': S.draft.manual = true; ctx.render(); { const f = document.getElementById('sb-pasted'); f && f.scrollIntoView({ block: 'center' }); } break;
      case 'attach': document.getElementById('sb-file').click(); break;
      case 'remove-file': S.draft.file = null; ctx.render(); break;
      case 'copy-prompt': copy(P.manualPrompt(S.draft.title.trim(), S.draft.text.trim(), catalog()), 'Planning prompt copied.'); break;
      case 'use-pasted': usePastedPlan(); break;
      case 'copy-brief': if (item) copy(P.agentBrief(item.plan, item.title), 'Agent brief copied.'); break;
      case 'download': if (item) download(item); break;
      case 'log-run': if (item) logRun(item); break;
      case 'remove-skill': {
        const shot = shotOf(item, el.dataset.shot);
        if (shot) { shot.skills = shot.skills.filter(n => n !== el.dataset.value); changed(item); }
        break;
      }
      case 'delete':
        if (item) ctx.askConfirm({ title: 'Delete this storyboard?', body: `${item.title}, its plan and its shot scores will be removed. Runs already uploaded are kept.`, ok: 'Delete',
          fn: () => { remove(item); ctx.state.confirm = null; ctx.go('#/storyboards'); } });
        break;
    }
  }
  function onChange(e) {
    const el = e.target, item = current();
    if (!item || !el.dataset) return;
    if (el.dataset.sbAddSkill) {
      const shot = shotOf(item, el.dataset.sbAddSkill);
      if (shot && el.value && !shot.skills.includes(el.value)) { shot.skills.push(el.value); changed(item); }
    } else if (el.dataset.sbTransition) {
      const shot = shotOf(item, el.dataset.sbTransition);
      if (shot) { shot.transition_out = el.value; changed(item); }
    } else if (el.dataset.sbResult) {
      if (el.value) item.results[el.dataset.sbResult] = el.value; else delete item.results[el.dataset.sbResult];
      changed(item);
    }
  }

  function init(context) {
    ctx = context;
    const input = document.createElement('input');
    input.type = 'file'; input.id = 'sb-file'; input.hidden = true;
    input.accept = '.txt,.md,.markdown,.pdf,.png,.jpg,.jpeg';
    input.addEventListener('change', () => { attach(input.files[0]); input.value = ''; });
    document.body.appendChild(input);
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', e => { const key = e.target.dataset && e.target.dataset.sbBind; if (key) S.draft[key] = e.target.value; });
    document.addEventListener('submit', e => { if (e.target.id === 'sb-form') { e.preventDefault(); planWithAgent(); } });
  }

  // For Recent activity on the Overview: the loaded storyboards, newest first ([] until loaded).
  function recent() {
    if (!ctx || !ctx.state.authUser) return [];
    ensureLoaded();
    if (!S.loaded || S.loadError) return [];
    return S.items.map(item => ({ id: item.id, title: item.title, ms: Date.parse(item.createdAt) || 0,
      shots: item.plan.shots.length, gaps: item.plan.shots.filter(s => s.gap).length }));
  }

  window.ASPECT_STORYBOARDS = { init, view, recent };
})();
