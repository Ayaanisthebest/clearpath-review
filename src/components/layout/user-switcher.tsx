"use client";

import { useFormStatus } from "react-dom";
import { switchUserAction } from "@/lib/session-actions";

export type SwitcherUser = { id: string; label: string };

function SwitcherSelect({ users, currentUserId }: { users: SwitcherUser[]; currentUserId: string }) {
  const { pending } = useFormStatus();
  return (
    <select
      id="viewing-as"
      name="userId"
      defaultValue={currentUserId}
      aria-busy={pending}
      onChange={(event) => event.currentTarget.form?.requestSubmit()}
      className="min-w-0 rounded-md border border-line-strong bg-surface py-1.5 pl-2.5 pr-1 text-sm font-medium text-ink"
    >
      {users.map((user) => (
        <option key={user.id} value={user.id}>
          {user.label}
        </option>
      ))}
    </select>
  );
}

/** Switches user as soon as another name is chosen, then opens that role's home page. */
export function UserSwitcher({ users, currentUserId }: { users: SwitcherUser[]; currentUserId: string }) {
  return (
    <form action={switchUserAction} className="flex min-w-0 items-center gap-2">
      <label htmlFor="viewing-as" className="whitespace-nowrap text-sm text-muted">
        Viewing as:
      </label>
      <SwitcherSelect key={currentUserId} users={users} currentUserId={currentUserId} />
      <noscript>
        <button type="submit" className="text-sm text-accent underline">
          Switch
        </button>
      </noscript>
    </form>
  );
}
