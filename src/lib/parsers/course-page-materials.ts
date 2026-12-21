import { attr, collapse, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export interface CoursePageMaterialRef {
  /** Button label, e.g. "Reference Material I" / "Reference Material II". */
  label: string;
  materialId: string;
  /** VTOP's dd-mm-yyyy date string, passed back verbatim to /vtop/downloadPdf. */
  materialDate: string;
  classId: string;
  semSubId: string;
}

export interface CoursePagePlanRow {
  slNo: string;
  date: string;
  slot: string;
  topic: string;
  materials: CoursePageMaterialRef[];
}

export interface ParsedCoursePageMaterials {
  semesterSubId: string;
  classId: string;
  courseId: string;
  courseType: string;
  /** Params for the courseSyllabusDownload endpoint, from the syllabus button's data attributes. */
  syllabus: { courseId: string; courseType: string } | null;
  /** Lecture-plan rows; only rows carrying at least one material are interesting to callers. */
  rows: CoursePagePlanRow[];
  /** Total number of downloadable files across all rows. */
  uploadedCount: number;
}

const collapseStr = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * Extracts the teacher-uploaded reference material from the
 * `processViewStudentCourseDetail` ("Course Page View" detail) fragment.
 *
 * The detail page renders the lecture plan as a table with
 * Sl.No. / Date / Day Order-Slot / Topic / Reference Material columns. Each
 * material is a `getDownloadSemPdf` button whose data attributes carry the
 * exact payload `/vtop/downloadPdf` needs (semSubId, classId, materialId,
 * materialDate) — the generic table parser drops those, so a dedicated
 * parser is required.
 */
export function parseCoursePageMaterials(html: string): ParsedCoursePageMaterials {
  const empty: ParsedCoursePageMaterials = {
    semesterSubId: "",
    classId: "",
    courseId: "",
    courseType: "",
    syllabus: null,
    rows: [],
    uploadedCount: 0,
  };
  if (!html || typeof html !== "string") return empty;

  const doc = loadHtml(html);
  const hidden = (name: string) =>
    collapseStr(attr(selectFirst(doc, `input[type=hidden][name="${name}"]`), "value"));

  const semesterSubId = hidden("semesterSubId") || hidden("semSubId");
  const classId = hidden("classId");
  const courseId = hidden("courseId");
  const courseType = hidden("courseType");

  const syllabusBtn = selectFirst(doc, "button#courseSyllabusDownload, button[name=courseSyllabusDownload]");
  const syllabus = syllabusBtn
    ? {
        courseId: collapseStr(attr(syllabusBtn, "data-courseid")) || courseId,
        courseType: collapseStr(attr(syllabusBtn, "data-coursetype")) || courseType,
      }
    : null;

  const rows: CoursePagePlanRow[] = [];

  for (const table of select(doc, "table")) {
    // The lecture-plan table is the one whose header mentions both Sl.No. and Reference Material.
    const headerText = collapse(selectFirst(table, "thead tr")) || collapse(selectFirst(table, "tr"));
    if (!/sl\.?\s*no/i.test(headerText) || !/reference material/i.test(headerText)) continue;

    for (const row of select(table, "tbody tr")) {
      const cells = select(row, "td");
      if (cells.length < 4) continue;

      const materials: CoursePageMaterialRef[] = [];
      for (const btn of select(row, 'button[name="getDownloadSemPdf"]')) {
        const materialId = collapseStr(attr(btn, "data-matid"));
        const materialDate = collapseStr(attr(btn, "data-mdate"));
        if (!materialId || !materialDate) continue;
        materials.push({
          label: collapseStr(text(btn)) || "Reference Material",
          materialId,
          materialDate,
          classId: collapseStr(attr(btn, "data-clsid")) || classId,
          semSubId: collapseStr(attr(btn, "data-semid")) || semesterSubId,
        });
      }

      rows.push({
        slNo: collapse(cells[0]),
        date: collapse(cells[1]),
        slot: collapse(cells[2]),
        topic: collapse(cells[3]),
        materials,
      });
    }
  }

  const uploadedCount = rows.reduce((n, r) => n + r.materials.length, 0);
  return { semesterSubId, classId, courseId, courseType, syllabus, rows, uploadedCount };
}
