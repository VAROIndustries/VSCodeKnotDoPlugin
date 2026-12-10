const path = require('path');
const vscode = require('vscode');
const T = require('./tasks');

const REFRESH_MS = 5 * 60 * 1000;
const cfg = () => vscode.workspace.getConfiguration('knotdo');
const prefix = () => cfg().get('titlePrefix');
const base = () => T.parseApiUrl(cfg().get('apiUrl'));

let ctx, view, list, rows = [];
const changed = new vscode.EventEmitter();

async function api(method, route, body) {
  const key = await ctx.secrets.get('knotdo.apiKey');
  if (!key) throw new Error('No API key set');
  const url = `${base()}/api/v1${route}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      // A hung request would otherwise leave the tree stuck on stale data with no error.
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    if (e?.name === 'TimeoutError') throw new Error('KnotDo API timed out');
    if (e?.cause?.message && /redirect/i.test(e.cause.message)) {
      throw new Error('Unexpected HTTP redirect from KnotDo API');
    }
    throw e;
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

const setCtx = (k, v) => vscode.commands.executeCommand('setContext', `knotdo.${k}`, v);
const fail = (e) => vscode.window.showErrorMessage(`KnotDo: ${e.message}`);

// KnotDo's "API-accessible lists" setting hides unticked lists from GET /lists. Explain it once per list.
let warned;
function notVisible(what) {
  if (warned === what) return;
  warned = what;
  vscode.window.showWarningMessage(
    `KnotDo: ${what} isn't visible to your API key. In KnotDo → Workspace Settings → API Keys → "API-accessible lists", tick it (or untick every list to expose them all), then Refresh.`,
    'Open KnotDo Settings', 'Link a Different List',
  ).then((p) => {
    if (p === 'Open KnotDo Settings') {
      try {
        vscode.env.openExternal(vscode.Uri.parse(`${base()}/settings`));
      } catch (e) {
        fail(e);
      }
    } else if (p) {
      linkList();
    }
  });
}

function render() {
  rows = T.filterByPrefix(rows, prefix());
  view.description = [list?.name, prefix()].filter(Boolean).join(' · ');
  const n = T.openCount(rows), late = rows.filter((t) => T.isOverdue(t)).length;
  view.badge = n ? { value: n, tooltip: `${n} open${late ? `, ${late} overdue` : ''}` } : undefined;
  changed.fire();
}

async function refresh() {
  try {
    const hasKey = !!(await ctx.secrets.get('knotdo.apiKey'));
    await setCtx('hasKey', hasKey);
    const ref = cfg().get('list');
    list = hasKey && ref ? T.findList((await api('GET', '/lists')).lists, ref) : undefined;
    if (hasKey && ref && !list) notVisible(`the list "${cfg().get('listName') || ref}"`);
    await setCtx('linked', !!list);
    // Fetch per status: done tasks pile up and would crowd open ones out of the 500-row cap.
    // ponytail: done view shows an arbitrary 500 when a list has more; the API has no paging or sort.
    const statuses = ['todo', 'in_progress', ...(cfg().get('showCompleted') ? ['done'] : [])];
    rows = list ? (await Promise.all(statuses.map((s) => api('GET', `/tasks?listId=${encodeURIComponent(list.id)}&status=${s}&limit=500`)))).flatMap((r) => r.tasks) : [];
    render();
  } catch (e) {
    view.description = `⚠ ${e.message}`;
    changed.fire();
  }
}

// Run a mutation and reconcile its response locally; skip no-ops/cancels; on error, toast and refresh.
const mutate = (fn) => async (...a) => {
  try {
    const res = await fn(...a);
    if (!res) return;
    if (res.refresh) return await refresh();
    if (res.upsert) rows = T.upsertTasks(rows, res.upsert);
    if (res.remove) rows = T.removeTasks(rows, res.remove);
    render();
  } catch (e) {
    fail(e);
    await refresh();
  }
};

const provider = {
  onDidChangeTreeData: changed.event,
  getChildren: (node) => (node ? node.children : T.tree(rows, cfg().get('showCompleted'))),
  getTreeItem(t) {
    const item = new vscode.TreeItem(T.stripPrefix(t.title, prefix()), t.children.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
    item.id = t.id;
    item.contextValue = 'task';
    item.description = T.describe(t);
    item.checkboxState = t.status === 'done' ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
    const title = T.escapeMarkdown(t.title);
    const md = new vscode.MarkdownString(title ? `**${title}**\n\n` : '');
    md.appendText([t.priority !== 'none' && `Priority: ${t.priority}`, t.dueDate && `Due: ${t.dueDate.slice(0, 10)} (${T.dueLabel(t.dueDate)})`].filter(Boolean).join('\n'));
    if (t.notes) md.appendText(`\n\n${t.notes}`);
    item.tooltip = md;
    const loc = codeLocation(t.notes);
    if (loc) item.command = { command: 'vscode.open', title: 'Open', arguments: [loc.uri, { selection: new vscode.Range(loc.line, 0, loc.line, 0) }] };
    return item;
  },
};

// Notes starting with "relative/path.ext:12" (what Add Task from Selection writes) make the task click-to-open.
function codeLocation(notes) {
  const loc = T.parseCodeLocation(notes);
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!loc || !root) return undefined;
  const uri = vscode.Uri.joinPath(root, loc.relPath);
  if (typeof root.path !== 'string' || typeof uri?.path !== 'string') return undefined;
  const rel = path.posix.relative(root.path, uri.path);
  if (!rel || rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel)) return undefined;
  return { uri, line: loc.line };
}

async function setApiKey() {
  const key = await vscode.window.showInputBox({ prompt: 'KnotDo API key (KnotDo → Workspace Settings → API Keys)', password: true, ignoreFocusOut: true, validateInput: (v) => (v.startsWith('kd_') ? null : 'Keys start with kd_') });
  if (!key) return;
  await ctx.secrets.store('knotdo.apiKey', key.trim());
  await refresh();
  if (!list) linkList();
}

async function linkList() {
  if (!vscode.workspace.workspaceFolders) return vscode.window.showWarningMessage('KnotDo: open a folder first — the link is saved in its workspace settings.');
  try {
    const { lists } = await api('GET', '/lists');
    const NEW = '$(add) Create new list…';
    const pick = await vscode.window.showQuickPick([...lists.map((l) => ({ label: l.name, list: l })), { label: NEW }], { placeHolder: 'KnotDo list to link to this workspace (missing one? check API-accessible lists in KnotDo Workspace Settings)' });
    if (!pick) return;
    let chosen = pick.list;
    if (!chosen) {
      const name = await vscode.window.showInputBox({ prompt: 'New list name', value: vscode.workspace.name });
      if (!name) return;
      chosen = (await api('POST', '/lists', { name })).list;
      if (!(await api('GET', '/lists')).lists.some((l) => l.id === chosen.id)) notVisible(`the list "${chosen.name}"`);
    }
    await cfg().update('list', chosen.id, vscode.ConfigurationTarget.Workspace);
    // Informational only; throws when a hot-swapped update hasn't registered the setting yet.
    await cfg().update('listName', chosen.name, vscode.ConfigurationTarget.Workspace).then(undefined, () => {});
    const pre = await vscode.window.showInputBox({ prompt: 'Optional: only show tasks whose title starts with… (for lists shared by several projects). Esc or empty = whole list.', value: cfg().get('titlePrefix') || `${vscode.workspace.name} — ` });
    if (pre !== undefined) await cfg().update('titlePrefix', pre, vscode.ConfigurationTarget.Workspace);
    vscode.window.showInformationMessage(`KnotDo: linked "${chosen.name}" to this workspace.`);
  } catch (e) { fail(e); }
}

const create = mutate(async (title, notes) => {
  if (!title || !title.trim()) return null;
  const { task } = await api('POST', '/tasks', { listId: list.id, title: T.addPrefix(title.trim(), prefix()), ...(notes && { notes }) });
  return task ? { upsert: [task] } : { refresh: true };
});

async function add() {
  return create(await vscode.window.showInputBox({ prompt: `New task in ${list.name}` }));
}

async function addFromSelection() {
  const ed = vscode.window.activeTextEditor;
  if (!ed) return;
  const sel = ed.selection.isEmpty ? ed.document.lineAt(ed.selection.active.line).range : ed.selection;
  const s = T.fromSelection(ed.document.getText(sel), vscode.workspace.asRelativePath(ed.document.uri, false).replace(/\\/g, '/'), sel.start.line + 1);
  return create(await vscode.window.showInputBox({ prompt: `New task in ${list.name}`, value: s.title }), s.notes);
}

const patch = (t, fields) => api('PATCH', '/tasks', { id: t.id, ...fields });

const edit = mutate(async (t) => {
  const title = await vscode.window.showInputBox({ prompt: 'Task title', value: T.stripPrefix(t.title, prefix()) });
  const next = title && title.trim() ? T.addPrefix(title.trim(), prefix()) : null;
  if (!next || next === t.title) return null;
  const { task } = await patch(t, { title: next });
  return task ? { upsert: [task] } : { refresh: true };
});

const editNotes = mutate(async (t) => {
  const notes = await vscode.window.showInputBox({ prompt: 'Notes (empty clears)', value: t.notes || '' });
  if (notes === undefined || notes === (t.notes || '')) return null;
  const { task } = await patch(t, { notes });
  return task ? { upsert: [task] } : { refresh: true };
});

const setDue = mutate(async (t) => {
  const v = await vscode.window.showInputBox({
    prompt: 'Due date: YYYY-MM-DD, today, tomorrow, +N days — empty clears',
    value: t.dueDate ? t.dueDate.slice(0, 10) : '',
    validateInput: (s) => (T.parseDue(s) === undefined ? 'Not a date' : null),
  });
  if (v === undefined) return null;
  const dueDate = T.parseDue(v);
  const current = t.dueDate ? t.dueDate.slice(0, 10) : null;
  if (dueDate === undefined || dueDate === current) return null;
  const { task } = await patch(t, { dueDate });
  return task ? { upsert: [task] } : { refresh: true };
});

const setPriority = mutate(async (t) => {
  const p = await vscode.window.showQuickPick(T.PRIORITIES, { placeHolder: `Priority (now: ${t.priority})` });
  if (!p || p === t.priority) return null;
  const { task } = await patch(t, { priority: p });
  return task ? { upsert: [task] } : { refresh: true };
});

const del = mutate(async (t) => {
  const ok = await vscode.window.showWarningMessage(`Delete "${t.title}"${t.children.length ? ' and its subtasks' : ''}?`, { modal: true }, 'Delete');
  if (!ok) return null;
  await api('DELETE', '/tasks', { id: t.id });
  return { remove: [t.id] };
});

function activate(context) {
  ctx = context;
  view = vscode.window.createTreeView('knotdo.tasks', { treeDataProvider: provider });
  const timer = setInterval(refresh, REFRESH_MS);
  const cmd = (id, fn) => vscode.commands.registerCommand(`knotdo.${id}`, fn);
  ctx.subscriptions.push(
    view,
    { dispose: () => clearInterval(timer) },
    view.onDidChangeCheckboxState(mutate(async (e) => {
      if (!e.items?.length) return null;
      const upsert = [];
      let missing = false;
      for (const [t, s] of e.items) {
        const { task } = await patch(t, { status: s === vscode.TreeItemCheckboxState.Checked ? 'done' : 'todo' });
        if (task) upsert.push(task);
        else missing = true;
      }
      return missing ? { refresh: true } : { upsert };
    })),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('knotdo') && refresh()),
    vscode.window.onDidChangeWindowState((s) => s.focused && refresh()),
    ctx.secrets.onDidChange(refresh),
    cmd('setApiKey', setApiKey),
    cmd('linkList', linkList),
    cmd('refresh', refresh),
    cmd('add', add),
    cmd('addFromSelection', addFromSelection),
    cmd('toggleCompleted', () => cfg().update('showCompleted', !cfg().get('showCompleted'), vscode.ConfigurationTarget.Global)),
    cmd('edit', edit),
    cmd('editNotes', editNotes),
    cmd('setDue', setDue),
    cmd('setPriority', setPriority),
    cmd('delete', del),
  );
  refresh();
}

module.exports = { activate, deactivate() {} };
