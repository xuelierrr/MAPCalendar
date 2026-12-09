const { Plugin, ItemView, Platform, PluginSettingTab, Setting, setIcon, requestUrl } = require('obsidian');

const VIEW_TYPE = 'consultation-calendar-view';
const VIEW_TITLE = '咨询日程';
const SYNC_FOLDER = 'MAPcalender';
const SYNC_FILE = `${SYNC_FOLDER}/同步数据.json`;
const REACT_URL = 'https://unpkg.com/react@18.3.1/umd/react.production.min.js';
const REACT_DOM_URL = 'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js';
const REACT_TAG = '<script src="https://unpkg.com/react@18.3.1/umd/react.production.min.js"></script>';
const REACT_DOM_TAG = '<script src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js"></script>';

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
    openButton.addEventListener('click', () => this.plugin.openInBrowser());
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
      if (Platform.isMobile) {
        const html = await this.plugin.getCalendarHtml();
        if (!html) throw new Error('无法读取 calendar.html');
        frame.srcdoc = html;
      } else {
        const src = await this.plugin.getCalendarSrc();
        if (!src) throw new Error('无法取得 calendar.html 的资源路径');
        frame.src = src;
      }
    } catch (error) {
      console.error('consultation-calendar load failed', error);
      loading.textContent = `无法加载咨询日程：${error.message}\n请确认 calendar.html 与 main.js 位于同一插件目录。`;
      loading.classList.add('consultation-calendar-loading--error');
      return;
    }
    loading.remove();
  }

  onClose() {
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
        '日历数据会写入 Vault 的 MAPcalender/同步数据.json。使用 Obsidian Sync、iCloud 或其他 Vault 同步服务同步这个文件；Windows 版选择同一个文件夹即可互通。',
      );

    const pathLine = containerEl.createEl('p');
    pathLine.createEl('strong', { text: '同步文件：' });
    pathLine.createEl('code', { text: SYNC_FILE });

    new Setting(containerEl)
      .setName('移动端入口')
      .setDesc('iPhone / iPad 启用插件后会自动打开；也可用左侧日历图标或命令“MAPcalender: 打开日历”。');
  }
}

module.exports = class ConsultationCalendarPlugin extends Plugin {
  async onload() {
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
        callback: () => this.openInBrowser(),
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

    let fs;
    let path;
    try {
      fs = require('fs');
      path = require('path');
    } catch (error) {
      console.warn('consultation-calendar fs unavailable', error);
      return false;
    }

    const sourcePath = path.join(basePath, dir, 'calendar.html');
    const localPath = path.join(basePath, dir, 'calendar.local.html');

    try {
      if (fs.existsSync(localPath)) {
        const sourceStat = fs.statSync(sourcePath);
        const localStat = fs.statSync(localPath);
        if (localStat.mtimeMs >= sourceStat.mtimeMs) {
          const sourceText = fs.readFileSync(sourcePath, 'utf8');
          const localText = fs.readFileSync(localPath, 'utf8');
          if (
            sourceText.includes('__CONSULTATION_SEED__') ===
            localText.includes('__CONSULTATION_SEED__')
          ) {
            return true;
          }
        }
      }
    } catch (error) {
      console.warn('consultation-calendar local cache check failed', error);
    }

    try {
      const source = fs.readFileSync(sourcePath, 'utf8');
      if (!source.includes(REACT_TAG) || !source.includes(REACT_DOM_TAG)) return false;

      const [reactResponse, reactDomResponse] = await Promise.all([
        requestUrl({ url: REACT_URL }),
        requestUrl({ url: REACT_DOM_URL }),
      ]);
      const react = String(reactResponse.text || '').replace(/<\/script/gi, '<\\/script');
      const reactDom = String(reactDomResponse.text || '').replace(/<\/script/gi, '<\\/script');
      if (!react || !reactDom) return false;

      const html = source
        .replace(REACT_TAG, () => `<script>${react}</script>`)
        .replace(REACT_DOM_TAG, () => `<script>${reactDom}</script>`);
      fs.writeFileSync(localPath, html, 'utf8');
      return true;
    } catch (error) {
      console.warn('consultation-calendar local cache build failed', error);
      return false;
    }
  }

  async readSyncFile() {
    try {
      const exists = await this.app.vault.adapter.exists(SYNC_FILE);
      if (!exists) return { exists: false, content: '' };
      const content = await this.app.vault.adapter.read(SYNC_FILE);
      return { exists: true, content };
    } catch (error) {
      console.error('MAPcalender sync read failed', error);
      return { exists: false, content: '', error: error.message || String(error) };
    }
  }

  async writeSyncFile(content) {
    await this.ensureFolder(SYNC_FOLDER);
    await this.app.vault.adapter.write(SYNC_FILE, String(content || ''));
    return { path: SYNC_FILE };
  }

  async getCalendarHtml() {
    const dir = this.getDir();
    if (!dir) return '';
    const relative = `${dir}/calendar.html`;
    let source = '';
    try {
      source = await this.app.vault.adapter.read(relative);
    } catch (error) {
      console.error('consultation-calendar read calendar.html failed', error);
      return '';
    }
    if (!source) return '';
    try {
      const [reactResponse, reactDomResponse] = await Promise.all([
        requestUrl({ url: REACT_URL }),
        requestUrl({ url: REACT_DOM_URL }),
      ]);
      const react = String(reactResponse.text || '').replace(/<\/script/gi, '<\\/script');
      const reactDom = String(reactDomResponse.text || '').replace(/<\/script/gi, '<\\/script');
      if (!react || !reactDom) return source;
      return source
        .replace(REACT_TAG, () => `<script>${react}</script>`)
        .replace(REACT_DOM_TAG, () => `<script>${reactDom}</script>`);
    } catch (error) {
      console.warn('consultation-calendar mobile React inline failed', error);
      return source;
    }
  }

  async getCalendarSrc() {
    if (Platform.isMobile) return '';
    const dir = this.getDir();
    if (!dir) return '';

    let fileName = 'calendar.html';
    try {
      if (await this.ensureLocalHtml()) fileName = 'calendar.local.html';
    } catch (error) {
      console.warn('consultation-calendar ensure local html failed', error);
    }

    const relative = `${dir}/${fileName}`;
    let src = '';
    try {
      src = this.app.vault.adapter.getResourcePath(relative);
    } catch (error) {
      console.warn('consultation-calendar getResourcePath failed', error);
    }

    if (!src && this.getBasePath()) {
      const full = `${this.getBasePath()}/${relative}`.replace(/\\/g, '/');
      src = `app://local/${encodeURI(full)}`;
    }
    return src;
  }

  getCalendarFileUrl() {
    if (Platform.isMobile) return '';
    const dir = this.getDir();
    const basePath = this.getBasePath();
    if (!dir || !basePath) return '';
    const full = `${basePath}/${dir}/calendar.html`.replace(/\\/g, '/');
    return `file:///${encodeURI(full)}`;
  }

  openInBrowser() {
    if (Platform.isMobile) return;
    try {
      const url = this.getCalendarFileUrl();
      if (!url) return;
      require('electron').shell.openExternal(url);
    } catch (error) {
      console.error('consultation-calendar open in browser failed', error);
    }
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
    if (action === 'syncLoad') {
      return this.readSyncFile();
    }
    if (action === 'syncSave') {
      return this.writeSyncFile(payload && payload.content);
    }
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
