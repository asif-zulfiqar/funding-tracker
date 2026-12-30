import type { Metadata } from "next";
import { Brand } from "@/components/icons";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in | Funding Tracker" };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh flex-col bg-(--side)">
      <Brand />
      <div className="flex flex-1 items-center justify-center p-4 pb-18">
        <div className="w-full max-w-sm rounded-lg border border-line bg-background p-6">
          <h1 className="mb-5 text-lg font-semibold tracking-[-0.015em]">Log in</h1>
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
