import {
    PromiseResolver,
    delay,
    noop,
    suppressUnhandledRejection,
} from "@yume-chan/async";
import {
    getUint32LittleEndian,
    setUint32LittleEndian,
} from "@yume-chan/no-data-view";
import type {
    WritableStreamDefaultController,
    WritableStreamDefaultWriter,
} from "@yume-chan/stream-extra";
import {
    AbortController,
    Consumable,
    WritableStream,
} from "@yume-chan/stream-extra";
import { EmptyUint8Array, decodeUtf8, encodeUtf8 } from "@yume-chan/struct";

import type { Adb, Closeable } from "../adb.js";
import { AsyncAutoClosable } from "../utils/closable.js";

import type { AdbPacketData, AdbPacketInit } from "./packet.js";
import { AdbCommand, calculateChecksum } from "./packet.js";
import { AdbDaemonSocketController } from "./socket.js";
import type { AdbDaemonConnection } from "./transport.js";

export interface AdbPacketDispatcherOptions {
    /**
     * From Android 9.0, ADB stopped checking the checksum in packet header to improve performance.
     *
     * The value should be inferred from the device's ADB protocol version.
     */
    calculateChecksum: boolean;

    /**
     * Before Android 9.0, ADB uses `char*` to parse service strings,
     * thus requires a null character to terminate.
     *
     * The value should be inferred from the device's ADB protocol version.
     * Usually it should have the same value as `calculateChecksum`, since they both changed
     * in Android 9.0.
     */
    appendNullToServiceString: boolean;

    maxPayloadSize: number;

    /**
     * Whether to keep the `connection` open (don't call {@linkcode AdbDaemonConnection.close})
     * when {@linkcode AdbPacketDispatcher.close} is called.
     *
     * @default false
     */
    preserveConnection?: boolean | undefined;

    /**
     * The number of bytes the device can send before receiving an ack packet.
     * Using delayed ack can improve the throughput,
     * especially when the device is connected over Wi-Fi (so the latency is higher).
     *
     * This must be the negotiated value between the client and device. If the device enabled
     * delayed ack but the client didn't, the device will throw an error when the client sends
     * the first `WRTE` packet. And vice versa.
     */
    initialDelayedAckBytes: number;

    /**
     * When set, the dispatcher will throw an error when
     * one of the socket readable stalls for this amount of milliseconds.
     *
     * Because ADB is a multiplexed protocol, blocking one socket will also block all other sockets.
     * It's important to always read from all sockets to prevent stalling.
     *
     * This option is helpful to detect bugs in the client code.
     *
     * @default false
     */
    readTimeLimit?: number | undefined;
}

interface SocketOpenResult {
    remoteId: number;
    availableWriteBytes: number;
}

class SocketOpenRequestManager {
    // ADB socket id starts from 1
    // (0 means open failed)
    #nextLocalId = 1;
    readonly #pending = new Map<number, PromiseResolver<SocketOpenResult>>();

    /**
     * Allocate a local ID without registering a pending open request.
     * Used for device-initiated sockets, which don't need to wait for a response.
     */
    allocate(): number {
        const localId = this.#nextLocalId;
        this.#nextLocalId += 1;
        return localId;
    }

    add(): [localId: number, promise: Promise<SocketOpenResult>] {
        const localId = this.allocate();
        const resolver = new PromiseResolver<SocketOpenResult>();
        this.#pending.set(localId, resolver);
        return [localId, resolver.promise];
    }

    resolve(localId: number, result: SocketOpenResult): boolean {
        const resolver = this.#pending.get(localId);
        if (!resolver) {
            return false;
        }

        this.#pending.delete(localId);
        resolver.resolve(result);
        return true;
    }

    reject(localId: number, reason: Error): boolean {
        const resolver = this.#pending.get(localId);
        if (!resolver) {
            return false;
        }

        this.#pending.delete(localId);
        resolver.reject(reason);
        return true;
    }

    async waitAll(): Promise<void> {
        await Promise.allSettled(
            Array.from(this.#pending.values(), (resolver) => resolver.promise),
        );
    }

    rejectAll(reason: Error): void {
        const resolvers = Array.from(this.#pending.values());
        this.#pending.clear();
        for (const resolver of resolvers) {
            resolver.reject(reason);
        }
    }
}

/**
 * The dispatcher is the "dumb" part of the connection handling logic.
 *
 * Except some options to change some minor behaviors,
 * its only job is forwarding packets between authenticated underlying streams
 * and abstracted socket objects.
 *
 * The `Adb` class is responsible for doing the authentication,
 * negotiating the options, and has shortcuts to high-level services.
 */
export class AdbPacketDispatcher implements Closeable {
    readonly #socketOpens = new SocketOpenRequestManager();
    /**
     * Socket local ID to the socket controller.
     */
    readonly #sockets = new Map<number, AdbDaemonSocketController>();

    readonly #connection: AdbDaemonConnection;
    readonly #writer: WritableStreamDefaultWriter<Consumable<AdbPacketInit>>;

    readonly options: AdbPacketDispatcherOptions;

    readonly #disconnected = new PromiseResolver<void>();
    get disconnected() {
        return this.#disconnected.promise;
    }

    readonly #closer = new AsyncAutoClosable(async (): Promise<undefined> => {
        let socketCloseError: unknown;
        try {
            // Close all sockets
            await Promise.all(
                Array.from(this.#sockets.values(), (socket) => socket.close()),
            );
        } catch (e) {
            socketCloseError = e;
        }

        if (socketCloseError === undefined) {
            // Wait for all pending socket open requests to settle
            await this.#socketOpens.waitAll();
        } else {
            // The read side may still be alive, but the write side failed.
            // Settle pending opens so `close()` can complete.
            this.#socketOpens.rejectAll(
                socketCloseError instanceof Error
                    ? socketCloseError
                    : new Error("Connection closed"),
            );
        }

        // Stop receiving
        this.#readAbortController.abort();

        if (this.options.preserveConnection) {
            this.#writer.releaseLock();
        }

        // `pipe().then()` will call `#dispose`
        // which settles the `#disconnected` promise.
        await this.#disconnected.promise.catch(noop);

        if (socketCloseError !== undefined) {
            throw socketCloseError instanceof Error
                ? socketCloseError
                : new Error("Failed to close sockets");
        }
        return undefined;
    });

    readonly #incomingSocketHandlers = new Map<
        string,
        Adb.IncomingSocketHandler
    >();
    readonly #readAbortController = new AbortController();

    constructor(
        connection: AdbDaemonConnection,
        options: AdbPacketDispatcherOptions,
    ) {
        this.options = options;
        // Don't allow negative values in dispatcher
        if (this.options.initialDelayedAckBytes < 0) {
            this.options.initialDelayedAckBytes = 0;
        }

        this.#connection = connection;
        this.#connection.readable
            .pipeTo(
                new WritableStream<AdbPacketData>({
                    write: async (
                        packet: AdbPacketData,
                        controller: WritableStreamDefaultController,
                    ) => {
                        switch (packet.command) {
                            case AdbCommand.Close:
                                await this.#handleClosePacket(packet);
                                break;
                            case AdbCommand.Okay:
                                this.#handleOkayPacket(packet);
                                break;
                            case AdbCommand.Open:
                                // Don't await
                                // The handler may take a long time to accept the socket,
                                // don't block other sockets' packet processing.
                                this.#handleOpenPacket(packet).catch((e) => {
                                    // Propagate fatal errors to consumer
                                    controller.error(e);
                                });
                                break;
                            case AdbCommand.Write:
                                // Don't await
                                // The socket might be stalled because of backpressure,
                                // don't block other sockets' packet processing.
                                this.#handleWritePacket(packet).catch((e) => {
                                    // Propagate fatal errors to consumer
                                    controller.error(e);
                                });
                                break;
                            default:
                                // Junk data may only appear in the authentication phase,
                                // since the dispatcher only works after authentication,
                                // all packets should have a valid command.
                                // (although it's possible that Adb added new commands in the future)
                                throw new Error(
                                    `Unknown command: ${packet.command.toString(
                                        16,
                                    )}`,
                                );
                        }
                    },
                }),
                {
                    preventCancel: true,
                    signal: this.#readAbortController.signal,
                },
            )
            .then(
                () => this.#dispose(),
                (e) =>
                    this.#dispose(
                        !this.#readAbortController.signal.aborted
                            ? e
                            : undefined,
                    ),
            );

        this.#writer = this.#connection.writable.getWriter();
    }

    #tryNotifySocketOpenFailed(localId: number) {
        const error = this.#closer.closing
            ? new Error("Socket open failed: the connection is closing")
            : new Error("Socket open failed: the device rejected the request");
        return this.#socketOpens.reject(localId, error);
    }

    async #handleClosePacket(packet: AdbPacketData) {
        // If the socket is still pending
        if (this.#tryNotifySocketOpenFailed(packet.arg1)) {
            // Device failed to create the socket
            // (unknown service string, failed to execute command, etc.)
            // it doesn't break the connection,
            // so only reject the socket creation promise,
            // don't throw an error here.
            return;
        }

        // From https://android.googlesource.com/platform/packages/modules/adb/+/65d18e2c1cc48b585811954892311b28a4c3d188/adb.cpp#459
        /* According to protocol.txt, p->msg.arg0 might be 0 to indicate
         * a failed OPEN only. However, due to a bug in previous ADB
         * versions, CLOSE(0, remote-id, "") was also used for normal
         * CLOSE() operations.
         */

        // Ignore `arg0` and search for the socket
        const socket = this.#sockets.get(packet.arg1);
        if (socket) {
            this.#sockets.delete(packet.arg1);
            const closePromise = socket.close();
            socket.dispose();
            await closePromise;
            return;
        }

        // TODO: adb: is double closing an socket a catastrophic error?
        // If the client sends two `CLSE` packets for one socket,
        // the device may also respond with two `CLSE` packets.
    }

    #tryNotifySocketOpened(
        remoteId: number,
        localId: number,
        availableWriteBytes: number,
    ) {
        return this.#socketOpens.resolve(localId, {
            remoteId,
            availableWriteBytes,
        } satisfies SocketOpenResult);
    }

    #handleOkayPacket(packet: AdbPacketData) {
        let ackBytes: number;
        if (this.options.initialDelayedAckBytes !== 0) {
            if (packet.payload.length !== 4) {
                throw new Error(
                    "Invalid OKAY packet. Payload size should be 4",
                );
            }
            ackBytes = getUint32LittleEndian(packet.payload, 0);
        } else {
            if (packet.payload.length !== 0) {
                throw new Error(
                    "Invalid OKAY packet. Payload size should be 0",
                );
            }
            ackBytes = Infinity;
        }

        const socket = this.#sockets.get(packet.arg1);
        if (socket) {
            // When delayed ack is enabled, `ackBytes` is a positive number represents
            // how many bytes the device has received from this socket.
            // When delayed ack is disabled, `ackBytes` is always `Infinity` represents
            // the device has received last `WRTE` packet from the socket.
            socket.ack(ackBytes);
            return;
        }

        if (
            !this.#closer.closing &&
            this.#tryNotifySocketOpened(packet.arg0, packet.arg1, ackBytes)
        ) {
            // Device successfully created the socket
            return;
        }

        // If `#closer.closing` is true, close the socket immediately.
        // Otherwise, maybe the device is responding to a socket from a previous connection,
        // tell the device to close it
        void this.sendPacket(
            AdbCommand.Close,
            packet.arg1,
            packet.arg0,
            EmptyUint8Array,
        ).catch(noop);
    }

    #sendOkay(localId: number, remoteId: number, ackBytes: number) {
        let payload: Uint8Array;
        if (this.options.initialDelayedAckBytes !== 0) {
            // TODO: try reusing this buffer to reduce memory allocation
            // However, that requires blocking reentrance of `sendOkay`, which might be more expensive
            payload = new Uint8Array(4);
            setUint32LittleEndian(payload, 0, ackBytes);
        } else {
            payload = EmptyUint8Array;
        }

        return this.sendPacket(AdbCommand.Okay, localId, remoteId, payload);
    }

    async #handleOpenPacket(packet: AdbPacketData) {
        const remoteId = packet.arg0;

        if (this.#closer.closing) {
            await this.sendPacket(
                AdbCommand.Close,
                0,
                remoteId,
                EmptyUint8Array,
            );
            return;
        }

        const localId = this.#socketOpens.allocate();

        let availableWriteBytes = packet.arg1;
        let service = decodeUtf8(packet.payload);
        // ADB Daemon still adds a null character to the service string
        if (service.endsWith("\0")) {
            service = service.substring(0, service.length - 1);
        }

        // Check remote delayed ack enablement is consistent with local
        if (this.options.initialDelayedAckBytes === 0) {
            if (availableWriteBytes !== 0) {
                throw new Error("Invalid OPEN packet. arg1 should be 0");
            }
            availableWriteBytes = Infinity;
        } else {
            if (availableWriteBytes === 0) {
                throw new Error(
                    "Invalid OPEN packet. arg1 should be greater than 0",
                );
            }
        }

        const handler = this.#incomingSocketHandlers.get(service);
        if (!handler) {
            await this.sendPacket(
                AdbCommand.Close,
                0,
                remoteId,
                EmptyUint8Array,
            );
            return;
        }

        const controller = new AdbDaemonSocketController({
            dispatcher: this,
            localId,
            remoteId,
            localCreated: false,
            service,
            availableWriteBytes,
        });

        try {
            await handler(controller.socket);
        } catch {
            controller.dispose();
            await this.sendPacket(
                AdbCommand.Close,
                0,
                remoteId,
                EmptyUint8Array,
            );
            return;
        }

        if (this.#closer.closing) {
            controller.dispose();
            await this.sendPacket(
                AdbCommand.Close,
                0,
                remoteId,
                EmptyUint8Array,
            );
            return;
        }

        this.#sockets.set(localId, controller);
        try {
            await this.#sendOkay(
                localId,
                remoteId,
                this.options.initialDelayedAckBytes,
            );
        } catch {
            this.#sockets.delete(localId);
            controller.dispose();
            await this.sendPacket(
                AdbCommand.Close,
                0,
                remoteId,
                EmptyUint8Array,
            );
        }
    }

    async #handleWritePacket(packet: AdbPacketData) {
        const socket = this.#sockets.get(packet.arg1);
        if (!socket) {
            throw new Error(`Unknown local socket id: ${packet.arg1}`);
        }

        let handled = false;

        const promises: Promise<void>[] = [
            (async () => {
                await socket.enqueue(packet.payload);
                await this.#sendOkay(
                    packet.arg1,
                    packet.arg0,
                    packet.payload.length,
                );
                handled = true;
            })(),
        ];

        if (this.options.readTimeLimit) {
            promises.push(
                (async () => {
                    await delay(this.options.readTimeLimit!);
                    if (!handled) {
                        throw new Error(
                            `readable of \`${socket.service}\` has stalled for ${this.options.readTimeLimit} milliseconds`,
                        );
                    }
                })(),
            );
        }

        await Promise.race(promises);
    }

    async createSocket(service: string): Promise<Adb.Socket> {
        if (this.#closer.closing) {
            throw new Error("Can't create new socket: dispatcher is closing");
        }

        if (this.options.appendNullToServiceString) {
            service += "\0";
        }

        const [localId, initializer] = this.#socketOpens.add();
        // Prevent unhandled rejection if the initializer is rejected while
        // `sendPacket` is still pending.
        suppressUnhandledRejection(initializer);
        try {
            await this.sendPacket(
                AdbCommand.Open,
                localId,
                this.options.initialDelayedAckBytes,
                service,
            );
        } catch (e) {
            this.#socketOpens.reject(
                localId,
                e instanceof Error
                    ? e
                    : new Error("Failed to send OPEN packet"),
            );
            throw e;
        }

        // Fulfilled by `handleOkay`
        const { remoteId, availableWriteBytes } = await initializer;
        if (this.#closer.closing) {
            await this.sendPacket(
                AdbCommand.Close,
                localId,
                remoteId,
                EmptyUint8Array,
            ).catch(noop);
            throw new Error("Can't create new socket: dispatcher is closing");
        }

        const controller = new AdbDaemonSocketController({
            dispatcher: this,
            localId,
            remoteId,
            localCreated: true,
            service,
            availableWriteBytes,
        });
        this.#sockets.set(localId, controller);

        return controller.socket;
    }

    addReverseTunnel(service: string, handler: Adb.IncomingSocketHandler) {
        this.#incomingSocketHandlers.set(service, handler);
    }

    removeReverseTunnel(address: string) {
        this.#incomingSocketHandlers.delete(address);
    }

    clearReverseTunnels() {
        this.#incomingSocketHandlers.clear();
    }

    async sendPacket(
        command: AdbCommand,
        arg0: number,
        arg1: number,
        // PERF: It's slightly faster to not use default parameter values
        payload: string | Uint8Array,
    ): Promise<void> {
        if (typeof payload === "string") {
            payload = encodeUtf8(payload);
        }

        if (payload.length > this.options.maxPayloadSize) {
            throw new TypeError("payload too large");
        }

        await Consumable.WritableStream.write(this.#writer, {
            command,
            arg0,
            arg1,
            payload,
            checksum: this.options.calculateChecksum
                ? calculateChecksum(payload)
                : 0,
            magic: command ^ 0xffffffff,
        });
    }

    close() {
        return this.#closer.close();
    }

    async #dispose(e?: unknown) {
        try {
            this.#socketOpens.rejectAll(
                e instanceof Error ? e : new Error("Connection closed"),
            );

            for (const socket of this.#sockets.values()) {
                socket.dispose();
            }
            this.#sockets.clear();

            if (!this.options.preserveConnection) {
                await this.#connection.close();
            }

            if (e !== undefined) {
                this.#disconnected.reject(e);
            } else {
                this.#disconnected.resolve();
            }
        } catch (e) {
            this.#disconnected.reject(e);
        }
    }
}
