import { describe, expect, expectTypeOf, test } from "bun:test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { Array as Arr, Option, Result, Schema } from "effect";
import {
  extractResourceProviderManifest,
  isSafeId,
  operationExecutionOf,
  ResourceProviderManifestSchema,
  validateResourceProvider,
  type OperationDefinition,
} from "jive-abstract-resource-provider";
import * as providerModule from "./index";
import { backendHost, backendHostWithDeployments, type BackendHostComponentApi, type BackendHostDeploymentComponentApi } from "./index";

const acme = { id: "acme-prod", reach: "acme-prod", parts: { name: "Acme-Prod" } };
const api = { id: "api-prod", reach: "api-prod", parts: { name: "api-prod" } };

describe("backend-host resource types and ids", () => {
  test("server id parses case-insensitively and rejects unsafe input", () => {
    const { server } = backendHost.resourceTypes;
    expect(server.id.parseId("Acme-Prod")).toEqual(Option.some(acme));
    expect(isSafeId(acme)).toBe(true);
    for (const text of ["-bad", "a/b", "*"]) expect(server.id.parseId(text)).toEqual(Option.none());

    const spec = { name: "Acme-Prod", hosting: { kind: "managed" as const, region: "us-east-1" } };
    expect(server.createdIn.readId(spec)).toEqual(Option.some(acme));
    expect(server.createdIn.write(spec, acme)).toEqual(spec);
    expect(server.listedIn).toBe("everything");
    expect(server.idAfterChanges(acme, {})).toBe("unchanged");
  });

  test("deployment id parses lowercase slugs and preserves deployment spec", () => {
    const { deployment } = backendHostWithDeployments.resourceTypes;
    expect(deployment.id.parseId("api-prod")).toEqual(Option.some(api));
    expect(isSafeId(api)).toBe(true);
    for (const text of ["API-Prod", "a/b"]) expect(deployment.id.parseId(text)).toEqual(Option.none());

    const spec = {
      name: "api-prod",
      accountId: "acct-1",
      compute: { type: "worker", immutableId: "w-1" },
      storage: [{ type: "db", immutableId: "d-1" }],
    };
    expect(deployment.createdIn.readId(spec)).toEqual(Option.some(api));
    expect(deployment.createdIn.write(spec, api)).toEqual(spec);
    expect(deployment.listedIn).toBe("everything");
    expect(deployment.idAfterChanges(api, {})).toBe("unchanged");
  });
});

describe("jive-abstract-resource-provider contract validation", () => {
  const source = { packageName: "jive-resource-provider-backend-host", maybeConfiguredKind: Option.none() };

  test.each([
    { exportName: "backendHost", provider: backendHost, types: ["server"] },
    { exportName: "backendHostWithDeployments", provider: backendHostWithDeployments, types: ["server", "deployment"] },
  ])("validateResourceProvider succeeds on $exportName by itself", ({ exportName, provider, types }) => {
    const manifest = Result.getOrThrow(validateResourceProvider({ ...source, provider, exportName }));
    expect(manifest.kind).toBe("backend-host");
    expect(manifest.resourceTypes.map(({ name }) => name)).toEqual([...types]);
    for (const type of manifest.resourceTypes) expect(Option.isSome(type.permissionCapabilities)).toBe(true);

    const published = Schema.encodeSync(ResourceProviderManifestSchema)(manifest);
    expect(Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(published)).toEqual(manifest);
    for (const type of published.resourceTypes) expect(Option.isSome(Option.fromUndefinedOr(type.permissionCapabilities))).toBe(true);
  });

  test("extractResourceProviderManifest discovers the package entry provider", () => {
    const manifest = Result.getOrThrow(extractResourceProviderManifest({ ...source, entry: providerModule }));
    expect(manifest.kind).toBe("backend-host");
    expect(manifest.exportName).toBe("backendHostWithDeployments");
    expect(manifest.resourceTypes.map(({ name, module }) => ({ name, module }))).toEqual([
      { name: "server", module: "servers" },
      { name: "deployment", module: "deployments" },
    ]);
    expect(manifest.resourceTypes.map((type) => ({ name: type.name, permissionCapabilities: type.permissionCapabilities }))).toEqual([
      { name: "server", permissionCapabilities: Option.some(backendHostWithDeployments.resourceTypes.server.permissionCapabilities) },
      { name: "deployment", permissionCapabilities: Option.some(backendHostWithDeployments.resourceTypes.deployment.permissionCapabilities) },
    ]);

    const published = Schema.encodeSync(ResourceProviderManifestSchema)(manifest);
    expect(Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(published)).toEqual(manifest);
    expect(published.resourceTypes.map((type) => ({ name: type.name, permissionCapabilities: Option.fromUndefinedOr(type.permissionCapabilities) }))).toEqual([
      { name: "server", permissionCapabilities: Option.some(backendHostWithDeployments.resourceTypes.server.permissionCapabilities) },
      { name: "deployment", permissionCapabilities: Option.some(backendHostWithDeployments.resourceTypes.deployment.permissionCapabilities) },
    ]);

    const deploymentManifest = Option.getOrThrow(Arr.findFirst(manifest.resourceTypes, ({ name }) => name === "deployment"));
    const usageManifest = Option.getOrThrow(Arr.findFirst(deploymentManifest.operations, ({ name }) => name === "usage"));
    expect(usageManifest).toEqual({
      name: "usage",
      requires: "read",
      authorizeAt: Option.none(),
      execution: Option.none(),
      watchable: Option.none(),
      idArguments: [],
      args: {
        since: { fieldType: { type: "string" }, optional: false },
        until: { fieldType: { type: "string" }, optional: false },
        byHour: { fieldType: { type: "boolean" }, optional: true },
        byStatement: { fieldType: { type: "boolean" }, optional: true },
        byPath: { fieldType: { type: "boolean" }, optional: true },
      },
      returns: {
        type: "union",
        value: [
          {
            type: "object",
            value: {
              status: { fieldType: { type: "literal", value: "found" }, optional: false },
              window: {
                fieldType: {
                  type: "object",
                  value: {
                    since: { fieldType: { type: "string" }, optional: false },
                    until: { fieldType: { type: "string" }, optional: false },
                  },
                },
                optional: false,
              },
              requests: { fieldType: { type: "number" }, optional: false },
              errors: { fieldType: { type: "number" }, optional: false },
              databaseRowsRead: { fieldType: { type: "number" }, optional: false },
              databaseRowsWritten: { fieldType: { type: "number" }, optional: false },
              hourly: {
                fieldType: {
                  type: "array",
                  value: {
                    type: "object",
                    value: {
                      hour: { fieldType: { type: "string" }, optional: false },
                      requests: { fieldType: { type: "number" }, optional: false },
                      errors: { fieldType: { type: "number" }, optional: false },
                      databaseRowsRead: { fieldType: { type: "number" }, optional: false },
                      databaseRowsWritten: { fieldType: { type: "number" }, optional: false },
                    },
                  },
                },
                optional: true,
              },
              statements: {
                fieldType: {
                  type: "array",
                  value: {
                    type: "object",
                    value: {
                      statement: { fieldType: { type: "string" }, optional: false },
                      count: { fieldType: { type: "number" }, optional: false },
                      rowsRead: { fieldType: { type: "number" }, optional: false },
                      rowsWritten: { fieldType: { type: "number" }, optional: false },
                    },
                  },
                },
                optional: true,
              },
              paths: {
                fieldType: {
                  type: "array",
                  value: {
                    type: "object",
                    value: {
                      path: { fieldType: { type: "string" }, optional: false },
                      requests: { fieldType: { type: "number" }, optional: false },
                      errors: { fieldType: { type: "number" }, optional: false },
                    },
                  },
                },
                optional: true,
              },
            },
          },
          {
            type: "object",
            value: {
              status: { fieldType: { type: "literal", value: "missing" }, optional: false },
            },
          },
          {
            type: "object",
            value: {
              status: { fieldType: { type: "literal", value: "unavailable" }, optional: false },
              reason: { fieldType: { type: "string" }, optional: false },
            },
          },
        ],
      },
    });
  });
});

describe("BackendHostComponentApi and BackendHostDeploymentComponentApi", () => {
  test("type-checks component modules and shapes", () => {
    type BaseApi = BackendHostComponentApi;
    type DeploymentApi = BackendHostDeploymentComponentApi;
    type FoundServer = Extract<FunctionReturnType<BaseApi["servers"]["get"]>, { status: "found" }>["resource"];
    type UsageArgs = FunctionArgs<DeploymentApi["deployments"]["usage"]>;
    type UsageWindowArgs = Pick<UsageArgs, "since" | "until">;
    type UsageBreakdownArgs = Pick<UsageArgs, "byHour" | "byStatement" | "byPath">;
    type UsageResult = FunctionReturnType<DeploymentApi["deployments"]["usage"]>;
    type FoundUsage = Extract<UsageResult, { status: "found" }>;
    type UsageHourlyBucket = { hour: string; requests: number; errors: number; databaseRowsRead: number; databaseRowsWritten: number };
    type UsageStatement = { statement: string; count: number; rowsRead: number; rowsWritten: number };
    type UsagePath = { path: string; requests: number; errors: number };
    type FoundUsageKey = "status" | "window" | "requests" | "errors" | "databaseRowsRead" | "databaseRowsWritten" | "hourly" | "statements" | "paths";
    type FoundUsageTotals = Pick<FoundUsage, "status" | "window" | "requests" | "errors" | "databaseRowsRead" | "databaseRowsWritten">;
    type ExpectedFoundUsageTotals = {
      status: "found";
      window: { since: string; until: string };
      requests: number;
      errors: number;
      databaseRowsRead: number;
      databaseRowsWritten: number;
    };
    type FoundUsageBreakdowns = Pick<FoundUsage, "hourly" | "statements" | "paths">;
    type ExpectedFoundUsageBreakdowns = { hourly: Array<UsageHourlyBucket>; statements: Array<UsageStatement>; paths: Array<UsagePath> };
    type NonFoundUsage = { status: "missing" } | { status: "unavailable"; reason: string } | { status: "refused"; reason: string };

    expectTypeOf<keyof BaseApi>().toEqualTypeOf<"connection" | "servers">();
    expectTypeOf<keyof DeploymentApi>().toEqualTypeOf<"connection" | "servers" | "deployments">();
    expectTypeOf<keyof DeploymentApi["deployments"]>().toEqualTypeOf<"create" | "get" | "list" | "update" | "remove" | "usage">();
    expectTypeOf<FunctionArgs<BaseApi["servers"]["create"]>["spec"]["name"]>().toEqualTypeOf<string>();
    expectTypeOf<FunctionArgs<DeploymentApi["deployments"]["create"]>["spec"]["accountId"]>().toEqualTypeOf<string>();
    expectTypeOf<FoundServer["hosting"]>().toEqualTypeOf<"managed" | "selfHosted">();
    expectTypeOf<keyof UsageArgs>().toEqualTypeOf<"connection" | "caller" | "id" | "since" | "until" | "byHour" | "byStatement" | "byPath">();
    expectTypeOf<UsageWindowArgs>().toEqualTypeOf<{ since: string; until: string }>();
    expectTypeOf<Record<never, never>>().toExtend<UsageBreakdownArgs>();
    expectTypeOf<Required<UsageBreakdownArgs>>().toEqualTypeOf<{ byHour: boolean; byStatement: boolean; byPath: boolean }>();
    expectTypeOf<keyof FoundUsage>().toEqualTypeOf<FoundUsageKey>();
    expectTypeOf<FoundUsageTotals>().toEqualTypeOf<ExpectedFoundUsageTotals>();
    expectTypeOf<Record<never, never>>().toExtend<FoundUsageBreakdowns>();
    expectTypeOf<Required<FoundUsageBreakdowns>>().toEqualTypeOf<ExpectedFoundUsageBreakdowns>();
    expectTypeOf<Exclude<UsageResult, { status: "found" }>>().toEqualTypeOf<NonFoundUsage>();

    const minimalFound: FoundUsage = {
      status: "found",
      window: { since: "2026-12-30T00:00:00.000Z", until: "2026-12-31T00:00:00.000Z" },
      requests: 1200,
      errors: 3,
      databaseRowsRead: 657500,
      databaseRowsWritten: 1420,
    };
    const detailedFound: FoundUsage = {
      ...minimalFound,
      hourly: [{ hour: "2026-12-30T00:00:00.000Z", requests: 50, errors: 0, databaseRowsRead: 27400, databaseRowsWritten: 60 }],
      statements: [{ statement: "SELECT * FROM session_first_reports", count: 285, rowsRead: 519425, rowsWritten: 0 }],
      paths: [{ path: "/v1/sync", requests: 1128, errors: 2 }],
    };
    const results: ReadonlyArray<UsageResult> = [
      minimalFound,
      detailedFound,
      { status: "missing" },
      { status: "unavailable", reason: "connection lacks analytics permission" },
      { status: "refused", reason: "caller lacks read permission on deployment" },
    ];
    expect(results.map(({ status }) => status)).toEqual(["found", "found", "missing", "unavailable", "refused"]);
  });
});

describe("what a grant on a server or a deployment is checked against", () => {
  const { server, deployment } = backendHostWithDeployments.resourceTypes;
  const managed = { hosting: { kind: "managed" as const, region: "us-east-1" } };
  const bound = { accountId: "acct-1", compute: { type: "worker", immutableId: "w-1" }, storage: [] };

  test("the parts of an id give the same id back", () => {
    expect(server.id.fromParts(acme.parts)).toEqual(Option.some(acme));
    expect(deployment.id.fromParts(api.parts)).toEqual(Option.some(api));
  });

  test("a name no server or deployment can have is refused, in an id and in a spec", () => {
    for (const name of ["", "*", "..", "-bad", "a/b", "a_b", "a.b", "a b", "a".repeat(64)]) {
      expect(server.id.parseId(name)).toEqual(Option.none());
      expect(server.createdIn.readId({ name, ...managed })).toEqual(Option.none());
      expect(deployment.id.parseId(name)).toEqual(Option.none());
      expect(deployment.createdIn.readId({ name, ...bound })).toEqual(Option.none());
    }
    expect(deployment.createdIn.readId({ name: "API-Prod", ...bound })).toEqual(Option.none());
  });

  test("each is created under the name that was checked", () => {
    expect(server.createdIn.id).toBe(server.id);
    expect(server.createdIn.write({ name: "other", ...managed }, acme)).toEqual({ name: "Acme-Prod", ...managed });
    expect(deployment.createdIn.id).toBe(deployment.id);
    expect(deployment.createdIn.write({ name: "other", ...bound }, api)).toEqual({ name: "api-prod", ...bound });
  });

  test("a deploy job's permission reads one, and administers none", () => {
    const crudRequires = { create: "administer", get: "deploy", list: "administer", update: "administer", remove: "administer" } as const;
    for (const { permissions, requires: needed, operations } of [backendHost.resourceTypes.server, server]) {
      expect(permissions).toEqual(["deploy", "administer"]);
      expect(needed).toEqual(crudRequires);
      expect(operations).toEqual({});
    }
    expect(deployment.permissions).toEqual(["read", "deploy", "administer"]);
    expect(deployment.requires).toEqual(crudRequires);
    const deploymentOperations: Readonly<Record<string, OperationDefinition>> = deployment.operations;
    const operations = Object.entries(deploymentOperations).map(([name, { requires, authorizeOn, idArguments }]) => ({
      name,
      requires,
      authorizeOn,
      idArguments,
    }));
    expect(operations).toEqual([{ name: "usage", requires: "read", authorizeOn: "resource", idArguments: [] }]);
  });

  test("deployment.operations.usage declares a read-only UTC usage query with optional breakdowns", () => {
    const { usage } = deployment.operations;
    expect(usage.requires).toBe("read");
    expect(usage.authorizeOn).toBe("resource");
    expect(usage.idArguments).toEqual([]);
    expect(operationExecutionOf(usage)).toBe("action");

    expect(Object.keys(usage.args)).toEqual(["since", "until", "byHour", "byStatement", "byPath"]);
    expect(usage.args.since).toMatchObject({ kind: "string", isOptional: "required" });
    expect(usage.args.until).toMatchObject({ kind: "string", isOptional: "required" });
    expect(usage.args.byHour).toMatchObject({ kind: "boolean", isOptional: "optional" });
    expect(usage.args.byStatement).toMatchObject({ kind: "boolean", isOptional: "optional" });
    expect(usage.args.byPath).toMatchObject({ kind: "boolean", isOptional: "optional" });

    expect(usage.returns.kind).toBe("union");
    const [found, missingBranch, unavailableBranch] = usage.returns.members;
    expect(Object.keys(found.fields)).toEqual([
      "status",
      "window",
      "requests",
      "errors",
      "databaseRowsRead",
      "databaseRowsWritten",
      "hourly",
      "statements",
      "paths",
    ]);
    expect(found.fields.status).toMatchObject({ kind: "literal", value: "found", isOptional: "required" });
    expect(found.fields.window).toMatchObject({ kind: "object", isOptional: "required" });
    expect(Object.keys(found.fields.window.fields)).toEqual(["since", "until"]);
    expect(found.fields.window.fields.since).toMatchObject({ kind: "string", isOptional: "required" });
    expect(found.fields.window.fields.until).toMatchObject({ kind: "string", isOptional: "required" });
    for (const field of ["requests", "errors", "databaseRowsRead", "databaseRowsWritten"] as const) {
      expect(found.fields[field]).toMatchObject({ kind: "float64", isOptional: "required" });
    }

    expect(found.fields.hourly).toMatchObject({ kind: "array", isOptional: "optional" });
    expect(Object.keys(found.fields.hourly.element.fields)).toEqual(["hour", "requests", "errors", "databaseRowsRead", "databaseRowsWritten"]);
    expect(found.fields.hourly.element.fields.hour).toMatchObject({ kind: "string", isOptional: "required" });
    for (const field of ["requests", "errors", "databaseRowsRead", "databaseRowsWritten"] as const) {
      expect(found.fields.hourly.element.fields[field]).toMatchObject({ kind: "float64", isOptional: "required" });
    }

    expect(found.fields.statements).toMatchObject({ kind: "array", isOptional: "optional" });
    expect(Object.keys(found.fields.statements.element.fields)).toEqual(["statement", "count", "rowsRead", "rowsWritten"]);
    expect(found.fields.statements.element.fields.statement).toMatchObject({ kind: "string", isOptional: "required" });
    for (const field of ["count", "rowsRead", "rowsWritten"] as const) {
      expect(found.fields.statements.element.fields[field]).toMatchObject({ kind: "float64", isOptional: "required" });
    }

    expect(found.fields.paths).toMatchObject({ kind: "array", isOptional: "optional" });
    expect(Object.keys(found.fields.paths.element.fields)).toEqual(["path", "requests", "errors"]);
    expect(found.fields.paths.element.fields.path).toMatchObject({ kind: "string", isOptional: "required" });
    for (const field of ["requests", "errors"] as const) {
      expect(found.fields.paths.element.fields[field]).toMatchObject({ kind: "float64", isOptional: "required" });
    }

    expect(Object.keys(missingBranch.fields)).toEqual(["status"]);
    expect(missingBranch.fields.status).toMatchObject({ kind: "literal", value: "missing", isOptional: "required" });

    expect(Object.keys(unavailableBranch.fields)).toEqual(["status", "reason"]);
    expect(unavailableBranch.fields.status).toMatchObject({ kind: "literal", value: "unavailable", isOptional: "required" });
    expect(unavailableBranch.fields.reason).toMatchObject({ kind: "string", isOptional: "required" });
  });

  test("every resource type declares non-empty permissionCapabilities covering all of its permissions", () => {
    for (const resourceType of [backendHost.resourceTypes.server, server, deployment]) {
      const capabilities: Readonly<Record<string, ReadonlyArray<string>>> = resourceType.permissionCapabilities;
      const entries = Object.entries(capabilities);
      expect(entries.map(([permission]) => permission)).toEqual([...resourceType.permissions]);
      for (const [, bullets] of entries) {
        expect(bullets.length).toBeGreaterThan(0);
        for (const bullet of bullets) expect(bullet.trim().length).toBeGreaterThan(0);
      }
    }

    expect(backendHost.resourceTypes.server.permissionCapabilities).toEqual(server.permissionCapabilities);
    expect(server.permissionCapabilities).toEqual({
      deploy: ["Read server details", "Obtain short-lived deploy credentials for a server"],
      administer: ["Create managed or self-hosted servers", "List servers on the host", "Update and remove servers"],
    });
    expect(deployment.permissionCapabilities).toEqual({
      read: ["Read deployment usage metrics for a UTC time window"],
      deploy: ["Read deployment details", "Obtain short-lived deploy credentials for a deployment"],
      administer: ["Create named deployments binding code and storage", "List deployments on the host", "Update and remove deployments"],
    });
  });
});
