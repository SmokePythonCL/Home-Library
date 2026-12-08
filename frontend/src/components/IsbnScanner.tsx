import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Camera, Flashlight, FlashlightOff, RefreshCw, VideoOff } from 'lucide-react';

interface IsbnScannerProps {
  active: boolean;
  onDetect: (isbn: string) => void;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

function isValidBookEan13(code: string): boolean {
  if (!/^(978|979)\d{10}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return sum % 10 === 0;
}

function playBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.09);
  } catch {
    // ignore audio errors
  }
}

export function IsbnScanner({ active, onDetect }: IsbnScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fallbackContainerId = `html5-qr-${useId().replace(/:/g, '')}`;
  const lastDetectedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const onDetectRef = useRef(onDetect);
  onDetectRef.current = onDetect;

  const [mode, setMode] = useState<'starting' | 'native' | 'fallback' | 'error'>('starting');
  const [error, setError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [engineLabel, setEngineLabel] = useState<string>('Iniciando cámara...');
  const [retryTick, setRetryTick] = useState(0);

  const handleCandidate = useCallback((raw: string): boolean => {
    const cleaned = raw.replace(/[^0-9]/g, '');
    if (!isValidBookEan13(cleaned)) return false;
    const now = Date.now();
    if (lastDetectedRef.current.code === cleaned && now - lastDetectedRef.current.at < 2000) {
      return true;
    }
    lastDetectedRef.current = { code: cleaned, at: now };
    if (navigator.vibrate) navigator.vibrate(60);
    playBeep();
    onDetectRef.current(cleaned);
    return true;
  }, []);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let html5Scanner: { stop: () => Promise<void>; clear: () => void } | null = null;
    let html5Started = false;

    setError(null);
    setMode('starting');
    setEngineLabel('Iniciando cámara...');

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMode('error');
        setError(
          'La cámara en vivo requiere HTTPS (o localhost). Usa el botón de foto abajo o escribe el ISBN manualmente.'
        );
        return;
      }

      if (window.BarcodeDetector) {
        try {
          const detector = new window.BarcodeDetector({ formats: ['ean_13'] });
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
            audio: false,
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }

          const track = stream.getVideoTracks()[0];
          trackRef.current = track;
          const caps = track.getCapabilities
            ? (track.getCapabilities() as Record<string, unknown>)
            : {};
          setTorchSupported(Boolean(caps.torch));
          setMode('native');
          setEngineLabel('Cámara en vivo (BarcodeDetector)');

          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play().catch(() => {});
          }

          let lastScan = 0;
          const loop = async (ts: number) => {
            if (cancelled) return;
            if (videoRef.current && videoRef.current.readyState >= 2 && ts - lastScan > 140) {
              lastScan = ts;
              try {
                const codes = await detector.detect(videoRef.current);
                for (const c of codes) {
                  handleCandidate(c.rawValue);
                }
              } catch {
                // ignore frame errors
              }
            }
            rafId = requestAnimationFrame(loop);
          };
          rafId = requestAnimationFrame(loop);
          return;
        } catch (err) {
          if (stream) {
            stream.getTracks().forEach((t) => t.stop());
            stream = null;
          }
          if (cancelled) return;
          console.warn('BarcodeDetector failed, falling back to html5-qrcode:', err);
        }
      }

      // Fallback: html5-qrcode
      try {
        setMode('fallback');
        setEngineLabel('Cámara en vivo (ZXing)');
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (cancelled) return;
        const qr = new Html5Qrcode(fallbackContainerId, {
          formatsToSupport: [Html5QrcodeSupportedFormats.EAN_13],
          verbose: false,
        });
        html5Scanner = qr;
        await qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 250, height: 120 } },
          (decodedText) => handleCandidate(decodedText),
          () => {}
        );
        if (cancelled) {
          await qr.stop().catch(() => {});
          qr.clear();
          return;
        }
        html5Started = true;
      } catch (err) {
        if (!cancelled) {
          setMode('error');
          setError(
            err instanceof Error
              ? `No se pudo abrir la cámara (${err.message}). Verifica permisos o usa la foto del código.`
              : 'No se pudo acceder a la cámara.'
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      trackRef.current = null;
      if (html5Scanner && html5Started) {
        html5Scanner
          .stop()
          .then(() => html5Scanner?.clear())
          .catch(() => {});
      }
    };
  }, [active, retryTick, fallbackContainerId, handleCandidate]);

  const toggleTorch = async () => {
    const track = trackRef.current;
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      // ignore torch failure
    }
  };

  const handleBarcodePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);

    try {
      if (window.BarcodeDetector) {
        const detector = new window.BarcodeDetector({ formats: ['ean_13'] });
        const bitmap = await createImageBitmap(file);
        const codes = await detector.detect(bitmap);
        bitmap.close();
        for (const c of codes) {
          if (handleCandidate(c.rawValue)) return;
        }
      }

      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
      const tempId = `${fallbackContainerId}-file`;
      const tempDiv = document.createElement('div');
      tempDiv.id = tempId;
      tempDiv.style.display = 'none';
      document.body.appendChild(tempDiv);
      try {
        const scanner = new Html5Qrcode(tempId, {
          formatsToSupport: [Html5QrcodeSupportedFormats.EAN_13],
          verbose: false,
        });
        const decoded = await scanner.scanFile(file, false);
        scanner.clear();
        if (handleCandidate(decoded)) return;
      } finally {
        tempDiv.remove();
      }
      setPhotoError('No se detectó un código ISBN (978/979) legible en la imagen.');
    } catch {
      setPhotoError('No se detectó un código de barras ISBN válido en esa foto.');
    }
  };

  return (
    <div className="space-y-3">
      {mode === 'error' ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-3">
          <VideoOff className="w-8 h-8 mx-auto text-[var(--accent)]" />
          <p className="text-sm font-medium">{error}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reintentar cámara
            </button>
            <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-xs font-medium cursor-pointer">
              <Camera className="w-3.5 h-3.5" /> Tomar foto al código ISBN
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleBarcodePhoto}
                className="hidden"
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="relative rounded-2xl overflow-hidden bg-black border border-[var(--border)] aspect-[4/3] sm:aspect-video">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover ${mode === 'fallback' ? 'hidden' : 'block'}`}
          />
          <div
            id={fallbackContainerId}
            className={`absolute inset-0 w-full h-full [&_video]:!w-full [&_video]:!h-full [&_video]:object-cover ${
              mode === 'fallback' ? 'block' : 'hidden'
            }`}
          />

          {/* Framing guide */}
          {mode === 'native' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-64 h-32 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] flex items-end justify-center pb-2">
                <span className="text-[11px] font-medium text-white/90 bg-black/50 px-2 py-0.5 rounded">
                  Apunta al código de barras ISBN (978 / 979)
                </span>
              </div>
            </div>
          )}

          {/* Status + Torch */}
          <div className="absolute top-3 inset-x-3 flex items-center justify-between z-10">
            <span className="text-[11px] px-2.5 py-1 rounded-full bg-black/60 text-white/90">
              {engineLabel}
            </span>
            {torchSupported && (
              <button
                type="button"
                onClick={toggleTorch}
                className="p-2 rounded-full bg-black/60 text-white hover:bg-black/80"
                title="Linterna"
              >
                {torchOn ? (
                  <FlashlightOff className="w-4 h-4" />
                ) : (
                  <Flashlight className="w-4 h-4" />
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {mode !== 'error' && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-[var(--ink-muted)]">¿Problemas de enfoque?</span>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--accent)] font-medium cursor-pointer">
            <Camera className="w-3.5 h-3.5 text-[var(--accent)]" />
            Escanear código desde foto
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleBarcodePhoto}
              className="hidden"
            />
          </label>
        </div>
      )}

      {photoError && (
        <p className="text-xs text-red-600 dark:text-red-400 bg-red-500/10 px-3 py-2 rounded-xl">
          {photoError}
        </p>
      )}
    </div>
  );
}
