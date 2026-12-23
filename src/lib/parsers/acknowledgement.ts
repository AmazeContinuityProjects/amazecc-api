import { collapse, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export interface AcknowledgementData {
  title?: string;
  applicationNo: string;
  registerNo: string;
  name: string;
  programme: string;
  campus: string;
  branch: string;
  documents: { serialNo: string; documentName: string; status: string }[];
}

export function parseAcknowledgement(html: string): AcknowledgementData {
  const doc = loadHtml(html);
  const title = collapse(selectFirst(doc, "h3.box-title, .box-title, h2, h3"));
  const result: AcknowledgementData = {
    ...(title ? { title } : {}),
    applicationNo: "",
    registerNo: "",
    name: "",
    programme: "",
    campus: "",
    branch: "",
    documents: [],
  };

  const setField = (key: string, val: string) => {
    const k = key.replace(/\s+/g, " ").trim().toLowerCase();
    const v = val.replace(/\s+/g, " ").trim();
    if (!k || !v) return;
    if (k.includes("application no")) result.applicationNo = v;
    else if (k.includes("register no")) result.registerNo = v;
    else if (k.includes("name")) result.name = v;
    else if (k.includes("programme")) result.programme = v;
    else if (k.includes("campus")) result.campus = v;
    else if (k.includes("branch")) result.branch = v;
  };

  const tables = select(doc, "table");

  if (tables[0]) {
    for (const row of select(tables[0], "tr")) {
      const cells = select(row, "td, th").map((c) => text(c));
      // VTOP often renders student info as [label, value, label, value] per row.
      for (let i = 0; i + 1 < cells.length; i += 2) {
        setField(cells[i], cells[i + 1]);
      }
    }
  }

  if (tables[1]) {
    for (const row of select(tables[1], "tr")) {
      const cells = select(row, "td, th").map((c) => c.textContent.replace(/\s+/g, " ").trim());
      if (cells.length < 3) continue;
      const serialNo = (cells[0] || "").replace(/\.$/, "").trim();
      const documentName = cells[1] || "";
      const status = cells[cells.length - 1] || "";
      if (!serialNo || !documentName) continue;
      if (/^s\.?\s*no$/i.test(serialNo) || /document name/i.test(documentName)) continue;
      result.documents.push({ serialNo, documentName, status });
    }
  }

  return result;
}
