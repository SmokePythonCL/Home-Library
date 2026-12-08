import { useEffect, useRef, useState } from 'react';
import { Flashlight, FlashlightOff, VideoOff } from 'lucide-react';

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
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
  const fallbackContainerId = 'html5-qr-fallback';
  const lastDetectedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const trackRef = useRef<MediaStreamTrack | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [engineLabel, setEngineLabel] = useState<string>('Iniciando cámara...');

  const handleCandidate = (raw: string) => {
    const cleaned = raw.replace(/[^0-9]/g, '');
    if (!isValidBookEan13(cleaned)) return;
    const now = Date.now();
    if (
      lastDetectedRef.current.code === cleaned &&
      now - lastDetectedRef.current.at < 2000
    ) {
      return;
    }
    lastDetectedRef.current = { code: cleaned, at: now };
    if (navigator.vibrate) navigator.vibrate(60);
    playBeep();
    onDetect(cleaned);
  };

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let html5Scanner: { stop: () => Promise<void>; clear: () => void } | null = null;

    const startNative = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          'La cámara en vivo requiere HTTPS (o localhost). Puedes escribir el ISBN abajo o usar la pestaña Foto.'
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
          const caps = track.getCapabilities ? (track.getCapabilities() as Record<string, unknown>) : {};
          setTorchSupported(Boolean(caps.torch));
          setEngineLabel('BarcodeDetector nativo');

          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play();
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
          // Fallback to html5-qrcode if BarcodeDetector fails
          if (stream) {
            stream.getTracks().forEach((t) => t.stop());
            stream = null;
          }
          console.warn('BarcodeDetector failed, falling back:', err);
        }
      }

      // Fallback: html5-qrcode
      try {
        setEngineLabel('Escáner ZXing / Web');
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (cancelled) return;
        const qr = new Html5Qrcode(fallbackContainerId, {
          formatsToSupport: [Html5QrcodeSupportedFormats.EAN_13],
          verbose: false,
        });
        html5Scanner = qr;
        await qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 260, height: 130 } },
          (decodedText) => handleCandidate(decodedText),
          () => {}
        );
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `No se pudo abrir la cámara (${err.message}). Verifica permisos o usa HTTPS.`
              : 'No se pudo acceder a la cámara.'
          );
        }
      }
    };

    void startNative();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      trackRef.current = null;
      if (html5Scanner) {
        html5Scanner.stop().then(() => html5Scanner?.clear()).catch(() => {});
      }
    };
  }, [active]);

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

  if (error) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-2">
        <VideoOff className="w-8 h-8 mx-auto text-[var(--accent)]" />
        <p className="text-sm font-medium">{error}</p>
      </div>
    );
  }

  return (
    <div className="relative rounded-2xl overflow-hidden bg-black border border-[var(--border)] aspect-[4/3] sm:aspect-video">
      <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
      <div id={fallbackContainerId} className="absolute inset-0" />

      {/* Framing guide */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="w-68 h-32 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] flex items-end justify-center pb-2">
          <span className="text-[11px] font-medium text-white/90 bg-black/50 px-2 py-0.5 rounded">
            Apunta al código de barras ISBN (978 / 979)
          </span>
        </div>
      </div>

      {/* Status + Torch */}
      <div className="absolute top-3 inset-x-3 flex items-center justify-between">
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
            {torchOn ? <FlashlightOff className="w-4 h-4" /> : <Flashlight className="w-4 h-4" />}
          </button>
        )}
      </div>
    </div>
  );
}
