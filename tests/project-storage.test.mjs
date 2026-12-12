import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const code = await readFile(new URL('../js/supabase.js', import.meta.url), 'utf8');
function client() {
  const calls = [];
  const context = vm.createContext({ window: {}, URL, Headers,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async (url, options) => {
      if (url === '/api/config') return { ok: true, json: async () => ({ url: 'https://example.invalid', publishableKey: 'fake-test-placeholder' }) };
      calls.push({ url, options });
      return { ok: true, text: async () => JSON.stringify({ signedURL: '/object/sign/benchmark-projects/test?token=fake' }) };
    }
  });
  vm.runInContext(code, context);
  return { api: context.window.ASPECT_SUPABASE, calls };
}
for (const [extension, mime] of [['aep', 'application/octet-stream'], ['ZIP', 'application/zip']]) {
  test(`${extension} uses the project bucket and explicit content type`, async () => {
    const { api, calls } = client();
    await api.uploadProject(`user/run/project.${extension}`, { name: `example.${extension}`, size: 1024 });
    assert.match(calls[0].url, /object\/benchmark-projects\/user\/run\/project/);
    assert.equal(calls[0].options.headers.get('Content-Type'), mime);
    assert.equal(calls[0].options.headers.get('x-upsert'), 'false');
  });
}
test('invalid project files are rejected before any network request', async () => {
  const { api, calls } = client();
  for (const file of [{ name: 'bad.exe', size: 1 }, { name: 'empty.aep', size: 0 }, { name: 'large.zip', size: 52428801 }]) {
    await assert.rejects(api.uploadProject('user/run/file', file));
  }
  assert.equal(calls.length, 0);
});
test('downloads expire and deletion uses the project bucket', async () => {
  const { api, calls } = client();
  assert.equal(await api.signedProjectUrl('user/run/file.aep'), 'https://example.invalid/storage/v1/object/sign/benchmark-projects/test?token=fake');
  assert.deepEqual(JSON.parse(calls[0].options.body), { expiresIn: 300 });
  await api.deleteProject('user/run/file.aep');
  assert.equal(calls[1].options.method, 'DELETE');
  assert.deepEqual(JSON.parse(calls[1].options.body), { prefixes: ['user/run/file.aep'] });
});
