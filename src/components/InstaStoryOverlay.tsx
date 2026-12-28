import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FlipHorizontal2,
  ImagePlus,
  LayoutGrid,
  Palette,
  RotateCw,
  Shapes,
  Trash2,
  Type,
  X,
} from 'lucide-react';

type LayerShape = 'normal' | 'rounded' | 'circle' | 'polaroid';
type TextStyleMode = 'pill-dark' | 'pill-light' | 'clean' | 'vermilion';

interface BgTheme {
  id: string;
  label: string;
  from: string;
  to: string;
  lightText: boolean;
}

interface StoryLayer {
  id: string;
  kind: 'photo' | 'text';
  src?: string;
  aspect?: number; // naturalWidth / naturalHeight
  text?: string;
  textStyle?: TextStyleMode;
  cx: number; // 0..1 normalized center X
  cy: number; // 0..1 normalized center Y
  widthFrac: number; // base width relative to canvas width
  scale: number;
  rotation: number; // degrees
  flipX: boolean;
  shape: LayerShape;
}

interface PhotoAsset {
  id: string;
  src: string;
  name: string;
  aspect: number;
}

const BG_THEMES: BgTheme[] = [
  { id: 'obsidian', label: 'Obsidian', from: '#050507', to: '#181B26', lightText: true },
  { id: 'vermilion', label: 'Vermilion', from: '#FF4D2A', to: '#5F0F1B', lightText: true },
  { id: 'aurora', label: 'Aurora', from: '#0F172A', to: '#0D9488', lightText: true },
  { id: 'sunset', label: 'Sunset', from: '#F97316', to: '#6D28D9', lightText: true },
  { id: 'emerald', label: 'Emerald', from: '#065F46', to: '#022C22', lightText: true },
  { id: 'midnight', label: 'Midnight', from: '#1E1B4B', to: '#09090B', lightText: true },
  { id: 'rose', label: 'Blush', from: '#FB7185', to: '#4C0519', lightText: true },
  { id: 'pearl', label: 'Pearl', from: '#F8FAFC', to: '#CBD5E1', lightText: false },
];

const SHAPE_CYCLE: LayerShape[] = ['normal', 'rounded', 'circle', 'polaroid'];
const SHAPE_LABEL: Record<LayerShape, string> = {
  normal: 'Sharp',
  rounded: 'Round',
  circle: 'Circle',
  polaroid: 'Polaroid',
};

const TEXT_STYLES: TextStyleMode[] = ['pill-dark', 'pill-light', 'clean', 'vermilion'];

const SAMPLE_ASSETS: PhotoAsset[] = [
  {
    id: 'sample-hero',
    src: '/src/assets/images/ryft_hero_banner_1798455941305.jpg',
    name: 'Hero',
    aspect: 16 / 9,
  },
  {
    id: 'sample-engine',
    src: '/src/assets/images/ryft_engine_visual_1798455942206.jpg',
    name: 'Engine',
    aspect: 16 / 9,
  },
  {
    id: 'sample-logo',
    src: '/src/assets/images/ryft_logo_mark_1798455940894.jpg',
    name: 'Mark',
    aspect: 1,
  },
];

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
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

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function getLayerDisplaySize(layer: StoryLayer, canvasW: number, canvasH: number) {
  if (layer.kind === 'text') {
    const w = Math.max(90, layer.widthFrac * canvasW);
    return { w, h: Math.max(32, canvasH * 0.085) };
  }
  const aspect = layer.shape === 'circle' ? 1 : layer.aspect || 1;
  const w = layer.widthFrac * canvasW;
  const h = w / aspect;
  return { w, h };
}

interface InstaStoryOverlayProps {
  accentColor: string;
  onClose: () => void;
}

export function InstaStoryOverlay({ accentColor, onClose }: InstaStoryOverlayProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [bgIndex, setBgIndex] = useState(0);
  const [drawer, setDrawer] = useState<'photos' | 'bg' | 'layouts'>('photos');
  const [photos, setPhotos] = useState<PhotoAsset[]>(SAMPLE_ASSETS);
  const [layers, setLayers] = useState<StoryLayer[]>([
    {
      id: 'init-1',
      kind: 'photo',
      src: SAMPLE_ASSETS[0].src,
      aspect: SAMPLE_ASSETS[0].aspect,
      cx: 0.48,
      cy: 0.34,
      widthFrac: 0.78,
      scale: 1,
      rotation: -4,
      flipX: false,
      shape: 'polaroid',
    },
    {
      id: 'init-2',
      kind: 'photo',
      src: SAMPLE_ASSETS[1].src,
      aspect: SAMPLE_ASSETS[1].aspect,
      cx: 0.54,
      cy: 0.67,
      widthFrac: 0.72,
      scale: 1,
      rotation: 5,
      flipX: false,
      shape: 'rounded',
    },
  ]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [snapX, setSnapX] = useState(false);
  const [snapY, setSnapY] = useState(false);
  const [isDraggingLayer, setIsDraggingLayer] = useState(false);
  const [overTrash, setOverTrash] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [stageSize, setStageSize] = useState({ w: 230, h: 409 });

  const dragRef = useRef<{
    mode: 'move' | 'transform';
    layerId: string;
    startX: number;
    startY: number;
    origCx: number;
    origCy: number;
    origScale: number;
    origRot: number;
    centerPxX: number;
    centerPxY: number;
    startDist: number;
    startAngle: number;
  } | null>(null);

  const theme = BG_THEMES[bgIndex];
  const selectedLayer = layers.find((l) => l.id === selectedId) || null;

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const flash = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((prev) => (prev === msg ? null : prev)), 2200);
  };

  const addPhotoLayer = (asset: PhotoAsset, cx = 0.5, cy = 0.48) => {
    const jitterRot = (Math.random() - 0.5) * 10;
    const newLayer: StoryLayer = {
      id: uid('img'),
      kind: 'photo',
      src: asset.src,
      aspect: asset.aspect || 1,
      cx: Math.min(0.88, Math.max(0.12, cx)),
      cy: Math.min(0.88, Math.max(0.12, cy)),
      widthFrac: asset.aspect > 1.2 ? 0.72 : 0.56,
      scale: 1,
      rotation: Math.round(jitterRot * 10) / 10,
      flipX: false,
      shape: 'rounded',
    };
    setLayers((prev) => [...prev, newLayer]);
    setSelectedId(newLayer.id);
    flash('Drag, resize & rotate freely');
  };

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (list.length === 0) return;

    list.forEach((file, idx) => {
      const src = URL.createObjectURL(file);
      const probe = new Image();
      probe.onload = () => {
        const aspect = probe.naturalWidth > 0 && probe.naturalHeight > 0
          ? probe.naturalWidth / probe.naturalHeight
          : 1;
        const asset: PhotoAsset = {
          id: uid('asset'),
          src,
          name: file.name,
          aspect,
        };
        setPhotos((prev) => [asset, ...prev]);
        // Automatically drop first few onto canvas nicely staggered so user immediately sees them
        if (idx < 3) {
          const offset = (idx - 1) * 0.08;
          addPhotoLayer(asset, 0.5 + offset, 0.45 + offset * 1.1);
        }
      };
      probe.src = src;
    });
    setDrawer('photos');
    flash(`${list.length} photo${list.length > 1 ? 's' : ''} added!`);
  };

  const addTextSticker = () => {
    const id = uid('txt');
    const newLayer: StoryLayer = {
      id,
      kind: 'text',
      text: 'Your vibe ✨',
      textStyle: 'pill-dark',
      cx: 0.5,
      cy: 0.5,
      widthFrac: 0.62,
      scale: 1,
      rotation: 0,
      flipX: false,
      shape: 'normal',
    };
    setLayers((prev) => [...prev, newLayer]);
    setSelectedId(id);
    setEditingTextId(id);
    setTextDraft(newLayer.text || '');
  };

  const updateLayer = (id: string, patch: Partial<StoryLayer>) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const moveZ = (id: string, dir: 'front' | 'back') => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === id);
      if (idx < 0) return prev;
      const item = prev[idx];
      const rest = prev.filter((l) => l.id !== id);
      return dir === 'front' ? [...rest, item] : [item, ...rest];
    });
  };

  const duplicateLayer = (id: string) => {
    const found = layers.find((l) => l.id === id);
    if (!found) return;
    const copy: StoryLayer = {
      ...found,
      id: uid(found.kind === 'photo' ? 'img' : 'txt'),
      cx: Math.min(0.9, found.cx + 0.06),
      cy: Math.min(0.9, found.cy + 0.05),
      rotation: found.rotation + 4,
    };
    setLayers((prev) => [...prev, copy]);
    setSelectedId(copy.id);
  };

  const deleteLayer = (id: string) => {
    setLayers((prev) => prev.filter((l) => l.id !== id));
    if (selectedId === id) setSelectedId(null);
    if (editingTextId === id) setEditingTextId(null);
  };

  const applyPresetLayout = (mode: 'scatter' | 'split' | 'triple' | 'quad' | 'polaroid') => {
    const existingPhotos = layers.filter((l) => l.kind === 'photo');
    const sourcePool: PhotoAsset[] =
      existingPhotos.length > 0
        ? existingPhotos.map((l) => ({
            id: l.id,
            src: l.src || '',
            name: 'Photo',
            aspect: l.aspect || 1,
          }))
        : photos;
    if (sourcePool.length === 0) {
      flash('Add photos first!');
      return;
    }

    const texts = layers.filter((l) => l.kind === 'text');
    const pick = (i: number) => sourcePool[i % sourcePool.length];
    let next: StoryLayer[] = [];

    if (mode === 'split') {
      next = [
        { id: uid('img'), kind: 'photo', src: pick(0).src, aspect: pick(0).aspect, cx: 0.5, cy: 0.27, widthFrac: 0.88, scale: 1, rotation: 0, flipX: false, shape: 'rounded' },
        { id: uid('img'), kind: 'photo', src: pick(1).src, aspect: pick(1).aspect, cx: 0.5, cy: 0.72, widthFrac: 0.88, scale: 1, rotation: 0, flipX: false, shape: 'rounded' },
      ];
    } else if (mode === 'triple') {
      next = [
        { id: uid('img'), kind: 'photo', src: pick(0).src, aspect: pick(0).aspect, cx: 0.5, cy: 0.28, widthFrac: 0.88, scale: 1, rotation: -1.5, flipX: false, shape: 'rounded' },
        { id: uid('img'), kind: 'photo', src: pick(1).src, aspect: pick(1).aspect, cx: 0.28, cy: 0.68, widthFrac: 0.44, scale: 1, rotation: -3, flipX: false, shape: 'polaroid' },
        { id: uid('img'), kind: 'photo', src: pick(2).src, aspect: pick(2).aspect, cx: 0.72, cy: 0.70, widthFrac: 0.44, scale: 1, rotation: 3.5, flipX: false, shape: 'polaroid' },
      ];
    } else if (mode === 'quad') {
      const coords = [
        [0.27, 0.3],
        [0.73, 0.3],
        [0.27, 0.68],
        [0.73, 0.68],
      ];
      next = coords.map(([cx, cy], i) => ({
        id: uid('img'),
        kind: 'photo',
        src: pick(i).src,
        aspect: pick(i).aspect,
        cx,
        cy,
        widthFrac: 0.44,
        scale: 1,
        rotation: i % 2 === 0 ? -2 : 2,
        flipX: false,
        shape: 'rounded',
      }));
    } else if (mode === 'polaroid') {
      const count = Math.min(3, sourcePool.length);
      next = Array.from({ length: count }).map((_, i) => ({
        id: uid('img'),
        kind: 'photo',
        src: pick(i).src,
        aspect: pick(i).aspect,
        cx: 0.5 + (i - (count - 1) / 2) * 0.08,
        cy: 0.32 + i * 0.16,
        widthFrac: 0.74,
        scale: 1,
        rotation: i % 2 === 0 ? -5 : 5,
        flipX: false,
        shape: 'polaroid',
      }));
    } else {
      const count = Math.min(Math.max(4, existingPhotos.length), sourcePool.length);
      next = Array.from({ length: count }).map((_, i) => ({
        id: uid('img'),
        kind: 'photo',
        src: pick(i).src,
        aspect: pick(i).aspect,
        cx: 0.28 + ((i * 37) % 46) / 100,
        cy: 0.22 + ((i * 29) % 58) / 100,
        widthFrac: 0.56,
        scale: 1,
        rotation: ((i * 19) % 28) - 14,
        flipX: false,
        shape: i % 3 === 0 ? 'polaroid' : i % 3 === 1 ? 'rounded' : 'circle',
      }));
    }

    setLayers([...next, ...texts]);
    setSelectedId(null);
    flash('All photos stay movable & rotatable!');
  };

  // Pointer drag / resize / rotate handlers
  const handleLayerPointerDown = (
    e: React.PointerEvent,
    layer: StoryLayer,
    mode: 'move' | 'transform'
  ) => {
    e.stopPropagation();
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (!stageRect) return;
    setSelectedId(layer.id);
    if (mode === 'move') moveZ(layer.id, 'front');
    const centerPxX = stageRect.left + layer.cx * stageRect.width;
    const centerPxY = stageRect.top + layer.cy * stageRect.height;
    const dx = e.clientX - centerPxX;
    const dy = e.clientY - centerPxY;
    dragRef.current = {
      mode,
      layerId: layer.id,
      startX: e.clientX,
      startY: e.clientY,
      origCx: layer.cx,
      origCy: layer.cy,
      origScale: layer.scale,
      origRot: layer.rotation,
      centerPxX,
      centerPxY,
      startDist: Math.max(12, Math.hypot(dx, dy)),
      startAngle: Math.atan2(dy, dx),
    };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (mode === 'move') setIsDraggingLayer(true);
  };

  const handleStagePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (!d || !stageRect) return;

    if (d.mode === 'move') {
      let nextCx = d.origCx + (e.clientX - d.startX) / stageRect.width;
      let nextCy = d.origCy + (e.clientY - d.startY) / stageRect.height;
      let sx = false;
      let sy = false;
      if (Math.abs(nextCx - 0.5) < 0.032) {
        nextCx = 0.5;
        sx = true;
      }
      if (Math.abs(nextCy - 0.5) < 0.024) {
        nextCy = 0.5;
        sy = true;
      }
      setSnapX(sx);
      setSnapY(sy);
      setOverTrash(e.clientY > stageRect.bottom - 38);
      updateLayer(d.layerId, { cx: nextCx, cy: nextCy });
    } else {
      const dx = e.clientX - d.centerPxX;
      const dy = e.clientY - d.centerPxY;
      const dist = Math.max(12, Math.hypot(dx, dy));
      const angle = Math.atan2(dy, dx);
      const nextScale = Math.min(5, Math.max(0.22, d.origScale * (dist / d.startDist)));
      let nextRot = d.origRot + ((angle - d.startAngle) * 180) / Math.PI;
      // Gentle snap to 0°/90°/-90°/180°
      for (const snap of [-180, -90, 0, 90, 180]) {
        if (Math.abs(nextRot - snap) < 4) nextRot = snap;
      }
      updateLayer(d.layerId, { scale: nextScale, rotation: nextRot });
    }
  };

  const handleStagePointerUp = () => {
    const d = dragRef.current;
    if (d && d.mode === 'move' && overTrash) {
      deleteLayer(d.layerId);
      flash('Removed from story');
    }
    dragRef.current = null;
    setIsDraggingLayer(false);
    setOverTrash(false);
    setSnapX(false);
    setSnapY(false);
  };

  // Full 1080×1920 HD Canvas export
  const handleExportHd = async () => {
    if (layers.length === 0) {
      flash('Add at least one photo first');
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

      const grad = ctx.createLinearGradient(0, 0, outW, outH);
      grad.addColorStop(0, theme.from);
      grad.addColorStop(1, theme.to);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, outW, outH);

      for (const layer of layers) {
        ctx.save();
        ctx.translate(layer.cx * outW, layer.cy * outH);
        ctx.rotate((layer.rotation * Math.PI) / 180);
        ctx.scale(layer.flipX ? -layer.scale : layer.scale, layer.scale);

        if (layer.kind === 'photo' && layer.src) {
          const img = await loadImage(layer.src);
          const aspect = layer.shape === 'circle' ? 1 : img.naturalWidth / Math.max(1, img.naturalHeight);
          const w = layer.widthFrac * outW;
          const h = w / aspect;

          if (layer.shape === 'polaroid') {
            const pad = Math.max(18, w * 0.055);
            const bot = Math.max(66, w * 0.19);
            ctx.shadowColor = 'rgba(0,0,0,0.42)';
            ctx.shadowBlur = 44;
            ctx.shadowOffsetY = 18;
            ctx.fillStyle = '#FFFFFF';
            drawRoundedRectPath(ctx, -w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad + bot, 18);
            ctx.fill();
            ctx.shadowColor = 'transparent';
            ctx.save();
            drawRoundedRectPath(ctx, -w / 2, -h / 2, w, h, 8);
            ctx.clip();
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            ctx.restore();
          } else if (layer.shape === 'circle') {
            const r = w / 2;
            ctx.shadowColor = 'rgba(0,0,0,0.4)';
            ctx.shadowBlur = 36;
            ctx.shadowOffsetY = 12;
            ctx.beginPath();
            ctx.arc(0, 0, r + 10, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            ctx.fill();
            ctx.shadowColor = 'transparent';
            ctx.save();
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.clip();
            const cover = Math.max(w / img.naturalWidth, w / img.naturalHeight);
            const dw = img.naturalWidth * cover;
            const dh = img.naturalHeight * cover;
            ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
            ctx.restore();
          } else {
            const radius = layer.shape === 'rounded' ? Math.min(w, h) * 0.11 : 12;
            ctx.shadowColor = 'rgba(0,0,0,0.38)';
            ctx.shadowBlur = 34;
            ctx.shadowOffsetY = 12;
            ctx.fillStyle = '#000000';
            drawRoundedRectPath(ctx, -w / 2, -h / 2, w, h, radius);
            ctx.fill();
            ctx.shadowColor = 'transparent';
            ctx.save();
            drawRoundedRectPath(ctx, -w / 2, -h / 2, w, h, radius);
            ctx.clip();
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            ctx.restore();
          }
        } else if (layer.kind === 'text' && layer.text) {
          const text = layer.text;
          const fontSize = Math.round(outW * 0.056);
          ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
          const tw = ctx.measureText(text).width;
          const px = 42;
          const py = 24;
          const bw = tw + px * 2;
          const bh = fontSize + py * 2;
          const style = layer.textStyle || 'pill-dark';

          if (style !== 'clean') {
            ctx.fillStyle =
              style === 'pill-light'
                ? 'rgba(255,255,255,0.92)'
                : style === 'vermilion'
                ? '#FF4D2A'
                : 'rgba(10,12,18,0.78)';
            drawRoundedRectPath(ctx, -bw / 2, -bh / 2, bw, bh, 32);
            ctx.fill();
          } else {
            ctx.shadowColor = 'rgba(0,0,0,0.65)';
            ctx.shadowBlur = 22;
          }
          ctx.fillStyle = style === 'pill-light' ? '#09090B' : '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, 0, 2);
        }

        ctx.restore();
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `Ryft_InstaStory_1080x1920_${Date.now()}.jpg`;
      a.click();
      flash('Saved 1080×1920 HD story!');
    } catch {
      flash('Export failed — try another image');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-40 flex flex-col bg-[#050507] text-zinc-100 select-none"
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => handleFilesSelected(e.target.files)}
      />

      {/* Clean Minimal Top Bar (Instagram Story Style) */}
      <div className="flex shrink-0 items-center justify-between px-3 pb-1.5 pt-2.5">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close InstaStory"
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-white backdrop-blur-md hover:bg-white/[0.15]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={addTextSticker}
            title="Add text sticker"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/12 bg-white/[0.07] text-zinc-100 hover:bg-white/[0.14]"
          >
            <Type className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawer((d) => (d === 'bg' ? 'photos' : 'bg'))}
            title="Background theme"
            className={`flex h-8 w-8 items-center justify-center rounded-full border ${
              drawer === 'bg'
                ? 'border-[#FF4D2A] bg-[#FF4D2A]/20 text-[#FF6B4D]'
                : 'border-white/12 bg-white/[0.07] text-zinc-100 hover:bg-white/[0.14]'
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawer((d) => (d === 'layouts' ? 'photos' : 'layouts'))}
            title="Auto-arrange layouts"
            className={`flex h-8 w-8 items-center justify-center rounded-full border ${
              drawer === 'layouts'
                ? 'border-[#FF4D2A] bg-[#FF4D2A]/20 text-[#FF6B4D]'
                : 'border-white/12 bg-white/[0.07] text-zinc-100 hover:bg-white/[0.14]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          disabled={exporting}
          onClick={handleExportHd}
          style={{ backgroundColor: accentColor }}
          className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-bold text-white shadow-lg transition-transform active:scale-95 disabled:opacity-60"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{exporting ? 'Saving…' : 'Save HD'}</span>
        </button>
      </div>

      {/* Real Freeform 9:16 Canvas Stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 py-1">
        <div
          ref={stageRef}
          onPointerDown={() => {
            setSelectedId(null);
            setEditingTextId(null);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const raw = e.dataTransfer.getData('application/x-ryft-photo');
            if (!raw || !stageRef.current) return;
            try {
              const asset = JSON.parse(raw) as PhotoAsset;
              const rect = stageRef.current.getBoundingClientRect();
              addPhotoLayer(
                asset,
                (e.clientX - rect.left) / rect.width,
                (e.clientY - rect.top) / rect.height
              );
            } catch {
              // ignore invalid drop
            }
          }}
          onWheel={(e) => {
            if (!selectedLayer) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 1.08 : 0.92;
            updateLayer(selectedLayer.id, {
              scale: Math.min(5, Math.max(0.22, selectedLayer.scale * delta)),
            });
          }}
          className="relative h-full max-h-[430px] aspect-[9/16] overflow-hidden rounded-[22px] border border-white/20 shadow-2xl shadow-black/80 touch-none"
          style={{ background: `linear-gradient(145deg, ${theme.from}, ${theme.to})` }}
        >
          {/* Magnetic Center Snap Guides */}
          {snapX && (
            <div className="pointer-events-none absolute inset-y-0 left-1/2 z-40 w-[1.5px] -translate-x-1/2 bg-[#FF4D2A]/90 shadow-[0_0_8px_#FF4D2A]" />
          )}
          {snapY && (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 z-40 h-[1.5px] -translate-y-1/2 bg-[#FF4D2A]/90 shadow-[0_0_8px_#FF4D2A]" />
          )}

          {layers.length === 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center text-white/75"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/25 bg-white/10">
                <ImagePlus className="h-5 w-5" />
              </div>
              <span className="text-[11.5px] font-bold">Tap to add photos</span>
              <span className="text-[9.5px] text-white/55">Drag · Resize · Rotate freely</span>
            </button>
          )}

          {/* Freeform Photo & Text Layers */}
          {layers.map((layer) => {
            const isSelected = layer.id === selectedId;
            const { w, h } = getLayerDisplaySize(layer, stageSize.w, stageSize.h);
            const left = layer.cx * stageSize.w;
            const top = layer.cy * stageSize.h;
            const polaroidPad = Math.max(4, w * 0.055);
            const polaroidBot = Math.max(14, w * 0.19);

            return (
              <div
                key={layer.id}
                onPointerDown={(e) => handleLayerPointerDown(e, layer, 'move')}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (layer.kind === 'text') {
                    setEditingTextId(layer.id);
                    setTextDraft(layer.text || '');
                  } else {
                    const nextIdx = (SHAPE_CYCLE.indexOf(layer.shape) + 1) % SHAPE_CYCLE.length;
                    updateLayer(layer.id, { shape: SHAPE_CYCLE[nextIdx] });
                  }
                }}
                style={{
                  position: 'absolute',
                  left,
                  top,
                  width: layer.kind === 'photo' ? w : 'auto',
                  height: layer.kind === 'photo' ? h : 'auto',
                  transform: `translate(-50%, -50%) rotate(${layer.rotation}deg) scale(${layer.scale})`,
                  cursor: 'grab',
                  zIndex: isSelected ? 30 : 10,
                }}
                className="group touch-none"
              >
                <div
                  style={{
                    transform: layer.flipX ? 'scaleX(-1)' : undefined,
                  }}
                  className="h-full w-full"
                >
                  {layer.kind === 'photo' && layer.src ? (
                    layer.shape === 'polaroid' ? (
                      <div
                        className="h-full w-full bg-white shadow-2xl"
                        style={{
                          padding: `${polaroidPad}px ${polaroidPad}px ${polaroidBot}px`,
                          margin: `${-polaroidPad}px`,
                          width: w + polaroidPad * 2,
                          height: h + polaroidPad + polaroidBot,
                          borderRadius: 5,
                        }}
                      >
                        <img
                          src={layer.src}
                          alt="Story layer"
                          draggable={false}
                          className="h-full w-full rounded-[2px] object-cover pointer-events-none"
                        />
                      </div>
                    ) : layer.shape === 'circle' ? (
                      <div className="h-full w-full overflow-hidden rounded-full border-2 border-white/95 shadow-2xl">
                        <img
                          src={layer.src}
                          alt="Story layer"
                          draggable={false}
                          className="h-full w-full object-cover pointer-events-none"
                        />
                      </div>
                    ) : (
                      <div
                        className={`h-full w-full overflow-hidden shadow-2xl ${
                          layer.shape === 'rounded' ? 'rounded-[12px]' : 'rounded-[3px]'
                        }`}
                      >
                        <img
                          src={layer.src}
                          alt="Story layer"
                          draggable={false}
                          className="h-full w-full object-cover pointer-events-none"
                        />
                      </div>
                    )
                  ) : (
                    <div
                      className={`whitespace-nowrap px-3 py-1.5 font-display text-[14px] font-bold leading-none ${
                        layer.textStyle === 'pill-light'
                          ? 'rounded-xl bg-white/92 text-zinc-950 shadow-lg'
                          : layer.textStyle === 'vermilion'
                          ? 'rounded-xl bg-[#FF4D2A] text-white shadow-lg'
                          : layer.textStyle === 'clean'
                          ? 'text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]'
                          : 'rounded-xl bg-[#0A0C12]/80 text-white shadow-lg backdrop-blur-md'
                      }`}
                    >
                      {layer.text}
                    </div>
                  )}
                </div>

                {/* Selection Outline + Single Combined Resize & Rotate Knob */}
                {isSelected && (
                  <>
                    <div className="pointer-events-none absolute -inset-[4px] rounded-[10px] border-[1.5px] border-dashed border-white/90 shadow-[0_0_0_1px_rgba(255,77,42,0.7)]" />
                    <button
                      type="button"
                      aria-label="Drag to resize and rotate"
                      title="Drag to resize & rotate"
                      onPointerDown={(e) => handleLayerPointerDown(e, layer, 'transform')}
                      style={{
                        transform: `scale(${Math.min(1.6, Math.max(0.55, 1 / layer.scale))})`,
                      }}
                      className="absolute -bottom-3 -right-3 flex h-6 w-6 cursor-nwse-resize items-center justify-center rounded-full border-2 border-white bg-[#FF4D2A] text-white shadow-md"
                    >
                      <RotateCw className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
            );
          })}

          {/* Drag-to-Delete Trash Pill */}
          {isDraggingLayer && (
            <div
              className={`pointer-events-none absolute bottom-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border px-3 py-1.5 text-[10.5px] font-bold backdrop-blur-md transition-all ${
                overTrash
                  ? 'scale-110 border-rose-300 bg-rose-600 text-white'
                  : 'border-white/25 bg-black/70 text-zinc-200'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{overTrash ? 'Release to remove' : 'Drop to remove'}</span>
            </div>
          )}

          {statusMsg && !isDraggingLayer && (
            <div className="pointer-events-none absolute top-2.5 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/15 bg-black/75 px-2.5 py-1 text-[9.5px] font-semibold text-white backdrop-blur-md">
              {statusMsg}
            </div>
          )}
        </div>
      </div>

      {/* Inline Text Editor when editing a text sticker */}
      {editingTextId && (
        <div className="shrink-0 flex items-center gap-1.5 px-3 pb-1.5">
          <input
            type="text"
            autoFocus
            value={textDraft}
            onChange={(e) => {
              setTextDraft(e.target.value);
              updateLayer(editingTextId, { text: e.target.value || ' ' });
            }}
            placeholder="Type your story text…"
            className="h-8 flex-1 rounded-xl border border-[#FF4D2A]/70 bg-white/[0.08] px-3 text-[11.5px] text-white outline-none"
          />
          <button
            type="button"
            onClick={() => {
              const curr = layers.find((l) => l.id === editingTextId);
              if (!curr) return;
              const nextStyle =
                TEXT_STYLES[(TEXT_STYLES.indexOf(curr.textStyle || 'pill-dark') + 1) % TEXT_STYLES.length];
              updateLayer(editingTextId, { textStyle: nextStyle });
            }}
            className="h-8 rounded-xl border border-white/15 bg-white/[0.08] px-2.5 text-[10.5px] font-bold text-white"
          >
            Style
          </button>
          <button
            type="button"
            onClick={() => setEditingTextId(null)}
            style={{ backgroundColor: accentColor }}
            className="h-8 rounded-xl px-3 text-[10.5px] font-bold text-white"
          >
            Done
          </button>
        </div>
      )}

      {/* Contextual Layer Toolbar (shows ONLY when a layer is selected!) */}
      {selectedLayer && !editingTextId && (
        <div className="shrink-0 flex items-center justify-between gap-1 border-t border-white/10 bg-[#0B0D12] px-2.5 py-1.5">
          {selectedLayer.kind === 'photo' ? (
            <button
              type="button"
              onClick={() => {
                const next =
                  SHAPE_CYCLE[(SHAPE_CYCLE.indexOf(selectedLayer.shape) + 1) % SHAPE_CYCLE.length];
                updateLayer(selectedLayer.id, { shape: next });
              }}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/[0.08] px-2 text-[10px] font-bold text-white hover:bg-white/[0.15]"
            >
              <Shapes className="h-3 w-3 text-[#FF6B4D]" />
              <span>{SHAPE_LABEL[selectedLayer.shape]}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingTextId(selectedLayer.id);
                setTextDraft(selectedLayer.text || '');
              }}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/[0.08] px-2 text-[10px] font-bold text-white"
            >
              <Type className="h-3 w-3 text-[#FF6B4D]" />
              <span>Edit</span>
            </button>
          )}
          <button
            type="button"
            title="Flip horizontal"
            onClick={() => updateLayer(selectedLayer.id, { flipX: !selectedLayer.flipX })}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100 hover:bg-white/[0.15]"
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Bring to front"
            onClick={() => moveZ(selectedLayer.id, 'front')}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100 hover:bg-white/[0.15]"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Send to back"
            onClick={() => moveZ(selectedLayer.id, 'back')}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100 hover:bg-white/[0.15]"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Duplicate"
            onClick={() => duplicateLayer(selectedLayer.id)}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100 hover:bg-white/[0.15]"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Delete layer"
            onClick={() => deleteLayer(selectedLayer.id)}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/20 text-rose-400 hover:bg-rose-500/35"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Clean Minimal Bottom Drawer (Photos / BG / Auto-Layouts) */}
      <div className="shrink-0 rounded-t-[20px] border-t border-white/10 bg-[#0D0F15] px-3 pb-3 pt-2">
        {drawer === 'bg' ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold text-white">Backdrop</span>
              <button
                type="button"
                onClick={() => setDrawer('photos')}
                className="text-[10px] font-semibold text-[#FF6B4D]"
              >
                Photos
              </button>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {BG_THEMES.map((bg, i) => (
                <button
                  key={bg.id}
                  type="button"
                  onClick={() => setBgIndex(i)}
                  style={{ background: `linear-gradient(135deg, ${bg.from}, ${bg.to})` }}
                  className={`h-9 w-9 shrink-0 rounded-xl border transition-transform active:scale-90 ${
                    i === bgIndex ? 'border-[#FF4D2A] ring-2 ring-[#FF4D2A]/50' : 'border-white/20'
                  }`}
                  title={bg.label}
                />
              ))}
            </div>
          </div>
        ) : drawer === 'layouts' ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold text-white">Quick Arrange</span>
              <button
                type="button"
                onClick={() => setDrawer('photos')}
                className="text-[10px] font-semibold text-[#FF6B4D]"
              >
                Photos
              </button>
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {(
                [
                  ['scatter', 'Scatter'],
                  ['polaroid', 'Polaroid Stack'],
                  ['split', 'Split 2'],
                  ['triple', 'Triple 3'],
                  ['quad', 'Grid 2×2'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPresetLayout(key)}
                  className="shrink-0 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1.5 text-[10.5px] font-bold text-white hover:border-[#FF4D2A]/70 hover:bg-[#FF4D2A]/20"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold text-white">
                All Photos ({photos.length})
              </span>
              <span className="text-[9.5px] text-zinc-400">
                Tap or drag to add · ∞ layers
              </span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-[#FF4D2A]/70 bg-[#FF4D2A]/15 text-[#FF6B4D] transition-transform active:scale-95"
              >
                <ImagePlus className="h-4 w-4" />
                <span className="text-[8.5px] font-bold">Add</span>
              </button>
              {photos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  draggable
                  onDragStart={(e) =>
                    e.dataTransfer.setData('application/x-ryft-photo', JSON.stringify(photo))
                  }
                  onClick={() =>
                    addPhotoLayer(
                      photo,
                      0.5 + (Math.random() - 0.5) * 0.16,
                      0.48 + (Math.random() - 0.5) * 0.18
                    )
                  }
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-white/15 transition-transform hover:border-[#FF4D2A] active:scale-95"
                >
                  <img
                    src={photo.src}
                    alt={photo.name}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
