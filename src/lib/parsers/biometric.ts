import { loadHtml, select } from "@/lib/html/parsec";

export interface BiometricPunch {
  venue: string;
  time: string;
  status: string;
}

export interface BiometricDay {
  date: string;
  biometric: BiometricPunch[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats a Date in IST (UTC+5:30) as VTOP's expected `DD-MMM-YYYY` string
 * (e.g. `04-Dec-2026`), avoiding ICU locale quirks (such as `Sept` vs `Sep`).
 */
export function formatVtopDateIST(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const day = String(ist.getUTCDate()).padStart(2, "0");
  const month = MONTHS[ist.getUTCMonth()];
  const year = ist.getUTCFullYear();
  return `${day}-${month}-${year}`;
}

/**
 * Parses the HTML fragment returned by `POST /vtop/getStudViewBioList`.
 * Columns in `table.table-bordered tr`: Sl.No | Venue | Time | Status.
 */
export function parseBiometricList(html: string): BiometricPunch[] {
  const doc = loadHtml(html);
  const biometric: BiometricPunch[] = [];

  select(doc, "table.table-bordered tr").forEach((el, i) => {
    const cells = select(el, "td").map((td) => td.textContent.trim());

    if (cells.length !== 4 || i === 0) return;

    const [, venue, time, status] = cells;
    if (!venue || !time || !status) return;

    biometric.push({ venue, time, status });
  });

  return biometric;
}
