import { describe, expect, it } from "vitest";
import { parseAcknowledgement } from "./acknowledgement";

describe("parseAcknowledgement", () => {
  it("returns empty data for a page with no tables instead of throwing", () => {
    // VTOP error pages have no tables; indexing the table list used to crash.
    expect(parseAcknowledgement("")).toEqual({
      applicationNo: "",
      registerNo: "",
      name: "",
      programme: "",
      campus: "",
      branch: "",
      documents: [],
    });
  });

  it("reads student fields and document rows from the real layout", () => {
    const html = `
      <h3 class="box-title">Acknowledgement</h3>
      <table><tr><td>Application No</td><td>APP123</td><td>Register No</td><td>22BCE1234</td></tr></table>
      <table>
        <tr><th>S.No</th><th>Document Name</th><th>Status</th></tr>
        <tr><td>1.</td><td>Aadhaar</td><td>Received</td></tr>
      </table>`;
    const out = parseAcknowledgement(html);
    expect(out.applicationNo).toBe("APP123");
    expect(out.registerNo).toBe("22BCE1234");
    expect(out.documents).toEqual([{ serialNo: "1", documentName: "Aadhaar", status: "Received" }]);
  });
});
