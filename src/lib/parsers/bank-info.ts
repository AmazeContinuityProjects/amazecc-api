import { attr, loadHtml, select, selectFirst, selectValue, text } from "@/lib/html/parsec";

export interface BankInfoData {
  fields: Record<string, { value: string; label: string }>;
  bankDetails: {
    bankName: string | null;
    branch: string | null;
    address: string | null;
  } | null;
}

export function parseBankInfo(html: string): BankInfoData {
  const doc = loadHtml(html);
  const result: BankInfoData = {
    fields: {},
    bankDetails: null,
  };

  const form = selectFirst(doc, "#bankInfoStudentForm");
  const fieldLabels: Record<string, string> = {};

  if (form) {
    for (const row of select(form, "table tr")) {
      const label = (selectFirst(row, "td")?.textContent ?? "").trim().replace(/\s+/g, " ");
      const input = selectFirst(row, "input, select");
      const name = attr(input, "name");
      if (name) fieldLabels[name] = label;
    }

    for (const el of select(form, "input, select")) {
      const name = attr(el, "name");
      if (!name) continue;
      const isSelect = el.localName === "select";
      const value = isSelect ? selectValue(el) : attr(el, "value") || "";
      result.fields[name] = {
        value: String(value).trim(),
        label: (fieldLabels[name] || name).trim(),
      };
    }
  }

  const bankDetailsDiv = selectFirst(doc, "#ifscCodeBkFrag");
  if (bankDetailsDiv) {
    const lines: string[] = [];
    for (const el of select(bankDetailsDiv, "b")) {
      const t = text(el);
      if (t) lines.push(t);
    }
    if (lines.length > 0) {
      result.bankDetails = {
        bankName: lines[0] || null,
        branch: lines[1] || null,
        address: lines[2] || null,
      };
    }
  }

  return result;
}
