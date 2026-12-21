/**
 * A คำนวณ line where an equation never breaks in the middle on a phone: spaces inside each
 * equation ("83 − 66 = 17") become non-breaking, so lines wrap only between equations.
 */
export function keepEquations(line: string): string {
  return line
    .split(/(,\s+|:\s+)/)
    .map((part) => (/[=+−×÷]/.test(part) ? part.replace(/ /g, '\u00A0') : part))
    .join('');
}
