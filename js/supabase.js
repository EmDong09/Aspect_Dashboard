/* Small Supabase REST/Auth/Storage client for this dependency-free prototype. */
(function () {
  'use strict';

  let configPromise;
  // The session lives in sessionStorage, so it survives a page refresh but ends when
  // the tab is closed (or on Sign out).
  const SESSION_KEY = 'aspect.session';
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { session = null; }
  function setSession(next) {
    session = next;
    try {
      if (next) sessionStorage.setItem(SESSION_KEY, JSON.stringify(next));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch { /* storage blocked: the session still works until refresh */ }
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

  async function uploadVideo(path, file) {
    return request(`storage/v1/object/benchmark-videos/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'video/mp4', 'x-upsert': 'false' },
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

  async function deleteVideo(path) {
    return request('storage/v1/object/benchmark-videos', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [path] })
    });
  }

  window.ASPECT_SUPABASE = {
    request,
    signIn,
    signOut,
    currentUser,
    uploadVideo,
    signedVideoUrl,
    deleteVideo
  };
})();
