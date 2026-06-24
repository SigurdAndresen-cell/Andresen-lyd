import { useState, useEffect, useCallback, useRef } from "react";
import {
  loadAllFromDropbox, loadFromCache, saveCollection,
  buildDropboxAuthUrl, parseDropboxCallback, dbxUploadBinary,
} from "./dropboxSync.js";
import {
  exportToCalendar, openMailWithReceipt,
  exportReceiptsExcel, exportDrivesExcel,
  exportReceiptsPDF, exportDrivesPDF, exportInvoicePDF,
} from "./export.js";

// ─────────────────────────────────────────────────────────────────────────────
const COLORS = {
  bg:"#0f1117",surface:"#1a1d27",card:"#20243a",
  accent:"#f97316",accentDim:"#7c3a10",
  green:"#22c55e",red:"#ef4444",purple:"#a78bfa",
  muted:"#6b7280",text:"#f1f5f9",textSoft:"#94a3b8",
  border:"#2d3148",blue:"#3b82f6",
};
const STATUS_COLORS = {
  Bekreftet:  {bg:"#14532d",text:"#86efac"},
  Forespurt:  {bg:"#1c1f5e",text:"#93c5fd"},
  Tentativ:   {bg:"#78350f",text:"#fcd34d"},
  Fullført:   {bg:"#1e3a5f",text:"#93c5fd"},
  Avlyst:     {bg:"#3b0f0f",text:"#fca5a5"},
};
const JOB_STATUSES = ["Forespurt","Tentativ","Bekreftet","Fullført","Avlyst"];
const MONTHS = ["jan","feb","mar","apr","mai","jun","jul","aug","sep","okt","nov","des"];
const SATS = 4.90;

const todayStr = () => new Date().toISOString().split("T")[0];
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
const fmtDate = (d) => d ? new Date(d+"T12:00:00").toLocaleDateString("nb-NO",{day:"2-digit",month:"short",year:"numeric"}) : "";
const fmtShort = (d) => d ? new Date(d+"T12:00:00").toLocaleDateString("nb-NO",{day:"2-digit",month:"short"}) : "";
const fmtNOK = (n) => Number(n||0).toLocaleString("nb-NO",{style:"currency",currency:"NOK",maximumFractionDigits:0});

// ─────────────────────────────────────────────────────────────────────────────
// LOCAL SETTINGS (never synced to Dropbox)
// ─────────────────────────────────────────────────────────────────────────────
function loadSettings() {
  try { return JSON.parse(localStorage.getItem("tp_settings")) || {}; } catch { return {}; }
}
function persistSettings(s) {
  try { localStorage.setItem("tp_settings", JSON.stringify(s)); } catch(_) {}
}

// ═════════════════════════════════════════════════════════════════════════════
// MAIN APP
// ═════════════════════════════════════════════════════════════════════════════
export default function App() {
  const [ready, setReady]       = useState(false);
  const [syncing, setSyncing]   = useState(false);
  const [lastSync, setLastSync] = useState(null);
  const [tab, setTab]           = useState("kalender");
  const [calView, setCalView]   = useState("liste");   // "liste" | "maaned"
  const [jobs, setJobs]         = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [drives, setDrives]     = useState([]);
  const [modal, setModal]       = useState(null);
  const [editing, setEditing]   = useState(null);
  const [conflict, setConflict] = useState(null);
  const [toast, setToast]       = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState({
    email:"", dropboxClientId:"", dropboxToken:"",
    companyName:"AndresenLyd", address:"", orgnr:"", bankAccount:"", invoiceNote:"",
    redirectUri: typeof window!=="undefined" ? window.location.origin+window.location.pathname : "",
    ...loadSettings(),
  });

  // ── Dropbox sync helpers ──
  const token = settings.dropboxToken;

  async function syncFromDropbox(tok) {
    setSyncing(true);
    try {
      const data = await loadAllFromDropbox(tok || token);
      setJobs(data.jobs); setReceipts(data.receipts); setDrives(data.drives);
      setLastSync(new Date());
      showToast("☁️ Synkronisert med Dropbox","green");
    } catch(e) {
      showToast(`❌ Dropbox-feil: ${e.message}`,"red");
    } finally { setSyncing(false); }
  }

  async function saveJobs(list) {
    setJobs(list);
    await saveCollection(token,"jobs",list);
  }
  async function saveReceipts(list) {
    setReceipts(list);
    await saveCollection(token,"receipts",list);
  }
  async function saveDrives(list) {
    setDrives(list);
    await saveCollection(token,"drives",list);
  }

  // ── Mount: load cache then sync ──
  useEffect(() => {
    const s = loadSettings();
    const tok = s.dropboxToken || "";
    setSettings(prev => ({...prev,...s, redirectUri: window.location.origin+window.location.pathname}));

    // Check OAuth callback
    const newToken = parseDropboxCallback();
    if (newToken) {
      const next = {...s, dropboxToken: newToken};
      persistSettings(next);
      setSettings(prev => ({...prev, dropboxToken: newToken}));
      // Load from cache first, then sync
      const cached = loadFromCache();
      setJobs(cached.jobs); setReceipts(cached.receipts); setDrives(cached.drives);
      setReady(true);
      syncFromDropbox(newToken).then(()=>showToast("✅ Dropbox koblet til og synkronisert!","green"));
      return;
    }

    const cached = loadFromCache();
    setJobs(cached.jobs); setReceipts(cached.receipts); setDrives(cached.drives);
    setReady(true);
    if (tok) syncFromDropbox(tok);
  }, []);

  function showToast(msg, color="green") {
    setToast({msg,color});
    setTimeout(()=>setToast(null),3500);
  }

  function updateSettings(next) {
    setSettings(next);
    persistSettings(next);
  }

  // ── Job CRUD ──
  const activeJobs = jobs.filter(j => j.status!=="Avlyst" && j.status!=="Fullført");

  function checkConflict(newJob, excludeId=null) {
    const s=new Date(newJob.dateStart), e=new Date(newJob.dateEnd||newJob.dateStart);
    return activeJobs.filter(j => {
      if (j.id===excludeId) return false;
      const js=new Date(j.dateStart), je=new Date(j.dateEnd||j.dateStart);
      return s<=je && e>=js;
    });
  }

  function saveJob(data) {
    const conflicts = checkConflict(data, data.id);
    if (conflicts.length>0 && !["Avlyst","Fullført"].includes(data.status)) {
      setConflict({pending:data, overlaps:conflicts}); return;
    }
    commitJob(data);
  }

  async function commitJob(data) {
    setConflict(null);
    const isNew = !data.id || !jobs.find(j=>j.id===data.id);
    const job = isNew ? {...data, id:uid()} : data;
    const next = isNew ? [...jobs, job] : jobs.map(j=>j.id===job.id?job:j);
    await saveJobs(next);
    setModal(null); setEditing(null);
    exportToCalendar(job);
    showToast("📅 Lagret + lagt til i Andresenlyd-kalender!");
  }

  async function deleteJob(id) {
    await saveJobs(jobs.filter(j=>j.id!==id));
    showToast("Jobb slettet","red");
  }

  // ── Receipt CRUD ──
  async function commitReceipt(data) {
    const isNew = !data.id || !receipts.find(r=>r.id===data.id);
    const rec = isNew ? {...data, id:uid()} : data;
    const next = isNew ? [...receipts, rec] : receipts.map(r=>r.id===rec.id?rec:r);
    await saveReceipts(next);
    setModal(null); setEditing(null);
    showToast("🧾 Kvittering lagret!");
    return rec;
  }

  async function deleteReceipt(id) {
    await saveReceipts(receipts.filter(r=>r.id!==id));
    showToast("Kvittering slettet","red");
  }

  // ── Drive CRUD ──
  async function commitDrive(data) {
    const isNew = !data.id || !drives.find(d=>d.id===data.id);
    const drv = isNew ? {...data, id:uid()} : data;
    const next = isNew ? [...drives, drv] : drives.map(d=>d.id===drv.id?drv:d);
    await saveDrives(next);
    setModal(null); setEditing(null);
    showToast("🚗 Kjøretur lagret!");
  }

  async function deleteDrive(id) {
    await saveDrives(drives.filter(d=>d.id!==id));
    showToast("Kjøretur slettet","red");
  }

  // ── Receipt photo upload to Dropbox ──
  async function uploadReceiptPhoto(receiptId, file) {
    if (!token) { showToast("⚠️ Koble til Dropbox for å laste opp bilder","red"); return null; }
    const ext = file.name.split(".").pop();
    const path = `/TurnéPlan/Bilder/${receiptId}.${ext}`;
    try {
      await dbxUploadBinary(token, path, file);
      return path;
    } catch(e) {
      showToast(`❌ Bilde-feil: ${e.message}`,"red");
      return null;
    }
  }

  // ── Dropbox text upload for receipts ──
  async function sendReceiptToDropbox(receipt) {
    if (!token) { showToast("⚠️ Koble til Dropbox i innstillinger","red"); return; }
    try {
      const job = jobs.find(j=>j.id===receipt.jobId);
      const content = `KVITTERING – TurnéPlan / AndresenLyd\n${"═".repeat(36)}\nBeskrivelse : ${receipt.description}\nKategori    : ${receipt.category}\nBeløp       : ${fmtNOK(receipt.amount)}\nDato        : ${fmtDate(receipt.date)}\n${job?`Jobb        : ${job.artist} @ ${job.venue} (${fmtDate(job.dateStart)})\n`:""}\nEksportert  : ${new Date().toLocaleString("nb-NO")}\n`;
      const blob = new Blob([content],{type:"text/plain"});
      const filename = `${receipt.date}_${receipt.category}_${(receipt.description||"").slice(0,20).replace(/\s/g,"_")}.txt`;
      await dbxUploadBinary(token, `/TurnéPlan/Kvitteringer/${filename}`, blob);
      showToast("☁️ Kvittering lastet opp til Dropbox!");
    } catch(e) {
      showToast(`❌ Dropbox-feil: ${e.message}`,"red");
    }
  }

  // ── Stats ──
  const totalFee      = jobs.filter(j=>j.status==="Fullført").reduce((s,j)=>s+Number(j.fee||0),0);
  const totalKm       = drives.reduce((s,d)=>s+Number(d.km||0),0);
  const totalRecAmt   = receipts.reduce((s,r)=>s+Number(r.amount||0),0);

  if (!ready) return (
    <div style={{minHeight:"100vh",background:COLORS.bg,display:"flex",alignItems:"center",justifyContent:"center",color:COLORS.muted,fontSize:14}}>
      Laster TurnéPlan…
    </div>
  );

  return (
    <div style={{minHeight:"100vh",background:COLORS.bg,color:COLORS.text,paddingBottom:80,paddingTop:"env(safe-area-inset-top)"}}>

      {/* Toast */}
      {toast && (
        <div style={{position:"fixed",top:"calc(16px + env(safe-area-inset-top))",left:"50%",transform:"translateX(-50%)",zIndex:300,background:toast.color==="red"?"#3b0f0f":"#14532d",color:toast.color==="red"?"#fca5a5":"#86efac",padding:"10px 20px",borderRadius:12,fontSize:13,fontWeight:600,boxShadow:"0 4px 24px rgba(0,0,0,0.6)",maxWidth:"90vw",textAlign:"center"}}>
          {toast.msg}
        </div>
      )}

      {/* Header */}
      <div style={{background:COLORS.surface,borderBottom:`1px solid ${COLORS.border}`,padding:"14px 16px",display:"flex",alignItems:"center",justifyContent:"space-between",position:"sticky",top:0,zIndex:50}}>
        <div>
          <div style={{fontSize:19,fontWeight:700,letterSpacing:"-0.5px"}}>🎛️ TurnéPlan</div>
          <div style={{fontSize:10,color:COLORS.muted}}>AndresenLyd</div>
        </div>
        <div style={{display:"flex",gap:8}}>
          <button onClick={()=>token&&syncFromDropbox()} title="Synkroniser" style={{background:"none",border:`1px solid ${COLORS.border}`,borderRadius:8,padding:"7px 10px",color:syncing?COLORS.accent:COLORS.muted,cursor:"pointer",fontSize:15}}>
            {syncing?"↻":"☁️"}
          </button>
          <button onClick={()=>setShowSettings(true)} style={{background:"none",border:`1px solid ${COLORS.border}`,borderRadius:8,padding:"7px 10px",color:COLORS.muted,cursor:"pointer",fontSize:15}}>⚙️</button>
          <button onClick={()=>{setEditing(null);setModal("job");}} style={btn(COLORS.accent)}>+ Ny jobb</button>
        </div>
      </div>

      {/* Stats */}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:1,background:COLORS.border}}>
        {[
          {label:"Inntekt (fullført)",value:fmtNOK(totalFee)},
          {label:"Kvitteringer",value:fmtNOK(totalRecAmt)},
          {label:"Kjørt / fradrag",value:`${totalKm} km · ${fmtNOK(Math.round(totalKm*SATS))}`},
        ].map(s=>(
          <div key={s.label} style={{background:COLORS.surface,padding:"9px 6px",textAlign:"center"}}>
            <div style={{fontSize:12,fontWeight:700,color:COLORS.accent}}>{s.value}</div>
            <div style={{fontSize:9,color:COLORS.muted,marginTop:1}}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Dropbox banner */}
      <div style={{background:token?"#0d2b1a":"#1c1200",borderBottom:`1px solid ${COLORS.border}`,padding:"5px 14px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
        <span style={{fontSize:11,color:token?COLORS.green:"#fcd34d"}}>
          {token ? `☁️ Dropbox koblet · ${lastSync?"synkronisert "+lastSync.toLocaleTimeString("nb-NO",{hour:"2-digit",minute:"2-digit"}):"klar"}` : "☁️ Dropbox ikke koblet – data lagres lokalt"}
        </span>
        {!token && <button onClick={()=>setShowSettings(true)} style={{fontSize:11,color:COLORS.accent,background:"none",border:"none",cursor:"pointer",fontWeight:600}}>Koble til →</button>}
      </div>

      {/* Tabs */}
      <div style={{display:"flex",borderBottom:`1px solid ${COLORS.border}`,background:COLORS.surface}}>
        {[["kalender","📅 Kalender"],["kvitteringer","🧾 Kvitteringer"],["kjoring","🚗 Kjøring"],["okonomi","💰 Økonomi"]].map(([id,label])=>(
          <button key={id} onClick={()=>setTab(id)} style={{flex:1,padding:"11px 2px",fontSize:11,fontWeight:tab===id?700:400,color:tab===id?COLORS.accent:COLORS.muted,background:"none",border:"none",cursor:"pointer",borderBottom:tab===id?`2px solid ${COLORS.accent}`:"2px solid transparent",marginBottom:-1}}>
            {label}
          </button>
        ))}
      </div>

      <div style={{padding:"14px"}}>
        {tab==="kalender"     && <CalendarTab jobs={jobs} receipts={receipts} drives={drives} calView={calView} setCalView={setCalView} onEdit={j=>{setEditing(j);setModal("job");}} onDelete={deleteJob} onInvoice={j=>{setEditing(j);setModal("invoice");}} />}
        {tab==="kvitteringer" && <ReceiptsTab receipts={receipts} jobs={jobs} onNew={()=>{setEditing(null);setModal("receipt");}} onEdit={r=>{setEditing(r);setModal("receipt");}} onDelete={deleteReceipt} onMail={r=>{const job=jobs.find(j=>j.id===r.jobId);openMailWithReceipt(r,job,settings.email);}} onDropbox={sendReceiptToDropbox} hasDropbox={!!token} onExcelAll={()=>exportReceiptsExcel(receipts,jobs)} onPDFAll={()=>exportReceiptsPDF(receipts,jobs)} />}
        {tab==="kjoring"      && <DrivesTab drives={drives} jobs={jobs} onNew={()=>{setEditing(null);setModal("drive");}} onEdit={d=>{setEditing(d);setModal("drive");}} onDelete={deleteDrive} onExcel={()=>exportDrivesExcel(drives,jobs)} onPDF={()=>exportDrivesPDF(drives,jobs)} />}
        {tab==="okonomi"      && <OkonomiTab jobs={jobs} receipts={receipts} drives={drives} />}
      </div>

      {/* Modals */}
      {modal==="job"     && <JobModal     job={editing}     onSave={saveJob}        onClose={()=>{setModal(null);setEditing(null);}} />}
      {modal==="receipt" && <ReceiptModal receipt={editing} jobs={jobs}             onSave={commitReceipt} onClose={()=>{setModal(null);setEditing(null);}} onUploadPhoto={uploadReceiptPhoto} hasDropbox={!!token} />}
      {modal==="drive"   && <DriveModal   drive={editing}   jobs={jobs}             onSave={commitDrive}   onClose={()=>{setModal(null);setEditing(null);}} />}
      {modal==="invoice" && <InvoiceModal job={editing}     settings={settings}     onUpdateSettings={updateSettings} onClose={()=>{setModal(null);setEditing(null);}} onExport={s=>exportInvoicePDF(editing,s)} />}

      {/* Conflict */}
      {conflict && (
        <Overlay onClose={()=>setConflict(null)}>
          <ModalTitle>⚠️ Datokonflikt!</ModalTitle>
          <p style={{color:COLORS.textSoft,fontSize:13,marginBottom:12}}>Denne jobben overlapper med:</p>
          {conflict.overlaps.map(j=>(
            <div key={j.id} style={{background:COLORS.card,borderRadius:8,padding:"8px 12px",marginBottom:8,fontSize:13}}>
              <strong>{j.artist}</strong> @ {j.venue}<br/>
              <span style={{color:COLORS.muted}}>{fmtDate(j.dateStart)} – {fmtDate(j.dateEnd||j.dateStart)}</span>
              <span style={{marginLeft:8,...badgeStyle(STATUS_COLORS[j.status])}}>{j.status}</span>
            </div>
          ))}
          <div style={{display:"flex",gap:8,marginTop:16}}>
            <button onClick={()=>setConflict(null)} style={btn(COLORS.muted,true)}>Avbryt</button>
            <button onClick={()=>commitJob(conflict.pending)} style={btn(COLORS.red)}>Lagre likevel</button>
          </div>
        </Overlay>
      )}

      {/* Settings */}
      {showSettings && (
        <Overlay onClose={()=>setShowSettings(false)}>
          <ModalTitle>⚙️ Innstillinger</ModalTitle>

          <SectionLabel>📧 E-post</SectionLabel>
          <Field label="Din e-postadresse" value={settings.email} onChange={v=>setSettings(s=>({...s,email:v}))} placeholder="post@andresenlyd.no"/>

          <SectionLabel style={{marginTop:14}}>🧾 Fakturering</SectionLabel>
          <Field label="Firmanavn" value={settings.companyName||""} onChange={v=>setSettings(s=>({...s,companyName:v}))} placeholder="AndresenLyd"/>
          <Field label="Adresse" value={settings.address||""} onChange={v=>setSettings(s=>({...s,address:v}))} placeholder="Gateveien 1, 0101 Oslo"/>
          <Field label="Org.nr" value={settings.orgnr||""} onChange={v=>setSettings(s=>({...s,orgnr:v}))} placeholder="123 456 789"/>
          <Field label="Kontonummer" value={settings.bankAccount||""} onChange={v=>setSettings(s=>({...s,bankAccount:v}))} placeholder="1234.56.78901"/>
          <Field label="Fakturamerknad" value={settings.invoiceNote||""} onChange={v=>setSettings(s=>({...s,invoiceNote:v}))} placeholder="Takk for samarbeidet!"/>

          <button onClick={()=>{updateSettings(settings);showToast("✅ Innstillinger lagret!");}} style={{...btnSm(COLORS.green),marginBottom:14,marginTop:4}}>Lagre innstillinger</button>

          <Divider/>

          <SectionLabel>☁️ Dropbox-database</SectionLabel>
          <p style={{fontSize:12,color:COLORS.muted,marginBottom:10,lineHeight:1.7}}>
            1. Gå til <strong style={{color:COLORS.textSoft}}>dropbox.com/developers</strong><br/>
            2. Lag ny App → "Scoped access" → "Full Dropbox"<br/>
            3. Under "OAuth 2" → legg til Redirect URI:<br/>
            <code style={{color:COLORS.accent,fontSize:11,wordBreak:"break-all"}}>{settings.redirectUri}</code><br/>
            4. Kopier "App key" og lim inn under
          </p>
          <Field label="Dropbox App Key" value={settings.dropboxClientId||""} onChange={v=>setSettings(s=>({...s,dropboxClientId:v}))} placeholder="abc123xyz"/>

          {settings.dropboxToken ? (
            <div style={{background:"#0d2b1a",borderRadius:8,padding:"10px 14px",fontSize:13,color:COLORS.green,marginBottom:8}}>
              ✅ Koblet! Data lagres i <strong>/TurnéPlan/data/</strong>
              <button onClick={async()=>{const n={...settings,dropboxToken:""};updateSettings(n);setSettings(n);showToast("Dropbox frakoblet","red");}} style={{marginLeft:12,...btnSm(COLORS.red)}}>Koble fra</button>
            </div>
          ) : (
            <button onClick={()=>{updateSettings(settings);window.location.href=buildDropboxAuthUrl(settings.dropboxClientId,settings.redirectUri);}} style={{...btn(COLORS.blue),width:"100%",marginBottom:8}}>
              🔗 Logg inn med Dropbox
            </button>
          )}
          {settings.dropboxToken && (
            <button onClick={()=>syncFromDropbox()} style={{...btnSm(COLORS.blue),marginBottom:12}}>↻ Synkroniser nå</button>
          )}

          <Divider/>
          <p style={{fontSize:12,color:COLORS.muted,lineHeight:1.6,marginBottom:16}}>
            📅 Jobber eksporteres automatisk til <strong style={{color:COLORS.textSoft}}>Andresenlyd</strong>-kalender ved lagring.
          </p>
          <button onClick={()=>setShowSettings(false)} style={btn(COLORS.accent)}>Lukk</button>
        </Overlay>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// CALENDAR TAB
// ═════════════════════════════════════════════════════════════════════════════
function CalendarTab({jobs, receipts, drives, calView, setCalView, onEdit, onDelete, onInvoice}) {
  const [selMonth, setSelMonth] = useState(new Date().getMonth());
  const [selYear,  setSelYear]  = useState(new Date().getFullYear());
  const sorted = [...jobs].sort((a,b)=>a.dateStart.localeCompare(b.dateStart));
  const upcoming = sorted.filter(j=>j.dateStart>=todayStr()&&j.status!=="Avlyst");
  const past     = sorted.filter(j=>j.dateStart< todayStr()||j.status==="Fullført"||j.status==="Avlyst");

  // Monthly view helpers
  const daysInMonth = new Date(selYear,selMonth+1,0).getDate();
  const firstDay    = new Date(selYear,selMonth,1).getDay();
  const monthJobs   = jobs.filter(j=>{
    const s=new Date(j.dateStart),e=new Date(j.dateEnd||j.dateStart);
    const ms=new Date(selYear,selMonth,1),me=new Date(selYear,selMonth+1,0);
    return s<=me&&e>=ms;
  });

  function jobsOnDay(day) {
    const d=`${selYear}-${String(selMonth+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
    return jobs.filter(j=>j.dateStart<=d&&(j.dateEnd||j.dateStart)>=d);
  }

  return (
    <div>
      {/* View toggle */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
        <div style={{display:"flex",gap:6}}>
          {[["liste","📋 Liste"],["maaned","📅 Måned"]].map(([v,l])=>(
            <button key={v} onClick={()=>setCalView(v)} style={calView===v?btnSm(COLORS.accent):btnSm(COLORS.muted,true)}>{l}</button>
          ))}
        </div>
        {calView==="maaned" && (
          <div style={{display:"flex",gap:6,alignItems:"center"}}>
            <button onClick={()=>{const d=new Date(selYear,selMonth-1);setSelMonth(d.getMonth());setSelYear(d.getFullYear());}} style={{background:"none",border:`1px solid ${COLORS.border}`,borderRadius:6,padding:"4px 8px",color:COLORS.muted,cursor:"pointer"}}>‹</button>
            <span style={{fontSize:13,fontWeight:600,minWidth:90,textAlign:"center"}}>{MONTHS[selMonth]} {selYear}</span>
            <button onClick={()=>{const d=new Date(selYear,selMonth+1);setSelMonth(d.getMonth());setSelYear(d.getFullYear());}} style={{background:"none",border:`1px solid ${COLORS.border}`,borderRadius:6,padding:"4px 8px",color:COLORS.muted,cursor:"pointer"}}>›</button>
          </div>
        )}
      </div>

      {calView==="maaned" ? (
        <div>
          {/* Day-of-week headers */}
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2,marginBottom:4}}>
            {["man","tir","ons","tor","fre","lør","søn"].map(d=>(
              <div key={d} style={{textAlign:"center",fontSize:10,color:COLORS.muted,fontWeight:700}}>{d}</div>
            ))}
          </div>
          {/* Calendar grid */}
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2}}>
            {Array.from({length:(firstDay||7)-1}).map((_,i)=>(
              <div key={`e${i}`} style={{height:48,background:COLORS.surface,borderRadius:6,opacity:0.3}}/>
            ))}
            {Array.from({length:daysInMonth},(_,i)=>i+1).map(day=>{
              const dayJobs=jobsOnDay(day);
              const isToday=new Date().getDate()===day&&new Date().getMonth()===selMonth&&new Date().getFullYear()===selYear;
              return (
                <div key={day} style={{minHeight:48,background:isToday?COLORS.card:COLORS.surface,borderRadius:6,padding:4,border:isToday?`1px solid ${COLORS.accent}`:`1px solid ${COLORS.border}`}}>
                  <div style={{fontSize:10,fontWeight:isToday?700:400,color:isToday?COLORS.accent:COLORS.textSoft,marginBottom:2}}>{day}</div>
                  {dayJobs.slice(0,2).map(j=>{
                    const sc=STATUS_COLORS[j.status]||STATUS_COLORS.Tentativ;
                    return <div key={j.id} style={{fontSize:8,background:sc.bg,color:sc.text,borderRadius:3,padding:"1px 3px",marginBottom:1,overflow:"hidden",whiteSpace:"nowrap",textOverflow:"ellipsis"}}>{j.artist}</div>;
                  })}
                  {dayJobs.length>2 && <div style={{fontSize:8,color:COLORS.muted}}>+{dayJobs.length-2}</div>}
                </div>
              );
            })}
          </div>
          {monthJobs.length>0 && (
            <div style={{marginTop:12}}>
              <SHd title="Jobber denne måneden" count={monthJobs.length}/>
              {monthJobs.map(j=><JobCard key={j.id} job={j} receipts={receipts} drives={drives} onEdit={onEdit} onDelete={onDelete} onInvoice={onInvoice}/>)}
            </div>
          )}
        </div>
      ) : (
        <div>
          <SHd title="Kommende" count={upcoming.length}/>
          {upcoming.length===0 && <EmptyState icon="📭" text="Ingen kommende jobber. Trykk + Ny jobb!"/>}
          {upcoming.map(j=><JobCard key={j.id} job={j} receipts={receipts} drives={drives} onEdit={onEdit} onDelete={onDelete} onInvoice={onInvoice}/>)}
          {past.length>0 && <>
            <SHd title="Tidligere" count={past.length} style={{marginTop:24}}/>
            {past.map(j=><JobCard key={j.id} job={j} receipts={receipts} drives={drives} onEdit={onEdit} onDelete={onDelete} onInvoice={onInvoice}/>)}
          </>}
        </div>
      )}
    </div>
  );
}

function JobCard({job,receipts,drives,onEdit,onDelete,onInvoice}) {
  const [open,setOpen]=useState(false);
  const sc=STATUS_COLORS[job.status]||STATUS_COLORS.Tentativ;
  const jR=receipts.filter(r=>r.jobId===job.id);
  const jD=drives.filter(d=>d.jobId===job.id);
  const totR=jR.reduce((s,r)=>s+Number(r.amount||0),0);
  const totKm=jD.reduce((s,d)=>s+Number(d.km||0),0);
  const multi=job.dateEnd&&job.dateEnd!==job.dateStart;
  return (
    <div style={{background:COLORS.card,borderRadius:12,marginBottom:10,border:`1px solid ${COLORS.border}`,overflow:"hidden"}}>
      <div onClick={()=>setOpen(o=>!o)} style={{padding:"13px 14px",cursor:"pointer"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
          <div style={{flex:1}}>
            <div style={{fontWeight:700,fontSize:15}}>{job.artist}</div>
            <div style={{color:COLORS.textSoft,fontSize:13}}>{job.venue} · {job.location}</div>
            <div style={{color:COLORS.muted,fontSize:12,marginTop:3}}>
              {fmtShort(job.dateStart)}{multi?` – ${fmtShort(job.dateEnd)}`:""}
              {job.role&&<span style={{marginLeft:8,color:COLORS.muted}}>· {job.role}</span>}
            </div>
          </div>
          <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:5}}>
            <span style={badgeStyle(sc)}>{job.status}</span>
            {job.fee>0&&<span style={{color:COLORS.accent,fontSize:13,fontWeight:700}}>{fmtNOK(job.fee)}</span>}
          </div>
        </div>
      </div>
      {open && (
        <div style={{borderTop:`1px solid ${COLORS.border}`,padding:"11px 14px",background:COLORS.surface}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:11}}>
            <Detail label="Kjøring" value={totKm>0?`${totKm} km`:"–"}/>
            <Detail label="Kvitteringer" value={totR>0?fmtNOK(totR):"–"}/>
            {job.notes&&<Detail label="Notater" value={job.notes} style={{gridColumn:"span 2"}}/>}
          </div>
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
            <button onClick={()=>onEdit(job)} style={btnSm(COLORS.accent)}>✏️ Rediger</button>
            <button onClick={()=>exportToCalendar(job)} style={btnSm(COLORS.blue)}>📅 Kalender</button>
            {job.status==="Fullført"&&<button onClick={()=>onInvoice(job)} style={btnSm(COLORS.purple)}>🧾 Faktura</button>}
            <button onClick={()=>{if(confirm(`Slett ${job.artist}?`))onDelete(job.id);}} style={btnSm(COLORS.red)}>🗑️</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// RECEIPTS TAB
// ═════════════════════════════════════════════════════════════════════════════
function ReceiptsTab({receipts,jobs,onNew,onEdit,onDelete,onMail,onDropbox,hasDropbox,onExcelAll,onPDFAll}) {
  const [filterJob,setFilterJob]=useState("");
  const filtered=filterJob?receipts.filter(r=>r.jobId===filterJob):receipts;
  const total=filtered.reduce((s,r)=>s+Number(r.amount||0),0);
  const byJob=jobs.map(j=>({...j,items:filtered.filter(r=>r.jobId===j.id),total:filtered.filter(r=>r.jobId===j.id).reduce((s,r)=>s+Number(r.amount||0),0)})).filter(j=>j.items.length>0);
  const orphans=filtered.filter(r=>!r.jobId||!jobs.find(j=>j.id===r.jobId));
  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
        <div style={{fontSize:13,color:COLORS.muted}}>Totalt: <strong style={{color:COLORS.text}}>{fmtNOK(total)}</strong></div>
        <button onClick={onNew} style={btn(COLORS.accent)}>+ Kvittering</button>
      </div>
      {/* Filter + export */}
      <div style={{display:"flex",gap:8,marginBottom:12,flexWrap:"wrap"}}>
        <select value={filterJob} onChange={e=>setFilterJob(e.target.value)} style={{flex:1,background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,padding:"7px 10px",color:COLORS.text,fontSize:12}}>
          <option value="">Alle jobber</option>
          {jobs.map(j=><option key={j.id} value={j.id}>{j.artist} · {fmtShort(j.dateStart)}</option>)}
        </select>
        <button onClick={onExcelAll} style={btnSm(COLORS.green)}>📊 Excel</button>
        <button onClick={onPDFAll}   style={btnSm(COLORS.red)}>📄 PDF</button>
      </div>

      {receipts.length===0&&<EmptyState icon="🧾" text="Ingen kvitteringer ennå."/>}
      {byJob.map(j=>(
        <div key={j.id} style={{marginBottom:16}}>
          <div style={{fontSize:11,fontWeight:700,color:COLORS.muted,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>
            {j.artist} · {fmtShort(j.dateStart)} · <span style={{color:COLORS.accent}}>{fmtNOK(j.total)}</span>
          </div>
          {j.items.map(r=><ReceiptRow key={r.id} receipt={r} onEdit={()=>onEdit(r)} onDelete={()=>onDelete(r.id)} onMail={()=>onMail(r)} onDropbox={()=>onDropbox(r)} hasDropbox={hasDropbox}/>)}
        </div>
      ))}
      {orphans.map(r=><ReceiptRow key={r.id} receipt={r} onEdit={()=>onEdit(r)} onDelete={()=>onDelete(r.id)} onMail={()=>onMail(r)} onDropbox={()=>onDropbox(r)} hasDropbox={hasDropbox}/>)}
    </div>
  );
}

function ReceiptRow({receipt,onEdit,onDelete,onMail,onDropbox,hasDropbox}) {
  const [open,setOpen]=useState(false);
  return (
    <div style={{background:COLORS.card,borderRadius:10,marginBottom:6,border:`1px solid ${COLORS.border}`,overflow:"hidden"}}>
      <div style={{padding:"9px 14px",display:"flex",alignItems:"center",justifyContent:"space-between",cursor:"pointer"}} onClick={()=>setOpen(o=>!o)}>
        <div style={{flex:1}}>
          <div style={{fontSize:13,fontWeight:600}}>{receipt.description}</div>
          <div style={{fontSize:11,color:COLORS.muted,marginTop:1}}>{receipt.category} · {fmtDate(receipt.date)}</div>
          {receipt.photoPath&&<div style={{fontSize:10,color:COLORS.blue,marginTop:1}}>📷 Bilde lagret</div>}
        </div>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <span style={{fontWeight:700,color:COLORS.accent,fontSize:13}}>{fmtNOK(receipt.amount)}</span>
          <span style={{color:COLORS.muted,fontSize:11}}>{open?"▲":"▼"}</span>
        </div>
      </div>
      {open&&(
        <div style={{borderTop:`1px solid ${COLORS.border}`,padding:"8px 14px",background:COLORS.surface,display:"flex",gap:6,flexWrap:"wrap"}}>
          <button onClick={onEdit}    style={btnSm(COLORS.accent)}>✏️ Rediger</button>
          <button onClick={onMail}    style={btnSm(COLORS.blue)}>📧 E-post</button>
          <button onClick={onDropbox} style={btnSm(hasDropbox?COLORS.green:COLORS.muted)}>☁️ Dropbox</button>
          <button onClick={()=>{if(confirm("Slett?"))onDelete();}} style={btnSm(COLORS.red)}>🗑️ Slett</button>
        </div>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// DRIVES TAB
// ═════════════════════════════════════════════════════════════════════════════
function DrivesTab({drives,jobs,onNew,onEdit,onDelete,onExcel,onPDF}) {
  const totalKm=drives.reduce((s,d)=>s+Number(d.km||0),0);
  const fradrag=Math.round(totalKm*SATS*100)/100;

  // Monthly chart data
  const byMonth=Array.from({length:12},(_,i)=>({m:i,km:drives.filter(d=>parseInt((d.date||"").slice(5,7),10)-1===i&&(d.date||"").slice(0,4)===String(new Date().getFullYear())).reduce((s,d)=>s+Number(d.km||0),0)}));
  const maxKm=Math.max(1,...byMonth.map(b=>b.km));

  return (
    <div>
      {/* Summary */}
      <div style={{background:COLORS.card,borderRadius:12,padding:"14px 16px",marginBottom:14,border:`1px solid ${COLORS.border}`}}>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:10}}>
          <Detail label="Totalt kjørt" value={`${totalKm} km`}/>
          <Detail label={`Fradrag (kr ${SATS}/km)`} value={fmtNOK(fradrag)} accent/>
        </div>
        {/* Bar chart */}
        <div style={{marginBottom:4}}>
          <div style={{fontSize:10,color:COLORS.muted,marginBottom:6,fontWeight:700,textTransform:"uppercase",letterSpacing:.7}}>Kjørt per måned ({new Date().getFullYear()})</div>
          <div style={{display:"flex",alignItems:"flex-end",gap:3,height:48}}>
            {byMonth.map(b=>{
              const isCurrent=b.m===new Date().getMonth();
              return (
                <div key={b.m} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:2}}>
                  <div style={{width:"100%",background:isCurrent?COLORS.accent:COLORS.border,borderRadius:"2px 2px 0 0",height:`${Math.max(4,Math.round((b.km/maxKm)*44))}px`,transition:"height 0.3s"}}/>
                  <div style={{fontSize:8,color:isCurrent?COLORS.accent:COLORS.muted}}>{MONTHS[b.m].slice(0,1)}</div>
                </div>
              );
            })}
          </div>
        </div>
        <div style={{fontSize:10,color:COLORS.muted}}>* Statens sats kjøregodtgjørelse 2026</div>
      </div>

      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
        <div style={{display:"flex",gap:6}}>
          <button onClick={onExcel} style={btnSm(COLORS.green)}>📊 Excel</button>
          <button onClick={onPDF}   style={btnSm(COLORS.red)}>📄 PDF</button>
        </div>
        <button onClick={onNew} style={btn(COLORS.accent)}>+ Kjøretur</button>
      </div>

      {drives.length===0&&<EmptyState icon="🚗" text="Ingen turer registrert ennå."/>}
      {[...drives].sort((a,b)=>b.date.localeCompare(a.date)).map(d=>{
        const job=jobs.find(j=>j.id===d.jobId);
        return (
          <div key={d.id} style={{background:COLORS.card,borderRadius:10,padding:"10px 14px",marginBottom:6,display:"flex",alignItems:"center",justifyContent:"space-between",border:`1px solid ${COLORS.border}`}}>
            <div style={{flex:1}}>
              <div style={{fontSize:13,fontWeight:600}}>{d.from} → {d.to}</div>
              <div style={{fontSize:11,color:COLORS.muted,marginTop:1}}>{fmtDate(d.date)}{job?` · ${job.artist}`:""} · {d.purpose}</div>
              <div style={{fontSize:11,color:COLORS.muted}}>{fmtNOK(Number(d.km||0)*SATS)} fradrag</div>
            </div>
            <div style={{display:"flex",alignItems:"center",gap:8}}>
              <span style={{fontWeight:700,color:COLORS.accent,fontSize:13}}>{d.km} km</span>
              <button onClick={()=>onEdit(d)} style={{background:"none",border:"none",cursor:"pointer",color:COLORS.muted,padding:4}}>✏️</button>
              <button onClick={()=>{if(confirm("Slett?"))onDelete(d.id);}} style={{background:"none",border:"none",cursor:"pointer",color:COLORS.red,padding:4}}>🗑️</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// ØKONOMI TAB
// ═════════════════════════════════════════════════════════════════════════════
function OkonomiTab({jobs,receipts,drives}) {
  const year=new Date().getFullYear();
  const jobsByMonth=Array.from({length:12},(_,m)=>{
    const mJobs=jobs.filter(j=>j.status==="Fullført"&&parseInt((j.dateStart||"").slice(5,7),10)-1===m&&(j.dateStart||"").slice(0,4)===String(year));
    return {m,fee:mJobs.reduce((s,j)=>s+Number(j.fee||0),0),count:mJobs.length};
  });
  const maxFee=Math.max(1,...jobsByMonth.map(b=>b.fee));
  const totalInntekt=jobsByMonth.reduce((s,b)=>s+b.fee,0);
  const totalRec=receipts.reduce((s,r)=>s+Number(r.amount||0),0);
  const totalKm=drives.reduce((s,d)=>s+Number(d.km||0),0);
  const totalFradrag=Math.round(totalKm*SATS);
  const netto=totalInntekt-totalRec;

  const upcoming=jobs.filter(j=>["Forespurt","Tentativ","Bekreftet"].includes(j.status));
  const upcomingFee=upcoming.reduce((s,j)=>s+Number(j.fee||0),0);

  return (
    <div>
      {/* Summary cards */}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:16}}>
        {[
          {label:`Inntekt ${year}`,value:fmtNOK(totalInntekt),color:COLORS.green},
          {label:"Kostnader (kvitteringer)",value:fmtNOK(totalRec),color:COLORS.red},
          {label:"Nettoresultat",value:fmtNOK(netto),color:netto>=0?COLORS.green:COLORS.red},
          {label:"Kjørefradrag",value:fmtNOK(totalFradrag),color:COLORS.blue},
          {label:"Pipeline (ikke fullført)",value:fmtNOK(upcomingFee),color:COLORS.accent},
          {label:"Fullførte jobber",value:`${jobs.filter(j=>j.status==="Fullført").length} stk`,color:COLORS.accent},
        ].map(c=>(
          <div key={c.label} style={{background:COLORS.card,borderRadius:10,padding:"12px 14px",border:`1px solid ${COLORS.border}`}}>
            <div style={{fontSize:10,color:COLORS.muted,marginBottom:4}}>{c.label}</div>
            <div style={{fontSize:18,fontWeight:700,color:c.color}}>{c.value}</div>
          </div>
        ))}
      </div>

      {/* Monthly income chart */}
      <div style={{background:COLORS.card,borderRadius:12,padding:"14px 16px",marginBottom:16,border:`1px solid ${COLORS.border}`}}>
        <div style={{fontSize:11,fontWeight:700,color:COLORS.muted,textTransform:"uppercase",letterSpacing:.7,marginBottom:10}}>Inntekt per måned – {year}</div>
        <div style={{display:"flex",alignItems:"flex-end",gap:4,height:80}}>
          {jobsByMonth.map(b=>{
            const isCurrent=b.m===new Date().getMonth();
            return (
              <div key={b.m} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:3}}>
                {b.fee>0&&<div style={{fontSize:8,color:isCurrent?COLORS.accent:COLORS.muted,textAlign:"center"}}>{Math.round(b.fee/1000)}k</div>}
                <div style={{width:"100%",background:isCurrent?COLORS.accent:COLORS.green+"66",borderRadius:"3px 3px 0 0",height:`${Math.max(4,Math.round((b.fee/maxFee)*60))}px`,transition:"height 0.3s"}}/>
                <div style={{fontSize:8,color:isCurrent?COLORS.accent:COLORS.muted}}>{MONTHS[b.m]}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Receipt breakdown by category */}
      <div style={{background:COLORS.card,borderRadius:12,padding:"14px 16px",border:`1px solid ${COLORS.border}`}}>
        <div style={{fontSize:11,fontWeight:700,color:COLORS.muted,textTransform:"uppercase",letterSpacing:.7,marginBottom:10}}>Kostnader per kategori</div>
        {Object.entries(receipts.reduce((acc,r)=>{const k=r.category||"Annet";acc[k]=(acc[k]||0)+Number(r.amount||0);return acc;},{})).sort((a,b)=>b[1]-a[1]).map(([cat,amt])=>(
          <div key={cat} style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
            <div style={{flex:1}}>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:13,marginBottom:3}}>
                <span>{cat}</span><span style={{color:COLORS.accent,fontWeight:600}}>{fmtNOK(amt)}</span>
              </div>
              <div style={{height:4,background:COLORS.border,borderRadius:2}}>
                <div style={{height:"100%",background:COLORS.accent,borderRadius:2,width:`${Math.round((amt/totalRec)*100)||0}%`}}/>
              </div>
            </div>
          </div>
        ))}
        {receipts.length===0&&<div style={{color:COLORS.muted,fontSize:13}}>Ingen kvitteringer ennå.</div>}
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// MODALS
// ═════════════════════════════════════════════════════════════════════════════
function JobModal({job,onSave,onClose}) {
  const [form,setForm]=useState(job||{artist:"",venue:"",location:"",dateStart:todayStr(),dateEnd:"",status:"Forespurt",role:"FOH-mikser",fee:"",notes:""});
  const f=k=>v=>setForm(p=>({...p,[k]:v}));
  return (
    <Overlay onClose={onClose}>
      <ModalTitle>{job?.id?"Rediger jobb":"Ny jobb"}</ModalTitle>
      <Field label="Artist / band" value={form.artist} onChange={f("artist")} placeholder="Aurora"/>
      <Field label="Venue" value={form.venue} onChange={f("venue")} placeholder="Oslo Spektrum"/>
      <Field label="By" value={form.location} onChange={f("location")} placeholder="Oslo"/>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <Field label="Fra dato" type="date" value={form.dateStart} onChange={f("dateStart")}/>
        <Field label="Til dato" type="date" value={form.dateEnd}   onChange={f("dateEnd")}/>
      </div>
      <SelField label="Status" value={form.status} onChange={f("status")} options={JOB_STATUSES}/>
      <SelField label="Rolle" value={form.role} onChange={f("role")} options={["FOH-mikser","Monitor-mikser","Produksjonsansvarlig","Backline-teknikker","RF-teknikker","Annet"]}/>
      <Field label="Honorar (kr)" type="number" value={form.fee} onChange={f("fee")} placeholder="12000"/>
      <Field label="Notater" value={form.notes} onChange={f("notes")} placeholder="Lydsjekk kl 15:00…" multiline/>
      <p style={{fontSize:11,color:COLORS.muted,marginTop:4,lineHeight:1.5}}>💡 Eksporteres automatisk til <strong>Andresenlyd</strong>-kalender ved lagring.</p>
      <div style={{display:"flex",gap:8,marginTop:12}}>
        <button onClick={onClose} style={btn(COLORS.muted,true)}>Avbryt</button>
        <button onClick={()=>onSave(form)} style={btn(COLORS.accent)}>💾 Lagre + kalender</button>
      </div>
    </Overlay>
  );
}

function ReceiptModal({receipt,jobs,onSave,onClose,onUploadPhoto,hasDropbox}) {
  const [form,setForm]=useState(receipt||{jobId:"",category:"Utstyr",description:"",amount:"",date:todayStr(),photoPath:""});
  const [uploading,setUploading]=useState(false);
  const fileRef=useRef();
  const f=k=>v=>setForm(p=>({...p,[k]:v}));

  async function handlePhoto(e) {
    const file=e.target.files[0]; if(!file) return;
    setUploading(true);
    const tmpId=form.id||uid();
    const path=await onUploadPhoto(tmpId,file);
    if(path) setForm(p=>({...p,photoPath:path,id:tmpId}));
    setUploading(false);
  }

  return (
    <Overlay onClose={onClose}>
      <ModalTitle>{receipt?.id?"Rediger kvittering":"Ny kvittering"}</ModalTitle>
      <SelField label="Jobb" value={form.jobId} onChange={f("jobId")} options={["",...jobs.map(j=>j.id)]} labels={["— Ingen jobb —",...jobs.map(j=>`${j.artist} · ${fmtShort(j.dateStart)}`)]}/>
      <SelField label="Kategori" value={form.category} onChange={f("category")} options={["Utstyr","Mat","Transport","Overnatting","Parkering","Annet"]}/>
      <Field label="Beskrivelse" value={form.description} onChange={f("description")} placeholder="XLR-kabler, 10 stk"/>
      <Field label="Beløp (kr)" type="number" value={form.amount} onChange={f("amount")} placeholder="890"/>
      <Field label="Dato" type="date" value={form.date} onChange={f("date")}/>
      {/* Photo upload */}
      <div style={{marginBottom:12}}>
        <label style={{fontSize:12,color:COLORS.muted,fontWeight:600}}>📷 Bilde av kvittering</label>
        <div style={{marginTop:4,display:"flex",gap:8,alignItems:"center"}}>
          <button onClick={()=>fileRef.current?.click()} style={{...btnSm(hasDropbox?COLORS.blue:COLORS.muted)}} disabled={!hasDropbox}>
            {uploading?"Laster opp…":"Velg bilde"}
          </button>
          {!hasDropbox&&<span style={{fontSize:11,color:COLORS.muted}}>Krever Dropbox</span>}
          {form.photoPath&&<span style={{fontSize:11,color:COLORS.green}}>✅ Lastet opp</span>}
        </div>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={handlePhoto} style={{display:"none"}}/>
      </div>
      <div style={{display:"flex",gap:8,marginTop:8}}>
        <button onClick={onClose} style={btn(COLORS.muted,true)}>Avbryt</button>
        <button onClick={()=>onSave(form)} style={btn(COLORS.accent)}>Lagre</button>
      </div>
    </Overlay>
  );
}

function DriveModal({drive,jobs,onSave,onClose}) {
  const [form,setForm]=useState(drive||{jobId:"",date:todayStr(),from:"Hjemsted",to:"",km:"",purpose:"Jobb"});
  const f=k=>v=>setForm(p=>({...p,[k]:v}));
  return (
    <Overlay onClose={onClose}>
      <ModalTitle>{drive?.id?"Rediger kjøretur":"Ny kjøretur"}</ModalTitle>
      <SelField label="Tilknyttet jobb" value={form.jobId} onChange={f("jobId")} options={["",...jobs.map(j=>j.id)]} labels={["— Ingen jobb —",...jobs.map(j=>`${j.artist} · ${fmtShort(j.dateStart)}`)]}/>
      <Field label="Dato" type="date" value={form.date} onChange={f("date")}/>
      <Field label="Fra" value={form.from} onChange={f("from")} placeholder="Hjemsted"/>
      <Field label="Til" value={form.to} onChange={f("to")} placeholder="Telenor Arena"/>
      <Field label="Kilometer" type="number" value={form.km} onChange={f("km")} placeholder="34"/>
      <SelField label="Formål" value={form.purpose} onChange={f("purpose")} options={["Jobb","Varetransport","Kundemøte","Annet"]}/>
      <div style={{fontSize:12,color:COLORS.muted,marginBottom:12}}>Fradrag: <strong style={{color:COLORS.accent}}>{fmtNOK(Math.round(Number(form.km||0)*SATS))}</strong></div>
      <div style={{display:"flex",gap:8}}>
        <button onClick={onClose} style={btn(COLORS.muted,true)}>Avbryt</button>
        <button onClick={()=>onSave(form)} style={btn(COLORS.accent)}>Lagre</button>
      </div>
    </Overlay>
  );
}

function InvoiceModal({job,settings,onUpdateSettings,onClose,onExport}) {
  const [s,setS]=useState(settings);
  return (
    <Overlay onClose={onClose}>
      <ModalTitle>🧾 Faktura – {job?.artist}</ModalTitle>
      <div style={{background:COLORS.card,borderRadius:8,padding:"10px 12px",marginBottom:12,fontSize:12,color:COLORS.textSoft}}>
        <strong style={{color:COLORS.text}}>{job?.venue}</strong> · {fmtDate(job?.dateStart)}{job?.dateEnd&&job.dateEnd!==job.dateStart?` – ${fmtDate(job.dateEnd)}`:""}<br/>
        Honorar: <strong style={{color:COLORS.accent}}>{fmtNOK(job?.fee)}</strong>
      </div>
      <Field label="Firmanavn" value={s.companyName||""} onChange={v=>setS(p=>({...p,companyName:v}))} placeholder="AndresenLyd"/>
      <Field label="Adresse" value={s.address||""} onChange={v=>setS(p=>({...p,address:v}))} placeholder="Gateveien 1, 0101 Oslo"/>
      <Field label="Org.nr" value={s.orgnr||""} onChange={v=>setS(p=>({...p,orgnr:v}))} placeholder="123 456 789"/>
      <Field label="Kontonummer" value={s.bankAccount||""} onChange={v=>setS(p=>({...p,bankAccount:v}))} placeholder="1234.56.78901"/>
      <Field label="Merknad" value={s.invoiceNote||""} onChange={v=>setS(p=>({...p,invoiceNote:v}))} placeholder="Takk for samarbeidet!"/>
      <div style={{display:"flex",gap:8,marginTop:12}}>
        <button onClick={onClose} style={btn(COLORS.muted,true)}>Avbryt</button>
        <button onClick={()=>{onUpdateSettings(s);onExport(s);onClose();}} style={btn(COLORS.purple)}>📄 Last ned PDF</button>
      </div>
    </Overlay>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// UI PRIMITIVES
// ═════════════════════════════════════════════════════════════════════════════
function Overlay({children,onClose}) {
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:100,display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div onClick={e=>e.stopPropagation()} style={{background:COLORS.surface,borderRadius:"20px 20px 0 0",padding:"22px 18px",width:"100%",maxWidth:480,maxHeight:"90vh",overflowY:"auto",border:`1px solid ${COLORS.border}`,paddingBottom:"calc(22px + env(safe-area-inset-bottom))"}}>
        {children}
      </div>
    </div>
  );
}
const ModalTitle=({children})=><div style={{fontSize:18,fontWeight:700,marginBottom:14}}>{children}</div>;
const SectionLabel=({children,style:extra={}})=><div style={{fontSize:12,fontWeight:700,color:COLORS.accent,marginBottom:6,...extra}}>{children}</div>;
const Divider=()=><div style={{height:1,background:COLORS.border,margin:"14px 0"}}/>;
function Field({label,value,onChange,type="text",placeholder="",multiline=false}) {
  const s={width:"100%",background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,padding:"10px 12px",color:COLORS.text,fontSize:14,outline:"none",boxSizing:"border-box",marginTop:4};
  return (
    <div style={{marginBottom:10}}>
      <label style={{fontSize:12,color:COLORS.muted,fontWeight:600}}>{label}</label>
      {multiline
        ?<textarea rows={3} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} style={{...s,resize:"vertical"}}/>
        :<input type={type} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} style={s}/>}
    </div>
  );
}
function SelField({label,value,onChange,options,labels}) {
  return (
    <div style={{marginBottom:10}}>
      <label style={{fontSize:12,color:COLORS.muted,fontWeight:600}}>{label}</label>
      <select value={value} onChange={e=>onChange(e.target.value)} style={{width:"100%",background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,padding:"10px 12px",color:COLORS.text,fontSize:14,marginTop:4,outline:"none"}}>
        {options.map((o,i)=><option key={o} value={o}>{labels?labels[i]:o}</option>)}
      </select>
    </div>
  );
}
function Detail({label,value,accent=false,style:extra={}}) {
  return (
    <div style={extra}>
      <div style={{fontSize:11,color:COLORS.muted,marginBottom:2}}>{label}</div>
      <div style={{fontSize:13,fontWeight:600,color:accent?COLORS.accent:COLORS.text}}>{value||"–"}</div>
    </div>
  );
}
function SHd({title,count,style:extra={}}) {
  return (
    <div style={{fontSize:11,fontWeight:700,color:COLORS.muted,textTransform:"uppercase",letterSpacing:1,marginBottom:8,display:"flex",alignItems:"center",gap:8,...extra}}>
      {title}
      {count>0&&<span style={{background:COLORS.accentDim,color:COLORS.accent,borderRadius:20,padding:"2px 7px",fontSize:11}}>{count}</span>}
    </div>
  );
}
function EmptyState({icon,text}) {
  return <div style={{textAlign:"center",padding:"40px 20px",color:COLORS.muted}}><div style={{fontSize:36,marginBottom:8}}>{icon}</div><div style={{fontSize:14}}>{text}</div></div>;
}
const badgeStyle=sc=>({background:sc?.bg,color:sc?.text,fontSize:11,fontWeight:600,padding:"3px 8px",borderRadius:20,display:"inline-block"});
const btn=(color,outline=false)=>({background:outline?"transparent":color,color:outline?color:"#fff",border:`1.5px solid ${color}`,borderRadius:8,padding:"9px 16px",fontSize:13,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"});
const btnSm=(color,outline=false)=>({background:outline?"transparent":color+"22",color:outline?color:color,border:`1px solid ${color}44`,borderRadius:6,padding:"5px 10px",fontSize:12,fontWeight:600,cursor:"pointer"});
