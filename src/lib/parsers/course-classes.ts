import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export interface CourseClassOption {
  slNo: string;
  classGroup: string;
  courseCode: string;
  courseTitle: string;
  courseType: string;
  classId: string;
  slot: string;
  faculty: string;
  /** Params that must be passed to the view-detail endpoint in this exact order. */
  viewParams: {
    semSubId: string;
    erpId: string;
    classId: string;
  };
}

const VIEW_PARAM_RE = /processViewStudentCourseDetail\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/;

/**
 * Extracts the "Class Group ... Faculty" table plus its View buttons from the
 * `getCourseDetailsForCoursePage` / `processViewStudentCourseDetail` fragments.
 *
 * The response is the class list you must choose from before opening the class
 * detail view - Sl.No is not a class number, Class Id is.
 */
export function parseCourseClasses(html: string): CourseClassOption[] {
  const doc = loadHtml(html);
  const classes: CourseClassOption[] = [];

  for (const table of select(doc, "table")) {
    for (const row of select(table, "tr")) {
      const cells = select(row, "td");
      if (cells.length < 8) continue;

      const view = selectFirst(row, 'button[onclick*="processViewStudentCourseDetail"]');
      if (!view) continue;

      const onclick = attr(view, "onclick") || "";
      const match = VIEW_PARAM_RE.exec(onclick);
      if (!match) continue;

      const [, semSubId, erpId, classId] = match;
      classes.push({
        slNo: text(cells[0]),
        classGroup: text(cells[1]),
        courseCode: text(cells[2]),
        courseTitle: text(cells[3]),
        courseType: text(cells[4]),
        classId: text(cells[5]) || classId,
        slot: text(cells[6]),
        faculty: text(cells[7]),
        viewParams: {
          semSubId,
          erpId,
          classId,
        },
      });
    }
  }

  return classes;
}
