import type { Metadata } from "next";
import "./globals.css";
import localFont from "next/font/local";
import { Nunito } from "next/font/google";

const poppins = localFont({
  src: [
    { path: "./fonts/poppins-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/poppins-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/poppins-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/poppins-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-poppins",
  display: "swap",
});

const nunito = Nunito({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-nunito",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Wa Catálogo — Tu catálogo digital, listo para compartir",
  description: "Nosotros configuramos tu catálogo y cargamos tus productos. Tú recibes acceso para actualizarlo, con mantenimiento y soporte incluidos. Planes desde US$9.99/mes.",
  icons: {
    icon:    [{ url: "/favicon.svg", type: "image/svg+xml" }],
    shortcut:[{ url: "/favicon.svg", type: "image/svg+xml" }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className={`${poppins.variable} ${nunito.variable}`}>{children}</body>
    </html>
  );
}
