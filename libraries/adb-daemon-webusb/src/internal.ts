import { noop } from "@yume-chan/async";

export const TangoConnectionSymbol = Symbol.for("TangoConnection");

export interface UsbDeviceEx extends USBDevice {
    [TangoConnectionSymbol]?: boolean;
}

/**
 * Closes the specified USB device, releasing any claimed interfaces and closing the device if it was opened by us.
 *
 * Any errors during this process are ignored.
 *
 * @param device The USB device to close.
 * @param openedByUs Whether the device was opened by us.
 * @param claimedInterfaceNumber The interface number that was claimed, if any.
 */
export async function closeDevice(
    device: UsbDeviceEx,
    openedByUs: boolean,
    claimedInterfaceNumber?: number,
): Promise<undefined> {
    // Device may have already disconnected, ignore any errors

    if (claimedInterfaceNumber !== undefined) {
        await device.releaseInterface(claimedInterfaceNumber).catch(noop);
    }

    if (openedByUs) {
        await device.close().catch(noop);
    }

    device[TangoConnectionSymbol] = false;
}
