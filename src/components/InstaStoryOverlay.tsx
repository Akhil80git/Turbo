import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FlipHorizontal2,
  ImagePlus,
  LayoutGrid,
  Music2,
  Palette,
  Pause,
  Play,
  RotateCw,
  Shapes,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

type LayerShape = 'normal' | 'rounded' | 'circle' | 'polaroid';
type TextStyleMode = 'pill-dark' | 'pill-light' | 'clean' | 'vermilion';
type LayerKind = 'photo' | 'video' | 'text' | 'music';

interface BgTheme {
  id: string;
  label: string;
  from: string;
  to: string;
  lightText: boolean;
}

interface MediaAsset {
  id: string;
  kind: 'photo' | 'video';
  src: string;
  name: string;
  aspect: number;
  duration?: number;
}

interface StoryLayer {
  id: string;
  kind: LayerKind;
  src?: string;
  aspect?: number;
  text?: string;
  textStyle?: TextStyleMode;
  cx: number;
  cy: number;
  widthFrac: number;
  scale: number;
  rotation: number;
  flipX: boolean;
  muted?: boolean;
  shape: LayerShape;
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

const SAMPLE_ASSETS: MediaAsset[] = [
  {
    id: 'sample-hero',
    kind: 'photo',
    src: '/src/assets/images/ryft_hero_banner_1798455941305.jpg',
    name: 'Hero',
    aspect: 16 / 9,
  },
  {
    id: 'sample-engine',
    kind: 'photo',
    src: '/src/assets/images/ryft_engine_visual_1798455942206.jpg',
    name: 'Engine',
    aspect: 16 / 9,
  },
  {
    id: 'sample-logo',
    kind: 'photo',
    src: '/src/assets/images/ryft_logo_mark_1798455940894.jpg',
    name: 'Mark',
    aspect: 1,
  },
];

function uid(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function fmtDur(sec?: number) {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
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
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});

  const [bgIndex, setBgIndex] = useState(0);
  const [drawer, setDrawer] = useState<'media' | 'music' | 'bg' | 'layouts'>('media');
  const [previewMode, setPreviewMode] = useState(false);

  // Media tray ONLY (canvas starts clean — user drags & drops freely!)
  const [assets, setAssets] = useState<MediaAsset[]>(SAMPLE_ASSETS);
  const [layers, setLayers] = useState<StoryLayer[]>([]);
  const [undoStack, setUndoStack] = useState<StoryLayer[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');

  // Local Music State
  const [musicSrc, setMusicSrc] = useState<string | null>(null);
  const [musicTitle, setMusicTitle] = useState('');
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [musicDuration, setMusicDuration] = useState(0);
  const [musicStart, setMusicStart] = useState(0);
  const [showMusicSticker, setShowMusicSticker] = useState(true);

  // Fast GPU interaction states
  const [snapX, setSnapX] = useState(false);
  const [snapY, setSnapY] = useState(false);
  const [dragging, setDragging] = useState(false);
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
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) setStageSize({ w: r.width, h: r.height });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Sync audio cleanup on unmount
  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const flash = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg((prev) => (prev === msg ? null : prev)), 2100);
  };

  const pushUndo = () => {
    setUndoStack((prev) => [...prev.slice(-16), layers.map((l) => ({ ...l }))]);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) {
      flash('Nothing to undo');
      return;
    }
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setLayers(last);
    setSelectedId(null);
  };

  /**
   * Add picked photos & videos ONLY to the bottom "All Media" tray!
   * Never auto-drops them on canvas — user drags & drops freely!
   */
  const handleMediaPicked = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const picked = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
    );
    if (picked.length === 0) return;

    picked.forEach((file) => {
      const url = URL.createObjectURL(file);
      if (file.type.startsWith('video/')) {
        const probe = document.createElement('video');
        probe.preload = 'metadata';
        probe.onloadedmetadata = () => {
          const aspect =
            probe.videoWidth > 0 && probe.videoHeight > 0
              ? probe.videoWidth / probe.videoHeight
              : 9 / 16;
          setAssets((prev) => [
            {
              id: uid('vid'),
              kind: 'video',
              src: url,
              name: file.name,
              aspect,
              duration: probe.duration || 0,
            },
            ...prev,
          ]);
        };
        probe.src = url;
      } else {
        const img = new Image();
        img.onload = () => {
          const aspect =
            img.naturalWidth > 0 && img.naturalHeight > 0
              ? img.naturalWidth / img.naturalHeight
              : 1;
          setAssets((prev) => [
            {
              id: uid('img'),
              kind: 'photo',
              src: url,
              name: file.name,
              aspect,
            },
            ...prev,
          ]);
        };
        img.src = url;
      }
    });

    setDrawer('media');
    flash(`${picked.length} added to bottom tray — drag onto story!`);
  };

  const handleAudioPicked = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const title = file.name.replace(/\.(mp3|m4a|wav|aac|ogg|flac)$/i, '');
    setMusicSrc(url);
    setMusicTitle(title);
    setMusicStart(0);
    setShowMusicSticker(true);
    setDrawer('music');

    // Place / update movable Instagram-style music sticker pill
    setLayers((prev) => {
      const existing = prev.find((l) => l.kind === 'music');
      if (existing) {
        return prev.map((l) => (l.kind === 'music' ? { ...l, text: title } : l));
      }
      return [
        ...prev,
        {
          id: uid('music'),
          kind: 'music',
          text: title,
          cx: 0.5,
          cy: 0.16,
          widthFrac: 0.68,
          scale: 1,
          rotation: 0,
          flipX: false,
          shape: 'normal',
        },
      ];
    });

    window.setTimeout(() => {
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current
          .play()
          .then(() => setMusicPlaying(true))
          .catch(() => setMusicPlaying(false));
      }
    }, 80);
  };

  const toggleMusicPlay = () => {
    const audio = audioRef.current;
    if (!audio || !musicSrc) return;
    if (audio.paused) {
      audio
        .play()
        .then(() => setMusicPlaying(true))
        .catch(() => setMusicPlaying(false));
    } else {
      audio.pause();
      setMusicPlaying(false);
    }
  };

  const toggleMusicSticker = () => {
    const next = !showMusicSticker;
    setShowMusicSticker(next);
    if (next && musicTitle) {
      setLayers((prev) => {
        if (prev.some((l) => l.kind === 'music')) return prev;
        return [
          ...prev,
          {
            id: uid('music'),
            kind: 'music',
            text: musicTitle,
            cx: 0.5,
            cy: 0.16,
            widthFrac: 0.68,
            scale: 1,
            rotation: 0,
            flipX: false,
            shape: 'normal',
          },
        ];
      });
    } else {
      setLayers((prev) => prev.filter((l) => l.kind !== 'music'));
    }
  };

  const dropAssetOnCanvas = (asset: MediaAsset, cx = 0.5, cy = 0.48) => {
    pushUndo();
    const newLayer: StoryLayer = {
      id: uid(asset.kind),
      kind: asset.kind,
      src: asset.src,
      aspect: asset.aspect || 1,
      cx: Math.min(0.88, Math.max(0.12, cx)),
      cy: Math.min(0.88, Math.max(0.12, cy)),
      widthFrac: asset.aspect > 1.25 ? 0.72 : 0.56,
      scale: 1,
      rotation: Math.round((Math.random() - 0.5) * 80) / 10,
      flipX: false,
      muted: true,
      shape: 'rounded',
    };
    setLayers((prev) => [...prev, newLayer]);
    setSelectedId(newLayer.id);
  };

  const addTextSticker = () => {
    pushUndo();
    const id = uid('txt');
    setLayers((prev) => [
      ...prev,
      {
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
      },
    ]);
    setSelectedId(id);
    setEditingTextId(id);
    setTextDraft('Your vibe ✨');
  };

  const updateLayer = (id: string, patch: Partial<StoryLayer>) => {
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const moveZ = (id: string, dir: 'front' | 'back') => {
    setLayers((prev) => {
      const target = prev.find((l) => l.id === id);
      if (!target) return prev;
      const rest = prev.filter((l) => l.id !== id);
      return dir === 'front' ? [...rest, target] : [target, ...rest];
    });
  };

  const duplicateLayer = (id: string) => {
    const found = layers.find((l) => l.id === id);
    if (!found) return;
    pushUndo();
    const copy: StoryLayer = {
      ...found,
      id: uid(found.kind),
      cx: Math.min(0.88, found.cx + 0.06),
      cy: Math.min(0.88, found.cy + 0.05),
      rotation: found.rotation + 4,
      muted: true,
    };
    setLayers((prev) => [...prev, copy]);
    setSelectedId(copy.id);
  };

  const deleteLayer = (id: string, saveUndo = true) => {
    if (saveUndo) pushUndo();
    setLayers((prev) => prev.filter((l) => l.id !== id));
    if (selectedId === id) setSelectedId(null);
    if (editingTextId === id) setEditingTextId(null);
  };

  const applyQuickArrange = (mode: 'scatter' | 'split' | 'triple' | 'quad' | 'polaroid') => {
    const mediaLayers = layers.filter((l) => l.kind === 'photo' || l.kind === 'video');
    const pool: MediaAsset[] =
      mediaLayers.length > 0
        ? mediaLayers.map((l) => ({
            id: l.id,
            kind: l.kind === 'video' ? 'video' : 'photo',
            src: l.src || '',
            name: 'Media',
            aspect: l.aspect || 1,
          }))
        : assets;
    if (pool.length === 0) {
      flash('Add media first');
      return;
    }
    pushUndo();
    const keepOverlays = layers.filter((l) => l.kind === 'text' || l.kind === 'music');
    const pick = (i: number) => pool[i % pool.length];
    let next: StoryLayer[] = [];

    if (mode === 'split') {
      next = [
        { id: uid('m'), kind: pick(0).kind, src: pick(0).src, aspect: pick(0).aspect, cx: 0.5, cy: 0.27, widthFrac: 0.88, scale: 1, rotation: 0, flipX: false, muted: true, shape: 'rounded' },
        { id: uid('m'), kind: pick(1).kind, src: pick(1).src, aspect: pick(1).aspect, cx: 0.5, cy: 0.72, widthFrac: 0.88, scale: 1, rotation: 0, flipX: false, muted: true, shape: 'rounded' },
      ];
    } else if (mode === 'triple') {
      next = [
        { id: uid('m'), kind: pick(0).kind, src: pick(0).src, aspect: pick(0).aspect, cx: 0.5, cy: 0.28, widthFrac: 0.88, scale: 1, rotation: -1.5, flipX: false, muted: true, shape: 'rounded' },
        { id: uid('m'), kind: pick(1).kind, src: pick(1).src, aspect: pick(1).aspect, cx: 0.28, cy: 0.68, widthFrac: 0.44, scale: 1, rotation: -3, flipX: false, muted: true, shape: 'polaroid' },
        { id: uid('m'), kind: pick(2).kind, src: pick(2).src, aspect: pick(2).aspect, cx: 0.72, cy: 0.70, widthFrac: 0.44, scale: 1, rotation: 3.5, flipX: false, muted: true, shape: 'polaroid' },
      ];
    } else if (mode === 'quad') {
      next = [
        [0.27, 0.3],
        [0.73, 0.3],
        [0.27, 0.68],
        [0.73, 0.68],
      ].map(([cx, cy], i) => ({
        id: uid('m'),
        kind: pick(i).kind,
        src: pick(i).src,
        aspect: pick(i).aspect,
        cx,
        cy,
        widthFrac: 0.44,
        scale: 1,
        rotation: i % 2 === 0 ? -2 : 2,
        flipX: false,
        muted: true,
        shape: 'rounded',
      }));
    } else if (mode === 'polaroid') {
      next = Array.from({ length: Math.min(3, pool.length) }).map((_, i) => ({
        id: uid('m'),
        kind: pick(i).kind,
        src: pick(i).src,
        aspect: pick(i).aspect,
        cx: 0.5 + (i - 1) * 0.08,
        cy: 0.32 + i * 0.16,
        widthFrac: 0.72,
        scale: 1,
        rotation: i % 2 === 0 ? -5 : 5,
        flipX: false,
        muted: true,
        shape: 'polaroid',
      }));
    } else {
      const count = Math.min(Math.max(4, mediaLayers.length), pool.length);
      next = Array.from({ length: count }).map((_, i) => ({
        id: uid('m'),
        kind: pick(i).kind,
        src: pick(i).src,
        aspect: pick(i).aspect,
        cx: 0.28 + ((i * 37) % 46) / 100,
        cy: 0.22 + ((i * 29) % 58) / 100,
        widthFrac: 0.54,
        scale: 1,
        rotation: ((i * 19) % 28) - 14,
        flipX: false,
        muted: true,
        shape: i % 3 === 0 ? 'polaroid' : i % 3 === 1 ? 'rounded' : 'circle',
      }));
    }

    setLayers([...next, ...keepOverlays]);
    setSelectedId(null);
  };

  // GPU-friendly pointer gesture handlers
  const handleLayerPointerDown = (
    e: React.PointerEvent,
    layer: StoryLayer,
    mode: 'move' | 'transform'
  ) => {
    if (previewMode) return;
    e.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    pushUndo();
    setSelectedId(layer.id);
    if (mode === 'move') moveZ(layer.id, 'front');
    const centerPxX = rect.left + layer.cx * rect.width;
    const centerPxY = rect.top + layer.cy * rect.height;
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
      startDist: Math.max(14, Math.hypot(dx, dy)),
      startAngle: Math.atan2(dy, dx),
    };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (mode === 'move') setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!d || !rect) return;

    if (d.mode === 'move') {
      let cx = d.origCx + (e.clientX - d.startX) / rect.width;
      let cy = d.origCy + (e.clientY - d.startY) / rect.height;
      const sx = Math.abs(cx - 0.5) < 0.03;
      const sy = Math.abs(cy - 0.5) < 0.024;
      if (sx) cx = 0.5;
      if (sy) cy = 0.5;
      setSnapX(sx);
      setSnapY(sy);
      setOverTrash(e.clientY > rect.bottom - 38);
      updateLayer(d.layerId, { cx, cy });
    } else {
      const dx = e.clientX - d.centerPxX;
      const dy = e.clientY - d.centerPxY;
      const dist = Math.max(14, Math.hypot(dx, dy));
      const angle = Math.atan2(dy, dx);
      const scale = Math.min(5, Math.max(0.22, d.origScale * (dist / d.startDist)));
      let rotation = d.origRot + ((angle - d.startAngle) * 180) / Math.PI;
      for (const s of [-180, -90, 0, 90, 180]) {
        if (Math.abs(rotation - s) < 4) rotation = s;
      }
      updateLayer(d.layerId, { scale, rotation });
    }
  };

  const handlePointerUp = () => {
    const d = dragRef.current;
    if (d && d.mode === 'move' && overTrash) {
      deleteLayer(d.layerId, false);
      flash('Removed');
    }
    dragRef.current = null;
    setDragging(false);
    setOverTrash(false);
    setSnapX(false);
    setSnapY(false);
  };

  const handleExportHd = async () => {
    if (layers.length === 0) {
      flash('Drag photos or videos onto the story first');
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

        if ((layer.kind === 'photo' || layer.kind === 'video') && layer.src) {
          const mediaEl: HTMLImageElement | HTMLVideoElement | null =
            layer.kind === 'video'
              ? videoRefs.current[layer.id] || null
              : await loadImage(layer.src);
          if (mediaEl) {
            const nw =
              layer.kind === 'video'
                ? (mediaEl as HTMLVideoElement).videoWidth || 1080
                : (mediaEl as HTMLImageElement).naturalWidth || 1080;
            const nh =
              layer.kind === 'video'
                ? (mediaEl as HTMLVideoElement).videoHeight || 1920
                : (mediaEl as HTMLImageElement).naturalHeight || 1920;
            const aspect = layer.shape === 'circle' ? 1 : nw / Math.max(1, nh);
            const w = layer.widthFrac * outW;
            const h = w / aspect;

            if (layer.shape === 'polaroid') {
              const pad = Math.max(18, w * 0.055);
              const bot = Math.max(66, w * 0.19);
              ctx.shadowColor = 'rgba(0,0,0,0.42)';
              ctx.shadowBlur = 40;
              ctx.shadowOffsetY = 16;
              ctx.fillStyle = '#FFFFFF';
              drawRoundedRectPath(ctx, -w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad + bot, 18);
              ctx.fill();
              ctx.shadowColor = 'transparent';
              ctx.save();
              drawRoundedRectPath(ctx, -w / 2, -h / 2, w, h, 8);
              ctx.clip();
              ctx.drawImage(mediaEl, -w / 2, -h / 2, w, h);
              ctx.restore();
            } else if (layer.shape === 'circle') {
              const r = w / 2;
              ctx.beginPath();
              ctx.arc(0, 0, r + 10, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(255,255,255,0.95)';
              ctx.fill();
              ctx.save();
              ctx.beginPath();
              ctx.arc(0, 0, r, 0, Math.PI * 2);
              ctx.clip();
              const cover = Math.max(w / nw, w / nh);
              const dw = nw * cover;
              const dh = nh * cover;
              ctx.drawImage(mediaEl, -dw / 2, -dh / 2, dw, dh);
              ctx.restore();
            } else {
              const rad = layer.shape === 'rounded' ? Math.min(w, h) * 0.11 : 10;
              ctx.save();
              drawRoundedRectPath(ctx, -w / 2, -h / 2, w, h, rad);
              ctx.clip();
              ctx.drawImage(mediaEl, -w / 2, -h / 2, w, h);
              ctx.restore();
            }
          }
        } else if (layer.text) {
          const isMusic = layer.kind === 'music';
          const text = isMusic ? `♫  ${layer.text}` : layer.text;
          const fontSize = Math.round(outW * (isMusic ? 0.044 : 0.056));
          ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
          const tw = ctx.measureText(text).width;
          const px = isMusic ? 40 : 38;
          const py = isMusic ? 22 : 20;
          const bw = tw + px * 2;
          const bh = fontSize + py * 2;

          if (isMusic || layer.textStyle !== 'clean') {
            ctx.fillStyle = isMusic
              ? 'rgba(10,12,18,0.85)'
              : layer.textStyle === 'pill-light'
              ? 'rgba(255,255,255,0.92)'
              : layer.textStyle === 'vermilion'
              ? '#FF4D2A'
              : 'rgba(10,12,18,0.80)';
            drawRoundedRectPath(ctx, -bw / 2, -bh / 2, bw, bh, isMusic ? 999 : 28);
            ctx.fill();
          }
          ctx.fillStyle =
            !isMusic && layer.textStyle === 'pill-light' ? '#09090B' : '#FFFFFF';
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
      flash('Saved 1080×1920 HD!');
    } catch {
      flash('Export failed — try another file');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-40 flex flex-col bg-[#050507] text-zinc-100 select-none"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <input
        ref={mediaInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handleMediaPicked(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          handleAudioPicked(e.target.files);
          e.target.value = '';
        }}
      />
      {musicSrc && (
        <audio
          ref={audioRef}
          src={musicSrc}
          loop
          onLoadedMetadata={(e) => setMusicDuration(e.currentTarget.duration || 0)}
        />
      )}

      {/* Clean Minimal Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-1 px-2.5 pb-1.5 pt-2.5">
        <button
          type="button"
          onClick={() => {
            audioRef.current?.pause();
            onClose();
          }}
          aria-label="Close InstaStory"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleUndo}
            title="Undo"
            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/12 bg-white/[0.07] text-zinc-100 hover:bg-white/[0.15]"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={addTextSticker}
            title="Add text"
            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/12 bg-white/[0.07] text-zinc-100 hover:bg-white/[0.15]"
          >
            <Type className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawer((d) => (d === 'music' ? 'media' : 'music'))}
            title="Local music"
            className={`flex h-7 w-7 items-center justify-center rounded-full border ${
              drawer === 'music' || musicSrc
                ? 'border-[#FF4D2A] bg-[#FF4D2A]/20 text-[#FF6B4D]'
                : 'border-white/12 bg-white/[0.07] text-zinc-100'
            }`}
          >
            <Music2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawer((d) => (d === 'bg' ? 'media' : 'bg'))}
            title="Backdrop"
            className={`flex h-7 w-7 items-center justify-center rounded-full border ${
              drawer === 'bg'
                ? 'border-[#FF4D2A] bg-[#FF4D2A]/20 text-[#FF6B4D]'
                : 'border-white/12 bg-white/[0.07] text-zinc-100'
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawer((d) => (d === 'layouts' ? 'media' : 'layouts'))}
            title="Quick Arrange"
            className={`flex h-7 w-7 items-center justify-center rounded-full border ${
              drawer === 'layouts'
                ? 'border-[#FF4D2A] bg-[#FF4D2A]/20 text-[#FF6B4D]'
                : 'border-white/12 bg-white/[0.07] text-zinc-100'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setPreviewMode((p) => !p);
              setSelectedId(null);
            }}
            title="Live Story Preview"
            className={`flex h-7 w-7 items-center justify-center rounded-full border ${
              previewMode
                ? 'border-[#FF4D2A] bg-[#FF4D2A] text-white'
                : 'border-white/12 bg-white/[0.07] text-zinc-100'
            }`}
          >
            {previewMode ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          </button>
        </div>

        <button
          type="button"
          disabled={exporting}
          onClick={handleExportHd}
          style={{ backgroundColor: accentColor }}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] font-bold text-white shadow-lg active:scale-95 disabled:opacity-60"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{exporting ? '…' : 'Save'}</span>
        </button>
      </div>

      {/* Ultra-Smooth GPU 9:16 Stage */}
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
            const raw = e.dataTransfer.getData('application/x-ryft-media');
            if (!raw || !stageRef.current) return;
            try {
              const asset = JSON.parse(raw) as MediaAsset;
              const r = stageRef.current.getBoundingClientRect();
              dropAssetOnCanvas(
                asset,
                (e.clientX - r.left) / r.width,
                (e.clientY - r.top) / r.height
              );
            } catch {
              // ignore
            }
          }}
          onWheel={(e) => {
            if (!selectedLayer) return;
            e.preventDefault();
            updateLayer(selectedLayer.id, {
              scale: Math.min(5, Math.max(0.22, selectedLayer.scale * (e.deltaY < 0 ? 1.07 : 0.93))),
            });
          }}
          className="relative h-full max-h-[440px] aspect-[9/16] overflow-hidden rounded-[22px] border border-white/20 shadow-2xl shadow-black/80 touch-none"
          style={{ background: `linear-gradient(145deg, ${theme.from}, ${theme.to})` }}
        >
          {snapX && (
            <div className="pointer-events-none absolute inset-y-0 left-1/2 z-40 w-[1.5px] -translate-x-1/2 bg-[#FF4D2A]" />
          )}
          {snapY && (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 z-40 h-[1.5px] -translate-y-1/2 bg-[#FF4D2A]" />
          )}

          {layers.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center text-white/75">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/25 bg-white/10">
                <ImagePlus className="h-5 w-5" />
              </div>
              <span className="text-[11.5px] font-bold">Drag media from below</span>
              <span className="text-[9.5px] text-white/55">Photos · Videos · Local Music</span>
            </div>
          )}

          {layers.map((layer) => {
            const isSelected = layer.id === selectedId && !previewMode;
            const aspect = layer.shape === 'circle' ? 1 : layer.aspect || 1;
            const w = layer.widthFrac * stageSize.w;
            const h = w / aspect;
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
                  } else if (layer.kind === 'photo' || layer.kind === 'video') {
                    const next = SHAPE_CYCLE[(SHAPE_CYCLE.indexOf(layer.shape) + 1) % SHAPE_CYCLE.length];
                    updateLayer(layer.id, { shape: next });
                  }
                }}
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: layer.kind === 'photo' || layer.kind === 'video' ? w : 'auto',
                  height: layer.kind === 'photo' || layer.kind === 'video' ? h : 'auto',
                  transform: `translate3d(${layer.cx * stageSize.w}px, ${layer.cy * stageSize.h}px, 0) translate(-50%, -50%) rotate(${layer.rotation}deg) scale(${layer.scale})`,
                  willChange: 'transform',
                  cursor: previewMode ? 'default' : 'grab',
                  zIndex: isSelected ? 30 : 10,
                }}
                className="touch-none"
              >
                <div
                  style={{ transform: layer.flipX ? 'scaleX(-1)' : undefined }}
                  className="h-full w-full"
                >
                  {layer.kind === 'photo' && layer.src ? (
                    layer.shape === 'polaroid' ? (
                      <div
                        className="bg-white shadow-xl"
                        style={{
                          padding: `${polaroidPad}px ${polaroidPad}px ${polaroidBot}px`,
                          margin: `${-polaroidPad}px`,
                          width: w + polaroidPad * 2,
                          height: h + polaroidPad + polaroidBot,
                          borderRadius: 5,
                        }}
                      >
                        <img src={layer.src} alt="" draggable={false} className="h-full w-full rounded-[2px] object-cover pointer-events-none" />
                      </div>
                    ) : layer.shape === 'circle' ? (
                      <div className="h-full w-full overflow-hidden rounded-full border-2 border-white/95 shadow-xl">
                        <img src={layer.src} alt="" draggable={false} className="h-full w-full object-cover pointer-events-none" />
                      </div>
                    ) : (
                      <div className={`h-full w-full overflow-hidden shadow-xl ${layer.shape === 'rounded' ? 'rounded-[12px]' : 'rounded-[3px]'}`}>
                        <img src={layer.src} alt="" draggable={false} className="h-full w-full object-cover pointer-events-none" />
                      </div>
                    )
                  ) : layer.kind === 'video' && layer.src ? (
                    layer.shape === 'polaroid' ? (
                      <div
                        className="bg-white shadow-xl"
                        style={{
                          padding: `${polaroidPad}px ${polaroidPad}px ${polaroidBot}px`,
                          margin: `${-polaroidPad}px`,
                          width: w + polaroidPad * 2,
                          height: h + polaroidPad + polaroidBot,
                          borderRadius: 5,
                        }}
                      >
                        <video
                          ref={(el) => { videoRefs.current[layer.id] = el; }}
                          src={layer.src}
                          autoPlay
                          loop
                          muted={layer.muted !== false}
                          playsInline
                          className="h-full w-full rounded-[2px] object-cover pointer-events-none"
                        />
                      </div>
                    ) : (
                      <div className={`h-full w-full overflow-hidden shadow-xl ${layer.shape === 'circle' ? 'rounded-full border-2 border-white/95' : layer.shape === 'rounded' ? 'rounded-[12px]' : 'rounded-[3px]'}`}>
                        <video
                          ref={(el) => { videoRefs.current[layer.id] = el; }}
                          src={layer.src}
                          autoPlay
                          loop
                          muted={layer.muted !== false}
                          playsInline
                          className="h-full w-full object-cover pointer-events-none"
                        />
                      </div>
                    )
                  ) : layer.kind === 'music' ? (
                    <div className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#FF4D2A]/50 bg-[#0A0C12]/88 px-3 py-1.5 text-[11px] font-bold text-white shadow-lg backdrop-blur-md">
                      <Music2 className="h-3.5 w-3.5 text-[#FF4D2A]" />
                      <span className="max-w-[130px] truncate">{layer.text}</span>
                    </div>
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

                {isSelected && (
                  <>
                    <div className="pointer-events-none absolute -inset-[4px] rounded-[10px] border-[1.5px] border-dashed border-white/90" />
                    <button
                      type="button"
                      aria-label="Resize and rotate"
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

          {dragging && (
            <div
              className={`pointer-events-none absolute bottom-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border px-3 py-1.5 text-[10.5px] font-bold backdrop-blur-md ${
                overTrash
                  ? 'scale-110 border-rose-300 bg-rose-600 text-white'
                  : 'border-white/25 bg-black/75 text-zinc-200'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{overTrash ? 'Release to delete' : 'Drop to delete'}</span>
            </div>
          )}

          {statusMsg && !dragging && (
            <div className="pointer-events-none absolute top-2.5 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/15 bg-black/80 px-2.5 py-1 text-[9.5px] font-semibold text-white">
              {statusMsg}
            </div>
          )}
        </div>
      </div>

      {/* Inline Text Sticker Editor */}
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
            className="h-8 flex-1 rounded-xl border border-[#FF4D2A]/70 bg-white/[0.08] px-3 text-[11.5px] text-white outline-none"
          />
          <button
            type="button"
            onClick={() => {
              const curr = layers.find((l) => l.id === editingTextId);
              if (!curr) return;
              updateLayer(editingTextId, {
                textStyle: TEXT_STYLES[(TEXT_STYLES.indexOf(curr.textStyle || 'pill-dark') + 1) % TEXT_STYLES.length],
              });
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

      {/* Contextual Layer Toolbar */}
      {selectedLayer && !editingTextId && !previewMode && (
        <div className="shrink-0 flex items-center justify-between gap-1 border-t border-white/10 bg-[#0B0D12] px-2.5 py-1.5">
          {(selectedLayer.kind === 'photo' || selectedLayer.kind === 'video') && (
            <button
              type="button"
              onClick={() => {
                const next = SHAPE_CYCLE[(SHAPE_CYCLE.indexOf(selectedLayer.shape) + 1) % SHAPE_CYCLE.length];
                updateLayer(selectedLayer.id, { shape: next });
              }}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/[0.08] px-2 text-[10px] font-bold text-white"
            >
              <Shapes className="h-3 w-3 text-[#FF6B4D]" />
              <span>{SHAPE_LABEL[selectedLayer.shape]}</span>
            </button>
          )}
          {selectedLayer.kind === 'video' && (
            <button
              type="button"
              onClick={() => updateLayer(selectedLayer.id, { muted: selectedLayer.muted === false })}
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100"
              title="Toggle video sound"
            >
              {selectedLayer.muted !== false ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-[#FF6B4D]" />}
            </button>
          )}
          {selectedLayer.kind === 'text' && (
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
            title="Flip"
            onClick={() => updateLayer(selectedLayer.id, { flipX: !selectedLayer.flipX })}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100"
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Front"
            onClick={() => moveZ(selectedLayer.id, 'front')}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Back"
            onClick={() => moveZ(selectedLayer.id, 'back')}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Copy"
            onClick={() => duplicateLayer(selectedLayer.id)}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-zinc-100"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Delete"
            onClick={() => deleteLayer(selectedLayer.id)}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/20 text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Clean Bottom Drawer */}
      {!previewMode && (
        <div className="shrink-0 rounded-t-[20px] border-t border-white/10 bg-[#0D0F15] px-3 pb-3 pt-2">
          {drawer === 'music' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-bold text-white">Story Music</span>
                <button
                  type="button"
                  onClick={() => setDrawer('media')}
                  className="text-[10px] font-semibold text-[#FF6B4D]"
                >
                  Media ›
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  style={{ backgroundColor: accentColor }}
                  className="inline-flex h-8 items-center gap-1 rounded-full px-3 text-[10.5px] font-bold text-white"
                >
                  <Music2 className="h-3 w-3" />
                  <span>{musicSrc ? 'Change Song' : '+ Pick Local Song'}</span>
                </button>
                {musicSrc && (
                  <>
                    <button
                      type="button"
                      onClick={toggleMusicPlay}
                      className="h-8 rounded-full border border-white/15 bg-white/[0.08] px-3 text-[10.5px] font-bold text-white"
                    >
                      {musicPlaying ? 'Pause' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={toggleMusicSticker}
                      className="h-8 rounded-full border border-white/15 bg-white/[0.08] px-2.5 text-[10.5px] font-bold text-white"
                    >
                      {showMusicSticker ? 'Sticker ON' : 'Sticker OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        audioRef.current?.pause();
                        setMusicSrc(null);
                        setMusicTitle('');
                        setMusicPlaying(false);
                        setLayers((prev) => prev.filter((l) => l.kind !== 'music'));
                      }}
                      className="h-8 rounded-full bg-rose-500/20 px-2.5 text-[10.5px] font-bold text-rose-400"
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
              {musicSrc && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-zinc-300">
                    <span className="truncate font-semibold">♫ {musicTitle}</span>
                    <span className="tabular-nums text-zinc-400">{fmtDur(musicStart)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, Math.floor(musicDuration))}
                    value={musicStart}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setMusicStart(val);
                      if (audioRef.current) audioRef.current.currentTime = val;
                    }}
                    className="h-1.5 w-full accent-[#FF4D2A]"
                  />
                </div>
              )}
            </div>
          ) : drawer === 'bg' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-bold text-white">Backdrop</span>
                <button
                  type="button"
                  onClick={() => setDrawer('media')}
                  className="text-[10px] font-semibold text-[#FF6B4D]"
                >
                  Media ›
                </button>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                {BG_THEMES.map((bg, i) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setBgIndex(i)}
                    style={{ background: `linear-gradient(135deg, ${bg.from}, ${bg.to})` }}
                    className={`h-9 w-9 shrink-0 rounded-xl border ${
                      i === bgIndex ? 'border-[#FF4D2A] ring-2 ring-[#FF4D2A]/50' : 'border-white/20'
                    }`}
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
                  onClick={() => setDrawer('media')}
                  className="text-[10px] font-semibold text-[#FF6B4D]"
                >
                  Media ›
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
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => applyQuickArrange(k)}
                    className="shrink-0 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1.5 text-[10.5px] font-bold text-white"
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
                  All Media ({assets.length})
                </span>
                <span className="text-[9.5px] text-zinc-400">
                  Drag to place · Photo & Video
                </span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-[#FF4D2A]/70 bg-[#FF4D2A]/15 text-[#FF6B4D] active:scale-95"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span className="text-[8.5px] font-bold">Add</span>
                </button>
                {assets.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    draggable
                    onDragStart={(e) =>
                      e.dataTransfer.setData('application/x-ryft-media', JSON.stringify(asset))
                    }
                    onClick={() =>
                      dropAssetOnCanvas(
                        asset,
                        0.5 + (Math.random() - 0.5) * 0.16,
                        0.48 + (Math.random() - 0.5) * 0.16
                      )
                    }
                    className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-white/15 hover:border-[#FF4D2A] active:scale-95"
                  >
                    {asset.kind === 'video' ? (
                      <>
                        <video
                          src={asset.src}
                          muted
                          playsInline
                          className="h-full w-full object-cover pointer-events-none"
                        />
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 text-[7.5px] font-bold text-white">
                          {fmtDur(asset.duration)}
                        </span>
                      </>
                    ) : (
                      <img
                        src={asset.src}
                        alt={asset.name}
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
