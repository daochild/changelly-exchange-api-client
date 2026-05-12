import assert from "node:assert/strict";
import * as process from "node:process";
import crypto from "node:crypto";
import { expect } from "chai";
import { Changelly } from "../src";
import "dotenv/config";
import successResponse from "./http/success-example-response.json";
import errorResponse from "./http/error-example-response.json";

const originalFetch = globalThis.fetch;
const originalConsoleWarn = console.warn;

const makeJsonResponse = (data: unknown, status = 200): Response =>
    ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => data,
    }) as Response;

const generateKeys = () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "pkcs1", format: "der" },
        privateKeyEncoding: { type: "pkcs8", format: "der" },
    });

    return {
        privateKey: privateKey.toString("hex"),
        publicKey: publicKey.toString("base64"),
        apiBase64: crypto.createHash("sha256").update(publicKey).digest("base64"),
    };
};

const createClient = () => {
    const keys = generateKeys();

    return new Changelly(keys.apiBase64, keys.privateKey);
};

const stubFetch = (implementation: typeof globalThis.fetch) => {
    globalThis.fetch = implementation;
};

describe("static methods check", () => {
    it("returns the expected agreement message", () => {
        expect(Changelly.agreeWithKycMessage()).to.equal(
            "Exchange services provided by Changelly. By clicking \u201cAccept\u201d, I acknowledge and understand that my transaction may trigger AML/KYC verification according to Changelly AML/KYC\u201d",
        );
    });

    it("returns the expected KYC request message", () => {
        expect(Changelly.kycRequestMessage()).to.equal(
            "Your transaction has been frozen. Please contact with Changelly security team at security@changelly.com in order to pass the KYC procedure.",
        );
    });
});

describe("unit tests", () => {
    afterEach(() => {
        globalThis.fetch = originalFetch;
        console.warn = originalConsoleWarn;
    });

    it("initializes with a generated PKCS#8 private key", () => {
        expect(() => createClient()).not.to.throw();
    });

    it("rejects empty pair arrays before making a request", async () => {
        const client = createClient();
        let fetchCalled = false;

        stubFetch(async () => {
            fetchCalled = true;

            return makeJsonResponse({ result: [] });
        });

        await assert.rejects(client.getPairsParams([]), /Pairs empty/);
        await assert.rejects(client.getFixRate([]), /Pairs empty/);
        await assert.rejects(client.getFixRateForAmount([]), /Pairs empty/);
        expect(fetchCalled).to.equal(false);
    });

    it("builds a signed JSON-RPC request and returns the result", async () => {
        const client = createClient();
        let capturedUrl = "";
        let capturedBody: any;
        let capturedHeaders: Record<string, string> = {};

        stubFetch(async (url, init) => {
            capturedUrl = String(url);
            capturedBody = JSON.parse(String(init?.body));
            capturedHeaders = (init?.headers ?? {}) as Record<string, string>;

            return makeJsonResponse({ result: ["btc", "eth"] });
        });

        const result = await client.getCurrencies();

        expect(result).to.deep.equal(["btc", "eth"]);
        expect(capturedUrl).to.equal(Changelly.url);
        expect(capturedBody.jsonrpc).to.equal(Changelly.version);
        expect(capturedBody.method).to.equal("getCurrencies");
        expect(capturedBody.params).to.deep.equal({});
        expect(capturedBody.id).to.match(
            /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i,
        );
        expect(capturedHeaders["Content-Type"]).to.equal("application/json");
        expect(capturedHeaders["X-Api-Key"]).to.be.a("string").and.not.empty;
        expect(capturedHeaders["X-Api-Signature"]).to.be.a("string").and.not.empty;
    });

    it("maps wrapper methods to the expected RPC method names and params", async () => {
        const client = createClient();
        const calls: Array<{ method: string; params: unknown }> = [];
        const queue: unknown[] = [];

        stubFetch(async (_url, init) => {
            const body = JSON.parse(String(init?.body));

            calls.push({ method: body.method, params: body.params });

            return makeJsonResponse({ result: queue.shift() });
        });

        const createTransactionParams = {
            from: "btc", to: "eth", address: "0xabc", extraId: "memo-1", amountFrom: "0.1",
        };
        const createFixTransactionParams = {
            from: "btc", to: "eth", address: "0xabc", amountFrom: "0.1", rateId: "rate-1", refundAddress: "bc1refund",
        };
        const pairParams = [{ from: "btc", to: "eth" }];
        const exchangeAmountParams = [{ from: "btc", to: "eth", amountFrom: "1" }];
        const searchTransactionsParams = { id: ["tx-1"], status: ["finished"] };

        queue.push(
            { id: "tx-1" }, { id: "fixed-1" }, ["btc", "eth"], [{ ticker: "btc" }],
            [{ from: "btc", to: "eth" }], "0.001", [{ amountTo: "12" }],
            [{ id: "tx-1" }], "finished", [{ id: "rate-1" }], [{ id: "rate-2" }],
            { result: true, message: "ok" },
        );

        const warned: string[] = [];
        console.warn = ((message?: unknown) => warned.push(String(message))) as typeof console.warn;

        await client.createTransaction(createTransactionParams as any);
        await client.createFixTransaction(createFixTransactionParams as any);
        await client.getCurrencies();
        await client.getCurrenciesFull();
        await client.getPairsParams(pairParams);
        await client.getMinAmount("btc", "eth");
        await client.getExchangeAmount(exchangeAmountParams);
        await client.getTransactions(searchTransactionsParams as any);
        await client.getStatus("tx-1");
        await client.getFixRate(pairParams);
        await client.getFixRateForAmount(exchangeAmountParams);
        await client.validateAddress("btc", "bc1address");

        expect(calls).to.deep.equal([
            { method: "createTransaction", params: createTransactionParams },
            { method: "createFixTransaction", params: createFixTransactionParams },
            { method: "getCurrencies", params: {} },
            { method: "getCurrenciesFull", params: {} },
            { method: "getPairsParams", params: pairParams },
            { method: "getMinAmount", params: { from: "btc", to: "eth" } },
            { method: "getExchangeAmount", params: exchangeAmountParams },
            { method: "getTransactions", params: searchTransactionsParams },
            { method: "getStatus", params: { id: "tx-1" } },
            { method: "getFixRate", params: pairParams },
            { method: "getFixRateForAmount", params: exchangeAmountParams },
            { method: "validateAddress", params: { currency: "btc", address: "bc1address" } },
        ]);
        expect(warned).to.deep.equal(["getMinAmount: method DEPRECATED"]);
    });

    it("rejects API-level errors from the JSON-RPC response", async () => {
        const client = createClient();
        const apiError = { code: 123, message: "Bad request" };

        stubFetch(async () => makeJsonResponse({ error: apiError }));

        await assert.rejects(client.getCurrencies(), error => error === apiError);
    });

    it("rejects HTTP non-2xx responses with the status code", async () => {
        const client = createClient();

        stubFetch(async () => makeJsonResponse({}, 503));

        await assert.rejects(client.getCurrencies(), /HTTP 503/);
    });

    it("rejects network-level TypeError using the message string", async () => {
        const client = createClient();

        stubFetch(async () => {
            throw new TypeError("fetch failed");
        });

        await assert.rejects(client.getCurrencies(), /fetch failed/);
    });

    it("rethrows non-TypeError fetch errors as-is", async () => {
        const client = createClient();
        const error = new Error("unexpected failure");

        stubFetch(async () => {
            throw error;
        });

        await assert.rejects(client.getCurrencies(), thrown => thrown === error);
    });

    it("resolves with result from a real success response fixture", async () => {
        const client = createClient();

        stubFetch(async () => makeJsonResponse(successResponse));

        const result = await client.getStatus("test");

        expect(result).to.equal(successResponse.result);
    });

    it("rejects with the full error object from a real error response fixture", async () => {
        const client = createClient();

        stubFetch(async () => makeJsonResponse(errorResponse));

        await assert.rejects(client.getCurrencies(), (err: typeof errorResponse.error) => {
            expect(err).to.deep.equal(errorResponse.error);
            expect(err.code).to.equal(-32602);
            expect(err.message).to.include("Maximum amount");
            expect(err.data.limits.max.from).to.equal("1.02533854");

            return true;
        });
    });
});

describe("live API smoke tests", () => {
    const hasCredentials = Boolean(
        process.env.CHANGELLY_API_KEY?.trim() &&
            process.env.CHANGELLY_PRIVATE_KEY?.trim(),
    );

    const maybeIt = hasCredentials ? it : it.skip;

    maybeIt("initializes with real credentials from the environment", () => {
        expect(
            () =>
                new Changelly(
                    String(process.env.CHANGELLY_API_KEY).trim(),
                    String(process.env.CHANGELLY_PRIVATE_KEY).trim(),
                ),
        ).not.to.throw();
    });

    maybeIt("calls getCurrencies against the live API", async () => {
        const changelly = new Changelly(
            String(process.env.CHANGELLY_API_KEY).trim(),
            String(process.env.CHANGELLY_PRIVATE_KEY).trim(),
        );

        const currencies = await changelly.getCurrencies();

        expect(currencies).to.be.an("array");
    });
});
