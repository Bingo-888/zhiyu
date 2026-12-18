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

export function ArrowLeftIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </IconBase>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </IconBase>
  );
}

export function BookIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v16H7.5A2.5 2.5 0 0 0 5 21.5v-16Z" />
      <path d="M5 19A2.5 2.5 0 0 1 7.5 16.5H19" />
    </IconBase>
  );
}

export function CardsIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="4" y="6" width="13" height="15" rx="2" />
      <path d="M8 3h10a2 2 0 0 1 2 2v12" />
      <path d="M8 11h5M8 15h4" />
    </IconBase>
  );
}

export function QuizIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h5M8 16h3" />
      <path d="m15.5 15.5 1.5 1.5 2-3" />
    </IconBase>
  );
}

/** 摘录本：翻开的笔记本与左侧装订线。 */
export function ExcerptIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v16.5H7.5A2.5 2.5 0 0 0 5 22V5.5Z" />
      <path d="M8 7.5h7M8 11.5h5.5M8 15.5h7" />
      <path d="M5 19A2.5 2.5 0 0 1 7.5 16.5H19" />
    </IconBase>
  );
}

export function ChapterIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 6h14M5 12h14M5 18h8" />
      <circle cx="3" cy="6" r=".6" fill="currentColor" />
      <circle cx="3" cy="12" r=".6" fill="currentColor" />
      <circle cx="3" cy="18" r=".6" fill="currentColor" />
    </IconBase>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="5" cy="12" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="19" cy="12" r="1" fill="currentColor" />
    </IconBase>
  );
}

export function ChevronIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m7 9 5 5 5-5" />
    </IconBase>
  );
}

export function MoveUpIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </IconBase>
  );
}

export function MoveDownIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 5v14M6 13l6 6 6-6" />
    </IconBase>
  );
}

export function EditIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m4 20 4.2-1 10.1-10.1-3.2-3.2L5 15.8 4 20Z" />
      <path d="m13.7 7.1 3.2 3.2" />
    </IconBase>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.5 7h15M9 7V4.5h6V7M7 7l.8 12h8.4L17 7" />
      <path d="M10 11v4M14 11v4" />
    </IconBase>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m3 11 9-8 9 8" />
      <path d="M5.5 9.5V20h13V9.5M9.5 20v-6h5v6" />
    </IconBase>
  );
}

/** AI 助手：对话气泡内的协作星点。 */
export function AssistantIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6A2.5 2.5 0 0 1 16.5 15H11l-4.2 3.2c-.5.4-1.3 0-1.3-.7V15A2.5 2.5 0 0 1 5 12.5v-6Z" />
      <path d="m13 7.4.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6.6-1.5Z" />
    </IconBase>
  );
}

/** 外观：调色板与三枚色点。 */
export function PaletteIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17h1.2a2.1 2.1 0 0 0 1.5-3.6 1.3 1.3 0 0 1 .9-2.2H18a2.5 2.5 0 0 0 2.5-2.5A8.6 8.6 0 0 0 12 3.5Z" />
      <circle cx="7.8" cy="10.2" r="1" fill="currentColor" stroke="none" />
      <circle cx="11.3" cy="7.3" r="1" fill="currentColor" stroke="none" />
      <circle cx="15.2" cy="8.7" r="1" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

/** 本地存储：叠放的存储层与容量线。 */
export function StorageIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <ellipse cx="12" cy="6.5" rx="7.5" ry="3" />
      <path d="M4.5 6.5v5c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-5" />
      <path d="M4.5 11.5v5c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-5" />
    </IconBase>
  );
}

/** 关于与许可：信息圆环。 */
export function InfoIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 10.8v5.1" />
      <path d="M12 7.8h.01" />
    </IconBase>
  );
}
