import { ActivityIndicator, Pressable, Text, type PressableProps, type TextProps, View } from 'react-native';

/** Thai-first text. All UI text goes through this so the Thai font and colour are consistent. */
export function T({ className = '', ...props }: TextProps & { className?: string }) {
  return <Text className={`font-thai text-ink-900 ${className}`} {...props} />;
}

type ButtonProps = PressableProps & {
  className?: string;
  label: string;
  variant?: 'primary' | 'line' | 'ghost';
  busy?: boolean;
};

const VARIANT: Record<NonNullable<ButtonProps['variant']>, { box: string; text: string }> = {
  primary: { box: 'bg-honey-400 active:bg-honey-500', text: 'text-ink-900' },
  line: { box: 'bg-line active:opacity-80', text: 'text-white' },
  ghost: { box: 'bg-transparent border border-ink-500/30 active:bg-honey-50', text: 'text-ink-700' },
};

/** React 19: `ref` arrives as a normal prop (Link asChild relies on it) and is spread onto Pressable. */
export function Button({ className = '', label, variant = 'primary', busy, disabled, ...props }: ButtonProps) {
  const v = VARIANT[variant];
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || busy}
      className={`min-h-12 flex-row items-center justify-center rounded-xl px-5 py-3 ${v.box} ${
        disabled ? 'opacity-50' : ''
      } ${className}`}
      {...props}
    >
      {busy ? <ActivityIndicator color="#1D1B16" /> : null}
      <T className={`text-base font-bold ${v.text} ${busy ? 'ml-2' : ''}`}>{label}</T>
    </Pressable>
  );
}

export function Card({
  className = '',
  children,
  testID,
}: {
  className?: string;
  children: React.ReactNode;
  testID?: string;
}) {
  return (
    <View testID={testID} className={`rounded-2xl bg-white p-5 shadow-sm ${className}`}>
      {children}
    </View>
  );
}
