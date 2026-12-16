/**
 * The current axes, controls, and buttons used to produce a gamepad report.
 */
export interface HidGamepadState {
    /** Four signed axes normalized to the range `[-1, 1]`. */
    axes: {
        x: number;
        y: number;
        z: number;
        rz: number;
    };
    /** Two analog triggers normalized to the range `[0, 1]`. */
    triggers: {
        brake: number;
        accelerator: number;
    };
    /** D-pad direction, where negative `y` is up and positive `y` is down. */
    dpad: {
        /** Horizontal direction: `-1` left, `0` neutral, or `1` right. */
        x: -1 | 0 | 1;
        /** Vertical direction: `-1` up, `0` neutral, or `1` down. */
        y: -1 | 0 | 1;
    };
    /** Current digital button states. */
    buttons: {
        a: boolean;
        b: boolean;
        x: boolean;
        y: boolean;
        leftBumper: boolean;
        rightBumper: boolean;
        start: boolean;
        home: boolean;
        leftStick: boolean;
        rightStick: boolean;
        select: boolean;
    };
}

/** Names of the gamepad axes. */
export type HidGamepadAxis = keyof HidGamepadState["axes"];
/** Names of the analog gamepad triggers. */
export type HidGamepadTrigger = keyof HidGamepadState["triggers"];
/** Names of the digital gamepad buttons. */
export type HidGamepadButton = keyof HidGamepadState["buttons"];

/**
 * The platform-independent HID report format for a gamepad.
 */
export class HidGamepad {
    /** The HID report descriptor for the gamepad. */
    static readonly DESCRIPTOR = new Uint8Array(
        // prettier-ignore
        [
          0x05, 0x01,                   // Usage Page (Generic Desktop)
          0x09, 0x05,                   // Usage (Game Pad)
          0xa1, 0x01,                   // Collection (Application)
          0x09, 0x30,                   //   Usage (X)
          0x09, 0x31,                   //   Usage (Y)
          0x09, 0x32,                   //   Usage (Z)
          0x09, 0x35,                   //   Usage (Rz)
          0x15, 0x00,                   //   Logical Minimum (0)
          0x27, 0xff, 0xff, 0x00, 0x00, //   Logical Maximum (65535)
          0x75, 0x10,                   //   Report Size (16)
          0x95, 0x04,                   //   Report Count (4)
          0x81, 0x02,                   //   Input (Data,Var,Abs)

          0x05, 0x02,                   //   Usage Page (Sim Controls)
          0x09, 0xc5,                   //   Usage (Brake)
          0x09, 0xc4,                   //   Usage (Accelerator)
          0x15, 0x00,                   //   Logical Minimum (0)
          0x27, 0xff, 0xff, 0x00, 0x00, //   Logical Maximum (65535)
          0x75, 0x10,                   //   Report Size (16)
          0x95, 0x02,                   //   Report Count (2)
          0x81, 0x02,                   //   Input (Data,Var,Abs)

          0x05, 0x01,                   //   Usage Page (Generic Desktop Controls)
          0x09, 0x39,                   //   Usage (Hat switch)
          0x15, 0x01,                   //   Logical Minimum (1)
          0x25, 0x08,                   //   Logical Maximum (8)
          0x35, 0x00,                   //   Physical Minimum (0)
          0x46, 0x3b, 0x01,             //   Physical Maximum (315)
          0x66, 0x14, 0x00,             //   Unit (System: English Rotation, Length: Centimeter)
          0x75, 0x04,                   //   Report Size (4)
          0x95, 0x01,                   //   Report Count (1)
          0x81, 0x42,                   //   Input (Data,Var,Abs,No Wrap,Linear,Preferred State,Null State)
          0x75, 0x04,                   //   Report Size (4)
          0x95, 0x01,                   //   Report Count (1)
          0x15, 0x00,                   //   Logical Minimum (0)
          0x25, 0x00,                   //   Logical Maximum (0)
          0x35, 0x00,                   //   Physical Minimum (0)
          0x45, 0x00,                   //   Physical Maximum (0)
          0x65, 0x00,                   //   Unit (None)
          0x81, 0x03,                   //   Input (Const,Var,Abs,No Wrap,Linear,Preferred State,No Null Position)

          0x05, 0x09,                   //   Usage Page (Button)
          0x19, 0x01,                   //   Usage Minimum (Button 1)
          0x29, 0x0f,                   //   Usage Maximum (Button 15)
          0x15, 0x00,                   //   Logical Minium (0)
          0x25, 0x01,                   //   Logical Maximum (1)
          0x75, 0x01,                   //   Report Size (1)
          0x95, 0x0f,                   //   Report Count (15)
          0x81, 0x02,                   //   Input (Data,Var,Abs)
          0x75, 0x01,                   //   Report Size (1)
          0x95, 0x01,                   //   Report Count (1)
          0x81, 0x03,                   //   Input (Const,Var,Abs,No Wrap,Linear,Preferred State,No Null Position)

          0x05, 0x0c,                   //   Usage Page (Consumer)
          0x0a, 0x24, 0x02,             //   Usage (AC Back)
          0x0a, 0x23, 0x02,             //   Usage (AC Home)
          0x15, 0x00,                   //   Logical Minimum (0)
          0x25, 0x01,                   //   Logical Maximum (1)
          0x75, 0x01,                   //   Report Size (1)
          0x95, 0x02,                   //   Report Count (2)
          0x81, 0x02,                   //   Input (Data,Var,Abs,No Wrap,Linear,Preferred State,No Null Position)
          0x15, 0x00,                   //   Logical Minimum (0)
          0x25, 0x00,                   //   Logical Maximum (0)
          0x75, 0x06,                   //   Report Size (6)
          0x95, 0x01,                   //   Report Count (1)
          0x81, 0x03,                   //   Input (Const,Var,Abs,No Wrap,Linear,Preferred State,No Null Position)

          0x05, 0x0f,                   //   Usage Page (Physical Input Device)
          0x09, 0x21,                   //   Usage (Set Effect Report)
          0xa1, 0x02,                   //   Collection (Logical)
          0x09, 0x97,                   //     Usage (DC Enable Actuators)
          0x15, 0x00,                   //     Logical Minimum (0)
          0x25, 0x01,                   //     Logical Maximum (1)
          0x75, 0x04,                   //     Report Size (4)
          0x95, 0x01,                   //     Report Count (1)
          0x91, 0x02,                   //     Output (Data,Var,Abs,No Wrap,Linear,Preferred State,No Null Position,Non-volatile)
          0x15, 0x00,                   //     Logical Minimum (0)
          0x25, 0x00,                   //     Logical Maximum (0)
          0x75, 0x04,                   //     Report Size (4)
          0x95, 0x01,                   //     Report Count (1)
          0x91, 0x03,                   //     Output (Const,Var,Abs,No Wrap,Linear,Preferred State,No Null Position,Non-volatile)
          0x09, 0x70,                   //     Usage (Magnitude)
          0x15, 0x00,                   //     Logical Minimum (0)
          0x25, 0x64,                   //     Logical Maximum (100)
          0x75, 0x08,                   //     Report Size (8)
          0x95, 0x04,                   //     Report Count (4)
          0x91, 0x02,                   //     Output (Data,Var,Abs,No Wrap,Linear,Preferred State,No Null Position,Non-volatile)
          0x09, 0x50,                   //     Usage (Duration)
          0x66, 0x01, 0x10,             //     Unit (System: SI Linear, Time: Seconds)
          0x55, 0x0e,                   //     Unit Exponent (-2)
          0x15, 0x00,                   //     Logical Minimum (0)
          0x26, 0xff, 0x00,             //     Logical Maximum (255)
          0x75, 0x08,                   //     Report Size (8)
          0x95, 0x01,                   //     Report Count (1)
          0x91, 0x02,                   //     Output (Data,Var,Abs,No Wrap,Linear,Preferred State,No Null Position,Non-volatile)
          0x09, 0xa7,                   //     Usage (Start Delay)
          0x15, 0x00,                   //     Logical Minimum (0)
          0x26, 0xff, 0x00,             //     Logical Maximum (255)
          0x75, 0x08,                   //     Report Size (8)
          0x95, 0x01,                   //     Report Count (1)
          0x91, 0x02,                   //     Output (Data,Var,Abs,No Wrap,Linear,Preferred State,No Null Position,Non-volatile)
          0x65, 0x00,                   //     Unit (None)
          0x55, 0x00,                   //     Unit Exponent (0)
          0x09, 0x7c,                   //     Usage (Loop Count)
          0x15, 0x00,                   //     Logical Minimum (0)
          0x26, 0xff, 0x00,             //     Logical Maximum (255)
          0x75, 0x08,                   //     Report Size (8)
          0x95, 0x01,                   //     Report Count (1)
          0x91, 0x02,                   //     Output (Data,Var,Abs,No Wrap,Linear,Preferred State,No Null Position,Non-volatile)
          0xc0,                         //   End Collection

          0xc0,                         // End Collection
        ],
    );

    /** The size of an input report, in bytes. */
    static readonly REPORT_SIZE = 16;

    /**
     * Writes a gamepad report and reports whether a digital control changed.
     *
     * @param state The gamepad state to serialize.
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when the d-pad or a digital button changed.
     */
    static writeInputReport(
        state: Readonly<HidGamepadState>,
        report: Uint8Array,
        prevReport: Uint8Array,
    ): boolean {
        if (report.byteLength < HidGamepad.REPORT_SIZE) {
            throw new RangeError("Gamepad report buffer is too small");
        }
        if (prevReport.byteLength < HidGamepad.REPORT_SIZE) {
            throw new RangeError("Previous gamepad report buffer is too small");
        }

        this.#signedFloatToShort(state.axes.x, report, 0);
        this.#signedFloatToShort(state.axes.y, report, 2);
        this.#signedFloatToShort(state.axes.z, report, 4);
        this.#signedFloatToShort(state.axes.rz, report, 6);

        this.#unsignedFloatToShort(state.triggers.brake, report, 8);
        this.#unsignedFloatToShort(state.triggers.accelerator, report, 10);

        report[12] = this.#hatStateToDegrees(state.dpad);
        report[13] =
            (state.buttons.a ? 1 << 0 : 0) |
            (state.buttons.b ? 1 << 1 : 0) |
            (state.buttons.x ? 1 << 3 : 0) |
            (state.buttons.y ? 1 << 4 : 0) |
            (state.buttons.leftBumper ? 1 << 6 : 0) |
            (state.buttons.rightBumper ? 1 << 7 : 0);
        report[14] =
            (state.buttons.start ? 1 << 3 : 0) |
            (state.buttons.home ? 1 << 4 : 0) |
            (state.buttons.leftStick ? 1 << 5 : 0) |
            (state.buttons.rightStick ? 1 << 6 : 0);
        report[15] = state.buttons.select ? 1 << 0 : 0;

        return (
            !!prevReport &&
            (report[12] !== prevReport[12] ||
                report[13] !== prevReport[13] ||
                report[14] !== prevReport[14] ||
                report[15] !== prevReport[15])
        );
    }

    /**
     * Creates a new buffer containing a gamepad report.
     *
     * @param state The gamepad state to serialize.
     * @returns The serialized report.
     */
    static serializeInputReport(
        state: Readonly<HidGamepadState>,
    ): Uint8Array<ArrayBuffer> {
        const report = new Uint8Array(HidGamepad.REPORT_SIZE);
        HidGamepad.writeInputReport(
            state,
            report,
            HidGamepad.#emptyPreviousReport,
        );
        return report;
    }

    static readonly #emptyPreviousReport = new Uint8Array(
        HidGamepad.REPORT_SIZE,
    );

    #state: HidGamepadState = {
        axes: { x: 0, y: 0, z: 0, rz: 0 },
        triggers: { brake: 0, accelerator: 0 },
        dpad: { x: 0, y: 0 },
        buttons: {
            a: false,
            b: false,
            x: false,
            y: false,
            leftBumper: false,
            rightBumper: false,
            start: false,
            home: false,
            leftStick: false,
            rightStick: false,
            select: false,
        },
    };

    /** Updates one analog axis. */
    setAxis(axis: HidGamepadAxis, value: number) {
        this.#state.axes[axis] = value;
    }

    /** Updates one analog trigger. */
    setTrigger(trigger: HidGamepadTrigger, value: number) {
        this.#state.triggers[trigger] = value;
    }

    /**
     * Sets the d-pad axes. Each axis is `-1`, `0`, or `1`, so opposite
     * directions cannot be active simultaneously.
     */
    setDpad(x: -1 | 0 | 1, y: -1 | 0 | 1) {
        this.#state.dpad.x = x;
        this.#state.dpad.y = y;
    }

    /** Updates one digital button. */
    setButton(button: HidGamepadButton, pressed: boolean) {
        this.#state.buttons[button] = pressed;
    }

    /** Resets all axes, triggers, d-pad directions, and buttons. */
    reset() {
        this.#state.axes.x = 0;
        this.#state.axes.y = 0;
        this.#state.axes.z = 0;
        this.#state.axes.rz = 0;
        this.#state.triggers.brake = 0;
        this.#state.triggers.accelerator = 0;
        this.setDpad(0, 0);
        this.#state.buttons.a = false;
        this.#state.buttons.b = false;
        this.#state.buttons.x = false;
        this.#state.buttons.y = false;
        this.#state.buttons.leftBumper = false;
        this.#state.buttons.rightBumper = false;
        this.#state.buttons.start = false;
        this.#state.buttons.home = false;
        this.#state.buttons.leftStick = false;
        this.#state.buttons.rightStick = false;
        this.#state.buttons.select = false;
    }

    /**
     * Writes the current gamepad state into a buffer.
     *
     * @param report The destination buffer.
     * @param prevReport The previous report used to classify update priority.
     * @returns `true` when the d-pad or a digital button changed.
     */
    writeInputReport(report: Uint8Array, prevReport: Uint8Array): boolean {
        return HidGamepad.writeInputReport(this.#state, report, prevReport);
    }

    /** Creates a new buffer containing the current gamepad report. */
    serializeInputReport(): Uint8Array<ArrayBuffer> {
        return HidGamepad.serializeInputReport(this.#state);
    }

    static #signedFloatToShort(
        value: number,
        array: Uint8Array,
        offset: number,
    ) {
        const short = value === 1 ? 0xffff : ((value + 1) * 0x7fff) | 0;
        array[offset] = short & 0xff;
        array[offset + 1] = (short >> 8) & 0xff;
    }

    static #unsignedFloatToShort(
        value: number,
        array: Uint8Array,
        offset: number,
    ) {
        const short = (value * 0xffff) | 0;
        array[offset] = short & 0xff;
        array[offset + 1] = (short >> 8) & 0xff;
    }

    static #hatStateToDegrees({ x, y }: HidGamepadState["dpad"]) {
        if (y < 0) {
            if (x < 0) {
                return 0x08;
            } else if (x > 0) {
                return 0x02;
            }
            return 0x01;
        }

        if (y > 0) {
            if (x < 0) {
                return 0x06;
            } else if (x > 0) {
                return 0x04;
            }
            return 0x05;
        }

        if (x < 0) {
            return 0x07;
        } else if (x > 0) {
            return 0x03;
        }
        return 0x00;
    }
}
