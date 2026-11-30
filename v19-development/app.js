/* BUILD 094 — Accurate live Ledger account search, visible-result selection and persistent multi-select */
/* SBP Accounting V19 — browser-only accounting core.
   Local persistence: IndexedDB. DBF export reuses a real source DBF schema as a safety requirement. */
let DB_NAME='sbp-accounting-v19-development', STORE='app', STATE_KEY='main';
const emptyState=()=>({accounts:[],journals:[],nptrans:[],openingBalances:[],debitNotes:[],annualBudgets:[],journalTemplates:[],auditLogs:[],companyProfile:{name:'PT. SURYA BRATASENA PLANTATION',address:'',unit:'',systemName:'SBP ACCOUNTING',tagline:'Integrated Accounting Management System'},npTemplate:null,meta:{version:19}});
let state=emptyState(), editingId=null, editingAccountCode=null, pendingNpImport=null, auditBaseline=null, pendingJournalAttachments=[], journalNumberAuto=true;
const $=id=>document.getElementById(id);
const money=n=>'Rp '+Number(n||0).toLocaleString('id-ID',{maximumFractionDigits:2});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),3000)}
function requireImportPassword(action){const value=prompt('Masukkan password PKS untuk '+action+':');if(value===null)return false;if(value!=='PKS123'){toast('Password salah. Proses import dibatalkan.');return false}return true}
function setMessage(id,msg,type=''){const el=$(id);el.textContent=msg;el.className='inline-message'+(type?' '+type:'')}
function dbOpen(){return new Promise((resolve,reject)=>{if(!('indexedDB'in window)){reject(new Error('IndexedDB tidak tersedia di browser ini'));return}const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
async function loadState(){try{const db=await dbOpen();const value=await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly'),r=tx.objectStore(STORE).get(STATE_KEY);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});db.close();state=value||emptyState()}catch(e){console.warn(e);try{state=JSON.parse(localStorage.getItem(DB_NAME))||emptyState()}catch{state=emptyState()}toast('Penyimpanan IndexedDB tidak tersedia; mode cadangan browser aktif.')} }
function auditClone(v){try{return JSON.parse(JSON.stringify(v))}catch{return String(v)}}
function auditSnapshot(type,row){const copy=auditClone(row);if(type==='journals'&&copy&&Array.isArray(copy.attachments))copy.attachments=copy.attachments.map(({dataUrl,...meta})=>({...meta,storedLocally:!!dataUrl}));return copy}
function auditKey(type,row,index){if(type==='accounts')return String(row.code??index);if(type==='journals')return String(row.id??row.number??index);if(type==='openingBalances')return String(row.period??'')+'|'+String(row.accountCode??index);if(type==='annualBudgets')return String(row.year??'')+'|'+String(row.accountCode??index);if(type==='nptrans')return String(row.id??[row.tanggal,row.nobukti,row.nourut,row.sandi,index].join('|'));return String(index)}
function collectAuditChanges(){if(!auditBaseline){auditBaseline=auditClone({accounts:state.accounts,journals:state.journals,nptrans:state.nptrans,openingBalances:state.openingBalances,debitNotes:state.debitNotes,annualBudgets:state.annualBudgets});return}const labels={accounts:'Master Akun',journals:'Jurnal',nptrans:'NPTRANS',openingBalances:'Saldo Awal',debitNotes:'Nota Debet',annualBudgets:'Anggaran Tahunan'};for(const type of Object.keys(labels)){const before=Array.isArray(auditBaseline[type])?auditBaseline[type]:[],after=Array.isArray(state[type])?state[type]:[],oldMap=new Map(before.map((x,i)=>[auditKey(type,x,i),x])),newMap=new Map(after.map((x,i)=>[auditKey(type,x,i),x]));for(const [key,row] of newMap){const old=oldMap.get(key);if(!old){state.auditLogs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),action:'TAMBAH',entity:labels[type],entityId:key,summary:labels[type]+' ditambahkan: '+key,before:null,after:auditSnapshot(type,row)});continue}if(JSON.stringify(old)!==JSON.stringify(row))state.auditLogs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),action:'UBAH',entity:labels[type],entityId:key,summary:labels[type]+' diubah: '+key,before:auditSnapshot(type,old),after:auditSnapshot(type,row)})}for(const [key,row] of oldMap){if(!newMap.has(key))state.auditLogs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),action:'HAPUS',entity:labels[type],entityId:key,summary:labels[type]+' dihapus: '+key,before:auditSnapshot(type,row),after:null})}}if(state.auditLogs.length>10000)state.auditLogs.length=10000;auditBaseline=auditClone({accounts:state.accounts,journals:state.journals,nptrans:state.nptrans,openingBalances:state.openingBalances,debitNotes:state.debitNotes})}
async function persist(){collectAuditChanges();try{const db=await dbOpen();await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(state,STATE_KEY);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();queueAutoBackup()}catch(e){localStorage.setItem(DB_NAME,JSON.stringify(state));console.warn('Fallback localStorage',e);queueAutoBackup()}if($('dash-period-picker')&&state.periodControl)renderDashboard()}
let backupDirectoryHandle=null,backupTimer=null,backupBusy=false,lastAutoBackupAt=0;
function entityBackupSlug(){if(!activeEntity?.id||!activeEntity?.name)throw new Error('Identitas entitas aktif belum tersedia. Backup dibatalkan untuk mencegah data masuk ke folder yang salah.');const raw=String(activeEntity.name).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,36)||'PEMBUKUAN';return String(activeEntity.id)+'-'+raw}
function entityBackupFolderName(){return 'BACKUP_ENTITAS_'+entityBackupSlug()}
function entityBackupPrefix(){return 'SBP-V19-'+entityBackupSlug()}
function makeBackupPayload(backupType='automatic'){if(!activeEntity?.id||!activeEntity?.name)throw new Error('Identitas entitas aktif tidak ditemukan.');const safeState=JSON.parse(JSON.stringify(state));if(safeState.npTemplate?.fields)safeState.npTemplate.fields.forEach(f=>{if(f.raw&&typeof f.raw==='object')f.raw=Array.from(f.raw)});return {app:'SBP Accounting',version:19,entity:{id:String(activeEntity.id),name:String(activeEntity.name),dbName:String(DB_NAME),databaseName:String(DB_NAME)},exportedAt:new Date().toISOString(),backupType,state:safeState}}
function backupFileName(date=new Date(),suffix=''){const p=n=>String(n).padStart(2,'0');return entityBackupPrefix()+(suffix?'-'+suffix:'')+'-'+date.getFullYear()+p(date.getMonth()+1)+p(date.getDate())+'-'+p(date.getHours())+p(date.getMinutes())+p(date.getSeconds())+'.json'}
async function getEntityBackupRoot(){if(!backupDirectoryHandle)throw new Error('Folder backup belum terhubung.');if(!activeEntity?.id)throw new Error('Entitas aktif belum dipilih.');return backupDirectoryHandle.getDirectoryHandle(entityBackupFolderName(),{create:true})}
async function writeEntityBackup(category,name,payload){const root=await getEntityBackupRoot(),dir=await root.getDirectoryHandle(category,{create:true});await writeBackupFile(dir,name,payload);return {root,dir}}
async function writeBackupFile(dir,name,payload){const file=await dir.getFileHandle(name,{create:true});const writable=await file.createWritable();await writable.write(JSON.stringify(payload,null,2));await writable.close()}
async function saveDirectoryHandle(handle){const db=await dbOpen();await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(handle,'backupDirectoryHandle');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close()}
async function loadDirectoryHandle(){try{const db=await dbOpen();const handle=await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly'),r=tx.objectStore(STORE).get('backupDirectoryHandle');r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error)});db.close();backupDirectoryHandle=handle}catch(e){console.warn('Tidak dapat memuat folder backup',e)}}
async function directoryPermission(handle,request=false){if(!handle)return 'denied';try{let p=await handle.queryPermission({mode:'readwrite'});if(p!=='granted'&&request)p=await handle.requestPermission({mode:'readwrite'});return p}catch{return 'denied'}}
async function runAutomaticBackup(reason='perubahan data'){if(!backupDirectoryHandle||backupBusy)return false;const permission=await directoryPermission(backupDirectoryHandle,false);if(permission!=='granted'){setMessage('backup-message','Izin folder backup belum aktif. Tekan “Hubungkan Folder Server” untuk mengaktifkannya kembali.','bad');return false}backupBusy=true;try{const payload=makeBackupPayload('automatic'),root=await getEntityBackupRoot(),daily=await root.getDirectoryHandle('BACKUP_HARIAN',{create:true}),latest=await root.getDirectoryHandle('BACKUP_TERBARU',{create:true}),today=new Date(),dayName=today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0')+'-'+String(today.getDate()).padStart(2,'0');const dailyDir=await daily.getDirectoryHandle(dayName,{create:true});await writeBackupFile(latest,entityBackupPrefix()+'-TERBARU.json',payload);await writeBackupFile(dailyDir,backupFileName(today),payload);lastAutoBackupAt=Date.now();setMessage('backup-message','Backup otomatis entitas '+activeEntity.name+' berhasil: '+today.toLocaleString('id-ID')+'. Pemicu: '+reason+'. Lokasi: '+entityBackupFolderName()+'.','good');return true}catch(e){console.warn('Backup otomatis gagal',e);setMessage('backup-message','Backup otomatis gagal: '+e.message+'. Data utama tetap tersimpan di laptop; periksa koneksi/izin folder server.','bad');return false}finally{backupBusy=false}}
async function runManualBackup(){if(!backupDirectoryHandle){setMessage('backup-message','Hubungkan folder server terlebih dahulu sebelum membuat backup manual.','bad');return false}if(backupBusy)return false;const permission=await directoryPermission(backupDirectoryHandle,false);if(permission!=='granted'){setMessage('backup-message','Izin folder backup belum aktif. Tekan “Hubungkan / Aktifkan Ulang”.','bad');return false}backupBusy=true;try{const now=new Date(),payload=makeBackupPayload('manual');await writeEntityBackup('BACKUP_MANUAL',backupFileName(now,'MANUAL'),payload);setMessage('backup-message','Backup manual entitas '+activeEntity.name+' berhasil dibuat di '+entityBackupFolderName()+' / BACKUP_MANUAL.','good');return true}catch(e){console.warn('Backup manual gagal',e);setMessage('backup-message','Backup manual gagal: '+e.message,'bad');return false}finally{backupBusy=false}}
function queueAutoBackup(){if(!backupDirectoryHandle)return;clearTimeout(backupTimer);backupTimer=setTimeout(()=>runAutomaticBackup('perubahan data'),1800)}
async function connectBackupFolder(){if(!('showDirectoryPicker'in window)){setMessage('backup-message','Browser ini belum mendukung pemilihan folder otomatis. Gunakan Chrome atau Edge versi desktop terbaru.','bad');return}try{const handle=await window.showDirectoryPicker({id:'sbp-accounting-backup',mode:'readwrite'});const permission=await directoryPermission(handle,true);if(permission!=='granted')throw Error('Izin tulis ke folder tidak diberikan.');backupDirectoryHandle=handle;await saveDirectoryHandle(handle);setMessage('backup-message','Folder backup berhasil dihubungkan. Sedang membuat backup pertama…','good');await runAutomaticBackup('hubungkan folder pertama kali')}catch(e){if(e.name!=='AbortError')setMessage('backup-message','Folder belum terhubung: '+e.message,'bad')}}
async function reconnectBackupFolder(){if(!backupDirectoryHandle){await connectBackupFolder();return}const permission=await directoryPermission(backupDirectoryHandle,true);if(permission==='granted'){setMessage('backup-message','Izin folder server aktif kembali. Membuat backup…','good');await runAutomaticBackup('izin folder diaktifkan kembali')}else await connectBackupFolder()}

let archiveReadState=null,archiveReadName='';
function archiveReadMoney(v){return money(Number(v||0))}
function archiveReadAccount(code){return archiveReadState?.accounts?.find(x=>String(x.code)===String(code))||{code,name:'(Akun tidak ditemukan)'}}
function archiveReadJournals(){
 const q=($('archive-read-search').value||'').toLowerCase().trim(),period=$('archive-read-period').value;
 const rows=(archiveReadState.journals||[]).filter(j=>(!period||String(j.date||'').slice(0,7)===period)&&[j.number,j.description,j.date,j.status].join(' ').toLowerCase().includes(q)).sort((x,y)=>String(y.date||'').localeCompare(String(x.date||'')));
 $('archive-read-summary').textContent=rows.length+' jurnal ditemukan dalam arsip · '+archiveReadName;
 $('archive-read-table').innerHTML=rows.length?'<table><thead><tr><th>Tanggal</th><th>No. Bukti</th><th>Keterangan</th><th>Status</th><th>Baris</th><th>Debit</th><th>Kredit</th></tr></thead><tbody>'+rows.map(j=>{const d=(j.lines||[]).reduce((n,l)=>n+Number(l.debit||0),0),c=(j.lines||[]).reduce((n,l)=>n+Number(l.credit||0),0);return '<tr><td>'+esc(j.date||'')+'</td><td><b>'+esc(j.number||'')+'</b></td><td>'+esc(j.description||'')+'</td><td>'+esc(j.status||'TERPOSTING')+'</td><td>'+((j.lines||[]).length)+'</td><td>'+archiveReadMoney(d)+'</td><td>'+archiveReadMoney(c)+'</td></tr><tr><td colspan="7"><details><summary>Lihat rincian akun</summary><table><thead><tr><th>SANDI</th><th>Nama akun</th><th>Keterangan</th><th>Debit</th><th>Kredit</th></tr></thead><tbody>'+(j.lines||[]).map(l=>'<tr><td>'+esc(l.code)+'</td><td>'+esc(archiveReadAccount(l.code).name)+'</td><td>'+esc(l.note||'')+'</td><td>'+archiveReadMoney(l.debit)+'</td><td>'+archiveReadMoney(l.credit)+'</td></tr>').join('')+'</tbody></table></details></td></tr>'}).join('')+'</tbody></table>':'<div class="empty">Tidak ada jurnal yang cocok.</div>';
}
function archiveReadNptrans(){
 const q=($('archive-read-search').value||'').toLowerCase().trim(),rows=(archiveReadState.nptrans||[]).filter(r=>[r.sandi,r.tanggal,r.nobukti,r.nourut,r.ket,String(r.jumlah)].join(' ').toLowerCase().includes(q));
 const total=rows.reduce((n,r)=>n+Number(r.jumlah||0),0);$('archive-read-summary').textContent=rows.length.toLocaleString('id-ID')+' baris NPTRANS · Total nilai '+archiveReadMoney(total);
 $('archive-read-table').innerHTML=rows.length?'<table><thead><tr><th>SANDI</th><th>Tanggal</th><th>No. Bukti</th><th>No. Urut</th><th>Keterangan</th><th>Jumlah</th><th>Nama Akun</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.sandi||'')+'</td><td>'+esc(r.tanggal||'')+'</td><td>'+esc(r.nobukti||'')+'</td><td>'+esc(r.nourut||'')+'</td><td>'+esc(r.ket||'')+'</td><td>'+archiveReadMoney(r.jumlah)+'</td><td>'+esc(archiveReadAccount(r.sandi).name)+'</td></tr>').join('')+'</tbody></table>':'<div class="empty">Tidak ada data NPTRANS yang cocok.</div>';
}
function archiveReadLedger(){
 const period=$('archive-read-period').value,code=$('archive-read-account').value;
 if(!period||!code){$('archive-read-summary').textContent='Pilih bulan dan akun untuk melihat Buku Besar.';$('archive-read-table').innerHTML='<div class="empty">Periode dan akun diperlukan.</div>';return}
 const acc=archiveReadAccount(code),opening=(archiveReadState.openingBalances||[]).find(x=>x.period===period&&String(x.accountCode)===String(code)),netOpen=opening?Number(opening.debit||0)-Number(opening.credit||0):0;
 const rows=[{date:period+'-01',number:'SALDO AWAL',description:'Saldo awal periode',debit:Math.max(netOpen,0),credit:Math.max(-netOpen,0),kind:'opening'}];
 (archiveReadState.journals||[]).filter(j=>(isPostedJournal(j))&&String(j.date||'').slice(0,7)===period).forEach(j=>(j.lines||[]).filter(l=>String(l.code)===String(code)).forEach(l=>rows.push({date:String(j.date||''),number:String(j.number||''),description:String(j.description||'')+(l.note?' · '+l.note:''),debit:Number(l.debit||0),credit:Number(l.credit||0),kind:'movement'})));
 rows.sort((x,y)=>x.date.localeCompare(y.date)||(x.kind==='opening'?-1:y.kind==='opening'?1:0)||x.number.localeCompare(y.number));
 let balance=0;rows.forEach(r=>{balance+=r.debit-r.credit;r.bd=Math.max(balance,0);r.bc=Math.max(-balance,0)});
 const debit=rows.filter(x=>x.kind==='movement').reduce((n,x)=>n+x.debit,0),credit=rows.filter(x=>x.kind==='movement').reduce((n,x)=>n+x.credit,0);
 $('archive-read-summary').textContent=acc.code+' · '+acc.name+' | Saldo awal '+archiveReadMoney(netOpen)+' | Mutasi D '+archiveReadMoney(debit)+' | Mutasi K '+archiveReadMoney(credit)+' | Saldo akhir '+archiveReadMoney(balance);
 $('archive-read-table').innerHTML='<table><thead><tr><th>Tanggal</th><th>No. Bukti</th><th>Keterangan</th><th>Debit</th><th>Kredit</th><th>Saldo Debit</th><th>Saldo Kredit</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.date)+'</td><td>'+esc(r.number)+'</td><td>'+esc(r.description)+'</td><td>'+archiveReadMoney(r.debit)+'</td><td>'+archiveReadMoney(r.credit)+'</td><td>'+archiveReadMoney(r.bd)+'</td><td>'+archiveReadMoney(r.bc)+'</td></tr>').join('')+'</tbody></table>';
}
function archiveReadTrialBalance(){
 const period=$('archive-read-period').value;if(!period){$('archive-read-summary').textContent='Pilih bulan laporan.';$('archive-read-table').innerHTML='<div class="empty">Periode diperlukan.</div>';return}
 const opening=new Map((archiveReadState.openingBalances||[]).filter(x=>x.period===period).map(x=>[String(x.accountCode),{debit:Number(x.debit||0),credit:Number(x.credit||0)}])),movement=new Map();
 (archiveReadState.journals||[]).filter(j=>(isPostedJournal(j))&&String(j.date||'').slice(0,7)===period).forEach(j=>(j.lines||[]).forEach(l=>{const v=movement.get(String(l.code))||{debit:0,credit:0};v.debit+=Number(l.debit||0);v.credit+=Number(l.credit||0);movement.set(String(l.code),v)}));
 const codes=new Set([...(archiveReadState.accounts||[]).map(x=>String(x.code)),...opening.keys(),...movement.keys()]);
 const rows=[...codes].sort().map(code=>{const op=opening.get(code)||{debit:0,credit:0},mv=movement.get(code)||{debit:0,credit:0},net=op.debit-op.credit+mv.debit-mv.credit,acc=archiveReadAccount(code);return {code,name:acc.name,od:Math.max(op.debit-op.credit,0),oc:Math.max(op.credit-op.debit,0),debit:mv.debit,credit:mv.credit,ed:Math.max(net,0),ec:Math.max(-net,0)}});
 const sum=k=>rows.reduce((n,r)=>n+r[k],0);$('archive-read-summary').textContent='Neraca percobaan '+period+' · '+rows.length+' akun · Selisih saldo akhir '+archiveReadMoney(sum('ed')-sum('ec'));
 $('archive-read-table').innerHTML='<table><thead><tr><th>SANDI</th><th>Nama akun</th><th>Saldo awal D</th><th>Saldo awal K</th><th>Mutasi D</th><th>Mutasi K</th><th>Saldo akhir D</th><th>Saldo akhir K</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.code)+'</td><td>'+esc(r.name)+'</td><td>'+archiveReadMoney(r.od)+'</td><td>'+archiveReadMoney(r.oc)+'</td><td>'+archiveReadMoney(r.debit)+'</td><td>'+archiveReadMoney(r.credit)+'</td><td>'+archiveReadMoney(r.ed)+'</td><td>'+archiveReadMoney(r.ec)+'</td></tr>').join('')+'<tr><th colspan="2">TOTAL</th>'+['od','oc','debit','credit','ed','ec'].map(k=>'<th>'+archiveReadMoney(sum(k))+'</th>').join('')+'</tr></tbody></table>';
}
function renderArchiveReader(){
 if(!archiveReadState){$('archive-read-summary').textContent='Belum ada arsip yang dibuka.';$('archive-read-table').innerHTML='<div class="empty">Pilih file arsip JSON yang dibuat melalui menu Arsip 5 Tahunan.</div>';return}
 const mode=$('archive-read-mode').value;$('archive-read-search').hidden=mode==='ledger'||mode==='trial';$('archive-read-account-wrap').hidden=mode!=='ledger';
 if(mode==='journals')archiveReadJournals();else if(mode==='nptrans')archiveReadNptrans();else if(mode==='ledger')archiveReadLedger();else archiveReadTrialBalance();
}
async function loadArchiveReaderFile(file){
 if(!file)return;try{const parsed=JSON.parse(await file.text()),candidate=parsed.state;if(parsed.archiveType!=='FIVE_YEAR_FULL_DATABASE_SNAPSHOT'||!candidate||!Array.isArray(candidate.accounts)||!Array.isArray(candidate.journals)||!Array.isArray(candidate.nptrans)||!Array.isArray(candidate.openingBalances))throw Error('File bukan arsip SBP lima tahunan yang valid.');archiveReadState=candidate;archiveReadName=file.name;$('archive-read-period').value='';$('archive-read-account').innerHTML='<option value="">Pilih akun</option>'+candidate.accounts.slice().sort((x,y)=>String(x.code).localeCompare(String(y.code))).map(x=>'<option value="'+esc(x.code)+'">'+esc(x.code)+' · '+esc(x.name||'(Tanpa nama)')+'</option>').join('');$('archive-read-summary').textContent='Arsip '+(parsed.period?.startYear||'?')+'–'+(parsed.period?.endYear||'?')+' berhasil dibuka dalam mode baca saja. Tidak ada data yang diimpor ke database aktif.';$('archive-read-status').textContent='ARSIP TERBUKA · '+file.name+' · '+(candidate.journals.length||0)+' jurnal · '+(candidate.nptrans.length||0)+' baris NPTRANS';renderArchiveReader()}catch(e){archiveReadState=null;$('archive-read-status').textContent='Gagal membuka arsip';$('archive-read-summary').textContent=e.message;$('archive-read-table').innerHTML='<div class="empty">Arsip tidak dapat dibaca.</div>'}
}

async function sha256Hex(textValue){const bytes=new TextEncoder().encode(textValue);const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function createFiveYearArchive(){
 const start=Number($('archive-start-year').value),end=Number($('archive-end-year').value);
 if(!Number.isInteger(start)||!Number.isInteger(end)||end-start!==4){setMessage('archive-message','Masukkan rentang tepat lima tahun, misalnya 2026 sampai 2030.','bad');return}
 if(!backupDirectoryHandle){setMessage('archive-message','Hubungkan folder server pada menu Backup & Restore terlebih dahulu.','bad');return}
 if(await directoryPermission(backupDirectoryHandle,false)!=='granted'){setMessage('archive-message','Izin folder server belum aktif. Buka menu Backup & Restore lalu aktifkan kembali folder.','bad');return}
 const name='SBP-ARSIP-'+start+'-'+end+'.json',manifestName=name+'.sha256.json';
 try{
  const archiveRoot=await backupDirectoryHandle.getDirectoryHandle('ARSIP_5_TAHUNAN',{create:true});
  try{await archiveRoot.getFileHandle(name,{create:false});setMessage('archive-message','Arsip '+start+'–'+end+' sudah ada. Arsip lama tidak ditimpa.','bad');return}catch(e){if(e.name!=='NotFoundError')throw e}
  const createdAt=new Date().toISOString();
  const payload={app:'SBP Accounting',version:19,archiveType:'FIVE_YEAR_FULL_DATABASE_SNAPSHOT',period:{startYear:start,endYear:end},createdAt,scope:'SNAPSHOT LENGKAP DATABASE PADA SAAT PENGARSIPAN',note:'Arsip ini menyimpan salinan lengkap database saat dibuat. Data aktif tidak dipindahkan atau dihapus. Rentang tahun adalah label periode penutupan, bukan filter data.',state:JSON.parse(JSON.stringify(state))};
  if(payload.state.npTemplate?.fields)payload.state.npTemplate.fields.forEach(f=>{if(f.raw&&typeof f.raw==='object')f.raw=Array.from(f.raw)});
  const body=JSON.stringify(payload),digest=await sha256Hex(body);
  const file=await archiveRoot.getFileHandle(name,{create:true}),w=await file.createWritable();await w.write(body);await w.close();
  const check=await (await file.getFile()).text();if(await sha256Hex(check)!==digest)throw Error('Checksum arsip tidak cocok setelah penulisan.');
  const manifest={file:name,sha256:digest,bytes:new Blob([body]).size,createdAt,period:payload.period,verified:true};
  const mf=await archiveRoot.getFileHandle(manifestName,{create:true}),mw=await mf.createWritable();await mw.write(JSON.stringify(manifest,null,2));await mw.close();
  $('archive-result').textContent='Berhasil: '+name+' · '+(manifest.bytes/1024/1024).toFixed(2)+' MB · SHA-256 terverifikasi.';
  setMessage('archive-message','Arsip berhasil dibuat dan checksum telah diverifikasi. Database aktif tidak diubah. Salin arsip ke media kedua.','good');
 }catch(e){console.warn('Pembuatan arsip gagal',e);setMessage('archive-message','Pembuatan arsip gagal: '+e.message+'. Data aktif tidak dihapus.','bad')}
}
async function verifyFiveYearArchive(){
 if(!backupDirectoryHandle||await directoryPermission(backupDirectoryHandle,false)!=='granted'){setMessage('archive-message','Hubungkan dan aktifkan folder server terlebih dahulu.','bad');return}
 const start=Number($('archive-start-year').value),end=Number($('archive-end-year').value),name='SBP-ARSIP-'+start+'-'+end+'.json';
 try{const root=await backupDirectoryHandle.getDirectoryHandle('ARSIP_5_TAHUNAN',{create:false}),file=await root.getFileHandle(name,{create:false}),body=await(await file.getFile()).text(),manifest=JSON.parse(await(await(await root.getFileHandle(name+'.sha256.json',{create:false})).getFile()).text()),actual=await sha256Hex(body);if(actual!==manifest.sha256)throw Error('Checksum tidak cocok. Arsip mungkin berubah atau rusak.');const parsed=JSON.parse(body);if(!parsed.state||!Array.isArray(parsed.state.journals)||!Array.isArray(parsed.state.accounts))throw Error('Struktur arsip tidak lengkap.');setMessage('archive-message','Verifikasi berhasil: checksum cocok dan struktur data utama dapat dibaca.','good');$('archive-result').textContent='Valid · '+name+' · '+(manifest.bytes/1024/1024).toFixed(2)+' MB.'}catch(e){setMessage('archive-message','Verifikasi gagal: '+e.message,'bad')}
}

document.querySelectorAll('[data-import-launch]').forEach(button=>button.addEventListener('click',()=>{
 const routes={accounts:{page:'import-center',input:'account-file'},journal:{page:'import-center',input:'bulk-journal-file'},nptrans:{page:'nptrans',input:'np-file'},opening:{page:'import-center',input:'opening-import-file'},backup:{page:'backup',input:'backup-file'}};
 const route=routes[button.dataset.importLaunch];if(!route)return;go(route.page);
 const input=$(route.input);if(input)setTimeout(()=>input.click(),80);
}));

let editingDebitNoteId=null;
function debitNoteNextNumber(date=$('dn-date')?.value||new Date().toISOString().slice(0,10)){const year=String(date).slice(0,4);const nums=(state.debitNotes||[]).map(n=>String(n.number||'')).filter(n=>n.startsWith('ND-'+year+'-')).map(n=>Number(n.split('-').pop())||0);let seq=1;while(nums.includes(seq))seq++;return 'ND-'+year+'-'+String(seq).padStart(5,'0')}

let debitNoteSelectedSources=[];
function debitNoteNormalizeCode(value){
 return String(value??'').trim().replace(/[.]+$/,'');
}
function debitNoteGroupOptions(){
 const posted=(state.journals||[]).filter(j=>isPostedJournal(j));
 const codes=[...state.accounts.map(a=>a.code),...posted.flatMap(j=>(j.lines||[]).map(l=>l.code??l.accountCode??l.sandi))];
 const groups=[...new Set(codes.map(code=>debitNoteNormalizeCode(code).match(/^([0-9]{3})[.]([0-9]{3})(?:[.]([0-9]+))?$/)?.[1]).filter(Boolean))].sort();
 const input=$('dn-source-group');
 input.setAttribute('list','dn-source-group-options');
 let list=$('dn-source-group-options');
 if(!list){list=document.createElement('datalist');list.id='dn-source-group-options';input.insertAdjacentElement('afterend',list)}
 list.innerHTML=groups.map(g=>'<option value="'+g+'.000">'+g+'.000 s.d. '+g+'.800</option>').join('');
 input.placeholder='Ketik 3 digit SANDI induk, misalnya 704';
 if(!input.value)input.value=groups.includes('719')?'719.000':(groups[0]?groups[0]+'.000':'');
}
function debitNoteSourceMatches(){
 const raw=String($('dn-source-group').value||'').trim();
 const parsed=raw.match(/^([0-9]{3})(?:[.]000)?$/);
 if(!parsed){setMessage('dn-source-message','Masukkan SANDI induk 3 digit, misalnya 704 atau 704.000.','bad');return []}
 const prefix=parsed[1],rows=[];
 (state.journals||[]).filter(j=>isPostedJournal(j)).forEach(j=>(j.lines||[]).forEach((l,index)=>{
  const code=debitNoteNormalizeCode(l.code??l.accountCode??l.sandi);
  const m=code.match(/^([0-9]{3})[.]([0-9]{3})(?:[.]([0-9]+))?$/);
  if(!m||m[1]!==prefix||Number(m[2])>800)return;
  const account=state.accounts.find(a=>debitNoteNormalizeCode(a.code)===code)||{};
  rows.push({key:j.id+'::'+index,journalId:j.id,lineIndex:index,journalNumber:j.number||'',date:j.date||'',accountCode:code,accountName:account.name||'',description:j.description||'',note:l.note||'',debit:Number(l.debit)||0,credit:Number(l.credit)||0});
 }));
 return rows.sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(a.journalNumber||'').localeCompare(b.journalNumber||''));
}
function searchDebitNoteSources(){
 const rows=debitNoteSourceMatches();
 $('dn-source-rows').innerHTML=rows.length?rows.map((r)=>'<tr><td><input type="checkbox" class="dn-source-check" data-key="'+esc(r.key)+'"></td><td>'+esc(r.date)+'</td><td>'+esc(r.journalNumber)+'</td><td><b>'+esc(r.accountCode)+'</b></td><td>'+esc(r.accountName)+'</td><td>'+esc(r.note||r.description)+'</td><td>'+money(r.debit)+'</td><td>'+money(r.credit)+'</td></tr>').join(''):'<tr><td colspan="8" class="empty">Tidak ditemukan transaksi POSTED pada kelompok SANDI '+esc($('dn-source-group').value)+'.</td></tr>';
 setMessage('dn-source-message',rows.length+' baris transaksi POSTED ditemukan pada kelompok '+$('dn-source-group').value+' sampai '+$('dn-source-group').value.split('.')[0]+'.800.','');
}
function addSelectedDebitNoteSources(){
 const selected=[...document.querySelectorAll('.dn-source-check:checked')].map(c=>c.dataset.key),all=debitNoteSourceMatches();
 let added=0;
 selected.forEach(key=>{const row=all.find(x=>x.key===key);if(row&&!debitNoteSelectedSources.some(x=>x.key===key)){debitNoteSelectedSources.push(row);added++}});
 if(!added){setMessage('dn-source-message','Pilih minimal satu transaksi yang belum dimasukkan.','bad');return}
 const chosen=debitNoteSelectedSources.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')||(a.journalNumber||'').localeCompare(b.journalNumber||''));
 const sourceDates=[...new Set(chosen.map(x=>x.date).filter(Boolean))];
 if(sourceDates.length)$('dn-date').value=sourceDates[0];
 $('dn-reference').value=[...new Set(chosen.map(x=>x.journalNumber).filter(Boolean))].join(', ');
 const sourceLabel=[...new Set(chosen.map(x=>x.journalNumber).filter(Boolean))].join(', ');
 $('dn-description').value='Koreksi transaksi berdasarkan jurnal '+sourceLabel;
 $('dn-lines').innerHTML='';
 chosen.forEach(r=>debitNoteAddLine({code:r.accountCode,note:r.note||r.description||('Referensi '+r.journalNumber),debit:r.debit,credit:r.credit}));
 // Add one blank balancing row so the user can complete the counterpart account.
 debitNoteAddLine();
 debitNoteTotals();
 renderDebitNoteSelectedSources();
 setMessage('dn-source-message',added+' transaksi ditambahkan. Data Nota Debet dan rincian akun sudah diisi otomatis. Lengkapi Nama Pihak, periksa akun/nominal, lalu klik Simpan Draft.','good');
 $('dn-partner').focus();
}
function renderDebitNoteSelectedSources(){
 $('dn-source-selected').innerHTML=debitNoteSelectedSources.length?debitNoteSelectedSources.map((r,i)=>'<div class="dn-selected-item"><span><b>'+esc(r.journalNumber)+'</b> · '+esc(r.date)+' · '+esc(r.accountCode)+' — '+esc(r.accountName)+'<small>'+esc(r.note||r.description)+' | D '+money(r.debit)+' / K '+money(r.credit)+'</small></span><button type="button" class="icon-btn dn-source-remove" data-index="'+i+'">×</button></div>').join(''):'<span class="empty">Belum ada transaksi yang dipilih.</span>';
 document.querySelectorAll('.dn-source-remove').forEach(b=>b.onclick=()=>{debitNoteSelectedSources.splice(Number(b.dataset.index),1);renderDebitNoteSelectedSources()});
}

function debitNoteLineSigned(line={}){return Number(line.debit||0)-Number(line.credit||0)}
function formatDebitNoteSigned(value){const n=Number(value)||0;return n>0?'+'+money(n):n<0?'-'+money(Math.abs(n)):money(0)}
function debitNoteAddLine(line={}){const rawCode=debitNoteNormalizeCode(line.code||''),matched=state.accounts.find(a=>debitNoteNormalizeCode(a.code)===rawCode),selectedCode=matched?matched.code:(line.code||''),signed=debitNoteLineSigned(line);const tr=document.createElement('tr');tr.className='dn-entry-row';tr.innerHTML='<td><select class="dn-code">'+accountOptions(selectedCode)+'</select></td><td class="dn-account-name">'+esc((matched||{}).name||'')+'</td><td><input class="dn-note" value="'+esc(line.note||'')+'" placeholder="Keterangan baris"></td><td><input class="dn-value amount" type="number" step="0.01" value="'+(signed||'')+'" placeholder="Positif (+) / negatif (-)"></td><td><button class="icon-btn dn-remove" type="button">×</button></td>';$('dn-lines').appendChild(tr);tr.querySelector('.dn-code').onchange=()=>{tr.querySelector('.dn-account-name').textContent=(state.accounts.find(a=>a.code===tr.querySelector('.dn-code').value)||{}).name||''};tr.querySelector('.dn-value').oninput=debitNoteTotals;tr.querySelector('.dn-remove').onclick=()=>{tr.remove();debitNoteTotals()}}
function debitNoteTotals(){const rows=[...document.querySelectorAll('.dn-entry-row')],signed=rows.map(r=>Number(r.querySelector('.dn-value').value||0)),debit=signed.reduce((s,v)=>s+Math.max(v,0),0),credit=signed.reduce((s,v)=>s+Math.max(-v,0),0);$('dn-debit-total').textContent=money(debit);$('dn-credit-total').textContent=money(credit);$('dn-difference').textContent=money(Math.abs(debit-credit));return {rows,debit,credit,diff:Math.abs(debit-credit),net:signed.reduce((s,v)=>s+v,0)}}
function resetDebitNoteForm(){editingDebitNoteId=null;debitNoteSelectedSources=[];renderDebitNoteSelectedSources();$('dn-number').value=debitNoteNextNumber();$('dn-date').value=new Date().toISOString().slice(0,10);$('dn-direction').value='issued';$('dn-kind').value='pembelian_tbs';$('dn-partner').value='';$('dn-reference').value='';$('dn-description').value='';$('dn-lines').innerHTML='';debitNoteAddLine();debitNoteAddLine();debitNoteTotals();$('dn-save').textContent='Simpan Draft';$('dn-post').disabled=false;setMessage('dn-message','Nota Debet siap diisi. Tentukan akun berdasarkan substansi transaksi.','')}
function debitNotePayload(){const tot=debitNoteTotals();return {date:$('dn-date').value,number:$('dn-number').value.trim(),direction:$('dn-direction').value,kind:$('dn-kind').value,partner:$('dn-partner').value.trim(),reference:$('dn-reference').value.trim(),description:$('dn-description').value.trim(),sourceTransactions:debitNoteSelectedSources.map(x=>({...x})),lines:tot.rows.map(r=>{const value=Number(r.querySelector('.dn-value').value||0);return {code:r.querySelector('.dn-code').value,note:r.querySelector('.dn-note').value.trim(),debit:Math.max(value,0),credit:Math.max(-value,0)}})}}
function renderDebitNotes(){const q=($('dn-search')?.value||'').toLowerCase().trim(),status=$('dn-status')?.value||'all',scope=$('dn-period-scope')?.value||'active',active=state.periodControl?.activePeriod||currentMonthKey(),rows=(state.debitNotes||[]).filter(n=>(scope==='all'||String(n.date||'').slice(0,7)===active)&&(status==='all'||n.status===status)&&[n.number,n.partner,n.reference,n.description,n.kind].join(' ').toLowerCase().includes(q)).sort((a,b)=>(b.date||'').localeCompare(a.date||''));const scopeLabel=$('dn-period-scope-label');if(scopeLabel)scopeLabel.textContent=scope==='all'?'Semua periode':'Periode aktif: '+periodLabel(active);$('dn-rows').innerHTML=rows.length?rows.map((n,i)=>{const positive=(n.lines||[]).reduce((s,l)=>s+Number(l.debit||0),0),negative=(n.lines||[]).reduce((s,l)=>s+Number(l.credit||0),0),total='<span>'+formatDebitNoteSigned(positive)+'</span><br><small>'+formatDebitNoteSigned(-negative)+'</small>',kind={pembelian_tbs:'Pembelian TBS',pembelian_lain:'Pembelian lainnya',penjualan:'Penjualan',biaya:'Biaya',umum:'Umum'}[n.kind]||n.kind;return '<tr><td>'+(i+1)+'</td><td>'+esc(n.date||'')+'</td><td><b>'+esc(n.number)+'</b></td><td>'+esc(kind)+'<br><small>'+(n.direction==='received'?'Diterima':'Diterbitkan')+'</small></td><td>'+esc(n.partner||'')+'</td><td>'+esc(n.reference||'—')+'</td><td>'+total+'</td><td><span class="tag">'+(n.status==='posted'?'POSTED':n.status==='cancelled'?'BATAL':'DRAFT')+'</span></td><td>'+(n.status==='draft'?'<button class="btn dn-edit" data-id="'+esc(n.id)+'">Edit</button> <button class="btn dn-print" data-id="'+esc(n.id)+'">Cetak Draft</button> <button class="btn dn-post-row" data-id="'+esc(n.id)+'">Posting</button> <button class="icon-btn dn-cancel-row" data-id="'+esc(n.id)+'">Batal</button>':'<button class="btn dn-view" data-id="'+esc(n.id)+'">Lihat</button> <button class="btn dn-print" data-id="'+esc(n.id)+'">Cetak</button>')+'</td></tr>'}).join(''):'<tr><td colspan="9" class="empty">Belum ada Nota Debet.</td></tr>';document.querySelectorAll('.dn-edit').forEach(b=>b.onclick=()=>editDebitNote(b.dataset.id));document.querySelectorAll('.dn-post-row').forEach(b=>b.onclick=()=>postDebitNote(b.dataset.id));document.querySelectorAll('.dn-cancel-row').forEach(b=>b.onclick=()=>cancelDebitNote(b.dataset.id));document.querySelectorAll('.dn-view').forEach(b=>b.onclick=()=>viewDebitNote(b.dataset.id));document.querySelectorAll('.dn-print').forEach(b=>b.onclick=()=>printDebitNote(b.dataset.id))}
function editDebitNote(id){const n=(state.debitNotes||[]).find(x=>x.id===id);if(!n||n.status!=='draft')return;editingDebitNoteId=id;debitNoteSelectedSources=(n.sourceTransactions||[]).map(x=>({...x}));renderDebitNoteSelectedSources();$('dn-number').value=n.number;$('dn-date').value=n.date;$('dn-direction').value=n.direction;$('dn-kind').value=n.kind;$('dn-partner').value=n.partner;$('dn-reference').value=n.reference;$('dn-description').value=n.description;$('dn-lines').innerHTML='';(n.lines||[]).forEach(l=>debitNoteAddLine(l));if(!n.lines?.length){debitNoteAddLine();debitNoteAddLine()}debitNoteTotals();$('dn-save').textContent='Simpan Perubahan Draft';setMessage('dn-message','Mengedit '+n.number+'.','');window.scrollTo({top:0,behavior:'smooth'})}
async function saveDebitNote(){const p=debitNotePayload();if(!p.date||!p.partner||!p.description){setMessage('dn-message','Tanggal, nama pihak, dan keterangan wajib diisi.','bad');return}if(!isValidCalendarDate(p.date)){setMessage('dn-message','Tanggal Nota Debet tidak valid. Periksa tanggal, bulan, dan tahun.','bad');return}
 if(!periodGuard(p.date.slice(0,7),'menyimpan Nota Debet'))return;
 warnActivePeriodMismatch(p.date,'Nota Debet');const old=(state.debitNotes||[]).find(n=>n.id===editingDebitNoteId);if(old&&old.status!=='draft')return;if(state.debitNotes.some(n=>n.number===p.number&&n.id!==editingDebitNoteId)){setMessage('dn-message','Nomor Nota Debet sudah digunakan.','bad');return}if(p.lines.some(l=>l.debit<0||l.credit<0)){setMessage('dn-message','Nominal tidak boleh negatif.','bad');return}const now=new Date().toISOString(),item={...(old||{}),...p,id:editingDebitNoteId||crypto.randomUUID(),status:'draft',updatedAt:now};if(!old)item.createdAt=now;if(old)state.debitNotes=state.debitNotes.map(n=>n.id===old.id?item:n);else state.debitNotes.push(item);await persist();renderDebitNotes();resetDebitNoteForm();toast('Draft Nota Debet tersimpan.')}
async function postDebitNote(id=editingDebitNoteId){let n=(state.debitNotes||[]).find(x=>x.id===id);if(id===editingDebitNoteId){const p=debitNotePayload();n={...(n||{}),...p}}if(!n||n.status!=='draft')return;if(!periodGuard(String(n.date||'').slice(0,7),'memposting Nota Debet'))return;const lines=n.lines||[],debit=lines.reduce((s,l)=>s+Number(l.debit||0),0),credit=lines.reduce((s,l)=>s+Number(l.credit||0),0);if(!n.partner||!n.description||lines.length<2||lines.some(l=>!l.code||!state.accounts.some(a=>a.code===l.code)||!Number.isFinite(l.debit)||!Number.isFinite(l.credit)||l.debit<0||l.credit<0||(!l.debit&&!l.credit)||(l.debit&&l.credit))){setMessage('dn-message','Periksa pihak, keterangan, akun, dan nominal. Setiap baris harus berisi satu sisi debit atau kredit.','bad');return}if(Math.abs(debit-credit)>.005){setMessage('dn-message','Nota belum seimbang. Selisih '+money(Math.abs(debit-credit))+'.','bad');return}if(!confirm('Posting '+n.number+' dan buat satu jurnal POSTED dengan nomor '+n.number+'? Dokumen dan jurnal saling terhubung.'))return;if(state.journals.some(j=>j.number===n.number)){setMessage('dn-message','Nomor jurnal sudah digunakan.','bad');return}const now=new Date().toISOString(),journal={id:crypto.randomUUID(),date:n.date,number:n.number,description:'Nota Debet '+n.number+' · '+n.description,lines:lines.map(l=>({...l})),status:'posted',source:'DEBIT_NOTE',sourceId:n.id,createdAt:now,updatedAt:now,postedAt:now};state.journals.push(journal);state.debitNotes=state.debitNotes.map(x=>x.id===n.id?{...x,status:'posted',journalId:journal.id,postedAt:now,updatedAt:now}:x);await persist();renderDebitNotes();renderJournals();renderDashboard();renderTrialBalance();resetDebitNoteForm();toast('Nota Debet diposting dan jurnal '+n.number+' dibuat.')}
async function cancelDebitNote(id){const n=state.debitNotes.find(x=>x.id===id);if(!n||n.status!=='draft')return;if(n.journalId){toast('Nota Debet sudah terhubung ke jurnal. Gunakan prosedur koreksi jurnal, bukan pembatalan Draft.');return}if(!periodGuard(String(n.date||'').slice(0,7),'membatalkan Nota Debet Draft'))return;const reason=prompt('Alasan pembatalan Nota Debet '+n.number+':');if(reason===null)return;if(!reason.trim()){toast('Alasan pembatalan wajib diisi.');return}const current=state.debitNotes.find(x=>x.id===id);if(!current||current.status!=='draft'||current.journalId||!periodGuard(String(current.date||'').slice(0,7),'membatalkan Nota Debet Draft')){toast('Nota Debet berubah atau periode terkunci. Pembatalan dibatalkan.');return}current.status='cancelled';current.cancelReason=reason.trim();current.cancelledAt=new Date().toISOString();await persist();renderDebitNotes();renderDashboard();toast('Nota Debet Draft dibatalkan. Tidak ada jurnal keuangan yang dibuat.')}
function terbilangRupiah(value){
 const n=Math.floor(Math.abs(Number(value)||0)+0.5);
 if(n===0)return 'Nol rupiah';
 const words=['','satu','dua','tiga','empat','lima','enam','tujuh','delapan','sembilan','sepuluh','sebelas'];
 function say(x){
  if(x<12)return words[x];
  if(x<20)return say(x-10)+' belas';
  if(x<100)return say(Math.floor(x/10))+' puluh'+(x%10?' '+say(x%10):'');
  if(x<200)return 'seratus'+(x-100?' '+say(x-100):'');
  if(x<1000)return say(Math.floor(x/100))+' ratus'+(x%100?' '+say(x%100):'');
  if(x<2000)return 'seribu'+(x-1000?' '+say(x-1000):'');
  if(x<1000000)return say(Math.floor(x/1000))+' ribu'+(x%1000?' '+say(x%1000):'');
  if(x<1000000000)return say(Math.floor(x/1000000))+' juta'+(x%1000000?' '+say(x%1000000):'');
  if(x<1000000000000)return say(Math.floor(x/1000000000))+' miliar'+(x%1000000000?' '+say(x%1000000000):'');
  return say(Math.floor(x/1000000000000))+' triliun'+(x%1000000000000?' '+say(x%1000000000000):'');
 }
 return say(n).replace(/\s+/g,' ').trim()+' rupiah';
}
function printDebitNote(id){
 const n=(state.debitNotes||[]).find(x=>x.id===id);if(!n)return;
 const accountName=code=>(state.accounts.find(a=>debitNoteNormalizeCode(a.code)===debitNoteNormalizeCode(code))||{}).name||'';
 const rows=(n.lines||[]).map((l,i)=>'<tr><td style="text-align:center">'+(i+1)+'</td><td>'+esc(l.note||'')+'</td><td>'+esc(l.code||'')+'</td><td>'+esc(accountName(l.code))+'</td><td class="num">'+formatDebitNoteSigned(debitNoteLineSigned(l))+'</td></tr>');
 const debit=(n.lines||[]).reduce((v,l)=>v+Number(l.debit||0),0),credit=(n.lines||[]).reduce((v,l)=>v+Number(l.credit||0),0),noteValue=Math.max(debit,credit);
 const kind={pembelian_tbs:'Pembelian TBS',pembelian_lain:'Pembelian lainnya',penjualan:'Penjualan',biaya:'Biaya',umum:'Umum / lainnya'}[n.kind]||n.kind||'—';
 const direction=n.direction==='received'?'DITERIMA PERUSAHAAN':'DITERBITKAN PERUSAHAAN';
 const body='<style>.dn-paper-meta{display:grid;grid-template-columns:1fr 1fr;gap:2mm 8mm;margin:5mm 0}.dn-paper-meta div{padding:1mm 0;border-bottom:1px dotted #cbd5e1}.dn-paper-meta b{display:inline-block;min-width:31mm}.dn-paper-note{margin:5mm 0 8mm;line-height:1.5}.dn-paper-total th{font-weight:800;background:#f1f5f2}.dn-paper-amount{margin-top:4mm;text-align:right;font-size:10pt;font-weight:800}.dn-paper-terbilang{margin-top:3mm;padding:3mm;border:1px solid #cbd5e1;border-radius:2mm;font-style:italic}.dn-paper-status{font-size:8pt;color:#64748b;text-align:right;margin-top:3mm}</style>'+
 '<div class="dn-paper-meta"><div><b>Nomor Nota</b>: '+esc(n.number)+'</div><div><b>Tanggal</b>: '+esc(n.date)+'</div><div><b>Posisi Nota</b>: '+esc(direction)+'</div><div><b>Jenis Transaksi</b>: '+esc(kind)+'</div><div><b>Kepada / Dari</b>: '+esc(n.partner||'—')+'</div><div><b>Referensi</b>: '+esc(n.reference||'—')+'</div></div>'+
 '<div class="dn-paper-note"><b>Perihal / Keterangan:</b><br>'+esc(n.description||'—')+'</div>'+
 printTable(['NO','URAIAN / KETERANGAN','SANDI','NAMA AKUN','NILAI (+/-)'],rows,'<tr class="dn-paper-total"><th colspan="4" style="text-align:right">TOTAL POSITIF</th><th class="num">+'+printMoney(debit)+'</th></tr><tr class="dn-paper-total"><th colspan="4" style="text-align:right">TOTAL NEGATIF</th><th class="num">-'+printMoney(credit)+'</th></tr>')+
 '<div class="dn-paper-amount">TOTAL NILAI NOTA: '+printMoney(noteValue)+'</div>'+
 '<div class="dn-paper-terbilang"><b>Terbilang:</b> '+esc(terbilangRupiah(noteValue))+'</div>'+
 '<div class="dn-paper-status">Status dokumen: '+esc(String(n.status||'draft').toUpperCase())+(n.status==='draft'?' · BELUM DIPOSTING — TIDAK MEMENGARUHI LAPORAN KEUANGAN':'')+(n.journalId?' · Jurnal: '+esc(n.journalId):'')+'</div>';
 printDocument('NOTA DEBET', 'Nomor '+n.number+' · '+direction, body,'portrait');
}
function viewDebitNote(id){const n=state.debitNotes.find(x=>x.id===id);if(!n)return;const lines=(n.lines||[]).map(l=>{const a=state.accounts.find(x=>debitNoteNormalizeCode(x.code)===debitNoteNormalizeCode(l.code))||{};return l.code+' '+(a.name||'')+' | '+formatDebitNoteSigned(debitNoteLineSigned(l))}).join('\n');alert('NOTA DEBET '+n.number+'\nTanggal: '+n.date+'\nPihak: '+n.partner+'\nReferensi: '+(n.reference||'-')+'\nKeterangan: '+n.description+'\n\n'+lines+'\nStatus: '+n.status.toUpperCase()+'\nJurnal: '+(n.journalId||'-'))}
$('dn-add-line').onclick=()=>debitNoteAddLine();$('dn-source-search').onclick=searchDebitNoteSources;$('dn-source-add').onclick=addSelectedDebitNoteSources;$('dn-source-group').onchange=()=>{$('dn-source-rows').innerHTML='<tr><td colspan="8" class="empty">Tekan Cari Transaksi untuk memuat data.</td></tr>';};$('dn-reset').onclick=resetDebitNoteForm;$('dn-save').onclick=saveDebitNote;$('dn-post').onclick=()=>postDebitNote(editingDebitNoteId);$('dn-search').oninput=renderDebitNotes;$('dn-status').onchange=renderDebitNotes;$('dn-period-scope').onchange=renderDebitNotes;$('dn-date').onchange=()=>{if(!editingDebitNoteId)$('dn-number').value=debitNoteNextNumber()};

function go(page){
 const target='page-'+page;
 document.querySelectorAll('section.page').forEach(p=>{
  const isTarget=p.id===target;
  p.classList.toggle('active',isTarget);
  p.hidden=!isTarget;
  if(isTarget)p.removeAttribute('hidden');
 });
 document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
 const labels={'company-identity':'Identitas Perusahaan','annual-budget':'Anggaran Tahunan','import-center':'Pusat Import Data','journal-admin':'Administrasi Jurnal',periods:'Periode Akuntansi',dashboard:'Dashboard','archive-reader':'Pembaca Arsip',archive:'Arsip 5 Tahunan',journal:'Input Jurnal','journal-list':'Daftar jurnal',accounts:'Master Akun','opening-balances':'Saldo Awal ACC & Program','debit-notes':'Nota Debet',ledger:'Buku Besar per Akun',nptrans:'NPTRANS / DBF',reports:'Neraca Percobaan / Laporan','balance-comparison':'Neraca Komparatif',backup:'Backup & Restore',audit:'Riwayat Aktivitas',validation:'Validasi & Integritas Data','print-settings':'Pengaturan Cetak'};
 $('page-title').textContent=labels[page]||page;
 if(page==='periods')renderPeriodControl();if(page==='company-identity')renderCompanyIdentity();if(page==='annual-budget')renderAnnualBudgets();
 if(page==='dashboard')renderDashboard();if(page==='journal-list')renderJournals();
 if(page==='journal-list')renderJournals();
 if(page==='debit-notes')renderDebitNotes();
 if(page==='accounts')renderAccounts();
 if(page==='opening-balances')renderOpeningBalances();
 if(page==='nptrans')renderNptrans();
 if(page==='reports')renderTrialBalance();
 if(page==='balance-comparison')renderBalanceComparison();
 if(page==='ledger')renderLedger();
 if(page==='audit')renderAuditLogs();
 if(page==='validation')renderValidation();
}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.page)));
document.querySelectorAll('.list-toggle').forEach(b=>b.addEventListener('click',()=>{const panel=$(b.dataset.target);if(!panel)return;const opening=panel.hidden;panel.hidden=!opening;b.setAttribute('aria-expanded',String(opening));const labels={'account-list-content':opening?'− Sembunyikan daftar akun':'＋ Tampilkan '+state.accounts.length+' akun','journal-list-content':opening?'− Sembunyikan daftar jurnal':'＋ Tampilkan daftar jurnal','np-list-content':opening?'− Sembunyikan data NPTRANS':'＋ Tampilkan data NPTRANS','trial-balance-content':opening?'− Sembunyikan neraca saldo':'＋ Tampilkan neraca saldo','ledger-status-details':opening?'− Sembunyikan status transaksi akun':'＋ Tampilkan status transaksi akun'};b.textContent=labels[b.dataset.target]||'Tampilkan / sembunyikan';}));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.go)));
$('quick-journal').onclick=()=>{resetJournalForm();go('journal')};

function fmtDate(d){if(!d)return '';const x=new Date(d+'T00:00:00');return Number.isNaN(x.getTime())?d:x.toLocaleDateString('id-ID')}

function chartSvgEmpty(message){return '<div class="dashboard-chart-empty">'+esc(message)+'</div>'}
function chartCompact(value){const n=Number(value)||0,abs=Math.abs(n);if(abs>=1e9)return 'Rp '+(n/1e9).toLocaleString('id-ID',{maximumFractionDigits:1})+' M';if(abs>=1e6)return 'Rp '+(n/1e6).toLocaleString('id-ID',{maximumFractionDigits:1})+' jt';if(abs>=1e3)return 'Rp '+(n/1e3).toLocaleString('id-ID',{maximumFractionDigits:1})+' rb';return 'Rp '+n.toLocaleString('id-ID',{maximumFractionDigits:0})}
function renderDashboardLineChart(host,rows){
 const totalDebit=rows.reduce((n,r)=>n+r.debit,0),totalCredit=rows.reduce((n,r)=>n+r.credit,0);
 if(!totalDebit&&!totalCredit){host.innerHTML=chartSvgEmpty('Belum ada mutasi jurnal POSTED pada periode ini.');return}
 const W=900,H=286,L=82,R=22,T=22,B=42,PW=W-L-R,PH=H-T-B,max=Math.max(1,...rows.flatMap(x=>[x.debit,x.credit]))*1.08;
 const y=v=>T+PH-(v/max)*PH,x=i=>L+(rows.length<=1?PW/2:i/(rows.length-1)*PW);
 let grid='';for(let k=0;k<=4;k++){const v=max*k/4,yy=y(v);grid+='<line x1="'+L+'" y1="'+yy+'" x2="'+(W-R)+'" y2="'+yy+'" class="chart-gridline"/><text x="'+(L-12)+'" y="'+(yy+4)+'" text-anchor="end" class="chart-axis-label">'+esc(chartCompact(v).replace('Rp ',''))+'</text>'}
 const path=key=>rows.map((r,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(r[key]).toFixed(2)).join(' ');
 const labels=rows.map((r,i)=>i===0||i===rows.length-1||(i+1)%5===0?'<text x="'+x(i)+'" y="'+(H-13)+'" text-anchor="middle" class="chart-axis-label">'+r.day+'</text>':'').join('');
 const points=key=>rows.map((r,i)=>'<circle cx="'+x(i)+'" cy="'+y(r[key])+'" r="'+((r[key]>0)?4:2.5)+'" class="chart-point '+key+'"><title>'+esc(r.label)+' · '+(key==='debit'?'Debit':'Kredit')+': '+esc(money(r[key]))+'</title></circle>').join('');
 const debitArea='M'+x(0)+' '+y(0)+' '+rows.map((r,i)=>'L'+x(i)+' '+y(r.debit)).join(' ')+' L'+x(rows.length-1)+' '+y(0)+' Z';
 const creditArea='M'+x(0)+' '+y(0)+' '+rows.map((r,i)=>'L'+x(i)+' '+y(r.credit)).join(' ')+' L'+x(rows.length-1)+' '+y(0)+' Z';
 host.innerHTML='<div class="dashboard-chart-summary"><span><i class="legend-dot debit"></i>Debit <b>'+esc(money(totalDebit))+'</b></span><span><i class="legend-dot credit"></i>Kredit <b>'+esc(money(totalCredit))+'</b></span></div><svg class="dashboard-svg-chart dashboard-trend-svg" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Grafik garis mutasi debit dan kredit harian; pilih titik untuk melihat nominal lengkap"><defs><linearGradient id="dashDebitFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#168453" stop-opacity=".14"/><stop offset="100%" stop-color="#168453" stop-opacity="0"/></linearGradient><linearGradient id="dashCreditFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#4d91bd" stop-opacity=".12"/><stop offset="100%" stop-color="#4d91bd" stop-opacity="0"/></linearGradient></defs>'+grid+'<path d="'+debitArea+'" class="chart-area debit"/><path d="'+creditArea+'" class="chart-area credit"/><path d="'+path('debit')+'" class="chart-line debit"/><path d="'+path('credit')+'" class="chart-line credit"/>'+points('debit')+points('credit')+labels+'</svg><div class="dashboard-chart-note">Nominal menggunakan skala rupiah linear. Arahkan kursor atau pilih titik untuk melihat nilai harian lengkap; transaksi bernilai besar dapat memengaruhi jarak visual titik lainnya.</div>';
}
function renderDashboardNetChart(host,rows){
 const values=rows.map(r=>({day:r.day,label:r.label,value:r.debit-r.credit}));
 if(!values.some(x=>x.value)){host.innerHTML=chartSvgEmpty('Belum ada selisih mutasi Debit dan Kredit pada periode ini.');return}
 const W=900,H=220,L=82,R=22,T=18,B=34,PW=W-L-R,PH=H-T-B,max=Math.max(1,...values.map(x=>Math.abs(x.value)))*1.12,zero=T+PH/2;
 const y=v=>zero-(v/max)*(PH/2),step=PW/values.length,bw=Math.max(3,Math.min(18,step*.48));
 let grid='<line x1="'+L+'" y1="'+zero+'" x2="'+(W-R)+'" y2="'+zero+'" class="chart-zero-line"/>';
 for(let k=-2;k<=2;k++){const v=max*k/2,yy=y(v);if(k!==0)grid+='<line x1="'+L+'" y1="'+yy+'" x2="'+(W-R)+'" y2="'+yy+'" class="chart-gridline"/>';grid+='<text x="'+(L-12)+'" y="'+(yy+4)+'" text-anchor="end" class="chart-axis-label">'+esc(chartCompact(v).replace('Rp ',''))+'</text>'}
 let bars='',labels='';values.forEach((r,i)=>{const cx=L+i*step+step/2,yy=y(r.value),top=Math.min(zero,yy),height=Math.max(1,Math.abs(zero-yy));bars+='<rect x="'+(cx-bw/2)+'" y="'+top+'" width="'+bw+'" height="'+height+'" rx="3" class="chart-net-bar '+(r.value>=0?'positive':'negative')+'"><title>'+esc(r.label)+' · Selisih Debit - Kredit: '+esc(money(r.value))+'</title></rect>';if(i===0||i===values.length-1||(i+1)%5===0)labels+='<text x="'+cx+'" y="'+(H-11)+'" text-anchor="middle" class="chart-axis-label">'+r.day+'</text>'});
 host.innerHTML='<svg class="dashboard-svg-chart dashboard-net-svg" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Grafik selisih Debit dikurangi Kredit per hari">'+grid+bars+labels+'</svg><div class="dashboard-chart-note">Nilai positif berarti Debit lebih besar; nilai negatif berarti Kredit lebih besar. Arahkan kursor pada batang untuk melihat nominal selisih.</div>';
}
function renderDashboardActivityChart(host,rows){
 const max=Math.max(1,...rows.flatMap(x=>[x.posted,x.drafts])),W=720,H=250,L=36,R=16,T=18,B=38,PW=W-L-R,PH=H-T-B,step=PW/rows.length,bw=Math.max(3,Math.min(9,step*.27));
 let grid='';for(let k=0;k<=4;k++){const v=Math.ceil(max*k/4),yy=T+PH-(v/max)*PH;grid+='<line x1="'+L+'" y1="'+yy+'" x2="'+(W-R)+'" y2="'+yy+'" class="chart-gridline"/><text x="'+(L-8)+'" y="'+(yy+4)+'" text-anchor="end" class="chart-axis-label">'+v+'</text>'}
 let bars='',labels='';rows.forEach((r,i)=>{const cx=L+i*step+step/2,h1=r.posted/max*PH,h2=r.drafts/max*PH;bars+='<rect x="'+(cx-bw-1)+'" y="'+(T+PH-h1)+'" width="'+bw+'" height="'+h1+'" rx="2" class="chart-bar posted"><title>'+esc(r.label)+' · POSTED '+r.posted+'</title></rect><rect x="'+(cx+1)+'" y="'+(T+PH-h2)+'" width="'+bw+'" height="'+h2+'" rx="2" class="chart-bar draft"><title>'+esc(r.label)+' · DRAFT '+r.drafts+'</title></rect>'+(r.posted?'<text x="'+(cx-bw/2-1)+'" y="'+Math.max(T+9,T+PH-h1-5)+'" text-anchor="middle" class="chart-value-label">'+r.posted+'</text>':'')+(r.drafts?'<text x="'+(cx+bw/2+1)+'" y="'+Math.max(T+9,T+PH-h2-5)+'" text-anchor="middle" class="chart-value-label">'+r.drafts+'</text>':'');if(i===0||i===rows.length-1||(i+1)%5===0)labels+='<text x="'+cx+'" y="'+(H-12)+'" text-anchor="middle" class="chart-axis-label">'+(i+1)+'</text>'});
 host.innerHTML='<svg class="dashboard-svg-chart" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" aria-hidden="true">'+grid+bars+labels+'</svg>';
}
function renderDashboardBudgetChart(host,year){
 const budgets=(state.annualBudgets||[]).filter(x=>Number(x.year)===Number(year));
 if(!budgets.length){host.innerHTML=chartSvgEmpty('Belum ada anggaran tahunan untuk '+year+'.');return}
 const codes=new Set(budgets.map(x=>String(x.accountCode))),months=Array.from({length:12},(_,i)=>({label:BUDGET_MONTHS[i].slice(0,3),budget:budgets.reduce((n,b)=>n+Number(b.monthly?.[i]||0),0),actual:0}));
 (state.journals||[]).filter(j=>isPostedJournal(j)&&String(j.date||'').slice(0,4)===String(year)).forEach(j=>(Array.isArray(j.lines)?j.lines:[]).forEach(l=>{const code=String(l.code??'');if(!codes.has(code))return;const d=Number(l.debit||0),c=Number(l.credit||0);if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||(d>0&&c>0)||(!d&&!c))return;const m=Number(String(j.date||'').slice(5,7))-1;if(m>=0&&m<12)months[m].actual+=d-c}));
 const W=720,H=250,L=42,R=14,T=18,B=38,PW=W-L-R,PH=H-T-B,step=PW/12,max=Math.max(1,...months.map(x=>Math.max(x.budget,x.actual,0)))*1.12,min=Math.min(0,...months.map(x=>x.actual)),range=max-min||1,y=v=>T+(max-v)/range*PH,zero=y(0),bw=Math.max(5,Math.min(14,step*.27));
 let grid='';for(let k=0;k<=4;k++){const v=min+(max-min)*k/4,yy=y(v);grid+='<line x1="'+L+'" y1="'+yy+'" x2="'+(W-R)+'" y2="'+yy+'" class="chart-gridline"/><text x="'+(L-7)+'" y="'+(yy+4)+'" text-anchor="end" class="chart-axis-label">'+esc(chartCompact(v).replace('Rp ',''))+'</text>'}
 let bars='',labels='';months.forEach((m,i)=>{const cx=L+i*step+step/2,by=y(m.budget),ay=y(m.actual);bars+='<rect x="'+(cx-bw-1)+'" y="'+Math.min(by,zero)+'" width="'+bw+'" height="'+Math.max(1,Math.abs(zero-by))+'" rx="2" class="chart-bar budget"><title>'+m.label+' · Anggaran '+esc(money(m.budget))+'</title></rect><rect x="'+(cx+1)+'" y="'+Math.min(ay,zero)+'" width="'+bw+'" height="'+Math.max(1,Math.abs(zero-ay))+'" rx="2" class="chart-bar actual"><title>'+m.label+' · Realisasi bersih '+esc(money(m.actual))+'</title></rect>';labels+='<text x="'+cx+'" y="'+(H-12)+'" text-anchor="middle" class="chart-axis-label">'+m.label+'</text>'});
 host.innerHTML='<svg class="dashboard-svg-chart" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" aria-hidden="true">'+grid+'<line x1="'+L+'" y1="'+zero+'" x2="'+(W-R)+'" y2="'+zero+'" class="chart-zero-line"/>'+bars+labels+'</svg><div class="dashboard-chart-data-table"><table><thead><tr><th>Bulan</th><th>Anggaran</th><th>Realisasi</th><th>Selisih</th></tr></thead><tbody>'+months.map(m=>'<tr><td>'+m.label+'</td><td class="num">'+money(m.budget)+'</td><td class="num">'+money(m.actual)+'</td><td class="num">'+money(m.budget-m.actual)+'</td></tr>').join('')+'</tbody></table></div><div class="dashboard-chart-note">Realisasi bersih dapat bernilai negatif bila kredit melebihi debit pada akun yang dianggarkan.</div>';
}
function renderDashboardCharts(period){
 const [year,month]=period.split('-').map(Number),days=new Date(year,month,0).getDate(),daily=Array.from({length:days},(_,i)=>({day:i+1,label:String(i+1).padStart(2,'0'),debit:0,credit:0,posted:0,drafts:0}));
 (state.journals||[]).filter(j=>String(j.date||'').slice(0,7)===period).forEach(j=>{const date=String(j.date||''),day=Number(date.slice(8,10)),r=daily[day-1];if(!r)return;if(isPostedJournal(j)){r.posted++;(Array.isArray(j.lines)?j.lines:[]).forEach(l=>{const d=Number(l.debit||0),c=Number(l.credit||0);if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||(d>0&&c>0)||(!d&&!c))return;r.debit+=d;r.credit+=c})}else if(String(j.status||'').toLowerCase()==='draft')r.drafts++});
 renderDashboardLineChart($('dash-chart-trend'),daily);renderDashboardNetChart($('dash-chart-net'),daily);renderDashboardActivityChart($('dash-chart-activity'),daily);renderDashboardBudgetChart($('dash-chart-budget'),year);
}

function renderDashboard(){
 ensurePeriodControl();
 const period=state.periodControl.activePeriod,totals=periodTotals(period),periodRec=periodRecord(period),closed=periodRec.status==='closed';
 $('dash-period-picker').value=period;
 $('dash-period-state').textContent=closed?'Periode ditutup':'Periode terbuka · transaksi dapat dicatat';
 $('stat-debit').textContent=money(totals.journalDebit);
 $('stat-credit').textContent=money(totals.journalCredit);
 $('stat-journals').textContent=totals.posted.toLocaleString('id-ID');
 $('stat-drafts').textContent=totals.drafts.toLocaleString('id-ID');
 const checks=[
  {label:'Jurnal POSTED seimbang',count:totals.unbalancedJournals,go:'journal-list'},
  {label:'Referensi SANDI tidak ditemukan',count:totals.missingAccounts,go:'accounts'},
  {label:'Struktur jurnal tidak valid',count:totals.invalidJournals,go:'validation'},
  {label:'Saldo awal duplikat',count:totals.duplicateOpenings,go:'opening-balances'},
  {label:'Saldo awal tidak valid',count:totals.invalidOpenings,go:'opening-balances'}
 ];
 const issueCount=checks.reduce((n,x)=>n+x.count,0),allClear=issueCount===0&&Math.abs(totals.difference)<0.005;
 $('dash-integrity-badge').textContent=allClear?'TERKENDALI':'PERLU PEMERIKSAAN';
 $('dash-integrity-badge').className='tag '+(allClear?'np-ok':'np-warn');
 $('dash-integrity-list').innerHTML=checks.map(x=>'<button type="button" class="dashboard-integrity-item" data-go="'+x.go+'"><span>'+esc(x.label)+'</span><b class="'+(x.count?'dashboard-issue':'dashboard-clear')+'">'+x.count.toLocaleString('id-ID')+'</b><small>'+(x.count?'Perlu ditinjau':'Tidak ditemukan')+'</small></button>').join('')+
  '<div class="dashboard-integrity-item dashboard-balance-item"><span>Selisih neraca saldo</span><b class="'+(Math.abs(totals.difference)<0.005?'dashboard-clear':'dashboard-issue')+'">'+money(totals.difference)+'</b><small>'+(Math.abs(totals.difference)<0.005?'Debit dan kredit seimbang':'Periksa Neraca Percobaan')+'</small></div>';
 $('dash-integrity-note').textContent=totals.noteDrafts?totals.noteDrafts+' Nota Debet Draft belum diposting atau dibatalkan.':'Kontrol tidak mengubah data; tindak lanjut dilakukan pada modul sumber.';
 $('dash-period-status').textContent=closed?'DITUTUP':'TERBUKA';
 $('dash-period-status').className=closed?'dashboard-issue':'dashboard-clear';
 $('dash-backup-status').textContent=backupDirectoryHandle?'Folder terhubung · verifikasi izin di menu Backup':'Belum terhubung';
 $('dash-backup-status').className=backupDirectoryHandle?'dashboard-neutral':'dashboard-issue';
 $('dash-account-status').textContent=(state.accounts||[]).length.toLocaleString('id-ID')+' akun';
 $('dash-opening-status').textContent=totals.openings.toLocaleString('id-ID')+' entri';
 renderDashboardCharts(period);
 const recent=(state.journals||[]).filter(j=>String(j.date||'').slice(0,7)===period).slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||String(b.number||'').localeCompare(String(a.number||''))).slice(0,7);
 $('recent-journals').innerHTML=recent.length?'<div class="table-wrap"><table class="dashboard-recent-list"><thead><tr><th>Tanggal</th><th>No. Bukti</th><th>Keterangan</th><th>Status</th><th>Baris</th><th>Total Debit</th><th>Total Kredit</th></tr></thead><tbody>'+recent.map(j=>{const lines=Array.isArray(j.lines)?j.lines:[],d=lines.reduce((n,l)=>n+Number(l.debit||0),0),c=lines.reduce((n,l)=>n+Number(l.credit||0),0),status=isPostedJournal(j)?'POSTED':String(j.status||'DRAFT').toUpperCase();return '<tr><td>'+esc(fmtDate(j.date))+'</td><td><b>'+esc(j.number||'—')+'</b></td><td class="dashboard-recent-desc">'+esc(j.description||'—')+'</td><td><span class="tag '+(isPostedJournal(j)?'np-ok':'np-warn')+'">'+esc(status)+'</span></td><td class="num">'+lines.length+'</td><td class="num">'+money(d)+'</td><td class="num">'+money(c)+'</td></tr>'}).join('')+'</tbody></table></div>':'<div class="empty"><div class="empty-state"><span class="empty-state-icon"><i data-lucide="list"></i></span><strong>Belum ada aktivitas jurnal pada periode ini</strong><p>Jurnal yang dibuat pada periode aktif akan muncul di sini.</p></div></div>';
 window.lucide?.createIcons($('recent-journals'));
}
function accountOptions(selected=''){return '<option value="">Pilih akun</option>'+state.accounts.map(a=>'<option value="'+esc(a.code)+'" '+(a.code===selected?'selected':'')+'>'+esc(a.code)+' — '+esc(a.name)+'</option>').join('')}
function addJournalLine(line={}){
 const tr=document.createElement('tr');tr.className='entry-row';
 const legacyDebit=Number(line.debit||0),legacyCredit=Number(line.credit||0),legacyConflict=legacyDebit>0&&legacyCredit>0;
 const signed=legacyConflict?'':legacyDebit-legacyCredit;
 tr.dataset.legacyConflict=legacyConflict?'1':'0';
 tr.innerHTML='<td><select class="line-code">'+accountOptions(line.code||'')+'</select></td><td class="line-account-name">'+esc((state.accounts.find(a=>a.code===line.code)||{}).name||'—')+'</td><td><input class="line-note" placeholder="Keterangan baris" value="'+esc(line.note||'')+'"></td><td><input class="amount line-amount" type="number" step="0.01" inputmode="decimal" placeholder="Positif = Debit · Negatif = Kredit" value="'+(signed||'')+'" aria-label="Nominal positif untuk debit, negatif untuk kredit"></td><td><button class="icon-btn remove-line" type="button">×</button></td>';
 tr.querySelector('.line-code').onchange=()=>{const a=state.accounts.find(x=>x.code===tr.querySelector('.line-code').value);tr.querySelector('.line-account-name').textContent=a?a.name:'—';updateJournalBudgetPreview()};
 tr.querySelector('.line-amount').addEventListener('input',()=>{tr.dataset.legacyConflict='0';updateJournalTotals()});
 tr.querySelector('.line-note').addEventListener('input',updateJournalTotals);
 tr.querySelector('.remove-line').onclick=()=>{if($('journal-lines').children.length>2){tr.remove();updateJournalTotals()}else toast('Minimal dua baris akun diperlukan.')};
 $('journal-lines').appendChild(tr);updateJournalTotals();
}
function nextJournalNumber(date){
 const year=String(date||'').slice(0,4);if(!/^\d{4}$/.test(year))return '';
 let max=0;for(const j of state.journals||[]){const m=String(j.number||'').trim().match(/^JU\/(\d+)\/(\d{4})$/i);if(m&&m[2]===year)max=Math.max(max,Number(m[1])||0)}
 let seq=max+1,candidate='';do{candidate='JU/'+String(seq).padStart(3,'0')+'/'+year;seq++}while((state.journals||[]).some(j=>String(j.number||'').trim().toLowerCase()===candidate.toLowerCase()));
 return candidate;
}
function setAutomaticJournalNumber(){if(!journalNumberAuto)return;const next=nextJournalNumber($('j-date').value);if(next)$('j-number').value=next}
function renderJournalTemplates(){
 const select=$('journal-template-select');if(!select)return;const current=select.value;
 select.innerHTML='<option value="">Pilih template jurnal…</option>'+(state.journalTemplates||[]).map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join('');
 if((state.journalTemplates||[]).some(t=>t.id===current))select.value=current;
}
function saveJournalTemplate(){
 const name=prompt('Nama template jurnal:');if(name===null)return;const clean=name.trim();if(!clean)return toast('Nama template wajib diisi.');
 if((state.journalTemplates||[]).some(t=>String(t.name).toLowerCase()===clean.toLowerCase()))return toast('Nama template sudah digunakan.');
 const lines=[...document.querySelectorAll('.entry-row')].map(r=>({code:r.querySelector('.line-code').value,note:r.querySelector('.line-note').value.trim()})).filter(l=>l.code);
 if(!lines.length)return toast('Pilih minimal satu SANDI akun sebelum menyimpan template.');
 state.journalTemplates=Array.isArray(state.journalTemplates)?state.journalTemplates:[];
 state.journalTemplates.push({id:crypto.randomUUID(),name:clean,description:$('j-description').value.trim(),lines,createdAt:new Date().toISOString()});
 persist().then(()=>{renderJournalTemplates();toast('Template jurnal "'+clean+'" berhasil disimpan.')});
}
function applyJournalTemplate(){
 const id=$('journal-template-select').value,t=(state.journalTemplates||[]).find(x=>x.id===id);if(!t)return toast('Pilih template jurnal terlebih dahulu.');
 if(!confirm('Terapkan template "'+t.name+'"? Baris input saat ini akan diganti. Nominal debit/kredit diatur ulang menjadi kosong.'))return;
 $('journal-lines').innerHTML='';(t.lines||[]).forEach(l=>addJournalLine({code:l.code,note:l.note,debit:0,credit:0}));
 if(t.description)$('j-description').value=t.description;
 updateJournalTotals();toast('Template "'+t.name+'" diterapkan. Periksa kembali akun dan nominal sebelum menyimpan.');
}
function formatAttachmentSize(bytes){return bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.max(1,Math.round(bytes/1024))+' KB'}
function renderJournalAttachments(){
 const host=$('journal-attachment-list');if(!host)return;const files=pendingJournalAttachments||[];
 host.innerHTML=files.length?files.map(f=>'<span class="journal-attachment-item"><a href="'+f.dataUrl+'" download="'+esc(f.name)+'" title="Buka atau unduh lampiran">'+esc(f.name)+'</a><small>'+formatAttachmentSize(f.size)+'</small><button type="button" class="journal-attachment-remove" data-attachment-id="'+esc(f.id)+'" aria-label="Hapus lampiran">×</button></span>').join(''):'<span class="journal-attachment-empty">Belum ada lampiran.</span>';
 host.querySelectorAll('.journal-attachment-remove').forEach(b=>b.onclick=()=>{pendingJournalAttachments=pendingJournalAttachments.filter(f=>f.id!==b.dataset.attachmentId);renderJournalAttachments()});
}
function readJournalFile(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(reader.error||new Error('File tidak dapat dibaca.'));reader.readAsDataURL(file)})}
async function addJournalAttachments(files){
 const selected=[...files];if(!selected.length)return;
 for(const file of selected){
  if(pendingJournalAttachments.length>=5){setMessage('journal-message','Maksimal 5 lampiran per jurnal.','bad');break}
  if(file.size>5*1024*1024){setMessage('journal-message','Lampiran "'+file.name+'" melebihi batas 5 MB per file.','bad');continue}
  const total=pendingJournalAttachments.reduce((n,f)=>n+Number(f.size||0),0);
  if(total+file.size>15*1024*1024){setMessage('journal-message','Total lampiran maksimal 15 MB per jurnal.','bad');break}
  try{const dataUrl=await readJournalFile(file);pendingJournalAttachments.push({id:crypto.randomUUID(),name:file.name,type:file.type||'application/octet-stream',size:file.size,dataUrl})}
  catch(e){setMessage('journal-message','Gagal membaca "'+file.name+'": '+e.message,'bad')}
 }
 renderJournalAttachments();$('journal-attachments').value='';
}
function resetJournalForm(){editingId=null;journalNumberAuto=true;pendingJournalAttachments=[];ensurePeriodControl();$('j-date').value=state.periodControl.activePeriod+'-01';$('j-number').value='';$('j-description').value='';$('journal-lines').innerHTML='';addJournalLine();addJournalLine();setAutomaticJournalNumber();$('journal-template-select').value='';$('journal-attachments').value='';renderJournalAttachments();$('save-journal').textContent='Simpan sebagai Draft';$('post-journal').textContent='Posting Jurnal';$('post-journal').disabled=false;setMessage('journal-message','Simpan sebagai Draft untuk dilanjutkan nanti, atau Posting Jurnal setelah debit dan kredit seimbang.')}
function updateJournalTotals(){const rows=[...document.querySelectorAll('.entry-row')];let d=0,c=0;rows.forEach(r=>{if(r.dataset.legacyConflict==='1')return;const v=Number(r.querySelector('.line-amount')?.value||0);if(v>0)d+=v;else if(v<0)c+=Math.abs(v)});$('sum-debit').textContent=money(d);$('sum-credit').textContent=money(c);$('sum-diff').textContent=money(Math.abs(d-c));$('sum-diff').style.color=Math.abs(d-c)<.005?'#176c45':'#b34444';updateJournalBudgetPreview()}
const BUDGET_MONTHS=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
function findBudget(y,code){return (state.annualBudgets||[]).find(x=>Number(x.year)===Number(y)&&String(x.accountCode)===String(code))}
function budgetPostedNet(y,m,code){let n=0;for(const x of state.journals){if(x.status!=='posted'||String(x.date||'').slice(0,7)!==y+'-'+String(m).padStart(2,'0'))continue;for(const l of x.lines||[])if(String(l.code)===String(code))n+=Number(l.debit||0)-Number(l.credit||0)}return n}
function updateJournalBudgetPreview(){const host=$('journal-budget-content');if(!host)return;const d=$('j-date').value,y=Number(d.slice(0,4)),m=Number(d.slice(5,7));if(!y||!m){host.innerHTML='<div class="budget-empty">Tanggal jurnal belum valid.</div>';return}const draft=new Map();document.querySelectorAll('#journal-lines .entry-row').forEach(r=>{const code=r.querySelector('.line-code').value;if(code&&r.dataset.legacyConflict!=='1')draft.set(code,(draft.get(code)||0)+Number(r.querySelector('.line-amount')?.value||0))});const codes=[...draft.keys()].filter(code=>findBudget(y,code));if(!codes.length){host.innerHTML='<div class="budget-empty">Belum ada SANDI terpilih yang memiliki anggaran '+BUDGET_MONTHS[m-1]+' '+y+'.</div>';return}host.innerHTML='<div class="journal-budget-grid">'+codes.map(code=>{const b=findBudget(y,code),a=state.accounts.find(x=>x.code===code),limit=Number(b.monthly?.[m-1]||0),actual=budgetPostedNet(y,m,code),input=draft.get(code)||0,remain=limit-actual-input,pct=limit?(actual+input)/limit*100:0,level=remain<0?'over':pct>=80?'warn':'safe';return '<article class="journal-budget-card '+level+'"><div class="journal-budget-card-top"><div><b>'+esc(code)+'</b><span>'+esc(a?.name||'')+'</span></div><em class="budget-state '+level+'">'+(level==='over'?'Melebihi anggaran':level==='warn'?'Mendekati batas':'Aman')+'</em></div><div class="journal-budget-metrics"><div><small>Anggaran bulan ini</small><strong>'+money(limit)+'</strong></div><div><small>Realisasi POSTED</small><strong>'+money(actual)+'</strong></div><div><small>Input saat ini</small><strong>'+money(input)+'</strong></div><div class="remaining"><small>Sisa setelah input</small><strong>'+money(remain)+'</strong></div></div><div class="budget-progress"><span style="width:'+Math.max(0,Math.min(100,pct))+'%"></span></div><small class="budget-usage">Penggunaan termasuk input: '+pct.toFixed(1).replace('.',',')+'%</small></article>'}).join('')+'</div><div class="budget-footnote">Simulasi belum mengubah anggaran. Realisasi hanya dari jurnal POSTED; kredit pada SANDI yang sama mengurangi realisasi bersih.</div>'}
function renderBudgetMonths(v=Array(12).fill(0)){$('budget-month-grid').innerHTML=BUDGET_MONTHS.map((m,i)=>'<label>'+m+'<input class="budget-month-value" type="number" min="0" step="1" value="'+Number(v[i]||0)+'"></label>').join('');document.querySelectorAll('.budget-month-value').forEach(x=>x.oninput=budgetValidation)}
function budgetMonths(){return [...document.querySelectorAll('.budget-month-value')].map(x=>Number(x.value||0))}
function budgetValidation(){const annual=Number($('budget-annual').value||0),sum=budgetMonths().reduce((a,b)=>a+b,0),ok=annual>0&&Math.abs(annual-sum)<.005&&$('budget-account').value&&Number.isInteger(Number($('budget-year').value));$('budget-validation').className='budget-validation '+(ok?'good':'warn');$('budget-validation').textContent='Distribusi bulanan: '+money(sum)+' · Anggaran tahunan: '+money(annual)+' · '+(ok?'Seimbang':'Belum seimbang');$('budget-save').disabled=!ok}
function resetBudget(){ $('budget-year').value=new Date().getFullYear();$('budget-account').disabled=false;$('budget-account').value='';$('budget-account-name').value='';$('budget-annual').value='';$('budget-form-title').textContent='Buat Anggaran Akun';$('budget-save').textContent='Simpan Anggaran';renderBudgetMonths();budgetValidation();editingBudget=null}
let editingBudget=null;
function editBudget(y,code){const b=findBudget(y,code);if(!b)return;editingBudget=y+'|'+code;$('budget-year').value=y;$('budget-account').value=code;$('budget-account').disabled=true;$('budget-account-name').value=(state.accounts.find(x=>x.code===code)||{}).name||'';$('budget-annual').value=b.annual;$('budget-form-title').textContent='Edit Anggaran '+code;$('budget-save').textContent='Simpan Perubahan';renderBudgetMonths(b.monthly);budgetValidation();$('page-annual-budget').scrollIntoView({behavior:'smooth'})}
function realizedYear(y,code){let n=0;for(const x of state.journals){if(x.status!=='posted'||String(x.date||'').slice(0,4)!==String(y))continue;for(const l of x.lines||[])if(String(l.code)===String(code))n+=Number(l.debit||0)-Number(l.credit||0)}return n}
function renderAnnualBudgets(){const y=Number($('budget-filter-year').value||new Date().getFullYear()),q=$('budget-search').value.toLowerCase().trim(),items=(state.annualBudgets||[]).filter(x=>Number(x.year)===y&&((x.accountCode+' '+((state.accounts.find(a=>a.code===x.accountCode)||{}).name||'')).toLowerCase().includes(q)));$('budget-rows').innerHTML=items.length?items.map(b=>{const actual=realizedYear(y,b.accountCode),remain=b.annual-actual,pct=b.annual?actual/b.annual*100:0;return '<tr><td><b>'+esc(b.accountCode)+'</b></td><td>'+esc((state.accounts.find(a=>a.code===b.accountCode)||{}).name||'—')+'</td><td class="num">'+money(b.annual)+'</td><td class="num">'+money(actual)+'</td><td class="num '+(remain<0?'budget-negative':'budget-positive')+'">'+money(remain)+'</td><td><span class="budget-percent">'+pct.toFixed(1)+'%</span></td><td><button class="btn edit-budget" data-code="'+esc(b.accountCode)+'">Edit</button> <button class="icon-btn delete-budget" data-code="'+esc(b.accountCode)+'">×</button></td></tr>'}).join(''):'<tr><td colspan="7" class="empty">Belum ada anggaran untuk tahun '+y+'.</td></tr>';document.querySelectorAll('.edit-budget').forEach(b=>b.onclick=()=>editBudget(y,b.dataset.code));document.querySelectorAll('.delete-budget').forEach(b=>b.onclick=async()=>{if(!confirm('Hapus anggaran SANDI '+b.dataset.code+' tahun '+y+'?'))return;state.annualBudgets=state.annualBudgets.filter(x=>!(Number(x.year)===y&&x.accountCode===b.dataset.code));await persist();renderAnnualBudgets();updateJournalBudgetPreview()});const tb=items.reduce((s,x)=>s+Number(x.annual||0),0),ta=items.reduce((s,x)=>s+realizedYear(y,x.accountCode),0);$('budget-summary').innerHTML='<article><span>Total anggaran</span><b>'+money(tb)+'</b><small>'+items.length+' SANDI akun</small></article><article><span>Total realisasi</span><b>'+money(ta)+'</b><small>Jurnal POSTED '+y+'</small></article><article><span>Sisa anggaran</span><b class="'+(tb-ta<0?'budget-negative':'')+'">'+money(tb-ta)+'</b><small>Anggaran dikurangi realisasi bersih</small></article><article><span>Penggunaan</span><b>'+(tb?(ta/tb*100).toFixed(1):'0')+'%</b><small>Akumulasi tahunan</small></article>'}

let pendingBudgetImport=null;
const budgetImportMonths=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
function budgetHeaderMap(row){return row.map(x=>norm(x))}
function budgetSheetRows(wb,name){const sn=wb.SheetNames.find(x=>norm(x)===norm(name));if(!sn)throw Error('Sheet '+name+' tidak ditemukan.');return XLSX.utils.sheet_to_json(wb.Sheets[sn],{header:1,defval:'',raw:true})}
function parseBudgetWorkbook(wb){
 const annualRows=budgetSheetRows(wb,'Anggaran_Tahunan'),monthlyRows=budgetSheetRows(wb,'Anggaran_Bulanan');
 const findHeader=(rows,required)=>{for(let i=0;i<Math.min(rows.length,20);i++){const h=budgetHeaderMap(rows[i]);if(required.every(k=>h.includes(norm(k))))return {index:i,headers:h}}throw Error('Header tidak sesuai pada sheet anggaran.')};
 const ah=findHeader(annualRows,['Tahun','SANDI','Anggaran_Tahunan']),mh=findHeader(monthlyRows,['Tahun','SANDI',...budgetImportMonths]);
 const col=(h,k)=>h.indexOf(norm(k)),annualMap=new Map(),monthlyMap=new Map(),errors=[];
 for(let i=ah.index+1;i<annualRows.length;i++){const r=annualRows[i],year=Number(r[col(ah.headers,'Tahun')]),code=String(r[col(ah.headers,'SANDI')]??'').trim(),amount=Number(r[col(ah.headers,'Anggaran_Tahunan')]);if(!year&&!code&&!amount)continue;const key=year+'|'+code;if(!Number.isInteger(year)||year<2000||year>2100||!code||!Number.isFinite(amount)||amount<=0){errors.push('Anggaran_Tahunan baris '+(i+1)+': Tahun, SANDI, atau nominal tidak valid.');continue}if(annualMap.has(key)){errors.push('Anggaran_Tahunan duplikat: '+key);continue}annualMap.set(key,{year,code,annual:amount,note:String(r[col(ah.headers,'Keterangan')]??'')})}
 for(let i=mh.index+1;i<monthlyRows.length;i++){const r=monthlyRows[i],year=Number(r[col(mh.headers,'Tahun')]),code=String(r[col(mh.headers,'SANDI')]??'').trim();if(!year&&!code)continue;const key=year+'|'+code,monthly=budgetImportMonths.map(m=>Number(r[col(mh.headers,m)]??0));if(!Number.isInteger(year)||year<2000||year>2100||!code||monthly.some(x=>!Number.isFinite(x)||x<0)){errors.push('Anggaran_Bulanan baris '+(i+1)+': Tahun, SANDI, atau nominal bulanan tidak valid.');continue}if(monthlyMap.has(key)){errors.push('Anggaran_Bulanan duplikat: '+key);continue}monthlyMap.set(key,{monthly,note:String(r[col(mh.headers,'Keterangan')]??'')})}
 const items=[];for(const [key,a] of annualMap){const m=monthlyMap.get(key);if(!m){errors.push(key+': data distribusi bulanan tidak ditemukan.');continue}const sum=m.monthly.reduce((s,x)=>s+x,0);if(Math.abs(sum-a.annual)>.005){errors.push(key+': total bulanan '+money(sum)+' tidak sama dengan anggaran tahunan '+money(a.annual)+'.');continue}if(!state.accounts.some(x=>String(x.code)===a.code)){errors.push(key+': SANDI tidak ditemukan pada Master Akun.');continue}items.push({...a,monthly:m.monthly,note:a.note||m.note})}
 for(const key of monthlyMap.keys())if(!annualMap.has(key))errors.push(key+': data anggaran tahunan tidak ditemukan.');
 return {items,errors};
}
function renderBudgetImportPreview(result,fileName){
 pendingBudgetImport=result;const existing=result.items.filter(x=>findBudget(x.year,x.code)).length;
 $('budget-import-message').textContent=fileName+' · '+result.items.length+' data valid · '+existing+' akan memperbarui data lama · '+result.errors.length+' masalah.';
 $('budget-import-message').className='inline-message '+(result.errors.length?'bad':result.items.length?'good':'');
 $('budget-import-preview').hidden=false;
 $('budget-import-preview').innerHTML='<table><thead><tr><th>Tahun</th><th>SANDI</th><th>Nama Akun</th><th>Anggaran Tahunan</th><th>Total Bulanan</th><th>Status</th></tr></thead><tbody>'+result.items.map(x=>'<tr><td>'+x.year+'</td><td>'+esc(x.code)+'</td><td>'+esc((state.accounts.find(a=>a.code===x.code)||{}).name||'')+'</td><td class="num">'+money(x.annual)+'</td><td class="num">'+money(x.monthly.reduce((s,n)=>s+n,0))+'</td><td>'+(findBudget(x.year,x.code)?'Perbarui':'Baru')+'</td></tr>').join('')+(result.errors.length?'<tr><td colspan="6"><b>Temuan:</b><br>'+result.errors.map(esc).join('<br>')+'</td></tr>':'')+'</tbody></table>';
 $('budget-import-confirm').disabled=!result.items.length||result.errors.length>0;
}
let selectedBudgetFile=null;
$('budget-import-file').onchange=e=>{
 selectedBudgetFile=e.target.files?.[0]||null;
 pendingBudgetImport=null;
 $('budget-import-run').disabled=!selectedBudgetFile;
 $('budget-import-status').textContent=selectedBudgetFile?'File dipilih: '+selectedBudgetFile.name:'Belum ada file dipilih.';
 $('budget-import-panel').hidden=true;
};
$('budget-import-run').onclick=async()=>{
 const f=selectedBudgetFile;if(!f)return;
 $('budget-import-run').disabled=true;
 $('budget-import-panel').hidden=false;
 $('budget-import-message').textContent='Sedang memeriksa file anggaran...';
 try{
  if(!window.XLSX)throw Error('Mesin Excel belum tersedia.');
  if(/\.csv$/i.test(f.name))throw Error('Import anggaran menggunakan template Excel gabungan (.xlsx).');
  const wb=XLSX.read(await f.arrayBuffer(),{type:'array'});
  renderBudgetImportPreview(parseBudgetWorkbook(wb),f.name);
 }catch(err){
  pendingBudgetImport=null;$('budget-import-confirm').disabled=true;
  $('budget-import-message').textContent='Gagal membaca template: '+err.message;
  $('budget-import-message').className='inline-message bad';
  $('budget-import-preview').hidden=true;
 }finally{$('budget-import-run').disabled=false;}
};
$('budget-import-cancel').onclick=()=>{
 $('budget-import-panel').hidden=true;pendingBudgetImport=null;
 $('budget-import-file').value='';selectedBudgetFile=null;
 $('budget-import-status').textContent='Belum ada file dipilih.';
 $('budget-import-run').disabled=true;$('budget-import-confirm').disabled=true;
};
$('budget-import-confirm').onclick=async()=>{const batch=pendingBudgetImport;if(!batch?.items?.length||batch.errors.length)return;if(!requireImportPassword('Import Anggaran'))return;const replacements=batch.items.filter(x=>findBudget(x.year,x.code));if(replacements.length&&!confirm(replacements.length+' anggaran sudah ada dan akan diperbarui. Lanjutkan import?'))return;try{const now=new Date().toISOString();for(const x of batch.items){const old=findBudget(x.year,x.code),item={...(old||{}),year:x.year,accountCode:x.code,annual:x.annual,monthly:x.monthly,createdAt:old?.createdAt||now,updatedAt:now,revisions:[...(old?.revisions||[]),...(old?[{at:now,before:{annual:old.annual,monthly:old.monthly},after:{annual:x.annual,monthly:x.monthly},source:'IMPORT'}]:[])]};state.annualBudgets=old?state.annualBudgets.map(z=>z===old?item:z):[...state.annualBudgets,item]}await persist();const years=[...new Set([new Date().getFullYear(),...state.annualBudgets.map(x=>Number(x.year))])].sort((a,b)=>b-a);$('budget-filter-year').innerHTML=years.map(y=>'<option value="'+y+'">'+y+'</option>').join('');$('budget-filter-year').value=String(batch.items[0].year);renderAnnualBudgets();updateJournalBudgetPreview();$('budget-import-message').textContent=batch.items.length+' anggaran berhasil diimpor dan disimpan ke database lokal.';$('budget-import-message').className='inline-message good';$('budget-import-confirm').disabled=true;pendingBudgetImport=null;toast('Import anggaran berhasil.')}catch(err){$('budget-import-message').textContent='Import gagal: '+err.message;$('budget-import-message').className='inline-message bad'}};
function initAnnualBudget(){ $('budget-account').innerHTML='<option value="">Pilih SANDI akun</option>'+state.accounts.map(a=>'<option value="'+esc(a.code)+'">'+esc(a.code)+' — '+esc(a.name)+'</option>').join('');$('budget-account').onchange=()=>{$('budget-account-name').value=(state.accounts.find(a=>a.code===$('budget-account').value)||{}).name||'';budgetValidation()};$('budget-annual').oninput=budgetValidation;$('budget-distribute').onclick=()=>{const n=Number($('budget-annual').value||0);if(n<=0)return toast('Isi anggaran tahunan terlebih dahulu.');const q=Math.floor(n/12),r=n-q*12;renderBudgetMonths(Array.from({length:12},(_,i)=>q+(i<r?1:0)));budgetValidation()};$('budget-reset').onclick=resetBudget;$('budget-save').onclick=async()=>{const y=Number($('budget-year').value),code=$('budget-account').value,annual=Number($('budget-annual').value||0),monthly=budgetMonths(),sum=monthly.reduce((a,b)=>a+b,0);if(!code||!Number.isInteger(y)||y<2000||y>2100||annual<=0||monthly.some(x=>!Number.isFinite(x)||x<0)||Math.abs(sum-annual)>.005)return toast('Periksa SANDI, tahun, dan distribusi bulanan.');const old=findBudget(y,code);if(old&&!editingBudget)return toast('Anggaran sudah ada. Gunakan Edit.');const now=new Date().toISOString(),item={...(old||{}),year:y,accountCode:code,annual,monthly,createdAt:old?.createdAt||now,updatedAt:now,revisions:[...(old?.revisions||[]),...(old?[{at:now,before:{annual:old.annual,monthly:old.monthly},after:{annual,monthly}}]:[])]};state.annualBudgets=old?state.annualBudgets.map(x=>x===old?item:x):[...state.annualBudgets,item];await persist();if(![...$('budget-filter-year').options].some(o=>Number(o.value)===y))$('budget-filter-year').add(new Option(y,y));$('budget-filter-year').value=y;renderAnnualBudgets();resetBudget();updateJournalBudgetPreview();toast('Anggaran berhasil disimpan.')};const activeYear=Number((state.periodControl?.activePeriod||currentMonthKey()).slice(0,4));$('budget-filter-year').innerHTML=[...new Set([activeYear,...(state.annualBudgets||[]).map(x=>Number(x.year))])].sort((a,b)=>b-a).map(y=>'<option value="'+y+'">'+y+'</option>').join('');$('budget-filter-year').value=String(activeYear);$('budget-filter-year').onchange=renderAnnualBudgets;$('budget-search').oninput=renderAnnualBudgets;resetBudget();renderAnnualBudgets()}

let pendingBulkJournals=[];
function bulkDate(value){
 const s=String(value??'').trim();
 if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;
 let m=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
 if(m)return m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
 const n=Number(s);if(Number.isFinite(n)&&n>20000&&n<80000){const d=new Date(Date.UTC(1899,11,30)+n*86400000);return d.toISOString().slice(0,10)}
 return '';
}
function parseBulkJournalRows(rows){
 if(!rows.length)throw Error('File tidak memiliki data.');
 let hi=-1,cols={},format='';
 const aliases={date:['TANGGAL','DATE'],number:['NOBUKTI','NOMORBUKTI','BUKTI'],desc:['KETERANGAN','URAIAN','DESKRIPSI'],code:['SANDI','KODE','KODEAKUN','ACCOUNTCODE'],note:['KETERANGANBARIS','CATATANBARIS','URAIANBARIS'],debit:['DEBIT','MUTASIDB'],credit:['KREDIT','MUTASIKR'],amount:['NOMINAL','JUMLAHNOMINAL','SIGNEDAMOUNT']};
 for(let i=0;i<Math.min(rows.length,30);i++){
  const h=rows[i].map(norm),f={};for(const [k,n] of Object.entries(aliases))f[k]=h.findIndex(x=>n.includes(x));
  const hasDebit=f.debit>=0,hasCredit=f.credit>=0,hasAmount=f.amount>=0;
  if(f.date>=0&&f.number>=0&&f.code>=0&&((hasDebit&&hasCredit&&!hasAmount)||(!hasDebit&&!hasCredit&&hasAmount))){hi=i;cols=f;format=hasAmount?'signed':'debit-credit';break}
  if(f.date>=0&&f.number>=0&&f.code>=0&&(hasAmount&&(hasDebit||hasCredit)||hasDebit!==hasCredit))throw Error('Format kolom campuran atau tidak lengkap. Gunakan hanya DEBIT + KREDIT, atau hanya NOMINAL (+/−).');
 }
 if(hi<0)throw Error('Header wajib tidak lengkap. Wajib ada TANGGAL, NOBUKTI, SANDI, serta DEBIT dan KREDIT atau NOMINAL (+/−).');
 const parsed=[];rows.slice(hi+1).forEach((r,i)=>{
  if(!r.some(v=>String(v??'').trim()))return;
  const signed=format==='signed'?parseAmount(r[cols.amount]):null;
  parsed.push({date:bulkDate(r[cols.date]),number:String(r[cols.number]??'').trim(),description:String(cols.desc>=0?r[cols.desc]??'':'').trim(),code:String(r[cols.code]??'').trim(),note:String(cols.note>=0?r[cols.note]??'':'').trim(),debit:format==='signed'?Math.max(signed,0):parseAmount(r[cols.debit]),credit:format==='signed'?Math.max(-signed,0):parseAmount(r[cols.credit]),row:hi+i+2,sourceFormat:format});
 });
 if(!parsed.length)throw Error('Header ditemukan, tetapi tidak ada baris transaksi.');
 if(parsed.some(r=>r.sourceFormat!==format))throw Error('Format nominal tidak konsisten.');
 return parsed;
}
function validateBulkJournals(rows){
 const errors=[],warnings=[],groups=new Map(),known=new Set(state.accounts.map(a=>String(a.code)));
 rows.forEach(r=>{
  if(!isValidCalendarDate(r.date))errors.push('Baris '+r.row+': tanggal kalender tidak valid.');
  if(!r.number)errors.push('Baris '+r.row+': nomor bukti kosong.');
  if(!r.description)errors.push('Baris '+r.row+': keterangan jurnal kosong.');
  if(!r.code)errors.push('Baris '+r.row+': SANDI kosong.');
  else if(!known.has(r.code))warnings.push('SANDI '+r.code+' belum ada di Master Akun; tambahkan setelah import untuk penyesuaian.');
  if(!Number.isFinite(r.debit)||!Number.isFinite(r.credit)||r.debit<0||r.credit<0)errors.push('Baris '+r.row+': nilai debit/kredit tidak valid.');
  const key=r.date+'|'+r.number;if(!groups.has(key))groups.set(key,{date:r.date,number:r.number,description:r.description,lines:[],debit:0,credit:0});
  const g=groups.get(key);if(g.description!==r.description)errors.push('Nomor '+r.number+': keterangan berbeda dalam satu nomor bukti.');
  g.lines.push({code:r.code,note:r.note,debit:r.debit,credit:r.credit});g.debit+=Number.isFinite(r.debit)?r.debit:0;g.credit+=Number.isFinite(r.credit)?r.credit:0;
 });
 const prepared=[];for(const g of groups.values()){
  if(Math.abs(g.debit-g.credit)>.005)warnings.push(g.number+': belum seimbang (debit '+money(g.debit)+'; kredit '+money(g.credit)+'). Tetap disimpan sebagai Draft.');
  if(!g.lines.length)errors.push(g.number+': tidak memiliki baris transaksi.');
  if(state.journals.some(j=>j.number===g.number))errors.push(g.number+': nomor bukti sudah ada di Daftar Jurnal.');
  prepared.push({...g,id:crypto.randomUUID(),status:'draft',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
 }
 const activePeriod=state.periodControl?.activePeriod||currentMonthKey();
 prepared.forEach(j=>{
  const journalPeriod=String(j.date||'').slice(0,7);
  if(journalPeriod&&journalPeriod!==activePeriod){
   warnings.push('PERINGATAN PERIODE — '+j.number+' ('+j.date+'): transaksi berada pada '+periodLabel(journalPeriod)+', sedangkan periode kerja aktif adalah '+periodLabel(activePeriod)+'. Periksa tanggal sebelum menyimpan.');
  }
 });
 return {prepared,errors,warnings:[...new Set(warnings)]};
}
function showBulkPreview(rows){
 const result=validateBulkJournals(rows);pendingBulkJournals=result.errors.length?[]:result.prepared;
 $('bulk-journal-summary').textContent=rows.length+' baris · '+result.prepared.length+' nomor bukti';
 $('bulk-journal-detail').textContent=result.errors.length?'Ditemukan '+result.errors.length+' kesalahan. Perbaiki file sebelum menyimpan.':(result.warnings.length?'Ditemukan '+result.warnings.length+' catatan/peringatan. Periksa rincian sebelum menyimpan.':'Semua data lolos pemeriksaan.');
 const notes=[...result.errors.map(e=>'KESALAHAN: '+e),...result.warnings.map(w=>'CATATAN: '+w)];
 $('bulk-journal-errors').hidden=!notes.length;$('bulk-journal-errors').innerHTML=notes.length?'<b>Hasil pemeriksaan:</b><ul>'+notes.map(e=>'<li>'+esc(e)+'</li>').join('')+'</ul>':'';
 $('bulk-journal-preview-rows').innerHTML=rows.slice(0,100).map(r=>'<tr><td>'+esc(r.date||'—')+'</td><td>'+esc(r.number)+'</td><td>'+esc(r.description)+'</td><td>'+esc(r.code)+'</td><td>'+money(r.debit)+'</td><td>'+money(r.credit)+'</td></tr>').join('');
 $('bulk-journal-save').disabled=!!result.errors.length;$('bulk-journal-review').hidden=false;
 setMessage('bulk-journal-message',result.errors.length?'Validasi gagal. Tidak ada data yang disimpan.':(result.warnings.length?'Ada catatan/peringatan. Periksa rincian, terutama tanggal di luar Periode Kerja Aktif, sebelum menyimpan sebagai Draft.':'Validasi berhasil. Data siap disimpan sebagai Draft.'),result.errors.length?'bad':(result.warnings.length?'':'good'));
}
$('bulk-journal-file').onchange=e=>{const f=e.target.files?.[0];$('bulk-journal-file-name').textContent=f?f.name:'Belum ada file dipilih.';$('bulk-journal-preview').disabled=!f;pendingBulkJournals=[];$('bulk-journal-review').hidden=true};
$('bulk-journal-preview').onclick=async()=>{const f=$('bulk-journal-file').files?.[0];if(!f)return;try{let rows;if(/\.xlsx?$/i.test(f.name)){if(!window.XLSX)throw Error('Mesin Excel lokal belum siap.');const wb=XLSX.read(await f.arrayBuffer(),{type:'array',cellDates:false});let found=null;for(const name of wb.SheetNames){const data=XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:'',raw:true});try{parseBulkJournalRows(data);found=data;break}catch{}}if(!found)throw Error('Format kolom jurnal tidak ditemukan pada sheet Excel.');rows=parseBulkJournalRows(found)}else rows=parseBulkJournalRows(parseCSV(await f.text()));showBulkPreview(rows)}catch(err){pendingBulkJournals=[];$('bulk-journal-review').hidden=true;setMessage('bulk-journal-message','Gagal membaca file: '+err.message,'bad')}};
$('bulk-journal-save').onclick=async()=>{if(!pendingBulkJournals.length)return;if(pendingBulkJournals.some(j=>isPeriodLocked(String(j.date||'').slice(0,7)))){setMessage('bulk-journal-message','Import diblokir: file berisi tanggal pada periode yang sudah ditutup.','bad');return}if(!requireImportPassword('Import Jurnal Massal'))return;const otherPeriods=[...new Set(pendingBulkJournals.map(j=>String(j.date||'').slice(0,7)).filter(p=>p!==state.periodControl.activePeriod))];if(otherPeriods.length&&!confirm('File memuat transaksi di luar periode aktif ('+periodLabel(state.periodControl.activePeriod)+'): '+otherPeriods.map(periodLabel).join(', ')+'. Periode tujuan tetap harus terbuka. Lanjutkan import?'))return;const existing=new Set(state.journals.map(j=>j.number));if(pendingBulkJournals.some(j=>existing.has(j.number))){setMessage('bulk-journal-message','Ada nomor bukti yang sudah tersimpan. Periksa kembali file.','bad');return}try{state.journals.push(...pendingBulkJournals);await persist();const count=pendingBulkJournals.length;pendingBulkJournals=[];$('bulk-journal-review').hidden=true;$('bulk-journal-file').value='';$('bulk-journal-file-name').textContent='Belum ada file dipilih.';$('bulk-journal-preview').disabled=true;renderDashboard();renderJournals();setMessage('bulk-journal-message',count+' jurnal berhasil disimpan dan siap dilihat di Daftar Jurnal.','good');toast(count+' jurnal massal berhasil disimpan.');go('journal-list');const toggle=document.querySelector('[data-target="journal-list-content"]');if(toggle&&$('journal-list-content').hidden)toggle.click()}catch(err){setMessage('bulk-journal-message','Penyimpanan gagal: '+err.message,'bad')}};
$('bulk-journal-cancel').onclick=()=>{$('bulk-journal-review').hidden=true;pendingBulkJournals=[]};
$('bulk-journal-template').onclick=()=>exportXlsxSheet('Format-Import-Jurnal-Massal-Debit-Kredit-SBP.xlsx','Input Jurnal',[['TANGGAL','NOBUKTI','KETERANGAN','STATUS','SANDI','KETERANGAN BARIS','DEBIT','KREDIT'],['2026-10-01','JU/001/2026','Contoh transaksi','DRAFT','111.100','Kas bertambah',100000,0],['2026-10-01','JU/001/2026','Contoh transaksi','DRAFT','311.100','Modal disetor',0,100000]]);
$('bulk-journal-template-signed').onclick=()=>exportXlsxSheet('Format-Import-Jurnal-Massal-Nominal-SBP.xlsx','Input Jurnal',[['TANGGAL','NOBUKTI','KETERANGAN','SANDI','KETERANGAN BARIS','NOMINAL'],['2026-10-01','JU/001/2026','Contoh transaksi','111.100','Kas bertambah',100000],['2026-10-01','JU/001/2026','Contoh transaksi','311.100','Modal disetor',-100000]]);

$('add-line').onclick=()=>addJournalLine();$('clear-journal').onclick=resetJournalForm;
async function saveJournal(targetStatus){
 const date=$('j-date').value,number=$('j-number').value.trim(),description=$('j-description').value.trim();
 const rows=[...document.querySelectorAll('.entry-row')].map(r=>{const signed=Number(r.querySelector('.line-amount')?.value||0);return {code:r.querySelector('.line-code').value,note:r.querySelector('.line-note').value.trim(),debit:Math.max(signed,0),credit:Math.max(-signed,0),invalidLegacyConflict:r.dataset.legacyConflict==='1'}});
 if(!date||!number||!description){setMessage('journal-message','Tanggal, nomor bukti, dan keterangan wajib diisi.','bad');return}
 if(!isValidCalendarDate(date)){setMessage('journal-message','Tanggal jurnal tidak valid. Periksa tanggal, bulan, dan tahun.','bad');return}
 if(!periodGuard(date.slice(0,7),'menyimpan atau memposting jurnal'))return;
 warnActivePeriodMismatch(date,'jurnal');
 const numberKey=number.toLowerCase();if(state.journals.some(j=>String(j.number||'').trim().toLowerCase()===numberKey&&j.id!==editingId)){setMessage('journal-message','Nomor bukti sudah digunakan (tidak membedakan huruf besar/kecil atau spasi tepi).','bad');return}
 if(rows.some(x=>x.invalidLegacyConflict)){setMessage('journal-message','Ada baris Draft lama yang memiliki Debit dan Kredit sekaligus. Masukkan ulang nominal pada baris tersebut sebelum menyimpan.','bad');return}
 if(targetStatus==='posted'){
  const missingCodes=[...new Set(rows.map(x=>String(x.code||'').trim()).filter(code=>code&&!state.accounts.some(a=>String(a.code??'').trim()===code)))];
  if(missingCodes.length){setMessage('journal-message','Posting dibatalkan. SANDI berikut tidak ditemukan di Master Akun: '+missingCodes.slice(0,8).join(', ')+(missingCodes.length>8?' dan '+(missingCodes.length-8)+' lainnya.':'.')+' Tambahkan atau perbaiki Master Akun terlebih dahulu.','bad');return}
  if(rows.length<2||rows.some(x=>!String(x.code||'').trim()||!Number.isFinite(x.debit)||!Number.isFinite(x.credit)||(!x.debit&&!x.credit)||(x.debit&&x.credit)||x.debit<0||x.credit<0)){setMessage('journal-message','Untuk posting, setiap baris wajib memiliki SANDI Master Akun dan hanya satu nilai debit/kredit yang valid.','bad');return}
  const debit=rows.reduce((s,x)=>s+x.debit,0),credit=rows.reduce((s,x)=>s+x.credit,0);
  if(Math.abs(debit-credit)>.005){setMessage('journal-message','Jurnal belum seimbang. Selisih: '+money(Math.abs(debit-credit)),'bad');return}
 }else if(rows.some(x=>x.debit<0||x.credit<0||!Number.isFinite(x.debit)||!Number.isFinite(x.credit))){setMessage('journal-message','Nilai debit/kredit tidak boleh negatif atau tidak valid.','bad');return}
 const old=state.journals.find(j=>j.id===editingId);
 if(old&&!periodGuard(String(old.date||'').slice(0,7),'mengubah jurnal lama'))return;
  if(old&&old.status!=='draft'){setMessage('journal-message','Jurnal terposting tidak dapat diedit. Buat jurnal koreksi/pembalik.','bad');return}
 const persistedRows=rows.map(({code,note,debit,credit})=>({code,note,debit,credit}));
 const now=new Date().toISOString(),item={...(old||{}),id:editingId||crypto.randomUUID(),date,number,description,lines:persistedRows,status:targetStatus,attachments:pendingJournalAttachments.map(f=>({...f})),updatedAt:now,...(targetStatus==='posted'?{postedAt:now}:{})};
 if(!old)item.createdAt=now;
 if(old)state.journals=state.journals.map(j=>j.id===editingId?item:j);else state.journals.push(item);
 await persist();toast(targetStatus==='posted'?'Jurnal berhasil diposting. Form siap untuk jurnal berikutnya.':'Draft jurnal berhasil disimpan. Form siap untuk jurnal berikutnya.');resetJournalForm();renderDashboard();
}
$('save-journal').onclick=()=>saveJournal('draft');
$('post-journal').onclick=()=>saveJournal('posted');$('j-date').addEventListener('change',()=>{if(journalNumberAuto)setAutomaticJournalNumber();updateJournalBudgetPreview()});
$('j-number').addEventListener('input',()=>{journalNumberAuto=false});
$('journal-auto-number').onclick=()=>{journalNumberAuto=true;setAutomaticJournalNumber();toast('Nomor bukti otomatis diperbarui.')};
$('journal-template-save').onclick=saveJournalTemplate;$('journal-template-apply').onclick=applyJournalTemplate;
$('journal-attachments').addEventListener('change',e=>addJournalAttachments(e.target.files));
function exportJournalsXlsx(){const scope=$('journal-period-scope')?.value||'active',active=state.periodControl?.activePeriod||currentMonthKey(),items=state.journals.filter(j=>scope==='all'||String(j.date||'').slice(0,7)===active),rows=[['RUANG LINGKUP',scope==='all'?'SEMUA PERIODE':'PERIODE AKTIF '+active],[],['TANGGAL','NOBUKTI','KETERANGAN','STATUS','SANDI','KETERANGAN BARIS','DEBIT','KREDIT'],...items.flatMap(j=>(j.lines||[]).map(l=>[j.date,j.number,j.description,j.status==='draft'?'DRAFT':(j.status==='cancelled'?'DIBATALKAN / DIPECAH':'POSTED'),l.code,l.note,l.debit||0,l.credit||0]))];exportXlsxSheet('Daftar-Jurnal.xlsx','Daftar Jurnal',rows)}
function journalTable(items,actions=true,summaryItems=items){
 const posted=summaryItems.filter(j=>isPostedJournal(j));
 const totals=posted.reduce((t,j)=>{for(const l of (j.lines||[])){t.debit+=Number(l.debit||0);t.credit+=Number(l.credit||0)}return t},{debit:0,credit:0});
 totals.balance=totals.debit-totals.credit;
 const counts={posted:posted.length,draft:summaryItems.filter(j=>journalPrintStatus(j)==='draft').length,cancelled:summaryItems.filter(j=>journalPrintStatus(j)==='cancelled').length,unknown:summaryItems.filter(j=>journalPrintStatus(j)==='unknown').length};
 // Rekonsiliasi lintas tanggal berdasarkan nomor bukti dan status yang sama.
 // Draft tidak boleh mengimbangi jurnal POSTED.
 const voucherTotals=new Map();
 state.journals.forEach(j=>{
  const status=journalPrintStatus(j),number=String(j.number||'').trim().toLocaleLowerCase('id-ID');
  const key=(number||'__tanpa_nomor__:'+String(j.id||''))+'|'+status;
  const value=voucherTotals.get(key)||{debit:0,credit:0,count:0};
  (j.lines||[]).forEach(line=>{value.debit+=Number(line.debit||0);value.credit+=Number(line.credit||0)});
  value.count++;voucherTotals.set(key,value);
 });
 const rows=items.map(j=>{
  const d=(j.lines||[]).reduce((s,x)=>s+Number(x.debit||0),0),c=(j.lines||[]).reduce((s,x)=>s+Number(x.credit||0),0),bal=d-c,status=journalPrintStatus(j);
  const number=String(j.number||'').trim().toLocaleLowerCase('id-ID'),groupKey=(number||'__tanpa_nomor__:'+String(j.id||''))+'|'+status;
  const group=voucherTotals.get(groupKey)||{debit:d,credit:c,count:1},groupBalance=group.debit-group.credit;
  const groupHint=group.count>1?'<small class="journal-voucher-group">Gabungan '+group.count+' jurnal</small>':'';
  const groupBalanceHint='<small class="journal-voucher-group '+(Math.abs(groupBalance)<0.005?'balance-ok':'balance-warn')+'">Gabungan: '+money(groupBalance)+'</small>';
  const statusText={posted:'POSTED',draft:'DRAFT',cancelled:'DIBATALKAN / DIPECAH',unknown:'STATUS TIDAK DIKENAL'}[status];
  const details=(j.lines||[]).map(l=>'<tr><td>'+esc(l.code)+'</td><td>'+esc((state.accounts.find(a=>a.code===l.code)||{}).name||'—')+'</td><td>'+esc(l.note||'')+'</td><td class="num">'+money(l.debit)+'</td><td class="num">'+money(l.credit)+'</td></tr>').join('');
  return '<tr class="journal-main-row"><td>'+esc(fmtDate(j.date))+'</td><td><b>'+esc(j.number)+'</b>'+groupHint+'</td><td class="journal-description">'+esc(j.description)+'</td><td><span class="tag '+(status==='posted'?'np-ok':status==='draft'?'np-warn':'')+'">'+statusText+'</span></td><td class="num">'+(j.lines||[]).length+'</td><td class="num">'+money(d)+(group.count>1?'<small class="journal-voucher-group">Gabungan: '+money(group.debit)+'</small>':'')+'</td><td class="num">'+money(c)+(group.count>1?'<small class="journal-voucher-group">Gabungan: '+money(group.credit)+'</small>':'')+'</td><td class="num '+(Math.abs(bal)<0.005?'balance-ok':'balance-warn')+'">'+money(bal)+groupBalanceHint+'</td>'+(actions?'<td class="journal-actions"><button class="journal-icon-btn detail-journal" data-id="'+esc(j.id)+'" title="Lihat detail" aria-label="Lihat detail">⌄</button>'+(status==='draft'?'<button class="journal-icon-btn edit-journal" data-id="'+esc(j.id)+'" title="Edit Draft" aria-label="Edit Draft">✎</button><button class="journal-icon-btn danger delete-journal" data-id="'+esc(j.id)+'" title="Hapus Draft" aria-label="Hapus Draft">×</button>':(status==='posted'&&!j.reversedBy?'<button class="journal-icon-btn split-journal" data-id="'+esc(j.id)+'" title="Split menjadi beberapa bukti" aria-label="Split jurnal">⇄</button><button class="journal-icon-btn reverse-journal" data-id="'+esc(j.id)+'" title="Buat jurnal pembalik" aria-label="Buat jurnal pembalik">↶</button>':''))+'</td>':'')+'</tr>'+(actions?'<tr class="journal-detail-row" data-detail="'+esc(j.id)+'" hidden><td colspan="9"><div class="journal-detail-box"><b>Rincian akun · '+esc(j.number)+'</b><div class="table-wrap"><table class="journal-lines-table"><thead><tr><th>SANDI</th><th>Nama akun</th><th>Keterangan baris</th><th>Debit</th><th>Kredit</th></tr></thead><tbody>'+details+'</tbody></table></div></div></td></tr>':'');
 }).join('');
 const summary='<section class="journal-overview" aria-label="Ringkasan daftar jurnal"><div class="journal-overview-grid"><article class="journal-metric"><span>Total Debit <i>POSTED</i></span><b>'+money(totals.debit)+'</b><small>Akumulasi debit terposting</small></article><article class="journal-metric"><span>Total Kredit <i>POSTED</i></span><b>'+money(totals.credit)+'</b><small>Akumulasi kredit terposting</small></article><article class="journal-metric"><span>Selisih <i>POSTED</i></span><b class="'+(Math.abs(totals.balance)<0.005?'balance-ok':'balance-warn')+'">'+money(totals.balance)+'</b><small>'+(Math.abs(totals.balance)<0.005?'Debit dan kredit seimbang':'Perlu pemeriksaan selisih')+'</small></article><article class="journal-metric"><span>Jumlah jurnal</span><b>'+summaryItems.length.toLocaleString('id-ID')+'</b><small>Sesuai filter yang dipilih</small></article></div><div class="journal-overview-status"><span class="journal-status-label">Komposisi status</span><div class="journal-status-chips"><span class="journal-status-chip posted"><i></i>POSTED <b>'+counts.posted+'</b></span><span class="journal-status-chip draft"><i></i>DRAFT <b>'+counts.draft+'</b></span><span class="journal-status-chip cancelled"><i></i>BATAL <b>'+counts.cancelled+'</b></span><span class="journal-status-chip other"><i></i>LAIN <b>'+counts.unknown+'</b></span></div></div><p class="journal-overview-note">Total keuangan hanya menghitung jurnal POSTED. Selisih gabungan per nomor bukti tetap memperhitungkan transaksi lintas tanggal dengan status yang sama; jurnal Draft tidak mengimbangi POSTED.</p></section>';
 return summary+'<div class="table-wrap journal-table-wrap"><table class="journal-list-table"><thead><tr><th>Tanggal</th><th>No. bukti</th><th>Keterangan</th><th>Status</th><th>Baris</th><th>Total Debit</th><th>Total Kredit</th><th>Selisih</th>'+(actions?'<th>Aksi</th>':'')+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
}
function renderJournals(){
 const q=($('journal-search').value||'').toLowerCase().trim(),status=$('journal-status-filter')?.value||'all',size=Number($('journal-page-size')?.value||10);
 const scope=$('journal-period-scope')?.value||'active',activePeriod=state.periodControl?.activePeriod||currentMonthKey();
 const items=state.journals.filter(j=>(scope==='all'||String(j.date||'').slice(0,7)===activePeriod)&&(j.number+' '+j.description+' '+(j.date||'')).toLowerCase().includes(q)&&(status==='all'||(status==='draft'?j.status==='draft':j.status!=='draft'))).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
 const scopeLabel=$('journal-period-label');if(scopeLabel)scopeLabel.textContent=scope==='all'?'Semua periode':'Periode aktif: '+periodLabel(activePeriod);
 const pages=Math.max(1,Math.ceil(items.length/size));journalPage=Math.min(journalPage,pages-1);
 const shown=items.slice(journalPage*size,(journalPage+1)*size);
 $('journal-table').innerHTML=shown.length?journalTable(shown,true,items):'<div class="empty">Tidak ada jurnal yang cocok.</div>';
 $('journal-page-info').textContent=items.length?('Menampilkan '+(journalPage*size+1)+'–'+Math.min((journalPage+1)*size,items.length)+' dari '+items.length+' jurnal'):'0 jurnal';
 $('journal-page-current').textContent=(journalPage+1)+' / '+pages;
 $('journal-prev').disabled=journalPage===0;$('journal-next').disabled=journalPage>=pages-1;
 document.querySelectorAll('.edit-journal').forEach(b=>b.onclick=()=>editJournal(b.dataset.id));
 document.querySelectorAll('.detail-journal').forEach(b=>b.onclick=()=>{const row=document.querySelector('[data-detail="'+CSS.escape(b.dataset.id)+'"]');if(row){row.hidden=!row.hidden;b.textContent=row.hidden?'⌄':'⌃'}});
 document.querySelectorAll('.delete-journal').forEach(b=>b.onclick=async()=>{const j=state.journals.find(x=>x.id===b.dataset.id);if(!j||j.status!=='draft')return;if(!periodGuard(String(j.date||'').slice(0,7),'menghapus Draft'))return;if(confirm('Hapus Draft '+j.number+'?')){state.journals=state.journals.filter(x=>x.id!==b.dataset.id);await persist();renderJournals();renderDashboard();toast('Draft dihapus.')}});
 document.querySelectorAll('.reverse-journal').forEach(b=>b.onclick=async()=>{
 const sourceId=b.dataset.id,source=state.journals.find(x=>x.id===sourceId);if(!source||!isPostedJournal(source)||source.reversedBy||source.reversalOf||source.splitInto?.length)return;
 const number=prompt('Nomor bukti jurnal pembalik:',source.number+'-K');if(number===null||!number.trim())return;
 const cleanNumber=number.trim(),numberKey=cleanNumber.toLowerCase();if(state.journals.some(x=>String(x.number||'').trim().toLowerCase()===numberKey)){alert('Nomor bukti sudah digunakan.');return}
 const date=prompt('Tanggal jurnal pembalik (YYYY-MM-DD):',new Date().toISOString().slice(0,10));if(date===null||!isValidCalendarDate(date)){alert('Tanggal tidak valid. Periksa tanggal, bulan, dan tahun.');return}
 if(!periodGuard(date.slice(0,7),'membuat jurnal pembalik'))return;
 const current=state.journals.find(x=>x.id===sourceId);if(!current||!isPostedJournal(current)||current.reversedBy||current.reversalOf||current.splitInto?.length){toast('Jurnal sumber berubah atau sudah dikoreksi. Muat ulang daftar jurnal.');renderJournals();return}
 if(state.journals.some(x=>String(x.number||'').trim().toLowerCase()===numberKey)){alert('Nomor bukti sudah digunakan.');return}
 const lines=Array.isArray(current.lines)?current.lines:[];let debit=0,credit=0;
 if(lines.length<2||lines.some(l=>{const d=Number(l.debit),c=Number(l.credit);if(!String(l.code||'').trim()||!state.accounts.some(a=>String(a.code)===String(l.code))||!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||((d>0)===(c>0)))return true;debit+=d;credit+=c;return false})||Math.abs(debit-credit)>.005){toast('Jurnal sumber tidak memenuhi validasi struktur dan keseimbangan. Pembalikan dibatalkan.');return}
 warnActivePeriodMismatch(date,'jurnal pembalik');const now=new Date().toISOString(),reversal={id:crypto.randomUUID(),date,number:cleanNumber,description:'Pembalikan atas '+current.number+' — '+current.description,lines:lines.map(l=>({...l,debit:Number(l.credit),credit:Number(l.debit)})),status:'posted',reversalOf:current.id,createdAt:now,updatedAt:now,postedAt:now};
 current.reversedBy=reversal.id;state.journals.push(reversal);await persist();renderJournals();renderDashboard();renderTrialBalance();toast('Jurnal pembalik berhasil diposting.');
});
 document.querySelectorAll('.split-journal').forEach(b=>b.onclick=()=>openJournalSplit(b.dataset.id));
}

/* BUILD V108 — Split Jurnal POSTED: nominal manual per hasil */
let splitSourceId=null,splitGroups=[];
function splitUI(){
 if($('split-modal'))return;
 document.body.insertAdjacentHTML('beforeend',`<div id="split-modal" class="split-overlay" hidden><section class="split-dialog" role="dialog" aria-modal="true"><header><div><span class="tag">OTORISASI ADMIN</span><h2>Split Jurnal POSTED</h2><p>Pecah jurnal menjadi beberapa nomor bukti.</p></div><button id="split-close" class="split-close">×</button></header><div id="split-origin" class="split-origin"></div><div class="split-note" id="split-note">Jurnal asli disimpan sebagai riwayat DIBATALKAN / DIPECAH. Setiap jurnal hasil wajib memiliki minimal 2 baris dan seimbang.</div><div class="split-title"><h3>Jurnal hasil</h3><button id="split-add" class="btn" type="button">＋ Tambah jurnal</button></div><div id="split-groups" class="split-groups"></div><h3>Alokasi baris akun</h3><div class="table-wrap split-lines-wrap"><table class="split-lines"><thead><tr><th>Akun</th><th>Keterangan</th><th>Debit</th><th>Kredit</th><th>Nomor bukti tujuan</th></tr></thead><tbody id="split-lines"></tbody></table></div><label class="split-reason">Alasan pemecahan<textarea id="split-reason" rows="2" placeholder="Wajib diisi..."></textarea></label><div id="split-check" class="split-check">Setiap jurnal baru wajib seimbang.</div><footer><button id="split-cancel" class="btn">Batal</button><button id="split-review" class="btn btn-primary">Periksa & Lanjutkan</button></footer></section></div>`);
 $('split-close').onclick=closeSplit;$('split-cancel').onclick=closeSplit;$('split-modal').onclick=e=>{if(e.target.id==='split-modal')closeSplit()};
 $('split-add').onclick=()=>{if(splitGroups.length>=12)return toast('Maksimal 12 jurnal hasil.');splitGroups.push({id:crypto.randomUUID(),number:'',date:'',description:'',amount:0});renderSplitUI()};
 $('split-review').onclick=reviewSplit;
}
function closeSplit(){if($('split-modal'))$('split-modal').hidden=true;splitSourceId=null;splitGroups=[]}
function openJournalSplit(id){
 const j=state.journals.find(x=>x.id===id);
 if(!j||!isPostedJournal(j)||j.reversedBy||j.splitInto?.length)return toast('Hanya jurnal POSTED aktif yang dapat di-split.');
 if(isPeriodLocked(String(j.date||'').slice(0,7)))return toast('Periode jurnal sudah ditutup. Buka periode dengan otorisasi terlebih dahulu.');
 if(!Array.isArray(j.lines)||j.lines.length<2)return toast('Jurnal harus memiliki minimal 2 baris akun.');
 splitUI();splitSourceId=id;const sourceDebit=j.lines.reduce((n,l)=>n+Number(l.debit||0),0),sourceCents=Math.round(sourceDebit*100),baseCents=Math.floor(sourceCents/2),extraCents=sourceCents%2;splitGroups=[1,2].map(n=>({id:crypto.randomUUID(),number:j.number+'-'+String(n).padStart(2,'0'),date:j.date,description:j.description+' — Bagian '+n,amount:(baseCents+(n<=extraCents?1:0))/100}));
 $('split-reason').value='';$('split-origin').innerHTML='<div><small>Nomor bukti asal</small><b>'+esc(j.number)+'</b></div><div><small>Tanggal</small><b>'+esc(fmtDate(j.date))+'</b></div><div><small>Total debit</small><b>'+money(j.lines.reduce((n,l)=>n+Number(l.debit||0),0))+'</b></div><div><small>Total kredit</small><b>'+money(j.lines.reduce((n,l)=>n+Number(l.credit||0),0))+'</b></div>';
 renderSplitUI();$('split-modal').hidden=false;
}
function renderSplitUI(){
 const j=state.journals.find(x=>x.id===splitSourceId);if(!j)return;
 $('split-groups').innerHTML=splitGroups.map((g,i)=>'<div class="split-group"><b>Jurnal '+(i+1)+'</b>'+(splitGroups.length>2?'<button class="split-remove" data-rm="'+g.id+'" type="button">Hapus</button>':'')+'<label>No. bukti<input data-f="number" data-id="'+g.id+'" value="'+esc(g.number)+'"></label><label>Tanggal<input type="date" data-f="date" data-id="'+g.id+'" value="'+esc(g.date)+'"></label><label>Keterangan<input data-f="description" data-id="'+g.id+'" value="'+esc(g.description)+'"></label></div>').join('');
 document.querySelectorAll('[data-f]').forEach(el=>el.oninput=()=>{let g=splitGroups.find(x=>x.id===el.dataset.id);if(g)g[el.dataset.f]=el.value});
 document.querySelectorAll('[data-rm]').forEach(el=>el.onclick=()=>{splitGroups=splitGroups.filter(g=>g.id!==el.dataset.rm);renderSplitUI()});
 if(j.lines.length===2){
  $('split-lines').closest('table').querySelector('thead').innerHTML='<tr><th>Jurnal hasil</th><th>Akun Debit</th><th>Akun Kredit</th><th>Nominal (Debit = Kredit)</th></tr>';
  const debitLine=j.lines.find(l=>Number(l.debit||0)>0),creditLine=j.lines.find(l=>Number(l.credit||0)>0);
  const debitName=(state.accounts.find(a=>String(a.code)===String(debitLine?.code))||{}).name||'';
  const creditName=(state.accounts.find(a=>String(a.code)===String(creditLine?.code))||{}).name||'';
  $('split-note').textContent='Atur nominal setiap jurnal hasil secara manual. Satu nominal akan diterapkan sama pada baris Debit dan Kredit, sehingga setiap jurnal tetap seimbang. Total seluruh nominal harus sama dengan jurnal asal.';
  $('split-lines').innerHTML=splitGroups.map((g,i)=>'<tr><td><b>Jurnal '+(i+1)+'</b><small>'+esc(g.number)+'</small></td><td><b>'+esc(debitLine?.code||'')+'</b><small>'+esc(debitName)+'</small></td><td><b>'+esc(creditLine?.code||'')+'</b><small>'+esc(creditName)+'</small></td><td><input class="split-amount-input" type="number" min="0" step="0.01" inputmode="decimal" data-amount="'+g.id+'" value="'+Number(g.amount||0).toFixed(2)+'" aria-label="Nominal jurnal '+(i+1)+'"></td></tr>').join('');
  $('split-lines').querySelectorAll('[data-amount]').forEach(el=>el.oninput=()=>{const g=splitGroups.find(x=>x.id===el.dataset.amount);if(g)g.amount=el.value===''?'':Number(el.value);const total=splitGroups.reduce((n,x)=>n+Math.round(Number(x.amount||0)*100),0)/100;$('split-check').textContent='Total nominal yang dialokasikan: '+money(total)+' · Total jurnal asal: '+money(j.lines.reduce((n,l)=>n+Number(l.debit||0),0));});
 }else{
  $('split-lines').closest('table').querySelector('thead').innerHTML='<tr><th>Akun</th><th>Keterangan</th><th>Debit</th><th>Kredit</th><th>Nomor bukti tujuan</th></tr>';
  const opts=splitGroups.map((g,i)=>'<option value="'+g.id+'">Jurnal '+(i+1)+' · '+esc(g.number)+'</option>').join('');
  $('split-note').textContent='Setiap baris akun dipindahkan utuh ke satu jurnal hasil. Setiap jurnal hasil wajib memiliki minimal 2 baris dan seimbang.';
  $('split-lines').innerHTML=j.lines.map((l,i)=>'<tr><td><b>'+esc(l.code)+'</b><small>'+esc((state.accounts.find(a=>String(a.code)===String(l.code))||{}).name||'')+'</small></td><td>'+esc(l.note||'—')+'</td><td>'+money(l.debit)+'</td><td>'+money(l.credit)+'</td><td><select class="split-target" data-i="'+i+'">'+opts+'</select></td></tr>').join('');
  $('split-lines').querySelectorAll('select').forEach((el,i)=>el.value=splitGroups[i%splitGroups.length].id);
 }
}
function reviewSplit(){
 const j=state.journals.find(x=>x.id===splitSourceId),reason=$('split-reason').value.trim(),errors=[];
 if(!j||!isPostedJournal(j))return closeSplit();if(!reason)errors.push('Alasan pemecahan wajib diisi.');
 splitGroups.forEach((g,i)=>{if(!g.number.trim()||!g.date||!g.description.trim())errors.push('Nomor bukti, tanggal, dan keterangan jurnal '+(i+1)+' wajib diisi.');if(state.journals.some(x=>String(x.number).trim()===g.number.trim()))errors.push('Nomor bukti '+g.number+' sudah digunakan.');if(g.date&&!isValidCalendarDate(g.date))errors.push('Tanggal jurnal '+(i+1)+' tidak valid.');if(g.date&&isValidCalendarDate(g.date)&&isPeriodLocked(g.date.slice(0,7)))errors.push('Tanggal jurnal '+(i+1)+' berada pada periode yang sudah ditutup.')});
 if(new Set(splitGroups.map(g=>g.number.trim())).size!==splitGroups.length)errors.push('Nomor bukti hasil tidak boleh sama.');
 let chunks;
 if(j.lines.length===2){const debit=j.lines.reduce((n,l)=>n+Number(l.debit||0),0),credit=j.lines.reduce((n,l)=>n+Number(l.credit||0),0);if(Math.abs(debit-credit)>.005||j.lines.filter(l=>Number(l.debit||0)>0).length!==1||j.lines.filter(l=>Number(l.credit||0)>0).length!==1)errors.push('Jurnal 2 baris harus terdiri dari satu baris Debit dan satu baris Kredit dengan total yang sama.');chunks=splitGroups.map(g=>{const cents=Math.round(Number(g.amount||0)*100);return {group:g,lines:j.lines.map(l=>({...l,debit:Number(l.debit||0)>0?cents/100:0,credit:Number(l.credit||0)>0?cents/100:0}))}});const allocated=splitGroups.reduce((n,g)=>n+Math.round(Number(g.amount||0)*100),0);if(splitGroups.some(g=>g.amount===''||!Number.isFinite(Number(g.amount))||Number(g.amount)<0))errors.push('Nominal setiap jurnal harus diisi dengan angka nol atau lebih.');if(allocated!==Math.round(debit*100))errors.push('Jumlah nominal seluruh jurnal hasil harus sama persis dengan total jurnal asal: '+money(debit)+'.')}
 else{const allocations=[...$('split-lines').querySelectorAll('select')].map(el=>splitGroups.find(g=>g.id===el.value));chunks=splitGroups.map(g=>({group:g,lines:j.lines.filter((l,i)=>allocations[i]?.id===g.id)}))}
 chunks.forEach((x,i)=>{let d=x.lines.reduce((n,l)=>n+Number(l.debit||0),0),c=x.lines.reduce((n,l)=>n+Number(l.credit||0),0);if(x.lines.length<2)errors.push('Jurnal hasil '+(i+1)+' wajib memiliki minimal 2 baris akun.');if(Math.abs(d-c)>.005)errors.push('Jurnal '+(i+1)+' tidak seimbang: '+money(d)+' vs '+money(c)+'.')});
 if(errors.length){$('split-check').className='split-check bad';$('split-check').innerHTML=errors.map(esc).join('<br>');return}
 const otherPeriods=[...new Set(splitGroups.map(g=>String(g.date||'').slice(0,7)).filter(p=>p!==state.periodControl.activePeriod))];
 if(otherPeriods.length&&!confirm('Tanggal satu atau beberapa jurnal hasil berbeda dari periode kerja aktif ('+periodLabel(state.periodControl.activePeriod)+'): '+otherPeriods.map(periodLabel).join(', ')+'. Periode tujuan tetap harus terbuka. Lanjutkan split?'))return;
 const sumD=j.lines.reduce((n,l)=>n+Number(l.debit||0),0),sumC=j.lines.reduce((n,l)=>n+Number(l.credit||0),0);
 if(Math.abs(sumD-chunks.reduce((n,x)=>n+x.lines.reduce((a,l)=>a+Number(l.debit||0),0),0))>.005||Math.abs(sumC-chunks.reduce((n,x)=>n+x.lines.reduce((a,l)=>a+Number(l.credit||0),0),0))>.005)return toast('Total hasil split tidak sama dengan jurnal asal.');
 const summary=chunks.map((x,i)=>(i+1)+'. '+x.group.number+' ('+x.lines.length+' baris)').join('\n');
 if(!confirm('Jurnal asal: '+j.number+'\n'+summary+'\n\nSetiap jurnal baru seimbang. Total tetap '+money(sumD)+' / '+money(sumC)+'. Lanjut?'))return;
 const pw=prompt('Masukkan password administrator yang sama dengan Hapus Paksa / Tutup Buku:');if(pw===null)return;if(pw!=='PKS123')return toast('Password salah. Split dibatalkan.');
 if(!confirm('Konfirmasi akhir: jurnal asal tidak lagi dihitung dalam laporan dan akan digantikan jurnal-jurnal baru. Riwayat asal tetap tersimpan.'))return;
 executeSplit(j,chunks,reason);
}
async function executeSplit(source,chunks,reason){
 try{
  if(!source||!isPostedJournal(source)||isPeriodLocked(String(source.date||'').slice(0,7))||chunks.some(x=>!isValidCalendarDate(x.group.date)||isPeriodLocked(x.group.date.slice(0,7)))){toast('Split dibatalkan: periode asal/tujuan terkunci atau tanggal tidak valid.');return}
  const backup=makeBackupPayload(),ok=await runAutomaticBackup('sebelum split '+source.number);
  if(!ok)downloadBlob(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}),'SBP-BACKUP-SEBELUM-SPLIT-'+String(source.number).replace(/[^a-z0-9_-]/gi,'_')+'.json');
  const now=new Date().toISOString(),before=auditClone(source),created=chunks.map(x=>({id:crypto.randomUUID(),date:x.group.date,number:x.group.number.trim(),description:x.group.description.trim(),lines:x.lines.map(l=>({...l})),status:'posted',createdAt:now,updatedAt:now,postedAt:now,splitFrom:source.id,splitFromNumber:source.number}));
  source.status='cancelled';source.splitAt=now;source.splitReason=reason;source.splitInto=created.map(x=>x.id);source.splitBy='Administrator lokal';state.journals.push(...created);
  state.auditLogs.unshift({id:crypto.randomUUID(),at:now,action:'SPLIT JURNAL POSTED',entity:'Jurnal',entityId:source.id,summary:'Jurnal '+source.number+' dipecah menjadi '+created.map(x=>x.number).join(', ')+'. Alasan: '+reason,before,after:auditClone({sourceStatus:'cancelled',createdJournals:created,reason})});
  await persist();closeSplit();renderJournals();renderDashboard();renderTrialBalance();toast('Split berhasil. '+created.length+' jurnal baru sudah POSTED.');
 }catch(e){console.error(e);const src=state.journals.find(x=>x.id===source.id);if(src&&src.status==='cancelled'){src.status='posted';delete src.splitAt;delete src.splitReason;delete src.splitInto;delete src.splitBy;state.journals=state.journals.filter(x=>x.splitFrom!==source.id)}toast('Split gagal disimpan: '+e.message+'. Jurnal asal dipulihkan di layar; periksa backup.')}
}

let journalPage=0;
function editJournal(id){const j=state.journals.find(x=>x.id===id);if(!j||j.status!=='draft'){toast('Hanya Draft yang dapat diedit.');return}editingId=id;journalNumberAuto=false;pendingJournalAttachments=Array.isArray(j.attachments)?j.attachments.map(f=>({...f})):[];$('j-date').value=j.date;$('j-number').value=j.number;$('j-description').value=j.description;$('journal-lines').innerHTML='';j.lines.forEach(l=>addJournalLine(l));renderJournalAttachments();$('journal-template-select').value='';$('save-journal').textContent='Simpan perubahan Draft';$('post-journal').textContent='Posting Jurnal';go('journal')}
function openInvalidDraftJournal(id,lineNumber){
 const j=state.journals.find(x=>String(x.id)===String(id));
 if(!j||j.status!=='draft'){toast('Jurnal tidak ditemukan atau bukan Draft yang dapat diedit.');return}
 editJournal(id);
 if(lineNumber>0){
  const rows=[...document.querySelectorAll('#journal-lines .entry-row')],target=rows[lineNumber-1];
  if(target){
   target.classList.add('journal-line-error');
   target.scrollIntoView({behavior:'smooth',block:'center'});
   const field=target.querySelector('.line-amount')||target.querySelector('.line-code');
   if(field)field.focus({preventScroll:true});
   setMessage('journal-message','Baris '+lineNumber+' pada jurnal '+j.number+' ditandai untuk diperiksa.','bad');
  }else setMessage('journal-message','Jurnal terbuka, tetapi baris '+lineNumber+' tidak ditemukan. Periksa struktur baris jurnal.','bad');
 }
}
let bulkPostCandidates=[];
function updateBulkPostMode(){
 const mode=$('bulk-post-mode').value;
 $('bulk-post-date-wrap').hidden=mode!=='date';
 $('bulk-post-month-wrap').hidden=mode!=='month';
 $('bulk-post-from-wrap').hidden=mode!=='range';
 $('bulk-post-to-wrap').hidden=mode!=='range';
 $('bulk-post-result').hidden=true;$('bulk-post-confirm').disabled=true;bulkPostCandidates=[];
}
function validateBulkPostJournal(j){
 const lines=j.lines||[];
 if(lines.length<2)return 'Minimal harus memiliki 2 baris akun.';
 let debit=0,credit=0;
 for(let i=0;i<lines.length;i++){
  const l=lines[i],d=Number(l.debit||0),c=Number(l.credit||0);
  if(!l.code||!state.accounts.some(a=>String(a.code)===String(l.code)))return 'Baris '+(i+1)+': akun tidak ditemukan di Master Akun.';
  if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0)return 'Baris '+(i+1)+': nilai debit/kredit tidak valid.';
  if(!((d>0&&c===0)||(c>0&&d===0)))return 'Baris '+(i+1)+': isi tepat satu sisi debit atau kredit.';
  debit+=d;credit+=c;
 }
 return {debit,credit};
}
function bulkVoucherKey(j){return String(j.number||'').trim().toLocaleLowerCase('id-ID')}
function validateBulkPostGroup(rows){
 const structural=[];
 for(const j of rows){const result=validateBulkPostJournal(j);if(typeof result==='string')structural.push({journal:j,reason:result})}
 if(structural.length)return {valid:false,errors:structural};
 const debit=rows.reduce((n,j)=>n+validateBulkPostJournal(j).debit,0),credit=rows.reduce((n,j)=>n+validateBulkPostJournal(j).credit,0);
 if(Math.abs(debit-credit)>0.000001)return {valid:false,debit,credit,reason:'Gabungan '+rows.length+' bagian nomor bukti tidak seimbang. Debit '+money(debit)+' dan kredit '+money(credit)+'.'};
 return {valid:true,debit,credit};
}
function previewBulkPosting(){
 const mode=$('bulk-post-mode').value;let from='',to='';
 if(mode==='date'){from=to=$('bulk-post-date').value}
 else if(mode==='month'){const m=$('bulk-post-month').value;if(m){from=m+'-01';const [y,mm]=m.split('-').map(Number);const lastDay=new Date(y,mm,0).getDate();to=m+'-'+String(lastDay).padStart(2,'0')}}
 else {from=$('bulk-post-from').value;to=$('bulk-post-to').value}
 if(!from||!to||from>to){toast('Periode tanggal belum benar.');return}
 const drafts=state.journals.filter(j=>j.status==='draft'&&String(j.date||'')>=from&&String(j.date||'')<=to);
 const groups=new Map();drafts.forEach(j=>{const key=bulkVoucherKey(j);if(!key)return;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(j)});
 const valid=[],invalid=[];
 for(const [key,rows] of groups){
  const outside=state.journals.filter(j=>j.status==='draft'&&bulkVoucherKey(j)===key&&!rows.some(x=>x.id===j.id));
  if(outside.length){rows.forEach(j=>invalid.push({journal:j,reason:'Nomor bukti ini memiliki bagian Draft lain di luar rentang tanggal yang dipilih. Pilih rentang yang mencakup semua bagian transaksi.'}));continue}
  const result=validateBulkPostGroup(rows);
  if(result.valid)rows.forEach(j=>valid.push(j));
  else if(result.errors)result.errors.forEach(x=>invalid.push(x));
  else rows.forEach(j=>invalid.push({journal:j,reason:result.reason}));
 }
 drafts.filter(j=>!bulkVoucherKey(j)).forEach(j=>invalid.push({journal:j,reason:'Nomor bukti kosong.'}));
 bulkPostCandidates=valid;
 const totalDebit=valid.reduce((n,j)=>n+validateBulkPostJournal(j).debit,0),totalCredit=valid.reduce((n,j)=>n+validateBulkPostJournal(j).credit,0);
 const invalidHtml=invalid.length?'<div class="bulk-post-invalid"><b>Draft tidak dapat diposting ('+invalid.length+')</b><ul>'+invalid.map(x=>{const match=String(x.reason||'').match(/Baris\\s+(\\d+)/i),line=match?Number(match[1]):0;return '<li><b>'+esc(x.journal.number||'(Tanpa nomor)')+'</b> · '+esc(x.reason)+' <button type="button" class="btn btn-small bulk-post-open-journal" data-journal-id="'+esc(x.journal.id||'')+'" data-line-number="'+line+'">Buka Jurnal'+(line?' · Baris '+line:'')+'</button></li>'}).join('')+'</ul></div>':'<p class="balance-ok">Semua Draft dalam periode lolos validasi kelompok nomor bukti.</p>';
 const groupCount=[...groups.values()].filter(rows=>rows.length>1).length;
 $('bulk-post-result').innerHTML='<div class="bulk-post-stats"><div><span>Periode</span><b>'+esc(fmtDate(from))+' – '+esc(fmtDate(to))+'</b></div><div><span>Draft ditemukan</span><b>'+drafts.length+'</b></div><div><span>Siap diposting</span><b>'+valid.length+'</b></div><div><span>Total debit / kredit valid</span><b>'+money(totalDebit)+' / '+money(totalCredit)+'</b></div></div>'+(groupCount?'<p class="balance-ok">Terdeteksi '+groupCount+' nomor bukti dengan beberapa bagian. Keseimbangan diperiksa dari total gabungan seluruh bagian.</p>':'')+invalidHtml;
 $('bulk-post-result').hidden=false;$('bulk-post-confirm').disabled=valid.length===0;
 $('bulk-post-result').querySelectorAll('.bulk-post-open-journal').forEach(button=>button.addEventListener('click',()=>{
  openInvalidDraftJournal(button.dataset.journalId,Number(button.dataset.lineNumber||0));
 }));
}
$('bulk-post-mode').addEventListener('change',updateBulkPostMode);
$('bulk-post-preview').addEventListener('click',previewBulkPosting);
$('bulk-post-confirm').addEventListener('click',async()=>{
 const ids=[...new Set(bulkPostCandidates.map(j=>String(j.id||'')).filter(Boolean))];if(!ids.length)return;
 const recheck=()=>{const rows=ids.map(id=>state.journals.find(j=>String(j.id)===id));if(rows.some(j=>!j||j.status!=='draft'))return {error:'Daftar Draft berubah sejak pratinjau. Periksa ulang sebelum posting.'};const selectedIds=new Set(rows.map(j=>String(j.id)));for(const j of rows){const key=bulkVoucherKey(j);if(!key)return {error:'Ada Draft tanpa nomor bukti.'};if(!isValidCalendarDate(String(j.date||'')))return {error:'Tanggal jurnal '+j.number+' tidak valid.'};if(isPeriodLocked(String(j.date||'').slice(0,7)))return {error:'Posting diblokir: periode '+String(j.date||'').slice(0,7)+' sudah ditutup.'};const external=state.journals.filter(x=>x.id!==j.id&&bulkVoucherKey(x)===key&&!selectedIds.has(String(x.id)));if(external.length)return {error:'Nomor bukti '+j.number+' memiliki bagian lain yang tidak termasuk dalam posting ini. Periksa seluruh bagian transaksi.'}}const groups=new Map();rows.forEach(j=>{const key=bulkVoucherKey(j);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(j)});for(const [key,group] of groups){const result=validateBulkPostGroup(group);if(!result.valid)return {error:'Nomor bukti '+group[0].number+' gagal validasi: '+(result.reason||result.errors.map(x=>x.reason).join('; '))}}return {rows}};
 let checked=recheck();if(checked.error){toast(checked.error);previewBulkPosting();return}
 const count=checked.rows.length;if(!confirm('Konfirmasi posting '+count+' jurnal Draft yang sudah lolos validasi ulang?'))return;
 checked=recheck();if(checked.error){toast(checked.error);previewBulkPosting();return}
 const now=new Date().toISOString();checked.rows.forEach(j=>{j.status='posted';j.updatedAt=now;j.postedAt=now});
 await persist();bulkPostCandidates=[];$('bulk-post-confirm').disabled=true;$('bulk-post-result').innerHTML='<p class="balance-ok"><b>'+count+' jurnal berhasil diposting.</b> Semua Draft divalidasi ulang tepat sebelum penyimpanan.</p>';$('bulk-post-result').hidden=false;
 renderJournals();renderDashboard();renderTrialBalance();toast(count+' jurnal berhasil diposting secara kolektif.');
});
$('journal-search').addEventListener('input',()=>{journalPage=0;renderJournals()});
$('journal-period-scope').addEventListener('change',()=>{journalPage=0;renderJournals()});$('journal-status-filter').addEventListener('change',()=>{journalPage=0;renderJournals()});$('journal-page-size').addEventListener('change',()=>{journalPage=0;renderJournals()});$('journal-prev').onclick=()=>{journalPage=Math.max(0,journalPage-1);renderJournals()};$('journal-next').onclick=()=>{journalPage++;renderJournals()};$('export-journals-xlsx').onclick=exportJournalsXlsx;

function syncNptransSandis(){const map=new Map(state.accounts.map(a=>[String(a.code),a]));let added=0;for(const row of state.nptrans){const code=String(row.sandi||'').trim();if(code&&!map.has(code)){map.set(code,{code,name:''});added++}}if(added)state.accounts=[...map.values()];return added}
function renderAccounts(){const q=($('account-search')?.value||'').trim().toLowerCase(),items=state.accounts.filter(a=>(a.code+' '+a.name).toLowerCase().includes(q)).sort((a,b)=>a.code.localeCompare(b.code));$('account-count').textContent=state.accounts.length.toLocaleString('id-ID')+' AKUN';$('account-rows').innerHTML=items.length?items.map((a,index)=>'<tr><td>'+(index+1)+'</td><td><b>'+esc(a.code)+'</b></td><td>'+esc(a.name)+'</td><td><button class="btn edit-account" data-code="'+esc(a.code)+'">Edit</button> <button class="icon-btn delete-account" data-code="'+esc(a.code)+'">Hapus</button></td></tr>').join(''):'<tr><td colspan="4" class="empty">Tidak ada akun yang cocok.</td></tr>';document.querySelectorAll('.edit-account').forEach(b=>b.onclick=()=>editAccount(b.dataset.code));document.querySelectorAll('.delete-account').forEach(b=>b.onclick=async()=>{const code=b.dataset.code,usedOpening=(state.openingBalances||[]).some(x=>x.accountCode===code),usedJournal=state.journals.some(j=>(j.lines||[]).some(l=>l.code===code)),usedNp=state.nptrans.some(r=>r.sandi===code);if(usedOpening){toast('Akun tidak dapat dihapus karena masih memiliki saldo awal. Hapus saldo awal terkait terlebih dahulu.');return}const warning=usedJournal||usedNp?'\n\nKode ini masih dipakai pada transaksi. Jika dihapus, data tetap ada tetapi akun menjadi tidak cocok.':'';if(confirm('Hapus akun '+code+'?'+warning)){state.accounts=state.accounts.filter(x=>x.code!==code);if(editingAccountCode===code)resetAccountForm();await persist();renderAccounts();renderNptrans();toast('Akun dihapus.')}})}
function resetAccountForm(){editingAccountCode=null;$('a-code').value='';$('a-code').disabled=false;$('a-name').value='';$('save-account').textContent='＋ Tambah akun';$('cancel-account-edit').hidden=true}
function editAccount(code){const a=state.accounts.find(x=>x.code===code);if(!a)return;editingAccountCode=code;$('a-code').value=a.code;$('a-code').disabled=true;$('a-name').value=a.name;$('save-account').textContent='Simpan perubahan';$('cancel-account-edit').hidden=false;$('a-name').focus()}
$('cancel-account-edit').onclick=resetAccountForm;$('account-search').addEventListener('input',renderAccounts);
 $('clear-all-accounts').onclick=async()=>{const count=state.accounts.length;if(!count)return toast('Master Akun sudah kosong.');if(!requireImportPassword('menghapus seluruh Master Akun'))return;if(!confirm('KONFIRMASI PENGHAPUSAN MASTER AKUN\\n\\nSebanyak '+count+' akun akan dihapus dari Master Akun. Jurnal, saldo awal, NPTRANS, anggaran, dan riwayat audit TIDAK dihapus. Data transaksi lama dapat menampilkan kode akun tanpa nama sampai akun baru diimpor.\\n\\nLanjutkan?'))return;const backup=makeBackupPayload(),ok=await runAutomaticBackup('sebelum menghapus seluruh Master Akun');if(!ok)downloadBlob(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}),'SBP-BACKUP-SEBELUM-HAPUS-MASTER-AKUN.json');try{state.accounts=[];await persist();resetAccountForm();renderAccounts();renderNptrans();initAnnualBudget();renderOpeningBalances();toast(count+' akun dihapus. Data transaksi dan saldo tetap dipertahankan.')}catch(e){state.accounts=backup.state.accounts||[];toast('Penghapusan gagal disimpan: '+e.message)}};
$('save-account').onclick=async()=>{const code=$('a-code').value.trim(),name=$('a-name').value.trim();if(!code||!name){toast('Isi kode dan nama akun.');return}if(editingAccountCode){const a=state.accounts.find(x=>x.code===editingAccountCode);if(!a)return;a.name=name}else{if(state.accounts.some(a=>a.code===code)){toast('Kode akun sudah ada. Gunakan tombol Edit.');return}state.accounts.push({code,name})}const wasEditing=!!editingAccountCode;await persist();resetAccountForm();renderAccounts();renderNptrans();toast(wasEditing?'Akun diperbarui.':'Akun baru ditambahkan.')};
function accountRowsAoa(){return [['SANDI','NAMA'],...state.accounts.map(a=>[a.code,a.name])]}
function exportAccountsCsv(){const rows=accountRowsAoa();downloadBlob(new Blob(['\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'Master-Akun-SBP.csv')}
function exportAccountsXlsx(){exportXlsxSheet('Master-Akun-SBP.xlsx','Master Akun',accountRowsAoa())}
$('export-accounts').onclick=exportAccountsCsv;$('export-accounts-xlsx').onclick=exportAccountsXlsx;
function parseCSV(text){const rows=[];let row=[],cell='',quoted=false;for(let i=0;i<text.length;i++){const ch=text[i],next=text[i+1];if(ch==='"'&&quoted&&next==='"'){cell+='"';i++}else if(ch==='"'){quoted=!quoted}else if(ch===','&&!quoted){row.push(cell);cell=''}else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&next==='\n')i++;row.push(cell);if(row.some(v=>v.trim()!==''))rows.push(row);row=[];cell=''}else cell+=ch}row.push(cell);if(row.some(v=>v.trim()!==''))rows.push(row);return rows}
function norm(s){return String(s||'').replace(new RegExp('^'+String.fromCharCode(65279)),'').trim().toUpperCase().replace(/[ _-]/g,'')}
function mapHeaders(header){const aliases={SANDI:['SANDI','KODE','KODEAKUN','ACCOUNT'],TANGGAL:['TANGGAL','DATE'],NOBUKTI:['NOBUKTI','NOMORBUKTI','BUKTI'],NOURUT:['NOURUT','URUT','NO'],KET:['KET','KETERANGAN','URAIAN'],JUMLAH:['JUMLAH','NILAI','AMOUNT']};const out={};header.forEach((h,i)=>{for(const [key,vals] of Object.entries(aliases))if(vals.includes(norm(h)))out[key]=i});return out}
function normalizeDate(v){v=String(v||'').trim();if(/^\d{8}$/.test(v))return v.slice(6,8)+'/'+v.slice(4,6)+'/'+v.slice(0,4);if(/^\d{4}-\d\d-\d\d$/.test(v)){const [y,m,d]=v.split('-');return d+'/'+m+'/'+y}return v}
function parseAmount(v){if(v===null||v===undefined||v==='')return 0;if(typeof v==='number')return Number.isFinite(v)?v:NaN;let s=String(v).trim().replace(/[\\s\\u00a0]/g,'').replace(/^Rp/i,'');if(!s)return 0;s=s.replace(/[^0-9,.-]/g,'');if(s.includes(',')&&s.includes('.'))s=s.lastIndexOf(',')>s.lastIndexOf('.')?s.replace(/\./g,'').replace(',','.'):s.replace(/,/g,'');else if(s.includes(',')){const parts=s.split(',');s=parts.length===2&&parts[1].length<=2?s.replace(',','.'):s.replace(/,/g,'')}const n=Number(s);return Number.isFinite(n)?n:NaN}
function csvToNp(text){const rows=parseCSV(text);if(rows.length<2)throw Error('CSV kosong atau hanya memiliki header.');const h=mapHeaders(rows[0]);const missing=['SANDI','TANGGAL','NOBUKTI','NOURUT','KET','JUMLAH'].filter(k=>h[k]===undefined);if(missing.length)throw Error('Kolom wajib tidak ditemukan: '+missing.join(', '));return rows.slice(1).map((r,i)=>({sandi:(r[h.SANDI]||'').trim(),tanggal:normalizeDate(r[h.TANGGAL]),nobukti:(r[h.NOBUKTI]||'').trim(),nourut:(r[h.NOURUT]||'').trim(),ket:(r[h.KET]||'').trim(),jumlah:parseAmount(r[h.JUMLAH]),_row:i+2}))}
function csvToAccounts(text){const rows=parseCSV(text);if(rows.length<2)throw Error('CSV master akun kosong.');const aliases={code:['SANDI','KODE','KODEAKUN','ACCOUNTCODE'],name:['NAMA','NAMAAKUN','DES','KETERANGAN','URAIAN']};let cols=null,header=-1;for(let i=0;i<Math.min(rows.length,30);i++){const h=rows[i].map(norm),find=names=>h.findIndex(x=>names.includes(x)),ci=find(aliases.code);if(ci>=0){cols={ci,ni:find(aliases.name)};header=i;break}}if(!cols)throw Error('Kolom SANDI tidak ditemukan. Pastikan baris judul tabel memuat kolom SANDI.');const data=rows.slice(header+1).filter(r=>r[cols.ci]&&String(r[cols.ci]).trim());if(!data.length)throw Error('Header SANDI ditemukan, tetapi tidak ada baris akun di bawahnya.');return data.map(r=>({code:String(r[cols.ci]).trim(),name:cols.ni>=0?String(r[cols.ni]||'').trim():''}))}

function xlsxFirstSheetToCsv(buffer){if(!window.XLSX)throw Error('Mesin Excel lokal belum termuat. Muat ulang aplikasi.');const wb=XLSX.read(buffer,{type:'array',cellDates:false});const name=wb.SheetNames[0];if(!name)throw Error('Workbook tidak memiliki lembar kerja.');return XLSX.utils.sheet_to_csv(wb.Sheets[name],{FS:',',RS:'\n'})}
function xlsxToAccounts(buffer){if(!window.XLSX)throw Error('Mesin Excel lokal belum termuat. Muat ulang aplikasi.');const wb=XLSX.read(buffer,{type:'array',cellDates:false}),aliases={code:['SANDI','KODE','KODEAKUN','ACCOUNTCODE'],name:['NAMA','NAMAAKUN','DES','KETERANGAN','URAIAN']};for(const sheetName of wb.SheetNames){const rows=XLSX.utils.sheet_to_json(wb.Sheets[sheetName],{header:1,defval:'',raw:false});for(let i=0;i<Math.min(rows.length,50);i++){const h=rows[i].map(norm),find=names=>h.findIndex(x=>names.includes(x)),ci=find(aliases.code);if(ci<0)continue;const ni=find(aliases.name),data=rows.slice(i+1).filter(r=>String(r[ci]??'').trim()!=='');if(data.length)return data.map(r=>({code:String(r[ci]).trim(),name:ni>=0?String(r[ni]??'').trim():''}));}}throw Error('Kolom SANDI tidak ditemukan atau tidak ada data akun.')}
function exportXlsxSheet(filename,sheetName,rows){if(!window.XLSX){toast('Mesin Excel belum siap.');return}const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet(rows);XLSX.utils.book_append_sheet(wb,ws,sheetName);const out=XLSX.write(wb,{bookType:'xlsx',type:'array'});downloadBlob(new Blob([out],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),filename)}
function parseDBF(buffer){
 const b=new Uint8Array(buffer),v=new DataView(buffer);
 if(b.length<33)throw Error('File terlalu kecil untuk DBF.');
 const count=v.getUint32(4,true),headerLen=v.getUint16(8,true),recordLen=v.getUint16(10,true);
 if(headerLen<33||recordLen<2||headerLen>b.length)throw Error('Header DBF tidak valid.');
 const fields=[];let fieldBytes=0;
 for(let p=32;p<headerLen-1&&b[p]!==0x0d;p+=32){
  if(p+32>headerLen)throw Error('Deskripsi field DBF terpotong.');
  let end=p;while(end<p+11&&b[end])end++;
  const name=new TextDecoder('ascii').decode(b.slice(p,end));
  const field={name,type:String.fromCharCode(b[p+11]),length:b[p+16],decimals:b[p+17],raw:b.slice(p,p+32)};
  if(!field.name||!field.length)throw Error('Deskripsi kolom DBF tidak lengkap.');
  fields.push(field);fieldBytes+=field.length;
 }
 if(!fields.length||fieldBytes+1>recordLen)throw Error('Struktur kolom tidak sesuai panjang record DBF.');
 const available=Math.floor((b.length-headerLen)/recordLen);
 if(count>available)throw Error('Jumlah record pada header melebihi isi file.');
 const records=[],decoder=new TextDecoder('windows-1252');
 for(let i=0,p=headerLen;i<count&&p+recordLen<=b.length;i++,p+=recordLen){
  if(b[p]===0x2a)continue;
  let q=p+1,obj={};
  for(const f of fields){
   // File NPTRANS lama memakai byte NUL sebagai padding pada field numerik.
   const raw=decoder.decode(b.slice(q,q+f.length)).replace(/\u0000/g,'').trim();q+=f.length;
   let val=raw;
   if(f.type==='N'||f.type==='F'){
    if(raw==='')val=0;
    else {const n=Number(raw);val=Number.isFinite(n)?n:NaN}
   }else if(f.type==='D'&&/^\d{8}$/.test(raw))val=raw;
   else if(f.type==='L')val=/^(T|Y)$/i.test(raw);
   obj[f.name]=val;
  }
  records.push(obj);
 }
 return {fields,records,recordCount:count,activeCount:records.length,deletedCount:count-records.length,headerLen,recordLen,version:b[0]};
}
function dbfToNp(parsed){return parsed.records.map((r,i)=>{const o={};for(const k of Object.keys(r))o[norm(k)]=r[k];return {sandi:String(o.SANDI??''),tanggal:normalizeDate(o.TANGGAL),nobukti:String(o.NOBUKTI??''),nourut:String(o.NOURUT??''),ket:String(o.KET??''),jumlah:typeof o.JUMLAH==='number'?o.JUMLAH:parseAmount(o.JUMLAH),_row:i+1}})}
function downloadBlob(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function csvCell(v){const s=String(v??'');return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}
function npRowsAoa(){return [['SANDI','TANGGAL','NOBUKTI','NOURUT','KET','JUMLAH'],...state.nptrans.map(r=>[r.sandi,r.tanggal,r.nobukti,r.nourut,r.ket,r.jumlah])]}
function exportNpCsv(){const rows=[['SANDI','TANGGAL','NOBUKTI','NOURUT','KET','JUMLAH'],...state.nptrans.map(r=>[r.sandi,r.tanggal,r.nobukti,r.nourut,r.ket,r.jumlah])];downloadBlob(new Blob(['\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),'NPTRANS-export.csv')}
function exportNpXlsx(){exportXlsxSheet('NPTRANS-export.xlsx','NPTRANS',npRowsAoa())}
function fieldValue(row,field){const name=norm(field.name);let value='';if(name==='SANDI')value=row.sandi;else if(name==='TANGGAL')value=row.tanggal;else if(name==='NOBUKTI')value=row.nobukti;else if(name==='NOURUT')value=row.nourut;else if(name==='KET')value=row.ket;else if(name==='JUMLAH')value=row.jumlah;return value}
function exportDbf(){if(!state.npTemplate?.fields?.length){setMessage('np-message','Ekspor DBF belum tersedia: unggah file NPTRANS.DBF asli terlebih dahulu agar struktur field tidak ditebak.','bad');return}const fields=state.npTemplate.fields,headerLen=32+fields.length*32+1,recordLen=1+fields.reduce((s,f)=>s+f.length,0),count=state.nptrans.length,buffer=new ArrayBuffer(headerLen+recordLen*count+1),b=new Uint8Array(buffer),v=new DataView(buffer);b[0]=state.npTemplate.version||0x03;const now=new Date();b[1]=now.getFullYear()-1900;b[2]=now.getMonth()+1;b[3]=now.getDate();v.setUint32(4,count,true);v.setUint16(8,headerLen,true);v.setUint16(10,recordLen,true);let p=32;for(const f of fields){const name=new TextEncoder().encode(f.name);b.set(name.slice(0,11),p);b[p+11]=f.type.charCodeAt(0);b[p+16]=f.length;b[p+17]=f.decimals||0;b.set(f.raw.slice(18,32),p+18);p+=32}b[p]=0x0d;p++;const enc=new TextEncoder();for(const row of state.nptrans){b[p]=0x20;p++;for(const f of fields){let val=fieldValue(row,f),out='';if(f.type==='C'){out=String(val??'').slice(0,f.length).padEnd(f.length,' ')}else if(f.type==='N'||f.type==='F'){const n=Number(val||0);out=Number.isFinite(n)?(f.decimals? n.toFixed(f.decimals):String(Math.trunc(n))):'';out=out.slice(-f.length).padStart(f.length,' ')}else if(f.type==='D'){let s=String(val||'').trim();if(/^\d{2}\/\d{2}\/\d{4}$/.test(s)){const [dd,mm,yyyy]=s.split('/');s=yyyy+mm+dd}else if(/^\d{4}-\d\d-\d\d$/.test(s))s=s.replace(/-/g,'');else s=s.replace(/[^0-9]/g,'');out=(s.length===8?s:'        ').padEnd(f.length,' ')}else if(f.type==='L'){out=val?'T':'F'}else{out=''.padEnd(f.length,' ')}const bytes=enc.encode(out);b.set(bytes.slice(0,f.length),p);if(bytes.length<f.length){for(let k=bytes.length;k<f.length;k++)b[p+k]=0x20}p+=f.length}}b[p]=0x1a;downloadBlob(new Blob([buffer],{type:'application/octet-stream'}),'NPTRANS.DBF');setMessage('np-message','File NPTRANS.DBF berhasil dibuat berdasarkan struktur template yang diunggah. Tetap uji pada salinan program NPTRANS lama.','good')}
let npPage=1;const NP_PAGE_SIZE=100;
function renderNptrans(){
 const q=($('np-search')?.value||'').trim().toLowerCase();
 const filtered=state.nptrans.filter(r=>[r.sandi,r.tanggal,r.nobukti,r.nourut,r.ket,String(r.jumlah)].join(' ').toLowerCase().includes(q));
 const missing=filtered.filter(r=>!state.accounts.some(a=>a.code===r.sandi)).length;
 const bad=filtered.filter(r=>!r.sandi||!r.nobukti||!Number.isFinite(Number(r.jumlah))).length;
 const total=state.nptrans.reduce((s,r)=>s+(Number(r.jumlah)||0),0);
 $('np-summary').textContent=state.nptrans.length.toLocaleString('id-ID')+' baris tersimpan · '+missing.toLocaleString('id-ID')+' kode akun belum cocok pada hasil filter · '+bad+' baris perlu diperiksa';
 if($('np-total'))$('np-total').textContent=money(total);
 const pages=Math.max(1,Math.ceil(filtered.length/NP_PAGE_SIZE));npPage=Math.min(npPage,pages);
 const slice=filtered.slice((npPage-1)*NP_PAGE_SIZE,npPage*NP_PAGE_SIZE);
 $('np-rows').innerHTML=slice.length?slice.map(r=>{const ok=state.accounts.some(a=>a.code===r.sandi);return '<tr><td>'+esc(r.sandi)+'</td><td>'+esc(r.tanggal)+'</td><td>'+esc(r.nobukti)+'</td><td>'+esc(r.nourut)+'</td><td class="np-ket">'+esc(r.ket)+'</td><td class="np-amount">'+money(r.jumlah)+'</td><td><span class="tag '+(ok?'np-ok':'np-warn')+'">'+(ok?'AKUN COCOK':'CEK AKUN')+'</span></td></tr>'}).join(''):'<tr><td colspan="7" class="empty">Tidak ada data yang cocok dengan pencarian.</td></tr>';
 if($('np-page-info'))$('np-page-info').textContent=filtered.length?('Menampilkan '+((npPage-1)*NP_PAGE_SIZE+1)+'–'+Math.min(npPage*NP_PAGE_SIZE,filtered.length)+' dari '+filtered.length.toLocaleString('id-ID')+' baris'):'0 baris';
 if($('np-prev'))$('np-prev').disabled=npPage<=1;
 if($('np-next'))$('np-next').disabled=npPage>=pages;
 $('template-status').textContent=state.npTemplate?'Template tersimpan: '+state.npTemplate.fields.map(f=>f.name).join(', '):'Belum ada template DBF.';
}
function isoNpDate(value){const s=String(value||'').trim();let m=s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(m)return m[3]+'-'+m[2]+'-'+m[1];if(/^\d{4}-\d\d-\d\d$/.test(s))return s;return new Date().toISOString().slice(0,10)}
function nextNpJournalNumber(date){const stamp=String(date||'').replace(/-/g,'');let n=1;while(state.journals.some(j=>j.number==='NP-'+stamp+'-'+String(n).padStart(3,'0')))n++;return 'NP-'+stamp+'-'+String(n).padStart(3,'0')}
function createNpDraftJournals(rows){
 const groups=new Map();
 for(const row of rows){
  if(row._journalId)continue;
  const date=isoNpDate(row.tanggal),sourceNo=String(row.nobukti||'').trim();
  const key=date+'|'+sourceNo;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(row);
 }
 let created=0,linked=0;
 for(const [key,items] of groups){
  const date=key.split('|')[0],sourceNo=key.slice(date.length+1);if(!periodGuard(date.slice(0,7),'membentuk Draft dari NPTRANS'))continue;
  // If an earlier import already created this source draft, link legacy rows to it instead of duplicating it.
  let journal=state.journals.find(j=>j.status==='draft'&&j.source==='NPTRANS'&&j.date===date&&String(j.sourceVoucher||'')===sourceNo);
  if(journal){
   items.forEach(r=>r._journalId=journal.id);
   linked+=items.length;
   continue;
  }
  const id=crypto.randomUUID();
  journal={id,date,number:nextNpJournalNumber(date),description:'Import NPTRANS · '+(sourceNo||'Tanpa nomor bukti'),status:'draft',source:'NPTRANS',sourceVoucher:sourceNo,lines:items.map(r=>({code:String(r.sandi||'').trim(),note:String(r.ket||'')+' | JUMLAH sumber: '+money(r.jumlah)+' | Urut: '+String(r.nourut||''),debit:0,credit:0})),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  state.journals.push(journal);
  items.forEach(r=>r._journalId=id);
  created++;
 }
 return {created,linked};
}
function npKey(r){return [r.sandi,r.tanggal,r.nobukti,r.nourut,r.ket,Number(r.jumlah).toFixed(2)].map(v=>String(v??'').trim().toUpperCase()).join('|')}
function cancelNpImport(){pendingNpImport=null;$('np-import-review').hidden=true;$('np-file').value='';setMessage('np-message','Pratinjau impor dibatalkan. Data yang sudah tersimpan tidak berubah.')}
$('np-import-cancel').onclick=cancelNpImport;
$('np-file').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 try{
  let rows,p=null;
  if(f.name.toLowerCase().endsWith('.dbf')){p=parseDBF(await f.arrayBuffer());rows=dbfToNp(p)}
  else if(/\.xlsx?$/i.test(f.name))rows=csvToNp(xlsxFirstSheetToCsv(await f.arrayBuffer()));
  else rows=csvToNp(await f.text());
  const valid=rows.filter(r=>r.sandi&&r.nobukti&&Number.isFinite(Number(r.jumlah))),rejected=rows.length-valid.length;
  const mode=$('np-import-mode').value;
  const existing=new Set(state.nptrans.map(npKey)),incoming=new Set();let duplicates=0;
  if(mode==='merge'){for(const row of valid){const k=npKey(row);if(existing.has(k)||incoming.has(k))duplicates++;else incoming.add(k)}}
  pendingNpImport={fileName:f.name,rows:valid,parsed:p,rejected,mode,duplicates,totalRead:rows.length};
  const modeName={merge:'Gabungkan tanpa duplikat',append:'Tambah semua baris',replace:'Ganti seluruh data NPTRANS'}[mode];
  $('np-import-review-title').textContent='Pratinjau: '+f.name;
  $('np-import-review-detail').textContent='Mode: '+modeName+' · Dibaca '+rows.length+' record · Valid '+valid.length+' · Duplikat yang akan dilewati '+(mode==='merge'?duplicates:0)+' · Ditolak '+rejected+'. Belum ada data yang disimpan.';
  $('np-import-review').hidden=false;
  setMessage('np-message','File berhasil dibaca. Periksa ringkasan di bawah, lalu tekan “Setujui & masukkan data” untuk melanjutkan.','good');
 }catch(err){pendingNpImport=null;$('np-import-review').hidden=true;setMessage('np-message','Pembacaan file gagal: '+err.message,'bad')}finally{$('np-file').value=''}
};
$('np-import-confirm').onclick=async()=>{
 if(!pendingNpImport){setMessage('np-message','Tidak ada file yang menunggu persetujuan.','bad');return}
 if(!requireImportPassword('Import Data NPTRANS'))return;
 const batch=pendingNpImport;if(batch.rows.some(r=>isPeriodLocked(String(isoNpDate(r.tanggal)).slice(0,7)))){setMessage('np-message','Import diblokir: data berisi tanggal pada periode yang sudah ditutup.','bad');return}
 try{
  let added=0,skipped=0,importedRows=[];
  if(batch.mode==='replace'){
   if(!confirm('PERINGATAN: Ganti seluruh '+state.nptrans.length+' baris NPTRANS yang tersimpan dengan '+batch.rows.length+' baris dari '+batch.fileName+'?'))return;
   state.nptrans=batch.rows.slice();importedRows=state.nptrans.slice();added=batch.rows.length;
  }else if(batch.mode==='append'){state.nptrans.push(...batch.rows);importedRows=batch.rows.slice();added=batch.rows.length}
  else{
   const seen=new Set(state.nptrans.map(npKey));
   for(const row of batch.rows){const k=npKey(row);if(seen.has(k)){skipped++;continue}seen.add(k);state.nptrans.push(row);importedRows.push(row);added++}
  }
  if(batch.parsed)state.npTemplate={fields:batch.parsed.fields,version:batch.parsed.version};
  const missingAccounts=syncNptransSandis();const draftResult=createNpDraftJournals(importedRows);const draftCreated=draftResult.created;await persist();pendingNpImport=null;$('np-import-review').hidden=true;npPage=1;renderAccounts();renderNptrans();renderJournals();
  setMessage('np-message','Persetujuan berhasil. File '+batch.fileName+' · dibaca '+batch.totalRead+' · ditambahkan '+added+' · duplikat dilewati '+skipped+' · ditolak '+batch.rejected+' · total tersimpan '+state.nptrans.length+' · SANDI baru ditambahkan ke master akun dengan nama kosong: '+missingAccounts+' · draft jurnal otomatis dibuat: '+draftCreated+'. Buka Daftar Jurnal, pilih Edit, lalu tentukan debit/kredit sebelum posting.','good');
  toast('Impor massal disetujui: '+added+' baris ditambahkan.');if(draftCreated>0){go('journal-list');toast(draftCreated+' draft jurnal siap dilengkapi debit/kredit.')}
 }catch(err){setMessage('np-message','Penyimpanan impor gagal: '+err.message,'bad')}
};
$('np-template').onchange=async e=>{const f=e.target.files[0];if(!f)return;if(!requireImportPassword('Memuat Template DBF NPTRANS')){e.target.value='';return}try{const p=parseDBF(await f.arrayBuffer());state.npTemplate={fields:p.fields,version:p.version};await persist();renderNptrans();setMessage('np-message','Struktur template DBF berhasil dibaca: '+p.fields.map(x=>x.name+'('+x.type+','+x.length+')').join(' · '),'good')}catch(err){setMessage('np-message','Template gagal dibaca: '+err.message,'bad')}e.target.value=''};
function accountTemplateRows(){return [['SANDI','NAMA'],['114.130.2','Persediaan Barang'],['114.140.2','Persediaan Bahan Baku'],['716.100.','Biaya Operasional']]}
function exportAccountTemplateCsv(){const rows=accountTemplateRows();downloadBlob(new Blob(['\\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\\r\\n')],{type:'text/csv;charset=utf-8'}),'Format-Import-Master-Akun-SBP.csv')}
function exportAccountTemplateXlsx(){exportXlsxSheet('Format-Import-Master-Akun-SBP.xlsx','Master Akun',accountTemplateRows())}
$('download-account-template-csv').onclick=exportAccountTemplateCsv;
$('download-account-template-xlsx').onclick=exportAccountTemplateXlsx;
let selectedAccountFile=null,pendingAccountImport=null;
 $('account-file').onchange=e=>{selectedAccountFile=e.target.files?.[0]||null;pendingAccountImport=null;$('account-import-review').hidden=true;$('import-account-button').disabled=!selectedAccountFile;$('account-import-status').textContent=selectedAccountFile?'File dipilih: '+selectedAccountFile.name+'. Tekan Periksa & Pratinjau.':'Belum ada file master akun dipilih.'};
 $('import-account-button').onclick=async()=>{const f=selectedAccountFile;if(!f)return;$('import-account-button').disabled=true;try{let accounts=[];
  if(f.name.toLowerCase().endsWith('.dbf')){const p=parseDBF(await f.arrayBuffer());const fields=p.fields.map(x=>norm(x.name));if(!fields.includes('SANDI'))throw Error('Kolom SANDI tidak ditemukan pada DBF.');accounts=p.records.map((r,index)=>{const o={};Object.keys(r).forEach(k=>o[norm(k)]=r[k]);return{code:String(o.SANDI??o.KODE??'').trim(),name:String(o.DES??o.NAMA??o.NAMAAKUN??o.KET??'').trim(),_row:index+1}}).filter(x=>x.code)}
  else accounts=/\.xlsx?$/i.test(f.name)?xlsxToAccounts(await f.arrayBuffer()):csvToAccounts(await f.text());
  if(!accounts.length)throw Error('Tidak ditemukan akun dengan SANDI terisi.');
  const seen=new Set(),errors=[],known=new Map(state.accounts.map(x=>[String(x.code),x]));accounts.forEach((x,i)=>{if(!x.code)errors.push('Baris '+(x._row||i+2)+': SANDI kosong.');if(seen.has(x.code))errors.push('Baris '+(x._row||i+2)+': SANDI duplikat '+x.code+'.');seen.add(x.code)});
  const added=accounts.filter(x=>!known.has(x.code)).length,updated=accounts.length-added;pendingAccountImport={fileName:f.name,accounts,errors};
  $('account-import-summary').textContent=accounts.length+' akun dibaca · '+added+' baru · '+updated+' diperbarui';$('account-import-detail').textContent=errors.length?errors.length+' kesalahan. Perbaiki file sebelum menyimpan.':'Periksa isi file. Belum ada data yang disimpan.';
  $('account-import-errors').hidden=!errors.length;$('account-import-errors').innerHTML=errors.length?'<b>Hasil pemeriksaan:</b><ul>'+errors.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'';
  $('account-import-rows').innerHTML=accounts.slice(0,300).map(x=>'<tr><td>'+(x._row||'—')+'</td><td>'+esc(x.code)+'</td><td>'+esc(x.name)+'</td><td>'+(known.has(x.code)?'PERBARUI':'TAMBAH')+'</td></tr>').join('');
  $('account-import-confirm').disabled=!!errors.length;$('account-import-review').hidden=false;$('account-import-status').textContent='Pratinjau siap: '+f.name;
 }catch(err){pendingAccountImport=null;$('account-import-status').textContent='Gagal membaca file: '+err.message;toast('Import akun gagal: '+err.message)}finally{$('import-account-button').disabled=!selectedAccountFile}};
 $('account-import-confirm').onclick=async()=>{const b=pendingAccountImport;if(!b||b.errors.length)return;if(!requireImportPassword('Import Master Akun'))return;if(!confirm('Simpan '+b.accounts.length+' akun dari '+b.fileName+'? SANDI yang sudah ada akan diperbarui.'))return;try{const map=new Map(state.accounts.map(x=>[String(x.code),x]));let added=0,updated=0;b.accounts.forEach(x=>{const v={code:x.code,name:x.name};if(map.has(x.code)){Object.assign(map.get(x.code),v);updated++}else{map.set(x.code,v);added++}});state.accounts=[...map.values()];await persist();renderAccounts();renderNptrans();const msg='Import berhasil: '+b.accounts.length+' record · '+added+' akun baru · '+updated+' akun diperbarui.';$('account-import-status').textContent=msg;toast(msg);pendingAccountImport=null;$('account-import-review').hidden=true;$('account-file').value='';selectedAccountFile=null;$('import-account-button').disabled=true}catch(err){$('account-import-status').textContent='Penyimpanan gagal: '+err.message}};
 $('account-import-cancel').onclick=()=>{pendingAccountImport=null;$('account-import-review').hidden=true;$('account-file').value='';selectedAccountFile=null;$('import-account-button').disabled=true;$('account-import-status').textContent='Pratinjau dibatalkan. Data tidak berubah.'};
 $('clear-np-data').onclick=async()=>{
 const count=state.nptrans.length;
 const linkedDrafts=state.journals.filter(j=>j.status==='draft'&&j.source==='NPTRANS').length;
 if(!count&&!linkedDrafts){setMessage('np-message','Tidak ada data NPTRANS yang perlu dibersihkan.','');return}
 const ok=confirm('BERSIHKAN DATA NPTRANS?\\n\\nData transaksi NPTRANS ('+count+' baris) dan draft jurnal hasil impor NPTRANS ('+linkedDrafts+' jurnal) akan dihapus.\\n\\nMaster akun, jurnal manual/terposting, dan template DBF tidak akan dihapus. Tindakan ini tidak dapat dibatalkan. Lanjutkan?');
 if(!ok)return;
 state.nptrans=[];
 state.journals=state.journals.filter(j=>!(j.status==='draft'&&j.source==='NPTRANS'));
 pendingNpImport=null;
 $('np-import-review').hidden=true;
 $('np-file').value='';
 npPage=1;
 await persist();
 renderNptrans();
 renderJournals();
 renderDashboard();
 setMessage('np-message','Data NPTRANS berhasil dibersihkan. '+count+' baris transaksi dan '+linkedDrafts+' draft jurnal NPTRANS dihapus. Master akun, jurnal manual/terposting, dan template DBF tetap dipertahankan.','good');
 toast('Data NPTRANS berhasil dibersihkan.');
};
$('np-search').addEventListener('input',()=>{npPage=1;renderNptrans()});$('np-prev').onclick=()=>{npPage=Math.max(1,npPage-1);renderNptrans()};$('np-next').onclick=()=>{npPage++;renderNptrans()};$('export-np-csv').onclick=exportNpCsv;$('export-np-xlsx').onclick=exportNpXlsx;$('export-np-dbf').onclick=exportDbf;

function isPostedJournal(j){return String(j?.status??'').trim().toLowerCase()==='posted'}
function getOpeningBalanceForAccount(period,accountCode){
 const target=String(period||''),code=String(accountCode??'').trim();
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(target)||!code)return {net:0,source:'Belum ada saldo · Rp0',explicit:false,anchorPeriod:''};
 const openings=(Array.isArray(state.openingBalances)?state.openingBalances:[]).filter(x=>String(x.accountCode??'').trim()===code&&/^\d{4}-(0[1-9]|1[0-2])$/.test(String(x.period||'')));
 const exact=openings.filter(x=>String(x.period)===target);
 if(exact.length){const net=exact.reduce((n,x)=>n+Number(x.debit||0)-Number(x.credit||0),0);return {net,source:'Saldo manual '+target,explicit:true,anchorPeriod:target,note:exact.map(x=>String(x.note||'').trim()).filter(Boolean).join(' · ')}}
 const prior=openings.filter(x=>String(x.period)<target).map(x=>String(x.period)).sort(),anchor=prior.length?prior[prior.length-1]:'';
 let net=0;
 if(anchor)openings.filter(x=>String(x.period)===anchor).forEach(x=>{net+=Number(x.debit||0)-Number(x.credit||0)});
 (Array.isArray(state.journals)?state.journals:[]).filter(j=>{const month=String(j.date||'').slice(0,7);return isPostedJournal(j)&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&month<target&&(!anchor||month>=anchor)}).forEach(j=>(Array.isArray(j.lines)?j.lines:[]).filter(l=>String(l.code??'').trim()===code).forEach(l=>{net+=Number(l.debit||0)-Number(l.credit||0)}));
 const hasPriorJournal=(Array.isArray(state.journals)?state.journals:[]).some(j=>isPostedJournal(j)&&String(j.date||'').slice(0,7)<target&&(Array.isArray(j.lines)?j.lines:[]).some(l=>String(l.code??'').trim()===code));
 return {net,source:anchor?'Dari saldo akhir '+anchor:(hasPriorJournal?'Akumulasi jurnal sebelum '+target:'Belum ada saldo · Rp0'),explicit:false,anchorPeriod:anchor};
}
function getTrialBalanceRows(period){
 const movement=new Map();
 (Array.isArray(state.journals)?state.journals:[]).filter(j=>isPostedJournal(j)&&String(j.date||'').slice(0,7)===String(period)).forEach(j=>(Array.isArray(j.lines)?j.lines:[]).forEach(l=>{
  const code=String(l.code??'').trim();if(!code)return;const v=movement.get(code)||{debit:0,credit:0};v.debit+=Number(l.debit||0);v.credit+=Number(l.credit||0);movement.set(code,v);
 }));
 const codes=new Set([...(state.accounts||[]).map(a=>String(a.code??'').trim()),...(state.openingBalances||[]).map(x=>String(x.accountCode??'').trim()),...(state.journals||[]).flatMap(j=>(Array.isArray(j.lines)?j.lines:[]).map(l=>String(l.code??'').trim()))]);codes.delete('');
 return [...codes].sort((a,b)=>a.localeCompare(b)).map(code=>{
  const account=(state.accounts||[]).find(a=>String(a.code)===code),opening=getOpeningBalanceForAccount(period,code),netOpening=opening.net,move=movement.get(code)||{debit:0,credit:0},net=netOpening+move.debit-move.credit;
  return {code,name:account?.name||'(Akun tidak ditemukan)',openingDebit:Math.max(netOpening,0),openingCredit:Math.max(-netOpening,0),debit:move.debit,credit:move.credit,endingDebit:Math.max(net,0),endingCredit:Math.max(-net,0),balance:net};
 });
}
function ledgerOpeningNet(period,account){return getOpeningBalanceForAccount(period,account?.code).net}
function getLedgerTransactionsRange(from,to,code){
 const account=state.accounts.find(a=>String(a.code)===String(code));if(!account)return null;
 const validDate=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const parsed=new Date(value+'T00:00:00Z');return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value};
 if(!validDate(from)||!validDate(to)||from>to)return null;
 const firstMonth=from.slice(0,7),openingNet=ledgerOpeningNet(firstMonth,account);
 let carried=openingNet;
 (Array.isArray(state.journals)?state.journals:[]).filter(j=>isPostedJournal(j)&&String(j.date||'')>=firstMonth+'-01'&&String(j.date||'')<from).forEach(j=>(Array.isArray(j.lines)?j.lines:[]).filter(l=>String(l.code)===String(code)).forEach(l=>{carried+=Number(l.debit||0)-Number(l.credit||0)}));
 const rows=[{date:from,number:'SALDO AWAL',description:'Saldo awal dibawa ke awal rentang',debit:Math.max(carried,0),credit:Math.max(-carried,0),kind:'opening'}];
 (Array.isArray(state.journals)?state.journals:[]).filter(j=>isPostedJournal(j)&&String(j.date||'')>=from&&String(j.date||'')<=to).forEach(j=>(Array.isArray(j.lines)?j.lines:[]).filter(l=>String(l.code)===String(code)).forEach(l=>rows.push({date:String(j.date||''),number:String(j.number||''),description:String(j.description||'')+(l.note?' · '+l.note:''),debit:Number(l.debit||0),credit:Number(l.credit||0),kind:'movement'})));
 rows.sort((a,b)=>a.date.localeCompare(b.date)||(a.kind==='opening'?-1:b.kind==='opening'?1:0)||a.number.localeCompare(b.number));
 let balance=0;rows.forEach(r=>{balance+=r.debit-r.credit;r.balance=balance;r.balanceDebit=Math.max(balance,0);r.balanceCredit=Math.max(-balance,0)});
 return {account,rows,openingNet:carried,endingNet:balance,from,to};
}
function getLedgerSelection(){
 const mode=$('ledger-mode').value;
 if(mode==='month'){const p=$('ledger-period').value;return p?{from:p+'-01',to:p+'-'+String(new Date(Number(p.slice(0,4)),Number(p.slice(5,7)),0).getDate()).padStart(2,'0'),label:p}:null}
 if(mode==='year'){const y=Number($('ledger-year').value);return Number.isInteger(y)&&y>=1900&&y<=2200?{from:y+'-01-01',to:y+'-12-31',label:String(y)}:null}
 const from=$('ledger-from').value,to=$('ledger-to').value;
 return from&&to&&from<=to?{from,to,label:from+' s.d. '+to}:null;
}
function updateLedgerPeriodMode(){
 const mode=$('ledger-mode').value;
 $('ledger-month-wrap').hidden=mode!=='month';$('ledger-year-wrap').hidden=mode!=='year';
 $('ledger-from-wrap').hidden=mode!=='range';$('ledger-to-wrap').hidden=mode!=='range';
}
function getAccountJournalStatus(from,to,code){
 const rows=[];
 (Array.isArray(state.journals)?state.journals:[]).filter(j=>String(j.date||'')>=from&&String(j.date||'')<=to).forEach(j=>{
  (Array.isArray(j.lines)?j.lines:[]).filter(l=>String(l.code)===String(code)).forEach(l=>{
   const raw=String(j.status||'').trim().toLowerCase(),status=['cancelled','canceled','void','dibatalkan','batal'].includes(raw)?'cancelled':raw==='draft'?'draft':raw==='posted'?'posted':'unknown';
   rows.push({date:String(j.date||''),number:String(j.number||''),description:String(j.description||''),note:String(l.note||''),status,rawStatus:String(j.status||'TANPA STATUS'),debit:Number(l.debit||0),credit:Number(l.credit||0),id:j.id});
  });
 });
 return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.number.localeCompare(b.number));
}
function normalizeLedgerAccountSearch(value){
 return String(value??'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLocaleLowerCase('id-ID').replace(/\\s+/g,' ').trim();
}
function getLedgerAccountCodes(){
 return Array.from(document.querySelectorAll('#ledger-account-checklist input[type="checkbox"]:checked')).map(input=>String(input.value||'').trim()).filter(Boolean);
}
function getLedgerVisibleAccountOptions(){
 return Array.from(document.querySelectorAll('#ledger-account-checklist .ledger-account-option')).filter(row=>!row.hidden);
}
function updateLedgerSelectedCount(){
 const count=getLedgerAccountCodes().length,host=$('ledger-selected-count');
 if(host)host.textContent=count.toLocaleString('id-ID')+' akun dipilih';
 updateLedgerSearchCount();
}
function updateLedgerSearchCount(){
 const host=$('ledger-search-count');
 if(!host)return;
 const total=state.accounts.length,visible=getLedgerVisibleAccountOptions().length;
 host.textContent=visible.toLocaleString('id-ID')+' dari '+total.toLocaleString('id-ID')+' akun';
}
function filterLedgerAccountChecklist(){
 const query=normalizeLedgerAccountSearch($('ledger-account-search')?.value||'');
 const rows=Array.from(document.querySelectorAll('#ledger-account-checklist .ledger-account-option'));
 rows.forEach(row=>{
  const code=row.dataset.code||'',name=row.dataset.name||'';
  row.hidden=!!query&&!normalizeLedgerAccountSearch(code+' '+name).includes(query);
 });
 updateLedgerSearchCount();
}
function renderLedgerAccountChecklist(currentCodes){
 const host=$('ledger-account-checklist');
 if(!host)return;
 const accounts=state.accounts.slice().sort((a,b)=>String(a.code).localeCompare(String(b.code),'id'));
 host.innerHTML=accounts.map(a=>{
  const code=String(a.code??''),name=String(a.name||'(Tanpa nama)');
  return '<label class="ledger-account-option" data-code="'+esc(code)+'" data-name="'+esc(name)+'"><input type="checkbox" value="'+esc(code)+'" '+(currentCodes.includes(code)?'checked':'')+'><span><b>'+esc(code)+'</b><small>'+esc(name)+'</small></span></label>';
 }).join('')||'<div class="empty">Master akun belum tersedia.</div>';
 host.querySelectorAll('input[type="checkbox"]').forEach(input=>input.addEventListener('change',renderLedger));
 filterLedgerAccountChecklist();
}
function ledgerNetDisplay(value){
 const n=Number(value||0);
 return Math.abs(n)<0.005?'0':(n<0?'-':'')+money(Math.abs(n));
}
function renderLedger(){
 const selection=getLedgerSelection(),current=getLedgerAccountCodes();
 renderLedgerAccountChecklist(current);
 const codes=getLedgerAccountCodes();updateLedgerSelectedCount();
 if(!selection||!codes.length){
  $('ledger-summary').innerHTML='';
  $('ledger-content').innerHTML='<div class="empty">Pilih periode dan satu atau beberapa akun untuk menampilkan buku besar.</div>';
  renderAccountJournalStatus(selection?.from,selection?.to,'');return;
 }
 const results=codes.map(code=>getLedgerTransactionsRange(selection.from,selection.to,code)).filter(Boolean);
 if(!results.length){$('ledger-summary').innerHTML='';$('ledger-content').innerHTML='<div class="empty">Data akun tidak ditemukan.</div>';return}
 const totalDebit=results.reduce((n,r)=>n+r.rows.filter(x=>x.kind==='movement').reduce((s,x)=>s+x.debit,0),0);
 const totalCredit=results.reduce((n,r)=>n+r.rows.filter(x=>x.kind==='movement').reduce((s,x)=>s+x.credit,0),0);
 const ending=results.reduce((n,r)=>n+r.endingNet,0);
 $('ledger-summary').innerHTML='<div><span>Jumlah akun</span><b>'+results.length+'</b></div><div><span>Periode</span><b>'+esc(selection.label)+'</b></div><div><span>Total mutasi debit</span><b>'+money(totalDebit)+'</b></div><div><span>Total mutasi kredit</span><b>'+money(totalCredit)+'</b></div><div><span>Akumulasi saldo akhir bersih</span><b>'+money(ending)+'</b></div>';
 $('ledger-content').innerHTML=results.map(result=>{
  const movements=result.rows.filter(r=>r.kind==='movement'),debit=movements.reduce((n,r)=>n+r.debit,0),credit=movements.reduce((n,r)=>n+r.credit,0);
  return '<section class="ledger-account-result"><div class="panel-head"><div><h3>'+esc(result.account.code)+' · '+esc(result.account.name)+'</h3><p>Saldo awal '+ledgerNetDisplay(result.openingNet)+' · Mutasi debit '+money(debit)+' · Mutasi kredit '+money(credit)+' · Saldo akhir '+ledgerNetDisplay(result.endingNet)+'</p></div></div><table><thead><tr><th>Tanggal</th><th>No. Bukti</th><th>Keterangan</th><th>Debit</th><th>Kredit</th><th>Saldo</th></tr></thead><tbody>'+result.rows.map(r=>'<tr><td>'+esc(r.kind==='opening'?'Awal rentang':fmtDate(r.date))+'</td><td><b>'+esc(r.number)+'</b></td><td>'+esc(r.description)+'</td><td class="num">'+(r.debit?money(r.debit):'—')+'</td><td class="num">'+(r.credit?money(r.credit):'—')+'</td><td class="num">'+ledgerNetDisplay(r.balance)+'</td></tr>').join('')+'</tbody><tfoot><tr><th colspan="3">TOTAL MUTASI</th><th>'+money(debit)+'</th><th>'+money(credit)+'</th><th>Saldo akhir: '+ledgerNetDisplay(result.endingNet)+'</th></tr></tfoot></table></section>';
 }).join('<div class="ledger-account-separator"></div>');
 renderAccountJournalStatusMulti(selection.from,selection.to,codes);
}
function renderAccountJournalStatusMulti(from,to,codes){
 const host=$('ledger-status-content'),summary=$('ledger-status-summary');
 if(!from||!to||!codes.length){summary.innerHTML='';host.innerHTML='<div class="empty">Pilih periode dan satu atau beberapa akun untuk melihat status transaksi.</div>';return}
 const all=codes.flatMap(code=>getAccountJournalStatus(from,to,code).map(r=>({...r,code,account:state.accounts.find(a=>String(a.code)===code)?.name||''})));
 const filter=$('ledger-status-filter')?.value||'all',rows=all.filter(r=>filter==='all'||r.status===filter);
 const groups={posted:all.filter(r=>r.status==='posted'),draft:all.filter(r=>r.status==='draft'),cancelled:all.filter(r=>r.status==='cancelled'),unknown:all.filter(r=>r.status==='unknown')};
 const total=(items,key)=>items.reduce((n,r)=>n+r[key],0),card=(label,items)=>'<div><span>'+label+' · '+items.length+' baris akun</span><b>D '+money(total(items,'debit'))+' / K '+money(total(items,'credit'))+'</b></div>';
 summary.innerHTML=card('POSTED',groups.posted)+card('DRAFT',groups.draft)+card('DIBATALKAN',groups.cancelled)+card('STATUS LAIN / KOSONG',groups.unknown)+'<p class="footnote ledger-status-footnote">Status transaksi digabung dari '+codes.length+' akun terpilih. Jumlah dihitung per baris akun.</p>';
 host.innerHTML=rows.length?'<table><thead><tr><th>SANDI</th><th>Nama Akun</th><th>Tanggal</th><th>No. Bukti</th><th>Keterangan jurnal</th><th>Keterangan baris</th><th>Status</th><th>Debit</th><th>Kredit</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.code)+'</td><td>'+esc(r.account)+'</td><td>'+esc(fmtDate(r.date))+'</td><td><b>'+esc(r.number)+'</b></td><td>'+esc(r.description)+'</td><td>'+esc(r.note)+'</td><td><span class="tag '+(r.status==='posted'?'np-ok':r.status==='draft'?'np-warn':'')+'">'+esc(r.rawStatus)+'</span></td><td class="num">'+money(r.debit)+'</td><td class="num">'+money(r.credit)+'</td></tr>').join('')+'</tbody><tfoot><tr><th colspan="7">TOTAL BARIS TERPILIH</th><th>'+money(total(rows,'debit'))+'</th><th>'+money(total(rows,'credit'))+'</th></tr></tfoot></table>':'<div class="empty">Tidak ada transaksi untuk filter status ini.</div>';
}
function exportLedgerXlsx(){
 const selection=getLedgerSelection(),codes=getLedgerAccountCodes();
 if(!selection||!codes.length){toast('Pilih satu atau beberapa akun dan periode yang benar terlebih dahulu.');return}
 const rows=[['BUKU BESAR PER AKUN'],['PERIODE',selection.label],['JUMLAH AKUN',codes.length],[]];
 codes.forEach(code=>{
  const result=getLedgerTransactionsRange(selection.from,selection.to,code);if(!result)return;
  rows.push(['SANDI',result.account.code,'NAMA AKUN',result.account.name],['SALDO AWAL',result.openingNet],[],['TANGGAL','NO BUKTI','KETERANGAN','DEBIT','KREDIT','SALDO DEBIT','SALDO KREDIT']);
  result.rows.forEach(r=>rows.push([r.kind==='opening'?'SALDO AWAL':r.date,r.number,r.description,r.debit,r.credit,r.balanceDebit,r.balanceCredit]));
  rows.push(['MUTASI DEBIT',result.rows.filter(r=>r.kind==='movement').reduce((n,r)=>n+r.debit,0),'MUTASI KREDIT',result.rows.filter(r=>r.kind==='movement').reduce((n,r)=>n+r.credit,0),'SALDO AKHIR',result.endingNet],[]);
 });
 exportXlsxSheet('Buku-Besar-Multi-Akun-'+selection.label.replace(/[^0-9A-Za-z-]/g,'_')+'.xlsx','Buku Besar',rows);
}
$('ledger-period').value=new Date().toISOString().slice(0,7);
$('ledger-year').value=String(new Date().getFullYear());
$('ledger-from').value=new Date().toISOString().slice(0,10);
$('ledger-to').value=new Date().toISOString().slice(0,10);
$('ledger-mode').addEventListener('change',()=>{updateLedgerPeriodMode();renderLedger()});
$('ledger-period').addEventListener('change',renderLedger);
$('ledger-year').addEventListener('change',renderLedger);
$('ledger-from').addEventListener('change',renderLedger);
$('ledger-to').addEventListener('change',renderLedger);
$('ledger-account-search').addEventListener('input',filterLedgerAccountChecklist);
$('ledger-select-all').addEventListener('click',()=>{
 const visible=getLedgerVisibleAccountOptions();
 if(!visible.length){toast('Tidak ada akun yang cocok dengan pencarian.');return}
 visible.forEach(row=>{const input=row.querySelector('input[type="checkbox"]');if(input)input.checked=true});
 renderLedger();
});

$('ledger-clear-selection').addEventListener('click',()=>{document.querySelectorAll('#ledger-account-checklist input[type="checkbox"]').forEach(input=>input.checked=false);renderLedger()});
$('ledger-status-filter').addEventListener('change',()=>{const s=getLedgerSelection();renderAccountJournalStatusMulti(s?.from,s?.to,getLedgerAccountCodes())});
$('ledger-refresh').onclick=renderLedger;
$('ledger-export').onclick=exportLedgerXlsx;
updateLedgerPeriodMode();
function exportTrialBalanceXlsx(){const period=$('report-period').value,rows=getTrialBalanceRows(period);const data=[['PERIODE',period],[],['SANDI','NAMA AKUN','SALDO AWAL DEBIT','SALDO AWAL KREDIT','MUTASI DEBIT','MUTASI KREDIT','SALDO AKHIR DEBIT','SALDO AKHIR KREDIT','SALDO BERSIH D/(K)'],...rows.map(r=>[r.code,r.name,r.openingDebit,r.openingCredit,r.debit,r.credit,r.endingDebit,r.endingCredit,r.balance])];exportXlsxSheet('Neraca-Percobaan-'+period+'.xlsx','Neraca Percobaan',data)}
function renderTrialBalance(){
 const period=$('report-period').value,rows=getTrialBalanceRows(period),sum=k=>rows.reduce((n,r)=>n+Number(r[k]||0),0),ed=sum('endingDebit'),ec=sum('endingCredit'),difference=ed-ec,balanced=Math.abs(difference)<.005;
 const md=sum('debit'),mc=sum('credit');
 const signed=(value)=>Math.abs(value)<.005?'0':money(Math.abs(value))+' '+(value>0?'D':'K');
 const plainNet=(value)=>Math.abs(value)<.005?'0':(value<0?'-':'')+money(Math.abs(value));
 const card=(label,value)=>'<div class="trial-summary-card"><span>'+label+'</span><b>'+value+'</b></div>';
 $('trial-balance').innerHTML=rows.length?
  '<div class="trial-summary-grid">'+card('Jumlah akun',rows.length.toLocaleString('id-ID')+' akun')+card('Total mutasi debit',money(md))+card('Total mutasi kredit',money(mc))+'<div class="trial-summary-card"><span>Selisih saldo akhir</span><b class="'+(balanced?'balance-ok':'balance-warn')+'">'+money(difference)+'</b><small class="'+(balanced?'balance-ok':'balance-warn')+'">'+(balanced?'SEIMBANG':'BELUM SEIMBANG')+'</small></div></div>'+
 '<div class="table-wrap trial-table-wrap"><table class="trial-compact-table"><thead><tr><th rowspan="2">SANDI</th><th rowspan="2">NAMA AKUN</th><th rowspan="2">SALDO AWAL</th><th colspan="2">MUTASI PERIODE</th><th rowspan="2">SALDO AKHIR</th></tr><tr><th>DEBIT</th><th>KREDIT</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.code)+'</td><td>'+esc(r.name)+'</td><td class="num">'+plainNet(r.openingDebit-r.openingCredit)+'</td><td class="num">'+money(r.debit)+'</td><td class="num">'+money(r.credit)+'</td><td class="num"><b>'+plainNet(r.balance)+'</b></td></tr>').join('')+'</tbody><tfoot><tr><th colspan="2">TOTAL</th><th class="num">'+plainNet(sum('openingDebit')-sum('openingCredit'))+'</th><th class="num">'+money(md)+'</th><th class="num">'+money(mc)+'</th><th class="num">'+plainNet(difference)+'</th></tr></tfoot></table></div>'+
 '<p class="trial-balance-check"><b>'+(balanced?'Neraca percobaan seimbang.':'Neraca percobaan belum seimbang.')+'</b> Total saldo akhir debit '+money(ed)+' · kredit '+money(ec)+'.</p>'
 :'<div class="empty">Belum ada saldo awal atau jurnal POSTED untuk periode ini.</div>';
}
$('report-period').value=state.periodControl?.activePeriod||currentMonthKey();
$('report-period').addEventListener('change',renderTrialBalance);
const comparisonNow=new Date();$('comparison-date-a').value=(comparisonNow.getFullYear()-1)+'-'+String(comparisonNow.getMonth()+1).padStart(2,'0');
$('comparison-date-b').value=comparisonNow.toISOString().slice(0,7);
$('comparison-generate').onclick=renderBalanceComparison;
$('comparison-export').onclick=exportBalanceComparison;
$('comparison-print').onclick=printBalanceComparison;
$('comparison-filter-toggle').onclick=()=>{const panel=$('comparison-filter-panel'),opening=panel.hidden;panel.hidden=!opening;$('comparison-filter-toggle').setAttribute('aria-expanded',String(opening));$('comparison-filter-toggle').innerHTML='<i data-lucide="'+(opening?'chevron-up':'sliders-horizontal')+'"></i> '+(opening?'Sembunyikan Filter':'Filter Laporan');if(window.lucide?.createIcons)window.lucide.createIcons()};
['comparison-search','comparison-filter-group','comparison-filter-status','comparison-codes','comparison-display-mode'].forEach(id=>$(id).addEventListener(id==='comparison-search'?'input':'change',()=>{if($('comparison-report').dataset.generated==='1')renderBalanceComparison()}));


const BALANCE_MAPPING_GROUPS=['Aktiva Lancar','Aktiva Tidak Lancar','Kontra Aktiva','Liabilitas Jangka Pendek','Liabilitas Jangka Panjang','Ekuitas'];
let balanceMappingDraft={};
function initBalanceMapping(){
 state.balanceMappings=state.balanceMappings&&typeof state.balanceMappings==='object'?state.balanceMappings:{};
 balanceMappingDraft={...state.balanceMappings};
 $('mapping-search').oninput=renderBalanceMapping;
 $('mapping-filter').onchange=renderBalanceMapping;
 $('mapping-select-all').onchange=e=>document.querySelectorAll('#mapping-rows .mapping-select').forEach(x=>x.checked=e.target.checked);
 $('mapping-apply-bulk').onclick=()=>{
  const group=$('mapping-bulk-group').value,selected=[...document.querySelectorAll('#mapping-rows .mapping-select:checked')];
  if(!group)return toast('Pilih kelompok tujuan terlebih dahulu.');
  if(!selected.length)return toast('Centang akun yang akan dipetakan.');
  selected.forEach(box=>{balanceMappingDraft[box.dataset.code]=group});
  renderBalanceMapping();toast(selected.length+' akun masuk antrean pemetaan. Tekan Simpan Pemetaan.');
 };
 $('mapping-save').onclick=async()=>{
  const clean={};Object.entries(balanceMappingDraft).forEach(([code,group])=>{if(BALANCE_MAPPING_GROUPS.includes(group))clean[String(code)]=group});
  state.balanceMappings=clean;await persist();balanceMappingDraft={...clean};
  setMessage('mapping-message','Pemetaan berhasil disimpan. '+Object.keys(clean).length+' akun telah memiliki kelompok.','good');
  renderBalanceMapping();toast('Pemetaan SANDI tersimpan.');
 };
 renderBalanceMapping();
}
function renderBalanceMapping(){
 if(!$('mapping-rows'))return;
 const q=($('mapping-search').value||'').trim().toLowerCase(),filter=$('mapping-filter').value;
 const rows=[...(state.accounts||[])].sort((x,y)=>String(x.code).localeCompare(String(y.code)));
 const filtered=rows.filter(acc=>{
  const group=balanceMappingDraft[String(acc.code)]||'';
  return (!q||(String(acc.code)+' '+String(acc.name)).toLowerCase().includes(q))&&(filter==='all'||(filter==='unmapped'&&!group)||(filter==='mapped'&&!!group));
 });
 const mapped=rows.filter(x=>BALANCE_MAPPING_GROUPS.includes(balanceMappingDraft[String(x.code)])).length;
 $('mapping-status').textContent=rows.length+' akun Master Akun · '+mapped+' sudah dipetakan · '+(rows.length-mapped)+' belum dipetakan · '+filtered.length+' ditampilkan';
 $('mapping-rows').innerHTML=filtered.length?filtered.map(acc=>{
  const code=String(acc.code),group=balanceMappingDraft[code]||'';
  return '<tr><td><input class="mapping-select" type="checkbox" data-code="'+esc(code)+'" aria-label="Pilih '+esc(code)+'"></td><td><b>'+esc(code)+'</b></td><td>'+esc(acc.name)+'</td><td><select class="mapping-row-group" data-code="'+esc(code)+'"><option value="">— Belum dipetakan —</option>'+BALANCE_MAPPING_GROUPS.map(g=>'<option value="'+esc(g)+'"'+(group===g?' selected':'')+'>'+esc(g)+'</option>').join('')+'</select></td><td><span class="mapping-pill '+(group?'mapped':'unmapped')+'">'+(group?'Sudah dipetakan':'Belum dipetakan')+'</span></td></tr>';
 }).join(''):'<tr><td colspan="5" class="empty">Tidak ada akun yang sesuai dengan pencarian atau filter.</td></tr>';
 document.querySelectorAll('.mapping-row-group').forEach(select=>select.onchange=()=>{balanceMappingDraft[select.dataset.code]=select.value;renderBalanceMapping()});
 $('mapping-select-all').checked=false;
}
function comparisonAsOf(date){
 // getTrialBalanceRows sudah memuat saldo awal dan seluruh jurnal POSTED bulan tersebut.
 // Jangan menambahkan mutasi bulan berjalan untuk kedua kalinya.
 const month=String(date||'').slice(0,7);
 return getTrialBalanceRows(month).map(r=>({...r,balance:Number(r.balance||0)}));
}
function comparisonClassify(code,account){const group=state.balanceMappings?.[String(code)]||'';return BALANCE_MAPPING_GROUPS.includes(group)?group:'Belum Dipetakan';}
function comparisonPercent(a,b){if(Math.abs(a)<.005)return '—';const pct=(b-a)/Math.abs(a)*100;return (pct>0?'+':'')+pct.toLocaleString('id-ID',{maximumFractionDigits:2})+'%'}
function comparisonMoney(v){return Math.abs(Number(v)||0)<.005?'—':(v<0?'-':'')+money(Math.abs(v))}
function comparisonMonthLabel(value){const [year,month]=String(value).split('-').map(Number);return new Date(year,month-1,1).toLocaleDateString('id-ID',{month:'long',year:'numeric'}).toUpperCase()}
function comparisonMonthEnd(value){const [year,month]=String(value).split('-').map(Number),day=new Date(Date.UTC(year,month,0)).getUTCDate();return String(year)+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0')}
function buildBalanceComparison(){
 const monthA=$('comparison-date-a').value,monthB=$('comparison-date-b').value;
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthA)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthB)||monthA===monthB){toast('Pilih dua bulan dan tahun yang valid serta berbeda.');return null}
 const a=comparisonMonthEnd(monthA),b=comparisonMonthEnd(monthB);
 const rowsA=comparisonAsOf(a),rowsB=comparisonAsOf(b),mapA=new Map(rowsA.map(r=>[String(r.code).trim(),r.balance])),mapB=new Map(rowsB.map(r=>[String(r.code).trim(),r.balance]));
 const codes=[...new Set([...mapA.keys(),...mapB.keys()])],accounts=codes.map(code=>{const acc=(state.accounts||[]).find(x=>String(x.code??'').trim()===code)||{},v1=mapA.get(code)||0,v2=mapB.get(code)||0;return {code,name:acc.name||'(Akun tidak ditemukan)',group:comparisonClassify(code,acc),a:v1,b:v2,change:v2-v1}});
 const order=['Aktiva Lancar','Aktiva Tidak Lancar','Kontra Aktiva','Liabilitas Jangka Pendek','Liabilitas Jangka Panjang','Ekuitas','Belum Dipetakan'];
 const groupNames=[...order.filter(g=>accounts.some(x=>x.group===g)),...new Set(accounts.map(x=>x.group).filter(g=>!order.includes(g)))];const groups=groupNames.map(g=>({name:g,rows:accounts.filter(x=>x.group===g).sort((x,y)=>x.code.localeCompare(y.code))}));
 return {a,b,groups,accounts};
}
function comparisonDisplayMode(){return $('comparison-display-mode')?.value==='head'?'head':'detail'}
function comparisonSelectedSandis(data){
 const raw=String($('comparison-codes')?.value||'').trim(),mode=comparisonDisplayMode();
 if(!raw)return {codes:null,error:''};
 const codes=[...new Set(raw.split(/[;,\n\r\t ]+/).map(x=>x.trim()).filter(Boolean))];
 const known=new Set(data.accounts.map(r=>mode==='head'?String(r.code).trim().slice(0,3):String(r.code).trim()));
 const invalid=codes.filter(code=>mode==='head'?!/^\d{3}$/.test(code)||!known.has(code):!known.has(code));
 if(invalid.length)return {codes:null,error:(mode==='head'?'Kepala SANDI tidak ditemukan: ':'SANDI tidak ditemukan: ')+invalid.join(', ')+'. Periksa kembali penulisannya.'};
 return {codes:new Set(codes),error:''};
}
function comparisonColumnFilterValue(r,col){if(col===0)return String(r.code||'');if(col===1)return String(r.name||'');if(col===2)return comparisonMoney(r.a);if(col===3)return comparisonMoney(r.b);if(col===4)return comparisonMoney(r.change);return comparisonPercent(r.a,r.b)}
function filteredBalanceComparisonGroups(data){
 const q=String($('comparison-search')?.value||'').trim().toLowerCase(),group=$('comparison-filter-group')?.value||'all',status=$('comparison-filter-status')?.value||'all',selected=comparisonSelectedSandis(data),mode=comparisonDisplayMode(),columnFilters=window.__sbpComparisonColumnFilters||(window.__sbpComparisonColumnFilters={});
 if(selected.error){toast(selected.error);return []}
 return data.groups.filter(g=>group==='all'||g.name===group).map(g=>{
  let rows=g.rows.filter(r=>status==='all'||(status==='mapped'&&r.group!=='Belum Dipetakan')||(status==='unmapped'&&r.group==='Belum Dipetakan'));
  if(mode==='head'){const heads=new Map();rows.forEach(r=>{const code=String(r.code).trim().slice(0,3);if(selected.codes&&!selected.codes.has(code))return;const item=heads.get(code)||{code,name:'Total Kepala SANDI '+code,a:0,b:0,change:0,group:r.group};item.a+=Number(r.a||0);item.b+=Number(r.b||0);item.change+=Number(r.change||0);heads.set(code,item)});rows=[...heads.values()].sort((x,y)=>x.code.localeCompare(y.code))}
  else rows=rows.filter(r=>!selected.codes||selected.codes.has(String(r.code).trim()));
  rows=rows.filter(r=>(!q||(r.code+' '+r.name).toLowerCase().includes(q))&&[0,1,2,3,4,5].every(col=>{const value=String(columnFilters[g.name+'|'+col]||'');return !value||comparisonColumnFilterValue(r,col)===value}));
  return {...g,rows};
 }).filter(g=>g.rows.length);
}
function renderBalanceComparison(){
 const data=buildBalanceComparison();if(!data)return;
 const sum=items=>items.reduce((n,r)=>n+r,0),assetGroups=data.groups.filter(g=>g.name.startsWith('Aktiva')||g.name==='Kontra Aktiva'),liabilityGroups=data.groups.filter(g=>g.name.startsWith('Liabilitas')),equityGroups=data.groups.filter(g=>g.name==='Ekuitas');
 const groupTotal=(groups,key)=>sum(groups.flatMap(g=>g.rows.map(r=>r[key])));
 const totalAssetsA=groupTotal(assetGroups,'a'),totalAssetsB=groupTotal(assetGroups,'b'),totalLiabA=groupTotal(liabilityGroups,'a'),totalLiabB=groupTotal(liabilityGroups,'b'),totalEquityA=groupTotal(equityGroups,'a'),totalEquityB=groupTotal(equityGroups,'b');
 const checkA=totalAssetsA-totalLiabA-totalEquityA,checkB=totalAssetsB-totalLiabB-totalEquityB;
 const card=(label,x,y)=>'<div class="comparison-card"><span>'+label+'</span><b>'+comparisonMoney(x)+'</b><small>'+esc(comparisonMonthLabel(data.b.slice(0,7)))+': '+comparisonMoney(y)+'</small><small>Selisih: '+comparisonMoney(y-x)+' · '+comparisonPercent(x,y)+'</small></div>';
 $('comparison-summary').innerHTML=card('Total Aktiva',totalAssetsA,totalAssetsB)+card('Total Liabilitas',totalLiabA,totalLiabB)+card('Total Ekuitas',totalEquityA,totalEquityB)+'<div class="comparison-balance-check"><b>Uji keseimbangan neraca</b><span>'+esc(comparisonMonthLabel(data.a.slice(0,7)))+': '+(Math.abs(checkA)<.005?'SEIMBANG':'SELISIH '+comparisonMoney(checkA))+'</span><span>'+esc(comparisonMonthLabel(data.b.slice(0,7)))+': '+(Math.abs(checkB)<.005?'SEIMBANG':'SELISIH '+comparisonMoney(checkB))+'</span></div>';
 const visible=filteredBalanceComparisonGroups(data);
 const displayHead=comparisonDisplayMode()==='head',codeHeading=displayHead?'KEPALA SANDI':'SANDI',nameHeading=displayHead?'NAMA KEPALA':'AKUN';
 const columnFilters=window.__sbpComparisonColumnFilters||(window.__sbpComparisonColumnFilters={});
 const renderGroups=selected=>selected.map(g=>'<section class="comparison-group"><h4>'+esc(g.name)+'</h4><table><thead><tr><th>'+codeHeading+'</th><th>'+nameHeading+'</th><th>'+esc(comparisonMonthLabel(data.a.slice(0,7)))+'</th><th>'+esc(comparisonMonthLabel(data.b.slice(0,7)))+'</th><th>SELISIH</th><th>%</th></tr><tr class="comparison-column-filters">'+[codeHeading,nameHeading,comparisonMonthLabel(data.a.slice(0,7)),comparisonMonthLabel(data.b.slice(0,7)),'SELISIH','%'].map((label,col)=>{const options=[...new Set(g.rows.map(r=>comparisonColumnFilterValue(r,col)))].sort((x,y)=>x.localeCompare(y,'id',{numeric:true}));const current=String(columnFilters[g.name+'|'+col]||'');return '<th><select class="comparison-column-filter" data-filter-group="'+esc(g.name)+'" data-filter-col="'+col+'" aria-label="Filter '+esc(label)+'"><option value="">Semua</option>'+options.map(value=>'<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(value)+'</option>').join('')+'</select></th>'}).join('')+'</tr></thead><tbody>'+g.rows.map(r=>'<tr><td>'+esc(r.code)+'</td><td>'+esc(r.name)+'</td><td class="num">'+comparisonMoney(r.a)+'</td><td class="num">'+comparisonMoney(r.b)+'</td><td class="num">'+comparisonMoney(r.change)+'</td><td class="num">'+comparisonPercent(r.a,r.b)+'</td></tr>').join('')+'</tbody><tfoot><tr><th colspan="2">TOTAL '+esc(g.name.toUpperCase())+' (HASIL FILTER)</th><th class="num">'+comparisonMoney(sum(g.rows.map(r=>r.a)))+'</th><th class="num">'+comparisonMoney(sum(g.rows.map(r=>r.b)))+'</th><th class="num">'+comparisonMoney(sum(g.rows.map(r=>r.change)))+'</th><th class="num">'+comparisonPercent(sum(g.rows.map(r=>r.a)),sum(g.rows.map(r=>r.b)))+'</th></tr></tfoot></table></section>');
 const visibleAsset=visible.filter(g=>g.name.startsWith('Aktiva')||g.name==='Kontra Aktiva'),visibleLiab=visible.filter(g=>g.name.startsWith('Liabilitas')),visibleEquity=visible.filter(g=>g.name==='Ekuitas'),visibleUnmapped=visible.filter(g=>g.name==='Belum Dipetakan');
 $('comparison-report').dataset.generated='1';
 $('comparison-report').innerHTML='<div class="comparison-report-heading"><b>LAPORAN POSISI KEUANGAN · NERACA KOMPARATIF</b><span>PER '+comparisonMonthLabel(data.a.slice(0,7))+' DAN '+comparisonMonthLabel(data.b.slice(0,7))+'</span><small>(Dinyatakan dalam Rupiah, kecuali dinyatakan lain)</small></div>'+renderGroups(visibleAsset)+renderGroups(visibleLiab)+renderGroups(visibleEquity)+renderGroups(visibleUnmapped)+'<p class="comparison-footnote">Ringkasan dan uji keseimbangan memakai seluruh akun yang sudah dipetakan. Filter hanya membatasi rincian tabel. Akun Belum Dipetakan tetap terpisah dan tidak masuk subtotal.</p>';
 document.querySelectorAll('.comparison-column-filter').forEach(input=>{input.oninput=()=>{const filters=window.__sbpComparisonColumnFilters||(window.__sbpComparisonColumnFilters={});filters[input.dataset.filterGroup+'|'+input.dataset.filterCol]=input.value;renderBalanceComparison()}});
 return data;
}
function exportBalanceComparison(){
 const data=buildBalanceComparison();if(!data)return;
 const groups=filteredBalanceComparisonGroups(data);const displayHead=comparisonDisplayMode()==='head';const rows=[['LAPORAN POSISI KEUANGAN · NERACA KOMPARATIF'],['MODE TAMPILAN',displayHead?'KEPALA SANDI 3 DIGIT':'RINCIAN AKUN'],['BULAN & TAHUN 1',comparisonMonthLabel(data.a.slice(0,7))],['BULAN & TAHUN 2',comparisonMonthLabel(data.b.slice(0,7))],[],['KELOMPOK',displayHead?'KEPALA SANDI':'SANDI',displayHead?'NAMA KEPALA':'NAMA AKUN',comparisonMonthLabel(data.a.slice(0,7)),comparisonMonthLabel(data.b.slice(0,7)),'PERUBAHAN','PERSENTASE']];
 groups.forEach(g=>{rows.push([g.name]);g.rows.forEach(r=>rows.push([g.name,r.code,r.name,r.a,r.b,r.change,Math.abs(r.a)<.005?'':(r.change/Math.abs(r.a))]));rows.push(['TOTAL '+g.name,'','',g.rows.reduce((n,r)=>n+r.a,0),g.rows.reduce((n,r)=>n+r.b,0)])});
 exportXlsxSheet('Neraca-Komparatif-'+data.a+'-'+data.b+'.xlsx','Neraca Komparatif',rows);
}
function printBalanceComparison(){
 const data=buildBalanceComparison();if(!data)return;
 const displayHead=comparisonDisplayMode()==='head';
 const groups=filteredBalanceComparisonGroups(data).map(g=>{
  const headers=[displayHead?'KEPALA SANDI':'SANDI',displayHead?'NAMA KEPALA':'AKUN',comparisonMonthLabel(data.a.slice(0,7)),comparisonMonthLabel(data.b.slice(0,7)),'%'];
  const rows=g.rows.map(r=>'<tr><td>'+esc(r.code)+'</td><td>'+esc(r.name)+'</td><td class="num">'+esc(comparisonMoney(r.a))+'</td><td class="num">'+esc(comparisonMoney(r.b))+'</td><td class="num">'+esc(comparisonPercent(r.a,r.b))+'</td></tr>').join('');
  const foot='<tr><th colspan="2">TOTAL '+esc(g.name.toUpperCase())+'</th><th class="num">'+esc(comparisonMoney(sumComparison(g.rows,'a')))+'</th><th class="num">'+esc(comparisonMoney(sumComparison(g.rows,'b')))+'</th><th class="num">'+esc(comparisonPercent(sumComparison(g.rows,'a'),sumComparison(g.rows,'b')))+'</th></tr>';
  return '<section class="comparison-print-group"><h3>'+esc(g.name)+'</h3><table class="comparison-print-table"><colgroup><col style="width:11%"><col style="width:29%"><col style="width:22%"><col style="width:22%"><col style="width:16%"></colgroup><thead><tr>'+headers.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody><tfoot>'+foot+'</tfoot></table></section>';
 }).join('');
 const body='<div class="comparison-print-title"><b>LAPORAN POSISI KEUANGAN</b><h2>NERACA KOMPARATIF</h2><b>PER '+esc(comparisonMonthLabel(data.a.slice(0,7)))+' DAN '+esc(comparisonMonthLabel(data.b.slice(0,7)))+'</b><p>(Dinyatakan dalam Rupiah, kecuali dinyatakan lain)</p></div>'+groups;
 printDocument('NERACA KOMPARATIF','Per '+comparisonMonthLabel(data.a.slice(0,7))+' dan '+comparisonMonthLabel(data.b.slice(0,7)),body,'landscape');
}
function sumComparison(rows,key){return rows.reduce((n,r)=>n+Number(r[key]||0),0)}


$('force-delete-mode').addEventListener('change',()=>{const mode=$('force-delete-mode').value,input=$('force-delete-value'),label=$('force-delete-value-label');input.type=mode==='date'?'date':mode==='month'?'month':'number';if(mode==='year'){input.min='1900';input.max='2200';input.step='1';input.placeholder='YYYY';input.value=''}else{input.removeAttribute('min');input.removeAttribute('max');input.removeAttribute('step');input.value=''}label.firstChild.textContent=mode==='date'?'Tanggal':mode==='month'?'Bulan':'Tahun'});
function journalDeleteMatches(mode,value){
 return state.journals.filter(j=>{const d=String(j.date||'');if(mode==='date')return d===value;if(mode==='month')return d.slice(0,7)===value;return d.slice(0,4)===value});
}
$('force-delete-period').onclick=async()=>{
 const mode=$('force-delete-mode').value,value=$('force-delete-value').value;
 if(!value){toast('Pilih tanggal, bulan, atau tahun yang akan dihapus.');return}
 if(mode==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(value)){toast('Format tanggal tidak valid.');return}
 if(mode==='month'&&!/^\d{4}-\d{2}$/.test(value)){toast('Format bulan tidak valid.');return}
 if(mode==='year'&&!/^\d{4}$/.test(value)){toast('Format tahun tidak valid.');return}
 const matches=journalDeleteMatches(mode,value);
 if(!matches.length){toast('Tidak ada jurnal pada periode tersebut.');return}if(matches.some(j=>isPeriodLocked(String(j.date||'').slice(0,7)))){toast('Hapus paksa diblokir: rentang ini mencakup periode yang sudah ditutup. Buka kembali periode dengan otorisasi terlebih dahulu.');return}
 const lines=matches.flatMap(j=>j.lines||[]),debit=lines.reduce((n,l)=>n+Number(l.debit||0),0),credit=lines.reduce((n,l)=>n+Number(l.credit||0),0);
 const password=prompt('Masukkan password untuk menghapus jurnal secara paksa:');
 if(password===null)return;
 if(password!=='PKS123'){toast('Password salah. Jurnal tidak dihapus.');return}
 const detail='HAPUS PAKSA JURNAL\\nRentang: '+value+' ('+mode+')\\nJumlah jurnal: '+matches.length+'\\nBaris transaksi: '+lines.length+'\\nTotal debit: '+money(debit)+'\\nTotal kredit: '+money(credit)+'\\n\\nTindakan ini permanen dan tidak dapat dibatalkan dari aplikasi. Lanjutkan?';
 if(!confirm(detail))return;
 const ids=new Set(matches.map(j=>j.id));state.journals=state.journals.filter(j=>!ids.has(j.id));
 await persist();renderDashboard();renderJournals();renderTrialBalance();
 $('force-delete-result').textContent=matches.length+' jurnal berhasil dihapus untuk '+value+'. Total debit '+money(debit)+'; kredit '+money(credit)+'.';
 toast(matches.length+' jurnal dihapus.');
};


// IMPORT SALDO AWAL — preview first, skip duplicates, never overwrite existing balances.
let pendingOpeningImport=null;
function openingPeriodKey(v){const s=String(v??'').trim();if(/^\d{4}-\d{2}$/.test(s))return s;const m=s.match(/^(\d{1,2})[\/-](\d{4})$/);return m?m[2]+'-'+m[1].padStart(2,'0'):''}
function parseOpeningImportRows(rows){
 if(!rows.length)throw Error('File kosong.');
 const aliases={period:['PERIODE','BULAN','PERIOD'],code:['SANDI','KODE','KODEAKUN','ACCOUNTCODE'],debit:['DEBITAWAL','SALDOAWALDEBIT','DEBIT'],credit:['KREDITAWAL','SALDOAWALKREDIT','KREDIT'],net:['SALDOAWALBERSIH','SALDOBERSIH','SALDOAWAL'],side:['SALDONORMAL','POSISISALDO','SISI'],amount:['NOMINAL','JUMLAH','SALDO'],note:['KETERANGAN','CATATAN','URAIAN']};
 let header=-1,col={};
 for(let i=0;i<Math.min(rows.length,25);i++){const h=rows[i].map(norm),m={};for(const [k,a] of Object.entries(aliases))m[k]=h.findIndex(x=>a.includes(x));if(m.period>=0&&m.code>=0&&(m.net>=0||m.debit>=0||m.credit>=0||(m.side>=0&&m.amount>=0))){header=i;col=m;break}}
 if(header<0)throw Error('Header tidak dikenali. Wajib PERIODE, SANDI, dan SALDO AWAL (angka bersih) atau DEBIT AWAL/KREDIT AWAL.');
 const parsed=[];rows.slice(header+1).forEach((r,i)=>{if(!r.some(v=>String(v??'').trim()))return;const period=openingPeriodKey(r[col.period]),accountCode=String(r[col.code]??'').trim();let debit=0,credit=0;if(col.net>=0){const net=parseAmount(r[col.net]);debit=Math.max(net,0);credit=Math.max(-net,0)}else if(col.debit>=0||col.credit>=0){debit=col.debit>=0?parseAmount(r[col.debit]):0;credit=col.credit>=0?parseAmount(r[col.credit]):0}else{const side=String(r[col.side]??'').trim().toLowerCase();const amount=parseAmount(r[col.amount]);if(['debit','d','dr'].includes(side))debit=amount;else if(['kredit','credit','k','cr'].includes(side))credit=amount;else{debit=NaN;credit=NaN}}parsed.push({period,accountCode,debit,credit,note:String(col.note>=0?r[col.note]??'':'').trim(),row:header+i+2})});
 if(!parsed.length)throw Error('Tidak ada baris saldo awal.');return parsed;
}
function showOpeningImportPreview(rows,fileName){
 const errors=[],warnings=[],seen=new Set(),existing=new Set((state.openingBalances||[]).map(x=>x.period+'|'+x.accountCode)),known=new Map(state.accounts.map(a=>[String(a.code),a]));
 const items=rows.map(r=>{let status='SIAP';if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(r.period))errors.push('Baris '+r.row+': periode tidak valid.');if(!r.accountCode||!known.has(r.accountCode))errors.push('Baris '+r.row+': SANDI kosong atau tidak ditemukan di Master Akun.');const zeroBalance=Number.isFinite(r.debit)&&Number.isFinite(r.credit)&&r.debit===0&&r.credit===0;if(zeroBalance)status='NOL · TIDAK DIIMPOR';else if(!Number.isFinite(r.debit)||!Number.isFinite(r.credit)||r.debit<0||r.credit<0||((r.debit>0)&&(r.credit>0))||(!(r.debit>0)&&!(r.credit>0)))errors.push('Baris '+r.row+': isi satu nominal positif pada debit atau kredit.');if(r.period&&isPeriodLocked(r.period))errors.push('Baris '+r.row+': periode '+r.period+' sudah ditutup.');const key=r.period+'|'+r.accountCode;if(seen.has(key))errors.push('Baris '+r.row+': SANDI ganda dalam file untuk periode yang sama.');seen.add(key);if(existing.has(key)){status='DILEWATI · SUDAH ADA';warnings.push('Baris '+r.row+': saldo awal '+key+' sudah ada dan tidak akan ditimpa.')}return {...r,status,name:known.get(r.accountCode)?.name||''}});
 pendingOpeningImport={fileName,items,valid:items.filter(x=>x.status==='SIAP'&&!errors.some(e=>e.startsWith('Baris '+x.row+':')))};
 const zeroCount=items.filter(x=>x.status==='NOL · TIDAK DIIMPOR').length;
 $('opening-import-summary').textContent=items.length+' baris dibaca · '+pendingOpeningImport.valid.length+' siap diimpor · '+zeroCount+' saldo nol dilewati · '+items.filter(x=>x.status.startsWith('DILEWATI')).length+' duplikat dilewati';
 $('opening-import-detail').textContent=errors.length+' kesalahan · '+warnings.length+' peringatan. Baris dengan Debit dan Kredit sama-sama 0 akan dilewati otomatis; kesalahan lain harus diperbaiki pada file sumber.';
 $('opening-import-errors').hidden=!errors.length;$('opening-import-errors').innerHTML=errors.length?'<b>Kesalahan:</b><ul>'+errors.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'';
 $('opening-import-rows').innerHTML=items.map(x=>'<tr><td>'+esc(x.period)+'</td><td>'+esc(x.accountCode)+'</td><td>'+esc(x.name)+'</td><td class="num">'+money(x.debit)+'</td><td class="num">'+money(x.credit)+'</td><td>'+esc(x.note)+'</td><td>'+esc(x.status)+'</td></tr>').join('');
 $('opening-import-review').hidden=false;$('opening-import-confirm').disabled=!pendingOpeningImport.valid.length||errors.length>0;
 $('opening-import-status').textContent=fileName+' · '+items.length+' baris diperiksa.';
}
// Template gabungan anggaran tahunan dan bulanan untuk Pusat Import Data.
$('download-budget-import-template').onclick=()=>{
 const wb=XLSX.utils.book_new();
 const guide=[['TEMPLATE IMPORT ANGGARAN — SBP ACCOUNTING V19'],['Petunjuk','Isi satu baris untuk setiap Tahun + SANDI akun. Jangan ubah nama sheet atau header.'],['Anggaran_Tahunan','Isi Tahun, SANDI, Nama_Akun, Anggaran_Tahunan, dan Keterangan.'],['Anggaran_Bulanan','Isi Tahun, SANDI, Nama_Akun, Januari sampai Desember, dan Keterangan. Isi sesuai angka asli; tidak dibagi rata otomatis.'],['Nominal','Masukkan angka tanpa simbol Rp. Contoh: 1250000. Gunakan angka 0 jika memang tidak ada anggaran pada bulan tersebut.'],['Identitas akun','SANDI harus sama persis dengan Master Akun. Nama akun digunakan sebagai pemeriksaan tambahan.'],['Pemeriksaan','Periksa kembali total anggaran bulanan terhadap anggaran tahunan sebelum proses import. Perbedaan tidak otomatis diubah.'],['Catatan','Template ini adalah format pengisian. Proses import anggaran akan diaktifkan melalui modul import tersendiri.']];
 const annual=[['Tahun','SANDI','Nama_Akun','Anggaran_Tahunan','Keterangan']];
 const months=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
 const monthly=[['Tahun','SANDI','Nama_Akun',...months,'Total_Anggaran_Bulanan','Keterangan']];
 const add=(rows,name,widths)=>{const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=widths.map(w=>({wch:w}));XLSX.utils.book_append_sheet(wb,ws,name)};
 add(guide,'Petunjuk',[24,105]);add(annual,'Anggaran_Tahunan',[12,18,32,22,36]);add(monthly,'Anggaran_Bulanan',[12,18,30,...months.map(()=>16),24,34]);
 XLSX.writeFile(wb,'Template-Import-Anggaran-SBP-Accounting.xlsx');toast('Template import anggaran berhasil diunduh.');
};
$('opening-import-template').onclick=()=>{
 const rows=[['PERIODE','SANDI','SALDO AWAL','KETERANGAN']];
 const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=[{wch:14},{wch:18},{wch:24},{wch:42}];ws['!freeze']={xSplit:0,ySplit:1};ws['!autofilter']={ref:'A1:D1'};
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Saldo Awal');
 const guide=XLSX.utils.aoa_to_sheet([
  ['PETUNJUK PENGISIAN IMPORT SALDO AWAL — FORMAT POSITIF / NEGATIF'],
  ['PERIODE','Gunakan format YYYY-MM, contoh 2026-01.'],
  ['SANDI','Harus sama persis dengan SANDI pada Master Akun. Pertahankan format teks agar titik dan angka tidak berubah.'],
  ['SALDO AWAL','Gunakan satu kolom angka bersih: POSITIF = Debit; NEGATIF = Kredit.'],
  ['CONTOH DEBIT','2026-01 | 111.100 | 1000000 | Saldo Debit Rp1.000.000.'],
  ['CONTOH KREDIT','2026-01 | 211.100 | -1000000 | Saldo Kredit Rp1.000.000.'],
  ['CONTOH NOL','2026-01 | 112.100 | 0 | Saldo nol; baris dilewati otomatis.'],
  ['NOMINAL','Masukkan angka tanpa simbol Rp. Contoh: 1500000 atau -1500000. Tanda minus (-) berarti Kredit.'],
  ['FORMAT EXCEL','Nilai boleh berupa angka atau teks angka negatif. Jangan gunakan tanda kurung untuk angka negatif.'],
  ['KETERANGAN','Opsional.'],
  ['ATURAN','Satu baris untuk setiap kombinasi PERIODE dan SANDI. Saldo bersih hanya boleh memiliki satu sisi: Debit atau Kredit.'],
  ['PENTING','Jangan isi Debit dan Kredit dalam dua kolom. Nilai positif/negatif akan otomatis dipetakan menjadi Debit/Kredit saat pratinjau import. Data saldo yang sudah ada tidak akan ditimpa. Sheet Saldo Awal hanya berisi header agar aman untuk diisi.']
 ]);
 guide['!cols']=[{wch:28},{wch:115}];XLSX.utils.book_append_sheet(wb,guide,'Petunjuk');
 XLSX.writeFile(wb,'Format-Import-Saldo-Awal-SBP.xlsx');
 toast('Template Saldo Awal positif/negatif berhasil diunduh.');
};
$('opening-import-file').onchange=async e=>{const f=e.target.files?.[0];if(!f)return;try{let rows;if(/\.xlsx?$/i.test(f.name)){if(!window.XLSX)throw Error('Mesin Excel lokal belum siap.');const wb=XLSX.read(await f.arrayBuffer(),{type:'array'});rows=null;for(const n of wb.SheetNames){const data=XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,defval:'',raw:true});try{parseOpeningImportRows(data);rows=data;break}catch{}}if(!rows)throw Error('Header saldo awal tidak ditemukan di sheet Excel.')}else rows=parseCSV(await f.text());showOpeningImportPreview(parseOpeningImportRows(rows),f.name)}catch(err){pendingOpeningImport=null;$('opening-import-review').hidden=true;$('opening-import-status').textContent='Gagal membaca file: '+err.message}finally{e.target.value=''}};
$('opening-import-cancel').onclick=()=>{pendingOpeningImport=null;$('opening-import-review').hidden=true;$('opening-import-status').textContent='Pratinjau dibatalkan; data belum berubah.'};
$('opening-import-confirm').onclick=async()=>{const batch=pendingOpeningImport;if(!batch||!batch.valid.length)return;if(!requireImportPassword('Import Saldo Awal'))return;const valid=batch.valid;if(valid.some(x=>isPeriodLocked(x.period))){toast('Import dibatalkan: ada periode yang sudah ditutup.');return}if(!confirm('Import '+valid.length+' saldo awal baru dari '+batch.fileName+'? Data yang sudah ada tidak akan ditimpa.'))return;const now=new Date().toISOString();if(!Array.isArray(state.openingBalances))state.openingBalances=[];valid.forEach(x=>state.openingBalances.push({period:x.period,accountCode:x.accountCode,debit:x.debit,credit:x.credit,note:x.note,updatedAt:now}));await persist();pendingOpeningImport=null;$('opening-import-review').hidden=true;renderOpeningBalances();toast(valid.length+' saldo awal berhasil diimpor.');$('opening-import-status').textContent=valid.length+' saldo awal berhasil diimpor.'};

function renderOpeningBalances(){
 const period=$('opening-period').value,select=$('opening-account'),current=select.value;
 const codes=new Set([...(state.accounts||[]).map(a=>String(a.code??'').trim()),...(state.openingBalances||[]).map(x=>String(x.accountCode??'').trim()),...(state.journals||[]).filter(j=>isPostedJournal(j)).flatMap(j=>(Array.isArray(j.lines)?j.lines:[]).map(l=>String(l.code??'').trim()))]);codes.delete('');
 const items=[...codes].sort((a,b)=>a.localeCompare(b)).map(code=>{const account=state.accounts.find(a=>String(a.code)===code),opening=getOpeningBalanceForAccount(period,code);return {accountCode:code,name:account?.name||'(Akun tidak ditemukan)',...opening}});
 select.innerHTML='<option value="">Pilih akun</option>'+state.accounts.slice().sort((a,b)=>a.code.localeCompare(b.code)).map(a=>'<option value="'+esc(a.code)+'">'+esc(a.code)+' · '+esc(a.name||'(Tanpa nama)')+'</option>').join('');if(current)select.value=current;
 const debit=items.reduce((n,x)=>n+Math.max(x.net,0),0),credit=items.reduce((n,x)=>n+Math.max(-x.net,0),0),manual=items.filter(x=>x.explicit).length;
 $('opening-summary').innerHTML='<div><span>Jumlah akun</span><b>'+items.length+'</b></div><div><span>Total saldo Debit</span><b>'+money(debit)+'</b></div><div><span>Total saldo Kredit</span><b>'+money(credit)+'</b></div><div><span>Saldo manual periode ini</span><b>'+manual+'</b></div>';
 $('opening-rows').innerHTML=items.length?items.map((x,i)=>'<tr><td>'+(i+1)+'</td><td><b>'+esc(x.accountCode)+'</b></td><td>'+esc(x.name)+'</td><td><small>'+esc(x.source)+(x.note?' · '+esc(x.note):'')+'</small></td><td class="num">'+ledgerNetDisplay(x.net)+'</td><td>'+(x.explicit?'<button class="btn opening-edit" data-code="'+esc(x.accountCode)+'">Edit</button> <button class="btn opening-delete" data-code="'+esc(x.accountCode)+'">Hapus</button>':'<button class="btn opening-set" data-code="'+esc(x.accountCode)+'">Atur</button>')+'</td></tr>').join(''):'<tr><td colspan="6" class="empty">Belum ada Master Akun, jurnal, atau saldo awal.</td></tr>';
 $('opening-foot').innerHTML='<tr><th colspan="4">TOTAL SALDO AWAL</th><th>'+ledgerNetDisplay(debit-credit)+'</th><th></th></tr>';
 document.querySelectorAll('.opening-edit').forEach(b=>b.onclick=()=>{const x=items.find(v=>v.accountCode===b.dataset.code);if(!x)return;select.value=x.accountCode;$('opening-amount').value=x.net;$('opening-note').value=x.note||'';$('opening-save').dataset.edit=b.dataset.code;$('opening-save').textContent='Perbarui Saldo Awal'});
 document.querySelectorAll('.opening-set').forEach(b=>b.onclick=()=>{const x=items.find(v=>v.accountCode===b.dataset.code);if(!x)return;select.value=x.accountCode;$('opening-amount').value=x.net;$('opening-note').value='Penetapan saldo awal manual';delete $('opening-save').dataset.edit;$('opening-save').textContent='Tetapkan Saldo Awal'});
 document.querySelectorAll('.opening-delete').forEach(b=>b.onclick=async()=>{if(!periodGuard(period,'menghapus saldo awal'))return;if(!confirm('Hapus saldo awal manual akun '+b.dataset.code+' untuk periode '+period+'? Setelah dihapus, saldo akan dihitung kembali dari periode sebelumnya dan jurnal POSTED.'))return;state.openingBalances=state.openingBalances.filter(x=>!(String(x.period)===period&&String(x.accountCode)===b.dataset.code));await persist();renderOpeningBalances();toast('Saldo manual dihapus; saldo otomatis dihitung kembali.')});
}
$('opening-period').value=state.periodControl?.activePeriod||currentMonthKey();
$('opening-period').addEventListener('change',()=>{delete $('opening-save').dataset.edit;$('opening-save').textContent='Simpan Saldo Awal';renderOpeningBalances()});
$('opening-delete-all').addEventListener('click',async()=>{
 const period=$('opening-period').value;
 if(!periodGuard(period,'menghapus semua saldo awal manual'))return;
 const records=(state.openingBalances||[]).filter(x=>String(x.period)===period);
 if(!records.length){toast('Tidak ada saldo awal manual pada periode '+period+'.');return}
 const ok=confirm('PERINGATAN: Hapus SEMUA '+records.length+' saldo awal manual pada periode '+period+'? Data saldo awal manual periode lain, Master Akun, dan seluruh jurnal TIDAK akan dihapus. Saldo yang tampil setelah penghapusan akan dihitung kembali dari periode sebelumnya dan jurnal POSTED.');
 if(!ok)return;
 state.openingBalances=(state.openingBalances||[]).filter(x=>String(x.period)!==period);
 delete $('opening-save').dataset.edit;
 $('opening-save').textContent='Simpan Saldo Awal';
 $('opening-amount').value='';
 $('opening-note').value='';
 await persist();
 renderOpeningBalances();
 toast(records.length+' saldo awal manual periode '+period+' berhasil dihapus. Jurnal dan periode lain tetap aman.');
});
$('opening-save').addEventListener('click',async()=>{
 const period=$('opening-period').value,code=$('opening-account').value,net=Number($('opening-amount').value),note=$('opening-note').value.trim(),editing=$('opening-save').dataset.edit;
  if(!periodGuard(period,'menambah atau mengubah saldo awal'))return;
 if(!isValidPeriodKey(period)||!code||!state.accounts.some(a=>a.code===code)||!Number.isFinite(net)){toast('Periksa periode (bulan 01–12), akun, dan saldo awal. Positif = Debit, negatif = Kredit; nilai 0 diperbolehkan untuk menetapkan saldo nol.');return}
 const existing=(state.openingBalances||[]).find(x=>x.period===period&&x.accountCode===code);
 if(existing&&!editing){toast('Saldo awal akun ini sudah ada pada periode tersebut. Gunakan Edit.');return}
 if(editing&&editing!==code){toast('Untuk mengganti akun, hapus saldo lama lalu tambahkan akun yang benar.');return}
 if(!state.openingBalances)state.openingBalances=[];
 const record={period,accountCode:code,debit:Math.max(net,0),credit:Math.max(-net,0),note,updatedAt:new Date().toISOString()};
 if(existing)Object.assign(existing,record);else state.openingBalances.push(record);
 await persist();delete $('opening-save').dataset.edit;$('opening-save').textContent='Simpan Saldo Awal';$('opening-amount').value='';$('opening-note').value='';renderOpeningBalances();toast('Saldo awal berhasil disimpan.');
});
$('opening-print').onclick=()=>window.print();
$('opening-export').onclick=()=>{const p=$('opening-period').value;if(!window.XLSX){toast('Modul Excel belum tersedia.');return}const codes=new Set([...(state.accounts||[]).map(a=>String(a.code??'').trim()),...(state.openingBalances||[]).map(x=>String(x.accountCode??'').trim()),...(state.journals||[]).filter(j=>isPostedJournal(j)).flatMap(j=>(Array.isArray(j.lines)?j.lines:[]).map(l=>String(l.code??'').trim()))]);codes.delete('');const rows=[['Periode',p],[],['SANDI','NAMA AKUN','SUMBER SALDO','SALDO AWAL'],...[...codes].sort((a,b)=>a.localeCompare(b)).map(code=>{const a=state.accounts.find(x=>String(x.code)===code),o=getOpeningBalanceForAccount(p,code);return [code,a?.name||'(Akun tidak ditemukan)',o.source,o.net]})];const ws=XLSX.utils.aoa_to_sheet(rows),wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Saldo Awal');XLSX.writeFile(wb,'Saldo-Awal-'+p+'.xlsx')};


/* ACCOUNTING PERIOD CONTROL V1 — synchronized with the existing IndexedDB state. */
function currentMonthKey(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')}
function isValidPeriodKey(value){const s=String(value||''),m=s.match(/^(\d{4})-(\d{2})$/);if(!m)return false;const y=Number(m[1]),month=Number(m[2]);return y>=1900&&y<=2200&&month>=1&&month<=12}
function isValidCalendarDate(value){const s=String(value||''),m=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)return false;const y=Number(m[1]),month=Number(m[2]),day=Number(m[3]);if(y<1900||y>2200||month<1||month>12||day<1)return false;const d=new Date(Date.UTC(y,month-1,day));return d.getUTCFullYear()===y&&d.getUTCMonth()===month-1&&d.getUTCDate()===day}
function warnActivePeriodMismatch(date,action='transaksi'){const value=String(date||'');if(!isValidCalendarDate(value))return false;ensurePeriodControl();const target=value.slice(0,7),active=state.periodControl.activePeriod;if(target!==active){toast('Catatan: tanggal '+action+' berada pada '+periodLabel(target)+', sedangkan periode kerja aktif adalah '+periodLabel(active)+'. Transaksi tetap diizinkan karena periode tujuan terbuka.');return true}return false}
function ensureCompanyProfile(){const defaults={name:'PT. SURYA BRATASENA PLANTATION',address:'',unit:'',systemName:'SBP ACCOUNTING',tagline:'Integrated Accounting Management System'};state.companyProfile={...defaults,...(state.companyProfile||{})};for(const k of Object.keys(defaults))if(typeof state.companyProfile[k]!=='string')state.companyProfile[k]=defaults[k];state.companyProfile.name=state.companyProfile.name.trim()||defaults.name;state.companyProfile.systemName=state.companyProfile.systemName.trim()||defaults.systemName;return state.companyProfile}
function companyName(){return ensureCompanyProfile().name}
function renderCompanyIdentity(){const p=ensureCompanyProfile();$('company-name').value=p.name;$('company-address').value=p.address;$('company-unit').value=p.unit;$('company-system-name').value=p.systemName;$('company-tagline').value=p.tagline;$('company-identity-preview').innerHTML='<b>'+esc(p.name)+'</b><span>'+esc(p.systemName)+'</span><small>'+esc(p.tagline)+(p.unit?' · '+esc(p.unit):'')+'</small>';const top=$('topbar-company-name');if(top)top.textContent=p.name;const topSystem=$('topbar-system-version');if(topSystem)topSystem.textContent=p.systemName+' · V19';const dash=$('dashboard-company-name');if(dash)dash.textContent=p.name;const dashSystem=$('dashboard-system-name');if(dashSystem)dashSystem.textContent=p.systemName}
async function saveCompanyIdentity(){const p=ensureCompanyProfile(),name=$('company-name').value.trim(),system=$('company-system-name').value.trim();if(!name){toast('Nama perusahaan wajib diisi.');$('company-name').focus();return}if(!system){toast('Nama aplikasi wajib diisi.');$('company-system-name').focus();return}const before={...p};state.companyProfile={...p,name,address:$('company-address').value.trim(),unit:$('company-unit').value.trim(),systemName:system,tagline:$('company-tagline').value.trim()};await persist();state.auditLogs.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),action:'UBAH',entity:'Identitas Perusahaan',entityId:'company-profile',summary:'Identitas perusahaan diperbarui: '+before.name+' → '+state.companyProfile.name,before,after:{...state.companyProfile}});await persist();renderCompanyIdentity();renderDashboard();toast('Identitas perusahaan berhasil disimpan dan diterapkan pada Dashboard serta kop cetak.') }
$('company-identity-save').addEventListener('click',saveCompanyIdentity);
$('company-identity-reload').addEventListener('click',()=>{renderCompanyIdentity();toast('Identitas perusahaan yang tersimpan telah dimuat kembali.')});
function ensurePeriodControl(){if(!state.periodControl||typeof state.periodControl!=='object')state.periodControl={activePeriod:currentMonthKey(),periods:{}};if(!state.periodControl.periods||typeof state.periodControl.periods!=='object')state.periodControl.periods={};if(!isValidPeriodKey(state.periodControl.activePeriod))state.periodControl.activePeriod=currentMonthKey()}
function periodRecord(period){ensurePeriodControl();return state.periodControl.periods[period]||{status:'open'}}
function isPeriodLocked(period){return periodRecord(period).status==='closed'}
function periodGuard(period,action='mengubah data'){if(!isValidPeriodKey(period)){toast('Periode tidak valid. Gunakan bulan 01–12 dan tahun 1900–2200.');return false}if(isPeriodLocked(period)){toast('Periode '+period+' sudah ditutup. Tidak dapat '+action+'. Buka kembali periode dengan otorisasi administrator jika memang diperlukan.');return false}return true}
function periodTotals(period){
 const rows=getTrialBalanceRows(period),accounts=new Set((state.accounts||[]).map(a=>String(a.code??'').trim()).filter(Boolean));
 const debit=rows.reduce((n,r)=>n+Number(r.endingDebit||0),0),credit=rows.reduce((n,r)=>n+Number(r.endingCredit||0),0);
 const journals=(state.journals||[]).filter(j=>String(j.date||'').slice(0,7)===period),postedJournals=journals.filter(isPostedJournal),notes=(state.debitNotes||[]).filter(n=>String(n.date||'').slice(0,7)===period);
 // Dashboard totals must include every POSTED journal line, even when its account code is missing from Master Akun.
 const journalDebit=postedJournals.reduce((sum,j)=>sum+(Array.isArray(j.lines)?j.lines:[]).reduce((n,l)=>{const v=Number(l.debit??0);return n+(Number.isFinite(v)&&v>0?v:0)},0),0);
 const journalCredit=postedJournals.reduce((sum,j)=>sum+(Array.isArray(j.lines)?j.lines:[]).reduce((n,l)=>{const v=Number(l.credit??0);return n+(Number.isFinite(v)&&v>0?v:0)},0),0);
 const drafts=journals.filter(j=>j.status==='draft').length,posted=journals.filter(isPostedJournal).length,noteDrafts=notes.filter(n=>n.status==='draft').length;
 let unbalancedJournals=0,missingAccounts=0,invalidJournals=0;
 const postedGroups=new Map();
 postedJournals.forEach(j=>{
  const lines=Array.isArray(j.lines)?j.lines:[];if(lines.length<2)invalidJournals++;
  let d=0,c=0,invalid=false;
  lines.forEach(l=>{const code=String(l.code??'').trim(),db=Number(l.debit),cr=Number(l.credit);if(!code||!accounts.has(code))missingAccounts++;if(!Number.isFinite(db)||!Number.isFinite(cr)||db<0||cr<0||(db>0&&cr>0)||(!db&&!cr))invalid=true;if(Number.isFinite(db))d+=db;if(Number.isFinite(cr))c+=cr});
  if(invalid)invalidJournals++;
  const key=String(j.number??'').trim().toLocaleLowerCase('id-ID');
  if(!key){if(Math.abs(d-c)>.005)unbalancedJournals++;return}
  if(!postedGroups.has(key))postedGroups.set(key,[]);
  postedGroups.get(key).push({journal:j,debit:d,credit:c});
 });
 postedGroups.forEach(group=>{
  const dates=new Set(group.map(x=>String(x.journal.date||'').slice(0,10)));
  const isSplitVoucher=group.length>1&&dates.size>1;
  if(isSplitVoucher){
   const debit=group.reduce((n,x)=>n+x.debit,0),credit=group.reduce((n,x)=>n+x.credit,0);
   if(Math.abs(debit-credit)>.005)unbalancedJournals++;
  }else group.forEach(x=>{if(Math.abs(x.debit-x.credit)>.005)unbalancedJournals++});
 });
 const openingRows=(state.openingBalances||[]).filter(x=>x.period===period),openings=openingRows.length,openingSeen=new Set();let duplicateOpenings=0,invalidOpenings=0;
 openingRows.forEach(x=>{const code=String(x.accountCode??'').trim(),d=Number(x.debit),c=Number(x.credit);if(openingSeen.has(code))duplicateOpenings++;openingSeen.add(code);if(!code||!accounts.has(code)||!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||(d>0&&c>0)||(!d&&!c))invalidOpenings++});
 return {rows,debit,credit,journalDebit,journalCredit,difference:debit-credit,drafts,posted,openings,noteDrafts,unbalancedJournals,missingAccounts,invalidJournals,duplicateOpenings,invalidOpenings};
}
function periodLabel(p){const [y,m]=p.split('-').map(Number);return new Date(y,m-1,1).toLocaleDateString('id-ID',{month:'long',year:'numeric'})}
function renderPeriodControl(){
 ensurePeriodControl();
 const active=state.periodControl.activePeriod,rec=periodRecord(active),closed=rec.status==='closed';
 $('period-active').value=active;$('period-close-month').value=active;
 $('period-active-badge').textContent=closed?'DITUTUP':'TERBUKA';
 $('period-active-badge').className=closed?'period-closed':'period-open';
 $('period-active-help').textContent=closed?'Periode ini terkunci. Pilih bulan terbuka untuk melanjutkan pembukuan.':'Jurnal dan saldo awal dapat dicatat selama periode belum ditutup.';
 const t=periodTotals(active);
 const checks=[
  ['Saldo akhir debit dan kredit seimbang',Math.abs(t.difference)<0.005,money(t.difference)],
  ['Tidak ada jurnal Draft tersisa',t.drafts===0,t.drafts+' Draft'],
  ['Tidak ada Nota Debet Draft',t.noteDrafts===0,t.noteDrafts+' Nota Debet Draft'],
  ['Semua jurnal Posted seimbang',t.unbalancedJournals===0,t.unbalancedJournals+' jurnal tidak seimbang'],
  ['Akun jurnal tersedia di Master Akun',t.missingAccounts===0,t.missingAccounts+' referensi akun bermasalah'],
  ['Struktur jurnal Posted valid',t.invalidJournals===0,t.invalidJournals+' jurnal bermasalah'],
  ['Saldo awal tidak duplikat',t.duplicateOpenings===0,t.duplicateOpenings+' duplikat akun'],
  ['Saldo awal valid',t.invalidOpenings===0,t.invalidOpenings+' saldo awal bermasalah']
 ];
 $('period-close-checklist').innerHTML='<h4>Pemeriksaan periode '+esc(periodLabel(active))+'</h4><div class="period-check-items">'+checks.map(x=>'<div class="period-check '+(x[1]?'ok':'warn')+'"><span>'+(x[1]?'✓':'!')+'</span><b>'+esc(x[0])+'</b><small>'+esc(x[2])+'</small></div>').join('')+'</div><p class="footnote">Penutupan diblokir jika salah satu pemeriksaan integritas gagal. Draft Nota Debet juga harus diselesaikan atau dibatalkan. Pemeriksaan ini tidak membuat jurnal penutup laba/rugi.</p>';
 const periods=Object.entries(state.periodControl.periods).sort((a,b)=>b[0].localeCompare(a[0]));
 $('period-history-rows').innerHTML=periods.length?periods.map(([p,r])=>'<tr><td><b>'+esc(periodLabel(p))+'</b></td><td><span class="tag '+(r.status==='closed'?'np-warn':'np-ok')+'">'+(r.status==='closed'?'DITUTUP':'TERBUKA')+'</span></td><td>'+esc(r.closedAt?'Tutup: '+new Date(r.closedAt).toLocaleString('id-ID'):'—')+(r.reopenedAt?'<br><small>Buka: '+esc(new Date(r.reopenedAt).toLocaleString('id-ID'))+'</small>':'')+'</td><td>'+esc(r.note||r.reopenReason||'—')+'</td><td>'+(r.backup?'<b>'+esc(r.backup.fileName)+'</b><br><small>Terverifikasi '+esc(new Date(r.backup.verifiedAt).toLocaleString('id-ID'))+' · '+esc(String(r.backup.bytes||0))+' byte</small>':'<span class="tag np-warn">Tidak ada bukti backup</span>')+'</td><td>'+(r.status==='closed'?'<button class="btn period-reopen" data-period="'+esc(p)+'" type="button">Buka Kembali</button>':'<button class="btn period-activate" data-period="'+esc(p)+'" type="button">Jadikan Aktif</button>')+'</td></tr>').join(''):'<tr><td colspan="5" class="empty">Belum ada periode yang ditutup. Semua periode historis tetap terbuka sampai ditutup secara manual.</td></tr>';
 document.querySelectorAll('.period-activate').forEach(b=>b.onclick=()=>{$('period-active').value=b.dataset.period;setActivePeriod()});
 document.querySelectorAll('.period-reopen').forEach(b=>b.onclick=()=>reopenAccountingPeriod(b.dataset.period));
}
function syncActivePeriodViews(period){
 if(!isValidPeriodKey(period))return;
 for(const id of ['dash-period-picker','ledger-period','report-period','opening-period'])if($(id))$(id).value=period;
 const year=String(period).slice(0,4);
 if($('budget-filter-year')){
  if(![...$('budget-filter-year').options].some(o=>String(o.value)===year))$('budget-filter-year').add(new Option(year,year));
  $('budget-filter-year').value=year;
 }
 if($('ledger-year'))$('ledger-year').value=year;
 if($('j-date')&&!editingId)$('j-date').value=period+'-01';
}
async function setActivePeriod(periodOverride){
 const p=periodOverride||$('period-active').value;
 if(!isValidPeriodKey(p)){toast('Pilih periode kerja yang benar (bulan 01–12, tahun 1900–2200).');renderPeriodControl();renderDashboard();return}
 if(isPeriodLocked(p)){toast('Periode '+periodLabel(p)+' sudah ditutup. Buka kembali terlebih dahulu sebelum menjadikannya periode kerja aktif.');renderPeriodControl();renderDashboard();return}
 state.periodControl.activePeriod=p;
 $('period-active').value=p;
 if($('dash-period-picker'))$('dash-period-picker').value=p;
 syncActivePeriodViews(p);
 await persist();
 renderPeriodControl();
 renderDashboard();
 if($('page-journal-list')?.classList.contains('active')){journalPage=0;renderJournals()}
 if($('page-debit-notes')?.classList.contains('active'))renderDebitNotes();
 if($('page-ledger')?.classList.contains('active'))renderLedger();
 if($('page-reports')?.classList.contains('active'))renderTrialBalance();
 if($('page-opening-balances')?.classList.contains('active'))renderOpeningBalances();
 if($('page-annual-budget')?.classList.contains('active'))renderAnnualBudgets();
 toast('Periode aktif disinkronkan ke Dashboard, Nota Debet, Anggaran Tahunan, Buku Besar, Neraca Percobaan, Saldo Awal, dan tanggal input jurnal: '+periodLabel(p)+'.');
}
async function createVerifiedPeriodCloseBackup(period){
 if(!backupDirectoryHandle)return {ok:false,error:'Folder backup belum terhubung. Hubungkan folder backup terlebih dahulu agar file dapat ditulis dan diverifikasi.'};
 const permission=await directoryPermission(backupDirectoryHandle,true);
 if(permission!=='granted')return {ok:false,error:'Izin tulis folder backup tidak tersedia.'};
 try{
  const payload=makeBackupPayload();payload.backupType='pre-period-close';payload.periodBeingClosed=period;payload.backupCreatedAt=new Date().toISOString();
  const folder=await backupDirectoryHandle.getDirectoryHandle('BACKUP_SEBELUM_TUTUP',{create:true});
  const stamp=backupFileName().replace(/^SBP-V19-/,'').replace(/\.json$/,'');
  const fileName='SBP-V19-PRE-CLOSE-'+period+'-'+stamp+'.json';
  await writeBackupFile(folder,fileName,payload);
  const file=await (await folder.getFileHandle(fileName)).getFile(),raw=await file.text(),check=JSON.parse(raw);
  if(check.app!=='SBP Accounting'||check.version!==19||check.periodBeingClosed!==period||!check.state||raw.length<100)return {ok:false,error:'File backup berhasil ditulis tetapi pemeriksaan isi tidak cocok.'};
  return {ok:true,meta:{fileName,folder:'BACKUP_SEBELUM_TUTUP',verifiedAt:new Date().toISOString(),bytes:file.size,method:'folder-readback'}};
 }catch(e){return {ok:false,error:'Gagal menulis atau membaca ulang backup: '+e.message}}
}
async function closeAccountingPeriod(){
 ensurePeriodControl();
 const p=$('period-close-month').value,note=$('period-close-note').value.trim();
 if(!isValidPeriodKey(p)){toast('Pilih bulan yang benar (01–12, tahun 1900–2200).');return}
 if(isPeriodLocked(p)){toast('Periode tersebut sudah ditutup.');return}
 const t=periodTotals(p);
 const blockers=[];if(t.drafts)blockers.push(t.drafts+' jurnal Draft');if(t.noteDrafts)blockers.push(t.noteDrafts+' Nota Debet Draft');if(Math.abs(t.difference)>=0.005)blockers.push('Neraca Percobaan tidak seimbang ('+money(t.difference)+')');if(t.unbalancedJournals)blockers.push(t.unbalancedJournals+' jurnal Posted tidak seimbang');if(t.missingAccounts)blockers.push(t.missingAccounts+' referensi akun tidak ditemukan');if(t.invalidJournals)blockers.push(t.invalidJournals+' struktur jurnal Posted tidak valid');if(t.duplicateOpenings)blockers.push(t.duplicateOpenings+' saldo awal duplikat');if(t.invalidOpenings)blockers.push(t.invalidOpenings+' saldo awal tidak valid');if(blockers.length){setMessage('period-message','Penutupan diblokir. Selesaikan pemeriksaan berikut: '+blockers.join('; ')+'.','bad');return}
 if(!confirm('TUTUP BUKU '+periodLabel(p)+'? Data periode akan dikunci dari input, edit, posting, import, dan penghapusan. Laporan tetap dapat dibaca. Pastikan backup sudah diunduh/tersimpan.'))return;
 const password=prompt('Masukkan password administrator untuk menutup buku:');
 if(password===null)return;
 if(password!=='PKS123'){setMessage('period-message','Password salah. Periode tidak ditutup.','bad');return}
 const backupResult=await createVerifiedPeriodCloseBackup(p);
 if(!backupResult.ok){setMessage('period-message','Penutupan dibatalkan: backup belum berhasil diverifikasi. '+backupResult.error,'bad');return}
 if(isPeriodLocked(p)){setMessage('period-message','Penutupan dibatalkan: status periode berubah selama proses backup.','bad');return}
 const latest=periodTotals(p),latestBlockers=[];
 if(latest.drafts)latestBlockers.push(latest.drafts+' jurnal Draft');
 if(latest.noteDrafts)latestBlockers.push(latest.noteDrafts+' Nota Debet Draft');
 if(Math.abs(latest.difference)>=0.005)latestBlockers.push('Neraca Percobaan tidak seimbang ('+money(latest.difference)+')');
 if(latest.unbalancedJournals)latestBlockers.push(latest.unbalancedJournals+' jurnal Posted tidak seimbang');
 if(latest.missingAccounts)latestBlockers.push(latest.missingAccounts+' referensi akun tidak ditemukan');
 if(latest.invalidJournals)latestBlockers.push(latest.invalidJournals+' struktur jurnal Posted tidak valid');
 if(latest.duplicateOpenings)latestBlockers.push(latest.duplicateOpenings+' saldo awal duplikat');
 if(latest.invalidOpenings)latestBlockers.push(latest.invalidOpenings+' saldo awal tidak valid');
 if(latestBlockers.length){setMessage('period-message','Penutupan dibatalkan karena data berubah saat backup: '+latestBlockers.join('; ')+'. Periksa ulang periode.','bad');return}
 const now=new Date().toISOString();
 state.periodControl.periods[p]={status:'closed',closedAt:now,closedBy:'Administrator lokal',note:note||'Tutup buku bulanan',totals:{debit:latest.debit,credit:latest.credit,difference:latest.difference,journals:latest.posted,openingRecords:latest.openings,noteDrafts:latest.noteDrafts},backup:backupResult.meta};
 state.auditLogs.unshift({id:crypto.randomUUID(),at:now,action:'TUTUP PERIODE',entity:'Periode Akuntansi',entityId:p,summary:'Tutup buku '+p+'; jurnal posted '+t.posted+'; backup terverifikasi '+backupResult.meta.fileName,before:{status:'open'},after:auditClone(state.periodControl.periods[p])});
 if(state.periodControl.activePeriod===p){let next=new Date(Number(p.slice(0,4)),Number(p.slice(5,7)),1),candidate='';for(let i=0;i<24;i++){candidate=next.getFullYear()+'-'+String(next.getMonth()+1).padStart(2,'0');if(!isPeriodLocked(candidate))break;next.setMonth(next.getMonth()+1)}state.periodControl.activePeriod=candidate||currentMonthKey()}
 syncActivePeriodViews(state.periodControl.activePeriod);
 await persist();renderPeriodControl();renderDashboard();
 if($('page-journal-list')?.classList.contains('active'))renderJournals();
 if($('page-debit-notes')?.classList.contains('active'))renderDebitNotes();
 if($('page-ledger')?.classList.contains('active'))renderLedger();
 if($('page-reports')?.classList.contains('active'))renderTrialBalance();
 if($('page-opening-balances')?.classList.contains('active'))renderOpeningBalances();
 if($('page-annual-budget')?.classList.contains('active'))renderAnnualBudgets();
 setMessage('period-message','Periode '+periodLabel(p)+' berhasil ditutup dan dikunci. Periode aktif otomatis berpindah ke '+periodLabel(state.periodControl.activePeriod)+'. Backup sebelum penutupan telah diverifikasi.','good');
}
async function reopenAccountingPeriod(p){
 if(!isPeriodLocked(p)){toast('Periode tersebut sudah terbuka.');return}
 const reason=prompt('Alasan pembukaan kembali periode '+p+':');
 if(reason===null)return;
 if(!reason.trim()){toast('Alasan wajib diisi.');return}
 const password=prompt('Masukkan password administrator untuk membuka kembali periode:');
 if(password===null)return;
 if(password!=='PKS123'){toast('Password salah. Periode tetap terkunci.');return}
 const old=periodRecord(p),now=new Date().toISOString();
 state.periodControl.periods[p]={...old,status:'open',reopenedAt:now,reopenReason:reason.trim()};
 state.auditLogs.unshift({id:crypto.randomUUID(),at:now,action:'BUKA KEMBALI PERIODE',entity:'Periode Akuntansi',entityId:p,summary:'Periode '+p+' dibuka kembali. Alasan: '+reason.trim(),before:auditClone(old),after:auditClone(state.periodControl.periods[p])});
 await persist();renderPeriodControl();renderDashboard();renderJournals();renderDebitNotes();renderTrialBalance();renderLedger();renderOpeningBalances();renderAnnualBudgets();setMessage('period-message','Periode '+periodLabel(p)+' dibuka kembali. Semua tampilan terkait periode telah disegarkan dan aktivitas tercatat di Riwayat Aktivitas.','good');
}
$('period-set-active').addEventListener('click',setActivePeriod);
$('dash-period-picker').addEventListener('change',()=>{const p=$('dash-period-picker').value;$('period-active').value=p;setActivePeriod(p)});
$('period-close-button').addEventListener('click',closeAccountingPeriod);
$('period-active').addEventListener('change',()=>{const p=$('period-active').value;setActivePeriod(p)});

/* PRINT ENGINE V1 — independent report renderer; does not mutate accounting records. */
const PRINT_SETTINGS_KEY='sbp-print-settings-v1';
const PRINT_DEFAULTS={paper:'F4',orientation:'auto',margin:10,fontSize:8,rowPadding:1.4,ledgerDensity:'compact',ledgerTargetRows:30,ledgerCustomRows:30,brand:true,printedAt:true,footer:true,summary:true,signatures:true,tableLines:true,headerColor:'#eaf2ed'};
let PRINT_CONFIG={...PRINT_DEFAULTS,...(()=>{try{return JSON.parse(localStorage.getItem(PRINT_SETTINGS_KEY)||'{}')}catch{return {}}})()};
function savePrintSettings(){const get=id=>$(id);PRINT_CONFIG={paper:get('print-paper').value,orientation:get('print-orientation').value,margin:Number(get('print-margin').value),fontSize:Number(get('print-font-size').value),rowPadding:Number(get('print-row-padding').value),ledgerDensity:get('ledger-density')?.value||'compact',ledgerTargetRows:get('ledger-target-rows')?.value==='custom'?Math.max(5,Math.min(80,Number(get('ledger-custom-rows')?.value)||30)):Number(get('ledger-target-rows')?.value||30),ledgerCustomRows:Math.max(5,Math.min(80,Number(get('ledger-custom-rows')?.value)||30)),brand:get('print-brand').checked,printedAt:get('print-date').checked,footer:get('print-footer').checked,summary:get('print-summary').checked,signatures:get('print-signatures').checked,tableLines:get('print-lines').checked,headerColor:get('print-header-color').value};localStorage.setItem(PRINT_SETTINGS_KEY,JSON.stringify(PRINT_CONFIG));toast('Pengaturan template cetak disimpan dan berlaku untuk seluruh laporan.')}
function loadPrintSettings(){const map={'print-paper':'paper','print-orientation':'orientation','print-margin':'margin','print-font-size':'fontSize','print-row-padding':'rowPadding','ledger-density':'ledgerDensity','ledger-target-rows':'ledgerTargetRows','ledger-custom-rows':'ledgerCustomRows','print-brand':'brand','print-date':'printedAt','print-footer':'footer','print-summary':'summary','print-signatures':'signatures','print-lines':'tableLines','print-header-color':'headerColor'};for(const [id,key] of Object.entries(map)){const el=$(id);if(!el)continue;if(el.type==='checkbox')el.checked=!!PRINT_CONFIG[key];else el.value=PRINT_CONFIG[key]??PRINT_DEFAULTS[key]}}
function resetPrintSettings(){PRINT_CONFIG={...PRINT_DEFAULTS};localStorage.setItem(PRINT_SETTINGS_KEY,JSON.stringify(PRINT_CONFIG));loadPrintSettings();toast('Pengaturan template cetak dikembalikan ke standar.')}
function printMoney(v){return money(Number(v||0))}
function printTable(headers,rows,foot='',tableClass=''){return '<table class="sbp-print-table '+esc(tableClass)+'"><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody>'+(foot?'<tfoot>'+foot+'</tfoot>':'')+'</table>'}
function printSummary(items){return PRINT_CONFIG.summary?'<section class="sbp-print-summary">'+items.map(x=>'<div><span>'+esc(x[0])+'</span><b>'+esc(x[1])+'</b></div>').join('')+'</section>':''}
function printSignatures(){return PRINT_CONFIG.signatures?'<section class="sbp-print-signatures"><div><span>Disiapkan oleh,</span><b></b><small>(........................................)</small></div><div><span>Diperiksa oleh,</span><b></b><small>(........................................)</small></div><div><span>Disetujui oleh,</span><b></b><small>(........................................)</small></div></section>':''}
let SBP_PRINT_ACTIVE=false;
function printDocument(title,subtitle,body,orientation='portrait',afterPrint=null,studioOptions=null){
 if(SBP_PRINT_ACTIVE){toast('Print Studio sedang terbuka. Selesaikan atau tutup pratinjau sebelumnya terlebih dahulu.');return null}
 const paperMap={A4:'210mm 297mm',F4:'215mm 330mm',Letter:'8.5in 11in',Legal:'8.5in 14in'};
 const pageOrientation=PRINT_CONFIG.orientation==='auto'?orientation:PRINT_CONFIG.orientation;
 const paper=paperMap[PRINT_CONFIG.paper]||paperMap.A4;
 const pageSize=pageOrientation==='landscape'?paper.split(' ').reverse().join(' '):paper;
 const margin=Math.max(5,Math.min(25,Number(PRINT_CONFIG.margin)||10))+'mm';
 const printed=new Date().toLocaleString('id-ID',{dateStyle:'long',timeStyle:'short'});
 let style='@page{size:'+pageSize+';margin:'+margin+'}'+
 '@page{@bottom-right{content:"Halaman "+counter(page);font:8pt Arial;color:#64748b}}'+
 '*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#17212b;font:'+Number(PRINT_CONFIG.fontSize||8)+'pt Arial,Helvetica,sans-serif}'+
 '.sheet{width:100%;max-width:100%}.header{border-bottom:2px solid #176b4a;padding:0 0 4mm;margin-bottom:3mm}'+
 '.brand{font-size:14pt;font-weight:800;letter-spacing:.3px;color:#145c40}.brand small{display:block;font-size:7pt;font-weight:500;letter-spacing:.5px;color:#64748b;margin-top:1mm}'+
 '.heading{text-align:center;margin-top:2mm}.heading h1{font-size:13pt;margin:0 0 1.5mm}.heading p{font-size:8pt;margin:0;color:#475569}'+
 '.meta{display:flex;justify-content:space-between;gap:5mm;color:#64748b;font-size:7pt;margin:0 0 3mm;padding-bottom:2mm;border-bottom:1px solid #cbd5e1}'+
 '.sbp-print-summary{display:flex;flex-wrap:wrap;gap:2mm;margin:0 0 3mm}.sbp-print-summary>div{flex:1 1 32mm;min-width:28mm;max-width:55mm;border:1px solid #cbd5e1;padding:1.5mm 2mm;break-inside:avoid}.sbp-print-summary span{display:block;color:#64748b;font-size:7pt;margin-bottom:.5mm}.sbp-print-summary b{font-size:8pt;overflow-wrap:anywhere}'+
 'table{width:100%;max-width:100%;border-collapse:collapse;table-layout:auto;font-size:inherit}thead{display:table-header-group}tfoot{display:table-row-group;font-weight:700}tr{break-inside:avoid;page-break-inside:avoid}th{background:'+PRINT_CONFIG.headerColor+'!important;color:#173c2d!important;font-weight:700;text-align:center;white-space:normal}'+
 'th,td{'+(PRINT_CONFIG.tableLines?'border:1px solid #aebbb4;':'border:0;')+'padding:'+Math.max(.5,Math.min(3,Number(PRINT_CONFIG.rowPadding)||1.2))+'mm 1mm;vertical-align:middle;overflow-wrap:anywhere;line-height:1.25}td.num,th.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;overflow-wrap:normal}'+
 '.sbp-print-table{font-size:inherit}.sbp-print-table th{font-size:.95em}.sbp-print-table td:nth-child(2),.sbp-print-table td:nth-child(3){overflow-wrap:anywhere}'+
 '.sbp-print-table tr.journal-subtotal{break-inside:avoid;page-break-inside:avoid}.sbp-print-table tr.journal-subtotal th{background:#edf3ef!important;font-weight:800}'+
 '.ledger-print-page{width:100%;margin:0;break-inside:auto;page-break-inside:auto}.ledger-print-page-break{break-after:page;page-break-after:always}.ledger-print-page .ledger-account-heading td{background:#e4eee8!important;font-weight:800;text-align:left;padding:1.4mm!important}.ledger-print-page .ledger-account-summary td{background:#f7faf8;font-size:7pt}.ledger-print-page .ledger-carry-row td{background:#fff8e6;font-weight:700}.ledger-print-page .ledger-page-subtotal td{background:#edf3ef;font-weight:700;font-size:7pt}.ledger-print-page .ledger-account-final td{background:#e5f2e9;font-weight:800;border-top:1.5px solid #176b4a}'+
 '.sbp-print-table.ledger-table{table-layout:fixed;width:100%;min-width:100%}.sbp-print-table.ledger-table th:nth-child(1){width:12%}.sbp-print-table.ledger-table th:nth-child(2){width:14%}.sbp-print-table.ledger-table th:nth-child(3){width:34%}.sbp-print-table.ledger-table th:nth-child(4),.sbp-print-table.ledger-table th:nth-child(5),.sbp-print-table.ledger-table th:nth-child(6){width:13.33%}.ledger-scroll{width:100%;max-width:100%;overflow:auto}.ledger-account-heading th{background:#e4eee8!important;text-align:left!important;font-size:9pt;padding:1.4mm!important}.ledger-account-summary td{background:#f7faf8;font-size:7pt}.ledger-account-summary span{display:inline-block;margin-right:6mm}.ledger-page-subtotal td{background:#edf3ef;font-weight:700;font-size:7pt}.ledger-page-subtotal .carry-label{font-weight:800;text-align:left}.ledger-continuation-start{break-before:page;page-break-before:always}.ledger-carry-row td{background:#fff8e6;font-weight:700}.ledger-account-final td{background:#e5f2e9;font-weight:800;border-top:1.5px solid #176b4a}'+
 '.sbp-print-table.trial-balance-table{table-layout:fixed}.sbp-print-table.trial-balance-table th:nth-child(1){width:12%}.sbp-print-table.trial-balance-table th:nth-child(2){width:32%}.sbp-print-table.trial-balance-table th:nth-child(n+3){width:14%}'+
 '.sbp-print-table.opening-balance-table{table-layout:fixed}.sbp-print-table.opening-balance-table th:nth-child(1){width:8%}.sbp-print-table.opening-balance-table th:nth-child(2){width:14%}.sbp-print-table.opening-balance-table th:nth-child(3){width:30%}.sbp-print-table.opening-balance-table th:nth-child(4){width:28%}.sbp-print-table.opening-balance-table th:nth-child(5){width:20%}'+
 '.sbp-print-table.accounts-table{table-layout:fixed}.sbp-print-table.accounts-table th:nth-child(1){width:12%}.sbp-print-table.accounts-table th:nth-child(2){width:28%}.sbp-print-table.accounts-table th:nth-child(3){width:60%}'+
 '.sbp-print-summary+.sbp-print-table{margin-top:1mm}h2{break-after:avoid;page-break-after:avoid}'+
 '.signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:8mm;margin:10mm 0 0;text-align:center;break-inside:avoid;page-break-inside:avoid}.signatures span,.signatures small{display:block;font-size:7.5pt}.signatures b{display:block;height:18mm}'+
 '.footer{border-top:1px solid #cbd5e1;margin-top:3mm;padding-top:2mm;color:#64748b;font-size:7pt;text-align:center;break-inside:avoid;page-break-inside:avoid}';
 if(title==='NERACA KOMPARATIF'){style+='.comparison-print-title{margin:0 0 3mm;break-after:avoid;page-break-after:avoid}.comparison-print-group{break-inside:auto;page-break-inside:auto;margin:0 0 3mm}.comparison-print-table{break-inside:auto;page-break-inside:auto}.comparison-print-group h3{font-size:9pt;margin:2mm 0 1mm;break-after:avoid;page-break-after:avoid}.comparison-print-table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:7.2pt}.comparison-print-table th,.comparison-print-table td{padding:1.2mm 1.5mm;overflow-wrap:anywhere}.comparison-print-table td.num{white-space:nowrap;text-align:right}.comparison-print-table tr{break-inside:avoid;page-break-inside:avoid}}';}
 const profile=ensureCompanyProfile();
 const brand=PRINT_CONFIG.brand?'<div class="brand"><b>'+esc(profile.name)+'</b><small>'+esc(profile.systemName)+' · V19</small>'+(profile.address?'<small>'+esc(profile.address)+'</small>':'')+(profile.unit?'<small>'+esc(profile.unit)+'</small>':'')+'<small>'+esc(profile.tagline)+'</small></div>':'';
 const meta=PRINT_CONFIG.printedAt?'<div class="meta"><span>Dicetak: '+esc(printed)+'</span><span>Dokumen internal</span></div>':'';
 const signatures=PRINT_CONFIG.signatures?'<section class="signatures"><div><span>Disiapkan oleh,</span><b></b><small>(........................................)</small></div><div><span>Diperiksa oleh,</span><b></b><small>(........................................)</small></div><div><span>Disetujui oleh,</span><b></b><small>(........................................)</small></div></section>':'';
 const footer=PRINT_CONFIG.footer?'<footer class="footer">'+esc(profile.name)+' · '+esc(profile.systemName)+' V19 · Dokumen hasil cetak sistem</footer>':'';
 const frame=document.createElement('iframe');
 frame.id='sbp-print-frame';frame.title='Pratinjau cetak '+title;frame.setAttribute('aria-label','Pratinjau dokumen cetak');
 frame.style.cssText='display:block;width:100%;height:calc(100vh - 116px);min-height:420px;border:0;background:#fff';
 const overlay=document.createElement('div');overlay.id='sbp-print-studio';
 overlay.style.cssText='position:fixed;inset:0;z-index:100000;background:rgba(10,20,16,.76);backdrop-filter:blur(5px);display:flex;flex-direction:column;padding:14px;box-sizing:border-box';
 const bar=document.createElement('div');bar.style.cssText='display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:11px 14px;background:#102b20;color:#fff;border-radius:12px 12px 0 0;font:13px Arial,sans-serif';
 const heading=document.createElement('div');heading.style.cssText='flex:1;min-width:180px';const headingTitle=document.createElement('b');headingTitle.style.cssText='display:block;font-size:14px';headingTitle.textContent='PRINT STUDIO';const headingMeta=document.createElement('span');headingMeta.style.cssText='opacity:.75;font-size:11px';headingMeta.textContent=title+' · Tarik garis kolom untuk mengatur lebar';heading.append(headingTitle,headingMeta);
 const makeButton=(label,bg)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.style.cssText='border:1px solid #ffffff55;border-radius:8px;padding:9px 13px;background:'+bg+';color:#fff;font-weight:700;cursor:pointer';return b};
 const resetBtn=makeButton('Reset Lebar','#315b47'),printBtn=makeButton('Cetak / Simpan PDF','#16824f'),closeBtn=makeButton('Tutup','#475569');
 let rowTargetControl=null,rowTargetLabel=null;
  if(studioOptions&&typeof studioOptions.onRowsChange==='function'){
   rowTargetLabel=document.createElement('label');rowTargetLabel.textContent='Baris per lembar';rowTargetLabel.style.cssText='display:flex;align-items:center;gap:7px;font:12px Arial,sans-serif;color:#fff;white-space:nowrap';
   rowTargetControl=document.createElement('select');rowTargetControl.style.cssText='border:1px solid #ffffff66;border-radius:7px;padding:8px 10px;background:#fff;color:#17212b;font-weight:700;min-width:130px';
   [['0','Otomatis'],['20','20 baris'],['25','25 baris'],['30','30 baris'],['35','35 baris'],['40','40 baris'],['45','45 baris'],['50','50 baris'],['60','60 baris']].forEach(([v,t])=>{const op=document.createElement('option');op.value=v;op.textContent=t;rowTargetControl.appendChild(op)});
   rowTargetControl.value=String(studioOptions.targetRows??30);rowTargetLabel.appendChild(rowTargetControl);
  }
  bar.append(heading);if(rowTargetLabel)bar.append(rowTargetLabel);bar.append(resetBtn,printBtn,closeBtn);
 const stage=document.createElement('div');stage.style.cssText='flex:1;min-height:0;background:#dce2df;border-radius:0 0 12px 12px;overflow:hidden;box-shadow:0 16px 50px #0005';stage.appendChild(frame);overlay.append(bar,stage);document.body.appendChild(overlay);
 SBP_PRINT_ACTIVE=true;
 let printHandled=false,printStarted=false,printFallbackTimer=null;
 const onWindowFocus=()=>{if(printStarted&&!printHandled)setTimeout(cleanup,700)};
 const cleanup=()=>{
  if(printHandled)return;printHandled=true;
  window.removeEventListener('afterprint',cleanup);window.removeEventListener('focus',onWindowFocus);
  if(printFallbackTimer)clearTimeout(printFallbackTimer);
  if(printStarted&&typeof afterPrint==='function'){try{Promise.resolve(afterPrint()).catch(err=>console.error('[SBP V19] Verifikasi pasca-cetak gagal:',err))}catch(err){console.error(err)}}
  overlay.remove();SBP_PRINT_ACTIVE=false;
 };
 closeBtn.onclick=cleanup;
 overlay.addEventListener('click',e=>{if(e.target===overlay)cleanup()});
 /* BUILD 079 — Print Studio lintas modul: pengaturan lebar per tabel, bukan CSS global pemaksa. */
 let resetPrintColumns=()=>{},printColumnSets=[];
 const initResizableColumns=()=>{
  const d=frame.contentDocument;
  if(!d)return;
  const tables=[...d.querySelectorAll('table')].filter(table=>table.querySelectorAll('thead th').length>1);
  printColumnSets=[];
  tables.forEach((table,tableIndex)=>{
   if(table.dataset.sbpResizeReady==='1')return;
   const headers=[...table.querySelectorAll('thead th')],count=headers.length;
   let group=table.querySelector(':scope > colgroup');
   if(!group){group=d.createElement('colgroup');table.insertBefore(group,table.firstChild)}
   while(group.children.length<count)group.appendChild(d.createElement('col'));
   while(group.children.length>count)group.removeChild(group.lastElementChild);
   const cols=[...group.children];
   const rectWidth=Math.max(1,table.getBoundingClientRect().width||table.clientWidth||760);
   const widths=cols.map((col,i)=>{
    const raw=String(col.style.width||headers[i].style.width||'').trim();
    if(raw.endsWith('%'))return Math.max(24,rectWidth*parseFloat(raw)/100);
    if(raw.endsWith('px'))return Math.max(24,parseFloat(raw));
    const measured=headers[i].getBoundingClientRect().width;
    return Math.max(24,measured||rectWidth/count);
   });
   const initial=widths.slice();
   const record={table,cols,widths,initial,headers,tableIndex};
   printColumnSets.push(record);
   const apply=()=>{
    const total=widths.reduce((sum,value)=>sum+value,0)||1;
    cols.forEach((col,i)=>{col.style.width=widths[i]+'px';col.style.minWidth=widths[i]+'px';col.style.maxWidth=widths[i]+'px'});
    table.style.width=total+'px';table.style.minWidth=total+'px';table.style.maxWidth='none';table.style.tableLayout='fixed';
    const scroll=table.parentElement;
    if(scroll&&scroll!==d.body){scroll.style.overflowX=total>scroll.clientWidth?'auto':'hidden';scroll.style.maxWidth='100%'}
   };
   headers.forEach((th,i)=>{
    th.style.position='relative';th.style.paddingRight='25px';
    const grip=d.createElement('button');grip.type='button';grip.className='sbp-ledger-resize-grip';grip.textContent='↔';
    grip.title='Tarik untuk mengubah lebar '+th.textContent.trim();grip.setAttribute('aria-label',grip.title);
    grip.style.cssText='position:absolute;right:0;top:0;bottom:0;width:24px;border:0;border-left:1px solid #176b4a;background:#b7f0d2;color:#075c36;font:bold 13px Arial;cursor:col-resize;touch-action:none;z-index:2';
    th.appendChild(grip);
    let dragging=false,startX=0,startWidth=0;
    const move=ev=>{if(!dragging)return;ev.preventDefault();widths[i]=Math.max(48,startWidth+ev.clientX-startX);apply()};
    const done=()=>{if(!dragging)return;dragging=false;d.removeEventListener('pointermove',move);d.removeEventListener('pointerup',done);d.removeEventListener('pointercancel',done)};
    grip.addEventListener('pointerdown',ev=>{if(ev.button!==undefined&&ev.button!==0)return;ev.preventDefault();ev.stopPropagation();dragging=true;startX=ev.clientX;startWidth=widths[i];try{grip.setPointerCapture(ev.pointerId)}catch(_){}d.addEventListener('pointermove',move);d.addEventListener('pointerup',done);d.addEventListener('pointercancel',done)});
   });
   table.dataset.sbpResizeReady='1';
   apply();
  });
  resetPrintColumns=()=>{
   printColumnSets.forEach(record=>{record.initial.forEach((value,i)=>record.widths[i]=value);const total=record.widths.reduce((sum,value)=>sum+value,0)||1;record.cols.forEach((col,i)=>{col.style.width=record.widths[i]+'px';col.style.minWidth=record.widths[i]+'px';col.style.maxWidth=record.widths[i]+'px'});record.table.style.width=total+'px';record.table.style.minWidth=total+'px';record.table.style.maxWidth='none';record.table.style.tableLayout='fixed'});
  };
 };
 frame.onload=()=>{initResizableColumns();};
 resetBtn.onclick=()=>resetPrintColumns();
 const applyPrintColumnLayout=()=>{
  const d=frame.contentDocument;if(!d)return;
  printColumnSets.forEach(record=>{
   const {table,cols,widths}=record,total=widths.reduce((sum,value)=>sum+value,0)||1;
   cols.forEach((col,i)=>{col.style.width=(widths[i]/total*100)+'%';col.style.minWidth='0';col.style.maxWidth='none'});
   table.style.width='100%';table.style.minWidth='0';table.style.maxWidth='100%';table.style.tableLayout='fixed';
   const parent=table.parentElement;
   if(parent&&parent!==d.body){parent.style.overflow='visible';parent.style.width='100%';parent.style.maxWidth='100%'}
   table.querySelectorAll('.sbp-ledger-resize-grip').forEach(grip=>{grip.style.display='none'});
  });
 };
 printBtn.onclick=()=>{
  if(printStarted)return;printStarted=true;
  try{
   applyPrintColumnLayout();
   frame.contentWindow.focus();
   window.addEventListener('afterprint',cleanup,{once:true});
   window.addEventListener('focus',onWindowFocus);
   frame.contentWindow.addEventListener('afterprint',cleanup,{once:true});
   printFallbackTimer=setTimeout(cleanup,180000);
   frame.contentWindow.print();
  }
  catch(err){printStarted=false;toast('Dialog cetak gagal dibuka: '+err.message)}
 };
 if(!frame.contentDocument){cleanup();toast('Area pratinjau tidak dapat disiapkan oleh browser.');return null}
 const writePreview=(nextBody,nextSubtitle=subtitle)=>{
   const html='<!doctype html><html lang="id"><head><meta charset="utf-8"><title>'+esc(title)+'</title><style>'+style+'html,body{overflow-x:auto}body{padding:5mm}.sheet{margin:0 auto;width:100%;max-width:100%}</style></head><body><main class="sheet"><header class="header">'+brand+(title==='NERACA KOMPARATIF'?'':'<div class="heading"><h1>'+esc(title)+'</h1><p>'+esc(nextSubtitle)+'</p></div>')+'</header>'+meta+nextBody+signatures+footer+'</main></body></html>';
   frame.onload=()=>requestAnimationFrame(()=>{try{initResizableColumns()}catch(err){console.error('[SBP Print Studio] Gagal memperbarui pratinjau:',err)}});
   frame.srcdoc=html;
  };
  writePreview(body);
  if(rowTargetControl)rowTargetControl.addEventListener('change',()=>{
    rowTargetControl.disabled=true;
    try{
     const result=studioOptions.onRowsChange(Number(rowTargetControl.value));
     if(!result||!result.body){toast('Pratinjau tidak dapat diperbarui.');return}
     writePreview(result.body,result.subtitle||subtitle);
     headingMeta.textContent=title+' · '+(result.pageCount||'—')+' halaman · '+rowTargetControl.value+' baris/lembar';
    }catch(err){console.error('[SBP Print Studio] Gagal menghitung ulang Buku Besar:',err);toast('Gagal menghitung ulang pratinjau.')}
    finally{rowTargetControl.disabled=false}
   });
 try{initResizableColumns()}catch(err){console.error('[SBP Print Studio] Gagal mengaktifkan pengatur kolom:',err);toast('Pengatur lebar kolom gagal dimuat. Coba tutup dan buka Print Studio kembali.')}
 return frame;
}
function printTrialBalance(){
 const period=$('report-period').value,rows=getTrialBalanceRows(period);
 const sum=k=>rows.reduce((n,r)=>n+Number(r[k]||0),0);
 const openingNet=sum('openingDebit')-sum('openingCredit'),md=sum('debit'),mc=sum('credit');
 const endingDebit=sum('endingDebit'),endingCredit=sum('endingCredit'),difference=endingDebit-endingCredit;
 const plainNet=value=>Math.abs(value)<.005?'0':(value<0?'-':'')+printMoney(Math.abs(value));
 const balanced=Math.abs(difference)<.005;
 const body=printSummary([['Periode',period],['Jumlah akun',String(rows.length)],['Total mutasi debit',printMoney(md)],['Total mutasi kredit',printMoney(mc)],['Selisih saldo akhir',printMoney(difference)],['Status',balanced?'SEIMBANG':'BELUM SEIMBANG']])+printTable(['SANDI','NAMA AKUN','SALDO AWAL','MUTASI DEBIT','MUTASI KREDIT','SALDO AKHIR'],rows.map(r=>'<tr><td>'+esc(r.code)+'</td><td>'+esc(r.name)+'</td><td class="num">'+plainNet(r.openingDebit-r.openingCredit)+'</td><td class="num">'+printMoney(r.debit)+'</td><td class="num">'+printMoney(r.credit)+'</td><td class="num">'+plainNet(r.balance)+'</td></tr>'),'<tr><th colspan="2">TOTAL</th><th class="num">'+plainNet(openingNet)+'</th><th class="num">'+printMoney(md)+'</th><th class="num">'+printMoney(mc)+'</th><th class="num">'+plainNet(difference)+'</th></tr>','','trial-balance-table');
 printDocument('NERACA PERCOBAAN','Periode '+period,body,'landscape');
}
/* V19 PERIODIC LEDGER PRINT — read-only snapshot guard.
   Printing must never persist or mutate journal, opening-balance, or account data. */
async function readPersistedAccountingState(){
 const db=await dbOpen();
 try{return await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(STATE_KEY);req.onsuccess=()=>resolve(req.result||emptyState());req.onerror=()=>reject(req.error)})}
 finally{db.close()}
}
async function printLedger(){
 const selection=getLedgerSelection(),codes=getLedgerAccountCodes();
 if(!selection||!codes.length){toast('Pilih satu atau beberapa akun dan periode yang benar terlebih dahulu.');return}
 const memoryBefore=JSON.stringify(state);
 let persistedBefore=null;
 try{persistedBefore=JSON.stringify(await readPersistedAccountingState())}catch(err){console.warn('[SBP V19] Snapshot IndexedDB sebelum cetak gagal:',err)}
 const allResults=codes.map(code=>getLedgerTransactionsRange(selection.from,selection.to,code)).filter(Boolean);
 // Print only accounts with activity in the selected range, or a non-zero
 // opening/carry-forward balance. Keep active accounts even when ending at zero.
 const results=allResults.filter(r=>
  r.rows.some(row=>row.kind==='movement') || Math.abs(Number(r.openingNet)||0)>0.004
 );
 const omittedCount=allResults.length-results.length;
 if(!results.length){toast('Tidak ada akun yang memiliki jurnal pada periode ini atau saldo awal tidak nol. Tidak ada halaman kosong yang dicetak.');return}
 const totalDebit=results.reduce((n,r)=>n+r.rows.filter(x=>x.kind==='movement').reduce((s,x)=>s+x.debit,0),0);
 const totalCredit=results.reduce((n,r)=>n+r.rows.filter(x=>x.kind==='movement').reduce((s,x)=>s+x.credit,0),0);
 if(!window.SBPLedgerPrintEngine){toast('Mesin cetak Buku Besar belum termuat. Muat ulang aplikasi.');return}
 const renderMovementRow=r=>'<tr><td>'+esc(r.kind==='opening'?'Awal rentang':fmtDate(r.date))+'</td><td>'+esc(r.number||'')+'</td><td>'+esc(r.description||'')+'</td><td class="num">'+printMoney(r.debit)+'</td><td class="num">'+printMoney(r.credit)+'</td><td class="num">'+ledgerNetDisplay(r.balance)+'</td></tr>';
 const buildLedgerPreview=targetRows=>{
  const paged=window.SBPLedgerPrintEngine.paginate({results,paper:PRINT_CONFIG.paper||'F4',orientation:PRINT_CONFIG.orientation==='auto'?'landscape':PRINT_CONFIG.orientation,margin:Number(PRINT_CONFIG.margin)||10,fontSize:Number(PRINT_CONFIG.fontSize)||8,rowPadding:Number(PRINT_CONFIG.rowPadding)||.85,density:PRINT_CONFIG.ledgerDensity||'compact',targetRows:Number(targetRows)||0,tableLines:PRINT_CONFIG.tableLines!==false,renderMovementRow,money:printMoney,net:ledgerNetDisplay,escape:esc});
  if(!paged||!paged.html)return null;
  const body=printSummary([['Periode',selection.label],['Jumlah akun dicetak',String(results.length)],['Jumlah halaman',String(paged.pageCount)],['Total mutasi debit',printMoney(totalDebit)],['Total mutasi kredit',printMoney(totalCredit)]])+paged.html;
  return {body,pageCount:paged.pageCount};
 };
 const initialRows=PRINT_CONFIG.ledgerTargetRows===undefined?30:(Number(PRINT_CONFIG.ledgerTargetRows)||0),initialPreview=buildLedgerPreview(initialRows);
 if(!initialPreview){toast('Mesin paginasi tidak dapat membentuk halaman Buku Besar.');return}
 const paged={pageCount:initialPreview.pageCount},body=initialPreview.body;
 const verify=async()=>{
  const memoryUnchanged=JSON.stringify(state)===memoryBefore;
  let persistedUnchanged=false,persistedVerified=false;
  try{const after=JSON.stringify(await readPersistedAccountingState());persistedVerified=persistedBefore!==null;persistedUnchanged=persistedVerified&&after===persistedBefore}catch(err){console.warn('[SBP V19] Snapshot IndexedDB sesudah cetak gagal:',err)}
  const pass=memoryUnchanged&&persistedVerified&&persistedUnchanged;
  const detail={memoryUnchanged,persistedVerified,persistedUnchanged,period:selection.label,accounts:results.map(r=>String(r.account.code)),omittedAccounts:omittedCount,pages:paged.pageCount,layout:'measured-dom-pagination-adaptive-density-092'};
  console.info('[SBP V19] Hasil uji integritas cetak Buku Besar',detail);
  if(!pass)toast('Pemeriksaan cetak belum lulus. Periksa konsol dan penyimpanan IndexedDB.');
  else toast('Validasi lulus: saldo dan jurnal tetap identik setelah cetak.');
 };
 printDocument('BUKU BESAR PER AKUN','Periode '+selection.label+' · '+results.length+' akun · '+paged.pageCount+' halaman',body,'landscape',verify,{targetRows:initialRows,onRowsChange:target=>{
  const next=buildLedgerPreview(target);
  if(!next)return null;
  PRINT_CONFIG.ledgerTargetRows=target;
  paged.pageCount=next.pageCount;
  try{localStorage.setItem(PRINT_SETTINGS_KEY,JSON.stringify(PRINT_CONFIG))}catch(_){}
  return {body:next.body,pageCount:next.pageCount,subtitle:'Periode '+selection.label+' · '+results.length+' akun · '+next.pageCount+' halaman'};
 }});
}
function printOpeningBalances(){
 const period=$('opening-period').value,items=(state.openingBalances||[]).filter(x=>x.period===period).sort((a,b)=>String(a.accountCode).localeCompare(String(b.accountCode))),d=items.reduce((n,x)=>n+Number(x.debit||0),0),c=items.reduce((n,x)=>n+Number(x.credit||0),0);
 const body=printSummary([['Periode',period],['Jumlah akun',String(items.length)],['Total debit awal',printMoney(d)],['Total kredit awal',printMoney(c)],['Selisih',printMoney(d-c)]])+printTable(['NO','SANDI','NAMA AKUN','KETERANGAN','SALDO AWAL'],items.map((x,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(x.accountCode)+'</td><td>'+esc(state.accounts.find(a=>a.code===x.accountCode)?.name||'(Akun tidak ditemukan)')+'</td><td>'+esc(x.note||'')+'</td><td class="num">'+ledgerNetDisplay(Number(x.debit||0)-Number(x.credit||0))+'</td></tr>'),'<tr><th colspan="4">TOTAL SALDO BERSIH</th><th class="num">'+ledgerNetDisplay(d-c)+'</th></tr>','','opening-balance-table');
 printDocument('DAFTAR SALDO AWAL ACC & PROGRAM','Periode '+period,body,'landscape');
}
function printAccounts(){const q=($('account-search')?.value||'').trim().toLowerCase(),items=state.accounts.filter(a=>(a.code+' '+a.name).toLowerCase().includes(q)).sort((a,b)=>a.code.localeCompare(b.code));const body=printSummary([['Jumlah akun',String(items.length)]])+printTable(['NO','KODE / SANDI','NAMA AKUN'],items.map((a,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(a.code)+'</td><td>'+esc(a.name)+'</td></tr>'),'','accounts-table');printDocument('DAFTAR MASTER AKUN','Daftar kode dan nama akun sesuai filter pencarian aktif',body,'portrait')}
function journalPrintStatus(j){const s=String(j?.status??'').trim().toLowerCase();if(s==='posted')return 'posted';if(s==='draft')return 'draft';if(['cancelled','canceled','void','dibatalkan','batal'].includes(s))return 'cancelled';return 'unknown'}
function openJournalPrintSettings(){const modal=$('journal-print-modal');if(!modal)return;const account=$('jprint-account');account.innerHTML='<option value="all">Semua akun</option>'+state.accounts.slice().sort((a,b)=>String(a.code).localeCompare(String(b.code))).map(a=>'<option value="'+esc(a.code)+'">'+esc(a.code+' · '+a.name)+'</option>').join('');const active=state.periodControl?.activePeriod||currentMonthKey();$('jprint-month').value=active;$('jprint-year').value=active.slice(0,4);$('jprint-search').value=$('journal-search')?.value||'';$('jprint-status').value='all';$('jprint-account').value='all';$('jprint-mode').value='month';updateJournalPrintMode();$('jprint-validation').textContent='Pilih periode. Semua baris akun dalam jurnal terpilih akan dicetak agar debit dan kredit tetap utuh.';modal.hidden=false}
function updateJournalPrintMode(){const mode=$('jprint-mode').value;for(const [id,show] of [['jprint-date-wrap',mode==='date'],['jprint-month-wrap',mode==='month'],['jprint-year-wrap',mode==='year'],['jprint-from-wrap',mode==='range'],['jprint-to-wrap',mode==='range']])$(id).hidden=!show}
function closeJournalPrintSettings(){$('journal-print-modal').hidden=true}
function printJournalList(){openJournalPrintSettings()}
function confirmJournalPrint(){
 const mode=$('jprint-mode').value;let from='',to='',period='Seluruh data';
 if(mode==='date'){from=to=$('jprint-date').value;if(!from)return toast('Pilih tanggal jurnal terlebih dahulu.');period='Tanggal '+from}
 else if(mode==='month'){const v=$('jprint-month').value;if(!/^\d{4}-\d{2}$/.test(v))return toast('Pilih bulan dan tahun terlebih dahulu.');const [y,m]=v.split('-').map(Number);from=v+'-01';to=v+'-'+String(new Date(y,m,0).getDate()).padStart(2,'0');period=v}
 else if(mode==='year'){const y=Number($('jprint-year').value);if(!Number.isInteger(y)||y<1900||y>2200)return toast('Masukkan tahun yang benar.');from=y+'-01-01';to=y+'-12-31';period=String(y)}
 else if(mode==='range'){from=$('jprint-from').value;to=$('jprint-to').value;if(!from||!to)return toast('Lengkapi tanggal mulai dan tanggal akhir.');if(from>to)return toast('Tanggal mulai tidak boleh melewati tanggal akhir.');period=from+' s.d. '+to}
 const status=$('jprint-status').value,account=$('jprint-account').value,q=$('jprint-search').value.trim().toLowerCase(),sort=$('jprint-sort').value;
 const items=state.journals.filter(j=>{const date=String(j.date||'').slice(0,10);if(from&&(!date||date<from||date>to))return false;if(status!=='all'&&journalPrintStatus(j)!==status)return false;if(account!=='all'&&!(j.lines||[]).some(l=>String(l.code||l.accountCode||'')===account))return false;const hay=(j.number+' '+j.description+' '+date+' '+(j.lines||[]).map(l=>(l.note||'')+' '+(l.code||'')).join(' ')).toLowerCase();return !q||hay.includes(q)}).sort((a,b)=>sort==='asc'?String(a.date||'').localeCompare(String(b.date||'')):String(b.date||'').localeCompare(String(a.date||'')));
 if(!items.length)return toast('Tidak ada jurnal yang cocok dengan pengaturan cetak.');
 const postedItems=items.filter(j=>journalPrintStatus(j)==='posted'),draftCount=items.filter(j=>journalPrintStatus(j)==='draft').length,cancelledCount=items.filter(j=>journalPrintStatus(j)==='cancelled').length;
 const d=postedItems.reduce((n,j)=>n+(j.lines||[]).reduce((v,l)=>v+Number(l.debit||0),0),0),c=postedItems.reduce((n,j)=>n+(j.lines||[]).reduce((v,l)=>v+Number(l.credit||0),0),0);
 const statusLabel={all:'Semua status',posted:'Posted',draft:'Draft',cancelled:'Dibatalkan',unknown:'Status tidak dikenal/kosong'}[status],accountLabel=account==='all'?'Semua akun':account;
 const allDates=state.journals.map(j=>String(j.date||'').slice(0,10)).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
 const firstMonth=(from||allDates[0]||new Date().toISOString().slice(0,10)).slice(0,7),monthStart=firstMonth+'-01',balanceStartDate=from||monthStart;
 const balances=new Map();
 (state.openingBalances||[]).filter(x=>String(x.period||'')===firstMonth).forEach(x=>{const code=String(x.accountCode||'');if(code)balances.set(code,(balances.get(code)||0)+Number(x.debit||0)-Number(x.credit||0))});
 const chronological=state.journals.filter(j=>journalPrintStatus(j)==='posted'&&String(j.date||'').slice(0,10)>=monthStart&&(!to||String(j.date||'').slice(0,10)<=to)).sort((a,b)=>String(a.date||'').localeCompare(String(b.date||''))||String(a.number||'').localeCompare(String(b.number||'')));
 const runningByJournal=new Map();
 chronological.forEach(j=>{const date=String(j.date||'').slice(0,10),lineBalances=[];(j.lines||[]).forEach(l=>{const code=String(l.code||l.accountCode||'');if(!code){lineBalances.push(null);return}const next=(balances.get(code)||0)+Number(l.debit||0)-Number(l.credit||0);balances.set(code,next);lineBalances.push(next)});if(date>=balanceStartDate)runningByJournal.set(j.id,lineBalances)});
 const printRows=[];
 items.forEach(j=>{
  const lines=j.lines||[],jd=lines.reduce((n,l)=>n+Number(l.debit||0),0),jc=lines.reduce((n,l)=>n+Number(l.credit||0),0),st=journalPrintStatus(j),running=runningByJournal.get(j.id)||[];
  if(!lines.length)printRows.push('<tr><td>'+esc(fmtDate(j.date))+'</td><td>'+esc(j.number)+'</td><td>'+esc(j.description)+'</td><td>'+({posted:'POSTED',draft:'DRAFT',cancelled:'DIBATALKAN',unknown:'TIDAK DIKETAHUI'}[st])+'</td><td colspan="6">Tidak ada rincian akun</td></tr>');
  lines.forEach((l,i)=>{const code=String(l.code||l.accountCode||''),acc=state.accounts.find(x=>String(x.code)===code),signed=st==='posted'?running[i]:null,saldo=signed===null||signed===undefined?'—':(signed>0?'+':signed<0?'−':'')+printMoney(Math.abs(signed));printRows.push('<tr><td>'+esc(i===0?fmtDate(j.date):'')+'</td><td>'+esc(i===0?j.number:'')+'</td><td>'+esc(i===0?j.description:'')+'</td><td>'+esc(i===0?({posted:'POSTED',draft:'DRAFT',cancelled:'DIBATALKAN',unknown:'TIDAK DIKETAHUI'}[st]):'')+'</td><td>'+esc(code)+'</td><td>'+esc(acc?.name||'(Akun tidak ditemukan)')+'</td><td>'+esc(l.note||'')+'</td><td class="num">'+(Number(l.debit||0)?printMoney(l.debit):'—')+'</td><td class="num">'+(Number(l.credit||0)?printMoney(l.credit):'—')+'</td><td class="num">'+saldo+'</td></tr>')});
  printRows.push('<tr class="journal-subtotal"><th colspan="7" style="text-align:right">TOTAL JURNAL '+esc(j.number)+'</th><th class="num">'+printMoney(jd)+'</th><th class="num">'+printMoney(jc)+'</th><th class="num">'+printMoney(jd-jc)+'</th></tr>');
 });
 const printFoot='<tr><th colspan="7" style="text-align:left">TOTAL KESELURUHAN JURNAL TERPILIH</th><th class="num">'+printMoney(d)+'</th><th class="num">'+printMoney(c)+'</th><th class="num">'+printMoney(d-c)+'</th></tr>';
 const body=printSummary([['Periode cetak',period],['Jumlah jurnal ditampilkan',String(items.length)],['Rincian status','POSTED '+postedItems.length+' · DRAFT '+draftCount+' · DIBATALKAN '+cancelledCount+' · STATUS LAIN '+items.filter(j=>journalPrintStatus(j)==='unknown').length],['Status filter',statusLabel],['Akun / SANDI',accountLabel],['Dasar saldo berjalan','Saldo Awal ACC/Program '+firstMonth+' (positif/negatif)'],['Total Debit POSTED',printMoney(d)],['Total Kredit POSTED',printMoney(c)],['Selisih POSTED',printMoney(d-c)]])+printTable(['TANGGAL','NO. BUKTI','KETERANGAN JURNAL','STATUS','SANDI','NAMA AKUN','KETERANGAN BARIS','DEBIT','KREDIT','SALDO BERJALAN (+/−)'],printRows,printFoot);
 closeJournalPrintSettings();printDocument('DAFTAR JURNAL','Periode '+period+' · Rincian nominal per akun dan saldo berjalan berdasarkan Saldo Awal '+firstMonth,'<style>.sbp-print-table{table-layout:fixed;font-size:6.5pt}.sbp-print-table th,.sbp-print-table td{padding:1.1mm .7mm}.sbp-print-table th:nth-child(1),.sbp-print-table td:nth-child(1){width:7%}.sbp-print-table th:nth-child(2),.sbp-print-table td:nth-child(2){width:8%}.sbp-print-table th:nth-child(3),.sbp-print-table td:nth-child(3){width:15%}.sbp-print-table th:nth-child(4),.sbp-print-table td:nth-child(4){width:7%}.sbp-print-table th:nth-child(5),.sbp-print-table td:nth-child(5){width:7%}.sbp-print-table th:nth-child(6),.sbp-print-table td:nth-child(6){width:12%}.sbp-print-table th:nth-child(7),.sbp-print-table td:nth-child(7){width:15%}.sbp-print-table th:nth-child(8),.sbp-print-table td:nth-child(8),.sbp-print-table th:nth-child(9),.sbp-print-table td:nth-child(9){width:9%}.sbp-print-table th:nth-child(10),.sbp-print-table td:nth-child(10){width:11%;font-weight:700;white-space:nowrap}.sbp-print-table td:nth-child(3),.sbp-print-table td:nth-child(6),.sbp-print-table td:nth-child(7){white-space:normal;overflow-wrap:anywhere}.sbp-print-table .journal-subtotal th{background:#edf3ef!important;font-weight:800}</style>'+body,'landscape');
}
function printCurrentPage(){
 const active=document.querySelector('.page.active');if(!active){toast('Tidak ada halaman aktif untuk dicetak.');return}
 const id=active.id;
 if(id==='page-reports')return printTrialBalance();
 if(id==='page-ledger')return printLedger();
 if(id==='page-opening-balances')return printOpeningBalances();
 if(id==='page-accounts')return printAccounts();
 if(id==='page-journal-list')return printJournalList();
 toast('Cetak profesional tersedia untuk Daftar Jurnal, Master Akun, Saldo Awal, Buku Besar, dan Neraca Percobaan.');
}
$('ledger-target-rows')?.addEventListener('change',()=>{const w=$('ledger-custom-rows-wrap');if(w)w.hidden=$('ledger-target-rows').value!=='custom'});$('print-settings-save').onclick=savePrintSettings;$('print-settings-reset').onclick=resetPrintSettings;$('print-settings-preview').onclick=()=>printDocument('CONTOH TEMPLATE CETAK','Pratinjau pengaturan global',printTable(['TANGGAL','NO. BUKTI','KETERANGAN','DEBIT','KREDIT'],['<tr><td>31/10/2026</td><td>CONTOH/001</td><td>Contoh tampilan dokumen</td><td class="num">Rp 100.000</td><td class="num">Rp 100.000</td></tr>']),'landscape');loadPrintSettings();
$('print-current-page').onclick=printCurrentPage;
$('print-journal-list').onclick=printJournalList;$('journal-print-close').onclick=closeJournalPrintSettings;$('journal-print-cancel').onclick=closeJournalPrintSettings;$('jprint-mode').addEventListener('change',updateJournalPrintMode);$('journal-print-confirm').onclick=confirmJournalPrint;$('journal-print-modal').addEventListener('click',e=>{if(e.target===$('journal-print-modal'))closeJournalPrintSettings()});
$('print-accounts').onclick=printAccounts;
$('print-report').onclick=printTrialBalance;
$('opening-print').onclick=printOpeningBalances;
$('ledger-print').onclick=printLedger;
$('export-trial-xlsx').onclick=exportTrialBalanceXlsx;



/* REDESIGN PREVIEW V89 — contextual module guide */
const moduleGuides={
 'page-dashboard':{
  title:'Dashboard',purpose:'Dashboard adalah halaman ringkasan untuk melihat kondisi pembukuan. Halaman ini membantu pengguna mengetahui gambaran umum tanpa harus membuka laporan satu per satu.',
  prepare:'Pastikan data Master Akun, saldo awal, dan jurnal sudah dimasukkan dengan benar. Dashboard hanya dapat menampilkan informasi yang sudah tersimpan.',
  steps:[
   ['Periksa total debit dan kredit','Kartu Total Debit dan Total Kredit menunjukkan akumulasi nilai transaksi yang tercatat. Bandingkan keduanya untuk melihat apakah pembukuan seimbang.'],
   ['Periksa jumlah transaksi','Jumlah transaksi memberi gambaran aktivitas yang sudah tersimpan. Jika angka tidak sesuai perkiraan, lanjutkan pemeriksaan melalui Daftar Jurnal.'],
   ['Lihat jurnal terbaru','Gunakan daftar aktivitas atau jurnal terbaru untuk menemukan transaksi yang baru dimasukkan. Periksa tanggal, nomor bukti, uraian, dan statusnya.'],
   ['Gunakan akses cepat','Pilih menu Input Jurnal untuk mencatat transaksi, Master Akun untuk memeriksa daftar akun, atau Laporan untuk melihat hasil pembukuan.']
  ],
  example:'Jika total debit Rp10.000.000 dan total kredit Rp10.000.000, jumlahnya seimbang. Jika berbeda, jangan langsung menganggap data benar; telusuri jurnal yang belum seimbang atau data yang belum lengkap.',
  checks:'Dashboard adalah ringkasan, bukan tempat memperbaiki transaksi. Untuk mengetahui penyebab selisih, buka Daftar Jurnal, Validasi, atau Neraca Percobaan.',
  note:'Angka dashboard mengikuti data yang tersimpan dan aturan perhitungan masing-masing kartu. Selalu gunakan laporan terkait untuk pemeriksaan resmi.'
 },
 'page-journal':{
  title:'Input Jurnal',purpose:'Menu ini digunakan untuk mencatat transaksi keuangan berdasarkan bukti yang sah, misalnya nota, faktur, kuitansi, bukti kas, atau dokumen transaksi perusahaan.',
  prepare:'Siapkan dokumen sumber, tanggal transaksi, nomor bukti, uraian transaksi, serta SANDI akun yang benar. Pastikan akun sudah tersedia di Master Akun dan periode pembukuan sesuai.',
  steps:[
   ['Isi tanggal transaksi','Masukkan tanggal sesuai tanggal pada dokumen sumber, bukan tanggal ketika Anda kebetulan membuka aplikasi. Tanggal menentukan periode laporan dan dapat memengaruhi kontrol anggaran.'],
   ['Isi nomor bukti','Gunakan nomor bukti yang mengikuti tata penomoran perusahaan. Nomor ini membantu pencarian dan mencegah transaksi tertukar. Jangan membuat nomor baru secara sembarangan jika sudah ada nomor resmi.'],
   ['Tulis keterangan transaksi','Jelaskan transaksi secara singkat tetapi mudah dikenali. Sebutkan tujuan atau objek transaksi, bukan hanya menulis “biaya” atau “pembelian”.'],
   ['Pilih SANDI akun pada setiap baris','Pilih kode akun dari daftar Master Akun. Pastikan nama akun yang tampil sesuai dengan jenis transaksi pada dokumen. Jangan memilih akun hanya karena namanya terdengar mirip.'],
   ['Isi debit dan kredit','Masukkan nominal pada kolom yang sesuai. Satu baris umumnya diisi debit atau kredit sesuai sifat pencatatannya. Jangan mengisi kedua sisi pada satu baris kecuali aturan aplikasi dan transaksi memang mengharuskannya.'],
   ['Tambahkan baris jika diperlukan','Satu transaksi dapat melibatkan lebih dari dua akun. Tambahkan baris untuk seluruh akun yang terpengaruh, lalu pastikan setiap baris memiliki SANDI dan nominal yang benar.'],
   ['Periksa keseimbangan','Total debit harus sama dengan total kredit. Jika belum sama, periksa nominal, akun, atau baris yang tertinggal. Jangan mengubah angka hanya untuk memaksa selisih menjadi nol tanpa dasar dokumen.'],
   ['Simpan sebagai Draft atau Posting','Draft digunakan untuk menyimpan pekerjaan yang masih perlu diperiksa. Posting digunakan setelah data benar dan siap menjadi transaksi resmi sesuai kewenangan perusahaan.']
  ],
  example:'Contoh sederhana: pembelian perlengkapan tunai Rp500.000. Berdasarkan kebijakan akun perusahaan, catat akun perlengkapan pada sisi debit Rp500.000 dan akun kas pada sisi kredit Rp500.000. Total kedua sisi harus sama.',
  checks:'Periksa kembali tanggal, nomor bukti, SANDI, uraian, dan nominal sebelum Posting. Jurnal berstatus POSTED digunakan dalam perhitungan mutasi laporan; Draft tidak diperlakukan sebagai transaksi Posted.',
  note:'Jangan membuat jurnal berdasarkan perkiraan jika bukti belum tersedia. Jika salah setelah Posting, ikuti prosedur koreksi atau pembatalan yang berlaku; jangan menghapus jejak transaksi secara sembarangan.'
 },
 'page-journal-list':{
  title:'Daftar Jurnal',purpose:'Menu ini merupakan tempat melihat dan menelusuri jurnal yang sudah disimpan, termasuk memeriksa status Draft, Posted, atau status lain yang ditampilkan aplikasi.',
  prepare:'Ketahui nomor bukti, tanggal, periode, atau kata kunci uraian transaksi yang ingin dicari.',
  steps:[
   ['Tentukan periode atau tanggal','Gunakan filter periode untuk mempersempit daftar. Pastikan rentang tanggal sesuai dengan dokumen yang sedang diperiksa.'],
   ['Gunakan kolom pencarian','Ketik nomor bukti, uraian, atau kata kunci yang mudah dikenali. Hapus kata kunci jika hasil tidak ditemukan.'],
   ['Periksa status jurnal','Draft berarti masih berupa catatan yang belum diposting. Posted berarti sudah masuk ke perhitungan mutasi laporan. Baca status yang ditampilkan sebelum melakukan tindakan.'],
   ['Buka rincian jurnal','Periksa seluruh baris akun, SANDI, debit, kredit, dan keterangan. Jangan hanya melihat total karena kesalahan akun bisa terjadi walaupun total tetap seimbang.'],
   ['Lakukan tindakan sesuai kewenangan','Gunakan tombol tindakan yang tersedia berdasarkan status jurnal. Jika perlu koreksi, ikuti prosedur perusahaan dan simpan bukti pendukungnya.']
  ],
  example:'Jika mencari transaksi pembelian tanggal 15, pilih periode yang mencakup tanggal tersebut lalu cari nomor bukti pada kolom pencarian. Buka detail untuk memastikan akun dan nominalnya.',
  checks:'Pastikan jurnal yang diharapkan sudah muncul dan statusnya benar. Jika transaksi tidak masuk laporan, periksa apakah jurnal masih Draft atau tanggalnya berada di periode lain.',
  note:'Jurnal POSTED menjadi sumber mutasi Neraca Percobaan dan realisasi anggaran. Jangan mengubah atau membatalkan jurnal tanpa persetujuan yang berwenang.'
 },
 'page-debit-notes':{
  title:'Nota Debet',purpose:'Nota Debet digunakan untuk mendokumentasikan penyesuaian atau koreksi yang memerlukan catatan tersendiri dan dapat dihubungkan dengan transaksi sumber.',
  prepare:'Siapkan dokumen pendukung, tanggal, pihak terkait, alasan nota, nomor referensi, serta rincian akun dan nominal yang akan dicatat.',
  steps:[
   ['Isi identitas nota','Masukkan tanggal, pihak atau unit terkait, nomor referensi, dan uraian alasan. Gunakan keterangan yang menjelaskan mengapa nota dibuat.'],
   ['Cari transaksi sumber bila ada','Jika nota berhubungan dengan transaksi yang sudah diposting, cari transaksi tersebut melalui pencarian sumber. Periksa nomor bukti dan nilainya sebelum memilih.'],
   ['Masukkan rincian akun','Tambahkan akun yang diperlukan berdasarkan dokumen koreksi. Pastikan SANDI berasal dari Master Akun yang benar.'],
   ['Masukkan nominal debit dan kredit','Catat nilai sesuai dasar koreksi. Jangan menentukan sisi debit/kredit hanya berdasarkan dugaan; ikuti sifat akun dan kebijakan akuntansi perusahaan.'],
   ['Periksa total dan alasan','Pastikan total debit sama dengan kredit dan uraian menjelaskan hubungan antara nota dan transaksi sumber.'],
   ['Simpan Draft atau Posting','Simpan Draft bila masih menunggu pemeriksaan. Posting hanya setelah nota, sumber, dan nominal disetujui.']
  ],
  example:'Misalnya terdapat koreksi biaya berdasarkan dokumen tambahan. Nota harus menjelaskan transaksi asal, alasan koreksi, akun yang terpengaruh, dan nilai koreksinya.',
  checks:'Periksa apakah nota tidak menggandakan koreksi yang sudah pernah dibuat. Pastikan transaksi sumber yang dipilih benar.',
  note:'Pembuatan Nota Debet tidak berarti jurnal asal otomatis berubah. Perlakukan nota sebagai dokumen dan pencatatan koreksi tersendiri sesuai alur aplikasi.'
 },
 'page-accounts':{
  title:'Master Akun',purpose:'Master Akun adalah daftar utama kode atau SANDI dan nama akun. Modul lain menggunakan daftar ini sebagai acuan agar transaksi dicatat pada akun yang konsisten.',
  prepare:'Siapkan daftar akun resmi perusahaan yang memuat kode/SANDI dan nama akun. Jika melakukan import, gunakan file yang sesuai dengan format yang didukung.',
  steps:[
   ['Cari akun yang sudah ada','Gunakan pencarian berdasarkan SANDI atau nama. Periksa dahulu sebelum menambahkan akun baru agar tidak terjadi duplikasi.'],
   ['Tambahkan akun bila diperlukan','Masukkan SANDI dan nama akun sesuai daftar resmi. Pastikan tidak ada spasi, salah ketik, atau kode yang tertukar.'],
   ['Perbarui data dengan hati-hati','Jika nama akun berubah, pastikan perubahan tersebut memang disetujui dan tidak mengubah arti kode akun. Jangan mengganti SANDI hanya untuk merapikan tampilan.'],
   ['Periksa keunikan SANDI','Setiap akun harus memiliki kode yang dapat dibedakan. Kode yang sama untuk dua akun dapat menyebabkan transaksi salah klasifikasi.'],
   ['Gunakan Master Akun sebagai acuan','Saat menginput jurnal, saldo awal, atau anggaran, pilih akun dari daftar ini. Hindari mengetik kode berbeda di file sumber.']
  ],
  example:'Jika SANDI 510101 adalah Biaya Pemeliharaan Mesin, seluruh jurnal dan anggaran untuk akun tersebut harus merujuk pada kode yang sama.',
  checks:'Sebelum import, cocokkan jumlah baris, SANDI, dan nama akun dengan file sumber. Setelah import, cari beberapa akun secara acak untuk memastikan hasilnya benar.',
  note:'Master Akun merupakan sumber referensi akun. Saldo Awal ACC & Program menyimpan nilai saldo dengan mengacu pada SANDI Master Akun, bukan membuat akun duplikat.'
 },
 'page-opening-balances':{
  title:'Saldo Awal ACC & Program',purpose:'Modul ini menyimpan posisi saldo pembukaan setiap akun pada periode tertentu. Saldo awal menjadi titik awal perhitungan saldo dan laporan periode berjalan.',
  prepare:'Pastikan Master Akun sudah benar. Siapkan neraca saldo atau daftar saldo pembukaan yang telah diperiksa dan disetujui, lengkap dengan periode serta nilai debit/kredit.',
  steps:[
   ['Pilih periode saldo','Tentukan bulan dan tahun saldo awal yang sedang dimasukkan. Periode harus sesuai dokumen pembukaan dan tidak boleh tertukar dengan periode transaksi berjalan.'],
   ['Pilih SANDI akun','Gunakan SANDI dari Master Akun. Pastikan nama akun yang tampil cocok dengan dokumen saldo awal.'],
   ['Masukkan saldo pada sisi yang benar','Isi debit awal atau kredit awal sesuai posisi saldo pada dokumen. Jangan memasukkan nilai yang sama ke kedua sisi.'],
   ['Periksa akun yang belum terdaftar','Jika SANDI tidak ditemukan, hentikan proses untuk memeriksa Master Akun atau file sumber. Jangan mengganti kode secara asal agar import lolos.'],
   ['Periksa keseimbangan','Jumlah saldo debit dan kredit harus seimbang sesuai neraca saldo pembukaan. Selisih harus ditelusuri ke dokumen sumber.'],
   ['Simpan atau import setelah pemeriksaan','Periksa ringkasan dan validasi sebelum konfirmasi. Jika aplikasi melaporkan duplikasi, baca baris mana yang dilewati dan jangan menganggap seluruh file otomatis masuk.']
  ],
  example:'Jika akun Kas memiliki saldo debit awal Rp2.000.000, masukkan Rp2.000.000 pada Debit Awal dan nol pada Kredit Awal. Akun dengan saldo kredit diisi pada sisi Kredit Awal.',
  checks:'Pastikan periode, SANDI, nominal, dan total debit/kredit benar. Cocokkan hasilnya dengan neraca saldo pembukaan yang disetujui.',
  note:'Saldo awal menjadi dasar perhitungan Neraca Percobaan. Data saldo awal yang keliru dapat membuat saldo akhir periode ikut keliru.'
 },
 'page-annual-budget':{
  title:'Anggaran Tahunan',purpose:'Modul ini digunakan untuk menetapkan pagu anggaran per SANDI akun dalam satu tahun dan membagi pagu tersebut ke dalam anggaran bulanan.',
  prepare:'Siapkan rencana anggaran yang sudah disetujui, tahun anggaran, daftar SANDI, total pagu per akun, dan pembagian per bulan.',
  steps:[
   ['Pilih tahun anggaran','Pastikan tahun sesuai dokumen rencana kerja. Jangan memasukkan pagu tahun berikutnya ke tahun yang sedang berjalan.'],
   ['Pilih SANDI akun','Tentukan akun yang akan diberi anggaran. Gunakan SANDI Master Akun agar anggaran dapat dibandingkan dengan transaksi.'],
   ['Masukkan pagu tahunan','Isi jumlah total anggaran untuk akun tersebut sesuai persetujuan. Periksa satuan dan jumlah digit agar tidak salah menambahkan nol.'],
   ['Bagi pagu ke Januari sampai Desember','Masukkan alokasi masing-masing bulan. Jumlah seluruh bulan harus sama dengan pagu tahunan, kecuali kebijakan anggaran yang berlaku menyatakan lain.'],
   ['Simpan dan periksa kembali','Pastikan tahun, SANDI, pagu tahunan, dan total bulanan sesuai. Jika menggunakan import, gunakan template resmi dari Pusat Import Data.'],
   ['Pantau realisasi','Bandingkan nilai anggaran dengan jurnal yang telah POSTED pada periode terkait. Perhatikan sisa anggaran dan kemungkinan kelebihan pemakaian.']
  ],
  example:'Pagu tahunan Rp120.000.000 dapat dibagi Rp10.000.000 per bulan. Jika Januari menggunakan Rp8.000.000 dari transaksi Posted, sisa anggaran Januari adalah Rp2.000.000, sesuai aturan perhitungan aplikasi.',
  checks:'Jangan sampai total alokasi bulanan lebih besar atau lebih kecil dari pagu tahunan. Pastikan SANDI dan tahun anggaran benar sebelum import.',
  note:'Realisasi anggaran harus dibaca berdasarkan aturan status transaksi aplikasi. Draft bukan transaksi Posted. Tampilan kontrol anggaran pada Input Jurnal dapat berupa pratinjau dan bukan bukti bahwa transaksi sudah diposting.'
 },
 'page-periods':{
  title:'Periode Akuntansi',purpose:'Modul ini mengatur periode pembukuan yang sedang digunakan dan membantu mengendalikan apakah suatu periode masih dapat menerima transaksi.',
  prepare:'Pastikan kalender pembukuan perusahaan, daftar transaksi yang belum selesai, serta persetujuan penanggung jawab periode tersedia.',
  steps:[
   ['Pilih periode yang akan diperiksa','Tentukan bulan dan tahun yang ingin dibuka atau ditutup. Periksa kembali agar tidak memilih periode yang salah.'],
   ['Periksa transaksi dalam periode','Tinjau jurnal Draft, Posted, dan transaksi yang belum lengkap. Pastikan dokumen sumber sudah diterima dan dicatat.'],
   ['Lakukan rekonsiliasi','Bandingkan catatan dengan dokumen pendukung dan laporan. Selesaikan selisih sebelum periode ditutup.'],
   ['Gunakan tindakan buka atau tutup sesuai hak','Ikuti tombol dan konfirmasi yang tersedia. Jika tidak berwenang, minta persetujuan administrator atau penanggung jawab akuntansi.'],
   ['Catat keputusan periode','Simpan informasi atau bukti persetujuan sesuai prosedur perusahaan agar perubahan status dapat ditelusuri.']
  ],
  example:'Sebelum menutup periode Oktober, pastikan transaksi Oktober sudah diperiksa, saldo akun direkonsiliasi, dan tidak ada dokumen penting yang tertinggal.',
  checks:'Jangan menutup periode hanya karena bulan telah berganti. Pastikan proses pemeriksaan dan persetujuan sudah dilakukan.',
  note:'Perubahan status periode dapat memengaruhi kemampuan pengguna mencatat transaksi pada periode tersebut. Ikuti kebijakan perusahaan.'
 },
 'page-ledger':{
  title:'Buku Besar per Akun',purpose:'Buku Besar menampilkan riwayat mutasi satu akun sehingga pengguna dapat melihat dari mana saldo akun berasal dan bagaimana saldo berubah.',
  prepare:'Pastikan saldo awal dan jurnal sudah dimasukkan. Ketahui periode serta SANDI akun yang ingin ditelusuri.',
  steps:[
   ['Pilih periode','Tentukan rentang waktu yang ingin diperiksa. Pastikan tanggal awal dan akhir sesuai kebutuhan laporan.'],
   ['Pilih akun atau SANDI','Pilih satu akun dari Master Akun. Periksa nama akun agar tidak tertukar dengan akun yang kodenya mirip.'],
   ['Tampilkan Buku Besar','Jalankan tampilan laporan sesuai tombol yang tersedia. Aplikasi akan menyusun saldo awal dan mutasi akun untuk periode tersebut.'],
   ['Baca saldo awal','Saldo awal menunjukkan posisi akun sebelum mutasi periode yang dipilih. Cocokkan dengan saldo pembukaan atau saldo akhir periode sebelumnya.'],
   ['Telusuri mutasi transaksi','Periksa tanggal, nomor bukti, uraian, debit, dan kredit. Jika ada angka yang tidak dikenali, buka jurnal sumbernya.'],
   ['Periksa saldo berjalan dan akhir','Saldo berjalan memperlihatkan perubahan setelah setiap transaksi. Saldo akhir merupakan posisi setelah seluruh mutasi yang dihitung.']
  ],
  example:'Jika saldo awal debit Rp5.000.000, kemudian ada mutasi debit Rp1.000.000 dan kredit Rp500.000, saldo akhir normal debit menjadi Rp5.500.000.',
  checks:'Pastikan filter periode dan SANDI benar. Mutasi laporan mengikuti transaksi yang memenuhi status perhitungan, terutama jurnal POSTED.',
  note:'Buku Besar membantu penelusuran, tetapi tetap cocokkan transaksi dengan bukti sumber jika menemukan perbedaan.'
 },
 'page-reports':{
  title:'Neraca Percobaan & Laporan',purpose:'Neraca Percobaan merangkum saldo setiap akun untuk membantu memeriksa apakah total debit dan kredit seimbang pada periode tertentu.',
  prepare:'Pastikan Master Akun, saldo awal, dan jurnal periode telah dimasukkan serta diperiksa.',
  steps:[
   ['Pilih periode laporan','Tentukan periode yang ingin ditampilkan. Jangan membandingkan laporan dengan periode yang berbeda.'],
   ['Tampilkan Neraca Percobaan','Jalankan laporan agar aplikasi menghitung saldo awal, mutasi, dan saldo akhir per SANDI akun.'],
   ['Periksa kolom saldo awal','Cocokkan nilai saldo awal dengan Daftar Saldo Awal ACC & Program pada periode yang sesuai.'],
   ['Periksa kolom mutasi','Mutasi berasal dari jurnal yang memenuhi status perhitungan pada periode tersebut. Draft tidak dihitung sebagai mutasi Posted.'],
   ['Periksa saldo akhir setiap akun','Pastikan perhitungan per SANDI masuk akal dan tidak ada akun yang hilang atau salah kelompok.'],
   ['Bandingkan total debit dan kredit','Total saldo akhir debit harus sama dengan total saldo akhir kredit. Jika tidak sama, lakukan penelusuran sebelum laporan digunakan.'],
   ['Cetak atau ekspor','Setelah diperiksa, gunakan fungsi ekspor atau cetak untuk menyimpan hasil sesuai kebutuhan kerja.']
  ],
  example:'Saldo akhir suatu akun dihitung dari saldo awal ditambah atau dikurangi mutasi sesuai sifat akun. Jangan hanya melihat total keseluruhan; periksa juga saldo setiap SANDI.',
  checks:'Jika total tidak seimbang, periksa saldo awal, jurnal Posted, periode transaksi, dan akun yang tidak terdaftar. Jangan mengubah angka laporan secara manual untuk menutupi selisih.',
  note:'Laporan adalah hasil dari data sumber. Ketepatan laporan bergantung pada kelengkapan dan kebenaran Master Akun, saldo awal, serta jurnal.'
 },
 'page-import-center':{
  title:'Pusat Import Data',purpose:'Pusat Import Data digunakan untuk memasukkan banyak data dari file Excel, CSV, atau DBF sesuai jenis import yang disediakan. Import membantu mempercepat pekerjaan, tetapi file tetap harus diperiksa sebelum disimpan.',
  prepare:'Simpan salinan file asli. Pastikan format file sesuai template, kolom wajib tersedia, periode benar, dan Master Akun sudah siap jika data menggunakan SANDI.',
  steps:[
   ['Pilih kartu jenis data','Tentukan apakah Anda akan mengimpor Anggaran, Master Akun, Saldo Awal, Jurnal Massal, atau NPTRANS. Jangan memilih jenis import hanya berdasarkan ekstensi file.'],
   ['Unduh template resmi bila tersedia','Gunakan tombol Unduh Format Excel atau CSV pada kartu terkait. Template menunjukkan nama sheet dan kolom yang dikenali aplikasi.'],
   ['Isi file tanpa mengubah struktur penting','Isi data pada kolom yang disediakan. Jangan menghapus nama sheet, mengganti judul kolom wajib, atau menggabungkan sel jika template tidak mengizinkan.'],
   ['Pilih file','Tekan Pilih File pada kartu yang sesuai dan pilih file dari komputer. Periksa nama file yang tampil sebelum melanjutkan.'],
   ['Jalankan pemeriksaan atau pratinjau','Aplikasi membaca file dan menampilkan ringkasan data, baris valid, atau kesalahan. Baca seluruh pesan, jangan langsung menekan konfirmasi.'],
   ['Perbaiki kesalahan pada file sumber','Jika SANDI tidak ditemukan, periksa Master Akun. Jika tanggal atau nominal salah, perbaiki file asli lalu pilih kembali file yang sudah diperbaiki.'],
   ['Konfirmasi import','Lakukan hanya setelah ringkasan, jumlah baris, periode, dan nominal sesuai. Tunggu sampai aplikasi memberi pesan hasil.'],
   ['Verifikasi hasil import','Cari beberapa data yang baru masuk di modul tujuan. Bandingkan jumlah baris dan total nominal dengan file sumber.']
  ],
  example:'Jika mengimpor saldo awal, pastikan periode dan SANDI ada di Master Akun. Jika mengimpor anggaran, gunakan template gabungan dengan sheet Anggaran_Tahunan dan Anggaran_Bulanan.',
  checks:'Jangan import file yang sama berulang kali tanpa memeriksa apakah data sebelumnya sudah masuk. Perhatikan pesan duplikat, baris dilewati, atau gagal validasi.',
  note:'Import bukan pengganti pemeriksaan akuntansi. Simpan file sumber dan backup sebelum melakukan import dalam jumlah besar. Restore Backup berbeda dari import biasa karena dapat mengganti seluruh database lokal.'
 },
 'page-nptrans':{
  title:'NPTRANS / DBF',purpose:'Modul ini digunakan untuk membaca dan mengelola data NPTRANS dengan tetap memperhatikan struktur data lama yang digunakan sistem terdahulu.',
  prepare:'Siapkan backup sebelum mengubah data. Pastikan file DBF/Excel/CSV berasal dari sumber yang benar dan merupakan salinan yang dapat diperiksa. Ketahui apakah tujuan proses adalah menambah, menggabungkan, atau mengganti data.',
  steps:[
   ['Kenali sumber file','Periksa nama file, periode, dan asal data. Jangan menggunakan file dari folder yang tidak diketahui atau file yang belum dipastikan versi terbarunya.'],
   ['Periksa struktur kolom','Pastikan kolom wajib seperti kode akun/SANDI, tanggal, nomor bukti, uraian, debit, dan kredit tersedia sesuai struktur yang diminta aplikasi.'],
   ['Pilih cara penggabungan','Jika tersedia pilihan gabung tanpa duplikat, tambah semua baris, atau ganti seluruh data, pahami dampaknya sebelum memilih.'],
   ['Jalankan pratinjau','Periksa jumlah baris yang akan ditambahkan, dilewati, atau ditolak. Perhatikan pesan SANDI tidak ditemukan dan nilai debit/kredit tidak valid.'],
   ['Cocokkan dengan sumber','Bandingkan jumlah record dan beberapa transaksi sampel dengan file asal. Pastikan tanggal dan nominal tidak berubah akibat format.'],
   ['Konfirmasi proses','Lakukan setelah backup tersedia dan hasil pratinjau dipahami. Tunggu sampai proses selesai dan baca ringkasan hasil.'],
   ['Periksa data setelah import','Cari beberapa nomor bukti dan SANDI pada daftar NPTRANS. Pastikan data yang diharapkan benar-benar ada.']
  ],
  example:'Jika file sumber berisi 1.000 baris dan pratinjau menunjukkan 950 valid, 30 duplikat, dan 20 gagal, jangan langsung menyetujui. Periksa alasan 20 baris gagal dan pastikan 30 duplikat memang sudah ada.',
  checks:'Pastikan pilihan “ganti seluruh data” tidak digunakan jika tujuan Anda hanya menambahkan transaksi baru. Simpan backup sebelum perubahan besar.',
  note:'Struktur NPTRANS lama perlu dijaga agar kompatibilitas tetap baik. Jangan mengubah nama atau tipe kolom DBF tanpa memahami kebutuhan sistem.'
 },
 'page-journal-admin':{
  title:'Administrasi Jurnal',purpose:'Menu ini menyediakan tindakan administratif khusus terhadap data jurnal. Karena dampaknya dapat memengaruhi laporan, menu ini harus digunakan oleh petugas yang berwenang.',
  prepare:'Pastikan tujuan tindakan jelas, periode dan rentang tanggal sudah diketahui, persetujuan tersedia, dan backup terbaru sudah berhasil dibuat.',
  steps:[
   ['Tentukan cakupan tindakan','Pilih tanggal, bulan, atau tahun sesuai kebutuhan. Periksa kembali periode agar tidak mencakup transaksi di luar tujuan.'],
   ['Baca ringkasan sebelum tindakan','Perhatikan jumlah jurnal dan rentang data yang akan terpengaruh. Jika ringkasan tidak sesuai, batalkan dan periksa pilihan.'],
   ['Pahami dampaknya','Penghapusan atau perubahan administratif dapat mengubah mutasi laporan dan saldo terkait. Pastikan dokumen sumber serta alasan tindakan tercatat.'],
   ['Lakukan verifikasi otorisasi','Masukkan kredensial atau persetujuan yang diminta sesuai prosedur. Jangan membagikan password kepada pengguna lain.'],
   ['Konfirmasi hanya jika benar','Baca peringatan terakhir sebelum menyetujui. Jika ragu, batalkan dan minta pemeriksaan administrator.'],
   ['Periksa laporan setelah tindakan','Jalankan kembali validasi dan Neraca Percobaan. Cocokkan hasil dengan backup atau dokumen yang menjadi dasar tindakan.']
  ],
  example:'Jika tindakan ditujukan untuk satu bulan, pastikan pilihan bulan dan tahun benar. Jangan memilih “seluruh tahun” jika hanya satu bulan yang perlu ditangani.',
  checks:'Backup harus dapat dibaca dan berasal dari database yang benar. Simpan catatan alasan, waktu, dan pihak yang menyetujui tindakan.',
  note:'Tindakan administratif dapat berdampak luas dan mungkin sulit dibatalkan. Gunakan hanya sesuai otorisasi perusahaan.'
 },
 'page-print-settings':{
  title:'Pengaturan Template Cetak',purpose:'Menu ini mengatur tampilan hasil cetak agar laporan dan dokumen memiliki format yang konsisten, rapi, serta sesuai kebutuhan kertas.',
  prepare:'Ketahui ukuran kertas yang digunakan kantor, misalnya A4 atau F4, orientasi dokumen, dan elemen tanda tangan yang diperlukan.',
  steps:[
   ['Pilih ukuran kertas','Pilih ukuran yang sesuai dengan kertas printer. F4/Folio dan A4 memiliki panjang berbeda, jadi jangan memilih hanya berdasarkan kebiasaan.'],
   ['Tentukan orientasi','Portrait cocok untuk laporan yang memanjang ke bawah. Landscape cocok untuk tabel dengan banyak kolom. Gunakan otomatis jika aplikasi menyediakan penyesuaian.'],
   ['Atur margin dan ukuran huruf','Gunakan margin yang cukup agar isi tidak terpotong. Huruf harus tetap terbaca setelah dicetak.'],
   ['Atur identitas dan elemen dokumen','Pilih apakah identitas SBP Accounting, tanggal cetak, footer, ringkasan, tanda tangan, dan garis tabel perlu ditampilkan.'],
   ['Simpan pengaturan','Tekan Simpan Pengaturan setelah selesai. Pengaturan disimpan pada browser dan perangkat yang sedang digunakan.'],
   ['Gunakan pratinjau','Lihat halaman sebelum mencetak. Periksa nomor halaman, kop, tanda tangan, tabel, dan bagian bawah dokumen.']
  ],
  example:'Laporan Neraca Percobaan dengan banyak kolom biasanya lebih nyaman dicetak Landscape, sedangkan surat atau dokumen ringkas dapat menggunakan Portrait.',
  checks:'Periksa pratinjau sebelum mencetak banyak salinan. Pastikan printer memakai ukuran kertas yang sama dengan pengaturan aplikasi.',
  note:'Pengaturan cetak tersimpan pada browser/perangkat ini dan tidak otomatis berpindah ke perangkat lain. Pengaturan cetak tidak mengubah data akuntansi.'
 },
 'page-audit':{
  title:'Riwayat Aktivitas / Audit Log',purpose:'Audit Log membantu menelusuri aktivitas perubahan data, misalnya penambahan, perubahan, atau penghapusan pada modul yang dicatat aplikasi.',
  prepare:'Ketahui perkiraan waktu, jenis aktivitas, nama modul, nomor bukti, atau SANDI yang ingin ditelusuri.',
  steps:[
   ['Buka daftar aktivitas','Tunggu sampai catatan dimuat. Perhatikan urutan waktu dan jumlah aktivitas yang tersedia.'],
   ['Cari aktivitas tertentu','Gunakan kolom pencarian untuk memasukkan nomor bukti, akun, uraian, atau kata kunci.'],
   ['Gunakan filter tindakan','Pilih jenis aksi seperti Tambah, Ubah, atau Hapus untuk mempersempit hasil.'],
   ['Baca rincian catatan','Periksa waktu, modul, ID data, ringkasan, dan detail perubahan yang ditampilkan. Cocokkan dengan dokumen pendukung.'],
   ['Ekspor bila diperlukan','Gunakan ekspor CSV untuk menyimpan catatan pemeriksaan atau menyampaikan temuan kepada penanggung jawab.']
  ],
  example:'Jika nama akun berubah, cari SANDI akun tersebut lalu periksa waktu dan rincian aktivitas untuk mengetahui perubahan yang tercatat.',
  checks:'Log yang tersedia bergantung pada tindakan yang memang dicatat aplikasi. Jika ada perubahan yang tidak tercatat, lakukan pemeriksaan melalui backup dan sumber dokumen.',
  note:'Audit Log membantu penelusuran, tetapi bukan sistem keamanan anti-manipulasi yang mutlak. Lindungi perangkat, browser, dan file database.'
 },
 'page-archive':{
  title:'Arsip 5 Tahunan',purpose:'Modul ini digunakan untuk membuat arsip data dalam rentang tahun tertentu agar catatan lama dapat disimpan dan diperiksa tanpa harus selalu berada dalam database aktif.',
  prepare:'Pastikan backup database aktif sudah dibuat. Tentukan rentang tahun yang akan diarsipkan dan lokasi penyimpanan arsip.',
  steps:[
   ['Tentukan rentang tahun','Isi tahun awal dan akhir sesuai kebijakan pengarsipan. Pastikan tidak ada tahun yang terlewat atau salah ketik.'],
   ['Buat arsip','Jalankan proses pembuatan arsip dan tunggu hingga aplikasi menampilkan hasil. Jangan menutup aplikasi saat proses berjalan.'],
   ['Simpan file arsip','Simpan arsip pada lokasi yang aman dan buat salinan terpisah. Gunakan nama file yang mudah dikenali berdasarkan periode.'],
   ['Jalankan verifikasi','Gunakan fitur verifikasi checksum atau pemeriksaan yang tersedia untuk memastikan file arsip tidak berubah atau rusak.'],
   ['Catat lokasi arsip','Catat nama file, rentang tahun, tanggal pembuatan, dan lokasi penyimpanan agar mudah ditemukan saat diperlukan.']
  ],
  example:'Arsip 2021–2025 berarti rentang data yang dipilih mencakup lima tahun tersebut. Pastikan periode dan isi arsip sesuai sebelum menyimpannya sebagai arsip resmi.',
  checks:'Jangan menghapus database aktif hanya karena arsip berhasil dibuat. Pastikan file arsip dapat dibaca kembali.',
  note:'Pembuatan arsip tidak otomatis memindahkan atau menghapus data aktif. Arsip dan backup rutin memiliki tujuan yang berbeda; simpan keduanya sesuai kebijakan.'
 },
 'page-archive-reader':{
  title:'Pembaca Arsip',purpose:'Pembaca Arsip digunakan untuk melihat isi file arsip secara terpisah. Tujuannya agar pengguna dapat mencari data lama tanpa mengganti database aktif.',
  prepare:'Siapkan file arsip yang berasal dari aplikasi dan pastikan file tersebut tidak rusak. Jangan memilih file backup biasa jika modul meminta format arsip khusus.',
  steps:[
   ['Pilih file arsip','Gunakan tombol pilih file dan arahkan ke arsip yang ingin dibaca. Periksa nama serta rentang tahun pada file.'],
   ['Tentukan jenis data','Pilih jurnal, akun, saldo, atau jenis informasi lain yang tersedia pada pembaca arsip.'],
   ['Gunakan filter pencarian','Masukkan periode, SANDI, nomor bukti, atau kata kunci untuk menemukan catatan yang dibutuhkan.'],
   ['Baca hasil secara teliti','Periksa tanggal, akun, uraian, dan nilai. Jika digunakan sebagai dasar koreksi, cocokkan dengan dokumen resmi.'],
   ['Tutup pembacaan setelah selesai','Kembali ke modul aktif tanpa melakukan restore. Database aktif tidak perlu diganti hanya untuk melihat data arsip.']
  ],
  example:'Untuk mencari jurnal tahun 2022, pilih arsip yang mencakup 2022, pilih jenis data jurnal, lalu gunakan filter tahun atau nomor bukti.',
  checks:'Pastikan file arsip yang dibuka mencakup tahun yang dicari. Jika data tidak muncul, periksa rentang arsip dan filter.',
  note:'Modul ini bersifat baca saja. Membaca arsip tidak sama dengan memulihkan backup ke database aktif.'
 },
 'page-backup':{
  title:'Backup & Restore',purpose:'Backup membuat salinan database agar data dapat dipulihkan jika perangkat rusak, browser bermasalah, atau pengguna berpindah komputer. Restore mengembalikan database dari file backup.',
  prepare:'Tentukan lokasi penyimpanan yang aman, misalnya folder server kantor atau media penyimpanan lain. Pastikan folder dapat diakses dan pengguna memiliki izin tulis.',
  steps:[
   ['Hubungkan folder backup','Tekan Pilih Folder Server lalu pilih folder tujuan. Berikan izin baca/tulis kepada browser. Gunakan folder khusus SBP Accounting agar file tidak bercampur dengan dokumen lain.'],
   ['Buat backup pertama','Setelah folder terhubung, aplikasi akan mencoba membuat backup pertama. Periksa pesan status untuk memastikan proses berhasil. Jangan menganggap folder terhubung berarti backup sudah berhasil jika belum ada pesan sukses.'],
   ['Pahami struktur backup','Aplikasi menyimpan salinan terbaru dan arsip harian pada folder yang disiapkan. Jangan mengubah nama atau isi file secara manual jika tidak memahami formatnya.'],
   ['Simpan salinan tambahan','Unduh backup JSON atau salin file backup ke media terpisah sesuai kebijakan kantor. Satu lokasi backup saja tidak cukup jika lokasi tersebut ikut rusak.'],
   ['Saat berpindah perangkat, pulihkan data lama terlebih dahulu','Pada perangkat baru, ambil backup terbaru yang sudah dipastikan benar dari perangkat sebelumnya. Buka menu Backup & Restore, pilih file JSON, baca ringkasan akun, jurnal, NPTRANS, dan saldo awal, lalu lakukan restore hanya jika file memang berasal dari database yang ingin dilanjutkan.'],
   ['Periksa hasil pemulihan','Setelah restore, periksa Master Akun, beberapa jurnal, saldo awal, NPTRANS, dan laporan. Pastikan periode dan jumlah data sesuai dengan perangkat sebelumnya.'],
   ['Hubungkan lokasi backup perangkat baru','Setelah data lama berhasil dipulihkan dan diverifikasi, tentukan folder backup yang akan digunakan perangkat baru. Buat backup baru sebelum mulai bekerja.']
  ],
  example:'Jika komputer lama berisi transaksi sampai 31 Oktober, jangan mulai menginput transaksi baru pada komputer baru dengan database kosong. Ambil backup terbaru komputer lama, pulihkan ke komputer baru, periksa hasilnya, lalu lanjutkan pencatatan dari database yang sama.',
  checks:'Jangan menjalankan dua database terpisah pada dua perangkat lalu menggabungkannya dengan menyalin file secara acak. Backup bukan sinkronisasi langsung. Hindari input bersamaan pada dua perangkat karena transaksi dapat berbeda atau tertinggal.',
  note:'Restore mengganti seluruh database lokal pada perangkat yang sedang digunakan. Selalu buat backup kondisi perangkat tujuan sebelum restore, periksa nama dan ringkasan file, dan jangan memulihkan file yang tidak diketahui asalnya.'
 }
};
function openModuleGuide(){
 const active=document.querySelector('.page.active'),guide=moduleGuides[active?.id];
 const content=$('module-guide-content');
 if(!guide){
  $('module-guide-title').textContent=$('page-title')?.textContent||'Panduan';
  content.innerHTML='<p>Panduan rinci untuk menu ini sedang disiapkan.</p>';
 }else{
  $('module-guide-title').textContent=guide.title;
  const escText=v=>esc(String(v??''));
  content.innerHTML=
   '<div class="guide-learning-intro"><span class="guide-section-kicker">MENGENAL MODUL</span><p>'+escText(guide.purpose)+'</p></div>'+
   '<section class="guide-learning-section"><h3>Persiapan sebelum mulai</h3><p>'+escText(guide.prepare)+'</p></section>'+
   '<section class="guide-learning-section"><h3>Langkah penggunaan</h3><ol class="guide-learning-steps">'+guide.steps.map((step,i)=>'<li><span class="guide-step-number">'+(i+1)+'</span><div><b>'+escText(step[0])+'</b><p>'+escText(step[1])+'</p></div></li>').join('')+'</ol></section>'+
   '<section class="guide-learning-example"><h3>Contoh sederhana</h3><p>'+escText(guide.example)+'</p></section>'+
   '<section class="guide-learning-section"><h3>Hal yang perlu diperiksa</h3><p>'+escText(guide.checks)+'</p></section>'+
   '<section class="guide-learning-warning"><h3><i data-lucide="alert-triangle"></i> Peringatan penting</h3><p>'+escText(guide.note)+'</p></section>';
 }
 $('module-guide-modal').hidden=false;
 if(window.lucide?.createIcons)window.lucide.createIcons();
}
$('module-guide-open').onclick=openModuleGuide;
$('module-guide-close').onclick=()=>$('module-guide-modal').hidden=true;
$('module-guide-modal').addEventListener('click',e=>{if(e.target===$('module-guide-modal'))$('module-guide-modal').hidden=true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('module-guide-modal')&&!$('module-guide-modal').hidden)$('module-guide-modal').hidden=true});

/* BUILD V67 — active-period scoped read-only validation. */
function runDataValidation(){
 const issues=[],allAccounts=Array.isArray(state.accounts)?state.accounts:[],allJournals=Array.isArray(state.journals)?state.journals:[],allOpenings=Array.isArray(state.openingBalances)?state.openingBalances:[],allNpRows=Array.isArray(state.nptrans)?state.nptrans:[];
 const activePeriod=String(state.periodControl?.activePeriod||'');
 const validPeriod=/^\d{4}-(0[1-9]|1[0-2])$/.test(activePeriod);
 const add=(level,category,location,detail,action)=>issues.push({level,category,location,detail,action});
 if(!validPeriod){add('GAGAL','Periode','Periode kerja aktif','Periode kerja aktif belum valid.','Tetapkan periode kerja aktif dengan format tahun-bulan yang benar.');return {issues,checkedAt:new Date(),counts:{accounts:0,journals:0,openings:0,nptrans:0,period:activePeriod}}}
 // SAFETY: audit seluruh tanggal transaksi terhadap Periode Kerja Aktif.
 // Pemeriksaan bersifat read-only; data lama tidak dipindahkan atau diubah.
 const normalizeAuditDate=(raw)=>{
  const value=String(raw??'').trim();
  let match=value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(match){const date=match[1]+'-'+match[2]+'-'+match[3];return isValidCalendarDate(date)?date:null}
  match=value.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if(match){const date=match[3]+'-'+match[2].padStart(2,'0')+'-'+match[1].padStart(2,'0');return isValidCalendarDate(date)?date:null}
  return null;
 };
 let periodDateMismatches=0;
 const reportPeriodMismatch=(raw,category,location)=>{
  const date=normalizeAuditDate(raw);
  if(!date)return;
  const transactionPeriod=date.slice(0,7);
  if(transactionPeriod!==activePeriod){
   periodDateMismatches++;
   add('PERINGATAN','Periode Kerja',location,'Tanggal '+date+' berada pada '+periodLabel(transactionPeriod)+', sedangkan Periode Kerja Aktif adalah '+periodLabel(activePeriod)+'.','Periksa dokumen sumber dan pastikan tanggal serta bulan transaksi memang benar. Jika transaksi memang milik bulan lain, ubah Periode Kerja Aktif untuk pemeriksaan atau ikuti prosedur koreksi yang berlaku. Data tidak diubah otomatis.');
  }
 };
 allJournals.forEach((journal,index)=>{
  const no=String(journal.number??'').trim();
  reportPeriodMismatch(journal.date,'Jurnal','Jurnal '+(no||('#'+(index+1))));
 });
 (Array.isArray(state.debitNotes)?state.debitNotes:[]).forEach((note,index)=>{
  const no=String(note.number??'').trim();
  reportPeriodMismatch(note.date,'Nota Debet','Nota Debet '+(no||('#'+(index+1))));
 });
 allNpRows.forEach((row,index)=>{
  const no=String(row.nobukti??'').trim(),code=String(row.sandi??'').trim();
  reportPeriodMismatch(row.tanggal,'NPTRANS','NPTRANS '+(no?'Bukti '+no:'baris '+(index+1))+(code?' · SANDI '+code:''));
 });
 const journals=allJournals.filter(j=>String(j.date||'').slice(0,7)===activePeriod);
 const openings=allOpenings.filter(o=>String(o.period||'')===activePeriod);
 const npRows=allNpRows.filter(r=>{
  const raw=String(r.tanggal??'').trim();
  if(/^\d{4}-\d{2}-\d{2}/.test(raw))return raw.slice(0,7)===activePeriod;
  const m=raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  return m&&m[3]+'-'+m[2].padStart(2,'0')===activePeriod;
 });
 const usedCodes=new Set();
 journals.forEach(j=>(Array.isArray(j.lines)?j.lines:[]).forEach(l=>{const c=String(l.code??'').trim();if(c)usedCodes.add(c)}));
 openings.forEach(o=>{const c=String(o.accountCode??'').trim();if(c)usedCodes.add(c)});
 const accounts=allAccounts.filter(a=>usedCodes.has(String(a.code??'').trim()));
 const accountCodes=new Set(allAccounts.map(a=>String(a.code??'').trim()).filter(Boolean));
 const accountCount=new Map();
 accounts.forEach(a=>{const code=String(a.code??'').trim();if(code)accountCount.set(code,(accountCount.get(code)||0)+1);if(!code)add('GAGAL','Master Akun','Akun yang dipakai periode '+activePeriod,'Kode/SANDI akun kosong.','Lengkapi kode akun atau periksa data sumber.');if(!String(a.name??'').trim())add('PERINGATAN','Master Akun','Akun '+(code||'(tanpa kode)'),'Nama akun kosong.','Lengkapi nama akun setelah memastikan kode akun benar.')});
 for(const [code,count] of accountCount)if(count>1)add('GAGAL','Master Akun','Kode '+code,'Kode akun yang dipakai periode aktif muncul '+count+' kali pada Master Akun.','Tentukan satu kode akun yang benar dan tinjau transaksi yang menggunakannya.');
 const journalNumbers=new Map(),postedGroups=new Map();
 journals.forEach((j,index)=>{
  const no=String(j.number??'').trim(),date=String(j.date??''),loc='Jurnal '+(no||('#'+(index+1))),status=String(j.status||'').toLowerCase();
  if(no){const key=no.toLowerCase();if(!journalNumbers.has(key))journalNumbers.set(key,[]);journalNumbers.get(key).push({loc,date,status,journal:j})}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date)))add('GAGAL','Jurnal',loc,'Tanggal tidak valid atau kosong.','Periksa tanggal pada jurnal sumber.');
  if(!no)add('GAGAL','Jurnal',loc,'Nomor bukti kosong.','Periksa dan lengkapi nomor bukti.');
  if(!String(j.description??'').trim())add('PERINGATAN','Jurnal',loc,'Keterangan jurnal kosong.','Tambahkan uraian transaksi yang dapat ditelusuri.');
  const lines=Array.isArray(j.lines)?j.lines:[];
  if(!lines.length)add(status==='draft'?'PERINGATAN':'GAGAL','Jurnal',loc,'Jurnal tidak memiliki baris akun.','Periksa detail jurnal dan lengkapi melalui prosedur koreksi yang berlaku.');
  let debit=0,credit=0,invalid=false;
  lines.forEach((line,i)=>{
   const code=String(line.code??'').trim(),d=Number(line.debit||0),c=Number(line.credit||0),where=loc+' · baris '+(i+1);
   if(!code)add('GAGAL','Jurnal',where,'Kode akun kosong.','Pilih akun yang benar dari Master Akun.');
   else if(!accountCodes.has(code))add('GAGAL','Jurnal',where,'Kode akun '+code+' tidak ditemukan di Master Akun.','Verifikasi kode terhadap dokumen sumber dan Master Akun.');
   if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0){invalid=true;add('GAGAL','Jurnal',where,'Nilai debit/kredit tidak valid atau negatif.','Periksa nilai nominal pada baris jurnal.')}
   if(d>0&&c>0){invalid=true;add('GAGAL','Jurnal',where,'Satu baris berisi debit dan kredit sekaligus.','Pisahkan sisi debit dan kredit sesuai dokumen sumber.')}
   if(d===0&&c===0)add('PERINGATAN','Jurnal',where,'Baris tidak memiliki nilai debit maupun kredit.','Pastikan baris kosong memang diperlukan.');
   if(Number.isFinite(d)&&d>0)debit+=d;if(Number.isFinite(c)&&c>0)credit+=c;
  });
  if(status==='posted'&&!invalid&&no){if(!postedGroups.has(no.toLowerCase()))postedGroups.set(no.toLowerCase(),[]);postedGroups.get(no.toLowerCase()).push({journal:j,debit,credit})}
  else if(lines.length&&Math.abs(debit-credit)>.005)add(status==='draft'?'PERINGATAN':'GAGAL','Keseimbangan Jurnal',loc,'Debit '+money(debit)+' dan kredit '+money(credit)+'; selisih '+money(debit-credit)+'.','Telusuri baris jurnal dan dokumen sumber sebelum membuat jurnal koreksi.');
 });
 for(const [no,items] of journalNumbers){
  if(items.length>1)add('PERINGATAN','Nomor Bukti','Nomor '+no,'Nomor bukti digunakan oleh '+items.length+' jurnal dalam periode '+activePeriod+'.','Pastikan pengulangan nomor bukti memang merupakan bagian dari satu transaksi NPTRANS.');
 }
 for(const [no,group] of postedGroups){
  const dates=new Set(group.map(x=>String(x.journal.date||'').slice(0,10)));
  if(group.length>1&&dates.size>1){
   const d=group.reduce((n,x)=>n+x.debit,0),c=group.reduce((n,x)=>n+x.credit,0);
   if(Math.abs(d-c)>.005)add('GAGAL','Keseimbangan Jurnal','Nomor bukti '+no+' · gabungan lintas tanggal','Debit '+money(d)+' dan kredit '+money(c)+'; selisih '+money(d-c)+'.','Telusuri seluruh bagian transaksi dengan nomor bukti yang sama.');
  }else group.forEach(x=>{if(Math.abs(x.debit-x.credit)>.005)add('GAGAL','Keseimbangan Jurnal','Jurnal '+(x.journal.number||no),'Debit '+money(x.debit)+' dan kredit '+money(x.credit)+'; selisih '+money(x.debit-x.credit)+'.','Telusuri baris jurnal dan dokumen sumber sebelum membuat jurnal koreksi.')});
 }
 const openingKeys=new Map();let openingDebit=0,openingCredit=0;
 openings.forEach((o,i)=>{
  const period=String(o.period??''),code=String(o.accountCode??'').trim(),d=Number(o.debit||0),c=Number(o.credit||0),loc='Saldo awal '+(period||'(tanpa periode)')+' / '+(code||'baris '+(i+1));
  if(!code)add('GAGAL','Saldo Awal',loc,'Kode akun kosong.','Pilih kode akun yang benar.');
  else if(!accountCodes.has(code))add('GAGAL','Saldo Awal',loc,'Kode akun '+code+' tidak ditemukan di Master Akun.','Cocokkan saldo awal dengan Master Akun.');
  if(!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0)add('GAGAL','Saldo Awal',loc,'Nilai debit/kredit tidak valid atau negatif.','Periksa nominal saldo awal.');
  if(d>0&&c>0)add('GAGAL','Saldo Awal',loc,'Satu saldo awal berisi debit dan kredit sekaligus.','Pisahkan saldo ke satu sisi yang benar.');
  const key=period+'|'+code;openingKeys.set(key,(openingKeys.get(key)||0)+1);
  if(Number.isFinite(d)&&d>0)openingDebit+=d;if(Number.isFinite(c)&&c>0)openingCredit+=c;
 });
 for(const [key,count] of openingKeys)if(count>1)add('PERINGATAN','Saldo Awal',key,'Terdapat '+count+' baris saldo awal untuk akun dan periode aktif yang sama.','Periksa apakah baris tersebut memang disengaja atau merupakan duplikasi.');
 if(Math.abs(openingDebit-openingCredit)>.005)add('GAGAL','Keseimbangan Saldo Awal',activePeriod,'Total debit '+money(openingDebit)+' tidak sama dengan kredit '+money(openingCredit)+'.','Rekonsiliasi saldo awal berdasarkan neraca saldo pembukaan yang disetujui.');
 const previousPeriodOf=period=>{const [y,m]=period.split('-').map(Number);return m===1?String(y-1)+'-12':String(y)+'-'+String(m-1).padStart(2,'0')};
 const previousPeriod=previousPeriodOf(activePeriod),codes=new Set([...allAccounts.map(a=>String(a.code??'').trim()),...allOpenings.map(o=>String(o.accountCode??'').trim()),...allJournals.flatMap(j=>(Array.isArray(j.lines)?j.lines:[]).map(line=>String(line.code??'').trim()))]);codes.delete('');
 let mismatches=0;
 for(const code of codes){
  let closing=getOpeningBalanceForAccount(previousPeriod,code).net;
  allJournals.filter(j=>isPostedJournal(j)&&String(j.date||'').slice(0,7)===previousPeriod).forEach(j=>(Array.isArray(j.lines)?j.lines:[]).filter(line=>String(line.code??'').trim()===code).forEach(line=>{closing+=Number(line.debit||0)-Number(line.credit||0)}));
  const activeOpening=getOpeningBalanceForAccount(activePeriod,code).net;
  if(Math.abs(closing-activeOpening)>.005){mismatches++;add('PERINGATAN','Rekonsiliasi Lintas Periode',previousPeriod+' → '+activePeriod+' · SANDI '+code,'Saldo akhir '+previousPeriod+' '+money(closing)+' tidak sama dengan saldo awal '+activePeriod+' '+money(activeOpening)+'.','Periksa apakah ada saldo awal manual yang berbeda dari hasil carry-forward. Tidak ada saldo yang diubah otomatis.')}
 }
 if(!mismatches)add('PERINGATAN','Rekonsiliasi Lintas Periode',previousPeriod+' → '+activePeriod,'Saldo akhir periode sebelumnya cocok dengan saldo awal '+activePeriod+' untuk seluruh '+codes.size+' akun yang diperiksa.','Saldo awal otomatis menggunakan saldo akhir bulan sebelumnya; tidak diperlukan input ulang untuk akun yang tidak memiliki penyesuaian manual.');
 const npKeys=new Map();
 npRows.forEach((r,i)=>{
  const key=[r.tanggal,r.nobukti,r.nourut,r.sandi].map(v=>String(v??'').trim().toLowerCase()).join('|');
  npKeys.set(key,(npKeys.get(key)||0)+1);
  if(!String(r.sandi??'').trim())add('PERINGATAN','NPTRANS','Baris '+(i+1),'SANDI kosong.','Periksa record NPTRANS sumber.');
  if(!String(r.nobukti??'').trim())add('PERINGATAN','NPTRANS','Baris '+(i+1),'Nomor bukti kosong.','Periksa record NPTRANS sumber.');
  if(!Number.isFinite(Number(r.jumlah)))add('GAGAL','NPTRANS','Baris '+(i+1),'Nilai JUMLAH bukan angka yang valid.','Periksa nilai pada file sumber.');
 });
 for(const [key,count] of npKeys)if(count>1)add('PERINGATAN','NPTRANS','Kunci '+key,'Kombinasi tanggal, nomor bukti, nomor urut, dan SANDI muncul '+count+' kali dalam periode '+activePeriod+'.','Bandingkan dengan file NPTRANS asli sebelum memutuskan apakah record duplikat.');
 return {issues,checkedAt:new Date(),counts:{accounts:accounts.length,journals:journals.length,openings:openings.length,nptrans:npRows.length,period:activePeriod,periodDateMismatches}};
}
function openValidationLocation(issue){
 const category=String(issue.category||''),location=String(issue.location||'');
 let page='dashboard',focusId='';
 if(category==='Periode'){page='periods';focusId='period-active'}
 else if(category==='Rekonsiliasi Lintas Periode'||category==='Saldo Awal'||category==='Keseimbangan Saldo Awal'){page='opening-balances';focusId='opening-period'}
 else if(category==='Master Akun'){page='accounts';focusId='account-search'}
 else if(category==='Jurnal'||category==='Keseimbangan Jurnal'||category==='Nomor Bukti'){page='journal-list';focusId='journal-search'}
 else if(category==='Periode Kerja'){
  if(location.startsWith('Jurnal ')){page='journal-list';focusId='journal-search'}
  else if(location.startsWith('Nota Debet ')){page='debit-notes';focusId='dn-search'}
  else if(location.startsWith('NPTRANS ')){page='nptrans';focusId='np-search'}
 }
 else if(category==='NPTRANS'){page='nptrans';focusId='np-search'}
 go(page);
 const target=focusId&&$(focusId);if(target){target.focus();if(target.select)target.select()}
 const hint=$('validation-navigation-hint');if(hint)hint.textContent='Lokasi dibuka: '+category+' · '+location+'. Periksa data sumber sebelum melakukan perubahan.';
}
function renderValidation(){
 const result=runDataValidation(),filter=$('validation-filter')?.value||'all',errors=result.issues.filter(x=>x.level==='GAGAL').length,warnings=result.issues.length-errors;
 $('validation-total').textContent=result.issues.length.toLocaleString('id-ID');$('validation-errors').textContent=errors.toLocaleString('id-ID');$('validation-warnings').textContent=warnings.toLocaleString('id-ID');
 const status=$('validation-status');status.textContent=errors?'PERLU PERBAIKAN':warnings?'ADA PERINGATAN':'VALID';status.className=errors?'validation-bad':warnings?'validation-warn':'validation-good';
  $('validation-meta').textContent='Periode kerja aktif '+result.counts.period+' · Diperiksa '+result.checkedAt.toLocaleString('id-ID')+' · '+result.counts.accounts+' akun terkait · '+result.counts.journals+' jurnal · '+result.counts.openings+' saldo awal · '+result.counts.nptrans+' baris NPTRANS.';
 const shown=result.issues.filter(x=>filter==='all'||x.level===filter);
 $('validation-results').innerHTML=shown.length?'<div class="table-wrap"><table class="validation-table"><thead><tr><th>Status</th><th>Kategori</th><th>Lokasi data</th><th>Temuan</th><th>Saran pemeriksaan</th><th>Tindakan</th></tr></thead><tbody>'+shown.map(x=>'<tr><td><span class="validation-badge '+(x.level==='GAGAL'?'bad':'warn')+'">'+x.level+'</span></td><td>'+esc(x.category)+'</td><td>'+esc(x.location)+'</td><td>'+esc(x.detail)+'</td><td>'+esc(x.action)+'</td><td><button class="btn validation-open-location" type="button" data-issue-index="'+result.issues.indexOf(x)+'">Buka Lokasi</button></td></tr>').join('')+'</tbody></table></div>':'<div class="validation-clear"><i data-lucide="check-circle-2"></i><b>'+(result.issues.length?'Tidak ada temuan pada filter ini.':'Tidak ditemukan masalah pada pemeriksaan yang tersedia.')+'</b><span>Pemeriksaan mencakup integritas jurnal, saldo awal, NPTRANS, dan kesesuaian tanggal terhadap Periode Kerja Aktif.</span></div>';
 document.querySelectorAll('.validation-open-location').forEach(button=>button.onclick=()=>openValidationLocation(result.issues[Number(button.dataset.issueIndex)]));
 if(window.lucide?.createIcons)window.lucide.createIcons();
}
$('validation-run').onclick=renderValidation;$('validation-filter').onchange=renderValidation;

function renderAuditLogs(){const q=($('audit-search')?.value||'').trim().toLowerCase(),filter=$('audit-action-filter')?.value||'all',items=(state.auditLogs||[]).filter(x=>(x.summary+' '+x.entity+' '+x.entityId+' '+x.action).toLowerCase().includes(q)&&(filter==='all'||x.action===filter)).sort((x,y)=>String(y.at).localeCompare(String(x.at)));$('audit-count').textContent=items.length.toLocaleString('id-ID')+' aktivitas';$('audit-rows').innerHTML=items.length?items.slice(0,500).map(x=>'<tr><td>'+esc(new Date(x.at).toLocaleString('id-ID'))+'</td><td><b>'+esc(x.action)+'</b></td><td>'+esc(x.entity)+'</td><td>'+esc(x.entityId)+'</td><td>'+esc(x.summary)+'</td><td><details><summary>Lihat perubahan</summary><pre class="audit-json">'+esc(JSON.stringify({sebelum:x.before,sesudah:x.after},null,2))+'</pre></details></td></tr>').join(''):'<tr><td colspan="6" class="empty">Belum ada aktivitas yang tercatat.</td></tr>'}
function exportAuditCsv(){const rows=[['WAKTU','AKSI','MODUL','ID DATA','RINGKASAN','SEBELUM','SESUDAH'],...(state.auditLogs||[]).map(x=>[x.at,x.action,x.entity,x.entityId,x.summary,JSON.stringify(x.before??''),JSON.stringify(x.after??'')])];const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\\r\\n');downloadBlob(new Blob(['\\ufeff'+csv],{type:'text/csv;charset=utf-8'}),'SBP-Audit-Log.csv')}
$('audit-search').oninput=renderAuditLogs;$('audit-action-filter').onchange=renderAuditLogs;$('audit-export').onclick=exportAuditCsv;
$('archive-read-file').onchange=e=>loadArchiveReaderFile(e.target.files?.[0]);$('archive-read-mode').onchange=renderArchiveReader;$('archive-read-search').oninput=renderArchiveReader;$('archive-read-period').onchange=renderArchiveReader;$('archive-read-account').onchange=renderArchiveReader;
$('archive-create').onclick=createFiveYearArchive;$('archive-verify').onclick=verifyFiveYearArchive;
$('backup-connect-folder').onclick=connectBackupFolder;$('backup-reconnect-folder').onclick=reconnectBackupFolder;$('backup-now').onclick=()=>runAutomaticBackup('backup manual');$('backup-download').onclick=()=>{const payload=makeBackupPayload();downloadBlob(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),'SBP-Accounting-V19-backup.json');setMessage('backup-message','Backup JSON berhasil diunduh. Simpan juga salinannya di media lain.','good')};
let pendingBackupRestore=null;
 $('backup-file').onchange=async e=>{const f=e.target.files?.[0];pendingBackupRestore=null;$('backup-import-review').hidden=true;if(!f)return;try{const parsed=JSON.parse(await f.text()),candidate=parsed.state||parsed,backupEntity=parsed.entity;const legacyBackup=!backupEntity?.id&&activeEntity?.id==='ENTITAS_001'&&DB_NAME==='sbp-accounting-v19-development';if(!backupEntity?.id&&!legacyBackup)throw Error('Backup lama tanpa identitas entitas hanya boleh dipulihkan ke database V19 utama.');if(backupEntity?.id&&(!activeEntity?.id||backupEntity.id!==activeEntity.id))throw Error('Backup ini milik entitas '+(backupEntity.name||backupEntity.id)+' ('+backupEntity.id+'), sedangkan entitas aktif adalah '+(activeEntity?.name||'tidak diketahui')+' ('+(activeEntity?.id||'-')+'). Restore dibatalkan; pindah ke entitas yang sesuai.');if(!Array.isArray(candidate.accounts)||!Array.isArray(candidate.journals)||!Array.isArray(candidate.nptrans))throw Error('Struktur backup tidak dikenali atau tidak lengkap.');pendingBackupRestore={fileName:f.name,candidate,entity:backupEntity||{id:activeEntity.id,name:activeEntity.name,legacy:true}};$('backup-import-summary').textContent=(legacyBackup?'Backup lama V19 tanpa identitas entitas · ':'Backup valid · ')+f.name;$('backup-import-detail').textContent='Entitas tujuan: '+activeEntity.name+' · ID: '+activeEntity.id+' · Akun: '+candidate.accounts.length+' · Jurnal: '+candidate.journals.length+' · NPTRANS: '+candidate.nptrans.length+' · Saldo awal: '+(candidate.openingBalances||[]).length+'. '+(legacyBackup?'Format lama: pastikan file memang berasal dari database V19 utama. ':'Restore hanya boleh ke entitas yang sama. ')+'Database aktif akan diganti.';$('backup-import-review').hidden=false;setMessage('backup-message','File berhasil dibaca. Periksa ringkasan dan setujui pemulihan. Database belum berubah.','good')}catch(err){setMessage('backup-message','Validasi backup gagal: '+err.message,'bad');$('backup-file').value=''}};
 $('backup-import-cancel').onclick=()=>{pendingBackupRestore=null;$('backup-import-review').hidden=true;$('backup-file').value='';setMessage('backup-message','Pemulihan dibatalkan. Database aktif tidak berubah.','good')};
 $('backup-import-confirm').onclick=async()=>{const b=pendingBackupRestore;if(!b)return;if(!requireImportPassword('Pemulihan / Import Backup'))return;if(!confirm('PERINGATAN AKHIR: Ganti seluruh database lokal dengan backup '+b.fileName+'?'))return;try{if(!b.entity?.id||b.entity.id!==activeEntity?.id)throw Error('Identitas entitas tidak cocok. Restore dibatalkan.');const safety=makeBackupPayload('pre-restore-safety');const safetyName=backupFileName(new Date(),'SEBELUM-RESTORE');try{if(backupDirectoryHandle&&await directoryPermission(backupDirectoryHandle,false)==='granted')await writeEntityBackup('BACKUP_SEBELUM_TUTUP',safetyName,safety)}catch(safetyError){console.warn('Backup pengaman folder gagal; unduh lokal tetap dibuat',safetyError)}downloadBlob(new Blob([JSON.stringify(safety,null,2)],{type:'application/json'}),safetyName);const candidate=b.candidate,prior=Array.isArray(state.auditLogs)?state.auditLogs:[];state={...emptyState(),...candidate};state.auditLogs=[...new Map([...prior,...(Array.isArray(candidate.auditLogs)?candidate.auditLogs:[])].map(x=>[x.id||JSON.stringify(x),x])).values()].sort((x,y)=>String(y.at).localeCompare(String(x.at)));if(state.npTemplate?.fields)state.npTemplate.fields.forEach(f=>{if(Array.isArray(f.raw))f.raw=new Uint8Array(f.raw)});await persist();pendingBackupRestore=null;$('backup-import-review').hidden=true;$('backup-file').value='';renderDashboard();renderAccounts();renderNptrans();renderJournals();renderOpeningBalances();renderPeriodControl();setMessage('backup-message','Backup '+b.fileName+' berhasil dipulihkan. Database aktif telah diganti.','good');toast('Pemulihan selesai.')}catch(err){setMessage('backup-message','Pemulihan gagal: '+err.message,'bad')}};


async function init(){await loadState();state.journalTemplates=Array.isArray(state.journalTemplates)?state.journalTemplates:[];ensureCompanyProfile();state.auditLogs=Array.isArray(state.auditLogs)?state.auditLogs:[];state.debitNotes=Array.isArray(state.debitNotes)?state.debitNotes:[];state.annualBudgets=Array.isArray(state.annualBudgets)?state.annualBudgets:[];ensurePeriodControl();for(const id of ['ledger-period','report-period','opening-period'])if($(id))$(id).value=state.periodControl.activePeriod;await loadDirectoryHandle();state.accounts=state.accounts.map(a=>({code:String(a.code??'').trim(),name:String(a.name??'')}));syncNptransSandis();auditBaseline=auditClone({accounts:state.accounts,journals:state.journals,nptrans:state.nptrans,openingBalances:state.openingBalances,debitNotes:state.debitNotes,annualBudgets:state.annualBudgets});await persist();resetAccountForm();renderJournalTemplates();resetJournalForm();initAnnualBudget();renderCompanyIdentity();renderDashboard();renderAccounts();initBalanceMapping();renderPeriodControl();resetDebitNoteForm();debitNoteGroupOptions();renderDebitNoteSelectedSources();renderDebitNotes();if(backupDirectoryHandle){const permission=await directoryPermission(backupDirectoryHandle,false);setMessage('backup-message',permission==='granted'?'Folder backup server terhubung. Backup otomatis aktif setiap ada perubahan data.':'Folder backup pernah dihubungkan, tetapi izinnya perlu diaktifkan kembali. Tekan tombol Hubungkan / Aktifkan Ulang.',''+(permission==='granted'?'good':'bad'))}
 const startupNotice=$('startup-backup-notice');if(startupNotice)startupNotice.hidden=false;
 if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(console.warn);setInterval(()=>{if(backupDirectoryHandle&&Date.now()-lastAutoBackupAt>=30*60*1000)runAutomaticBackup('jadwal berkala 30 menit')},60*1000);document.addEventListener('visibilitychange',()=>{if(!document.hidden&&backupDirectoryHandle&&Date.now()-lastAutoBackupAt>=30*60*1000)runAutomaticBackup('aplikasi aktif kembali')})}
/* init ditunda sampai database entitas aktif dipilih. */
/* BUILD V95 — single click handler for budget help */
(()=>{
 const heading=document.querySelector('#page-journal .journal-budget-heading');
 if(!heading)return;
 const title=heading.querySelector('h3');
 if(!title)return;
 const oldHint=heading.querySelector('p');
 if(oldHint)oldHint.hidden=true;
 let button=document.getElementById('journal-budget-help');
 let popover=document.getElementById('journal-budget-help-popover');
 const wrapper=title.closest('.journal-budget-title-wrap')||title.parentElement;
 if(!button){
  button=document.createElement('button');
  button.type='button';button.id='journal-budget-help';button.className='budget-help-button';
  button.setAttribute('aria-label','Keterangan kontrol anggaran');
  button.setAttribute('aria-expanded','false');
  button.setAttribute('aria-controls','journal-budget-help-popover');
  button.textContent='?';
  title.insertAdjacentElement('afterend',button);
 }
 if(!popover){
  popover=document.createElement('div');
  popover.id='journal-budget-help-popover';popover.className='budget-help-popover';
  popover.hidden=true;
  popover.textContent='Anggaran mengikuti tanggal dan SANDI yang dipilih. Nilai transaksi masih berupa simulasi.';
  wrapper.appendChild(popover);
 }
 if(button.dataset.bound==='1')return;
 button.dataset.bound='1';
 const close=()=>{popover.hidden=true;button.setAttribute('aria-expanded','false')};
 button.addEventListener('click',event=>{
  event.stopPropagation();const opening=popover.hidden;
  popover.hidden=!opening;button.setAttribute('aria-expanded',String(opening));
 });
 document.addEventListener('click',event=>{
  if(!popover.hidden&&!popover.contains(event.target)&&!button.contains(event.target))close();
 });
 document.addEventListener('keydown',event=>{if(event.key==='Escape')close()});
})();


/* BUILD V97 — align every help marker directly beside its heading */
(()=>{
 const selectors=[
  '.page .panel-head','.page .section-heading','.page .budget-month-head',
  '.page .budget-hero','.page .import-center-hero','.page .import-center-section-title',
  '.page .accounts-card-title','.page .opening-import-head','.page .validation-hero',
  '.page .debit-note-intro'
 ];
 const closeAll=(except)=>{
  document.querySelectorAll('.sbp-context-help').forEach(pop=>{
   if(pop!==except){
    pop.hidden=true;
    pop.closest('.sbp-title-help-wrap')?.querySelector('.sbp-context-help-button')?.setAttribute('aria-expanded','false');
   }
  });
 };
 document.querySelectorAll(selectors.join(',')).forEach((block,index)=>{
  if(block.dataset.contextHelpReady==='1')return;
  const heading=block.querySelector('h2,h3,h4');
  if(!heading)return;
  const paras=[...block.querySelectorAll('p')].filter(p=>!p.closest('.sbp-context-help'));
  const message=paras.map(p=>p.textContent.trim()).filter(Boolean).join(' ');
  if(!message)return;
  block.dataset.contextHelpReady='1';
  paras.forEach(p=>{p.hidden=true;p.setAttribute('aria-hidden','true')});
  const wrap=document.createElement('span');
  wrap.className='sbp-title-help-wrap';
  heading.parentNode.insertBefore(wrap,heading);
  wrap.appendChild(heading);
  const button=document.createElement('button');
  button.type='button';button.className='budget-help-button sbp-context-help-button';
  button.setAttribute('aria-label','Lihat keterangan bagian');
  button.setAttribute('aria-expanded','false');
  const pop=document.createElement('span');
  pop.className='budget-help-popover sbp-context-help';pop.hidden=true;
  pop.textContent=message;
  const id='sbp-context-help-'+index;
  pop.id=id;button.setAttribute('aria-controls',id);button.textContent='?';
  wrap.appendChild(button);
  wrap.appendChild(pop);
  button.addEventListener('click',event=>{
   event.stopPropagation();
   const opening=pop.hidden;closeAll(pop);pop.hidden=!opening;
   button.setAttribute('aria-expanded',String(opening));
  });
  document.addEventListener('click',event=>{
   if(!pop.hidden&&!pop.contains(event.target)&&!button.contains(event.target)){
    pop.hidden=true;button.setAttribute('aria-expanded','false');
   }
  });
  document.addEventListener('keydown',event=>{
   if(event.key==='Escape'){pop.hidden=true;button.setAttribute('aria-expanded','false')}
  });
 });
})();


/* BUILD V103 — detailed beginner-friendly module learning guides */
(()=>{
 const modal=$('startup-backup-notice');
 if(!modal)return;
 const close=()=>{modal.hidden=true};
 $('startup-continue')?.addEventListener('click',close);
 $('startup-go-backup')?.addEventListener('click',()=>{
  close();go('backup');
  $('backup-connect-folder')?.focus();
 });
 modal.addEventListener('click',event=>{if(event.target===modal)close()});
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!modal.hidden)close();
 });
 if(window.lucide?.createIcons)window.lucide.createIcons();
})();


/* V19 FINAL — Multi-entity workspace. Database V19 lama dipertahankan sebagai entitas utama. */
const ENTITY_REGISTRY_DB='sbp-accounting-v19-development-entities', ENTITY_STORE='entities', ENTITY_META_STORE='meta';
let activeEntity=null;
function entityRegistryOpen(){return new Promise((resolve,reject)=>{const q=indexedDB.open(ENTITY_REGISTRY_DB,1);q.onupgradeneeded=()=>{const d=q.result;if(!d.objectStoreNames.contains(ENTITY_STORE))d.createObjectStore(ENTITY_STORE,{keyPath:'id'});if(!d.objectStoreNames.contains(ENTITY_META_STORE))d.createObjectStore(ENTITY_META_STORE)};q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)})}
async function entityRegistryAll(){const d=await entityRegistryOpen();const a=await new Promise((resolve,reject)=>{const t=d.transaction(ENTITY_STORE,'readonly'),q=t.objectStore(ENTITY_STORE).getAll();q.onsuccess=()=>resolve(q.result||[]);q.onerror=()=>reject(q.error)});d.close();return a}
async function entityRegistryGetMeta(k){const d=await entityRegistryOpen();const v=await new Promise((resolve,reject)=>{const q=d.transaction(ENTITY_META_STORE,'readonly').objectStore(ENTITY_META_STORE).get(k);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});d.close();return v}
async function entityRegistryWrite(e){const d=await entityRegistryOpen();await new Promise((resolve,reject)=>{const t=d.transaction(ENTITY_STORE,'readwrite');t.objectStore(ENTITY_STORE).put(e);t.oncomplete=resolve;t.onerror=()=>reject(t.error)});d.close()}
async function entityRegistrySetMeta(k,v){const d=await entityRegistryOpen();await new Promise((resolve,reject)=>{const t=d.transaction(ENTITY_META_STORE,'readwrite');t.objectStore(ENTITY_META_STORE).put(v,k);t.oncomplete=resolve;t.onerror=()=>reject(t.error)});d.close()}
function entitySafeId(){return 'ENTITAS_'+String(Date.now()).slice(-8)+'_'+Math.random().toString(36).slice(2,6).toUpperCase()}
function entityEscape(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function entityDbHasData(n){return new Promise(resolve=>{const q=indexedDB.open(n,1);q.onupgradeneeded=()=>{if(!q.result.objectStoreNames.contains(STORE))q.result.createObjectStore(STORE)};q.onsuccess=()=>{const d=q.result;if(!d.objectStoreNames.contains(STORE)){d.close();resolve(false);return}const g=d.transaction(STORE,'readonly').objectStore(STORE).get(STATE_KEY);g.onsuccess=()=>{const yes=!!g.result;d.close();resolve(yes)};g.onerror=()=>{d.close();resolve(false)}};q.onerror=()=>resolve(false)})}
function entityUiEnsure(){if(document.getElementById('v19-entity-layer'))return;const st=document.createElement('style');st.id='v19-entity-style';st.textContent='#v19-entity-layer{position:fixed;inset:0;z-index:100000;background:rgba(9,25,18,.68);backdrop-filter:blur(9px);display:grid;place-items:center;padding:18px;font-family:inherit}#v19-entity-layer[hidden]{display:none}#v19-entity-card{width:min(760px,100%);max-height:88vh;overflow:auto;background:#fff;border-radius:22px;padding:26px;box-shadow:0 25px 90px #0005;color:#183329}#v19-entity-card h2{margin:0 0 6px;font-size:24px}#v19-entity-card .entity-sub{color:#718278;margin:0 0 20px}.v19-entity-list{display:grid;gap:10px}.v19-entity-row{display:flex;align-items:center;gap:12px;border:1px solid #dce8e0;border-radius:14px;padding:13px}.v19-entity-row .entity-info{flex:1;min-width:0}.v19-entity-row strong{display:block}.v19-entity-row small{color:#718278;display:block;margin-top:3px}.v19-entity-row button,.v19-entity-actions button{border:1px solid #cbd9d0;border-radius:10px;padding:9px 12px;background:#fff;color:#183329;cursor:pointer;font-weight:600}.v19-entity-row button.primary,.v19-entity-actions button.primary{background:#116b49;color:#fff;border-color:#116b49}.v19-entity-actions{display:flex;gap:9px;flex-wrap:wrap;margin-top:18px}.v19-entity-row .entity-edit{font-size:12px}.v19-entity-form{display:grid;gap:12px;margin-top:18px;padding:16px;border-radius:14px;background:#f3f7f4}.v19-entity-form label{display:grid;gap:6px;font-size:13px;font-weight:600}.v19-entity-form input,.v19-entity-form textarea{width:100%;box-sizing:border-box;padding:11px;border:1px solid #cbd9d0;border-radius:9px;font:inherit}.v19-entity-badge{font-size:11px;color:#116b49;background:#eaf5ee;border-radius:20px;padding:5px 8px;white-space:nowrap}@media(max-width:560px){#v19-entity-card{padding:18px}.v19-entity-row{flex-wrap:wrap}.v19-entity-row .entity-info{flex-basis:calc(100% - 50px)}.v19-entity-row button{flex:1}}';document.head.appendChild(st);
const layer=document.createElement('div');layer.id='v19-entity-layer';layer.hidden=true;layer.innerHTML='<section id="v19-entity-card" role="dialog" aria-modal="true" aria-labelledby="v19-entity-title"><h2 id="v19-entity-title">Pilih Pembukuan</h2><p class="entity-sub">Setiap pembukuan memiliki database sendiri. Data antar-entitas tidak bercampur.</p><div id="v19-entity-list" class="v19-entity-list"></div><div id="v19-entity-form-host"></div><div class="v19-entity-actions"><button class="primary" id="v19-entity-add">＋ Tambah Pembukuan</button><button id="v19-entity-close">Tutup</button></div><p style="font-size:11px;color:#87948d;margin:16px 0 0">Data setiap entitas disimpan pada database terpisah · V19 lama tetap dipertahankan</p></section>';document.body.appendChild(layer);document.getElementById('v19-entity-add').onclick=()=>entityForm();document.getElementById('v19-entity-close').onclick=()=>{if(activeEntity)layer.hidden=true}}
function entityForm(e){const h=document.getElementById('v19-entity-form-host');h.innerHTML='<div class="v19-entity-form"><label>Nama pembukuan<input id="v19-entity-name" maxlength="80" value="'+entityEscape(e?.name||'')+'" placeholder="Contoh: PT SBP – PKS"></label><label>Nama perusahaan / unit<input id="v19-entity-company" maxlength="100" value="'+entityEscape(e?.companyName||'')+'" placeholder="Nama perusahaan atau unit"></label><label>Keterangan<textarea id="v19-entity-description" rows="2" maxlength="240" placeholder="Keterangan entitas">'+entityEscape(e?.description||'')+'</textarea></label><div class="v19-entity-actions"><button class="primary" id="v19-entity-save">Simpan</button><button id="v19-entity-cancel">Batal</button></div></div>';document.getElementById('v19-entity-cancel').onclick=()=>h.innerHTML='';document.getElementById('v19-entity-save').onclick=async()=>{const name=document.getElementById('v19-entity-name').value.trim();if(!name)return alert('Nama pembukuan wajib diisi.');const companyName=document.getElementById('v19-entity-company').value.trim(),description=document.getElementById('v19-entity-description').value.trim();if(e)await entityRegistryWrite({...e,name,companyName,description,updatedAt:new Date().toISOString()});else{const id=entitySafeId();await entityRegistryWrite({id,name,companyName,description,dbName:'sbp-accounting-v19-development-'+id.toLowerCase(),active:true,createdAt:new Date().toISOString()})}h.innerHTML='';await entityRenderList()}}
async function entityRenderList(){const rows=(await entityRegistryAll()).filter(e=>e.active!==false),host=document.getElementById('v19-entity-list');if(!rows.length){host.innerHTML='<p>Belum ada pembukuan.</p>';return}host.innerHTML=rows.map(e=>'<div class="v19-entity-row"><div class="entity-info"><strong>'+entityEscape(e.name)+'</strong><small>'+entityEscape(e.companyName||e.description||'Pembukuan terpisah')+'</small><small>Database: '+entityEscape(e.id)+'</small></div>'+(activeEntity?.id===e.id?'<span class="v19-entity-badge">Aktif</span>':'')+'<button class="primary" data-entity-open="'+entityEscape(e.id)+'">Buka</button><button class="entity-edit" data-entity-edit="'+entityEscape(e.id)+'">Edit</button><button class="entity-edit" data-entity-archive="'+entityEscape(e.id)+'">Arsip</button></div>').join('');host.querySelectorAll('[data-entity-open]').forEach(b=>b.onclick=async()=>{const e=rows.find(x=>x.id===b.dataset.entityOpen);if(!e)return;await entityRegistrySetMeta('selectedEntityId',e.id);if(activeEntity?.id===e.id){document.getElementById('v19-entity-layer').hidden=true;return}DB_NAME=e.dbName;location.reload()});host.querySelectorAll('[data-entity-edit]').forEach(b=>b.onclick=()=>entityForm(rows.find(x=>x.id===b.dataset.entityEdit)));host.querySelectorAll('[data-entity-archive]').forEach(b=>b.onclick=async()=>{const e=rows.find(x=>x.id===b.dataset.entityArchive);if(!e||!confirm('Arsipkan pembukuan '+e.name+'? Data dan database tidak dihapus.'))return;await entityRegistryWrite({...e,active:false,archivedAt:new Date().toISOString()});if(activeEntity?.id===e.id){activeEntity=null;await entityRegistrySetMeta('selectedEntityId',null);location.reload();return}await entityRenderList()})}
async function startEntityWorkspace(){entityUiEnsure();let rows=await entityRegistryAll();if(!rows.length){const first={id:'ENTITAS_001',name:'Pembukuan Utama',companyName:'',description:'Database V19 lama; data lama dipertahankan. Ubah nama sesuai unit pembukuan.',dbName:'sbp-accounting-v19-development',active:true,createdAt:new Date().toISOString()};await entityRegistryWrite(first);rows=[first]}const selected=await entityRegistryGetMeta('selectedEntityId'),chosen=rows.find(e=>e.id===selected&&e.active!==false)||rows.find(e=>e.active!==false);if(!chosen){document.getElementById('v19-entity-layer').hidden=false;await entityRenderList();return}activeEntity=chosen;DB_NAME=chosen.dbName;await entityRegistrySetMeta('selectedEntityId',chosen.id);const top=document.querySelector('.topbar .page-brand')||document.querySelector('.topbar');if(top&&!document.getElementById('v19-entity-switch')){const b=document.createElement('button');b.id='v19-entity-switch';b.type='button';b.style.cssText='margin:6px 0;padding:8px 12px;border:1px solid #cbd9d0;border-radius:9px;background:#fff;color:#116b49;font-weight:700;cursor:pointer';b.onclick=async()=>{document.getElementById('v19-entity-layer').hidden=false;await entityRenderList()};top.appendChild(b)}const sw=document.getElementById('v19-entity-switch');if(sw)sw.textContent='▣ '+chosen.name;await init();const backupEntityName=document.getElementById('backup-active-entity'),backupEntityId=document.getElementById('backup-active-entity-id');if(backupEntityName)backupEntityName.textContent=chosen.name;if(backupEntityId)backupEntityId.textContent='ID: '+chosen.id+' · Database: '+chosen.dbName;document.getElementById('v19-entity-layer').hidden=false;await entityRenderList()}

startEntityWorkspace().catch(error=>{console.error(error);alert('Gagal membuka Pengaturan Entitas: '+error.message)});
