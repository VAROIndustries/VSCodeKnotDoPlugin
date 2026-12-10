const path = require('path');
const vscode = require('vscode');
const T = require('./tasks');

const REFRESH_MS = 5 * 60 * 1000;
const API_TIMEOUT_MS = 15 * 1000;
const DEBOUNCE_MS = 150;
const FOCUS_COOLDOWN_MS = 30 * 1000;
const REFRESH_CONFIG_KEYS = ['knotdo.list', 'knotdo.titlePrefix', 'knotdo.apiUrl', 'knotdo.showCompleted'];
const cfg = () => vscode.workspace.getConfiguration('knotdo');
const prefix = () => cfg().get('titlePrefix');
const base = () => T.parseApiUrl(cfg().get('apiUrl'));

let ctx, view, list, rows = [];
let activeController = null, refreshGen = 0, debounceTimer = null, lastRefreshAt = 0, disposed = false, windowFocused = true;
const changed = new vscode.EventEmitter();

function abortError() {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

async function api(method, route, body, signal) {
  if (signal?.aborted) throw abortError();
  const key = await ctx.secrets.get('knotdo.apiKey');
  if (signal?.aborted) throw abortError();
  if (!key) throw new Error('No API key set');
  const url = `${base()}/api/v1${route}`;
  const ctrl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  // A hung request would otherwise leave the tree stuck on stale data with no error.
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, API_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  } catch (e) {
    if ((timedOut && !signal?.aborted) || e?.name === 'TimeoutError') {
      throw new Error('KnotDo API timed out');
    }
    if (e?.cause?.message && /redirect/i.test(e.cause.message)) {
      throw new Error('Unexpected HTTP redirect from KnotDo API');
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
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

const isLinked = () => Boolean(cfg().get('list'));
const isStale = () => Date.now() - lastRefreshAt >= FOCUS_COOLDOWN_MS;
const isFocused = () => (vscode.window.state ? vscode.window.state.focused : windowFocused);

function shouldRefreshForConfig(e) {
  if (!e.affectsConfiguration('knotdo')) return false;
  if (REFRESH_CONFIG_KEYS.some((k) => e.affectsConfiguration(k))) return true;
  return !e.affectsConfiguration('knotdo.listName');
}

function scheduleRefresh() {
  if (disposed) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (!disposed) refresh();
  }, DEBOUNCE_MS);
}

async function refresh() {
  if (disposed) return;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (activeController) activeController.abort();
  const ctrl = new AbortController();
  activeController = ctrl;
  const gen = ++refreshGen;
  const { signal } = ctrl;
  const isStaleGen = () => disposed || signal.aborted || gen !== refreshGen;
  try {
    const hasKey = !!(await ctx.secrets.get('knotdo.apiKey'));
    if (isStaleGen()) return;
    await setCtx('hasKey', hasKey);
    if (isStaleGen()) return;
    const ref = cfg().get('list');
    const nextList = hasKey && ref ? T.findList((await api('GET', '/lists', undefined, signal)).lists, ref) : undefined;
    if (isStaleGen()) return;
    list = nextList;
    if (hasKey && ref && !list) notVisible(`the list "${cfg().get('listName') || ref}"`);
    await setCtx('linked', !!list);
    if (isStaleGen()) return;
    // Fetch per status: done tasks pile up and would crowd open ones out of the 500-row cap.
    // ponytail: done view shows an arbitrary 500 when a list has more; the API has no paging or sort.
    const statuses = ['todo', 'in_progress', ...(cfg().get('showCompleted') ? ['done'] : [])];
    const fetched = list ? (await Promise.all(statuses.map((s) => api('GET', `/tasks?listId=${encodeURIComponent(list.id)}&status=${s}&limit=500`, undefined, signal)))).flatMap((r) => r.tasks) : [];
    if (isStaleGen()) return;
    const mine = new Set(fetched.filter((t) => T.hasPrefix(t, prefix())).map((t) => t.id));
    rows = fetched.filter((t) => mine.has(t.id) || mine.has(t.parentId)); // subtasks follow their parent
    view.description = [list?.name, prefix()].filter(Boolean).join(' · ');
    const n = T.openCount(rows), late = rows.filter((t) => T.isOverdue(t)).length;
    view.badge = n ? { value: n, tooltip: `${n} open${late ? `, ${late} overdue` : ''}` } : undefined;
    lastRefreshAt = Date.now();
  } catch (e) {
    if (isStaleGen() || e?.name === 'AbortError') return;
    view.description = `⚠ ${e.message}`;
  } finally {
    if (activeController === ctrl) activeController = null;
  }
  if (!isStaleGen()) changed.fire();
}

// Run a mutation then refresh; errors surface as a toast.
const mutate = (fn) => async (...a) => { try { await fn(...a); } catch (e) { fail(e); } await refresh(); };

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
  if (title) await api('POST', '/tasks', { listId: list.id, title: T.addPrefix(title, prefix()), ...(notes && { notes }) });
});

async function add() {
  create(await vscode.window.showInputBox({ prompt: `New task in ${list.name}` }));
}

async function addFromSelection() {
  const ed = vscode.window.activeTextEditor;
  if (!ed) return;
  const sel = ed.selection.isEmpty ? ed.document.lineAt(ed.selection.active.line).range : ed.selection;
  const s = T.fromSelection(ed.document.getText(sel), vscode.workspace.asRelativePath(ed.document.uri, false).replace(/\\/g, '/'), sel.start.line + 1);
  create(await vscode.window.showInputBox({ prompt: `New task in ${list.name}`, value: s.title }), s.notes);
}

const patch = (t, fields) => api('PATCH', '/tasks', { id: t.id, ...fields });

const edit = mutate(async (t) => {
  const title = await vscode.window.showInputBox({ prompt: 'Task title', value: T.stripPrefix(t.title, prefix()) });
  if (title && T.addPrefix(title, prefix()) !== t.title) await patch(t, { title: T.addPrefix(title, prefix()) });
});

const editNotes = mutate(async (t) => {
  const notes = await vscode.window.showInputBox({ prompt: 'Notes (empty clears)', value: t.notes || '' });
  if (notes !== undefined) await patch(t, { notes });
});

const setDue = mutate(async (t) => {
  const v = await vscode.window.showInputBox({
    prompt: 'Due date: YYYY-MM-DD, today, tomorrow, +N days — empty clears',
    value: t.dueDate ? t.dueDate.slice(0, 10) : '',
    validateInput: (s) => (T.parseDue(s) === undefined ? 'Not a date' : null),
  });
  if (v !== undefined) await patch(t, { dueDate: T.parseDue(v) });
});

const setPriority = mutate(async (t) => {
  const p = await vscode.window.showQuickPick(T.PRIORITIES, { placeHolder: `Priority (now: ${t.priority})` });
  if (p) await patch(t, { priority: p });
});

const del = mutate(async (t) => {
  const ok = await vscode.window.showWarningMessage(`Delete "${t.title}"${t.children.length ? ' and its subtasks' : ''}?`, { modal: true }, 'Delete');
  if (ok) await api('DELETE', '/tasks', { id: t.id });
});

function activate(context) {
  ctx = context;
  list = undefined;
  rows = [];
  warned = undefined;
  disposed = false;
  lastRefreshAt = 0;
  windowFocused = vscode.window.state ? vscode.window.state.focused : true;
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  if (activeController) { activeController.abort(); activeController = null; }

  view = vscode.window.createTreeView('knotdo.tasks', { treeDataProvider: provider });
  const timer = setInterval(() => {
    if (!disposed && !activeController && isLinked() && isFocused() && Boolean(view?.visible)) refresh();
  }, REFRESH_MS);
  const cmd = (id, fn) => vscode.commands.registerCommand(`knotdo.${id}`, fn);
  ctx.subscriptions.push(
    view,
    {
      dispose: () => {
        disposed = true;
        clearInterval(timer);
        if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
        if (activeController) { activeController.abort(); activeController = null; }
      },
    },
    view.onDidChangeCheckboxState(mutate(async (e) => {
      for (const [t, s] of e.items) await patch(t, { status: s === vscode.TreeItemCheckboxState.Checked ? 'done' : 'todo' });
    })),
    view.onDidChangeVisibility((e) => {
      if (e.visible && isLinked() && isStale() && !activeController) refresh();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (shouldRefreshForConfig(e)) scheduleRefresh();
    }),
    vscode.window.onDidChangeWindowState((s) => {
      windowFocused = s.focused;
      if (s.focused && isLinked() && Boolean(view?.visible) && isStale() && !activeController) refresh();
    }),
    ctx.secrets.onDidChange(() => scheduleRefresh()),
    cmd('setApiKey', setApiKey),
    cmd('linkList', linkList),
    cmd('refresh', () => refresh()),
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
