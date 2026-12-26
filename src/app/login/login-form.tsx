"use client";

import { useActionState } from "react";
import { login, type LoginState } from "./actions";

const START: LoginState = { problem: null, email: "" };

export function LoginForm() {
  const [state, action, pending] = useActionState(login, START);
  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm font-medium">
        Email
        <input name="email" type="email" autoComplete="username" required maxLength={254} defaultValue={state.email} className="field" />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Password
        <input name="password" type="password" autoComplete="current-password" required maxLength={200} className="field" />
      </label>
      {state.problem && <p role="alert" className="text-sm text-bad">{state.problem}</p>}
      <button type="submit" disabled={pending} className="btn btn-primary">{pending ? "Logging in…" : "Log in"}</button>
    </form>
  );
}
