process.env.TZ = 'America/New_York'; // pin the zone: the evening test below depends on it
const assert = require('assert');
const T = require('./tasks');
const now = Date.parse('2026-10-17T15:00:00Z');

// list link: id beats name, name match is case-insensitive
const lists = [{ id: 'a', name: 'Apps' }, { id: 'b', name: 'apps-old' }];
assert.strictEqual(T.findList(lists, 'b').name, 'apps-old');
assert.strictEqual(T.findList(lists, ' apps ').id, 'a');
assert.strictEqual(T.findList(lists, 'nope'), undefined);
assert.strictEqual(T.findList(lists, ''), undefined);

// due input
assert.strictEqual(T.parseDue('', now), null);
assert.strictEqual(T.parseDue('today', now), '2026-10-17');
assert.strictEqual(T.parseDue('Tomorrow', now), '2026-10-18');
assert.strictEqual(T.parseDue('+14', now), '2026-10-31');
assert.strictEqual(T.parseDue('2026-12-01', now), '2026-12-01');
assert.strictEqual(T.parseDue('next week', now), undefined);
assert.strictEqual(T.parseDue('2026-13-45', now), undefined);

// due labels use KnotDo's noon-UTC date-only storage
assert.strictEqual(T.dueLabel('2026-10-17T12:00:00.000Z', now), 'today');
assert.strictEqual(T.dueLabel('2026-10-18T12:00:00.000Z', now), 'tomorrow');
assert.strictEqual(T.dueLabel('2026-10-14T12:00:00.000Z', now), '3d overdue');
assert.strictEqual(T.dueLabel('2026-10-20T12:00:00.000Z', now), 'in 3d');
assert.strictEqual(T.dueLabel('2026-11-30T12:00:00.000Z', now), '2026-11-30');
assert.strictEqual(T.dueLabel(null, now), '');
assert.ok(T.isOverdue({ status: 'todo', dueDate: '2026-10-16T12:00:00.000Z' }, now));
assert.ok(!T.isOverdue({ status: 'done', dueDate: '2026-10-16T12:00:00.000Z' }, now));

// tree: archived dropped, done hidden unless asked, pinned first, subtasks nested, orphans promoted
const rows = [
  { id: '1', title: 'one', status: 'todo', position: 2000 },
  { id: '2', title: 'two', status: 'todo', position: 1000 },
  { id: '3', title: 'pinned', status: 'todo', position: 3000, isPinned: true },
  { id: '4', title: 'done', status: 'done', position: 0 },
  { id: '5', title: 'gone', status: 'archived', position: 0 },
  { id: '6', title: 'sub', status: 'in_progress', parentId: '1', position: 0 },
  { id: '7', title: 'orphan', status: 'todo', parentId: '4', position: 4000 },
];
let t = T.tree(rows, false);
assert.deepStrictEqual(t.map((n) => n.id), ['3', '2', '1', '7']);
assert.deepStrictEqual(t[2].children.map((n) => n.id), ['6']);
t = T.tree(rows, true);
assert.deepStrictEqual(t.map((n) => n.id), ['3', '2', '1', '4']);
assert.deepStrictEqual(t[3].children.map((n) => n.id), ['7']);
assert.strictEqual(T.openCount(rows), 5);

assert.strictEqual(T.describe({ priority: 'urgent', status: 'in_progress', dueDate: '2026-10-17T12:00:00.000Z' }, now), 'urgent in progress today');
assert.strictEqual(T.describe({ priority: 'none', status: 'todo' }, now), '');

// selection -> task
assert.deepStrictEqual(T.fromSelection('  // TODO: fix the race\n', 'src/a.js', 12), { title: 'fix the race', notes: 'src/a.js:12\n\n// TODO: fix the race' });
assert.deepStrictEqual(T.fromSelection('# FIXME handle empty', 'x.py', 3), { title: 'handle empty', notes: 'x.py:3' });
assert.strictEqual(T.fromSelection('\n\n  plain words\nmore', 'b.md', 1).title, 'plain words');

// title prefix narrows a shared list
const P = 'KnotDo — ';
assert.ok(T.hasPrefix({ title: 'knotdo — ship it' }, P));
assert.ok(!T.hasPrefix({ title: 'NoteSmith — x' }, P));
assert.ok(T.hasPrefix({ title: 'anything' }, ''));
assert.strictEqual(T.stripPrefix('KnotDo — ship it', P), 'ship it');
assert.strictEqual(T.addPrefix('ship it', P), 'KnotDo — ship it');
assert.strictEqual(T.addPrefix('KnotDo — ship it', P), 'KnotDo — ship it');
assert.strictEqual(T.addPrefix('ship it', ''), 'ship it');

// evening in New York: UTC is already tomorrow, but "today" is the local day
{
  const eve = Date.parse('2026-10-18T01:00:00Z');
  assert.strictEqual(T.parseDue('today', eve), '2026-10-17');
  assert.strictEqual(T.parseDue('tomorrow', eve), '2026-10-18');
  assert.strictEqual(T.parseDue('+14', eve), '2026-10-31');
  assert.strictEqual(T.dueLabel('2026-10-17T12:00:00.000Z', eve), 'today');
  assert.ok(!T.isOverdue({ status: 'todo', dueDate: '2026-10-17T12:00:00.000Z' }, eve));
}

// markdown escaping for tooltip titles
assert.strictEqual(T.escapeMarkdown('Plain title 123'), 'Plain title 123');
assert.strictEqual(
  T.escapeMarkdown('Task** [Example Link](https://example.invalid) **'),
  'Task\\*\\* \\[Example Link\\]\\(https://example\\.invalid\\) \\*\\*',
);
assert.strictEqual(
  T.escapeMarkdown('\\`*_ { } [ ] ( ) # + - . ! ~ | < >'),
  '\\\\\\`\\*\\_ \\{ \\} \\[ \\] \\( \\) \\# \\+ \\- \\. \\! \\~ \\| \\< \\>',
);
assert.strictEqual(T.escapeMarkdown(''), '');
assert.strictEqual(T.escapeMarkdown(null), '');
assert.strictEqual(T.escapeMarkdown(undefined), '');
assert.strictEqual(T.escapeMarkdown(42), '42');
// code location parsing and workspace-relative validation
assert.deepStrictEqual(T.parseCodeLocation(T.fromSelection('  // TODO: fix\n', 'src/a.js', 12).notes), { relPath: 'src/a.js', line: 11 });
assert.deepStrictEqual(T.parseCodeLocation('src/app.js:12'), { relPath: 'src/app.js', line: 11 });
assert.deepStrictEqual(T.parseCodeLocation('a.b/file.ts:4'), { relPath: 'a.b/file.ts', line: 3 });
assert.deepStrictEqual(T.parseCodeLocation('foo.test.js:10'), { relPath: 'foo.test.js', line: 9 });
assert.deepStrictEqual(T.parseCodeLocation('.eslintrc.json:1'), { relPath: '.eslintrc.json', line: 0 });
assert.deepStrictEqual(T.parseCodeLocation('./src/app.js:1'), { relPath: 'src/app.js', line: 0 });
assert.strictEqual(T.parseCodeLocation('../canary.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('../../canary.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('a/../../b.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('a/../b.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('/etc/passwd.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('//server/share/a.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('C:\\secret\\file.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('C:/secret/file.txt:1'), undefined);
assert.strictEqual(T.parseCodeLocation('foo\\bar.js:1'), undefined);
assert.strictEqual(T.parseCodeLocation('src/app.js:0'), undefined);
assert.strictEqual(T.parseCodeLocation('src/app.js:00'), undefined);
assert.strictEqual(T.parseCodeLocation('src/app.js:-1'), undefined);
assert.strictEqual(T.parseCodeLocation(''), undefined);
assert.strictEqual(T.parseCodeLocation(null), undefined);
assert.strictEqual(T.parseCodeLocation(undefined), undefined);

// apiUrl validation
assert.strictEqual(T.parseApiUrl('https://knotdo.app'), 'https://knotdo.app');
assert.strictEqual(T.parseApiUrl('https://knotdo.app/'), 'https://knotdo.app');
assert.strictEqual(T.parseApiUrl('https://knotdo.app///'), 'https://knotdo.app');
assert.strictEqual(T.parseApiUrl('  https://knotdo.app:8443/sub/path/  '), 'https://knotdo.app:8443/sub/path');
assert.strictEqual(T.parseApiUrl('http://localhost:3000/'), 'http://localhost:3000');
assert.strictEqual(T.parseApiUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
assert.strictEqual(T.parseApiUrl('http://[::1]:3000/app/'), 'http://[::1]:3000/app');

for (const bad of [
  '',
  '   ',
  null,
  undefined,
  'not-a-url',
  'https://',
  'http://example.invalid',
  'http://knotdo.app',
  'http://localhost.evil.com',
  'http://127.0.0.1.evil.com',
  'http://0.0.0.0:3000',
  'file:///tmp',
  'vscode://settings',
  'ftp://knotdo.app',
  'javascript:alert(1)',
  'https://user:pass@knotdo.app',
  'https://user@knotdo.app',
  'https://:pass@knotdo.app',
  'http://user:pass@localhost:3000',
  'https://knotdo.app/?foo=bar',
  'https://knotdo.app/#frag',
]) {
  assert.throws(() => T.parseApiUrl(bad), /Invalid knotdo\.apiUrl/, `expected rejection for ${String(bad)}`);
}

// package.json apiUrl JSON Schema pattern
{
  const pkg = require('./package.json');
  const pat = new RegExp(pkg.contributes.configuration.properties['knotdo.apiUrl'].pattern);
  for (const good of ['https://knotdo.app', 'https://knotdo.app/', 'https://knotdo.app:8443/sub', 'http://localhost:3000', 'http://127.0.0.1:8080/', 'http://[::1]:3000']) {
    assert.ok(pat.test(good), `schema pattern should accept ${good}`);
  }
  for (const bad of ['', 'http://example.invalid', 'http://localhost.evil.com', 'file:///tmp', 'vscode://settings', 'https://user:pass@knotdo.app', 'https://knotdo.app?x=1']) {
    assert.ok(!pat.test(bad), `schema pattern should reject ${bad}`);
  }
}

// prefix filtering keeps matching tasks and subtasks whose parent matches
{
  const mixed = [
    { id: 'p1', title: 'KnotDo — parent', status: 'todo' },
    { id: 'c1', title: 'subtask without prefix', status: 'todo', parentId: 'p1' },
    { id: 'p2', title: 'Other — parent', status: 'todo' },
    { id: 'c2', title: 'other subtask', status: 'todo', parentId: 'p2' },
  ];
  assert.deepStrictEqual(T.filterByPrefix(mixed, P).map((x) => x.id), ['p1', 'c1']);
  assert.deepStrictEqual(T.filterByPrefix(mixed, '').map((x) => x.id), ['p1', 'c1', 'p2', 'c2']);
}

// local upsert: inserts new tasks, replaces existing by id (including recurring advancement), stays pure
{
  const base = [
    { id: '1', title: 'daily', status: 'todo', dueDate: '2026-10-17T12:00:00.000Z', position: 1000 },
    { id: '2', title: 'second', status: 'todo', position: 2000 },
  ];
  const updated = T.upsertTasks(base, [
    { id: '1', title: 'daily', status: 'todo', dueDate: '2026-10-18T12:00:00.000Z', position: 1000 },
    { id: '3', title: 'new', status: 'todo', position: 3000 },
  ]);
  assert.strictEqual(base.length, 2);
  assert.strictEqual(base[0].dueDate, '2026-10-17T12:00:00.000Z');
  assert.deepStrictEqual(updated.map((x) => x.id), ['1', '2', '3']);
  assert.strictEqual(updated[0].dueDate, '2026-10-18T12:00:00.000Z');
  assert.strictEqual(updated[0].status, 'todo');
}

// cascade delete: removes deleted task and all subtasks whose parentId matches
{
  const base = [
    { id: 'p1', title: 'parent', status: 'todo' },
    { id: 'c1', title: 'child 1', status: 'todo', parentId: 'p1' },
    { id: 'c2', title: 'child 2', status: 'in_progress', parentId: 'p1' },
    { id: 'p2', title: 'keep', status: 'todo' },
  ];
  const after = T.removeTasks(base, ['p1']);
  assert.strictEqual(base.length, 4);
  assert.deepStrictEqual(after.map((x) => x.id), ['p2']);
}

// extension.js integration checks: cleartext HTTP rejection, openExternal guard, and 302 redirect blocking
async function testApiUrlAndRedirects() {
  const http = require('http');
  const Module = require('module');
  const path = require('path');
  const origLoad = Module._load;
  const origFetch = global.fetch;

  const configValues = { apiUrl: 'https://knotdo.app', list: 'my-list', listName: 'My List', titlePrefix: '', showCompleted: false };
  const commands = new Map();
  const openedExternal = [];
  const errorMessages = [];
  let warningResolver;
  let treeView;

  const vscodeMock = {
    EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} },
    Uri: { parse: (s) => ({ toString: () => s }) },
    TreeItem: class {},
    TreeItemCollapsibleState: { None: 0, Expanded: 2 },
    TreeItemCheckboxState: { Unchecked: 0, Checked: 1 },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    workspace: {
      getConfiguration: () => ({ get: (k) => configValues[k], update: async (k, v) => { configValues[k] = v; } }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
    window: {
      createTreeView: () => {
        treeView = { description: '', badge: undefined, onDidChangeCheckboxState: () => ({ dispose() {} }), dispose() {} };
        return treeView;
      },
      onDidChangeWindowState: () => ({ dispose() {} }),
      showErrorMessage: (m) => { errorMessages.push(m); },
      showWarningMessage: () => new Promise((r) => { warningResolver = r; }),
    },
    commands: {
      registerCommand: (id, fn) => { commands.set(id, fn); return { dispose() {} }; },
      executeCommand: async () => {},
    },
    env: {
      openExternal: (uri) => { openedExternal.push(uri.toString()); },
    },
  };

  Module._load = function (request, parent, isMain) {
    if (request === 'vscode') return vscodeMock;
    return origLoad.apply(this, arguments);
  };

  const ctx = {
    subscriptions: [],
    secrets: {
      get: async () => 'kd_test_canary_token',
      store: async () => {},
      onDidChange: () => ({ dispose() {} }),
    },
  };

  const waitTick = () => new Promise((r) => setTimeout(r, 25));
  let server;
  try {
    const extPath = path.resolve(__dirname, 'extension.js');
    delete require.cache[extPath];
    const ext = require(extPath);

    // 1. Non-loopback cleartext HTTP must be rejected before fetch() is called
    let fetchCalls = 0;
    global.fetch = async (...args) => { fetchCalls++; return origFetch(...args); };
    configValues.apiUrl = 'http://example.invalid';
    ext.activate(ctx);
    await waitTick();
    assert.strictEqual(fetchCalls, 0, 'fetch must not be called for non-loopback http:// URL');
    assert.match(treeView.description, /^⚠ Invalid knotdo\.apiUrl/);

    // 2. Non-HTTPS URI must not reach vscode.env.openExternal from notVisible()
    let redirectedHit = false;
    let mode = 'empty-lists';
    server = http.createServer((req, res) => {
      if (req.url === '/redirected-lists') {
        redirectedHit = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ lists: [] }));
        return;
      }
      if (req.url === '/api/v1/lists' && mode === 'redirect') {
        res.writeHead(302, { Location: '/redirected-lists' });
        res.end();
        return;
      }
      if (req.url === '/api/v1/lists' && mode === 'empty-lists') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ lists: [] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;

    global.fetch = origFetch;
    configValues.apiUrl = `http://127.0.0.1:${port}`;
    await commands.get('knotdo.refresh')();
    assert.strictEqual(typeof warningResolver, 'function', 'notVisible warning should have been shown');
    configValues.apiUrl = 'file:///tmp';
    warningResolver('Open KnotDo Settings');
    await waitTick();
    assert.deepStrictEqual(openedExternal, [], 'openExternal must not be called for file:///tmp');
    assert.ok(errorMessages.some((m) => /Invalid knotdo\.apiUrl/.test(m)), 'error toast should be shown for invalid settings URL');

    // Valid HTTPS URL still opens /settings cleanly (use a distinct listName so notVisible fires again)
    warningResolver = undefined;
    configValues.listName = 'Other List';
    configValues.apiUrl = `http://127.0.0.1:${port}`;
    await commands.get('knotdo.refresh')();
    assert.strictEqual(typeof warningResolver, 'function', 'notVisible warning should fire for a different list');
    configValues.apiUrl = 'https://knotdo.app/';
    warningResolver('Open KnotDo Settings');
    await waitTick();
    assert.deepStrictEqual(openedExternal, ['https://knotdo.app/settings']);

    // 3. 302 redirect on /api/v1/lists -> /redirected-lists must not be followed
    mode = 'redirect';
    configValues.apiUrl = `http://127.0.0.1:${port}`;
    await commands.get('knotdo.refresh')();
    assert.strictEqual(redirectedHit, false, 'api() must not follow 302 redirects');
    assert.match(treeView.description, /^⚠ Unexpected HTTP redirect/);
  } finally {
    global.fetch = origFetch;
    Module._load = origLoad;
    for (const s of ctx.subscriptions) s.dispose?.();
    if (server) await new Promise((r) => server.close(r));
  }
}

// extension integration: cancel no-ops, local reconciliation, recurring completion, cascade delete, error recovery
async function testExtension() {
  const Module = require('module');
  const path = require('path');

  const commands = {};
  const errors = [];
  let checkboxHandler;
  let treeDataProvider;
  let changeEvents = 0;
  const subscriptions = [];
  let configValues = { list: 'list-1', titlePrefix: 'KnotDo — ', apiUrl: 'https://knotdo.app', showCompleted: false };
  let nextInputBox;
  let nextQuickPick;
  let nextWarningMessage;
  let activeTextEditor;

  class EventEmitter {
    constructor() {
      this._listeners = [];
      this.event = (fn) => {
        this._listeners.push(fn);
        return { dispose: () => {} };
      };
    }
    fire(v) {
      changeEvents++;
      for (const fn of this._listeners) fn(v);
    }
  }

  let view;
  const vscodeMock = {
    EventEmitter,
    TreeItem: class TreeItem { constructor(label, state) { this.label = label; this.collapsibleState = state; } },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    TreeItemCheckboxState: { Unchecked: 0, Checked: 1 },
    MarkdownString: class MarkdownString { constructor(v) { this.value = v || ''; } appendText(t) { this.value += t; } },
    Range: class Range { constructor(a, b, c, d) { this.a = a; this.b = b; this.c = c; this.d = d; } },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    Uri: { parse: (s) => s, joinPath: (a, b) => `${a}/${b}` },
    workspace: {
      workspaceFolders: [{ uri: '/ws' }],
      asRelativePath: () => 'src/app.js',
      getConfiguration: () => ({
        get: (k) => configValues[k],
        update: async (k, v) => { configValues[k] = v; },
      }),
      onDidChangeConfiguration: () => ({ dispose: () => {} }),
    },
    window: {
      get activeTextEditor() { return activeTextEditor; },
      createTreeView: (_id, opts) => {
        treeDataProvider = opts.treeDataProvider;
        view = {
          description: '',
          badge: undefined,
          onDidChangeCheckboxState: (fn) => { checkboxHandler = fn; return { dispose: () => {} }; },
          dispose: () => {},
        };
        return view;
      },
      showInputBox: async () => nextInputBox,
      showQuickPick: async () => nextQuickPick,
      showWarningMessage: async () => nextWarningMessage,
      showErrorMessage: (msg) => { errors.push(msg); },
      showInformationMessage: () => {},
      onDidChangeWindowState: () => ({ dispose: () => {} }),
    },
    commands: {
      executeCommand: async () => {},
      registerCommand: (id, fn) => { commands[id] = fn; return { dispose: () => {} }; },
    },
    env: { openExternal: () => {} },
  };

  const origLoad = Module._load;
  const origFetch = global.fetch;

  Module._load = function (request, parent, isMain) {
    if (request === 'vscode') return vscodeMock;
    return origLoad.apply(this, arguments);
  };

  let serverTasks = [
    { id: 'p1', listId: 'list-1', title: 'KnotDo — Parent', status: 'todo', priority: 'none', notes: 'initial', dueDate: '2026-10-17T12:00:00.000Z', position: 1000 },
    { id: 'c1', listId: 'list-1', title: 'Child subtask', status: 'todo', priority: 'none', parentId: 'p1', position: 1000 },
    { id: 'r1', listId: 'list-1', title: 'KnotDo — Recurring', status: 'todo', priority: 'high', dueDate: '2026-10-17T12:00:00.000Z', recurring: true, position: 2000 },
    { id: 'o1', listId: 'list-1', title: 'Other — Ignored', status: 'todo', priority: 'none', position: 3000 },
  ];

  const requests = [];
  let failNextWrite = null;

  global.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    requests.push({ method, url, body });

    if (method !== 'GET' && failNextWrite) {
      const err = failNextWrite;
      failNextWrite = null;
      return { ok: false, status: 500, json: async () => ({ error: err }) };
    }
    if (method === 'GET' && url.includes('/lists')) {
      return { ok: true, status: 200, json: async () => ({ lists: [{ id: 'list-1', name: 'Work' }] }) };
    }
    if (method === 'GET' && url.includes('/tasks')) {
      const status = new URL(url).searchParams.get('status');
      return { ok: true, status: 200, json: async () => ({ tasks: serverTasks.filter((x) => x.status === status).map((x) => ({ ...x })) }) };
    }
    if (method === 'POST' && url.includes('/tasks')) {
      const created = { id: 'new-1', status: 'todo', priority: 'none', position: 4000, ...body };
      serverTasks.push(created);
      return { ok: true, status: 201, json: async () => ({ task: { ...created } }) };
    }
    if (method === 'PATCH' && url.includes('/tasks')) {
      const found = serverTasks.find((x) => x.id === body.id);
      assert.ok(found, `missing task ${body.id}`);
      if (found.recurring && body.status === 'done') {
        found.status = 'todo';
        found.dueDate = '2026-10-24T12:00:00.000Z';
      } else {
        Object.assign(found, body);
        if (body.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate)) {
          found.dueDate = `${body.dueDate}T12:00:00.000Z`;
        }
      }
      return { ok: true, status: 200, json: async () => ({ task: { ...found } }) };
    }
    if (method === 'DELETE' && url.includes('/tasks')) {
      const before = serverTasks.length;
      serverTasks = serverTasks.filter((x) => x.id !== body.id && x.parentId !== body.id);
      return { ok: true, status: 200, json: async () => ({ ok: true, deleted: before - serverTasks.length }) };
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  try {
    const extPath = path.resolve(__dirname, 'extension.js');
    delete require.cache[extPath];
    const ext = require(extPath);
    ext.activate({
      subscriptions,
      secrets: {
        get: async () => 'kd_test',
        store: async () => {},
        onDidChange: () => ({ dispose: () => {} }),
      },
    });
    // Wait for initial refresh
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(view.badge.value, 3); // p1, c1, r1 (o1 filtered out)

    const rootNode = () => treeDataProvider.getChildren()[0];

    // 1. Cancelled dialogs and unchanged edits issue 0 HTTP requests and 0 tree refreshes
    requests.length = 0;
    changeEvents = 0;
    nextInputBox = undefined;
    await commands['knotdo.add']();
    activeTextEditor = {
      selection: { isEmpty: true, active: { line: 0 }, start: { line: 0 } },
      document: { uri: '/ws/src/app.js', lineAt: () => ({ range: { start: { line: 0 } } }), getText: () => '// TODO: test' },
    };
    await commands['knotdo.addFromSelection']();
    await commands['knotdo.edit'](rootNode());
    await commands['knotdo.editNotes'](rootNode());
    await commands['knotdo.setDue'](rootNode());
    nextQuickPick = undefined;
    await commands['knotdo.setPriority'](rootNode());
    nextWarningMessage = undefined;
    await commands['knotdo.delete'](rootNode());
    // Unchanged submissions
    nextInputBox = 'Parent';
    await commands['knotdo.edit'](rootNode());
    nextInputBox = 'initial';
    await commands['knotdo.editNotes'](rootNode());
    nextInputBox = '2026-10-17';
    await commands['knotdo.setDue'](rootNode());
    nextQuickPick = 'none';
    await commands['knotdo.setPriority'](rootNode());
    assert.strictEqual(requests.length, 0, 'Cancelled/unchanged dialogs must fire 0 HTTP requests');
    assert.strictEqual(changeEvents, 0, 'Cancelled/unchanged dialogs must not fire tree refresh');

    // 2. Successful POST reconciles locally with 0 GETs
    requests.length = 0;
    nextInputBox = 'Fresh task';
    await commands['knotdo.add']();
    assert.deepStrictEqual(requests.map((r) => r.method), ['POST']);
    assert.strictEqual(view.badge.value, 4);
    assert.ok(treeDataProvider.getChildren().some((n) => n.id === 'new-1'));

    // 3. Successful PATCH (edit, editNotes, setDue, setPriority) reconciles locally with 0 GETs
    requests.length = 0;
    nextInputBox = 'Parent renamed';
    await commands['knotdo.edit'](rootNode());
    assert.deepStrictEqual(requests.map((r) => r.method), ['PATCH']);
    assert.strictEqual(rootNode().title, 'KnotDo — Parent renamed');

    requests.length = 0;
    nextInputBox = 'updated notes';
    await commands['knotdo.editNotes'](rootNode());
    assert.deepStrictEqual(requests.map((r) => r.method), ['PATCH']);
    assert.strictEqual(rootNode().notes, 'updated notes');

    requests.length = 0;
    nextInputBox = '2026-10-25';
    await commands['knotdo.setDue'](rootNode());
    assert.deepStrictEqual(requests.map((r) => r.method), ['PATCH']);
    assert.strictEqual(rootNode().dueDate, '2026-10-25T12:00:00.000Z');

    requests.length = 0;
    nextQuickPick = 'urgent';
    await commands['knotdo.setPriority'](rootNode());
    assert.deepStrictEqual(requests.map((r) => r.method), ['PATCH']);
    assert.strictEqual(rootNode().priority, 'urgent');

    // 4. Recurring task completion applies advanced dueDate and open status without GETs
    requests.length = 0;
    const recurringNode = treeDataProvider.getChildren().find((n) => n.id === 'r1');
    await checkboxHandler({ items: [[recurringNode, vscodeMock.TreeItemCheckboxState.Checked]] });
    assert.deepStrictEqual(requests.map((r) => r.method), ['PATCH']);
    const afterRecurring = treeDataProvider.getChildren().find((n) => n.id === 'r1');
    assert.strictEqual(afterRecurring.status, 'todo');
    assert.strictEqual(afterRecurring.dueDate, '2026-10-24T12:00:00.000Z');
    assert.strictEqual(view.badge.value, 4);

    // 5. Cascade delete removes parent and subtasks locally with 0 GETs
    requests.length = 0;
    nextWarningMessage = 'Delete';
    await commands['knotdo.delete'](rootNode());
    assert.deepStrictEqual(requests.map((r) => r.method), ['DELETE']);
    assert.strictEqual(view.badge.value, 2); // r1 + new-1 remain; p1 and c1 removed
    assert.ok(!treeDataProvider.getChildren().some((n) => n.id === 'p1' || n.id === 'c1'));

    // 6. Write failure displays error toast and triggers refresh()
    requests.length = 0;
    errors.length = 0;
    failNextWrite = 'Server exploded';
    const target = treeDataProvider.getChildren().find((n) => n.id === 'new-1');
    await checkboxHandler({ items: [[target, vscodeMock.TreeItemCheckboxState.Checked]] });
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0], 'KnotDo: Server exploded');
    assert.ok(requests.some((r) => r.method === 'PATCH'));
    assert.ok(requests.some((r) => r.method === 'GET' && r.url.includes('/lists')), 'Failure must trigger refresh()');
    assert.ok(requests.some((r) => r.method === 'GET' && r.url.includes('/tasks')), 'Failure must refetch tasks');
  } finally {
    for (const s of subscriptions) if (s && typeof s.dispose === 'function') s.dispose();
    Module._load = origLoad;
    global.fetch = origFetch;
  }
}

(async () => {
  await testApiUrlAndRedirects();
  await testExtension();
  console.log('ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
