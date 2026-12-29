import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppDialogProvider } from "../components/common/AppDialog";
import SystemAdminPage, { AccessRequestForm } from "./SystemAdminPage";
import type { Overview } from "./systemAdminApi";

const token = { headerName: "X-CSRF-TOKEN", parameterName: "_csrf", token: "test-csrf" };
const groupId="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const selfId="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const requestId="cccccccc-cccc-4ccc-cccc-cccccccccccc";
const stamp="2026-12-28T00:00:00Z";
const overview: Overview = {
  currentUserId:selfId,
  groups:[{groupId,slug:"myrtle-beach",displayName:"Myrtle Beach",status:"ACTIVE",databaseReady:true,updatedAt:stamp},
    {groupId:"dddddddd-dddd-4ddd-dddd-dddddddddddd",slug:"draft",displayName:"Draft Group",status:"PROVISIONING",databaseReady:false,updatedAt:stamp}],
  users:[{userId:selfId,displayName:"Mike",email:"admin@example.invalid",active:true,systemAdmin:true,groupIds:[groupId],updatedAt:stamp,invitationStatus:"NOT_APPLICABLE"}],
  requests:[{requestId,displayName:"New Commissioner",verifiedEmail:"new@example.invalid",status:"PENDING",requestedAt:stamp}],
  recentActivity:[],availableDatabases:1,invitationsEnabled:true,
};
function reply(body:unknown,status=200) { return { ok: status>=200 && status<300, status,json:async()=>body } as Response; }
const fetchMock=vi.fn<(url:string,init:RequestInit)=>Response|Promise<Response>>();
const denied=vi.fn(), changed=vi.fn();
function page() {
  return render(<AppDialogProvider><SystemAdminPage token={token} onAccessLost={denied} onPermissionsChanged={changed}/></AppDialogProvider>);
}
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubGlobal("fetch",fetchMock);
  fetchMock.mockImplementation(url=>{
    if(url==="/api/system/overview") return reply(overview);
    if(url==="/api/auth/permissions") return reply({authorized:true,systemAdministrator:true,authorizedGroups:[]});
    return reply({message:"Saved"});
  });
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe("System Administration",()=>{
  it("shows group readiness without revealing internal identities",async()=>{
    page();
    const draft=(await screen.findByText("Draft Group")).closest(".gem-system-row") as HTMLElement;
    expect(within(draft).getByRole("button",{name:"Activate"})).toBeDisabled();
    expect(screen.queryByText(groupId)).not.toBeInTheDocument();
    expect(fetchMock.mock.calls[0][1].headers).toEqual({Accept:"application/json"});
  });
  it("disables group creation when no unused database is available",async()=>{
    fetchMock.mockImplementation(()=>reply({...overview,availableDatabases:0}));
    page();
    expect(await screen.findByRole("button",{name:"Add Group"})).toBeDisabled();
    expect(screen.getByText(/No unused DEV databases/)).toBeInTheDocument();
  });
  it("creates a provisioning group with CSRF and no group header",async()=>{
    page();
    fireEvent.click(await screen.findByRole("button",{name:"Add Group"}));
    fireEvent.change(screen.getByLabelText("Display name"),{target:{value:"New group"}});
    fireEvent.change(screen.getByLabelText("Group slug"),{target:{value:"new-group"}});
    fireEvent.click(screen.getByRole("button",{name:"Save"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith("/api/system/groups",expect.objectContaining({
      method:"POST",body:JSON.stringify({displayName:"New group",slug:"new-group"}),
      headers:{Accept:"application/json","X-CSRF-TOKEN":"test-csrf","Content-Type":"application/json"}
    })));
    await waitFor(()=>expect(changed).toHaveBeenCalled());
  });
  it("protects the current system admin from self-demotion",async()=>{
    page();
    fireEvent.click(await screen.findByRole("button",{name:"Administrators"}));
    fireEvent.click(screen.getByRole("button",{name:"Edit"}));
    expect(screen.getByRole("checkbox",{name:"Active account"})).toBeDisabled();
    expect(screen.getByRole("checkbox",{name:"System Administrator (MFA required)"})).toBeDisabled();
    expect(screen.getByRole("checkbox",{name:"Myrtle Beach (Active)"})).toBeChecked();
  });
  it("approves an invited identity only with an explicit role assignment",async()=>{
    page();
    fireEvent.click(await screen.findByRole("button",{name:"Access Requests"}));
    fireEvent.click(screen.getByRole("button",{name:"Approve"}));
    expect(screen.getByRole("button",{name:"Approve account"})).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox",{name:"Myrtle Beach (Active)"}));
    fireEvent.click(screen.getByRole("button",{name:"Approve account"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith("/api/system/requests/"+requestId+"/approve",expect.objectContaining({
      method:"POST",body:JSON.stringify({displayName:"New Commissioner",systemAdmin:false,groupIds:[groupId]})
    })));
  });
  it("disables invitations unless the DEV capability is configured",async()=>{
    fetchMock.mockImplementation(()=>reply({...overview,invitationsEnabled:false}));
    page();
    fireEvent.click(await screen.findByRole("button",{name:"Administrators"}));
    expect(screen.getByRole("button",{name:"Invite Commissioner"})).toBeDisabled();
  });
  it("requires an email, group assignment and confirmation and never submits a System Administrator role",async()=>{
    page();
    fireEvent.click(await screen.findByRole("button",{name:"Administrators"}));
    fireEvent.click(screen.getByRole("button",{name:"Invite Commissioner"}));
    expect(screen.getByRole("button",{name:"Review invitation"})).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Display name"),{target:{value:"Test Commissioner"}});
    fireEvent.change(screen.getByLabelText("Email address"),{target:{value:"test@example.invalid"}});
    expect(screen.getByRole("button",{name:"Review invitation"})).toBeDisabled();
    expect(screen.queryByRole("checkbox",{name:"System Administrator (MFA required)"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox",{name:"Myrtle Beach (Active)"}));
    fireEvent.click(screen.getByRole("button",{name:"Review invitation"}));
    expect(fetchMock.mock.calls.some(([url])=>url==="/api/system/invitations")).toBe(false);
    fireEvent.click(await screen.findByRole("button",{name:"Send invitation"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith("/api/system/invitations",expect.objectContaining({
      method:"POST",body:JSON.stringify({displayName:"Test Commissioner",email:"test@example.invalid",groupIds:[groupId]}),
      headers:{Accept:"application/json","X-CSRF-TOKEN":"test-csrf","Content-Type":"application/json"}
    })));
  });
  it("resends only from an eligible Commissioner row, after explicit confirmation",async()=>{
    const commissioner: Overview["users"][number]={userId:requestId,displayName:"Test Commissioner",email:"test@example.invalid",active:true,systemAdmin:false,groupIds:[groupId],updatedAt:stamp,invitationStatus:"AWAITING_FIRST_SIGN_IN"};
    fetchMock.mockImplementation(url=>url==="/api/system/overview" ? reply({...overview,users:[...overview.users,commissioner]}) :
      url==="/api/auth/permissions" ? reply({authorized:true,systemAdministrator:true,authorizedGroups:[]}) : reply({message:"Sent"}));
    page();
    fireEvent.click(await screen.findByRole("button",{name:"Administrators"}));
    expect(screen.getByText("Awaiting first sign-in")).toBeInTheDocument();
    expect(screen.getAllByRole("button",{name:"Resend initial invitation"})).toHaveLength(1);
    fireEvent.click(screen.getByRole("button",{name:"Resend initial invitation"}));
    fireEvent.click(await screen.findByRole("button",{name:"Resend invitation"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith("/api/system/users/"+requestId+"/resend-invitation",expect.objectContaining({method:"POST"})));
  });
  it("hides resend after first sign-in, including after reactivation, and for non-invited accounts",async()=>{
    const commissioner: Overview["users"][number]={userId:requestId,displayName:"Test Commissioner",email:"test@example.invalid",
      active:false,systemAdmin:false,groupIds:[groupId],updatedAt:stamp,invitationStatus:"ACCEPTED"};
    let users=[...overview.users,commissioner,{...commissioner,userId:groupId,displayName:"Approved Commissioner",active:true,invitationStatus:"NOT_APPLICABLE" as const}];
    fetchMock.mockImplementation(()=>reply({...overview,users}));
    page();
    fireEvent.click(await screen.findByRole("button",{name:"Administrators"}));
    expect(screen.getByText("First sign-in completed")).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Resend initial invitation"})).not.toBeInTheDocument();
    users=users.map(u=>u.userId===requestId ? {...u,active:true} : u);
    fireEvent.click(screen.getByRole("button",{name:"Refresh"}));
    await screen.findByText("First sign-in completed");
    expect(screen.queryByRole("button",{name:"Resend initial invitation"})).not.toBeInTheDocument();
  });
  it("clears all registry data when access is revoked",async()=>{
    page();
    await screen.findByText("Myrtle Beach");
    fetchMock.mockImplementation(()=>reply({},403));
    fireEvent.click(screen.getByRole("button",{name:"Refresh"}));
    await waitFor(()=>expect(denied).toHaveBeenCalledWith(403));
    expect(screen.queryByText("Myrtle Beach")).not.toBeInTheDocument();
  });
  it("requests access without supplying an identity or role",async()=>{
    render(<AccessRequestForm token={token}/>);
    fireEvent.change(screen.getByLabelText("Your name"),{target:{value:"New golfer"}});
    fireEvent.click(screen.getByRole("button",{name:"Request GEM access"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledWith("/api/system/access-request",expect.objectContaining({
      method:"POST",body:JSON.stringify({displayName:"New golfer"})
    })));
  });
});
