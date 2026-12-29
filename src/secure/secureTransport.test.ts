import axios, { AxiosError } from "axios";
import type { InternalAxiosRequestConfig } from "axios";
import { describe, expect, it, vi } from "vitest";
import { createSecureTransport } from "./secureTransport";

const A = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const token = { parameterName: "_csrf", headerName: "X-CSRF-TOKEN", token: "verified-csrf" };

function fixture() {
  const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
    data: [], status: 200, statusText: "OK", headers: {}, config,
  }));
  const client = axios.create({ baseURL: "/api", adapter });
  const transport = createSecureTransport(client);
  const accessLost = vi.fn();
  return { adapter, client, transport, accessLost, bind: () => transport.bind(A, token, accessLost) };
}
describe("Pinned authenticated business transport", () => {
  it("fails closed before binding", async () => {
    const { client, adapter } = fixture();
    await expect(client.get("/trips")).rejects.toThrow("authorized group");
    expect(adapter).not.toHaveBeenCalled();
  });
  it("pins group on every read and mutating request with server CSRF", async () => {
    const { client, adapter, bind } = fixture();
    bind();
    await client.get("/trips", { params: { includeArchived: true } });
    await client.post("/trips", { tripName: "Fixture" }, { headers: { "X-GEM-Group-Id": B, "X-CSRF-TOKEN": "wrong" } });
    await client.put("/rounds/9/scores/bulk", []);
    await client.patch("/scorecards/9/participation", {});
    await client.delete("/trips/9");
    await client.put("/admin/courses/9/active?active=true");
    expect(adapter).toHaveBeenCalledTimes(6);
    for (const [config] of adapter.mock.calls) {
      expect(config.headers.get("X-GEM-Group-Id")).toBe(A);
      if (config.method !== "get") expect(config.headers.get("X-CSRF-TOKEN")).toBe(token.token);
    }
  });
  it("refuses to change group even when an old save has not dispatched yet", async () => {
    const { transport, client, adapter, bind, accessLost } = fixture();
    bind();
    const oldSave = client.post("/trips", {});
    expect(() => transport.bind(B, token, accessLost)).toThrow("fresh document");
    await oldSave;
    expect(adapter.mock.calls[0][0].headers.get("X-GEM-Group-Id")).toBe(A);
  });
  it("rejects nonlocal, traversal and overridden base URLs", async () => {
    const { client, adapter, bind } = fixture();
    bind();
    for (const url of ["https://example.invalid/api/trips", "//example.invalid/trips", "/../trips", "/trips/%39"]) {
      await expect(client.get(url)).rejects.toThrow("same-origin");
    }
    await expect(client.get("/trips", { baseURL: "https://example.invalid" })).rejects.toThrow("same-origin");
    expect(adapter).not.toHaveBeenCalled();
  });
  it.each([401, 403])("revokes on %s and never retries writes", async status => {
    const { client, adapter, accessLost, bind } = fixture();
    bind();
    adapter.mockImplementationOnce(async config => { throw new AxiosError("Denied", "ERR_BAD_REQUEST", config, undefined,
      { data: [], status, statusText: "Denied", headers: {}, config }); });
    await expect(client.post("/trips", {})).rejects.toThrow("Denied");
    expect(accessLost).toHaveBeenCalledExactlyOnceWith(status);
    await expect(client.get("/players")).rejects.toThrow("authorized group");
    expect(adapter).toHaveBeenCalledTimes(1);
  });
  it("blocks a delayed response after group access ends", async () => {
    const { client, adapter, transport, bind } = fixture();
    bind();
    let finish!: () => void;
    adapter.mockImplementationOnce(config => new Promise(resolve => {
      finish = () => resolve({ data: ["old"], status: 200, statusText: "OK", headers: {}, config });
    }));
    const pending = client.get("/trips");
    // Attach rejection handling before revocation.
    const result = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    transport.revoke();
    finish();
    await result;
    await expect(client.post("/trips", {})).rejects.toThrow("authorized group");
  });
  it("does not revoke on ordinary validation conflicts", async () => {
    const { client, adapter, accessLost, bind } = fixture();
    bind();
    adapter.mockImplementationOnce(async config => { throw new AxiosError("Conflict", "ERR_BAD_REQUEST", config, undefined,
      { data: [], status: 409, statusText: "Conflict", headers: {}, config }); });
    await expect(client.post("/trips", {})).rejects.toThrow("Conflict");
    await client.get("/players");
    expect(accessLost).not.toHaveBeenCalled();
  });
});
