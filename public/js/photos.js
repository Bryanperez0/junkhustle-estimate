// Photo and video handling: resize/compress in the browser, then ask the estimate function.
// Videos never leave the phone. We grab a few still frames and send those instead.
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
  return drawToJpeg(img, img.naturalWidth, img.naturalHeight, longSide, quality);
}

/** Draw a source (image or video) onto a canvas at most `longSide` px; return base64 JPEG. */
function drawToJpeg(source, w, h, longSide, quality) {
  if (!w || !h) throw new Error("unreadable");
  const scale = Math.min(1, longSide / Math.max(w, h));
  const cw = Math.round(w * scale);
  const ch = Math.round(h * scale);
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(source, 0, 0, cw, ch);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

export const isVideo = (file) => (file.type || "").startsWith("video/") || /\.(mp4|mov|m4v|webm|3gp)$/i.test(file.name || "");

/** Wait for one event on an element, or reject on error / timeout. */
function once(el, event, ms) {
  return new Promise((resolve, reject) => {
    const done = (fn, arg) => {
      clearTimeout(t);
      el.removeEventListener(event, ok);
      el.removeEventListener("error", bad);
      fn(arg);
    };
    const ok = () => done(resolve);
    const bad = () => done(reject, new Error("unreadable_video"));
    const t = setTimeout(() => done(reject, new Error("video_timeout")), ms);
    el.addEventListener(event, ok);
    el.addEventListener("error", bad);
  });
}

/** Grab `count` evenly spaced frames from a video file as base64 JPEGs. */
export async function extractVideoFrames(file, count, longSide, quality) {
  const url = URL.createObjectURL(file);
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.setAttribute("playsinline", "");
  v.setAttribute("muted", "");
  v.preload = "auto";
  // Some phones only decode video that is on the page; keep it invisible.
  v.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.appendChild(v);
  try {
    const meta = once(v, "loadedmetadata", 15000);
    v.src = url;
    await meta;
    // iPhones don't decode frames until playback starts once.
    try {
      await v.play();
      v.pause();
    } catch {
      /* autoplay blocked; seeking usually still works */
    }
    const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const times = d ? Array.from({ length: count }, (_, k) => ((k + 0.5) * d) / count) : [0];
    const frames = [];
    for (const t of times) {
      const seeked = once(v, "seeked", 8000);
      v.currentTime = Math.min(t, Math.max(0, d - 0.05));
      await seeked;
      frames.push(drawToJpeg(v, v.videoWidth, v.videoHeight, longSide, quality));
    }
    return frames;
  } finally {
    v.removeAttribute("src");
    v.load();
    v.remove();
    URL.revokeObjectURL(url);
  }
}

/**
 * Prepare everything for the AI. Returns { images, videoFrames }.
 * Files that can't be read are skipped.
 */
export async function prepareMedia(files, cfg = CONFIG.photos) {
  const images = [];
  const videoFrames = [];
  for (const f of files.slice(0, cfg.max)) {
    try {
      if (isVideo(f)) {
        if (videoFrames.length) continue; // one video at a time
        videoFrames.push(...(await extractVideoFrames(f, cfg.videoFrames, cfg.videoLongSide, cfg.jpegQuality)));
      } else {
        images.push(await resizeToJpeg(f, cfg.longSide, cfg.jpegQuality));
      }
    } catch {
      /* skip unreadable file */
    }
  }
  return { images, videoFrames };
}

/** Call the Netlify function. Always resolves; { ok:false, reason } on any failure. */
export async function requestAiEstimate({ images = [], videoFrames = [] }, timeoutMs = CONFIG.photos.timeoutMs) {
  if (!images.length && !videoFrames.length) return { ok: false, reason: "no_images" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch("/.netlify/functions/estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ images, videoFrames }),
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
