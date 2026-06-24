/**
 * export.js – PDF and Excel export utilities
 * Uses jsPDF (CDN) for PDF and SheetJS for Excel
 */

// ── ICS Calendar export ───────────────────────────────────────────────────────
export function exportToCalendar(job) {
  const fmtCurrency = (n) => Number(n||0).toLocaleString("nb-NO",{style:"currency",currency:"NOK",maximumFractionDigits:0});
  const pad = (s) => String(s).replace(/-/g,"");
  const lines = [
    "BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//AndresenLyd//TurnéPlan//NO",
    "CALSCALE:GREGORIAN","METHOD:PUBLISH","X-WR-CALNAME:Andresenlyd",
    "BEGIN:VEVENT",
    `UID:${job.id}@andresenlyd`,
    `SUMMARY:🎵 ${job.artist} – ${job.venue}`,
    `DTSTART:${pad(job.dateStart)}T060000Z`,
    `DTEND:${pad(job.dateEnd||job.dateStart)}T230000Z`,
    `LOCATION:${job.location||""}`,
    `DESCRIPTION:Status: ${job.status}\\nRolle: ${job.role}\\nHonorar: ${fmtCurrency(job.fee)}\\n${job.notes||""}`,
    `STATUS:${job.status==="Bekreftet"?"CONFIRMED":job.status==="Avlyst"?"CANCELLED":"TENTATIVE"}`,
    "END:VEVENT","END:VCALENDAR",
  ];
  const blob = new Blob([lines.join("\r\n")],{type:"text/calendar;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Andresenlyd-${job.artist.replace(/\W/g,"_")}-${job.dateStart}.ics`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}

// ── Receipt mail ──────────────────────────────────────────────────────────────
export function openMailWithReceipt(receipt, job, emailTo) {
  const fmtDate = (d) => d?new Date(d+"T12:00:00").toLocaleDateString("nb-NO",{day:"2-digit",month:"short",year:"numeric"}):"";
  const fmtCurrency = (n) => Number(n||0).toLocaleString("nb-NO",{style:"currency",currency:"NOK",maximumFractionDigits:0});
  const subject = encodeURIComponent(`Kvittering: ${receipt.category} – ${job?job.artist:"Generell"} (${fmtDate(receipt.date)})`);
  const body = encodeURIComponent(
    `Kvittering registrert i TurnéPlan\n─────────────────────────\n` +
    `Beskrivelse: ${receipt.description}\nKategori:    ${receipt.category}\n` +
    `Beløp:       ${fmtCurrency(receipt.amount)}\nDato:        ${fmtDate(receipt.date)}\n` +
    (job?`Jobb:        ${job.artist} @ ${job.venue}\n`:"")+
    `─────────────────────────\nSendt fra TurnéPlan / AndresenLyd`
  );
  window.location.href = `mailto:${emailTo||""}?subject=${subject}&body=${body}`;
}

// ── Excel export (SheetJS via CDN, loaded lazily) ────────────────────────────
async function loadXLSX() {
  if (window.XLSX) return window.XLSX;
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    s.onload = () => resolve(window.XLSX);
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

export async function exportReceiptsExcel(receipts, jobs, filterJobId = null) {
  const XLSX = await loadXLSX();
  const fmtDate = (d) => d?new Date(d+"T12:00:00").toLocaleDateString("nb-NO"):"";
  const rows = receipts
    .filter(r => !filterJobId || r.jobId === filterJobId)
    .map(r => {
      const job = jobs.find(j => j.id === r.jobId);
      return {
        Dato: fmtDate(r.date),
        Beskrivelse: r.description,
        Kategori: r.category,
        "Beløp (kr)": Number(r.amount || 0),
        Jobb: job ? `${job.artist} @ ${job.venue}` : "–",
        "Jobb-dato": job ? fmtDate(job.dateStart) : "–",
      };
    })
    .sort((a,b) => a.Dato.localeCompare(b.Dato));

  const total = rows.reduce((s,r) => s + r["Beløp (kr)"], 0);
  rows.push({ Dato:"", Beskrivelse:"TOTALT", Kategori:"", "Beløp (kr)": total, Jobb:"", "Jobb-dato":"" });

  const ws = XLSX.utils.json_to_sheet(rows);
  ws["!cols"] = [{wch:12},{wch:30},{wch:15},{wch:12},{wch:30},{wch:12}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Kvitteringer");
  XLSX.writeFile(wb, `AndresenLyd-kvitteringer-${new Date().toISOString().slice(0,10)}.xlsx`);
}

export async function exportDrivesExcel(drives, jobs) {
  const XLSX = await loadXLSX();
  const fmtDate = (d) => d?new Date(d+"T12:00:00").toLocaleDateString("nb-NO"):"";
  const SATS = 4.90;
  const rows = [...drives]
    .sort((a,b) => a.date.localeCompare(b.date))
    .map(d => {
      const job = jobs.find(j => j.id === d.jobId);
      return {
        Dato: fmtDate(d.date),
        Fra: d.from,
        Til: d.to,
        "km": Number(d.km||0),
        "Fradrag (kr)": Math.round(Number(d.km||0)*SATS*100)/100,
        Formål: d.purpose,
        Jobb: job?`${job.artist} @ ${job.venue}`:"–",
      };
    });
  const totalKm = rows.reduce((s,r)=>s+r.km,0);
  const totalFradrag = Math.round(totalKm*SATS*100)/100;
  rows.push({ Dato:"",Fra:"",Til:"TOTALT","km":totalKm,"Fradrag (kr)":totalFradrag,Formål:"",Jobb:"" });

  const ws = XLSX.utils.json_to_sheet(rows);
  ws["!cols"] = [{wch:12},{wch:20},{wch:20},{wch:8},{wch:12},{wch:15},{wch:30}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Kjørelogg");
  XLSX.writeFile(wb, `AndresenLyd-kjørelogg-${new Date().toISOString().slice(0,7)}.xlsx`);
}

// ── PDF export (jsPDF via CDN, loaded lazily) ─────────────────────────────────
async function loadJsPDF() {
  if (window.jspdf) return window.jspdf.jsPDF;
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
    s.onload = () => resolve(window.jspdf.jsPDF);
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

export async function exportReceiptsPDF(receipts, jobs, filterJobId = null) {
  const jsPDF = await loadJsPDF();
  const doc = new jsPDF();
  const fmtDate = (d) => d?new Date(d+"T12:00:00").toLocaleDateString("nb-NO"):"";
  const fmtNOK = (n) => Number(n||0).toLocaleString("nb-NO",{style:"currency",currency:"NOK",maximumFractionDigits:0});
  const filtered = receipts.filter(r => !filterJobId || r.jobId === filterJobId);

  doc.setFillColor(15,17,23); doc.rect(0,0,210,297,"F");
  doc.setTextColor(249,115,22); doc.setFontSize(18); doc.setFont("helvetica","bold");
  doc.text("TurnéPlan / AndresenLyd",14,18);
  doc.setTextColor(148,163,184); doc.setFontSize(10); doc.setFont("helvetica","normal");
  doc.text(`Kvitteringsrapport · eksportert ${new Date().toLocaleDateString("nb-NO")}`,14,26);

  let y = 38;
  let grandTotal = 0;
  const byJob = {};
  filtered.forEach(r => {
    const key = r.jobId || "__ingen__";
    if (!byJob[key]) byJob[key] = [];
    byJob[key].push(r);
  });

  Object.entries(byJob).forEach(([jobId, rows]) => {
    const job = jobs.find(j => j.id === jobId);
    const jobTotal = rows.reduce((s,r)=>s+Number(r.amount||0),0);
    grandTotal += jobTotal;

    if (y > 260) { doc.addPage(); doc.setFillColor(15,17,23); doc.rect(0,0,210,297,"F"); y = 20; }
    doc.setTextColor(249,115,22); doc.setFontSize(11); doc.setFont("helvetica","bold");
    doc.text(job?`${job.artist} @ ${job.venue}`:"Generelt",14,y); y+=6;
    if (job) { doc.setTextColor(100,116,139); doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.text(fmtDate(job.dateStart),14,y); y+=5; }
    doc.setDrawColor(45,49,72); doc.line(14,y,196,y); y+=4;

    rows.sort((a,b)=>a.date.localeCompare(b.date)).forEach(r => {
      if (y>270){doc.addPage();doc.setFillColor(15,17,23);doc.rect(0,0,210,297,"F");y=20;}
      doc.setTextColor(241,245,249); doc.setFontSize(9); doc.setFont("helvetica","normal");
      doc.text(fmtDate(r.date),14,y);
      doc.text(r.description.slice(0,40),40,y);
      doc.text(r.category,145,y);
      doc.setFont("helvetica","bold"); doc.setTextColor(249,115,22);
      doc.text(fmtNOK(r.amount),196,y,{align:"right"});
      y+=6;
    });

    doc.setDrawColor(45,49,72); doc.line(14,y,196,y); y+=4;
    doc.setTextColor(249,115,22); doc.setFont("helvetica","bold"); doc.setFontSize(9);
    doc.text(`Delsum: ${fmtNOK(jobTotal)}`,196,y,{align:"right"}); y+=10;
  });

  if (y>270){doc.addPage();doc.setFillColor(15,17,23);doc.rect(0,0,210,297,"F");y=20;}
  doc.setDrawColor(249,115,22); doc.setLineWidth(0.5); doc.line(14,y,196,y); y+=6;
  doc.setTextColor(249,115,22); doc.setFontSize(13); doc.setFont("helvetica","bold");
  doc.text(`TOTALT: ${fmtNOK(grandTotal)}`,196,y,{align:"right"});

  doc.save(`AndresenLyd-kvitteringer-${new Date().toISOString().slice(0,10)}.pdf`);
}

export async function exportDrivesPDF(drives, jobs) {
  const jsPDF = await loadJsPDF();
  const doc = new jsPDF();
  const fmtDate = (d) => d?new Date(d+"T12:00:00").toLocaleDateString("nb-NO"):"";
  const fmtNOK = (n) => Number(n||0).toLocaleString("nb-NO",{style:"currency",currency:"NOK",maximumFractionDigits:0});
  const SATS = 4.90;
  const totalKm = drives.reduce((s,d)=>s+Number(d.km||0),0);
  const totalFradrag = Math.round(totalKm*SATS*100)/100;

  doc.setFillColor(15,17,23); doc.rect(0,0,210,297,"F");
  doc.setTextColor(249,115,22); doc.setFontSize(18); doc.setFont("helvetica","bold");
  doc.text("TurnéPlan / AndresenLyd",14,18);
  doc.setTextColor(148,163,184); doc.setFontSize(10); doc.setFont("helvetica","normal");
  doc.text(`Kjørelogg · ${new Date().getFullYear()} · eksportert ${new Date().toLocaleDateString("nb-NO")}`,14,26);
  doc.setTextColor(100,116,139); doc.setFontSize(9);
  doc.text(`Totalt: ${totalKm} km · Fradrag kr ${SATS}/km = ${fmtNOK(totalFradrag)}`,14,33);

  let y = 42;
  doc.setDrawColor(45,49,72); doc.line(14,y,196,y); y+=5;
  doc.setTextColor(100,116,139); doc.setFontSize(8); doc.setFont("helvetica","bold");
  doc.text("Dato",14,y); doc.text("Fra",40,y); doc.text("Til",100,y); doc.text("km",155,y); doc.text("Fradrag",196,y,{align:"right"}); y+=5;
  doc.setDrawColor(45,49,72); doc.line(14,y,196,y); y+=4;

  [...drives].sort((a,b)=>a.date.localeCompare(b.date)).forEach(d => {
    if (y>270){doc.addPage();doc.setFillColor(15,17,23);doc.rect(0,0,210,297,"F");y=20;}
    const job = jobs.find(j=>j.id===d.jobId);
    doc.setTextColor(241,245,249); doc.setFontSize(8); doc.setFont("helvetica","normal");
    doc.text(fmtDate(d.date),14,y);
    doc.text((d.from||"").slice(0,20),40,y);
    doc.text((d.to||"").slice(0,25),100,y);
    doc.setFont("helvetica","bold"); doc.text(String(d.km||0),155,y);
    doc.setTextColor(249,115,22);
    doc.text(fmtNOK(Number(d.km||0)*SATS),196,y,{align:"right"});
    if (job) { doc.setTextColor(100,116,139); doc.setFontSize(7); doc.setFont("helvetica","normal"); doc.text(job.artist,40,y+4); }
    y += (job?9:6);
  });

  doc.setDrawColor(249,115,22); doc.setLineWidth(0.5); doc.line(14,y,196,y); y+=6;
  doc.setTextColor(249,115,22); doc.setFontSize(11); doc.setFont("helvetica","bold");
  doc.text(`${totalKm} km`,155,y);
  doc.text(fmtNOK(totalFradrag),196,y,{align:"right"});
  doc.save(`AndresenLyd-kjørelogg-${new Date().toISOString().slice(0,10)}.pdf`);
}

export async function exportInvoicePDF(job, settings) {
  const jsPDF = await loadJsPDF();
  const doc = new jsPDF();
  const fmtDate = (d) => d?new Date(d+"T12:00:00").toLocaleDateString("nb-NO"):"";
  const fmtNOK = (n) => Number(n||0).toLocaleString("nb-NO",{style:"currency",currency:"NOK",maximumFractionDigits:0});
  const invoiceNr = `${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;

  doc.setFillColor(15,17,23); doc.rect(0,0,210,297,"F");
  doc.setTextColor(249,115,22); doc.setFontSize(22); doc.setFont("helvetica","bold");
  doc.text("FAKTURA",14,22);
  doc.setTextColor(241,245,249); doc.setFontSize(11);
  doc.text("AndresenLyd",14,32);
  doc.setTextColor(100,116,139); doc.setFontSize(9); doc.setFont("helvetica","normal");
  if (settings.companyName) doc.text(settings.companyName,14,39);
  if (settings.address)     doc.text(settings.address,14,45);
  if (settings.orgnr)       doc.text(`Org.nr: ${settings.orgnr}`,14,51);
  if (settings.email)       doc.text(settings.email,14,57);

  doc.setTextColor(100,116,139); doc.setFontSize(9);
  doc.text(`Fakturanr: ${invoiceNr}`,140,32);
  doc.text(`Fakturadato: ${new Date().toLocaleDateString("nb-NO")}`,140,38);
  doc.text(`Forfallsdato: ${new Date(Date.now()+14*864e5).toLocaleDateString("nb-NO")}`,140,44);

  let y = 72;
  doc.setDrawColor(45,49,72); doc.line(14,y,196,y); y+=6;
  doc.setTextColor(100,116,139); doc.setFontSize(9); doc.setFont("helvetica","bold");
  doc.text("Beskrivelse",14,y); doc.text("Beløp",196,y,{align:"right"}); y+=5;
  doc.setDrawColor(45,49,72); doc.line(14,y,196,y); y+=6;

  doc.setTextColor(241,245,249); doc.setFont("helvetica","normal");
  doc.text(`Lydtekniker – ${job.artist}`,14,y);
  doc.text(`${job.venue}, ${job.location}`,14,y+5);
  doc.setTextColor(100,116,139); doc.setFontSize(8);
  doc.text(`${fmtDate(job.dateStart)}${job.dateEnd&&job.dateEnd!==job.dateStart?` – ${fmtDate(job.dateEnd)}`:""}`,14,y+10);
  doc.setTextColor(249,115,22); doc.setFontSize(9); doc.setFont("helvetica","bold");
  doc.text(fmtNOK(job.fee),196,y+5,{align:"right"});
  y+=20;

  doc.setDrawColor(249,115,22); doc.setLineWidth(0.5); doc.line(14,y,196,y); y+=7;
  doc.setTextColor(249,115,22); doc.setFontSize(13); doc.setFont("helvetica","bold");
  doc.text(`Totalt: ${fmtNOK(job.fee)}`,196,y,{align:"right"}); y+=10;
  doc.setTextColor(100,116,139); doc.setFontSize(8); doc.setFont("helvetica","normal");
  doc.text("Merverdiavgift ikke beregnet (under beløpsgrensen / frivillig registrert)",14,y); y+=8;

  if (settings.bankAccount) {
    doc.setTextColor(241,245,249); doc.setFontSize(9); doc.setFont("helvetica","bold");
    doc.text(`Kontonummer: ${settings.bankAccount}`,14,y); y+=6;
  }
  if (settings.invoiceNote) {
    doc.setTextColor(100,116,139); doc.setFontSize(8); doc.setFont("helvetica","normal");
    doc.text(settings.invoiceNote,14,y);
  }
  doc.save(`Faktura-${invoiceNr}-${job.artist.replace(/\W/g,"_")}.pdf`);
}
