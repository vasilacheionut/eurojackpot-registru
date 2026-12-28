export type DrawSource = 'auto' | 'manual' | 'import';

export interface EurojackpotDrawInput {
  year: number;
  date: string; // DD.MM.YYYY
  mainNumbers: number[]; // length 5, unique 1..50, sorted asc
  euroNumbers: number[]; // length 2, unique 1..12, sorted asc
}

export interface EurojackpotDrawRecord extends EurojackpotDrawInput {
  id: string; // ISO YYYY-MM-DD
  source: DrawSource;
  updatedAt?: string | null;
}

export interface DrawValidationResult {
  valid: boolean;
  error?: string;
  normalized?: EurojackpotDrawInput & { id: string };
}

export const DATE_DISPLAY_REGEX = /^(0[1-9]|[12][0-9]|3[01])\.(0[1-9]|1[0-2])\.[0-9]{4}$/;
export const DATE_ISO_REGEX = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

export const MIN_YEAR = 2012;
export const MAX_YEAR = 2100;
export const MAIN_COUNT = 5;
export const MAIN_MIN = 1;
export const MAIN_MAX = 50;
export const EURO_COUNT = 2;
export const EURO_MIN = 1;
export const EURO_MAX = 12;

export function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < MIN_YEAR || year > MAX_YEAR) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function formatDisplayDate(year: number, month: number, day: number): string {
  return `${pad2(day)}.${pad2(month)}.${year}`;
}

export function displayDateToIso(displayDate: string): string | null {
  if (!DATE_DISPLAY_REGEX.test(displayDate)) return null;
  const [ddStr, mmStr, yyyyStr] = displayDate.split('.');
  const day = Number(ddStr);
  const month = Number(mmStr);
  const year = Number(yyyyStr);
  if (!isRealCalendarDate(year, month, day)) return null;
  return formatIsoDate(year, month, day);
}

export function isoDateToDisplay(isoDate: string): string | null {
  if (!DATE_ISO_REGEX.test(isoDate)) return null;
  const [yyyyStr, mmStr, ddStr] = isoDate.split('-');
  const year = Number(yyyyStr);
  const month = Number(mmStr);
  const day = Number(ddStr);
  if (!isRealCalendarDate(year, month, day)) return null;
  return formatDisplayDate(year, month, day);
}

export function validateDrawPayload(input: {
  year?: unknown;
  date?: unknown;
  mainNumbers?: unknown;
  euroNumbers?: unknown;
}): DrawValidationResult {
  if (typeof input.date !== 'string') {
    return { valid: false, error: 'Data trebuie să fie text în format DD.MM.YYYY.' };
  }
  const dateTrimmed = input.date.trim();
  if (!DATE_DISPLAY_REGEX.test(dateTrimmed)) {
    return { valid: false, error: `Dată invalidă („${dateTrimmed}”). Folosește formatul DD.MM.YYYY.` };
  }

  const [ddStr, mmStr, yyyyStr] = dateTrimmed.split('.');
  const day = Number(ddStr);
  const month = Number(mmStr);
  const parsedYear = Number(yyyyStr);

  if (!isRealCalendarDate(parsedYear, month, day)) {
    return { valid: false, error: `Data calendaristică „${dateTrimmed}” nu este validă.` };
  }

  if (input.year !== undefined) {
    const yearNum = Number(input.year);
    if (!Number.isInteger(yearNum) || yearNum !== parsedYear) {
      return { valid: false, error: `Anul (${String(input.year)}) nu corespunde datei ${dateTrimmed}.` };
    }
  }

  if (!Array.isArray(input.mainNumbers) || input.mainNumbers.length !== MAIN_COUNT) {
    return { valid: false, error: 'Sunt necesare exact 5 numere principale.' };
  }
  const mainNums = input.mainNumbers.map((n) => (typeof n === 'number' ? n : Number(String(n).trim())));
  for (const n of mainNums) {
    if (!Number.isInteger(n) || n < MAIN_MIN || n > MAIN_MAX) {
      return { valid: false, error: `Numerele principale trebuie să fie întregi între ${MAIN_MIN} și ${MAIN_MAX}.` };
    }
  }
  if (new Set(mainNums).size !== MAIN_COUNT) {
    return { valid: false, error: 'Cele 5 numere principale trebuie să fie unice (fără duplicate).' };
  }
  mainNums.sort((a, b) => a - b);

  if (!Array.isArray(input.euroNumbers) || input.euroNumbers.length !== EURO_COUNT) {
    return { valid: false, error: 'Sunt necesare exact 2 numere Euro.' };
  }
  const euroNums = input.euroNumbers.map((n) => (typeof n === 'number' ? n : Number(String(n).trim())));
  for (const n of euroNums) {
    if (!Number.isInteger(n) || n < EURO_MIN || n > EURO_MAX) {
      return { valid: false, error: `Numerele Euro trebuie să fie întregi între ${EURO_MIN} și ${EURO_MAX}.` };
    }
  }
  if (new Set(euroNums).size !== EURO_COUNT) {
    return { valid: false, error: 'Cele 2 numere Euro trebuie să fie unice (fără duplicate).' };
  }
  euroNums.sort((a, b) => a - b);

  return {
    valid: true,
    normalized: {
      id: formatIsoDate(parsedYear, month, day),
      year: parsedYear,
      date: formatDisplayDate(parsedYear, month, day),
      mainNumbers: mainNums,
      euroNumbers: euroNums,
    },
  };
}

export function getRomanianWeekday(isoDate: string): string {
  if (!DATE_ISO_REGEX.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekdays = ['Duminică', 'Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă'];
  return weekdays[dt.getUTCDay()] ?? '';
}

export interface YearsDatesYearEntry {
  year: number;
  dates: string[];
}

export function formatDrawExportJson(draws: EurojackpotDrawRecord[]): { draws: EurojackpotDrawInput[] } {
  const sorted = [...draws].sort((a, b) => b.id.localeCompare(a.id));
  return {
    draws: sorted.map((d) => ({
      year: d.year,
      date: d.date,
      mainNumbers: [...d.mainNumbers].sort((a, b) => a - b),
      euroNumbers: [...d.euroNumbers].sort((a, b) => a - b),
    })),
  };
}

export function formatYearsDatesExportJson(
  draws: Array<{ id: string; year: number; date: string }>,
): { years: YearsDatesYearEntry[] } {
  const byYear = new Map<number, Map<string, string>>();
  for (const d of draws) {
    if (!Number.isInteger(d.year) || !d.date || !d.id) continue;
    let datesMap = byYear.get(d.year);
    if (!datesMap) {
      datesMap = new Map<string, string>();
      byYear.set(d.year, datesMap);
    }
    datesMap.set(d.id, d.date);
  }

  const years: YearsDatesYearEntry[] = Array.from(byYear.keys())
    .sort((a, b) => a - b)
    .map((year) => {
      const datesMap = byYear.get(year)!;
      const orderedDates = Array.from(datesMap.entries())
        .sort(([isoA], [isoB]) => isoA.localeCompare(isoB))
        .map(([, display]) => display);
      return { year, dates: orderedDates };
    });

  return { years };
}

export interface IntegrityCheckSummary {
  duplicateDates: number;
  invalidRecords: number;
  stuckStreaks: number;
  totalIssues: number;
  issues: string[];
  perYearCounts: Array<{ year: number; count: number }>;
}

export function validateDrawsIntegrity(draws: EurojackpotDrawRecord[]): IntegrityCheckSummary {
  const sortedDesc = [...draws].sort((a, b) => b.id.localeCompare(a.id));
  const seenDates = new Set<string>();
  const yearCounter = new Map<number, number>();
  let duplicateDates = 0;
  let invalidRecords = 0;
  let stuckStreaks = 0;
  let identicalStreak = 0;
  let prevSig = '';
  const issues: string[] = [];

  for (const d of sortedDesc) {
    if (seenDates.has(d.date)) {
      duplicateDates++;
      if (issues.length < 5) issues.push(`Dată duplicat: ${d.date}`);
    } else {
      seenDates.add(d.date);
    }

    const check = validateDrawPayload({
      year: d.year,
      date: d.date,
      mainNumbers: d.mainNumbers,
      euroNumbers: d.euroNumbers,
    });
    if (!check.valid) {
      invalidRecords++;
      if (issues.length < 5) issues.push(`${d.id}: ${check.error}`);
    } else if (check.normalized) {
      const sig = `${check.normalized.mainNumbers.join(',')}|${check.normalized.euroNumbers.join(',')}`;
      if (sig === prevSig) {
        identicalStreak++;
        if (identicalStreak >= 3) {
          stuckStreaks++;
          if (issues.length < 5) issues.push(`Numere repetate consecutiv lângă ${d.date}`);
        }
      } else {
        identicalStreak = 0;
        prevSig = sig;
      }
      yearCounter.set(check.normalized.year, (yearCounter.get(check.normalized.year) ?? 0) + 1);
    }
  }

  const perYearCounts = Array.from(yearCounter.entries())
    .sort(([a], [b]) => b - a)
    .map(([year, count]) => ({ year, count }));

  return {
    duplicateDates,
    invalidRecords,
    stuckStreaks,
    totalIssues: duplicateDates + invalidRecords + stuckStreaks,
    issues,
    perYearCounts,
  };
}
