import type { KeyedQuestion, KruSetInfo } from "@beeready/shared";
import { describe, expect, it } from "vitest";

import { selectQuestionsForSet } from "../src/kru/content-r2";

const q = (id: string, prompt: string): KeyedQuestion =>
	({ id, subjectId: "s", topicId: "t", prompt, choices: ["a", "b", "c", "d"], answerIndex: 0, explanation: "x" }) as KeyedQuestion;
const pool = (tag: string, n: number) => Array.from({ length: n }, (_, i) => q(`${tag}${i}`, `${tag} question ${i}`));
const full = (number: number, questionCount: number) => ({ id: `a-full-${number}`, kind: "full", number, questionCount, topicIds: [] }) as unknown as KruSetInfo;

describe("a full set drawn from the subject pools", () => {
	it("gives different sets a different exam", () => {
		const pools = [pool("a", 40), pool("b", 20), pool("c", 20)];
		const ids = (n: number) => selectQuestionsForSet(full(n, 20), pools).map((x) => x.id);
		expect(ids(2)).not.toEqual(ids(3));
		expect(ids(2)).toHaveLength(20);
		expect(new Set(ids(2)).size).toBe(20);
	});
	it("does not pick the same wording twice", () => {
		const dup = [q("x1", "same stem"), q("x2", "same stem"), q("x3", "other stem")];
		const picked = selectQuestionsForSet(full(2, 3), [dup]);
		expect(picked.map((x) => x.prompt)).toEqual(["same stem", "other stem"]);
	});
});
