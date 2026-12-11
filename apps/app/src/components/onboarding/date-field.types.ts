export interface DateFieldProps {
  /** Gregorian "YYYY-MM-DD", or "" when nothing is chosen. */
  value: string;
  /** Earliest selectable day, "YYYY-MM-DD" (today in Bangkok). */
  min: string;
  onChange: (value: string) => void;
  /** Shown in red under the field (e.g. a day in the past). */
  error?: string | null;
}
