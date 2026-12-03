import * as HidKeyCode from "./key-code-value.js";

// Most names follow Web API `KeyboardEvent.code`.
// biome-ignore lint/suspicious/noRedeclare: TypeScript declaration merging for enum-like object
type HidKeyCode = (typeof HidKeyCode)[keyof typeof HidKeyCode];

export { HidKeyCode };

/**
 * The current key and modifier state used to produce a keyboard input report.
 */
export interface HidKeyboardState {
    /** Bit mask for the eight modifier keys. */
    modifiers: number;
    /** Currently pressed non-modifier keys. */
    keys: ReadonlySet<HidKeyCode>;
}

export class HidKeyboard {
    /**
     * A HID Keyboard Report Descriptor.
     *
     * It's compatible with the legacy boot protocol. (1 byte modifier, 1 byte reserved, 6 bytes key codes).
     * Technically it doesn't need to be compatible with the legacy boot protocol, but it's the most common implementation.
     */
    static readonly DESCRIPTOR = new Uint8Array(
        // prettier-ignore
        [
            0x05, 0x01, // Usage Page (Generic Desktop)
            0x09, 0x06, // Usage (Keyboard)
            0xa1, 0x01, // Collection (Application)
            0x05, 0x07, //   Usage Page (Keyboard)
            0x19, 0xe0, //   Usage Minimum (Keyboard Left Control)
            0x29, 0xe7, //   Usage Maximum (Keyboard Right GUI)
            0x15, 0x00, //   Logical Minimum (0)
            0x25, 0x01, //   Logical Maximum (1)
            0x75, 0x01, //   Report Size (1)
            0x95, 0x08, //   Report Count (8)
            0x81, 0x02, //   Input (Data, Variable, Absolute)

            0x75, 0x08, //   Report Size (8)
            0x95, 0x01, //   Report Count (1)
            0x81, 0x01, //   Input (Constant)

            0x05, 0x08, //   Usage Page (LEDs)
            0x19, 0x01, //   Usage Minimum (Num Lock)
            0x29, 0x05, //   Usage Maximum (Kana)
            0x75, 0x01, //   Report Size (1)
            0x95, 0x05, //   Report Count (5)
            0x91, 0x02, //   Output (Data, Variable, Absolute)

            0x75, 0x03, //   Report Size (3)
            0x95, 0x01, //   Report Count (1)
            0x91, 0x01, //   Output (Constant)

            0x05, 0x07, //   Usage Page (Keyboard)
            0x19, 0x00, //   Usage Minimum (Reserved (no event indicated))
            0x29, 0xdd, //   Usage Maximum (Keyboard Application)
            0x15, 0x00, //   Logical Minimum (0)
            0x25, 0xdd, //   Logical Maximum (221)
            0x75, 0x08, //   Report Size (8)
            0x95, 0x06, //   Report Count (6)
            0x81, 0x00, //   Input (Data, Array)
            0xc0,       // End Collection
        ],
    );

    /** The size of an input report, in bytes. */
    static readonly REPORT_SIZE = 8;

    /**
     * Writes a keyboard report and reports whether a key or modifier changed.
     *
     * @param state The keyboard state to serialize.
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when the pressed-key or modifier state changed.
     */
    static writeInputReport(
        state: Readonly<HidKeyboardState>,
        report: Uint8Array,
        prevReport: Uint8Array,
    ): boolean {
        if (report.byteLength < HidKeyboard.REPORT_SIZE) {
            throw new RangeError("Keyboard report buffer is too small");
        }
        if (prevReport.byteLength < HidKeyboard.REPORT_SIZE) {
            throw new RangeError(
                "Previous keyboard report buffer is too small",
            );
        }

        report.fill(0, 0, HidKeyboard.REPORT_SIZE);
        report[0] = state.modifiers;
        let index = 2;
        for (const key of state.keys) {
            if (index >= HidKeyboard.REPORT_SIZE) {
                break;
            }
            report[index] = key;
            index += 1;
        }

        return (
            report[0] !== prevReport[0] ||
            report[2] !== prevReport[2] ||
            report[3] !== prevReport[3] ||
            report[4] !== prevReport[4] ||
            report[5] !== prevReport[5] ||
            report[6] !== prevReport[6] ||
            report[7] !== prevReport[7]
        );
    }

    /**
     * Creates a new buffer containing a keyboard report.
     *
     * @param state The keyboard state to serialize.
     * @returns The serialized report.
     */
    static serializeInputReport(
        state: Readonly<HidKeyboardState>,
    ): Uint8Array<ArrayBuffer> {
        const report = new Uint8Array(HidKeyboard.REPORT_SIZE);
        HidKeyboard.writeInputReport(
            state,
            report,
            HidKeyboard.#emptyPreviousReport,
        );
        return report;
    }

    static readonly #emptyPreviousReport = new Uint8Array(
        HidKeyboard.REPORT_SIZE,
    );

    #state = {
        modifiers: 0,
        keys: new Set<HidKeyCode>(),
    };

    /** Adds a key to the current pressed state. */
    down(key: HidKeyCode) {
        if (key >= HidKeyCode.ControlLeft && key <= HidKeyCode.MetaRight) {
            this.#state.modifiers |= 1 << (key - HidKeyCode.ControlLeft);
        } else {
            this.#state.keys.add(key);
        }
    }

    /** Removes a key from the current pressed state. */
    up(key: HidKeyCode) {
        if (key >= HidKeyCode.ControlLeft && key <= HidKeyCode.MetaRight) {
            this.#state.modifiers &= ~(1 << (key - HidKeyCode.ControlLeft));
        } else {
            this.#state.keys.delete(key);
        }
    }

    /** Releases all currently pressed keys. */
    reset() {
        this.#state.modifiers = 0;
        this.#state.keys.clear();
    }

    /**
     * Writes the current keyboard state into a buffer.
     *
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when the pressed-key or modifier state changed.
     */
    writeInputReport(report: Uint8Array, prevReport: Uint8Array): boolean {
        return HidKeyboard.writeInputReport(this.#state, report, prevReport);
    }

    /** Creates a new buffer containing the current keyboard report. */
    serializeInputReport(): Uint8Array<ArrayBuffer> {
        return HidKeyboard.serializeInputReport(this.#state);
    }
}
