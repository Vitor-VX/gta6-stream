import { memo, type RefObject } from 'react';

interface WhepVideoSurfaceProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  className: string;
}

export const WhepVideoSurface = memo(
  function WhepVideoSurface({ videoRef, canvasRef, className }: WhepVideoSurfaceProps) {
    return (
      <>
        <canvas
          ref={canvasRef}
          className={className}
          style={{ display: 'none', objectFit: 'contain' }}
        />
        <video
          ref={videoRef}
          className={className}
          playsInline
          autoPlay
          disablePictureInPicture
        />
      </>
    );
  },
  () => true
);
