import { describe, expect, test } from "bun:test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { Result, Schema } from "effect";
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

type AssertEqual<Actual, Expected> =
  (<T>() => T extends Actual ? 1 : 2) extends (<T>() => T extends Expected ? 1 : 2) ? true : false;

const assertType = <Check extends true>(_proof?: Check): void => {};

describe("backend-host resource types and ids", () => {
  test("server id parses case-insensitively and rejects unsafe input", () => {
    const { server } = backendHost.resourceTypes;
    const parsed = server.id.parse("Acme-Prod");
    expect(parsed).not.toBeNull();
    expect(parsed!.id).toBe("acme-prod");
    expect(parsed!.reach).toBe("acme-prod");
    expect(parsed!.parts).toEqual({ name: "Acme-Prod" });
    expect(isSafeId(parsed!)).toBe(true);
    expect(server.id.parse("-bad")).toBeNull();
    expect(server.id.parse("a/b")).toBeNull();
    expect(server.id.parse("*")).toBeNull();

    const spec = { name: "Acme-Prod", hosting: { kind: "managed" as const, region: "us-east-1" } };
    const createdIn = server.createdIn.read(spec);
    expect(createdIn).toEqual(parsed);
    expect(server.createdIn.write(spec, createdIn!)).toEqual(spec);
    expect(server.listedIn.read({})).toBe("everything");
    expect(server.idAfter(parsed!, {})).toBe("unchanged");
  });

  test("deployment id parses lowercase slugs and preserves deployment spec", () => {
    const { deployment } = backendHostWithDeployments.resourceTypes;
    const parsed = deployment.id.parse("api-prod");
    expect(parsed).not.toBeNull();
    expect(parsed!.id).toBe("api-prod");
    expect(parsed!.reach).toBe("api-prod");
    expect(isSafeId(parsed!)).toBe(true);
    expect(deployment.id.parse("API-Prod")).toBeNull();
    expect(deployment.id.parse("a/b")).toBeNull();

    const spec = {
      name: "api-prod",
      accountId: "acct-1",
      compute: { type: "worker", immutableId: "w-1" },
      storage: [{ type: "db", immutableId: "d-1" }],
    };
    const createdIn = deployment.createdIn.read(spec);
    expect(createdIn).toEqual(parsed);
    expect(deployment.createdIn.write(spec, createdIn!)).toEqual(spec);
    expect(deployment.listedIn.read({})).toBe("everything");
    expect(deployment.idAfter(parsed!, {})).toBe("unchanged");
  });
});

describe("jive-abstract-resource-provider contract validation", () => {
  test("validateResourceProvider succeeds on backendHost and backendHostWithDeployments individually", () => {
    const validatedBase = validateResourceProvider({
      provider: backendHost,
      exportName: "backendHost",
      packageName: "jive-resource-provider-backend-host",
    });
    expect(Result.isSuccess(validatedBase)).toBe(true);
    if (Result.isSuccess(validatedBase)) {
      expect(validatedBase.success.kind).toBe("backend-host");
      expect(validatedBase.success.resourceTypes.map((rt) => rt.name)).toEqual(["server"]);
      expect(() =>
        Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(validatedBase.success),
      ).not.toThrow();
    }

    const validatedWithDeployments = validateResourceProvider({
      provider: backendHostWithDeployments,
      exportName: "backendHostWithDeployments",
      packageName: "jive-resource-provider-backend-host",
    });
    expect(Result.isSuccess(validatedWithDeployments)).toBe(true);
    if (Result.isSuccess(validatedWithDeployments)) {
      expect(validatedWithDeployments.success.kind).toBe("backend-host");
      expect(validatedWithDeployments.success.resourceTypes.map((rt) => rt.name)).toEqual(["server", "deployment"]);
      expect(() =>
        Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(
          validatedWithDeployments.success,
        ),
      ).not.toThrow();
    }
  });

  test("extractResourceProviderManifest discovers the package entry provider", () => {
    const extracted = extractResourceProviderManifest({
      packageName: "jive-resource-provider-backend-host",
      entry: providerModule,
    });
    expect(Result.isSuccess(extracted)).toBe(true);
    if (Result.isFailure(extracted)) return;

    expect(extracted.success.kind).toBe("backend-host");
    expect(extracted.success.exportName).toBe("backendHostWithDeployments");
    expect(extracted.success.resourceTypes.map((rt) => rt.name)).toEqual(["server", "deployment"]);
    expect(extracted.success.resourceTypes.map((rt) => rt.module)).toEqual(["servers", "deployments"]);
    expect(() =>
      Schema.decodeUnknownSync(ResourceProviderManifestSchema, { onExcessProperty: "error" })(extracted.success),
    ).not.toThrow();
  });
});

describe("BackendHostComponentApi and BackendHostDeploymentComponentApi", () => {
  test("type-checks component modules and shapes", () => {
    type BaseApi = BackendHostComponentApi;
    type DeploymentApi = BackendHostDeploymentComponentApi;

    assertType<AssertEqual<keyof BaseApi, "connection" | "servers">>();
    assertType<AssertEqual<keyof DeploymentApi, "connection" | "servers" | "deployments">>();
    assertType<AssertEqual<FunctionArgs<BaseApi["servers"]["create"]>["spec"]["name"], string>>();
    assertType<AssertEqual<FunctionArgs<DeploymentApi["deployments"]["create"]>["spec"]["accountId"], string>>();
    assertType<
      AssertEqual<
        Extract<FunctionReturnType<BaseApi["servers"]["get"]>, { status: "found" }>["resource"]["hosting"],
        "managed" | "selfHosted"
      >
    >();
  });
});
