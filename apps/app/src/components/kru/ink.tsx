import type { ReactNode } from 'react';
import { View } from 'react-native';

/** Placeholder until the iPad ink layer lands (see ink.web.tsx). */
export function LessonInk({ children }: { userId: string; lessonId: string; children: ReactNode }) {
  return <View className="gap-6">{children}</View>;
}
