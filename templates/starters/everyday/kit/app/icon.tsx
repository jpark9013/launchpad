import { ImageResponse } from "next/og";
import { Mark } from "./mark";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";
const Icon = () => new ImageResponse(<Mark size={64} inset={0.16} />, size);
export default Icon;
