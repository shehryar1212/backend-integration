import React, { useState } from 'react';
import { Film, Image as ImageIcon } from 'lucide-react';
import { ContentType } from '../../types/domain';

interface AssetThumbnailProps {
  src?: string;
  alt: string;
  contentType: ContentType;
  className?: string;
}

export const AssetThumbnail: React.FC<AssetThumbnailProps> = ({
  src,
  alt,
  contentType,
  className = 'h-36 w-full',
}) => {
  const [hasError, setHasError] = useState(false);

  if (!src || hasError) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-100 text-slate-400 border border-slate-200 ${className}`}
        aria-label={alt}
      >
        {contentType === 'video' ? (
          <Film className="h-6 w-6 stroke-[1.5]" />
        ) : (
          <ImageIcon className="h-6 w-6 stroke-[1.5]" />
        )}
        <span className="mt-1.5 text-[11px] font-medium text-slate-500 uppercase tracking-wider">
          {contentType}
        </span>
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-slate-100 ${className}`}>
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className="h-full w-full object-cover"
      />
    </div>
  );
};
