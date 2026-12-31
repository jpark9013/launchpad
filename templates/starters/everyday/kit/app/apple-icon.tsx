import { ImageResponse } from "next/og";
import { Mark } from "./mark";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";
const Icon = () => new ImageResponse(<Mark size={180} />, size);
export default Icon;
