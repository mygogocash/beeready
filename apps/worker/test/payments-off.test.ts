import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { billingEnabled } from "../src/billing";
import type { Env } from "../src/env";
import { promptpayEnabled } from "../src/promptpay";

// L, 2026-12-22: no money moves through the site. A Stripe key or a PromptPay ID added by mistake must not turn it on.
describe("payments stay off unless PAYMENTS_OPEN is exactly yes", () => {
	const withKeys = (open: string | undefined) => ({ ...(env as unknown as Env), PAYMENTS_OPEN: open }) as Env;

	it("is off with keys present and no switch", () => {
		for (const open of [undefined, "", "true", "1", "YES"]) {
			expect(billingEnabled(withKeys(open))).toBe(false);
			expect(promptpayEnabled(withKeys(open))).toBe(false);
		}
	});

	it("is on only with the explicit switch", () => {
		expect(billingEnabled(withKeys("yes"))).toBe(true);
		expect(promptpayEnabled(withKeys("yes"))).toBe(true);
	});
});
