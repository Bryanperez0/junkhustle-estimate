// Photo handling: resize/compress in the browser, then ask the estimate function.
import { CONFIG } from "./config.js";

/** Load a File into an <img> (browsers apply phone-photo rotation automatically). */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("unreadable_image"));
    };
    img.src = url;
  });
}

/** Resize so the long side is at most `longSide` px; return base64 JPEG (no data: prefix). */
async function resizeToJpeg(file, longSide, quality) {
  const img = await loadImage(file);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) throw new Error("unreadable_image");
  const scale = Math.min(1, longSide / Math.max(w, h));
  const cw = Math.round(w * scale);
  const ch = Math.round(h * scale);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // flatten transparent PNGs
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(img, 0, 0, cw, ch);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

/** Resize all photos. Photos that can't be read are skipped. */
export async function prepareImages(files, cfg = CONFIG.photos) {
  const out = [];
  for (const f of files.slice(0, cfg.max)) {
    try {
      out.push(await resizeToJpeg(f, cfg.longSide, cfg.jpegQuality));
    } catch {
      /* skip unreadable photo */
    }
  }
  return out;
}

/** Call the Netlify function. Always resolves; { ok:false, reason } on any failure. */
export async function requestAiEstimate(images, timeoutMs = CONFIG.photos.timeoutMs) {
  if (!images.length) return { ok: false, reason: "no_images" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch("/.netlify/functions/estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ images }),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) return { ok: false, reason: (data && data.error) || `http_${res.status}` };
    return data;
  } catch (e) {
    return { ok: false, reason: e && e.name === "AbortError" ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
