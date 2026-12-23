import { NextResponse } from "@/hono/next-compat";
import VTOPClient from "@/lib/clients/VTOPClient";
import { hostel, leaveItem } from "@/types/data/hostel";
import { loadHtml, select, text } from "@/lib/html/parsec";
import { URLSearchParams } from "url";






/**
 * @openapi
 * /api/hostel:
 *   post:
 *     tags:
 *       - Hostel
 *     summary: POST endpoint for /api/hostel
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               cookies:
 *                 type: string
 *               authorizedID:
 *                 type: string
 *               csrf:
 *                 type: string
 *     responses:
 *       200:
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       400:
 *         description: Bad Request
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal Server Error
 */

export async function POST(req: Request) {
    try {
        const {  cookies, authorizedID, csrf  } = await req.json().catch(()=>({}));

        const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;
        if (!csrf || !authorizedID) {
            return NextResponse.json({ error: "Missing csrf or authorizedID" }, { status: 400 });
        }

        const client = VTOPClient();

        const loadProfile = () => client.post(
            "/vtop/studentsRecord/StudentProfileAllView",
            new URLSearchParams({
                verifyMenu: "true",
                authorizedID,
                _csrf: csrf,
                nocache: Date.now().toString(),
            }).toString(),
            {
                headers: {
                    Cookie: cookieHeader,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
                },
            }
        );

        const openLeave = () => client.post(
            "/vtop/hostels/student/leave/1",
            new URLSearchParams({
                verifyMenu: "true",
                authorizedID,
                _csrf: csrf,
                nocache: Date.now().toString(),
            }).toString(),
            {
                headers: {
                    Cookie: cookieHeader,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
                },
            }
        );

        const loadLeaveHistory = () => client.post(
            "/vtop/hostels/student/leave/6",
            new URLSearchParams({
                history: "",
                authorizedID,
                _csrf: csrf,
                form: "undefined",
                control: "history",
                x: Date.now().toString(),
            }).toString(),
            {
                headers: {
                    Cookie: cookieHeader,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: "https://vtopcc.vit.ac.in/vtop/hostels/student/leave/1",
                },
            }
        );

        const loadActiveLeave = () => client.post(
            "/vtop/hostels/student/leave/4",
            new URLSearchParams({
                status: "",
                authorizedID,
                _csrf: csrf,
                form: "undefined",
                control: "status",
                x: Date.now().toString(),
            }).toString(),
            {
                headers: {
                    Cookie: cookieHeader,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: "https://vtopcc.vit.ac.in/vtop/hostels/student/leave/1",
                },
            }
        );

        // VTOP mixes up the leave pages when they load at the same time, so
        // they take turns. Awaiting everything together also means a failed
        // request is always caught, instead of stopping the server.
        const [hostelRes, [leaveRes, activeLeaveRes]] = await Promise.all([
            loadProfile(),
            (async () => {
                await openLeave();
                return [await loadLeaveHistory(), await loadActiveLeave()] as const;
            })(),
        ]);

        const hostelDoc = loadHtml(hostelRes.data);
        const leaveDoc = loadHtml(leaveRes.data);
        const appliedLeaveDoc = loadHtml(activeLeaveRes.data);
        const leaveRows = select(leaveDoc, "#LeaveHistoryTable tbody tr");
        const appliedLeaveRows = select(appliedLeaveDoc, "#LeaveAppliedTable tbody tr");

        const hostelInfo: hostel = {};

        for (const row of select(hostelDoc, "table tr")) {
            const cols = select(row, "td");
            if (cols.length < 2) continue;

            const label = text(cols[0]);
            const value = text(cols[1]);

            if (label.includes("GENDER")) {
                hostelInfo.gender = value;
            } else if (label.includes("HOSTELLER")) {
                hostelInfo.isHosteller = value === "HOSTELLER";
            }

            if (label.includes("Block Name")) {
                hostelInfo.blockName = value.split(" ")[0] || "NOT ALLOTED";
            } else if (label.includes("Room No")) {
                hostelInfo.roomNo = value;
            } else if (label.includes("Mess Information")) {
                hostelInfo.messInfo = value.split(" ")[0] || "NOT ALLOTED";
                if (hostelInfo.messInfo.length > 7) {
                    if (hostelInfo.messInfo === "NON") hostelInfo.messInfo = "NON VEG";
                    else if (hostelInfo.messInfo === "FOOD") hostelInfo.messInfo = "FOOD PARK";
                    else hostelInfo.messInfo = "NOT ALLOTED";
                }
            }
        }

        const leaveMap = new Map<string, leaveItem>();
        for (const row of leaveRows) {
            const cells = select(row, "td");

            if (cells.length >= 8) {
                const leave: leaveItem = {
                    leaveId: text(cells[1]),
                    visitPlace: text(cells[2]),
                    reason: text(cells[3]),
                    leaveType: text(cells[4]),
                    from: text(cells[5]),
                    to: text(cells[6]),
                    status: text(cells[7]),
                    remarks: text(cells[8]),
                };

                leaveMap.set(leave.leaveId, leave);
            }
        }
        for (const row of appliedLeaveRows) {
            const cells = select(row, "td");

            if (cells.length >= 9) {
                const leave: leaveItem = {
                    leaveId: text(cells[2]),
                    visitPlace: text(cells[3]),
                    reason: text(cells[4]),
                    leaveType: text(cells[5]),
                    from: text(cells[6]),
                    to: text(cells[7]),
                    status: text(cells[8]),
                    remarks: text(cells[9]),
                };

                leaveMap.set(leave.leaveId, leave);
            }
        }
        const leaveHistory = Array.from(leaveMap.values());

        return NextResponse.json({ hostelInfo, leaveHistory }, { status: 200 });
    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}


