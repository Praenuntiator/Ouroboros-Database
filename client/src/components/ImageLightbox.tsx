import { useEffect } from 'react';
import { X } from 'lucide-react';

export interface LightboxImage {
  src: string;
  alt: string;
  caption?: string;
}

interface ImageLightboxProps {
  image: LightboxImage | null;
  onClose: () => void;
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
  useEffect(() => {
    if (!image) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [image, onClose]);

  if (!image) return null;

  const captionText = (image.caption || image.alt || 'Archive Plate').trim();

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Archive plate: ${captionText}`}
        className="lightbox-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lightbox-header">
          <span>OPTICAL PLATE INSPECTION</span>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={onClose}
            aria-label="Close image viewer"
            title="Close (Esc)"
          >
            <X size={13} />
          </button>
        </div>

        <div className="lightbox-body">
          <img src={image.src} alt={image.alt || captionText} className="lightbox-img" />
          <div className="lightbox-caption">{captionText}</div>
        </div>
      </div>
    </div>
  );
}
