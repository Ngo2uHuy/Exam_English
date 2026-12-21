// Test-only harness: launches the built Rust binary with an isolated SQLite database.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const {spawn} = require('node:child_process');
const {DatabaseSync} = require('node:sqlite');

async function startServer() {
  const root = path.resolve(__dirname,'..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'exam-english-integration-'));
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0,'127.0.0.1',resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const dbPath = path.join(dir,'test.sqlite');
  const executable = process.env.EXAM_ENGLISH_BINARY || path.join(root,'target','debug',process.platform === 'win32' ? 'exam_english.exe' : 'exam_english');
  const env = {...process.env,PORT:String(port),DB_PATH:dbPath,CONTENT_DIR:path.join(root,'content'),ANTHROPIC_API_KEY:'',COOKIE_SECURE:'0'};
  // AI is never called by these tests, including machines authenticated by the CLI.
  const child = spawn(executable,[],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let log = '', failed;
  child.stdout.on('data',data => { log += data; });
  child.stderr.on('data',data => { log += data; });
  child.on('error',error => { failed = error; });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (failed) throw failed;
      if (child.exitCode !== null) throw new Error(`Rust server exited ${child.exitCode}: ${log}`);
      try { if ((await fetch(base+'/api/me')).status === 401) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve,100));
    }
    if (!ready) throw new Error(`Rust server did not start: ${log}`);
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA busy_timeout=5000');
    return {base,db,dir,async stop() {
      db.close();
      if (child.exitCode === null) { const stopped = new Promise(resolve => child.once('exit',resolve)); child.kill(); await stopped; }
      fs.rmSync(dir,{recursive:true,force:true});
    }};
  } catch (error) { child.kill(); fs.rmSync(dir,{recursive:true,force:true}); throw error; }
}

function client(base) {
  let cookie = '';
  return {get cookie() { return cookie; },async request(url,method='GET',data,expected=200,headers={}) {
    const response = await fetch(base+'/api'+url,{method,headers:{Cookie:cookie,'X-Exam-Request':'1',...(data === undefined ? {} : {'Content-Type':'application/json'}),...headers},body:data === undefined ? undefined : JSON.stringify(data)});
    const text = await response.text();
    require('node:assert/strict').equal(response.status,expected,`${method} ${url}: ${text.slice(0,1000)}`);
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return text ? JSON.parse(text) : null;
  }};
}
module.exports = {startServer,client};
