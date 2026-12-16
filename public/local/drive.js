import { deriveFromCode, decryptBackup, encryptBackup, normaliseCode, newCode } from './cloud.js';
import { $ } from '../js/format.js';

const BASE = '/drive';
const RETRY_MS = 60000;
const DEBOUNCE_MS = 4000;

export function setupDrive({ store, snapshot, showCode, restore, ago }) {
  let status = null;
  let message = '';
  let timer = null;
  let running = null;
  let busy = false;
  const meta = (name) => store.getMeta(name);
  const enabled = () => !!meta('driveEnabled');

  async function request(path, options) {
    const res = await fetch(BASE + path, { cache: 'no-store', ...options });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && status) status.connected = false;
      throw new Error(data.error || 'Google Drive is unavailable');
    }
    return data;
  }

  function render() {
    const box = $('driveBox');
    box.hidden = !status?.available;
    if (box.hidden) return;
    $('driveStatus').textContent = message || (status.connected
      ? (enabled() ? (meta('driveLast') ? `Backed up ${ago(meta('driveLast'))}` : 'Waiting for first backup')
        : 'Connected · Automatic backup off')
      : 'Google Drive is disconnected');
    $('driveConnect').hidden = status.connected;
    $('driveEnable').hidden = !status.connected || enabled();
    $('driveCode').hidden = !meta('driveCode');
    $('driveRestore').hidden = $('driveDisconnect').hidden = !status.connected;
    for (const button of box.querySelectorAll('button')) button.disabled = busy;
  }

  function queue(delay) {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void flush(); }, delay);
  }

  function schedule() {
    if (!enabled()) return;
    store.setMeta('drivePending', crypto.randomUUID());
    if (status?.connected) queue(DEBOUNCE_MS);
  }

  function flush() {
    if (running) return running;
    if (!status?.connected || !enabled() || !meta('drivePending')) return Promise.resolve();
    const upload = async () => {
      const code = meta('driveCode');
      const device = meta('driveDevice');
      const pending = meta('drivePending');
      if (!enabled() || !code || !device || !pending) return;
      try {
        const { id, key } = await deriveFromCode(code);
        const box = await encryptBackup(key, await snapshot());
        const { updated } = await request(`/backup/${id}/${device}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(box),
        });
        store.transaction(() => {
          if (!enabled() || meta('driveCode') !== code) return;
          store.setMeta('driveLast', updated);
          store.setMeta('lastBackup', updated);
          if (meta('drivePending') === pending) store.setMeta('drivePending', null);
        });
        message = '';
        if (enabled() && meta('drivePending')) queue(DEBOUNCE_MS);
      } catch (error) {
        message = error.message;
        if (enabled() && status.connected) queue(RETRY_MS);
      }
      render();
    };
    const run = navigator.locks ? navigator.locks.request('office-attendance-drive', upload) : upload();
    running = run.finally(() => { running = null; });
    return running;
  }

  async function fetchBackup(rawCode) {
    const code = normaliseCode(rawCode);
    if (!code) throw new Error("Enter the 16-character recovery code for this backup.");
    const { id, key } = await deriveFromCode(code);
    const { box, updated } = await request(`/backup/${id}`);
    try { return { code, data: await decryptBackup(key, box), updated }; }
    catch { throw new Error("The Google Drive backup couldn't be opened with this code."); }
  }

  function rememberCode(code) {
    store.transaction(() => {
      store.setMeta('driveCode', code);
      store.setMeta('driveEnabled', false);
      store.setMeta('drivePending', null);
    });
  }

  async function start() {
    const url = new URL(location.href);
    const result = url.searchParams.get('drive');
    if (result) {
      url.searchParams.delete('drive');
      history.replaceState(null, '', url);
    }
    if (result === 'connected') {
      // Confirm backup again after account selection, before uploading to it.
      store.setMeta('driveEnabled', false);
    }

    $('driveEnable').onclick = async () => {
      busy = true;
      render();
      try {
        const code = meta('driveCode') || meta('cloudCode') || newCode();
        await showCode(code, { drive: true });
        store.transaction(() => {
          store.setMeta('driveCode', code);
          store.setMeta('driveDevice', meta('driveDevice') || crypto.randomUUID());
          store.setMeta('driveEnabled', true);
        });
        message = 'Backing up to Google Drive…';
        schedule();
        await flush();
      } catch (error) { message = error.message; }
      finally { busy = false; render(); }
    };
    $('driveCode').onclick = () => showCode(meta('driveCode'), { drive: true });
    $('driveRestore').onclick = async () => {
      busy = true;
      render();
      try { await restore(); }
      catch (error) { message = error.message; }
      finally { busy = false; render(); }
    };
    $('driveDisconnect').onclick = async () => {
      busy = true;
      render();
      try {
        await request('/disconnect', { method: 'POST' });
        status.connected = false;
        store.setMeta('driveEnabled', false);
        clearTimeout(timer);
        message = 'Disconnected. Existing files are still in Google Drive.';
      } catch (error) { message = error.message; }
      finally { busy = false; render(); }
    };
    async function resume() {
      if (!status) {
        try { status = await request('/status'); }
        catch { return; }
      }
      render();
      await flush();
    }
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void resume();
    });
    if (result === 'failed') message = 'Google Drive connection failed or was cancelled.';
    if (result) $('settingsBtn').click();
    await resume();
    if (result && status?.available) {
      const next = status.connected ? $('driveEnable') : $('driveConnect');
      $('driveBox').scrollIntoView({ block: 'center' });
      if (!next.hidden) next.focus({ preventScroll: true });
    }
  }

  return { start, schedule, fetchBackup, rememberCode };
}
