import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
const source = app.slice(app.indexOf('  async function uploadRun()'), app.indexOf('  async function pickBest('));
async function attempt(extension, failure, failCleanup = false) {
  const calls = [], messages = [];
  let payload;
  const state = { authUser: { id: 'user' }, skills: [{ id: 'skill', name: 'Example' }], runs: [], upload: {
    video: { name: 'test.mp4', file: { name: 'test.mp4', size: 100 }, duration: 3 }, uploaded: '2026-12-12',
    project: extension ? { file: { name: `test.${extension}`, size: 500 } } : null,
    skills: ['Example'], level: 'Single', prompt: 'Test', tokens: '0', complete: 'Pass', editable: 'Yes',
    fidelity: '100', quality: '5', liked: '', change: ''
  } };
  const api = {
    async uploadVideo() { calls.push('video'); },
    async uploadProject() { calls.push('project'); if (failure === 'project') throw Error('upload interrupted'); },
    async deleteVideo() { calls.push('delete-video'); },
    async deleteProject() { calls.push('delete-project'); },
    async signedVideoUrl() { return 'https://example.invalid/test'; },
    async request(path, options) {
      if (options.method === 'DELETE') { calls.push('delete-row'); if (failCleanup) throw Error('offline'); return; }
      if (path.startsWith('rest/v1/test_runs?')) {
        calls.push('insert'); payload = JSON.parse(options.body);
        if (failure === 'insert') throw Error('response lost');
        return [{ ...payload, uploaded_at: '2026-12-12T12:00:00Z' }];
      }
      if (path === 'rest/v1/run_skills') { calls.push('links'); if (failure === 'links') throw Error('link failure'); }
    }
  };
  const context = vm.createContext({ state, window: { ASPECT_SUPABASE: api }, crypto: { randomUUID: () => 'run' },
    nextVersion: () => 1, videoExtension: () => 'mp4', videoContentType: () => 'video/mp4', activeRuns: () => [],
    sameSkillSet: () => true, render() {}, toast: m => messages.push(m), toNumber: Number,
    fidelityValue: () => 100, qualityValue: () => 5,
    runsAtLevelValue: () => 1, fmtDuration: () => '0:03', nowTime: () => '12:00', recountRunsAtLevel() {},
    finishUpload: m => messages.push(m)
  });
  await vm.runInContext(`${source}\nuploadRun()`, context);
  return { state, calls, payload, messages };
}
test('video-only submission still saves zero tokens without attachment fields', async () => {
  const r = await attempt();
  assert.equal(r.state.runs.length, 1, r.messages.join("; "));
  assert.equal(r.payload.token_count, 0);
  assert.ok(!('project_storage_key' in r.payload));
  assert.ok(!r.calls.includes('project'));
});
for (const extension of ['aep', 'zip']) test(`${extension} metadata persists with the run`, async () => {
  const r = await attempt(extension);
  assert.equal(r.state.runs.length, 1, r.messages.join("; "));
  assert.equal(r.payload.project_storage_key, `user/run/project.${extension}`);
  assert.equal(r.state.runs[0].projectName, `test.${extension}`);
  assert.equal(r.payload.project_size_bytes, 500);
});
for (const failure of ['project', 'insert', 'links']) test(`${failure} failure cleans attachments after row cleanup`, async () => {
  const r = await attempt('aep', failure);
  assert.equal(r.state.runs.length, 0);
  assert.ok(r.calls.includes(failure));
  assert.ok(r.calls.includes('delete-project'));
  assert.ok(r.calls.includes('delete-video'));
  if (failure !== 'project') assert.ok(r.calls.indexOf('delete-row') < r.calls.indexOf('delete-project'));
});
test('failed row cleanup preserves files and reports recovery needed', async () => {
  const r = await attempt('aep', 'insert', true);
  assert.ok(!r.calls.includes('delete-project'));
  assert.ok(!r.calls.includes('delete-video'));
  assert.match(r.messages.at(-1), /Cleanup could not finish/);
});
