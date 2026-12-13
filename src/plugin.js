const { Plugin, ItemView, Platform, PluginSettingTab, Setting, setIcon, Notice } = require('obsidian');

const VIEW_TYPE = 'consultation-calendar-view';
const VIEW_TITLE = '咨询日程';
const SYNC_FOLDER = 'MAPcalender';
const SYNC_V3_FOLDER = `${SYNC_FOLDER}/sync-v3`;
const SyncCore = require('./sync-core');
const { CalendarSyncService } = require('./sync-service');
const CALENDAR_HTML_BASE64 = '__CALENDAR_HTML_BASE64__';
let embeddedCalendarHtml = '';

function decodeEmbeddedCalendarHtml() {
  if (embeddedCalendarHtml) return embeddedCalendarHtml;
  const binary = atob(CALENDAR_HTML_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  embeddedCalendarHtml = new TextDecoder('utf-8').decode(bytes);
  return embeddedCalendarHtml;
}

function contentHash(value) {
  const text = String(value || '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(16)}-${text.length}`;
}

function sanitizeNotePart(value) {
  return (
    String(value || '')
      .replace(/[\\/:*?"<>|#^[\]]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || '个案'
  );
}

function sanitizeTag(value) {
  return String(value || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}_/-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function sanitizeFolderPath(value) {
  return String(value || '')
    .split('/')
    .map(sanitizeNotePart)
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
}

function yamlString(value) {
  return JSON.stringify(String(value == null ? '' : value));
}

class ConsultationCalendarView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.noteMessageHandler = null;
    this.loadTimeout = null;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return VIEW_TITLE;
  }

  getIcon() {
    return 'calendar';
  }

  async onOpen() {
    const container = this.containerEl.children[1];
    container.replaceChildren();
    container.classList.add('consultation-calendar-host');

    const header = document.createElement('div');
    header.className = 'consultation-calendar-header';
    const icon = document.createElement('span');
    icon.className = 'consultation-calendar-header-icon';
    setIcon(icon, 'calendar');
    const title = document.createElement('span');
    title.textContent = VIEW_TITLE;
    header.appendChild(icon);
    header.appendChild(title);
    const openButton = document.createElement('button');
    openButton.className = 'consultation-calendar-open';
    openButton.textContent = '在浏览器打开';
    openButton.addEventListener('click', () => {
      this.plugin.openInBrowser().catch((error) => {
        console.error('consultation-calendar open browser failed', error);
        new Notice(`无法在浏览器打开：${error.message || error}`);
      });
    });
    if (!Platform.isMobile) header.appendChild(openButton);
    container.appendChild(header);

    const loading = document.createElement('div');
    loading.className = 'consultation-calendar-loading';
    loading.textContent = '正在准备咨询日程…';
    container.appendChild(loading);

    const frame = document.createElement('iframe');
    frame.className = 'consultation-calendar-frame';
    frame.setAttribute('title', VIEW_TITLE);
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups');
    container.appendChild(frame);
    let frameStarted = false;
    let frameLoaded = false;
    frame.addEventListener('load', () => {
      if (!frameStarted || frameLoaded) return;
      frameLoaded = true;
      loading.remove();
    });
    frame.addEventListener('error', () => {
      if (!frameStarted) return;
      loading.textContent = '无法加载咨询日程：iframe 加载失败';
      loading.classList.add('consultation-calendar-loading--error');
    });
    this.loadTimeout = setTimeout(() => {
      if (!frameStarted || frameLoaded) return;
      loading.textContent = '日历加载超时，请关闭面板后重试。';
      loading.classList.add('consultation-calendar-loading--error');
    }, 15000);

    this.noteMessageHandler = async (event) => {
      if (!frame.contentWindow || event.source !== frame.contentWindow) return;
      const data = event.data;
      if (!data || data.type !== 'consultation-calendar:notes-request') return;
      try {
        const result = await this.plugin.handleNoteRequest(data.action, data.payload || {});
        event.source.postMessage(
          { type: 'consultation-calendar:notes-result', id: data.id, ok: true, data: result },
          '*',
        );
      } catch (error) {
        console.error('consultation-calendar note request failed', error);
        event.source.postMessage(
          {
            type: 'consultation-calendar:notes-result',
            id: data.id,
            ok: false,
            error: error.message || String(error),
          },
          '*',
        );
      }
    };
    window.addEventListener('message', this.noteMessageHandler);

    try {
      const html = await this.plugin.getCalendarHtml();
      if (!html) throw new Error('无法载入内嵌日历');
      frameStarted = true;
      if (Platform.isMobile) {
        frame.srcdoc = html;
      } else {
        const src = await this.plugin.getCalendarSrc();
        if (src) {
          frame.src = src;
        } else {
          console.error('consultation-calendar local html unavailable; falling back to srcdoc');
          new Notice('日历本地缓存生成失败，已使用内嵌模式；桌面旧数据可能不可见。');
          frame.srcdoc = html;
        }
      }
    } catch (error) {
      if (this.loadTimeout) clearTimeout(this.loadTimeout);
      console.error('consultation-calendar load failed', error);
      loading.textContent = `无法加载咨询日程：${error.message}`;
      loading.classList.add('consultation-calendar-loading--error');
      return;
    }
  }

  onClose() {
    if (this.loadTimeout) {
      clearTimeout(this.loadTimeout);
      this.loadTimeout = null;
    }
    if (this.noteMessageHandler) {
      window.removeEventListener('message', this.noteMessageHandler);
      this.noteMessageHandler = null;
    }
  }
}

class MapcalenderSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'MAPcalender' });
    containerEl.createEl('p', {
      text: '如果手机上找不到入口：先在设置里点下面的“打开日历”，或者重新加载 Obsidian。移动端启用插件后会自动尝试打开一次。',
    });

    new Setting(containerEl)
      .setName('打开 MAPcalender')
      .setDesc('打开咨询日历面板。')
      .addButton((button) =>
        button
          .setButtonText('打开日历')
          .setCta()
          .onClick(() => this.plugin.activateView()),
      );

    new Setting(containerEl)
      .setName('跨设备同步')
      .setDesc(
        '日历操作保存在 Vault 的 MAPcalender/sync-v3/。请在每台设备的 Obsidian Sync 中开启“同步所有其他类型”，并确认此目录未被排除。首次升级请在日历设置 → 数据中选择迁移来源。',
      );

    const pathLine = containerEl.createEl('p');
    pathLine.createEl('strong', { text: '同步文件：' });
    pathLine.createEl('code', { text: SYNC_V3_FOLDER });

    new Setting(containerEl)
      .setName('移动端入口')
      .setDesc('iPhone / iPad 启用插件后会自动打开；也可用左侧日历图标或命令“MAPcalender: 打开日历”。');
  }
}

module.exports = class ConsultationCalendarPlugin extends Plugin {
  async onload() {
    this.calendarSync = new CalendarSyncService({
      adapter: this.app.vault.adapter, folder: SYNC_V3_FOLDER,
      localFolder: this.getDir(), core: SyncCore,
      uuid: SyncCore.uuid,
      ensureSharedFolder: folder => this.ensureFolder(folder),
      publish: (path, content) => this.app.vault.create(path, content),
    });
    const refresh = () => {
      if (!this.syncRefreshPending) {
        this.syncRefreshPending = this.calendarSync.tick()
          .catch(error => console.error('MAPcalender host sync failed', error))
          .finally(() => { this.syncRefreshPending = null; });
      }
    };
    await this.calendarSync.load();
    // Device identity must be on disk before an iframe scopes its recovery queue to it.
    await this.calendarSync.serial(() => this.calendarSync.persist());
    refresh();
    this.registerInterval(window.setInterval(refresh, 7000));
    this.registerDomEvent(window, 'focus', refresh);
    this.registerDomEvent(document, 'visibilitychange', () => { if (!document.hidden) refresh(); });
    for (const event of ['create', 'modify', 'delete']) {
      this.registerEvent(this.app.vault.on(event, file => {
        if (file.path.startsWith(SYNC_V3_FOLDER + '/')) refresh();
      }));
    }
    this.registerView(VIEW_TYPE, (leaf) => new ConsultationCalendarView(leaf, this));

    this.addRibbonIcon('calendar', VIEW_TITLE, () => {
      this.activateView();
    });

    this.statusBarItem = null;
    if (!Platform.isMobile) {
      this.statusBarItem = this.addStatusBarItem();
      this.statusBarItem.classList.add('mod-clickable');
      this.statusBarItem.textContent = `📅 ${VIEW_TITLE}`;
      this.statusBarItem.setAttribute('aria-label', VIEW_TITLE);
      this.statusBarItem.addEventListener('click', () => this.activateView());
    }

    this.addSettingTab(new MapcalenderSettingTab(this.app, this));

    this.addCommand({
      id: 'open-mapcalender',
      name: 'MAPcalender: 打开日历',
      callback: () => this.activateView(),
    });

    this.addCommand({
      id: 'open-consultation-calendar',
      name: '打开咨询日程',
      callback: () => this.activateView(),
    });

    if (!Platform.isMobile) {
      this.addCommand({
        id: 'open-consultation-calendar-browser',
        name: '在浏览器中打开咨询日程',
        callback: async () => {
          try {
            await this.openInBrowser();
          } catch (error) {
            console.error('consultation-calendar open browser failed', error);
            new Notice(`无法在浏览器打开：${error.message || error}`);
          }
        },
      });
    }

    this.app.workspace.onLayoutReady(() => {
      if (!Platform.isMobile) return;
      if (this.app.workspace.getLeavesOfType(VIEW_TYPE).length > 0) return;
      setTimeout(() => this.activateView(), 600);
    });
  }

  getDir() {
    return this.manifest.dir || '';
  }

  getBasePath() {
    return this.app.vault.adapter.basePath || '';
  }

  async ensureLocalHtml() {
    if (Platform.isMobile) return false;
    const dir = this.getDir();
    const basePath = this.getBasePath();
    if (!dir || !basePath) return false;
    const relative = `${dir}/calendar.local.html`;
    try {
      const html = await this.getCalendarHtml();
      if (!html) return false;
      let exists = false;
      let current = '';
      try {
        exists = await this.app.vault.adapter.exists(relative);
        if (exists) current = await this.app.vault.adapter.read(relative);
      } catch (error) {
        console.warn('consultation-calendar adapter read local html failed', error);
      }
      if (!exists || current !== html) {
        let written = false;
        try {
          await this.app.vault.adapter.write(relative, html);
          written = true;
        } catch (error) {
          console.warn('consultation-calendar adapter write local html failed', error);
        }
        if (!written) {
          const fs = require('fs');
          const path = require('path');
          const full = path.join(basePath, relative);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, html, 'utf8');
        }
      }
      return true;
    } catch (error) {
      console.error('consultation-calendar local html write failed', error);
      return false;
    }
  }

  async getCalendarSrc() {
    if (Platform.isMobile) return '';
    const dir = this.getDir();
    if (!dir) return '';
    const ready = await this.ensureLocalHtml();
    if (!ready) return '';
    const relative = `${dir}/calendar.local.html`;
    try {
      const src = this.app.vault.adapter.getResourcePath(relative);
      if (src) return src;
    } catch (error) {
      console.warn('consultation-calendar getResourcePath failed', error);
    }
    if (this.getBasePath()) {
      const full = `${this.getBasePath()}/${relative}`.replace(/\\/g, '/');
      return `app://local/${encodeURI(full)}`;
    }
    return '';
  }

  async getCalendarFileUrl() {
    if (Platform.isMobile) return '';
    const dir = this.getDir();
    const basePath = this.getBasePath();
    if (!dir || !basePath) return '';
    const ready = await this.ensureLocalHtml();
    if (!ready) return '';
    const full = `${basePath}/${dir}/calendar.local.html`.replace(/\\/g, '/');
    const normalized = full.startsWith('/') ? full : `/${full}`;
    return `file://${encodeURI(normalized)}`;
  }

  async openInBrowser() {
    if (Platform.isMobile) return;
    const url = await this.getCalendarFileUrl();
    if (!url) throw new Error('本地日历文件生成失败');
    require('electron').shell.openExternal(url);
  }

  readParentLegacyData() {
    if (Platform.isMobile) return null;
    try {
      const raw = window.localStorage.getItem('dsh.consultation-schedule.v2');
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.cases) || !Array.isArray(data.events)) return null;
      return { data, hash: `parent-${contentHash(raw)}` };
    } catch (error) {
      console.warn('consultation-calendar parent legacy data read failed', error);
      return null;
    }
  }

  async getCalendarHtml() {
    let html = '';
    try {
      html = decodeEmbeddedCalendarHtml();
    } catch (error) {
      console.error('consultation-calendar embedded html decode failed', error);
      return '';
    }
    // Legacy candidates are reconciled by the host service; never inject stale data.json over a journal.
    const key = JSON.stringify(this.calendarSync.state.deviceId);
    const script = `<script>window.__MAPCALENDER_SYNC_KEY__=${key};</script>`;
    return html.replace('</head>', `${script}</head>`);
  }

  findNotePaths(titleBase) {
    const base = sanitizeNotePart(titleBase);
    const files = this.app.vault.getMarkdownFiles();
    const matches = [];
    for (const file of files) {
      const name = file.basename;
      if (name === base) {
        matches.push({ file, suffix: 1 });
        continue;
      }
      if (!name.startsWith(`${base}-`)) continue;
      const suffix = name.slice(base.length + 1);
      if (!/^\d+$/.test(suffix)) continue;
      matches.push({ file, suffix: Number(suffix) });
    }
    matches.sort((a, b) => (a.suffix === b.suffix ? a.file.path.localeCompare(b.file.path) : a.suffix - b.suffix));
    return matches.map((item) => item.file.path);
  }

  getNoteFolder(payload) {
    const root = sanitizeFolderPath(payload.rootFolder || '');
    const caseFolder = payload.folderPerCase ? sanitizeNotePart(payload.caseName) : '';
    return [root, caseFolder].filter(Boolean).join('/');
  }

  async ensureFolder(folder) {
    if (!folder) return;
    const parts = folder.split('/');
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (this.app.vault.getAbstractFileByPath(current)) continue;
      try {
        await this.app.vault.createFolder(current);
      } catch (error) {
        if (!this.app.vault.getAbstractFileByPath(current)) throw error;
      }
    }
  }

  async nextNotePath(payload) {
    const base = sanitizeNotePart(payload.titleBase);
    const folder = this.getNoteFolder(payload);
    await this.ensureFolder(folder);
    const existing = new Set(this.findNotePaths(base).map((path) => path.split('/').pop().replace(/\.md$/i, '')));
    let index = 1;
    while (true) {
      const name = index === 1 ? base : `${base}-${index}`;
      const path = folder ? `${folder}/${name}.md` : `${name}.md`;
      if (!existing.has(name) && !this.app.vault.getAbstractFileByPath(path)) return { path, name, folder };
      index += 1;
    }
  }

  async createNote(payload) {
    const { path, name } = await this.nextNotePath(payload);
    const tags = Array.from(
      new Set(
        (Array.isArray(payload.tags) ? payload.tags : [])
          .map((tag) => sanitizeTag(tag))
          .filter(Boolean),
      ),
    );
    const frontmatter = ['---'];
    if (tags.length > 0) {
      frontmatter.push('tags:');
      for (const tag of tags) frontmatter.push(`  - ${tag}`);
    }
    frontmatter.push(`case: ${yamlString(payload.caseName || '')}`);
    frontmatter.push(`date: ${payload.date || ''}`);
    frontmatter.push(`session: ${Number(payload.sessionNumber) || 1}`);
    frontmatter.push(`mode: ${payload.mode || ''}`);
    frontmatter.push('---', '');
    const content = `${frontmatter.join('\n')}\n`;
    await this.app.vault.create(path, content);
    return { path };
  }

  async saveExportFile(payload) {
    const folder = '咨询日程导出';
    await this.ensureFolder(folder);
    const rawName = String(payload.filename || '').trim();
    const base = (sanitizeNotePart(rawName.replace(/\.json$/i, '')) || '咨询日程-数据').slice(0, 110);
    let index = 1;
    let path = `${folder}/${base}.json`;
    while (this.app.vault.getAbstractFileByPath(path)) {
      index += 1;
      path = `${folder}/${base}-${index}.json`;
    }
    await this.app.vault.create(path, String(payload.content || ''));
    return { path };
  }

  async openNote(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file) throw new Error('笔记文件不存在');
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.openFile(file);
    return { path: file.path };
  }

  async exportBackup(payload) {
    const base = sanitizeNotePart(payload && payload.folderName) || 'MAPcalender 数据备份 Data Backup';
    let folder = base;
    let index = 2;
    while (this.app.vault.getAbstractFileByPath(folder)) {
      folder = `${base}-${index}`;
      index += 1;
    }
    await this.app.vault.createFolder(folder);
    const dataPath = `${folder}/data.json`;
    const noteName = sanitizeNotePart(payload && payload.noteName) || '数据说明 Data Notes.md';
    const notePath = `${folder}/${noteName}`;
    await this.app.vault.create(dataPath, String((payload && payload.dataContent) || ''));
    await this.app.vault.create(notePath, String((payload && payload.noteContent) || ''));
    return { folder, dataPath, notePath };
  }

  async handleNoteRequest(action, payload) {
    if (action === 'query') {
      return { paths: this.findNotePaths(payload.titleBase) };
    }
    if (action === 'ensure') {
      const paths = this.findNotePaths(payload.titleBase);
      if (paths.length > 0) return { path: paths[paths.length - 1] };
      return this.createNote(payload);
    }
    if (action === 'add') {
      return this.createNote(payload);
    }
    if (action === 'open') {
      return this.openNote(payload.path);
    }
    if (action === 'saveFile') {
      return this.saveExportFile(payload);
    }
    if (action === 'exportBackup') {
      return this.exportBackup(payload);
    }
    if (action === 'calendarOpen') {
      const parent = this.readParentLegacyData();
      return this.calendarSync.open({ ...payload, parentLegacy: parent && parent.data });
    }
    if (action === 'calendarStatus') return this.calendarSync.tick();
    if (action === 'calendarCommit') return this.calendarSync.commit(payload);
    if (action === 'calendarSource') return this.calendarSync.preview(payload.sourceId);
    if (action === 'calendarMigrate') return this.calendarSync.migrate(payload.sourceId);
    if (action === 'calendarImport') return this.calendarSync.importData(payload);
    if (action === 'calendarResolve') return this.calendarSync.resolve(payload);
    throw new Error(`Unknown note action: ${action}`);
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = Platform.isMobile
        ? workspace.getLeaf(true)
        : workspace.getRightLeaf(false) || workspace.getLeaf(true);
      if (!leaf) return;
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
    if (this.statusBarItem) {
      this.statusBarItem.remove();
      this.statusBarItem = null;
    }
  }
};
