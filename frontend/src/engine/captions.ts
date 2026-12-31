import type { CaptionConfig, CaptionStyleKind, Project, Segment, WordTimestamp } from "../types/scene";

export const DEFAULT_CAPTION_CONFIG: CaptionConfig = {
  enabled: false,
  style: "highlight",
  positionY: 0.84,
  fontFamily: "Montserrat",
  fontSize: 0.044,
  color: "#FFFFFF",
  highlightColor: "#C9182F",
  bgColor: "rgba(10,10,12,0.72)",
  maxWordsPerLine: 4,
};

export const CAPTION_STYLE_OPTIONS: Array<{ id: CaptionStyleKind; label: string }> = [
  { id: "poster_beat", label: "Poster Beat (Big Accent Key Word)" },
  { id: "layered_cutout", label: "Layered Cutout (Montserrat + Serif)" },
  { id: "editorial_highlight", label: "Editorial Highlight (No Box)" },
  { id: "pop_sticker", label: "Pop Sticker" },
  { id: "letter_type_on", label: "Letter Type-On (SpokenBeat)" },
  { id: "rolodex_flip", label: "Rolodex Flip" },
  { id: "retro_typer", label: "Retro Typer" },
  { id: "gold_chrome", label: "Gold Chrome Shine" },
  { id: "highlight", label: "Classic Highlight Box" },
  { id: "pill", label: "Dark Pill" },
  { id: "minimal", label: "Minimal Subtle" },
];

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "to", "of", "in", "on", "for",
  "with", "as", "by", "at", "it", "its", "this", "that", "and", "or", "but", "if",
  "so", "than", "very", "just", "from", "into", "your", "our", "you", "they", "them",
  "my", "me", "we", "us", "he", "she", "i", "am", "do", "not", "no",
]);

function cleanWord(s: string): string {
  return s.replace(/[^a-zA-Z0-9'-]/g, "").toLowerCase();
}

function clamp(v: number, lo = 0, hi = 1): number {
  return Math.max(lo, Math.min(hi, v));
}

function easeOutCubic(x: number): number {
  const k = clamp(x);
  return 1 - (1 - k) ** 3;
}

function getWordsForSegment(seg: Segment): WordTimestamp[] {
  if (seg.words && seg.words.length > 0) return seg.words;
  const tokens = seg.text.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || seg.end <= seg.start) return [];
  const step = (seg.end - seg.start) / tokens.length;
  return tokens.map((word, i) => ({
    word,
    start: seg.start + i * step,
    end: seg.start + (i + 1) * step,
  }));
}

function pickKeyWord(seg: Segment, words: WordTimestamp[]): string {
  const slotKw = seg.slots?.keyWord || seg.slots?.bgWord;
  if (slotKw && slotKw.trim()) return cleanWord(slotKw);
  const content = words.filter((w) => {
    const c = cleanWord(w.word);
    return c.length > 1 && !STOP_WORDS.has(c);
  });
  const pool = content.length ? content : words;
  if (!pool.length) return "";
  return cleanWord(pool.reduce((best, cur) => (cleanWord(cur.word).length > cleanWord(best.word).length ? cur : best)).word);
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(cand).width <= maxW || !cur) {
      cur = cand;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * 1) POSTER BEAT (from user prompt):
 *    - Reveal words ONLY when spoken (never earlier).
 *    - One plain sans-serif font. Key word BIG in accent colour ONLY; rest small.
 *    - Never tilted. Auto contrast scrim so text stays readable over busy photos.
 */
function drawPosterBeat(
  ctx: CanvasRenderingContext2D,
  seg: Segment,
  words: WordTimestamp[],
  cfg: CaptionConfig,
  globalTime: number,
  width: number,
  height: number
) {
  const spoken = words.filter((w) => w.start <= globalTime + 0.015);
  if (!spoken.length) return;

  const keyClean = pickKeyWord(seg, words);
  const bgRole = seg.slots?.bgRole || "black";
  const isSpeaker = seg.slots?.isSpeaker === "true";
  const accent = cfg.highlightColor || "#C9182F";
  const smallColor = bgRole === "paper" ? "#121216" : "#F4F1EA";
  const bigColor = bgRole === "accent" ? "#0E0E10" : accent;
  const family = cfg.fontFamily || "Montserrat";
  const safeMaxW = width * 0.78;

  const smallTokens: string[] = [];
  let bigWord = "";
  for (const w of spoken) {
    if (!bigWord && cleanWord(w.word) === keyClean) {
      bigWord = w.word.toUpperCase();
    } else {
      smallTokens.push(w.word);
    }
  }

  const smallPx = Math.max(16, Math.round(Math.min(width, height) * 0.044));
  let bigPx = Math.max(32, Math.round(Math.min(width, height) * 0.112));
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `500 ${smallPx}px "${family}", Inter, sans-serif`;
  const smallLines = smallTokens.length ? wrapLines(ctx, smallTokens.join(" "), safeMaxW).slice(0, 2) : [];

  ctx.font = `800 ${bigPx}px "${family}", Inter, sans-serif`;
  if (bigWord) {
    while (bigPx > 32 && ctx.measureText(bigWord).width > safeMaxW) {
      bigPx -= 6;
      ctx.font = `800 ${bigPx}px "${family}", Inter, sans-serif`;
    }
  }

  const lineGap = smallPx * 1.22;
  const totalH = smallLines.length * lineGap + (bigWord ? bigPx * 1.05 : 0);
  // Keep clear of IG bottom controls (~0.80) and above photo middle or below chin
  const defaultY = isSpeaker ? 0.66 : (cfg.positionY ? Math.min(0.76, cfg.positionY) : 0.13);
  let startY = Math.max(height * 0.09, Math.min(height * 0.78 - totalH, height * defaultY));
  const cx = width * 0.5;

  // Soft gradient legibility scrim behind text (never a harsh black rectangle)
  const scrimH = totalH + smallPx * 2.2;
  const grad = ctx.createLinearGradient(0, startY - smallPx * 1.1, 0, startY + totalH + smallPx * 1.1);
  if (bgRole === "paper" && !seg.layers.some((l) => l.type === "image" && l.visible)) {
    grad.addColorStop(0, "rgba(244,241,234,0)");
    grad.addColorStop(0.5, "rgba(244,241,234,0.12)");
    grad.addColorStop(1, "rgba(244,241,234,0)");
  } else {
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(0.45, "rgba(0,0,0,0.34)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, Math.max(0, startY - smallPx * 1.1), width, scrimH);

  ctx.font = `500 ${smallPx}px "${family}", Inter, sans-serif`;
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = Math.max(2, smallPx * 0.14);
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = smallColor;
  for (const ln of smallLines) {
    ctx.fillText(ln, cx, startY);
    startY += lineGap;
  }

  if (bigWord) {
    const kwWord = words.find((w) => cleanWord(w.word) === keyClean);
    const pop = kwWord ? easeOutCubic((globalTime - kwWord.start) / 0.14) : 1;
    ctx.save();
    ctx.translate(cx, startY + bigPx * 0.5);
    const s = 0.94 + 0.06 * pop;
    ctx.scale(s, s);
    ctx.font = `800 ${bigPx}px "${family}", Inter, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = bigColor;
    ctx.fillText(bigWord, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

/**
 * 2) LAYERED CUTOUT (faithful Canvas recreation of skills/reel-designer/layered.svg):
 *    Uppercase Montserrat 900 masked by an expanded stroke copy of lower italic Instrument Serif,
 *    so the real footage shows straight through the carved gap!
 */
function drawLayeredCutout(
  ctx: CanvasRenderingContext2D,
  seg: Segment,
  words: WordTimestamp[],
  cfg: CaptionConfig,
  globalTime: number,
  width: number,
  height: number
) {
  const spoken = words.filter((w) => w.start <= globalTime + 0.02);
  if (!spoken.length) return;
  const keyClean = pickKeyWord(seg, words);
  const topText = (seg.slots?.keyWord || spoken[0].word).toUpperCase().slice(0, 14);
  const lowerTokens = spoken.filter((w) => cleanWord(w.word) !== cleanWord(topText)).slice(-3);
  const lowerText = lowerTokens.map((w) => w.word).join(" ") || (words[1]?.word ?? "");

  const boxW = Math.round(width * 0.88);
  const boxH = Math.round(Math.min(width, height) * 0.36);
  const off = document.createElement("canvas");
  off.width = boxW;
  off.height = boxH;
  const octx = off.getContext("2d");
  if (!octx) return;

  let topPx = Math.round(boxH * 0.44);
  octx.font = `900 ${topPx}px "Montserrat", "Arial Black", sans-serif`;
  while (topPx > 28 && octx.measureText(topText).width > boxW * 0.94) {
    topPx -= 4;
    octx.font = `900 ${topPx}px "Montserrat", "Arial Black", sans-serif`;
  }
  const botPx = Math.round(boxH * 0.56);

  // Step A: draw top uppercase word
  octx.textAlign = "center";
  octx.textBaseline = "middle";
  octx.fillStyle = cfg.color || "#FFFFFF";
  octx.fillText(topText, boxW * 0.5, boxH * 0.37);

  // Step B: punch out expanded italic serif silhouette (footage shows through gap!)
  if (lowerText) {
    octx.save();
    octx.globalCompositeOperation = "destination-out";
    octx.font = `italic 400 ${botPx}px "Instrument Serif", "Playfair Display", Georgia, serif`;
    octx.lineJoin = "round";
    octx.lineWidth = Math.max(8, Math.round(boxW * 0.018));
    octx.strokeStyle = "#000000";
    octx.strokeText(lowerText, boxW * 0.5, boxH * 0.67);
    octx.fillStyle = "#000000";
    octx.fillText(lowerText, boxW * 0.5, boxH * 0.67);
    octx.restore();

    // Step C: draw crisp white (or accent) italic line inside carved space
    octx.font = `italic 400 ${botPx}px "Instrument Serif", "Playfair Display", Georgia, serif`;
    octx.fillStyle = keyClean && cleanWord(lowerText).includes(keyClean) ? (cfg.highlightColor || "#FFFFFF") : "#FFFFFF";
    octx.fillText(lowerText, boxW * 0.5, boxH * 0.67);
  }

  const cy = Math.min(height * 0.78, Math.max(height * 0.22, height * (cfg.positionY || 0.70)));
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.68)";
  ctx.shadowBlur = Math.max(6, Math.round(width * 0.013));
  ctx.shadowOffsetY = Math.round(width * 0.005);
  ctx.drawImage(off, (width - boxW) * 0.5, cy - boxH * 0.5);
  ctx.restore();
}

/**
 * 3) LETTER TYPE-ON (exact timing math from reel-editing-skills-main/skills/reel-animator/SpokenBeat.tsx)
 */
function drawLetterTypeOn(
  ctx: CanvasRenderingContext2D,
  words: WordTimestamp[],
  cfg: CaptionConfig,
  globalTime: number,
  width: number,
  height: number
) {
  const maxPer = Math.max(2, Math.min(6, cfg.maxWordsPerLine || 4));
  let activeIdx = words.findIndex((w) => globalTime >= w.start && globalTime <= w.end);
  if (activeIdx === -1) activeIdx = words.reduce((acc, w, i) => (globalTime >= w.start ? i : acc), 0);
  const chunkStart = Math.floor(activeIdx / maxPer) * maxPer;
  const visible = words.slice(chunkStart, chunkStart + maxPer);

  const typed = visible
    .filter((w) => w.start <= globalTime)
    .map((w) => {
      const chars = Array.from(w.word);
      const count = Math.ceil(clamp((globalTime - w.start + 1 / 30) / 0.11) * chars.length);
      return chars.slice(0, count).join("");
    })
    .join(" ");
  if (!typed) return;

  const fontSize = Math.max(18, Math.round(Math.min(width, height) * (cfg.fontSize || 0.056)));
  const family = cfg.fontFamily || "Montserrat";
  const cy = Math.min(height * 0.78, height * (cfg.positionY || 0.68));
  ctx.save();
  ctx.font = `800 ${fontSize}px "${family}", Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,0.85)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = cfg.color || "#FFFFFF";
  ctx.fillText(typed, width * 0.5, cy);
  ctx.restore();
}

/**
 * 4) GOLD CHROME (from skills/hop-effects/SKILL.md): metallic cream/amber/bronze gradient + sweeping shine
 */
function drawGoldChrome(
  ctx: CanvasRenderingContext2D,
  seg: Segment,
  words: WordTimestamp[],
  cfg: CaptionConfig,
  globalTime: number,
  width: number,
  height: number
) {
  const hero = (seg.slots?.keyWord || words[Math.min(words.length - 1, Math.floor(words.length / 2))]?.word || seg.text.split(" ")[0] || "").toUpperCase();
  if (!hero) return;
  const safeMaxW = width * 0.82;
  let fontSize = Math.round(Math.min(width, height) * 0.115);
  ctx.save();
  ctx.font = `900 ${fontSize}px "Montserrat", "Anton", sans-serif`;
  while (fontSize > 34 && ctx.measureText(hero).width > safeMaxW) {
    fontSize -= 6;
    ctx.font = `900 ${fontSize}px "Montserrat", "Anton", sans-serif`;
  }
  const cy = Math.min(height * 0.76, Math.max(height * 0.16, height * (cfg.positionY || 0.24)));
  const cx = width * 0.5;
  const wText = ctx.measureText(hero).width;

  const metal = ctx.createLinearGradient(0, cy - fontSize * 0.55, 0, cy + fontSize * 0.55);
  metal.addColorStop(0.0, "#FFF4D2");
  metal.addColorStop(0.28, "#F0B94D");
  metal.addColorStop(0.55, "#8E5A1E");
  metal.addColorStop(0.78, "#F6CA6E");
  metal.addColorStop(1.0, "#5B340E");

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = metal;
  ctx.fillText(hero, cx, cy);

  // One soft animated passing highlight sweep
  const prog = clamp((globalTime - seg.start) / Math.max(0.4, Math.min(1.3, seg.end - seg.start)));
  const sweepX = cx - wText * 0.7 + prog * wText * 1.4;
  ctx.shadowColor = "transparent";
  const shine = ctx.createLinearGradient(sweepX - fontSize * 0.6, cy - fontSize * 0.5, sweepX + fontSize * 0.6, cy + fontSize * 0.5);
  shine.addColorStop(0, "rgba(255,255,255,0)");
  shine.addColorStop(0.5, "rgba(255,250,225,0.62)");
  shine.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = shine;
  ctx.globalCompositeOperation = "source-atop";
  ctx.fillRect(cx - wText * 0.6, cy - fontSize, wText * 1.2, fontSize * 2);
  ctx.restore();
}

export function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  project: Project,
  globalTime: number,
  width: number,
  height: number
): void {
  const cfg = project.captions;
  if (!cfg || !cfg.enabled) return;

  const seg = project.segments.find((s) => globalTime >= s.start && globalTime <= s.end);
  if (!seg || !seg.text.trim()) return;

  const words = getWordsForSegment(seg);
  if (!words.length) return;

  if (cfg.style === "poster_beat") {
    drawPosterBeat(ctx, seg, words, cfg, globalTime, width, height);
    return;
  }
  if (cfg.style === "layered_cutout") {
    drawLayeredCutout(ctx, seg, words, cfg, globalTime, width, height);
    return;
  }
  if (cfg.style === "letter_type_on") {
    drawLetterTypeOn(ctx, words, cfg, globalTime, width, height);
    return;
  }
  if (cfg.style === "gold_chrome") {
    drawGoldChrome(ctx, seg, words, cfg, globalTime, width, height);
    return;
  }

  // Chunked styles: existing highlight/pill/minimal + editorial_highlight, pop_sticker, rolodex_flip, retro_typer
  const maxPer = Math.max(2, Math.min(8, cfg.maxWordsPerLine || 4));
  let activeIdx = words.findIndex((w) => globalTime >= w.start && globalTime <= w.end);
  if (activeIdx === -1) {
    activeIdx = words.reduce((acc, w, i) => (globalTime >= w.start ? i : acc), 0);
  }
  const chunkStart = Math.floor(activeIdx / maxPer) * maxPer;
  const visibleWords = words.slice(chunkStart, chunkStart + maxPer);

  const isRetro = cfg.style === "retro_typer";
  const fontSize = Math.max(16, Math.round(Math.min(width, height) * (cfg.fontSize || (cfg.style === "editorial_highlight" ? 0.064 : 0.044))));
  const family = isRetro ? "JetBrains Mono" : (cfg.fontFamily || "Montserrat");
  const weight = cfg.style === "minimal" ? 600 : isRetro ? 700 : 800;
  ctx.save();
  ctx.font = `${weight} ${fontSize}px "${family}", system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  const cy = height * Math.max(0.12, Math.min(0.80, cfg.positionY || 0.72));
  const cx = width * 0.5;

  if (cfg.style === "retro_typer") {
    const shown = visibleWords.filter((w) => w.start <= globalTime + 0.01);
    const fullStr = shown.map((w) => w.word).join(" ");
    const blink = Math.floor(globalTime * 2.5) % 2 === 0 ? "_" : "";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(0,0,0,0.62)";
    const tw = ctx.measureText(fullStr + "_").width;
    ctx.beginPath();
    ctx.roundRect(cx - tw / 2 - fontSize * 0.45, cy - fontSize * 0.72, tw + fontSize * 0.9, fontSize * 1.44, fontSize * 0.16);
    ctx.fill();
    ctx.fillStyle = cfg.highlightColor || "#FFE100";
    ctx.fillText(fullStr + blink, cx, cy);
    ctx.restore();
    return;
  }

  const upper = cfg.style === "highlight" || cfg.style === "pill" || cfg.style === "pop_sticker";
  const spaceW = ctx.measureText(" ").width * 1.15;
  const measured = visibleWords.map((w, idx) => {
    const txt = upper ? w.word.toUpperCase() : w.word;
    const isActive = globalTime >= w.start - 0.02 && globalTime <= w.end + 0.04;
    const isKey = cfg.style === "editorial_highlight" && idx % 3 === 1 && !STOP_WORDS.has(cleanWord(w.word));
    return { text: txt, w: ctx.measureText(txt).width, active: isActive, isKey, start: w.start };
  });

  const totalW = measured.reduce((sum, m) => sum + m.w, 0) + spaceW * Math.max(0, measured.length - 1);
  const padX = fontSize * 0.48;
  const padY = fontSize * 0.3;

  if (cfg.style === "rolodex_flip") {
    const firstStart = visibleWords[0]?.start ?? seg.start;
    const flip = easeOutCubic((globalTime - firstStart) / 0.18);
    ctx.translate(cx, cy);
    ctx.scale(1, Math.max(0.08, flip));
    ctx.translate(-cx, -cy);
  }

  if (cfg.style === "pill" || cfg.style === "minimal") {
    ctx.fillStyle = cfg.bgColor || "rgba(10,10,12,0.72)";
    const rx = cx - totalW / 2 - padX;
    const ry = cy - fontSize * 0.55 - padY * 0.5;
    const rw = totalW + padX * 2;
    const rh = fontSize * 1.1 + padY;
    const r = Math.min(rh / 2, fontSize * 0.38);
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, r);
    ctx.fill();
  }

  let cursorX = cx - totalW / 2;
  for (const item of measured) {
    if (cfg.style === "highlight" && item.active) {
      const boxPad = fontSize * 0.16;
      ctx.fillStyle = cfg.highlightColor || "#FFE100";
      ctx.beginPath();
      ctx.roundRect(cursorX - boxPad, cy - fontSize * 0.58, item.w + boxPad * 2, fontSize * 1.16, fontSize * 0.18);
      ctx.fill();
      ctx.fillStyle = "#111111";
      ctx.fillText(item.text, cursorX, cy + 1);
    } else if (cfg.style === "pop_sticker" && item.active) {
      const pop = easeOutCubic((globalTime - item.start) / 0.12);
      const midX = cursorX + item.w / 2;
      ctx.save();
      ctx.translate(midX, cy);
      ctx.scale(0.9 + 0.18 * pop, 0.9 + 0.18 * pop);
      ctx.rotate(-0.04);
      ctx.lineWidth = Math.max(5, fontSize * 0.22);
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineJoin = "round";
      ctx.strokeText(item.text, -item.w / 2, 1);
      ctx.fillStyle = cfg.highlightColor || "#C9182F";
      ctx.fillText(item.text, -item.w / 2, 1);
      ctx.restore();
    } else if (cfg.style === "editorial_highlight") {
      // Soft shadow, NO black box, colour ~1 word in 3 only (skills/editor/SKILL.md)
      ctx.shadowColor = "rgba(0,0,0,0.72)";
      ctx.shadowBlur = Math.max(4, fontSize * 0.18);
      ctx.shadowOffsetY = Math.max(2, fontSize * 0.05);
      ctx.fillStyle = item.active || item.isKey ? (cfg.highlightColor || "#FFE100") : (cfg.color || "#FFFFFF");
      ctx.fillText(item.text, cursorX, cy + 1);
      ctx.shadowColor = "transparent";
    } else {
      ctx.lineWidth = Math.max(2, fontSize * 0.12);
      ctx.strokeStyle = cfg.style === "highlight" || cfg.style === "pop_sticker" ? "rgba(0,0,0,0.82)" : "rgba(0,0,0,0.35)";
      ctx.lineJoin = "round";
      if (cfg.style !== "minimal") ctx.strokeText(item.text, cursorX, cy + 1);
      ctx.fillStyle = item.active && cfg.style !== "minimal" ? (cfg.highlightColor || "#FFE100") : (cfg.color || "#FFFFFF");
      ctx.fillText(item.text, cursorX, cy + 1);
    }
    cursorX += item.w + spaceW;
  }

  ctx.restore();
}
