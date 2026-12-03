/**
 * The current button and relative-motion state used to produce a mouse report.
 */
export interface HidMouseState {
    /** Bit mask of currently pressed mouse buttons. */
    buttons: number;
    /** Relative horizontal movement since the last report. */
    movementX: number;
    /** Relative vertical movement since the last report. */
    movementY: number;
    /** Horizontal scroll delta since the last report. */
    scrollX: number;
    /** Vertical scroll delta since the last report. */
    scrollY: number;
}

export class HidMouse {
    /** The HID report descriptor for a five-button relative mouse. */
    static readonly DESCRIPTOR = new Uint8Array(
        // prettier-ignore
        [
            0x05, 0x01,       // Usage Page (Generic Desktop)
            0x09, 0x02,       // Usage (Mouse)
            0xa1, 0x01,       // Collection (Application)
            0x09, 0x01,       //     Usage (Pointer)
            0xa1, 0x00,       //     Collection (Physical)
            0x05, 0x09,       //         Usage Page (Button)
            0x19, 0x01,       //         Usage Minimum (Button 1)
            0x29, 0x05,       //         Usage Maximum (Button 5)
            0x15, 0x00,       //         Logical Minimum (0)
            0x25, 0x01,       //         Logical Maximum (1)
            0x75, 0x01,       //         Report Size (1)
            0x95, 0x05,       //         Report Count (5)
            0x81, 0x02,       //         Input (Data, Variable, Absolute)

            0x75, 0x03,       //         Report Size (3)
            0x95, 0x01,       //         Report Count (1)
            0x81, 0x01,       //         Input (Constant)

            0x05, 0x01,       //         Usage Page (Generic Desktop)
            0x09, 0x30,       //         Usage (X)
            0x09, 0x31,       //         Usage (Y)
            0x09, 0x38,       //         Usage (Wheel)
            0x15, 0x81,       //         Logical Minimum (-127)
            0x25, 0x7f,       //         Logical Maximum (127)
            0x75, 0x08,       //         Report Size (8)
            0x95, 0x03,       //         Report Count (3)
            0x81, 0x06,       //         Input (Data, Variable, Relative)

            0x05, 0x0C,       //         Usage Page (Consumer)
            0x0A, 0x38, 0x02, //         Usage (AC Pan)
            0x15, 0x81,       //         Logical Minimum (-127)
            0x25, 0x7f,       //         Logical Maximum (127)
            0x75, 0x08,       //         Report Size (8)
            0x95, 0x01,       //         Report Count (1)
            0x81, 0x06,       //         Input (Data, Variable, Relative)
            0xc0,             //     End Collection
            0xc0,             // End Collection
        ],
    );

    /** The size of an input report, in bytes. */
    static readonly REPORT_SIZE = 5;

    /**
     * Writes a mouse report and reports whether the button state changed.
     *
     * @param state The mouse state to serialize.
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when a mouse button changed; movement and scrolling are lower priority.
     */
    static writeInputReport(
        state: Readonly<Partial<HidMouseState>>,
        report: Uint8Array,
        prevReport: Uint8Array,
    ): boolean {
        if (report.byteLength < HidMouse.REPORT_SIZE) {
            throw new RangeError("Mouse report buffer is too small");
        }
        if (prevReport.byteLength < HidMouse.REPORT_SIZE) {
            throw new RangeError("Previous mouse report buffer is too small");
        }

        report[0] = state.buttons ?? 0;
        report[1] = state.movementX ?? 0;
        report[2] = state.movementY ?? 0;
        report[3] = state.scrollY ?? 0;
        report[4] = state.scrollX ?? 0;
        return report[0] !== prevReport[0];
    }

    /**
     * Creates a new buffer containing a mouse report.
     *
     * @param state The mouse state to serialize.
     * @returns The serialized report.
     */
    static serializeInputReport(
        state: Readonly<Partial<HidMouseState>>,
    ): Uint8Array<ArrayBuffer> {
        const report = new Uint8Array(HidMouse.REPORT_SIZE);
        HidMouse.writeInputReport(state, report, HidMouse.#emptyPreviousReport);
        return report;
    }

    static readonly #emptyPreviousReport = new Uint8Array(HidMouse.REPORT_SIZE);

    #state: HidMouseState = {
        buttons: 0,
        movementX: 0,
        movementY: 0,
        scrollX: 0,
        scrollY: 0,
    };

    /** Replaces the currently pressed-button bit mask. */
    setButtons(buttons: number) {
        this.#state.buttons = buttons;
    }

    /** Marks the buttons in `buttonMask` as pressed. */
    down(buttonMask: number) {
        this.#state.buttons |= buttonMask;
    }

    /** Marks the buttons in `buttonMask` as released. */
    up(buttonMask: number) {
        this.#state.buttons &= ~buttonMask;
    }

    /** Sets the relative movement deltas for the next report. */
    setMovementDeltas(x: number, y: number) {
        this.#state.movementX = x;
        this.#state.movementY = y;
    }

    /** Sets the scroll deltas for the next report. */
    setScrollDeltas(x: number, y: number) {
        this.#state.scrollX = x;
        this.#state.scrollY = y;
    }

    /** Clears movement and scroll deltas without changing button state. */
    resetDeltas() {
        this.#state.movementX = 0;
        this.#state.movementY = 0;
        this.#state.scrollX = 0;
        this.#state.scrollY = 0;
    }

    /**
     * Writes the current mouse state into a buffer.
     *
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when a mouse button changed.
     */
    writeInputReport(report: Uint8Array, prevReport: Uint8Array): boolean {
        return HidMouse.writeInputReport(this.#state, report, prevReport);
    }

    /** Creates a new buffer containing the current mouse report. */
    serializeInputReport(): Uint8Array<ArrayBuffer> {
        return HidMouse.serializeInputReport(this.#state);
    }
}
