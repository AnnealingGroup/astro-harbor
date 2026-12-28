import React from "react";

interface IconProps {
  className?: string;
  size?: number;
  style?: React.CSSProperties;
}

const baseProps = (size: number, className?: string, style?: React.CSSProperties) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className,
  style,
  "aria-hidden": true,
});

export const IconBrandOrbit: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="3" />
    <ellipse cx="12" cy="12" rx="9.5" ry="4.2" transform="rotate(-24 12 12)" />
    <circle cx="18.2" cy="8.4" r="1.3" fill="currentColor" stroke="none" />
  </svg>
);

export const IconCompass: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
  </svg>
);

export const IconWaveform: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M3 8h4l2 8 3-11 2.5 7 2-4H21" />
  </svg>
);

export const IconShieldCheck: React.FC<IconProps> = ({ size = 18, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <path d="M12 3l7 3v5.5c0 4.5-3 7.8-7 9.5-4-1.7-7-5-7-9.5V6l7-3z" />
    <path d="M9.2 12.2l1.9 1.9 3.7-4" />
  </svg>
);

export const IconTelescope: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 11l12-5 2.5 5.5-12 5L4 11z" />
    <path d="M16 6l3-1.2 1.2 2.8-3 1.2" />
    <path d="M11 14l-3 7M13 13l3 8M10 17h4" />
  </svg>
);

export const IconTerminal: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M7.5 9.5l3 2.5-3 2.5" />
    <path d="M12.5 14.5h4" />
  </svg>
);

export const IconSun: React.FC<IconProps> = ({ size = 17, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

export const IconMoon: React.FC<IconProps> = ({ size = 17, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M20 14.2A8 8 0 0 1 9.8 4a7.5 7.5 0 1 0 10.2 10.2z" />
  </svg>
);

export const IconChevronDown: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const IconCopy: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="9" y="9" width="11" height="11" rx="2.5" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const IconCheck: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

export const IconPlay: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <polygon points="6 4 19 12 6 20 6 4" />
  </svg>
);

export const IconUpload: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 16V4M7.5 8.5L12 4l4.5 4.5" />
    <path d="M4 17v1.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V17" />
  </svg>
);

export const IconBolt: React.FC<IconProps> = ({ size = 16, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <path d="M13 2L4.5 13.5H11l-1 8.5 8.5-11.5H12L13 2z" />
  </svg>
);

export const IconUser: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5 19.5c1.5-3.2 4-4.5 7-4.5s5.5 1.3 7 4.5" />
  </svg>
);

export const IconX: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const IconTrophy: React.FC<IconProps> = ({ size = 16, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <path d="M8 4h8v5a4 4 0 0 1-8 0V4z" />
    <path d="M8 5.5H5a1.5 1.5 0 0 0-1.5 1.5v1a3 3 0 0 0 3 3H8" />
    <path d="M16 5.5h3A1.5 1.5 0 0 1 20.5 7v1a3 3 0 0 1-3 3H16" />
    <path d="M12 13v4M8.5 20h7" />
  </svg>
);

export const IconBookOpen: React.FC<IconProps> = ({ size = 16, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H11v17H4.5A2.5 2.5 0 0 0 2 22V5.5z" />
    <path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H13v17h6.5A2.5 2.5 0 0 1 22 22V5.5z" />
  </svg>
);

export const IconCpu: React.FC<IconProps> = ({ size = 16, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <rect x="6.5" y="6.5" width="11" height="11" rx="2.2" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
    <path d="M9.5 3v3.5M14.5 3v3.5M9.5 17.5V21M14.5 17.5V21M3 9.5h3.5M3 14.5h3.5M17.5 9.5H21M17.5 14.5H21" />
  </svg>
);

export const IconLayers: React.FC<IconProps> = ({ size = 16, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <polygon points="12 3 21 8 12 13 3 8 12 3" />
    <path d="M3 12.5l9 5 9-5" />
    <path d="M3 17l9 5 9-5" />
  </svg>
);

export const IconInfo: React.FC<IconProps> = ({ size = 16, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11.2v4.8" />
    <circle cx="12" cy="8" r="0.6" fill="currentColor" stroke="none" />
  </svg>
);

export const IconChevronUp: React.FC<IconProps> = ({ size = 15, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <path d="M6 15l6-6 6 6" />
  </svg>
);

export const IconFilter: React.FC<IconProps> = ({ size = 15, className, style }) => (
  <svg {...baseProps(size, className, style)}>
    <path d="M4 5h16l-6.2 7.2v5.3l-3.6 1.8v-7.1L4 5z" />
  </svg>
);
