import { describe, expect, expectTypeOf, test } from "bun:test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { Option, Result, Schema } from "effect";
import {
  extractResourceProviderManifest,
  isSafeId,
  ResourceProviderManifestSchema,
  validateResourceProvider,
} from "jive-abstract-resource-provider";
import * as providerModule from "./index";
import {
  backendHost,
  backendHostWithDeployments,
  type BackendHostComponentApi,
  type BackendHostDeploymentComponentApi,
} from "./index";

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

    const published = Schema.encodeSync(ResourceProviderManifestSchema)(manifest);
    expect(Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(published)).toEqual(manifest);
  });

  test("extractResourceProviderManifest discovers the package entry provider", () => {
    const manifest = Result.getOrThrow(extractResourceProviderManifest({ ...source, entry: providerModule }));
    expect(manifest.kind).toBe("backend-host");
    expect(manifest.exportName).toBe("backendHostWithDeployments");
    expect(manifest.resourceTypes.map(({ name, module }) => ({ name, module }))).toEqual([
      { name: "server", module: "servers" },
      { name: "deployment", module: "deployments" },
    ]);
  });
});

describe("BackendHostComponentApi and BackendHostDeploymentComponentApi", () => {
  test("type-checks component modules and shapes", () => {
    type BaseApi = BackendHostComponentApi;
    type DeploymentApi = BackendHostDeploymentComponentApi;
    type FoundServer = Extract<FunctionReturnType<BaseApi["servers"]["get"]>, { status: "found" }>["resource"];

    expectTypeOf<keyof BaseApi>().toEqualTypeOf<"connection" | "servers">();
    expectTypeOf<keyof DeploymentApi>().toEqualTypeOf<"connection" | "servers" | "deployments">();
    expectTypeOf<FunctionArgs<BaseApi["servers"]["create"]>["spec"]["name"]>().toEqualTypeOf<string>();
    expectTypeOf<FunctionArgs<DeploymentApi["deployments"]["create"]>["spec"]["accountId"]>().toEqualTypeOf<string>();
    expectTypeOf<FoundServer["hosting"]>().toEqualTypeOf<"managed" | "selfHosted">();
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
    const requires = { create: "administer", get: "deploy", list: "administer", update: "administer", remove: "administer" } as const;
    for (const { permissions, requires: needed, operations } of [backendHost.resourceTypes.server, server, deployment]) {
      expect(permissions).toEqual(["deploy", "administer"]);
      expect(needed).toEqual(requires);
      expect(operations).toEqual({});
    }
  });
});
