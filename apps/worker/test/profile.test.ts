import type { ProgressSummary } from "@beeready/shared";
import { describe, expect, it } from "vitest";

import { EXAM_ID, signInGuest, validProfile } from "./helpers";

describe("PUT /api/profile", () => {
	it("accepts a valid profile and GET /api/progress returns it", async () => {
		const guest = await signInGuest();
		const res = await guest.put<ProgressSummary>("/api/profile", validProfile);
		expect(res.status).toBe(200);
		expect(res.body.profile).toMatchObject({ ...validProfile, unlocked: {}, placementPct: null });

		const p = await guest.progress();
		expect(p.profile).toMatchObject({ ...validProfile, unlocked: {}, placementPct: null });
		expect(typeof p.profile?.updatedAt).toBe("number");
		// With a profile, readiness is computed for the chosen exam.
		expect(p.readiness).not.toBeNull();
	});

	it.each([
		{ examDate: null, startMode: "placement", dailyGoal: 10 },
		{ examDate: "2027-03-01", startMode: "scratch", dailyGoal: 30 },
		{ examDate: "2028-02-29", startMode: "placement", dailyGoal: 20 },
	] as const)("accepts examDate=$examDate startMode=$startMode dailyGoal=$dailyGoal", async (fields) => {
		const guest = await signInGuest();
		const res = await guest.put<ProgressSummary>("/api/profile", { examId: EXAM_ID, ...fields });
		expect(res.status).toBe(200);
		expect((await guest.progress()).profile).toMatchObject({ examId: EXAM_ID, ...fields });
	});

	it("replaces the profile on a second PUT", async () => {
		const guest = await signInGuest();
		await guest.put("/api/profile", validProfile);
		const res = await guest.put("/api/profile", { ...validProfile, examDate: null, dailyGoal: 30 });
		expect(res.status).toBe(200);
		expect((await guest.progress()).profile).toMatchObject({ examDate: null, dailyGoal: 30 });
	});

	it.each<[string, unknown]>([
		["an unknown exam", { ...validProfile, examId: "nope" }],
		["an exam that is not available yet", { ...validProfile, examId: "ocsc-a-master" }],
		["a missing exam", { ...validProfile, examId: undefined }],
		["a date in another format", { ...validProfile, examDate: "01/03/2027" }],
		["an impossible date", { ...validProfile, examDate: "2027-02-30" }],
		["a missing examDate (must be null or a date)", { ...validProfile, examDate: undefined }],
		["an unknown startMode", { ...validProfile, startMode: "fast" }],
		["a dailyGoal that is not 10, 20 or 30", { ...validProfile, dailyGoal: 15 }],
		["a dailyGoal sent as a string", { ...validProfile, dailyGoal: "20" }],
		["an array", [validProfile]],
		["null", null],
	])("rejects %s with 400", async (_label, body) => {
		const guest = await signInGuest();
		await guest.put("/api/profile", validProfile);
		const res = await guest.put("/api/profile", body);
		expect(res.status).toBe(400);
		expect(res.body).toEqual({ error: "invalid_profile" });
		// The saved profile is untouched.
		expect((await guest.progress()).profile).toMatchObject(validProfile);
	});

	it("rejects a body that is not JSON", async () => {
		const guest = await signInGuest();
		const res = await guest.request("PUT", "/api/profile", undefined, { raw: "{not json" });
		expect(res.status).toBe(400);
		expect((await guest.progress()).profile).toBeNull();
	});
});
