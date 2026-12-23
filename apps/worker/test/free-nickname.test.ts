import { describe, expect, it } from "vitest";
import { cleanProfile } from "../src/free-round";

describe("free round nickname", () => {
	it("keeps real names", () => {
		expect(cleanProfile({ nickname: "มายด์" }).nickname).toBe("มายด์");
		expect(cleanProfile({ nickname: "Mind 7" }).nickname).toBe("Mind 7");
	});
	it("replaces names with no letter or digit", () => {
		for (const n of ["", "   ", "เเเ", "ะาิ", "!!!", "่้๊"]) expect(cleanProfile({ nickname: n }).nickname).toBe("ว่าที่ครู");
	});
});
