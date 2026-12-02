import { useEffect, useRef, useState } from "react";

type Recording = { blob: Blob; extension: string };
type Options = { prepare: () => Promise<MediaStream>; play: () => Promise<void>; pause: () => void };

export function useSongRecorder({ prepare, play, pause }: Options) {
  const [phase, setPhase] = useState<"idle" | "countdown" | "recording">("idle");
  const [countdown, setCountdown] = useState(3);
  const [seconds, setSeconds] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [error, setError] = useState("");
  const version = useRef(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimers = () => {
    if (timer.current) clearInterval(timer.current);
    if (countdownTimer.current) clearInterval(countdownTimer.current);
    timer.current = null;
    countdownTimer.current = null;
  };

  const cancel = () => {
    version.current += 1;
    clearTimers();
    if (recorder.current?.state === "recording") recorder.current.stop();
    recorder.current = null;
    pause();
    setPhase("idle");
    setRecording(null);
    setError("");
  };

  useEffect(() => () => {
    version.current += 1;
    clearTimers();
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const stop = () => {
    clearTimers();
    pause();
    if (recorder.current?.state === "recording") recorder.current.stop();
    setPhase("idle");
  };

  const start = async () => {
    if (timer.current || countdownTimer.current || recorder.current?.state === "recording") return;
    const current = ++version.current;
    setRecording(null);
    setError("");
    setSeconds(0);
    setCountdown(3);
    setPhase("countdown");
    pause();
    try {
      if (typeof MediaRecorder === "undefined") throw new Error("Your browser doesn't support song recording. Try Chrome, Safari or Firefox.");
      const stream = await prepare();
      if (version.current !== current) return;
      const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
      const instance = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
      const chunks: Blob[] = [];
      instance.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
      instance.onstop = () => {
        if (version.current !== current) return;
        const type = instance.mimeType || mime || "audio/webm";
        const blob = new Blob(chunks, { type });
        if (blob.size) setRecording({ blob, extension: type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm" });
        recorder.current = null;
      };
      instance.onerror = () => {
        if (version.current !== current) return;
        stop();
        setError("Recording failed. Please try again.");
      };
      let remaining = 3;
      countdownTimer.current = setInterval(() => {
        remaining -= 1;
        if (remaining > 0) { setCountdown(remaining); return; }
        if (countdownTimer.current) clearInterval(countdownTimer.current);
        countdownTimer.current = null;
        recorder.current = instance;
        instance.start(250);
        setPhase("recording");
        const started = Date.now();
        timer.current = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
        void play().catch(() => {
          if (version.current !== current) return;
          stop();
          setError("The song couldn't start. Please try recording again.");
        });
      }, 1000);
    } catch (cause) {
      if (version.current !== current) return;
      clearTimers();
      setPhase("idle");
      setError(cause instanceof Error ? cause.message : "Recording couldn't start. Please try again.");
    }
  };

  return { phase, countdown, seconds, recording, error, start, stop, cancel };
}