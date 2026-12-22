"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { sendProof } from "@/app/actions";

/** Live camera only. There is no file picker, so an old photo can't be chosen from the library. */
export function Camera({ enrolmentId, taskId, day, codeWord, guide }: { enrolmentId: string; taskId: string; day: number; codeWord: string; guide: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const stop = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    setLive(false);
  };
  // Runs once the video element exists, however long the page takes to draw it.
  useEffect(() => {
    if (live && video.current) video.current.srcObject = stream.current;
  }, [live]);
  useEffect(() => () => stream.current?.getTracks().forEach((track) => track.stop()), []);
  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

  const open = async () => {
    setError(null);
    setShot(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
      setLive(true);
    } catch {
      setError("The camera didn't open. Allow camera access for this site in your browser settings, then try again.");
    }
  };

  const take = () => {
    const source = video.current;
    if (!source?.videoWidth) return;
    const scale = Math.min(1, 1280 / Math.max(source.videoWidth, source.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(source.videoWidth * scale);
    canvas.height = Math.round(source.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return setError("That didn't work. Take it again.");
        setShot({ blob, url: URL.createObjectURL(blob) });
        stop();
      },
      "image/jpeg",
      0.85,
    );
  };

  const send = () => {
    if (!shot) return;
    const data = new FormData();
    data.set("enrolmentId", enrolmentId);
    data.set("taskId", taskId);
    data.set("day", String(day));
    data.set("photo", shot.blob, "proof.jpg");
    start(async () => {
      const result = await sendProof(data);
      if (result?.error) setError(result.error);
    });
  };

  return (
    <div className="proof">
      <p>Write these words on paper and get them in the photo:</p>
      <p className="code">{codeWord}</p>
      <p className="soft">{guide}</p>
      {live && (
        <div className="camera">
          <video ref={video} autoPlay playsInline muted aria-label="Camera preview" />
        </div>
      )}
      {shot && (
        <div className="camera">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, never fetched */}
          <img src={shot.url} alt="The photo you just took" />
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        {!live && !shot && <button type="button" className="button" onClick={open}>Open camera</button>}
        {live && <button type="button" className="button" onClick={take}>Take photo</button>}
        {shot && (
          <>
            <button type="button" className="button" onClick={send} disabled={pending}>{pending ? "Checking…" : "Send proof"}</button>
            <button type="button" className="button plain" onClick={open} disabled={pending}>Take it again</button>
          </>
        )}
      </div>
    </div>
  );
}
