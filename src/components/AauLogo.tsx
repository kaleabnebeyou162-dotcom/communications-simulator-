import React from 'react';

interface AauLogoProps {
  size?: number;
  logoSrc?: string;
  alt?: string;
  className?: string;
}

/**
 * Addis Ababa University official crest display (with SVG fallback if no image path is set).
 */
export const AauLogo: React.FC<AauLogoProps> = ({
  size = 48,
  logoSrc,
  alt = 'Addis Ababa University Logo',
  className = '',
}) => {
  if (logoSrc) {
    return (
      <img
        src={logoSrc}
        alt={alt}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className={`rounded-full object-contain shrink-0 select-none ${className}`}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={alt}
      className={`shrink-0 ${className}`}
    >
      <circle cx="32" cy="32" r="30" fill="#FFFFFF" stroke="#0284C7" strokeWidth="2.2" />
      <text
        x="32"
        y="35"
        textAnchor="middle"
        fill="#0284C7"
        fontSize="12"
        fontFamily="JetBrains Mono, monospace"
        fontWeight="700"
      >
        AAU
      </text>
    </svg>
  );
};
