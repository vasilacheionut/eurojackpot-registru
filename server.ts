import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  formatDisplayDate,
  formatIsoDate,
  formatYearsDatesExportJson,
  isRealCalendarDate,
  validateDrawPayload,
  type EurojackpotDrawInput,
} from './src/lib/drawValidation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();
const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const ADMIN_EMAIL = 'writecenter.info@gmail.com';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents`;

const adminApp = getApps().length ? getApp() : initializeApp({ projectId: PROJECT_ID });
const adminAuth = getAuth(adminApp);

const FETCH_TIMEOUT_MS = 10_000;
const STANDARD_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const LOTTOLAND_URL = 'https://media.lottoland.com/api/drawings/euroJackpot';
const EUROJACKPOT_NET_RESULTS_URL = 'https://www.euro-jackpot.net/results';

const MONTHS_EN: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

interface ParsedDraw extends EurojackpotDrawInput {
  id: string;
  sourceName: 'lottoland' | 'euro-jackpot.net';
}

interface SourceStatus {
  id: 'lottoland' | 'euro-jackpot.net/results' | 'euro-jackpot.net/archive';
  label: string;
  url: string;
  ok: boolean;
  httpStatus?: number;
  parsedCount: number;
  year?: number;
  error?: string;
}

interface YearSyncStat {
  year: number;
  fetchedCount: number;
  addedCount: number;
  archiveOk: boolean;
}

interface FirestoreFieldValue {
  integerValue?: string;
  doubleValue?: number;
  stringValue?: string;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreFieldValue[] };
}

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreFieldValue>;
}

function getIntFromField(val?: FirestoreFieldValue): number | null {
  if (!val) return null;
  if (typeof val.integerValue === 'string') {
    const n = Number(val.integerValue);
    return Number.isInteger(n) ? n : null;
  }
  if (typeof val.doubleValue === 'number' && Number.isInteger(val.doubleValue)) {
    return val.doubleValue;
  }
  return null;
}

function parseFirestoreDrawDoc(doc: FirestoreDocument): (EurojackpotDrawInput & { id: string }) | null {
  const fields = doc.fields;
  if (!fields) return null;
  const year = getIntFromField(fields.year);
  const date = fields.date?.stringValue;
  const mainNumbers = (fields.mainNumbers?.arrayValue?.values ?? [])
    .map((v) => getIntFromField(v))
    .filter((n): n is number => n !== null);
  const euroNumbers = (fields.euroNumbers?.arrayValue?.values ?? [])
    .map((v) => getIntFromField(v))
    .filter((n): n is number => n !== null);

  const check = validateDrawPayload({ year, date, mainNumbers, euroNumbers });
  if (!check.valid || !check.normalized) return null;
  return check.normalized;
}

class FirestoreApiError extends Error {
  status: number;
  quotaExceeded: boolean;

  constructor(status: number, message: string, quotaExceeded = false) {
    super(message);
    this.name = 'FirestoreApiError';
    this.status = status;
    this.quotaExceeded = quotaExceeded;
  }
}

const QUOTA_EXCEEDED_MESSAGE =
  'Cota zilnică gratuită Firebase Firestore a fost atinsă (HTTP 429 · RESOURCE_EXHAUSTED). Limita se resetează automat a doua zi (miezul nopții, ora Pacificului).';

const DRAWS_CACHE_TTL_MS = 5 * 60 * 1000;
let drawsCache: { data: (EurojackpotDrawInput & { id: string })[]; fetchedAt: number } | null = null;
let inflightDrawsPromise: Promise<(EurojackpotDrawInput & { id: string })[]> | null = null;

function parseFirestoreError(status: number, rawBody: string, contextLabel: string): FirestoreApiError {
  let detail = '';
  let rpcStatus = '';

  try {
    const parsed = JSON.parse(rawBody) as unknown;
    const errObj = Array.isArray(parsed)
      ? (parsed[0] as { error?: { message?: string; status?: string } } | undefined)?.error
      : (parsed as { error?: { message?: string; status?: string } } | null)?.error;
    if (errObj?.message) detail = errObj.message;
    if (errObj?.status) rpcStatus = errObj.status;
  } catch {
    detail = rawBody.replace(/\s+/g, ' ').trim().slice(0, 180);
  }

  const quotaExceeded =
    status === 429 ||
    rpcStatus === 'RESOURCE_EXHAUSTED' ||
    /quota exceeded|resource_exhausted/i.test(detail);

  if (quotaExceeded) {
    return new FirestoreApiError(429, QUOTA_EXCEEDED_MESSAGE, true);
  }

  const suffix = detail ? `: ${detail}` : '';
  return new FirestoreApiError(status, `${contextLabel} (HTTP ${status})${suffix}`, false);
}

async function fetchAllPublicDraws(): Promise<(EurojackpotDrawInput & { id: string })[]> {
  const results: (EurojackpotDrawInput & { id: string })[] = [];
  const pageSize = 500;
  let lastDocName: string | null = null;
  const maxPages = 20;

  for (let page = 0; page < maxPages; page++) {
    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId: 'draws' }],
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'DESCENDING' }],
      limit: pageSize,
    };
    if (lastDocName) {
      structuredQuery.startAt = {
        values: [{ referenceValue: lastDocName }],
        before: false,
      };
    }

    const res = await fetch(`${FIRESTORE_BASE}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw parseFirestoreError(res.status, body, 'Citirea extragerilor din Firestore a eșuat');
    }

    const rows = (await res.json()) as Array<{ document?: FirestoreDocument }>;
    const docs = rows.map((r) => r.document).filter((d): d is FirestoreDocument => Boolean(d));
    for (const doc of docs) {
      const parsed = parseFirestoreDrawDoc(doc);
      if (parsed) {
        results.push(parsed);
      }
    }

    if (docs.length < pageSize) break;
    lastDocName = docs[docs.length - 1].name;
  }

  results.sort((a, b) => b.id.localeCompare(a.id));
  return results;
}

async function getCachedPublicDraws(): Promise<{
  draws: (EurojackpotDrawInput & { id: string })[];
  cacheState: 'hit' | 'miss' | 'stale';
}> {
  const now = Date.now();
  if (drawsCache && now - drawsCache.fetchedAt < DRAWS_CACHE_TTL_MS) {
    return { draws: drawsCache.data, cacheState: 'hit' };
  }

  if (!inflightDrawsPromise) {
    inflightDrawsPromise = fetchAllPublicDraws()
      .then((fresh) => {
        drawsCache = { data: fresh, fetchedAt: Date.now() };
        return fresh;
      })
      .finally(() => {
        inflightDrawsPromise = null;
      });
  }

  try {
    const fresh = await inflightDrawsPromise;
    return { draws: fresh, cacheState: 'miss' };
  } catch (err) {
    if (drawsCache) {
      console.warn('[Firestore cache] Serving stale draws after refresh failure:', err instanceof Error ? err.message : err);
      return { draws: drawsCache.data, cacheState: 'stale' };
    }
    throw err;
  }
}

function mergeIntoDrawsCache(newDraws: ParsedDraw[]): void {
  if (!drawsCache || newDraws.length === 0) return;
  const byId = new Map(drawsCache.data.map((d) => [d.id, d]));
  for (const d of newDraws) {
    byId.set(d.id, {
      id: d.id,
      year: d.year,
      date: d.date,
      mainNumbers: d.mainNumbers,
      euroNumbers: d.euroNumbers,
    });
  }
  drawsCache = {
    data: Array.from(byId.values()).sort((a, b) => b.id.localeCompare(a.id)),
    fetchedAt: Date.now(),
  };
}

async function fetchExistingIdsForCandidates(candidateIds: string[], idToken: string): Promise<Set<string>> {
  const existing = new Set<string>();
  const validIds = candidateIds.filter((id) => /^\d{4}-\d{2}-\d{2}$/.test(id));
  if (validIds.length === 0) return existing;

  const baseDocPath = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/draws`;
  const chunkSize = 100;

  for (let i = 0; i < validIds.length; i += chunkSize) {
    const chunk = validIds.slice(i, i + chunkSize);
    const res = await fetch(`${FIRESTORE_BASE}:batchGet`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        documents: chunk.map((id) => `${baseDocPath}/${id}`),
        mask: { fieldPaths: ['year'] },
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw parseFirestoreError(res.status, body, 'Citirea ID-urilor existente din Firestore a eșuat');
    }

    const rows = (await res.json()) as Array<{ found?: FirestoreDocument; missing?: string }>;
    for (const row of rows) {
      if (row.found?.name) {
        const parts = row.found.name.split('/');
        const docId = parts[parts.length - 1];
        if (docId) existing.add(docId);
      }
    }
  }

  return existing;
}

async function commitNewDrawsAsCaller(draws: ParsedDraw[], idToken: string): Promise<void> {
  const chunkSize = 200;
  const baseDocPath = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/draws`;

  for (let i = 0; i < draws.length; i += chunkSize) {
    const chunk = draws.slice(i, i + chunkSize);
    const writes = chunk.map((draw) => ({
      update: {
        name: `${baseDocPath}/${draw.id}`,
        fields: {
          year: { integerValue: String(draw.year) },
          date: { stringValue: draw.date },
          mainNumbers: {
            arrayValue: {
              values: draw.mainNumbers.map((n) => ({ integerValue: String(n) })),
            },
          },
          euroNumbers: {
            arrayValue: {
              values: draw.euroNumbers.map((n) => ({ integerValue: String(n) })),
            },
          },
          source: { stringValue: 'auto' },
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [
        {
          fieldPath: 'updatedAt',
          setToServerValue: 'REQUEST_TIME',
        },
      ],
    }));

    const res = await fetch(`${FIRESTORE_BASE}:commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ writes }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw parseFirestoreError(res.status, body, 'Salvarea în Firestore a eșuat');
    }
  }
}

function parseEnglishDateText(text: string): { year: number; month: number; day: number } | null {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const match = cleaned.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = MONTHS_EN[match[2].toLowerCase()];
  const year = Number(match[3]);
  if (!month || !isRealCalendarDate(year, month, day)) return null;
  return { year, month, day };
}

function parseHrefDate(href?: string): { year: number; month: number; day: number } | null {
  if (!href) return null;
  const match = href.match(/\/results\/(\d{2})-(\d{2})-(\d{4})/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (!isRealCalendarDate(year, month, day)) return null;
  return { year, month, day };
}

async function fetchFromLottoland(): Promise<{ status: SourceStatus; draws: ParsedDraw[] }> {
  const status: SourceStatus = {
    id: 'lottoland',
    label: 'lottoland (JSON)',
    url: LOTTOLAND_URL,
    ok: false,
    parsedCount: 0,
  };
  const draws: ParsedDraw[] = [];

  try {
    const res = await fetch(LOTTOLAND_URL, {
      method: 'GET',
      headers: {
        'User-Agent': STANDARD_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    status.httpStatus = res.status;

    if (!res.ok) {
      status.error = `Răspuns HTTP ${res.status}`;
      return { status, draws };
    }

    const data = (await res.json()) as Record<string, unknown>;
    const candidates: unknown[] = [];
    if (data.last) candidates.push(data.last);
    if (data.previous) candidates.push(data.previous);
    if (Array.isArray(data.lastDraws)) candidates.push(...data.lastDraws);

    const seen = new Set<string>();
    for (const item of candidates) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as {
        date?: { day?: unknown; month?: unknown; year?: unknown };
        numbers?: unknown;
        euroNumbers?: unknown;
      };
      const day = Number(obj.date?.day);
      const month = Number(obj.date?.month);
      const year = Number(obj.date?.year);
      if (!isRealCalendarDate(year, month, day)) continue;

      const check = validateDrawPayload({
        year,
        date: formatDisplayDate(year, month, day),
        mainNumbers: obj.numbers,
        euroNumbers: obj.euroNumbers,
      });

      if (check.valid && check.normalized && !seen.has(check.normalized.id)) {
        seen.add(check.normalized.id);
        draws.push({ ...check.normalized, sourceName: 'lottoland' });
      }
    }

    status.parsedCount = draws.length;
    status.ok = draws.length > 0;
    if (!status.ok) {
      status.error = 'JSON primit, dar nu a conținut extrageri valide.';
    }
    return { status, draws };
  } catch (err) {
    status.error = err instanceof Error ? err.message : 'Eroare de rețea / timeout';
    return { status, draws };
  }
}

async function fetchFromEuroJackpotNetResults(): Promise<{ status: SourceStatus; draws: ParsedDraw[] }> {
  const status: SourceStatus = {
    id: 'euro-jackpot.net/results',
    label: 'euro-jackpot.net (results)',
    url: EUROJACKPOT_NET_RESULTS_URL,
    ok: false,
    parsedCount: 0,
  };
  const draws: ParsedDraw[] = [];

  try {
    const res = await fetch(EUROJACKPOT_NET_RESULTS_URL, {
      method: 'GET',
      headers: {
        'User-Agent': STANDARD_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    status.httpStatus = res.status;

    if (!res.ok) {
      status.error = `Răspuns HTTP ${res.status}`;
      return { status, draws };
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    const seen = new Set<string>();

    $('.bright-box.results').each((_, el) => {
      const box = $(el);
      const hrefDate = parseHrefDate(box.find('a[href*="/results/"]').first().attr('href'));
      const textDate = parseEnglishDateText(box.find('.date').first().text());
      const parsedDate = hrefDate ?? textDate;
      if (!parsedDate) return;

      const mainNumbers: number[] = [];
      box.find('ul.balls li.ball').each((__, li) => {
        const n = Number($(li).text().trim());
        if (Number.isInteger(n)) mainNumbers.push(n);
      });

      const euroNumbers: number[] = [];
      box.find('ul.balls li.euro').each((__, li) => {
        const n = Number($(li).text().trim());
        if (Number.isInteger(n)) euroNumbers.push(n);
      });

      const check = validateDrawPayload({
        year: parsedDate.year,
        date: formatDisplayDate(parsedDate.year, parsedDate.month, parsedDate.day),
        mainNumbers,
        euroNumbers,
      });

      if (check.valid && check.normalized && !seen.has(check.normalized.id)) {
        seen.add(check.normalized.id);
        draws.push({ ...check.normalized, sourceName: 'euro-jackpot.net' });
      }
    });

    status.parsedCount = draws.length;
    status.ok = draws.length > 0;
    if (!status.ok) {
      status.error = 'HTML primit, dar nu au fost identificate extrageri valide.';
    }
    return { status, draws };
  } catch (err) {
    status.error = err instanceof Error ? err.message : 'Eroare de rețea / timeout';
    return { status, draws };
  }
}

async function fetchFromEuroJackpotNetArchive(year: number): Promise<{ status: SourceStatus; draws: ParsedDraw[] }> {
  const archiveUrl = `https://www.euro-jackpot.net/results-archive-${year}`;
  const status: SourceStatus = {
    id: 'euro-jackpot.net/archive',
    label: `euro-jackpot.net (arhivă ${year})`,
    url: archiveUrl,
    ok: false,
    parsedCount: 0,
    year,
  };
  const draws: ParsedDraw[] = [];

  try {
    const res = await fetch(archiveUrl, {
      method: 'GET',
      headers: {
        'User-Agent': STANDARD_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    status.httpStatus = res.status;

    if (!res.ok) {
      status.error = `Răspuns HTTP ${res.status}`;
      return { status, draws };
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    const seen = new Set<string>();

    $('table tr').each((_, tr) => {
      const row = $(tr);
      const link = row.find('a[href*="/results/"]').first();
      const hrefDate = parseHrefDate(link.attr('href'));
      const textDate = parseEnglishDateText(link.text() || row.find('td').first().text());
      const parsedDate = hrefDate ?? textDate;
      if (!parsedDate) return;

      const mainNumbers: number[] = [];
      row.find('ul.balls li.ball').each((__, li) => {
        const n = Number($(li).text().trim());
        if (Number.isInteger(n)) mainNumbers.push(n);
      });

      const euroNumbers: number[] = [];
      row.find('ul.balls li.euro').each((__, li) => {
        const n = Number($(li).text().trim());
        if (Number.isInteger(n)) euroNumbers.push(n);
      });

      const check = validateDrawPayload({
        year: parsedDate.year,
        date: formatDisplayDate(parsedDate.year, parsedDate.month, parsedDate.day),
        mainNumbers,
        euroNumbers,
      });

      if (check.valid && check.normalized && !seen.has(check.normalized.id)) {
        seen.add(check.normalized.id);
        draws.push({ ...check.normalized, sourceName: 'euro-jackpot.net' });
      }
    });

    status.parsedCount = draws.length;
    status.ok = draws.length > 0;
    if (!status.ok) {
      status.error = 'Arhiva HTML a fost primită, dar nu au fost găsite rânduri valide.';
    }
    return { status, draws };
  } catch (err) {
    status.error = err instanceof Error ? err.message : 'Eroare de rețea / timeout';
    return { status, draws };
  }
}

function isCallerAdmin(email: string | undefined, emailVerified: boolean): boolean {
  if (!emailVerified || !email) return false;
  return email.toLowerCase() === ADMIN_EMAIL;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

// CORS preflight for public JSON endpoints only
app.options(['/api/draws.json', '/api/years-dates.json'], (_req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.status(204).end();
});

// Public JSON feed in exact format required by external main app
app.get('/api/draws.json', async (_req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300, stale-while-revalidate=600');

  try {
    const { draws, cacheState } = await getCachedPublicDraws();
    res.setHeader('X-Data-Cache', cacheState);
    res.json({
      draws: draws.map((d) => ({
        year: d.year,
        date: d.date,
        mainNumbers: d.mainNumbers,
        euroNumbers: d.euroNumbers,
      })),
    });
  } catch (err) {
    const quotaExceeded = err instanceof FirestoreApiError && err.quotaExceeded;
    if (quotaExceeded) {
      console.warn('[GET /api/draws.json] Firestore quota exceeded (429)');
      res.status(429).json({
        quotaExceeded: true,
        error: QUOTA_EXCEEDED_MESSAGE,
      });
      return;
    }
    console.error('[GET /api/draws.json] error:', err instanceof Error ? err.message : err);
    res.status(502).json({
      error: 'Nu s-au putut citi extragerile din baza de date Firestore.',
    });
  }
});

// Public years-dates.json feed generated dynamically from Firestore (replaces GitHub Action output)
app.get('/api/years-dates.json', async (_req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300, stale-while-revalidate=600');

  try {
    const { draws, cacheState } = await getCachedPublicDraws();
    res.setHeader('X-Data-Cache', cacheState);
    res.json(formatYearsDatesExportJson(draws));
  } catch (err) {
    const quotaExceeded = err instanceof FirestoreApiError && err.quotaExceeded;
    if (quotaExceeded) {
      console.warn('[GET /api/years-dates.json] Firestore quota exceeded (429)');
      res.status(429).json({
        quotaExceeded: true,
        error: QUOTA_EXCEEDED_MESSAGE,
      });
      return;
    }
    console.error('[GET /api/years-dates.json] error:', err instanceof Error ? err.message : err);
    res.status(502).json({
      error: 'Nu s-a putut genera years-dates.json din baza de date Firestore.',
    });
  }
});

// Protected admin sync route (no wildcard CORS)
app.post('/api/sync-draws', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autentificare necesară. Lipsește token-ul Bearer Firebase Auth.' });
    return;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token Firebase Auth gol sau invalid.' });
    return;
  }

  let decoded: { uid: string; email?: string; email_verified?: boolean };
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch {
    res.status(401).json({ error: 'Token-ul Firebase Auth este invalid sau expirat.' });
    return;
  }

  const allowed = isCallerAdmin(decoded.email, decoded.email_verified === true);
  if (!allowed) {
    res.status(403).json({
      error: 'Acces interzis. Contul autentificat nu are permisiune de administrator sau emailul nu este verificat.',
    });
    return;
  }

  const currentYear = new Date().getUTCFullYear();
  const modeRaw = req.body?.mode;
  const mode: 'current' | 'all' | 'years' =
    modeRaw === 'all' ? 'all' : modeRaw === 'years' ? 'years' : 'current';
  const includeArchive = req.body?.includeArchive !== false;

  let archiveYears: number[] = [];
  if (mode === 'all') {
    for (let y = currentYear; y >= 2012; y--) {
      archiveYears.push(y);
    }
  } else if (mode === 'years' && Array.isArray(req.body?.years)) {
    const validYears = new Set<number>();
    for (const rawY of req.body.years) {
      const y = Number(rawY);
      if (Number.isInteger(y) && y >= 2012 && y <= currentYear) {
        validYears.add(y);
      }
    }
    archiveYears = Array.from(validYears).sort((a, b) => b - a);
    if (archiveYears.length === 0) {
      res.status(400).json({ ok: false, error: `Selectează ani valizi între 2012 și ${currentYear}.` });
      return;
    }
  } else if (includeArchive) {
    archiveYears = [currentYear];
  }

  try {
    const sources: SourceStatus[] = [];
    const mergedById = new Map<string, ParsedDraw>();
    const archiveOkByYear = new Map<number, boolean>();

    // 1. Primary JSON source: Lottoland
    const primary = await fetchFromLottoland();
    sources.push(primary.status);
    for (const d of primary.draws) {
      mergedById.set(d.id, d);
    }

    // 2. Fallback static HTML results page (latest 10 draws)
    if (!primary.status.ok || mode !== 'current' || includeArchive) {
      const resultsFallback = await fetchFromEuroJackpotNetResults();
      sources.push(resultsFallback.status);
      for (const d of resultsFallback.draws) {
        if (!mergedById.has(d.id)) {
          mergedById.set(d.id, d);
        }
      }
    }

    // 3. Static HTML year archives (current year or full 2012..currentYear history)
    if (!primary.status.ok && archiveYears.length === 0) {
      archiveYears = [currentYear];
    }

    const concurrency = 5;
    for (let i = 0; i < archiveYears.length; i += concurrency) {
      const slice = archiveYears.slice(i, i + concurrency);
      const batchResults = await Promise.all(slice.map((yr) => fetchFromEuroJackpotNetArchive(yr)));
      for (const item of batchResults) {
        sources.push(item.status);
        if (typeof item.status.year === 'number') {
          archiveOkByYear.set(item.status.year, item.status.ok);
        }
        for (const d of item.draws) {
          if (!mergedById.has(d.id)) {
            mergedById.set(d.id, d);
          }
        }
      }
    }

    if (mergedById.size === 0) {
      res.status(502).json({
        ok: false,
        mode,
        error: 'Toate sursele externe au eșuat sau nu au returnat extrageri valide. Nu s-au adăugat date fictive.',
        sources,
      });
      return;
    }

    const candidates = Array.from(mergedById.values()).sort((a, b) => b.id.localeCompare(a.id));

    const clientKnownIds = new Set<string>();
    if (Array.isArray(req.body?.knownIds)) {
      for (const rawId of req.body.knownIds) {
        if (typeof rawId === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawId)) {
          clientKnownIds.add(rawId);
        }
      }
    }

    const candidatesToCheck = candidates.filter((d) => !clientKnownIds.has(d.id));
    const existingIds = new Set<string>(clientKnownIds);
    if (candidatesToCheck.length > 0) {
      const remoteExisting = await fetchExistingIdsForCandidates(
        candidatesToCheck.map((d) => d.id),
        idToken,
      );
      for (const id of remoteExisting) {
        existingIds.add(id);
      }
    }

    const newDraws = candidates.filter((d) => !existingIds.has(d.id));

    if (newDraws.length > 0) {
      await commitNewDrawsAsCaller(newDraws, idToken);
      mergeIntoDrawsCache(newDraws);
    }

    const fetchedByYear = new Map<number, number>();
    const addedByYear = new Map<number, number>();
    for (const d of candidates) {
      fetchedByYear.set(d.year, (fetchedByYear.get(d.year) ?? 0) + 1);
    }
    for (const d of newDraws) {
      addedByYear.set(d.year, (addedByYear.get(d.year) ?? 0) + 1);
    }

    const yearStats: YearSyncStat[] = Array.from(new Set([...archiveYears, ...fetchedByYear.keys()]))
      .sort((a, b) => b - a)
      .map((year) => ({
        year,
        fetchedCount: fetchedByYear.get(year) ?? 0,
        addedCount: addedByYear.get(year) ?? 0,
        archiveOk: archiveOkByYear.get(year) ?? true,
      }));

    const primarySourceUsed = primary.status.ok ? 'lottoland' : 'euro-jackpot.net';
    const addedFromLottoland = newDraws.filter((d) => d.sourceName === 'lottoland').length;
    const addedFromEuroJackpotNet = newDraws.filter((d) => d.sourceName === 'euro-jackpot.net').length;

    res.json({
      ok: true,
      mode,
      primarySourceUsed,
      addedCount: newDraws.length,
      addedFromLottoland,
      addedFromEuroJackpotNet,
      skippedExistingCount: candidates.length - newDraws.length,
      totalFetchedUnique: candidates.length,
      archiveYear: currentYear,
      yearStats,
      sources,
      addedDraws: newDraws.slice(0, 10).map((d) => ({
        id: d.id,
        year: d.year,
        date: d.date,
        mainNumbers: d.mainNumbers,
        euroNumbers: d.euroNumbers,
        sourceName: d.sourceName,
      })),
    });
  } catch (err) {
    if (err instanceof FirestoreApiError && err.quotaExceeded) {
      console.warn('[POST /api/sync-draws] Firestore quota exceeded (429)');
      res.status(429).json({
        ok: false,
        mode,
        quotaExceeded: true,
        error: err.message,
      });
      return;
    }
    const status = err instanceof FirestoreApiError && err.status >= 400 && err.status < 600 ? err.status : 500;
    const message = err instanceof Error ? err.message : 'Eroare internă la sincronizarea extragerilor.';
    console.error('[POST /api/sync-draws] error:', message);
    res.status(status).json({
      ok: false,
      mode,
      error: message,
    });
  }
});

// Unknown API route guard
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Ruta API nu există.' });
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    const todayIso = formatIsoDate(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, new Date().getUTCDate());
    console.log(`Eurojackpot Registru server ready on http://0.0.0.0:${port} (${isProd ? 'prod' : 'dev'}, ${todayIso})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
