"use client";

import { createContext, useContext, useState, useEffect } from "react";

export type ThemeMode = "light" | "dark" | "system";
export type SidebarSize = "compact" | "standard" | "wide";
export type FontFamily = "Inter" | "Arial" | "Georgia" | "Roboto";
export const appearanceColors = { orange: "#F97316", teal: "#0F766E", blue: "#2563EB", purple: "#9333EA", pink: "#DB2777", yellow: "#CA8A04", red: "#DC2626" } as const;
export type AppearanceColor = keyof typeof appearanceColors;

const ThemeContext = createContext<{
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  accentColor: AppearanceColor;
  setAccentColor: (color: AppearanceColor) => void;
  sidebarSize: SidebarSize;
  setSidebarSize: (size: SidebarSize) => void;
  fontFamily: FontFamily;
  setFontFamily: (font: FontFamily) => void;
}>({ mode: "system", setMode: () => {}, accentColor: "orange", setAccentColor: () => {}, sidebarSize: "standard", setSidebarSize: () => {}, fontFamily: "Inter", setFontFamily: () => {} });

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>("system");
  const [accentColor, setAccentColor] = useState<AppearanceColor>("orange");
  const [sidebarSize, setSidebarSize] = useState<SidebarSize>("standard");
  const [fontFamily, setFontFamily] = useState<FontFamily>("Inter");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const savedMode = localStorage.getItem("hrm-theme");
    if (savedMode === "light" || savedMode === "dark" || savedMode === "system") setMode(savedMode);
    const savedAccent = localStorage.getItem("hrm-accent-color") as AppearanceColor | null;
    const savedSidebar = localStorage.getItem("hrm-sidebar-size") as SidebarSize | null;
    const savedFont = localStorage.getItem("hrm-font-family") as FontFamily | null;
    if (savedAccent && savedAccent in appearanceColors) setAccentColor(savedAccent);
    if (savedSidebar === "compact" || savedSidebar === "standard" || savedSidebar === "wide") setSidebarSize(savedSidebar);
    if (savedFont === "Inter" || savedFont === "Arial" || savedFont === "Georgia" || savedFont === "Roboto") setFontFamily(savedFont);
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    localStorage.setItem("hrm-theme", mode);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const effectiveMode = mode === "system" ? (media.matches ? "dark" : "light") : mode;
      document.documentElement.classList.remove("light", "dark", "system");
      document.documentElement.classList.add(effectiveMode);
    };
    apply();
    if (mode !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [mode, ready]);

  const setModeHandler = (newMode: ThemeMode) => {
    setMode(newMode);
  };

  useEffect(() => {
    if (!ready) return;
    const color = appearanceColors[accentColor];
    localStorage.setItem("hrm-accent-color", accentColor);
    localStorage.setItem("hrm-sidebar-size", sidebarSize);
    localStorage.setItem("hrm-font-family", fontFamily);
    document.documentElement.style.setProperty("--primary", color);
    document.documentElement.style.setProperty("--accent", color);
    document.documentElement.style.setProperty("--chart-orange", color);
    document.documentElement.style.setProperty("--sidebar-expanded-width", sidebarSize === "compact" ? "13rem" : sidebarSize === "wide" ? "19rem" : "16rem");
    const fonts: Record<FontFamily, string> = { Inter: "Inter, ui-sans-serif, system-ui, sans-serif", Arial: "Arial, sans-serif", Georgia: "Georgia, serif", Roboto: "Roboto, Arial, sans-serif" };
    document.documentElement.style.setProperty("--font-sans", fonts[fontFamily]);
  }, [accentColor, sidebarSize, fontFamily, ready]);

  return (
    <ThemeContext.Provider value={{ mode, setMode: setModeHandler, accentColor, setAccentColor, sidebarSize, setSidebarSize, fontFamily, setFontFamily }}>
      {children}
    </ThemeContext.Provider>
  );
}
