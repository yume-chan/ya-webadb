import * as assert from "node:assert";
import { describe, it } from "node:test";

import type { Reader } from "./string-format.js";
import { ParseError, p } from "./string-format.js";

describe("StringFormat", () => {
    describe("digits", () => {
        it("should match 0-9", () => {
            const reader: Reader = { value: "1234567890", position: 0 };
            assert.equal(p.digits().parse(reader), 1234567890);
        });

        const digitsError = new ParseError("0123456789".split(""));

        it("should throw if input is empty", () => {
            const reader: Reader = { value: "", position: 0 };
            assert.throws(() => p.digits().parse(reader), digitsError);
        });

        it("should throw error if not 0-9", () => {
            const reader: Reader = { value: "a", position: 0 };
            assert.throws(() => p.digits().parse(reader), digitsError);
        });
    });

    describe("sequence", () => {
        it("should include unnamed parts when stringifying", () => {
            const format = p.sequence(
                { name: "a", format: p.digits() },
                p.literal("x"),
                { name: "b", format: p.digits() },
            );
            assert.strictEqual(format.stringify({ a: 1, b: 2 }), "1x2");
        });
    });

    describe("union", () => {
        const format = p.union(p.literal("a"), p.literal("b"), p.digits());

        it("should stringify with the format that matches the value", () => {
            assert.strictEqual(format.stringify("a"), "a");
            assert.strictEqual(format.stringify("b"), "b");
            assert.strictEqual(format.stringify(12), "12");
        });

        it("should throw if no format matches", () => {
            assert.throws(
                () => format.stringify("c" as "a"),
                /No format matches/,
            );
        });
    });
});
