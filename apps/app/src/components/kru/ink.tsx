import type { ReactNode } from 'react';
import { View } from 'react-native';

/** Placeholder until the iPad ink layer lands (see ink.web.tsx): no writing mode off the web. */
export function LessonInk({ children }: { userId: string; lessonId: string; title?: string; writing: boolean; onWritingChange: (on: boolean) => void; children: ReactNode }) {
  return <View className="gap-6">{children}</View>;
}
