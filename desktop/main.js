import { join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, safeStorage, shell } from 'electron';

const TITLE_HEIGHT = 41, DARK = { color: '#11141a', symbolColor: '#f0f2f5' }, LIGHT = { color: '#f4f6f8', symbolColor: '#131a22' };
let window, server, finished = false;

// Only what the page cannot do itself. The usual menu would bind Ctrl+W to closing the window and Ctrl+R to reloading it.
function buildMenu() {
  const mac = process.platform === 'darwin' ? [{ role: 'appMenu' }] : [];
  Menu.setApplicationMenu(Menu.buildFromTemplate([...mac, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CommandOrControl+=', visible: false }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] }]));
}
async function start() {
  await app.whenReady();
  buildMenu();
  // The install folder is replaced on update, so data lives in the user's profile.
  process.env.NETSCOPE_DATA = join(app.getPath('userData'), 'data');
  // adb's server outlives the app and would otherwise keep the install folder in use.
  process.chdir(app.getPath('home'));
  // Secret variables are encrypted by the system for this user. Where it cannot, they are not saved at all.
  if (safeStorage.isEncryptionAvailable()) globalThis.netscopeVault = { encrypt: (s) => safeStorage.encryptString(s).toString('base64'), decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')) };
  server = await import('../src/main.js');
  window = new BrowserWindow({
    width: 1440, height: 860, minWidth: 900, minHeight: 560, title: 'NetScope', backgroundColor: DARK.color, autoHideMenuBar: true,
    // The page draws the title bar. The window buttons stay the system's own, with snap layouts and everything else.
    titleBarStyle: 'hidden', titleBarOverlay: { ...DARK, height: TITLE_HEIGHT },
  });
  window.webContents.on('did-change-theme-color', (event, color) => {
    if (process.platform !== 'darwin' && color) window.setTitleBarOverlay({ ...(color.toLowerCase() === LIGHT.color ? LIGHT : DARK), height: TITLE_HEIGHT });
  });
  // The page only ever shows NetScope itself; captured links must not take over the window.
  window.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== server.address) event.preventDefault(); });
  window.webContents.setWindowOpenHandler(({ url }) => {
    // A request in a window of its own is still NetScope's own page.
    if (new URL(url).origin === server.address) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, title: 'NetScope', backgroundColor: DARK.color, titleBarStyle: 'default', titleBarOverlay: false } };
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
