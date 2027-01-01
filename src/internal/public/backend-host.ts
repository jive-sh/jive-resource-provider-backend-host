import { v } from "convex/values";
import {
  defineResourceProvider,
  defineResourceType,
  missing,
  OPERATION_DEFAULTS,
  segmentedId,
  unavailable,
  type ComponentName,
  type ProviderComponentApi,
} from "jive-abstract-resource-provider";

const serverId = segmentedId({ parts: [{ name: "name", allowed: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})$/ }], ignoresCase: true, reach: "name" });

/** Hosted by the provider in a region it chooses, or run by its person at an address they give. */
const hosting = v.union(v.object({ kind: v.literal("managed"), region: v.string() }), v.object({ kind: v.literal("selfHosted"), url: v.string() }));

/**
 * A backend host: the servers an organization's code runs on. A managed server is the provider's, in the provider's own
 * account; a self-hosted one is a person's, reached at their address with the admin key their connection holds. Only
 * the connector holds either, and a job gets at most one deploy key for one server, short-lived. A server's id is its
 * organization's name.
 */
export const backendHost = defineResourceProvider({
  kind: "backend-host",
  resourceTypes: {
    server: defineResourceType({
      module: "servers",
      label: "Servers",
      description: "Servers an organization's code runs on, managed by the host or self-hosted",
      spec: v.object({ name: v.string(), hosting }),
      resource: v.object({ id: v.string(), name: v.string(), url: v.string(), hosting: v.union(v.literal("managed"), v.literal("selfHosted")) }),
      changes: v.object({}),
      parent: v.object({}),
      id: serverId,
      createdIn: { id: serverId, readId: ({ name }) => serverId.fromParts({ name }), write: (spec, { parts }) => ({ ...spec, name: parts.name }) },
      listedIn: "everything",
      idAfterChanges: () => "unchanged",
      permissions: ["deploy", "administer"],
      permissionCapabilities: {
        deploy: ["Read server details", "Obtain short-lived deploy credentials for a server"],
        administer: ["Create managed or self-hosted servers", "List servers on the host", "Update and remove servers"],
      },
      requires: { create: "administer", get: "deploy", list: "administer", update: "administer", remove: "administer" },
      operations: {},
    }),
  },
});

/** The functions a backend host connector exposes, as the build checks them. */
export type BackendHostComponentApi<Name extends ComponentName = ComponentName> = ProviderComponentApi<typeof backendHost, Name>;

const deploymentId = segmentedId({
  parts: [{ name: "name", allowed: /^[a-z0-9](?:[a-z0-9-]{0,62})$/ }],
  ignoresCase: true,
  reach: "name",
});

const target = v.object({ type: v.string(), immutableId: v.string() });
const deploymentSpec = v.object({
  name: v.string(),
  accountId: v.string(),
  compute: target,
  storage: v.array(target),
});

const usageWindow = v.object({ since: v.string(), until: v.string() });
const usageHourlyBucket = v.object({
  hour: v.string(),
  requests: v.number(),
  errors: v.number(),
  databaseRowsRead: v.number(),
  databaseRowsWritten: v.number(),
});
const usageStatement = v.object({
  statement: v.string(),
  count: v.number(),
  rowsRead: v.number(),
  rowsWritten: v.number(),
});
const usagePath = v.object({
  path: v.string(),
  requests: v.number(),
  errors: v.number(),
});

/** A named deployment binds one job's code and backing storage targets to a provider account. */
export const backendHostWithDeployments = defineResourceProvider({
  ...backendHost,
  resourceTypes: {
    ...backendHost.resourceTypes,
    deployment: defineResourceType({
      module: "deployments",
      label: "Deployments",
      description: "Named deployments that bind one job's code and storage to an account on the host",
      spec: deploymentSpec,
      resource: v.object({ id: v.string(), ...deploymentSpec.fields }),
      changes: v.object({}),
      parent: v.object({}),
      id: deploymentId,
      createdIn: {
        id: deploymentId,
        readId: ({ name }) => deploymentId.fromParts({ name }),
        write: (spec, { parts }) => ({ ...spec, name: parts.name }),
      },
      listedIn: "everything",
      idAfterChanges: () => "unchanged",
      permissions: ["read", "deploy", "administer"],
      permissionCapabilities: {
        read: ["Read deployment usage metrics for a UTC time window"],
        deploy: ["Read deployment details", "Obtain short-lived deploy credentials for a deployment"],
        administer: ["Create named deployments binding code and storage", "List deployments on the host", "Update and remove deployments"],
      },
      requires: { create: "administer", get: "deploy", list: "administer", update: "administer", remove: "administer" },
      operations: {
        /**
         * Reads a deployment's compute and database usage over a UTC time window (`since` inclusive to `until`
         * exclusive, as ISO-8601 UTC timestamps). Returns total requests, errors, database rows read, and database
         * rows written, plus optional breakdowns when requested (`byHour`, `byStatement`, `byPath`). Answers `missing`
         * when the deployment does not exist and `unavailable` with a `reason` when the host connection lacks the
         * analytics permission or dataset needed for the query.
         */
        usage: {
          ...OPERATION_DEFAULTS,
          args: {
            since: v.string(),
            until: v.string(),
            byHour: v.optional(v.boolean()),
            byStatement: v.optional(v.boolean()),
            byPath: v.optional(v.boolean()),
          },
          returns: v.union(
            v.object({
              status: v.literal("found"),
              window: usageWindow,
              requests: v.number(),
              errors: v.number(),
              databaseRowsRead: v.number(),
              databaseRowsWritten: v.number(),
              hourly: v.optional(v.array(usageHourlyBucket)),
              statements: v.optional(v.array(usageStatement)),
              paths: v.optional(v.array(usagePath)),
            }),
            missing,
            unavailable,
          ),
          requires: "read",
        },
      },
    }),
  },
});

export type BackendHostDeploymentComponentApi<Name extends ComponentName = ComponentName> = ProviderComponentApi<typeof backendHostWithDeployments, Name>;
