import type {
    AdbDaemonConnection,
    AdbPacketData,
    AdbPacketInit,
} from "@yume-chan/adb";
import {
    AdbPacketHeader,
    AdbPacketSerializeStream,
    toLocalUint8Array,
} from "@yume-chan/adb";
import { delay } from "@yume-chan/async";
import type {
    Consumable,
    ReadableStreamDefaultController,
    WritableStream,
    WritableStreamDefaultController,
} from "@yume-chan/stream-extra";
import {
    AbortController,
    DelayedCloseWritableStream,
    MaybeConsumable,
    ReadableStream,
    tryClose,
} from "@yume-chan/stream-extra";
import { EmptyUint8Array, Uint8ArrayExactReadable } from "@yume-chan/struct";

import type { AdbDaemonWebUsbDevice } from "./device.js";
import { closeDevice } from "./internal.js";
import { isErrorName } from "./utils.js";

export interface AdbDaemonWebUsbConnectionInit {
    device: AdbDaemonWebUsbDevice;

    inEndpoint: USBEndpoint;

    outEndpoint: USBEndpoint;

    usbManager: USB;

    openedByUs: boolean;

    claimedInterfaceNumber: number;
}

export class AdbDaemonWebUsbConnection implements AdbDaemonConnection {
    readonly #device: AdbDaemonWebUsbDevice;
    get device() {
        return this.#device;
    }

    readonly #inEndpoint: USBEndpoint;
    get inEndpoint() {
        return this.#inEndpoint;
    }

    readonly #outEndpoint: USBEndpoint;
    get outEndpoint() {
        return this.#outEndpoint;
    }

    readonly #openedByUs: boolean;
    readonly #claimedInterfaceNumber: number;
    #closePromise: Promise<undefined> | undefined;

    readonly #abortController = new AbortController();

    readonly #readable: ReadableStream<AdbPacketData>;
    // Will be assigned synchronously in the start callback of the ReadableStream
    #readableController!: ReadableStreamDefaultController<AdbPacketData>;
    get readable() {
        return this.#readable;
    }

    readonly #writable: WritableStream<Consumable<AdbPacketInit>>;
    // Will be assigned synchronously in the start callback of the WritableStream
    #writableController!: WritableStreamDefaultController;
    get writable() {
        return this.#writable;
    }

    constructor(init: AdbDaemonWebUsbConnectionInit) {
        this.#device = init.device;
        this.#inEndpoint = init.inEndpoint;
        this.#outEndpoint = init.outEndpoint;

        this.#openedByUs = init.openedByUs;
        this.#claimedInterfaceNumber = init.claimedInterfaceNumber;

        this.#readable = new ReadableStream<AdbPacketData>(
            {
                start: (controller) => {
                    this.#readableController = controller;
                },
                pull: async (controller) => {
                    const packet = await this.#transferIn();
                    if (packet) {
                        controller.enqueue(packet);
                    } else {
                        tryClose(controller);
                    }
                },
            },
            { highWaterMark: 0 },
        );

        const serializeStream = new AdbPacketSerializeStream();
        this.#writable = new DelayedCloseWritableStream(
            serializeStream.writable,
            serializeStream.readable.pipeTo(
                new MaybeConsumable.WritableStream({
                    start: (controller) => {
                        this.#writableController = controller;
                    },
                    write: async (chunk) => {
                        try {
                            await this.#transferOut(chunk);
                        } catch (e) {
                            if (this.#abortController.signal.aborted) {
                                return;
                            }

                            this.#closeReadable();
                            await this.#closeDevice();
                            throw e;
                        }
                    },
                }),
            ),
        );

        init.usbManager.addEventListener(
            "disconnect",
            this.#handleUsbDisconnect,
            {
                signal: this.#abortController.signal,
            },
        );
    }

    #handleUsbDisconnect = (e: USBConnectionEvent) => {
        if (e.device === this.#device.raw) {
            void this.close();
        }
    };

    async #transferIn(): Promise<AdbPacketData | undefined> {
        try {
            // Retry until a valid packet is received or the operation is aborted.
            while (true) {
                // ADB daemon sends each packet in two parts, the 24-byte header and the payload.
                const result = await this.#device.raw.transferIn(
                    this.#inEndpoint.endpointNumber,
                    this.#inEndpoint.packetSize,
                );

                if (this.#abortController.signal.aborted) {
                    return undefined;
                }

                if (result.status === "stall") {
                    // Should never happen because
                    // ADB daemon implements USB function using FunctionFS,
                    // which doesn't support stalling endpoints at all.
                    throw new Error(
                        "Failed to read packet header: unexpected stall. Is it really an ADB device?",
                    );
                }

                if (result.status === "babble") {
                    // Should never happen because
                    // reading `this.#inEndpoint.packetSize` bytes is always allowed
                    throw new Error(
                        "Failed to read packet header: unexpected babble",
                    );
                }

                if (
                    !result.data ||
                    result.data.byteLength !== AdbPacketHeader.size
                ) {
                    // Zero-length packet (ZLP) for a previous packet,
                    // or junk (lingering data from a previous connection)
                    continue;
                }

                const packet = AdbPacketHeader.deserialize(
                    new Uint8ArrayExactReadable(
                        result.data.buffer,
                        result.data.byteOffset,
                        result.data.byteLength,
                    ),
                ) as AdbPacketHeader & {
                    // The `payload` field will be assigned below.
                    payload: Uint8Array;
                };

                if (packet.magic !== (packet.command ^ 0xffffffff)) {
                    // Invalid data, maybe lingering data from a previous connection
                    continue;
                }

                if (packet.payloadLength !== 0) {
                    const result = await this.#device.raw.transferIn(
                        this.#inEndpoint.endpointNumber,
                        packet.payloadLength,
                    );

                    if (this.#abortController.signal.aborted) {
                        return undefined;
                    }

                    if (result.status === "stall") {
                        throw new Error(
                            "Failed to read packet payload: unexpected stall. Is it really an ADB device?",
                        );
                    }

                    if (
                        result.status === "babble" ||
                        !result.data ||
                        result.data.byteLength !== packet.payloadLength
                    ) {
                        throw new Error(
                            "Failed to read packet payload: transfer size doesn't match packet header",
                        );
                    }

                    packet.payload = new Uint8Array(
                        result.data.buffer,
                        result.data.byteOffset,
                        result.data.byteLength,
                    );
                } else {
                    packet.payload = EmptyUint8Array;
                }

                return packet;
            }
        } catch (e) {
            const disconnected = await this.#isDeviceDisconnectedError(e);

            this.#closeWritable();
            await this.#closeDevice();

            if (disconnected) {
                // Device has been disconnected, treat it as a normal closure.
                return undefined;
            }

            throw e;
        }
    }

    async #isDeviceDisconnectedError(e: unknown): Promise<boolean> {
        if (this.#abortController.signal.aborted) {
            return true;
        }

        // If the device disconnects while `transferIn` is waiting,
        // older versions of Chrome threw a generic `NetworkError`
        // before firing the `disconnect` event
        // https://github.com/WICG/webusb/issues/219
        if (isErrorName(e, "NetworkError")) {
            // Wait a little while and check if the device is still connected.
            // `100` is chosen by experiment to make sure the `disconnect` event has time to fire.
            await delay(100);
            if (this.#abortController.signal.aborted) {
                return true;
            }
        }

        // Newer versions of Chrome throw a `NotFoundError` instead.
        // Note that invalid `endpointNumber` parameter also causes `NotFoundError`,
        // but our endpoint numbers came from device descriptor.
        // https://github.com/whatwg/usb/issues/219#issuecomment-5937803105
        if (isErrorName(e, "NotFoundError")) {
            return true;
        }

        return false;
    }

    async #transferOut(chunk: Uint8Array) {
        const result = await this.#device.raw.transferOut(
            this.#outEndpoint.endpointNumber,
            // WebUSB doesn't support SharedArrayBuffer
            // https://github.com/WICG/webusb/issues/243
            toLocalUint8Array(chunk),
        );

        if (result.status === "stall") {
            throw new Error(
                "Failed to write chunk: endpoint stalled. Is it really an ADB device?",
            );
        }

        // Status won't be `babble` for `transferOut`
        // https://usb.spec.whatwg.org/#dom-usbdevice-transferout

        if (result.bytesWritten !== chunk.length) {
            throw new Error("Failed to write chunk: incomplete transfer");
        }

        // ADB daemon has both payload size in header and zero-length packet (ZLP) for framing.
        // Do the same
        if (chunk.length % this.#outEndpoint.packetSize === 0) {
            const result = await this.#device.raw.transferOut(
                this.#outEndpoint.endpointNumber,
                EmptyUint8Array,
            );

            if (result.status === "stall") {
                throw new Error(
                    "Failed to write chunk: endpoint stalled. Is it really an ADB device?",
                );
            }

            // Skip checking bytesWritten for the empty packet
            // If it's not 0, the runtime is seriously broken
        }
    }

    #closeReadable() {
        tryClose(this.#readableController);
    }

    #closeWritable() {
        this.#writableController.error(new Error("Connection closed"));
    }

    #closeDevice() {
        if (this.#closePromise) {
            return this.#closePromise;
        }

        this.#abortController.abort();
        this.#closePromise = closeDevice(
            this.#device.raw,
            this.#openedByUs,
            this.#claimedInterfaceNumber,
        );
        return this.#closePromise;
    }

    async close() {
        // ADB protocol doesn't have a formal connection close message,
        // so it's not possible to half-close the connection.
        // Close both the readable and writable streams, and then the device.
        this.#closeReadable();
        this.#closeWritable();
        await this.#closeDevice();
    }
}
