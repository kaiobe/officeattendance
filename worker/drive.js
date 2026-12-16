const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const MAX_BYTES = 1024 * 1024;
const HOUR = 3600;
const SESSION_AGE = 180 * 24 * HOUR;
const STATE = '__Host-attendance-drive-state';
const SESSION = '__Host-attendance-drive';
const ID = /^[a-f0-9]{64}$/;
const DEVICE = /^[a-f0-9-]{36}$/;
const encoder = new TextEncoder();

const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' };
const json = (body, status = 200) => Response.json(body, { status, headers });
const cookie = (name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
const encode = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = (value) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

function redirect(location, cookies = []) {
  const h = new Headers({ ...headers, location });
  for (const value of cookies) h.append('set-cookie', value);
  return new Response(null, { status: 303, headers: h });
}

async function cookieKey(env) {
  return crypto.subtle.importKey('raw', decode(env.DRIVE_COOKIE_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(env, name, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = encoder.encode(JSON.stringify(payload));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(name) }, await cookieKey(env), data);
  return `${encode(iv)}.${encode(new Uint8Array(ct))}`;
}

async function openCookie(request, env, name) {
  const value = (request.headers.get('cookie') || '').split('; ').find(part => part.startsWith(name + '='));
  if (!value) return null;
  try {
    const [iv, ct] = value.slice(name.length + 1).split('.');
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv), additionalData: encoder.encode(name) }, await cookieKey(env), decode(ct));
    const payload = JSON.parse(new TextDecoder().decode(data));
    return payload.expires > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

class DriveError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function exchange(env, params, call) {
  const response = await call(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ client_id: env.DRIVE_CLIENT_ID, client_secret: env.DRIVE_CLIENT_SECRET, ...params }),
  });
  const tokens = await response.json();
  if (tokens.error === 'invalid_grant') throw new DriveError('Reconnect Google Drive', 401);
  if (!response.ok || !tokens.access_token) throw new DriveError('Google authorisation failed. Try again.', 502);
  return tokens;
}

async function connect(env, origin) {
  const state = random();
  const verifier = random();
  const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
  const params = new URLSearchParams({
    client_id: env.DRIVE_CLIENT_ID, redirect_uri: origin + '/drive/callback',
    response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent',
    state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  const value = await seal(env, STATE, { state, verifier, expires: Date.now() + 600000 });
  return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + params, [cookie(STATE, value, 600)]);
}

async function complete(request, env, url, call) {
  const clear = cookie(STATE, '', 0);
  const state = await openCookie(request, env, STATE);
  const code = url.searchParams.get('code');
  if (!state || !code || state.state !== url.searchParams.get('state')) return redirect('/?drive=failed', [clear]);
  try {
    const tokens = await exchange(env, {
      grant_type: 'authorization_code', code, code_verifier: state.verifier, redirect_uri: url.origin + '/drive/callback',
    }, call);
    if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(SCOPE)) return redirect('/?drive=failed', [clear]);
    const value = await seal(env, SESSION, { refresh: tokens.refresh_token, expires: Date.now() + SESSION_AGE * 1000 });
    return redirect('/?drive=connected', [clear, cookie(SESSION, value, SESSION_AGE)]);
  } catch {
    return redirect('/?drive=failed', [clear]);
  }
}

async function driveRequest(call, token, url, options = {}) {
  const response = await call(url, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` } });
  if (!response.ok) {
    if (response.status === 401) throw new DriveError('Reconnect Google Drive', 401);
    if (response.status === 429 || response.status >= 500) throw new DriveError('Google Drive is temporarily unavailable', 503);
    throw new DriveError('Google Drive refused the backup request', 502);
  }
  return response;
}

async function listBackup(call, token, id, device) {
  const owner = `appProperties has { key='attendance' and value='${id}' }`;
  const specific = device ? ` and appProperties has { key='device' and value='${device}' }` : '';
  const params = new URLSearchParams({
    q: `trashed=false and ${owner}${specific}`, fields: 'files(id,modifiedTime),nextPageToken', orderBy: 'modifiedTime desc', pageSize: '1',
  });
  // Drive can return an empty page with a continuation token.
  do {
    const response = await driveRequest(call, token, DRIVE + '?' + params);
    const page = await response.json();
    if (page.files?.length) return page.files[0];
    if (!page.nextPageToken) return null;
    params.set('pageToken', page.nextPageToken);
  } while (true);
}

async function saveBackup(call, token, id, device, body) {
  const current = await listBackup(call, token, id, device);
  if (current) {
    await driveRequest(call, token, UPLOAD + '/' + encodeURIComponent(current.id) + '?uploadType=media', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body,
    });
  } else {
    const boundary = 'attendance_' + random();
    const metadata = JSON.stringify({ name: 'Office Attendance Backup.json', mimeType: 'application/json', appProperties: { attendance: id, device } });
    const part = (data) => `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${data}\r\n`;
    await driveRequest(call, token, UPLOAD + '?uploadType=multipart', {
      method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` },
      body: part(metadata) + part(body) + `--${boundary}--\r\n`,
    });
  }
  return json({ updated: Date.now() });
}

async function backupBody(request) {
  if (request.headers.get('content-type') !== 'application/json') throw new DriveError('Expected JSON', 415);
  const stream = request.body?.getReader();
  if (!stream) throw new DriveError('Expected an encrypted backup', 400);
  const decoder = new TextDecoder();
  let data = '', bytes = 0;
  for (;;) {
    const { value, done } = await stream.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await stream.cancel();
      throw new DriveError('Backup is too large', 413);
    }
    data += decoder.decode(value, { stream: true });
  }
  data += decoder.decode();
  let box;
  try { box = JSON.parse(data); } catch { throw new DriveError('Expected an encrypted backup', 400); }
  if (box?.v !== 1 || typeof box.iv !== 'string' || !/^[A-Za-z0-9+/]{16}$/.test(box.iv) || typeof box.ct !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(box.ct)) {
    throw new DriveError('Expected an encrypted backup', 400);
  }
  return JSON.stringify({ v: 1, iv: box.iv, ct: box.ct });
}

export async function handleDrive(request, env, call = fetch) {
  const url = new URL(request.url);
  if (!env.DRIVE_CLIENT_ID || !env.DRIVE_CLIENT_SECRET || !/^[A-Za-z0-9_-]{43}$/.test(env.DRIVE_COOKIE_KEY || '') ||
      !env.DRIVE_ORIGIN?.startsWith('https://') || url.origin !== env.DRIVE_ORIGIN) {
    return json({ available: false }, 404);
  }
  const { pathname } = url;
  if (pathname === '/drive/callback' && request.method === 'GET') return complete(request, env, url, call);
  // OAuth redirect is the only cross-site entry; state and PKCE verify it.
  if ((request.headers.get('origin') && request.headers.get('origin') !== url.origin) ||
      request.headers.get('sec-fetch-site') === 'cross-site') return json({ error: 'Cross-site request refused' }, 403);
  if (pathname === '/drive/connect' && request.method === 'GET') return connect(env, url.origin);
  const session = await openCookie(request, env, SESSION);
  if (pathname === '/drive/status' && request.method === 'GET') return json({ available: true, connected: !!session });
  if (pathname === '/drive/disconnect' && request.method === 'POST') {
    return Response.json({ connected: false }, { headers: { ...headers, 'set-cookie': cookie(SESSION, '', 0) } });
  }
  const [, id, device] = pathname.match(/^\/drive\/backup\/([^/]+)(?:\/([^/]+))?$/) || [];
  const saving = request.method === 'PUT' && DEVICE.test(device || '');
  if (!ID.test(id || '') || !(saving || request.method === 'GET' && !device)) return json({ error: 'Not found' }, 404);
  if (!session) return json({ error: 'Connect Google Drive first' }, 401);
  try {
    const body = saving ? await backupBody(request) : null;
    const tokens = await exchange(env, { grant_type: 'refresh_token', refresh_token: session.refresh }, call);
    if (saving) return await saveBackup(call, tokens.access_token, id, device, body);
    const file = await listBackup(call, tokens.access_token, id);
    if (!file) return json({ error: 'No Google Drive backup found for that code' }, 404);
    const response = await driveRequest(call, tokens.access_token, DRIVE + '/' + encodeURIComponent(file.id) + '?alt=media');
    return json({ box: await response.json(), updated: Date.parse(file.modifiedTime) || null });
  } catch (error) {
    return json({ error: error instanceof DriveError ? error.message : 'Google Drive could not be reached. Try again.' },
      error instanceof DriveError ? error.status : 502);
  }
}
