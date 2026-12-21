import VTOPClient from "@/lib/clients/VTOPClient";
import { loadHtml, select } from "@/lib/html/parsec";
import { URLSearchParams } from "url";
import { CourseItem, CGPA } from "@/types/data/marks";
import { parseMarksHtml } from "@/lib/marksParse";


export async function getMarks(cookies: string[] | string, authorizedID: string, csrf: string, semesterId: string, client: ReturnType<typeof VTOPClient>, courseCreditMap: Record<string, number>): Promise<{ courses: CourseItem[]; cgpa: CGPA } | string> {
    try {
        const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;

        const marksRes = await client.post(
            "/vtop/examinations/doStudentMarkView",
            new URLSearchParams({
                authorizedID: String(authorizedID),
                semesterSubId: semesterId ?? "",
                _csrf: String(csrf),
                x: Date.now().toString(),
            }).toString(),
            {
                headers: {
                    Cookie: cookieHeader,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
                },
            }
        );

        const courses: CourseItem[] = parseMarksHtml(marksRes.data, courseCreditMap);

        // const aceGroups = new Map<string, { theory?: CourseItem; lab?: CourseItem }>();

        // for (const course of courses) {
        //     if (course.courseType === "Theory Only") {
        //         const validatedComponent = validateCourseComponent(course);
        //         if (validatedComponent) {
        //             await AddClassData(course.classNbr, maskUserID(authorizedID), Math.ceil(validatedComponent.totalWeightageMark));
        //         }
        //         continue;
        //     }
        //     if (course.courseSystem !== "ACE") {
        //         continue;
        //     }
        //     const componentType = getACEComponentType(course.courseType);
        //     if (!componentType) {
        //         continue;
        //     }
        //     const groupedCourse = aceGroups.get(course.courseCode) ?? {};
        //     groupedCourse[componentType] = course;
        //     aceGroups.set(course.courseCode, groupedCourse);
        // }

        // for (const [courseCode, groupedCourse] of aceGroups) {
        //     const theoryComponent = groupedCourse.theory;
        //     const labComponent = groupedCourse.lab;

        //     if (!theoryComponent || !labComponent) {
        //         continue;
        //     }

        //     const validatedTheory = validateCourseComponent(theoryComponent);
        //     const validatedLab = validateCourseComponent(labComponent);

        //     if (!validatedTheory || !validatedLab) {
        //         continue;
        //     }

        //     const theoryCredits = courseCreditMap[`${courseCode}(T)`] ?? 0;
        //     const labCredits = courseCreditMap[`${courseCode}(L)`] ?? 0;
        //     const totalCredits = theoryCredits + labCredits;

        //     if (totalCredits <= 0) {
        //         continue;
        //     }

        //     // Weighted aggregation combines the validated theory and lab marks using their separate credits.
        //     const finalMark =
        //         ((validatedTheory.totalWeightageMark * theoryCredits) + (validatedLab.totalWeightageMark * labCredits)) /
        //         totalCredits;

        //     // Use the theory component's classNbr as the identifier for class statistics
        //     const classIdentifier = theoryComponent?.classNbr;
        //     await AddClassData(classIdentifier, maskUserID(authorizedID), Math.ceil(finalMark));
        // }

        const creditsRes = await client.post(
            "/vtop/get/dashboard/current/cgpa/credits",
            new URLSearchParams({
                authorizedID,
                _csrf: csrf,
                x: Date.now().toString(),
            }).toString(),
            {
                headers: {
                    Cookie: cookieHeader,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
                },
            }
        );

        const creditsDoc = loadHtml(creditsRes.data);
        const cgpa: CGPA = {};

        for (const el of select(creditsDoc, ".list-group-item")) {
            const label = select(el, "span.card-title").map((n) => n.textContent).join("").trim();
            const value = select(el, "span.fontcolor3 span").map((n) => n.textContent).join("").trim();

            if (label.includes("Total Credits Required")) cgpa.creditsRequired = value;
            else if (label.includes("Earned Credits")) cgpa.creditsEarned = value;
            else if (label.includes("Current CGPA")) cgpa.cgpa = value;
            else if (label.includes("Non-graded Core Requirement"))
                cgpa.nonGradedRequirement = value;
        }

        return { courses, cgpa };
    } catch (err: unknown) {
        console.error(err);
        const message = err instanceof Error ? err.message : 'Unknown error';
        throw new Error(`Failed to fetch marks: ${message}`);
    }
}
