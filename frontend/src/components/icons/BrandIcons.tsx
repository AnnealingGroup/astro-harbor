import React, { useId } from "react";

interface BrandIconProps {
  size?: number;
  className?: string;
}

export const IconTashanLogo: React.FC<BrandIconProps> = ({ size = 18, className }) => {
  const uid = useId().replace(/:/g, "");
  const gL = `ts-l-${uid}`;
  const gR = `ts-r-${uid}`;
  const gS = `ts-s-${uid}`;
  const width = Math.round(size * 1.35);
  return (
    <svg
      width={width}
      height={size}
      viewBox="0 12 64 40"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gL} x1="5" y1="49" x2="25" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#14589e" />
          <stop offset="55%" stopColor="#25918d" />
          <stop offset="100%" stopColor="#69c984" />
        </linearGradient>
        <linearGradient id={gR} x1="25" y1="50" x2="59" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#125196" />
          <stop offset="52%" stopColor="#208a8c" />
          <stop offset="100%" stopColor="#62c482" />
        </linearGradient>
        <linearGradient id={gS} x1="39" y1="29" x2="51" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1a6e98" />
          <stop offset="100%" stopColor="#5ec487" />
        </linearGradient>
      </defs>
      <path d="M4.5 31.5C10.5 30 16.2 15.5 22.8 15.5C26.2 15.5 26.8 22.5 25.2 31.5H4.5Z" fill={`url(#${gL})`} opacity="0.86" />
      <path d="M4 49.5C10.5 47.6 15.8 30.5 22 30.5C25.4 30.5 25.8 38.4 24.4 49.5H4Z" fill={`url(#${gL})`} />
      <circle cx="44.8" cy="23.2" r="5.5" fill={`url(#${gS})`} />
      <path d="M47 32.5C50 24 53 19.8 56 20.8C58.6 21.7 60 27.2 61 32.5H47Z" fill={`url(#${gR})`} opacity="0.82" />
      <path d="M26.5 49.5C29.8 36 31.6 14.5 36.2 14.5C40.6 14.5 42 36.8 47.4 39.6C51 41.4 53.6 35.4 56.2 35.7C58.6 36 59.8 43 61 49.5H26.5Z" fill={`url(#${gR})`} />
      <path d="M31.6 49.5C33.4 40 34.5 25 36.8 25C39 25 40.9 39.2 45.4 43.6C49 47.2 52.4 42.4 54.8 42.8C56.5 43.1 57.5 46.5 58.2 49.5H31.6Z" fill="#ffffff" fillOpacity="0.22" />
    </svg>
  );
};

export const IconAnnealingLogo: React.FC<BrandIconProps> = ({ size = 16, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <path d="M32 6L33.5 39L5 54L32 6Z" fill="#e99569" fillOpacity="0.16" />
    <path d="M5 54L33.5 39L59 54H5Z" fill="#e99569" fillOpacity="0.28" />
    <path d="M32 6L59 54H5L32 6Z" stroke="#e99569" strokeWidth="3.6" strokeLinejoin="round" />
    <path d="M32 6L33.5 39L59 54M5 54L33.5 39L18 31" stroke="#e99569" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const IconGitHubLogo: React.FC<BrandIconProps> = ({ size = 15, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    aria-hidden="true"
  >
    <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.23-1.28-5.23-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.96 10.96 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14 0 1.54-.01 2.79-.01 3.17 0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
  </svg>
);
