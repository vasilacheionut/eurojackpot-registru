import { type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  writeBatch,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type DocumentData,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, ADMIN_EMAIL } from '../lib/firebase';
import {
  validateDrawPayload,
  type DrawSource,
  type EurojackpotDrawInput,
  type EurojackpotDrawRecord,
} from '../lib/drawValidation';

export interface SyncSourceStatus {
  id: 'lottoland' | 'euro-jackpot.net/results' | 'euro-jackpot.net/archive';
  label: string;
  url: string;
  ok: boolean;
  httpStatus?: number;
  parsedCount: number;
  year?: number;
  error?: string;
}

export interface YearSyncStat {
  year: number;
  fetchedCount: number;
  addedCount: number;
  archiveOk: boolean;
}

export interface SyncResponse {
  ok: boolean;
  mode?: 'current' | 'all' | 'years';
  quotaExceeded?: boolean;
  error?: string;
  primarySourceUsed?: 'lottoland' | 'euro-jackpot.net';
  addedCount?: number;
  addedFromLottoland?: number;
  addedFromEuroJackpotNet?: number;
  skippedExistingCount?: number;
  totalFetchedUnique?: number;
  archiveYear?: number;
  yearStats?: YearSyncStat[];
  sources?: SyncSourceStatus[];
  addedDraws?: Array<{
    id: string;
    year: number;
    date: string;
    mainNumbers: number[];
    euroNumbers: number[];
    sourceName: 'lottoland' | 'euro-jackpot.net';
  }>;
}

export interface ImportSummary {
  totalInFile: number;
  importedCount: number;
  skippedExistingCount: number;
  skippedDuplicateInFileCount: number;
  invalidCount: number;
  sampleErrors: string[];
}

export interface ParsedImportItem {
  id: string;
  year: number;
  date: string;
  mainNumbers: number[];
  euroNumbers: number[];
}

export interface ParsedImportPreview {
  totalInFile: number;
  validNew: ParsedImportItem[];
  existingCount: number;
  duplicateInFileCount: number;
  invalidCount: number;
  sampleErrors: string[];
}

const DRAWS_COLLECTION = 'draws';
const PAGE_SIZE = 500;
const BATCH_LIMIT = 400;

export function formatFirestoreErrorMessage(err: unknown, fallback: string): string {
  let msg = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(msg) as { error?: string };
    if (parsed.error) msg = parsed.error;
  } catch {
    // keep raw message
  }
  if (/resource-exhausted|quota exceeded|429/i.test(msg)) {
    return 'Cota zilnică gratuită Firebase Firestore a fost atinsă (HTTP 429). Limita se resetează automat a doua zi (miezul nopții, ora Pacificului).';
  }
  return msg || fallback;
}

export async function checkUserIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified || !user.email) return false;
  return user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

export async function loadAllDrawsFromFirestore(): Promise<EurojackpotDrawRecord[]> {
  const draws: EurojackpotDrawRecord[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  const maxPages = 15;

  try {
    for (let page = 0; page < maxPages; page++) {
      const q: Query<DocumentData> = cursor
        ? query(
            collection(db, DRAWS_COLLECTION),
            orderBy(documentId(), 'desc'),
            startAfter(cursor),
            limit(PAGE_SIZE),
          )
        : query(collection(db, DRAWS_COLLECTION), orderBy(documentId(), 'desc'), limit(PAGE_SIZE));

      const snapshot: QuerySnapshot<DocumentData> = await getDocs(q);
      for (const d of snapshot.docs) {
        const raw = d.data();
        const updatedAtVal = raw.updatedAt;
        let updatedAtStr: string | null = null;
        if (updatedAtVal && typeof updatedAtVal.toDate === 'function') {
          updatedAtStr = updatedAtVal.toDate().toISOString();
        }
        const sourceRaw = raw.source;
        const source: DrawSource =
          sourceRaw === 'auto' || sourceRaw === 'manual' || sourceRaw === 'import' ? sourceRaw : 'manual';

        draws.push({
          id: d.id,
          year: Number(raw.year),
          date: String(raw.date ?? ''),
          mainNumbers: Array.isArray(raw.mainNumbers) ? raw.mainNumbers.map(Number) : [],
          euroNumbers: Array.isArray(raw.euroNumbers) ? raw.euroNumbers.map(Number) : [],
          source,
          updatedAt: updatedAtStr,
        });
      }

      if (snapshot.docs.length < PAGE_SIZE) break;
      cursor = snapshot.docs[snapshot.docs.length - 1];
    }

    draws.sort((a, b) => b.id.localeCompare(a.id));
    return draws;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, DRAWS_COLLECTION);
  }
}

export async function createDrawInFirestore(
  input: EurojackpotDrawInput,
  existingIds: Set<string>,
): Promise<EurojackpotDrawRecord> {
  const check = validateDrawPayload(input);
  if (!check.valid || !check.normalized) {
    throw new Error(check.error || 'Datele extragerii sunt invalide.');
  }
  const normalized = check.normalized;
  if (existingIds.has(normalized.id)) {
    throw new Error(`Există deja o extragere pentru data ${normalized.date} (${normalized.id}). Folosește opțiunea de editare.`);
  }

  const docPath = `${DRAWS_COLLECTION}/${normalized.id}`;
  try {
    await setDoc(doc(db, DRAWS_COLLECTION, normalized.id), {
      year: normalized.year,
      date: normalized.date,
      mainNumbers: normalized.mainNumbers,
      euroNumbers: normalized.euroNumbers,
      source: 'manual',
      updatedAt: serverTimestamp(),
    });
    return {
      ...normalized,
      source: 'manual',
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateDrawInFirestore(
  drawId: string,
  year: number,
  date: string,
  mainNumbers: number[],
  euroNumbers: number[],
): Promise<EurojackpotDrawRecord> {
  const check = validateDrawPayload({ year, date, mainNumbers, euroNumbers });
  if (!check.valid || !check.normalized) {
    throw new Error(check.error || 'Datele extragerii sunt invalide.');
  }
  const normalized = check.normalized;
  if (normalized.id !== drawId) {
    throw new Error('Data unei extrageri existente nu poate fi modificată. Șterge și recreează înregistrarea.');
  }

  const docPath = `${DRAWS_COLLECTION}/${drawId}`;
  try {
    await updateDoc(doc(db, DRAWS_COLLECTION, drawId), {
      mainNumbers: normalized.mainNumbers,
      euroNumbers: normalized.euroNumbers,
      source: 'manual',
      updatedAt: serverTimestamp(),
    });
    return {
      ...normalized,
      source: 'manual',
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteDrawFromFirestore(drawId: string): Promise<void> {
  const docPath = `${DRAWS_COLLECTION}/${drawId}`;
  try {
    await deleteDoc(doc(db, DRAWS_COLLECTION, drawId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export function analyzeImportJson(rawJson: unknown, existingIds: Set<string>): ParsedImportPreview {
  let list: unknown[] = [];
  if (Array.isArray(rawJson)) {
    list = rawJson;
  } else if (rawJson && typeof rawJson === 'object' && Array.isArray((rawJson as { draws?: unknown }).draws)) {
    list = (rawJson as { draws: unknown[] }).draws;
  } else {
    throw new Error('Fișierul JSON trebuie să fie în formatul { "draws": [...] } sau un array de extrageri.');
  }

  const validNew: ParsedImportItem[] = [];
  const seenInFile = new Set<string>();
  let existingCount = 0;
  let duplicateInFileCount = 0;
  let invalidCount = 0;
  const sampleErrors: string[] = [];

  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    if (!row || typeof row !== 'object') {
      invalidCount++;
      if (sampleErrors.length < 5) sampleErrors.push(`Rândul ${i + 1}: obiect invalid.`);
      continue;
    }
    const obj = row as Record<string, unknown>;
    const check = validateDrawPayload({
      year: obj.year,
      date: obj.date,
      mainNumbers: obj.mainNumbers ?? obj.numbers,
      euroNumbers: obj.euroNumbers,
    });
    if (!check.valid || !check.normalized) {
      invalidCount++;
      if (sampleErrors.length < 5) {
        sampleErrors.push(`Rândul ${i + 1}: ${check.error || 'format invalid'}`);
      }
      continue;
    }

    const norm = check.normalized;
    if (seenInFile.has(norm.id)) {
      duplicateInFileCount++;
      continue;
    }
    seenInFile.add(norm.id);

    if (existingIds.has(norm.id)) {
      existingCount++;
      continue;
    }

    validNew.push(norm);
  }

  validNew.sort((a, b) => b.id.localeCompare(a.id));

  return {
    totalInFile: list.length,
    validNew,
    existingCount,
    duplicateInFileCount,
    invalidCount,
    sampleErrors,
  };
}

export async function importDrawsInBatches(
  preview: ParsedImportPreview,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummary> {
  const items = preview.validNew;
  const total = items.length;
  let importedCount = 0;

  try {
    for (let i = 0; i < items.length; i += BATCH_LIMIT) {
      const chunk = items.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const ref = doc(db, DRAWS_COLLECTION, item.id);
        batch.set(ref, {
          year: item.year,
          date: item.date,
          mainNumbers: item.mainNumbers,
          euroNumbers: item.euroNumbers,
          source: 'import',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      importedCount += chunk.length;
      onProgress?.(importedCount, total);
    }

    return {
      totalInFile: preview.totalInFile,
      importedCount,
      skippedExistingCount: preview.existingCount,
      skippedDuplicateInFileCount: preview.duplicateInFileCount,
      invalidCount: preview.invalidCount,
      sampleErrors: preview.sampleErrors,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, DRAWS_COLLECTION);
  }
}

export async function triggerAutoSync(
  user: User,
  options: { mode?: 'current' | 'all' | 'years'; years?: number[]; includeArchive?: boolean; knownIds?: string[] } = {},
): Promise<SyncResponse> {
  const idToken = await user.getIdToken();
  const res = await fetch('/api/sync-draws', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      mode: options.mode ?? 'current',
      years: options.years,
      includeArchive: options.includeArchive !== false,
      knownIds: options.knownIds,
    }),
  });

  const data = (await res.json().catch(() => ({
    ok: false,
    error: `Răspuns invalid de la server (HTTP ${res.status}).`,
  }))) as SyncResponse;

  if (!res.ok) {
    return {
      ...data,
      ok: false,
      error: data.error || `Sincronizarea a eșuat (HTTP ${res.status}).`,
    };
  }
  return data;
}
