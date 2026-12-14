import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function IconBase({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

/** 项目：档案轮廓里沿用品牌等深线的两圈层次。 */
export function ProjectsIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3.5 7.6A2.6 2.6 0 0 1 6.1 5h2.8c.7 0 1.4.3 1.8.9l1.1 1.3h6.1a2.6 2.6 0 0 1 2.6 2.6v7.6a2.6 2.6 0 0 1-2.6 2.6H6.1a2.6 2.6 0 0 1-2.6-2.6V7.6Z" />
      <path d="M7.4 12.2c1.4-1.3 2.9-1.9 4.6-1.9s3.2.6 4.6 1.9" />
      <path d="M9.3 15.2c.9-.8 1.8-1.2 2.7-1.2s1.8.4 2.7 1.2" />
    </IconBase>
  );
}

/** 设置：两条带圆点的线性滑杆。 */
export function SettingsIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7h6M14 7h6M4 17h2M10 17h10" />
      <circle cx="12" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </IconBase>
  );
}
