import { loadHtml, select, selectFirst } from "@/lib/html/parsec";
import { odDetails, odItem } from "@/types/data/od";

function clean(text: string): string {
  return text
    .replace(/[^\x20-\x7E\u00A0-\uFFFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses the `#Details` fragment returned by
 * POST /vtop/searchStudentOdDetails (VTOP "Student OD Details").
 *
 * Table #example1 columns:
 *   Sl.No | Type | Reason | Basis | Date | Time | Remarks
 * Followed by an OD-count note + "Total Count : N" badge.
 * Empty state is a `.alert-warning` ("No records found.").
 */
export function parseOdDetails(html: string, semesterId: string): odDetails {
  const doc = loadHtml(html);
  const records: odItem[] = [];

  for (const row of select(doc, "#example1 tbody tr")) {
    const cols = select(row, "td");
    if (cols.length < 7) continue;
    records.push({
      slNo: clean(cols[0].textContent),
      type: clean(cols[1].textContent),
      reason: clean(cols[2].textContent),
      basis: clean(cols[3].textContent),
      date: clean(cols[4].textContent),
      time: clean(cols[5].textContent),
      remarks: clean(cols[6].textContent),
    });
  }

  const note = clean(selectFirst(doc, "h5.fw-bold.text-primary")?.textContent ?? "") || null;

  let totalCount = records.length;
  const badgeText = selectFirst(doc, "span.badge")?.textContent ?? "";
  const countMatch = badgeText.match(/Total\s*Count\s*:\s*(\d+)/i);
  if (countMatch) totalCount = parseInt(countMatch[1], 10);

  return { semesterId, totalCount, note, records };
}
