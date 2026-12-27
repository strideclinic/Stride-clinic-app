/* Stride Clinic — medical report PDF (A4). Loaded only when a report is made.
   MedReport.build(jsPDF, spec, assets) → jsPDF document
   spec: {lang:"both"|"en"|"ar", name, age, date, referred, therapist,
          en:{name, date, title, sub, region, body}, ar:{name, date, title, sub, region, body}}  (name/date per language fall back to the shared ones)
   body text, one line per item:
     "Heading:" or "# Heading"   numbered section heading (1. 2. 3.)
     "## Sub heading"            small bold heading
     "- item"                    bullet
     "! text"                    red warning box (lines in a row make one box; "! Title:" is its red title)
     "| a | b | c |"             table row, the first row of a table is its header
     "> text"                    small grey note
     **word**                    bold inside any line
   assets: {wm, sg, head, foot: {d,w,h}} images, {ar, arb}: base64 TTF of the Arabic font */
(function(){
"use strict";
const PW=595.28,PH=841.89,ML=51,MR=51,TOP=112,BOT=PH-92,CW=PW-ML-MR;
const BLUE=[42,66,136],GRID=[174,185,234],GREY=[85,85,85],RED=[179,38,30];
const AR_RE=/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

const L10N={
  en:{name:"Patient name",date:"Date",age:"Age",ref:"Referred by",region:"Region",ther:"Therapist"},
  ar:{name:"اسم المريض",date:"التاريخ",age:"السن",ref:"محوّل من",region:"المنطقة",ther:"المعالج"}
};

function parse(body){
  const out=[];let box=null,tbl=null;
  const end=()=>{box=null;tbl=null};
  for(const raw of String(body||"").split(/\r?\n/)){
    const t=raw.trim();
    if(!t){end();continue}
    if(/^[-•*·●!>#|]+$/.test(t))continue; // an empty bullet / mark left from the starting skeleton
    let m;
    if((m=t.match(/^!\s*(.*)$/))){tbl=null;if(!box){box={k:"box",lines:[]};out.push(box)}box.lines.push(m[1]);continue}
    if(/^\|.*\|?$/.test(t)&&t.includes("|",1)){box=null;const cells=t.replace(/^\|/,"").replace(/\|$/,"").split("|").map(c=>c.trim());
      if(cells.every(c=>/^:?-{2,}:?$/.test(c)))continue; // markdown divider row
      if(!tbl){tbl={k:"table",rows:[]};out.push(tbl)}tbl.rows.push(cells);continue}
    end();
    if((m=t.match(/^##\s*(.+)$/)))out.push({k:"h3",t:m[1].replace(/\s*[:：]$/,"")});
    else if((m=t.match(/^#\s*(.+)$/)))out.push({k:"h2",t:m[1].replace(/\s*[:：]$/,"")});
    else if((m=t.match(/^[-•*·●]\s+(.+)$/)))out.push({k:"li",t:m[1]});
    else if((m=t.match(/^>\s*(.+)$/)))out.push({k:"note",t:m[1]});
    else if(/[:：]$/.test(t)&&t.length<=70&&!/\*\*/.test(t))out.push({k:"h2",t:t.replace(/\s*[:：]$/,"")});
    else out.push({k:"p",t});
  }
  return out;
}

function build(jsPDF,spec,A){
  const d=new jsPDF({unit:"pt",format:"a4",compress:true});
  if(A.ar){d.addFileToVFS("mr-ar.ttf",A.ar);d.addFont("mr-ar.ttf","mrar","normal")}
  if(A.arb){d.addFileToVFS("mr-arb.ttf",A.arb);d.addFont("mr-arb.ttf","mrar","bold")}
  const langs=spec.lang==="ar"?["ar"]:spec.lang==="en"?["en"]:["en","ar"];
  let y=TOP,rtl=false,first=true;

  /* ---------- page furniture ---------- */
  const furniture=()=>{
    if(A.wm){const disk=489.6,s=disk/(A.wmDisk||A.wm.w),w=A.wm.w*s,h=A.wm.h*s,cx=PW/2,cy=PH/2-10;
      const ox=((A.wmCx??A.wm.w/2)-A.wm.w/2)*s,oy=((A.wmCy??A.wm.h/2)-A.wm.h/2)*s;
      const gs=d.GState?new d.GState({opacity:.35}):null;if(gs)d.setGState(gs);d.addImage(A.wm.d,"PNG",cx-w/2-ox,cy-h/2-oy,w,h,"wm","FAST");if(gs)d.setGState(new d.GState({opacity:1}))}
    if(A.head){const w=147.2,h=w*A.head.h/A.head.w;d.addImage(A.head.d,"PNG",(PW-w)/2,46.5,w,h,"hd","FAST")}
    if(A.foot){const w=173.5,h=w*A.foot.h/A.foot.w;d.addImage(A.foot.d,"PNG",(PW-w)/2,PH-74.6,w,h,"ft","FAST")}
    d.setDrawColor(0);d.setLineWidth(1.8);d.rect(12,12,PW-24,PH-24);d.setLineWidth(0.7);d.rect(16.5,16.5,PW-33,PH-33);
  };
  const newPage=()=>{if(!first)d.addPage();first=false;furniture();y=TOP};
  const fit=h=>{if(y+h>BOT)newPage()};

  /* ---------- text ---------- */
  const fam=()=>rtl?"mrar":"helvetica";
  const setF=(bold,size)=>{d.setFont(fam(),bold?"bold":"normal");d.setFontSize(size)};
  // "**x**" → runs of {t,b}
  const runs=s=>{const r=[];String(s||"").split(/(\*\*[^*]+\*\*)/).forEach(p=>{if(!p)return;const b=/^\*\*.*\*\*$/.test(p);r.push({t:b?p.slice(2,-2):p,b})});return r};
  // wrap rich text into lines of words {t,b,w,g}; g = glued to the word before (no space, e.g. "**bold**.")
  function wrap(rs,width,size,forceBold){
    const words=[];rs.forEach((r,ri)=>{const glueFirst=words.length&&!/^\s/.test(r.t)&&!/\s$/.test(rs[ri-1].t);r.t.split(/\s+/).forEach((w,i)=>{if(w)words.push({t:w,b:forceBold||r.b,g:i===0&&glueFirst})})});
    const lines=[];let cur=[],cw=0;
    for(const w of words){setF(w.b,size);w.w=d.getTextWidth(w.t);setF(false,size);const sp=cur.length&&!w.g?d.getTextWidth(" "):0;
      if(cur.length&&!w.g&&cw+sp+w.w>width){lines.push(cur);cur=[];cw=0;w.g=false}
      cw+=(cur.length&&!w.g?d.getTextWidth(" "):0)+w.w;cur.push(w)}
    if(cur.length)lines.push(cur);return lines}
  const PUN=/^[.,:;!?،؛؟()\[\]{}"'«»\-–—\/…]+/,PUNE=/[.,:;!?،؛؟()\[\]{}"'«»\-–—\/…]+$/,MIR={"(":")",")":"(","[":"]","]":"[","{":"}","}":"{","«":"»","»":"«"};
  // split a line into drawable pieces and order them for the page (simple bidi: Arabic right-to-left, Latin/number runs kept left-to-right)
  function pieces(line,size){
    const out=[];
    line.forEach((w,i)=>{let s=w.t;const lead=(s.match(PUN)||[""])[0];s=s.slice(lead.length);const tail=s?(s.match(PUNE)||[""])[0]:"";s=s.slice(0,s.length-tail.length);
      const sp=i>0&&!w.g;
      const add=(t,kind)=>{if(!t)return;out.push({t,b:w.b,k:kind,sp:sp&&!out.some(o=>o._w===i)?1:0,_w:i})};
      // keep "(x)" with Latin/number inside as one LTR piece
      if(s&&!AR_RE.test(s)){const end=(tail.match(/[.,:;،؛!?]+$/)||[""])[0];add(lead+s+tail.slice(0,tail.length-end.length),"L");if(end)add(end,"N");return}
      if(lead)add(lead,"N");if(s)add(s,"R");if(tail)add(tail,"N")});
    if(!rtl)return out.map(o=>({...o,k:"L"}));
    // neutrals between two Latin pieces stay Latin, everything else follows the Arabic
    out.forEach((o,i)=>{if(o.k!=="N")return;let a=null,c=null;for(let j=i-1;j>=0;j--)if(out[j].k!=="N"){a=out[j].k;break}for(let j=i+1;j<out.length;j++)if(out[j].k!=="N"){c=out[j].k;break}
      o.k=a==="L"&&c==="L"?"L":"R";if(o.k==="R")o.t=o.t.split("").reverse().map(ch=>MIR[ch]||ch).join("")});
    return out}
  // Latin pieces and lone punctuation are drawn exactly as given; only Arabic goes through jsPDF's own shaping and ordering
  const RAW={isInputVisual:true,isOutputVisual:true,isInputRtl:false,isOutputRtl:false,isSymmetricSwapping:false};
  const put=(t,x,yy,right)=>{const ar=AR_RE.test(t);const o=ar?{}:{...RAW};if(right)o.align="right";d.text(t,x,yy,o)};
  // draw one wrapped line; x0 is the start edge (left for English, right for Arabic)
  function drawLine(line,x0,yy,size,color){
    d.setTextColor(...(color||[0,0,0]));const ps=pieces(line,size);
    const wOf=p=>{setF(p.b,size);return d.getTextWidth(p.t)};const spW=()=>{setF(false,size);return d.getTextWidth(" ")};
    let x=x0;
    if(!rtl){ps.forEach(p=>{if(p.sp)x+=spW();setF(p.b,size);put(p.t,x,yy);x+=wOf(p)})}
    else{let i=0;while(i<ps.length){const p=ps[i];
        if(p.k==="L"){let j=i,run=[];while(j<ps.length&&ps[j].k==="L"){run.push(ps[j]);j++}
          if(p.sp)x-=spW();const W=run.reduce((s,q,k)=>s+wOf(q)+(k&&q.sp?spW():0),0);let lx=x-W;
          run.forEach((q,k)=>{if(k&&q.sp)lx+=spW();setF(q.b,size);put(q.t,lx,yy);lx+=wOf(q)});x-=W;i=j}
        else{if(p.sp)x-=spW();setF(p.b,size);put(p.t,x,yy,true);x-=wOf(p);i++}}}
    d.setTextColor(0,0,0)}
  // a paragraph: returns height used
  function para(text,{size=10.5,lead=14.5,indent=0,bold=false,color,after=4,bullet,width}={}){
    const w=(width??CW)-indent;const lines=wrap(runs(text),w,size,bold);
    lines.forEach((ln,i)=>{fit(lead);const base=y+lead*0.78;
      if(i===0&&bullet){setF(false,size);d.setTextColor(0);rtl?d.text(bullet,PW-MR-3,base,{align:"right"}):d.text(bullet,ML+3,base)}
      drawLine(ln,rtl?PW-MR-indent:ML+indent,base,size,color);y+=lead});
    y+=after}

  /* ---------- blocks ---------- */
  function infoTable(lang){
    const T=L10N[lang],L=lang==="ar"?spec.ar:spec.en;
    /* each field shows only when it is ticked (spec.show) and has something in it; boxes:false = plain lines */
    const on=k=>!spec.show||spec.show[k]!==false;
    const pairs=[["name",T.name,L.name||spec.name],["date",T.date,L.date||spec.date],["age",T.age,spec.age],["ref",T.ref,spec.referred],["region",T.region,L.region],["ther",T.ther,spec.therapist]]
      .filter(p=>on(p[0])&&String(p[2]||"").trim());
    if(!pairs.length)return;
    if(spec.boxes===false){pairs.forEach(p=>para(`**${p[1]}:** ${p[2]}`,{size:10,lead:15,after:0}));y+=8;return}
    const rows=[];for(let i=0;i<pairs.length;i+=2)rows.push(pairs[i+1]?[pairs[i][1],pairs[i][2],pairs[i+1][1],pairs[i+1][2]]:[pairs[i][1],pairs[i][2]]);
    const pad=5,size=9.5,lead=12.5;
    for(const r of rows){const cols=r.length===4?[79.4,175.7,73.7,164.4]:[79.4,413.8];
      const cellLines=r.map((v,i)=>wrap(runs(v||""),cols[i]-2*pad,size,i%2===0));
      const h=Math.max(...cellLines.map(l=>Math.max(1,l.length)))*lead+2*pad;fit(h);
      let x=rtl?PW-MR:ML;
      r.forEach((v,i)=>{const w=cols[i],cx=rtl?x-w:x;
        if(i%2===0){d.saveGraphicsState();d.setGState(new d.GState({opacity:0.10}));d.setFillColor(...BLUE);d.rect(cx,y,w,h,"F");d.restoreGraphicsState()}
        d.setDrawColor(...GRID);d.setLineWidth(0.5);d.rect(cx,y,w,h);
        const ls=cellLines[i],y0=y+(h-ls.length*lead)/2;
        ls.forEach((ln,k)=>drawLine(ln,rtl?cx+w-pad:cx+pad,y0+k*lead+lead*0.76,size));
        x=rtl?x-w:x+w});
      y+=h}
    y+=6}

  function heading(t,n){y+=10;fit(16+20);para(`${n}. ${t}`,{size:12,lead:16,bold:true,color:BLUE,after:4})}
  function sub(t){y+=4;fit(14+16);para(t,{size:10.5,lead:14,bold:true,after:2})}

  function box(lines){
    const size=9.5,lead=12.5,padX=9,padY=7,w=CW-2*padX;
    const parts=lines.map((t,i)=>{const title=i===0&&/[:：]$/.test(t.trim());return{title,lines:wrap(runs(title?t.trim().replace(/\s*[:：]$/,""):t),w,size,title)}});
    const h=parts.reduce((s,p)=>s+p.lines.length*lead,0)+2*padY;y+=4;fit(h);
    d.saveGraphicsState();d.setGState(new d.GState({opacity:0.75}));d.setFillColor(250,217,214);d.rect(ML,y,CW,h,"F");d.restoreGraphicsState();
    d.setDrawColor(...RED);d.setLineWidth(1.2);d.rect(ML,y,CW,h);
    let yy=y+padY;parts.forEach(p=>p.lines.forEach(ln=>{drawLine(ln,rtl?PW-MR-padX:ML+padX,yy+lead*0.76,size,p.title?RED:null);yy+=lead}));
    y+=h+6}

  function table(rows){
    const n=Math.max(...rows.map(r=>r.length));rows=rows.map(r=>{const c=r.slice();while(c.length<n)c.push("");return c});
    const size=9.5,lead=12.5,pad=5;
    // column widths: room for the longest word, the rest shared by how much text each column has
    const minW=[],want=[];for(let i=0;i<n;i++){let mw=0,tw=0;rows.forEach((r,k)=>{setF(k===0||i===0,size);String(r[i]).replace(/\*\*/g,"").split(/\s+/).forEach(w=>mw=Math.max(mw,d.getTextWidth(w)));tw=Math.max(tw,d.getTextWidth(String(r[i]).replace(/\*\*/g,"")))});minW.push(mw+2*pad+2);want.push(Math.max(mw+2*pad+2,Math.min(tw+2*pad,CW*0.45)))}
    let cols=want.slice(),tot=cols.reduce((a,b)=>a+b,0);
    if(tot>CW){const extra=CW-minW.reduce((a,b)=>a+b,0),grow=want.map((w,i)=>w-minW[i]),g=grow.reduce((a,b)=>a+b,0)||1;cols=minW.map((m,i)=>m+Math.max(0,extra)*grow[i]/g)}
    else cols=cols.map(w=>w*CW/tot);
    const drawRow=(r,k)=>{const head=k===0;const cl=r.map((v,i)=>wrap(runs(v),cols[i]-2*pad,size,head||i===0));
      const h=Math.max(...cl.map(l=>Math.max(1,l.length)))*lead+2*pad;
      if(y+h>BOT){newPage();if(!head)drawRow(rows[0],0)}
      let x=rtl?PW-MR:ML;
      r.forEach((v,i)=>{const w=cols[i],cx=rtl?x-w:x;
        if(head){d.setFillColor(...BLUE);d.rect(cx,y,w,h,"F")}
        else if(k%2===0){d.saveGraphicsState();d.setGState(new d.GState({opacity:0.10}));d.setFillColor(...BLUE);d.rect(cx,y,w,h,"F");d.restoreGraphicsState()}
        d.setDrawColor(...GRID);d.setLineWidth(0.5);d.rect(cx,y,w,h);
        cl[i].forEach((ln,j)=>drawLine(ln,rtl?cx+w-pad:cx+pad,y+pad+j*lead+lead*0.76,size,head?[255,255,255]:null));
        x=rtl?x-w:x+w});
      y+=h};
    y+=2;rows.forEach(drawRow);y+=6}

  function signature(){y+=26;const w=126,h=A.sg?w*A.sg.h/A.sg.w:24;fit(h+4);
    if(A.sg)d.addImage(A.sg.d,"PNG",PW-MR-w,y,w,h,"sg","FAST");y+=h}

  /* ---------- one language section ---------- */
  function section(lang){
    rtl=lang==="ar";newPage();const L=(rtl?spec.ar:spec.en)||{};
    if(L.title)para(L.title,{size:17,lead:21,bold:true,color:BLUE,after:2});
    if(L.sub)para(L.sub,{size:9,lead:12,color:GREY,after:0});
    y+=8;infoTable(lang);
    let n=0;
    const blocks=parse(L.body).filter((b,i,a)=>!(b.k==="h2"&&(!a[i+1]||a[i+1].k==="h2"))); // a heading left empty is not printed
    for(const b of blocks){
      if(b.k==="h2")heading(b.t,++n);
      else if(b.k==="h3")sub(b.t);
      else if(b.k==="li")para(b.t,{indent:14,bullet:"•",after:2});
      else if(b.k==="note")para(b.t,{size:9,lead:12,color:GREY,after:4});
      else if(b.k==="box")box(b.lines);
      else if(b.k==="table")table(b.rows);
      else para(b.t);
    }
    signature();
  }
  langs.forEach(section);
  d.setProperties({title:`${spec.name||""} - Stride Clinic`,author:"Stride Clinic"});
  return d;
}
window.MedReport={build,parse};
})();
