import {
  attr,
  closest,
  loadHtml,
  nextElement,
  select,
  selectFirst,
  text,
} from "@/lib/html/parsec";
import type { Node } from "parsec-web";

export interface CurriculumCategory {
  code: string;
  name: string;
  credits: number;
  maxCredits: number;
}

export interface CurriculumBasketItem {
  code: string;
  name: string;
  credits: number;
  type?: string;
}

export interface CurriculumBasket {
  title: string;
  credits: number;
  items: CurriculumBasketItem[];
}

export interface CategoryDetail {
  code: string;
  name: string;
  baskets: CurriculumBasket[];
}

export interface CurriculumData {
  title: string;
  totalCredits: number;
  categories: CurriculumCategory[];
  details: CategoryDetail[];
}

export function parseCurriculum(html: string): CurriculumData {
  const doc = loadHtml(html);
  const result: CurriculumData = {
    title: text(selectFirst(doc, "h3")),
    totalCredits: 0,
    categories: [],
    details: [],
  };

  // span:contains(...) is a jQuery extension, not CSS, so filter by text.
  const totalText = select(doc, "span")
    .filter((span) => span.textContent.includes("Total Credits:"))
    .map((span) => span.textContent)
    .join("")
    .trim();
  const totalMatch = totalText.match(/Total Credits:\s*(\d+)/);
  if (totalMatch) result.totalCredits = parseInt(totalMatch[1]);

  for (const card of select(doc, ".categoty-card")) {
    const onclick = attr(selectFirst(card, "[onclick]"), "onclick") || "";
    const codeMatch = onclick.match(/categoryOnClick\('([^']+)'\)/);
    const code = codeMatch ? codeMatch[1] : text(selectFirst(card, ".symbol-label")).split("\n")[0].trim();
    const name = select(card, ".text-sm").map((el) => el.textContent).join("").trim();
    const creditText = parentTextContaining(card, "Credit:");
    const maxCreditText = parentTextContaining(card, "Max. Credit:");
    const credits = parseInt(creditText.match(/Credit:\s*(\d+)/)?.[1] || "0");
    const maxCredits = parseInt(maxCreditText.match(/Max.\s*Credit:\s*(\d+)/)?.[1] || "0");

    result.categories.push({ code, name, credits, maxCredits });
    result.details.push({ code, name, baskets: [] });
  }

  return result;
}

/** Text of the parents of every <small> whose text contains `needle`, concatenated like jQuery's .parent().text(). */
function parentTextContaining(root: Node, needle: string): string {
  return select(root, "small")
    .filter((el) => el.textContent.includes(needle))
    .map((el) => el.parentNode?.textContent ?? "")
    .join("");
}

export function extractPageCsrf(html: string): string | null {
  const doc = loadHtml(html);
  const val = attr(selectFirst(doc, 'input[name="_csrf"]'), "value");
  return typeof val === "string" ? val : null;
}

export function parseCurriculumCategoryView(html: string): CurriculumBasket[] {
  const doc = loadHtml(html);
  const baskets: CurriculumBasket[] = [];

  for (const node of select(doc, "script, style")) node.remove();

  // Strategy 1: Bootstrap tabs layout — nav-tabs + tab-content
  const tabButtons = select(doc, ".nav-tabs button, .nav-tabs a, [role=tab]");
  if (tabButtons.length > 0) {
    tabButtons.forEach((btn, idx) => {
      const title = text(btn);
      if (!title) return;
      const targetId = attr(btn, "data-bs-target") || attr(btn, "href") || "";
      const paneId = targetId.replace(/^#/, "");
      let pane = paneId ? selectFirst(doc, `#${paneId}`) : undefined;
      if (!pane) {
        pane = select(doc, ".tab-pane")[idx];
      }
      const table = pane ? selectFirst(pane, "table") : undefined;
      if (table && select(table, "tr").length > 1) {
        baskets.push(parseTable(table, title));
      }
    });
  }

  // Strategy 2: Card-based layout
  if (baskets.length === 0) {
    for (const el of select(doc, ".card, .panel, [class*=card]")) {
      // find(">.card-header, ...") with a leading ">" only looks at direct children.
      const header = el.children.find((child) =>
        child.matches(".card-header, .panel-heading, .card-heading, .header")
      );
      const headerText = text(header);
      const table = selectFirst(el, "table");
      if (table && select(table, "tr").length > 1) {
        baskets.push(parseTable(table, headerText || `Group ${baskets.length + 1}`));
      }
    }
  }

  // Strategy 3: Headings followed by table
  if (baskets.length === 0) {
    for (const el of select(doc, "h4, h5, h6, strong.heading, .section-title, .group-label")) {
      const title = text(el);
      if (!title) continue;
      let table = firstFollowingTable(el);
      if (!table && el.parentNode) table = selectFirst(el.parentNode, "table");
      if (table && select(table, "tr").length > 1) {
        if (!baskets.some((b) => b.title === title)) {
          baskets.push(parseTable(table, title));
        }
      }
    }
  }

  // Strategy 4: Direct tables
  if (baskets.length === 0) {
    for (const tableEl of select(doc, "table")) {
      if (select(tableEl, "tr").length <= 1) continue;
      const caption = text(selectFirst(tableEl, "caption"));
      const firstRow = selectFirst(tableEl, "tr");
      const firstRowCells = firstRow ? select(firstRow, "td, th") : [];
      let title = caption;
      if (!title && firstRowCells.length === 1 && attr(firstRowCells[0], "colspan")) {
        title = text(firstRowCells[0]);
      }
      if (!title) {
        const prev = previousElement(tableEl);
        if (prev) title = text(prev);
      }
      baskets.push(parseTable(tableEl, title || `Basket ${baskets.length + 1}`));
    }
  }

  return baskets;
}

/** First following sibling element matching `selector`, like jQuery's .nextAll(selector).first(). */
function firstFollowingTable(node: Node): Node | undefined {
  let sibling = nextElement(node);
  while (sibling) {
    if (sibling.matches("table")) return sibling;
    sibling = nextElement(sibling);
  }
  return undefined;
}

/** Previous sibling element, like jQuery's .prev(). */
function previousElement(node: Node): Node | undefined {
  let sibling = node.previousSibling;
  while (sibling && sibling.nodeType !== 1) sibling = sibling.previousSibling;
  return sibling;
}

/** Concatenated trimmed text of every match, like jQuery's find(selector).text().trim(). */
function allText(container: Node, selector: string): string {
  return select(container, selector)
    .map((el) => el.textContent)
    .join("")
    .trim();
}

function parseTable(table: Node, title: string): CurriculumBasket {
  const items: CurriculumBasketItem[] = [];

  // First, build a map of dtr-data values per row from DataTables responsive details
  // Each <li class="dtr-details"> contains <li> with dtr-title & dtr-data spans
  const dtrRows: Record<number, Record<string, string>> = {};

  // Detect DataTables responsive row details
  for (const ul of select(table, "ul.dtr-details, .dtr-details")) {
    const row = closest(ul, "tr");
    const rowIdx = parseInt((row && attr(row, "data-dt-row")) || "-1");
    if (rowIdx < 0) continue;
    if (!dtrRows[rowIdx]) dtrRows[rowIdx] = {};
    for (const li of select(ul, "li")) {
      const colIdx = parseInt(attr(li, "data-dtr-index") || "-1");
      const titleText = allText(li, ".dtr-title").toLowerCase();
      const dataText = allText(li, ".dtr-data");
      if (colIdx >= 0) dtrRows[rowIdx][titleText] = dataText;
    }
  }

  // Parse the table header
  const headerRow = selectFirst(table, "tr");
  const headers: string[] = [];
  const headerThs = headerRow ? select(headerRow, "th") : [];
  const headerTds = headerRow ? select(headerRow, "td") : [];
  const firstRowIsHeader = headerThs.length > 0 ||
    (headerTds.length === 1 && !!attr(headerTds[0], "colspan"));

  for (const cell of headerRow ? select(headerRow, "th, td") : []) {
    const cellText = text(cell);
    const colspan = attr(cell, "colspan");
    if (cellText && !colspan && headers.length < 10) headers.push(cellText);
  }

  // Map column indices
  let codeIdx = -1, nameIdx = -1, creditIdx = -1, typeIdx = -1;
  headers.forEach((h, i) => {
    const hLower = h.toLowerCase();
    if (/course\s*(code|no)|s\.?no|#|code|paper\s*code/i.test(hLower)) codeIdx = i;
    else if (/course\s*name|subject|title|paper/i.test(hLower)) nameIdx = i;
    else if (/credit|cr/i.test(hLower)) creditIdx = i;
    else if (/type|category|mode/i.test(hLower)) typeIdx = i;
  });

  // Parse data rows
  select(table, "tr").forEach((row, ri) => {
    if (ri === 0 && firstRowIsHeader) return;
    const cells = select(row, "td");
    if (cells.length < 1) return;
    if (cells.length === 1 && attr(cells[0], "colspan")) return;

    const cellTexts = cells.map((cell) => text(cell));

    // Get dtr-data for this row
    const dtrIdx = parseInt(attr(row, "data-dt-row") || "-1");
    const dtrData = dtrIdx >= 0 ? dtrRows[dtrIdx] : undefined;

    let courseCode = "", courseName = "", courseType = "", creditsStr = "";

    // Priority: dtr-data values are most reliable (responsive detail rows)
    if (dtrData) {
      // Map dtr titles to fields
      for (const [key, val] of Object.entries(dtrData)) {
        if (/course\s*(code|no)|code/i.test(key)) courseCode = val;
        else if (/course\s*name|subject|paper/i.test(key)) courseName = val;
        else if (/credit|cr/i.test(key)) creditsStr = val;
        else if (/type|category|mode/i.test(key)) courseType = val;
      }
    }

    // Fallback: standard table cells
    if (!courseCode && codeIdx >= 0 && cellTexts[codeIdx]) courseCode = cellTexts[codeIdx];
    if (!courseName && nameIdx >= 0 && cellTexts[nameIdx]) courseName = cellTexts[nameIdx];
    if (!creditsStr && creditIdx >= 0 && cellTexts[creditIdx]) creditsStr = cellTexts[creditIdx];
    if (!courseType && typeIdx >= 0 && cellTexts[typeIdx]) courseType = cellTexts[typeIdx];

    // Auto-detect if still missing
    if (!courseCode && !courseName) {
      if (cellTexts[0] && /^[A-Z0-9]{2,}$/.test(cellTexts[0].replace(/\s/g, ""))) courseCode = cellTexts[0];
      if (!courseName && cellTexts.length >= 2) courseName = cellTexts[1] || cellTexts[0] || "";
      if (!courseCode && !courseName) return;
    }
    if (!creditsStr) {
      for (const t of cellTexts) {
        if (/^\d+(\.\d+)?$/.test(t)) { creditsStr = t; break; }
      }
    }

    const credits = parseFloat(creditsStr) || 0;
    items.push({ code: courseCode, name: courseName, credits, type: courseType || undefined });
  });

  const totalCredits = items.reduce((s, r) => s + r.credits, 0);
  return { title: title || "Courses", credits: totalCredits, items };
}
