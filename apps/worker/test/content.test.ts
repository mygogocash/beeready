import { describe, expect, it } from "vitest";

import { PACKS, answerKey, checkableQuestion, practicePool, questionContext, revealOf } from "../src/content";
import { d1Read } from "../src/db/session";
import { LESSONS, kruQuestions, lessonContent, validateKruContent } from "../src/kru/content";

describe("lazy content exports and d1Read helper", () => {
	it("exposes lazy-backed Proxy maps and records with full Map/Record compatibility", () => {
		expect(answerKey instanceof Map).toBe(true);
		expect(kruQuestions instanceof Map).toBe(true);
		expect(answerKey.size).toBeGreaterThan(0);
		expect(kruQuestions.size).toBeGreaterThan(0);
		expect(Object.keys(PACKS).length).toBe(4);

		const pool = practicePool();
		expect(pool.length).toBeGreaterThan(0);
		const firstId = pool[0]!;
		expect(answerKey.has(firstId)).toBe(true);
		expect(answerKey.get(firstId)).toBeTruthy();
		expect(checkableQuestion(firstId)?.id).toBe(firstId);
		expect(revealOf(firstId)?.explanation).toBeTruthy();
		expect(questionContext(firstId)?.question.id).toBe(firstId);
		expect([...answerKey.keys()].length).toBe(answerKey.size);

		const lessonKeys = Object.keys(LESSONS);
		expect(lessonKeys.length).toBeGreaterThan(0);
		expect(lessonKeys[0]! in LESSONS).toBe(true);
		expect(Object.values(LESSONS).length).toBe(lessonKeys.length);
		expect(lessonContent(lessonKeys[0]!)).toBeTruthy();
		expect(validateKruContent()).toEqual([]);
	});

	it("d1Read uses withSession(constraint) only when D1_READ_REPLICATION === 'on'", () => {
		const fakeSession = { prepare: () => ({}), batch: async () => [], getBookmark: () => null };
		const calls: string[] = [];
		const fakeDb = {
			withSession(constraint: string) {
				calls.push(constraint);
				return fakeSession;
			},
		} as unknown as D1Database;

		expect(d1Read({ DB: fakeDb })).toBe(fakeDb);
		expect(d1Read({ DB: fakeDb, D1_READ_REPLICATION: "off" })).toBe(fakeDb);
		expect(calls).toEqual([]);

		expect(d1Read({ DB: fakeDb, D1_READ_REPLICATION: "on" })).toBe(fakeSession);
		expect(d1Read({ DB: fakeDb, D1_READ_REPLICATION: "on" }, "first-primary")).toBe(fakeSession);
		expect(calls).toEqual(["first-unconstrained", "first-primary"]);

		const dbNoSession = {} as D1Database;
		expect(d1Read({ DB: dbNoSession, D1_READ_REPLICATION: "on" })).toBe(dbNoSession);
	});
});
