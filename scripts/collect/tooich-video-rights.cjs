#!/usr/bin/env node
// Read public lesson JSON to inspect export rights. Never fetch video/audio or cache denied captions.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Client } = require('./tooich.cjs');
const ROOT = path.resolve(__dirname, '../..');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2) + '\n'); fs.renameSync(file + '.tmp', file);
};
const isMusic = item => item.folder?.slug === 'us-uk-songs' || /\b(?:lyrics?|songs?|karaoke|sing[- ]?along)\b|official\s+(?:music\s+)?video|music\s+video|歌詞/i.test(item.title || '');
function inspectVideo(data, item) {
  if (data.id !== item.id || typeof data.title !== 'string' || !Array.isArray(data.subtitleTracks)) throw Error('Video response sai schema/id');
  const result = { id: item.id, endpoint: '/api/video-lessons/' + encodeURIComponent(item.id), checked_at: new Date().toISOString(),
    responseSha256: hash(JSON.stringify(data)), title: data.title, sourceVisibility: typeof data.sourceVisibility === 'string' ? data.sourceVisibility : null, tracks: [] };
  // Source visibility describes the external video; caption export is governed by the lesson/track flags.
  if (data.visibility !== 'public') return { record: { ...result, status: 'access-blocked', accessReason: 'lesson-not-public' } };
  if (isMusic({ ...item, title: data.title })) return { record: { ...result, status: 'excluded-music' } };
  const allowed = [], ids = new Set();
  for (const track of data.subtitleTracks) {
    if (typeof track.id !== 'string' || !/^[\w-]{1,200}$/.test(track.id) || ids.has(track.id)) throw Error('Track id sai/trùng');
    ids.add(track.id);
    const exported = track.displayAllowed === true && track.downloadAllowed === true;
    result.tracks.push({ id: track.id, language: track.language, cueCount: track.cueCount,
      displayAllowed: track.displayAllowed === true, downloadAllowed: track.downloadAllowed === true });
    if (!exported) continue; // Do not traverse, copy or persist the denied caption text.
    if (!/^[a-zA-Z0-9-]{1,35}$/.test(track.language || '') || !Array.isArray(track.cues) || !track.cues.length
      || track.cues.length !== track.cueCount || track.cues.length > 100000) throw Error('Cue schema/count sai');
    let previous = -1; const cueIds = new Set();
    const cues = track.cues.map(cue => {
      if (typeof cue.id !== 'string' || !/^[\w-]{1,200}$/.test(cue.id) || cueIds.has(cue.id)
        || !Number.isSafeInteger(cue.startMs) || !Number.isSafeInteger(cue.endMs) || cue.startMs < previous
        || cue.startMs < 0 || cue.endMs <= cue.startMs || typeof cue.text !== 'string' || !cue.text.trim() || cue.text.length > 20000) throw Error('Cue không hợp lệ');
      previous = cue.startMs; cueIds.add(cue.id);
      return { id: cue.id, startMs: cue.startMs, endMs: cue.endMs, text: cue.text };
    });
    allowed.push({ id: track.id, language: track.language, cueCount: cues.length, displayAllowed: true, downloadAllowed: true, cues });
  }
  const record = { ...result, status: allowed.length ? 'export-allowed' : data.subtitleTracks.length ? 'download-denied' : 'no-track' };
  if (!allowed.length) return { record };
  return { record, archive: { source: 'https://tooich.com' + result.endpoint, sourceResponseSha256: result.responseSha256,
    scope: 'Only subtitle tracks with displayAllowed=true and downloadAllowed=true; other response fields omitted',
    id: item.id, title: data.title, sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : null, level: data.level || null, tracks: allowed } };
}
function summary(state) {
  const counts = {};
  for (const r of Object.values(state.records)) counts[r.status] = (counts[r.status] || 0) + 1;
  return { catalog: state.total, checked: Object.keys(state.records).length, ...counts, finished: !!state.finished_at, error: state.error || null };
}
async function collectRights({ dir = path.join(ROOT, 'local/tooich'), client = new Client({ dir, interval: 1000 }), limit = Infinity, onProgress = console.log } = {}) {
  const catalog = read(path.join(dir, 'video-catalog.json')).items;
  if (!Array.isArray(catalog) || new Set(catalog.map(x => x.id)).size !== catalog.length
    || catalog.some(x => !/^[\w-]{1,200}$/.test(x.id) || Object.hasOwn(Object.prototype, x.id))) throw Error('Catalog video sai/trùng ID');
  const catalogSha256 = hash(JSON.stringify(catalog)), folder = path.join(dir, 'video'), manifestFile = path.join(folder, 'rights.json');
  const state = fs.existsSync(manifestFile) ? read(manifestFile) : { started_at: new Date().toISOString(), catalogSha256, total: catalog.length, records: {} };
  if (state.catalogSha256 !== catalogSha256) throw Error('Catalog đổi; giữ checkpoint hiện có');
  if (state.schemaVersion !== 2) {
    // v1 conflated source-video visibility with app caption permissions. Re-read only those ambiguous entries.
    for (const [id, record] of Object.entries(state.records)) if (record.status === 'access-blocked' && !record.httpStatus && !record.code && !record.accessReason) delete state.records[id];
    state.schemaVersion = 2; delete state.finished_at;
  }
  state.error = null;
  for (const item of catalog) if (isMusic(item) || isMusic({ ...item, title: state.records[item.id]?.title || '' })) {
    const previous = state.records[item.id];
    if (previous?.archive) {
      if (previous.archive !== 'lessons/' + item.id + '.json') throw Error('Music archive path lệch');
      const target = path.join(folder, previous.archive), archived = read(target);
      if (archived.id !== item.id || hash(JSON.stringify(archived)) !== previous.archiveSha256) throw Error('Music archive đã đổi; cần kiểm tra');
      fs.unlinkSync(target); // Remove only this collector's verified own archive, never user-supplied music.
    }
    state.records[item.id] = { id: item.id, status: 'excluded-music', title: previous?.title || item.title };
  }
  const seedFile = path.join(dir, 'video-rights-check.json');
  const seed = fs.existsSync(seedFile) ? read(seedFile) : null;
  for (const row of seed?.rows || []) {
    if (!Object.hasOwn(state.records, row.id) && catalog.some(x => x.id === row.id) && row.status === 200 && row.exportAllowed === false
      && row.tracks?.length && row.tracks.every(t => t.downloadAllowed === false)) {
      state.records[row.id] = { id: row.id, endpoint: row.endpoint, status: 'download-denied', title: row.title,
        checked_at: seed.checked_at, responseSha256: row.responseSha256, tracks: row.tracks.map(t => ({ id: t.id, language: t.language,
          cueCount: t.cueCount, displayAllowed: t.displayAllowed === true, downloadAllowed: t.downloadAllowed === true })) };
    }
  }
  write(manifestFile, state); onProgress(summary(state));
  let requests = 0;
  for (const item of catalog) {
    if (Object.hasOwn(state.records, item.id) || requests >= limit) continue;
    requests++;
    try {
      await client.get('/api/video-lessons/' + encodeURIComponent(item.id), data => {
        const inspected = new Error('VIDEO_RIGHTS_INSPECTED'); inspected.inspected = inspectVideo(data, item); throw inspected;
      });
      throw Error('Client không thực hiện validator');
    } catch (error) {
      if (error.inspected) {
        const { record, archive } = error.inspected;
        if (archive) {
          const file = 'lessons/' + item.id + '.json'; write(path.join(folder, file), archive);
          record.archive = file; record.archiveSha256 = hash(JSON.stringify(archive));
        }
        state.records[item.id] = record;
      } else if (error.status === 404 || error.code === 'APP_REQUIRED') {
        state.records[item.id] = { id: item.id, status: 'access-blocked', httpStatus: error.status, code: error.code || null };
      } else {
        state.error = { id: item.id, status: error.status || null, message: error.message };
        write(manifestFile, state); onProgress(summary(state)); throw error;
      }
    }
    state.updated_at = new Date().toISOString(); write(manifestFile, state);
    if (requests % 25 === 0) onProgress(summary(state));
  }
  if (Object.keys(state.records).length === catalog.length) state.finished_at = new Date().toISOString();
  write(manifestFile, state); onProgress(summary(state)); return state;
}
function auditRights({ dir = path.join(ROOT, 'local/tooich') } = {}) {
  const catalog = read(path.join(dir, 'video-catalog.json')).items, folder = path.join(dir, 'video');
  const state = read(path.join(folder, 'rights.json'));
  if (state.catalogSha256 !== hash(JSON.stringify(catalog)) || state.total !== catalog.length) throw Error('Rights checkpoint lệch catalog');
  const items = new Map(catalog.map(item => [item.id, item]));
  let exportedTracks = 0;
  const allowedKeys = new Set(['id', 'endpoint', 'checked_at', 'responseSha256', 'title', 'sourceVisibility', 'accessReason', 'tracks', 'status', 'archive', 'archiveSha256', 'httpStatus', 'code']);
  for (const [id, record] of Object.entries(state.records)) {
    const item = items.get(id);
    if (!item || record.id !== id || Object.keys(record).some(key => !allowedKeys.has(key))) throw Error('Rights record ngoài phạm vi');
    if (record.status === 'excluded-music') {
      if (!isMusic({ ...item, title: record.title }) || record.archive) throw Error('Music exclusion không hợp lệ');
      continue;
    }
    if (record.status === 'access-blocked') { if (record.archive) throw Error('Nội dung bị chặn có archive'); continue; }
    if (!['export-allowed', 'download-denied', 'no-track'].includes(record.status) || !/^[a-f0-9]{64}$/.test(record.responseSha256)
      || record.endpoint !== '/api/video-lessons/' + encodeURIComponent(id) || !Array.isArray(record.tracks)) throw Error('Rights metadata không hợp lệ');
    for (const track of record.tracks) if (Object.keys(track).some(k => !['id', 'language', 'cueCount', 'displayAllowed', 'downloadAllowed'].includes(k))) throw Error('Caption text xuất hiện trong rights metadata');
    const permitted = record.tracks.filter(t => t.displayAllowed === true && t.downloadAllowed === true);
    if (record.status !== 'export-allowed') {
      if (permitted.length || record.archive || (record.status === 'download-denied' && !record.tracks.length)
        || (record.status === 'no-track' && record.tracks.length)) throw Error('Trạng thái quyền không khớp');
      if (fs.existsSync(path.join(dir, 'raw', hash(record.endpoint) + '.json'))) throw Error('Raw cache có phụ đề không cho tải');
      continue;
    }
    if (!permitted.length || record.archive !== 'lessons/' + id + '.json') throw Error('Archive path/quyền không hợp lệ');
    const archive = read(path.join(folder, record.archive));
    const archiveKeys = ['source', 'sourceResponseSha256', 'scope', 'id', 'title', 'sourceUrl', 'level', 'tracks'];
    if (Object.keys(archive).some(k => !archiveKeys.includes(k)) || !Array.isArray(archive.tracks)
      || archive.tracks.some(t => Object.keys(t).some(k => !['id', 'language', 'cueCount', 'displayAllowed', 'downloadAllowed', 'cues'].includes(k))
        || !Array.isArray(t.cues) || t.cues.some(c => Object.keys(c).some(k => !['id', 'startMs', 'endMs', 'text'].includes(k))))) throw Error('Archive chứa trường ngoài phạm vi');
    if (record.archiveSha256 !== hash(JSON.stringify(archive)) || archive.sourceResponseSha256 !== record.responseSha256
      || archive.source !== 'https://tooich.com' + record.endpoint || archive.id !== id || archive.title !== record.title) throw Error('Archive video lệch hash/nguồn');
    const inspected = inspectVideo({ id, title: archive.title, visibility: 'public', sourceVisibility: 'public', subtitleTracks: archive.tracks }, item);
    if (inspected.record.status !== 'export-allowed' || JSON.stringify(inspected.record.tracks) !== JSON.stringify(permitted)
      || archive.tracks.some(t => t.displayAllowed !== true || t.downloadAllowed !== true)) throw Error('Archive chứa track ngoài quyền');
    exportedTracks += archive.tracks.length;
  }
  const archives = new Set(Object.values(state.records).filter(r => r.archive).map(r => path.basename(r.archive)));
  const archiveDir = path.join(folder, 'lessons');
  if (fs.existsSync(archiveDir) && fs.readdirSync(archiveDir).some(name => !archives.has(name))) throw Error('File video ngoài checkpoint');
  return { checked_at: new Date().toISOString(), integrity: 'passed', ...summary(state), exportedTracks,
    missing: catalog.length - Object.keys(state.records).length,
    traversalComplete: state.schemaVersion === 2 && !!state.finished_at && !state.error && Object.keys(state.records).length === catalog.length,
    scope: 'Catalog traversal/export permissions only; denied captions and music are not collected' };
}
module.exports = { isMusic, inspectVideo, summary, collectRights, auditRights };
if (require.main === module) {
  const args = process.argv.slice(2), n = args.indexOf('--limit');
  const limit = n >= 0 ? Number(args[n + 1]) : Infinity;
  if (args.includes('--audit')) {
    try { const report = auditRights(); write(path.join(ROOT, 'local/tooich/video/audit.json'), report); console.log(JSON.stringify(report)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  } else if ((!args.includes('--all') && n < 0) || (n >= 0 && (!Number.isInteger(limit) || limit < 1 || limit > 1708))) {
    console.error('Dùng --all hoặc --limit N (1..1708).'); process.exitCode = 1;
  } else collectRights({ limit }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
