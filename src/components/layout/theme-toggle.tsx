"use client";

import { Check, ChevronDown, Monitor, Moon, Sun } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { cn } from "@/lib/utils";

export type ThemePreference = "light" | "dark" | "system";

const STORAGE_KEY = "mj_workspace_theme";

type WorkspaceThemeValue = {
  preference: ThemePreference;
  resolved: "light" | "dark";
  setPreference: (next: ThemePreference) => void;
};

const WorkspaceThemeContext = createContext<WorkspaceThemeValue | null>(null);

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
  { value: "system", label: "跟随系统", icon: Monitor },
];

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function readStoredPreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch {
    // 隐私模式下 localStorage 不可用，回退到跟随系统
  }
  return "system";
}

function resolveTheme(preference: ThemePreference): "light" | "dark" {
  if (preference === "system") return systemPrefersDark() ? "dark" : "light";
  return preference;
}

export function WorkspaceThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>("system");
  const [resolved, setResolved] = useState<"light" | "dark">("light");

  const apply = useCallback((next: ThemePreference) => {
    const value = resolveTheme(next);
    setResolved(value);
    document.documentElement.dataset.mjTheme = value;
  }, []);

  useEffect(() => {
    const stored = readStoredPreference();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 首帧从 localStorage 同步主题
    setPreferenceState(stored);
    apply(stored);
  }, [apply]);

  useEffect(() => {
    if (preference !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => apply("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [preference, apply]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      setPreferenceState(next);
      apply(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // 忽略存储失败，仅当前会话生效
      }
    },
    [apply],
  );

  return (
    <WorkspaceThemeContext.Provider value={{ preference, resolved, setPreference }}>
      {children}
    </WorkspaceThemeContext.Provider>
  );
}

export function ThemeToggle() {
  const context = useContext(WorkspaceThemeContext);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const preference = context?.preference ?? "system";
  const resolved = context?.resolved ?? "light";
  const Icon = preference === "system" ? Monitor : resolved === "dark" ? Moon : Sun;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="切换主题"
        aria-expanded={open}
        className="flex h-9 items-center gap-1 rounded-full border border-hairline px-2.5 text-ink-muted transition hover:border-brand/40 hover:text-brand-strong"
      >
        <Icon className="h-4 w-4" />
        <ChevronDown className="h-3 w-3" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-[148px] rounded-[12px] border border-hairline bg-surface p-1.5 shadow-pop"
        >
          {OPTIONS.map((option) => {
            const OptionIcon = option.icon;
            const active = preference === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  context?.setPreference(option.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-[12px] transition",
                  active ? "bg-brand-soft text-brand-strong" : "text-ink hover:bg-surface-muted",
                )}
              >
                <OptionIcon className="h-3.5 w-3.5" />
                <span className="flex-1 text-left">{option.label}</span>
                {active ? <Check className="h-3.5 w-3.5" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
