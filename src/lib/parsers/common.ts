import { type Container, attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export function extractKeyValueTable(container: Container, tableSelector = "table.table"): Record<string, string> {
  const result: Record<string, string> = {};
  const table = selectFirst(container, tableSelector);
  if (!table) return result;
  for (const row of select(table, "tr")) {
    const cells = select(row, "td");
    if (cells.length >= 2) {
      const label = text(cells[0]).replace(/\s+/g, " ");
      const value = text(cells[1]);
      if (label && value && !label.includes("<") && !value.includes("<")) {
        result[camelCase(label)] = value;
      }
    }
  }
  return result;
}

export function extractBase64Photo(container: Container): string | null {
  const img = selectFirst(container, "img[src^='data:']");
  if (!img) return null;
  return attr(img, "src") || null;
}

export function parseSimpleTable(html: string): { headers: string[]; rows: Record<string, string>[] } {
  const doc = loadHtml(html);
  const headers: string[] = [];
  const rows: Record<string, string>[] = [];
  const table = selectFirst(doc, "table");
  if (!table) return { headers, rows };
  const trs = select(table, "tr");
  const firstRow = trs[0];
  if (firstRow) {
    for (const cell of select(firstRow, "th, td")) {
      headers.push(text(cell));
    }
  }
  for (const row of trs.slice(1)) {
    const rowData: Record<string, string> = {};
    select(row, "td").forEach((cell, i) => {
      rowData[headers[i] || `col${i}`] = text(cell);
    });
    if (Object.keys(rowData).length > 0) rows.push(rowData);
  }
  return { headers, rows };
}

function camelCase(str: string): string {
  return str.replace(/(?:^\w|[A-Z]|[-_\s]\w)/g, (match, idx) =>
    idx === 0 ? match.toLowerCase() : match.toUpperCase()
  ).replace(/[-_\s]/g, "");
}
