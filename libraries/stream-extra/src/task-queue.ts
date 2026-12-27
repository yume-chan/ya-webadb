import type { MaybePromise, MaybePromiseLike } from "@yume-chan/async";
import { isPromiseLike, suppressUnhandledRejection } from "@yume-chan/async";
import { AbortController, type AbortSignal } from "./global/abort-signal.js";

export class TaskQueue {
    #ready: Promise<unknown> | undefined;
    #abortController = new AbortController();

    enqueue<T extends MaybePromiseLike<unknown>>(
        task: (signal: AbortSignal) => T,
        bail?: boolean,
    ): T;
    enqueue<T>(
        task: (signal: AbortSignal) => T,
        bail?: boolean,
    ): MaybePromise<T>;
    enqueue<T>(
        task: (signal: AbortSignal) => MaybePromiseLike<T>,
        bail = false,
    ): MaybePromiseLike<T> {
        if (this.#abortController.signal.aborted) {
            throw new Error("TaskQueue is disposed");
        }

        if (!this.#ready) {
            // Init state or all previous tasks are synchronous
            try {
                const result = task(this.#abortController.signal);
                if (isPromiseLike(result)) {
                    this.#ready = Promise.resolve(result).then(
                        () => {},
                        (e) => {
                            if (bail) {
                                throw e;
                            }
                        },
                    );
                }
                return result;
            } catch (e) {
                // Synchronous error handling
                // doesn't need to check abort signal because state can't be changed
                if (bail) {
                    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                    const promise = Promise.reject(e);
                    suppressUnhandledRejection(promise);
                    this.#ready = promise;
                }
                throw e;
            }
        }

        const result = this.#ready.then(() => {
            if (this.#abortController.signal.aborted) {
                throw new Error("TaskQueue is disposed");
            }

            return task(this.#abortController.signal);
        });
        this.#ready = Promise.resolve(result).then(
            () => {},
            (e) => {
                if (bail || this.#abortController.signal.aborted) {
                    throw e;
                }
            },
        );
        suppressUnhandledRejection(this.#ready);
        return result;
    }

    dispose() {
        this.#abortController.abort();
    }
}
