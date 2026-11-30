import { createMemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { shouldRevalidate } from "../app/root";
import { failClosedClientAction } from "../app/lib/clientAction";

async function failedActionRevalidation(protectRoot: boolean) {
  let offline = false;
  const rootLoader = vi.fn(() => {
    if (offline) throw new TypeError("Failed to fetch");
    return { apiKey: "public-app-key" };
  });
  const appLoader = vi.fn(() => {
    if (offline) throw new TypeError("Failed to fetch");
    return { connected: true };
  });
  const router = createMemoryRouter([{
    id: "root", path: "/", loader: rootLoader,
    shouldRevalidate: protectRoot ? shouldRevalidate : undefined,
    hasErrorBoundary: true,
    children: [{
      id: "app", path: "app", loader: appLoader, hasErrorBoundary: true,
      children: [{
        id: "connector", path: "connector", hasErrorBoundary: true,
        action: ({ request }) => failClosedClientAction({
          request,
          serverAction: async () => { throw new TypeError("Failed to fetch"); },
        }),
      }],
    }],
  }], { initialEntries: ["/app/connector"] });
  try {
    await vi.waitFor(() => expect(router.state.initialized).toBe(true));
    offline = true;
    const formData = new FormData();
    formData.set("intent", "reprovision");
    await router.navigate("/app/connector", { formMethod: "post", formData });
    return {
      errors: router.state.errors,
      rootData: router.state.loaderData.root,
      rootCalls: rootLoader.mock.calls.length,
      appCalls: appLoader.mock.calls.length,
    };
  } finally {
    router.dispose();
  }
}

describe("root loader during failed embedded action revalidation", () => {
  it("reproduces the root error when the static document loader revalidates", async () => {
    const result = await failedActionRevalidation(false);
    expect(result.errors?.root).toBeInstanceOf(TypeError);
    expect(result.rootCalls).toBe(2);
  });

  it("keeps the document key and lets the embedded boundary handle the failure", async () => {
    const result = await failedActionRevalidation(true);
    expect(result.errors?.root).toBeUndefined();
    expect(result.errors?.app).toBeInstanceOf(TypeError);
    expect(result.rootData).toEqual({ apiKey: "public-app-key" });
    expect(result.rootCalls).toBe(1);
    expect(result.appCalls).toBe(2);
  });
});
