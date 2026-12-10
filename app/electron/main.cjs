const { app, BrowserWindow, ipcMain, desktopCapturer, session, shell, Notification, systemPreferences } = require('electron');
const path = require('node:path');

const isDev = !app.isPackaged && process.argv.includes('--dev');
let win;
let chosenSourceId = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: '#03110b',
    title: 'Aasiom Table',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? undefined : { color: '#00000000', symbolColor: '#a7f3d0', height: 40 },
    trafficLightPosition: { x: 16, y: 14 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true, // built-in PDF viewer for document previews
    },
  });

  win.once('ready-to-show', () => win.show());

  if (isDev) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  // External links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(async () => {
  // macOS blocks camera/mic for apps until the user allows them; ask up front so meetings just work.
  if (process.platform === 'darwin') {
    for (const media of ['microphone', 'camera']) {
      if (systemPreferences.getMediaAccessStatus(media) !== 'granted') {
        await systemPreferences.askForMediaAccess(media).catch(() => false);
      }
    }
  }

  // Camera, microphone, notifications and screen capture are allowed for the app's own window.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'notifications', 'display-capture', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler(() => true);

  // getDisplayMedia() in the renderer → share the window/screen the user picked in our picker.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    const source = sources.find((s) => s.id === chosenSourceId) || sources.find((s) => s.id.startsWith('screen:'));
    chosenSourceId = null;
    if (!source) return callback({});
    callback({ video: source });
  });

  ipcMain.handle('screens:list', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 } });
    return sources
      .filter((s) => !s.name.startsWith('Aasiom Table') || s.id.startsWith('screen:'))
      .map((s) => ({ id: s.id, name: s.name, kind: s.id.startsWith('screen:') ? 'screen' : 'window', thumbnail: s.thumbnail.toDataURL() }));
  });
  ipcMain.handle('screens:choose', (_e, id) => {
    chosenSourceId = id;
  });
  ipcMain.handle('notify', (_e, { title, body }) => {
    if (Notification.isSupported() && win && !win.isFocused()) {
      const n = new Notification({ title, body, silent: false });
      n.on('click', () => {
        win.show();
        win.focus();
      });
      n.show();
    }
  });
  ipcMain.handle('window:flash', () => {
    if (win && !win.isFocused()) win.flashFrame(true);
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
