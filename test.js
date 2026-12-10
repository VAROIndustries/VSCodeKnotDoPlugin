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

// Extension integration tests (mocked vscode + fetch, no vscode dependency in tasks.js)
const Module = require('module');

function createHarness({ config = {}, apiKey = 'kd_test', fetchImpl }) {
  const cfgValues = { apiUrl: 'https://knotdo.test', list: '', listName: '', titlePrefix: '', showCompleted: false, ...config };
  const contexts = {};
  const commands = {};
  const warnings = [];
  const errors = [];
  let checkboxHandler;
  let treeProvider;
  const changeListeners = [];

  const mockVscode = {
    EventEmitter: class {
      constructor() {
        this.event = (fn) => {
          changeListeners.push(fn);
          return { dispose() {} };
        };
      }
      fire() {
        for (const fn of [...changeListeners]) fn();
      }
    },
    TreeItem: class { constructor(label, state) { this.label = label; this.collapsibleState = state; } },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    TreeItemCheckboxState: { Unchecked: 0, Checked: 1 },
    MarkdownString: class { constructor(v) { this.value = v; } appendText(t) { this.value += t; } },
    Range: class {},
    Uri: { parse: (s) => s, joinPath: (...a) => a.join('/') },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    workspace: {
      getConfiguration: () => ({
        get: (k) => cfgValues[k],
        update: async (k, v) => { cfgValues[k] = v; },
      }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      workspaceFolders: [],
    },
    window: {
      createTreeView: (_id, opts) => {
        treeProvider = opts.treeDataProvider;
        return {
          description: '',
          badge: undefined,
          onDidChangeCheckboxState: (fn) => {
            checkboxHandler = fn;
            return { dispose() {} };
          },
          dispose() {},
        };
      },
      showWarningMessage: (...args) => {
        warnings.push(args[0]);
        return Promise.resolve(undefined);
      },
      showErrorMessage: (msg) => { errors.push(msg); },
      onDidChangeWindowState: () => ({ dispose() {} }),
    },
    commands: {
      executeCommand: async (cmd, k, v) => { if (cmd === 'setContext') contexts[k] = v; },
      registerCommand: (id, fn) => {
        commands[id] = fn;
        return { dispose() {} };
      },
    },
    env: { openExternal: () => {} },
  };

  const origLoad = Module._load;
  const origFetch = global.fetch;
  Module._load = function (request, parent, isMain) {
    if (request === 'vscode') return mockVscode;
    return origLoad.call(this, request, parent, isMain);
  };
  global.fetch = fetchImpl;

  const extPath = require.resolve('./extension');
  delete require.cache[extPath];
  const ext = require('./extension');
  const context = {
    subscriptions: [],
    secrets: {
      get: async (k) => (k === 'knotdo.apiKey' ? apiKey : undefined),
      store: async () => {},
      onDidChange: () => ({ dispose() {} }),
    },
  };

  const waitNextChange = () => new Promise((resolve) => {
    const fn = () => {
      const i = changeListeners.indexOf(fn);
      if (i !== -1) changeListeners.splice(i, 1);
      resolve();
    };
    changeListeners.push(fn);
  });

  const cleanup = () => {
    for (const s of context.subscriptions) if (s && typeof s.dispose === 'function') s.dispose();
    Module._load = origLoad;
    global.fetch = origFetch;
    delete require.cache[extPath];
  };

  return {
    ext, context, contexts, commands, warnings, errors, waitNextChange, cleanup,
    getCheckboxHandler: () => checkboxHandler,
    getRows: () => treeProvider.getChildren(),
  };
}

const jsonRes = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function runExtensionTests() {
  // 1. Saved list ID: GET /lists and GET /tasks start concurrently in 1 RTT wave
  {
    const started = [];
    let releaseWave;
    const waveGate = new Promise((r) => { releaseWave = r; });
    const h = createHarness({
      config: { list: 'list-1' },
      fetchImpl: async (url) => {
        const path = url.replace('https://knotdo.test/api/v1', '');
        started.push(path);
        if (started.length === 3) releaseWave();
        await waveGate;
        if (path === '/lists') return jsonRes({ lists: [{ id: 'list-1', name: 'Work' }] });
        if (path.includes('status=todo')) return jsonRes({ tasks: [{ id: 't1', title: 'Alpha', status: 'todo', position: 1 }] });
        if (path.includes('status=in_progress')) return jsonRes({ tasks: [{ id: 't2', title: 'Beta', status: 'in_progress', position: 2 }] });
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    try {
      const done = h.waitNextChange();
      h.ext.activate(h.context);
      await done;
      assert.strictEqual(started.length, 3);
      assert.ok(started.includes('/lists'));
      assert.ok(started.some((p) => p.includes('/tasks?listId=list-1&status=todo')));
      assert.ok(started.some((p) => p.includes('/tasks?listId=list-1&status=in_progress')));
      assert.strictEqual(h.contexts['knotdo.linked'], true);
      assert.deepStrictEqual(h.getRows().map((t) => t.id), ['t1', 't2']);
    } finally {
      h.cleanup();
    }
  }

  // 2. Manual list name: falls back to resolved list.id on first refresh, then caches ID for 1-wave refresh
  {
    const requests = [];
    let secondWaveStarted = 0;
    let releaseSecondWave;
    const secondWaveGate = new Promise((r) => { releaseSecondWave = r; });
    let phase = 1;
    const h = createHarness({
      config: { list: 'Work' },
      fetchImpl: async (url) => {
        const path = url.replace('https://knotdo.test/api/v1', '');
        requests.push(path);
        if (phase === 2) {
          secondWaveStarted++;
          if (secondWaveStarted === 3) releaseSecondWave();
          await secondWaveGate;
        }
        if (path === '/lists') return jsonRes({ lists: [{ id: 'list-1', name: 'Work' }] });
        if (path.includes('listId=Work')) return jsonRes({ error: 'Not found' }, 404);
        if (path.includes('listId=list-1&status=todo')) return jsonRes({ tasks: [{ id: 't1', title: 'Alpha', status: 'todo', position: 1 }] });
        if (path.includes('listId=list-1&status=in_progress')) return jsonRes({ tasks: [] });
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    try {
      const firstDone = h.waitNextChange();
      h.ext.activate(h.context);
      await firstDone;
      assert.strictEqual(h.contexts['knotdo.linked'], true);
      assert.deepStrictEqual(h.getRows().map((t) => t.id), ['t1']);
      assert.ok(requests.some((p) => p.includes('listId=list-1&status=todo')));

      // Second refresh should reuse cached list-1 in 1 parallel wave (3 requests total)
      const countBefore = requests.length;
      phase = 2;
      await h.commands['knotdo.refresh']();
      assert.strictEqual(requests.length - countBefore, 3);
      assert.strictEqual(secondWaveStarted, 3);
      assert.deepStrictEqual(h.getRows().map((t) => t.id), ['t1']);
    } finally {
      h.cleanup();
    }
  }

  // 3. Hidden list: calls notVisible, sets knotdo.linked=false, and discards speculative rows
  {
    const h = createHarness({
      config: { list: 'list-hidden', listName: 'Secret' },
      fetchImpl: async (url) => {
        const path = url.replace('https://knotdo.test/api/v1', '');
        if (path === '/lists') return jsonRes({ lists: [{ id: 'other', name: 'Other' }] });
        // Even if speculative task endpoint returns rows, they must be discarded
        return jsonRes({ tasks: [{ id: 'leak', title: 'Should not show', status: 'todo', position: 1 }] });
      },
    });
    try {
      const done = h.waitNextChange();
      h.ext.activate(h.context);
      await done;
      assert.strictEqual(h.warnings.length, 1);
      assert.ok(h.warnings[0].includes('Secret'));
      assert.strictEqual(h.contexts['knotdo.linked'], false);
      assert.deepStrictEqual(h.getRows(), []);
    } finally {
      h.cleanup();
    }
  }

  // 4. Batch checkbox toggle: dispatches all PATCH /tasks concurrently, then 1 parallel refresh wave (2 waves total)
  {
    let inFlight = 0;
    let waves = 0;
    let totalRequests = 0;
    const patchStarted = [];
    let releasePatches;
    const patchGate = new Promise((r) => { releasePatches = r; });
    let phase = 'activate';
    const h = createHarness({
      config: { list: 'list-1' },
      fetchImpl: async (url, opts) => {
        const path = url.replace('https://knotdo.test/api/v1', '');
        if (phase === 'batch') {
          totalRequests++;
          if (inFlight === 0) waves++;
          inFlight++;
        }
        try {
          if (opts.method === 'PATCH') {
            const body = JSON.parse(opts.body);
            patchStarted.push(body.id);
            if (patchStarted.length === 3) releasePatches();
            await patchGate;
            return jsonRes({ task: body });
          }
          await new Promise((r) => setTimeout(r, 15));
          if (path === '/lists') return jsonRes({ lists: [{ id: 'list-1', name: 'Work' }] });
          return jsonRes({ tasks: [] });
        } finally {
          if (phase === 'batch') inFlight--;
        }
      },
    });
    try {
      const initDone = h.waitNextChange();
      h.ext.activate(h.context);
      await initDone;

      phase = 'batch';
      const items = [
        [{ id: 't1', title: 'One' }, 1],
        [{ id: 't2', title: 'Two' }, 1],
        [{ id: 't3', title: 'Three' }, 1],
      ];
      await h.getCheckboxHandler()({ items });
      assert.deepStrictEqual(patchStarted.sort(), ['t1', 't2', 't3']);
      assert.strictEqual(waves, 2);
      assert.strictEqual(totalRequests, 6);
      assert.strictEqual(h.errors.length, 0);
    } finally {
      h.cleanup();
    }
  }

  // 5. Partial failure in batch checkbox toggle: all PATCHes settle, error toast shown, refresh still runs
  {
    const settled = [];
    let refreshCount = 0;
    let phase = 'activate';
    const h = createHarness({
      config: { list: 'list-1' },
      fetchImpl: async (url, opts) => {
        const path = url.replace('https://knotdo.test/api/v1', '');
        if (opts.method === 'PATCH') {
          const body = JSON.parse(opts.body);
          await new Promise((r) => setTimeout(r, body.id === 't3' ? 25 : 5));
          settled.push(body.id);
          if (body.id === 't2') return jsonRes({ error: 'Task locked' }, 409);
          return jsonRes({ task: body });
        }
        if (path === '/lists') {
          if (phase === 'batch') {
            assert.deepStrictEqual([...settled].sort(), ['t1', 't2', 't3']);
            refreshCount++;
          }
          return jsonRes({ lists: [{ id: 'list-1', name: 'Work' }] });
        }
        if (path.includes('status=todo')) return jsonRes({ tasks: [{ id: 't2', title: 'Two', status: 'todo', position: 1 }] });
        return jsonRes({ tasks: [] });
      },
    });
    try {
      const initDone = h.waitNextChange();
      h.ext.activate(h.context);
      await initDone;

      phase = 'batch';
      await h.getCheckboxHandler()({
        items: [
          [{ id: 't1', title: 'One' }, 1],
          [{ id: 't2', title: 'Two' }, 1],
          [{ id: 't3', title: 'Three' }, 1],
        ],
      });
      assert.deepStrictEqual(settled.sort(), ['t1', 't2', 't3']);
      assert.strictEqual(h.errors.length, 1);
      assert.ok(h.errors[0].includes('Task locked'));
      assert.strictEqual(refreshCount, 1);
      assert.deepStrictEqual(h.getRows().map((t) => t.id), ['t2']);
    } finally {
      h.cleanup();
    }
  }
}

// extension.js integration checks: cleartext HTTP rejection, openExternal guard, and 302 redirect blocking
async function runApiUrlAndRedirectTests() {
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

  const extPath = require.resolve('./extension');
  const waitTick = () => new Promise((r) => setTimeout(r, 25));
  let server;
  try {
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
    delete require.cache[extPath];
    if (server) await new Promise((r) => server.close(r));
  }
}

(async () => {
  await runExtensionTests();
  await runApiUrlAndRedirectTests();
  console.log('ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
