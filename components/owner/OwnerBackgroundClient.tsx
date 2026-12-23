"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Camera, CameraOff, Video } from "lucide-react";
import { errorName, requestCameraStream } from "@/app/owner/publish/camera/capture";
import { cameraWindow, placeBackground } from "@/app/owner/publish/camera/virtualBackground/compositor";
import { isFramed, studioPictures, usesPicture, type VirtualBackgroundSettings } from "@/app/owner/publish/camera/virtualBackground/settings";
import { useVirtualBackground } from "@/app/owner/publish/camera/virtualBackground/useVirtualBackground";
import VirtualBackgroundPanel, { AlignmentGuide } from "./VirtualBackgroundPanel";
import styles from "./OwnerBackground.module.css";

/* Background setup before a broadcast. The camera here is a private preview: no microphone, no publisher session and
   nothing sent anywhere. Choices are saved in this browser as they are made, and the camera page starts with them. */

type CameraState = "off" | "starting" | "on";
type FrameSize = { width: number; height: number };

const publishNothing = async () => undefined;
const logNothing = () => undefined;

function cameraError(error: unknown) {
  const name = errorName(error);
  if (name === "NotAllowedError" || name === "SecurityError") return "Camera permission was denied. Allow the camera for this site in your browser, then try again.";
  if (name === "NotFoundError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "The camera is in use by another app or browser tab. Close it there, then try again.";
  return "The camera could not be opened. Try again.";
}

/** The chosen picture as it will be framed, for setting up before the camera is on. */
function PicturePreview({ settings, customImage, frame }: { settings: VirtualBackgroundSettings; customImage: Blob | null; frame: FrameSize }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const custom = settings.mode === "custom" ? customImage : null;
  const pictures = studioPictures(settings.mode);
  const url = frame.height > frame.width ? pictures.portrait : pictures.landscape;

  useEffect(() => {
    let cancelled = false;
    let loaded: ImageBitmap | null = null;
    void (async () => {
      const source = custom ?? await (await fetch(url)).blob();
      loaded = await createImageBitmap(source);
      if (cancelled) loaded.close();
      else setPicture(loaded);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      setPicture(null);
      loaded?.close();
    };
  }, [custom, url]);

  useEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    // A picture that was just closed for the next one has no width, and cannot be drawn.
    if (!context || !picture?.width) return;
    const view = placeBackground(frame, picture, { offsetX: settings.offsetX, offsetY: settings.offsetY, zoom: settings.zoom });
    context.drawImage(
      picture,
      (view.centerX - view.width / 2) * picture.width,
      (view.centerY - view.height / 2) * picture.height,
      view.width * picture.width,
      view.height * picture.height,
      0, 0, frame.width, frame.height,
    );
    if (!isFramed(settings)) return;
    // Where the camera will be, once it is on.
    const { x, y, width, height, radius, border } = cameraWindow(frame, settings.frameSize);
    context.beginPath();
    context.roundRect(x + border / 2, y + border / 2, width - border, height - border, radius - border / 2);
    context.fillStyle = "#15151a";
    context.fill();
    context.lineWidth = border;
    context.strokeStyle = "#f5f5f5";
    context.stroke();
  }, [frame, picture, settings]);

  return <canvas ref={canvasRef} className={styles.layer} width={frame.width} height={frame.height} aria-hidden="true" />;
}

export default function OwnerBackgroundClient() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** Counts starts and stops, so a camera that opens after Stop or after leaving the page is closed again. */
  const attemptRef = useRef(0);
  const [camera, setCamera] = useState<CameraState>("off");
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<FrameSize>({ width: 1280, height: 720 });
  const background = useVirtualBackground({ videoRef, previewRef, mirrorPreview: true, publishTrack: publishNothing, log: logNothing });
  const { open, close, settings } = background;

  // Until the camera reports its real shape, assume a phone held upright films upright.
  useEffect(() => {
    if (window.matchMedia("(max-width: 640px) and (orientation: portrait)").matches) setFrame({ width: 720, height: 1280 });
  }, []);

  const stopCamera = useCallback(() => {
    attemptRef.current += 1;
    close();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera("off");
  }, [close]);
  useEffect(() => stopCamera, [stopCamera]);

  const startCamera = useCallback(async () => {
    const attempt = ++attemptRef.current;
    setCamera("starting");
    setError(null);
    try {
      const stream = await requestCameraStream("user", false);
      const video = videoRef.current;
      if (attempt !== attemptRef.current || !video) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (streamRef.current !== stream) return;
        stopCamera();
        setError("The camera was disconnected. Turn it on again to keep previewing.");
      });
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      await open();
      if (attempt === attemptRef.current) setCamera("on");
    } catch (startError) {
      if (attempt !== attemptRef.current) return;
      stopCamera();
      setError(cameraError(startError));
    }
  }, [open, stopCamera]);

  const hasPicture = usesPicture(settings.mode);
  const composited = background.state === "on";

  return (
    <>
          <header className="rounded-[6px] border border-white/10 bg-[#050814]/94 px-3 py-3 sm:px-4">
            <h1 className="font-headline text-[1.45rem] uppercase leading-none tracking-[0.02em] sm:text-3xl">Background</h1>
            <p className="mt-2 max-w-3xl font-body text-sm text-white/72">Choose what appears behind you and line it up before you go live. Only you can see this preview.</p>
          </header>

          <div className={styles.workspace}>
            <section className={styles.stage} aria-label="Preview">
              <div className={styles.frame} style={{ aspectRatio: `${frame.width} / ${frame.height}`, "--ratio": frame.width / frame.height } as React.CSSProperties}>
                <video
                  ref={videoRef}
                  className={`${styles.layer} ${styles.camera}`}
                  onResize={(event) => {
                    const { videoWidth: width, videoHeight: height } = event.currentTarget;
                    if (width && height) setFrame({ width, height });
                  }}
                  style={{ transform: "scaleX(-1)", visibility: camera === "on" ? "visible" : "hidden" }}
                  autoPlay
                  muted
                  playsInline
                />
                <canvas ref={previewRef} className={`${styles.layer} ${styles.camera}`} style={{ visibility: composited ? "visible" : "hidden" }} aria-hidden="true" />
                {camera !== "on" && hasPicture ? <PicturePreview settings={settings} customImage={background.customImage} frame={frame} /> : null}
                {hasPicture && !isFramed(settings) && settings.guide && (camera !== "on" || composited) ? <AlignmentGuide upright={frame.height > frame.width} guideOffset={settings.guideOffset} guideScale={settings.guideScale} /> : null}
                {camera === "on" ? null : (
                  <div className={styles.prompt}>
                    <button type="button" className={styles.primary} onClick={() => void startCamera()} disabled={camera === "starting"} aria-busy={camera === "starting"}>
                      <Camera size={18} aria-hidden="true" />{camera === "starting" ? "Starting camera…" : "Preview with my camera"}
                    </button>
                  </div>
                )}
              </div>
              <div className={styles.stageFooter}>
                <p role="status">{error ?? (camera === "on" ? "You see yourself mirrored. Viewers see you the right way round." : isFramed(settings) ? "Turn on the camera to see yourself in the frame." : "Turn on the camera to see yourself in front of the background.")}</p>
                {camera === "on" ? <button type="button" className={styles.secondary} onClick={stopCamera}><CameraOff size={16} aria-hidden="true" />Turn off camera</button> : null}
              </div>
            </section>

            <div className={styles.side}>
              <VirtualBackgroundPanel
                id="background-setup"
                settings={settings}
                state={background.state}
                notice={background.notice}
                hasCustomImage={background.customImage !== null}
                onAir={false}
                onChange={background.update}
                onChooseImage={background.chooseImage}
                onCenter={background.centerPerson}
                onRetry={background.retry}
              />
              <Link href="/owner/publish/camera" className={styles.primary}><Video size={18} aria-hidden="true" />Continue to camera</Link>
              <p className={styles.saved}>Your background and alignment are saved on this device and ready on the camera page. You are not live until you go live there.</p>
            </div>
          </div>
    </>
  );
}
