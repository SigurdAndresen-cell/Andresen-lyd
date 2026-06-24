# 🎛️ TurnéPlan v2 – AndresenLyd

Komplett turné-manager for lydteknikere. Dropbox som database, synkronisert på tvers av alle enheter.

---

## ✨ Funksjoner v2

### 📅 Kalender
- Liste- og månedsoversikt med fargeblokker per jobb
- 5 statuser: Forespurt / Tentativ / Bekreftet / Fullført / Avlyst
- Konfliktvarsel ved overlappende datoer
- Automatisk .ics-eksport til «Andresenlyd»-kalender ved lagring

### 🧾 Kvitteringer
- Knyttet til jobb, med kategori og beløp
- 📷 Bilde av kvittering lastes opp til Dropbox
- Send kvittering på e-post direkte fra appen
- Last opp kvittering til Dropbox
- Eksport til **Excel** og **PDF** med totaloversikt

### 🚗 Kjørelogg
- Kjøreturer per jobb med fra/til og km
- Månedlig søylediagram over kjørte km
- Automatisk fradragsberegning (kr 4,90/km – statens sats 2026)
- Eksport til **Excel** og **PDF** – klar til skattemelding

### 💰 Økonomi
- Inntekt per måned (stolpediagram)
- Nettoresultat (inntekt minus kostnader)
- Kostnader fordelt per kategori med progressbar
- Pipeline-verdi (kommende ubekreftede jobber)

### 🧾 Faktura
- Generer profesjonell PDF-faktura fra fullført jobb
- Automatisk fakturanummer og forfallsdato
- Lagrer firmaopplysninger mellom fakturaer

### ☁️ Dropbox-database
- All data lagres som JSON i `/TurnéPlan/data/` i Dropbox
- Bilder lagres i `/TurnéPlan/Bilder/`
- Kvitteringstekst i `/TurnéPlan/Kvitteringer/`
- Offline-støtte via localStorage-cache
- Manuell synkroniseringsknapp i header

---

## 🚀 Deploy til Vercel

### Du trenger:
- Gratis konto på [github.com](https://github.com)
- Gratis konto på [vercel.com](https://vercel.com)

### Steg 1 – Last opp til GitHub
1. Last ned [GitHub Desktop](https://desktop.github.com)
2. **File → Add Local Repository** → velg `turnéplan`-mappen
3. Commit "første versjon" → **Push origin**

### Steg 2 – Deploy på Vercel
1. Gå til [vercel.com](https://vercel.com) → logg inn med GitHub
2. **Add New Project** → velg `turnéplan` → **Deploy**
3. Etter ~60 sek får du en URL, f.eks. `turnéplan.vercel.app`

### Steg 3 – Legg til på iPhone
1. Åpne URL-en i **Safari** på iPhone
2. Del-ikon → **«Legg til på hjemskjerm»** → **Legg til**
3. Appen åpner i fullskjerm uten nettleser-grensesnitt

### Steg 4 – Koble til Dropbox
1. Gå til [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps)
2. **Create app** → Scoped access → Full Dropbox → gi den et navn
3. Under **OAuth 2** → legg til Redirect URI: `https://din-url.vercel.app`
4. Kopier **App key**
5. I TurnéPlan → ⚙️ Innstillinger → lim inn App key → **Logg inn med Dropbox**

---

## 📦 Filstruktur

```
turnéplan/
├── index.html
├── vite.config.js
├── vercel.json
├── package.json
└── src/
    ├── main.jsx          # React-oppstart
    ├── App.jsx           # Hele appen (902 linjer)
    ├── dropboxSync.js    # Dropbox database-lag
    └── export.js         # PDF, Excel, ICS, e-post
```

## 🔧 Kjør lokalt
```bash
npm install
npm run dev
```
