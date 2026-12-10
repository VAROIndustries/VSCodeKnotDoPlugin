// Pure helpers (no vscode import) so test.js can run them under plain node.
const path = require('path');
const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'];
// Tree descriptions render text literally (no $(codicon) support), so priority is a plain word; low/medium stay silent.
const PRIORITY_TAG = { urgent: 'urgent', high: 'high' };
const DAY = 864e5;

// A linked list is stored as a name or an id; id wins so renames in KnotDo don't break the link.
function findList(lists, ref) {
  if (!ref) return undefined;
  return lists.find((l) => l.id === ref) || lists.find((l) => l.name.toLowerCase() === ref.trim().toLowerCase());
}

// dueDate is stored at noon UTC, so its UTC date is the intended day; "now" must use the local day.
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const localYmd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (day, n) => ymd(Date.parse(`${day}T12:00:00Z`) + n * DAY);

// "", "today", "tomorrow", "+3", "2026-10-20" -> YYYY-MM-DD | null (clear) | undefined (invalid).
function parseDue(input, now = Date.now()) {
  const s = (input || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'today') return localYmd(now);
  if (s === 'tomorrow') return addDays(localYmd(now), 1);
  if (/^\+\d+$/.test(s)) return addDays(localYmd(now), Number(s.slice(1)));
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s))) return s;
  return undefined;
}

// KnotDo stores date-only due dates at noon UTC, so the UTC date part is the intended day.
function dueLabel(dueDate, now = Date.now()) {
  if (!dueDate) return '';
  const days = Math.round((Date.parse(ymd(dueDate)) - Date.parse(localYmd(now))) / DAY);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days < 0) return `${-days}d overdue`;
  if (days < 7) return `in ${days}d`;
  return ymd(dueDate);
}

const isOverdue = (t, now = Date.now()) => t.status !== 'done' && !!t.dueDate && ymd(t.dueDate) < localYmd(now);

// Flat API rows -> sorted top-level tasks with .children. Open before done, pinned first, then KnotDo order.
function tree(rows, showCompleted) {
  const keep = rows.filter((t) => t.status !== 'archived' && (showCompleted || t.status !== 'done'));
  const ids = new Set(keep.map((t) => t.id));
  const sort = (a, b) => (a.status === 'done') - (b.status === 'done') || (b.isPinned === true) - (a.isPinned === true) || (a.position ?? 0) - (b.position ?? 0);
  const nodes = keep.map((t) => ({ ...t, children: [] }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const roots = [];
  for (const n of nodes) (n.parentId && ids.has(n.parentId) ? byId.get(n.parentId).children : roots).push(n);
  for (const n of nodes) n.children.sort(sort);
  return roots.sort(sort);
}

function describe(t, now = Date.now()) {
  return [PRIORITY_TAG[t.priority] || '', t.status === 'in_progress' ? 'in progress' : '', dueLabel(t.dueDate, now)].filter(Boolean).join(' ');
}

// Optional per-workspace title prefix ("MyProject — ") narrows a shared list to this project.
const startsWith = (title, prefix) => title.toLowerCase().startsWith(prefix.toLowerCase());
const hasPrefix = (t, prefix) => !prefix || startsWith(t.title, prefix);
const stripPrefix = (title, prefix) => (prefix && startsWith(title, prefix) ? title.slice(prefix.length) : title);
const addPrefix = (title, prefix) => (prefix && !startsWith(title, prefix) ? prefix + title : title);

// Keep tasks matching the workspace prefix and any subtasks whose parent matches.
function filterByPrefix(rows, prefix) {
  if (!prefix) return rows;
  const mine = new Set(rows.filter((t) => hasPrefix(t, prefix)).map((t) => t.id));
  return rows.filter((t) => mine.has(t.id) || mine.has(t.parentId));
}

// Reconcile server-returned task objects into local rows by id without mutating input.
function upsertTasks(rows, incoming) {
  const list = Array.isArray(incoming) ? incoming : [incoming];
  const byId = new Map();
  for (const t of list) if (t && t.id) byId.set(t.id, t);
  if (!byId.size) return rows;
  const next = rows.map((t) => {
    if (!byId.has(t.id)) return t;
    const updated = byId.get(t.id);
    byId.delete(t.id);
    return updated;
  });
  for (const t of byId.values()) next.push(t);
  return next;
}

// Remove deleted task IDs and any local subtasks whose parentId matches (mirrors backend cascade delete).
function removeTasks(rows, ids) {
  const gone = new Set(Array.isArray(ids) ? ids : [ids]);
  if (!gone.size) return rows;
  return rows.filter((t) => !gone.has(t.id) && !gone.has(t.parentId));
}

const openCount = (rows) => rows.filter((t) => t.status === 'todo' || t.status === 'in_progress').length;

// Task from an editor selection: title = first line of the selection, notes = where it came from.
function fromSelection(text, relPath, line) {
  const first = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const title = first.replace(/^(\/\/+|#+|\/?\*+|<!--|--)\s*/, '').replace(/^(TODO|FIXME|HACK|XXX)\b:?\s*/i, '').slice(0, 200);
  return { title, notes: `${relPath}:${line}${text.includes('\n') ? `\n\n${text.trim()}` : ''}` };
}

// Escape Markdown syntax tokens so untrusted task text renders literally inside MarkdownString.
const escapeMarkdown = (text) => String(text ?? '').replace(/[\\`*_{}[\]()#+\-.!~|<>]/g, '\\$&');

// Parse a leading "relative/path.ext:12" note into a validated workspace-relative path and 0-based line.
function parseCodeLocation(notes) {
  if (typeof notes !== 'string') return undefined;
  const m = /^([\w./-]+\.\w+):(\d+)\b/.exec(notes);
  if (!m) return undefined;
  const rawPath = m[1];
  if (rawPath.startsWith('/') || rawPath.includes('\\') || rawPath.includes(':')) return undefined;
  if (rawPath.split('/').includes('..')) return undefined;
  const relPath = path.posix.normalize(rawPath);
  if (!relPath || relPath === '.' || relPath === '..' || relPath.startsWith('../') || path.posix.isAbsolute(relPath)) return undefined;
  const lineNum = Number(m[2]);
  if (!Number.isSafeInteger(lineNum) || lineNum < 1) return undefined;
  return { relPath, line: lineNum - 1 };
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// Validate knotdo.apiUrl: require https:// (or http:// on loopback only), reject credentials and query/hash.
function parseApiUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Invalid knotdo.apiUrl: must be an https:// URL');
  }
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error('Invalid knotdo.apiUrl: malformed URL');
  }
  if (u.username || u.password) {
    throw new Error('Invalid knotdo.apiUrl: embedded credentials are not allowed');
  }
  if (u.search || u.hash) {
    throw new Error('Invalid knotdo.apiUrl: query strings and fragments are not allowed');
  }
  const isHttps = u.protocol === 'https:';
  const isLoopbackHttp = u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname);
  if (!isHttps && !isLoopbackHttp) {
    throw new Error('Invalid knotdo.apiUrl: must use https:// (http:// is only allowed for localhost, 127.0.0.1, or [::1])');
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}

module.exports = { PRIORITIES, hasPrefix, stripPrefix, addPrefix, filterByPrefix, upsertTasks, removeTasks, findList, parseDue, dueLabel, isOverdue, tree, describe, openCount, fromSelection, escapeMarkdown, parseCodeLocation, parseApiUrl };
