import { describe, expect, it } from "vitest";
import { extractVtopRegisterNo, isRegistrationNumber, parseStudentProfile, VtopRegisterNoExtractionError } from "./student-profile";
import { parseStudentProfile as parseAlternateProfile } from "./student-profile.htmlparser2";

const header = (value = "22BCE1234") => `<div class="profile-header"><label for="regno">REGISTER NUMBER:</label>\n<label for="no">${value}</label></div>`;
const row = (label: string, value: string) => `<table><tr><td>${label}</td><td>${value}</td></tr></table>`;
const expectFailure = (html: string, code: string) => {
  for (const parse of [extractVtopRegisterNo, parseStudentProfile, parseAlternateProfile]) {
    expect(() => parse(html)).toThrowError(expect.objectContaining({ code }));
  }
};

describe("VTOP profile registration number", () => {
  it("extracts the associated header value in both production parsers", () => {
    const html = header() + row("APPLICATION NUMBER", "99XYZ9999") + row("ROLL NUMBER", "88ABC8888");
    expect(extractVtopRegisterNo(html)).toBe("22BCE1234");
    expect(parseStudentProfile(html).registerNo).toBe("22BCE1234");
    expect(parseAlternateProfile(html).registerNo).toBe("22BCE1234");
  });
  it.each(["APPLICATION NUMBER", "ROLL NUMBER"])("rejects %s as a fallback", label => {
    expectFailure(row(label, "22BCE1234"), "REGISTER_NUMBER_MISSING");
  });
  it("rejects missing registration fields", () => expectFailure("<div></div>", "REGISTER_NUMBER_MISSING"));
  it("rejects conflicting duplicate labels", () => expectFailure(header() + header("22BCE5678"), "REGISTER_NUMBER_AMBIGUOUS"));
  it("rejects identical duplicate labels", () => expectFailure(header() + header(), "REGISTER_NUMBER_AMBIGUOUS"));
  it("rejects multiple value labels in the same container", () => expectFailure('<div><label for="regno">REGISTER NUMBER:</label><label for="no">22BCE1234</label><label for="no">22BCE5678</label></div>', "REGISTER_NUMBER_AMBIGUOUS"));
  it("rejects a value that is not the immediately following element", () => expectFailure('<div><label for="regno">REGISTER NUMBER:</label><span></span><label for="no">22BCE1234</label></div>', "REGISTER_NUMBER_MISSING"));
  it("normalizes surrounding and label whitespace", () => expect(extractVtopRegisterNo('<div><label for="regno">  REGISTER  \n NUMBER: </label>\n<label for="no"> 22BCE1234  </label></div>')).toBe("22BCE1234"));
  it.each(["22BCE123", "22bce1234", "22B CE1234", "123456789"])('rejects malformed value %s', value => expectFailure(header(value), "REGISTER_NUMBER_MALFORMED"));
  it("preserves the existing registration number predicate contract", () => {
    expect(isRegistrationNumber(" 22bce1234 ")).toBe(true);
    expect(isRegistrationNumber("12345678")).toBe(false);
    expect(new VtopRegisterNoExtractionError("REGISTER_NUMBER_MISSING")).toBeInstanceOf(Error);
  });
});
