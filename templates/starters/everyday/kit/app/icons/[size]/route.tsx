import { ImageResponse } from "next/og";
import { Mark } from "@/app/mark";

export const dynamicParams = false;
export const generateStaticParams = () => [{ size: "192" }, { size: "512" }];
/** For the home screen of an Android phone, and for installing it on a computer. */
export async function GET(_: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Number((await params).size);
  return new ImageResponse(<Mark size={size} />, { width: size, height: size });
}
