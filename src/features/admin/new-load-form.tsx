"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FormProvider, useForm, useWatch, type Resolver } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { SelectField } from "@/components/ui/select-field";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { categories } from "@/content/categories";
import { DetailsStep, RouteStep } from "@/features/loads/wizard-steps";
import { biddingDayOptions, detailsFor, emptyWizard, stepSchema, suggestTitle, toPayload, type WizardValues } from "@/features/loads/wizard-model";
import { zipStates } from "@/features/public-load/zip";
import { adminCreateLoadAction, searchShippersAction } from "@/server/actions/admin-manage";
import type { LoadCategory } from "@/server/db/schema/enums";

type Shipper = { id: string; name: string; email: string; hidden: boolean };

const resolver: Resolver<WizardValues> = async (values, ctx, options) => {
  const results = await Promise.all([0, 1, 2, 3].map((step) => (zodResolver(stepSchema(step, values.category, { zipStates }) as never) as unknown as Resolver<WizardValues>)(values, ctx, options)));
  const errors = Object.assign({}, ...results.map((r) => r.errors));
  return Object.keys(errors).length ? { values: {}, errors } : { values, errors: {} };
};

function ShipperPicker({ value, onChange, error }: { value: Shipper | null; onChange: (s: Shipper | null) => void; error?: string }) {
  const [query, setQuery] = useState(value?.email ?? "");
  const [items, setItems] = useState<Shipper[]>([]);
  const { executeAsync, isPending } = useAction(searchShippersAction);
  const seq = useRef(0);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2 || term === value?.email) return;
    const id = ++seq.current;
    const timer = window.setTimeout(async () => {
      const res = await executeAsync({ q: term });
      if (id === seq.current) setItems(res?.data ?? []);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, value?.email, executeAsync]);

  return (
    <Combobox<Shipper>
      label="Shipper email"
      required
      value={query}
      onInputChange={(v) => {
        setQuery(v);
        if (value) onChange(null);
      }}
      items={items}
      itemKey={(s) => s.id}
      minChars={2}
      loading={isPending}
      listLabel="Matching shippers"
      emptyText="No shipper accounts match."
      error={error}
      supportingText={value ? `${value.name}${value.hidden ? " · hidden showcase account, the load stays out of the public marketplace" : ""}` : "Search shipper accounts by email or name."}
      renderItem={(s) => (
        <span className="flex flex-col">
          <span className="text-body-lg text-on-surface">{s.email}</span>
          <span className="text-body-sm text-on-surface-variant">
            {s.name}
            {s.hidden ? " · hidden" : ""}
          </span>
        </span>
      )}
      onSelectItem={(s) => {
        onChange(s);
        setQuery(s.email);
      }}
    />
  );
}

export function NewLoadForm() {
  const router = useRouter();
  const [shipper, setShipper] = useState<Shipper | null>(null);
  const [shipperError, setShipperError] = useState<string>();
  const [publishing, setPublishing] = useState<boolean | null>(null);
  const form = useForm<WizardValues>({ resolver, defaultValues: emptyWizard(), mode: "onTouched", reValidateMode: "onChange", shouldUnregister: false });
  const { register, formState, setValue, getValues } = form;
  const category = useWatch({ control: form.control, name: "category" });
  const { executeAsync, isPending } = useAction(adminCreateLoadAction);

  const submit = async (publish: boolean) => {
    if (!shipper) setShipperError("Pick the shipper this load belongs to");
    if (!getValues("title").trim()) setValue("title", suggestTitle(getValues()));
    const ok = await form.trigger();
    if (!ok || !shipper) {
      window.requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
      return;
    }
    setPublishing(publish);
    const res = await executeAsync({ shipperId: shipper.id, data: toPayload(getValues(), publish) });
    setPublishing(null);
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors) return void toast.error("Some fields need attention.");
    const publicId = res?.data?.publicId;
    if (!publicId) return void toast.error("Something went wrong. Try again.");
    toast.success(publish ? `${publicId} is open for bids.` : `Draft ${publicId} saved.`);
    router.push(`/admin/loads/${publicId}`);
    router.refresh();
  };

  return (
    <FormProvider {...form}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(true);
        }}
      >
        <Card className="flex flex-col gap-5 p-6">
          <h2 className="text-title-lg">Shipper and category</h2>
          <ShipperPicker
            value={shipper}
            error={shipperError}
            onChange={(s) => {
              setShipper(s);
              setShipperError(undefined);
            }}
          />
          <SelectField
            label="Category"
            required
            placeholder="Choose a category"
            value={category}
            error={formState.errors.category?.message}
            options={categories.map((c) => ({ value: c.key, label: c.name }))}
            onChange={(e) => {
              const next = e.target.value as LoadCategory;
              setValue("details", detailsFor(next, {}));
              setValue("category", next, { shouldDirty: true, shouldValidate: formState.isSubmitted });
            }}
          />
        </Card>

        {category && (
          <Card className="p-6">
            <h2 className="mb-4 text-title-lg">Details</h2>
            <DetailsStep category={category} />
          </Card>
        )}

        <Card className="p-6">
          <h2 className="mb-4 text-title-lg">Pickup and delivery</h2>
          <RouteStep />
        </Card>

        <Card className="flex flex-col gap-5 p-6">
          <h2 className="text-title-lg">Listing</h2>
          <TextField label="Title" maxLength={100} supportingText="Leave empty to use a suggested title." error={formState.errors.title?.message} {...register("title")} />
          <TextArea label="Notes for carriers" rows={3} maxLength={2000} showCount error={formState.errors.notes?.message} {...register("notes")} />
          <div className="grid gap-4 medium:grid-cols-2">
            <TextField label="Target price (USD, optional)" inputMode="decimal" leading={<span className="text-body-lg">$</span>} error={formState.errors.targetPrice?.message} {...register("targetPrice")} />
            <SelectField label="Bidding window" options={biddingDayOptions} {...register("biddingDays")} />
          </div>
        </Card>

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outlined" onClick={() => void submit(false)} loading={isPending && publishing === false} disabled={isPending}>
            Save as draft
          </Button>
          <Button type="submit" loading={isPending && publishing === true} disabled={isPending}>
            Publish now
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}
