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
  CalendarDays as LucideCalendarDays,
  Camera as LucideCamera,
  ChartNoAxesCombined as LucideChartNoAxesCombined,
  Check as LucideCheck,
  CheckCircle2 as LucideCheckCircle2,
  ChevronDown as LucideChevronDown,
  Circle as LucideCircle,
  ClipboardCheck as LucideClipboardCheck,
  ClipboardList as LucideClipboardList,
  CreditCard as LucideCreditCard,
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

export const Activity = wrap('Activity', LucideActivity);
export const AlertCircle = wrap('AlertCircle', LucideAlertCircle);
export const AlertTriangle = wrap('AlertTriangle', LucideAlertTriangle);
export const ArrowLeftRight = wrap('ArrowLeftRight', LucideArrowLeftRight);
export const ArrowRight = wrap('ArrowRight', LucideArrowRight);
export const Bell = wrap('Bell', LucideBell);
export const Box = wrap('Box', LucideBox);
export const CalendarCheck2 = wrap('CalendarCheck2', LucideCalendarCheck2);
export const CalendarClock = wrap('CalendarClock', LucideCalendarClock);
export const CalendarDays = wrap('CalendarDays', LucideCalendarDays);
export const Camera = wrap('Camera', LucideCamera);
export const ChartNoAxesCombined = wrap('ChartNoAxesCombined', LucideChartNoAxesCombined);
export const Check = wrap('Check', LucideCheck);
export const CheckCircle2 = wrap('CheckCircle2', LucideCheckCircle2);
export const ChevronDown = wrap('ChevronDown', LucideChevronDown);
export const Circle = wrap('Circle', LucideCircle);
export const ClipboardCheck = wrap('ClipboardCheck', LucideClipboardCheck);
export const ClipboardList = wrap('ClipboardList', LucideClipboardList);
export const CreditCard = wrap('CreditCard', LucideCreditCard);
export const FileText = wrap('FileText', LucideFileText);
export const Gauge = wrap('Gauge', LucideGauge);
export const GitBranch = wrap('GitBranch', LucideGitBranch);
export const GitCompareArrows = wrap('GitCompareArrows', LucideGitCompareArrows);
export const HeartPulse = wrap('HeartPulse', LucideHeartPulse);
export const Home = wrap('Home', LucideHome);
export const Info = wrap('Info', LucideInfo);
export const ListChecks = wrap('ListChecks', LucideListChecks);
export const LoaderCircle = wrap('LoaderCircle', LucideLoaderCircle);
export const LockKeyhole = wrap('LockKeyhole', LucideLockKeyhole);
export const LogOut = wrap('LogOut', LucideLogOut);
export const Eye = wrap('Eye', LucideEye);
export const EyeOff = wrap('EyeOff', LucideEyeOff);
export const Mail = wrap('Mail', LucideMail);
export const Menu = wrap('Menu', LucideMenu);
export const MessageCircle = wrap('MessageCircle', LucideMessageCircle);
export const Minus = wrap('Minus', LucideMinus);
export const Palette = wrap('Palette', LucidePalette);
export const PanelLeftClose = wrap('PanelLeftClose', LucidePanelLeftClose);
export const PanelLeftOpen = wrap('PanelLeftOpen', LucidePanelLeftOpen);
export const Pause = wrap('Pause', LucidePause);
export const Play = wrap('Play', LucidePlay);
export const Radio = wrap('Radio', LucideRadio);
export const Repeat = wrap('Repeat', LucideRepeat);
export const Settings = wrap('Settings', LucideSettings);
export const ShieldAlert = wrap('ShieldAlert', LucideShieldAlert);
export const ShieldCheck = wrap('ShieldCheck', LucideShieldCheck);
export const SlidersHorizontal = wrap('SlidersHorizontal', LucideSlidersHorizontal);
export const Stethoscope = wrap('Stethoscope', LucideStethoscope);
export const TableProperties = wrap('TableProperties', LucideTableProperties);
export const Timer = wrap('Timer', LucideTimer);
export const TrendingDown = wrap('TrendingDown', LucideTrendingDown);
export const TrendingUp = wrap('TrendingUp', LucideTrendingUp);
export const Users = wrap('Users', LucideUsers);
export const Video = wrap('Video', LucideVideo);
export const X = wrap('X', LucideX);
export const XCircle = wrap('XCircle', LucideXCircle);
export const ZoomIn = wrap('ZoomIn', LucideZoomIn);
export const ZoomOut = wrap('ZoomOut', LucideZoomOut);
export const RotateCcw = wrap('RotateCcw', LucideRotateCcw);
