import { HidReportType } from "./hid.js";

function accumulateScroll(
    remainder: number,
    delta: number,
): [whole: number, remainder: number] {
    if (delta === 0) {
        return [0, remainder];
    }
    if (remainder !== 0 && Math.sign(remainder) !== Math.sign(delta)) {
        remainder = 0;
    }
    const total = remainder + delta;
    const whole = Math.trunc(total);
    return [whole, total - whole];
}

export class HidMouse {
    static readonly WheelResolutionMultiplier = 100;

    static readonly InputReportId = 1;

    static readonly FeatureReportId = 2;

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

            0x85, this.FeatureReportId,           //             Report ID (FeatureReportId)
            0x05, 0x01,                           //             Usage Page (Generic Desktop)
            0x09, 0x48,                           //             Usage (Resolution Multiplier)
            0x15, 0x00,                           //             Logical Minimum (0)
            0x25, 0x01,                           //             Logical Maximum (1)
            0x35, 0x01,                           //             Physical Minimum (1)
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

    /** Bit mask of currently pressed mouse buttons. */
    #buttons = 0;
    /** Relative horizontal movement since the last report. */
    #movementX = 0;
    /** Relative vertical movement since the last report. */
    #movementY = 0;
    /**
     * Horizontal scroll delta since the last report, in mouse wheel notches.
     *
     * Must be in the range [-1.27, 1.27], inclusive.
     * Fractions are sent using high-resolution mode when the host enables it,
     * or accumulated until a whole notch is reached otherwise.
     */
    #scrollX = 0;
    /**
     * Vertical scroll delta since the last report, in mouse wheel notches.
     *
     * Must be in the range [-1.27, 1.27], inclusive.
     * Fractions are sent using high-resolution mode when the host enables it,
     * or accumulated until a whole notch is reached otherwise.
     */
    #scrollY = 0;

    /** Whether the host enabled high-resolution scrolling. */
    #highResolution = false;

    /** Fractional scroll notches accumulated while high-resolution mode is off. */
    #scrollRemainderX = 0;
    #scrollRemainderY = 0;

    /**
     * Handles a feature report set by the host.
     *
     * High-resolution scrolling is only enabled after the host explicitly sets
     * the Resolution Multiplier feature report to `1`.
     *
     * @param reportType The HID report type.
     * @param reportNumber The HID report number.
     * @param data The report data, including the report ID for numbered reports.
     * @returns `true` when the report was recognized and accepted.
     */
    onSetReport(
        reportType: number,
        reportNumber: number,
        data: Uint8Array,
    ): boolean {
        if (
            reportType !== HidReportType.Feature ||
            reportNumber !== HidMouse.FeatureReportId
        ) {
            return false;
        }

        let value: number | undefined;
        if (data.length >= 2 && data[0] === HidMouse.FeatureReportId) {
            value = data[1];
        } else if (data.length === 1) {
            value = data[0];
        }
        if (value !== 0 && value !== 1) {
            return false;
        }

        const highResolution = value === 1;
        if (highResolution !== this.#highResolution) {
            this.#highResolution = highResolution;
            this.resetScrollRemainders();
        }
        return true;
    }

    /** Replaces the currently pressed-button bit mask. */
    setButtons(buttons: number) {
        this.#buttons = buttons;
    }

    /** Marks the buttons in `buttonMask` as pressed. */
    down(buttonMask: number) {
        this.#buttons |= buttonMask;
    }

    /** Marks the buttons in `buttonMask` as released. */
    up(buttonMask: number) {
        this.#buttons &= ~buttonMask;
    }

    /** Sets the relative movement deltas for the next report. */
    setMovementDeltas(x: number, y: number) {
        this.#movementX = x;
        this.#movementY = y;
    }

    /** Sets the scroll deltas for the next report, in mouse wheel notches. */
    setScrollDeltas(x: number, y: number) {
        if (!Number.isFinite(x) || x < -1.27 || x > 1.27) {
            throw new RangeError("Scroll delta X out of range");
        }
        if (!Number.isFinite(y) || y < -1.27 || y > 1.27) {
            throw new RangeError("Scroll delta Y out of range");
        }

        this.#scrollX = x;
        this.#scrollY = y;
    }

    /**
     * Clears pending movement and scroll deltas without changing button state
     * or accumulated fractional scroll.
     */
    resetDeltas() {
        this.#movementX = 0;
        this.#movementY = 0;
        this.#scrollX = 0;
        this.#scrollY = 0;
    }

    /** Clears accumulated fractional scroll remainders. */
    resetScrollRemainders() {
        this.#scrollRemainderX = 0;
        this.#scrollRemainderY = 0;
    }

    /**
     * Writes the current mouse state into a buffer.
     *
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when a mouse button changed; movement and scrolling are lower priority.
     */
    writeInputReport(report: Uint8Array, prevReport: Uint8Array): boolean {
        if (report.byteLength < HidMouse.REPORT_SIZE) {
            throw new RangeError("Mouse report buffer is too small");
        }
        if (prevReport.byteLength < HidMouse.REPORT_SIZE) {
            throw new RangeError("Previous mouse report buffer is too small");
        }

        report[0] = HidMouse.InputReportId;
        report[1] = this.#buttons;
        report[2] = this.#movementX;
        report[3] = this.#movementY;

        let scrollX: number;
        let scrollY: number;
        if (this.#highResolution) {
            scrollY = Math.round(
                this.#scrollY * HidMouse.WheelResolutionMultiplier,
            );
            scrollX = Math.round(
                this.#scrollX * HidMouse.WheelResolutionMultiplier,
            );
            if (scrollY < -127 || scrollY > 127) {
                throw new RangeError("Scroll delta Y out of range");
            }
            if (scrollX < -127 || scrollX > 127) {
                throw new RangeError("Scroll delta X out of range");
            }
        } else {
            const [reportScrollY, remainderY] = accumulateScroll(
                this.#scrollRemainderY,
                this.#scrollY,
            );
            const [reportScrollX, remainderX] = accumulateScroll(
                this.#scrollRemainderX,
                this.#scrollX,
            );
            scrollY = reportScrollY;
            scrollX = reportScrollX;
            if (scrollY < -127 || scrollY > 127) {
                throw new RangeError("Scroll delta Y out of range");
            }
            if (scrollX < -127 || scrollX > 127) {
                throw new RangeError("Scroll delta X out of range");
            }
            this.#scrollRemainderY = remainderY;
            this.#scrollRemainderX = remainderX;
        }
        report[4] = scrollY;
        report[5] = scrollX;

        return report[1] !== prevReport[1];
    }

    /** Creates a new buffer containing the current mouse report. */
    serializeInputReport(): Uint8Array<ArrayBuffer> {
        const report = new Uint8Array(HidMouse.REPORT_SIZE);
        this.writeInputReport(report, new Uint8Array(HidMouse.REPORT_SIZE));
        return report;
    }
}
