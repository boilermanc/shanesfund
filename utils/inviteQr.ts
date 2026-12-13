import {
  BarcodeFormat, BinaryBitmap, ChecksumException, FormatException, HybridBinarizer,
  NotFoundException, QRCodeReader, QRCodeWriter, RGBLuminanceSource,
} from '@zxing/library';

export function drawInviteQr(canvas: HTMLCanvasElement, invite: string) {
  const bits = new QRCodeWriter().encode(invite, BarcodeFormat.QR_CODE, 0, 0, new Map());
  const scale = 8;
  canvas.width = bits.getWidth() * scale;
  canvas.height = bits.getHeight() * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot draw invite');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let y = 0; y < bits.getHeight(); y++) {
    for (let x = 0; x < bits.getWidth(); x++) {
      if (bits.get(x, y)) ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
}

export function decodeQrFrame(frame: ImageData): string | null {
  const pixels = new Int32Array(frame.data.buffer, frame.data.byteOffset, frame.width * frame.height);
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pixels, frame.width, frame.height)));
  try {
    return new QRCodeReader().decode(bitmap).getText();
  } catch (error) {
    // Blurry or incomplete frames are expected while aiming the camera.
    if (error instanceof NotFoundException || error instanceof FormatException || error instanceof ChecksumException) return null;
    throw error;
  }
}

export function scanInvite(
  video: HTMLVideoElement,
  onRead: (text: string) => void,
  onUnavailable: () => void,
): () => void {
  let stopped = false;
  let stream: MediaStream | undefined;
  let timer: number | undefined;
  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    if (video.srcObject === stream) video.srcObject = null;
    stream = undefined;
  };
  const fail = () => {
    if (stopped) return;
    stop();
    onUnavailable();
  };

  const start = async () => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return fail();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if (stopped) return stop();
    video.srcObject = stream;
    await video.play();

    const read = () => {
      if (stopped) return;
      try {
        const size = Math.min(video.videoWidth, video.videoHeight);
        if (size && video.readyState >= 2) {
          if (canvas.width !== Math.min(size, 640) || canvas.height !== canvas.width) {
            canvas.width = canvas.height = Math.min(size, 640);
          }
          ctx.drawImage(video, (video.videoWidth - size) / 2, (video.videoHeight - size) / 2,
            size, size, 0, 0, canvas.width, canvas.height);
          const text = decodeQrFrame(ctx.getImageData(0, 0, canvas.width, canvas.height));
          if (text) {
            stop();
            onRead(text);
            return;
          }
        }
        timer = window.setTimeout(read, 200);
      } catch {
        fail();
      }
    };
    read();
  };
  start().catch(fail);
  return stop;
}
