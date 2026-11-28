// makefun-diff 1.0.0-compatible line diff, optimized (still output-identical).
// Own implementation: same Myers rule + patch layout; adds line interning (string -> int) and leaner tokenize/output.

export const FORMAT = 'makefun-diff/1';
export const CONTEXT = 3;
const KEEP = '=', DELETE = '-', INSERT = '+';

// manual tokenize: cut after every '\n'; last line w/o '\n' is a line; empty text has no lines; '\r' stays.
function tokenize(text) {
  const lines = [];
  const len = text.length;
  let start = 0;
  for (let i = 0; i < len; i++) {
    if (text.charCodeAt(i) === 10) { lines.push(text.slice(start, i + 1)); start = i + 1; }
  }
  if (start < len) lines.push(text.slice(start));
  return lines;
}

function addToPath(path, kind, oldPosInc) {
  const last = path.lastComponent;
  if (last !== undefined && last.kind === kind) {
    return { oldPos: path.oldPos + oldPosInc, lastComponent: { count: last.count + 1, kind, previousComponent: last.previousComponent } };
  }
  return { oldPos: path.oldPos + oldPosInc, lastComponent: { count: 1, kind, previousComponent: last } };
}

function extractCommon(path, newTokens, oldTokens, diagonal, oldBase, newBase, oldLen, newLen) {
  let oldPos = path.oldPos, newPos = oldPos - diagonal, common = 0;
  while (newPos + 1 < newLen && oldPos + 1 < oldLen && oldTokens[oldBase + oldPos + 1] === newTokens[newBase + newPos + 1]) { newPos++; oldPos++; common++; }
  if (common > 0) path.lastComponent = { count: common, kind: KEEP, previousComponent: path.lastComponent };
  path.oldPos = oldPos;
  return newPos;
}

function editRuns(oldTokens, newTokens, oldStart, oldEnd, newStart, newEnd) {
  const oldLen = oldEnd - oldStart, newLen = newEnd - newStart;
  const runsOf = (lastComponent) => { const runs = []; for (let c = lastComponent; c !== undefined; c = c.previousComponent) runs.push({ kind: c.kind, count: c.count }); return runs.reverse(); };
  const maxEdit = oldLen + newLen, offset = maxEdit + 1;
  const bestPath = new Array(2 * maxEdit + 3);
  bestPath[offset] = { oldPos: -1, lastComponent: undefined };
  let newPos = extractCommon(bestPath[offset], newTokens, oldTokens, 0, oldStart, newStart, oldLen, newLen);
  if (bestPath[offset].oldPos + 1 >= oldLen && newPos + 1 >= newLen) return runsOf(bestPath[offset].lastComponent);
  for (let d = 1; d <= maxEdit; d++) {
    for (let k = -d; k <= d; k += 2) {
      const removePath = bestPath[offset + k - 1], addPath = bestPath[offset + k + 1];
      if (removePath !== undefined) bestPath[offset + k - 1] = undefined;
      const canRemove = removePath !== undefined && removePath.oldPos + 1 < oldLen;
      const canAdd = addPath !== undefined && addPath.oldPos - k < newLen;
      if (!canRemove && !canAdd) { bestPath[offset + k] = undefined; continue; }
      const byDeletion = canRemove ? removePath.oldPos + 1 : -2;
      const byInsertion = canAdd ? addPath.oldPos : -2;
      const path = byDeletion >= byInsertion ? addToPath(removePath, DELETE, 1) : addToPath(addPath, INSERT, 0);
      newPos = extractCommon(path, newTokens, oldTokens, k, oldStart, newStart, oldLen, newLen);
      if (path.oldPos + 1 >= oldLen && newPos + 1 >= newLen) return runsOf(path.lastComponent);
      bestPath[offset + k] = path;
    }
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

function written(op, line) { return line.endsWith('\n') ? op + line : op + line + '\n%\n'; }

export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  const a = tokenize(input.old), b = tokenize(input.new);
  const n = a.length, m = b.length;
  // intern lines -> ints (string equality becomes integer compare). ids per call.
  const ids = new Map(); let nextId = 0;
  const intern = (s) => { let v = ids.get(s); if (v === undefined) { v = nextId++; ids.set(s, v); } return v; };
  const aId = new Int32Array(n), bId = new Int32Array(m);
  for (let i = 0; i < n; i++) aId[i] = intern(a[i]);
  for (let i = 0; i < m; i++) bId[i] = intern(b[i]);
  // common prefix then common suffix of what is left
  let prefix = 0; while (prefix < n && prefix < m && aId[prefix] === bId[prefix]) prefix++;
  let suffix = 0; while (suffix < n - prefix && suffix < m - prefix && aId[n - 1 - suffix] === bId[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(aId, bId, prefix, n - suffix, prefix, m - suffix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  const changes = []; let o = 0, p = 0, deleted = 0, inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes.length ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) { c = { o, p, dels: 0, ins: 0 }; changes.push(c); }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length ? hunks[hunks.length - 1] : undefined;
    const prev = h && h.length ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c); else hunks.push([c]);
  }
  const out = [FORMAT + ' old=' + n + ' new=' + m + ' hunks=' + hunks.length + ' deleted=' + deleted + ' inserted=' + inserted + '\n'];
  for (const h of hunks) {
    const first = h[0], last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after, newEnd = last.p + last.ins + after;
    out.push('@ ' + (oldStart + 1) + ' ' + (oldEnd - oldStart) + ' ' + (newStart + 1) + ' ' + (newEnd - newStart) + '\n');
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}

export function run(input) { return diffPatch(input); }
