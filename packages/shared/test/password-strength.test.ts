import { describe, expect, it } from "vitest";

import { birthdayFromThai, isWeakPassword } from "../src";

describe("isWeakPassword", () => {
	it("refuses the plain cases", () => {
		for (const p of ["12345678", "１２３４５６７８", "ｐａｓｓｗｏｒｄ１２３", "password123", "aaaaaaaa", "abcdefgh", "87654321", "20251225", "Password123", "QWERTYUI"]) {
			expect(isWeakPassword(p), p).toBe(true);
		}
	});
	it("lets a normal password through", () => {
		for (const p of ["correct horse 8", "honey-pass-123", "บีเรดดี้2569!", "a1b2c3d4e5", "12345678901234"]) {
			expect(isWeakPassword(p), p).toBe(false);
		}
	});
});

describe("birthdayFromThai", () => {
	it("refuses a year that is not a person's birth year", () => {
		expect(birthdayFromThai(1, 1, 1997)).toBeNull(); // พ.ศ. 1997 = 1454
		expect(birthdayFromThai(1, 1, 3000)).toBeNull();
		expect(birthdayFromThai(15, 6, 2540)).toBe("1997-06-15");
	});
});
