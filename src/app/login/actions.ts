"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export interface LoginState {
  problem: string | null;
  email: string;
}

export async function login(_previous: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim().slice(0, 254);
  const password = String(form.get("password") ?? "").slice(0, 200);
  if (!email || !password) return { problem: "Enter your email and password.", email };
  const db = await createClient();
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) {
    const problem =
      error.code === "invalid_credentials" ? "Wrong email or password."
      : error.status === 429 ? "Too many tries. Please wait a minute."
      : "Could not log in. Please try again.";
    return { problem, email };
  }
  redirect("/");
}
