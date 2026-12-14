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

/** 关闭：两条交叉的线，用于弹窗右上角的关闭按钮。 */
export function CloseIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </IconBase>
  );
}

/** 新建：加号。 */
export function PlusIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 5v14M5 12h14" />
    </IconBase>
  );
}

/** 重试：环形箭头。 */
export function RefreshIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M20 11a8 8 0 0 0-14.6-3.5L4 9" />
      <path d="M4 4v5h5" />
      <path d="M4 13a8 8 0 0 0 14.6 3.5L20 15" />
      <path d="M20 20v-5h-5" />
    </IconBase>
  );
}

/** 成功：圆环内的对勾。 */
export function CheckCircleIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.2 12.4l2.6 2.6 5-5.2" />
    </IconBase>
  );
}

/** 失败：圆环内的感叹号。 */
export function AlertCircleIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.6v5.2" />
      <path d="M12 16.2h.01" />
    </IconBase>
  );
}
