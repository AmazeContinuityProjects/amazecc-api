import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export interface HodDeanPerson {
  role: string;
  details: Record<string, string>;
  photoBase64: string | null;
}

export interface HodDeanData {
  title: string;
  people: HodDeanPerson[];
}

export function parseHodDean(html: string): HodDeanData {
  const doc = loadHtml(html);
  const result: HodDeanData = {
    title: text(selectFirst(doc, "h3.box-title b")),
    people: [],
  };

  const tables = select(doc, "table.table");
  const headers = select(doc, "h3.box-title b, h3.box-title");

  tables.forEach((table, i) => {
    const role = text(headers[i + 1]) || `Person ${i + 1}`;
    const photo = attr(selectFirst(table, "img[src^='data:']"), "src") || null;
    const details: Record<string, string> = {};

    for (const row of select(table, "tr")) {
      const cells = select(row, "td");
      if (cells.length >= 2) {
        const label = text(cells[0]).replace(/\s+/g, " ");
        const value = text(cells[1]);
        if (label && value && !label.includes("<") && !value.includes("<")) {
          if (label.toLowerCase().includes("name of the faculty") || label.toLowerCase().includes("name of the dean")) {
            details["name"] = value;
          } else if (label.toLowerCase().includes("email")) {
            details["email"] = value;
          } else if (label.toLowerCase().includes("mobile") || label.toLowerCase().includes("phone")) {
            details["phone"] = value;
          } else if (label.toLowerCase().includes("designation")) {
            details["designation"] = value;
          } else if (label.toLowerCase().includes("cabin")) {
            details["cabin"] = value;
          } else {
            details[camelCase(label)] = value;
          }
        }
      }
    }

    result.people.push({ role, details, photoBase64: photo });
  });

  return result;
}

function camelCase(str: string): string {
  return str.replace(/(?:^\w|[A-Z]|[-_\s]\w)/g, (match, idx) =>
    idx === 0 ? match.toLowerCase() : match.toUpperCase()
  ).replace(/[-_\s]/g, "");
}
