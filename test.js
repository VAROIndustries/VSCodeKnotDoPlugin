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

// --- Extension security integration checks & refresh concurrency/timeout/debouncing/gating/disposal tests ---
const Module = require('module');

async function runSecurityIntegrationTests() {
  const http = require('http');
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
        treeView = {
          visible: true,
          description: '',
          badge: undefined,
          onDidChangeCheckboxState: () => ({ dispose() {} }),
          onDidChangeVisibility: () => ({ dispose() {} }),
          dispose() {},
        };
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
    const extPath = require.resolve('./extension');
    delete require.cache[extPath];
    const ext = require('./extension');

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

function createHarness({ fetchImpl, initialConfig = {}, initialKey = 'kd_test', visible = true, focused = true } = {}) {
  const configState = {
    list: 'l1',
    listName: 'Work',
    titlePrefix: '',
    apiUrl: 'https://knotdo.app',
    showCompleted: false,
    ...initialConfig,
  };
  const secretsState = initialKey ? { 'knotdo.apiKey': initialKey } : {};
  const commands = new Map();
  const configListeners = [];
  const windowStateListeners = [];
  const secretListeners = [];
  const visibilityListeners = [];
  const intervals = [];
  const windowState = { focused };
  let view, provider;
  let quickPickHandler = async (items) => items[0];
  let inputBoxQueue = [];
  let quickPickCalls = 0;

  const origSetInterval = global.setInterval;
  const origClearInterval = global.clearInterval;
  const origFetch = global.fetch;

  global.setInterval = (fn, ms) => {
    const handle = { fn, ms, cleared: false };
    intervals.push(handle);
    return handle;
  };
  global.clearInterval = (handle) => {
    if (handle) handle.cleared = true;
  };
  global.fetch = fetchImpl;

  const vscodeMock = {
    EventEmitter: class {
      constructor() {
        this._l = [];
        this.event = (fn) => {
          this._l.push(fn);
          return { dispose: () => { this._l = this._l.filter((x) => x !== fn); } };
        };
      }
      fire(v) { this._l.forEach((fn) => fn(v)); }
    },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    TreeItemCheckboxState: { Unchecked: 0, Checked: 1 },
    TreeItem: class { constructor(label) { this.label = label; } },
    MarkdownString: class { constructor(s) { this.value = s || ''; } appendText(s) { this.value += s; } },
    Range: class {},
    Uri: { parse: (s) => s, joinPath: (...a) => a.join('/') },
    env: { openExternal: async () => {} },
    commands: {
      executeCommand: async () => {},
      registerCommand: (id, fn) => { commands.set(id, fn); return { dispose: () => commands.delete(id) }; },
    },
    workspace: {
      name: 'MyWorkspace',
      workspaceFolders: [{ uri: '/workspace' }],
      getConfiguration: () => ({
        get: (k) => configState[k],
        update: async (k, v) => {
          configState[k] = v;
          const ev = { affectsConfiguration: (s) => s === 'knotdo' || s === `knotdo.${k}` };
          configListeners.forEach((fn) => fn(ev));
        },
      }),
      onDidChangeConfiguration: (fn) => {
        configListeners.push(fn);
        return { dispose: () => { const i = configListeners.indexOf(fn); if (i >= 0) configListeners.splice(i, 1); } };
      },
    },
    window: {
      state: windowState,
      createTreeView: (_id, opts) => {
        provider = opts.treeDataProvider;
        view = {
          visible,
          description: '',
          badge: undefined,
          onDidChangeCheckboxState: () => ({ dispose() {} }),
          onDidChangeVisibility: (fn) => {
            visibilityListeners.push(fn);
            return { dispose: () => { const i = visibilityListeners.indexOf(fn); if (i >= 0) visibilityListeners.splice(i, 1); } };
          },
          dispose() {},
        };
        return view;
      },
      onDidChangeWindowState: (fn) => {
        windowStateListeners.push(fn);
        return { dispose: () => { const i = windowStateListeners.indexOf(fn); if (i >= 0) windowStateListeners.splice(i, 1); } };
      },
      showQuickPick: async (items) => { quickPickCalls++; return quickPickHandler(items); },
      showInputBox: async () => inputBoxQueue.shift(),
      showErrorMessage: async () => {},
      showWarningMessage: async () => {},
      showInformationMessage: async () => {},
    },
  };

  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === 'vscode') return vscodeMock;
    return origLoad.apply(this, arguments);
  };

  const extPath = require.resolve('./extension');
  delete require.cache[extPath];
  const ext = require('./extension');

  const ctx = {
    subscriptions: [],
    secrets: {
      get: async (k) => secretsState[k],
      store: async (k, v) => {
        secretsState[k] = v;
        secretListeners.forEach((fn) => fn({ key: k }));
      },
      onDidChange: (fn) => {
        secretListeners.push(fn);
        return { dispose: () => { const i = secretListeners.indexOf(fn); if (i >= 0) secretListeners.splice(i, 1); } };
      },
    },
  };

  ext.activate(ctx);

  return {
    ctx,
    configState,
    commands,
    intervals,
    windowState,
    get view() { return view; },
    get provider() { return provider; },
    get quickPickCalls() { return quickPickCalls; },
    setInputBoxQueue(q) { inputBoxQueue = q; },
    setQuickPickHandler(fn) { quickPickHandler = fn; },
    fireFocus(f) {
      windowState.focused = f;
      windowStateListeners.forEach((fn) => fn({ focused: f }));
    },
    fireVisibility(v) {
      view.visible = v;
      visibilityListeners.forEach((fn) => fn({ visible: v }));
    },
    fireConfig(keys) {
      const set = new Set(keys);
      const ev = { affectsConfiguration: (s) => (s === 'knotdo' && keys.some((k) => k.startsWith('knotdo.'))) || set.has(s) };
      configListeners.forEach((fn) => fn(ev));
    },
    cleanup() {
      for (const s of ctx.subscriptions) s.dispose?.();
      global.setInterval = origSetInterval;
      global.clearInterval = origClearInterval;
      global.fetch = origFetch;
      Module._load = origLoad;
    },
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const jsonRes = (data) => ({ ok: true, status: 200, json: async () => data });

async function runExtensionTests() {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);

  // 1. Overlapping refreshes: first is aborted, late stale response discarded, second wins without warning icon
  {
    let callNum = 0;
    const signals = [];
    let releaseFirst;
    const firstGate = new Promise((r) => { releaseFirst = r; });

    const h = createHarness({
      fetchImpl: async (url, opts) => {
        signals.push(opts.signal);
        callNum++;
        if (url.includes('/lists')) {
          // Startup call (#1) resolves quickly; manual call #1 (#4) stalls; manual call #2 (#5) resolves fast
          if (callNum === 4) {
            // Intentionally ignore abort to test generation-counter stale-write protection too
            await firstGate;
            return jsonRes({ lists: [{ id: 'l1', name: 'StaleList' }] });
          }
          if (callNum >= 5) {
            return jsonRes({ lists: [{ id: 'l1', name: 'FreshList' }] });
          }
          return jsonRes({ lists: [{ id: 'l1', name: 'InitList' }] });
        }
        if (url.includes('status=todo')) {
          if (callNum <= 3) return jsonRes({ tasks: [{ id: 'init', title: 'Init', status: 'todo', priority: 'none' }] });
          if (callNum >= 5 && callNum <= 7) return jsonRes({ tasks: [{ id: 'fresh1', title: 'Fresh 1', status: 'todo', priority: 'none' }, { id: 'fresh2', title: 'Fresh 2', status: 'todo', priority: 'none' }] });
          return jsonRes({ tasks: [{ id: 'stale', title: 'Stale', status: 'todo', priority: 'none' }] });
        }
        return jsonRes({ tasks: [] });
      },
    });

    await wait(30);
    assert.strictEqual(h.view.description, 'InitList');

    const p1 = h.commands.get('knotdo.refresh')();
    await wait(10); // let p1 reach fetch #4
    const p2 = h.commands.get('knotdo.refresh')();
    await p2;

    // Signal for p1's /lists request must be aborted
    assert.strictEqual(signals[3].aborted, true);
    assert.strictEqual(h.view.description, 'FreshList');
    assert.strictEqual(h.view.badge.value, 2);
    assert.deepStrictEqual(h.provider.getChildren().map((t) => t.id), ['fresh1', 'fresh2']);

    // Now release stale p1 response and ensure it cannot overwrite FreshList
    releaseFirst();
    await p1;
    assert.strictEqual(h.view.description, 'FreshList');
    assert.strictEqual(h.view.badge.value, 2);
    assert.deepStrictEqual(h.provider.getChildren().map((t) => t.id), ['fresh1', 'fresh2']);
    h.cleanup();
  }

  // 2. AbortError from canceled refresh does not overwrite view.description with warning icon
  {
    let reqCount = 0;
    const h = createHarness({
      fetchImpl: (url, opts) => new Promise((resolve, reject) => {
        reqCount++;
        const onAbort = () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (opts.signal?.aborted) return onAbort();
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        setTimeout(() => {
          opts.signal?.removeEventListener('abort', onAbort);
          if (url.includes('/lists')) resolve(jsonRes({ lists: [{ id: 'l1', name: 'Work' }] }));
          else resolve(jsonRes({ tasks: [{ id: 't1', title: 'Task', status: 'todo', priority: 'none' }] }));
        }, reqCount === 4 ? 100 : 5);
      }),
    });
    await wait(30);
    assert.strictEqual(h.view.description, 'Work');
    const p1 = h.commands.get('knotdo.refresh')();
    await wait(10);
    const p2 = h.commands.get('knotdo.refresh')();
    await Promise.all([p1, p2]);
    assert.strictEqual(h.view.description, 'Work');
    h.cleanup();
  }

  // 3. Hung fetch aborts after 15-second timeout, surfaces error in view.description, and does not block later refreshes
  {
    const origSetTimeout = global.setTimeout;
    const capturedTimeouts = [];
    let hangNext = false;
    let hungSignal = null;

    global.setTimeout = (fn, ms, ...args) => {
      if (ms === 15000) {
        const token = { fn, ms, cleared: false };
        capturedTimeouts.push(token);
        return token;
      }
      return origSetTimeout(fn, ms, ...args);
    };
    const origClearTimeout = global.clearTimeout;
    global.clearTimeout = (t) => {
      if (t && typeof t === 'object' && 'cleared' in t) { t.cleared = true; return; }
      return origClearTimeout(t);
    };

    try {
      const h = createHarness({
        fetchImpl: (url, opts) => {
          if (hangNext) {
            hungSignal = opts.signal;
            return new Promise((_resolve, reject) => {
              opts.signal.addEventListener('abort', () => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                reject(err);
              }, { once: true });
            });
          }
          if (url.includes('/lists')) return Promise.resolve(jsonRes({ lists: [{ id: 'l1', name: 'Recovered' }] }));
          if (url.includes('status=todo')) return Promise.resolve(jsonRes({ tasks: [{ id: 'ok1', title: 'OK', status: 'todo', priority: 'none' }] }));
          return Promise.resolve(jsonRes({ tasks: [] }));
        },
      });
      await wait(30);
      assert.strictEqual(h.view.description, 'Recovered');

      hangNext = true;
      capturedTimeouts.length = 0;
      const hungPromise = h.commands.get('knotdo.refresh')();
      await wait(10);
      assert.strictEqual(capturedTimeouts.length, 1);
      assert.strictEqual(capturedTimeouts[0].ms, 15000);
      capturedTimeouts[0].fn(); // fire the 15s timeout
      await hungPromise;

      assert.strictEqual(hungSignal.aborted, true);
      assert.ok(h.view.description.startsWith('⚠ '), `expected warning in view.description, got: ${h.view.description}`);

      // Subsequent refresh must succeed and recover
      hangNext = false;
      await h.commands.get('knotdo.refresh')();
      assert.strictEqual(h.view.description, 'Recovered');
      assert.strictEqual(h.view.badge.value, 1);
      h.cleanup();
    } finally {
      global.setTimeout = origSetTimeout;
      global.clearTimeout = origClearTimeout;
    }
  }

  // 4. Debounced onDidChangeConfiguration ignores listName-only changes and coalesces linkList to 4 HTTP requests
  {
    let requests = 0;
    const h = createHarness({
      fetchImpl: async (url) => {
        requests++;
        if (url.includes('/lists')) return jsonRes({ lists: [{ id: 'l1', name: 'Work' }] });
        return jsonRes({ tasks: [{ id: 't1', title: 'Proj — Task', status: 'todo', priority: 'none' }] });
      },
    });
    await wait(30);
    requests = 0;

    // listName-only change triggers 0 requests
    h.fireConfig(['knotdo.listName']);
    await wait(220);
    assert.strictEqual(requests, 0);

    // linkList updates list, listName, titlePrefix -> 1 GET /lists + 1 debounced refresh (3) = 4 requests
    h.setInputBoxQueue(['Proj — ']);
    await h.commands.get('knotdo.linkList')();
    await wait(220);
    assert.strictEqual(requests, 4);
    h.cleanup();
  }

  // 5. setApiKey coalesces secrets.onDidChange with explicit refresh (3 requests) and awaits refresh before !list check
  {
    let requests = 0;
    const h = createHarness({
      fetchImpl: async (url) => {
        requests++;
        if (url.includes('/lists')) return jsonRes({ lists: [{ id: 'l1', name: 'Work' }] });
        return jsonRes({ tasks: [{ id: 't1', title: 'Task', status: 'todo', priority: 'none' }] });
      },
    });
    await wait(30);
    requests = 0;

    h.setInputBoxQueue(['kd_newkey']);
    await h.commands.get('knotdo.setApiKey')();
    await wait(220);
    assert.strictEqual(requests, 3);
    assert.strictEqual(h.quickPickCalls, 0);
    h.cleanup();

    // Unlinked workspace: setApiKey awaits refresh and then triggers linkList()
    const h2 = createHarness({
      initialConfig: { list: '' },
      initialKey: '',
      fetchImpl: async (url) => {
        if (url.includes('/lists')) return jsonRes({ lists: [{ id: 'l1', name: 'Work' }] });
        return jsonRes({ tasks: [] });
      },
    });
    await wait(20);
    h2.setInputBoxQueue(['kd_first', '']);
    h2.setQuickPickHandler(async () => undefined); // cancel picker
    await h2.commands.get('knotdo.setApiKey')();
    await wait(20);
    assert.strictEqual(h2.quickPickCalls, 1);
    h2.cleanup();
  }

  // 6. Focus 30s cooldown, manual refresh bypass, visibility refresh, and 5-minute interval gating
  {
    const origDateNow = Date.now;
    let fakeNow = 1_000_000;
    Date.now = () => fakeNow;

    try {
      let requests = 0;
      const h = createHarness({
        fetchImpl: async (url) => {
          requests++;
          if (url.includes('/lists')) return jsonRes({ lists: [{ id: 'l1', name: 'Work' }] });
          if (url.includes('status=todo')) return jsonRes({ tasks: [{ id: 't1', title: 'Task', status: 'todo', priority: 'none' }] });
          return jsonRes({ tasks: [] });
        },
      });
      await wait(30);
      assert.strictEqual(requests, 3);
      requests = 0;

      // Rapid focus within 30s cooldown -> 0 requests
      h.fireFocus(true);
      h.fireFocus(true);
      await wait(20);
      assert.strictEqual(requests, 0);

      // Manual refresh during cooldown -> immediate (3 requests)
      await h.commands.get('knotdo.refresh')();
      assert.strictEqual(requests, 3);
      assert.strictEqual(h.view.badge.value, 1);
      requests = 0;

      // Advance past 30s cooldown, but view is hidden -> focus skips
      fakeNow += 31_000;
      h.fireVisibility(false);
      h.fireFocus(true);
      await wait(20);
      assert.strictEqual(requests, 0);

      // Showing hidden view when stale -> refreshes (3 requests)
      h.fireVisibility(true);
      await wait(30);
      assert.strictEqual(requests, 3);
      requests = 0;

      // Showing view again within cooldown -> 0 requests
      h.fireVisibility(false);
      h.fireVisibility(true);
      await wait(20);
      assert.strictEqual(requests, 0);

      // 5-minute interval gating: hidden -> skip, unfocused -> skip, unlinked -> skip, active -> run
      const iv = h.intervals[0];
      h.view.visible = false;
      iv.fn();
      await wait(20);
      assert.strictEqual(requests, 0);

      h.view.visible = true;
      h.windowState.focused = false;
      iv.fn();
      await wait(20);
      assert.strictEqual(requests, 0);

      h.windowState.focused = true;
      h.configState.list = '';
      iv.fn();
      await wait(20);
      assert.strictEqual(requests, 0);

      h.configState.list = 'l1';
      iv.fn();
      await wait(30);
      assert.strictEqual(requests, 3);
      h.cleanup();
    } finally {
      Date.now = origDateNow;
    }
  }

  // 7. Disposal aborts active requests and clears interval + debounce timers with no unhandled rejections
  {
    let activeSignal = null;
    let requestsAfterDispose = 0;
    let isDisposed = false;

    const h = createHarness({
      fetchImpl: (url, opts) => {
        if (isDisposed) requestsAfterDispose++;
        activeSignal = opts.signal;
        return new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          }, { once: true });
        });
      },
    });
    await wait(15);
    assert.ok(activeSignal && !activeSignal.aborted);

    // Also schedule a debounced config refresh
    h.fireConfig(['knotdo.titlePrefix']);

    // Dispose everything
    isDisposed = true;
    h.cleanup();

    assert.strictEqual(activeSignal.aborted, true);
    assert.strictEqual(h.intervals[0].cleared, true);
    await wait(220);
    assert.strictEqual(requestsAfterDispose, 0);
  }

  process.removeListener('unhandledRejection', onUnhandled);
  assert.strictEqual(unhandled.length, 0, `unexpected unhandled rejections: ${unhandled.join(', ')}`);
}

(async () => {
  await runSecurityIntegrationTests();
  await runExtensionTests();
  console.log('ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
