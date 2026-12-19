'use client';

import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import styles from './LiveActionRail.module.css';

/* The right-side vertical icon rail shared by the viewer room and Streamer POV: an icon over a short label. */
export default function LiveActionRail({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return <nav className={`${styles.rail} ${className}`} aria-label={label}>{children}</nav>;
}

type RailButtonProps = {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  ariaLabel?: string;
  active?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  controls?: string;
  buttonRef?: Ref<HTMLButtonElement>;
};

export function RailButton({ icon: Icon, label, onClick, ariaLabel, active = false, disabled = false, expanded, controls, buttonRef }: RailButtonProps) {
  return <button ref={buttonRef} className={`${styles.item} ${active ? styles.active : ''}`} type="button" onClick={onClick} disabled={disabled} aria-label={ariaLabel ?? label} aria-expanded={expanded} aria-controls={controls}><Icon size={26} aria-hidden="true" /><span>{label}</span></button>;
}

export function RailLink({ icon: Icon, label, href, ariaLabel }: { icon: LucideIcon; label: string; href: string; ariaLabel?: string }) {
  return <Link className={styles.item} href={href} aria-label={ariaLabel ?? label}><Icon size={26} aria-hidden="true" /><span>{label}</span></Link>;
}

/* For a rail item rendered by another component (LiveShareButton's rail variant). */
export const railItemClassName = styles.item;
