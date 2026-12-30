import type { MonoKitAspectKey, MonoKitConfig, MonoKitElement } from "../types/scene";

export interface MonoKitThemePreset {
  id: string;
  label: string;
  colors: MonoKitConfig["colors"];
}

export const MONO_KIT_THEME_PRESETS: MonoKitThemePreset[] = [
  {
    id: "editorial_light",
    label: "Editorial Light",
    colors: {
      bg: "#F2F2F0",
      grid: "#C8C8C6",
      text: "#1A1A1A",
      ribbon: "#C4C4C2",
      iconTint: "#B5B5B5",
      accent: "#3A3A38",
    },
  },
  {
    id: "dark_slate",
    label: "Dark Slate",
    colors: {
      bg: "#14161A",
      grid: "#39414E",
      text: "#F2F4F8",
      ribbon: "#2A303C",
      iconTint: "#8D99AE",
      accent: "#94A3B8",
    },
  },
  {
    id: "warm_sand",
    label: "Warm Sand",
    colors: {
      bg: "#EFE9DF",
      grid: "#C6B9A6",
      text: "#2A2118",
      ribbon: "#D4C6B4",
      iconTint: "#A6947E",
      accent: "#6B5642",
    },
  },
  {
    id: "warm_orange",
    label: "Warm Orange",
    colors: {
      bg: "#0B0906",
      grid: "#FF9A3C",
      text: "#FF9A3C",
      ribbon: "#FF9A3C",
      iconTint: "#FF9A3C",
      accent: "#FF9A3C",
    },
  },
  {
    id: "scarlet_cinema",
    label: "Scarlet Cinema",
    colors: {
      bg: "#0F0708",
      grid: "#FF424E",
      text: "#FF424E",
      ribbon: "#FF424E",
      iconTint: "#FF424E",
      accent: "#FF424E",
    },
  },
  {
    id: "doom_green",
    label: "Doom Green",
    colors: {
      bg: "#080E0A",
      grid: "#45D97D",
      text: "#45D97D",
      ribbon: "#45D97D",
      iconTint: "#45D97D",
      accent: "#45D97D",
    },
  },
];

export const MONO_KIT_FONTS = [
  "Montserrat",
  "Inter",
  "Oswald",
  "Playfair Display",
  "Bebas Neue",
  "Archivo Black",
  "Anton",
  "JetBrains Mono",
];

export function detectMonoKitAspectKey(w: number, h: number): MonoKitAspectKey {
  const r = w / Math.max(1, h);
  if (r < 0.68) return "9:16";
  if (r < 0.90) return "4:5";
  if (r < 1.25) return "1:1";
  return "16:9";
}

export function getBulletLines(items?: string): string[] {
  return (items || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function applyMonoKitPreset(cfg: MonoKitConfig, key: MonoKitAspectKey): MonoKitConfig {
  const preset = cfg.presets?.[key];
  const next: MonoKitConfig = {
    ...cfg,
    aspectKey: key,
    background: {
      ...cfg.background,
      gridWidth: preset?.gridWidth ?? cfg.background.gridWidth,
      gridHeight: preset?.gridHeight ?? cfg.background.gridHeight,
    },
    elements: cfg.elements.map((el) => {
      const ov = preset?.elements?.[el.id];
      return ov ? { ...el, layout: { ...el.layout, ...ov } } : el;
    }),
  };
  return next;
}

export function collectMonoKitUrls(cfg: MonoKitConfig): string[] {
  const out: string[] = [];
  if (cfg.background.bgImgUrl) out.push(cfg.background.bgImgUrl);
  for (const el of cfg.elements) {
    if ((el.kind === "image" || el.kind === "icon") && el.image?.url) {
      out.push(el.image.url);
    }
  }
  return out;
}

export function computeMonoKitTimeline(cfg: MonoKitConfig): {
  inEnd: number;
  holdStart: number;
  holdEnd: number;
  exitStart: number;
  total: number;
} {
  let maxIn = 0.05;
  for (const el of cfg.elements) {
    if (!el.visible) continue;
    if (el.kind === "bullets" && el.bullets) {
      const n = Math.max(1, getBulletLines(el.bullets.items).length);
      const end = Math.max(0, el.anim.delay) + (n - 1) * Math.max(0, el.anim.stagger || 0) + Math.max(0.05, el.anim.dur);
      if (end > maxIn) maxIn = end;
    } else if (el.kind === "text" && el.text && (el.anim.stagger || 0) > 0 && el.text.line1 && el.text.line2) {
      const end = Math.max(0, el.anim.delay) + Math.max(0, el.anim.stagger || 0) + Math.max(0.05, el.anim.dur);
      if (end > maxIn) maxIn = end;
    } else {
      const end = Math.max(0, el.anim.delay) + Math.max(0.05, el.anim.dur);
      if (end > maxIn) maxIn = end;
    }
  }
  const exitDur = cfg.timing.exit.on ? Math.max(0.05, cfg.timing.exit.dur) : 0;
  const autoTotal = maxIn + Math.max(0.2, cfg.timing.holdDur) + exitDur;
  const total =
    cfg.timing.manualDuration && cfg.timing.manualDuration >= 1.2
      ? Math.min(15, cfg.timing.manualDuration)
      : Math.min(15, autoTotal);
  const exitStart = cfg.timing.exit.on ? Math.max(maxIn, total - exitDur) : total;
  return {
    inEnd: Number(maxIn.toFixed(2)),
    holdStart: Number(maxIn.toFixed(2)),
    holdEnd: Number(exitStart.toFixed(2)),
    exitStart: Number(exitStart.toFixed(2)),
    total: Number(total.toFixed(2)),
  };
}

export function resolveKitColor(
  colors: MonoKitConfig["colors"],
  key: keyof MonoKitConfig["colors"] | "none",
  override?: string
): string {
  if (override && override.trim()) return override.trim();
  if (key === "none") return "transparent";
  return colors[key] || colors.text;
}

export function findKitElement(cfg: MonoKitConfig, id: string): MonoKitElement | undefined {
  return cfg.elements.find((e) => e.id === id);
}
