"use server";

import { redirect } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { applyProfileAppearance } from "@/lib/appearance";

const ALLOWED_TYPES = new Set<EmailOtpType>(["recovery", "invite", "signup", "email", "email_change", "magiclink"]);

export async function confirmEmailLink(formData: FormData) {
  const tokenHash = String(formData.get("token_hash") ?? "").trim();
  const typeRaw = String(formData.get("type") ?? "").trim() as EmailOtpType;
  const nextRaw = String(formData.get("next") ?? "/");
  const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";

  if (!tokenHash || !ALLOWED_TYPES.has(typeRaw)) {
    redirect("/login?error=link");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: typeRaw, token_hash: tokenHash });
  if (error) {
    redirect("/login?error=link");
  }

  const { data } = await supabase.auth.getUser();
  if (data.user) await applyProfileAppearance(supabase, data.user.id);

  const destination = typeRaw === "recovery" || typeRaw === "invite" ? "/auth/restablecer" : next;
  redirect(destination);
}
