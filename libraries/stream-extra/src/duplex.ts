import type { MaybePromiseLike } from "@yume-chan/async";
import { noop, PromiseResolver } from "@yume-chan/async";

import type {
    QueuingStrategy,
    ReadableStream,
    ReadableStreamDefaultController,
    WritableStreamDefaultController,
    WritableStreamDefaultWriter,
} from "./global/index.js";
import { WritableStream } from "./global/index.js";
import { tryClose } from "./try-close.js";
import { WrapReadableStream } from "./wrap-readable.js";

export interface DuplexStreamFactoryOptions {
    /**
     * Callback that is invoked when the local end requests to close the duplex stream first.
     *
     * This happens when either:
     * * any `ReadableStream` is cancelled (local end doesn't need any more data),
     * * any `WritableStream` is ended (local end won't produce any more data),
     * * or {@link DuplexStreamFactory.close()} is called.
     *
     * Data can still be written to `WritableStream`s during the execution of this callback,
     * for writing signal packets to the remote end about the closure.
     * All `WritableStream`s will enter error state after this callback completes.
     *
     * {@link DuplexStreamFactory.dispose()} will be called automatically when this callback completes.
     * If the duplex stream can be left in a half-closed state (the remote end can still send data),
     * return `false` (or a `Promise` that resolves to `false`) to prevent automatic disposal.
     */
    close?: (() => MaybePromiseLike<boolean | void>) | undefined;

    /**
     * Callback that is invoked when the duplex
     *
     * This happens when either:
     * * any `ReadableStream` is closed (the remote end won't produce any more data),
     *
     * Usually indicates the remote end has closed the duplex stream. You can clean up
     * any resources you have allocated now.
     */
    dispose?: (() => void | Promise<void>) | undefined;
}

/**
 * A factory for creating a duplex stream.
 *
 * It can create multiple `ReadableStream`s and `WritableStream`s,
 * when any of them is closed, all other streams will be closed as well.
 */
export class DuplexStreamFactory<R, W> {
    #readableControllers: ReadableStreamDefaultController<R>[] = [];
    #writers: WritableStreamDefaultWriter<W>[] = [];
    #writableControllers: WritableStreamDefaultController[] = [];

    #writableClosed = false;
    get writableClosed() {
        return this.#writableClosed;
    }

    #closed = new PromiseResolver<void>();
    get closed() {
        return this.#closed.promise;
    }

    readonly #options: DuplexStreamFactoryOptions;

    constructor(options?: DuplexStreamFactoryOptions) {
        this.#options = options ?? {};
    }

    wrapReadable(
        readable: ReadableStream<R>,
        strategy?: QueuingStrategy<R>,
    ): WrapReadableStream<R> {
        return new WrapReadableStream<R>(
            {
                start: (controller) => {
                    this.#readableControllers.push(controller);
                    return readable;
                },
                cancel: async () => {
                    // `cancel` means the local peer wants to close the connection.
                    await this.close();
                },
                close: async () => {
                    // `close` means the remote peer closed the connection first.
                    await this.dispose();
                },
            },
            strategy,
        );
    }

    wrapWritable(stream: WritableStream<W>): WritableStream<W> {
        const writer = stream.getWriter();
        this.#writers.push(writer);

        // `WritableStream` has no way to tell if the remote peer has closed the connection.
        // So it only triggers `close`.
        return new WritableStream<W>({
            start: (controller) => {
                this.#writableControllers.push(controller);
            },
            write: async (chunk) => {
                await writer.write(chunk);
            },
            abort: async (reason) => {
                await writer.abort(reason);
                await this.close();
            },
            close: async () => {
                // NOOP: the writer is already closed
                await writer.close().catch(noop);
                await this.close();
            },
        });
    }

    async close() {
        if (this.#writableClosed) {
            return;
        }
        this.#writableClosed = true;

        // Call `close` first, so it can still write data to `WritableStream`s.
        if ((await this.#options.close?.()) !== false) {
            // `close` can return `false` to disable automatic `dispose`.
            // (allow the duplex stream to be in half-closed state)
            await this.dispose();
        }

        // Disallow future writes on all wrapped `WritableStream`s.
        for (const writer of this.#writers) {
            // NOOP: the writer is already closed
            writer.close().catch(noop);
        }

        // Also trigger errors on all writable controllers to update their states
        for (const controller of this.#writableControllers) {
            // Won't throw if stream is already closed or errored
            controller.error(new Error("Stream closed"));
        }
    }

    async dispose() {
        this.#writableClosed = true;
        this.#closed.resolve();

        for (const controller of this.#readableControllers) {
            tryClose(controller);
        }

        await this.#options.dispose?.();
    }
}
