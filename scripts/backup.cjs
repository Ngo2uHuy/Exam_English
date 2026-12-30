'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync, backup } = require('node:sqlite');

const root = path.resolve(__dirname, '..');
const archiveName = /^exam-english-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.tar$/;
const retained = 3;

async function main() {
  const destination = process.argv[2];
  if (!destination || !path.isAbsolute(destination)) throw Error('Truyền đường dẫn tuyệt đối đến thư mục sao lưu ngoài project.');
  fs.mkdirSync(destination, { recursive: true });
  const output = fs.realpathSync(destination);
  const relative = path.relative(fs.realpathSync(root), output);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw Error('Thư mục sao lưu phải nằm ngoài project.');
  }

  const stage = fs.mkdtempSync(path.join(output, '.exam-backup-'));
  const database = path.join(stage, 'exam_english.db');
  const archive = path.join(stage, 'snapshot.tar');
  const name = `exam-english-${new Date().toISOString().replace(/[:.]/g, '-')}.tar`;
  try {
    const source = new DatabaseSync(path.resolve(root, process.env.DB_PATH || 'exam_english.db'), { readOnly: true });
    try { await backup(source, database); } finally { source.close(); }

    const copy = new DatabaseSync(database, { readOnly: true });
    try {
      if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('Bản sao SQLite không hợp lệ.');
    } finally { copy.close(); }

    const entries = ['src', 'static', 'migrations', 'scripts', 'tests', 'content', 'data', 'legacy', 'Cargo.toml', 'Cargo.lock'];
    entries.push(...fs.readdirSync(root).filter(name => name.endsWith('.md')));
    for (const optional of ['.git', '.gitignore', '.gitattributes', '.vscode']) {
      if (fs.existsSync(path.join(root, optional))) entries.push(optional);
    }
    execFileSync('tar.exe', ['-cf', archive, '-C', root, ...entries, '-C', stage, 'exam_english.db'], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'],
    });
    const stored = execFileSync('tar.exe', ['-xOf', archive, 'exam_english.db'], { windowsHide: true, maxBuffer: fs.statSync(database).size + 65536 });
    if (!stored.equals(fs.readFileSync(database))) throw Error('SQLite trong archive khác bản đã kiểm tra.');
    fs.renameSync(archive, path.join(output, name));

    const older = fs.readdirSync(output).filter(name => archiveName.test(name)).sort().reverse().slice(retained);
    for (const old of older) {
      const file = path.join(output, old);
      if (fs.lstatSync(file).isFile()) fs.unlinkSync(file);
    }
    console.log(path.join(output, name));
  } finally {
    for (const file of [archive, database, database + '-shm', database + '-wal']) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(stage);
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
