import assert from "node:assert/strict";
import * as process from "node:process";
import crypto from "node:crypto";
import axios from "axios";
import { expect } from "chai";
import { Changelly } from "../src";
import "dotenv/config";

const originalAxiosPost = axios.post;
const originalConsoleWarn = console.warn;

const generateKeys = () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: {
            type: "pkcs1",
            format: "der",
        },
        privateKeyEncoding: {
            type: "pkcs8",
            format: "der",
        },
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

const stubAxiosPost = (
    implementation: typeof axios.post,
) => {
    (axios.post as typeof axios.post) = implementation;
};

describe("static methods check", () => {
    it("returns the expected agreement message", () => {
        expect(Changelly.agreeWithKycMessage()).to.equal(
            "Exchange services provided by Changelly. By clicking “Accept”, I acknowledge and understand that my transaction may trigger AML/KYC verification according to Changelly AML/KYC”",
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
        axios.post = originalAxiosPost;
        console.warn = originalConsoleWarn;
    });

    it("initializes with a generated PKCS#8 private key", () => {
        expect(() => createClient()).not.to.throw();
    });

    it("rejects empty pair arrays before making a request", async () => {
        const client = createClient();
        let postCalled = false;

        stubAxiosPost((async () => {
            postCalled = true;

            return { data: { result: [] } } as any;
        }) as typeof axios.post);

        await assert.rejects(client.getPairsParams([]), /Pairs empty/);
        await assert.rejects(client.getFixRate([]), /Pairs empty/);
        await assert.rejects(client.getFixRateForAmount([]), /Pairs empty/);
        expect(postCalled).to.equal(false);
    });

    it("builds a signed JSON-RPC request and returns the result", async () => {
        const client = createClient();
        let capturedUrl = "";
        let capturedBody: any;
        let capturedConfig: any;

        stubAxiosPost((async (url, body, config) => {
            capturedUrl = String(url);
            capturedBody = body;
            capturedConfig = config;

            return {
                data: {
                    result: ["btc", "eth"],
                },
            } as any;
        }) as typeof axios.post);

        const result = await client.getCurrencies();

        expect(result).to.deep.equal(["btc", "eth"]);
        expect(capturedUrl).to.equal(Changelly.url);
        expect(capturedBody.jsonrpc).to.equal(Changelly.version);
        expect(capturedBody.method).to.equal("getCurrencies");
        expect(capturedBody.params).to.deep.equal({});
        expect(capturedBody.id).to.match(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
        expect(capturedConfig.headers["Content-Type"]).to.equal("application/json");
        expect(capturedConfig.headers["X-Api-Key"]).to.be.a("string").and.not.empty;
        expect(capturedConfig.headers["X-Api-Signature"]).to.be.a("string").and.not.empty;
    });

    it("maps wrapper methods to the expected RPC method names and params", async () => {
        const client = createClient();
        const calls: Array<{ method: string; params: unknown }> = [];
        const queue: unknown[] = [];

        stubAxiosPost((async (_url, body) => {
            calls.push({
                method: (body as any).method,
                params: (body as any).params,
            });

            return {
                data: {
                    result: queue.shift(),
                },
            } as any;
        }) as typeof axios.post);

        const createTransactionParams = {
            from: "btc",
            to: "eth",
            address: "0xabc",
            extraId: "memo-1",
            amountFrom: "0.1",
        };
        const createFixTransactionParams = {
            from: "btc",
            to: "eth",
            address: "0xabc",
            amountFrom: "0.1",
            rateId: "rate-1",
            refundAddress: "bc1refund",
        };
        const pairParams = [{ from: "btc", to: "eth" }];
        const exchangeAmountParams = [{ from: "btc", to: "eth", amountFrom: "1" }];
        const searchTransactionsParams = { id: ["tx-1"], status: ["finished"] };

        queue.push(
            { id: "tx-1" },
            { id: "fixed-1" },
            ["btc", "eth"],
            [{ ticker: "btc" }],
            [{ from: "btc", to: "eth" }],
            "0.001",
            [{ amountTo: "12" }],
            [{ id: "tx-1" }],
            "finished",
            [{ id: "rate-1" }],
            [{ id: "rate-2" }],
            { result: true, message: "ok" },
        );

        const warned: string[] = [];
        console.warn = ((message?: unknown) => {
            warned.push(String(message));
        }) as typeof console.warn;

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

        stubAxiosPost((async () => {
            return {
                data: {
                    error: apiError,
                },
            } as any;
        }) as typeof axios.post);

        await assert.rejects(client.getCurrencies(), error => error === apiError);
    });

    it("rejects axios transport errors using the message", async () => {
        const client = createClient();

        stubAxiosPost((async () => {
            const error = new Error("socket hang up");
            (error as Error & { isAxiosError: boolean }).isAxiosError = true;
            throw error;
        }) as typeof axios.post);

        await assert.rejects(client.getCurrencies(), /socket hang up/);
    });

    it("rejects non-axios errors as-is", async () => {
        const client = createClient();
        const error = new Error("unexpected failure");

        stubAxiosPost((async () => {
            throw error;
        }) as typeof axios.post);

        await assert.rejects(client.getCurrencies(), thrown => thrown === error);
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
