import {
	env,
	createExecutionContext,
	waitOnExecutionContext,
	SELF,
} from "cloudflare:test";
import { describe, it, expect, vi, afterEach } from "vitest";
import worker from "../src/index";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

describe("Contact API worker", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("responds to GET /health with 200 ok", async () => {
		const response = await SELF.fetch("https://example.com/health");
		expect(response.status).toBe(200);
		const body = (await response.json()) as { status: string; timestamp: string };
		expect(body.status).toBe("ok");
		expect(typeof body.timestamp).toBe("string");
	});

	it("handles OPTIONS preflight requests", async () => {
		const response = await SELF.fetch("https://example.com/", {
			method: "OPTIONS",
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
		expect(response.headers.get("Access-Control-Allow-Methods")).toContain("GET");
		expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
	});

	it("returns 405 for non-POST requests to /", async () => {
		const response = await SELF.fetch("https://example.com/");
		expect(response.status).toBe(405);
		expect(await response.text()).toBe("Method not allowed");
	});

	it("returns 200 without sending email when honeypot bot_field is filled", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		const request = new IncomingRequest("https://example.com/", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "Bot",
				email: "bot@example.com",
				message: "Spam",
				bot_field: "gotcha",
			}),
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ success: true });
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("returns 400 when required fields are missing", async () => {
		const request = new IncomingRequest("https://example.com/", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: "Alice" }),
		});
		const ctx = createExecutionContext();
		const response = await worker.fetch(request, env, ctx);
		await waitOnExecutionContext(ctx);

		expect(response.status).toBe(400);
		const body = (await response.json()) as { error: string };
		expect(body.error).toContain("Missing required fields");
	});

	it("sends email via Resend API on valid POST", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
			new Response(JSON.stringify({ id: "email_123" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);

		const request = new IncomingRequest("https://example.com/", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				name: "Alice",
				email: "alice@example.com",
				message: "Hello!",
			}),
		});
		const ctx = createExecutionContext();
		const testEnv = {
			...env,
			RESEND_API_KEY: "re_test_key",
			MY_EMAIL: "owner@example.com",
			FROM_EMAIL: "Acme <onboarding@resend.dev>",
		};
		const response = await worker.fetch(request, testEnv, ctx);
		await waitOnExecutionContext(ctx);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			success: true,
			data: { id: "email_123" },
		});
	});
});
