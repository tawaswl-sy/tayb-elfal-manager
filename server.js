'use strict';
const http   = require('http');
const fs     = require('fs');
const path   = require('path');
const url    = require('url');
const crypto = require('crypto');
const zlib   = require('zlib');

// ── Run migration first (JSON → SQLite) ──
require('./migrate.js');

// ── Load DB layer ──
const { Config, Employees, Machinery, ActivityLog } = require('./database.js');

// ════════════════════════════════════════════
// PATHS — support Electron env vars
// ════════════════════════════════════════════
const PORT        = 3000;
const APP_DIR     = process.env.MUNICIPALITY_APP_DIR || __dirname;

// ── Startup diagnostic ──
console.log('[server] APP_DIR:', APP_DIR);
console.log('[server] HTML files exist:');
['setup.html','login.html','dashboard.html'].forEach(f => {
  const fp = require('path').join(APP_DIR, f);
  console.log(' ', f, ':', require('fs').existsSync(fp) ? '✅' : '❌ MISSING');
});
const USER_DATA   = process.env.MUNICIPALITY_USER_DATA || __dirname;
const BASE_DIR    = process.env.MUNICIPALITY_DOCS_DIR
  || path.join(__dirname, '\u0645\u0633\u062a\u0646\u062f\u0627\u062a_\u0627\u0644\u0628\u0644\u062f\u064a\u0629');
const BACKUP_DIR  = process.env.MUNICIPALITY_BACKUP_DIR
  || path.join(__dirname, 'backups');
const MACH_PHOTO_DIR = process.env.MUNICIPALITY_MACH_PHOTOS
  || path.join(__dirname, 'machinery_photos');
const EMP_PHOTO_DIR  = process.env.MUNICIPALITY_EMP_PHOTOS
  || path.join(
       process.env.MUNICIPALITY_USER_DATA || __dirname,
       'employee_photos'
     );

const BLOCKED_EXT = new Set(['.exe','.bat','.cmd','.sh','.ps1','.vbs','.msi','.dll','.scr','.com','.pif','.hta','.php','.asp','.py','.rb','.pl']);
const DEFAULTS    = ['\u0627\u0644\u0635\u0627\u062f\u0631','\u0627\u0644\u0648\u0627\u0631\u062f','\u0627\u0644\u062a\u0639\u0627\u0645\u064a\u0645','\u0627\u0644\u0623\u0631\u0634\u064a\u0641','\u0627\u0644\u0642\u0631\u0627\u0631\u0627\u062a','\u0627\u0644\u0645\u0634\u0627\u0631\u064a\u0639','\u0627\u0644\u0639\u0642\u0648\u062f'];

// Bootstrap dirs — always ensure all folders exist
if(!fs.existsSync(BASE_DIR)) fs.mkdirSync(BASE_DIR,{recursive:true});
// Always create default subfolders (first run or missing)
DEFAULTS.forEach(f=>{
  const dir=path.join(BASE_DIR,f);
  if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true});
});
// Numbering file
const numFile=path.join(BASE_DIR,'.numbering.json');
if(!fs.existsSync(numFile)) fs.writeFileSync(numFile,JSON.stringify({outgoing:0,incoming:0}));
// Other dirs
[BACKUP_DIR, MACH_PHOTO_DIR, EMP_PHOTO_DIR].forEach(d=>{if(!fs.existsSync(d))fs.mkdirSync(d,{recursive:true});});
console.log('[server] BASE_DIR:', BASE_DIR);
console.log('[server] Folders:', DEFAULTS.map(f=>f+':'+fs.existsSync(path.join(BASE_DIR,f))).join(', '));

// ════════════════════════════════════════════
// CONFIG (uses SQLite via database.js)
// ════════════════════════════════════════════
function loadConfig(){
  const all = Config.all();
  // Ensure sessions is object
  if(!all.sessions||typeof all.sessions!=='object') all.sessions={};
  return all;
}
function saveConfig(cfg){
  // Save each key individually
  Object.entries(cfg).forEach(([k,v])=>Config.set(k,v));
}
function isSetupDone(){return!!Config.get('setupDone');}

// ════════════════════════════════════════════
// ACTIVITY LOG (SQLite)
// ════════════════════════════════════════════
function addLog(action,detail,user){ActivityLog.add(action,detail,user);}
function getLogs(limit,action){return ActivityLog.get(limit,action||'');}

// ════════════════════════════════════════════
// AUTH
// ════════════════════════════════════════════
function hashPass(p){return crypto.createHash('sha256').update(p).digest('hex');}
function genToken(){return crypto.randomBytes(32).toString('hex');}
function getToken(req){const m=(req.headers.cookie||'').match(/session=([a-f0-9]{64})/);return m?m[1]:null;}
function getUser(req){
  const t=getToken(req); if(!t) return null;
  const sessions=Config.get('sessions')||{};
  return sessions[t]?sessions[t].user:'';
}
function isAuth(req){
  const t=getToken(req); if(!t) return false;
  const sessions=Config.get('sessions')||{};
  return!!sessions[t];
}
function setCookie(res,token){res.setHeader('Set-Cookie',`session=${token}; Path=/; HttpOnly; SameSite=Strict`);}
function clearCookie(res){res.setHeader('Set-Cookie','session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT');}

// ════════════════════════════════════════════
// UTILITIES
// ════════════════════════════════════════════
function mimeType(ext){return({'.pdf':'application/pdf','.doc':'application/msword','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','.xls':'application/vnd.ms-excel','.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.txt':'text/plain;charset=utf-8','.csv':'text/csv','.mp4':'video/mp4','.mp3':'audio/mpeg','.zip':'application/zip'})[ext.toLowerCase()]||'application/octet-stream';}
function isPreviewable(ext){return['.pdf','.png','.jpg','.jpeg','.gif','.webp','.txt','.mp4','.mp3','.docx','.xlsx'].includes(ext.toLowerCase());}
function safeJoin(base,target){const r=path.resolve(base,decodeURIComponent(target));return r.startsWith(path.resolve(base))?r:null;}
function sendJSON(res,data){res.writeHead(200,{'Content-Type':'application/json;charset=utf-8'});res.end(JSON.stringify(data));}
function redir(res,loc){res.writeHead(302,{Location:loc});res.end();}
function readBody(req){return new Promise(r=>{const c=[];req.on('data',d=>c.push(d));req.on('end',()=>r(Buffer.concat(c)));});}
function serveFile(res,fp){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(fs.readFileSync(fp));}
function fmtSz(b){return b<1024?b+'B':b<1048576?(b/1024).toFixed(1)+'KB':(b/1048576).toFixed(1)+'MB';}

// ── File system functions ──
function getTree(dir,rel){rel=rel||'';if(!fs.existsSync(dir))return[];return fs.readdirSync(dir).filter(i=>!i.startsWith('.')).reduce((acc,item)=>{const fp=path.join(dir,item),rp=rel?rel+'/'+item:item,st=fs.statSync(fp);if(st.isDirectory())acc.push({name:item,path:rp,children:getTree(fp,rp),modified:st.mtime});return acc;},[]);}
function getBrowse(dir){if(!fs.existsSync(dir))return{folders:[],files:[]};const folders=[],files=[];fs.readdirSync(dir).filter(i=>!i.startsWith('.')).forEach(item=>{const fp=path.join(dir,item),st=fs.statSync(fp);st.isDirectory()?folders.push({name:item,modified:st.mtime}):files.push({name:item,modified:st.mtime,size:st.size,ext:path.extname(item).toLowerCase(),previewable:isPreviewable(path.extname(item))});});return{folders,files};}
function doSearch(dir,q,dateStr,rel){rel=rel||'';if(!fs.existsSync(dir))return[];const res=[];fs.readdirSync(dir).filter(i=>!i.startsWith('.')).forEach(item=>{const fp=path.join(dir,item),rp=rel?rel+'/'+item:item,st=fs.statSync(fp);if(st.isDirectory()){res.push(...doSearch(fp,q,dateStr,rp));return;}const nm=!q||item.toLowerCase().includes(q.toLowerCase());let dm=true;if(dateStr){const fd=new Date(st.mtime);dm=`${fd.getFullYear()}-${String(fd.getMonth()+1).padStart(2,'0')}-${String(fd.getDate()).padStart(2,'0')}`===dateStr;}if(nm&&dm)res.push({name:item,path:rp,folder:rel,modified:st.mtime,size:st.size,ext:path.extname(item).toLowerCase(),previewable:isPreviewable(path.extname(item))});});return res;}
function getStats(){
  const stats={folders:[],totalFiles:0,recentFiles:[],todayCount:0,totalSize:0};
  const today=new Date();today.setHours(0,0,0,0);
  const allFiles=[];
  if(!fs.existsSync(BASE_DIR))return stats;
  function walk(dir,rel){fs.readdirSync(dir).filter(i=>!i.startsWith('.')).forEach(item=>{const fp=path.join(dir,item),rp=rel?rel+'/'+item:item,st=fs.statSync(fp);if(st.isDirectory())walk(fp,rp);else allFiles.push({name:item,path:rp,folder:rel.split('/')[0]||'\u0627\u0644\u062c\u0630\u0631',modified:st.mtime,size:st.size,ext:path.extname(item).toLowerCase(),previewable:isPreviewable(path.extname(item))});});}
  DEFAULTS.forEach(f=>{const dir=path.join(BASE_DIR,f);let count=0,size=0;function cnt(d){if(!fs.existsSync(d))return;fs.readdirSync(d).filter(i=>!i.startsWith('.')).forEach(i=>{const fp=path.join(d,i),st=fs.statSync(fp);st.isDirectory()?cnt(fp):(count++,size+=st.size);});}cnt(dir);stats.folders.push({name:f,count,size});});
  walk(BASE_DIR,'');
  stats.totalFiles=allFiles.length;stats.totalSize=allFiles.reduce((s,f)=>s+f.size,0);
  stats.todayCount=allFiles.filter(f=>new Date(f.modified)>=today).length;
  stats.recentFiles=allFiles.sort((a,b)=>new Date(b.modified)-new Date(a.modified)).slice(0,10);
  return stats;
}
function nextNum(type){const p=path.join(BASE_DIR,'.numbering.json');let n={outgoing:0,incoming:0};try{n=JSON.parse(fs.readFileSync(p,'utf8'));}catch(e){}type==='outgoing'?n.outgoing++:n.incoming++;fs.writeFileSync(p,JSON.stringify(n));return type==='outgoing'?n.outgoing:n.incoming;}

// ── Multipart ──
function bufFind(buf,pat,from){from=from||0;outer:for(let i=from;i<=buf.length-pat.length;i++){for(let j=0;j<pat.length;j++)if(buf[i+j]!==pat[j])continue outer;return i;}return -1;}
function parseMultipart(buf,boundary){const sep=Buffer.from('--'+boundary),CRLF4=Buffer.from('\r\n\r\n'),files=[];let pos=0;while(pos<buf.length){const bPos=bufFind(buf,sep,pos);if(bPos===-1)break;pos=bPos+sep.length;if(buf[pos]===45&&buf[pos+1]===45)break;if(buf[pos]===13)pos+=2;const hEnd=bufFind(buf,CRLF4,pos);if(hEnd===-1)break;const header=buf.slice(pos,hEnd).toString('utf8');pos=hEnd+4;const nextB=bufFind(buf,sep,pos);const data=buf.slice(pos,nextB===-1?buf.length:nextB-2);pos=nextB===-1?buf.length:nextB;const nameM=header.match(/name="([^"]+)"/);const fileM=header.match(/filename\*=UTF-8''([^\r\n;]+)/i)||header.match(/filename="([^"]+)"/i);if(nameM&&fileM){let fn=fileM[1].trim().replace(/"/g,'');try{fn=decodeURIComponent(fn);}catch(e){}files.push({name:fn,data});}}return files;}

// ── ZIP Backup ──
function wu32(n){const b=Buffer.alloc(4);b.writeUInt32LE(n>>>0,0);return b;}
function wu16(n){const b=Buffer.alloc(2);b.writeUInt16LE(n&0xFFFF,0);return b;}
function crc32(buf){let c=0xFFFFFFFF;const t=[];for(let i=0;i<256;i++){let x=i;for(let j=0;j<8;j++)x=(x&1)?(0xEDB88320^(x>>>1)):(x>>>1);t[i]=x;}for(let i=0;i<buf.length;i++)c=t[(c^buf[i])&0xFF]^(c>>>8);return(c^0xFFFFFFFF)>>>0;}
function dosdt(){const d=new Date();return{date:((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate(),time:(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1)};}
async function createZipBackup(targetPath){
  return new Promise((resolve,reject)=>{
    const entries=[];
    function collect(dir,base){if(!fs.existsSync(dir))return;fs.readdirSync(dir).forEach(item=>{const fp=path.join(dir,item),rp=base?base+'/'+item:item,st=fs.statSync(fp);if(st.isDirectory())collect(fp,rp);else entries.push({abs:fp,zip:rp});});}
    collect(BASE_DIR,'\u0645\u0633\u062a\u0646\u062f\u0627\u062a_\u0627\u0644\u0628\u0644\u062f\u064a\u0629');
    // Export DB as JSON for portability
    const dbExport={
      config:Config.all(),
      employees:Employees.all(),
      machinery:Machinery.all(),
      log:getLogs(200)
    };
    delete dbExport.config.sessions;
    entries.push({abs:null,buf:Buffer.from(JSON.stringify(dbExport,null,2),'utf8'),zip:'database_export.json'});
    // Also include SQLite DB file
    const dbPath = require('./database.js').DB_PATH;
    if(fs.existsSync(dbPath)) entries.push({abs:dbPath,zip:'municipality.db'});

    const parts=[],cds=[];let offset=0,i=0;
    function next(){
      if(i>=entries.length)return done();
      const e=entries[i++];
      const raw=e.buf||fs.readFileSync(e.abs);
      const crc=crc32(raw);const comp=zlib.deflateRawSync(raw,{level:6});
      const use=comp.length<raw.length;const fd=use?comp:raw;const method=use?8:0;
      const fnb=Buffer.from(e.zip,'utf8');const dt=dosdt();
      const lh=Buffer.concat([Buffer.from([0x50,0x4B,0x03,0x04]),wu16(20),wu16(0x800),wu16(method),wu16(dt.time),wu16(dt.date),wu32(crc),wu32(fd.length),wu32(raw.length),wu16(fnb.length),wu16(0),fnb,fd]);
      const cd=Buffer.concat([Buffer.from([0x50,0x4B,0x01,0x02]),wu16(20),wu16(20),wu16(0x800),wu16(method),wu16(dt.time),wu16(dt.date),wu32(crc),wu32(fd.length),wu32(raw.length),wu16(fnb.length),wu16(0),wu16(0),wu16(0),wu16(0),wu32(0),wu32(offset),fnb]);
      offset+=lh.length;parts.push(lh);cds.push(cd);setImmediate(next);
    }
    function done(){
      const cdb=Buffer.concat(cds);
      const eocd=Buffer.concat([Buffer.from([0x50,0x4B,0x05,0x06]),wu16(0),wu16(0),wu16(entries.length),wu16(entries.length),wu32(cdb.length),wu32(offset),wu16(0)]);
      fs.writeFile(targetPath,Buffer.concat([...parts,cdb,eocd]),err=>err?reject(err):resolve(offset+cdb.length+22));
    }
    next();
  });
}

// ════════════════════════════════════════════
// HTTP SERVER
// ════════════════════════════════════════════
http.createServer(async(req,res)=>{
  const parsed=url.parse(req.url,true);
  const pn=parsed.pathname;

  // ── STATIC ASSETS (public) ──
  for(const f of ['logo.png','icon.png','icon.ico']){
    if(pn===('/'+f)){
      // Try app dir first, then __dirname
      const fp=path.join(APP_DIR,f);
      const fp2=path.join(__dirname,f);
      const target=fs.existsSync(fp)?fp:fs.existsSync(fp2)?fp2:null;
      if(!target){res.writeHead(404);res.end();return;}
      const ext=path.extname(f);
      const ct={'.png':'image/png','.ico':'image/x-icon'}[ext]||'image/png';
      res.writeHead(200,{'Content-Type':ct,'Cache-Control':'public,max-age=3600'});
      fs.createReadStream(target).pipe(res);return;
    }
  }

  // ── PREVIEW LIBS (mammoth, xlsx) ──
  if(pn==='/lib/mammoth.browser.min.js'||pn==='/lib/xlsx.full.min.js'){
    const fname=pn.split('/').pop();
    const libPath=path.join(APP_DIR,'lib',fname);
    const libPath2=path.join(__dirname,'lib',fname);
    const target=fs.existsSync(libPath)?libPath:fs.existsSync(libPath2)?libPath2:null;
    if(!target){res.writeHead(404);res.end(`// ${fname} not found`);return;}
    res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'public,max-age=86400'});
    fs.createReadStream(target).pipe(res);return;
  }

  // ── SETUP ──
  if(pn==='/setup'&&req.method==='GET'){serveFile(res,path.join(APP_DIR,'setup.html'));return;}
  if(pn==='/api/setup'&&req.method==='POST'){
    const d=JSON.parse(await readBody(req));
    if(!d.username||!d.password||!d.municipality){res.writeHead(400);res.end(JSON.stringify({ok:false,msg:'\u0628\u064a\u0627\u0646\u0627\u062a \u0646\u0627\u0642\u0635\u0629'}));return;}
    Config.set('setupDone',true);Config.set('municipality',d.municipality);Config.set('governorate',d.governorate||'\u062f\u064a\u0631 \u0627\u0644\u0632\u0648\u0631');Config.set('managerName',d.managerName||'');Config.set('username',d.username);Config.set('password',hashPass(d.password));Config.set('maxFileMB',parseInt(d.maxFileMB)||50);Config.set('sessions',{});
    addLog('setup',`\u062a\u0645 \u0627\u0644\u0625\u0639\u062f\u0627\u062f \u2014 ${d.municipality}`,d.username);
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true}));return;
  }

  // ── LOGIN/LOGOUT ──
  if(pn==='/login'&&req.method==='GET'){
    if(!isSetupDone()){redir(res,'/setup');return;}
    const err=parsed.query.err?'<div class="err-box"><span>\u26a0</span> \u0628\u064a\u0627\u0646\u0627\u062a \u0627\u0644\u062f\u062e\u0648\u0644 \u063a\u064a\u0631 \u0635\u062d\u064a\u062d\u0629</div>':'';
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
    res.end(fs.readFileSync(path.join(APP_DIR,'login.html'),'utf8').replace('{{ERROR}}',err));return;
  }
  if(pn==='/login'&&req.method==='POST'){
    const body=(await readBody(req)).toString();const params=new URLSearchParams(body);
    const uname=params.get('username'),upass=params.get('password');
    const storedPass=Config.get('password')||hashPass('admin123');
    const storedUser=Config.get('username')||'admin';
    if(uname===storedUser&&hashPass(upass)===storedPass){
      const token=genToken();
      const sessions=Config.get('sessions')||{};
      sessions[token]={ts:Date.now(),user:uname};
      Config.set('sessions',sessions);
      setCookie(res,token);
      addLog('login','\u062a\u0633\u062c\u064a\u0644 \u062f\u062e\u0648\u0644',uname);
      redir(res,'/');
    }else{
      addLog('login',`\u0645\u062d\u0627\u0648\u0644\u0629 \u062f\u062e\u0648\u0644 \u0641\u0627\u0634\u0644\u0629 \u2014 ${uname}`,'\u063a\u064a\u0631 \u0645\u0639\u0631\u0648\u0641');
      redir(res,'/login?err=1');
    }
    return;
  }
  if(pn==='/logout'){
    const t=getToken(req);
    if(t){const sessions=Config.get('sessions')||{};const u=sessions[t]?.user;delete sessions[t];Config.set('sessions',sessions);addLog('logout','\u062a\u0633\u062c\u064a\u0644 \u062e\u0631\u0648\u062c',u);}
    clearCookie(res);redir(res,'/login');return;
  }

  if(!isSetupDone()){redir(res,'/setup');return;}
  if(!isAuth(req)){redir(res,'/login');return;}
  const CU=getUser(req);

  // ── PAGES ──
  if(pn==='/'||pn==='/dashboard'){serveFile(res,path.join(APP_DIR,'dashboard.html'));return;}
  if(pn==='/employees'){serveFile(res,path.join(APP_DIR,'employees.html'));return;}
  if(pn==='/activity'){serveFile(res,path.join(APP_DIR,'activity.html'));return;}
  if(pn==='/machinery'){serveFile(res,path.join(APP_DIR,'machinery.html'));return;}

  // ── FILE APIs ──
  if(pn==='/api/tree'){sendJSON(res,getTree(BASE_DIR));return;}
  if(pn==='/api/stats'){sendJSON(res,getStats());return;}
  if(pn==='/api/config'){sendJSON(res,{municipality:Config.get('municipality'),governorate:Config.get('governorate'),managerName:Config.get('managerName'),maxFileMB:Config.get('maxFileMB')||50});return;}
  if(pn==='/api/browse'){const fp=parsed.query.path||'';const dir=fp?safeJoin(BASE_DIR,fp):BASE_DIR;if(!dir){res.writeHead(400);res.end();return;}sendJSON(res,getBrowse(dir));return;}
  if(pn==='/api/search'){sendJSON(res,doSearch(BASE_DIR,parsed.query.q||'',parsed.query.date||''));return;}
  if(pn==='/api/file'){const full=safeJoin(BASE_DIR,parsed.query.path||'');if(!full||!fs.existsSync(full)||fs.statSync(full).isDirectory()){res.writeHead(404);res.end();return;}const ext=path.extname(full).toLowerCase();const inline=isPreviewable(ext);res.writeHead(200,{'Content-Type':mimeType(ext),'Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`});fs.createReadStream(full).pipe(res);return;}
  if(pn==='/api/mkdir'&&req.method==='POST'){const{parent,name}=JSON.parse(await readBody(req));const dir=parent?safeJoin(BASE_DIR,parent):BASE_DIR;if(!dir){res.writeHead(400);res.end();return;}fs.mkdirSync(path.join(dir,name),{recursive:true});addLog('mkdir',`\u0625\u0646\u0634\u0627\u0621 \u0645\u062c\u0644\u062f: ${parent?parent+'/':''}${name}`,CU);sendJSON(res,{ok:true});return;}
  if(pn==='/api/rename'&&req.method==='POST'){const{path:oldRel,newName}=JSON.parse(await readBody(req));const oldFull=safeJoin(BASE_DIR,oldRel);if(!oldFull||!fs.existsSync(oldFull)){res.writeHead(404);res.end();return;}const newFull=path.join(path.dirname(oldFull),newName);if(!newFull.startsWith(path.resolve(BASE_DIR))){res.writeHead(400);res.end();return;}if(!fs.statSync(oldFull).isDirectory()&&BLOCKED_EXT.has(path.extname(newName).toLowerCase())){res.writeHead(400);res.end(JSON.stringify({ok:false,msg:'\u0627\u0645\u062a\u062f\u0627\u062f \u063a\u064a\u0631 \u0645\u0633\u0645\u0648\u062d'}));return;}if(fs.existsSync(newFull)){res.writeHead(409);res.end(JSON.stringify({ok:false,msg:'\u0627\u0644\u0627\u0633\u0645 \u0645\u0648\u062c\u0648\u062f'}));return;}fs.renameSync(oldFull,newFull);addLog('rename',`\u0625\u0639\u0627\u062f\u0629 \u062a\u0633\u0645\u064a\u0629: ${path.basename(oldRel)} \u2192 ${newName}`,CU);sendJSON(res,{ok:true});return;}
  if(pn==='/api/upload'&&req.method==='POST'){
    const folder=parsed.query.path||'',autoNum=parsed.query.autoNum||'';
    const dir=folder?safeJoin(BASE_DIR,folder):BASE_DIR;if(!dir){res.writeHead(400);res.end('Invalid path');return;}
    const maxB=(Config.get('maxFileMB')||50)*1024*1024;
    const cl=parseInt(req.headers['content-length']||'0');
    if(cl>maxB*1.1){res.writeHead(413);res.end(JSON.stringify({ok:false,msg:`\u062d\u062c\u0645 \u0627\u0644\u0645\u0644\u0641 \u064a\u062a\u062c\u0627\u0648\u0632 \u0627\u0644\u062d\u062f (${Config.get('maxFileMB')||50} MB)`}));return;}
    const ct=req.headers['content-type']||'',bm=ct.match(/boundary=([^\s;]+)/);if(!bm){res.writeHead(400);res.end('No boundary');return;}
    const buf=await readBody(req);const files=parseMultipart(buf,bm[1]);const saved=[],errors=[];
    for(const f of files){const ext=path.extname(f.name).toLowerCase();if(BLOCKED_EXT.has(ext)){errors.push(`${f.name}: \u0627\u0645\u062a\u062f\u0627\u062f \u063a\u064a\u0631 \u0645\u0633\u0645\u0648\u062d`);continue;}if(f.data.length>maxB){errors.push(`${f.name}: \u062d\u062c\u0645 \u0643\u0628\u064a\u0631`);continue;}let fn=f.name;if(autoNum){const num=nextNum(autoNum),yr=new Date().getFullYear(),e2=path.extname(fn),b2=path.basename(fn,e2);fn=`${autoNum==='outgoing'?'\u0635':'\u0648'}-${yr}-${String(num).padStart(4,'0')}_${b2}${e2}`;}fs.writeFileSync(path.join(dir,fn),f.data);saved.push(fn);addLog('upload',`\u0631\u0641\u0639: ${folder?folder+'/':''}${fn} (${fmtSz(f.data.length)})`,CU);}
    sendJSON(res,{ok:true,files:saved,errors});return;
  }
  if(pn==='/api/delete'&&req.method==='POST'){const{path:fp}=JSON.parse(await readBody(req));const full=safeJoin(BASE_DIR,fp);if(!full||!fs.existsSync(full)){res.writeHead(404);res.end();return;}const isDir=fs.statSync(full).isDirectory();isDir?fs.rmSync(full,{recursive:true}):fs.unlinkSync(full);addLog('delete',`\u062d\u0630\u0641 ${isDir?'\u0645\u062c\u0644\u062f':'\u0645\u0644\u0641'}: ${fp}`,CU);sendJSON(res,{ok:true});return;}

  // ── ACTIVITY ──
  if(pn==='/api/activity'){const limit=parseInt(parsed.query.limit||'200');const action=parsed.query.action||'';sendJSON(res,getLogs(limit,action));return;}
  if(pn==='/api/activity/clear'&&req.method==='POST'){ActivityLog.clear();addLog('settings','\u0645\u0633\u062d \u0633\u062c\u0644 \u0627\u0644\u0646\u0634\u0627\u0637',CU);sendJSON(res,{ok:true});return;}

  // ── BACKUP ──
  if(pn==='/api/backup'&&req.method==='POST'){
    const ts=new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
    const bkName=`backup_${ts}.zip`;const bkPath=path.join(BACKUP_DIR,bkName);
    try{const size=await createZipBackup(bkPath);addLog('backup',`\u0646\u0633\u062e\u0629: ${bkName} (${fmtSz(size)})`,CU);sendJSON(res,{ok:true,filename:bkName,size});}
    catch(e){res.writeHead(500);res.end(JSON.stringify({ok:false,msg:e.message}));}
    return;
  }
  if(pn==='/api/backup/download'){const fname=parsed.query.file;if(!fname||fname.includes('/')||fname.includes('\\')){res.writeHead(400);res.end();return;}const bkPath=path.join(BACKUP_DIR,fname);if(!fs.existsSync(bkPath)){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(fname)}`});fs.createReadStream(bkPath).pipe(res);return;}
  if(pn==='/api/backup/list'){if(!fs.existsSync(BACKUP_DIR)){sendJSON(res,[]);return;}const list=fs.readdirSync(BACKUP_DIR).filter(f=>f.endsWith('.zip')).map(f=>{const st=fs.statSync(path.join(BACKUP_DIR,f));return{name:f,size:st.size,date:st.mtime};}).sort((a,b)=>new Date(b.date)-new Date(a.date));sendJSON(res,list);return;}
  if(pn==='/api/backup/delete'&&req.method==='POST'){const{file}=JSON.parse(await readBody(req));if(!file||file.includes('/')||file.includes('\\')){res.writeHead(400);res.end();return;}const bkPath=path.join(BACKUP_DIR,file);if(fs.existsSync(bkPath))fs.unlinkSync(bkPath);addLog('settings',`\u062d\u0630\u0641 \u0646\u0633\u062e\u0629: ${file}`,CU);sendJSON(res,{ok:true});return;}
  // ── UPLOAD backup from local file ──
  if(pn==='/api/backup/upload'&&req.method==='POST'){
    const ct2=req.headers['content-type']||'',bm2=ct2.match(/boundary=([^\s;]+)/);
    if(!bm2){res.writeHead(400);res.end();return;}
    const buf2=await readBody(req);
    const files2=parseMultipart(buf2,bm2[1]);
    if(!files2.length){res.writeHead(400);res.end(JSON.stringify({ok:false,msg:'لم يتم اختيار ملف'}));return;}
    const f2=files2[0];
    if(!f2.name.endsWith('.zip')){res.writeHead(400);res.end(JSON.stringify({ok:false,msg:'يجب أن يكون الملف بصيغة ZIP'}));return;}
    if(f2.data.length>200*1024*1024){res.writeHead(413);res.end(JSON.stringify({ok:false,msg:'الملف أكبر من 200MB'}));return;}
    // Save to backups folder
    const safeName='uploaded_'+new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)+'_'+f2.name.replace(/[^a-zA-Z0-9._-]/g,'_');
    const destPath=path.join(BACKUP_DIR,safeName);
    fs.writeFileSync(destPath,f2.data);
    addLog('backup',`رفع نسخة: ${safeName} (${fmtSz(f2.data.length)})`,CU);
    sendJSON(res,{ok:true,filename:safeName,size:f2.data.length});return;
  }

  if(pn==='/api/backup/restore'&&req.method==='POST'){
    const{file}=JSON.parse(await readBody(req));
    if(!file||file.includes('/')||file.includes('\\')){res.writeHead(400);res.end();return;}
    const bkPath=path.join(BACKUP_DIR,file);
    if(!fs.existsSync(bkPath)){res.writeHead(404);res.end(JSON.stringify({ok:false,msg:'\u0627\u0644\u0646\u0633\u062e\u0629 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f\u0629'}));return;}
    try{
      const zipBuf=fs.readFileSync(bkPath);
      function wu16r(b,o){return b[o]|(b[o+1]<<8);}function wu32r(b,o){return(b[o]|(b[o+1]<<8)|(b[o+2]<<16)|(b[o+3]<<24))>>>0;}
      let eocdPos=-1;
      for(let i=zipBuf.length-22;i>=0;i--){if(zipBuf[i]===0x50&&zipBuf[i+1]===0x4B&&zipBuf[i+2]===0x05&&zipBuf[i+3]===0x06){eocdPos=i;break;}}
      if(eocdPos<0){res.writeHead(500);res.end(JSON.stringify({ok:false,msg:'ZIP \u062a\u0627\u0644\u0641'}));return;}
      const cdOff=wu32r(zipBuf,eocdPos+16);const numEntries=wu16r(zipBuf,eocdPos+8);
      let restored=0,pos2=cdOff;
      for(let e=0;e<numEntries;e++){
        if(wu32r(zipBuf,pos2)!==0x02014B50)break;
        const method=wu16r(zipBuf,pos2+10);const compSize=wu32r(zipBuf,pos2+20);const uncompSize=wu32r(zipBuf,pos2+24);
        const fnLen=wu16r(zipBuf,pos2+28);const extraLen=wu16r(zipBuf,pos2+30);const commentLen=wu16r(zipBuf,pos2+32);const lfhOff=wu32r(zipBuf,pos2+42);
        const fname2=zipBuf.slice(pos2+46,pos2+46+fnLen).toString('utf8');
        pos2+=46+fnLen+extraLen+commentLen;
        if(fname2==='config_backup.json'||fname2==='municipality.db')continue;
        const lfhExtraLen=wu16r(zipBuf,lfhOff+28);const lfhFnLen=wu16r(zipBuf,lfhOff+26);
        const dataStart=lfhOff+30+lfhFnLen+lfhExtraLen;
        const compData=zipBuf.slice(dataStart,dataStart+compSize);
        let rawData;try{rawData=method===8?zlib.inflateRawSync(compData):compData;}catch(e2){continue;}
        // Handle database_export.json — restore DB records
        if(fname2==='database_export.json'){
          try{
            const exp=JSON.parse(rawData.toString('utf8'));
            if(exp.employees)exp.employees.forEach(emp=>Employees.upsert(emp));
            if(exp.machinery)exp.machinery.forEach(m=>{const{repairs,...md}=m;Machinery.upsert(md);(repairs||[]).forEach(r=>Machinery.addRepair(m.id,r));});
            restored++;
          }catch(e3){}
          continue;
        }
        let targetPath;
        if(fname2.startsWith('\u0645\u0633\u062a\u0646\u062f\u0627\u062a_\u0627\u0644\u0628\u0644\u062f\u064a\u0629/')){targetPath=path.join(BASE_DIR,fname2.slice('\u0645\u0633\u062a\u0646\u062f\u0627\u062a_\u0627\u0644\u0628\u0644\u062f\u064a\u0629/'.length));}
        else continue;
        try{const dir2=path.dirname(targetPath);if(!fs.existsSync(dir2))fs.mkdirSync(dir2,{recursive:true});fs.writeFileSync(targetPath,rawData);restored++;}catch(e4){}
      }
      addLog('backup',`\u0627\u0633\u062a\u0639\u0627\u062f\u0629 \u0646\u0633\u062e\u0629: ${file} (${restored} \u0645\u0644\u0641)`,CU);
      sendJSON(res,{ok:true,restored});
    }catch(e5){res.writeHead(500);res.end(JSON.stringify({ok:false,msg:e5.message}));}
    return;
  }

  // ── SETTINGS ──
  if(pn==='/api/change-credentials'&&req.method==='POST'){
    const{username,oldPassword,newPassword}=JSON.parse(await readBody(req));
    if(hashPass(oldPassword)!==Config.get('password')){res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:false,msg:'\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063a\u064a\u0631 \u0635\u062d\u064a\u062d\u0629'}));return;}
    if(username)Config.set('username',username);if(newPassword)Config.set('password',hashPass(newPassword));Config.set('sessions',{});
    addLog('settings','\u062a\u063a\u064a\u064a\u0631 \u0628\u064a\u0627\u0646\u0627\u062a \u0627\u0644\u062f\u062e\u0648\u0644',CU);clearCookie(res);sendJSON(res,{ok:true});return;
  }
  if(pn==='/api/update-settings'&&req.method==='POST'){
    const d=JSON.parse(await readBody(req));
    if(d.municipality)Config.set('municipality',d.municipality);if(d.governorate)Config.set('governorate',d.governorate);if(d.managerName)Config.set('managerName',d.managerName);if(d.maxFileMB)Config.set('maxFileMB',parseInt(d.maxFileMB));
    addLog('settings','\u062a\u062d\u062f\u064a\u062b \u0625\u0639\u062f\u0627\u062f\u0627\u062a',CU);sendJSON(res,{ok:true});return;
  }

  // ── EMPLOYEES (SQLite) ──
  if(pn==='/api/employees'&&req.method==='GET'){sendJSON(res,Employees.all());return;}
  if(pn==='/api/employees'&&req.method==='POST'){
    const emp=JSON.parse(await readBody(req));
    const isNew=!emp.id;
    const saved=Employees.upsert(emp);
    addLog(isNew?'emp_add':'emp_edit',`${isNew?'\u0625\u0636\u0627\u0641\u0629':'\u062a\u0639\u062f\u064a\u0644'} \u0645\u0648\u0638\u0641: ${emp.firstName||''} ${emp.lastName||''}`,CU);
    sendJSON(res,{ok:true,emp:saved});return;
  }
  if(pn==='/api/employees/delete'&&req.method==='POST'){
    const{id}=JSON.parse(await readBody(req));
    const emp=Employees.get(id);
    Employees.delete(id);
    addLog('emp_delete',`\u062d\u0630\u0641 \u0645\u0648\u0638\u0641: ${emp?emp.firstName+' '+emp.lastName:''}`,CU);
    sendJSON(res,{ok:true});return;
  }

  // ── MACHINERY (SQLite) ──
  if(pn==='/api/machinery'&&req.method==='GET'){sendJSON(res,Machinery.all());return;}
  if(pn==='/api/machinery'&&req.method==='POST'){
    const d=JSON.parse(await readBody(req));const isNew=!d.id;const saved=Machinery.upsert(d);
    addLog(isNew?'mach_add':'mach_edit',`${isNew?'\u0625\u0636\u0627\u0641\u0629':'\u062a\u0639\u062f\u064a\u0644'} \u0622\u0644\u064a\u0629: ${d.name||''}`,CU);
    sendJSON(res,{ok:true,machine:saved});return;
  }
  if(pn==='/api/machinery/delete'&&req.method==='POST'){
    const{id}=JSON.parse(await readBody(req));const m=Machinery.get(id);Machinery.delete(id);
    addLog('mach_delete',`\u062d\u0630\u0641 \u0622\u0644\u064a\u0629: ${m?m.name:''}`,CU);sendJSON(res,{ok:true});return;
  }
  if(pn==='/api/machinery/photo'&&req.method==='POST'){
    const machId=parsed.query.id;const ct2=req.headers['content-type']||'',bm2=ct2.match(/boundary=([^\s;]+)/);
    if(!bm2){res.writeHead(400);res.end();return;}
    const buf2=await readBody(req);const files2=parseMultipart(buf2,bm2[1]);if(!files2.length){res.writeHead(400);res.end();return;}
    const f2=files2[0];const ext2=path.extname(f2.name).toLowerCase();
    if(!['.jpg','.jpeg','.png','.webp','.gif'].includes(ext2)){res.writeHead(400);res.end(JSON.stringify({ok:false,msg:'\u0635\u0648\u0631\u0629 \u063a\u064a\u0631 \u0645\u062f\u0639\u0648\u0645\u0629'}));return;}
    if(f2.data.length>5*1024*1024){res.writeHead(413);res.end(JSON.stringify({ok:false,msg:'\u0627\u0644\u0635\u0648\u0631\u0629 \u0623\u0643\u0628\u0631 \u0645\u0646 5MB'}));return;}
    const photoName=`${machId}${ext2}`;
    ['.jpg','.jpeg','.png','.webp','.gif'].forEach(e=>{const old=path.join(MACH_PHOTO_DIR,machId+e);if(fs.existsSync(old))fs.unlinkSync(old);});
    fs.writeFileSync(path.join(MACH_PHOTO_DIR,photoName),f2.data);
    const m2=Machinery.get(machId);if(m2){m2.photoFile=photoName;Machinery.upsert(m2);}
    sendJSON(res,{ok:true,photoFile:photoName});return;
  }
  if(pn==='/api/machinery/photo'){
    const fname3=parsed.query.file;if(!fname3||fname3.includes('/')||fname3.includes('\\')){res.writeHead(400);res.end();return;}
    const pp=path.join(MACH_PHOTO_DIR,fname3);if(!fs.existsSync(pp)){res.writeHead(404);res.end();return;}
    const ext3=path.extname(fname3).toLowerCase();const mimes3={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif'};
    res.writeHead(200,{'Content-Type':mimes3[ext3]||'image/jpeg','Cache-Control':'public,max-age=3600'});fs.createReadStream(pp).pipe(res);return;
  }
  if(pn==='/api/machinery/repair'&&req.method==='POST'){
    const d2=JSON.parse(await readBody(req));const{machineId,...repair}=d2;
    const saved2=Machinery.addRepair(machineId,repair);
    const m3=Machinery.get(machineId);
    addLog('mach_repair',`\u0633\u062c\u0644 \u0625\u0635\u0644\u0627\u062d: ${m3?m3.name:machineId} \u2014 ${repair.description||''}`,CU);
    sendJSON(res,{ok:true,repair:saved2});return;
  }
  if(pn==='/api/machinery/repair/delete'&&req.method==='POST'){
    const{machineId,repairId}=JSON.parse(await readBody(req));
    Machinery.deleteRepair(repairId);
    const m4=Machinery.get(machineId);
    addLog('mach_repair',`\u062d\u0630\u0641 \u0633\u062c\u0644 \u0625\u0635\u0644\u0627\u062d: ${m4?m4.name:machineId}`,CU);
    sendJSON(res,{ok:true});return;
  }

  // ── EMPLOYEE PHOTO — Upload ──
  if(pn==='/api/employees/photo'&&req.method==='POST'){
    const empId=parsed.query.id;
    if(!empId){res.writeHead(400);res.end();return;}
    const ct2=req.headers['content-type']||'',bm2=ct2.match(/boundary=([^\s;]+)/);
    if(!bm2){res.writeHead(400);res.end();return;}
    const buf2=await readBody(req);const files2=parseMultipart(buf2,bm2[1]);
    if(!files2.length){res.writeHead(400);res.end();return;}
    const f2=files2[0];const ext2=path.extname(f2.name).toLowerCase();
    const allowed=['.jpg','.jpeg','.png','.webp'];
    if(!allowed.includes(ext2)){res.writeHead(400);res.end(JSON.stringify({ok:false,msg:'صيغة غير مدعومة'}));return;}
    if(f2.data.length>2*1024*1024){res.writeHead(413);res.end(JSON.stringify({ok:false,msg:'الصورة أكبر من 2MB'}));return;}
    // Remove old photo
    allowed.forEach(e=>{const old=path.join(EMP_PHOTO_DIR,empId+e);if(fs.existsSync(old))fs.unlinkSync(old);});
    const photoName=`${empId}${ext2}`;
    fs.writeFileSync(path.join(EMP_PHOTO_DIR,photoName),f2.data);
    // Update employee record
    const emp=Employees.get(empId);
    if(emp){emp.photoFile=photoName;delete emp.photoData;Employees.upsert(emp);}
    addLog('emp_photo',`صورة موظف: ${empId}`,CU);
    sendJSON(res,{ok:true,photoFile:photoName});return;
  }

  // ── EMPLOYEE PHOTO — Serve ──
  if(pn==='/api/employees/photo'){
    const fname3=parsed.query.file;
    if(!fname3||fname3.includes('/')||fname3.includes('\\')){res.writeHead(400);res.end();return;}
    const pp=path.join(EMP_PHOTO_DIR,fname3);
    if(!fs.existsSync(pp)){res.writeHead(404);res.end();return;}
    const ext3=path.extname(fname3).toLowerCase();
    const mimes3={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'};
    res.writeHead(200,{'Content-Type':mimes3[ext3]||'image/jpeg','Cache-Control':'public,max-age=3600'});
    fs.createReadStream(pp).pipe(res);return;
  }

  // ── EMPLOYEE PHOTO — Delete ──
  if(pn==='/api/employees/photo/delete'&&req.method==='POST'){
    const{id}=JSON.parse(await readBody(req));
    if(!id){res.writeHead(400);res.end();return;}
    ['.jpg','.jpeg','.png','.webp'].forEach(e=>{
      const p=path.join(EMP_PHOTO_DIR,id+e);if(fs.existsSync(p))fs.unlinkSync(p);
    });
    const emp=Employees.get(id);
    if(emp){delete emp.photoFile;delete emp.photoData;Employees.upsert(emp);}
    addLog('emp_photo',`حذف صورة موظف: ${id}`,CU);
    sendJSON(res,{ok:true});return;
  }


  res.writeHead(404);res.end('Not found');

}).listen(PORT,'127.0.0.1',()=>{
  console.log('\n\u2705 \u0645\u062f\u064a\u0631 \u0627\u0644\u0628\u0644\u062f\u064a\u0629 v2.0');
  console.log(`\ud83c\udf10 http://localhost:${PORT}`);
  if(!isSetupDone())console.log('\u2699\ufe0f  \u0623\u0648\u0644 \u062a\u0634\u063a\u064a\u0644');
  else console.log(`\ud83d\udd11 ${Config.get('username')||'admin'}`);
  // Auto-open browser only in standalone mode (not Electron)
  if(!process.env.MUNICIPALITY_USER_DATA){require('child_process').exec('start http://localhost:'+PORT);}
});
