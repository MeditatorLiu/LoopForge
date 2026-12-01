import React from "react";
import HarnessSelect from "../HarnessSelect";
import { useT } from "./ui";
export function Select({ label, value, options, onChange, disabled }) {
  const t = useT();
  return (
    <HarnessSelect
      ariaLabel={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      options={options.map(([value, label]) => ({ value, label }))}
      skipTranslation
      searchLabel={t("搜索选项", "Search options")}
      placeholder={t("请选择", "Select")}
      emptyLabel={t("没有匹配的选项", "No matching options")}
    />
  );
}
