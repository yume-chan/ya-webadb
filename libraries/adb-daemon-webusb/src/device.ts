import type { AdbDaemonDevice } from "@yume-chan/adb";

import { AdbDaemonWebUsbConnection } from "./connection.js";
import { DeviceBusyError as _DeviceBusyError } from "./error.js";
import type { UsbDeviceEx } from "./internal.js";
import { closeDevice, TangoConnectionSymbol } from "./internal.js";
import type { UsbInterfaceFilter, UsbInterfaceIdentifier } from "./utils.js";
import { findUsbEndpoints, getSerialNumber, isErrorName } from "./utils.js";

/**
 * The default filter for ADB devices, as defined by Google.
 */
export const AdbDefaultInterfaceFilter = Object.freeze({
    classCode: 0xff,
    subclassCode: 0x42,
    protocolCode: 1,
} as const satisfies UsbInterfaceFilter);

export function mergeDefaultAdbInterfaceFilter(
    filters: readonly USBDeviceFilter[] | undefined,
): (USBDeviceFilter & UsbInterfaceFilter)[] {
    if (!filters?.length) {
        return [AdbDefaultInterfaceFilter];
    }

    return filters.map((filter) => ({
        ...filter,
        classCode: filter.classCode ?? AdbDefaultInterfaceFilter.classCode,
        subclassCode:
            filter.subclassCode ?? AdbDefaultInterfaceFilter.subclassCode,
        protocolCode:
            filter.protocolCode ?? AdbDefaultInterfaceFilter.protocolCode,
    }));
}

export class AdbDaemonWebUsbDevice implements AdbDaemonDevice {
    static readonly DeviceBusyError = _DeviceBusyError;

    readonly #interface: UsbInterfaceIdentifier;
    readonly #usbManager: USB;

    readonly #raw: UsbDeviceEx;
    get raw(): USBDevice {
        return this.#raw;
    }

    readonly #serial: string;
    get serial(): string {
        return this.#serial;
    }

    get name(): string | undefined {
        return this.#raw.productName ?? undefined;
    }

    /**
     * Create a new instance of {@linkcode AdbDaemonWebUsbDevice} using a specified `USBDevice` instance
     *
     * @param device The `USBDevice` instance obtained elsewhere.
     * @param interface_ The USB interface to use for the ADB connection.
     * @param usbManager The USB manager instance to use for device operations.
     */
    constructor(
        device: USBDevice,
        interface_: UsbInterfaceIdentifier,
        usbManager: USB,
    ) {
        this.#raw = device;
        this.#serial = getSerialNumber(device);
        this.#interface = interface_;
        this.#usbManager = usbManager;
    }

    async #openDevice(): Promise<{
        openedByUs: boolean;
        claimedInterfaceNumber: number;
        inEndpoint: USBEndpoint;
        outEndpoint: USBEndpoint;
    }> {
        // Disallow multiple connections to the same raw device handle
        // (multiple connections using different device handles
        //  will be detected when `#raw.claimInterface()` is called)
        if (this.#raw[TangoConnectionSymbol]) {
            throw new _DeviceBusyError(_DeviceBusyError.UsedBy.Tango);
        }
        this.#raw[TangoConnectionSymbol] = true;

        let openedByUs = false;
        let claimedInterfaceNumber: number | undefined;

        try {
            if (!this.#raw.opened) {
                await this.#raw.open();
                openedByUs = true;
            }

            const { configuration, interface_, alternate } = this.#interface;

            if (
                this.#raw.configuration?.configurationValue !==
                configuration.configurationValue
            ) {
                // Note: Switching configuration is not supported on Windows,
                // but Android devices should always expose ADB function at the first (default) configuration.
                await this.#raw.selectConfiguration(
                    configuration.configurationValue,
                );
            }

            if (interface_.claimed) {
                throw new _DeviceBusyError(
                    _DeviceBusyError.UsedBy.CurrentContext,
                );
            }

            try {
                await this.#raw.claimInterface(interface_.interfaceNumber);
                claimedInterfaceNumber = interface_.interfaceNumber;
            } catch (e) {
                if (isErrorName(e, "NetworkError")) {
                    throw new _DeviceBusyError(
                        _DeviceBusyError.UsedBy.Unknown,
                        { cause: e },
                    );
                }

                throw e;
            }

            if (
                interface_.alternate.alternateSetting !==
                alternate.alternateSetting
            ) {
                await this.#raw.selectAlternateInterface(
                    interface_.interfaceNumber,
                    alternate.alternateSetting,
                );
            }

            return {
                ...findUsbEndpoints(alternate.endpoints),
                openedByUs,
                claimedInterfaceNumber: claimedInterfaceNumber,
            };
        } catch (e) {
            await closeDevice(this.#raw, openedByUs, claimedInterfaceNumber);

            throw e;
        }
    }

    /**
     * Open the device and create a connection to the ADB Daemon.
     */
    async connect(): Promise<AdbDaemonWebUsbConnection> {
        const { openedByUs, claimedInterfaceNumber, inEndpoint, outEndpoint } =
            await this.#openDevice();

        try {
            return new AdbDaemonWebUsbConnection({
                device: this,
                inEndpoint,
                outEndpoint,
                usbManager: this.#usbManager,
                openedByUs,
                claimedInterfaceNumber,
            });
        } catch (e) {
            await closeDevice(this.#raw, openedByUs, claimedInterfaceNumber);
            throw e;
        }
    }
}

export namespace AdbDaemonWebUsbDevice {
    export type DeviceBusyError = _DeviceBusyError;
}
