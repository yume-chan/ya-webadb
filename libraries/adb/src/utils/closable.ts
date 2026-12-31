import { PromiseResolver } from "@yume-chan/async";

import type { Closeable } from "../adb.js";

export class AsyncAutoClosable implements Closeable {
    #onClose: () => PromiseLike<undefined>;

    #closing = false;
    get closing() {
        return this.#closing;
    }

    #closingResult: PromiseResolver<undefined> | undefined;

    readonly #closed = new PromiseResolver<undefined>();
    get closed() {
        return this.#closed.promise;
    }

    constructor(onClose: () => PromiseLike<undefined>) {
        this.#onClose = onClose;
    }

    close(): Promise<undefined> {
        if (this.#closed.state === "resolved") {
            return this.#closed.promise;
        }

        if (this.#closingResult) {
            return this.#closingResult.promise;
        }

        this.#closing = true;
        const resultResolver = new PromiseResolver<undefined>();
        this.#closingResult = resultResolver;

        let result: PromiseLike<undefined>;
        try {
            result = this.#onClose();
        } catch (e) {
            this.#closing = false;
            this.#closingResult = undefined;
            resultResolver.reject(
                e instanceof Error ? e : new Error("Failed to close"),
            );
            return resultResolver.promise;
        }

        Promise.resolve(result).then(
            () => {
                this.#closing = false;
                this.#closingResult = undefined;
                this.#closed.resolve(undefined);
                resultResolver.resolve(undefined);
            },
            (e) => {
                this.#closing = false;
                this.#closingResult = undefined;
                // Don't reject `#closed`, `close` can be called again on error
                resultResolver.reject(e);
            },
        );
        return resultResolver.promise;
    }
}
