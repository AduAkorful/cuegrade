import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";
const archivo = Archivo({
  subsets: ["latin", "latin-ext"],
  axes: ["wdth"],
  display: "swap",
  variable: "--font-archivo",
});
export const metadata: Metadata = {
  title: "Cuegrade: know it’s on the recording",
  description:
    "Say who should be on your recording. Cuegrade checks your OBS setup, helps you fix it, then proves it with a real recording.",
};
export const viewport: Viewport = { themeColor: "#0c0e12", width: "device-width", initialScale: 1 };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>{children}</body>
    </html>
  );
}
