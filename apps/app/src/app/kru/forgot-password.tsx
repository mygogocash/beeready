import { Redirect, useLocalSearchParams, type Href } from 'expo-router';

function withSearch(base: string, params: Record<string, string | string[] | undefined>): Href {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((item) => qs.append(k, item));
    else if (typeof v === 'string') qs.set(k, v);
  }
  const s = qs.toString();
  return (s ? `${base}?${s}` : base) as Href;
}

export default function LegacyKruRedirect() {
  const params = useLocalSearchParams();
  return <Redirect href={withSearch('/forgot-password', params)} />;
}
