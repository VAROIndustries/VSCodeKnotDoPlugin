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
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/;
const ymd = (d) => (typeof d === 'string' && ISO_UTC_RE.test(d) ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10));
let cachedNow, cachedTz, cachedLocalYmd, cachedLocalMidnight;
const localYmd = (ms) => {
  const tz = process.env.TZ;
  if (ms !== cachedNow || tz !== cachedTz) {
    const d = new Date(ms);
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
    cachedNow = ms;
    cachedTz = tz;
    cachedLocalYmd = `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cachedLocalMidnight = Date.UTC(y, m, day);
  }
  return cachedLocalYmd;
};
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
  const due = ymd(dueDate);
  localYmd(now);
  const days = Math.round((Date.parse(due) - cachedLocalMidnight) / DAY);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days < 0) return `${-days}d overdue`;
  if (days < 7) return `in ${days}d`;
  return due;
}

const isOverdue = (t, now = Date.now()) => t.status !== 'done' && !!t.dueDate && ymd(t.dueDate) < localYmd(now);

// Flat API rows -> sorted top-level tasks with .children. Open before done, pinned first, then KnotDo order.
function tree(rows, showCompleted) {
  const sort = (a, b) => (a.status === 'done') - (b.status === 'done') || (b.isPinned === true) - (a.isPinned === true) || (a.position ?? 0) - (b.position ?? 0);
  const nodes = [];
  const byId = new Map();
  for (const t of rows) {
    if (t.status === 'archived' || (!showCompleted && t.status === 'done')) continue;
    const n = { ...t, children: [] };
    nodes.push(n);
    byId.set(n.id, n);
  }
  const roots = [];
  for (const n of nodes) {
    const parent = n.parentId && byId.get(n.parentId);
    (parent ? parent.children : roots).push(n);
  }
  for (const n of nodes) if (n.children.length > 1) n.children.sort(sort);
  return roots.length > 1 ? roots.sort(sort) : roots;
}

function describe(t, now = Date.now(), label = dueLabel(t.dueDate, now)) {
  return [PRIORITY_TAG[t.priority] || '', t.status === 'in_progress' ? 'in progress' : '', label].filter(Boolean).join(' ');
}

// Optional per-workspace title prefix ("MyProject — ") narrows a shared list to this project.
let cachedPrefixRaw, cachedPrefixLower = '';
function startsWith(title, prefix) {
  if (prefix !== cachedPrefixRaw) {
    cachedPrefixRaw = prefix;
    cachedPrefixLower = prefix.toLowerCase();
  }
  return title.length >= prefix.length && title.slice(0, prefix.length).toLowerCase() === cachedPrefixLower;
}
const hasPrefix = (t, prefix) => !prefix || startsWith(t.title, prefix);
const stripPrefix = (title, prefix) => (prefix && startsWith(title, prefix) ? title.slice(prefix.length) : title);
const addPrefix = (title, prefix) => (prefix && !startsWith(title, prefix) ? prefix + title : title);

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

module.exports = { PRIORITIES, hasPrefix, stripPrefix, addPrefix, findList, parseDue, dueLabel, isOverdue, tree, describe, openCount, fromSelection, escapeMarkdown, parseCodeLocation, parseApiUrl };
