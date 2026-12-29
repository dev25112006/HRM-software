
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { AppShell } from "@/components/layout/AppShell";
import { LocaleProvider } from "@/components/providers/LocaleProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "People Pilot | Human Resource Management",
  description:
    "A modern HRM SaaS platform for employee management, attendance, leave, payroll and workforce administration.",
  keywords: [
    "People Pilot",
    "HRM",
    "HR software",
    "employee management",
    "attendance management",
    "HR SaaS",
  ],
  authors: [{ name: "People Pilot" }],
  creator: "People Pilot",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/brand/app-icon-christmas-192.png", sizes: "192x192", type: "image/png" },
      { url: "/brand/app-icon-christmas-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/brand/app-icon-christmas-512.png", sizes: "512x512", type: "image/png" }],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#061D3B",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body className="bg-background text-foreground">
        <LocaleProvider><ThemeProvider><AppShell>{children}</AppShell></ThemeProvider></LocaleProvider>
      </body>
    </html>
  );
}


