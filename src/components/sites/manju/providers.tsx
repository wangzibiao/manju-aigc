"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

import { trackEvent } from "@/lib/analytics";
import { ThemeRuntime } from "./theme-runtime";
import {
  ApiError,
  billingCosts,
  errorMessage,
  getToken,
  login as apiLogin,
  logout as apiLogout,
  memberPackages,
  profile,
  redeem as apiRedeem,
  register as apiRegister,
  setToken,
  siteConfig,
  type AuthResult,
  type Costs,
  type MemberPackage,
  type SiteConfig,
  type User,
} from "@/lib/api";

const FALLBACK_CONFIG: SiteConfig = {
  brand_name: "屾哥漫剧带货",
  logo_text: "",
  logo_url: "",
  browser_title: "屾哥AIGC漫剧带货+超级ip智能体",
  favicon_url: "",
  brand_subtitle: "屾哥AIGC漫剧带货",
  footer_name: "屾哥AIGC漫剧带货",
  home_hero_title: "AI短剧带货 开创不同的带货模式",
  home_hero_subtitle:
    "一款AI短剧带货平台，集内容解析、提示词生成、视频生成、电商图设计和素材整理于一体",
  home_hero_features: "内容解析,图片提示词,视频提示词,音频转文案,文案改写,电商脚本,视频生成,图片生成,电商图设计,灵感库",
  home_search_placeholder: "粘贴音视频链接",
  home_bg_url: "",
  home_demo_video_url: "",
  customer_service_title: "在线客服",
  customer_service_desc: "充值www.shenge777.cn、技术支持请进QQ群1129226210",
  customer_service_wechat: "QQ：401890440",
  customer_service_qrcode: "",
  share_title: "AI短剧视频带货",
  share_cover_url: "",
  provider_discount_name: "多米 Grok",
  provider_discount_label: "多米 Grok 视频",
  provider_jimeng_name: "即梦",
  provider_jimeng_label: "即梦2.0 高质量",
  provider_full_video_name: "阿里视频",
  provider_full_video_label: "阿里视频生成",
  download_note: "",
  download_windows_url: "",
  download_mac_url: "",
  download_android_url: "",
  download_ios_url: "",
  agent_id: 0,
};

const FALLBACK_COSTS: Costs = {
  video_script_reverse: 20,
  script: 20,
  talking_video_reverse: 20,
  dance_action_reverse: 20,
  drama_script_reverse: 20,
  commerce_video_reverse: 20,
  image_prompt: 4,
  image_extract: 4,
  video_prompt: 8,
  video_extract: 8,
  audio_extract: 4,
  rewrite: 6,
  commerce_script: 8,
  video_generate: 60,
  image_generate: 8,
  image_swap: 10,
  item_replace: 10,
  ecom_gallery: 12,
  ecom_plan: 12,
  seeding_article: 8,
  viral_replica: 60,
  copy_generate: 10,
  vision_analyze: 10,
  asr_transcribe: 10,
  link_parse: 5,
  tts_generate: 10,
  product_analysis: 10,
  refine: 4,
  default: 1,
};

type SiteContextValue = {
  config: SiteConfig;
  packages: MemberPackage[];
  costs: Costs;
  configReady: boolean;
  configError: string;
  costOf: (scene: string, fallback?: number, resolution?: string) => number;
  reloadConfig: () => Promise<void>;
};

const SiteContext = createContext<SiteContextValue | null>(null);

type LoginMode = "login" | "register";

type AuthContextValue = {
  user: User | null;
  ready: boolean;
  loginOpen: boolean;
  loginMode: LoginMode;
  openLogin: (mode?: LoginMode) => void;
  closeLogin: () => void;
  setLoginMode: (mode: LoginMode) => void;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, nickname: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  redeem: (code: string) => Promise<{ points: number; user_points: number; user: User }>;
  requireLogin: (action?: () => void) => boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function readAgentCode(): string {
  if (typeof window === "undefined") return "";
  const scene = new URLSearchParams(window.location.search).get("scene") || "";
  if (scene) {
    window.localStorage.setItem("agent_code", scene);
    return scene;
  }
  return window.localStorage.getItem("agent_code") || "";
}

export function AppProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [config, setConfig] = useState<SiteConfig>(FALLBACK_CONFIG);
  const [packages, setPackages] = useState<MemberPackage[]>([]);
  const [costs, setCosts] = useState<Costs>(FALLBACK_COSTS);
  const [configReady, setConfigReady] = useState(false);
  const [configError, setConfigError] = useState("");

  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginMode, setLoginMode] = useState<LoginMode>("login");
  const pendingAction = useRef<(() => void) | null>(null);

  const reloadConfig = useCallback(async () => {
    const results = await Promise.allSettled([siteConfig(), memberPackages(), billingCosts()]);
    const [configResult, packagesResult, costsResult] = results;
    if (configResult.status === "fulfilled") {
      setConfig({ ...FALLBACK_CONFIG, ...configResult.value });
      setConfigError("");
    } else {
      setConfigError(errorMessage(configResult.reason));
    }
    if (packagesResult.status === "fulfilled") {
      setPackages(
        packagesResult.value.map((item) => ({
          ...item,
          name: item.name?.trim() || `${item.points} 点套餐`,
        })),
      );
    }
    if (costsResult.status === "fulfilled") {
      setCosts({ ...FALLBACK_COSTS, ...costsResult.value });
    }
    setConfigReady(true);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reloadConfig();
  }, [reloadConfig]);

  useEffect(() => {
    if (!pathname) return;
    trackEvent("page_view", { path: pathname }, { page: pathname });
  }, [pathname]);

  const refreshUser = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      return;
    }
    try {
      const data = await profile();
      setUser(data);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.code === 401)) {
        setToken(null);
        setUser(null);
      }
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await refreshUser();
      setReady(true);
    })();
  }, [refreshUser]);

  const openLogin = useCallback((mode: LoginMode = "login") => {
    setLoginMode(mode);
    setLoginOpen(true);
  }, []);

  const closeLogin = useCallback(() => {
    pendingAction.current = null;
    setLoginOpen(false);
  }, []);

  const handleAuth = useCallback((result: AuthResult) => {
    setUser(result.user);
    setLoginOpen(false);
    const action = pendingAction.current;
    pendingAction.current = null;
    if (action) action();
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      const result = await apiLogin(username, password);
      handleAuth(result);
      trackEvent("login", { username });
    },
    [handleAuth],
  );

  const register = useCallback(
    async (username: string, password: string, nickname: string) => {
      const result = await apiRegister(username, password, nickname, readAgentCode());
      handleAuth(result);
      trackEvent("register", { nickname });
    },
    [handleAuth],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    setUser(null);
  }, []);

  const redeem = useCallback(async (code: string) => {
    const result = await apiRedeem(code);
    setUser(result.user);
    return result;
  }, []);

  const requireLogin = useCallback(
    (action?: () => void) => {
      if (user) return true;
      pendingAction.current = action ?? null;
      openLogin("login");
      return false;
    },
    [openLogin, user],
  );

  const siteValue = useMemo<SiteContextValue>(
    () => ({
      config,
      packages,
      costs,
      configReady,
      configError,
      costOf: (scene: string, fallback = 0, resolution?: string) => {
        const key = (resolution ?? "").trim().toUpperCase();
        const tiered = key ? costs[`${scene}@${key}`] : undefined;
        return Math.max(0, tiered ?? costs[scene] ?? fallback);
      },
      reloadConfig,
    }),
    [config, packages, costs, configReady, configError, reloadConfig],
  );

  const authValue = useMemo<AuthContextValue>(
    () => ({
      user,
      ready,
      loginOpen,
      loginMode,
      openLogin,
      closeLogin,
      setLoginMode,
      login,
      register,
      logout,
      refreshUser,
      redeem,
      requireLogin,
    }),
    [user, ready, loginOpen, loginMode, openLogin, closeLogin, login, register, logout, refreshUser, redeem, requireLogin],
  );

  return (
    <SiteContext.Provider value={siteValue}>
      <AuthContext.Provider value={authValue}>
        <ThemeRuntime />
        {children}
      </AuthContext.Provider>
    </SiteContext.Provider>
  );
}

export function useSite(): SiteContextValue {
  const value = useContext(SiteContext);
  if (!value) throw new Error("useSite must be used within AppProviders");
  return value;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AppProviders");
  return value;
}
