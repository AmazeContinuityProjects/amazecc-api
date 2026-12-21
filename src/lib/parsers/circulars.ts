import { loadHtml, selectFirst, text } from "@/lib/html/parsec";
import type { Node } from "parsec-web";

export interface CircularItem {
  id?: string | null;
  title?: string;
  name?: string;
  children?: CircularItem[];
}

export interface CircularsData {
  title: string;
  circulars: CircularItem[];
}

export function parseCirculars(html: string): CircularsData {
  const doc = loadHtml(html);
  const result: CircularsData = {
    title: text(selectFirst(doc, "h3")),
    circulars: [],
  };

  function parseUl(ul: Node): CircularItem[] {
    const items: CircularItem[] = [];
    for (const li of ul.children.filter((n) => n.localName === "li")) {
      const span = li.children.find((n) => n.localName === "span");
      const link = li.children.find((n) => n.localName === "a");
      const childUl = li.children.find((n) => n.localName === "ul");

      if (link) {
        const onclick = link.getAttribute("onclick") || "";
        const idMatch = onclick.match(/viewCertificate\(['"]?([^'")\s]+)['"]?\)/);
        items.push({
          id: idMatch ? idMatch[1] : null,
          title: text(link),
        });
      } else if (span) {
        items.push({
          name: text(span),
          children: childUl ? parseUl(childUl) : [],
        });
      }
    }
    return items;
  }

  const tree = selectFirst(doc, "#tree1");
  if (tree) {
    result.circulars = parseUl(tree);
  }

  return result;
}
