(function (root) {
  'use strict';
  const zh = (root.navigator.language || '').toLowerCase().startsWith('zh');
  const tr = (cn, en) => zh ? cn : en;
  const openLabel = tr('恢复浏览器数据', 'Restore browser data');
  const h = (...args) => root.React.createElement(...args);
  const button = (label, onClick, props = {}) => h('button', { type: 'button', className: 'cs-btn', onClick, ...props }, label);
  function describe(value) {
    if (!value || typeof value !== 'object') return [String(value ?? '')];
    const labels = {
      name: ['名称', 'Name'], title: ['名称', 'Title'], caseName: ['个案', 'Case'], supervisor: ['督导', 'Supervisor'],
      date: ['日期', 'Date'], start: ['时间', 'Time'], startDate: ['开始日期', 'Start date'], startTime: ['时间', 'Time'],
      endDate: ['结束日期', 'End date'], durationMinutes: ['时长（分钟）', 'Minutes'], note: ['备注', 'Note'],
      text: ['内容', 'Text'], content: ['内容', 'Content'], rootFolder: ['笔记目录', 'Notes folder'],
      minHours: ['最低时数', 'Minimum hours'], maxHours: ['最高时数', 'Maximum hours'], theme: ['主题', 'Theme'],
    };
    const lines = [];
    for (const [key, labelsForKey] of Object.entries(labels)) {
      if (value[key] !== undefined && (typeof value[key] === 'string' || typeof value[key] === 'number')) lines.push(tr(...labelsForKey) + ': ' + value[key]);
    }
    if (Array.isArray(value)) for (const item of value) lines.push(...describe(item));
    if (Array.isArray(value.periods)) for (const item of value.periods) lines.push(...describe(item));
    return lines.length ? lines : [tr('其他设置内容已保留，可在高级设置查看详情。', 'Other settings are retained. Open Advanced settings for details.')];
  }
  function SimpleConflicts({ conflicts = [], onResolve }) {
    const [busy, setBusy] = root.React.useState(false), [error, setError] = root.React.useState('');
    const lock = root.React.useRef(false);
    if (!conflicts.length) return null;
    const resolve = async (conflict, version) => {
      if (lock.current) return;
      lock.current = true; setBusy(true); setError('');
      try { await onResolve(conflict, version); }
      catch (e) { setError(String(e.message || e)); }
      finally { lock.current = false; setBusy(false); }
    };
    return h('section', { className: 'cs-recovery-conflicts' },
      h('h3', null, tr('有 ' + conflicts.length + ' 项内容需要确认', conflicts.length + ' items need review')),
      h('p', null, tr('双方版本均已保留，暂时显示已有内容。可选择一个版本，也可以稍后处理。', 'Both versions are retained. Existing content is shown first. Choose a version or review later.')),
      error ? h('p', { role: 'alert' }, error) : null,
      ...conflicts.map(conflict => h('details', { key: conflict.key },
        h('summary', null, tr('查看差异：', 'Compare: ') + (conflict.versions.map(v => v.mutation.value?.caseName || v.mutation.value?.title || v.mutation.value?.name).find(Boolean) || tr('记录或设置', 'Record or settings'))),
        ...conflict.versions.map(version => h('div', { key: version.opId, style: { padding: '12px', borderBottom: '1px solid #8885' } },
          h('strong', null, version.imported ? tr('浏览器导入的内容', 'Imported browser content') : tr('已有内容', 'Existing content')),
          ...(version.mutation.deleted ? [tr('此记录已删除', 'This record was deleted')] : describe(version.mutation.value)).map((line, i) => h('p', { key: i, style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, line)),
          button(version.imported ? tr('使用浏览器内容', 'Use browser content') : tr('保留已有内容', 'Keep existing content'), () => void resolve(conflict, version), {
            disabled: busy, 'data-recovery-version': version.imported ? 'incoming' : 'existing',
          }),
        )),
      )),
    );
  }
  function RestoreDialog({ state, info, onChoose, onConfirm, onClose, onResolve }) {
    if (!state) return null;
    const busy = ['reading', 'busy'].includes(state.phase), data = state.incoming;
    const summary = state.result?.restoreSummary;
    return h('div', { className: 'cs-overlay' }, h('div', {
      className: 'cs-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': openLabel, 'data-recovery-phase': state.phase,
    },
      h('div', { className: 'cs-dialog__head' }, h('h2', null, openLabel)),
      h('div', { className: 'cs-dialog__body', style: { overflowY: 'auto', maxHeight: '65vh' } },
        state.phase === 'choose' ? h('p', null, tr('在原浏览器日历中点击“设置 → 数据 → 导出日程”，保存 data.json，然后在这里选择文件。原文件和已有插件数据都会保留。', 'In the original browser calendar, open Settings → Data → Export schedule. Save data.json, then select it here. Your original file and existing plugin data are retained.')) : null,
        data && state.phase !== 'success' ? h('div', null,
          h('p', null, state.fileName),
          h('p', null, tr('找到 ', 'Found ') + data.cases.length + tr(' 个个案，', ' cases, ') + ['events', 'supervisionEvents', 'customEvents'].reduce((n, k) => n + (data[k] || []).length, 0) + tr(' 条日程，', ' sessions, ') + ['series', 'supervisionSeries', 'customSeries'].reduce((n, k) => n + (data[k] || []).length, 0) + tr(' 项循环计划。', ' recurring plans.')),
          h('p', null, tr('模板和文件中包含的设置也会保留。系统会先自动备份，再合并；相同记录不会重复添加，不同内容保留为待确认项。', 'Templates and included settings are retained. A verified backup is created before merging. Identical records are skipped; different values remain available for review.')),
        ) : null,
        busy ? h('p', { role: 'status' }, state.phase === 'reading' ? tr('正在检查文件…', 'Checking file…') : tr('正在备份并恢复，请稍候…', 'Backing up and restoring. Please wait…')) : null,
        state.phase === 'error' ? h('div', { role: 'alert' },
          h('p', null, tr('本次恢复未完成，原数据与文件均已保留，可以重试。', 'Restore did not finish. Original data and files are retained. You can retry.')),
          h('p', null, state.error),
        ) : null,
        state.phase === 'success' ? h('div', null,
          h('h3', { role: 'status' }, tr('恢复完成', 'Restore complete')),
          h('p', null, tr('新增 ', 'Added ') + (summary?.added || 0) + tr(' 条记录；', ' records; ') + (summary?.duplicates || 0) + tr(' 条相同记录已跳过。', ' identical records skipped.')),
          h('p', null, tr('自动备份：', 'Automatic backup: ') + state.result.backupPath),
          h('p', null, tr('已保存至本机。跨设备传输请查看 Obsidian Sync 状态。', 'Saved locally. Check Obsidian Sync for cross-device delivery.')),
          state.result.pendingWrites || state.result.status === 'error' ? h('p', { role: 'alert' }, tr('部分同步文件尚未写入，修改已保存在本地恢复日志中，请在高级设置检查错误并重试。', 'Some shared files are still pending. Edits are retained in local recovery journals. Check errors and retry in Advanced settings.')) : null,
          h(SimpleConflicts, { conflicts: info.conflicts, onResolve }),
        ) : null,
      ),
      h('div', { className: 'cs-dialog__foot' },
        state.phase === 'choose' || (state.phase === 'error' && !data) ? button(tr('选择浏览器导出的文件', 'Choose browser export'), onChoose, { 'data-recovery-choose': true }) : null,
        state.phase === 'preview' || (state.phase === 'error' && data) ? button(tr('备份并恢复', 'Back up and restore'), onConfirm, { className: 'cs-btn cs-btn--accent', 'data-recovery-confirm': true }) : null,
        button(state.phase === 'success' ? tr('查看日历 / 稍后处理', 'View calendar / Review later') : tr('取消', 'Cancel'), onClose, { disabled: busy, 'data-recovery-close': true }),
      ),
    ));
  }
  root.MapCalendarRecoveryUI = { openLabel, RestoreDialog, SimpleConflicts, tr };
})(window);
