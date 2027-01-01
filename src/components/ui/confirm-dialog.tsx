"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ConfirmRequest {
  message: string;
  resolve: (ok: boolean) => void;
}

/**
 * Central confirm popup (Radix Dialog: blurred scrim + scroll lock).
 * Replaces native window.confirm everywhere:
 *   const [confirm, confirmDialog] = useConfirm();
 *   if (!(await confirm("Delete this?"))) return;
 *   ...render {confirmDialog}
 */
export function useConfirm(): [(message: string) => Promise<boolean>, React.ReactNode] {
  const [request, setRequest] = React.useState<ConfirmRequest | null>(null);

  const confirm = React.useCallback(
    (message: string) =>
      new Promise<boolean>((resolve) => {
        setRequest((prev) => {
          prev?.resolve(false);
          return { message, resolve };
        });
      }),
    [],
  );

  const settle = (ok: boolean) => {
    request?.resolve(ok);
    setRequest(null);
  };

  const dialog = (
    <Dialog open={request !== null} onOpenChange={(open) => !open && settle(false)}>
      <DialogContent hideClose>
        <DialogHeader>
          <DialogTitle>Are you sure?</DialogTitle>
          <DialogDescription>{request?.message}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" className="flex-1" onClick={() => settle(false)}>
            Cancel
          </Button>
          <Button variant="danger" className="flex-1" onClick={() => settle(true)}>
            Confirm
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return [confirm, dialog];
}
