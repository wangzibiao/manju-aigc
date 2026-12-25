const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const APP_NAME = "屾哥漫剧";
const DEFAULT_URL = "http://localhost:3000";
const urlArg = process.argv.find((arg) => arg.startsWith("--url="));
const APP_URL = (urlArg ? urlArg.slice("--url=".length) : process.env.DESKTOP_APP_URL || DEFAULT_URL).replace(/\/+$/, "");

app.setName(APP_NAME);
app.setAppUserModelId("com.shenge.manju.desktop");

let mainWindow = null;

function settingsFile() {
  return path.join(app.getPath("userData"), "settings.json");
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
}

function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2), "utf8");
  return next;
}

function downloadRoot() {
  const saved = readSettings().downloadDir;
  return typeof saved === "string" && saved.trim() ? saved : path.join(app.getPath("downloads"), APP_NAME);
}

function dateStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function safeName(name) {
  return String(name || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .trim()
    .slice(0, 180);
}

function uniquePath(target) {
  if (!fs.existsSync(target)) return target;
  const ext = path.extname(target);
  const base = target.slice(0, target.length - ext.length);
  for (let index = 1; index < 1000; index += 1) {
    const next = `${base} (${index})${ext}`;
    if (!fs.existsSync(next)) return next;
  }
  return `${base}-${Date.now()}${ext}`;
}

function ensureDownloadRoot() {
  const root = downloadRoot();
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function isAppUrl(url) {
  try {
    return new URL(url).origin === new URL(APP_URL).origin;
  } catch {
    return false;
  }
}

async function serverReachable() {
  try {
    const response = await fetch(APP_URL, { signal: AbortSignal.timeout(4_000) });
    return response.status < 500;
  } catch {
    return false;
  }
}

async function loadApp() {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const ok = await serverReachable();
  if (!ok) {
    await mainWindow.loadFile(path.join(__dirname, "offline.html"), { query: { url: APP_URL } });
    return false;
  }
  await mainWindow.loadURL(APP_URL);
  return true;
}

function notifyDownload(filePath) {
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title: "下载完成",
    body: `${path.basename(filePath)}\n已保存到本机素材目录`,
  });
  notification.on("click", () => shell.showItemInFolder(filePath));
  notification.show();
}

function bindDownloads() {
  session.defaultSession.on("will-download", (_event, item) => {
    try {
      const folder = path.join(ensureDownloadRoot(), dateStamp());
      fs.mkdirSync(folder, { recursive: true });
      const fileName = safeName(item.getFilename()) || `download-${Date.now()}`;
      const target = uniquePath(path.join(folder, fileName));
      item.setSavePath(target);
      item.once("done", (_doneEvent, state) => {
        if (state === "completed") notifyDownload(target);
      });
    } catch (error) {
      console.error("[desktop] 下载保存失败", error);
    }
  });
}

function openDownloadFolder() {
  const root = ensureDownloadRoot();
  void shell.openPath(root);
  return root;
}

async function chooseDownloadFolder() {
  const options = {
    title: "选择素材保存目录",
    defaultPath: downloadRoot(),
    properties: ["openDirectory", "createDirectory"],
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths[0]) return downloadRoot();
  const next = writeSettings({ downloadDir: result.filePaths[0] });
  mainWindow?.webContents.send("desktop:download-dir", next.downloadDir);
  return next.downloadDir;
}

function buildMenu() {
  const template = [
    {
      label: "文件",
      submenu: [
        { label: "打开素材文件夹", click: () => openDownloadFolder() },
        { label: "选择素材保存目录…", click: () => void chooseDownloadFolder() },
        { type: "separator" },
        {
          label: "重新加载页面",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
          },
        },
        { type: "separator" },
        { role: "quit", label: "退出" },
      ],
    },
    {
      label: "视图",
      submenu: [
        { role: "toggleDevTools", label: "开发者工具" },
        { role: "togglefullscreen", label: "全屏" },
        { role: "zoomIn", label: "放大" },
        { role: "zoomOut", label: "缩小" },
        { role: "resetZoom", label: "实际大小" },
      ],
    },
    {
      label: "帮助",
      submenu: [
        {
          label: "关于",
          click: () => {
            const options = {
              type: "info",
              title: `关于${APP_NAME}`,
              message: `${APP_NAME} 桌面版`,
              detail: `版本：${app.getVersion()}\n服务地址：${APP_URL}\nElectron：${process.versions.electron}\n素材目录：${downloadRoot()}`,
            };
            void (mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options));
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: APP_NAME,
    backgroundColor: "#f6f8fc",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) return { action: "allow" };
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url) || url.startsWith("file:")) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) void shell.openExternal(url);
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("[desktop] 渲染进程退出", details.reason, details.exitCode);
  });

  mainWindow.webContents.on("did-fail-load", (_event, code, description, url) => {
    console.error("[desktop] 页面加载失败", code, description, url);
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  void loadApp();
}

ipcMain.handle("desktop:retry", () => loadApp());
ipcMain.handle("desktop:open-downloads", () => openDownloadFolder());
ipcMain.handle("desktop:choose-download-dir", () => chooseDownloadFolder());
ipcMain.handle("desktop:get-download-dir", () => downloadRoot());

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    bindDownloads();
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
      callback(["notifications", "clipboard-sanitized-write", "fullscreen"].includes(permission));
    });
    buildMenu();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
