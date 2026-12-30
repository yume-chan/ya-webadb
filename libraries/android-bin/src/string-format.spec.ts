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

    describe("literal", () => {
        it("should match exact literal", () => {
            const reader: Reader = { value: "hello", position: 0 };
            assert.equal(p.literal("hello").parse(reader), "hello");
        });

        it("should throw if literal does not match", () => {
            const reader: Reader = { value: "world", position: 0 };
            assert.throws(
                () => p.literal("hello").parse(reader),
                new ParseError(["h"]),
            );
        });

        it("should stringify to the literal", () => {
            assert.equal(p.literal("hello").stringify("" as never), "hello");
        });
    });

    describe("sequence", () => {
        it("should parse parts with names", () => {
            const reader: Reader = { value: "123 456", position: 0 };
            const result = p
                .sequence(
                    { name: "first", format: p.digits() },
                    { name: "space", format: p.literal(" ") },
                    { name: "second", format: p.digits() },
                )
                .parse(reader);
            assert.deepEqual(result, {
                first: 123,
                space: " ",
                second: 456,
            });
        });

        it("should parse parts without names", () => {
            const reader: Reader = { value: "123 456", position: 0 };
            const result = p
                .sequence(p.digits(), p.literal(" "), p.digits())
                .parse(reader);
            assert.deepEqual(result, {});
        });

        it("should stringify parts with names", () => {
            assert.equal(
                p
                    .sequence(
                        { name: "first", format: p.digits() },
                        { name: "space", format: p.literal(" ") },
                        { name: "second", format: p.digits() },
                    )
                    .stringify({
                        first: 123,
                        space: " ",
                        second: 456,
                    }),
                "123 456",
            );
        });

        it("should stringify parts without names", () => {
            assert.equal(
                p
                    .sequence(
                        { name: "first", format: p.digits() },
                        p.literal(" "),
                        { name: "second", format: p.digits() },
                    )
                    .stringify({ first: 123, second: 456 }),
                "123 456",
            );
        });
    });
});
