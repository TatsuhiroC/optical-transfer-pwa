type FocusCapabilities = MediaTrackCapabilities & { focusMode?: string[] };
type FocusConstraint = MediaTrackConstraintSet & { focusMode: string };

export async function openCamera(
  media: MediaDevices, deviceId: string, width: number, fps: number, signal: AbortSignal,
): Promise<MediaStream> {
  const base: MediaTrackConstraints = {
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment" }),
    width: { ideal: width },
    height: { ideal: Math.round(width * 3 / 4) },
  };
  let stream: MediaStream;
  try {
    stream = await media.getUserMedia({ audio: false, video: { ...base, frameRate: { exact: fps } } });
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof DOMException) || error.name !== "OverconstrainedError") throw error;
    stream = await media.getUserMedia({ audio: false, video: { ...base, frameRate: { ideal: fps } } });
  }
  if (signal.aborted) {
    stream.getTracks().forEach(track => track.stop());
    signal.throwIfAborted();
  }
  return stream;
}

export async function enableContinuousFocus(track: MediaStreamTrack | undefined): Promise<void> {
  if (!track) return;
  try {
    const caps: FocusCapabilities | undefined = track.getCapabilities?.();
    if (!caps?.focusMode?.includes("continuous")) return;
    const config: FocusConstraint = { focusMode: "continuous" };
    await track.applyConstraints({ advanced: [config] });
  } catch {
    // Fixed-focus and partially supported lenses can still be used normally.
  }
}
