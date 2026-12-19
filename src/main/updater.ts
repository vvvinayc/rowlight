// Automatic updates from GitHub Releases (electron-updater).
//
// Settings → Updates:
//   auto   – check on start, every hour, when the window gets focus and after the PC wakes up (at most every
//            15 min); download in the background, install on restart or with "Restart & update" (default)
//   notify – check, but ask before downloading
//   off    – never check automatically ("Check for updates now" still works)
// Only active in the installed app. The update files (latest.yml + installer) are published with each release.

import { app, BrowserWindow, powerMonitor, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateMode, UpdateStatus } from '../shared/types';

const RELEASES_URL = 'https://github.com/vvvinayc/rowlight/releases';
// Timers stop while the PC sleeps, so an interval alone can take many hours; focus and wake-up also check.
const CHECK_EVERY_MS = 60 * 60 * 1000;
const MIN_GAP_MS = Number(process.env.ROWLIGHT_UPDATE_MIN_GAP_MS ?? 15 * 60 * 1000); // env: tests only

let getWin: () => BrowserWindow | null = () => null;
let last: UpdateStatus = { state: 'idle', currentVersion: app.getVersion() };
let timer: NodeJS.Timeout | undefined;
let mode: UpdateMode = 'auto';
let lastCheck = 0;
let hooked = false;

function send(s: Partial<UpdateStatus>) {
  last = { ...last, ...s, currentVersion: app.getVersion() };
  getWin()?.webContents.send('update:status', last);
  if (process.env.ROWLIGHT_UPDATE_DEBUG) console.log('[update]', JSON.stringify(last));
}

export function updateStatus(): UpdateStatus {
  return last;
}

// macOS installs updates only for apps signed with a paid Apple certificate: there Rowlight tells you about the new
// version and "Download" opens the release page.
const manualInstall = process.platform === 'darwin';

const enabled = () => app.isPackaged || !!process.env.ROWLIGHT_UPDATE_URL;

export function initUpdater(win: () => BrowserWindow | null, mode: UpdateMode) {
  getWin = win;
  if (!enabled()) return;
  // Test hook: a local folder/server with latest.yml instead of GitHub.
  if (process.env.ROWLIGHT_UPDATE_URL) { autoUpdater.setFeedURL({ provider: 'generic', url: process.env.ROWLIGHT_UPDATE_URL }); autoUpdater.forceDevUpdateConfig = true; }
  // The Linux .deb asks for the admin password, so it installs only with "Restart & update", not while closing.
  const asksPassword = process.platform === 'linux' && !process.env.APPIMAGE;
  autoUpdater.autoInstallOnAppQuit = !process.env.ROWLIGHT_UPDATE_NO_INSTALL && !manualInstall && !asksPassword;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;

  autoUpdater.on('checking-for-update', () => send({ state: 'checking', error: undefined }));
  autoUpdater.on('update-available', (i) => send({ state: autoUpdater.autoDownload ? 'downloading' : 'available', version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => send({ state: 'up-to-date', version: undefined }));
  autoUpdater.on('download-progress', (p) => send({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => send({ state: 'downloaded', version: i.version, percent: 100 }));
  autoUpdater.on('error', (e) => send({ state: 'error', error: friendly(e) }));

  lastCheck = Date.now(); // the start-up check below covers the first window focus
  setMode(mode);

  // Extra chances to check: coming back to the window, and after sleep / unlock.
  if (!hooked) {
    hooked = true;
    const maybe = () => { if (mode !== 'off' && Date.now() - lastCheck > MIN_GAP_MS) checkNow(false); };
    app.on('browser-window-focus', maybe);
    powerMonitor.on('resume', () => setTimeout(maybe, 20_000)); // network needs a moment after wake-up
    powerMonitor.on('unlock-screen', maybe);
  }
}

/** Applies the Settings choice (also when it changes while running). */
export function setMode(m: UpdateMode) {
  if (!enabled()) return;
  mode = m;
  autoUpdater.autoDownload = mode === 'auto' && !manualInstall;
  clearInterval(timer);
  timer = undefined;
  if (mode === 'off') return;
  setTimeout(() => checkNow(false), 8_000); // shortly after start-up, not during it
  timer = setInterval(() => checkNow(false), CHECK_EVERY_MS);
}

export async function checkNow(manual = true): Promise<UpdateStatus> {
  if (!enabled()) {
    send({ state: 'error', error: 'Updates only work in the installed app.' });
    return last;
  }
  // While a download runs, wait. After one finished, keep checking: a newer release replaces the downloaded one.
  if (last.state === 'downloading') return last;
  if (last.state === 'downloaded' && !manual && Date.now() - lastCheck < CHECK_EVERY_MS) return last;
  lastCheck = Date.now();
  try {
    await autoUpdater.checkForUpdates();
  } catch (e) {
    if (manual) send({ state: 'error', error: friendly(e) });
  }
  return last;
}

export async function download(): Promise<void> {
  if (manualInstall) { await openReleases(); return; }
  send({ state: 'downloading', percent: 0 });
  try {
    await autoUpdater.downloadUpdate();
  } catch (e) {
    send({ state: 'error', error: friendly(e) });
  }
}

/** Closes Rowlight, runs the installer silently and starts the new version. */
export function installNow() {
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
}

export function openReleases() {
  return shell.openExternal(RELEASES_URL);
}

function friendly(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|net::/i.test(msg)) return 'Could not reach GitHub to check for updates (offline or blocked by a proxy).';
  if (/404/.test(msg)) return 'No update information found on GitHub yet.';
  return 'Update check failed: ' + msg.split('\n')[0];
}
