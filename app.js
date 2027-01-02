/* Stride Clinic — Firebase edition */
"use strict";
/* ---------- constants ---------- */
const SOURCES=["إعلان فيسبوك","إعلان إنستجرام","تيك توك","جوجل / خرائط جوجل","ترشيح من مريض","ترشيح من دكتور","شاف المركز من الشارع","قريب أو صديق","أخرى"];
const AD_SOURCES=["إعلان فيسبوك","إعلان إنستجرام","تيك توك","جوجل / خرائط جوجل"];
const EXP_CATS=["استرداد مبلغ","إيجار","كهرباء ومياه وغاز","أدوات ومستلزمات","صيانة","إعلانات وتسويق","إنترنت وتليفون","نظافة وضيافة","مواصلات","أخرى"];
const METHODS={cash:"كاش",instapay:"InstaPay",visa:"فيزا",transfer:"تحويل / شيك",xfer:"نقل من حساب عيان"};
const mKey=m=>m==="instapay"?"insta":m==="visa"?"visa":"cash"; // which total a payment method belongs to; only "cash" is in the drawer
const noCash=p=>p.kind==="discount"||p.kind==="xfer"; // not money that came into the clinic (a discount, or money moved from another patient's account)
const ROLE_NAMES={doctor:"دكتور",secretary:"استقبال",owner:"صاحب المركز"};
let CFG=window.STRIDE_FIREBASE_CONFIG||{};
const DOMAIN="users.stride-clinic.app";
const USER_RE=/^[a-z0-9._\-]{3,30}$/;
const LOG_KEEP_DAYS=60,LOG_LIVE_DAYS=14;
const APP_VERSION="2 يناير · 254"; // keep version.json the same: phones compare it to show «حدّث دلوقتي»
/* ---------- state ---------- */
const S={db:null,auth:null,uid:null,profile:null,role:null,mySid:null,settingUp:false,setupDone:null,
  staff:{},types:[],prices:{},pdir:{},patients:{},log:{},config:null,users:{},usernames:{},myUsername:"",
  live:{visits:{},payments:{},att:{},exp:{},appts:{}},old:{visits:{},payments:{},att:{},exp:{},appts:{}},loadedMonths:{},appts:{},
  visits:{},payments:{},att:{},expenses:{},
  tab:null,ui:{date:today(),month:today().slice(0,7),q:"",attDate:today(),srcAll:false},
  roleSubs:[]};
/* ---------- utils ---------- */
/* the clinic's day: work runs noon → midnight, so anything done before 5 in the morning belongs to the day before (a session or payment entered at 12:30 at night counts for that night) */
function today(){const d=new Date();if(d.getHours()<5)d.setDate(d.getDate()-1);return d.toLocaleDateString("en-CA")}
function calToday(){return new Date().toLocaleDateString("en-CA")}
function nowHM(){return new Date().toTimeString().slice(0,5)}
function addDays(d,n){const x=new Date(d+"T12:00:00");x.setDate(x.getDate()+n);return x.toLocaleDateString("en-CA")}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function nd(s){return String(s??"").replace(/[٠-٩]/g,d=>"٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[۰-۹]/g,d=>"۰۱۲۳۴۵۶۷۸۹".indexOf(d))}
function num(v){const n=Number(nd(v).replace(/[^\d.\-]/g,""));return isFinite(n)?n:0}
function money(n){return Math.round(n||0).toLocaleString("en-US")+" ج"}
function dayLabel(d){try{return new Date(d+"T12:00:00").toLocaleDateString("ar-EG-u-nu-latn",{weekday:"long",day:"numeric",month:"long"})}catch(e){return d}}
function monthLabel(m){try{return new Date(m+"-15T12:00:00").toLocaleDateString("ar-EG-u-nu-latn",{month:"long",year:"numeric"})}catch(e){return m}}
function prevMonth(m,n=1){const [y,mo]=m.split("-").map(Number);const d=new Date(y,mo-1-n,15);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")}
function mins(t){if(!t)return null;const [h,m]=nd(t).split(":").map(Number);return isFinite(h)?h*60+(m||0):null}
function hm(m){m=Math.round(m||0);const h=Math.floor(m/60),r=m%60;return h?(h+" س"+(r?" "+r+" د":"")):r+" د"}
function staffName(sid){return sid==="owner"?"د. محي":(S.staff[sid]?.name||(S.ext?.list||[]).find(x=>x.id===sid)?.name||"—")}
function isAdmin(){return S.role==="owner"||S.role==="secretary"}
function ls(k,v){try{if(v===undefined)return localStorage.getItem(k);if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v)}catch(e){return null}}
function toast(msg,ms){const t=document.createElement("div");t.className="toast";t.textContent=msg;document.body.appendChild(t);setTimeout(()=>t.remove(),ms||2800)}
function pLabel(p){return p.phone?`${p.name} — ${p.phone}`:p.name}
function patientsSorted(){return Object.values(S.patients).sort((a,b)=>(a.name||"").localeCompare(b.name||"","ar"))}
function doctors(){return Object.values(S.staff).filter(s=>s.role==="doctor"&&s.active!==false).sort((a,b)=>(a.order||0)-(b.order||0))}
function activeStaff(){return Object.values(S.staff).filter(s=>s.active!==false&&!s.me).sort((a,b)=>(a.order||0)-(b.order||0))} // staff with salary & attendance
function meDoc(){return Object.values(S.staff).find(s=>s.me&&s.role==="doctor"&&s.active!==false)} // د. محي's own doctor account
function typeName(id){return S.types.find(t=>t.id===id)?.name||"—"}
function packOf(pid,kid){return kid?(S.patients[pid]?.packs||[]).find(k=>k.id===kid):null}
function dayMoney(test){ // cash / InstaPay collected from visits + payments whose date passes test
  const o={cash:0,insta:0,visa:0};const add=(method,x)=>{if(x)o[mKey(method)]+=x};
  for(const v of Object.values(S.visits))if(test(v.date||""))add(v.method,v.paid||0);
  for(const p of Object.values(S.payments))if(!noCash(p)&&test(p.date||""))add(p.method,p.amount||0);
  o.clinic=o.cash+o.insta+o.visa;return o}
function normUser(u){return nd(u||"").trim().toLowerCase()}
function randPw(){const a=new Uint32Array(1);crypto.getRandomValues(a);return String(100000+a[0]%900000)}
function randId(){const a=new Uint8Array(6);crypto.getRandomValues(a);return [...a].map(b=>b.toString(16).padStart(2,"0")).join("")}
function fmtTs(t){try{const d=t&&t.toDate?t.toDate():new Date(t);return isNaN(d)?"":d.toTimeString().slice(0,5)}catch(e){return ""}}
const inc=n=>firebase.firestore.FieldValue.increment(n);
const winMonth=()=>prevMonth(today().slice(0,7));          // live window = this month + last month
const winStart=()=>winMonth()+"-01";
/* ---------- speed on slow networks ---------- */
// Firestore applies a write to the local copy right away; only the server's confirmation is slow on 3G.
// So actions wait at most a moment for it, then carry on; a later failure still shows a message.
// A queued Firestore write only fails when the server refuses it (a weak network just delays it), so say why.
const W_WHAT={visits:"جلسة",appts:"حجز",payments:"دفعة",patients:"ملف عيان",pdir:"ملف عيان",packs:"باكدج",expenses:"مصروف",staff:"موظف",calls:"مكالمة",batch:"تعديل"};
function wErrMsg(where,e){const c=(e&&e.code)||"",w=W_WHAT[where]||("تعديل في "+where);
  if(c==="permission-denied")return `${w} اترفض: مش مسموح ليك بيه`;
  if(c==="resource-exhausted")return `${w} متسجلش: الاستخدام المجاني بتاع Firebase النهارده خلص. هيرجع يشتغل بكره`;
  if(c==="not-found")return `${w} متسجلش: الحاجة دي اتمسحت من جهاز تاني`;
  if(c==="invalid-argument"||c==="failed-precondition")return `${w} متسجلش: فيه بيانات غلط (${c}). ابعت صورة الرسالة دي`;
  return `${w} متسجلش على السيرفر (${c||"خطأ"}). جرب تاني، ولو اتكررت ابعت صورة الرسالة`}
function wErr(where,e){try{const L=JSON.parse(localStorage.getItem("wErrs")||"[]");L.unshift({t:new Date().toISOString(),where,code:(e&&e.code)||"",msg:String((e&&e.message)||e).slice(0,200)});localStorage.setItem("wErrs",JSON.stringify(L.slice(0,20)))}catch(_){}}
function fastWrites(){
  const FS=firebase.firestore;const wrap=(P,name)=>{if(!P||!P[name]||P[name].__fast)return;const orig=P[name];
    P[name]=function(...a){if(this&&typeof this.path==="string"&&this.path.startsWith("audit/"))return orig.apply(this,a);const p=orig.apply(this,a);let late=false;
      const where=this&&typeof this.path==="string"?this.path.split("/")[0]:"batch";
      p.catch(e=>{console.warn(where,e);wErr(where,e);if(late)toast(wErrMsg(where,e),7000)});
      return Promise.race([p,new Promise(r=>setTimeout(()=>{late=true;r()},400))])};P[name].__fast=true};
  wrap(FS.DocumentReference&&FS.DocumentReference.prototype,"set");wrap(FS.DocumentReference&&FS.DocumentReference.prototype,"update");
  wrap(FS.DocumentReference&&FS.DocumentReference.prototype,"delete");wrap(FS.WriteBatch&&FS.WriteBatch.prototype,"commit");
  wrap(FS.CollectionReference&&FS.CollectionReference.prototype,"add");
}
function getFast(q,ms=1500){ // server copy if it comes quickly, otherwise what the phone already has
  return Promise.race([q.get(),new Promise(r=>setTimeout(r,ms)).then(()=>q.get({source:"cache"}).catch(()=>q.get()))])}
/* ---------- rendering scheduler ---------- */
let rq=false,needRender=false;
function editingMain(){const a=document.activeElement;return a&&a.closest&&a.closest("#main")&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)}
let PDOWN=0;const pUp=()=>setTimeout(()=>{PDOWN=0},90);
document.addEventListener("pointerdown",()=>{PDOWN=Date.now()},true);["pointerup","pointercancel"].forEach(k=>document.addEventListener(k,pUp,true));
function tapBusy(){return (PDOWN&&Date.now()-PDOWN<2500)||!!document.querySelector("#main [data-armed],#lpMenu")} // a finger is down, or a button is waiting for its second «sure?» tap
function sched(){if(rq)return;if(tapBusy()){rq=true;setTimeout(()=>{rq=false;sched()},250);return}rq=true;requestAnimationFrame(()=>{rq=false;if(editingMain()){needRender=true;return}render()})}
document.addEventListener("focusout",()=>setTimeout(()=>{if(needRender&&!editingMain()){needRender=false;render()}},60));
/* ---------- boot & auth ---------- */
function showFatal(t,s){document.getElementById("main").innerHTML=`<div class="empty"><b>${esc(t)}</b>${esc(s)}</div>`}
function loadScript(src){return new Promise((ok,no)=>{const x=document.createElement("script");x.src=src+(src.includes("?")?"&":"?")+"r="+Date.now();x.onload=ok;x.onerror=no;document.head.appendChild(x)})}
let bootTry=0;
function bootRetry(){ // a file didn't arrive (weak net when the app opened): fetch it again by itself instead of showing an error
  bootTry++;if(bootTry>4)return showFatal("النت ضعيف ومش قادر يفتح","اتأكد إن النت شغال، وبعدين اقفل الأبلكيشن وافتحه تاني.");
  document.getElementById("main").innerHTML=`<div class="empty"><b>بيفتح…</b>النت بطيء شوية، بيحاول تاني.</div>`;
  setTimeout(async()=>{try{const fb="https://www.gstatic.com/firebasejs/10.12.2/firebase-";if(!window.firebase)await loadScript(fb+"app-compat.js");if(!firebase.auth)await loadScript(fb+"auth-compat.js");if(!firebase.firestore)await loadScript(fb+"firestore-compat.js");if(!window.STRIDE_FIREBASE_CONFIG)await loadScript("config.js")}catch(e){}CFG=window.STRIDE_FIREBASE_CONFIG||{};boot()},1200*bootTry)}
function boot(){
  if(!window.firebase||!firebase.auth||!firebase.firestore)return bootRetry();
  if(!CFG.apiKey||/PASTE/.test(CFG.apiKey))return bootRetry();
  firebase.initializeApp(CFG);S.auth=firebase.auth();S.db=firebase.firestore();
  S.db.enablePersistence({synchronizeTabs:true}).catch(()=>{});fastWrites();
  S.auth.onAuthStateChanged(onAuth);
}
let profUnsub=null;
async function onAuth(u){
  if(profUnsub){profUnsub();profUnsub=null}
  clearSubs();
  if(!u){Object.assign(S,{uid:null,profile:null,role:null,mySid:null,tab:null});await checkSetup();closeSheet();render();return}
  S.uid=u.uid;
  profUnsub=S.db.doc("users/"+u.uid).onSnapshot(d=>{
    const p=d.exists?d.data():null;S.profile=p;
    if(!p||p.active!==true){if(S.settingUp)return;S.role="none";clearSubs();render();return}
    const pm=p.role==="doctor"?{appts:!!(p.seeAll||p.perms?.appts),files:!!p.perms?.files,notes:!!p.perms?.notes,edits:!!(p.seeAll||p.perms?.edits),msgs:!!p.perms?.msgs,senior:!!p.perms?.senior}:{},changed=p.role!==S.role||p.staffId!==S.mySid||JSON.stringify(pm)!==JSON.stringify(S.perms||{});
    S.role=p.role;S.mySid=p.staffId;S.perms=pm;S.seeAll=!!(pm.appts||pm.files||pm.notes);
    if(changed){setupRoleSubs();S.tab=restoredTab()||defaultTab();setTimeout(pushRefresh,4000)}
    if(p.mustChange&&!document.querySelector(".sheet"))setTimeout(()=>sheetAccount(true),150);
    sched();
  },e=>{console.warn(e);S.role="none";render()});
}
async function checkSetup(){if(S.setupDone)return;try{const d=await S.db.doc("meta/setup").get();S.setupDone=d.exists}catch(e){S.setupDone=true}}
function clearSubs(){S.roleSubs.forEach(u=>{try{u()}catch(e){}});S.roleSubs=[];if(backfillUnsub){backfillUnsub();backfillUnsub=null}
  Object.assign(S,{staff:{},types:[],prices:{},pdir:{},patients:{},log:{},config:null,users:{},usernames:{},myUsername:"",loadedMonths:{},
    live:{visits:{},payments:{},att:{},exp:{},appts:{}},old:{visits:{},payments:{},att:{},exp:{},appts:{}}});merge()}
function rowOf(d){const x={id:d.id,...d.data({serverTimestamps:"estimate"})};if(x.inAt)x.in=fmtTs(x.inAt);if(x.outAt){x.out=fmtTs(x.outAt);if(x.date&&x.staffId){try{const od=(x.outAt.toDate?x.outAt.toDate():new Date(x.outAt)).toLocaleDateString("en-CA");if(od!==x.date){x.outBad=true;x.outDay=od}}catch(e){}}}if(x.arrivedAt)x.arrived=fmtTs(x.arrivedAt);if(x.startAt)x.start=fmtTs(x.startAt);if(x.endAt)x.end=fmtTs(x.endAt);if(x.arrivedT)x.arrived=x.arrivedT;if(x.startT)x.start=x.startT;if(x.endT)x.end=x.endT;return x}
function toObj(snap){const o={};snap.docs.forEach(d=>o[d.id]=rowOf(d));return o}
function sub(q,set){return q.onSnapshot(snap=>{set(toObj(snap));sched()},e=>console.warn("sub",e))}
function subDoc(path,set){return S.db.doc(path).onSnapshot(d=>{set(d.exists?d.data():null);sched()},e=>console.warn(path,e))}
function merge(){S.visits={...S.old.visits,...S.live.visits};S.payments={...S.old.payments,...S.live.payments};S.att={...S.old.att,...(S.live.attAll||{}),...S.live.att};S.expenses={...S.old.exp,...S.live.exp};S.appts={...S.old.appts,...S.live.appts};freshNames()}
/* bookings, sessions and payments keep a copy of the name they were made with; show the file's current name (a renamed patient was still shown by his old name) */
function freshNames(){const cur=id=>id&&(S.patients[id]?.name||S.pdir[id]?.name);
  for(const m of [S.appts,S.visits,S.payments])for(const x of Object.values(m)){const n=cur(x.patientId);if(n&&x.patientName!==n)x.patientName=n}}
function setLive(k){return o=>{S.live[k]=o;merge()}}
/* the owner's app copies schedules and days off (no salaries, no reasons) to pub/hours: Reham's phone can't read priv/config, and it used to publish the website's free hours from guessed schedules */
const PUB_HK=["hours","hoursBase","shifts","workDays","starts","docStart","secStart"];let PUBH_T=null;
function pubHoursData(){const c=S.config||{},o={};for(const k of PUB_HK)if(c[k]!==undefined)o[k]=c[k];o.off=(S.leaves||[]).filter(l=>l.date>=today()).map(l=>l.sid+"|"+l.date).sort();return o}
const stable=x=>JSON.stringify(x,(k,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(q=>[q,v[q]])):v);
function pubHoursSoon(){if(S.role!=="owner")return;clearTimeout(PUBH_T);PUBH_T=setTimeout(async()=>{if(S.role!=="owner"||!S.config||S.leaves===undefined||S.pubHours===undefined)return;
  const o=pubHoursData();if(stable(o)===stable(S.pubHours))return;try{await S.db.doc("pub/hours").set(o);bookPublishSoon()}catch(e){console.warn("pub hours",e)}},1500)}
function setupRoleSubs(){
  clearSubs();S.subsAt=Date.now();const r=S.roleSubs,db=S.db,c=n=>db.collection(n);
  if(S.role!=="owner")r.push(subDoc("pub/hours",d=>{S.pubHours=d;bookPublishSoon()}));
  r.push(sub(c("staff"),o=>S.staff=o));
  r.push(subDoc("pub/types",d=>S.types=d?.list||[]));
  r.push(subDoc("pub/hep",d=>S.hepLib=d||{}));
  r.push(subDoc("pub/geo",d=>S.geo=d||null));
  r.push(subDoc("pub/notify",d=>S.notify=d||null));r.push(subDoc("pub/seniors",d=>S.seniors=(d?.ids)||[]));
  r.push(subDoc("pub/lock",d=>S.lock=d||{}));
  r.push(subDoc("pub/backfill",d=>{S.backfill=d||null;syncBackfillSub()}));
  r.push(sub(c("pdir"),o=>{S.pdir=o;freshNames()}));
  r.push(c("usernames").where("uid","==",S.uid).onSnapshot(s=>{S.myUsername=s.docs[0]?.id||"";sched()},()=>{}));
  if(isAdmin()){
    { // fewer reads: entries of the last LOG_LIVE_DAYS, plus every one still waiting review (reviewed ones are already saved as visits)
      let A={},P={};const put=()=>{S.log={...A,...P};pruneLog()};const from=addDays(today(),-LOG_LIVE_DAYS);
      r.push(sub(c("log").where("date",">=",from),o=>{A=o;put()}));r.push(sub(c("log").where("status","==","pending"),o=>{P=o;put()})); }
    r.push(sub(c("appts").where("date",">=",winStart()),o=>{S.live.appts=o;merge();pruneAppts();bookPublishSoon()}));
    r.push(sub(c("bookreq"),o=>{S.bookreq=o;bookReqNotify(o)}));
    if(S.role==="owner")r.push(sub(c("att").where("date",">=",winStart()),setLive("att")));
    else r.push(sub(c("att").where("staffId","==",S.mySid),setLive("att"))); // Reham sees her own attendance only
    r.push(sub(c("visits").where("date",">=",winStart()),setLive("visits")));
    r.push(sub(c("payments").where("date",">=",winStart()),setLive("payments")));
    r.push(sub(c("exp").where("date",">=",winStart()),setLive("exp")));
    r.push(subDoc("cfg/rules",d=>{S.rules=d||{}}));if(S.role==="owner"){r.push(sub(c("plans").where("pendN",">",0),o=>{S.pendPlans=o}));r.push(sub(c("plans").where("closeN",">",0),o=>{S.closePlans=o}))}r.push(subDoc("cfg/prices",d=>{S.prices={};S.packTypes=d?.packs||[];S.single=d?.single||{};S.parts=d?.parts||{}}));
    r.push(subDoc("cfg/ext",d=>{S.ext=d||{}}));
    r.push(subDoc("cfg/drawer",d=>{S.drawer=d?.days||{}}));
    r.push(sub(c("cfg"),o=>{S.translit=o.translit?.m||{};S.bookHours=o.bookHours?.days||{};S.bookCfg=o.book||{};const cl={};for(const [k,v] of Object.entries(o))if(k.startsWith("call_"))cl[k]={...v,id:k};S.calls=cl;S.payerList=o.payers?.list||[];const acct={};for(const [k,v] of Object.entries(o))if(k.startsWith("payer_"))acct[k.slice(6)]=v;S.payerAcct=acct}));
    r.push(sub(c("patients"),o=>{S.patients=o;freshNames()}));
    r.push(sub(c("users"),o=>S.users=o));
    r.push(c("usernames").onSnapshot(s=>{const m={};s.docs.forEach(d=>m[d.data().uid]=d.id);S.usernames=m;sched()},()=>{}));
  }else{
    r.push(sub(c("log").where("doctorSid","==",S.mySid),o=>S.log=o));
    r.push(sub(c("appts").where("doctors","array-contains",S.mySid),setLive("appts")));
    r.push(sub(c("att").where("staffId","==",S.mySid),setLive("att")));
    if(S.seeAll){S.seeErr=false;const bad=e=>{console.warn("seeAll",e);S.seeErr=true;sched()};
      r.push(c("appts").where("date",">=",winStart()).onSnapshot(q=>{S.allAppts=toObj(q);sched()},bad));
      if(S.perms.files)r.push(sub(c("pdir"),o=>{S.pdir=o;freshNames()}));
      if(S.perms.edits)r.push(c("audit").where("whoRole","==","doctor").onSnapshot(q=>{const o=toObj(q),cut=Date.now()-90*864e5;for(const k in o)if((o[k].t||0)<cut)delete o[k];S.dAudit=o;sched()},bad))}
    else if(S.perms?.edits){S.seeErr=false;r.push(c("audit").where("whoRole","==","doctor").onSnapshot(q=>{const o=toObj(q),cut=Date.now()-90*864e5;for(const k in o)if((o[k].t||0)<cut)delete o[k];S.dAudit=o;sched()},e=>{console.warn(e);S.seeErr=true;sched()}))}
  }
  r.push(S.db.doc("push/"+S.mySid).onSnapshot(d=>{S.pushMine=d.exists?d.data():null},()=>{}));
  if(S.role==="owner")r.push(c("push").onSnapshot(q=>{S.pushAll=toObj(q);sched()},()=>{}));
  if(S.role==="owner")r.push(c("chats").onSnapshot(q=>{S.chats=toObj(q);sched();if(CHAT)chatDraw(false);pushOpenTry()},e=>console.warn("chats",e)));
  else r.push(c("chats").where("members","array-contains",S.mySid).onSnapshot(q=>{S.chats=toObj(q);sched();if(CHAT)chatDraw(false);pushOpenTry()},e=>console.warn("chats",e)));
  if(isAdmin())r.push(sub(c("msgs").where("at",">=",Date.now()-30*864e5),o=>S.msgs=o));
  else{const tos=[S.mySid,"all",...(S.role==="doctor"?["docs"]:[])];r.push(sub(c("msgs").where("to","in",tos),o=>{S.msgsIn=o;S.msgs={...(S.msgsOut||{}),...o}}));
    if(S.perms?.msgs)r.push(sub(c("msgs").where("from","==",S.mySid),o=>{S.msgsOut=o;S.msgs={...o,...(S.msgsIn||{})}}))}
  if(S.role!=="owner")r.push(sub(c("pay").where("sid","==",S.mySid),o=>S.mypay=o)); // my own salary, published once the month is over
  else r.push(sub(c("pay").where("month","==",prevMonth(today().slice(0,7))),o=>S.payPub=o));
  if(S.role==="owner"){r.push(sub(c("priv"),o=>{S.privMeta=o.meta||{};S.rvShared=o.rvdaily||null;S.rent=o.rent||null;S.reviewUrl=o.review?.url||"";const cl={};for(const [k,v] of Object.entries(o))if(k.startsWith("close_"))cl[k.slice(6)]=v;S.closes=cl}));r.push(sub(c("audit").where("t",">=",Date.now()-AUDIT_LIVE_DAYS*864e5),o=>{S.auditLive=o;S.audit={...(S.auditOld||{}),...o}}));r.push(subDoc("priv/config",d=>{S.config=d||{};pubHoursSoon()}));r.push(subDoc("priv/leaves",d=>{S.leaves=d?.list||[];pubHoursSoon()}));r.push(subDoc("pub/hours",d=>{S.pubHours=d;pubHoursSoon()}));r.push(subDoc("priv/warnings",d=>S.warnings=d?.list||[]));r.push(subDoc("priv/precomm",d=>S.precomm=d?.list||[]));r.push(subDoc("priv/installments",d=>S.inst=d?.list||[]));r.push(subDoc("priv/bonuses",d=>S.bonuses=d?.list||[]));r.push(subDoc("priv/adjust",d=>S.adjust=d||{}))}
}
/* Fewer reads: the owner's audit log keeps only the last AUDIT_LIVE_DAYS live; older entries (up to 90 days) load once, when a screen needs them */
const AUDIT_LIVE_DAYS=3;let AUDIT_OLD_P=null;
function ensureAuditOld(){if(S.role!=="owner"||!S.db)return Promise.resolve();if(AUDIT_OLD_P)return AUDIT_OLD_P;
  const now=Date.now();AUDIT_OLD_P=S.db.collection("audit").where("t",">=",now-90*864e5).where("t","<",now-AUDIT_LIVE_DAYS*864e5).get()
    .then(q=>{S.auditOld=toObj(q);S.audit={...S.auditOld,...(S.auditLive||{})};sched()}).catch(e=>{console.warn("audit old",e);AUDIT_OLD_P=null});return AUDIT_OLD_P}
let prunedA=false;
function pruneAppts(){ // finished appointments older than 4 months: the visit itself is the lasting record
  if(prunedA||!isAdmin())return;prunedA=true;
  const cut=prevMonth(today().slice(0,7),4)+"-01";
  S.db.collection("appts").where("date","<",cut).limit(400).get().then(q=>{if(q.empty)return;const b=S.db.batch();q.docs.forEach(d=>b.delete(d.ref));return b.commit()}).catch(()=>{});
}
let pruned=false;
function pruneLog(){ // reviewed entries older than LOG_KEEP_DAYS are already saved as visits (now outside the live window, so ask for a few once per session)
  if(pruned||!isAdmin())return;pruned=true;
  S.db.collection("log").where("date","<",addDays(today(),-LOG_KEEP_DAYS)).limit(60).get().then(q=>{const old=q.docs.filter(d=>d.data().status!=="pending");if(!old.length)return;const b=S.db.batch();old.forEach(d=>b.delete(d.ref));return b.commit()}).catch(()=>{});
}
async function ensureMonth(m){ // months outside the live window load once, on demand
  if(!isAdmin()||m>=winMonth()||S.loadedMonths[m])return;S.loadedMonths[m]="loading";
  const a=m+"-01",z=m+"-31",c=n=>S.db.collection(n).where("date",">=",a).where("date","<=",z).get();
  try{const [v,p,t,x,ap]=await Promise.all([c("visits"),c("payments"),S.role==="owner"?c("att"):Promise.resolve({docs:[]}),c("exp"),c("appts")]);
    Object.assign(S.old.appts,toObj(ap));Object.assign(S.old.visits,toObj(v));Object.assign(S.old.payments,toObj(p));Object.assign(S.old.att,toObj(t));Object.assign(S.old.exp,toObj(x));
    S.loadedMonths[m]=true;merge();sched()}catch(e){console.warn(e);S.loadedMonths[m]=false}
}
function forget(col,id){delete S.old[col]?.[id];merge()}
/* temporary access for Reham to enter past attendance (owner grants it with an end time; the server enforces it too) */
function backfillOn(){const b=S.backfill;return !!(b&&b.on&&tsDate(b.until)>new Date())}
function inBackfill(date){const b=S.backfill;return backfillOn()&&date>=b.from&&date<=b.to}
let backfillUnsub=null;
function syncBackfillSub(){
  if(S.role!=="secretary")return;
  if(backfillOn()&&!backfillUnsub)backfillUnsub=S.db.collection("att").where("date",">=",S.backfill.from).onSnapshot(sn=>{S.live.attAll=toObj(sn);merge();sched()},()=>{});
  if(!backfillOn()&&backfillUnsub){backfillUnsub();backfillUnsub=null;S.live.attAll={};merge()}
  sched();
}
/* a refresh comes back to the same tab, day and scroll (for 15 min), otherwise the usual first tab */
function saveView(){try{localStorage.setItem("stride_view",JSON.stringify({role:S.role,sid:S.mySid,tab:S.tab,date:S.ui?.date,y:window.scrollY,at:Date.now()}))}catch(e){}}
function restoredTab(){try{const v=JSON.parse(localStorage.getItem("stride_view")||"null");if(!v||v.role!==S.role||v.sid!==S.mySid||Date.now()-v.at>15*60e3)return null;
  if(!tabsFor().some(([k])=>k===v.tab))return null;if(v.date&&S.ui)S.ui.date=v.date;if(v.y)setTimeout(()=>window.scrollTo(0,v.y),900);return v.tab}catch(e){return null}}
window.addEventListener("pagehide",saveView);document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden"){saveView();S._day=today()}else if(S._day&&S._day!==today()){S._day=today();try{render()}catch(e){}}});
setInterval(()=>{if(S.tab==="dash"&&document.visibilityState==="visible"&&!document.querySelector("#sheetRoot .sheet-bg"))render()},60000); // the dashboard's «بقاله» times move on their own
function defaultTab(){return {owner:"dash",secretary:"sessions",doctor:"ddash"}[S.role]}
/* ---------- tabs & render ---------- */
function tabsFor(){
  if(S.role==="doctor"){const old=myEntriesList().length;return [["ddash","الداشبورد"],["chats","المحادثات",chatsUnreadN()],["myappts","جلساتي",Object.values(S.appts).filter(a=>a.date===today()&&["booked","arrived","started"].includes(a.status)&&apptDocs(a).includes(S.mySid)&&shownAppt(a)).length],...(old?[["mine","تسجيلاتي القديمة",myFresh()]]:[]),...(S.perms?.appts?[["allappts","كل الحجوزات"]]:[]),...(S.perms?.files?[["dpats","ملفات العيانين"]]:[]),...(S.perms?.notes?[["dnotes","كومنتات الدكاترة"]]:[]),...(S.perms?.edits?[["docaudit","تعديلات الدكاترة"]]:[]),...(S.staff[S.mySid]?.me?[]:[["myatt","حضوري"],["mypay","مرتبي"]])]}
  const pend=pendingEntries().length;
  const base=[["sessions","جلسات اليوم",Object.values(S.appts).filter(needsRecord).length],["appts","الحجز",isAdmin()?bookReqs().length:0],...(pend?[["review","تسجيلات الدكاترة",pend]]:[]),["patients","المرضى والكشف"],["calls","المتابعة",(S.calls?callsOpen().filter(c=>c.due<=today()).length:0)],...(exts().length?[["ext","الدكاترة من بره"]]:[])];
  if(S.role==="owner")return [["dash","الداشبورد"],["chats","المحادثات",chatsUnreadN()],...base,["att","الحضور"],["reports","الحسابات والمرتبات"],["audit","سجل التعديلات"],["settings","الإعدادات"]];
  return [...base,["chats","المحادثات",chatsUnreadN()],["myatt","حضوري"],["mypay","مرتبي"],...(backfillOn()?[["att","حضور الفريق (مؤقت)"]]:[]),["reports","دخل وخرج اليوم"],["settings","الإعدادات"]];
}
function render(){
  const who=document.getElementById("who"),tabs=document.getElementById("tabs"),main=document.getElementById("main");
  if(!S.auth)return;S._vdK=null;if(S.role==="owner")setTimeout(autoPublishPay,4000);
  if(!S.uid){who.textContent="المعادي";tabs.hidden=true;main.innerHTML=S.setupDone===false?vSetup():S.setupDone==null?`<div class="empty"><b>بيحمّل…</b></div>`:vLogin();return}
  if(S.role==="none"){who.textContent="";tabs.hidden=true;main.innerHTML=`<div class="empty"><b>الحساب ده مش مفعّل</b>ممكن يكون اتوقف أو اتعمله باسورد جديد. كلم د. محي.<div style="margin-top:12px"><button class="btn" data-act="logout">خروج</button></div></div>`;return}
  if(!S.role){main.innerHTML=`<div class="empty"><b>بيحمّل…</b></div>`;return}
  who.innerHTML=`<div class="hbtns"><span class="me"><b>${esc(S.role==="owner"||S.staff[S.mySid]?.me?"د. محي":staffName(S.mySid))}</b><small>${S.role==="owner"?"الإدارة":S.staff[S.mySid]?.me?"الدكتور":ROLE_NAMES[S.role]||""}</small></span>${isAdmin()?`<button class="ibtn" data-act="search" aria-label="بحث" title="بحث">${ico("search")}</button>`:""}${mrCan()?`<button class="ibtn" data-act="medReports" aria-label="التقارير الطبية" title="التقارير الطبية">${ico("report")}</button>`:""}<button class="ibtn" data-act="theme" aria-label="الشكل: فاتح أو داكن" title="الشكل">${ico({auto:"auto",light:"sun",dark:"moon"}[document.documentElement.dataset.themeMode||"light"])}</button><button class="ibtn" data-act="guide" aria-label="إزاي أستخدم الأبلكيشن" title="مساعدة">${ico("help")}</button><button class="ibtn" data-act="myAccount" aria-label="حسابي" title="حسابي">${ico("account")}</button><button class="ibtn" data-act="logout" aria-label="خروج" title="خروج">${ico("logout")}</button></div>`;
  const tl=tabsFor();
  tabs.innerHTML=tl.map(([k,l,b])=>`<button class="tab" role="tab" data-act="tab" data-k="${k}" aria-selected="${S.tab===k}">${ico(k)}<span>${l}</span>${b?`<span class="badge">${b}</span>`:""}</button>`).join("");
  tabs.hidden=false;
  const fn={dash:vDash,chats:vChats,ddash:vDDash,dpats:vDPats,dnotes:vDNotes,sessions:vSessions,appts:vAppts,myappts:vMyAppts,allappts:vAllAppts,docaudit:()=>vAudit(S.dAudit,true),visits:vVisits,review:vReview,patients:vPatients,calls:vCalls,att:vAtt,reports:vReports,ext:vExt,audit:vAudit,settings:vSettings,mine:vMine,myatt:vMyAtt,mypay:vMyPay}[S.tab];
  main.innerHTML=(fn?verNag()+pushNag()+msgBanner()+rulesNag()+backupNag()+drawerNag()+rentNag():"")+(fn?fn():"");
  if(S.tab==="patients")renderPatientList();enhanceTimes(main);
}
/* time pickers: hour with its ص / م, minutes (the phone's own picker can show 24 h). The real <input type="time"> stays hidden underneath
   and keeps a 24 h value, so everything that reads or writes it works as before */
const _tv=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value");
function enhanceTimes(root){(root||document).querySelectorAll('input[type="time"]:not([data-t12])').forEach(inp=>{
  inp.dataset.t12="1";const w=document.createElement("span");w.style.cssText="display:flex;gap:4px;align-items:center";
  const mk=h=>{const x=document.createElement("select");x.style.cssText="flex:1 1 0;min-width:0;padding-inline:6px";x.innerHTML=h;return x};
  // hours in the clinic's own order, 10 ص … 10 م, each with its ص / م; the rest of the day sits at the end for the odd early or late case
  const lab=h=>`${h%12||12} ${h<12?"ص":"م"}`,opt=h=>`<option value="${h}">${lab(h)}</option>`,DAY=[10,11,12,13,14,15,16,17,18,19,20,21,22];
  const H=mk(`<option value="">--</option>`+DAY.map(opt).join("")+`<optgroup label="بره مواعيد المركز">${[23,0,1,2,3,4,5,6,7,8,9].map(opt).join("")}</optgroup>`),
    M=mk(`<option value="">--</option>`+Array.from({length:12},(_,i)=>String(i*5).padStart(2,"0")).map(m=>`<option value="${m}">${m}</option>`).join(""));
  H.style.flex="1.4 1 0";H.setAttribute("aria-label","الساعة");M.setAttribute("aria-label","الدقايق");
  const sep=document.createElement("b");sep.textContent=":";w.append(H,sep,M);inp.style.display="none";inp.after(w);
  const show=()=>{const m=(_tv.get.call(inp)||"").match(/^(\d{1,2}):(\d{2})/);[H,M].forEach(x=>x.disabled=inp.disabled);
    if(!m){H.value="";M.value="";return}H.value=String(+m[1]);if(![...M.options].some(o=>o.value===m[2]))M.add(new Option(m[2],m[2]));M.value=m[2]};
  const write=()=>{if(!H.value)_tv.set.call(inp,"");else{if(!M.value)M.value="00";_tv.set.call(inp,`${H.value.padStart(2,"0")}:${M.value}`)}
    inp.dispatchEvent(new Event("input",{bubbles:true}));inp.dispatchEvent(new Event("change",{bubbles:true}))};
  [H,M].forEach(x=>x.addEventListener("change",write));
  Object.defineProperty(inp,"value",{configurable:true,get(){return _tv.get.call(this)},set(v){_tv.set.call(this,v);show()}});show()})}
/* ---------- setup & login ---------- */
function vSetup(){
  return `<form class="panel login" id="setupForm"><img src="icons/logo.png" alt="Stride Clinic" style="height:72px;width:auto;justify-self:center"><h2>أول تشغيل للسيستم</h2>
  <p class="sub" style="margin:0">الحساب اللي هيتعمل دلوقتي هو حساب صاحب المركز، وليه كل الصلاحيات. الخطوة دي بتحصل مرة واحدة بس.</p>
  <label class="f">اسم المستخدم بتاعك (بالإنجليزي)<input id="su_user" value="mohi" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
  <label class="f">الباسورد (6 حروف أو أرقام على الأقل)<input id="su_pw" type="password" autocomplete="new-password"></label>
  <label class="f">اكتب الباسورد تاني<input id="su_pw2" type="password" autocomplete="new-password"></label>
  <div class="seg"><label><input type="checkbox" id="su_seed" checked style="width:auto"> ضيف الفريق: ريهام، د. سلمى، د. حبيبة، د. محمد بالمرتبات ونسبة د. محمد</label></div>
  <div class="err" id="setupErr"></div><button class="btn primary" type="submit">ابدأ</button></form>`;
}
async function doSetup(){
  const err=document.getElementById("setupErr");const user=normUser(val("su_user")),pw=nd(val("su_pw")),pw2=nd(val("su_pw2"));
  if(!USER_RE.test(user)){err.textContent="اسم المستخدم من 3 لـ 30 حرف إنجليزي أو أرقام، من غير مسافات";return}
  if(pw.length<6){err.textContent="الباسورد لازم يكون 6 حروف أو أرقام على الأقل";return}
  if(pw!==pw2){err.textContent="الباسوردين مش زي بعض";return}
  err.textContent="بيجهّز…";S.settingUp=true;
  try{
    const email=`owner.${randId()}@${DOMAIN}`;
    const cred=await S.auth.createUserWithEmailAndPassword(email,pw);const uid=cred.user.uid,db=S.db;
    const b=db.batch();
    b.set(db.doc("meta/setup"),{ownerUid:uid,at:Date.now()});
    b.set(db.doc("users/"+uid),{role:"owner",staffId:"owner",active:true,mustChange:false,email});
    b.set(db.doc("usernames/"+user),{uid,email});
    await b.commit();
    if(document.getElementById("su_seed")?.checked!==false){
      const b2=db.batch();
      [["reham","ريهام","secretary",4],["salma","د. سلمى","doctor",1],["habiba","د. حبيبة","doctor",2],["mohamed","د. محمد","doctor",3]].forEach(([id,name,role,order])=>b2.set(db.doc("staff/"+id),{name,role,active:true,order,uid:null}));
      b2.set(db.doc("priv/config"),{salary:{salma:6000,habiba:5000,mohamed:3000,reham:6000},commission:{mohamed:{full:10,half:5}},hoursBase:7,daysBase:30,otMult:1.5});
      await b2.commit();
    }
    S.setupDone=true;S.settingUp=false;toast("السيستم جاهز. اعمل حسابات الفريق من الإعدادات.");
  }catch(e){console.error(e);S.settingUp=false;err.textContent=e.code==="permission-denied"?"السيستم ده متعمله إعداد قبل كده. ادخل بالحساب الموجود.":(e.code==="auth/operation-not-allowed"||e.code==="auth/configuration-not-found")?"لازم تفعّل Email/Password في Authentication الأول (الخطوة 2 في الدليل).":"حصلت مشكلة: "+(e.code||e.message)}
}
function vLogin(){
  return `<form class="panel login" id="loginForm" autocomplete="on"><img src="icons/logo.png" alt="Stride Clinic" style="height:72px;width:auto;justify-self:center"><h2>تسجيل الدخول</h2>
  <label class="f">اسم المستخدم<input id="l_user" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
  <label class="f">الباسورد<input id="l_pw" type="password" autocomplete="current-password"></label>
  <div class="err" id="loginErr"></div><button class="btn primary" type="submit">دخول</button>
  <button class="btn ghost sm" type="button" data-act="forgotPw">نسيت الباسورد؟</button><p class="sub" style="margin:0;text-align:center">إصدار ${APP_VERSION}</p></form>`;
}
async function forgotPw(){
  const err=document.getElementById("loginErr");const u=normUser(val("l_user"));
  if(!USER_RE.test(u)){err.textContent="اكتب اسم المستخدم الأول، وبعدين دوس «نسيت الباسورد»";return}
  let d;try{d=await S.db.doc("usernames/"+u).get()}catch(e){err.textContent="مفيش اتصال بالنت.";return}
  const email=d.exists?d.data().email:"";
  if(!email||email.endsWith("@"+DOMAIN)){err.textContent="اطلب من د. محي يعملك باسورد جديد من الإعدادات.";return}
  try{await S.auth.sendPasswordResetEmail(email);err.textContent="بعتنا لينك تغيير الباسورد على إيميلك. لو مش لاقيه بص في Spam."}
  catch(e){err.textContent="مقدرناش نبعت الإيميل دلوقتي، جرب كمان شوية."}
}
async function doLogin(){
  const u=normUser(val("l_user")),pw=nd(val("l_pw"));const err=document.getElementById("loginErr");
  if(!u||!pw){err.textContent="اكتب اسم المستخدم والباسورد";return}
  if(!USER_RE.test(u)){err.textContent="اسم المستخدم أو الباسورد غلط";return}
  err.textContent="بيتأكد…";
  let d;try{d=await S.db.doc("usernames/"+u).get()}catch(e){err.textContent="مفيش اتصال بالنت. أول دخول محتاج نت.";return}
  if(!d.exists){err.textContent="اسم المستخدم أو الباسورد غلط";return}
  try{await S.auth.signInWithEmailAndPassword(d.data().email,pw)}
  catch(e){err.textContent=e.code==="auth/too-many-requests"?"محاولات كتير غلط. استنى شوية وجرب تاني.":e.code==="auth/network-request-failed"?"مفيش اتصال بالنت.":"اسم المستخدم أو الباسورد غلط"}
}
function sheetAccount(forced){
  openSheet(forced?"اختار باسورد خاص بيك":"حسابي",`
  ${forced?`<div class="note">ده أول دخول ليك بالباسورد المؤقت. اختار باسورد خاص بيك، ولو حابب غيّر اسم المستخدم كمان.</div>`:""}
  <label class="f">اسم المستخدم<input id="ac_user" value="${esc(S.myUsername)}" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
  ${forced?"":`<label class="f">الباسورد الحالي<input id="ac_old" type="password" autocomplete="current-password"></label>`}
  <label class="f">الباسورد الجديد ${forced?"":"<span class='sub'>(سيبه فاضي لو مش هتغيره)</span>"}<input id="ac_new" type="password" autocomplete="new-password"></label>
  <label class="f">اكتب الباسورد الجديد تاني<input id="ac_new2" type="password" autocomplete="new-password"></label>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="saveAccount" data-forced="${forced?1:""}">حفظ</button>
  ${forced?"":`<div class="hr"></div><div class="bar"><span class="sub grow">إصدار التطبيق: ${APP_VERSION}</span><button class="btn sm" data-act="forceUpdate">حدّث التطبيق</button></div>`}`);
}
async function saveAccount(forced){
  const u=S.auth.currentUser;if(!u)return;
  const user=normUser(val("ac_user")),nw=nd(val("ac_new")),nw2=nd(val("ac_new2"));
  if(!USER_RE.test(user))return setErr("اسم المستخدم من 3 لـ 30 حرف إنجليزي أو أرقام، من غير مسافات");
  const changePw=forced||nw;
  if(changePw){if(nw.length<6)return setErr("الباسورد لازم يكون 6 حروف أو أرقام على الأقل");if(nw!==nw2)return setErr("الباسوردين مش زي بعض")}
  if(!forced){const old=nd(val("ac_old"));if(!old)return setErr("اكتب الباسورد الحالي");
    try{await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email,old))}catch(e){return setErr(e.code==="auth/too-many-requests"?"محاولات كتير. استنى شوية.":"الباسورد الحالي غلط")}}
  if(user!==S.myUsername){
    const ex=await S.db.doc("usernames/"+user).get();if(ex.exists)return setErr("اسم المستخدم ده مستخدم قبل كده");
    const b=S.db.batch();if(S.myUsername)b.delete(S.db.doc("usernames/"+S.myUsername));b.set(S.db.doc("usernames/"+user),{uid:S.uid,email:u.email});await b.commit();
  }
  if(changePw){
    try{await u.updatePassword(nw)}catch(e){if(e.code==="auth/requires-recent-login")return setErr("اخرج وادخل تاني، وبعدها غيّر الباسورد على طول.");throw e}
    if(S.profile?.mustChange)await S.db.doc("users/"+S.uid).update({mustChange:false});
  }
  closeSheet();toast("اتحفظ");
}
/* ---------- calculations ---------- */
function pendingEntries(){return Object.values(S.log).filter(e=>e.status==="pending").sort((a,b)=>(a.createdAt||0)-(b.createdAt||0))}
function reviewedEntries(){return Object.values(S.log).filter(e=>e.status!=="pending").sort((a,b)=>(b.review?.at||0)-(a.review?.at||0))}
function myEntriesList(){return Object.values(S.log).filter(e=>e.doctorSid===S.mySid)}
function myFresh(){const seen=num(ls("seen_"+S.mySid)||0);return myEntriesList().filter(e=>e.review?.at>seen).length}
/* the list shows the package the patient is on (as in his file): «باكدج: خلص 12 من 14»; no package → sessions recorded */
function patCountTxt(p){const P=p?.packs||[];const k=P.find(k=>(k.used||0)<k.sessions&&!k.refund)||P.slice().sort((a,b)=>(a.date||"").localeCompare(b.date||"")).pop();
  if(k)return `باكدج: خلص ${Math.min(k.used||0,k.sessions)} من ${k.sessions}${(k.used||0)<k.sessions?` · فاضل ${k.sessions-(k.used||0)}`:""}`;const n=doneCount(p);return n?`خلص ${n} جلسة`:""}
function doneCount(p){return (p?.count||0)+(p?.packs||[]).reduce((s,k)=>s+(k.preUsed||0),0)} // sessions done: recorded here + done on packages before the system
function balances(){const b={};for(const p of Object.values(S.patients))if(p.count||p.charged||p.paid)b[p.id]={charged:p.charged||0,paid:p.paid||0,count:p.count||0};return b}
function balChip(x){if(!x)return `<span class="chip c-mute">مفيش جلسات</span>`;const d=Math.round(x.charged-x.paid);
  return d>0?`<span class="chip c-bad">عليه ${money(d)}</span>`:d<0?`<span class="chip c-ok">ليه ${money(-d)}</span>`:`<span class="chip c-teal">حسابه خالص</span>`}
let caseIdx=null,caseIdxOf=null;
function firstCase(date,sid){ // earliest booking that day (for the whole clinic, or for one doctor)
  if(caseIdxOf!==S.appts){caseIdx={};caseIdxOf=S.appts;
    for(const a of Object.values(S.appts)){if(!a.time)continue;if(a.status==="cancelled"&&!(a.cancelAt&&new Date(a.cancelAt).toLocaleDateString("en-CA")>=a.date))continue;/* cancelled on the day = they already came for it */const m=mins(a.time);if(m==null)continue;
      const d=caseIdx[a.date]||(caseIdx[a.date]={all:null,by:{}});if(d.all==null||m<d.all)d.all=m;for(const x of apptDocs(a))if(d.by[x]==null||m<d.by[x])d.by[x]=m}}
  const d=caseIdx[date];return d?(sid?d.by[sid]:d.all):undefined}
/* the paid day can start at a different hour from a given month on (from November 2026 everyone starts at 1:00) */
const STARTS_DEF=[{from:"2026-11",doc:"13:00",sec:"13:00"}];
function startsList(){return (S.config?.starts||STARTS_DEF).slice().sort((a,b)=>a.from.localeCompare(b.from))}
function startsFor(date){const m=(date||today()).slice(0,7),c=cfg(),x=startsList().filter(e=>e.from<=m).pop();return{doc:x?.doc||c.docStart,sec:x?.sec||c.secStart,from:x?.from||null}}
function shiftStart(sid,date){ // when the paid day starts: doctors 3:00 (or their first case if earlier), reception 2:30 (or 30 min before the first case)
  const c=cfg(),role=S.staff[sid]?.role;if(!role)return null;
  const st=startsFor(date);
  const own=shiftOf(sid,new Date(date+"T12:00").getDay(),date),ob=own&&!own.guess?mins(own.from):null; // his own hours (Dr. Farida 2–9) before the clinic's
  if(role==="secretary"){const b=ob??mins(st.sec),f=firstCase(date);return f!=null?Math.min(b,f-c.secLead):b}
  if(role==="doctor"){const b=ob??mins(st.doc),f=firstCase(date,sid);return f!=null&&f<b?f:b}
  return null}
/* months counted exactly as signed in and out, no start-time rule (owner's call: November 2026); the rule applies from the month after */
const RAW_MONTHS=["2026-11"];
function rawMonth(date){return RAW_MONTHS.includes((date||"").slice(0,7))}
function effIn(rec){const a=mins(rec.in);if(a==null)return null;if(rawMonth(rec.date)||rec.earlyInOk===true)return a;const s=shiftStart(rec.staffId,rec.date);return s!=null&&a<s?s:a} // coming early with no work doesn't count
function fmtMin(m){return m==null?"":`${String(Math.floor(m/60)).padStart(2,"0")}:${String(m%60).padStart(2,"0")}`}
function outTxt(r){return (tShow(r?.out)||"—")+(r?.outBad?` (يوم ${dm(r.outDay)})`:"")}
function countedNote(r){const e=effIn(r),a=mins(r.in),w=r?rawAttMinutes(r):null;return (r&&e!=null&&a!=null&&e!==a?` · بيتحسب من ${fmtMin(e)}`:"")+(w!=null&&attMinutes(r)!==w?` · ${r.early==="clinic"?"المركز مشّاه و":"مشي بدري و"}اتحسبله ${hm(attMinutes(r))}`:r?.early==="self"&&w!=null&&w<hoursOf(r.staffId,r.date)*60?" · مشي بدري بمزاجه":r&&earlyPending(r)?` · قال المركز مشّاه وكان لسه عنده ${casesLeft(r)} حالة: مستني تأكيد د. محي`:r?.early==="clinic"&&r.earlyOk===false?" · د. محي قال يتحسب بساعاته":"")}
/* some staff (Dr. Habiba) get a full day when they leave early (the owner sends them home), only if they came by 3:00 (10 min grace); came later = the real hours. Set in salary settings */
const FULLDAY_BY=15*60+10,FULLDAY_FROM="2026-11-01"; // October was closed and paid without it
function fullDayOf(sid){const f=S.config?.fullDay;if(f)return !!f[sid];return /حبيب/.test(S.staff[sid]?.name||"")}
function rawAttMinutes(rec){if(rec.outBad)return null;const a=effIn(rec),b=mins(rec.out);return a!=null&&b!=null&&b>a?b-a:null}
function attMinutesOld(rec){const w=rawAttMinutes(rec),base=hoursOf(rec.staffId,rec.date)*60;if(rec.early==="self")return w;const sent=rec.early==="clinic";if(w!=null&&w>=base||!(sent||fullDayOf(rec.staffId))||!sent&&(rec.date||"")<FULLDAY_FROM||mins(rec.in)==null||mins(rec.in)>FULLDAY_BY)return w;if(w==null&&!(rec.date<today()))return w;const st=S.staff[rec.staffId],wd=st?workDaysOf(st):null;return wd&&wd.length&&!wd.includes(wday(rec.date))?w:base} // a day off he came in still counts as worked
/* from December 2026 (owner's rule): the day starts when he came (or his first case if he came early for it, never earlier for nothing).
   «بمزاجي» = till he left. «المركز مشّاني» = till his official end, but never more than his own hours from when he came
   (Reham 1:00–8:00 came 2:15 → till 8:00 · a doctor came 11 for a case → till 6:00). If he still had cases after leaving it waits for the owner */
const EARLY_FROM="2026-12-01";
function tsMs(t){return t?.toMillis?t.toMillis():t?.seconds?t.seconds*1000:typeof t==="number"?t:null}
function casesLeft(rec){if(!rec?.out||!rec.date)return 0;const sid=rec.staffId,sec=S.staff[sid]?.role==="secretary",o=mins(rec.out),outMs=rec.outAt?tsMs(rec.outAt):null;
  return Object.values(S.appts).filter(a=>a.date===rec.date&&(sec||apptDocs(a).includes(sid))&&mins(a.time)!=null&&mins(a.time)>=o&&!(a.createdAt&&outMs&&a.createdAt>outMs)&&!(["cancelled","noshow"].includes(a.status)&&a.cancelAt&&outMs&&a.cancelAt<outMs)&&shownAppt(a)).length}
function sentOk(rec){if(rec.early!=="clinic")return false;if(rec.earlyOk===true)return true;if(rec.earlyOk===false)return false;return !casesLeft(rec)}
function earlyPending(rec){return rec.early==="clinic"&&rec.earlyOk==null&&(rec.date||"")>=EARLY_FROM&&casesLeft(rec)>0}
function officialEnd(rec){const x=shiftOf(rec.staffId,new Date(rec.date+"T12:00").getDay(),rec.date);return x?mins(x.to):null}
function attMinutes(rec){if((rec.date||"")<EARLY_FROM)return attMinutesOld(rec);
  const w=rawAttMinutes(rec),base=hoursOf(rec.staffId,rec.date)*60;if(w==null||rec.early==="self"||w>=base)return w;
  const sent=sentOk(rec)||(!rec.early&&fullDayOf(rec.staffId)&&rec.date<today());if(!sent)return w;
  const a=effIn(rec),e=officialEnd(rec);if(a==null||e==null)return w;const till=Math.min(a+base,e);return Math.max(w,till-a)} // a day off he came in = the real hours
function fixedRow(f){f=f||{id:randId(),name:"",amount:"",from:prevMonth(today().slice(0,7))};return `<div class="grid2 fxrow" data-fx="${f.id}"><label class="f">الاسم<input class="fx_name" value="${esc(f.name||"")}" placeholder="د. تامر"></label><label class="f">المرتب الشهري<input class="fx_amt" inputmode="decimal" value="${f.amount??""}" placeholder="3500"></label><label class="f">من شهر<input type="month" class="fx_from" value="${f.from||prevMonth(today().slice(0,7))}"></label><button class="btn sm danger" data-act="delFixed" style="align-self:end">شيله</button></div>`}
/* each person's own daily hours, set by the owner, with the month each change starts from: config.hours = {staffId:{"YYYY-MM":hours}}.
   Earlier months keep the hours they had; anyone never changed stays on the old 7. Staff phones read them from pub/hours */
function hoursOf(sid,date){const c=(S.role==="owner"?S.config:S.pubHours)||{},h=c.hours?.[sid],m=(date||today()).slice(0,7);let best=null;if(h)for(const k of Object.keys(h))if(k<=m&&(best===null||k>best))best=k;return (best&&num(h[best]))||num(c.hoursBase)||7}
function hoursNext(sid){const h=S.config?.hours?.[sid]||{},k=Object.keys(h).filter(k=>k>today().slice(0,7)).sort()[0];return k?`<div class="sub">${h[k]} من ${esc(monthLabel(k))}</div>`:""}
function defBonus(){const o={};for(const s of Object.values(S.staff||{}))if(s.role==="doctor"&&/سلم|حبيب/.test(s.name||""))o[s.id]=150;return o}
function cfg(){const c=S.config||{};return{payDetail:c.payDetail||Object.fromEntries(Object.keys(c.commission||{}).map(k=>[k,true])),fixed:c.fixed||[],bonus:c.bonus||defBonus(),salary:c.salary||{},commission:c.commission||{},workDays:c.workDays||{},leaveAllow:c.leaveAllow||{},docStart:c.docStart||"15:00",secStart:c.secStart||"14:30",secLead:c.secLead??30,otMult:c.otMult||1.5,daysBase:c.daysBase||30,hoursBase:c.hoursBase||7,hours:c.hours||{},shifts:c.shifts||{}}}
const WEEK=[[6,"س","السبت"],[0,"ح","الحد"],[1,"ن","الاتنين"],[2,"ث","التلات"],[3,"ر","الأربع"],[4,"خ","الخميس"],[5,"ج","الجمعة"]]; // getDay(): 0 = Sunday … 6 = Saturday
function guessDays(s){const n=s.name||"";if(s.role==="secretary")return [6,0,1,2,3,4];if(/سلم|محمد/.test(n))return [6,1,3];if(/حبيب/.test(n))return [0,2,4];return null}
function workDaysOf(s){const w=cfg().workDays[s.id];return Array.isArray(w)?w:guessDays(s)} // the weekly schedule the salary is for
function wday(d){return new Date(d+"T12:00").getDay()}
function monthDates(m){const out=[];let d=dnum(m+"-01");const end=dnum(nextMonth(m)+"-01");for(;d<end;d++)out.push(dstr(d));return out}
function leavesOf(sid,m){const o={};for(const l of S.leaves||[])if(l.sid===sid&&(!m||l.date.startsWith(m)))o[l.date]=l.type;return o}
function yearLeave(sid,y){return (S.leaves||[]).filter(l=>l.sid===sid&&l.type==="paid"&&l.date.startsWith(y)).length}
function leaveLine(sid,y,name){const used=yearLeave(sid,y),al=cfg().leaveAllow[sid];
  if(al==null)return `إجازات ${esc(name)} من غير خصم في ${y}: <b>${used} يوم</b>. حدد رصيد السنة من الإعدادات ← المرتبات والنسب.`;
  const left=al-used;return `إجازات ${esc(name)} في ${y}: خد <b>${used}</b> من <b>${al}</b> يوم · ${left>0?`فاضل <b>${left}</b>`:left===0?`<b style="color:var(--bad)">خلّص رصيده</b>`:`<b style="color:var(--bad)">زاد ${-left} يوم عن رصيده</b>`}`}
function sheetAbsence(sid,m){leaveWarned=false;
  const x=payroll(m).find(r=>r.s.id===sid);if(!x)return;const lv=(S.leaves||[]).filter(l=>l.sid===sid&&l.date.startsWith(m));
  const dates=[...new Set([...x.absentDates,...lv.map(l=>l.date)])].sort();const T={"":"غياب من غير إذن (بيتخصم)",paid:"إذن من غير خصم (إجازة)",deduct:"إذن بخصم اليوم",free:"اتشال (من غير خصم ولا إجازة)"};
  openSheet(`غياب ${x.s.name} · ${monthLabel(m)}`,`<p class="sub" style="margin:0">يوم الغياب بيتخصم لوحده (${money(x.dayRate)} لليوم). لو مش عايز تخصمه اختار «اتشال» أو «إذن من غير خصم» (بيتعد في إجازات السنة). أيام الإذن مش مطلوب يعوّضها، فساعات شهره المطلوبة بتقل.</p>
  <div class="note">${leaveLine(sid,m.slice(0,4),x.s.name)}</div>
  ${dates.length?`<div class="list">${dates.map(d=>{const cur=lv.find(l=>l.date===d)?.type||"";return `<div class="row" style="cursor:default;grid-template-columns:minmax(0,1fr) auto"><span class="t">${esc(dayLabel(d))}</span><span class="end"><select data-leave="${d}" style="width:auto">${Object.entries(T).map(([k,l])=>`<option value="${k}" ${k===cur?"selected":""}>${l}</option>`).join("")}</select></span></div>`}).join("")}</div>`:`<div class="empty"><b>مفيش أيام غياب الشهر ده</b></div>`}
  <div class="err" id="formErr"></div>${dates.length?`<button class="btn primary" data-act="saveLeave" data-id="${sid}" data-m="${m}">حفظ</button>`:""}`);
}
let leaveWarned=false;
async function saveLeave(sid,m){
  const keep=(S.leaves||[]).filter(l=>!(l.sid===sid&&l.date.startsWith(m)));
  document.querySelectorAll("[data-leave]").forEach(x=>{if(x.value)keep.push({sid,date:x.dataset.leave,type:x.value,by:S.mySid,at:Date.now()})});
  const y=m.slice(0,4),al=cfg().leaveAllow[sid],used=keep.filter(l=>l.sid===sid&&l.type==="paid"&&l.date.startsWith(y)).length;
  if(al!=null&&used>al&&!leaveWarned){leaveWarned=true;return setErr(`كده هيبقى خد ${used} يوم إجازة من غير خصم، ورصيده ${al} بس. لو موافق دوس حفظ تاني، أو خلّي الأيام الزيادة «إذن بخصم اليوم».`)}
  leaveWarned=false;
  await S.db.doc("priv/leaves").set({list:keep});closeSheet();toast("اتحفظ");
}
/* warnings to staff (owner only): a record with date and reason, counted per year */
function warningsOf(sid,y){return (S.warnings||[]).filter(w=>w.sid===sid&&(!y||w.date.startsWith(y))).sort((a,b)=>b.date.localeCompare(a.date))}
function sheetWarnings(sid){
  const name=staffName(sid),y=today().slice(0,4),list=warningsOf(sid);
  openSheet(`إنذارات ${name}`,`<div class="note">${esc(name)} خد <b>${warningsOf(sid,y).length}</b> إنذار في ${y}</div>
  ${list.length?`<div class="list">${list.map(w=>`<div class="row" style="cursor:default"><span class="t">${esc(dmy(w.date))}</span><span class="end"><button class="btn sm danger" data-act="delWarning" data-id="${w.id}" data-confirm>شيل</button></span><span class="m">${esc(w.reason)}</span><span></span></div>`).join("")}</div>`:""}
  <h3 style="font-size:14px;margin:4px 0 0">إنذار جديد</h3>
  <div class="grid2"><label class="f">التاريخ<input type="date" id="wr_date" value="${today()}"></label><label class="f">السبب<input id="wr_reason" placeholder="مثلاً عدم الالتزام بالزي الرسمي"></label></div>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="saveWarning" data-id="${sid}">سجّل الإنذار</button>`);
}
async function saveWarning(sid){const reason=val("wr_reason").trim(),date=val("wr_date")||today();if(!reason)return setErr("اكتب سبب الإنذار");
  await S.db.doc("priv/warnings").set({list:[...(S.warnings||[]),{id:randId(),sid,date,reason,by:S.mySid,at:Date.now()}]});
  audit("settings","إنذار",{target:staffName(sid),info:reason,date});toast("الإنذار اتسجل");setTimeout(()=>sheetWarnings(sid),250)}
async function delWarning(id){const w=(S.warnings||[]).find(x=>x.id===id);await S.db.doc("priv/warnings").set({list:(S.warnings||[]).filter(x=>x.id!==id)});
  if(w){audit("settings","شال إنذار",{target:staffName(w.sid),info:w.reason,date:w.date,del:true});setTimeout(()=>sheetWarnings(w.sid),250)}}
function daysLabel(w){return w&&w.length?WEEK.filter(([d])=>w.includes(d)).map(x=>x[2]).join(" و"):"—"}
function creditsOf(v){return v.doctor2Id?[[v.doctorId,"half"],[v.doctor2Id,"half"]]:[[v.doctorId,v.completion||"full"]]}
function visitDocs(v){return v.doctor2Id?`${staffName(v.doctorId)} + ${staffName(v.doctor2Id)} (نص ونص)`:staffName(v.doctorId)}
// A doctor's commission is a share of what the session is worth, not of what came in: a patient who hasn't paid yet,
// or any discount the owner gives, comes out of the owner's part (single: its price before discount; package: the
// package's list price per session; club/insurance: its price; waiting for a renewal: the last package's rate).
function commBaseOf(v){
  if(v.payerId)return num(v.net);
  const perK=K=>K&&num(K.sessions)?Math.round(num(K.listPrice||K.price)/num(K.sessions)):0;
  if(v.packId)return perK(packOf(v.patientId,v.packId))||num(v.packValue);
  if(v.pendRenew){const L=(S.patients[v.patientId]?.packs||[]).filter(k=>k.typeId===v.typeId).sort((a,b)=>(a.date||"")<(b.date||"")?-1:1);return perK(L[L.length-1])||num(pendPrice(v.patientId,v.typeId))}
  return num(v.price)||num(v.net)||num(v.paid)}
function payroll(month){
  const c=cfg();
  const worked=new Set();for(const r of Object.values(S.att))if((r.date||"").startsWith(month))worked.add(r.staffId);
  for(const v of Object.values(S.visits))if((v.date||"").startsWith(month))creditsOf(v).forEach(([d])=>worked.add(d));
  const rows=Object.values(S.staff).filter(s=>!s.me&&(s.active!==false||worked.has(s.id))).sort((a,b)=>(a.order||0)-(b.order||0)).map(s=>{
    const sal=num(c.salary[s.id]),base=hoursOf(s.id,month)*60;const wd=workDaysOf(s);
    // with a weekly schedule: the salary covers the scheduled days of this month; a day off that he came in counts fully as overtime
    const sched=wd&&wd.length?monthDates(month).filter(d=>wd.includes(wday(d))):null;
    const minRate=sched?(sched.length?sal/(sched.length*base):0):sal/(c.daysBase*base);
    let ot=0,days=0,short=0,extra=0;const came=new Set(),mins={},xd=new Set();
    for(const r of Object.values(S.att))if(r.staffId===s.id&&(r.date||"").startsWith(month)){const w=attMinutes(r);if(r.in)came.add(r.date);if(w==null)continue;days++;came.add(r.date);mins[r.date]=(mins[r.date]||0)+w;
      if(sched&&!wd.includes(wday(r.date)))xd.add(r.date);
      if(!sched){if(w>base)ot+=w-base;else short+=base-w}}
    extra=xd.size;const extraDates=[...xd].sort().map(d=>({d,m:mins[d]||0})); // the days he came that aren't on his schedule
    const lv=leavesOf(s.id,month);let deductDays=0,paidLeave=0,req=null,got=null;
    const first=Object.values(S.att).filter(r=>r.staffId===s.id).map(r=>r.date).sort()[0]; // absences count only once attendance started being recorded
    if(sched){ // overtime only after the month's hours so far are done: a make-up day covers a missed day first; days still to come or before records started aren't required yet
      req=sched.filter(d=>!lv[d]&&d<=today()&&(!first||d>=first)).length*base;got=Object.values(mins).reduce((a,b)=>a+b,0);
      const offM=Object.entries(mins).filter(([d])=>!wd.includes(wday(d))).reduce((a,[,m])=>a+m,0),onM=got-offM; // a day he came that isn't his: every minute is overtime
      if(onM>req)ot=onM-req;else short=req-onM;ot+=offM;
      for(const [d,t] of Object.entries(lv))if(wd.includes(wday(d))){t==="deduct"?deductDays++:paidLeave++}}
    const absentDates=sched&&first?sched.filter(d=>d>=first&&d<=today()&&!came.has(d)&&!lv[d]):[];const absent=absentDates.length;
    const dayRate=sched&&sched.length?sal/sched.length:0;const absentPast=absentDates.filter(d=>d<today()).length; // a scheduled day he didn't come with nothing recorded is taken off like a day with deduction; the owner can mark it «اتشال» to keep it
    const deduction=Math.round((deductDays+absentPast)*dayRate);
    const otPay=ot*c.otMult*minRate;
    const cm=c.commission[s.id];let comm=0,full=0,half=0,base2=0;
    if(cm)for(const v of Object.values(S.visits))if((v.date||"").startsWith(month))for(const [sid,comp] of creditsOf(v))if(sid===s.id){const pct=comp==="half"?num(cm.half):num(cm.full);const base=commBaseOf(v);comm+=base*pct/100;base2+=base;comp==="half"?half++:full++}
    const bAmt=num(c.bonus[s.id]),monthDone=month<today().slice(0,7)||dnum(today())>=dnum(dstr(dnum(nextMonth(month)+"-01")-1));
    const clean=!!sched&&absent===0&&paidLeave===0&&deductDays===0&&!(short>0)&&days>0,bonus=bAmt&&clean?bAmt:0; // all scheduled days, all hours
    let pre=0;if(cm)for(const e of S.precomm||[])if(e.sid===s.id&&(e.date||"").startsWith(month)){const pct=e.half?num(cm.half):num(cm.full);comm+=num(e.price)*pct/100;base2+=num(e.price);e.half?half++:full++;pre++} // sessions from before the system
    const extras=(S.bonuses||[]).filter(b=>b.sid===s.id&&b.month===month),extra2=extras.reduce((t,b)=>t+num(b.amount),0); // bonuses the owner adds by hand
    return{s,sal,ot,otPay,days,short,req,got,cm,comm,full,half,pre,commBase:base2,bonus,bAmt,bonusSoFar:!monthDone,extras,extra2,total:sal-deduction+otPay+comm+bonus+extra2,wd,sched:sched?sched.length:null,absent,absentDates,absentPast,extra,extraDates,deductDays,paidLeave,deduction,dayRate};
  });
  for(const f of cfg().fixed){if((f.from||"")>month)continue; // a fixed monthly salary with no account and no attendance (e.g. د. تامر)
    const sid="fx_"+f.id,extras=(S.bonuses||[]).filter(b=>b.sid===sid&&b.month===month),extra2=extras.reduce((t,b)=>t+num(b.amount),0),sal=num(f.amount);
    rows.push({s:{id:sid,name:f.name,fixed:true},fixed:true,sal,ot:0,otPay:0,days:0,short:0,req:null,got:null,cm:null,comm:0,full:0,half:0,pre:0,commBase:0,bonus:0,bAmt:0,bonusSoFar:false,extras,extra2,total:sal+extra2,wd:null,sched:null,absent:0,absentDates:[],extra:0,deductDays:0,paidLeave:0,deduction:0,dayRate:0})}
  const snap=S.closes?.[month]?.payroll; // a closed month keeps the salaries it was closed (and paid) on; later edits or rule changes never move them
  if(snap)for(const x of rows){const y=snap.find(z=>z.sid===x.s.id);if(!y)continue;const live=x.total;
    Object.assign(x,{sal:num(y.sal),ot:num(y.ot),otPay:num(y.otPay),comm:num(y.comm),deduction:num(y.deduction),total:num(y.total),closed:true,liveTotal:live});
    x.bonus=Math.max(0,x.total-(x.sal-x.deduction+x.otPay+x.comm)-(x.extra2||0));const left=x.total-(x.sal-x.deduction+x.otPay+x.comm)-x.bonus;if(left!==x.extra2)x.extra2=left}
  return rows;
}
/* two vaults: money paid for an outside doctor's package / session sits in her vault (across months) until the period is settled;
   then her share goes to her and the clinic's part moves into the clinic. Refunds of her packages come out of her vault. */
let PXI=null,PXIof=null;
function packExtOf(pid,kid){ // set when sold; for older packages: whoever of the outside doctors worked on it, or lymphedema → an outside doctor
  const k=(S.patients[pid]?.packs||[]).find(x=>x.id===kid);if(!k)return "";if(k.ext!==undefined)return k.ext&&extById(k.ext)?k.ext:"";
  if(PXIof!==S.visits){PXI={};PXIof=S.visits;for(const v of Object.values(S.visits))if(v.packId){const d=creditsOf(v).map(c=>c[0]).find(x=>extById(x));if(d)PXI[v.packId]=d}}
  return PXI[kid]||(/ليمف/.test(typeName(k.typeId)||k.typeName||"")?defPackExt(pid,k.typeId):"")}
function visitVault(v){if(!v||v.payerId)return ""; // a session an outside doctor did is always paid out of her vault
  const d=creditsOf(v).map(c=>c[0]).find(x=>extById(x));if(d)return d;return v.packId?packExtOf(v.patientId,v.packId):""}
function payVault(p){if(!p||noCash(p)||p.kind==="payer")return "";return p.packId?packExtOf(p.patientId,p.packId):(p.ext&&extById(p.ext)?p.ext:"")}
function vaultIn(test){const o={cash:0,insta:0,visa:0,t:0,by:{}};const add=(sid,meth,x)=>{if(!x||!sid)return;o[mKey(meth)]+=x;o.t+=x;o.by[sid]=(o.by[sid]||0)+x};
  for(const v of Object.values(S.visits))if(test(v.date||""))add(visitVault(v),v.method,v.paid||0);
  for(const p of Object.values(S.payments))if(test(p.date||""))add(payVault(p),p.method,p.amount||0);return o}
let EPC=null,EPCof=null;
function extState(x,date){ // the pay period holding date, and whether it's settled
  if(EPCof!==S.visits||EPC?.__ext!==S.ext||EPC?.__p!==S.patients){EPC={__ext:S.ext,__p:S.patients};EPCof=S.visits}
  const q=extPeriod(x,date),key=x.id+q.from;if(EPC[key])return EPC[key];
  const rows=extRows(x.id,d=>d>=q.from&&d<=q.to),due=rows.reduce((t,r)=>t+r.share,0),ps=extPaid(x.id,q.from),paid=ps.reduce((t,p)=>t+(p.amount||0),0);
  return EPC[key]={q,rows,due,paid,settled:rows.length>0&&rows.every(r=>rowPaid(x,r)),at:ps.map(p=>p.date).sort().pop()||""}}
/* was this session paid to her? Each session on its own: a session added to a period after she was paid for it stays open by itself,
   it doesn't reopen the ones she already took. New payments list their sessions; an older payment covers its period's sessions done up to the day she was paid */
function rowPaid(x,r){const q=extPeriod(x,r.v.date||""),ps=extPaid(x.id,q.from);if(!ps.length)return false;
  if(ps.some(p=>Array.isArray(p.vids)&&p.vids.includes(r.v.id)))return true;
  /* older payments don't list their sessions: they cover the period's sessions in order (by day, then by when they were entered) up to the amount she was paid,
     so a session entered after she was paid stays open and the ones she was paid for don't */
  const leg=ps.filter(p=>!Array.isArray(p.vids)).reduce((t,p)=>t+(p.amount||0),0);if(!leg)return false;
  const taken=new Set(ps.flatMap(p=>Array.isArray(p.vids)?p.vids:[])),ts=v=>+(v.createdAt||v.at||v.created||0);
  const rows=extRows(x.id,d=>d>=q.from&&d<=q.to).filter(y=>!taken.has(y.v.id)).sort((a,b)=>(a.v.date||"").localeCompare(b.v.date||"")||ts(a.v)-ts(b.v));
  let acc=0;for(const y of rows){if(acc+y.share>leg+1)break;acc+=y.share;if(y.v.id===r.v.id)return true}return false}
function extCenter(m){ // what the clinic gets from outside doctors in month m
  let moved=0,shareCenter=0;const by={};
  for(const x of exts(true)){const seen=new Set();
    { /* once she's paid for a session, its clinic part counts in the month it was done, even if she's paid later */
      const c=extRows(x.id,d=>d.startsWith(m)).filter(r=>visitVault(r.v)===x.id&&rowPaid(x,r)).reduce((t,r)=>t+r.value-r.share,0);if(c){moved+=c;by[x.id]=(by[x.id]||0)+c}void seen}
    for(const e of extManual(x.id))if(e.settled&&manualDate(e).startsWith(m)){const c=manualCalc(e);moved+=c.value-c.share;by[x.id]=(by[x.id]||0)+c.value-c.share}
  } // her share always comes out of her vault, never out of the clinic's month
  return{moved,shareCenter,by}}
function vaultOf(x){ // what's sitting in an outside doctor's vault right now
  let inn=0,out=0;const packs=[];
  for(const p of Object.values(S.patients))for(const k of p.packs||[])if(packExtOf(p.id,k.id)===x.id){inn+=k.paid||0;packs.push({p,k})}
  for(const v of Object.values(S.visits))if(!v.packId&&visitVault(v)===x.id)inn+=v.paid||0;
  for(const p of Object.values(S.payments))if(!p.packId&&payVault(p)===x.id)inn+=p.amount||0;
  for(const r of extRows(x.id,()=>true))if(visitVault(r.v)===x.id&&rowPaid(x,r))out+=r.value;
  const man=extManual(x.id).filter(e=>!e.settled&&!e.fromPack).reduce((t,e)=>t+manualCalc(e).value,0);
  out+=extManual(x.id).filter(e=>e.settled&&e.fromPack).reduce((t,e)=>t+manualCalc(e).value,0);
  return{inn,out,man,bal:Math.round(inn-out+man),packs}}
function revenue(month){
  let charged=0,sessions=0;
  for(const v of Object.values(S.visits))if((v.date||"").startsWith(month)){sessions++;charged+=v.net||0}
  for(const pt of Object.values(S.patients))for(const k of pt.packs||[])if((k.date||"").startsWith(month))charged+=k.price||0;
  const mo=dayMoney(d=>d.startsWith(month));
  const unpaid=Object.values(S.patients).reduce((s,p)=>s+Math.max(0,(p.charged||0)-(p.paid||0)),0);
  const vin=vaultIn(d=>d.startsWith(month)),E=extCenter(month);
  const manual=extManual(null).filter(e=>e.settled&&manualDate(e).startsWith(month)).reduce((t,e)=>{const c=manualCalc(e);return t+c.value-c.share},0); // clinic's part of off-system sessions, once settled
  const raw=mo.clinic-vin.t+E.moved,tgt=S.adjust?.[month]?.target,adj=tgt!=null?Math.round(num(tgt)-raw):0; // the owner set the month's real total by hand
  return{raw,adj,cash:mo.cash-vin.cash,insta:mo.insta-vin.insta,visa:mo.visa-vin.visa,collected:raw+adj,fromExt:E.moved,extShareCenter:E.shareCenter,vaultIn:vin.t,charged:charged+manual,sessions,unpaid,manual};
}
/* compare the day-by-day numbers sent on WhatsApp with what the app has, to find a gap fast */
function waParse(t,m){t=nd(t).replace(/\[[^\]]*\]/g," ");const y=m.slice(0,4),mm=+m.slice(5,7);const out={days:{},ext:[]};
  const re=/(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/g;let x;const hits=[];while((x=re.exec(t)))if(+x[2]===mm&&+x[1]>=1&&+x[1]<=31)hits.push({i:x.index,end:re.lastIndex,d:+x[1]});
  hits.forEach((h,k)=>{const seg=t.slice(h.end,k+1<hits.length?hits[k+1].i:t.length);const ds=`${y}-${String(mm).padStart(2,"0")}-${String(h.d).padStart(2,"0")}`;
    let rest=seg;const extM=seg.match(/(د\.?\s*\S+[^\n]*?(نص الشهر|الفترة|حصة|حصه)[^\d\n]*)\s*\n?\s*([\d,.]+)/);if(extM){out.ext.push({label:extM[1].trim(),v:num(extM[3].replace(/,/g,""))});rest=seg.replace(extM[0]," ")}
    const n=rest.match(/(\d[\d,.]*)/);out.days[ds]=(out.days[ds]||0)+(/لا يوجد|مفيش|ولا حاجة/.test(rest)&&!n?0:n?num(n[1].replace(/,/g,"")):0)});
  const tail=hits.length?t.slice(0,hits[0].i):t;const em=[...tail.matchAll(/(د\.?\s*\S+[^\n]*?)\s*\n?\s*([\d,.]{3,})/g)];em.forEach(e=>out.ext.push({label:e[1].trim(),v:num(e[2].replace(/,/g,""))}));
  return out}
/* the month's revenue day by day, the same numbers that make up «خزنة المركز: دخل الشهر» */
const DAYN=["الحد","الاتنين","التلات","الأربع","الخميس","الجمعة","السبت"];
function dayShort(ds){return `${DAYN[new Date(ds+"T12:00").getDay()]} ${+ds.slice(8)}/${+ds.slice(5,7)}`}
function dailyRows(m){const last=m===today().slice(0,7)?+today().slice(8):new Date(+m.slice(0,4),+m.slice(5,7),0).getDate();const L=[];
  for(let d=1;d<=last;d++){const ds=`${m}-${String(d).padStart(2,"0")}`;const mo=dayMoney(x=>x===ds),vin=vaultIn(x=>x===ds);const cash=Math.round(mo.cash-vin.cash),insta=Math.round(mo.insta-vin.insta),visa=Math.round(mo.visa-vin.visa),t=Math.round(mo.clinic-vin.t);
    const any=t||Object.values(S.appts).some(a=>a.date===ds&&!["cancelled","noshow"].includes(a.status));if(t||any||new Date(ds+"T12:00").getDay()!==5)L.push({ds,cash,insta,visa,t})}return L}
function dailyPanel(m){const L=dailyRows(m),E=extCenter(m),R=revenue(m),n=v=>Math.round(v||0).toLocaleString("en-US");if(!L.length&&!E.moved)return "";
  const tot=L.reduce((a,r)=>a+r.t,0);
  return `<div class="panel"><div class="sec-title"><h2>الإيراد يوم بيوم</h2><span class="bar"><button class="btn sm" data-act="dayWa" data-id="${today()}">ابعت النهارده واتساب</button><button class="btn sm ghost" data-act="dayCopy" data-id="${m}">انسخ الشهر</button></span></div>
  <div style="overflow-x:auto"><table class="daytbl" style="width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums"><colgroup><col style="width:28%"><col style="width:18%"><col style="width:18%"><col style="width:18%"><col style="width:18%"></colgroup>
  <tr><th style="text-align:start">اليوم</th><th>كاش</th><th>InstaPay</th><th>فيزا</th><th>الإجمالي</th></tr>
  ${L.map(r=>`<tr data-act="dayRep" data-id="${r.ds}" style="cursor:pointer${r.ds===today()?";font-weight:700":""}"><td style="text-align:start">${esc(dayShort(r.ds))}</td><td>${r.cash?n(r.cash):"—"}</td><td>${r.insta?n(r.insta):"—"}</td><td>${r.visa?n(r.visa):"—"}</td><td><b>${r.t?n(r.t):"لا يوجد"}</b></td></tr>`).join("")}
  ${E.moved?`<tr><td style="text-align:start" colspan="4">حصة المركز من الدكاترة اللي بره<br><span class="sub">${esc(Object.entries(E.by).filter(([,v])=>v).map(([id,v])=>`${extById(id)?.name||"دكتور"} ${n(v)}`).join(" · "))}</span></td><td><b>${n(E.moved)}</b></td></tr>`:""}
  ${R.adj?`<tr><td style="text-align:start" colspan="4">تعديل يدوي للشهر</td><td><b>${n(R.adj)}</b></td></tr>`:""}
  <tr style="border-top:2px solid var(--line);font-weight:800"><td style="text-align:start" colspan="4">دخل الشهر</td><td>${n(tot+E.moved+(R.adj||0))}</td></tr></table></div>
  <style>.daytbl td,.daytbl th{padding:7px 4px;text-align:center;border-bottom:1px solid var(--line)}.daytbl tr[data-act]:hover{background:var(--line)}</style>
  <p class="sub" style="margin:0">دوس على أي يوم يفتحلك تقريره: الفلوس جت منين، والدكاترة، واللي طلع. مجموع الجدول ده هو نفسه «خزنة المركز: دخل الشهر».</p></div>`}
/* one day, classified: where the money came from, who worked, what went out */
const DCAT=[["exam","كشوفات"],["single","جلسات منفردة"],["newpack","باكدجات جديدة"],["packpay","باقي / أقساط باكدجات"],["acct","دفعات على الحساب"],["payer","جهات (نوادي / شركات)"]];
function dayClass(ds){const n=v=>Math.round(v||0);const cats=Object.fromEntries(DCAT.map(([k])=>[k,{t:0,cash:0,insta:0,visa:0,L:[]}]));const vault={};let disc=[],owed=0;
  const put=(k,amt,meth,line)=>{const c=cats[k];c.t+=amt;c[mKey(meth)]+=amt;c.L.push({...line,amt,meth})};
  for(const v of Object.values(S.visits)){if(v.date!==ds)continue;if(!v.payerId&&num(v.net)>num(v.paid))owed+=num(v.net)-num(v.paid);const paid=num(v.paid);if(!paid)continue;
    const vs=visitVault(v);if(vs){vault[vs]=(vault[vs]||0)+paid;continue}put(isExamVisit(v)?"exam":"single",paid,v.method,{who:v.patientName,what:v.typeName||"",pid:v.patientId})}
  for(const p of Object.values(S.payments)){if(p.date!==ds)continue;if(p.kind==="discount"){disc.push(p);continue}if(p.kind==="xfer")continue;const a=num(p.amount);if(!a)continue;
    const vs=payVault(p);if(vs){vault[vs]=(vault[vs]||0)+a;continue}
    const k=p.kind==="payer"?"payer":p.packId?((S.patients[p.patientId]?.packs||[]).find(x=>x.id===p.packId)?.date===ds?"newpack":"packpay"):"acct";
    const pk=(S.patients[p.patientId]?.packs||[]).find(x=>x.id===p.packId);put(k,a,p.method,{who:p.patientName||S.payers?.[p.payerId]?.name||"",what:pk?packTitle(pk):(p.note||""),pid:p.patientId})}
  const vis=Object.values(S.visits).filter(v=>v.date===ds),docs={};for(const v of vis){const d=v.doctorId||"—";const o=docs[d]=docs[d]||{s:0,e:0};isExamVisit(v)?o.e++:o.s++}
  const exp=Object.values(S.expenses).filter(x=>x.date===ds),extPays=(S.ext?.pays||[]).filter(p=>p.date===ds);
  const clinic=Object.values(cats).reduce((a,c)=>a+c.t,0),cash=Object.values(cats).reduce((a,c)=>a+c.cash,0),visa=Object.values(cats).reduce((a,c)=>a+c.visa,0);
  const news=Object.values(S.patients).filter(p=>(p.examDate===ds)||(p.createdAt&&(p.createdAt.toDate?p.createdAt.toDate():new Date(p.createdAt)).toISOString?.().slice(0,10)===ds)).length;
  return{cats,vault,disc,owed:n(owed),clinic:n(clinic),cash:n(cash),insta:n(clinic-cash-visa),visa:n(visa),vis,docs,exp,expT:n(exp.reduce((a,x)=>a+num(x.amount),0)),extPays,news,drawer:S.drawer?.[ds]||null}}
function sheetDayReport(ds){const C=dayClass(ds),n=v=>Math.round(v||0).toLocaleString("en-US");const ex=C.vis.filter(v=>isExamVisit(v)).length;
  const prev=dstr(dnum(ds)-1),next=dstr(dnum(ds)+1);
  const catRows=DCAT.filter(([k])=>C.cats[k].t).map(([k,l],i)=>{const c=C.cats[k];return `<details class="drp"><summary><span><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--c${i});margin-inline-end:6px"></span>${l} <span class="sub">(${c.L.length})</span></span><b>${n(c.t)}${C.clinic?` <span class="sub">${Math.round(c.t*100/C.clinic)}%</span>`:""}</b></summary>
    <div class="list">${c.L.map(x=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">${esc(x.who||"—")}</span><span class="end money">${n(x.amt)}</span><span class="m" style="grid-column:1/-1">${esc(x.what)} · ${METHODS[x.meth]||"كاش"}</span></div>`).join("")}</div></details>`}).join("")||`<p class="sub">مفيش فلوس دخلت اليوم ده.</p>`;
  const bar=DCAT.filter(([k])=>C.cats[k].t).map(([k,l],i)=>`<span title="${l}" style="flex:${C.cats[k].t};background:var(--c${i})"></span>`).join("");
  const vRows=Object.entries(C.vault).map(([id,v])=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">${esc(extById(id)?.name||"دكتور من بره")}</span><span class="end money">${n(v)}</span></div>`).join("");
  const dRows=Object.entries(C.docs).map(([d,o])=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">${esc(d==="—"?"من غير دكتور":staffName(d)||extById(d)?.name||d)}</span><span class="end">${o.s?`${o.s} جلسة`:""}${o.s&&o.e?" · ":""}${o.e?`${o.e} كشف`:""}</span></div>`).join("");
  const eRows=C.exp.map(x=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">${esc(x.category)}${x.note?` <span class="sub">${esc(x.note)}</span>`:""}</span><span class="end money">${n(x.amount)}</span></div>`).join("")+C.extPays.map(p=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">اتصرف لـ ${esc(extById(p.sid)?.name||"دكتور")} <span class="sub">(من خزنته)</span></span><span class="end money">${n(p.amount)}</span></div>`).join("");
  openSheet(`تقرير ${dayShort(ds)}`,`<style>.drp{border:1px solid var(--line);border-radius:10px;padding:8px 10px}.drp summary{display:flex;justify-content:space-between;cursor:pointer;font-weight:600}.drp .list{margin-top:6px}
   .drbar{display:flex;height:12px;border-radius:6px;overflow:hidden;gap:2px;margin:4px 0}.drk{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.drk div{border:1px solid var(--line);border-radius:10px;padding:8px;text-align:center}.drk b{display:block;font-size:18px}
   #sheetRoot{--c0:#6c5ce7;--c1:#2b6cb0;--c2:#2f9e5b;--c3:#e0a020;--c4:#d64545;--c5:#8a94a8}</style>
  <div class="bar" style="justify-content:space-between"><button class="btn sm" data-act="dayRep" data-id="${prev}">‹ اللي قبله</button><b>${esc(dayLabel(ds))}</b>${ds<today()?`<button class="btn sm" data-act="dayRep" data-id="${next}">اللي بعده ›</button>`:"<span></span>"}</div>
  <div class="drk"><div><span class="sub">دخل المركز</span><b>${n(C.clinic)}</b></div><div><span class="sub">كاش</span><b>${n(C.cash)}</b></div><div><span class="sub">InstaPay</span><b>${n(C.insta)}</b></div><div><span class="sub">فيزا</span><b>${n(C.visa)}</b></div>
   <div><span class="sub">جلسات</span><b>${C.vis.length-ex}</b></div><div><span class="sub">كشوفات</span><b>${ex}</b></div><div><span class="sub">مصروفات</span><b>${n(C.expT)}</b></div></div>
  <h3 style="margin:10px 0 4px">الفلوس جت منين</h3>${bar?`<div class="drbar">${bar}</div>`:""}<div style="display:grid;gap:6px">${catRows}</div>
  ${C.disc.length?`<p class="sub">خصومات اليوم: ${n(C.disc.reduce((a,x)=>a+num(x.amount),0))} (${C.disc.length})</p>`:""}${C.owed?`<p class="sub">اتسجل عليهم فلوس من جلسات النهارده: ${n(C.owed)}</p>`:""}
  ${vRows?`<h3 style="margin:12px 0 4px">خزنة الدكاترة اللي بره (على جنب)</h3><div class="list">${vRows}</div>`:""}
  ${dRows?`<h3 style="margin:12px 0 4px">الدكاترة</h3><div class="list">${dRows}</div>`:""}
  ${eRows?`<h3 style="margin:12px 0 4px">اللي طلع</h3><div class="list">${eRows}</div>`:""}
  <div class="note" style="display:flex;justify-content:space-between;margin-top:10px"><b>صافي اليوم (الدخل − المصروفات)</b><b>${n(C.clinic-C.expT)}</b></div>
  ${C.drawer?`<p class="sub">الخزنة اتقفلت: اتعد ${n(C.drawer.counted)}${C.drawer.diff?` · ${C.drawer.diff<0?"ناقص":"زيادة"} ${n(Math.abs(C.drawer.diff))}`:" · مظبوطة"} · اتسلّم ${n(C.drawer.handed)}</p>`:""}
  <div class="bar" style="margin-top:8px"><button class="btn" data-act="openDay" data-id="${ds}">افتح جلسات اليوم</button><button class="btn" data-act="dayRepWa" data-id="${ds}">ابعت التقرير واتساب</button></div>`)}
function dayRepText(ds){const C=dayClass(ds),n=v=>Math.round(v||0).toLocaleString("en-US");const ex=C.vis.filter(v=>isExamVisit(v)).length;
  return [`تقرير ${dayShort(ds)}`,`دخل المركز: ${n(C.clinic)} (كاش ${n(C.cash)} · InstaPay ${n(C.insta)} · فيزا ${n(C.visa)})`,...DCAT.filter(([k])=>C.cats[k].t).map(([k,l])=>`- ${l}: ${n(C.cats[k].t)}`),`جلسات: ${C.vis.length-ex} · كشوفات: ${ex}`,
    ...(Object.keys(C.vault).length?[`خزنة الدكاترة اللي بره: ${Object.entries(C.vault).map(([id,v])=>`${extById(id)?.name||"دكتور"} ${n(v)}`).join(" · ")}`]:[]),`مصروفات: ${n(C.expT)}`,`صافي اليوم: ${n(C.clinic-C.expT)}`].join("\n")}
/* «تقرير الإيراد اليومي»: its own page — each day of the month: cash, InstaPay, total; month totals; PDF and WhatsApp */
function sheetDailyRev(m){const L=dailyRows(m),E=extCenter(m),R=revenue(m),n=v=>Math.round(v||0).toLocaleString("en-US");
  const tc=L.reduce((a,r)=>a+r.cash,0),ti=L.reduce((a,r)=>a+r.insta,0),tv=L.reduce((a,r)=>a+r.visa,0),tt=L.reduce((a,r)=>a+r.t,0);const pm=prevMonth(m),nm=prevMonth(m,-1);
  openSheet("تقرير الإيراد اليومي",`<div class="bar" style="justify-content:space-between"><button class="btn sm" data-act="dailyRev" data-id="${pm}">‹ الشهر اللي قبله</button><b>${esc(monthLabel(m))}</b>${m<today().slice(0,7)?`<button class="btn sm" data-act="dailyRev" data-id="${nm}">اللي بعده ›</button>`:"<span></span>"}</div>
  <div style="overflow-x:auto"><table class="daytbl" style="width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;font-size:15px;font-variant-numeric:tabular-nums"><colgroup><col style="width:28%"><col style="width:18%"><col style="width:18%"><col style="width:18%"><col style="width:18%"></colgroup>
  <tr><th style="text-align:start">اليوم</th><th>كاش</th><th>InstaPay</th><th>فيزا</th><th>الإجمالي</th></tr>
  ${L.map(r=>`<tr data-act="dayRep" data-id="${r.ds}" style="cursor:pointer${r.ds===today()?";font-weight:700":""}"><td style="text-align:start">${esc(dayShort(r.ds))}</td><td>${r.cash?n(r.cash):"—"}</td><td>${r.insta?n(r.insta):"—"}</td><td>${r.visa?n(r.visa):"—"}</td><td><b>${r.t?n(r.t):"لا يوجد"}</b></td></tr>`).join("")}
  <tr style="border-top:2px solid var(--line);font-weight:800"><td style="text-align:start">مجموع الأيام</td><td>${n(tc)}</td><td>${n(ti)}</td><td>${n(tv)}</td><td>${n(tt)}</td></tr>
  ${E.moved?`<tr><td style="text-align:start" colspan="4">+ حصة المركز من الدكاترة اللي بره</td><td><b>${n(E.moved)}</b></td></tr>`:""}${R.adj?`<tr><td style="text-align:start" colspan="4">+ تعديل يدوي</td><td><b>${n(R.adj)}</b></td></tr>`:""}
  <tr style="font-weight:800"><td style="text-align:start" colspan="4">دخل الشهر</td><td>${n(tt+E.moved+(R.adj||0))}</td></tr></table></div>
  <style>.daytbl td,.daytbl th{padding:8px 4px;text-align:center;border-bottom:1px solid var(--line)}</style>
  <p class="sub" style="margin:0">دوس على أي يوم يفتح تفاصيله.</p>
  <div class="bar"><button class="btn" data-act="dailyRevPdf" data-id="${m}">PDF</button><button class="btn" data-act="dailyRevWa" data-id="${m}">ابعت واتساب</button></div>`)}
function dailyRevText(m){const L=dailyRows(m),E=extCenter(m),R=revenue(m),n=v=>Math.round(v||0).toLocaleString("en-US");
  return [`إيراد ${monthLabel(m)}`,"",...L.map(r=>`${dayShort(r.ds)}: ${r.t?n(r.t):"لا يوجد"}${(P=>P.length>1?` (${P.map(([l,v])=>`${l} ${n(v)}`).join(" · ")})`:P.length&&P[0][0]!=="كاش"?` (${P[0][0]})`:"")([["كاش",r.cash],["InstaPay",r.insta],["فيزا",r.visa]].filter(x=>x[1]))}`),"",`كاش: ${n(L.reduce((a,r)=>a+r.cash,0))} · InstaPay: ${n(L.reduce((a,r)=>a+r.insta,0))} · فيزا: ${n(L.reduce((a,r)=>a+r.visa,0))}`,...(E.moved?[`حصة الدكاترة اللي بره: ${n(E.moved)}`]:[]),`دخل الشهر: ${n(R.collected)}`].join("\n")}
async function dailyRevPdf(m,btn){const label=btn?.textContent;if(btn){btn.disabled=true;btn.textContent="بيجهّز…"}
  try{await loadScript("vendor/jspdf.umd.min.js");const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a4"});const [fr,fb]=await Promise.all([b64("fonts/Amiri-Regular.ttf"),b64("fonts/Amiri-Bold.ttf")]);
    d.addFileToVFS("ar.ttf",fr);d.addFont("ar.ttf","ar","normal");d.addFileToVFS("arb.ttf",fb);d.addFont("arb.ttf","ar","bold");let wm=null;try{wm=await imgData("icons/watermark.png")}catch(e){}
    const deco=()=>{if(wm){const w=110,h=w*wm.h/wm.w;try{d.setGState(new d.GState({opacity:.3}))}catch(e){}d.addImage(wm.d,"PNG",(210-w)/2,(297-h)/2,w,h,undefined,"FAST");try{d.setGState(new d.GState({opacity:1}))}catch(e){}}};deco();
    const L=dailyRows(m),E=extCenter(m),R=revenue(m),n=v=>Math.round(v||0).toLocaleString("en-US");const X=[196,140,108,76,44];
    d.setFont("ar","bold");d.setFontSize(16);d.text(`تقرير الإيراد اليومي · ${monthLabel(m)}`,196,18,{align:"right"});
    let y=30;const row=(c,b,fill)=>{if(y>280){d.addPage();deco();y=20}if(fill){d.setFillColor(232,236,244);d.rect(14,y-5,182,7.5,"F")}d.setFont("ar",b?"bold":"normal");d.setFontSize(11);c.forEach((t,i)=>d.text(String(t),X[i],y,{align:"right"}));d.setDrawColor(220);d.line(14,y+2.5,196,y+2.5);y+=7.5};
    row(["اليوم","كاش","InstaPay","فيزا","الإجمالي"],1,1);L.forEach(r=>row([dayShort(r.ds),r.cash?n(r.cash):"-",r.insta?n(r.insta):"-",r.visa?n(r.visa):"-",r.t?n(r.t):"لا يوجد"]));
    const tc=L.reduce((a,r)=>a+r.cash,0),ti=L.reduce((a,r)=>a+r.insta,0),tv=L.reduce((a,r)=>a+r.visa,0),tt=L.reduce((a,r)=>a+r.t,0);row(["مجموع الأيام",n(tc),n(ti),n(tv),n(tt)],1,1);
    if(E.moved)row(["حصة الدكاترة اللي بره","","","",n(E.moved)]);if(R.adj)row(["تعديل يدوي","","","",n(R.adj)]);row(["دخل الشهر","","","",n(tt+E.moved+(R.adj||0))],1,1);
    d.setFont("helvetica","bold");d.setFontSize(9);d.text("Stride Clinic",14,290);await shareBlob(d.output("blob"),`Daily revenue ${m}.pdf`)}catch(e){console.warn(e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}finally{if(btn){btn.disabled=false;btn.textContent=label}}}
function dayWaText(ds){const r=dailyRows(ds.slice(0,7)).find(x=>x.ds===ds);return `${dayShort(ds)}\n${r&&r.t?Math.round(r.t):"لا يوجد"}`}
function sheetWaCompare(m){openSheet(`قارن بأرقام الواتساب · ${monthLabel(m)}`,`<p class="sub" style="margin:0">في الواتساب: علّم على رسايل الإيراد كلها ← نسخ (Copy) ← الصقها هنا. السيستم بيطلّع اليوم اللي فيه فرق.</p>
  <label class="f">رسايل الواتساب<textarea id="wa_t" rows="6" style="width:100%;box-sizing:border-box;min-width:0" placeholder="الاحد ١/١١&#10;٣٦٠٠&#10;الاتنين ٢/١١&#10;٨٥٠٠ …"></textarea></label><div id="wa_out" style="min-width:0;max-width:100%"></div>`,()=>{const t=document.getElementById("wa_t");const run=()=>{document.getElementById("wa_out").innerHTML=waCompareHtml(m,t.value)};t.addEventListener("input",run);run()})}
function waCompareHtml(m,txt){if(!txt.trim())return "";const money=v=>Math.round(v||0).toLocaleString("en-US"); /* plain numbers so 4 columns fit a phone */const P=waParse(txt,m);const app={};
  for(let d=1;d<=31;d++){const ds=`${m}-${String(d).padStart(2,"0")}`;if(!ds.startsWith(m)||isNaN(dnum(ds)))continue;const mo=dayMoney(x=>x===ds),vin=vaultIn(x=>x===ds);const v=Math.round(mo.clinic-vin.t);if(v||P.days[ds]!=null)app[ds]=v}
  const days=[...new Set([...Object.keys(app),...Object.keys(P.days)])].sort();let tw=0,ta=0;
  const rows=days.map(ds=>{const w=P.days[ds],a=app[ds]||0;if(w!=null)tw+=w;ta+=a;const diff=w==null?null:Math.round(a-w);
    return `<tr${diff?` style="background:rgba(214,69,69,.10)"`:w==null&&a?` style="background:rgba(230,160,40,.12)"`:""}><td>${["الحد","الاتنين","التلات","الأربع","الخميس","الجمعة","السبت"][new Date(ds+"T12:00").getDay()]} ${+ds.slice(8)}/${+ds.slice(5,7)}</td><td class="money">${w==null?"<span class='sub'>مش مكتوب</span>":money(w)}</td><td class="money">${money(a)}</td><td class="money" style="color:${diff?"var(--bad)":"var(--ok)"}">${diff==null?"—":diff?(diff>0?"زيادة ":"ناقص ")+money(Math.abs(diff)):"✓"}</td></tr>`}).join("");
  const E=extCenter(m),ew=P.ext.reduce((t,e)=>t+e.v,0);tw+=ew;ta+=E.moved;
  const extRows=`<tr><td style="word-break:break-word">حصة الدكاترة اللي بره${P.ext.length?`<br><span class="sub">${esc(P.ext.map(e=>`${e.label}: ${money(e.v)}`).join(" · "))}</span>`:""}${Object.keys(E.by).length?`<br><span class="sub">في الأبلكيشن: ${esc(Object.entries(E.by).map(([id,v])=>`${extById(id)?.name||"دكتور"} ${money(v)}`).join(" · "))}</span>`:""}</td><td class="money">${money(ew)}</td><td class="money">${money(E.moved)}</td><td class="money" style="color:${Math.round(E.moved-ew)?"var(--bad)":"var(--ok)"}">${Math.round(E.moved-ew)?(E.moved>ew?"زيادة ":"ناقص ")+money(Math.abs(Math.round(E.moved-ew))):"✓"}</td></tr>`;
  const R=revenue(m),adj=R.adj?`<p class="sub">الأبلكيشن فيه تعديل يدوي للشهر ده بـ ${money(R.adj)}، فالإجمالي اللي في التقرير ${money(R.collected)}.</p>`:"";
  return `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;table-layout:fixed;min-width:0"><colgroup><col style="width:31%"><col style="width:23%"><col style="width:23%"><col style="width:23%"></colgroup><style>#wa_out td,#wa_out th{padding:6px 3px;white-space:normal;text-align:center}#wa_out td:first-child,#wa_out th:first-child{text-align:start}</style><tr><th style="text-align:start">اليوم</th><th>واتساب</th><th>الأبلكيشن</th><th>الفرق</th></tr>${rows}${extRows}
   <tr style="font-weight:800;border-top:2px solid var(--line)"><td>الإجمالي</td><td class="money">${money(tw)}</td><td class="money">${money(ta)}</td><td class="money" style="color:${Math.round(ta-tw)?"var(--bad)":"var(--ok)"}">${Math.round(ta-tw)?(ta>tw?"زيادة ":"ناقص ")+money(Math.abs(Math.round(ta-tw))):"✓"}</td></tr></table></div>${adj}
   <p class="sub">«زيادة» يعني الأبلكيشن أكتر من الواتساب، و«ناقص» يعني أقل. افتح اليوم ده في «جلسات اليوم» عشان تشوف تفاصيله.</p>`}
function expByCat(month){const o={};let t=0;for(const x of Object.values(S.expenses))if((x.date||"").startsWith(month)&&!(x.ext&&extById(x.ext))){ /* a refund from an outside doctor's vault isn't the clinic's expense */o[x.category]=(o[x.category]||0)+(x.amount||0);t+=x.amount||0}
  let rent=Object.entries(o).filter(([k])=>/إيجار|ايجار/.test(k)).reduce((a,[,v])=>a+v,0),rentAuto=false;
  if(!rent&&S.role==="owner"){rent=rentOf(month);if(rent){rentAuto=true;t+=rent}} /* the monthly rent counts by itself unless a rent expense was entered by hand */
  return{o,t,rent,rentAuto,other:t-rent}} // rent is shown on its own
/* monthly rent: a list of {from:"YYYY-MM",amount,pct?,confirmed?}; it goes up every May and the owner is asked by how much */
const RENT_DEF={list:[{from:"2026-11",amount:18000,confirmed:true},{from:"2027-05",amount:21600,pct:20}],month:5};
function rentList(){return [...((S.rent||RENT_DEF).list||[])].sort((a,b)=>a.from.localeCompare(b.from))}
function rentOf(m){const e=rentList().filter(x=>x.from<=m).pop();return e?num(e.amount):0}
function rentNext(){const m=today().slice(0,7);return rentList().find(x=>x.from>m)||null}
function rentRaiseM(){const t=today(),y=+t.slice(0,4),mm=String((S.rent||RENT_DEF).month||5).padStart(2,"0");return `${y}-${mm}`}
function rentNag(){if(S.role!=="owner"||!S.privMeta)return "";const t=today(),rm=rentRaiseM();const start=dstr(dnum(rm+"-01")-10),end=dstr(dnum(rm+"-01")+30);if(t<start||t>end)return "";
  const e=rentList().find(x=>x.from===rm);if(e?.confirmed)return "";const before=rentOf(prevMonth(rm));
  return `<div class="note" style="margin-bottom:10px;border-color:var(--warn)">🏠 ${e?`الإيجار هيزيد ${e.pct?e.pct+"% ":""}من ${esc(monthLabel(rm))} ويبقى <b>${money(e.amount)}</b> بدل ${money(before)}. ده صح؟`:`شهر ${esc(monthLabel(rm))}: الإيجار المفروض يزيد. هيزيد كام؟ (دلوقتي ${money(before)})`}
  <div class="bar" style="margin-top:8px">${e?`<button class="btn sm teal" data-act="rentOk">تمام</button>`:""}<button class="btn sm" data-act="rentEdit" data-m="${rm}">${e?"غيّر الزيادة":"اكتب الزيادة"}</button></div></div>`}
function rentPanel(m){const cur=rentOf(m),nx=rentNext();const ex=expByCat(m);
  return `<div class="panel"><div class="sec-title"><h2>الإيجار</h2><button class="btn sm" data-act="rentEdit" data-m="${nx?.from||rentRaiseM()}">تعديل</button></div>
  <p style="margin:0">${money(cur)} في الشهر${ex.rentAuto?" · بيتحسب لوحده في المصروفات":ex.rent?` · الشهر ده متسجل بإيدك ${money(ex.rent)}`:""}</p>
  ${nx?`<p class="sub" style="margin:0">هيزيد ${nx.pct?nx.pct+"% ":""}من ${esc(monthLabel(nx.from))} ويبقى ${money(nx.amount)}${nx.confirmed?"":" (هفكرك قبلها تأكد)"}.</p>`:`<p class="sub" style="margin:0">كل شهر ${esc(monthLabel(rentRaiseM()).split(" ")[0])} هفكرك وأسألك هيزيد كام.</p>`}</div>`}
function sheetRent(rm){const before=rentOf(prevMonth(rm)),e=rentList().find(x=>x.from===rm);const now=today().slice(0,7);
  openSheet("الإيجار",`<div class="grid2"><label class="f">الإيجار دلوقتي<input id="rn_cur" inputmode="decimal" value="${rentOf(now)}"></label><label class="f">من شهر<input id="rn_from" type="month" value="${esc(rentList().filter(x=>x.from<=now).pop()?.from||now)}"></label></div>
  <h3 style="margin:6px 0 0">الزيادة الجاية</h3><div class="grid2"><label class="f">من شهر<input id="rn_rm" type="month" value="${rm}"></label><label class="f">هيزيد كام %<input id="rn_pct" inputmode="decimal" value="${e?.pct??""}" placeholder="مثلًا 20"></label></div>
  <label class="f">أو اكتب الإيجار الجديد على طول<input id="rn_new" inputmode="decimal" value="${e?.amount??""}"></label>
  <div class="note" id="rn_sum"></div><div class="err" id="formErr"></div><button class="btn primary" data-act="rentSave">حفظ</button>`,()=>{
  const f=()=>{const cur=num(val("rn_cur")),p=num(val("rn_pct"));const nw=document.activeElement?.id==="rn_new"?num(val("rn_new")):p?Math.round(cur*(1+p/100)):num(val("rn_new"));if(document.activeElement?.id!=="rn_new"&&p)document.getElementById("rn_new").value=nw;
    document.getElementById("rn_sum").innerHTML=nw?`من ${esc(monthLabel(val("rn_rm")))} الإيجار هيبقى <b>${money(nw)}</b> (زيادة ${money(nw-cur)})`:"لو لسه متعرفش الزيادة سيبها فاضية، وهفكرك."};
  ["rn_cur","rn_pct","rn_new","rn_rm"].forEach(i=>document.getElementById(i).addEventListener("input",f));f()})}
async function rentSave(){const cur=num(val("rn_cur")),from=val("rn_from"),rm=val("rn_rm"),pct=num(val("rn_pct")),nw=num(val("rn_new"));if(!cur||!from)return setErr("اكتب الإيجار ومن شهر إيه");
  if(rm&&rm<=from)return setErr("شهر الزيادة لازم يكون بعد شهر الإيجار الحالي");
  let list=rentList().filter(x=>x.from<from);list.push({from,amount:cur,confirmed:true});
  if(rm&&nw)list.push({from:rm,amount:nw,...(pct?{pct}:{}),confirmed:rm<=today().slice(0,7)||dnum(today())>=dnum(rm+"-01")-10});
  await S.db.doc("priv/rent").set({list,month:+(rm||rentRaiseM()).slice(5)||5});audit("money","الإيجار",{info:`${money(cur)} من ${from}${rm&&nw?` · ${money(nw)} من ${rm}`:""}`});closeSheet();toast("اتحفظ")}
async function rentOk(){const rm=rentRaiseM();const list=rentList().map(x=>x.from===rm?{...x,confirmed:true}:x);await S.db.doc("priv/rent").set({list,month:(S.rent||RENT_DEF).month||5});toast("تمام، الإيجار الجديد اتسجل")}
function dayNav(act,pickId,d){return `<button class="btn sm" data-act="${act}" data-n="-1">اليوم اللي قبله</button><input type="date" id="${pickId}" value="${d}" style="max-width:170px" aria-label="اليوم"><button class="btn sm" data-act="${act}" data-n="1">اللي بعده</button>`}
function monthLoading(m){return isAdmin()&&m<winMonth()&&S.loadedMonths[m]!==true}
/* ---------- views: visits ---------- */
function vVisits(){
  const d=S.ui.date;ensureMonth(d.slice(0,7));
  const vs=Object.values(S.visits).filter(v=>v.date===d).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
  const ps=Object.values(S.payments).filter(p=>p.date===d);
  let cash=0,insta=0,visa=0,remain=0;const addM=(k,x)=>{k=mKey(k);k==="insta"?insta+=x:k==="visa"?visa+=x:cash+=x};
  vs.forEach(v=>{addM(v.method,v.paid||0);remain+=Math.max(0,(v.net||0)-(v.paid||0))});
  ps.forEach(p=>{if(noCash(p))return;addM(p.method,p.amount||0)});
  return `
  <div class="bar">${dayNav("day","dayPick",d)}
    <span class="sub grow">${esc(dayLabel(d))}${d===today()?" · النهارده":""}</span>
    <button class="btn" data-act="newPay">+ دفعة</button>
    <button class="btn primary" data-act="newVisit">+ جلسة</button>
  </div>
  ${!S.types.length?`<div class="note">لسه مفيش أنواع جلسات وأسعار. ضيفها من <b>الإعدادات</b> عشان السعر ينزل لوحده.</div>`:""}
  ${monthLoading(d.slice(0,7))?`<div class="note">بيحمّل بيانات الشهر ده…</div>`:""}
  <div class="stats">
    <div class="stat"><div class="k">جلسات اليوم</div><div class="v num">${vs.length}</div></div>
    <div class="stat"><div class="k">اتحصّل كاش</div><div class="v money">${money(cash)}</div></div>
    <div class="stat"><div class="k">اتحصّل InstaPay</div><div class="v money">${money(insta)}</div></div>
    <div class="stat"><div class="k">اتحصّل فيزا</div><div class="v money">${money(visa)}</div></div>
    <div class="stat"><div class="k">متبقي على الحالات</div><div class="v money" style="color:${remain?"var(--bad)":"inherit"}">${money(remain)}</div></div>
  </div>
  ${vs.length?`<div class="list">${vs.map(v=>{const rem=(v.net||0)-(v.paid||0);return `<button class="row" data-act="editVisit" data-id="${v.id}">
      <span class="t">${esc(v.patientName)} ${v.completion==="half"?`<span class="chip c-warn">نص حالة</span>`:""}</span>
      <span class="end money">${v.packId?`<span class="chip c-teal">باكدج</span>`:money(v.net)}</span>
      <span class="m">${esc(tShow(v.time))} · ${esc(visitDocs(v))} · ${esc(v.typeName||"")}${v.discount?` · خصم ${money(v.discount)}`:""}</span>
      <span class="end m">${v.paid?`دفع ${money(v.paid)} ${METHODS[v.method]||""}`:""} ${rem>0?`<span class="chip c-bad">باقي ${money(rem)}</span>`:""}</span>
    </button>`}).join("")}</div>`:`<div class="empty"><b>مفيش جلسات متسجلة اليوم ده</b>الجلسات بتنزل هنا لما تعتمد اللي الدكاترة سجلوه، أو اضغط «+ جلسة» تسجلها مباشرة.</div>`}
  ${ps.length?`<div class="panel"><h2>دفعات وخصومات اليوم ده</h2><div class="list">${ps.map(p=>`<button class="row" data-act="editPay" data-id="${p.id}"><span class="t">${esc(p.patientName)} ${p.kind==="discount"?`<span class="chip c-acc">خصم</span>`:""}</span><span class="end money">${money(p.amount)}</span><span class="m">${p.kind==="discount"?esc(p.reason||""):(METHODS[p.method]||"")}${p.kind!=="discount"&&p.note?" · "+esc(p.note):p.kind!=="discount"&&p.packId?" · على "+esc(packTitle((S.patients[p.patientId]?.packs||[]).find(k=>k.id===p.packId)||{name:"باكدج"})):""}</span><span></span></button>`).join("")}</div></div>`:""}`;
}
/* ---------- views: review ---------- */
function vReview(){
  const pend=pendingEntries();const done=reviewedEntries().slice(0,25);
  const card=(e,act)=>`<button class="row" data-act="${act}" data-id="${e.id}">
    <span class="t">${esc(e.patientName)} ${e.completion==="half"?`<span class="chip c-warn">نص حالة</span>`:""}</span>
    <span class="end">${statusChip(e.status)}</span>
    <span class="m">${esc(staffName(e.doctorSid))} · ${esc(e.typeName||"")} · ${esc(e.date)} ${esc(tShow(e.time))}</span>
    <span class="end m">${[e.note?"فيه كومنت":"",e.media?.length?`${e.media.length} صورة`:""].filter(Boolean).join(" · ")}</span></button>`;
  return `
  <div class="sec-title"><h2>مستني المراجعة</h2><span class="sub">اعتمد أو عدّل أو ارفض، والدكتور هيشوف النتيجة عنده</span></div>
  ${pend.length?`<div class="list">${pend.map(e=>card(e,"review")).join("")}</div>`:`<div class="empty"><b>مفيش حاجة مستنية مراجعة</b>لما دكتور يسجل جلسة من حسابه هتظهر هنا.</div>`}
  ${done.length?`<div class="sec-title"><h2>اتراجع مؤخراً</h2></div><div class="list">${done.map(e=>card(e,"reviewDone")).join("")}</div>`:""}`;
}
function statusChip(s){return {pending:`<span class="chip c-warn">مستني المراجعة</span>`,approved:`<span class="chip c-ok">اتعتمد</span>`,edited:`<span class="chip c-teal">اتعتمد بتعديل</span>`,rejected:`<span class="chip c-bad">اترفض</span>`}[s]||""}
/* ---------- views: patients ---------- */
function vPatients(){
  return `<div id="payerBox"></div><div class="bar"><input id="q" class="grow" placeholder="دوّر بالاسم أو الموبايل" value="${esc(S.ui.q)}" aria-label="بحث"><button class="btn primary" data-act="newPatient">+ مريض جديد</button></div><div class="bar"><button class="btn sm" data-act="quickAdd">إضافة سريعة للمرضى القدام</button><button class="btn sm" data-act="pasteList">لصق قايمة</button><button class="btn" data-act="impPaper">من الورق</button>${S.role==="owner"?`<button class="btn sm teal" data-act="reviewCounts">🔍 راجع عدد الجلسات</button>`:""}</div><div id="plist"></div>`;
}
/* who owes money: late ones first, a polite WhatsApp nudge, and a note so nobody is nudged twice in a row */
const INSTAPAY="01129577564";
function debtRows(){const lastPay={};const bump=(pid,d)=>{if(pid&&d&&(!lastPay[pid]||d>lastPay[pid]))lastPay[pid]=d};
  for(const x of Object.values(S.payments))if(x.kind!=="discount"&&num(x.amount)>0)bump(x.patientId,x.date);for(const v of Object.values(S.visits))if(num(v.paid)>0)bump(v.patientId,v.date);
  const now=dnum(today());
  return Object.values(S.patients).filter(p=>!p.payer&&Math.round(num(p.charged)-num(p.paid))>0).map(p=>{const due=Math.round(num(p.charged)-num(p.paid));
    const open=(p.packs||[]).filter(k=>(k.used||0)<k.sessions&&!k.refund),owedPack=(p.packs||[]).some(k=>packOwed(k)>0);
    const idle=p.last?now-dnum(p.last):999,late=!open.length||idle>14;const ext=extById(p.broughtBy)||(p.packs||[]).map(k=>extById(k.ext)).find(Boolean);
    const since=lastPay[p.id]||(p.packs||[]).map(k=>k.date).filter(Boolean).sort()[0]||p.last||p.examDate||"";
    return{p,due,late,idle,ext,lastPay:lastPay[p.id]||"",since,owedPack,open}})}
function debtMsg(r){const p=r.p,first=(p.name||"").trim().split(/\s+/)[0];const t=p.gender==="أنثى"?`أستاذة ${first}`:p.gender==="ذكر"?`أستاذ ${first}`:"يا فندم";
  return `أهلًا ${t}، بنفكّر حضرتك إن فيه مبلغ ${money(r.due)} متبقي ${r.owedPack?"من الباكدج":"من الجلسات"}. تقدر تدفعه في المركز كاش أو فيزا أو InstaPay على الرقم ${INSTAPAY}. شكرًا لحضرتك 🙏 Stride Clinic`}
function sheetDebts(){const sort=S.ui.debtSort||"amt";let R=debtRows();if(sort==="big")R=R.filter(r=>r.due>=1000);
  R.sort(sort==="old"?(a,b)=>(a.since||"9").localeCompare(b.since||"9"):(a,b)=>b.due-a.due);
  const days=d=>{if(!d)return "";const n=dnum(today())-dnum(d);return n<=0?"النهارده":n===1?"امبارح":`من ${n} يوم`};
  const row=r=>{const num_=waNumber(r.p.phone)||waNumber(r.p.phone2),rem=r.p.debtRemindAt;const remD=rem?new Date(rem).toISOString().slice(0,10):"";const fresh=rem&&Date.now()-rem<3*864e5;
    return `<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t"><b>${esc(r.p.name)}</b>${r.ext?` <span class="chip c-acc">${esc(r.ext.name)}</span>`:""}</span><span class="end money" style="color:var(--bad)"><b>عليه ${money(r.due)}</b></span>
    <span class="m" style="grid-column:1/-1">${r.open.length?esc(r.open.map(k=>`${packTitle(k)} · فاضل ${k.sessions-(k.used||0)}`).join("، ")):"مفيش باكدج مفتوح"} · آخر دفعة ${r.lastPay?days(r.lastPay):"مش ظاهرة"} · آخر جلسة ${r.p.last?days(r.p.last):"—"}${rem?` · <b>اتفكّر ${esc(dmy(remD))}</b>`:""}</span>
    <span class="bar" style="grid-column:1/-1;margin:4px 0 0">${num_?`<a class="btn sm ${fresh?"":"teal"}" href="https://wa.me/${num_}?text=${encodeURIComponent(debtMsg(r))}" target="_blank" rel="noopener" data-act="debtRemind" data-id="${r.p.id}">${fresh?"اتبعت ✓":"واتساب"}</a>`:`<span class="chip c-mute">مفيش موبايل</span>`}<button class="btn sm" data-act="payFor" data-id="${r.p.id}">سجل دفعة</button><button class="btn sm" data-act="openPatient" data-id="${r.p.id}">افتح الملف</button></span></div>`};
  const late=R.filter(r=>r.late),on=R.filter(r=>!r.late),sum=a=>money(a.reduce((t,r)=>t+r.due,0));
  openSheet(`عليهم فلوس (${R.length}) · ${sum(R)}`,`<div class="seg" style="margin-bottom:8px">${[["amt","الأكبر مبلغ"],["old","الأقدم"],["big","فوق 1000"]].map(([k,l])=>`<label><input type="radio" name="dsort" data-act="debtSort" data-id="${k}" ${sort===k?"checked":""}> ${l}</label>`).join("")}</div>
  <h3 style="margin:6px 0">🔴 متأخرين (${late.length}) · ${sum(late)}</h3><p class="sub" style="margin:0 0 6px">خلصوا الباكدج أو بقالهم أكتر من أسبوعين مجوش. دول اللي لازم نكلمهم.</p><div class="list">${late.map(row).join("")||`<p class="sub">مفيش 👌</p>`}</div>
  <h3 style="margin:12px 0 6px">🟡 لسه بيجوا (${on.length}) · ${sum(on)}</h3><p class="sub" style="margin:0 0 6px">عليهم باقي الباكدج وهما لسه بيحضروا، فطبيعي يدفعوا في الجلسات الجاية.</p><div class="list">${on.map(row).join("")||`<p class="sub">مفيش</p>`}</div>`)}
/* patients who went quiet: sessions left but no visit, finished and didn't renew, or examined and never started */
/* treatment program: written in the patient's file, the treating doctor reads it, adds or removes items, and leaves comments */
/* treatment program = the clinic's paper "Program Sheet": the same boxes, sides and progress columns, plus the Progress Note and comments.
   "|RL" = side Rt/Lt, "|T" = a short detail (grade, direction, …×…) */
const PF={
  up:{title:"Cervical / TMJ / Shoulder / Elbow / Wrist",
    str:["SCM|RL","Scalenes (Ant.-Med.-Post.)|RL","Suboccipital","Paraspinal Cervical","Upper Trap|RL","Serratus Anterior|RL","Levator Scapula|RL","Rhomboids|RL","Infraspinatus / Teres Major- Minor|RL","Pectoralis Major / Minor|RL","Latissimus Dorsi|RL","Arm|RL","Biceps|RL","Deltoid|RL","Triceps|RL","Common Extensor Origin|RL","Common Flexor Origin|RL","Intraoral","Extraoral (Supra/infra hyoid)"],
    stretch:["SCM|RL","Levator Scapula|RL","Scalenes (Ant.-Med.-Post.)|RL","Pectoralis Major (S/C)|RL","Upper Trap|RL","Pectoralis Minor|RL","Posterior Capsule (Shoulder)"],
    mob:["Mulligan (SNAG/RNAG)|T","Maitland Thoracic (…×…)|T","Maitland Shoulder (Post. / Infer. / Ant.)|T","SC joint (post. / Infer.)|T","Humeroradial (D/V) (…×…)|T","Proximal Radioulnar (D/V) (…×…)|T","Distal Radioulnar (D/V) (…×…)|T","Radiocarpal Joint (D/V/R/U)|T","Carpometacarpal Glides (Thumb) (D/V/R/U)|T","Metacarpophalangeal & Interphalangeal (D/V/R/U)|T","TMJ Inferior|RL","TMJ Anterior|RL","TMJ Anteriomedial"],
    neuro:["Median Nerve|RL","Ulnar Nerve|RL","Radial Nerve|RL"],
    ex:[["Cervical",["Flexors Endurance","Extensors Endurance","Cool's Extension","Cool's Abduction"]],["",["Thoracic Mobility","Breathing ex"]],["TMJ",["Opening","Closing","Lateral Deviation (Rt/Lt)"]],["Shoulder",["Cool's External Rot.","Cool's Forward Flex.","Upper Trap","Serratus Anterior"]],["Elbow",["Elbow Flexion","Elbow Extension","Supination/ Pronation"]],["Wrist",["Wrist Flexion","Wrist Extension","Deviation (U/R)","Fingers","Tendon Glide"]],["",["Proprioception (Cervical / Shoulder / wrist)"]]]},
  low:{title:"Lumbar / Hip / Knee / Ankle",
    str:["Paraspinal","QL|RL","Gluteus|RL","Hamstrings|RL","Quadriceps|RL","Adductors|RL","Calf|RL","Tibialis Posterior|RL","Tibialis Anterior|RL","Peroneal|RL","Planter fascia|RL"],
    stretch:["Hamstrings|RL","Rectus Femoris|RL","Piriformis|RL","Calf|RL"],
    mob:["Mulligan Lumbar|T","Hip (Post.)|RL","Hip Mulligan|RL","Knee (Post. / Ant.)|RL","knee Mulligan|RL","Patella|RL","Talocrural (D/V)|RL","Subtalar (M/L)|RL","Ankle Mulligan|RL"],
    neuro:["Sciatic|RL","Femoral|RL"],
    ex:[["Lumbar",["Multifidus Activation","TA Activation","Curl ups","Bridges","Plank","Side Plank","SLR Abduction","SLR Extension"]],["Hip",["SLR Flexion","Thigh Thrust","External / Internal"]],["Knee",["Quad Sets","Terminal Knee Ext.","Hamstrings Sets","Leg Extension","Hamstring Curl","Leg Press"]],["Ankle",["Calf Raises / Soles","Dorsi / Planter","Eversion / Inversion","Big Toe Flexion","Dooming"]],["Functional",["Squats","Lunges","Balance / Proprioception","Agility"]]]},
  agents:["Hot Pack","ES (TENS-IF-NEMS)","Us/Phonophoresis","Ice pack"]};
const PF_CATS=[["str","Soft Tissue Release"],["stretch","Stretches"],["mob","Mobilization"],["neuro","Neurodynamic"]];
function pfItems(){const o={};for(const r of ["up","low"]){for(const [c] of PF_CATS)for(const x of PF[r][c]){const [n,m]=x.split("|");o[`${r}.${c}.${n}`]={n,m,r,c}}
  for(const [g,L] of PF[r].ex)for(const n of L)o[`${r}.ex.${g}.${n}`]={n,r,c:"ex",g}}
  for(const n of PF.agents)o[`ag.${n}`]={n,c:"ag"};return o}
const PFI=pfItems();
let PL=null;
/* items a doctor added that aren't on the paper: kept per patient in s.custom [{r,c,n}] ; c = str|stretch|mob|neuro|ex|ag */
function pfCust(r,c){return (PL?.s?.custom||[]).filter(x=>x.c===c&&(c==="ag"||x.r===r))}
function pfList(r,c){return [...PF[r][c].map(x=>{const [n,m]=x.split("|");return{n,m,k:`${r}.${c}.${n}`}}),...pfCust(r,c).map(x=>({n:x.n,m:"RL",k:`${r}.${c}.${x.n}`,cu:1}))]}
function pfExGroups(r){const cu=pfCust(r,"ex").map(x=>x.n);return cu.length?[...PF[r].ex,["Other",cu]]:PF[r].ex}
function pfAgents(){return [...PF.agents,...pfCust(null,"ag").map(x=>x.n)]}
function pfName(k){if(PFI[k])return PFI[k].n;const x=(PL?.s?.custom||[]).find(x=>(x.c==="ag"?`ag.${x.n}`:x.c==="ex"?`${x.r}.ex.Other.${x.n}`:`${x.r}.${x.c}.${x.n}`)===k);return x?x.n:k.split(".").pop()}
function pfAddBox(r,c,ph){return `<div class="pf-add"><input id="pfc_${r||"ag"}_${c}" placeholder="${ph}" dir="ltr"><button class="btn sm teal" data-act="pfCustom" data-id="${r||""}|${c}">+ زوّد</button></div>`}
function whoName(sid){if(sid==="owner")return "د. محي · الإدارة";const s=S.staff[sid];if(s?.me)return "د. محي · الدكتور";return staffName(sid)}
function meName(){return S.mySid?whoName(S.mySid):S.role==="owner"?"د. محي · الإدارة":"—"}
function fmtAt(t){if(!t)return "";const d=new Date(t),ds=d.toISOString().slice(0,10);return `${dmy(ds)} ${d.toLocaleTimeString("ar-EG-u-nu-latn",{hour:"numeric",minute:"2-digit"})}`}
function pfBlank(){return{sel:{},goals:["","","",""],notes:[],dx:"",other:"",custom:[]}}
/* open from the phone's copy at once (a server read can hang for many seconds on a weak connection), then refresh from the server if nothing was touched yet */
async function sheetPlan(pid,name,fromServer,pg){if(!fromServer)openSheet("البرنامج",`<div class="empty"><b>بيحمّل…</b></div>`);
  let d=null;const ref=S.db.doc("plans/"+pid);
  if(fromServer)d=fromServer;else{try{const x=await ref.get({source:"cache"});d=x.exists?x.data():null}catch(e){d=null}
    const srv=Promise.race([ref.get({source:"server"}).then(x=>x.exists?x.data():{}),new Promise((_,rej)=>setTimeout(()=>rej("timeout"),12000))]);
    if(d){srv.then(nd=>{if(PL?.pid!==pid||!document.getElementById("pf_body"))return;if(pfDiff(PL.orig,PL.s).length)return;if(JSON.stringify(nd)!==JSON.stringify(PL.d))sheetPlan(pid,name,nd,PL.pg)}).catch(()=>{})}
    else{try{d=await srv}catch(e){try{const x=await ref.get();d=x.exists?x.data():{}}catch(e2){d={}}}}}
  d=d||{};if(!pg)pg=PL&&PL.pid===pid&&PL.pg&&pgList(d).some(x=>x.id===PL.pg)?PL.pg:(pgActive(d).slice(-1)[0]?.id||pgList(d).slice(-1)[0]?.id||"main");
  const q=pgData(d,pg);
  const s={...pfBlank(),...JSON.parse(JSON.stringify({sel:q.sel||{},goals:q.goals||["","","",""],notes:q.notes||[],dx:q.dx||(pg==="main"?d.goal:"")||"",other:q.other||(pg==="main"?d.note:"")||"",custom:q.custom||[],hep:q.hep||{items:{},sex:"",note:""}}))};
  if(!s.hep.sex)s.hep.sex=hepSexDefault(pid);
  const has=Object.values(s.sel).some(v=>v.on);
  PL={pid,pg,name:d.name||S.patients[pid]?.name||name||"",d,orig:JSON.parse(JSON.stringify(s)),s,tab:PL&&PL.pid===pid&&PL.pg===pg?PL.tab:(Object.keys(s.sel).some(k=>k.startsWith("low.")&&s.sel[k].on)&&!Object.keys(s.sel).some(k=>k.startsWith("up.")&&s.sel[k].on)?"low":"up"),edit:!has};drawPlan()}
const pfE=s=>esc(s);
function pfSideBtns(k,v){return ["Rt","Lt","Both"].map(x=>`<button class="btn sm ${v.side===x?"primary":""}" data-act="pfSide" data-id="${pfE(k)}" data-v="${x}">${x==="Both"?"Rt+Lt":x}</button>`).join("")}
function pfLabel(k,v){return `${pfName(k)}${v?.side?` (${v.side==="Both"?"Rt+Lt":v.side})`:""}${v?.note?` · ${v.note}`:""}`}
function pfCheck(k,label,extra){const v=PL.s.sel[k]||{};return `<div class="pf-it ${v.on?"on":""}"><label><input type="checkbox" data-pf="on" data-k="${pfE(k)}" ${v.on?"checked":""}> ${pfE(label)}</label>${v.on?extra(v):""}</div>`}
/* ===== the Program Sheet as paper: «الورقة كاملة» = the whole sheet to tick (zoomable), «الورقة النهائية» = only what was chosen, laid out as a page ===== */
/* the paper (full or final) sits in its own box: drag with one finger to move around, pinch with two (or − / +) to zoom, «على قد الشاشة» to see it all */
const PF_FIN_W=820;
function pfZoomFit(fin){const w=Math.min(window.innerWidth,780)-44;return Math.max(.3,Math.min(1.2,Math.floor(w/(fin?PF_FIN_W:960)*100)/100))}
function pfZ(){const k=PL.edit?"zoomE":"zoomF";return PL[k]||pfZoomFit(!PL.edit)}
function pfZoomBar(){return `<div class="pp-zoom bar"><button class="btn sm" data-act="pfZoom" data-v="-1">−</button><span class="sub" id="pp_zl">${Math.round(pfZ()*100)}%</span><button class="btn sm" data-act="pfZoom" data-v="1">+</button><button class="btn sm" data-act="pfZoom" data-v="0">على قد الشاشة</button><span class="sub grow">${PL.edit?"دوس علّم · اسحب بصباع تتحرك · صباعين تكبّر":"اسحب بصباع تتحرك · صباعين تكبّر"}</span></div>`}
function pfPinch(){const w=document.getElementById("pp_wrap"),pp=document.getElementById("pp_paper");if(!w||!pp)return;let d0=0,z0=1;const dist=t=>Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
  w.addEventListener("touchstart",e=>{if(e.touches.length===2){d0=dist(e.touches);z0=pfZ()}},{passive:true});
  w.addEventListener("touchmove",e=>{if(e.touches.length!==2||!d0)return;e.preventDefault();const z=Math.max(.3,Math.min(2,Math.round(z0*dist(e.touches)/d0*100)/100));pp.style.zoom=z;PL[PL.edit?"zoomE":"zoomF"]=z;const l=document.getElementById("pp_zl");if(l)l.textContent=Math.round(z*100)+"%"},{passive:false});
  w.addEventListener("touchend",e=>{if(e.touches.length<2)d0=0},{passive:true})}
function pfCustOf(k){return (PL?.s?.custom||[]).find(x=>(x.c==="ag"?`ag.${x.n}`:x.c==="ex"?`${x.r}.ex.Other.${x.n}`:`${x.r}.${x.c}.${x.n}`)===k)}
function pfPend(k){return !!pfCustOf(k)?.pending}
function pfOn(k){return !!PL.s.sel[k]?.on&&!pfPend(k)}
function pfDose(v){return [v.sets&&v.reps?`${v.sets}×${v.reps}`:v.sets?`${v.sets} sets`:v.reps?`${v.reps} reps`:"",v.kg?`${v.kg} kg`:""].filter(Boolean).join(" · ")}
function pgPendOthers(){return pgList(PL.d).filter(x=>x.id!==PL.pg).reduce((n,x)=>n+(pgData(PL.d,x.id).custom||[]).filter(c=>c.pending).length,0)}
function pfKeyOf(x){return x.c==="ag"?`ag.${x.n}`:x.c==="ex"?`${x.r}.ex.Other.${x.n}`:`${x.r}.${x.c}.${x.n}`}
function pfPendBox(){if(S.role!=="owner")return "";const P=(PL.s.custom||[]).filter(x=>x.pending);if(!P.length)return "";
  return `<div class="card" style="border:1px solid #f59e0b;background:rgba(245,158,11,.08);padding:10px 12px;margin:6px 0"><div class="sec-title" style="margin:0 0 6px"><h2 style="font-size:15px">مستني موافقتك (${P.length})</h2>${P.length>1?`<button class="btn sm teal" data-act="pfOkAll">وافق على الكل</button>`:""}</div>
  ${P.map(x=>{const k=pfKeyOf(x);return `<div class="row" style="cursor:default;grid-template-columns:1fr auto;align-items:center"><span class="t" dir="ltr" style="text-align:left">${pfE(x.n)} <span class="sub" dir="rtl">· ${pfE(x.byName||"")}</span></span><span style="display:flex;gap:6px"><button class="btn sm teal" data-act="pfOk" data-id="${pfE(k)}">وافق</button><button class="btn sm" data-act="pfNo" data-id="${pfE(k)}">ارفض</button></span></div>`}).join("")}</div>`}
async function pfOkAll(){const P=(PL.s.custom||[]).filter(x=>x.pending);if(!P.length)return;const custom=(PL.s.custom||[]).map(x=>x.pending?{...x,pending:false,okAt:Date.now()}:x);PL.s.custom=custom;
  await pgWrite(PL.pid,PL.pg,{custom},{pendN:pgPendOthers()});PL.orig.custom=JSON.parse(JSON.stringify(custom));
  audit("settings","وافق على كل الجديد في البرنامج",{target:PL.name,info:P.map(x=>x.n).join("، ")});toast(`اتضافوا للبرنامج (${P.length})`);drawPlan()}
function pfPendTag(k){const c=pfCustOf(k);if(!c?.pending)return "";return S.role==="owner"?`<span class="pp-pend">جديدة من ${pfE(c.byName||"")}: <button class="btn sm teal" data-act="pfOk" data-id="${pfE(k)}">وافق</button><button class="btn sm" data-act="pfNo" data-id="${pfE(k)}">ارفض</button></span>`:`<span class="pp-pend">مستنية موافقة د. محي</span>`}
function ppItem(k,n,m,cu){const v=PL.s.sel[k]||{},on=!!v.on;
  return `<div class="pp-it ${on?"on":""} ${pfPend(k)?"pend":""}"><label><input type="checkbox" data-pf="on" data-k="${pfE(k)}" ${on?"checked":""}><span>${pfE(n)}</span></label>${pfPendTag(k)}
    ${on&&m==="RL"?`<span class="pp-rl">${["Rt","Lt","Both"].map(x=>`<button class="${v.side===x?"on":""}" data-act="pfSide" data-id="${pfE(k)}" data-v="${x}">${x==="Both"?"Rt+Lt":x}</button>`).join("")}</span>`:""}
    ${on&&m==="T"?`<input class="pp-in" data-pf="note" data-k="${pfE(k)}" value="${pfE(v.note||"")}" placeholder="grade / …×…">`:""}</div>`}
function pfRegionEdit(r){const R=PF[r];let h=`<div class="pp-title">• ${pfE(R.title)}</div>`;
  for(const [c,t] of PF_CATS)h+=`<div class="pp-row"><div class="pp-cat">${t}</div><div class="pp-cells">${pfList(r,c).map(({n,m,k,cu})=>ppItem(k,n,m,cu)).join("")}${pfAddBox(r,c,"+ حاجة مش في الورقة")}</div></div>`;
  h+=`<table class="pp-ex"><tr><th class="pp-g"></th><th>Exercise</th><th>Sets</th><th>Reps</th><th>Kg</th><th>Progress 1</th><th>Progress 2</th><th>Progress 3</th><th>Progress 4</th></tr>`;
  for(const [g,L] of pfExGroups(r))L.forEach((n,i)=>{const k=`${r}.ex.${g}.${n}`,v=PL.s.sel[k]||{},on=!!v.on;
    const num=(f,ph)=>on?`<div class="pp-step"><button data-act="pfStep" data-id="${pfE(k)}" data-f="${f}" data-v="-1">−</button><input data-pf="${f}" data-k="${pfE(k)}" value="${pfE(v[f]||"")}" inputmode="decimal" placeholder="${ph}"><button data-act="pfStep" data-id="${pfE(k)}" data-f="${f}" data-v="1">+</button></div>`:"";
    h+=`<tr class="${on?"on":""}">${i===0?`<td class="pp-g" rowspan="${L.length}"><span>${pfE(g)}</span></td>`:""}<td class="pp-n"><label><input type="checkbox" data-pf="on" data-k="${pfE(k)}" ${on?"checked":""}><span>${pfE(n)}</span></label>${pfPendTag(k)}</td>
      <td>${num("sets","")}</td><td>${num("reps","")}</td><td>${num("kg","")}</td>${[0,1,2,3].map(j=>`<td>${on?`<input class="pp-in" data-pf="p${j}" data-k="${pfE(k)}" value="${pfE((v.p||[])[j]||"")}">`:""}</td>`).join("")}</tr>`});
  return h+`</table>${pfAddBox(r,"ex","+ تمرين مش في الورقة")}`}
function pfAgentsEdit(){return `<div class="pp-row"><div class="pp-cat">Physical Agents</div><div class="pp-cells">${pfAgents().map(n=>{const k=`ag.${n}`,v=PL.s.sel[k]||{};
  return `<div class="pp-it ${v.on?"on":""}"><label><input type="checkbox" data-pf="on" data-k="${pfE(k)}" ${v.on?"checked":""}><span>${pfE(n)}</span></label>${pfPendTag(k)}${v.on?`<input class="pp-in" data-pf="area" data-k="${pfE(k)}" value="${pfE(v.area||"")}" placeholder="Area"><input class="pp-in" data-pf="time" data-k="${pfE(k)}" value="${pfE(v.time||"")}" placeholder="Time">`:""}</div>`}).join("")}${pfAddBox(null,"ag","+ جهاز تاني")}</div></div>`}
function pfFinalPaper(){const s=PL.s,sel=s.sel;let boxes="",exRows="";const side=v=>v.side?` (${v.side==="Both"?"Rt+Lt":v.side})`:"";
  for(const r of ["up","low"]){for(const [c,t] of PF_CATS){const L=pfList(r,c).filter(x=>pfOn(x.k));if(L.length)boxes+=`<div class="fp-box"><b>${t} <span>· ${r==="up"?"Upper":"Lower"}</span></b><ul>${L.map(x=>`<li>${pfE(x.n)}${side(sel[x.k])}${sel[x.k].note?` <i>${pfE(sel[x.k].note)}</i>`:""}</li>`).join("")}</ul></div>`}
    for(const [g,L] of pfExGroups(r))for(const n of L){const k=`${r}.ex.${g}.${n}`;if(pfOn(k)){const v=sel[k];exRows+=`<tr><td>${g?`<small>${pfE(g)}</small> `:""}${pfE(n)}</td><td>${pfE(v.sets||"")}</td><td>${pfE(v.reps||"")}</td><td>${pfE(v.kg||"")}</td><td>${pfE([0,1,2,3].map(i=>(v.p||[])[i]).filter(Boolean).join(" → "))}</td></tr>`}}}
  const ag=pfAgents().map(n=>`ag.${n}`).filter(pfOn);
  const empty=!boxes&&!exRows&&!ag.length;
  return `<div class="fp-page"><div class="fp-head"><div><b>Stride Clinic</b><span>Treatment Program</span></div><div class="fp-meta" dir="rtl"><b>${pfE(PL.name)}</b>${s.dx?`<span dir="ltr">Dx: ${pfE(s.dx)}</span>`:""}<span>${dmy(today())}</span></div></div>
  ${empty?`<p class="sub" style="text-align:center;padding:30px 0">لسه مفيش حاجة متعلّم عليها. افتح «الورقة كاملة» وعلّم.</p>`:""}
  ${boxes?`<div class="fp-grid">${boxes}</div>`:""}
  ${exRows?`<div class="fp-sec">Exercise</div><table class="fp-tbl"><tr><th>Exercise</th><th>Sets</th><th>Reps</th><th>Kg</th><th>Progress</th></tr>${exRows}</table>`:""}
  ${ag.length?`<div class="fp-sec">Physical Agents</div><table class="fp-tbl"><tr><th></th><th>Area</th><th>Time</th></tr>${ag.map(k=>`<tr><td>${pfE(pfName(k))}</td><td>${pfE(sel[k].area||"")}</td><td>${pfE(sel[k].time||"")}</td></tr>`).join("")}</table>`:""}
  ${s.goals.some(Boolean)?`<div class="fp-sec">Goals</div><div class="fp-goals">${s.goals.filter(Boolean).map((g,i)=>`<span>${i+1}. ${pfE(g)}</span>`).join("")}</div>`:""}
  ${s.other?`<div class="fp-sec">Notes</div><div class="fp-notes" dir="auto">${pfE(s.other)}</div>`:""}</div>`}
/* the final page as a PDF (A4 portrait) */
async function pfFinalPdf(){await loadScript("vendor/jspdf.umd.min.js");const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a4"});
  const [fr,fb]=await Promise.all([b64("fonts/Amiri-Regular.ttf"),b64("fonts/Amiri-Bold.ttf")]);d.addFileToVFS("ar.ttf",fr);d.addFont("ar.ttf","ar","normal");d.addFileToVFS("arb.ttf",fb);d.addFont("arb.ttf","ar","bold");
  let wm=null;try{wm=await imgData("icons/watermark-full.png")}catch(e){}
  const PW=210,PH=297,L=14,R=PW-14,W=R-L,s=PL.s,sel=s.sel,AR=/[\u0600-\u06FF]/;let y=0;
  const T=(t,x,yy,o={})=>{t=String(t);if(AR.test(t)){d.setFont("ar",o.b?"bold":"normal");d.setFontSize((o.s||10)+1);d.text(t,x,yy,{align:o.al||"left"})}else{d.setFont("helvetica",o.b?"bold":"normal");d.setFontSize(o.s||10);d.text(t,x,yy,o.al?{align:o.al}:undefined)}};
  const page=()=>{if(y)d.addPage();if(wm){const w=150,h=w*wm.h/wm.w;try{d.setGState(new d.GState({opacity:.18}))}catch(e){}d.addImage(wm.d,"PNG",(PW-w)/2,(PH-h)/2,w,h,undefined,"FAST");try{d.setGState(new d.GState({opacity:1}))}catch(e){}}
    d.setDrawColor(42,66,136);d.setLineWidth(.5);d.rect(7,7,PW-14,PH-14);d.setLineWidth(.2);d.rect(9,9,PW-18,PH-18);
    T("Stride Clinic",L+2,22,{b:1,s:16});T("Treatment Program",L+2,28,{s:10});T(PL.name,R-2,22,{b:1,s:13,al:"right"});if(s.dx)T(`Dx: ${s.dx}`,R-2,28,{s:9.5,al:"right"});T(dmy(today()),R-2,33,{s:8.5,al:"right"});
    d.setDrawColor(42,66,136);d.line(L,37,R,37);y=44};
  const need=h=>{if(y+h>PH-18)page()};page();
  const sec=t=>{need(12);d.setFillColor(226,231,241);d.rect(L,y-4.5,W,7,"F");T(t,L+2,y,{b:1,s:10.5});y+=6};
  const side=v=>v.side?` (${v.side==="Both"?"Rt+Lt":v.side})`:"";
  for(const r of ["up","low"])for(const [c,t] of PF_CATS){const Ls=pfList(r,c).filter(x=>pfOn(x.k));if(!Ls.length)continue;sec(`${t} · ${r==="up"?"Upper":"Lower"}`);
    const items=Ls.map(x=>`${x.n}${side(sel[x.k])}${sel[x.k].note?` [${sel[x.k].note}]`:""}`),cw=W/2;for(let i=0;i<items.length;i+=2){need(6);[0,1].forEach(j=>{const it=items[i+j];if(it){d.setFillColor(42,66,136);d.circle(L+3+j*cw,y-1.2,.7,"F");T(d.splitTextToSize(it,cw-8)[0],L+6+j*cw,y,{s:9.5})}});y+=5.5}y+=2}
  const ex=[];for(const r of ["up","low"])for(const [g,Ls] of pfExGroups(r))for(const n of Ls){const k=`${r}.ex.${g}.${n}`;if(pfOn(k))ex.push([g,n,sel[k]])}
  if(ex.length){sec("Exercise");const cw=[62,16,16,16,W-110];const head=["Exercise","Sets","Reps","Kg","Progress"];const row=(c,b)=>{need(7);let x=L;c.forEach((t,i)=>{d.setDrawColor(150);d.rect(x,y-4.6,cw[i],6.6);T(d.splitTextToSize(String(t),cw[i]-2)[0]||"",i?x+cw[i]/2:x+1.5,y,{s:9,b,al:i?"center":undefined});x+=cw[i]});y+=6.6};
    row(head,1);ex.forEach(([g,n,v])=>row([`${g?g+" · ":""}${n}`,v.sets||"",v.reps||"",v.kg||"",[0,1,2,3].map(i=>(v.p||[])[i]).filter(Boolean).join(" > ")]));y+=3}
  const ag=pfAgents().map(n=>`ag.${n}`).filter(pfOn);if(ag.length){sec("Physical Agents");ag.forEach(k=>{need(6);T(`${pfName(k)}${sel[k].area?` · Area: ${sel[k].area}`:""}${sel[k].time?` · Time: ${sel[k].time}`:""}`,L+3,y,{s:9.5});y+=5.5});y+=2}
  if(s.goals.some(Boolean)){sec("Goals");s.goals.filter(Boolean).forEach((g,i)=>{need(6);T(`${i+1}. ${g}`,L+3,y,{s:9.5});y+=5.5});y+=2}
  if(s.other){sec("Notes");d.splitTextToSize(s.other,W-6).forEach(l=>{need(6);T(l,AR.test(l)?R-3:L+3,y,{s:9.5,al:AR.test(l)?"right":undefined});y+=5.5})}
  return d}
async function planFinalPdf(btn){const label=btn?.textContent;if(btn){btn.disabled=true;btn.textContent="بيجهّز…"}
  try{const d=await pfFinalPdf();await shareBlob(d.output("blob"),`Program - ${PL.name}.pdf`)}catch(e){console.warn("pdf",e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}
  finally{if(btn){btn.disabled=false;btn.textContent=label}}}
async function pfDecide(k,ok){const c=pfCustOf(k);if(!c)return;const custom=(PL.s.custom||[]).filter(x=>x!==c);if(ok)custom.push({...c,pending:false,okAt:Date.now()});else delete PL.s.sel[k];
  PL.s.custom=custom;const pendN=custom.filter(x=>x.pending).length;
  await pgWrite(PL.pid,PL.pg,{custom,sel:PL.s.sel},{pendN:pendN+pgPendOthers()});PL.orig.custom=JSON.parse(JSON.stringify(custom));PL.orig.sel=JSON.parse(JSON.stringify(PL.s.sel));
  audit("settings",ok?"وافق على حاجة جديدة في البرنامج":"رفض حاجة جديدة في البرنامج",{target:PL.name,info:c.n});toast(ok?"اتضافت للبرنامج":"اترفضت");drawPlan()}
function pfProgress(){const s=PL.s;return `<div class="pf-goals">${[0,1,2,3].map(i=>`<label class="f">Goal ${i+1}<input data-pfg="${i}" value="${pfE(s.goals[i]||"")}" placeholder="مثلًا Pain / ROM flex / Walking"></label>`).join("")}</div>
  <div class="list">${s.notes.map((r,i)=>`<div class="pf-note"><div class="sec-title" style="margin:0"><b>#${i+1}</b><input type="date" data-pfn="date" data-i="${i}" value="${pfE(r.date||"")}" style="width:auto"><span class="sub">${pfE(r.name||"")}</span></div>
    <div class="pf-prog">${[0,1,2,3].map(j=>`<input data-pfn="g${j}" data-i="${i}" value="${pfE((r.g||[])[j]||"")}" placeholder="${pfE(s.goals[j]||`Goal ${j+1}`)}">`).join("")}</div>
    <textarea data-pfn="note" data-i="${i}" rows="2" placeholder="Notes">${pfE(r.note||"")}</textarea></div>`).join("")||`<p class="sub">لسه مفيش Progress Note.</p>`}</div>
  <button class="btn sm teal" data-act="pfNoteAdd">+ زوّد Progress Note النهارده</button>`}
function drawPlan(){const d=PL.d,s=PL.s,cm=d.comments||[],ch=(d.changes||[]).slice(-15).reverse();const tab=PL.tab,cnt=r=>Object.keys(s.sel).filter(k=>k.startsWith(r+".")&&s.sel[k].on).length;
  const tabs=[["up",`Upper (${cnt("up")})`],["low",`Lower (${cnt("low")})`],["prog",`Progress Note (${s.notes.length})`],["hep",`تمارين البيت (${Object.values(s.hep.items).filter(v=>v.on).length})`],["trk",`التحسن (${(d.track||[]).length})`],["cm",`كومنتات (${cm.length})`]];
  let body="";if(tab==="up"||tab==="low")body=`${pfZoomBar()}<div class="pp-wrap" id="pp_wrap">${PL.edit?`<div class="pp-paper" id="pp_paper" style="zoom:${pfZ()}">${pfRegionEdit(tab)}${pfAgentsEdit()}</div>`:`<div class="pp-fin" id="pp_paper" style="width:${PF_FIN_W}px;zoom:${pfZ()}">${pfFinalPaper()}</div>`}</div>`;
  else if(tab==="prog")body=pfProgress();
  else if(tab==="hep")body=hepTab();
  else if(tab==="trk")body=trkTab();
  else body=`<div class="list">${cm.map(c=>`<div class="row" style="cursor:default;grid-template-columns:1fr"><span class="t"><b>${esc(c.name||"")}</b> <span class="sub">${esc(fmtAt(c.at))}</span></span><span class="m" style="white-space:pre-wrap">${esc(c.text)}</span></div>`).join("")||`<p class="sub">مفيش كومنتات لسه.</p>`}</div>
    <label class="f">اكتب كومنت<textarea id="pl_c" rows="3" placeholder="مثلًا: العيان اتحسن في الثني، زودت التقوية"></textarea></label><button class="btn teal" data-act="planComment">ابعت الكومنت</button>
    ${ch.length?`<details style="margin-top:12px"><summary style="cursor:pointer" class="sub">التعديلات اللي حصلت (${(d.changes||[]).length})</summary><div class="list">${ch.map(c=>`<div class="row" style="cursor:default;grid-template-columns:1fr"><span class="t">${esc(c.name)} <span class="sub">${esc(fmtAt(c.at))}</span></span><span class="m">${esc(c.what)}</span></div>`).join("")}</div></details>`:""}`;
  const sh=document.querySelector("#sheetRoot .sheet"),sc=sh?.scrollTop||0,sc2=sh?.parentElement?.scrollTop||0,same=document.getElementById("pf_body")&&PL._t===tab&&PL._e===PL.edit,ow=document.getElementById("pp_wrap"),wl=ow?.scrollLeft||0,wt=ow?.scrollTop||0;PL._t=tab;PL._e=PL.edit;
  openSheet(`البرنامج · ${PL.name}`,`<style>.sheet>*{min-width:0}#pf_body{max-width:100%;overflow:hidden}.pp-wrap{max-width:100%;max-height:52vh;max-height:52dvh;touch-action:pan-x pan-y;overflow:auto;border-radius:10px;background:#dfe5ee;padding:8px;-webkit-overflow-scrolling:touch}
.pp-paper{width:960px;background:#fff;color:#14213D;padding:14px 16px;box-shadow:0 2px 10px rgba(0,0,0,.15);font:13px/1.35 Arial,Helvetica,sans-serif}
.pp-title{font-weight:700;font-size:15px;margin-bottom:6px}
.pp-row{display:grid;grid-template-columns:150px 1fr;border:1px solid #556;border-bottom:0}.pp-row:last-of-type{border-bottom:1px solid #556}
.pp-cat{background:#e2e6ec;font-weight:700;display:flex;align-items:center;padding:6px;border-inline-end:1px solid #556}
.pp-cells{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 8px;padding:5px 6px}
.pp-it{padding:2px 2px;border-radius:5px}.pp-it.on{background:#e8eefc}.pp-it.pend{outline:1px dashed #c58a1d}
.pp-it label,.pp-n label{display:flex;gap:6px;align-items:flex-start;cursor:pointer}.pp-it input[type=checkbox],.pp-n input[type=checkbox]{width:15px;height:15px;margin:1px 0 0;flex:none;accent-color:#2A4288}
.pp-it.on span,.pp-ex tr.on .pp-n span{font-weight:700}
.pp-rl{display:inline-flex;gap:2px;margin:2px 0 0 20px}.pp-rl button{font:700 11px Arial;border:1px solid #99a;background:#fff;border-radius:4px;padding:1px 5px;color:#334}.pp-rl button.on{background:#2A4288;color:#fff;border-color:#2A4288}
.pp-in{display:block;width:calc(100% - 20px);margin:2px 0 0 20px;font:12px Arial;padding:2px 4px;border:1px solid #bbc;border-radius:4px;min-height:0;background:#fff;color:#111}
.pp-pend{display:flex;gap:4px;align-items:center;flex-wrap:wrap;font:600 11px var(--f-body);color:#9a6408;margin:2px 0 0 20px}
.pp-ex{width:100%;border-collapse:collapse;margin-top:8px;table-layout:fixed}.pp-ex th,.pp-ex td{border:1px solid #556;padding:3px 4px;font-size:12.5px;vertical-align:middle;background:transparent;color:#14213D;white-space:normal;text-align:start}
.pp-ex th{background:#e2e6ec;text-align:center}.pp-ex th:nth-child(2){width:210px}.pp-ex th:nth-child(3),.pp-ex th:nth-child(4),.pp-ex th:nth-child(5){width:78px}.pp-ex .pp-g{width:26px;background:#e2e6ec;text-align:center;font-weight:700}.pp-ex .pp-g span{writing-mode:vertical-rl;transform:rotate(180deg)}
.pp-ex tr.on td{background:#f1f4fd}.pp-ex td .pp-in{margin:0;width:100%}.pp-paper input{box-sizing:border-box}.pp-pend{direction:rtl;justify-content:flex-end}
.pp-step{display:flex;align-items:center;gap:2px}.pp-step button{width:20px;height:22px;border:1px solid #99a;background:#fff;border-radius:4px;font:700 13px Arial;padding:0;color:#2A4288}.pp-step input{width:100%;min-width:0;text-align:center;font:12px Arial;padding:2px;border:1px solid #bbc;border-radius:4px;min-height:0;background:#fff;color:#111}
.pp-paper .pf-add{display:flex;gap:6px;margin:4px 0;grid-column:1/-1}.pp-paper .pf-add input{font:12px Arial;padding:3px 6px;min-height:0;max-width:240px;background:#fff;color:#111}
.pp-mode{margin:2px 0 8px}
.fp-page{background:#fff;color:#14213D;border:1.5px solid #2A4288;outline:.6px solid #2A4288;outline-offset:-5px;padding:18px 18px 22px;border-radius:2px;font:14px/1.5 Arial,Helvetica,sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.12)}
.fp-head{display:flex;justify-content:space-between;gap:10px;border-bottom:1.5px solid #2A4288;padding-bottom:8px;margin-bottom:10px}.fp-head b{display:block;font-size:19px}.fp-head span{display:block;font-size:12px;color:#556}
.fp-meta{text-align:end}.fp-meta b{font-family:var(--f-body)}
.fp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}.fp-box{border:1px solid #c9d2e3;border-radius:8px;padding:8px 10px}.fp-box b{color:#2A4288;font-size:13.5px}.fp-box b span{font-weight:400;color:#667;font-size:12px}
.fp-box ul{margin:4px 0 0;padding-inline-start:18px}.fp-box li{margin:1px 0}.fp-box i{color:#556;font-size:12px}
.fp-sec{margin:12px 0 4px;background:#e2e7f1;padding:3px 8px;font-weight:700;border-radius:4px}
.fp-page,.fp-page *{color-scheme:light}.fp-page .fp-tbl td{background:#fff!important;color:#14213D!important}.fp-page .fp-tbl th{background:#eef1f7!important;color:#14213D!important}.fp-page .fp-tbl tr{background:#fff!important}
.fp-tbl{width:100%;border-collapse:collapse}.fp-tbl th,.fp-tbl td{border:1px solid #9aa6bd;padding:4px 6px;font-size:13px;background:transparent;color:#14213D;text-align:center;white-space:normal}.fp-tbl td:first-child,.fp-tbl th:first-child{text-align:start}.fp-tbl th{background:#eef1f7}.fp-tbl small{color:#667}
.fp-goals{display:flex;flex-wrap:wrap;gap:4px 16px}.fp-notes{white-space:pre-wrap}
.pf h4{margin:12px 0 4px;padding:4px 8px;background:var(--line,#e6ebf3);border-radius:6px;font-size:14px}.pf .pf-g{font-weight:700;margin:6px 0 2px;color:var(--acc,#2b3f86)}.pf-grid{display:grid;gap:4px}.pf-it{border:1px solid var(--line,#e2e8f0);border-radius:8px;padding:6px 8px}.pf-it.on{border-color:var(--acc,#2b3f86);background:rgba(43,63,134,.06)}.pf-it label{display:flex;gap:8px;align-items:center;cursor:pointer;font-weight:600}.pf-it input[type=checkbox]{width:18px;height:18px}.pf-sub{margin-top:6px}.pf-prog{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}.pf-prog input,.pf-sub{min-width:0;font-size:16px;padding:6px}.pf-ul{margin:0;padding-inline-start:18px}.pf-tbl{overflow-x:auto}.pf-tbl table{border-collapse:collapse;width:100%;font-size:13px}.pf-tbl td,.pf-tbl th{border:1px solid var(--line,#d5dbe5);padding:4px 6px;text-align:start}.pf-goals{display:grid;grid-template-columns:1fr 1fr;gap:6px}.pf-add{display:flex;gap:6px;margin-top:6px}.pf-add input{flex:1;min-width:0;font-size:16px;padding:6px}.pf-note{border:1px solid var(--line,#e2e8f0);border-radius:8px;padding:8px;margin-bottom:6px;display:grid;gap:6px}@media(max-width:420px){.pf-prog{grid-template-columns:1fr 1fr}}</style>
  ${d.updatedAt?`<p class="sub" style="margin:0">آخر تعديل: ${esc(d.updatedName||"")} · ${esc(fmtAt(d.updatedAt))}</p>`:""}
  <button class="btn sm" data-act="patFile" data-id="${PL.pid}" data-name="${pfE(PL.name)}" style="margin:4px 0;gap:6px">${ico("folder")}ملف العيان الكامل</button>
  ${pfPendBox()}
  <label class="f">Diagnosis<input id="pl_dx" dir="ltr" value="${pfE(s.dx)}" ${PL.edit?"":"readonly"} placeholder="مثلًا Lt knee OA"></label>
  ${pgBar()}
  <div class="seg" style="margin:6px 0;flex-wrap:wrap">${tabs.map(([k,l])=>`<button class="btn sm ${tab===k?"primary":""}" data-act="pfTab" data-id="${k}">${l}</button>`).join("")}</div>
  ${tab==="up"||tab==="low"?`<div class="seg pp-mode"><button class="btn sm ${PL.edit?"primary":""}" data-act="pfEdit">الورقة كاملة (علّم)</button><button class="btn sm ${!PL.edit?"primary":""}" data-act="pfView">الورقة النهائية</button></div>`:""}
  <div class="pf" id="pf_body" dir="ltr" style="text-align:left">${body}</div>
  ${tab==="up"||tab==="low"?`<label class="f">Other / ملاحظات<textarea id="pl_other" rows="2" ${PL.edit?"":"readonly"}>${pfE(s.other)}</textarea></label>`:""}
  <div class="err" id="formErr"></div>
  ${tab!=="cm"&&tab!=="trk"?`<div class="bar" style="position:sticky;bottom:0;background:var(--bg,#f4f7fb);padding:8px 0">${(tab==="up"||tab==="low")&&PL.d.updatedAt?`<button class="btn" data-act="${PL.edit?"planPdf":"planFinalPdf"}">${PL.edit?"PDF الورقة كاملة":"PDF الورقة النهائية"}</button>`:""}${tab==="prog"&&PL.d.updatedAt?`<button class="btn" data-act="planPdf">PDF</button>`:""}<button class="btn primary" data-act="planSave">حفظ</button></div>`:""}`,
  root=>{pfPinch();if(same){const w=document.getElementById("pp_wrap");if(w){w.scrollLeft=wl;w.scrollTop=wt}const s2=document.querySelector("#sheetRoot .sheet");if(s2)s2.scrollTop=sc;root.scrollTop=sc;if(root.parentElement)root.parentElement.scrollTop=sc2}root.addEventListener("input",pfInput);root.addEventListener("change",pfInput)})}
function pgBar(){const d=PL.d,L=pgList(d),cur=L.find(x=>x.id===PL.pg)||{id:PL.pg,title:"البرنامج",status:"active"},own=S.role==="owner",old=L.filter(x=>x.id!==PL.pg);
  const closed=cur.status==="closed",req=cur.closeReq&&!closed,act=pgActive(d).find(x=>x.id!==PL.pg);
  return `<div class="note" style="padding:8px 10px;margin:4px 0"><div class="bar" style="gap:6px;flex-wrap:wrap"><b class="grow">${esc(cur.title)}${cur.start?` <span class="sub">· من ${esc(dmy(cur.start))}</span>`:""}${closed?` <span class="chip">قديم · خلص</span>`:""}</b>
    <button class="btn sm" data-act="pfPgRename">غيّر الاسم</button>
    ${closed?"":own?`<button class="btn sm" data-act="pfPgClose">${req?"وافق على القفل":"قفل البرنامج (خلص)"}</button>${req?`<button class="btn sm" data-act="pfPgKeep">ارفض القفل</button>`:""}`:req?`<span class="chip c-warn">طلبت قفله، مستني د. محي</span>`:`<button class="btn sm" data-act="pfPgAsk">اطلب قفله (خلص)</button>`}</div>
    ${closed?`<div class="sub" style="margin-top:4px">البرنامج ده قديم${cur.closedWhy?` (${esc(cur.closedWhy)})`:""}، متحفوظ بكومنتاته وتحسّنه. ${act?`البرنامج الشغال دلوقتي «${esc(act.title)}» <button class="btn sm" data-act="pfPg" data-id="${act.id}">افتحه</button>`:"لو العيان رجع، بيتعمل كشف وبرنامج جديد للفترة الجديدة."}</div>`:""}
    ${req?`<div class="sub" style="margin-top:4px">طلب قفل من ${esc(cur.closeReq.name||"")}${cur.closeReq.note?`: ${esc(cur.closeReq.note)}`:""}</div>`:""}
    ${old.length&&!closed?`<details style="margin-top:6px"><summary class="sub" style="cursor:pointer">البرامج القديمة في ملفه (${old.length})</summary><div class="list" style="margin-top:4px">${old.map(x=>`<button class="row" data-act="pfPg" data-id="${x.id}"><span class="t">${esc(x.title)}</span><span class="end sub">${x.start?esc(dmy(x.start)):""}${x.closedAt?` ← ${esc(dmy(new Date(x.closedAt).toISOString().slice(0,10)))}`:""}</span></button>`).join("")}</div></details>`:""}
    ${PL.pgForm?`<div class="bar" style="gap:6px;margin-top:8px"><input id="pg_in" class="grow" value="${esc(PL.pgForm==="rename"?cur.title:"")}" placeholder="${PL.pgForm==="ask"?"اكتب سطر: مثلاً اتحسن تماماً، الألم 1 من 10":"اسم البرنامج، مثلاً: الإيد الشمال"}"><button class="btn sm primary" data-act="pfPgForm">${PL.pgForm==="ask"?"ابعت الطلب":"احفظ الاسم"}</button><button class="btn sm" data-act="pfPgFormX">إلغاء</button></div>`:""}</div>`}
function pfPgForm(){const v=val("pg_in").trim(),f=PL.pgForm;if(f==="ask")return pfPgClose("ask",v);if(f==="new")return pfPgNew(v);return pfPgRename(v)}
function pgDirty(){return pfDiff(PL.orig,PL.s).length>0}
async function pfPgGo(id){if(id===PL.pg)return;if(pgDirty())return toast("احفظ التعديلات الأول، وبعدين افتح البرنامج التاني");PL.tab=null;sheetPlan(PL.pid,PL.name,PL.d,id)}
async function pfPgNew(t){if(pgDirty())return toast("احفظ التعديلات الأول");const id="p"+Date.now().toString(36);PL.pgForm=null;
  const meta={title:t.trim()||"برنامج جديد",status:"active",start:today(),by:S.mySid||S.role,byName:meName(),createdAt:Date.now()};
  await pgWrite(PL.pid,id,meta,{pid:PL.pid,name:PL.name});PL.d={...PL.d,progs:{...(PL.d.progs||{}),[id]:meta}};toast("اتعمل برنامج جديد، علّم على التمارين");sheetPlan(PL.pid,PL.name,PL.d,id)}
async function pfPgRename(t){PL.pgForm=null;if(!t.trim())return drawPlan();await pgMeta(PL.pid,PL.pg,{title:t.trim()});
  if(PL.pg==="main")PL.d.pmain={...(PL.d.pmain||{}),title:t.trim()};else PL.d.progs[PL.pg]={...PL.d.progs[PL.pg],title:t.trim()};drawPlan()}
/* closing: the doctor asks, the owner closes (or answers the request); closeN on the plan lets the owner's home list the requests */
async function pgSetClose(pid,d,pg,how,note,byExam){const at=Date.now(),me=meName();let meta,t=pgTitle(d,pg);
  if(how==="ask")meta={closeReq:{by:S.mySid||S.role,name:me,at,note:note||""}};else if(how==="close")meta={status:"closed",closedAt:at,closedBy:S.mySid||S.role,closedByName:me,closeReq:null,...(byExam?{closedWhy:note||""}:{})};
  else if(how==="keep")meta={closeReq:null};else meta={status:"active",closedAt:null,closeReq:null,reopenedAt:at,reopenedBy:me};
  const nd=JSON.parse(JSON.stringify(d||{}));if(pg==="main")nd.pmain={...(nd.pmain||{}),...meta};else{nd.progs=nd.progs||{};nd.progs[pg]={...(nd.progs[pg]||{}),...meta}}
  const ch={by:S.mySid||S.role,name:me,at,what:{ask:"طلب يقفل",close:"قفل",keep:"رفض قفل",open:"فتح تاني"}[how]+` برنامج «${t}»`};
  await pgMeta(pid,pg,meta,{closeN:pgCloseN(nd),changes:firebase.firestore.FieldValue.arrayUnion(ch)});
  if(how==="ask")alertOwner(`${me} عايز يقفل برنامج`,`${nd.name||""}: «${t}»${note?` · ${note}`:""} · مستني موافقتك`,4);
  if(isAdmin()&&S.patients[pid]&&!!S.patients[pid].prog!==progOn(nd))S.db.doc("patients/"+pid).update({prog:progOn(nd)}).catch(()=>{});
  delete TRKC[pid];return nd}
async function pfPgClose(how,note){if(pgDirty())return toast("احفظ التعديلات الأول");PL.pgForm=null;
  if(how==="open")for(const x of pgActive(PL.d))if(x.id!==PL.pg)PL.d=await pgSetClose(PL.pid,PL.d,x.id,"close","اتفتح برنامج قديم بداله",true);
  PL.d=await pgSetClose(PL.pid,PL.d,PL.pg,how,note);toast({ask:"الطلب اتبعت لد. محي",close:"البرنامج اتقفل",keep:"اترفض القفل",open:"البرنامج اتفتح تاني"}[how]);sheetPlan(PL.pid,PL.name,PL.d,PL.pg)}
function pfInput(e){const x=e.target,s=PL.s;if(x.dataset.hep){if(x.dataset.hep==="on"&&e.type!=="change")return;if(hepInput(x)==="redraw")drawPlan();return}if(x.id==="pl_dx"){s.dx=x.value;return}if(x.id==="pl_other"){s.other=x.value;return}
  if(x.dataset.pfg!=null){s.goals[+x.dataset.pfg]=x.value;return}
  if(x.dataset.pfn){const r=s.notes[+x.dataset.i];if(!r)return;const f=x.dataset.pfn;if(f[0]==="g"&&f.length===2){r.g=r.g||["","","",""];r.g[+f[1]]=x.value}else r[f]=x.value;return}
  const k=x.dataset.k,f=x.dataset.pf;if(!k||!f)return;const v=s.sel[k]=s.sel[k]||{};
  if(f==="on"){if(e.type!=="change")return;v.on=x.checked;if(!x.checked){delete s.sel[k];s.custom=(s.custom||[]).filter(c=>(c.c==="ag"?`ag.${c.n}`:c.c==="ex"?`${c.r}.ex.Other.${c.n}`:`${c.r}.${c.c}.${c.n}`)!==k)}drawPlan();return}
  if(f[0]==="p"&&f.length===2){v.p=v.p||["","","",""];v.p[+f[1]]=x.value}else v[f]=x.value}
function pfDiff(a,b){const out=[],keys=new Set([...Object.keys(a.sel),...Object.keys(b.sel)]);
  for(const k of keys){const o=a.sel[k],n=b.sel[k];const on1=!!o?.on,on2=!!n?.on;if(!on1&&on2)out.push(`زوّد ${pfLabel(k,n)}`);else if(on1&&!on2)out.push(`شال ${pfLabel(k,o)}`);
    else if(on1&&on2){const f=v=>JSON.stringify([v.side||"",v.note||"",v.area||"",v.time||"",v.sets||"",v.reps||"",v.kg||"",...(v.p||[]).map(x=>x||"")].join("|"));if(f(o)!==f(n)){const pi=[0,1,2,3].filter(i=>((o.p||[])[i]||"")!==((n.p||[])[i]||""));out.push(pi.length&&f({...o,p:[]})===f({...n,p:[]})?`${pfName(k)}: Progress ${pi.map(i=>i+1).join("،")}`:`عدّل ${pfLabel(k,n)}`)}}}
  const nc=(b.custom||[]).filter(x=>!(a.custom||[]).some(o=>o.n===x.n&&o.c===x.c&&o.r===x.r));if(nc.length)out.push(`طلب يضيف: ${nc.map(x=>x.n).join("، ")}`);
  if(a.dx!==b.dx)out.push("عدّل Diagnosis");if(a.other!==b.other)out.push("عدّل الملاحظات");if(JSON.stringify(a.goals)!==JSON.stringify(b.goals))out.push("عدّل الـGoals");
  if(JSON.stringify({i:(a.hep||{}).items||{},n:(a.hep||{}).note||"",x:(a.hep||{}).sex||""})!==JSON.stringify({i:b.hep.items,n:b.hep.note||"",x:b.hep.sex||""})){const on=Object.keys(b.hep.items).filter(k=>b.hep.items[k].on);out.push(`تمارين البيت: ${on.map(k=>HEPI[k]?.n||k).join("، ")||"اتشالت"}`)}
  if(b.notes.length>a.notes.length)out.push(`زوّد Progress Note #${b.notes.length}`);else if(JSON.stringify(a.notes)!==JSON.stringify(b.notes))out.push("عدّل Progress Note");
  return out}
async function planSave(){const s=PL.s;s.notes=s.notes.filter(r=>r.date||r.note||(r.g||[]).some(Boolean));const diff=pfDiff(PL.orig,s);
  if(!diff.length&&JSON.stringify(PL.orig)!==JSON.stringify(s))diff.push(JSON.stringify(PL.orig.custom||[])!==JSON.stringify(s.custom||[])?"عدّل الإضافات":"تعديلات في البرنامج");
  if(!diff.length){const pn=(s.custom||[]).filter(x=>x.pending).length;if(pn&&S.role==="owner")return setErr(`فيه ${pn} حاجة مستنية موافقتك فوق، دوس «وافق».`);toast("✓ محفوظ، كل حاجة متسجّلة");return planDone()}
  const me=meName(),at=Date.now(),ch={by:S.mySid||S.role,name:me,at,what:diff.slice(0,12).join(" · ")+(diff.length>12?` · و${diff.length-12} كمان`:"")};
  const pendN=(s.custom||[]).filter(x=>x.pending).length,newPend=(s.custom||[]).filter(x=>x.pending&&!(PL.orig.custom||[]).some(o=>o.n===x.n&&o.c===x.c&&o.r===x.r));
  if(newPend.length)alertOwner(`${me} عايز يضيف للبرنامج`,`${PL.name}: ${newPend.map(x=>x.n).join("، ")} · مستني موافقتك`,4);
  if(pgList(PL.d).length>1||PL.pg!=="main")ch.what=`«${pgTitle(PL.d,PL.pg)}»: `+ch.what;
  const C={sel:s.sel,goals:s.goals,notes:s.notes,dx:s.dx,other:s.other,custom:s.custom||[],hep:s.hep},oth=pgList(PL.d).filter(x=>x.id!==PL.pg).reduce((n,x)=>n+(pgData(PL.d,x.id).custom||[]).filter(c=>c.pending).length,0);
  const top={pid:PL.pid,name:PL.name,pendN:pendN+oth,updatedAt:at,updatedBy:S.mySid||S.role,updatedName:me,...(PL.d.createdAt?{}:{createdAt:at,createdName:me}),changes:firebase.firestore.FieldValue.arrayUnion(ch)};
  await pgWrite(PL.pid,PL.pg,C,top); // whole fields: with a deep merge a removed exercise came back
  const nd=JSON.parse(JSON.stringify(PL.d));if(PL.pg==="main")Object.assign(nd,C);else{nd.progs=nd.progs||{};nd.progs[PL.pg]={...(nd.progs[PL.pg]||{}),...C}}const PB=nd;
  if(isAdmin()&&S.patients[PL.pid]&&!!S.patients[PL.pid].prog!==progOn(PB))S.db.doc("patients/"+PL.pid).update({prog:progOn(PB)}).catch(()=>{});
  if(S.role!=="owner")alertOwner(`${me} عدّل البرنامج`,`${PL.name}: ${diff.length} تعديل`,3);
  toast("البرنامج اتحفظ ✓");planDone()}
/* حفظ = save and close the program, for everyone */
function planDone(){if(PL?.pid)delete TRKC[PL.pid];if(PLAN_BACK){const id=PLAN_BACK;PLAN_BACK=null;closeSheet();render();apptEnd(id);return}closeSheet();if(S.role==="doctor"){S.tab=defaultTab();render();window.scrollTo(0,0)}else render()}
async function planComment(){const text=val("pl_c").trim();if(!text)return setErr("اكتب الكومنت الأول");const me=meName();
  await S.db.doc("plans/"+PL.pid).set({pid:PL.pid,name:PL.name,comments:firebase.firestore.FieldValue.arrayUnion({id:randId(),by:S.mySid||S.role,name:me,at:Date.now(),text}),lastCommentAt:Date.now()},{merge:true});
  if(S.role!=="owner")alertOwner(`كومنت جديد من ${me}`,`على برنامج ${PL.name}`,3);toast("الكومنت اتبعت ✓");if(S.role==="doctor"){closeSheet();S.tab=defaultTab();render();window.scrollTo(0,0)}else await sheetPlan(PL.pid,PL.name)}
/* package almost over: tell the desk while the patient is still inside */
function renewChip(a){if(!a.patientId||["cancelled","noshow"].includes(a.status))return "";let i;const v=S.visits[a.id];
  if(v||a.confirmed){const k=(S.patients[a.patientId]?.packs||[]).find(k=>k.id===(v?.packId||a.packId));if(!k)return "";i={packId:k.id,left:Math.max(0,k.sessions-(k.used||0))}} /* done today: what's left now */
  else i=sessionInfo(a.patientId,a.kind,a.id,a.date,a.time||"",a.typeId);if(!i?.packId||i.left==null||i.left>2)return "";
  const p=S.patients[a.patientId];if((p?.packs||[]).some(k=>k.id!==i.packId&&(k.used||0)<k.sessions&&!k.refund))return ""; /* already has the next one */
  return `<button class="chip c-warn" data-act="sellPack" data-id="${a.patientId}" style="border:0;cursor:pointer">${i.left===0?"آخر جلسة في الباكدج · جدّدله ›":`فاضل ${i.left} بعدها · كلّمه على التجديد ›`}</button>`}
/* the Program Sheet as a PDF, laid out like the paper: landscape, boxes ticked, sides and progress written in */
async function pfPdf(){await loadScript("vendor/jspdf.umd.min.js");const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a4",orientation:"landscape"});
  const [fr,fb]=await Promise.all([b64("fonts/Amiri-Regular.ttf"),b64("fonts/Amiri-Bold.ttf")]);d.addFileToVFS("ar.ttf",fr);d.addFont("ar.ttf","ar","normal");d.addFileToVFS("arb.ttf",fb);d.addFont("arb.ttf","ar","bold");
  let wm=null;try{wm=await imgData("icons/watermark.png")}catch(e){}
  const PW=297,PH=210,L=8,R=PW-8,W=R-L,s=PL.s,sel=s.sel;let pg=0;
  const deco=()=>{if(pg++)d.addPage();if(wm){const w=95,h=w*wm.h/wm.w;try{d.setGState(new d.GState({opacity:.3}))}catch(e){}d.addImage(wm.d,"PNG",(PW-w)/2,(PH-h)/2,w,h,undefined,"FAST");try{d.setGState(new d.GState({opacity:1}))}catch(e){}}};
  const box=(x,y,on)=>{d.setDrawColor(40);d.setLineWidth(0.25);d.rect(x,y-2.4,2.6,2.6);if(on){d.setLineWidth(0.5);d.line(x+0.4,y-1.1,x+1.1,y-0.2);d.line(x+1.1,y-0.2,x+2.4,y-2.2);d.setLineWidth(0.25)}};
  const txt=(t,x,y,o={})=>{d.setFont("helvetica",o.b?"bold":"normal");d.setFontSize(o.s||7.5);d.text(String(t),x,y,o.al?{align:o.al}:undefined)};
  const head=(title)=>{deco();d.setFont("ar","bold");d.setFontSize(12);d.text(`الاسم: ${PL.name}`,R,9,{align:"right"});txt(`•  ${title}`,L+2,9,{b:1,s:10});
    if(s.dx){txt(`Diagnosis: ${s.dx}`,L+95,9,{s:8.5})}return 12};
  const itemTxt=(k,n)=>{const v=sel[k];if(!v?.on||pfPend(k))return n;return n+(v.side?` [${v.side==="Both"?"Rt+Lt":v.side}]`:"")+(v.note?` [${v.note}]`:"")};
  const region=(r)=>{const R_=PF[r];let y=head(R_.title);const lw=40,cw=(W-lw)/4,lh=3.6;
    for(const [c,t] of PF_CATS){const L_=pfList(r,c).map(x=>x.n);const per=Math.ceil(L_.length/4),cols=[0,1,2,3].map(i=>L_.slice(i*per,(i+1)*per));
      const rows=Math.max(1,...cols.map(cl=>cl.reduce((a,n)=>a+d.splitTextToSize(itemTxt(`${r}.${c}.${n}`,n),cw-6).length,0)));const h=rows*lh+2;
      d.setFillColor(226,230,236);d.rect(L,y,lw,h,"F");d.setDrawColor(60);d.rect(L,y,W,h);txt(t,L+2,y+h/2+1.2,{b:1,s:9});
      cols.forEach((cl,i)=>{const x=L+lw+i*cw;d.line(x,y,x,y+h);let yy=y+lh;for(const n of cl){const k=`${r}.${c}.${n}`,on=pfOn(k);box(x+1.5,yy,on);const ls=d.splitTextToSize(itemTxt(k,n),cw-6);ls.forEach((l,j)=>txt(l,x+5,yy+j*lh,{b:on}));yy+=ls.length*lh}});y+=h}
    /* exercise table */
    const EXG=pfExGroups(r),nEx=EXG.reduce((a,[,x])=>a+x.length,0),gw=7,ew=40,pw=(W-gw-ew)/4,rh=Math.min(5.6,(PH-8-y-5-(r==="low"?(s.other?20:15):0))/nEx);d.setFillColor(226,230,236);d.rect(L,y,W,5,"F");d.rect(L,y,W,5);txt("Exercise",L+2,y+3.6,{b:1,s:9});
    for(let i=0;i<4;i++){const x=L+gw+ew+i*pw;d.line(x,y,x,y+5);txt(`Progress ${i+1}`,x+pw/2,y+3.6,{b:1,s:9,al:"center"})}y+=5;
    for(const [g,Ls] of EXG){const y0=y;for(const n of Ls){const k=`${r}.ex.${g}.${n}`,v=sel[k],on=pfOn(k);d.rect(L+gw,y,W-gw,rh);box(L+gw+1.5,y+rh/2+1.2,on);txt(on&&pfDose(v)?`${n}  [${pfDose(v)}]`:n,L+gw+5,y+rh/2+1.2,{b:on,s:on&&pfDose(v)?6.5:7.5});
        for(let i=0;i<4;i++){const x=L+gw+ew+i*pw;d.line(x,y,x,y+rh);const t=(v?.p||[])[i]||"";if(t)txt(d.splitTextToSize(t,pw-2)[0],x+1.2,y+rh/2+1.2,{s:7})}y+=rh}
      d.setFillColor(226,230,236);d.rect(L,y0,gw,y-y0,"FD");
      if(g){d.setFont("helvetica","bold");d.setFontSize(7);d.setFillColor(226,230,236);d.rect(L,y0,gw,y-y0,"FD");d.text(g,L+gw/2+1.2,(y0+y)/2+d.getTextWidth(g)/2,{angle:90})}}
    return y};
  region("up");let y=region("low");
  /* physical agents */
  const AG=pfAgents(),aw=[30,...AG.map(n=>Math.max(30,Math.min(40,6+n.length*1.6)))],ax=L+(W-aw.reduce((a,b)=>a+b,0))/2;y+=4;const rowA=(cells,yy,b)=>{let x=ax;cells.forEach((c,i)=>{if(i===0){d.setFillColor(226,230,236);d.rect(x,yy,aw[i],4.5,"FD")}else d.rect(x,yy,aw[i],4.5);
      if(c&&c.box!=null){box(x+1.5,yy+3.5,c.box);txt(c.t,x+5,yy+3.4,{b:1,s:7.5})}else txt(c||"",x+1.5,yy+3.4,{b:b||i===0,s:7.5});x+=aw[i]})};
  if(y+14<=PH-2){rowA(["Physical Agents",...AG.map(n=>({t:n,box:!!sel[`ag.${n}`]?.on}))],y,1);rowA(["Area",...AG.map(n=>sel[`ag.${n}`]?.area||"")],y+4.5);rowA(["Time",...AG.map(n=>sel[`ag.${n}`]?.time||"")],y+9);y+=14}
  const oth=s.other;if(oth&&y+8<PH){d.setFont("ar","normal");d.setFontSize(9);d.text(`Other: ${oth}`,L,y+4)}
  /* progress note */
  deco();txt("Progress Note",PW/2,12,{b:1,s:11,al:"center"});const cw2=[9,20,36,36,36,36],nw=W-4-cw2.reduce((a,b)=>a+b,0);const cols=[...cw2,nw];let yy=15;const hx=L+2;
  const hdr=["","Date",...[0,1,2,3].map(i=>s.goals[i]?`${s.goals[i]}`:`Goal ${i+1}`),"Notes"];let x=hx;d.setFillColor(226,230,236);
  hdr.forEach((h,i)=>{d.setFillColor(226,230,236);d.rect(x,yy,cols[i],10,"FD");txt(d.splitTextToSize(h,cols[i]-2)[0],x+cols[i]/2,yy+6.2,{b:1,s:9,al:"center"});x+=cols[i]});yy+=10;
  const rows=Math.max(12,s.notes.length),rh=Math.min(14,(PH-yy-8)/rows);
  for(let i=0;i<rows;i++){const r_=s.notes[i]||{};x=hx;const cells=[String(i+1),r_.date?dmy(r_.date):"",...[0,1,2,3].map(j=>(r_.g||[])[j]||""),r_.note||""];
    cells.forEach((c,j)=>{if(j===0){d.setFillColor(226,230,236);d.rect(x,yy,cols[j],rh,"FD")}else d.rect(x,yy,cols[j],rh);
      const ar=/[؀-ۿ]/.test(c);const ls=d.splitTextToSize(c,cols[j]-2).slice(0,Math.max(1,Math.floor(rh/3.4)));
      if(ar){d.setFont("ar","normal");d.setFontSize(8.5);ls.forEach((l,k)=>d.text(l,x+cols[j]-1,yy+4+k*3.4,{align:"right"}))}else ls.forEach((l,k)=>txt(l,j===0?x+cols[j]/2:x+1,yy+4+k*3.4,{b:j===0,s:j===0?9:7.5,al:j===0?"center":undefined}));x+=cols[j]});yy+=rh}
  return d}
/* every PDF ends here: a screen with the file and buttons. The phone only lets share/open run straight from a tap,
   and making the file takes a few seconds, so sharing at the end of the work did nothing on the iPhone */
let PDFR=null;
function shareBlob(blob,name){pdfReady(blob,name)}
function pdfReady(blob,name,mime="application/pdf"){const isPdf=mime==="application/pdf";name=String(name||"file").replace(/[\\/:*?"<>|#&']/g,"").trim()||"file";if(isPdf&&!/\.pdf$/i.test(name))name+=".pdf";
  if(PDFR?.url)URL.revokeObjectURL(PDFR.url);const pb=new Blob([blob],{type:mime}),url=URL.createObjectURL(pb);PDFR={blob:pb,name,url,file:new File([pb],name,{type:mime})};
  let root=document.getElementById("pdfReady");if(!root){root=document.createElement("div");root.id="pdfReady";document.body.appendChild(root)}
  const canShare=!!(navigator.canShare&&navigator.canShare({files:[PDFR.file]}));
  root.innerHTML=`<style>#pdfReady{position:fixed;inset:0;z-index:9999;background:rgba(10,20,45,.72);display:flex;flex-direction:column;padding:calc(env(safe-area-inset-top) + 10px) 10px calc(env(safe-area-inset-bottom) + 10px)}
  #pdfReady .pr-box{background:#fff;color:#14213D;border-radius:16px;display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}
  #pdfReady .pr-top{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid rgba(0,0,0,.08)}#pdfReady .pr-top b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #pdfReady iframe{flex:1;width:100%;border:0;background:#e9edf3;min-height:0}#pdfReady .pr-bar{display:flex;flex-wrap:wrap;gap:8px;padding:10px 12px}#pdfReady .pr-bar .btn{flex:1 1 30%;justify-content:center}</style>
  <div class="pr-box"><div class="pr-top"><b>✓ ${isPdf?"الـ PDF جاهز":"الملف جاهز"} · ${esc(name)}</b><button class="btn sm" data-act="pdfClose">قفل</button></div>
  ${isPdf?`<iframe src="${url}#view=FitH" title="PDF"></iframe>`:`<p class="sub" style="flex:1;padding:16px">دوس «شارك» واختار Files أو Google Drive عشان تحفظ النسخة.</p>`}
  <div class="pr-bar">${canShare?`<button class="btn primary" data-act="pdfShare">شارك / اطبع / واتساب</button>`:""}${isPdf?`<button class="btn ${canShare?"":"primary"}" data-act="pdfOpen">افتحه</button>`:""}<button class="btn" data-act="pdfSave">نزّله</button></div></div>`;
  root.hidden=false}
async function pdfAct(a){const P=PDFR;if(!P)return;
  if(a==="pdfShare"){try{await navigator.share({files:[P.file],title:P.name})}catch(e){if(e?.name!=="AbortError")toast("المشاركة ما اشتغلتش، جرّب «افتحه»")}}
  else if(a==="pdfOpen"){const w=window.open(P.url,"_blank");if(!w)location.assign(P.url)}
  else if(a==="pdfSave"){const x=document.createElement("a");x.href=P.url;x.download=P.name;document.body.appendChild(x);x.click();x.remove();toast("اتنزّل")}
  else if(a==="pdfClose"){const r=document.getElementById("pdfReady");if(r){r.hidden=true;r.innerHTML=""}URL.revokeObjectURL(P.url);PDFR=null}}
async function planPdf(btn){const label=btn?.textContent;if(btn){btn.disabled=true;btn.textContent="بيجهّز…"}
  try{const d=await pfPdf();await shareBlob(d.output("blob"),`Program - ${PL.name}.pdf`)}catch(e){console.warn("pdf",e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}
  finally{if(btn){btn.disabled=false;btn.textContent=label}}}
/* how to use it: short steps, only the ones for whoever is logged in */
const GUIDE={
 secretary:[["الحجز",["من «الحجز» دوسي «+ حجز»، اكتبي اسم العيان، اختاري اليوم والساعة والدكتور ونوع الجلسة.","لو العيان عنده باكدج، رقم الجلسة بيتكتب لوحده (جلسة 5 من 12)."]],
  ["لما العيان يوصل",["في «جلسات اليوم» دوسي «وصل»، ولما يدخل للدكتور دوسي «دخل» واختاري الدكتور.","لو ظهر جنبه «فاضل 2 بعدها · كلّمه على التجديد» دوسي عليه وكلميه وهو لسه جوه."]],
  ["تأكيد الجلسات",["الدكتور بيسجل اللي عمله. لو ظهرت «فيه X جلسة مستنية تأكيدك» دوسي عليها.","لكل جلسة: اتأكدي من الدكتور والفلوس ودوسي حفظ، وهترجعي للستة لوحدك."]],
  ["الفلوس",["دفعة الباكدج لازم تبقى «على الباكدج» مش «الحساب كله». الشاشة بتختاره لوحدها، متغيريهوش إلا لو متأكدة.","«المرضى والكشف» ← «💰 عليهم فلوس»: ابعتي تذكير واتساب للمتأخرين، وبيتسجل إنك بعتي.","«📞 اختفوا»: اللي فاضلهم جلسات ومبقوش يجوا. ابعتيلهم أو احجزيلهم."]],
  ["آخر اليوم",["«دخل وخرج اليوم» ← «اقفل الخزنة»: اعدّي الدرج واكتبي الرقم، واكتبي اتسلّم كام لد. محي (صفر لو مشي بدري).","لو فيه فرق لازم تكتبي السبب. بعد القفل اليوم ده مبيتعدلش."]]],
 doctor:[["جلساتك",["في «جلساتي» بتلاقي العيانين بتوعك النهارده.","لما تبدأ مع العيان دوس «بدأت»، ولما تخلص دوس «خلصت». ريهام هتأكد الجلسة."]],
  ["البرنامج",["دوس «البرنامج» جنب العيان: تشوف البرنامج اللي اتكتبله (Upper / Lower).","«عدّل الفورم» عشان تعلّم أو تشيل حاجة، وتكتب الـProgress للتمارين، ودوس حفظ.","«Progress Note» ← «+ زوّد Progress Note النهارده» واكتب الـGoals والـNotes.","«كومنتات» ← اكتب رأيك في حالة العيان. د. محي بيوصله إشعار."]],
  ["مرتبي",["في آخر الشهر بيظهرلك مرتبك في «مرتبي»."]]],
 owner:[["كل يوم",["لو ظهر فوق «خزنة امبارح متقفلتش» اسأل ريهام.","إشعارات الموبايل بتقولك لما الخزنة تتقفل أو دكتور يعدّل برنامج."]],
  ["الحسابات",["«الحسابات والمرتبات»: دخل الشهر والمرتبات والمصروفات والإيجار والقسط. دوس على أي رقم يفتح تفاصيله.","«حسابات محتاجة مراجعة»: عيان الباكدج بتاعه مش مظبوط، افتح ملفه ودوس الزرار اللي في المربع الأحمر.","ملف أي عيان ← «كشف حساب»: كل حركة بتاريخها."]],
  ["آخر الشهر",["نزّل تقرير الشهر PDF، وبعدين اقفل الشهر عشان محدش يعدّل فيه.","«مرتبي» بيتنشر للدكاترة لوحده، ولو عايز تنشره بإيدك فيه زرار.","كل 3-7 أيام هيفكرك تاخد نسخة احتياطية، خدها."]],
  ["البرنامج",["ملف العيان ← «📋 البرنامج العلاجي»: علّم على اللي العيان هياخده وحدد الجنب Rt/Lt.","«PDF / طباعة» بيطلع نفس الورقة."]]]};
function sheetGuide(){const g=GUIDE[S.role]||GUIDE.doctor;const extra=S.role==="owner"?[["ريهام بتعمل إيه",GUIDE.secretary.flatMap(([,x])=>x).slice(0,4)]]:[];
  openSheet("إزاي أستخدم الأبلكيشن",[...g,...extra].map(([h,L])=>`<h3 style="margin:12px 0 6px">${esc(h)}</h3><ol style="margin:0;padding-inline-start:20px;display:grid;gap:6px">${L.map(x=>`<li>${esc(x)}</li>`).join("")}</ol>`).join("")+`<p class="sub" style="margin-top:14px">لو حاجة مش واضحة اسأل د. محي.</p>`)}
/* home exercise program: the doctor ticks exercises + dose, the patient gets each one with a YouTube video.
   Women: Ask Doctor Jo (a woman physio, one short video per exercise). Men: the owner pastes a male video per exercise in
   «مكتبة الفيديوهات»; until then the link opens a YouTube search on Bob & Brad (two men physios) for that exercise. */
const HEP_LIB=[
 ["Neck",[["chin","Chin Tucks","7rnlAVhAK-8"],["cflex","Isometric Neck Flexion","4rK-m6GvNCk"],["cext","Isometric Neck Extension","iCiOE7pKVRk"],["crot","Isometric Neck Rotation","tbNtU66KzmE"],["utst","Upper Trapezius Stretch","-r0eoFS7_5Q"],["levst","Levator Scapula Stretch","GSoXPJRnR6E"],["thrrot","Thoracic Rotation (Quadruped)","snzLuyYgbVI"],["breath","Breathing Exercises","-7-CAFhJn78"],["tmj","TMJ Exercises","SbJZXG4fsd4"]]],
 ["Shoulder",[["shiso","Shoulder Isometrics","qQjjc3UlKCY"],["sher","External Rotation (Band)","_UvmPNGtlPM"],["pys","Prone Y","Xgi0r1pYmvk"],["pws","Prone W","CgYUs74-j60"],["pis","Prone I","1nKcc5oeX9Q"],["hab","Horizontal Abduction (Band)","TJOkcqSMyMY"],["serr","Serratus Punch (Lying)","EA2DVgQ_J_U"],["serrb","Serratus Punch (Band)","Vn7ur-0O4CY"],["pecst","Chest Stretches","NePr1XKRTLU"],["rhst","Rhomboid Stretch","COdEWMyqWm8"]]],
 ["Elbow / Wrist / Hand",[["supro","Supination / Pronation","gHxGA4ZDOMo"],["wflex","Wrist Flexion","1BlJgwvPqAE"],["wrom","Wrist Flexion / Extension","MD-ddObx9QA"],["wdev","Radial / Ulnar Deviation","Qtv7XHinNjg"],["tglide","Finger Tendon Glides","grbacaaEwjg"],["mng","Median Nerve Glide","f0RHZ6bnhxg"],["ung","Ulnar Nerve Glide","UY97v4WxrzI"],["rng","Radial Nerve Glide","88A5qz38E2s"]]],
 ["Core / Back",[["bridge","Bridging","ytvP0oUDKYw"],["slbridge","Single Leg Bridge","9bl48SV62u4"],["plank","Plank","DoYPuzccR-M"],["splank","Side Plank","9dNL_mtObGQ"],["birddog","Bird Dog","kNH_caIpB5w"],["curlup","Diagonal Curl Up","f28DUxkF0rA"]]],
 ["Hip",[["slr","Straight Leg Raise","Ka19yzAlIGY"],["habd","Side Lying Hip Abduction","EwBJKBa4PKU"],["clam","Clamshell","O2KPabIoPPk"],["pext","Prone Hip Extension","kxmIfSC9aUk"],["sext","Standing Hip Extension","i4rmRxPBmkY"]]],
 ["Knee",[["qset","Quad Sets","au62CidApd0"],["laq","Seated Knee Extension","VuJZ6dqMf8M"],["kext","Knee Straightening","vhEaOeDotqE"],["hset","Hamstring Sets","NJv1hKZJsMY"],["hcurl","Standing Hamstring Curl","oWu8RxtWdGE"],["phcurl","Prone Hamstring Curl","lN6NUE2IpWI"],["squat","Squats","IaInMN_WZDM"],["csquat","Chair Squats","GIz1C3yfE1s"],["lunge","Lunges","YB0thmgIx8Q"]]],
 ["Ankle / Foot",[["heel","Heel Raises","J3qQrxPEhHA"],["slheel","Single Leg Calf Raise (Step)","d6Cv1qKF_Jk"],["a4way","Ankle 4-Way (Band)","bSgoNvcZGG4"],["dflex","Dorsiflexion (Band)","5YUh4lOQ2pI"],["ever","Eversion (Band)","xfrncpP5ONQ"],["inver","Inversion (Band)","50YDq8_OA_w"],["towel","Toe Towel Crunch","yELCLF0_Kvg"]]],
 ["Balance",[["slbal","Single Leg Balance","Dtgh2_LFkBQ"],["tandem","Tandem Stance","ra7tzlPxnsQ"]]],
 ["Stretches",[["hamst","Hamstring Stretch","wr_8aak4Wbc"],["hamstr","Hamstring Stretch (Strap)","Il1L75v6gq0"],["calfst","Calf Stretch","i1eJqJ3v3lQ"],["solst","Soleus Stretch","RCjNN6JfSmE"],["quadst","Quad Stretch","W98_kVhZ_sM"],["hfst","Hip Flexor Stretch","tsGPYSQbZx4"],["pirst","Piriformis Stretch","-g0nuyTHMrI"]]]];
const HEPI=Object.fromEntries(HEP_LIB.flatMap(([g,L])=>L.map(([id,n,f])=>[id,{id,n,f,g}])));
function hepUrl(id,sex){const it=HEPI[id],ov=(S.hepLib||{})[id]||{};if(!it)return "";
  if(sex==="m")return ov.m||`https://www.youtube.com/results?search_query=${encodeURIComponent(it.n+" exercise Bob and Brad")}`;
  return ov.f||`https://youtu.be/${it.f}`}
function hepSexDefault(pid){const g=S.patients?.[pid]?.gender;return g==="ذكر"?"m":g==="أنثى"?"f":""}
function hepTab(){const h=PL.s.hep,on=Object.keys(h.items).filter(k=>h.items[k].on);
  return `<div dir="rtl" style="text-align:right"><div class="bar" style="flex-wrap:wrap;gap:6px;align-items:center"><b>الفيديوهات:</b>${[["m","راجل 👨"],["f","ست 👩"]].map(([k,l])=>`<button class="btn sm ${h.sex===k?"primary":""}" data-act="hepSex" data-id="${k}">${l}</button>`).join("")}${S.role==="owner"?`<button class="btn sm ghost" data-act="hepLib">مكتبة الفيديوهات</button>`:""}</div>
  ${h.sentAt?`<p class="sub" style="margin:4px 0">اتبعتت للعيان ${esc(fmtAt(h.sentAt))}${h.sentName?` · ${esc(h.sentName)}`:""}</p>`:""}</div>
  ${HEP_LIB.map(([g,L])=>`<h4>${g}</h4><div class="pf-grid">${L.map(([id,n])=>{const v=h.items[id]||{};return `<div class="pf-it ${v.on?"on":""}"><label><input type="checkbox" data-hep="on" data-k="${id}" ${v.on?"checked":""}> ${esc(n)}</label>${v.on?`<input class="pf-sub" data-hep="dose" data-k="${id}" value="${esc(v.dose||"")}" placeholder="مثلًا 3×10 · مرتين في اليوم" dir="rtl">`:""}</div>`}).join("")}</div>`).join("")}
  <label class="f" dir="rtl" style="text-align:right">ملاحظة للعيان<textarea data-hep="note" rows="2" dir="rtl" placeholder="مثلًا: لو الألم زاد وقف التمرين">${esc(h.note||"")}</textarea></label>
  <div class="bar" dir="rtl" style="flex-wrap:wrap;gap:6px">${on.length?`<button class="btn teal" data-act="hepSend">ابعت للعيان واتساب (${on.length})</button><button class="btn" data-act="hepPdf">PDF</button>`:`<span class="sub">علّم على التمارين الأول.</span>`}</div>`}
function hepInput(x){const h=PL.s.hep,f=x.dataset.hep;if(f==="note"){h.note=x.value;return true}const k=x.dataset.k;if(!k)return false;const v=h.items[k]=h.items[k]||{};
  if(f==="on"){v.on=x.checked;if(!x.checked)delete h.items[k];return "redraw"}v[f]=x.value;return true}
function hepMsg(){const h=PL.s.hep,sex=h.sex||"f",p=S.patients?.[PL.pid],first=(PL.name||"").trim().split(/\s+/)[0];
  const t=sex==="m"?`أستاذ ${first}`:`أستاذة ${first}`;const L=HEP_LIB.flatMap(([,x])=>x).filter(([id])=>h.items[id]?.on);
  return `أهلًا ${t} 👋\nدي تمارين البيت بتاعتك من Stride Clinic:\n\n`+L.map(([id,n],i)=>`${i+1}) ${n}${h.items[id].dose?` — ${h.items[id].dose}`:""}\n▶️ ${hepUrl(id,sex)}`).join("\n\n")+
   `${h.note?`\n\n📝 ${h.note}`:""}\n\nلو حسيت بألم زيادة وقف التمرين وكلّمنا. ألف سلامة 🙏`}
async function hepSend(){const h=PL.s.hep;if(!h.sex)return toast("اختار الفيديوهات راجل ولا ست الأول");const p=S.patients?.[PL.pid];const num_=p?(waNumber(p.phone)||waNumber(p.phone2)):"";
  const url=`https://wa.me/${num_||""}?text=${encodeURIComponent(hepMsg())}`;window.open(url,"_blank","noopener");
  h.sentAt=Date.now();h.sentName=meName();try{await pgWrite(PL.pid,PL.pg,{hep:h},{pid:PL.pid,name:PL.name});PL.orig.hep=JSON.parse(JSON.stringify(h))}catch(e){}drawPlan()}
async function hepPdf(btn){const h=PL.s.hep;if(!h.sex)return toast("اختار الفيديوهات راجل ولا ست الأول");const label=btn?.textContent;if(btn){btn.disabled=true;btn.textContent="بيجهّز…"}
  try{await loadScript("vendor/jspdf.umd.min.js");const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a4"});
    const [fr,fb]=await Promise.all([b64("fonts/Amiri-Regular.ttf"),b64("fonts/Amiri-Bold.ttf")]);d.addFileToVFS("ar.ttf",fr);d.addFont("ar.ttf","ar","normal");d.addFileToVFS("arb.ttf",fb);d.addFont("arb.ttf","ar","bold");
    let wm=null;try{wm=await imgData("icons/watermark.png")}catch(e){}const deco=()=>{if(wm){const w=110,hh=w*wm.h/wm.w;try{d.setGState(new d.GState({opacity:.3}))}catch(e){}d.addImage(wm.d,"PNG",(210-w)/2,(297-hh)/2,w,hh,undefined,"FAST");try{d.setGState(new d.GState({opacity:1}))}catch(e){}}};deco();
    d.setFont("ar","bold");d.setFontSize(16);d.text("تمارين البيت",200,18,{align:"right"});d.setFont("ar","normal");d.setFontSize(12);d.text(`${PL.name}  ·  ${dmy(today())}`,200,26,{align:"right"});
    d.setFontSize(10);d.text("دوس على الكلمة الزرقا جنب كل تمرين وهيفتحلك الفيديو بتاعه",200,33,{align:"right"});let y=44;const L=HEP_LIB.flatMap(([,x])=>x).filter(([id])=>h.items[id]?.on);
    L.forEach(([id,n],i)=>{if(y>270){d.addPage();deco();y=20}d.setDrawColor(200);d.roundedRect(10,y-6,190,14,2,2);d.setFont("helvetica","bold");d.setFontSize(12);d.text(`${i+1}. ${n}`,14,y);
      if(h.items[id].dose){const ds=h.items[id].dose;if(/[؀-ۿ]/.test(ds)){d.setFont("ar","normal");d.setFontSize(11);d.text(ds,150,y+5,{align:"right"})}else{d.setFont("helvetica","normal");d.setFontSize(10);d.text(ds,14,y+5)}}
      d.setTextColor(30,80,200);d.setFont("helvetica","bold");d.setFontSize(11);d.textWithLink("Video  >",178,y+2,{url:hepUrl(id,h.sex)});d.setTextColor(0);y+=17});
    if(h.note){d.setFont("ar","normal");d.setFontSize(11);d.splitTextToSize(h.note,180).forEach((l,i)=>d.text(l,200,y+i*6,{align:"right"}));y+=8}
    d.setFont("ar","normal");d.setFontSize(10);d.text("لو حسيت بألم زيادة وقف التمرين وكلّمنا",200,290,{align:"right"});d.setFont("helvetica","bold");d.text("Stride Clinic",10,290);
    await shareBlob(d.output("blob"),`Home exercises - ${PL.name}.pdf`)}catch(e){console.warn("hep pdf",e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}finally{if(btn){btn.disabled=false;btn.textContent=label}}}
function sheetHepLib(){const lib=S.hepLib||{};openSheet("مكتبة فيديوهات التمارين",`<p class="sub" style="margin:0">حط لينك يوتيوب لكل تمرين. الستات متحطلهم فيديوهات Ask Doctor Jo. الرجالة لو الخانة فاضية بيتبعتلهم بحث يوتيوب عن التمرين من Bob &amp; Brad، فالأحسن تحط لينك فيديو راجل بنفسك.</p>
  ${HEP_LIB.map(([g,L])=>`<h4 style="margin:12px 0 4px" dir="ltr">${g}</h4>${L.map(([id,n,f])=>`<div class="pf-note" dir="ltr"><b>${esc(n)}</b><div class="pf-goals"><label class="f">👨 Men<input data-hl="m" data-k="${id}" value="${esc(lib[id]?.m||"")}" placeholder="https://youtu.be/…"></label><label class="f">👩 Women<input data-hl="f" data-k="${id}" value="${esc(lib[id]?.f||"")}" placeholder="https://youtu.be/${f}"></label></div></div>`).join("")}`).join("")}
  <div class="err" id="formErr"></div><button class="btn primary" data-act="hepLibSave" style="position:sticky;bottom:8px">حفظ المكتبة</button>`)}
async function hepLibSave(){const o={};let bad=0;document.querySelectorAll("[data-hl]").forEach(x=>{const v=x.value.trim();if(!v)return;if(!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(v)){bad++;return}(o[x.dataset.k]=o[x.dataset.k]||{})[x.dataset.hl]=v});
  if(bad)return setErr(`فيه ${bad} لينك مش لينك يوتيوب`);await S.db.doc("pub/hep").set(o);S.hepLib=o;toast("المكتبة اتحفظت");PL?sheetPlan(PL.pid,PL.name):closeSheet()}
function lostRows(){const now=dnum(today()),t=today();const fut=new Set(Object.values(S.appts).filter(a=>a.date>=t&&!["cancelled","noshow"].includes(a.status)).map(a=>a.patientId));
  const out=[];for(const p of Object.values(S.patients)){if(p.payer||fut.has(p.id))continue;if(p.lostOff&&(!p.last||p.last<=p.lostOff))continue; /* hidden as "won't come back" until he shows up again */
    const idle=p.last?now-dnum(p.last):null,packs=p.packs||[];const open=packs.filter(k=>(k.used||0)<k.sessions&&!k.refund);
    if(open.length&&p.last&&idle>=14){out.push({p,why:"left",idle,left:open.reduce((a,k)=>a+k.sessions-(k.used||0),0)});continue}
    if(!open.length&&packs.length&&p.last&&idle>=7&&idle<=90){out.push({p,why:"done",idle});continue}
    if(!num(p.count)&&!open.length&&p.examDate&&now-dnum(p.examDate)>=3&&now-dnum(p.examDate)<=60)out.push({p,why:"exam",idle:now-dnum(p.examDate)})}
  return out.sort((a,b)=>({left:0,exam:1,done:2}[a.why]-{left:0,exam:1,done:2}[b.why])||a.idle-b.idle)}
function lostMsg(r){const p=r.p,first=(p.name||"").trim().split(/\s+/)[0];const t=p.gender==="أنثى"?`أستاذة ${first}`:p.gender==="ذكر"?`أستاذ ${first}`:"يا فندم";
  return r.why==="left"?`أهلًا ${t}، وحشتنا في Stride Clinic 🙏 لسه فاضل لحضرتك ${r.left} ${r.left>10||r.left<3?"جلسة":"جلسات"} في الباكدج. تحب نحجزلك ميعاد الأسبوع ده؟`
   :r.why==="exam"?`أهلًا ${t}، بنطمن على حضرتك بعد الكشف في Stride Clinic 🙏 تحب نحجزلك أول جلسة علاج؟`
   :`أهلًا ${t}، بنطمن على حضرتك بعد ما خلصت جلساتك في Stride Clinic 🙏 نتمنى تكون أحسن. لو محتاج متابعة أو جلسات تانية نحجزلك على طول.`}
function sheetLost(){const R=lostRows();const grp=[["left","🔴 فاضلهم جلسات ومبقوش يجوا","عندهم جلسات مدفوعة في الباكدج ومجوش من أسبوعين أو أكتر، ومفيش ليهم حجز."],["exam","🟠 كشفوا ومبدأوش","عملوا كشف ومحجزوش ولا جلسة."],["done","🟡 خلصوا ومجددوش","خلصوا الباكدج من أسبوع لـ3 شهور ومفيش ليهم حجز جديد."]];
  const days=n=>n===0?"النهارده":n===1?"امبارح":`من ${n} يوم`;
  const row=r=>{const wn=waNumber(r.p.phone)||waNumber(r.p.phone2),rem=r.p.lostRemindAt,fresh=rem&&Date.now()-rem<5*864e5;
    return `<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t"><b>${esc(r.p.name)}</b></span><span class="end">${patBalChip(r.p.id)}</span>
    <span class="m" style="grid-column:1/-1">${r.why==="left"?`فاضل ${r.left} · `:""}${r.why==="exam"?`كشف ${days(r.idle)}`:`آخر جلسة ${days(r.idle)}`}${r.p.phone?` · ${esc(r.p.phone)}`:""}${rem?` · <b>اتكلم ${esc(dmy(new Date(rem).toISOString().slice(0,10)))}</b>`:""}</span>
    <span class="bar" style="grid-column:1/-1;margin:4px 0 0">${wn?`<a class="btn sm ${fresh?"":"teal"}" href="https://wa.me/${wn}?text=${encodeURIComponent(lostMsg(r))}" target="_blank" rel="noopener" data-act="lostRemind" data-id="${r.p.id}">${fresh?"اتبعت ✓":"واتساب"}</a>`:`<span class="chip c-mute">مفيش موبايل</span>`}<button class="btn sm" data-act="lostBook" data-id="${r.p.id}">احجزله</button><button class="btn sm" data-act="openPatient" data-id="${r.p.id}">افتح الملف</button><button class="btn sm ghost" data-act="lostOff" data-id="${r.p.id}" data-confirm>مش هيرجع</button></span></div>`};
  openSheet(`اختفوا (${R.length})`,grp.map(([k,h,d])=>{const L=R.filter(r=>r.why===k);return `<h3 style="margin:10px 0 4px">${h} (${L.length})</h3><p class="sub" style="margin:0 0 6px">${d}</p><div class="list">${L.map(row).join("")||`<p class="sub">مفيش 👌</p>`}</div>`}).join("")+
  `<p class="sub">«مش هيرجع» بيشيله من اللستة، ولو رجع وعمل جلسة تاني بيرجع يتحسب عادي.</p>`)}
function renderPatientList(){
  const el=document.getElementById("plist");if(!el)return;
  const q=nd(S.ui.q).trim();const b=balances();
  let ps=patientsSorted();if(q){const nq=normName(q);ps=ps.filter(p=>(p.name||"").includes(q)||normName(p.name).includes(nq)||nd(p.phone||"").includes(q)||nd(p.phone2||"").includes(q))}
  const owe=Object.values(b).reduce((s,x)=>s+Math.max(0,x.charged-x.paid),0);
  const pyEl=document.getElementById("payerBox");if(pyEl)pyEl.innerHTML=payersPanel();
  const shown=ps.slice(0,200);
  const dr=isAdmin()?debtRows():[],lr=isAdmin()?lostRows():[];
  el.innerHTML=(dr.length?`<button class="btn" data-act="debts" style="width:100%;margin-bottom:10px;justify-content:space-between;display:flex"><span>💰 عليهم فلوس (${dr.length})${dr.some(r=>r.late)?` · <b style="color:var(--bad)">${dr.filter(r=>r.late).length} متأخرين</b>`:""}</span><b>${money(dr.reduce((t,r)=>t+r.due,0))} ›</b></button>`:"")+(lr.length?`<button class="btn" data-act="lost" style="width:100%;margin-bottom:10px;justify-content:space-between;display:flex"><span>📞 اختفوا (${lr.length})${lr.some(r=>r.why==="left")?` · <b style="color:var(--bad)">${lr.filter(r=>r.why==="left").length} فاضلهم جلسات</b>`:""}</span><b>›</b></button>`:"")+(Object.keys(S.patients).length?`<div class="stats" style="margin-bottom:12px"><div class="stat"><div class="k">عدد الملفات</div><div class="v num">${Object.keys(S.patients).length}</div></div><div class="stat"><div class="k">إجمالي اللي على الحالات</div><div class="v money">${money(owe)}</div></div></div>`:"")+
  (shown.length?`<div class="list">${shown.map(p=>`<button class="row" data-act="openPatient" data-id="${p.id}"><span class="t">${esc(p.name)}</span><span class="end">${p.payer&&payerById(p.payer)?`<span class="chip c-acc">${esc(payerById(p.payer).name)}</span>`:balChip(b[p.id])}</span><span class="m">${esc(p.phone||"بدون موبايل")}${p.diagnosis?" · "+esc(p.diagnosis):""}</span><span class="end m">${patCountTxt(p)}</span></button>`).join("")}</div>${ps.length>shown.length?`<p class="sub">بيظهر أول 200. اكتب في البحث عشان توصل للباقي.</p>`:""}`
  :`<div class="empty"><b>${q?"مفيش مريض بالاسم ده":"لسه مفيش ملفات مرضى"}</b>${q?"جرب جزء من الاسم أو رقم الموبايل.":"اضغط «+ مريض جديد» واملا شيت الكشف، وصوّر الورقة كمان عشان لو ضاعت."}</div>`);
}
/* ---------- views: attendance (admin) ---------- */
function earlyInPending(r){if((r.date||"")<EARLY_FROM||r.earlyInOk!=null||rawMonth(r.date))return false;const a=mins(r.in);if(a==null)return false;const s=shiftStart(r.staffId,r.date);return s!=null&&s-a>=15}
function earlyInPanel(){if(S.role!=="owner")return "";const cut=addDays(today(),-14),L=Object.values(S.att).filter(r=>r.date>=cut&&earlyInPending(r)).sort((a,b)=>b.date.localeCompare(a.date));if(!L.length)return "";
  return `<div class="panel" style="border-color:var(--warn)"><h2>جم بدري من غير حالة (${L.length})</h2><p class="sub" style="margin:0">لو انت اللي قلتلهم ييجوا بدري، بيتحسبوا من ساعة ما جم. غير كده بيتحسبوا من ميعادهم.</p><div class="list">${L.map(r=>{const id=r.date+"_"+r.staffId;return `<div class="row" style="cursor:default"><span class="t">${esc(staffName(r.staffId))} · ${esc(dayShort(r.date))}</span><span class="end bar"><button class="btn sm teal" data-act="earlyInOk" data-id="${esc(id)}" data-v="1">أنا قلتله ييجي بدري</button><button class="btn sm" data-act="earlyInOk" data-id="${esc(id)}" data-v="0">لأ</button></span><span class="m">جه ${esc(tShow(r.in))} وميعاده ${esc(tShow(fmtMin(shiftStart(r.staffId,r.date))))}</span><span></span></div>`}).join("")}</div></div>`}
function earlyPanel(){if(S.role!=="owner")return "";const L=Object.values(S.att).filter(earlyPending).sort((a,b)=>b.date.localeCompare(a.date));if(!L.length)return earlyInPanel();
  return earlyInPanel()+`<div class="panel" style="border-color:var(--warn)"><h2>مشيوا بدري ومستنيين تأكيدك (${L.length})</h2><p class="sub" style="margin:0">قالوا «المركز مشّاني» وكان لسه عندهم حالات بعدها. لحد ما تأكد بيتحسبوا لحد ما مشيوا.</p><div class="list">${L.map(r=>{const tmp=Object.assign({},r,{earlyOk:true});return `<div class="row" style="cursor:default"><span class="t">${esc(staffName(r.staffId))} · ${esc(dayShort(r.date))}</span><span class="end bar"><button class="btn sm teal" data-act="earlyOk" data-id="${esc(r.date+"_"+r.staffId)}" data-v="1">أيوه أنا مشّيته</button><button class="btn sm" data-act="earlyOk" data-id="${esc(r.date+"_"+r.staffId)}" data-v="0">لأ، لحد ما مشي</button></span><span class="m">جه ${esc(tShow(r.in))} ومشي ${esc(tShow(r.out))} · كان لسه عنده ${casesLeft(r)} حالة · أيوه = ${hm(attMinutes(tmp))}، لأ = ${hm(rawAttMinutes(r)||0)}</span><span></span></div>`}).join("")}</div></div>`}
function vAtt(){
  if(S.role!=="owner"&&!backfillOn())return `<div class="empty"><b>الصلاحية المؤقتة خلصت</b>تسجيل حضور الفريق متاح لـ د. محي بس.</div>`;
  const d=S.ui.attDate,m=d.slice(0,7);ensureMonth(m);
  const tempNote=S.role!=="owner"?`<div class="note">صلاحية مؤقتة: تسجيل الحضور من ${esc(S.backfill.from)} لحد ${esc(S.backfill.to)}، ومتاحة لحد ${tsDate(S.backfill.until).toLocaleString("ar-EG-u-nu-latn",{weekday:"long",day:"numeric",month:"long",hour:"numeric",minute:"2-digit"})}.${inBackfill(d)?"":" <b>اليوم ده بره الفترة.</b>"}</div>`:"";
  const st=activeStaff();
  const rows=st.map(s=>{const base=hoursOf(s.id,d)*60,r=S.att[d+"_"+s.id];const w=r?attMinutes(r):null;const ot=w!=null&&w>base?w-base:0;
    const sh=shiftOf(s.id,new Date(d+"T12:00").getDay(),d),late=shiftLate(r,s.id,d);
    return `<button class="row" data-act="editAtt" data-sid="${s.id}"><span class="t">${esc(s.name)} <span class="chip c-mute">${ROLE_NAMES[s.role]||""}</span>${sh?` <span class="sub">${t12(sh.from)}–${t12(sh.to)}</span>`:` <span class="sub">مش يوم شغله</span>`}</span>
    <span class="end">${late?`<span class="chip c-warn">اتأخر ${hm(late)}</span> `:""}${attChip(r,w,ot,base)}</span>
    <span class="m">${r?`حضور ${esc(tShow(r.in)||"—")}${countedNote(r)} · انصراف ${esc(outTxt(r))}${w!=null?" · "+hm(w):""}${r.inAt?" · سجّلها بنفسه":""}${locNote(r)}`:"اضغط عشان تسجل الحضور والانصراف"}</span><span></span></button>`}).join("");
  const PR=payroll(m); // same numbers as the payroll: overtime is counted on the month, a short day is made up first
  const sum=st.map(s=>{const base=hoursOf(s.id,m)*60;let days=0,plus=0,minus=0;for(const r of Object.values(S.att))if(r.staffId===s.id&&(r.date||"").startsWith(m)){const w=attMinutes(r);if(w==null)continue;days++;w>base?plus+=w-base:minus+=base-w}
    const p=PR.find(x=>x.s.id===s.id);const ot=p?p.ot:plus,sh=p?p.short:minus;
    return `<tr><td>${esc(s.name)}<div class="sub">${hoursOf(s.id,m)} ساعات في اليوم</div></td><td class="num">${days}</td><td>${hm(plus)}<div class="sub">ناقص ${hm(minus)}</div></td><td><b>${hm(ot)}</b>${p?.req!=null?`<div class="sub">اشتغل ${hm(p.got)} من ${hm(p.req)} مطلوبين${!ot&&sh?` · ناقصه ${hm(sh)}`:""}</div>`:""}</td></tr>`}).join("");
  const fixR=S.role==="owner"&&today()<="2026-11-15"?Object.values(S.att).filter(r=>S.staff[r.staffId]?.role==="secretary"&&(r.date||"").startsWith("2026-10")&&r.out&&mins(r.out)!=null&&mins(r.out)>=12*60&&mins(r.out)<21*60).sort((a,b)=>a.date.localeCompare(b.date)):[];
  const dl=S.role==="owner"&&today()<="2026-11-15"?(S.leaves||[]).filter(l=>l.type==="deduct"&&l.date==="2026-10-12"&&S.staff[l.sid]?.role==="secretary"):[];
  const fixHtml=(dl.length?`<div class="panel" style="border-color:var(--warn)"><h2>خصم ${esc(staffName(dl[0].sid))} يوم 12/10</h2><p class="sub" style="margin:0">هيتشال خالص: من غير خصم، ومش هيتعد من إجازاتها، ومش مطلوب تعوّض ساعاته.</p><button class="btn teal" data-act="dropDeduct" data-id="${dl[0].sid}" data-confirm>شيل الخصم</button></div>`:"")+(fixR.length?`<div class="panel" style="border-color:var(--warn)"><h2>انصراف ${esc(staffName(fixR[0].staffId))} بدري في أكتوبر</h2><div class="list">${fixR.map(r=>`<div class="row" style="cursor:default"><span class="t">${esc(dayLabel(r.date))}</span><span class="end"><button class="btn sm teal" data-act="attTo10" data-id="${r.date}_${r.staffId}" data-confirm>خليها مشيت 10:00</button></span><span class="m">حضور ${esc(tShow(r.in)||"—")} · انصراف ${esc(tShow(r.out))}</span><span></span></div>`).join("")}</div></div>`:"");
  const mo1=today().slice(0,7)+"-01",noon=r=>{const a=mins(r.in);if(a==null||a>=12*60||r.earlyInOk===true||r.inOk)return false;const fc=firstCase(r.date,r.staffId)??firstCase(r.date);return !(fc!=null&&fc<=a+90)}; // a sign-in before 12 with no case that morning is probably a typo
  const open=Object.values(S.att).filter(r=>S.staff[r.staffId]&&r.in&&(r.date||"")<=today()&&(r.date||"")>=addDays(today(),-45)
    &&((r.date||"")>=mo1||(r.outBad&&S.staff[r.staffId].role==="secretary")) // older months are closed: only Reham's sign-outs stamped on another day still show
    &&(noon(r)||(r.date||"")<today()&&(!r.out||r.outBad||mins(r.out)<=mins(r.in)))).sort((a,b)=>b.date.localeCompare(a.date));
  const openHtml=open.length?`<div class="panel" style="border-color:var(--bad)"><h2>أيام محتاجة تتصلّح (${open.length})</h2><p class="sub" style="margin:0">مسجلوش انصراف، أو الانصراف اتسجل في يوم تاني أو قبل الحضور، أو الحضور قبل 12 الضهر. دوس على اليوم وصلّح الساعة. الشهور اللي فاتت مش بتظهر هنا.${open.some(r=>fullDayOf(r.staffId))?" (حبيبة لو جت لحد 3 بيتحسبلها اليوم كامل لحد ما يتصلّح.)":""}</p><div class="list">${open.map(r=>`<button class="row" data-act="attGo" data-id="${r.date}"><span class="t">${esc(staffName(r.staffId))} · ${esc(dayShort(r.date))}</span><span class="end"><span class="chip c-bad">${noon(r)?`حضور ${esc(tShow(r.in))} قبل 12 الضهر`:r.outBad?`انصراف ${esc(outTxt(r))}`:r.out?`انصراف ${esc(tShow(r.out))} قبل الحضور`:"مسجلش انصراف"}</span></span><span class="m">حضور ${esc(tShow(r.in))}</span><span></span></button>`).join("")}</div></div>`:"";
  return `${tempNote}${earlyPanel()}${fixHtml}${openHtml}<div class="bar">${dayNav("attDay","attPick",d)}<span class="sub grow">${esc(dayLabel(d))}</span></div>
  ${st.length?`<div class="list">${rows}</div>`:`<div class="empty"><b>مفيش فريق متسجل</b>ضيف الدكاترة والسكرتارية من الإعدادات.</div>`}
  ${shiftPanel()}
  <div class="panel"><h2>ملخص ${esc(monthLabel(m))}</h2><p class="sub" style="margin:0">كل واحد بيتحسب على ساعات يومه هو. اليوم اللي بيجيه برا أيام جدوله كله أوفر تايم. وفي أيام جدوله: الأول يكمّل ساعاتها لحد النهارده (اليوم اللي خرج فيه بدري بيتعوّض من الزيادة)، واللي يفضل هو الأوفر تايم. الأوفر تايم بدقيقة ونص في المرتب. ده نفس الرقم اللي في المرتبات.</p>
  <div class="tblwrap"><table><thead><tr><th>الاسم</th><th>أيام متسجلة</th><th>زيادة الأيام</th><th>أوفر تايم الشهر</th></tr></thead><tbody>${sum}</tbody></table></div></div>`;
}
/* weekly attendance schedule: each person's days and hours (from–to); the days also drive the payroll's working days */
const WD=[[6,"السبت"],[0,"الحد"],[1,"الاتنين"],[2,"التلات"],[3,"الأربع"],[4,"الخميس"],[5,"الجمعة"]];
function shiftOf(sid,dow,date){const c=cfg(),sh=c.shifts[sid];if(sh&&Object.keys(sh).length)return sh[dow]||null;const s=S.staff[sid];const w=s?workDaysOf(s):null;if(!w||!w.includes(dow))return null;
  const S0=startsFor(date),st=s.role==="secretary"?S0.sec:S0.doc;const [h,m]=st.split(":").map(Number);const e=h*60+m+hoursOf(sid,date)*60;return{from:st,to:`${String(Math.floor(e/60)%24).padStart(2,"0")}:${String(e%60).padStart(2,"0")}`,guess:true}}
/* clock times are shown 1–12 with ص / م (work is noon to midnight, so almost always م) */
function tShow(t){if(!t||typeof t!=="string")return t||"";const m=t.match(/^(\d{1,2}):(\d{2})/);if(!m)return t;const h=+m[1];return `${h%12||12}:${m[2]} ${h<12?"ص":"م"}`}
function t12(t){if(!t)return "";const [h,m]=t.split(":").map(Number);return `${((h+11)%12)+1}${m?":"+String(m).padStart(2,"0"):""}${h<12?"ص":"م"}`}
function shiftPanel(){if(S.role!=="owner")return "";const st=activeStaff();
  return `<div class="panel"><div class="sec-title"><h2>مواعيد الحضور</h2></div><p class="sub" style="margin:0">مواعيد كل واحد في الأسبوع. دوس على أي حد عشان تعدّل أيامه وساعاته.</p>
  <div class="list">${st.map(s=>{const L=WD.map(([d,l])=>[l,shiftOf(s.id,d)]).filter(([,x])=>x);const g=L.some(([,x])=>x.guess);
    return `<button class="row" data-act="editShift" data-sid="${s.id}"><span class="t">${esc(s.name)} <span class="chip c-mute">${ROLE_NAMES[s.role]||""}</span></span><span class="end sub">${L.length} أيام</span>
    <span class="m">${L.length?L.map(([l,x])=>`${l} ${t12(x.from)}–${t12(x.to)}`).join(" · "):"مفيش مواعيد متسجلة"}${g?` <span class="chip c-warn">محتاج تأكيد</span>`:""}</span></button>`}).join("")}</div></div>`}
function sheetShift(sid){const s=S.staff[sid];if(!s)return;
  openSheet(`مواعيد ${s.name}`,`<p class="sub" style="margin:0">علّم على أيام شغله واكتب الساعات. «طبّق على كل الأيام» بينسخ أول يوم متعلّم على الباقي.</p>
  <div style="display:grid;gap:8px">${WD.map(([d,l])=>{const x=shiftOf(sid,d);return `<div style="display:grid;grid-template-columns:96px 1fr 1fr;gap:8px;align-items:center">
    <label style="display:flex;gap:6px;align-items:center;font-weight:600"><input type="checkbox" id="sh_on_${d}" ${x?"checked":""} style="width:auto"> ${l}</label>
    <input type="time" id="sh_f_${d}" value="${x?.from||""}" aria-label="من"><input type="time" id="sh_t_${d}" value="${x?.to||""}" aria-label="لحد"></div>`}).join("")}</div>
  <div class="bar"><button class="btn sm" data-act="shiftCopy">طبّق على كل الأيام المتعلّمة</button></div><div class="err" id="formErr"></div><button class="btn primary" data-act="saveShift" data-sid="${sid}">حفظ</button>`)}
async function saveShift(sid){const o={};for(const [d,l] of WD){if(!document.getElementById("sh_on_"+d).checked)continue;const f=val("sh_f_"+d),t=val("sh_t_"+d);if(!f||!t)return setErr(`اكتب الساعات يوم ${l}`);o[d]={from:f,to:t}}
  const c=cfg(),shifts={...c.shifts,[sid]:o},workDays={...c.workDays,[sid]:Object.keys(o).map(Number)};
  await S.db.doc("priv/config").set({shifts,workDays},{merge:true});audit("staff","مواعيد الحضور",{target:staffName(sid),info:WD.filter(([d])=>o[d]).map(([d,l])=>`${l} ${o[d].from}-${o[d].to}`).join(" · ")||"مفيش أيام"});closeSheet();toast("المواعيد اتحفظت")}
/* late arrival against the schedule */
function shiftLate(r,sid,d){const x=shiftOf(sid,new Date(d+"T12:00").getDay(),d);if(!x||!r?.in)return 0;const a=mins(r.in),b=mins(x.from);return a!=null&&b!=null&&a-b>10?a-b:0}
function locNote(r){const parts=[];if(r.inLoc)parts.push(`حضور على بعد ${r.inLoc.d}م`);if(r.outLoc)parts.push(`انصراف على بعد ${r.outLoc.d}م`);return parts.length?` · ${parts.join("، ")}`:""}
function attChip(r,w,ot,base){if(!r)return `<span class="chip c-mute">غايب / مش متسجل</span>`;if(r.outBad&&w==null)return `<span class="chip c-bad">الانصراف اتسجل يوم ${esc(dm(r.outDay))}</span>`;if(w==null&&r.in&&r.date<today())return `<span class="chip c-bad">مسجلش انصراف</span>`;if(ot)return `<span class="chip c-acc">أوفر تايم ${hm(ot)}</span>`;if(w!=null&&w<base)return `<span class="chip c-warn">ناقص ${hm(base-w)}</span>`;return `<span class="chip c-ok">${w!=null?"تمام":"لسه مقفلش"}</span>`}
/* ---------- views: my attendance (doctor) ---------- */
function vMyAtt(){
  const sid=S.mySid,d=today(),m=d.slice(0,7),base=hoursOf(sid,d)*60;const r=S.att[d+"_"+sid];
  const recs=Object.values(S.att).filter(x=>x.staffId===sid&&(x.date||"").startsWith(m)).sort((a,b)=>b.date.localeCompare(a.date));
  let ot=0,days=0;recs.forEach(x=>{const w=attMinutes(x);if(w!=null){days++;if(w>base)ot+=w-base}});
  return `<div class="panel"><h2>النهارده · ${esc(dayLabel(d))}</h2>
  <div class="stats"><div class="stat"><div class="k">حضور</div><div class="v num">${esc(r?.in||"—")}</div></div><div class="stat"><div class="k">انصراف</div><div class="v num">${esc(r?.out||"—")}</div></div></div>
  <div class="bar">${r?"":`<button class="btn primary grow" data-act="selfIn">سجّل حضوري دلوقتي</button>`}${r&&r.in&&!r.out?`<button class="btn teal grow" data-act="selfOut">سجّل انصرافي دلوقتي</button>`:""}</div>
  ${(()=>{const o=recs.filter(x=>x.date<d&&x.in&&(!x.out||x.outBad));return o.length?`<div class="note" style="border-color:var(--bad)">${o.map(x=>`يوم ${esc(dm(x.date))}`).join("، ")}: ${o.some(x=>x.outBad)?"الانصراف اتسجل في يوم تاني":"مسجلتش انصراف"}. قول لريهام أو د. محي يكتبوا الساعة اللي مشيت فيها.</div>`:""})()}
  <p class="err" id="geoMsg" style="margin:0"></p>
  <p class="sub" style="margin:0">الوقت بيتسجل من ساعة السيرفر${S.geo?.lat&&S.geo.required!==false?"، ومكانك بيتأكد إنه جوه المركز":""}.${r?.in&&r?.out?" اليوم اتقفل، ولو فيه غلط قول لريهام تعدّله.":""}</p></div>
  <div class="stats"><div class="stat"><div class="k">أيام حضور ${esc(monthLabel(m))}</div><div class="v num">${days}</div></div><div class="stat"><div class="k">أوفر تايم الشهر ده</div><div class="v">${hm(ot)}</div></div></div>
  ${recs.length?`<div class="list">${recs.map(x=>{const w=attMinutes(x);const o=w!=null&&w>base?w-base:0;return `<div class="row" style="cursor:default"><span class="t">${esc(dayLabel(x.date))}</span><span class="end">${attChip(x,w,o,base)}</span><span class="m">حضور ${esc(tShow(x.in)||"—")}${countedNote(x)} · انصراف ${esc(outTxt(x))}${w!=null?" · "+hm(w):""}</span><span></span></div>`}).join("")}</div>`:`<div class="empty"><b>مفيش أيام متسجلة الشهر ده</b>اضغط «سجّل حضوري» أول ما توصل.</div>`}`;
}
/* ---------- doctors from outside (on a percentage, paid weekly / every two weeks) ---------- */
function exts(all){return (S.ext?.list||[]).filter(x=>all||x.active!==false)}
function extById(id){return (S.ext?.list||[]).find(x=>x.id===id)}
const BY_LABEL={any:"أي حد",self:"هي/هو",clinic:"المركز"};
function extRate(x,typeId,self){const r=x.rates||[],by=self?"self":"clinic";
  const m=r.find(q=>q.typeId===typeId&&q.by===by)||r.find(q=>q.typeId===typeId&&q.by==="any")||r.find(q=>q.typeId==="*"&&q.by===by)||r.find(q=>q.typeId==="*"&&q.by==="any");return m?num(m.pct):null} // "*" = any session type, exams included
function extRows(sid,test){ // every session the outside doctor worked, with its value and her share
  const x=extById(sid);if(!x)return[];const rows=[];
  for(const v of Object.values(S.visits)){if(!test(v.date||""))continue;
    for(const [d] of creditsOf(v))if(d===sid){const value=(v.packId?(v.packValue||0):(v.net||0))*(v.doctor2Id?0.5:1);
      let self=S.patients[v.patientId]?.broughtBy===sid;if(!self&&extRate(x,v.typeId,false)==null&&extRate(x,v.typeId,true)!=null)self=true; // a type the clinic never brings her (e.g. physio for Dr. Hadeer) is always her own case
      const pct=extRate(x,v.typeId,self);
      rows.push({v,value,pct,self,share:pct==null?0:Math.round(value*pct/100)})}}
  return rows.sort((a,b)=>((a.v.date||"")+(a.v.time||"")).localeCompare((b.v.date||"")+(b.v.time||"")));
}
function dnum(d){const [y,m,x]=d.split("-").map(Number);return Math.round(Date.UTC(y,m-1,x)/864e5)}
function dstr(n){return new Date(n*864e5).toISOString().slice(0,10)}
function extPeriod(x,date){ // the pay period that contains date: calendar month, or 7 / 14 days counted from the anchor
  if(x.cycle==="m"){const m=date.slice(0,7);return{from:m+"-01",to:dstr(dnum(nextMonth(m)+"-01")-1)}}
  const c=x.cycle||7,a=dnum(x.anchor||today());const i=Math.floor((dnum(date)-a)/c);const f=a+i*c;return{from:dstr(f),to:dstr(f+c-1)}}
function nextMonth(m){let [y,mo]=m.split("-").map(Number);mo++;if(mo>12){mo=1;y++}return `${y}-${String(mo).padStart(2,"0")}`}
function cycleLabel(x){return x.cycle==="m"?"كل شهر":x.cycle===14?"كل أسبوعين":"كل أسبوع"}
function extPaid(sid,from){return (S.ext?.pays||[]).filter(p=>p.sid===sid&&p.from===from)}
function manualDate(e){ // the day an off-system line belongs to: set by hand, or the period it was paid for, or the last closed period
  if(e.date)return e.date;if(e.settled&&e.paidDate)return dstr(dnum(e.paidDate)-1);const x=extById(e.sid);if(!x)return (e.month||today().slice(0,7))+"-01";
  const last=dstr(dnum(extPeriod(x,today()).from)-1);return x.cycle!=="m"&&x.anchor&&last<x.anchor?today():last}
function extManual(sid,m){return (S.ext?.manual||[]).filter(e=>(!sid||e.sid===sid)&&(!m||e.month===m))}
function manualCalc(e){const x=extById(e.sid);const value=num(e.count)*num(e.price);const pct=x?extRate(x,e.typeId==="exam"?"*":e.typeId,e.self):null;return{value,pct,share:pct==null?0:Math.round(value*pct/100)}}
function extMonthShare(m){return extCenter(m).shareCenter} // only what the clinic pays out of its own money
function manualTypeName(e){return e.typeId==="exam"?"كشف":e.typeId==="*"?"إجمالي الفترة":typeName(e.typeId)}
function sheetExtManual(sid,id){
  const x=extById(sid);const e=id?extManual(sid).find(y=>y.id===id):{month:today().slice(0,7),self:true,settled:false,count:1};if(!x||!e)return;
  openSheet(`${x.name} · جلسة بره السيستم`,`<p class="sub" style="margin:0">للجلسات اللي اتعملت قبل ما تتسجل على السيستم. حقها بيتحسب بنسبتها. اللي اتحاسبت عليه بيدخل في إيراد الشهر، واللي لسه بيفضل على جنب لحد ما تتحاسب.</p>
  <div class="grid2"><label class="f">اتعملت يوم (أو أي يوم في فترتها)<input type="date" id="xm_date" value="${manualDate(e)}"></label><label class="f">المريض<input id="xm_pat" value="${esc(e.patient||"")}"></label>
  <label class="f">نوع الجلسة<select id="xm_type"><option value="exam" ${e.typeId==="exam"?"selected":""}>كشف</option>${S.types.map(t=>`<option value="${t.id}" ${t.id===e.typeId?"selected":""}>${esc(t.name)}</option>`).join("")}</select></label>
  <label class="f">مين جاب الحالة<select id="xm_self"><option value="1" ${e.self?"selected":""}>${esc(x.name)}</option><option value="0" ${!e.self?"selected":""}>المركز</option></select></label>
  <label class="f">عدد الجلسات<input id="xm_count" inputmode="numeric" value="${e.count||1}"></label><label class="f">سعر الجلسة<input id="xm_price" inputmode="decimal" value="${e.price||""}"></label></div>
  <div class="seg"><label><input type="checkbox" id="xm_settled" ${e.settled?"checked":""}> اتحاسبت عليها خلاص</label><label>يوم الحساب <input type="date" id="xm_paid" value="${e.paidDate||""}" style="width:auto"></label></div>
  <div class="note" id="xm_sum"></div><div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="saveExtManual" data-id="${sid}" data-k="${id||""}">حفظ</button>${id?`<button class="btn danger" data-act="delExtManual" data-id="${sid}" data-k="${id}" data-confirm>حذف</button>`:""}</div>`,
  ()=>{const f=()=>{const c=manualCalc({sid,typeId:val("xm_type"),self:val("xm_self")==="1",count:val("xm_count"),price:val("xm_price")});
      document.getElementById("xm_sum").innerHTML=c.pct==null?`<b style="color:var(--bad)">مفيش نسبة متسجلة ليها على النوع ده. ظبطها من الإعدادات ← الدكاترة من بره.</b>`:`الإجمالي <b>${money(c.value)}</b> · نسبتها ${c.pct}% = <b>${money(c.share)}</b> · للمركز <b>${money(c.value-c.share)}</b>`};
    ["xm_type","xm_self","xm_count","xm_price"].forEach(i=>{document.getElementById(i).addEventListener("input",f);document.getElementById(i).addEventListener("change",f)});f()});
}
async function saveExtManual(sid,id){
  const dt=val("xm_date")||today();const e={id:id||randId(),sid,date:dt,month:dt.slice(0,7),patient:val("xm_pat").trim(),typeId:val("xm_type"),self:val("xm_self")==="1",count:Math.round(num(val("xm_count"))),price:num(val("xm_price")),settled:document.getElementById("xm_settled").checked,paidDate:val("xm_paid")||"",by:S.mySid,at:Date.now()};
  if(!e.patient)return setErr("اكتب اسم المريض");if(e.count<1)return setErr("اكتب عدد الجلسات");if(!e.price)return setErr("اكتب سعر الجلسة");
  const list=id?(S.ext?.manual||[]).map(y=>y.id===id?e:y):[...(S.ext?.manual||[]),e];
  await S.db.doc("cfg/ext").set({manual:list},{merge:true});const c=manualCalc(e);
  audit("money",id?"عدّل جلسات بره السيستم لدكتور من بره":"جلسات بره السيستم لدكتور من بره",{target:staffName(sid),info:`${e.patient} · ${manualTypeName(e)} · ${e.count} × ${money(e.price)} · حقها ${money(c.share)}${e.settled?" · اتحاسبت":""}`});closeSheet();toast("اتحفظ");
}
async function delExtManual(sid,id){await S.db.doc("cfg/ext").set({manual:(S.ext?.manual||[]).filter(y=>y.id!==id)},{merge:true});closeSheet();toast("اتحذف")}
async function settleExtManual(sid){const list=(S.ext?.manual||[]).map(e=>e.sid===sid&&!e.settled?{...e,settled:true,paidDate:today()}:e);const due=extManual(sid).filter(e=>!e.settled).reduce((s,e)=>s+manualCalc(e).share,0);
  await S.db.doc("cfg/ext").set({manual:list},{merge:true});audit("money","صرف لدكتور من بره (قبل السيستم)",{target:staffName(sid),info:money(due)});toast(`اتسجل إنها خدت ${money(due)}`)}
function parseManual(sid,text){ // "patient, type, count, price[, اتحاسبت 15/10][, المركز]"
  const typeOf=n=>{n=normName(n);if(/كشف|تقييم/.test(n))return "exam";const t=S.types.find(y=>normName(y.name)===n)||S.types.find(y=>normName(y.name).includes(n)||n.includes(normName(y.name)));return t?.id||null};
  return (text||"").split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(line=>{const p=nd(line).split(/\s*[,،\t|]\s*/).filter(Boolean);
    const [pat,ty,c,pr,...rest]=p;const typeId=typeOf(ty||""),count=Math.round(num(c)),price=num(pr),tail=rest.join(" ");
    const settled=/اتحاسب|اتصرف|خالص/.test(tail),dm=tail.match(/(\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?)/),paidDate=settled&&dm?parseDate(dm[1]):"";
    const err=!pat?"مفيش اسم":!typeId?"نوع الجلسة مش مفهوم":count<1?"العدد مش مفهوم":!price?"السعر مش مفهوم":"";
    return{line,err,e:{sid,patient:pat,typeId,count,price,self:!/المركز/.test(tail),settled,paidDate,month:(paidDate||today()).slice(0,7)}}})}
function sheetExtPaste(sid){const x=extById(sid);if(!x)return;
  openSheet(`${x.name} · لصق جلسات بره السيستم`,`<p class="sub" style="margin:0">الزق النص اللي Claude بعتهولك. كل سطر: المريض، النوع، العدد، السعر، وبعدين «اتحاسبت 15/10» لو اتحاسبت.</p>
  <label class="f">اتعملت في الفترة اللي فيها يوم<input type="date" id="xp_date" value="${manualDate({sid})}"></label><p class="sub" style="margin:0">السطور اللي مكتوب فيها «اتحاسبت 15/10» بتتحط لوحدها في الفترة اللي اتحاسبت عليها.</p>
  <textarea id="xp_text" style="min-height:120px" placeholder="كريمة, ليمفيديما, 5, 800, اتحاسبت 15/10"></textarea><div id="xp_prev"></div><div class="err" id="formErr"></div>
  <button class="btn primary" data-act="saveExtPaste" data-id="${sid}">ضيف</button>`,
  ()=>{const t=document.getElementById("xp_text"),f=()=>{const rows=parseManual(sid,t.value);document.getElementById("xp_prev").innerHTML=rows.length?`<div class="list">${rows.map(r=>{if(r.err)return `<div class="row" style="cursor:default"><span class="t"><span class="chip c-bad">${esc(r.err)}</span></span><span class="end"></span><span class="m">${esc(r.line)}</span><span></span></div>`;
      const c=manualCalc(r.e);return `<div class="row" style="cursor:default"><span class="t">${esc(r.e.patient)} · ${esc(manualTypeName(r.e))} ${r.e.settled?`<span class="chip c-ok">اتحاسبت${r.e.paidDate?` ${esc(dmy(r.e.paidDate))}`:""}</span>`:`<span class="chip c-warn">لسه</span>`}</span><span class="end money">${money(c.share)}</span><span class="m">${r.e.count} × ${money(r.e.price)} = ${money(c.value)} · ${c.pct==null?"مفيش نسبة":c.pct+"%"} · للمركز ${money(c.value-c.share)}</span><span></span></div>`}).join("")}</div>`:""};t.addEventListener("input",f)});}
async function saveExtPaste(sid){const rows=parseManual(sid,val("xp_text"));if(!rows.length)return setErr("الزق النص الأول");if(rows.some(r=>r.err))return setErr("فيه سطر فيه مشكلة، صلحه الأول");
  const d0=val("xp_date")||today();const add=rows.map(r=>{const date=r.e.settled&&r.e.paidDate?dstr(dnum(r.e.paidDate)-1):d0;return{...r.e,date,month:date.slice(0,7),id:randId(),by:S.mySid,at:Date.now()}});
  await S.db.doc("cfg/ext").set({manual:[...(S.ext?.manual||[]),...add]},{merge:true});
  audit("money","جلسات بره السيستم لدكتور من بره",{target:staffName(sid),info:`${add.length} سطر · ${add.map(e=>`${e.patient} ${e.count}×${e.price}${e.settled?" (اتحاسبت)":""}`).join("، ")}`});closeSheet();toast(`اتضاف ${add.length} سطر`)}
/* one list per outside doctor: sessions on the system and the ones entered from before it, each marked where it came from and who brought the case */
function extItems(x,q,isCur){
  const ins=extRows(x.id,d=>d>=q.from&&d<=q.to).map(r=>({src:"in",tid:r.v.typeId,date:r.v.date,pat:r.v.patientName,type:r.v.typeName||typeName(r.v.typeId),self:r.self,n:1,price:r.value,value:r.value,pct:r.pct,share:r.share,paidTo:rowPaid(x,r)}));
  const inQ=d=>d&&d>=q.from&&d<=q.to;
  const man=(S.ext?.manual||[]).filter(e=>e.sid===x.id&&inQ(manualDate(e))).map(e=>{const c=manualCalc(e);return{src:"out",tid:e.typeId,e,date:manualDate(e),month:e.month,pat:e.patient,type:manualTypeName(e),self:e.self,n:num(e.count),price:num(e.price),value:c.value,pct:c.pct,share:c.share,settled:e.settled}});
  const items=[...ins,...man];const dueIn=ins.reduce((t,r)=>t+r.share,0),paidIn=extPaid(x.id,q.from).reduce((t,p)=>t+(p.amount||0),0);
  const manLeft=man.filter(r=>!r.settled).reduce((t,r)=>t+r.share,0);
  return{items,n:items.reduce((t,r)=>t+r.n,0),value:items.reduce((t,r)=>t+r.value,0),share:items.reduce((t,r)=>t+r.share,0),paid:paidIn+man.filter(r=>r.settled).reduce((t,r)=>t+r.share,0),leftIn:ins.filter(r=>!r.paidTo).reduce((t,r)=>t+r.share,0),left:ins.filter(r=>!r.paidTo).reduce((t,r)=>t+r.share,0)+manLeft,miss:items.some(r=>r.pct==null)}}
function extItemRow(r,x){const own=S.role==="owner"&&r.src==="out";
  return `<${own?"button":"div"} class="row stack" ${own?`data-act="extManual" data-id="${x.id}" data-k="${r.e.id}"`:`style="cursor:default"`}><span class="t">${esc(r.pat)} · ${esc(r.type)}</span><span class="end money"><span class="sub">حقها</span> ${money(r.share)}</span>
  <span class="m">${r.src==="in"?`<span class="chip c-ok">جوه السيستم</span>`:`<span class="chip c-warn">بره السيستم</span>`} <span class="chip ${r.self?"c-acc":"c-teal"}">${r.self?`${esc(x.name)} جابتها`:"المركز جابها"}</span>${r.src==="out"&&!r.settled||r.src==="in"&&r.paidTo===false?` <span class="chip c-bad">لسه متحاسبتش</span>`:r.src==="in"&&r.paidTo?` <span class="chip c-mute">اتحاسبت</span>`:""}<br>${r.date?esc(dmy(r.date)):esc(monthLabel(r.month))} · ${r.n>1?`${r.n} × ${money(r.price)} = `:""}${money(r.value)} · ${r.pct==null?`<b style="color:var(--bad)">مفيش نسبة</b>`:r.pct+"%"} · للمركز ${money(r.value-r.share)}</span><span></span></${own?"button":"div"}>`}
function extFamily(tid){const n=tid==="exam"?"كشف":tid==="*"?"":typeName(tid)||"";return /ليمف/.test(n)?"ليمفيديما":/علاج\s*طبيعي/.test(n)?"علاج طبيعي":n||"أخرى"}
function extTypeSplit(items){const g={};for(const r of items){const k=extFamily(r.tid);const a=g[k]||(g[k]={n:0,v:0,s:0,p:new Set()});a.n+=r.n;a.v+=r.value;a.s+=r.share;if(r.pct!=null)a.p.add(r.pct)}
  const ks=Object.keys(g);if(ks.length<2)return "";
  return `<div class="list">${ks.map(k=>{const a=g[k];return `<div class="row" style="cursor:default"><span class="t"><b>${esc(k)}</b> · ${a.n} جلسة${a.p.size?` · ${[...a.p].join("/")}%`:""}</span><span class="end money"><span class="sub">حقها</span> ${money(a.s)}</span><span class="m">دخل ${money(a.v)} · للمركز ${money(a.v-a.s)}</span><span></span></div>`}).join("")}</div>`}
/* two entries for the same outside doctor (e.g. one per session type) → one doctor; every reference moves over */
function extDupPair(){const key=n=>normName(n).replace(/^د\.?\s*/,"").split(" ")[0];const xs=exts(true);
  for(const a of xs)for(const b of xs)if(a!==b&&key(a.name)&&key(a.name)===key(b.name)){const keep=[a,b].sort((p,q)=>(p.name||"").length-(q.name||"").length)[0];return{keep,drop:keep===a?b:a}}return null}
async function extMerge(){const P=extDupPair();if(!P)return;const {keep,drop}=P,db=S.db,K=keep.id,D=drop.id;const ops=[];
  const add=(path,u)=>ops.push([path,u]);
  for(const [f,col] of [["doctorId","visits"],["doctor2Id","visits"],["doctorSid","appts"],["startBy","appts"],["endBy","appts"]]){let ds=[];try{ds=(await db.collection(col).where(f,"==",D).get()).docs}catch(e){}ds.forEach(d=>add(`${col}/${d.id}`,{[f]:K}))}
  let ad=[];try{ad=(await db.collection("appts").where("doctors","array-contains",D).get()).docs}catch(e){}ad.forEach(d=>add("appts/"+d.id,{doctors:(d.data().doctors||[]).map(x=>x===D?K:x)}));
  let py=[];try{py=(await db.collection("payments").where("ext","==",D).get()).docs}catch(e){}py.forEach(d=>add("payments/"+d.id,{ext:K}));
  for(const p of Object.values(S.patients)){const u={};if(p.broughtBy===D)u.broughtBy=K;if((p.packs||[]).some(k=>k.ext===D))u.packs=p.packs.map(k=>k.ext===D?{...k,ext:K}:k);if(Object.keys(u).length)add("patients/"+p.id,u)}
  const merged=[...ops.reduce((m,[p,u])=>m.set(p,{...(m.get(p)||{}),...u}),new Map())];
  for(let i=0;i<merged.length;i+=400){const b=db.batch();merged.slice(i,i+400).forEach(([p,u])=>b.update(db.doc(p),u));await b.commit()}
  const has=(r,q)=>r.some(x=>x.typeId===q.typeId&&x.by===q.by);const dropFam=extFamily((drop.rates||[]).find(r=>r.typeId!=="*")?.typeId||"");
  const rates=[...(keep.rates||[])];for(const q of drop.rates||[])if(!has(rates,q))rates.push(q);
  const pt=physioId();const fix=e=>e.sid!==D?e:{...e,sid:K,typeId:e.typeId==="*"&&dropFam==="علاج طبيعي"&&pt?pt:e.typeId};
  const name=(keep.name||"").replace(/\s+(علاج|ليمف).*$/,"");
  await db.doc("cfg/ext").set({list:(S.ext?.list||[]).filter(x=>x.id!==D).map(x=>x.id===K?{...x,name,rates}:x),manual:(S.ext?.manual||[]).map(fix),pays:(S.ext?.pays||[]).map(p=>p.sid===D?{...p,sid:K}:p)},{merge:true});
  audit("settings","دمج دكتور من بره",{info:`${drop.name} ← ${name}`});toast(`بقوا دكتورة واحدة: ${name}`)}
function extPeriodsOf(x){const cur=extPeriod(x,today());const ps=[];let p=cur;
  for(let i=0;i<6;i++){ps.push(p);p=extPeriod(x,dstr(dnum(p.from)-1));if(x.cycle!=="m"&&p.to<(x.anchor||""))break;if(x.cycle==="m"&&i>=2)break}
  ps.forEach(q=>{ensureMonth(q.from.slice(0,7));ensureMonth(q.to.slice(0,7))});return ps}
function extEnsure(){const ds=[];for(const p of Object.values(S.patients))for(const k of p.packs||[])if(k.ext&&k.date&&(k.used||0)>0)ds.push(k.date);
  let m=ds.sort()[0]?.slice(0,7);const now=today().slice(0,7);for(let i=0;m&&m<=now&&i<24;i++){ensureMonth(m);m=nextMonth(m)}}
function untaggedPacks(){const out=[];for(const p of Object.values(S.patients))for(const k of p.packs||[]){if(k.ext!==undefined)continue;
  const byExt=Object.values(S.visits).find(v=>v.packId===k.id&&extById(v.doctorId));if(byExt||/ليمف/.test(typeName(k.typeId)||k.typeName||""))out.push({p,k,guess:byExt?.doctorId||defPackExt(p.id,k.typeId)})}return out}
function mennaFixPlan(){ // temporary: put Dr. Menna's October back to what the paper says
  if(S.role!=="owner"||today()>"2026-11-15")return null;const x=exts(true).find(e=>/من[ةه]/.test(e.name||""));if(!x)return null;
  const bogus=[];for(const p of Object.values(S.patients))for(const k of p.packs||[])if(k.old&&!(k.used||0)&&!(k.preUsed||0)&&!k.refund&&packExtOf(p.id,k.id)===x.id)bogus.push({p,k});
  const dupes=Object.values(S.visits).filter(v=>(v.date||"")>="2026-10-15"&&v.date<="2026-10-28"&&/ليمف/.test(v.typeName||"")&&!v.packId&&(S.patients[v.patientId]?.broughtBy===x.id||v.doctorId===x.id)).sort((a,b)=>(a.date||"").localeCompare(b.date||""));
  const lp=lymphPlan(),q=extPeriod(x,"2026-10-20"),open=extItems(x,q,false).left>0;
  const main=S.types.find(t=>t.name==="جلسة ليمفيديما"),extra=main?S.types.filter(t=>t!==main&&/ليمف/.test(t.name||"")&&!/^\s*كشف/.test(t.name)):[]; // a second lymphedema session type: merged into the main one so her % applies
  const lineNames=new Set(extManual(x.id).filter(e=>manualDate(e)>=q.from&&manualDate(e)<=q.to).map(e=>normName(e.patient)));
  const sysPats=Object.values(S.patients).filter(p=>lineNames.has(normName(p.name))&&p.broughtBy===x.id&&!Object.values(S.visits).some(v=>v.patientId===p.id&&v.date>=q.from&&v.date<=q.to&&/ليمف/.test(v.typeName||"")));
  if(!bogus.length&&!lp&&!open&&!extra.length)return null;return{x,bogus,dupes,lp,open,q,main,extra,sysPats}}
function mennaClosePlan(){ // the owner's call: wipe the two patients of this account and keep only the two settled period totals
  if(S.role!=="owner"||today()>"2026-11-15")return null;const x=exts(true).find(e=>/من[ةه]/.test(e.name||""));if(!x)return null;
  const q1=extPeriod(x,"2026-10-05"),q2=extPeriod(x,"2026-10-20");
  const done=extManual(x.id).some(e=>e.total===1&&e.date===q2.to);if(done)return null;
  const names=new Set(extManual(x.id).map(e=>normName(e.patient)).filter(Boolean));
  const pats=Object.values(S.patients).filter(p=>names.has(normName(p.name)));
  return{x,q1,q2,pats,lines:extManual(x.id)}}
async function mennaClose(){const C=mennaClosePlan();if(!C)return;const db=S.db,x=C.x,ids=C.pats.map(p=>p.id);
  const ops=[];
  for(const pid of ids)for(const col of ["visits","payments","appts","photos"]){let ds=[];try{ds=(await db.collection(col).where("patientId","==",pid).get()).docs}catch(e){}for(const d of ds){ops.push(d.ref);forget(col,d.id)}}
  for(const pid of ids){ops.push(db.doc("patients/"+pid));ops.push(db.doc("pdir/"+pid))}
  for(let i=0;i<ops.length;i+=400){const b=db.batch();ops.slice(i,i+400).forEach(r=>b.delete(r));await b.commit()}
  const main=S.types.find(t=>/ليمف/.test(t.name||"")&&!/^\s*كشف/.test(t.name))||S.types[0];
  const line=(q,total,paid)=>({id:randId(),sid:x.id,patient:`حساب الفترة ${dmy(q.from)} ← ${dmy(q.to)}`,typeId:"*",count:1,price:total,self:true,settled:true,date:q.to,paidDate:paid,month:q.to.slice(0,7),total:1,by:S.mySid,at:Date.now()});
  const manual=(S.ext?.manual||[]).filter(e=>e.sid!==x.id).concat([line(C.q1,4000,"2026-10-15"),line(C.q2,3800,today())]);
  const pays=(S.ext?.pays||[]).filter(p=>!(p.sid===x.id&&p.from>=C.q1.from&&p.from<=C.q2.from));
  const list=(S.ext?.list||[]).map(e=>e.id!==x.id?e:{...e,rates:[...(e.rates||[]).filter(q=>!(q.typeId==="*"&&q.by==="self")),{typeId:"*",by:"self",pct:65}]});
  await db.doc("cfg/ext").set({manual,pays,list},{merge:true});
  audit("money","قفل حساب دكتور من بره",{target:x.name,info:`اتمسح ${C.pats.map(p=>p.name).join(" و")} · 1←14: 4,000 (حقها 2,600 / المركز 1,400) · 15←28: 3,800 (حقها 2,470 / المركز 1,330)`,del:true});
  toast(`حساب ${x.name} اتقفل`)}
/* a commission doctor's sessions from before the system: pasted from the paper, priced from each patient's file (or by hand) */
let PC=null;
function preParse(text){const out=[];let date="";
  for(const raw of (text||"").split(/\r?\n/)){let l=nd(raw).trim();if(!l)continue;
    const dm=l.match(/^(\d{1,2})\s*[\/\-.]\s*(\d{1,2})/);if(dm){date=parseDate(dm[1]+"/"+dm[2]);l=l.slice(dm[0].length).replace(/^[\s,،:\-]+/,"")}
    for(const part of l.split(/\s*[,،؛;]\s*/)){const half=/(^|\s)نص\s*$/.test(part);const name=part.replace(/\s*نص\s*$/,"").replace(/^[\d\-.)\s]+/,"").trim();if(name)out.push({date,name,half})}}
  return out}
function prePrice(p,date){const ks=(p?.packs||[]).filter(k=>extFamily(k.typeId)==="علاج طبيعي"||!k.typeId).sort((a,b)=>(a.date||"").localeCompare(b.date||""));
  const k=ks.find(k=>(k.preUsed||0)>0)||ks[0];if(k)return{price:Math.round((k.price||0)/(k.sessions||1)),src:packTitle(k)};
  const r=p?.rates?.[physioId()];if(r!=null)return{price:r,src:"بالجلسة"};return null}
function preMatches(name){const n=normName(name);const all=Object.values(S.patients);const exact=all.filter(p=>normName(p.name)===n);if(exact.length)return exact;
  const pre=all.filter(p=>normName(p.name).startsWith(n+" "));if(pre.length)return pre;
  const tk=n.split(" ");return all.filter(p=>{const w=normName(p.name).split(" ");return tk.every(t=>w.includes(t))})} // "أنس أسامة" finds «أنس محمد أسامة»
function sheetPreComm(sid){const st=S.staff[sid];if(!st)return;const mine=(S.precomm||[]).filter(e=>e.sid===sid);
  PC={sid,rows:mine.length?mine.map(e=>({...e})):[]};
  openSheet(`${st.name} · جلسات قبل السيستم`,`<p class="sub" style="margin:0">الزق جلسات الورقة: سطر لكل يوم يبدأ بالتاريخ، والأسامي بفاصلة، واكتب «نص» جنب اللي اشتغله نص. السعر بيتجاب من ملف المريض، واللي مش معروف اكتبه بإيدك.</p>
  <textarea id="pc_text" style="min-height:110px" placeholder="3/10: أنس، محمد أحمد، عمر نص، محمود شكري"></textarea><button class="btn sm" data-act="pcRead">اقرا</button>
  <div id="pc_rows"></div><div class="err" id="formErr"></div><button class="btn primary" data-act="pcSave" data-id="${sid}">حفظ</button>`,()=>drawPC())}
function pcGroups(){const g={};for(const r of PC.rows){const k=normName(r.name);(g[k]=g[k]||{name:r.name,rows:[]}).rows.push(r)}return Object.values(g)}
function drawPC(){const el=document.getElementById("pc_rows");if(!el)return;const cm=cfg().commission?.[PC.sid]||{};let tot=0,n=0;
  el.innerHTML=PC.rows.length?`<div class="list">${pcGroups().map((g,i)=>{const ms=preMatches(g.name),r0=g.rows[0];const pid=r0.pid||(ms.length===1?ms[0].id:"");const auto=pid?prePrice(S.patients[pid]):null;
    const price=r0.price!=null&&r0.price!==""?r0.price:(auto?.price??"");const f=g.rows.filter(r=>!r.half).length,h=g.rows.length-f;const c=num(price)*(f*num(cm.full)+h*num(cm.half))/100;tot+=c;n+=f+h/2;
    return `<div class="row stack" style="cursor:default"><span class="t">${esc(g.name)} · ${f?`${f} كاملة`:""}${f&&h?" و":""}${h?`${h} نص`:""}</span><span class="end money">${money(Math.round(c))}</span>
    <span class="m">${g.rows.map(r=>esc(dmy(r.date))+(r.half?" (نص)":"")).join("، ")}</span><span></span>
    <span class="bar" style="grid-column:1/-1"><select data-pcpid="${i}" style="flex:1 1 160px"><option value="">${ms.length?"اختار الملف":"مفيش ملف بالاسم ده"}</option>${(ms.length?ms:[]).map(p=>`<option value="${p.id}" ${p.id===pid?"selected":""}>${esc(p.name)}</option>`).join("")}</select>
    <label class="f" style="flex:0 1 130px">سعر الجلسة<input data-pcprice="${i}" inputmode="decimal" value="${price}"></label>${auto?`<span class="sub">من ${esc(auto.src)}</span>`:price===""?`<span class="chip c-bad">قولي كان بيدفع كام</span>`:""}</span></div>`}).join("")}</div>
    <div class="note" style="display:flex;justify-content:space-between"><b>${n} حالة · النسبة</b><b>${money(Math.round(tot))}</b></div>`:"";
  el.querySelectorAll("[data-pcpid]").forEach(x=>x.addEventListener("change",()=>{const g=pcGroups()[+x.dataset.pcpid];g.rows.forEach(r=>{r.pid=x.value;r.price=null});drawPC()}));
  el.querySelectorAll("[data-pcprice]").forEach(x=>x.addEventListener("change",()=>{const g=pcGroups()[+x.dataset.pcprice];g.rows.forEach(r=>r.price=x.value===""?null:num(x.value));drawPC()}))}
async function pcSave(sid){const gs=pcGroups();const list=[];
  for(const g of gs){const ms=preMatches(g.name),r0=g.rows[0],pid=r0.pid||(ms.length===1?ms[0].id:""),auto=pid?prePrice(S.patients[pid]):null,price=r0.price!=null&&r0.price!==""?num(r0.price):auto?.price;
    if(price==null||price==="")return setErr(`اكتب سعر جلسة ${g.name}`);for(const r of g.rows)list.push({id:r.id||randId(),sid,date:r.date,name:r.name,half:!!r.half,pid:pid||null,price:num(price)})}
  if(list.some(e=>!e.date))return setErr("فيه سطر من غير تاريخ");
  await S.db.doc("priv/precomm").set({list:[...(S.precomm||[]).filter(e=>e.sid!==sid),...list]});
  audit("money","جلسات قبل السيستم لنسبة دكتور",{target:staffName(sid),info:`${list.length} جلسة · ${list.filter(e=>e.half).length} نص`});closeSheet();toast("اتحفظ")}
/* installments for equipment: shown on their own, apart from the month's net */
function monthDiff(a,b){const [y1,m1]=a.split("-").map(Number),[y2,m2]=b.split("-").map(Number);return (y2-y1)*12+(m2-m1)}
function instOf(m){return (S.inst||[]).map(p=>{const i=monthDiff(p.first,m)+1;return{p,i,due:i>=1&&i<=p.months,paid:!!p.paid?.[m],left:p.months-Object.keys(p.paid||{}).length}}).filter(x=>x.due)}
function instPanel(m){const list=S.inst||[];const cur=instOf(m);const dueT=cur.reduce((t,x)=>t+num(x.p.monthly),0),paidT=cur.filter(x=>x.paid).reduce((t,x)=>t+num(x.p.monthly),0);
  return `<div class="panel"><div class="sec-title"><h2>الأقساط (لوحدها)</h2><button class="btn sm" data-act="newInst">+ قسط</button></div>
  ${list.length?`<div class="list">${list.map(p=>{const i=monthDiff(p.first,m)+1,due=i>=1&&i<=p.months,paid=!!p.paid?.[m],nPaid=Object.keys(p.paid||{}).length,leftN=p.months-nPaid;
    return `<div class="row stack" style="cursor:default"><span class="t">${esc(p.name)} ${due?(paid?`<span class="chip c-ok">قسط ${i} من ${p.months} اتدفع ✓</span>`:`<span class="chip c-warn">قسط ${i} من ${p.months} لسه</span>`):nPaid>=p.months?`<span class="chip c-ok">خلص</span>`:""}</span><span class="end money">${money(p.monthly)}</span>
    <span class="m">الإجمالي ${money(p.total)} · اتدفع ${nPaid} قسط (${money(nPaid*p.monthly)}) · فاضل ${leftN} قسط (${money(leftN*p.monthly)})${leftN>0?` · آخر قسط ${esc(monthLabel(nextMonthN(p.first,p.months-1)))}`:""}</span><span></span>
    <span class="bar" style="grid-column:1/-1">${due&&!paid?`<button class="btn sm teal" data-act="payInst" data-id="${p.id}" data-m="${m}" data-confirm>اتدفع قسط ${esc(monthLabel(m))}</button>`:""}${due&&paid?`<button class="btn sm" data-act="unpayInst" data-id="${p.id}" data-m="${m}" data-confirm>لغي الدفع</button>`:""}<button class="btn sm danger" data-act="delInst" data-id="${p.id}" data-confirm>امسح</button></span></div>`}).join("")}</div>
  <div class="note" style="display:flex;justify-content:space-between"><b>أقساط ${esc(monthLabel(m))}</b><b>${money(dueT)}${paidT<dueT?` (اتدفع ${money(paidT)})`:" ✓"}</b></div>`:`<div class="empty"><b>مفيش أقساط</b>زي أجهزة اشتريتوها بالتقسيط.</div>`}</div>`}
function nextMonthN(m,n){let x=m;for(let i=0;i<n;i++)x=nextMonth(x);return x}
function sheetInst(){openSheet("قسط جديد",`<label class="f">على إيه<input id="in_name" placeholder="أجهزة العيادة"></label>
  <div class="grid2"><label class="f">الإجمالي<input id="in_total" inputmode="decimal" placeholder="150000"></label><label class="f">عدد الشهور<input id="in_months" inputmode="numeric" placeholder="8"></label>
  <label class="f">اتدفع كام قسط قبل الشهر ده<input id="in_before" inputmode="numeric" placeholder="0"></label></div><div class="note" id="in_sum">اكتب الإجمالي وعدد الشهور.</div><div class="err" id="formErr"></div>
  <button class="btn primary" data-act="saveInst">حفظ</button>`,()=>{const f=()=>{const t=num(val("in_total")),n=Math.round(num(val("in_months"))),b=Math.round(num(val("in_before")));
    document.getElementById("in_sum").innerHTML=t&&n?`القسط <b>${money(Math.round(t/n))}</b> في الشهر · الشهر ده القسط رقم <b>${b+1}</b> من ${n} · فاضل ${Math.max(0,n-b)} قسط (${money(Math.round(t/n)*Math.max(0,n-b))}) لحد ${monthLabel(nextMonthN(today().slice(0,7),Math.max(0,n-b-1)))}`:"اكتب الإجمالي وعدد الشهور."};["in_total","in_months","in_before"].forEach(i=>document.getElementById(i).addEventListener("input",f))})}
async function saveInst(){const name=val("in_name").trim()||"أقساط",total=num(val("in_total")),months=Math.round(num(val("in_months"))),before=Math.round(num(val("in_before")));
  if(!total||months<1)return setErr("اكتب الإجمالي وعدد الشهور");if(before>=months)return setErr("الأقساط اللي اتدفعت أكتر من عددها");
  const cur=today().slice(0,7);let first=cur;for(let i=0;i<before;i++)first=prevMonth(first);const paid={};let x=first;for(let i=0;i<before;i++){paid[x]="قبل السيستم";x=nextMonth(x)}
  await S.db.doc("priv/installments").set({list:[...(S.inst||[]),{id:randId(),name,total,months,monthly:Math.round(total/months),first,paid,at:Date.now()}]});
  audit("money","قسط جديد",{info:`${name} · ${money(total)} على ${months} شهور · اتدفع ${before}`});closeSheet();toast("اتسجل")}
async function setInst(id,m,on){const list=(S.inst||[]).map(p=>{if(p.id!==id)return p;const paid={...(p.paid||{})};if(on)paid[m]=today();else delete paid[m];return{...p,paid}});await S.db.doc("priv/installments").set({list});
  const p=(S.inst||[]).find(x=>x.id===id);audit("money",on?"دفع قسط":"لغى دفع قسط",{info:`${p?.name||""} · ${monthLabel(m)} · ${money(p?.monthly||0)}`});toast(on?"اتسجل":"اتلغى")}
function sheetBonus(sid,m){openSheet(`بونص ${staffName(sid)} · ${monthLabel(m)}`,`<div class="grid2"><label class="f">المبلغ<input id="bo_amt" inputmode="decimal"></label><label class="f">السبب (اختياري)<input id="bo_reason" placeholder="مثلاً شغل زيادة"></label></div>
  <p class="sub" style="margin:0">بيتزود على مرتب ${monthLabel(m)}.</p><div class="err" id="formErr"></div><button class="btn primary" data-act="saveBonus" data-id="${sid}" data-m="${m}">زوّد</button>`)}
async function saveBonus(sid,m){const amount=num(val("bo_amt"));if(!amount)return setErr("اكتب المبلغ");const reason=val("bo_reason").trim();
  await S.db.doc("priv/bonuses").set({list:[...(S.bonuses||[]),{id:randId(),sid,month:m,amount,reason,by:S.mySid,at:Date.now()}]});audit("money","بونص",{target:staffName(sid),info:`${money(amount)} · ${monthLabel(m)}${reason?" · "+reason:""}`});closeSheet();toast("البونص اتزود")}
/* what was entered with this month's dates after the month ended: why a close report changes from one day to the next */
async function sheetLateEntries(m){await ensureMonth(m).catch(()=>{});await ensureAuditOld();const since=new Date(nextMonth(m)+"-01T00:00:00").getTime();
  const pays=Object.values(S.payments).filter(p=>(p.date||"").startsWith(m)&&!noCash(p)&&(p.createdAt||0)>=since).sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
  const log=Object.values(S.audit||{}).filter(r=>(r.date||"").startsWith(m)&&(r.t||0)>=since).sort((a,b)=>(a.t||0)-(b.t||0));
  const sum=k=>pays.filter(p=>mKey(p.method)===k).reduce((t,p)=>t+(p.amount||0),0),when=t=>new Date(t).toLocaleString("ar-EG-u-nu-latn",{day:"numeric",month:"numeric",hour:"numeric",minute:"2-digit"});
  openSheet(`اتسجل بتاريخ ${monthLabel(m)} بعد ما الشهر خلص`,`<p class="sub" style="margin:0">كل اللي اتسجل بتاريخ في ${esc(monthLabel(m))} بعد يوم 1 في الشهر اللي بعده. ده اللي بيخلّي تقرير القفل يتغير من يوم ليوم. لو حاجة منهم دخلت فعلاً الشهر اللي بعده، افتحها وصلّح تاريخها.</p>
  <h3 style="font-size:14px;margin:6px 0 2px">دفعات (${pays.length}) · كاش ${money(sum("cash"))} · InstaPay ${money(sum("insta"))} · فيزا ${money(sum("visa"))}</h3>
  ${pays.length?`<div class="list">${pays.map(p=>`<div class="row stack" style="cursor:default"><span class="t">${esc(p.patientName||"")} · ${money(p.amount)} ${esc(METHODS[p.method]||"كاش")}</span><span class="end bar">${p.patientId&&S.patients[p.patientId]?`<button class="btn sm" data-act="openPatient" data-id="${p.patientId}">الملف</button>`:""}</span><span class="m">بتاريخ ${esc(dmy(p.date))} · اتسجلت ${esc(when(p.createdAt))}${p.by?` · ${esc(staffName(p.by))}`:""}${p.note?` · ${esc(p.note)}`:""}</span><span></span></div>`).join("")}</div>`:`<p class="sub" style="margin:0">مفيش دفعات اتسجلت متأخر.</p>`}
  <h3 style="font-size:14px;margin:10px 0 2px">كل التعديلات بتاريخ ${esc(monthLabel(m))} من ساعتها (${log.length})</h3>
  ${log.length?`<div class="list">${log.map(r=>`<div class="row stack" style="cursor:default"><span class="t">${esc(r.act||"")} · ${esc(r.target||"")}</span><span class="end"></span><span class="m">${esc(when(r.t))} · ${esc(r.whoName||"")} · بتاريخ ${esc(dmy(r.date))}${r.info?` · ${esc(r.info)}`:""}${r.before||r.after?` · ${esc(r.before||"—")} ← ${esc(r.after||"—")}`:""}</span><span></span></div>`).join("")}</div>`:`<p class="sub" style="margin:0">مفيش.</p>`}`)}
/* month-close report: one printable page with everything that closes the month */
function monthReportSpec(m){ // the month-close report as data: drawn on screen and written to a real PDF from the same thing
  const rv=revenue(m),ex=expByCat(m),pr=payroll(m),salT=pr.reduce((t,x)=>t+x.total,0),extT=rv.extShareCenter,net=Math.round(rv.collected-salT-ex.t-extT),instT=instOf(m).reduce((t,x)=>t+num(x.p.monthly),0);
  const vb=exts(true).reduce((t,x)=>t+vaultOf(x).bal,0),payersOwed=payers().reduce((t,P)=>t+Math.max(0,payerOwed(P.id)),0),n=v=>Math.round(v).toLocaleString("en-US");
  const extRowsM=exts(true).map(x=>{let v=0,sh=0,left=0;let p=extPeriod(x,m+"-01");const mEnd=dstr(dnum(nextMonth(m)+"-01")-1);for(let i=0;i<8&&p.from<=mEnd;i++){const it=extItems(x,p,false);for(const r of it.items)if(!r.date||r.date.startsWith(m)){v+=r.value;sh+=r.share;if(r.src==="in"?r.paidTo===false:r.src==="out"&&!r.settled)left+=r.share}p=extPeriod(x,dstr(dnum(p.to)+1))}return{x,v,sh,left:Math.round(left)}}).filter(r=>r.v); // what's still hers from this month's sessions only (a period running into next month doesn't bring its sessions in)
  const secs=[];
  secs.push({title:"خزنة المركز: دخل الشهر",w:[3,2],head:["البند","المبلغ"],rows:[["كاش",n(rv.cash)],["InstaPay",n(rv.insta)],["فيزا",n(rv.visa)],...(rv.fromExt?[["نصيب المركز من الدكاترة اللي بره",n(rv.fromExt)]]:[])],foot:["الإجمالي",n(rv.collected)],note:rv.adj?`المحسوب ${n(rv.raw)} · تسوية ${rv.adj>0?"+":"-"}${n(Math.abs(rv.adj))}`:""});
  secs.push({title:"المرتبات",w:[2.2,1.4,2.6,1.4],head:["الاسم","الأساسي","الإضافات","الإجمالي"],rows:pr.filter(x=>x.total||x.sal).map(x=>[x.s.name,n(x.sal),[x.otPay?`أوفر تايم ${n(x.otPay)}`:"",x.comm?`نسبة ${n(x.comm)}`:"",(x.bonus||0)+(x.extra2||0)?`بونص ${n((x.bonus||0)+(x.extra2||0))}`:"",x.deduction?`خصم ${n(x.deduction)}`:""].filter(Boolean).join("\n")||"-",n(x.total)]),foot:["الإجمالي","","",n(salT)]});
  if(extRowsM.length)secs.push({title:"الدكاترة اللي بره",w:[2.4,1.4,1.4,1.4],head:["الدكتورة","الإجمالي","حقها","للمركز"],rows:extRowsM.map(r=>[`${r.x.name}\n${r.left>0?`لسه ليها ${n(r.left)}`:"اتحاسبت"}`,n(r.v),n(r.sh),n(r.v-r.sh)])});
  secs.push({title:"المصروفات",w:[3,2],head:["البند","المبلغ"],rows:[["الإيجار",n(ex.rent)],...Object.entries(ex.o).filter(([c])=>!/إيجار|ايجار/.test(c)).sort((a,b)=>b[1]-a[1]).map(([c,v])=>[c,n(v)])],foot:["الإجمالي",n(ex.t)]});
  secs.push({title:"الصافي",w:[3,2],head:["","المبلغ"],rows:[["دخل الشهر",n(rv.collected)],["- المرتبات",n(salT)],...(extT?[["- حق دكاترة من بره من فلوس المركز",n(extT)]]:[]),["- المصروفات والإيجار",n(ex.t)],{bold:1,cells:["صافي الشهر",n(net)]},...(instT?[["- أقساط الشهر (لوحدها)",n(instT)],{bold:1,cells:["بعد الأقساط",n(net-instT)]}]:[])]});
  secs.push({title:"على جنب",w:[3,2],head:["","المبلغ"],rows:[["خزنة الدكاترة اللي بره (مستنية حساب)",n(vb)],["على المرضى (لسه مدفعوش)",n(rv.unpaid)],...(payers().length?[["على الجهات (زي النادي)",n(payersOwed)]]:[])]});
  return{title:`تقرير قفل شهر ${monthLabel(m)}`,file:`تقرير ${monthLabel(m)}`,secs,foot:`اتعمل يوم ${dmy(today())}${isLocked(m+"-01")?" · الشهر مقفول":""}`}}
function specHtml(sp){const T=s=>`<div class="rf" style="margin-top:8px"><b>${esc(s.title)}</b></div><table class="rt"><thead><tr>${s.head.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${s.rows.map(r=>{const c=Array.isArray(r)?r:r.cells;return `<tr${r.bold?' class="tot"':""}>${c.map(x=>`<td${String(x).includes("\n")?' style="font-size:.85em;line-height:1.5"':""}>${esc(x).replace(/\n/g,"<br>")}</td>`).join("")}</tr>`}).join("")}${s.foot?`<tr class="tot">${s.foot.map(f=>`<td>${esc(f)}</td>`).join("")}</tr>`:""}</tbody></table>${s.note?`<div class="rf" style="font-size:.85em">${esc(s.note)}</div>`:""}`;
  return `<div class="a5" dir="rtl"><img class="wm" src="icons/watermark.png" alt="">
  <table class="pg"><thead><tr><td><div class="pgtop"></div></td></tr></thead><tfoot><tr><td><div class="pgbot"></div></td></tr></tfoot><tbody><tr><td>
  <div class="rh">Stride Clinic</div><div class="rtitle">${esc(sp.title)}</div>${sp.secs.map(T).join("")}
  <div class="rf" style="margin-top:6px">${esc(sp.foot)}</div><div class="rsign"><img src="icons/signature.png" alt="${CLINIC.sign}"></div></td></tr></tbody></table>
  <div class="rfoot" dir="rtl"><div>${CLINIC.name}</div><div>${CLINIC.addr}</div><div dir="ltr">${CLINIC.phones}</div></div></div>`}
function monthReportHtml(m){const sp=monthReportSpec(m);PRINTSPEC=sp;return specHtml(sp)}
let PRINTSPEC=null;
async function b64(url){const r=await fetch(url);const b=new Uint8Array(await r.arrayBuffer());let s="";for(let i=0;i<b.length;i+=0x8000)s+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000));return btoa(s)}
async function imgData(url){const im=new Image();im.src=url;await im.decode();const c=document.createElement("canvas");c.width=im.naturalWidth;c.height=im.naturalHeight;c.getContext("2d").drawImage(im,0,0);return{d:c.toDataURL("image/png"),w:im.naturalWidth,h:im.naturalHeight}}
async function specPdf(sp){ // jsPDF shapes the Arabic and orders right-to-left itself; Amiri carries every letter form it needs
  await loadScript("vendor/jspdf.umd.min.js");const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a4"});
  const [fr,fb]=await Promise.all([b64("fonts/Amiri-Regular.ttf"),b64("fonts/Amiri-Bold.ttf")]);d.addFileToVFS("ar.ttf",fr);d.addFont("ar.ttf","ar","normal");d.addFileToVFS("arb.ttf",fb);d.addFont("arb.ttf","ar","bold");
  let wm=null,sg=null;try{[wm,sg]=await Promise.all([imgData("icons/watermark.png"),imgData("icons/signature.png")])}catch(e){}
  const PW=210,PH=297,L=16,R=PW-16,W=R-L;let y=0,page=0;
  const deco=()=>{if(wm){const w=110,h=w*wm.h/wm.w;try{d.setGState(new d.GState({opacity:.3}))}catch(e){}d.addImage(wm.d,"PNG",(PW-w)/2,(PH-h)/2,w,h,undefined,"FAST");try{d.setGState(new d.GState({opacity:1}))}catch(e){}}
    d.setFont("ar","normal");d.setFontSize(9);d.setTextColor(90);d.text(`${CLINIC.name} · ${CLINIC.addr}`,PW/2,PH-12,{align:"center"});d.text(CLINIC.phones,PW/2,PH-7,{align:"center"});d.setTextColor(0)};
  const newPage=()=>{if(page++)d.addPage();deco();y=18};newPage();
  d.setFont("ar","bold");d.setFontSize(20);d.text("Stride Clinic",PW/2,y+4,{align:"center"});y+=13;d.setFontSize(15);d.text(sp.title,PW/2,y,{align:"center"});y+=8;
  const fit=h=>{if(y+h>PH-22)newPage()};
  for(const s of sp.secs){fit(22);if(s.title){d.setFont("ar","bold");d.setFontSize(13);d.text(s.title,R,y+4,{align:"right"});y+=8}
    const tw=s.w.reduce((a,b)=>a+b,0),cw=s.w.map(x=>x/tw*W);
    const row=(cells,head,bold)=>{d.setFont("ar",head||bold?"bold":"normal");d.setFontSize(11);const lines=cells.map((c,i)=>d.splitTextToSize(String(c??""),cw[i]-4));const h=Math.max(...lines.map(l=>l.length))*5+3;fit(h);
      let x=R;cells.forEach((c,i)=>{const w=cw[i];if(head||bold){d.setFillColor(head?226:240,head?232:243,head?240:247);d.rect(x-w,y,w,h,"F")}d.setDrawColor(150);d.rect(x-w,y,w,h);
        lines[i].forEach((t,k)=>d.text(t,x-2,y+5+k*5,{align:"right"}));x-=w});y+=h};
    if(s.head)row(s.head,true);for(const r of s.rows)Array.isArray(r)?row(r):row(r.cells,false,true);if(s.foot)row(s.foot,false,true);
    if(s.note){d.setFont("ar","normal");d.setFontSize(10);fit(6);d.text(s.note,R,y+4,{align:"right"});y+=6}y+=4}
  fit(30);d.setFont("ar","normal");d.setFontSize(10);if(sp.foot)d.text(sp.foot,R,y+4,{align:"right"});y+=6;if(sg){const w=40,h=w*sg.h/sg.w;d.addImage(sg.d,"PNG",L,y,w,h)}
  return d}
/* «مرتبي»: each person sees only their final salary for months that are over, and whether a bonus is in it */
function vMyPay(){const list=Object.values(S.mypay||{}).sort((a,b)=>(b.month||"").localeCompare(a.month||""));
  const det=p=>p.detail?`<div class="list" style="grid-column:1/-1;margin-top:6px">${[["الأساسي",p.sal],p.otPay?["أوفر تايم",p.otPay]:null,p.full||p.half?[`الحالات: ${p.full+p.half/2} حالة${p.half?` (${p.full} كاملة و${p.half} نص)`:""}`,p.comm]:null,p.bonusAmt?["بونص",p.bonusAmt]:null,p.deduction?["خصم",-p.deduction]:null].filter(Boolean).map(([l,v])=>`<div class="row" style="cursor:default"><span class="t">${esc(l)}</span><span class="end money" ${v<0?`style="color:var(--bad)"`:""}>${v<0?"− ":""}${money(Math.abs(v))}</span></div>`).join("")}</div>`:"";
  return list.length?`<div class="list">${list.map(p=>`<div class="row stack" style="cursor:default"><span class="t"><b>${esc(monthLabel(p.month))}</b></span><span class="end money" style="font-size:20px">${money(p.total)}</span><span class="m">${p.bonus&&!p.detail?`<span class="chip c-ok">✓ متزود عليه بونص</span>`:""}</span><span></span>${det(p)}</div>`).join("")}</div>`
    :`<div class="empty"><b>لسه مفيش مرتبات</b>مرتب كل شهر بيظهر هنا أول ما الشهر يخلص.</div>`}
let payPubAt=0,payPubBusy=false;
async function autoPublishPay(force){ // the owner's app publishes last month's salaries by itself once the month is over, and keeps them right if something changes later
  // only once everything has arrived from the server (sessions, attendance, bonuses, sessions from before the system…), never from a half-loaded start
  if(S.role!=="owner"||payPubBusy||!S.config||S.payPub===undefined||S.precomm===undefined||S.bonuses===undefined||S.leaves===undefined||S.closes===undefined||!S.live?.visits||!navigator.onLine)return;
  if(Date.now()-(S.subsAt||0)<25000){setTimeout(autoPublishPay,26000-(Date.now()-(S.subsAt||0)));return}
  if(!force&&Date.now()-payPubAt<20000)return;const pm=prevMonth(today().slice(0,7));
  if(monthLoading(pm)){ensureMonth(pm);return}if(!Object.keys(S.staff||{}).length)return;payPubAt=Date.now();payPubBusy=true;
  try{const b=S.db.batch();let n=0;for(const x of payroll(pm)){if(x.s.me||x.fixed||!(x.total>0))continue;const id=`${pm}_${x.s.id}`,bAmt=Math.round((x.bonus||0)+(x.extra2||0)),d={sid:x.s.id,month:pm,total:Math.round(x.total),bonus:!!bAmt};
      if(cfg().payDetail[x.s.id])Object.assign(d,{detail:true,sal:Math.round(x.sal),otPay:Math.round(x.otPay),comm:Math.round(x.comm),full:x.full,half:x.half,bonusAmt:bAmt,deduction:Math.round(x.deduction||0)}); // e.g. Dr. Mohamed: the parts, never the cases themselves
      const o=S.payPub?.[id],same=o&&["total","bonus","detail","sal","otPay","comm","full","half","bonusAmt","deduction"].every(k=>(o[k]??null)===(d[k]??null));
      if(!same){b.set(S.db.doc("pay/"+id),{...d,at:Date.now()});n++}}
    if(n)await b.commit();S.payPubLast=Date.now();if(force)toast(n?`اتحدّث مرتب ${n}`:"المرتبات اللي عندهم مظبوطة")}catch(e){console.warn("pay",e)}finally{payPubBusy=false}}
/* end-of-day cash drawer: what should be in it, what's counted, what's handed to the owner, what stays for tomorrow */
function drawerOpening(d){const prev=Object.keys(S.drawer||{}).filter(x=>x<d).sort().pop();if(!prev)return{from:null,amt:0,gap:0};
  let amt=num(S.drawer[prev].carry),gap=0;for(let n=dnum(prev)+1;n<dnum(d);n++){const g=drawerMoves(dstr(n));if(g.cashIn||g.out){gap++;amt+=g.cashIn-g.out}} /* days nobody closed: their cash is still in the drawer */
  return{from:prev,amt,gap}}
function drawerDay(d){const g=drawerMoves(d),op=drawerOpening(d);return{d,op,...g,expected:op.amt+g.cashIn-g.out,closed:S.drawer?.[d]||null}}
function drawerMoves(d){const dm=dayMoney(x=>x===d);let cashIn=dm.cash,insta=dm.insta,visa=dm.visa,out=0;const outs=[];
  for(const x of Object.values(S.expenses))if(x.date===d&&!x.notDrawer){out+=num(x.amount);outs.push(`${x.category} ${money(x.amount)}`)}
  const xo={};for(const p of (S.ext?.pays||[]))if(p.date===d)xo[p.sid]=(xo[p.sid]||0)+num(p.amount);
  for(const e of (S.ext?.manual||[]))if(e.settled&&e.paidDate===d)xo[e.sid]=(xo[e.sid]||0)+manualCalc(e).share;
  for(const [sid,a] of Object.entries(xo))if(a){out+=a;outs.push(`${extById(sid)?.name||"دكتور من بره"} ${money(a)}`)}
  return{cashIn,insta,visa,out,outs}}
function drawerPanel(d){if(!isAdmin())return "";const D=drawerDay(d),c=D.closed;
  const line=(l,v,sign)=>`<div class="row" style="cursor:default"><span class="t">${l}</span><span class="end money">${sign||""}${money(v)}</span></div>`;
  return `<div class="panel" ${c?"":`style="border-color:var(--warn)"`}><div class="sec-title"><h2>خزنة ${esc(dayLabel(d))}</h2>${c?`<span class="chip c-ok">اتقفلت ✓</span>`:""}</div>
  <div class="list">${line(`كان فيها${D.op.from?` من ${esc(dmy(D.op.from))}${D.op.gap?` <span class="sub">+ ${D.op.gap} يوم متقفلش</span>`:""}`:""}`,D.op.amt)}${line("دخل كاش",D.cashIn,"+ ")}${line(`طلع من الدرج${D.outs.length?` <span class="sub">(${D.outs.map(esc).join("، ")})</span>`:""}`,D.out,"− ")}
  <div class="row" style="cursor:default"><span class="t"><b>المفروض يكون فيها</b></span><span class="end money"><b>${money(D.expected)}</b></span></div></div>
  <p class="sub" style="margin:0">InstaPay النهارده ${money(D.insta)} وفيزا ${money(D.visa)} (مش في الدرج).</p>
  ${c?`<div class="note">اتعد <b>${money(c.counted)}</b>${c.diff?` · <b style="color:var(--bad)">${c.diff<0?"ناقص":"زيادة"} ${money(Math.abs(c.diff))}</b>${c.reason?` (${esc(c.reason)})`:""}`:" · مظبوط ✓"} · اتسلّم لد. محي <b>${money(c.handed)}</b> · فضل في الدرج <b>${money(c.carry)}</b><br><span class="sub">قفلتها ${esc(staffName(c.by))} ${esc(new Date(c.at).toLocaleTimeString("ar-EG-u-nu-latn",{hour:"numeric",minute:"2-digit"}))}</span></div>${S.role==="owner"?`<button class="btn sm" data-act="drawerOpen" data-id="${d}" data-confirm>افتح الخزنة تاني</button>`:""}`
  :`<button class="btn primary" data-act="drawerSheet" data-id="${d}">اقفل الخزنة</button>`}</div>`}
function sheetDrawer(d){const D=drawerDay(d);openSheet(`قفل خزنة ${dayLabel(d)}`,`<div class="note">المفروض يكون في الدرج <b>${money(D.expected)}</b></div>
  <div class="grid2"><label class="f">عدّيتي كام في الدرج؟<input id="dw_count" inputmode="decimal"></label><label class="f">اتسلّم لد. محي كام؟<input id="dw_hand" inputmode="decimal" placeholder="0 لو مشي بدري"></label></div>
  <label class="f" id="dw_rbox" hidden>سبب الفرق<input id="dw_reason"></label><div class="note" id="dw_sum">اكتبي الفلوس اللي في الدرج.</div><div class="err" id="formErr"></div>
  <button class="btn primary" data-act="drawerClose" data-id="${d}">اقفل الخزنة</button>`);wireDrawer()}
function wireDrawer(){const c=document.getElementById("dw_count");if(!c||c.dataset.w)return;c.dataset.w="1";const h=document.getElementById("dw_hand"),d=document.querySelector("[data-act=drawerClose]")?.dataset.id;
  const f=()=>{const D=drawerDay(d),cnt=num(c.value),diff=Math.round(cnt-D.expected),hand=num(h.value);document.getElementById("dw_rbox").hidden=!(c.value&&diff);
    document.getElementById("dw_sum").innerHTML=c.value===""?"اكتبي الفلوس اللي في الدرج.":`${diff?`<b style="color:var(--bad)">${diff<0?"ناقص":"زيادة"} ${money(Math.abs(diff))}</b>`:"مظبوط ✓"} · هيفضل في الدرج لبكره <b>${money(cnt-hand)}</b>`};
  c.addEventListener("input",f);h.addEventListener("input",f)}
async function drawerClose(d){const D=drawerDay(d),cs=val("dw_count").trim();if(cs==="")return setErr("اكتبي الفلوس اللي في الدرج");const counted=num(cs),handed=num(val("dw_hand")),diff=Math.round(counted-D.expected),reason=val("dw_reason").trim();
  if(diff&&!reason)return setErr("اكتبي سبب الفرق");if(handed>counted)return setErr("اللي اتسلّم أكتر من اللي في الدرج");
  const rec={opening:D.op.amt,cashIn:D.cashIn,out:D.out,insta:D.insta,visa:D.visa||0,expected:D.expected,counted,diff,reason,handed,carry:counted-handed,by:S.mySid,at:Date.now()};
  await S.db.doc("cfg/drawer").set({days:{[d]:rec}},{merge:true});
  audit("money","قفل الخزنة",{date:d,info:`المفروض ${money(D.expected)} · اتعد ${money(counted)}${diff?` · ${diff<0?"ناقص":"زيادة"} ${money(Math.abs(diff))} (${reason})`:""} · اتسلّم ${money(handed)}`});
  alertOwner(`الخزنة اتقفلت · ${dmy(d)}`,`فيها ${money(counted)}${diff?` · ${diff<0?"ناقص":"زيادة"} ${money(Math.abs(diff))} (${reason})`:" · مظبوطة"} · اتسلّملك ${money(handed)} · فضل ${money(counted-handed)}`,diff?5:3);closeSheet();toast("الخزنة اتقفلت")}
function drawerNag(){if(S.role!=="owner")return "";const y=dstr(dnum(today())-1);const D=drawerDay(y);if(D.closed||(!D.cashIn&&!D.out))return "";
  return `<div class="note" style="margin-bottom:10px;border-color:var(--warn)">خزنة امبارح (${esc(dmy(y))}) متقفلتش: دخل كاش ${money(D.cashIn)}، والمفروض يكون فيها ${money(D.expected)}.</div>`}
function drawerHistory(m){const ds=Object.entries(S.drawer||{}).filter(([d])=>d.startsWith(m)).sort((a,b)=>b[0].localeCompare(a[0]));if(!ds.length)return "";
  const tot=ds.reduce((t,[,c])=>t+num(c.handed),0),diffT=ds.reduce((t,[,c])=>t+num(c.diff),0);
  return `<div class="panel"><h2>الخزنة يوم بيوم</h2><div class="list">${ds.map(([d,c])=>`<div class="row" style="cursor:default"><span class="t">${esc(dayLabel(d))} ${c.diff?`<span class="chip c-bad">${c.diff<0?"ناقص":"زيادة"} ${money(Math.abs(c.diff))}</span>`:`<span class="chip c-ok">مظبوطة</span>`}</span><span class="end money"><span class="sub">اتسلّم</span> ${money(c.handed)}</span><span class="m">المفروض ${money(c.expected)} · اتعد ${money(c.counted)} · فضل ${money(c.carry)}${c.reason?` · ${esc(c.reason)}`:""} · ${esc(staffName(c.by))}</span><span></span></div>`).join("")}</div>
  <div class="note" style="display:flex;justify-content:space-between"><b>اتسلّملك الشهر ده</b><b>${money(tot)}${diffT?` · فرق ${diffT<0?"ناقص":"زيادة"} ${money(Math.abs(diffT))}`:""}</b></div></div>`}
function hadeerPlan(force){ // one-time: what's on the system + the pre-system part = the paper (October: 3,800 · 2,470 / 1,330, not paid yet)
  if(S.role!=="owner"||today()>"2026-11-15")return null;
  const pt=r=>extFamily(r)==="علاج طبيعي"; // the paper is her physio cases only
  const calc=x=>{const rows=extRows(x.id,d=>d>="2026-10-01"&&d<="2026-10-29").filter(r=>pt(r.v.typeId));const packs=[];
    for(const p of Object.values(S.patients))for(const k of p.packs||[])if(packExtOf(p.id,k.id)===x.id&&pt(k.typeId)&&(k.preUsed||0)>0&&(k.date||"")>="2026-10-01")packs.push({p,k,v:Math.round((k.price||0)/(k.sessions||1)*k.preUsed)});
    return{x,rows,packs,sysV:rows.reduce((t,r)=>t+r.value,0),sysS:Math.round(rows.reduce((t,r)=>t+(r.pct==null?r.value*0.65:r.share),0)),preV:packs.reduce((t,a)=>t+a.v,0)}};
  const cands=exts(true).filter(e=>/هدير/.test(e.name||"")).map(calc).sort((a,b)=>(b.sysV+b.preV)-(a.sysV+a.preV));const H=cands[0];if(!H)return null;
  if(!force&&extManual(H.x.id).some(e=>e.total===1&&e.month==="2026-10"))return null;
  H.add=3800-H.sysV-H.preV;return H}
async function hadeerSave(){const H=hadeerPlan();if(!H||H.add<0)return;const x=H.x;
  const list=(S.ext?.list||[]).map(e=>e.id!==x.id||(e.rates||[]).some(q=>q.typeId==="*"&&q.by==="self")?e:{...e,rates:[...(e.rates||[]),{typeId:"*",by:"self",pct:65}]});
  const base={sid:x.id,typeId:physioId()||"*",count:1,self:true,settled:false,date:"2026-10-29",month:"2026-10",total:1,by:S.mySid,at:Date.now()};
  const lines=[];if(H.preV>0)lines.push({...base,id:randId(),patient:`جلسات قبل السيستم من الباكدجات (${H.packs.map(a=>`${a.p.name} ${a.k.preUsed}`).join("، ")})`,price:H.preV,fromPack:true});
  if(H.add>0)lines.push({...base,id:randId(),patient:"قبل السيستم برّه الباكدجات (زي الكشف)",price:H.add});
  if(!lines.length)lines.push({...base,id:randId(),patient:"مفيش حاجة قبل السيستم",price:0});
  await S.db.doc("cfg/ext").set({list,manual:[...(S.ext?.manual||[]),...lines]},{merge:true});
  audit("money","حساب دكتور من بره قبل السيستم",{target:x.name,info:`أكتوبر: على السيستم ${money(H.sysV)} + من الباكدجات قبل السيستم ${money(H.preV)} + غيرها ${money(H.add)} = 3,800`});toast("اتسجل")}
function hadeerHtml(){if(S.ext?.octReset)return "";const H=hadeerPlan();if(!H)return "";const totS=H.sysS+Math.round((H.preV+Math.max(0,H.add))*0.65),tot=H.sysV+H.preV+Math.max(0,H.add);
  return `<div class="panel" style="border-color:var(--warn)"><h2>حساب ${esc(H.x.name)} لأكتوبر (من الورقة)</h2>
  <div class="list"><div class="row" style="cursor:default"><span class="t">على السيستم (1 ← 29 أكتوبر)</span><span class="end money">${money(H.sysV)}</span><span class="m">${H.rows.map(r=>`${esc(r.v.patientName)} ${esc(dmy(r.v.date))}`).join("، ")||"مفيش"}</span><span></span></div>
  <div class="row" style="cursor:default"><span class="t">قبل السيستم من الباكدجات</span><span class="end money">${money(H.preV)}</span><span class="m">${H.packs.map(a=>`${esc(a.p.name)}: ${a.k.preUsed} × ${money(Math.round((a.k.price||0)/(a.k.sessions||1)))}`).join(" · ")||"مفيش"} · فلوسها جوه الباكدج</span><span></span></div>
  <div class="row" style="cursor:default"><span class="t">قبل السيستم برّه الباكدجات (زي الكشف)</span><span class="end money">${money(H.add)}</span><span class="m">الباقي عشان يكمل 3,800</span><span></span></div></div>
  <div class="note">الإجمالي <b>${money(tot)}</b> · حقها <b>${money(totS)}</b> · للمركز <b>${money(tot-totS)}</b> · لسه مخدتش${totS===2470&&tot===3800?" ✓":` <b style="color:var(--bad)">(المفروض 3,800 · 2,470)</b>`}</div>
  ${H.add>=0?`<button class="btn primary" data-act="hadeerSave" data-confirm>سجّل على كده</button>`:`<p class="sub" style="margin:0;color:var(--bad)">المتسجل أكتر من الورقة. ابعتلي سكرين شوت.</p>`}</div>`}
function octResetPlan(){ // October for both outside doctors, rebuilt from the papers: wipe what was entered before and redo it once
  if(S.role!=="owner"||today()>"2026-11-20"||S.ext?.octReset)return null;
  const M=exts(true).find(e=>/من[ةه]/.test(e.name||"")),H=hadeerPlan(true);if(!M&&!H)return null;
  const hLater=H?extRows(H.x.id,d=>d>="2026-10-30"&&d<="2026-10-31"):[],mRows=M?extRows(M.id,d=>d>="2026-10-01"&&d<="2026-10-28"):[];return{M,H,mRows,hLater,hLaterV:hLater.reduce((t,r)=>t+r.value,0),hLaterS:hLater.reduce((t,r)=>t+(r.pct==null?Math.round(r.value*0.65):r.share),0)}}
function octResetHtml(){const R=octResetPlan();if(!R)return "";const H=R.H;
  return `<div class="panel" style="border-color:var(--warn)"><h2>حساب أكتوبر من الورق (من الأول)</h2><p class="sub" style="margin:0">كل اللي اتسجل قبل كده لحسابات الدكاترة اللي بره في أكتوبر هيتشال، ويتحسب من جديد كده بس. المرضى بيفضلوا تبعهم زي ما هم.</p>
  <div class="list">${R.M?`<div class="row" style="cursor:default"><span class="t"><b>${esc(R.M.name)}</b> · 1 ← 14 أكتوبر ✓ اتحاسبت</span><span class="end money">4,000</span><span class="m">خدت 2,600 · للمركز 1,400</span><span></span></div>
    <div class="row" style="cursor:default"><span class="t"><b>${esc(R.M.name)}</b> · 15 ← 28 أكتوبر ✓ اتحاسبت</span><span class="end money">3,800</span><span class="m">خدت 2,470 · للمركز 1,330</span><span></span></div>`:""}
  ${R.mRows.length?`<div class="row" style="cursor:default"><span class="t" style="color:var(--bad)">${esc(R.M.name)}: جلسات على السيستم في أكتوبر هتفضل وهتتزود</span><span class="end money">${money(R.mRows.reduce((t,r)=>t+r.value,0))}</span><span class="m">${R.mRows.map(r=>`${esc(r.v.patientName)} ${esc(dmy(r.v.date))}`).join("، ")} · لو دي مش المفروض تتحسب ابعتلي سكرين شوت</span><span></span></div>`:""}
  ${H?`<div class="row" style="cursor:default"><span class="t"><b>${esc(H.x.name)}</b> · من الورقة (لحد 29 أكتوبر)</span><span class="end money">3,800</span><span class="m">حقها 2,470 · للمركز 1,330</span><span></span></div>
    <div class="row" style="cursor:default"><span class="t"><b>${esc(H.x.name)}</b> · على السيستم 30 و31 أكتوبر</span><span class="end money">${money(R.hLaterV)}</span><span class="m">${R.hLater.map(r=>`${esc(r.v.patientName)} ${esc(dmy(r.v.date))}`).join("، ")||"مفيش"} · حقها ${money(R.hLaterS)} · للمركز ${money(R.hLaterV-R.hLaterS)}</span><span></span></div>`:""}</div>
  ${H?`<div class="note"><b>${esc(H.x.name)} لأكتوبر:</b> الإجمالي <b>${money(3800+R.hLaterV)}</b> · ليها <b>${money(2470+R.hLaterS)}</b> · للمركز <b>${money(1330+R.hLaterV-R.hLaterS)}</b> · لسه مخدتش</div>`:""}
  <button class="btn primary" data-act="octReset" data-confirm>احسبها كده من الأول</button></div>`}
async function octReset(){const R=octResetPlan();if(!R)return;const M=R.M,H=R.H,ids=new Set([M?.id,H?.x.id].filter(Boolean));
  const keep=(S.ext?.manual||[]).filter(e=>!ids.has(e.sid)),lines=[];const pt=physioId()||"*";
  if(M){const q1=extPeriod(M,"2026-10-05"),q2=extPeriod(M,"2026-10-20");const L=(q,total,paid)=>({id:randId(),sid:M.id,patient:`حساب الفترة ${dmy(q.from)} ← ${dmy(q.to)}`,typeId:"*",count:1,price:total,self:true,settled:true,date:q.to,paidDate:paid,month:"2026-10",total:1,by:S.mySid,at:Date.now()});lines.push(L(q1,4000,"2026-10-15"),L(q2,3800,"2026-10-30"))}
  if(H){const base={sid:H.x.id,typeId:pt,count:1,self:true,settled:false,date:"2026-10-29",month:"2026-10",total:1,by:S.mySid,at:Date.now()};
    if(H.preV>0)lines.push({...base,id:randId(),patient:`جلسات قبل السيستم من الباكدجات (${H.packs.map(a=>`${a.p.name} ${a.k.preUsed}`).join("، ")})`,price:H.preV,fromPack:true});
    if(H.add>0)lines.push({...base,id:randId(),patient:"قبل السيستم برّه الباكدجات (زي الكشف)",price:H.add})}
  const pays=(S.ext?.pays||[]).filter(p=>!(ids.has(p.sid)&&(p.from||"")>="2026-09-15"&&(p.from||"")<="2026-10-31"));
  const list=(S.ext?.list||[]).map(e=>!ids.has(e.id)||(e.rates||[]).some(q=>q.typeId==="*"&&q.by==="self")?e:{...e,rates:[...(e.rates||[]),{typeId:"*",by:"self",pct:65}]});
  await S.db.doc("cfg/ext").set({manual:[...keep,...lines],pays,list,octReset:true},{merge:true});
  audit("money","حساب أكتوبر للدكاترة اللي بره من الورق",{info:`${M?`${M.name}: 4,000 (2,600/1,400) + 3,800 (2,470/1,330) اتحاسبت`:""}${H?` · ${H.x.name}: ${money(3800+R.hLaterV)} لسه`:""}`,del:true});toast("اتحسب من الأول")}
function mennaFixHtml(){if(S.ext?.octReset)return "";const C=mennaClosePlan();if(!C)return "";
  return `<div class="panel" style="border-color:var(--warn)"><h2>قفل حساب ${esc(C.x.name)}</h2>
  <div class="list"><div class="row" style="cursor:default"><span class="t">${esc(fmtRange(C.q1))}</span><span class="end money">4,000</span><span class="m">حقها <b>2,600</b> · للمركز <b>1,400</b> · اتحاسبت 15/10</span><span></span></div>
  <div class="row" style="cursor:default"><span class="t">${esc(fmtRange(C.q2))}</span><span class="end money">3,800</span><span class="m">حقها <b>2,470</b> · للمركز <b>1,330</b> · اتحاسبت النهارده</span><span></span></div></div>
  <p class="sub" style="margin:0">${C.pats.length?`وهيتمسح خالص ملف ${C.pats.map(p=>esc(p.name)).join(" وملف ")} بكل جلساتهم ودفعاتهم وحجوزاتهم. `:""}وسطور ${esc(C.x.name)} القديمة هتتشال، ويفضل الرقمين دول بس. نصيب المركز بيدخل خزنة المركز، وحقها بيتسجل إنها خدته.</p>
  <button class="btn primary" data-act="mennaClose" data-confirm>قفّل الحساب على كده</button></div>`;}
async function mennaMove(id){const F=mennaFixPlan(),v=S.visits[id];if(!F||!v)return;
  const b=S.db.batch();b.update(S.db.doc("visits/"+id),{doctorId:F.x.id,doctor2Id:null,completion:"full"});const a=S.appts[v.apptId||id];if(a)b.update(S.db.doc("appts/"+a.id),{doctors:[F.x.id],doctorSid:F.x.id,startBy:F.x.id});
  await b.commit();audit("session","غيّر دكتور الجلسة",{target:v.patientName,date:v.date,before:staffName(v.doctorId),after:F.x.name});toast(`بقت باسم ${F.x.name}`)}
async function mennaAdd(pid){const F=mennaFixPlan(),p=S.patients[pid];if(!F||!p||!F.main)return;
  const v={date:"2026-10-25",time:"18:00",patientId:pid,patientName:p.name,doctorId:F.x.id,doctor2Id:null,completion:"full",typeId:F.main.id,typeName:"جلسة ليمفيديما",price:800,discount:0,net:800,paid:800,method:"cash",discountReason:"",packId:null,packName:"",packValue:0,kind:"session",createdAt:Date.now(),by:S.mySid};
  const b=S.db.batch(),acc={};b.set(S.db.collection("visits").doc(),v);visitEffect(acc,v,1);flushPatients(b,acc);await b.commit();
  audit("session","رجّع جلسة",{target:p.name,date:v.date,info:`جلسة ليمفيديما · ${F.x.name} · 800`});toast("الجلسة رجعت")}
async function lymphMerge(main,extra){ // every reference to the extra lymphedema type moves to the main one, then the extra type goes
  const db=S.db,ids=new Set(extra.map(t=>t.id)),ops=[];
  for(const t of extra)for(const col of ["visits","appts"]){let ds=[];try{ds=(await getFast(db.collection(col).where("typeId","==",t.id))).docs.map(rowOf)}catch(e){}for(const d of ds)ops.push([`${col}/${d.id}`,{typeId:main.id,typeName:main.name}])}
  for(const p of Object.values(S.patients)){const hasPk=(p.packs||[]).some(k=>ids.has(k.typeId)),rk=Object.keys(p.rates||{}).filter(k=>ids.has(k));if(!hasPk&&!rk.length)continue;
    const u={};if(hasPk)u.packs=p.packs.map(k=>ids.has(k.typeId)?{...k,typeId:main.id,typeName:main.name}:k);if(rk.length){const r={...p.rates};rk.forEach(k=>{if(r[main.id]==null)r[main.id]=r[k];delete r[k]});u.rates=r}ops.push(["patients/"+p.id,u])}
  for(let i=0;i<ops.length;i+=400){const b=db.batch();ops.slice(i,i+400).forEach(([p,d])=>b.update(db.doc(p),d));await b.commit()}
  const xl=(S.ext?.list||[]).map(x=>({...x,rates:(x.rates||[]).filter(r=>!ids.has(r.typeId)||!(x.rates||[]).some(q=>q.typeId===main.id&&q.by===r.by)).map(r=>ids.has(r.typeId)?{...r,typeId:main.id}:r)}));
  await db.doc("cfg/ext").set({list:xl,manual:(S.ext?.manual||[]).map(e=>ids.has(e.typeId)?{...e,typeId:main.id}:e)},{merge:true});
  await db.doc("pub/types").set({list:S.types.filter(t=>!ids.has(t.id))});
  audit("settings","دمج أنواع الليمفيديما",{info:`${extra.map(t=>t.name).join("، ")} ← ${main.name}`})}
async function mennaFix(){const F=mennaFixPlan();if(!F)return;
  for(const {p,k} of F.bogus){let ps=[];try{ps=(await getFast(S.db.collection("payments").where("packId","==",k.id))).docs.map(rowOf)}catch(e){}
    const b=S.db.batch();let off=k.prePaid||0;for(const x of ps){b.delete(S.db.doc("payments/"+x.id));off+=x.amount||0;forget("payments",x.id)}
    const cur=S.patients[p.id];b.update(S.db.doc("patients/"+p.id),{packs:cur.packs.filter(y=>y.id!==k.id),charged:inc(-(k.price||0)),paid:inc(-off)});await b.commit();
    audit("money","لغى باكدج",{target:p.name,info:`${packTitle(k)} · ${money(k.price)} · اتعمل بالغلط (تصليح حساب ${F.x.name})`,del:true})}
  if(F.lp)await lymphApply(F.lp);
  const G=mennaFixPlan();if(G?.extra.length)await lymphMerge(G.main,G.extra);toast("اتصلّح")}
function vExt(){
  const list=exts();if(!list.length)return `<div class="empty"><b>مفيش دكاترة من بره</b>ضيفهم من الإعدادات.</div>`;const own=S.role==="owner";extEnsure();
  const ut=own?untaggedPacks():[];
  const dp=own?extDupPair():null;
  return (dp?`<div class="panel" style="border-color:var(--warn)"><h2>«${esc(dp.drop.name)}» و«${esc(dp.keep.name)}» دكتورة واحدة</h2><p class="sub" style="margin:0">هيبقوا اسم واحد بخزنة واحدة وحساب واحد. كل الجلسات والحجوزات والباكدجات وحساب أكتوبر بيتنقلوا، وكل جلسة بتفضل بنسبتها: ${[...(dp.keep.rates||[]),...(dp.drop.rates||[])].filter(r=>r.typeId!=="*").map(r=>`${esc(extFamily(r.typeId))} ${r.pct}%`).filter((v,i,a)=>a.indexOf(v)===i).join(" · ")}.</p><button class="btn primary" data-act="extMerge" data-confirm>ادمجهم</button></div>`:"")+octResetHtml()+mennaFixHtml()+hadeerHtml()+(ut.length?`<div class="panel" style="border-color:var(--warn)"><h2>باكدجات محتاجة تحدد مع مين</h2><p class="sub" style="margin:0">الباكدجات دي شكلها للدكاترة اللي بره. حدد كل واحد مع مين، عشان فلوسه تتحط في الخزنة الصح.</p>
    <div class="list">${ut.map(u=>`<div class="row stack" style="cursor:default"><span class="t">${esc(u.p.name)} · ${esc(packTitle(u.k))}</span><span class="end"></span><span class="m">دفع ${money(u.k.paid||0)} · خلص ${u.k.used||0} من ${u.k.sessions}</span><span></span>
      <span class="bar" style="grid-column:1/-1">${exts(true).map(x=>`<button class="btn sm ${u.guess===x.id?"teal":""}" data-act="tagPack" data-id="${u.p.id}" data-k="${u.k.id}" data-x="${x.id}">مع ${esc(x.name)}</button>`).join("")}<button class="btn sm" data-act="tagPack" data-id="${u.p.id}" data-k="${u.k.id}" data-x="">المركز</button></span></div>`).join("")}</div></div>`:"")
  +`<p class="sub" style="margin:0">كل الجلسات في قايمة واحدة: <span class="chip c-ok">جوه السيستم</span> اتسجلت على الأبلكيشن، و<span class="chip c-warn">بره السيستم</span> اتكتبت بالإيد. النسبة على حسب مين جاب الحالة (من ملف المريض). الجلسة من الباكدج = سعر الباكدج ÷ عدد جلساته.</p>`+list.map(x=>{
    const ps=extPeriodsOf(x),cur=ps[0];const D=ps.map((q,i)=>({q,...extItems(x,q,i===0)}));const C=D[0];
    const leftAll=D.reduce((t,d)=>t+d.leftIn,0)+(S.ext?.manual||[]).filter(e=>e.sid===x.id&&!e.settled).reduce((t,e)=>t+manualCalc(e).share,0);
    const old=D.slice(1).filter(d=>d.items.length||d.paid);
    return `<div class="panel"><div class="sec-title"><h2>${esc(x.name)}</h2><span class="sub">بتتحاسب ${cycleLabel(x)}</span></div>
    <p class="sub" style="margin:0">الفترة الحالية ${esc(fmtRange(cur))} · ${C.n} جلسة · حقها ${money(C.share)}</p>
    <div class="stats"><div class="stat"><div class="k">دخل الفترة</div><div class="v money">${money(C.value)}</div></div><div class="stat"><div class="k">حقها</div><div class="v money">${money(C.share)}</div></div>
    <div class="stat"><div class="k">للمركز</div><div class="v money" style="color:var(--ok)">${money(C.value-C.share)}</div></div><div class="stat"><div class="k">فاضلها (كله)</div><div class="v money" style="color:${leftAll>0?"var(--bad)":"inherit"}">${money(leftAll)}</div></div>
    ${S.role==="owner"?`<div class="stat" style="grid-column:1/-1;border-color:var(--warn)"><div class="k">في خزنتها دلوقتي (على جنب)</div><div class="v money" style="color:var(--warn)">${money(vaultOf(x).bal)}</div><div class="sub">فلوس مرضاها اللي لسه متحاسبتش. أول ما تدوس «اتصرفلها»، حقها يطلعلها ونصيب المركز يدخل خزنة المركز.</div></div>`:""}</div>
    ${extTypeSplit(C.items)}
    ${C.miss?`<div class="note">فيه جلسة نوعها ملوش نسبة لـ ${esc(x.name)}. ظبطها من الإعدادات ← الدكاترة من بره.</div>`:""}
    <div class="bar">${leftAll>0?`<button class="btn teal grow" data-act="extPayAll" data-id="${x.id}" data-confirm>اتصرفلها كل اللي فاضل ${money(leftAll)}</button>`:`<span class="chip c-ok">اتصرفلها كل حقها ✓</span>`}${own?`<button class="btn sm teal" data-act="extRange" data-id="${x.id}">اقفل حساب مدة</button><button class="btn sm" data-act="extAll" data-id="${x.id}">كل الدفعات</button><button class="btn sm" data-act="extManual" data-id="${x.id}">+ جلسة بره السيستم</button><button class="btn sm" data-act="extPaste" data-id="${x.id}">لصق</button>`:""}</div>
    ${C.items.length?`<div class="list">${C.items.map(r=>extItemRow(r,x)).join("")}</div>`:`<div class="empty"><b>مفيش جلسات في الفترة دي لسه</b></div>`}
    ${old.length?`<h3 style="font-size:14px;margin:6px 0 0">الفترات اللي فاتت</h3><div class="list">${old.map(d=>`<details class="row stack" style="cursor:default;display:block"><summary style="cursor:pointer;display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b>${esc(fmtRange(d.q))}</b> <span class="sub">${d.n} جلسة · حقها ${money(d.share)} · للمركز ${money(d.value-d.share)}</span> ${d.left>0?`<span class="chip c-warn">فاضل ${money(d.left)}</span>`:d.share?`<span class="chip c-ok">اتصرفلها</span>`:""}</summary>
      <div class="list" style="margin-top:8px">${d.items.map(r=>extItemRow(r,x)).join("")}</div><div class="bar" style="margin-top:6px"><button class="btn sm" data-act="extPeriod" data-id="${x.id}" data-from="${d.q.from}">الدفعات</button>${S.role==="owner"&&d.paid>0?`<button class="btn sm danger" data-act="extUnpayPeriod" data-id="${x.id}" data-from="${d.q.from}" data-confirm>لغي الصرف (اتدفع بالغلط)</button>`:""}${d.left>0?`<button class="btn sm teal" data-act="extPay" data-id="${x.id}" data-from="${d.q.from}" data-confirm>اتصرفلها حق الفترة دي ${money(d.left)}</button>`:""}</div></details>`).join("")}</div>`:""}
    </div>`}).join("");
}
function fmtRange(q){const f=d=>new Date(d+"T12:00").toLocaleDateString("ar-EG-u-nu-latn",{day:"numeric",month:"short"});return `${f(q.from)} ← ${f(q.to)}`}
function sheetExtPeriod(sid,from){
  const x=extById(sid);if(!x)return;const q=extPeriod(x,from);const D=extItems(x,q,q.from===extPeriod(x,today()).from);const pays=extPaid(sid,q.from);
  openSheet(`${x.name} · ${fmtRange(q)}`,`<div class="note">${D.n} جلسة · دخل ${money(D.value)} · حقها <b>${money(D.share)}</b> · للمركز <b>${money(D.value-D.share)}</b>${D.left>0?` · فاضلها <b style="color:var(--bad)">${money(D.left)}</b>`:""}</div>
  ${D.items.length?`<div class="list">${D.items.map(r=>extItemRow(r,x)).join("")}</div>`:`<div class="empty"><b>مفيش جلسات في الفترة دي</b></div>`}
  ${pays.length?`<h3 style="font-size:14px;margin:0">اللي اتصرف</h3><div class="list">${pays.map(p=>`<div class="row" style="cursor:default"><span class="t">اتصرف ${money(p.amount)}</span><span class="end">${S.role==="owner"?`<button class="btn sm danger" data-act="extUnpay" data-id="${p.id}" data-confirm>إلغاء</button>`:""}</span><span class="m">${esc(dmy(p.date))} · ${esc(staffName(p.by))}</span><span></span></div>`).join("")}</div>`:""}`);
}
async function extPayAll(sid){ // settles every period still open plus the off-system sessions not settled yet
  const x=extById(sid);if(!x)return;const pays=[...(S.ext?.pays||[])];let tot=0;
  for(const q of extPeriodsOf(x)){const open=extRows(sid,d=>d>=q.from&&d<=q.to).filter(r=>!rowPaid(x,r)),left=open.reduce((t,r)=>t+r.share,0);
    if(open.length&&left>=0){pays.push({id:randId(),sid,from:q.from,to:q.to,amount:left,sessions:open.length,vids:open.map(r=>r.v.id),date:today(),by:S.mySid,at:Date.now()});tot+=left}}
  const man=(S.ext?.manual||[]);const manDue=man.filter(e=>e.sid===sid&&!e.settled).reduce((t,e)=>t+manualCalc(e).share,0);tot+=manDue;if(tot<=0)return;
  await S.db.doc("cfg/ext").set({pays,manual:man.map(e=>e.sid===sid&&!e.settled?{...e,settled:true,paidDate:today()}:e)},{merge:true});
  audit("money","صرف لدكتور من بره",{target:x.name,info:`${money(tot)}${manDue?` (منهم ${money(manDue)} جلسات بره السيستم)`:""}`});toast(`اتسجل إن ${x.name} خدت ${money(tot)}`)}
/* a session she already took her share of by hand (e.g. at the last closing) but the system shows open: record it as paid, no new money */
async function extMarkPaid(sid,vid){const x=extById(sid),v=S.visits[vid];if(!x||!v)return;const r=extRows(sid,d=>d===v.date).find(y=>y.v.id===vid);if(!r)return;const q=extPeriod(x,v.date);
  await S.db.doc("cfg/ext").set({pays:[...(S.ext?.pays||[]),{id:randId(),sid,from:q.from,to:q.to,amount:r.share,sessions:1,vids:[vid],date:today(),by:S.mySid,at:Date.now(),note:"اتحاسبت قبل كده"}]},{merge:true});
  audit("money","سجّل إن جلسة دكتور من بره اتحاسبت قبل كده",{target:x.name,date:v.date,info:`${v.patientName} · حقها ${money(r.share)}`});toast("اتشالت من خزنتها");if(S.ui.lastStat)setTimeout(()=>monthStat(...S.ui.lastStat),1000)}
async function extPay(sid,from){ // settles one period: her sessions on the system + the off-system lines that belong to it
  const x=extById(sid);const q=extPeriod(x,from);const rows=extRows(sid,d=>d>=q.from&&d<=q.to).filter(r=>!rowPaid(x,r)); // only the sessions she wasn't paid for yet
  const left=rows.reduce((s,r)=>s+r.share,0);
  const man=(S.ext?.manual||[]),mine=man.filter(e=>e.sid===sid&&!e.settled&&manualDate(e)>=q.from&&manualDate(e)<=q.to),manDue=mine.reduce((t,e)=>t+manualCalc(e).share,0);
  if(!rows.length&&manDue<=0)return;const ids=new Set(mine.map(e=>e.id));
  const upd={manual:man.map(e=>ids.has(e.id)?{...e,settled:true,paidDate:today(),date:manualDate(e)}:e)};
  if(rows.length)upd.pays=[...(S.ext?.pays||[]),{id:randId(),sid,from:q.from,to:q.to,amount:left,sessions:rows.length,vids:rows.map(r=>r.v.id),date:today(),by:S.mySid,at:Date.now()}];
  await S.db.doc("cfg/ext").set(upd,{merge:true});audit("money","صرف لدكتور من بره",{target:x.name,info:`${fmtRange(q)} · ${money(left+manDue)}`});toast(`اتسجل إن ${x.name} خدت ${money(left+manDue)}`);
}

/* close an outside doctor's account for any dates you choose (not only her week / 2 weeks), and write what she was really paid */
function extAllPays(sid){const x=extById(sid);if(!x)return;const L=(S.ext?.pays||[]).filter(p=>p.sid===sid).sort((a,b)=>(b.at||0)-(a.at||0));
  openSheet(`${x.name} · كل الدفعات`,L.length?`<div class="list">${L.map(p=>`<div class="row" style="cursor:default"><span class="t">${money(p.amount)}${p.calc!=null&&Math.round(p.calc)!==Math.round(p.amount)?` <span class="sub">(السيستم: ${money(p.calc)})</span>`:""}</span><span class="end">${S.role==="owner"?`<button class="btn sm danger" data-act="extUnpay" data-id="${p.id}" data-x="${sid}" data-confirm="تلغي الصرف ده؟ جلساته هترجع «لسه ما اتصرفتش».">إلغاء</button>`:""}</span><span class="m">اتصرف ${esc(dmy(p.date))} · عن ${esc(fmtRange({from:p.rFrom||p.from,to:p.rTo||p.to}))} · ${p.sessions||0} جلسة${p.note?" · "+esc(p.note):""}</span><span></span></div>`).join("")}</div>`:`<div class="empty"><b>مفيش دفعات</b></div>`)}
let XR=null;
function sheetExtRange(sid){const x=extById(sid);if(!x)return;
  const open=extRows(sid,()=>true).filter(r=>!rowPaid(x,r)).map(r=>r.v.date).sort();
  const from=open[0]||today().slice(0,8)+"01",to=today();
  openSheet(`${x.name} · اقفل حساب مدة`,`<div class="grid2"><label class="f">من<input type="date" id="xr_from" value="${from}"></label><label class="f">لحد<input type="date" id="xr_to" value="${to}"></label></div>
  <div id="xr_list"></div><label class="f">اتدفعلها فعلاً<input id="xr_amt" inputmode="decimal"></label><label class="f">ملحوظة (اختياري)<input id="xr_note" placeholder="مثلاً: اتحسبت من أول الشهر"></label>
  <div class="err" id="formErr"></div><button class="btn teal" data-act="extRangeGo" data-id="${sid}" data-confirm>اتصرفلها</button>`,
  root=>{const draw=()=>{const f=val("xr_from"),t=val("xr_to");const rows=extRows(sid,d=>d>=f&&d<=t).filter(r=>!rowPaid(x,r)).sort((a,b)=>(a.v.date||"").localeCompare(b.v.date||""));
      const man=(S.ext?.manual||[]).filter(e=>e.sid===sid&&!e.settled&&manualDate(e)>=f&&manualDate(e)<=t);
      const share=rows.reduce((s,r)=>s+r.share,0)+man.reduce((s,e)=>s+manualCalc(e).share,0),value=rows.reduce((s,r)=>s+r.value,0)+man.reduce((s,e)=>s+manualCalc(e).value,0);
      XR={sid,f,t,rows,man,share};const a=document.getElementById("xr_amt");if(!a.dataset.touched)a.value=Math.round(share);
      document.getElementById("xr_list").innerHTML=rows.length||man.length?`<div class="note">${rows.length+man.length} جلسة لسه ما اتصرفتش · دخل ${money(value)} · حقها بحسبة السيستم <b>${money(share)}</b> · للمركز ${money(value-share)}</div>
        <div class="list">${rows.map(r=>`<div class="row" style="cursor:default"><span class="t">${esc(r.v.patientName||"")}</span><span class="end money">${money(r.share)}</span><span class="m">${esc(dmy(r.v.date))} · ${esc(r.v.typeName||"")} · ${money(r.value)} × ${r.pct??"؟"}%</span><span></span></div>`).join("")}${man.map(e=>{const c=manualCalc(e);return `<div class="row" style="cursor:default"><span class="t">${esc(e.patient||"بره السيستم")}</span><span class="end money">${money(c.share)}</span><span class="m">${esc(dmy(manualDate(e)))} · بره السيستم</span><span></span></div>`}).join("")}</div>`:`<div class="empty"><b>مفيش جلسات لسه ما اتصرفتش في المدة دي</b></div>`};
    root.querySelector("#xr_amt").addEventListener("input",e=>e.target.dataset.touched=1);["xr_from","xr_to"].forEach(i=>root.querySelector("#"+i).addEventListener("change",draw));draw()})}
async function extRangeGo(){const R=XR;if(!R)return;const x=extById(R.sid);const amt=Math.round(num(val("xr_amt"))),note=val("xr_note").trim();
  if(!R.rows.length&&!R.man.length)return setErr("مفيش جلسات في المدة دي");if(!(amt>=0)||val("xr_amt")==="")return setErr("اكتب اتدفعلها كام");
  const ratio=R.share>0?amt/R.share:1,by={};R.rows.forEach(r=>{const q=extPeriod(x,r.v.date);(by[q.from]=by[q.from]||{q,rows:[]}).rows.push(r)});
  const groups=Object.values(by);let given=0;const now=Date.now(),manShare=R.man.reduce((s,e)=>s+manualCalc(e).share,0),manPaid=Math.round(manShare*ratio);
  const pays=[...(S.ext?.pays||[])];groups.forEach((g,i)=>{const calc=g.rows.reduce((s,r)=>s+r.share,0);let a=Math.round(calc*ratio);if(i===groups.length-1)a=amt-manPaid-given;given+=a;
    pays.push({id:randId(),sid:R.sid,from:g.q.from,to:g.q.to,rFrom:R.f,rTo:R.t,amount:a,calc:Math.round(calc),sessions:g.rows.length,vids:g.rows.map(r=>r.v.id),date:today(),by:S.mySid,at:now,...(note?{note}:{})})});
  const ids=new Set(R.man.map(e=>e.id)),manual=(S.ext?.manual||[]).map(e=>ids.has(e.id)?{...e,settled:true,paidDate:today(),date:manualDate(e)}:e);
  await S.db.doc("cfg/ext").set({pays,manual},{merge:true});
  audit("money","صرف لدكتور من بره (مدة مختارة)",{target:x.name,info:`${fmtRange({from:R.f,to:R.t})} · اتدفعلها ${money(amt)}${Math.round(R.share)!==amt?` (السيستم ${money(R.share)})`:""}${note?" · "+note:""}`});closeSheet();toast(`اتسجل إن ${x.name} خدت ${money(amt)}`)}
async function extUnpayPeriod(sid,from){ // pressed «اتصرفلها» by mistake: the period goes back to not paid
  const x=extById(sid);const q=extPeriod(x,from);const pays=(S.ext?.pays||[]).filter(p=>p.sid===sid&&p.from===q.from),back=pays.reduce((t,p)=>t+(p.amount||0),0);
  let manBack=0;const manual=(S.ext?.manual||[]).map(e=>{if(e.sid!==sid||!e.settled)return e;const d=manualDate(e);if(d<q.from||d>q.to||!(e.paidDate>=q.from))return e;manBack+=manualCalc(e).share;const {paidDate,...rest}=e;return{...rest,settled:false,date:d}});
  await S.db.doc("cfg/ext").set({pays:(S.ext?.pays||[]).filter(p=>!pays.includes(p)),manual},{merge:true});
  audit("money","لغى صرف لدكتور من بره",{target:x.name,info:`${fmtRange(q)} · ${money(back+manBack)}`,del:true});toast(`اتلغى: ${x.name} لسه ليها ${money(back+manBack)} عن ${fmtRange(q)}`)}
async function extUnpay(pid,sid){const p=(S.ext?.pays||[]).find(x=>x.id===pid);await S.db.doc("cfg/ext").set({pays:(S.ext?.pays||[]).filter(x=>x.id!==pid)},{merge:true});
  if(p)audit("money","لغى صرف لدكتور من بره",{target:extById(p.sid)?.name||"",info:`${money(p.amount)} · اتصرف ${dmy(p.date)} عن ${fmtRange({from:p.rFrom||p.from,to:p.rTo||p.to})}`,del:true});toast("اتلغى");if(sid)setTimeout(()=>extAllPays(sid),400);else closeSheet()}
function extRateRow(r){const t=S.types;return `<div class="grid2 extrate" style="align-items:end"><label class="f">نوع الجلسة<select class="er_type"><option value="*" ${r.typeId==="*"?"selected":""}>كل الأنواع (والكشف)</option>${t.map(y=>`<option value="${y.id}" ${y.id===r.typeId?"selected":""}>${esc(y.name)}</option>`).join("")}</select></label>
  <label class="f">لو الحالة جايبها<select class="er_by">${Object.entries(BY_LABEL).map(([k,l])=>`<option value="${k}" ${k===(r.by||"any")?"selected":""}>${l}</option>`).join("")}</select></label>
  <label class="f">نسبتها %<input class="er_pct" inputmode="decimal" value="${r.pct??""}"></label><button class="btn sm danger" data-act="rmRate" type="button">شيل</button></div>`}
function sheetExt(id){
  const x=id?extById(id):{cycle:7,anchor:today(),rates:[{by:"any"}]};if(!x)return;
  openSheet(id?x.name:"دكتور من بره",`<p class="sub" style="margin:0">دكتور مش من فريق المركز، بيشتغل بنسبة. مالوش مرتب ولا حضور ولا حساب دخول، وريهام بتسجل جلساته زي أي دكتور.</p>
  <label class="f">الاسم<input id="x_name" value="${esc(x.name||"")}" placeholder="مثلاً د. هدير"></label>
  <div class="grid2"><label class="f">بيتحاسب<select id="x_cycle"><option value="7" ${x.cycle===7||!x.cycle?"selected":""}>كل أسبوع</option><option value="14" ${x.cycle===14?"selected":""}>كل أسبوعين</option><option value="m" ${x.cycle==="m"?"selected":""}>كل شهر</option></select></label>
  <label class="f" id="x_anchorbox">أول يوم في أول فترة حساب<input type="date" id="x_anchor" value="${x.anchor||today()}"></label></div>
  <h3 style="font-size:15px;margin:0">النسب (نسبة الدكتور، والباقي للمركز)</h3>
  <div id="x_rates" style="display:grid;gap:10px">${(x.rates||[]).map(extRateRow).join("")}</div>
  <button class="btn sm" data-act="addRate" type="button">+ نسبة</button>
  <p class="sub" style="margin:0">«أي حد» بتتطبق لو مفيش نسبة مخصوصة لمين جاب الحالة.</p>
  ${id?`<div class="seg"><label><input type="radio" name="x_act" value="1" ${x.active!==false?"checked":""}> شغال معانا</label><label><input type="radio" name="x_act" value="0" ${x.active===false?"checked":""}> وقف</label></div>`:""}
  <div class="err" id="formErr"></div><button class="btn primary" data-act="saveExt" data-id="${id||""}">حفظ</button>`,
  ()=>{const c=document.getElementById("x_cycle"),s=()=>document.getElementById("x_anchorbox").hidden=c.value==="m";c.addEventListener("change",s);s()});
}
async function saveExt(id){
  const name=val("x_name").trim();if(!name)return setErr("اكتب الاسم");
  const rates=[...document.querySelectorAll("#x_rates .extrate")].map(r=>({typeId:r.querySelector(".er_type").value,by:r.querySelector(".er_by").value,pct:num(r.querySelector(".er_pct").value)})).filter(r=>r.typeId);
  if(rates.some(r=>r.pct<=0||r.pct>100))return setErr("اكتب النسبة من 1 لـ 100");
  const body={name,cycle:val("x_cycle")==="m"?"m":num(val("x_cycle"))===14?14:7,anchor:val("x_anchor")||today(),rates,active:id?radio("x_act")!=="0":true};
  const list=id?exts(true).map(x=>x.id===id?{...x,...body}:x):[...exts(true),{id:"x"+randId(),...body}];
  await S.db.doc("cfg/ext").set({list},{merge:true});closeSheet();toast("اتحفظ");
}
/* ---------- reports & invoices, printed on the clinic's A5 letterhead ---------- */
const CLINIC={name:"مركز خطوات للعلاج الطبيعي والتأهيل",addr:"١٥ ب شارع الخمسين الرئيسي زهراء المعادي",phones:"01550551291-01128672805",sign:"Dr. Mohamed Mohi"};
const ORD1=["","الأولى","الثانية","الثالثة","الرابعة","الخامسة","السادسة","السابعة","الثامنة","التاسعة","العاشرة"];
const ORDU=["","الحادية","الثانية","الثالثة","الرابعة","الخامسة","السادسة","السابعة","الثامنة","التاسعة"];
const TENS=["","","العشرون","الثلاثون","الأربعون","الخمسون","الستون","السبعون","الثمانون","التسعون"];
function arOrd(n){if(n<1)return "";if(n<=10)return ORD1[n];if(n<20)return ORDU[n-10]+" عشرة";if(n===100)return "المائة";if(n>100)return "رقم "+n;const t=Math.floor(n/10),u=n%10;return u?`${ORDU[u]} و${TENS[t]}`:TENS[t]}
function dm(d){return dmy(d).split("/").slice(0,2).join("/")}
function dmy(d){if(!d)return "";const [y,m,x]=d.split("-");return `${+x}/${+m}/${y}`}
function rowValue(v){return Math.round(v.packId?(v.packValue||0):(v.net||0))}
let RP=null; // the report being edited
const REP_DEFAULT={ar:{title:"تقرير طبي"},en:{title:"PHYSIOTHERAPY TREATMENT & PROGRESS REPORT"}};
async function sheetReport(pid,savedId,kind){
  const p=S.patients[pid];if(!p)return;
  const saved=savedId?(p.reports||[]).find(r=>r.id===savedId):null;
  let vs=[];try{vs=(await getFast(S.db.collection("visits").where("patientId","==",pid))).docs.map(rowOf)}catch(e){}
  if(!vs.length)vs=Object.values(S.visits).filter(v=>v.patientId===pid);
  vs.sort((a,b)=>((a.date||"")+(a.time||"")).localeCompare((b.date||"")+(b.time||"")));
  const invoice=kind==="invoice";
  RP=saved?{...saved,rows:(saved.rows||[]).map(r=>({...r}))}:{pid,lang:"ar",title:invoice?"تقرير طبي":"تقرير طبي",diag:p.diagnosis||"",plan:invoice?(p.plan||""):"",body:"",showTable:invoice,showPrices:true,showTotal:true,
    from:vs[0]?.date||today(),to:vs[vs.length-1]?.date||today(),typeId:"",withExam:true,startN:1,rows:[]};
  RP.vs=vs;if(!saved)buildRows();
  openSheet(saved?"تعديل "+(saved.title||"التقرير"):invoice?"فاتورة جلسات":"تقرير",`
  <div class="seg"><label><input type="radio" name="rp_lang" value="ar" ${RP.lang!=="en"?"checked":""}> عربي</label><label><input type="radio" name="rp_lang" value="en" ${RP.lang==="en"?"checked":""}> English</label></div>
  <label class="f">العنوان<input id="rp_title" value="${esc(RP.title)}"></label>
  <label class="f">التشخيص<input id="rp_diag" value="${esc(RP.diag)}"></label>
  <label class="f" id="rp_planbox">الخطة العلاجية (اختياري)<input id="rp_plan" value="${esc(RP.plan||"")}" placeholder="مثلاً عمل 6 جلسات علاج طبيعي"></label>
  <label class="f">نص التقرير (اختياري)<textarea id="rp_body" style="min-height:150px" placeholder="اكتب أو الزق الكلام هنا. السطر اللي آخره «:» بيبقى عنوان، والسطر اللي أوله «-» بيبقى نقطة.">${esc(RP.body||"")}</textarea></label>
  <div class="seg"><label><input type="checkbox" id="rp_table" ${RP.showTable?"checked":""}> جدول الجلسات</label><label><input type="checkbox" id="rp_prices" ${RP.showPrices?"checked":""}> بالأسعار</label><label><input type="checkbox" id="rp_total" ${RP.showTotal?"checked":""}> الإجمالي</label></div>
  <div id="rp_tablebox" style="display:grid;gap:10px">
    <div class="grid2"><label class="f">من يوم<input type="date" id="rp_from" value="${RP.from}"></label><label class="f">لحد يوم<input type="date" id="rp_to" value="${RP.to}"></label>
    <label class="f">نوع الجلسة<select id="rp_type"><option value="">كل الأنواع</option>${S.types.map(t=>`<option value="${t.id}" ${RP.typeId===t.id?"selected":""}>${esc(t.name)}</option>`).join("")}</select></label>
    <label class="f">سعر الجلسة في الجدول (اختياري)<input id="rp_price" inputmode="decimal" placeholder="زي ما اتسجل"></label></div>
    <div class="seg"><label><input type="checkbox" id="rp_exam" ${RP.withExam?"checked":""}> الكشف يظهر «التقييم»</label><label>أول رقم جلسة <input id="rp_start" inputmode="numeric" value="${RP.startN}" style="width:70px"></label></div>
    <p class="sub" style="margin:0">الجلسات بتتملى لوحدها من المتسجل. للجلسات القديمة اللي قبل السيستم دوس «+ جلسة» واكتب تاريخها وسعرها.</p>
    <div id="rp_rows"></div><button class="btn sm" data-act="rpAddRow" type="button">+ جلسة</button>
  </div>
  <div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="rpPreview">معاينة وطباعة / PDF</button><button class="btn" data-act="rpSave" data-id="${savedId||""}">حفظ في ملف المريض</button>${saved?`<button class="btn danger" data-act="rpDel" data-id="${savedId}" data-confirm>حذف</button>`:""}</div>`,
  ()=>{const E=i=>document.getElementById(i);
    const sync=()=>{const en=radio("rp_lang")==="en";E("rp_planbox").hidden=en;E("rp_tablebox").hidden=!E("rp_table").checked;
      const t=E("rp_title");if(t.value===REP_DEFAULT.ar.title&&en)t.value=REP_DEFAULT.en.title;else if(t.value===REP_DEFAULT.en.title&&!en)t.value=REP_DEFAULT.ar.title};
    document.querySelectorAll('input[name="rp_lang"]').forEach(x=>x.addEventListener("change",sync));E("rp_table").addEventListener("change",sync);
    const refilter=()=>{readReportForm();buildRows();drawRows()};
    ["rp_from","rp_to","rp_type","rp_exam"].forEach(i=>E(i).addEventListener("change",refilter));
    E("rp_start").addEventListener("input",()=>{RP.startN=Math.max(1,Math.round(num(E("rp_start").value))||1);drawRows()});
    E("rp_price").addEventListener("input",()=>{const x=num(E("rp_price").value);if(x)RP.rows.forEach(r=>{if(!r.exam)r.price=x});drawRows()});
    drawRows();sync()});
}
function buildRows(){ // sessions in the chosen period → rows; the first number continues from the sessions before it
  const inT=v=>!RP.typeId||v.typeId===RP.typeId,isExam=v=>/كشف|تقييم/.test(v.typeName||"")||v.kind==="exam";
  const before=RP.vs.filter(v=>inT(v)&&!isExam(v)&&(v.date||"")<RP.from).length;
  RP.startN=before+1;
  RP.rows=RP.vs.filter(v=>inT(v)&&(v.date||"")>=RP.from&&(v.date||"")<=RP.to&&(RP.withExam||!isExam(v))).map(v=>({date:v.date,price:rowValue(v),exam:isExam(v)}));
}
function rowLabels(){let n=RP.startN;return RP.rows.map(r=>r.exam?(RP.lang==="en"?"Assessment":"التقييم"):(RP.lang==="en"?`Session ${n++}`:`الجلسة ${arOrd(n++)}`))}
function drawRows(){
  const el=document.getElementById("rp_rows");if(!el)return;const L=rowLabels();
  el.innerHTML=RP.rows.length?`<div class="list">${RP.rows.map((r,i)=>`<div class="row" style="cursor:default;grid-template-columns:minmax(0,1fr) auto"><span class="t">${esc(L[i])}</span>
    <span class="end bar"><input type="date" data-rp="date" data-i="${i}" value="${r.date||""}" style="width:150px"><input data-rp="price" data-i="${i}" inputmode="decimal" value="${r.price??""}" style="width:80px" aria-label="السعر"><button class="btn sm danger" data-act="rpRmRow" data-i="${i}" type="button" aria-label="شيل">✕</button></span></div>`).join("")}</div>
    <p class="sub" style="margin:0">${RP.rows.length} سطر · الإجمالي ${money(RP.rows.reduce((s,r)=>s+num(r.price),0))}</p>`:`<div class="empty"><b>مفيش جلسات في الفترة دي</b>غيّر التاريخ أو ضيف جلسات بإيدك.</div>`;
  el.querySelectorAll("[data-rp]").forEach(x=>x.addEventListener("change",()=>{const r=RP.rows[+x.dataset.i];if(x.dataset.rp==="date"){r.date=x.value;RP.rows.sort((a,b)=>(a.exam===b.exam?0:a.exam?-1:1)||(a.date||"").localeCompare(b.date||""));drawRows()}else r.price=num(x.value)}));
}
function readReportForm(){const E=i=>document.getElementById(i);
  Object.assign(RP,{lang:radio("rp_lang")||"ar",title:E("rp_title").value.trim(),diag:E("rp_diag").value.trim(),plan:E("rp_plan").value.trim(),body:E("rp_body").value,
    showTable:E("rp_table").checked,showPrices:E("rp_prices").checked,showTotal:E("rp_total").checked,from:E("rp_from").value,to:E("rp_to").value,typeId:E("rp_type").value,withExam:E("rp_exam").checked})}
function fmtBody(text){ // "Heading:" lines become headings, "- x" lines become bullets
  const out=[];let ul=[];const flush=()=>{if(ul.length){out.push(`<ul>${ul.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`);ul=[]}};
  const lines=(text||"").split(/\r?\n/);
  lines.forEach((ln,i)=>{const t=ln.trim();if(!t){flush();return}
    const b=t.match(/^[-•*·]\s*(.+)$/);if(b){ul.push(b[1]);return}flush();
    const nextBullet=/^[-•*·]/.test((lines[i+1]||"").trim());
    const next=(lines[i+1]||"").trim(),shortTitle=t.length<=45&&!/[.،,؛!?؟]$/.test(t)&&!!next&&t.split(/\s+/).length<=6;
    if(/[:：]$/.test(t)||(t.length<=50&&nextBullet)||shortTitle)out.push(`<h4>${esc(t.replace(/\s*[:：]$/,""))}</h4>`);else out.push(`<p>${esc(t)}</p>`)});
  flush();return out.join("")}
function reportHtml(){
  const p=S.patients[RP.pid]||{};const en=RP.lang==="en";const L=rowLabels();const total=RP.rows.reduce((s,r)=>s+num(r.price),0);
  const nSess=RP.rows.filter(r=>!r.exam).length;const dates=RP.rows.map(r=>r.date).filter(Boolean).sort();
  const field=(k,v)=>v?`<div class="rf"><b>${esc(k)}</b> ${esc(v)}</div>`:"";
  const head=en?`${field("Patient Name:",p.name)}${field("Diagnosis:",RP.diag)}${RP.showTable||nSess?field("Number of Sessions:",nSess?nSess+" Sessions":""):""}${dates.length?field("Treatment Period:",`From ${dmy(dates[0])} to ${dmy(dates[dates.length-1])}`):""}`
    :`${field("الاسم:",p.name)}${field("التشخيص:",RP.diag)}${field("الخطة العلاجية:",RP.plan)}`;
  const body=RP.body.trim()?`${en?"":`<div class="rf"><b>التقرير:</b></div>`}<div class="rbody">${fmtBody(RP.body)}</div>`:"";
  const table=RP.showTable&&RP.rows.length?`<table class="rt"><thead><tr><th>${en?"Session":"رقم الجلسة"}</th><th>${en?"Date":"تاريخ الجلسة"}</th>${RP.showPrices?`<th>${en?"Price":"سعر الجلسة"}</th>`:""}</tr></thead>
    <tbody>${RP.rows.map((r,i)=>`<tr><td>${esc(L[i])}</td><td dir="ltr">${dmy(r.date)}</td>${RP.showPrices?`<td>${num(r.price)}</td>`:""}</tr>`).join("")}
    ${RP.showPrices&&RP.showTotal?`<tr class="tot"><td>${en?"Total":"الإجمالي"}</td><td colspan="2">${total}</td></tr>`:""}</tbody></table>`:"";
  return `<div class="a5 ${en?"en":""}" dir="${en?"ltr":"rtl"}"><img class="wm" src="icons/watermark.png" alt="">
  <table class="pg"><thead><tr><td><div class="pgtop"></div></td></tr></thead><tfoot><tr><td><div class="pgbot"></div></td></tr></tfoot><tbody><tr><td>
  <div class="rh">Stride Clinic</div>${RP.title?`<div class="rtitle">${esc(RP.title)}</div>`:""}
  <div class="rhead">${head}</div>${body}${table}<div class="rsign"><img src="icons/signature.png" alt="${CLINIC.sign}"></div>
  </td></tr></tbody></table>
  <div class="rfoot" dir="rtl"><div>${CLINIC.name}</div><div>${CLINIC.addr}</div><div dir="ltr">${CLINIC.phones}</div></div></div>`;
}
function rpSpec(){const p=S.patients[RP.pid]||{},en=RP.lang==="en",L=rowLabels(),total=RP.rows.reduce((s,r)=>s+num(r.price),0);
  const info=[[en?"Patient Name":"الاسم",p.name],[en?"Diagnosis":"التشخيص",RP.diag],[en?"Plan":"الخطة العلاجية",RP.plan]].filter(x=>String(x[1]||"").trim());
  const secs=[];if(info.length)secs.push({title:"",w:[1.2,3],head:null,rows:info});
  const body=String(RP.body||"").split("\n").map(x=>x.trim()).filter(Boolean);if(body.length)secs.push({title:en?"Report":"التقرير",w:[1],head:null,rows:body.map(x=>[x.replace(/^-\s*/,"• ").replace(/\s*[:：]\s*$/,"")])});
  if(RP.showTable&&RP.rows.length)secs.push({title:"",w:RP.showPrices?[1.6,1.6,1.2]:[1.6,1.6],head:[en?"Session":"رقم الجلسة",en?"Date":"تاريخ الجلسة",...(RP.showPrices?[en?"Price":"سعر الجلسة"]:[])],
    rows:RP.rows.map((r,i)=>[L[i],dmy(r.date),...(RP.showPrices?[num(r.price)]:[])]),foot:RP.showPrices&&RP.showTotal?[en?"Total":"الإجمالي","",total]:null});
  return{title:RP.title||"",file:`${RP.title||"تقرير"} - ${p.name||""}`,foot:"",secs}}
function rpPreview(){
  readReportForm();if(RP.showTable&&!RP.rows.length&&!RP.body.trim())return setErr("مفيش جلسات ولا كلام في التقرير");
  let root=document.getElementById("printRoot");if(!root){root=document.createElement("div");root.id="printRoot";document.body.appendChild(root)}
  PRINTSPEC=rpSpec();root.innerHTML=`<div class="ptool"><button class="btn primary" data-act="rpPdf">PDF (اطبع / شارك)</button><button class="btn" data-act="rpClose">رجوع</button></div>${reportHtml()}`;root.hidden=false;
}
async function rpSave(id){
  readReportForm();const p=S.patients[RP.pid];const keep=["lang","title","diag","plan","body","showTable","showPrices","showTotal","from","to","typeId","withExam","startN"];
  const rec={id:id||randId(),at:Date.now(),by:S.mySid,rows:RP.rows.map(r=>({date:r.date||"",price:num(r.price),exam:!!r.exam}))};keep.forEach(k=>rec[k]=RP[k]);
  const list=id?(p.reports||[]).map(r=>r.id===id?rec:r):[...(p.reports||[]),rec];
  await S.db.doc("patients/"+RP.pid).update({reports:list});toast("اتحفظ في ملف المريض");reopenPatient(RP.pid);
}
async function rpDel(id){const p=S.patients[RP.pid];await S.db.doc("patients/"+RP.pid).update({reports:(p.reports||[]).filter(r=>r.id!==id)});toast("اتحذف");reopenPatient(RP.pid)}
/* ---------- medical reports (تقارير): written here, laid out as the clinic's A4 letterhead PDF (medreport.js) ---------- */
const MR_SAMPLE={
  en:`Clinical Impression:
The patient presents with **cervical instability affecting the upper three cervical segments (C1-C3)**, causing **cervicogenic dizziness**.

Treatment Goals:
- Reduce dizziness episodes and neck symptoms.
- Restore deep neck flexor and extensor endurance.

! PRECAUTION - UPPER CERVICAL SPINE (C1-C3):
! No mobilization, no manipulation and no manual release of the upper cervical paraspinal muscles.

Manual Therapy:
## A. Lower cervical & upper thoracic spine
- Joint mobilization of the lower cervical segments and the upper thoracic spine.
## B. Soft tissue
- Manual release of the **interscapular muscles** and the **upper trapezius**.

Exercise Program (Progressive):
| Phase | Focus | Exercises | Progress when |
| 1 | Cervical core | Chin tuck; chin tuck with extension. | Good form, no dizziness. |
| 2 | Scapular stabilization | Graded, as tolerated. | Current grade done comfortably. |
> Each phase builds on the previous one.`,
  ar:`التشخيص:
- عدم ثبات بالفقرات العنقية العلوية يؤثر على **الفقرات الثلاث الأولى**.
- دوخة عنقية المنشأ ناتجة عن عدم الثبات.

! تحذير:
! ممنوع تحريك أو إرخاء العضلات المجاورة للفقرات العنقية العلوية.

التوصيات:
- علاج يدوي للفقرات العنقية السفلية والفقرات الصدرية العلوية.
- تقوية العضلات العميقة للرقبة (Chin tuck).
- تمارين ثبات لوح الكتف بالتدرج حسب قدرة المريض.`};
/* report kinds: each fills its own title and a starting skeleton the writer completes */
const MR_TYPES={
  treat:{l:"تقرير فيه خطة علاج",
    en:{title:"Assessment & Treatment Plan",body:()=>"Diagnosis:\n- \n\nTreatment Plan:\n- \n\nRecommendations:\n- "},
    ar:{title:"التقييم والخطة العلاجية",body:()=>"التشخيص:\n- \n\nخطة العلاج:\n- \n\nالتوصيات:\n- "}},
  cond:{l:"تقرير بالحالة بس",
    en:{title:"Medical Report",body:()=>"Complaint:\n- \n\nClinical Findings:\n- \n\nDiagnosis:\n- "},
    ar:{title:"تقرير طبي",body:()=>"الشكوى:\n- \n\nالفحص:\n- \n\nالتشخيص:\n- "}},
  sess:{l:"إفادة جلسة وشكوى",
    en:{title:"Session Attendance Report",body:d=>`This is to certify that the above patient attended a physiotherapy session at Stride Clinic on ${d}.\n\nComplaint:\n- \n\nRecommendations:\n- `},
    ar:{title:"إفادة حضور جلسة",body:d=>`نفيد بأن المريض المذكور أعلاه حضر جلسة علاج طبيعي بمركز خطوات (Stride Clinic) بتاريخ ${d}.\n\nالشكوى:\n- \n\nالتوصيات:\n- `}}};
let MR={pid:null,rid:null,list:[],type:"treat",applied:{}};
const MR_SHOW=[["name","الاسم"],["date","التاريخ"],["age","السن"],["ref","محوّل من"],["region","المنطقة"],["ther","المعالج"]];
const mrCan=()=>["owner","secretary","doctor"].includes(S.role);
/* patients come from the shared directory so doctors can pick too (no phones or money in it) */
function mrLabel(pid){const n=S.pdir?.[pid]?.name||S.patients?.[pid]?.name||"",ph=S.patients?.[pid]?.phone;return ph?`${n} — ${ph}`:n}
function mrPicker(cur){const ids=Object.keys(S.pdir||{}).sort((a,b)=>(S.pdir[a].name||"").localeCompare(S.pdir[b].name||"","ar"));
  return `<input id="mr_pat" list="mr_pat_dl" value="${esc(cur||"")}" placeholder="اكتب اسم الحالة" autocomplete="off"><datalist id="mr_pat_dl">${ids.map(id=>`<option value="${esc(mrLabel(id))}"></option>`).join("")}</datalist>`}
function mrFind(v){v=(v||"").trim();if(!v)return null;const ids=Object.keys(S.pdir||{});
  let id=ids.find(i=>mrLabel(i)===v)||ids.find(i=>S.pdir[i].name===v);if(id)return id;
  const n=normName(v.replace(/\s+—\s+.*$/,"")),m=ids.filter(i=>normName(S.pdir[i].name)===n);return m.length===1?m[0]:null}
async function mrLoad(pid){let list=[];try{const x=await S.db.doc("plans/"+pid).get();MR.plan=x.exists?x.data():{};list=[...((x.exists&&x.data().medReports)||[])]}catch(e){MR.plan={}}
  const old=(isAdmin()&&S.patients?.[pid]?.medReports)||[];old.forEach(r=>{if(!list.some(x=>x.id===r.id))list.push({...r,legacy:true})});return list}
function mrList(pid){const rs=MR.list.slice().sort((a,b)=>b.at-a.at);if(!rs.length)return "";
  return `<div class="sub" style="margin-top:2px">تقارير قبل كده للحالة دي</div><div class="list">${rs.map(r=>`<button class="row" type="button" data-act="mrOpen" data-id="${pid}" data-k="${r.id}"><span class="t">${esc((r.lang==="en"?r.en?.title:r.ar?.title||r.en?.title)||"تقرير")}</span><span class="end sub">${esc(dmy(r.date||""))}</span><span class="m">${esc(MR_TYPES[r.type||"treat"]?.l||"")} · ${{both:"عربي وإنجليزي",ar:"عربي",en:"English"}[r.lang]||""}${r.byName?" · "+esc(r.byName):""}</span><span></span></button>`).join("")}</div>`}
function mrLangBlock(k,r){const L=r?.[k]||{},en=k==="en",dir=en?"ltr":"rtl";
  return `<div class="panel" id="mr_${k}" style="gap:10px"><h2>${en?"English":"العربي"}</h2>
  <div class="grid2"><label class="f">${en?"اسم المريض بالإنجليزي":"اسم المريض بالعربي"}<input id="mr_${k}_name" dir="${dir}" value="${esc(L.name||"")}"></label>
  <label class="f">${en?"المنطقة (Region)":"المنطقة"}<input id="mr_${k}_region" dir="${dir}" value="${esc(L.region||"")}"></label></div>
  <label class="f">العنوان<input id="mr_${k}_title" dir="${dir}" value="${esc(L.title||"")}"></label>
  <label class="f">سطر تحت العنوان (التشخيص باختصار)<input id="mr_${k}_sub" dir="${dir}" value="${esc(L.sub||"")}"></label>
  <label class="f">التقرير: كل جزء ليه عنوان (بيطلع أزرق ومترقّم 1، 2، 3) وتحته الكلام، وكل سطر بيبقى نقطة</label>
  <div class="mrsecs" id="mr_${k}_secs" data-l="${k}" dir="${dir}" style="display:grid;gap:10px"></div>
  <button class="btn" type="button" data-mrsec="add" data-l="${k}">+ ضيف جزء</button>
  <details><summary class="sub" style="cursor:pointer">كتابة متقدمة (نص حر بالرموز: جدول، تحذير، ملحوظة)</summary>
  <textarea id="mr_${k}_body" dir="${dir}" style="min-height:200px;font-size:15px;line-height:1.6;margin-top:6px">${esc(L.body||"")}</textarea></details></div>`}
/* the report as parts: a heading box and a text box each, written into the same text the PDF reads */
const MR_MARK=/^\s*[-!|>#]/;
function mrSecParse(body){const out=[];let cur=null;
  for(const raw of String(body||"").split("\n")){const ln=raw.trimEnd(),t=ln.trim();
    const head=/^#\s+/.test(t)&&!/^##/.test(t)?t.replace(/^#\s+/,""):(!/^[!|>-]/.test(t)&&/[:：]$/.test(t)?t.replace(/\s*[:：]$/,""):null);
    if(head!==null){cur={h:head,t:[]};out.push(cur);continue}
    if(!cur){cur={h:"",t:[]};out.push(cur)}
    cur.t.push(cur.h&&/^-\s?/.test(t)?t.replace(/^-\s?/,""):ln)}
  out.forEach(x=>{while(x.t.length&&!x.t[x.t.length-1].trim())x.t.pop();while(x.t.length&&!x.t[0].trim())x.t.shift();x.t=x.t.join("\n")});
  return out.filter(x=>x.h||x.t)}
function mrSecSer(list){return list.filter(x=>x.h.trim()||x.t.trim()).map(x=>{const lines=x.t.split("\n");
  return (x.h.trim()?x.h.trim()+":\n":"")+lines.map(l=>!x.h.trim()||!l.trim()||MR_MARK.test(l)?l:"- "+l.trim()).join("\n")}).join("\n\n")}
function mrSecRender(k,given){const box=document.getElementById(`mr_${k}_secs`),ta=document.getElementById(`mr_${k}_body`);if(!box||!ta)return;
  const en=k==="en",list=given||mrSecParse(ta.value);if(!list.length)list.push({h:"",t:""});
  box.innerHTML=list.map((x,i)=>`<div class="panel mrsec" style="gap:6px;padding:10px">
    <div style="display:flex;gap:6px;align-items:center"><input class="mrs-h" value="${esc(x.h)}" placeholder="${en?"Heading, e.g. Diagnosis":"العنوان، مثلاً التشخيص"}" style="flex:1;font-weight:700">
    <button class="btn sm" type="button" data-mrsec="up" data-l="${k}" data-i="${i}" aria-label="لفوق" ${i?"":"disabled"}>↑</button><button class="btn sm" type="button" data-mrsec="down" data-l="${k}" data-i="${i}" aria-label="لتحت" ${i<list.length-1?"":"disabled"}>↓</button><button class="btn sm danger" type="button" data-mrsec="del" data-l="${k}" data-i="${i}" aria-label="امسح">✕</button></div>
    <textarea class="mrs-t" placeholder="${en?"One line per point":"اكتب الكلام، كل سطر نقطة"}" style="min-height:90px;font-size:15px;line-height:1.6">${esc(x.t)}</textarea></div>`).join("")}
function mrSecRead(k){return [...document.querySelectorAll(`#mr_${k}_secs .mrsec`)].map(el=>({h:el.querySelector(".mrs-h").value,t:el.querySelector(".mrs-t").value}))}
function mrSecSync(k){const ta=document.getElementById(`mr_${k}_body`);if(ta)ta.value=mrSecSer(mrSecRead(k))}
function mrSecWire(sh){
  sh.addEventListener("input",e=>{const b=e.target.closest(".mrsecs");if(b)mrSecSync(b.dataset.l)});
  ["en","ar"].forEach(k=>document.getElementById(`mr_${k}_body`)?.addEventListener("change",()=>mrSecRender(k)));
  sh.addEventListener("click",e=>{const t=e.target.closest("[data-mrsec]");if(!t)return;e.preventDefault();const k=t.dataset.l,i=+t.dataset.i,list=mrSecRead(k);
    if(t.dataset.mrsec==="add")list.push({h:"",t:""});
    else if(t.dataset.mrsec==="del"){if((list[i].h+list[i].t).trim()&&!confirm("تمسح الجزء ده؟"))return;list.splice(i,1)}
    else{const j=t.dataset.mrsec==="up"?i-1:i+1;if(j<0||j>=list.length)return;[list[i],list[j]]=[list[j],list[i]]}
    const ta=document.getElementById(`mr_${k}_body`);ta.value=mrSecSer(list);
    mrSecRender(k,list);if(t.dataset.mrsec==="add"){const all=document.querySelectorAll(`#mr_${k}_secs .mrs-h`);all[all.length-1]?.focus()}})}
/* put the chosen kind's title and skeleton in, without wiping what someone already wrote */
function mrApply(type,ask){const date=document.getElementById("mr_date")?.value||today();
  const T=MR_TYPES[type],allTitles=Object.values(MR_TYPES).flatMap(t=>[t.en.title,t.ar.title]);
  for(const k of ["en","ar"]){const b=document.getElementById(`mr_${k}_body`),ti=document.getElementById(`mr_${k}_title`);if(!b)continue;
    const fresh=T[k].body(mrDate(date,k==="en")),cur=b.value.trim(),untouched=!cur||cur===(MR.applied[k]||"").trim();
    if(untouched||(ask&&confirm(`تحط قالب «${T.l}» مكان الكلام ${k==="en"?"الإنجليزي":"العربي"} اللي مكتوب؟`))){b.value=fresh;MR.applied[k]=fresh}
    if(!ti.value.trim()||allTitles.includes(ti.value.trim()))ti.value=T[k].title;mrSecRender(k)}}
async function sheetMedReport(pid,rid){
  MR={pid:pid||null,rid:null,list:[],type:"treat",applied:{}};
  if(pid)MR.list=await mrLoad(pid);
  const r=rid?MR.list.find(x=>x.id===rid):null;if(r){MR.rid=r.id;MR.type=r.type||"treat"}
  const lang=r?.lang||"both";
  openSheet(r?"تقرير طبي":"تقرير جديد",`
  <label class="f">الحالة${mrPicker(pid?mrLabel(pid):"")}</label>
  <div id="mr_prev">${pid?mrList(pid):""}</div>
  <div id="mr_pgBox">${mrPgBox(r)}</div>
  <label class="f">نوع التقرير</label>
  <div class="seg">${Object.entries(MR_TYPES).map(([v,t])=>`<label><input type="radio" name="mr_type" value="${v}" ${MR.type===v?"checked":""}> ${t.l}</label>`).join("")}</div>
  <label class="f">اللغة</label>
  <div class="seg">${[["both","عربي وإنجليزي"],["ar","عربي بس"],["en","English بس"]].map(([v,l])=>`<label><input type="radio" name="mr_lang" value="${v}" ${lang===v?"checked":""}> ${l}</label>`).join("")}</div>
  <div class="grid2"><label class="f">التاريخ<input id="mr_date" type="date" value="${esc(r?.date||today())}"></label><label class="f">السن<input id="mr_age" inputmode="numeric" value="${esc(r?.age||"")}"></label>
  <label class="f">محوّل من<input id="mr_ref" value="${esc(r?.referred||"")}"></label><label class="f">المعالج<input id="mr_ther" dir="ltr" value="${esc(r?.therapist??CLINIC.sign)}"></label></div>
  <label class="f">يظهر فوق في التقرير (علّم على اللي عايزه)</label>
  <div class="seg" id="mr_show">${MR_SHOW.map(([k,l])=>`<label><input type="checkbox" data-k="${k}" ${r?.show?.[k]===false?"":"checked"}> ${l}</label>`).join("")}</div>
  <div class="seg"><label><input type="radio" name="mr_boxes" value="1" ${r?.boxes===false?"":"checked"}> في مربعات</label><label><input type="radio" name="mr_boxes" value="0" ${r?.boxes===false?"checked":""}> سطور من غير مربعات</label></div>
  <p class="sub" style="margin:0">الخانة الفاضية مش بتطلع في الورقة حتى لو متعلّم عليها.</p>
  <details class="note"><summary style="cursor:pointer"><b>رموز «الكتابة المتقدمة» (مش لازمة)</b></summary><div style="margin-top:6px;display:grid;gap:3px;direction:rtl">
  <div>سطر آخره <b>:</b> ← عنوان أزرق متنمّر (1. 2. 3.)</div><div>سطر أوله <b>##</b> ← عنوان صغير (زي A. Soft tissue)</div><div>سطر أوله <b>-</b> ← نقطة (النقطة الفاضية مش بتطلع)</div>
  <div>سطر أوله <b>!</b> ← بوكس تحذير أحمر (لو أول سطر فيه آخره : يبقى عنوان البوكس)</div><div>سطور فيها <b>|</b> زي <span dir="ltr">| Phase | Focus |</span> ← جدول، أول سطر هو العناوين</div>
  <div>سطر أوله <b>&gt;</b> ← ملحوظة صغيرة رمادي</div><div>كلمة بين <b>**</b> و<b>**</b> ← تتكتب بولد</div>
  <div><button class="btn sm" type="button" data-act="mrSample">حط مثال تقرير عباس</button></div></div></details>
  ${mrLangBlock("en",r)}${mrLangBlock("ar",r)}
  <p id="formErr" class="err" role="alert"></p>
  <div class="bar"><button class="btn primary" type="button" data-act="mrPdf">اعمل PDF</button><button class="btn" type="button" data-act="mrSave">احفظ في ملف الحالة</button>${r?`<button class="btn danger" type="button" data-act="mrDel">امسح التقرير</button>`:""}</div>`,sh=>{
    const upd=()=>{const v=radio("mr_lang");sh.querySelector("#mr_en").hidden=v==="ar";sh.querySelector("#mr_ar").hidden=v==="en"};
    sh.querySelectorAll('input[name="mr_lang"]').forEach(x=>x.addEventListener("change",upd));upd();
    sh.querySelectorAll('input[name="mr_type"]').forEach(x=>x.addEventListener("change",()=>{MR.type=radio("mr_type")||"treat";mrApply(MR.type,true)}));
    sh.querySelector("#mr_date").addEventListener("change",()=>mrApply(MR.type,false));
    mrSecWire(sh);if(!r)mrApply(MR.type,false);else{mrSecRender("en");mrSecRender("ar")}mrPgWire(sh);
    const pi=sh.querySelector("#mr_pat");const pick=async()=>{const id=mrFind(pi.value);if(id!==MR.pid){MR.rid=null;MR.plan={};MR.list=id?await mrLoad(id):[]}MR.pid=id;{const bx=sh.querySelector("#mr_pgBox");if(bx){bx.innerHTML=mrPgBox(null);mrPgInfoUpd&&mrPgInfoUpd(true)}}
      sh.querySelector("#mr_prev").innerHTML=id?mrList(id):(pi.value.trim()?`<div class="note">مش في المرضى. التقرير هيطلع PDF عادي، بس مش هيتحفظ في ملف.</div>`:"");
      const an=sh.querySelector("#mr_ar_name");if(id&&!an.value.trim())an.value=S.pdir[id]?.name||""};
    pi.addEventListener("change",pick);pi.addEventListener("input",()=>{if(mrFind(pi.value))pick()});if(pid&&!r)pick()})}
/* which program the report is about: the one running now by default, an old one, or a period of dates */
function mrPgBox(r){const d=MR.plan||{},L=pgList(d);if(!MR.pid||!L.length||(L.length===1&&!(d.progs&&Object.keys(d.progs).length)))return "";
  const act=pgActive(d),def=r?.pg||(act.slice(-1)[0]?.id)||L.slice(-1)[0].id;
  return `<label class="f">التقرير على أنهي برنامج؟</label><div class="seg" style="flex-wrap:wrap">${L.map(x=>`<label><input type="radio" name="mr_pg" value="${x.id}" ${def===x.id?"checked":""}> ${esc(x.title)} · ${x.status==="closed"?"خلص":"شغال"}</label>`).join("")}<label><input type="radio" name="mr_pg" value="period" ${def==="period"?"checked":""}> فترة</label></div>
  <div class="grid2" id="mr_per" ${def==="period"?"":"hidden"}><label class="f">من<input id="mr_from" type="date" value="${esc(r?.from||"")}"></label><label class="f">لـ<input id="mr_to" type="date" value="${esc(r?.to||today())}"></label></div>
  <p class="sub" id="mr_pgInfo" style="margin:0"></p>`}
function mrPgInfo(){const d=MR.plan||{},pg=radio("mr_pg");if(!pg)return null;const tr=d.track||[],L=pgList(d);
  let rows,title="",from,to;if(pg==="period"){from=val("mr_from");to=val("mr_to");rows=tr.filter(x=>(!from||x.date>=from)&&(!to||x.date<=to))}
  else{const g=L.find(x=>x.id===pg)||{};title=g.title||"";rows=tr.filter(x=>x.pgs?x.pgs.includes(pg):(pg==="main"||L.length===1)&&(!g.start||x.date>=g.start)&&(!g.closedAt||x.date<=new Date(g.closedAt).toISOString().slice(0,10)));
    const ds=rows.map(x=>x.date).sort();from=ds[0]||g.start||"";to=g.status==="closed"?(ds.slice(-1)[0]||""):""}
  return{pg,title,from,to,n:rows.filter(x=>!x.exam).length}}
let mrPgInfoUpd=null;
function mrPgWire(sh){const box=sh.querySelector("#mr_pgBox");if(!box)return;const upd=mrPgInfoUpd=(fill)=>{const pg=radio("mr_pg"),per=sh.querySelector("#mr_per");if(per)per.hidden=pg!=="period";const i=mrPgInfo(),el=sh.querySelector("#mr_pgInfo");if(!i||!el)return;
    el.textContent=`${i.title?`«${i.title}» · `:""}${i.from?`من ${dmy(i.from)}`:""}${i.to?` لـ ${dmy(i.to)}`:i.from?" لحد دلوقتي":""} · ${i.n} جلسة`;
    if(fill)for(const k of ["ar","en"]){const rg=sh.querySelector(`#mr_${k}_region`);if(rg&&i.title&&(!rg.value.trim()||rg.dataset.auto==="1")){rg.value=i.title;rg.dataset.auto="1"}}};
  box.addEventListener("change",()=>upd(true));box.addEventListener("input",e=>{if(e.target.type==="date")upd(false)});upd(!MR.rid)}
function mrRead(){const g=id=>(document.getElementById(id)?.value||"").trim(),lang=radio("mr_lang")||"both";
  const blk=k=>({name:g(`mr_${k}_name`),region:g(`mr_${k}_region`),title:g(`mr_${k}_title`),sub:g(`mr_${k}_sub`),body:document.getElementById(`mr_${k}_body`)?.value||""});
  const raw=g("mr_pat"),id=mrFind(raw);
  const show={};document.querySelectorAll("#mr_show input[data-k]").forEach(x=>show[x.dataset.k]=x.checked);
  const pi=mrPgInfo();return{...(pi?{pg:pi.pg,from:pi.pg==="period"?pi.from:"",to:pi.pg==="period"?pi.to:""}:{}),type:radio("mr_type")||"treat",lang,date:g("mr_date")||today(),age:g("mr_age"),referred:g("mr_ref"),therapist:g("mr_ther"),show,boxes:radio("mr_boxes")!=="0",en:blk("en"),ar:blk("ar"),pid:id,pname:id?(S.pdir[id]?.name||""):raw.replace(/\s+—\s+.*$/,"")}}
function mrDate(iso,en){try{return new Date(iso+"T12:00:00").toLocaleDateString(en?"en-GB":"ar-EG-u-nu-latn",{day:"numeric",month:"long",year:"numeric"})}catch(e){return iso}}
async function mrPdf(btn){const r=mrRead();
  if(!r.pname&&!r.en.name&&!r.ar.name)return setErr("اختار الحالة الأول");
  if((r.lang!=="ar"&&!r.en.body.trim())||(r.lang!=="en"&&!r.ar.body.trim()))return setErr(r.lang==="both"?"اكتب التقرير بالعربي والإنجليزي، أو اختار لغة واحدة":"اكتب التقرير الأول");
  setErr("");const label=btn?.textContent;if(btn){btn.disabled=true;btn.textContent="بيجهّز…"}
  try{await Promise.all([loadScript("vendor/jspdf.umd.min.js"),loadScript("medreport.js")]);const {jsPDF}=window.jspdf;
    const [ar,arb,wm,sg,head,foot]=await Promise.all([b64("fonts/IBMPlexSansArabic-Regular.ttf"),b64("fonts/IBMPlexSansArabic-Bold.ttf"),imgData("icons/watermark.png"),imgData("icons/signature.png"),imgData("icons/rep-head.png"),imgData("icons/rep-foot.png")]);
    const spec={lang:r.lang,name:r.pname,age:r.age,date:mrDate(r.date,true),referred:r.referred,therapist:r.therapist,show:r.show,boxes:r.boxes,
      en:{...r.en,name:r.en.name||r.pname,date:mrDate(r.date,true)},ar:{...r.ar,name:r.ar.name||r.pname,date:mrDate(r.date,false)}};
    const d=window.MedReport.build(jsPDF,spec,{ar,arb,wm,wmDisk:410,wmCx:335,wmCy:346,sg,head,foot});
    pdfReady(d.output("blob"),`تقرير ${r.ar.name||r.pname||r.en.name||""}.pdf`)}
  catch(e){console.warn("medpdf",e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}
  finally{if(btn){btn.disabled=false;btn.textContent=label}}}
async function mrSave(){const r=mrRead();if(!r.pid)return setErr("اختار حالة من المرضى عشان التقرير يتحفظ في ملفها");
  const same=MR.pid===r.pid&&MR.rid,rec={id:same||randId(),type:r.type,at:Date.now(),by:S.mySid||S.role,byName:meName(),lang:r.lang,date:r.date,age:r.age,referred:r.referred,therapist:r.therapist,show:r.show,boxes:r.boxes,en:r.en,ar:r.ar};
  const fresh=await mrLoad(r.pid),mine=fresh.filter(x=>!x.legacy&&x.id!==rec.id).map(({legacy,...x})=>x);
  await S.db.doc("plans/"+r.pid).set({pid:r.pid,name:r.pname,medReports:[...mine,rec]},{merge:true});
  const leg=S.patients?.[r.pid]?.medReports;if(isAdmin()&&leg?.some(x=>x.id===rec.id))await S.db.doc("patients/"+r.pid).update({medReports:leg.filter(x=>x.id!==rec.id)});
  MR.pid=r.pid;MR.rid=rec.id;MR.list=await mrLoad(r.pid);toast("اتحفظ في ملف الحالة");
  const pv=document.getElementById("mr_prev");if(pv)pv.innerHTML=mrList(r.pid)}
async function mrDel(){if(!MR.pid||!MR.rid)return;if(!confirm("تمسح التقرير ده؟"))return;
  const fresh=await mrLoad(MR.pid),mine=fresh.filter(x=>!x.legacy&&x.id!==MR.rid).map(({legacy,...x})=>x);
  await S.db.doc("plans/"+MR.pid).set({medReports:mine},{merge:true});
  const leg=S.patients?.[MR.pid]?.medReports;if(isAdmin()&&leg?.some(x=>x.id===MR.rid))await S.db.doc("patients/"+MR.pid).update({medReports:leg.filter(x=>x.id!==MR.rid)});
  toast("اتمسح");closeSheet()}
function mrSample(){["en","ar"].forEach(k=>{const b=document.getElementById(`mr_${k}_body`);if(b&&(!b.value.trim()||confirm(k==="en"?"تكتب المثال مكان الكلام الإنجليزي اللي مكتوب؟":"تكتب المثال مكان الكلام العربي اللي مكتوب؟")))b.value=MR_SAMPLE[k]})}
function reportsHtml(pid){const rs=S.patients[pid]?.reports||[];if(!rs.length)return "";
  return `<div class="list">${rs.slice().sort((a,b)=>b.at-a.at).map(r=>`<button class="row" data-act="openReport" data-id="${pid}" data-k="${r.id}"><span class="t">${esc(r.title||"تقرير")} ${r.showTable?`<span class="chip c-teal">${r.rows.length} جلسة</span>`:""}</span><span class="end sub">${new Date(r.at).toLocaleDateString("ar-EG-u-nu-latn")}</span><span class="m">${esc(r.lang==="en"?"English":"عربي")}${r.showTable&&r.showPrices?` · ${money(r.rows.reduce((s,x)=>s+num(x.price),0))}`:""}</span><span></span></button>`).join("")}</div>`}
/* ---------- payers who settle later on an invoice (e.g. a football club) ---------- */
function payers(){return S.payerList||[]}
function payerById(id){return payers().find(x=>x.id===id)}
function payerFor(name){const n=(name||"").trim();return payers().find(x=>x.suffix&&n.endsWith(x.suffix.trim()))} // name ends with the club's word
function payerOf(pid){return payerById(S.patients[pid]?.payer)}
function payerAcct(id){const a=S.payerAcct?.[id]||{};return{charged:a.charged||0,paid:a.paid||0,invoices:a.invoices||[]}}
function payerOwed(id){const a=payerAcct(id);return Math.round(a.charged-a.paid)}
function payersPanel(){
  const ps=payers();if(!ps.length)return "";
  return `<div class="list">${ps.map(P=>{const o=payerOwed(P.id),n=Object.values(S.patients).filter(p=>p.payer===P.id).length,inv=payerAcct(P.id).invoices.slice(-1)[0];
    return `<div class="row stack" style="cursor:default"><span class="t">${esc(P.name)} ${o>0?`<span class="chip c-bad">عليهم ${money(o)}</span>`:o<0?`<span class="chip c-ok">ليهم ${money(-o)}</span>`:`<span class="chip c-ok">حسابهم خالص</span>`}</span>
    <span class="end bar"><button class="btn sm teal" data-act="payerBill" data-id="${P.id}">فاتورة</button><button class="btn sm" data-act="payerPay" data-id="${P.id}">+ دفعة</button></span>
    <span class="m">${n} لاعب · الجلسة ${money(P.price)}${inv?` · آخر فاتورة رقم ${inv.no} (${esc(dmy(inv.from))} ← ${esc(dmy(inv.to))})`:""}</span><span></span></div>`}).join("")}</div>`}
function sheetPayerType(id){
  const P=id?payerById(id):{price:200};
  openSheet(id?P.name:"جهة بتدفع متأخر",`<p class="sub" style="margin:0">زي نادي بيراميدز: جلسات اللاعبين بتتسجل على حساب الجهة مش على اللاعب، وبتاخد فاتورة وبتدفع بعدين.</p>
  <div class="grid2"><label class="f">اسم الجهة<input id="py_name" value="${esc(P.name||"")}" placeholder="نادي بيراميدز"></label><label class="f">سعر الجلسة<input id="py_price" inputmode="decimal" value="${P.price??""}"></label>
  <label class="f">لو اسم المريض آخره (اختياري)<input id="py_suffix" value="${esc(P.suffix||"")}" placeholder="بيراميدز"></label></div>
  <p class="sub" style="margin:0">أي مريض جديد اسمه آخره الكلمة دي بيتربط بالجهة لوحده. وتقدر تربط أي مريض من ملفه.</p>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="savePayerType" data-id="${id||""}">حفظ</button>`);
}
async function savePayerType(id){
  const name=val("py_name").trim(),price=num(val("py_price")),suffix=val("py_suffix").trim();if(!name)return setErr("اكتب اسم الجهة");if(!price)return setErr("اكتب سعر الجلسة");
  const list=id?payers().map(x=>x.id===id?{...x,name,price,suffix}:x):[...payers(),{id:"py"+randId(),name,price,suffix}];
  await S.db.doc("cfg/payers").set({list},{merge:true});
  if(suffix){const P=list.find(x=>x.name===name);const b=S.db.batch();let n=0; // link existing patients whose name ends with the word
    for(const p of Object.values(S.patients))if(!p.payer&&(p.name||"").trim().endsWith(suffix)){b.update(S.db.doc("patients/"+p.id),{payer:P.id});n++}
    if(n)await b.commit();if(n)toast(`اتربط ${n} مريض بـ ${name}`)}
  closeSheet();
}
function sheetPayerPay(id){
  const P=payerById(id);if(!P)return;
  openSheet(`دفعة من ${P.name}`,`<div class="note">عليهم دلوقتي <b>${money(payerOwed(id))}</b></div>
  <div class="grid2"><label class="f">المبلغ<input id="pp_amt" inputmode="decimal" value="${Math.max(0,payerOwed(id))||""}"></label><label class="f">طريقة الدفع<select id="pp_method"><option value="cash">كاش</option><option value="instapay">InstaPay</option><option value="visa">فيزا</option><option value="transfer">تحويل / شيك</option></select></label>
  <label class="f">التاريخ<input type="date" id="pp_date" value="${today()}"></label><label class="f">ملاحظة<input id="pp_note" placeholder="مثلاً عن فاتورة رقم 3"></label></div>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="savePayerPay" data-id="${id}">سجّل الدفعة</button>`);
}
async function savePayerPay(id){
  const P=payerById(id);const amount=num(val("pp_amt"));if(!amount)return setErr("اكتب المبلغ");if(lockBlock(val("pp_date")||today()))return;
  const b=S.db.batch();b.set(S.db.collection("payments").doc(),{kind:"payer",payerId:id,payerName:P.name,patientId:null,patientName:P.name,amount,method:val("pp_method"),date:val("pp_date")||today(),note:val("pp_note").trim(),createdAt:Date.now(),by:S.mySid});
  b.set(S.db.doc("cfg/payer_"+id),{paid:inc(amount)},{merge:true});await b.commit();audit("money","دفعة من جهة",{target:P.name,info:money(amount)});closeSheet();toast("اتسجلت الدفعة");
}
let PB=null; // the club invoice being prepared
async function sheetPayerBill(id){
  const P=payerById(id);if(!P)return;const acct=payerAcct(id),last=acct.invoices.slice(-1)[0];
  const from=last?dstr(dnum(last.to)+1):today().slice(0,7)+"-01",to=today();
  let vs=[];try{vs=(await getFast(S.db.collection("visits").where("payerId","==",id))).docs.map(rowOf)}catch(e){}
  if(!vs.length)vs=Object.values(S.visits).filter(v=>v.payerId===id);
  PB={P,vs,from,to,no:(acct.invoices.length?Math.max(...acct.invoices.map(x=>x.no||0)):0)+1};
  openSheet(`فاتورة ${P.name}`,`<div class="grid2"><label class="f">من يوم<input type="date" id="pb_from" value="${from}"></label><label class="f">لحد يوم<input type="date" id="pb_to" value="${to}"></label></div>
  <div class="note" id="pb_sum"></div>
  ${acct.invoices.length?`<h3 style="font-size:14px;margin:0">فواتير قبل كده</h3><div class="list">${acct.invoices.slice().reverse().map(x=>`<button class="row" data-act="payerOldBill" data-id="${id}" data-k="${x.no}"><span class="t">فاتورة رقم ${x.no}</span><span class="end money">${money(x.total)}</span><span class="m">${esc(dmy(x.from))} ← ${esc(dmy(x.to))} · ${x.count} جلسة</span><span></span></button>`).join("")}</div>`:""}
  <div class="err" id="formErr"></div><div class="bar"><button class="btn primary grow" data-act="payerPreview">معاينة وطباعة / PDF</button><button class="btn" data-act="payerIssue" data-id="${id}" data-confirm>سجّلها فاتورة رقم ${PB.no}</button></div>`,
  ()=>{const upd=()=>{PB.from=val("pb_from");PB.to=val("pb_to");const r=billRows();document.getElementById("pb_sum").innerHTML=`${r.length} جلسة · ${new Set(r.map(x=>x.patientId)).size} لاعب · الإجمالي <b>${money(r.reduce((s,x)=>s+(x.net||0),0))}</b>`};
    ["pb_from","pb_to"].forEach(i=>document.getElementById(i).addEventListener("change",upd));upd()});
}
function billRows(){return PB.vs.filter(v=>(v.date||"")>=PB.from&&(v.date||"")<=PB.to).sort((a,b)=>(a.date||"").localeCompare(b.date||"")||(a.patientName||"").localeCompare(b.patientName||""))}
function payerBillHtml(P,rows,from,to,no){
  const total=rows.reduce((s,r)=>s+(r.net||0),0),clean=r=>(r.patientName||"").replace(new RegExp("\\s*"+(P.suffix||"$^")+"\\s*$"),"");
  PRINTSPEC={title:`فاتورة${no?` رقم ${no}`:""}`,file:`فاتورة ${P.name}${no?` رقم ${no}`:""}`,foot:"",secs:[
    {title:"",w:[1.2,3],head:null,rows:[["إلى",P.name],["الفترة",`من ${dmy(from)} لحد ${dmy(to)}`],["عدد الجلسات",String(rows.length)]]},
    {title:"",w:[0.6,3,1.8,1.5],head:["م","الاسم","تاريخ الجلسة","سعر الجلسة"],rows:rows.map((r,i)=>[i+1,clean(r),dmy(r.date),Math.round(r.net||0)]),foot:["","الإجمالي","",Math.round(total)]}]};
  return `<div class="a5" dir="rtl"><img class="wm" src="icons/watermark.png" alt="">
  <table class="pg"><thead><tr><td><div class="pgtop"></div></td></tr></thead><tfoot><tr><td><div class="pgbot"></div></td></tr></tfoot><tbody><tr><td>
  <div class="rh">Stride Clinic</div><div class="rtitle">فاتورة${no?` رقم ${no}`:""}</div>
  <div class="rhead"><div class="rf"><b>إلى:</b> ${esc(P.name)}</div><div class="rf"><b>الفترة:</b> من ${dmy(from)} لحد ${dmy(to)}</div><div class="rf"><b>عدد الجلسات:</b> ${rows.length} جلسة</div></div>
  <table class="rt"><thead><tr><th style="width:9%">م</th><th>الاسم</th><th>تاريخ الجلسة</th><th>سعر الجلسة</th></tr></thead><tbody>
  ${rows.map((r,i)=>`<tr><td>${i+1}</td><td>${esc((r.patientName||"").replace(new RegExp("\\s*"+(P.suffix||"$^")+"\\s*$"),""))}</td><td dir="ltr">${dmy(r.date)}</td><td>${Math.round(r.net||0)}</td></tr>`).join("")}
  <tr class="tot"><td colspan="3">الإجمالي</td><td>${Math.round(total)}</td></tr></tbody></table>
  <div class="rsign"><img src="icons/signature.png" alt="${CLINIC.sign}"></div></td></tr></tbody></table>
  <div class="rfoot" dir="rtl"><div>${CLINIC.name}</div><div>${CLINIC.addr}</div><div dir="ltr">${CLINIC.phones}</div></div></div>`}
/* ---------- «تقرير حسابي»: the clinic's report page + a statement of the sessions actually taken, on the A5 letterhead (owner + reception) ---------- */
const STAMP=`<svg class="stamp" viewBox="0 0 220 74" xmlns="http://www.w3.org/2000/svg" aria-label="ختم المركز"><rect x="3" y="3" width="214" height="68" fill="#fff" stroke="#3A4B8C" stroke-width="2.5"/><rect x="7" y="7" width="206" height="60" fill="none" stroke="#3A4B8C" stroke-width=".8"/><text x="110" y="36" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="25" fill="#2E3F86">Stride Clinic</text><text x="110" y="58" text-anchor="middle" font-family="Arial,'IBM Plex Sans Arabic',sans-serif" font-weight="700" font-size="12.5" fill="#2E3F86" direction="rtl">مركز خطوات للعلاج الطبيعي والتأهيل</text></svg>`;
let FR=null;
function frPrice(v,p){if(v.packId){const k=(p?.packs||[]).find(x=>x.id===v.packId);if(k&&num(k.sessions))return Math.round(num(k.price)/num(k.sessions))}return Math.round(num(v.net))}
async function sheetFinRep(pid){const p=S.patients[pid];if(!p)return;openSheet(`تقرير حسابي · ${p.name}`,`<div class="empty"><b>بيجمّع الجلسات…</b></div>`);
  let vs=[];try{vs=(await getFast(S.db.collection("visits").where("patientId","==",pid))).docs.map(rowOf)}catch(e){vs=Object.values(S.visits).filter(v=>v.patientId===pid)}
  vs=vs.filter(v=>!v.charge&&v.date).sort((a,b)=>(a.date+(a.time||"")).localeCompare(b.date+(b.time||"")));
  const txt=p.finRepText||{};FR={pid,rows:vs.map(v=>({id:v.id,date:v.date,exam:isExamVisit(v),price:frPrice(v,p),on:!isExamVisit(v)}))};
  const first=FR.rows[0]?.date||today(),last=FR.rows[FR.rows.length-1]?.date||today();
  openSheet(`تقرير حسابي · ${p.name}`,`
  <span class="f" style="font-size:13px;color:var(--muted)">يطلع فيه إيه</span>
  <div class="seg"><label><input type="radio" name="fr_mode" value="both" checked> التقرير + البيان</label><label><input type="radio" name="fr_mode" value="bill"> البيان بس (فاتورة)</label><label><input type="radio" name="fr_mode" value="rep"> التقرير بس</label></div>
  <div class="seg"><label><input type="radio" name="fr_kind" value="done" ${FR.rows.some(r=>!r.exam)?"checked":""}> جلسات اتعملت</label><label><input type="radio" name="fr_kind" value="plan" ${FR.rows.some(r=>!r.exam)?"":"checked"}> عرض سعر (خطة مقترحة)</label></div>
  <div id="fr_planbox" class="note" style="display:grid;gap:8px" hidden><b>عرض السعر</b><span class="sub">من غير تواريخ ومن غير «تم عمل». مش بيتسجل فلوس.</span>
    <div class="grid2"><label class="f">عدد الجلسات المقترحة<input id="fr_pn" inputmode="numeric" value="12"></label><label class="f">سعر الجلسة<input id="fr_pp" inputmode="decimal" value="400"></label></div>
    <label class="row" style="grid-template-columns:auto 1fr;align-items:center;cursor:pointer"><input type="checkbox" id="fr_cash" checked style="width:auto"><span class="t">مكتوب «الدفع نقدًا»</span></label>
    <span class="sub">الإجمالي: <b id="fr_ptot">0</b></span></div>
  <div class="seg"><label><input type="radio" name="fr_stamp" value="1" checked> بالختم</label><label><input type="radio" name="fr_stamp" value="0"> من غير ختم (نختم بإيدنا)</label></div>
  <div class="grid2"><label class="f">الخط<select id="fr_font"><option value="px" ${(txt.font||"px")==="px"?"selected":""}>حديث (IBM Plex)</option><option value="am" ${txt.font==="am"?"selected":""}>نسخ كلاسيك (Amiri)</option></select></label>
    <label class="f">حجم الكلام<select id="fr_fs">${[["0.9","صغير"],["1","عادي"],["1.12","كبير"]].map(([v,l])=>`<option value="${v}" ${String(txt.fs||"1")===v?"selected":""}>${l}</option>`).join("")}</select></label></div>
  <div id="fr_repbox" class="note" style="display:grid;gap:8px"><b>التقرير</b>
    <span class="sub">علّم على السطر اللي عايزه يظهر. السطر الفاضي مش بيطلع.</span>
    <label class="row" style="grid-template-columns:auto 1fr;align-items:center;cursor:pointer;padding:0"><input type="checkbox" id="fr_on_name" ${txt.on?.name===false?"":"checked"} style="width:auto"><span class="t"><b>الاسم</b></span></label>
    <label class="row" style="grid-template-columns:auto 1fr;align-items:center;cursor:pointer;padding:0"><input type="checkbox" id="fr_on_diag" ${txt.on?.diag===false?"":"checked"} style="width:auto"><span class="t"><b>التشخيص بعد الفحص</b></span></label><textarea id="fr_diag" rows="2">${esc(txt.diag||"")}</textarea>
    <label class="row" style="grid-template-columns:auto 1fr;align-items:center;cursor:pointer;padding:0"><input type="checkbox" id="fr_on_find" ${txt.on?.find===false?"":"checked"} style="width:auto"><span class="t"><b>بعد الفحص الإكلينيكي والأشعة تبيّن وجود</b></span></label><textarea id="fr_find" rows="2">${esc(txt.find||"")}</textarea>
    <label class="row" style="grid-template-columns:auto 1fr;align-items:center;cursor:pointer;padding:0"><input type="checkbox" id="fr_on_plan" ${txt.on?.plan===false?"":"checked"} style="width:auto"><span class="t"><b>الخطة العلاجية</b></span></label><textarea id="fr_plan" rows="2">${esc(txt.plan||"")}</textarea>
    <label class="row" style="grid-template-columns:auto 1fr;align-items:center;cursor:pointer;padding:0"><input type="checkbox" id="fr_endon" checked style="width:auto"><span class="t"><b>السطر اللي في الآخر</b> (اكتبه زي ما إنت عايز)</span></label>
    <textarea id="fr_end" rows="2"></textarea><span class="sub" id="fr_endnote">العدد بيتحط لوحده من الجلسات اللي متعلّم عليها، لحد ما تعدّل الجملة بإيدك.</span></div>
  <div id="fr_billbox" class="note" style="display:grid;gap:8px"><b>البيان</b>
    <label class="f">العنوان<input id="fr_title" value="${esc(txt.title||"بيان أسعار جلسات علاج طبيعي")}"></label>
    <div class="grid2"><label class="f">من<input type="date" id="fr_from" value="${first}"></label><label class="f">لحد<input type="date" id="fr_to" value="${last}"></label></div>
    <div class="seg"><label><input type="radio" name="fr_pm" value="real" checked> سعر كل جلسة زي ما واقفة عليه</label><label><input type="radio" name="fr_pm" value="one"> سعر واحد للكل</label></div>
    <label class="f" id="fr_onebox" hidden>سعر الجلسة<input id="fr_one" inputmode="decimal"></label>
    <div class="list" id="fr_list">${FR.rows.map((r,i)=>`<label class="row" style="grid-template-columns:auto 1fr auto;align-items:center"><input type="checkbox" class="fr_on" data-i="${i}" ${r.on?"checked":""} style="width:auto"><span class="t">${r.exam?"كشف":"جلسة"} · <span dir="ltr">${esc(dmy(r.date))}</span></span><input class="fr_pr" data-i="${i}" inputmode="decimal" value="${r.price}" style="width:90px"></label>`).join("")||`<p class="sub">مفيش جلسات متسجلة.</p>`}</div>
    <span class="sub">الجلسات والتواريخ من اللي اتسجل فعلاً. الكشف مش داخل غير لو علّمت عليه. الإجمالي: <b id="fr_tot">0</b></span></div>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="finRepGo" data-id="${pid}">شوفه واطبع / PDF</button>`,
  root=>{const upd=()=>{const m=radio("fr_mode"),pl=radio("fr_kind")==="plan";root.querySelector("#fr_repbox").hidden=m==="bill";root.querySelector("#fr_billbox").hidden=m==="rep"||pl;root.querySelector("#fr_planbox").hidden=!pl||m==="rep";
      const pn=Math.round(num(val("fr_pn"))),pp=Math.round(num(val("fr_pp")));root.querySelector("#fr_ptot").textContent=money(pn*pp);
      const fe=root.querySelector("#fr_end");fe.disabled=!root.querySelector("#fr_endon").checked;
      if(pl){if(!FR.endEdited)fe.value=`وبناءً على ما سبق، نقترح عمل ${pn||0} جلسة علاج طبيعي`;return}
      root.querySelector("#fr_onebox").hidden=radio("fr_pm")!=="one";
      const R=frRows(),n=R.filter(r=>!r.exam).length;if(!FR.endEdited)fe.value=`وبناءً على ما سبق، تم عمل ${n} جلسة علاج طبيعي`;root.querySelector("#fr_tot").textContent=money(R.reduce((t,r)=>t+r.price,0))};
    root.addEventListener("input",e=>{if(e.target.id==="fr_end")FR.endEdited=!!e.target.value.trim();upd()});root.addEventListener("change",upd);upd()})}
function frRows(){if(!FR)return [];const from=val("fr_from"),to=val("fr_to"),one=radio("fr_pm")==="one"?Math.round(num(val("fr_one"))):null;
  return FR.rows.map((r,i)=>({...r,on:document.querySelector(`.fr_on[data-i="${i}"]`)?.checked,price:one!=null&&!r.exam?one:Math.round(num(document.querySelector(`.fr_pr[data-i="${i}"]`)?.value))})).filter(r=>r.on&&(!from||r.date>=from)&&(!to||r.date<=to))}
function frPage(body,marks,t){return `<div class="a5 fr" dir="rtl" style="font-family:${t?.font==="am"?"Amiri,serif":"'IBM Plex Sans Arabic',Arial,sans-serif"};font-size:${t?.fs||1}em"><img class="wm" src="icons/watermark-full.png" alt="">
  <table class="pg"><thead><tr><td><div class="pgtop"></div></td></tr></thead><tfoot><tr><td><div class="pgbot"></div></td></tr></tfoot><tbody><tr><td>${body}</td></tr></tbody></table>
  ${marks||""}<div class="rfoot" dir="rtl"><div>${CLINIC.name}</div><div>${CLINIC.addr}</div><div dir="ltr">${CLINIC.phones}</div></div></div>`}
/* the same report as a real PDF file (A5), drawn with jsPDF: works from the installed app on the phone, where printing the page does nothing */
async function svgPng(svg,w=880){const im=new Image();im.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);await im.decode();const vb=(svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)||[0,220,74]),h=Math.round(w*vb[2]/vb[1]);
  const c=document.createElement("canvas");c.width=w;c.height=h;c.getContext("2d").drawImage(im,0,0,w,h);return{d:c.toDataURL("image/png"),w,h}}
async function frPdf(F){await loadScript("vendor/jspdf.umd.min.js");const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a5"});
  const FN=F.font==="am"?["fonts/Amiri-Regular.ttf","fonts/Amiri-Bold.ttf"]:["fonts/IBMPlexSansArabic-Regular.ttf","fonts/IBMPlexSansArabic-Bold.ttf"],K=F.k||1;
  const [fr,fb]=await Promise.all(FN.map(b64));d.addFileToVFS("px.ttf",fr);d.addFont("px.ttf","px","normal");d.addFileToVFS("pxb.ttf",fb);d.addFont("pxb.ttf","px","bold");
  let wm=null,sg=null,stp=null;try{[wm,sg]=await Promise.all([imgData("icons/watermark-full.png"),imgData("icons/signature.png")])}catch(e){}if(F.st){try{stp=await svgPng(STAMP)}catch(e){}}
  const PW=148,PH=210,L=17,R=PW-17,W=R-L,AR=/[\u0600-\u06FF]/,RAW={isInputVisual:true,isOutputVisual:true,isInputRtl:false,isOutputRtl:false};let first=true;
  const font=(b,s)=>{d.setFont("px",b?"bold":"normal");d.setFontSize(s*K)};
  const deco=()=>{if(!first)d.addPage();first=false;
    if(wm){const w=124,h=w*wm.h/wm.w;try{d.setGState(new d.GState({opacity:.26}))}catch(e){}d.addImage(wm.d,"PNG",(PW-w)/2,(PH-h)/2-6,w,h,undefined,"FAST");try{d.setGState(new d.GState({opacity:1}))}catch(e){}}
    d.setDrawColor(42,66,136);d.setLineWidth(.45);d.rect(6,6,PW-12,PH-12);d.setLineWidth(.2);d.rect(7.8,7.8,PW-15.6,PH-15.6);
    marks();d.setFont("px","normal");d.setFontSize(9.5);d.setTextColor(40);[CLINIC.name,CLINIC.addr,CLINIC.phones].forEach((t,i)=>d.text(t,PW/2,PH-24+i*5,AR.test(t)?{align:"center"}:{...RAW,align:"center"}));d.setTextColor(0)};
  const words=t=>String(t||"").split(/\s+/).filter(Boolean);
  const ww=(w,b,s)=>{font(b,s);return d.getTextWidth(w)},sp=s=>{font(false,s);return d.getTextWidth(" ")};
  const wrap=(t,width,b,s)=>{const out=[];let cur=[],cw=0;for(const w of words(t)){const x=ww(w,b,s);if(cur.length&&cw+sp(s)+x>width){out.push(cur);cur=[];cw=0}cw+=(cur.length?sp(s):0)+x;cur.push(w)}if(cur.length)out.push(cur);return out};
  const line=(ws,x,y,b,s)=>{for(const w of ws){const x0=ww(w,b,s);font(b,s);
      if(AR.test(w)){const m=w.match(/^(.*?)([.,:;،؛!?»)]*)$/),core=m[1],pu=m[2];const cw0=ww(core,b,s);font(b,s);d.text(core,x,y,{align:"right"});if(pu)d.text(pu.replace(/[»)]/g,c=>c===")"?"(":"«"),x-cw0-ww(pu,b,s),y,RAW);x-=cw0+(pu?ww(pu,b,s):0)+sp(s);continue} // punctuation after an Arabic word goes on its left
      d.text(w,x-x0,y,RAW);x-=x0+sp(s)}};
  const para=(t,x,y,width,b,s,lh)=>{const ls=wrap(t,width,b,s);ls.forEach((l,i)=>line(l,x,y+i*lh,b,s));return ls.length*lh};
  const signAt=(x,y,w)=>{if(sg)d.addImage(sg.d,"PNG",x,y,w,w*sg.h/sg.w)};
  const stampAt=(x,y,w)=>{if(stp)d.addImage(stp.d,"PNG",x,y,w,w*stp.h/stp.w)};
  const marks=()=>{const y=PH-50;if(stp){stampAt(PW/2-33,y+1,31);signAt(PW/2+3,y+2,33)}else signAt(PW/2-17,y+2,34)}; // signature (and stamp) always at the bottom, above the clinic's address
  if(F.mode!=="bill"){deco();font(true,18);d.text("Stride Clinic",PW/2,28,{...RAW,align:"center"});let y=46;
    const lab=(l,v)=>{font(true,12);const lw=ww(l,true,12);line(words(l),R,y,true,12);if(v)para(v,R-lw-2,y,W-lw-2,false,12,6.5);y+=9};
    const ON=k=>F.t.on?.[k]!==false;if(ON("name"))lab("الاسم:",F.name);
    const sec=(h,v,k)=>{if(!v||!ON(k))return;line(words(h),R,y,true,12);y+=7;y+=para(v,R-6,y,W-6,false,12,6.5);y+=3};
    sec("التشخيص بعد الفحص:",F.t.diag,"diag");sec("بعد الفحص الإكلينيكي والأشعة تبيّن وجود:",F.t.find,"find");sec("الخطة العلاجية:",F.t.plan,"plan");
    y+=1;const el=F.endLine!=null?F.endLine:(F.count?`وبناءً على ما سبق، تم عمل ${F.count} جلسة علاج طبيعي`:"");if(el)para(el,R,y,W,false,12,6.5)}
  if(F.mode!=="rep"){deco();font(true,14);para(F.t.title,PW/2+ww(F.t.title,true,14)/2,26,W,true,14,7);
    let y=36;
    font(false,10.5);line(words(`الاسم: ${F.name}`),R,y,false,10.5);y+=4;
    const cw=[W*.44,W*.3,W*.26],rh=7.4*K,LIM=PH-56,head=F.head||["رقم الجلسة","تاريخ الجلسة","سعر الجلسة"];
    const row=(cells,kind)=>{let x=R;cells.forEach((c,i)=>{const w=kind==="tot"&&i===0?cw[0]+cw[1]:cw[i];if(kind==="tot"&&i===1)return;
        if(kind==="head"){d.setFillColor(206,211,221);d.rect(x-w,y,w,rh,"F")}d.setDrawColor(60);d.setLineWidth(.2);d.rect(x-w,y,w,rh);
        const s=String(c),by=y+rh/2+1.4*K;font(kind!=="body",10);if(i===0&&kind!=="tot"&&kind!=="head")line(words(s),x-2,by,false,10);else if(AR.test(s))d.text(s,x-w/2,by,{align:"center"});else d.text(s,x-w/2,by,{...RAW,align:"center"});x-=w});y+=rh};
    row(head,"head");for(const r of F.rows){if(y+rh>LIM){deco();y=20;row(head,"head")}row([r.label,r.mid!=null?r.mid:dmy(r.date),String(r.price)],"body")}
    if(y+rh>LIM){deco();y=20}row(["الإجمالي","",String(Math.round(F.total))],"tot")}
  return d}
async function finRepGo(pid){const p=S.patients[pid];if(!p)return;const mode=radio("fr_mode"),st=radio("fr_stamp")==="1",plan=radio("fr_kind")==="plan";
  const PN=Math.round(num(val("fr_pn"))),PP=Math.round(num(val("fr_pp"))),cash=document.getElementById("fr_cash")?.checked;
  if(plan&&(!PN||PN<1))return setErr("اكتب عدد الجلسات المقترحة");if(plan&&mode!=="rep"&&!PP)return setErr("اكتب سعر الجلسة");
  const R=plan?[{label:"جلسات علاج طبيعي",mid:String(PN),date:today(),price:PN*PP,exam:false}]:frRows(),sess=plan?Array(PN).fill(0):R.filter(r=>!r.exam);
  if(mode!=="rep"&&!R.length)return setErr("علّم على جلسة واحدة على الأقل");
  const ckd=k=>document.getElementById("fr_on_"+k)?.checked!==false,t={on:{name:ckd("name"),diag:ckd("diag"),find:ckd("find"),plan:ckd("plan")},diag:val("fr_diag").trim(),find:val("fr_find").trim(),plan:val("fr_plan").trim(),title:plan?("عرض سعر جلسات علاج طبيعي"+(cash?" - الدفع نقدًا":"")):(val("fr_title").trim()||"بيان أسعار جلسات علاج طبيعي"),font:val("fr_font")||"px",fs:val("fr_fs")||"1"};
  const endOn=document.getElementById("fr_endon")?.checked!==false;
  const endLine=endOn?val("fr_end").trim():"";
  const total=R.reduce((s,r)=>s+r.price,0);let no="";
  try{no=await S.db.runTransaction(async tx=>{const ref=S.db.doc("cfg/finrep"),d=await tx.get(ref),n=(d.exists?d.data().last||0:0)+1;tx.set(ref,{last:n},{merge:true});return n})}catch(e){no=""}
  const rec={no,at:Date.now(),by:S.mySid,mode,kind:plan?"plan":"done",from:R[0]?.date||null,to:R[R.length-1]?.date||null,count:sess.length,total};
  await S.db.doc("patients/"+pid).update({finRepText:plan?{...t,title:p.finRepText?.title||"بيان أسعار جلسات علاج طبيعي"}:t,finReps:[...(p.finReps||[]),rec]}).catch(()=>{});
  audit("money",plan?"عمل عرض سعر":"عمل تقرير حسابي",{target:p.name,info:`رقم ${no} · ${sess.length} جلسة · ${money(total)}`});
  const marks=`<div class="frmarks">${st?`<div style="width:32mm">${STAMP}</div>`:""}<img src="icons/signature.png" alt="${CLINIC.sign}" style="width:34mm"></div>`;
  const line=(l,x,k)=>x&&t.on[k]?`<div class="rf" style="margin-top:10px"><b>${l}</b></div><div class="rf" style="padding-inline-start:16px;white-space:pre-wrap">${esc(x)}</div>`:"";
  const rep=frPage(`<div class="rh">Stride Clinic</div><div class="rhead" style="font-size:15px;line-height:1.9;margin-top:8mm">
    ${t.on.name?`<div class="rf"><b>الاسم:</b> ${esc(p.name)}</div>`:""}${line("التشخيص بعد الفحص:",t.diag,"diag")}${line("بعد الفحص الإكلينيكي والأشعة تبيّن وجود:",t.find,"find")}${line("الخطة العلاجية:",t.plan,"plan")}
    ${endLine?`<div class="rf" style="margin-top:10px">${endLine}</div>`:""}</div>`,marks,t);
  const bill=frPage(`<div class="rtitle" style="text-decoration:none;font-size:1.15em;margin-top:6mm">${esc(t.title)}</div>
    <div class="rhead" style="font-size:13px;margin-bottom:4px"><b>الاسم:</b> ${esc(p.name)}</div>
    ${plan?`<table class="rt"><thead><tr><th>البند</th><th>عدد الجلسات</th><th>سعر الجلسة</th></tr></thead><tbody><tr><td>جلسات علاج طبيعي</td><td>${PN}</td><td>${PP}</td></tr>`:`<table class="rt"><thead><tr><th>رقم الجلسة</th><th>تاريخ الجلسة</th><th>سعر الجلسة</th></tr></thead><tbody>
    ${(()=>{let n=0;return R.map(r=>`<tr><td>${r.exam?"الكشف":"الجلسة "+arOrd(++n)}</td><td dir="ltr">${dmy(r.date)}</td><td>${r.price}</td></tr>`).join("")})()}`}
    <tr class="tot"><td colspan="2">الإجمالي</td><td>${Math.round(total)}</td></tr></tbody></table>`,marks,t);
  let n=0;PRINTSPEC={file:`${plan?"عرض سعر":"تقرير حسابي"} - ${p.name}`,fr:{mode,st,name:p.name,t,font:t.font,k:+t.fs||1,no,count:sess.length,total,endLine,
    head:plan?["البند","عدد الجلسات","سعر الجلسة"]:null,rows:plan?[{label:"جلسات علاج طبيعي",mid:String(PN),price:PP}]:R.map(r=>({label:r.exam?"الكشف":"الجلسة "+arOrd(++n),date:r.date,price:r.price}))}};
  closeSheet();showPrint(mode==="bill"?bill:mode==="rep"?rep:rep+bill)}
async function pdfOut(btn,how){const sp=PRINTSPEC;if(!sp?.fr)return;const label=btn.textContent;btn.disabled=true;btn.textContent="بيجهّز…";
  try{const d=await frPdf(sp.fr);pdfReady(d.output("blob"),`${sp.file}.pdf`)}
  catch(e){console.warn(e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}
  finally{btn.disabled=false;btn.textContent=label}}
function showPrint(html){let root=document.getElementById("printRoot");if(!root){root=document.createElement("div");root.id="printRoot";document.body.appendChild(root)}
  root.innerHTML=`<div class="ptool">${PRINTSPEC?.fr?`<button class="btn primary" data-act="rpOpen">افتح PDF</button><button class="btn" data-act="rpDl">نزّل</button><button class="btn" data-act="rpPdf">شارك / اطبع</button>`:PRINTSPEC?`<button class="btn primary" data-act="rpPdf">نزّل PDF</button><button class="btn" data-act="rpPrint">اطبع</button>`:`<button class="btn primary" data-act="rpPrint">اطبع / احفظ PDF</button>`}<button class="btn" data-act="rpClose">رجوع</button></div>${html}`;root.hidden=false;PRINTSPEC=PRINTSPEC}
/* a real PDF file from the page on screen: works on the phone too, where printing from the installed app does nothing */
function loadScript(src){return new Promise((res,rej)=>{const old=document.querySelector(`script[src="${src}"]`);if(old&&old.dataset.ok)return res();const sc=old||document.createElement("script");sc.src=src;sc.onload=()=>{sc.dataset.ok="1";res()};sc.onerror=()=>rej(new Error("load"));if(!old)document.head.appendChild(sc)})}
async function savePdf(btn){const sp=PRINTSPEC;if(!sp){window.print();return}const label=btn?.textContent;if(btn){btn.disabled=true;btn.textContent="بيجهّز…"}
  try{const d=sp.fr?await frPdf(sp.fr):await specPdf(sp);pdfReady(d.output("blob"),`${sp.file}.pdf`)}
  catch(e){console.warn("pdf",e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}
  finally{if(btn){btn.disabled=false;btn.textContent=label}}}
function payerPreview(no){PB.from=val("pb_from");PB.to=val("pb_to");const rows=billRows();if(!rows.length)return setErr("مفيش جلسات في الفترة دي");showPrint(payerBillHtml(PB.P,rows,PB.from,PB.to,no))}
async function payerIssue(id){
  PB.from=val("pb_from");PB.to=val("pb_to");const rows=billRows();if(!rows.length)return setErr("مفيش جلسات في الفترة دي");
  const inv={no:PB.no,from:PB.from,to:PB.to,count:rows.length,total:Math.round(rows.reduce((s,r)=>s+(r.net||0),0)),at:Date.now(),by:S.mySid};
  await S.db.doc("cfg/payer_"+id).set({invoices:[...payerAcct(id).invoices,inv]},{merge:true});
  showPrint(payerBillHtml(PB.P,rows,PB.from,PB.to,PB.no));closeSheet();toast(`اتسجلت فاتورة رقم ${PB.no}`);
}
function payerOldBill(id,no){const inv=payerAcct(id).invoices.find(x=>String(x.no)===String(no));if(!inv)return;PB.from=inv.from;PB.to=inv.to;const rows=billRows();showPrint(payerBillHtml(PB.P,rows,inv.from,inv.to,inv.no))}
/* ---------- leaving before the package ends: recharge done sessions at the right tier, refund the rest ---------- */
function refundRate(k){ // did ⅔ of the package or more (4 of 6, 8 of 12) → this package's own session price; less → the biggest package of this type he reached, else the single-session price
  const pt=partsType(k.typeId),kp=partsOfName(k.name); // a 2-part package is refunded against 2-part packages and the 2-part single price
  if(k.sessions>0&&(k.used||0)>=Math.ceil(k.sessions*2/3))return{rate:Math.round((k.price||0)/k.sessions),why:`خلص ${k.used} من ${k.sessions} (⅔ الباكدج أو أكتر)، فبيتحاسب بسعر جلسة الباكدج نفسه`};
  const used=k.used||0,tiers=(S.packTypes||[]).filter(t=>t.typeId&&t.typeId===k.typeId&&t.sessions>0&&(!pt||partsOfName(t.name)===kp)).sort((a,b)=>a.sessions-b.sessions);
  const hit=tiers.filter(t=>t.sessions<=used).pop();
  if(hit)return{rate:Math.round(hit.price/hit.sessions),why:`خلص ${used} جلسة، فبيتحاسب بسعر جلسة ${hit.name} (${hit.sessions} جلسات)`};
  const single=pt?(partsPrice(k.typeId,kp)??S.single?.[k.typeId]):S.single?.[k.typeId];
  return{rate:single!=null?Math.round(single):null,why:tiers.length?`خلص ${used} جلسة، أقل من أصغر باكدج (${tiers[0].sessions} جلسات)، فبيتحاسب بسعر الجلسة المنفردة`:`بيتحاسب بسعر الجلسة المنفردة`};
}
function sheetRefund(pid,kid){
  const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===kid);if(!k)return;
  const R=refundRate(k),used=k.used||0,paid=k.paid||0;
  openSheet(`استرجاع · ${packTitle(k)}`,`<div class="note">${esc(p.name)} · ${esc(packTitle(k))} · خلص <b>${used} من ${k.sessions}</b> · دفع على الباكدج <b>${money(paid)}</b>${k.paid==null?" (مش معروف دفع كام على الباكدج ده بالظبط)":""}</div>
  <p class="sub" style="margin:0">${esc(R.why)}.${R.rate==null?` <b style="color:var(--bad)">سعر الجلسة المنفردة مش متسجل لـ ${esc(typeName(k.typeId))}: اكتبه هنا أو من الإعدادات ← أنواع الجلسات.</b>`:""}</p>
  <div class="grid2"><label class="f">سعر الجلسة في الحسبة<input id="rf_rate" inputmode="decimal" value="${R.rate??""}"></label><label class="f">عدد الجلسات اللي اتعملت<input id="rf_used" inputmode="numeric" value="${used}"></label>
  <label class="f">بيرجعله إزاي<select id="rf_method"><option value="cash">كاش (مصروفات «استرداد مبلغ»)</option><option value="instapay">InstaPay (مصروفات «استرداد مبلغ»)</option><option value="visa">فيزا (مصروفات «استرداد مبلغ»)</option><option value="xfer">انقله لحساب عيان تاني</option></select></label><label class="f">التاريخ<input type="date" id="rf_date" value="${today()}"></label></div>
  <div id="rf_xbox" hidden style="display:grid;gap:6px"><input id="rf_q" type="search" placeholder="دوّر باسم العيان اللي هياخد الفلوس"><div class="dlist" id="rf_pl" style="max-height:220px;overflow:auto"></div>
  <p class="sub" style="margin:0">الفلوس بتتنقل من حساب لحساب: مش بتتسجل مصروف ولا دخل جديد. بتتحط على أول باكدج عليه فلوس عند العيان التاني، والزيادة بتفضل رصيد ليه.</p></div>
  <div class="note" id="rf_sum"></div><div class="err" id="formErr"></div>
  <button class="btn danger" data-act="saveRefund" data-id="${pid}" data-k="${kid}">سجّل الاسترجاع وقفّل الباكدج</button>`,
  ()=>{const f=()=>{const r=num(val("rf_rate")),u=Math.round(num(val("rf_used"))),cost=r*u,back=paid-cost;
      document.getElementById("rf_sum").innerHTML=r?`${u} جلسة × ${money(r)} = <b>${money(cost)}</b> · دفع ${money(paid)} · ${back>0?`يرجعله <b style="color:var(--ok)">${money(back)}</b>`:back<0?`عليه كمان <b style="color:var(--bad)">${money(-back)}</b>`:"خالص، مفيش استرجاع"}`:"اكتب سعر الجلسة."};
    ["rf_rate","rf_used"].forEach(i=>document.getElementById(i).addEventListener("input",f));f();
    const xb=document.getElementById("rf_xbox"),q=document.getElementById("rf_q"),pl=document.getElementById("rf_pl");
    const draw=()=>{const n=qn(q.value).trim();pl.innerHTML=n?Object.values(S.patients).filter(x=>x.id!==pid&&x.name&&qn(x.name).includes(n)).slice(0,20).map(x=>`<label class="drow"><input type="radio" name="rf_to" value="${x.id}" style="width:auto"><span class="grow"><b>${esc(x.name)}</b><small>${(x.charged||0)-(x.paid||0)>0?"عليه "+money((x.charged||0)-(x.paid||0)):"مفيش عليه"}</small></span></label>`).join("")||`<p class="sub">مفيش عيان بالاسم ده</p>`:""};
    document.getElementById("rf_method").addEventListener("change",e=>{xb.hidden=e.target.value!=="xfer";if(!xb.hidden)q.focus()});q.addEventListener("input",draw)});
}
async function saveRefund(pid,kid){
  const p=S.patients[pid],k=(p.packs||[]).find(x=>x.id===kid);if(!k)return;if(lockBlock(val("rf_date")||today()))return;
  const rate=num(val("rf_rate")),used=Math.round(num(val("rf_used")));if(!rate)return setErr("اكتب سعر الجلسة");if(used<0||used>k.sessions)return setErr("عدد الجلسات مش مظبوط");
  const cost=Math.round(rate*used),paid=k.paid||0,back=Math.round(paid-cost),date=val("rf_date")||today();
  const xf=val("rf_method")==="xfer",toId=xf?(document.querySelector('input[name="rf_to"]:checked')||{}).value:null,to=toId?S.patients[toId]:null;
  if(xf&&!to)return setErr("اختار العيان اللي الفلوس هتتنقله");if(xf&&back<=0)return setErr("مفيش فلوس ترجع عشان تتنقل");
  const b=S.db.batch();
  if(xf){ // money moves between two accounts: no expense, no new income
    const tk=(to.packs||[]).find(x=>!x.refund&&x.paid!=null&&(x.price||0)-(x.paid||0)>0);const onPack=tk?Math.min(back,(tk.price||0)-(tk.paid||0)):0;
    b.set(S.db.collection("payments").doc(),{kind:"xfer",method:"xfer",patientId:to.id,patientName:to.name,amount:back,date,packId:tk?.id||null,fromPatientId:pid,fromName:p.name,note:`منقول من حساب ${p.name} (${packTitle(k)})`,by:S.mySid,createdAt:Date.now()});
    const tp={paid:inc(back)};if(tk)tp.packs=to.packs.map(x=>x.id===tk.id?{...x,paid:(x.paid||0)+onPack}:x);b.update(S.db.doc("patients/"+to.id),tp)}
  else if(back>0)b.set(S.db.collection("exp").doc(),{category:"استرداد مبلغ",amount:back,date,note:`${p.name} · ${packTitle(k)}: ${used} جلسة × ${rate} · ${METHODS[val("rf_method")]||""}`,patientId:pid,packId:kid,refund:true,notDrawer:val("rf_method")==="visa",ext:packExtOf(pid,kid)||null,createdAt:Date.now(),by:S.mySid}); // the money handed back: the clinic's expense, or out of the outside doctor's vault
  const packs=p.packs.map(x=>x.id===kid?{...x,sessions:used,used,price:cost,paid:paid-Math.max(0,back),refund:{at:Date.now(),date,by:S.mySid,origSessions:k.sessions,origPrice:k.price,rate,cost,back,...(xf?{to:to.id,toName:to.name}:{})}}:x);
  b.update(S.db.doc("patients/"+pid),{packs,charged:inc(cost-(k.price||0)),paid:inc(-Math.max(0,back))});
  await b.commit();if(xf)audit("money","نقل فلوس من حساب عيان لعيان",{target:to.name,date,info:`${money(back)} من ${p.name} (${packTitle(k)})`});
  audit("money","استرجاع وقفل باكدج",{target:p.name,info:`${packTitle(k)} · خلص ${used} من ${k.sessions} · ${xf?`${money(back)} اتنقلوا لحساب ${to.name}`:back>0?`رجعله ${money(back)}`:back<0?`عليه ${money(-back)}`:"خالص"}`});toast(back>0?`اتسجل: يرجعله ${money(back)}`:back<0?`الباكدج اتقفل، وعليه ${money(-back)}`:"الباكدج اتقفل");setTimeout(()=>sheetPatient(pid),250);
}
async function refundToPatient(p,k,rate,used,date,to){const cost=Math.round(rate*used),paid=k.paid||0,back=Math.round(paid-cost);if(back<=0)return setErr("مفيش فلوس فاضلة تتنقل");
  const b=S.db.batch(),tk=(to.packs||[]).find(x=>!x.refund&&x.paid!=null&&(x.price||0)-(x.paid||0)>0),onPack=tk?Math.min(back,(tk.price||0)-(tk.paid||0)):0;
  b.set(S.db.collection("payments").doc(),{kind:"xfer",method:"xfer",patientId:to.id,patientName:to.name,amount:back,date,packId:tk?.id||null,fromPatientId:p.id,fromName:p.name,note:`منقول من حساب ${p.name} (${packTitle(k)})`,by:S.mySid,createdAt:Date.now()});
  const tp={paid:inc(back)};if(tk)tp.packs=to.packs.map(x=>x.id===tk.id?{...x,paid:(x.paid||0)+onPack}:x);b.update(S.db.doc("patients/"+to.id),tp);
  b.update(S.db.doc("patients/"+p.id),{packs:p.packs.map(x=>x.id===k.id?{...x,sessions:used,used,price:cost,paid:paid-back,refund:{at:Date.now(),date,by:S.mySid,origSessions:k.sessions,origPrice:k.price,rate,cost,back,to:to.id,toName:to.name}}:x),charged:inc(cost-(k.price||0)),paid:inc(-back)});
  await b.commit();audit("money","نقل فلوس من حساب عيان لعيان",{target:to.name,date,info:`${money(back)} من ${p.name} (${packTitle(k)}: ${used} جلسة × ${rate})`});
  toast(`اتنقل ${money(back)} لحساب ${to.name}`);setTimeout(()=>sheetPatient(p.id),250);return true}
/* undo «انقل الباقي لعيان تاني» while the other patient hasn't used any of it */
async function packMoveUndo(pid,kid){const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===kid),m=k?.moved;if(!m)return;const to=S.patients[m.to];
  const tk=(to?.packs||[]).find(x=>x.from?.packId===kid&&x.from?.pid===pid);if(tk&&(tk.used||0)>0)return toast(`${to.name} عمل ${tk.used} جلسة من الباكدج ده، مينفعش يترجع`);
  let pays=[];try{pays=(await getFast(S.db.collection("payments").where("packId","==",tk?.id||"-"))).docs.map(rowOf).filter(x=>x.kind==="xfer")}catch(e){}
  const b=S.db.batch();pays.forEach(x=>{b.delete(S.db.doc("payments/"+x.id));forget("payments",x.id)});
  if(to&&tk)b.update(S.db.doc("patients/"+to.id),{packs:to.packs.filter(x=>x.id!==tk.id),charged:inc(-(tk.price||0)),paid:inc(-(tk.paid||0))});
  const {moved,...rest}=k;b.update(S.db.doc("patients/"+pid),{packs:p.packs.map(x=>x.id===kid?{...rest,sessions:m.origSessions,price:m.origPrice,paid:(k.paid||0)+(m.paid||0),xferOut:Math.max(0,(k.xferOut||0)-(m.paid||0))}:x),charged:inc(m.price||0),paid:inc(m.paid||0)});
  await b.commit();audit("money","رجّع نقل باكدج",{target:p.name,info:`${m.sessions} جلسة (${money(m.price)}) رجعت من ${m.toName}`,del:true});toast("النقل اترجع");setTimeout(()=>sheetPatient(pid),250)}
/* someone paid a package and another person (a relative / friend) finishes it: the sessions left and the money for them move to the other patient's file. No income, no expense */
let PM=null;
function sheetPackMove(pid,kid){const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===kid);if(!k)return;
  const per=(k.price||0)/(k.sessions||1),used=k.used||0,left=k.sessions-used,paidLeft=Math.max(0,Math.min(left*per,(k.paid||0)-used*per));PM={pid,kid,per,left,paidLeft};
  const rr=refundRate(k);
  openSheet(`انقل باقي الباكدج · ${packTitle(k)}`,`<div class="seg"><label><input type="radio" name="pm_mode" value="pack" checked> الجلسات الباقية: باكدج عند العيان التاني</label><label><input type="radio" name="pm_mode" value="pay"> الفلوس الباقية: دفعة على حساب العيان التاني</label></div>
  <div id="pm_paybox" hidden><label class="f">الـ ${used} جلسة اللي ${esc(p.name)} عملها تتحسب بكام الجلسة<input id="pm_rate" inputmode="decimal" value="${rr.rate||Math.round(per)}"></label><p class="sub" style="margin:0">${esc(rr.why||"")}</p><div class="note" id="pm_paysum"></div></div>
  <div class="note" id="pm_packsum">${esc(p.name)} خلص ${used} من ${k.sessions} · سعر الجلسة في الباكدج ${money(Math.round(per))}<br>بيتنقل <b>${left} جلسة</b> بقيمة ${money(Math.round(left*per))} · منهم مدفوع <b>${money(Math.round(paidLeft))}</b>${left*per-paidLeft>0?` · والباقي (${money(Math.round(left*per-paidLeft))}) يبقى على العيان الجديد`:""}</div>
  <input id="pm_q" type="search" placeholder="دوّر باسم العيان اللي هيكمّل"><div class="dlist" id="pm_pl" style="max-height:220px;overflow:auto"></div>
  <label class="f">التاريخ<input type="date" id="pm_date" value="${today()}"></label>
  <p class="sub" style="margin:0">مش بيتسجل دخل ولا مصروف في الحالتين.</p>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="packMoveGo" data-confirm>انقل</button>`,
  root=>{const sum=()=>{const pay=radio("pm_mode")==="pay";root.querySelector("#pm_paybox").hidden=!pay;root.querySelector("#pm_packsum").hidden=pay;if(pay){const r=num(val("pm_rate")),cost=Math.round(r*used),back=Math.round((k.paid||0)-cost);root.querySelector("#pm_paysum").innerHTML=`${used} جلسة × ${money(r)} = ${money(cost)} · دفع ${money(k.paid||0)} · <b>${back>0?"يتنقل "+money(back):"مفيش فلوس تتنقل"}</b> كدفعة على أول باكدج عليه فلوس عند العيان التاني`}};
    root.querySelectorAll('input[name="pm_mode"]').forEach(x=>x.addEventListener("change",sum));root.querySelector("#pm_rate").addEventListener("input",sum);sum();
    const q=root.querySelector("#pm_q"),pl=root.querySelector("#pm_pl");q.addEventListener("input",()=>{const n=qn(q.value).trim();pl.innerHTML=n?Object.values(S.patients).filter(x=>x.id!==pid&&x.name&&qn(x.name).includes(n)).slice(0,20).map(x=>`<label class="drow"><input type="radio" name="pm_to" value="${x.id}" style="width:auto"><span class="grow"><b>${esc(x.name)}</b></span></label>`).join("")||`<p class="sub">مفيش عيان بالاسم ده</p>`:""})})}
async function packMoveGo(){const P=PM;if(!P)return;const p=S.patients[P.pid],k=(p.packs||[]).find(x=>x.id===P.kid),toId=(document.querySelector('input[name="pm_to"]:checked')||{}).value,to=S.patients[toId];
  if(!to)return setErr("اختار العيان اللي هيكمّل");const date=val("pm_date")||today();if(lockBlock(date))return;
  if(radio("pm_mode")==="pay"){const r=num(val("pm_rate"));if(!r)return setErr("اكتب سعر الجلسة");return refundToPatient(p,k,r,k.used||0,date,to)}
  const used=k.used||0,keepPrice=Math.round(used*P.per),movePrice=Math.round((k.price||0)-keepPrice),movePaid=Math.round(P.paidLeft),nid=randId();
  const b=S.db.batch();
  b.update(S.db.doc("patients/"+p.id),{packs:p.packs.map(x=>x.id===k.id?{...x,sessions:used,price:keepPrice,paid:(x.paid||0)-movePaid,xferOut:(x.xferOut||0)+movePaid,moved:{to:to.id,toName:to.name,date,sessions:P.left,price:movePrice,paid:movePaid,origSessions:k.sessions,origPrice:k.price}}:x),charged:inc(-movePrice),paid:inc(-movePaid)});
  const nk={id:nid,name:k.name,typeId:k.typeId||null,typeName:k.typeName||"",sessions:P.left,used:0,price:movePrice,listPrice:movePrice,paid:movePaid,date,by:S.mySid,ext:k.ext??"",from:{pid:p.id,name:p.name,packId:k.id}};
  b.update(S.db.doc("patients/"+to.id),{packs:[...(to.packs||[]),nk],charged:inc(movePrice),paid:inc(movePaid)});
  if(movePaid>0)b.set(S.db.collection("payments").doc(),{kind:"xfer",method:"xfer",patientId:to.id,patientName:to.name,amount:movePaid,date,packId:nid,fromPatientId:p.id,fromName:p.name,note:`باقي ${packTitle(k)} من ${p.name}`,by:S.mySid,createdAt:Date.now()});
  await b.commit();audit("money","نقل باقي باكدج لعيان تاني",{target:p.name,date,info:`${P.left} جلسة من ${packTitle(k)} ← ${to.name} · قيمتها ${money(movePrice)} · مدفوع منها ${money(movePaid)}`});toast(`اتنقل لـ ${to.name}`);setTimeout(()=>sheetPatient(p.id),250)}
/* ---------- audit log: who changed what, owner-only; nobody can edit or delete it (Firestore rules) ---------- */
const AUDIT_KINDS={money:"فلوس",exp:"مصروفات",session:"جلسات",att:"حضور",settings:"إعدادات"};
function audit(kind,act,o={}){
  try{
    const rec={kind,act,who:S.mySid,whoName:staffName(S.mySid),whoRole:S.role,target:o.target||"",info:o.info||"",before:o.before==null?"":String(o.before),after:o.after==null?"":String(o.after),date:o.date||"",del:!!o.del,t:Date.now(),at:TSV()};
    const old=!!(o.date&&dnum(today())-dnum(o.date)>3),sens=(o.del&&(kind==="money"||kind==="exp"))||(o.discount||0)>200||old;rec.alert=sens;
    S.db.collection("audit").doc().set(rec).catch(()=>{});
    if(!sens&&S.role!=="owner"&&S.notify?.all!==false)pushTo(["owner"],`${rec.whoName}: ${act}`,[rec.target,rec.info].filter(Boolean).join(" · ").slice(0,200),"#tab=audit","");
    if(sens&&S.role!=="owner")alertOwner(`${rec.whoName}: ${act}`,[rec.target,rec.info,rec.before||rec.after?`${rec.before||"—"} ← ${rec.after||"—"}`:"",old?`(حاجة بتاريخ ${dmy(o.date)})`:""].filter(Boolean).join(" · "),4);
  }catch(e){console.warn("audit",e)}
}
function diffs(pairs){return pairs.filter(([,a,b])=>String(a??"")!==String(b??"")).map(([l,a,b])=>`${l}: ${a??"—"} ← ${b??"—"}`)} // [label, before, after]
function vAudit(src,docOnly){
  if(docOnly&&S.seeErr)return seeErrNote();if(!docOnly)ensureAuditOld();
  const all=Object.values((docOnly?src:S.audit)||{}).sort((a,b)=>(b.t||0)-(a.t||0));const who=S.ui.auWho||"",kind=S.ui.auKind||"";
  const list=all.filter(x=>(!who||x.who===who)&&(!kind||x.kind===kind));
  const people=[...new Map(all.map(x=>[x.who,x.whoName||staffName(x.who)])).entries()];
  let day="",html="";
  for(const x of list.slice(0,400)){const d=new Date(x.t);const k=d.toISOString().slice(0,10);
    if(k!==day){day=k;html+=`<h3 style="font-size:14px;margin:12px 0 4px">${esc(dayLabel(dstr(Math.floor((x.t-d.getTimezoneOffset()*60000)/864e5))))}</h3>`}
    html+=`<div class="row stack" style="cursor:default;${x.alert?"border-inline-start:3px solid var(--bad)":""}"><span class="t"><b>${esc(x.whoName||staffName(x.who))}</b> · ${esc(x.act)} <span class="chip c-mute">${AUDIT_KINDS[x.kind]||""}</span>${x.del?` <span class="chip c-bad">مسح</span>`:""}</span>
    <span class="end sub">${d.toLocaleTimeString("ar-EG-u-nu-latn",{hour:"numeric",minute:"2-digit"})}</span>
    <span class="m">${[x.target,x.info,x.date?`بتاريخ ${dmy(x.date)}`:""].filter(Boolean).map(esc).join(" · ")}${x.before||x.after?`<br>كان <bdi style="color:var(--bad)">${esc(x.before||"—")}</bdi> ← بقى <bdi style="color:var(--ok)">${esc(x.after||"—")}</bdi>`:""}</span><span></span></div>`}
  return `<p class="sub" style="margin:0">${docOnly?"أي تعديل أو مسح عمله أي دكتور بيتسجل هنا لوحده، ومحدش يقدر يمسحه. آخر 90 يوم.":"كل مسح أو تعديل في الفلوس والحضور والجلسات والإعدادات بيتسجل هنا لوحده، ومحدش يقدر يمسحه. اللي بخط أحمر على الجنب وصلك عليه إشعار. آخر 90 يوم."}</p>
  <div class="bar"><select id="auWho" style="width:auto"><option value="">كل الناس</option>${people.map(([k,n])=>`<option value="${k}" ${who===k?"selected":""}>${esc(n)}</option>`).join("")}</select>
  <select id="auKind" style="width:auto"><option value="">كل الأنواع</option>${Object.entries(AUDIT_KINDS).map(([k,l])=>`<option value="${k}" ${kind===k?"selected":""}>${l}</option>`).join("")}</select><span class="sub grow">${list.length} تعديل</span></div>
  ${list.length?`<div class="list">${html}</div>`:`<div class="empty"><b>مفيش تعديلات لسه</b>أي مسح أو تعديل هيظهر هنا.</div>`}`;
}
/* ---------- temporary: import attendance from before the system (pasted lines), owner only ---------- */
const IMPORT_UNTIL="2026-11-30";
function importOn(){return S.role==="owner"&&today()<=IMPORT_UNTIL&&!S.config?.importHidden}
function parseTime(t){ // times are written 1–12 and always mean afternoon/evening: 1–11 → 13:00–23:59, 12 → midnight (kept as 23:59, same day)
  t=nd(t||"").trim();if(!t)return "";
  const m=t.match(/(\d{1,2})(?:[:.٫](\d{1,2}))?/);if(!m)return null;let h=+m[1],mi=+(m[2]||0);if(h>23||mi>59)return null;
  if(h===12||h===0)return "23:59";if(h>=1&&h<=11)h+=12;return `${String(h).padStart(2,"0")}:${String(mi).padStart(2,"0")}`}
function parseDate(t){t=nd(t||"").trim();let m=t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);if(m)return `${m[1]}-${m[2].padStart(2,"0")}-${m[3].padStart(2,"0")}`;
  m=t.match(/^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?$/);if(!m)return null;const y=m[3]?(m[3].length===2?"20"+m[3]:m[3]):today().slice(0,4);
  return `${y}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`}
function staffByName(n){const q=normName(n).replace(/^د\.?\s*/,"");if(!q)return null;const st=Object.values(S.staff).filter(s=>!s.deleted&&!s.me);
  return st.find(s=>normName(s.name).replace(/^د\.?\s*/,"")===q)||st.find(s=>normName(s.name).includes(q))||null}
function parseImport(text){ // each line: day, name, in, out  (comma, tab, dash or several spaces between)
  return (text||"").split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(line=>{
    const parts=nd(line).split(/\s*[,،\t|]\s*|\s{2,}/).filter(Boolean);
    const [d,n,i,o]=parts;const date=parseDate(d),s=staffByName(n);
    if(/غياب|غاب|اجاز|إجاز|إذن|اذن/.test(i||"")){const leave=/خصم/.test(i)?"deduct":/إذن|اذن|اجاز|إجاز/.test(i)?"paid":"none"; // "غياب بخصم" / "إذن" / "غياب"
      return{line,date,sid:s?.id,name:s?.name,tin:"",tout:"",leave,err:!date?"التاريخ مش مفهوم":!s?"الاسم مش موجود في الفريق":"",exists:false}}
    const tin=parseTime(i),tout=parseTime(o);
    const err=!date?"التاريخ مش مفهوم":!s?"الاسم مش موجود في الفريق":tin===null||tout===null?"الساعة مش مفهومة":!tin&&!tout?"مفيش حضور ولا انصراف":tin&&tout&&mins(tout)<=mins(tin)?"الانصراف قبل الحضور":"";
    return{line,date,sid:s?.id,name:s?.name,tin,tout,err,exists:!!(date&&s&&S.att[`${date}_${s.id}`])}})}
function importPanel(){
  if(!importOn())return "";
  return `<div class="panel"><div class="sec-title"><h2>استيراد حضور قبل السيستم (مؤقت)</h2><button class="btn sm" data-act="hideImport" data-confirm>اخفيها</button></div>
  <p class="sub" style="margin:0">الزق هنا الكلام اللي Claude بعتهولك. كل سطر: اليوم، الاسم، الحضور، الانصراف. مثلاً: <span dir="ltr">5/10, سلمى, 3:00, 10:15</span>. الخانة دي بتختفي لوحدها بعد ${dmy(IMPORT_UNTIL)}.</p>
  <textarea id="imp_text" style="min-height:140px;direction:rtl" placeholder="5/10, سلمى, 3:00, 10:15"></textarea>
  <div class="seg"><label><input type="checkbox" id="imp_over"> لو اليوم ده متسجل قبل كده، استبدله</label></div>
  <div id="imp_prev"></div><div class="err" id="impErr"></div>
  <button class="btn primary" data-act="doImport">استيراد</button></div>`}
function drawImportPreview(){
  const el=document.getElementById("imp_prev");if(!el)return;const rows=parseImport(val("imp_text"));if(!rows.length){el.innerHTML="";return}
  const ok=rows.filter(r=>!r.err).length,bad=rows.length-ok,ex=rows.filter(r=>!r.err&&r.exists).length; // ok counts attendance days and absences
  el.innerHTML=`<div class="note">${ok} يوم جاهز${bad?` · <b style="color:var(--bad)">${bad} سطر فيه مشكلة</b>`:""}${ex?` · ${ex} متسجل قبل كده`:""}</div>
  <div class="tblwrap"><table><thead><tr><th>اليوم</th><th>الاسم</th><th>حضور</th><th>انصراف</th><th></th></tr></thead><tbody>${rows.map(r=>`<tr><td>${r.date?esc(dmy(r.date)):"—"}</td><td>${esc(r.name||"—")}</td><td>${r.leave?`<span class="chip c-warn">${r.leave==="deduct"?"غياب بخصم":r.leave==="paid"?"إذن من غير خصم":"غياب"}</span>`:esc(r.tin||"—")}</td><td>${r.leave?"":esc(r.tout||"—")}</td><td style="white-space:normal">${r.err?`<span class="chip c-bad">${esc(r.err)}</span><div class="sub">${esc(r.line)}</div>`:r.exists?`<span class="chip c-warn">متسجل</span>`:`<span class="chip c-ok">تمام</span>`}</td></tr>`).join("")}</tbody></table></div>`}
async function doImport(){
  const rows=parseImport(val("imp_text")).filter(r=>!r.err),over=document.getElementById("imp_over").checked,err=document.getElementById("impErr");
  const leaves=rows.filter(r=>r.leave&&r.leave!=="none");
  if(leaves.length){const keep=(S.leaves||[]).filter(l=>!leaves.some(r=>r.sid===l.sid&&r.date===l.date));
    await S.db.doc("priv/leaves").set({list:[...keep,...leaves.map(r=>({sid:r.sid,date:r.date,type:r.leave,by:S.mySid,at:Date.now()}))]})}
  const todo=rows.filter(r=>!r.leave&&(over||!r.exists));if(!todo.length&&!leaves.length){err.textContent="مفيش أيام جديدة تتسجل";return}
  for(let i=0;i<todo.length;i+=400){const b=S.db.batch();todo.slice(i,i+400).forEach(r=>b.set(S.db.doc(`att/${r.date}_${r.sid}`),{date:r.date,staffId:r.sid,in:r.tin||"",out:r.tout||"",note:"من قبل السيستم",by:S.mySid,imported:true}));await b.commit()}
  todo.forEach(r=>{S.old.att[`${r.date}_${r.sid}`]={id:`${r.date}_${r.sid}`,date:r.date,staffId:r.sid,in:r.tin||"",out:r.tout||""}});merge();
  audit("att","استيراد حضور قبل السيستم",{info:`${todo.length} يوم${leaves.length?` و${leaves.length} غياب`:""} · ${[...new Set([...todo,...leaves].map(r=>r.name))].join("، ")}`});
  document.getElementById("imp_text").value="";drawImportPreview();err.textContent="";toast(`اتسجل ${todo.length} يوم حضور${leaves.length?` و${leaves.length} غياب`:""}`);
}
/* ---------- views: reports ---------- */
function expenseTips(m,rv,ex,pr,flags){
  const tips=[];const salBase=pr.reduce((s,x)=>s+x.sal,0),otNow=pr.reduce((s,x)=>s+x.otPay,0);
  if(rv.charged&&rv.unpaid>Math.max(500,rv.charged*0.08))tips.push(`إجمالي اللي على الحالات ${money(rv.unpaid)}. التحصيل أهم من أي توفير: ريهام تتابع مع اللي عليهم فلوس، والباكدج يتدفع جزء منه مقدم.`);
  const ads=ex.o["إعلانات وتسويق"]||0;
  const newPats=Object.values(S.patients).filter(p=>(p.examDate||"").startsWith(m));const adPats=newPats.filter(p=>AD_SOURCES.includes(p.source)).length;
  if(ads>0)tips.push(adPats?`الإعلانات جابت ${adPats} حالة جديدة بتكلفة حوالي ${money(ads/adPats)} للحالة. قارنها بمتوسط اللي الحالة بتدفعه، ووقّف المنصة اللي مش بتجيب حالات.`:`صرفت ${money(ads)} على الإعلانات ومفيش حالة جديدة متسجلة جاية من إعلان. اتأكد إن خانة «عرفت المركز منين» بتتملي، ولو فعلاً مفيش، غيّر الإعلان أو وقفه.`);
  if(salBase&&otNow>salBase*0.08)tips.push(`الأوفر تايم ${money(otNow)} الشهر ده. وزّع المواعيد على اليوم بدل ما الحالات تتكوم آخر النهار، أو خلي الشيفتات تبدأ متأخر شوية.`);
  flags.forEach(f=>tips.push(`بند «${f.c}» ${money(f.cur)} مقابل متوسط ${money(f.avg)}. راجع الفواتير بتاعته وشوف إيه اللي زاد.`));
  const refs=newPats.filter(p=>p.source==="ترشيح من مريض"||p.source==="ترشيح من دكتور").length;
  if(newPats.length>=5&&refs/newPats.length>=0.4)tips.push(`${Math.round(refs/newPats.length*100)}% من الحالات الجديدة جاية بترشيح. خصم بسيط للمريض اللي يرشّح حد غالباً أرخص من الإعلانات.`);
  const discTotal=discountsIn(m).reduce((s,r)=>s+(r.amount||0),0);
  if(rv.collected&&discTotal>rv.collected*0.08)tips.push(`الخصومات ${money(discTotal)} الشهر ده، يعني ${Math.round(discTotal/rv.collected*100)}% من المحصّل. راجع جدول الخصومات وأسبابها، وحدد سقف للخصم اللي يتعمل من غير ما يرجعلك.`);
  if(!tips.length)tips.push(rv.collected?"مفيش حاجة ملفتة في مصروفات الشهر ده.":"سجّل الجلسات والمصروفات الأول عشان الاقتراحات تطلع.");
  return tips;
}
/* «عدد الجلسات»: every recorded visit of the month — on a package or single — with exams apart, by day, by doctor and by type */
async function sheetSessCount(m){await ensureMonth(m).catch(()=>{});const V=Object.values(S.visits).filter(v=>(v.date||"").startsWith(m)&&!["cancelled","noshow"].includes(v.status));
  const kind=v=>isExamVisit(v)?"exam":v.packId?"pack":"single";const T={pack:0,single:0,exam:0},byDay={},byDoc={},byType={};
  for(const v of V){const k=kind(v);T[k]++;const d=(byDay[v.date]=byDay[v.date]||{pack:0,single:0,exam:0});d[k]++;
    const ds=[v.doctorId,v.doctor2Id].filter(Boolean);const share=ds.length>1?.5:1;for(const id of (ds.length?ds:["—"])){const o=(byDoc[id]=byDoc[id]||{pack:0,single:0,exam:0});o[k]+=share}
    if(k!=="exam"){const t=v.typeName||"من غير نوع";byType[t]=(byType[t]||0)+1}}
  const pend=Object.values(S.appts).filter(a=>(a.date||"").startsWith(m)&&needsRecord(a)).length,n=x=>Number.isInteger(x)?x:x.toFixed(1);
  const days=Object.keys(byDay).sort(),sess=T.pack+T.single;
  openSheet(`عدد الجلسات · ${monthLabel(m)}`,`<style>.sct td,.sct th{padding:7px 4px;text-align:center;border-bottom:1px solid var(--line);white-space:normal}.sct td:first-child,.sct th:first-child{text-align:start}.sck{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}.sck div{border:1px solid var(--line);border-radius:10px;padding:10px;text-align:center}.sck b{display:block;font-size:24px}</style>
  <div class="bar" style="justify-content:space-between"><button class="btn sm" data-act="sessCount" data-id="${prevMonth(m)}">‹ اللي قبله</button><b>${esc(monthLabel(m))}</b>${m<today().slice(0,7)?`<button class="btn sm" data-act="sessCount" data-id="${prevMonth(m,-1)}">اللي بعده ›</button>`:"<span></span>"}</div>
  <div class="sck"><div style="grid-column:1/-1"><span class="sub">إجمالي الجلسات (من غير الكشوفات)</span><b>${sess}</b></div><div><span class="sub">جوه باكدج</span><b>${T.pack}</b></div><div><span class="sub">منفردة</span><b>${T.single}</b></div><div style="grid-column:1/-1"><span class="sub">كشوفات (مش محسوبة جلسات)</span><b>${T.exam}</b></div></div>
  ${pend?`<div class="note" style="border-color:var(--warn)">فيه ${pend} جلسة خلصت ولسه مستنية تأكيد ريهام، ومش محسوبة هنا لحد ما تتأكد.</div>`:""}
  <h3 style="margin:12px 0 4px">كل يوم</h3><div style="overflow-x:auto"><table class="sct" style="width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums"><colgroup><col style="width:31%"><col style="width:17%"><col style="width:17%"><col style="width:17%"><col style="width:18%"></colgroup>
  <tr><th>اليوم</th><th>باكدج</th><th>منفردة</th><th>الجلسات</th><th>كشف</th></tr>
  ${days.map(ds=>{const d=byDay[ds];return `<tr><td>${esc(dayShort(ds))}</td><td>${d.pack||"—"}</td><td>${d.single||"—"}</td><td><b>${d.pack+d.single}</b></td><td>${d.exam||"—"}</td></tr>`}).join("")||`<tr><td colspan="5" class="sub">مفيش جلسات متسجلة الشهر ده.</td></tr>`}
  <tr style="font-weight:800;border-top:2px solid var(--line)"><td>الإجمالي</td><td>${T.pack}</td><td>${T.single}</td><td>${sess}</td><td>${T.exam}</td></tr></table></div>
  <h3 style="margin:12px 0 4px">كل دكتور</h3><div class="list">${Object.entries(byDoc).sort((a,b)=>(b[1].pack+b[1].single)-(a[1].pack+a[1].single)).map(([id,o])=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">${esc(id==="—"?"من غير دكتور":staffName(id)||extById(id)?.name||id)}</span><span class="end"><b>${n(o.pack+o.single)}</b> جلسة</span><span class="m" style="grid-column:1/-1">باكدج ${n(o.pack)} · منفردة ${n(o.single)}${o.exam?` · كشف ${n(o.exam)}`:""}</span></div>`).join("")}</div>
  <p class="sub" style="margin:4px 0 0">الجلسة اللي اشتغل فيها دكتورين بتتحسب نص لكل واحد.</p>
  ${Object.keys(byType).length?`<h3 style="margin:12px 0 4px">نوع الجلسة</h3><div class="list">${Object.entries(byType).sort((a,b)=>b[1]-a[1]).map(([t,c])=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">${esc(t)}</span><span class="end"><b>${c}</b></span></div>`).join("")}</div>`:""}`)}
/* «أداء الدكاترة» (owner only): sessions, patients, comments written, progress scored, how many patients are improving, session length, waiting, no-shows */
function docPerf(m){const V=Object.values(S.visits).filter(v=>(v.date||"").startsWith(m)&&!["cancelled","noshow"].includes(v.status)),O={};
  const g=id=>O[id]=O[id]||{id,sess:0,exams:0,pats:{},appts:0,noted:0,scored:0,dur:[],wait:[],noshow:0,booked:0,miss:[]};
  for(const v of V){const ds=[v.doctorId,v.doctor2Id].filter(Boolean),sh=ds.length>1?.5:1,ex=isExamVisit(v);
    for(const id of ds){const o=g(id);if(ex)o.exams+=sh;else o.sess+=sh;if(v.patientId)o.pats[v.patientId]=(o.pats[v.patientId]||0)+sh}}
  for(const a of Object.values(S.appts)){if(!(a.date||"").startsWith(m)||!shownAppt(a))continue;const ds=apptDocs(a).filter(isDoc);if(!ds.length)continue;
    const came=cameAppt(a)&&a.status!=="cancelled",tr=(TRKC[a.patientId]?.track||[]).find(x=>x.aid===a.id);
    for(const id of ds){const o=g(id);if(a.status!=="cancelled")o.booked++;if(a.status==="noshow")o.noshow++;if(!came)continue;
      o.appts++;if((a.docNote||"").trim()||(tr&&(tr.text||"").trim()))o.noted++;else if(a.date<today()||a.status==="done")o.miss.push(a);if(tr)o.scored++;
      const s=mins(a.start),e=mins(a.end),r=mins(a.arrived);if(s!=null&&e!=null&&e>s&&e-s<300)o.dur.push(e-s);if(s!=null&&r!=null&&s>=r&&s-r<240)o.wait.push(s-r)}}
  /* each patient counts for the doctor who saw him most this month */
  const owner={};Object.values(O).forEach(o=>Object.entries(o.pats).forEach(([p,n])=>{if(!owner[p]||n>owner[p].n)owner[p]={id:o.id,n}}));
  Object.values(O).forEach(o=>{o.good=[];o.bad=[];o.mid=0;o.drop=[];
    Object.keys(o.pats).filter(p=>owner[p]?.id===o.id).forEach(p=>{const T=TRKC[p]?.track||[],t=trendOf(T);if(t?.k==="good")o.good.push(p);else if(t?.k==="bad")o.bad.push(p);else if(t)o.mid++;
      const P=T.filter(x=>x.pain!=null&&!x.exam).sort((a,b)=>(a.date+(a.at||0)).localeCompare(b.date+(b.at||0)));if(P.length>1)o.drop.push(P[0].pain-P[P.length-1].pain)})});
  return Object.values(O).filter(o=>o.sess||o.exams||o.appts).sort((a,b)=>b.sess-a.sess)}
async function sheetDocPerf(m){if(S.role!=="owner")return;openSheet("أداء الدكاترة",`<div class="empty"><b>بيجمّع الأرقام…</b></div>`);
  await Promise.all([ensureMonth(m),ensureMonth(prevMonth(m))]).catch(()=>{});
  const pids=[...new Set([...Object.values(S.visits),...Object.values(S.appts)].filter(x=>(x.date||"").startsWith(m)&&x.patientId).map(x=>x.patientId))];
  await trkLoad(pids).catch(()=>{});
  const L=docPerf(m),P=Object.fromEntries(docPerf(prevMonth(m)).map(o=>[o.id,o])),avg=a=>a.length?Math.round(a.reduce((x,y)=>x+y,0)/a.length):null,n=x=>Number.isInteger(x)?x:x.toFixed(1);
  const pct=(a,b)=>b?Math.round(a*100/b):null,nm=p=>S.patients[p]?.name||"—";
  const card=o=>{const pv=P[o.id],cr=pct(o.noted,o.appts),sr=pct(o.scored,o.appts),pc=Object.keys(o.pats).length,dd=avg(o.drop),dur=avg(o.dur),wt=avg(o.wait),ns=pct(o.noshow,o.booked),rated=o.good.length+o.bad.length+o.mid;
    const diff=pv?o.sess-pv.sess:null,col=(v,g,b)=>v==null?"":v>=g?"color:var(--ok)":v<b?"color:var(--bad)":"color:var(--warn)";
    return `<div class="card" style="padding:12px;margin-bottom:10px"><div class="bar" style="justify-content:space-between"><b style="font-size:17px">${esc(staffName(o.id))}</b><span class="sub">${pv?`الشهر اللي فات ${n(pv.sess)} جلسة${diff?` (${diff>0?"+":""}${n(diff)})`:""}`:""}</span></div>
    <div class="dpg"><div><span class="sub">جلسات</span><b>${n(o.sess)}</b></div><div><span class="sub">كشوفات</span><b>${n(o.exams)}</b></div><div><span class="sub">عيانين</span><b>${pc}</b></div>
     <div><span class="sub">كتب كومنت</span><b style="${col(cr,90,70)}">${cr!=null?cr+"%":"—"}</b></div><div><span class="sub">سجّل القياس</span><b style="${col(sr,90,70)}">${sr!=null?sr+"%":"—"}</b></div><div><span class="sub">بيتحسنوا</span><b>${rated?`${o.good.length} من ${rated}`:"—"}</b></div>
     <div><span class="sub">متوسط الجلسة</span><b>${dur!=null?hm(dur):"—"}</b></div><div><span class="sub">انتظار العيان</span><b style="${wt==null?"":wt<=10?"color:var(--ok)":"color:var(--warn)"}">${wt!=null?hm(wt):"—"}</b></div><div><span class="sub">محضرش</span><b>${ns!=null?`${o.noshow} (${ns}%)`:"—"}</b></div></div>
    ${dd!=null?`<p class="sub" style="margin:6px 0 0">${dd>0?`الوجع نزل في المتوسط <b>${dd}</b> درجة`:dd<0?`<b style="color:var(--bad)">الوجع زاد ${-dd} درجة</b> في المتوسط`:"الوجع ثابت في المتوسط"} عند عيانينه (${o.drop.length} عيان اتقاسوا أكتر من مرة)</p>`:""}
    ${o.bad.length?`<div class="note" style="border-color:var(--bad);margin-top:6px">⚠️ مش بيتحسنوا: ${o.bad.map(p=>`<button class="chip c-bad" data-act="patFile" data-id="${p}" data-name="${esc(nm(p))}" style="border:0;cursor:pointer">${esc(nm(p))} ›</button>`).join(" ")}</div>`:""}
    ${o.miss.length?`<details style="margin-top:6px"><summary class="sub" style="cursor:pointer;color:var(--bad)">${o.miss.length} جلسة من غير كومنت</summary><div class="list">${o.miss.sort((a,b)=>b.date.localeCompare(a.date)).map(a=>`<div class="row" style="cursor:default;grid-template-columns:1fr"><span class="t">${esc(dayShort(a.date))} · ${esc(a.patientName||nm(a.patientId))}</span></div>`).join("")}</div></details>`:""}</div>`};
  openSheet(`أداء الدكاترة · ${monthLabel(m)}`,`<style>.dpg{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:8px}.dpg div{border:1px solid var(--line);border-radius:10px;padding:8px 4px;text-align:center}.dpg b{display:block;font-size:19px;font-variant-numeric:tabular-nums}</style>
  <div class="bar" style="justify-content:space-between"><button class="btn sm" data-act="docPerf" data-id="${prevMonth(m)}">‹ اللي قبله</button><b>${esc(monthLabel(m))}</b>${m<today().slice(0,7)?`<button class="btn sm" data-act="docPerf" data-id="${prevMonth(m,-1)}">اللي بعده ›</button>`:"<span></span>"}</div>
  ${L.map(card).join("")||`<p class="sub">مفيش جلسات الشهر ده.</p>`}
  <p class="sub">الجلسات من اللي ريهام أكدته (الجلسة المشتركة بنص). «كتب كومنت» و«سجّل القياس» من الجلسات اللي العيان حضرها. «بيتحسنوا» بيتحسب للدكتور اللي شاف العيان أكتر الشهر ده، ومحتاج 3 قياسات على الأقل.</p>`)}
/* «تحليل المصروفات»: every item this month against its last-3-months average, share of income, 6-month trend, and what to do */
function expMonth(m){const rv=revenue(m),ex=expByCat(m),pr=payroll(m),sal=pr.reduce((s,x)=>s+x.total,0),inst=instOf(m).reduce((t,x)=>t+num(x.p.monthly),0);
  const tot=Math.round(sal+ex.t);return{m,rv,ex,pr,sal:Math.round(sal),inst:Math.round(inst),tot,inc:Math.round(rv.collected),net:Math.round(rv.collected-tot)}}
async function sheetExpAnalysis(m){openSheet("تحليل المصروفات",`<div class="empty"><b>بيحمّل الشهور اللي فاتت…</b></div>`);
  const months=[5,4,3,2,1,0].map(n=>prevMonth(m,n));try{await Promise.all(months.map(x=>ensureMonth(x)))}catch(e){}
  const H0=months.map(expMonth),cur=H0[H0.length-1],real=x=>x.inc>0||x.ex.t>0; /* months before the system started have no records: leave them out */
  const H=H0.filter((x,i)=>i===H0.length-1||real(x)),prev=H0.slice(2,5).filter(real),n=v=>Math.round(v||0).toLocaleString("en-US");
  const isCur=m===today().slice(0,7),dIn=+today().slice(8),dM=new Date(+m.slice(0,4),+m.slice(5,7),0).getDate();
  /* items: salaries, rent, each expense category */
  const items={"المرتبات والأوفر تايم والنسب":[cur.sal,prev.map(x=>x.sal)],"الإيجار":[cur.ex.rent,prev.map(x=>x.ex.rent)]};
  const cats=new Set([...Object.keys(cur.ex.o),...prev.flatMap(x=>Object.keys(x.ex.o))]);for(const c of cats){if(/إيجار|ايجار/.test(c))continue;items[c]=[cur.ex.o[c]||0,prev.map(x=>x.ex.o[c]||0)]}
  const rows=Object.entries(items).map(([k,[c,L]])=>{const avg=L.length?L.reduce((a,b)=>a+b,0)/L.length:0,ch=avg?Math.round((c-avg)/avg*100):null,share=cur.inc?Math.round(c*100/cur.inc):null;
    const flag=avg&&c>avg*1.25&&c-avg>=300;return{k,c,avg,ch,share,flag}}).filter(r=>r.c||r.avg).sort((a,b)=>b.c-a.c);
  const ratio=cur.inc?Math.round(cur.tot*100/cur.inc):null,avgRatio=prev.filter(x=>x.inc).length?Math.round(prev.filter(x=>x.inc).reduce((a,x)=>a+x.tot*100/x.inc,0)/prev.filter(x=>x.inc).length):null;
  const vc=ratio==null?"c-mute":ratio<=50?"c-ok":ratio<=70?"c-warn":"c-bad",vt=ratio==null?"مفيش دخل متسجل":ratio<=50?"المصروفات تمام":ratio<=70?"محتاجة متابعة":"المصروفات عالية";
  const max=Math.max(1,...H.map(x=>Math.max(x.inc,x.tot)));const W=320,Hh=150,B=22,bw=W/H.length;
  const chart=`<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;max-width:560px;height:auto;color:var(--ink,#1c2434)" role="img" aria-label="الدخل والمصروفات آخر 6 شهور">${H.map((x,i)=>{const x0=i*bw+bw*.18,w=bw*.3,hi=(Hh-B-14)*x.inc/max,he=(Hh-B-14)*x.tot/max;
    return `<rect x="${x0}" y="${Hh-B-hi}" width="${w}" height="${hi}" rx="2" fill="#2f9e5b"/><rect x="${x0+w+2}" y="${Hh-B-he}" width="${w}" height="${he}" rx="2" fill="#d64545"/><text x="${i*bw+bw/2}" y="${Hh-6}" font-size="9" text-anchor="middle" fill="currentColor" opacity=".7">${esc(monthLabel(x.m).split(" ")[0])}</text>`}).join("")}</svg>
    <p class="sub" style="margin:0"><span style="color:#2f9e5b">■</span> دخل المركز · <span style="color:#d64545">■</span> المصروفات (مرتبات + إيجار + مصروفات)</p>`;
  const flags=rows.filter(r=>r.flag&&r.k!=="المرتبات والأوفر تايم والنسب").map(r=>({c:r.k,cur:r.c,avg:r.avg}));
  const tips=expenseTips(m,cur.rv,cur.ex,cur.pr,flags);
  openSheet(`تحليل المصروفات · ${monthLabel(m)}`,`<style>.eat td,.eat th{padding:7px 4px;text-align:center;border-bottom:1px solid var(--line);white-space:normal}.eat td:first-child,.eat th:first-child{text-align:start}</style>
  <div class="bar" style="justify-content:space-between"><button class="btn sm" data-act="expAna" data-id="${prevMonth(m)}">‹ اللي قبله</button><b>${esc(monthLabel(m))}</b>${m<today().slice(0,7)?`<button class="btn sm" data-act="expAna" data-id="${prevMonth(m,-1)}">اللي بعده ›</button>`:"<span></span>"}</div>
  <div class="note" style="display:grid;gap:4px"><div style="display:flex;justify-content:space-between;align-items:center"><b>${vt}</b><span class="chip ${vc}">${ratio==null?"—":ratio+"% من الدخل"}</span></div>
   <span>الدخل ${n(cur.inc)} · المصروفات ${n(cur.tot)} · الصافي <b style="color:${cur.net<0?"var(--bad)":"var(--ok)"}">${n(cur.net)}</b>${cur.inst?` · وبعد قسط الأجهزة ${n(cur.net-cur.inst)}`:""}</span>
   ${avgRatio!=null?`<span class="sub">متوسط آخر 3 شهور: المصروفات ${avgRatio}% من الدخل.</span>`:""}${isCur?`<span class="sub">الشهر لسه ماشي (${dIn} من ${dM} يوم): المرتبات والإيجار محسوبين للشهر كله، والدخل لحد النهارده.</span>`:""}</div>
  <h3 style="margin:10px 0 4px">آخر 6 شهور</h3>${chart}
  <h3 style="margin:12px 0 4px">كل بند</h3><div style="overflow-x:auto"><table class="eat" style="width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums"><colgroup><col style="width:38%"><col style="width:21%"><col style="width:21%"><col style="width:20%"></colgroup>
  <tr><th>البند</th><th>الشهر ده</th><th>المتوسط</th><th>التغيير</th></tr>
  ${rows.map(r=>`<tr${r.flag?` style="background:rgba(214,69,69,.10)"`:""}><td style="word-break:break-word">${r.flag?"⚠️ ":""}${esc(r.k)}${r.share!=null?`<br><span class="sub">${r.share}% من الدخل</span>`:""}</td><td><b>${n(r.c)}</b></td><td>${r.avg?n(r.avg):"—"}</td><td style="color:${r.ch>10?"var(--bad)":r.ch<-10?"var(--ok)":"inherit"}">${r.ch==null?"—":r.ch===0?"زي ما هو":(r.ch>0?"زاد ":"قل ")+Math.abs(r.ch)+"%"}</td></tr>`).join("")}
  <tr style="font-weight:800;border-top:2px solid var(--line)"><td>الإجمالي${ratio!=null?`<br><span class="sub">${ratio}% من الدخل</span>`:""}</td><td>${n(cur.tot)}</td><td>${prev.length?n(prev.reduce((a,x)=>a+x.tot,0)/prev.length):"—"}</td><td></td></tr></table></div>
  <p class="sub" style="margin:0">المتوسط = متوسط آخر 3 شهور${prev.length<3?` (متاح ${prev.length} بس، لأن السيستم بدأ قريب)`:""}.</p>
  ${cur.inst?`<p class="sub">قسط الأجهزة ${n(cur.inst)} مش داخل في الجدول، بيتخصم بعد الصافي.</p>`:""}
  <h3 style="margin:12px 0 4px">تقلل منين؟</h3><ul class="tips" style="margin:0;padding-inline-start:20px;display:grid;gap:6px">${tips.map(t=>`<li>${esc(t)}</li>`).join("")}</ul>
  <p class="sub">⚠️ يعني البند زاد أكتر من 25% (و300 ج على الأقل) عن متوسط آخر 3 شهور.</p>`)}
function discountsIn(m){
  const rows=[];
  for(const v of Object.values(S.visits))if(v.discount&&(v.date||"").startsWith(m))rows.push({date:v.date,patient:v.patientName,what:`جلسة ${v.typeName||""}`,amount:v.discount,reason:v.discountReason||"—",by:v.by});
  for(const p of Object.values(S.patients))for(const k of p.packs||[]){
    if(k.saleDiscount&&(k.date||"").startsWith(m))rows.push({date:k.date,patient:p.name,what:packTitle(k),amount:k.saleDiscount,reason:k.reason||"—",by:k.by});
    for(const h of k.discHist||[])if((h.date||"").startsWith(m))rows.push({date:h.date,patient:p.name,what:packTitle(k),amount:h.amount,reason:h.reason,by:h.by})}
  for(const x of Object.values(S.payments))if(x.kind==="discount"&&(x.date||"").startsWith(m))rows.push({date:x.date,patient:x.patientName,what:"على الحساب",amount:x.amount,reason:x.reason,by:x.by});
  return rows.sort((a,b)=>(b.date||"").localeCompare(a.date||""));
}
function discountsPanel(m){
  const rows=discountsIn(m),total=rows.reduce((s,r)=>s+(r.amount||0),0);
  return `<div class="panel"><div class="sec-title"><h2>الخصومات</h2>${rows.length?`<span class="chip c-acc">${money(total)}</span>`:""}</div>
  ${rows.length?`<div class="tblwrap"><table><thead><tr><th>التاريخ</th><th>المريض</th><th>على إيه</th><th>الخصم</th><th>السبب</th><th>مين عمله</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(r.patient)}</td><td>${esc(r.what)}</td><td>${money(r.amount)}</td><td style="white-space:normal;min-width:140px">${esc(r.reason)}</td><td>${esc(r.by?staffName(r.by):"—")}</td></tr>`).join("")}</tbody></table></div>`
  :`<div class="empty"><b>مفيش خصومات الشهر ده</b>أي خصم على جلسة أو باكدج أو حساب هيظهر هنا بسببه ومين عمله.</div>`}</div>`;
}
/* owner: tap a month total to see what it's made of */
function monthStat(k,m){
  const L=(rows,foot)=>`<div class="list">${rows.filter(r=>r[1]).map(([t,v,sub])=>`<div class="row" style="cursor:default"><span class="t">${t}</span><span class="end money">${money(v)}</span>${sub?`<span class="m">${sub}</span><span></span>`:""}</div>`).join("")||`<div class="empty"><b>مفيش حاجة متسجلة</b></div>`}</div>${foot||""}`;
  const tot=(t,v,c)=>`<div class="note" style="display:flex;justify-content:space-between"><b>${t}</b><b style="${c?`color:${c}`:""}">${money(v)}</b></div>`;
  const rv=revenue(m),ex=expByCat(m),pr=payroll(m),salT=pr.reduce((s,x)=>s+x.total,0),extT=rv.extShareCenter,net=rv.collected-salT-ex.t-extT;
  if(k==="in"){const src={v:{},pk:{},py:{},pay:{}},add=(o,meth,x)=>{if(x)o[meth]=(o[meth]||0)+x};
    for(const v of Object.values(S.visits))if((v.date||"").startsWith(m)&&!visitVault(v))add(src.v,v.method||"cash",v.paid||0);
    for(const p of Object.values(S.payments))if(!noCash(p)&&(p.date||"").startsWith(m)&&!payVault(p))add(p.kind==="payer"?src.py:p.packId?src.pk:src.pay,p.method||"cash",p.amount||0);
    const sum=o=>Object.values(o).reduce((a,b)=>a+b,0),how=o=>Object.entries(o).map(([k,v])=>`${METHODS[k]||k} ${money(v)}`).join(" · ");
    return openSheet(`اتحصّل للمركز · ${monthLabel(m)}`,`<div class="stats"><div class="stat"><div class="k">كاش</div><div class="v money">${money(rv.cash)}</div></div><div class="stat"><div class="k">InstaPay</div><div class="v money">${money(rv.insta)}</div></div><div class="stat"><div class="k">فيزا</div><div class="v money">${money(rv.visa)}</div></div></div>
      <h3 style="font-size:14px;margin:6px 0 0">جه منين</h3>${L([["اتدفع في الجلسات نفسها",sum(src.v),how(src.v)],["على الباكدجات",sum(src.pk),how(src.pk)],["دفعات لوحدها (تسديد اللي عليهم)",sum(src.pay),how(src.pay)],["من الجهات (زي النادي)",sum(src.py),how(src.py)],["نصيب المركز من الدكاترة اللي بره (اتحاسبوا الشهر ده)",rv.fromExt,exts(true).map(x=>extCenter(m).by[x.id]?`${esc(x.name)} ${money(extCenter(m).by[x.id])}`:"").filter(Boolean).join(" · ")]],tot("خزنة المركز",rv.collected))}
      ${rv.adj?`<div class="note">المحسوب ${money(rv.raw)}، و<b>اتظبط على ${money(rv.collected)}</b> (تسوية ${rv.adj>0?"+":"−"}${money(Math.abs(rv.adj))}).</div>`:""}
      <div class="bar"><label class="f grow">الإجمالي الحقيقي للشهر<input id="adj_v" inputmode="decimal" value="${rv.adj?rv.collected:""}" placeholder="${Math.round(rv.raw)}"></label><button class="btn sm teal" data-act="setAdjust" data-m="${m}">اظبطه</button>${rv.adj?`<button class="btn sm" data-act="clearAdjust" data-m="${m}" data-confirm>شيل التسوية</button>`:""}</div>
      ${rv.vaultIn?`<div class="note">ودخل كمان <b>${money(rv.vaultIn)}</b> لخزنة الدكاترة اللي بره، ودول مش محسوبين هنا لحد ما يتحاسبوا.</div>`:""}
      <p class="sub" style="margin:0">المرتبات والمصروفات بيتخصموا في «صافي الشهر».</p>`)}
  if(k==="sal")return openSheet(`المرتبات · ${monthLabel(m)}`,L(pr.map(x=>[esc(x.s.name),Math.round(x.total),[`أساسي ${money(x.sal)}`,x.otPay?`أوفر تايم ${money(Math.round(x.otPay))}`:"",x.comm?`نسبة ${money(Math.round(x.comm))}`:"",x.deduction?`خصم ${money(Math.round(x.deduction))}`:""].filter(Boolean).join(" · ")]),tot("الإجمالي",Math.round(salT)))+`<p class="sub" style="margin:0">التفاصيل كاملة في جدول المرتبات تحت.</p>`);
  if(k==="payers")return openSheet("على الجهات",L(payers().map(P=>[esc(P.name),Math.max(0,payerOwed(P.id)),`الجلسة ${money(P.price)}`])));
  if(k==="vault"){const rows=exts(true).map(x=>({x,V:vaultOf(x)}));
    return openSheet("خزنة الدكاترة اللي بره",`<p class="sub" style="margin:0">فلوس المرضى اللي دفعوها للدكاترة اللي بره. بتفضل هنا لحد ما تتحاسب معاهم: ساعتها حقهم يطلعلهم ونصيب المركز يدخل خزنة المركز. والاسترجاع بيطلع من هنا.</p>
      ${rows.map(({x,V})=>`<div class="panel" style="gap:8px"><div class="sec-title"><h3 style="margin:0">${esc(x.name)}</h3><b class="money" style="color:var(--warn)">${money(V.bal)}</b></div>
        <div class="list">${V.packs.map(({p,k})=>{const per=(k.price||0)/(k.sessions||1),left=k.sessions-(k.used||0);return `<div class="row" style="cursor:default"><span class="t">${esc(p.name)} · ${esc(packTitle(k))}</span><span class="end money">${money(k.paid||0)}</span><span class="m">فاضل ${left} من ${k.sessions} جلسة${left>0?` · قيمتهم ${money(Math.round(per*left))}`:""}${k.refund?" · اتقفل باسترجاع":""}</span><span class="end sub">دفع</span></div>`}).join("")}</div>
        ${(()=>{const sg=Object.values(S.visits).filter(v=>!v.packId&&visitVault(v)===x.id&&!rowPaid(x,{v})),mn=extManual(x.id).filter(e=>!e.settled);
          return sg.length||mn.length?`<div class="list">${sg.map(v=>`<div class="row" style="cursor:default"><span class="t">${esc(v.patientName)} · ${esc(v.typeName||"")} <span class="chip c-ok">جوه السيستم</span></span><span class="end money">${money(v.paid||0)}</span><span class="m">${esc(dmy(v.date))} · جلسة منفردة لسه متحاسبتش${S.role==="owner"?` <button class="btn sm" data-act="extMarkPaid" data-id="${x.id}" data-k="${v.id}" data-confirm>اتحاسبت عليها خلاص</button>`:""}</span><span class="end sub">دفع</span></div>`).join("")}${mn.map(e=>{const c=manualCalc(e);return `<div class="row" style="cursor:default"><span class="t">${esc(e.patient)} · ${esc(manualTypeName(e))} <span class="chip c-warn">بره السيستم</span></span><span class="end money">${money(c.value)}</span><span class="m">${e.count} × ${money(e.price)} · لسه متحاسبتش</span><span></span></div>`}).join("")}</div>`:""})()}
        <p class="sub" style="margin:0">الرقم ده = اللي اتدفع (${money(V.inn+V.man)}) − اللي اتحاسب عليه خلاص (${money(V.out)})</p></div>`).join("")}
      ${tot("الإجمالي على جنب",rows.reduce((t,r)=>t+r.V.bal,0))}`)}
  if(k==="ext"){const rows=exts(true).map(x=>{const a=extRows(x.id,d=>d.startsWith(m)),me=extManual(x.id,m).filter(e=>e.settled);const sh=a.reduce((s,r)=>s+r.share,0)+me.reduce((s,e)=>s+manualCalc(e).share,0);
      const val=a.reduce((s,r)=>s+r.value,0)+me.reduce((s,e)=>s+manualCalc(e).value,0);return [esc(x.name),sh,`دخل ${money(val)} · للمركز ${money(val-sh)}`]});
    return openSheet(`حق الدكاترة من بره · ${monthLabel(m)}`,L(rows,tot("الإجمالي",extT))+`<p class="sub" style="margin:0">اللي اتصرف واللي فاضل في تاب «الدكاترة من بره».</p>`)}
  if(k==="exp")return openSheet(`المصروفات · ${monthLabel(m)}`,L(Object.entries(ex.o).filter(([c])=>!/إيجار|ايجار/.test(c)).sort((a,b)=>b[1]-a[1]).map(([c,v])=>[esc(c),v,ex.other?`${Math.round(v/ex.other*100)}% من المصروفات`:""]),tot("الإجمالي (من غير الإيجار)",ex.other)));
  if(k==="net")return openSheet(`صافي الشهر · ${monthLabel(m)}`,`<div class="list">
    <div class="row" style="cursor:default"><span class="t">خزنة المركز: دخل الشهر${rv.fromExt?` (منه ${money(rv.fromExt)} نصيب المركز من الدكاترة اللي بره)`:""}</span><span class="end money" style="color:var(--ok)">+ ${money(rv.collected)}</span></div>
    <div class="row" style="cursor:default"><span class="t">المرتبات والأوفر تايم والنسب</span><span class="end money" style="color:var(--bad)">− ${money(Math.round(salT))}</span></div>
    ${extT?`<div class="row" style="cursor:default"><span class="t">حق دكاترة من بره على جلسات فلوسها في المركز</span><span class="end money" style="color:var(--bad)">− ${money(extT)}</span></div>`:""}
    <div class="row" style="cursor:default"><span class="t">مصروفات تانية</span><span class="end money" style="color:var(--bad)">− ${money(ex.other)}</span></div>
    <div class="row" style="cursor:default"><span class="t">الإيجار${ex.rentAuto?` <span class="sub">(الشهري)</span>`:""}</span><span class="end money" style="color:var(--bad)">− ${money(ex.rent)}</span></div></div>
    ${tot("صافي الشهر",Math.round(net),net<0?"var(--bad)":"var(--ok)")}
    ${instOf(m).length?(()=>{const it=instOf(m).reduce((t,x)=>t+num(x.p.monthly),0);return `<div class="list"><div class="row" style="cursor:default"><span class="t">قسط الأجهزة الشهر ده (لوحده)</span><span class="end money" style="color:var(--bad)">− ${money(it)}</span></div></div>${tot("بعد القسط",Math.round(net-it))}`})():""}
    ${exts(true).length?(()=>{const vb=exts(true).reduce((t,x)=>t+vaultOf(x).bal,0),it=instOf(m).reduce((t,x)=>t+num(x.p.monthly),0),base=Math.round(net-it);return `<div class="list"><div class="row" style="cursor:default"><span class="t">خزنة الدكاترة اللي بره (على جنب)</span><span class="end money" style="color:var(--warn)">+ ${money(vb)}</span></div></div>${tot(`${it?"بعد القسط":"الصافي"} + خزنة الدكاترة اللي بره`,base+vb,base+vb<0?"var(--bad)":"")}<p class="sub" style="margin:0">ده بس عشان تعرف الكاش اللي في إيدك فيه كام، لكن فلوس خزنة الدكاترة اللي بره مش بتاعتك، دي حقهم لحد ما يتحاسبوا.</p>`})():""}
    ${m===today().slice(0,7)?`<div class="note" style="border-color:var(--warn)">الشهر لسه ماشي: المرتبات${ex.rentAuto?" والإيجار":""} محسوبين للشهر كله، لكن الدخل لحد النهارده بس. عشان كده الصافي ممكن يطلع بالسالب في أول الشهر، والصورة الحقيقية بتبان في آخره.</div>`:""}
    <p class="sub" style="margin:0">${exts(true).length?`حق الدكاترة اللي بره بيطلع من خزنتهم، مش من صافي المركز. `:""}${rv.unpaid?`ولسه على الحالات كلهم ${money(rv.unpaid)} مدفعوهمش، ودول مش داخلين في الحساب ده لحد ما يتدفعوا.`:""}</p>`);
}
function extPendingPanel(){ // off-system sessions not settled yet with outside doctors: kept apart from the clinic's revenue
  const es=(S.ext?.manual||[]).filter(e=>!e.settled);if(!es.length)return "";let T=0,V=0;
  const rows=es.map(e=>{const c=manualCalc(e);T+=c.share;V+=c.value;return `<div class="row stack" style="cursor:default"><span class="t">${esc(staffName(e.sid))} · ${esc(e.patient)} · ${esc(manualTypeName(e))}</span><span class="end money"><span class="sub">للمركز</span> ${money(c.value-c.share)}</span><span class="m">${e.count} × ${money(e.price)} = ${money(c.value)} · حقها ${money(c.share)} · ${e.self?"هي جابتها":"المركز جابها"}</span><span></span></div>`}).join("");
  return `<div class="panel" style="border-color:var(--warn)"><h2>لسه متصفاش مع الدكاترة من بره</h2><p class="sub" style="margin:0">جلسات بره السيستم دي بره إيراد العيادة لحد ما تتحاسب. أول ما تدوس «اتصرفلها» في تاب الدكاترة من بره، بتدخل في إيراد شهرها.</p>
  <div class="list">${rows}</div><div class="note" style="display:flex;justify-content:space-between"><b>هيدخل للمركز لما تتحاسب</b><b>${money(V-T)}</b></div></div>`}
function extProfitPanel(m){ // per outside doctor, period by period: what came in, her share, the clinic's share, settled or not
  const xs=exts(true);if(!xs.length)return "";const mEnd=dstr(dnum(nextMonth(m)+"-01")-1),cur=x=>extPeriod(x,today()).from;let G={v:0,s:0},cards=[];
  for(const x of xs){const ps=[];let p=extPeriod(x,m+"-01");for(let i=0;i<8&&p.from<=mEnd;i++){ps.push(p);p=extPeriod(x,dstr(dnum(p.to)+1))}
    const rows=ps.map(q=>{const it=extItems(x,q,q.from===cur(x)),its=it.items.filter(r=>!r.date||r.date.startsWith(m)||(r.month===m&&!r.date));const v=its.reduce((t,r)=>t+r.value,0),sh=its.reduce((t,r)=>t+r.share,0);return{q,v,sh,left:it.left}}).filter(r=>r.v);
    if(!rows.length)continue;const T=rows.reduce((a,r)=>({v:a.v+r.v,s:a.s+r.sh}),{v:0,s:0});G={v:G.v+T.v,s:G.s+T.s};
    cards.push(`<div class="ext-card" style="display:grid;gap:8px;border:1px solid var(--line);border-radius:14px;padding:12px"><div class="sec-title"><h3 style="margin:0;font-size:16px">${esc(x.name)}</h3><b class="money" style="color:var(--ok)">${money(T.v-T.s)} للمركز</b></div>
      <div class="list">${rows.map(r=>`<div class="row" style="cursor:default"><span class="t">${esc(fmtRange(r.q))} ${r.left>0?`<span class="chip c-warn">لسه ${money(r.left)}</span>`:`<span class="chip c-ok">اتحاسبت ✓</span>`}</span><span class="end money" style="color:var(--ok)"><span class="sub">للمركز</span> ${money(r.v-r.sh)}</span><span class="m">الإجمالي ${money(r.v)} · ${r.left>0?"حقها":"خدت"} ${money(r.sh)}</span><span></span></div>`).join("")}</div>
      ${rows.length>1?`<p class="sub" style="margin:0">الشهر كله: الإجمالي ${money(T.v)} · حقها ${money(T.s)} · للمركز ${money(T.v-T.s)}</p>`:""}</div>`)}
  if(!cards.length)return "";
  return `<div class="panel"><h2>الدكاترة من بره كسبوا المركز كام</h2>
  <div class="stat" style="border-color:var(--ok)"><div class="k">إجمالي اللي كسبه المركز من الدكاترة من بره · ${esc(monthLabel(m))}</div><div class="v money" style="color:var(--ok)">${money(G.v-G.s)}</div><div class="sub">الإجمالي ${money(G.v)} · حقهم ${money(G.s)}</div><div class="sub">اللي دخل خزنة المركز فعلاً (اتحاسبوا): <b>${money(extCenter(m).moved)}</b></div></div>
  ${cards.join("")}</div>`}
function planPanel(m){ // which works better: packages or paying per session
  const DAY=864e5,stale=d=>!d||(Date.now()-new Date(d+"T12:00").getTime())>30*DAY;
  let pk={n:0,done:0,stop:0,on:0},ps={n:0,stop:0,on:0,sess:0};
  for(const p of Object.values(S.patients)){
    for(const k of p.packs||[]){pk.n++;if((k.used||0)>=k.sessions)pk.done++;else if(stale(p.last||k.date))pk.stop++;else pk.on++}
    if(Object.keys(p.rates||{}).length){ps.n++;ps.sess+=p.count||0;stale(p.last)?ps.stop++:ps.on++}}
  let vPk=0,vPs=0;for(const v of Object.values(S.visits))if((v.date||"").startsWith(m))v.packId?vPk++:vPs++;
  if(!pk.n&&!ps.n)return "";
  const pct=(a,b)=>b?Math.round(a/b*100)+"%":"—";
  return `<div class="panel"><h2>باكدج ولا بالجلسة؟</h2>
  <div class="tblwrap"><table><thead><tr><th></th><th>باكدج</th><th>بالجلسة</th></tr></thead><tbody>
  <tr><td>جلسات الشهر ده</td><td class="num">${vPk}</td><td class="num">${vPs}</td></tr>
  <tr><td>العدد من الأول</td><td class="num">${pk.n} باكدج</td><td class="num">${ps.n} مريض</td></tr>
  <tr><td>لسه شغالين</td><td class="num">${pk.on}</td><td class="num">${ps.on}</td></tr>
  <tr><td>كمّلوا للآخر</td><td class="num">${pk.done} (${pct(pk.done,pk.n)})</td><td class="num">—</td></tr>
  <tr><td>وقفوا (مجوش من 30 يوم)</td><td class="num">${pk.stop} (${pct(pk.stop,pk.n)})</td><td class="num">${ps.stop} (${pct(ps.stop,ps.n)})</td></tr>
  ${ps.n?`<tr><td>متوسط جلسات المريض بالجلسة</td><td></td><td class="num">${(ps.sess/ps.n).toFixed(1)}</td></tr>`:""}
  </tbody></table></div>
  <p class="sub" style="margin:0">لو اللي بالجلسة بيوقفوا أكتر بكتير من اللي بالباكدج، يبقى يستاهل تشجع الناس على الباكدج، بخصم بسيط مثلاً.</p></div>`}
async function lockMonth(m){
  const pr=payroll(m).map(x=>({sid:x.s.id,name:x.s.name,sal:x.sal,ot:x.ot,otPay:Math.round(x.otPay),comm:Math.round(x.comm),deduction:x.deduction||0,total:Math.round(x.total)}));
  const through=S.lock?.through&&S.lock.through>m?S.lock.through:m;
  await S.db.doc("priv/close_"+m).set({month:m,payroll:pr,at:Date.now(),by:S.mySid});await S.db.doc("pub/lock").set({through,at:Date.now(),by:S.mySid});
  audit("settings","قفل الشهر",{info:monthLabel(m)});toast(`شهر ${monthLabel(m)} اتقفل`)}
async function unlockMonth(m){await S.db.doc("pub/lock").set({through:prevMonth(m),at:Date.now(),by:S.mySid});audit("settings","فتح شهر مقفول",{info:monthLabel(m)});toast(`شهر ${monthLabel(m)} اتفتح`)}
function vReports(){
  const owner=S.role==="owner";const m=S.ui.month;
  [m,prevMonth(m),prevMonth(m,2),prevMonth(m,3)].forEach(x=>ensureMonth(x));if(owner)extEnsure();
  const rv=revenue(m);const ex=expByCat(m);
  const exList=Object.values(S.expenses).filter(x=>(x.date||"").startsWith(m)).sort((a,b)=>(b.date||"").localeCompare(a.date||""));
  const loadingNote=monthLoading(m)?`<div class="note">بيحمّل بيانات ${esc(monthLabel(m))}…</div>`:"";
  const expensesPanel=`<div class="panel"><div class="sec-title"><h2>المصروفات</h2><button class="btn primary sm" data-act="newExp">+ مصروف</button></div>
  ${exList.length?`<div class="list">${exList.map(x=>`<button class="row" data-act="editExp" data-id="${x.id}"><span class="t">${esc(x.category)}</span><span class="end money">${money(x.amount)}</span><span class="m">${esc(x.date)}${x.note?" · "+esc(x.note):""}</span><span></span></button>`).join("")}</div>`:`<div class="empty"><b>مفيش مصروفات متسجلة الشهر ده</b>سجّل الإيجار والكهربا والمستلزمات والإعلانات.</div>`}
  ${exList.length?`<p class="sub" style="margin:0">إجمالي المصروفات${owner?" (من غير المرتبات)":""}: <b>${money(ex.t)}</b></p>`:""}</div>`;
  const bal=balances();const src={};let srcN=0;
  for(const p of Object.values(S.patients)){const dt=p.examDate||"";if(!S.ui.srcAll&&!dt.startsWith(m))continue;const k=p.source||"مش متسجل";src[k]=src[k]||{n:0,rev:0};src[k].n++;src[k].rev+=bal[p.id]?.charged||0;srcN++}
  const srcArr=Object.entries(src).sort((a,b)=>b[1].n-a[1].n);const maxN=srcArr[0]?.[1].n||1;
  const sourcesPanel=`<div class="panel"><div class="sec-title"><h2>الحالات بتيجي منين</h2><div class="seg" style="flex:0 1 auto"><label><input type="radio" name="srcScope" data-act="srcScope" value="m" ${S.ui.srcAll?"":"checked"}> الشهر ده</label><label><input type="radio" name="srcScope" data-act="srcScope" value="all" ${S.ui.srcAll?"checked":""}> من الأول</label></div></div>
  ${srcArr.length?`<div class="bars">${srcArr.map(([k,v],i)=>`<div class="brow"><span>${esc(k)}</span><div class="btrack"><div class="bfill ${i===0?"top":""}" style="width:${Math.max(4,v.n/maxN*100)}%"></div></div><span class="num">${v.n} · ${Math.round(v.n/srcN*100)}%</span></div>`).join("")}</div>
  <div class="tblwrap"><table><thead><tr><th>المصدر</th><th>حالات</th>${owner?"<th>إجمالي جلساتهم</th>":""}</tr></thead><tbody>${srcArr.map(([k,v])=>`<tr><td>${esc(k)}</td><td class="num">${v.n}</td>${owner?`<td>${money(v.rev)}</td>`:""}</tr>`).join("")}</tbody></table></div>
  <p class="sub" style="margin:0">من خانة «عرفت المركز منين» في شيت الكشف.</p>`
  :`<div class="empty"><b>مفيش حالات جديدة ${S.ui.srcAll?"":"الشهر ده"}</b>لما تملا شيت الكشف وتختار «عرفت المركز منين» هتظهر هنا.</div>`}</div>`;
  const thisM=today().slice(0,7),lockBar=!owner?"":isLocked(m+"-01")?`<div class="note">🔒 الشهر ده مقفول${S.lock?.at?` من ${esc(new Date(S.lock.at).toLocaleDateString("ar-EG-u-nu-latn"))}`:""}. <button class="btn sm" data-act="unlockMonth" data-m="${m}" data-confirm>افتح الشهر</button></div>`
    :m<thisM?`<div class="note" style="border-color:var(--warn)">شهر ${esc(monthLabel(m))} لسه مفتوح. بعد ما تقبّض المرتبات اقفله، عشان محدش يعدّل فيه. <button class="btn sm teal" data-act="lockMonth" data-m="${m}" data-confirm>قفّل شهر ${esc(monthLabel(m))}</button></div>`
    :m===thisM&&+today().slice(8)<=10&&!isLocked(prevMonth(m)+"-01")?`<div class="note">بعد ما تقبّض مرتبات شهر ${esc(monthLabel(prevMonth(m)))} متنساش تقفله. <button class="btn sm teal" data-act="lockMonth" data-m="${prevMonth(m)}" data-confirm>قفّل شهر ${esc(monthLabel(prevMonth(m)))}</button></div>`:"";
  const top=`<div class="bar"><button class="btn sm primary" data-act="dailyRev" data-id="${m}">تقرير الإيراد اليومي</button><button class="btn sm" data-act="expAna" data-id="${m}">تحليل المصروفات</button><button class="btn sm" data-act="sessCount" data-id="${m}">عدد الجلسات</button>${owner?`<button class="btn sm" data-act="docPerf" data-id="${m}">أداء الدكاترة</button>`:""}<button class="btn sm" data-act="dayRep" data-id="${today()}">تقرير النهارده</button><button class="btn sm" data-act="waCompare" data-id="${m}">قارن بالواتساب</button><input type="month" id="monthPick" value="${m}" style="max-width:190px" aria-label="الشهر"><span class="sub grow">${esc(monthLabel(m))}</span>${owner?`<button class="btn sm teal" data-act="monthReport" data-m="${m}">تقرير قفل الشهر</button>${m<today().slice(0,7)?`<button class="btn sm" data-act="lateEntries" data-m="${m}">اتسجل بعد ما الشهر خلص</button>`:""}`:""}</div>${loadingNote}${lockBar}`;
  if(!owner){
    const d=S.ui.repDay||today();ensureMonth(d.slice(0,7));
    const dm=dayMoney(x=>x===d),cash=dm.cash,insta=dm.insta,visa=dm.visa,dv=vaultIn(x=>x===d);
    const dayExp=Object.values(S.expenses).filter(x=>x.date===d);const dayExt=(S.ext?.pays||[]).filter(p=>p.date===d);const out=dayExp.reduce((t,x)=>t+(x.amount||0),0)+dayExt.reduce((t,x)=>t+(x.amount||0),0);
    return `<div class="bar">${dayNav("repDay","repPick",d)}<span class="sub grow">${esc(dayLabel(d))}${d===today()?" · النهارده":""}</span></div>
  <div class="stats">
    <div class="stat"><div class="k">دخل اليوم (كله)</div><div class="v money">${money(cash+insta+visa)}</div>${dv.t?`<div class="sub">منهم لخزنة الدكاترة اللي بره ${money(dv.t)}</div>`:""}</div>
    <div class="stat"><div class="k">منهم كاش</div><div class="v money">${money(cash)}</div></div>
    <div class="stat"><div class="k">منهم InstaPay</div><div class="v money">${money(insta)}</div></div>
    <div class="stat"><div class="k">منهم فيزا</div><div class="v money">${money(visa)}</div></div>
    <div class="stat"><div class="k">خرج اليوم</div><div class="v money" style="color:${out?"var(--bad)":"inherit"}">${money(out)}</div></div>
  </div>
  ${drawerPanel(d)}${acctPanel()}
  ${dayExp.length||dayExt.length?`<div class="list">${dayExp.map(x=>`<button class="row" data-act="editExp" data-id="${x.id}"><span class="t">${esc(x.category)}</span><span class="end money">${money(x.amount)}</span><span class="m">${esc(x.note||"")}</span><span></span></button>`).join("")}${dayExt.map(p=>`<div class="row" style="cursor:default"><span class="t">حق ${esc(staffName(p.sid))}</span><span class="end money">${money(p.amount)}</span><span class="m">${esc(fmtRange(p))} · ${p.sessions} جلسة</span><span></span></div>`).join("")}</div>`:""}
  <div class="bar"><input type="month" id="monthPick" value="${m}" style="max-width:190px" aria-label="شهر المصروفات"><span class="sub grow">مصروفات ${esc(monthLabel(m))}</span></div>
  ${expensesPanel}${discountsPanel(m)}${sourcesPanel}`;
  }
  const pr=payroll(m);const salTotal=pr.reduce((s,x)=>s+x.total,0);const extShare=rv.extShareCenter;const totalExp=salTotal+ex.t+extShare;const net=rv.collected-totalExp;
  const ratio=rv.collected?totalExp/rv.collected:null;
  const prevWith=[1,2,3].map(n=>expByCat(prevMonth(m,n))).filter(p=>p.t>0);const flags=[];
  if(prevWith.length)for(const c of new Set([...Object.keys(ex.o),...prevWith.flatMap(p=>Object.keys(p.o))])){const avg=prevWith.reduce((s,p)=>s+(p.o[c]||0),0)/prevWith.length;const cur=ex.o[c]||0;if(cur>avg*1.25&&cur-avg>=300)flags.push({c,cur,avg})}
  const otNow=pr.reduce((s,x)=>s+x.otPay,0);
  let vcls,vt,vs;
  if(!rv.collected){vcls="c-mute";vt="مفيش إيراد متسجل الشهر ده";vs="سجّل الجلسات والدفعات الأول عشان أقدر أقارن المصروفات بالإيراد."}
  else if(ratio<=0.5){vcls="c-ok";vt="المصروفات تمام";vs=`المصروفات ${Math.round(ratio*100)}% من الإيراد، وده في الحدود الكويسة.`}
  else if(ratio<=0.7){vcls="c-warn";vt="المصروفات محتاجة متابعة";vs=`المصروفات ${Math.round(ratio*100)}% من الإيراد. لسه فيه ربح بس الهامش بيقل.`}
  else{vcls="c-bad";vt="المصروفات عالية الشهر ده";vs=`المصروفات ${Math.round(ratio*100)}% من الإيراد${net<0?"، والشهر خسران "+money(-net):""}.`}
  return `${top}<p class="sub" style="margin:0">المرتبات وتحليل المصروفات بيظهروا لك انت بس.</p>
  <div class="stats">
    <button class="stat tap" data-act="mStat" data-k="in" data-m="${m}"><div class="k">خزنة المركز: دخل الشهر ›</div><div class="v money">${money(rv.collected)}</div><div class="sub">كاش ${money(rv.cash)} · InstaPay ${money(rv.insta)} · فيزا ${money(rv.visa)}${rv.fromExt?` · من الدكاترة اللي بره ${money(rv.fromExt)}`:""}</div></button>
    <button class="stat tap" data-act="mStat" data-k="sal" data-m="${m}"><div class="k">مرتبات وأوفر تايم ونسب ›</div><div class="v money">${money(salTotal)}</div></button>
    ${payers().length?`<button class="stat tap" data-act="mStat" data-k="payers" data-m="${m}"><div class="k">على الجهات (لسه مدفعتش) ›</div><div class="v money">${money(payers().reduce((s,P)=>s+Math.max(0,payerOwed(P.id)),0))}</div></button>`:""}
    ${exts(true).length?`<button class="stat tap" data-act="mStat" data-k="vault" data-m="${m}"><div class="k">خزنة الدكاترة اللي بره (على جنب) ›</div><div class="v money" style="color:var(--warn)">${money(exts(true).reduce((t,x)=>t+vaultOf(x).bal,0))}</div><div class="sub">مش داخلة في المركز لحد ما يتحاسبوا</div></button>`:""}
    <button class="stat tap" data-act="mStat" data-k="exp" data-m="${m}"><div class="k">مصروفات تانية ›</div><div class="v money">${money(ex.other)}</div></button>
    <div class="stat"><div class="k">الإيجار</div><div class="v money">${money(ex.rent)}</div></div>
    <button class="stat tap" data-act="mStat" data-k="net" data-m="${m}"><div class="k">صافي الشهر ›</div><div class="v money" style="color:${net<0?"var(--bad)":"var(--ok)"}">${money(net)}</div>${instOf(m).length?`<div class="sub">بعد قسط الشهر (${money(instOf(m).reduce((t,x)=>t+num(x.p.monthly),0))}): ${money(net-instOf(m).reduce((t,x)=>t+num(x.p.monthly),0))}</div>`:""}</button>
  </div>
  <div class="verdict ${vcls}"><b style="font-family:var(--f-display)">${vt}</b><span>${vs}</span></div>
  ${extProfitPanel(m)}${extPendingPanel()}${planPanel(m)}
  <div class="panel"><h2>تقلل منين؟</h2><ul class="tips">${expenseTips(m,rv,ex,pr,flags).map(t=>`<li>${esc(t)}</li>`).join("")}</ul></div>
  <div class="panel"><div class="sec-title"><h2>المرتبات</h2>${m===prevMonth(today().slice(0,7))?`<button class="btn sm" data-act="pubPay">حدّث «مرتبي» عند الفريق</button>`:""}</div>
  ${m===prevMonth(today().slice(0,7))?`<p class="sub" style="margin:0">الأرقام دي هي اللي ظاهرة لكل واحد في «مرتبي»${Object.keys(S.payPub||{}).length?"":" (لسه متبعتتش)"}. أي تعديل بيتبعت لوحده بعد دقيقة من فتح الأبلكيشن.</p>`:""}${S.closes?.[m]?.payroll?`<p class="sub" style="margin:0;color:var(--acc)">الشهر ده اتقفل، فالمرتبات ثابتة على اللي اتقفل عليه ومش بتتغير مع أي تعديل بعد كده.</p>`:""}
  <div class="tblwrap"><table><thead><tr><th>الاسم</th><th>الأيام</th><th>الأساسي</th><th>أوفر تايم</th><th>قيمة الأوفر تايم</th><th>النسبة</th><th>الإجمالي</th></tr></thead><tbody>
  ${pr.map(x=>`<tr><td>${esc(x.s.name)}${x.s.active===false?` <span class="chip c-mute">متوقف</span>`:""}</td><td style="white-space:normal;min-width:120px">${x.fixed?`<span class="chip c-mute">مرتب ثابت</span>`:x.sched!=null?`حضر ${x.days-x.extra} من ${x.sched}${x.extra?`<div class="sub">${x.extra} يوم زيادة/تعويض: ${(x.extraDates||[]).map(e=>`${dayShort(e.d)} (${hm(e.m)})`).join("، ")}</div>`:""}
    ${x.absent||x.paidLeave||x.deductDays?`<button class="btn sm" data-act="absence" data-id="${x.s.id}" style="margin-top:4px">${[x.absent?`غاب ${x.absent}${x.absentPast?` (اتخصم ${x.absentPast})`:""}`:"",x.paidLeave?`إجازة ${x.paidLeave}`:"",x.deductDays?`خصم ${x.deductDays} يوم`:""].filter(Boolean).join(" · ")}</button>`:""}<button class="btn sm" data-act="warnings" data-id="${x.s.id}" style="margin-top:4px">${(n=>n?`إنذارات ${n}`:"إنذار")(warningsOf(x.s.id,S.ui.month.slice(0,4)).length)}</button>${(()=>{const al=cfg().leaveAllow[x.s.id];if(al==null)return "";const left=al-yearLeave(x.s.id,S.ui.month.slice(0,4));return `<div class="sub" ${left<=0?`style="color:var(--bad)"`:""}>${left>0?`فاضله ${left} يوم إجازة`:left===0?"خلّص إجازاته":`زاد ${-left} يوم عن إجازاته`}</div>`})()}<div class="sub">${esc(daysLabel(x.wd))}</div>`:`${x.days} يوم`}</td><td>${money(x.sal)}${x.deduction?`<div class="sub" style="color:var(--bad)">− ${money(x.deduction)} خصم</div>`:""}</td><td>${hm(x.ot)}${x.req!=null?`<div class="sub">اشتغل ${hm(x.got)} من ${hm(x.req)} مطلوبين${!x.ot&&x.short?` · ناقصه ${hm(x.short)}`:""}</div>`:""}</td><td>${money(x.otPay)}</td><td>${x.cm?`${money(x.comm)}<div class="sub">${x.full} كاملة · ${x.half} نص · من ${money(x.commBase)}${x.pre?` (منهم ${x.pre} قبل السيستم)`:""}</div><button class="btn sm" data-act="preComm" data-id="${x.s.id}" style="margin-top:4px">جلسات قبل السيستم</button>`:"—"}</td><td><b>${money(x.total)}</b>${x.extras.map(b=>`<div class="sub" style="color:var(--ok)">+ بونص ${money(b.amount)}${b.reason?` (${esc(b.reason)})`:""} <button class="btn ghost sm" data-act="delBonus" data-id="${b.id}" data-confirm aria-label="امسح البونص">✕</button></div>`).join("")}<button class="btn sm" data-act="addBonus" data-id="${x.s.id}" data-m="${m}" style="margin-top:4px">+ بونص</button>${x.bonus?`<div class="sub" style="color:var(--ok)">منه بونص الالتزام ${money(x.bonus)}${x.bonusSoFar?" (لو كمّل الشهر كده)":""}</div>`:x.bAmt?`<div class="sub">مفيش بونص الالتزام (${[x.absent?"غاب":"",x.paidLeave||x.deductDays?"خد إذن":"",x.short>0?"ساعاته ناقصة":""].filter(Boolean).join("، ")||"مفيش حضور"})</div>`:""}${(()=>{const c=S.closes?.[m]?.payroll?.find(p=>p.sid===x.s.id);return c&&Math.round(c.total)!==Math.round(x.total)?`<div class="sub" style="color:var(--bad)">اتقبض ${money(c.total)} · فرق ${money(Math.round(x.total)-Math.round(c.total))}</div>`:c?`<div class="sub">زي ما اتقبض</div>`:""})()}</td></tr>`).join("")}
  </tbody><tfoot><tr><td>الإجمالي</td><td></td><td>${money(pr.reduce((s,x)=>s+x.sal,0))}</td><td></td><td>${money(otNow)}</td><td>${money(pr.reduce((s,x)=>s+x.comm,0))}</td><td>${money(salTotal)}</td></tr></tfoot></table></div>
  <p class="sub" style="margin:0">سعر الدقيقة = المرتب ÷ (أيام شغله في الشهر حسب جدوله × ساعات يومه × 60)، والأوفر تايم الدقيقة بـ ${cfg().otMult}. الأوفر تايم: اليوم اللي بيجيه برا أيام جدوله كله أوفر تايم، والزيادة في أيامه بتتحسب بعد ما يكمّل ساعات أيامه في الشهر. أيام الإذن بتقلل الساعات المطلوبة. اللي مالوش جدول بيتحسب على ${cfg().daysBase} يوم. النسبة محسوبة على سعر الجلسة، دفع العيان أو لسه: الجلسة المنفردة بسعرها قبل أي خصم، وجوه الباكدج بسعر الجلسة في الباكدج قبل الخصم. أي خصم أو فلوس لسه ما اتدفعتش بتطلع من نصيب المركز. اليوم اللي بيجيه برا أيام جدوله كله أوفر تايم.</p></div>
  ${acctPanel()}${dailyPanel(m)}${drawerPanel(S.ui.drawerDay||today())}${drawerHistory(m)}${rentPanel(m)}${instPanel(m)}${expensesPanel}${discountsPanel(m)}${sourcesPanel}`;
}
/* ---------- views: settings ---------- */
function latePanel(){const on=lateOn();
  return `<div class="panel" style="border-color:${on?"var(--bad)":"var(--line,#d9e2ef)"}"><h2>حساب اللغي المتأخر والغياب: ${on?"<span class=\"chip c-bad\">شغال</span>":"<span class=\"chip c-mute\">مقفول</span>"}</h2>
  <p class="sub" style="margin:0">لما يبقى شغال: العيان اللي يلغي قبل ميعاده بأقل من 24 ساعة، أو ميجيش من غير ما يقول، بتتحسب عليه جلسة <b>مبدئياً</b> (من الباكدج، أو بسعر الجلسة المنفردة، أو مستنية التجديد). أول ما ييجي المرة الجاية، ريهام بتتسأل «كان عنده سبب؟»: لو اتنازلتوا تبقى استثناء وتترجع، ولو لأ تفضل محسوبة. اللي بيلغي قبلها بـ 24 ساعة أو أكتر، أو المركز اللي لغى، مش بيتحسب.</p>
  <div class="bar"><button class="btn sm ${on?"danger":"teal"}" data-act="toggleLate" data-confirm>${on?"اقفله":"شغّله من دلوقتي"}</button></div>
  <p class="sub" style="margin:0">التشغيل بيسري على اللي يتسجل من بعده بس، مش على اللي اتسجل قبل كده.</p></div>`}
function vSettings(){
  const owner=S.role==="owner";
  const st=Object.values(S.staff).filter(s=>!s.deleted).sort((a,b)=>(a.order||0)-(b.order||0));
  const c=cfg();const canManage=s=>owner||s.role==="doctor";
  return `${owner?latePanel():""}
  <div class="panel"><div class="sec-title"><h2>الفريق والحسابات</h2><button class="btn sm" data-act="newStaff">+ إضافة</button></div>
  <div class="list">${owner?`<div class="row" style="cursor:default"><span class="t">د. محي <span class="chip c-teal">صاحب المركز</span></span><span class="end"></span><span class="m">اسم المستخدم: ${esc(S.myUsername||"—")}</span><span></span></div>`:""}
  ${st.map(s=>{const acc=s.uid&&S.users[s.uid]?.active?S.users[s.uid]:null;const un=s.uid?S.usernames[s.uid]:"";return `<div class="row" style="cursor:default"><span class="t">${esc(s.name)} <span class="chip c-mute">${ROLE_NAMES[s.role]||""}</span> ${s.active===false?`<span class="chip c-bad">متوقف</span>`:""}</span>
    <span class="end bar">${canManage(s)?`<button class="btn sm" data-act="editStaff" data-id="${s.id}">تعديل</button><button class="btn sm ${acc?"":"teal"}" data-act="makeLogin" data-id="${s.id}">${acc?"باسورد جديد":"اعمل حساب دخول"}</button>`:""}</span>
    <span class="m">${acc?`اسم المستخدم: ${esc(un||"—")}${acc.mustChange?" · لسه مغيّرش الباسورد المؤقت":""}`:"مفيش حساب دخول"}</span><span></span></div>`}).join("")}</div>
  <p class="sub" style="margin:0">كل واحد يقدر يغيّر اسم المستخدم والباسورد بتوعه من «حسابي». لو حد نسي الباسورد اضغط «باسورد جديد» وهيطلعلك باسورد مؤقت تديهوله.</p></div>
  <div class="panel"><div class="sec-title"><h2>جهات بتدفع متأخر</h2><button class="btn sm" data-act="newPayerType">+ جهة</button></div>
  ${payers().length?`<div class="list">${payers().map(x=>`<button class="row" data-act="editPayerType" data-id="${x.id}"><span class="t">${esc(x.name)}</span><span class="end money">${money(x.price)} للجلسة</span><span class="m">${x.suffix?`أي مريض اسمه آخره «${esc(x.suffix)}» بيتربط بيها لوحده`:"بتتربط من ملف المريض"}</span><span></span></button>`).join("")}</div>`:`<div class="empty"><b>مفيش جهات</b>زي نادي بيراميدز: جلسات اللاعبين على حساب النادي، والنادي بياخد فاتورة وبيدفع بعدين.</div>`}</div>
  <div class="panel"><div class="sec-title"><h2>الدكاترة من بره</h2>${owner?`<button class="btn sm" data-act="newExt">+ إضافة</button>`:""}</div>
  ${exts(true).length?`<div class="list">${exts(true).map(x=>`<${owner?"button":"div"} class="row" ${owner?`data-act="editExt" data-id="${x.id}"`:`style="cursor:default"`}><span class="t">${esc(x.name)} ${x.active===false?`<span class="chip c-bad">وقف</span>`:""}</span><span class="end sub">${cycleLabel(x)}</span><span class="m">${(x.rates||[]).map(r=>`${r.typeId==="*"?"كل الأنواع":typeName(r.typeId)}${r.by!=="any"?` (لو جابها ${BY_LABEL[r.by]})`:""}: ${r.pct}%`).map(esc).join(" · ")||"مفيش نسب"}</span><span></span></${owner?"button":"div"}>`).join("")}</div>`:`<div class="empty"><b>مفيش دكاترة من بره</b>زي د. هدير ود. منة: بيشتغلوا بنسبة وبيتحاسبوا كل أسبوع أو أسبوعين.</div>`}</div>
  <div class="panel"><div class="sec-title"><h2>أنواع الجلسات</h2><button class="btn sm" data-act="newType">+ نوع جلسة</button></div>
  <p class="sub" style="margin:0">أسماء بس من غير فلوس. الفلوس كلها في الباكدجات تحت، وكل باكدج تابع لنوع جلسة.</p>
  ${S.types.length?`<div class="list">${S.types.map(t=>{const n=(S.packTypes||[]).filter(k=>k.typeId===t.id).length;return `<button class="row" data-act="editType" data-id="${t.id}"><span class="t">${esc(t.name)} </span><span class="end sub">${n?`${n} باكدج`:"مفيش باكدجات"}</span></button>`}).join("")}</div>`:`<div class="empty"><b>مفيش أنواع جلسات</b>مثلاً: علاج طبيعي، تيكار، ليمفيديما. الدكاترة بيشوفوا الأسماء بس.</div>`}</div>
  ${importPanel()}
  ${S.role==="owner"?`<div class="panel"><div class="sec-title"><h2>صلاحية مؤقتة لريهام</h2>${backfillOn()?`<span class="chip c-acc">شغالة</span>`:""}</div>
  ${backfillOn()?`<p class="sub" style="margin:0">ريهام تقدر تسجل حضور وانصراف الفريق من ${esc(S.backfill.from)} لحد ${esc(S.backfill.to)}، والصلاحية بتقفل لوحدها ${tsDate(S.backfill.until).toLocaleString("ar-EG-u-nu-latn",{weekday:"long",day:"numeric",month:"long",hour:"numeric",minute:"2-digit"})}.</p><button class="btn danger" data-act="stopBackfill">اقفلها دلوقتي</button>`
  :`<p class="sub" style="margin:0">عشان ريهام تسجل الحضور والانصراف القديم من غير GPS. الجلسات القديمة بتسجلها عادي من «الجلسات والفلوس».</p>
  <div class="grid2"><label class="f">من يوم<input type="date" id="bf_from" value="${today().slice(0,7)}-01"></label><label class="f">لحد يوم<input type="date" id="bf_to" value="${today()}"></label>
  <label class="f">الصلاحية تقفل بعد<select id="bf_days"><option value="1">يوم</option><option value="3" selected>3 أيام</option><option value="7">أسبوع</option></select></label></div>
  <button class="btn primary" data-act="setBackfill">فعّل الصلاحية</button>`}</div>`:""}
  ${S.role==="owner"?`<div class="panel"><div class="sec-title"><h2>إشعارات على موبايلك</h2>${S.notify?.topic?`<span class="chip ${S.notify.on===false?"c-mute":"c-ok"}">${S.notify.on===false?"متوقفة":"شغالة"}</span>`:""}</div>
  ${S.notify?.topic?`<p class="sub" style="margin:0">بيوصلك إشعار لو حد حاول يسجل حضور أو انصراف من بره المركز، وكمان لما مريض يوصل أو يدخل أو يخرج، أو يستنى كتير.</p>
  <ol class="sub" style="margin:0;padding-inline-start:20px;display:grid;gap:4px"><li>نزّل تطبيق <b>ntfy</b> من App Store أو Google Play، وهو مجاني.</li><li>افتحه ودوس <b>+</b> واكتب اسم القناة ده بالظبط:</li></ol>
  <div class="bar"><code id="ntfyTopic" style="direction:ltr;background:var(--sunk);padding:6px 10px;border-radius:8px;user-select:all">${esc(S.notify.topic)}</code><button class="btn sm" data-act="copyTopic">نسخ</button></div>
  <h3 style="font-size:14px;margin:6px 0 0">إشعارات المرضى</h3>
  <div class="seg">${[["arrive","وصل"],["start","دخل"],["done","خرج"]].map(([k,l])=>`<label><input type="checkbox" id="pt_${k}" ${ptCfg()[k]?"checked":""}> ${l}</label>`).join("")}</div>
  <div class="bar"><label class="f" style="flex:1">مستني ولسه مدخلش أكتر من (دقيقة، 0 = من غير)<input id="pt_wait" inputmode="numeric" value="${ptCfg().wait}"></label><button class="btn sm primary" data-act="savePtAlerts">حفظ</button></div>
  <div class="bar"><button class="btn sm" data-act="testAlert">ابعت إشعار تجربة</button><button class="btn sm" data-act="toggleAlerts">${S.notify.on===false?"شغّل الإشعارات":"وقّف الإشعارات"}</button></div>`
  :`<p class="sub" style="margin:0">لو حد حاول يسجل حضور من بره المركز يوصلك إشعار على موبايلك حتى لو التطبيق مقفول.</p><button class="btn primary" data-act="setupAlerts">فعّل الإشعارات</button>`}</div>`:""}
  ${S.role==="owner"?`  <div class="panel"><div class="sec-title"><h2>مكان المركز للحضور</h2>${S.geo?.lat?`<span class="chip ${S.geo.required===false?"c-mute":"c-ok"}">${S.geo.required===false?"متوقف":"شغال"}</span>`:""}</div>
  <p class="sub" style="margin:0">${S.geo?.lat?`متسجل. أي حد يسجل حضوره لازم يكون في حدود ${S.geo.radius||150} متر من المركز.`:"اقف جوه المركز ودوس الزرار، عشان الحضور والانصراف يتسجلوا من جوه المركز بس."}</p>
  <div class="grid2"><label class="f">المسافة المسموحة (متر)<input id="geo_r" inputmode="numeric" value="${S.geo?.radius||150}"></label></div>
  <div class="bar"><button class="btn primary" data-act="setGeo">${S.geo?.lat?"حدّث مكان المركز من مكاني دلوقتي":"سجّل مكان المركز من مكاني دلوقتي"}</button>${S.geo?.lat?`<button class="btn sm" data-act="toggleGeo">${S.geo.required===false?"شغّل التحقق":"وقّف التحقق"}</button>`:""}</div><p class="err" id="geoSetMsg" style="margin:0"></p></div>`:""}
  <div class="panel"><div class="sec-title"><h2>الباكدجات</h2><button class="btn sm" data-act="newPackType">+ باكدج</button></div>
  ${(S.packTypes||[]).length?`<div class="list">${S.packTypes.map(t=>`<button class="row" data-act="editPackType" data-id="${t.id}"><span class="t">${esc(t.name)} ${t.typeId?`<span class="chip c-teal">${esc(typeName(t.typeId))}</span>`:`<span class="chip c-warn">من غير نوع</span>`}</span><span class="end money">${money(t.price)}</span><span class="m">${t.sessions} جلسة · الجلسة بـ ${money(t.price/t.sessions)}</span><span></span></button>`).join("")}</div>`:`<div class="empty"><b>مفيش باكدجات</b>مثلاً «علاج طبيعي 10 جلسات» بـ 4800، أو «تيكار 6 جلسات». بيتباع للمريض من ملفه، وكل جلسة من نفس النوع بتتخصم منه.</div>`}</div>
  ${owner?`<div class="panel"><h2>المرتبات والنسب (ليك انت بس)</h2>
  <div class="tblwrap"><table><thead><tr><th>الاسم</th><th>المرتب الشهري</th><th>ساعات اليوم</th><th>أيام الشغل</th><th>إجازات السنة</th><th>نسبة الحالة الكاملة %</th><th>نسبة نص الحالة %</th><th>بونص الالتزام</th><th>«مرتبي» بالتفاصيل</th></tr></thead><tbody>
  ${activeStaff().map(s=>`<tr><td>${esc(s.name)}</td><td><input id="sal_${s.id}" inputmode="numeric" value="${c.salary[s.id]??""}" style="width:110px"></td><td><input id="hr_${s.id}" inputmode="decimal" value="${hoursOf(s.id)}" style="width:64px" aria-label="ساعات اليوم ${esc(s.name)}">${hoursNext(s.id)}</td><td><span class="wdays">${(()=>{const w=workDaysOf(s)||[];return WEEK.map(([d,l,f])=>`<label title="${f}"><input type="checkbox" id="wd_${s.id}_${d}" ${w.includes(d)?"checked":""}><span>${l}</span></label>`).join("")})()}</span></td><td><input id="la_${s.id}" inputmode="numeric" value="${c.leaveAllow[s.id]??""}" style="width:60px" placeholder="—"></td><td><input id="cf_${s.id}" inputmode="decimal" value="${c.commission[s.id]?.full??""}" style="width:80px" placeholder="—"></td><td><input id="ch_${s.id}" inputmode="decimal" value="${c.commission[s.id]?.half??""}" style="width:80px" placeholder="—"></td><td><input id="bn_${s.id}" inputmode="decimal" value="${c.bonus[s.id]??""}" style="width:80px" placeholder="—"></td><td><input type="checkbox" id="pd_${s.id}" ${c.payDetail[s.id]?"checked":""} style="width:auto"></td></tr>`).join("")}
  </tbody></table></div>
  <div class="sec-title"><h3 style="margin:0;font-size:15px">مرتبات ثابتة (من غير حساب ولا حضور)</h3><button class="btn sm" data-act="addFixed">+ مرتب ثابت</button></div>
  <div id="fixedRows" style="display:grid;gap:8px">${c.fixed.map(f=>fixedRow(f)).join("")||`<p class="sub" style="margin:0">زي دكتور بياخد مبلغ ثابت كل شهر. بيتحسب في المرتبات والصافي وتقرير الشهر، ومش بيظهر في الحجز ولا الحضور.</p>`}</div>
  <div class="grid2"><label class="f">لو غيّرت ساعات حد، تمشي من<select id="cfgHoursFrom"><option value="${today().slice(0,7)}">${esc(monthLabel(today().slice(0,7)))}</option><option value="${nextMonth(today().slice(0,7))}">${esc(monthLabel(nextMonth(today().slice(0,7))))}</option></select></label><label class="f">أيام الشهر في الحسبة<input id="cfgDays" inputmode="numeric" value="${c.daysBase}"></label><label class="f">الأوفر تايم (الدقيقة بكام دقيقة)<input id="cfgOt" inputmode="decimal" value="${c.otMult}"></label>
  <label class="f">الدكاترة بيتحسبوا من<input type="time" id="cfgDocStart" value="${c.docStart}"></label><label class="f">الاستقبال بيتحسب من<input type="time" id="cfgSecStart" value="${c.secStart}"></label>
  <label class="f">الاستقبال تيجي قبل أول حالة بـ (دقيقة)<input id="cfgSecLead" inputmode="numeric" value="${c.secLead}"></label></div>
  <div class="note" style="display:grid;gap:6px"><b>اللي يمشي بدري يتحسبله اليوم كامل (ساعاته هو)</b><div class="bar" style="flex-wrap:wrap">${activeStaff().map(s=>`<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="fd_${s.id}" ${fullDayOf(s.id)?"checked":""}> ${esc(s.name)}</label>`).join("")}</div><span class="sub">لو جه لحد الساعة 3 ومشي قبل ما يكمل، بيتحسبله لحد ما يكمّل ساعاته. لو جه بعد 3 بيتحسب بالساعة اللي مشي فيها. الأوفر تايم بيتحسب عادي لو قعد أكتر.</span></div>
  ${(()=>{const m=today().slice(0,7),x=startsFor(today());return `<div class="note" style="display:grid;gap:8px"><b>مواعيد ${esc(monthLabel(m))} وبعده</b><div class="grid2"><label class="f">الدكاترة بيتحسبوا من<input type="time" id="cfgMDoc" value="${x.doc}"></label><label class="f">الاستقبال بيتحسب من<input type="time" id="cfgMSec" value="${x.sec}"></label></div><span class="sub">اللي يمضي قبل الوقت ده بيتكتبله الوقت ده، واللي يمضي بعده بيتحسب من وقت ما مضى. الشهور اللي فاتت بتفضل على مواعيدها القديمة.${rawMonth(today())?` <b>${esc(monthLabel(m))} نفسه بيتحسب بالوقت الفعلي زي ما مضوا حضور وانصراف، والمواعيد دي بتبدأ من الشهر الجاي.</b>`:""}</span></div>`})()}
  <p class="sub" style="margin:0">اللي ييجي بدري من غير شغل بيتحسب من الوقت ده. الدكتور لو عنده حالة قبله بيتحسب من ميعاد أول حالة، والاستقبال بتتحسب من قبل أول حالة في المركز بالدقايق دي.</p>
  <div class="bar"><button class="btn primary" data-act="saveCfg">حفظ المرتبات</button><span class="sub">سيب خانة النسبة فاضية لو مفيش نسبة.</span></div></div>
  <div class="panel"><h2>نسخة احتياطية</h2><p class="sub" style="margin:0">ملف فيه كل بيانات المركز: المرضى وشيتات الكشف، والجلسات، والحجوزات، والدفعات، والباكدجات، والحضور، والمصروفات، والمرتبات، والدكاترة اللي بره، والإعدادات. اعملها كل كام يوم واحفظها في Files أو Google Drive.${S.privMeta?.lastBackup?` آخر نسخة: <b>${esc(new Date(S.privMeta.lastBackup).toLocaleString("ar-EG-u-nu-latn",{day:"numeric",month:"long",hour:"numeric",minute:"2-digit"}))}</b>.`:""}</p>
  <label class="seg" style="width:max-content"><span><input type="checkbox" id="bkPhotos" style="width:auto"> مع صور الكشف (الملف بيكبر)</span></label>
  <div class="bar"><button class="btn primary" data-act="backup">اعمل نسخة احتياطية</button><span class="sub" id="bkMsg"></span></div>
  <h3 style="font-size:14px;margin:6px 0 0">رجّع من نسخة</h3><input type="file" id="rsFile" accept=".json,application/json"><div id="rsBox">${RSH}</div></div>`:""}`;
}
/* ---------- views: doctor sessions ---------- */
function vMine(){
  const es=myEntriesList().sort((a,b)=>(b.date||"").localeCompare(a.date||"")||(b.createdAt||0)-(a.createdAt||0));
  const seen=num(ls("seen_"+S.mySid)||0);
  setTimeout(()=>{const mx=Math.max(0,...es.map(e=>e.review?.at||0));if(mx>seen)ls("seen_"+S.mySid,String(mx))},2500);
  const m=today().slice(0,7);const mine=es.filter(e=>(e.date||"").startsWith(m));
  return `
  <button class="btn primary" data-act="newEntry" style="padding:14px;font-size:16px">+ سجّل جلسة اشتغلتها</button>
  <div class="stats">
    <div class="stat"><div class="k">جلساتك الشهر ده</div><div class="v num">${mine.filter(e=>e.status!=="rejected").length}</div></div>
    <div class="stat"><div class="k">مستنية المراجعة</div><div class="v num">${mine.filter(e=>e.status==="pending").length}</div></div>
    <div class="stat"><div class="k">اترفضت</div><div class="v num">${mine.filter(e=>e.status==="rejected").length}</div></div>
  </div>
  ${es.length?`<div class="list">${es.map(e=>`<button class="row" data-act="myEntry" data-id="${e.id}">
    <span class="t">${esc(e.patientName)} ${e.review?.at>seen?`<span class="chip c-acc">جديد</span>`:""}</span><span class="end">${statusChip(e.status)}</span>
    <span class="m">${esc(e.date)} ${esc(tShow(e.time))} · ${esc(e.typeName||"")} · ${e.completion==="half"?"نص حالة":"حالة كاملة"}</span><span></span>
    ${e.review&&(e.review.note||e.review.changes?.length)?`<span class="m" style="grid-column:1/-1">${(e.review.changes||[]).map(esc).join(" · ")}${e.review.note?` — رد الاستقبال: ${esc(e.review.note)}`:""}</span>`:""}
  </button>`).join("")}</div><p class="sub">الجلسات اللي اتراجعت بتفضل ظاهرة هنا ${LOG_KEEP_DAYS} يوم.</p>`:`<div class="empty"><b>لسه مسجلتش جلسات</b>بعد كل حالة اضغط «سجّل جلسة» واكتب كومنت لو فيه حاجة. ريهام هتأكدها والنتيجة هتوصلك هنا.</div>`}`;
}
/* ---------- sheet (modal) ---------- */
var patWarned=false,lockOk=false;
/* month lock: after payroll is paid nobody but the owner changes anything dated in that month (also enforced by the rules) */
function isLocked(d){const t=S.lock?.through;return !!(t&&d&&String(d).slice(0,7)<=t)}
function lockBlock(...dates){ // true = stop; the owner is asked once, everyone else is refused
  if(S.role!=="owner"&&dates.some(d=>d&&S.drawer?.[d])){const m=`خزنة يوم ${dmy(dates.find(d=>d&&S.drawer?.[d]))} اتقفلت، مينفعش يتسجل فيه فلوس. سجلها بتاريخ النهارده، أو كلم د. محي.`;if(document.getElementById("formErr"))setErr(m);else toast(m);return true}
  if(!dates.some(isLocked))return false;const say=m=>{if(document.getElementById("formErr"))setErr(m);else toast(m)};
  if(S.role==="owner"){if(lockOk)return false;lockOk=true;say(`شهر ${monthLabel(dates.find(isLocked).slice(0,7))} مقفول. لو متأكد إنك عايز تعدّل فيه دوس تاني، والتعديل هيتسجل في سجل التعديلات.`);return true}
  say(`شهر ${monthLabel(dates.find(isLocked).slice(0,7))} مقفول، مينفعش يتعدّل فيه. لو فيه حاجة اتنست، سجلها بتاريخ النهارده واكتب ملاحظة، أو كلم د. محي.`);return true}
function openSheet(title,body,mount){patWarned=false;lockOk=false;CALLBOOK=null;
  const root=document.getElementById("sheetRoot");
  root.innerHTML=`<div class="sheet-bg" data-act="bgClose"><div class="sheet" dir="rtl" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="sheet-h"><h2>${esc(title)}</h2><button class="btn ghost" data-act="close" aria-label="إغلاق">✕</button></div>${body}</div></div>`;
  enhanceTimes(root);mount&&mount(root.querySelector(".sheet"));enhanceTimes(root);
  const f=root.querySelector("input,select,textarea");if(f&&matchMedia("(min-width:700px)").matches)f.focus();
}
function closeSheet(){CALLBOOK=null;if(chatUnsub){chatUnsub();chatUnsub=null}CHAT=null;FWD=null;const r=document.getElementById("sheetRoot");if(r)r.innerHTML="";if(needRender){needRender=false;render()}}
const ICONS={"sticker":" <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" /> <path d=\"M9 10l.01 0\" /> <path d=\"M15 10l.01 0\" /> <path d=\"M9.5 15a3.5 3.5 0 0 0 5 0\" />","fwd":" <path d=\"M15 14l4 -4l-4 -4\" /> <path d=\"M19 10h-11a4 4 0 1 0 0 8h1\" />","reply":" <path d=\"M9 14l-4 -4l4 -4\" /> <path d=\"M5 10h11a4 4 0 1 1 0 8h-1\" />","copy":" <path d=\"M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666\" /> <path d=\"M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1\" />","trash":" <path d=\"M4 7l16 0\" /> <path d=\"M10 11l0 6\" /> <path d=\"M14 11l0 6\" /> <path d=\"M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12\" /> <path d=\"M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3\" />","chat":" <path d=\"M21 14l-3 -3h-7a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1h9a1 1 0 0 1 1 1v10\" /> <path d=\"M14 15v2a1 1 0 0 1 -1 1h-7l-3 3v-10a1 1 0 0 1 1 -1h2\" />","send":" <path d=\"M10 14l11 -11\" /> <path d=\"M21 3l-6.5 18a.55 .55 0 0 1 -1 0l-3.5 -7l-7 -3.5a.55 .55 0 0 1 0 -1l18 -6.5\" />","pkg":" <path d=\"M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5\" /> <path d=\"M12 12l8 -4.5\" /> <path d=\"M12 12l0 9\" /> <path d=\"M12 12l-8 -4.5\" /> <path d=\"M16 5.25l-8 4.5\" />","single":" <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0\" /> <path d=\"M9 12h6\" /> <path d=\"M12 9v6\" />","report":" <path d=\"M14 3v4a1 1 0 0 0 1 1h4\" /> <path d=\"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2\" /> <path d=\"M9 9l1 0\" /> <path d=\"M9 13l6 0\" /> <path d=\"M9 17l6 0\" />","disc":" <path d=\"M9 15l6 -6\" /> <path d=\"M9 9.5a.5 .5 0 1 0 1 0a.5 .5 0 1 0 -1 0\" fill=\"currentColor\" /> <path d=\"M14 14.5a.5 .5 0 1 0 1 0a.5 .5 0 1 0 -1 0\" fill=\"currentColor\" /> <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" />","finrep":" <path d=\"M14 3v4a1 1 0 0 0 1 1h4\" /> <path d=\"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2\" /> <path d=\"M9 7l1 0\" /> <path d=\"M9 13l6 0\" /> <path d=\"M13 17l2 0\" />","folder":" <path d=\"M5 19l2.757 -7.351a1 1 0 0 1 .936 -.649h12.307a1 1 0 0 1 .986 1.164l-.996 5.211a2 2 0 0 1 -1.964 1.625h-14.026a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v2\" />","program":" <path d=\"M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2\" /> <path d=\"M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2\" /> <path d=\"M9 12l.01 0\" /> <path d=\"M13 12l2 0\" /> <path d=\"M9 16l.01 0\" /> <path d=\"M13 16l2 0\" />","phone2":" <path d=\"M5 4h4l2 5l-2.5 1.5a11 11 0 0 0 5 5l1.5 -2.5l5 2v4a2 2 0 0 1 -2 2a16 16 0 0 1 -15 -15a2 2 0 0 1 2 -2\" /> <path d=\"M15 7a2 2 0 0 1 2 2\" /> <path d=\"M15 3a6 6 0 0 1 6 6\" />","plus":" <path d=\"M12 5l0 14\" /> <path d=\"M5 12l14 0\" />","wa":" <path d=\"M3 21l1.65 -3.8a9 9 0 1 1 3.4 2.9l-5.05 .9\" /> <path d=\"M9 10a.5 .5 0 0 0 1 0v-1a.5 .5 0 0 0 -1 0v1a5 5 0 0 0 5 5h1a.5 .5 0 0 0 0 -1h-1a.5 .5 0 0 0 0 1\" />","sun":" <path d=\"M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0\" /> <path d=\"M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7\" />","moon":" <path d=\"M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454l0 .008\" />","auto":" <path d=\"M12 9a3 3 0 0 0 0 6v-6\" /> <path d=\"M6 6h3.5l2.5 -2.5l2.5 2.5h3.5v3.5l2.5 2.5l-2.5 2.5v3.5h-3.5l-2.5 2.5l-2.5 -2.5h-3.5v-3.5l-2.5 -2.5l2.5 -2.5l0 -3.5\" />","dash":" <path d=\"M5 4h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1\" /> <path d=\"M5 16h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1\" /> <path d=\"M15 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1\" /> <path d=\"M15 4h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1\" />","sessions":" <path d=\"M3 12h4.5l1.5 -6l4 12l2 -9l1.5 3h4.5\" />","appts":" <path d=\"M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12\" /> <path d=\"M16 3l0 4\" /> <path d=\"M8 3l0 4\" /> <path d=\"M4 11l16 0\" /> <path d=\"M8 15h2v2h-2l0 -2\" />","review":" <path d=\"M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2\" /> <path d=\"M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2\" /> <path d=\"M9 14l2 2l4 -4\" />","patients":" <path d=\"M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0\" /> <path d=\"M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2\" /> <path d=\"M16 3.13a4 4 0 0 1 0 7.75\" /> <path d=\"M21 21v-2a4 4 0 0 0 -3 -3.85\" />","calls":" <path d=\"M5 4h4l2 5l-2.5 1.5a11 11 0 0 0 5 5l1.5 -2.5l5 2v4a2 2 0 0 1 -2 2a16 16 0 0 1 -15 -15a2 2 0 0 1 2 -2\" />","ext":" <path d=\"M6 4h-1a2 2 0 0 0 -2 2v3.5a5.5 5.5 0 0 0 11 0v-3.5a2 2 0 0 0 -2 -2h-1\" /> <path d=\"M8 15a6 6 0 1 0 12 0v-3\" /> <path d=\"M11 3v2\" /> <path d=\"M6 3v2\" /> <path d=\"M18 10a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\" />","att":" <path d=\"M20.942 13.021a9 9 0 1 0 -9.407 7.967\" /> <path d=\"M12 7v5l3 3\" /> <path d=\"M15 19l2 2l4 -4\" />","reports":" <path d=\"M3 13a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -6\" /> <path d=\"M15 9a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -10\" /> <path d=\"M9 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -14\" /> <path d=\"M4 20h14\" />","audit":" <path d=\"M12 8l0 4l2 2\" /> <path d=\"M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5\" />","settings":" <path d=\"M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065\" /> <path d=\"M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0\" />","myappts":" <path d=\"M12 21h-6a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v4.5\" /> <path d=\"M16 3v4\" /> <path d=\"M8 3v4\" /> <path d=\"M4 11h16\" /> <path d=\"M17 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\" /> <path d=\"M22 22a2 2 0 0 0 -2 -2h-2a2 2 0 0 0 -2 2\" />","mine":" <path d=\"M5 5a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -14\" /> <path d=\"M9 7l6 0\" /> <path d=\"M9 11l6 0\" /> <path d=\"M9 15l4 0\" />","allappts":" <path d=\"M11.5 21h-5.5a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v4.5\" /> <path d=\"M16 3v4\" /> <path d=\"M8 3v4\" /> <path d=\"M4 11h16\" /> <path d=\"M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0\" /> <path d=\"M20.2 20.2l1.8 1.8\" />","docaudit":" <path d=\"M12 8l0 4l2 2\" /> <path d=\"M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5\" />","myatt":" <path d=\"M20.942 13.021a9 9 0 1 0 -9.407 7.967\" /> <path d=\"M12 7v5l3 3\" /> <path d=\"M15 19l2 2l4 -4\" />","mypay":" <path d=\"M17 8v-3a1 1 0 0 0 -1 -1h-10a2 2 0 0 0 0 4h12a1 1 0 0 1 1 1v3m0 4v3a1 1 0 0 1 -1 1h-12a2 2 0 0 1 -2 -2v-12\" /> <path d=\"M20 12v4h-4a2 2 0 0 1 0 -4h4\" />","search":" <path d=\"M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0\" /> <path d=\"M21 21l-6 -6\" />","help":" <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0\" /> <path d=\"M12 16v.01\" /> <path d=\"M12 13a2 2 0 0 0 .914 -3.782a1.98 1.98 0 0 0 -2.414 .483\" />","account":" <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" /> <path d=\"M9 10a3 3 0 1 0 6 0a3 3 0 1 0 -6 0\" /> <path d=\"M6.168 18.849a4 4 0 0 1 3.832 -2.849h4a4 4 0 0 1 3.834 2.855\" />","logout":" <path d=\"M14 8v-2a2 2 0 0 0 -2 -2h-7a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7a2 2 0 0 0 2 -2v-2\" /> <path d=\"M9 12h12l-3 -3\" /> <path d=\"M18 15l3 -3\" />","in":" <path d=\"M13 12v.01\" /> <path d=\"M3 21h18\" /> <path d=\"M5 21v-16a2 2 0 0 1 2 -2h6m4 10.5v7.5\" /> <path d=\"M21 7h-7m3 -3l-3 3l3 3\" />","out":" <path d=\"M13 12v.01\" /> <path d=\"M3 21h18\" /> <path d=\"M5 21v-16a2 2 0 0 1 2 -2h7.5m2.5 10.5v7.5\" /> <path d=\"M14 7h7m-3 -3l3 3l-3 3\" />","late":" <path d=\"M20.986 12.502a9 9 0 1 0 -5.973 7.98\" /> <path d=\"M12 7v5l3 3\" /> <path d=\"M19 16v3\" /> <path d=\"M19 22v.01\" />","wait":" <path d=\"M5 11a2 2 0 0 1 2 2v2h10v-2a2 2 0 1 1 4 0v4a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-4a2 2 0 0 1 2 -2\" /> <path d=\"M5 11v-5a3 3 0 0 1 3 -3h8a3 3 0 0 1 3 3v5\" /> <path d=\"M6 19v2\" /> <path d=\"M18 19v2\" />","cash":" <path d=\"M7 15h-3a1 1 0 0 1 -1 -1v-8a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v3\" /> <path d=\"M7 10a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1l0 -8\" /> <path d=\"M12 14a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\" />","bell":" <path d=\"M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6\" /> <path d=\"M9 17v1a3 3 0 0 0 6 0v-1\" />","clock":" <path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0\" /> <path d=\"M12 7v5l3 3\" />","off":" <path d=\"M17.553 16.75a7.5 7.5 0 0 0 -10.606 0\" /> <path d=\"M18 3.804a6 6 0 0 0 -8.196 2.196l10.392 6a6 6 0 0 0 -2.196 -8.196\" /> <path d=\"M16.732 10c1.658 -2.87 2.225 -5.644 1.268 -6.196c-.957 -.552 -3.075 1.326 -4.732 4.196\" /> <path d=\"M15 9l-3 5.196\" /> <path d=\"M3 19.25a2.4 2.4 0 0 1 1 -.25a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 2 -1a2.4 2.4 0 0 1 2 -1a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 2 -1a2.4 2.4 0 0 1 2 -1a2.4 2.4 0 0 1 1 .25\" />","chev":" <path d=\"M15 6l-6 6l6 6\" />","next":" <path d=\"M3 5v14l8 -7l-8 -7\" /> <path d=\"M14 5v14l8 -7l-8 -7\" />"};
function ico(k,cls=""){const p=ICONS[{ddash:"dash",dpats:"patients",dnotes:"review",notes:"review",chats:"chat"}[k]||k];return p?`<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`:""}
/* ---------- الداشبورد (owner): who is in, who left, who hasn't come, who is waiting — at a glance ---------- */
function minsSince(ts){const d=tsDate(ts);return d?Math.max(0,Math.round((Date.now()-d)/60000)):null}
function patBalTxt(pid){const p=S.patients?.[pid];if(!p)return "اتأكد من الحساب والميعاد الجاي";const d=Math.round((p.charged||0)-(p.paid||0));return d>0?`عليه ${money(d)}`:"حسابه خالص"}
function sheetInside(){const d=today(),L=Object.values(S.appts).filter(a=>a.date===d&&["started","arrived"].includes(a.status)).sort((a,b)=>(a.status===b.status?0:a.status==="started"?-1:1)||(a.time||"").localeCompare(b.time||""));
  const docs=a=>apptDocs(a).map(staffName).filter(x=>x!=="—").join(" و")||"—";
  openSheet("العيانين جوه دلوقتي",L.length?`<div class="dlist">${L.map(a=>{const inn=a.status==="started",m=inn?apptElapsed(a):waitMin(a);return `<button class="drow" data-act="openSession" data-id="${a.id}"><span class="dav ${inn?"b":"a"}">${ico(inn?"sessions":"wait")}</span><span class="grow"><b>${esc(a.patientName||"")}</b><small>${inn?`جوه مع ${esc(docs(a))}`:`مستني · مع ${esc(docs(a))}`} · ميعاده ${esc(hour12(a.time))}</small></span><span class="pill ${inn?"b":"a"}">${m!=null?(inn?"من ":"بقاله ")+hm(m):""}</span></button>`}).join("")}</div>`:`<div class="empty"><b>مفيش عيانين جوه دلوقتي</b></div>`)}
function sheetTodayMoney(fk){const d=today(),m=d.slice(0,7),DM=dayMoney(x=>x===d),MM=dayMoney(x=>x.startsWith(m));
  const L=[...Object.values(S.visits).filter(v=>v.date===d&&num(v.paid)>0).map(v=>({act:"editVisit",id:v.id,t:v.patientName||"",m:`${v.kind==="exam"?"كشف":(v.typeName||"جلسة")} · ${staffName(v.doctorId)}`,a:num(v.paid),meth:v.method,ts:v.createdAt||0})),
    ...Object.values(S.payments).filter(p=>p.date===d&&!noCash(p)&&num(p.amount)).map(p=>({act:"editPay",id:p.id,t:p.patientName||p.payerName||"",m:p.note||"دفعة",a:num(p.amount),meth:p.method,ts:p.createdAt||0}))].filter(x=>!fk||mKey(x.meth)===fk).sort((a,b)=>b.ts-a.ts);
  const ex=Object.values(S.expenses).filter(x=>x.date===d).reduce((t,x)=>t+num(x.amount),0);
  openSheet("دخل النهارده",`<div class="dgrid" style="grid-template-columns:repeat(2,minmax(0,1fr))"><button class="dtile" data-act="todayMoney" data-k="" ${(fk||"")===""?'style="outline:2px solid var(--accent)"':""}><span><b>${money(DM.clinic)}</b><small>الإجمالي</small></span></button><button class="dtile" data-act="todayMoney" data-k="cash" ${(fk||"")==="cash"?'style="outline:2px solid var(--accent)"':""}><span><b>${money(DM.cash)}</b><small>كاش</small></span></button><button class="dtile" data-act="todayMoney" data-k="insta" ${(fk||"")==="insta"?'style="outline:2px solid var(--accent)"':""}><span><b>${money(DM.insta)}</b><small>InstaPay</small></span></button><button class="dtile" data-act="todayMoney" data-k="visa" ${(fk||"")==="visa"?'style="outline:2px solid var(--accent)"':""}><span><b>${money(DM.visa)}</b><small>فيزا</small></span></button></div>
  ${ex?`<button class="btn" data-act="sGo" data-k="reports" style="justify-content:space-between"><span>مصروفات النهارده ${money(ex)} · الصافي ${money(DM.clinic-ex)}</span><span>›</span></button>`:""}
  <div class="list">${L.map(x=>`<button class="row" data-act="${x.act}" data-id="${x.id}"><span class="t">${esc(x.t)}</span><span class="end money">${money(x.a)}</span><span class="m">${esc(x.m)} · ${METHODS[x.meth]||"كاش"}</span><span></span></button>`).join("")||`<div class="empty"><b>لسه مفيش دخل النهارده</b></div>`}</div>
  <button class="btn" data-act="sGo" data-k="reports" style="justify-content:space-between"><span>دخل ${esc(monthLabel(m))} لحد دلوقتي: <b>${money(MM.clinic)}</b></span><span>›</span></button>`)}
function sheetDashList(k){const L=(S.dashTeam||[]).filter(x=>x.st===k);openSheet({notyet:"لسه مجوش",out:"مشيوا",in:"الفريق جوه"}[k]||"الفريق",`<div class="dlist">${L.map(x=>`<button class="drow" data-act="dAtt" data-sid="${x.s.id}"><span class="dav">${esc((x.s.name||"").replace(/^د\.?\s*/,"").slice(0,1))}</span><span class="grow"><b>${esc(x.s.name)}</b><small>${esc(x.txt)}</small></span>${x.pill}</button>`).join("")||`<div class="empty"><b>مفيش حد</b></div>`}</div><button class="btn" data-act="dAttAll">افتح صفحة الحضور ›</button>`)}
function vDash(){
  const d=today(),now=mins(nowHM()),dow=new Date(d+"T12:00").getDay();
  const ap=Object.values(S.appts).filter(a=>a.date===d&&shownAppt(a));
  const live=ap.filter(a=>!["cancelled","noshow"].includes(a.status));
  const started=live.filter(a=>a.status==="started"),arrived=live.filter(a=>a.status==="arrived"),coming=live.filter(a=>a.status==="booked"&&mins(a.time)!=null&&mins(a.time)>=now-15).sort((a,b)=>a.time.localeCompare(b.time));
  const team=activeStaff().map(s=>{const r=S.att[d+"_"+s.id],sh=shiftOf(s.id,dow,d),busy=started.find(a=>apptDocs(a).includes(s.id));
    let st,txt,pill;
    if(r?.in&&!r.out){st="in";txt=`جه ${tShow(r.in)}${busy?` · معاه ${busy.patientName}`:s.role==="doctor"?" · فاضي":""}`;pill=busy?`<span class="pill b">في جلسة</span>`:`<span class="pill g">جوه ${hm(Math.max(0,now-mins(r.in)))}</span>`}
    else if(r?.out){st="out";txt=`جه ${tShow(r.in)} ومشي ${tShow(r.out)}${r.early==="clinic"?" · المركز مشّاه":r.early==="self"?" · بمزاجه":""}`;pill=`<span class="pill y">مشي</span>`}
    else if(sh){const f=mins(sh.from),fc=s.role==="doctor"?live.filter(a=>apptDocs(a).includes(s.id)).map(a=>mins(a.time)).filter(x=>x!=null).sort((a,b)=>a-b)[0]:null;st="notyet";
      txt=`الميعاد ${tShow(sh.from)}${fc!=null?` · أول حالة ${tShow(fmtMin(fc))}`:""}`;pill=now>f+10?`<span class="pill r">متأخر ${hm(now-f)}</span>`:`<span class="pill y">لسه</span>`}
    else{st="off";txt="مش يوم شغل";pill=`<span class="pill y">أجازة</span>`}
    return{s,st,txt,pill}});
  S.dashTeam=team;const cnt=k=>team.filter(x=>x.st===k).length,late=team.filter(x=>x.st==="notyet"&&/متأخر/.test(x.pill)).length;
  const DM=dayMoney(x=>x===d),cash=DM.cash,insta=DM.insta,visa=DM.visa; // sessions paid at the desk + payments, same as the day's close
  const earlyIn=Object.values(S.att).filter(r=>r.date>=addDays(d,-14)&&earlyInPending(r)),early=Object.values(S.att).filter(earlyPending),calls=callsOpen().filter(c=>c.due<=d),unrec=Object.values(S.appts).filter(needsRecord).length;
  const pplans=Object.values(S.pendPlans||{}).filter(x=>x.pendN>0),pend=early.length+earlyIn.length+pplans.length,np=noProgList(),cq=closeReqs(),fol=calls.length+(unrec?1:0)+(np.length?1:0)+(cq.length?1:0); /* «مستني تأكيدك» = only what the owner himself must answer; calls and the desk's confirmations are «متابعة» */
  const tile=(ic,cls,n,l,act,extra="")=>`<button class="dtile" data-act="${act}" ${extra}><span class="dic ${cls}">${ico(ic)}</span><span><b>${n}</b><small>${l}</small></span></button>`;
  const av=s=>`<span class="dav">${esc((s.name||"").replace(/^د\.?\s*/,"").trim().slice(0,1))}</span>`;
  const pr=(ic,cls,t,m,pill,act="",id="")=>`<${act?`button data-act="${act}" data-id="${esc(id)}" data-k="${esc(id)}"`:"div"} class="drow"><span class="dav ${cls}">${ico(ic)}</span><span class="grow"><b>${t}</b><small>${m}</small></span>${pill||""}</${act?"button":"div"}>`;
  return `<div class="dhead"><h2>أهلاً د. محي</h2><span class="sub">${esc(dayLabel(d))} · ${tShow(nowHM())}</span></div>
  <div class="dgrid">
    ${tile("sessions","g",started.length,"عيان جوه دلوقتي","inside","")}
    ${tile("late",late?"r":"y",cnt("notyet"),late?`لسه مجوش (${late} متأخر)`:"لسه مجوش","dList",'data-k="notyet"')}
    ${tile("out","y",cnt("out"),"مشيوا","dList",'data-k="out"')}
    ${tile("wait","a",arrived.length,"عيان مستني","inside","")}
    ${tile("in","b",cnt("in"),"الفريق جوه","dList",'data-k="in"')}
    ${tile("appts","p",live.length,"حجوزات النهارده","dToday","")}
    ${tile("cash","g",money(cash+insta+visa),`دخل النهارده${insta?` · InstaPay ${money(insta)}`:""}${visa?` · فيزا ${money(visa)}`:""}`,"todayMoney","")}
    ${tile("bell",pend?"a":"y",pend,"مستني تأكيدك","dGo",'data-k="dPend"')}
    ${tile("calls",fol?"a":"y",fol,"متابعة","dGo",'data-k="dFollow"')}
  </div>
  <div class="panel" id="dTeam"><h2>الفريق دلوقتي</h2><div class="dlist">${team.map(x=>`<div class="drow" data-act="dAtt" data-sid="${x.s.id}" role="button" tabindex="0" style="cursor:pointer">${av(x.s)}<span class="grow"><b>${esc(x.s.name)}</b><small>${esc(x.txt)}</small></span>${x.pill}<button class="ibtn sm" data-act="msgNew" data-to="${x.s.id}" aria-label="ابعت ملحوظة لـ ${esc(x.s.name)}" title="ملحوظة">${ico("bell")}</button></div>`).join("")||`<p class="sub">مفيش فريق متسجل</p>`}</div></div>
  <div class="panel" id="dPat"><h2>العيانين دلوقتي</h2><div class="dlist">
    ${started.map(a=>pr("sessions","b",esc(a.patientName),`مع ${esc(apptDocs(a).map(staffName).join(" + "))} · بدأ ${a.startAt?tShow(fmtTs(a.startAt)):"—"}`,`<span class="pill b">${hm(apptElapsed(a)||0)}</span>`,"editAppt",a.id)).join("")}
    ${arrived.map(a=>{const w=minsSince(a.arrivedAt);return pr("wait","a",esc(a.patientName),`ميعاده ${tShow(a.time)} مع ${esc(apptDocs(a).map(staffName).join(" + ")||"—")}`,`<span class="pill a">مستني${w!=null?" "+hm(w):""}</span>`,"editAppt",a.id)}).join("")}
    ${coming.slice(0,3).map(a=>pr("clock","y",`الجاي: ${esc(a.patientName)}`,`${tShow(a.time)} مع ${esc(apptDocs(a).map(staffName).join(" + ")||"—")}`,`<span class="pill y">${mins(a.time)>now?"كمان "+hm(mins(a.time)-now):"معاده دلوقتي"}</span>`,"editAppt",a.id)).join("")}
    ${!started.length&&!arrived.length&&!coming.length?`<p class="sub" style="margin:0">مفيش حد جوه ولا جاي باقي النهارده.</p>`:""}</div></div>
  <div class="panel" id="dPend" ${pend?'style="border-color:var(--warn)"':""}><h2>مستني تأكيدك</h2><div class="dlist">
    ${early.map(r=>{const id=r.date+"_"+r.staffId;return `<div class="drow"><span class="dav a">${ico("out")}</span><span class="grow"><b>${esc(staffName(r.staffId))} مشي ${r.date===d?"":esc(dayShort(r.date))+" "}${esc(tShow(r.out))}</b><small>قال «المركز مشّاني» · كان لسه عنده ${casesLeft(r)} حالة</small><span class="bar" style="margin-top:6px"><button class="btn sm teal" data-act="earlyOk" data-id="${esc(id)}" data-v="1">أيوه أنا مشّيته</button><button class="btn sm" data-act="earlyOk" data-id="${esc(id)}" data-v="0">لأ، لحد ما مشي</button></span></span></div>`}).join("")}
    ${earlyIn.map(r=>{const id=r.date+"_"+r.staffId;return `<div class="drow"><span class="dav a">${ico("in")}</span><span class="grow"><b>${esc(staffName(r.staffId))} جه ${r.date===d?"":esc(dayShort(r.date))+" "}${esc(tShow(r.in))} بدري</b><small>الميعاد ${esc(tShow(fmtMin(shiftStart(r.staffId,r.date))))} ومفيش حالة قبلها</small><span class="bar" style="margin-top:6px"><button class="btn sm teal" data-act="earlyInOk" data-id="${esc(id)}" data-v="1">أنا قلتله ييجي بدري</button><button class="btn sm" data-act="earlyInOk" data-id="${esc(id)}" data-v="0">لأ، من ميعاده</button></span></span></div>`}).join("")}
    ${pplans.map(x=>{const L=pgList(x).flatMap(g=>pgData(x,g.id).custom||[]).filter(c=>c.pending);return `<button class="drow" data-act="plan" data-id="${esc(x.pid||x.id)}" data-name="${esc(x.name||"")}"><span class="dav a">${ico("program")}</span><span class="grow"><b>إضافة في برنامج ${esc(x.name||"")}</b><small>${esc([...new Set(L.map(c=>c.byName||""))].join("، "))}: ${esc(L.map(c=>c.n).join("، "))}</small></span><span class="pill a">وافق ›</span></button>`}).join("")}
    ${!pend?`<p class="sub" style="margin:0">مفيش حاجة مستنية تأكيدك.</p>`:""}</div></div>
  <div class="panel" id="dFollow"><h2>متابعة</h2><div class="dlist">
    ${calls.length?pr("calls","a",`${calls.length} مكالمة متابعة النهارده`,esc(calls.slice(0,3).map(callWho).join("، ")),`<span class="pill a">›</span>`,"sGo","calls"):""}
    ${unrec?pr("review","a",`${unrec} جلسة خلصت ولسه ريهام مأكدتهاش`,"عند ريهام في جلسات اليوم",`<span class="pill a">›</span>`,"sGo","sessions"):""}
    ${cq.length?pr("program","a",`${cq.length} طلب قفل برنامج`,esc(cq.slice(0,3).map(x=>`${x.name} «${x.title}»`).join("، ")),`<span class="pill a">›</span>`,"closeReqs",""):""}
    ${np.length?pr("program","r",`${np.length} عيان ملهمش برنامج`,esc(np.slice(0,3).map(p=>p.name).join("، ")),`<span class="pill r">›</span>`,"noProgList",""):""}
    ${!fol?`<p class="sub" style="margin:0">مفيش متابعة النهارده.</p>`:""}</div></div>${msgSentPanel()}`;
}
/* ---------- doctor's home: today, what needs a comment, this month, and his patients ---------- */
const PERMS=[["senior","يوصله كل إشعارات الحالات","مين وصل، مين دخل مع مين، مين لغى، مين مستني، ومين خرج من غير كومنت"],["msgs","يبعت ملحوظات للدكاترة","ملحوظة لدكتور أو للدكاترة كلهم، من غير رد"],["appts","كل الحجوزات","جدول كل الدكاترة، من غير أسعار"],["files","كل ملفات العيانين","الملف والبرنامج والجلسات لأي عيان، من غير فلوس"],["notes","تقييمات وكومنتات الدكاترة","كل اللي الدكاترة كتبوه على كل العيانين"],["edits","تعديلات الدكاترة","مين عدّل إيه"]];
function can(k){return S.role!=="doctor"?isAdmin():!!S.perms?.[k]}
function sheetDDList(k){const me=S.mySid,d=today();
  if(k==="month"){const L=Object.values(S.appts).filter(a=>apptDocs(a).includes(me)&&shownAppt(a)&&(a.date||"").startsWith(d.slice(0,7))&&(a.confirmed||a.status==="done")&&a.kind!=="exam").sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time));
    return openSheet(`جلساتي ${monthLabel(d.slice(0,7))} (${L.length})`,`<div class="dlist">${L.map(a=>`<button class="drow" ${a.patientId?`data-act="patFile" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}"`:""}><span class="grow"><b>${esc(a.patientName||"")}</b><small>${esc(dayShort(a.date))} · ${esc(tShow(a.time))}${a.typeName?" · "+esc(a.typeName):""}</small></span><span class="pill b">الملف ›</span></button>`).join("")||`<p class="sub">لسه مفيش جلسات الشهر ده.</p>`}</div>`)}
  if(k==="notes"){const L=Object.values(S.appts).filter(a=>apptDocs(a).includes(me)&&shownAppt(a)&&!(a.docNote||"").trim()&&a.date>=addDays(d,-7)&&a.date<=d&&(a.confirmed||a.status==="done")).sort((a,b)=>b.date.localeCompare(a.date));
    return openSheet("محتاجة كومنت",`<div class="dlist">${L.map(a=>`<button class="drow" data-act="apptEnd" data-id="${a.id}"><span class="dav a">${ico("notes")}</span><span class="grow"><b>${esc(a.patientName||"")}</b><small>${esc(dayShort(a.date))} · ${esc(tShow(a.time))}</small></span><span class="pill a">اكتب ›</span></button>`).join("")||`<p class="sub">كله متكتب ✓</p>`}</div>`)}
  if(k==="msgs"){const L=msgMine().sort((a,b)=>b.at-a.at);return openSheet("الملحوظات",`<div class="dlist">${L.map(m=>{const seen=(m.seen||{})[me];return `<div class="drow"><span class="dav ${seen?"y":"a"}">${ico("bell")}</span><span class="grow"><b>من ${esc(m.fromName||"")}${m.pname?` · عن ${esc(m.pname)}`:""}</b><span class="msg-t">${esc(m.text)}</span><small>${esc(fmtAt(m.at))}</small></span>${seen?`<span class="pill g">شفتها</span>`:`<button class="btn sm teal" data-act="msgSeen" data-id="${m.id}">شفتها ✓</button>`}</div>`}).join("")||`<p class="sub">مفيش ملحوظات.</p>`}</div>`)}}
function vDDash(){
  const d=today(),now=mins(nowHM()),me=S.mySid,mine=Object.values(S.appts).filter(a=>apptDocs(a).includes(me)&&shownAppt(a));
  const td=mine.filter(a=>a.date===d&&!["cancelled","noshow"].includes(a.status)).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
  const next=td.filter(a=>["booked","arrived","started"].includes(a.status)&&!a.confirmed);
  const noNote=mine.filter(a=>!(a.docNote||"").trim()&&a.date>=addDays(d,-7)&&a.date<=d&&(a.confirmed||a.status==="done")).sort((a,b)=>b.date.localeCompare(a.date));
  const month=mine.filter(a=>(a.date||"").startsWith(d.slice(0,7))&&(a.confirmed||a.status==="done")&&a.kind!=="exam").length;
  const r=S.att[d+"_"+me],att=r?.in?(r.out?`${tShow(r.in)}–${tShow(r.out)}`:tShow(r.in)):"لسه";
  const pats={};for(const a of mine)if(a.patientId&&(a.date||"")>=addDays(d,-45)&&a.date<=d&&!["cancelled","noshow"].includes(a.status)){const x=pats[a.patientId];if(!x||a.date>x.date)pats[a.patientId]=a}
  const recent=Object.values(pats).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,8);
  const tile=(ic,cls,n,l,act,k)=>`<button class="dtile" data-act="${act}" data-k="${k}"><span class="dic ${cls}">${ico(ic)}</span><span><b>${n}</b><small>${l}</small></span></button>`;
  const pill=a=>a.status==="started"?`<span class="pill b">في جلسة ${hm(apptElapsed(a)||0)}</span>`:a.status==="arrived"?`<span class="pill a">مستني${a.arrivedAt?" "+hm(minsSince(a.arrivedAt)||0):""}</span>`:mins(a.time)>now?`<span class="pill y">كمان ${hm(mins(a.time)-now)}</span>`:`<span class="pill r">معاده عدّى</span>`;
  return `<div class="dhead"><h2>أهلاً ${esc(staffName(me))}</h2><span class="sub">${esc(dayLabel(d))} · ${tShow(nowHM())}</span></div>
  <div class="dgrid">
    ${tile("myappts","b",td.length,"حالاتي النهارده","tab","myappts")}
    ${noNote.length===1?`<button class="dtile" data-act="apptEnd" data-id="${noNote[0].id}"><span class="dic a">${ico("notes")}</span><span><b>1</b><small>خلصت ومحتاجة كومنت</small></span></button>`:tile("notes",noNote.length?"a":"y",noNote.length,"خلصت ومحتاجة كومنت","ddList","notes")}
    ${tile("sessions","g",month,"جلساتي الشهر ده","ddList","month")}
    ${tile("clock","p",att,"حضوري النهارده","tab",S.staff[me]?.me?"myappts":"myatt")}
    ${msgMine().length?tile("bell",msgUnseen().length?"a":"y",msgUnseen().length,"ملحوظات جديدة ليك","ddList","msgs"):""}
    ${chatsUnreadN()?tile("chat","b",chatsUnreadN(),"رسايل جديدة","tab","chats"):""}
  </div>
  ${S.perms?.msgs?msgSentPanel():""}<div class="panel"><h2>الجاي النهارده</h2><div class="dlist">${next.map(a=>`<div class="drow" data-act="tab" data-k="myappts" role="button" tabindex="0" style="cursor:pointer"><span class="dav b">${ico(a.status==="started"?"sessions":a.status==="arrived"?"wait":"clock")}</span><span class="grow"><b>${esc(a.patientName||"")}</b><small>${esc(tShow(a.time))} · ${esc(a.kind==="exam"?"كشف":(a.typeName||"جلسة"))}${a.note?" · "+esc(a.note):""}</small></span>${pill(a)}</div>`).join("")||`<p class="sub" style="margin:0">مفيش حالات جاية النهارده.</p>`}
    ${next.length?`<button class="btn sm" data-act="tab" data-k="myappts" style="justify-self:start;margin-top:6px">افتح جلساتي ›</button>`:""}</div></div>
  <div class="panel" id="ddNotes" ${noNote.length?'style="border-color:var(--warn)"':""}><h2>محتاجة كومنت</h2><div class="dlist">${noNote.map(a=>`<button class="drow" data-act="apptEnd" data-id="${a.id}"><span class="dav a">${ico("notes")}</span><span class="grow"><b>${esc(a.patientName||"")}</b><small>${esc(dayShort(a.date))} · ${esc(tShow(a.time))}</small></span><span class="pill a">اكتب الكومنت ›</span></button>`).join("")||`<p class="sub" style="margin:0">كل جلساتك متكتب عليها كومنت.</p>`}</div></div>
  <div class="panel"><h2>عياني</h2><div class="dlist">${recent.map(a=>`<button class="drow" data-act="patFile" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}"><span class="dav">${esc((a.patientName||"؟").trim().slice(0,1))}</span><span class="grow"><b>${esc(a.patientName||"")}</b><small>آخر مرة ${esc(dayShort(a.date))}${(a.docNote||"").trim()?" · "+esc(a.docNote.trim().slice(0,60)):""}</small></span><span class="pill b">الملف ›</span></button>`).join("")||`<p class="sub" style="margin:0">لسه مفيش عيانين.</p>`}</div></div>`;
}
/* «كل ملفات العيانين»: every patient in the directory (names only, no money) → the doctor's file view */
function vDPats(){if(S.seeErr)return seeErrNote();const q=qn(S.ui.dpq||"").trim();
    return `<div class="panel"><h2>ملفات العيانين</h2><input id="dpq" type="search" placeholder="دوّر باسم العيان" value="${esc(S.ui.dpq||"")}">
  <div class="dlist" id="dpList">${Object.values(S.pdir||{}).filter(p=>p.name).sort((a,b)=>(a.name||"").localeCompare(b.name||"","ar")).map(p=>`<button class="drow" data-act="patFile" data-id="${p.id}" data-name="${esc(p.name)}" data-n="${esc(qn(p.name))}" ${q&&!qn(p.name).includes(q)?"hidden":""}><span class="dav">${esc(p.name.trim().slice(0,1))}</span><span class="grow"><b>${esc(p.name)}</b></span><span class="pill b">الملف ›</span></button>`).join("")||`<p class="sub" style="margin:0">مفيش عيانين.</p>`}</div></div>`}
document.addEventListener("input",e=>{if(e.target.id!=="dpq")return;S.ui.dpq=e.target.value;const q=qn(e.target.value).trim();document.querySelectorAll("#dpList .drow").forEach(b=>{b.hidden=!!q&&!(b.dataset.n||"").includes(q)})});
/* «تقييمات وكومنتات الدكاترة»: what every doctor wrote, newest first */
function vDNotes(){if(S.seeErr)return seeErrNote();const fd=S.ui.noteDoc||"";
  const L=Object.values(S.allAppts||{}).filter(a=>(a.docNote||"").trim()&&(!fd||apptDocs(a).includes(fd))).sort((a,b)=>((b.date||"")+(b.time||"")).localeCompare((a.date||"")+(a.time||""))).slice(0,120);
  const docs=[...new Set(Object.values(S.allAppts||{}).filter(a=>(a.docNote||"").trim()).flatMap(apptDocs))];
  return `<div class="panel"><div class="sec-title"><h2>كومنتات الدكاترة</h2><select id="noteDoc" style="width:auto"><option value="">كل الدكاترة</option>${docs.map(k=>`<option value="${k}" ${fd===k?"selected":""}>${esc(staffName(k))}</option>`).join("")}</select></div>
  <div class="dlist">${L.map(a=>`<button class="drow" data-act="patFile" data-id="${a.patientId||""}" data-name="${esc(a.patientName||"")}"><span class="dav">${esc((staffName(apptDocs(a)[0])||"").replace(/^د\.?\s*/,"").slice(0,1))}</span><span class="grow"><b>${esc(a.patientName||"")} · ${esc(apptDocs(a).map(staffName).join(" + "))}</b><small>${esc(dayShort(a.date))} · ${esc(a.docNote.trim())}</small></span></button>`).join("")||`<p class="sub" style="margin:0">مفيش كومنتات في الفترة دي.</p>`}</div></div>`}
/* ---------- ملحوظات: the owner (or Reham) writes a note to one person or everyone, optionally about a patient; it shows at the top of their app until they tap «شفتها», and the sender sees who read it ---------- */
function msgMine(){const me=S.mySid;return Object.values(S.msgs||{}).filter(m=>(m.to===me||m.to==="all"||(m.to==="docs"&&S.role==="doctor"))&&m.from!==me&&m.at>Date.now()-30*864e5)}
function msgUnseen(){const me=S.mySid;return msgMine().filter(m=>!(m.seen||{})[me]).sort((a,b)=>b.at-a.at)}
/* the phone keeps the app's files for a while after an update; version.json is read fresh, and a newer one shows a «حدّث» banner */
let NEWVER=null;
async function checkVer(){try{const r=await fetch("version.json?t="+Date.now(),{cache:"no-store"});if(!r.ok)return;const j=await r.json();
  const nv=j&&j.v&&j.v!==APP_VERSION?j.v:null;if(nv!==NEWVER){NEWVER=nv;if(S.role)render()}}catch(e){}}
function verNag(){return NEWVER?`<div class="note" style="border:2px solid var(--teal,#4fd1c5);display:flex;align-items:center;gap:10px;flex-wrap:wrap"><b style="flex:1">في نسخة جديدة من الأبلكيشن (${esc(NEWVER)})</b><button class="btn sm primary" data-act="forceUpdate">حدّث دلوقتي</button></div>`:""}
setTimeout(checkVer,5000);setInterval(checkVer,10*60e3);document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkVer()});
function msgBanner(){const L=msgUnseen();if(!L.length)return "";
  return `<div class="msgs">${L.slice(0,3).map(m=>`<div class="msg"><span class="dav a">${ico("bell")}</span><span class="grow"><b>ملحوظة من ${esc(m.fromName||"")}</b>${m.pname?`<small>عن ${esc(m.pname)}</small>`:""}<span class="msg-t">${esc(m.text)}</span><small>${esc(fmtAt(m.at))}</small></span><button class="btn sm teal" data-act="msgSeen" data-id="${m.id}">شفتها ✓</button></div>`).join("")}${L.length>3?`<p class="sub" style="margin:0">و${L.length-3} كمان</p>`:""}</div>`}
function msgCan(){return isAdmin()||!!S.perms?.msgs}
function sheetMsg(to,pid){const md=meDoc(),team=[...activeStaff().filter(s=>s.id!==S.mySid&&!s.me&&(isAdmin()||s.role==="doctor")),...(md&&S.role!=="owner"&&md.id!==S.mySid?[md]:[])],p=pid?S.patients[pid]||S.pdir?.[pid]:null;
  openSheet("ملحوظة جديدة",`<label class="f">لمين<select id="m_to"><option value="${isAdmin()?"all":"docs"}">${isAdmin()?"الكل":"الدكاترة كلهم"}</option>${team.map(s=>`<option value="${s.id}" ${s.id===to?"selected":""}>${esc(whoName(s.id))}</option>`).join("")}</select></label>
  ${p?`<div class="note">عن العيان: <b>${esc(p.name)}</b></div>`:""}
  <label class="f">الملحوظة<textarea id="m_text" rows="4" placeholder="مثلاً: العيان ده محتاج متابعة على الركبة الجاية"></textarea></label>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="msgSend" data-id="${pid||""}">ابعت</button>`)}
async function msgSend(pid){const to=val("m_to"),text=val("m_text").trim();if(!text)return setErr("اكتب الملحوظة");const p=pid?S.patients[pid]||S.pdir?.[pid]:null;
  await S.db.collection("msgs").add({from:S.mySid,fromName:meName(),to,text,pid:pid||null,pname:p?.name||null,at:Date.now(),seen:{}});
  pushTo(to==="all"?activeStaff().map(s=>s.id).concat("owner",meDoc()?.id||""):to==="docs"?activeStaff().filter(s=>s.role==="doctor").map(s=>s.id).concat(meDoc()?.id||""):[to],`ملحوظة من ${meName()}`,(p?.name?p.name+": ":"")+text.slice(0,200),"","note");
  closeSheet();toast(to==="all"?"اتبعتت للكل":`اتبعتت لـ ${staffName(to)}`)}
async function msgSeen(id){const m=S.msgs?.[id];if(!m)return;await S.db.doc("msgs/"+id).update({["seen."+S.mySid]:Date.now()})}
function msgSentPanel(){if(!msgCan())return "";const me=S.mySid,own=S.role==="owner",L=Object.values(S.msgs||{}).filter(m=>(m.from===me||own)&&m.at>Date.now()-14*864e5).sort((a,b)=>b.at-a.at).slice(0,10);
  return `<div class="panel" id="dMsgs"><div class="sec-title"><h2>الملحوظات</h2><button class="btn sm teal" data-act="msgNew">+ ملحوظة</button></div><div class="dlist">${L.map(m=>{const md=meDoc()?.id,who=(m.to==="all"?activeStaff().filter(s=>s.id!==m.from&&!s.me).map(s=>s.id):m.to==="docs"?activeStaff().filter(s=>s.role==="doctor"&&s.id!==m.from&&!s.me).map(s=>s.id):[m.to]).concat((m.to==="all"||m.to==="docs")&&md&&md!==m.from?[md]:[]),seen=who.filter(x=>(m.seen||{})[x]);
    return `<div class="drow"><span class="dav ${seen.length===who.length?"g":"a"}">${ico(seen.length===who.length?"in":"bell")}</span><span class="grow"><b>${m.from!==me?`من ${esc(m.fromName||whoName(m.from))} · `:""}${m.to==="all"?"للكل":m.to==="docs"?"للدكاترة":"لـ "+esc(whoName(m.to))}${m.pname?` · عن ${esc(m.pname)}`:""}</b><small>${esc(m.text.slice(0,90))}</small><small>${seen.length===who.length?"اتشافت ✓":seen.length?`شافها ${seen.map(staffName).join("، ")}`:"لسه محدش شافها"}</small></span>${m.from===me||own?`<button class="btn sm" data-act="msgDel" data-id="${m.id}" data-confirm="تمسح الملحوظة دي؟">امسح</button>`:""}</div>`}).join("")||`<p class="sub" style="margin:0">ابعت ملحوظة لأي حد في الفريق، وهتظهرله فوق لحد ما يقول «شفتها».</p>`}</div></div>`}
/* ---------- المحادثات: two people (doctor ↔ doctor, owner ↔ anyone, Reham ↔ owner only), in general or about one patient; the owner can read every chat ---------- */
let CHAT=null,chatUnsub=null;
function chatId(a,b,pid){return [a,b].sort().join("_")+"_"+(pid||"gen")}
function chatPeers(){const me=S.mySid,docs=Object.values(S.staff).filter(s=>s.active!==false&&s.role==="doctor"&&s.id!==me);
  if(S.role==="owner")return [...Object.values(S.staff).filter(s=>s.active!==false&&!s.me&&s.id!==me)];
  const D=docs.map(s=>({id:s.id,name:whoName(s.id)}));
  if(S.role==="secretary")return [{id:"owner",name:whoName("owner")},...D];
  return [...(S.staff[me]?.me?[]:[{id:"owner",name:whoName("owner")}]),...D]}
function chatUnread(c){const me=S.mySid;return (c.members||[]).includes(me)&&c.lastBy&&c.lastBy!==me&&(c.lastAt||0)>((c.read||{})[me]||0)}
function chatsUnreadN(){return Object.values(S.chats||{}).filter(chatUnread).reduce((n,c)=>n+((c.unread||{})[S.mySid]||1),0)}
function chatTitle(c){const me=S.mySid,mine=(c.members||[]).includes(me),o=(c.members||[]).filter(x=>x!==me);return mine?whoName(o[0]):(c.members||[]).map(whoName).join(" و ")}
function vChats(){const me=S.mySid,L=Object.values(S.chats||{}).sort((a,b)=>(b.lastAt||0)-(a.lastAt||0)),mine=L.filter(c=>(c.members||[]).includes(me)),others=L.filter(c=>!(c.members||[]).includes(me));
  const row=c=>`<button class="drow" data-act="chatOpen" data-id="${esc(c.id)}"><span class="dav ${chatUnread(c)?"a":""}">${ico("chat")}</span><span class="grow"><b>${esc(chatTitle(c))}${c.pid?` · <span style="color:var(--accent)">${esc(c.pname||"")}</span>`:" · عام"}</b><small class="${chatUnread(c)?"unr":""}">${c.lastBy?esc((c.lastBy===me?"انت: ":"")+(c.lastText||"").slice(0,70)):"لسه مفيش رسايل"}${c.lastBy===me&&(c.members||[]).includes(me)?((c.read||{})[(c.members||[]).find(x=>x!==me)]>=c.lastAt?` <span class="okc">✓✓ اتشافت</span>`:` <span class="snt">✓</span>`):""}</small></span>${chatUnread(c)?`<span class="cnt">${(c.unread||{})[me]||1}</span>`:`<small>${c.lastAt?esc(fmtAt(c.lastAt)):""}</small>`}</button>`;
  return `<div class="panel"><div class="sec-title"><h2>المحادثات</h2><span class="bar" style="margin:0"><button class="btn sm" data-act="pushTest" style="gap:4px">${ico("bell")}الإشعارات</button><button class="btn primary sm" data-act="chatNew">+ محادثة</button></span></div>
  <div class="dlist">${mine.map(row).join("")||`<p class="sub" style="margin:0">${S.role==="secretary"?"ابدأ محادثة مع د. محي، أو مع دكتور عن عيان معيّن.":"ابدأ محادثة مع أي دكتور، عامة أو عن عيان معيّن."}</p>`}</div></div>
  ${S.role==="owner"&&others.length?`<div class="panel"><h2>بين الدكاترة</h2><p class="sub" style="margin:0">بتشوفها انت بس، ومحدش غيرهم.</p><div class="dlist">${others.map(row).join("")}</div></div>`:""}`}
function sheetChatNew(pid,pname){const P=chatPeers();
  openSheet("محادثة جديدة",`<label class="f">مع مين<select id="ch_to">${P.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>
  ${pid?`<div class="note">عن العيان: <b>${esc(pname||"")}</b></div><input type="hidden" id="ch_pid" value="${esc(pid)}" data-name="${esc(pname||"")}">`:`
  <div class="seg"><label><input type="radio" name="ch_k" value="gen" checked> عامة (عن الشغل)</label><label><input type="radio" name="ch_k" value="pat"> عن عيان</label></div>
  <div id="ch_patbox" hidden><input id="ch_q" type="search" placeholder="دوّر باسم العيان"><div class="dlist" id="ch_pl" style="max-height:240px;overflow:auto"></div></div>`}
  <div class="err" id="formErr"></div><button class="btn primary" data-act="chatStart">افتح المحادثة</button>`,root=>{if(pid)return;const box=root.querySelector("#ch_patbox"),q=root.querySelector("#ch_q"),pl=root.querySelector("#ch_pl");
    const src=()=>Object.values(S.pdir||{}).length?Object.values(S.pdir):Object.values(S.patients||{});
    const draw=()=>{const n=qn(q.value).trim();pl.innerHTML=src().filter(p=>p.name&&(!n||qn(p.name).includes(n))).slice(0,30).map(p=>`<label class="drow"><input type="radio" name="ch_p" value="${esc(p.id)}" data-name="${esc(p.name)}" style="width:auto"><span class="grow"><b>${esc(p.name)}</b></span></label>`).join("")||`<p class="sub">مفيش عيان بالاسم ده.</p>`};
    root.querySelectorAll('input[name="ch_k"]').forEach(x=>x.addEventListener("change",()=>{box.hidden=radio("ch_k")!=="pat";if(!box.hidden)draw()}));q.addEventListener("input",draw)})}
async function chatStart(){const to=val("ch_to");if(!to)return setErr("اختار هتكلم مين");let pid=null,pname=null;
  const h=document.getElementById("ch_pid");if(h){pid=h.value;pname=h.dataset.name}else if(radio("ch_k")==="pat"){const r=document.querySelector('input[name="ch_p"]:checked');if(!r)return setErr("اختار العيان");pid=r.value;pname=r.dataset.name}
  if(S.role==="secretary"&&to!=="owner"&&!pid)return setErr("مع الدكاترة المحادثة بتبقى عن عيان: اختار «عن عيان»");
  const id=chatId(S.mySid,to,pid),ref=S.db.doc("chats/"+id);
  if(!S.chats?.[id])await ref.set({members:[S.mySid,to].sort(),pid:pid||null,pname:pname||null,createdAt:Date.now(),by:S.mySid},{merge:true});
  chatOpen(id,{id,members:[S.mySid,to].sort(),pid:pid||null,pname:pname||null})}
function chatMeta(id){if(S.chats?.[id])return S.chats[id];if(CHAT?.id===id&&CHAT.c)return CHAT.c;const p=id.split("_");return {id,members:p.slice(0,2),pid:p[2]&&p[2]!=="gen"?p[2]:null}}
const STICKERS=[["ok","تمام ✓","g"],["came","العيان وصل","b"],["late","اتأخر","y"],["done","خلصت الجلسة","p"],["yes","حاضر","k"],["thx","شكراً","t"],["min","دقيقة وجاية","y"],["call","كلّمني","b"],["e1","👍",""],["e2","🙏",""],["e3","💪",""],["e4","❤️",""],["e5","😂",""],["e6","👏",""],["e7","✅",""],["e8","🔥",""]];
const stkOf=k=>STICKERS.find(s=>s[0]===k);
function chatOpen(id,meta){const c0=meta||S.chats?.[id]||null;CHAT={id,c:c0,L:[],reply:null,sel:null,since:((chatMeta(id).read||{})[S.mySid])||0};if(chatUnsub)chatUnsub();
  const c=chatMeta(id),mine=(c.members||[]).includes(S.mySid);
  openSheet(`${esc(chatTitle(c))}${c.pid?` · ${esc(c.pname||"")}`:" · عامة"}`,`<div id="ch_msgs" class="chatbox"><p class="sub">بيحمّل…</p></div>
  ${mine?`<div id="ch_reply"></div><div id="ch_stk" class="stkgrid" hidden>${STICKERS.map(s=>`<button class="stk ${s[2]?"tx "+s[2]:"e"}" data-act="chatStk" data-id="${s[0]}">${esc(s[1])}</button>`).join("")}</div>
  <div class="chatin"><button class="ibtn" data-act="chatStkT" aria-label="ستيكرز">${ico("sticker")}</button><textarea id="ch_text" rows="1" placeholder="اكتب رسالة"></textarea><button class="ibtn snd" data-act="chatSend" aria-label="ابعت">${ico("send")}</button></div>`:`<p class="sub" style="margin:0">انت بتشوف المحادثة دي بس.</p>`}`,
  root=>{const ta=root.querySelector("#ch_text");if(ta)ta.addEventListener("input",()=>{ta.style.height="auto";ta.style.height=Math.min(120,ta.scrollHeight)+"px"})});
  chatUnsub=S.db.collection("chats").doc(id).collection("m").orderBy("at").limitToLast(200).onSnapshot(q=>{if(CHAT?.id!==id||!document.getElementById("ch_msgs")){chatUnsub&&chatUnsub();chatUnsub=null;return}
    CHAT.L=q.docs.map(d=>({id:d.id,...d.data()}));chatDraw(true);
    if(mine&&CHAT.L.length)S.db.doc("chats/"+id).update({["read."+S.mySid]:Date.now(),["unread."+S.mySid]:0}).catch(()=>{})},e=>{const box=document.getElementById("ch_msgs");if(box)box.innerHTML=`<p class="sub">المحادثات لسه مش شغالة: قواعد الأمان محتاجة تتحدث.</p>`})}
function chatDraw(scroll){const box=document.getElementById("ch_msgs");if(!box||!CHAT)return;const id=CHAT.id,me=S.mySid,c=chatMeta(id),mem=c.members||[],mine=mem.includes(me),o=mine?mem.find(x=>x!==me):null,seenAt=o?((c.read||{})[o]||0):0;
  let sep=false;const nearEnd=box.scrollHeight-box.scrollTop-box.clientHeight<80;
  box.innerHTML=CHAT.L.map(m=>{const meSide=mine?m.by===me:m.by===mem[0];
    const cls=mine?(m.by===me?(seenAt>=m.at?"seen":"me"):(m.at>CHAT.since?"un":"th")):(meSide?"me":"th");
    let h="";if(mine&&!sep&&m.by!==me&&m.at>CHAT.since){sep=true;h+=`<div class="chsep">رسايل جديدة</div>`}
    const st=m.sticker&&stkOf(m.sticker);
    const body=st?`<span class="stk ${st[2]?"tx "+st[2]:"e"}">${esc(st[1])}</span>`:`<span>${esc(m.text||"")}</span>`;
    const tick=mine&&m.by===me?(seenAt>=m.at?" · ✓✓ اتشافت":" · ✓"):"";
    return h+`<div class="bub ${cls} ${meSide?"r":""} ${st?"isstk":""}" data-act="chatSel" data-id="${m.id}">${!mine?`<b>${esc(whoName(m.by))}</b>`:""}${m.fwd?`<i class="fwd">${ico("fwd")} محوّلة من ${esc(m.fwd)}</i>`:""}${m.reply?`<div class="rq"><b>${esc(m.reply.by===me?"انت":whoName(m.reply.by))}</b>${esc((m.reply.text||"").slice(0,80))}</div>`:""}${body}<small>${esc(fmtAt(m.at))}${tick}</small></div>
    ${CHAT.sel===m.id?`<div class="bmenu ${meSide?"r":""}">${mine?`<button data-act="chatReply" data-id="${m.id}">${ico("reply")}رد</button>`:""}<button data-act="chatFwd" data-id="${m.id}">${ico("fwd")}حوّل</button>${!m.sticker?`<button data-act="chatCopy" data-id="${m.id}">${ico("copy")}انسخ</button>`:""}${m.by===me||S.role==="owner"?`<button data-act="chatDel" data-id="${m.id}" data-confirm="تمسح الرسالة دي؟">${ico("trash")}امسح</button>`:""}</div>`:""}`}).join("")||`<p class="sub">لسه مفيش رسايل. ابدأ انت.</p>`;
  if(scroll&&(nearEnd||scroll==="force"))box.scrollTop=box.scrollHeight;else if(scroll===true&&!CHAT.drawn)box.scrollTop=box.scrollHeight;CHAT.drawn=true;
  const rb=document.getElementById("ch_reply");if(rb)rb.innerHTML=CHAT.reply?`<div class="rbar"><div class="rq"><b>رد على ${esc(CHAT.reply.by===me?"نفسك":whoName(CHAT.reply.by))}</b>${esc((CHAT.reply.text||"").slice(0,80))}</div><button class="ibtn sm" data-act="chatReplyX" aria-label="الغي الرد">×</button></div>`:""}
const chatMsg=mid=>CHAT?.L.find(m=>m.id===mid);
const chatTxt=m=>m.sticker?(stkOf(m.sticker)?.[1]||"ستيكر"):(m.text||"");
async function chatPost(id,msg,known){const at=Date.now(),me=S.mySid,c=known||chatMeta(id),o=(c.members||[]).find(x=>x!==me),b=S.db.batch();
  if(!S.chats?.[id])await S.db.doc("chats/"+id).set({members:(c.members||[]).slice().sort(),pid:c.pid||null,pname:c.pname||null,createdAt:at,by:me},{merge:true}); // the chat must exist before its first message
  b.set(S.db.collection("chats").doc(id).collection("m").doc(),{by:me,at,...msg});
  b.set(S.db.doc("chats/"+id),{members:(c.members||[]).slice().sort(),pid:c.pid||null,pname:c.pname||null,lastAt:at,lastText:chatTxt(msg).slice(0,140),lastBy:me,read:{[me]:at},unread:{[o]:inc(1)}},{merge:true});
  await b.commit();
  pushTo([o],`${meName()}${c.pname?" · "+c.pname:""}`,(msg.fwd?"محوّلة: ":"")+chatTxt(msg).slice(0,200),"#chat="+id,"chat-"+id)}
async function chatSend(stk){const id=CHAT?.id;if(!id)return;const ta=document.getElementById("ch_text"),text=stk?"":(ta?.value||"").trim();if(!stk&&!text)return;
  const msg=stk?{sticker:stk}:{text};const r=CHAT.reply;if(r)msg.reply={id:r.id,by:r.by,text:chatTxt(r).slice(0,140)};
  if(!stk){ta.value="";ta.style.height="auto"}CHAT.reply=null;const sg=document.getElementById("ch_stk");if(sg)sg.hidden=true;
  try{await chatPost(id,msg);chatDraw("force")}catch(e){if(!stk&&ta)ta.value=text;CHAT.reply=r;chatDraw();toast("الرسالة ما اتبعتتش، جرب تاني")}}
function sheetChatFwd(mid){const m=chatMsg(mid);if(!m)return;const me=S.mySid,from=CHAT.id,fwdName=m.fwd||(m.by===me?meName():whoName(m.by));
  const have=Object.values(S.chats||{}).filter(c=>(c.members||[]).includes(me)&&c.id!==from).sort((a,b)=>(b.lastAt||0)-(a.lastAt||0));
  const gen=new Set(have.filter(c=>!c.pid).map(c=>(c.members||[]).find(x=>x!==me)));
  const extra=chatPeers().filter(p=>!gen.has(p.id)).map(p=>({id:chatId(me,p.id,null),members:[me,p.id].sort(),pid:null}));
  const ok=c=>S.role!=="secretary"||(c.members||[]).includes("owner")||!!c.pid;
  const L=[...have,...extra].filter(ok);
  FWD={m,from,fwdName,L};
  openSheet("حوّل الرسالة لـ",`<div class="note">${esc(chatTxt(m).slice(0,120))}</div><div class="dlist">${L.map((c,i)=>`<button class="drow" data-act="chatFwdGo" data-id="${i}"><span class="dav">${ico("chat")}</span><span class="grow"><b>${esc(whoName((c.members||[]).find(x=>x!==me)))}${c.pid?` · <span style="color:var(--accent)">${esc(c.pname||"")}</span>`:" · عامة"}</b></span></button>`).join("")||`<p class="sub">مفيش حد تحوّله.</p>`}</div>
  <button class="btn" data-act="chatOpen" data-id="${esc(from)}">رجوع</button>`)}
let FWD=null;
async function chatFwdGo(i){const f=FWD,c=f?.L[+i];if(!c)return;const msg=f.m.sticker?{sticker:f.m.sticker}:{text:f.m.text||""};msg.fwd=f.fwdName;
  try{await chatPost(c.id,msg,c);toast("اتحوّلت");FWD=null;chatOpen(c.id,c)}catch(e){toast("ما اتحوّلتش، جرب تاني")}}
/* ---------- إشعارات بره الأبلكيشن (Web Push through our free Cloudflare worker) ---------- */
const PUSH_URL="https://stride-push.mohiem3.workers.dev";
function pushOk(){return !!PUSH_URL&&"serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window}
function isIOS(){return /iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)}
function isStandalone(){return matchMedia("(display-mode: standalone)").matches||navigator.standalone===true}
const u8=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((s.length+3)%4)),c=>c.charCodeAt(0));
function pushKey(ep){let h=0;for(let i=0;i<ep.length;i++)h=(h*31+ep.charCodeAt(i))|0;return "d"+(h>>>0).toString(36)}
async function pushSave(sub){const j=sub.toJSON(),k=pushKey(j.endpoint),prev=localStorage.getItem("pushKey"),isNew=prev!==k;localStorage.setItem("pushKey",k);
  const ref=S.db.doc("push/"+S.mySid);
  await ref.set({subs:{[k]:JSON.stringify({endpoint:j.endpoint,keys:j.keys})},at:{[k]:Date.now()},dev:{[k]:(isIOS()?"iPhone":/android/i.test(navigator.userAgent)?"Android":"كمبيوتر")}},{merge:true});
  /* a phone that got a new subscription drops its old one; once a day, drop this person's entries no phone has refreshed in 14 days
     (every phone refreshes its own entry each time the app opens, so these are dead copies) */
  try{const del=firebase.firestore.FieldValue.delete(),up={};if(isNew&&prev&&prev!==k){up["subs."+prev]=del;up["at."+prev]=del;up["dev."+prev]=del}
    if(Date.now()-(+localStorage.getItem("pushPrune")||0)>86400e3){localStorage.setItem("pushPrune",Date.now());const d=(await ref.get()).data()||{},cut=Date.now()-14*86400e3;
      for(const key of Object.keys(d.subs||{}))if(key!==k&&!((d.at||{})[key]>cut)){up["subs."+key]=del;up["at."+key]=del;up["dev."+key]=del}}
    if(Object.keys(up).length)await ref.update(up)}catch(e){console.warn("pushPrune",e)}
  if(isNew&&(S.mySid==="owner"||S.mySid===recSid()))bookPushSync(true)}
async function pushEnable(){if(!pushOk())return toast("الإشعارات مش متاحة على الجهاز ده");
  if(isIOS()&&!isStandalone())return toast("افتح الأبلكيشن من أيقونته على الشاشة الرئيسية الأول");
  const perm=await Notification.requestPermission();if(perm!=="granted"){toast("الإشعارات اترفضت. فعّلها من إعدادات التليفون ← Stride ← الإشعارات");render();return}
  const reg=await navigator.serviceWorker.ready,key=await (await fetch(PUSH_URL+"/key")).text();
  let sub=await reg.pushManager.getSubscription();if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:u8(key.trim())});
  await pushSave(sub);localStorage.removeItem("pushLater");toast("الإشعارات اتفعّلت");render()}
/* the website tells the worker about a new booking at once; the worker can only reach phones copied to it here
   (the owner's and the desk's), refreshed by any staff phone at most every 6 hours or when a phone turns notifications on */
async function bookPushSync(force){try{if(!PUSH_URL)return "مفيش سيرفر";if(!S.mySid)return "مش عارف انت مين (sid)";if(!S.auth?.currentUser)return "مش مسجّل دخول";const last=+localStorage.getItem("bkSync")||0;if(!force&&Date.now()-last<6*3600e3)return "متسجّل من قريب";
  const token=await S.auth.currentUser.getIdToken(),to=["owner",recSid()].filter(Boolean),r=await fetch(PUSH_URL+"/reg",{method:"POST",headers:{"content-type":"text/plain"},body:JSON.stringify({token,to})});
  const j=await r.json().catch(()=>({}));localStorage.setItem("bkLast",JSON.stringify({at:Date.now(),s:r.status,j}));
  if(r.ok){localStorage.setItem("bkSync",Date.now());return "ok:"+(j.saved??"?")}return "السيرفر رد "+r.status+(j.error?" · "+j.error:"")}catch(e){console.warn("bkSync",e);localStorage.setItem("bkLast",JSON.stringify({at:Date.now(),err:String(e?.message||e)}));return "خطأ: "+(e?.message||e)}}
async function bookRegNow(){toast("بسجّل…");const m=await bookPushSync(true);if(String(m).startsWith("ok:")){const n=m.slice(3);toast(`✓ اتسجّل: ${n} جهاز هيوصلهم إشعار حجز الموقع على طول`,6000)}else toast("ما اتسجّلش: "+m,8000)}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")bookPushSync()});
async function pushRefresh(){bookPushSync();try{if(!pushOk()||Notification.permission!=="granted"||!S.mySid)return;const reg=await navigator.serviceWorker.ready,sub=await reg.pushManager.getSubscription();if(sub)await pushSave(sub)}catch(e){console.warn("push",e)}}
async function pushTo(to,title,body,url,tag,self,quiet){if(!PUSH_URL)return;to=[...new Set(to)].filter(x=>x&&(self||x!==S.mySid));if(!to.length)return;
  try{const token=await S.auth.currentUser.getIdToken();await fetch(PUSH_URL+"/send",{method:"POST",headers:{"content-type":"text/plain"},body:JSON.stringify({token,to,title,body,url:url||"",tag:tag||"",quiet:quiet?1:0}),keepalive:true})}catch(e){console.warn("push",e)}}
function pushNag(){if(!pushOk()||!S.mySid||localStorage.getItem("pushLater")>Date.now())return "";
  const p=Notification.permission;if(p==="granted"&&localStorage.getItem("pushKey"))return "";
  if(isIOS()&&!isStandalone())return "";
  return `<div class="msgs"><div class="msg"><span class="dav b">${ico("bell")}</span><span class="grow"><b>فعّل الإشعارات</b><span class="msg-t">${p==="denied"?"الإشعارات مقفولة. افتح إعدادات التليفون ← Stride ← الإشعارات وشغّلها.":"عشان توصلك الرسايل والملحوظات والتليفون مقفول."}</span></span>${p==="denied"?"":`<button class="btn sm primary" data-act="pushOn">فعّل</button>`}<button class="btn sm" data-act="pushLater">بعدين</button></div></div>`}
let PUSH_OPEN=(location.hash||"").startsWith("#chat=")?location.hash.slice(6):null,PUSH_TAB=(location.hash||"").startsWith("#tab=")?location.hash.slice(5):null;
function pushTabGo(){if(!PUSH_TAB||!S.mySid)return;const k=PUSH_TAB,ok=tabsFor().some(x=>x[0]===k);PUSH_TAB=null;try{history.replaceState(null,"",location.pathname)}catch(e){}if(ok){S.tab=k;render()}}
function pushOpen(url){if(!url)return;if(url.startsWith("#chat=")){PUSH_OPEN=url.slice(6);pushOpenTry()}else if(url.startsWith("#tab=")){PUSH_TAB=url.slice(5);pushTabGo()}}
function pushOpenTry(){pushTabGo();if(!PUSH_OPEN||!S.mySid)return;const id=PUSH_OPEN;if(!S.chats?.[id]&&!id.split("_").slice(0,2).includes(S.mySid)&&S.role!=="owner")return;PUSH_OPEN=null;try{history.replaceState(null,"",location.pathname)}catch(e){}S.tab="chats";render();chatOpen(id)}
if("serviceWorker" in navigator)navigator.serviceWorker.addEventListener("message",e=>{if(e.data?.open!==undefined)pushOpen(e.data.open)});
async function sheetPushTest(){let reg=null,sub=null,info=[];
  try{reg=await navigator.serviceWorker?.getRegistration?.();await reg?.update?.().catch(()=>{});sub=await reg?.pushManager?.getSubscription?.()}catch(e){info.push("خطأ: "+(e.message||e))}
  const swOk=!!reg?.active,ver=reg?.active?await new Promise(r=>{try{const ch=new MessageChannel();ch.port1.onmessage=e=>r(e.data);reg.active.postMessage({ping:1},[ch.port2]);setTimeout(()=>r(null),1500)}catch(e){r(null)}}):null;
  const saved=sub?pushKey(sub.endpoint):null,stored=S.pushMine?.subs?Object.keys(S.pushMine.subs):[];
  const row=(ok,t)=>`<div class="drow"><span class="dav ${ok?"g":"a"}">${ico(ok?"in":"bell")}</span><span class="grow"><b>${t}</b></span></div>`;
  openSheet("اختبار الإشعارات",`<div class="dlist">
   ${row(pushOk(),"الجهاز بيدعم الإشعارات")}
   ${row(!isIOS()||isStandalone(),"مفتوح من أيقونة الشاشة الرئيسية")}
   ${row(Notification?.permission==="granted","الإذن: "+(window.Notification?Notification.permission:"—"))}
   ${row(swOk&&ver==="sw2","العامل الخلفي: "+(swOk?(ver||"قديم"):"مش موجود"))}
   ${row(!!sub,"الاشتراك على الجهاز: "+(saved||"مفيش"))}
   ${row(saved&&stored.includes(saved),"متسجّل في الأبلكيشن: "+(stored.join("، ")||"لأ"))}
  </div>${info.map(x=>`<p class="err">${esc(x)}</p>`).join("")}
  <div class="bar"><button class="btn" data-act="pushLocal">إشعار من التليفون نفسه</button><button class="btn primary" data-act="pushSelf">إشعار من السيرفر</button></div>
  <p class="sub" style="margin:0">«من السيرفر»: دوس عليه واقفل الشاشة على طول، المفروض ييجي في ثواني.</p>
  <button class="btn" data-act="pushOn">سجّل الجهاز ده من جديد</button>
  <div class="sec-title" style="margin-top:10px"><h2 style="font-size:15px">إشعار حجز الموقع</h2></div>
  <p class="sub" style="margin:0">الموقع بيبلّغ موبايلك وموبايل السكرتارية على طول حتى لو الأبلكيشن مقفول. ${(()=>{try{const b=JSON.parse(localStorage.getItem("bkLast")||"null");return b?`آخر محاولة: ${new Date(b.at).toLocaleString("ar-EG")} · ${b.err?esc(b.err):b.s===200?"✓ "+(b.j?.saved??"")+" جهاز":"رد "+b.s+" "+esc(b.j?.error||"")}`:"لسه ما اتسجّلش من الموبايل ده."}catch(e){return ""}})()}</p>
  <button class="btn primary" data-act="bkReg">سجّل موبايلات حجز الموقع دلوقتي</button>${S.role==="owner"?pushTeamHtml():""}`)}
function pushTeamHtml(){const md=meDoc(),who=[{id:"owner",name:whoName("owner")},...(md?[{id:md.id,name:whoName(md.id)}]:[]),...activeStaff().filter(s=>!s.me).map(s=>({id:s.id,name:s.name,role:s.role}))];
  return `<h3 style="font-size:15px;margin:14px 0 6px">الإشعارات عند الفريق</h3><div class="dlist">${who.map(w=>{const d=S.pushAll?.[w.id],n=d?.subs?Object.keys(d.subs).length:0,devs=n?Object.values(d.dev||{}).join("، "):"";
    const mine=w.id===S.mySid&&n?`<div style="padding:0 0 8px 0">${Object.keys(d.subs).sort((x,y)=>((d.at||{})[y]||0)-((d.at||{})[x]||0)).map(k=>{const me=k===localStorage.getItem("pushKey");return `<div class="drow" style="padding:4px 0"><span class="grow"><small>${esc((d.dev||{})[k]||"جهاز")}${me?" · <b>الجهاز ده</b>":""} · آخر فتح: ${(d.at||{})[k]?esc(new Date(d.at[k]).toLocaleString("ar-EG",{day:"numeric",month:"numeric",hour:"numeric",minute:"2-digit"})):"—"}</small></span>${me?"":`<button class="btn sm" data-act="pushDrop" data-id="${esc(k)}">شيله</button>`}</div>`}).join("")}</div>`:"";
    return `<div class="drow"><span class="dav ${n?"g":"a"}">${ico(n?"in":"bell")}</span><span class="grow"><b>${esc(w.name)}</b><small>${n?`شغّالة على ${n} جهاز${devs?" ("+esc(devs)+")":""}`:"لسه ما فعّلش"}</small></span>${n?`<button class="btn sm" data-act="pushPing" data-id="${w.id}">جرّب</button>`:""}</div>${mine}`}).join("")}</div>
  <p class="sub" style="margin:0">اللي «لسه ما فعّلش» يفتح الأبلكيشن من أيقونته ويدوس «فعّل» في الشريط اللي فوق. و«جرّب» بتبعتله إشعار تجربة دلوقتي.</p>`}
/* ---------- الاستقبال ↔ الدكتور: وصل، مستني، جاي ---------- */
function recSid(){return (Object.values(S.staff).find(s=>s.role==="secretary"&&s.active!==false&&!s.me)||{}).id||null}
async function deskSay(a,to,text){const me=S.mySid;
  for(const o of to){if(!o||o===me)continue;
    if(a.patientId){const c={members:[me,o].sort(),pid:a.patientId,pname:a.patientName||""};try{await chatPost(chatId(me,o,a.patientId),{text},c);continue}catch(e){console.warn(e)}}
    pushTo([o],`${meName()} · ${a.patientName||""}`,text,"#tab="+(S.role==="doctor"?"sessions":"myappts"),"desk-"+a.id)}}
async function nudgeDoc(id){const a=S.appts[id];if(!a)return;const w=waitMin(a);
  await deskSay(a,apptDocs(a),`${a.patientName} مستني${w!=null?" من "+hm(w):""} · ميعاده ${hour12(a.time)}`);toast("اتبعت للدكتور")}
async function docReply(id,txt){const a=S.appts[id]||S.allAppts?.[id];if(!a)return;const r=recSid();if(!r)return toast("مفيش استقبال متسجّل");
  await deskSay(a,[r],`${txt} · ${a.patientName}`);toast("اتبعت للاستقبال")}
function schedSend(d){const L=Object.values(S.appts).filter(a=>a.date===d&&!a.walkin&&!["cancelled","noshow"].includes(a.status)).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
  const by={};L.forEach(a=>apptDocs(a).forEach(s=>(by[s]=by[s]||[]).push(a)));const ids=Object.keys(by).filter(s=>S.staff[s]);
  if(!ids.length)return toast("مفيش حجوز في اليوم ده");
  ids.forEach(s=>{const arr=by[s],txt=arr.map(a=>`${hour12(a.time)} ${a.patientName}`).join("، ");pushTo([s],`جدولك ${d===today()?"النهارده":dayLabel(d)} · ${arr.length} حالة`,txt.length>230?txt.slice(0,225)+"…":txt,"#tab=myappts","sched-"+d)});
  toast(`اتبعت لـ ${ids.map(staffName).join("، ")}`)}
function apptGoneNotify(a,status,reason){if(!a||a.date<today())return; // the doctor hears when his patient cancels or doesn't come
  pushTo([...apptDocs(a),...seniors()],`${status==="noshow"?"محضرش":"اتلغى"}: ${a.patientName}`,`ميعاده ${a.date===today()?"النهارده":dayLabel(a.date)} ${hour12(a.time)}${reason?" · "+reason:""}`,"#tab=myappts","gone-"+a.id)}
const seniors=()=>(S.seniors||[]).filter(x=>S.staff[x]&&S.staff[x].active!==false);
function flowPush(kind,a,extra={}){if(!a||a.date!==today())return; // patient flow → the doctor (arrive) and the senior doctors (everything)
  const docs=apptDocs(a),dn=docs.map(staffName).filter(x=>x!=="—").join(" و"),who=a.patientName||"",tag=kind+"-"+a.id;
  if(kind==="arrive")return pushTo([...docs,...seniors()],`وصل: ${who}`,`ميعاده ${hour12(a.time)}${a.kind==="exam"?" · كشف":""}${dn?" · مع "+dn:""}${extra.late>5?" · اتأخر "+hm(extra.late):""}`,"#tab=myappts",tag);
  const sn=seniors().filter(x=>!(kind==="start"&&docs.includes(x)));if(!sn.length)return;
  const t={start:[`دخل: ${who}`,`مع ${dn||"—"}${extra.waited!=null?" · استنى "+hm(extra.waited):""}`],
    done:[`خرج: ${who}`,`${dn?"مع "+dn:""}${extra.dur!=null?" · الجلسة "+hm(extra.dur):""}${!(a.docNote||"").trim()?" · لسه مكتبش كومنت":""}`],
    wait:[`مستني: ${who}`,`بقاله ${hm(extra.w||0)} ولسه مدخلش${dn?" · مع "+dn:""} · ميعاده ${hour12(a.time)}`]}[kind];
  if(t)pushTo(sn,t[0],t[1],"#tab="+(S.perms?.appts?"allappts":"myappts"),tag)}
/* ---------- صفحة الحجز على الموقع (strideclinic.net/ar/book) ----------
   The site only sees pub/book (free hours and which doctor ids are free; no patient data at all).
   A returning patient types his phone and name; the desk checks them against his file when confirming.
   Requests land in bookreq/{phone}; one open request per phone. The desk confirms them here. */
const BOOK_HRS=[10,11,12,13,14,15,16,17,18,19,20,21,22],BOOK_FRI_HRS=[16,17,18,19,20],BOOK_AHEAD=30,BOOK_CAP=2;
function examDocIds(){const c=S.bookCfg?.examDocs;if(c?.length)return c;const md=meDoc()?.id,sal=Object.values(S.staff).find(s=>s.role==="doctor"&&/سلم/.test(s.name||""));return [md,sal?.id].filter(Boolean)}
function bookDocsAt(date,h){const dow=new Date(date+"T12:00").getDay(),out=[];
  for(const s of Object.values(S.staff)){if(s.role!=="doctor"||s.active===false)continue;
    if(s.me){if(((S.bookHours||{})[date]||[]).includes(h))out.push(s.id);continue}
    if(leavesOf(s.id)[date])continue;const sh=shiftOf(s.id,dow,date);if(!sh)continue;let a=mins(sh.from),b=mins(sh.to);if(a==null||b==null)continue;if(b<=a)b+=1440;if(h*60>=a&&((h+1)*60<=b||(h===22&&b>=22*60)))out.push(s.id)}/* the last booking is at 10 pm sharp, when the shift ends */
  return out}
function bookLoad(date,h){const n={};for(const a of Object.values(S.appts)){if(a.date!==date||["cancelled","noshow"].includes(a.status)||!a.time)continue;if(+a.time.slice(0,2)!==h)continue;for(const d of apptDocs(a))n[d]=(n[d]||0)+1}return n}
function bookCompute(){const days={},t=calToday(),ex=new Set(examDocIds());
  // Lead time: same day at least 1 hour ahead. Friday: always open 4-9 pm (with the exam doctors if nobody is on shift), booked a day ahead at least.
  // (the site checks the lead time again with its own clock)
  const now=Date.now(),lead=(d,h)=>wday(d)===5?d>t:new Date(d+"T"+String(h).padStart(2,"0")+":00:00").getTime()-now>=3600e3;
  for(let i=0;i<=BOOK_AHEAD;i++){const d=addDays(t,i),fri=wday(d)===5;const hrs={};
    for(const h of (fri?BOOK_FRI_HRS:BOOK_HRS)){if(!lead(d,h))continue;let on=bookDocsAt(d,h);if(fri&&!on.length)on=[...ex];if(!on.length)continue;const ld=bookLoad(d,h),o=on.filter(s=>(ld[s]||0)<BOOK_CAP);if(!o.length)continue;hrs[h]={o,n:o.some(s=>ex.has(s))?1:0}}
    if(Object.keys(hrs).length)days[d]=hrs}
  return days}
/* on the desk's phone: computed with the published schedules, for the website only (her own screens stay as they are) */
function bookFree(){if(S.role==="owner")return bookCompute();const c=S.config,l=S.leaves,h=S.pubHours;S.config=h;S.leaves=(h.off||[]).map(x=>{const [sid,date]=x.split("|");return{sid,date,type:"off"}});try{return bookCompute()}finally{S.config=c;S.leaves=l}}
let BOOKPUB_T=null,BOOKPUB_LAST="";
function bookPublishSoon(){if(!isAdmin()||!S.db)return;clearTimeout(BOOKPUB_T);BOOKPUB_T=setTimeout(bookPublish,4000)}
async function bookPublish(){if(!isAdmin())return;if(S.role==="owner"?!S.config:!S.pubHours)return;/* never before the schedules arrive */const days=bookFree(),j=JSON.stringify(days);if(j===BOOKPUB_LAST)return;BOOKPUB_LAST=j;
  try{await S.db.doc("pub/book").set({days:JSON.stringify(days),at:Date.now(),from:today()})}catch(e){console.warn("book publish",e)}}
/* the doctor account's hours for the site: Reham ticks them every day */
function bookHoursPanel(d){if(!isAdmin()||!meDoc()||d<today())return "";const on=(S.bookHours||{})[d]||[];
  return `<div class="panel"><div class="sec-title"><h2 style="font-size:16px">مواعيد د. محي للحجز من الموقع · ${esc(dayShort(d))}</h2><button class="btn sm" data-act="bkHrsCopy" data-id="${d}">زي الأسبوع اللي فات</button></div>
  <div class="bar" style="flex-wrap:wrap">${BOOK_HRS.map(h=>`<button class="btn sm ${on.includes(h)?"teal":""}" data-act="bkHr" data-id="${d}" data-h="${h}">${tShow(String(h).padStart(2,"0")+":00")}</button>`).join("")}</div>
  <p class="sub" style="margin:0">الساعات المتعلّمة بس هي اللي العيانين يشوفوها لد. محي على الموقع. الباقي من شيفتات الدكاترة.</p></div>`}
async function bookHrToggle(d,h){const cur=(S.bookHours||{})[d]||[],nx=cur.includes(h)?cur.filter(x=>x!==h):[...cur,h].sort((a,b)=>a-b);
  const all={...(S.bookHours||{}),[d]:nx};for(const k of Object.keys(all))if(k<today())delete all[k];await S.db.doc("cfg/bookHours").set({days:all});S.bookHours=all;render();bookPublishSoon()}
async function bookHrCopy(d){const src=(S.bookHours||{})[addDays(d,-7)]||[];if(!src.length)return toast("الأسبوع اللي فات مفيش ساعات متعلّمة");const all={...(S.bookHours||{}),[d]:src};await S.db.doc("cfg/bookHours").set({days:all});S.bookHours=all;render();bookPublishSoon()}
/* requests from the site */
const bookOnlyWish=r=>r.altDate===r.date&&r.altHour===r.hour;
/* English names from the website → Arabic for the patient file. Common Egyptian names come from a list; corrections
   the desk makes are learned (cfg/translit) so the same spelling comes out right next time; anything else is a rough guess. */
const NAME_AR={"nourhan":"نورهان","zyad":"زياد","shazly":"شاذلي","khattab":"خطاب","yassmine":"ياسمين","mohab":"مهاب","seif":"سيف","sayed":"سيد","abdo":"عبده","rawda":"روضة","gamila":"جميلة","radwa":"رضوى","mohamed":"محمد","mohammed":"محمد","mohamad":"محمد","mohammad":"محمد","muhammad":"محمد","mohmed":"محمد","mohamd":"محمد","mhmd":"محمد","mohammd":"محمد","muhamed":"محمد","ahmed":"أحمد","ahmad":"أحمد","ahmd":"أحمد","ahmedd":"أحمد","mahmoud":"محمود","mahmud":"محمود","mahmood":"محمود","mahmod":"محمود","mostafa":"مصطفى","mustafa":"مصطفى","moustafa":"مصطفى","mostfa":"مصطفى","mustapha":"مصطفى","ali":"علي","aly":"علي","omar":"عمر","omer":"عمر","umar":"عمر","amr":"عمرو","amro":"عمرو","amru":"عمرو","amrou":"عمرو","khaled":"خالد","khalid":"خالد","khaliid":"خالد","hassan":"حسن","hasan":"حسن","hussein":"حسين","hussien":"حسين","hossein":"حسين","husein":"حسين","hussain":"حسين","hossam":"حسام","hosam":"حسام","hussam":"حسام","husam":"حسام","ibrahim":"إبراهيم","ebrahim":"إبراهيم","ibraheem":"إبراهيم","ebraheem":"إبراهيم","youssef":"يوسف","yousef":"يوسف","yusuf":"يوسف","youssif":"يوسف","yossef":"يوسف","yousif":"يوسف","yusef":"يوسف","joseph":"يوسف","abdallah":"عبدالله","abdullah":"عبدالله","abdalla":"عبدالله","abdulla":"عبدالله","abdellah":"عبدالله","saeed":"سعيد","saied":"سعيد","said":"سعيد","sayed":"سيد","sayyed":"سيد","sayd":"سيد","samy":"سامي","sami":"سامي","samir":"سمير","sameer":"سمير","sherif":"شريف","sharif":"شريف","shereef":"شريف","tarek":"طارق","tarik":"طارق","tareq":"طارق","tariq":"طارق","adel":"عادل","adil":"عادل","atef":"عاطف","emad":"عماد","imad":"عماد","essam":"عصام","esam":"عصام","issam":"عصام","fady":"فادي","fadi":"فادي","karim":"كريم","kareem":"كريم","kamal":"كمال","maged":"ماجد","majed":"ماجد","magid":"ماجد","majid":"ماجد","magdy":"مجدي","magdi":"مجدي","medhat":"مدحت","mourad":"مراد","morad":"مراد","murad":"مراد","marwan":"مروان","mina":"مينا","meena":"مينا","nader":"نادر","nadir":"نادر","nasser":"ناصر","naser":"ناصر","nabil":"نبيل","nabeel":"نبيل","hany":"هاني","hani":"هاني","hesham":"هشام","hisham":"هشام","wael":"وائل","wail":"وائل","walid":"وليد","waleed":"وليد","yasser":"ياسر","yaser":"ياسر","yehia":"يحيى","yahya":"يحيى","yahia":"يحيى","yehya":"يحيى","ziad":"زياد","zeyad":"زياد","ziyad":"زياد","seif":"سيف","saif":"سيف","sayf":"سيف","adam":"آدم","adham":"أدهم","ashraf":"أشرف","ayman":"أيمن","bilal":"بلال","belal":"بلال","gamal":"جمال","jamal":"جمال","hazem":"حازم","hazim":"حازم","hamdy":"حمدي","hamdi":"حمدي","hamza":"حمزة","hamzah":"حمزة","ramy":"رامي","rami":"رامي","ramez":"رامز","ramiz":"رامز","reda":"رضا","rida":"رضا","ragab":"رجب","rajab":"رجب","ramadan":"رمضان","ramadhan":"رمضان","sameh":"سامح","selim":"سليم","salim":"سليم","saleem":"سليم","salama":"سلامة","salamah":"سلامة","shady":"شادي","shadi":"شادي","salah":"صلاح","salaheldin":"صلاح","sabry":"صبري","sabri":"صبري","diaa":"ضياء","dia":"ضياء","taha":"طه","abdo":"عبده","abdou":"عبده","abdu":"عبده","ezzat":"عزت","izzat":"عزت","eid":"عيد","fathy":"فتحي","fathi":"فتحي","fouad":"فؤاد","fuad":"فؤاد","farid":"فريد","fareed":"فريد","fahmy":"فهمي","fahmi":"فهمي","maher":"ماهر","malek":"مالك","malik":"مالك","mohsen":"محسن","muhsin":"محسن","mosaad":"مسعد","mossad":"مسعد","moaz":"معاذ","muaz":"معاذ","moaaz":"معاذ","mounir":"منير","monir":"منير","munir":"منير","moamen":"مؤمن","momen":"مؤمن","moemen":"مؤمن","haitham":"هيثم","haytham":"هيثم","heitham":"هيثم","wahid":"وحيد","waheed":"وحيد","yassin":"ياسين","yasin":"ياسين","yaseen":"ياسين","yassine":"ياسين","eslam":"إسلام","islam":"إسلام","ismail":"إسماعيل","esmail":"إسماعيل","ismael":"إسماعيل","ehab":"إيهاب","ihab":"إيهاب","anas":"أنس","anwar":"أنور","basem":"باسم","bassem":"باسم","basim":"باسم","bassam":"بسام","tawfik":"توفيق","tawfiq":"توفيق","tawfeek":"توفيق","tharwat":"ثروت","sarwat":"ثروت","george":"جورج","gorge":"جورج","gerges":"جرجس","girgis":"جرجس","guirguis":"جرجس","hamada":"حمادة","khalil":"خليل","rady":"راضي","radi":"راضي","raafat":"رأفت","rafat":"رأفت","raouf":"رؤوف","raof":"رؤوف","zakaria":"زكريا","zakariya":"زكريا","zakarya":"زكريا","saad":"سعد","sa3d":"سعد","shawky":"شوقي","shawki":"شوقي","saber":"صابر","safwat":"صفوت","assem":"عاصم","asem":"عاصم","asim":"عاصم","osman":"عثمان","othman":"عثمان","awad":"عوض","fares":"فارس","faris":"فارس","fawzy":"فوزي","fawzi":"فوزي","kirollos":"كيرلس","kerolos":"كيرلس","kyrillos":"كيرلس","kirolos":"كيرلس","loay":"لؤي","louay":"لؤي","luay":"لؤي","michael":"مايكل","mikel":"مايكل","maikel":"مايكل","mark":"مارك","morcos":"مرقص","markos":"مرقص","morkos":"مرقص","mansour":"منصور","mansur":"منصور","mahdy":"مهدي","mahdi":"مهدي","nasr":"نصر","hady":"هادي","hadi":"هادي","hashem":"هاشم","hashim":"هاشم","younes":"يونس","yunus":"يونس","younis":"يونس","peter":"بيتر","bishoy":"بيشوي","beshoy":"بيشوي","andrew":"أندرو","david":"ديفيد","john":"جون","abanoub":"أبانوب","abanob":"أبانوب","marco":"ماركو","ammar":"عمار","osama":"أسامة","usama":"أسامة","tamer":"تامر","hatem":"حاتم","abdelaziz":"عبدالعزيز","abdulaziz":"عبدالعزيز","abdelrahman":"عبدالرحمن","abdulrahman":"عبدالرحمن","abdalrahman":"عبدالرحمن","abdelrahmen":"عبدالرحمن","abdelhamid":"عبدالحميد","abdulhamid":"عبدالحميد","abdelfattah":"عبدالفتاح","abdulfattah":"عبدالفتاح","abdelmoneim":"عبدالمنعم","abdelmonem":"عبدالمنعم","abdelallah":"عبدالله","mona":"منى","muna":"منى","mariam":"مريم","maryam":"مريم","mariem":"مريم","miriam":"مريم","meriam":"مريم","fatma":"فاطمة","fatima":"فاطمة","fatema":"فاطمة","fatmaa":"فاطمة","nour":"نور","noor":"نور","nur":"نور","sara":"سارة","sarah":"سارة","yasmin":"ياسمين","yasmine":"ياسمين","yasmeen":"ياسمين","jasmine":"ياسمين","yassmin":"ياسمين","heba":"هبة","hiba":"هبة","reham":"ريهام","riham":"ريهام","salma":"سلمى","selma":"سلمى","habiba":"حبيبة","habeba":"حبيبة","habibah":"حبيبة","aya":"آية","ayah":"آية","eman":"إيمان","iman":"إيمان","imane":"إيمان","asmaa":"أسماء","asma":"أسماء","esraa":"إسراء","israa":"إسراء","esra":"إسراء","dina":"دينا","deena":"دينا","rana":"رنا","rania":"رانيا","ranya":"رانيا","reem":"ريم","rim":"ريم","samar":"سمر","soha":"سهى","suha":"سهى","shaimaa":"شيماء","shimaa":"شيماء","shaymaa":"شيماء","shaima":"شيماء","shorouk":"شروق","shrouk":"شروق","shorok":"شروق","shahd":"شهد","doha":"ضحى","duha":"ضحى","abeer":"عبير","abir":"عبير","alyaa":"علياء","aliaa":"علياء","ghada":"غادة","farah":"فرح","laila":"ليلى","layla":"ليلى","leila":"ليلى","lila":"ليلى","lina":"لينا","leena":"لينا","maha":"مها","marwa":"مروة","malak":"ملك","menna":"منة","mena":"منة","mennatallah":"منة الله","mennatullah":"منة الله","menatallah":"منة الله","mennaallah":"منة الله","mayar":"ميار","mai":"مي","may":"مي","mayy":"مي","nadia":"نادية","nadya":"نادية","nancy":"نانسي","naglaa":"نجلاء","najlaa":"نجلاء","nada":"ندى","nermin":"نرمين","nermeen":"نرمين","noha":"نهى","nuha":"نهى","nehal":"نهال","hala":"هالة","hoda":"هدى","huda":"هدى","hend":"هند","hind":"هند","hagar":"هاجر","hajar":"هاجر","wafaa":"وفاء","wafa":"وفاء","yara":"يارا","gana":"جنى","jana":"جنى","gamila":"جميلة","jamila":"جميلة","hanan":"حنان","khadija":"خديجة","khadiga":"خديجة","doaa":"دعاء","duaa":"دعاء","rahma":"رحمة","radwa":"رضوى","zeinab":"زينب","zainab":"زينب","zeynab":"زينب","soad":"سعاد","suad":"سعاد","samah":"سماح","sanaa":"سناء","siham":"سهام","seham":"سهام","shereen":"شيرين","sherin":"شيرين","shirin":"شيرين","azza":"عزة","afaf":"عفاف","faten":"فاتن","farida":"فريدة","fareeda":"فريدة","lobna":"لبنى","lubna":"لبنى","magda":"ماجدة","majda":"ماجدة","manal":"منال","merna":"ميرنا","mirna":"ميرنا","mervat":"ميرفت","mirvat":"ميرفت","nesreen":"نسرين","nisreen":"نسرين","nesrin":"نسرين","nayera":"نيرة","naira":"نيرة","hanaa":"هناء","walaa":"ولاء","amira":"أميرة","ameera":"أميرة","amal":"أمل","omnia":"أمنية","omneya":"أمنية","omneia":"أمنية","engy":"إنجي","enjy":"إنجي","basma":"بسمة","tasneem":"تسنيم","tasnim":"تسنيم","toka":"تقى","toqa":"تقى","tuqa":"تقى","dalia":"داليا","dalya":"داليا","rawan":"روان","salwa":"سلوى","suzan":"سوزان","susan":"سوزان","aisha":"عائشة","aysha":"عائشة","aicha":"عائشة","lamiaa":"لمياء","lamya":"لمياء","maria":"ماريا","marina":"مارينا","merhan":"مريهان","mirhan":"مريهان","meral":"ميرال","miral":"ميرال","nouran":"نوران","noran":"نوران","yomna":"يمنى","yumna":"يمنى","mary":"ماري","demiana":"دميانة","dimiana":"دميانة","monica":"مونيكا","heidi":"هايدي","haidy":"هايدي","elsayed":"السيد","elsayyed":"السيد","alsayed":"السيد","el-sayed":"السيد","elshazly":"الشاذلي","elshazli":"الشاذلي"};
const ABD_AR={rahman:"الرحمن",aziz:"العزيز",hamid:"الحميد",halim:"الحليم",moneim:"المنعم",monem:"المنعم",fattah:"الفتاح",ghany:"الغني",kader:"القادر",qader:"القادر",latif:"اللطيف",lateef:"اللطيف",majid:"المجيد",maged:"المجيد",nasser:"الناصر",razek:"الرازق",razik:"الرازق",salam:"السلام",wahab:"الوهاب",karim:"الكريم",hady:"الهادي",hadi:"الهادي",sattar:"الستار",allah:"الله",alla:"الله",ellah:"الله",mohsen:"المحسن",gawad:"الجواد",gaber:"الجابر",baset:"الباسط",basset:"الباسط",tawab:"التواب",kareem:"الكريم",aleem:"العليم",alim:"العليم",rahim:"الرحيم",raheem:"الرحيم",ghaffar:"الغفار",mageed:"المجيد",nabi:"النبي",naby:"النبي",samad:"الصمد",shafy:"الشافي",shafi:"الشافي"};
function arGuess(w){let x=w.toLowerCase().replace(/[^a-z]/g,"");if(!x)return "";
  const D=[["sh","ش"],["kh","خ"],["gh","غ"],["th","ث"],["dh","ذ"],["ph","ف"],["ou","و"],["oo","و"],["ee","ي"],["ei","ي"],["ai","ي"],["ay","اي"],["ey","ي"],["aa","ا"]];
  const S={b:"ب",c:"ك",d:"د",f:"ف",g:"ج",h:"ه",j:"ج",k:"ك",l:"ل",m:"م",n:"ن",p:"ب",q:"ق",r:"ر",s:"س",t:"ت",v:"ف",w:"و",x:"كس",y:"ي",z:"ز",i:"ي",o:"و",u:"و",a:"ا",e:""};
  let out="",i=0;
  if(/^[aeiou]/.test(x)){out="أ";i=x[0]==="a"&&x[1]!=="a"?1:x[0]==="a"?2:1;if("ou".includes(x[0])&&x[1]!=="u")out="أو";if(x[0]==="i"||x[0]==="e")out="إ"}
  while(i<x.length){const two=x.slice(i,i+2),dg=D.find(d=>d[0]===two);if(dg){out+=dg[1];i+=2;continue}
    const ch=x[i];if(ch==="a"&&i===x.length-1){out+="ا";i++;continue}if(ch==="e"&&i===x.length-1){out+="ي";i++;continue}
    if(ch==="a"&&i>0&&i<x.length-1&&!"aeiou".includes(x[i-1])&&!"aeiou".includes(x[i+1])&&x[i+1]===x[i+2]){i++;continue}
    if(x[i+1]===ch&&!"aeiou".includes(ch)){i++;continue}
    out+=S[ch]??"";i++}
  return out}
function arWord(w,g){const k=w.toLowerCase().replace(/[^a-z\-]/g,"").replace(/-/g,"");if(!k)return {ar:w,ok:true};
  const L=S.translit||{};if(L[k])return {ar:L[k],ok:true};
  if(k==="alaa")return {ar:g==="أنثى"?"آلاء":"علاء",ok:true};
  if(NAME_AR[k])return {ar:NAME_AR[k],ok:true};
  const ab=/^(abd|abdel|abdul|abdal|abdl)(.+)$/.exec(k);if(ab){const r=ab[2].replace(/^(el|al|ul)/,"");if(ABD_AR[r])return {ar:"عبد "+ABD_AR[r],ok:true};return {ar:"عبد "+arWord(r,g).ar,ok:false}}
  const al=/^(el|al)(.{3,})$/.exec(k);if(al){const r=arWord(al[2],g);return {ar:"ال"+r.ar,ok:r.ok}}
  return {ar:arGuess(k),ok:false}}
/* → {ar, ok, en}: ok = every word came from the list or a learned correction; names already in Arabic pass through */
function nameToAr(name,g){const n=String(name||"").trim().replace(/\s+/g," ");if(!/[a-zA-Z]/.test(n))return {ar:n,ok:true,en:""};
  const ws=n.split(" ").filter(Boolean),out=[];let ok=true;
  for(let i=0;i<ws.length;i++){const w=ws[i].toLowerCase();
    if((w==="abd"||w==="abdel"||w==="abdul")&&ws[i+1]){let j=i+1;if(/^(el|al)$/i.test(ws[j])&&ws[j+1])j++;const r=ws[j].toLowerCase().replace(/^(el|al)[-]?/,"");i=j-1;out.push("عبد "+(ABD_AR[r]||"ال"+arWord(r,g).ar));if(!ABD_AR[r])ok=false;i++;continue}
    if((w==="el"||w==="al")&&ws[i+1]){const r=arWord(ws[i+1],g);out.push("ال"+r.ar);if(!r.ok)ok=false;i++;continue}
    if(/[\u0600-\u06FF]/.test(ws[i])){out.push(ws[i]);continue}
    const r=arWord(ws[i],g);out.push(r.ar);if(!r.ok)ok=false}
  return {ar:out.join(" "),ok,en:n}}
/* After the desk saves, learn word-by-word fixes (only when the word counts line up) */
function nameLearn(en,arFinal,g){if(!en||!arFinal||!/[a-zA-Z]/.test(en)||!S.db)return;const ew=en.trim().split(/\s+/),aw=arFinal.trim().split(/\s+/);if(ew.length!==aw.length)return;
  const up={};ew.forEach((w,i)=>{const k=w.toLowerCase().replace(/[^a-z]/g,"");if(!k||!/[\u0600-\u06FF]/.test(aw[i]))return;if(arWord(w,g).ar!==aw[i])up["m."+k]=aw[i]});
  if(Object.keys(up).length)S.db.doc("cfg/translit").set({m:Object.fromEntries(Object.entries(up).map(([k,v])=>[k.slice(2),v]))},{merge:true}).catch(e=>console.warn("translit",e))}
/* The site sends the gender at the start of the complaint ("[ذكر] ..."), and a follow-up patient sends only the phone (name "متابع"). */
function bookReqParse(r){const m=/^\[(ذكر|أنثى)\]\s*/.exec(r.complaint||"");const x={...r};if(m){x.gender=m[1];x.complaint=(r.complaint||"").slice(m[0].length)}
  if(x.kind==="old"){const fp=phoneTaken(x.phone),ty=(r.name&&r.name!=="متابع")?r.name.trim():"";x.typed=ty;x.name=fp?.name||ty||"متابع"}else{const t=nameToAr(x.name,x.gender);x.nameAr=t.ar;x.nameOk=t.ok}return x}
function bookReqs(){return Object.values(S.bookreq||{}).map(bookReqParse).sort((a,b)=>(a.at||0)-(b.at||0))}
function bookReqPanel(){if(!isAdmin())return "";const L=bookReqs();if(!L.length)return "";
  return `<div class="panel" style="border-color:var(--accent)"><h2>طلبات حجز من الموقع (${L.length})</h2><div class="list">${L.map(r=>{const hm_=String(r.hour).padStart(2,"0")+":00",fr=bookDocsAt(r.date,r.hour).filter(s=>(bookLoad(r.date,r.hour)[s]||0)<BOOK_CAP);
    const fp=phoneTaken(r.phone),match=fp?`<span class="chip c-ok">ملفه: ${esc(fp.name)}</span>`:r.kind==="old"?`<span class="chip c-bad">الرقم مش متسجل عندنا</span>`:"";
    const nm=r.kind==="old"?(fp?`<b>${esc(fp.name)}</b>${r.typed&&r.typed!==fp.name?` <span class="sub">(كتب: ${esc(r.typed)})</span>`:""}`:esc(r.typed||"متابع")):r.kind==="new"&&r.nameAr&&r.nameAr!==r.name?`${esc(r.name)} ← <b>${esc(r.nameAr)}</b> <span class="chip ${r.nameOk?"c-ok":"c-warn"}">${r.nameOk?"✓ الاسم بالعربي":"راجعي الاسم بالعربي"}</span>`:esc(r.name);
    return `<div class="row stack" style="cursor:default"><span class="t">${nm} · <span class="chip ${r.kind==="new"?"c-warn":"c-ok"}">${r.kind==="new"?"جديد (كشف)":"متابع"}</span>${r.gender?` <span class="chip">${esc(r.gender)}</span>`:""} ${match}</span><span class="end"><a class="btn sm" href="tel:${esc(r.phone)}">📞 ${esc(r.phone)}</a></span>
    <span class="m">${esc(dayShort(r.date))} · ${esc(tShow(hm_))}${r.complaint?` · ${esc(r.complaint)}`:""}${r.source?` · عرفنا من ${esc(r.source)}`:""} · ${fr.length?`فاضي مع: ${fr.map(s=>esc(staffName(s))).join("، ")}`:`<b style="color:var(--bad)">الساعة دي اتملت</b>`}</span>
    ${r.altDate&&!bookOnlyWish(r)?`<span class="m" style="grid-column:1/-1"><span class="chip c-warn">أنسب ليه لو ينفع</span> ${esc(dayShort(r.altDate))} · ${esc(tShow(String(r.altHour).padStart(2,"0")+":00"))}</span>`:""}${bookOnlyWish(r)?`<span class="m" style="grid-column:1/-1"><span class="chip c-bad">مكانش في مواعيد فاضية، ده الميعاد اللي يناسبه</span></span>`:""}
    <span class="bar" style="grid-column:1/-1"><button class="btn sm teal" data-act="bkOk" data-id="${esc(r.id)}">أكّد واحجزله</button><button class="btn sm" data-act="bkDone" data-id="${esc(r.id)}">اتحجز ✓</button><button class="btn sm" data-act="bkNo" data-id="${esc(r.id)}" data-confirm="ترفض الطلب ده؟ هيتشال من القايمة.">ارفض</button>${r.altDate&&!bookOnlyWish(r)?`<button class="btn sm" data-act="bkOkAlt" data-id="${esc(r.id)}">احجزله الأنسب</button>`:""}</span></div>`}).join("")}</div></div>`}
let BOOKREQ=null;
function bookReqOk(id,alt){let r=S.bookreq?.[id];if(!r)return;r=bookReqParse(r);if(alt&&r.altDate)r={...r,date:r.altDate,hour:r.altHour};BOOKREQ=r;const pat=r.pid?S.patients[r.pid]:phoneTaken(r.phone);const d0=S.ui.date;S.ui.date=r.date;
  const fr=bookDocsAt(r.date,r.hour).filter(s=>(bookLoad(r.date,r.hour)[s]||0)<BOOK_CAP),ex=examDocIds(),doc=(r.kind==="new"?fr.find(s=>ex.includes(s)):null)||fr[0];
  sheetAppt(null,pat?.id||null,{time:String(r.hour).padStart(2,"0")+":00",doc});S.ui.date=d0;const keep=BOOKREQ;setTimeout(()=>{BOOKREQ=keep;
    if(!pat){const i=document.getElementById("ap_pat");if(i){i.value=r.kind==="new"&&r.nameAr?r.nameAr:r.name;i.dispatchEvent(new Event("input"))}setTimeout(()=>{const ph=document.getElementById("ap_phone");if(ph)ph.value=r.phone;const sr=document.getElementById("ap_src");if(sr&&r.source)sr.value=SOURCES.find(x=>x===r.source)||sr.value},100)}
    if(r.kind==="new"){const k=document.querySelector('input[name="ap_kind"][value="exam"]');if(k){k.checked=true;k.dispatchEvent(new Event("change",{bubbles:true}))}}},60)}
async function bookReqHook(pat,date,time){const r=BOOKREQ;if(!r)return;
  // only the booking made for this request clears it: same phone, same patient, or a new patient named as in the request
  const dg=x=>String(x||"").replace(/\D/g,"").slice(-10),same=(pat?.id&&r.pid&&pat.id===r.pid)||[pat?.phone,pat?.phone2].some(p=>p&&dg(p)===dg(r.phone))||(pat?.name&&[r.name,r.nameAr].some(n=>n&&n.trim()===pat.name.trim()));
  if(!same)return;BOOKREQ=null;
  try{await S.db.doc("bookreq/"+r.id).delete()}catch(e){}
  if(pat?.id&&r.kind==="new"&&/[a-zA-Z]/.test(r.name||"")){nameLearn(r.name,pat.name,r.gender)}
  if(pat?.id){const up={};if(r.gender&&!pat.gender)up.gender=r.gender;if(r.kind==="new"&&/[a-zA-Z]/.test(r.name||"")&&!pat.nameEn)up.nameEn=r.name;if(r.kind==="new"&&r.complaint&&!pat.complaint)up.complaint=r.complaint;
    if(Object.keys(up).length)try{await S.db.doc("patients/"+pat.id).update(up)}catch(e){console.warn("bookreq patient",e)}}
  try{await S.db.doc("cfg/call_"+randId()).set({kind:"call",phone:r.phone,name:pat?.name||r.name,patientId:pat?.id||null,status:"open",due:date,why:"أخرى",whyNote:`تذكير بميعاده ${dayShort(date)} ${tShow(time)} (حجز من الموقع)`,createdAt:Date.now(),by:S.mySid,log:[{at:Date.now(),by:S.mySid,note:"حجز من الموقع اتأكد",result:"again",due:date}]})}catch(e){}
  audit("appt","أكّد حجز من الموقع",{target:pat?.name||r.name,info:`${dayShort(date)} ${tShow(time)}`});
  const msg=`أهلاً ${(pat?.name||r.name||"").trim().split(/\s+/)[0]} 👋\nميعادك في Stride Clinic اتأكد: ${dayShort(date)} الساعة ${tShow(time)}.\nالعنوان: 15 ب شارع الخمسين، زهراء المعادي\nالخريطة: https://maps.app.goo.gl/?q=Stride+clinic\n${r.kind==="new"?"لو معاك أشعة أو تقارير هاتها معاك.\n":""}مستنيينك 🙏`;
  openSheet("ابعت التأكيد للعيان",`<div class="note" style="white-space:pre-wrap">${esc(msg)}</div><a class="btn primary" href="https://wa.me/2${esc(r.phone)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">ابعته على واتساب</a><p class="sub" style="margin:0">واتساب هيفتح والرسالة جاهزة، دوس إرسال بس. واتحطله تذكير في «المتابعة» قبل الميعاد بيوم.</p>`)}
async function bookReqNo(id){const r=S.bookreq?.[id];await S.db.doc("bookreq/"+id).delete();audit("appt","رفض حجز من الموقع",{target:r?.name||"",info:r?`${dayShort(r.date)} ${r.hour}:00 · ${r.phone}`:""});toast("اترفض")}
let BOOKREQ_SEEN=null;
function bookReqNotify(o){const ids=Object.keys(o);if(BOOKREQ_SEEN===null){BOOKREQ_SEEN=new Set(ids);setTimeout(bookPushSync,3000);return}
  for(const id of ids)if(!BOOKREQ_SEEN.has(id)){BOOKREQ_SEEN.add(id);const r=o[id];if(r.notified)continue; // the first desk/owner screen that sees it tells everyone
    S.db.runTransaction(async tx=>{const ref=S.db.doc("bookreq/"+id),d=await tx.get(ref);if(!d.exists||d.data().notified)return false;tx.update(ref,{notified:Date.now()});return true}).then(ok=>{if(ok){const rs=recSid();pushTo(["owner",rs].filter(Boolean),"طلب حجز من الموقع",`${r.name} · ${r.kind==="new"?"كشف جديد":"متابع"} · ${dayShort(r.date)} ${r.hour}:00 · ${r.phone}`,"#tab=appts","bk-"+id,true,true)}}).catch(()=>{})}}
/* ---------- المتابعة: calls to make (owner + Reham). Stored as cfg/call_* so no new security rules are needed ---------- */
const CALL_WHY=["نحجز ميعاد","نسأل عليه","نفكّره بالتجديد","نرد على سؤال","أخرى"];
let CALLBOOK=null; // the call a booking is being made from; closed when that booking is saved
function callShowFrom(due){let d=addDays(due,-1);if(wday(d)===5)d=addDays(d,-1);return d} // a day before; Friday is off, so Thursday
function callsOpen(){return Object.values(S.calls||{}).filter(c=>c.status==="open"&&c.due)}
function callsDue(){const t=today();return callsOpen().filter(c=>t>=callShowFrom(c.due)).sort((a,b)=>a.due.localeCompare(b.due))}
function callWho(c){const p=c.patientId&&S.patients[c.patientId];return p?.name||c.name||c.phone||"—"}
function callChip(c){const t=today();if(c.status==="booked")return `<span class="chip c-ok">اتحجز${c.bookedFor?" "+esc(dayShort(c.bookedFor)):""}</span>`;if(c.status==="closed")return `<span class="chip c-mute">اتقفلت</span>`;
  return c.due<t?`<span class="chip c-bad">فات معادها ${esc(dayShort(c.due))}</span>`:c.due===t?`<span class="chip c-bad">النهارده</span>`:t>=callShowFrom(c.due)?`<span class="chip c-warn">${c.due===addDays(t,1)?"بكره":esc(dayShort(c.due))}</span>`:`<span class="chip c-mute">${esc(dayShort(c.due))}</span>`}
function callsBanner(){if(!isAdmin())return "";const L=callsDue();if(!L.length)return "";const t=today(),now=L.filter(c=>c.due<=t).length,soon=L.length-now;
  const parts=[now?`<b>${now}</b> النهارده${L.some(c=>c.due<t)?" (منهم اللي فات معادها)":""}`:"",soon?`<b>${soon}</b> ${(ds=>ds.length===1?(ds[0]===addDays(t,1)?"بكره":"يوم "+dayShort(ds[0])):"الأيام الجاية")([...new Set(L.filter(c=>c.due>t).map(c=>c.due))])}`:""].filter(Boolean).join(" و");
  return `<button class="note tap" data-act="sGo" data-k="calls" style="display:block;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit;border-color:var(--warn)">${ico("phone2")} محتاجين نكلم ${parts}<br><span class="sub">${L.slice(0,4).map(c=>esc((c.why==="أخرى"&&c.whyNote?c.whyNote:c.why||"نكلم")+" · "+callWho(c))).join(" — ")}${L.length>4?` و${L.length-4} كمان`:""}</span> <b style="color:var(--acc,#2b3f86)">دوس تشوفهم ›</b></button>`}
function callRow(c){const ph=c.phone||(c.patientId&&S.patients[c.patientId]?.phone)||"",wn=waNumber(ph);
  return `<div class="row" style="cursor:default"><span class="t">${esc(callWho(c))}${ph&&callWho(c)!==ph?` <span class="sub">· ${esc(ph)}</span>`:""}</span><span class="end">${callChip(c)}</span>
  <span class="m">${esc([c.src,c.via?"تبع "+c.via:"",c.patientId&&S.patients[c.patientId]?"عيان عندنا":""].filter(Boolean).join(" · "))}${c.topic?`<br>${esc(c.topic)}`:""}
  ${c.status==="open"?`<br>عشان: <b>${esc(c.why==="أخرى"&&c.whyNote?c.whyNote:c.why||"")}</b>${c.why!=="أخرى"&&c.whyNote?` · «${esc(c.whyNote)}»`:""}`:c.status==="closed"?`<br>مش هنكلمه تاني · السبب: ${esc(c.closeReason||"")}`:""}</span>
  <span class="bar" style="grid-column:1/-1;margin:4px 0 0">${ph?`<a class="btn sm" href="tel:${esc(digits(ph)||ph)}" style="gap:5px">${ico("phone2")}اتصل</a>`:""}${wn?`<a class="btn sm" href="https://wa.me/${wn}" target="_blank" rel="noopener" style="gap:5px">${ico("wa")}واتساب</a>`:""}${c.status==="open"?`<button class="btn sm teal" data-act="editCall" data-id="${c.id}">اتكلمنا ›</button>`:""}<button class="btn sm" data-act="fixCall" data-id="${c.id}">تعديل</button><button class="btn sm danger" data-act="delCall" data-id="${c.id}" data-confirm="تمسح المتابعة دي خالص؟">الغيها</button>${c.patientId&&S.patients[c.patientId]?`<button class="btn sm" data-act="openPatient" data-id="${c.patientId}">الملف</button>`:""}</span></div>`}
function vCalls(){const seg=S.ui.cseg||"due",t=today();
  const all=Object.values(S.calls||{}),due=callsDue(),next=callsOpen().filter(c=>t<callShowFrom(c.due)).sort((a,b)=>a.due.localeCompare(b.due)),done=all.filter(c=>c.status!=="open").sort((a,b)=>(b.closedAt||0)-(a.closedAt||0));
  const L=seg==="due"?due:seg==="next"?next:done;
  const tab=(k,l,n)=>`<button class="btn sm ${seg===k?"primary":""}" data-act="callSeg" data-k="${k}">${l}${n?` ${n}`:""}</button>`;
  return `<div class="panel"><div class="sec-title"><h2>المتابعة</h2><button class="btn primary sm" data-act="newCall">+ مكالمة</button></div>
  <p class="sub" style="margin:0">أي رقم كلّمنا أو هنكلّمه. المكالمة بتظهر فوق في «جلسات اليوم» قبل ميعادها بيوم (اللي يوم السبت بتظهر من الخميس) ويوم الميعاد، لحد ما تتقفل.</p>
  <div class="bar">${tab("due","النهارده وبكره",due.length)}${tab("next","الجاية",next.length)}${tab("done","اتقفلت",done.length)}</div>
  ${L.length?`<div class="list">${L.map(callRow).join("")}</div>`:`<div class="empty"><b>${seg==="due"?"مفيش مكالمات النهارده ولا بكره":seg==="next"?"مفيش مكالمات جاية":"مفيش مكالمات مقفولة"}</b>${seg==="due"?"لما حد يكلمنا سجّله من «+ مكالمة»، واختار نكلمه تاني إمتى.":""}</div>`}</div>`}
function nextWorkDay(d){d=addDays(d,1);return wday(d)===5?addDays(d,1):d}
function sheetCall(id,pid,fix){
  const c=id?S.calls?.[id]:{phone:pid?S.patients[pid]?.phone||"":"",name:pid?S.patients[pid]?.name||"":"",patientId:pid||null,src:pid?S.patients[pid]?.source||"":"",status:"open"};if(!c)return;
  const log=(c.log||[]).slice().reverse();
  openSheet(fix?`تعديل · ${callWho(c)}`:id?`متابعة · ${callWho(c)}`:"مكالمة جديدة",`
  <div class="grid2"><label class="f">الرقم<input id="c_phone" inputmode="tel" value="${esc(c.phone||"")}"></label><label class="f">الاسم (لو عرفناه)<input id="c_name" value="${esc(c.name||"")}"></label>
  <label class="f">جاي منين<select id="c_src">${sourceOptions(c.src||"")}</select></label><label class="f">تبع مين<input id="c_via" value="${esc(c.via||"")}" placeholder="مثلاً د. حبيبة، أو اسم اللي رشّحه"></label></div>
  <div class="note" id="c_pat" hidden></div>
  <label class="f">كان عايز إيه<input id="c_topic" value="${esc(c.topic||"")}" placeholder="مثلاً بيسأل على كشف ضهر وسعره"></label>
  ${fix?`<p class="sub" style="margin:0">ده لتصليح اللي اتكتب غلط: مش هيتسجل كمكالمة جديدة. ولو عايزها تختفي خالص دوس «الغيها خالص» تحت.</p>`:""}
  ${log.length?`<div class="note"><b>اللي حصل قبل كده</b>${log.map((x,i)=>`<br>${fix?`<button class="btn sm danger" data-act="delCallLog" data-id="${id}" data-i="${(c.log||[]).length-1-i}" data-confirm="تمسح السطر ده؟" style="padding:0 8px">✕</button> `:""}${esc(dayShort(new Date(x.at).toLocaleDateString("en-CA")))} · ${esc(staffName(x.by))}: ${esc(x.note||"")}${x.result==="again"?` ← نكلمه ${x.due?esc(dayShort(x.due)):""} عشان ${esc(x.why||"")}`:x.result==="no"?` ← مش هنكلمه تاني: ${esc(x.reason||"")}`:x.result==="booked"?" ← اتحجزله":""}`).join("")}</div>`:""}
  ${id&&!fix?`<label class="f">حصل إيه في المكالمة دي<input id="c_note" placeholder="مثلاً مردّش، أو قال هيشوف ويرد"></label>`:""}
  <span class="f" style="margin-bottom:-4px">نكلمه تاني؟</span>
  <div class="seg"><label><input type="radio" name="c_next" value="again" ${c.status==="open"&&id&&(fix||c.due)?"checked":""}> أيوه</label><label><input type="radio" name="c_next" value="no" ${c.status==="closed"?"checked":""}> لأ</label><label><input type="radio" name="c_next" value="booked" ${c.status==="booked"?"checked":""}> اتحجزله</label></div>
  <div id="c_again" class="grid2" hidden><label class="f">إمتى<input type="date" id="c_due" value="${esc(c.status==="open"&&c.due?c.due:nextWorkDay(today()))}" min="${today()}"></label>
    <label class="f">عشان إيه<select id="c_why">${CALL_WHY.map(w=>`<option ${w===(c.why||"نحجز ميعاد")?"selected":""}>${w}</option>`).join("")}</select></label>
    <label class="f" style="grid-column:1/-1">تفاصيل (اختياري)<input id="c_whynote" value="${esc(c.whyNote||"")}" placeholder="مثلاً قال كلموني بعد المرتب"></label>
    <p class="sub" id="c_when" style="margin:0;grid-column:1/-1"></p></div>
  <label class="f" id="c_nobox" hidden>السبب<input id="c_reason" value="${esc(c.closeReason||"")}" placeholder="مثلاً السعر غالي عليه، أو بعيد، أو راح مكان تاني"></label>
  <p class="sub" id="c_bookbox" hidden style="margin:0">لما تدوس حفظ هيفتح الحجز بالاسم والرقم، وأول ما الحجز يتحفظ المكالمة بتتقفل لوحدها.</p>
  <div class="err" id="formErr"></div><div class="bar"><button class="btn primary grow" data-act="saveCall" data-id="${id||""}" ${fix?'data-fix="1"':""}>حفظ</button>${id?`<button class="btn danger" data-act="delCall" data-id="${id}" data-confirm="تمسح المتابعة دي خالص؟">الغيها خالص</button>`:""}</div>`,
  root=>{const ph=root.querySelector("#c_phone"),pn=root.querySelector("#c_pat"),due=root.querySelector("#c_due"),wh=root.querySelector("#c_when");
    const upd=()=>{const n=radio("c_next");root.querySelector("#c_again").hidden=n!=="again";root.querySelector("#c_nobox").hidden=n!=="no";root.querySelector("#c_bookbox").hidden=n!=="booked";
      const p=c.patientId&&S.patients[c.patientId]||phoneTaken(ph.value);pn.hidden=!p;if(p)pn.innerHTML=`الرقم ده بتاع <b>${esc(p.name)}</b> (عيان عندنا). <button class="btn sm" data-act="openPatient" data-id="${p.id}">افتح ملفه</button>`;
      const d=due.value;wh.textContent=d?(wday(d)===5?"الجمعة أجازة. ":"")+(callShowFrom(d)<=today()?"هتظهر في التنبيه من النهارده.":`هتظهر في التنبيه من ${dayShort(callShowFrom(d))}، ويوم ${dayShort(d)}.`):""};
    root.querySelectorAll('input[name="c_next"]').forEach(x=>x.addEventListener("change",upd));ph.addEventListener("input",upd);due.addEventListener("change",upd);upd()});
}
async function saveCall(id,fix){
  const c0=id?S.calls?.[id]:null,phone=nd(val("c_phone")).trim(),name=val("c_name").trim(),next=radio("c_next");
  if(digits(phone).length<8&&!c0?.patientId)return setErr("اكتب الرقم");if(!next)return setErr("اختار: نكلمه تاني، لأ، ولا اتحجزله");
  const p=c0?.patientId&&S.patients[c0.patientId]||phoneTaken(phone),note=id?val("c_note").trim():"";
  const body={kind:"call",phone,name:name||p?.name||"",patientId:p?.id||null,src:val("c_src"),via:val("c_via").trim(),topic:val("c_topic").trim()};
  const e={at:Date.now(),by:S.mySid,note:note||(id?"":"أول مكالمة"),result:next};
  if(next==="again"){const due=val("c_due");if(!due)return setErr("اختار نكلمه يوم إيه");if(due<today())return setErr("اليوم ده عدّى");const why=val("c_why"),wn=val("c_whynote").trim();if(why==="أخرى"&&!wn)return setErr("اكتب عشان إيه");
    Object.assign(body,{status:"open",due,why,whyNote:wn,closeReason:""});Object.assign(e,{due,why:why==="أخرى"?wn:why})}
  else if(next==="no"){const r=val("c_reason").trim();if(!r)return setErr("اكتب السبب");Object.assign(body,{status:"closed",closeReason:r,closedAt:Date.now(),due:null});e.reason=r}
  else Object.assign(body,{status:"open",due:today(),why:"نحجز ميعاد",whyNote:"",closeReason:""});
  const cid=id||"call_"+randId();
  if(!id)Object.assign(body,{createdAt:Date.now(),by:S.mySid});
  if(!fix&&(next!=="booked"||!id||note))body.log=[...(c0?.log||[]),e];
  if(fix&&next==="no")body.closedAt=c0?.closedAt||Date.now();
  await S.db.doc("cfg/"+cid).set(body,{merge:true});
  if(next==="booked"){sheetAppt(null,body.patientId||undefined);CALLBOOK=cid;
    if(!body.patientId){const i=document.getElementById("ap_pat"),f=document.getElementById("ap_phone"),s=document.getElementById("ap_src");if(i){i.value=body.name||body.phone;i.dispatchEvent(new Event("input"))}if(f){f.value=body.phone;f.dispatchEvent(new Event("input"))}if(s&&body.src)s.value=body.src}
    toast("كمّل الحجز");return}
  closeSheet();toast(next==="again"?"اتحفظ، وهيظهر في التنبيه في معاده":"اتقفلت")}
async function callBookedHook(pat,date,time){if(!CALLBOOK)return;const cid=CALLBOOK;CALLBOOK=null;const c=S.calls?.[cid];
  try{await S.db.doc("cfg/"+cid).set({status:"booked",bookedFor:date,bookedAt:time,patientId:pat?.id||c?.patientId||null,name:c?.name||pat?.name||"",closedAt:Date.now(),due:null,log:[...(c?.log||[]),{at:Date.now(),by:S.mySid,note:`اتحجزله ${dayShort(date)} ${tShow(time)}`,result:"booked"}]},{merge:true})}catch(e){console.warn(e)}}
/* ---------- search (owner + reception): one box for patients, money, expenses, staff and the app's sections ---------- */
const SEARCH_SECTIONS=[
  {k:"sessions",t:"جلسات اليوم",w:"جلسات جلسه النهارده اليوم"},
  {k:"appts",t:"الحجز",w:"حجز حجوزات مواعيد ميعاد"},
  {k:"patients",t:"المرضى والكشف",w:"مرضي مريض عيان عيانين كشف"},
  {k:"calls",t:"المتابعة",w:"متابعه مكالمات مكالمه اتصال تليفونات نكلم"},
  {k:"ext",t:"الدكاترة من بره",w:"دكاتره بره خزنه منه"},
  {k:"att",t:"الحضور",w:"حضور انصراف اتصراف غياب تاخير شيفت اجازه"},
  {k:"myatt",t:"حضوري",w:"حضوري حضور انصراف اتصراف"},
  {k:"mypay",t:"مرتبي",w:"مرتبي مرتب قبض"},
  {k:"reports",h:"المصروفات",t:"المصروفات",w:"مصروف مصروفات مصاريف ايجار كهربا مستلزمات اعلانات"},
  {k:"reports",h:"المرتبات",t:"المرتبات",w:"مرتب مرتبات رواتب قبض نسبه نسبة اوفر تايم",owner:1},
  {k:"reports",t:"الحسابات",w:"حسابات ايراد دخل خرج خزنه تقفيل شهر"},
  {k:"audit",t:"سجل التعديلات",w:"سجل تعديلات مين عدل"},
  {k:"settings",t:"الإعدادات",w:"اعدادات باكدج باكدجات اسعار انواع جلسات"},
  {act:"debts",t:"اللي عليهم فلوس",w:"ديون عليهم فلوس متاخرات فلوس"},
  {act:"expAna",t:"تحليل المصروفات",w:"تحليل مصروفات عاليه مصاريف",owner:1}];
function qn(s){return normName(s).toLowerCase()}
function sheetSearch(){
  openSheet("دوّر على أي حاجة",`<input id="q_in" type="search" enterkeyhint="search" autocomplete="off" placeholder="اسم عيان، تليفون، مبلغ، مصروف، مرتبات، حضور…" value="${esc(S.ui.sq||"")}" style="width:100%">
  <div id="q_res" style="display:grid;gap:12px"></div>`,root=>{const i=root.querySelector("#q_in"),r=root.querySelector("#q_res");
    const go=()=>{S.ui.sq=i.value;r.innerHTML=searchHtml(i.value)};i.addEventListener("input",go);go();i.focus();if(i.value)i.select()});
}
function searchRefresh(){const i=document.getElementById("q_in"),r=document.getElementById("q_res");if(i&&r)r.innerHTML=searchHtml(i.value)}
function searchHtml(q){
  const n=qn(q).trim(),digits=nd(q).replace(/\D/g,""),isNum=/^[\d\s,.]+$/.test(nd(q).trim())&&digits.length>0,amt=isNum?num(q):0;
  if(n.length<2&&!isNum)return `<p class="sub" style="margin:0">اكتب حرفين على الأقل: اسم عيان أو تليفونه، مبلغ (مثلاً 4800)، بند مصروف، أو اسم قسم زي «مرتبات» و«حضور».</p>`;
  const owner=S.role==="owner",tabs=new Set(tabsFor().map(x=>x[0])),has=s=>qn(s).includes(n),G=[];
  const grp=(title,rows,max=8)=>{if(!rows.length)return;G.push(`<div><h3 style="margin:0 0 6px;font-size:15px">${title} <span class="sub">(${rows.length})</span></h3><div class="list">${rows.slice(0,max).join("")}</div>${rows.length>max?`<p class="sub" style="margin:4px 0 0">و ${rows.length-max} كمان. كمّل الكلمة عشان تقلّلهم.</p>`:""}</div>`)};
  const row=(act,id,t,end,m,extra="")=>`<button class="row" data-act="${act}" data-id="${esc(id)}" ${extra}><span class="t">${t}</span><span class="end">${end||""}</span><span class="m">${m||""}</span><span></span></button>`;
  const byDate=(a,b)=>((b.date||"")+(b.time||"")).localeCompare((a.date||"")+(a.time||""));
  if(!isNum)grp("أقسام",SEARCH_SECTIONS.filter(s=>(!s.owner||owner)&&(s.act||tabs.has(s.k))&&(qn(s.t+" "+s.w).includes(n)||qn(s.w).split(" ").some(w=>w.length>2&&n.includes(w)))).map(s=>s.act?row(s.act,s.act==="expAna"?today().slice(0,7):"",esc(s.t),"›",""):row("sGo","",esc(s.t),"›","",`data-k="${s.k}" data-h="${esc(s.h||"")}"`)));
  const bal=balances();
  grp("المرضى",patientsSorted().filter(p=>has(p.name||"")||(digits.length>=3&&nd(p.phone||"").replace(/\D/g,"").includes(digits))).map(p=>row("openPatient",p.id,esc(p.name),balChip(bal[p.id]),esc(p.phone||""))));
  if(owner)grp("الفريق",Object.values(S.staff).filter(s=>s.active!==false&&has(s.name||"")).map(s=>`<div class="row" style="cursor:default"><span class="t">${esc(s.name)}</span><span class="end bar"><button class="btn sm" data-act="sGo" data-k="att">الحضور</button><button class="btn sm" data-act="sGo" data-k="reports" data-h="المرتبات">المرتب</button><button class="btn sm" data-act="editStaff" data-id="${s.id}">بياناته</button></span><span class="m">${esc(ROLE_NAMES[s.role]||"")}</span><span></span></div>`));
  grp("المتابعة",Object.values(S.calls||{}).filter(c=>has([c.name,c.topic,c.via,c.closeReason].filter(Boolean).join(" "))||(digits.length>=3&&nd(c.phone||"").replace(/\D/g,"").includes(digits))).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)).map(c=>row("editCall",c.id,esc(callWho(c)),callChip(c),esc([c.phone,c.topic].filter(Boolean).join(" · ")))),5);
  const mth=x=>METHODS[x]||"كاش";
  grp("الدفعات",Object.values(S.payments).filter(p=>isNum?Math.round(num(p.amount))===Math.round(amt):has([p.patientName,p.payerName,p.note].filter(Boolean).join(" "))).sort(byDate).map(p=>row("editPay",p.id,esc(p.patientName||p.payerName||"—"),`<span class="money">${money(p.amount)}</span>`,`${esc(p.date||"")} · ${p.kind==="discount"?"خصم":mth(p.method)}${p.note?" · "+esc(p.note):""}`)));
  grp("المصروفات",Object.values(S.expenses).filter(x=>isNum?Math.round(num(x.amount))===Math.round(amt):has((x.category||"")+" "+(x.note||""))).sort(byDate).map(x=>row("editExp",x.id,esc(x.category||"مصروف"),`<span class="money">${money(x.amount)}</span>`,`${esc(x.date||"")}${x.note?" · "+esc(x.note):""}`)));
  if(!isNum){
    grp("الحجوزات الجاية",Object.values(S.appts).filter(a=>(a.date||"")>=today()&&!["cancelled","noshow"].includes(a.status)&&shownAppt(a)&&has(a.patientName||"")).sort((a,b)=>-byDate(a,b)).map(a=>row("editAppt",a.id,esc(a.patientName),esc(tShow(a.time)),`${esc(dayLabel(a.date))} · ${esc(a.kind==="exam"?"كشف":(a.typeName||"جلسة"))}`)),5);
    grp("الجلسات",Object.values(S.visits).filter(v=>has(v.patientName||"")).sort(byDate).map(v=>row("editVisit",v.id,esc(v.patientName),v.packId?`<span class="chip c-teal">باكدج</span>`:`<span class="money">${money(v.net||0)}</span>`,`${esc(dayLabel(v.date))} · ${esc(v.typeName||"جلسة")} · ${esc(staffName(v.doctorId))}`)),5);
  }
  const older=[2,3,4,5,6,7].map(k=>prevMonth(today().slice(0,7),k)).filter(m=>!S.loadedMonths[m]);
  const more=older.length?`<button class="btn sm" data-act="sMore">دوّر كمان في الشهور اللي فاتت (لحد ${esc(monthLabel(older[older.length-1]))})</button>`:"";
  return (G.length?G.join(""):`<div class="empty"><b>مفيش حاجة بالاسم ده</b>جرّب جزء من الاسم، أو من غير همزة.</div>`)+`<p class="sub" style="margin:0">الدفعات والمصروفات والجلسات بتتدوّر في الشهر ده واللي قبله${Object.values(S.loadedMonths).some(x=>x===true)?" والشهور اللي اتحمّلت":""}.</p>${more}`;
}
const val=id=>{const e=document.getElementById(id);return e?e.value:""};
const radio=n=>document.querySelector(`input[name="${n}"]:checked`)?.value;
let AGAIN=false,AGBTN=null;const AG_RE=/(دوست|دوس) (حفظ )?تاني/;
function setErr(msg){AGAIN=AG_RE.test(msg||"");if(AGAIN)msg=msg.replace(AG_RE,"$1 «احفظ كده»");if(AGAIN&&AGBTN?.__go)return;
  const e=document.getElementById("formErr");if(e){e.textContent=msg||"";if(AGAIN&&AGBTN){const b=document.createElement("button"),src=AGBTN;b.className="btn primary";b.style.cssText="display:block;margin-top:8px;width:100%";b.textContent="احفظ كده";b.onclick=ev=>{ev.stopPropagation();src.click()};e.append(b)}if(msg)try{e.scrollIntoView({block:"nearest",behavior:"smooth"})}catch(x){}}if(msg)toast(msg)}
async function guard(btn,fn,n=0){
  if(btn.disabled)return;if(btn.__ag)btn.__go=true;btn.__ag=false;AGAIN=false;AGBTN=btn;btn.disabled=true;
  const p=Promise.resolve().then(fn);
  try{
    const r=await Promise.race([p.then(()=>"ok"),new Promise(res=>setTimeout(()=>res("slow"),6000))]);
    if(r==="slow"&&!navigator.onLine){closeSheet();toast("مفيش نت. اللي سجلته هيتحفظ لوحده أول ما النت يرجع.")}
    await p;
  }catch(e){console.error(e);setErr(e?.code==="permission-denied"?"معندكش صلاحية تعمل ده.":e?.code==="resource-exhausted"?"الاستخدام المجاني لليوم خلص. جرب بكره أو فعّل خطة Blaze.":"حصلت مشكلة في الحفظ، جرب تاني.")}
  finally{btn.disabled=false}
  if(AGAIN){if(btn.__go&&n<6)return guard(btn,fn,n+1);btn.__ag=true;return}btn.__go=false;
}
/* our own doctors only do physio: a session with no type set is علاج طبيعي (outside doctors still pick theirs) */
function physioId(){return (S.types.find(t=>/علاج\s*طبيعي/.test(t.name||""))||{}).id||""}
function ourDoc(sid){return !!sid&&!extById(sid)}
function defType(sid,typeId){return typeId||(ourDoc(sid)?physioId():"")}
document.addEventListener("change",e=>{const id=e.target.id;const tsel={ap_doc:"ap_type",w_doc:"w_type"}[id];
  if(tsel){const t=document.getElementById(tsel);if(t&&(!t.value||t.dataset.auto==="1")){t.value=defType(e.target.value,"");t.dataset.auto="1";t.dispatchEvent(new Event("change",{bubbles:true}))}}
  else if((id==="ap_type"||id==="w_type")&&e.isTrusted)e.target.dataset.auto=""},true);
function typeOptions(sel){return `<option value="">اختار نوع الجلسة</option>`+S.types.map(t=>`<option value="${t.id}" ${t.id===sel?"selected":""}>${esc(t.name)}</option>`).join("")}
function compSeg(name,v){return `<div class="seg"><label><input type="radio" name="${name}" value="full" ${v!=="half"?"checked":""}> حالة كاملة</label><label><input type="radio" name="${name}" value="half" ${v==="half"?"checked":""}> نص حالة <span class="sub">(مكملهاش أو حد ساعد)</span></label></div>`}
function sourceOptions(sel){return `<option value="">اختار</option>`+SOURCES.map(s=>`<option ${s===sel?"selected":""}>${s}</option>`).join("")}
function patientPicker(id,current){return `<input id="${id}" list="${id}_dl" value="${esc(current||"")}" placeholder="اكتب اسم الحالة" autocomplete="off"><datalist id="${id}_dl">${patientsSorted().map(p=>`<option value="${esc(pLabel(p))}"></option>`).join("")}</datalist>`}
function normName(n){return nd(n||"").trim().replace(/\s+/g," ").replace(/[أإآ]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/[ًٌٍَُِّْـ]/g,"")}
function digits(x){return nd(x||"").replace(/\D/g,"").replace(/^(002|2)(?=01)/,"")}
function findPatient(v){v=(v||"").trim();if(!v)return null;const ps=patientsSorted();
  return ps.find(p=>pLabel(p)===v)||ps.find(p=>p.name===v)||(()=>{const n=normName(v),m=ps.filter(p=>normName(p.name)===n);return m.length===1?m[0]:null})()||null}
function sameName(name,exceptId){const n=normName(name);return n?Object.values(S.patients).filter(p=>p.id!==exceptId&&normName(p.name)===n):[]}
function newPatientFields(prefix){return `<div id="${prefix}_new" class="grid2" hidden><div class="note" style="grid-column:1/-1">حالة جديدة. هيتعمل لها ملف، وتقدر تكمّل شيت الكشف بعدين من «المرضى».</div><div class="note" id="${prefix}_match" style="grid-column:1/-1;border-color:var(--warn)" hidden></div><label class="f">الموبايل<input id="${prefix}_phone" inputmode="tel"></label><label class="f">عرف المركز منين<select id="${prefix}_src">${sourceOptions("")}</select></label></div>`}
function watchNewPatient(prefix,inputId){const i=document.getElementById(inputId),ph=document.getElementById(prefix+"_phone"),note=document.getElementById(prefix+"_match");
  const upd=()=>{const isNew=!!(i.value.trim()&&!findPatient(i.value));document.getElementById(prefix+"_new").hidden=!isNew;if(!note)return;
    const byPhone=isNew&&phoneTaken(ph?.value),byName=isNew?sameName(i.value):[];
    note.hidden=!(byPhone||byName.length);note.innerHTML=byPhone?`الرقم ده متسجل لـ <b>${esc(pLabel(byPhone))}</b>، فالجلسة هتتسجل على ملفه، مش ملف جديد.`:byName.length?`فيه ملف بنفس الاسم تقريباً: ${byName.map(p=>`<b>${esc(pLabel(p))}</b>`).join("، ")}. لو هو نفس الشخص اختاره من القايمة.`:""};
  i.addEventListener("input",upd);if(ph)ph.addEventListener("input",upd);upd()}
async function ensurePatient(v,phone,src){
  const p=findPatient(v)||phoneTaken(phone);if(p)return{id:p.id,name:p.name}; // same name or same phone → the same file, never a second one
  const name=v.trim();const ref=S.db.collection("patients").doc();
  const b=S.db.batch();
  b.set(ref,{name,phone:nd(phone||"").trim(),source:src||"",examDate:today(),createdAt:Date.now(),charged:0,paid:0,count:0,payer:payerFor(name)?.id||""});
  b.set(S.db.doc("pdir/"+ref.id),{name});
  await b.commit();
  return{id:ref.id,name};
}
/* ---------- money, discounts, packages ---------- */
/* علاج طبيعي / تيكار / شوك ويف: a single session is priced by how many body parts (1–3); only the owner and Reham set it */
const DEF_PARTS={1:500,2:750,3:1000};
/* the price of one session of a type that isn't priced by body parts: what's set in the session types, otherwise the clinic's known prices
   (lymphedema session 800, lymphedema exam 600) */
function singleDefault(tid,exam){if(!tid)return exam?(num(S.cfg?.examPrice)||500):null;const set=num(S.single?.[tid]);if(set)return set;const n=typeName(tid)||"";
  if(/ليمف/.test(n))return exam||/كشف/.test(n)?600:800;return exam?(num(S.cfg?.examPrice)||500):null}
function partsType(tid){return !!tid&&/علاج\s*طبيعي|تي?كار|tecar|شوك|shock/i.test(typeName(tid)||"")}
function isPhysio(tid){return /علاج\s*طبيعي/.test(typeName(tid)||"")}
function partsPrice(tid,n){const c=S.parts?.[tid];return num(c?.[n])||(isPhysio(tid)?DEF_PARTS[n]:null)||null} // TECAR / shockwave: no price until the owner sets one → typed by hand
function partsOfName(n){n=nd(n||"");return /عضوين|(^|\D)2\s*(عضو|أعضاء|اعضاء)/.test(n)?2:/(^|\D)3\s*(عضو|أعضاء|اعضاء)|(تلات|ثلاث)(ة)?\s*(أعضاء|اعضاء)/.test(n)?3:1}
function partsTxt(n){return n==2?"عضوين":n==3?"3 أعضاء":"عضو واحد"}
function moneyFields(prefix,v){
  return `<div id="${prefix}_packbox" data-parts="${v?.parts||""}"></div>
  <div id="${prefix}_money" style="display:grid;gap:10px"><div class="grid2">
    <label class="f">السعر<input id="${prefix}_price" inputmode="decimal" value="${v.price??""}"></label>
    <label class="f">خصم<span style="display:flex;gap:6px"><input id="${prefix}_disc" inputmode="decimal" value="${v.discount||""}" placeholder="0"><select id="${prefix}_dmode" style="width:auto" aria-label="نوع الخصم"><option value="amount">مبلغ</option><option value="final">السعر بعد الخصم</option></select></span></label>
    <label class="f">دفع كام دلوقتي<input id="${prefix}_paid" inputmode="decimal" value="${v.paid??""}"></label>
    <label class="f">طريقة الدفع<select id="${prefix}_method"><option value="cash" ${!["instapay","visa"].includes(v.method)?"selected":""}>كاش</option><option value="instapay" ${v.method==="instapay"?"selected":""}>InstaPay</option><option value="visa" ${v.method==="visa"?"selected":""}>فيزا</option></select></label>
  </div>
  <label class="f" id="${prefix}_dreasonbox" hidden>سبب الخصم (لازم)<input id="${prefix}_dreason" value="${esc(v.discountReason||"")}" placeholder="مثلاً قريب حد من الفريق، أو عرض الشهر"></label>
  <div class="seg" id="${prefix}_dfixbox" hidden><label><input type="radio" name="${prefix}_dfix" value="once" style="width:auto" checked> الخصم ده المرة دي بس</label><label><input type="radio" name="${prefix}_dfix" value="fix" style="width:auto"> خصم ثابت على ${prefix==="k"?"كل باكدج يشتريه":"كل جلسة منفردة"}</label></div>
  <div class="note" id="${prefix}_sum"></div></div>`;
}
function discFrom(prefix,price){const x=num(val(prefix+"_disc"));if(!x)return 0;return val(prefix+"_dmode")==="final"?Math.max(0,price-x):Math.min(price,x)}
function wireMoney(prefix,typeSel){
  const f=k=>document.getElementById(prefix+"_"+k);
  const upd=()=>{const price=num(f("price").value);const disc=discFrom(prefix,price);const net=Math.max(0,price-disc);const paid=num(f("paid").value);const d=net-paid;
    f("dreasonbox").hidden=!disc;const fb=f("dfixbox");if(fb)fb.hidden=!disc;
    f("sum").innerHTML=`${disc?`خصم <b>${money(disc)}</b> · `:""}الصافي <b>${money(net)}</b> · ${d>0?`يفضل عليه <b style="color:var(--bad)">${money(d)}</b>`:d<0?`زيادة <b style="color:var(--ok)">${money(-d)}</b> تتحسب له رصيد`:"مدفوع بالكامل"}`};
  ["price","disc","paid"].forEach(k=>f(k).addEventListener("input",upd));f("dmode").addEventListener("change",upd);
  if(typeSel){const t=document.getElementById(typeSel);t.addEventListener("change",()=>{const p=S.prices[t.value];if(p!=null){f("price").value=p;if(!f("paid").value)f("paid").value=p}upd()})}
  upd();
}
function selectedPack(prefix){const pat=findPatient(val(prefix+"_pat"));const id=val(prefix+"_pack");return (S.patients[pat?.id]?.packs||[]).find(k=>k.id===id)}
function readMoney(prefix){
  const py=document.getElementById(prefix+"_payer");
  if(py&&!document.getElementById(prefix+"_usepack")?.checked){const P=payerById(py.value);if(P)return{price:P.price,discount:0,net:P.price,paid:0,method:"",discountReason:"",packId:null,packName:"",packValue:0,payerId:P.id,payerName:P.name}}
  if(document.getElementById(prefix+"_usepack")?.checked){const pk=selectedPack(prefix);if(!pk)return{_err:"اختار الباكدج"};
    return{price:0,discount:0,net:0,paid:0,method:"",discountReason:"",packId:pk.id,packName:pk.name,packValue:Math.round((pk.price||0)/(pk.sessions||1)),packPay:num(val(prefix+"_kpay")),packPayMethod:val(prefix+"_kmethod")||"cash",pendRenew:false}}
  if(document.getElementById(prefix+"_pendseg")){const r=radio(prefix+"_pend");if(!r)return{_err:"الباكدج بتاعه خلص: اختار «مستنية التجديد» ولا «جلسة منفردة»"};
    if(r==="pend")return{price:0,discount:0,net:0,paid:0,method:"",discountReason:"",packId:null,packName:"",packValue:0,pendRenew:true}}
  const price=num(val(prefix+"_price")),discount=discFrom(prefix,price);const parts=document.getElementById(prefix+"_partsseg")?(+radio(prefix+"_parts")||1):null;
  return{price,discount,net:Math.max(0,price-discount),paid:num(val(prefix+"_paid")),method:val(prefix+"_method"),discountReason:discount?val(prefix+"_dreason").trim():"",packId:null,packName:"",packValue:0,parts,...(prefix==="k"?{}:{pendRenew:false})};
}
function moneyError(m){return m._err||(m.discount&&!m.discountReason?"اكتب سبب الخصم":"")}
/* he had a package of this type (and no fixed per-session price): when it runs out, his sessions wait for the renewal instead of turning single by themselves */
function packPatient(pid,tid){const p=S.patients[pid];if(!p||(tid&&p.rates?.[tid]!=null))return false;return (p.packs||[]).some(k=>!k.refund&&(!tid||!k.typeId||k.typeId===tid))}
/* sessions he had since his last package of this type ran out (waiting for the renewal, or already single): the next package starts counting from them */
function lastPackDay(pid,tid){const p=S.patients[pid];const ks=(p?.packs||[]).filter(k=>!tid||!k.typeId||k.typeId===tid);if(!ks.length)return "";const ids=new Set(ks.map(k=>k.id));
  const vd=Object.values(S.visits).filter(v=>v.patientId===pid&&ids.has(v.packId)).map(v=>v.date||"").sort().pop()||"";return vd||ks.map(k=>k.date||"").sort().pop()||""}
function afterPack(pid,tid,upTo,excludeId){const d0=lastPackDay(pid,tid);return Object.values(S.visits).filter(v=>v.id!==excludeId&&v.patientId===pid&&!v.packId&&!v.payerId&&!isExamVisit(v)&&(!tid||!v.typeId||v.typeId===tid)&&(v.date||"")>d0&&(!upTo||(v.date||"")<=upTo)).sort((a,b)=>(a.date||"").localeCompare(b.date||""))}
function pendPrice(pid,tid){const p=S.patients[pid];if(!tid)return null;return p?.rates?.[tid]??(partsType(tid)?partsPrice(tid,lastParts(pid,tid)):singleDefault(tid))}
function pendingVisits(pid){return Object.values(S.visits).filter(v=>v.patientId===pid&&v.pendRenew&&!v.packId).sort((a,b)=>(a.date||"").localeCompare(b.date||""))}
function activePacks(pid,keepId){return (S.patients[pid]?.packs||[]).filter(k=>(k.used||0)<k.sessions||k.id===keepId)}
function packsFor(pid,typeId,keepId){return activePacks(pid,keepId).filter(k=>!typeId||!k.typeId||k.typeId===typeId||k.id===keepId)} // a package only serves its own session type
function packOwed(k){return k&&k.paid!=null?Math.round((k.price||0)-(k.paid||0)):null}
function packMoneyChip(k){const o=packOwed(k);return o==null?"":o>0?`<span class="chip c-bad">عليه ${money(o)}</span>`:o<0?`<span class="chip c-ok">ليه ${money(-o)}</span>`:`<span class="chip c-ok">مدفوعة كلها</span>`}
function patBalChip(pid){const p=S.patients[pid];if(!p)return "";const d=Math.round((p.charged||0)-(p.paid||0));return d>0?`<span class="chip c-bad">عليه ${money(d)}</span>`:d<0?`<span class="chip c-ok">ليه ${money(-d)}</span>`:`<span class="chip c-ok">حسابه خالص</span>`}
function wirePack(prefix,cur,typeSel){ // pick the session type first; the patient's package of that type is used, otherwise it's a single paid session
  const box=document.getElementById(prefix+"_packbox"),moneyEl=document.getElementById(prefix+"_money"),pick=document.getElementById(prefix+"_pat"),tsel=typeSel&&document.getElementById(typeSel);
  const prIn=document.getElementById(prefix+"_price");if(prIn)prIn.addEventListener("input",e=>{if(e.isTrusted)prIn.dataset.auto=""}); // typed by hand: keep it
  const dIn=document.getElementById(prefix+"_disc");if(dIn)dIn.addEventListener("input",e=>{if(e.isTrusted)dIn.dataset.auto=""});
  const packOpt=(k,tid)=>{const o=packOwed(k);return `<option value="${k.id}" ${k.id===cur?.packId?"selected":""}>${esc(packTitle(k))}${tid&&k.typeId&&k.typeId!==tid?` (${esc(typeName(k.typeId))})`:""} · فاضل ${k.sessions-(k.used||0)} من ${k.sessions}${o>0?` · عليه ${money(o)}`:o===0?" · خالص":""}</option>`};
  const packSeg=(L,tid,on)=>`<div class="seg"><label><input type="checkbox" id="${prefix}_usepack" style="width:auto" ${on?"checked":""}> الجلسة دي من الباكدج</label><select id="${prefix}_pack" style="flex:1 1 200px">${L.map(k=>packOpt(k,tid)).join("")}</select></div>
    <div id="${prefix}_kpaybox" class="grid2"><label class="f">دفع دلوقتي على الباكدج (لو دفع)<input id="${prefix}_kpay" inputmode="decimal" placeholder="0"></label><label class="f">طريقة الدفع<select id="${prefix}_kmethod"><option value="cash">كاش</option><option value="instapay">InstaPay</option><option value="visa">فيزا</option></select></label></div>`;
  const wireUse=()=>{const cb=document.getElementById(prefix+"_usepack");if(!cb)return;
    const keep=cur&&!cur.packId&&!cur.payerId&&(cur.paid||0)>0; // a single session that was paid, now put on a package
    if(keep)document.getElementById(prefix+"_kpaybox").insertAdjacentHTML("afterend",`<div class="note" id="${prefix}_keepbox">الـ <b>${money(cur.paid)}</b> اللي اتدفعوا في الجلسة دي (${esc(METHODS[cur.method]||"كاش")} يوم ${esc(dmy(cur.date))}) هيفضلوا في يومهم، بس يبقوا دفعة على الباكدج.
      <label id="${prefix}_dupbox" style="display:block;margin-top:6px"><input type="checkbox" id="${prefix}_dupre" style="width:auto"> دي نفس الفلوس المكتوبة «دفع قبل السيستم» في الباكدج، متتحسبش مرتين</label></div>`);
    const pg=document.getElementById(prefix+"_pendseg"),pendOn=()=>!!pg&&!cb.checked&&radio(prefix+"_pend")!=="single";
    const sync=()=>{moneyEl.hidden=cb.checked||pendOn();document.getElementById(prefix+"_kpaybox").hidden=!cb.checked;const ps=document.getElementById(prefix+"_singlebox");if(ps)ps.hidden=cb.checked||pendOn();if(pg)pg.hidden=cb.checked;
      const kb=document.getElementById(prefix+"_keepbox");if(kb){kb.hidden=!cb.checked;const k=selectedPack(prefix),db=document.getElementById(prefix+"_dupbox");db.hidden=!(k?.prePaid>0);document.getElementById(prefix+"_dupre").checked=!!(k?.prePaid>=cur.paid)}};
    cb.addEventListener("change",sync);document.getElementById(prefix+"_pack")?.addEventListener("change",sync);if(pg)pg.querySelectorAll(`input[name="${prefix}_pend"]`).forEach(r=>r.addEventListener("change",sync));sync()};
  const pendSeg=(head)=>{const pv=cur&&!cur.packId&&!cur.pendRenew&&!cur.exam?"single":"pend";
    return `<div class="note" id="${prefix}_pendseg" style="display:grid;gap:6px"><b>${head}</b><label><input type="radio" name="${prefix}_pend" value="pend" style="width:auto" ${pv==="pend"?"checked":""}> مستنية التجديد: من غير فلوس دلوقتي، ولما يجدد تتحسب أول جلسة في الباكدج الجديد (أو تخليها منفردة بعدين)</label><label><input type="radio" name="${prefix}_pend" value="single" style="width:auto" ${pv==="single"?"checked":""}> جلسة منفردة بسعرها</label></div>`};
  const draw=()=>{const pat=findPatient(pick.value);const tid=tsel?tsel.value:"";const list=pat?packsFor(pat.id,tid,cur?.packId):[];
    const others=pat&&!cur?.exam?activePacks(pat.id,cur?.packId).filter(k=>!list.includes(k)):[]; // his other open packages: a session he took inside a package but booked as single
    const P=pat?payerOf(pat.id):null;
    if(!list.length&&P){box.innerHTML=`<div class="note">الجلسة دي على حساب <b>${esc(P.name)}</b> بـ ${money(P.price)}، والفلوس بتتاخد من الجهة بالفاتورة.</div><input type="hidden" id="${prefix}_payer" value="${P.id}">`;moneyEl.hidden=true;return}
    /* a single session always comes with its price: his own price per session, or by body parts (500 one part, 750 two, 1000 three), an exam 500.
       Less is a discount written next to it, never an empty price */
    const rate=pat&&tid?S.patients[pat.id]?.rates?.[tid]:null,pt=isAdmin()&&partsType(tid)&&!cur?.exam,examP=cur?.exam?singleDefault(tid,true):null,typeP=!pt&&!cur?.exam?singleDefault(tid):null;
    const singleHtml=()=>!pat||!tid?"":`<div id="${prefix}_singlebox">${pt?`<div class="seg" id="${prefix}_partsseg"><span class="sub">عدد الأعضاء:</span>${[1,2,3].map(n=>`<label><input type="radio" name="${prefix}_parts" value="${n}" ${n===(+box.dataset.parts||lastParts(pat.id,tid)||1)?"checked":""}> ${partsTxt(n)}${rate==null&&partsPrice(tid,n)?` · ${money(partsPrice(tid,n))}`:""}</label>`).join("")}</div>${rate==null&&!partsPrice(tid,1)?`<p class="sub" style="margin:0">سعر ${esc(typeName(tid))} بعدد الأعضاء لسه متحددش، اكتب السعر تحت بإيدك.</p>`:""}`:""}
      ${rate!=null?`<div class="note">${esc(typeName(tid))} بالجلسة للمريض ده: سعر الجلسة <b>${money(rate)}</b>. اكتب دفع كام، والباقي بيتحسب عليه.</div>`:examP?`<div class="note">الكشف بـ <b>${money(examP)}</b>. لو فيه خصم اكتبه في خانة الخصم.</div>`:typeP?`<div class="note">${esc(typeName(tid))} بـ <b>${money(typeP)}</b>. لو فيه خصم اكتبه في خانة الخصم.</div>`:pt?"":`<div class="note">مفيش سعر محدد لـ ${esc(typeName(tid))}، فاكتب سعر الجلسة تحت. وتقدر تحدده مرة واحدة من الإعدادات ← أنواع الجلسات.</div>`}</div>`;
    const wireSingle=()=>{if(!pat||!tid)return;const pr=document.getElementById(prefix+"_price");const put=(v,force)=>{if(pr&&v&&(force||!pr.value||pr.dataset.auto==="1")){pr.value=v;pr.dataset.auto="1";pr.dispatchEvent(new Event("input"))}};
      if(rate!=null)put(rate);else if(examP)put(examP);else if(typeP)put(typeP);
      else if(pt){const setP=force=>{const n=+radio(prefix+"_parts")||1;box.dataset.parts=n;put(partsPrice(tid,n),force)};box.querySelectorAll(`input[name="${prefix}_parts"]`).forEach(r=>r.addEventListener("change",()=>setP(true)));setP(false)}
      const rd=rDisc(pat.id,tid),di=document.getElementById(prefix+"_disc");
      if(rd&&!cur?.exam&&di&&(!di.value||di.dataset.auto==="1")){di.value=rd.amt;di.dataset.auto="1";const fx=document.querySelector(`input[name="${prefix}_dfix"][value="fix"]`);if(fx)fx.checked=true;const dm=document.getElementById(prefix+"_dmode");if(dm)dm.value="amount";const dr=document.getElementById(prefix+"_dreason");if(dr&&!dr.value)dr.value=rd.reason||"خصم ثابت";di.dispatchEvent(new Event("input"))}};
    if(!list.length){
      box.innerHTML=singleHtml();moneyEl.hidden=false;wireSingle();
      if(!others.length&&pat&&tid&&!cur?.exam&&packPatient(pat.id,tid)){
        box.insertAdjacentHTML("afterbegin",pendSeg("الباكدج بتاعه خلص"));
        const ps=()=>{const single=radio(prefix+"_pend")==="single";moneyEl.hidden=!single;const sg=document.getElementById(prefix+"_singlebox");if(sg)sg.hidden=!single};box.querySelectorAll(`input[name="${prefix}_pend"]`).forEach(r=>r.addEventListener("change",ps));ps()}
      if(others.length&&pat&&tid){box.insertAdjacentHTML("afterbegin",packSeg(others,tid,!!cur?.packId)+`<p class="sub" style="margin:0">مفيش باكدج ${esc(typeName(tid))}، بس عنده باكدج تاني. علّم «من الباكدج» لو الجلسة دي اتعملت جوه الباكدج، أو سيبها منفردة.</p>`);wireUse()}
      return}
    const on=cur?!!cur.packId:true;
    box.innerHTML=packSeg([...list,...others],tid,on)+(pat&&tid&&!cur?.exam&&packPatient(pat.id,tid)?pendSeg("مش من الباكدج؟"):"")+singleHtml();wireSingle();wireUse()};
  pick.addEventListener("input",draw);if(tsel)tsel.addEventListener("change",draw);draw();
}
/* a paid single session moved onto a package: its money stays on its own day as a payment on the package (the day's income doesn't change);
   if that money is the same as the package's «paid before the system», that part is taken off so it isn't counted twice */
function keepMoney(b,acc,old,vis,prefix){
  if(!old||old.packId||old.payerId||!vis.packId||!(old.paid>0))return;const amt=old.paid,pid=vis.patientId,k=(S.patients[pid]?.packs||[]).find(x=>x.id===vis.packId);
  b.set(S.db.collection("payments").doc(),{patientId:pid,patientName:vis.patientName,amount:amt,method:old.method||"cash",date:old.date,packId:vis.packId,note:`فلوس جلسة ${dmy(old.date)} اتحولت على ${packTitle({name:vis.packName})}`,createdAt:Date.now(),by:S.mySid});
  pp(acc,pid,{dp:amt,payPack:vis.packId,payAmt:amt});
  const dup=prefix&&document.getElementById(prefix+"_dupre")?.checked&&k?.prePaid>0?Math.min(k.prePaid,amt):0;
  if(dup)pp(acc,pid,{dp:-dup,prePack:k.id,preAmt:-dup});
  audit("money","جلسة منفردة اتحولت على باكدج",{target:vis.patientName,date:old.date,info:`${money(amt)} ${METHODS[old.method]||""} فضلوا في يومهم كدفعة على ${packTitle(k||{name:vis.packName})}${dup?` · واتشال ${money(dup)} من «دفع قبل السيستم» عشان ميتحسبوش مرتين`:""}`});
}
function addPackPay(b,acc,pat,m,date){ // a payment made on a package while recording a session
  const amt=m.packPay||0;delete m.packPay;const method=m.packPayMethod;delete m.packPayMethod;
  if(!amt||!m.packId||!pat?.id)return;
  b.set(S.db.collection("payments").doc(),{patientId:pat.id,patientName:pat.name,amount:amt,method,date:date||today(),packId:m.packId,note:`على ${packTitle({name:m.packName})}`,createdAt:Date.now(),by:S.mySid});
  pp(acc,pat.id,{dp:amt,payPack:m.packId,payAmt:amt});
}
/* each patient doc holds its running balance (charged / paid / count) and its packages; one update per patient per batch */
function pp(acc,pid,o={}){if(!pid)return;const a=acc[pid]||(acc[pid]={dc:0,dp:0,dn:0,de:0,date:null,use:{},pay:{},pre:{}});if(o.prePack)a.pre[o.prePack]=(a.pre[o.prePack]||0)+(o.preAmt||0);a.dc+=o.dc||0;a.dp+=o.dp||0;a.dn+=o.dn||0;a.de+=o.de||0;if(o.date&&(!a.date||o.date>a.date))a.date=o.date;if(o.pack)a.use[o.pack]=(a.use[o.pack]||0)+(o.use||0);if(o.payPack)a.pay[o.payPack]=(a.pay[o.payPack]||0)+(o.payAmt||0)}
function flushPatients(b,acc){
  for(const [id,x] of Object.entries(acc.__py||{}))if(x)b.set(S.db.doc("cfg/payer_"+id),{charged:inc(x)},{merge:true});
  for(const [pid,a] of Object.entries(acc)){if(pid==="__py")continue;const u={charged:inc(a.dc),paid:inc(a.dp),count:inc(a.dn)};if(a.de)u.exams=inc(a.de);if(a.date)u.last=a.date;
  if(Object.keys(a.use).length||Object.keys(a.pay).length||Object.keys(a.pre||{}).length)u.packs=(S.patients[pid]?.packs||[]).map(k=>{let x=k;if(a.use[k.id])x={...x,used:Math.max(0,(x.used||0)+a.use[k.id])};if(a.pay[k.id])x={...x,paid:(x.paid||0)+a.pay[k.id]};
    if(a.pre?.[k.id])x={...x,prePaid:Math.max(0,(x.prePaid||0)+a.pre[k.id]),paid:(x.paid||0)+a.pre[k.id]};return x});
  b.update(S.db.doc("patients/"+pid),u)}}
/* a كشف is not a session: it is counted apart, so the first session after it is session 1 */
function isExamVisit(v,examIds){return !!v&&(v.kind==="exam"||(examIds?examIds.has(v.apptId||v.id):S.appts[v.apptId||v.id]?.kind==="exam")||/^\s*(كشف|تقييم)/.test(v.typeName||""))} /* a كشف is never a session, even when it was put on a package */
function visitEffect(acc,v,sign){if(sign<0&&RV_OLD&&v&&(v.date||"")<RV_OLD.ws)RV_OLD=null;if(!v)return;const ex=isExamVisit(v),n=ex?{de:sign}:{dn:sign};
  if(v.payerId){const py=acc.__py||(acc.__py={});py[v.payerId]=(py[v.payerId]||0)+sign*(v.net||0);pp(acc,v.patientId,{...n,date:sign>0?v.date:null});return} // charged to the club, not the player
  pp(acc,v.patientId,{dc:sign*(v.net||0),dp:sign*(v.paid||0),...n,date:sign>0?v.date:null,pack:ex?null:v.packId,use:ex?0:sign})} /* the exam doesn't take a session from the package: the visit after it is session 1 */
/* ---------- doctor entry ---------- */
function sheetEntry(e,fromAppt){
  entryAppt=fromAppt||null;
  const ro=!!(e&&e.id&&e.status!=="pending");
  openSheet(e?(ro?"تفاصيل الجلسة":"تعديل الجلسة"):"سجّل جلسة",`
  ${ro?`<div class="note">${statusChip(e.status)} ${(e.review?.changes||[]).map(esc).join(" · ")}${e.review?.note?`<br>رد الاستقبال: ${esc(e.review.note)}`:""}</div>`:""}
  <label class="f">اسم الحالة<input id="e_pat" list="e_dl" value="${esc(e?.patientName||"")}" autocomplete="off" ${ro?"disabled":""}><datalist id="e_dl">${Object.values(S.pdir).map(p=>`<option value="${esc(p.name)}"></option>`).join("")}</datalist></label>
  <div class="grid2"><label class="f">التاريخ<input type="date" id="e_date" value="${e?.date||today()}" ${ro?"disabled":""}></label><label class="f">الساعة<input type="time" id="e_time" value="${e?.time||nowHM()}" ${ro?"disabled":""}></label></div>
  <label class="f">نوع الجلسة<select id="e_type" ${ro?"disabled":""}>${typeOptions(e?.id?e.typeId:defType(S.mySid,e?.typeId))}</select></label>
  ${ro?"":compSeg("e_comp",e?.completion)}
  <label class="f">كومنت (اختياري)<textarea id="e_note" placeholder="مثلاً الحالة اتحسنت، أو د. سلمى ساعدتني في نص الجلسة" ${ro?"disabled":""}>${esc(e?.note||"")}</textarea></label>
  <div class="sec-title"><span class="sub">صور مع الكومنت (لحد ${MEDIA_MAX})</span>${ro?"":`<label class="btn sm">+ صورة<input type="file" id="e_file" accept="image/*" multiple hidden></label>`}</div>
  <div class="photos" id="e_media"></div>
  <div class="err" id="formErr"></div>
  ${ro?"":`<div class="bar"><button class="btn primary grow" data-act="saveEntry" data-id="${e?.id||""}">${e?.id?"حفظ التعديل":"ابعت للمراجعة"}</button>${e?.id?`<button class="btn danger" data-act="delEntry" data-id="${e.id}" data-confirm>حذف</button>`:""}</div>`}`,
  ()=>{entryMedia=[...(e?.media||[])];drawEntryMedia(ro);const f=document.getElementById("e_file");if(f)f.addEventListener("change",()=>addEntryMedia(f))});
}
/* photos attached to a session comment live inside the log entry itself (small, compressed) */
const MEDIA_MAX=3;let entryMedia=[];
function mediaImgs(list){return (list||[]).filter(u=>/^data:image\/(jpeg|png|webp);base64,/.test(u)).map(u=>`<img src="${u}" alt="صورة مع الكومنت" data-act="zoom">`).join("")}
function drawEntryMedia(ro){const el=document.getElementById("e_media");if(!el)return;
  el.innerHTML=entryMedia.length?entryMedia.map((u,i)=>`<span style="position:relative;display:inline-block"><img src="${u}" alt="صورة مع الكومنت" data-act="zoom">${ro?"":`<button class="btn sm danger" data-act="rmMedia" data-i="${i}" style="position:absolute;top:4px;left:4px;padding:0 8px" aria-label="شيل الصورة">✕</button>`}</span>`).join(""):(ro?`<span class="sub">مفيش صور.</span>`:`<span class="sub">مثلاً صورة أشعة، أو وضع الحالة، أو ورقة من الدكتور المعالج.</span>`)}
async function addEntryMedia(input){
  const files=[...input.files].slice(0,MEDIA_MAX-entryMedia.length);input.value="";
  if(!files.length)return setErr(`أقصى عدد ${MEDIA_MAX} صور للجلسة`);setErr("بيجهّز الصور…");
  try{for(const f of files)entryMedia.push(await compressImage(f,280000,1280));setErr("")}catch(e){setErr("صورة منهم مترفعتش، جرب تصوّرها تاني.")}
  drawEntryMedia(false);
}
async function saveEntry(id){
  const name=val("e_pat").trim(),type=val("e_type");
  if(!name)return setErr("اكتب اسم الحالة");if(!type)return setErr("اختار نوع الجلسة");if(lockBlock(val("e_date")||today()))return;
  const pd=Object.entries(S.pdir).find(([k,p])=>p.name===name);if(!val("e_note").trim()&&!isCup({typeId:type}))return setErr("لازم تكتب كومنت على الحالة");
  if(pd&&!isCup({typeId:type})){const pg=await progGate({patientId:pd[0],patientName:name,date:val("e_date")||today()});if(pg)return setErr(pg)}
  const body={patientName:name,patientId:pd?pd[0]:null,date:val("e_date")||today(),time:val("e_time"),typeId:type,typeName:typeName(type),completion:radio("e_comp")||"full",note:val("e_note").trim(),media:entryMedia.slice(0,MEDIA_MAX),status:"pending",doctorSid:S.mySid};
  if(id)await S.db.doc("log/"+id).update(body);
  else if(entryAppt){const ref=S.db.collection("log").doc(),b=S.db.batch();
    b.set(ref,{...body,apptId:entryAppt.id,createdAt:Date.now()});
    b.update(S.db.doc("appts/"+entryAppt.id),{endAt:firebase.firestore.FieldValue.serverTimestamp(),status:"done",logId:ref.id});
    await b.commit();entryAppt=null}
  else await S.db.collection("log").doc().set({...body,createdAt:Date.now()});
  closeSheet();toast("اتبعتت للمراجعة");
}
/* ---------- appointments ---------- */
let entryAppt=null,apptWarned=false,apptDupWarned=false;
function x2(o){return `حجز الساعة ${hour12(o.time)}${o.typeName?` (${o.typeName})`:""} مع ${apptDocs(o).map(staffName).join(" و")}`}
const APPT_STATUS={booked:["c-mute","محجوز"],arrived:["c-warn","وصل ومستني"],started:["c-acc","جوه الجلسة"],done:["c-ok","خلص"],noshow:["c-warn","محضرش"],cancelled:["c-bad","اتلغى"]};
function apptChip(a){const [c,l]=APPT_STATUS[a.status]||APPT_STATUS.booked;return `<span class="chip ${c}">${l}</span>`}
function apptDocs(a){return (a.doctors&&a.doctors.length?a.doctors:[a.doctorSid]).filter(Boolean)}
function tsDate(t){return t?(t.toDate?t.toDate():new Date(t)):null}
function apptDur(a){const s=tsDate(a.startAt),e=tsDate(a.endAt);return s&&e?Math.max(0,Math.round((e-s)/60000)):null}
function apptElapsed(a){const s=tsDate(a.startAt);return s?Math.max(0,Math.round((Date.now()-s)/60000)):null}
function apptTimes(a){const p=[];if(a.arrived)p.push(`وصل ${a.arrived}`);
  if(a.start)p.push(`بدأ ${a.start}${a.startBy?` مع ${staffName(a.startBy)}`:""}`);
  if(a.end){const d=apptDur(a);p.push(`خلص ${a.end}${a.endBy&&a.endBy!==a.startBy?` (${staffName(a.endBy)})`:""}${d!=null?` · ${hm(d)}`:""}`)}
  else if(a.status==="started"){const e=apptElapsed(a);if(e!=null)p.push(`شغّال من ${hm(e)}`)}
  return p.join(" · ")}
function isDoc(sid){return sid==="owner"||S.staff[sid]?.role==="doctor"||!!extById(sid)}
function workerOpts(){return [...doctors().map(x=>[x.id,x.name]),...(meDoc()?[]:[["owner","د. محي"]]),...exts().map(x=>[x.id,x.name+" (من بره)"])]}
function provisionalCredit(a){ // who gets the session until Reham confirms
  if(!a.startBy)return{mode:"full",a:apptDocs(a)[0]};
  if(a.endBy&&isDoc(a.endBy)&&a.endBy!==a.startBy)return{mode:"split",a:a.startBy,b:a.endBy};
  return{mode:"full",a:a.startBy};
}
function creditLabel(c){return c.mode==="split"?`نص ونص: ${staffName(c.a)} و${staffName(c.b)}`:`حالة كاملة لـ ${staffName(c.a)}`}
function sessionInfo(pid,kind,excludeId,date,time,typeId){ // "جلسة 4 من 10 · باكدج علاج طبيعي" from the package of that type, "جلسة رقم 7" otherwise
  if(kind==="exam")return{label:"كشف",packId:null};
  const sing=S.appts[excludeId]?.bill==="single",pack=sing?null:packsFor(pid,typeId)[0];
  const before=Object.values(S.appts).filter(x=>x.id!==excludeId&&x.patientId===pid&&x.kind!=="exam"&&!x.confirmed&&!S.visits[x.id]&&!["cancelled","noshow"].includes(x.status)&&shownAppt(x)&&(x.date||"")>=today()&&(((x.date||"")+(x.time||""))<(date+time)||(((x.date||"")+(x.time||""))===(date+time)&&String(x.id)<String(excludeId||"")))&&(!pack||x.packId===pack.id)).length; /* two sessions at the same hour (e.g. two people on one package) get 11 and 12, not 11 twice */
  if(pack){const n=(pack.used||0)+before+1;return{label:`جلسة ${Math.min(n,pack.sessions)} من ${pack.sessions} · ${packTitle(pack)}`,packId:pack.id,left:Math.max(0,pack.sessions-n)}}
  const rate=typeId?S.patients[pid]?.rates?.[typeId]:null;
  if(!sing&&packPatient(pid,typeId)){const n=afterPack(pid,typeId,date,excludeId).length+before+1,pr=pendPrice(pid,typeId);
    return{label:`جلسة ${n} بعد ما الباكدج خلص · مستنية التجديد${pr?` (يجدد أو ${money(pr)})`:""}`,packId:null,pend:true}}
  return{label:`جلسة رقم ${(S.patients[pid]?.count||0)+before+1}${typeId?` · ${typeName(typeId)} ${rate!=null?"بالجلسة":"منفردة"}`:""}`,packId:null};
}
function docLabel(l){return String(l||"جلسة").split(" · ")[0]} // "جلسة 4 من 10 · باكدج أ" → "جلسة 4 من 10"
function withNo(label,n){return n?String(label||"").replace(/^جلسة (رقم )?\d+/,m=>m.replace(/\d+/,n)):label} // a session number set by hand
function kindOf(a){ // the session's number is worked out live from the patient's current packages until the session is recorded
  if(a.kind==="exam")return "كشف";
  if(!isAdmin())return docLabel(a.kindLabel); // doctors see the session number only, never the package
  if(!S.patients[a.patientId]||S.visits[a.id]||a.confirmed||["cancelled","noshow"].includes(a.status))return a.kindLabel||"جلسة";
  return withNo(sessionInfo(a.patientId,a.kind,a.id,a.date,a.time||"",a.typeId).label,a.sessNo)}
const labelSyncing=new Set();
function syncLabels(list){ // write the live session number back to the booking, so the doctor's screen shows it too
  if(!isAdmin())return;for(const a of list){if(a.kind==="exam"||labelSyncing.has(a.id))continue;
    if(!a.typeId&&!S.visits[a.id]&&!a.confirmed&&!["cancelled","noshow"].includes(a.status)&&!isLocked(a.date)){const t=defType(apptDocs(a)[0],"");if(t){a.typeId=t;a.typeName=typeName(t);labelSyncing.add(a.id);S.db.doc("appts/"+a.id).update({typeId:t,typeName:typeName(t)}).catch(()=>{}).finally(()=>setTimeout(()=>labelSyncing.delete(a.id),5000));continue}}
    const l=kindOf(a);
    if(l&&l!==a.kindLabel&&!S.visits[a.id]&&!a.confirmed){labelSyncing.add(a.id);const pk=a.bill==="single"?null:packsFor(a.patientId,a.typeId)[0];
      S.db.doc("appts/"+a.id).update({kindLabel:l,packId:pk?.id||null}).catch(()=>{}).finally(()=>setTimeout(()=>labelSyncing.delete(a.id),5000))}}}
function packMismatch(a){ // has packages, but none of this session's type (and no per-session rate for it)
  if(a.kind==="exam"||!isAdmin()||S.visits[a.id]||!a.typeId)return "";const all=activePacks(a.patientId);if(!all.length||packsFor(a.patientId,a.typeId).length||S.patients[a.patientId]?.rates?.[a.typeId]!=null)return "";
  return `<span class="chip c-warn">معاه ${esc(all.map(k=>k.typeId?typeName(k.typeId):packTitle(k)).join(" و"))} بس، ونوع الجلسة ${esc(typeName(a.typeId))}</span>`}
/* WhatsApp reminder: one tap opens WhatsApp with the message ready */
function waNumber(phone){let d=nd(phone||"").replace(/\D/g,"");if(d.startsWith("00"))d=d.slice(2);if(/^0\d{10}$/.test(d))d="2"+d;else if(/^1\d{9}$/.test(d))d="20"+d;return d.length>=11?d:""}
function hour12(t){const [h,m]=(t||"").split(":").map(Number);if(isNaN(h))return "";return `${h%12||12}${m?":"+String(m).padStart(2,"0"):""} ${h<12?"ص":"م"}`}
function remindText(a){
  const d=a.date,when=d===today()?"النهارده":d===dstr(dnum(today())+1)?"بكره":`يوم ${dayLabel(d)}`;
  return `أهلاً يا فندم، بنفكّرك بميعاد ${a.kind==="exam"?"الكشف":"الجلسة"} بتاع ${when} الساعة ${hour12(a.time)}`}
function remindBtn(a){
  if(a.date<today()||!["booked"].includes(a.status))return "";const num=waNumber(S.patients[a.patientId]?.phone)||waNumber(S.patients[a.patientId]?.phone2);
  if(!num)return `<span class="chip c-mute">مفيش موبايل للتذكير</span>`;
  return `<a class="btn sm ${a.remindedAt?"":"teal"}" href="https://wa.me/${num}?text=${encodeURIComponent(remindText(a))}" target="_blank" rel="noopener" data-act="remind" data-id="${a.id}">${a.remindedAt?"اتفكّر ✓":"تذكير واتساب"}</a>`}
function cancelWho(a){if(a.status==="noshow")return "محضرش من غير ما يبلغ";const r=a.cancelReason||"";
  return /المريض/.test(r)?"المريض لغى":/المركز/.test(r)?"المركز لغى":/اتأجل/.test(r)?"اتأجل لميعاد تاني":r||"اتلغى"}
function lateChipOf(a){if(a.cancelBy==="clinic"&&a.cancelNote)return `<span class="chip c-mute">${esc(a.cancelNote)}</span>`;
  if(!a.lateCancel)return a.cancelBy==="patient"||(a.cancelBy==="moved"&&a.cancelWhen)?`<span class="chip c-ok">${a.cancelBy==="moved"?"أجّل بدري":"لغي بدري"}${a.cancelHrs!=null?` · ${esc(hrsTxt(a.cancelHrs))}`:" (24 ساعة أو أكتر)"}</span>`:"";
  const v=S.visits[a.id];if(v?.charge&&!a.lateExempt)return `<span class="chip c-bad">${a.status==="noshow"?"مجاش":(a.cancelBy==="moved"?"أجّل متأخر":"لغي متأخر")} · اتحسبت عليه${v.chargeReviewed?"":" مبدئياً"}</span>`;
  return a.lateExempt?`<span class="chip c-acc">استثناء: ${esc(a.lateExempt.reason||"")}</span>`:`<span class="chip c-warn">${a.cancelBy==="moved"?"أجّل متأخر":"لغي متأخر"}${a.cancelHrs?` · ${esc(hrsTxt(a.cancelHrs))}`:""}</span>`}
function cancelledList(list,view){ // cancelled / no-show at the end, so the day's full schedule stays visible
  const off=list.filter(a=>["cancelled","noshow"].includes(a.status));if(!off.length)return "";
  return `<h3 style="font-size:14px;margin:14px 0 6px">اتلغوا أو محضروش (${off.length})</h3><div class="list">${off.map(a=>`<div class="row stack" style="cursor:default;opacity:.85"><span class="t">${esc(tShow(a.time))} · ${view==="admin"?patLink(a):esc(a.patientName)} <span class="chip ${a.status==="noshow"?"c-warn":"c-bad"}">${esc(cancelWho(a))}</span> ${view==="admin"?lateChipOf(a):""}</span>
    <span class="end bar">${view==="admin"&&a.lateCancel?`<button class="btn sm" data-act="lateExempt" data-id="${a.id}">${a.lateExempt?"الاستثناء":"استثناء"}</button>`:""}${view==="admin"?`<button class="btn sm" data-act="editAppt" data-id="${a.id}">تعديل</button>`:""}</span><span class="m">${esc([kindOf(a),apptDocs(a).length>1||view==="admin"?apptDocs(a).map(staffName).join(" + "):""].filter(Boolean).join(" · "))}</span><span></span></div>`).join("")}</div>`}
function apptRow(a,view,showDoc){
  const noNote=!(a.docNote||"").trim()&&!["cancelled","noshow"].includes(a.status)&&a.date<=today();
  const doctorBtns=(a.patientId?`<button class="btn sm" data-act="plan" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}">البرنامج</button><button class="btn sm" data-act="patFile" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}">الملف</button>${trendChip(a)}`:"")+(!a.confirmed&&a.status==="started"?`<button class="btn sm teal" data-act="apptEnd" data-id="${a.id}">خلصت</button>`:!a.confirmed&&["booked","arrived"].includes(a.status)&&a.date===today()?`${a.status==="arrived"&&S.role==="doctor"?["جاي حالاً","دقيقتين","5 دقايق"].map(x=>`<button class="btn sm" data-act="docReply" data-id="${a.id}" data-t="${x}">${x}</button>`).join(""):""}<button class="btn sm primary" data-act="apptStart" data-id="${a.id}">بدأت</button>`:noNote&&(a.confirmed||a.status==="done"||a.date<today())?`<button class="btn sm teal" data-act="apptEnd" data-id="${a.id}">اكتب الكومنت والقياس</button>`:"");
  const adminBtns=remindBtn(a)+`<button class="btn sm" data-act="editAppt" data-id="${a.id}">تعديل</button>`;
  const docs=apptDocs(a).map(staffName).join(" + ");
  const credit=a.confirmed&&a.credit?creditLabel(a.credit):a.status==="done"?`لحد التأكيد: ${creditLabel(provisionalCredit(a))}`:"";
  return `<div class="row stack" data-appt="${a.id}" style="cursor:default"><span class="t">${esc(tShow(a.time))} · ${view==="doctor"?esc(a.patientName):patLink(a)} ${apptChip(a)} ${waitChip(a)} <span class="chip c-teal">${esc(view==="doctor"?docLabel(kindOf(a)):kindOf(a))}</span> ${view==="doctor"?"":packMismatch(a)} ${view==="doctor"?"":renewChip(a)} ${trendChip(a)} ${a.confirmed?`<span class="chip c-ok">ريهام أكدت</span>`:""}</span>
  <span class="end bar">${view==="doctor"?doctorBtns:adminBtns}</span>
  <span class="m">${[showDoc?docs:"",a.typeName||"",a.note||"",credit].filter(Boolean).map(esc).join(" · ")}</span><span class="end m">${esc(apptTimes(a))}</span></div>`;
}
/* all doctors' appointments side by side for the day: one column per doctor, time down the side; tap a free slot to book it */
const BSLOT=30,BPX=44;
function apptBoard(d){const docs=workerOpts().map(([k,n])=>({k,n:n.replace(" (من بره)","")}));const wd=new Date(d+"T12:00").getDay();
  const A=Object.values(S.appts).filter(a=>a.date===d&&!a.walkin&&shownAppt(a)&&!["cancelled","noshow"].includes(a.status));
  const mins=t=>{const m=/^(\d{1,2}):(\d{2})/.exec(t||"");return m?+m[1]*60+ +m[2]:null};
  const times=A.map(a=>mins(a.time)).filter(x=>x!=null);let st=Math.min(10*60,...times),en=Math.max(23*60,...A.map(a=>(mins(a.time)??0)+(a.duration||60)));st=Math.floor(st/60)*60;en=Math.ceil(en/60)*60;
  const rows=(en-st)/BSLOT,H=rows*BPX;const off=s=>{if(S.role!=="owner"||!S.staff[s])return false;return !shiftOf(s,wd)};
  const outside=s=>{if(S.role!=="owner"||!S.staff[s])return "";const x=shiftOf(s,wd);if(!x||x.guess)return "";const f=mins(x.from),t=mins(x.to);if(f==null||t==null)return "";const sh=(a,b)=>b>a?`<div class="boff" style="top:${(a-st)/BSLOT*BPX}px;height:${(b-a)/BSLOT*BPX}px"></div>`:"";return sh(st,Math.min(f,en))+sh(Math.max(t,st),en)};
  const used=new Set(A.flatMap(a=>apptDocs(a)));const cols=docs.filter(x=>used.has(x.k)||!exts().some(e=>e.id===x.k)); /* our doctors always; outside doctors only on days they have bookings */
  const nowM=d===today()?new Date().getHours()*60+new Date().getMinutes():null;
  const stc={booked:"var(--acc2,#e8edf9)",arrived:"#fdf0d5",started:"#dff3e7",done:"#e6e9ef"};
  const col=x=>{const mine=A.filter(a=>apptDocs(a).includes(x.k));return `<div class="bcol${off(x.k)?" off":""}" style="height:${H}px">${outside(x.k)}
    ${Array.from({length:rows},(_,i)=>`<button class="bslot" data-act="boardBook" data-id="${x.k}" data-t="${String(Math.floor((st+i*BSLOT)/60)).padStart(2,"0")}:${String((st+i*BSLOT)%60).padStart(2,"0")}" style="top:${i*BPX}px" aria-label="احجز ${esc(x.n)} ${String(Math.floor((st+i*BSLOT)/60)).padStart(2,"0")}:${String((st+i*BSLOT)%60).padStart(2,"0")}"></button>`).join("")}
    ${mine.map(a=>{const t=mins(a.time);if(t==null)return "";const top=(t-st)/BSLOT*BPX,h=Math.max(BPX-4,(a.duration||60)/BSLOT*BPX-4);
      return `<button class="bappt" data-act="editAppt" data-id="${a.id}" style="top:${top+2}px;height:${h}px;background:${stc[a.status]||stc.booked}"><b>${esc(a.patientName||"—")}</b><span>${esc(tShow(a.time))}${a.kind==="exam"?" · كشف":""}${apptDocs(a).length>1?" · مشترك":""}</span></button>`}).join("")}
    ${nowM!=null&&nowM>=st&&nowM<=en?`<div class="bnow" style="top:${(nowM-st)/BSLOT*BPX}px"></div>`:""}</div>`};
  return `<style>.bwrap{overflow-x:auto;border:1px solid var(--line);border-radius:12px;background:var(--card,#fff)}.bgrid{display:grid;grid-template-columns:52px repeat(${cols.length},minmax(118px,1fr));min-width:${52+cols.length*118}px}
   .bhead{position:sticky;top:0;z-index:3;background:var(--card,#fff);border-bottom:1px solid var(--line);padding:8px 4px;text-align:center;font-weight:700;font-size:14px}.bhead small{display:block;font-weight:400;color:var(--mute,#5b6784)}
   .btime{position:relative;border-inline-end:1px solid var(--line)}.btime span{position:absolute;inset-inline:0;text-align:center;font-size:11px;color:var(--mute,#5b6784);transform:translateY(-6px)}
   .bcol{position:relative;border-inline-end:1px solid var(--line)}.bcol.off,.boff{background:repeating-linear-gradient(45deg,transparent 0 8px,rgba(120,130,150,.10) 8px 16px)}.boff{position:absolute;inset-inline:0;pointer-events:none;z-index:1}
   .bslot{position:absolute;inset-inline:0;height:${BPX}px;border:0;border-bottom:1px dashed var(--line);background:transparent;cursor:pointer;padding:0}.bslot:hover,.bslot:focus-visible{background:rgba(43,63,134,.08);outline:none}
   .bappt{position:absolute;inset-inline:3px;border:1px solid rgba(43,63,134,.25);border-radius:8px;padding:4px 6px;text-align:start;display:flex;flex-direction:column;gap:1px;overflow:hidden;cursor:pointer;z-index:2;font:inherit;color:#16203a}
   .bappt b{font-size:13px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bappt span{font-size:11px;opacity:.75}.bnow{position:absolute;inset-inline:0;height:2px;background:#d64545;z-index:4}</style>
  <div class="bwrap"><div class="bgrid"><div class="bhead">الساعة</div>${cols.map(x=>{const c=A.filter(a=>apptDocs(a).includes(x.k)).length;const sh=S.role==="owner"&&S.staff[x.k]?shiftOf(x.k,wd):null;return `<div class="bhead">${esc(x.n)}<small>${off(x.k)?"مش يوم شغله":`${sh&&!sh.guess?`${t12(sh.from)}–${t12(sh.to)} · `:""}${c?`${c} حجز`:"فاضي"}`}</small></div>`}).join("")}
   <div class="btime" style="height:${H}px">${Array.from({length:rows+1},(_,i)=>(st+i*BSLOT)%60===0?`<span style="top:${i*BPX}px">${((Math.floor((st+i*BSLOT)/60)+11)%12)+1}${Math.floor((st+i*BSLOT)/60)<12?"ص":"م"}</span>`:"").join("")}</div>${cols.map(col).join("")}</div></div>
  <p class="sub" style="margin:0">دوس على مكان فاضي عشان تحجز فيه للدكتور ده، أو على حجز عشان تفتحه.${S.role==="owner"?" العمود المخطط يعني اليوم ده مش يوم شغل الدكتور.":""}</p>`}
function vAppts(){
  const d=S.ui.date;ensureMonth(d.slice(0,7));if(!S.ui.apptView){try{S.ui.apptView=localStorage.getItem("apptView")||""}catch(e){}}const board=(S.ui.apptView||(S.role==="owner"?"board":"list"))==="board";
  const list=Object.values(S.appts).filter(a=>a.date===d&&!a.walkin&&shownAppt(a)).sort((a,b)=>(a.time||"").localeCompare(b.time||""));setTimeout(()=>syncLabels(list),0);
  const active=list.filter(a=>!["cancelled","noshow"].includes(a.status));
  const byDoc={};active.forEach(a=>{const k=apptDocs(a)[0]||"—";(byDoc[k]=byDoc[k]||[]).push(a)});
  return `<div class="bar">${dayNav("day","dayPick",d)}<span class="sub grow">${esc(dayLabel(d))}${d===today()?" · النهارده":""}</span>${bookReqPanel()}${bookHoursPanel(d)}<button class="btn" data-act="schedSend" data-id="${d}" data-confirm="تبعت لكل دكتور إشعار بجدوله لليوم ده؟">${ico("bell")}ابعت للدكاترة جداولهم</button><button class="btn primary" data-act="newAppt">+ حجز</button></div>
  ${(()=>{const due=active.filter(a=>a.status==="booked"&&a.date>=today());if(!due.length)return "";const done=due.filter(a=>a.remindedAt).length;
    return `<div class="note">تذكيرات اليوم ده: اتبعت <b>${done}</b> من <b>${due.length}</b>${done<due.length?". دوس «تذكير واتساب» جنب كل حجز، والرسالة بتبقى جاهزة.":"."}</div>`})()}
  ${lockNote(d)}${dupPanel()}
  <div class="seg" style="width:max-content"><button class="btn sm ${board?"primary":""}" data-act="apptView" data-id="board">جدول الدكاترة</button><button class="btn sm ${board?"":"primary"}" data-act="apptView" data-id="list">لستة</button></div>
  ${board?apptBoard(d)+cancelledList(list,"admin"):`
  <p class="sub" style="margin:0">هنا الحجز بس. اللي حصل فعلاً (جه، كنسل، دفع، دخل إمتى) بيتسجل في «جلسات اليوم».</p>
  <div class="stats"><div class="stat"><div class="k">محجوز اليوم ده</div><div class="v num">${active.length}</div></div>${Object.entries(byDoc).map(([sid,arr])=>`<div class="stat"><div class="k">${esc(staffName(sid))}</div><div class="v num">${arr.length}</div></div>`).join("")}</div>
  ${active.length?Object.entries(byDoc).map(([sid,arr])=>`<div class="panel"><h2>${esc(staffName(sid))} <span class="sub">${arr.length} حجز</span></h2><div class="list">${arr.map(a=>apptRow(a,"admin",apptDocs(a).length>1)).join("")}</div></div>`).join(""):`<div class="empty"><b>مفيش حجوزات اليوم ده</b>اضغط «+ حجز» واختار المريض والدكتور والساعة.</div>`}
  ${cancelledList(list,"admin")}`}`;
}
function vMyAppts(){
  const d=S.ui.date;const all=Object.values(S.appts).filter(a=>a.date===d&&apptDocs(a).includes(S.mySid)&&shownAppt(a)).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
  trkLoad(all.map(a=>a.patientId)).then(ch=>{if(ch)render()});
  const list=all.filter(a=>!["cancelled","noshow"].includes(a.status)),off=all.length-list.length;
  return `<div class="bar">${dayNav("day","dayPick",d)}<span class="sub grow">${esc(dayLabel(d))}${d===today()?" · النهارده":""}</span></div>
  ${docNeedsBtn(all)}${all.length?docStrip(all):""}
  ${list.length?`<div class="list">${list.filter(dayFilt).map(a=>apptRow(a,"doctor",apptDocs(a).length>1)).join("")}</div>`:all.length?"":`<div class="empty"><b>مفيش مواعيد ليك اليوم ده</b>المواعيد بتسجلها ريهام وبتظهرلك هنا.</div>`}
  ${cancelledList(all,"doctor")}`;
}
function seeErrNote(){return `<div class="empty"><b>الصلاحية دي لسه مش شغالة</b>د. محي لازم يحدّث قواعد الأمان في Firebase الأول (ملف firestore.rules). بعدها اعمل ريفريش.</div>`}
function vAllAppts(){ // doctors with «يشوف كل الدكاترة»: every doctor's bookings for the day with their comments — no prices
  if(S.seeErr)return seeErrNote();
  const d=S.ui.date,all=Object.values(S.allAppts||{}).filter(a=>a.date===d&&shownAppt(a)).sort((a,b)=>(a.time||"").localeCompare(b.time||"")||apptDocs(a)[0]?.localeCompare(apptDocs(b)[0]||""));
  const fd=S.ui.seeDoc||"",docs=[...new Set(all.flatMap(apptDocs))],L=all.filter(a=>!fd||apptDocs(a).includes(fd)),live=L.filter(a=>!["cancelled","noshow"].includes(a.status)),off=L.length-live.length;
  const row=a=>`<div class="row stack" style="cursor:default"><span class="t">${esc(tShow(a.time))} · ${esc(a.patientName||"")} ${apptChip(a)} <span class="chip c-teal">${esc(docLabel(kindOf(a)))}</span></span>
    <span class="end bar">${a.patientId?`<button class="btn sm" data-act="plan" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}">البرنامج</button><button class="btn sm" data-act="patFile" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}">الملف</button>`:""}</span>
    <span class="m">${esc([apptDocs(a).map(staffName).join(" + "),a.typeName||"",a.note||""].filter(Boolean).join(" · "))}${(a.docNote||"").trim()?`<br>💬 ${esc(a.docNote)}`:a.status==="done"?`<br><span style="color:var(--bad)">مفيش كومنت</span>`:""}</span><span class="end m">${esc(apptTimes(a))}</span></div>`;
  return `<div class="bar">${dayNav("day","dayPick",d)}<span class="sub grow">${esc(dayLabel(d))}${d===today()?" · النهارده":""}</span></div>
  <div class="bar"><select id="seeDoc" style="width:auto"><option value="">كل الدكاترة</option>${docs.map(k=>`<option value="${k}" ${fd===k?"selected":""}>${esc(staffName(k))}</option>`).join("")}</select><span class="sub grow">${live.length} حجز${off?` · اتلغى أو محضرش ${off}`:""}</span></div>
  ${live.length?`<div class="list">${live.map(row).join("")}</div>`:`<div class="empty"><b>مفيش حجوزات اليوم ده</b></div>`}
  ${off?`<details><summary class="sub">اللي اتلغى أو محضرش (${off})</summary><div class="list">${L.filter(a=>["cancelled","noshow"].includes(a.status)).map(row).join("")}</div></details>`:""}`}
function sheetAppt(id,pid,pre){
  const a=id?S.appts[id]:{date:S.ui.date,time:pre?.time||"",duration:60,status:"booked",kind:"session",...(pid?{patientId:pid}:{}),...(pre?.doc?{doctors:[pre.doc],doctorSid:pre.doc}:{})};if(!a)return;apptWarned=false;apptDupWarned=false;
  const cur=a.patientId&&S.patients[a.patientId]?pLabel(S.patients[a.patientId]):(a.patientName||"");
  const docOpts=sel=>workerOpts().map(([k,n])=>`<option value="${k}" ${sel===k?"selected":""}>${esc(n)}</option>`).join("");
  const ds=apptDocs(a);
  openSheet(id?"تعديل الحجز":"حجز جديد",`${id&&a.patientId&&S.patients[a.patientId]&&isAdmin()?`<button class="btn sm" data-act="openPatient" data-id="${a.patientId}" style="justify-self:start">📂 افتح ملف ${esc(a.patientName||"")}</button>`:""}
  <label class="f">المريض${patientPicker("ap_pat",cur)}</label>${newPatientFields("ap")}
  <div class="seg"><label><input type="radio" name="ap_kind" value="exam" ${a.kind==="exam"?"checked":""}> كشف</label><label><input type="radio" name="ap_kind" value="session" ${a.kind!=="exam"?"checked":""}> جلسة</label></div>
  ${id?"":`<p class="sub" id="ap_firstnote" hidden style="margin:0">أول زيارة ليه، فاتعلّمت «كشف». لو دي جلسة أولى من غير كشف اختار «جلسة».</p>`}
  <label class="f">نوع الجلسة<select id="ap_type">${typeOptions(a.kind==="exam"?a.typeId:defType(ds[0],a.typeId))}</select></label>
  <div class="note" id="ap_info"></div>
  <div class="grid2"><label class="f">الدكتور<select id="ap_doc"><option value="">اختار الدكتور</option>${docOpts(ds[0])}</select></label>
  <label class="f">دكتور تاني (لو الحالة هتتحوّل له)<select id="ap_doc2"><option value="">مفيش</option>${docOpts(ds[1])}</select></label>
  <label class="f">اليوم<input type="date" id="ap_date" value="${a.date}"></label><label class="f">الساعة<input type="time" id="ap_time" value="${a.time||""}"></label>
  <label class="f">المدة<select id="ap_dur">${[30,45,60,90,120].map(m=>`<option value="${m}" ${(a.duration||60)===m?"selected":""}>${hm(m)}</option>`).join("")}</select></label></div>
  <div class="grid2"><label class="f">رقم الجلسة (لو عايز تغيّره)<input id="ap_no" inputmode="numeric" value="${a.sessNo||""}" placeholder="بيتحسب لوحده"></label>
  <label class="f">ملاحظة<input id="ap_note" value="${esc(a.note||"")}"></label></div>
  ${id&&(a.start||a.arrived)?`<div class="note">${esc(apptTimes(a))}</div>`:""}
  <div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="saveAppt" data-id="${id||""}">حفظ</button>
  ${id&&["booked","arrived"].includes(a.status)?`<button class="btn" data-act="apptNoShow" data-id="${id}">محضرش</button><button class="btn danger" data-act="apptCancel" data-id="${id}" data-confirm>إلغاء الميعاد</button>`:""}</div>`,
  ()=>{watchNewPatient("ap","ap_pat");const upd=()=>{const p=findPatient(val("ap_pat"));const el=document.getElementById("ap_info");
      if(!p){el.textContent=val("ap_pat").trim()?"مريض جديد.":"اختار المريض.";return}
      const k=radio("ap_kind")||"session",tid=val("ap_type");const pk=k==="exam"?null:packsFor(p.id,tid)[0];
      el.innerHTML=esc(withNo(sessionInfo(p.id,k,id,val("ap_date"),val("ap_time"),tid).label,Math.round(num(val("ap_no")))||null))+(k==="exam"?"":pk?" "+packMoneyChip(pk):tid?" · مفيش باكدج من النوع ده":" · اختار نوع الجلسة")+" · الحساب كله: "+patBalChip(p.id)};
    ["ap_pat","ap_date","ap_time","ap_no"].forEach(x=>document.getElementById(x).addEventListener("input",upd));document.getElementById("ap_type").addEventListener("change",upd);document.querySelectorAll('input[name="ap_kind"]').forEach(x=>x.addEventListener("change",upd));if(!id)autoExam("ap_kind","ap_pat","ap_firstnote",null);upd()});
}
async function saveAppt(id){
  const pv=val("ap_pat").trim(),doc=val("ap_doc"),doc2=val("ap_doc2"),date=val("ap_date"),time=val("ap_time"),dur=num(val("ap_dur"))||60,kind=radio("ap_kind")||"session";
  if(lockBlock(date,id?S.appts[id]?.date:null))return;
  if(!pv)return setErr("اختار المريض");if(!doc)return setErr("اختار الدكتور");if(!date||!time)return setErr("اختار اليوم والساعة");
  const s0=mins(time),clash=Object.values(S.appts).find(x=>x.id!==id&&apptDocs(x).includes(doc)&&x.date===date&&!["cancelled","noshow","done"].includes(x.status)&&s0<mins(x.time)+(x.duration||60)&&mins(x.time)<s0+dur);
  const pp0=findPatient(pv);
  if(pp0){const same=Object.values(S.appts).filter(x=>x.id!==id&&x.patientId===pp0.id&&x.date===date&&!["cancelled","noshow"].includes(x.status));
    const type0=val("ap_type"),dupe=same.find(x=>x.time===time||(type0&&x.typeId===type0));
    if(dupe&&!apptDupWarned){apptDupWarned=true;return setErr(S.role==="owner"?`${pp0.name} عنده ${x2(dupe)} اليوم ده. لو عايزه فعلاً دوس حفظ تاني، وهيتسجل على طول.`
      :`${pp0.name} عنده ${x2(dupe)} اليوم ده. لو دوست حفظ تاني، الحجز هيتسجل بس مش هيظهر غير لما د. محي يوافق عليه.`)}
    if(!dupe&&same.length&&!apptDupWarned){apptDupWarned=true;return setErr(`${pp0.name} عنده حجز تاني اليوم ده الساعة ${same.map(x=>hour12(x.time)).join(" و")}، بنوع جلسة مختلف. لو صح دوس حفظ تاني.`)}}
  if(clash&&!apptWarned){apptWarned=true;return setErr(`${staffName(doc)} عنده ميعاد مع ${clash.patientName} الساعة ${tShow(clash.time)}. لو متأكد دوس حفظ تاني.`)}
  const pat=await ensurePatient(pv,val("ap_phone"),val("ap_src"));const type=val("ap_type");
  const info=sessionInfo(pat.id,kind,id,date,time,type);
  const docsList=[...new Set([doc,doc2].filter(Boolean))];
  const body={patientId:pat.id,patientName:pat.name,doctorSid:doc,doctors:docsList,kind,kindLabel:withNo(info.label,Math.round(num(val("ap_no")))||null),sessNo:kind==="exam"?null:(Math.round(num(val("ap_no")))||null),packId:info.packId||null,date,time,duration:dur,typeId:type||null,typeName:type?typeName(type):"",note:val("ap_note").trim()};
  if(id){await S.db.doc("appts/"+id).update(body);if(S.old.appts[id]){S.old.appts[id]={...S.old.appts[id],...body};merge()}}
  else{const full={...body,status:"booked",confirmed:false,createdAt:Date.now(),by:S.mySid};if(S.role==="owner"&&dupOf({...full,id:"_new"}))full.dupOk=true;
    await S.db.collection("appts").doc().set(full);await callBookedHook(pat,date,time);await bookReqHook(pat,date,time);if(!full.dupOk&&dupOf({...full,id:"_new"})){dupNotify(full);closeSheet();toast("اتسجل، ومستني موافقة د. محي عشان يظهر");return}}
  closeSheet();toast("الميعاد اتحفظ");
}
const TSV=()=>firebase.firestore.FieldValue.serverTimestamp();
async function apptArrive(id){await S.db.doc("appts/"+id).update({arrivedAt:TSV(),status:"arrived"});toast("اتسجل وصوله")}
async function apptStart(id){if(lockBlock(S.appts[id]?.date))return;ptChanged(S.appts[id],"started");await S.db.doc("appts/"+id).update({startAt:TSV(),startBy:S.mySid,status:"started"});toast("العدّاد اشتغل")}
/* owner: re-count every patient's sessions from what's actually recorded and show anything that doesn't add up */
/* what the recorded sessions say vs what the files say (session count, exams, each package's count) */
function reviewCompute(vs,ex){
  const per={},noType=[],examPack=[],orphan=[];const lySess=new Set(S.types.filter(t=>t.name==="جلسة ليمفيديما").map(t=>t.id));
  ex=new Set([...ex].filter(id=>{const v=vs.find(x=>(x.apptId||x.id)===id);return !(v&&lySess.has(v.typeId)&&v.kind==="session")}));
  for(const v of vs){const p=S.patients[v.patientId];if(!p){orphan.push(v);continue}const x=per[v.patientId]||(per[v.patientId]={s:0,e:0,pk:{},tagExam:[]});
    const isEx=isExamVisit(v,ex);if(isEx){x.e++;if(v.kind!=="exam")x.tagExam.push(v.id);if(v.packId)examPack.push(v)}else{x.s++;if(v.packId)x.pk[v.packId]=(x.pk[v.packId]||0)+1;if(!v.typeId)noType.push(v)}}
  const cnt=[],packs=[],lost=[];
  for(const p of Object.values(S.patients)){const x=per[p.id]||{s:0,e:0,pk:{},tagExam:[]};
    if((p.count||0)!==x.s||(p.exams||0)!==x.e)cnt.push({p,was:p.count||0,s:x.s,e:x.e,tag:x.tagExam});
    else if(x.tagExam.length)cnt.push({p,was:p.count||0,s:x.s,e:x.e,tag:x.tagExam,quiet:true});
    for(const k of p.packs||[]){const rec=(x.pk[k.id]||0)+(k.preUsed||0);if(k.rvOk&&k.rvOk.used===(k.used||0)&&k.rvOk.rec===rec)continue;if(rec>k.sessions)packs.push({p,k,rec,over:true});else if((k.used||0)<rec)packs.push({p,k,rec,low:true});else if((k.used||0)>rec&&!k.refund)packs.push({p,k,rec,high:true})}
    for(const kid of Object.keys(x.pk))if(!(p.packs||[]).some(k=>k.id===kid)&&!(p.keptPacks||[]).includes(kid))lost.push({p,kid,n:x.pk[kid]})}
  /* a single session priced like a package: usually the package's paper (its payment) entered as a session, so the money and the sessions count twice */
  const paper=[],preChk=[],first={};
  for(const v of vs){if(v.packId&&(!first[v.packId]||v.date<first[v.packId]))first[v.packId]=v.date;
    const p=S.patients[v.patientId];if(!p||v.packId||v.payerId||isExamVisit(v,ex)||!((v.net||0)>=1500))continue;
    const k=(p.packs||[]).find(k=>(k.prePaid>0&&(v.paid||0)>0&&k.prePaid>=(v.paid||0))||(k.price&&k.price===v.net))||null;paper.push({v,p,k})}
  for(const p of Object.values(S.patients))for(const k of p.packs||[])if(k.preUsed>0&&per[p.id]?.pk?.[k.id]&&!(k.preOk&&k.preOk.pre===k.preUsed&&k.preOk.rec===per[p.id].pk[k.id]))preChk.push({p,k,rec:per[p.id].pk[k.id],first:first[k.id]});
  return{per,noType,examPack,orphan,cnt,packs,lost,paper,preChk}}
function rvIssues(r){return r.cnt.filter(c=>!c.quiet).length+r.packs.length+r.examPack.length+r.lost.length+(r.paper||[]).length}
function rvSave(n){if(S.rvDaily?.n!==n&&typeof needRender!=="undefined")needRender=true;S.rvDaily={day:today(),n};try{localStorage.setItem("rvDaily",JSON.stringify(S.rvDaily))}catch(e){}
  if(S.role==="owner"&&S.db&&(S.rvShared?.day!==today()||S.rvShared?.n!==n))S.db.doc("priv/rvdaily").set({day:today(),n,at:Date.now()}).catch(()=>{})}
/* the owner's phone runs the review by itself once a day; anything that doesn't add up shows on top of today's sessions */
let RVDAILY_RUN=false;
async function dailyReview(){if(S.role!=="owner")return;try{const c=JSON.parse(localStorage.getItem("rvDaily")||"null");if(c?.day===today()){S.rvDaily=c;return}}catch(e){}
  if(S.rvShared?.day===today()){S.rvDaily={day:today(),n:S.rvShared.n};try{localStorage.setItem("rvDaily",JSON.stringify(S.rvDaily))}catch(e){}render();return} // another of the owner's devices already ran today's review
  try{const {vs,ex}=await rvRead();rvSave(rvIssues(reviewCompute(vs,ex)));render()}catch(e){console.warn("daily review",e)}}
/* Every visit ever, for the count review. Visits before the live window rarely change, so they are read once and kept for a few hours;
   the live window (and any old visit opened or edited since) comes from S.visits, which is always current. */
let RV_OLD=null;
async function rvRead(){const ws=winStart();
  if(!RV_OLD||RV_OLD.ws!==ws||Date.now()-RV_OLD.at>6*3600e3){const q=await S.db.collection("visits").where("date","<",ws).get();RV_OLD={ws,at:Date.now(),list:q.docs.map(rowOf)}}
  const m={};for(const v of RV_OLD.list)m[v.id]=v;for(const v of Object.values(S.visits))m[v.id]=v;
  const b=await S.db.collection("appts").where("kind","==","exam").get();return {vs:Object.values(m),ex:new Set(b.docs.map(d=>d.id))}}
function countAlert(){if(S.role!=="owner")return "";if(!RVDAILY_RUN){RVDAILY_RUN=true;setTimeout(dailyReview,4000)}const n=S.rvDaily?.n;
  return n?`<button class="note tap" data-act="reviewCounts" style="display:block;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit;border-color:var(--bad)">⚠️ المراجعة اليومية لقت <b>${n}</b> حاجة أرقامها مش راكبة (عدد جلسات أو باكدج أو كشف اتحسب جلسة). <b style="color:var(--acc,#2b3f86)">دوس هنا تشوفهم وتوافق على كل واحد ›</b></button>`:""}
let RV=null;
async function sheetCountReview(){
  openSheet("مراجعة عدد الجلسات",`<div class="note" id="rv_box">بيراجع كل الجلسات المتسجلة من الأول… استنى ثواني.</div>`);
  let vs,ex;try{({vs,ex}=await rvRead())}
  catch(e){const el=document.getElementById("rv_box");if(el)el.textContent="مقدرتش أقرا الجلسات دلوقتي. اتأكد من النت وجرب تاني.";return}
  const {per,noType,examPack,orphan,cnt,packs,lost,paper,preChk}=reviewCompute(vs,ex);
  RV={cnt,packs,noType,examPack,per,paper,preChk};RVALL=vs;const LP=lymphPlan(vs);rvSave(rvIssues({cnt,packs,examPack,lost,paper}));
  const el=document.getElementById("rv_box");if(!el)return;const loud=cnt.filter(c=>!c.quiet);
  const sec=(t,rows)=>rows.length?`<h3 style="font-size:14px;margin:10px 0 4px">${t}</h3><div class="list">${rows.join("")}</div>`:"";
  el.outerHTML=`<div class="note">راجعت ${vs.length} جلسة وكشف لـ ${Object.keys(S.patients).length} مريض.${!loud.length&&!packs.length&&!noType.length&&!examPack.length&&!lost.length&&!orphan.length&&!paper.length?" <b>كله مظبوط ✓</b>":""}</div>
  ${sec(`عدد الجلسات مش مظبوط (${loud.length})`,loud.map(c=>`<div class="row stack" style="cursor:default"><span class="t">${esc(c.p.name)}</span><span class="end bar"><button class="btn sm teal" data-act="rvCnt" data-id="${c.p.id}">خليه ${c.s}${c.e?` + ${c.e} كشف`:""}</button></span><span class="m">كان مكتوب ${c.was} جلسة · الصح <b>${c.s} جلسة${c.e?` + ${c.e} كشف`:""}</b>${c.was===c.s+c.e&&c.e?" (الكشف كان بيتحسب جلسة)":""}</span><span></span></div>`))}
  ${sec(`باكدجات عددها مش راكب (${packs.length})`,packs.map(r=>{const inSys=r.rec-(r.k.preUsed||0),pre2=(r.k.used||0)-inSys;
    return `<div class="row stack" style="cursor:default"><span class="t">${esc(r.p.name)} · ${esc(packTitle(r.k))}</span><span class="end bar">${r.over?"":`<button class="btn sm" data-act="rvPack" data-id="${r.p.id}" data-k="${r.k.id}" data-n="${r.rec}" data-confirm>خليه ${r.rec}</button>`}${pre2>=0&&pre2!==(r.k.preUsed||0)&&pre2<=r.k.sessions?`<button class="btn sm" data-act="rvPre" data-id="${r.p.id}" data-k="${r.k.id}" data-n="${pre2}" data-confirm>سيبه ${r.k.used||0}: قبل السيستم ${pre2}</button>`:""}<button class="btn sm" data-act="rvOk" data-id="${r.p.id}" data-k="${r.k.id}" data-n="${r.rec}" data-confirm>سيبه زي ما هو</button><button class="btn sm" data-act="openPatient" data-id="${r.p.id}">الملف</button></span>
    <span class="m">مكتوب خلص <b>${r.k.used||0}</b> من ${r.k.sessions} · متسجل عليه في السيستم <b>${inSys}</b> + قبل السيستم <b>${r.k.preUsed||0}</b> = ${r.rec}. «سيبه زي ما هو» لو حسابه وجلساته خلصوا ومش فارق العدد: مش هيظهر تاني إلا لو الأرقام اتغيرت.${r.over?" اتسجل عليه أكتر من عدده: شوف لو فيه جلسة تتنقل لباكدج تاني أو تبقى مستنية التجديد.":` لو الجلسات المتسجلة هي الصح دوس «خليه ${r.rec}». لو المكتوب ${r.k.used||0} هو الصح (جلسات حصلت ومتسجلتش هنا) دوس «سيبه ${r.k.used||0}»، فيتظبط «قبل السيستم».`}</span><span></span></div>`}))}
  ${sec(`جلسة منفردة سعرها سعر باكدج (${paper.length})`,paper.map(r=>`<div class="row stack" style="cursor:default"><span class="t">${esc(r.p.name)} · ${esc(dmy(r.v.date))} · ${money(r.v.net)}</span><span class="end bar">${r.k?`<button class="btn sm teal" data-act="rvPaper" data-id="${r.v.id}" data-k="${r.k.id}" data-confirm>حطها على ${esc(packTitle(r.k))}</button>`:""}<button class="btn sm" data-act="openPatient" data-id="${r.p.id}">الملف</button></span>
    <span class="m">${r.v.paid?`دفع ${money(r.v.paid)} ${esc(METHODS[r.v.method]||"")} · `:""}غالباً ورقة الباكدج اتسجلت جلسة منفردة، فالفلوس والجلسة بيتحسبوا مرتين.${r.k?` «حطها على الباكدج»: الجلسة تتنقل عليه، فلوسها تفضل في يومها كدفعة على الباكدج${r.k.prePaid>0?`، ويتشال ${money(Math.min(r.k.prePaid,r.v.paid||0))} من «دفع قبل السيستم» عشان ميتحسبوش مرتين`:""}.`:" مفيش باكدج في ملفه بنفس الفلوس، افتح الملف وشوف."}</span><span></span></div>`))}
  ${preChk.length?`<h3 style="font-size:14px;margin:10px 0 4px">اتأكد من «قبل السيستم» (${preChk.length})</h3><p class="sub" style="margin:0 0 6px">ده مش غلط أكيد، ومش داخل في التنبيه الأحمر. لو كله صح دوس «كلهم صح» ومش هيظهروا تاني إلا لو الأرقام اتغيرت.</p><button class="btn sm teal" data-act="rvPreOkAll" data-confirm>كلهم صح ✓</button>
  <div class="list">${preChk.map(r=>`<div class="row stack" style="cursor:default"><span class="t">${esc(r.p.name)} · ${esc(packTitle(r.k))}</span><span class="end bar"><button class="btn sm teal" data-act="rvPreOk" data-id="${r.p.id}" data-k="${r.k.id}">صح</button><button class="btn sm" data-act="editPackUse" data-id="${r.p.id}" data-k="${r.k.id}">قبل السيستم</button></span>
    <span class="m">مكتوب ${r.k.preUsed} قبل السيستم + ${r.rec} متسجلين هنا${r.first?` (أولهم ${esc(dmy(r.first))})`:""} = خلص ${r.k.preUsed+r.rec} من ${r.k.sessions}. لو الجلسات اللي قبل السيستم متسجلة هنا كمان، قلّل «قبل السيستم».</span><span></span></div>`).join("")}</div>`:""}
  ${sec(`كشف اتخصم من باكدج (${examPack.length})`,examPack.map(v=>`<div class="row stack" style="cursor:default"><span class="t">${esc(v.patientName)} · ${esc(dmy(v.date))}</span><span class="end bar"><button class="btn sm teal" data-act="rvExam" data-id="${v.id}" data-confirm>شيله من الباكدج</button></span><span class="m">الكشف ده متسجل على ${esc(v.packName||"باكدج")}. الكشف عمره ما بيتحسب جلسة</span><span></span></div>`))}
  ${sec(`جلسات من غير نوع (${noType.length})`,noType.slice(0,30).map(v=>`<div class="row stack" style="cursor:default"><span class="t">${esc(v.patientName)} · ${esc(dmy(v.date))}</span><span class="end"></span><span class="m">${esc(staffName(v.doctorId))}${ourDoc(v.doctorId)&&physioId()?" · هتتصلح علاج طبيعي":""}</span><span></span></div>`))}
  ${sec(`جلسات على باكدج اتمسح (${lost.length})`,lost.map(r=>`<div class="row stack" style="cursor:default"><span class="t">${esc(r.p.name)}</span><span class="end"><button class="btn sm" data-act="openPatient" data-id="${r.p.id}">الملف</button></span><span class="m">${r.n} جلسة متسجلة على باكدج مش موجود في ملفه</span><span class="bar" style="grid-column:1/-1"><button class="btn sm teal" data-act="rvKeep" data-id="${r.p.id}" data-k="${r.kid}">دي اتدفعت قبل كده، سيبها</button></span></div>`))}
  ${orphan.length?`<div class="note">${orphan.length} جلسة متسجلة لمريض ملفه اتمسح.</div>`:""}
  ${LP?`<div class="panel" style="border-color:var(--warn);gap:8px"><h3 style="margin:0;font-size:15px">أنواع الليمفيديما</h3><p class="sub" style="margin:0">«${esc(LP.sessT.name)}» هيبقى اسمه <b>جلسة ليمفيديما</b> (800)${LP.examT?"":"، وهيتعمل نوع جديد <b>كشف ليمفيديما</b> (600) بنفس نسب الدكاترة اللي بره"}. 
    ${LP.toSess.length?`${LP.toSess.length} جلسة بـ 800 كانت متسجلة كشف هترجع جلسة. `:""}${LP.visits.length?`${LP.visits.length} كشف بـ 600 هيتنقل لـ «كشف ليمفيديما»: ${LP.visits.slice(0,8).map(v=>esc(v.patientName)).join("، ")}${LP.visits.length>8?"…":""}. `:""}${LP.manual.length?`و${LP.manual.length} سطر بره السيستم بـ 600 (${LP.manual.map(e=>esc(e.patient)).join("، ")}). `:""}</p>
    <button class="btn primary" data-act="lymphFix">صلّح الليمفيديما</button></div>`:""}
  ${cnt.length||examPack.length||packs.some(r=>r.low)||noType.some(v=>ourDoc(v.doctorId))?`<button class="btn primary" data-act="rvFix">صلّح العدد${examPack.length?" ورجّع الكشوفات للباكدجات":""}${packs.some(r=>r.low)?" والباكدجات الناقصة":""}${noType.some(v=>ourDoc(v.doctorId))?" ونوع الجلسات":""}</button><p class="sub" style="margin:0">الفلوس مش هتتغير، العدد بس. والتصليح بيتسجل في سجل التعديلات.</p>`:""}`;
}
let RVALL=null;
function lymphPlan(all){if(!all){const m={};for(const v of RVALL||[])m[v.id]=v;Object.assign(m,S.visits);all=Object.values(m)} // everything read by the review + what's live now // "ليمفيديما / كشف" → «جلسة ليمفيديما» (800) and «كشف ليمفيديما» (600)
  const ly=S.types.filter(t=>/ليمف/.test(t.name||""));if(!ly.length)return null;
  const examT=ly.find(t=>/^كشف\s*ليمف/.test(t.name)),sessT=ly.find(t=>t!==examT&&/كشف/.test(t.name))||ly.find(t=>t!==examT&&t.name!=="جلسة ليمفيديما")||ly.find(t=>t.name==="جلسة ليمفيديما");if(!sessT)return null;
  const isEx600=v=>!v.packId&&(num(v.price)===600||num(v.net)===600);
  const visits=all.filter(v=>v.typeId===sessT.id&&isEx600(v)); // 600 = exam; 800 = session, even if it was booked as an exam
  const toSess=all.filter(v=>v.typeId===sessT.id&&!isEx600(v)&&isExamVisit(v));
  const appts=Object.values(S.appts).filter(a=>a.typeId===sessT.id&&a.kind==="exam"&&!S.visits[a.id]);
  const manual=(S.ext?.manual||[]).filter(e=>(e.typeId===sessT.id||e.typeId==="exam")&&num(e.price)===600);
  const rename=sessT.name!=="جلسة ليمفيديما",need=rename||!examT||visits.length||toSess.length||appts.length||manual.length;
  return need?{sessT,examT,visits,toSess,appts,manual,rename,all}:null}
async function lymphFix(){const P=lymphPlan();if(!P)return;await lymphApply(P);toast("اتصلّح");sheetCountReview()}
let apptKindFix=[];
async function lymphApply(P){const db=S.db;apptKindFix=[];const exId=P.examT?.id||("t"+Date.now().toString(36));const exName="كشف ليمفيديما";
  const list=S.types.map(t=>t.id===P.sessT.id?{...t,name:"جلسة ليمفيديما"}:t);if(!P.examT)list.push({id:exId,name:exName});await db.doc("pub/types").set({list});
  if(!P.examT){const xl=(S.ext?.list||[]).map(x=>({...x,rates:[...(x.rates||[]),...(x.rates||[]).filter(r=>r.typeId===P.sessT.id).map(r=>({...r,typeId:exId}))]}));await db.doc("cfg/ext").set({list:xl},{merge:true})} // same share on the exam as on the session
  const ops=[],acc={};
  for(const v of P.visits){ops.push(["visits/"+v.id,{typeId:exId,typeName:exName,kind:"exam"}]);if(!isExamVisit(v)){const a=acc[v.patientId]||(acc[v.patientId]={c:0,e:0});a.c--;a.e++}}
  for(const v of P.toSess){ops.push(["visits/"+v.id,{kind:"session",typeName:"جلسة ليمفيديما"}]);const ap=S.appts[v.apptId||v.id];if(ap&&ap.kind==="exam")ops.push(["appts/"+ap.id,{kind:"session"}]);else if(!ap)apptKindFix.push(v.apptId||v.id);const a=acc[v.patientId]||(acc[v.patientId]={c:0,e:0});a.c++;a.e--}
  for(const a of P.appts)ops.push(["appts/"+a.id,{typeId:exId,typeName:exName}]);
  for(const v of P.all)if(v.typeId===P.sessT.id&&!P.visits.includes(v)&&!P.toSess.includes(v)&&v.typeName!=="جلسة ليمفيديما")ops.push(["visits/"+v.id,{typeName:"جلسة ليمفيديما"}]);
  for(const [pid,a] of Object.entries(acc))ops.push(["patients/"+pid,{count:inc(a.c),exams:inc(a.e)}]);
  for(let i=0;i<ops.length;i+=400){const b=db.batch();ops.slice(i,i+400).forEach(([p,d])=>b.update(db.doc(p),d));await b.commit()}
  for(const id of apptKindFix)db.doc("appts/"+id).get().then(d=>{if(d.exists&&d.data().kind==="exam")db.doc("appts/"+id).update({kind:"session"})}).catch(()=>{}); // old bookings not loaded right now
  if(P.manual.length){const ids=new Set(P.manual.map(e=>e.id));await db.doc("cfg/ext").set({manual:(S.ext?.manual||[]).map(e=>ids.has(e.id)?{...e,typeId:exId}:e)},{merge:true})}
  audit("settings","صلّح أنواع الليمفيديما",{info:`${P.visits.length} كشف اتنقل لـ «كشف ليمفيديما» · ${P.toSess.length} جلسة 800 رجعت جلسة · ${P.manual.length} سطر بره السيستم`})}
async function reviewFix(){
  if(!RV)return;const ops=[];const pt=physioId();
  for(const c of RV.cnt){ops.push(["patients/"+c.p.id,{count:c.s,exams:c.e}]);for(const id of c.tag)ops.push(["visits/"+id,{kind:"exam"}])}
  const byP={};for(const r of RV.packs)if(r.low)(byP[r.p.id]=byP[r.p.id]||{})[r.k.id]=r.rec;
  /* an exam that took a session from a package: take it off the package and give the session back */
  for(const v of RV.examPack||[]){ops.push(["visits/"+v.id,{packId:null,packName:firebase.firestore.FieldValue.delete(),kind:"exam"}]);const k=(S.patients[v.patientId]?.packs||[]).find(k=>k.id===v.packId);
    if(k){const m=(byP[v.patientId]=byP[v.patientId]||{});const hi=RV.packs.find(r=>r.k.id===k.id&&r.high);if(hi){const cur=m[k.id]!=null?m[k.id]:(k.used||0);m[k.id]=Math.max(hi.rec,cur-1)}}} /* only when the package shows more used than its real sessions */
  for(const [pid,m] of Object.entries(byP))ops.push(["patients/"+pid,{packs:S.patients[pid].packs.map(k=>m[k.id]!=null?{...k,used:m[k.id]}:k)}]);
  if(pt)for(const v of RV.noType)if(ourDoc(v.doctorId))ops.push(["visits/"+v.id,{typeId:pt,typeName:typeName(pt)}]);
  for(let i=0;i<ops.length;i+=400){const b=S.db.batch();ops.slice(i,i+400).forEach(([p,d])=>b.update(S.db.doc(p),d));await b.commit()}
  audit("session","صلّح عدد الجلسات من المراجعة",{info:`${RV.cnt.filter(c=>!c.quiet).length} مريض · ${Object.keys(byP).length} باكدج · ${RV.noType.length} جلسة من غير نوع`});
  toast("اتصلّح");sheetCountReview()}
async function rvPaper(vid,kid){const v=(RVALL||[]).find(x=>x.id===vid);if(!v||!RV)return;const p=S.patients[v.patientId],k=(p?.packs||[]).find(x=>x.id===kid);if(!k)return;
  const amt=v.paid||0,dup=k.prePaid>0?Math.min(k.prePaid,amt):0,rec=(RV.per[p.id]?.pk?.[k.id]||0)+1;
  const b=S.db.batch();b.update(S.db.doc("visits/"+vid),{packId:k.id,packName:k.name,packValue:Math.round((k.price||0)/(k.sessions||1)),price:0,discount:0,net:0,paid:0,method:"",discountReason:"",pendRenew:false});
  if(amt)b.set(S.db.collection("payments").doc(),{patientId:p.id,patientName:p.name,amount:amt,method:v.method||"cash",date:v.date,packId:k.id,note:`فلوس ${packTitle(k)} (كانت متسجلة جلسة يوم ${dmy(v.date)})`,createdAt:Date.now(),by:S.mySid});
  b.update(S.db.doc("patients/"+p.id),{charged:inc(-(v.net||0)),paid:inc(-dup),packs:p.packs.map(x=>x.id===k.id?{...x,prePaid:Math.max(0,(x.prePaid||0)-dup),paid:(x.paid||0)+amt-dup,used:rec+(x.preUsed||0)}:x)});
  await b.commit();audit("money","ورقة باكدج اتسجلت جلسة: اتحطت على الباكدج (من المراجعة)",{target:p.name,date:v.date,info:`${packTitle(k)} · الجلسة كانت ${money(v.net)}${amt?` · ${money(amt)} ${METHODS[v.method]||""} فضلوا في يومهم كدفعة على الباكدج`:""}${dup?` · اتشال ${money(dup)} من «دفع قبل السيستم»`:""} · خلص ${k.used||0} ← ${rec+(k.preUsed||0)}`});toast("اتصلّحت");sheetCountReview()}
async function rvPre(pid,kid,n){const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===kid);if(!k)return;n=Math.max(0,Math.round(+n||0));
  await S.db.doc("patients/"+pid).update({packs:p.packs.map(x=>x.id===kid?{...x,preUsed:n}:x)});audit("money","ظبط قبل السيستم (من المراجعة)",{target:p.name,info:packTitle(k),before:`قبل السيستم ${k.preUsed||0}`,after:`قبل السيستم ${n} · خلص ${k.used||0} من ${k.sessions}`});toast("اتظبط");sheetCountReview()}
async function rvOk(pid,kid,rec){const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===kid);if(!k)return;
  await S.db.doc("patients/"+pid).update({packs:p.packs.map(x=>x.id===kid?{...x,rvOk:{used:x.used||0,rec:+rec,at:Date.now()}}:x)});audit("session","سابه زي ما هو (من المراجعة)",{target:p.name,info:`${packTitle(k)} · مكتوب ${k.used||0} من ${k.sessions} · المتسجل ${rec}`});toast("تمام، مش هيظهر تاني");sheetCountReview()}
async function rvPreOk(list){const by={};for(const r of list)(by[r.p.id]=by[r.p.id]||[]).push(r);const b=S.db.batch();
  for(const [pid,rs] of Object.entries(by)){const p=S.patients[pid];b.update(S.db.doc("patients/"+pid),{packs:p.packs.map(x=>{const r=rs.find(y=>y.k.id===x.id);return r?{...x,preOk:{pre:x.preUsed||0,rec:r.rec,at:Date.now()}}:x})})}
  await b.commit();audit("session","«قبل السيستم» صح (من المراجعة)",{info:list.map(r=>`${r.p.name}: ${r.k.preUsed} + ${r.rec}`).join("، ")});toast("تمام");sheetCountReview()}
async function rvCnt(pid){const c=RV?.cnt.find(x=>x.p.id===pid);if(!c)return;const b=S.db.batch();b.update(S.db.doc("patients/"+pid),{count:c.s,exams:c.e});for(const id of c.tag)b.update(S.db.doc("visits/"+id),{kind:"exam"});
  await b.commit();audit("session","صلّح عدد جلسات مريض (من المراجعة)",{target:c.p.name,before:`${c.was} جلسة + ${c.p.exams||0} كشف`,after:`${c.s} جلسة + ${c.e} كشف`});toast("اتصلّح");sheetCountReview()}
async function rvExam(vid){const v=(RVALL||[]).find(x=>x.id===vid);if(!v||!RV)return;const p=S.patients[v.patientId];const k=(p?.packs||[]).find(x=>x.id===v.packId);
  const b=S.db.batch();b.update(S.db.doc("visits/"+vid),{packId:null,packName:firebase.firestore.FieldValue.delete(),kind:"exam"});
  const hi=k&&RV.packs.find(r=>r.k.id===k.id&&r.high);if(hi)b.update(S.db.doc("patients/"+p.id),{packs:p.packs.map(x=>x.id===k.id?{...x,used:Math.max(hi.rec,(x.used||0)-1)}:x)});
  await b.commit();audit("session","شال كشف من باكدج (من المراجعة)",{target:p?.name||v.patientName,date:v.date,info:packTitle(k||{name:v.packName||"باكدج"})+(hi?` · خلص ${k.used||0} ← ${Math.max(hi.rec,(k.used||0)-1)}`:"")});toast("اتشال");sheetCountReview()}
async function reviewPack(pid,kid,n){const p=S.patients[pid];const k0=p.packs.find(k=>k.id===kid);
  await S.db.doc("patients/"+pid).update({packs:p.packs.map(k=>k.id===kid?{...k,used:Math.min(k.sessions,n)}:k)});
  audit("money","عدّل عدد جلسات باكدج",{target:p.name,info:packTitle(k0||{name:""})+" (من المراجعة)",before:`خلص ${k0?.used||0}`,after:`خلص ${n}`});toast("اتعدّل");sheetCountReview()}
function sheetDeskStart(id){
  const a=S.appts[id];if(!a)return;const booked=apptDocs(a);
  const opts=workerOpts().sort((x,y)=>(booked.includes(y[0])?1:0)-(booked.includes(x[0])?1:0));
  openSheet(`${a.patientName} دخل مع مين؟`,`<p class="sub" style="margin:0">دوس على الدكتور اللي بدأ معاه، والوقت بيتسجل دلوقتي لوحده.</p>
  <div style="display:grid;gap:8px">${opts.map(([k,n])=>`<button class="btn ${booked.includes(k)?"primary":""}" data-act="deskStartGo" data-id="${id}" data-k="${k}">${esc(n)}${booked.includes(k)?" · ده اللي محجوز معاه":""}</button>`).join("")}</div>
  <div class="err" id="formErr"></div>`)}
async function deskStartGo(id,sid){
  const a=S.appts[id];if(!a||lockBlock(a.date))return;const booked=apptDocs(a);
  const upd={status:"started",startAt:TSV(),startBy:sid,doctors:booked.includes(sid)?booked:[sid]};if(!a.arrived)upd.arrivedT=nowHM();
  if(!booked.includes(sid)&&!a.typeId&&a.kind!=="exam"){const t=defType(sid,"");if(t){upd.typeId=t;upd.typeName=typeName(t)}}
  ptChanged(a,"started");await S.db.doc("appts/"+id).update(upd);
  if(!booked.includes(sid))audit("session","غيّر الدكتور وهو داخل",{target:a.patientName,date:a.date,before:booked.map(staffName).join(" و"),after:staffName(sid)});
  closeSheet();toast(`دخل مع ${staffName(sid)}`)}
async function apptFinishByDesk(id){ptChanged(S.appts[id],"done");await S.db.doc("appts/"+id).update({endAt:TSV(),endBy:S.mySid,status:"done"});toast("اتسجل إنها خلصت")}
async function apptEnd(id){ // doctor finishing: comment + progress (required) + photos, then stamp the end time
  const a=S.appts[id];if(!a)return;entryAppt=a;if(a.patientId)await trkLoad([a.patientId]);
  openSheet("خلصت الجلسة",`<div class="note">${esc(a.patientName)} · ${esc(kindOf(a))}${a.start?` · بدأت ${esc(a.start)}${a.startBy&&a.startBy!==S.mySid?` مع ${esc(staffName(a.startBy))}`:""}`:""}</div>
  ${a.kind==="exam"?"":progBlockNote(a)}${a.kind==="exam"?examFields(a)+pgExamQ(a):pgSessQ(a)}
  ${trackFields(a)}
  <label class="f">كومنت على الحالة ${isCup(a)?`<span class="sub">(حجامة: لو فيه حاجة بس)</span>`:`<b style="color:var(--bad)">*</b>`}<textarea id="e_note" placeholder="مثلاً: الثني بقى أحسن، زودت تمارين التقوية"></textarea></label>
  <div class="sec-title"><span class="sub">صور (لحد ${MEDIA_MAX})</span><label class="btn sm">+ صورة<input type="file" id="e_file" accept="image/*" multiple hidden></label></div>
  <div class="photos" id="e_media"></div><div class="err" id="formErr"></div>
  <button class="btn primary" data-act="saveApptEnd" data-id="${id}">سجّل إنها خلصت</button>`,
  ()=>{entryMedia=[];drawEntryMedia(false);const f=document.getElementById("e_file");f.addEventListener("change",()=>addEntryMedia(f));wirePainPattern();wireExamFields()});
}
/* an exam for a patient who already has a program: the same problem (carry on) or a new one (its own program; each old one ends or carries on) */
function pgNewOf(a){return a.newPg||EXAM_DRAFT[a.id]?.newPg||null}
function pgOldAct(a){const n=pgNewOf(a);return pgActive(TRKC[a.patientId]?.d).filter(x=>x.id!==n)}
function pgExamQ(a){const act=pgOldAct(a),dr=EXAM_DRAFT[a.id]||{};if(!a.patientId||!act.length)return "";const m=dr.pgm||"",R=` <b style="color:var(--bad)">*</b>`,t=act.map(x=>`«${esc(x.title)}»`).join(" و");
  return `<div class="hr"></div><h3 style="font-size:15px;margin:0">المشكلة مكملة؟${R}</h3><p class="sub" style="margin:2px 0">${esc(a.patientName||"")} عنده برنامج ${t}</p>
  <div style="display:grid;gap:6px"><label class="btn" style="justify-content:flex-start;gap:8px;text-align:start"><input type="radio" name="x_pgm" value="cont:${act[act.length-1].id}" ${m.startsWith("cont:")?"checked":""} style="width:auto;margin:0"> <span><b>آه، مكملة: نفس البرنامج</b><br><span class="sub">يكمل على ${t} وتعدّل فيه لو محتاج</span></span></label>
  <label class="btn" style="justify-content:flex-start;gap:8px;text-align:start"><input type="radio" name="x_pgm" value="new" ${m==="new"?"checked":""} style="width:auto;margin:0"> <span><b>لأ: مشكلة جديدة، أو القديمة رجعت تاني ← برنامج جديد</b><br><span class="sub">كل كشف وفترته ليه برنامجه. القديم يتقفل ويفضل في ملفه بكومنتاته وتحسّنه، ولو الإصابة القديمة رجعت علّم على تمارينها في البرنامج الجديد</span></span></label></div>`}
/* a session when two programs are running: which ones were worked today (that's what Reham charges: one or two parts) and the pain in each */
function pgSessQ(a){const d=TRKC[a.patientId]?.d,act=pgActive(d);if(!a.patientId||act.length<2)return "";const R=` <b style="color:var(--bad)">*</b>`;
  return `<div class="hr"></div><h3 style="font-size:15px;margin:0">اشتغلتوا على أنهي برنامج النهارده؟${R}</h3><p class="sub" style="margin:2px 0">ريهام بتحاسب على حسب اللي اتعمل: برنامج = عضو، اتنين = عضوين</p>
  ${act.map(x=>`<div class="note" style="margin:6px 0"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="x_pg" value="${x.id}" style="width:auto;margin:0"> <b>${esc(x.title)}</b></label>
   <div class="seg" style="margin-top:6px;flex-wrap:wrap"><span class="sub" style="align-self:center">الوجع فيه:</span>${[0,1,2,3,4,5,6,7,8,9,10].map(n=>`<label><input type="radio" name="x_pp_${x.id}" value="${n}"> ${n}</label>`).join("")}</div></div>`).join("")}`}
function pgReadSess(a){const d=TRKC[a.patientId]?.d,act=pgActive(d);if(!a.patientId||!act.length)return{v:null};if(act.length===1)return{v:{pgs:[act[0].id],pgPain:{}}};
  const pgs=[...document.querySelectorAll('input[name="x_pg"]:checked')].map(i=>i.value);if(!pgs.length)return{err:"علّم اشتغلتوا على أنهي برنامج النهارده"};
  const pgPain={};for(const id of pgs){const v=radio("x_pp_"+id);if(v==null||v==="")return{err:`اختار الوجع في «${pgTitle(d,id)}»`};pgPain[id]=+v}return{v:{pgs,pgPain}}}
function pgParts(d,pgs){return (pgs||[]).reduce((n,id)=>n+(+((id==="main"?(d?.pmain?.exam||(!Object.keys(d?.progs||{}).length?d?.exam:null)):d?.progs?.[id]?.exam)?.partsN)||1),0)}
function endPlanPg(id){const a=S.appts[id];if(!a?.patientId)return;const ex=readExam();if(ex.v)EXAM_DRAFT[id]={...(EXAM_DRAFT[id]||{}),...ex.v,...pgDraftQ(a)};PLAN_BACK=id;sheetPlan(a.patientId,a.patientName,null,a.newPg||EXAM_DRAFT[id]?.newPg)}
function pgDraftQ(a){return{pgm:radio("x_pgm")||""}}
function progBlockNote(a){if(!a.patientId||(a.date||"")<PROG_FROM||isCup(a)||TRKC[a.patientId]?.prog===true)return "";
  return `<div class="note" style="border:2px solid var(--bad)"><b>العيان ده مالوش برنامج.</b> الجلسة مش هتتقفل غير لما يتكتبله برنامج.<br><button class="btn sm primary" data-act="endPlan" data-id="${a.id}" style="margin-top:6px">اكتب البرنامج دلوقتي</button></div>`}
/* the program is required before a session closes: writes it, then comes back to the same «خلصت» sheet */
function endPlan(id){const a=S.appts[id];if(!a?.patientId)return;const ex=readExam();if(ex.v)EXAM_DRAFT[id]={...(EXAM_DRAFT[id]||{}),...ex.v,...pgDraftQ(a)};PLAN_BACK=id;sheetPlan(a.patientId,a.patientName)}
async function progGate(a){if(!a?.patientId||(a.date||"")<PROG_FROM||isCup(a))return "";if(TRKC[a.patientId]?.prog!==true)await trkLoad([a.patientId],true);
  const T=TRKC[a.patientId];if(T?.prog===true)return "";
  return T?.prog==null?"مقدرتش أتأكد إن العيان ده ليه برنامج. اتأكد من النت وجرب تاني":`${a.patientName||"العيان"} مالوش برنامج. لازم يتكتبله برنامج الأول، وبعدين الجلسة تتقفل`}
async function saveApptEnd(id){if(lockBlock(S.appts[id]?.date))return;const a=S.appts[id];
  const ex=a.kind==="exam"?readExam():{v:null};if(ex.v)EXAM_DRAFT[id]={...(EXAM_DRAFT[id]||{}),...ex.v,...pgDraftQ(a)};if(ex.err)return setErr(ex.err);
  const note=val("e_note").trim(),tr=readTrack();if(tr.err)return setErr(tr.err);if(!note&&!isCup(a))return setErr("لازم تكتب كومنت على الحالة قبل ما تسجّل إنها خلصت");
  const exV=ex.v?{...ex.v,date:a.date,aid:id,by:S.mySid,byName:meName(),at:Date.now()}:null;
  /* which program this exam belongs to */
  const d0=TRKC[a.patientId]?.d,act0=pgOldAct(a);let pgm=null,olds=[],examPg=null;
  if(a.kind==="exam"&&a.patientId&&act0.length){pgm=radio("x_pgm");if(!pgm)return setErr("قول المشكلة مكملة (نفس البرنامج) ولا مشكلة جديدة (برنامج جديد)");
    if(pgm==="new")olds=act0.map(x=>[x.id,"close"])}
  if(pgm==="new"){examPg=a.newPg||EXAM_DRAFT[id]?.newPg;
    if(!examPg){examPg="p"+Date.now().toString(36);const meta={title:bpNames(exV)||"برنامج جديد",status:"active",start:a.date,by:S.mySid||S.role,byName:meName(),createdAt:Date.now(),exam:exV,aid:id};
      await pgWrite(a.patientId,examPg,meta,{pid:a.patientId,name:a.patientName||""});EXAM_DRAFT[id]={...(EXAM_DRAFT[id]||{}),newPg:examPg};S.db.doc("appts/"+id).update({newPg:examPg}).catch(()=>{})}
    await trkLoad([a.patientId],true);if(!pgHas(pgData(TRKC[a.patientId]?.d,examPg))){const sh=document.getElementById("formErr");
      if(sh&&!document.querySelector('[data-act="endPlanPg"]'))sh.insertAdjacentHTML("beforebegin",`<div class="note" style="border:2px solid var(--bad)"><b>اكتب البرنامج الجديد «${esc(pgTitle(TRKC[a.patientId]?.d,examPg))}».</b> الكشف مش هيتقفل من غيره.<br><button class="btn sm primary" data-act="endPlanPg" data-id="${id}" style="margin-top:6px">اكتب البرنامج الجديد</button></div>`);
      return setErr("البرنامج الجديد لسه فاضي. دوس «اكتب البرنامج الجديد»، علّم على التمارين واحفظ، وبعدين ارجع دوس هنا تاني")}}
  else if(pgm&&pgm.startsWith("cont:"))examPg=pgm.slice(5);
  else{const pg=await progGate(a);if(pg){const sh=document.getElementById("formErr");if(sh&&!document.querySelector('[data-act="endPlan"]'))sh.insertAdjacentHTML("beforebegin",progBlockNote(a));return setErr(pg)}}
  const ps=a.kind==="exam"?{v:examPg?{pgs:[examPg],pgPain:{}}:null}:pgReadSess(a);if(ps.err)return setErr(ps.err);
  const dN=TRKC[a.patientId]?.d,pgs=ps.v?.pgs||null,pgPartsN=pgs?pgParts(dN,pgs):null;
  ptChanged({...a,docNote:note},"done");
  let saved=!a.patientId;if(a.patientId){try{await S.db.doc("plans/"+a.patientId).set({pid:a.patientId,name:a.patientName||"",track:firebase.firestore.FieldValue.arrayUnion({aid:id,date:a.date,by:S.mySid,name:meName(),at:Date.now(),...tr.v,text:note,exam:a.kind==="exam",...(pgs?{pgs,pgPain:ps.v.pgPain||{}}:{})}),...(exV?{exam:{...exV,...(examPg?{pg:examPg}:{})},examLog:firebase.firestore.FieldValue.arrayUnion({...exV,...(examPg?{pg:examPg}:{})})}:{})},{merge:true});saved=true;
    if(exV&&examPg&&pgm!=="new")await pgMeta(a.patientId,examPg,{exam:exV}).catch(()=>{});else if(exV&&!examPg&&Object.keys(dN?.progs||{}).length===0)await pgMeta(a.patientId,"main",{exam:exV}).catch(()=>{});
    {let dd=dN;for(const [oid] of olds)dd=await pgSetClose(a.patientId,dd,oid,"close","كشف جديد: مشكلة جديدة",true).catch(e=>{console.warn("close",e);return dd})}
    delete TRKC[a.patientId];delete EXAM_DRAFT[id]}catch(e){console.warn("track",e)}}
  const sum=`[${TRK_ST.find(x=>x[0]===tr.v.st)?.[1]||""} · الوجع ${tr.v.pain}/10${tr.v.romL?` · ${tr.v.romL} ${tr.v.rom}°`:""}]`;
  /* the doctor is never stuck: a session Reham already confirmed, or one already marked done, only gets the note; if the appointment can't take it, the program keeps it */
  const cur=S.appts[id]||a,body=cur.status==="done"&&cur.endAt?{docNote:saved?note:`${note} ${sum}`,media:entryMedia.slice(0,MEDIA_MAX)}:{endAt:TSV(),endBy:S.mySid,status:"done",docNote:saved?note:`${note} ${sum}`,media:entryMedia.slice(0,MEDIA_MAX)};
  if(pgs){body.pgs=pgs;body.pgNames=pgs.map(x=>pgTitle(dN,x));body.pgParts=pgPartsN}
  let apptOk=false;if(!cur.confirmed){try{await S.db.doc("appts/"+id).update(body);apptOk=true}catch(e){if(!saved)throw e;console.warn("appt note",e)}}
  if(exV&&!saved){entryAppt=null;return setErr("ورقة الكشف متحفظتش. اتأكد من النت وجرب تاني")}
  if(!saved)alertOwner("قياس التحسن متسجلش","قوانين Firebase محتاجة تتحدّث (Publish) عشان قياسات الدكاترة تتحفظ في البرنامج",4);
  if(!apptOk&&saved&&!(cur.docNote||"").trim())alertOwner(`${meName()} كتب كومنت`,`على ${a.patientName||""} (${dmy(a.date)}) · اتحفظ في البرنامج`,2);
  entryAppt=null;closeSheet();toast(apptOk?"اتسجلت. ريهام هتأكدها.":"اتسجل الكومنت والقياس ✓");
}
/* measuring progress every session: how the patient is today (better / same / worse), pain 0-10, and one range of motion */
let TRKC={},TRKL={};
/* From 31 Dec 2026 no session closes for a patient without a program, and no exam closes without its sheet (diagnosis, body parts, program) */
const PROG_FROM="2026-12-31";
/* cupping (حجامة) has no program and the comment is optional: only when there's something to say */
function isCup(x){return !!x&&/حجام|cupping|hijama/i.test([x.typeName,x.typeId&&typeName(x.typeId),x.kindLabel].filter(Boolean).join(" "))}
/* ===== a patient can have more than one program (one per problem). «main» is the original one, kept in the plan's top fields; the others sit under progs.<id>.
   Each has its meta (title, status active/closed, start, exam, a close request) and its own content (sel, goals, notes, dx, other, custom, hep). ===== */
const PF_F=["sel","goals","notes","dx","other","custom","hep"];
function pgHas(x){return Object.values(x?.sel||{}).some(v=>v&&v.on)}
function pgList(d){d=d||{};const L=[],m=d.pmain||{},ps=d.progs||{};
  if(!Object.keys(ps).length||pgHas(d)||m.title||d.updatedAt)L.push({...m,id:"main",title:m.title||(Object.keys(ps).length?((d.dx||"").trim().slice(0,40)||"البرنامج الأول"):"البرنامج"),status:m.status||"active",start:m.start||(d.createdAt?new Date(d.createdAt).toISOString().slice(0,10):"")});
  for(const [id,x] of Object.entries(ps))L.push({...x,id,title:x.title||"برنامج",status:x.status||"active",start:x.start||""});
  return L.sort((a,b)=>(a.start||"").localeCompare(b.start||""))}
function pgData(d,pg){return !pg||pg==="main"?(d||{}):(d?.progs?.[pg]||{})}
function pgActive(d){return pgList(d).filter(x=>x.status!=="closed"&&pgHas(pgData(d,x.id)))}
function pgTitle(d,pg){return pgList(d).find(x=>x.id===pg)?.title||"البرنامج"}
/* write part of one program: content/meta keys go to the right place; top = fields at the plan's top (pendN, changes…) */
function pgWrite(pid,pg,obj,top){top=top||{};if(!pg||pg==="main"){const body={...obj,...top};return S.db.doc("plans/"+pid).set(body,{mergeFields:Object.keys(body)})}
  return S.db.doc("plans/"+pid).set({...top,progs:{[pg]:obj}},{mergeFields:[...Object.keys(top),...Object.keys(obj).map(k=>`progs.${pg}.${k}`)]})}
function pgMeta(pid,pg,meta,top){if(!pg||pg==="main"){top=top||{};return S.db.doc("plans/"+pid).set({...top,pmain:meta},{mergeFields:[...Object.keys(top),...Object.keys(meta).map(k=>`pmain.${k}`)]})}return pgWrite(pid,pg,meta,top)}
function pgCloseN(d,skip){return pgList(d).filter(x=>x.closeReq&&x.status!=="closed"&&x.id!==skip).length}
function progOn(d){return !!d&&pgActive(d).length>0}
const BODY_PARTS=[["neck","الرقبة"],["shR","كتف يمين"],["shL","كتف شمال"],["elR","كوع يمين"],["elL","كوع شمال"],["wrR","رسغ / إيد يمين"],["wrL","رسغ / إيد شمال"],["ub","الظهر من فوق"],["lb","أسفل الظهر"],["hipR","حوض / فخذ يمين"],["hipL","حوض / فخذ شمال"],["knR","ركبة يمين"],["knL","ركبة شمال"],["anR","كاحل / قدم يمين"],["anL","كاحل / قدم شمال"],["jaw","الفك"]];
const BP_L=Object.fromEntries(BODY_PARTS);
function partsWord(n){n=+n||0;return n>=3?"3 أعضاء أو أكتر":n===2?"عضوين":n===1?"عضو واحد":""}
function bpNames(x){return [...(x?.bodyParts||[]).map(k=>BP_L[k]||k),...(x?.bodyOther?[x.bodyOther]:[])].join("، ")}
let EXAM_DRAFT={},PLAN_BACK=null;
/* the exam sheet the examining doctor fills when he closes a كشف: kept in the patient's program (doctors can write there) */
function examFields(a){const e=EXAM_DRAFT[a.id]||TRKC[a.patientId]?.exam||{},on=new Set(e.bodyParts||[]),R=s=>` <b style="color:var(--bad)">*</b>`;
  const ta=(k,l,req,ph)=>`<label class="f">${l}${req?R():""}<textarea id="x_${k}" placeholder="${esc(ph||"")}">${esc(e[k]||"")}</textarea></label>`;
  return `<div class="hr"></div><h3 style="font-size:15px;margin:0">ورقة الكشف</h3>
  ${ta("complaint","الشكوى",true,"مثلاً: وجع في الركبة اليمين من شهرين")}${ta("history","التاريخ المرضي والعمليات والأدوية",false)}
  ${ta("findings","الفحص (ROM، القوة، الألم من 10، الاختبارات الخاصة)",true)}
  <label class="f">التشخيص${R()}<input id="x_diagnosis" value="${esc(e.diagnosis||"")}" dir="auto"></label>
  <div class="f"><span>الأعضاء اللي هتتعالج${R()} <span class="sub">(دوس على كل مكان)</span></span>
   <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${BODY_PARTS.map(([k,l])=>`<label class="btn sm" style="justify-content:flex-start;gap:6px"><input type="checkbox" name="x_bp" value="${k}" ${on.has(k)?"checked":""} style="width:auto;margin:0"> ${l}</label>`).join("")}</div>
   <input id="x_bodyOther" value="${esc(e.bodyOther||"")}" placeholder="مكان تاني؟ اكتبه هنا" style="margin-top:6px"></div>
  <div class="f"><span>يتحسب كام عضو${R()}</span><div class="seg" id="x_nSeg">${[1,2,3].map(n=>`<label><input type="radio" name="x_n" value="${n}" ${+e.partsN===n?"checked":""}> ${partsWord(n)}</label>`).join("")}</div></div>
  <label class="f">ملاحظات<textarea id="x_notes">${esc(e.notes||"")}</textarea></label>`}
function wireExamFields(){const sh=document.querySelector("#sheetRoot .sheet");if(!sh)return;const cnt=()=>{const n=document.querySelectorAll('input[name="x_bp"]:checked').length+(val("x_bodyOther").trim()?1:0);
  if(n){const r=document.querySelector(`input[name="x_n"][value="${Math.min(3,n)}"]`);if(r)r.checked=true}};
  sh.addEventListener("change",e=>{if(e.target.name==="x_bp"||e.target.id==="x_bodyOther")cnt()})}
function readExam(){if(!document.getElementById("x_complaint"))return{v:null};
  const v={complaint:val("x_complaint").trim(),history:val("x_history").trim(),findings:val("x_findings").trim(),diagnosis:val("x_diagnosis").trim(),
    bodyParts:[...document.querySelectorAll('input[name="x_bp"]:checked')].map(i=>i.value),bodyOther:val("x_bodyOther").trim(),partsN:+(radio("x_n")||0),notes:val("x_notes").trim()};
  const miss=[!v.complaint&&"الشكوى",!v.findings&&"الفحص",!v.diagnosis&&"التشخيص",!v.bodyParts.length&&!v.bodyOther&&"الأعضاء",!v.partsN&&"يتحسب كام عضو"].filter(Boolean);
  return miss.length?{v,err:`ورقة الكشف ناقصة: ${miss.join("، ")}`}:{v}}
function examMissing(e){return !e||!e.diagnosis||!e.partsN}
async function trkLoad(pids,force){const need=[...new Set(pids)].filter(p=>p&&(force||!TRKC[p]||Date.now()-TRKC[p].at>5*60e3)&&!TRKL[p]);if(!need.length)return false;need.forEach(p=>TRKL[p]=1);
  await Promise.all(need.map(p=>S.db.doc("plans/"+p).get().then(x=>{const d=x.exists?x.data():{};TRKC[p]={track:d.track||[],prog:progOn(d),exam:d.exam||null,d,at:Date.now()}}).catch(()=>{TRKC[p]={track:[],prog:null,exam:null,at:Date.now()}}).finally(()=>delete TRKL[p])));return true}
/* is the patient getting better? looks at the last sessions the doctors scored */
function trendOf(track){const T=(track||[]).filter(x=>!x.exam).sort((a,b)=>(a.date+a.at).localeCompare(b.date+b.at));if(T.length<3)return null;
  const last3=T.slice(-3),first=T.find(x=>x.pain!=null),lp=T[T.length-1].pain,p3=T[T.length-3].pain;
  const noBetter=last3.every(x=>x.st!=="better"),painStuck=lp==null||p3==null||lp>=p3;
  if(noBetter&&painStuck)return{k:"bad",n:T.length,t:`مش بيتحسن آخر ${last3.length} جلسات`};
  const drop=first&&lp!=null?first.pain-lp:0;
  if(drop>=3||(first?.pain>0&&lp!=null&&lp<=first.pain/2)||T.slice(-2).every(x=>x.st==="better"))return{k:"good",n:T.length,t:first&&lp!=null&&drop>0?`بيتحسن · الوجع ${first.pain}←${lp}`:"بيتحسن"};
  return{k:"mid",n:T.length}}
function trendChip(a){if(!a.patientId||!(S.role==="owner"||S.role==="doctor"))return "";const c=TRKC[a.patientId];if(!c)return "";const t=trendOf(c.track);if(!t||t.k==="mid")return "";
  if(t.k==="bad")return `<button class="chip c-bad" data-act="plan" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}" data-tab="trk" style="border:0;cursor:pointer">⚠️ ${esc(t.t)} · محتاج تشوفه</button>`;
  if(S.role!=="owner")return `<button class="chip c-ok" data-act="plan" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}" data-tab="trk" style="border:0;cursor:pointer">✅ ${esc(t.t)}</button>`;
  const asked=S.patients[a.patientId]?.reviewAskedAt;return `<button class="chip c-ok" data-act="askReview" data-id="${a.patientId}" style="border:0;cursor:pointer">✅ ${esc(t.t)}${asked?" · اتطلب ريفيو":" · اطلب ريفيو ›"}</button>`}
function reviewUrl(){return S.reviewUrl||""}
function sheetReviewLink(pid){openSheet("لينك تقييم جوجل",`<p class="sub" style="margin:0">مرة واحدة بس: افتح Google Maps على المركز ← «Share a review» أو «اكتب مراجعة» ← انسخ اللينك والصقه هنا.</p>
  <label class="f">اللينك<input id="rv_url" dir="ltr" value="${esc(reviewUrl())}" placeholder="https://g.page/r/..."></label><div class="err" id="formErr"></div><button class="btn primary" data-act="reviewLinkSave" data-id="${pid||""}">حفظ</button>`)}
async function askReview(pid){const url=reviewUrl();if(!url)return sheetReviewLink(pid);const p=S.patients[pid];if(!p)return;const first=(p.name||"").trim().split(/\s+/)[0];const t=p.gender==="أنثى"?`أستاذة ${first}`:p.gender==="ذكر"?`أستاذ ${first}`:"يا فندم";
  const msg=`أهلًا ${t} 🙏 مبسوطين جدًا إن حضرتك بتتحسن معانا في Stride Clinic. لو عندك دقيقة، تقييمك لينا على جوجل هيفرق معانا جدًا:\n${url}\nشكرًا لحضرتك ❤️`;
  const n=waNumber(p.phone)||waNumber(p.phone2);window.open(`https://wa.me/${n||""}?text=${encodeURIComponent(msg)}`,"_blank","noopener");
  await S.db.doc("patients/"+pid).update({reviewAskedAt:Date.now()}).catch(()=>{});p.reviewAskedAt=Date.now();render()}
/* ---------- the patient's full file: program, every day he came and what was done, progress, how long he stayed, did he go in on time ---------- */
let PFX=null;
async function sheetPatFile(pid,name){openSheet(`ملف ${name||S.patients[pid]?.name||"العيان"}`,`<div class="empty"><b>بيجمّع الملف…</b></div>`);
  const adm=isAdmin();let plan={},ap=[],vs=[];
  const apQ=async()=>{if(adm||S.perms?.files)return (await S.db.collection("appts").where("patientId","==",pid).get()).docs.map(rowOf);
    try{return (await S.db.collection("appts").where("patientId","==",pid).where("doctors","array-contains",S.mySid).get()).docs.map(rowOf)}
    catch(e){return (await S.db.collection("appts").where("doctors","array-contains",S.mySid).get()).docs.map(rowOf).filter(a=>a.patientId===pid)}};
  await Promise.all([S.db.doc("plans/"+pid).get().then(x=>{plan=x.exists?x.data():{}}).catch(()=>{}),
    apQ().then(r=>{ap=r}).catch(()=>{}),
    adm?getFast(S.db.collection("visits").where("patientId","==",pid)).then(q=>{vs=q.docs.map(rowOf)}).catch(()=>{vs=Object.values(S.visits).filter(v=>v.patientId===pid)}):0]);
  Object.values(S.appts).forEach(a=>{if(a.patientId===pid&&!ap.some(x=>x.id===a.id))ap.push(a)});
  PFX={pid,name:name||S.patients[pid]?.name||plan.name||"",plan,rows:pfxRows(ap,vs,plan.track||[])};drawPatFile()}
function pfxRows(ap,vs,track){const R={};
  ap.forEach(a=>{if(a.dupPending)return;R[a.id]={key:a.id,date:a.date,time:a.time||null,arr:a.arrived||null,st:a.start||null,en:a.end||null,status:a.confirmed?"done":a.status||"booked",docs:apptDocs(a),note:(a.docNote||"").trim(),exam:a.kind==="exam",reason:a.cancelReason||""}});
  vs.forEach(v=>{const k=v.apptId||v.id,x=R[k],tm=v.tm||{},ex=isExamVisit(v);
    if(x){x.type=v.typeName||"";x.exam=x.exam||ex;x.status="done";x.time=x.time||tm.b||null;x.arr=x.arr||tm.a||null;x.st=x.st||tm.s||null;x.en=x.en||tm.e||null;x.note=x.note||(v.note||"").trim()}
    else R[k]={key:k,date:v.date,time:tm.b||null,arr:tm.a||null,st:tm.s||v.time||null,en:tm.e||null,status:"done",docs:[v.doctorId,v.doctor2Id].filter(Boolean),note:(v.note||"").trim(),exam:ex,type:v.typeName||""}});
  const rows=Object.values(R);
  track.slice().sort((a,b)=>(a.date+(a.at||0)).localeCompare(b.date+(b.at||0))).forEach(t=>{let x=R[t.aid];if(!x)x=rows.find(r=>r.date===t.date&&!r.tr&&!["noshow","cancelled"].includes(r.status));
    if(x){x.tr=t;if(!x.note&&t.text)x.note=t.text.trim();if(t.exam)x.exam=true}else rows.push({key:t.aid||("t"+t.at),date:t.date,status:"track",docs:[t.by].filter(Boolean),docName:t.name,note:(t.text||"").trim(),tr:t,exam:!!t.exam})});
  rows.sort((a,b)=>(a.date+(a.time||a.st||"")).localeCompare(b.date+(b.time||b.st||"")));
  let n=0;rows.forEach(r=>{if(r.status==="done"&&!r.exam)r.no=++n});return rows}
function pfxT(r){const D=(x,y)=>{const a=mins(x),b=mins(y);return a!=null&&b!=null?b-a:null};
  const dur=D(r.st,r.en),wait=D(r.arr,r.st),late=D(r.time,r.arr||r.st);
  return{dur:dur!=null&&dur>0&&dur<300?dur:null,wait:wait!=null&&wait>=0&&wait<240?wait:null,late:late!=null&&Math.abs(late)<240?late:null}}
function pfxStats(rows){const s=rows.filter(r=>r.status==="done"),T=s.map(pfxT),avg=L=>L.length?Math.round(L.reduce((a,b)=>a+b,0)/L.length):null;
  const du=T.map(t=>t.dur).filter(x=>x!=null),wa=T.map(t=>t.wait).filter(x=>x!=null),la=T.map(t=>t.late).filter(x=>x!=null);
  return{sess:s.filter(r=>!r.exam).length,exams:s.filter(r=>r.exam).length,noshow:rows.filter(r=>r.status==="noshow").length,cancel:rows.filter(r=>r.status==="cancelled").length,
    first:s[0]?.date,last:s[s.length-1]?.date,next:rows.find(r=>["booked","arrived"].includes(r.status)&&r.date>=today()),
    dur:avg(du),durN:du.length,wait:avg(wa),quick:wa.filter(x=>x<=10).length,waitN:wa.length,lateN:la.filter(x=>x>10).length,laN:la.length}}
function pfxProgram(plan){const sel=plan.sel||{},on=Object.keys(sel).filter(k=>sel[k]?.on);if(!on.length&&!plan.dx)return "";
  const nm=k=>(PFI[k]?.n||k.split(".").pop())+(sel[k].side?` (${sel[k].side==="Both"?"Rt+Lt":sel[k].side})`:"")+(sel[k].note?` · ${sel[k].note}`:"");
  const grp=[["up","Upper"],["low","Lower"],["ag","Agents"]].map(([r,l])=>{const L=on.filter(k=>k.startsWith(r+"."));return L.length?`<div><b>${l}:</b> ${esc(L.map(nm).join(" · "))}</div>`:""}).join("");
  const goals=(plan.goals||[]).filter(g=>(g||"").trim()),hep=Object.keys(plan.hep?.items||{}).filter(k=>plan.hep.items[k]?.on);
  return `<div class="card" dir="ltr" style="text-align:left;display:grid;gap:4px;padding:10px">${plan.dx?`<div><b>Diagnosis:</b> ${esc(plan.dx)}</div>`:""}${goals.length?`<div><b>Goals:</b> ${esc(goals.join(" · "))}</div>`:""}${grp}${hep.length?`<div dir="rtl" style="text-align:right"><b>تمارين البيت:</b> ${hep.length} تمرين</div>`:""}</div>`}
function pfxTrend(track){const T=(track||[]).slice().sort((a,b)=>(a.date+(a.at||0)).localeCompare(b.date+(b.at||0)));if(!T.length)return `<p class="sub">لسه مفيش قياسات للوجع والحركة.</p>`;
  const t=trendOf(T),pain=T.filter(x=>x.pain!=null),first=pain[0],last=pain[pain.length-1];
  const romL=(T.filter(x=>x.romL).slice(-1)[0]||{}).romL,rom=romL?T.filter(x=>x.romL===romL&&x.rom!=null).map(x=>({v:x.rom,d:x.date})):[];
  const bc=T.filter(x=>x.st==="better").length,sc=T.filter(x=>x.st==="same").length,wc=T.filter(x=>x.st==="worse").length;
  return `${t&&t.k!=="mid"?`<div class="note" style="border-color:${t.k==="bad"?"var(--bad)":"var(--ok)"}">${t.k==="bad"?"⚠️ ":"✅ "}${esc(t.t)}</div>`:""}
  <div class="stats">${first?`<div class="stat"><div class="k">الوجع أول مرة</div><div class="v num">${first.pain}/10</div></div><div class="stat"><div class="k">الوجع آخر مرة</div><div class="v num">${last.pain}/10</div></div>`:""}${rom.length>1?`<div class="stat"><div class="k" dir="ltr">${esc(romL)}</div><div class="v num">${rom[0].v}°←${rom[rom.length-1].v}°</div></div>`:""}</div>
  <p class="sub" style="margin:4px 0">أحسن 🟢 ${bc} · زي ما هو 🟡 ${sc} · أوحش 🔴 ${wc}</p>
  ${pain.length?`<h4 style="margin:8px 0 2px">الوجع (من 10)</h4>${trkSvg(pain.map(x=>({v:x.pain,d:x.date,tag:[...(x.when||[]).map(w=>PWI[w]),x.loc==="moved"?"↔":""].join("")})),10,"الوجع","#d64545")}`:""}
  ${rom.length?`<h4 style="margin:8px 0 2px" dir="ltr">${esc(romL)} (°)</h4>${trkSvg(rom,Math.max(20,Math.ceil((Math.max(...rom.map(x=>x.v))+10)/20)*20),"ROM","#2b6cb0")}`:""}
  ${T.some(x=>x.prayOk!=null)?`<h4 style="margin:8px 0 2px">صلوات من غير وجع (من 5)</h4>${trkSvg(T.filter(x=>x.prayOk!=null).map(x=>({v:x.prayOk,d:x.date})),5,"الصلاة","#2f9e5b")}`:""}
  ${painSummary(T)}`}
function pfxRowHtml(r){const t=pfxT(r),stc={better:"c-ok",same:"c-warn",worse:"c-bad"},stl=Object.fromEntries(TRK_ST),x=r.tr;
  const head=r.status==="track"?"قياس":r.exam?"كشف":r.no?`جلسة ${r.no}`:r.status==="noshow"?"محضرش":r.status==="cancelled"?"اتلغى":["booked","arrived","started"].includes(r.status)?(r.date>=today()?"ميعاد جاي":"ميعاد"):"جلسة";
  const who=r.docs.length?r.docs.map(staffName).join(" + "):(r.docName||"");
  const tc=[];if(r.time)tc.push(`ميعاده ${hour12(r.time)}`);if(r.arr)tc.push(`وصل ${hour12(r.arr)}`);if(r.st)tc.push(`دخل ${hour12(r.st)}`);if(r.en)tc.push(`خلص ${hour12(r.en)}`);
  const ch=[];if(t.late!=null&&t.late>10)ch.push(`<span class="chip c-warn">اتأخر ${hm(t.late)}</span>`);
  if(t.wait!=null)ch.push(t.wait<=10?`<span class="chip c-ok">دخل على طول</span>`:`<span class="chip c-warn">استنى ${hm(t.wait)}</span>`);
  if(t.dur!=null)ch.push(`<span class="chip c-acc">قعد ${hm(t.dur)}</span>`);
  if(r.status==="noshow")ch.push(`<span class="chip c-warn">محضرش</span>`);if(r.status==="cancelled")ch.push(`<span class="chip c-bad">اتلغى${r.reason?` · ${esc(r.reason)}`:""}</span>`);
  const tr=x?[x.st?`<span class="chip ${stc[x.st]}">${esc(stl[x.st])}</span>`:"",x.pain!=null?`الوجع ${x.pain}/10`:"",x.romL?`<span dir="ltr">${esc(x.romL)} ${x.rom??""}°</span>`:"",x.when?`بيوجعه ${esc(x.when.map(w=>PWL[w]).join("، "))}`:"",x.prayOk!=null?`صلّى ${x.prayOk}/5 من غير وجع`:"",x.loc==="moved"?`<b>الوجع اتنقل${x.locTxt?`: ${esc(x.locTxt)}`:""}</b>`:""].filter(Boolean).join(" · "):"";
  return `<div class="row" style="cursor:default;grid-template-columns:1fr auto;gap:4px"><span class="t"><b>${esc(dayShort(r.date))}</b> · ${head}${who?` · ${esc(who)}`:""}</span><span class="end">${isAdmin()&&r.type&&!r.exam?`<span class="sub">${esc(r.type)}</span>`:""}</span>
   ${tc.length||ch.length?`<span class="m" style="grid-column:1/-1">${tc.length?`${esc(tc.join(" · "))} `:""}${ch.join(" ")}</span>`:""}
   ${tr?`<span class="m" style="grid-column:1/-1">${tr}</span>`:""}
   ${r.note?`<span class="m" style="grid-column:1/-1;white-space:pre-wrap;color:var(--ink,#1c2434)">📝 ${esc(r.note)}</span>`:r.status==="done"&&!r.exam?`<span class="m" style="grid-column:1/-1;color:var(--bad)">مفيش كومنت على الجلسة دي</span>`:""}</div>`}
function drawPatFile(){const F=PFX;if(!F)return;const st=pfxStats(F.rows),pl=F.plan,cm=(pl.comments||[]).slice().reverse();
  const flt=F.f||"all",shown=F.rows.filter(r=>flt==="all"?true:flt==="done"?r.status==="done"||r.status==="track":["noshow","cancelled"].includes(r.status)).slice().reverse();
  const since=st.last?Math.round((new Date(today()+"T12:00")-new Date(st.last+"T12:00"))/864e5):null;
  openSheet(`ملف ${F.name}`,`<div class="bar" style="flex-wrap:wrap"><button class="btn sm" data-act="plan" data-id="${F.pid}" data-name="${esc(F.name)}" style="gap:6px">${ico("program")}البرنامج</button>${S.role!=="secretary"?`<button class="btn sm" data-act="chatNew" data-id="${F.pid}" data-name="${esc(F.name)}" style="gap:6px">${ico("chat")}محادثة عنه</button>`:""}<button class="btn sm" data-act="trackAdd" data-id="${F.pid}" data-name="${esc(F.name)}">+ سجّل التحسن</button><button class="btn sm teal" data-act="patFilePdf">PDF الملف</button>${isAdmin()&&S.patients[F.pid]?`<button class="btn sm" data-act="openPatient" data-id="${F.pid}">بيانات العيان والكشف</button>`:""}</div>
  <div class="stats"><div class="stat"><div class="k">جلسات حضرها</div><div class="v num">${st.sess}${st.exams?` <span style="font-size:13px">و${st.exams>1?st.exams+" كشف":"كشف"}</span>`:""}</div></div><div class="stat"><div class="k">محضرش / اتلغى</div><div class="v num">${st.noshow} / ${st.cancel}</div></div>
   <div class="stat"><div class="k">متوسط قعدته</div><div class="v num">${st.dur!=null?hm(st.dur):"—"}</div></div><div class="stat"><div class="k">دخل على طول</div><div class="v num">${st.waitN?`${st.quick} من ${st.waitN}`:"—"}</div></div></div>
  <p class="sub" style="margin:4px 0">${st.first?`أول مرة ${esc(dmy(st.first))} · آخر مرة ${esc(dmy(st.last))}${since!=null?` (${since?`من ${since} يوم`:"النهارده"})`:""}`:"لسه مجاش"}${st.wait!=null?` · متوسط الانتظار ${hm(st.wait)}`:""}${st.laN?` · اتأخر عن ميعاده ${st.lateN} مرة`:""}${st.next?` · <b>الميعاد الجاي: ${esc(dayShort(st.next.date))}${st.next.time?` ${esc(hour12(st.next.time))}`:""}</b>`:""}</p>
  <h4 style="margin:12px 0 4px">البرنامج</h4>${pfxProgram(pl)||`<p class="sub">لسه البرنامج متكتبش.</p>`}
  <h4 style="margin:12px 0 4px">التحسن</h4>${pfxTrend(pl.track)}
  <h4 style="margin:12px 0 4px">الأيام اللي جه فيها</h4>
  <div class="seg" style="margin-bottom:6px">${[["all","الكل"],["done","اللي جه فيها"],["miss","محضرش / اتلغى"]].map(([k,l])=>`<button class="btn sm ${flt===k?"primary":""}" data-act="patFileF" data-id="${k}">${l}</button>`).join("")}</div>
  <div class="list">${shown.map(pfxRowHtml).join("")||`<p class="sub">مفيش حاجة هنا.</p>`}</div>
  ${cm.length?`<details style="margin-top:10px"><summary style="cursor:pointer;font-weight:700">كومنتات على البرنامج (${cm.length})</summary><div class="list">${cm.map(c=>`<div class="row" style="cursor:default;grid-template-columns:1fr"><span class="t"><b>${esc(c.name||"")}</b> <span class="sub">${esc(fmtAt(c.at))}</span></span><span class="m" style="white-space:pre-wrap">${esc(c.text)}</span></div>`).join("")}</div></details>`:""}
  ${isAdmin()?`<p class="sub" style="margin-top:8px">أوقات الدخول والخروج بتتحفظ في الملف من أول ما ريهام تأكد الجلسة.</p>`:""}`)}
async function patFilePdf(btn){const F=PFX;if(!F)return;const label=btn?.textContent;if(btn){btn.disabled=true;btn.textContent="بيجهّز…"}
  try{await loadScript("vendor/jspdf.umd.min.js");const {jsPDF}=window.jspdf;const d=new jsPDF({unit:"mm",format:"a4"});const [fr,fb]=await Promise.all([b64("fonts/Amiri-Regular.ttf"),b64("fonts/Amiri-Bold.ttf")]);
    d.addFileToVFS("ar.ttf",fr);d.addFont("ar.ttf","ar","normal");d.addFileToVFS("arb.ttf",fb);d.addFont("arb.ttf","ar","bold");let wm=null;try{wm=await imgData("icons/watermark.png")}catch(e){}
    const deco=()=>{if(wm){const w=110,h=w*wm.h/wm.w;try{d.setGState(new d.GState({opacity:.3}))}catch(e){}d.addImage(wm.d,"PNG",(210-w)/2,(297-h)/2,w,h,undefined,"FAST");try{d.setGState(new d.GState({opacity:1}))}catch(e){}}};deco();
    let y=18;const need=h=>{if(y+h>282){d.addPage();deco();y=18}};
    const line=(t,o={})=>{d.setFont(o.lat?"helvetica":"ar",o.b?"bold":"normal");d.setFontSize(o.s||11);const L=d.splitTextToSize(String(t),o.w||180);L.forEach(x=>{need(6);d.text(x,o.lat?14:196,y,{align:o.lat?"left":"right"});y+=o.s&&o.s>12?7:5.6})};
    const st=pfxStats(F.rows),pl=F.plan;
    line(`ملف العيان · ${F.name}`,{b:1,s:16});line(`جلسات حضرها ${st.sess}${st.exams?` + ${st.exams} كشف`:""} · محضرش ${st.noshow} · اتلغى ${st.cancel}${st.dur!=null?` · متوسط القعدة ${hm(st.dur)}`:""}${st.waitN?` · دخل على طول ${st.quick} من ${st.waitN}`:""}`);
    if(st.first)line(`من ${dmy(st.first)} لحد ${dmy(st.last)}`);y+=2;
    const sel=pl.sel||{},on=Object.keys(sel).filter(k=>sel[k]?.on);
    if(pl.dx||on.length){line("البرنامج",{b:1,s:13});if(pl.dx)line(`Diagnosis: ${pl.dx}`,{lat:1});[["up","Upper"],["low","Lower"],["ag","Agents"]].forEach(([r,l])=>{const L=on.filter(k=>k.startsWith(r+"."));if(L.length)line(`${l}: ${L.map(k=>(PFI[k]?.n||k.split(".").pop())+(sel[k].side?` (${sel[k].side})`:"")).join(", ")}`,{lat:1,s:10})});y+=2}
    const T=(pl.track||[]).filter(x=>x.pain!=null).sort((a,b)=>(a.date+(a.at||0)).localeCompare(b.date+(b.at||0)));
    if(T.length){line("التحسن",{b:1,s:13});line(`الوجع أول مرة ${T[0].pain} من 10 وآخر مرة ${T[T.length-1].pain} من 10`,{s:11});const tr=trendOf(pl.track);if(tr&&tr.k!=="mid")line(tr.k==="bad"?tr.t:"بيتحسن",{b:1});y+=2}
    line("الأيام اللي جه فيها",{b:1,s:13});
    F.rows.filter(r=>r.status!=="booked"||r.date<today()).forEach(r=>{const t=pfxT(r),x=r.tr;need(14);d.setDrawColor(225);d.line(14,y-3.8,196,y-3.8);
      const head=r.status==="track"?"قياس":r.exam?"كشف":r.no?`جلسة ${r.no}`:r.status==="noshow"?"محضرش":r.status==="cancelled"?"اتلغى":"ميعاد";
      line(`${dayShort(r.date)} · ${head}${r.docs.length?` · ${r.docs.map(staffName).join(" + ")}`:""}`,{b:1});
      const p=[];if(r.time)p.push(`ميعاده ${hour12(r.time)}`);if(r.st)p.push(`دخل ${hour12(r.st)}`);if(t.wait!=null)p.push(t.wait<=10?"دخل على طول":`استنى ${hm(t.wait)}`);if(t.late!=null&&t.late>10)p.push(`اتأخر ${hm(t.late)}`);if(t.dur!=null)p.push(`قعد ${hm(t.dur)}`);
      if(x){if(x.st)p.push((TRK_ST.find(s=>s[0]===x.st)||[])[1]?.replace(/[🟢🟡🔴]/gu,"").trim());if(x.pain!=null)p.push(`الوجع ${x.pain}/10`)}
      if(p.length)line(p.filter(Boolean).join(" · "),{s:10});if(x?.romL)line(`${x.romL} ${x.rom??""}°`,{lat:1,s:10});if(r.note)line(r.note,{s:10})});
    d.setFont("helvetica","bold");d.setFontSize(9);d.text("Stride Clinic",14,290);await shareBlob(d.output("blob"),`File - ${F.name}.pdf`)}catch(e){console.warn(e);toast("مقدرتش أعمل الـ PDF، جرب تاني.")}finally{if(btn){btn.disabled=false;btn.textContent=label}}}
/* progress chart: pain (0-10) and range of motion over the sessions */
function trkSvg(pts,max,unit,color,inv){if(pts.length<1)return "";const tg=pts.some(p=>p.tag),W=320,H=tg?146:130,L=tg?40:28,R=tg?24:10,T=10,B=tg?40:24,iw=W-L-R,ih=H-T-B,n=pts.length;const X=i=>L+(n===1?iw/2:i*iw/(n-1)),Y=v=>T+ih-(v/max)*ih;
  const grid=[0,.25,.5,.75,1].map(f=>{const v=Math.round(max*f);return `<line x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}" stroke="currentColor" stroke-opacity=".12"/><text x="${L-4}" y="${Y(v)+3}" font-size="9" text-anchor="end" fill="currentColor" opacity=".6">${v}</text>`}).join("");
  const path=pts.map((p,i)=>`${i?"L":"M"}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:520px;height:auto;color:var(--ink,#1c2434)" role="img" aria-label="${unit}">${grid}<path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>${pts.map((p,i)=>`<circle cx="${X(i)}" cy="${Y(p.v)}" r="3.5" fill="${color}"/><text x="${X(i)}" y="${Y(p.v)-7}" font-size="9" text-anchor="middle" fill="currentColor">${p.v}</text>${n<=8||i===0||i===n-1?`<text x="${X(i)}" y="${H-8}" font-size="8" text-anchor="middle" fill="currentColor" opacity=".6">${esc(p.d.slice(8,10)+"/"+p.d.slice(5,7))}</text>`:""}${p.tag?`<text x="${X(i)}" y="${H-22}" font-size="10" text-anchor="middle">${p.tag}</text>`:""}`).join("")}</svg>${tg?`<p class="sub" style="margin:0">${Object.entries(PWI).map(([k,e])=>`${e} ${PWL[k]}`).join(" · ")} · ↔ الوجع اتنقل</p>`:""}`}
const PWI={rest:"🪑",move:"🏃",morning:"🌅",evening:"🌙",work:"💼",prayer:"🕌"};
function sheetTrackAdd(pid,name){openSheet(`سجّل التحسن · ${name||""}`,`<label class="f">يوم الجلسة<input type="date" id="e_date" value="${today()}" max="${today()}"></label>${trackFields({patientId:pid})}
  <label class="f">ملاحظة <b style="color:var(--bad)">*</b><textarea id="e_note" placeholder="مثلًا: إعادة تقييم بعد 6 جلسات، الثني بقى 110°"></textarea></label>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="trackSave" data-id="${pid}" data-name="${esc(name||"")}">حفظ</button>`,()=>wirePainPattern())}
async function trackSave(pid,name){const tr=readTrack();if(tr.err)return setErr(tr.err);const note=val("e_note").trim();if(note.length<3)return setErr("اكتب ملاحظة");const me=meName();
  await S.db.doc("plans/"+pid).set({pid,name:name||"",track:firebase.firestore.FieldValue.arrayUnion({aid:"m"+Date.now(),date:val("e_date")||today(),by:S.mySid||S.role,name:me,at:Date.now(),...tr.v,text:note,manual:true})},{merge:true});
  delete TRKC[pid];if(S.role!=="owner")alertOwner(`${me} سجّل تحسن`,`${name||""}: ${TRK_ST.find(x=>x[0]===tr.v.st)?.[1]||""} · الوجع ${tr.v.pain}/10`,3);
  toast("اتسجل ✓");PL={pid,tab:"trk"};sheetPlan(pid,name)}
function trkTab(){const T=(PL.d.track||[]).slice().sort((a,b)=>(a.date+a.at).localeCompare(b.date+b.at)),t=trendOf(T);
  const add=`<button class="btn sm teal" data-act="trackAdd" data-id="${PL.pid}" data-name="${esc(PL.name)}">+ سجّل التحسن</button>`;
  if(!T.length)return `<div dir="rtl" style="text-align:right;display:grid;gap:8px"><p class="sub">لسه مفيش قياسات. كل ما الدكتور يدوس «خلصت» بيكتب الوجع وحالة العيان، أو سجّل دلوقتي.</p>${add}</div>`;
  const pain=T.filter(x=>x.pain!=null).map(x=>({v:x.pain,d:x.date,tag:[...(x.when||[]).map(w=>PWI[w]),x.loc==="moved"?"↔":""].join("")}));const romL=(T.filter(x=>x.romL).slice(-1)[0]||{}).romL;const rom=romL?T.filter(x=>x.romL===romL&&x.rom!=null).map(x=>({v:x.rom,d:x.date})):[];
  const stc={better:"c-ok",same:"c-warn",worse:"c-bad"},stl=Object.fromEntries(TRK_ST);
  return `<div dir="rtl" style="text-align:right"><div class="bar" style="margin-bottom:6px">${add}</div>${t&&t.k!=="mid"?`<div class="note" style="border-color:${t.k==="bad"?"var(--bad)":"var(--ok)"}">${t.k==="bad"?"⚠️ ":"✅ "}${esc(t.t)}</div>`:""}
  <h4>الوجع (من 10)</h4>${trkSvg(pain,10,"الوجع","#d64545")}
  ${painSummary(T)}
  ${T.some(x=>x.prayOk!=null)?`<h4>صلوات من غير وجع (من 5)</h4>${trkSvg(T.filter(x=>x.prayOk!=null).map(x=>({v:x.prayOk,d:x.date})),5,"الصلاة","#2f9e5b")}`:""}
  ${rom.length?`<h4 dir="ltr">${esc(romL)} (°)</h4>${trkSvg(rom,Math.max(20,Math.ceil((Math.max(...rom.map(x=>x.v))+10)/20)*20),"ROM","#2b6cb0")}`:""}
  <div class="list">${T.slice().reverse().map(x=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t">${esc(dmy(x.date))} · ${esc(x.name||"")}${x.exam?" · كشف":""}</span><span class="end">${x.st?`<span class="chip ${stc[x.st]}">${esc(stl[x.st])}</span>`:""}</span>
   <span class="m" style="grid-column:1/-1">${x.pain!=null?`الوجع ${x.pain}/10`:""}${x.romL?` · ${esc(x.romL)} ${x.rom}°`:""}${x.when?` · بيوجعه: ${esc(x.when.map(w=>PWL[w]).join("، "))}${x.moveTxt?` (${esc(x.moveTxt)})`:""}`:""}${x.prayOk!=null?` · صلّى ${x.prayOk}/5 من غير وجع`:""}${x.prayRom?` · ${PRL[x.prayRom]}`:""}${x.loc==="moved"?` · <b>الوجع اتنقل${x.locTxt?`: ${esc(x.locTxt)}`:""}</b>`:""}${x.text?` · ${esc(x.text)}`:""}</span></div>`).join("")}</div></div>`}
const PWL={rest:"في الثبات",move:"مع الحركة",morning:"الصبح",evening:"بالليل",work:"وقت الشغل",prayer:"في الصلاة"},PRL={full:"صلّى بمدى كامل",partial:"صلّى بمدى جزئي",no:"صلّى على كرسي"};
function painSummary(T){const L=T.filter(x=>x.when).slice(-5);if(!L.length&&!T.some(x=>x.loc==="moved"))return "";const c={};L.forEach(x=>x.when.forEach(w=>c[w]=(c[w]||0)+1));
  const mv=[...new Set(L.map(x=>x.moveTxt).filter(Boolean))],moved=T.filter(x=>x.loc==="moved");
  return `<div class="note">${L.length?`<b>الوجع بيظهر (آخر ${L.length} جلسات):</b> ${Object.entries(c).sort((a,b)=>b[1]-a[1]).map(([k,n])=>`${PWL[k]} ×${n}`).join(" · ")}${mv.length?`<br>الحركة: ${esc(mv.join("، "))}`:""}`:""}${moved.length?`<br><b>الوجع اتنقل ${moved.length} مرة</b>: ${esc(moved.map(x=>`${dmy(x.date)}${x.locTxt?` (${x.locTxt})`:""}`).join("، "))}`:""}</div>`}
const TRK_ST=[["better","أحسن 🟢"],["same","زي ما هو 🟡"],["worse","أوحش 🔴"]];
function trackFields(a){const last=(TRKC[a.patientId]?.track||[]).filter(x=>x.romL).slice(-1)[0];
  return `<div class="f"><span>العيان النهارده <b style="color:var(--bad)">*</b></span><div class="seg">${TRK_ST.map(([k,l])=>`<label><input type="radio" name="e_st" value="${k}"> ${l}</label>`).join("")}</div></div>
  <div class="f"><span>الوجع من 10 <b style="color:var(--bad)">*</b> <span class="sub">(0 = مفيش وجع)</span></span><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px">${[0,1,2,3,4,5,6,7,8,9,10].map(n=>`<label class="btn sm" style="justify-content:center;gap:4px;padding:8px 0"><input type="radio" name="e_pain" value="${n}" style="width:auto;margin:0"> ${n}</label>`).join("")}</div></div>
  <div class="grid2"><label class="f">مدى الحركة (اختياري)<input id="e_romL" dir="ltr" value="${esc(last?.romL||"")}" placeholder="Knee flexion"></label><label class="f">كام درجة<input id="e_rom" inputmode="numeric" placeholder="${last?.rom!=null?`آخر مرة ${last.rom}°`:"مثلاً 95"}"></label></div>
  ${painPatternFields(a)}`}
/* when / how the pain shows up: at rest, with a movement, morning, night, at work, in prayer (+ how many prayers without pain and with full range), and whether it moved */
const PWHEN=[["rest","في الثبات"],["move","مع حركة معيّنة"],["morning","الصبح"],["evening","بالليل"],["work","وقت الشغل"],["prayer","في الصلاة"]];
function painPatternFields(a){const T=(TRKC[a.patientId]?.track||[]),lw=T.slice().reverse().find(x=>x.when)||{},pray=T.some(x=>x.prayOk!=null);
  return `<details ${lw.when||pray?"open":""} style="margin:6px 0"><summary style="cursor:pointer;font-weight:700">الوجع بيظهر إمتى؟ <span class="sub">(اختياري)</span></summary>
  <div class="pf-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px">${PWHEN.map(([k,l])=>`<label class="btn sm" style="justify-content:flex-start;gap:6px"><input type="checkbox" name="e_when" value="${k}" ${(lw.when||[]).includes(k)?"checked":""} style="width:auto;margin:0"> ${l}</label>`).join("")}</div>
  <label class="f" id="e_moveBox" ${(lw.when||[]).includes("move")?"":"hidden"}>أنهي حركة؟<input id="e_move" value="${esc(lw.moveTxt||"")}" placeholder="مثلاً: ثني الركبة · الطلوع على السلم · رفع الدراع"></label>
  <div id="e_prayBox" ${(lw.when||[]).includes("prayer")||pray?"":"hidden"}><div class="grid2"><label class="f">صلّى كام صلاة من غير وجع؟<select id="e_prayOk"><option value="">—</option>${[0,1,2,3,4,5].map(n=>`<option>${n}</option>`).join("")}</select></label>
   <label class="f">صلّى بمدى حركي كامل؟ (ركوع/سجود)<select id="e_prayRom"><option value="">—</option><option value="full">أيوه، كامل</option><option value="partial">جزئي</option><option value="no">لأ (على كرسي)</option></select></label></div></div>
  <div class="f"><span>مكان الوجع</span><div class="seg"><label><input type="radio" name="e_loc" value="same"> زي ما هو</label><label><input type="radio" name="e_loc" value="moved"> اتنقل</label></div></div>
  <label class="f" id="e_locBox" hidden>اتنقل فين؟<input id="e_locTxt" placeholder="مثلاً: من الركبة للسمانة"></label></details>`}
function wirePainPattern(){const sh=document.querySelector("#sheetRoot .sheet");if(!sh)return;sh.addEventListener("change",e=>{const x=e.target;if(x.name==="e_when"){const on=[...document.querySelectorAll('input[name="e_when"]:checked')].map(i=>i.value);
  document.getElementById("e_moveBox").hidden=!on.includes("move");if(on.includes("prayer"))document.getElementById("e_prayBox").hidden=false}if(x.name==="e_loc")document.getElementById("e_locBox").hidden=x.value!=="moved"})}
function readTrack(){const st=radio("e_st"),pn=radio("e_pain");if(!st)return{err:"اختار العيان النهارده أحسن ولا زي ما هو ولا أوحش"};if(pn==null||pn==="")return{err:"اختار درجة الوجع من 0 لـ 10"};
  const romL=val("e_romL").trim(),rs=val("e_rom").trim(),rom=rs===""?null:Math.round(num(rs));
  const when=[...document.querySelectorAll('input[name="e_when"]:checked')].map(i=>i.value),moveTxt=when.includes("move")?val("e_move").trim():"",po=val("e_prayOk"),pr=val("e_prayRom"),loc=radio("e_loc"),locTxt=loc==="moved"?val("e_locTxt").trim():"";
  if(when.includes("move")&&!moveTxt)return{err:"اكتب أنهي حركة بتوجعه"};if(loc==="moved"&&!locTxt)return{err:"اكتب الوجع اتنقل فين"};
  return{v:{st,pain:+pn,...(romL&&rom!=null?{romL,rom}:{}),...(when.length?{when}:{}),...(moveTxt?{moveTxt}:{}),...(po!==""?{prayOk:+po}:{}),...(pr?{prayRom:pr}:{}),...(loc?{loc}:{}),...(locTxt?{locTxt}:{})}}}
/* what stops a session from being confirmed: no comment from the doctor, no program, an exam with its sheet missing */
function apptNote(a){return (a.docNote||"").trim()||(a.logId?(S.log?.[a.logId]?.note||"").trim():"")}
function confirmBlocks(a){const out=[];if(isCup(a))return out;if((a.date||"")>=PROG_FROM&&!apptNote(a))out.push("الدكتور لسه ما كتبش كومنت على الجلسة. خليه يدوس «خلصت» ويكتب الكومنت");
  if(a.patientId&&(a.date||"")>=PROG_FROM){const T=TRKC[a.patientId];if(T?.prog!==true)out.push(T?.prog==null?"مقدرتش أتأكد إن العيان ليه برنامج، اتأكد من النت":"العيان مالوش برنامج. الدكتور لازم يكتبه الأول");
    if(a.kind==="exam"&&examMissing(T?.exam))out.push("ورقة الكشف ناقصة (التشخيص وعدد الأعضاء). الدكتور يملاها لما يدوس «خلصت»")}
  return out}
function examChip(e){return e&&e.partsN?`<div class="note" style="border:2px solid var(--acc,#2b3f86)"><b style="font-size:17px">${esc(partsWord(e.partsN))}</b>${bpNames(e)?` · ${esc(bpNames(e))}`:""}${e.diagnosis?`<br>التشخيص: ${esc(e.diagnosis)}`:""}</div>`:""}
function pgChip(a){return a.pgNames?.length>1||a.pgParts>1?`<div class="note" style="border:2px solid var(--acc,#2b3f86)"><b style="font-size:17px">${esc(partsWord(a.pgParts))}</b> · ${esc((a.pgNames||[]).join(" + "))}<div class="sub">اللي اتعمل في الجلسة دي</div></div>`:""}
async function sheetApptConfirm(id){
  const a0=S.appts[id];if(!a0)return;if(a0.patientId)await trkLoad([a0.patientId]);
  const a=S.appts[id];if(!a)return;const p=S.patients[a.patientId];const prov=provisionalCredit(a);const blocks=confirmBlocks(a),ex=TRKC[a.patientId]?.exam;
  const involved=[...new Set([a.startBy,a.endBy,...apptDocs(a)].filter(x=>x&&isDoc(x)))];
  const opts=[...involved.map(s=>({v:`full:${s}`,l:`حالة كاملة لـ ${staffName(s)}`}))];
  if(involved.length>=2){const x=prov.mode==="split"?[prov.a,prov.b]:involved.slice(0,2);opts.push({v:`split:${x[0]}:${x[1]}`,l:`نص ونص: ${staffName(x[0])} و${staffName(x[1])}`})}
  const def=prov.mode==="split"?`split:${prov.a}:${prov.b}`:`full:${prov.a}`;
  const price=S.prices[a.typeId];
  openSheet("تأكيد الجلسة",`${pgChip(a)}${blocks.length?`<div class="note" style="border:2px solid var(--bad)"><b>الجلسة دي مش هتتأكد:</b><br>${blocks.map(esc).join("<br>")}</div>`:""}${examChip(ex)}
  <div class="note"><b>${esc(a.patientName)}</b> · ${esc(kindOf(a))}<br>${esc(apptTimes(a))}${a.docNote?`<br>كومنت الدكتور: ${esc(a.docNote)}`:""}${a.media?.length?`<div class="photos" style="margin-top:8px">${mediaImgs(a.media)}</div>`:""}</div>
  <div class="seg">${opts.map(o=>`<label><input type="radio" name="c_credit" value="${o.v}" ${o.v===def?"checked":""}> ${esc(o.l)}</label>`).join("")}</div>
  <label class="f">نوع الجلسة<select id="c_type">${typeOptions(a.kind==="exam"?a.typeId:defType(a.startBy||apptDocs(a)[0],a.typeId))}</select></label>
  <input type="hidden" id="c_pat" value="${esc(p?pLabel(p):a.patientName)}">
  ${moneyFields("c",{price:price??"",paid:price??"",method:"cash"})}
  <div class="err" id="formErr"></div>
  <button class="btn primary" data-act="saveApptConfirm" data-id="${id}">تأكيد وتسجيل الجلسة</button>`,
  ()=>{wireMoney("c","c_type");wirePack("c",a.kind==="exam"?{packId:null,exam:true}:a.bill==="single"?{packId:null}:null,"c_type")});
}
async function saveApptConfirm(id){
  const a=S.appts[id];if(!a)return;if(a.patientId&&confirmBlocks(a).length)await trkLoad([a.patientId],true);const bl=confirmBlocks(a);if(bl.length)return setErr(bl[0]);
  const cv=radio("c_credit")||"";const [mode,x,y]=cv.split(":");
  if(!x)return setErr("اختار الحالة تتحسب لمين");const type=val("c_type");if(!type)return setErr("اختار نوع الجلسة");
  const mny=readMoney("c");const me=moneyError(mny);if(me)return setErr(me);
  const credit=mode==="split"?{mode:"split",a:x,b:y}:{mode:"full",a:x};
  const v={date:a.date,time:a.start||a.time,patientId:a.patientId,patientName:a.patientName,doctorId:credit.a,doctor2Id:credit.b||null,completion:credit.mode==="split"?"half":"full",typeId:type,typeName:typeName(type),...mny,apptId:id,kind:a.kind==="exam"?"exam":"session",tm:{b:a.time||null,a:a.arrived||null,s:a.start||null,e:a.end||null},note:(a.docNote||"").trim()||null,createdAt:Date.now(),by:S.mySid};
  const b=S.db.batch(),acc={};addPackPay(b,acc,{id:a.patientId,name:a.patientName},v,a.date);
  b.set(S.db.doc("visits/"+id),v);visitEffect(acc,v,1);flushPatients(b,acc);
  (a.media||[]).forEach((data,i)=>b.set(S.db.doc(`photos/a_${id}_${i}`),{patientId:a.patientId,data,at:Date.now(),from:"session",date:a.date,by:a.endBy||a.startBy||"",note:a.docNote||""}));
  b.update(S.db.doc("appts/"+id),{confirmed:true,confirmedBy:S.mySid,confirmedAt:Date.now(),visitId:id,credit});
  /* the patient's file learns he has a program, and an exam copies its sheet there (Reham sees the body parts) */
  const T=TRKC[a.patientId],pf=S.patients[a.patientId];if(pf&&T){const up={};if(T.prog===true&&!pf.prog)up.prog=true;const e=T.exam;
    if(a.kind==="exam"&&e){for(const k of ["complaint","history","findings","diagnosis","bodyOther","notes"])if((e[k]||"").trim())up[k]=e[k].trim();Object.assign(up,{bodyParts:e.bodyParts||[],partsN:e.partsN||null,examDate:a.date,...(e.by?{examDoctor:e.by}:{})})}
    if(Object.keys(up).length)b.update(S.db.doc("patients/"+a.patientId),up)}
  await b.commit();closeSheet();toast("اتأكدت واتسجلت الجلسة");
  if(!apptNote(a)){const ds=[...new Set([a.endBy,a.startBy,credit.a,credit.b].filter(x=>x&&isDoc(x)))];alertOwner(`${ds.map(staffName).join(" و")||"الدكتور"} مكتبش كومنت`,`على جلسة ${a.patientName} (${dmy(a.date)})`,3)}
}
/* Reham can record a session (money/package) before the patient shows up: that alone doesn't mean he came */
function preRec(a){return (a.status||"booked")==="booked"&&!a.confirmed&&!a.arrived&&!a.start&&a.date>=today()&&!!S.visits[a.id]}
function cameAppt(a){if(preRec(a))return false;return ["arrived","started","done"].includes(a.status)||!!S.visits[a.id]||!!a.confirmed}
/* ---------- sessions of the day: what actually happened (came / cancelled, when, with whom, paid) ---------- */
const SESS_STATUS=[["booked","مستني"],["arrived","وصل"],["started","جوه الجلسة"],["done","خلصت"],["noshow","محضرش"],["cancelled","كنسل"]];
function lateMin(a){const b=mins(a.time),x=mins(a.arrived);return b!=null&&x!=null?x-b:null}
function lateChip(a){const l=lateMin(a);return l!=null&&l>10?`<span class="chip c-warn">اتأخر ${hm(l)}</span>`:""}
function payChip(a){
  if(["noshow","cancelled"].includes(a.status))return "";
  const v=S.visits[a.id];const P=payerOf(a.patientId);
  return (v?(preRec(a)?`<span class="chip c-mute">اتسجلت مقدّم · لسه مجاش</span> `:""):`<span class="chip c-mute">لسه ما اتسجلش</span> `)+(P?`<span class="chip c-acc">على ${esc(P.name)}</span>`:dueChip(a));
}
/* the patient's standing discount on a single session of this type (e.g. 100 off every time) */
function rDisc(pid,tid){const d=S.patients[pid]?.rdisc||{};return d[tid]||d["*"]||null}
function lastParts(pid,tid){const v=Object.values(S.visits).filter(x=>x.patientId===pid&&x.parts&&!x.packId&&(!tid||x.typeId===tid)).sort((x,y)=>(y.date||"").localeCompare(x.date||""))[0];return v?.parts||1}
/* what a booked, not yet recorded session will cost: 0 on a package (paid through the package), the single price otherwise
   (his own price per session, or by body parts like his last single session), less his standing discount; null = price not known */
function expectDue(a){
  const pid=a.patientId,tid=a.typeId,p=S.patients[pid];if(!p)return null;
  if(a.kind==="exam"){const pr=singleDefault(tid,true);return pr?{amt:Math.round(pr),price:Math.round(pr),disc:0}:null} // an exam costs the exam price (500, lymphedema 600), it isn't «حسابه خالص»
  const sing=a.bill==="single";if(!sing&&packsFor(pid,tid)[0])return {amt:0,pack:true};
  if(!sing&&packPatient(pid,tid))return {amt:0,pend:true};
  let price=tid?p.rates?.[tid]:null,parts=null;
  if(price==null&&tid){if(partsType(tid)){parts=lastParts(pid,tid);price=partsPrice(tid,parts)}else price=singleDefault(tid)}
  if(price==null)return null;const d=Math.min(price,num(rDisc(pid,tid)?.amt));
  return {amt:Math.max(0,Math.round(price-d)),price:Math.round(price),disc:d,parts};
}
/* what a booking is expected to bring in today (the «هيدفع» on its chip) and the old debt apart; 0 for a club that pays later or a session on a package */
function dueAmt(a){const p=S.patients[a.patientId];if(!p||payerOf(a.patientId))return{pay:0,old:0};
  const bal=Math.round((p.charged||0)-(p.paid||0)),v=S.visits[a.id];let cur=0;
  if(v)cur=Math.max(0,Math.round((v.net||0)-(v.paid||0)));
  else{const x=expectDue(a);if(x?.pend)cur=Math.round(pendPrice(a.patientId,a.typeId)||0);else if(x)cur=x.amt}
  const old=v?bal-cur:bal;return{pay:old<0?Math.max(0,cur+old):cur,old:Math.max(0,old)}}
function dayDue(appts,loose){const rows=[],seenOld=new Set();let pay=0,old=0;
  for(const a of appts){if(["noshow","cancelled"].includes(a.status))continue;const x=dueAmt(a);const o=seenOld.has(a.patientId)?0:x.old;seenOld.add(a.patientId);
    if(x.pay||o)rows.push({id:a.patientId,name:a.patientName,time:a.time,pay:x.pay,old:o});pay+=x.pay;old+=o}
  for(const v of loose){const c=Math.max(0,Math.round((v.net||0)-(v.paid||0)));if(c){rows.push({id:v.patientId,name:v.patientName,time:v.time,pay:c,old:0});pay+=c}}
  return{pay,old,rows}}
/* money chip on a booked session: old debt apart from what this session costs, so «عليه» only means money he really owes from before */
function dueChip(a){
  const p=S.patients[a.patientId];if(!p)return "";
  const bal=Math.round((p.charged||0)-(p.paid||0)),v=S.visits[a.id];
  let cur=null,x=null; // cur = what this session still needs, already inside the balance or not
  if(v){if(!preRec(a))return patBalChip(a.patientId);cur=Math.max(0,Math.round((v.net||0)-(v.paid||0)))}
  else{x=expectDue(a);if(!x)return patBalChip(a.patientId);cur=x.amt}
  const old=v?bal-cur:bal,tot=old+cur;
  if(x?.pend){const pr=pendPrice(a.patientId,a.typeId);return `<span class="chip c-warn">الباكدج خلص · يجدد أو ${pr?money(pr):"منفردة"}</span>${old>0?` <span class="chip c-bad">عليه ${money(old)} من قبل</span>`:old<0?` <span class="chip c-ok">ليه ${money(-old)}</span>`:""}`}
  const disc=x?.disc?` (بعد خصم ${money(x.disc)})`:"";
  if(!cur)return old>0?`<span class="chip c-bad">عليه ${money(old)} من قبل</span>`:old<0?`<span class="chip c-ok">ليه ${money(-old)}</span>`:`<span class="chip c-ok">حسابه خالص</span>`;
  if(old>0)return `<span class="chip c-bad">المطلوب ${money(tot)}</span> <span class="chip c-mute">${money(old)} من قبل + ${money(cur)} الجلسة دي${disc}</span>`;
  if(old<0)return tot>0?`<span class="chip c-warn">هيدفع ${money(tot)}</span> <span class="chip c-mute">الجلسة ${money(cur)}${disc} − ليه ${money(-old)}</span>`
    :`<span class="chip c-ok">الجلسة من رصيده</span>${tot<0?` <span class="chip c-ok">ويفضل ليه ${money(-tot)}</span>`:""}`;
  return `<span class="chip c-warn">هيدفع ${money(cur)}${disc}</span>`;
}
/* a booking whose day passed and nobody closed it (came / didn't come): counted nowhere until the owner or Reham closes it */
const CLOSED_BEFORE="2026-12-01"; // نوفمبر اتقفل: الحجوزات المفتوحة قبل كده اتقفلت زي ما هي (مش بتتحسب ومش بتظهر في التنبيهات)
function visDays(){const k=Object.keys(S.visits).length+":"+Object.keys(S.appts).length;if(S._vdK!==k){S._vdK=k;S._vd=new Set(Object.values(S.visits).map(v=>v.patientId+"|"+v.date))}return S._vd}
function pastOpen(a){return (a.date||"")>=CLOSED_BEFORE&&!visDays().has(a.patientId+"|"+a.date)&&(a.date||"")<today()&&!a.walkin&&!["cancelled","noshow"].includes(a.status)&&!S.visits[a.id]&&!a.confirmed&&shownAppt(a)}
function pastOpenPanel(){const L=Object.values(S.appts).filter(pastOpen).sort((a,b)=>((a.date||"")+(a.time||"")).localeCompare((b.date||"")+(b.time||"")));if(!L.length)return "";
  if(!S.ui.pastOpen)return `<button class="note tap" data-act="pastToggle" style="display:block;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit;border-color:var(--bad)">فيه <b>${L.length}</b> حجز عدّى معاده ولسه مفتوح (من ${esc(dayShort(L[0].date))}). <b style="color:var(--bad)">دوس هنا تقفلهم ›</b></button>`;
  return `<div class="panel" style="border-color:var(--bad)"><div class="bar"><h2 class="grow" style="margin:0">حجوزات عدّى معادها ولسه مفتوحة (${L.length})</h2><button class="btn sm" data-act="pastToggle">اقفل القايمة</button></div><p class="sub" style="margin:0">مش بتتحسب في أي رقم، لا الباكدج ولا رقم الجلسة الجاية، لحد ما تتقفل. «جه» تسجّلها وتختار على الباكدج ولا منفردة. «مجاش / لغى» تكتب لغى إمتى.</p>
  <div class="list">${L.map(a=>`<div class="row stack" style="cursor:default"><span class="t">${esc(dayShort(a.date))} ${esc(tShow(a.time))} · ${esc(a.patientName)}</span><span class="end bar"><button class="btn sm teal" data-act="pastCame" data-id="${a.id}">جه</button><button class="btn sm danger" data-act="quickCancel" data-id="${a.id}">مجاش / لغى</button></span><span class="m">${esc([a.kind==="exam"?"كشف":(a.typeName||"جلسة"),apptDocs(a).map(staffName).join(" + ")].filter(Boolean).join(" · "))}</span><span></span></div>`).join("")}</div></div>`}
function needsRecord(a){return (a.date||"")>=CLOSED_BEFORE&&a.status==="done"&&(!S.visits[a.id]||!a.creditSet)&&shownAppt(a)} // finished, but Reham hasn't settled doctor + money yet
function sameSlot(x,a){return x.patientId===a.patientId&&x.date===a.date&&(x.time===a.time||(!!a.typeId&&x.typeId===a.typeId))}
function dupOf(a){ // an earlier booking for the same patient, same day, same time or same session type → this one is a duplicate
  if(!a||a.dupOk||["cancelled","noshow"].includes(a.status))return null;
  return Object.values(S.appts).find(x=>x.id!==a.id&&sameSlot(x,a)&&!["cancelled","noshow"].includes(x.status)&&((x.createdAt||0)<(a.createdAt||0)||((x.createdAt||0)===(a.createdAt||0)&&x.id<a.id)))||null}
function dupPending(a){return !!dupOf(a)&&!S.visits[a.id]} // waits for the owner; hidden from everyone else until then
function shownAppt(a){return !dupPending(a)}
function dupPanel(){ // owner: duplicates waiting for approval
  const list=Object.values(S.appts).filter(a=>a.date>=today()&&dupPending(a)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  if(!list.length)return "";
  if(S.role!=="owner")return `<div class="note">فيه ${list.length} حجز مكرر مستني موافقة د. محي، ومش هيظهر لحد ما يوافق.</div>`;
  return `<div class="panel" style="border-color:var(--bad)"><h2>حجوزات مكررة محتاجة موافقتك</h2><div class="list">${list.map(a=>{const o=dupOf(a);return `<div class="row stack" style="cursor:default"><span class="t">${esc(a.patientName)} · ${esc(dayLabel(a.date))} ${esc(hour12(a.time))} <span class="chip c-bad">مكرر</span></span>
  <span class="end bar"><button class="btn sm teal" data-act="okDup" data-id="${a.id}">وافق</button><button class="btn sm danger" data-act="delDupAppt" data-id="${a.id}" data-confirm>امسح</button></span>
  <span class="m">${esc(a.typeName||"")} مع ${esc(apptDocs(a).map(staffName).join(" و"))} · عنده حجز تاني الساعة ${esc(hour12(o.time))} ${esc(o.typeName||"")} مع ${esc(apptDocs(o).map(staffName).join(" و"))}${a.by?` · حجزه ${esc(staffName(a.by))}`:""}</span><span></span></div>`}).join("")}</div></div>`}
async function okDup(id){const a=S.appts[id];if(!a)return;await S.db.doc("appts/"+id).update({dupOk:true,dupOkAt:Date.now()});audit("session","وافق على حجز مكرر",{target:a.patientName,date:a.date,info:`${hour12(a.time)} · ${a.typeName||""}`});toast("اتوافق عليه، وبقى ظاهر")}
function dupNotify(body){ // tell the owner a duplicate is waiting
  if(S.role==="owner")return;const o=dupOf(body);if(!o)return;
  alertOwner(`حجز مكرر محتاج موافقتك`,`${body.patientName} · ${dmy(body.date)} ${hour12(body.time)} ${body.typeName||""} · عنده حجز تاني ${hour12(o.time)} · ${staffName(S.mySid)}`,4)}
async function delDupAppt(id){const a=S.appts[id];if(!a||S.visits[id]||!dupOf(a)||S.role!=="owner"&&!a.by)return;
  await S.db.doc("appts/"+id).delete();delete S.live.appts[id];forget("appts",id);audit("session","مسح حجز مكرر",{target:a.patientName,date:a.date,info:`الساعة ${hour12(a.time)}`});toast("الحجز المكرر اتمسح")}
/* tapping a stat on the day's sessions lists who is behind the number */
function statSheet(k){
  const d=S.ui.date,appts=Object.values(S.appts).filter(a=>a.date===d&&shownAppt(a)).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
  const loose=Object.values(S.visits).filter(v=>v.date===d&&!(v.apptId&&S.appts[v.apptId]));
  const docs=a=>{const v=S.visits[a.id];return v?visitDocs(v):apptDocs(a).map(staffName).join(" + ")};
  const row=(t,end,m)=>`<div class="row" style="cursor:default"><span class="t">${t}</span><span class="end">${end||""}</span><span class="m">${m||""}</span><span></span></div>`;
  let title="",body="";
  if(k==="came"){title="اللي جم";
    const st=a=>a.status==="arrived"?`<span class="chip c-warn">مستني${waitMin(a)!=null?` من ${hm(waitMin(a))}`:""}</span>`:a.status==="started"?`<span class="chip c-acc">جوه دلوقتي${apptElapsed(a)!=null?` من ${hm(apptElapsed(a))}`:""}</span>`:a.status==="done"||a.confirmed||a.end?`<span class="chip c-ok">خلص${a.end?` ${esc(hour12(a.end))}`:""}</span>`:`<span class="chip c-ok">اتسجلت</span>`;
    const list=appts.filter(cameAppt),pre=appts.filter(preRec);
    const order={arrived:0,started:1,done:2};list.sort((a,b)=>order[a.status]-order[b.status]||(a.time||"").localeCompare(b.time||""));
    body=(list.length||loose.length)?`<div class="list">${list.map(a=>row(esc(a.patientName),st(a),esc([`ميعاده ${hour12(a.time)}`,docs(a),apptTimes(a)].filter(Boolean).join(" · ")))).join("")}${loose.map(v=>row(esc(v.patientName),`<span class="chip c-ok">اتسجلت</span>`,esc(visitDocs(v)))).join("")}</div>`:`<div class="empty"><b>محدش جه لسه</b></div>`;
    if(pre.length)body+=`<h4 style="margin:12px 0 4px">اتسجلوا مقدّم ولسه مجوش (${pre.length})</h4><div class="list">${pre.map(a=>row(esc(a.patientName),`<span class="chip c-mute">لسه مجاش</span>`,esc([`ميعاده ${hour12(a.time)}`,docs(a)].filter(Boolean).join(" · ")))).join("")}</div>`;
    const c={arrived:list.filter(a=>a.status==="arrived").length,started:list.filter(a=>a.status==="started").length,done:list.filter(a=>a.status==="done").length+loose.length};
    body=`<div class="stats"><div class="stat"><div class="k">مستني</div><div class="v num">${c.arrived}</div></div><div class="stat"><div class="k">جوه دلوقتي</div><div class="v num">${c.started}</div></div><div class="stat"><div class="k">خلص</div><div class="v num">${c.done}</div></div></div>`+body}
  else if(k==="no"){title="محضروش أو كنسلوا";const list=appts.filter(a=>["noshow","cancelled"].includes(a.status));
    body=list.length?`<div class="list">${list.map(a=>row(esc(a.patientName),`<span class="chip ${a.status==="noshow"?"c-warn":"c-bad"}">${a.status==="noshow"?"محضرش":"اتلغى"}</span>`,esc([`ميعاده ${hour12(a.time)}`,docs(a),a.cancelReason||""].filter(Boolean).join(" · ")))).join("")}</div>`:`<div class="empty"><b>مفيش</b></div>`}
  else if(k==="paid"){title="اتحصّل النهارده";const items=[];
    for(const v of Object.values(S.visits))if(v.date===d&&(v.paid||0))items.push({n:v.patientName,a:v.paid,m:v.method,w:`جلسة ${v.typeName||""}`,act:"editVisit",id:v.id});
    for(const p of Object.values(S.payments))if(p.date===d&&!noCash(p)&&(p.amount||0))items.push({n:p.patientName||p.payerName,a:p.amount,m:p.method,w:p.kind==="payer"?"دفعة من جهة":p.packId?`على ${packTitle(packOf(p.patientId,p.packId)||{name:"باكدج"})}`:"دفعة",act:"editPay",id:p.id});
    items.sort((a,b)=>b.a-a.a);body=items.length?`<p class="sub" style="margin:0 0 6px">دوس على أي واحدة تفتحها وتعدّل فيها (التاريخ، المبلغ…).</p><div class="list">${items.map(x=>`<button class="row" data-act="${x.act}" data-id="${esc(x.id)}"><span class="t">${esc(x.n)}</span><span class="end"><span class="money">${money(x.a)}</span></span><span class="m">${esc(`${METHODS[x.m]||"كاش"} · ${x.w}`)}</span><span></span></button>`).join("")}</div>`:`<div class="empty"><b>متحصّلش حاجة لسه</b></div>`}
  else if(k==="owe"){title="المفروض يتحصّل";const D=dayDue(appts,loose);
    body=D.rows.length?`<p class="sub" style="margin:0 0 6px">المبلغ اللي على كل حجز («هيدفع»)، والفلوس القديمة لوحدها. الإجمالي ${money(D.pay)}${D.old?` · وفلوس قديمة ${money(D.old)}`:""}.</p><div class="list">${D.rows.map(r=>`<button class="row" data-act="openPatient" data-id="${r.id}"><span class="t">${esc(r.name)}</span><span class="end">${r.pay?`<span class="chip c-warn">هيدفع ${money(r.pay)}</span>`:""}${r.old?` <span class="chip c-bad">عليه ${money(r.old)} من قبل</span>`:""}</span><span class="m">${esc(t12(r.time||""))}</span><span></span></button>`).join("")}</div>`:`<div class="empty"><b>مفيش فلوس مستنية من حجوزات اليوم</b></div>`}
  openSheet(`${title} · ${dayLabel(d)}`,body);
}
function lockNote(d){return isLocked(d)?`<div class="note">🔒 شهر ${esc(monthLabel(d.slice(0,7)))} مقفول${S.role==="owner"?"، وانت بس اللي تقدر تعدّل فيه":"، ومينفعش يتعدّل فيه"}.</div>`:""}
/* the patient's name opens his file (sessions he came to, cancelled, his packages and money) without searching for him */
function patLink(a){return a.patientId&&S.patients[a.patientId]&&isAdmin()?`<button class="patlink" data-act="openPatient" data-id="${a.patientId}" title="افتح ملفه" style="all:unset;cursor:pointer;font-weight:700;text-decoration:underline dotted;text-underline-offset:4px">${esc(a.patientName)} 📂</button>`:esc(a.patientName)}
function sessionRow(a){
  const v=S.visits[a.id];const docs=v?visitDocs(v):apptDocs(a).map(staffName).join(" + ");
  const dup=false; // pending duplicates are hidden and handled in the owner's panel
  if(isLocked(a.date)&&S.role!=="owner")return `<div class="row stack" style="cursor:default"><span class="t">${esc(tShow(a.time))} · ${esc(a.patientName)} ${apptChip(a)} ${payChip(a)}</span><span class="end"></span><span class="m">${esc([kindOf(a),docs].filter(Boolean).join(" · "))}</span><span class="end m">${esc(apptTimes(a))}</span></div>`;
  const quick=(dup?`<button class="btn sm danger" data-act="delDupAppt" data-id="${a.id}" data-confirm>امسح المكرر</button>`:"")+(a.status==="booked"&&!dup?`<button class="btn sm" data-act="quickArrive" data-id="${a.id}">${ico("wait")}وصل</button>`:"")
    +(["booked","arrived"].includes(a.status)&&a.date===today()?`<button class="btn sm teal" data-act="deskStart" data-id="${a.id}">${ico("in")}دخل</button>`:"")
    +(a.status==="started"&&a.date===today()?`<button class="btn sm" data-act="deskEnd" data-id="${a.id}">${ico("out")}خرج</button>`:"")
    +(needsRecord(a)?`<button class="btn sm teal" data-act="openSession" data-id="${a.id}">أكّد</button>`:""); // cancel, open, move, file: long press
  return `<div class="row stack srow" data-appt="${a.id}" style="cursor:default"><span class="t">${esc(tShow(a.time))} · ${patLink(a)} ${dup?`<span class="chip c-bad">حجز مكرر</span>`:""} ${apptChip(a)} ${waitChip(a)} ${lateChip(a)} ${payChip(a)}</span>
  <span class="end bar">${quick}</span>
  <span class="m">${packMismatch(a)} ${[kindOf(a),docs,a.status==="cancelled"&&a.cancelReason?a.cancelReason:""].filter(Boolean).map(esc).join(" · ")}${a.status==="done"&&!(a.docNote||"").trim()&&!v?` <span class="chip c-warn">الدكتور مكتبش كومنت</span>`:""}</span><span class="end m">${esc(apptTimes(a))}</span>
  ${renewChip(a)||trendChip(a)?`<span class="m" style="grid-column:1/-1">${renewChip(a)} ${trendChip(a)}</span>`:""}</div>`;
}
let PENDBACK=false;
function sheetPending(){const L=Object.values(S.appts).filter(needsRecord).sort((a,b)=>(a.date+(a.time||"")).localeCompare(b.date+(b.time||"")));
  if(!L.length){PENDBACK=false;closeSheet();toast("كله اتأكد ✓");return}
  openSheet(`مستنية تأكيدك (${L.length})`,`<div class="list">${L.map(a=>`<button class="row" data-act="pendOpen" data-id="${a.id}"><span class="t">${esc(a.patientName)}</span><span class="end"><span class="btn sm teal">أكّد</span></span><span class="m">${esc(dayLabel(a.date))}${a.date===today()?" · النهارده":""} · ${esc(tShow(a.time))} · ${esc(apptDocs(a).map(staffName).join(" + ")||"مفيش دكتور")}<br>${esc(kindOf(a))}</span><span></span></button>`).join("")}</div>
  <p class="sub" style="margin:0">بعد ما تأكد كل واحدة بترجع للستة دي لوحدها.</p>`)}
function vSessions(){
  const d=S.ui.date;ensureMonth(d.slice(0,7));
  const appts=Object.values(S.appts).filter(a=>a.date===d&&shownAppt(a)).sort((a,b)=>(a.time||"").localeCompare(b.time||""));setTimeout(()=>syncLabels(appts),0);
  const loose=Object.values(S.visits).filter(v=>v.date===d&&!(v.apptId&&S.appts[v.apptId])).sort((a,b)=>(a.time||"").localeCompare(b.time||""));
  const ps=Object.values(S.payments).filter(p=>p.date===d);
  let remain=0;const dm=dayMoney(x=>x===d),cash=dm.cash,insta=dm.insta,visa=dm.visa;
  const due=dayDue(appts,loose);remain=due.pay; // what today's bookings are expected to pay (their «هيدفع»), old debts apart
  const came=appts.filter(cameAppt).length+loose.length;
  if(S.role==="owner")trkLoad(appts.map(a=>a.patientId)).then(ch=>{if(ch)render()});
  const missing=Object.values(S.appts).filter(needsRecord);
  return `${d!==today()?`<div class="note" style="border:2px solid var(--warn,#f2a93b);display:flex;align-items:center;gap:10px;flex-wrap:wrap"><b style="flex:1">⚠ إنت بتشوف ${d===addDays(today(),1)?"بكرة":d===addDays(today(),-1)?"امبارح":"يوم تاني"}: ${esc(dayLabel(d))}، مش النهارده</b><button class="btn sm primary" data-act="dToday">ارجع للنهارده</button></div>`:""}<div class="bar">${dayNav("day","dayPick",d)}<span class="sub grow">${esc(dayLabel(d))}${d===today()?" · النهارده":""}</span><button class="btn" data-act="newPay">+ دفعة</button><button class="btn primary" data-act="newWalkin">+ جلسة من غير ميعاد</button></div>
  ${lockNote(d)}${dayNeedsBtn(appts)}${dayStrip(appts,loose)}
  ${false?`<button class="note tap" data-act="pendList" style="display:block;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit">فيه <b>${missing.length}</b> جلسة خلصت ومستنية تأكيدك للدكتور والفلوس${missing.some(a=>a.date!==d)?"، منهم في أيام تانية":""}. <b style="color:var(--acc,#2b3f86)">دوس هنا تشوفهم ›</b></button>`:""}
  <div class="stats">
    <button class="stat tap" data-act="statList" data-k="paid"><div class="k">اتحصّل للمركز (كاش · InstaPay · فيزا) ›</div><div class="v money">${money(cash+insta+visa)}</div><div class="sub">${money(cash)} · ${money(insta)} · ${money(visa)}</div></button>
    <button class="stat tap" data-act="statList" data-k="owe"><div class="k">المفروض يتحصّل من حجوزات اليوم ›</div><div style="font-weight:400;font-size:14px;line-height:1.5;margin-top:4px"><div style="color:var(--warn,#f2a93b)">هيدفعوا ${money(due.pay)}</div><div style="color:var(--bad,#ef6b6b)">+ ${money(due.old)} فلوس قديمة</div></div><div class="v money" style="color:${due.pay+due.old?"inherit":"var(--muted)"}">${money(due.pay+due.old)}</div></button>
  </div>
  ${appts.length?`<p class="sub" style="margin:0 0 6px">دوس مطوّل على الجلسة: تغيير، إلغاء، فتح، والملف.</p>`:""}
  ${appts.length||loose.length?`<div class="list">${appts.filter(dayFilt).map(sessionRow).join("")}${loose.map(v=>`<button class="row" data-act="editVisit" data-id="${v.id}"><span class="t">${esc(tShow(v.time))} · ${esc(v.patientName)} ${v.completion==="half"&&!v.doctor2Id?`<span class="chip c-warn">نص</span>`:""}</span><span class="end">${v.packId?`<span class="chip c-teal">من الباكدج</span>`:v.pendRenew?`<span class="chip c-warn">مستنية التجديد · أو ${money(pendPrice(v.patientId,v.typeId)||0)}</span>`:(v.net||0)-(v.paid||0)>0?`<span class="chip c-bad">عليه ${money((v.net||0)-(v.paid||0))}</span>`:`<span class="chip c-ok">مدفوعة</span>`}</span><span class="m">${esc(visitDocs(v))} · ${esc(v.typeName||"")}</span><span></span></button>`).join("")}</div>`
  :`<div class="empty"><b>مفيش جلسات اليوم ده</b>المواعيد اللي اتحجزت لليوم ده بتظهر هنا لوحدها، والحالة اللي جت من غير ميعاد ضيفها من «+ جلسة من غير ميعاد».</div>`}
  ${ps.length?`<div class="panel"><h2>دفعات وخصومات اليوم ده</h2><div class="list">${ps.map(p=>`<button class="row" data-act="editPay" data-id="${p.id}"><span class="t">${esc(p.patientName)} ${p.kind==="discount"?`<span class="chip c-acc">خصم</span>`:""}</span><span class="end money">${money(p.amount)}</span><span class="m">${p.kind==="discount"?esc(p.reason||""):(METHODS[p.method]||"")}${p.kind!=="discount"&&p.note?" · "+esc(p.note):p.kind!=="discount"&&p.packId?" · على "+esc(packTitle((S.patients[p.patientId]?.packs||[]).find(k=>k.id===p.packId)||{name:"باكدج"})):""}</span><span></span></button>`).join("")}</div></div>`:""}`;
}
/* the day screen kept quiet: every «needs you» notice behind one button, a one-line summary, and exams / sessions apart */
function dayNeeds(){const d=S.ui.date,appts=Object.values(S.appts).filter(a=>a.date===d&&shownAppt(a)),missing=Object.values(S.appts).filter(needsRecord);
  return [callsBanner(),dupPanel(),pastOpenPanel(),countAlert(),dayNoProg(appts),missing.length?`<button class="note tap" data-act="pendList" style="display:block;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit">فيه <b>${missing.length}</b> جلسة خلصت ومستنية تأكيد للدكتور والفلوس. <b>›</b></button>`:""].filter(x=>x&&x.trim())}
function dayNeedsBtn(){const L=dayNeeds();if(!L.length)return "";
  return `<button class="note tap" data-act="dayNeeds" style="display:flex;align-items:center;gap:10px;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit;border:2px solid var(--warn,#f2a93b)"><b style="font-size:17px;flex:1">محتاج منك ${L.length} ${L.length===1?"حاجة":"حاجات"}</b><span class="pill a">›</span></button>`}
/* the doctor's day: the same quiet summary (no money), and what's waiting on him behind one button */
function docNeeds(all){const out=[],cs=cameSet();for(const a of all){if(NOT_ON(a)||isCup(a))continue;
    if(a.status==="done"&&!(a.docNote||"").trim())out.push(`<button class="row" data-act="apptEnd" data-id="${a.id}"><span class="t">${esc(tShow(a.time))} · ${esc(a.patientName||"")}</span><span class="end"><span class="chip c-warn">اكتب الكومنت</span></span></button>`);
    else if(a.patientId&&(a.date||"")>=PROG_FROM&&(cs.has(a.patientId)||["started","done"].includes(a.status))&&TRKC[a.patientId]?.prog===false)out.push(`<button class="row" data-act="plan" data-id="${a.patientId}" data-name="${esc(a.patientName||"")}"><span class="t">${esc(tShow(a.time))} · ${esc(a.patientName||"")}</span><span class="end"><span class="chip c-bad">مالوش برنامج</span></span></button>`)}
  return out}
function docNeedsBtn(all){const L=docNeeds(all);if(!L.length)return "";
  return `<button class="note tap" data-act="docNeeds" style="display:flex;align-items:center;gap:10px;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit;border:2px solid var(--warn,#f2a93b)"><b style="font-size:17px;flex:1">محتاج منك ${L.length} ${L.length===1?"حاجة":"حاجات"}</b><span class="pill a">›</span></button>`}
function sheetDocNeeds(){const d=S.ui.date,all=Object.values(S.appts).filter(a=>a.date===d&&apptDocs(a).includes(S.mySid)&&shownAppt(a)).sort((a,b)=>(a.time||"").localeCompare(b.time||"")),L=docNeeds(all);
  openSheet("محتاج منك",L.length?`<p class="sub" style="margin:0">الجلسة مش بتتقفل من غير كومنت وبرنامج.</p><div class="list">${L.join("")}</div>`:`<div class="empty"><b>مفيش حاجة مستنياك ✓</b></div>`)}
function docStrip(all){const live=all.filter(a=>!NOT_ON(a)),ex=live.filter(a=>a.kind==="exam").length,ss=live.length-ex,done=live.filter(a=>a.status==="done").length,left=live.length-done,no=all.length-live.length,f=S.ui.dayF||"all";
  const n=(v,l)=>`<div style="flex:1;padding:4px 0"><div class="num" style="font-size:22px;font-weight:800">${v}</div><div class="sub" style="margin:0">${l}</div></div>`;
  const tab=(k,l)=>`<label><input type="radio" name="dayF" value="${k}" data-act="dayF" ${f===k?"checked":""}> ${l}</label>`;
  return `<div class="panel" style="padding:10px 12px"><div style="display:flex;gap:4px;text-align:center">${n(ex,"كشف")}${n(ss,"جلسة")}${n(done,"خلصت")}${n(left,"لسه")}${no?n(no,"لغوا / مجوش"):""}</div>
  <div class="seg" style="margin-top:8px">${tab("all",`الكل (${ex+ss})`)}${tab("exam",`كشوفات (${ex})`)}${tab("sess",`جلسات (${ss})`)}</div></div>`}
function sheetDayNeeds(){const L=dayNeeds();openSheet("محتاج منك",L.length?L.join(""):`<div class="empty"><b>مفيش حاجة مستنياك ✓</b></div>`)}
const NOT_ON=a=>["cancelled","noshow"].includes(a.status);
function dayFilt(a){const f=S.ui.dayF||"all";return f==="all"||(f==="exam"?a.kind==="exam":a.kind!=="exam")}
function dayStrip(appts,loose){const live=appts.filter(a=>!NOT_ON(a)),ex=live.filter(a=>a.kind==="exam").length,ss=live.length-ex+loose.length,came=appts.filter(cameAppt).length+loose.length,left=live.filter(a=>!cameAppt(a)).length,no=appts.length-live.length,f=S.ui.dayF||"all";
  const n=(v,l,k)=>`<button class="tap" ${k?`data-act="statList" data-k="${k}"`:""} style="flex:1;background:none;border:0;color:inherit;font:inherit;padding:4px 0;cursor:pointer"><div class="num" style="font-size:22px;font-weight:800">${v}</div><div class="sub" style="margin:0">${l}</div></button>`;
  const tab=(k,l)=>`<label><input type="radio" name="dayF" value="${k}" data-act="dayF" ${f===k?"checked":""}> ${l}</label>`;
  return `<div class="panel" style="padding:10px 12px"><div style="display:flex;gap:4px;text-align:center">${n(ex,"كشف")}${n(ss,"جلسة")}${n(came,"جم","came")}${n(left,"لسه")}${no?n(no,"لغوا / مجوش","no"):""}</div>
  <div class="seg" style="margin-top:8px">${tab("all",`الكل (${ex+ss})`)}${tab("exam",`كشوفات (${ex})`)}${tab("sess",`جلسات (${ss})`)}</div></div>`}
/* the late cancels / no-shows counted on him provisionally: asked about at his next session */
function openCharges(a){return Object.values(S.visits).filter(v=>v.patientId===a.patientId&&v.charge&&!v.chargeReviewed&&v.id!==a.id&&(v.date||"")<=(a.date||"")).sort((x,y)=>(x.date||"").localeCompare(y.date||""))}
function chargeAskHtml(a){const L=openCharges(a);if(!L.length||!isAdmin())return "";
  return `<div class="note" style="border-color:var(--bad);display:grid;gap:6px"><b>قبل الجلسة دي: ${L.map(v=>`${esc(dayShort(v.date))} ${v.status==="noshow"?"مجاش":"لغى متأخر"}`).join("، ")}، واتحسبت عليه ${L.length>1?`${L.length} جلسات`:"جلسة"} مبدئياً. كان عنده سبب؟</b>
  <label><input type="radio" name="s_chg" value="keep" style="width:auto"> مفيش سبب: تفضل محسوبة</label>
  <label><input type="radio" name="s_chg" value="waive" style="width:auto"> عنده سبب واتنازلنا (استثناء): تترجع ومتتحسبش</label>
  <label class="f">السبب (لو استثناء)<input id="s_chgwhy" placeholder="مثلاً كان تعبان، أو ظرف طارئ"></label></div>`}
/* the answer: kept → stays counted; waived → the provisional session is taken back and the old booking marked as an exception */
function chargeAnswer(b,acc,a){const L=openCharges(a);if(!L.length)return {ok:true};const r=radio("s_chg");if(!r)return{err:"جاوب: الجلسة اللي اتحسبت عليه المرة اللي فاتت كان ليه سبب ولا لأ"};
  const why=val("s_chgwhy").trim();if(r==="waive"&&!why)return{err:"اكتب سبب الاستثناء"};
  for(const v of L){if(r==="keep")b.update(S.db.doc("visits/"+v.id),{chargeReviewed:true,chargeReviewedBy:S.mySid,chargeReviewedAt:Date.now()});
    else{b.delete(S.db.doc("visits/"+v.id));visitEffect(acc,v,-1);b.update(S.db.doc("appts/"+(v.apptId||v.id)),{lateExempt:{reason:why,by:S.mySid,at:Date.now()}})}}
  return{ok:true,r,L,why}}
function sheetSession(id){
  const a=S.appts[id];if(!a)return;const v=S.visits[id];const p=S.patients[a.patientId];
  const prov=provisionalCredit(a);const useVisit=v&&(a.creditSet||!a.startBy);
  const d1=(useVisit?v.doctorId:prov.a)||apptDocs(a)[0]||"";const d2=useVisit?(v.doctor2Id||""):(prov.mode==="split"?prov.b:"");
  const comp=v&&!v.doctor2Id?(v.completion||"full"):"full";
  const docOpts=sel=>workerOpts().map(([k,n])=>`<option value="${k}" ${sel===k?"selected":""}>${esc(n)}</option>`).join("");
  const price=S.prices[v?.typeId||a.typeId];
  openSheet(`${a.patientName}`,`
  <div class="note">${esc(kindOf(a))} · ميعاده ${esc(a.date)} ${esc(tShow(a.time))} ${lateChip(a)}${a.docNote?`<br>كومنت الدكتور: ${esc(a.docNote)}`:""}${a.media?.length?`<div class="photos" style="margin-top:8px">${mediaImgs(a.media)}</div>`:""}</div>
  ${chargeAskHtml(a)}
  <label class="f">الحالة<select id="s_status">${SESS_STATUS.map(([k,l])=>`<option value="${k}" ${a.status===k?"selected":""}>${l}</option>`).join("")}</select></label>
  <label class="f" id="s_cancelbox" hidden>سبب الإلغاء<select id="s_creason">${["المريض لغى","المركز لغى","اتأجل لميعاد تاني"].map(r=>`<option ${a.cancelReason===r?"selected":""}>${r}</option>`).join("")}</select></label>${cancelWhenHtml("sc",a)}
  <div id="s_body" style="display:grid;gap:12px">
  <div class="grid2"><label class="f">وصل الساعة<input type="time" id="s_arr" value="${a.arrived||""}"></label><label class="f">دخل الساعة<input type="time" id="s_start" value="${a.start||""}"></label><label class="f">خلص الساعة<input type="time" id="s_end" value="${a.end||""}"></label></div>
  <div class="grid2"><label class="f">الدكتور اللي اشتغل<select id="s_doc1"><option value="">—</option>${docOpts(d1)}</select></label>
  <label class="f">اشتغلها<select id="s_comp"><option value="full" ${comp==="full"?"selected":""}>حالة كاملة</option><option value="half" ${comp==="half"?"selected":""}>نص حالة</option></select></label>
  <label class="f">دكتور تاني (نص ونص)<select id="s_doc2"><option value="">مفيش</option>${docOpts(d2)}</select></label></div>
  <div class="hr"></div>
  <div class="grid2"><label class="f">نوع الجلسة<select id="s_type">${typeOptions(v?.typeId||(a.kind==="exam"?a.typeId:defType(a.startBy||apptDocs(a)[0],a.typeId)))}</select></label>
  ${a.kind==="exam"?"":`<label class="f">رقم الجلسة (لو عايز تغيّره)<input id="s_no" inputmode="numeric" value="${a.sessNo||""}" placeholder="${esc((kindOf(a).match(/\d+/)||[""])[0])}"></label>`}</div>
  <input type="hidden" id="s_pat" value="${esc(p?pLabel(p):a.patientName)}">
  ${moneyFields("s",v||{price:price??"",paid:"",method:"cash"})}
  <p class="sub" style="margin:0">الفلوس تقدر تسجلها في أي وقت، قبل الجلسة أو بعدها، وتعدّلها لما يدفع الباقي.</p></div>
  <div class="err" id="formErr"></div>
  <button class="btn primary" data-act="saveSession" data-id="${id}">حفظ</button>`,
  ()=>{wireMoney("s","s_type");wirePack("s",a.kind==="exam"?{packId:v?.packId||null,exam:true}:v?{packId:v.packId}:a.bill==="single"?{packId:null}:null,"s_type");
    const st=document.getElementById("s_status");const cw=wireCancelWhen("sc",a,()=>st.value==="cancelled"?val("s_creason"):st.value==="noshow"?"محضرش من غير ما يبلغ":"");document.getElementById("s_creason").addEventListener("change",cw);
    const sync=()=>{const x=st.value;document.getElementById("s_cancelbox").hidden=x!=="cancelled";document.getElementById("s_body").hidden=["noshow","cancelled"].includes(x);cw()};
    st.addEventListener("change",()=>{const x=st.value,set=(i)=>{const el=document.getElementById(i);if(!el.value&&S.ui.date===today())el.value=nowHM()};
      if(["arrived","started","done"].includes(x))set("s_arr");if(["started","done"].includes(x))set("s_start");if(x==="done")set("s_end");sync()});
    document.getElementById("s_doc2").addEventListener("change",e=>{if(e.target.value)document.getElementById("s_comp").value="half"});sync()});
}
async function saveSession(id){
  const a=S.appts[id];if(!a)return;const old=S.visits[id];const status=val("s_status");if(lockBlock(a.date))return;
  const b=S.db.batch(),acc={};const ref=S.db.doc("appts/"+id);
  if(["noshow","cancelled"].includes(status)){
    const cf=cancelFields(a,status==="noshow"?"محضرش من غير ما يبلغ":val("s_creason"),"sc");if(cf._err)return setErr(cf._err);
    b.update(ref,{status,cancelReason:status==="cancelled"?val("s_creason"):null,...cf,cancelRec:Date.now(),cancelRecBy:S.mySid});
    if(old){b.delete(S.db.doc("visits/"+id));visitEffect(acc,old,-1)}
    if(cf.lateCancel)chargeVisit(b,acc,{...a,status});flushPatients(b,acc);
    await b.commit();apptGoneNotify(a,status,status==="cancelled"?val("s_creason"):"");audit("session",status==="cancelled"?"لغى جلسة":"سجّل إنه محضرش",{target:a.patientName,date:a.date,info:old?`واتمسح تسجيلها (السعر ${money(old.net||0)}، مدفوع ${money(old.paid||0)})`:"",del:!!old&&!!(old.paid)});
    if(old&&!(cf.lateCancel&&lateOn())){delete S.live.visits[id];forget("visits",id)}closeSheet();toast(status==="cancelled"?"اتسجل إنه كنسل":"اتسجل إنه محضرش");
    if(status==="cancelled"&&val("s_creason")==="اتأجل لميعاد تاني")setTimeout(()=>rebook(a,cf.movedTo),350);return;
  }
  const doc1=val("s_doc1"),doc2=val("s_doc2")&&val("s_doc2")!==doc1?val("s_doc2"):"";
  const upd={status,arrivedT:val("s_arr")||null,startT:val("s_start")||null,endT:val("s_end")||null,cancelReason:null,doctors:[...new Set([...apptDocs(a),doc1,doc2].filter(Boolean))]};
  if(doc1&&!a.startBy)upd.startBy=doc1;
  const type=val("s_type");
  if(type){
    if(!doc1)return setErr("اختار الدكتور اللي اشتغل");
    const mny=readMoney("s");const me=moneyError(mny);if(me)return setErr(me);
    const vis={date:a.date,time:val("s_start")||a.time,patientId:a.patientId,patientName:a.patientName,doctorId:doc1,doctor2Id:doc2||null,completion:doc2?"half":val("s_comp"),typeId:type,typeName:typeName(type),...mny,apptId:id,kind:a.kind==="exam"?"exam":"session",by:S.mySid};
    addPackPay(b,acc,{id:a.patientId,name:a.patientName},vis,a.date);
    const lbl=a.kind==="exam"?null:sessionInfo(a.patientId,a.kind,id,a.date,a.time,type);if(lbl&&(!old||vis.packId!==(old.packId||null))){const pk=(S.patients[a.patientId]?.packs||[]).find(k=>k.id===vis.packId);upd.kindLabel=pk?`جلسة ${Math.min((pk.used||0)+1,pk.sessions)} من ${pk.sessions} · ${packTitle(pk)}`:lbl.label;upd.packId=vis.packId||null}
    upd.typeId=type;upd.typeName=typeName(type);
    if(document.getElementById("s_no")){const n=Math.round(num(val("s_no")))||null;upd.sessNo=n;upd.kindLabel=withNo(upd.kindLabel||kindOf(a),n)}
    if(mny.parts){const base=String(upd.kindLabel||a.kindLabel||kindOf(a)).replace(/ · (عضو واحد|عضوين|3 أعضاء)$/,"");upd.kindLabel=base+" · "+partsTxt(mny.parts)}
    b.__vis=vis;if(old)b.update(S.db.doc("visits/"+id),vis);else b.set(S.db.doc("visits/"+id),{...vis,createdAt:Date.now()});
    visitEffect(acc,old,-1);visitEffect(acc,vis,1);keepMoney(b,acc,old,vis,"s");fixDiscFrom(b,"s",a.patientId,type,vis);
    const ca=["arrived","started","done"].includes(status)?chargeAnswer(b,acc,a):{ok:true};if(ca.err)return setErr(ca.err);
    if(ca.L)audit("session",ca.r==="waive"?"استثناء لغي متأخر/غياب (المرة الجاية)":"الغياب/اللغي المتأخر اتحسب (اتأكد المرة الجاية)",{target:a.patientName,date:a.date,info:ca.L.map(v=>dmy(v.date)).join("، ")+(ca.why?` · ${ca.why}`:"")});
    flushPatients(b,acc);
    if(a.media?.length&&!a.photosCopied){a.media.forEach((data,i)=>b.set(S.db.doc(`photos/a_${id}_${i}`),{patientId:a.patientId,data,at:Date.now(),from:"session",date:a.date,by:a.endBy||a.startBy||"",note:a.docNote||""}));upd.photosCopied=true}
    upd.visitId=id;upd.credit=doc2?{mode:"split",a:doc1,b:doc2}:{mode:"full",a:doc1};upd.creditSet=status==="done";
  }
  ptChanged(a,status,{arrived:upd.arrivedT,start:upd.startT,end:upd.endT});
  if(old){const v2=b.__vis||{};const ch=diffs([["السعر",old.net||0,v2.net??old.net??0],["المدفوع",old.paid||0,v2.paid??old.paid??0],["الدكتور",visitDocs(old),v2.doctorId?visitDocs(v2):visitDocs(old)],["كاملة/نص",old.completion||"full",v2.completion||old.completion||"full"]]);
    if(upd.sessNo!==undefined&&(upd.sessNo||null)!==(a.sessNo||null))ch.push(`رقم الجلسة: ${a.sessNo||"تلقائي"} ← ${upd.sessNo||"تلقائي"}`);
    if(ch.length)audit("session","عدّل جلسة",{target:a.patientName,date:a.date,info:ch.join(" · ")})}
  b.update(ref,upd);await b.commit();closeSheet();toast("اتحفظت");
}
async function quickArrive(id){if(lockBlock(S.appts[id]?.date))return;ptChanged(S.appts[id],"arrived");await S.db.doc("appts/"+id).update({status:"arrived",arrivedT:S.ui.date===today()?nowHM():(S.appts[id]?.time||null)});toast("اتسجل وصوله")}
/* the patient cancelled: when he called decides early (24 h or more before) or late (less, or didn't show up). Late cancels are only recorded for now:
   nothing is taken from the package or charged until the owner switches that on (cfg lateCharge). An exception (with a reason) never counts */
const CANCEL_REASONS=["المريض لغى","المركز لغى","اتأجل لميعاد تاني","محضرش من غير ما يبلغ"];
function apptAt(a){const d=new Date(`${a.date}T${a.time||"12:00"}:00`);return isNaN(d)?null:d}
function cancelFields(a,reason,pfx){
  if(reason==="محضرش من غير ما يبلغ")return{cancelBy:"patient",lateCancel:true,cancelWhen:"noshow",cancelAt:Date.now(),cancelHrs:null,cancelNote:null};
  if(reason==="المريض لغى"){const w=pfx?radio(pfx+"_when"):"";if(!w)return{_err:"اختار: لغى قبل الميعاد بـ 24 ساعة أو أكتر، ولا أقل"};return{cancelBy:"patient",lateCancel:w==="late",cancelWhen:w,cancelAt:Date.now(),cancelHrs:null,cancelNote:null}}
  if(reason==="المركز لغى"){const why=pfx?val(pfx+"_why").trim():"";if(!why)return{_err:"اكتب المركز لغى ليه"};return{cancelBy:"clinic",lateCancel:false,cancelWhen:null,cancelNote:why,cancelAt:Date.now(),cancelHrs:null}}
  if(reason==="اتأجل لميعاد تاني"){const w=pfx?radio(pfx+"_mwhen"):"";if(pfx&&!w)return{_err:"اختار: أجّل قبل الميعاد بـ 24 ساعة أو أكتر، ولا أقل"};
    return{cancelBy:"moved",lateCancel:w==="late",cancelWhen:w||null,cancelNote:null,cancelAt:Date.now(),cancelHrs:null,movedTo:pfx?{date:val(pfx+"_nd")||a.date||"",time:val(pfx+"_nt")||""}:null}}
  return{cancelBy:"moved",lateCancel:false,cancelWhen:null,cancelNote:null,cancelAt:Date.now(),cancelHrs:null}}
function hrsTxt(h){if(h==null)return "";if(h<=0)return "بعد الميعاد";if(h<1)return `قبلها بـ ${Math.max(1,Math.round(h*60))} دقيقة`;if(h<48)return `قبلها بـ ${Math.round(h)} ساعة`;return `قبلها بـ ${Math.round(h/24)} يوم`}
/* late cancels and no-shows count against the patient only once the owner switches it on (cfg/rules lateCharge) */
function lateOn(){return !!S.rules?.lateCharge}
/* small follow-up questions under the reason they belong to (part: when / why / note; none = all three) */
function cancelWhenHtml(pfx,a,part){const sm="font-size:13px;font-weight:400;display:flex;gap:6px;align-items:center";
  const when=`<div id="${pfx}_whenbox" style="display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;margin:-2px 10px 4px;padding:6px 10px;border-inline-start:3px solid var(--line,#d9e2ef)" hidden><span class="sub" style="font-size:12px">لغى إمتى؟</span><label style="${sm}"><input type="radio" name="${pfx}_when" value="early" style="width:auto"> قبلها بـ 24 ساعة أو أكتر</label><label style="${sm}"><input type="radio" name="${pfx}_when" value="late" style="width:auto"> قبلها بأقل من 24 ساعة</label></div>`;
  const why=`<label class="f" id="${pfx}_whybox" style="margin:-2px 10px 4px;font-size:13px" hidden>المركز لغى ليه؟ (لازم)<input id="${pfx}_why" placeholder="مثلاً الدكتور اعتذر، أو الكهربا قاطعة"></label>`;
  const note=`<div class="note" id="${pfx}_wnote" style="font-size:13px" hidden></div>`;
  const move=`<div id="${pfx}_movebox" style="display:grid;gap:6px;margin:-2px 10px 4px;padding:6px 10px;border-inline-start:3px solid var(--line,#d9e2ef)" hidden>
    <div style="display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center"><span class="sub" style="font-size:12px">أجّل إمتى؟</span><label style="${sm}"><input type="radio" name="${pfx}_mwhen" value="early" style="width:auto"> قبلها بـ 24 ساعة أو أكتر</label><label style="${sm}"><input type="radio" name="${pfx}_mwhen" value="late" style="width:auto"> قبلها بأقل من 24 ساعة</label></div>
    <div style="display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center"><span class="sub" style="font-size:12px">اتأجل لـ</span><label style="${sm}"><input type="radio" name="${pfx}_mto" value="time" style="width:auto"> ساعة تانية نفس اليوم</label><label style="${sm}"><input type="radio" name="${pfx}_mto" value="day" style="width:auto"> يوم تاني</label></div>
    <div class="grid2" style="font-size:13px"><label class="f" id="${pfx}_ndbox" hidden>اليوم الجديد<input type="date" id="${pfx}_nd" value="${esc(a.date||"")}"></label><label class="f">الساعة الجديدة<input type="time" id="${pfx}_nt" value=""></label></div></div>`;
  return part==="when"?when:part==="why"?why:part==="note"?note:part==="move"?move:when+why+move+note}
function wireCancelWhen(pfx,a,getReason){const box=document.getElementById(pfx+"_whenbox"),why=document.getElementById(pfx+"_whybox"),mv=document.getElementById(pfx+"_movebox"),nt=document.getElementById(pfx+"_wnote");if(!box)return;
  const upd=()=>{const r=getReason(),w=radio(pfx+"_when"),mw=radio(pfx+"_mwhen");box.hidden=r!=="المريض لغى";why.hidden=r!=="المركز لغى";if(mv){mv.hidden=r!=="اتأجل لميعاد تاني";const nd=document.getElementById(pfx+"_ndbox");if(nd)nd.hidden=radio(pfx+"_mto")!=="day";if(radio(pfx+"_mto")==="time")document.getElementById(pfx+"_nd").value=a.date||""}
    const late=r==="محضرش من غير ما يبلغ"||(r==="المريض لغى"&&w==="late")||(r==="اتأجل لميعاد تاني"&&mw==="late"),early=(r==="المريض لغى"&&w==="early")||(r==="اتأجل لميعاد تاني"&&mw==="early");nt.hidden=!(late||early||r==="اتأجل لميعاد تاني"||r==="المركز لغى");
    if(late&&r==="اتأجل لميعاد تاني"){nt.innerHTML=(a.lateExempt?`<b>استثناء</b>: مش هتتحسب.`:lateOn()?`<b style="color:var(--bad)">أجّل متأخر</b> (أقل من 24 ساعة): هتتحسب عليه الجلسة دي <b>مبدئياً</b>، والمرة الجاية هتتسأل كان عنده سبب.`:`<b style="color:var(--bad)">أجّل متأخر</b> (أقل من 24 ساعة): بيتسجل بس، ومش بيتحسب لحد ما د. محي يفعّل «حساب اللغي المتأخر».`)+` بعد ما تسجّل هيفتحلك الحجز الجديد.`;return}
    nt.innerHTML=late?(a.lateExempt?`<b>استثناء</b>: مش هتتحسب.`:lateOn()?`<b style="color:var(--bad)">${r==="محضرش من غير ما يبلغ"?"مجاش من غير ما يقول":"لغي متأخر"}</b>: هتتحسب عليه جلسة <b>مبدئياً</b>. المرة الجاية لما ييجي هتتسأل: كان عنده سبب؟ لو اتنازلتوا تبقى استثناء ومتتحسبش.`:`<b style="color:var(--bad)">${r==="محضرش من غير ما يبلغ"?"مجاش من غير ما يقول":"لغي متأخر"}</b>: بيتسجل بس، ومش بيتحسب لحد ما د. محي يفعّل «حساب اللغي المتأخر» من الإعدادات.`)
      :early?`<b>${r==="اتأجل لميعاد تاني"?"أجّل بدري":"لغي بدري"}</b>: مش بيتحسب.${r==="اتأجل لميعاد تاني"?" بعد ما تسجّل هيفتحلك الحجز الجديد بالميعاد ده تأكده.":""}`:r==="اتأجل لميعاد تاني"?`بعد ما تسجّل هيفتحلك الحجز الجديد بالميعاد ده تأكده.`:r==="المركز لغى"?`لغي من المركز: مش بيتحسب على العيان.`:""};
  box.querySelectorAll(`input[name="${pfx}_when"]`).forEach(x=>x.addEventListener("change",upd));mv?.querySelectorAll(`input[name="${pfx}_mwhen"],input[name="${pfx}_mto"]`).forEach(x=>x.addEventListener("change",upd));return upd}
/* a late cancel / no-show counted against him (when switched on): a session on his package, or the single price, or waiting for his renewal. No doctor gets anything for it */
function chargeVisit(b,acc,a){const p=S.patients[a.patientId];if(!p||!lateOn()||a.lateExempt||payerOf(a.patientId))return null;const tid=a.typeId||"";
  const base={date:a.date,time:a.time||"",patientId:a.patientId,patientName:a.patientName,doctorId:null,doctor2Id:null,typeId:tid,typeName:tid?typeName(tid):"جلسة",apptId:a.id,kind:"session",charge:true,chargeReviewed:false,status:a.status,by:S.mySid,createdAt:Date.now()};
  const k=a.bill==="single"?null:packsFor(a.patientId,tid)[0];let vis;
  if(k)vis={...base,packId:k.id,packName:k.name,packValue:Math.round((k.price||0)/(k.sessions||1)),price:0,discount:0,net:0,paid:0,method:"",discountReason:""};
  else if(packPatient(a.patientId,tid))vis={...base,pendRenew:true,price:0,discount:0,net:0,paid:0,method:"",discountReason:""};
  else{const pr=pendPrice(a.patientId,tid)||singleDefault(tid)||0;vis={...base,price:pr,discount:0,net:pr,paid:0,method:"",discountReason:"",parts:partsType(tid)?lastParts(a.patientId,tid):null}}
  b.set(S.db.doc("visits/"+a.id),vis);visitEffect(acc,vis,1);return vis}
function sheetQuickCancel(id){const a=S.appts[id];if(!a)return;
  openSheet(`إلغاء ${a.patientName}`,`<p class="sub" style="margin:0">${esc(dayShort(a.date))} ${esc(tShow(a.time))} · ${esc(kindOf(a))}</p>
  <div style="display:grid;gap:8px">${CANCEL_REASONS.map(r=>`<label class="btn" style="justify-content:flex-start"><input type="radio" name="qc_r" value="${r}" style="width:auto"> ${r}</label>${r==="المريض لغى"?cancelWhenHtml("qc",a,"when"):r==="المركز لغى"?cancelWhenHtml("qc",a,"why"):r==="اتأجل لميعاد تاني"?cancelWhenHtml("qc",a,"move"):""}`).join("")}</div>
  ${cancelWhenHtml("qc",a,"note")}<div class="err" id="formErr"></div><button class="btn danger" data-act="doCancel" data-id="${id}">سجّل</button>`,
  ()=>{const upd=wireCancelWhen("qc",a,()=>radio("qc_r"));document.querySelectorAll('input[name="qc_r"]').forEach(x=>x.addEventListener("change",upd));upd()})}
async function doCancel(id){const a=S.appts[id],old=S.visits[id];if(!a)return;if(lockBlock(a.date))return;const reason=radio("qc_r");if(!reason)return setErr("اختار حصل إيه");
  const noshow=reason==="محضرش من غير ما يبلغ";const cf=cancelFields(a,reason,"qc");if(cf._err)return setErr(cf._err);
  const status=noshow?"noshow":"cancelled",b=S.db.batch(),acc={};b.update(S.db.doc("appts/"+id),{status,cancelReason:noshow?null:reason,...cf,cancelRec:Date.now(),cancelRecBy:S.mySid});
  if(old){b.delete(S.db.doc("visits/"+id));visitEffect(acc,old,-1)}
  const ch=cf.lateCancel?chargeVisit(b,acc,{...a,status}):null;flushPatients(b,acc);
  await b.commit();apptGoneNotify(a,status,noshow?"":reason);audit("session",noshow?"سجّل إنه محضرش":"لغى جلسة",{target:a.patientName,date:a.date,info:[reason,cf.cancelBy==="patient"?(cf.lateCancel?(noshow?"مجاش":"لغي متأخر (أقل من 24 ساعة)"):"لغي بدري (24 ساعة أو أكتر)"):"",cf.cancelNote||"",ch?"اتحسبت عليه جلسة مبدئياً":"",old?`واتمسح تسجيلها (مدفوع ${money(old.paid||0)})`:""].filter(Boolean).join(" · "),del:!!old&&!!old.paid});
  if(old&&!ch){delete S.live.visits[id];forget("visits",id)}closeSheet();toast(noshow?"اتسجل إنه محضرش":"اتلغى");
  if(reason==="اتأجل لميعاد تاني")setTimeout(()=>rebook(a,cf.movedTo),350)}
/* «اتأجل»: the booking sheet opens for the same patient, doctor and type, at the new day / time picked (still to confirm and save there) */
function rebook(a,to){const d0=S.ui.date;if(to?.date)S.ui.date=to.date;sheetAppt(null,a.patientId,{doc:apptDocs(a)[0],time:to?.time||""});S.ui.date=d0;
  const t=document.getElementById("ap_type");if(t&&a.typeId){t.value=a.typeId;t.dispatchEvent(new Event("change"))}
  const dd=document.getElementById("ap_date");if(dd&&to?.date){dd.value=to.date;dd.dispatchEvent(new Event("change"))}const tt=document.getElementById("ap_time");if(tt&&to?.time){tt.value=to.time;tt.dispatchEvent(new Event("change"))}}
function sheetLateExempt(id){const a=S.appts[id];if(!a)return;const x=a.lateExempt;
  openSheet(`استثناء · ${a.patientName}`,`<p class="sub" style="margin:0">لغي متأخر يوم ${esc(dayShort(a.date))} ${esc(tShow(a.time))}${a.cancelHrs?` (${esc(hrsTxt(a.cancelHrs))})`:""}. الاستثناء معناه إنه عمره ما يتحسب، حتى بعد ما حساب اللغي المتأخر يتفعّل.</p>
  <label class="f">سبب الاستثناء (لازم)<input id="lx_reason" value="${esc(x?.reason||"")}" placeholder="مثلاً ظرف طارئ، أو المركز اتأخر عليه"></label><div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="saveLateExempt" data-id="${id}">${x?"حفظ":"اعمله استثناء"}</button>${x?`<button class="btn danger" data-act="saveLateExempt" data-id="${id}" data-k="del" data-confirm>شيل الاستثناء</button>`:""}</div>`)}
async function saveLateExempt(id,del){const a=S.appts[id];if(!a)return;const r=val("lx_reason").trim();if(!del&&!r)return setErr("اكتب سبب الاستثناء");
  const b=S.db.batch(),acc={},v=S.visits[id];b.update(S.db.doc("appts/"+id),{lateExempt:del?null:{reason:r,by:S.mySid,at:Date.now()}});
  if(!del&&v?.charge){b.delete(S.db.doc("visits/"+id));visitEffect(acc,v,-1)} // the provisional session goes back
  if(del&&!v&&a.lateCancel)chargeVisit(b,acc,{...a,lateExempt:null});flushPatients(b,acc);await b.commit();audit("session",del?"شال استثناء لغي متأخر":"استثناء لغي متأخر",{target:a.patientName,date:a.date,info:r});closeSheet();toast(del?"اتشال":"اتسجل استثناء")}
/* first visit = كشف: a new patient, or one with no exam, no session and no package yet, is booked as an exam; pick «جلسة» for a first session without an exam */
function firstVisit(p,exceptId){if(!p)return true;if(num(p.exams)||p.examDate||num(p.count)||(p.packs||[]).length)return false;
  return !Object.values(S.appts).some(a=>a.id!==exceptId&&a.patientId===p.id&&!["cancelled","noshow"].includes(a.status))}
function autoExam(kindName,patId,noteId,apptId){let touched=false;document.querySelectorAll(`input[name="${kindName}"]`).forEach(x=>x.addEventListener("change",e=>{if(e.isTrusted)touched=true}));
  const run=()=>{if(touched)return;const v=val(patId).trim();if(!v)return;const p=findPatient(v),first=firstVisit(p,apptId);const ex=document.querySelector(`input[name="${kindName}"][value="exam"]`),se=document.querySelector(`input[name="${kindName}"][value="session"]`);
    if(first){if(ex&&!ex.checked){ex.checked=true;ex.dispatchEvent(new Event("change"))}}const n=document.getElementById(noteId);if(n)n.hidden=!first};
  document.getElementById(patId).addEventListener("input",run);document.getElementById(patId).addEventListener("change",run);run()}
function sheetWalkin(){
  openSheet("جلسة من غير ميعاد",`<label class="f">المريض${patientPicker("w_pat","")}</label>${newPatientFields("w")}
  <div class="seg"><label><input type="radio" name="w_kind" value="exam"> كشف</label><label><input type="radio" name="w_kind" value="session" checked> جلسة</label></div>
  <p class="sub" id="w_firstnote" hidden style="margin:0">أول زيارة ليه، فاتعلّمت «كشف». لو دي جلسة أولى من غير كشف اختار «جلسة».</p>
  <div class="grid2"><label class="f">الدكتور<select id="w_doc"><option value="">اختار الدكتور</option>${workerOpts().map(([k,n])=>`<option value="${k}">${esc(n)}</option>`).join("")}</select></label>
  <label class="f">نوع الجلسة<select id="w_type">${typeOptions("")}</select></label><label class="f">الساعة<input type="time" id="w_time" value="${S.ui.date===today()?nowHM():""}"></label></div>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="saveWalkin">كمّل</button>`,()=>{watchNewPatient("w","w_pat");autoExam("w_kind","w_pat","w_firstnote",null)});
}
async function saveWalkin(){
  const pv=val("w_pat").trim(),doc=val("w_doc"),time=val("w_time"),kind=radio("w_kind")||"session",date=S.ui.date;if(lockBlock(date))return;
  if(!pv)return setErr("اختار المريض");if(!doc)return setErr("اختار الدكتور");if(!time)return setErr("اكتب الساعة");
  const pat=await ensurePatient(pv,val("w_phone"),val("w_src"));const type=val("w_type");const info=sessionInfo(pat.id,kind,null,date,time,type);
  const ref=S.db.collection("appts").doc();
  const body={patientId:pat.id,patientName:pat.name,doctorSid:doc,doctors:[doc],kind,kindLabel:info.label,packId:info.packId||null,date,time,duration:60,typeId:type||null,typeName:type?typeName(type):"",note:"من غير ميعاد",walkin:true,status:"booked",confirmed:false,createdAt:Date.now(),by:S.mySid};
  if(dupOf({...body,id:ref.id})){if(S.role==="owner")body.dupOk=true;else{await ref.set(body);dupNotify(body);closeSheet();toast("المريض ده عنده حجز تاني النهارده بنفس النوع أو الميعاد، فاتسجل ومستني موافقة د. محي");return}}
  await ref.set(body);S.live.appts[ref.id]={id:ref.id,...body};merge();sheetSession(ref.id);
}
/* ---------- review ---------- */
function sheetReview(id,done){
  const e=S.log[id];if(!e)return;
  const pat=e.patientId&&S.patients[e.patientId]?pLabel(S.patients[e.patientId]):(findPatient(e.patientName)?pLabel(findPatient(e.patientName)):e.patientName);
  const price=S.prices[e.typeId];
  openSheet(done?"جلسة اتراجعت":"مراجعة جلسة",`
  <div class="note"><b>${esc(staffName(e.doctorSid))}</b> سجّل: ${esc(e.patientName)} · ${esc(e.typeName)} · ${e.completion==="half"?"نص حالة":"حالة كاملة"} · ${esc(e.date)} ${esc(tShow(e.time))}${e.note?`<br>الكومنت: ${esc(e.note)}`:""}${e.media?.length?`<div class="photos" style="margin-top:8px">${mediaImgs(e.media)}</div>`:""}</div>
  ${done?`<div class="note">${statusChip(e.status)} ${(e.review?.changes||[]).map(esc).join(" · ")}${e.review?.note?`<br>ردك: ${esc(e.review.note)}`:""}</div>${e.status!=="rejected"?`<button class="btn" data-act="editVisit" data-id="${id}">فتح الجلسة والفلوس</button>`:""}`:`
  <label class="f">الحالة${patientPicker("r_pat",pat)}</label>${newPatientFields("r")}
  <div class="grid2"><label class="f">التاريخ<input type="date" id="r_date" value="${e.date}"></label><label class="f">الساعة<input type="time" id="r_time" value="${e.time||""}"></label></div>
  <label class="f">نوع الجلسة<select id="r_type">${typeOptions(defType(e.doctorSid,e.typeId))}</select></label>
  ${compSeg("r_comp",e.completion)}
  ${moneyFields("r",{price:price??"",paid:price??"",method:"cash"})}
  <label class="f">رد للدكتور (لازم لو هترفض)<textarea id="r_note"></textarea></label>
  <div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="approve" data-id="${id}">اعتماد</button><button class="btn danger" data-act="reject" data-id="${id}">رفض</button></div>`}`,
  done?null:()=>{watchNewPatient("r","r_pat");wireMoney("r","r_type");wirePack("r",null,"r_type")});
}
async function approveEntry(id,reject){
  const e=S.log[id];const ref=S.db.doc("log/"+id);const note=val("r_note").trim();
  if(reject){if(!note)return setErr("اكتب سبب الرفض عشان يوصل للدكتور");await ref.update({status:"rejected",review:{note,at:Date.now(),changes:[],by:S.mySid}});closeSheet();toast("اترفضت واتبعت للدكتور");return}
  const pv=val("r_pat").trim(),type=val("r_type");if(!pv)return setErr("اختار الحالة");if(!type)return setErr("اختار نوع الجلسة");if(lockBlock(val("r_date")||e?.date))return;
  const mny=readMoney("r");const me=moneyError(mny);if(me)return setErr(me);
  const pat=await ensurePatient(pv,val("r_phone"),val("r_src"));
  const comp=radio("r_comp")||"full",date=val("r_date")||e.date;
  const changes=[];
  if(pat.name!==e.patientName)changes.push(`اسم الحالة اتعدّل لـ «${pat.name}»`);
  if(type!==e.typeId)changes.push(`النوع اتعدّل لـ «${typeName(type)}»`);
  if(comp!==e.completion)changes.push(comp==="half"?"اتحسبت نص حالة":"اتحسبت حالة كاملة");
  if(date!==e.date)changes.push(`التاريخ اتعدّل لـ ${date}`);
  const v={date,time:val("r_time"),patientId:pat.id,patientName:pat.name,doctorId:e.doctorSid,typeId:type,typeName:typeName(type),...mny,completion:comp,logId:id,createdAt:Date.now(),by:S.mySid};
  const b=S.db.batch(),acc={};addPackPay(b,acc,pat,v,date);
  b.set(S.db.doc("visits/"+id),v);visitEffect(acc,v,1);flushPatients(b,acc);
  (e.media||[]).forEach((data,i)=>b.set(S.db.doc(`photos/${id}_${i}`),{patientId:pat.id,data,at:Date.now(),from:"session",date,by:e.doctorSid,note:e.note||""}));
  b.update(ref,{status:changes.length?"edited":"approved",patientId:pat.id,review:{note,at:Date.now(),changes,by:S.mySid}});
  await b.commit();
  closeSheet();toast(changes.length?"اتعتمدت بتعديل":"اتعتمدت");
}
/* ---------- visit ---------- */
async function sheetVisit(id){
  let v=id?S.visits[id]:{date:S.ui.date,time:nowHM(),method:"cash"};
  if(id&&!v){const d=await S.db.doc("visits/"+id).get();if(!d.exists)return toast("الجلسة دي مش موجودة");v={id,...d.data()};S.old.visits[id]=v;merge()}
  const docOpts=workerOpts();
  openSheet(id?"تعديل جلسة":"جلسة جديدة",`
  <label class="f">الحالة${patientPicker("v_pat",v.patientId&&S.patients[v.patientId]?pLabel(S.patients[v.patientId]):v.patientName)}</label>${newPatientFields("v")}
  <div class="grid2"><label class="f">الدكتور<select id="v_doc">${docOpts.map(([k,n])=>`<option value="${k}" ${v.doctorId===k?"selected":""}>${esc(n)}</option>`).join("")}</select></label>
  <label class="f">دكتور تاني (لو اتقسمت نص ونص)<select id="v_doc2"><option value="">مفيش</option>${docOpts.map(([k,n])=>`<option value="${k}" ${v.doctor2Id===k?"selected":""}>${esc(n)}</option>`).join("")}</select></label>
  <label class="f">نوع الجلسة<select id="v_type">${typeOptions(v.typeId)}</select></label>
  <label class="f">التاريخ<input type="date" id="v_date" value="${v.date}"></label><label class="f">الساعة<input type="time" id="v_time" value="${v.time||""}"></label></div>
  ${compSeg("v_comp",v.completion)}
  ${moneyFields("v",v)}
  ${v.logId&&id?`<p class="sub" style="margin:0">الجلسة دي جاية من تسجيل الدكتور.</p>`:""}
  <div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="saveVisit" data-id="${id||""}">حفظ</button>${id?`<button class="btn danger" data-act="delVisit" data-id="${id}" data-confirm>حذف</button>`:""}</div>`,
  ()=>{watchNewPatient("v","v_pat");wireMoney("v","v_type");wirePack("v",id?v:null,"v_type")});
}
/* «خصم ثابت» picked on a session (or a package): it becomes his standing discount */
function fixDiscFrom(b,prefix,pid,tid,m){if(radio(prefix+"_dfix")!=="fix"||!m.discount||m.packId||m.pendRenew||!pid)return;const p=S.patients[pid];if(!p)return;
  if(prefix==="k"){if(p.pkdisc?.amt===m.discount&&p.pkdisc?.reason===m.discountReason)return;b.update(S.db.doc("patients/"+pid),{pkdisc:{amt:m.discount,reason:m.discountReason}});audit("money","خصم ثابت على الباكدج",{target:p.name,info:`${money(m.discount)} (${m.discountReason})`});return}
  if(!tid)return;const cur=p.rdisc?.[tid];if(cur?.amt===m.discount&&cur?.reason===m.discountReason)return;
  b.update(S.db.doc("patients/"+pid),{rdisc:{...(p.rdisc||{}),[tid]:{amt:m.discount,reason:m.discountReason}}});audit("money","خصم ثابت على كل جلسة",{target:p.name,info:`${typeName(tid)}: ${money(m.discount)} (${m.discountReason})`})}
async function saveVisit(id){
  const pv=val("v_pat").trim(),type=val("v_type");if(!pv)return setErr("اختار الحالة");if(!type)return setErr("اختار نوع الجلسة");if(lockBlock(val("v_date")||today(),id?S.visits[id]?.date:null))return;
  const mny=readMoney("v");const me=moneyError(mny);if(me)return setErr(me);
  const pat=await ensurePatient(pv,val("v_phone"),val("v_src"));
  const d2=val("v_doc2")&&val("v_doc2")!==val("v_doc")?val("v_doc2"):null;
  const body={date:val("v_date")||today(),time:val("v_time"),patientId:pat.id,patientName:pat.name,doctorId:val("v_doc"),doctor2Id:d2,typeId:type,typeName:typeName(type),...mny,completion:d2?"half":(radio("v_comp")||"full")};
  const b=S.db.batch(),acc={};addPackPay(b,acc,pat,body,body.date);
  if(id){const old=S.visits[id];b.update(S.db.doc("visits/"+id),body);visitEffect(acc,old,-1);visitEffect(acc,body,1);keepMoney(b,acc,old,body,"v");if(S.old.visits[id])S.old.visits[id]={...old,...body};
    const ch=diffs([["السعر",old?.net||0,body.net||0],["المدفوع",old?.paid||0,body.paid||0],["التاريخ",old?.date,body.date],["الدكتور",old?visitDocs(old):"",visitDocs(body)]]);if(ch.length)audit("session","عدّل جلسة",{target:body.patientName,date:old?.date||body.date,info:ch.join(" · ")})}
  else{b.set(S.db.collection("visits").doc(),{...body,createdAt:Date.now(),by:S.mySid});visitEffect(acc,body,1)}
  fixDiscFrom(b,"v",pat.id,type,body);flushPatients(b,acc);await b.commit();merge();closeSheet();toast("اتحفظت");
}
async function delVisit(id){
  const v=S.visits[id];if(!v)return;if(lockBlock(v.date))return;const b=S.db.batch(),acc={};b.delete(S.db.doc("visits/"+id));visitEffect(acc,v,-1);flushPatients(b,acc);
  audit("session","مسح جلسة",{target:v.patientName,date:v.date,info:`${v.typeName||""} · السعر ${money(v.net||0)} · مدفوع ${money(v.paid||0)}`,del:true});
  await b.commit();forget("visits",id);closeSheet();toast("اتمسحت");
}
/* ---------- payment ---------- */
async function sheetPay(id,patientId,packId){
  let p=id?S.payments[id]:{date:S.ui.date,method:"cash",patientId,packId:packId||null};
  if(id&&!p){const d=await S.db.doc("payments/"+id).get();if(!d.exists)return;p={id,...d.data()};S.old.payments[id]=p;merge()}
  if(p.kind==="payer")return openSheet("دفعة من "+p.payerName,`<div class="note">${money(p.amount)} من ${esc(p.payerName)} يوم ${esc(p.date)}${p.note?`<br>${esc(p.note)}`:""}</div><div class="err" id="formErr"></div><button class="btn danger" data-act="delPay" data-id="${id}" data-confirm>حذف الدفعة</button>`);
  if(p.kind==="xfer")return openSheet("فلوس منقولة",`<div class="note"><b>${money(p.amount)}</b> اتنقلوا لحساب ${esc(p.patientName)} من حساب ${esc(p.fromName||"—")} يوم ${esc(dmy(p.date))}.<br>دي مش فلوس دخلت الخزنة، ومش بتتعدّل من هنا.</div>`);
  if(p.kind==="discount")return openSheet("خصم على الحساب",`<div class="note">خصم <b>${money(p.amount)}</b> لـ ${esc(p.patientName)} يوم ${esc(p.date)}<br>السبب: ${esc(p.reason||"—")}<br>اتعمل بواسطة: ${esc(staffName(p.by))}</div><div class="err" id="formErr"></div><button class="btn danger" data-act="delPay" data-id="${id}" data-confirm>إلغاء الخصم</button>`);
  const cur=p.patientId&&S.patients[p.patientId]?pLabel(S.patients[p.patientId]):(p.patientName||"");
  PAYOK=false;openSheet(id?"تعديل دفعة":"دفعة منفصلة",`<p class="sub" style="margin:0">لتسديد اللي على الحالة أو قسط من باكدج. بيع الباكدج نفسه من ملف المريض. لو هترجع فلوس لحالة اكتب المبلغ بالسالب.</p>
  <label class="f">الحالة${patientPicker("p_pat",cur)}</label>
  <label class="f">الدفعة دي على<select id="p_pack"></select></label><div class="note" id="p_bal" hidden></div>
  <div class="grid2"><label class="f">المبلغ<input id="p_amt" inputmode="decimal" value="${p.amount??""}"></label><label class="f">طريقة الدفع<select id="p_method"><option value="cash">كاش</option><option value="instapay" ${p.method==="instapay"?"selected":""}>InstaPay</option><option value="visa" ${p.method==="visa"?"selected":""}>فيزا</option></select></label><label class="f">التاريخ<input type="date" id="p_date" value="${p.date}"></label></div>
  <label class="f">ملاحظة<input id="p_note" value="${esc(p.note||"")}"></label>
  <div class="err" id="formErr"></div><div class="bar"><button class="btn primary grow" data-act="savePay" data-id="${id||""}">حفظ</button>${id?`<button class="btn danger" data-act="delPay" data-id="${id}" data-confirm>حذف</button>`:""}</div>`,
  ()=>{const pick=document.getElementById("p_pat"),sel=document.getElementById("p_pack"),bal=document.getElementById("p_bal");
    const draw=()=>{const pat=findPatient(pick.value);const packs=pat?(S.patients[pat.id]?.packs||[]):[];const owe=packs.filter(k=>packOwed(k)>0);const want=sel.value||p.packId||(!id&&owe.length?owe[0].id:"");
      sel.innerHTML=`<option value="">الحساب كله (مش على باكدج)</option>`+packs.map(k=>{const o=packOwed(k);return `<option value="${k.id}" ${k.id===want?"selected":""}>${esc(packTitle(k))}${o>0?` · عليه ${money(o)}`:o===0?" · خالص":""}</option>`}).join("");
      bal.hidden=!pat;if(pat)bal.innerHTML=`الحساب كله: ${patBalChip(pat.id)}`};
    pick.addEventListener("input",draw);draw()});
}
let PAYOK=false;
async function savePay(id){const was0=id&&S.payments[id]?{...S.payments[id]}:null; // for the audit log
  const pat=findPatient(val("p_pat"));if(!pat)return setErr("اختار حالة موجودة من القائمة");const amount=num(val("p_amt"));if(!amount)return setErr("اكتب المبلغ");if(lockBlock(val("p_date")||today(),was0?.date))return;
  const packId=val("p_pack")||null;
  if(!packId&&!id&&!PAYOK){const owe=(S.patients[pat.id]?.packs||[]).filter(k=>packOwed(k)>0);if(owe.length){PAYOK=true;return setErr(`عنده ${packTitle(owe[0])} لسه عليه ${money(packOwed(owe[0]))}. لو الدفعة دي على الباكدج اختاره من «الدفعة دي على». لو مش عليه دوس حفظ تاني.`)}}PAYOK=false;
  const body={patientId:pat.id,patientName:pat.name,amount,method:val("p_method"),date:val("p_date")||today(),note:val("p_note").trim(),packId};
  if(!packId){const vs=Object.values(S.visits).filter(v=>v.patientId===pat.id),vv=[...new Set(vs.map(visitVault))];body.ext=vs.length&&vv.length===1&&vv[0]?vv[0]:null} // paying off sessions with an outside doctor only
  const b=S.db.batch(),acc={};
  if(id){const old=S.payments[id];b.update(S.db.doc("payments/"+id),body);if(old)pp(acc,old.patientId,{dp:-(old.amount||0),payPack:old.packId,payAmt:-(old.amount||0)});pp(acc,body.patientId,{dp:amount,payPack:packId,payAmt:amount});if(S.old.payments[id])S.old.payments[id]={...old,...body}}
  else{b.set(S.db.collection("payments").doc(),{...body,createdAt:Date.now(),by:S.mySid});pp(acc,body.patientId,{dp:amount,payPack:packId,payAmt:amount})}
  flushPatients(b,acc);await b.commit();merge();
  if(id){const old=was0||{};const ch=diffs([["المبلغ",old.amount,amount],["الطريقة",METHODS[old.method]||old.method,METHODS[body.method]||body.method],["التاريخ",old.date,body.date]]);if(ch.length)audit("money","عدّل دفعة",{target:pat.name,date:old.date,info:ch.join(" · ")})}
  else audit("money","دفعة جديدة",{target:pat.name,info:`${money(amount)} ${METHODS[body.method]||""}${packId?` · على ${packTitle(packOf(pat.id,packId)||{name:""})}`:""}`,date:body.date});
  closeSheet();toast("اتحفظت الدفعة");
}
async function delPay(id){
  const p=S.payments[id];if(!p)return;if(lockBlock(p.date))return;const b=S.db.batch(),acc={};b.delete(S.db.doc("payments/"+id));
  if(p.kind==="payer")b.set(S.db.doc("cfg/payer_"+p.payerId),{paid:inc(-(p.amount||0))},{merge:true});
  else if(p.kind==="discount")pp(acc,p.patientId,{dc:p.amount||0});else pp(acc,p.patientId,{dp:-(p.amount||0),payPack:p.packId,payAmt:-(p.amount||0)});
  flushPatients(b,acc);await b.commit();forget("payments",id);
  audit("money",p.kind==="discount"?"لغى خصم":p.kind==="payer"?"مسح دفعة جهة":"مسح دفعة",{target:p.patientName||p.payerName,date:p.date,info:`${money(p.amount)}${p.kind==="discount"?` · ${p.reason||""}`:` ${METHODS[p.method]||""}`}`,del:true});
  closeSheet();toast(p.kind==="discount"?"الخصم اتلغى":"اتمسحت");
}
/* ---------- packages & discounts on a patient ---------- */
function defPackExt(pid,typeId){ // lymphedema is done by outside doctors only: guess who from the file, otherwise the clinic
  if(!/ليمف/.test(typeName(typeId)||""))return "";const b=S.patients[pid]?.broughtBy;if(b&&extById(b))return b;
  const last=Object.values(S.visits).filter(v=>v.patientId===pid&&extById(v.doctorId)).sort((a,b)=>(b.date||"").localeCompare(a.date||""))[0];if(last)return last.doctorId;
  const xs=exts().filter(x=>(x.rates||[]).some(r=>r.typeId===typeId));return xs.length===1?xs[0].id:(exts()[0]?.id||"")}
function sheetSellPack(pid){
  const p=S.patients[pid];if(!p)return;const types=S.packTypes||[];
  const have=(p.packs||[]).filter(k=>(k.used||0)<k.sessions).map(k=>packTitle(k)+(k.typeId?` (${typeName(k.typeId)})`:"")).join("، ");
  openSheet(`باكدج لـ ${p.name}`,`
  ${have?`<div class="note">معاه دلوقتي: ${esc(have)}. ينفع يبقى معاه أكتر من باكدج في نفس الوقت، كل واحد لنوع.</div>`:""}
  <div class="seg"><label><input type="radio" name="k_mode" value="new" checked> باكدج جديد</label><label><input type="radio" name="k_mode" value="old"> باكدج شغال من قبل السيستم</label></div>
  <label class="f">نوع الجلسة<select id="k_cat">${typeOptions("")}</select></label>
  <label class="f">الباكدج<select id="k_type"></select></label>
  ${exts().length?`<label class="f">الباكدج ده مع<select id="k_ext"><option value="">المركز (دكاترتنا)</option>${exts().map(x=>`<option value="${x.id}">${esc(x.name)} · فلوسه في خزنتها</option>`).join("")}</select></label>`:""}
  <div class="grid2"><label class="f">اسم الباكدج<input id="k_name"></label><label class="f">عدد الجلسات<input id="k_sessions" inputmode="numeric"></label><label class="f">التاريخ<input type="date" id="k_date" value="${today()}"></label>
  <label class="f" id="k_usedbox" hidden>كام جلسة خلصت منه قبل السيستم<input id="k_used" inputmode="numeric" placeholder="0"></label></div>
  <div id="k_vlink"></div>
  <p class="sub" id="k_rate" style="margin:0" hidden></p>
  ${moneyFields("k",{price:"",paid:"",method:"cash"})}
  <div id="k_link"></div>
  <div id="k_oldbox" hidden style="display:grid;gap:10px">
    <div class="grid2"><label class="f">دفع كام قبل الشهر ده<input id="k_prepaid" inputmode="decimal" placeholder="0"></label>
    <label class="f">دفع كام الشهر ده<input id="k_mpaid" inputmode="decimal" placeholder="0"></label>
    <label class="f">يوم ما دفع الشهر ده<input type="date" id="k_mdate" value="${today()}" min="${today().slice(0,7)}-01" max="${today()}"></label>
    <label class="f">دفع الشهر ده إزاي<select id="k_mmethod"><option value="cash">كاش</option><option value="instapay">InstaPay</option><option value="visa">فيزا</option></select></label></div>
    <p class="sub" style="margin:0">اللي دفعه الشهر ده بيدخل في إيراد الشهر بتاريخه. اللي دفعه قبل كده بيتحسب في حسابه بس، ومش بيدخل في الإيراد.</p>
  </div>
  <div class="note" id="k_oldsum" hidden></div>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="saveSellPack" data-id="${pid}">سجّل الباكدج</button>`,
  ()=>{wireMoney("k");const t=document.getElementById("k_type"),cat=document.getElementById("k_cat");
    const fill=()=>{const list=types.filter(x=>!cat.value||x.typeId===cat.value||!x.typeId);t.innerHTML=`<option value="">باكدج مخصوص</option>`+list.map(x=>`<option value="${x.id}">${esc(x.name)} · ${x.sessions} جلسة · ${money(x.price)}</option>`).join("")};
    cat.addEventListener("change",fill);fill();
    const xs=document.getElementById("k_ext");if(xs){let touched=false;xs.addEventListener("change",e=>{if(e.isTrusted)touched=true});
      cat.addEventListener("change",()=>{if(!touched)xs.value=defPackExt(pid,cat.value)});}
    const E=i=>document.getElementById(i);
    const oldSum=()=>{const n=Math.round(num(E("k_sessions").value)),u=Math.round(num(E("k_used").value)),price=num(E("k_price").value),net=Math.max(0,price-discFrom("k",price)),lk=linked(),paid=num(E("k_prepaid").value)+num(E("k_mpaid").value)+lk,d=net-paid,mv=movedN(),nu=u+mv;
      E("k_oldsum").innerHTML=n?`${nu+pendN>n?`<b style="color:var(--bad)">الجلسات (${u} قبل السيستم${mv?` + ${mv} اتنقلوا`:""}${pendN?` + ${pendN} لسه هتتأكد`:""}) أكتر من الباكدج</b> · `:""}الجلسة الجاية رقم <b>${Math.min(nu+pendN+1,n)} من ${n}</b>${nu+pendN>=n?" (الباكدج خلص)":""}${pendN?` (بعد ${pendN} متسجلة في السيستم لسه متأكدتش)`:""} · دفع <b>${money(paid)}</b> من <b>${money(net)}</b>${lk?` (منهم ${money(lk)} دفعات متسجلة اتربطت)`:""} · ${d>0?`عليه دلوقتي <b style="color:var(--bad)">${money(d)}</b>`:d<0?`ليه <b style="color:var(--ok)">${money(-d)}</b>`:"خالص"}`:"اكتب عدد جلسات الباكدج."};
    // payments already taken without a package (e.g. Reham took the money first): tick them and they count on this package, not twice
    const loose=Object.values(S.payments).filter(x=>x.patientId===pid&&!x.packId&&!x.kind&&(x.amount||0)>0&&(x.date||"")>=dstr(dnum(today())-30)).sort((a,b)=>(b.date||"").localeCompare(a.date||""));
    const linked=()=>[...document.querySelectorAll('input[name="k_lp"]:checked')].reduce((t,x)=>t+num(x.dataset.amt),0);
    const drawLink=()=>{const box=E("k_link");if(!loose.length){box.innerHTML="";return}
      const d=E("k_date").value||today(),isOld=radio("k_mode")==="old",mo=today().slice(0,7);const tick=x=>isOld?(x.date||"").slice(0,7)===mo:x.date===d;
      box.innerHTML=`<div class="note" style="display:grid;gap:6px"><b>فيه دفعات اتسجلت للمريض ده من غير باكدج</b><span class="sub">علّم على اللي اتدفع للباكدج ده، فتتحسب عليه ومتتكتبش تاني.</span>
        ${loose.map(x=>`<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="k_lp" value="${x.id}" data-amt="${x.amount}" ${tick(x)?"checked":""}> <b>${money(x.amount)}</b> · ${esc(METHODS[x.method]||x.method||"")} · ${esc(dmy(x.date))}${x.note?` · ${esc(x.note)}`:""}</label>`).join("")}
        <span id="k_linksum" class="sub"></span></div>`;
      box.querySelectorAll('input[name="k_lp"]').forEach(c=>c.addEventListener("change",fixPaid));fixPaid()};
    const fixPaid=()=>{const l=linked(),isOld=radio("k_mode")==="old",price=num(E("k_price").value),net=Math.max(0,price-discFrom("k",price));if(!isOld){if(price)E("k_paid").value=Math.max(0,net-l);E("k_paid").dispatchEvent(new Event("input"))}
      const sm=E("k_linksum");if(sm)sm.innerHTML=l?(isOld?`اتربط <b>${money(l)}</b> على الباكدج وهو أصلاً في إيراد يومه. «دفع كام الشهر ده» تحت = فلوس زيادة ماتسجلتش بس، متكتبهاش تاني.`:`اتربط <b>${money(l)}</b> على الباكدج. «دفع كام» تحت = أي فلوس دفعها زيادة دلوقتي بس.`):"";oldSum()};
    E("k_date").addEventListener("change",drawLink);
    const tId=()=>E("k_cat").value;
    const looseV=()=>Object.values(S.visits).filter(v=>v.patientId===pid&&!v.packId&&!v.payerId&&!isExamVisit(v)&&(v.date||"")>=dstr(dnum(today())-60)&&(!tId()||!v.typeId||v.typeId===tId())).sort((a,b)=>(a.date||"").localeCompare(b.date||""));
    const pendA=()=>Object.values(S.appts).filter(x=>x.patientId===pid&&x.kind!=="exam"&&!x.confirmed&&!S.visits[x.id]&&!["cancelled","noshow"].includes(x.status)&&shownAppt(x)&&(x.date||"")<=today()&&(!tId()||!x.typeId||x.typeId===tId()));
    let pendN=0;const movedN=()=>document.querySelectorAll('input[name="k_mv"]:checked').length;
    const drawV=()=>{const box=E("k_vlink");pendN=0;
      if(radio("k_mode")!=="old"){const pv=[...new Set([...pendingVisits(pid),...afterPack(pid,tId())])].filter(v=>!tId()||!v.typeId||v.typeId===tId()).sort((a,b)=>(a.date||"").localeCompare(b.date||"")); // sessions since his last package ran out (waiting, or already single): they're the first sessions of this package
        box.innerHTML=pv.length?`<div class="note" style="display:grid;gap:6px"><b>جلسات مستنية التجديد (${pv.length})</b><span class="sub">اتعملت بعد ما الباكدج اللي قبله خلص. اختار لكل جلسة: تتحسب على الباكدج ده، ولا جلسة منفردة بسعرها، ولا تفضل مستنية.</span>
        ${pv.map(v=>{const sp=partsPrice(v.typeId,v.parts||1),was=!v.pendRenew;return `<label style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span style="flex:1 1 140px">${esc(dmy(v.date))} · ${esc(v.typeName||"جلسة")}${was?` <span class="chip c-mute">متسجلة منفردة ${money(v.net||0)}${v.paid?` · دفع ${money(v.paid)}`:""}</span>`:""}</span><select name="k_pv" data-id="${v.id}" style="flex:1 1 170px"><option value="pack" selected>على الباكدج ده</option>${was?`<option value="wait">تفضل منفردة زي ما هي</option>`:`${sp?`<option value="single">جلسة منفردة · ${money(sp)}</option>`:""}<option value="wait">تفضل مستنية</option>`}</select></label>`}).join("")}
        <span class="sub">اللي تحطها على الباكدج سعرها بيتشال من حسابه، ولو كان دفع فيها فلوسها بتفضل في يومها كدفعة على الباكدج.</span></div>`:"";
        box.querySelectorAll('select[name="k_pv"]').forEach(x=>x.addEventListener("change",oldSum));return}
      const vs=looseV(),pa=pendA();pendN=pa.length;
      box.innerHTML=(vs.length?`<div class="note" style="display:grid;gap:6px"><b>جلسات اتسجلت هنا في السيستم من غير باكدج</b><span class="sub">علّم على اللي اتعمل على الباكدج ده: تتنقل عليه وسعرها يتشال من حسابه. متحسبهاش في «قبل السيستم».</span>
        ${vs.map(v=>`<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="k_mv" value="${v.id}" checked> ${esc(dmy(v.date))} · ${esc(v.typeName||"جلسة")}${v.net?` · ${money(v.net)}`:""}</label>`).join("")}</div>`:"")
        +(pa.length?`<div class="note">فيه <b>${pa.length}</b> جلسة متسجلة في السيستم لسه متأكدتش (${pa.map(x=>esc(dmy(x.date))).join("، ")}). دي هتتحسب على الباكدج لوحدها أول ما تتأكد، فمتحسبهاش في «قبل السيستم».</div>`:"");
      box.querySelectorAll('input[name="k_mv"]').forEach(c=>c.addEventListener("change",oldSum))};
    E("k_cat").addEventListener("change",()=>{drawV();oldSum()});
    const mode=()=>{const old=radio("k_mode")==="old";drawLink();drawV();E("k_usedbox").hidden=!old;E("k_oldbox").hidden=!old;E("k_oldsum").hidden=!old;E("k_paid").closest("label").hidden=old;E("k_method").closest("label").hidden=old;E("k_sum").hidden=old;oldSum()};
    document.querySelectorAll('input[name="k_mode"]').forEach(r=>r.addEventListener("change",mode));
    ["k_sessions","k_used","k_price","k_disc","k_prepaid","k_mpaid"].forEach(i=>E(i).addEventListener("input",oldSum));E("k_dmode").addEventListener("change",oldSum);
    // pick a package, then just change the number of sessions: the price follows at that package's per-session rate
    let auto=null;const pr=E("k_price"),pd=E("k_paid"),ns=E("k_sessions"),hint=E("k_rate");
    const setPrice=v=>{const old=pr.value;pr.value=v;if(!pd.value||pd.value===old||linked())pd.value=Math.max(0,v-linked());pr.dispatchEvent(new Event("input"));oldSum()};
    const rate=()=>{if(!auto){hint.hidden=true;return}const n=Math.round(num(ns.value));const per=auto.price/auto.sessions;
      hint.hidden=false;hint.textContent=n&&n!==auto.sessions?`${n} جلسة بسعر جلسة ${auto.name} (${money(per)}) = ${money(Math.round(per*n))}`:`سعر الجلسة في ${auto.name}: ${money(per)}. غيّر عدد الجلسات والسعر يتظبط لوحده.`};
    t.addEventListener("change",()=>{const x=types.find(y=>y.id===t.value);auto=x||null;if(!x){rate();return}if(x.typeId&&!cat.value)cat.value=x.typeId;
      E("k_name").value=x.name;ns.value=x.sessions;setPrice(x.price);rate()});
    ns.addEventListener("input",()=>{if(!auto)return;const n=Math.round(num(ns.value));if(n>0){setPrice(Math.round(auto.price/auto.sessions*n));E("k_name").value=n===auto.sessions?auto.name:`${auto.name} · ${n} جلسات`}rate()});
    pr.addEventListener("input",e=>{if(e.isTrusted&&auto){auto=null;hint.hidden=true}}); // typing a price by hand switches the auto-price off
    if(p.pkdisc?.amt){E("k_disc").value=p.pkdisc.amt;E("k_dmode").value="amount";E("k_dreason").value=p.pkdisc.reason||"";const fx=document.querySelector('input[name="k_dfix"][value="fix"]');if(fx)fx.checked=true;E("k_disc").dispatchEvent(new Event("input"))}
    drawLink();
  });
}
async function saveSellPack(pid){
  const p=S.patients[pid];const name=val("k_name").trim(),sessions=Math.round(num(val("k_sessions"))),date=val("k_date")||today();if(lockBlock(date))return;
  const typeId=val("k_cat"),old=radio("k_mode")==="old",used=old?Math.round(num(val("k_used"))):0;
  if(!typeId)return setErr("اختار نوع الجلسة (علاج طبيعي، تيكار…)");if(!name)return setErr("اكتب اسم الباكدج");if(sessions<1)return setErr("اكتب عدد الجلسات");if(used>sessions)return setErr("الجلسات اللي اتعملت أكتر من عدد الباكدج");
  const m=readMoney("k");const me=moneyError(m);if(me)return setErr(me);if(!m.price)return setErr("اكتب سعر الباكدج");
  let prePaid=0,mPaid=0,mDate=date,mMethod=m.method;
  if(old){prePaid=num(val("k_prepaid"));mPaid=num(val("k_mpaid"));mDate=val("k_mdate")||today();mMethod=val("k_mmethod");
    if(mPaid&&(mDate.slice(0,7)!==today().slice(0,7)||mDate>today()))return setErr("يوم الدفع لازم يكون في الشهر ده. لو دفع قبل كده اكتبه في «دفع كام قبل الشهر ده»");}
  else mPaid=m.paid;
  const links=[...document.querySelectorAll('input[name="k_lp"]:checked')].map(x=>S.payments[x.value]).filter(Boolean);
  const pvSel=[...document.querySelectorAll('select[name="k_pv"]')];
  const moves=[...document.querySelectorAll('input[name="k_mv"]:checked')].map(x=>x.value).concat(pvSel.filter(x=>x.value==="pack").map(x=>x.dataset.id)).map(id=>S.visits[id]).filter(v=>v&&!v.packId);
  const singles=pvSel.filter(x=>x.value==="single").map(x=>S.visits[x.dataset.id]).filter(v=>v&&!v.packId&&v.pendRenew); // waiting sessions he's paying one by one: priced like a single session
  if(used+moves.length>sessions)return setErr(`الجلسات (${used} قبل السيستم + ${moves.length} من السيستم) أكتر من عدد الباكدج`);
  if(lockBlock(...links.map(x=>x.date),...moves.map(v=>v.date),...singles.map(v=>v.date)))return;const linkAmt=links.reduce((t,x)=>t+(x.amount||0),0),movedNet=moves.reduce((t,v)=>t+(v.net||0),0);
  const pack={id:randId(),name,typeId,typeName:typeName(typeId),sessions,listPrice:m.price,saleDiscount:m.discount,discount:m.discount,price:m.net,paid:prePaid+mPaid+linkAmt,ext:val("k_ext")||"",prePaid,reason:m.discountReason,date,used:used+moves.length,preUsed:used,old,by:S.mySid,discHist:[]};
  const b=S.db.batch();
  let movedPaid=0;
  for(const v of moves){const ch={packId:pack.id,packName:pack.name,packValue:Math.round((pack.price||0)/(pack.sessions||1)),price:0,discount:0,net:0,discountReason:"",pendRenew:false};
    if(v.paid>0&&!v.payerId){ /* what he paid in that session stays on its own day, as a payment on the package */
      b.set(S.db.collection("payments").doc(),{patientId:pid,patientName:p.name,amount:v.paid,method:v.method||"cash",date:v.date,packId:pack.id,note:`فلوس جلسة ${dmy(v.date)} اتحطت على ${packTitle(pack)}`,createdAt:Date.now(),by:S.mySid});ch.paid=0;movedPaid+=v.paid}
    b.update(S.db.doc("visits/"+v.id),ch);S.visits[v.id]={...v,...ch};if(S.old?.visits?.[v.id])S.old.visits[v.id]={...S.old.visits[v.id],...ch}}
  if(mPaid)b.set(S.db.collection("payments").doc(),{patientId:pid,patientName:p.name,amount:mPaid,method:mMethod,date:old?mDate:date,packId:pack.id,note:packTitle(pack),createdAt:Date.now(),by:S.mySid});
  for(const x of links)b.update(S.db.doc("payments/"+x.id),{packId:pack.id,note:(x.note?x.note+" · ":"")+"على "+packTitle(pack)});
  pack.paid+=movedPaid;
  let singNet=0;for(const v of singles){const pr=partsPrice(v.typeId,v.parts||1)||0;singNet+=pr;const ch={price:pr,discount:0,net:pr,discountReason:"",pendRenew:false,parts:v.parts||1};b.update(S.db.doc("visits/"+v.id),ch);S.visits[v.id]={...v,...ch}}
  b.update(S.db.doc("patients/"+pid),{packs:[...(p.packs||[]),pack],charged:inc(m.net-movedNet+singNet),paid:inc(prePaid+mPaid)}); // linked payments are already in his paid total
  fixDiscFrom(b,"k",pid,null,m);
  await b.commit();audit("money",old?"سجّل باكدج قديم":"باع باكدج",{target:p.name,info:`${packTitle(pack)} · ${money(pack.price)}${m.discount?` · خصم ${money(m.discount)} (${m.discountReason})`:""}${prePaid?` · دفع قبل كده ${money(prePaid)}`:""}${mPaid?` · دفع ${money(mPaid)}`:""}${linkAmt?` · اتربط عليه ${money(linkAmt)} كانت مدفوعة قبل كده`:""}${moves.length?` · اتنقل عليه ${moves.length} جلسة من السيستم`:""}`,discount:m.discount});
  toast("الباكدج اتسجل");reopenPatient(pid);
}
/* ---------- منفردة ↔ باكدج, one screen: a session becomes single or goes on a package, old single sessions move onto a package with their money, a package grows (6 → 12) and only the difference is due ---------- */
let CV=null;
function convLoose(pid,tid){const from=addDays(today(),-90);return Object.values(S.visits).filter(v=>v.patientId===pid&&!v.packId&&!v.payerId&&!v.charge&&!isExamVisit(v)&&(!tid||!v.typeId||v.typeId===tid)&&(v.date||"")>=from).sort((a,b)=>(a.date||"").localeCompare(b.date||""))}
function convSingle(pid,tid){const p=S.patients[pid];let price=p?.rates?.[tid]??null,parts=null;if(price==null){if(partsType(tid)){parts=lastParts(pid,tid);price=partsPrice(tid,parts)}else price=singleDefault(tid)}if(price==null)return null;const d=Math.min(price,num(rDisc(pid,tid)?.amt));return{price:Math.round(price),disc:d,net:Math.max(0,Math.round(price-d)),parts}}
function convBtn(pid){const p=S.patients[pid];if(!p||!isAdmin())return "";const L=convLoose(pid,"");if(!L.length)return "";const c={};L.forEach(v=>c[v.typeId||""]=(c[v.typeId||""]||0)+1);
  return Object.entries(c).map(([t,n])=>`<button class="btn teal" data-act="conv" data-pid="${pid}" data-k="${esc(t)}" style="width:100%;justify-content:center;margin:6px 0">${ico("pkg")}دخّل القديم في باكدج (${n} ${n===1?"جلسة منفردة":"جلسات منفردة"}${Object.keys(c).length>1?" "+esc(typeName(t)):""})</button>`).join("")}
function sheetConv(aid,pid,tid){const a=aid?S.appts[aid]:null;pid=a?a.patientId:pid;const p=S.patients[pid];if(!p)return;const v=aid?S.visits[aid]:null;tid=v?.typeId||a?.typeId||tid||"";
  if(v?.payerId)return toast("الجلسة دي على حساب جهة، مش باكدج");
  const K=v?.packId?(p.packs||[]).find(k=>k.id===v.packId):packsFor(pid,tid)[0]||null,L=convLoose(pid,tid),d0=K?K.date||"":lastPackDay(pid,tid);if(!tid)tid=K?.typeId||"";
  const T=(S.packTypes||[]).filter(t=>(!tid||!t.typeId||t.typeId===tid)&&!(K&&t.sessions===K.sessions)&&t.sessions>=(K?.used||0)).sort((x,y)=>x.sessions-y.sessions),sg=convSingle(pid,tid),isS=v?!v.packId:a?.bill==="single"||!K;
  CV={aid,pid,tid,K,v};const def=aid?(isS?"single":"keep"):K?"keep":T[0]?.id||"";
  const o=(val_,b,m)=>`<label class="btn cvo"><input type="radio" name="cv_to" value="${val_}" ${val_===def?"checked":""}><b>${b}</b><small>${m}</small></label>`,disc=num(K?K.discount:p.pkdisc?.amt);
  openSheet(p.name,`<style>.cvg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.cvo{display:grid;justify-items:center;gap:2px;padding:12px 6px;white-space:normal;text-align:center}.cvo input{position:absolute;opacity:0;width:1px}.cvo:has(:checked){background:var(--accent,#2A4288);color:#fff;border-color:transparent}.cvo:has(:focus-visible){outline:2px solid var(--accent)}[data-theme=dark] .cvo:has(:checked){color:#0c1730}</style>
  <p class="sub" style="margin:0">${K?`${esc(packTitle(K))} · خلص ${K.used||0} من ${K.sessions} · دفع ${money(K.paid||0)}`:"مفيش معاه باكدج"}${a?` · جلسة ${esc(dayShort(a.date))} ${esc(tShow(a.time))}`:""}</p>
  ${L.length?`<div class="note" id="cv_list" style="display:grid;gap:6px"><b>جلساته المنفردة: علّم اللي يدخل الباكدج</b>${L.map(x=>`<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="cv_v" value="${x.id}" style="width:auto" ${x.id===aid||((x.date||"")>=d0&&(!aid||!K))?"checked":""}><span style="flex:1">${esc(dmy(x.date))}</span><b>${x.paid?`دفع ${money(x.paid)}`:x.net?`عليه ${money(x.net)}`:"من غير فلوس"}</b></label>`).join("")}</div>`:""}
  <div class="cvg">${aid?o("single","منفردة",sg?money(sg.net):"سعرها بيتكتب في الجلسة"):""}${K?o("keep",esc(packTitle(K)),"اللي معاه"):""}${T.map(t=>o(t.id,esc(packTitle(t)),money(t.price))).join("")}</div>
  ${!T.length&&!K?`<p class="sub" style="margin:0">مفيش باكدجات متسجلة للنوع ده في الإعدادات.</p>`:""}
  ${disc>0?`<label id="cv_dbox"><input type="checkbox" id="cv_disc" style="width:auto" checked> يفضل له الخصم ${money(disc)}</label>`:""}
  <div class="note" id="cv_sum"></div>
  <div class="grid2" id="cv_pay"><label class="f">دفع دلوقتي (لو دفع)<input id="cv_paid" inputmode="decimal" placeholder="0"></label><label class="f">طريقة الدفع<select id="cv_meth"><option value="cash">كاش</option><option value="instapay">InstaPay</option><option value="visa">فيزا</option></select></label></div>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="convSave">حفظ</button>`,root=>{const f=()=>{const c=convCalc(),e=id=>document.getElementById(id),pk=c.to!=="single";if(e("cv_list"))e("cv_list").hidden=!pk;if(e("cv_dbox"))e("cv_dbox").hidden=!c.t;e("cv_pay").hidden=!pk;
    e("cv_sum").innerHTML=!pk?(v?.packId?`الجلسة تطلع من الباكدج وتتحسب عليه <b>${sg?money(sg.net):"—"}</b>.`:`الجلسة منفردة${sg?` بـ <b>${money(sg.net)}</b>`:""}.`)
      :!c.to?"اختار الباكدج":`<div style="display:flex;justify-content:space-between"><span>سعر الباكدج</span><b>${money(c.price)}</b></div><div style="display:flex;justify-content:space-between"><span>دفع قبل كده${c.mp?` (منهم ${money(c.mp)} في المنفردة)`:""}</span><b>${money(c.had)}</b></div>${c.now?`<div style="display:flex;justify-content:space-between"><span>دفع دلوقتي</span><b>${money(c.now)}</b></div>`:""}<div style="display:flex;justify-content:space-between;font-size:18px"><b>${c.rest<0?"ليه زيادة":"باقي يدفع"}</b><b>${money(Math.abs(c.rest))}</b></div><span class="sub">خلص ${c.used} · فاضل ${c.n-c.used}</span>`};root.querySelectorAll("input,select").forEach(x=>{x.addEventListener("change",f);x.addEventListener("input",f)});f()})}
function convCalc(){const {pid,K,tid}=CV,p=S.patients[pid],to=radio("cv_to")||"",t=(S.packTypes||[]).find(x=>x.id===to)||null,mv=to==="single"?[]:[...document.querySelectorAll('input[name="cv_v"]:checked')].map(x=>S.visits[x.value]).filter(v=>v&&!v.packId);
  const D=t&&document.getElementById("cv_disc")?.checked?Math.min(num(t.price),num(K?K.discount:p.pkdisc?.amt)):0,price=t?Math.round(num(t.price)-D):Math.round(K?.price||0),mp=mv.reduce((x,v)=>x+(v.paid||0),0),had=(K?.paid||0)+mp,now=num(val("cv_paid")),n=t?t.sessions:K?.sessions||0;
  return{to,t,mv,D,price,mp,had,now,n,used:(K?.used||0)+mv.length,rest:price-had-now}}
async function convSave(){const {aid,pid,tid,K,v}=CV,p=S.patients[pid],a=aid?S.appts[aid]:null,c=convCalc(),b=S.db.batch();if(!c.to)return setErr("اختار منفردة ولا باكدج");
  const patchV=(x,ch)=>{b.update(S.db.doc("visits/"+x.id),ch);S.visits[x.id]={...x,...ch};if(S.old?.visits?.[x.id])S.old.visits[x.id]={...S.old.visits[x.id],...ch}};
  if(c.to==="single"){if(lockBlock(a.date))return;
    if(!v){await S.db.doc("appts/"+aid).update({bill:"single",packId:null});audit("session","خلّى الجلسة منفردة",{target:p.name,date:a.date});closeSheet();return toast("الجلسة بقت منفردة ✓")}
    if(!v.packId){closeSheet();return toast("هي منفردة أصلاً")}
    const sg=convSingle(pid,tid);if(!sg)return setErr("سعر الجلسة المنفردة مش متسجل للنوع ده في الإعدادات");
    const ch={packId:null,packName:"",packValue:0,price:sg.price,discount:sg.disc,net:sg.net,discountReason:sg.disc?(rDisc(pid,tid)?.reason||"خصم ثابت"):"",paid:0,pendRenew:false,...(sg.parts?{parts:sg.parts}:{})},acc={};visitEffect(acc,v,-1);visitEffect(acc,{...v,...ch},1);flushPatients(b,acc);
    b.update(S.db.doc("appts/"+aid),{bill:"single",packId:null,kindLabel:`جلسة منفردة${v.typeName?" · "+v.typeName:""}`});patchV(v,ch);await b.commit();audit("money","طلّع جلسة من الباكدج وخلّاها منفردة",{target:p.name,date:v.date,info:`${packTitle(K||{name:v.packName||""})} · ${money(sg.net)}`});closeSheet();return toast("الجلسة بقت منفردة ✓")}
  if(!K&&!c.t)return setErr("اختار الباكدج");if(c.used>c.n)return setErr(`الجلسات (${c.used}) أكتر من عدد الباكدج (${c.n}). شيل علامة من شوية جلسات أو اختار باكدج أكبر.`);if(c.now<0)return setErr("المبلغ مش مظبوط");
  if(!c.t&&!c.mv.length&&!c.now&&!(a&&a.bill==="single")){closeSheet();return toast("مفيش حاجة اتغيرت")}
  if(lockBlock(...(c.now||c.t?[today()]:[]),...c.mv.map(x=>x.date)))return;
  const at=Date.now(),t=c.t,op=Math.round(K?.price||0),nm=t?t.name:K.name;
  const pack=K?{...K,...(t?{name:nm,typeId:t.typeId||K.typeId||null,typeName:t.typeId?typeName(t.typeId):(K.typeName||""),listPrice:t.price,packTypeId:t.id,sessions:t.sessions,price:c.price,changeHist:[...(K.changeHist||[]),{from:{name:K.name,typeId:K.typeId||null,sessions:K.sessions,price:K.price||0},to:{name:nm,typeId:t.typeId||K.typeId||null,sessions:t.sessions,price:c.price},at,by:S.mySid}],...(c.price!==op?{priceHist:[...(K.priceHist||[]),{from:op,to:c.price,sessions:[K.sessions,t.sessions],at,by:S.mySid}]}:{})}:{}),used:c.used,paid:c.had+c.now}
    :{id:randId(),name:nm,typeId:t.typeId||tid,typeName:typeName(t.typeId||tid),sessions:t.sessions,listPrice:t.price,saleDiscount:c.D,discount:c.D,price:c.price,paid:c.had+c.now,ext:defPackExt(pid,t.typeId||tid),prePaid:0,reason:c.D?(p.pkdisc?.reason||"خصم ثابت"):"",date:today(),used:c.used,preUsed:0,old:false,by:S.mySid,discHist:[],packTypeId:t.id};
  let i=K?.used||0;for(const x of c.mv){i++;const ch={packId:pack.id,packName:pack.name,packValue:Math.round((pack.price||0)/(pack.sessions||1)),price:0,discount:0,net:0,discountReason:"",pendRenew:false};
    if(x.paid>0){b.set(S.db.collection("payments").doc(),{patientId:pid,patientName:p.name,amount:x.paid,method:x.method||"cash",date:x.date,packId:pack.id,note:`فلوس جلسة ${dmy(x.date)} اتحطت على ${packTitle(pack)}`,createdAt:at,by:S.mySid});ch.paid=0} // stays in its own day's income
    if(S.appts[x.id])b.update(S.db.doc("appts/"+x.id),{bill:null,packId:pack.id,kindLabel:`جلسة ${i} من ${pack.sessions} · ${packTitle(pack)}`});c.net=(c.net||0)+(x.net||0);patchV(x,ch)}
  if(a&&!v&&a.bill)b.update(S.db.doc("appts/"+aid),{bill:null});
  if(c.now)b.set(S.db.collection("payments").doc(),{patientId:pid,patientName:p.name,amount:c.now,method:val("cv_meth")||"cash",date:today(),packId:pack.id,note:packTitle(pack),createdAt:at,by:S.mySid});
  b.update(S.db.doc("patients/"+pid),{packs:K?p.packs.map(k=>k.id===K.id?pack:k):[...(p.packs||[]),pack],charged:inc((t?c.price-op:0)-(c.net||0)),paid:inc(c.now)});
  await b.commit();audit("money",K&&t?"غيّر الباكدج":K?"حط جلسات على الباكدج":"باع باكدج",{target:p.name,...(K&&t?{before:`${packTitle(K)} · ${K.sessions} جلسة بـ ${money(op)}`,after:`${packTitle(pack)} · ${pack.sessions} جلسة بـ ${money(c.price)}`}:{}),info:`${packTitle(pack)} · ${money(pack.price)}${c.mv.length?` · دخل فيه ${c.mv.length} جلسة منفردة${c.mp?` ومعاهم ${money(c.mp)}`:""}`:""}${c.now?` · دفع ${money(c.now)}`:""}`,discount:!K?c.D:0});
  closeSheet();toast(`${packTitle(pack)} · خلص ${c.used} · فاضل ${c.n-c.used} ✓`)}
/* cancel a package entered by mistake: undo its price, its payments (or keep them as credit) and move its sessions */
let CP=null;
async function sheetCancelPack(pid,kid){
  const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===kid);if(!k)return;
  let vs=[],ps=[];try{[vs,ps]=await Promise.all([getFast(S.db.collection("visits").where("packId","==",kid)),getFast(S.db.collection("payments").where("packId","==",kid))]).then(r=>r.map(q=>q.docs.map(rowOf)))}catch(e){}
  vs=vs.filter(v=>v.patientId===pid);ps=ps.filter(x=>x.patientId===pid&&x.kind!=="discount");
  const others=(p.packs||[]).filter(x=>x.id!==kid&&(!k.typeId||!x.typeId||x.typeId===k.typeId));
  const paidIn=ps.reduce((s,x)=>s+(x.amount||0),0);CP={pid,kid,vs,ps};
  openSheet(`إلغاء ${packTitle(k)}`,`<div class="note">${esc(p.name)} · ${esc(packTitle(k))} · السعر ${money(k.price)}${k.prePaid?` · دفع قبل السيستم ${money(k.prePaid)}`:""}${paidIn?` · اتسجل عليه دفعات ${money(paidIn)}`:""}${vs.length?` · اتعمل عليه ${vs.length} جلسة هنا`:""}</div>
  <p class="sub" style="margin:0">سعره هيتشال من حساب المريض${k.prePaid?`، واللي دفعه قبل السيستم (${money(k.prePaid)}) هيتشال كمان`:""}.</p>
  ${paidIn?`<div class="seg"><label><input type="radio" name="cp_pay" value="del" checked> الدفعات (${money(paidIn)}) اتسجلت غلط: امسحها</label><label><input type="radio" name="cp_pay" value="keep"> الفلوس دي اتدفعت فعلاً: خليها رصيد للمريض</label></div>`:""}
  ${vs.length?(others.length?`<label class="f">الـ ${vs.length} جلسة اللي اتعملت عليه<select id="cp_to"><option value="keep">تفضل زي ما هي (اتدفعت قبل كده)</option>${others.map(x=>`<option value="${x.id}">تتنقل لـ ${esc(packTitle(x))} · فاضل ${x.sessions-(x.used||0)} من ${x.sessions}</option>`).join("")}</select></label>`
    :`<div class="note">الـ ${vs.length} جلسة اللي اتعملت عليه هتفضل متسجلة من غير باكدج ومن غير سعر. لو ليها سعر، افتح كل جلسة وعدّل فلوسها، أو اعمله باكدج الأول وبعدين الغي ده.</div>`):""}
  <div class="err" id="formErr"></div><button class="btn danger" data-act="doCancelPack" data-confirm>إلغاء الباكدج</button>`);
}
async function doCancelPack(){
  const {pid,kid,vs,ps}=CP;const p=S.patients[pid],k=(p.packs||[]).find(x=>x.id===kid);if(!k)return;
  const delPays=radio("cp_pay")!=="keep",to=val("cp_to"),keepVis=to==="keep",target=to&&!keepVis?(p.packs||[]).find(x=>x.id===to):null;
  const b=S.db.batch();let paidOff=k.prePaid||0;
  if(delPays)for(const x of ps){b.delete(S.db.doc("payments/"+x.id));paidOff+=x.amount||0;forget("payments",x.id)}
  else for(const x of ps)b.update(S.db.doc("payments/"+x.id),{packId:null,note:(x.note?x.note+" · ":"")+"كانت على باكدج اتلغى"});
  if(target){const pv=Math.round((target.price||0)/(target.sessions||1));for(const v of vs)b.update(S.db.doc("visits/"+v.id),{packId:target.id,packName:target.name,packValue:pv});
    for(const v of vs)if(S.appts[v.id])b.update(S.db.doc("appts/"+v.id),{packId:target.id})}
  else if(!keepVis)for(const v of vs)b.update(S.db.doc("visits/"+v.id),{packId:null,packName:"",packValue:0});
  if(keepVis&&vs.length)b.update(S.db.doc("patients/"+pid),{keptPacks:firebase.firestore.FieldValue.arrayUnion(kid)}); // «keep»: the sessions stay exactly as they were (paid before), doctors' shares untouched
  const packs=p.packs.filter(x=>x.id!==kid).map(x=>target&&x.id===target.id?{...x,used:Math.min(x.sessions,(x.used||0)+vs.length)}:x);
  b.update(S.db.doc("patients/"+pid),{packs,charged:inc(-(k.price||0)),paid:inc(-paidOff)});
  await b.commit();audit("money","لغى باكدج",{target:p.name,info:`${packTitle(k)} · ${money(k.price)}${ps.length?` · دفعاته ${delPays?"اتمسحت":"بقت رصيد"} (${money(ps.reduce((s,x)=>s+(x.amount||0),0))})`:""}${vs.length?` · ${vs.length} جلسة ${target?"اتنقلت لـ "+packTitle(target):keepVis?"فضلت زي ما هي":"بقت من غير باكدج"}`:""}`,del:true});
  toast("الباكدج اتلغى");setTimeout(()=>sheetPatient(pid),250); // back to the patient's file
}
function sheetDiscount(pid){
  const p=S.patients[pid];if(!p)return;const packs=p.packs||[];
  openSheet(`خصم لـ ${p.name}`,`
  <label class="f">الخصم على<select id="d_target"><option value="">الحساب كله</option>${packs.map(k=>`<option value="${k.id}">${esc(packTitle(k))} (دلوقتي ${money(k.price)})</option>`).join("")}</select></label>
  <div class="grid2"><label class="f">الخصم<input id="d_val" inputmode="decimal"></label><label class="f">نوعه<select id="d_mode"><option value="amount">مبلغ</option><option value="final">سعر الباكدج بعد الخصم</option></select></label></div>
  <label class="f">السبب (لازم)<input id="d_reason" placeholder="مثلاً عرض، أو تعويض عن جلسة اتلغت"></label>
  <div class="note" id="d_sum">اكتب قيمة الخصم.</div><div class="err" id="formErr"></div>
  <button class="btn primary" data-act="saveDiscount" data-id="${pid}">سجّل الخصم</button>`,
  ()=>{const tg=document.getElementById("d_target"),md=document.getElementById("d_mode"),vl=document.getElementById("d_val"),sm=document.getElementById("d_sum");
    const upd=()=>{const k=packs.find(x=>x.id===tg.value);md.querySelector('[value="final"]').disabled=!k;if(!k&&md.value==="final")md.value="amount";
      const d=discountDelta(k,md.value,num(vl.value));sm.innerHTML=d>0?`هيتخصم <b>${money(d)}</b>${k?` والباكدج يبقى بـ <b>${money(k.price-d)}</b>`:" من اللي على الحالة"}`:"اكتب قيمة الخصم."};
    [tg,md].forEach(x=>x.addEventListener("change",upd));vl.addEventListener("input",upd);upd()});
}
function discountDelta(k,mode,x){if(!x)return 0;if(k)return mode==="final"?Math.max(0,(k.price||0)-x):Math.min(k.price||0,x);return x}
async function saveDiscount(pid){
  const p=S.patients[pid];const kid=val("d_target"),k=(p.packs||[]).find(x=>x.id===kid);const reason=val("d_reason").trim();
  const d=discountDelta(k,val("d_mode"),num(val("d_val")));if(d<=0)return setErr("اكتب قيمة الخصم");if(!reason)return setErr("اكتب سبب الخصم");
  if(k){const packs=p.packs.map(x=>x.id===kid?{...x,price:(x.price||0)-d,discount:(x.discount||0)+d,discHist:[...(x.discHist||[]),{amount:d,reason,date:today(),by:S.mySid,at:Date.now()}]}:x);
    await S.db.doc("patients/"+pid).update({packs,charged:inc(-d)});}
  else{const b=S.db.batch();b.set(S.db.collection("payments").doc(),{kind:"discount",patientId:pid,patientName:p.name,amount:d,method:"",date:today(),reason,note:reason,by:S.mySid,createdAt:Date.now()});
    b.update(S.db.doc("patients/"+pid),{charged:inc(-d)});await b.commit();}
  audit("money","خصم",{target:p.name,info:`${money(d)} على ${k?packTitle(k):"الحساب"} · ${reason}`,discount:d});
  toast("الخصم اتسجل");reopenPatient(pid);
}
/* ---------- quick add & paste list (old patients) ---------- */
let quickCount=0;
function sheetQuick(){
  quickCount=0;
  openSheet("إضافة سريعة لمريض",`<p class="sub" style="margin:0">للمرضى القدام. التاريخ اختياري، والرصيد القديم للي عليه أو ليه فلوس من قبل السيستم.</p>
  <div class="grid2"><label class="f">الاسم<input id="q_name"></label><label class="f">الموبايل<input id="q_phone" inputmode="tel"></label>
  <label class="f">عرف المركز منين<select id="q_src">${sourceOptions("")}</select></label><label class="f">تاريخ أول كشف (لو معروف)<input type="date" id="q_date"></label>
  <label class="f">رصيد قديم<input id="q_bal" inputmode="decimal" placeholder="0"></label><label class="f">الرصيد ده<select id="q_baltype"><option value="owe">عليه</option><option value="credit">ليه</option></select></label></div>
  <div class="err" id="formErr"></div><div class="bar"><button class="btn primary grow" data-act="saveQuick">حفظ وضيف التاني</button><button class="btn" data-act="close">خلصت</button></div><p class="sub" id="q_count" style="margin:0"></p>`);
}
function phoneTaken(phone,exceptId){phone=digits(phone);return phone.length>=7?Object.values(S.patients).find(p=>p.id!==exceptId&&(digits(p.phone)===phone||digits(p.phone2)===phone)):null} // either of the patient's numbers
function newPatientDoc(name,phone,source,date,opening){return{payer:payerFor(name)?.id||"",name,phone:nd(phone||"").trim(),source:source||"",examDate:date||"",imported:true,createdAt:Date.now(),charged:opening>0?opening:0,paid:opening<0?-opening:0,count:0,opening:opening||0}}
async function saveQuick(){
  const name=val("q_name").trim(),phone=val("q_phone").trim();if(!name)return setErr("اكتب الاسم");
  const dup=phoneTaken(phone);if(dup)return setErr(`الموبايل ده متسجل لـ ${dup.name}`);
  const dn=sameName(name);if(dn.length&&!patWarned){patWarned=true;return setErr(`فيه ملف بنفس الاسم: ${dn.map(pLabel).join("، ")}. لو شخص تاني دوس حفظ تاني.`)}patWarned=false;
  const bal=num(val("q_bal"));const opening=val("q_baltype")==="credit"?-bal:bal;
  const ref=S.db.collection("patients").doc();const b=S.db.batch();
  b.set(ref,newPatientDoc(name,phone,val("q_src"),val("q_date"),opening));b.set(S.db.doc("pdir/"+ref.id),{name});await b.commit();
  S.patients[ref.id]={id:ref.id,...newPatientDoc(name,phone,val("q_src"),val("q_date"),opening)};
  quickCount++;["q_name","q_phone","q_bal","q_date"].forEach(i=>document.getElementById(i).value="");setErr("");
  document.getElementById("q_count").textContent=`اتضاف ${quickCount} لحد دلوقتي.`;document.getElementById("q_name").focus();
}
function sheetPaste(){
  openSheet("لصق قايمة مرضى",`<p class="sub" style="margin:0">كل سطر مريض: الاسم وبعده الموبايل. ينفع تنسخهم من Excel أو من الواتساب أو من ورقة مكتوبة على الموبايل.</p>
  <textarea id="pl_text" style="min-height:200px" placeholder="أحمد سامي 01012345678
منى علي - 01198765432
كريم حسن"></textarea><div class="note" id="pl_sum">الصق القايمة فوق.</div><div class="err" id="formErr"></div>
  <button class="btn primary" data-act="savePaste">ضيف القايمة</button>`,
  ()=>{const t=document.getElementById("pl_text");t.addEventListener("input",()=>{const r=parseList(t.value);document.getElementById("pl_sum").textContent=r.rows.length?`هيتضاف ${r.rows.length} مريض${r.dups?`، و${r.dups} متكررين هيتشالوا`:""}.`:"الصق القايمة فوق."})});
}
function parseList(text){
  const rows=[];let dups=0;const seen=new Set();
  for(let line of text.split(/\r?\n/)){line=nd(line).replace(/[‎‏]/g,"").trim();if(!line)continue;
    const m=line.match(/(\+?\d[\d\s]{7,}\d)/);const phone=m?m[1].replace(/\s/g,""):"";
    const name=(m?line.replace(m[1]," "):line).replace(/[,،\t\-–|:]+/g," ").replace(/\s+/g," ").trim();if(!name)continue;
    const key=phone||name;if(seen.has(key)||(phone&&phoneTaken(phone))||(!phone&&Object.values(S.patients).some(p=>p.name===name))){dups++;continue}
    seen.add(key);rows.push({name,phone})}
  return{rows,dups};
}
async function savePaste(){
  const {rows,dups}=parseList(val("pl_text"));if(!rows.length)return setErr("مفيش أسماء جديدة في القايمة");
  for(let i=0;i<rows.length;i+=200){const b=S.db.batch();rows.slice(i,i+200).forEach(r=>{const ref=S.db.collection("patients").doc();b.set(ref,newPatientDoc(r.name,r.phone,"","",0));b.set(S.db.doc("pdir/"+ref.id),{name:r.name})});await b.commit()}
  closeSheet();toast(`اتضاف ${rows.length} مريض${dups?`، واتشال ${dups} متكرر`:""}`);
}
/* paper files → app: Claude reads photos of the exam sheets and Program Sheets and hands back a block of text;
   pasting it here fills the exam fields and the program for many patients at once (match by phone, then by exact name; new ones are created) */
const EXAM_KEYS=["age","gender","source","sourceDetail","examDate","complaint","history","findings","diagnosis","plan","notes"];
let IMP=null;
function impParse(t){t=(t||"").trim().replace(/^```(json)?/,"").replace(/```$/,"").trim();if(!t)return{rows:[]};let a;try{a=JSON.parse(t)}catch(e){return{err:"الكلام ده مش بالشكل اللي Claude بيطلّعه. انسخه كله من أول [ لحد آخر ]."}}
  if(!Array.isArray(a))a=[a];const byPhone={},byName={};for(const p of Object.values(S.patients)){if(p.phone)byPhone[nd(p.phone).replace(/\D/g,"").slice(-10)]=p;if(p.phone2)byPhone[nd(p.phone2).replace(/\D/g,"").slice(-10)]=p;byName[(p.name||"").trim()]=p}
  const rows=a.filter(x=>x&&x.name).map(x=>{const ph=nd(x.phone||"").replace(/\D/g,"").slice(-10);const p=(ph&&byPhone[ph])||byName[String(x.name).trim()]||null;
    const exam={};for(const k of EXAM_KEYS)if(x[k]!=null&&String(x[k]).trim())exam[k]=String(x[k]).trim();if(exam.gender&&!/^(ذكر|أنثى)$/.test(exam.gender))exam.gender=/^(m|male|راجل)/i.test(exam.gender)?"ذكر":"أنثى";
    if(exam.source&&!SOURCES.includes(exam.source)){exam.sourceDetail=[exam.source,exam.sourceDetail].filter(Boolean).join(" · ");exam.source="أخرى"}
    const pr=x.program||null;const sel={};let bad=0;for(const [k,v] of Object.entries(pr?.sel||{})){if(PFI[k]||/^(up|low)\.(str|stretch|mob|neuro)\.|^(up|low)\.ex\.Other\.|^ag\./.test(k))sel[k]={on:true,...(v||{})};else bad++}
    return{x,p,exam,prog:pr?{sel,dx:pr.dx||"",other:pr.other||"",goals:pr.goals||["","","",""],notes:pr.notes||[],custom:pr.custom||[]}:null,bad}});return{rows}}
function sheetImport(){IMP=null;openSheet("دخّل الكشوفات والبرامج من الورق",`<ol style="margin:0;padding-inline-start:20px;display:grid;gap:4px" class="sub"><li>صوّر ورق الكشف والـProgram Sheet وابعته لـ Claude في الشات.</li><li>${S.role==="owner"?`أو افتح <a href="https://claude.ai/artifact/De6EYEgrhambwPLGCfozds" target="_blank" rel="noopener">مساعد Stride</a> وارفع الصور فيه. `:""}هو هيرجعلك كلام بيبدأ بـ <b dir="ltr">[</b> وبيخلص بـ <b dir="ltr">]</b>. انسخه كله.</li><li>الصقه هنا، راجع، ودوس «دخّلهم».</li></ol>
  <textarea id="imp_t" dir="ltr" style="min-height:160px;font-family:monospace" placeholder='[{"name":"…","phone":"…","complaint":"…","program":{"sel":{…}}}]'></textarea>
  <label class="seg" style="width:max-content"><span><input type="checkbox" id="imp_over" style="width:auto"> اكتب فوق اللي متسجل قبل كده</span></label>
  <div id="imp_prev"></div><div class="err" id="formErr"></div><button class="btn primary" data-act="impSave">دخّلهم</button>`,()=>{const t=document.getElementById("imp_t");t.addEventListener("input",impPreview)})}
function impPreview(){const r=impParse(val("imp_t")),el=document.getElementById("imp_prev");IMP=r;if(r.err){el.innerHTML=`<div class="note" style="border-color:var(--bad)">${esc(r.err)}</div>`;return}if(!r.rows.length){el.innerHTML="";return}
  el.innerHTML=`<div class="note">${r.rows.length} ملف · <b>${r.rows.filter(x=>!x.p).length} جديد</b> · ${r.rows.filter(x=>x.p).length} موجود</div><div class="list">${r.rows.map(x=>`<div class="row" style="cursor:default;grid-template-columns:1fr auto"><span class="t"><b>${esc(x.x.name)}</b> ${x.p?`<span class="chip c-mute">موجود</span>`:`<span class="chip c-ok">جديد</span>`}</span><span class="end sub">${esc(x.x.phone||"")}</span>
   <span class="m" style="grid-column:1/-1">${Object.keys(x.exam).length} خانة في الكشف${x.exam.diagnosis?` · ${esc(x.exam.diagnosis)}`:""}${x.prog?` · البرنامج: ${Object.keys(x.prog.sel).length} حاجة`:""}${x.bad?` · <b style="color:var(--bad)">${x.bad} حاجة مش مفهومة اتشالت</b>`:""}</span></div>`).join("")}</div>`}
async function impSave(){const r=IMP||impParse(val("imp_t"));if(r.err)return setErr(r.err);if(!r.rows.length)return setErr("الصق الكلام الأول");const over=document.getElementById("imp_over").checked,me=meName(),at=Date.now();let nN=0,nU=0,nP=0;
  for(let i=0;i<r.rows.length;i+=150){const b=S.db.batch();
    for(const x of r.rows.slice(i,i+150)){let pid=x.p?.id;
      if(!pid){const ref=S.db.collection("patients").doc();pid=ref.id;b.set(ref,{...newPatientDoc(String(x.x.name).trim(),x.x.phone||"",x.exam.source||"",x.exam.examDate||"",0),...x.exam});b.set(S.db.doc("pdir/"+pid),{name:String(x.x.name).trim()});nN++}
      else{const up={};for(const [k,v] of Object.entries(x.exam))if(over||!String(x.p[k]||"").trim())up[k]=v;if(x.x.phone&&!x.p.phone)up.phone=nd(x.x.phone);if(Object.keys(up).length){b.update(S.db.doc("patients/"+pid),up);nU++}}
      if(x.prog&&Object.keys(x.prog.sel).length){const ex=x.p?await S.db.doc("plans/"+pid).get().catch(()=>null):null;const has=ex?.exists&&Object.values(ex.data().sel||{}).some(v=>v.on);
        if(!has||over){b.set(S.db.doc("plans/"+pid),{pid,name:String(x.x.name).trim(),...x.prog,hep:{items:{},sex:"",note:""},updatedAt:at,updatedBy:S.mySid||S.role,updatedName:me,createdAt:at,createdName:me,changes:firebase.firestore.FieldValue.arrayUnion({by:S.mySid||S.role,name:me,at,what:"اتدخّل من الورق"})},{merge:true});nP++}}}
    await b.commit()}
  audit("patient","دخّل ملفات من الورق",{info:`${nN} جديد · ${nU} اتحدّث · ${nP} برنامج`});closeSheet();toast(`اتدخّل: ${nN} مريض جديد · ${nU} اتحدّث · ${nP} برنامج`)}
/* ---------- patient file ---------- */
function reopenPatient(pid){const cur=document.querySelector(".sheet");setTimeout(()=>{if(cur&&cur.isConnected)sheetPatient(pid)},300)} // only if that same sheet is still open
function packTitle(k){return /باكدج|باقة/.test(k.name||"")?k.name:`باكدج ${k.name}`}
function packsHtml(pid){
  const packs=S.patients[pid]?.packs||[];if(!packs.length)return "";
  const head=packs.length>1?`<div class="note">خد ${packs.length} باكدج لحد دلوقتي · خلص <b>${doneCount(S.patients[pid])} جلسة</b> من الأول. كل باكدج بيبدأ عدّه من 1.</div>`:"";
  return `${head}<div class="list">${packs.map((k,i)=>{const left=k.sessions-(k.used||0);const o=packOwed(k);return `<div class="row stack" style="cursor:default"><span class="t">${packs.length>1?`<span class="chip c-mute">رقم ${i+1}</span> `:""}${esc(packTitle(k))} ${k.typeId?`<span class="chip c-acc">${esc(typeName(k.typeId)||k.typeName||"")}</span>`:""} ${k.ext&&extById(k.ext)?`<span class="chip c-warn">مع ${esc(staffName(k.ext))}</span>`:""} ${left>0?`<span class="chip c-teal">فاضل ${left} من ${k.sessions}</span>`:`<span class="chip c-mute">خلص</span>`} ${packMoneyChip(k)}</span>
    <span class="end bar">${o>0?`<button class="btn sm teal" data-act="payPack" data-id="${pid}" data-k="${k.id}">+ دفعة</button>`:""}<button class="btn sm" data-act="editPackUse" data-id="${pid}" data-k="${k.id}">تعديل الباكدج</button>${left>0&&!k.refund?`<button class="btn sm" data-act="refundPack" data-id="${pid}" data-k="${k.id}">استرجاع</button><button class="btn sm" data-act="packMove" data-id="${pid}" data-k="${k.id}">انقل الباقي لعيان تاني</button>`:""}${k.moved&&S.role==="owner"?`<button class="btn sm" data-act="packMoveUndo" data-id="${pid}" data-k="${k.id}" data-confirm="ترجّع النقل؟ الباكدج يرجع ${k.moved.origSessions} جلسة بـ ${money(k.moved.origPrice)}، ويتشال اللي اتعمل عند ${esc(k.moved.toName||"")}.">رجّع النقل</button>`:""}<button class="btn sm danger" data-act="cancelPack" data-id="${pid}" data-k="${k.id}">إلغاء الباكدج</button></span>
    <span class="m">${[k.date||"",`السعر ${k.discount?`${money(k.listPrice)} ← `:""}${money(k.price)}`,k.paid!=null?`دفع ${money(k.paid)}`:"",k.refund?`اتقفل باسترجاع: كان ${k.refund.origSessions} جلسة بـ ${money(k.refund.origPrice)}، اتحاسب ${k.refund.cost?money(k.refund.cost):0}${k.refund.back>0?` ورجعله ${money(k.refund.back)}`:""}`:"",k.old?`من قبل السيستم (كان عمل ${k.preUsed||0}${k.prePaid?`، ودفع ${money(k.prePaid)} قبل الشهر اللي اتسجل فيه`:""})`:"",k.discount?`خصم ${money(k.discount)}: ${[k.reason,...(k.discHist||[]).map(h=>h.reason)].filter(Boolean).join("، ")}`:""].filter(Boolean).map(esc).join(" · ")}</span><span></span></div>`}).join("")}</div>`;
}
function pendHtml(pid){const L=pendingVisits(pid);if(!L.length)return "";
  return `<div class="note" style="border-color:var(--warn,#b7791f)"><b>${L.length} جلسة مستنية التجديد</b> (${L.map(v=>esc(dmy(v.date))).join("، ")}). الباكدج بتاعه خلص. لما تسجله باكدج جديد من «+ باكدج» هتتحسب أول جلساته، أو افتح الجلسة من تحت وخليها «جلسة منفردة».${isAdmin()&&(S.patients[pid]?.packs||[]).some(k=>!k.refund&&(k.used||0)<k.sessions)?`<div class="bar" style="margin-top:6px"><button class="btn sm teal" data-act="pendToPack" data-id="${pid}">حط جلسات منهم على باكدج موجود</button></div>`:""}</div>`} // only while one of his packages still has room
/* sessions waiting for the renewal that really belong to a package he already has (e.g. its «before the system» count was too high) */
function sheetPendToPack(pid){const p=S.patients[pid],L=pendingVisits(pid),ks=(p?.packs||[]).filter(k=>!k.refund);if(!p||!L.length)return;
  if(!ks.length)return toast("مفيش باكدج في ملفه");
  openSheet(`جلسات مستنية التجديد · ${p.name}`,`<label class="f">على أنهي باكدج<select id="pk_to">${ks.map(k=>`<option value="${k.id}">${esc(packTitle(k))} · ${esc(dmy(k.date||""))} · خلص ${k.used||0} من ${k.sessions}${k.preUsed?` (منهم ${k.preUsed} قبل السيستم)`:""}</option>`).join("")}</select></label>
  <div style="display:grid;gap:6px">${L.map(v=>`<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="pk_v" value="${v.id}" checked style="width:auto"> ${esc(dmy(v.date))} · ${esc(v.typeName||"جلسة")} · ${esc(staffName(v.doctorId))}</label>`).join("")}</div>
  <div class="note" id="pk_sum"></div><div class="err" id="formErr"></div><button class="btn primary" data-act="savePendToPack" data-id="${pid}">حطهم على الباكدج</button>`,
  ()=>{const f=()=>{const k=ks.find(x=>x.id===val("pk_to")),n=document.querySelectorAll('input[name="pk_v"]:checked').length,t=(k.used||0)+n,over=t-k.sessions,pre=k.preUsed||0;
      document.getElementById("pk_sum").innerHTML=over<=0?`الباكدج هيبقى خلص <b>${t} من ${k.sessions}</b>.`
        :over<=pre?`دول أكتر من عدد الباكدج بـ ${over}، يعني «قبل السيستم» (${pre}) كان مكتوب زيادة. هيتظبط لوحده: قبل السيستم يبقى <b>${pre-over}</b>، والباكدج <b>خلص ${k.sessions} من ${k.sessions}</b>.`
        :`<b style="color:var(--bad)">دول أكتر من عدد الباكدج بـ ${over}، وقبل السيستم ${pre} بس. شيل علامة من ${over-pre} جلسة.</b>`};
    document.getElementById("pk_to").addEventListener("change",f);document.querySelectorAll('input[name="pk_v"]').forEach(c=>c.addEventListener("change",f));f()})}
async function savePendToPack(pid){const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===val("pk_to"));if(!k)return setErr("اختار الباكدج");
  const vs=[...document.querySelectorAll('input[name="pk_v"]:checked')].map(x=>S.visits[x.value]).filter(v=>v&&!v.packId);if(!vs.length)return setErr("علّم الجلسات");
  const over=(k.used||0)+vs.length-k.sessions,cut=Math.max(0,over); // more than its count: the extra comes off «before the system», which was written too high
  if(cut>(k.preUsed||0))return setErr(`دول أكتر من عدد الباكدج بـ ${over}، وقبل السيستم ${k.preUsed||0} بس. شيل علامة من ${cut-(k.preUsed||0)} جلسة.`);if(lockBlock(...vs.map(v=>v.date)))return;
  const b=S.db.batch(),ch={packId:k.id,packName:k.name,packValue:Math.round((k.price||0)/(k.sessions||1)),pendRenew:false};
  for(const v of vs){b.update(S.db.doc("visits/"+v.id),ch);S.visits[v.id]={...v,...ch};if(S.old?.visits?.[v.id])S.old.visits[v.id]={...S.old.visits[v.id],...ch}}
  b.update(S.db.doc("patients/"+pid),{packs:p.packs.map(x=>x.id===k.id?{...x,used:(x.used||0)+vs.length-cut,preUsed:(x.preUsed||0)-cut}:x)});
  await b.commit();audit("session","حط جلسات مستنية التجديد على باكدج",{target:p.name,info:`${packTitle(k)} · ${vs.map(v=>dmy(v.date)).join("، ")} · خلص ${k.used||0} ← ${(k.used||0)+vs.length-cut}${cut?` · قبل السيستم ${k.preUsed||0} ← ${(k.preUsed||0)-cut}`:""}`});closeSheet();toast("اتحطوا على الباكدج");reopenPatient(pid)}
function ratesHtml(pid){
  const r=S.patients[pid]?.rates||{},rd=S.patients[pid]?.rdisc||{},pk=S.patients[pid]?.pkdisc;const ks=[...new Set([...Object.keys(r),...Object.keys(rd)])];if(!ks.length&&!pk?.amt)return "";
  return `<div class="list">${pk?.amt?`<div class="row" style="cursor:default"><span class="t">خصم ثابت على الباكدج <span class="chip c-warn">${money(pk.amt)} كل باكدج</span></span><span class="end bar"><button class="btn sm danger" data-act="rmPkDisc" data-id="${pid}" data-confirm>شيله</button></span><span class="m">${esc(pk.reason||"")} · بيتكتب لوحده لما يشتري باكدج</span><span></span></div>`:""}${ks.map(t=>`<div class="row" style="cursor:default"><span class="t">${esc(typeName(t))} بالجلسة ${r[t]!=null?`<span class="chip c-acc">${money(r[t])} للجلسة</span>`:""} ${rd[t]?`<span class="chip c-warn">خصم ${money(rd[t].amt)} كل جلسة</span>`:""}</span><span class="end bar"><button class="btn sm" data-act="editRate" data-id="${pid}" data-k="${t}">تعديل</button></span><span class="m">كل جلسة ${esc(typeName(t))} من غير باكدج بتتحسب ${r[t]!=null?"بالسعر ده":"بعدد الأعضاء"}${rd[t]?` وناقص ${money(rd[t].amt)} (${esc(rd[t].reason||"")})`:""}</span><span></span></div>`).join("")}</div>`}
/* the package's count is never typed: it's the sessions recorded on it here + the sessions done before the system (the only number typed by hand) */
function packRec(k){return Math.max(0,(k.used||0)-(k.preUsed||0))} // sessions recorded on it in the system
function sheetPackUse(pid,kid){
  const p=S.patients[pid],k=(p?.packs||[]).find(x=>x.id===kid);if(!k)return;const rec=packRec(k);
  openSheet(`تعديل ${packTitle(k)} · ${p.name}`,`<p class="sub" style="margin:0">اللي خلص من الباكدج بيتحسب لوحده: الجلسات المتسجلة عليه هنا + «قبل السيستم». اللي بيتعدّل بالإيد: نوع الباكدج واسمه، وقبل السيستم، وعدد جلسات الباكدج كله، وسعره. والكشف عمره ما بيتحسب جلسة.</p>
  ${(S.packTypes||[]).length?`<label class="f">غيّر الباكدج لـ<select id="pu_type"><option value="">زي ما هو: ${esc(packTitle(k))}${k.typeId?` (${esc(typeName(k.typeId))})`:""}</option>${[...new Set((S.packTypes||[]).map(t=>t.typeId||""))].map(ty=>`<optgroup label="${esc(ty?typeName(ty):"من غير نوع")}">${(S.packTypes||[]).filter(t=>(t.typeId||"")===ty).map(t=>`<option value="${t.id}">${esc(t.name)}${nd(t.name||"").includes(String(t.sessions))?"":` · ${t.sessions} جلسة`} · ${money(t.price)}</option>`).join("")}</optgroup>`).join("")}</select></label>`:""}
  <label class="f">اسم الباكدج<input id="pu_name" value="${esc(k.name||"")}"></label>
  <div class="note" id="pu_tnote" hidden></div>
  <div class="grid2"><label class="f">جلسات قبل السيستم<input id="pu_pre" inputmode="numeric" value="${k.preUsed||0}"></label><label class="f">عدد جلسات الباكدج كله<input id="pu_n" inputmode="numeric" value="${k.sessions}"></label>
  <label class="f">سعر الباكدج (بعد الخصم)<input id="pu_price" inputmode="decimal" value="${Math.round(k.price||0)}"></label><span class="f" style="align-self:end"><button type="button" class="btn sm" id="pu_stop">وقف الباكدج على اللي خده</button></span></div>
  ${exts(true).length&&S.role==="owner"?`<label class="f">الباكدج ده مع<select id="pu_ext"><option value="">المركز (دكاترتنا)</option>${exts(true).map(x=>`<option value="${x.id}" ${k.ext===x.id?"selected":""}>${esc(x.name)} · فلوسه في خزنتها</option>`).join("")}</select></label>`:""}
  <div class="note" id="pu_sum"></div><div class="err" id="formErr"></div><button class="btn primary" data-act="savePackUse" data-id="${pid}" data-k="${kid}">حفظ</button>`,
  ()=>{const u=document.getElementById("pu_pre"),n=document.getElementById("pu_n"),pr=document.getElementById("pu_price"),sm=document.getElementById("pu_sum"),per=(k.price||0)/(k.sessions||1);
    const f=()=>{const a=Math.round(num(u.value)),b=Math.round(num(n.value)),t=rec+a,np=Math.round(num(pr.value)),d=np-(k.paid||0);
      sm.innerHTML=b?`متسجل عليه هنا <b>${rec}</b> + قبل السيستم <b>${a}</b> = خلص <b>${t} من ${b}</b>. ${t>=b?"الباكدج كده خلص.":`الجلسة الجاية <b>جلسة ${t+1} من ${b}</b>.`}
        <br>السعر <b>${money(np)}</b>${np!==Math.round(k.price||0)?` (كان ${money(k.price||0)})`:""} · دفع <b>${money(k.paid||0)}</b> · ${d>0?`<b style="color:var(--bad)">عليه ${money(d)}</b>`:d<0?`<b style="color:var(--ok,#1f7a4d)">ليه ${money(-d)}</b>: رجّعهوله من «استرجاع»، أو يفضلوا في حسابه`:"<b>خالص</b>"}`:""};
    const ty=document.getElementById("pu_type");if(ty)ty.addEventListener("change",()=>{const t=(S.packTypes||[]).find(x=>x.id===ty.value),nt=document.getElementById("pu_tnote");
      if(!t){document.getElementById("pu_name").value=k.name||"";n.value=k.sessions;pr.value=Math.round(k.price||0);nt.hidden=true;f();return}
      document.getElementById("pu_name").value=t.name;n.value=t.sessions;pr.value=Math.round(t.price||0);nt.hidden=false;
      nt.innerHTML=`هيتغير من <b>${esc(packTitle(k))}</b> (${k.sessions} جلسة بـ ${money(k.price||0)}) لـ <b>${esc(packTitle(t))}</b> (${t.sessions} جلسة بـ ${money(t.price)})${(t.typeId||"")!==(k.typeId||"")?` · نوع الجلسة هيبقى <b>${esc(typeName(t.typeId))}</b>`:""}. الجلسات اللي خدها بتفضل محسوبة عليه.${(k.discount||0)>0?` كان عليه خصم ${money(k.discount)}: لو لسه ساري، نزّله من السعر تحت.`:""}`;f()});
    document.getElementById("pu_stop").addEventListener("click",()=>{const t=rec+Math.round(num(u.value));n.value=t;pr.value=Math.round(per*t);f()});
    [u,n,pr].forEach(x=>x.addEventListener("input",f));f()});
}
async function savePackUse(pid,kid){
  const p=S.patients[pid];const k0=p.packs.find(k=>k.id===kid);if(!k0)return;const rec=packRec(k0);
  const pre=Math.round(num(val("pu_pre"))),n=Math.round(num(val("pu_n")));
  if(n<1)return setErr("اكتب عدد جلسات الباكدج");if(pre<0)return setErr("جلسات قبل السيستم مينفعش تبقى بالسالب");if(rec+pre>n)return setErr(`متسجل عليه ${rec} + قبل السيستم ${pre} أكتر من ${n}`);
  const ex=document.getElementById("pu_ext")?val("pu_ext"):k0?.ext||"";const op=Math.round(k0.price||0),np=document.getElementById("pu_price")?Math.round(num(val("pu_price"))):op;
  if(np<0)return setErr("السعر مينفعش يبقى بالسالب");if(np!==op&&lockBlock(today()))return;
  const tp=document.getElementById("pu_type")?(S.packTypes||[]).find(x=>x.id===val("pu_type")):null,nm=(document.getElementById("pu_name")?val("pu_name").trim():"")||k0.name;
  const chg=tp||nm!==k0.name?{name:nm,...(tp?{typeId:tp.typeId||k0.typeId||null,typeName:tp.typeId?typeName(tp.typeId):(k0.typeName||""),listPrice:tp.price,packTypeId:tp.id}:{}),changeHist:[...(k0.changeHist||[]),{from:{name:k0.name,typeId:k0.typeId||null,sessions:k0.sessions,price:k0.price||0},to:{name:nm,typeId:tp?.typeId||k0.typeId||null,sessions:n,price:np},at:Date.now(),by:S.mySid}]}:{};
  const u={packs:p.packs.map(k=>k.id===kid?{...k,...chg,used:rec+pre,preUsed:pre,sessions:n,ext:ex,...(np!==op?{price:np,priceHist:[...(k.priceHist||[]),{from:op,to:np,sessions:[k.sessions,n],at:Date.now(),by:S.mySid}]}:{})}:k)};
  if(np!==op)u.charged=inc(np-op); // his account follows the package's new price
  await S.db.doc("patients/"+pid).update(u);
  if(chg.name)audit("money","غيّر الباكدج",{target:p.name,before:`${packTitle(k0)}${k0.typeId?` (${typeName(k0.typeId)})`:""}`,after:`${packTitle({name:nm})}${chg.typeId?` (${typeName(chg.typeId)})`:""}`});
  if(np!==op||n!==k0.sessions)audit("money","عدّل الباكدج (العدد/السعر)",{target:p.name,info:packTitle(k0),before:`${k0.sessions} جلسة بـ ${money(op)}`,after:`${n} جلسة بـ ${money(np)} · دفع ${money(k0.paid||0)}`});
  if((k0?.ext||"")!==ex)audit("money","غيّر الباكدج مع مين",{target:p.name,info:packTitle(k0||{name:""}),before:k0?.ext?staffName(k0.ext):"المركز",after:ex?staffName(ex):"المركز"});
  audit("money","عدّل جلسات قبل السيستم",{target:p.name,info:packTitle(k0||{name:""}),before:`قبل السيستم ${k0.preUsed||0} · خلص ${k0.used||0} من ${k0.sessions}`,after:`قبل السيستم ${pre} · خلص ${rec+pre} من ${n}`});toast("اتعدّل");reopenPatient(pid);
}
function sheetRate(pid,tid){
  const p=S.patients[pid];if(!p)return;const r=p.rates||{};
  openSheet(`${p.name} بالجلسة`,`<p class="sub" style="margin:0">للمريض اللي بيدفع كل جلسة لوحدها. بتحدد السعر مرة واحدة، وكل جلسة من النوع ده بتتحسب عليه لوحدها، وريهام بتكتب دفع كام بس.</p>
  <div class="grid2"><label class="f">نوع الجلسة<select id="rt_type" ${tid?"disabled":""}>${typeOptions(tid||"")}</select></label><label class="f">سعر الجلسة (سيبه فاضي = بعدد الأعضاء)<input id="rt_price" inputmode="decimal" value="${tid?r[tid]??"":""}"></label>
  <label class="f">خصم ثابت على كل جلسة<input id="rt_disc" inputmode="decimal" placeholder="0" value="${tid?p.rdisc?.[tid]?.amt??"":""}"></label><label class="f">سبب الخصم<input id="rt_dreason" placeholder="مثلاً قريب حد من الفريق" value="${esc(tid?p.rdisc?.[tid]?.reason||"":"")}"></label></div>
  <p class="sub" style="margin:0">الخصم بيتكتب لوحده في كل جلسة منفردة من النوع ده (من غير باكدج)، وبيبان في الحجز «هيدفع» بعده.</p>
  <div class="err" id="formErr"></div><div class="bar"><button class="btn primary grow" data-act="saveRate" data-id="${pid}" data-k="${tid||""}">حفظ</button>${tid?`<button class="btn danger" data-act="delRate" data-id="${pid}" data-k="${tid}" data-confirm>شيل</button>`:""}</div>`);
}
async function saveRate(pid,tid,del){
  const p=S.patients[pid];const r={...(p.rates||{})},rd={...(p.rdisc||{})};
  if(del){delete r[tid];delete rd[tid]}else{const t=tid||val("rt_type");const price=num(val("rt_price")),dc=num(val("rt_disc")),why=val("rt_dreason").trim();if(!t)return setErr("اختار نوع الجلسة");
    if(!price&&!dc)return setErr("اكتب سعر الجلسة أو الخصم");if(dc&&!why)return setErr("اكتب سبب الخصم");if(price&&dc>=price)return setErr("الخصم أكبر من سعر الجلسة");
    if(price)r[t]=price;else delete r[t];if(dc)rd[t]={amt:dc,reason:why};else delete rd[t];
    audit("money","سعر/خصم ثابت لمريض",{target:p.name,info:`${typeName(t)}: ${price?money(price)+" للجلسة":"بعدد الأعضاء"}${dc?` · خصم ${money(dc)} (${why})`:""}`})}
  await S.db.doc("patients/"+pid).update({rates:r,rdisc:rd});toast(del?"اتشال":"اتحفظ");reopenPatient(pid);
}
function sheetPatient(id){
  const p=id?S.patients[id]:{examDate:today()};if(!p)return;
  const b=balances()[id];
  const docOpts=[["owner","د. محي"],...doctors().map(d=>[d.id,d.name])];
  const F=(k,l,t="input",extra="")=>t==="ta"?`<label class="f">${l}<textarea id="pt_${k}">${esc(p[k]||"")}</textarea></label>`:`<label class="f">${l}<input id="pt_${k}" value="${esc(p[k]||"")}" ${extra}></label>`;
  openSheet(id?p.name:"ملف مريض جديد",`
  ${id?`<div class="bar">${balChip(b)}<span class="sub grow">${b||doneCount(p)?`كل جلساته من الأول <b>${doneCount(p)}</b>${(p.packs||[]).some(k=>k.preUsed)?` (منهم ${(p.packs||[]).reduce((t,k)=>t+(k.preUsed||0),0)} قبل السيستم)`:""}${p.exams?` + ${p.exams>1?p.exams+" كشف":"الكشف"} (مش بيتحسب جلسة)`:""}${(()=>{const t=patCountTxt(p);return t.startsWith("باكدج")?` · ${t}`:""})()} · إجمالي ${money(b?.charged||0)} · دفع ${money(b?.paid||0)}`:""}</span></div>
  <div class="qact">${[["payFor","cash","دفعة","g"],["sellPack","pkg","باكدج","b"],["newRate","single","بالجلسة","b"],["discount","disc","خصم","a"],["finRep","finrep","تقرير حسابي","p"],["newReport","report","تقرير طبي","p"],["newCall","phone2","متابعة","g"],["msgNew","bell","ملحوظة","a"],...(S.role==="owner"?[["chatNew","chat","محادثة","b"]]:[])].map(([a,i,l,c])=>`<button class="qa" data-act="${a}" data-id="${id}" data-name="${esc(p.name||"")}"><span class="dic ${c}">${ico(i)}</span><span>${l}</span></button>`).join("")}</div>
  ${p.opening?`<div class="note">رصيد قديم من قبل السيستم: ${p.opening>0?`عليه ${money(p.opening)}`:`ليه ${money(-p.opening)}`}</div>`:""}
  <button class="btn" data-act="patFile" data-id="${id}" data-name="${esc(p.name||"")}" style="width:100%;display:flex;justify-content:space-between"><span style="display:flex;gap:10px;align-items:center">${ico("folder")}ملف العيان: البرنامج والأيام اللي جه فيها والتحسن</span><b>›</b></button>
  <button class="btn" data-act="plan" data-id="${id}" style="width:100%;display:flex;justify-content:space-between"><span style="display:flex;gap:10px;align-items:center">${ico("program")}البرنامج العلاجي</span><b>›</b></button>
  ${isAdmin()?payerHint(p)+`<div id="pt_acct"></div>`:""}${convBtn(id)}${packsHtml(id)}${pendHtml(id)}${ratesHtml(id)}${reportsHtml(id)}`:""}
  <div class="grid2">${F("name","الاسم")}${F("phone","الموبايل","input",'inputmode="tel"')}${F("phone2","موبايل تاني (اختياري)","input",'inputmode="tel"')}${F("age","السن","input",'inputmode="numeric"')}
  <label class="f">النوع<select id="pt_gender"><option value="">—</option><option ${p.gender==="ذكر"?"selected":""}>ذكر</option><option ${p.gender==="أنثى"?"selected":""}>أنثى</option></select></label>
  <label class="f">عرف المركز منين<select id="pt_source">${sourceOptions(p.source)}</select></label>
  ${payers().length?`<label class="f">مين بيدفع<select id="pt_payer"><option value="">المريض نفسه</option>${payers().map(x=>`<option value="${x.id}" ${p.payer===x.id?"selected":""}>${esc(x.name)}</option>`).join("")}</select></label>`:""}
  ${exts(true).length?`<label class="f">الحالة جايبها مين (للنسبة)<select id="pt_broughtBy"><option value="">المركز</option>${exts(true).map(x=>`<option value="${x.id}" ${p.broughtBy===x.id?"selected":""}>${esc(x.name)}</option>`).join("")}</select></label>`:""}${F("sourceDetail","تفاصيل المصدر (اسم اللي رشّح…)")}
  <label class="f">تاريخ الكشف<input type="date" id="pt_examDate" value="${p.examDate||""}"></label>
  <label class="f">الدكتور اللي كشف<select id="pt_examDoctor"><option value="">—</option>${docOpts.map(([k,n])=>`<option value="${k}" ${p.examDoctor===k?"selected":""}>${esc(n)}</option>`).join("")}</select></label></div>
  <div class="hr"></div><div class="sec-title"><h3 style="font-size:15px">شيت الكشف</h3>${id?`<button class="btn sm" data-act="examPdf" data-id="${id}">ورقة الكشف PDF</button>`:""}</div>
  ${p.partsN?examChip(p):""}<label class="f">يتحسب كام عضو<select id="pt_partsN"><option value="">—</option>${[1,2,3].map(n=>`<option value="${n}" ${+p.partsN===n?"selected":""}>${partsWord(n)}</option>`).join("")}</select></label>
  ${F("complaint","الشكوى الأساسية","ta")}${F("history","التاريخ المرضي والعمليات والأدوية","ta")}${F("findings","الفحص (ROM، القوة، الألم من 10، الاختبارات الخاصة)","ta")}${F("diagnosis","التشخيص")}${F("plan","خطة العلاج وعدد الجلسات","ta")}${F("notes","ملاحظات","ta")}
  <div class="hr"></div><div class="sec-title"><h3 style="font-size:15px">صور الكشف والجلسات</h3>${id?`<label class="btn sm">رفع صورة<input type="file" id="pt_file" accept="image/*" hidden></label>`:""}</div>
  ${id?`<div class="photos" id="pt_photos"><span class="sub">بيحمّل الصور…</span></div>`:`<span class="sub">احفظ الملف الأول، وبعدها تقدر ترفع صورة الورقة.</span>`}
  <div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="savePatient" data-id="${id||""}">حفظ الملف</button>${id&&!b?`<button class="btn danger" data-act="delPatient" data-id="${id}" data-confirm>حذف</button>`:""}</div>
  ${id?`<div id="pt_hist"></div>`:""}`,
  ()=>{if(!id)return;const f=document.getElementById("pt_file");if(f)f.addEventListener("change",()=>uploadSheet(id,f));loadPhotos(id);loadHistory(id)});
}
async function loadHistory(id){
  const el=document.getElementById("pt_hist");if(!el)return;
  try{
    const [v,p]=await Promise.all([getFast(S.db.collection("visits").where("patientId","==",id)),getFast(S.db.collection("payments").where("patientId","==",id))]);
    const vs=v.docs.map(rowOf),ps=p.docs.map(rowOf);vs.forEach(x=>{if(!S.visits[x.id])S.old.visits[x.id]=x});ps.forEach(x=>{if(!S.payments[x.id])S.old.payments[x.id]=x});merge();
    const hist=[...vs.map(x=>({d:x.date,t:"v",x})),...ps.map(x=>({d:x.date,t:"p",x}))].sort((a,c)=>(c.d||"").localeCompare(a.d||""));
    if(isAdmin()&&S.patients[id]){const A=acctCheck(S.patients[id],vs,ps);ACK[id]=A;
      if(!A.issues.length){const pp=S.patients[id],sg=acctSig(pp);if(pp.acctOk!==sg)S.db.doc("patients/"+id).update({acctOk:sg}).catch(()=>{})} /* checked and fine: stop listing it */const box=document.getElementById("pt_acct");if(box){box.innerHTML=acctHtml(id,A);loadDeletedPays(id);const dt=document.getElementById("pt_ledger"),fill=()=>{if(dt.open&&!dt.dataset.f){dt.dataset.f="1";document.getElementById("pt_ledgerBody").innerHTML=ledgerHtml(A)}};dt.addEventListener("toggle",fill);fill()}}
    el.innerHTML=hist.length?`<div class="hr"></div><h3 style="font-size:15px;margin-bottom:8px">الجلسات والدفعات</h3><div class="list">${hist.map(h=>h.t==="v"?`<button class="row" data-act="editVisit" data-id="${h.x.id}"><span class="t">${esc(h.x.typeName)} ${h.x.completion==="half"?`<span class="chip c-warn">نص</span>`:""}</span><span class="end money">${h.x.charge?`<span class="chip c-bad">${h.x.status==="noshow"?"مجاش":"لغي متأخر"} · اتحسبت${h.x.chargeReviewed?"":" مبدئياً"}</span> `:""}${h.x.packId?`<span class="chip c-teal">باكدج</span>`:h.x.pendRenew?`<span class="chip c-warn">مستنية التجديد · أو ${money(pendPrice(h.x.patientId,h.x.typeId)||0)}</span>`:money(h.x.net)}</span><span class="m">${esc(h.x.date)} · ${esc(staffName(h.x.doctorId))}</span><span class="end m">${h.x.packId?esc(h.x.packName||""):`دفع ${money(h.x.paid)} ${METHODS[h.x.method]||""}`}${h.x.discount?` · خصم ${money(h.x.discount)}`:""}</span></button>`:`<button class="row" data-act="editPay" data-id="${h.x.id}"><span class="t">${h.x.kind==="discount"?`<span class="chip c-acc">خصم</span> ${esc(h.x.reason||"")}`:`دفعة ${h.x.note?"· "+esc(h.x.note):""}`}</span><span class="end money">${money(h.x.amount)}</span><span class="m">${esc(h.x.date)} · ${METHODS[h.x.method]||""}</span><span></span></button>`).join("")}</div>`:"";
  }catch(e){el.innerHTML=`<p class="sub">سجل الجلسات مش متاح دلوقتي.</p>`}
}
/* account check: rebuilds a patient's balance from the records themselves and says in words what doesn't add up */
let ACK={};
function acctCheck(p,vs,ps){const vis=vs.filter(v=>v.patientId===p.id),pays=ps.filter(x=>x.patientId===p.id&&x.kind!=="payer");
  const disc=pays.filter(x=>x.kind==="discount"),money_=pays.filter(x=>x.kind!=="discount");const packs=p.packs||[];
  const op=num(p.opening);let ch=(op>0?op:0)-disc.reduce((t,x)=>t+num(x.amount),0),pd=(op<0?-op:0);const lines=[];
  for(const k of packs){ch+=num(k.price);pd+=num(k.prePaid)-num(k.xferOut);if(k.refund?.back>0)pd-=num(k.refund.back);lines.push({d:k.date||"",t:`${packTitle(k)}${k.old?" (من قبل السيستم)":""}`,c:num(k.price),p:num(k.prePaid)})}
  for(const v of vis)if(!v.payerId){ch+=num(v.net);pd+=num(v.paid);if(num(v.net)||num(v.paid))lines.push({d:v.date,t:`جلسة ${v.typeName||""}${v.packId?"":" منفردة"}`,c:num(v.net),p:num(v.paid),v})}
  for(const x of money_){pd+=num(x.amount);const k=packs.find(y=>y.id===x.packId);lines.push({d:x.date,t:`دفعة ${METHODS[x.method]||""} ${k?`على ${packTitle(k)}`:x.packId?"على باكدج اتلغى":"على الحساب كله"}`,c:0,p:num(x.amount),x})}
  for(const x of disc)lines.push({d:x.date,t:`خصم${x.reason?` (${x.reason})`:""}`,c:-num(x.amount),p:0});
  lines.sort((a,b)=>(a.d||"").localeCompare(b.d||""));let run=0;for(const l of lines){run+=l.c-l.p;l.run=run}
  const issues=[],packFix={};
  /* each package's paid = paid before the system + payments on it − money handed back */
  for(const k of packs){const want=num(k.prePaid)+money_.filter(x=>x.packId===k.id).reduce((t,x)=>t+num(x.amount),0)-Math.max(0,num(k.refund?.back))-num(k.xferOut);
    if(k.paid!=null&&Math.round(want)>Math.round(num(k.paid))){packFix[k.id]=want; /* only payments that never reached the package; a package settled by hand (no payment doc) is left alone */issues.push(`${packTitle(k)} مكتوب إنه مدفوع فيه ${money(k.paid)}، والدفعات المسجلة عليه ${money(want)}.`)}}
  /* money paid on the whole account while a package still shows owed */
  const loose=money_.filter(x=>!x.packId&&num(x.amount)>0),owing=packs.map(k=>({k,o:num(k.price)-(packFix[k.id]??num(k.paid))})).filter(x=>x.k.paid!=null&&x.o>0);
  /* the package can't owe more than the whole account: the difference is money paid that never reached it */
  const looseFree=Math.max(0,Math.min(loose.reduce((t,x)=>t+num(x.amount),0),owing.reduce((t,x)=>t+x.o,0)-Math.max(0,Math.round(num(p.charged)-num(p.paid)))));
  if(owing.length&&looseFree>0)issues.push(`فيه ${money(looseFree)} اتدفعوا على «الحساب كله» مش على الباكدج، فالباكدج لسه باين عليه فلوس. (${loose.map(x=>`${money(x.amount)} يوم ${dmy(x.date)}`).join("، ")})`);
  /* a discount given on the whole account while a package still shows owed: it belongs on the package */
  let owedLeft=owing.reduce((t,x)=>t+x.o,0)-looseFree;const discMove=[];
  for(const x of disc.filter(x=>!x.packId).sort((a,b)=>(a.date||"").localeCompare(b.date||"")))if(owing.length&&num(x.amount)>0&&num(x.amount)<=owedLeft+0.5){discMove.push(x);owedLeft-=num(x.amount)}
  if(discMove.length)issues.push(`فيه خصم ${money(discMove.reduce((t,x)=>t+num(x.amount),0))} اتسجل على «الحساب كله» مش على الباكدج، فالحساب خالص والباكدج لسه باين عليه فلوس. (${discMove.map(x=>`${money(x.amount)} يوم ${dmy(x.date)}${x.reason?` · ${x.reason}`:""}`).join("، ")})`);
  /* a single session with a price while a package had sessions left */
  const susp=vis.filter(v=>!v.packId&&!v.payerId&&num(v.net)>0&&!isExamVisit(v)&&packs.some(k=>(k.date||"")<=v.date&&(k.sessions-(k.used||0))>0&&(!k.typeId||!v.typeId||k.typeId===v.typeId)));
  for(const v of susp)issues.push(`جلسة يوم ${dmy(v.date)} اتسجلت «منفردة» بسعر ${money(v.net)}${v.paid?` ودفع ${money(v.paid)}`:""}، مع إن عنده باكدج لسه فيه جلسات. لو كانت من الباكدج يبقى سعرها اتحسب عليه زيادة.`);
  const sc=Math.round(num(p.charged)),sp=Math.round(num(p.paid)),gap=Math.round((sc-sp)-(ch-pd));
  if(gap){run+=gap;lines.push({d:"",t:"تسويات اتعملت بإيد (من غير دفعة متسجلة)",c:gap,p:0,run})} /* the statement always ends at the real balance */
  const bal=x=>x>0?`عليه ${money(x)}`:x<0?`ليه ${money(-x)}`:"خالص";
  if(gap&&S.role==="owner")issues.push(`الحساب متخزن «${bal(sc-sp)}»، والجلسات والدفعات المسجلة بتقول «${bal(Math.round(ch-pd))}». الفرق ${money(Math.abs(gap))}${gap<0?": غالباً دفعة اتمسحت أو حاجة اتعدّلت بإيد":""}.`);
  return{issues,lines,ch:Math.round(ch),pd:Math.round(pd),gap,packFix,looseFree,owing,loose,susp,discMove,stored:{sc,sp}}}
function acctHtml(id,A){const L=A.lines;
  const box=A.issues.length&&isAdmin()?`<div class="note" style="border-color:var(--bad)"><b>⚠️ في حاجة مش مظبوطة في الحساب:</b><ul style="margin:6px 0;padding-inline-start:18px">${A.issues.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>
    <div class="bar">${A.looseFree>0&&A.owing.length?`<button class="btn sm teal" data-act="acctLink" data-id="${id}">اربط الدفعات بالباكدج</button>`:""}${A.susp.map(v=>`<button class="btn sm" data-act="editVisit" data-id="${v.id}">افتح جلسة ${esc(dmy(v.date))}</button>`).join("")}${Object.keys(A.packFix).length?`<button class="btn sm teal" data-act="acctFix" data-id="${id}">صلّح المدفوع في الباكدج</button>`:""}${A.discMove?.length?`<button class="btn sm teal" data-act="acctDisc" data-id="${id}">حط الخصم على الباكدج</button>`:""}${A.gap&&S.role==="owner"?`<button class="btn sm" data-act="acctSync" data-id="${id}"عليه "+money(A.ch-A.pd):A.ch-A.pd<0?"ليه "+money(A.pd-A.ch):"خالص"}». متأكد؟">خلّي الحساب زي الحركات</button>`:""}</div></div>`:"";
  return `${box}${S.role==="owner"?`<div id="pt_deleted"></div>`:""}<details id="pt_ledger" ${A.issues.length?"open":""}><summary style="cursor:pointer;font-weight:700;padding:6px 0">كشف حساب (كل الحركات)</summary><div id="pt_ledgerBody"></div></details>`}
function ledgerHtml(A){const L=A.lines;return `<div class="list">${L.map(l=>`<div class="row" style="cursor:default"><span class="t">${esc(l.t)}</span><span class="end money" style="color:${l.run>0?"var(--bad)":"var(--ok)"}">${l.run>0?"عليه ":l.run<0?"ليه ":""}${money(Math.abs(l.run))}</span><span class="m">${esc(dmy(l.d)||"—")}${l.c>0?` · عليه +${money(l.c)}`:l.c<0?` · نزل ${money(-l.c)}`:""}${l.p?` · دفع ${money(l.p)}`:""}</span><span></span></div>`).join("")||`<p class="sub">مفيش حركات.</p>`}</div>`}
async function acctLink(pid){const A=ACK[pid];if(!A)return;const p=S.patients[pid];const b=S.db.batch(),acc={};let free=A.looseFree;const owing=A.owing.map(x=>({...x}));
  for(const x of [...A.loose].sort((a,c)=>(c.date||"").localeCompare(a.date||""))){if(free<=0)break;const o=owing.find(y=>y.o>0);if(!o)break;const amt=Math.min(num(x.amount),free,o.o);if(amt<=0)continue;
    if(amt===num(x.amount)){b.update(S.db.doc("payments/"+x.id),{packId:o.k.id,note:(x.note?x.note+" · ":"")+"على "+packTitle(o.k)})}
    else{b.update(S.db.doc("payments/"+x.id),{amount:num(x.amount)-amt});b.set(S.db.collection("payments").doc(),{patientId:pid,patientName:p.name,amount:amt,method:x.method,date:x.date,packId:o.k.id,note:"على "+packTitle(o.k),createdAt:Date.now(),by:S.mySid})}
    pp(acc,pid,{payPack:o.k.id,payAmt:amt});o.o-=amt;free-=amt}
  flushPatients(b,acc);await b.commit();audit("money","ربط دفعات بالباكدج",{target:p.name,info:money(A.looseFree-free)});toast("اتربطت");reopenPatient(pid)}
/* owner repair tools: set the stored balance to what the records say, and bring back a payment that was deleted by mistake */
async function acctSync(pid){const A=ACK[pid],p=S.patients[pid];if(!A||!p)return;
  await S.db.doc("patients/"+pid).update({charged:A.ch,paid:A.pd});
  audit("money","صلّح الحساب على الحركات",{target:p.name,before:`مطلوب ${money(A.stored.sc)} · مدفوع ${money(A.stored.sp)}`,after:`مطلوب ${money(A.ch)} · مدفوع ${money(A.pd)}`});toast("الحساب اتظبط");reopenPatient(pid)}
let DELPAY={};
async function loadDeletedPays(pid){const el=document.getElementById("pt_deleted"),p=S.patients[pid];if(!el||!p||S.role!=="owner")return;
  try{const q=await S.db.collection("audit").where("target","==",p.name).get();const mine=Object.values({...S.payments,...S.old.payments}).filter(x=>x.patientId===pid),pays=new Set(mine.map(x=>x.date+"|"+Math.round(num(x.amount)))),back=new Set(mine.map(x=>x.restoredFrom).filter(Boolean));
    const L=q.docs.map(d=>({id:d.id,...d.data()})).filter(x=>x.del&&x.act==="مسح دفعة"&&!back.has(x.id)).map(x=>{const m=(x.info||"").match(/([\d,٬]+)/),amt=m?Math.round(num(m[1].replace(/[,٬]/g,""))):0,meth=Object.keys(METHODS).find(k=>(x.info||"").includes(METHODS[k]))||"cash";return{...x,amt,meth}})
      .filter(x=>x.amt>0&&!pays.has(x.date+"|"+x.amt)).sort((a,b)=>(b.t||0)-(a.t||0));
    DELPAY={};L.forEach(x=>DELPAY[x.id]={...x,pid});
    el.innerHTML=L.length?`<div class="note"><b>دفعات اتمسحت من الحساب ده</b>${L.map(x=>`<div class="bar" style="margin-top:6px"><span class="grow">${money(x.amt)} ${esc(METHODS[x.meth]||"")} · يوم ${esc(dmy(x.date))} · مسحها ${esc(x.whoName||"")} ${x.t?esc(new Date(x.t).toLocaleDateString("en-GB")):""}</span><button class="btn sm teal" data-act="restorePay" data-id="${x.id}">رجّعها</button></div>`).join("")}</div>`:""}
  catch(e){console.warn(e)}}
function sheetRestorePay(aid){const x=DELPAY[aid];if(!x)return;const p=S.patients[x.pid],A=ACK[x.pid];if(!p)return;
  const owing=(p.packs||[]).filter(k=>num(k.price)-num(k.paid)>=x.amt-0.5),def=owing[owing.length-1]?.id||"";
  const inStored=A&&Math.round(-A.gap)===x.amt;
  openSheet("رجّع دفعة اتمسحت",`<div class="note">${money(x.amt)} ${esc(METHODS[x.meth])} · يوم ${esc(dmy(x.date))} · ${esc(p.name)}</div>
  <label class="f">على<select id="rp_pack"><option value="">الحساب كله</option>${(p.packs||[]).map(k=>`<option value="${k.id}" ${k.id===def?"selected":""}>${esc(packTitle(k))} · دفع ${money(k.paid||0)} من ${money(k.price||0)}</option>`).join("")}</select></label>
  <div class="grid2"><label class="f">الطريقة<select id="rp_meth">${Object.entries(METHODS).map(([k,l])=>`<option value="${k}" ${k===x.meth?"selected":""}>${l}</option>`).join("")}</select></label><label class="f">التاريخ<input type="date" id="rp_date" value="${esc(x.date||today())}"></label></div>
  <div class="seg"><label><input type="checkbox" id="rp_in" ${inStored?"checked":""}> الحساب كان لسه حاسبها مدفوعة (ما تزودش «دفع» الإجمالي)</label></div>
  ${inStored?`<p class="sub" style="margin:0">الفرق اللي في الحساب هو نفس مبلغ الدفعة دي بالظبط، فاتعلّم عليها لوحده.</p>`:""}
  <div class="err" id="formErr"></div><button class="btn primary" data-act="restorePaySave" data-id="${aid}">رجّعها</button>`)}
async function restorePay(aid){const x=DELPAY[aid];if(!x)return;const p=S.patients[x.pid];if(!p)return;const pk=val("rp_pack"),meth=val("rp_meth"),date=val("rp_date")||x.date,inS=document.getElementById("rp_in").checked;
  const k=(p.packs||[]).find(y=>y.id===pk),b=S.db.batch(),ref=S.db.collection("payments").doc();
  b.set(ref,{patientId:x.pid,patientName:p.name,amount:x.amt,method:meth,date,...(k?{packId:k.id,note:packTitle(k)}:{note:"رجعت بعد ما اتمسحت"}),createdAt:Date.now(),by:S.mySid,restoredFrom:aid});
  const u={};if(!inS)u.paid=inc(x.amt);if(k)u.packs=p.packs.map(y=>y.id===k.id?{...y,paid:num(y.paid)+x.amt}:y);if(Object.keys(u).length)b.update(S.db.doc("patients/"+x.pid),u);
  await b.commit();
  audit("money","رجّع دفعة اتمسحت",{target:p.name,date,info:`${money(x.amt)} ${METHODS[meth]}${k?` · على ${packTitle(k)}`:""}${inS?" · من غير ما يزود الإجمالي":""}`});closeSheet();toast("الدفعة رجعت");reopenPatient(x.pid)}
/* move a discount from the whole account onto the package that still shows owed (the account total doesn't change) */
async function acctDisc(pid){const A=ACK[pid];if(!A?.discMove?.length)return;const p=S.patients[pid];let packs=[...(p.packs||[])];const b=S.db.batch(),info=[];
  for(const x of A.discMove){const o=A.owing.map(y=>({k:packs.find(z=>z.id===y.k.id),o:num(packs.find(z=>z.id===y.k.id).price)-num(packs.find(z=>z.id===y.k.id).paid)})).find(y=>y.o>=num(x.amount)-0.5);if(!o)continue;
    const d=num(x.amount);packs=packs.map(k=>k.id===o.k.id?{...k,price:num(k.price)-d,discount:num(k.discount)+d,discHist:[...(k.discHist||[]),{amount:d,reason:x.reason||x.note||"",date:x.date,by:x.by||S.mySid,at:Date.now(),moved:true}]}:k);
    b.delete(S.db.doc("payments/"+x.id));info.push(`${money(d)} (${x.reason||""}) ← ${packTitle(o.k)}`)}
  if(!info.length)return toast("مفيش باكدج يشيل الخصم");b.update(S.db.doc("patients/"+pid),{packs});await b.commit();
  audit("money","نقل خصم من الحساب للباكدج",{target:p.name,info:info.join(" · ")});toast("الخصم اتنقل على الباكدج");reopenPatient(pid)}
async function acctFix(pid){const A=ACK[pid];if(!A)return;const p=S.patients[pid];
  const packs=(p.packs||[]).map(k=>A.packFix[k.id]!=null?{...k,paid:A.packFix[k.id]}:k);
  await S.db.doc("patients/"+pid).update({packs});audit("money","صلّح المدفوع في باكدج",{target:p.name,info:(p.packs||[]).filter(k=>A.packFix[k.id]!=null).map(k=>`${packTitle(k)}: ${money(k.paid)} ← ${money(A.packFix[k.id])}`).join(" · ")});toast("اتصلّح");reopenPatient(pid)}
/* patients still coming (a session in the last 60 days or a booking from today) whose file says no program; the file learns it when a session is confirmed or the program is saved here */
/* patients who came at least once (a session or an exam they walked out of), not someone only booked: his program is written at the exam */
function cameSet(from){const s=new Set(),t=today();for(const v of Object.values(S.visits)){if(!v.patientId||(v.date||"")>t||(from&&(v.date||"")<from)||isCup(v))continue;const ap=S.appts[v.apptId||v.id];if(ap&&!cameAppt(ap)&&!["done"].includes(ap.status))continue;s.add(v.patientId)}
  for(const a of Object.values(S.appts))if(a.patientId&&(a.date||"")<=t&&(!from||(a.date||"")>=from)&&cameAppt(a)&&!isCup(a))s.add(a.patientId);return s}
function noProgList(){const act=cameSet(addDays(today(),-60));
  return [...act].map(id=>S.patients[id]).filter(p=>p&&!p.prog&&!p.archived).sort((a,b)=>(a.name||"").localeCompare(b.name||"","ar"))}
function dayNoProg(appts){if(!isAdmin()||S.ui.date<PROG_FROM)return "";const cs=cameSet();const L=[...new Set(appts.filter(a=>a.patientId&&!isCup(a)&&!["cancelled","noshow"].includes(a.status)&&(cs.has(a.patientId))&&S.patients[a.patientId]&&!S.patients[a.patientId].prog).map(a=>a.patientId))];if(!L.length)return "";
  return `<button class="note tap" data-act="noProgList" style="display:block;width:100%;text-align:start;cursor:pointer;font:inherit;color:inherit;border:2px solid var(--bad)"><b>${L.length}</b> من عيانين اليوم ملهمش برنامج: ${esc(L.slice(0,4).map(id=>S.patients[id].name).join("، "))}. جلساتهم مش هتتقفل غير لما البرنامج يتكتب. <b>›</b></button>`}
async function examPdf(pid,btn){const p=S.patients[pid];if(!p)return;await trkLoad([pid]);const e={...(TRKC[pid]?.exam||{}),...Object.fromEntries(["complaint","history","findings","diagnosis","notes","partsN","bodyOther","examDate","examDoctor"].filter(k=>p[k]).map(k=>[k,p[k]]))};if(p.bodyParts?.length)e.bodyParts=p.bodyParts;
  const doc=e.examDoctor||e.by,info=[["الاسم",p.name],["السن",p.age],["تاريخ الكشف",e.examDate||e.date?dmy(e.examDate||e.date):""],["الدكتور",doc?staffName(doc):e.byName||""]].filter(x=>String(x[1]||"").trim());
  const rows=[["الشكوى",e.complaint],["التاريخ المرضي",e.history],["الفحص",e.findings],["التشخيص",e.diagnosis],["الأعضاء",bpNames(e)],["يتحسب",partsWord(e.partsN)],["ملاحظات",e.notes]].filter(x=>String(x[1]||"").trim());
  if(!rows.length)return toast("ورقة الكشف فاضية لسه");
  PRINTSPEC={title:"ورقة الكشف",file:`ورقة الكشف - ${p.name}`,foot:"",secs:[{title:"",w:[1.2,3],head:null,rows:info},{title:"",w:[1.2,3],head:null,rows}]};savePdf(btn)}
/* the doctors' requests to close a program, answered by the owner */
function closeReqs(){const out=[];for(const d of Object.values(S.closePlans||{}))for(const x of pgList(d))if(x.closeReq&&x.status!=="closed")out.push({pid:d.id||d.pid,name:d.name||S.patients[d.pid]?.name||"",pg:x.id,title:x.title,req:x.closeReq});return out}
function sheetCloseReqs(){const L=closeReqs();openSheet(`طلبات قفل برنامج (${L.length})`,L.length?`<div class="list">${L.map(x=>`<div class="row stack" style="cursor:default"><span class="t">${esc(x.name)} · «${esc(x.title)}»</span>
  <span class="m">${esc(x.req.name||"")}${x.req.note?`: ${esc(x.req.note)}`:""}</span><span class="end bar"><button class="btn sm primary" data-act="closeAns" data-id="${x.pid}" data-pg="${x.pg}" data-v="close">وافق (خلص)</button><button class="btn sm" data-act="closeAns" data-id="${x.pid}" data-pg="${x.pg}" data-v="keep">ارفض</button><button class="btn sm" data-act="plan" data-id="${x.pid}" data-name="${esc(x.name)}">البرنامج</button></span></div>`).join("")}</div>`:`<div class="empty"><b>مفيش طلبات ✓</b></div>`)}
async function closeAns(pid,pg,how){const d=S.closePlans?.[pid];if(!d)return;await pgSetClose(pid,d,pg,how);toast(how==="close"?"البرنامج اتقفل":"اترفض القفل");setTimeout(sheetCloseReqs,400)}
function sheetNoProg(){const L=noProgList();
  openSheet(`عيانين ملهمش برنامج (${L.length})`,`<p class="sub" style="margin:0">دول عيانين جم فعلاً (كشف أو جلسة) في آخر 60 يوم ولسه مالهمش برنامج. اللي حاجز بس ولسه ما جاش مش هنا: برنامجه بيتكتب في الكشف. دوس على العيان واكتبله البرنامج، أو خلي دكتوره يكتبه.</p>
  ${L.length?`<div class="list">${L.map(p=>{const n=Object.values(S.appts).filter(a=>a.patientId===p.id&&a.date>=today()&&!["cancelled","noshow"].includes(a.status)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))[0];
    return `<button class="row" data-act="plan" data-id="${p.id}" data-name="${esc(p.name)}"><span class="t">${esc(p.name)}</span><span class="end">${n?`<span class="chip c-warn">جاي ${esc(n.date===today()?"النهارده":dayShort(n.date))}</span>`:""}</span></button>`}).join("")}</div>`:`<div class="empty"><b>كل العيانين ليهم برنامج ✓</b></div>`}`)}
/* once per device: the files learn who already has a program (one read per program, one time) */
async function progScan(){if(S.role!=="owner"||localStorage.getItem("progScan1"))return;if(Object.keys(S.patients||{}).length<3)return setTimeout(progScan,15000);try{const s=await S.db.collection("plans").get();const ids=s.docs.filter(d=>progOn(d.data())&&S.patients[d.id]&&!S.patients[d.id].prog).map(d=>d.id);
  for(let i=0;i<ids.length;i+=400){const b=S.db.batch();ids.slice(i,i+400).forEach(id=>b.update(S.db.doc("patients/"+id),{prog:true}));await b.commit()}localStorage.setItem("progScan1","1")}catch(e){console.warn("progScan",e)}}
/* quick check over all files from the balances alone (no extra reads): a package shows more owed than the whole account */
const acctSig=p=>[Math.round(num(p.charged)),Math.round(num(p.paid)),...(p.packs||[]).map(k=>`${k.id}:${Math.round(num(k.price))}:${Math.round(num(k.paid))}`)].join("|");
function acctSuspects(){return Object.values(S.patients).filter(p=>{if(p.acctOk&&p.acctOk===acctSig(p))return false;const due=Math.round(num(p.charged)-num(p.paid));const po=(p.packs||[]).reduce((t,k)=>t+(k.paid!=null?Math.max(0,num(k.price)-num(k.paid)):0),0);return po>Math.max(0,due)+1})}
function acctPanel(){if(!isAdmin())return "";const L=acctSuspects();if(!L.length)return "";
  return `<div class="panel" style="border-color:var(--warn)"><h2>حسابات محتاجة مراجعة</h2><p class="sub" style="margin:0">الباكدج باين عليه فلوس أكتر من اللي على المريض فعلًا، يعني غالبًا دفعة أو خصم اتسجل على «الحساب كله» مش على الباكدج. افتح الملف، وفوق «كشف حساب» هتلاقي مربع أحمر فيه زرار يصلّحها.</p>
  <div class="list">${L.map(p=>`<button class="row" data-act="openPatient" data-id="${p.id}"><span class="t">${esc(p.name)}</span><span class="end">${patBalChip(p.id)}</span></button>`).join("")}</div></div>`}
async function loadPhotos(id){
  const el=document.getElementById("pt_photos");if(!el)return;
  try{const s=await getFast(S.db.collection("photos").where("patientId","==",id),2500);
    const docs=s.docs.map(d=>({id:d.id,...d.data()})).filter(x=>/^data:image\/(jpeg|png|webp);base64,/.test(x.data||"")).sort((a,b)=>(a.at||0)-(b.at||0));
    el.innerHTML=docs.length?docs.map(ph=>`<img src="${ph.data}" alt="ورقة الكشف" data-act="zoom">`).join(""):`<span class="sub">مفيش صور لسه. صوّر الورقة عشان لو ضاعت.</span>`;
  }catch(e){el.innerHTML=`<span class="sub">الصور مش متاحة دلوقتي.</span>`}
}
function loadImg(file){return new Promise((res,rej)=>{const u=URL.createObjectURL(file);const i=new Image();i.onload=()=>{URL.revokeObjectURL(u);res(i)};i.onerror=()=>{URL.revokeObjectURL(u);rej(new Error("img"))};i.src=u})}
async function compressImage(file,limit=850000,startMax=1600){ // keeps photos under Firestore's 1 MB document limit
  const img=await loadImg(file);let max=startMax;
  for(let round=0;round<4;round++){
    const k=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement("canvas");c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);
    const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);
    for(const q of [0.72,0.6,0.5,0.4]){const u=c.toDataURL("image/jpeg",q);if(u.length<limit)return u}
    max=Math.round(max*0.75);
  }
  throw new Error("too big");
}
async function uploadSheet(id,input){
  const file=input.files[0];if(!file)return;setErr("بيجهّز الصورة…");
  try{const data=await compressImage(file);await S.db.collection("photos").doc().set({patientId:id,data,at:Date.now()});setErr("");toast("الصورة اترفعت");loadPhotos(id)}
  catch(e){console.error(e);setErr("الصورة مترفعتش. جرب تصوّرها تاني.")}
  input.value="";
}
async function savePatient(id){
  const keys=["name","phone","phone2","age","gender","source","sourceDetail","examDate","examDoctor","complaint","history","findings","diagnosis","plan","notes"];
  const body={};keys.forEach(k=>body[k]=(val("pt_"+k)||"").trim());if(document.getElementById("pt_partsN"))body.partsN=+val("pt_partsN")||null;if(document.getElementById("pt_broughtBy"))body.broughtBy=val("pt_broughtBy");
  if(document.getElementById("pt_payer"))body.payer=val("pt_payer")||(!id&&payerFor(body.name)?.id)||"";body.phone=nd(body.phone);body.phone2=nd(body.phone2||"");body.age=nd(body.age);
  if(!body.name)return setErr("اكتب اسم المريض");
  const dupP=phoneTaken(body.phone,id)||phoneTaken(body.phone2,id);if(dupP)return setErr(`الرقم ده متسجل لـ ${dupP.name}. افتح ملفه بدل ما يبقى ليه ملفين.`);
  const dupN=!id?sameName(body.name):[];if(dupN.length&&!patWarned){patWarned=true;return setErr(`فيه ملف بنفس الاسم: ${dupN.map(pLabel).join("، ")}. لو هو نفس الشخص اقفل وافتح ملفه، لو شخص تاني دوس حفظ تاني.`)}patWarned=false;const isNew=!id;
  const wasPayer=id?(S.patients[id]?.payer||""):"";
  const b=S.db.batch();
  if(id)b.update(S.db.doc("patients/"+id),body);else{const ref=S.db.collection("patients").doc();b.set(ref,{...body,createdAt:Date.now(),charged:0,paid:0,count:0});id=ref.id}
  if(S.pdir[id]?.name!==body.name)b.set(S.db.doc("pdir/"+id),{name:body.name});
  if(id&&!isNew)for(const a of Object.values(S.appts))if(a.patientId===id&&a.date>=today()&&a.patientName!==body.name)b.update(S.db.doc("appts/"+a.id),{patientName:body.name}); // the doctors' phones read the name from the booking
  await b.commit();toast("اتحفظ الملف");freshNames();
  if(id&&!isNew&&body.payer&&body.payer!==wasPayer){const r=await toPayer(id,body.payer);if(r.n)toast(`اتحفظ · ${r.n} جلسة اتحوّلت على ${payerById(body.payer)?.name||"الجهة"}${r.skip?` · ${r.skip} مدفوعة سبتها`:""}`)}
  if(isNew)reopenPatient(id);else closeSheet(); // back to the list; a brand-new file stays open to add its package or photo
}
/* move a patient's unpaid single sessions to the club (its price, charged to the club's invoice, not to the patient) */
async function toPayer(pid,payerId){const P=payerById(payerId);if(!P)return{n:0,skip:0};
  let vs=[];try{vs=(await S.db.collection("visits").where("patientId","==",pid).get()).docs.map(rowOf)}catch(e){vs=Object.values(S.visits).filter(v=>v.patientId===pid)}
  const C=vs.filter(v=>!v.payerId&&!v.packId&&!isExamVisit(v)),go=C.filter(v=>!num(v.paid)&&!isLocked(v.date)),skip=C.length-go.length;if(!go.length)return{n:0,skip};
  const b=S.db.batch(),acc={};for(const v of go){visitEffect(acc,v,-1);const nv={...v,payerId:P.id,payerName:P.name,price:P.price,discount:0,net:P.price,paid:0};visitEffect(acc,nv,1);
    b.update(S.db.doc("visits/"+v.id),{payerId:P.id,payerName:P.name,price:P.price,discount:0,net:P.price,paid:0})}
  flushPatients(b,acc);await b.commit();audit("money","حوّل جلسات على جهة",{target:S.patients[pid]?.name,info:`${go.length} جلسة على ${P.name} بـ ${money(P.price)}`});return{n:go.length,skip}}
function payerHint(p){if(!p||p.payer||!payers().length)return "";const P=payerFor(p.name)||payers().find(x=>(p.name||"").includes((x.suffix||x.name||"").trim()));if(!P)return "";
  return `<div class="note" style="border-color:var(--warn)">الاسم فيه «${esc(P.suffix||P.name)}» بس الملف مش متسجل على ${esc(P.name)}، فالجلسات بتتحسب عليه هو. <button class="btn sm teal" data-act="payerMove" data-id="${p.id}" data-p="${P.id}">حوّله على ${esc(P.name)} (${money(P.price)} للجلسة)</button></div>`}
async function delPatient(id){
  const ph=await S.db.collection("photos").where("patientId","==",id).get();
  const b=S.db.batch();ph.docs.forEach(d=>b.delete(d.ref));b.delete(S.db.doc("patients/"+id));b.delete(S.db.doc("pdir/"+id));await b.commit();closeSheet();toast("الملف اتمسح");
}
/* ---------- attendance ---------- */
function sheetAtt(sid){
  const d=S.ui.attDate,r=S.att[d+"_"+sid]||{};
  openSheet(`${staffName(sid)} · ${dayLabel(d)}`,`<div class="grid2"><label class="f">حضور<input type="time" id="a_in" value="${r.in||""}"></label><label class="f">انصراف<input type="time" id="a_out" value="${r.out||""}"></label></div>
  <div class="bar"><button class="btn sm" data-act="nowIn">الحضور = دلوقتي</button><button class="btn sm" data-act="nowOut">الانصراف = دلوقتي</button></div>
  <label class="f">لو مشي بدري<select id="a_early"><option value="">${fullDayOf(sid)?"زي قاعدتها: المركز مشّاها":"يتحسب بالساعات اللي اشتغلها"}</option><option value="self" ${r.early==="self"?"selected":""}>مشي بمزاجه: لحد ما مشي</option><option value="clinic" ${r.early==="clinic"?"selected":""}>المركز مشّاه: لحد ميعاده الرسمي (بحد أقصى ${hoursOf(sid,d)} ساعات من ما جه)</option></select></label>
  <label class="f">ملاحظة<input id="a_note" value="${esc(r.note||"")}"></label><div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="saveAtt" data-sid="${sid}">حفظ</button>${r.date?`<button class="btn danger" data-act="delAtt" data-sid="${sid}" data-confirm>مسح اليوم</button>`:""}</div>`);
}
/* ---------- location check for self check-in ---------- */
function distM(a,b){const R=6371000,t=x=>x*Math.PI/180;const dLat=t(b.lat-a.lat),dLng=t(b.lng-a.lng);
  const h=Math.sin(dLat/2)**2+Math.cos(t(a.lat))*Math.cos(t(b.lat))*Math.sin(dLng/2)**2;return Math.round(2*R*Math.asin(Math.sqrt(h)))}
function getPos(){return new Promise((res,rej)=>{if(!navigator.geolocation)return rej({code:"nogeo"});
  navigator.geolocation.getCurrentPosition(p=>res({lat:p.coords.latitude,lng:p.coords.longitude,acc:Math.round(p.coords.accuracy||0)}),e=>rej(e),{enableHighAccuracy:true,timeout:20000,maximumAge:0})})}
function geoError(e){return e?.code===1?"لازم تسمح للتطبيق يعرف مكانك. من إعدادات الموبايل: Privacy ← Location ← Safari (أو Chrome) ← While Using، وبعدين جرّب تاني.":e?.code==="nogeo"?"الموبايل ده مش بيدعم تحديد المكان.":"مقدرناش نحدد مكانك. اتأكد إن الـ Location شغال وجرّب تاني جوه المركز."}
/* owner alerts go through ntfy (free push app); the topic name lives in the staff-only settings, not in the code */
function alertOwner(title,message,priority=4){
  if(S.mySid!=="owner")pushTo(["owner"],title,message,"","alert");
  const topic=S.notify?.topic;if(!topic||S.notify.on===false)return;
  fetch("https://ntfy.sh/",{method:"POST",body:JSON.stringify({topic,title,message,priority,tags:["warning"]})}).catch(()=>{});
}
/* patient flow alerts: arrived / went in / came out / still waiting */
function ptCfg(){const p=S.notify?.pt||{};return{arrive:p.arrive!==false,start:p.start!==false,done:p.done!==false,wait:p.wait??10}}
function nowMin(){const d=new Date();return d.getHours()*60+d.getMinutes()}
function waitMin(a){if(a.status!=="arrived"||a.date!==today())return null;const x=mins(a.arrived);return x==null?null:Math.max(0,nowMin()-x)}
function waitChip(a){const w=waitMin(a);return w==null?"":`<span class="chip ${w>=(ptCfg().wait||10)?"c-bad":"c-warn"}">مستني من ${hm(w)}</span>`}
function ptAlert(kind,a,extra){ // sent from the phone that recorded it, straight to the owner's ntfy
  const c=ptCfg();if(!a||a.date!==today())return;if(kind!=="wait"&&!c[kind])return; // "wait" is governed by its minutes (0 = off)
  const who=`${a.patientName}${a.kind==="exam"?" (كشف)":""}`,doc=apptDocs(a).map(staffName).filter(x=>x!=="—").join(" و");
  const t={arrive:"وصل",start:"دخل",done:"خرج",wait:"مستني"}[kind];
  const msg={arrive:`${who} · ميعاده ${hour12(a.time)}${extra?.late>5?` · اتأخر ${hm(extra.late)}`:""}${doc?` · مع ${doc}`:""}`,
    start:`${who}${doc?` مع ${doc}`:""}${extra?.waited!=null?` · استنى ${hm(extra.waited)}`:""}`,
    done:`${who}${extra?.dur!=null?` · الجلسة ${hm(extra.dur)}`:""}${doc?` · ${doc}`:""}`,
    wait:`${who} مستني بقاله ${hm(extra?.w||0)} ولسه مدخلش${doc?` (مع ${doc})`:""}`}[kind];
  alertOwner(`${t}: ${a.patientName}`,msg,kind==="wait"?4:3);
}
function ptChanged(a,status,times={}){ // compare old → new status and send what happened
  if(!a||a.status===status)return;const nm=nowMin();
  if(status==="arrived"){ptAlert("arrive",a,{late:(mins(times.arrived)??nm)-(mins(a.time)??nm)});flowPush("arrive",a,{late:(mins(times.arrived)??nm)-(mins(a.time)??nm)})}
  else if(status==="started"){const ar=mins(a.arrived),st=mins(times.start)??nm,x={waited:ar!=null?Math.max(0,st-ar):null};ptAlert("start",a,x);flowPush("start",a,x)}
  else if(status==="done"){const sa=mins(a.start),en=mins(times.end)??nm,x={dur:sa!=null?Math.max(0,en-sa):null};if(S.role==="doctor"&&a.date===today()){const rs=recSid();if(rs)pushTo([rs],`خلص: ${a.patientName}`,`مع ${meName()} · ${patBalTxt(a.patientId)}`,"#tab=sessions","done-"+a.id)}ptAlert("done",a,x);flowPush("done",a,x)}
}
function watchWaiting(){ // reception / owner phones check every minute who has been waiting too long
  if(!isAdmin())return;const lim=ptCfg().wait;if(!lim)return;
  for(const a of Object.values(S.appts)){const w=waitMin(a);if(w==null||w<lim)continue;const lvl=Math.floor(w/lim);
    if(lvl>(a.waitLevel||0)){a.waitLevel=lvl;S.db.doc("appts/"+a.id).update({waitLevel:lvl}).catch(()=>{});ptAlert("wait",a,{w});flowPush("wait",a,{w})}}
}
setInterval(()=>{watchWaiting();if(["sessions","myappts","appts"].includes(S.tab))sched()},60000);
async function checkPlace(kind){ // returns location info, or throws a readable message when outside the clinic
  const g=S.geo;if(!g||!g.lat||g.required===false)return null;
  const what=kind==="in"?"حضور":"انصراف",who=staffName(S.mySid),at=nowHM();
  let p;try{p=await getPos()}catch(e){
    if(e?.code===1)alertOwner(`${who}: رفض يدّي مكانه`,`${who} حاول يسجل ${what} الساعة ${at} ورفض يسمح للتطبيق يعرف مكانه.`);
    throw new Error(geoError(e))}
  const d=distM(g,p),radius=g.radius||150;
  if(d-Math.min(p.acc,100)>radius){
    alertOwner(`${who}: ${what} من بعيد`,`${who} حاول يسجل ${what} الساعة ${at} وهو على بعد ${d>=1000?(d/1000).toFixed(1)+" كم":d+" متر"} من المركز. الحضور ماتسجلش.`);
    throw new Error(`انت بعيد عن المركز حوالي ${d} متر. الحضور والانصراف بيتسجلوا من جوه المركز بس.`)}
  return{d,acc:p.acc};
}
/* leaving before the day's hours are done: the doctor says why. «بمزاجي» = the real hours; «المركز مشّاني» = a full day (if he came by 3:00), and the owner is told */
function selfOutAsk(){const d=today(),r=S.att[d+"_"+S.mySid],base=hoursOf(S.mySid,d)*60;if(!r)return selfAtt("out");const a=effIn(r),now=mins(nowHM());
  if(a==null||now==null||now-a>=base)return selfAtt("out");const w=now-a;
  const tmp={...r,out:nowHM()},left=(d>=EARLY_FROM)?casesLeft(tmp):0,e=officialEnd(tmp),till=e==null?now:Math.min(a+base,e);
  openSheet("هتمشي بدري؟",`<p style="margin:0 0 10px">اشتغلت <b>${hm(w)}</b> من ${hm(base)} النهارده.</p>
  <div style="display:grid;gap:8px"><button class="btn grow" data-act="selfOutAs" data-id="self" style="justify-content:flex-start;text-align:start"><b>ماشي بمزاجي</b>&nbsp;· يتحسب لحد دلوقتي (${hm(w)})</button>
  <button class="btn teal grow" data-act="selfOutAs" data-id="clinic" style="justify-content:flex-start;text-align:start"><b>المركز مشّاني</b>&nbsp;· يتحسب لحد ${tShow(fmtMin(till))} (${hm(till-a)})</button></div>
  ${left?`<p class="note" style="margin:8px 0 0">لسه عندك <b>${left}</b> ${S.staff[S.mySid]?.role==="secretary"?"حالة في المركز":"حالة"} بعد دلوقتي، فـ«المركز مشّاني» هتستنى تأكيد د. محي. لحد ما يأكد بتتحسب لحد دلوقتي.</p>`:""}
  <p class="sub" style="margin:8px 0 0">في الحالتين د. محي بيوصله إنك مشيت.</p><p class="err" id="geoMsg" style="margin:6px 0 0"></p>`)}
async function selfAtt(kind,early){
  const sid=S.mySid,d=today(),ref=S.db.doc(`att/${d}_${sid}`);const TS=firebase.firestore.FieldValue.serverTimestamp();
  const msg=document.getElementById("geoMsg");if(msg){msg.textContent="بيحدد مكانك…";msg.style.color=""}
  let loc;try{loc=await checkPlace(kind)}catch(e){if(msg){msg.textContent=e.message;msg.style.color="var(--bad)"}return}
  if(msg)msg.textContent="";
  const base=kind==="in"?{date:d,staffId:sid,inAt:TS,in:"",out:"",note:"",by:sid}:{out:nowHM(),outAt:TS,...(early?{early}:{})};
  const extra=loc?(kind==="in"?{inLoc:loc}:{outLoc:loc}):{};
  const write=o=>kind==="in"?ref.set(o):ref.update(o);
  try{await write({...base,...extra})}
  catch(e){if(e?.code!=="permission-denied")throw e; // older security rules don't know the distance / early-leave fields yet
    const b2={...base};delete b2.early;try{await write(loc?{...b2,...extra}:b2)}catch(e2){if(e2?.code==="permission-denied"&&loc)await write(b2);else throw e2}}
  if(kind==="in"){const st=shiftStart(sid,d),now=mins(nowHM());if(st!=null&&now!=null&&st-now>=15&&d>=EARLY_FROM)alertOwner(`${meName()} جه بدري`,`الساعة ${tShow(nowHM())} وميعاده ${tShow(fmtMin(st))} ومعندوش حالة قبلها. لو انت اللي قلتله ييجي بدري أكّد من الحضور، غير كده بيتحسب من ${tShow(fmtMin(st))}.`,3)}
  if(early){const r=S.att[d+"_"+sid],left=r?casesLeft({...r,out:nowHM(),outAt:null}):0;
    alertOwner(`${meName()} مشي بدري ${early==="clinic"?"وقال المركز مشّاه":"بمزاجه"}`,`النهارده الساعة ${tShow(nowHM())}.${left?` كان لسه عنده ${left} حالة بعدها${early==="clinic"?"، ومستني تأكيدك من الحضور":""}.`:" مكانش باقيله حالات."}`)}
  if(kind==="out"&&early)closeSheet();
  toast(kind==="in"?"اتسجل حضورك":early?"اتسجل انصرافك، ود. محي هيعرف":"اتسجل انصرافك");
}
/* ---------- expenses ---------- */
function sheetExp(id){
  const x=id?S.expenses[id]:{date:today()};if(!x)return;
  openSheet(id?"تعديل مصروف":"مصروف جديد",`<div class="grid2"><label class="f">البند<select id="x_cat">${EXP_CATS.map(c=>`<option ${c===x.category?"selected":""}>${c}</option>`).join("")}</select></label><label class="f">المبلغ<input id="x_amt" inputmode="decimal" value="${x.amount??""}"></label><label class="f">التاريخ<input type="date" id="x_date" value="${x.date}"></label></div>
  <label class="f">ملاحظة<input id="x_note" value="${esc(x.note||"")}"></label>
  <label class="seg" style="width:max-content"><span><input type="checkbox" id="x_drawer" ${x.notDrawer?"":"checked"} style="width:auto"> اتدفع من درج العيادة</span></label><div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="saveExp" data-id="${id||""}">حفظ</button>${id?`<button class="btn danger" data-act="delExp" data-id="${id}" data-confirm>حذف</button>`:""}</div>`);
}
function sheetPackType(id){
  const t=id?(S.packTypes||[]).find(x=>x.id===id):{};
  openSheet(id?"تعديل باكدج":"باكدج جديد",`<label class="f">نوع الجلسة<select id="pk_type">${typeOptions(t?.typeId)}</select></label>
  <label class="f">الاسم<input id="pk_name" value="${esc(t?.name||"")}" placeholder="مثلاً علاج طبيعي 10 جلسات"></label>
  <div class="grid2"><label class="f">عدد الجلسات<input id="pk_sessions" inputmode="numeric" value="${t?.sessions??""}"></label><label class="f">السعر<input id="pk_price" inputmode="decimal" value="${t?.price??""}"></label></div>
  <p class="sub" style="margin:0">تغيير السعر هنا بيأثر على الباكدجات الجديدة بس، مش على اللي اتباعت قبل كده.</p>
  <div class="err" id="formErr"></div><div class="bar"><button class="btn primary grow" data-act="savePackType" data-id="${id||""}">حفظ</button>${id?`<button class="btn danger" data-act="delPackType" data-id="${id}" data-confirm>حذف</button>`:""}</div>`);
}
async function savePackType(id){
  const name=val("pk_name").trim(),sessions=Math.round(num(val("pk_sessions"))),price=num(val("pk_price")),typeId=val("pk_type");
  if(!typeId)return setErr("اختار نوع الجلسة اللي الباكدج ده تبعه");if(!name)return setErr("اكتب اسم الباكدج");if(sessions<1)return setErr("اكتب عدد الجلسات");if(!price)return setErr("اكتب السعر");
  const list=id?(S.packTypes||[]).map(x=>x.id===id?{...x,name,sessions,price,typeId}:x):[...(S.packTypes||[]),{id:"k"+Date.now().toString(36),name,sessions,price,typeId}];
  const was=id?(S.packTypes||[]).find(x=>x.id===id):null;await S.db.doc("cfg/prices").set({packs:list},{merge:true});
  audit("settings",id?"عدّل باكدج":"باكدج جديد",{target:name,before:was?`${was.sessions} جلسة بـ ${money(was.price)}`:"",after:`${sessions} جلسة بـ ${money(price)}`});closeSheet();toast("اتحفظ");
}
/* ---------- staff & accounts ---------- */
let secApp=null;
async function secAuth(){if(!secApp){secApp=firebase.initializeApp(CFG,"secondary");await secApp.auth().setPersistence(firebase.auth.Auth.Persistence.NONE)}return secApp.auth()}
function sheetStaff(id){
  const s=id?S.staff[id]:{role:"doctor"};const owner=S.role==="owner";
  openSheet(id?"تعديل":"إضافة للفريق",`<label class="f">الاسم<input id="s_name" value="${esc(s.name||"")}"></label>
  ${owner?`<div class="seg"><label><input type="radio" name="s_role" value="doctor" ${s.role!=="secretary"?"checked":""}> دكتور</label><label><input type="radio" name="s_role" value="secretary" ${s.role==="secretary"?"checked":""}> استقبال / سكرتارية</label></div>`:""}
  ${id?"":`<label class="f">اسم المستخدم (بالإنجليزي، للدخول)<input id="s_user" autocapitalize="none" spellcheck="false" placeholder="مثلاً ahmed"></label>`}
  ${owner?`<div class="seg"><label><input type="checkbox" id="s_me" ${s.me?"checked":""}> ده حسابي أنا كدكتور: من غير مرتب ولا حضور</label></div>`:""}
  ${owner&&id&&s.role!=="secretary"&&!s.me?(s.uid&&S.users[s.uid]?(u=>`<div class="note" style="display:grid;gap:6px"><b>الصلاحيات</b><span class="sub">شغله هو بس (جلساته وعيانه وكومنتاته) مفتوح دايماً. الفلوس والمرتبات ليك انت بس.</span>${PERMS.map(([k,l,d])=>`<label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="s_p_${k}" style="width:auto;margin-top:5px" ${u.perms?.[k]||(u.seeAll&&(k==="appts"||k==="edits"))?"checked":""}><span><b>${l}</b><br><span class="sub">${d}</span></span></label>`).join("")}</div>`)(S.users[s.uid]):`<p class="sub" style="margin:0">الصلاحيات بتتفتح بعد ما يتعمله حساب دخول.</p>`):""}
  ${id&&owner&&s.me?`<div class="note" style="display:grid;gap:8px"><b>انقل الجلسات المتسجلة باسم «د. محي (صاحب المركز)» للحساب ده</b>
    <div class="grid2"><label class="f">من يوم<input type="date" id="mv_from" value="${today()}"></label><label class="f">لحد يوم<input type="date" id="mv_to" value="${today()}"></label></div>
    <button class="btn" data-act="moveOwner" data-id="${id}" data-confirm>انقل</button></div>`:""}
  ${id?`<div class="seg"><label><input type="radio" name="s_act" value="1" ${s.active!==false?"checked":""}> شغال</label><label><input type="radio" name="s_act" value="0" ${s.active===false?"checked":""}> متوقف (مايقدرش يدخل)</label></div>
  <p class="sub" style="margin:0">لو حد ساب الشغل خليه «متوقف»: مش هيقدر يدخل، ومش هيظهر في اختيار الدكاترة، بس جلساته وحضوره ومرتب آخر شهر بيفضلوا محفوظين.</p>`:""}
  <div class="err" id="formErr"></div><div class="bar"><button class="btn primary grow" data-act="saveStaff" data-id="${id||""}">حفظ</button>${id&&owner?`<button class="btn danger" data-act="delStaff" data-id="${id}" data-confirm>حذف</button>`:""}</div>
  ${id&&owner&&staffHasHistory(id)?`<p class="sub" style="margin:0">ليه شغل متسجل: لو اتحذف هيختفي من الفريق والاختيارات وحساب دخوله هيتقفل، بس جلساته وحضوره اللي فاتوا بيفضلوا في الحسابات باسمه.</p>`:""}`);
}
async function moveOwner(sid){ // sessions recorded under the owner → his doctor account (bookings, finished sessions, doctor entries)
  const from=val("mv_from"),to=val("mv_to");if(!from||!to||from>to)return setErr("اختار الأيام صح");
  [from.slice(0,7),to.slice(0,7)].forEach(m=>ensureMonth(m));
  const sw=x=>x==="owner"?sid:x,ops=[];
  for(const a of Object.values(S.appts))if(a.date>=from&&a.date<=to&&[...apptDocs(a),a.startBy,a.endBy,a.credit?.a,a.credit?.b].includes("owner")){
    const u={doctorSid:sw(a.doctorSid),doctors:apptDocs(a).map(sw)};if(a.startBy)u.startBy=sw(a.startBy);if(a.endBy)u.endBy=sw(a.endBy);if(a.credit)u.credit={...a.credit,a:sw(a.credit.a),...(a.credit.b?{b:sw(a.credit.b)}:{})};ops.push(["appts/"+a.id,u])}
  for(const v of Object.values(S.visits))if(v.date>=from&&v.date<=to&&(v.doctorId==="owner"||v.doctor2Id==="owner"))ops.push(["visits/"+v.id,{doctorId:sw(v.doctorId),doctor2Id:v.doctor2Id?sw(v.doctor2Id):null}]);
  for(const e of Object.values(S.log))if(e.date>=from&&e.date<=to&&e.doctorSid==="owner")ops.push(["log/"+e.id,{doctorSid:sid}]);
  if(!ops.length)return setErr("مفيش حاجة متسجلة باسم صاحب المركز في الأيام دي");
  for(let i=0;i<ops.length;i+=400){const b=S.db.batch();ops.slice(i,i+400).forEach(([p,u])=>b.update(S.db.doc(p),u));await b.commit()}
  closeSheet();toast(`اتنقل ${ops.length} تسجيل`);
}
function staffHasHistory(sid){return Object.values(S.visits).some(v=>creditsOf(v).some(([d])=>d===sid))||Object.values(S.att).some(r=>r.staffId===sid)||Object.values(S.appts).some(a=>apptDocs(a).includes(sid))||Object.values(S.log).some(e=>e.doctorSid===sid)}
async function delStaff(id){ // only for someone added by mistake: no sessions, attendance or bookings
  const s=S.staff[id];if(!s)return;const keep=staffHasHistory(id);
  const b=S.db.batch();if(keep)b.update(S.db.doc("staff/"+id),{active:false,deleted:true});else b.delete(S.db.doc("staff/"+id)); // with history: hidden, but past records keep the name
  if(s.uid&&S.users[s.uid]){b.update(S.db.doc("users/"+s.uid),{active:false});const un=S.usernames[s.uid];if(un)b.delete(S.db.doc("usernames/"+un))}
  await b.commit();audit("settings","حذف من الفريق",{target:s.name,del:true});closeSheet();toast("اتحذف");
}
async function saveStaff(id){
  const name=val("s_name").trim();if(!name)return setErr("اكتب الاسم");
  const role=S.role==="owner"?(radio("s_role")||"doctor"):(id?S.staff[id]?.role:"doctor")||"doctor";
  if(id){
    const s=S.staff[id];const active=radio("s_act")!=="0";const b=S.db.batch();
    const me=S.role==="owner"&&document.getElementById("s_me")?document.getElementById("s_me").checked&&role==="doctor":!!s.me;
    b.update(S.db.doc("staff/"+id),{name,role,active,me});
    const U=S.users[s.uid],hasP=S.role==="owner"&&document.getElementById("s_p_appts"),pm=hasP?Object.fromEntries(PERMS.map(([k])=>[k,role==="doctor"&&document.getElementById("s_p_"+k).checked])):null;
    const was=U?{...Object.fromEntries(PERMS.map(([k])=>[k,!!U.perms?.[k]])),appts:!!(U.perms?.appts||U.seeAll),edits:!!(U.perms?.edits||U.seeAll)}:{};
    if(pm&&!!pm.senior!==!!was.senior)b.set(S.db.doc("pub/seniors"),{ids:pm.senior?firebase.firestore.FieldValue.arrayUnion(id):firebase.firestore.FieldValue.arrayRemove(id)},{merge:true});
    if(s.uid&&U&&U.staffId===id)b.update(S.db.doc("users/"+s.uid),{active,role,...(pm?{perms:pm,seeAll:false}:{})});
    await b.commit();if(pm){const on=PERMS.filter(([k])=>pm[k]&&!was[k]).map(x=>x[1]),off=PERMS.filter(([k])=>!pm[k]&&was[k]).map(x=>x[1]);if(on.length||off.length)audit("settings","غيّر الصلاحيات",{target:name,info:[on.length?"فتح: "+on.join("، "):"",off.length?"قفل: "+off.join("، "):""].filter(Boolean).join(" · ")})}closeSheet();toast("اتحفظ");return;
  }
  const user=normUser(val("s_user"));
  if(!USER_RE.test(user))return setErr("اسم المستخدم من 3 لـ 30 حرف إنجليزي أو أرقام، من غير مسافات");
  if((await S.db.doc("usernames/"+user).get()).exists)return setErr("اسم المستخدم ده مستخدم قبل كده");
  const ref=S.db.collection("staff").doc();
  const me=S.role==="owner"&&!!document.getElementById("s_me")?.checked&&role==="doctor";
  await ref.set({name,role,active:true,me,order:Object.keys(S.staff).length+1,uid:null});
  S.staff[ref.id]={id:ref.id,name,role,active:true,me,uid:null};
  await createLogin(ref.id,user);
}
function sheetLogin(sid){
  const s=S.staff[sid];const cur=s.uid?S.usernames[s.uid]:"";
  openSheet(cur?"باسورد جديد":"حساب دخول",`<p style="margin:0">${cur?`هيتعمل باسورد مؤقت جديد لـ <b>${esc(s.name)}</b>، والباسورد القديم هيبطل يشتغل.`:`حساب دخول لـ <b>${esc(s.name)}</b>.`}</p>
  <label class="f">اسم المستخدم<input id="lg_user" value="${esc(cur||"")}" autocapitalize="none" spellcheck="false" placeholder="بالإنجليزي، مثلاً salma"></label>
  <div class="err" id="formErr"></div><button class="btn primary" data-act="saveLogin" data-id="${sid}">${cur?"اعمل باسورد جديد":"اعمل الحساب"}</button>`);
}
async function createLogin(sid,username){
  const s=S.staff[sid];if(!s)return;
  if(!USER_RE.test(username))return setErr("اسم المستخدم من 3 لـ 30 حرف إنجليزي أو أرقام، من غير مسافات");
  const ex=await S.db.doc("usernames/"+username).get();
  if(ex.exists&&ex.data().uid!==s.uid)return setErr("اسم المستخدم ده مستخدم قبل كده");
  const email=`${sid.toLowerCase().replace(/[^a-z0-9]/g,"")||"u"}.${randId()}@${DOMAIN}`,pw=randPw();
  const sa=await secAuth();const cred=await sa.createUserWithEmailAndPassword(email,pw);const uid=cred.user.uid;await sa.signOut();
  const b=S.db.batch();
  b.set(S.db.doc("users/"+uid),{staffId:sid,role:s.role,active:true,mustChange:true,email});
  if(s.uid&&S.users[s.uid])b.update(S.db.doc("users/"+s.uid),{active:false});
  const oldName=s.uid?S.usernames[s.uid]:"";if(oldName&&oldName!==username)b.delete(S.db.doc("usernames/"+oldName));
  b.set(S.db.doc("usernames/"+username),{uid,email});
  b.update(S.db.doc("staff/"+sid),{uid});
  await b.commit();
  showTempPw(s.name,username,pw);
}
function showTempPw(name,user,pw){
  openSheet("بيانات الدخول",`<p style="margin:0">ادي البيانات دي لـ <b>${esc(name)}</b>. أول ما يدخل هيطلب منه يختار باسورد خاص بيه.</p>
  <div class="stats"><div class="stat"><div class="k">اسم المستخدم</div><div class="v" style="direction:ltr;text-align:right">${esc(user)}</div></div><div class="stat"><div class="k">باسورد مؤقت</div><div class="v num">${esc(pw)}</div></div></div>
  <p class="sub" style="margin:0">الباسورد ده مش هيظهر تاني بعد ما تقفل الصفحة دي.</p><button class="btn primary" data-act="close">تمام</button>`);
}
function sheetType(id){
  const t=id?S.types.find(x=>x.id===id):{};
  openSheet(id?"تعديل نوع جلسة":"نوع جلسة جديد",`<label class="f">الاسم (الدكاترة بيشوفوه)<input id="t_name" value="${esc(t?.name||"")}" placeholder="مثلاً علاج طبيعي، تيكار، ليمفيديما"></label>
  ${id&&partsType(id)?`<div class="grid2">${[1,2,3].map(n=>`<label class="f">الجلسة المنفردة · ${partsTxt(n)}<input id="t_p${n}" inputmode="decimal" value="${partsPrice(id,n)??""}"></label>`).join("")}</div><p class="sub" style="margin:0">مخفي عن الدكاترة. سعر العضو الواحد هو كمان اللي بيتحسب بيه الاسترجاع.${isPhysio(id)?"":" سيبها فاضية لو لسه متحددتش، والسعر يتكتب بالإيد في كل جلسة."}</p><input type="hidden" id="t_single" value="">`
  :`<label class="f">سعر الجلسة المنفردة (مخفي عن الدكاترة، للاسترجاع)<input id="t_single" inputmode="decimal" value="${id&&S.single?.[id]!=null?S.single[id]:""}"></label>`}
  <p class="sub" style="margin:0">الفلوس بتتحدد في الباكدج. سعر الجلسة المنفردة بيتستخدم لو مريض ساب قبل أصغر باكدج وعايز يسترجع فلوسه.</p><div class="err" id="formErr"></div>
  <div class="bar"><button class="btn primary grow" data-act="saveType" data-id="${id||""}">حفظ</button>${id?`<button class="btn danger" data-act="delType" data-id="${id}" data-confirm>حذف</button>`:""}</div>`);
}
/* ---------- backup (owner) ---------- */
/* backup: one file with everything (photos optional); restore: back to the file, with or without wiping what came after */
const BK_COLS=["staff","patients","visits","payments","appts","att","exp","log","pdir","pay","cfg","priv","pub"]; // logins and the audit log are never written back
function bkEnc(v){if(v&&typeof v.toDate==="function")return{__ts:v.toDate().getTime()};if(Array.isArray(v))return v.map(bkEnc);if(v&&typeof v==="object"){const o={};for(const [k,x] of Object.entries(v))o[k]=bkEnc(x);return o}return v}
function bkDec(v){if(v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===1&&typeof v.__ts==="number")return firebase.firestore.Timestamp.fromMillis(v.__ts);if(Array.isArray(v))return v.map(bkDec);if(v&&typeof v==="object"){const o={};for(const [k,x] of Object.entries(v))o[k]=bkDec(x);return o}return v}
let RULES_OK=null;
async function rulesCheck(){if(S.role!=="owner"||RULES_OK!=null)return;setTimeout(progScan,6000);RULES_OK="checking";try{await S.db.doc("plans/__rules_probe").get({source:"server"});RULES_OK=true}catch(e){RULES_OK=e?.code==="permission-denied"?false:null}render()}
function rulesNag(){if(S.role!=="owner")return "";if(RULES_OK==null){setTimeout(rulesCheck,1500);return ""}if(RULES_OK!==false)return "";
  return `<div class="note" style="margin-bottom:10px;border-color:var(--bad)"><b>⚠️ قوانين Firebase قديمة</b>، فالدكاترة مش هيقدروا يحفظوا البرنامج وقياسات التحسن.<br>
  افتح <a href="https://github.com/strideclinic/stride-clinic-app/blob/main/firestore.rules" target="_blank" rel="noopener">ملف القوانين</a> وانسخه كله ← Firebase Console ← Firestore Database ← Rules ← امسح القديم والصق ← <b>Publish</b>. بعدها اقفل الأبلكيشن وافتحه.</div>`}
function backupNag(){if(S.role!=="owner"||!S.privMeta)return "";const last=num(S.privMeta.lastBackup),days=last?Math.floor((Date.now()-last)/864e5):null;
  if(days!=null&&days<3)return "";let snooze=0;try{snooze=+localStorage.getItem("bkSnooze")||0}catch(e){}if(Date.now()<snooze)return "";
  return `<div class="note" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;${days==null||days>=7?"border-color:var(--bad)":""}"><span class="grow">${days==null?"لسه معملتش نسخة احتياطية خالص.":`آخر نسخة احتياطية من ${days} يوم.`}</span><button class="btn sm teal" data-act="backup">اعملها دلوقتي</button><button class="btn sm ghost" data-act="bkLater">بكره</button></div>`}
async function backup(){
  const msg=document.getElementById("bkMsg");const say=t=>{if(msg)msg.textContent=t;else toast(t)};say("بيجمع البيانات…");
  const withPhotos=!!document.getElementById("bkPhotos")?.checked;const out={app:"stride-clinic",version:2,exportedAt:new Date().toISOString(),photos:withPhotos,collections:{}};
  for(const c of [...BK_COLS,...(withPhotos?["photos"]:[])]){const q=await S.db.collection(c).get();out.collections[c]=q.docs.map(d=>({id:d.id,...bkEnc(d.data())}))}
  const name=`stride-backup-${today()}${withPhotos?"-photos":""}.json`,blob=new Blob([JSON.stringify(out)],{type:"application/json"}),file=new File([blob],name,{type:"application/json"});
  await S.db.doc("priv/meta").set({lastBackup:Date.now(),lastBackupSize:blob.size},{merge:true});
  const n=Object.values(out.collections).reduce((t,a)=>t+a.length,0);
  pdfReady(blob,name,"application/json");say(`اتعملت (${n} سجل)${withPhotos?"":" من غير صور الكشف"}. احفظها من «شارك» أو «نزّله».`)}
let RB=null,RSH=""; // the restore box survives the page redrawing while data comes back
function setRS(html,add){RSH=add?RSH+html:html;const b=document.getElementById("rsBox");if(b)b.innerHTML=RSH}
function bkCollections(data){if(data?.collections)return data.collections;const o={}; // older files (before November)
  for(const c of ["staff","patients","visits","payments","att","exp","log","pdir"])if(Array.isArray(data?.[c]))o[c]=data[c];
  for(const k of ["pub/types","cfg/prices","priv/config"])if(data?.[k]){const [c,id]=k.split("/");(o[c]=o[c]||[]).push({id,...data[k]})}return o}
async function readRestore(input){const f=input.files?.[0];input.value="";if(!f)return;
  try{const data=JSON.parse(await f.text());const cols=bkCollections(data);const ks=Object.keys(cols).filter(c=>BK_COLS.includes(c)||c==="photos");if(!ks.length)throw new Error("empty");
    RB={cols,ks,at:data.exportedAt||""};const L={staff:"الفريق",patients:"مرضى",visits:"جلسة",payments:"دفعة",appts:"حجز",att:"يوم حضور",exp:"مصروف",log:"تسجيل دكتور",pdir:"اسم",pay:"مرتب منشور",cfg:"إعدادات",priv:"إعدادات خاصة",pub:"إعدادات عامة",photos:"صورة"};
    setRS(`<div class="note">نسخة يوم <b>${esc(RB.at?new Date(RB.at).toLocaleString("ar-EG-u-nu-latn",{day:"numeric",month:"long",hour:"numeric",minute:"2-digit"}):"؟")}</b><br>${ks.map(c=>`${cols[c].length} ${L[c]||c}`).join(" · ")}</div>
    <div class="bar"><button class="btn primary" data-act="restoreMerge" data-confirm>رجّع اللي اتمسح أو اتغيّر</button><button class="btn danger" data-act="restoreExact" data-confirm>رجّع النسخة بالظبط</button></div>
    <p class="sub" style="margin:0">«رجّع اللي اتمسح أو اتغيّر» مبيمسحش حاجة اتسجلت بعد النسخة. «بالظبط» بيمسح كمان كل حاجة اتعملت بعدها.</p>`)}
  catch(e){setRS(`<div class="note" style="color:var(--bad)">الملف ده مش نسخة احتياطية من الأبلكيشن.</div>`);RB=null}}
let rsExactArmed=false;
async function doRestore(exact){if(!RB)return;
  if(exact&&!rsExactArmed){rsExactArmed=true;setRS(`<div class="note" style="color:var(--bad)">متأكد؟ أي جلسة أو دفعة أو مريض اتسجل بعد النسخة <b>هيتمسح</b>. دوس «رجّع النسخة بالظبط» تاني لو متأكد.</div>`,true);return}
  rsExactArmed=false;const db=S.db;let w=0,del=0;const ops=[];
  for(const c of RB.ks){const rows=RB.cols[c]||[];const ids=new Set(rows.map(r=>r.id));
    for(const r of rows){const {id,...data}=r;ops.push(["set",`${c}/${id}`,bkDec(data)])}
    if(exact){const cur=await db.collection(c).get();for(const d of cur.docs)if(!ids.has(d.id)&&!(c==="priv"&&d.id==="meta")){ops.push(["del",`${c}/${d.id}`]);del++}}}
  const base=RSH.replace(/<div class="bar">[\s\S]*$/,"");setRS(base+`<div class="note">بيرجّع… 0 من ${ops.length}</div>`);
  for(let i=0;i<ops.length;i+=300){const b=db.batch();for(const [k,p,d] of ops.slice(i,i+300)){k==="set"?b.set(db.doc(p),d):b.delete(db.doc(p));w++}await b.commit();setRS(base+`<div class="note">بيرجّع… ${Math.min(i+300,ops.length)} من ${ops.length}</div>`)}
  audit("settings",exact?"رجّع نسخة احتياطية بالظبط":"رجّع من نسخة احتياطية",{info:`نسخة ${RB.at?dmy(RB.at.slice(0,10)):""} · ${w-del} سجل اترجع${del?` · ${del} اتمسح`:""}`,del:!!del});
  RB=null;setRS(`<div class="note" style="color:var(--ok)">خلص: ${w-del} سجل اترجع${del?`، و${del} اتمسح`:""}.</div>`);toast("النسخة اترجعت")}
/* ---------- events ---------- */
document.addEventListener("submit",e=>{
  if(e.target.id==="loginForm"){e.preventDefault();doLogin().catch(err=>{console.error(err);document.getElementById("loginErr").textContent="حصلت مشكلة، جرب تاني."})}
  if(e.target.id==="setupForm"){e.preventDefault();doSetup()}
});
document.addEventListener("input",e=>{if(e.target.id==="q"){S.ui.q=e.target.value;renderPatientList()}if(e.target.id==="imp_text")drawImportPreview()});
document.addEventListener("change",e=>{
  const id=e.target.id;
  if(id==="rsFile"&&S.role==="owner"){readRestore(e.target);return}
  if(id==="dayPick"&&e.target.value){S.ui.date=e.target.value;e.target.blur();render()}
  if(id==="attPick"&&e.target.value){S.ui.attDate=e.target.value;e.target.blur();render()}
  if(id==="repPick"&&e.target.value){S.ui.repDay=e.target.value;e.target.blur();render()}
  if(id==="monthPick"&&e.target.value){S.ui.month=e.target.value;e.target.blur();render()}
  if(id==="auWho"||id==="auKind"||id==="seeDoc"||id==="noteDoc"){S.ui[id]=e.target.value;e.target.blur();render()}
  if(e.target.dataset.act==="srcScope"){S.ui.srcAll=e.target.value==="all";e.target.blur();render()}
});
const OWNER_ACTS=new Set(["dList","dAtt","dAttAll","dToday","pfOk","pfNo","pfOkAll","todayMoney","earlyInOk","acctSync","restorePay","restorePaySave","earlyOk","toggleLate","lateEntries","extMarkPaid","editShift","saveShift","shiftCopy","sessCount","expAna","dailyRev","dailyRevPdf","dailyRevWa","dayRep","dayRepWa","dayWa","dayCopy","openDay","waCompare","askReview","reviewLinkSave","rentEdit","rentSave","rentOk","setGeo","toggleGeo","saveCfg","backup","setupAlerts","toggleAlerts","testAlert","setBackfill","stopBackfill","delStaff","lockMonth","unlockMonth","mStat","tagPack","reviewCounts","rvFix","rvPack","lymphFix","mennaFix","mennaMove","mennaAdd","mennaClose","hadeerSave","extMerge","preComm","pcRead","pcSave","attTo10","dropDeduct","newInst","saveInst","payInst","unpayInst","delInst","extUnpayPeriod","octReset","addBonus","saveBonus","delBonus","monthReport","setAdjust","clearAdjust","addFixed","delFixed","pubPay","bkLater","restoreMerge","restoreExact","drawerOpen","okDup","delDupAppt","doImport","hideImport","moveOwner","absence","saveLeave","warnings","saveWarning","delWarning","newExt","editExt","saveExt","extUnpay","addRate","rmRate","extManual","saveExtManual","delExtManual","settleExtManual","extPaste","saveExtPaste"]);
const ATT_ACTS=new Set(["editAtt","saveAtt","delAtt"]);
const ADMIN_ACTS=new Set(["conv","convSave","acctDisc","pendToPack","savePendToPack","rvOk","rvPreOk","rvPreOkAll","rvPre","rmPkDisc","rvPaper","rvCnt","pastCame","pastToggle","search","sGo","sMore","dGo","finRep","finRepGo","newCall","editCall","saveCall","delCall","callSeg","fixCall","delCallLog","lateExempt","saveLateExempt","rvExam","payerMove","impPaper","impSave","lost","lostRemind","lostBook","lostOff","debts","debtSort","debtRemind","acctLink","acctFix","pendList","pendOpen","quickArrive","quickCancel","doCancel","openSession","saveSession","newWalkin","saveWalkin","newAppt","editAppt","saveAppt","apptConfirm","saveApptConfirm","apptArrive","apptFinish","apptNoShow","apptCancel","sellPack","saveSellPack","cancelPack","doCancelPack","refundPack","saveRefund","discount","saveDiscount","quickAdd","saveQuick","pasteList","savePaste","newPackType","editPackType","savePackType","delPackType","newVisit","editVisit","saveVisit","delVisit","newPay","payFor","payPack","statList","newPayerType","editPayerType","savePayerType","payerPay","savePayerPay","payerBill","payerPreview","payerIssue","payerOldBill","remind","newRate","editRate","saveRate","delRate","editPackUse","savePackUse","newInvoice","newReport","openReport","rpSave","rpDel","extPeriod","extPay","extPayAll","editPay","savePay","delPay","review","reviewDone","approve","reject","newPatient","openPatient","savePatient","delPatient","newExp","editExp","saveExp","delExp","newStaff","editStaff","saveStaff","makeLogin","saveLogin","newType","editType","saveType","delType"]);
/* ---------- long press (or right click) on any session: three quick icons over it; a tap outside leaves it as it is ---------- */
let LP=null,LPDOWN=false,LPHELD=false,LPSWAL=0;
const LPROW='.bappt,.row,.drow',LPACT='[data-appt],[data-act="editAppt"],[data-act="openSession"],[data-act="apptStart"],[data-act="apptEnd"]';
const LPI={edit:'<path d="M4 20h4l10.5 -10.5a2.8 2.8 0 0 0 -4 -4l-10.5 10.5v4"/><path d="M13.5 6.5l4 4"/>',x:'<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>',play:'<path d="M7 4v16l13 -8z"/>',ok:'<path d="M5 12l5 5l10 -10"/>'};
function lpAppt(el){const r=el?.closest?.(LPROW);if(!r)return null;const b=r.matches(LPACT)?r:r.querySelector(LPACT),a=b&&S.appts[b.dataset.appt||b.dataset.id];return a?{r,a}:null}
function lpItems(a){const nm=esc(a.patientName||""),I=[],add=(act,ic,l,c="",id=a.id)=>I.push(`<button data-act="${act}" data-id="${esc(id)}" data-name="${nm}" class="${c}"><span>${LPI[ic]?`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LPI[ic]}</svg>`:ico(ic)}</span>${l}</button>`);
  const open=["booked","arrived"].includes(a.status)&&!a.confirmed;
  if(isAdmin()){if(isLocked(a.date)&&S.role!=="owner"){if(S.patients[a.patientId])add("openPatient","folder","الملف","",a.patientId);return I}
    add("editAppt","edit",open?"غيّر الميعاد":"تعديل");if(open)add("quickCancel","x","الغيها","bad");add("openSession","sessions","افتحها");if(typeof sheetConv==="function"&&a.kind!=="exam"&&S.patients[a.patientId]&&!["cancelled","noshow"].includes(a.status))add("conv","pkg","منفردة / باكدج");if(S.patients[a.patientId])add("openPatient","folder","الملف","",a.patientId);if(a.status==="arrived"&&a.date===today())add("nudgeDoc","bell","ذكّر الدكتور");return I}
  if(!a.confirmed&&a.status==="started")add("apptEnd","ok","خلصت");else if(open&&a.date===today())add("apptStart","play","بدأت");else if(a.date<=today()&&!["cancelled","noshow"].includes(a.status)&&(a.confirmed||a.status==="done"||a.date<today()))add("apptEnd","review","الكومنت");
  if(a.patientId){add("plan","program","البرنامج","",a.patientId);add("patFile","folder","الملف","",a.patientId)}return I}
function lpClose(){document.getElementById("lpMenu")?.remove();document.querySelectorAll(".lp-on").forEach(x=>x.classList.remove("lp-on"))}
function lpOpen(h){lpClose();const I=lpItems(h.a);if(!I.length)return;const q=h.r.getBoundingClientRect(),m=document.createElement("div");m.id="lpMenu";m.innerHTML=`<div class="lp-box" role="menu"><b>${esc(h.a.patientName||"")} · ${esc(tShow(h.a.time))}</b><div>${I.join("")}</div></div>`;
  document.body.append(m);h.r.classList.add("lp-on");const b=m.firstChild,H=b.offsetHeight,W=b.offsetWidth;b.style.top=Math.max(8,q.top-H-8>8?q.top-H-8:Math.min(innerHeight-H-8,q.bottom+8))+"px";b.style.left=Math.max(8,Math.min(innerWidth-W-8,q.left+q.width/2-W/2))+"px";
  if(LPDOWN)LPHELD=true;try{getSelection().removeAllRanges()}catch(e){}try{navigator.vibrate?.(15)}catch(e){}}
{const st=document.createElement("style");st.textContent=`#lpMenu{position:fixed;inset:0;z-index:9999;background:rgba(15,25,45,.28)}.lp-box{position:absolute;background:var(--surface,#fff);color:var(--ink,#16203a);border-radius:18px;padding:10px 12px;box-shadow:0 12px 34px rgba(10,20,45,.32);text-align:center;max-width:calc(100vw - 16px)}.lp-box>b{display:block;font-size:13px;margin-bottom:8px}.lp-box>div{display:grid;grid-template-columns:repeat(3,minmax(84px,1fr));gap:10px 6px;justify-items:center}.srow .btn .ico{width:19px;height:19px}.srow .btn{gap:6px;border-radius:999px;padding-inline:14px}.lp-box button{all:unset;cursor:pointer;min-width:78px;display:grid;justify-items:center;gap:5px;font-size:13px;font-weight:600;padding:4px 2px;border-radius:12px}.lp-box button span{width:50px;height:50px;border-radius:50%;display:grid;place-items:center;background:rgba(43,99,170,.13)}.lp-box button.bad span{background:rgba(200,50,50,.13);color:#c23b3b}.lp-box button:focus-visible{outline:2px solid currentColor}.lp-box .ico{width:24px;height:24px}.lp-on{position:relative;box-shadow:0 0 0 2px var(--accent,#2b63aa);border-radius:10px}
#lpMenu,#lpMenu *,.lp-hold body,.lp-hold body *{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important}
@media (pointer:coarse){.bappt *,:is(.row,.drow):has(${LPACT}) *{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none}.bappt,:is(.row,.drow):is(${LPACT}),:is(.row,.drow):has(${LPACT}){-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}}`;document.head.append(st)}
document.addEventListener("pointerdown",e=>{if(e.button>0||e.target.closest("#lpMenu"))return;LPDOWN=true;LPHELD=false;clearTimeout(LP?.t);const h=lpAppt(e.target);if(h&&e.pointerType!=="mouse")document.documentElement.classList.add("lp-hold");LP=h?{x:e.clientX,y:e.clientY,t:setTimeout(()=>lpOpen((!h.r.isConnected&&lpAppt(document.elementFromPoint(e.clientX,e.clientY)))||h),480)}:null},true);
document.addEventListener("pointermove",e=>{if(LP&&Math.hypot(e.clientX-LP.x,e.clientY-LP.y)>10){clearTimeout(LP.t);LP=null}},true);
["pointerup","pointercancel"].forEach(k=>document.addEventListener(k,()=>{clearTimeout(LP?.t);LP=null;LPDOWN=false;setTimeout(()=>{if(!LPDOWN)document.documentElement.classList.remove("lp-hold")},400);if(LPHELD){LPHELD=false;LPSWAL=Date.now()+350}},true));
document.addEventListener("selectstart",e=>{if(LPHELD||document.getElementById("lpMenu")||document.documentElement.classList.contains("lp-hold"))e.preventDefault()},true); // the phone was selecting the patient's name to copy it
document.addEventListener("contextmenu",e=>{const h=lpAppt(e.target);if(!h&&!e.target.closest("#lpMenu"))return;e.preventDefault();if(h&&!document.getElementById("lpMenu"))lpOpen(h)},true);
document.addEventListener("click",e=>{if(Date.now()<LPSWAL){LPSWAL=0;e.preventDefault();e.stopPropagation();return}const m=document.getElementById("lpMenu");if(!m)return;if(e.target.closest("#lpMenu button"))setTimeout(lpClose,0);else if(!e.target.closest(".lp-box")){e.stopPropagation();lpClose()}},true);
document.addEventListener("keydown",e=>{if(e.key==="Escape")lpClose()});
addEventListener("scroll",()=>{if(!LPDOWN)lpClose()},{passive:true});
document.addEventListener("click",async e=>{
  const t=e.target.closest("[data-act]");if(!t)return;const a=t.dataset.act,id=t.dataset.id;
  if(a==="bgClose"){if(e.target===t)closeSheet();return}
  if(a==="srcScope")return;
  if(ADMIN_ACTS.has(a)&&!isAdmin())return;
  if(OWNER_ACTS.has(a)&&S.role!=="owner")return;
  if(ATT_ACTS.has(a)&&S.role!=="owner"&&!(S.role==="secretary"&&inBackfill(S.ui.attDate))){toast("اليوم ده بره فترة الصلاحية المؤقتة");return}
  if((a==="saveCfg"||a==="backup")&&S.role!=="owner")return;
  if(t.hasAttribute("data-confirm")&&!t.dataset.armed){t.dataset.armed="1";t.dataset.label=t.textContent;t.textContent="متأكد؟ اضغط تاني";setTimeout(()=>{if(t.isConnected){delete t.dataset.armed;t.textContent=t.dataset.label}},4000);return}
  const db=S.db;
  switch(a){
    case "tab":S.tab=t.dataset.k;render();window.scrollTo(0,0);saveView();break;
    case "close":closeSheet();break;
    case "logout":S.auth.signOut();break;
    case "forgotPw":forgotPw();break;
    case "openSession":PENDBACK=false;sheetSession(id);break;
    case "pendList":sheetPending();break;
    case "pendOpen":PENDBACK=true;sheetSession(id);break;
    case "quickArrive":guard(t,()=>quickArrive(id));break;
    case "quickCancel":sheetQuickCancel(id);break;
    case "search":sheetSearch();break;
    case "chatNew":sheetChatNew(id||null,t.dataset.name||null);break;
    case "chatStart":guard(t,chatStart);break;
    case "chatOpen":chatOpen(id);break;
    case "chatSend":chatSend();break;
    case "pushOn":pushEnable().catch(e=>{console.warn(e);toast("ما اتفعّلتش: "+(e?.message||e))});break;
    case "pushTest":sheetPushTest();break;
    case "bkReg":bookRegNow();break;
    case "pushDrop":guard(t,async()=>{const del=firebase.firestore.FieldValue.delete();await S.db.doc("push/"+S.mySid).update({["subs."+id]:del,["at."+id]:del,["dev."+id]:del});await bookPushSync(true);toast("اتشال الجهاز ده من الإشعارات");sheetPushTest()});break;
    case "nudgeDoc":guard(t,()=>nudgeDoc(id));break;
    case "docReply":guard(t,()=>docReply(id,t.dataset.t));break;
    case "schedSend":if(isAdmin())schedSend(id);break;
    case "pushLocal":navigator.serviceWorker.ready.then(r=>r.showNotification("Stride Clinic",{body:"ده إشعار تجربة من التليفون نفسه",icon:"icons/icon-192.png"})).then(()=>toast("اتبعت"),e=>toast("ما ظهرش: "+(e?.message||e)));break;
    case "pushPing":pushTo([id],"Stride Clinic","إشعار تجربة من د. محي ✓","","ping",true).then(()=>toast("اتبعت"));break;
    case "pushSelf":pushTo([S.mySid],"Stride Clinic","ده إشعار تجربة من السيرفر ✓","#tab=chats","test",true).then(()=>toast("اتبعت، اقفل الشاشة"));break;
    case "pushLater":localStorage.setItem("pushLater",Date.now()+3*864e5);render();break;
    case "chatStk":chatSend(id);break;
    case "chatStkT":{const g=document.getElementById("ch_stk");if(g)g.hidden=!g.hidden;break}
    case "chatSel":if(CHAT){CHAT.sel=CHAT.sel===id?null:id;chatDraw(false)}break;
    case "chatReply":if(CHAT){CHAT.reply=chatMsg(id)||null;CHAT.sel=null;chatDraw(false);document.getElementById("ch_text")?.focus()}break;
    case "chatReplyX":if(CHAT){CHAT.reply=null;chatDraw(false)}break;
    case "chatCopy":{const m=chatMsg(id);if(m)navigator.clipboard?.writeText(m.text||"").then(()=>toast("اتنسخت"),()=>toast("ما اتنسختش"));if(CHAT){CHAT.sel=null;chatDraw(false)}break}
    case "chatDel":if(CHAT)guard(t,async()=>{await S.db.collection("chats").doc(CHAT.id).collection("m").doc(id).delete();CHAT.sel=null});break;
    case "chatFwd":sheetChatFwd(id);break;
    case "chatFwdGo":chatFwdGo(id);break;
    case "msgNew":if(!msgCan())break;sheetMsg(t.dataset.to||"",id||null);break;
    case "msgSend":guard(t,()=>msgSend(id||null));break;
    case "msgSeen":guard(t,()=>msgSeen(id));break;
    case "msgDel":guard(t,async()=>{await S.db.doc("msgs/"+id).delete();toast("اتمسحت")});break;
    case "ddList":sheetDDList(t.dataset.k);break;
    case "finRep":sheetFinRep(id);break;
    case "finRepGo":guard(t,()=>finRepGo(id));break;
    case "inside":sheetInside();break;
    case "bkHr":if(isAdmin())guard(t,()=>bookHrToggle(id,+t.dataset.h));break;
    case "bkHrsCopy":if(isAdmin())guard(t,()=>bookHrCopy(id));break;
    case "bkOk":if(isAdmin())bookReqOk(id);break;
    case "bkNo":if(isAdmin())guard(t,()=>bookReqNo(id));break;
    case "bkOkAlt":if(isAdmin())bookReqOk(id,true);break;
    case "todayMoney":sheetTodayMoney(t.dataset.k||"");break;
    case "dList":sheetDashList(t.dataset.k);break;
    case "dToday":S.ui.date=today();S.tab="sessions";render();saveView();window.scrollTo(0,0);break;
    case "dAtt":S.ui.attDate=today();sheetAtt(t.dataset.sid);break;
    case "dAttAll":closeSheet();S.ui.attDate=today();S.tab="att";render();saveView();window.scrollTo(0,0);break;
    case "theme":{const order=["light","dark","auto"],cur=document.documentElement.dataset.themeMode||"light",nx=order[(order.indexOf(cur)+1)%3];try{localStorage.setItem("theme2",nx)}catch(e){}window.pickTheme&&window.pickTheme();render();toast({auto:"تلقائي: فاتح الصبح، وداكن من 6 بالليل",light:"فاتح على طول",dark:"داكن على طول"}[nx]);break}
    case "dGo":{const el=document.getElementById(t.dataset.k);if(el)el.scrollIntoView({behavior:"smooth",block:"start"});break}
    case "earlyInOk":guard(t,async()=>{const r=S.att[id];if(!r)return;const ok=t.dataset.v==="1";await S.db.doc("att/"+id).update({earlyInOk:ok,earlyInBy:S.mySid});audit("att",ok?"قال إنه طلب منه ييجي بدري":"قال يتحسب من ميعاده",{target:staffName(r.staffId),date:r.date});toast("اتحفظ")});break;
    case "earlyOk":guard(t,async()=>{const r=S.att[id];if(!r)return;const ok=t.dataset.v==="1";await S.db.doc("att/"+id).update({earlyOk:ok,earlyOkBy:S.mySid,earlyOkAt:Date.now()});audit("att",ok?"أكد إن المركز مشّاه":"قال يتحسب لحد ما مشي",{target:staffName(r.staffId),date:r.date});toast("اتحفظ")});break;
    case "newCall":sheetCall(null,id||null);break;
    case "editCall":sheetCall(id);break;
    case "saveCall":guard(t,()=>saveCall(id,!!t.dataset.fix));break;
    case "fixCall":sheetCall(id,null,true);break;
    case "delCallLog":guard(t,async()=>{const c=S.calls?.[id];if(!c)return;const L=(c.log||[]).filter((_,i)=>i!==+t.dataset.i);await S.db.doc("cfg/"+id).update({log:L});S.calls[id]={...c,log:L};sheetCall(id,null,true);toast("اتمسح")});break;
    case "delCall":guard(t,async()=>{const c=S.calls?.[id];await S.db.doc("cfg/"+id).delete();audit("settings","مسح متابعة",{target:c?callWho(c):"",del:true});closeSheet();toast("اتلغت خالص")});break;
    case "callSeg":S.ui.cseg=t.dataset.k;render();break;
    case "sGo":{const k=t.dataset.k,h=t.dataset.h;closeSheet();S.tab=k;render();saveView();if(h){const el=[...document.querySelectorAll("#main h2")].find(x=>x.textContent.trim()===h);if(el)el.scrollIntoView({block:"start"});else window.scrollTo(0,0)}else window.scrollTo(0,0);break}
    case "sMore":{t.disabled=true;t.textContent="بيحمّل…";Promise.all([2,3,4,5,6,7].map(k=>ensureMonth(prevMonth(today().slice(0,7),k)))).then(searchRefresh,searchRefresh);break}
    case "pastToggle":S.ui.pastOpen=!S.ui.pastOpen;render();break;
    case "pastCame":{sheetSession(id);const st=document.getElementById("s_status");if(st){st.value="done";st.dispatchEvent(new Event("change"))}break}
    case "lateExempt":sheetLateExempt(id);break;
    case "saveLateExempt":guard(t,()=>saveLateExempt(id,t.dataset.k==="del"));break;
    case "doCancel":guard(t,()=>doCancel(id));break;
    case "saveSession":guard(t,async()=>{await saveSession(id);if(PENDBACK&&!document.querySelector("#sheetRoot .sheet"))setTimeout(sheetPending,300)});break;
    case "newWalkin":sheetWalkin();break;
    case "saveWalkin":guard(t,saveWalkin);break;
    case "setBackfill":guard(t,async()=>{const from=val("bf_from"),to=val("bf_to");if(!from||!to||from>to)return toast("اختار فترة صح");
      const until=new Date(Date.now()+num(val("bf_days"))*864e5);await db.doc("pub/backfill").set({on:true,from,to,until,by:S.mySid,at:Date.now()});toast("الصلاحية اتفعّلت")});break;
    case "stopBackfill":guard(t,async()=>{await db.doc("pub/backfill").set({on:false,at:Date.now()});toast("الصلاحية اتقفلت")});break;
    case "setupAlerts":if(S.role==="owner")guard(t,async()=>{await db.doc("pub/notify").set({topic:"stride-"+randId()+randId(),on:true,at:Date.now()});toast("الإشعارات اتفعّلت. كمّل الخطوات اللي ظهرت.")});break;
    case "savePtAlerts":if(S.role==="owner")guard(t,async()=>{await db.doc("pub/notify").set({pt:{arrive:document.getElementById("pt_arrive").checked,start:document.getElementById("pt_start").checked,done:document.getElementById("pt_done").checked,wait:Math.max(0,Math.round(num(val("pt_wait"))))}},{merge:true});toast("اتحفظ")});break;
    case "toggleAlerts":if(S.role==="owner")guard(t,async()=>{await db.doc("pub/notify").update({on:S.notify?.on===false})});break;
    case "testAlert":if(S.role==="owner"){const n=S.notify;if(n?.topic)fetch("https://ntfy.sh/",{method:"POST",body:JSON.stringify({topic:n.topic,title:"Stride Clinic",message:"الإشعارات شغالة. هيوصلك تنبيه هنا لو حد سجل حضور من بره المركز.",priority:3})}).then(r=>toast(r.ok?"اتبعت. بص على موبايلك.":"مااتبعتش، جرب تاني.")).catch(()=>toast("مااتبعتش. اتأكد من النت."))}break;
    case "copyTopic":{const tp=S.notify?.topic||"";navigator.clipboard?.writeText(tp).then(()=>toast("اتنسخ")).catch(()=>{const el=document.getElementById("ntfyTopic");const r=document.createRange();r.selectNodeContents(el);const sel=getSelection();sel.removeAllRanges();sel.addRange(r)})}break;
    case "newAppt":sheetAppt(null);break;
    case "apptView":S.ui.apptView=id;try{localStorage.setItem("apptView",id)}catch(e){}render();break;
    case "boardBook":sheetAppt(null,null,{time:t.dataset.t,doc:id});break;
    case "editAppt":sheetAppt(id);break;
    case "saveAppt":guard(t,()=>saveAppt(id));break;
    case "apptConfirm":sheetApptConfirm(id);break;
    case "saveApptConfirm":guard(t,()=>saveApptConfirm(id));break;
    case "apptArrive":guard(t,()=>apptArrive(id));break;
    case "apptFinish":guard(t,()=>apptFinishByDesk(id));break;
    case "saveApptEnd":guard(t,()=>saveApptEnd(id));break;
    case "repDay":S.ui.repDay=addDays(S.ui.repDay||today(),Number(t.dataset.n));render();break;
    case "apptNoShow":guard(t,async()=>{await db.doc("appts/"+id).update({status:"noshow"});closeSheet();toast("اتسجل إنه محضرش")});break;
    case "apptCancel":guard(t,async()=>{await db.doc("appts/"+id).update({status:"cancelled"});apptGoneNotify(S.appts[id],"cancelled","");closeSheet();toast("الميعاد اتلغى")});break;
    case "apptStart":guard(t,()=>apptStart(id));break;
    case "apptEnd":apptEnd(id);break;
    case "endPlan":endPlan(id);break;
    case "endPlanPg":endPlanPg(id);break;
    case "noProgList":sheetNoProg();break;
    case "closeReqs":sheetCloseReqs();break;
    case "closeAns":guard(t,()=>closeAns(id,t.dataset.pg,t.dataset.v));break;
    case "dayNeeds":sheetDayNeeds();break;
    case "docNeeds":sheetDocNeeds();break;
    case "dayF":S.ui.dayF=t.value;render();break;
    case "examPdf":examPdf(id,t);break;
    case "forceUpdate":toast("بيحدّث…");(async()=>{try{const rs=await navigator.serviceWorker?.getRegistrations?.()||[];await Promise.all(rs.map(r=>r.unregister()));const ks=await caches?.keys?.()||[];await Promise.all(ks.map(k=>caches.delete(k)))}catch(e){}
      await Promise.all(["./","index.html","app.js","config.js","medreport.js","i18n.js"].map(u=>fetch(u,{cache:"reload"}).catch(()=>{}))); // replace the phone's saved copies, then reload
      location.reload()})();break;
    case "rmMedia":entryMedia.splice(Number(t.dataset.i),1);drawEntryMedia(false);break;
    case "setGeo":guard(t,async()=>{const m=document.getElementById("geoSetMsg");m.style.color="";m.textContent="بيحدد المكان…";
      let p;try{p=await getPos()}catch(e){m.style.color="var(--bad)";m.textContent=geoError(e);return}
      if(p.acc>60){m.textContent=`الدقة ${p.acc} متر بس، وده ضعيف. لو تقدر قف جنب شباك وجرّب تاني. اتسجل على كل حال.`}else m.textContent="";
      await db.doc("pub/geo").set({lat:p.lat,lng:p.lng,radius:Math.max(50,num(val("geo_r"))||150),required:true,acc:p.acc,at:Date.now(),by:S.mySid});toast("مكان المركز اتسجل")});break;
    case "toggleGeo":guard(t,async()=>{await db.doc("pub/geo").update({required:S.geo?.required===false,radius:Math.max(50,num(val("geo_r"))||150)});});break;
    case "myAccount":sheetAccount(false);break;
    case "saveAccount":guard(t,()=>saveAccount(!!t.dataset.forced));break;
    case "day":S.ui.date=addDays(S.ui.date,Number(t.dataset.n));render();break;
    case "attDay":S.ui.attDate=addDays(S.ui.attDate,Number(t.dataset.n));render();break;
    case "attGo":S.ui.attDate=id;render();scrollTo(0,0);break;
    case "newVisit":sheetVisit(null);break;
    case "editVisit":sheetVisit(id);break;
    case "saveVisit":guard(t,()=>saveVisit(id));break;
    case "delVisit":guard(t,()=>delVisit(id));break;
    case "newPay":sheetPay(null);break;
    case "payFor":sheetPay(null,id);break;
    case "payPack":sheetPay(null,id,t.dataset.k);break;
    case "extPeriod":sheetExtPeriod(id,t.dataset.from);break;
    case "extManual":sheetExtManual(id,t.dataset.k||null);break;
    case "saveExtManual":guard(t,()=>saveExtManual(id,t.dataset.k||null));break;
    case "delExtManual":guard(t,()=>delExtManual(id,t.dataset.k));break;
    case "settleExtManual":guard(t,()=>settleExtManual(id));break;
    case "extPaste":sheetExtPaste(id);break;
    case "saveExtPaste":guard(t,()=>saveExtPaste(id));break;
    case "extPay":guard(t,()=>extPay(id,t.dataset.from));break;
    case "extPayAll":guard(t,()=>extPayAll(id));break;
    case "extUnpayPeriod":guard(t,()=>extUnpayPeriod(id,t.dataset.from));break;
    case "tagPack":guard(t,async()=>{const p=S.patients[id];if(!p)return;const k0=p.packs.find(k=>k.id===t.dataset.k);await S.db.doc("patients/"+id).update({packs:p.packs.map(k=>k.id===t.dataset.k?{...k,ext:t.dataset.x||""}:k)});audit("money","حدد الباكدج مع مين",{target:p.name,info:packTitle(k0||{name:""}),after:t.dataset.x?staffName(t.dataset.x):"المركز"});toast("اتحدد")});break;
    case "extUnpay":guard(t,()=>extUnpay(id,t.dataset.x));break;
    case "extRange":sheetExtRange(id);break;
    case "extRangeGo":guard(t,extRangeGo);break;
    case "extAll":extAllPays(id);break;
    case "newExt":sheetExt(null);break;
    case "editExt":sheetExt(id);break;
    case "saveExt":guard(t,()=>saveExt(id));break;
    case "addRate":document.getElementById("x_rates").insertAdjacentHTML("beforeend",extRateRow({by:"any"}));break;
    case "rmRate":t.closest(".extrate").remove();break;
    case "editPay":sheetPay(id);break;
    case "savePay":guard(t,()=>savePay(id));break;
    case "delPay":guard(t,()=>delPay(id));break;
    case "review":sheetReview(id,false);break;
    case "reviewDone":sheetReview(id,true);break;
    case "approve":guard(t,()=>approveEntry(id,false));break;
    case "reject":guard(t,()=>approveEntry(id,true));break;
    case "newPatient":sheetPatient(null);break;
    case "openPatient":sheetPatient(id);break;
    case "savePatient":guard(t,()=>savePatient(id));break;
    case "delPatient":guard(t,()=>delPatient(id));break;
    case "zoom":t.classList.toggle("big");break;
    case "editAtt":sheetAtt(t.dataset.sid);break;
    case "editShift":sheetShift(t.dataset.sid);break;
    case "saveShift":guard(t,()=>saveShift(t.dataset.sid));break;
    case "shiftCopy":{const f=WD.find(([d])=>document.getElementById("sh_on_"+d).checked);if(!f){toast("علّم على يوم الأول");break}const a=val("sh_f_"+f[0]),b=val("sh_t_"+f[0]);WD.forEach(([d])=>{if(document.getElementById("sh_on_"+d).checked){document.getElementById("sh_f_"+d).value=a;document.getElementById("sh_t_"+d).value=b}});break}
    case "nowIn":document.getElementById("a_in").value=nowHM();break;
    case "nowOut":document.getElementById("a_out").value=nowHM();break;
    case "saveAtt":guard(t,async()=>{const sid=t.dataset.sid,d=S.ui.attDate;if(lockBlock(d))return;const i=val("a_in"),o=val("a_out");if(!i&&!o)return setErr("سجّل الحضور أو الانصراف");if(i&&o&&mins(o)<=mins(i))return setErr("الانصراف لازم يكون بعد الحضور");const body={date:d,staffId:sid,in:i,out:o,note:val("a_note").trim(),by:S.mySid,...(val("a_early")?{early:val("a_early")}:{}),...(val("a_early")==="clinic"&&S.role==="owner"?{earlyOk:true}:{})};const was=S.att[`${d}_${sid}`];await db.doc(`att/${d}_${sid}`).set(body);
      audit("att",was?"عدّل حضور":"سجّل حضور بإيده",{target:staffName(sid),date:d,before:was?`${was.in||"—"} – ${was.out||"—"}`:"",after:`${i||"—"} – ${o||"—"}`});if(d<winStart()){S.old.att[`${d}_${sid}`]={id:`${d}_${sid}`,...body};merge()}closeSheet();toast("اتسجل")});break;
    case "delAtt":guard(t,async()=>{if(lockBlock(S.ui.attDate))return;const k=`${S.ui.attDate}_${t.dataset.sid}`;const was=S.att[k];await db.doc("att/"+k).delete();audit("att","مسح حضور",{target:staffName(t.dataset.sid),date:S.ui.attDate,before:was?`${was.in||"—"} – ${was.out||"—"}`:"",del:true});forget("att",k);closeSheet()});break;
    case "selfIn":guard(t,()=>selfAtt("in"));break;
    case "selfOut":guard(t,()=>selfOutAsk());break;
    case "selfOutAs":guard(t,()=>selfAtt("out",id));break;
    case "newExp":sheetExp(null);break;
    case "editExp":sheetExp(id);break;
    case "saveExp":guard(t,async()=>{const amount=num(val("x_amt"));if(!amount)return setErr("اكتب المبلغ");if(lockBlock(val("x_date")||today(),id?S.expenses[id]?.date:null))return;const body={category:val("x_cat"),amount,date:val("x_date")||today(),note:val("x_note").trim(),notDrawer:!document.getElementById("x_drawer")?.checked};const was=id?S.expenses[id]:null;
      if(id){const ch=diffs([["المبلغ",was?.amount,amount],["البند",was?.category,body.category],["التاريخ",was?.date,body.date]]);if(ch.length)audit("exp","عدّل مصروف",{target:body.category,date:was?.date||body.date,info:ch.join(" · ")})}else audit("exp","مصروف جديد",{target:body.category,info:`${money(amount)}${body.note?` · ${body.note}`:""}`,date:body.date});
      if(id){await db.doc("exp/"+id).update(body);if(S.old.exp[id]){S.old.exp[id]={...S.old.exp[id],...body};merge()}}else await db.collection("exp").doc().set({...body,createdAt:Date.now(),by:S.mySid});closeSheet();toast("اتحفظ")});break;
    case "delExp":guard(t,async()=>{const was=S.expenses[id];if(lockBlock(was?.date))return;await db.doc("exp/"+id).delete();if(was)audit("exp","مسح مصروف",{target:was.category,date:was.date,info:`${money(was.amount)}${was.note?` · ${was.note}`:""}`,del:true});forget("exp",id);closeSheet()});break;
    case "newStaff":sheetStaff(null);break;
    case "editStaff":sheetStaff(id);break;
    case "moveOwner":guard(t,()=>moveOwner(id));break;
    case "delStaff":guard(t,()=>delStaff(id));break;
    case "saveStaff":guard(t,()=>saveStaff(id));break;
    case "makeLogin":sheetLogin(id);break;
    case "saveLogin":guard(t,()=>createLogin(id,normUser(val("lg_user"))));break;
    case "sellPack":sheetSellPack(id);break;
    case "conv":sheetConv(id||null,t.dataset.pid,t.dataset.k);break;
    case "convSave":guard(t,convSave);break;
    case "newRate":sheetRate(id,null);break;
    case "editPackUse":sheetPackUse(id,t.dataset.k);break;
    case "savePackUse":guard(t,()=>savePackUse(id,t.dataset.k));break;
    case "absence":sheetAbsence(id,S.ui.month);break;
    case "warnings":sheetWarnings(id);break;
    case "saveWarning":guard(t,()=>saveWarning(id));break;
    case "delWarning":guard(t,()=>delWarning(id));break;
    case "saveLeave":guard(t,()=>saveLeave(id,t.dataset.m));break;
    case "deskStart":sheetDeskStart(id);break;
    case "reviewCounts":sheetCountReview();break;
    case "rvExam":guard(t,()=>rvExam(id));break;
    case "rvCnt":guard(t,()=>rvCnt(id));break;
    case "rvPre":guard(t,()=>rvPre(id,t.dataset.k,t.dataset.n));break;
    case "rvOk":guard(t,()=>rvOk(id,t.dataset.k,t.dataset.n));break;
    case "toggleLate":guard(t,async()=>{const on=!lateOn();await S.db.doc("cfg/rules").set({lateCharge:on,lateAt:Date.now(),lateBy:S.mySid},{merge:true});audit("settings",on?"شغّل حساب اللغي المتأخر والغياب":"قفل حساب اللغي المتأخر والغياب",{});toast(on?"اتشغّل":"اتقفل")});break;
    case "acctDisc":guard(t,()=>acctDisc(id));break;
    case "lateEntries":sheetLateEntries(t.dataset.m);break;
    case "pendToPack":sheetPendToPack(id);break;
    case "extMarkPaid":guard(t,()=>extMarkPaid(id,t.dataset.k));break;
    case "savePendToPack":guard(t,()=>savePendToPack(id));break;
    case "rvPreOk":guard(t,()=>rvPreOk((RV?.preChk||[]).filter(r=>r.p.id===id&&r.k.id===t.dataset.k)));break;
    case "rvPreOkAll":guard(t,()=>rvPreOk(RV?.preChk||[]));break;
    case "rmPkDisc":guard(t,async()=>{const p=S.patients[id];await S.db.doc("patients/"+id).update({pkdisc:null});audit("money","شال خصم ثابت على الباكدج",{target:p?.name||""});toast("اتشال");reopenPatient(id)});break;
    case "rvPaper":guard(t,()=>rvPaper(id,t.dataset.k));break;
    case "rvFix":guard(t,reviewFix);break;
    case "rvKeep":guard(t,async()=>{await S.db.doc("patients/"+id).update({keptPacks:firebase.firestore.FieldValue.arrayUnion(t.dataset.k)});toast("تمام، مش هتظهر تاني");sheetCountReview()});break;
    case "lymphFix":guard(t,lymphFix);break;
    case "mennaFix":guard(t,mennaFix);break;
    case "mennaMove":guard(t,()=>mennaMove(id));break;
    case "mennaAdd":guard(t,()=>mennaAdd(id));break;
    case "mennaClose":guard(t,mennaClose);break;
    case "hadeerSave":guard(t,hadeerSave);break;
    case "addBonus":sheetBonus(id,t.dataset.m);break;
    case "saveBonus":guard(t,()=>saveBonus(id,t.dataset.m));break;
    case "delBonus":guard(t,async()=>{const b=(S.bonuses||[]).find(x=>x.id===id);await S.db.doc("priv/bonuses").set({list:(S.bonuses||[]).filter(x=>x.id!==id)});audit("money","مسح بونص",{target:staffName(b?.sid),info:money(b?.amount||0),del:true});toast("اتمسح")});break;
    case "setAdjust":guard(t,async()=>{const v=num(val("adj_v"));if(!v)return toast("اكتب الإجمالي");const m=t.dataset.m,raw=revenue(m).raw;await S.db.doc("priv/adjust").set({[m]:{target:v,raw:Math.round(raw),at:Date.now(),by:S.mySid}},{merge:true});audit("money","ظبط إجمالي الشهر",{info:`${monthLabel(m)}: المحسوب ${money(raw)} ← ${money(v)}`});closeSheet();toast(`إجمالي ${monthLabel(m)} بقى ${money(v)}`)});break;
    case "clearAdjust":guard(t,async()=>{const m=t.dataset.m;await S.db.doc("priv/adjust").set({[m]:firebase.firestore.FieldValue.delete()},{merge:true});audit("money","شال تسوية الشهر",{info:monthLabel(m),del:true});closeSheet();toast("التسوية اتشالت")});break;
    case "addFixed":{const box=document.getElementById("fixedRows");if(box){if(!box.querySelector(".fxrow"))box.innerHTML="";box.insertAdjacentHTML("beforeend",fixedRow())}break}
    case "delFixed":{t.closest(".fxrow")?.remove();break}
    case "pubPay":payPubAt=0;autoPublishPay(true);break;
    case "bkLater":try{localStorage.setItem("bkSnooze",String(Date.now()+864e5))}catch(e){}sched();break;
    case "restoreMerge":guard(t,()=>doRestore(false));break;
    case "restoreExact":guard(t,()=>doRestore(true));break;
    case "drawerSheet":sheetDrawer(id);break;
    case "acctLink":guard(t,()=>acctLink(id));break;
    case "acctFix":guard(t,()=>acctFix(id));break;
    case "acctSync":guard(t,()=>acctSync(id));break;
    case "restorePay":sheetRestorePay(id);break;
    case "restorePaySave":guard(t,()=>restorePay(id));break;
    case "rentEdit":sheetRent(t.dataset.m);break;
    case "rentSave":guard(t,rentSave);break;
    case "rentOk":guard(t,rentOk);break;
    case "drawerClose":guard(t,()=>drawerClose(id));break;
    case "drawerOpen":guard(t,async()=>{await S.db.doc("cfg/drawer").set({days:{[id]:firebase.firestore.FieldValue.delete()}},{merge:true});audit("money","فتح الخزنة تاني",{date:id,del:true});toast("الخزنة اتفتحت")});break;
    case "monthReport":showPrint(monthReportHtml(t.dataset.m));break;
    case "octReset":guard(t,octReset);break;
    case "dropDeduct":guard(t,async()=>{const list=(S.leaves||[]).map(l=>l.sid===id&&l.date==="2026-10-12"&&l.type==="deduct"?{...l,type:"free",by:S.mySid,at:Date.now()}:l);await db.doc("priv/leaves").set({list});audit("att","شال خصم يوم",{target:staffName(id),date:"2026-10-12"});toast("الخصم اتشال")});break;
    case "newInst":sheetInst();break;
    case "saveInst":guard(t,saveInst);break;
    case "payInst":guard(t,()=>setInst(id,t.dataset.m,true));break;
    case "unpayInst":guard(t,()=>setInst(id,t.dataset.m,false));break;
    case "delInst":guard(t,async()=>{await S.db.doc("priv/installments").set({list:(S.inst||[]).filter(p=>p.id!==id)});audit("money","مسح قسط",{del:true});toast("اتمسح")});break;
    case "attTo10":guard(t,async()=>{const r=S.att[id];if(!r)return;await db.doc("att/"+id).set({date:r.date,staffId:r.staffId,in:r.in||"",out:"22:00",note:(r.note?r.note+" · ":"")+"الانصراف اتعدّل لـ 10:00",by:S.mySid});audit("att","عدّل حضور",{target:staffName(r.staffId),date:r.date,before:`انصراف ${r.out}`,after:"انصراف 22:00"});toast("اتعدّل")});break;
    case "preComm":sheetPreComm(id);break;
    case "pcRead":{const add=preParse(val("pc_text"));if(!add.length){setErr("الزق جلسات الورقة الأول");break}PC.rows.push(...add);document.getElementById("pc_text").value="";setErr("");drawPC();break}
    case "pcSave":guard(t,()=>pcSave(id));break;
    case "extMerge":guard(t,extMerge);break;
    case "rvPack":guard(t,()=>reviewPack(id,t.dataset.k,+t.dataset.n));break;
    case "deskStartGo":guard(t,()=>deskStartGo(id,t.dataset.k));break;
    case "deskEnd":guard(t,async()=>{const a=S.appts[id];if(!a||lockBlock(a.date))return;ptChanged(a,"done");await S.db.doc("appts/"+id).update({endAt:TSV(),endBy:a.startBy||S.mySid,status:"done"});toast("اتسجل إنه خرج")});break;
    case "lockMonth":guard(t,()=>lockMonth(t.dataset.m));break;
    case "unlockMonth":guard(t,()=>unlockMonth(t.dataset.m));break;
    case "okDup":guard(t,()=>okDup(id));break;
    case "statList":statSheet(t.dataset.k);break;
    case "mStat":S.ui.lastStat=[t.dataset.k,t.dataset.m];monthStat(t.dataset.k,t.dataset.m);break;
    case "delDupAppt":guard(t,()=>delDupAppt(id));break;
    case "debts":sheetDebts();break;
    case "lost":sheetLost();break;
    case "payerMove":guard(t,async()=>{await S.db.doc("patients/"+id).update({payer:t.dataset.p});S.patients[id].payer=t.dataset.p;const r=await toPayer(id,t.dataset.p);toast(`اتحوّل على ${payerById(t.dataset.p)?.name}${r.n?` · ${r.n} جلسة`:""}${r.skip?` · ${r.skip} مدفوعة سبتها`:""}`);reopenPatient(id)});break;
    case "waCompare":sheetWaCompare(id);break;
    case "openDay":closeSheet();S.ui.date=id;S.tab="sessions";render();window.scrollTo(0,0);break;
    case "dayRep":sheetDayReport(id);break;
    case "dailyRev":sheetDailyRev(id);break;
    case "expAna":sheetExpAnalysis(id);break;
    case "sessCount":sheetSessCount(id);break;
    case "docPerf":sheetDocPerf(id);break;
    case "dailyRevPdf":dailyRevPdf(id,t);break;
    case "dailyRevWa":window.open(`https://wa.me/?text=${encodeURIComponent(dailyRevText(id))}`,"_blank","noopener");break;
    case "dayRepWa":window.open(`https://wa.me/?text=${encodeURIComponent(dayRepText(id))}`,"_blank","noopener");break;
    case "dayWa":window.open(`https://wa.me/?text=${encodeURIComponent(dayWaText(id))}`,"_blank","noopener");break;
    case "dayCopy":{const L=dailyRows(id),E=extCenter(id),R=revenue(id);const txt=L.map(r=>`${dayShort(r.ds)}\n${r.t?Math.round(r.t):"لا يوجد"}`).join("\n\n")+(E.moved?`\n\nحصة الدكاترة اللي بره\n${Math.round(E.moved)}`:"")+`\n\nالإجمالي\n${Math.round(R.collected)}`;
      navigator.clipboard?.writeText(txt).then(()=>toast("اتنسخ ✓"),()=>toast("مقدرتش أنسخ"));break}
    case "guide":sheetGuide();break;
    case "plan":if(t.dataset.tab){PL={pid:id,tab:t.dataset.tab}}sheetPlan(id,t.dataset.name);break;
    case "askReview":askReview(id);break;
    case "trackAdd":sheetTrackAdd(id,t.dataset.name);break;
    case "trackSave":guard(t,()=>trackSave(id,t.dataset.name));break;
    case "reviewLinkSave":guard(t,async()=>{const u=val("rv_url").trim();if(!/^https?:\/\//.test(u))return setErr("الصق اللينك كامل");await S.db.doc("priv/review").set({url:u});S.reviewUrl=u;closeSheet();toast("اتحفظ");if(id)askReview(id)});break;
    case "planPdf":planPdf(t);break;
    case "patFile":sheetPatFile(id,t.dataset.name);break;
    case "patFileF":if(PFX){PFX.f=id;drawPatFile()}break;
    case "patFilePdf":patFilePdf(t);break;
    case "pfCustom":{const [r,c]=id.split("|"),inp=document.getElementById(`pfc_${r||"ag"}_${c}`),n=(inp?.value||"").trim().replace(/[.|]/g," ");if(!n){toast("اكتب اسم الحاجة الأول");break}
      const k=c==="ag"?`ag.${n}`:c==="ex"?`${r}.ex.Other.${n}`:`${r}.${c}.${n}`;if(PFI[k]||PL.s.sel[k]){toast("موجودة في الفورم");break}
      PL.s.custom=[...(PL.s.custom||[]),{r:r||null,c,n,...(S.role==="owner"?{}:{pending:true,by:S.mySid||S.role,byName:meName(),at:Date.now()})}];PL.s.sel[k]={on:true};
      if(S.role!=="owner")toast("اتضافت، ومستنية موافقة د. محي بعد ما تحفظ");drawPlan();break}
    case "pfOk":case "pfNo":guard(t,()=>pfDecide(id,a==="pfOk"));break;
    case "pfOkAll":guard(t,pfOkAll);break;
    case "bkDone":guard(t,async()=>{const r=S.bookreq?.[id];await S.db.doc("bookreq/"+id).delete();audit("appt","شال طلب حجز من الموقع (اتحجز)",{target:r?.name||"",info:r?.phone||""});toast("اتشال من الطلبات")});break;
    case "planFinalPdf":planFinalPdf(t);break;
    case "pfZoom":{const k=PL.edit?"zoomE":"zoomF",v=+t.dataset.v;PL[k]=v?Math.min(2,Math.max(.3,Math.round((pfZ()+v*.1)*10)/10)):null;const pp=document.getElementById("pp_paper"),l=document.getElementById("pp_zl");if(pp){pp.style.zoom=pfZ();if(l)l.textContent=Math.round(pfZ()*100)+"%"}else drawPlan();break}
    case "pfStep":{const v=PL.s.sel[id]=PL.s.sel[id]||{on:true},f=t.dataset.f,step=f==="kg"?0.5:1;v[f]=String(Math.max(0,Math.round(((+v[f]||0)+(+t.dataset.v)*step)*10)/10)||"");drawPlan();break}
    case "hepSex":PL.s.hep.sex=id;drawPlan();break;
    case "hepSend":hepSend();break;
    case "hepPdf":hepPdf(t);break;
    case "hepLib":sheetHepLib();break;
    case "hepLibSave":guard(t,hepLibSave);break;
    case "pfTab":PL.tab=id;drawPlan();break;
    case "pfPg":pfPgGo(id);break;
    case "pfPgNew":if(pgDirty()){toast("احفظ التعديلات الأول");break}PL.pgForm="new";drawPlan();break;
    case "pfPgRename":PL.pgForm="rename";drawPlan();break;
    case "pfPgForm":guard(t,pfPgForm);break;
    case "pfPgFormX":PL.pgForm=null;drawPlan();break;
    case "pfPgClose":guard(t,()=>pfPgClose(pgList(PL.d).find(x=>x.id===PL.pg)?.closeReq||S.role==="owner"?"close":"ask"));break;
    case "pfPgAsk":PL.pgForm="ask";drawPlan();break;
    case "pfPgKeep":guard(t,()=>pfPgClose("keep"));break;
    case "pfPgOpen":guard(t,()=>pfPgClose("open"));break;
    case "pfEdit":PL.edit=true;drawPlan();break;
    case "pfView":PL.edit=false;drawPlan();break;
    case "pfSide":{const v=PL.s.sel[id]=PL.s.sel[id]||{on:true};v.side=v.side===t.dataset.v?"":t.dataset.v;drawPlan();break}
    case "pfNoteAdd":PL.s.notes.push({date:today(),g:["","","",""],note:"",by:S.mySid||S.role,name:meName()});drawPlan();setTimeout(()=>{const L=document.querySelectorAll("#pf_body .pf-note");L[L.length-1]?.scrollIntoView({block:"center"})},50);break;
    case "planSave":guard(t,planSave);break;
    case "planComment":guard(t,planComment);break;
    case "lostRemind":S.db.doc("patients/"+id).update({lostRemindAt:Date.now()}).catch(()=>{});if(S.patients[id])S.patients[id].lostRemindAt=Date.now();setTimeout(sheetLost,400);break;
    case "lostBook":closeSheet();setTimeout(()=>sheetAppt(null,id),250);break;
    case "lostOff":guard(t,async()=>{await S.db.doc("patients/"+id).update({lostOff:today()});if(S.patients[id])S.patients[id].lostOff=today();audit("patient","شيله من «اختفوا»",{target:S.patients[id]?.name});sheetLost()});break;
    case "debtSort":S.ui.debtSort=id;sheetDebts();break;
    case "debtRemind":S.db.doc("patients/"+id).update({debtRemindAt:Date.now(),debtRemindBy:S.mySid}).catch(()=>{});if(S.patients[id])S.patients[id].debtRemindAt=Date.now();setTimeout(sheetDebts,400);break;
    case "remind":S.db.doc("appts/"+id).update({remindedAt:Date.now(),remindedBy:S.mySid}).catch(()=>{});break;
    case "newPayerType":sheetPayerType(null);break;
    case "editPayerType":sheetPayerType(id);break;
    case "savePayerType":guard(t,()=>savePayerType(id));break;
    case "payerPay":sheetPayerPay(id);break;
    case "savePayerPay":guard(t,()=>savePayerPay(id));break;
    case "payerBill":sheetPayerBill(id);break;
    case "payerPreview":payerPreview(null);break;
    case "payerIssue":guard(t,()=>payerIssue(id));break;
    case "payerOldBill":payerOldBill(id,t.dataset.k);break;
    case "doImport":guard(t,()=>doImport());break;
    case "hideImport":guard(t,async()=>{await db.doc("priv/config").set({importHidden:true},{merge:true});toast("الخانة اتخفت")});break;
    case "newReport":sheetReport(id,null,"report");break;
    case "openReport":sheetReport(id,t.dataset.k);break;
    case "rpAddRow":{readReportForm();const last=RP.rows[RP.rows.length-1];RP.rows.push({date:"",price:last?last.price:0,exam:false});drawRows();break}
    case "rpRmRow":RP.rows.splice(+t.dataset.i,1);drawRows();break;
    case "rpPreview":rpPreview();break;
    case "rpPrint":window.print();break;
    case "rpPdf":savePdf(t);break;
    case "rpOpen":case "rpDl":pdfOut(t,a==="rpOpen"?"open":"save");break;
    case "rpClose":{PRINTSPEC=null;const r=document.getElementById("printRoot");if(r){r.hidden=true;r.innerHTML=""}break}
    case "rpSave":guard(t,()=>rpSave(id||null));break;
    case "rpDel":guard(t,()=>rpDel(id));break;
    case "medReports":sheetMedReport(null,null);break;
    case "mrOpen":sheetMedReport(id,t.dataset.k);break;
    case "mrPdf":mrPdf(t);break;
    case "pdfShare":case "pdfOpen":case "pdfSave":case "pdfClose":pdfAct(a);break;
    case "mrSave":guard(t,()=>mrSave());break;
    case "mrDel":guard(t,()=>mrDel());break;
    case "mrSample":mrSample();break;
    case "editRate":sheetRate(id,t.dataset.k);break;
    case "saveRate":guard(t,()=>saveRate(id,t.dataset.k||null,false));break;
    case "delRate":guard(t,()=>saveRate(id,t.dataset.k,true));break;
    case "saveSellPack":guard(t,()=>saveSellPack(id));break;
    case "refundPack":sheetRefund(id,t.dataset.k);break;
    case "packMove":sheetPackMove(id,t.dataset.k);break;
    case "packMoveUndo":if(S.role==="owner")guard(t,()=>packMoveUndo(id,t.dataset.k));break;
    case "packMoveGo":guard(t,packMoveGo);break;
    case "saveRefund":guard(t,()=>saveRefund(id,t.dataset.k));break;
    case "cancelPack":sheetCancelPack(id,t.dataset.k);break;
    case "doCancelPack":guard(t,()=>doCancelPack());break;
    case "discount":sheetDiscount(id);break;
    case "saveDiscount":guard(t,()=>saveDiscount(id));break;
    case "quickAdd":sheetQuick();break;
    case "saveQuick":guard(t,saveQuick);break;
    case "pasteList":sheetPaste();break;
    case "impPaper":sheetImport();break;
    case "impSave":guard(t,impSave);break;
    case "savePaste":guard(t,savePaste);break;
    case "newPackType":sheetPackType(null);break;
    case "editPackType":sheetPackType(id);break;
    case "savePackType":guard(t,()=>savePackType(id));break;
    case "delPackType":guard(t,async()=>{const was=(S.packTypes||[]).find(x=>x.id===id);if(was)audit("settings","مسح باكدج من الإعدادات",{target:was.name,info:`${was.sessions} جلسة بـ ${money(was.price)}`,del:true});await db.doc("cfg/prices").set({packs:(S.packTypes||[]).filter(x=>x.id!==id)},{merge:true});closeSheet()});break;
    case "newType":sheetType(null);break;
    case "editType":sheetType(id);break;
    case "saveType":guard(t,async()=>{const name=val("t_name").trim();if(!name)return setErr("اكتب اسم الجلسة");const tid=id||("t"+Date.now().toString(36));const list=id?S.types.map(x=>x.id===id?{...x,name}:x):[...S.types,{id:tid,name}];await db.doc("pub/types").set({list});
      const single={...(S.single||{})};
      if(document.getElementById("t_p1")){const pr={};[1,2,3].forEach(n=>{const x=num(val("t_p"+n));if(x)pr[n]=x});if(pr[1])single[tid]=pr[1];else if(!isPhysio(tid))delete single[tid];else single[tid]=DEF_PARTS[1];await db.doc("cfg/prices").set({single,parts:{...(S.parts||{}),[tid]:pr}},{merge:true});audit("settings","أسعار الجلسة بعدد الأعضاء",{info:`${typeName(tid)}: ${[1,2,3].map(n=>partsTxt(n)+" "+(pr[n]||"—")).join(" · ")}`});closeSheet();toast("اتحفظ");return}
      const sg=val("t_single").trim();if(sg)single[tid]=num(sg);else delete single[tid];await db.doc("cfg/prices").set({single},{merge:true});closeSheet();toast("اتحفظ")});break;
    case "delType":guard(t,async()=>{await db.doc("pub/types").set({list:S.types.filter(x=>x.id!==id)});closeSheet()});break;
    case "saveCfg":guard(t,async()=>{const hFrom=val("cfgHoursFrom")||today().slice(0,7),hours={...cfg().hours},hCh=[];
      for(const s of activeStaff()){const el=document.getElementById("hr_"+s.id);if(!el||el.value.trim()===el.defaultValue)continue;const h=num(el.value);if(!(h>0&&h<=24))return toast(`ساعات ${s.name} لازم تكون رقم، زي 4 أو 4.5`);
        hCh.push(`${s.name}: ${el.defaultValue} ← ${h} من ${monthLabel(hFrom)}`);hours[s.id]={...Object.fromEntries(Object.entries(hours[s.id]||{}).filter(([k])=>k<hFrom)),[hFrom]:h}}
      if(hCh.length)audit("settings","غيّر ساعات الشغل",{info:hCh.join(" · ")});
      const c0=cfg(),salary={...c0.salary},commission={...c0.commission},workDays={...c0.workDays},leaveAllow={...c0.leaveAllow},bonus={...c0.bonus},payDetail={};activeStaff().forEach(s=>{if(document.getElementById("pd_"+s.id)?.checked)payDetail[s.id]=true;const bv=val("bn_"+s.id).trim();if(bv)bonus[s.id]=num(bv);else delete bonus[s.id];const v=val("sal_"+s.id).trim();if(v)salary[s.id]=num(v);else delete salary[s.id];const f=val("cf_"+s.id).trim(),h=val("ch_"+s.id).trim();if(f||h)commission[s.id]={full:num(f),half:num(h)};else delete commission[s.id];workDays[s.id]=WEEK.map(([d])=>d).filter(d=>document.getElementById(`wd_${s.id}_${d}`)?.checked);const la=val("la_"+s.id).trim();if(la)leaveAllow[s.id]=Math.round(num(la));else delete leaveAllow[s.id]});{const ch=[];activeStaff().forEach(s=>{if(num(c0.salary[s.id])!==num(salary[s.id]))ch.push(`${s.name}: ${money(c0.salary[s.id]||0)} ← ${money(salary[s.id]||0)}`);const a=c0.commission[s.id]||{},b2=commission[s.id]||{};if(num(a.full)!==num(b2.full)||num(a.half)!==num(b2.half))ch.push(`نسبة ${s.name}: ${a.full||0}%/${a.half||0}% ← ${b2.full||0}%/${b2.half||0}%`)});if(ch.length)audit("settings","غيّر المرتبات",{info:ch.join(" · ")})}
      const fixed=[...document.querySelectorAll(".fxrow")].map(r=>({id:r.dataset.fx,name:r.querySelector(".fx_name").value.trim(),amount:num(r.querySelector(".fx_amt").value),from:r.querySelector(".fx_from").value||prevMonth(today().slice(0,7))})).filter(f=>f.name&&f.amount);
      await db.doc("priv/config").set({...(S.config||{}),payDetail,fixed,bonus,salary,commission,workDays,leaveAllow,hours,hoursBase:c0.hoursBase,daysBase:num(val("cfgDays"))||30,otMult:num(val("cfgOt"))||1.5,docStart:val("cfgDocStart")||"15:00",secStart:val("cfgSecStart")||"14:30",secLead:val("cfgSecLead").trim()===""?30:Math.max(0,Math.round(num(val("cfgSecLead")))),fullDay:Object.fromEntries(activeStaff().filter(s=>document.getElementById("fd_"+s.id)?.checked).map(s=>[s.id,true])),starts:(()=>{const m=today().slice(0,7),L=startsList().filter(e=>e.from!==m),cur=startsFor(today()),d=val("cfgMDoc")||cur.doc,sc=val("cfgMSec")||cur.sec;if(d!==cur.doc||sc!==cur.sec||cur.from)L.push({from:cur.from&&d===cur.doc&&sc===cur.sec?cur.from:m,doc:d,sec:sc});return L.filter((e,i,a)=>a.findIndex(y=>y.from===e.from)===i)})()});toast("المرتبات اتحفظت")});break;
    case "backup":backup().catch(err=>{console.error(err);const m=document.getElementById("bkMsg");if(m)m.textContent="النسخة مكملتش. جرب تاني."});break;
    case "newEntry":sheetEntry(null);break;
    case "myEntry":sheetEntry(S.log[id]);break;
    case "saveEntry":guard(t,()=>saveEntry(id));break;
    case "delEntry":guard(t,async()=>{const en=S.log[id];if(en&&en.doctorSid===S.mySid&&en.status==="pending"){await db.doc("log/"+id).delete();closeSheet()}});break;
  }
});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&document.querySelector(".sheet"))closeSheet()});
if("serviceWorker" in navigator&&location.protocol==="https:")window.addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));
/* pull down at the top of the page to reload (also picks up a new app version) */
(function pullToRefresh(){
  const TH=80;let y0=null,dy=0,el=null;
  const bar=()=>el||(el=Object.assign(document.body.appendChild(document.createElement("div")),{id:"ptr"}));
  const show=(d,txt)=>{const b=bar();b.textContent=txt;b.style.transform=`translate(-50%,${Math.min(d,TH+20)-50}px)`;b.style.opacity=Math.min(1,d/TH)};
  document.addEventListener("touchstart",e=>{y0=(window.scrollY<=0&&!document.querySelector(".sheet")&&!(document.getElementById("printRoot")&&!document.getElementById("printRoot").hidden)&&e.touches.length===1)?e.touches[0].clientY:null;dy=0},{passive:true});
  document.addEventListener("touchmove",e=>{if(y0==null)return;dy=e.touches[0].clientY-y0;if(dy<=0){y0=null;show(0,"");return}show(dy*0.6,dy*0.6>=TH?"سيب عشان يتحدث":"اسحب لتحت للتحديث")},{passive:true});
  document.addEventListener("touchend",async()=>{if(y0==null)return;y0=null;
    if(dy*0.6<TH){show(0,"");return}show(TH,"بيتحدث…");
    try{const r=await navigator.serviceWorker?.getRegistration?.();await r?.update?.()}catch(e){}
    saveView();location.reload()});
})();
setInterval(()=>{if(["appts","myappts"].includes(S.tab)&&Object.values(S.appts).some(a=>a.status==="started"))sched()},60000); // keeps "in session for N min" fresh
boot();
