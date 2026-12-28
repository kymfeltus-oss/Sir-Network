"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RecordingAudio } from "./recordingAudio";

/* Local recording of the camera broadcast on the host's own device (MediaRecorder). Nothing is uploaded: when
   recording stops, the file is offered as a download. Flipping the camera starts a new part, because a
   recorder cannot switch to a different camera mid-file; each part is its own file. A change of sound alone (the
   soundboard) stays in the same file. */

export type SavedRecording = { url: string; name: string; bytes: number; saved: boolean };

const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      // isTypeSupported can throw on very old engines; try the next one.
    }
  }
  return "";
}

function fileStamp(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function recordingSupported() {
  return pickMimeType() !== null;
}

export function useLocalRecording() {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const stopWaitersRef = useRef<Array<() => void>>([]);
  const sessionStampRef = useRef<string | null>(null);
  const partRef = useRef(0);
  /** What the page sends out now, also while a part is being closed. */
  const streamRef = useRef<MediaStream | null>(null);
  /** The recording's sound; null when this browser cannot mix it, and then a change of sound starts a new part. */
  const audioRef = useRef<RecordingAudio | null>(null);
  const urlsRef = useRef<string[]>([]);
  const [recording, setRecording] = useState(false);
  const [bytes, setBytes] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [files, setFiles] = useState<SavedRecording[]>([]);
  const [error, setError] = useState<string | null>(null);

  const startPart = useCallback((stream: MediaStream) => {
    const mimeType = pickMimeType();
    if (mimeType === null) {
      setError("This browser cannot record video.");
      return false;
    }
    let recorder: MediaRecorder;
    try {
      // A copy of the stream: later changes to the page's own stream never break this file.
      recorder = new MediaRecorder(new MediaStream(stream.getTracks()), {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 2_500_000,
        audioBitsPerSecond: 128_000,
      });
    } catch (recorderError) {
      setError(recorderError instanceof Error ? recorderError.message : "Recording could not start.");
      return false;
    }
    chunksRef.current = [];
    partRef.current += 1;
    const part = partRef.current;
    sessionStampRef.current ??= fileStamp(new Date());
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
        setBytes((total) => total + event.data.size);
      }
    };
    recorder.onstop = () => {
      const chunks = chunksRef.current;
      chunksRef.current = [];
      if (recorderRef.current === recorder) recorderRef.current = null;
      const type = recorder.mimeType || mimeType || "video/webm";
      if (chunks.length > 0) {
        const blob = new Blob(chunks, { type });
        const url = URL.createObjectURL(blob);
        urlsRef.current.push(url);
        const extension = type.includes("mp4") ? "mp4" : "webm";
        const name = `sir-live-${sessionStampRef.current}${part > 1 ? `-part${part}` : ""}.${extension}`;
        setFiles((list) => [...list, { url, name, bytes: blob.size, saved: false }]);
      }
      stopWaitersRef.current.splice(0).forEach((resolve) => resolve());
    };
    recorder.onerror = () => {
      setError("Recording stopped because of a device error. What was recorded so far is kept.");
      if (recorder.state !== "inactive") recorder.stop();
    };
    recorder.start(1_000);
    recorderRef.current = recorder;
    return true;
  }, []);

  const stopPart = useCallback(() => new Promise<void>((resolve) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      resolve();
      return;
    }
    stopWaitersRef.current.push(resolve);
    recorder.stop();
  }), []);

  const closeAudio = useCallback(() => {
    audioRef.current?.close();
    audioRef.current = null;
  }, []);

  /** What goes into the file: the picture that is sent, with the recording's own sound. */
  const recorded = useCallback(() => {
    const stream = streamRef.current ?? new MediaStream();
    return audioRef.current ? new MediaStream([...stream.getVideoTracks(), audioRef.current.track]) : stream;
  }, []);

  /** Closes the current file and goes on in a new one. */
  const nextPart = useCallback(async () => {
    if (!recorderRef.current) return;
    await stopPart();
    // Two changes at once: the other one has gone on already, with what is sent now.
    if (recorderRef.current) return;
    if (!startPart(recorded())) {
      closeAudio();
      setRecording(false);
      setStartedAt(null);
    }
  }, [closeAudio, recorded, startPart, stopPart]);

  const start = useCallback((stream: MediaStream) => {
    if (recorderRef.current) return;
    streamRef.current = stream;
    closeAudio();
    const [sound] = stream.getAudioTracks();
    if (sound) {
      try {
        const audio = new RecordingAudio(sound, () => {
          if (audioRef.current !== audio) return;
          audioRef.current = null;
          void nextPart();
        });
        audioRef.current = audio;
      } catch { /* The page's own track is recorded instead. */ }
    }
    setError(null);
    setBytes(0);
    partRef.current = 0;
    sessionStampRef.current = null;
    if (startPart(recorded())) {
      setRecording(true);
      setStartedAt(Date.now());
    } else closeAudio();
  }, [closeAudio, nextPart, recorded, startPart]);

  const stop = useCallback(async () => {
    await stopPart();
    closeAudio();
    setRecording(false);
    setStartedAt(null);
  }, [closeAudio, stopPart]);

  /** What is sent has changed. Another picture (camera flip) goes on in a new part; another sound stays in this one. */
  const continueWith = useCallback(async (stream: MediaStream) => {
    const samePicture = streamRef.current?.getVideoTracks()[0] === stream.getVideoTracks()[0];
    streamRef.current = stream;
    const [sound] = stream.getAudioTracks();
    if (audioRef.current && sound) {
      try { audioRef.current.use(sound); } catch { closeAudio(); }
      if (samePicture && audioRef.current) return;
    }
    await nextPart();
  }, [closeAudio, nextPart]);

  const markSaved = useCallback((url: string) => {
    setFiles((list) => list.map((file) => (file.url === url ? { ...file, saved: true } : file)));
  }, []);

  const dismiss = useCallback(() => {
    urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    urlsRef.current = [];
    setFiles([]);
  }, []);

  // Leaving the page while recording, or with a file never saved, loses it: ask first.
  const unsaved = recording || files.some((file) => !file.saved);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  useEffect(() => () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    audioRef.current?.close();
  }, []);

  return { recording, bytes, startedAt, files, error, start, stop, continueWith, markSaved, dismiss };
}
