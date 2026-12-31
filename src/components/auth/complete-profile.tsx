"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { BRANCHES, completeProfileSchema, getBatchYears } from "@/lib/supabase/profile";

export interface CompleteProfileProps {
  open: boolean;
  userId: string;
  initialBatchYear?: number | null;
  initialBranch?: string | null;
  /** Called only after a successful save; the parent then closes the popup. */
  onSaved?: (values: { batch_year: number; branch: string }) => void;
  /** Injectable for tests; defaults to saving via the Supabase browser client. */
  saveProfile?: (values: { batch_year: number; branch: string }) => Promise<void>;
}

async function saveToUserProfiles(
  userId: string,
  values: { batch_year: number; branch: string },
): Promise<void> {
  const supabase = await getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from("user_profiles")
    .update(values)
    .eq("id", userId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    // No profile row yet (the signup trigger normally creates one):
    // insert it rather than closing with nothing saved.
    const { error: upsertError } = await supabase.from("user_profiles").upsert({ id: userId, ...values });
    if (upsertError) throw upsertError;
  }
}

/**
 * Non-cancellable complete-your-profile popup (legacy nav.js
 * ensureBatchBranch): no close button, Escape and backdrop clicks do not
 * dismiss, and it only closes when the parent unmounts/closes it after a
 * successful save. Radix modal mode locks scroll and the ui/dialog
 * overlay (.popup-scrim in globals) blurs the background.
 */
export function CompleteProfile({
  open,
  userId,
  initialBatchYear,
  initialBranch,
  onSaved,
  saveProfile,
}: CompleteProfileProps) {
  const [saveError, setSaveError] = useState("");
  const {
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<{ batch_year: string; branch: string }>({
    resolver: zodResolver(completeProfileSchema) as never,
    defaultValues: {
      batch_year: initialBatchYear ? String(initialBatchYear) : "",
      branch: initialBranch ?? "",
    },
  });

  useEffect(() => {
    if (open) {
      setSaveError("");
      reset({
        batch_year: initialBatchYear ? String(initialBatchYear) : "",
        branch: initialBranch ?? "",
      });
    }
  }, [open, initialBatchYear, initialBranch, reset]);

  const onSubmit = async (values: { batch_year: string; branch: string }) => {
    const payload = { batch_year: Number(values.batch_year), branch: values.branch };
    setSaveError("");
    try {
      await (saveProfile ? saveProfile(payload) : saveToUserProfiles(userId, payload));
      onSaved?.(payload);
    } catch {
      setSaveError("Could not save. Try again.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent
        hideClose
        className="glass max-w-[var(--dimension-modal-sm)]"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Complete your profile</DialogTitle>
          <DialogDescription>Pick your batch and branch to enter TheDayBoard.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4" noValidate>
          <div className="grid gap-1.5">
            <Label htmlFor="complete-profile-batch">Batch</Label>
            <Controller
              control={control}
              name="batch_year"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    id="complete-profile-batch"
                    className="w-full"
                    aria-invalid={Boolean(errors.batch_year)}
                  >
                    <SelectValue placeholder="Select batch" />
                  </SelectTrigger>
                  <SelectContent>
                    {getBatchYears().map((year) => (
                      <SelectItem key={year} value={String(year)}>
                        {year} batch
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {errors.batch_year ? (
              <p role="alert" className="text-sm text-destructive">
                {errors.batch_year.message}
              </p>
            ) : null}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="complete-profile-branch">Branch</Label>
            <Controller
              control={control}
              name="branch"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger
                    id="complete-profile-branch"
                    className="w-full"
                    aria-invalid={Boolean(errors.branch)}
                  >
                    <SelectValue placeholder="Select branch" />
                  </SelectTrigger>
                  <SelectContent>
                    {BRANCHES.map((branch) => (
                      <SelectItem key={branch} value={branch}>
                        {branch}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {errors.branch ? (
              <p role="alert" className="text-sm text-destructive">
                {errors.branch.message}
              </p>
            ) : null}
          </div>
          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? "Saving…" : "Save and continue"}
          </Button>
          <p role="alert" className="min-h-[var(--dimension-icon-md)] text-sm text-destructive">
            {saveError}
          </p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
