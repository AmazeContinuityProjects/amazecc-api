import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export interface SemesterOption {
  value: string;
  text: string;
  selected: boolean;
}

export interface FeedbackRow {
  feedbackType: string;
  midSemester: string;
  teeSemester: string;
}

export interface FeedbackStatusData {
  title: string;
  semesters: SemesterOption[];
  feedbackTable: FeedbackRow[];
}

export function parseFeedbackStatus(html: string): FeedbackStatusData {
  const doc = loadHtml(html);
  const result: FeedbackStatusData = {
    title: text(selectFirst(doc, "h3.box-title")),
    semesters: [],
    feedbackTable: [],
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

  for (const row of select(doc, "table.table-bordered tbody tr")) {
    const cells = select(row, "td");
    if (cells.length >= 3) {
      result.feedbackTable.push({
        feedbackType: text(cells[0]),
        midSemester: text(cells[1]),
        teeSemester: text(cells[2]),
      });
    }
  }

  return result;
}
