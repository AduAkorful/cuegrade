import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";
import { DEMO, SITE } from "@/demo";
const archivo = Archivo({
  subsets: ["latin", "latin-ext"],
  axes: ["wdth"],
  display: "swap",
  variable: "--font-archivo",
});
const title = "Cuegrade: know it’s on the recording",
  description =
    "Say who should be on your recording. Cuegrade checks your OBS setup, helps you fix it, then proves it with a real recording.";
// The card's picture comes from app/opengraph-image.jpg and app/twitter-image.jpg.
const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;
export const metadata: Metadata = {
  metadataBase: new URL(DEMO ? SITE : site ? `https://${site}` : "http://127.0.0.1:4310"),
  title,
  description,
  openGraph: { title, description, siteName: "Cuegrade", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};
export const viewport: Viewport = { themeColor: "#0c0e12", width: "device-width", initialScale: 1 };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>{children}</body>
    </html>
  );
}
