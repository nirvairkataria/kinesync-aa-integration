const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bridgeStatus', {
  onStatus(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('bridge:status', listener);
    return () => ipcRenderer.off('bridge:status', listener);
  },
});

contextBridge.exposeInMainWorld('bridgeAPI', {
  getSettings() {
    return ipcRenderer.invoke('bridge:settings:get');
  },
  saveSettings(patch) {
    return ipcRenderer.invoke('bridge:settings:set', patch);
  },
  startNgrokRelay(options) {
    return ipcRenderer.invoke('ngrok:relay:start', options);
  },
  stopNgrokRelay() {
    return ipcRenderer.invoke('ngrok:relay:stop');
  },
  authenticateNgrok(token) {
    return ipcRenderer.invoke('ngrok:authenticate', token);
  },
  renderQrCode(text) {
    return ipcRenderer.invoke('bridge:qr:render', String(text || ''));
  },
});

contextBridge.exposeInMainWorld('bridgeSettings', {
  get() {
    return ipcRenderer.invoke('bridge:settings:get');
  },
  set(patch) {
    return ipcRenderer.invoke('bridge:settings:set', patch);
  },
});

contextBridge.exposeInMainWorld('spotifyAuth', {
  login() {
    return ipcRenderer.invoke('spotify:login');
  },
  logout() {
    return ipcRenderer.invoke('spotify:logout');
  },
  getStatus() {
    return ipcRenderer.invoke('spotify:status');
  },
  showDesktopApp() {
    return ipcRenderer.invoke('spotify:desktop:show');
  },
});

contextBridge.exposeInMainWorld('bridgeLyrics', {
  exportTtml() {
    return ipcRenderer.invoke('bridge:lyrics:export-ttml');
  },
  exportIdentity() {
    return ipcRenderer.invoke('bridge:lyrics:export-identity');
  },
  exportLrcRed(options = {}) {
    return ipcRenderer.invoke('bridge:lyrics:export-lrc-red', options);
  },
  cancelLrcRedExport(requestId) {
    return ipcRenderer.invoke('bridge:lyrics:export-lrc-red:cancel', { requestId });
  },
  saveToVault(options = {}) {
    return ipcRenderer.invoke('bridge:lyrics:vault:save', options);
  },
  importToVault(options = {}) {
    return ipcRenderer.invoke('bridge:lyrics:vault:import', options);
  },
  importTtmlToVault(options = {}) {
    return ipcRenderer.invoke('bridge:lyrics:vault:import', options);
  },
  listVaultEntries() {
    return ipcRenderer.invoke('bridge:lyrics:vault:list');
  },
  exportVaultEntry(vaultId, format = 'ttml') {
    return ipcRenderer.invoke('bridge:lyrics:vault:export', { vaultId, format });
  },
  openVaultFolder() {
    return ipcRenderer.invoke('bridge:lyrics:vault:open-folder');
  },
});

// The lyrics view: the same playback and lyrics packets the phone receives,
// and the same commands (seek, play/pause, source, translation).
contextBridge.exposeInMainWorld('bridgeLyricsView', {
  getCurrent() {
    return ipcRenderer.invoke('lyrics-view:current');
  },
  command(packet) {
    ipcRenderer.send('lyrics-view:command', packet);
  },
  onPlayback(callback) {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on('lyrics-view:playback', listener);
    return () => ipcRenderer.off('lyrics-view:playback', listener);
  },
  onLyrics(callback) {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on('lyrics-view:lyrics', listener);
    return () => ipcRenderer.off('lyrics-view:lyrics', listener);
  },
  /** This fork: the phone's translation language when it changes ({ phoneTranslationLanguage }). */
  onSettings(callback) {
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('lyrics-view:settings', listener);
    return () => ipcRenderer.off('lyrics-view:settings', listener);
  },
  setPinned(pinned) {
    return ipcRenderer.invoke('window:pin', Boolean(pinned));
  },
  // The lyrics in their own small window (lyrics-popout.html).
  popOut() {
    return ipcRenderer.invoke('lyrics-view:popout:open');
  },
  closePopout(options = {}) {
    return ipcRenderer.invoke('lyrics-view:popout:close', { showInWindow: Boolean(options.showInWindow) });
  },
  isPoppedOut() {
    return ipcRenderer.invoke('lyrics-view:popout:state');
  },
  onPopoutChanged(callback) {
    const listener = (_event, isOpen) => callback(Boolean(isOpen));
    ipcRenderer.on('lyrics-view:popout', listener);
    return () => ipcRenderer.off('lyrics-view:popout', listener);
  },
  /** The pop-out has no frame: its own minimize and full screen buttons. */
  minimizeWindow() {
    return ipcRenderer.invoke('lyrics-view:window:minimize');
  },
  setFullScreen(on) {
    return ipcRenderer.invoke('lyrics-view:window:fullscreen', Boolean(on));
  },
  onFullScreenChange(callback) {
    const listener = (_event, on) => callback(Boolean(on));
    ipcRenderer.on('lyrics-view:window:fullscreen-changed', listener);
    return () => ipcRenderer.off('lyrics-view:window:fullscreen-changed', listener);
  },
  onShowInWindow(callback) {
    const listener = () => callback();
    ipcRenderer.on('lyrics-view:show', listener);
    return () => ipcRenderer.off('lyrics-view:show', listener);
  },
});

// Sync Studio (sync-studio.html): the song as the lyrics view gets it, its
// playback commands, and saving or exporting a sync.
contextBridge.exposeInMainWorld('bridgeSyncStudio', {
  open() {
    return ipcRenderer.invoke('sync-studio:open');
  },
  getCurrent() {
    return ipcRenderer.invoke('lyrics-view:current');
  },
  command(packet) {
    ipcRenderer.send('lyrics-view:command', packet);
  },
  onPlayback(callback) {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on('lyrics-view:playback', listener);
    return () => ipcRenderer.off('lyrics-view:playback', listener);
  },
  onLyrics(callback) {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on('lyrics-view:lyrics', listener);
    return () => ipcRenderer.off('lyrics-view:lyrics', listener);
  },
  saveToVault(track, lyrics) {
    return ipcRenderer.invoke('sync-studio:vault:save', { track, lyrics });
  },
  exportFile(options) {
    return ipcRenderer.invoke('sync-studio:export', options);
  },
  // "Ask Gemini": the request goes out from the main process, with the bridge's key.
  gemini(model, body) {
    return ipcRenderer.invoke('sync-studio:gemini', { model, body });
  },
});

// The window's title strip: drawn by the page on Windows, hidden in Focus.
contextBridge.exposeInMainWorld('bridgeWindow', {
  customTitleBar: process.platform === 'win32',
  setChromeHidden(hidden) {
    return ipcRenderer.invoke('window:chrome', Boolean(hidden));
  },
  openMenu() {
    return ipcRenderer.invoke('window:menu');
  },
});
