const UsedBy = {
    Tango: "tango",
    CurrentContext: "current-context",
    Unknown: "unknown",
} as const;

const Messages: Record<DeviceBusyError.UsedBy, string> = {
    [UsedBy.Tango]:
        "The device is already in use by Tango in the current execution context. Share the `Adb` instance instead.",
    [UsedBy.CurrentContext]:
        "The device is already in use by another library in the current execution context.",
    [UsedBy.Unknown]: "The device is already in use or unavailable.",
};

export class DeviceBusyError extends Error {
    static readonly UsedBy = UsedBy;

    readonly usedBy: DeviceBusyError.UsedBy;

    constructor(
        usedBy: DeviceBusyError.UsedBy = UsedBy.Unknown,
        options?: ErrorOptions,
    ) {
        super(Messages[usedBy], options);
        this.usedBy = usedBy;
    }
}

export namespace DeviceBusyError {
    export type UsedBy = (typeof UsedBy)[keyof typeof UsedBy];
}
