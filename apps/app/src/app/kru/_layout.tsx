import { Stack } from 'expo-router';

/** The ครูผู้ช่วย app (the approved designs). Each page draws its own header and footer (KruPage). */
export default function KruLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FFFFFF' } }} />;
}
