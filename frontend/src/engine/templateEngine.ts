import type { Layer, Palette, Segment, TemplateDef, UploadedImageAsset } from "../types/scene";

function resolveColor(val: string | undefined | null, palette: Palette): string {
  if (!val) return "transparent";
  if (val === "$ACCENT") return palette.accent;
  if (val === "$INK") return palette.ink;
  if (val === "$MUTED") return palette.muted;
  return val;
}

function splitPhrase(text: string): [string, string] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [text.trim(), ""];
  if (words.length === 2) return [words[0], words[1]];
  const mid = Math.floor(words.length / 2);
  return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
}

function pickBgWord(text: string): string {
  const stop = new Set(["the", "and", "like", "with", "that", "this", "more", "than", "for", "from"]);
  const clean = text.replace(/[^a-zA-Z0-9\s]/g, "").split(/\s+/).filter(Boolean);
  const content = clean.filter((w) => !stop.has(w.toLowerCase()) && w.length > 2);
  if (content.length === 0) return (clean[clean.length - 1] || "EDIT").toUpperCase();
  return content.reduce((a, b) => (b.length > a.length ? b : a)).toUpperCase();
}

export function instantiateTemplate(
  tpl: TemplateDef,
  segId: string,
  start: number,
  end: number,
  text: string,
  palette: Palette,
  imageAsset?: UploadedImageAsset | null,
  existingSlots?: Record<string, string>
): Segment {
  const [partA, partB] = splitPhrase(text);
  const cloned: Layer[] = JSON.parse(JSON.stringify(tpl.layers));
  const presentSlots = new Set<string>();
  const collectSlots = (layers: Layer[]) => {
    for (const l of layers) {
      if (l.type === "text" && l.slotKey) presentSlots.add(l.slotKey);
      if (l.children?.length) collectSlots(l.children);
    }
  };
  collectSlots(cloned);
  const hasLead = presentSlots.has("leadText");
  const hasAccent = presentSlots.has("accentText");

  const slots: Record<string, string> = {
    leadText: existingSlots?.leadText ?? (hasLead && !hasAccent ? text : partA),
    accentText: existingSlots?.accentText ?? (hasAccent && !hasLead ? text : (partB || pickBgWord(text))),
    bgWord: existingSlots?.bgWord ?? pickBgWord(text),
    fullText: existingSlots?.fullText ?? text,
    microCopy: existingSlots?.microCopy ?? "",
    kicker: existingSlots?.kicker ?? "",
  };

  const idMap: Record<string, string> = {};
  for (const l of cloned) {
    idMap[l.id] = `${segId}_${l.id}`;
  }

  const remap = (layer: Layer): Layer => {
    layer.id = idMap[layer.id] || `${segId}_${layer.id}`;
    if (layer.type === "text" && layer.text) {
      if (layer.slotKey === "microCopy" || layer.slotKey === "kicker") {
        if (slots[layer.slotKey]) {
          layer.text.content = slots[layer.slotKey];
        } else {
          layer.visible = false;
        }
      } else if (layer.slotKey && slots[layer.slotKey]) {
        layer.text.content = slots[layer.slotKey];
      }
      layer.text.color = resolveColor(layer.text.color, palette);
      layer.text.underlineColor = resolveColor(layer.text.underlineColor, palette);
      if (layer.text.backgroundColor) {
        layer.text.backgroundColor = resolveColor(layer.text.backgroundColor, palette);
      }
    }
    if (layer.type === "shape" && layer.shape) {
      layer.shape.fill = resolveColor(layer.shape.fill, palette);
      layer.shape.stroke = resolveColor(layer.shape.stroke, palette);
    }
    if (layer.type === "image" && layer.image) {
      if (imageAsset) {
        const chosen = imageAsset.useCutout && imageAsset.cutoutUrl ? imageAsset.cutoutUrl : imageAsset.url;
        layer.image.url = chosen;
        layer.image.assetId = imageAsset.assetId;
        layer.visible = true;
      } else if (!layer.image.url) {
        layer.visible = false;
      }
    }
    if (layer.type === "arrow" && layer.arrow) {
      if (idMap[layer.arrow.fromLayerId]) layer.arrow.fromLayerId = idMap[layer.arrow.fromLayerId];
      if (idMap[layer.arrow.toLayerId]) layer.arrow.toLayerId = idMap[layer.arrow.toLayerId];
      layer.arrow.color = resolveColor(layer.arrow.color, palette);
    }
    if (layer.children?.length) layer.children = layer.children.map(remap);
    return layer;
  };

  return {
    id: segId,
    templateId: tpl.id,
    templateName: tpl.name,
    start,
    end,
    text,
    slots,
    layers: cloned.map(remap),
    posterConfig: tpl.posterConfig ? JSON.parse(JSON.stringify(tpl.posterConfig)) : null,
    newsConfig: tpl.newsConfig ? JSON.parse(JSON.stringify(tpl.newsConfig)) : null,
    cinemaConfig: tpl.cinemaConfig ? JSON.parse(JSON.stringify(tpl.cinemaConfig)) : null,
    scarletConfig: tpl.scarletConfig ? JSON.parse(JSON.stringify(tpl.scarletConfig)) : null,
    prismConfig: tpl.prismConfig ? JSON.parse(JSON.stringify(tpl.prismConfig)) : null,
    newsReportConfig: tpl.newsReportConfig ? JSON.parse(JSON.stringify(tpl.newsReportConfig)) : null,
    monoKitConfig: tpl.monoKitConfig ? JSON.parse(JSON.stringify(tpl.monoKitConfig)) : null,
  };
}

export function buildLocalDraftSegments(
  transcriptText: string,
  templates: TemplateDef[],
  palette: Palette,
  images: UploadedImageAsset[]
): { segments: Segment[]; duration: number } {
  const sentences = transcriptText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks = sentences.length
    ? sentences
    : [
      "Editing is like storytelling.",
      "Every cut is a decision.",
      "Every frame tells a story.",
      "Editing is more than a skill.",
      "It's a feeling.",
      "edit by Studio Cut",
    ];

  let cursor = 0;
  const segments: Segment[] = chunks.map((text, idx) => {
    const wc = text.split(/\s+/).length;
    const dur = Number(Math.max(1.8, Math.min(3.4, wc * 0.44 + 0.65)).toFixed(2));
    const start = Number(cursor.toFixed(2));
    const end = Number((cursor + dur).toFixed(2));
    cursor += dur;
    const tpl = idx === chunks.length - 1 && chunks.length >= 4
      ? templates.find((t) => t.id === "minimal_signature") || templates[idx % templates.length]
      : templates[idx % templates.length];

    const img = images.find((im) => {
      if (im.useAt !== null && im.useAt >= start - 0.6 && im.useAt <= end + 0.3) return true;
      const tokens = im.name.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
      return tokens.some((tok) => text.toLowerCase().includes(tok));
    });
    return instantiateTemplate(tpl, `seg_${String(idx + 1).padStart(2, "0")}`, start, end, text, palette, img);
  });

  return { segments, duration: Number(cursor.toFixed(2)) };
}
