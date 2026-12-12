import { Link } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable } from 'react-native';

import { T } from '../ui';

type Variant = 'primary' | 'honey' | 'ghost';

const VARIANT: Record<Variant, { box: string; text: string }> = {
  primary: { box: 'bg-navy-800 active:bg-navy-900 hover:bg-navy-700', text: 'text-white' },
  honey: { box: 'bg-honey-400 active:bg-honey-500 hover:bg-honey-300', text: 'text-navy-900' },
  ghost: { box: 'border-2 border-ink-100 bg-white active:bg-navy-50 hover:border-navy-200', text: 'text-navy-800' },
};

const SIZE = {
  sm: { box: 'min-h-11 px-4 py-1.5', text: 'text-sm' },
  md: { box: 'min-h-12 px-5 py-2', text: 'text-base' },
  lg: { box: 'min-h-14 px-5 py-3', text: 'text-lg' },
} as const;

/**
 * A link that looks like the app's Button: a real <a href> in the static HTML (crawlable, works
 * before hydration), and a client-side navigation once React is running.
 */
export function LinkButton({
  href,
  label,
  variant = 'primary',
  size = 'md',
  icon,
  className = '',
  testID,
}: {
  href: string;
  label: string;
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
  className?: string;
  testID?: string;
}) {
  const v = VARIANT[variant];
  return (
    <Link href={href} asChild>
      <Pressable
        testID={testID}
        className={`flex-row items-center justify-center gap-2 rounded-2xl ${SIZE[size].box} ${v.box} ${className}`}
      >
        <T className={`font-bold ${SIZE[size].text} ${v.text}`}>{label}</T>
        {icon}
      </Pressable>
    </Link>
  );
}

/** An inline text link (underlined, navy). External links open in a new tab. */
export function TextLink({ href, children, className = '', testID }: { href: string; children: ReactNode; className?: string; testID?: string }) {
  const external = /^https?:\/\//.test(href);
  return (
    <Link
      href={href}
      testID={testID}
      className={`font-thai font-bold text-navy-700 underline ${className}`}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
    >
      {children}
    </Link>
  );
}
