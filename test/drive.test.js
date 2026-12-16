import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleDrive } from '../worker/drive.js';
import { deriveFromCode, newCode, encryptBackup, decryptBackup } from '../public/local/cloud.js';

const origin = 'https://attendance.example';
const env = {
  DRIVE_ORIGIN: origin,
  DRIVE_CLIENT_ID: 'test-client',
  DRIVE_CLIENT_SECRET: 'test-secret',
  DRIVE_COOKIE_KEY: Buffer.alloc(32, 42).toString('base64url'),
};
const scope = 'https://www.googleapis.com/auth/drive.file';
const cookieValue = (res, name) => res.headers.getSetCookie().find(value => value.startsWith(name + '=')).split(';', 1)[0];

test('Google Drive OAuth and encrypted create, update, restore and disconnect', async () => {
  const data = { days: { '2027-04-01': { code: 'O', comment: 'private' } }, settings: {} };
  const { id, key } = await deriveFromCode(newCode());
  const device = crypto.randomUUID();
  const box = await encryptBackup(key, data);
  let file, exchangeCount = 0, updates = 0;
  let expectedChallenge;
  const google = async (input, options = {}) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      exchangeCount++;
      assert.equal(options.body.get('client_secret'), 'test-secret');
      if (options.body.get('grant_type') === 'authorization_code') {
        assert.equal(options.body.get('code'), 'returned-code');
        const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(options.body.get('code_verifier')))).toString('base64url');
        assert.equal(challenge, expectedChallenge);
        return Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', scope });
      }
      assert.equal(options.body.get('refresh_token'), 'test-refresh');
      return Response.json({ access_token: 'test-access' });
    }
    assert.equal(options.headers.authorization, 'Bearer test-access');
    assert.equal(url.hostname, 'www.googleapis.com');
    if (url.searchParams.has('q')) {
      assert.ok(url.searchParams.get('q').includes(id));
      return Response.json({ files: file ? [{ id: 'test-file', modifiedTime: '2027-04-01T00:00:00Z' }] : [] });
    }
    if (options.method === 'POST') {
      assert.equal(url.searchParams.get('uploadType'), 'multipart');
      assert.match(options.body, /Office Attendance Backup\.json/);
      assert.ok(options.body.includes(device));
      assert.ok(!options.body.includes('private'));
      file = JSON.parse(options.body.split('\r\n').find(line => line.startsWith('{"v":')));
      return Response.json({});
    }
    if (options.method === 'PATCH') {
      updates++;
      assert.match(url.pathname, /test-file$/);
      file = JSON.parse(options.body);
      return Response.json({});
    }
    assert.equal(url.searchParams.get('alt'), 'media');
    return Response.json(file);
  };
  const request = (path, options = {}) => handleDrive(new Request(origin + path, options), env, google);
  assert.deepEqual(await (await request('/drive/status')).json(), { available: true, connected: false });
  const connect = await request('/drive/connect');
  const auth = new URL(connect.headers.get('location'));
  const stateCookie = cookieValue(connect, '__Host-attendance-drive-state');
  expectedChallenge = auth.searchParams.get('code_challenge');
  assert.equal(auth.searchParams.get('scope'), scope);
  assert.equal(auth.searchParams.get('access_type'), 'offline');
  const invalid = await request('/drive/callback?code=returned-code&state=wrong', { headers: { cookie: stateCookie } });
  assert.equal(invalid.headers.get('location'), '/?drive=failed');
  assert.equal(exchangeCount, 0);
  const callback = await request('/drive/callback?code=returned-code&state=' + auth.searchParams.get('state'), { headers: { cookie: stateCookie } });
  assert.equal(callback.headers.get('location'), '/?drive=connected');
  const session = cookieValue(callback, '__Host-attendance-drive');
  assert.ok(!session.includes('test-refresh'));
  assert.deepEqual(await (await request('/drive/status', { headers: { cookie: session } })).json(), { available: true, connected: true });
  const upload = (body) => request(`/drive/backup/${id}/${device}`, {
    method: 'PUT', headers: { cookie: session, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await upload(data)).status, 400);
  assert.equal((await upload(box)).status, 200);
  assert.equal((await upload(box)).status, 200);
  assert.equal(updates, 1);
  const restored = await (await request('/drive/backup/' + id, { headers: { cookie: session } })).json();
  assert.deepEqual(await decryptBackup(key, restored.box), data);
  assert.equal((await request('/drive/backup/' + id)).status, 401);
  const out = await request('/drive/disconnect', { method: 'POST', headers: { cookie: session } });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await request('/drive/disconnect', { method: 'POST', headers: { origin: 'https://other.example' } })).status, 403);
});

test('Google Drive endpoints are disabled on unconfigured or unexpected origins', async () => {
  const res = await handleDrive(new Request(origin + '/drive/status'), {});
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { available: false });
  assert.equal((await handleDrive(new Request('https://preview.example/drive/connect'), env)).status, 404);
});
