import * as z from "zod";
import { idSchema } from "../schemas/common.ts";
import {
  AscApiError,
  TeamKeyRequiredError,
  UploadIncompleteError,
} from "../utils/errors.ts";
import { pageInfo } from "./client.ts";

// Certificates, profiles, bundle IDs and devices are Apple's Provisioning
// endpoints, which only team keys can use.

export const bundleIdIdSchema = idSchema("bundle-ids");

/** An Apple enum value such as IOS_DISTRIBUTION; Apple checks the value itself. */
export const enumValue = z
  .string()
  .trim()
  .regex(
    /^[A-Z0-9_]{1,60}$/,
    "Must be an uppercase value such as IOS_APP_STORE.",
  );

export interface Linkage {
  type: string;
  id: string;
}

interface Relationship {
  data?: Linkage | Linkage[] | null;
  meta?: { paging?: { total?: number } };
}

export interface Resource<Attributes> {
  type: string;
  id: string;
  attributes?: Attributes;
  relationships?: Record<string, Relationship | undefined>;
}

export interface Collection<Attributes> {
  data: Resource<Attributes>[];
  included?: Resource<Record<string, unknown>>[];
  links?: { self?: string; next?: string };
  meta?: { paging?: { total?: number; limit?: number } };
}

export interface Single<Attributes> {
  data: Resource<Attributes>;
  included?: Resource<Record<string, unknown>>[];
}

/**
 * Runs a Provisioning request; a 403 becomes a `[permission]` error saying
 * these endpoints need a team key, because individual keys cannot use them.
 */
export async function provisioning<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AscApiError && error.status === 403) {
      throw new TeamKeyRequiredError(error);
    }
    if (
      error instanceof UploadIncompleteError &&
      error.cause instanceof AscApiError &&
      error.cause.status === 403
    ) {
      throw new UploadIncompleteError(error.message, {
        cause: new TeamKeyRequiredError(error.cause),
      });
    }
    throw error;
  }
}

export function linkages(relationship: Relationship | undefined): Linkage[] {
  const data = relationship?.data;
  if (!data) return [];
  return Array.isArray(data) ? data : [data];
}

export function findIncluded(
  included: Resource<Record<string, unknown>>[] | undefined,
  link: Linkage,
): Record<string, unknown> | undefined {
  return included?.find(
    (item) => item.type === link.type && item.id === link.id,
  )?.attributes;
}

/** Paging summary; only the links and meta matter. */
export function paging(response: Pick<Collection<unknown>, "links" | "meta">) {
  return pageInfo({ data: [], links: response.links, meta: response.meta });
}
