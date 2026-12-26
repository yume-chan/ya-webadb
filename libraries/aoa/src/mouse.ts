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
    /**
     * Horizontal scroll delta since the last report, in mouse wheel notches.
     *
     * Must be in the range [-1.27, 1.27], inclusive.
     * Fractional values are allowed and send to the device using high-resolution mode.
     */
    scrollX: number;
    /**
     * Vertical scroll delta since the last report, in mouse wheel notches.
     *
     * Must be in the range [-1.27, 1.27], inclusive.
     * Fractional values are allowed and send to the device using high-resolution mode.
     */
    scrollY: number;
}

export class HidMouse {
    static readonly WheelResolutionMultiplier = 100;

    static readonly InputReportId = 1;

    /** The HID report descriptor for a five-button relative mouse. */
    static readonly DESCRIPTOR = new Uint8Array(
        // prettier-ignore
        [
            0x05, 0x01,                           // Usage Page (Generic Desktop)
            0x09, 0x02,                           // Usage (Mouse)
            0xa1, 0x01,                           // Collection (Application)
            0x09, 0x01,                           //     Usage (Pointer)
            0xa1, 0x00,                           //     Collection (Physical)
            0x85, this.InputReportId,             //         Report ID (InputReportId)
            0x05, 0x09,                           //         Usage Page (Button)
            0x19, 0x01,                           //         Usage Minimum (Button 1)
            0x29, 0x05,                           //         Usage Maximum (Button 5)
            0x15, 0x00,                           //         Logical Minimum (0)
            0x25, 0x01,                           //         Logical Maximum (1)
            0x75, 0x01,                           //         Report Size (1)
            0x95, 0x05,                           //         Report Count (5)
            0x81, 0x02,                           //         Input (Data, Variable, Absolute)

            0x75, 0x03,                           //         Report Size (3)
            0x95, 0x01,                           //         Report Count (1)
            0x81, 0x01,                           //         Input (Constant)

            0x05, 0x01,                           //         Usage Page (Generic Desktop)
            0x09, 0x30,                           //         Usage (X)
            0x09, 0x31,                           //         Usage (Y)
            0x15, 0x81,                           //         Logical Minimum (-127)
            0x25, 0x7f,                           //         Logical Maximum (127)
            0x75, 0x08,                           //         Report Size (8)
            0x95, 0x02,                           //         Report Count (2)
            0x81, 0x06,                           //         Input (Data, Variable, Relative)

            0xa1, 0x02,                           //         Collection (Logical)
            0x09, 0x38,                           //             Usage (Wheel)
            0x15, 0x81,                           //             Logical Minimum (-127)
            0x25, 0x7f,                           //             Logical Maximum (127)
            0x75, 0x08,                           //             Report Size (8)
            0x95, 0x01,                           //             Report Count (1)
            0x81, 0x06,                           //             Input (Data, Variable, Relative)

            0x05, 0x0C,                           //             Usage Page (Consumer)
            0x0A, 0x38, 0x02,                     //             Usage (AC Pan)
            0x15, 0x81,                           //             Logical Minimum (-127)
            0x25, 0x7f,                           //             Logical Maximum (127)
            0x75, 0x08,                           //             Report Size (8)
            0x95, 0x01,                           //             Report Count (1)
            0x81, 0x06,                           //             Input (Data, Variable, Relative)

            0x85, 0x02,                           //             Report ID (2)
            0x05, 0x01,                           //             Usage Page (Generic Desktop)
            0x09, 0x48,                           //             Usage (Resolution Multiplier)
            0x15, 0x00,                           //             Logical Minimum (0)
            0x25, 0x01,                           //             Logical Maximum (1)
            0x35, this.WheelResolutionMultiplier, //             Physical Minimum (WheelResolutionMultiplier)
            0x45, this.WheelResolutionMultiplier, //             Physical Maximum (WheelResolutionMultiplier)
            0x75, 0x02,                           //             Report Size (2)
            0x95, 0x01,                           //             Report Count (1)
            0xb1, 0x02,                           //             Feature (Data, Variable, Absolute)

            0x35, 0x00,                           //             Physical Minimum (0)
            0x45, 0x00,                           //             Physical Maximum (0)
            0x75, 0x06,                           //             Report Size (6)
            0x95, 0x01,                           //             Report Count (1)
            0xb1, 0x01,                           //             Feature (Constant)
            0xc0,                                 //         End Collection

            0xc0,                                 //     End Collection
            0xc0,                                 // End Collection
        ],
    );

    /** The size of an input report, in bytes. */
    static readonly REPORT_SIZE = 6;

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
        if (report.byteLength < this.REPORT_SIZE) {
            throw new RangeError("Mouse report buffer is too small");
        }
        if (prevReport.byteLength < this.REPORT_SIZE) {
            throw new RangeError("Previous mouse report buffer is too small");
        }

        report[0] = this.InputReportId;

        report[1] = state.buttons ?? 0;

        report[2] = state.movementX ?? 0;
        report[3] = state.movementY ?? 0;

        const scrollY = Math.round(
            (state.scrollY ?? 0) * this.WheelResolutionMultiplier,
        );
        if (scrollY < -127 || scrollY > 127) {
            throw new RangeError("Scroll delta Y out of range");
        }
        report[4] = scrollY;

        const scrollX = Math.round(
            (state.scrollX ?? 0) * this.WheelResolutionMultiplier,
        );
        if (scrollX < -127 || scrollX > 127) {
            throw new RangeError("Scroll delta X out of range");
        }
        report[5] = scrollX;

        return report[1] !== prevReport[1];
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
        const report = new Uint8Array(this.REPORT_SIZE);
        this.writeInputReport(state, report, this.#emptyPreviousReport);
        return report;
    }

    static readonly #emptyPreviousReport = new Uint8Array(this.REPORT_SIZE);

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
        if (!Number.isFinite(x) || x < -1.27 || x > 1.27) {
            throw new RangeError("Scroll delta X out of range");
        }
        if (!Number.isFinite(y) || y < -1.27 || y > 1.27) {
            throw new RangeError("Scroll delta Y out of range");
        }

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
