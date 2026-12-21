import { attr, loadHtml, select, selectFirst, selectValue, text } from "@/lib/html/parsec";

export interface DayboarderData {
  title: string;
  fields: Record<string, { value: string; type: string; label: string; options?: { value: string; text: string; selected: boolean }[] }>;
}

export function parseDayboarder(html: string): DayboarderData {
  const doc = loadHtml(html);
  const result: DayboarderData = {
    title: text(selectFirst(doc, "h3.box-title")),
    fields: {},
  };

  const fieldLabels: Record<string, string> = {};
  for (const group of select(doc, ".form-group")) {
    const label = text(selectFirst(group, "label"));
    const input = selectFirst(group, "input, select");
    const name = attr(input, "name");
    if (name && label) fieldLabels[name] = label;
  }

  for (const el of select(doc, "input, select")) {
    const name = attr(el, "name");
    if (!name || name === "_csrf" || name === "authorizedID") continue;
    const label = fieldLabels[name] || name;
    if (el.localName === "select") {
      const options: { value: string; text: string; selected: boolean }[] = [];
      for (const opt of select(el, "option")) {
        options.push({
          value: attr(opt, "value") || text(opt),
          text: text(opt),
          selected: opt.hasAttribute("selected"),
        });
      }
      result.fields[name] = { type: "select", value: selectValue(el), label, options };
    } else {
      result.fields[name] = {
        type: attr(el, "type") || "text",
        value: attr(el, "value") || "",
        label,
      };
    }
  }

  return result;
}
