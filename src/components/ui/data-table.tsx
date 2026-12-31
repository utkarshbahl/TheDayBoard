"use client";

// Central headless table model (TanStack Table v9). Rendering stays
// with each page so legacy markup/classes are unchanged; this only
// owns row/column modelling centrally.
import { type ColumnDef, createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";

const features = tableFeatures({});

type Row = object;

export type DataColumn<TData extends Row> = ColumnDef<typeof features, TData, unknown>;

export function dataColumnHelper<TData extends Row>() {
  return createColumnHelper<typeof features, TData>();
}

export function useDataTable<TData extends Row>({
  data,
  columns,
}: {
  data: TData[];
  columns: DataColumn<TData>[];
}) {
  return useTable({ features, data, columns });
}
