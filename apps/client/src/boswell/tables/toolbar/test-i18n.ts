// BoswellOS databases (AGPL-3.0). Test stand-in for react-i18next: returns the English text with {{x}} filled in.
export function useTranslation() {
  const t = (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ""));
  return { t, i18n: { language: "en-US" } };
}
