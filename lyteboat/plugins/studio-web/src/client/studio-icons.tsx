/**
 * The Studio's inline icons: a 24×24 view box and a 1.8 stroke unless one says
 * otherwise, `currentColor`, hidden from assistive technology.
 * @module @lyteboat/studio-web/client/studio-icons
 */

import type { SVGProps } from 'react'

type StudioIconProps = SVGProps<SVGSVGElement>

function StudioIconBase(props: StudioIconProps) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
      width="20"
      {...props}
    />
  )
}

export function SearchIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </StudioIconBase>
  )
}

export function PlusIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </StudioIconBase>
  )
}

export function RefreshIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M20 6v5h-5" />
      <path d="M4 18v-5h5" />
      <path d="M19 11a7 7 0 0 0-12-3l-2 3" />
      <path d="M5 13a7 7 0 0 0 12 3l2-3" />
    </StudioIconBase>
  )
}

export function LogoutIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </StudioIconBase>
  )
}

/** The sail over its hull line, which sits at (16, 25) in the 32-unit box; a surface recolors it through `--accent` and `--ink`. */
export function LyteboatMarkIcon(props: StudioIconProps) {
  return (
    <svg aria-hidden="true" fill="none" height="20" viewBox="0 0 32 32" width="20" {...props}>
      <path
        d="M22 4.5V20H10Z"
        fill="var(--accent)"
        stroke="var(--accent)"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
      <path d="M5.5 25H26.5" stroke="var(--ink)" strokeLinecap="round" strokeWidth="2.4" />
    </svg>
  )
}

export function ChevronRightIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m9 6 6 6-6 6" />
    </StudioIconBase>
  )
}

export function CopyIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <rect height="11" rx="2" width="11" x="9" y="9" />
      <path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" />
    </StudioIconBase>
  )
}

export function ExpandIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M8 3H3v5" />
      <path d="M16 3h5v5" />
      <path d="M21 16v5h-5" />
      <path d="M3 16v5h5" />
      <path d="m3 8 6-5" />
      <path d="m15 3 6 5" />
      <path d="m21 16-6 5" />
      <path d="m9 21-6-5" />
    </StudioIconBase>
  )
}

export function CloseIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m6 6 12 12" />
      <path d="M18 6 6 18" />
    </StudioIconBase>
  )
}

export function SendIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </StudioIconBase>
  )
}

export function SunIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </StudioIconBase>
  )
}

export function MoonIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
    </StudioIconBase>
  )
}

export function DownloadIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </StudioIconBase>
  )
}

export function BeakerIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M9 3h6" />
      <path d="M10 3v6.5L4.5 18a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3" />
      <path d="M7.5 14h9" />
    </StudioIconBase>
  )
}

export function CheckIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m4 12 5 5L20 6" />
    </StudioIconBase>
  )
}

export function MoreIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </StudioIconBase>
  )
}

/** The top bar's system entry; drawn on a 20-unit canvas with a thinner stroke. */
export function GearIcon(props: StudioIconProps) {
  return (
    <StudioIconBase strokeWidth="1.4" viewBox="0 0 20 20" {...props}>
      <path d="M8.6 2.6h2.8l.35 2.1 1.5.87 1.95-.83 1.4 2.42-1.6 1.42v1.74l1.6 1.42-1.4 2.42-1.95-.83-1.5.87-.35 2.1H8.6l-.35-2.1-1.5-.87-1.95.83-1.4-2.42 1.6-1.42V9.13l-1.6-1.42 1.4-2.42 1.95.83 1.5-.87.35-2.1Z" />
      <circle cx="10" cy="10" r="2.4" />
    </StudioIconBase>
  )
}

export function ChatIcon(props: StudioIconProps) {
  return (
    <StudioIconBase strokeWidth="1.4" viewBox="0 0 20 20" {...props}>
      <path d="M3.5 5.5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-3.5 3v-3a2 2 0 0 1-2-2Z" />
    </StudioIconBase>
  )
}

export function ChevronsRightIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m6 17 5-5-5-5" />
      <path d="m13 17 5-5-5-5" />
    </StudioIconBase>
  )
}

export function FilterIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M4 5h16l-6 7.5V19l-4-2v-4.5Z" />
    </StudioIconBase>
  )
}

export function ExternalLinkIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M14 4h6v6" />
      <path d="M20 4 11 13" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </StudioIconBase>
  )
}

export function InfoIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </StudioIconBase>
  )
}

export function ReviewIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m8 11 2 2 4-4" />
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </StudioIconBase>
  )
}

export function ExpandAllIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m7 15 5 5 5-5" />
      <path d="m7 9 5-5 5 5" />
    </StudioIconBase>
  )
}

export function CollapseAllIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m7 20 5-5 5 5" />
      <path d="m7 4 5 5 5-5" />
    </StudioIconBase>
  )
}

export function RawRecordIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1" />
      <path d="M16 21h1a2 2 0 0 0 2-2v-5a2 2 0 0 1 2-2 2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />
    </StudioIconBase>
  )
}

export function SparkIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
      <path d="m5 17 1 3" />
      <path d="m18 16 1 3" />
    </StudioIconBase>
  )
}

export function PlayIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M6 4v16l14-8z" fill="currentColor" stroke="none" />
    </StudioIconBase>
  )
}

export function HistoryIcon(props: StudioIconProps) {
  return (
    <StudioIconBase {...props}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </StudioIconBase>
  )
}
