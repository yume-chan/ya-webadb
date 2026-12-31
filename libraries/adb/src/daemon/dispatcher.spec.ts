import assert from "node:assert";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers/promises";

import type {
    Consumable,
    ReadableStreamDefaultController,
} from "@yume-chan/stream-extra";
import { ReadableStream, WritableStream } from "@yume-chan/stream-extra";
import { EmptyUint8Array, decodeUtf8, encodeUtf8 } from "@yume-chan/struct";

import { AdbPacketDispatcher } from "./dispatcher.js";
import type { AdbPacketData, AdbPacketInit } from "./packet.js";
import { AdbCommand } from "./packet.js";
import type { AdbDaemonConnection } from "./transport.js";

function createPacket(
    command: AdbCommand,
    arg0: number,
    arg1: number,
    payload: Uint8Array = EmptyUint8Array,
): AdbPacketData {
    return {
        command,
        arg0,
        arg1,
        payload,
    };
}

function createMockConnection() {
    let readableController!: ReadableStreamDefaultController<AdbPacketData>;
    const sentPackets: AdbPacketInit[] = [];
    let closeCount = 0;

    const connection: AdbDaemonConnection = {
        readable: new ReadableStream<AdbPacketData>({
            start(controller) {
                readableController = controller;
            },
        }),
        writable: new WritableStream<Consumable<AdbPacketInit>>({
            write(chunk) {
                chunk.tryConsume((packet) => {
                    sentPackets.push(packet);
                });
            },
        }),
        close() {
            closeCount += 1;
        },
    };

    return {
        connection,
        sentPackets,
        get closeCount() {
            return closeCount;
        },
        sendPacket(packet: AdbPacketData) {
            readableController.enqueue(packet);
        },
        errorReadable(error: Error) {
            readableController.error(error);
        },
    };
}

async function waitFor(predicate: () => boolean) {
    for (let i = 0; i < 100; i += 1) {
        if (predicate()) {
            return;
        }
        await setImmediate();
    }
    assert.fail("Condition was not met");
}

async function openSocket(
    dispatcher: AdbPacketDispatcher,
    mock: ReturnType<typeof createMockConnection>,
) {
    const socketPromise = dispatcher.createSocket("shell");
    await waitFor(() => mock.sentPackets.length === 1);

    const open = mock.sentPackets[0]!;
    assert.strictEqual(open.command, AdbCommand.Open);
    assert.strictEqual(decodeUtf8(open.payload), "shell");

    const localId = open.arg0;
    const remoteId = 42;
    mock.sendPacket(createPacket(AdbCommand.Okay, remoteId, localId));

    const socket = await socketPromise;
    return { socket, localId, remoteId };
}

describe("AdbPacketDispatcher", () => {
    it("creates a socket and forwards incoming data", async () => {
        const mock = createMockConnection();
        const dispatcher = new AdbPacketDispatcher(mock.connection, {
            calculateChecksum: false,
            appendNullToServiceString: false,
            maxPayloadSize: 1024 * 1024,
            initialDelayedAckBytes: 0,
        });

        const { socket, localId, remoteId } = await openSocket(
            dispatcher,
            mock,
        );
        assert.strictEqual(socket.service, "shell");

        const payload = new Uint8Array([1, 2, 3]);
        mock.sendPacket(
            createPacket(AdbCommand.Write, remoteId, localId, payload),
        );
        await waitFor(() => mock.sentPackets.length === 2);

        const okay = mock.sentPackets[1]!;
        assert.strictEqual(okay.command, AdbCommand.Okay);
        assert.strictEqual(okay.arg0, localId);
        assert.strictEqual(okay.arg1, remoteId);
        assert.strictEqual(okay.payload.length, 0);

        const reader = socket.readable.getReader();
        const result = await reader.read();
        assert.strictEqual(result.done, false);
        assert.deepStrictEqual(result.value, payload);

        await reader.cancel();
        await waitFor(() => mock.sentPackets.length === 3);
        assert.strictEqual(mock.sentPackets[2]!.command, AdbCommand.Close);

        mock.sendPacket(createPacket(AdbCommand.Close, remoteId, localId));
        await socket.closed;
        await dispatcher.close();
    });

    it(
        "waits for pending socket openings when closing",
        { timeout: 2000 },
        async () => {
            const mock = createMockConnection();
            const dispatcher = new AdbPacketDispatcher(mock.connection, {
                calculateChecksum: false,
                appendNullToServiceString: false,
                maxPayloadSize: 1024 * 1024,
                initialDelayedAckBytes: 0,
            });

            const socketPromise = dispatcher.createSocket("shell");
            const socketRejection = assert.rejects(
                socketPromise,
                /connection is closing/,
            );
            await waitFor(() => mock.sentPackets.length === 1);

            const localId = mock.sentPackets[0]!.arg0;
            const remoteId = 42;

            const closePromise = dispatcher.close();
            let closed = false;
            void closePromise.then(() => {
                closed = true;
            });

            // An OKAY received while closing must not resolve the pending
            // socket; the dispatcher closes it instead.
            mock.sendPacket(createPacket(AdbCommand.Okay, remoteId, localId));
            await waitFor(() => mock.sentPackets.length === 2);
            assert.strictEqual(mock.sentPackets[1]!.command, AdbCommand.Close);
            assert.strictEqual(mock.sentPackets[1]!.arg0, localId);
            assert.strictEqual(mock.sentPackets[1]!.arg1, remoteId);

            await setImmediate();
            assert.strictEqual(closed, false);

            // The remote CLOSE settles the pending socket opening, unblocking
            // `dispatcher.close()`.
            mock.sendPacket(createPacket(AdbCommand.Close, remoteId, localId));
            await socketRejection;
            await closePromise;
            await dispatcher.disconnected;

            assert.strictEqual(mock.closeCount, 1);
        },
    );

    it(
        "completes close after the peer closes an active socket",
        { timeout: 2000 },
        async () => {
            const mock = createMockConnection();
            const dispatcher = new AdbPacketDispatcher(mock.connection, {
                calculateChecksum: false,
                appendNullToServiceString: false,
                maxPayloadSize: 1024 * 1024,
                initialDelayedAckBytes: 0,
            });

            const { socket, localId, remoteId } = await openSocket(
                dispatcher,
                mock,
            );

            let socketClosed = false;
            void socket.closed.then(() => {
                socketClosed = true;
            });

            const closePromise = dispatcher.close();
            await waitFor(() => mock.sentPackets.length === 2);
            assert.strictEqual(mock.sentPackets[1]!.command, AdbCommand.Close);
            assert.strictEqual(mock.sentPackets[1]!.arg0, localId);
            assert.strictEqual(mock.sentPackets[1]!.arg1, remoteId);

            await setImmediate();
            assert.strictEqual(socketClosed, false);

            mock.sendPacket(createPacket(AdbCommand.Close, remoteId, localId));
            await closePromise;
            await socket.closed;
            await dispatcher.disconnected;

            assert.strictEqual(socketClosed, true);
            assert.strictEqual(mock.closeCount, 1);
        },
    );

    it(
        "allocates a distinct local ID for inbound sockets while an open is pending",
        { timeout: 2000 },
        async () => {
            const mock = createMockConnection();
            const dispatcher = new AdbPacketDispatcher(mock.connection, {
                calculateChecksum: false,
                appendNullToServiceString: false,
                maxPayloadSize: 1024 * 1024,
                initialDelayedAckBytes: 0,
            });

            const pendingSocket = dispatcher.createSocket("shell");
            await waitFor(() => mock.sentPackets.length === 1);
            const pendingLocalId = mock.sentPackets[0]!.arg0;
            assert.strictEqual(pendingLocalId, 1);

            let acceptedSocket:
                Awaited<ReturnType<typeof dispatcher.createSocket>> | undefined;
            dispatcher.addReverseTunnel("reverse", (socket) => {
                acceptedSocket = socket;
            });

            const inboundRemoteId = 10;
            mock.sendPacket(
                createPacket(
                    AdbCommand.Open,
                    inboundRemoteId,
                    0,
                    encodeUtf8("reverse"),
                ),
            );
            await waitFor(() => acceptedSocket !== undefined);
            await waitFor(() => mock.sentPackets.length === 2);

            const inboundLocalId = mock.sentPackets[1]!.arg0;
            assert.strictEqual(inboundLocalId, 2);
            assert.strictEqual(mock.sentPackets[1]!.command, AdbCommand.Okay);
            assert.strictEqual(mock.sentPackets[1]!.arg1, inboundRemoteId);

            // Close the inbound socket.
            mock.sendPacket(
                createPacket(AdbCommand.Close, inboundRemoteId, inboundLocalId),
            );
            await waitFor(() => mock.sentPackets.length === 3);
            assert.strictEqual(mock.sentPackets[2]!.command, AdbCommand.Close);
            assert.strictEqual(mock.sentPackets[2]!.arg0, inboundLocalId);
            await acceptedSocket!.closed;

            // Complete the pending outbound socket.
            const outboundRemoteId = 42;
            mock.sendPacket(
                createPacket(AdbCommand.Okay, outboundRemoteId, pendingLocalId),
            );
            const socket = await pendingSocket;
            await socket.readable.cancel();
            await waitFor(() => mock.sentPackets.length === 4);
            assert.strictEqual(mock.sentPackets[3]!.command, AdbCommand.Close);
            assert.strictEqual(mock.sentPackets[3]!.arg0, pendingLocalId);
            assert.strictEqual(mock.sentPackets[3]!.arg1, outboundRemoteId);
            mock.sendPacket(
                createPacket(
                    AdbCommand.Close,
                    outboundRemoteId,
                    pendingLocalId,
                ),
            );
            await socket.closed;

            await dispatcher.close();
            assert.strictEqual(mock.closeCount, 1);
        },
    );

    it(
        "does not close the underlying connection when preserving it",
        { timeout: 2000 },
        async () => {
            const mock = createMockConnection();
            const dispatcher = new AdbPacketDispatcher(mock.connection, {
                calculateChecksum: false,
                appendNullToServiceString: false,
                maxPayloadSize: 1024 * 1024,
                initialDelayedAckBytes: 0,
                preserveConnection: true,
            });

            const { socket, localId, remoteId } = await openSocket(
                dispatcher,
                mock,
            );

            const closePromise = dispatcher.close();
            await waitFor(() => mock.sentPackets.length === 2);
            assert.strictEqual(mock.sentPackets[1]!.command, AdbCommand.Close);

            mock.sendPacket(createPacket(AdbCommand.Close, remoteId, localId));
            await closePromise;
            await socket.closed;
            await dispatcher.disconnected;

            assert.strictEqual(mock.closeCount, 0);
        },
    );

    it(
        "rejects pending opens and disposes sockets on connection failure",
        { timeout: 2000 },
        async () => {
            const mock = createMockConnection();
            const dispatcher = new AdbPacketDispatcher(mock.connection, {
                calculateChecksum: false,
                appendNullToServiceString: false,
                maxPayloadSize: 1024 * 1024,
                initialDelayedAckBytes: 0,
            });

            const { socket } = await openSocket(dispatcher, mock);
            const reader = socket.readable.getReader();

            const pendingSocket = dispatcher.createSocket("pending");
            const pendingRejection = assert.rejects(
                pendingSocket,
                /USB disconnected/,
            );
            const disconnectedRejection = assert.rejects(
                dispatcher.disconnected,
                /USB disconnected/,
            );
            await waitFor(() => mock.sentPackets.length === 2);

            mock.errorReadable(new Error("USB disconnected"));

            await pendingRejection;
            await disconnectedRejection;
            await socket.closed;
            assert.strictEqual(await reader.read().then((r) => r.done), true);
            assert.strictEqual(mock.closeCount, 1);
        },
    );
});
