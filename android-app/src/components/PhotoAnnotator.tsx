import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Circle,
  Loader2,
  PenLine,
  RotateCcw,
  Square,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { ANNOTATION_COLORS, ANNOTATION_QUICK_TEXTS } from '../constants/presets';
import { drawRoundRect } from '../utils/fileUtils';
import { useOverlayBackHandler } from './ui/BackStackContext';
import { useConfirm } from './ui/ConfirmContext';

type ToolType = 'arrow' | 'circle' | 'rect' | 'pen' | 'text';

interface Point {
  x: number;
  y: number;
}

interface AnnotationShape {
  type: ToolType;
  color: string;
  lineWidth: number;
  start?: Point;
  end?: Point;
  points?: Point[];
  text?: string;
  textPos?: Point;
}

interface Props {
  imageUrl: string;
  onSave: (annotatedDataUrl: string) => void;
  onClose: () => void;
}

export const PhotoAnnotator: React.FC<Props> = ({ imageUrl, onSave, onClose }) => {
  const { confirm } = useConfirm();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const snapshotRef = useRef<ImageData | null>(null);

  const [tool, setTool] = useState<ToolType>('arrow');
  const [color, setColor] = useState('#ef4444');
  const [lineWidth, setLineWidth] = useState(5);
  const [shapes, setShapes] = useState<AnnotationShape[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [startPt, setStartPt] = useState<Point | null>(null);
  const [penPoints, setPenPoints] = useState<Point[]>([]);
  const [pendingTextPos, setPendingTextPos] = useState<Point | null>(null);
  const [textInput, setTextInput] = useState('');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useOverlayBackHandler(
    true,
    () => {
      if (pendingTextPos) {
        setPendingTextPos(null);
        setTextInput('');
        return;
      }
      onClose();
    },
    'photo-annotator'
  );

  const drawShape = useCallback((ctx: CanvasRenderingContext2D, shape: AnnotationShape) => {
    ctx.save();
    ctx.strokeStyle = shape.color;
    ctx.fillStyle = shape.color;
    ctx.lineWidth = shape.lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (shape.type === 'pen' && shape.points && shape.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(shape.points[0].x, shape.points[0].y);
      for (let i = 1; i < shape.points.length; i++) {
        ctx.lineTo(shape.points[i].x, shape.points[i].y);
      }
      ctx.stroke();
    } else if (shape.type === 'rect' && shape.start && shape.end) {
      const x = Math.min(shape.start.x, shape.end.x);
      const y = Math.min(shape.start.y, shape.end.y);
      ctx.strokeRect(
        x,
        y,
        Math.abs(shape.end.x - shape.start.x),
        Math.abs(shape.end.y - shape.start.y)
      );
    } else if (shape.type === 'circle' && shape.start && shape.end) {
      const rx = (shape.end.x - shape.start.x) / 2;
      const ry = (shape.end.y - shape.start.y) / 2;
      ctx.beginPath();
      ctx.ellipse(
        shape.start.x + rx,
        shape.start.y + ry,
        Math.abs(rx),
        Math.abs(ry),
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    } else if (shape.type === 'arrow' && shape.start && shape.end) {
      const { x: x1, y: y1 } = shape.start;
      const { x: x2, y: y2 } = shape.end;
      const head = Math.max(18, shape.lineWidth * 4);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - head * Math.cos(angle - Math.PI / 6),
        y2 - head * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        x2 - head * Math.cos(angle + Math.PI / 6),
        y2 - head * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    } else if (shape.type === 'text' && shape.textPos && shape.text) {
      const fontSize = Math.max(22, shape.lineWidth * 5);
      ctx.font = `bold ${fontSize}px system-ui, sans-serif`;
      const m = ctx.measureText(shape.text);
      const boxH = fontSize + 12;
      ctx.fillStyle = 'rgba(2, 6, 23, 0.84)';
      ctx.beginPath();
      drawRoundRect(ctx, shape.textPos.x - 10, shape.textPos.y - fontSize, m.width + 20, boxH, 8);
      ctx.fill();
      ctx.fillStyle = shape.color;
      ctx.fillText(shape.text, shape.textPos.x, shape.textPos.y);
    }
    ctx.restore();
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    shapes.forEach((s) => drawShape(ctx, s));
  }, [shapes, drawShape]);

  useEffect(() => {
    setLoadState('loading');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imgRef.current = img;
      setLoadState('ready');
      redraw();
    };
    img.onerror = () => {
      setLoadState('error');
    };
    img.src = imageUrl;
  }, [imageUrl, redraw]);

  useEffect(() => {
    if (loadState === 'ready') redraw();
  }, [shapes, loadState, redraw]);

  const toCanvasPoint = (clientX: number, clientY: number): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: (clientX - rect.left) * (canvas.width / rect.width),
      y: (clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  const scaledLineWidth = () => {
    const canvas = canvasRef.current;
    const factor = canvas ? Math.max(1, canvas.width / 800) : 1;
    return Math.round(lineWidth * factor);
  };

  const handleStart = (cx: number, cy: number) => {
    if (loadState !== 'ready') return;
    const pt = toCanvasPoint(cx, cy);
    if (!pt) return;
    if (tool === 'text') {
      setPendingTextPos(pt);
      setTextInput('');
      return;
    }
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      try {
        snapshotRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);
      } catch {
        snapshotRef.current = null;
      }
    }
    setIsDrawing(true);
    setStartPt(pt);
    if (tool === 'pen') setPenPoints([pt]);
  };

  const handleMove = (cx: number, cy: number) => {
    if (!isDrawing || !startPt) return;
    const pt = toCanvasPoint(cx, cy);
    if (!pt) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;

    if (snapshotRef.current) {
      ctx.putImageData(snapshotRef.current, 0, 0);
    } else {
      redraw();
    }

    const lw = scaledLineWidth();
    if (tool === 'pen') {
      const next = [...penPoints, pt];
      setPenPoints(next);
      drawShape(ctx, { type: 'pen', color, lineWidth: lw, points: next });
    } else {
      drawShape(ctx, { type: tool, color, lineWidth: lw, start: startPt, end: pt });
    }
  };

  const handleEnd = (cx: number, cy: number) => {
    if (!isDrawing || !startPt) return;
    setIsDrawing(false);
    snapshotRef.current = null;
    const pt = toCanvasPoint(cx, cy) || startPt;
    const lw = scaledLineWidth();
    if (tool === 'pen') {
      if (penPoints.length > 1) {
        setShapes((prev) => [...prev, { type: 'pen', color, lineWidth: lw, points: penPoints }]);
      }
      setPenPoints([]);
    } else if (Math.hypot(pt.x - startPt.x, pt.y - startPt.y) > 8) {
      setShapes((prev) => [...prev, { type: tool, color, lineWidth: lw, start: startPt, end: pt }]);
    }
    setStartPt(null);
  };

  const handleClearAll = async () => {
    if (shapes.length === 0) return;
    const ok = await confirm({
      title: 'Xóa toàn bộ nét đánh dấu?',
      message: `Xóa ${shapes.length} nét đánh dấu trên ảnh hiện tại? Ảnh gốc vẫn được giữ nguyên.`,
      confirmLabel: 'Xóa Hết',
      tone: 'warning',
    });
    if (ok) setShapes([]);
  };

  const commitText = () => {
    if (textInput.trim() && pendingTextPos) {
      setShapes((prev) => [
        ...prev,
        {
          type: 'text',
          color,
          lineWidth: scaledLineWidth(),
          text: textInput.trim(),
          textPos: pendingTextPos,
        },
      ]);
    }
    setPendingTextPos(null);
    setTextInput('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Đánh dấu lỗi trên ảnh"
      className="fixed inset-0 z-[65] flex flex-col bg-slate-950 text-white select-none pt-safe pb-safe"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-3 py-2.5 bg-slate-900 border-b border-slate-800">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[42px] px-3 rounded-xl text-slate-200 hover:bg-slate-800 text-sm font-semibold inline-flex items-center gap-1.5"
        >
          <X className="w-5 h-5" />
          <span>Hủy</span>
        </button>
        <span className="font-bold text-sm text-slate-100 truncate px-2">
          Đánh Dấu Lỗi Hiện Trường
        </span>
        <button
          type="button"
          disabled={loadState !== 'ready'}
          onClick={() => {
            const c = canvasRef.current;
            if (c) onSave(c.toDataURL('image/jpeg', 0.9));
          }}
          className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-sm font-bold inline-flex items-center gap-1.5 shadow active:scale-95"
        >
          <Check className="w-4 h-4" />
          <span>Lưu Ảnh</span>
        </button>
      </div>

      {/* Canvas Stage */}
      <div className="flex-1 relative flex items-center justify-center p-2 sm:p-4 bg-slate-950 overflow-hidden touch-none">
        {loadState === 'loading' && (
          <div className="flex flex-col items-center gap-2 text-slate-300">
            <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
            <span className="text-xs font-semibold">Đang tải ảnh gốc...</span>
          </div>
        )}
        {loadState === 'error' && (
          <div className="text-center space-y-2 max-w-xs text-rose-300">
            <AlertCircle className="w-9 h-9 mx-auto" />
            <p className="text-sm font-bold">Không thể tải ảnh để đánh dấu</p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl bg-slate-800 text-white text-xs font-bold"
            >
              Đóng
            </button>
          </div>
        )}
        <canvas
          ref={canvasRef}
          className={`max-w-full max-h-full object-contain rounded-xl shadow-2xl border border-slate-800 cursor-crosshair ${
            loadState === 'ready' ? 'block' : 'hidden'
          }`}
          onMouseDown={(e) => handleStart(e.clientX, e.clientY)}
          onMouseMove={(e) => handleMove(e.clientX, e.clientY)}
          onMouseUp={(e) => handleEnd(e.clientX, e.clientY)}
          onTouchStart={(e) =>
            e.touches.length === 1 && handleStart(e.touches[0].clientX, e.touches[0].clientY)
          }
          onTouchMove={(e) =>
            e.touches.length === 1 && handleMove(e.touches[0].clientX, e.touches[0].clientY)
          }
          onTouchEnd={(e) =>
            e.changedTouches.length > 0 &&
            handleEnd(e.changedTouches[0].clientX, e.changedTouches[0].clientY)
          }
        />
      </div>

      {/* Inline Docked Text Bar (replaces stacked modal popup) */}
      {pendingTextPos && (
        <div className="bg-slate-900 border-t border-amber-500/50 px-3 py-3 space-y-2">
          <div className="max-w-xl mx-auto space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                autoFocus
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitText();
                }}
                placeholder="Nhập chú thích lên ảnh (VD: Lỏng ốc, Rò rỉ dầu...)"
                className="flex-1 min-h-[42px] bg-slate-800 border border-slate-700 rounded-xl px-3 text-sm text-white placeholder:text-slate-400 outline-none focus:border-amber-400"
              />
              <button
                type="button"
                onClick={commitText}
                className="min-h-[42px] px-4 rounded-xl bg-amber-500 text-slate-950 text-xs font-extrabold shrink-0"
              >
                Ghi Chữ
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingTextPos(null);
                  setTextInput('');
                }}
                aria-label="Hủy ghi chữ"
                className="w-10 h-10 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ANNOTATION_QUICK_TEXTS.map((txt) => (
                <button
                  key={txt}
                  type="button"
                  onClick={() => setTextInput(txt)}
                  className="min-h-[34px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
                >
                  {txt}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Drawing Toolbar (All targets >= 40px) */}
      <div className="bg-slate-900 border-t border-slate-800 p-3 space-y-2.5">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            {ANNOTATION_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Chọn màu ${c}`}
                onClick={() => setColor(c)}
                className={`w-9 h-9 rounded-full border-2 transition-transform ${
                  color === c ? 'border-white scale-110 shadow' : 'border-slate-700 opacity-85'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl">
            {[3, 5, 8].map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setLineWidth(w)}
                className={`min-w-[36px] min-h-[36px] rounded-lg text-xs font-bold ${
                  lineWidth === w ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {w === 3 ? 'S' : w === 5 ? 'M' : 'L'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShapes((prev) => prev.slice(0, -1))}
              disabled={shapes.length === 0}
              aria-label="Hoàn tác nét vẽ"
              className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-30 flex items-center justify-center"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={shapes.length === 0}
              aria-label="Xóa tất cả nét vẽ"
              className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-rose-900/60 text-rose-400 disabled:opacity-30 flex items-center justify-center"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="max-w-xl mx-auto grid grid-cols-5 gap-1.5 bg-slate-800/90 p-1 rounded-2xl">
          {[
            { id: 'arrow' as ToolType, label: 'Mũi tên', icon: ArrowUpRight },
            { id: 'circle' as ToolType, label: 'Khoanh', icon: Circle },
            { id: 'rect' as ToolType, label: 'Khung', icon: Square },
            { id: 'pen' as ToolType, label: 'Vẽ tay', icon: PenLine },
            { id: 'text' as ToolType, label: 'Ghi chữ', icon: Type },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTool(item.id)}
                className={`min-h-[48px] rounded-xl text-xs font-bold flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  tool === item.id
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px]">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
