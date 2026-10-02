import type { ProductAccess, ProductAccessLevel, TestSuite } from "@/lib/model/types";

/**
 * Plain data shapes the Test pages hand to their client components. Types
 * only, so both server pages and "use client" files can import them.
 */

export type Option = { value: string; label: string };

export type FolderOption = { path: string; name: string; depth: number };

export type WorkflowOption = {
  name: string;
  status: string;
  steps: Array<{ order: number; name: string; type: string }>;
};

export type SchemaOption = { entity: string; fields: string[] };

/** Everything the assertion builder can offer as a picker, read from a reference model. */
export type BuilderOptions = {
  /** "Production baseline 2026.09.19" — where the lists come from. */
  referenceLabel: string | null;
  personas: Option[];
  folders: FolderOption[];
  roles: string[];
  companies: string[];
  /** Member emails, for user candidates. */
  users: string[];
  workflows: WorkflowOption[];
  products: Option[];
  schema: SchemaOption[];
  classificationSystems: string[];
  issueAttributes: string[];
  assetAttributes: string[];
  formTemplates: string[];
  issueTypes: string[];
  locations: string[];
};

/** A test as the builder edits it. `values` are the assertion's fields as strings (see assertion-form.ts). */
export type TestDraft = {
  id?: string;
  name: string;
  description: string;
  suite: TestSuite;
  severity: "blocker" | "major" | "minor";
  enabled: boolean;
  tags: string[];
  values: Record<string, string>;
};

/** A persona as the persona editor edits it. */
export type PersonaDraft = {
  id?: string;
  name: string;
  description: string;
  companyName: string;
  roleNames: string[];
  email: string;
  projectAdmin: boolean;
  products: Record<string, ProductAccessLevel>;
};

/** Result of the "Derive from members" action. */
export type DeriveProductsResult = { ok: boolean; message?: string; products?: ProductAccess[] };
