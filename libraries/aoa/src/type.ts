import * as AoaRequestType from "./request-type-value.js";

/** Request codes used by the Android Open Accessory protocol. */
// biome-ignore lint/suspicious/noRedeclare: TypeScript declaration merging for enum-like object
type AoaRequestType = (typeof AoaRequestType)[keyof typeof AoaRequestType];

export { AoaRequestType };
