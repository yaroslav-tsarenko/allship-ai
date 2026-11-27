"use client";

import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip } from "@/components/ui/chip";
import { SelectField } from "@/components/ui/select-field";
import { Switch } from "@/components/ui/switch";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { US_STATES } from "@/features/loads/states";
import { loadCategories, type LoadCategory } from "@/server/db/schema/enums";
import { humanize } from "./format";
import { parseList } from "./carrier-schema";

export type CompanyDraft = {
  legalName: string;
  dbaName: string;
  usdotNumber: string;
  mcNumber: string;
  phone: string;
  website: string;
  yearsInBusiness: string;
  serviceStates: string[];
  categories: LoadCategory[];
  equipment: string;
  about: string;
  fmcsaStatus: string;
  instantQuotes: boolean;
  instantQuoteMinMiles: string;
  instantQuoteMaxMiles: string;
  hidden: boolean;
};

export const blankCompany: CompanyDraft = {
  legalName: "",
  dbaName: "",
  usdotNumber: "",
  mcNumber: "",
  phone: "",
  website: "",
  yearsInBusiness: "",
  serviceStates: [],
  categories: [],
  equipment: "",
  about: "",
  fmcsaStatus: "manual_review",
  instantQuotes: false,
  instantQuoteMinMiles: "0",
  instantQuoteMaxMiles: "3500",
  hidden: false,
};

export type FieldErrors = Record<string, string | undefined>;

const whole = (v: string) => (v.trim() === "" ? NaN : Number(v.trim()));

export function companyPayload(d: CompanyDraft) {
  return {
    legalName: d.legalName,
    dbaName: d.dbaName,
    usdotNumber: d.usdotNumber,
    mcNumber: d.mcNumber,
    phone: d.phone,
    website: d.website,
    yearsInBusiness: d.yearsInBusiness.trim() === "" ? null : whole(d.yearsInBusiness),
    serviceStates: d.serviceStates,
    categories: d.categories,
    equipment: parseList(d.equipment),
    about: d.about,
    instantQuotes: d.instantQuotes,
    instantQuoteMinMiles: whole(d.instantQuoteMinMiles),
    instantQuoteMaxMiles: whole(d.instantQuoteMaxMiles),
    hidden: d.hidden,
  };
}

export function issuesToErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  const out: FieldErrors = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "");
    if (key && !out[key]) out[key] = /expected number/i.test(issue.message) ? "Enter a whole number" : issue.message;
  }
  return out;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-3 text-title-md text-on-surface">{title}</legend>
      {children}
    </fieldset>
  );
}

export function CompanyFields({
  value,
  onChange,
  errors,
  statusOptions,
}: {
  value: CompanyDraft;
  onChange: (patch: Partial<CompanyDraft>) => void;
  errors: FieldErrors;
  statusOptions: readonly string[];
}) {
  const toggleState = (code: string) => onChange({ serviceStates: value.serviceStates.includes(code) ? value.serviceStates.filter((s) => s !== code) : [...value.serviceStates, code] });
  const toggleCategory = (c: LoadCategory) => onChange({ categories: value.categories.includes(c) ? value.categories.filter((x) => x !== c) : [...value.categories, c] });

  return (
    <div className="flex flex-col gap-6">
      <Section title="Company">
        <TextField label="Legal name" required value={value.legalName} error={errors.legalName} onChange={(e) => onChange({ legalName: e.target.value })} />
        <TextField label="DBA" value={value.dbaName} error={errors.dbaName} supportingText="Shown to shippers when set." onChange={(e) => onChange({ dbaName: e.target.value })} />
        <div className="grid gap-4 medium:grid-cols-2">
          <TextField label="USDOT" inputMode="numeric" value={value.usdotNumber} error={errors.usdotNumber} onChange={(e) => onChange({ usdotNumber: e.target.value })} />
          <TextField label="MC" inputMode="numeric" value={value.mcNumber} error={errors.mcNumber} onChange={(e) => onChange({ mcNumber: e.target.value })} />
          <TextField label="Company phone" type="tel" value={value.phone} error={errors.phone} onChange={(e) => onChange({ phone: e.target.value })} />
          <TextField label="Website" inputMode="url" value={value.website} error={errors.website} onChange={(e) => onChange({ website: e.target.value })} />
          <TextField label="Years in business" inputMode="numeric" value={value.yearsInBusiness} error={errors.yearsInBusiness} onChange={(e) => onChange({ yearsInBusiness: e.target.value })} />
          <SelectField
            label="FMCSA status"
            required
            value={value.fmcsaStatus}
            error={errors.fmcsaStatus}
            options={statusOptions.map((s) => ({ value: s, label: humanize(s) }))}
            onChange={(e) => onChange({ fmcsaStatus: e.target.value })}
          />
        </div>
        <TextArea label="About" rows={3} maxLength={2000} showCount value={value.about} error={errors.about} onChange={(e) => onChange({ about: e.target.value })} />
      </Section>

      <Section title="Services">
        <div>
          <p className="mb-2 text-label-lg text-on-surface-variant">Categories</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Categories">
            {loadCategories.map((c) => (
              <Chip key={c} variant="filter" label={humanize(c)} selected={value.categories.includes(c)} onClick={() => toggleCategory(c)} />
            ))}
          </div>
          {errors.categories && <p className="mt-1 px-4 text-body-sm text-error">{errors.categories}</p>}
        </div>
        <TextField
          label="Equipment"
          value={value.equipment}
          error={errors.equipment}
          supportingText="Separate items with commas, for example: 26 ft box truck, liftgate, dollies."
          onChange={(e) => onChange({ equipment: e.target.value })}
        />
        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
            <p className="text-label-lg text-on-surface-variant">Service states</p>
            <p className="text-body-sm text-on-surface-variant">{value.serviceStates.length === 0 ? "All states" : `${value.serviceStates.length} selected`}</p>
          </div>
          <div className="grid grid-cols-6 gap-1 medium:grid-cols-9" role="group" aria-label="Service states">
            {US_STATES.map(([code, name]) => {
              const on = value.serviceStates.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={on}
                  title={name}
                  onClick={() => toggleState(code)}
                  className={`state-layer h-9 cursor-pointer rounded-xs font-mono text-label-lg ${on ? "bg-secondary-container text-on-secondary-container" : "text-on-surface-variant"}`}
                >
                  {code}
                </button>
              );
            })}
          </div>
        </div>
      </Section>

      <Section title="Marketplace">
        <Switch
          checked={value.instantQuotes}
          onCheckedChange={(v) => onChange({ instantQuotes: v })}
          label="Instant quotes"
          description="Lists the carrier's price on the moving page. Needs at least one rate tier to quote."
        />
        {value.instantQuotes && (
          <div className="grid gap-4 medium:grid-cols-2">
            <TextField label="Shortest move, mi" inputMode="numeric" value={value.instantQuoteMinMiles} error={errors.instantQuoteMinMiles} onChange={(e) => onChange({ instantQuoteMinMiles: e.target.value })} />
            <TextField label="Longest move, mi" inputMode="numeric" value={value.instantQuoteMaxMiles} error={errors.instantQuoteMaxMiles} onChange={(e) => onChange({ instantQuoteMaxMiles: e.target.value })} />
          </div>
        )}
        <Checkbox
          label="Hide from the public marketplace"
          checked={value.hidden}
          onCheckedChange={(v) => onChange({ hidden: v === true })}
        />
      </Section>
    </div>
  );
}
