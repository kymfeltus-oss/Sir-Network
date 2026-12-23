/* How upright phones show a wide (computer webcam) stream. The streamer picks it on the camera page. */
export type PhoneView = "whole" | "fill";
export const DEFAULT_PHONE_VIEW: PhoneView = "whole";

export function isPhoneView(value: unknown): value is PhoneView {
  return value === "whole" || value === "fill";
}
