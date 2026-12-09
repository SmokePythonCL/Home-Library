import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Camera,
  Flashlight,
  FlashlightOff,
  RefreshCw,
  SwitchCamera,
  VideoOff,
  ZoomIn,
} from 'lucide-react';

interface IsbnScannerProps {
  active: boolean;
  onDetect: (isbn: string) => void;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: {
      new (opts?: { formats?: string[] }): BarcodeDetectorLike;
      getSupportedFormats?: () => Promise<string[]>;
    };
  }
}

function isValidIsbn10(code: string): boolean {
  if (!/^\d{9}[\dX]$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const val = i === 9 && code[i] === 'X' ? 10 : Number(code[i]);
    sum += val * (10 - i);
  }
  return sum % 11 === 0;
}

function isValidIsbn13(code: string): boolean {
  if (!/^(978|979)\d{10}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return sum % 10 === 0;
}

function extractValidIsbn(raw: string): string | null {
  const clean = raw.replace(/[^0-9Xx]/g, '').toUpperCase();
  // EAN-13 (with optional 2 or 5 digit price/edition add-on)
  if (clean.length >= 13) {
    const cand13 = clean.slice(0, 13);
    if (isValidIsbn13(cand13)) return cand13;
  }
  // Exact ISBN-10 (e.g. 0399138250 or 843760494X)
  if (clean.length === 10 && isValidIsbn10(clean)) {
    return clean;
  }
  // 10 digits embedded after leading zero from UPC-A? Check trailing 10 chars if valid ISBN-10
  if (clean.length === 12 && clean.startsWith('0')) {
    const tail10 = clean.slice(2);
    if (isValidIsbn10(tail10)) return tail10;
  }
  return null;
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

const PREFERRED_CAM_KEY = 'hl-preferred-camera';

export function IsbnScanner({ active, onDetect }: IsbnScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fallbackContainerId = `html5-qr-${useId().replace(/:/g, '')}`;
  const lastDetectedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const html5Ref = useRef<{
    stop: () => Promise<void>;
    clear: () => void;
    applyVideoConstraints?: (c: MediaTrackConstraints) => Promise<void>;
  } | null>(null);
  const onDetectRef = useRef(onDetect);
  onDetectRef.current = onDetect;

  const [mode, setMode] = useState<'starting' | 'native' | 'fallback' | 'error'>('starting');
  const [error, setError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [scanHint, setScanHint] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => localStorage.getItem(PREFERRED_CAM_KEY) || ''
  );
  const [engineLabel, setEngineLabel] = useState<string>('Iniciando cámara...');
  const [retryTick, setRetryTick] = useState(0);

  const handleCandidate = useCallback((raw: string): boolean => {
    const isbn = extractValidIsbn(raw);
    if (!isbn) {
      const clean = raw.replace(/[^0-9A-Za-z-]/g, '');
      if (clean.length >= 6) {
        setScanHint(`Código detectado (${clean}), no es ISBN válido`);
      }
      return false;
    }
    setScanHint(null);
    const now = Date.now();
    if (lastDetectedRef.current.code === isbn && now - lastDetectedRef.current.at < 2000) {
      return true;
    }
    lastDetectedRef.current = { code: isbn, at: now };
    if (navigator.vibrate) navigator.vibrate(60);
    playBeep();
    onDetectRef.current(isbn);
    return true;
  }, []);

  const refreshCameraList = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      // Prefer listing rear cameras if labels exist, otherwise all video inputs
      const rear = videoInputs.filter((d) =>
        /back|rear|environment|trasera|externa/i.test(d.label)
      );
      setCameras(rear.length > 0 ? rear : videoInputs);
    } catch {
      // ignore
    }
  }, []);

  const configureTrack = useCallback(async (track: MediaStreamTrack) => {
    trackRef.current = track;
    const caps = (track.getCapabilities ? track.getCapabilities() : {}) as Record<string, unknown>;

    const focusModes = Array.isArray(caps.focusMode) ? (caps.focusMode as string[]) : [];
    if (focusModes.includes('continuous')) {
      await track
        .applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
        .catch(() => {});
    }

    setTorchSupported(Boolean(caps.torch));

    const z = caps.zoom as { min?: number; max?: number } | undefined;
    if (z && typeof z.min === 'number' && typeof z.max === 'number' && z.max > z.min) {
      setZoomRange({ min: z.min, max: z.max });
      setZoomLevel(Math.max(1, z.min));
    } else {
      setZoomRange(null);
    }
  }, []);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let html5Scanner: typeof html5Ref.current = null;
    let html5Started = false;

    setError(null);
    setScanHint(null);
    setTorchOn(false);
    setTorchSupported(false);
    setZoomRange(null);
    setMode('starting');
    setEngineLabel('Iniciando cámara...');

    const videoConstraint: MediaTrackConstraints = selectedDeviceId
      ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } };

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMode('error');
        setError(
          'La cámara en vivo requiere HTTPS (o localhost). Usa el botón de foto abajo o escribe el ISBN manualmente.'
        );
        return;
      }

      let canUseNative = false;
      if (window.BarcodeDetector) {
        try {
          const formats = window.BarcodeDetector.getSupportedFormats
            ? await window.BarcodeDetector.getSupportedFormats()
            : ['ean_13'];
          canUseNative = formats.includes('ean_13');
        } catch {
          canUseNative = true;
        }
      }

      if (canUseNative && window.BarcodeDetector) {
        try {
          const detector = new window.BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'],
          });
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraint,
            audio: false,
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }

          setMode('native');
          setEngineLabel('Cámara en vivo');
          void refreshCameraList();

          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play().catch(() => {});
          }

          const track = stream.getVideoTracks()[0];
          if (track) {
            await configureTrack(track);
          }

          let lastScan = 0;
          const loop = async (ts: number) => {
            if (cancelled) return;
            if (videoRef.current && videoRef.current.readyState >= 2 && ts - lastScan > 150) {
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
          // If saved deviceId no longer exists, clear it and retry default
          if (selectedDeviceId) {
            localStorage.removeItem(PREFERRED_CAM_KEY);
            setSelectedDeviceId('');
            return;
          }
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
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
          ],
          verbose: false,
        });
        html5Scanner = qr;
        html5Ref.current = qr;
        await qr.start(
          selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : { facingMode: 'environment' },
          {
            fps: 12,
            qrbox: (vw, vh) => ({
              width: Math.min(300, Math.floor(vw * 0.82)),
              height: Math.min(150, Math.floor(vh * 0.48)),
            }),
          },
          (decodedText) => handleCandidate(decodedText),
          () => {}
        );
        if (cancelled) {
          await qr.stop().catch(() => {});
          qr.clear();
          return;
        }
        html5Started = true;
        void refreshCameraList();

        const containerEl = document.getElementById(fallbackContainerId);
        const fbVideo = containerEl?.querySelector('video') as HTMLVideoElement | null;
        const fbStream = fbVideo?.srcObject as MediaStream | null;
        const fbTrack = fbStream?.getVideoTracks()?.[0];
        if (fbTrack) {
          await configureTrack(fbTrack);
        }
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
      html5Ref.current = null;
      if (html5Scanner && html5Started) {
        html5Scanner
          .stop()
          .then(() => html5Scanner?.clear())
          .catch(() => {});
      }
    };
  }, [active, retryTick, selectedDeviceId, fallbackContainerId, handleCandidate, configureTrack, refreshCameraList]);

  const toggleTorch = async () => {
    const next = !torchOn;
    const track = trackRef.current;

    if (!track && mode !== 'fallback') {
      setScanHint('La cámara aún se está iniciando');
      return;
    }

    try {
      if (mode === 'fallback' && html5Ref.current?.applyVideoConstraints) {
        await html5Ref.current.applyVideoConstraints({
          advanced: [{ torch: next } as MediaTrackConstraintSet],
        });
      }

      if (track) {
        const caps = (track.getCapabilities ? track.getCapabilities() : {}) as Record<
          string,
          unknown
        >;
        if ('torch' in caps && caps.torch === false) {
          setScanHint('Este lente no tiene flash; toca "Lente" para cambiar');
          return;
        }

        // Try standard advanced constraint first, then top-level torch
        await track
          .applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] })
          .catch(() => {});
        let currentTorch = Boolean(
          ((track.getSettings ? track.getSettings() : {}) as Record<string, unknown>).torch
        );

        if (currentTorch !== next) {
          await track
            .applyConstraints({
              torch: next,
              advanced: [{ torch: next } as MediaTrackConstraintSet],
            } as MediaTrackConstraints)
            .catch(() => {});
          currentTorch = Boolean(
            ((track.getSettings ? track.getSettings() : {}) as Record<string, unknown>).torch
          );
        }

        if (currentTorch !== next) {
          setTorchOn(false);
          setScanHint('Este lente no permite encender el flash; cambia de "Lente"');
          return;
        }
      }

      setTorchOn(next);
      setScanHint(null);
    } catch {
      setTorchOn(false);
      setScanHint('No se pudo controlar el flash en este lente; prueba otro "Lente"');
    }
  };

  const triggerRefocus = async () => {
    const track = trackRef.current;
    if (!track) return;
    const caps = (track.getCapabilities ? track.getCapabilities() : {}) as Record<string, unknown>;
    const focusModes = Array.isArray(caps.focusMode) ? (caps.focusMode as string[]) : [];
    try {
      if (focusModes.includes('single-shot')) {
        await track.applyConstraints({
          advanced: [{ focusMode: 'single-shot' } as MediaTrackConstraintSet],
        });
      }
      if (focusModes.includes('continuous')) {
        await track.applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
        });
      }
      setScanHint('Re-enfocando...');
      setTimeout(() => setScanHint(null), 900);
    } catch {
      // ignore
    }
  };

  const cycleCamera = () => {
    if (cameras.length < 2) return;
    const idx = cameras.findIndex((c) => c.deviceId === selectedDeviceId);
    const nextCam = cameras[(idx + 1) % cameras.length];
    if (nextCam?.deviceId) {
      localStorage.setItem(PREFERRED_CAM_KEY, nextCam.deviceId);
      setSelectedDeviceId(nextCam.deviceId);
    }
  };

  const cycleZoom = async () => {
    const track = trackRef.current;
    if (!track || !zoomRange) return;
    const steps = [1, 1.5, 2, 2.5].filter((z) => z >= zoomRange.min && z <= zoomRange.max);
    const list = steps.length ? steps : [zoomRange.min, Math.min(2, zoomRange.max)];
    const currentIdx = list.findIndex((z) => Math.abs(z - zoomLevel) < 0.15);
    const nextZoom = list[(currentIdx + 1) % list.length];
    try {
      await track.applyConstraints({ advanced: [{ zoom: nextZoom } as MediaTrackConstraintSet] });
      setZoomLevel(nextZoom);
    } catch {
      // ignore zoom failure
    }
  };

  const handleBarcodePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);

    try {
      if (window.BarcodeDetector) {
        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'],
        });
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
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
          ],
          verbose: false,
        });
        const decoded = await scanner.scanFile(file, false);
        scanner.clear();
        if (handleCandidate(decoded)) return;
      } finally {
        tempDiv.remove();
      }
      setPhotoError('No se detectó un código ISBN-10 o ISBN-13 legible en la imagen.');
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
        <div
          onClick={triggerRefocus}
          className="relative rounded-2xl overflow-hidden bg-black border border-[var(--border)] aspect-[4/3] sm:aspect-video cursor-pointer"
        >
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
                  Toca para enfocar · 15–25 cm
                </span>
              </div>
            </div>
          )}

          {/* Status + Lens + Zoom + Flash */}
          <div
            className="absolute top-3 inset-x-3 flex items-center justify-between gap-2 z-10"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-[11px] px-2.5 py-1 rounded-full bg-black/65 text-white/90 truncate">
              {engineLabel}
            </span>
            <div className="flex items-center gap-1.5">
              {cameras.length > 1 && (
                <button
                  type="button"
                  onClick={cycleCamera}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-black/65 text-white text-[11px] font-medium hover:bg-black/85"
                  title="Cambiar lente de cámara"
                >
                  <SwitchCamera className="w-3.5 h-3.5" />
                  Lente{' '}
                  {Math.max(
                    1,
                    cameras.findIndex((c) => c.deviceId === selectedDeviceId) + 1
                  )}
                  /{cameras.length}
                </button>
              )}
              {zoomRange && (
                <button
                  type="button"
                  onClick={cycleZoom}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-black/65 text-white text-[11px] font-medium hover:bg-black/85"
                  title="Cambiar zoom"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  {zoomLevel.toFixed(1)}x
                </button>
              )}
              {torchSupported && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium transition-colors ${
                    torchOn
                      ? 'bg-amber-400 text-black'
                      : 'bg-black/65 text-white hover:bg-black/85'
                  }`}
                  title="Activar o desactivar flash"
                >
                  {torchOn ? (
                    <>
                      <FlashlightOff className="w-3.5 h-3.5" /> Apagar
                    </>
                  ) : (
                    <>
                      <Flashlight className="w-3.5 h-3.5" /> Flash
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {scanHint && (
            <div className="absolute bottom-3 inset-x-3 z-10 flex justify-center pointer-events-none">
              <span className="text-[11px] px-3 py-1 rounded-full bg-black/75 text-amber-300">
                {scanHint}
              </span>
            </div>
          )}
        </div>
      )}

      {mode !== 'error' && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-[var(--ink-muted)]">¿No enfoca o falla la lectura?</span>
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
