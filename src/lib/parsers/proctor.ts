import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export interface ProctorData {
  title: string;
  photoBase64: string | null;
  details: Record<string, string>;
}

export function parseProctor(html: string): ProctorData {
  const doc = loadHtml(html);
  const result: ProctorData = {
    title: text(selectFirst(doc, "h3.box-title b")),
    photoBase64: null,
    details: {},
  };

  const img = selectFirst(doc, "table.table img[src^='data:']");
  if (img) {
    result.photoBase64 = attr(img, "src") || null;
  }

  for (const row of select(doc, "table.table tr")) {
    const cells = select(row, "td");
    if (cells.length >= 2) {
      const label = text(cells[0]).replace(/\s+/g, " ");
      const value = text(cells[1]);
      if (label && value) {
        if (label.toLowerCase().includes("faculty name")) {
          result.details["name"] = value;
        } else if (label.toLowerCase().includes("faculty email")) {
          result.details["email"] = value;
        } else if (label.toLowerCase().includes("faculty mobile") || label.toLowerCase().includes("mobile number")) {
          result.details["phone"] = value;
        } else if (label.toLowerCase().includes("faculty designation") || label.toLowerCase().includes("designation")) {
          result.details["designation"] = value;
        } else {
          result.details[camelCase(label)] = value;
        }
      }
    }
  }

  return result;
}

function camelCase(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/^./, (c) => c.toLowerCase());
}
