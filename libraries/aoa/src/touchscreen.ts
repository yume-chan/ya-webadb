import { HidReportType } from "./hid.js";

// prettier-ignore
const FINGER_DESCRIPTOR = [
    0x05, 0x0d,       // Usage Page (Digitizers)
    0x09, 0x22,       // Usage (Finger)
    0xa1, 0x02,       // Collection (Logical)
    0x09, 0x51,       //   Usage (Contact Identifier)
    0x15, 0x00,       //   Logical Minimum (0)
    0x25, 0x09,       //   Logical Maximum (9)
    0x75, 0x08,       //   Report Size (8)
    0x95, 0x01,       //   Report Count (1)
    0x81, 0x02,       //   Input (Data, Variable, Absolute)

    0x09, 0x42,       //   Usage (Tip Switch)
    0x15, 0x00,       //   Logical Minimum (0)
    0x25, 0x01,       //   Logical Maximum (1)
    0x75, 0x01,       //   Report Size (1)
    0x95, 0x01,       //   Report Count (1)
    0x81, 0x02,       //   Input (Data, Variable, Absolute)
    0x95, 0x07,       //   Report Count (7)
    0x81, 0x03,       //   Input (Constant)

    0x05, 0x01,       //   Usage Page (Generic Desktop)
    0x09, 0x30,       //   Usage (X)
    0x09, 0x31,       //   Usage (Y)
    0x15, 0x00,       //   Logical Minimum (0)
    0x26, 0xff, 0x7f, // Logical Maximum (32767)
    0x75, 0x10,       //   Report Size (16)
    0x95, 0x02,       //   Report Count (2)
    0x81, 0x02,       //   Input (Data, Variable, Absolute)
    0xc0,             // End Collection
] as const;

// prettier-ignore
const descriptorHead = [
    0x05, 0x0d, // Usage Page (Digitizers)
    0x09, 0x04, // Usage (Touch Screen)
    0xa1, 0x01, // Collection (Application)
    0x09, 0x55, //   Usage (Contact Count Maximum)
    0x15, 0x00, //   Logical Minimum (0)
    0x25, 0x0a, //   Logical Maximum (10)
    0x75, 0x08, //   Report Size (8)
    0x95, 0x01, //   Report Count (1)
    0xb1, 0x02, //   Feature (Data, Variable, Absolute)
    0x09, 0x54, //   Usage (Contact Count)
    0x15, 0x00, //   Logical Minimum (0)
    0x25, 0x0a, //   Logical Maximum (10)
    0x75, 0x08, //   Report Size (8)
    0x95, 0x01, //   Report Count (1)
    0x81, 0x02, //   Input (Data, Variable, Absolute)
] as const;
const descriptor = new Uint8Array(
    descriptorHead.length + FINGER_DESCRIPTOR.length * 10 + 1,
);
descriptor.set(descriptorHead, 0);

let offset = descriptorHead.length;
for (let index = 0; index < 10; index += 1) {
    descriptor.set(FINGER_DESCRIPTOR, offset);
    offset += FINGER_DESCRIPTOR.length;
}
descriptor[offset] = 0xc0; // End Collection

/** A single active contact in a touchscreen report. */
export interface HidTouchScreenFinger {
    /** Report slot; values ten and above mark contacts waiting to be reported. */
    slot: number;
    /** Horizontal coordinate in the descriptor's range. */
    x: number;
    /** Vertical coordinate in the descriptor's range. */
    y: number;
}

/** Active contacts used to produce a touchscreen input report. */
export interface HidTouchScreenState {
    /** Active contact identifiers and their current slots and coordinates. */
    fingers: ReadonlyMap<number | string, HidTouchScreenFinger>;
}

/**
 * Platform-independent state and reports for a ten-point HID touchscreen.
 */
export class HidTouchScreen {
    /** The HID report descriptor for the ten-point touchscreen. */
    static readonly DESCRIPTOR = descriptor;
    /** Maximum simultaneous contacts supported by the report. */
    static readonly CONTACT_COUNT = 10;
    /** The size of an input report, in bytes. */
    static readonly REPORT_SIZE = 1 + 6 * HidTouchScreen.CONTACT_COUNT;
    /** Maximum coordinate value accepted by the descriptor. */
    static readonly MAX_COORDINATE = 0x7fff;

    /**
     * Responds to the touchscreen's contact-count feature report request.
     *
     * @param reportType The requested HID report type.
     * @param reportNumber The requested report number.
     * @returns The feature report, or `undefined` when this class doesn't handle it.
     */
    static onGetReport = (reportType: number, reportNumber: number) => {
        if (reportType === HidReportType.Feature && reportNumber === 0) {
            return new Uint8Array([HidTouchScreen.CONTACT_COUNT]);
        }
        return undefined;
    };

    /**
     * Writes a touchscreen report and reports whether a contact changed state.
     *
     * @param state The touchscreen state to serialize.
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when contact count, slot, or tip state changed; coordinate-only changes are lower priority.
     */
    static writeInputReport(
        state: Readonly<HidTouchScreenState>,
        report: Uint8Array,
        prevReport: Uint8Array,
    ): boolean {
        if (report.byteLength < HidTouchScreen.REPORT_SIZE) {
            throw new RangeError("Touchscreen report buffer is too small");
        }
        if (prevReport.byteLength < HidTouchScreen.REPORT_SIZE) {
            throw new RangeError(
                "Previous touchscreen report buffer is too small",
            );
        }
        report.fill(0, 0, HidTouchScreen.REPORT_SIZE);
        const usedSlots = new Set<number>();
        let reportCount = 0;
        for (const finger of state.fingers.values()) {
            if (
                !Number.isInteger(finger.slot) ||
                finger.slot < 0 ||
                usedSlots.has(finger.slot)
            ) {
                throw new RangeError("Invalid touchscreen contact slot");
            }
            usedSlots.add(finger.slot);
            if (finger.slot >= HidTouchScreen.CONTACT_COUNT) {
                continue;
            }

            const offset = 1 + finger.slot * 6;
            report[offset] = finger.slot;
            report[offset + 1] = 1;
            const x = HidTouchScreen.#normalizeCoordinate(finger.x);
            const y = HidTouchScreen.#normalizeCoordinate(finger.y);
            report[offset + 2] = x & 0xff;
            report[offset + 3] = (x >> 8) & 0xff;
            report[offset + 4] = y & 0xff;
            report[offset + 5] = (y >> 8) & 0xff;
            reportCount += 1;
        }

        report[0] = reportCount;
        let priority = report[0] !== prevReport[0];
        for (let slot = 0; slot < HidTouchScreen.CONTACT_COUNT; slot += 1) {
            const offset = 1 + slot * 6;
            if (
                report[offset] !== prevReport[offset] ||
                report[offset + 1] !== prevReport[offset + 1]
            ) {
                priority = true;
            }
        }
        return priority;
    }

    /**
     * Creates a new buffer containing a touchscreen report.
     *
     * @param state The touchscreen state to serialize.
     * @returns The serialized report.
     */
    static serializeInputReport(
        state: Readonly<HidTouchScreenState>,
    ): Uint8Array<ArrayBuffer> {
        const report = new Uint8Array(HidTouchScreen.REPORT_SIZE);
        HidTouchScreen.writeInputReport(
            state,
            report,
            HidTouchScreen.#emptyPreviousReport,
        );
        return report;
    }

    static readonly #emptyPreviousReport = new Uint8Array(
        HidTouchScreen.REPORT_SIZE,
    );

    #state = {
        fingers: new Map<number | string, HidTouchScreenFinger>(),
    };

    /** Starts a contact or updates its coordinates if it already exists. */
    down(id: number | string, x: number, y: number) {
        const finger = this.#state.fingers.get(id);
        if (finger) {
            finger.x = HidTouchScreen.#normalizeCoordinate(x);
            finger.y = HidTouchScreen.#normalizeCoordinate(y);
            return;
        }

        const usedSlots = new Set(
            Array.from(this.#state.fingers.values(), (value) => value.slot),
        );
        let slot = 0;
        while (slot < HidTouchScreen.CONTACT_COUNT && usedSlots.has(slot)) {
            slot += 1;
        }
        if (slot === HidTouchScreen.CONTACT_COUNT) {
            for (const usedSlot of usedSlots) {
                slot = Math.max(slot, usedSlot + 1);
            }
        }

        this.#state.fingers.set(id, {
            slot,
            x: HidTouchScreen.#normalizeCoordinate(x),
            y: HidTouchScreen.#normalizeCoordinate(y),
        });
    }

    /** Updates the coordinates of an active contact. */
    move(id: number | string, x: number, y: number) {
        const finger = this.#state.fingers.get(id);
        if (!finger) {
            return;
        }

        finger.x = HidTouchScreen.#normalizeCoordinate(x);
        finger.y = HidTouchScreen.#normalizeCoordinate(y);
    }

    /** Ends a contact. */
    up(id: number | string) {
        const finger = this.#state.fingers.get(id);
        if (!finger) {
            return;
        }

        this.#state.fingers.delete(id);
        if (finger.slot >= HidTouchScreen.CONTACT_COUNT) {
            return;
        }

        let next: HidTouchScreenFinger | undefined;
        for (const candidate of this.#state.fingers.values()) {
            if (candidate.slot >= HidTouchScreen.CONTACT_COUNT) {
                next = candidate;
                break;
            }
        }
        if (next) {
            next.slot = finger.slot;
        }
    }

    /** Ends all active contacts. */
    reset() {
        this.#state.fingers.clear();
    }

    /**
     * Writes the current touchscreen state into a buffer.
     *
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when contact count, slot, or tip state changed.
     */
    writeInputReport(report: Uint8Array, prevReport: Uint8Array): boolean {
        return HidTouchScreen.writeInputReport(this.#state, report, prevReport);
    }

    /** Creates a new buffer containing the current touchscreen report. */
    serializeInputReport(): Uint8Array<ArrayBuffer> {
        return HidTouchScreen.serializeInputReport(this.#state);
    }

    /** Clamps and rounds a coordinate to the range declared by the descriptor. */
    static #normalizeCoordinate(value: number) {
        if (!Number.isFinite(value)) {
            throw new RangeError("Touchscreen coordinates must be finite");
        }
        return Math.max(
            0,
            Math.min(HidTouchScreen.MAX_COORDINATE, Math.round(value)),
        );
    }
}
