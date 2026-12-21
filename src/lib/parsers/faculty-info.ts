import { attr, loadHtml, selectFirst, text } from "@/lib/html/parsec";

export interface FacultyInfoData {
  title: string;
  searchField: { name: string; placeholder: string } | null;
}

export function parseFacultyInfo(html: string): FacultyInfoData {
  const doc = loadHtml(html);
  const search = selectFirst(doc, "#searchEmployee");
  return {
    title: text(selectFirst(doc, "h3.box-title")),
    searchField: {
      name: attr(search, "name") || "searchEmployee",
      placeholder: attr(search, "placeholder") || "",
    },
  };
}
