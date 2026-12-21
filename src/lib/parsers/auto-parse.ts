import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import type { Node } from "parsec-web";

export interface ParsedVtopPage {
  title: string;
  selectOptions: Record<string, { value: string; text: string; selected: boolean }[]>;
  tables: { caption?: string; headers: string[]; rows: Record<string, string>[] }[];
  keyValuePairs: Record<string, string>;
  formFields: Record<string, string>;
  hiddenFields: Record<string, string>;
  messages: { warning?: string; error?: string; success?: string };
}

export function parseVtopHtml(html: string): ParsedVtopPage {
  const doc = loadHtml(html);
  const result: ParsedVtopPage = {
    title: "",
    selectOptions: {},
    tables: [],
    keyValuePairs: {},
    formFields: {},
    hiddenFields: {},
    messages: {},
  };

  result.title = text(selectFirst(doc, "h3.box-title")) || text(selectFirst(doc, "title"));

  for (const el of select(doc, "input[type=hidden]")) {
    const name = attr(el, "name") || attr(el, "id") || "";
    const val = attr(el, "value") || "";
    if (name) result.hiddenFields[name] = val;
  }

  for (const el of select(doc, "select")) {
    const name = attr(el, "name") || attr(el, "id") || "select";
    const options: { value: string; text: string; selected: boolean }[] = [];
    for (const opt of select(el, "option")) {
      options.push({
        value: valueAttr(opt) || "",
        text: text(opt),
        selected: opt.hasAttribute("selected"),
      });
    }
    if (options.length > 0) result.selectOptions[name] = options;
  }

  for (const el of select(doc, "input:not([type=hidden]), textarea")) {
    const name = attr(el, "name") || attr(el, "id") || "";
    const val = valueAttr(el) || text(el) || "";
    if (name) result.formFields[name] = val;
  }

  for (const table of select(doc, "table")) {
    const caption = text(selectFirst(table, "caption")) || undefined;
    const headers: string[] = [];
    const rows: Record<string, string>[] = [];

    // Find the header row: Look for the first row with multiple <th> or multiple <td> without massive colspans
    let headerRow: Node | undefined;
    let headerRowIndex = 0;
    const trElements = select(table, "tr");
    for (let idx = 0; idx < trElements.length; idx++) {
      if (headerRow) break;
      const tr = trElements[idx];
      const ths = select(tr, "th");
      const tds = select(tr, "td");
      // If it has actual <th> tags, it's likely the header
      if (ths.length > 1) {
        headerRow = tr;
        headerRowIndex = idx;
        break;
      }
      // Otherwise, if it has multiple <td>s and isn't just a title row (like <td colspan="10">)
      if (tds.length > 1) {
        let hasLargeColspan = false;
        for (const td of tds) {
          if (parseInt(attr(td, "colspan") || "1", 10) > 3) {
            hasLargeColspan = true;
            break;
          }
        }
        if (!hasLargeColspan) {
          headerRow = tr;
          headerRowIndex = idx;
          break;
        }
      }
    }

    if (!headerRow) continue; // No valid header row found

    for (const cell of select(headerRow, "th, td")) {
      const cellText = text(cell).replace(/\s+/g, " ");
      if (cellText) headers.push(cellText);
      else headers.push(`col${headers.length}`);
    }

    for (const row of trElements.slice(headerRowIndex + 1)) {
      const rowData: Record<string, string> = {};
      let hasData = false;
      select(row, "td").forEach((cell, i) => {
        const cellText = text(cell).replace(/\s+/g, " ");
        if (cellText) {
          rowData[headers[i] || `col${i}`] = cellText;
          hasData = true;
        }
      });
      if (hasData) rows.push(rowData);
    }

    if (headers.length > 0 && rows.length > 0) {
      result.tables.push({ caption, headers, rows });
    }
  }

  const firstTable = selectFirst(doc, "table");
  if (firstTable) {
    for (const row of select(firstTable, "tr")) {
      const cells = select(row, "td");
      if (cells.length === 2) {
        const label = text(cells[0]).replace(/\s+/g, " ");
        const value = text(cells[1]);
        if (label && value && label !== value && !label.startsWith("<")) {
          result.keyValuePairs[camelCase(label)] = value;
        }
      }
    }
  }

  const warning = attr(selectFirst(doc, "input#warning, input[name=warning]"), "value");
  const error = attr(selectFirst(doc, "input#error, input[name=error]"), "value");
  const success = attr(selectFirst(doc, "input#success, input[name=success]"), "value");
  if (warning) result.messages.warning = warning;
  if (error) result.messages.error = error;
  if (success) result.messages.success = success;

  return result;
}

function camelCase(str: string): string {
  return str.replace(/(?:^\w|[A-Z]|[-\s]\w)/g, (match, idx) =>
    idx === 0 ? match.toLowerCase() : match.toUpperCase()
  ).replace(/[-\s]/g, "");
}

/**
 * cheerio's attr("value") mimics the DOM: an option without a value attribute
 * is worth its text, and a radio/checkbox input without one defaults to "on".
 */
function valueAttr(el: Node): string | undefined {
  const value = attr(el, "value");
  if (value !== undefined) return value;
  if (el.localName === "option") return el.textContent;
  if (el.localName === "input" && (attr(el, "type") === "radio" || attr(el, "type") === "checkbox")) {
    return "on";
  }
  return undefined;
}
