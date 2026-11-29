/*
 * Icon set: every export is the matching lucide-react icon, wrapped so the
 * whole app shares the same defaults (strokeWidth 1.75, decorative unless an
 * accessible name is supplied). Export names and IconComponent are stable so
 * call sites do not change.
 *
 * lucide-react is ISC licensed, Copyright (c) Lucide Icons and Contributors.
 */
import {
  createElement,
  forwardRef,
  type ForwardRefExoticComponent,
  type RefAttributes,
  type SVGProps,
} from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Activity as LucideActivity,
  AlertCircle as LucideAlertCircle,
  AlertTriangle as LucideAlertTriangle,
  ArrowLeftRight as LucideArrowLeftRight,
  ArrowRight as LucideArrowRight,
  Bell as LucideBell,
  Box as LucideBox,
  CalendarCheck2 as LucideCalendarCheck2,
  CalendarClock as LucideCalendarClock,
  Camera as LucideCamera,
  ChartNoAxesCombined as LucideChartNoAxesCombined,
  Check as LucideCheck,
  CheckCircle2 as LucideCheckCircle2,
  ChevronDown as LucideChevronDown,
  Circle as LucideCircle,
  ClipboardCheck as LucideClipboardCheck,
  ClipboardList as LucideClipboardList,
  FileText as LucideFileText,
  Gauge as LucideGauge,
  GitBranch as LucideGitBranch,
  GitCompareArrows as LucideGitCompareArrows,
  HeartPulse as LucideHeartPulse,
  Home as LucideHome,
  Info as LucideInfo,
  ListChecks as LucideListChecks,
  LoaderCircle as LucideLoaderCircle,
  LockKeyhole as LucideLockKeyhole,
  LogOut as LucideLogOut,
  Eye as LucideEye,
  EyeOff as LucideEyeOff,
  Mail as LucideMail,
  Menu as LucideMenu,
  MessageCircle as LucideMessageCircle,
  Minus as LucideMinus,
  Palette as LucidePalette,
  PanelLeftClose as LucidePanelLeftClose,
  PanelLeftOpen as LucidePanelLeftOpen,
  Pause as LucidePause,
  Play as LucidePlay,
  Radio as LucideRadio,
  Repeat as LucideRepeat,
  Settings as LucideSettings,
  ShieldAlert as LucideShieldAlert,
  ShieldCheck as LucideShieldCheck,
  SlidersHorizontal as LucideSlidersHorizontal,
  Stethoscope as LucideStethoscope,
  TableProperties as LucideTableProperties,
  Timer as LucideTimer,
  TrendingDown as LucideTrendingDown,
  TrendingUp as LucideTrendingUp,
  Users as LucideUsers,
  Video as LucideVideo,
  X as LucideX,
  XCircle as LucideXCircle,
  ZoomIn as LucideZoomIn,
  ZoomOut as LucideZoomOut,
  RotateCcw as LucideRotateCcw,
} from 'lucide-react';

export interface IconProps extends SVGProps<SVGSVGElement> {
  /** Overrides the 24px default; any CSS size utility also works. */
  size?: number | string;
}

/** The shape every icon component in this module has. */
export type IconComponent = ForwardRefExoticComponent<
  Omit<IconProps, 'ref'> & RefAttributes<SVGSVGElement>
>;

/* Pure: lets the bundler drop icons that a chunk never imports. */
function wrap(name: string, Base: LucideIcon): IconComponent {
  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon(
    { size = 24, strokeWidth = 1.75, ...rest },
    ref,
  ) {
    /* Decorative by default; labelled icons become images. */
    const labelled =
      rest['aria-label'] != null || rest['aria-labelledby'] != null || rest.children != null;
    return createElement(Base, {
      ref,
      size,
      strokeWidth,
      focusable: 'false',
      role: labelled && rest['aria-label'] != null ? 'img' : undefined,
      'aria-hidden': labelled ? undefined : true,
      ...rest,
    } as never);
  });
  Icon.displayName = name;
  return Icon;
}

export const Activity = /*#__PURE__*/ wrap('Activity', LucideActivity);
export const AlertCircle = /*#__PURE__*/ wrap('AlertCircle', LucideAlertCircle);
export const AlertTriangle = /*#__PURE__*/ wrap('AlertTriangle', LucideAlertTriangle);
export const ArrowLeftRight = /*#__PURE__*/ wrap('ArrowLeftRight', LucideArrowLeftRight);
export const ArrowRight = /*#__PURE__*/ wrap('ArrowRight', LucideArrowRight);
export const Bell = /*#__PURE__*/ wrap('Bell', LucideBell);
export const Box = /*#__PURE__*/ wrap('Box', LucideBox);
export const CalendarCheck2 = /*#__PURE__*/ wrap('CalendarCheck2', LucideCalendarCheck2);
export const CalendarClock = /*#__PURE__*/ wrap('CalendarClock', LucideCalendarClock);
export const Camera = /*#__PURE__*/ wrap('Camera', LucideCamera);
export const ChartNoAxesCombined = /*#__PURE__*/ wrap(
  'ChartNoAxesCombined',
  LucideChartNoAxesCombined,
);
export const Check = /*#__PURE__*/ wrap('Check', LucideCheck);
export const CheckCircle2 = /*#__PURE__*/ wrap('CheckCircle2', LucideCheckCircle2);
export const ChevronDown = /*#__PURE__*/ wrap('ChevronDown', LucideChevronDown);
export const Circle = /*#__PURE__*/ wrap('Circle', LucideCircle);
export const ClipboardCheck = /*#__PURE__*/ wrap('ClipboardCheck', LucideClipboardCheck);
export const ClipboardList = /*#__PURE__*/ wrap('ClipboardList', LucideClipboardList);
export const FileText = /*#__PURE__*/ wrap('FileText', LucideFileText);
export const Gauge = /*#__PURE__*/ wrap('Gauge', LucideGauge);
export const GitBranch = /*#__PURE__*/ wrap('GitBranch', LucideGitBranch);
export const GitCompareArrows = /*#__PURE__*/ wrap('GitCompareArrows', LucideGitCompareArrows);
export const HeartPulse = /*#__PURE__*/ wrap('HeartPulse', LucideHeartPulse);
export const Home = /*#__PURE__*/ wrap('Home', LucideHome);
export const Info = /*#__PURE__*/ wrap('Info', LucideInfo);
export const ListChecks = /*#__PURE__*/ wrap('ListChecks', LucideListChecks);
export const LoaderCircle = /*#__PURE__*/ wrap('LoaderCircle', LucideLoaderCircle);
export const LockKeyhole = /*#__PURE__*/ wrap('LockKeyhole', LucideLockKeyhole);
export const LogOut = /*#__PURE__*/ wrap('LogOut', LucideLogOut);
export const Eye = /*#__PURE__*/ wrap('Eye', LucideEye);
export const EyeOff = /*#__PURE__*/ wrap('EyeOff', LucideEyeOff);
export const Radio = /*#__PURE__*/ wrap('Radio', LucideRadio);
export const Mail = /*#__PURE__*/ wrap('Mail', LucideMail);
export const Menu = /*#__PURE__*/ wrap('Menu', LucideMenu);
export const MessageCircle = /*#__PURE__*/ wrap('MessageCircle', LucideMessageCircle);
export const Minus = /*#__PURE__*/ wrap('Minus', LucideMinus);
export const Palette = /*#__PURE__*/ wrap('Palette', LucidePalette);
export const PanelLeftClose = /*#__PURE__*/ wrap('PanelLeftClose', LucidePanelLeftClose);
export const PanelLeftOpen = /*#__PURE__*/ wrap('PanelLeftOpen', LucidePanelLeftOpen);
export const Pause = /*#__PURE__*/ wrap('Pause', LucidePause);
export const Play = /*#__PURE__*/ wrap('Play', LucidePlay);
export const Repeat = /*#__PURE__*/ wrap('Repeat', LucideRepeat);
export const Settings = /*#__PURE__*/ wrap('Settings', LucideSettings);
export const ShieldAlert = /*#__PURE__*/ wrap('ShieldAlert', LucideShieldAlert);
export const ShieldCheck = /*#__PURE__*/ wrap('ShieldCheck', LucideShieldCheck);
export const SlidersHorizontal = /*#__PURE__*/ wrap('SlidersHorizontal', LucideSlidersHorizontal);
export const Stethoscope = /*#__PURE__*/ wrap('Stethoscope', LucideStethoscope);
export const TableProperties = /*#__PURE__*/ wrap('TableProperties', LucideTableProperties);
export const Timer = /*#__PURE__*/ wrap('Timer', LucideTimer);
export const TrendingDown = /*#__PURE__*/ wrap('TrendingDown', LucideTrendingDown);
export const TrendingUp = /*#__PURE__*/ wrap('TrendingUp', LucideTrendingUp);
export const Users = /*#__PURE__*/ wrap('Users', LucideUsers);
export const Video = /*#__PURE__*/ wrap('Video', LucideVideo);
export const X = /*#__PURE__*/ wrap('X', LucideX);
export const XCircle = /*#__PURE__*/ wrap('XCircle', LucideXCircle);
export const ZoomIn = /*#__PURE__*/ wrap('ZoomIn', LucideZoomIn);
export const ZoomOut = /*#__PURE__*/ wrap('ZoomOut', LucideZoomOut);
export const RotateCcw = /*#__PURE__*/ wrap('RotateCcw', LucideRotateCcw);
