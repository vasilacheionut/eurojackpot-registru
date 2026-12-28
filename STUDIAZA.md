# STUDIAZA.md — Ghid complet pas cu pas (Examen Live)

Acest fișier îți explică **tot** ce trebuie să știi ca să poți explica și reconstrui live, linie cu linie, aplicația **Eurojackpot Registru**. Citește-l în ordine: fiecare etapă urmărește exact cum este construit proiectul din zero.

---

## Cuprins

1. [Viziunea de ansamblu (Arhitectura)](#1-viziunea-de-ansamblu-arhitectura)
2. [Pasul 1 — Inițializarea proiectului și dependențele](#2-pasul-1--inițializarea-proiectului-și-dependențele)
3. [Pasul 2 — Crearea și conectarea Firebase (Firestore + Auth)](#3-pasul-2--crearea-și-conectarea-firebase-firestore--auth)
4. [Pasul 3 — Proiectarea bazei de date și regulile de securitate (`firestore.rules`)](#4-pasul-3--proiectarea-bazei-de-date-și-regulile-de-securitate-firestorerules)
5. [Pasul 4 — Modulul partajat de validare (`src/lib/drawValidation.ts`)](#5-pasul-4--modulul-partajat-de-validare-srclibdrawvalidationts)
6. [Pasul 5 — Backend-ul Express (`server.ts`) — API public și scraper fără Playwright](#6-pasul-5--backend-ul-express-serverts--api-public-și-scraper-fără-playwright)
7. [Pasul 6 — Conectarea frontend-ului la Firebase (`src/lib/firebase.ts`)](#7-pasul-6--conectarea-frontend-ului-la-firebase-srclibfirebasets)
8. [Pasul 7 — Serviciul de date (`src/services/drawsService.ts`)](#8-pasul-7--serviciul-de-date-srcservicesdrawsservicets)
9. [Pasul 8 — Interfața React și componentele UI](#9-pasul-8--interfața-react-și-componentele-ui)
10. [Pasul 9 — Capcana reală întâlnită și cum o rezolvi (Firestore Enterprise `runQuery`)](#10-pasul-9--capcana-reală-întâlnită-și-cum-o-rezolvi-firestore-enterprise-runquery)
11. [Pasul 10 — Verificare finală și checklist pentru examen live](#11-pasul-10--verificare-finală-și-checklist-pentru-examen-live)
12. [Întrebări probabile la examen și răspunsuri scurte](#12-întrebări-probabile-la-examen-și-răspunsuri-scurte)

---

## 1. Viziunea de ansamblu (Arhitectura)

Aplicația are **3 straturi clare**:

```text
[Browser: React + TypeScript + Tailwind]
        │
        ├── Citește / scrie direct în Firestore (cu reguli firestore.rules)
        ├── Autentifică administratorul cu Google (Firebase Auth)
        └── Trimite cereri la Backend-ul Express (server.ts)
                   │
                   ├── GET /api/draws.json          (public, CORS *, citire din Firestore)
                   ├── GET /api/years-dates.json    (public, CORS *, generat din Firestore)
                   └── POST /api/sync-draws         (protejat: verifică token Firebase + admin!)
                              │
                              ├── 1. fetch JSON: media.lottoland.com/api/drawings/euroJackpot
                              ├── 2. fetch HTML: euro-jackpot.net/results (+ cheerio)
                              ├── 3. fetch HTML: euro-jackpot.net/results-archive-2012..2026
                              └── Scrie extragerile noi în Firestore prin REST :commit
```

**De ce e genială această arhitectură?**
- Nu avem nevoie de **Python**, **Playwright** sau **Chromium** (consum mare de RAM, lent, greu de găzduit).
- Folosim un singur limbaj (**TypeScript**) pe frontend, backend și validare partajată.
- Datele trăiesc într-un singur loc (**Firebase Firestore**), nu în fișiere locale pe disc care s-ar pierde la restart.
- Alte aplicații pot citi instant datele de la `/api/draws.json` și `/api/years-dates.json` cu CORS activat.

---

## 2. Pasul 1 — Inițializarea proiectului și dependențele

Dacă pornești live de la zero într-un folder gol:

```bash
npm init -y
npm install react react-dom express dotenv firebase firebase-admin cheerio lucide-react @tailwindcss/vite tailwindcss
npm install -D typescript tsx vite @vitejs/plugin-react @types/react @types/react-dom @types/express @types/node eslint @firebase/eslint-plugin-security-rules
```

**Ce rol are fiecare pachet important?**
- `react`, `react-dom` — interfața utilizatorului.
- `vite`, `@vitejs/plugin-react` — compilare rapidă frontend și middleware de dev.
- `express` — server HTTP pentru rutele `/api/*` și servirea aplicației.
- `tsx` — rulează direct `server.ts` în Node.js fără pas de compilare manual în dev.
- `firebase` — **Client SDK** (rulează în browser: Google Auth + citire/scriere Firestore).
- `firebase-admin` — **Admin SDK** (folosit **strict** pe server pentru `verifyIdToken()` — nu cere roluri IAM!).
- `cheerio` — parsează HTML static exact ca jQuery (`$('.bright-box.results')`, `$('table tr')`).
- `dotenv` — încarcă variabile din `.env` (`process.env`).
- `lucide-react` — pictograme vectoriale curate.
- `@tailwindcss/vite`, `tailwindcss` — stilizare utility-first Tailwind v4 (`@import "tailwindcss";`).

În `package.json`, scripturile esențiale sunt:
```json
"scripts": {
  "dev": "tsx server.ts",
  "build": "vite build",
  "start": "node server.ts",
  "lint": "tsc --noEmit"
}
```
> **Explică la examen:** `type: "module"` în `package.json` activează modulele ES (`import`/`export`), iar `allowImportingTsExtensions: true` în `tsconfig.json` ne permite să scriem `import ... from './src/lib/drawValidation.ts'` atât în `server.ts`, cât și în browser.

---

## 3. Pasul 2 — Crearea și conectarea Firebase (Firestore + Auth)

### Cum se conectează baza de date (în Console Firebase sau prin AI Studio):
1. Creezi/provisionezi un proiect Firebase (`cogent-builder-wm2sj`).
2. Activezi **Authentication → Google Sign-In**.
3. Creezi o bază de date **Cloud Firestore** (în proiectul nostru baza are ID-ul `ai-studio-2f848f8e-4a73-45e2-aafc-44713066e9cd`, **NU** `(default)`!).
4. Salvezi configurația publică în `firebase-applet-config.json`:
```json
{
  "projectId": "cogent-builder-wm2sj",
  "appId": "1:...:web:...",
  "apiKey": "AIza...",
  "authDomain": "cogent-builder-wm2sj.firebaseapp.com",
  "firestoreDatabaseId": "ai-studio-2f848f8e-4a73-45e2-aafc-44713066e9cd",
  "storageBucket": "cogent-builder-wm2sj.firebasestorage.app",
  "messagingSenderId": "..."
}
```

> **Atenție critică de examen!**
> Când inițializezi Firestore și baza are un ID personalizat (nu `(default)`), **TREBUIE** să dai al doilea parametru la `getFirestore()`:
> ```ts
> export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
> ```
> Dacă uiți al doilea parametru, aplicația se conectează la `(default)` care nu există sau este goală și vei primi erori!

### Despre Firebase Starter Tier vs. proiect propriu cu IAM
Pe proiectele **Starter Tier** (create din AI Studio), serverul Node.js **nu** poate folosi `firebase-admin` pentru citire/scriere Firestore (pentru că nu are cont de serviciu cu rol IAM).
**Soluția curată pe care am implementat-o:**
1. Pe server verificăm identitatea cu `adminAuth.verifyIdToken(idToken)` — aceasta **NU** are nevoie de IAM!
2. Pentru citire publică (`GET /api/draws.json` și `GET /api/years-dates.json`), serverul apelează direct **Firestore REST API** (`:runQuery`).
3. Pentru scriere (`POST /api/sync-draws`), serverul trimite **propriul token Bearer al adminului** la **Firestore REST API** (`:commit`). Astfel, **regulile `firestore.rules` validează fiecare scriere** exact ca și cum ar veni din client!

---

## 4. Pasul 3 — Proiectarea bazei de date și regulile de securitate (`firestore.rules`)

### Modelul de date (NoSQL document-oriented)
- **Colecția:** `draws`
- **ID-ul documentului:** data în format ISO `YYYY-MM-DD` (ex. `2026-12-25`).
  - *De ce ISO?* Pentru că:
    1. Previne **automat** duplicatele (nu pot exista două documente cu același ID `2026-12-25`).
    2. Sortează cronologic **corect** ca string (`"2026-12-25" > "2026-01-02"`). Formatul `"25.12.2026"` s-ar sorta greșit alfabetic!
- **Câmpurile exacte per document:**
  - `year`: `int` (ex. `2026`)
  - `date`: `string` (`DD.MM.YYYY`, ex. `"25.12.2026"`)
  - `mainNumbers`: `list` de **exact 5 int-uri** unice între `1` și `50`, sortate crescător
  - `euroNumbers`: `list` de **exact 2 int-uri** unice între `1` și `12`, sortate crescător
  - `source`: `"auto" | "manual" | "import"`
  - `updatedAt`: `timestamp` (`serverTimestamp()` / `REQUEST_TIME`)

### Citirea și înțelegerea fișierului `firestore.rules` linie cu linie

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // 1. Default-deny: orice nu este permis explicit mai jos este BLOCAT
    match /{document=**} {
      allow read, write: if false;
    }

    // 2. Verificări de autentificare
    function isSignedIn() {
      return request.auth != null;
    }

    // OBLIGATORIU: verificăm email_verified == true ca să blocăm email spoofing!
    function isEmailVerified() {
      return isSignedIn() && request.auth.token.email_verified == true;
    }

    // DOAR acest cont Google unic este administrator!
    function isAdmin() {
      return isEmailVerified() && request.auth.token.email == 'writecenter.info@gmail.com';
    }
```

**Truc matematic elegant pentru validarea array-urilor în `firestore.rules`:**
Firestore Rules nu are bucle `for`. Cum garantăm că cele 5 numere sunt unice, sortate crescător și între 1 și 50?
```javascript
function isValidMainNumbers(nums) {
  return nums is list
    && nums.size() == 5
    && nums[0] is int && nums[1] is int && nums[2] is int && nums[3] is int && nums[4] is int
    && nums[0] >= 1 && nums[4] <= 50
    && nums[0] < nums[1]
    && nums[1] < nums[2]
    && nums[2] < nums[3]
    && nums[3] < nums[4];
}
```
Dacă `nums[0] < nums[1] < nums[2] < nums[3] < nums[4]` și `nums[0] >= 1` și `nums[4] <= 50`, este **matematic imposibil** să existe duplicate, numere nesortate sau valori în afara intervalului!

**Cum blocăm câmpurile false („shadow fields”)?**
```javascript
data.keys().hasAll(['year', 'date', 'mainNumbers', 'euroNumbers', 'source', 'updatedAt'])
&& data.keys().hasOnly(['year', 'date', 'mainNumbers', 'euroNumbers', 'source', 'updatedAt'])
```
- `hasAll` obligă să fie prezente toate câmpurile necesare.
- `hasOnly` interzice adăugarea oricărui câmp extra (ex. `isAdmin: true`, `hack: 123`).

**Cum legăm ID-ul documentului de `date` și `year`?**
```javascript
function isoMatchesDisplayDate(drawId, displayDate, yearVal) {
  let parts = drawId.split('-');
  return parts.size() == 3
    && displayDate == (parts[2] + '.' + parts[1] + '.' + parts[0])
    && int(parts[0]) == yearVal;
}
```
Astfel, nimeni nu poate salva în `/draws/2026-12-25` o dată diferită precum `"01.01.2020"`!

**Cum validăm timestamp-ul de server?**
```javascript
data.updatedAt == request.time
```
Clientul nu poate minți data ultimei modificări — trebuie să trimită `serverTimestamp()` (sau `setToServerValue: "REQUEST_TIME"` din REST API).

**Permisiunile finale pe `/draws/{drawId}`:**
- `allow get: if isValidDrawId(drawId);` — citire publică (validăm formatul ID-ului ca protecție împotriva ID-urilor malformate).
- `allow list: if true;` — citire publică a listei (pentru aplicația principală și `/api/draws.json`).
- `allow create` / `allow update` / `allow delete` — **DOAR `isAdmin()`**, cu `isValidDraw(...)`, iar la `update` câmpurile `year` și `date` rămân imuabile (`incoming().year == existing().year && incoming().date == existing().date`).

---

## 5. Pasul 4 — Modulul partajat de validare (`src/lib/drawValidation.ts`)

De ce punem validarea într-un fișier separat folosit **și de `server.ts`, și de React**?
**Principiul Single Source of Truth**: aceleași reguli se aplică:
1. în browser (formular manual + import JSON),
2. pe server (când extrage date de pe `lottoland` / `euro-jackpot.net` + când servește `/api/draws.json`).

**Funcțiile cheie:**
- `isRealCalendarDate(year, month, day)`: construiește `new Date(Date.UTC(year, month - 1, day))` și verifică că nu a făcut overflow (ex. `31.02.2026` ar deveni `03.03.2026`, deci e respinsă!).
- `validateDrawPayload(input)`:
  - Verifică formatul `DD.MM.YYYY` prin regex: `^(0[1-9]|[12][0-9]|3[01])\.(0[1-9]|1[0-2])\.[0-9]{4}$`.
  - Verifică potrivirea `year` cu anul din `date`.
  - Verifică exact 5 `mainNumbers` întregi unice `1..50`, le sortează crescător.
  - Verifică exact 2 `euroNumbers` întregi unice `1..12`, le sortează crescător.
  - Returnează `{ valid: true, normalized: { id: "YYYY-MM-DD", year, date, mainNumbers, euroNumbers } }`.
- `formatDrawExportJson(draws)`: sortează descrescător după `id` și păstrează strict `{ year, date, mainNumbers, euroNumbers }`.
- `formatYearsDatesExportJson(draws)`: construiește `{ years: [{ year: 2012, dates: [...] }, ...] }` (ani crescător, date crescător în fiecare an) — înlocuiește exact `years-dates.json` din vechiul script Python!
- `validateDrawsIntegrity(draws)`: verifică duplicate de dată, înregistrări invalide și **streak-uri de 3+ extrageri consecutive cu numere identice** (portat direct din `validate_draws.py`!).

---

## 6. Pasul 5 — Backend-ul Express (`server.ts`) — API public și scraper fără Playwright

### 6.1. Inițializare și securitate de bază
```ts
const firebaseConfig = loadFirebaseConfig();
const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const ADMIN_EMAIL = 'writecenter.info@gmail.com';

const adminApp = getApps().length ? getApp() : initializeApp({ projectId: PROJECT_ID });
const adminAuth = getAuth(adminApp);
```
- `getApps().length ? getApp() : initializeApp(...)` previne eroarea „duplicate app” la reîncărcări.
- `app.disable('x-powered-by')` ascunde headerul `X-Powered-By: Express`.
- `express.json({ limit: '256kb' })` limitează dimensiunea body-ului.

### 6.2. Rutele publice (cu CORS și cache scurt)
- `OPTIONS /api/draws.json` și `OPTIONS /api/years-dates.json` → răspund `204` cu headere CORS.
- `GET /api/draws.json`:
  - Setează `Access-Control-Allow-Origin: *` și `Cache-Control: public, max-age=60, s-maxage=60, stale-while-revalidate=120`.
  - Apelează `fetchAllPublicDraws()` (care folosește Firestore REST `:runQuery` cu paginare `limit: 500` și `startAt`).
  - Returnează `{ draws: [...] }`.
- `GET /api/years-dates.json`:
  - Aceleași headere CORS și cache.
  - Transformă lista din Firestore cu `formatYearsDatesExportJson(draws)`.

### 6.3. Ruta protejată `POST /api/sync-draws`
Pașii exacți executați la fiecare apel:
1. **Extrage token-ul Bearer** din `req.headers.authorization`. Dacă lipsește → `401 Unauthorized`.
2. **Verifică criptografic token-ul** cu `await adminAuth.verifyIdToken(idToken)`. Dacă e fals/expirat → `401`.
3. **Verifică rolul de administrator**: `isCallerAdmin(decoded.email, decoded.email_verified === true)` — trebuie să fie exact `writecenter.info@gmail.com` **cu email verificat**. Altfel → `403 Forbidden`.
4. **Determină modul cerut** (`mode`):
   - `'current'` (implicit): anul curent.
   - `'all'`: toți anii din `2012` până la anul curent (`currentYear`).
   - `'years'`: listă de ani validați strict ca întregi `2012 <= y <= currentYear` (protecție SSRF — utilizatorul nu poate trimite URL-uri arbitrare!).
5. **Colectează date reale din sursele HTTP fixe** (`fetch` cu `User-Agent` standard și `AbortSignal.timeout(10000)`):
   - **Sursa 1 (JSON principal):** `https://media.lottoland.com/api/drawings/euroJackpot` — citește `data.last` (`date.day`, `date.month`, `date.year`, `numbers`, `euroNumbers`).
   - **Sursa 2 (HTML static — ultimele 10):** `https://www.euro-jackpot.net/results` — parsează cu `cheerio` fiecare `.bright-box.results` (`ul.balls li.ball` și `ul.balls li.euro`, data din `href="/results/DD-MM-YYYY"`).
   - **Sursa 3 (HTML static — arhivă anuală):** `https://www.euro-jackpot.net/results-archive-${year}` — procesează câte 5 ani simultan (`Promise.all` în loturi) și parsează fiecare `table tr`.
   - Deduplicare în `Map<string, ParsedDraw>` (cheie = ID ISO `YYYY-MM-DD`). Prioritate are `lottoland`.
   - Dacă **toate** sursele eșuează (`mergedById.size === 0`) → returnează HTTP `502` cu detalii reale (NICIO dată fictivă!).
6. **Citește doar ID-urile existente** din Firestore (`fetchExistingDrawIds()` folosește `select: { fields: [{ fieldPath: 'year' }] }` pentru a economisi lățime de bandă).
7. **Filtrează strict extragerile noi**: `candidates.filter((d) => !existingIds.has(d.id))`.
8. **Salvează în Firestore prin REST `:commit`** (loturi de 200 de scrieri):
   - Folosește `Authorization: Bearer ${idToken}` (token-ul adminului).
   - `currentDocument: { exists: false }` garantează că nu suprascrie nimic existent.
   - `updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]` declanșează timestamp-ul de server validat de `firestore.rules`.
9. **Returnează raportul JSON** cu `primarySourceUsed`, `addedCount`, `skippedExistingCount`, `yearStats`, `sources` și primele 10 extrageri noi adăugate.

### 6.4. Integrarea Vite (dev) vs. `dist/` (producție)
- Dacă `NODE_ENV !== 'production'`: pornește Vite în `middlewareMode: true` și montează `app.use(vite.middlewares)`.
- Dacă `NODE_ENV === 'production'`: servește fișierele statice din `dist/` și trimite `dist/index.html` pentru orice rută care nu începe cu `/api/`.
- Serverul ascultă pe `0.0.0.0:3000`.

---

## 7. Pasul 6 — Conectarea frontend-ului la Firebase (`src/lib/firebase.ts`)

1. `initializeApp(firebaseConfig)` pornește aplicația Firebase.
2. `export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);` conectează **baza de date corectă**.
3. `export const auth = getAuth(app);` și `googleProvider.setCustomParameters({ prompt: 'select_account' });` — forțează afișarea selectorului de cont Google ca să poți alege ușor contul `writecenter.info@gmail.com`.
4. `handleFirestoreError(error, operationType, path)` împachetează orice eroare Firestore într-un obiect JSON structurat (cu `operationType`, `path` și `authInfo`) pentru depanare rapidă.
5. `testConnection()` verifică conectivitatea la boot folosind `getDocFromServer(doc(db, 'test', 'connection'))`.

---

## 8. Pasul 7 — Serviciul de date (`src/services/drawsService.ts`)

Acest fișier izolează **toate** apelurile către Firestore și backend ca să nu avem logică de baze de date în componentele React:
- `checkUserIsAdmin(user)`: verifică `user.emailVerified && user.email.toLowerCase() === ADMIN_EMAIL`.
- `loadAllDrawsFromFirestore()`: folosește `getDocs` cu `orderBy(documentId(), 'desc')`, `limit(500)` și cursor `startAfter(cursor)` (astfel funcționează și cu 1.000+ sau 5.000+ extrageri fără să atingă limite).
- `createDrawInFirestore(input, existingIds)`: validează strict, verifică să nu existe duplicat, apelează `setDoc` cu `serverTimestamp()`.
- `updateDrawInFirestore(...)`: validează strict, verifică să nu se schimbe ID-ul/data, apelează `updateDoc` cu `serverTimestamp()`.
- `deleteDrawFromFirestore(drawId)`: șterge documentul cu `deleteDoc`.
- `analyzeImportJson(rawJson, existingIds)`: analizează un fișier JSON încărcat de utilizator înainte de scriere (arată câte sunt noi, câte duplicate în fișier, câte există deja în Firestore și câte invalide).
- `importDrawsInBatches(preview, onProgress)`: folosește `writeBatch(db)` în loturi de câte **400** de documente (sub limita maximă Firestore de 500 operații per batch!) și raportează progresul real.
- `triggerAutoSync(user, options)`: ia token-ul proaspăt cu `await user.getIdToken()` și face `POST /api/sync-draws` cu header `Authorization: Bearer <idToken>`.

---

## 9. Pasul 8 — Interfața React și componentele UI

- **`src/App.tsx`**:
  - Subscriere la `onAuthStateChanged(auth, ...)` + `adminChecked` pentru a controla exact cele **3 stări de acces**:
    1. **Neautentificat (`!user`)**: vede doar ecranul de **Autentificare Google** (nu se încarcă date în interfață, iar la deconectare starea locală se golește).
    2. **Alt cont Google autentificat (`user && !isAdmin`)**: vede dashboard-ul complet în modul **doar citire și export** (cu banner informativ galben și toate acțiunile de scriere blocate).
    3. **Administrator verificat (`user && isAdmin` — `writecenter.info@gmail.com`)**: acces complet (sincronizare, adăugare, editare, ștergere, import JSON).
  - *Notă importantă*: API-urile `/api/draws.json` și `/api/years-dates.json` rămân publice cu CORS `*` ca să poată citi aplicația externă (`eurojackpot-tsx`). `years-dates.json` este păstrat doar pentru compatibilitate (în vechiul `scraper.py` cu Playwright era necesar ca să țină minte datele din dropdown-urile Angular).
  - Autentificare cu `signInWithPopup(auth, googleProvider)` (ideal în iframe și SPA).
  - Stare `draws`, `filteredDraws` (filtrare `useMemo` după an și căutare dată), paginare `50 rânduri/pagină`.
  - Strip KPI cu 4 coloane: Total extrageri, Prima extragere, Ultima extragere, Verificare integritate (`validateDrawsIntegrity`).
  - Toolbar cu „Actualizează automat extrageri” (`current`), „Toată arhiva (2012–2026)” (`all`) și „Adaugă manual”.
  - Tabel responsive (desktop) + carduri stivuite (mobil) + modal de confirmare pentru ștergere (fără `window.confirm`!).
- **`src/components/DrawBalls.tsx`**: afișează cele 5 bile principale (slate/negru) și cele 2 bile Euro (amber/auriu) cu `font-mono tabular-nums` și `pad2()`.
- **`src/components/DrawFormModal.tsx`**: modal unic pentru `create` și `edit`, cu `<input type="date">` sincronizat cu formatul `DD.MM.YYYY`, previzualizare live a bilelor sortate și erori inline în limba română.
- **`src/components/SyncReportPanel.tsx`**: afișează diagnosticul pe fiecare sursă (`lottoland`, `euro-jackpot.net/results`, arhive anuale) + grila de rezultate pe fiecare an + ultimele extrageri adăugate.
- **`src/components/ImportExportSection.tsx`**: import `draws.json` în 2 pași (previzualizare → confirmare batch cu bară de progres), export 1-click `draws.json` și `years-dates.json`, plus blocul **API JSON Public** cu copiere URL și previzualizare JSON.
- **`src/components/ErrorBoundary.tsx`**: prinde erorile neașteptate din arborele React și afișează un mesaj curat cu buton de reîncărcare.

---

## 10. Pasul 9 — Capcana reală întâlnită și cum o rezolvi (Firestore Enterprise `runQuery`)

Acesta este un punct excelent de menționat la examen:
- În **Firestore Enterprise Edition**, apelul REST simplu neautentificat `GET .../documents/draws?pageSize=10` returnează **`403 PERMISSION_DENIED`**, chiar dacă `allow list: if true;` este activ!
- **Soluția:** folosirea endpoint-ului **`POST .../documents:runQuery`** cu `structuredQuery`:
  ```json
  {
    "structuredQuery": {
      "from": [{ "collectionId": "draws" }],
      "orderBy": [{ "field": { "fieldPath": "__name__" }, "direction": "DESCENDING" }],
      "limit": 500
    }
  }
  ```
- Pentru paginarea peste 500 de documente se trimite `startAt: { values: [{ referenceValue: lastDocName }], before: false }`.
- În plus, pentru verificarea ID-urilor existente adăugăm `select: { fields: [{ fieldPath: "year" }] }`, reducând mult volumul de date transferate.

---

## 11. Pasul 10 — Verificare finală și checklist pentru examen live

1. **Verifică TypeScript:** `npm run lint` → 0 erori.
2. **Verifică build-ul frontend:** `npm run build` → `Build succeeded`.
3. **Verifică regulile Firestore:** `npx eslint firestore.rules` → 0 erori.
4. **Verifică live API-ul public:**
   ```bash
   curl -i http://127.0.0.1:3000/api/draws.json
   curl -i http://127.0.0.1:3000/api/years-dates.json
   ```
   Trebuie să returneze `HTTP 200 OK` și headerul `Access-Control-Allow-Origin: *`.
5. **Verifică protecția rutei admin:**
   ```bash
   curl -i -X POST http://127.0.0.1:3000/api/sync-draws
   ```
   Fără token trebuie să returneze **`HTTP 401 Unauthorized`**.
6. **Testează în browser cu două conturi Google:**
   - Cu **alt cont** (ex. `vasilacheorionut@gmail.com`) → butoanele de modificare sunt blocate, apare „Acces doar citire”, iar chiar dacă cineva încearcă din DevTools să scrie în Firestore sau să cheme `POST /api/sync-draws`, este respins (`403` / `PERMISSION_DENIED`).
   - Cu **`writecenter.info@gmail.com`** → apare „Administrator verificat”, toate acțiunile funcționează.

---

## 12. Întrebări probabile la examen și răspunsuri scurte

- **De ce ai folosit `YYYY-MM-DD` ca ID și nu `DD.MM.YYYY`?**
  > Pentru unicitate automată (zero duplicate) și sortare lexicografică exactă cronologică.
- **Dacă cineva dezactivează `disabled` din Inspect Element pe butonul „Actualizează automat extrageri”, poate modifica baza de date?**
  > **Nu.** UI-ul este doar pentru confort vizual; protecția reală este în **server** (`verifyIdToken` + verificare `email_verified && email === 'writecenter.info@gmail.com'`) și în **Firestore Rules** (`isAdmin()` + validarea strictă a schemei).
- **De ce nu folosești Playwright în backend?**
  > `eurojackpot.com` este o aplicație Angular (necesită Chromium), dar `media.lottoland.com` oferă JSON direct și `euro-jackpot.net` servește HTML static pe care `cheerio` îl parsează în milisecunde cu consum minim de memorie.
- **Cum eviți depășirea limitei de scriere la importul a 1.000+ extrageri?**
  > Împart scrierile în loturi (`writeBatch`) de câte 400 de documente (sub limita Firestore de 500 per batch) și omit automat ID-urile care există deja în colecție.
- **De ce ai verificat `email_verified == true`?**
  > Fără această verificare, pe un provider care nu confirmă adresa, un atacator ar putea încerca să se înregistreze cu un email neconfirmat identic cu cel de admin (email spoofing).
- **Cum garantezi că nu intră date invalide sau câmpuri false în Firestore?**
  > Prin validare pe 3 straturi: în formularul React (`drawValidation.ts`), pe server (`server.ts`) și în `firestore.rules` (`hasAll`, `hasOnly`, regex pe `date` și ID, `nums[0] < nums[1] < ...`, `updatedAt == request.time`).
