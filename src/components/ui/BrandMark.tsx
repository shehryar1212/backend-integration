import React from 'react';

interface BrandMarkProps {
  tone?: 'dark' | 'light';
  size?: 'sm' | 'md';
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  tone = 'dark',
  size = 'md',
  className = '',
}) => {
  const isLight = tone === 'light';
  const iconBox = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8';
  const textSize = size === 'sm' ? 'text-[15px]' : 'text-base';

  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      <span
        aria-hidden="true"
        className={`inline-flex ${iconBox} items-center justify-center rounded-md ${
          isLight
            ? 'bg-white/15 ring-1 ring-white/25 text-white'
            : 'bg-blue-700 text-white'
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
          <path
            d="M12 3.25L19 6.2V11.6C19 15.95 16.02 19.75 12 20.85C7.98 19.75 5 15.95 5 11.6V6.2L12 3.25Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M9.2 12.1L11.1 14L15 10.1"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span
        className={`font-display ${textSize} font-bold tracking-[-0.025em] ${
          isLight ? 'text-white' : 'text-slate-900'
        }`}
      >
        Creator Rights Manager
      </span>
    </span>
  );
};
