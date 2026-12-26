import { HidReportType } from "./hid.js";

const InputReportId = 1;

// prettier-ignore
const FingerDescriptor = [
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

    0x09, 0x47,       //   Usage (Touch Valid)
    0x15, 0x00,       //   Logical Minimum (0)
    0x25, 0x01,       //   Logical Maximum (1)
    0x75, 0x01,       //   Report Size (1)
    0x95, 0x01,       //   Report Count (1)
    0x81, 0x02,       //   Input (Data, Variable, Absolute)

    0x95, 0x06,       //   Report Count (6)
    0x81, 0x03,       //   Input (Constant)

    0x05, 0x01,       //   Usage Page (Generic Desktop)
    0x09, 0x30,       //   Usage (X)
    0x09, 0x31,       //   Usage (Y)
    0x15, 0x00,       //   Logical Minimum (0)
    0x26, 0xff, 0x7f, //   Logical Maximum (32767)
    0x75, 0x10,       //   Report Size (16)
    0x95, 0x02,       //   Report Count (2)
    0x81, 0x02,       //   Input (Data, Variable, Absolute)
    0xc0,             // End Collection
] as const;

// prettier-ignore
const DescriptorHead = [
    0x05, 0x0d,          // Usage Page (Digitizers)
    0x09, 0x04,          // Usage (Touch Screen)
    0xa1, 0x01,          // Collection (Application)
    0x85, InputReportId, //   Report ID (InputReportId)
    0x09, 0x55,          //   Usage (Contact Count Maximum)
    0x15, 0x00,          //   Logical Minimum (0)
    0x25, 0x0a,          //   Logical Maximum (10)
    0x75, 0x08,          //   Report Size (8)
    0x95, 0x01,          //   Report Count (1)
    0xb1, 0x02,          //   Feature (Data, Variable, Absolute)

    0x09, 0x54,          //   Usage (Contact Count)
    0x15, 0x00,          //   Logical Minimum (0)
    0x25, 0x0a,          //   Logical Maximum (10)
    0x75, 0x08,          //   Report Size (8)
    0x95, 0x01,          //   Report Count (1)
    0x81, 0x02,          //   Input (Data, Variable, Absolute)
] as const;

/**
 * Microsoft vendor feature that promotes the device to
 * `HID_GROUP_MULTITOUCH_WIN_8` in Linux.
 *
 * `hid-core.c`'s `hid_scan_feature_usage()` sets `HID_SCAN_FLAG_MT_WIN_8` for
 * these usages, and `hid-multitouch.c` only honours Touch Valid
 * (`HID_DG_CONFIDENCE`) for `MT_CLS_WIN_8_*` classes. It is a separate report
 * (ID 2) so it doesn't change the contact-count feature report or the input
 * report. Every report has an ID because a descriptor must not mix numbered
 * reports with the unnumbered report (ID 0).
 */
// prettier-ignore
const Windows8DescriptorTail = [
    0x85, 0x02,       // Report ID (2)
    0x06, 0x00, 0xff, // Usage Page (Vendor-Defined 0xFF00)
    0x09, 0xc6,       // Usage (0xC6)
    0x15, 0x00,       // Logical Minimum (0)
    0x25, 0x01,       // Logical Maximum (1)
    0x75, 0x08,       // Report Size (8)
    0x95, 0x01,       // Report Count (1)
    0xb1, 0x02,       // Feature (Data, Variable, Absolute)
] as const;

export class UnsupportedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "UnsupportedError";
    }
}

export interface HidTouchScreenDescriptorOptions {
    /**
     * Whether to declare the Microsoft vendor feature that enables Touch Valid
     * and marks the device as Windows 8 certified in Linux, allowing `cancel()`
     * to reject unintended touches.
     *
     * Defaults to `false`, which emulates a normal touchscreen. Windows 8
     * certified touchscreens must send an input report at least every 100 ms
     * even when no contact changed: Linux's `hid-multitouch` driver enforces
     * that for `HID_GROUP_MULTITOUCH_WIN_8` devices and releases every contact
     * when no report arrives for 100 ms (`MT_QUIRK_STICKY_FINGERS`). On an
     * unstable connection such as wireless or remote, network jitter can delay
     * reports past that timeout and cause pointers to be repeatedly released
     * and pressed, so only enable it when Touch Valid is needed.
     */
    supportsCancel?: boolean;
}

/**
 * A touchscreen slot.
 *
 * The array index is the slot index and the contact identifier. A slot with
 * `down = false` is lifted but still reported with `tip = 0` until the report
 * has been serialized.
 */
export interface HidTouchScreenFinger {
    /** Whether the contact is currently touching. */
    down: boolean;
    /** Whether the host should treat the contact as an intended touch. */
    valid: boolean;
    /** Horizontal coordinate in the descriptor's range. */
    x: number;
    /** Vertical coordinate in the descriptor's range. */
    y: number;
}

/**
 * Slot-indexed touchscreen state used to produce a touchscreen input report.
 *
 * `undefined` marks a free slot.
 */
export type HidTouchScreenState = readonly (HidTouchScreenFinger | undefined)[];

/**
 * Platform-independent state and reports for a ten-point HID touchscreen.
 */
export class HidTouchScreen {
    /**
     * Gets the HID report descriptor for the ten-point touchscreen.
     *
     * @param options Descriptor options.
     * @returns The HID report descriptor.
     */
    static getDescriptor(
        options: HidTouchScreenDescriptorOptions = {},
    ): Uint8Array<ArrayBuffer> {
        const { supportsCancel = false } = options;
        const tail = supportsCancel ? Windows8DescriptorTail : [];

        const descriptor = new Uint8Array(
            DescriptorHead.length +
                FingerDescriptor.length * HidTouchScreen.CONTACT_COUNT +
                tail.length +
                1,
        );

        descriptor.set(DescriptorHead, 0);

        let offset = DescriptorHead.length;
        for (let index = 0; index < HidTouchScreen.CONTACT_COUNT; index += 1) {
            descriptor.set(FingerDescriptor, offset);
            offset += FingerDescriptor.length;
        }

        descriptor.set(tail, offset);
        offset += tail.length;

        descriptor[offset] = 0xc0; // End Collection
        return descriptor;
    }

    /** Report ID of the touchscreen input and contact-count feature reports. */
    static readonly REPORT_ID = InputReportId;
    /** Maximum simultaneous contacts supported by the report. */
    static readonly CONTACT_COUNT = 10;
    /** The size of an input report, in bytes, including the report ID. */
    static readonly REPORT_SIZE = 2 + 6 * this.CONTACT_COUNT;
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
        if (
            reportType === HidReportType.Feature &&
            reportNumber === HidTouchScreen.REPORT_ID
        ) {
            // The reply carries the report ID because the report is numbered.
            return new Uint8Array([
                HidTouchScreen.REPORT_ID,
                HidTouchScreen.CONTACT_COUNT,
            ]);
        }
        return undefined;
    };

    /**
     * Writes a touchscreen report and reports whether a contact changed state.
     *
     * @param state The touchscreen state to serialize.
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when contact count, contact identifier, or tip state changed; coordinate-only changes are lower priority.
     */
    static writeInputReport(
        state: Readonly<HidTouchScreenState>,
        report: Uint8Array,
        prevReport: Uint8Array,
    ): boolean {
        if (state.length > HidTouchScreen.CONTACT_COUNT) {
            throw new RangeError("Touchscreen state has too many slots");
        }
        if (report.byteLength < HidTouchScreen.REPORT_SIZE) {
            throw new RangeError("Touchscreen report buffer is too small");
        }
        if (prevReport.byteLength < HidTouchScreen.REPORT_SIZE) {
            throw new RangeError(
                "Previous touchscreen report buffer is too small",
            );
        }

        report.fill(0, 0, HidTouchScreen.REPORT_SIZE);
        report[0] = HidTouchScreen.REPORT_ID;

        let reportCount = 0;
        let offset = 2;
        for (
            let slot = 0;
            slot < state.length && slot < HidTouchScreen.CONTACT_COUNT;
            slot += 1
        ) {
            const finger = state[slot];
            if (!finger) {
                continue;
            }

            report[offset] = slot;
            report[offset + 1] = (finger.down ? 1 : 0) | (finger.valid ? 2 : 0);
            const x = HidTouchScreen.#normalizeCoordinate(finger.x);
            const y = HidTouchScreen.#normalizeCoordinate(finger.y);
            report[offset + 2] = x & 0xff;
            report[offset + 3] = (x >> 8) & 0xff;
            report[offset + 4] = y & 0xff;
            report[offset + 5] = (y >> 8) & 0xff;
            offset += 6;
            reportCount += 1;
        }

        report[1] = reportCount;
        let priority = report[1] !== prevReport[1];
        for (let record = 0; record < reportCount; record += 1) {
            const offset = 2 + record * 6;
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

    #options: HidTouchScreenDescriptorOptions;
    #slots: (HidTouchScreenFinger | undefined)[] = Array.from(
        { length: HidTouchScreen.CONTACT_COUNT },
        () => undefined,
    );
    #ids = new Map<unknown, number>();
    #pending = new Map<unknown, { x: number; y: number }>();
    #pendingLift = new Set<number>();

    constructor(options: HidTouchScreenDescriptorOptions = {}) {
        this.#options = { ...options };
    }

    /**
     * Gets the HID report descriptor configured for this touchscreen.
     *
     * @returns The HID report descriptor.
     */
    getDescriptor(): Uint8Array<ArrayBuffer> {
        return HidTouchScreen.getDescriptor(this.#options);
    }

    /** Whether contacts are waiting for a slot. */
    get hasPendingContacts(): boolean {
        return this.#pending.size !== 0;
    }

    /** Whether any contact is currently touching. */
    get hasActiveContacts(): boolean {
        return this.#slots.some((finger) => finger?.down);
    }

    /**
     * Starts a contact.
     *
     * IDs are tracked even when all ten slots are occupied; those contacts are
     * reported after a slot is released.
     *
     * @throws If the ID is already down or is still being lifted.
     */
    down(id: unknown, x: number, y: number): void {
        const existingSlot = this.#ids.get(id);
        if (existingSlot !== undefined) {
            const finger = this.#slots[existingSlot];
            if (finger?.down) {
                throw new Error("Touchscreen contact is already down");
            }
            // A lifted contact cannot be reused until its tip=0 report has
            // been serialized.
            throw new Error("Touchscreen contact is still being lifted");
        }
        if (this.#pending.has(id)) {
            throw new Error("Touchscreen contact is already down");
        }

        const hidX = HidTouchScreen.#normalizeCoordinate(x);
        const hidY = HidTouchScreen.#normalizeCoordinate(y);
        for (let slot = 0; slot < HidTouchScreen.CONTACT_COUNT; slot += 1) {
            if (
                this.#slots[slot] === undefined &&
                !this.#pendingLift.has(slot)
            ) {
                this.#slots[slot] = {
                    down: true,
                    valid: true,
                    x: hidX,
                    y: hidY,
                };
                this.#ids.set(id, slot);
                return;
            }
        }

        this.#pending.set(id, { x: hidX, y: hidY });
    }

    /**
     * Updates the coordinates of an active or pending contact.
     *
     * Moves for a lifted contact are ignored; a move never resurrects it.
     */
    move(id: unknown, x: number, y: number) {
        const hidX = HidTouchScreen.#normalizeCoordinate(x);
        const hidY = HidTouchScreen.#normalizeCoordinate(y);

        const slot = this.#ids.get(id);
        if (slot !== undefined) {
            const finger = this.#slots[slot];
            if (!finger?.down) {
                return;
            }
            finger.x = hidX;
            finger.y = hidY;
            return;
        }

        const pending = this.#pending.get(id);
        if (pending) {
            pending.x = hidX;
            pending.y = hidY;
        }
    }

    /**
     * Lifts a contact.
     *
     * Returns `true` when a report is required to carry the contact with
     * `tip = 0`. A contact that never got a slot is removed without a report.
     */
    up(id: unknown): boolean {
        const slot = this.#ids.get(id);
        if (slot !== undefined) {
            const finger = this.#slots[slot];
            if (!finger?.down) {
                return false;
            }
            finger.down = false;
            this.#pendingLift.add(slot);
            return true;
        }
        this.#pending.delete(id);
        return false;
    }

    /**
     * Cancels a contact.
     *
     * The lift report carries `tip = 0` and `valid = false`, so hosts that
     * support Touch Valid can reject it as an unintended touch instead of
     * treating it as a tap. A contact that never got a slot is removed without
     * a report.
     *
     * Returns `true` when a report is required to carry the contact.
     *
     * @throws An {@link UnsupportedError} when the touchscreen was not created
     * with `supportsCancel: true`.
     */
    cancel(id: unknown): boolean {
        if (!this.#options.supportsCancel) {
            throw new UnsupportedError(
                "Touchscreen contact cancellation is not supported",
            );
        }

        const slot = this.#ids.get(id);
        if (slot !== undefined) {
            const finger = this.#slots[slot];
            if (!finger?.down) {
                return false;
            }
            finger.down = false;
            finger.valid = false;
            this.#pendingLift.add(slot);
            return true;
        }
        this.#pending.delete(id);
        return false;
    }

    /**
     * Lifts all active contacts and discards pending contacts.
     *
     * Returns `true` when a report is required to carry the lifted contacts.
     */
    reset(): boolean {
        let lifted = this.#pendingLift.size !== 0;
        for (let slot = 0; slot < HidTouchScreen.CONTACT_COUNT; slot += 1) {
            const finger = this.#slots[slot];
            if (finger?.down) {
                finger.down = false;
                finger.valid = false;
                this.#pendingLift.add(slot);
                lifted = true;
            }
        }
        this.#pending.clear();
        return lifted;
    }

    /**
     * Writes the current touchscreen state into a buffer.
     *
     * Lifted contacts are included with `tip = 0`; their slots are freed after
     * the report is serialized.
     *
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when contact count, contact identifier, or tip state changed.
     */
    writeInputReport(report: Uint8Array, prevReport: Uint8Array): boolean {
        const priority = HidTouchScreen.writeInputReport(
            this.#slots,
            report,
            prevReport,
        );
        this.#afterSerialization();
        return priority;
    }

    /**
     * Creates a new buffer containing the current touchscreen report.
     *
     * Lifted contacts are included with `tip = 0`; their slots are freed after
     * the report is serialized.
     */
    serializeInputReport(): Uint8Array<ArrayBuffer> {
        const report = HidTouchScreen.serializeInputReport(this.#slots);
        this.#afterSerialization();
        return report;
    }

    #afterSerialization() {
        const freedSlots: number[] = [];
        for (const slot of this.#pendingLift) {
            const finger = this.#slots[slot];
            if (finger && !finger.down) {
                this.#slots[slot] = undefined;
                freedSlots.push(slot);
            }
        }
        this.#pendingLift.clear();
        if (freedSlots.length === 0) {
            return;
        }

        for (const [id, slot] of this.#ids) {
            if (this.#slots[slot] === undefined) {
                this.#ids.delete(id);
            }
        }

        freedSlots.sort((left, right) => left - right);
        for (const slot of freedSlots) {
            const next = this.#pending.entries().next().value;
            if (!next) {
                break;
            }
            const [id, position] = next;
            this.#pending.delete(id);
            this.#slots[slot] = {
                down: true,
                valid: true,
                x: position.x,
                y: position.y,
            };
            this.#ids.set(id, slot);
        }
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
