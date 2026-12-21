import {
  attr,
  closest,
  loadHtml,
  nextElement,
  select,
  selectFirst,
  selectValue,
  text,
} from "@/lib/html/parsec";

export interface SemesterOption {
  value: string;
  text: string;
  selected: boolean;
}

export interface CoursePageData {
  title: string;
  semesters: SemesterOption[];
  formFields: Record<string, { value: string; type: string; label: string; options?: { value: string; text: string; selected: boolean }[] }>;
}

export function parseCoursePage(html: string): CoursePageData {
  const doc = loadHtml(html);
  const result: CoursePageData = {
    title: text(selectFirst(doc, "strong.fw-bold.h3")),
    semesters: [],
    formFields: {},
  };

  for (const opt of select(doc, "#semesterSubId option")) {
    const value = attr(opt, "value") || "";
    if (value) {
      result.semesters.push({
        value,
        text: text(opt),
        selected: opt.hasAttribute("selected"),
      });
    }
  }

  const fieldLabels: Record<string, string> = {};
  for (const el of select(doc, ".form-group .form-label.fw-bold")) {
    const label = text(el);
    const group = closest(el, ".form-group");
    const next = group ? nextElement(group) : undefined;
    const selectEl = next ? selectFirst(next, "select") : undefined;
    const name = attr(selectEl, "name");
    if (name && label) fieldLabels[name] = label;
  }

  for (const el of select(doc, "select")) {
    const name = attr(el, "name");
    if (!name || name === "semesterSubId") continue;
    const options: { value: string; text: string; selected: boolean }[] = [];
    for (const opt of select(el, "option")) {
      const val = attr(opt, "value") || "";
      if (val) {
        options.push({
          value: val,
          text: text(opt),
          selected: opt.hasAttribute("selected"),
        });
      }
    }
    result.formFields[name] = {
      type: "select",
      value: selectValue(el),
      label: fieldLabels[name] || name,
      options,
    };
  }

  return result;
}
