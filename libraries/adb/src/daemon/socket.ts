import { PromiseResolver } from "@yume-chan/async";
import type { Disposable } from "@yume-chan/event";
import type {
    PushReadableStreamController,
    ReadableStream,
    WritableStream,
    WritableStreamDefaultController,
} from "@yume-chan/stream-extra";
import { MaybeConsumable, PushReadableStream } from "@yume-chan/stream-extra";
import { EmptyUint8Array } from "@yume-chan/struct";

import type { Adb } from "../adb.js";
import { AsyncAutoClosable } from "../utils/index.js";

import { AdbCommand } from "./packet.js";

export interface AdbDaemonSocketInfo {
    localId: number;
    remoteId: number;

    localCreated: boolean;
    service: string;
}

export interface AdbDaemonSocketDispatcher {
    options: {
        maxPayloadSize: number;
    };

    sendPacket(
        command: AdbCommand,
        arg0: number,
        arg1: number,
        payload: string | Uint8Array,
    ): Promise<void>;
}

export interface AdbDaemonSocketInit extends AdbDaemonSocketInfo {
    dispatcher: AdbDaemonSocketDispatcher;

    highWaterMark?: number | undefined;

    /**
     * The initial delayed ack byte count, or `Infinity` if delayed ack is disabled.
     */
    availableWriteBytes: number;
}

export class AdbDaemonSocketController
    implements AdbDaemonSocketInfo, Adb.Socket, Disposable
{
    readonly #dispatcher!: AdbDaemonSocketDispatcher;

    readonly localId!: number;
    readonly remoteId!: number;
    readonly localCreated!: boolean;
    readonly service!: string;

    readonly #readable: ReadableStream<Uint8Array>;
    #readableController!: PushReadableStreamController<Uint8Array>;
    get readable() {
        return this.#readable;
    }

    #writableController!: WritableStreamDefaultController;
    readonly writable: WritableStream<MaybeConsumable<Uint8Array>>;

    readonly #closed = new PromiseResolver<undefined>();
    get closed() {
        return this.#closed.promise;
    }

    readonly #closer = new AsyncAutoClosable(async () => {
        this.#closeWritable();

        await this.#dispatcher.sendPacket(
            AdbCommand.Close,
            this.localId,
            this.remoteId,
            EmptyUint8Array,
        );

        await this.#closed.promise;
    });

    readonly #socket: AdbDaemonSocket;
    get socket() {
        return this.#socket;
    }

    #availableWriteBytesChanged: PromiseResolver<void> | undefined;
    /**
     * When delayed ack is disabled, returns `Infinity` if the socket is ready to write
     * (exactly one packet can be written no matter how large it is), or `-1` if the socket
     * is waiting for ack message.
     *
     * When delayed ack is enabled, returns a non-negative finite number indicates the number of
     * bytes that can be written to the socket before waiting for ack message.
     */
    #availableWriteBytes = 0;

    constructor(options: AdbDaemonSocketInit) {
        this.#dispatcher = options.dispatcher;
        this.localId = options.localId;
        this.remoteId = options.remoteId;
        this.localCreated = options.localCreated;
        this.service = options.service;

        this.#readable = new PushReadableStream(
            (controller) => {
                this.#readableController = controller;
            },
            options.highWaterMark === undefined
                ? undefined
                : {
                      highWaterMark: options.highWaterMark,
                      size: (chunk) => chunk.byteLength,
                  },
        );

        this.writable = new MaybeConsumable.WritableStream<Uint8Array>({
            start: (controller) => {
                this.#writableController = controller;
                controller.signal.addEventListener("abort", () => {
                    this.#availableWriteBytesChanged?.reject(
                        controller.signal.reason,
                    );
                });
            },
            write: async (data) => {
                const size = data.length;
                const chunkSize = this.#dispatcher.options.maxPayloadSize;
                for (
                    let start = 0, end = chunkSize;
                    start < size;
                    start = end, end += chunkSize
                ) {
                    const chunk = data.subarray(start, end);
                    await this.#writeChunk(chunk);
                }
            },
        });

        this.#socket = new AdbDaemonSocket(this);
        this.#availableWriteBytes = options.availableWriteBytes;
    }

    #throwIfClosed() {
        if (this.#closer.closing || this.#closed.state !== "running") {
            throw new Error("Socket closed");
        }
    }

    #closeWritable() {
        if (this.#availableWriteBytesChanged) {
            this.#availableWriteBytesChanged.reject(new Error("Socket closed"));
            this.#availableWriteBytesChanged = undefined;
        }

        this.#writableController.error(new Error("Socket closed"));
    }

    async #writeChunk(data: Uint8Array) {
        this.#throwIfClosed();

        const length = data.length;
        while (this.#availableWriteBytes < length) {
            this.#throwIfClosed();

            // Only one lock is required because Web Streams API guarantees
            // that `write` is not reentrant.
            const resolver = new PromiseResolver<void>();
            this.#availableWriteBytesChanged = resolver;
            await resolver.promise;
        }

        this.#throwIfClosed();

        if (this.#availableWriteBytes === Infinity) {
            this.#availableWriteBytes = -1;
        } else {
            this.#availableWriteBytes -= length;
        }

        await this.#dispatcher.sendPacket(
            AdbCommand.Write,
            this.localId,
            this.remoteId,
            data,
        );
    }

    async enqueue(data: Uint8Array) {
        if (this.#closer.closing || this.#closed.state !== "running") {
            return;
        }
        await this.#readableController.enqueue(data);
    }

    public ack(bytes: number) {
        this.#availableWriteBytes += bytes;
        this.#availableWriteBytesChanged?.resolve();
    }

    close() {
        return this.#closer.close();
    }

    dispose() {
        if (this.#closed.state !== "running") {
            return;
        }

        this.#closeWritable();
        this.#readableController.close();
        this.#closed.resolve(undefined);
    }
}

/**
 * A duplex stream representing a socket to ADB daemon.
 */
export class AdbDaemonSocket implements AdbDaemonSocketInfo, Adb.Socket {
    readonly #controller: AdbDaemonSocketController;

    get localId(): number {
        return this.#controller.localId;
    }
    get remoteId(): number {
        return this.#controller.remoteId;
    }
    get localCreated(): boolean {
        return this.#controller.localCreated;
    }
    get service(): string {
        return this.#controller.service;
    }

    get readable(): ReadableStream<Uint8Array> {
        return this.#controller.readable;
    }
    get writable(): WritableStream<MaybeConsumable<Uint8Array>> {
        return this.#controller.writable;
    }

    get closed(): Promise<undefined> {
        return this.#controller.closed;
    }

    constructor(controller: AdbDaemonSocketController) {
        this.#controller = controller;
    }

    close() {
        return this.#controller.close();
    }
}
