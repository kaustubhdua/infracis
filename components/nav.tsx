"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Shield, Scale, Waypoints, Bookmark, ExternalLink, MapPin, Sprout, Sun, Moon, BookOpenText } from "lucide-react";
import PreferencesPanel from "@/components/preferences-panel";
import { usePreferences } from "@/lib/use-preferences";
import type { UiTheme } from "@/lib/preferences";

export type AppTab = "spatial" | "analyze" | "compare" | "methodology";

interface NavProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  onOpenSaved: () => void;
}

const THEME_OPTIONS: Array<{ id: UiTheme; label: string; Icon: typeof Sun }> = [
  { id: "original", label: "Use the original Infracis theme", Icon: Sprout },
  { id: "ux4g-white", label: "Use the UX4G white theme", Icon: Sun },
  { id: "ux4g-dark", label: "Use the UX4G dark theme", Icon: Moon }
];

export default function Nav({ activeTab, setActiveTab, onOpenSaved }: NavProps) {
  const { prefs, ready, update } = usePreferences();

  // The inline script in the layout sets the theme before paint; keep it in sync afterwards.
  useEffect(() => {
    if (ready) document.documentElement.dataset.theme = prefs.uiTheme;
  }, [prefs.uiTheme, ready]);

  const tabButton = (tab: NavProps["activeTab"], label: string, Icon: typeof MapPin) => (
    <button
      type="button"
      onClick={() => setActiveTab(tab)}
      aria-pressed={activeTab === tab}
      className={`ix-chip-btn min-h-9 !px-2.5 !text-xs sm:min-h-8 ${activeTab === tab ? "ix-chip-btn--active" : ""}`}
    >
      <Icon size={14} aria-hidden="true" /> {label}
    </button>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-[color:var(--ix-line)] bg-[color:var(--ix-surface)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 sm:h-12 sm:flex-nowrap sm:py-0">
        <Link href="/" className="flex shrink-0 items-center gap-2" aria-label="Infracis home">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-[color:var(--ix-brand)] text-[color:var(--ix-surface)]"><Shield size={15} strokeWidth={2} aria-hidden="true" /></span>
          <span className="text-base font-extrabold tracking-[-0.04em] text-[color:var(--ix-ink)]">infracis</span>
        </Link>
        <nav aria-label="Main navigation" className="order-last flex w-full items-center gap-0.5 overflow-x-auto [scrollbar-width:none] sm:order-none sm:w-auto">
          {tabButton("spatial", "Simulate", Waypoints)}
          {tabButton("analyze", "Investigate", MapPin)}
          {tabButton("compare", "Compare", Scale)}
          {tabButton("methodology", "Methodology", BookOpenText)}
          <Link href="/privacy" className="ix-chip-btn min-h-9 shrink-0 !px-2.5 !text-xs sm:min-h-8 lg:!hidden">Data &amp; privacy</Link>
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Link href="/privacy" className="ix-chip-btn min-h-8 !px-2 !text-xs max-lg:!hidden">Data &amp; privacy</Link>
          <button type="button" onClick={onOpenSaved} className="ix-chip-btn min-h-8 !px-2 !text-xs" aria-label="Saved reports">
            <Bookmark size={14} aria-hidden="true" /> <span className="hidden sm:inline">Saved</span>
          </button>
          <PreferencesPanel />
          <div className="flex items-center gap-0.5 rounded-xl border border-[color:var(--ix-line)] p-0.5" role="group" aria-label="Theme">
            {THEME_OPTIONS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => update({ uiTheme: id })}
                aria-label={label}
                aria-pressed={prefs.uiTheme === id}
                className={`ix-chip-btn !p-1.5 ${prefs.uiTheme === id ? "ix-chip-btn--active" : ""}`}
              >
                <Icon size={13} aria-hidden="true" />
              </button>
            ))}
          </div>
          <a
            href="https://github.com/kaustubhdua/infracis"
            target="_blank"
            rel="noreferrer"
            aria-label="Open Infracis GitHub repository"
            className="ix-chip-btn !p-2 max-md:!hidden"
          >
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
      </div>
    </header>
  );
}
