import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import RuntimeApp from "./RuntimeApp";

const {createTransport} = vi.hoisted(() => ({createTransport:vi.fn(()=>({bind:vi.fn(),revoke:vi.fn()}))}));
vi.mock("./App", () => ({default:({offlineDev}:{offlineDev:boolean})=>
  <div>{offlineDev ? "Offline GEM" : "E2E GEM"}</div>}));
vi.mock("./secure/SecureDevApp",()=>({default:()=> <div>Secure GEM</div>}));
vi.mock("./pages/ParticipantPortalPage",()=>({default:({secure}:{secure:boolean})=> <div>{secure ? "Secure Participant" : "Offline Participant"}</div>}));
vi.mock("./secure/secureTransport",()=>({createSecureTransport:createTransport}));

const fetchMock=vi.fn();
function mode(value:unknown,status=200) {
  fetchMock.mockResolvedValue({ok:status===200,status,json:async()=>({mode:value})});
}
beforeEach(()=>{
  vi.clearAllMocks();
  window.history.replaceState(null,"","/");
  vi.stubGlobal("fetch",fetchMock);
});
afterEach(()=>{
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null,"","/");
});
describe("Unified runtime",()=>{
  it("mounts offline only after the server explicitly confirms it",async()=>{
    mode("offline");
    render(<RuntimeApp/>);
    expect(await screen.findByText("Offline GEM")).toBeInTheDocument();
    expect(createTransport).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith("/api/runtime",expect.objectContaining({cache:"no-store",credentials:"same-origin",redirect:"error"}));
  });
  it("uses secure transport even when the browser URL asks for offline",async()=>{
    mode("secure");
    window.history.replaceState(null,"","/?mode=offline");
    render(<RuntimeApp/>);
    expect(await screen.findByText("Secure GEM")).toBeInTheDocument();
    expect(screen.queryByText("Offline GEM")).not.toBeInTheDocument();
    expect(createTransport).toHaveBeenCalledTimes(1);
  });
  it("opens a participant preview without administrative transport or login",async()=>{
    mode("secure");
    window.history.replaceState(null,"","/participant?group=myrtle-beach#"+"A".repeat(43));
    render(<RuntimeApp/>);
    expect(await screen.findByText("Secure Participant")).toBeInTheDocument();
    expect(createTransport).not.toHaveBeenCalled();
    expect(screen.queryByText("Secure GEM")).not.toBeInTheDocument();
  });
  it("does not reinterpret a secure participant link after an offline restart",async()=>{
    mode("offline");
    window.history.replaceState(null,"","/participant?group=myrtle-beach#"+"A".repeat(43));
    render(<RuntimeApp/>);
    expect(await screen.findByRole("alert")).toHaveTextContent("belongs to the secure application");
    expect(createTransport).not.toHaveBeenCalled();
  });
  it("preserves the isolated e2e workflow",async()=>{
    mode("e2e");
    render(<RuntimeApp/>);
    expect(await screen.findByText("E2E GEM")).toBeInTheDocument();
    expect(createTransport).not.toHaveBeenCalled();
  });
  it.each([["unknown",200],["offline",403],[undefined,200]])("fails closed with unverified runtime (%s, %s)",async(value,status)=>{
    mode(value,status);
    render(<RuntimeApp/>);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not verify its runtime");
    expect(screen.queryByText("Offline GEM")).not.toBeInTheDocument();
    expect(screen.queryByText("Secure GEM")).not.toBeInTheDocument();
    expect(createTransport).not.toHaveBeenCalled();
  });
  it("fails closed if the runtime is unreachable",async()=>{
    fetchMock.mockRejectedValue(new Error("network"));
    render(<RuntimeApp/>);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Offline GEM")).not.toBeInTheDocument();
  });
  it("does not reinterpret a secure group bookmark on an offline server",async()=>{
    mode("offline");
    window.history.replaceState(null,"","/?group=myrtle-beach#/trips");
    render(<RuntimeApp/>);
    expect(await screen.findByRole("link",{name:"Open Offline GEM"})).toHaveAttribute("href","/");
    expect(screen.queryByText("Offline GEM")).not.toBeInTheDocument();
  });
});
