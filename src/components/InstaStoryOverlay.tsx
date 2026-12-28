import React, { useRef, useState } from 'react';
import {
  Download,
  ImagePlus,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  Type,
  X,
} from 'lucide-react';

type StoryTemplate = 'FULL' | 'SPLIT' | 'TRIPLE' | 'POLAROID' | 'QUAD' | 'FRAME';

interface BgTheme {
  id: string;
  label: string;
  from: string;
  to: string;
  lightText: boolean;
}

const TEMPLATES: { id: StoryTemplate; label: string; slots: number }[] = [
  { id: 'FULL', label: 'Full', slots: 1 },
  { id: 'SPLIT', label: 'Split 2', slots: 2 },
  { id: 'TRIPLE', label: 'Triple 3', slots: 3 },
  { id: 'POLAROID', label: 'Polaroid', slots: 1 },
  { id: 'QUAD', label: 'Grid 2×2', slots: 4 },
  { id: 'FRAME', label: 'Editorial', slots: 1 },
];

const BG_THEMES: BgTheme[] = [
  { id: 'obsidian', label: 'Obsidian', from: '#050507', to: '#181B26', lightText: true },
  { id: 'vermilion', label: 'Vermilion', from: '#FF4D2A', to: '#5F0F1B', lightText: true },
  { id: 'aurora', label: 'Aurora', from: '#0F172A', to: '#0D9488', lightText: true },
  { id: 'sunset', label: 'Sunset', from: '#F97316', to: '#6D28D9', lightText: true },
  { id: 'emerald', label: 'Emerald', from: '#065F46', to: '#022C22', lightText: true },
  { id: 'pearl', label: 'Pearl', from: '#F8FAFC', to: '#E2E8F0', lightText: false },
];

const SAMPLE_PHOTOS: { id: string; src: string; name: string }[] = [
  { id: 'sample-hero', src: '/src/assets/images/ryft_hero_banner_1798455941305.jpg', name: 'Hero' },
  { id: 'sample-engine', src: '/src/assets/images/ryft_engine_visual_1798455942206.jpg', name: 'Engine' },
  { id: 'sample-logo', src: '/src/assets/images/ryft_logo_mark_1798455940894.jpg', name: 'Mark' },
];

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function getSlotRects(tpl: StoryTemplate, w: number, h: number): Rect[] {
  const gap = (22 / 1080) * w;
  const pad = (42 / 1080) * w;
  switch (tpl) {
    case 'FULL':
      return [{ x: 0, y: 0, w, h }];
    case 'SPLIT': {
      const halfH = (h - pad * 2 - gap) / 2;
      return [
        { x: pad, y: pad, w: w - pad * 2, h: halfH },
        { x: pad, y: pad + halfH + gap, w: w - pad * 2, h: halfH },
      ];
    }
    case 'TRIPLE': {
      const topH = (h - pad * 2 - gap) * 0.54;
      const botTop = pad + topH + gap;
      const botH = h - pad - botTop;
      const halfW = (w - pad * 2 - gap) / 2;
      return [
        { x: pad, y: pad, w: w - pad * 2, h: topH },
        { x: pad, y: botTop, w: halfW, h: botH },
        { x: pad + halfW + gap, y: botTop, w: halfW, h: botH },
      ];
    }
    case 'POLAROID': {
      const pw = w * 0.78;
      const ph = h * 0.54;
      return [{ x: (w - pw) / 2, y: (h - ph) / 2 - (70 / 1920) * h, w: pw, h: ph }];
    }
    case 'QUAD': {
      const cw = (w - pad * 2 - gap) / 2;
      const ch = (h - pad * 2 - gap) / 2;
      return [
        { x: pad, y: pad, w: cw, h: ch },
        { x: pad + cw + gap, y: pad, w: cw, h: ch },
        { x: pad, y: pad + ch + gap, w: cw, h: ch },
        { x: pad + cw + gap, y: pad + ch + gap, w: cw, h: ch },
      ];
    }
    case 'FRAME': {
      const ix = (86 / 1080) * w;
      const iy = (170 / 1920) * h;
      return [{ x: ix, y: iy, w: w - ix * 2, h: h - iy * 2 }];
    }
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

interface InstaStoryOverlayProps {
  accentColor: string;
  onClose: () => void;
}

export function InstaStoryOverlay({ accentColor, onClose }: InstaStoryOverlayProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [template, setTemplate] = useState<StoryTemplate>('TRIPLE');
  const [bgIndex, setBgIndex] = useState(0);
  const [coverMode, setCoverMode] = useState(true);
  const [caption, setCaption] = useState('');
  const [showCaptionInput, setShowCaptionInput] = useState(false);
  const [photos, setPhotos] = useState<{ id: string; src: string; name: string }[]>(SAMPLE_PHOTOS);
  const [slots, setSlots] = useState<Record<number, string>>({
    0: SAMPLE_PHOTOS[0].src,
    1: SAMPLE_PHOTOS[1].src,
    2: SAMPLE_PHOTOS[2].src,
  });
  const [selectedPhotoSrc, setSelectedPhotoSrc] = useState<string | null>(null);
  const [hoverSlot, setHoverSlot] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const theme = BG_THEMES[bgIndex];
  const slotRects = getSlotRects(template, 100, (100 * 16) / 9);
  const pctH = (100 * 16) / 9;

  const flashStatus = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((prev) => (prev === msg ? null : prev)), 2400);
  };

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: { id: string; src: string; name: string }[] = [];
    Array.from(files).forEach((file, idx) => {
      if (!file.type.startsWith('image/')) return;
      const url = URL.createObjectURL(file);
      added.push({
        id: `user-${Date.now()}-${idx}`,
        src: url,
        name: file.name,
      });
    });
    if (added.length === 0) return;
    setPhotos((prev) => [...added, ...prev]);
    setSlots((prev) => {
      const next = { ...prev };
      const needed = TEMPLATES.find((t) => t.id === template)?.slots ?? 1;
      let cursor = 0;
      for (let i = 0; i < needed; i++) {
        if (!next[i] && cursor < added.length) {
          next[i] = added[cursor].src;
          cursor++;
        }
      }
      return next;
    });
    flashStatus(`${added.length} photo${added.length > 1 ? 's' : ''} added — drag onto story!`);
  };

  const handleAssignPhoto = (slotIdx: number, src: string) => {
    setSlots((prev) => ({ ...prev, [slotIdx]: src }));
    setSelectedPhotoSrc(null);
  };

  const handleSlotClick = (slotIdx: number) => {
    if (selectedPhotoSrc) {
      handleAssignPhoto(slotIdx, selectedPhotoSrc);
    } else if (slots[slotIdx]) {
      setSlots((prev) => {
        const next = { ...prev };
        delete next[slotIdx];
        return next;
      });
      flashStatus('Slot cleared · drag or tap a photo');
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleExportHd = async () => {
    const activeEntries = Object.entries(slots).filter(
      ([idx, src]) => Number(idx) < slotRects.length && Boolean(src)
    );
    if (activeEntries.length === 0) {
      flashStatus('Add or drag at least one photo first');
      return;
    }
    setExporting(true);
    try {
      const outW = 1080;
      const outH = 1920;
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      // Background gradient
      const grad = ctx.createLinearGradient(0, 0, outW, outH);
      grad.addColorStop(0, theme.from);
      grad.addColorStop(1, theme.to);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, outW, outH);

      const rects = getSlotRects(template, outW, outH);
      const drawPhoto = (img: HTMLImageElement, r: Rect, radius: number) => {
        ctx.save();
        drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, radius);
        ctx.clip();
        if (!coverMode) {
          ctx.fillStyle = '#111319';
          ctx.fillRect(r.x, r.y, r.w, r.h);
        }
        const scale = coverMode
          ? Math.max(r.w / img.width, r.h / img.height)
          : Math.min(r.w / img.width, r.h / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
        ctx.restore();
      };

      if (template === 'POLAROID' && rects[0]) {
        const r = rects[0];
        ctx.save();
        ctx.translate(outW / 2, outH / 2);
        ctx.rotate((-2.2 * Math.PI) / 180);
        ctx.translate(-outW / 2, -outH / 2);

        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 42;
        ctx.shadowOffsetY = 18;
        ctx.fillStyle = '#FFFFFF';
        drawRoundedRectPath(ctx, r.x - 44, r.y - 44, r.w + 88, r.h + 214, 28);
        ctx.fill();
        ctx.shadowColor = 'transparent';

        if (slots[0]) {
          const img = await loadImage(slots[0]);
          drawPhoto(img, r, 12);
        }
        if (caption.trim()) {
          ctx.fillStyle = '#18181B';
          ctx.font = '700 52px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(caption.trim(), r.x + r.w / 2, r.y + r.h + 88);
        }
        ctx.restore();
      } else {
        const radius = template === 'FULL' ? 0 : 42;
        for (let i = 0; i < rects.length; i++) {
          const r = rects[i];
          if (slots[i]) {
            const img = await loadImage(slots[i]);
            drawPhoto(img, r, radius);
          } else {
            ctx.fillStyle = theme.lightText ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)';
            drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, radius);
            ctx.fill();
          }
        }
        if (caption.trim()) {
          const text = caption.trim();
          ctx.font = '700 58px system-ui, -apple-system, sans-serif';
          const tw = ctx.measureText(text).width;
          const px = 52;
          const bh = 104;
          const bx = outW / 2 - tw / 2 - px;
          const by = outH - 220;
          ctx.fillStyle = theme.lightText ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.85)';
          drawRoundedRectPath(ctx, bx, by, tw + px * 2, bh, 40);
          ctx.fill();
          ctx.fillStyle = theme.lightText ? '#FFFFFF' : '#0F172A';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, outW / 2, by + bh / 2);
        }
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `Ryft_InstaStory_1080x1920_${Date.now()}.jpg`;
      a.click();
      flashStatus('Downloaded 1080×1920 HD story!');
    } catch {
      flashStatus('Export failed — try another image');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#050507] text-zinc-100">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => handleFilesSelected(e.target.files)}
      />

      {/* Header */}
      <div className="flex shrink-0 items-center justify-between px-3 pb-2 pt-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close InstaStory"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-zinc-100 hover:bg-white/[0.14]"
          >
            <X className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <h3 className="truncate font-display text-[15px] font-bold leading-tight text-white">
              InstaStory
            </h3>
            <p className="truncate text-[10px] text-zinc-400">
              Saves full 1080×1920 HD
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={exporting}
          onClick={handleExportHd}
          style={{ backgroundColor: accentColor }}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[11px] font-bold text-white shadow-lg transition-transform active:scale-95 disabled:opacity-60"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{exporting ? 'Saving…' : 'Save HD'}</span>
        </button>
      </div>

      {/* Compact 9:16 Story Card Stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 py-1.5">
        <div
          className="relative h-full max-h-[340px] aspect-[9/16] overflow-hidden rounded-[18px] border border-white/20 shadow-2xl shadow-black/70"
          style={{
            background: `linear-gradient(135deg, ${theme.from}, ${theme.to})`,
          }}
        >
          {template === 'POLAROID' && slotRects[0] ? (
            <div
              className="absolute bg-white shadow-2xl"
              style={{
                left: `${slotRects[0].x - 4}%`,
                top: `${((slotRects[0].y - 4) / pctH) * 100}%`,
                width: `${slotRects[0].w + 8}%`,
                height: `${((slotRects[0].h + 20) / pctH) * 100}%`,
                borderRadius: 6,
                transform: 'rotate(-2.2deg)',
                padding: '6px 6px 26px',
              }}
            >
              <button
                type="button"
                onClick={() => handleSlotClick(0)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverSlot(0);
                }}
                onDragLeave={() => setHoverSlot(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setHoverSlot(null);
                  const src = e.dataTransfer.getData('text/plain');
                  if (src) handleAssignPhoto(0, src);
                }}
                className={`relative h-full w-full overflow-hidden rounded-sm ${
                  hoverSlot === 0 ? 'ring-2 ring-[#FF4D2A]' : ''
                }`}
              >
                {slots[0] ? (
                  <img
                    src={slots[0]}
                    alt="Story slot 1"
                    className={`h-full w-full ${coverMode ? 'object-cover' : 'object-contain bg-zinc-900'}`}
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center bg-zinc-100 text-zinc-500">
                    <Plus className="h-4 w-4" />
                    <span className="text-[9px] font-semibold">Drop photo</span>
                  </div>
                )}
              </button>
              {caption.trim() && (
                <p className="mt-1 truncate text-center font-display text-[10px] font-bold text-zinc-900">
                  {caption.trim()}
                </p>
              )}
            </div>
          ) : (
            slotRects.map((r, idx) => {
              const src = slots[idx];
              const isHover = hoverSlot === idx;
              return (
                <button
                  key={`${template}-${idx}`}
                  type="button"
                  onClick={() => handleSlotClick(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setHoverSlot(idx);
                  }}
                  onDragLeave={() => setHoverSlot(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setHoverSlot(null);
                    const dropped = e.dataTransfer.getData('text/plain');
                    if (dropped) handleAssignPhoto(idx, dropped);
                  }}
                  style={{
                    left: `${r.x}%`,
                    top: `${(r.y / pctH) * 100}%`,
                    width: `${r.w}%`,
                    height: `${(r.h / pctH) * 100}%`,
                    borderRadius: template === 'FULL' ? 0 : 10,
                    borderColor: isHover ? '#FF4D2A' : undefined,
                  }}
                  className={`absolute overflow-hidden transition-all ${
                    src
                      ? 'border border-white/15'
                      : 'border border-dashed border-white/35 bg-white/10'
                  } ${isHover ? 'ring-2 ring-[#FF4D2A]' : ''}`}
                >
                  {src ? (
                    <img
                      src={src}
                      alt={`Story slot ${idx + 1}`}
                      className={`h-full w-full ${coverMode ? 'object-cover' : 'object-contain bg-zinc-950/90'}`}
                    />
                  ) : (
                    <div
                      className={`flex h-full w-full flex-col items-center justify-center gap-0.5 ${
                        theme.lightText ? 'text-white/80' : 'text-zinc-800/80'
                      }`}
                    >
                      <Plus className="h-4 w-4" />
                      <span className="text-[8.5px] font-semibold">Drop</span>
                    </div>
                  )}
                </button>
              );
            })
          )}

          {template !== 'POLAROID' && caption.trim() && (
            <div
              className={`pointer-events-none absolute bottom-3 left-1/2 max-w-[86%] -translate-x-1/2 truncate rounded-lg px-2.5 py-1 text-[10.5px] font-bold backdrop-blur-md ${
                theme.lightText ? 'bg-black/55 text-white' : 'bg-white/85 text-zinc-900'
              }`}
            >
              {caption.trim()}
            </div>
          )}
        </div>

        {statusMsg && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/15 bg-black/80 px-3 py-1 text-[10px] font-semibold text-white backdrop-blur-md">
            {statusMsg}
          </div>
        )}
      </div>

      {/* Templates + Background Swatches + Tools */}
      <div className="shrink-0 space-y-2 px-3 pb-2 pt-1">
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {TEMPLATES.map((tpl) => {
            const active = template === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setTemplate(tpl.id)}
                style={active ? { backgroundColor: accentColor } : undefined}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-bold transition-colors ${
                  active
                    ? 'border-transparent text-white'
                    : 'border-white/12 bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]'
                }`}
              >
                {tpl.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {BG_THEMES.map((bg, idx) => (
              <button
                key={bg.id}
                type="button"
                aria-label={bg.label}
                onClick={() => setBgIndex(idx)}
                style={{ background: `linear-gradient(135deg, ${bg.from}, ${bg.to})` }}
                className={`h-5 w-5 rounded-full border transition-transform active:scale-90 ${
                  idx === bgIndex ? 'scale-110 border-[#FF4D2A] ring-2 ring-[#FF4D2A]/50' : 'border-white/25'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCoverMode((c) => !c)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/12 bg-white/[0.06] px-2 text-[10px] font-semibold text-zinc-200 hover:bg-white/[0.12]"
            >
              {coverMode ? <Maximize2 className="h-3 w-3" /> : <Minimize2 className="h-3 w-3" />}
              <span>{coverMode ? 'Cover' : 'Fit'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCaptionInput((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/12 bg-white/[0.06] px-2 text-[10px] font-semibold text-zinc-200 hover:bg-white/[0.12]"
            >
              <Type className="h-3 w-3" />
              <span>Text</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSlots({});
                setCaption('');
                setSelectedPhotoSrc(null);
              }}
              aria-label="Clear story"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/12 bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>
        </div>

        {showCaptionInput && (
          <input
            type="text"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Write a story caption…"
            className="h-8 w-full rounded-xl border border-white/15 bg-white/[0.07] px-3 text-[11.5px] text-white outline-none placeholder:text-zinc-500 focus:border-[#FF4D2A]"
          />
        )}
      </div>

      {/* Bottom All Photos Tray (Drag & Drop + Tap) */}
      <div className="shrink-0 rounded-t-[20px] border-t border-white/12 bg-[#0E1016] px-3 pb-3.5 pt-2.5">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-bold text-white">
            All Photos ({photos.length})
          </span>
          <span className="text-[9.5px] text-zinc-400">
            Drag onto story or tap
          </span>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-13 w-13 shrink-0 flex-col items-center justify-center rounded-xl border border-[#FF4D2A]/70 bg-[#FF4D2A]/15 text-[#FF6B4D] transition-transform active:scale-95"
          >
            <ImagePlus className="h-4 w-4" />
            <span className="mt-0.5 text-[9px] font-bold">Add</span>
          </button>
          {photos.map((photo) => {
            const isSelected = selectedPhotoSrc === photo.src;
            return (
              <button
                key={photo.id}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', photo.src);
                  setSelectedPhotoSrc(photo.src);
                }}
                onClick={() => {
                  const next = isSelected ? null : photo.src;
                  setSelectedPhotoSrc(next);
                  if (next) flashStatus('Tap any story slot to place photo');
                }}
                className={`relative h-13 w-13 shrink-0 overflow-hidden rounded-xl border transition-transform active:scale-95 ${
                  isSelected
                    ? 'border-[#FF4D2A] ring-2 ring-[#FF4D2A]/60'
                    : 'border-white/15'
                }`}
              >
                <img
                  src={photo.src}
                  alt={photo.name}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
