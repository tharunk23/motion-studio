import type {
  CinemaConfig,
  MonoKitConfig,
  NewsConfig,
  NewsReportConfig,
  PosterConfig,
  PrismConfig,
  ScarletConfig,
} from "../types/scene";
import { computeCinemaTimeline } from "./cinemaDefaults";
import { computeMonoKitTimeline } from "./monoKitDefaults";
import { computeNewsReportTimeline } from "./newsReportDefaults";
import { computePrismTimeline } from "./prismDefaults";
import { computeScarletTimeline } from "./scarletDefaults";

export interface PhaseWindow {
  total: number;
  inEnd: number;
  holdEnd: number;
  loop: boolean;
}

/**
 * Smart In / Hold / Out time remapper for all premium templates.
 * - Default length (within 20ms): returns exact localSec.
 * - Shortened (segDur < total): proportionally compresses In, Hold, and Out so nothing clips.
 * - Extended (segDur > total): preserves crisp In and Out speeds, stretching Hold to fill extra seconds.
 * Lossless: never mutates the user's configured animation slider values.
 */
export function remapPremiumTime(
  localSec: number,
  segDur: number,
  win: PhaseWindow
): number {
  const dur = Math.max(0.05, segDur);
  const tot = Math.max(0.1, win.total);
  const raw = win.loop
    ? ((localSec % dur) + dur) % dur
    : Math.max(0, Math.min(dur, localSec));

  if (Math.abs(dur - tot) <= 0.02) return raw;
  if (dur < tot) return raw * (tot / dur);

  const safeIn = Math.max(0.05, Math.min(tot * 0.85, win.inEnd));
  const clampedHoldEnd = Math.max(safeIn, Math.min(tot, win.holdEnd));
  const exitDur = Math.max(0, tot - clampedHoldEnd);
  const newHoldEnd = Math.max(safeIn, dur - exitDur);

  if (raw <= safeIn) return raw;
  if (exitDur > 0.01 && raw >= newHoldEnd) {
    return clampedHoldEnd + (raw - newHoldEnd);
  }
  const origHoldLen = Math.max(0.01, clampedHoldEnd - safeIn);
  const newHoldLen = Math.max(0.01, newHoldEnd - safeIn);
  return safeIn + ((raw - safeIn) / newHoldLen) * origHoldLen;
}

export function getPosterPhaseWindow(cfg: PosterConfig): PhaseWindow {
  const anim = cfg.animation;
  const total = Math.max(0.5, anim.totalDuration || 6);
  const s2Start = anim.stage1FadeDur + (anim.stage2Delay || 0);
  const inEnd = Math.min(
    total * 0.85,
    s2Start + Math.max((anim.rectSlideDur || 0) + (anim.rectStagger || 0) * 2, anim.textFadeDur || 0)
  );
  const exitLen = anim.exitReverse ? Math.min(total * 0.35, Math.max(0.4, anim.rectSlideDur)) : 0;
  return { total, inEnd, holdEnd: total - exitLen, loop: Boolean(anim.loop) };
}

export function getNewsPhaseWindow(cfg: NewsConfig): PhaseWindow {
  const anim = cfg.animation;
  const total = Math.max(0.5, anim.totalDuration || 6);
  const fadeD = Math.max(0.01, anim.fadeDur);
  const slideD = Math.max(0.01, anim.slideDur);
  const gap = anim.stageDelay ?? 0.2;
  const stag = anim.stagger ?? 0.14;
  const s2Start = slideD * 0.55 + gap;
  const s2HeadStart = s2Start + stag;
  const s3Start = s2HeadStart + gap + slideD * 0.4;
  const inEnd = Math.min(total * 0.85, s3Start + fadeD);
  const exitLen = anim.exitReverse ? Math.min(total * 0.32, Math.max(0.35, anim.slideDur)) : 0;
  return { total, inEnd, holdEnd: total - exitLen, loop: Boolean(anim.loop) };
}

export function getCinemaPhaseWindow(cfg: CinemaConfig): PhaseWindow {
  const tl = computeCinemaTimeline(cfg.animation);
  return {
    total: tl.total,
    inEnd: tl.holdStart,
    holdEnd: cfg.animation.exitOn ? tl.exitStart : tl.total,
    loop: Boolean(cfg.animation.loop),
  };
}

export function getScarletPhaseWindow(cfg: ScarletConfig): PhaseWindow {
  const tl = computeScarletTimeline(cfg);
  return {
    total: tl.total,
    inEnd: tl.holdStart,
    holdEnd: tl.exitStart,
    loop: Boolean(cfg.animation.loop),
  };
}

export function getPrismPhaseWindow(cfg: PrismConfig): PhaseWindow {
  const tl = computePrismTimeline(cfg);
  return {
    total: tl.total,
    inEnd: tl.holdStart,
    holdEnd: tl.exitStart,
    loop: Boolean(cfg.animation.loop),
  };
}

export function getNewsReportPhaseWindow(cfg: NewsReportConfig): PhaseWindow {
  const tl = computeNewsReportTimeline(cfg);
  return {
    total: tl.total,
    inEnd: tl.inEnd,
    holdEnd: tl.exitStart,
    loop: Boolean(cfg.animation.loop),
  };
}

export function getMonoKitPhaseWindow(cfg: MonoKitConfig): PhaseWindow {
  const tl = computeMonoKitTimeline(cfg);
  return {
    total: tl.total,
    inEnd: tl.holdStart,
    holdEnd: cfg.timing.exit.on ? tl.exitStart : tl.total,
    loop: Boolean(cfg.timing.loop),
  };
}

export function remapPosterTime(localSec: number, segDur: number, cfg: PosterConfig): number {
  return remapPremiumTime(localSec, segDur, getPosterPhaseWindow(cfg));
}
export function remapNewsTime(localSec: number, segDur: number, cfg: NewsConfig): number {
  return remapPremiumTime(localSec, segDur, getNewsPhaseWindow(cfg));
}
export function remapCinemaTime(localSec: number, segDur: number, cfg: CinemaConfig): number {
  return remapPremiumTime(localSec, segDur, getCinemaPhaseWindow(cfg));
}
export function remapScarletTime(localSec: number, segDur: number, cfg: ScarletConfig): number {
  return remapPremiumTime(localSec, segDur, getScarletPhaseWindow(cfg));
}
export function remapPrismTime(localSec: number, segDur: number, cfg: PrismConfig): number {
  return remapPremiumTime(localSec, segDur, getPrismPhaseWindow(cfg));
}
export function remapNewsReportTime(localSec: number, segDur: number, cfg: NewsReportConfig): number {
  return remapPremiumTime(localSec, segDur, getNewsReportPhaseWindow(cfg));
}
export function remapMonoKitTime(localSec: number, segDur: number, cfg: MonoKitConfig): number {
  return remapPremiumTime(localSec, segDur, getMonoKitPhaseWindow(cfg));
}

export function getScaledPhasePercents(segDur: number, win: PhaseWindow): {
  inPct: number;
  holdPct: number;
  exitPct: number;
  isAdapted: boolean;
} {
  const dur = Math.max(0.05, segDur);
  const tot = Math.max(0.1, win.total);
  const isAdapted = Math.abs(dur - tot) > 0.05;
  const safeIn = Math.max(0.05, Math.min(tot * 0.85, win.inEnd));
  const clampedHoldEnd = Math.max(safeIn, Math.min(tot, win.holdEnd));
  const exitDur = Math.max(0, tot - clampedHoldEnd);

  if (dur < tot) {
    const scale = dur / tot;
    const inSec = safeIn * scale;
    const exSec = exitDur * scale;
    const holdSec = Math.max(0, dur - inSec - exSec);
    return { inPct: (inSec / dur) * 100, holdPct: (holdSec / dur) * 100, exitPct: (exSec / dur) * 100, isAdapted };
  }
  const holdSec = Math.max(0, dur - safeIn - exitDur);
  return { inPct: (safeIn / dur) * 100, holdPct: (holdSec / dur) * 100, exitPct: (exitDur / dur) * 100, isAdapted };
}
