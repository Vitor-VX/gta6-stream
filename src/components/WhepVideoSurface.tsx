import { memo, type RefObject } from 'react';

interface WhepVideoSurfaceProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  className: string;
}

export const WhepVideoSurface = memo(
  function WhepVideoSurface({ videoRef, className }: WhepVideoSurfaceProps) {
    return (
      <video
        ref={videoRef}
        className={className}
        playsInline
        autoPlay
        disablePictureInPicture
      />
    );
  },
  () => true
);
