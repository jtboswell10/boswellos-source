// BoswellOS databases (AGPL-3.0).
// Pure conversion of stored cell values when a column changes type.
import {
  newShortId,
  optionsOf,
  parseNumberText,
  splitNames,
  textToValue,
  valueToNames,
  valueToText,
  validateCell,
} from './column-types';
import {
  ColumnType,
  LIMITS,
  OPTION_COLORS,
  OptionColor,
  SelectOption,
  TypeOptions,
} from './tables.types';

export interface ConvertItem {
  id: string;
  value: unknown;
}
export interface ConvertOutcome {
  id: string;
  /** The new stored value, or null when the cell ends up empty. */
  value: unknown | null;
  /** True when the cell lost information: cleared, or kept in a reduced form. */
  lost: boolean;
}
export interface ConvertResult {
  /** Type options of the target column, with any options created on the way. */
  typeOptions: TypeOptions;
  results: ConvertOutcome[];
  lost: number;
}

export function convertCells(
  from: { type: ColumnType; typeOptions: TypeOptions },
  to: { type: ColumnType; typeOptions: TypeOptions },
  items: ConvertItem[],
): ConvertResult {
  const toSelectLike = to.type === 'select' || to.type === 'multiSelect';
  const options: SelectOption[] = toSelectLike
    ? optionsOf(to.typeOptions).map((o) => ({ ...o }))
    : [];
  const taken = new Set(options.map((o) => o.id));

  // Set when a value only fits after losing something (a name cut short, a
  // second chosen option dropped). Reset for every cell.
  let lossy = false;

  const optionIdForName = (name: string): string | null => {
    const trimmed = name.trim();
    if (trimmed.length > LIMITS.maxNameLength) lossy = true;
    const clean = trimmed.slice(0, LIMITS.maxNameLength);
    if (!clean) return null;
    const hit = options.find((o) => o.name.toLowerCase() === clean.toLowerCase());
    if (hit) return hit.id;
    if (options.length >= LIMITS.maxOptions) return null;
    const color = OPTION_COLORS[options.length % OPTION_COLORS.length] as OptionColor;
    const opt = { id: newShortId(taken), name: clean, color };
    options.push(opt);
    return opt.id;
  };

  const convertOne = (value: unknown): unknown | undefined => {
    if (from.type === 'page') return to.type === 'page' ? value : undefined;
    if (to.type === 'page') return undefined;

    if (toSelectLike) {
      let names: string[];
      if (from.type === 'select' || from.type === 'multiSelect') {
        names = valueToNames(from.type, value, from.typeOptions);
      } else {
        const text = valueToText(from.type, value, from.typeOptions);
        names = !text
          ? []
          : to.type === 'multiSelect' && from.type === 'text'
            ? splitNames(text)
            : [text.trim()].filter(Boolean);
      }
      const ids: string[] = [];
      for (const n of names) {
        const id = optionIdForName(n);
        if (id && !ids.includes(id)) ids.push(id);
      }
      if (!ids.length) return undefined;
      if (to.type === 'select' && ids.length > 1) lossy = true;
      return to.type === 'select' ? ids[0] : ids;
    }

    if (from.type === to.type) {
      const r = validateCell({ id: 'x', name: 'x', type: to.type, typeOptions: to.typeOptions }, value);
      return r.ok && r.value !== null ? r.value : undefined;
    }

    if (to.type === 'number' && from.type === 'checkbox') return value === true ? 1 : value === false ? 0 : undefined;
    if (to.type === 'checkbox' && from.type === 'number') {
      return value === 1 ? true : value === 0 ? false : undefined;
    }

    const text = valueToText(from.type, value, from.typeOptions);
    if (text === null) return undefined;
    if (to.type === 'number') return parseNumberText(text);
    return textToValue(to.type, text);
  };

  const results: ConvertOutcome[] = [];
  let lost = 0;
  for (const item of items) {
    if (item.value === null || item.value === undefined) {
      results.push({ id: item.id, value: null, lost: false });
      continue;
    }
    lossy = false;
    const out = convertOne(item.value);
    if (out === undefined) {
      lost++;
      results.push({ id: item.id, value: null, lost: true });
    } else if (lossy) {
      // Kept (first option, shortened name) but information went missing:
      // counted so the caller can refuse without force.
      lost++;
      results.push({ id: item.id, value: out, lost: true });
    } else {
      results.push({ id: item.id, value: out, lost: false });
    }
  }

  return {
    typeOptions: toSelectLike ? { options } : to.typeOptions,
    results,
    lost,
  };
}
