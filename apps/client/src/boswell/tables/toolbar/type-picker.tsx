// BoswellOS databases (AGPL-3.0).
import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { PropertyType } from "../types";
import { PROPERTY_TYPE_META, TYPE_ORDER } from "./property-types";
import classes from "./toolbar.module.css";

interface Props {
  name: string; // radio group name, unique per use
  value: PropertyType;
  onChange: (type: PropertyType) => void;
  legend: string;
  exclude?: PropertyType[];
}

/** A list of radio rows: icon, name and a one-line description for each column type. */
export function TypePicker({ name, value, onChange, legend, exclude = [] }: Props) {
  const { t } = useTranslation();
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend className={classes.visuallyHidden}>{legend}</legend>
      <div className={classes.typeList}>
        {TYPE_ORDER.filter((type) => !exclude.includes(type)).map((type) => {
          const meta = PROPERTY_TYPE_META[type];
          const selected = type === value;
          return (
            <label key={type} className={`${classes.typeItem} ${selected ? classes.typeItemSelected : ""}`}>
              <input
                type="radio"
                name={name}
                value={type}
                checked={selected}
                className={classes.visuallyHidden}
                onChange={() => onChange(type)}
              />
              <meta.Icon size={18} />
              <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <Text size="sm" fw={500}>
                  {t(meta.label)}
                </Text>
                <Text size="xs" c="dimmed">
                  {t(meta.description)}
                </Text>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
