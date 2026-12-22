import { join } from 'node:path';
import { app, BrowserWindow, dialog, shell } from 'electron';

let window, server, finished = false;

async function start() {
  await app.whenReady();
  // The install folder is replaced on update, so data lives in the user's profile.
  process.env.NETSCOPE_DATA = join(app.getPath('userData'), 'data');
  // adb's server outlives the app and would otherwise keep the install folder in use.
  process.chdir(app.getPath('home'));
  server = await import('../src/main.js');
  window = new BrowserWindow({ width: 1400, height: 900, minWidth: 700, minHeight: 500, title: 'NetScope', backgroundColor: '#0f1218', autoHideMenuBar: true });
  // The page only ever shows NetScope itself; captured links must not take over the window.
  window.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== server.address) event.preventDefault(); });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  await window.loadURL(server.address);
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  // Devices still point at this computer: undo that before the process ends.
  app.on('before-quit', async (event) => {
    if (finished || !server) return;
    event.preventDefault();
    await server.restoreDevices().catch(console.error);
    finished = true;
    app.quit();
  });
  start().catch((error) => {
    dialog.showErrorBox('NetScope could not start', error.message);
    app.exit(1);
  });
} else {
  app.quit();
}
