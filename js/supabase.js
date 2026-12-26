/* Small Supabase REST/Auth/Storage client for this dependency-free prototype. */
(function () {
  'use strict';

  let configPromise;
  // Sign-in survives only a refresh of the same tab. It is kept in sessionStorage and
  // dropped when: the tab closes, the page is opened any other way than a reload
  // (reopening the site, restoring a closed tab), the tab is a duplicate of a signed-in
  // tab, the tab has been inactive for IDLE_MS, or the person signs out.
  const SESSION_KEY = 'aspect.session';
  const ACTIVE_KEY = 'aspect.lastActive';
  const TAB_KEY = 'aspect.tabId';
  const IDLE_MS = 30 * 60 * 1000;
  const store = {
    get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { sessionStorage.setItem(key, value); } catch { /* storage blocked */ } },
    remove(key) { try { sessionStorage.removeItem(key); } catch { /* storage blocked */ } }
  };
  let session = null;
  try { session = JSON.parse(store.get(SESSION_KEY) || 'null'); } catch { session = null; }
  let lastActive = Number(store.get(ACTIVE_KEY)) || 0;
  function setSession(next) {
    session = next;
    if (next) { store.set(SESSION_KEY, JSON.stringify(next)); markActive(true); }
    else store.remove(SESSION_KEY);
  }
  function markActive(force) {
    const now = Date.now();
    if (!force && now - lastActive < 5000) return;
    lastActive = now;
    store.set(ACTIVE_KEY, String(now));
  }
  const idleExpired = () => !!session && Date.now() - lastActive > IDLE_MS;

  // Each tab has an id. A duplicated tab copies it, so on load we ask other open tabs
  // whether they already own it; if one answers, this tab is a duplicate.
  let tabId = store.get(TAB_KEY);
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('aspect-tabs') : null;
  if (channel) channel.onmessage = e => { if (e.data && e.data.type === 'who' && e.data.id === tabId) channel.postMessage({ type: 'mine', id: tabId }); };
  function isDuplicateTab() {
    if (!channel || !tabId) return Promise.resolve(false);
    return new Promise(resolve => {
      const ask = tabId;
      const listener = e => { if (e.data && e.data.type === 'mine' && e.data.id === ask) finish(true); };
      const finish = result => { clearTimeout(timer); channel.removeEventListener('message', listener); resolve(result); };
      const timer = setTimeout(() => finish(false), 250);
      channel.addEventListener('message', listener);
      channel.postMessage({ type: 'who', id: ask });
    });
  }
  function newTabId() { tabId = (crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2); store.set(TAB_KEY, tabId); }

  // Called once on page load. Resolves to the signed-in user when this load is a
  // refresh of the same, recently active tab; otherwise clears the stored session.
  async function restoreSession() {
    if (!session) { if (!tabId) newTabId(); return { user: null }; }
    const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    const isReload = nav ? nav.type === 'reload' : !!(performance.navigation && performance.navigation.type === 1);
    const idle = idleExpired();
    const duplicate = isReload && !idle ? await isDuplicateTab() : false;
    if (!isReload || idle || duplicate) {
      setSession(null);
      newTabId();
      return { user: null, reason: isReload && idle ? 'idle' : null };
    }
    if (!tabId) newTabId();
    markActive(true);
    return { user: session.user || null };
  }

  async function config() {
    if (!configPromise) {
      configPromise = fetch('/api/config', { cache: 'no-store' }).then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'Supabase is not configured.');
        if (!body.url || !body.publishableKey) throw new Error('Supabase configuration is incomplete.');
        return { url: body.url.replace(/\/$/, ''), key: body.publishableKey };
      });
    }
    return configPromise;
  }

  function safePath(path) {
    if (typeof path !== 'string' || path.startsWith('//') || /^https?:/i.test(path)) {
      throw new Error('Invalid Supabase request path.');
    }
    return path.replace(/^\/+/, '');
  }

  async function request(path, options = {}, retry = true) {
    const cfg = await config();
    markActive();
    // Refresh a stored session that has expired (or is about to) before using it.
    if (retry && session && session.refresh_token && session.expires_at && Date.now() / 1000 > session.expires_at - 60) {
      await refreshSession(cfg);
    }
    const headers = new Headers(options.headers || {});
    headers.set('apikey', cfg.key);
    if (session && session.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
    const response = await fetch(`${cfg.url}/${safePath(path)}`, { ...options, headers });
    if (response.status === 401 && retry && session && session.refresh_token) {
      await refreshSession(cfg);
      return request(path, options, false);
    }
    const raw = await response.text();
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    if (!response.ok) {
      const message = body && typeof body === 'object' && (body.message || body.msg || body.error_description || body.error);
      throw new Error(message || `Supabase request failed (${response.status}).`);
    }
    return body;
  }

  async function refreshSession(cfg) {
    const old = session;
    const response = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: old.refresh_token })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.access_token) {
      setSession(null);
      throw new Error('Your sign-in expired. Please sign in again.');
    }
    setSession(body);
  }

  async function signIn(email, password) {
    const cfg = await config();
    const response = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.access_token) {
      throw new Error(body.msg || body.message || body.error_description || 'Sign-in failed. Check your email and password.');
    }
    setSession(body);
    return body.user;
  }

  async function signOut() {
    try {
      if (session) await request('auth/v1/logout', { method: 'POST' }, false);
    } finally {
      setSession(null);
    }
  }

  function currentUser() { return session && session.user ? session.user : null; }

  // For this site's own /api endpoints, which check the caller's session themselves.
  // Refreshes first when the stored token has expired or is about to.
  async function accessToken() {
    if (!session) return null;
    if (session.refresh_token && session.expires_at && Date.now() / 1000 > session.expires_at - 60) await refreshSession(await config());
    markActive();
    return session.access_token || null;
  }

  async function uploadVideo(path, file) {
    const contentType = /\.mov$/i.test(file.name) ? 'video/quicktime' : 'video/mp4';
    return request(`storage/v1/object/benchmark-videos/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType, 'x-upsert': 'false' },
      body: file
    });
  }

  async function signedVideoUrl(path, expiresIn = 3600) {
    const result = await request(`storage/v1/object/sign/benchmark-videos/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn })
    });
    const cfg = await config();
    return new URL(result.signedURL.replace(/^\//, ''), `${cfg.url}/storage/v1/`).toString();
  }

  // Many signed links in one request (Supabase's bulk sign). Returns { path: url }; a path
  // that couldn't be signed is left out, so the caller can fall back to signedVideoUrl.
  async function signedVideoUrls(paths, expiresIn = 3600) {
    if (!paths.length) return {};
    const result = await request('storage/v1/object/sign/benchmark-videos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn, paths })
    });
    const cfg = await config();
    const out = {};
    (Array.isArray(result) ? result : []).forEach(d => {
      if (d && !d.error && d.path && typeof d.signedURL === 'string') out[d.path] = new URL(d.signedURL.replace(/^\//, ''), `${cfg.url}/storage/v1/`).toString();
    });
    return out;
  }

  async function deleteVideo(path) {
    return request('storage/v1/object/benchmark-videos', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [path] })
    });
  }

  // Project files have their own private bucket; never expose a permanent URL.
  async function uploadProject(path, file) {
    if (!/\.(aep|zip)$/i.test(file.name) || file.size <= 0 || file.size > 50 * 1024 * 1024) {
      throw new Error('Choose a non-empty AEP or ZIP no larger than 50 MB.');
    }
    return request(`storage/v1/object/benchmark-projects/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { 'Content-Type': /\.zip$/i.test(file.name) ? 'application/zip' : 'application/octet-stream', 'x-upsert': 'false' },
      body: file
    });
  }

  async function signedProjectUrl(path, expiresIn = 300) {
    const result = await request(`storage/v1/object/sign/benchmark-projects/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn })
    });
    const cfg = await config();
    return new URL(result.signedURL.replace(/^\//, ''), `${cfg.url}/storage/v1/`).toString();
  }

  async function deleteProject(path) {
    return request('storage/v1/object/benchmark-projects', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [path] })
    });
  }

  window.ASPECT_SUPABASE = {
    request,
    restoreSession,
    markActive,
    idleExpired,
    signIn,
    signOut,
    currentUser,
    accessToken,
    uploadVideo,
    signedVideoUrl,
    signedVideoUrls,
    deleteVideo,
    uploadProject,
    signedProjectUrl,
    deleteProject
  };
})();
